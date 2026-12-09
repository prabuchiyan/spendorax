const APP_QUICK_CARDS = [
  {
    id: 'daily-flow',
    title: 'Record Daily Money',
    badge: 'EVERY DAY',
    icon: 'plus-circle-outline',
    accent: '#2563EB',
    description:
      'Tap + on Home for Expense, Income or Transfer. Smart Notepad types like paper.',
  },
  {
    id: 'at-a-glance',
    title: 'See Everything Easily',
    badge: 'AT A GLANCE',
    icon: 'view-dashboard-outline',
    accent: '#059669',
    description:
      'Bottom bar tracks Balance, Bills Due & Spend. Open ☰ menu for all features.',
  },
];

const APP_GUIDE_SECTIONS = [
  {
    id: 'start-fast',
    title: 'Start in 3 Easy Steps',
    icon: 'rocket-launch-outline',
    accent: '#2563EB',
    items: [
      {
        title: 'Add Cash & Banks',
        tag: 'Step 1',
        description:
          'Open Menu ☰ -> Accounts to add Cash, Bank accounts and opening money.',
        icon: 'bank-outline',
        accent: '#2563EB',
      },
      {
        title: 'Tap + for Daily Entries',
        tag: 'Step 2',
        description:
          'Tap + at bottom right anytime to add Expense, Income or bank Transfer.',
        icon: 'plus-box-outline',
        accent: '#059669',
      },
      {
        title: 'Use Smart Notepad',
        tag: 'Fast',
        description:
          'Write simple lines like Tea 20 or Rent -8000 and save to Transactions.',
        icon: 'notebook-edit-outline',
        accent: '#0891B2',
      },
    ],
  },
  {
    id: 'home-screen-parts',
    title: 'Home Screen Explained',
    icon: 'home-analytics',
    accent: '#059669',
    items: [
      {
        title: 'Monthly Budget Ring',
        description:
          'Top donut ring shows how much monthly budget is spent or still left.',
        icon: 'chart-donut',
        accent: '#059669',
      },
      {
        title: 'Category Limits & Top Spend',
        description:
          'See which categories like Food or Fuel are close to their monthly cap.',
        icon: 'tag-multiple-outline',
        accent: '#0D9488',
      },
      {
        title: 'Recent & Upcoming Bills',
        description:
          'Tap any recent entry or bill card to view details, edit, or mark paid.',
        icon: 'receipt',
        accent: '#4F46E5',
      },
      {
        title: 'Bottom Bar & Hide Balance',
        description:
          'Bottom bar shows Balance, Bills Due & Spend. Toggle eye in Menu ☰.',
        icon: 'eye-outline',
        accent: '#0284C7',
      },
    ],
  },
  {
    id: 'menu-tools',
    title: 'All Tools Inside Menu (☰)',
    icon: 'menu',
    accent: '#D97706',
    items: [
      {
        title: 'Loans & Money Lent',
        tag: 'Loans',
        description:
          'Track loans you took or gave, Pay EMI, Prepay extra, or Close at ₹0.',
        icon: 'cash-multiple',
        accent: '#2563EB',
      },
      {
        title: 'Credit Cards & Bills',
        tag: 'Bills',
        description:
          'Watch credit card billing cycles, statements and monthly bill due dates.',
        icon: 'credit-card-outline',
        accent: '#D97706',
      },
      {
        title: 'Budgets & Charts Reports',
        tag: 'Charts',
        description:
          'Set spending caps per category and open Reports to check charts or PDF.',
        icon: 'chart-bar',
        accent: '#EA580C',
      },
    ],
  },
  {
    id: 'search-and-safety',
    title: 'Find & Protect Your Data',
    icon: 'shield-check-outline',
    accent: '#7C3AED',
    items: [
      {
        title: 'Top Search',
        tag: 'Search',
        description:
          'Tap magnifying glass at top right to find any entry by name or amount.',
        icon: 'magnify',
        accent: '#7C3AED',
      },
      {
        title: 'Backup & App Lock',
        tag: 'Safe',
        description:
          'Turn on PIN lock or save Backup & Restore anytime inside Menu ☰ Settings.',
        icon: 'cloud-sync-outline',
        accent: '#059669',
      },
    ],
  },
];

function getHomeGuideContent() {
  return {
    quickCards: APP_QUICK_CARDS,
    sections: APP_GUIDE_SECTIONS,
  };
}

module.exports = {
  APP_QUICK_CARDS,
  APP_GUIDE_SECTIONS,
  getHomeGuideContent,
};
