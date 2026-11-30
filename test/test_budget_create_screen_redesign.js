const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

console.log('Testing BudgetCreateScreen Redesign & Light/Dark Theme Contracts...');

const screenPath = path.resolve(__dirname, '../src/screens/BudgetCreateScreen.js');
assert(fs.existsSync(screenPath), 'src/screens/BudgetCreateScreen.js must exist');
const content = fs.readFileSync(screenPath, 'utf8');

// 1. Babel compilation check
const compiled = babel.transformSync(content, {
  presets: ['babel-preset-expo'],
  filename: screenPath,
});
assert(compiled && compiled.code, 'BudgetCreateScreen.js must compile cleanly with Babel');

// 2. Adaptive Light & Dark Theme support (removing legacy hardcoded green banner & white surfaces)
assert(content.includes('useTheme()') && content.includes('isDarkMode'), 'BudgetCreateScreen must subscribe to ThemeContext');
assert(content.includes('useLayoutEffect'), 'BudgetCreateScreen must adapt navigation header colors to theme');
['#36B37E', '#E8F8F0', '#F6FBF7', '#f3f3f3', 'backgroundColor: "#FFF"', "backgroundColor: '#fff'"].forEach((legacyHex) => {
  assert(!content.includes(legacyHex), `Must remove legacy hardcoded light-only style ${legacyHex}`);
});

// 3. Responsive Mobile Layout & Safe Area Insets
assert(content.includes('useWindowDimensions') && content.includes('useSafeAreaInsets'), 'Must adapt spacing via useWindowDimensions and useSafeAreaInsets');
assert(content.includes('isCompact') && content.includes('maxWidth'), 'Must support compact phones and centered wide/tablet containers');

// 4. Unified SearchableItemPickerModal & Expense-Only Category Filtering
assert(content.includes('<SearchableItemPickerModal'), 'Must replace legacy Modal picker with unified SearchableItemPickerModal');
assert(!content.includes('<Modal'), 'Must remove legacy Modal dropdown');
assert(
  content.includes("toLowerCase() === 'expense'") || content.includes("c.type === 'expense'"),
  'Category picker must filter to expense categories'
);

// 5. Safe Default Month/Year Fallback + Live Spend & Presets Context
assert(
  content.includes('targetMonth') && content.includes('targetYear') && content.includes('getMonth() + 1'),
  'Must default targetMonth and targetYear cleanly when route params omit them'
);
assert(
  content.includes('getHomeExpenseTransactions') && content.includes('getCategoryBudgetSummary'),
  'Must load live target-month spend and existing budget context for preview'
);
assert(content.includes('LIMIT_PRESETS') || content.includes('PRESET'), 'Must expose quick limit preset chips');
assert(content.includes('saveCategoryBudget') && content.includes('events.emit'), 'Must preserve saveCategoryBudget and budgetsChanged event emission');

console.log('✓ All BudgetCreateScreen Redesign tests passed successfully!');
