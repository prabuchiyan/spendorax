export const CARD_NETWORK_OPTIONS = ['Visa', 'Mastercard', 'RuPay', 'Amex'];

/**
 * Keeps up to 4 numeric digits for card last4 preview/storage.
 */
export function sanitizeLast4(value) {
  return String(value ?? '')
    .replace(/[^0-9]/g, '')
    .slice(0, 4);
}

/**
 * Strips currency symbols, commas, and extra decimals from numeric inputs.
 */
export function sanitizeDecimalInput(value) {
  const cleaned = String(value ?? '')
    .replace(/,/g, '')
    .replace(/[^0-9.]/g, '');
  if (!cleaned) return '';
  const parts = cleaned.split('.');
  return parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
}

/**
 * Sanitizes a calendar billing statement day input (1..31), disallowing leading zeros.
 */
export function sanitizeCycleDay(value) {
  const digits = String(value ?? '')
    .replace(/[^0-9]/g, '')
    .replace(/^0+/, '');
  if (!digits) return '';
  const parsed = parseInt(digits, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return '';
  return String(Math.min(31, parsed));
}

/**
 * Parses statement day into a clamped 1..31 integer, or null if blank.
 */
export function parseStatementDay(value) {
  const clean = sanitizeCycleDay(value);
  if (!clean) return null;
  const num = Number(clean);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.min(31, Math.max(1, Math.round(num)));
}

/**
 * Sanitizes billing grace-period days input (up to 90 days).
 */
export function sanitizeDueDays(value) {
  const digits = String(value ?? '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  const parsed = parseInt(digits, 10);
  if (!Number.isFinite(parsed)) return '';
  return String(Math.min(90, parsed));
}

/**
 * Parses due-after-days numeric field into an integer or null when blank.
 */
export function parseDueDays(value) {
  const clean = sanitizeDueDays(value);
  if (!clean) return null;
  const num = Number(clean);
  return Number.isFinite(num) ? num : null;
}

/**
 * Formats masked card number preview cleanly with trailing digits or XXXX placeholder.
 */
export function formatCardNumberPreview(last4) {
  const clean = sanitizeLast4(last4);
  const suffix = clean.length > 0 ? clean.padEnd(4, 'X') : 'XXXX';
  return `•••• •••• •••• ${suffix}`;
}

/**
 * Parses a decimal input into a signed finite number, preserving negative values without -0.
 */
export function parseSignedAmount(value, isNegative = false) {
  const raw = String(value ?? '').trim();
  const hasLeadingMinus = raw.startsWith('-');
  const cleaned = sanitizeDecimalInput(raw);
  if (!cleaned) return 0;
  const num = parseFloat(cleaned);
  if (!Number.isFinite(num) || num === 0) return 0;
  return isNegative || hasLeadingMinus ? -Math.abs(num) : Math.abs(num);
}

/**
 * Parses a YYYY-MM-DD string (or Date/ISO timestamp) into a local calendar Date without UTC day shift.
 */
export function parseLocalDateOnly(dateInput) {
  if (!dateInput) return null;
  if (dateInput instanceof Date) {
    if (Number.isNaN(dateInput.getTime())) return null;
    return new Date(dateInput.getFullYear(), dateInput.getMonth(), dateInput.getDate());
  }
  const str = String(dateInput).trim();
  if (!str) return null;
  const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const year = parseInt(dateOnlyMatch[1], 10);
    const month = parseInt(dateOnlyMatch[2], 10);
    const day = parseInt(dateOnlyMatch[3], 10);
    const d = new Date(year, month - 1, day);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
      return null;
    }
    return d;
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

/**
 * Converts a Date or date string into local YYYY-MM-DD format.
 */
export function toLocalDateKey(dateInput) {
  const d = parseLocalDateOnly(dateInput);
  if (!d) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Formats a statement or due date for display (e.g. "13 Dec 2026") without UTC day shifts.
 */
export function formatStatementDateLabel(dateInput) {
  const d = parseLocalDateOnly(dateInput);
  if (!d) return '';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Shifts a local date input by deltaDays without UTC timezone rollover.
 */
export function addDaysToLocalDateKey(dateInput, deltaDays) {
  const d = parseLocalDateOnly(dateInput);
  if (!d || !Number.isFinite(Number(deltaDays))) return '';
  return toLocalDateKey(
    new Date(d.getFullYear(), d.getMonth(), d.getDate() + Math.trunc(Number(deltaDays)))
  );
}

/**
 * Auto-derives billing cycle end date as the day before the statement generation date.
 */
export function deriveEndDateFromStatementDate(statementDate) {
  return addDaysToLocalDateKey(statementDate, -1);
}

/**
 * Computes the next cycle's start date as the day immediately after the current cycle end date.
 */
export function getNextCycleStartDate(statementEnd) {
  return addDaysToLocalDateKey(statementEnd, 1);
}

function roundCurrency2(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || num === 0) return 0;
  const rounded = Math.round((num + Math.sign(num) * Number.EPSILON) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Computes live statement calculation breakdown matching updateCreditCardStatement persistence.
 */
export function computeStatementClosingPreview({
  openingBalance = 0,
  isOpeningNegative = false,
  purchases = 0,
  fees = 0,
  interest = 0,
  refunds = 0,
  minimumDuePercent = 0,
} = {}) {
  const opening = parseSignedAmount(openingBalance, isOpeningNegative);
  const safePurchases = Number.isFinite(Number(purchases)) ? Number(purchases) : 0;
  const safeFees = Math.max(0, parseSignedAmount(fees, false));
  const safeInterest = Math.max(0, parseSignedAmount(interest, false));
  const safeRefunds = Math.max(0, parseSignedAmount(refunds, false));
  const feesAndInterest = roundCurrency2(safeFees + safeInterest);
  const closingBalance = roundCurrency2(
    Math.max(0, opening + safePurchases + safeFees + safeInterest - safeRefunds)
  );
  const minPct = Number(minimumDuePercent || 0);
  const minimumDue =
    closingBalance > 0 && Number.isFinite(minPct) && minPct > 0
      ? roundCurrency2(closingBalance * (minPct / 100))
      : 0;

  return {
    opening,
    purchases: safePurchases,
    fees: safeFees,
    interest: safeInterest,
    feesAndInterest,
    refunds: safeRefunds,
    closingBalance,
    minimumDue,
  };
}
