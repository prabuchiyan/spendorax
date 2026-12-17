const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

console.log('Testing Initial Loaders Across Data-Fetching Screens...');

const root = path.resolve(__dirname, '..');

function assertCompiles(relPath) {
  const fullPath = path.resolve(root, relPath);
  assert(fs.existsSync(fullPath), `${relPath} must exist`);
  const content = fs.readFileSync(fullPath, 'utf8');
  const compiled = babel.transformSync(content, {
    presets: ['babel-preset-expo'],
    filename: fullPath,
  });
  assert(compiled && compiled.code, `${relPath} must compile cleanly with Babel`);
  return content;
}

// 1. Shared ScreenListLoader checks
const loaderSrc = assertCompiles('src/components/ScreenListLoader.js');
assert(loaderSrc.includes('useTheme()'), 'ScreenListLoader must subscribe to ThemeContext');
assert(
  loaderSrc.includes('isInteraction: false'),
  'ScreenListLoader animation must set isInteraction: false so it never blocks InteractionManager'
);

// 2. TransactionsScreen starts loading immediately on first render without PageLoader lock
const txSrc = assertCompiles('src/screens/TransactionsScreen.js');
assert(
  txSrc.includes('useState(true)') && txSrc.includes('ScreenListLoader'),
  'TransactionsScreen must start in loading state and render ScreenListLoader instead of flashing empty state'
);
assert(
  !txSrc.includes('<PageLoader') && !txSrc.includes('showLoader('),
  'TransactionsScreen must keep header and controls interactive without PageLoader blocking overlay'
);

// 3. BudgetsScreen & CategoryBudgetsDashboard show initial loaders instead of premature empty cards
const budgetsSrc = assertCompiles('src/screens/BudgetsScreen.js');
assert(
  budgetsSrc.includes('initialLoading') &&
    budgetsSrc.includes('ScreenListLoader') &&
    !budgetsSrc.includes('InteractionManager.runAfterInteractions'),
  'BudgetsScreen must show ScreenListLoader during initial load and fetch directly on focus'
);

const budgetDashSrc = assertCompiles('src/screens/CategoryBudgetsDashboard.js');
assert(
  budgetDashSrc.includes('initialLoading') &&
    budgetDashSrc.includes('ScreenListLoader') &&
    !budgetDashSrc.includes('InteractionManager.runAfterInteractions'),
  'CategoryBudgetsDashboard must show ScreenListLoader before initial data loads and fetch directly on focus'
);

// 4. CategoriesScreen, SourcesScreen & CreditCardsScreen show initial loaders & support refresh
[
  'src/screens/CategoriesScreen.js',
  'src/screens/SourcesScreen.js',
  'src/screens/CreditCardsScreen.js',
].forEach((rel) => {
  const src = assertCompiles(rel);
  assert(
    src.includes('initialLoading') &&
      src.includes('ScreenListLoader') &&
      src.includes('RefreshControl'),
    `${rel} must show ScreenListLoader before first fetch completes and support pull-to-refresh`
  );
  assert(
    !src.includes('InteractionManager.runAfterInteractions'),
    `${rel} must load directly on focus instead of delaying behind InteractionManager`
  );
});

// 5. Loan screens: LoanListScreen, LoanDetailsScreen & LoanHistoryScreen
const loanListSrc = assertCompiles('src/screens/LoanListScreen.js');
assert(
  loanListSrc.includes('initialLoading') &&
    loanListSrc.includes('ScreenListLoader') &&
    loanListSrc.includes('RefreshControl'),
  'LoanListScreen must show ScreenListLoader instead of flashing No loans found'
);

const loanDetailsSrc = assertCompiles('src/screens/LoanDetailsScreen.js');
assert(
  loanDetailsSrc.includes('loadingLoan') &&
    loanDetailsSrc.includes('loadingTxs') &&
    loanDetailsSrc.includes('ScreenListLoader'),
  'LoanDetailsScreen must show ScreenListLoader while loading loan or activity instead of blank/empty flashes'
);

const loanHistorySrc = assertCompiles('src/screens/LoanHistoryScreen.js');
assert(
  loanHistorySrc.includes('loading') && loanHistorySrc.includes('ScreenListLoader'),
  'LoanHistoryScreen must show ScreenListLoader while payment history is fetching'
);

// 6. Backup, NotificationSettings & SecuritySettings screens
const backupSrc = assertCompiles('src/screens/BackupScreen.js');
assert(
  backupSrc.includes('loadingSummary') && backupSrc.includes('ActivityIndicator'),
  'BackupScreen must show summary loading state instead of flashing 0 transactions on open'
);

const notifSrc = assertCompiles('src/screens/NotificationSettingsScreen.js');
assert(
  notifSrc.includes('loading') && notifSrc.includes('ScreenListLoader'),
  'NotificationSettingsScreen must show ScreenListLoader before notification rows finish fetching'
);

const secSrc = assertCompiles('src/screens/SecuritySettingsScreen.js');
assert(
  secSrc.includes('loadingSettings') && secSrc.includes('ScreenListLoader'),
  'SecuritySettingsScreen must show ScreenListLoader before security settings finish fetching'
);

console.log('✓ All Screen Initial Loader tests passed successfully!');
