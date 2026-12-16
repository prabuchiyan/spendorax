export const BILL_STATUS = {
  PENDING: "pending",
  PAID: "paid",
  OVERDUE: "overdue",
  SKIPPED: "skipped",
};

export const RECURRENCE_TYPES = ["MONTHLY", "BI_MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY"];



export function todayStr() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function daysBetween(fromStr, toStr) {
  if (!fromStr || !toStr) return null;
  const a = new Date(fromStr.slice(0, 10));
  const b = new Date(toStr.slice(0, 10));
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

export function addRecurrence(dateStr, type) {
  if (!dateStr || !type) return null;

  const [year, month, day] = dateStr.slice(0, 10).split("-").map(Number);
  
  let y = year;
  let m = month;
  let d = day;
  let interval = 1;

  const upperType = String(type || "").trim().toUpperCase();
  switch (upperType) {
    case "MONTHLY": interval = 1; break;
    case "BI_MONTHLY": interval = 2; break;
    case "QUARTERLY": interval = 3; break;
    case "HALF_YEARLY": interval = 6; break;
    case "YEARLY": interval = 12; break;
    default: return null; // Unrecognized or legacy types (daily/weekly) are skipped
  }

  let totalMonths = month - 1 + interval;
  y += Math.floor(totalMonths / 12);
  m = (totalMonths % 12) + 1;

  // Last day of target month
  const lastDay = new Date(y, m, 0).getDate();
  d = Math.min(day, lastDay);

  return [y, String(m).padStart(2, "0"), String(d).padStart(2, "0")].join("-");
}

export function getOccurrenceDateConstraints({ recurrenceType, occurrenceDate, startDate, endDate }) {
  if (!recurrenceType || !occurrenceDate || !startDate) {
    return { minDate: null, maxDate: null };
  }

  const oDate = new Date(occurrenceDate.slice(0, 10));
  const year = oDate.getFullYear();
  const month = oDate.getMonth(); // 0-indexed

  let min = new Date(year, month, 1);
  let max = new Date(year, month + 1, 0);

  let interval = 1;
  const type = String(recurrenceType).toUpperCase();
  switch (type) {
    case "MONTHLY": interval = 1; break;
    case "BI_MONTHLY": interval = 2; break;
    case "QUARTERLY": interval = 3; break;
    case "HALF_YEARLY": interval = 6; break;
    case "YEARLY": interval = 12; break;
    default: return { minDate: null, maxDate: null };
  }

  // To ensure the occurrence stays within its logical period and doesn't overlap previous/next occurrences
  // we bound it to the calendar bounds of that recurrence step.
  if (interval === 12) {
    // Yearly: stays within the same year
    min = new Date(year, 0, 1);
    max = new Date(year, 11, 31);
  } else if (interval > 1) {
    // For Multi-month periods (Bi-Monthly, Quarterly, Half-Yearly)
    // We anchor based on the start date to find the period boundaries
    const sDate = new Date(startDate.slice(0, 10));
    const sYear = sDate.getFullYear();
    const sMonth = sDate.getMonth();
    
    // Total months since start
    const monthsSinceStart = (year - sYear) * 12 + (month - sMonth);
    // Find the period index
    const periodIndex = Math.floor(monthsSinceStart / interval);
    
    // Calculate the exact start and end month of this period
    const periodStartMonthTotal = sYear * 12 + sMonth + (periodIndex * interval);
    const periodEndMonthTotal = periodStartMonthTotal + interval - 1;
    
    const pStartYear = Math.floor(periodStartMonthTotal / 12);
    const pStartMonth = periodStartMonthTotal % 12;
    const pEndYear = Math.floor(periodEndMonthTotal / 12);
    const pEndMonth = periodEndMonthTotal % 12;
    
    min = new Date(pStartYear, pStartMonth, 1);
    max = new Date(pEndYear, pEndMonth + 1, 0);
  }

  // Respect global bill start and end dates
  const billStart = new Date(startDate.slice(0, 10));
  if (min < billStart) min = billStart;
  
  if (endDate) {
    const billEnd = new Date(endDate.slice(0, 10));
    if (max > billEnd) max = billEnd;
  }

  return { minDate: min, maxDate: max };
}

export function computeBillStatus(bill, today = todayStr()) {
  if (!bill) return BILL_STATUS.PENDING;
  if (bill.deleted_at) return null;
  if (bill.status === BILL_STATUS.SKIPPED) return BILL_STATUS.SKIPPED;
  const paidAmount = Number(bill.paid_amount || bill.total_paid || 0);
  const amount = Number(bill.amount || 0);
  const roundedPaid = Math.round(paidAmount * 100);
  const roundedAmount = Math.round(amount * 100);
  if (
    bill.status === BILL_STATUS.PAID ||
    Number(bill.is_paid) === 1 ||
    Boolean(bill.is_completely_paid) ||
    (roundedAmount > 0 && roundedPaid >= roundedAmount)
  ) {
    return BILL_STATUS.PAID;
  }
  if (
    bill.status === "partially_paid" ||
    Boolean(bill.is_partially_paid) ||
    (roundedPaid > 0 && roundedPaid < roundedAmount)
  ) {
    return "partially_paid";
  }
  if (bill.due_date && bill.due_date.slice(0, 10) < today)
    return BILL_STATUS.OVERDUE;
  return BILL_STATUS.PENDING;
}

export function getBillDisplayStatus(bill) {
  if (!bill) {
    return {
      label: "Due Soon",
      color: "#FFB020",
    };
  }
  const status = String(bill.status || bill.payment_status || "").toLowerCase();
  const paidAmount = Number(bill.paid_amount || bill.total_paid || 0);
  const amount = Number(bill.amount || 0);
  const roundedPaid = Math.round(paidAmount * 100);
  const roundedAmount = Math.round(amount * 100);

  // SKIPPED
  if (status === "skipped") {
    return {
      label: "Skipped",
      color: "#718078",
    };
  }

  const isCompletelyPaid =
    status === "paid" ||
    Number(bill.is_paid) === 1 ||
    Boolean(bill.is_completely_paid) ||
    (roundedAmount > 0 ? roundedPaid >= roundedAmount : roundedPaid > 0);

  // PAID (evaluated before partially_paid to avoid stale DB flags)
  if (isCompletelyPaid) {
    return {
      label: "Paid",
      color: "#3F8F6B",
    };
  }

  // PARTIALLY PAID
  if (
    status === "partially_paid" ||
    bill.is_partially_paid ||
    (roundedPaid > 0 && roundedPaid < roundedAmount)
  ) {
    return {
      label: "Partially Paid",
      color: "#3B82F6",
    };
  }
  if (!bill.due_date) {
    return {
      label: "Due Soon",
      color: "#FFB020",
    };
  }
  const dueDate = new Date(bill.due_date);
  if (isNaN(dueDate.getTime())) {
    return {
      label: "Due Soon",
      color: "#FFB020",
    };
  }
  // DATE-ONLY comparison.
  // Ignore the time portion completely.
  const now = new Date();
  const todayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  const dueDateOnly = new Date(
    dueDate.getFullYear(),
    dueDate.getMonth(),
    dueDate.getDate(),
    0,
    0,
    0,
    0,
  );
  // OVERDUE
  const diffTime = dueDateOnly.getTime() - todayStart.getTime();
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return {
      label: overdueDays === 1 ? "Overdue by 1 Day" : `Overdue by ${overdueDays} Days`,
      color: "#E46A6A",
    };
  }

  // DUE TODAY
  if (diffDays === 0) {
    return {
      label: "Due Today",
      color: "#D89510",
    };
  }
  
  // DUE TOMORROW
  if (diffDays === 1) {
    return {
      label: "Due Tomorrow",
      color: "#D89510",
    };
  }

  // DUE IN X DAYS
  return {
    label: `Due in ${diffDays} Days`,
    color: "#FFB020",
  };
}

export function formatCurrency(amount) {
  return `₹${Number(amount || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function formatDueDate(dateStr) {
  if (!dateStr) return "No due date";
  return new Date(dateStr.slice(0, 10)).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function isSameMonth(dateStr, year, month) {
  if (!dateStr) return false;
  const d = new Date(dateStr.slice(0, 10));
  return d.getFullYear() === year && d.getMonth() === month;
}

export function monthKey(year, month) {
  return `${year}-${String(month + 1).padStart(2, "0")}`;
}

/**
 * Generate every expected due date for a recurring bill.
 * Respects recurrence_end_date. Goes from bill.due_date up to upToDate (inclusive).
 * FIX: end-date check happens BEFORE push so no extra date leaks past recurrence_end_date.
 */
export function generateOccurrenceDates(bill, upToDate) {
  if (!bill.is_recurring || !bill.recurrence_type || !bill.due_date) return [];

  // Default to current month end if not specified
  if (!upToDate) {
    const now = new Date();
    const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    upToDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(lastDayOfMonth).padStart(2, "0")}`;
  }

  const dates = [];
  let cursor = bill.due_date.slice(0, 10);
  const endDate = bill.recurrence_end_date
    ? bill.recurrence_end_date.slice(0, 10)
    : null;
  const maxIter = 500;
  let iter = 0;

  while (cursor <= upToDate && iter < maxIter) {
    iter++;
    // Check end date BEFORE pushing so nothing past it is ever included
    if (endDate && cursor > endDate) break;
    dates.push(cursor);
    const next = addRecurrence(
      cursor,
      bill.recurrence_type
    );
    if (!next || next === cursor) break;
    cursor = next;
  }

  return dates;
}

export function getPreferredBillOccurrence(bill, allBills) {
  if (!bill.is_recurring && !bill._isRecurringSeries) {
    return bill;
  }
  const templateId = Number(bill._templateId || bill.parent_bill_id || bill.id);
  if (!templateId) {
    return bill;
  }
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  const todayString = `${year}-${month}-${day}`;
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth();
  const currentMonthPrefix = `${currentYear}-${String(currentMonth + 1).padStart(2, "0")}`;
  const occurrences = allBills
    .filter((row) => {
      const rowTemplateId = Number(
        row.parent_bill_id || row._templateId || row.id,
      );
      return rowTemplateId === templateId && !row.deleted_at;
    })
    .filter((row) => Boolean(row.due_date))
    .sort((a, b) => (b.due_date || "").localeCompare(a.due_date || ""));

  if (!occurrences.length) {
    return {
      ...bill,
      due_date: null,
      _noDueDate: true,
    };
  }

  const currentMonthBill = occurrences.find((row) =>
    row.due_date.startsWith(currentMonthPrefix),
  );

  // If an occurrence exists for the current month, always return it.
  // This ensures paid or active bills for the current month remain accurately visible.
  if (currentMonthBill) {
    return currentMonthBill;
  }

  const previousPending = occurrences.find((row) => {
    return (
      row.due_date <= todayString &&
      row.status !== "paid" &&
      row.status !== "skipped"
    );
  });

  if (previousPending) {
    const computedStatus = computeBillStatus(previousPending, todayString);
    return {
      ...previousPending,
      status: computedStatus || previousPending.status,
    };
  }

  const upcoming = occurrences
    .filter((row) => row.due_date > todayString)
    .sort((a, b) => a.due_date.localeCompare(b.due_date))[0];

  if (upcoming) {
    return upcoming;
  }

  return {
    ...bill,
    due_date: null,
    _noDueDate: true,
  };
}

function parseCalendarYearMonth(dateStr) {
  if (!dateStr) return null;
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return null;
  }
  return { year, month, ymIdx: year * 12 + (month - 1) };
}

function getCycleSpanMonths(recurrenceType) {
  const upper = String(recurrenceType || "").trim().toUpperCase();
  if (upper === "BI_MONTHLY" || upper === "BIMONTHLY") return 2;
  if (upper === "QUARTERLY" || upper === "QUARTER") return 3;
  if (
    upper === "HALF_YEARLY" ||
    upper === "HALF-YEARLY" ||
    upper === "HALFYEARLY" ||
    upper === "SEMI_ANNUAL" ||
    upper === "SEMI-ANNUAL" ||
    upper === "SEMIANNUAL"
  ) {
    return 6;
  }
  if (upper === "YEARLY" || upper === "YEAR" || upper === "ANNUAL") return 12;
  return 1;
}

/**
 * Determines whether a bill can be marked paid / paid now directly,
 * or should only offer transaction linking.
 *
 * Eligible when unpaid & non-skipped AND its due period is:
 * - Current month, any future month, or future year
 * - Current-year or prior-year yearly bill
 * - Immediately previous cycle / last month (e.g. Nov in Dec, or prior cycle for multi-month bills)
 * - A one-time bill with no due date
 */
export function canBillBeMarkedPaid(bill, options = {}) {
  if (!bill || bill.deleted_at) return false;

  const nowDate = options?.now instanceof Date ? options.now : new Date();
  const status = computeBillStatus(bill);
  if (status === BILL_STATUS.PAID || status === BILL_STATUS.SKIPPED) {
    return false;
  }

  const dueDateStr = bill.due_date || bill.statement_date || bill.occurrence_date || null;
  if (!dueDateStr) return true;

  const dueParts = parseCalendarYearMonth(dueDateStr);
  if (!dueParts) return true;

  const nowY = nowDate.getFullYear();
  const nowM = nowDate.getMonth() + 1;
  const nowYmIdx = nowY * 12 + (nowM - 1);

  if (dueParts.ymIdx >= nowYmIdx) {
    return true;
  }

  const resolvedType =
    options?.recurrenceType ||
    bill._templateRecurrenceType ||
    bill.recurrence_type ||
    "";

  if (resolvedType) {
    const nextDueStr = addRecurrence(String(dueDateStr).slice(0, 10), resolvedType);
    const nextParts = parseCalendarYearMonth(nextDueStr);
    if (nextParts && nextParts.ymIdx > nowYmIdx) {
      return true;
    }
  }

  const spanMonths = getCycleSpanMonths(resolvedType);

  if (spanMonths === 12) {
    return dueParts.year >= nowY - 1;
  }

  if (spanMonths === 1) {
    return dueParts.ymIdx >= nowYmIdx - 1;
  }

  const anchorStr =
    options?.anchorDate ||
    bill._templateAnchorDate ||
    bill.recurrence_effective_date ||
    dueDateStr;
  const anchorParts = parseCalendarYearMonth(anchorStr) || dueParts;
  const offset =
    (((nowYmIdx - anchorParts.ymIdx) % spanMonths) + spanMonths) % spanMonths;
  const currentCycleStartYmIdx = nowYmIdx - offset;
  const previousCycleStartYmIdx = currentCycleStartYmIdx - spanMonths;
  const minAllowedYmIdx = Math.min(nowYmIdx - 1, previousCycleStartYmIdx);

  return dueParts.ymIdx >= minAllowedYmIdx;
}
