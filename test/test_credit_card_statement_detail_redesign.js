const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

console.log('Testing CreditCardStatementDetailScreen Rich Fintech Design Contracts...');

const screenPath = path.resolve(__dirname, '../src/screens/CreditCardStatementDetailScreen.js');
assert(fs.existsSync(screenPath), 'src/screens/CreditCardStatementDetailScreen.js must exist');
const content = fs.readFileSync(screenPath, 'utf8');

// 1. Babel compilation check
const compiled = babel.transformSync(content, {
  presets: ['babel-preset-expo'],
  filename: screenPath,
});
assert(compiled && compiled.code, 'CreditCardStatementDetailScreen.js must compile cleanly with Babel');

// 2. Light & Dark Theme, Stack Header Contrast & Safe Area / Responsive Support
assert(
  content.includes('useTheme()') && content.includes('isDarkMode'),
  'Must adapt fully to Light/Dark ThemeContext'
);
assert(
  content.includes('useLayoutEffect') &&
    content.includes('navigation.setOptions') &&
    content.includes('headerStyle'),
  'Must sync Stack header colors and visible Edit button via useLayoutEffect'
);
assert(
  content.includes('useSafeAreaInsets') &&
    content.includes('useWindowDimensions') &&
    content.includes('maxWidth'),
  'Must support safe area insets and centered wide layouts'
);

// 3. Remove plain legacy light-only tokens & overlapping FAB
[
  'backgroundColor: "#F3F4F6"',
  'backgroundColor: "#fff"',
  'backgroundColor: "#F9FAFB"',
  'backgroundColor: "#EFF6FF"',
  'borderColor: "#DBEAFE"',
  'color="#FFF"',
  '<ContextualFAB',
].forEach((legacyToken) => {
  assert(!content.includes(legacyToken), `Must remove legacy token: ${legacyToken}`);
});

// 4. Rich Card Face Hero, 2x2 Summary Tiles, Progress & Non-Overlapping Bottom Bar
assert(
  content.includes('cardFace') &&
    content.includes('emvChip') &&
    content.includes('decorCircleOne') &&
    content.includes('statusPill'),
  'Hero card must include branded card face, EMV chip, decorative circles, and status pill'
);
assert(
  content.includes('summaryTile') &&
    content.includes('summaryGridRow') &&
    !content.includes('48.5%') &&
    content.includes('progressTrack') &&
    content.includes('txDateBadge') &&
    content.includes('txBadge'),
  'Account Summary must use explicit two-box summaryGridRow pairs (not fragile 48.5% flexWrap), tinted metric tiles, progress track, and date/CR-DR badges'
);
assert(
  content.includes('bottomBar') && content.includes('useBalanceVisibility'),
  'Must render non-overlapping docked bottomBar and support balance visibility toggle'
);
assert(
  content.includes('formatStatementDateLabel'),
  'Must format statement/due/transaction dates locally via formatStatementDateLabel'
);

// 5. Preserve all existing data fetching, paid status logic, and navigation contracts
[
  'getCreditCardStatementById',
  'getStatementTransactions',
  'healBogusStatementRefunds',
  'CreditCardStatementEdit',
  'BillDetail',
  'statementChanged',
  'isStatementPaid',
].forEach((contract) => {
  assert(content.includes(contract), `Must preserve existing logic/navigation contract: ${contract}`);
});

console.log('✓ All CreditCardStatementDetailScreen Design tests passed successfully!');
