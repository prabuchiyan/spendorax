const { findLoanTypeMeta } = require('./loanFormUtils');

const ACTION_FORM_META = {
  payment: {
    key: 'payment',
    title: 'Record EMI Payment',
    subtitle: 'Pay regular monthly EMI & update balance',
    accent: '#2563EB',
    icon: 'cash-fast',
    loanLabel: 'Selected Loan',
    sourceLabel: 'Pay From Account',
    categoryLabel: 'Category',
    amountLabel: 'Payment Amount',
    submitLabel: 'Save Payment',
    savingLabel: 'Saving Payment...',
    submitIcon: 'check-circle-outline',
    actionVerb: 'payment',
  },
  prepayment: {
    key: 'prepayment',
    title: 'Record Prepayment',
    subtitle: 'Pay extra principal & finish loan faster',
    accent: '#EA580C',
    icon: 'lightning-bolt-outline',
    loanLabel: 'Selected Loan',
    sourceLabel: 'Pay From Account',
    categoryLabel: 'Category',
    amountLabel: 'Prepayment Amount',
    submitLabel: 'Save Prepayment',
    savingLabel: 'Saving Prepayment...',
    submitIcon: 'lightning-bolt',
    actionVerb: 'prepayment',
  },
  receive: {
    key: 'receive',
    title: 'Receive Loan Payment',
    subtitle: 'Record money returned by the borrower',
    accent: '#059669',
    icon: 'cash-plus',
    loanLabel: 'Selected Record',
    sourceLabel: 'Deposit To Account',
    categoryLabel: 'Category',
    amountLabel: 'Received Amount',
    submitLabel: 'Save Received Payment',
    savingLabel: 'Saving Received Payment...',
    submitIcon: 'cash-check',
    actionVerb: 'payment',
  },
  foreclose: {
    key: 'foreclose',
    title: 'Foreclose Loan',
    subtitle: 'Close this loan permanently in one final payout',
    accent: '#DC2626',
    icon: 'bank-remove',
    loanLabel: 'Loan to Close',
    sourceLabel: 'Pay From Account',
    categoryLabel: 'Category',
    amountLabel: 'Final Payment',
    submitLabel: 'Confirm Foreclosure',
    savingLabel: 'Closing Loan...',
    submitIcon: 'flag-checkered',
    actionVerb: 'foreclosure payment',
  },
  lendMore: {
    key: 'lendMore',
    title: 'Lend More',
    subtitle: 'Give additional money to this borrower',
    accent: '#7C3AED',
    icon: 'hand-coin-outline',
    loanLabel: 'Lending To',
    sourceLabel: 'Pay From Account',
    categoryLabel: 'Category',
    amountLabel: 'Amount to Lend',
    submitLabel: 'Give Money',
    savingLabel: 'Recording...',
    submitIcon: 'hand-coin-outline',
    actionVerb: 'lending',
  },
  topUp: {
    key: 'topUp',
    title: 'Top Up Loan',
    subtitle: 'Add extra borrowed amount to this loan',
    accent: '#2563EB',
    icon: 'cash-plus',
    loanLabel: 'Selected Loan',
    sourceLabel: 'Receive Into Account',
    categoryLabel: 'Category',
    amountLabel: 'Top Up Amount',
    submitLabel: 'Confirm Top Up',
    savingLabel: 'Recording Top Up...',
    submitIcon: 'cash-plus',
    actionVerb: 'top up',
  },
};

function getActionFormMeta(actionType = 'payment') {
  return ACTION_FORM_META[actionType] || ACTION_FORM_META.payment;
}

function sanitizeDecimalInput(text) {
  let value = String(text ?? '').replace(/[^0-9.]/g, '');
  const firstDot = value.indexOf('.');
  if (firstDot !== -1) {
    value =
      value.substring(0, firstDot + 1) +
      value.substring(firstDot + 1).replace(/\./g, '');
  }
  return value;
}

function safeActionDate(value) {
  if (!value) return new Date();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function formatActionDateTime(value) {
  const d = safeActionDate(value);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatInrPlain(num) {
  const safe = Number(num || 0);
  if (!Number.isFinite(safe)) return '₹0';
  return `₹${safe.toLocaleString('en-IN', {
    minimumFractionDigits: safe % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

function buildLoanPickerItems(loans = [], fallbackColor = '#2563EB') {
  if (!Array.isArray(loans)) return [];
  return loans.map((loan) => {
    const typeMeta = findLoanTypeMeta(loan?.loan_type);
    const outstanding = formatInrPlain(Number(loan?.outstanding_amount || 0));
    return {
      id: loan.id,
      name: `${loan.loan_name || 'Loan'}\n${outstanding}`,
      icon: typeMeta?.icon || 'bank-outline',
      color:
        typeMeta && typeMeta.key !== 'Other' && typeMeta.color
          ? typeMeta.color
          : fallbackColor,
    };
  });
}

function computeActionPreview({
  actionType = 'payment',
  currentOutstanding = null,
  amount = '',
  charges = '',
}) {
  const amtNum = Number(String(amount || '').trim() || 0);
  const chargesNum = Number(String(charges || '').trim() || 0);
  const hasCurrent =
    currentOutstanding !== null &&
    currentOutstanding !== undefined &&
    !Number.isNaN(Number(currentOutstanding));
  const current = hasCurrent ? Math.max(0, Number(currentOutstanding)) : null;

  if (actionType === 'foreclose') {
    const validFinal = Number.isFinite(amtNum) && amtNum > 0 ? amtNum : 0;
    const validCharges = Number.isFinite(chargesNum) && chargesNum > 0 ? chargesNum : 0;
    const totalPayout = validFinal + validCharges;
    if (totalPayout <= 0) {
      return { afterBalance: current, totalPayout: 0, label: '' };
    }
    return {
      afterBalance: 0,
      totalPayout,
      label: `Total payout: ${formatInrPlain(totalPayout)} · Closes loan`,
      isClosing: true,
    };
  }

  if (!Number.isFinite(amtNum) || amtNum <= 0 || current === null) {
    return { afterBalance: current, totalPayout: 0, label: '', isClosing: false };
  }

  if (actionType === 'lendMore' || actionType === 'topUp') {
    const afterBalance = current + amtNum;
    return {
      afterBalance,
      totalPayout: amtNum,
      label: `New balance: ${formatInrPlain(afterBalance)}`,
      isClosing: false,
    };
  }

  const afterBalance = Math.max(0, current - amtNum);
  const isClosing = afterBalance <= 0;
  return {
    afterBalance,
    totalPayout: amtNum,
    isClosing,
    label: isClosing
      ? 'New balance: ₹0 (Auto Closed!)'
      : `New balance: ${formatInrPlain(afterBalance)}`,
  };
}

function validateLoanActionForm({
  loanId,
  requireLoan = false,
  amount,
  sourceId,
  categoryId,
  transactionDate,
  actionVerb = 'payment',
}) {
  const errors = {};

  if ((requireLoan || loanId === undefined) && !loanId) {
    errors.loan = 'Please select a loan before continuing.';
  } else if (!loanId) {
    errors.loan = 'Please select a loan before continuing.';
  }

  const trimmedAmount = String(amount ?? '').trim();
  const numericAmount = Number(trimmedAmount);
  if (!trimmedAmount) {
    errors.amount = `Please enter the ${actionVerb} amount.`;
  } else if (Number.isNaN(numericAmount)) {
    errors.amount = 'Please enter a valid amount.';
  } else if (numericAmount <= 0) {
    errors.amount = `Amount must be greater than ₹0.`;
  }

  if (!sourceId) {
    errors.source = `Please choose an account for this ${actionVerb}.`;
  }

  if (!categoryId) {
    errors.category = `Please choose a category for this ${actionVerb}.`;
  }

  if (!transactionDate) {
    errors.date = `Please select when this ${actionVerb} was made.`;
  } else {
    const parsedDate = new Date(transactionDate);
    if (Number.isNaN(parsedDate.getTime())) {
      errors.date = `Please select when this ${actionVerb} was made.`;
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

function buildActionOverviewStats(loan) {
  if (!loan) return null;
  const isLent = String(loan.loan_direction || 'BORROWED').trim().toUpperCase() === 'LENT';
  const principal = Math.max(0, Number(loan.principal_amount || 0));
  const outstanding = Math.max(0, Number(loan.outstanding_amount || 0));
  const paid = Math.max(principal - outstanding, Number(loan.principal_paid || 0), 0);
  const interestPaid = Math.max(0, Number(loan.interest_paid || 0));
  const emiAmount = Math.max(0, Number(loan.emi_amount || 0));
  const emiDay = Number(loan.emi_day || 0);
  const rate = Number(loan.interest_rate || 0);
  const totalBase = Math.max(principal, paid + outstanding, 1);
  const paidPct = Math.min(100, Math.max(0, Math.round((paid / totalBase) * 100)));
  const typeMeta = findLoanTypeMeta(loan.loan_type);

  return {
    isLent,
    principal,
    paid,
    outstanding,
    interestPaid,
    emiAmount,
    emiDay,
    rate,
    paidPct,
    typeLabel: typeMeta?.label || loan.loan_type || (isLent ? 'Money Lent' : 'Loan'),
  };
}

function buildActionInfoHighlights({
  actionType = 'payment',
  selectedLoan = null,
  reduceEMI = false,
} = {}) {
  const emi = Math.max(0, Number(selectedLoan?.emi_amount || 0));
  const emiDay = Number(selectedLoan?.emi_day || 0);

  switch (actionType) {
    case 'prepayment':
      return [
        {
          icon: 'lightning-bolt-outline',
          accent: '#EA580C',
          text: 'Extra payment cuts your principal directly and lowers total interest.',
        },
        reduceEMI
          ? {
              icon: 'chart-line',
              accent: '#2563EB',
              text: 'Current option: Lower monthly EMI and keep the same end date.',
            }
          : {
              icon: 'calendar-check-outline',
              accent: '#059669',
              text: 'Current option: Keep monthly EMI same and finish the loan faster.',
            },
      ];
    case 'receive':
      return [
        {
          icon: 'cash-plus',
          accent: '#059669',
          text: 'Adds Income to your chosen account and reduces pending dues.',
        },
        {
          icon: 'check-decagram-outline',
          accent: '#0D9488',
          text: 'Automatically marks Money Lent Closed once pending reaches ₹0.',
        },
      ];
    case 'foreclose':
      return [
        {
          icon: 'flag-checkered',
          accent: '#DC2626',
          text: 'Settles remaining balance, marks loan Closed, and stops EMI reminders.',
        },
        {
          icon: 'receipt-text-outline',
          accent: '#D97706',
          text: 'Optional foreclosure charges are saved cleanly in this final payout.',
        },
      ];
    case 'lendMore':
      return [
        {
          icon: 'hand-coin-outline',
          accent: '#7C3AED',
          text: 'Adds extra money to the same borrower and records an Expense.',
        },
        {
          icon: 'history',
          accent: '#4F46E5',
          text: 'Keeps everything under one record—even reactivates Closed entries.',
        },
      ];
    case 'topUp':
      return [
        {
          icon: 'cash-plus',
          accent: '#2563EB',
          text: 'Adds top-up funds to this loan balance and adds Income to your account.',
        },
        {
          icon: 'shield-check-outline',
          accent: '#0891B2',
          text: 'Keeps your total loan balance and repayment history together.',
        },
      ];
    case 'payment':
    default:
      return [
        {
          icon: 'wallet-outline',
          accent: '#2563EB',
          text: 'Lowers your loan balance and adds an Expense in your selected account.',
        },
        emi > 0
          ? {
              icon: 'calendar-sync-outline',
              accent: '#0891B2',
              text: `Monthly EMI is ${formatInrPlain(emi)}${emiDay ? ` (due day ${emiDay})` : ''}. ₹0 left auto-closes.`,
            }
          : {
              icon: 'check-decagram-outline',
              accent: '#059669',
              text: 'When remaining balance hits ₹0, the loan automatically marks Closed.',
            },
      ];
  }
}

module.exports = {
  ACTION_FORM_META,
  getActionFormMeta,
  sanitizeDecimalInput,
  safeActionDate,
  formatActionDateTime,
  formatInrPlain,
  buildLoanPickerItems,
  computeActionPreview,
  validateLoanActionForm,
  buildActionOverviewStats,
  buildActionInfoHighlights,
};
