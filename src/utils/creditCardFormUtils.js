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
