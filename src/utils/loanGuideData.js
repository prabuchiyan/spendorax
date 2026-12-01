const MODE_CARDS = [
  {
    id: 'BORROWED',
    title: 'Loans (You Took)',
    badge: 'YOU PAY',
    icon: 'bank-transfer-in',
    accent: '#2563EB',
    description: 'Money you took (bank, friend, gold). Pay back monthly or full.',
  },
  {
    id: 'LENT',
    title: 'Money Lent (You Gave)',
    badge: 'YOU GET',
    icon: 'hand-coin-outline',
    accent: '#7C3AED',
    description: 'Money you gave to friends or family. Track what comes back.',
  },
];

const LOAN_GUIDE_SECTIONS = [
  {
    id: 'how-to-use',
    title: '1. How to Use',
    icon: 'swap-horizontal-circle-outline',
    accent: '#2563EB',
    items: [
      {
        title: 'Top Tabs',
        description: 'Switch between Loans (you owe) and Money Lent (others owe you).',
        icon: 'view-split-vertical',
        accent: '#2563EB',
      },
      {
        title: 'Cash & Bank Sync',
        description: 'Every loan or payment updates your Cash/Bank balance auto.',
        icon: 'wallet-outline',
        accent: '#0891B2',
      },
      {
        title: 'Tap Any Card',
        description: 'Tap a loan card to Pay EMI, Prepay, Close, see History or Edit.',
        icon: 'card-text-outline',
        accent: '#4F46E5',
      },
    ],
  },
  {
    id: 'where-how-to-add',
    title: '2. Where & How to Add',
    icon: 'plus-circle-outline',
    accent: '#059669',
    items: [
      {
        title: 'Top or + Button',
        description: 'Tap Add Loan / Lend Money at top, or + button (Received / Given).',
        icon: 'plus-box-outline',
        accent: '#059669',
      },
      {
        title: 'Simple Form',
        description: 'Fill Who, Type, Amount, Date & Account. Monthly EMI is optional.',
        icon: 'form-select',
        accent: '#0D9488',
      },
      {
        title: 'Transaction Link',
        description: 'In Transactions, turn on Link to Loan to add or pay directly.',
        icon: 'link-variant',
        accent: '#2563EB',
      },
    ],
  },
  {
    id: 'pay-prepay-actions',
    title: '3. Pay, Prepay & Collect',
    icon: 'cash-multiple',
    accent: '#D97706',
    items: [
      {
        title: 'Pay EMI',
        tag: 'Loan',
        description: 'Pay regular monthly EMI. Splits interest and lowers balance.',
        icon: 'calendar-check-outline',
        accent: '#D97706',
      },
      {
        title: 'Prepay',
        tag: 'Loan',
        description: 'Pay extra anytime: keep EMI same to end early or pick Reduce EMI.',
        icon: 'lightning-bolt-outline',
        accent: '#EA580C',
      },
      {
        title: 'Top Up',
        tag: 'Loan',
        description: 'Open Details -> Top Up to borrow extra money on the same loan.',
        icon: 'arrow-up-circle-outline',
        accent: '#0284C7',
      },
      {
        title: 'Receive Payment',
        tag: 'Lent',
        description: 'Tap Receive when they pay you back. Adds income to your account.',
        icon: 'cash-plus',
        accent: '#7C3AED',
      },
      {
        title: 'Lend More',
        tag: 'Lent',
        description: 'Tap Lend More to give extra money to the same person again.',
        icon: 'hand-coin-outline',
        accent: '#9333EA',
      },
    ],
  },
  {
    id: 'how-to-close',
    title: '4. How to Close',
    icon: 'check-decagram-outline',
    accent: '#DC2626',
    items: [
      {
        title: 'Auto Close',
        tag: '₹0',
        description: 'When remaining balance reaches ₹0, the loan becomes Closed auto.',
        icon: 'check-circle-outline',
        accent: '#059669',
      },
      {
        title: 'Close Early',
        tag: 'Loan',
        description: 'Details -> Close (Foreclose) settles balance and stops EMI.',
        icon: 'flag-checkered',
        accent: '#DC2626',
      },
      {
        title: 'See Closed',
        tag: 'All',
        description: 'Tap All -> Closed at top right to view old loans or reports.',
        icon: 'history',
        accent: '#475569',
      },
    ],
  },
];

function getDirectionSummary(direction = 'BORROWED', isFormContext = false) {
  const normalized = String(direction || '').toUpperCase() === 'LENT' ? 'LENT' : 'BORROWED';
  if (normalized === 'LENT') {
    return {
      activeDirection: 'LENT',
      accent: '#7C3AED',
      icon: 'hand-coin-outline',
      title: isFormContext ? 'Money Lent Form' : 'Money Lent Tab',
      description: 'Money you gave. Track paybacks here.',
    };
  }
  return {
    activeDirection: 'BORROWED',
    accent: '#2563EB',
    icon: 'bank-transfer-in',
    title: isFormContext ? 'Loan Form' : 'Loans Tab',
    description: 'Money you took. Track EMI & prepay here.',
  };
}

function getLoanGuideContent(direction = 'BORROWED', { isFormContext = false } = {}) {
  const normalized = String(direction || '').toUpperCase() === 'LENT' ? 'LENT' : 'BORROWED';
  return {
    activeDirection: normalized,
    directionSummary: getDirectionSummary(normalized, isFormContext),
    modeCards: MODE_CARDS,
    sections: LOAN_GUIDE_SECTIONS,
  };
}

module.exports = {
  MODE_CARDS,
  LOAN_GUIDE_SECTIONS,
  getDirectionSummary,
  getLoanGuideContent,
};
