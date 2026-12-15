import { Platform } from "react-native";
import { executeSql } from "../database/db";
import { createTransaction, createTransfer } from "./transactions";
import { emit } from "./events";
import {
  BILL_STATUS,
  computeBillStatus,
  todayStr,
  daysBetween,
  monthKey,
  generateOccurrenceDates,
} from "./billUtils";
import { runCreditCardStatementScheduler } from "./creditCardScheduler";
import { syncBillNotifications } from "./notificationService";

// ─── helpers ─────────────────────────────────────────────────────────────────
function rowsToArray(res) {
  const rows = [];
  for (let i = 0; i < res.rows.length; i++) rows.push(res.rows.item(i));
  return rows;
}

function normalizeBill(row) {
  if (!row || row.deleted_at) return null;
  const status = computeBillStatus(row);
  return { ...row, status, is_paid: status === BILL_STATUS.PAID ? 1 : 0 };
}

function nowIso() {
  return new Date().toISOString();
}
export function emitBillsChanged() {
  emit("billsChanged");
  syncBillNotifications().catch(e => console.warn('Failed to sync bill notifications', e));
}

async function fetchAllBillsRaw() {
  const res = await executeSql(`SELECT * FROM bills`, []);
  return rowsToArray(res).filter((r) => !r.deleted_at);
}

// ─── bill_linked_transactions ─────────────────────────────────────────────────
export async function createBillLinkedTransactionsTable() {
  await executeSql(`
    CREATE TABLE IF NOT EXISTS bill_linked_transactions (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_id        INTEGER NOT NULL,
      transaction_id INTEGER NOT NULL,
      linked_at      TEXT DEFAULT (datetime('now')),
      UNIQUE(bill_id, transaction_id)
    )
  `);
}

export async function addTransactionToBill(billId, transactionId) {
  try {
    await executeSql(
      `INSERT OR IGNORE INTO bill_linked_transactions (bill_id, transaction_id) VALUES (?, ?)`,
      [billId, transactionId],
    );

    const res = await executeSql(
      `SELECT * FROM bill_linked_transactions WHERE bill_id = ?`,
      [billId],
    );
  } catch (e) {
    console.log(e);
  }
}

export async function removeTransactionFromBill(billId, transactionId) {
  // 1. Remove the bill ↔ transaction link
  await executeSql(
    `DELETE FROM bill_linked_transactions
     WHERE bill_id = ? AND transaction_id = ?`,
    [billId, transactionId],
  );

  // 2. Check whether any transactions are still linked
  const remaining = rowsToArray(
    await executeSql(
      `SELECT * FROM bill_linked_transactions
       WHERE bill_id = ?`,
      [billId],
    ),
  );

  // 3. If no transactions remain, the bill is no longer paid
  if (remaining.length === 0) {
    const now = nowIso();

    await executeSql(
      `UPDATE bills
       SET
         status = ?,
         is_paid = ?,
         linked_transaction_id = NULL,
         paid_at = NULL,
         updated_at = ?
       WHERE id = ?`,
      [BILL_STATUS.PENDING, 0, now, billId],
    );

    // 4. If this bill is linked to a credit-card statement,
    //    reset that statement back to generated/unpaid.
    await executeSql(
      `UPDATE credit_card_statements
       SET status = ?, payments = 0
       WHERE bill_id = ?`,
      ["generated", billId],
    );

    console.log("[removeTransactionFromBill] Bill reset to pending:", billId);

    console.log(
      "[removeTransactionFromBill] Credit card statement reset to generated:",
      billId,
    );
  } else {
    // If there are still linked transactions, update the bill's linked_transaction_id 
    // to point to one of the remaining ones. Otherwise, it might still point to the 
    // unlinked transaction, causing it to be re-linked on app restart by init.js.
    await executeSql(
      `UPDATE bills
       SET linked_transaction_id = ?
       WHERE id = ?`,
      [remaining[0].transaction_id, billId],
    );
    await syncBillPaymentStatus(billId);
  }

  emitBillsChanged();
}

export async function getBillLinkedTransactions(billId) {
  try {
    const res = await executeSql(
      `SELECT t.*, s.name as source_name, s.color as source_color, s.icon as source_icon,
              c.name as category_name, c.icon as category_icon, c.color as category_color
       FROM bill_linked_transactions blt
       JOIN transactions t ON t.id = blt.transaction_id
       LEFT JOIN sources s ON s.id = t.source_id
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE blt.bill_id = ?
       ORDER BY t.date DESC`,
      [billId],
    );
    return rowsToArray(res);
  } catch (e) {
    // Web fallback (localStorage executeSql doesn't support JOIN)
    const links = rowsToArray(
      await executeSql(
        `SELECT * FROM bill_linked_transactions WHERE bill_id = ?`,
        [billId],
      ),
    );

    const transactions = rowsToArray(
      await executeSql(`SELECT * FROM transactions`, []),
    );

    const sources = rowsToArray(await executeSql(`SELECT * FROM sources`, []));

    const categories = rowsToArray(
      await executeSql(`SELECT * FROM categories`, []),
    );

    return links
      .map((link) => {
        const tx = transactions.find((t) => t.id == link.transaction_id);
        if (!tx) return null;

        const src = sources.find((s) => s.id == tx.source_id);
        const cat = categories.find((c) => c.id == tx.category_id);

        return {
          ...tx,
          source_name: src?.name,
          source_color: src?.color,
          source_icon: src?.icon,
          category_name: cat?.name,
          category_icon: cat?.icon,
          category_color: cat?.color,
        };
      })
      .filter(Boolean)
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }
}


export function calcBillPaidAmount(linkedTxs) {
  if (!linkedTxs || linkedTxs.length === 0) return 0;
  const seenTransferGroups = new Set();
  let total = 0;
  for (const tx of linkedTxs) {
    if (!tx) continue;
    if (tx.transfer_group_id) {
      if (seenTransferGroups.has(tx.transfer_group_id)) continue;
      seenTransferGroups.add(tx.transfer_group_id);
    }
    total += Number(tx.amount || 0);
  }
  return Math.round(total * 100) / 100;
}

async function fetchTransactionsByIds(txIds) {
  const uniqueIds = Array.from(
    new Set((txIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))
  );
  const txMap = new Map();
  if (uniqueIds.length === 0) return txMap;

  const CHUNK_SIZE = 400;
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    const res = await executeSql(
      `SELECT id, amount, transfer_group_id, type, direction FROM transactions WHERE id IN (${placeholders})`,
      chunk
    );
    for (let j = 0; j < res.rows.length; j++) {
      const t = res.rows.item(j);
      txMap.set(Number(t.id), t);
    }
  }
  return txMap;
}

async function fetchLinksForBillIds(billIds) {
  const uniqueBillIds = Array.from(
    new Set((billIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))
  );
  if (uniqueBillIds.length === 0) return [];

  if (Platform.OS === "web") {
    const allLinksRes = await executeSql(`SELECT * FROM bill_linked_transactions`, []);
    const billIdSet = new Set(uniqueBillIds);
    return rowsToArray(allLinksRes).filter((l) => billIdSet.has(Number(l.bill_id)));
  }

  const allLinks = [];
  const CHUNK_SIZE = 400;
  for (let i = 0; i < uniqueBillIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueBillIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    const res = await executeSql(
      `SELECT * FROM bill_linked_transactions WHERE bill_id IN (${placeholders})`,
      chunk
    );
    for (let j = 0; j < res.rows.length; j++) {
      allLinks.push(res.rows.item(j));
    }
  }
  return allLinks;
}

async function getCreditCardIdForBill(billId) {
  if (!billId) return null;
  try {
    const stmtRes = await executeSql(
      `SELECT card_id FROM credit_card_statements WHERE bill_id = ? LIMIT 1`,
      [billId]
    );
    if (stmtRes.rows.length > 0 && stmtRes.rows.item(0).card_id != null) {
      return Number(stmtRes.rows.item(0).card_id);
    }
    const billRes = await executeSql(
      `SELECT parent_bill_id FROM bills WHERE id = ? LIMIT 1`,
      [billId]
    );
    if (billRes.rows.length > 0 && billRes.rows.item(0).parent_bill_id != null) {
      const parentId = Number(billRes.rows.item(0).parent_bill_id);
      const ccRes = await executeSql(
        `SELECT id FROM credit_cards WHERE payment_bill_id = ? LIMIT 1`,
        [parentId]
      );
      if (ccRes.rows.length > 0) {
        return Number(ccRes.rows.item(0).id);
      }
    }
  } catch (e) {}
  return null;
}

async function enrichBillsWithPaymentInfo(billsList) {
  if (!billsList || billsList.length === 0) return [];
  try {
    const billIds = billsList.map((b) => Number(b?.id)).filter((id) => Number.isFinite(id) && id > 0);
    const allLinks = await fetchLinksForBillIds(billIds);

    const txIds = [];
    for (const link of allLinks) {
      if (link?.transaction_id != null) txIds.push(link.transaction_id);
    }
    for (const bill of billsList) {
      if (bill?.linked_transaction_id != null) txIds.push(bill.linked_transaction_id);
    }

    const txMap = await fetchTransactionsByIds(txIds);

    const linksByBill = new Map();
    for (const link of allLinks) {
      const bid = Number(link.bill_id);
      if (!linksByBill.has(bid)) linksByBill.set(bid, []);
      const tx = txMap.get(Number(link.transaction_id));
      if (tx) linksByBill.get(bid).push(tx);
    }

    return billsList.map((bill) => {
      if (!bill) return null;
      if (bill.is_deleted || bill.status === 'deleted') return bill;
      const txsForBill = linksByBill.get(Number(bill.id)) || [];
      if (txsForBill.length === 0 && bill.linked_transaction_id) {
        const legacyTx = txMap.get(Number(bill.linked_transaction_id));
        if (legacyTx) txsForBill.push(legacyTx);
      }
      const totalPaid = calcBillPaidAmount(txsForBill);
      const billAmount = Number(bill.amount || 0);
      const roundedPaid = Math.round(totalPaid * 100);
      const roundedAmount = Math.round(billAmount * 100);
      const isCompletelyPaid =
        (roundedAmount > 0 ? roundedPaid >= roundedAmount : roundedPaid > 0) ||
        bill.status === BILL_STATUS.PAID ||
        Number(bill.is_paid) === 1;
      const isPartiallyPaid = roundedPaid > 0 && !isCompletelyPaid;
      const remainingAmount = Math.max(0, Math.round(roundedAmount - roundedPaid) / 100);

      return {
        ...bill,
        paid_amount: totalPaid,
        total_paid: totalPaid,
        remaining_amount: remainingAmount,
        is_partially_paid: isPartiallyPaid,
        is_completely_paid: isCompletelyPaid,
        linked_tx_count: txsForBill.length,
        status: isCompletelyPaid ? BILL_STATUS.PAID : (isPartiallyPaid ? BILL_STATUS.PARTIALLY_PAID : bill.status),
        is_paid: isCompletelyPaid ? 1 : (isPartiallyPaid ? 0 : bill.is_paid),
      };
    }).filter(Boolean);
  } catch (e) {
    return billsList;
  }
}

/**
 * Synchronizes payment across any paired duplicate bills in the same recurring cycle
 * (e.g. parent template and child occurrence for the initial cycle, or duplicate child rows).
 * This ensures that paying one bill automatically resolves its duplicate so the user
 * can never be prompted to pay duplicate bills for the same period.
 */
export async function syncRecurringCycleDuplicatesOnPayment(bill, { paidAt, txId }) {
  if (!bill) return;
  const isChild = Boolean(bill.parent_bill_id);
  const isTemplate = Number(bill.is_recurring) === 1 && !bill.parent_bill_id;
  if (!isChild && !isTemplate) return;

  const templateId = isChild ? Number(bill.parent_bill_id) : Number(bill.id);
  const template = isChild ? await getBillById(templateId) : bill;
  if (!template) return;

  const templateKey = getRecurrenceOccurrenceKey(
    template.recurrence_type,
    template.due_date,
    template.recurrence_interval,
  );
  const billKey = bill.recurrence_occurrence_key ||
    getRecurrenceOccurrenceKey(
      template.recurrence_type,
      bill.due_date,
      template.recurrence_interval,
    );
  const billMonth = bill.due_date ? String(bill.due_date).slice(0, 7) : null;
  const now = nowIso();

  // 1. If bill is child and matches template's initial cycle, sync template:
  if (isChild && template) {
    const isInitialCycle = (templateKey && billKey && String(templateKey) === String(billKey)) ||
      (template.due_date && billMonth && String(template.due_date).slice(0, 7) === billMonth);

    if (isInitialCycle && Number(template.is_paid) !== 1) {
      await executeSql(
        `UPDATE bills
         SET status = ?, is_paid = 1, paid_at = ?, linked_transaction_id = ?, updated_at = ?
         WHERE id = ?`,
        [BILL_STATUS.PAID, paidAt || now, txId, now, template.id],
      );
      if (txId) {
        await addTransactionToBill(template.id, txId);
      }
    }
  }

  // 2. Query any other child bills for this template with the same cycle:
  const siblingRes = await executeSql(
    `SELECT * FROM bills WHERE parent_bill_id = ? AND id != ? AND deleted_at IS NULL`,
    [templateId, bill.id],
  );
  const siblings = rowsToArray(siblingRes);

  for (const sibling of siblings) {
    const sKey = sibling.recurrence_occurrence_key ||
      getRecurrenceOccurrenceKey(
        template.recurrence_type,
        sibling.due_date,
        template.recurrence_interval,
      );
    const sMonth = sibling.due_date ? String(sibling.due_date).slice(0, 7) : null;

    const matchesCycle = (billKey && sKey && String(billKey) === String(sKey)) ||
      (billMonth && sMonth && billMonth === sMonth) ||
      (isTemplate && templateKey && sKey && String(templateKey) === String(sKey));

    if (matchesCycle && Number(sibling.is_paid) !== 1) {
      await executeSql(
        `UPDATE bills
         SET status = ?, is_paid = 1, paid_at = ?, linked_transaction_id = ?, updated_at = ?
         WHERE id = ?`,
        [BILL_STATUS.PAID, paidAt || now, txId, now, sibling.id],
      );
      if (txId) {
        await addTransactionToBill(sibling.id, txId);
      }
    }
  }
}

export async function syncBillPaymentStatus(billId) {
  if (!billId) return;

  const now = nowIso();
  const billRes = await executeSql(`SELECT * FROM bills WHERE id = ?`, [billId]);
  if (!billRes.rows.length) return;
  const bill = billRes.rows.item(0);

  const linkedTxs = await getBillLinkedTransactions(billId);
  const totalPaid = calcBillPaidAmount(linkedTxs);
  const billAmount = Number(bill.amount || 0);
  const roundedPaid = Math.round(totalPaid * 100);
  const roundedAmount = Math.round(billAmount * 100);
  const isFullyPaid = roundedAmount > 0 ? roundedPaid >= roundedAmount : roundedPaid > 0;

  if (linkedTxs.length === 0) {
    if (!bill.deleted_at) {
      // Reset status to pending when unpaid
      await executeSql(
        `UPDATE bills
         SET status = ?, is_paid = 0, linked_transaction_id = NULL, paid_at = NULL, updated_at = ?
         WHERE id = ?`,
        [BILL_STATUS.PENDING, now, billId]
      );
    } else {
      await executeSql(
        `UPDATE bills SET linked_transaction_id = NULL, updated_at = ? WHERE id = ?`,
        [now, billId]
      );
    }

    await executeSql(
      `UPDATE credit_card_statements
       SET status = 'generated', payments = 0
       WHERE bill_id = ?`,
      [billId]
    );
  } else if (isFullyPaid) {
    const latestTx = linkedTxs[0];
    const paidAt = latestTx?.date || now;
    const primaryTxId = latestTx?.id || null;

    if (!bill.deleted_at) {
      await executeSql(
        `UPDATE bills
         SET status = ?, is_paid = 1, paid_at = ?, linked_transaction_id = ?, updated_at = ?
         WHERE id = ?`,
        [BILL_STATUS.PAID, paidAt, primaryTxId, now, billId]
      );
      try {
        await syncRecurringCycleDuplicatesOnPayment(bill, { paidAt, txId: primaryTxId });
      } catch (e) {
        console.warn("[syncBillPaymentStatus] Duplicate sync warning:", e);
      }
    }

    await executeSql(
      `UPDATE credit_card_statements
       SET status = 'paid', payments = closing_balance
       WHERE bill_id = ?`,
      [billId]
    );
  } else {
    // Partially paid: totalPaid > 0 && totalPaid < billAmount
    const latestTx = linkedTxs[0];
    const primaryTxId = latestTx?.id || null;
    const computed = computeBillStatus({ ...bill, status: 'pending', is_paid: 0 });

    if (!bill.deleted_at) {
      await executeSql(
        `UPDATE bills
         SET status = ?, is_paid = 0, paid_at = NULL, linked_transaction_id = ?, updated_at = ?
         WHERE id = ?`,
        ["partially_paid", primaryTxId, now, billId]
      );
    }

    await executeSql(
      `UPDATE credit_card_statements
       SET status = 'generated', payments = ?
       WHERE bill_id = ?`,
      [totalPaid, billId]
    );
  }

  return { totalPaid, billAmount, isFullyPaid, linkedCount: linkedTxs.length };
}


/**
 * Cleans up any legacy duplicate links where both debit and credit legs
 * of the same transfer were linked to the same bill. Retains the expense leg
 * and unlinks the credit leg.
 */
export async function cleanupDuplicateTransferBillLinks() {
  try {
    const bltRes = await executeSql(`SELECT * FROM bill_linked_transactions`, []);
    const bltRows = rowsToArray(bltRes);
    if (!bltRows || bltRows.length === 0) return;

    const txRes = await executeSql(
      `SELECT id, type, direction, transfer_group_id FROM transactions WHERE transfer_group_id IS NOT NULL`,
      []
    );
    const txRows = rowsToArray(txRes);
    const txMap = new Map(txRows.map((t) => [Number(t.id), t]));

    // Group links by bill_id and transfer_group_id
    const groupMap = new Map();
    for (const link of bltRows) {
      const tx = txMap.get(Number(link.transaction_id));
      if (!tx || !tx.transfer_group_id) continue;
      const key = `${link.bill_id}_${tx.transfer_group_id}`;
      if (!groupMap.has(key)) groupMap.set(key, []);
      groupMap.get(key).push({ ...link, ...tx });
    }

    for (const [, items] of groupMap.entries()) {
      if (items.length > 1) {
        // Multiple legs linked to the same bill: retain expense leg, remove credit leg(s)
        const creditLegs = items.filter(
          (t) => t.type === "income" || t.direction === "credit"
        );
        for (const cl of creditLegs) {
          await executeSql(
            `DELETE FROM bill_linked_transactions WHERE bill_id = ? AND transaction_id = ?`,
            [cl.bill_id, cl.transaction_id]
          );
          await executeSql(
            `UPDATE transactions SET bill_id = NULL WHERE id = ? AND bill_id = ?`,
            [cl.transaction_id, cl.bill_id]
          );
        }
      }
    }
  } catch (err) {
    console.warn("[cleanupDuplicateTransferBillLinks] Error:", err);
  }
}

/**
 * Returns transfer group details for a transaction if it belongs to a transfer,
 * including expense leg and credit leg source names and IDs.
 */
export async function getTransferInfoForTransaction(transactionId) {
  if (!transactionId) return null;
  try {
    const txRes = await executeSql(
      `SELECT id, type, direction, source_id, amount, transfer_group_id FROM transactions WHERE id = ?`,
      [transactionId]
    );
    const txRows = rowsToArray(txRes);
    if (!txRows || txRows.length === 0 || !txRows[0].transfer_group_id) {
      return null;
    }
    const currentTx = txRows[0];
    const groupId = currentTx.transfer_group_id;

    const groupRes = await executeSql(
      `SELECT id, type, direction, source_id, amount FROM transactions WHERE transfer_group_id = ?`,
      [groupId]
    );
    const groupRows = rowsToArray(groupRes);
    if (!groupRows || groupRows.length === 0) return null;

    let expenseItem = groupRows.find(
      (t) => t.type === "expense" || t.direction === "debit"
    );
    let creditItem = groupRows.find(
      (t) => t.type === "income" || t.direction === "credit"
    );

    let expenseSourceName = "";
    let creditSourceName = "";
    try {
      const srcRes = await executeSql(`SELECT id, name FROM sources`, []);
      const sources = rowsToArray(srcRes);
      if (expenseItem?.source_id) {
        const s = sources.find((x) => Number(x.id) === Number(expenseItem.source_id));
        if (s) expenseSourceName = s.name;
      }
      if (creditItem?.source_id) {
        const s = sources.find((x) => Number(x.id) === Number(creditItem.source_id));
        if (s) creditSourceName = s.name;
      }
    } catch (e) { }

    return {
      isTransfer: true,
      groupId,
      expenseTxId: expenseItem?.id,
      expenseSourceName: expenseSourceName || "Source Account",
      expenseAmount: expenseItem?.amount,
      creditTxId: creditItem?.id,
      creditSourceName: creditSourceName || "Destination Account",
      creditAmount: creditItem?.amount,
      currentLeg:
        currentTx.direction === "credit" || currentTx.type === "income"
          ? "credit"
          : "expense",
    };
  } catch (err) {
    console.warn("[getTransferInfoForTransaction] Error:", err);
    return null;
  }
}

let _legacyTransferBillLinksCleaned = false;

export async function getBillsForTransaction(transactionId, includeDeleted = true) {
  if (!transactionId) return [];
  try {
    if (!_legacyTransferBillLinksCleaned) {
      _legacyTransferBillLinksCleaned = true;
      try {
        await cleanupDuplicateTransferBillLinks();
      } catch (cleanErr) { }
    }
    // Resolve all transaction IDs in the transfer group if this is a transfer
    let txIds = [transactionId];
    try {
      const txRes = await executeSql(
        `SELECT transfer_group_id, bill_id FROM transactions WHERE id = ?`,
        [transactionId]
      );
      if (txRes.rows.length > 0) {
        const row = txRes.rows.item(0);
        if (row.transfer_group_id) {
          const groupRes = await executeSql(
            `SELECT id, bill_id FROM transactions WHERE transfer_group_id = ?`,
            [row.transfer_group_id]
          );
          const gIds = [];
          for (let i = 0; i < groupRes.rows.length; i++) {
            gIds.push(groupRes.rows.item(i).id);
          }
          if (gIds.length > 0) txIds = gIds;
        }
      }
    } catch (e) {
      // transfer group lookup is non-critical fallback
    }

    const placeholders = txIds.map(() => '?').join(',');
    const deletedCondition = includeDeleted ? '' : 'AND b.deleted_at IS NULL';

    const res = await executeSql(
      `SELECT DISTINCT
        b.id,
        b.name,
        b.amount,
        b.due_date,
        b.status,
        b.is_paid,
        b.is_recurring,
        b.recurrence_type,
        b.category_id,
        b.source_id,
        b.notes,
        b.reminder_days_before,
        b.auto_pay,
        b.attachment_url,
        b.linked_transaction_id,
        b.created_at,
        b.updated_at,
        b.deleted_at
       FROM bills b
       LEFT JOIN bill_linked_transactions blt ON blt.bill_id = b.id
       WHERE (blt.transaction_id IN (${placeholders}) OR b.linked_transaction_id IN (${placeholders}))
         ${deletedCondition}`,
      [...txIds, ...txIds],
    );
    const rawBills = rowsToArray(res).map(row => {
      if (!row) return null;
      if (row.deleted_at) {
        return { ...row, status: 'deleted', is_paid: 0, is_deleted: true };
      }
      return normalizeBill(row);
    }).filter(Boolean);

    return await enrichBillsWithPaymentInfo(rawBills);
  } catch (e) {
    // Fallback if JOIN is unsupported (e.g. Web)
    try {
      let txIds = [transactionId];
      let directBillId = null;
      try {
        const txRes = await executeSql(
          `SELECT transfer_group_id, bill_id FROM transactions WHERE id = ?`,
          [transactionId]
        );
        if (txRes.rows.length > 0) {
          const row = txRes.rows.item(0);
          if (row.bill_id) directBillId = Number(row.bill_id);
          if (row.transfer_group_id) {
            const groupRes = await executeSql(
              `SELECT id, bill_id FROM transactions WHERE transfer_group_id = ?`,
              [row.transfer_group_id]
            );
            const gIds = [];
            for (let i = 0; i < groupRes.rows.length; i++) {
              gIds.push(groupRes.rows.item(i).id);
              if (groupRes.rows.item(i).bill_id) {
                directBillId = Number(groupRes.rows.item(i).bill_id);
              }
            }
            if (gIds.length > 0) txIds = gIds;
          }
        }
      } catch (err) { }

      const allBillsRes = await executeSql(
        includeDeleted ? `SELECT * FROM bills` : `SELECT * FROM bills WHERE deleted_at IS NULL`,
        []
      );
      const allBills = rowsToArray(allBillsRes);
      const linksRes = await executeSql(`SELECT * FROM bill_linked_transactions`, []);
      const links = rowsToArray(linksRes);

      const matchedBillIds = new Set();
      if (directBillId) {
        matchedBillIds.add(directBillId);
      }
      for (const link of links) {
        if (txIds.some((id) => Number(id) === Number(link.transaction_id))) {
          matchedBillIds.add(Number(link.bill_id));
        }
      }
      for (const b of allBills) {
        if (txIds.some((id) => Number(id) === Number(b.linked_transaction_id))) {
          matchedBillIds.add(Number(b.id));
        }
      }

      const rawBills = allBills
        .filter((b) => matchedBillIds.has(Number(b.id)))
        .map(row => {
          if (!row) return null;
          if (row.deleted_at) {
            return { ...row, status: 'deleted', is_paid: 0, is_deleted: true };
          }
          return normalizeBill(row);
        })
        .filter(Boolean);

      return await enrichBillsWithPaymentInfo(rawBills);
    } catch (err) {
      return [];
    }
  }
}

/**
 * Unlinks a bill from a transaction (including its transfer pair if applicable).
 * Clears junction table, updates transaction's bill_id, and synchronizes
 * the bill's payment status, remaining amounts, and any linked statements.
 */
export async function unlinkBillFromTransaction(billId, transactionId, options = {}) {
  if (!billId || !transactionId) return;
  const { skipCardScheduler = false, skipEvents = false } = options || {};

  // 1. Resolve all transaction IDs in the transfer group (if transfer)
  let txIds = [transactionId];
  try {
    const txRes = await executeSql(
      `SELECT transfer_group_id FROM transactions WHERE id = ?`,
      [transactionId]
    );
    if (txRes.rows.length > 0 && txRes.rows.item(0).transfer_group_id) {
      const groupRes = await executeSql(
        `SELECT id FROM transactions WHERE transfer_group_id = ?`,
        [txRes.rows.item(0).transfer_group_id]
      );
      const gIds = [];
      for (let i = 0; i < groupRes.rows.length; i++) {
        gIds.push(groupRes.rows.item(i).id);
      }
      if (gIds.length > 0) txIds = gIds;
    }
  } catch (err) {
    console.warn("[unlinkBillFromTransaction] Error resolving transfer group:", err);
  }

  // 2. Delete junction table links for all involved transactions
  for (const tid of txIds) {
    await executeSql(
      `DELETE FROM bill_linked_transactions WHERE bill_id = ? AND transaction_id = ?`,
      [billId, tid]
    );
  }

  // 3. Clear transactions.bill_id if set
  for (const tid of txIds) {
    await executeSql(
      `UPDATE transactions SET bill_id = NULL WHERE id = ? AND bill_id = ?`,
      [tid, billId]
    );
  }

  // 4. Synchronize bill payment status and statement totals
  await syncBillPaymentStatus(billId);

  // 5. Run scoped scheduler ONLY if this bill belongs to a credit card statement/template
  if (!skipCardScheduler) {
    try {
      const ccId = await getCreditCardIdForBill(billId);
      if (ccId) {
        await runCreditCardStatementScheduler({ cardIds: [ccId] });
      }
    } catch (schedErr) {
      console.warn("[unlinkBillFromTransaction] Scheduler sync warning:", schedErr);
    }
  }

  if (!skipEvents) {
    emitBillsChanged();
    emit("transactionsChanged");
  }
}

/**
 * Links a bill to a transaction (including its transfer pair if applicable).
 * Adds link to junction table, updates transaction bill_id, and synchronizes
 * bill payment status (partially paid vs fully paid) and credit card statements.
 */
export async function linkBillToTransaction(billId, transactionId, targetLeg = "expense", options = {}) {
  if (!billId || !transactionId) return;
  const { skipCardScheduler = false, skipEvents = false } = options || {};

  const now = nowIso();

  let targetTxId = transactionId;
  let otherTxIds = [];

  try {
    const txRes = await executeSql(
      `SELECT id, type, direction, transfer_group_id, date FROM transactions WHERE id = ?`,
      [transactionId]
    );
    const txRows = rowsToArray(txRes);
    if (txRows.length > 0) {
      const txRow = txRows[0];
      if (txRow.transfer_group_id) {
        const groupRes = await executeSql(
          `SELECT id, type, direction, date FROM transactions WHERE transfer_group_id = ?`,
          [txRow.transfer_group_id]
        );
        const groupItems = rowsToArray(groupRes);
        let expenseItem = null;
        let creditItem = null;

        for (const item of groupItems) {
          if (item.type === "expense" || item.direction === "debit") {
            expenseItem = item;
          } else if (item.type === "income" || item.direction === "credit") {
            creditItem = item;
          }
        }

        if (targetLeg === "credit" && creditItem) {
          targetTxId = creditItem.id;
          if (expenseItem) otherTxIds.push(expenseItem.id);
        } else {
          // Default to expense leg
          targetTxId = expenseItem ? expenseItem.id : txRow.id;
          if (creditItem) otherTxIds.push(creditItem.id);
        }
      }
    }
  } catch (err) {
    console.warn("[linkBillToTransaction] Error resolving transfer leg:", err);
  }

  // 2. Add ONLY the target leg to junction table
  await executeSql(
    `INSERT OR IGNORE INTO bill_linked_transactions (bill_id, transaction_id) VALUES (?, ?)`,
    [billId, targetTxId]
  );

  // 3. Update target transaction bill_id
  await executeSql(
    `UPDATE transactions SET bill_id = ? WHERE id = ?`,
    [billId, targetTxId]
  );

  // 4. Ensure non-target counterpart legs in transfer group are NOT linked to this bill
  for (const otherId of otherTxIds) {
    await executeSql(
      `DELETE FROM bill_linked_transactions WHERE bill_id = ? AND transaction_id = ?`,
      [billId, otherId]
    );
    await executeSql(
      `UPDATE transactions SET bill_id = NULL WHERE id = ? AND bill_id = ?`,
      [otherId, billId]
    );
  }

  // 5. Synchronize bill status (partially paid vs fully paid) and statement totals
  await syncBillPaymentStatus(billId);

  // 6. Run scoped credit card scheduler ONLY if this bill belongs to a credit card statement/template
  if (!skipCardScheduler) {
    try {
      const ccId = await getCreditCardIdForBill(billId);
      if (ccId) {
        await runCreditCardStatementScheduler({ cardIds: [ccId] });
      }
    } catch (schedErr) {
      console.warn("[linkBillToTransaction] Scheduler sync warning:", schedErr);
    }
  }

  if (!skipEvents) {
    emitBillsChanged();
    emit("transactionsChanged");
  }
}

/**
 * Returns available active bills that can be linked to the specified transaction.
 * Allows linking until the complete amount of the bill is paid, supporting multiple transactions.
 * Partially paid bills appear first with remaining amounts.
 */
export async function getAvailableBillsForTransactionLink(transactionId, preloadedLinkedBills = null) {
  try {
    // 1. Fetch currently linked bill IDs for this transaction (reuse if preloaded)
    const linkedBills = Array.isArray(preloadedLinkedBills)
      ? preloadedLinkedBills
      : await getBillsForTransaction(transactionId, true);
    const linkedBillIds = new Set(linkedBills.map((b) => Number(b.id)));

    // 2. Fetch all active bills
    const allBillsRes = await executeSql(
      `SELECT * FROM bills WHERE deleted_at IS NULL ORDER BY due_date DESC`,
      []
    );
    const allBills = rowsToArray(allBillsRes).map(normalizeBill).filter(Boolean);

    // 3. Fetch junction links & ONLY referenced transactions for payment calculation
    const allLinksRes = await executeSql(`SELECT * FROM bill_linked_transactions`, []);
    const allLinks = rowsToArray(allLinksRes);

    const referencedTxIds = [];
    for (const link of allLinks) {
      if (link?.transaction_id != null) referencedTxIds.push(link.transaction_id);
    }
    for (const b of allBills) {
      if (b?.linked_transaction_id != null) referencedTxIds.push(b.linked_transaction_id);
    }
    const txMap = await fetchTransactionsByIds(referencedTxIds);

    const linksByBill = new Map();
    for (const link of allLinks) {
      const bid = Number(link.bill_id);
      if (!linksByBill.has(bid)) linksByBill.set(bid, []);
      const tx = txMap.get(Number(link.transaction_id));
      if (tx) linksByBill.get(bid).push(tx);
    }

    // Filter candidate bills
    const candidateBills = [];
    for (const b of allBills) {
      // Exclude recurrence parent templates with amount == 0 or credit card templates
      const isCcTemplate =
        !b.parent_bill_id &&
        Number(b.is_recurring) === 1 &&
        (Number(b.amount || 0) === 0 || String(b.notes || '').startsWith('Recurring payment template for'));
      if (isCcTemplate) continue;

      // Exclude recurrence parent templates if child occurrences exist for its cycle
      if (!b.parent_bill_id && Number(b.is_recurring) === 1) {
        const tMonth = b.due_date ? String(b.due_date).slice(0, 7) : "";
        const tKey = getRecurrenceOccurrenceKey(b.recurrence_type, b.due_date, b.recurrence_interval);
        const hasChildOverride = allBills.some((child) => {
          if (Number(child.parent_bill_id) !== Number(b.id)) return false;
          const cMonth = child.due_date ? String(child.due_date).slice(0, 7) : "";
          const cKey = child.recurrence_occurrence_key ||
            getRecurrenceOccurrenceKey(b.recurrence_type, child.due_date, b.recurrence_interval);
          return (tKey && cKey && String(tKey) === String(cKey)) || (tMonth && cMonth === tMonth);
        });
        if (hasChildOverride) continue;
      }

      // Exclude bills already linked to this transaction
      if (linkedBillIds.has(Number(b.id))) continue;

      const txsForBill = linksByBill.get(Number(b.id)) || [];
      if (txsForBill.length === 0 && b.linked_transaction_id) {
        const legacyTx = txMap.get(Number(b.linked_transaction_id));
        if (legacyTx) txsForBill.push(legacyTx);
      }

      const totalPaid = calcBillPaidAmount(txsForBill);
      const billAmount = Number(b.amount || 0);
      const roundedPaid = Math.round(totalPaid * 100);
      const roundedAmount = Math.round(billAmount * 100);
      const isCompletelyPaid =
        (roundedAmount > 0 ? roundedPaid >= roundedAmount : roundedPaid > 0) ||
        b.status === BILL_STATUS.PAID ||
        String(b.status || '').toLowerCase() === 'paid' ||
        Number(b.is_paid) === 1;
      const isPartiallyPaid = roundedPaid > 0 && !isCompletelyPaid;
      const remainingAmount = Math.max(0, Math.round(roundedAmount - roundedPaid) / 100);

      // Exclude completely paid bills from link candidates
      if (isCompletelyPaid) continue;

      candidateBills.push({
        ...b,
        total_paid: totalPaid,
        paid_amount: totalPaid,
        remaining_amount: remainingAmount,
        linked_tx_count: txsForBill.length,
        is_partially_paid: isPartiallyPaid,
        is_completely_paid: isCompletelyPaid,
      });
    }

    // Deduplicate any redundant recurring cycle duplicates
    const seenRecurringCycles = new Set();
    const uniqueCandidates = [];
    for (const b of candidateBills) {
      if (b.is_recurring || b.parent_bill_id) {
        const templateId = Number(b.parent_bill_id || b.id);
        const dateStr = b.due_date ? String(b.due_date).slice(0, 10) : "";
        const cycleKey = b.recurrence_occurrence_key ||
          (b.recurrence_type && dateStr ? getRecurrenceOccurrenceKey(b.recurrence_type, dateStr, b.recurrence_interval) : null) ||
          dateStr.slice(0, 7) ||
          String(b.id);
        const cycleIdentity = `${templateId}_${cycleKey}`;
        if (seenRecurringCycles.has(cycleIdentity)) {
          continue;
        }
        seenRecurringCycles.add(cycleIdentity);
      }
      uniqueCandidates.push(b);
    }

    // Sort:
    // 1. Partially paid bills FIRST (actively in payment progress)
    // 2. Pending & Overdue bills NEXT
    // 3. Completely paid bills LAST
    uniqueCandidates.sort((a, b) => {
      // Priority 1: partially paid first
      const aPartial = a.is_partially_paid ? 1 : 0;
      const bPartial = b.is_partially_paid ? 1 : 0;
      if (aPartial !== bPartial) return bPartial - aPartial;

      // Priority 2: completely paid last
      const aComplete = a.is_completely_paid ? 1 : 0;
      const bComplete = b.is_completely_paid ? 1 : 0;
      if (aComplete !== bComplete) return aComplete - bComplete;

      // Priority 3: due date
      const da = a.due_date ? new Date(a.due_date).getTime() : 0;
      const db = b.due_date ? new Date(b.due_date).getTime() : 0;
      return db - da;
    });

    return uniqueCandidates;
  } catch (err) {
    console.warn("[getAvailableBillsForTransactionLink] Error:", err);
    return [];
  }
}

// ─── core createBill (internal, no backfill) ──────────────────────────────────

/**
 * Low-level insert — used internally by backfillBillOccurrences.
 * Never triggers another backfill (_skipBackfill is always true here).
 */
// ─── core createBill (internal, no backfill) ──────────────────────────────────

/**
 * Low-level insert.
 *
 * recurrence_occurrence_key is the stable identity of a recurring occurrence.
 *
 * Examples:
 *   YEARLY  -> 2026
 *   MONTHLY -> 2026-09
 *   DAILY   -> 2026-09-20
 *
 * IMPORTANT:
 * The key does NOT change when the user edits due_date.
 */
async function _insertBill({
  name,
  amount = 0,
  due_date = null,
  status = BILL_STATUS.PENDING,
  is_recurring = 0,
  recurrence_type = null,
  recurrence_interval = 1,
  recurrence_end_date = null,
  category_id = null,
  source_id = null,
  reminder_days_before = 2,
  auto_pay = 0,
  notes = null,
  attachment_url = null,
  paid_at = null,
  is_paid = 0,
  linked_transaction_id = null,
  parent_bill_id = null,
  recurrence_occurrence_key = null,
  recurrence_effective_date = null,
}) {
  const ts = nowIso();
  const res = await executeSql(
    `INSERT INTO bills (
      name,
      amount,
      due_date,
      status,
      is_recurring,
      recurrence_type,
      recurrence_interval,
      recurrence_end_date,
      category_id,
      source_id,
      reminder_days_before,
      auto_pay,
      notes,
      attachment_url,
      paid_at,
      is_paid,
      linked_transaction_id,
      parent_bill_id,
      recurrence_occurrence_key,
      recurrence_effective_date,
      created_at,
      updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      name,
      amount,
      due_date,
      status,
      is_recurring ? 1 : 0,
      recurrence_type,
      recurrence_interval || 1,
      recurrence_end_date,
      category_id,
      source_id,
      reminder_days_before ?? 2,
      auto_pay ? 1 : 0,
      notes,
      attachment_url,
      paid_at,
      is_paid ? 1 : 0,
      linked_transaction_id,
      parent_bill_id,
      recurrence_occurrence_key,
      recurrence_effective_date,
      ts,
      ts,
    ],
  );
  return res.insertId;
}

// ─── recurring occurrence migration ───────────────────────────────────────────

let recurrenceColumnReady = false;

async function ensureRecurringOccurrenceColumn() {
  if (recurrenceColumnReady) return;
  try {
    await executeSql(
      `ALTER TABLE bills
       ADD COLUMN recurrence_occurrence_key TEXT`,
      [],
    );
  } catch (e) {
    // Column already exists.
  }

  // New column:
  // Defines when the CURRENT recurrence rule became effective.
  //
  // Example:
  // Monthly: 2024-01-01
  // Changed to yearly: 2026-01-01
  //
  // Existing monthly occurrences before this date remain untouched.
  try {
    await executeSql(
      `ALTER TABLE bills
       ADD COLUMN recurrence_effective_date TEXT`,
      [],
    );
  } catch (e) {
    // Column already exists.
  }

  recurrenceColumnReady = true;
}

// ─── recurring occurrence deletion exclusions ────────────────────────────────

let recurrenceDeletionTableReady = false;

/**
 * Stores recurrence occurrences that the user intentionally deleted.
 *
 * IMPORTANT:
 * We cannot store this information in `bills` because the bill row is
 * permanently deleted.
 *
 * Example:
 * parent_bill_id = 172
 * recurrence_occurrence_key = "2026-09"
 *
 * This tells the recurrence engine:
 * "September 2026 was intentionally deleted — do not recreate it."
 */
async function ensureRecurringDeletionTable() {
  if (recurrenceDeletionTableReady) return;

  await executeSql(
    `CREATE TABLE IF NOT EXISTS bill_deleted_occurrences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_bill_id INTEGER NOT NULL,
      recurrence_occurrence_key TEXT NOT NULL,
      deleted_at TEXT DEFAULT (datetime('now')),
      UNIQUE(parent_bill_id, recurrence_occurrence_key)
    )`,
    [],
  );

  recurrenceDeletionTableReady = true;
}

/**
 * Remember that a recurring occurrence was intentionally deleted.
 */
async function markRecurringOccurrenceDeleted(
  parentBillId,
  recurrenceOccurrenceKey,
) {
  if (!parentBillId || !recurrenceOccurrenceKey) {
    return;
  }

  await ensureRecurringDeletionTable();

  await executeSql(
    `INSERT OR IGNORE INTO bill_deleted_occurrences (
      parent_bill_id,
      recurrence_occurrence_key,
      deleted_at
    )
    VALUES (?, ?, ?)`,
    [Number(parentBillId), String(recurrenceOccurrenceKey), nowIso()],
  );
}

/**
 * Get all intentionally deleted occurrence keys for a recurrence series.
 */
async function getDeletedOccurrenceKeys(parentBillId) {
  if (!parentBillId) {
    return new Set();
  }

  await ensureRecurringDeletionTable();

  const result = await executeSql(
    `SELECT recurrence_occurrence_key
     FROM bill_deleted_occurrences
     WHERE parent_bill_id = ?`,
    [Number(parentBillId)],
  );

  const keys = new Set();

  for (let i = 0; i < result.rows.length; i++) {
    const row = result.rows.item(i);

    if (row?.recurrence_occurrence_key) {
      keys.add(String(row.recurrence_occurrence_key));
    }
  }

  return keys;
}

/**
 * Returns the stable identity for a recurring occurrence.
 *
 * YEARLY:
 *   2026
 *
 * MONTHLY:
 *   2026-09
 *
 * WEEKLY:
 *   Uses the generated occurrence date.
 *
 * DAILY:
 *   2026-09-20
 *
 * The key represents the recurrence occurrence,
 * NOT the editable bill due date.
 */
function getRecurrenceOccurrenceKey(
  recurrenceType,
  occurrenceDate,
  recurrenceInterval = 1,
) {
  if (!occurrenceDate) return null;

  const date = String(occurrenceDate).slice(0, 10);

  if (!date || date.length < 10) return null;

  const type = String(recurrenceType || "").toLowerCase();

  const year = date.slice(0, 4);
  const month = date.slice(0, 7);

  if (type === "yearly" || type === "year" || type === "annual") {
    return year;
  }

  if (type === "monthly" || type === "month") {
    return month;
  }

  if (type === "weekly" || type === "week") {
    // Generated date is the occurrence identity.
    return `W:${date}`;
  }

  if (type === "daily" || type === "day") {
    return date;
  }

  // Fallback for custom recurrence types.
  return `${type || "custom"}:${date}:${recurrenceInterval || 1}`;
}

/**
 * Backward compatibility:
 *
 * Existing child bills created before recurrence_occurrence_key existed
 * don't have a key.
 *
 * We infer the key from their original due_date.
 *
 * IMPORTANT:
 * This only happens once and stores the inferred key permanently.
 */
async function backfillMissingOccurrenceKeys(template) {
  if (!template || !template.is_recurring) return;

  await ensureRecurringOccurrenceColumn();

  const childrenRes = await executeSql(
    `SELECT id, due_date, recurrence_occurrence_key
     FROM bills
     WHERE parent_bill_id = ?
       AND deleted_at IS NULL`,
    [template.id],
  );

  const children = rowsToArray(childrenRes);
  for (const child of children) {
    if (child.recurrence_occurrence_key) continue;
    if (!child.due_date) continue;
    const key = getRecurrenceOccurrenceKey(
      template.recurrence_type,
      child.due_date,
      template.recurrence_interval,
    );
    if (!key) continue;
    await executeSql(
      `UPDATE bills
       SET recurrence_occurrence_key = ?,
           updated_at = ?
       WHERE id = ?`,
      [key, nowIso(), child.id],
    );
  }
}

// ─── backfill ─────────────────────────────────────────────────────────────────

/**
 * FIX: Generates ALL occurrences up to recurrence_end_date (or today if no
 * end date is set), instead of capping to the current month.
 *
 * Root cause of the original bug:
 *   The old code computed `endOfCurrentMonth` and used it as the upper bound
 *   for `upTo`. If the bill was created in Nov 2021, `endOfCurrentMonth` was
 *   "2021-11-30" — meaning only the template's own date fell in that window,
 *   which was then skipped by the `continue` guard. Result: 0 child rows
 *   were ever inserted.
 *
 * Fix:
 *   - When `recurrence_end_date` is set, use it directly as `upTo`.
 *   - When it is not set, fall back to today's date so we don't generate
 *     unbounded future bills for open-ended recurring series.
 *
 * Called once:
 *  • After createBill for a recurring bill
 *  • After updateBill when recurrence settings change
 *
 * Safe to call multiple times — existing dates are queried from DB first
 * and skipped.
 */
export async function backfillBillOccurrences(templateId) {
  await ensureRecurringOccurrenceColumn();
  await ensureRecurringOccurrenceUniqueIndex();
  await ensureRecurringDeletionTable();

  const numericTemplateId = Number(templateId);

  if (!Number.isInteger(numericTemplateId) || numericTemplateId <= 0) {
    console.warn("[backfillBillOccurrences] Invalid template ID:", templateId);
    return;
  }

  // =========================================================
  // 1. LOAD RECURRING TEMPLATE
  // =========================================================

  const template = await getBillById(numericTemplateId);

  if (
    !template ||
    Number(template.is_recurring) !== 1 ||
    !template.recurrence_type ||
    !template.due_date
  ) {
    console.log("[backfillBillOccurrences] Not a valid recurring template:", {
      templateId: numericTemplateId,
    });
    return;
  }

  const templateDate = String(template.due_date).slice(0, 10);
  const type = String(template.recurrence_type || "").toUpperCase();
  if (type === "DAILY" || type === "WEEKLY") {
    console.log("[backfillBillOccurrences] Skipping unsupported frequency:", type);
    return;
  }

  const today = todayStr();

  // =========================================================
  // 2. DETERMINE EFFECTIVE START DATE
  // =========================================================
  //
  // For a bill created on:
  //
  //   2025-09-10
  //
  // monthly recurrence should generate:
  //
  //   2025-09-10  template
  //   2025-10-10
  //   2025-11-10
  //   ...
  //   2026-08-10
  //
  // September 2026 is NOT generated until its due date arrives.
  // =========================================================

  const effectiveDate = template.recurrence_effective_date || template.due_date;

  const effectiveDateOnly = String(effectiveDate).slice(0, 10);

  // =========================================================
  // 3. DETERMINE END DATE
  // =========================================================

  const now = new Date();
  const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const currentMonthEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(lastDayOfMonth).padStart(2, "0")}`;

  let upTo = currentMonthEnd;

  if (template.recurrence_end_date) {
    const recurrenceEndDate = String(template.recurrence_end_date).slice(0, 10);

    if (recurrenceEndDate < upTo) {
      upTo = recurrenceEndDate;
    }
  }

  // Nothing to generate yet.
  if (effectiveDateOnly > upTo) {
    console.log("[backfillBillOccurrences] Effective date is after upTo date:", {
      templateId: numericTemplateId,
      effectiveDateOnly,
      upTo,
    });
    return;
  }

  // =========================================================
  // 4. GENERATE EXPECTED DATES
  // =========================================================

  const expectedDates = generateOccurrenceDates(template, upTo);

  console.log("[backfillBillOccurrences] EXPECTED DATES:", {
    templateId: numericTemplateId,
    templateDate,
    effectiveDateOnly,
    upTo,
    count: expectedDates.length,
    dates: expectedDates,
  });

  // =========================================================
  // 5. LOAD DELETED OCCURRENCE KEYS
  // =========================================================

  const deletedOccurrenceKeys =
    await getDeletedOccurrenceKeys(numericTemplateId);

  // =========================================================
  // 6. LOAD ALL EXISTING CHILDREN
  // =========================================================
  // Keep this SELECT simple because the Web SQLite shim
  // supports basic SELECT/WHERE queries more reliably.
  // Filter deleted rows in JavaScript.

  const existingResult = await executeSql(
    `SELECT * FROM bills WHERE parent_bill_id = ?`,
    [numericTemplateId],
  );

  const existingChildren = rowsToArray(existingResult).filter(
    (row) => !row.deleted_at,
  );

  const existingOccurrenceKeys = new Set();

  for (const child of existingChildren) {
    let key = child.recurrence_occurrence_key;

    // Backward compatibility:
    // old occurrence rows may not have a key.
    if (!key && child.due_date) {
      key = getRecurrenceOccurrenceKey(
        template.recurrence_type,
        child.due_date,
        template.recurrence_interval,
      );

      // Permanently save the recovered key.
      if (key) {
        await executeSql(
          `UPDATE bills
           SET recurrence_occurrence_key = ?,
               updated_at = ?
           WHERE id = ?`,
          [String(key), nowIso(), child.id],
        );
      }
    }

    if (key) {
      existingOccurrenceKeys.add(String(key));
    }
  }

  console.log(
    "[backfillBillOccurrences] EXISTING CHILD KEYS:",
    Array.from(existingOccurrenceKeys),
  );

  console.log(
    "[backfillBillOccurrences] DELETED KEYS:",
    Array.from(deletedOccurrenceKeys),
  );

  // =========================================================
  // 7. CREATE ONLY MISSING OCCURRENCES
  // =========================================================

  const templateKey = getRecurrenceOccurrenceKey(
    template.recurrence_type,
    templateDate,
    template.recurrence_interval,
  );

  let createdCount = 0;

  for (const generatedDate of expectedDates) {
    if (!generatedDate) continue;

    const dueDateOnly = String(generatedDate).slice(0, 10);

    // Never generate anything before effective date.
    if (dueDateOnly < effectiveDateOnly) {
      continue;
    }

    // Never create a child for the template's own date.
    if (dueDateOnly === templateDate) {
      continue;
    }

    // Safety: never create bills beyond current month end.
    if (dueDateOnly > currentMonthEnd) {
      continue;
    }

    const occurrenceKey = getRecurrenceOccurrenceKey(
      template.recurrence_type,
      dueDateOnly,
      template.recurrence_interval,
    );

    if (!occurrenceKey) {
      continue;
    }

    const key = String(occurrenceKey);

    // Never create a child for the template's own occurrence cycle.
    if (templateKey && key === String(templateKey)) {
      continue;
    }

    // -------------------------------------------------------
    // User explicitly deleted this occurrence.
    // -------------------------------------------------------

    if (deletedOccurrenceKeys.has(key)) {
      console.log("[backfillBillOccurrences] SKIP DELETED:", {
        templateId: numericTemplateId,
        dueDate: dueDateOnly,
        key,
      });

      continue;
    }

    // -------------------------------------------------------
    // Already exists.
    // -------------------------------------------------------

    if (existingOccurrenceKeys.has(key)) {
      continue;
    }

    // -------------------------------------------------------
    // Create occurrence.
    // -------------------------------------------------------

    console.log("[backfillBillOccurrences] CREATE:", {
      templateId: numericTemplateId,
      dueDate: dueDateOnly,
      key,
    });

    await _insertBill({
      name: template.name,
      amount: template.amount,

      due_date: dueDateOnly,

      is_recurring: 0,
      recurrence_type: null,
      recurrence_interval: 1,
      recurrence_end_date: null,

      category_id: template.category_id,
      source_id: template.source_id,

      reminder_days_before: template.reminder_days_before,

      auto_pay: template.auto_pay,

      notes: template.notes,

      attachment_url: template.attachment_url,

      paid_at: null,
      is_paid: 0,
      linked_transaction_id: null,

      parent_bill_id: numericTemplateId,

      recurrence_occurrence_key: key,

      recurrence_effective_date: effectiveDateOnly,
    });

    // Important:
    // Prevent another occurrence with the same key
    // during THIS execution.
    existingOccurrenceKeys.add(key);

    createdCount++;
  }

  // =========================================================
  // 8. FINAL LOG
  // =========================================================

  console.log("[backfillBillOccurrences] COMPLETE:", {
    templateId: numericTemplateId,
    expectedCount: expectedDates.length,
    existingCount: existingOccurrenceKeys.size,
    createdCount,
    deletedCount: deletedOccurrenceKeys.size,
  });
}

// ─── public createBill ────────────────────────────────────────────────────────
export async function createBill(fields) {
  await ensureRecurringOccurrenceColumn();
  await ensureRecurringOccurrenceUniqueIndex();
  const newId = await _insertBill(fields);

  if (
    fields.is_recurring &&
    fields.recurrence_type &&
    fields.due_date &&
    !fields.parent_bill_id
  ) {
    await backfillBillOccurrences(newId);
  }

  emitBillsChanged();
  return newId;
}

// ─── getBillById ──────────────────────────────────────────────────────────────

export async function getBillById(id) {
  const res = await executeSql(`SELECT * FROM bills WHERE id = ?`, [id]);
  if (!res.rows.length) return null;
  const bill = normalizeBill(res.rows.item(0));
  if (!bill) return null;
  try {
    const linkedTxs = await getBillLinkedTransactions(id);
    const paidAmount = calcBillPaidAmount(linkedTxs);
    const billAmount = Number(bill.amount || 0);
    const roundedPaid = Math.round(paidAmount * 100);
    const roundedAmount = Math.round(billAmount * 100);
    const isCompletelyPaid =
      (roundedAmount > 0 ? roundedPaid >= roundedAmount : roundedPaid > 0) ||
      bill.status === BILL_STATUS.PAID ||
      Number(bill.is_paid) === 1;
    const isPartiallyPaid = roundedPaid > 0 && !isCompletelyPaid;
    return {
      ...bill,
      paid_amount: paidAmount,
      total_paid: paidAmount,
      remaining_amount: Math.max(0, Math.round(roundedAmount - roundedPaid) / 100),
      is_partially_paid: isPartiallyPaid,
      is_completely_paid: isCompletelyPaid,
      status: isCompletelyPaid ? BILL_STATUS.PAID : (isPartiallyPaid ? "partially_paid" : bill.status),
      is_paid: isCompletelyPaid ? 1 : (isPartiallyPaid ? 0 : bill.is_paid),
    };
  } catch (e) {
    return bill;
  }
}

// ─── getBillSeries ────────────────────────────────────────────────────────────

/**
 * FIX: No longer calls backfillBillOccurrences — read-only, safe to call
 * on every screen focus without creating duplicates.
 */

function deduplicateSeriesChildren(children, template) {
  if (!children || children.length <= 1) return children || [];
  const byCycle = new Map();
  for (const c of children) {
    const dateStr = c.due_date ? String(c.due_date).slice(0, 10) : "";
    const key = c.recurrence_occurrence_key ||
      (template && dateStr ? getRecurrenceOccurrenceKey(template.recurrence_type, dateStr, template.recurrence_interval) : null) ||
      (dateStr ? dateStr.slice(0, 7) : String(c.id));

    if (!byCycle.has(key)) {
      byCycle.set(key, [c]);
    } else {
      byCycle.get(key).push(c);
    }
  }

  const result = [];
  for (const group of byCycle.values()) {
    if (group.length === 1) {
      result.push(group[0]);
    } else {
      group.sort((a, b) => {
        const aPaid = (a.status === BILL_STATUS.PAID || a.status === BILL_STATUS.SKIPPED || a.is_paid) ? 1 : 0;
        const bPaid = (b.status === BILL_STATUS.PAID || b.status === BILL_STATUS.SKIPPED || b.is_paid) ? 1 : 0;
        if (aPaid !== bPaid) return bPaid - aPaid;
        return (b.id || 0) - (a.id || 0);
      });
      result.push(group[0]);
    }
  }
  return result;
}

export async function getBillSeries(templateId) {
  const template = await getBillById(templateId);
  if (!template) return [];

  // CC payment templates: is_recurring=1 but recurrence_type=null
  // Fetch children directly by parent_bill_id
  const isCCTemplate =
    template.is_recurring &&
    typeof template.notes === "string" &&
    template.notes.startsWith("Recurring payment template for");

  if (!template.is_recurring && !isCCTemplate) {
    return [template];
  }

  // For CC templates with no recurrence_type, skip the normal recurring logic
  // and just return all non-deleted children sorted by due_date
  if (isCCTemplate || !template.recurrence_type) {
    const allChildren = (await fetchAllBillsRaw())
      .filter((r) => Number(r.parent_bill_id) === Number(templateId))
      .map(normalizeBill)
      .filter(Boolean);

    const links = rowsToArray(
      await executeSql(`SELECT * FROM bill_linked_transactions`, []),
    );
    const transactions = rowsToArray(
      await executeSql(`SELECT * FROM transactions`, []),
    );

    const enriched = allChildren.map((bill) => {
      const billLinks = links.filter(
        (l) => Number(l.bill_id) === Number(bill.id),
      );
      const billTxs = billLinks
        .map((l) => transactions.find((t) => Number(t.id) === Number(l.transaction_id)))
        .filter(Boolean);
      const paidAmount = calcBillPaidAmount(billTxs);
      const billAmount = Number(bill.amount || 0);
      const roundedPaid = Math.round(paidAmount * 100);
      const roundedAmount = Math.round(billAmount * 100);
      const isCompletelyPaid =
        (roundedAmount > 0 ? roundedPaid >= roundedAmount : roundedPaid > 0) ||
        bill.status === BILL_STATUS.PAID ||
        Number(bill.is_paid) === 1;
      const isPartiallyPaid = roundedPaid > 0 && !isCompletelyPaid;
      return {
        ...bill,
        paid_amount: paidAmount,
        total_paid: paidAmount,
        remaining_amount: Math.max(0, Math.round(roundedAmount - roundedPaid) / 100),
        is_partially_paid: isPartiallyPaid,
        is_completely_paid: isCompletelyPaid,
        status: isCompletelyPaid ? BILL_STATUS.PAID : (isPartiallyPaid ? "partially_paid" : bill.status),
        is_paid: isCompletelyPaid ? 1 : (isPartiallyPaid ? 0 : bill.is_paid),
      };
    });

    return enriched.sort((a, b) =>
      (a.due_date || "").localeCompare(b.due_date || ""),
    );
  }

  // Normal recurring bill — existing logic below
  const allChildren = (await fetchAllBillsRaw())
    .filter((r) => Number(r.parent_bill_id) === Number(templateId))
    .map(normalizeBill)
    .filter(Boolean);

  const children = allChildren.filter((c) => !c.deleted_at);
  const dedupedChildren = deduplicateSeriesChildren(children, template);

  let activeTemplate = template;
  if (template.due_date) {
    const templateMonth = template.due_date.slice(0, 7);
    const templateKey = getRecurrenceOccurrenceKey(
      template.recurrence_type,
      template.due_date,
      template.recurrence_interval,
    );
    const templateDate = template.due_date ? String(template.due_date).slice(0, 10) : null;
    const deletedKeys = await getDeletedOccurrenceKeys(Number(templateId));
    const overrideChild = dedupedChildren.find(
      (c) =>
        (c.due_date && c.due_date.slice(0, 7) === templateMonth) ||
        (templateKey && c.recurrence_occurrence_key && String(c.recurrence_occurrence_key) === String(templateKey)),
    );
    if (overrideChild) activeTemplate = null;
    if (
      overrideChild ||
      (templateKey && deletedKeys.has(String(templateKey))) ||
      (templateDate && deletedKeys.has(templateDate))
    ) {
      activeTemplate = null;
    }
  }

  const series = activeTemplate ? [activeTemplate, ...dedupedChildren] : [...dedupedChildren];

  const links = rowsToArray(
    await executeSql(`SELECT * FROM bill_linked_transactions`, []),
  );
  const transactions = rowsToArray(
    await executeSql(`SELECT * FROM transactions`, []),
  );

  const enriched = series.map((bill) => {
    const billLinks = links.filter(
      (l) => Number(l.bill_id) === Number(bill.id),
    );
    const billTxs = billLinks
      .map((l) => transactions.find((t) => Number(t.id) === Number(l.transaction_id)))
      .filter(Boolean);
    const paidAmount = calcBillPaidAmount(billTxs);
    const billAmount = Number(bill.amount || 0);
    const roundedPaid = Math.round(paidAmount * 100);
    const roundedAmount = Math.round(billAmount * 100);
    const isCompletelyPaid =
      (roundedAmount > 0 ? roundedPaid >= roundedAmount : roundedPaid > 0) ||
      bill.status === BILL_STATUS.PAID ||
      Number(bill.is_paid) === 1;
    const isPartiallyPaid = roundedPaid > 0 && !isCompletelyPaid;
    return {
      ...bill,
      paid_amount: paidAmount,
      total_paid: paidAmount,
      remaining_amount: Math.max(0, Math.round(roundedAmount - roundedPaid) / 100),
      is_partially_paid: isPartiallyPaid,
      is_completely_paid: isCompletelyPaid,
      status: isCompletelyPaid ? BILL_STATUS.PAID : (isPartiallyPaid ? "partially_paid" : bill.status),
      is_paid: isCompletelyPaid ? 1 : (isPartiallyPaid ? 0 : bill.is_paid),
    };
  });

  return enriched.sort((a, b) =>
    (a.due_date || "").localeCompare(b.due_date || ""),
  );
}

// ─── getBillSeriesMultiple ───────────────────────────────────────────────────

export async function getBillSeriesMultiple(templateIds) {
  if (!templateIds || templateIds.length === 0) return {};

  const allBillsRaw = await fetchAllBillsRaw();
  const normalizedAllBills = allBillsRaw.map(normalizeBill).filter(Boolean);

  const result = {};

  let links = null;
  let linksByBill = null;
  let txMap = null;

  const templateIdSet = new Set(templateIds.map((id) => Number(id)));
  const needsPayments = templateIds.some((tid) => {
    const tpl = normalizedAllBills.find((b) => Number(b.id) === Number(tid));
    if (!tpl) return false;
    const isCC =
      tpl.is_recurring &&
      typeof tpl.notes === "string" &&
      tpl.notes.startsWith("Recurring payment template for");
    return tpl.is_recurring || isCC;
  });

  if (needsPayments) {
    const relevantBillIds = [];
    for (const b of normalizedAllBills) {
      if (templateIdSet.has(Number(b.id)) || templateIdSet.has(Number(b.parent_bill_id))) {
        relevantBillIds.push(b.id);
      }
    }
    links = await fetchLinksForBillIds(relevantBillIds);
    linksByBill = new Map();
    const txIds = [];
    for (const l of links) {
      const bid = Number(l.bill_id);
      if (!linksByBill.has(bid)) linksByBill.set(bid, []);
      linksByBill.get(bid).push(l);
      if (l.transaction_id != null) txIds.push(l.transaction_id);
    }
    for (const b of normalizedAllBills) {
      if (b.linked_transaction_id != null && (templateIdSet.has(Number(b.id)) || templateIdSet.has(Number(b.parent_bill_id)))) {
        txIds.push(b.linked_transaction_id);
      }
    }
    txMap = await fetchTransactionsByIds(txIds);
  }

  for (const templateId of templateIds) {
    const template = normalizedAllBills.find(
      (b) => Number(b.id) === Number(templateId),
    );
    if (!template) {
      result[templateId] = [];
      continue;
    }

    const isCCTemplate =
      template.is_recurring &&
      typeof template.notes === "string" &&
      template.notes.startsWith("Recurring payment template for");

    if (!template.is_recurring && !isCCTemplate) {
      result[templateId] = [template];
      continue;
    }

    const allChildren = normalizedAllBills.filter(
      (r) => Number(r.parent_bill_id) === Number(templateId),
    );

    const enrichSeriesBill = (bill) => {
      const billLinks = (linksByBill && linksByBill.get(Number(bill.id))) || [];
      const billTxs = billLinks
        .map((l) => txMap && txMap.get(Number(l.transaction_id)))
        .filter(Boolean);
      const paidAmount = calcBillPaidAmount(billTxs);
      const billAmount = Number(bill.amount || 0);
      const roundedPaid = Math.round(paidAmount * 100);
      const roundedAmount = Math.round(billAmount * 100);
      const isCompletelyPaid =
        (roundedAmount > 0 ? roundedPaid >= roundedAmount : roundedPaid > 0) ||
        bill.status === BILL_STATUS.PAID ||
        Number(bill.is_paid) === 1;
      const isPartiallyPaid = roundedPaid > 0 && !isCompletelyPaid;
      const computed = computeBillStatus(bill, todayStr());
      return {
        ...bill,
        paid_amount: paidAmount,
        total_paid: paidAmount,
        remaining_amount: Math.max(0, Math.round(roundedAmount - roundedPaid) / 100),
        is_partially_paid: isPartiallyPaid,
        is_completely_paid: isCompletelyPaid,
        status: isCompletelyPaid ? BILL_STATUS.PAID : (isPartiallyPaid ? "partially_paid" : (computed || bill.status)),
        is_paid: isCompletelyPaid ? 1 : (isPartiallyPaid ? 0 : bill.is_paid),
      };
    };

    let enriched = [];
    if (isCCTemplate || !template.recurrence_type) {
      enriched = allChildren.map(enrichSeriesBill);
    } else {
      const dedupedChildren = deduplicateSeriesChildren(allChildren, template);
      let activeTemplate = template;
      if (template.due_date) {
        const templateMonth = template.due_date.slice(0, 7);
        const templateKey = getRecurrenceOccurrenceKey(
          template.recurrence_type,
          template.due_date,
          template.recurrence_interval,
        );
        const templateDate = template.due_date ? String(template.due_date).slice(0, 10) : null;
        const deletedKeys = await getDeletedOccurrenceKeys(Number(templateId));
        const overrideChild = dedupedChildren.find(
          (c) =>
            (c.due_date && c.due_date.slice(0, 7) === templateMonth) ||
            (templateKey && c.recurrence_occurrence_key && String(c.recurrence_occurrence_key) === String(templateKey)),
        );
        if (overrideChild) activeTemplate = null;
        if (
          overrideChild ||
          (templateKey && deletedKeys.has(String(templateKey))) ||
          (templateDate && deletedKeys.has(templateDate))
        ) {
          activeTemplate = null;
        }
      }
      const series = activeTemplate
        ? [activeTemplate, ...dedupedChildren]
        : [...dedupedChildren];
      enriched = series.map(enrichSeriesBill);
    }

    result[templateId] = enriched.sort((a, b) =>
      (a.due_date || "").localeCompare(b.due_date || ""),
    );
  }

  return result;
}

// ─── getBillsForCurrentMonth ──────────────────────────────────────────────────

/**
 * FIX: No longer calls backfillBillOccurrences on every load.
 * Read-only — just queries what's already in DB.
 *
 * For the current-month occurrence:
 *  - If a child row exists for this month → use it
 *  - If the template itself is this month → use it
 *  - Otherwise → create it once (this handles the case where backfill
 *    ran before this month existed, e.g. new month just started)
 *
 * The "create if missing" path is guarded by a DB existence check so it
 * only fires at most once per bill per month, not on every page load.
 */
export async function getBillsForCurrentMonth(options = {}) {
  await syncBillStatuses();

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = todayStr();

  const currentMonthPrefix = `${year}-${String(month + 1).padStart(2, "0")}`;

  // ============================================================
  // LOAD ALL BILLS
  // ============================================================

  const allRaw = await fetchAllBillsRaw();

  // ============================================================
  // LOAD CREDIT CARD PAYMENT TEMPLATE IDS
  // ============================================================
  //
  // credit_cards.payment_bill_id points to the recurring
  // credit-card payment template.
  //
  // Example:
  //
  // payment_bill_id = 5
  //
  // bills:
  //   id 5   -> CC template
  //   id 191 -> statement 1
  //   id 192 -> statement 2
  //
  // The template is hidden.
  // Statements are displayed individually.
  // ============================================================

  let creditCardPaymentBillIds = new Set();

  try {
    const ccRes = await executeSql(
      `SELECT payment_bill_id
       FROM credit_cards
       WHERE payment_bill_id IS NOT NULL`,
      [],
    );

    creditCardPaymentBillIds = new Set(
      rowsToArray(ccRes)
        .map((row) => Number(row.payment_bill_id))
        .filter(Boolean),
    );
  } catch (e) {
    console.warn(
      "getBillsForCurrentMonth: unable to load credit card payment bill IDs",
      e,
    );
  }

  // ============================================================
  // CLASSIFY BILLS
  // ============================================================

  const recurringGroups = {};
  const nonRecurring = [];

  for (const row of allRaw) {
    const rowId = Number(row.id);

    const parentBillId = Number(row.parent_bill_id || 0);

    // ==========================================================
    // CREDIT CARD PAYMENT TEMPLATE
    // ==========================================================
    //
    // Never show the recurring CC payment template.
    //

    const isCreditCardTemplate =
      parentBillId === 0 &&
      Number(row.is_recurring) === 1 &&
      creditCardPaymentBillIds.has(rowId);

    if (isCreditCardTemplate) {
      continue;
    }

    // ==========================================================
    // CREDIT CARD GENERATED STATEMENT
    // ==========================================================
    //
    // Every generated statement is an independent bill.
    //
    // IMPORTANT:
    // Do NOT put these into recurringGroups.
    //

    const isCreditCardStatement =
      parentBillId > 0 &&
      Number(row.is_recurring) === 0 &&
      creditCardPaymentBillIds.has(parentBillId);

    if (isCreditCardStatement) {
      nonRecurring.push(row);
      continue;
    }

    // ==========================================================
    // NORMAL NON-RECURRING BILL
    // ==========================================================

    if (!row.is_recurring || !row.recurrence_type) {
      if (!row.parent_bill_id) {
        nonRecurring.push(row);
      }

      continue;
    }

    // ==========================================================
    // NORMAL RECURRING BILL
    // ==========================================================

    const templateId = row.parent_bill_id || row.id;

    if (!recurringGroups[templateId] || row.parent_bill_id === null) {
      recurringGroups[templateId] = row;
    }
  }

  const result = [];

  // ============================================================
  // NON-RECURRING BILLS
  // ============================================================

  for (const row of nonRecurring) {
    const parentBillId = Number(row.parent_bill_id || 0);

    // ==========================================================
    // CREDIT CARD STATEMENT
    // ==========================================================

    const isCCStatement =
      parentBillId > 0 &&
      Number(row.is_recurring) === 0 &&
      creditCardPaymentBillIds.has(parentBillId);

    if (isCCStatement) {
      // --------------------------------------------------------
      // READ STATEMENT DATE FROM NOTES
      // --------------------------------------------------------
      //
      // Scheduler creates notes similar to:
      //
      // Statement 2026-08-13
      //
      // We use the statement date to decide whether the
      // statement has actually been generated/reached.
      //

      const notes = String(row.notes || "");

      const statementMatch = notes.match(/Statement\s+(\d{4}-\d{2}-\d{2})/);

      const statementDate = statementMatch ? statementMatch[1] : null;

      // --------------------------------------------------------
      // FUTURE STATEMENT
      // --------------------------------------------------------
      //
      // Example:
      //
      // Today          = 2026-08-30
      // Statement date = 2026-09-13
      //
      // Do NOT display it yet.
      //

      if (statementDate && statementDate > today) {
        continue;
      }

      // --------------------------------------------------------
      // NORMALIZE
      // --------------------------------------------------------

      const n = normalizeBill(row);

      if (!n) {
        continue;
      }

      // --------------------------------------------------------
      // IMPORTANT
      // --------------------------------------------------------
      //
      // This is an INDIVIDUAL bill.
      //
      // Do NOT set:
      //
      // _templateId
      // _isRecurringSeries: true
      //
      // Otherwise the Bills UI can treat multiple CC
      // statements as one recurring series and combine
      // their amounts.
      //

      result.push({
        ...n,

        _isCreditCardStatement: true,

        _isRecurringSeries: false,

        _templateId: null,

        statement_date: statementDate,

        closing_balance: Number(n.amount || 0),
      });

      continue;
    }

    // ==========================================================
    // NORMAL NON-RECURRING BILL
    // ==========================================================

    const n = normalizeBill(row);

    if (n) {
      result.push(n);
    }
  }

  // ============================================================
  // NORMAL RECURRING SERIES
  // ============================================================

  for (const template of Object.values(recurringGroups)) {
    const lastDayOfMonth = new Date(year, month + 1, 0).getDate();
    const endOfMonth = `${year}-${String(month + 1).padStart(2, "0")}-${String(lastDayOfMonth).padStart(2, "0")}`;

    const upTo = template.recurrence_end_date
      ? [template.recurrence_end_date.slice(0, 10), endOfMonth].sort()[0]
      : endOfMonth;

    const allDates = generateOccurrenceDates(template, upTo);

    const thisMonthDate = allDates.find((d) =>
      d.startsWith(currentMonthPrefix),
    );

    // ----------------------------------------------------------
    // NO OCCURRENCE THIS MONTH
    // ----------------------------------------------------------

    if (!thisMonthDate) {
      const allBills = allRaw;
      const deletedKeys = await getDeletedOccurrenceKeys(Number(template.id));
      const seriesOccurrences = allBills
        .filter(
          (b) =>
            (Number(b.parent_bill_id) === Number(template.id) ||
              Number(b.id) === Number(template.id)) &&
            !b.deleted_at,
        )
        .filter((b) => {
          if (!b.due_date) return true;
          const dKey = b.due_date.slice(0, 10);
          const rKey = getRecurrenceOccurrenceKey(
            template.recurrence_type,
            dKey,
            template.recurrence_interval,
          );
          if (deletedKeys.has(dKey) || (rKey && deletedKeys.has(String(rKey)))) {
            return false;
          }
          return true;
        })
        .map(normalizeBill)
        .filter(Boolean);

      const overdueOccurrence = seriesOccurrences
        .filter((b) => {
          const isPaid =
            b.status === BILL_STATUS.PAID ||
            Number(b.is_paid) === 1 ||
            Boolean(b.is_completely_paid);
          const isSkipped = b.status === BILL_STATUS.SKIPPED;
          return (
            !isPaid &&
            !isSkipped &&
            b.due_date &&
            b.due_date.slice(0, 10) < today
          );
        })
        .sort((a, b) => (b.due_date || "").localeCompare(a.due_date || ""))[0];

      if (overdueOccurrence) {
        result.push({
          ...overdueOccurrence,
          status: BILL_STATUS.OVERDUE,
          _templateId: template.id,
          _isRecurringSeries: true,
        });
      } else {
        const upcomingOccurrence = seriesOccurrences
          .filter((b) => b.due_date && b.due_date.slice(0, 10) >= today)
          .sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""))[0];

        const templateDateKey = template.due_date ? template.due_date.slice(0, 10) : null;
        const templateRecKey = template.recurrence_type && templateDateKey
          ? getRecurrenceOccurrenceKey(template.recurrence_type, templateDateKey, template.recurrence_interval)
          : null;
        const isTemplateDeleted =
          (templateDateKey && deletedKeys.has(templateDateKey)) ||
          (templateRecKey && deletedKeys.has(String(templateRecKey)));

        const target = upcomingOccurrence || (!isTemplateDeleted ? normalizeBill(template) : null);
        if (target) {
          result.push({
            ...target,
            _templateId: template.id,
            _isRecurringSeries: true,
          });
        }
      }

      continue;
    }

    // ----------------------------------------------------------
    // LOAD LATEST BILLS
    // ----------------------------------------------------------

    const allBills = allRaw;

    // ----------------------------------------------------------
    // OCCURRENCE KEY
    // ----------------------------------------------------------
    const occurrenceKey = getRecurrenceOccurrenceKey(
      template.recurrence_type,
      thisMonthDate,
      template.recurrence_interval,
    );

    // ==========================================================
    // IMPORTANT:
    // Check permanent deletion marker FIRST.
    // ==========================================================

    let occurrenceRow = null;
    let wasIntentionallyDeleted = false;

    try {
      await ensureRecurringDeletionTable();

      const deletedKeys = await getDeletedOccurrenceKeys(Number(template.id));

      wasIntentionallyDeleted =
        (occurrenceKey && deletedKeys.has(String(occurrenceKey))) ||
        (thisMonthDate && deletedKeys.has(String(thisMonthDate)));

      console.log("[getBillsForCurrentMonth] DELETION CHECK:", {
        templateId: template.id,
        dueDate: thisMonthDate,
        occurrenceKey,
        wasIntentionallyDeleted,
        deletedKeys: Array.from(deletedKeys),
      });
    } catch (e) {
      console.warn("[getBillsForCurrentMonth] Deletion check failed:", e);
    }

    // ==========================================================
    // USER DELETED THIS OCCURRENCE
    // ==========================================================

    if (wasIntentionallyDeleted) {
      console.log("[getBillsForCurrentMonth] DELETED OCCURRENCE FOUND:", {
        templateId: template.id,
        dueDate: thisMonthDate,
        occurrenceKey,
      });

      // Remove any stale/recreated occurrence from DB.
      const staleResult = await executeSql(
        `DELETE FROM bills
         WHERE parent_bill_id = ?
           AND (
             recurrence_occurrence_key = ?
             OR due_date = ?
           )`,
        [Number(template.id), String(occurrenceKey), thisMonthDate],
      );

      console.log(
        "[getBillsForCurrentMonth] STALE DELETED OCCURRENCE REMOVED:",
        {
          rowsAffected: staleResult.rowsAffected,
          templateId: template.id,
          occurrenceKey,
          dueDate: thisMonthDate,
        },
      );

      occurrenceRow = null;
    } else {
      // ========================================================
      // NORMAL OCCURRENCE LOOKUP
      // ========================================================

      occurrenceRow = allBills.find(
        (b) =>
          Number(b.parent_bill_id) === Number(template.id) &&
          !b.deleted_at &&
          String(b.recurrence_occurrence_key || "") === String(occurrenceKey),
      );

      // ========================================================
      // EXISTING OCCURRENCE
      // ========================================================

      if (occurrenceRow) {
        occurrenceRow = normalizeBill(occurrenceRow);
      }

      // ========================================================
      // TEMPLATE ITSELF IS THIS MONTH
      // ========================================================
      else if (
        template.due_date &&
        (template.due_date.slice(0, 10) === thisMonthDate ||
          (occurrenceKey &&
            getRecurrenceOccurrenceKey(
              template.recurrence_type,
              template.due_date,
              template.recurrence_interval,
            ) === occurrenceKey))
      ) {
        occurrenceRow = normalizeBill(template);
      }

      // ========================================================
      // OLD OCCURRENCE WITHOUT KEY
      // ========================================================
      else {
        occurrenceRow = allBills.find(
          (b) =>
            Number(b.parent_bill_id) === Number(template.id) &&
            !b.deleted_at &&
            b.due_date?.slice(0, 10) === thisMonthDate,
        );

        if (occurrenceRow) {
          occurrenceRow = normalizeBill(occurrenceRow);

          // Give old occurrence its permanent key.
          if (
            occurrenceRow &&
            !occurrenceRow.recurrence_occurrence_key &&
            occurrenceKey
          ) {
            await executeSql(
              `UPDATE bills
               SET recurrence_occurrence_key = ?,
                   updated_at = ?
               WHERE id = ?`,
              [String(occurrenceKey), nowIso(), occurrenceRow.id],
            );

            occurrenceRow.recurrence_occurrence_key = String(occurrenceKey);
          }
        } else {
          // ======================================================
          // CREATE ONLY IF NOT INTENTIONALLY DELETED
          // ======================================================

          console.log(
            "[getBillsForCurrentMonth] CREATING MISSING OCCURRENCE:",
            {
              templateId: template.id,
              occurrenceKey,
              dueDate: thisMonthDate,
            },
          );

          const newId = await _insertBill({
            name: template.name,
            amount: template.amount,
            due_date: thisMonthDate,

            is_recurring: 0,
            recurrence_type: null,
            recurrence_interval: 1,
            recurrence_end_date: null,

            category_id: template.category_id,
            source_id: template.source_id,

            reminder_days_before: template.reminder_days_before,

            auto_pay: template.auto_pay,

            notes: template.notes,

            attachment_url: template.attachment_url,

            parent_bill_id: template.id,

            recurrence_occurrence_key: occurrenceKey,

            recurrence_effective_date:
              template.recurrence_effective_date ||
              template.due_date ||
              todayStr(),
          });

          occurrenceRow = normalizeBill(await getBillById(newId));
        }
      }
    }

    if (!occurrenceRow) {
      continue;
    }

    // ----------------------------------------------------------
    // NEVER SHOW CREDIT CARD TEMPLATE
    // ----------------------------------------------------------

    const isCreditCardTemplate =
      !template.parent_bill_id &&
      Number(template.is_recurring) === 1 &&
      creditCardPaymentBillIds.has(Number(template.id));

    if (
      isCreditCardTemplate &&
      Number(occurrenceRow.id) === Number(template.id)
    ) {
      continue;
    }

    // ----------------------------------------------------------
    // NORMAL RECURRING BILL
    // ----------------------------------------------------------

    result.push({
      ...occurrenceRow,

      _templateId: template.id,

      _isRecurringSeries: true,
    });
  }

  // ============================================================
  // ENRICH WITH PAYMENT INFO & STATUS
  // ============================================================

  const enrichedResult = await enrichBillsWithPaymentInfo(result.filter(Boolean));

  // ============================================================
  // FILTERS
  // ============================================================

  let filtered = enrichedResult.filter(Boolean).map((bill) => {
    const isPaid =
      bill.status === BILL_STATUS.PAID ||
      Number(bill.is_paid) === 1 ||
      Boolean(bill.is_completely_paid);
    if (isPaid) return { ...bill, status: BILL_STATUS.PAID, is_paid: 1 };
    if (bill.status === BILL_STATUS.SKIPPED) return bill;
    const computed = computeBillStatus(bill, today);
    return {
      ...bill,
      status: computed || bill.status,
    };
  });

  if (options.status && options.status !== "all") {
    const statuses = Array.isArray(options.status)
      ? options.status
      : [options.status];

    filtered = filtered.filter((bill) => {
      const computed = computeBillStatus(bill, today);
      return statuses.includes(bill.status) || statuses.includes(computed);
    });
  }

  if (options.category_id) {
    filtered = filtered.filter(
      (bill) => bill.category_id === options.category_id,
    );
  }

  // ============================================================
  // SORT
  // ============================================================

  const sortBy = options.sortBy || "due_date";

  const dir = options.sortDir === "desc" ? -1 : 1;

  filtered.sort((a, b) => {
    if (sortBy === "amount") {
      return (Number(a.amount) - Number(b.amount)) * dir;
    }

    const ad = a.due_date || "9999-12-31";

    const bd = b.due_date || "9999-12-31";

    if (ad < bd) {
      return -1 * dir;
    }

    if (ad > bd) {
      return 1 * dir;
    }

    return (a.name || "").localeCompare(b.name || "") * dir;
  });

  return filtered;
}

// ─── getBills (legacy, unchanged) ────────────────────────────────────────────

export async function getBills({
  status = null,
  category_id = null,
  sortBy = "due_date",
  sortDir = "asc",
  includeSkipped = true,
} = {}) {
  await syncBillStatuses();
  let rows = (await fetchAllBillsRaw()).map(normalizeBill).filter(Boolean);
  if (status) {
    const statuses = Array.isArray(status) ? status : [status];
    rows = rows.filter((b) => statuses.includes(b.status));
  }
  if (category_id) rows = rows.filter((b) => b.category_id === category_id);
  if (!includeSkipped)
    rows = rows.filter((b) => b.status !== BILL_STATUS.SKIPPED);
  const dir = sortDir === "desc" ? -1 : 1;
  rows.sort((a, b) => {
    if (sortBy === "amount") return (Number(a.amount) - Number(b.amount)) * dir;
    const ad = a.due_date || "9999-12-31";
    const bd = b.due_date || "9999-12-31";
    if (ad < bd) return -1 * dir;
    if (ad > bd) return 1 * dir;
    return (a.name || "").localeCompare(b.name || "") * dir;
  });
  return rows;
}

// ─── syncBillStatuses ─────────────────────────────────────────────────────────


/**
 * Detects and heals existing duplicate recurring bill occurrences in the database.
 * If one duplicate is paid, synchronizes the payment status and soft-deletes or marks the redundant bill.
 * If both duplicates are unpaid, safely soft-deletes the unlinked redundant duplicate row.
 * This guarantees existing databases never present duplicate bills or allow duplicate payments.
 */
export async function healDuplicateBills() {
  try {
    const templatesRes = await executeSql(
      `SELECT * FROM bills WHERE is_recurring = 1 AND parent_bill_id IS NULL AND deleted_at IS NULL`,
      []
    );
    const templates = rowsToArray(templatesRes);

    for (const template of templates) {
      if (!template.due_date) continue;
      const templateDate = String(template.due_date).slice(0, 10);
      const templateMonth = templateDate.slice(0, 7);
      const templateKey = getRecurrenceOccurrenceKey(
        template.recurrence_type,
        templateDate,
        template.recurrence_interval
      );

      const childrenRes = await executeSql(
        `SELECT * FROM bills WHERE parent_bill_id = ? AND deleted_at IS NULL`,
        [template.id]
      );
      const children = rowsToArray(childrenRes);
      if (!children.length) continue;

      const childrenByCycle = new Map();
      for (const child of children) {
        const cDate = child.due_date ? String(child.due_date).slice(0, 10) : "";
        const cKey = child.recurrence_occurrence_key ||
          (cDate ? getRecurrenceOccurrenceKey(template.recurrence_type, cDate, template.recurrence_interval) : null) ||
          (cDate ? cDate.slice(0, 7) : String(child.id));
        if (!cKey) continue;

        if (!childrenByCycle.has(cKey)) {
          childrenByCycle.set(cKey, []);
        }
        childrenByCycle.get(cKey).push(child);
      }

      const isTemplateCycleMatch = (cKey, cDate) => {
        if (templateKey && cKey && String(templateKey) === String(cKey)) return true;
        if (templateMonth && cDate && cDate.slice(0, 7) === templateMonth) return true;
        return false;
      };

      for (const [cKey, group] of childrenByCycle.entries()) {
        const isTemplateCycle = isTemplateCycleMatch(cKey, group[0].due_date);

        if (isTemplateCycle) {
          const anyPaid = Number(template.is_paid) === 1 || template.status === BILL_STATUS.PAID ||
            group.some((c) => Number(c.is_paid) === 1 || c.status === BILL_STATUS.PAID);

          if (anyPaid) {
            const paidItem = (Number(template.is_paid) === 1 || template.status === BILL_STATUS.PAID)
              ? template
              : group.find((c) => Number(c.is_paid) === 1 || c.status === BILL_STATUS.PAID);

            const paidTxId = paidItem?.linked_transaction_id || null;
            const paidAt = paidItem?.paid_at || nowIso();

            if (Number(template.is_paid) !== 1) {
              await executeSql(
                `UPDATE bills SET status = ?, is_paid = 1, paid_at = ?, linked_transaction_id = ?, updated_at = ? WHERE id = ?`,
                [BILL_STATUS.PAID, paidAt, paidTxId, nowIso(), template.id]
              );
              if (paidTxId) {
                await addTransactionToBill(template.id, paidTxId);
              }
            }

            for (const child of group) {
              if (Number(child.is_paid) !== 1) {
                const links = rowsToArray(await executeSql(`SELECT * FROM bill_linked_transactions WHERE bill_id = ?`, [child.id]));
                if (links.length === 0 && !child.linked_transaction_id) {
                  await executeSql(
                    `UPDATE bills SET deleted_at = ?, updated_at = ? WHERE id = ?`,
                    [nowIso(), nowIso(), child.id]
                  );
                } else {
                  await executeSql(
                    `UPDATE bills SET status = ?, is_paid = 1, paid_at = ?, linked_transaction_id = ?, updated_at = ? WHERE id = ?`,
                    [BILL_STATUS.PAID, paidAt, paidTxId, nowIso(), child.id]
                  );
                  if (paidTxId) {
                    await addTransactionToBill(child.id, paidTxId);
                  }
                }
              }
            }
          } else {
            for (const child of group) {
              const links = rowsToArray(await executeSql(`SELECT * FROM bill_linked_transactions WHERE bill_id = ?`, [child.id]));
              if (links.length === 0 && !child.linked_transaction_id) {
                await executeSql(
                  `UPDATE bills SET deleted_at = ?, updated_at = ? WHERE id = ?`,
                  [nowIso(), nowIso(), child.id]
                );
              }
            }
          }
        } else if (group.length > 1) {
          const paidChild = group.find((c) => Number(c.is_paid) === 1 || c.status === BILL_STATUS.PAID);
          if (paidChild) {
            for (const child of group) {
              if (child.id === paidChild.id) continue;
              const links = rowsToArray(await executeSql(`SELECT * FROM bill_linked_transactions WHERE bill_id = ?`, [child.id]));
              if (links.length === 0 && !child.linked_transaction_id) {
                await executeSql(
                  `UPDATE bills SET deleted_at = ?, updated_at = ? WHERE id = ?`,
                  [nowIso(), nowIso(), child.id]
                );
              } else {
                await executeSql(
                  `UPDATE bills SET status = ?, is_paid = 1, paid_at = ?, linked_transaction_id = ?, updated_at = ? WHERE id = ?`,
                  [BILL_STATUS.PAID, paidChild.paid_at || nowIso(), paidChild.linked_transaction_id, nowIso(), child.id]
                );
                if (paidChild.linked_transaction_id) {
                  await addTransactionToBill(child.id, paidChild.linked_transaction_id);
                }
              }
            }
          } else {
            const [keep, ...extras] = group;
            for (const extra of extras) {
              const links = rowsToArray(await executeSql(`SELECT * FROM bill_linked_transactions WHERE bill_id = ?`, [extra.id]));
              if (links.length === 0 && !extra.linked_transaction_id) {
                await executeSql(
                  `UPDATE bills SET deleted_at = ?, updated_at = ? WHERE id = ?`,
                  [nowIso(), nowIso(), extra.id]
                );
              }
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn("[healDuplicateBills] Error:", err);
  }
}

export async function syncBillStatuses() {
  await healDuplicateBills();
  const today = todayStr();
  const rawBills = await fetchAllBillsRaw();
  const rows = await enrichBillsWithPaymentInfo(rawBills);
  for (const bill of rows) {
    // Recurring templates with active children are definitions; but if a template has no child rows,
    // the template row itself represents the occurrence for its due date.
    if (!bill.parent_bill_id && Number(bill.is_recurring) === 1) {
      const hasChildren = rawBills.some(
        (r) => Number(r.parent_bill_id) === Number(bill.id) && !r.deleted_at,
      );
      if (hasChildren) {
        continue;
      }
    }
    // Respect manually skipped status
    if (bill.status === BILL_STATUS.SKIPPED) {
      continue;
    }
    const computedStatus = computeBillStatus(bill, today);
    if (computedStatus && computedStatus !== bill.status) {
      const isPaid = computedStatus === BILL_STATUS.PAID ? 1 : (bill.is_paid || 0);
      await executeSql(
        `UPDATE bills SET status = ?, is_paid = ?, updated_at = ? WHERE id = ?`,
        [computedStatus, isPaid, nowIso(), bill.id],
      );
      bill.status = computedStatus;
      bill.is_paid = isPaid;
    }
  }
}

// ─── summary / insights ───────────────────────────────────────────────────────


function deduplicateBillsForSummary(bills) {
  const recurringByTemplateAndCycle = new Map();
  const nonRecurring = [];

  for (const b of bills) {
    const isRecurring = Boolean(b.is_recurring || b.parent_bill_id);
    if (!isRecurring) {
      nonRecurring.push(b);
      continue;
    }

    const templateId = Number(b.parent_bill_id || b.id);
    const dateStr = b.due_date ? String(b.due_date).slice(0, 10) : "";
    const cycleKey = b.recurrence_occurrence_key ||
      (b.recurrence_type && dateStr ? getRecurrenceOccurrenceKey(b.recurrence_type, dateStr, b.recurrence_interval) : null) ||
      dateStr.slice(0, 7) ||
      String(b.id);
    const mapKey = `${templateId}_${cycleKey}`;

    if (!recurringByTemplateAndCycle.has(mapKey)) {
      recurringByTemplateAndCycle.set(mapKey, [b]);
    } else {
      recurringByTemplateAndCycle.get(mapKey).push(b);
    }
  }

  const deduplicated = [...nonRecurring];

  for (const group of recurringByTemplateAndCycle.values()) {
    if (group.length === 1) {
      deduplicated.push(group[0]);
    } else {
      group.sort((a, b) => {
        const aPaid = (a.status === BILL_STATUS.PAID || a.status === BILL_STATUS.SKIPPED || a.is_paid) ? 1 : 0;
        const bPaid = (b.status === BILL_STATUS.PAID || b.status === BILL_STATUS.SKIPPED || b.is_paid) ? 1 : 0;
        if (aPaid !== bPaid) return bPaid - aPaid;

        const aIsChild = a.parent_bill_id ? 1 : 0;
        const bIsChild = b.parent_bill_id ? 1 : 0;
        if (aIsChild !== bIsChild) return bIsChild - aIsChild;

        return (b.id || 0) - (a.id || 0);
      });
      deduplicated.push(group[0]);
    }
  }

  return deduplicated;
}

export async function getBillsSummary(options = {}) {
  const { preloadedBills = null, skipSync = false } = options || {};
  if (!skipSync && !Array.isArray(preloadedBills)) {
    await syncBillStatuses();
  }
  const today = todayStr();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const mk = monthKey(year, month);
  const todayDate = new Date();

  // Load the active, current-month bills with payment enrichment (templates and CC templates excluded)
  const activeBills = Array.isArray(preloadedBills)
    ? preloadedBills
    : await getBillsForCurrentMonth({ status: null, category_id: null });

  const thisMonth = activeBills.filter((b) => {
    if (!b.due_date) return false;
    const d = new Date(b.due_date.slice(0, 10));
    return d.getFullYear() === year && d.getMonth() === month;
  });

  const totalThisMonth = thisMonth.reduce(
    (s, b) => s + Number(b.amount || 0),
    0,
  );
  const totalPaid = thisMonth
    .filter((b) => b.status === BILL_STATUS.PAID || b.status === BILL_STATUS.SKIPPED || Number(b.is_paid) === 1)
    .reduce((s, b) => s + Number(b.amount || 0), 0);
  const paidCount = thisMonth.filter(
    (b) => b.status === BILL_STATUS.PAID || b.status === BILL_STATUS.SKIPPED || Number(b.is_paid) === 1,
  ).length;

  const overdueBills = activeBills.filter((b) => {
    if (b.status === BILL_STATUS.PAID || b.status === BILL_STATUS.SKIPPED || Number(b.is_paid) === 1)
      return false;
    return b.status === BILL_STATUS.OVERDUE || (b.due_date && b.due_date.slice(0, 10) < today);
  });
  const overdueAmount = overdueBills.reduce((s, b) => s + Number(b.amount || 0), 0);
  const overdueCount = overdueBills.length;

  const upcoming7 = activeBills
    .filter((b) => {
      if (b.status === BILL_STATUS.PAID || b.status === BILL_STATUS.SKIPPED || Number(b.is_paid) === 1)
        return false;
      const days = daysBetween(today, b.due_date);
      return days !== null && days >= 0 && days <= 7;
    })
    .reduce((s, b) => s + Number(b.amount || 0), 0);

  const upcoming3 = activeBills.filter((b) => {
    if (b.status === BILL_STATUS.PAID || b.status === BILL_STATUS.SKIPPED || Number(b.is_paid) === 1)
      return false;
    const days = daysBetween(today, b.due_date);
    return days !== null && days >= 0 && days <= 3;
  });

  const dueThisMonthCount = thisMonth.filter(
    (b) =>
      b.status !== BILL_STATUS.PAID &&
      b.status !== BILL_STATUS.SKIPPED &&
      Number(b.is_paid) !== 1,
  ).length;

  const dueThisMonthAmount = thisMonth
    .filter(
      (b) =>
        b.status !== BILL_STATUS.PAID &&
        b.status !== BILL_STATUS.SKIPPED &&
        Number(b.is_paid) !== 1,
    )
    .reduce((s, b) => s + Number(b.amount || 0), 0);

  const upcomingAndPendingDueAmt = thisMonth
    .filter((b) => !b.is_paid && b.status !== BILL_STATUS.PAID && b.status !== BILL_STATUS.SKIPPED)
    .reduce(
      (acc, b) => {
        acc.totalAmount += Number(b.amount || 0);
        acc.count += 1;
        return acc;
      },
      { totalAmount: 0, count: 0 },
    );

  return {
    month: mk,
    totalThisMonth,
    totalPaid,
    paidCount,
    overdueAmount,
    overdueCount,
    upcoming7,
    upcoming3Count: upcoming3.length,
    dueThisMonthCount,
    dueThisMonthAmount,
    pendingCount: activeBills.filter((b) => b.status === BILL_STATUS.PENDING && (!b.due_date || b.due_date.slice(0, 10) >= today)).length,
    upcomingAndPendingDueAmt,
  };
}

export async function getBillInsights() {
  await syncBillStatuses();
  const today = todayStr();
  const rows = (await fetchAllBillsRaw()).map(normalizeBill).filter(Boolean);
  const active = rows.filter((b) => b.status !== BILL_STATUS.SKIPPED);

  const recurringMonthly = active
    .filter((b) => b.is_recurring)
    .reduce((s, b) => s + Number(b.amount || 0), 0);

  const upcomingDues = active.filter((b) => {
    if (b.status === BILL_STATUS.PAID) return false;
    const days = daysBetween(today, b.due_date);
    return days !== null && days >= 0 && days <= 7;
  });

  const byCategory = {};
  for (const b of active) {
    const cid = b.category_id || 0;
    byCategory[cid] = (byCategory[cid] || 0) + Number(b.amount || 0);
  }
  let topCategoryId = null,
    topCategoryAmount = 0;
  for (const [cid, amt] of Object.entries(byCategory)) {
    if (amt > topCategoryAmount) {
      topCategoryId = Number(cid);
      topCategoryAmount = amt;
    }
  }

  return {
    recurringMonthlyTotal: recurringMonthly,
    upcomingDues,
    topCategoryId,
    topCategoryAmount,
  };
}

// ─── markBillPaid ─────────────────────────────────────────────────────────────

export async function markBillPaid(
  billId,
  {
    source_id = null,
    date = null,
    notes = null,
    createTransaction: shouldCreateTx = true,
    existingTransactionId = null,
  } = {},
) {
  const bill = await getBillById(billId);
  if (!bill) throw new Error("Bill not found");
  if (bill.status === BILL_STATUS.PAID) {
    return bill.linked_transaction_id;
  }

  const paySource = source_id ?? bill.source_id;
  const payDate = date || nowIso();
  const paidAt = nowIso();

  // Build automatic transaction note
  // Example: "Netflix September 2026"
  const paymentDate = new Date(payDate);

  const payingMonthYear = paymentDate.toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });

  const defaultTransactionNote = `${bill.name} ${payingMonthYear}`.trim();

  // If caller explicitly provides notes, keep it.
  // Otherwise use: Bill Name + Paying Month + Year
  const transactionNote =
    notes && String(notes).trim()
      ? String(notes).trim()
      : defaultTransactionNote;

  let txId = existingTransactionId || bill.linked_transaction_id;

  if (!txId && shouldCreateTx) {
    // Check whether this bill belongs to a Credit Card
    const ccRes = await executeSql(
      `SELECT *
       FROM credit_cards
       WHERE payment_bill_id = ?
       LIMIT 1`,
      [bill.parent_bill_id || bill.id],
    );
    const isCreditCardBill = ccRes.rows.length > 0;
    if (isCreditCardBill) {
      const card = ccRes.rows.item(0);
      const transfer = await createTransfer({
        fromAccount: paySource,
        toAccount: card.source_id,
        amount: bill.amount,
        note:
          notes && String(notes).trim()
            ? String(notes).trim()
            : `${bill.name} ${payingMonthYear}`,
        date: payDate,
      });
      // Link the debit transaction with the bill
      txId = transfer.debitTransactionId;
    } else {
      // Normal bill payment
      txId = await createTransaction({
        type: "expense",
        amount: bill.amount,
        category_id: bill.category_id,
        source_id: paySource,
        date: payDate,
        notes: transactionNote,
        bill_id: billId,
      });
    }
  }

  await executeSql(
    `UPDATE bills
     SET status=?,
         is_paid=?,
         paid_at=?,
         linked_transaction_id=?,
         updated_at=?
     WHERE id=?`,
    [BILL_STATUS.PAID, 1, paidAt, txId, paidAt, billId],
  );

  // Record in junction table (idempotent)
  if (txId) {
    await addTransactionToBill(billId, txId);
  }

  // Synchronize payment with any paired duplicate bill in the same recurring cycle
  try {
    await syncRecurringCycleDuplicatesOnPayment(bill, { paidAt, txId });
  } catch (syncErr) {
    console.warn("[markBillPaid] Duplicate sync warning:", syncErr);
  }

  // If this bill is linked to a credit card statement, update the statement status too
  await executeSql(
    `UPDATE credit_card_statements
     SET status = 'paid', payments = closing_balance
     WHERE bill_id = ?`,
    [billId]
  );

  // Sync downstream credit card statements immediately if this bill belonged to a card
  try {
    await runCreditCardStatementScheduler();
  } catch (schedErr) {
    console.warn("[markBillPaid] Scheduler sync warning:", schedErr);
  }

  // IMPORTANT:
  // Marking a bill as paid must NOT create the next recurring occurrence.
  // The recurring scheduler handles future occurrences.

  emitBillsChanged();
  return txId;
}

/**
 * Ensure the NEXT recurring occurrence exists only when it is
 * within 7 days of its due date.
 *
 * IMPORTANT:
 *
 * Marking a bill as paid does NOT call this function anymore.
 *
 * This function is intended to be called by the recurring scheduler.
 *
 * Example:
 *
 *   Today:      Sep 1
 *   Next due:   Sep 10
 *
 *   9 days away
 *   → DO NOT CREATE
 *
 *   Today:      Sep 3
 *   Next due:   Sep 10
 *
 *   7 days away
 *   → CREATE
 *
 *   Today:      Sep 10
 *   Next due:   Sep 10
 *
 *   0 days away
 *   → CREATE
 */
async function _ensureNextOccurrence(templateId) {
  await ensureRecurringOccurrenceColumn();
  await ensureRecurringOccurrenceUniqueIndex();

  const template = await getBillById(templateId);

  if (
    !template ||
    Number(template.is_recurring) !== 1 ||
    !template.recurrence_type
  ) {
    return;
  }

  await backfillMissingOccurrenceKeys(template);

  const type = String(template.recurrence_type || "").toLowerCase();

  const effectiveDate =
    template.recurrence_effective_date || template.due_date || todayStr();

  const effectiveDateOnly = String(effectiveDate).slice(0, 10);

  const today = todayStr();
  // NEXT 7 DAYS
  const todayDate = new Date(`${today}T00:00:00`);
  const sevenDaysFromToday = new Date(todayDate);
  sevenDaysFromToday.setDate(sevenDaysFromToday.getDate() + 7);
  const sevenDaysDate = formatDate(sevenDaysFromToday);

  // ---------------------------------------------------------
  // GENERATE ONLY ENOUGH DATES TO FIND THE NEXT OCCURRENCE
  //
  // We do NOT generate years of future rows.
  // ---------------------------------------------------------
  let probeDate = new Date(`${today}T00:00:00`);
  if (type === "yearly" || type === "year" || type === "annual") {
    probeDate.setFullYear(probeDate.getFullYear() + 2);
  } else if (type === "monthly" || type === "month") {
    probeDate.setFullYear(probeDate.getFullYear() + 1);
  } else if (type === "weekly" || type === "week") {
    probeDate.setMonth(probeDate.getMonth() + 3);
  } else {
    // Daily / other recurrence
    probeDate.setMonth(probeDate.getMonth() + 1);
  }

  let upTo = formatDate(probeDate);
  // Respect recurrence end date.
  if (
    template.recurrence_end_date &&
    String(template.recurrence_end_date).slice(0, 10) < upTo
  ) {
    upTo = String(template.recurrence_end_date).slice(0, 10);
  }
  const allDates = generateOccurrenceDates(template, upTo);
  if (!allDates || !allDates.length) {
    return;
  }
  // ---------------------------------------------------------
  // LOAD EXISTING OCCURRENCES
  // ---------------------------------------------------------

  const existingRes = await executeSql(
    `SELECT
         id,
         due_date,
         recurrence_occurrence_key,
         deleted_at
       FROM bills
       WHERE parent_bill_id = ?`,
    [templateId],
  );

  const existingRows = rowsToArray(existingRes);
  const deletedKeys = await getDeletedOccurrenceKeys(templateId);

  const existingKeys = new Set();
  for (const row of existingRows) {
    if (row.deleted_at) {
      continue;
    }

    if (row.recurrence_occurrence_key) {
      existingKeys.add(String(row.recurrence_occurrence_key));
    } else if (row.due_date) {
      const key = getRecurrenceOccurrenceKey(
        template.recurrence_type,
        row.due_date,
        template.recurrence_interval,
      );
      if (key) {
        existingKeys.add(String(key));
      }
    }
  }

  // ---------------------------------------------------------
  // FIND FIRST MISSING FUTURE OCCURRENCE
  // ---------------------------------------------------------

  let nextDueDate = null;

  for (const dueDate of allDates) {
    const dueDateOnly = String(dueDate).slice(0, 10);

    // Do not use dates before the effective recurrence date.
    if (dueDateOnly < effectiveDateOnly) {
      continue;
    }
    const templateKey = getRecurrenceOccurrenceKey(
      template.recurrence_type,
      template.due_date,
      template.recurrence_interval,
    );

    const occurrenceKey = getRecurrenceOccurrenceKey(
      template.recurrence_type,
      dueDateOnly,
      template.recurrence_interval,
    );

    // Template's own date already exists.
    if (
      dueDateOnly === String(template.due_date || "").slice(0, 10) ||
      (templateKey && occurrenceKey && String(occurrenceKey) === String(templateKey))
    ) {
      continue;
    }

    // Skip if intentionally deleted.
    if (
      (occurrenceKey && deletedKeys.has(String(occurrenceKey))) ||
      deletedKeys.has(dueDateOnly)
    ) {
      continue;
    }

    // Already exists.
    if (occurrenceKey && existingKeys.has(String(occurrenceKey))) {
      continue;
    }

    // Also check by actual due date (including soft-deleted rows).
    const alreadyExists = existingRows.some(
      (row) =>
        row.due_date &&
        String(row.due_date).slice(0, 10) === dueDateOnly,
    );

    if (alreadyExists) {
      continue;
    }
    nextDueDate = dueDateOnly;

    break;
  }

  if (!nextDueDate) {
    return;
  }

  // ---------------------------------------------------------
  // CRITICAL 7-DAY CHECK
  // ---------------------------------------------------------

  if (nextDueDate > sevenDaysDate) {
    console.log(
      "[RecurringScheduler] Next occurrence is more than 7 days away. Not creating.",
      {
        templateId,
        nextDueDate,
        today,
        createAfter: sevenDaysDate,
      },
    );
    return;
  }
  // ---------------------------------------------------------
  // RESPECT END DATE
  // ---------------------------------------------------------
  if (
    template.recurrence_end_date &&
    nextDueDate > String(template.recurrence_end_date).slice(0, 10)
  ) {
    return;
  }
  // ---------------------------------------------------------
  // CREATE ONLY THIS ONE OCCURRENCE
  // ---------------------------------------------------------
  const newBillId = await _insertBill({
    name: template.name,
    amount: template.amount,
    due_date: nextDueDate,
    status: BILL_STATUS.PENDING,
    is_recurring: 0,
    recurrence_type: null,
    recurrence_interval: 1,
    recurrence_end_date: null,
    category_id: template.category_id,
    source_id: template.source_id,
    reminder_days_before: template.reminder_days_before,
    auto_pay: template.auto_pay,
    notes: template.notes,
    attachment_url: template.attachment_url,
    paid_at: null,
    is_paid: 0,
    linked_transaction_id: null,
    parent_bill_id: templateId,
    recurrence_occurrence_key: occurrenceKey,
  });

  // Trigger Bill Generated Notification if enabled
  try {
    const { Platform } = require('react-native');
    if (Platform.OS !== 'web') {
      const { isNotificationEnabled } = require('../database/notifications');
      const enabled = await isNotificationEnabled('BILL_GENERATED');
      if (enabled && newBillId) {
        const Notifications = require('expo-notifications');
        const formattedAmount = Number(template.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const dueDateFormatted = nextDueDate ? new Date(nextDueDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : nextDueDate;
        await Notifications.scheduleNotificationAsync({
          content: {
            title: `📋 New Bill Generated • ${template.name}`,
            body: `Amount: ₹${formattedAmount} | Due Date: ${dueDateFormatted}\nAdded to your schedule. Tap to view details.`,
            data: { screen: 'BillDetail', billId: newBillId, type: 'BILL_GENERATED' },
            sound: true,
            channelId: 'bills_channel'
          },
          trigger: null // Deliver immediately
        });
      }
    }
  } catch (notifErr) {
    console.warn('Failed to notify bill generation', notifErr);
  }

  // Also sync bill notifications so the due reminder is scheduled
  try {
    const { syncBillNotifications } = require('./notificationService');
    await syncBillNotifications();
  } catch (syncErr) {
    console.warn('Failed to sync bill notifications after occurrence creation', syncErr);
  }

  console.log("[RecurringScheduler] Created next occurrence:", {
    templateId,
    newBillId,
    dueDate: nextDueDate,
    today,
    daysUntilDue: daysBetween(today, nextDueDate),
  });
}

async function ensureRecurringOccurrenceUniqueIndex() {
  try {
    await executeSql(
      `
      CREATE UNIQUE INDEX IF NOT EXISTS
      idx_bills_recurring_occurrence
      ON bills(parent_bill_id, recurrence_occurrence_key)
      WHERE parent_bill_id IS NOT NULL
        AND recurrence_occurrence_key IS NOT NULL
        AND deleted_at IS NULL
    `,
      [],
    );
  } catch (e) {
    console.warn(
      "[Bills] Could not create recurring occurrence unique index:",
      e,
    );
  }
}

// ─── linkAdditionalTransaction ────────────────────────────────────────────────
export async function linkAdditionalTransaction(billId, transactionId) {
  if (!billId || !transactionId) return;
  await addTransactionToBill(billId, transactionId);
  await syncBillPaymentStatus(billId);
  emitBillsChanged();
  emit("transactionsChanged");
}

// ─── getTransactionsForBillLink ───────────────────────────────────────────────
export async function getTransactionsForBillLink(bill) {
  try {
    if (!bill) {
      return [];
    }
    // =========================================================
    // 1. CURRENT BILL DATE
    // =========================================================
    const currentDueDate = bill?.due_date
      ? String(bill.due_date).slice(0, 10)
      : null;
    if (!currentDueDate) {
      return [];
    }
    const currentDate = new Date(`${currentDueDate}T00:00:00`);
    if (Number.isNaN(currentDate.getTime())) {
      return [];
    }
    // =========================================================
    // 2. DETERMINE BILL SERIES
    // =========================================================

    const parentId =
      bill.parent_bill_id || (Number(bill.is_recurring) === 1 ? bill.id : null);

    // =========================================================
    // 3. DETERMINE END DATE & GET SERIES BILLS
    // =========================================================
    // Bound the search to the end of this bill's calendar month.
    let filterEndDate = todayStr();
    let allSeriesBills = [];

    const endOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0);
    filterEndDate = `${endOfMonth.getFullYear()}-${String(endOfMonth.getMonth() + 1).padStart(2, "0")}-${String(endOfMonth.getDate()).padStart(2, "0")}`;

    if (parentId) {
      // Fetch all bills in the series and filter in JS (WebSQLite doesn't support complex WHERE or OR)
      const resChildren = await executeSql(`SELECT * FROM bills WHERE parent_bill_id = ?`, [parentId]);
      const resParent = await executeSql(`SELECT * FROM bills WHERE id = ?`, [parentId]);

      const allRows = [...rowsToArray(resChildren), ...rowsToArray(resParent)];

      // Deduplicate in case a bill matches both (e.g. parent_bill_id = id which shouldn't happen, but just safe)
      const uniqueRowsMap = new Map();
      allRows.forEach(row => {
        if (!row.deleted_at) {
          uniqueRowsMap.set(row.id, row);
        }
      });
      allSeriesBills = Array.from(uniqueRowsMap.values());
    }

    // Always allow linking transactions up to today if today is still within a reasonable window,
    // but the user explicitly requested we bound it to the bill's duration month.
    // So we will stick strictly to the calculated filterEndDate.

    let filterStartDate = null;
    let previousBill = null;

    if (parentId) {
      // Find the most recent PAID bill before this one
      const prevPaidBills = allSeriesBills
        .filter(b =>
          b.due_date &&
          String(b.due_date).slice(0, 10) < currentDueDate &&
          (Number(b.is_paid) === 1 || String(b.status).toLowerCase() === 'paid')
        )
        .sort((a, b) => String(b.due_date).localeCompare(String(a.due_date)));

      if (prevPaidBills.length > 0) {
        previousBill = prevPaidBills[0];

        let startDate = previousBill.paid_at
          ? String(previousBill.paid_at).slice(0, 10)
          : String(previousBill.due_date).slice(0, 10);

        // If the previous bill was paid absurdly late (after the current bill is even due),
        // we ignore the paid_at date and fall back to its due_date to preserve the billing cycle.
        if (startDate > currentDueDate) {
          startDate = String(previousBill.due_date).slice(0, 10);
        }

        // The transaction for this previous bill was already accounted for on `startDate`,
        // so we must fetch transactions starting from the DAY AFTER it was paid.
        const startObj = new Date(`${startDate}T00:00:00`);
        startObj.setDate(startObj.getDate() + 1);
        startDate = `${startObj.getFullYear()}-${String(startObj.getMonth() + 1).padStart(2, "0")}-${String(startObj.getDate()).padStart(2, "0")}`;

        filterStartDate = startDate;

        console.log("[getTransactionsForBillLink] Found previous PAID bill:", {
          currentBillId: bill.id,
          previousBillId: previousBill.id,
          paidAt: previousBill.paid_at,
          filterStartDate,
        });
      } else {
        // If no paid bill found, find the VERY FIRST (oldest) bill to use as a bound
        // This handles cases where multiple previous bills were skipped/unpaid.
        const prevAnyBills = allSeriesBills
          .filter(b => b.due_date && String(b.due_date).slice(0, 10) < currentDueDate)
          .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date))); // ASCENDING sort

        if (prevAnyBills.length > 0) {
          previousBill = prevAnyBills[0]; // Oldest bill

          const startObj = new Date(`${String(previousBill.due_date).slice(0, 10)}T00:00:00`);
          startObj.setDate(startObj.getDate() + 1);
          filterStartDate = `${startObj.getFullYear()}-${String(startObj.getMonth() + 1).padStart(2, "0")}-${String(startObj.getDate()).padStart(2, "0")}`;

          console.log("[getTransactionsForBillLink] No paid bills found, using oldest bill + 1 day:", {
            currentBillId: bill.id,
            previousBillId: previousBill.id,
            dueDate: previousBill.due_date,
            filterStartDate,
          });
        }
      }
    }

    if (!filterStartDate) {
      // Fallback: 1st of the previous calendar month
      const previousMonthStart = new Date(
        currentDate.getFullYear(),
        currentDate.getMonth() - 1,
        1,
      );
      filterStartDate = `${previousMonthStart.getFullYear()}-${String(
        previousMonthStart.getMonth() + 1,
      ).padStart(2, "0")}-01`;

      console.log("[getTransactionsForBillLink] No previous bill found, using fallback:", {
        currentBillId: bill.id,
        filterStartDate,
      });
    }

    // =========================================================
    // SAFETY
    // =========================================================
    // 7. LOAD EXPENSE TRANSACTIONS
    // =========================================================

    let rows = [];

    if (Platform.OS === "web") {
      const txRes = await executeSql(
        `SELECT *
         FROM transactions
         WHERE type = 'expense'
         ORDER BY date DESC`,
        [],
      );
      const sourceRes = await executeSql(`SELECT * FROM sources`, []);
      const catRes = await executeSql(`SELECT * FROM categories`, []);
      const sourceMap = new Map(rowsToArray(sourceRes).map((s) => [s.id, s]));
      const catMap = new Map(rowsToArray(catRes).map((c) => [c.id, c]));
      rows = rowsToArray(txRes).map((t) => ({
        ...t,
        source_name: sourceMap.get(t.source_id)?.name || "",
        category_name: catMap.get(t.category_id)?.name || "",
        category_color: catMap.get(t.category_id)?.color || "",
        category_icon: catMap.get(t.category_id)?.icon || "",
      }));
    } else {
      const res = await executeSql(
        `SELECT
           t.*,
           s.name AS source_name,
           c.name AS category_name,
           c.color AS category_color,
           c.icon AS category_icon
         FROM transactions t
         LEFT JOIN sources s
           ON s.id = t.source_id
         LEFT JOIN categories c
           ON c.id = t.category_id
         WHERE t.type = 'expense'
         ORDER BY t.date DESC`,
        [],
      );

      rows = rowsToArray(res);
    }

    // =========================================================
    // 8. DATE FILTER
    //
    // START = calculated based on previous bill
    // END   = TODAY
    //
    // This is the important fix.
    // =========================================================

    rows = rows.filter((tx) => {
      if (String(tx.type).toLowerCase() !== "expense") {
        return false;
      }
      if (!tx.date) {
        return false;
      }
      const txDateOnly = String(tx.date).slice(0, 10);

      return txDateOnly >= filterStartDate && txDateOnly <= filterEndDate;
    });

    // =========================================================
    // 9. REMOVE ALREADY LINKED TRANSACTIONS (FOR ANY BILL)
    // =========================================================
    const allLinkedRes = await executeSql(`SELECT transaction_id FROM bill_linked_transactions`, []);
    const allLinkedIds = new Set(rowsToArray(allLinkedRes).map(r => Number(r.transaction_id)));
    rows = rows.filter((tx) => !allLinkedIds.has(Number(tx.id)));
    // =========================================================
    // 10. PRIORITIZE MATCHES
    //
    // Same category + same amount first.
    // Then newest transaction.
    // =========================================================
    rows.sort((a, b) => {
      const aScore =
        (Number(a.category_id) === Number(bill.category_id) ? 2 : 0) +
        (Number(a.amount) === Number(bill.amount) ? 1 : 0);

      const bScore =
        (Number(b.category_id) === Number(bill.category_id) ? 2 : 0) +
        (Number(b.amount) === Number(bill.amount) ? 1 : 0);

      if (bScore !== aScore) {
        return bScore - aScore;
      }
      return new Date(b.date) - new Date(a.date);
    });

    console.log("[getTransactionsForBillLink] FINAL FILTER:", {
      billId: bill.id,
      currentBillDueDate: currentDueDate,
      previousBillId: previousBill?.id || null,
      previousBillDueDate: previousBill?.due_date || null,
      previousBillPaidAt: previousBill?.paid_at || null,
      filterStartDate,
      filterEndDate,
      transactionCount: rows.length,
    });

    return rows.slice(0, 50);
  } catch (e) {
    console.warn("getTransactionsForBillLink error", e);

    return [];
  }
}

// ─── skip / update / delete ───────────────────────────────────────────────────
export async function skipBill(billId) {
  const bill = await getBillById(billId);

  if (!bill) {
    throw new Error("Bill not found");
  }

  await executeSql(
    `UPDATE bills
     SET status = ?, updated_at = ?
     WHERE id = ?`,
    [BILL_STATUS.SKIPPED, nowIso(), billId],
  );

  /*
   * Credit Card Statement bills are generated by the
   * Credit Card Scheduler.
   *
   * Do NOT create the next occurrence here, otherwise
   * skipping a statement can create an extra bill with
   * the template amount instead of the future statement's
   * actual transaction data.
   */
  const isCreditCardStatement =
    typeof bill.notes === "string" && bill.notes.startsWith("Statement ");

  if (!isCreditCardStatement) {
    const parentId =
      bill.parent_bill_id || (bill.is_recurring ? bill.id : null);

    if (parentId) {
      await _ensureNextOccurrence(parentId);
    }
  }

  emitBillsChanged();
}

export async function unskipBill(billId) {
  const bill = await getBillById(billId);

  const today = todayStr();

  const status =
    bill?.due_date && bill.due_date.slice(0, 10) < today
      ? BILL_STATUS.OVERDUE
      : BILL_STATUS.PENDING;

  await executeSql(
    `UPDATE bills
     SET
       status = ?,
       updated_at = ?
     WHERE id = ?`,
    [status, nowIso(), billId],
  );

  emitBillsChanged();
}

export async function updateBill(id, fields) {
  const existing = await getBillById(id);

  if (!existing) {
    throw new Error("Bill not found");
  }

  await ensureRecurringOccurrenceColumn();
  await ensureRecurringDeletionTable();

  // =========================================================
  // 1. Detect recurrence-rule changes
  // =========================================================

  const dueDateChanged =
    fields.due_date !== undefined &&
    String(fields.due_date).slice(0, 10) !==
    String(existing.due_date || "").slice(0, 10);

  const recurrenceTypeChanged =
    fields.recurrence_type !== undefined &&
    fields.recurrence_type !== existing.recurrence_type;

  const recurrenceIntervalChanged =
    fields.recurrence_interval !== undefined &&
    Number(fields.recurrence_interval || 1) !==
    Number(existing.recurrence_interval || 1);

  const recurrenceEndDateChanged =
    fields.recurrence_end_date !== undefined &&
    String(fields.recurrence_end_date || "").slice(0, 10) !==
    String(existing.recurrence_end_date || "").slice(0, 10);

  const recurrenceEnabledChanged =
    fields.is_recurring !== undefined &&
    Boolean(fields.is_recurring) !== Boolean(existing.is_recurring);

  const recurrenceChanged =
    dueDateChanged ||
    recurrenceTypeChanged ||
    recurrenceIntervalChanged ||
    recurrenceEndDateChanged ||
    recurrenceEnabledChanged;

  const isRecurringTemplate =
    Number(existing.is_recurring) === 1 && !existing.parent_bill_id;

  console.log("[updateBill] RECURRENCE CHANGE CHECK:", {
    id,
    isRecurringTemplate,
    recurrenceChanged,
    dueDateChanged,
    recurrenceTypeChanged,
    recurrenceIntervalChanged,
    recurrenceEndDateChanged,
    recurrenceEnabledChanged,
  });

  // =========================================================
  // 2. Determine NEW recurrence effective date
  // =========================================================

  let recurrenceEffectiveDate = existing.recurrence_effective_date || null;

  if (isRecurringTemplate && recurrenceChanged) {
    /*
     * If the due date itself changed, the new recurrence
     * starts from the NEW due date.
     *
     * Otherwise, when only the recurrence rule changes,
     * we continue AFTER the latest existing bill.
     *
     * Example:
     *
     * Existing yearly:
     * 2020-01-01
     * 2021-01-01
     * ...
     * 2025-01-01
     *
     * Change yearly -> monthly
     * due date remains 2020-01-01
     *
     * New monthly recurrence starts after 2025-01-01.
     */

    if (dueDateChanged) {
      recurrenceEffectiveDate = fields.due_date
        ? String(fields.due_date).slice(0, 10)
        : todayStr();
    } else {
      // -------------------------------------------------------
      // Recurrence rule changed but due date stayed the same.
      //
      // Keep ALL existing child bills because they may contain
      // linked transactions.
      //
      // Find the latest existing bill and start the NEW
      // recurrence immediately after that bill.
      // -------------------------------------------------------

      const existingChildrenResult = await executeSql(
        `SELECT * FROM bills WHERE parent_bill_id = ?`,
        [Number(existing.id)],
      );

      const existingChildren = rowsToArray(existingChildrenResult).filter(
        (row) => !row.deleted_at,
      );

      let latestExistingDate = null;

      for (const child of existingChildren) {
        if (!child.due_date) continue;

        const childDate = String(child.due_date).slice(0, 10);

        if (!latestExistingDate || childDate > latestExistingDate) {
          latestExistingDate = childDate;
        }
      }

      // Also consider the parent/template date.
      const templateDate = existing.due_date
        ? String(existing.due_date).slice(0, 10)
        : null;

      if (
        templateDate &&
        (!latestExistingDate || templateDate > latestExistingDate)
      ) {
        latestExistingDate = templateDate;
      }

      // -------------------------------------------------------
      // IMPORTANT:
      // We need the NEW recurrence start date to be the next
      // occurrence after the latest existing bill.
      //
      // Use generateOccurrenceDates() with the NEW rule and
      // find the first generated date AFTER latestExistingDate.
      //
      // This avoids directly calling addRecurrence().
      // -------------------------------------------------------

      if (
        latestExistingDate &&
        (fields.recurrence_type ||
          fields.recurrence_interval !== undefined ||
          fields.recurrence_end_date !== undefined)
      ) {
        const newRecurrenceType =
          fields.recurrence_type !== undefined
            ? fields.recurrence_type
            : existing.recurrence_type;

        const newInterval =
          fields.recurrence_interval !== undefined
            ? Number(fields.recurrence_interval || 1)
            : Number(existing.recurrence_interval || 1);

        // IMPORTANT:
        // Always use the ORIGINAL due date as the recurrence anchor.
        //
        // Example:
        // Original due date = 2020-01-01
        // Existing monthly bills through = 2021-12-01
        // New recurrence = yearly
        //
        // Probe:
        // 2020-01-01
        // 2021-01-01
        // 2022-01-01  <-- first date after latest existing bill
        //
        // This prevents 2022-01-01 from being missed.

        const originalDueDate = existing.due_date
          ? String(existing.due_date).slice(0, 10)
          : latestExistingDate;

        const recurrenceProbeBill = {
          ...existing,

          is_recurring: 1,

          due_date: originalDueDate,

          recurrence_type: newRecurrenceType,

          recurrence_interval: newInterval,

          // Ignore the old end date while probing.
          recurrence_end_date: null,
        };

        const probeDates = generateOccurrenceDates(
          recurrenceProbeBill,
          todayStr(),
        );

        const nextDate = probeDates.find(
          (date) => String(date).slice(0, 10) > latestExistingDate,
        );

        recurrenceEffectiveDate = nextDate || latestExistingDate;

        console.log(
          "[updateBill] CONTINUING NEW RECURRENCE FROM ORIGINAL DUE-DATE ANCHOR:",
          {
            originalDueDate,
            latestExistingDate,
            newRecurrenceType,
            newInterval,
            recurrenceEffectiveDate,
          },
        );
      } else {
        recurrenceEffectiveDate = existing.due_date
          ? String(existing.due_date).slice(0, 10)
          : todayStr();
      }
    }

    // ---------------------------------------------------------
    // Old deletion exclusions belong to the old recurrence rule.
    // They must not block the new recurrence.
    // ---------------------------------------------------------

    await executeSql(
      `DELETE FROM bill_deleted_occurrences
       WHERE parent_bill_id = ?`,
      [Number(existing.id)],
    );
  }

  // =========================================================
  // 3. Merge updated values
  // =========================================================

  const merged = {
    name: fields.name ?? existing.name,

    amount: fields.amount ?? existing.amount,

    due_date:
      fields.due_date !== undefined ? fields.due_date : existing.due_date,

    status: fields.status ?? existing.status,

    is_recurring:
      fields.is_recurring !== undefined
        ? fields.is_recurring
          ? 1
          : 0
        : existing.is_recurring,

    recurrence_type:
      fields.recurrence_type !== undefined
        ? fields.recurrence_type
        : existing.recurrence_type,

    recurrence_interval:
      fields.recurrence_interval !== undefined
        ? fields.recurrence_interval
        : (existing.recurrence_interval ?? 1),

    recurrence_end_date:
      fields.recurrence_end_date !== undefined
        ? fields.recurrence_end_date
        : existing.recurrence_end_date,

    category_id:
      fields.category_id !== undefined
        ? fields.category_id
        : existing.category_id,

    source_id:
      fields.source_id !== undefined ? fields.source_id : existing.source_id,

    reminder_days_before:
      fields.reminder_days_before ?? existing.reminder_days_before ?? 2,

    auto_pay:
      fields.auto_pay !== undefined
        ? fields.auto_pay
          ? 1
          : 0
        : existing.auto_pay,

    notes: fields.notes !== undefined ? fields.notes : existing.notes,

    attachment_url:
      fields.attachment_url !== undefined
        ? fields.attachment_url
        : existing.attachment_url,

    is_paid:
      fields.is_paid !== undefined
        ? fields.is_paid
          ? 1
          : 0
        : existing.is_paid,

    paid_at: fields.paid_at !== undefined ? fields.paid_at : existing.paid_at,

    last_reminded_at:
      fields.last_reminded_at !== undefined
        ? fields.last_reminded_at
        : existing.last_reminded_at,

    linked_transaction_id:
      fields.linked_transaction_id !== undefined
        ? fields.linked_transaction_id
        : existing.linked_transaction_id,
  };

  // =========================================================
  // 4. Update parent/template
  // =========================================================

  await executeSql(
    `UPDATE bills SET
       name=?,
       amount=?,
       due_date=?,
       status=?,
       is_recurring=?,
       recurrence_type=?,
       recurrence_interval=?,
       recurrence_end_date=?,
       category_id=?,
       source_id=?,
       reminder_days_before=?,
       auto_pay=?,
       notes=?,
       attachment_url=?,
       is_paid=?,
       paid_at=?,
       last_reminded_at=?,
       linked_transaction_id=?,
       recurrence_effective_date=?,
       updated_at=?
     WHERE id=?`,
    [
      merged.name,
      merged.amount,
      merged.due_date,
      merged.status,
      merged.is_recurring,
      merged.recurrence_type,
      merged.recurrence_interval,
      merged.recurrence_end_date,
      merged.category_id,
      merged.source_id,
      merged.reminder_days_before,
      merged.auto_pay,
      merged.notes,
      merged.attachment_url,
      merged.is_paid,
      merged.paid_at,
      merged.last_reminded_at,
      merged.linked_transaction_id,
      recurrenceEffectiveDate,
      nowIso(),
      id,
    ],
  );

  // =========================================================
  // 5. Generate NEW recurrence occurrences
  // =========================================================

  if (
    isRecurringTemplate &&
    recurrenceChanged &&
    Number(merged.is_recurring) === 1 &&
    merged.recurrence_type &&
    merged.due_date
  ) {
    console.log("[updateBill] BACKFILLING NEW RECURRENCE SERIES:", {
      templateId: id,
      dueDate: String(merged.due_date).slice(0, 10),
      recurrenceType: merged.recurrence_type,
      recurrenceInterval: merged.recurrence_interval,
      recurrenceEndDate: merged.recurrence_end_date,
      effectiveDate: recurrenceEffectiveDate,
    });

    await backfillBillOccurrences(id);
  }

  emitBillsChanged();

  console.log("[updateBill] COMPLETE:", {
    id,
    recurrenceChanged,
    recurrenceEffectiveDate,
  });
}

export async function softDeleteBillOccurrence(billId, isTemplate, occurrenceDate) {
  if (!billId) throw new Error("Bill ID is required.");

  const now = nowIso();

  if (isTemplate) {
    // For a template acting as an occurrence, mark the date as deleted and advance the template.
    await ensureRecurringDeletionTable();
    const template = await getBillById(billId);
    const dateKey = occurrenceDate
      ? String(occurrenceDate).slice(0, 10)
      : (template?.due_date ? String(template.due_date).slice(0, 10) : null);
    const recurrenceKey = template?.recurrence_type && dateKey
      ? getRecurrenceOccurrenceKey(template.recurrence_type, dateKey, template.recurrence_interval)
      : null;

    for (const key of [recurrenceKey, dateKey].filter(Boolean)) {
      await executeSql(
        `INSERT OR IGNORE INTO bill_deleted_occurrences (
          parent_bill_id, recurrence_occurrence_key, deleted_at
        ) VALUES (?, ?, ?)`,
        [Number(billId), String(key), now]
      );
    }

    // Advance template due date to the next occurrence so the deleted one no longer shows up
    if (template && dateKey) {
      const nextDueDate = addRecurrence(dateKey, template.recurrence_type);
      if (nextDueDate) {
        await executeSql(
          `UPDATE bills
           SET due_date = ?,
               recurrence_effective_date = ?,
               status = ?,
               is_paid = 0,
               paid_at = NULL,
               linked_transaction_id = NULL,
               updated_at = ?
           WHERE id = ?`,
          [nextDueDate, nextDueDate, BILL_STATUS.PENDING, now, Number(billId)]
        );
      }
    }

    await _ensureNextOccurrence(billId);
  } else {
    // Real child occurrence row
    const billResult = await executeSql(
      `SELECT * FROM bills WHERE id = ? LIMIT 1`,
      [billId]
    );
    if (!billResult.rows.length) return;
    const bill = billResult.rows.item(0);

    if (bill.parent_bill_id) {
      await ensureRecurringDeletionTable();
      const parentTemplate = await getBillById(bill.parent_bill_id);
      const dateKey = bill.due_date ? String(bill.due_date).slice(0, 10) : null;
      const recurrenceKey = parentTemplate?.recurrence_type && dateKey
        ? getRecurrenceOccurrenceKey(parentTemplate.recurrence_type, dateKey, parentTemplate.recurrence_interval)
        : bill.recurrence_occurrence_key;

      for (const key of [recurrenceKey, dateKey, bill.recurrence_occurrence_key].filter(Boolean)) {
        await executeSql(
          `INSERT OR IGNORE INTO bill_deleted_occurrences (
            parent_bill_id, recurrence_occurrence_key, deleted_at
          ) VALUES (?, ?, ?)`,
          [Number(bill.parent_bill_id), String(key), now]
        );
      }
    }
    // Soft delete it
    await executeSql(
      `UPDATE bills SET deleted_at = ?, updated_at = ? WHERE id = ?`,
      [now, now, billId]
    );
  }

  emitBillsChanged();
}

export async function deleteBill(id) {
  console.log("=================================================");
  console.log("[deleteBill] START");
  console.log("[deleteBill] Raw ID received:", id);
  console.log("[deleteBill] Raw ID type:", typeof id);

  if (id === null || id === undefined || id === "") {
    throw new Error("Bill ID is required.");
  }

  // =========================================================
  // 0. Normalize credit-card synthetic IDs
  // =========================================================

  let rawId = id;

  if (typeof rawId === "string" && rawId.startsWith("cc-")) {
    rawId = rawId.substring(3);

    console.log("[deleteBill] Normalized credit-card ID:", rawId);
  }

  const billId = Number(rawId);

  if (!Number.isInteger(billId) || billId <= 0) {
    throw new Error("Invalid bill ID.");
  }

  try {
    // =========================================================
    // 1. Find requested bill
    // =========================================================

    const billResult = await executeSql(
      `SELECT *
       FROM bills
       WHERE id = ?
       LIMIT 1`,
      [billId],
    );

    if (!billResult.rows.length) {
      throw new Error("Bill not found.");
    }

    const bill = billResult.rows.item(0);

    console.log("[deleteBill] BILL FOUND:", {
      id: bill.id,
      name: bill.name,
      amount: bill.amount,
      due_date: bill.due_date,
      is_recurring: bill.is_recurring,
      parent_bill_id: bill.parent_bill_id,
      linked_transaction_id: bill.linked_transaction_id,
      is_paid: bill.is_paid,
      paid_at: bill.paid_at,
    });

    // =========================================================
    // 2. Determine the ROOT recurring parent
    //
    // If deleting a child occurrence, delete the whole series.
    // If deleting the parent, delete the whole series.
    // =========================================================

    let rootBillId = billId;

    const hasParent =
      bill.parent_bill_id !== null &&
      bill.parent_bill_id !== undefined &&
      bill.parent_bill_id !== "" &&
      Number(bill.parent_bill_id) > 0;

    if (hasParent) {
      rootBillId = Number(bill.parent_bill_id);

      console.log(
        "[deleteBill] Child occurrence detected. Root parent:",
        rootBillId,
      );
    }

    // =========================================================
    // 3. Build complete bill family
    //
    // Parent + ALL generated occurrences.
    // =========================================================

    const billIds = [rootBillId];

    const childrenResult = await executeSql(
      `SELECT id
       FROM bills
       WHERE parent_bill_id = ?`,
      [rootBillId],
    );

    for (let i = 0; i < childrenResult.rows.length; i++) {
      const child = childrenResult.rows.item(i);
      const childId = Number(child.id);

      if (
        Number.isInteger(childId) &&
        childId > 0 &&
        !billIds.includes(childId)
      ) {
        billIds.push(childId);
      }
    }

    console.log("[deleteBill] COMPLETE BILL FAMILY TO DELETE:", billIds);

    // =========================================================
    // 4. Remove bill-linked-transaction relationships
    //
    // IMPORTANT:
    // Transactions themselves are NEVER deleted.
    // =========================================================

    for (const targetBillId of billIds) {
      const linkedResult = await executeSql(
        `SELECT id, bill_id, transaction_id
         FROM bill_linked_transactions
         WHERE bill_id = ?`,
        [targetBillId],
      );

      console.log(
        `[deleteBill] Linked transaction count for bill ${targetBillId}:`,
        linkedResult.rows.length,
      );

      const unlinkResult = await executeSql(
        `DELETE FROM bill_linked_transactions
         WHERE bill_id = ?`,
        [targetBillId],
      );

      console.log(`[deleteBill] Unlink result for bill ${targetBillId}:`, {
        rowsAffected: unlinkResult.rowsAffected,
      });
    }

    // =========================================================
    // 5. Clear direct bill -> transaction references
    //
    // Transaction rows remain untouched.
    // =========================================================

    for (const targetBillId of billIds) {
      const result = await executeSql(
        `UPDATE bills
         SET
           linked_transaction_id = NULL,
           paid_at = NULL,
           is_paid = 0,
           updated_at = ?
         WHERE id = ?`,
        [nowIso(), targetBillId],
      );

      console.log(
        `[deleteBill] Cleared transaction reference for ${targetBillId}:`,
        {
          rowsAffected: result.rowsAffected,
        },
      );
    }

    // =========================================================
    // 6. Remove credit-card statement records
    // =========================================================

    for (const targetBillId of billIds) {
      const result = await executeSql(
        `UPDATE credit_card_statements
         SET bill_id = NULL, status = 'generated', payments = 0
         WHERE bill_id = ?`,
        [targetBillId],
      );

      if (result.rowsAffected) {
        console.log(
          `[deleteBill] Credit-card statement removed for ${targetBillId}:`,
          result.rowsAffected,
        );
      }
    }

    // =========================================================
    // 7. Permanently delete ALL bill records
    //
    // Parent/template is deleted too.
    // =========================================================

    for (const targetBillId of billIds) {
      const result = await executeSql(
        `DELETE FROM bills
         WHERE id = ?`,
        [targetBillId],
      );

      console.log(`[deleteBill] BILL DELETE ${targetBillId}:`, {
        rowsAffected: result.rowsAffected,
      });
    }

    // =========================================================
    // 8. IMPORTANT:
    // Remove recurring-occurrence deletion markers for this
    // series because the entire series itself is gone.
    // =========================================================

    try {
      await ensureRecurringDeletionTable();

      const markerResult = await executeSql(
        `DELETE FROM bill_deleted_occurrences
         WHERE parent_bill_id = ?`,
        [rootBillId],
      );

      console.log("[deleteBill] Removed recurring deletion markers:", {
        parentBillId: rootBillId,
        rowsAffected: markerResult.rowsAffected,
      });
    } catch (markerError) {
      console.warn(
        "[deleteBill] Could not remove recurring deletion markers:",
        markerError,
      );
    }

    // =========================================================
    // 9. FINAL VERIFICATION
    // =========================================================

    const remainingResult = await executeSql(
      `SELECT id, name, parent_bill_id, is_recurring
       FROM bills
       WHERE id = ?
          OR parent_bill_id = ?`,
      [rootBillId, rootBillId],
    );

    console.log("[deleteBill] REMAINING BILL FAMILY:", {
      rows: remainingResult.rows.length,
    });

    if (remainingResult.rows.length > 0) {
      const remaining = [];

      for (let i = 0; i < remainingResult.rows.length; i++) {
        remaining.push(remainingResult.rows.item(i));
      }

      console.error(
        "[deleteBill] WARNING - BILL FAMILY STILL EXISTS:",
        remaining,
      );
    } else {
      console.log(
        "[deleteBill] SUCCESS - COMPLETE BILL FAMILY DELETED:",
        billIds,
      );
    }

    // =========================================================
    // 10. Notify the app
    // =========================================================

    emitBillsChanged();

    console.log("[deleteBill] Permanently deleted bills:", billIds);

    console.log("[deleteBill] Linked transactions were preserved.");

    console.log("[deleteBill] COMPLETE");
    console.log("=================================================");
  } catch (error) {
    console.error("[deleteBill] FAILED:", error);

    console.log("=================================================");

    throw error;
  }
}

// ─── scheduler / reminders ────────────────────────────────────────────────────

export async function runRecurringScheduler() {
  await syncBillStatuses();
  const rows = (await fetchAllBillsRaw()).map(normalizeBill).filter(Boolean);

  // Only recurring templates.
  const templates = rows.filter(
    (bill) =>
      Number(bill.is_recurring) === 1 &&
      !bill.parent_bill_id &&
      bill.recurrence_type &&
      !bill.deleted_at,
  );

  for (const template of templates) {
    try {
      await _ensureNextOccurrence(template.id);
    } catch (error) {
      console.error(
        "[runRecurringScheduler] Failed for template:",
        template.id,
        error,
      );
    }
  }
}

function padDateValue(value) {
  return String(value).padStart(2, "0");
}

function formatDate(date) {
  return `${date.getFullYear()}-${padDateValue(date.getMonth() + 1)}-${padDateValue(date.getDate())}`;
}

function normalizeStatementDay(day, year, month) {
  const lastDay = new Date(year, month, 0).getDate();
  return Math.min(Number(day) || 1, lastDay);
}

function getStatementPeriod(statementDay, referenceDate) {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();

  // Current statement date
  const currentStatementDay = normalizeStatementDay(
    statementDay,
    year,
    month + 1,
  );

  const statementDate = new Date(year, month, currentStatementDay);

  // Previous month
  const previousMonthDate = new Date(year, month - 1, 1);

  const previousYear = previousMonthDate.getFullYear();
  const previousMonth = previousMonthDate.getMonth();

  const previousStatementDay = normalizeStatementDay(
    statementDay,
    previousYear,
    previousMonth + 1,
  );

  const previousStatementDate = new Date(
    previousYear,
    previousMonth,
    previousStatementDay,
  );

  // Billing cycle starts on previous statement date
  const statementStart = new Date(previousStatementDate);

  // Billing cycle ends the day before current statement date
  const statementEnd = new Date(statementDate);
  statementEnd.setDate(statementEnd.getDate() - 1);

  return {
    statementStart,
    statementEnd,
    statementDate,
  };
}

export async function processReminders() {
  await syncBillStatuses();
  const today = todayStr();
  const rows = (await fetchAllBillsRaw()).map(normalizeBill).filter(Boolean);
  const due = [];

  for (const bill of rows) {
    if (bill.status === BILL_STATUS.PAID || bill.status === BILL_STATUS.SKIPPED)
      continue;
    if (!bill.due_date) continue;
    const days = daysBetween(today, bill.due_date);
    const remindBefore = bill.reminder_days_before ?? 2;
    if (days === null || days < 0 || days > remindBefore) continue;
    const lastReminded = bill.last_reminded_at?.slice(0, 10);
    if (lastReminded === today) continue;
    const remindedAt = nowIso();
    await executeSql(
      `UPDATE bills SET last_reminded_at=?, updated_at=? WHERE id=?`,
      [remindedAt, remindedAt, bill.id],
    );
    due.push({ bill, daysUntilDue: days });
  }
  return due;
}

export async function runBillMaintenance() {
  await syncBillStatuses();
  await runRecurringScheduler();
  await runCreditCardStatementScheduler();
  return processReminders();
}

export default {
  createBill,
  getBills,
  getBillById,
  getBillSeries,
  getBillsForCurrentMonth,
  backfillBillOccurrences,
  getBillsSummary,
  getBillInsights,
  markBillPaid,
  linkAdditionalTransaction,
  addTransactionToBill,
  removeTransactionFromBill,
  getBillLinkedTransactions,
  getBillsForTransaction,
  unlinkBillFromTransaction,
  linkBillToTransaction,
  cleanupDuplicateTransferBillLinks,
  getTransferInfoForTransaction,
  calcBillPaidAmount,
  syncBillPaymentStatus,
  getAvailableBillsForTransactionLink,
  getTransactionsForBillLink,
  skipBill,
  unskipBill,
  updateBill,
  deleteBill,
  runRecurringScheduler,
  processReminders,
  runBillMaintenance,
  syncBillStatuses,
  healDuplicateBills,
  createBillLinkedTransactionsTable,
};
