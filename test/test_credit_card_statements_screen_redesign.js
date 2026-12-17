const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

console.log('Testing CreditCardStatementsScreen Rich Fintech Design Contracts...');

const screenPath = path.resolve(__dirname, '../src/screens/CreditCardStatementsScreen.js');
assert(fs.existsSync(screenPath), 'src/screens/CreditCardStatementsScreen.js must exist');
const content = fs.readFileSync(screenPath, 'utf8');

// 1. Babel compilation check
const compiled = babel.transformSync(content, {
  presets: ['babel-preset-expo'],
  filename: screenPath,
});
assert(compiled && compiled.code, 'CreditCardStatementsScreen.js must compile cleanly with Babel');

// 2. Theme, Stack Header, Balance Visibility & Responsive Layout
assert(
  content.includes('useTheme()') && content.includes('isDarkMode'),
  'Must adapt fully to Light/Dark ThemeContext'
);
assert(
  content.includes('useLayoutEffect') &&
    content.includes('navigation.setOptions') &&
    content.includes('headerStyle'),
  'Must sync Stack header colors via useLayoutEffect'
);
assert(
  content.includes('useBalanceVisibility') && content.includes('toggleBalance'),
  'Must support global balance visibility toggle'
);
assert(
  content.includes('useWindowDimensions') &&
    content.includes('useSafeAreaInsets') &&
    content.includes('maxWidth'),
  'Must support responsive centering and safe area insets'
);

// 3. Remove legacy hardcoded light-only colors & invisible hero icon
[
  "backgroundColor: '#F7F9FB'",
  "backgroundColor: '#FFFFFF'",
  "backgroundColor: '#F8FAFC'",
  "backgroundColor: '#F0F5FF'",
  "backgroundColor: '#E8FDF0'",
  "backgroundColor: '#EEF2F6'",
  "color: '#24313D'",
  "color: '#334155'",
  'color="#FFF"',
].forEach((legacyToken) => {
  assert(!content.includes(legacyToken), `Must remove legacy hardcoded token: ${legacyToken}`);
});

// 4. Clean Hero Overview, Filter Chips, and Non-Wrapping 2-Row Card Footer
assert(
  content.includes('statsStrip') &&
    content.includes('heroIconWrapper') &&
    content.includes('filterChip'),
  'Must render themed hero statsStrip, visible heroIconWrapper, and All/Due/Paid filter chips'
);
assert(
  content.includes('footerBalancesRow') &&
    content.includes('footerActionsRow') &&
    content.includes('adjustsFontSizeToFit'),
  'Statement card footer must separate balances from actions across two rows so large amounts never wrap mid-digit'
);
assert(
  content.includes('formatStatementDateLabel'),
  'Must format statement/due dates locally without UTC shift'
);

// 5. Remove inline generated-date edit buttons, modal picker, and dead handlers
[
  'handleOpenDatePicker',
  'handleSelectStatementDate',
  'updateCreditCardStatement',
  'MuiDateTimePicker',
  'editDateBtn',
  'cardDateBtn',
  'datePickerVisible',
  'calendar-edit',
].forEach((removedToken) => {
  assert(!content.includes(removedToken), `Must remove inline date edit code: ${removedToken}`);
});

// 6. Preserve remaining statement list, regenerate & loader contracts
[
  'regenerateCreditCardStatement',
  'runCreditCardStatementScheduler',
  'getAllCreditCardStatements',
  'CommonBottomSheetModal',
  'regenerateBtn',
  'loadingContainer',
  'Loading credit card statements...',
  'CreditCardStatementDetail',
].forEach((contract) => {
  assert(content.includes(contract), `Must preserve existing logic/contract: ${contract}`);
});

console.log('✓ All CreditCardStatementsScreen Design tests passed successfully!');
