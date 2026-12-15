import { Platform } from "react-native";
import { executeSql } from "../database/db";
import events from "./events";
import { removeTransactionFromBill } from "./bills";

async function refreshCreditCardBySource(sourceId) {
  if (!sourceId) return;
  try {
    const {
      getCreditCardBySourceId,
      refreshCreditCardTotals,
      syncCreditCardBillAmount,
    } = require("./creditCards");
    const card = await getCreditCardBySourceId(sourceId);
    if (card) {
      const updatedCard = await refreshCreditCardTotals(card.id);
      await syncCreditCardBillAmount(card.id, updatedCard || card);
    }
  } catch (e) {
    console.warn("Credit card refresh failed", e);
  }
}

export async function createTransaction(tx, options = {}) {
  const { skipEvent = false, skipCreditCardRefresh = false } = options || {};
  const {
    type,
    amount,
    category_id,
    source_id,
    date,
    notes,
    bill_id,
    transfer_group_id,
    direction,
    is_transfer,
  } = tx;
  // Support optional loan-linking fields without breaking existing callers
  const loan_id = tx.loan_id || null;
  const loan_payment_type = tx.loan_payment_type || null;
  const principal_component =
    tx.principal_component != null ? tx.principal_component : null;
  const interest_component =
    tx.interest_component != null ? tx.interest_component : null;
  const outstanding_after_payment =
    tx.outstanding_after_payment != null ? tx.outstanding_after_payment : null;
  const linked_date = tx.linked_date || null;
  // Default to 1 (counted) if not explicitly passed
  const is_counted = tx.is_counted !== undefined ? (tx.is_counted ? 1 : 0) : 1;

  const res = await executeSql(
    `INSERT INTO transactions 
    (type, amount, category_id, source_id, date, notes, bill_id, transfer_group_id, direction, loan_id, loan_payment_type, principal_component, interest_component, outstanding_after_payment, linked_date, is_counted)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      type,
      amount,
      category_id || null,
      source_id || null,
      date || new Date().toISOString(),
      notes || null,
      bill_id || null,
      transfer_group_id || null,
      direction || null,
      loan_id,
      loan_payment_type,
      principal_component,
      interest_component,
      outstanding_after_payment,
      linked_date,
      is_counted
    ],
  );

  invalidateTransactionsQueryCache();
  if (!skipEvent) {
    try {
      events.emit("transactionsChanged", { action: "create", id: res.insertId });
    } catch (e) { }
  }
  if (!skipCreditCardRefresh) {
    await refreshCreditCardBySource(source_id || null);
  }
  return res.insertId;
}

// emit change after creation
const _origCreate = createTransaction;

function isValidDate(d) {
  return d instanceof Date && !Number.isNaN(d.getTime());
}

function parseTransactionDate(value) {
  if (!value) return null;

  let d = new Date(value);
  if (isValidDate(d)) return d;

  // fallback if some legacy values are stored as "YYYY-MM-DD HH:mm:ss"
  d = new Date(String(value).replace(" ", "T"));
  if (isValidDate(d)) return d;

  return null;
}

function getPeriodBounds(period, referenceDate = new Date(), minDate = null) {
  const ref = new Date(referenceDate);

  let start = null;
  let end = null;

  switch (period) {
    case "day": {
      start = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
      end = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 1);
      break;
    }

    case "week": {
      start = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 6);
      start.setHours(0, 0, 0, 0);

      end = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 1);
      end.setHours(0, 0, 0, 0);
      break;
    }

    case "month": {
      start = new Date(ref.getFullYear(), ref.getMonth(), 1);
      end = new Date(ref.getFullYear(), ref.getMonth() + 1, 1);
      break;
    }

    case "year": {
      start = minDate ? new Date(minDate) : new Date(0);
      start.setHours(0, 0, 0, 0);

      end = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 1);
      end.setHours(0, 0, 0, 0);
      break;
    }

    default:
      return null;
  }

  return { start, end };
}

function matchesPeriod(txDate, period, referenceDate = new Date()) {
  if (!period) return true;

  const bounds = getPeriodBounds(period, referenceDate);
  if (!bounds) return true;

  return txDate >= bounds.start && txDate < bounds.end;
}

export async function getTransactions(
  limit = 100,
  isTransferInclude = "No",
  sourceId = null,
  categoryId = null,
  period = null,
  referenceDate = new Date(),
  onlyCounted = false,
) {
  try {
    const params = [];
    const conditions = [];
    let query = `SELECT * FROM transactions`;

    const normalizedSourceId =
      sourceId !== null && sourceId !== undefined ? Number(sourceId) : null;

    const normalizedCategoryId =
      categoryId !== null && categoryId !== undefined
        ? Number(categoryId)
        : null;

    // Only use SQL for guaranteed-safe filters
    if (normalizedSourceId !== null && !Number.isNaN(normalizedSourceId)) {
      conditions.push(`source_id = ?`);
      params.push(normalizedSourceId);
    }

    if (normalizedCategoryId !== null && !Number.isNaN(normalizedCategoryId)) {
      conditions.push(`category_id = ?`);
      params.push(normalizedCategoryId);
    }

    if (isTransferInclude === "No") {
      conditions.push(`transfer_group_id IS NULL`);
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(" AND ")}`;
    }

    // Don't apply date filtering in SQL
    query += ` ORDER BY id DESC`;

    const res = await executeSql(query, params);

    const rows = [];
    for (let i = 0; i < res.rows.length; i++) {
      rows.push(res.rows.item(i));
    }

    // Filter by period in JS
    const filtered = rows.filter((row) => {
      if (isTransferInclude === "No" && row.transfer_group_id !== null)
        return false;
      // Exclude uncounted transactions from calculations when requested
      if (onlyCounted && row.is_counted === 0) return false;

      const txDate = parseTransactionDate(row.date);
      if (!txDate) {
        console.warn("Invalid transaction date:", row.id, row.date);
        return false;
      }

      return matchesPeriod(txDate, period, referenceDate);
    });

    // Sort again safely by parsed date desc
    filtered.sort((a, b) => {
      const da = parseTransactionDate(a.date)?.getTime() || 0;
      const db = parseTransactionDate(b.date)?.getTime() || 0;
      return db - da;
    });

    return filtered.slice(0, Number(limit));
  } catch (error) {
    console.error("getTransactions error:", error);
    return [];
  }
}

export async function getTransactionsPaginated({
  limit = 20,
  offset = 0,
  searchQuery = "",
  filterType = "all",
  sourceId = null,
}) {
  try {
    if (Platform.OS === "web") {
      const [txRes, catRes, srcRes] = await Promise.all([
        executeSql("SELECT * FROM transactions"),
        executeSql("SELECT * FROM categories"),
        executeSql("SELECT * FROM sources"),
      ]);

      const transactions = [];
      for (let i = 0; i < txRes.rows.length; i++)
        transactions.push(txRes.rows.item(i));

      const categories = [];
      for (let i = 0; i < catRes.rows.length; i++)
        categories.push(catRes.rows.item(i));

      const sources = [];
      for (let i = 0; i < srcRes.rows.length; i++)
        sources.push(srcRes.rows.item(i));

      let result = transactions.map((t) => ({
        ...t,
        category_name: categories.find(
          (c) => String(c.id) === String(t.category_id),
        )?.name,
        source_name: sources.find((s) => String(s.id) === String(t.source_id))
          ?.name,
      }));

      if (filterType === "expense") {
        result = result.filter((t) =>
          sourceId !== null && sourceId !== undefined
            ? t.type === "expense"
            : t.type === "expense" && !t.transfer_group_id && t.is_transfer !== 1,
        );
      } else if (filterType === "income") {
        result = result.filter((t) =>
          sourceId !== null && sourceId !== undefined
            ? t.type === "income"
            : t.type === "income" && !t.transfer_group_id && t.is_transfer !== 1,
        );
      } else if (filterType === "transfer") {
        result = result.filter(
          (t) =>
            t.type === "transfer" ||
            Boolean(t.transfer_group_id) ||
            t.is_transfer === 1,
        );
      }

      if (sourceId !== null && sourceId !== undefined) {
        result = result.filter((t) => Number(t.source_id) === Number(sourceId));
      }

      if (searchQuery && searchQuery.trim().length > 0) {
        const q = searchQuery.toLowerCase().trim();
        result = result.filter((t) => {
          const notes = (t.notes || "").toLowerCase();
          const cat = (t.category_name || "").toLowerCase();
          const src = (t.source_name || "").toLowerCase();
          const amt = (t.amount || "").toString().toLowerCase();
          return (
            notes.includes(q) ||
            cat.includes(q) ||
            src.includes(q) ||
            amt.includes(q)
          );
        });
      }

      result.sort((a, b) => {
        const dA = (a.date || "").replace(" ", "T");
        const dB = (b.date || "").replace(" ", "T");
        if (dA > dB) return -1;
        if (dA < dB) return 1;
        return b.id - a.id;
      });

      let finalResult = [];
      const processedGroups = new Set();
      for (const t of result) {
        if (t.transfer_group_id) {
          if (processedGroups.has(t.transfer_group_id)) continue;
          processedGroups.add(t.transfer_group_id);
          let related = result.find(
            (x) => x.transfer_group_id === t.transfer_group_id && x.id !== t.id,
          );
          if (!related) {
            related = transactions.find(
              (x) => x.transfer_group_id === t.transfer_group_id && x.id !== t.id,
            );
          }
          const debit =
            t.direction === "debit" || t.type === "expense" ? t : related;
          const credit =
            t.direction === "credit" || t.type === "income" ? t : related;

          finalResult.push({
            ...(debit || t),
            type: "transfer",
            source_id: debit?.source_id || t.source_id,
            source_name: debit?.source_name || t.source_name,
            toAccount: credit?.source_id,
            amount: debit?.amount || credit?.amount || t.amount,
            is_transfer: 1,
          });
        } else {
          finalResult.push(t);
        }
      }

      return finalResult.slice(offset, offset + limit);
    }

    const params = [];
    const conditions = [];

    let query = `
      SELECT t.*,
             c.name as category_name,
             s.name as source_name
      FROM transactions t
      LEFT JOIN categories c ON t.category_id = c.id
      LEFT JOIN sources s ON t.source_id = s.id
    `;

    if (filterType === "expense") {
      if (sourceId !== null && sourceId !== undefined) {
        conditions.push(`t.type = 'expense'`);
      } else {
        conditions.push(`t.type = 'expense' AND (t.transfer_group_id IS NULL OR t.transfer_group_id = '')`);
      }
    } else if (filterType === "income") {
      if (sourceId !== null && sourceId !== undefined) {
        conditions.push(`t.type = 'income'`);
      } else {
        conditions.push(`t.type = 'income' AND (t.transfer_group_id IS NULL OR t.transfer_group_id = '')`);
      }
    } else if (filterType === "transfer") {
      conditions.push(`((t.transfer_group_id IS NOT NULL AND t.transfer_group_id != '') OR LOWER(t.type) = 'transfer')`);
    }

    if (sourceId !== null && sourceId !== undefined) {
      conditions.push(`t.source_id = ?`);
      params.push(Number(sourceId));
    } else if (filterType === "all" || filterType === "transfer") {
      conditions.push(`(t.transfer_group_id IS NULL OR t.transfer_group_id = '' OR t.direction = 'debit' OR (t.direction IS NULL AND t.type = 'expense'))`);
    }

    if (searchQuery && searchQuery.trim().length > 0) {
      const q = `%${searchQuery.trim()}%`;
      conditions.push(`(
        t.notes LIKE ? OR
        c.name LIKE ? OR
        s.name LIKE ? OR
        CAST(t.amount AS TEXT) LIKE ?
      )`);
      params.push(q, q, q, q);
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(" AND ")}`;
    }

    query += ` ORDER BY REPLACE(t.date, ' ', 'T') DESC, t.id DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);

    const res = await executeSql(query, params);

    const rows = [];
    for (let i = 0; i < res.rows.length; i++) {
      rows.push(res.rows.item(i));
    }

    let finalResult = [];
    const processedGroups = new Set();
    for (const t of rows) {
      if (t.transfer_group_id) {
        if (processedGroups.has(t.transfer_group_id)) continue;
        processedGroups.add(t.transfer_group_id);

        let related = rows.find(
          (x) => x.transfer_group_id === t.transfer_group_id && x.id !== t.id
        );

        if (!related) {
          const relatedRes = await executeSql(
            `SELECT * FROM transactions WHERE transfer_group_id = ? AND id != ?`,
            [t.transfer_group_id, t.id]
          );
          if (relatedRes.rows.length > 0) {
            related = relatedRes.rows.item(0);
          }
        }

        const debit = t.direction === "debit" || t.type === "expense" ? t : related;
        const credit = t.direction === "credit" || t.type === "income" ? t : related;

        finalResult.push({
          ...(debit || t),
          type: "transfer",
          source_id: debit?.source_id || t.source_id,
          source_name: debit?.source_name || t.source_name,
          toAccount: credit?.source_id,
          amount: debit?.amount || credit?.amount || t.amount,
          is_transfer: 1,
        });
      } else {
        finalResult.push(t);
      }
    }
    return finalResult;
  } catch (error) {
    console.error("Error in getTransactionsPaginated:", error);
    throw error;
  }
}

export async function getSourceTransactionBalance(sourceId) {
  try {
    if (Platform.OS === "web") {
      const res = await executeSql(
        "SELECT amount, type FROM transactions WHERE source_id = ?",
        [sourceId],
      );
      let total = 0;
      for (let i = 0; i < res.rows.length; i++) {
        const row = res.rows.item(i);
        total +=
          row.type === "income" ? Number(row.amount) : -Number(row.amount);
      }
      return total;
    }

    const res = await executeSql(
      `
      SELECT SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END) as total 
      FROM transactions 
      WHERE source_id = ?
    `,
      [Number(sourceId)],
    );

    if (res.rows.length > 0) {
      return Number(res.rows.item(0).total || 0);
    }
    return 0;
  } catch (error) {
    console.error("Error getting source balance:", error);
    return 0;
  }
}

export async function deleteTransaction(id, options = {}) {
  const { skipCreditCardRefresh = false } = options || {};
  // Query existing transaction before delete so we can refresh credit card totals.
  const txRes = await executeSql(
    `SELECT source_id, transfer_group_id, loan_id FROM transactions WHERE id = ? LIMIT 1`,
    [id],
  );
  const existingTx = txRes.rows.length > 0 ? txRes.rows.item(0) : null;
  const groupId = existingTx?.transfer_group_id;

  let txIdsToDelete = [id];
  const affectedSourceIds = new Set();
  if (existingTx?.source_id) affectedSourceIds.add(existingTx.source_id);

  if (groupId) {
    const groupRes = await executeSql(
      `SELECT id, source_id FROM transactions WHERE transfer_group_id = ?`,
      [groupId],
    );
    txIdsToDelete = [];
    for (let i = 0; i < groupRes.rows.length; i++) {
      const row = groupRes.rows.item(i);
      txIdsToDelete.push(row.id);
      if (row.source_id) affectedSourceIds.add(row.source_id);
    }
  }

  let anyLinkedBillsRemoved = false;
  for (const txId of txIdsToDelete) {
    // Find every bill linked to this transaction
    const result = await executeSql(
      `SELECT bill_id
       FROM bill_linked_transactions
       WHERE transaction_id = ?`,
      [txId],
    );

    const linkedBills = [];
    for (let i = 0; i < result.rows.length; i++) {
      linkedBills.push(result.rows.item(i));
    }

    // Remove bill links FIRST
    for (const row of linkedBills) {
      anyLinkedBillsRemoved = true;
      await removeTransactionFromBill(row.bill_id, txId);
    }

    // Now delete the transaction
    await executeSql(
      `DELETE FROM transactions
       WHERE id = ?`,
      [txId],
    );
  }

  invalidateTransactionsQueryCache();
  try {
    events.emit("transactionsChanged", {
      action: "delete",
      id: txIdsToDelete[txIdsToDelete.length - 1] ?? id,
      deletedIds: txIdsToDelete,
    });
  } catch (e) { }

  if (anyLinkedBillsRemoved) {
    try {
      events.emit("billsChanged");
    } catch (e) { }
  }

  if (!skipCreditCardRefresh) {
    for (const sid of affectedSourceIds) {
      await refreshCreditCardBySource(sid);
    }
  }

  if (existingTx?.loan_id) {
    try {
      const { recalculateLoanFromLinkedTransactions } = require("./loans");
      await recalculateLoanFromLinkedTransactions(existingTx.loan_id);
    } catch (e) {
      console.warn("Failed to recalculate loan after transaction delete", e);
    }
  }
}

export async function updateTransaction(id, fields, options = {}) {
  const {
    skipEvent = false,
    skipCreditCardRefresh = false,
    skipLoanRecalc = false,
  } = options || {};
  const txRes = await executeSql(
    `SELECT source_id, loan_id FROM transactions WHERE id = ? LIMIT 1`,
    [id],
  );
  const existingTx = txRes.rows.length > 0 ? txRes.rows.item(0) : null;

  const sets = [];
  const vals = [];
  for (const k of Object.keys(fields)) {
    sets.push(`${k} = ?`);
    vals.push(fields[k]);
  }
  if (sets.length === 0) return;
  vals.push(id);
  const sql = `UPDATE transactions SET ${sets.join(", ")} WHERE id = ?`;
  await executeSql(sql, vals);
  invalidateTransactionsQueryCache();

  if (!skipEvent) {
    try {
      events.emit("transactionsChanged", { action: "update", id, fields });
    } catch (e) { }
  }

  if (!skipCreditCardRefresh) {
    await refreshCreditCardBySource(existingTx?.source_id || null);
    if (
      fields.source_id !== undefined &&
      fields.source_id !== existingTx?.source_id
    ) {
      await refreshCreditCardBySource(fields.source_id);
    }
  }

  if (!skipLoanRecalc) {
    const loansToRecalculate = new Set();
    if (existingTx?.loan_id) loansToRecalculate.add(existingTx.loan_id);
    if (fields.loan_id) loansToRecalculate.add(fields.loan_id);

    if (loansToRecalculate.size > 0) {
      try {
        const { recalculateLoanFromLinkedTransactions } = require("./loans");
        for (const lId of loansToRecalculate) {
          await recalculateLoanFromLinkedTransactions(lId);
        }
      } catch (e) {
        console.warn("Failed to recalculate loan after transaction update", e);
      }
    }
  }
}

export async function createTransfer({
  fromAccount,
  toAccount,
  amount,
  note,
  date,
}, options = {}) {
  const { skipEvent = false, skipCreditCardRefresh = false } = options || {};
  const groupId = Date.now().toString();

  // Debit Transaction
  const debitTransactionId = await createTransaction(
    {
      type: "expense",
      amount,
      category_id: null,
      source_id: fromAccount,
      date,
      notes: note || "Transfer",
      bill_id: null,
      transfer_group_id: groupId,
      direction: "debit",
    },
    { skipEvent: true, skipCreditCardRefresh: true },
  );

  // Credit Transaction
  const creditTransactionId = await createTransaction(
    {
      type: "income",
      amount,
      category_id: null,
      source_id: toAccount,
      date,
      notes: note || "Transfer",
      bill_id: null,
      transfer_group_id: groupId,
      direction: "credit",
    },
    { skipEvent: true, skipCreditCardRefresh: true },
  );

  if (!skipEvent) {
    try {
      events.emit("transactionsChanged", {
        action: "create",
        id: debitTransactionId,
        transferGroupId: groupId,
      });
    } catch (e) { }
  }

  if (!skipCreditCardRefresh) {
    const uniqueSources = new Set([fromAccount, toAccount].filter(Boolean));
    for (const sid of uniqueSources) {
      await refreshCreditCardBySource(sid);
    }
  }

  return {
    groupId,
    debitTransactionId,
    creditTransactionId,
  };
}

export async function updateTransfer({
  groupId,
  fromAccount,
  toAccount,
  amount,
  note,
  date,
}, options = {}) {
  const { skipEvent = false, skipCreditCardRefresh = false } = options || {};
  const res = await executeSql(
    `SELECT id, direction, type, source_id FROM transactions WHERE transfer_group_id = ?`,
    [groupId],
  );

  let debitId, creditId;
  const affectedSources = new Set([fromAccount, toAccount].filter(Boolean));
  for (let i = 0; i < res.rows.length; i++) {
    const row = res.rows.item(i);
    if (row.source_id) affectedSources.add(row.source_id);
    if (row.direction === "debit" || row.type === "expense") debitId = row.id;
    else if (row.direction === "credit" || row.type === "income")
      creditId = row.id;
  }

  if (debitId) {
    await updateTransaction(
      debitId,
      {
        source_id: fromAccount,
        amount,
        notes: note || "Transfer",
        date,
      },
      { skipEvent: true, skipCreditCardRefresh: true },
    );
  }

  if (creditId) {
    await updateTransaction(
      creditId,
      {
        source_id: toAccount,
        amount,
        notes: note || "Transfer",
        date,
      },
      { skipEvent: true, skipCreditCardRefresh: true },
    );
  }

  if (!skipEvent) {
    try {
      events.emit("transactionsChanged", {
        action: "update",
        id: debitId || creditId,
        transferGroupId: groupId,
      });
    } catch (e) { }
  }

  if (!skipCreditCardRefresh) {
    for (const sid of affectedSources) {
      await refreshCreditCardBySource(sid);
    }
  }
}

function parseTimestampMs(dateVal) {
  if (!dateVal) return 0;
  const ms = Date.parse(String(dateVal).includes(" ") ? String(dateVal).replace(" ", "T") : String(dateVal));
  return Number.isNaN(ms) ? 0 : ms;
}

export async function getTransactionNoteSuggestions() {
  if (noteSuggestionsCache && noteSuggestionsCache.revision === queryDataRevision) {
    return noteSuggestionsCache.items;
  }

  if (Platform.OS === "web") {
    const transactionsRes = await executeSql("SELECT * FROM transactions ORDER BY date DESC, id DESC");
    const categoriesRes = await executeSql("SELECT * FROM categories");
    const categoryById = new Map();
    for (let i = 0; i < categoriesRes.rows.length; i++) {
      const cat = categoriesRes.rows.item(i);
      categoryById.set(String(cat.id), cat);
    }
    const allTxs = [];
    for (let i = 0; i < transactionsRes.rows.length; i++) {
      allTxs.push(transactionsRes.rows.item(i));
    }

    const nonTransferMap = {};
    const transferGroups = new Map();

    for (const tx of allTxs) {
      if (!tx.notes || !tx.notes.trim()) continue;

      if (tx.transfer_group_id) {
        if (!transferGroups.has(tx.transfer_group_id)) {
          transferGroups.set(tx.transfer_group_id, {
            notes: tx.notes,
            fromAccount: null,
            toAccount: null,
            date: tx.date,
            dateMs: parseTimestampMs(tx.date),
          });
        }
        const grp = transferGroups.get(tx.transfer_group_id);
        if (tx.direction === "debit" || (tx.type === "expense" && tx.direction !== "credit")) {
          grp.fromAccount = tx.source_id;
        } else if (tx.direction === "credit" || (tx.type === "income" && tx.direction !== "debit")) {
          grp.toAccount = tx.source_id;
        }
      } else {
        const category = categoryById.get(String(tx.category_id));
        const txType = tx.type || "expense";
        const key = `${txType}_${tx.notes.toLowerCase().trim()}`;
        const txMs = parseTimestampMs(tx.date);
        if (!nonTransferMap[key]) {
          nonTransferMap[key] = {
            notes: tx.notes,
            category_id: tx.category_id ?? null,
            category_name: category?.name ?? "Uncategorized",
            icon: category?.icon ?? "currency-inr",
            color: category?.color ?? "#4B7CF3",
            source_id: null, // Source selection only applies on transfer type
            to_account: null,
            type: txType,
            usage_count: 1,
            last_used: tx.date,
            _lastUsedMs: txMs,
          };
        } else {
          nonTransferMap[key].usage_count++;
          if (txMs > nonTransferMap[key]._lastUsedMs) {
            nonTransferMap[key].last_used = tx.date;
            nonTransferMap[key]._lastUsedMs = txMs;
            if (tx.category_id) nonTransferMap[key].category_id = tx.category_id;
          }
        }
      }
    }

    const transferNotesMap = new Map();
    for (const [, grp] of transferGroups.entries()) {
      if (!grp.fromAccount || !grp.toAccount || grp.fromAccount === grp.toAccount) continue;
      const noteKey = grp.notes.toLowerCase().trim();
      if (!transferNotesMap.has(noteKey)) {
        transferNotesMap.set(noteKey, {
          notes: grp.notes,
          type: "transfer",
          source_id: grp.fromAccount,
          to_account: grp.toAccount,
          category_id: null,
          category_name: "Transfer",
          icon: "swap-horizontal",
          color: "#3B82F6",
          usage_count: 1,
          last_used: grp.date,
          _lastUsedMs: grp.dateMs,
        });
      } else {
        const existing = transferNotesMap.get(noteKey);
        existing.usage_count++;
        if (grp.dateMs > existing._lastUsedMs) {
          existing.last_used = grp.date;
          existing._lastUsedMs = grp.dateMs;
          existing.source_id = grp.fromAccount;
          existing.to_account = grp.toAccount;
        }
      }
    }

    const allSuggestions = [
      ...Object.values(nonTransferMap),
      ...Array.from(transferNotesMap.values()),
    ];

    allSuggestions.sort((a, b) => {
      if (b.usage_count !== a.usage_count) return b.usage_count - a.usage_count;
      return (b._lastUsedMs || 0) - (a._lastUsedMs || 0);
    });

    noteSuggestionsCache = { revision: queryDataRevision, items: allSuggestions };
    return allSuggestions;
  }

  try {
    // 1. Non-transfer suggestions (Expense & Income)
    const nonTransferQuery = `
      SELECT t.category_id, t.type, t.notes,
             MAX(t.date) as last_used, COUNT(*) as usage_count,
             c.name as category_name, c.icon, c.color
      FROM transactions t
      LEFT JOIN categories c ON t.category_id = c.id
      WHERE t.notes IS NOT NULL AND t.notes != '' AND (t.transfer_group_id IS NULL OR t.transfer_group_id = '')
      GROUP BY lower(t.notes), t.type
      ORDER BY usage_count DESC, last_used DESC
    `;
    const res = await executeSql(nonTransferQuery);
    const suggestions = [];
    for (let i = 0; i < res.rows.length; i++) {
      const item = res.rows.item(i);
      suggestions.push({
        notes: item.notes,
        category_id: item.category_id,
        source_id: null, // Source selection only applies on transfer type
        to_account: null,
        type: item.type || "expense",
        category_name: item.category_name || "Uncategorized",
        icon: item.icon || "currency-inr",
        color: item.color || "#4B7CF3",
        usage_count: item.usage_count,
        last_used: item.last_used,
        _lastUsedMs: parseTimestampMs(item.last_used),
      });
    }

    // 2. Transfer suggestions (With distinct Debit / From and Credit / To accounts)
    const transferQuery = `
      SELECT transfer_group_id, source_id, direction, type, notes, date
      FROM transactions
      WHERE notes IS NOT NULL AND notes != '' AND transfer_group_id IS NOT NULL AND transfer_group_id != ''
      ORDER BY date DESC, id DESC
    `;
    const tRes = await executeSql(transferQuery);
    const transferGroups = new Map();
    for (let i = 0; i < tRes.rows.length; i++) {
      const row = tRes.rows.item(i);
      if (!transferGroups.has(row.transfer_group_id)) {
        transferGroups.set(row.transfer_group_id, {
          notes: row.notes,
          fromAccount: null,
          toAccount: null,
          date: row.date,
          dateMs: parseTimestampMs(row.date),
        });
      }
      const grp = transferGroups.get(row.transfer_group_id);
      if (row.direction === "debit" || (row.type === "expense" && row.direction !== "credit")) {
        grp.fromAccount = row.source_id;
      } else if (row.direction === "credit" || (row.type === "income" && row.direction !== "debit")) {
        grp.toAccount = row.source_id;
      }
    }

    const transferNotesMap = new Map();
    for (const [, grp] of transferGroups.entries()) {
      if (!grp.fromAccount || !grp.toAccount || grp.fromAccount === grp.toAccount) continue;
      const noteKey = grp.notes.toLowerCase().trim();
      if (!transferNotesMap.has(noteKey)) {
        transferNotesMap.set(noteKey, {
          notes: grp.notes,
          type: "transfer",
          source_id: grp.fromAccount,
          to_account: grp.toAccount,
          category_id: null,
          category_name: "Transfer",
          icon: "swap-horizontal",
          color: "#3B82F6",
          usage_count: 1,
          last_used: grp.date,
          _lastUsedMs: grp.dateMs,
        });
      } else {
        const existing = transferNotesMap.get(noteKey);
        existing.usage_count++;
        if (grp.dateMs > existing._lastUsedMs) {
          existing.last_used = grp.date;
          existing._lastUsedMs = grp.dateMs;
          existing.source_id = grp.fromAccount;
          existing.to_account = grp.toAccount;
        }
      }
    }

    const all = [...suggestions, ...Array.from(transferNotesMap.values())];
    all.sort((a, b) => {
      if (b.usage_count !== a.usage_count) return b.usage_count - a.usage_count;
      return (b._lastUsedMs || 0) - (a._lastUsedMs || 0);
    });

    noteSuggestionsCache = { revision: queryDataRevision, items: all };
    return all;
  } catch (error) {
    console.error("getTransactionNoteSuggestions SQL error:", error);
    return [];
  }
}

export async function getTransactionById(id) {
  const res = await executeSql("SELECT * FROM transactions WHERE id = ?", [id]);
  if (res.rows.length === 0) return null;
  return res.rows.item(0);
}

export async function getTransactionsByLoanId(loanId) {
  if (!loanId) return [];
  try {
    const [txRes, catRes, srcRes] = await Promise.all([
      executeSql(
        "SELECT * FROM transactions WHERE loan_id = ? ORDER BY date DESC, id DESC",
        [Number(loanId)],
      ),
      executeSql("SELECT * FROM categories"),
      executeSql("SELECT * FROM sources"),
    ]);

    const txs = sqlRowsToArray(txRes);
    if (txs.length === 0) return [];

    const categoryMap = new Map();
    for (const c of sqlRowsToArray(catRes)) {
      categoryMap.set(String(c.id), c.name);
    }

    const sourceMap = new Map();
    for (const s of sqlRowsToArray(srcRes)) {
      sourceMap.set(String(s.id), s.name);
    }

    const enriched = txs.map((t) => ({
      ...t,
      category_name: categoryMap.get(String(t.category_id)),
      source_name: sourceMap.get(String(t.source_id)),
    }));

    enriched.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );

    return enriched;
  } catch (error) {
    console.error("getTransactionsByLoanId error:", error);
    return [];
  }
}

export async function getSourceTransactionBalances() {
  try {
    if (Platform.OS !== "web") {
      const result = await executeSql(`
        SELECT source_id, type, SUM(amount) as total
        FROM transactions
        WHERE source_id IS NOT NULL
        GROUP BY source_id, type
      `);
      const rows = result?.rows;
      const balanceMap = {};
      if (!rows || !Number.isFinite(rows.length)) {
        return balanceMap;
      }
      for (let i = 0; i < rows.length; i++) {
        const row = rows.item(i);
        if (row?.source_id === null || row?.source_id === undefined) {
          continue;
        }
        const sourceId = String(row.source_id);
        const total = Number(row.total || 0);
        if (!balanceMap[sourceId]) {
          balanceMap[sourceId] = 0;
        }
        const type = String(row.type || "").toLowerCase();
        if (type === "income" || type === "credit") {
          balanceMap[sourceId] += total;
        } else if (type === "expense" || type === "debit") {
          balanceMap[sourceId] -= total;
        }
      }
      return balanceMap;
    }

    const result = await executeSql(`
      SELECT source_id, type, amount
      FROM transactions
      WHERE source_id IS NOT NULL
    `);
    const rows = result?.rows;
    const balanceMap = {};
    if (!rows || !Number.isFinite(rows.length)) {
      return balanceMap;
    }
    for (let i = 0; i < rows.length; i++) {
      const row = rows.item(i);
      if (row?.source_id === null || row?.source_id === undefined) {
        continue;
      }
      const sourceId = String(row.source_id);
      const amount = Number(row.amount || 0);
      if (!balanceMap[sourceId]) {
        balanceMap[sourceId] = 0;
      }
      const type = String(row.type || "").toLowerCase();
      if (type === "income" || type === "credit") {
        balanceMap[sourceId] += amount;
      } else if (type === "expense" || type === "debit") {
        balanceMap[sourceId] -= amount;
      }
    }
    return balanceMap;
  } catch (error) {
    console.error("getSourceTransactionBalances error:", error);

    return {};
  }
}

export async function getHomeExpenseTransactions(referenceDate = new Date()) {
  try {
    const year = referenceDate.getFullYear();
    const month = referenceDate.getMonth();
    const cacheKey = `${year}-${month}`;

    if (
      homeExpenseCache &&
      homeExpenseCache.revision === queryDataRevision &&
      homeExpenseCache.key === cacheKey
    ) {
      return homeExpenseCache.rows;
    }

    // Create local bounds for the current month
    const startObj = new Date(year, month, 1, 0, 0, 0, 0);
    const endObj = new Date(year, month + 1, 0, 23, 59, 59, 999);

    // Convert to ISO strings for correct DB matching against stored UTC strings
    const startDateStr = startObj.toISOString();
    const endDateStr = endObj.toISOString();

    let res;
    if (Platform.OS === 'web') {
      res = await executeSql(
        `SELECT * FROM transactions WHERE type = 'expense' AND transfer_group_id IS NULL`
      );
    } else {
      res = await executeSql(
        `
          SELECT *
          FROM transactions
          WHERE type = 'expense'
            AND transfer_group_id IS NULL
            AND (is_counted IS NULL OR is_counted != 0)
            AND REPLACE(date, ' ', 'T') >= ?
            AND REPLACE(date, ' ', 'T') <= ?
          ORDER BY REPLACE(date, ' ', 'T') DESC, id DESC
          `,
        [startDateStr, endDateStr]
      );
    }

    const rows = [];
    for (let i = 0; i < res.rows.length; i++) {
      const row = res.rows.item(i);
      if (Platform.OS === 'web') {
        if (row.is_counted !== null && row.is_counted !== undefined && Number(row.is_counted) === 0) continue;
        const txDateStr = String(row.date || "").replace(" ", "T");
        if (txDateStr < startDateStr || txDateStr > endDateStr) continue;
      }
      rows.push(row);
    }

    if (Platform.OS === 'web') {
      rows.sort((a, b) => {
        const dA = (a.date || "").replace(" ", "T");
        const dB = (b.date || "").replace(" ", "T");
        if (dA > dB) return -1;
        if (dA < dB) return 1;
        return b.id - a.id;
      });
    }

    homeExpenseCache = {
      revision: queryDataRevision,
      key: cacheKey,
      rows,
    };

    return rows;
  } catch (error) {
    console.error("getHomeExpenseTransactions error:", error);
    return [];
  }
}

export async function getAllTransactionsByYears(years = 3) {
  try {
    console.log("🔥 getAllTransactionsByYears INPUT:", years);
    console.log("🔥 INPUT TYPE:", typeof years);

    const normalizedYears = Math.max(1, Number(years) || 3);

    console.log("🔥 NORMALIZED YEARS:", normalizedYears);

    const cutoffDate = new Date();
    cutoffDate.setHours(0, 0, 0, 0);
    cutoffDate.setFullYear(cutoffDate.getFullYear() - normalizedYears);

    const cutoffDateString = cutoffDate.toISOString();

    console.log("🔥 CUTOFF DATE:", cutoffDateString);

    const query = `
      SELECT *
      FROM transactions
      WHERE date >= ?
      ORDER BY date DESC, id DESC
    `;

    const res = await executeSql(query, [cutoffDateString]);

    const rows = new Array(res.rows.length);

    for (let i = 0; i < res.rows.length; i++) {
      rows[i] = res.rows.item(i);
    }

    console.log(
      `🔥 RESULT: ${rows.length} transactions for ${normalizedYears} years`,
    );

    return rows;
  } catch (error) {
    console.error("getAllTransactionsByYears error:", error);
    return [];
  }
}

export async function getCategoryAndSourceUsage(years = 1) {
  const normalizedYears = Math.max(1, Number(years) || 1);
  if (
    usageStatsCache &&
    usageStatsCache.revision === queryDataRevision &&
    usageStatsCache.years === normalizedYears
  ) {
    return usageStatsCache.data;
  }

  if (Platform.OS === "web") {
    const transactions = await getAllTransactionsByYears(normalizedYears);
    const categoryCount = {};
    const sourceCount = {};
    (transactions || []).forEach((txn) => {
      // Category usage
      if (txn.category_id && txn.type !== "transfer") {
        const categoryKey = String(txn.category_id);
        categoryCount[categoryKey] = (categoryCount[categoryKey] || 0) + 1;
      }
      // Source usage
      if (txn.source_id) {
        const sourceKey = String(txn.source_id);
        sourceCount[sourceKey] = (sourceCount[sourceKey] || 0) + 1;
      }
    });
    const result = { categoryCount, sourceCount };
    usageStatsCache = { revision: queryDataRevision, years: normalizedYears, data: result };
    return result;
  }

  try {
    const cutoffDate = new Date();
    cutoffDate.setHours(0, 0, 0, 0);
    cutoffDate.setFullYear(cutoffDate.getFullYear() - normalizedYears);
    const cutoffDateString = cutoffDate.toISOString();

    const [catRes, srcRes] = await Promise.all([
      executeSql(
        `
        SELECT category_id, COUNT(*) as count 
        FROM transactions 
        WHERE type != 'transfer' AND date >= ? AND category_id IS NOT NULL 
        GROUP BY category_id
      `,
        [cutoffDateString],
      ),
      executeSql(
        `
        SELECT source_id, COUNT(*) as count 
        FROM transactions 
        WHERE date >= ? AND source_id IS NOT NULL 
        GROUP BY source_id
      `,
        [cutoffDateString],
      ),
    ]);

    const categoryCount = {};
    for (let i = 0; i < catRes.rows.length; i++) {
      categoryCount[String(catRes.rows.item(i).category_id)] =
        catRes.rows.item(i).count;
    }

    const sourceCount = {};
    for (let i = 0; i < srcRes.rows.length; i++) {
      sourceCount[String(srcRes.rows.item(i).source_id)] =
        srcRes.rows.item(i).count;
    }

    const result = { categoryCount, sourceCount };
    usageStatsCache = { revision: queryDataRevision, years: normalizedYears, data: result };
    return result;
  } catch (error) {
    console.error("getCategoryAndSourceUsage error:", error);
    return { categoryCount: {}, sourceCount: {} };
  }
}

export async function getTransactionsByDateRange(
  categoryId,
  startDateStr,
  endDateStr,
) {
  try {
    if (Platform.OS === "web") {
      const res = await executeSql("SELECT * FROM transactions");
      const rows = [];
      for (let i = 0; i < res.rows.length; i++) {
        rows.push(res.rows.item(i));
      }

      const filtered = rows.filter((tx) => {
        if (categoryId && Number(tx.category_id) !== Number(categoryId))
          return false;
        if (!tx.date) return false;
        const dStr = String(tx.date).replace(" ", "T");
        if (startDateStr && dStr < startDateStr) return false;
        if (endDateStr && dStr > endDateStr) return false;
        return true;
      });

      filtered.sort((a, b) => {
        const dA = String(a.date).replace(" ", "T");
        const dB = String(b.date).replace(" ", "T");
        if (dA > dB) return -1;
        if (dA < dB) return 1;
        return b.id - a.id;
      });

      return filtered;
    }

    const params = [];
    let query = `SELECT * FROM transactions WHERE 1=1`;

    if (categoryId) {
      query += ` AND category_id = ?`;
      params.push(Number(categoryId));
    }

    if (startDateStr) {
      query += ` AND REPLACE(date, ' ', 'T') >= ?`;
      params.push(startDateStr);
    }

    if (endDateStr) {
      query += ` AND REPLACE(date, ' ', 'T') <= ?`;
      params.push(endDateStr);
    }

    query += ` ORDER BY REPLACE(date, ' ', 'T') DESC, id DESC`;

    const res = await executeSql(query, params);
    const rows = [];
    for (let i = 0; i < res.rows.length; i++) {
      rows.push(res.rows.item(i));
    }
    return rows;
  } catch (error) {
    console.error("getTransactionsByDateRange error:", error);
    return [];
  }
}

export async function getTransactionDates() {
  try {
    if (Platform.OS === "web") {
      const res = await executeSql("SELECT date FROM transactions WHERE type = 'expense'");
      const dates = [];
      for (let i = 0; i < res.rows.length; i++) {
        dates.push({ date: res.rows.item(i).date });
      }
      return dates;
    }
    const res = await executeSql("SELECT date FROM transactions WHERE type = 'expense'");
    const dates = [];
    for (let i = 0; i < res.rows.length; i++) {
      dates.push({ date: res.rows.item(i).date });
    }
    return dates;
  } catch (e) {
    console.error("getTransactionDates error:", e);
    return [];
  }
}

export async function getAvailableMonths() {
  try {
    if (Platform.OS === "web") {
      const res = await executeSql("SELECT date FROM transactions WHERE date IS NOT NULL");
      const months = new Set();
      for (let i = 0; i < res.rows.length; i++) {
        const d = res.rows.item(i).date;
        if (d) {
          months.add(d.substring(0, 7));
        }
      }
      return Array.from(months).sort().reverse();
    }
    const query = `
      SELECT DISTINCT SUBSTR(date, 1, 7) as monthYear 
      FROM transactions 
      WHERE date IS NOT NULL 
      ORDER BY monthYear DESC
    `;
    const res = await executeSql(query);
    const months = [];
    for (let i = 0; i < res.rows.length; i++) {
      if (res.rows.item(i).monthYear) {
        months.push(res.rows.item(i).monthYear);
      }
    }
    return months;
  } catch (e) {
    return [];
  }
}

export async function getAdvancedSearchTransactions(params) {
  const { amount, note, type, exactDate, month, year, startDate, endDate, categoryId, sourceId } = params;

  try {
    if (Platform.OS === 'web') {
      const res = await executeSql("SELECT * FROM transactions");
      const rows = [];
      for (let i = 0; i < res.rows.length; i++) {
        rows.push(res.rows.item(i));
      }

      let filtered = rows.filter(tx => {
        if (type && type !== 'all') {
          const isTransfer = Boolean(
            (tx.transfer_group_id && String(tx.transfer_group_id).trim() !== '') ||
            tx.is_transfer === 1 ||
            String(tx.type || '').toLowerCase() === 'transfer'
          );
          const txType = String(tx.type || '').toLowerCase();

          if (type === 'transfer') {
            if (!isTransfer) return false;
          } else if (type === 'expense') {
            if (isTransfer || txType !== 'expense') return false;
          } else if (type === 'income') {
            if (isTransfer || txType !== 'income') return false;
          }
        }

        if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
          if (Number(tx.amount) !== Number(amount)) return false;
        }

        if (note && note.trim() !== '') {
          if (!tx.notes) return false;
          if (tx.notes.toLowerCase() !== note.trim().toLowerCase()) return false;
        }

        if (categoryId !== undefined && categoryId !== null && String(categoryId).trim() !== '') {
          if (String(tx.category_id) !== String(categoryId)) return false;
        }

        if (sourceId !== undefined && sourceId !== null && String(sourceId).trim() !== '') {
          const matchesSource = (
            String(tx.source_id) === String(sourceId) ||
            String(tx.toAccount) === String(sourceId) ||
            String(tx.to_account) === String(sourceId) ||
            (tx.transfer_group_id && rows.some(r => r.transfer_group_id === tx.transfer_group_id && String(r.source_id) === String(sourceId)))
          );
          if (!matchesSource) return false;
        }

        if (!tx.date) {
          if (exactDate || month || year || startDate || endDate) return false;
        } else {
          const dStr = String(tx.date).replace(" ", "T");
          const txDateOnly = String(tx.date).substring(0, 10);
          let localDateKey = '';
          const parsedD = new Date(dStr);
          if (!isNaN(parsedD.getTime())) {
            localDateKey = `${parsedD.getFullYear()}-${String(parsedD.getMonth() + 1).padStart(2, '0')}-${String(parsedD.getDate()).padStart(2, '0')}`;
          }

          if (exactDate) {
            const matches = (
              txDateOnly === exactDate ||
              localDateKey === exactDate ||
              (dStr >= `${exactDate}T00:00:00` && dStr <= `${exactDate}T23:59:59`)
            );
            if (!matches) return false;
          } else if (month) {
            const txMonth = String(tx.date).substring(0, 7);
            let localMonth = '';
            if (!isNaN(parsedD.getTime())) {
              localMonth = `${parsedD.getFullYear()}-${String(parsedD.getMonth() + 1).padStart(2, '0')}`;
            }
            const matches = (
              txMonth === month ||
              localMonth === month ||
              (dStr >= `${month}-01T00:00:00` && dStr <= `${month}-31T23:59:59`)
            );
            if (!matches) return false;
          } else if (year) {
            const txYear = String(tx.date).substring(0, 4);
            let localYear = '';
            if (!isNaN(parsedD.getTime())) {
              localYear = String(parsedD.getFullYear());
            }
            const matches = (
              txYear === year ||
              localYear === year ||
              (dStr >= `${year}-01-01T00:00:00` && dStr <= `${year}-12-31T23:59:59`)
            );
            if (!matches) return false;
          } else if (startDate || endDate) {
            const txKey = localDateKey || txDateOnly;
            if (startDate) {
              const startIso = `${startDate}T00:00:00`;
              if (txKey < startDate && dStr < startIso) return false;
            }
            if (endDate) {
              const endIso = `${endDate}T23:59:59`;
              if (txKey > endDate && dStr > endIso) return false;
            }
          }
        }
        return true;
      });

      filtered.sort((a, b) => {
        const dA = String(a.date || '').replace(" ", "T");
        const dB = String(b.date || '').replace(" ", "T");
        if (dA > dB) return -1;
        if (dA < dB) return 1;
        return b.id - a.id;
      });

      return filtered;
    }

    const conditions = [];
    const queryParams = [];

    if (type && type !== 'all') {
      if (type === 'expense') {
        conditions.push(`LOWER(type) = 'expense' AND (transfer_group_id IS NULL OR transfer_group_id = '')`);
      } else if (type === 'income') {
        conditions.push(`LOWER(type) = 'income' AND (transfer_group_id IS NULL OR transfer_group_id = '')`);
      } else if (type === 'transfer') {
        conditions.push(`((transfer_group_id IS NOT NULL AND transfer_group_id != '') OR LOWER(type) = 'transfer')`);
      }
    }

    if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
      conditions.push(`amount = ?`);
      queryParams.push(Number(amount));
    }

    if (note && note.trim() !== '') {
      conditions.push(`LOWER(notes) = LOWER(?)`);
      queryParams.push(note.trim());
    }

    if (categoryId !== undefined && categoryId !== null && String(categoryId).trim() !== '') {
      conditions.push(`category_id = ?`);
      queryParams.push(categoryId);
    }

    if (sourceId !== undefined && sourceId !== null && String(sourceId).trim() !== '') {
      conditions.push(`(
        source_id = ? OR 
        (transfer_group_id IS NOT NULL AND transfer_group_id != '' AND transfer_group_id IN (
          SELECT transfer_group_id FROM transactions WHERE source_id = ?
        ))
      )`);
      queryParams.push(sourceId, sourceId);
    }

    if (exactDate) {
      conditions.push(`(SUBSTR(date, 1, 10) = ? OR (REPLACE(date, ' ', 'T') >= ? AND REPLACE(date, ' ', 'T') <= ?))`);
      queryParams.push(exactDate, `${exactDate}T00:00:00`, `${exactDate}T23:59:59`);
    } else if (month) {
      conditions.push(`(SUBSTR(date, 1, 7) = ? OR (REPLACE(date, ' ', 'T') >= ? AND REPLACE(date, ' ', 'T') <= ?))`);
      queryParams.push(month, `${month}-01T00:00:00`, `${month}-31T23:59:59`);
    } else if (year) {
      conditions.push(`(SUBSTR(date, 1, 4) = ? OR (REPLACE(date, ' ', 'T') >= ? AND REPLACE(date, ' ', 'T') <= ?))`);
      queryParams.push(year, `${year}-01-01T00:00:00`, `${year}-12-31T23:59:59`);
    } else if (startDate || endDate) {
      if (startDate) {
        conditions.push(`(SUBSTR(date, 1, 10) >= ? OR REPLACE(date, ' ', 'T') >= ?)`);
        queryParams.push(startDate, `${startDate}T00:00:00`);
      }
      if (endDate) {
        conditions.push(`(SUBSTR(date, 1, 10) <= ? OR REPLACE(date, ' ', 'T') <= ?)`);
        queryParams.push(endDate, `${endDate}T23:59:59`);
      }
    }

    let query = `SELECT * FROM transactions`;
    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(" AND ")}`;
    }
    query += ` ORDER BY REPLACE(date, ' ', 'T') DESC, id DESC LIMIT 5000`;

    const res = await executeSql(query, queryParams);

    const rawTransactions = [];
    for (let i = 0; i < res.rows.length; i++) {
      rawTransactions.push(res.rows.item(i));
    }

    return rawTransactions;

  } catch (error) {
    console.error("getAdvancedSearchTransactions error:", error);
    return [];
  }
}

function sqlRowsToArray(res) {
  const arr = [];
  if (!res?.rows) return arr;
  for (let i = 0; i < res.rows.length; i++) {
    arr.push(res.rows.item(i));
  }
  return arr;
}

function getQuickPeriodRange(period, referenceDate = new Date()) {
  if (!period || period === "all") return null;
  const now = new Date(referenceDate);
  if (period === "today") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    return { startMs: start.getTime(), endMs: end.getTime() };
  }
  if (period === "week") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    return { startMs: start.getTime(), endMs: end.getTime() };
  }
  if (period === "month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0);
    return { startMs: start.getTime(), endMs: end.getTime() };
  }
  return null;
}

let queryDataRevision = 0;
let lastQueryCache = null;
let noteSuggestionsCache = null;
let usageStatsCache = null;
let homeExpenseCache = null;

export function invalidateTransactionsQueryCache() {
  queryDataRevision += 1;
  lastQueryCache = null;
  noteSuggestionsCache = null;
  usageStatsCache = null;
  homeExpenseCache = null;
}

if (events && typeof events.on === "function") {
  events.on("transactionsChanged", invalidateTransactionsQueryCache);
  events.on("categoriesChanged", invalidateTransactionsQueryCache);
  events.on("sourcesChanged", invalidateTransactionsQueryCache);
}

const EN_IN_SEARCH_DATE_FORMATTER =
  typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function"
    ? new Intl.DateTimeFormat("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : null;

function formatSearchDateEnIn(dateObj) {
  if (!dateObj) return "";
  try {
    if (EN_IN_SEARCH_DATE_FORMATTER) {
      return EN_IN_SEARCH_DATE_FORMATTER.format(dateObj).toLowerCase();
    }
  } catch (_) {
    // Fallback below if Intl formatter throws in constrained runtimes
  }
  return dateObj
    .toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    })
    .toLowerCase();
}

function yieldToEventLoop() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function queryTransactionsWithSummary({
  limit = 30,
  offset = 0,
  searchQuery = "",
  filterType = "all",
  period = "all",
  sortMode = "newest",
} = {}) {
  try {
    const safeOffset = Math.max(0, Number(offset || 0));
    const safeLimit = Math.max(1, Number(limit || 30));
    const normalizedPeriod = String(period || "all");
    const normalizedFilter = String(filterType || "all");
    const normalizedSort = String(sortMode || "newest");
    const trimmedQuery = String(searchQuery || "").trim().toLowerCase();
    const cacheKey = `${normalizedPeriod}|${normalizedFilter}|${normalizedSort}|${trimmedQuery}`;

    if (
      safeOffset > 0 &&
      lastQueryCache &&
      lastQueryCache.revision === queryDataRevision &&
      lastQueryCache.key === cacheKey
    ) {
      const cachedItems = lastQueryCache.sorted.slice(safeOffset, safeOffset + safeLimit);
      return {
        items: cachedItems,
        totalCount: lastQueryCache.totalCount,
        hasMore: safeOffset + cachedItems.length < lastQueryCache.totalCount,
        summary: lastQueryCache.summary,
      };
    }

    const periodRange = getQuickPeriodRange(normalizedPeriod);
    let txQueryPromise;

    if (Platform.OS !== "web" && periodRange) {
      // Pad UTC date bounds by +/- 48 hours so timezone offsets around midnight never miss records
      const startBound = new Date(periodRange.startMs - 48 * 3600 * 1000).toISOString().slice(0, 10);
      const endBound = new Date(periodRange.endMs + 48 * 3600 * 1000).toISOString().slice(0, 10);
      txQueryPromise = executeSql(
        `SELECT * FROM transactions
         WHERE (date >= ? AND date < ?)
            OR date IS NULL
            OR date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
            OR (
              transfer_group_id IS NOT NULL
              AND transfer_group_id != ''
              AND transfer_group_id IN (
                SELECT transfer_group_id FROM transactions WHERE date >= ? AND date < ?
              )
            )`,
        [startBound, endBound, startBound, endBound]
      );
    } else {
      txQueryPromise = executeSql("SELECT * FROM transactions");
    }

    const [txRes, catRes, srcRes] = await Promise.all([
      txQueryPromise,
      executeSql("SELECT * FROM categories"),
      executeSql("SELECT * FROM sources"),
    ]);

    const rawTransactions = sqlRowsToArray(txRes);
    const categories = sqlRowsToArray(catRes);
    const sources = sqlRowsToArray(srcRes);

    if (rawTransactions.length > 500) {
      await yieldToEventLoop();
    }

    const categoryNameById = new Map();
    categories.forEach((c) => categoryNameById.set(String(c.id), c.name || ""));

    const sourceNameById = new Map();
    sources.forEach((s) => sourceNameById.set(String(s.id), s.name || ""));

    const transferGroupBuckets = new Map();
    const canonicalTransactions = [];

    for (const t of rawTransactions) {
      const groupId = t.transfer_group_id ? String(t.transfer_group_id).trim() : "";
      if (groupId) {
        if (!transferGroupBuckets.has(groupId)) {
          transferGroupBuckets.set(groupId, []);
        }
        transferGroupBuckets.get(groupId).push(t);
      } else {
        const rawType = String(t.type || "expense").toLowerCase();
        const normalizedType =
          rawType === "transfer" || t.is_transfer === 1 ? "transfer" : rawType === "income" ? "income" : "expense";
        canonicalTransactions.push({
          ...t,
          type: normalizedType,
          category_name: categoryNameById.get(String(t.category_id)) || null,
          source_name: sourceNameById.get(String(t.source_id)) || null,
          to_source_name: t.toAccount ? sourceNameById.get(String(t.toAccount)) || null : null,
        });
      }
    }

    for (const [, pairRows] of transferGroupBuckets.entries()) {
      const debit = pairRows.find((r) => r.direction === "debit" || r.type === "expense") || pairRows[0];
      const credit = pairRows.find(
        (r) => r.id !== debit?.id && (r.direction === "credit" || r.type === "income"),
      ) || pairRows.find((r) => r.id !== debit?.id);

      const fromId = debit?.source_id ?? pairRows[0]?.source_id ?? null;
      const toId = credit?.source_id ?? null;

      canonicalTransactions.push({
        ...(debit || pairRows[0]),
        type: "transfer",
        category_name: categoryNameById.get(String((debit || pairRows[0])?.category_id)) || null,
        source_id: fromId,
        source_name: fromId != null ? sourceNameById.get(String(fromId)) || null : null,
        toAccount: toId,
        to_source_name: toId != null ? sourceNameById.get(String(toId)) || null : null,
        amount: debit?.amount ?? credit?.amount ?? pairRows[0]?.amount ?? 0,
        is_transfer: 1,
      });
    }

    const dateMsMap = new WeakMap();

    const scopedTransactions = canonicalTransactions.filter((item) => {
      const parsedDate = parseTransactionDate(item.date);
      const dateMs = parsedDate ? parsedDate.getTime() : 0;

      if (periodRange) {
        if (!parsedDate) return false;
        if (dateMs < periodRange.startMs || dateMs >= periodRange.endMs) {
          return false;
        }
      }

      dateMsMap.set(item, dateMs);

      if (trimmedQuery.length > 0) {
        const notes = String(item.notes || "").toLowerCase();
        const catName = String(item.category_name || "").toLowerCase();
        const srcName = String(item.source_name || "").toLowerCase();
        const toSrcName = String(item.to_source_name || "").toLowerCase();
        const amtText = String(item.amount ?? "").toLowerCase();
        const dateText = parsedDate ? formatSearchDateEnIn(parsedDate) : "";

        if (
          !notes.includes(trimmedQuery) &&
          !catName.includes(trimmedQuery) &&
          !srcName.includes(trimmedQuery) &&
          !toSrcName.includes(trimmedQuery) &&
          !amtText.includes(trimmedQuery) &&
          !dateText.includes(trimmedQuery)
        ) {
          return false;
        }
      }

      return true;
    });

    const summary = scopedTransactions.reduce(
      (acc, item) => {
        const amount = Number(item.amount || 0);
        const isCounted = item.is_counted !== 0;
        acc.allCount += 1;
        if (!isCounted) acc.uncountedCount += 1;

        if (item.type === "expense") {
          acc.expenseCount += 1;
          if (isCounted) acc.totalExpense += amount;
        } else if (item.type === "income") {
          acc.incomeCount += 1;
          if (isCounted) acc.totalIncome += amount;
        } else if (item.type === "transfer") {
          acc.transferCount += 1;
          if (isCounted) acc.totalTransfer += amount;
        }
        return acc;
      },
      {
        allCount: 0,
        expenseCount: 0,
        incomeCount: 0,
        transferCount: 0,
        totalExpense: 0,
        totalIncome: 0,
        totalTransfer: 0,
        netFlow: 0,
        uncountedCount: 0,
      },
    );
    summary.netFlow = summary.totalIncome - summary.totalExpense;

    const typeFiltered =
      filterType && filterType !== "all"
        ? scopedTransactions.filter((item) => item.type === filterType)
        : scopedTransactions;

    if (typeFiltered.length > 500) {
      await yieldToEventLoop();
    }

    const sorted = [...typeFiltered].sort((a, b) => {
      const da = dateMsMap.get(a) ?? (parseTransactionDate(a.date)?.getTime() || 0);
      const db = dateMsMap.get(b) ?? (parseTransactionDate(b.date)?.getTime() || 0);

      if (sortMode === "oldest") {
        if (da !== db) return da - db;
        return Number(a.id || 0) - Number(b.id || 0);
      }
      if (sortMode === "highest") {
        const diff = Number(b.amount || 0) - Number(a.amount || 0);
        if (diff !== 0) return diff;
      }
      if (sortMode === "lowest") {
        const diff = Number(a.amount || 0) - Number(b.amount || 0);
        if (diff !== 0) return diff;
      }

      if (db !== da) return db - da;
      return Number(b.id || 0) - Number(a.id || 0);
    });

    lastQueryCache = {
      revision: queryDataRevision,
      key: cacheKey,
      sorted,
      totalCount: sorted.length,
      summary,
    };

    const items = sorted.slice(safeOffset, safeOffset + safeLimit);

    return {
      items,
      totalCount: sorted.length,
      hasMore: safeOffset + items.length < sorted.length,
      summary,
    };
  } catch (error) {
    console.error("Error in queryTransactionsWithSummary:", error);
    throw error;
  }
}
