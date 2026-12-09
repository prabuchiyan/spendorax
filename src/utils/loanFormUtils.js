/**
 * Pure helpers, presets, validation, and payload builders for LoanFormScreen.
 * Kept framework-agnostic (CommonJS) so Node unit tests and Expo/Metro share one source of truth.
 */

const LOAN_TYPES = [
  { key: 'Home', label: 'Home Loan', icon: 'home-outline', color: '#3B82F6' },
  { key: 'Vehicle', label: 'Vehicle Loan', icon: 'car-outline', color: '#F59E0B' },
  { key: 'Two Wheeler', label: 'Two Wheeler', icon: 'motorbike', color: '#F97316' },
  { key: 'Personal', label: 'Personal Loan', icon: 'account-cash-outline', color: '#8B5CF6' },
  { key: 'Education', label: 'Education Loan', icon: 'school-outline', color: '#10B981' },
  { key: 'Business', label: 'Business Loan', icon: 'briefcase-outline', color: '#6366F1' },
  { key: 'Gold', label: 'Gold Loan', icon: 'gold', color: '#EAB308' },
  { key: 'Property', label: 'Loan Against Property', icon: 'office-building-outline', color: '#06B6D4' },
  { key: 'Mortgage', label: 'Mortgage', icon: 'home-city-outline', color: '#14B8A6' },
  { key: 'Credit Card', label: 'Credit Card', icon: 'credit-card-outline', color: '#EF4444' },
  { key: 'Overdraft', label: 'Overdraft', icon: 'bank-transfer-out', color: '#F43F5E' },
  { key: 'Line of Credit', label: 'Line of Credit', icon: 'cash-multiple', color: '#84CC16' },
  { key: 'Consumer', label: 'Consumer Durable', icon: 'washing-machine', color: '#D946EF' },
  { key: 'Medical', label: 'Medical Loan', icon: 'medical-bag', color: '#EC4899' },
  { key: 'Agriculture', label: 'Agriculture Loan', icon: 'sprout-outline', color: '#22C55E' },
  { key: 'Friend', label: 'Friend', icon: 'account-heart-outline', color: '#0EA5E9' },
  { key: 'Family', label: 'Family', icon: 'account-group-outline', color: '#3B82F6' },
  { key: 'Employee', label: 'Employee', icon: 'account-tie-outline', color: '#64748B' },
  { key: 'Employer', label: 'Employer', icon: 'briefcase-account-outline', color: '#334155' },
  { key: 'Customer', label: 'Customer', icon: 'account-outline', color: '#A855F7' },
  { key: 'Vendor', label: 'Vendor', icon: 'store-outline', color: '#F59E0B' },
  { key: 'Supplier', label: 'Supplier', icon: 'truck-outline', color: '#F97316' },
  { key: 'Partner', label: 'Business Partner', icon: 'handshake-outline', color: '#6366F1' },
  { key: 'Bank', label: 'Bank Loan', icon: 'bank-outline', color: '#0284C7' },
  { key: 'Finance', label: 'Finance Company', icon: 'finance', color: '#0D9488' },
  { key: 'NBFC', label: 'NBFC', icon: 'domain', color: '#4F46E5' },
  { key: 'Other', label: 'Other', icon: 'dots-horizontal-circle-outline', color: '#94A3B8' },
];

const BORROWED_PRIORITY_KEYS = [
  'Bank',
  'Friend',
  'Family',
  'Gold',
  'Personal',
  'Two Wheeler',
  'Vehicle',
  'Home',
  'Business',
  'Other',
];

const LENT_PRIORITY_KEYS = [
  'Friend',
  'Family',
  'Employee',
  'Customer',
  'Partner',
  'Vendor',
  'Business',
  'Other',
];

const DIRECTION_META = {
  BORROWED: {
    key: 'BORROWED',
    shortLabel: 'Loan',
    cardTitle: 'Took Money',
    cardBadge: 'Loan',
    cardHint: 'Money came to me · I will pay back',
    headerAddTitle: 'Add Money Taken (Loan)',
    headerEditTitle: 'Edit Loan',
    color: '#2563EB',
    icon: 'bank-transfer-in',
    personQuestion: 'Who gave you the money?',
    personPlaceholder: 'e.g. Ravi, SBI Bank, Gold Shop',
    titleQuestion: 'Short name for this loan',
    titlePlaceholder: 'e.g. Bike Loan or Money from Ravi',
    amountQuestion: 'How much money did you take?',
    sourceQuestion: 'Where did this money come into?',
    dateQuestion: 'When did you take this money?',
    emiQuestion: 'Paying back in monthly parts? (EMI)',
    emiHint: 'Turn on only if you pay fixed monthly amounts',
    emiAmountLabel: 'Monthly payment amount',
    outstandingLabel: 'Amount still left to pay back',
    categoryLabel: 'Category',
    categoryType: 'income',
  },
  LENT: {
    key: 'LENT',
    shortLabel: 'Lent',
    cardTitle: 'Gave Money',
    cardBadge: 'Lent',
    cardHint: 'Money went from me · They will pay back',
    headerAddTitle: 'Record Money Given (Lent)',
    headerEditTitle: 'Edit Money Lent',
    color: '#7C3AED',
    icon: 'hand-coin-outline',
    personQuestion: 'Who did you give the money to?',
    personPlaceholder: 'e.g. Kumar, Friend, Staff',
    titleQuestion: 'Short name for this entry',
    titlePlaceholder: 'e.g. Money to Kumar',
    amountQuestion: 'How much money did you give?',
    sourceQuestion: 'Paid from which account / cash?',
    dateQuestion: 'When did you give this money?',
    emiQuestion: 'Getting paid back in monthly parts?',
    emiHint: 'Turn on only if they return a fixed amount monthly',
    emiAmountLabel: 'Monthly return amount',
    outstandingLabel: 'Amount still left to collect',
    categoryLabel: 'Category',
    categoryType: 'expense',
  },
};

function normalizeDirection(value) {
  return String(value || 'BORROWED').trim().toUpperCase() === 'LENT' ? 'LENT' : 'BORROWED';
}

function findLoanTypeMeta(typeKey) {
  const key = String(typeKey || '').trim();
  if (!key) return LOAN_TYPES.find((t) => t.key === 'Other');
  const exact = LOAN_TYPES.find((t) => t.key.toLowerCase() === key.toLowerCase());
  if (exact) return exact;
  return {
    key,
    label: key,
    icon: 'tag-outline',
    color: '#64748B',
  };
}

function getQuickLoanTypes(direction, selectedTypeKey = null) {
  const dir = normalizeDirection(direction);
  const priority = dir === 'LENT'
    ? ['Friend', 'Family', 'Employee', 'Customer', 'Partner', 'Other']
    : ['Bank', 'Gold', 'Friend', 'Family', 'Vehicle', 'Other'];

  const keys = [...priority];
  if (selectedTypeKey && !keys.some((k) => k.toLowerCase() === String(selectedTypeKey).toLowerCase())) {
    // Replace slot before "Other" so the grid always stays 6 symmetric tiles (2x3 / 3x2) while keeping legacy types visible.
    const replaceIdx = Math.max(0, keys.length - 2);
    keys[replaceIdx] = selectedTypeKey;
  }

  return keys.map(findLoanTypeMeta);
}

function sortLoanTypesForDirection(direction) {
  const dir = normalizeDirection(direction);
  const priority = dir === 'LENT' ? LENT_PRIORITY_KEYS : BORROWED_PRIORITY_KEYS;
  const rankMap = new Map(priority.map((k, idx) => [k, idx]));

  return [...LOAN_TYPES].sort((a, b) => {
    const ra = rankMap.has(a.key) ? rankMap.get(a.key) : 999;
    const rb = rankMap.has(b.key) ? rankMap.get(b.key) : 999;
    if (ra !== rb) return ra - rb;
    return LOAN_TYPES.indexOf(a) - LOAN_TYPES.indexOf(b);
  });
}

function pickDefaultCategoryId(direction, categories = []) {
  const dir = normalizeDirection(direction);
  const expectedType = dir === 'LENT' ? 'expense' : 'income';
  const matching = (Array.isArray(categories) ? categories : []).filter(
    (c) => String(c?.type || '').trim().toLowerCase() === expectedType
  );
  if (matching.length === 0) return null;

  const preferredKeywords = dir === 'LENT'
    ? ['money given', 'lend', 'lent', 'loan']
    : ['money received', 'loan', 'borrowed', 'borrow'];

  for (const kw of preferredKeywords) {
    const found = matching.find((c) => String(c?.name || '').toLowerCase().includes(kw));
    if (found) return found.id;
  }

  return matching[0].id;
}

function buildSuggestedLoanTitle({ direction, lender, loanType }) {
  const dir = normalizeDirection(direction);
  const cleanPerson = String(lender || '').trim();
  const typeMeta = findLoanTypeMeta(loanType);
  const cleanType = typeMeta?.key && typeMeta.key !== 'Other' ? typeMeta.label : '';

  if (cleanPerson) {
    if (dir === 'LENT') {
      return `Money to ${cleanPerson}`;
    }
    if (
      cleanType &&
      !['Friend', 'Family', 'Employee', 'Employer', 'Bank', 'Other'].includes(typeMeta.key)
    ) {
      return `${cleanType} - ${cleanPerson}`;
    }
    return `Loan from ${cleanPerson}`;
  }

  if (cleanType) {
    return dir === 'LENT' ? `${cleanType} Lent` : cleanType;
  }

  return dir === 'LENT' ? 'Money Lent' : '';
}

function parseLoanAmountInput(value) {
  const cleaned = String(value ?? '').replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  if (parts.length <= 1) return cleaned;
  return `${parts[0]}.${parts.slice(1).join('').slice(0, 2)}`;
}

function applyQuickAmountAdd(currentValue, delta) {
  const base = Number.parseFloat(parseLoanAmountInput(currentValue)) || 0;
  const next = Math.max(0, base + Number(delta || 0));
  if (Number.isInteger(next)) return String(next);
  return String(+next.toFixed(2));
}

function formatRupeesPlain(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || num <= 0) return '₹0';
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function buildPlainLanguageSummary({
  direction,
  amount,
  personName,
  title,
  sourceName,
  dateLabel,
  hasEmi,
  emiAmount,
  emiDay,
  isEditMode,
  outstandingAmount,
}) {
  const dir = normalizeDirection(direction);
  const amtNum = Number.parseFloat(parseLoanAmountInput(amount));
  const formattedAmt = amtNum > 0 ? formatRupeesPlain(amtNum) : null;
  const who = String(personName || '').trim() || String(title || '').trim();
  const account = String(sourceName || '').trim();

  if (!formattedAmt && !who) {
    return dir === 'LENT'
      ? 'Enter who took the money and how much to save this entry.'
      : 'Enter who gave you the money and how much to save this loan.';
  }

  const parts = [];
  if (dir === 'LENT') {
    parts.push(formattedAmt ? `You gave ${formattedAmt}` : 'Money you gave');
    if (who) parts.push(`to ${who}`);
    if (!isEditMode && account) parts.push(`from ${account}`);
  } else {
    parts.push(formattedAmt ? `You took ${formattedAmt}` : 'Loan taken');
    if (who) parts.push(`from ${who}`);
    if (!isEditMode && account) parts.push(`into ${account}`);
  }

  if (dateLabel) {
    parts.push(`(${dateLabel})`);
  }

  let line = parts.join(' ');
  const emiNum = Number.parseFloat(parseLoanAmountInput(emiAmount));
  if (hasEmi && emiNum > 0) {
    const dayStr = emiDay ? ` on day ${emiDay}` : '';
    line += dir === 'LENT'
      ? ` · Getting ${formatRupeesPlain(emiNum)}/month${dayStr}`
      : ` · Paying ${formatRupeesPlain(emiNum)}/month${dayStr}`;
  } else if (isEditMode && outstandingAmount !== undefined && String(outstandingAmount).trim() !== '') {
    const leftNum = Number.parseFloat(parseLoanAmountInput(outstandingAmount));
    if (!Number.isNaN(leftNum) && leftNum >= 0) {
      line += ` · Left: ${formatRupeesPlain(leftNum)}`;
    }
  }

  return line;
}

function validateLoanForm(loanData, { editId = null, sourceId = null, categoryId = null, resolvedTitle = '' } = {}) {
  const next = {};
  const finalTitle = String(loanData?.loan_name || '').trim() || String(resolvedTitle || '').trim();

  if (!finalTitle) {
    next.loan_name = 'Please write who this is with or a short name';
  }

  const principal = Number.parseFloat(loanData?.principal_amount);
  if (!loanData?.principal_amount || Number.isNaN(principal) || principal <= 0) {
    next.principal_amount = 'Please enter a valid amount greater than 0';
  }

  const rateRaw = loanData?.interest_rate;
  const interestRate = rateRaw === '' || rateRaw == null ? 0 : Number.parseFloat(rateRaw);
  if (Number.isNaN(interestRate) || interestRate < 0) {
    next.interest_rate = 'Interest rate must be 0 or higher';
  }

  if (loanData?.emi_amount && (Number.isNaN(Number.parseFloat(loanData.emi_amount)) || Number.parseFloat(loanData.emi_amount) < 0)) {
    next.emi_amount = 'Please enter a valid monthly amount';
  }

  if (editId && loanData?.outstanding_amount !== undefined && String(loanData.outstanding_amount).trim() !== '') {
    const out = Number.parseFloat(loanData.outstanding_amount);
    if (Number.isNaN(out) || out < 0) {
      next.outstanding_amount = 'Remaining amount must be 0 or higher';
    }
  }

  if (!editId && !sourceId) {
    next.sourceId = 'Please pick an account (e.g. Cash or Bank)';
  }

  if (!editId && !categoryId) {
    next.categoryId = 'Please pick a category';
  }

  return {
    valid: Object.keys(next).length === 0,
    errors: next,
  };
}

function buildLoanSubmitPayload(
  loanData,
  {
    editId = null,
    hasEmi = false,
    sourceId = null,
    categoryId = null,
    normalizedStartDate,
    resolvedTitle = '',
    outstandingEdited = false,
  } = {}
) {
  const allowed = [
    'loan_name',
    'loan_type',
    'lender',
    'loan_direction',
    'principal_amount',
    'original_principal_amount',
    'interest_rate',
    'loan_start_date',
    'loan_end_date',
    'tenure_months',
    'emi_amount',
    'emi_day',
    'outstanding_amount',
    'notes',
    'status',
  ];

  const finalTitle = String(loanData?.loan_name || '').trim() || String(resolvedTitle || '').trim();
  const nextStatus =
    editId &&
    loanData?.status === 'Closed' &&
    Number(loanData?.principal_amount) > Number(loanData?.principal_paid || 0)
      ? 'Active'
      : loanData?.status;

  const working = {
    ...loanData,
    loan_name: finalTitle,
    loan_direction: normalizeDirection(loanData?.loan_direction),
    original_principal_amount: loanData?.principal_amount,
    status: nextStatus,
  };

  const payload = {};
  for (const key of allowed) {
    const value = working[key];
    if (value !== undefined && value !== null && String(value) !== '') {
      payload[key] = value;
    }
  }

  if (payload.principal_amount !== undefined) {
    payload.principal_amount = Number(payload.principal_amount);
  }
  if (payload.original_principal_amount !== undefined) {
    payload.original_principal_amount = Number(payload.original_principal_amount);
  }
  if (payload.interest_rate !== undefined) {
    payload.interest_rate = Number(payload.interest_rate || 0);
  }
  if (payload.tenure_months !== undefined) {
    payload.tenure_months = Number(payload.tenure_months || 0);
  }
  if (payload.emi_amount !== undefined) {
    payload.emi_amount = Number(payload.emi_amount || 0);
  }
  if (payload.emi_day !== undefined) {
    payload.emi_day = Number(payload.emi_day || 0);
  }
  if (payload.outstanding_amount !== undefined) {
    payload.outstanding_amount = Number(payload.outstanding_amount);
  }

  if (!hasEmi) {
    delete payload.interest_rate;
    delete payload.tenure_months;
    delete payload.emi_amount;
    delete payload.emi_day;

    if (editId) {
      payload.interest_rate = 0;
      payload.tenure_months = 0;
      payload.emi_amount = 0;
      payload.emi_day = 0;
    }
  }

  payload.loan_start_date = normalizedStartDate;

  if (!editId && sourceId) {
    payload.source_id = sourceId;
  }
  if (!editId && categoryId) {
    payload.category_id = categoryId;
  }

  if (editId) {
    const principalPaid = Number(loanData?.principal_paid || 0);
    if (payload.principal_amount !== undefined && principalPaid === 0 && !outstandingEdited) {
      payload.outstanding_amount = payload.principal_amount;
    }
  } else if (payload.outstanding_amount === undefined && payload.principal_amount !== undefined) {
    payload.outstanding_amount = payload.principal_amount;
  }

  return payload;
}

function computeGridTileWidth(availableWidth, columns = 3, gap = 8) {
  const safeWidth = Math.max(120, Math.floor(Number(availableWidth) || 280));
  const cols = Math.max(1, Math.floor(Number(columns) || 1));
  const safeGap = Math.max(0, Number(gap) || 0);
  return Math.max(1, Math.floor((safeWidth - safeGap * (cols - 1)) / cols));
}

function getLoanFormLayout(windowWidth = 375, bottomInset = 0) {
  const width = Number(windowWidth) || 375;
  const isCompact = width < 360;
  const isLarge = width >= 410;
  const isWide = width >= 640;

  return {
    isCompact,
    isLarge,
    isWide,
    hPad: isCompact ? 10 : isLarge ? 16 : 12,
    cardPad: isCompact ? 12 : isLarge ? 16 : 14,
    cardRadius: isCompact ? 16 : 18,
    amountFontSize: isCompact ? 24 : isLarge ? 30 : 27,
    safeBottom: Math.max(Number(bottomInset) || 0, 14),
  };
}

module.exports = {
  LOAN_TYPES,
  DIRECTION_META,
  normalizeDirection,
  findLoanTypeMeta,
  getQuickLoanTypes,
  sortLoanTypesForDirection,
  pickDefaultCategoryId,
  buildSuggestedLoanTitle,
  parseLoanAmountInput,
  applyQuickAmountAdd,
  formatRupeesPlain,
  buildPlainLanguageSummary,
  validateLoanForm,
  buildLoanSubmitPayload,
  computeGridTileWidth,
  getLoanFormLayout,
};
