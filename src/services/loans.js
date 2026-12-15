import { executeSql, executeBatch } from "../database/db";
import events from "./events";
import { createTransaction, getTransactionById } from "./transactions";
import calc from "./loanCalculations";

export async function createLoan(loan) {
  const res = await executeSql(
    `INSERT INTO loans (
            loan_name,
            loan_type,
            lender,
            loan_direction,
            principal_amount,
            original_principal_amount,
            interest_rate,
            loan_start_date,
            loan_end_date,
            tenure_months,
            emi_amount,
            emi_day,
            outstanding_amount,
            principal_paid,
            interest_paid,
            total_paid,
            remaining_months,
            status,
            notes
        )
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      loan.loan_name,
      loan.loan_type,
      loan.lender,
      loan.loan_direction ?? "BORROWED",
      loan.principal_amount ?? 0,
      loan.principal_amount ?? 0,
      loan.interest_rate ?? 0,
      loan.loan_start_date ?? null,
      loan.loan_end_date ?? null,
      loan.tenure_months ?? 0,
      loan.emi_amount ?? 0,
      loan.emi_day ?? null,
      loan.outstanding_amount ?? loan.principal_amount ?? 0,
      loan.principal_paid ?? 0,
      loan.interest_paid ?? 0,
      loan.total_paid ?? 0,
      loan.remaining_months ?? loan.tenure_months ?? 0,
      loan.status ?? "Active",
      loan.notes ?? null,
    ],
  );

  const loanId = res.insertId;

  // ── Auto-create linked transaction if source AND category provided ──
  if (loan.source_id && loan.category_id) {
    try {
      const isLent = (loan.loan_direction ?? "BORROWED") === "LENT";
      const txType = isLent ? "expense" : "income";
      const direction = isLent ? "debit" : "credit";
      const txNotes = isLent
        ? `Loan given: ${loan.loan_name}`
        : `Loan received: ${loan.loan_name}`;
      const loanStartDate = loan.loan_start_date
        ? new Date(loan.loan_start_date)
        : new Date();
      if (Number.isNaN(loanStartDate.getTime())) {
        throw new Error(`Invalid loan start date: ${loan.loan_start_date}`);
      }
      const normalizedLoanStartDate = loanStartDate.toISOString();
      const txId = await createTransaction({
        type: txType,
        amount: loan.principal_amount ?? 0,
        category_id: loan.category_id,
        source_id: loan.source_id,
        /*
         * IMPORTANT:
         *
         * loan_start_date already contains
         * both date AND time.
         *
         * DO NOT append another time.
         *
         * Correct:
         * 2024-07-14T12:27:00.000Z
         *
         * Wrong:
         * 2024-07-14T12:27:00.000ZT17:57:51
         */
        date: normalizedLoanStartDate,
        notes: txNotes,
        bill_id: null,
        transfer_group_id: null,
        direction,
        loan_id: loanId,
        loan_payment_type: "PRINCIPAL",
        principal_component: loan.principal_amount ?? 0,
        interest_component: 0,
        outstanding_after_payment:
          loan.outstanding_amount ?? loan.principal_amount ?? 0,
        /*
         * Keep linked_date aligned with
         * the exact loan start datetime.
         */
        linked_date: normalizedLoanStartDate,
      });

      await executeSql(`UPDATE loans SET transaction_id = ? WHERE id = ?`, [
        txId,
        loanId,
      ]);
    } catch (e) {
      console.warn("Failed to create loan creation transaction", e);
    }
  }

  try {
    events.emit("loansChanged", { action: "create", id: loanId });
    const { syncLoanEmiNotifications } = require('./notificationService');
    await syncLoanEmiNotifications();
  } catch (e) {}
  return loanId;
}

export async function updateLoan(id, fields) {
  const sets = [];
  const vals = [];
  for (const k of Object.keys(fields)) {
    sets.push(`${k} = ?`);
    vals.push(fields[k]);
  }
  if (sets.length === 0) return;
  vals.push(id);
  await executeSql(
    `UPDATE loans SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ?`,
    vals,
  );
  try {
    events.emit("loansChanged", { action: "update", id, fields });
    const { syncLoanEmiNotifications } = require('./notificationService');
    await syncLoanEmiNotifications();
  } catch (e) {}
}

export async function getLoans() {
  const res = await executeSql("SELECT * FROM loans ORDER BY id DESC");
  const rows = [];
  for (let i = 0; i < res.rows.length; i++) rows.push(res.rows.item(i));
  return rows;
}

export async function getLoanById(id) {
  const res = await executeSql("SELECT * FROM loans WHERE id = ?", [id]);
  if (res.rows.length === 0) return null;
  return res.rows.item(0);
}

export async function deleteLoan(loanId) {
  if (!loanId) {
    throw new Error("Missing loan ID");
  }

  const loan = await getLoanById(loanId);

  if (!loan) {
    throw new Error("Loan not found");
  }

  try {
    // ---------------------------------------------------------
    // 1. Get every transaction linked to this loan.
    //
    // This includes:
    // - Initial loan creation transaction
    // - EMI payments
    // - Prepayments
    // - Advances / additional lending
    // - Foreclosure transaction
    // ---------------------------------------------------------
    const txRes = await executeSql(
      `SELECT id
             FROM transactions
             WHERE loan_id = ?`,
      [loanId],
    );

    const transactionIds = [];

    for (let i = 0; i < txRes.rows.length; i++) {
      transactionIds.push(txRes.rows.item(i).id);
    }

    // ---------------------------------------------------------
    // 2. Delete loan payments first.
    //
    // loan_payments.transaction_id references transactions,
    // so remove these before deleting transactions.
    // ---------------------------------------------------------
    await executeSql(
      `DELETE FROM loan_payments
             WHERE loan_id = ?`,
      [loanId],
    );

    // ---------------------------------------------------------
    // 3. Delete all transactions belonging to this loan.
    //
    // This also deletes the INITIAL LOAN TRANSACTION.
    // The initial transaction is the one stored in:
    //
    // loans.transaction_id
    //
    // But we intentionally delete by loan_id so that no
    // transaction belonging to this loan is left behind.
    // ---------------------------------------------------------
    await executeSql(
      `DELETE FROM transactions
             WHERE loan_id = ?`,
      [loanId],
    );

    // ---------------------------------------------------------
    // 4. Safety cleanup.
    //
    // If the initial transaction somehow exists without the
    // loan_id link but loans.transaction_id points to it,
    // delete that transaction as well.
    // ---------------------------------------------------------
    if (loan.transaction_id) {
      await executeSql(
        `DELETE FROM transactions
                 WHERE id = ?`,
        [loan.transaction_id],
      );
    }

    // ---------------------------------------------------------
    // 5. Delete the loan itself.
    // ---------------------------------------------------------
    await executeSql(
      `DELETE FROM loans
             WHERE id = ?`,
      [loanId],
    );

    // ---------------------------------------------------------
    // 6. Notify the rest of the app.
    // ---------------------------------------------------------
    try {
      events.emit("transactionsChanged", {
        action: "delete",
        loanId,
      });
    } catch (e) {}

    try {
      events.emit("loanPaymentsChanged", {
        action: "delete",
        loanId,
      });
    } catch (e) {}

    try {
      events.emit("loansChanged", {
        action: "delete",
        id: loanId,
      });
      const { syncLoanEmiNotifications } = require('./notificationService');
      await syncLoanEmiNotifications();
    } catch (e) {}

    return true;
  } catch (error) {
    console.error("Delete loan failed:", error);
    throw error;
  }
}

export async function recordPayment({
  loanId,
  date,
  amount,
  paymentType = "EMI",
  sourceId = null,
  categoryId = null,
  notes = "",
}) {
  // Fetch loan
  const loan = await getLoanById(loanId);
  if (!loan) throw new Error("Loan not found");

  // Calculate interest component
  const interestComponent = calc.calculateInterestComponent(
    loan.outstanding_amount,
    loan.interest_rate,
  );
  let principalComponent = +(amount - interestComponent).toFixed(2);
  if (principalComponent < 0) principalComponent = 0;

  const remaining = +(loan.outstanding_amount - principalComponent).toFixed(2);

  // guard duplicate EMI/payment
  if (
    await hasDuplicatePayment(
      loanId,
      date || new Date().toISOString(),
      amount,
      paymentType,
    )
  ) {
    throw new Error("Duplicate payment detected for the same date/amount");
  }

  // Insert payment
  const pRes = await executeSql(
    `INSERT INTO loan_payments (loan_id, payment_date, payment_amount, principal_component, interest_component, remaining_balance, payment_type, payment_source_id, payment_category_id, remarks) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      loanId,
      date || new Date().toISOString(),
      amount,
      principalComponent,
      interestComponent,
      remaining,
      paymentType,
      sourceId || null,
      categoryId || null,
      notes || null,
    ],
  );

  // Update loan aggregates
  const newPrincipalPaid = +(
    Number(loan.principal_paid || 0) + principalComponent
  ).toFixed(2);
  const newInterestPaid = +(
    Number(loan.interest_paid || 0) + interestComponent
  ).toFixed(2);
  const newTotalPaid = +(Number(loan.total_paid || 0) + Number(amount)).toFixed(
    2,
  );

  const newStatus =
    remaining <= 0 && Number(loan.principal_amount || 0) > 0
      ? "Closed"
      : loan.status;

  await executeSql(
    `UPDATE loans SET outstanding_amount = ?, principal_paid = ?, interest_paid = ?, total_paid = ?, remaining_months = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
    [
      remaining < 0 ? 0 : remaining,
      newPrincipalPaid,
      newInterestPaid,
      newTotalPaid,
      calc.calculateRemainingMonths(
        remaining,
        loan.emi_amount || 0,
        loan.interest_rate,
      ),
      newStatus,
      loanId,
    ],
  );

  // Create linked transaction (expense for BORROWED, income for LENT)
  try {
    const isLent = (loan.loan_direction || "BORROWED") === "LENT";
    const txType = isLent ? "income" : "expense";
    const direction = isLent ? "credit" : "debit";
    const txNotes = isLent
      ? `Payment received: ${loan.loan_name}`
      : `Loan payment: ${loan.loan_name}`;

    const txId = await createTransaction({
      type: txType,
      amount: amount,
      category_id: categoryId || null,
      source_id: sourceId || null,
      date: date || new Date().toISOString(),
      notes: txNotes,
      bill_id: null,
      transfer_group_id: null,
      direction,
      loan_id: loanId,
      loan_payment_type: paymentType,
      principal_component: principalComponent,
      interest_component: interestComponent,
      outstanding_after_payment: remaining < 0 ? 0 : remaining,
      linked_date: date || new Date().toISOString(),
    });

    // Link transaction id to payment row
    await executeSql(
      "UPDATE loan_payments SET transaction_id = ? WHERE id = ?",
      [txId, pRes.insertId],
    );
  } catch (e) {
    console.warn("Failed to create linked transaction", e);
  }

  try {
    events.emit("loanPaymentsChanged", {
      action: "create",
      id: pRes.insertId,
      loanId,
    });
  } catch (e) {}
  try {
    events.emit("loansChanged", { action: "update", id: loanId });
    const { syncLoanEmiNotifications } = require('./notificationService');
    await syncLoanEmiNotifications();
  } catch (e) {}

  return pRes.insertId;
}

export async function recordPrepayment({
  loanId,
  date,
  amount,
  reduceEMI = false,
  sourceId = null,
  categoryId = null,
  notes = "",
}) {
  // Prepayment treated as extra principal payment, can choose to reduce EMI or tenure
  const loan = await getLoanById(loanId);
  if (!loan) throw new Error("Loan not found");

  const interestComponent = calc.calculateInterestComponent(
    loan.outstanding_amount,
    loan.interest_rate,
  );
  let principalComponent = +(amount - interestComponent).toFixed(2);
  if (principalComponent < 0) principalComponent = Number(amount);

  const remaining = +(loan.outstanding_amount - principalComponent).toFixed(2);

  // guard duplicate
  if (
    await hasDuplicatePayment(
      loanId,
      date || new Date().toISOString(),
      amount,
      "PREPAYMENT",
    )
  ) {
    throw new Error("Duplicate prepayment detected for the same date/amount");
  }

  const pRes = await executeSql(
    `INSERT INTO loan_payments (loan_id, payment_date, payment_amount, principal_component, interest_component, remaining_balance, payment_type, payment_source_id, payment_category_id, remarks) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      loanId,
      date || new Date().toISOString(),
      amount,
      principalComponent,
      interestComponent,
      remaining,
      "PREPAYMENT",
      sourceId || null,
      categoryId || null,
      notes || null,
    ],
  );

  const newPrincipalPaid = +(
    Number(loan.principal_paid || 0) + principalComponent
  ).toFixed(2);
  const newTotalPrepayment = +(
    Number(loan.total_prepayment || 0) + Number(amount)
  ).toFixed(2);
  const newInterestPaid = +(
    Number(loan.interest_paid || 0) + interestComponent
  ).toFixed(2);
  const newTotalPaid = +(Number(loan.total_paid || 0) + Number(amount)).toFixed(
    2,
  );

  // Recalculate EMI or remaining months if requested
  let newEmi = loan.emi_amount;
  let newRemainingMonths = calc.calculateRemainingMonths(
    remaining,
    loan.emi_amount || 0,
    loan.interest_rate,
  );
  if (reduceEMI && remaining > 0) {
    // calculate new EMI keeping remaining months same
    newEmi =
      calc.calculateEMI(remaining, loan.interest_rate, newRemainingMonths) ||
      loan.emi_amount;
  }

  const newStatus =
    remaining <= 0 && Number(loan.principal_amount || 0) > 0
      ? "Closed"
      : loan.status;

  await executeSql(
    `UPDATE loans SET outstanding_amount = ?, principal_paid = ?, total_prepayment = ?, interest_paid = ?, total_paid = ?, emi_amount = ?, remaining_months = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
    [
      remaining < 0 ? 0 : remaining,
      newPrincipalPaid,
      newTotalPrepayment,
      newInterestPaid,
      newTotalPaid,
      newEmi,
      newRemainingMonths,
      newStatus,
      loanId,
    ],
  );

  // Create linked expense transaction for prepayment
  try {
    const txId = await createTransaction({
      type: "expense",
      amount: amount,
      category_id: categoryId || null,
      source_id: sourceId || null,
      date: date || new Date().toISOString(),
      notes: `Loan prepayment: ${loan.loan_name}`,
      bill_id: null,
      transfer_group_id: null,
      direction: "debit",
      loan_id: loanId,
      loan_payment_type: "PREPAYMENT",
      principal_component: principalComponent,
      interest_component: interestComponent,
      outstanding_after_payment: remaining < 0 ? 0 : remaining,
      linked_date: date || new Date().toISOString(),
    });
    await executeSql(
      "UPDATE loan_payments SET transaction_id = ? WHERE id = ?",
      [txId, pRes.insertId],
    );
  } catch (e) {
    console.warn("Failed to create linked prepayment transaction", e);
  }

  try {
    events.emit("loanPaymentsChanged", {
      action: "prepayment",
      id: pRes.insertId,
      loanId,
    });
  } catch (e) {}
  try {
    events.emit("loansChanged", { action: "update", id: loanId });
    const { syncLoanEmiNotifications } = require('./notificationService');
    await syncLoanEmiNotifications();
  } catch (e) {}

  return pRes.insertId;
}

export async function forecloseLoan({
  loanId,
  date,
  finalPaymentAmount,
  foreclosureCharges = 0,
  sourceId = null,
  categoryId = null,
  notes = "",
}) {
  const loan = await getLoanById(loanId);
  if (!loan) throw new Error("Loan not found");

  const amount =
    Number(finalPaymentAmount || loan.outstanding_amount || 0) +
    Number(foreclosureCharges || 0);
  const outstandingPrincipal = Number(loan.outstanding_amount || 0);
  const interestComponent =
    outstandingPrincipal != null
      ? Math.max(0, +(amount - outstandingPrincipal).toFixed(2))
      : 0;
  const principalComponent = outstandingPrincipal;
  const remaining = 0;

  // guard duplicate
  if (
    await hasDuplicatePayment(
      loanId,
      date || new Date().toISOString(),
      amount,
      "FORECLOSURE",
    )
  ) {
    throw new Error("Duplicate foreclosure detected for the same date/amount");
  }

  const pRes = await executeSql(
    `INSERT INTO loan_payments (loan_id, payment_date, payment_amount, principal_component, interest_component, remaining_balance, payment_type, payment_source_id, payment_category_id, remarks) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      loanId,
      date || new Date().toISOString(),
      amount,
      principalComponent,
      interestComponent,
      remaining,
      "FORECLOSURE",
      sourceId || null,
      categoryId || null,
      notes || null,
    ],
  );

  const newPrincipalPaid = +(
    Number(loan.principal_paid || 0) + principalComponent
  ).toFixed(2);
  const newInterestPaid = +(
    Number(loan.interest_paid || 0) + interestComponent
  ).toFixed(2);
  const newTotalPaid = +(Number(loan.total_paid || 0) + Number(amount)).toFixed(
    2,
  );

  await executeSql(
    `UPDATE loans SET outstanding_amount = ?, principal_paid = ?, interest_paid = ?, total_paid = ?, remaining_months = ?, status = ?, updated_at = ? WHERE id = ?`,
    [
      0,
      newPrincipalPaid,
      newInterestPaid,
      newTotalPaid,
      0,
      "Closed",
      new Date().toISOString(),
      loanId,
    ],
  );

  // Create linked expense transaction for foreclosure
  try {
    const txId = await createTransaction({
      type: "expense",
      amount: amount,
      category_id: categoryId || null,
      source_id: sourceId || null,
      date: date || new Date().toISOString(),
      notes: `Loan foreclosure: ${loan.loan_name}`,
      bill_id: null,
      transfer_group_id: null,
      direction: "debit",
      loan_id: loanId,
      loan_payment_type: "FORECLOSURE",
      principal_component: principalComponent,
      interest_component: interestComponent,
      outstanding_after_payment: remaining,
      linked_date: date || new Date().toISOString(),
    });
    await executeSql(
      "UPDATE loan_payments SET transaction_id = ? WHERE id = ?",
      [txId, pRes.insertId],
    );
  } catch (e) {
    console.warn("Failed to create linked foreclosure transaction", e);
  }

  try {
    events.emit("loanPaymentsChanged", {
      action: "foreclosure",
      id: pRes.insertId,
      loanId,
    });
  } catch (e) {}
  try {
    events.emit("loansChanged", { action: "update", id: loanId });
    const { syncLoanEmiNotifications } = require('./notificationService');
    await syncLoanEmiNotifications();
  } catch (e) {}

  return pRes.insertId;
}

export async function recordAdvance({
  loanId,
  date,
  amount,
  sourceId = null,
  categoryId = null,
  notes = "",
}) {
  const loan = await getLoanById(loanId);
  if (!loan) throw new Error("Loan not found");
  if (!amount || Number(amount) <= 0)
    throw new Error("Amount must be greater than zero");

  // Always ensure a full datetime string with current time if only date is passed
  const fullDate = date
    ? date.length === 10
      ? date + "T" + new Date().toTimeString().slice(0, 8)
      : date
    : new Date().toISOString();

  const advanceAmount = Number(amount);
  const newOutstanding = +(
    Number(loan.outstanding_amount || 0) + advanceAmount
  ).toFixed(2);

  const pRes = await executeSql(
    `INSERT INTO loan_payments (loan_id, payment_date, payment_amount, principal_component, interest_component, remaining_balance, payment_type, payment_source_id, payment_category_id, remarks)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      loanId,
      fullDate,
      advanceAmount,
      advanceAmount,
      0,
      newOutstanding,
      "ADVANCE",
      sourceId || null,
      categoryId || null,
      notes || null,
    ],
  );

  const newPrincipal = +(
    Number(loan.principal_amount || 0) + advanceAmount
  ).toFixed(2);

  await executeSql(
    `UPDATE loans SET outstanding_amount = ?, principal_amount = ?, status = 'Active', updated_at = datetime('now') WHERE id = ?`,
    [newOutstanding, newPrincipal, loanId],
  );

  try {
    const txId = await createTransaction({
      type: "expense",
      amount: advanceAmount,
      category_id: categoryId || null,
      source_id: sourceId || null,
      date: fullDate,
      notes: notes || `Additional lending: ${loan.loan_name}`,
      bill_id: null,
      transfer_group_id: null,
      direction: "debit",
      loan_id: loanId,
      loan_payment_type: "ADVANCE",
      principal_component: advanceAmount,
      interest_component: 0,
      outstanding_after_payment: newOutstanding,
      linked_date: fullDate,
    });
    await executeSql(
      "UPDATE loan_payments SET transaction_id = ? WHERE id = ?",
      [txId, pRes.insertId],
    );
  } catch (e) {
    console.warn("Failed to create linked advance transaction", e);
  }

  try {
    events.emit("loanPaymentsChanged", {
      action: "advance",
      id: pRes.insertId,
      loanId,
    });
  } catch (e) {}
  try {
    events.emit("loansChanged", { action: "update", id: loanId });
    const { syncLoanEmiNotifications } = require('./notificationService');
    await syncLoanEmiNotifications();
  } catch (e) {}

  return pRes.insertId;
}

export async function recordTopUp({
  loanId,
  date,
  amount,
  sourceId = null,
  categoryId = null,
  notes = "",
}) {
  const loan = await getLoanById(loanId);

  if (!loan) {
    throw new Error("Loan not found");
  }

  if ((loan.loan_direction || "BORROWED") !== "BORROWED") {
    throw new Error("Top Up is available only for borrowed loans");
  }

  if (!amount || Number(amount) <= 0) {
    throw new Error("Amount must be greater than zero");
  }

  const fullDate = date
    ? date.length === 10
      ? date + "T" + new Date().toTimeString().slice(0, 8)
      : date
    : new Date().toISOString();

  const topUpAmount = Number(amount);

  const newOutstanding = +(
    Number(loan.outstanding_amount || 0) + topUpAmount
  ).toFixed(2);

  const newPrincipalAmount = +(
    Number(loan.principal_amount || 0) + topUpAmount
  ).toFixed(2);

  const pRes = await executeSql(
    `INSERT INTO loan_payments (
            loan_id,
            payment_date,
            payment_amount,
            principal_component,
            interest_component,
            remaining_balance,
            payment_type,
            payment_source_id,
            payment_category_id,
            remarks
        )
        VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      loanId,
      fullDate,
      topUpAmount,
      topUpAmount,
      0,
      newOutstanding,
      "TOP_UP",
      sourceId || null,
      categoryId || null,
      notes || null,
    ],
  );

  await executeSql(
    `UPDATE loans
         SET outstanding_amount = ?,
             principal_amount = ?,
             status = 'Active',
             updated_at = datetime('now')
         WHERE id = ?`,
    [newOutstanding, newPrincipalAmount, loanId],
  );

  /*
   * Top Up on a BORROWED loan means
   * additional money is received from the lender.
   *
   * Therefore:
   * transaction type = income
   * direction        = credit
   */
  try {
    const txId = await createTransaction({
      type: "income",
      amount: topUpAmount,
      category_id: categoryId || null,
      source_id: sourceId || null,
      date: fullDate,
      notes: notes || `Loan top up: ${loan.loan_name}`,
      bill_id: null,
      transfer_group_id: null,
      direction: "credit",
      loan_id: loanId,
      loan_payment_type: "TOP_UP",
      principal_component: topUpAmount,
      interest_component: 0,
      outstanding_after_payment: newOutstanding,
      linked_date: fullDate,
    });

    await executeSql(
      `UPDATE loan_payments
             SET transaction_id = ?
             WHERE id = ?`,
      [txId, pRes.insertId],
    );
  } catch (e) {
    console.warn("Failed to create linked top up transaction", e);
  }

  try {
    events.emit("loanPaymentsChanged", {
      action: "top_up",
      id: pRes.insertId,
      loanId,
    });
  } catch (e) {}

  try {
    events.emit("loansChanged", {
      action: "update",
      id: loanId,
    });
    const { syncLoanEmiNotifications } = require('./notificationService');
    await syncLoanEmiNotifications();
  } catch (e) {}

  return pRes.insertId;
}

export async function getLoanPayments(loanId, limit = 1000, offset = 0) {
  // support pagination via limit & offset
  const res = await executeSql(
    "SELECT * FROM loan_payments WHERE loan_id = ? ORDER BY payment_date DESC LIMIT ? OFFSET ?",
    [loanId, limit, offset],
  );
  const rows = [];
  for (let i = 0; i < res.rows.length; i++) rows.push(res.rows.item(i));
  return rows;
}

export async function hasDuplicatePayment(loanId, date, amount, paymentType) {
  if (!loanId || !date) return false;
  // consider same-day duplicates: check payments for same loan, type and amount on the same date
  const dayStart = date.substring(0, 10) + "T00:00:00";
  const dayEnd = date.substring(0, 10) + "T23:59:59";
  const res = await executeSql(
    "SELECT * FROM loan_payments WHERE loan_id = ? AND payment_type = ? AND payment_amount = ? AND payment_date BETWEEN ? AND ? LIMIT 1",
    [loanId, paymentType, amount, dayStart, dayEnd],
  );
  return res.rows.length > 0;
}

// Guard to prevent re-entrant recalculation triggering event loops
let _isRecalculating = false;
export async function recalculateLoanFromLinkedTransactions(loanId) {
  const loan = await getLoanById(loanId);
  if (!loan) throw new Error("Loan not found");

  const initialLoanTransactionId = Number(loan.transaction_id || 0);

  // Fetch only the columns we need — avoids pulling large text/blob fields
  const res = await executeSql(
    "SELECT * FROM transactions WHERE loan_id = ? ORDER BY date ASC, id ASC",
    [loanId],
  );

  const allTxs = [];
  for (let i = 0; i < res.rows.length; i++) allTxs.push(res.rows.item(i));

  // ── Seed: derive creation principal from the initial transaction ──
  let creationPrincipal = 0;

  if (initialLoanTransactionId > 0) {
    const initTx = allTxs.find(
      (tx) => Number(tx.id) === initialLoanTransactionId,
    );
    if (initTx) {
      creationPrincipal = Number(initTx.amount || 0);

      if (loan.original_principal_amount !== creationPrincipal) {
        await executeSql(
          `UPDATE loans SET original_principal_amount = ? WHERE id = ?`,
          [creationPrincipal, loanId],
        );
      }
    } else {
      creationPrincipal = Number(loan.original_principal_amount || 0);
    }
  } else {
    creationPrincipal = loan.original_principal_amount != null ? Number(loan.original_principal_amount) : null;

    if (creationPrincipal == null) {
      const additionSum = allTxs
        .filter((tx) => {
          const pt = (tx.loan_payment_type || "").toUpperCase();
          if (pt === "TOP_UP" || pt === "ADVANCE") return true;

          const txType = (tx.type || "").toLowerCase();
          const txDirection = (tx.direction || "").toLowerCase();
          const isLent = (loan.loan_direction || "BORROWED") === "LENT";

          return (
            pt === "LINKED" &&
            ((!isLent && (txType === "income" || txDirection === "credit")) ||
              (isLent && (txType === "expense" || txDirection === "debit")))
          );
        })
        .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);

      creationPrincipal = Math.max(
        0,
        +(Number(loan.principal_amount || 0) - additionSum).toFixed(2),
      );

      await executeSql(
        `UPDATE loans SET original_principal_amount = ? WHERE id = ?`,
        [creationPrincipal, loanId],
      );
    }
  }

  // Exclude initial transaction from replay
  const txs = allTxs.filter(
    (tx) =>
      !(
        initialLoanTransactionId > 0 &&
        Number(tx.id) === initialLoanTransactionId
      ),
  );

  // ── Pure JS replay — ZERO DB calls inside the loop ──
  let outstanding = creationPrincipal;
  let computedPrincipalAmount = creationPrincipal;
  let principalPaid = 0;
  let interestPaid = 0;
  let totalPaid = 0;

  // We build the loan_payments data in memory
  // key = transaction id, value = computed payment row
  const lpMap = {};

  for (const tx of txs) {
    const amount = Number(tx.amount || 0);
    if (amount <= 0) continue;

    const paymentType = (tx.loan_payment_type || "").toUpperCase();
    const isAddition = paymentType === "TOP_UP" || paymentType === "ADVANCE";

    if (isAddition) {
      outstanding = +(outstanding + amount).toFixed(2);
      computedPrincipalAmount = +(computedPrincipalAmount + amount).toFixed(2);

      lpMap[tx.id] = {
        txId: tx.id,
        date: tx.date,
        amount,
        principalComponent: amount,
        interestComponent: 0,
        remainingBalance: outstanding,
        paymentType,
        sourceId: tx.source_id || null,
        categoryId: tx.category_id || null,
        notes: tx.notes || null,
      };
      continue;
    }

    // ── Determine if this transaction increases or decreases outstanding ──
    //
    // Rules:
    //   BORROWED loan + expense  → payment (reduces outstanding)  e.g. EMI paid
    //   BORROWED loan + income   → addition (increases outstanding) e.g. top-up
    //   LENT loan    + expense   → addition (increases outstanding) e.g. lend more
    //   LENT loan    + income    → payment (reduces outstanding)  e.g. repayment received
    //
    // loan_payment_type overrides this logic when it is a known explicit type.
    // Only LINKED (manually linked) transactions need direction inference.

    const isLent = (loan.loan_direction || "BORROWED") === "LENT";
    const txType = (tx.type || "").toLowerCase();
    const txDirection = (tx.direction || "").toLowerCase();

    // Treat as addition if:
    // - BORROWED + income/credit
    // - LENT + expense/debit
    const isInferredAddition =
      paymentType === "LINKED" &&
      ((!isLent && (txType === "income" || txDirection === "credit")) ||
        (isLent && (txType === "expense" || txDirection === "debit")));

    if (isInferredAddition) {
      // Treat the same as TOP_UP / ADVANCE — increases outstanding
      outstanding = +(outstanding + amount).toFixed(2);
      computedPrincipalAmount = +(computedPrincipalAmount + amount).toFixed(2);

      lpMap[tx.id] = {
        txId: tx.id,
        date: tx.date,
        amount,
        principalComponent: amount,
        interestComponent: 0,
        remainingBalance: outstanding,
        paymentType: isLent ? "ADVANCE" : "TOP_UP",
        sourceId: tx.source_id || null,
        categoryId: tx.category_id || null,
        notes: tx.notes || null,
      };
      continue;
    }

    // ── Repayment — reduces outstanding ──
    const interestComponent = calc.calculateInterestComponent(
      outstanding,
      loan.interest_rate,
    );
    let principalComponent = +(amount - interestComponent).toFixed(2);
    if (principalComponent < 0) principalComponent = 0;

    const safeOutstanding = Math.max(
      0,
      +(outstanding - principalComponent).toFixed(2),
    );

    lpMap[tx.id] = {
      txId: tx.id,
      date: tx.date,
      amount,
      principalComponent,
      interestComponent,
      remainingBalance: safeOutstanding,
      paymentType: paymentType || "LINKED",
      sourceId: tx.source_id || null,
      categoryId: tx.category_id || null,
      notes: tx.notes || null,
    };

    outstanding = safeOutstanding;
    principalPaid = +(principalPaid + principalComponent).toFixed(2);
    interestPaid = +(interestPaid + interestComponent).toFixed(2);
    totalPaid = +(totalPaid + amount).toFixed(2);
  }

  // ── DB writes: single atomic batch transaction (1 disk sync instead of 2N+2) ──
  const lpRows = Object.values(lpMap);
  const txById = new Map(txs.map((t) => [Number(t.id), t]));

  let newStatus =
    outstanding <= 0 && computedPrincipalAmount > 0 && totalPaid > 0 ? "Closed" : "Active";

  if (totalPaid <= 0) {
    newStatus = "Active";
  }

  const remainingMonths = calc.calculateRemainingMonths(
    outstanding,
    loan.emi_amount || 0,
    loan.interest_rate,
  );

  const statements = [
    { sql: `DELETE FROM loan_payments WHERE loan_id = ?`, params: [loanId] },
  ];

  const nowIsoStr = new Date().toISOString();
  for (const lp of lpRows) {
    statements.push({
      sql: `INSERT INTO loan_payments
         (loan_id, payment_date, payment_amount, principal_component,
          interest_component, remaining_balance, payment_type,
          payment_source_id, payment_category_id, transaction_id, remarks)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      params: [
        loanId,
        lp.date || nowIsoStr,
        lp.amount,
        lp.principalComponent,
        lp.interestComponent,
        lp.remainingBalance,
        lp.paymentType,
        lp.sourceId,
        lp.categoryId,
        lp.txId,
        lp.notes,
      ],
    });

    const origTx = txById.get(Number(lp.txId));
    if (
      !origTx ||
      Number(origTx.principal_component) !== Number(lp.principalComponent) ||
      Number(origTx.interest_component) !== Number(lp.interestComponent) ||
      Number(origTx.outstanding_after_payment) !== Number(lp.remainingBalance)
    ) {
      statements.push({
        sql: `UPDATE transactions 
         SET principal_component = ?,
             interest_component = ?,
             outstanding_after_payment = ?
         WHERE id = ?`,
        params: [
          lp.principalComponent,
          lp.interestComponent,
          lp.remainingBalance,
          lp.txId,
        ],
      });
    }
  }

  statements.push({
    sql: `UPDATE loans
     SET outstanding_amount = ?,
         principal_amount   = ?,
         principal_paid     = ?,
         interest_paid      = ?,
         total_paid         = ?,
         remaining_months   = ?,
         status             = ?,
         updated_at         = datetime('now')
     WHERE id = ?`,
    params: [
      Math.max(0, outstanding),
      computedPrincipalAmount,
      principalPaid,
      interestPaid,
      totalPaid,
      remainingMonths,
      newStatus,
      loanId,
    ],
  });

  if (typeof executeBatch === "function") {
    await executeBatch(statements);
  } else {
    for (const stmt of statements) {
      await executeSql(stmt.sql, stmt.params);
    }
  }

  // ── Emit with guard so listeners don't re-trigger ──
  _isRecalculating = true;
  try {
    events.emit("loanPaymentsChanged", { action: "recalculate", loanId });
    events.emit("loansChanged", { action: "recalculate", id: loanId });
  } catch (e) {}
  // Small timeout so all sync event handlers finish before clearing guard
  setTimeout(() => {
    _isRecalculating = false;
  }, 100);

  return {
    outstanding: Math.max(0, outstanding),
    principalPaid,
    interestPaid,
    totalPaid,
    remainingMonths,
    status: newStatus,
  };
}

export async function linkTransactionToLoan(transactionId, loanId, opts = {}, options = {}) {
  if (!transactionId || !loanId) throw new Error("Missing params");
  const { skipEvent = false } = options || {};
  const tx = await getTransactionById(transactionId);
  if (!tx) throw new Error("Transaction not found");
  if (tx.transfer_group_id) throw new Error("Cannot link transfer transaction");

  const previousLoanId = tx.loan_id ? Number(tx.loan_id) : null;

  // update transaction with loan info
  const fields = {
    loan_id: loanId,
    loan_payment_type: opts.paymentType || tx.loan_payment_type || "LINKED",
    linked_date: opts.linkedDate || tx.date || new Date().toISOString(),
  };
  await executeSql(
    `UPDATE transactions SET loan_id = ?, loan_payment_type = ?, linked_date = ? WHERE id = ?`,
    [
      fields.loan_id,
      fields.loan_payment_type,
      fields.linked_date,
      transactionId,
    ],
  );

  // If moving from another loan, recalculate the previous loan too
  if (previousLoanId && previousLoanId !== Number(loanId)) {
    await recalculateLoanFromLinkedTransactions(previousLoanId);
  }

  // run recalculation for the loan
  await recalculateLoanFromLinkedTransactions(loanId);

  if (!skipEvent) {
    try {
      events.emit("transactionsChanged", {
        action: "link",
        id: transactionId,
        loanId,
      });
    } catch (e) {}
  }
}

export async function unlinkTransactionFromLoan(transactionId, options = {}) {
  if (!transactionId) throw new Error("Missing transactionId");
  const { skipEvent = false, awaitNotifications = false } = options || {};

  const tx = await getTransactionById(transactionId);
  if (!tx) throw new Error("Transaction not found");

  const loanId = Number(tx.loan_id);
  if (!loanId) throw new Error("Transaction is not linked to any loan");

  // 1. Clear loan fields from the transaction
  await executeSql(
    `UPDATE transactions
     SET loan_id                   = NULL,
         loan_payment_type         = NULL,
         principal_component       = NULL,
         interest_component        = NULL,
         outstanding_after_payment = NULL,
         linked_date               = NULL
     WHERE id = ?`,
    [transactionId],
  );

  // 2. Recalculate — this deletes and rebuilds loan_payments from scratch
  await recalculateLoanFromLinkedTransactions(loanId);

  try {
    if (!skipEvent) {
      events.emit("transactionsChanged", {
        action: "unlink",
        id: transactionId,
        loanId,
      });
    }
    events.emit("loansChanged", { action: "update", id: loanId });
    const { syncLoanEmiNotifications } = require('./notificationService');
    if (awaitNotifications) {
      await syncLoanEmiNotifications();
    } else {
      syncLoanEmiNotifications().catch(() => {});
    }
  } catch (e) {
    console.warn(e);
  }

  return true;
}

export default {
  createLoan,
  updateLoan,
  getLoans,
  getLoanById,
  deleteLoan,
  recordPayment,
  recordPrepayment,
  forecloseLoan,
  recordAdvance,
  recordTopUp,
  getLoanPayments,
  hasDuplicatePayment,
  recalculateLoanFromLinkedTransactions,
  linkTransactionToLoan,
  unlinkTransactionFromLoan,
};
