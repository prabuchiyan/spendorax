export const ACCOUNT_TYPE_OPTIONS = [
  { key: 'bank', label: 'Bank', defaultIcon: 'bank', defaultColor: '#4B7CF3' },
  { key: 'cash', label: 'Cash', defaultIcon: 'cash', defaultColor: '#059669' },
  { key: 'wallet', label: 'UPI / Wallet', defaultIcon: 'wallet-outline', defaultColor: '#8B5CF6' },
  { key: 'savings', label: 'Savings', defaultIcon: 'piggy-bank-outline', defaultColor: '#0EA5A4' },
];

/**
 * Strips currency symbols, commas, and duplicate decimals from a numeric text input.
 */
export function sanitizeBalanceInput(value) {
  const cleaned = String(value ?? '')
    .replace(/,/g, '')
    .replace(/[^0-9.]/g, '');
  if (!cleaned) return '';
  const parts = cleaned.split('.');
  return parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
}

/**
 * Parses an unsigned decimal string with an explicit sign flag, never returning -0.
 */
export function parseSignedBalance(amountInput, isNegative = false) {
  const sanitized = sanitizeBalanceInput(amountInput);
  if (!sanitized) return 0;
  const parsed = parseFloat(sanitized);
  if (!Number.isFinite(parsed) || parsed === 0) return 0;
  const magnitude = Math.abs(parsed);
  return isNegative ? -magnitude : magnitude;
}

/**
 * Computes initial, transaction net delta, and projected live account balance for Add/Edit previews.
 */
export function computeAccountPreviewState({
  initialBalanceInput,
  isNegative = false,
  editData = null,
  txDelta = null,
} = {}) {
  const signedInitial = parseSignedBalance(initialBalanceInput, isNegative);

  let resolvedTxDelta = 0;
  if (txDelta !== null && txDelta !== undefined && Number.isFinite(Number(txDelta))) {
    resolvedTxDelta = Number(txDelta);
  } else if (
    editData &&
    editData.balance !== undefined &&
    editData.balance !== null &&
    Number.isFinite(Number(editData.balance))
  ) {
    const prevInitial = Number(editData.initial_balance || 0);
    resolvedTxDelta = Number(editData.balance) - (Number.isFinite(prevInitial) ? prevInitial : 0);
  }

  const projectedBalance = signedInitial + resolvedTxDelta;
  return {
    signedInitial,
    txDelta: resolvedTxDelta,
    projectedBalance,
    isOverdrawn: projectedBalance < 0,
  };
}

/**
 * Checks whether another active account already uses the normalized name.
 */
export function hasDuplicateAccountName({
  name,
  existingSources = [],
  editingId = null,
} = {}) {
  const normalized = String(name || '').trim().toLowerCase();
  if (!normalized) return false;

  const safeEditingId =
    editingId !== null && editingId !== undefined ? String(editingId) : null;

  return (Array.isArray(existingSources) ? existingSources : []).some((src) => {
    const srcName = String(src?.name || '').trim().toLowerCase();
    if (srcName !== normalized) return false;
    if (safeEditingId !== null && String(src?.id) === safeEditingId) {
      return false;
    }
    return true;
  });
}

/**
 * Normalizes known account type keys while preserving unknown custom types.
 */
export function normalizeAccountType(type) {
  if (type === null || type === undefined || String(type).trim() === '') {
    return null;
  }
  const clean = String(type).trim().toLowerCase();
  if (clean === 'upi') return 'wallet';
  return clean;
}
