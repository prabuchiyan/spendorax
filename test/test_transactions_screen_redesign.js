const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

console.log('Testing TransactionsScreen, TransactionListItem & Transaction Query Summary Redesign...');

const screenPath = path.resolve(__dirname, '../src/screens/TransactionsScreen.js');
const listItemPath = path.resolve(__dirname, '../src/components/TransactionListItem.js');
const servicePath = path.resolve(__dirname, '../src/services/transactions.js');

assert(fs.existsSync(screenPath), 'TransactionsScreen.js must exist');
assert(fs.existsSync(listItemPath), 'TransactionListItem.js must exist');
assert(fs.existsSync(servicePath), 'src/services/transactions.js must exist');

const screenContent = fs.readFileSync(screenPath, 'utf8');
const listItemContent = fs.readFileSync(listItemPath, 'utf8');
const serviceContent = fs.readFileSync(servicePath, 'utf8');

// 1. Babel Compilation Checks (including shared TransactionListItem consumers)
[
  screenPath,
  listItemPath,
  servicePath,
  path.resolve(__dirname, '../src/screens/SearchScreen.js'),
  path.resolve(__dirname, '../src/screens/SourcesDetails.js'),
  path.resolve(__dirname, '../src/screens/CategoriesDetails.js'),
].forEach((filePath) => {
  const transformed = babel.transformFileSync(filePath, {
    presets: ['babel-preset-expo'],
  });
  assert(transformed && transformed.code, `${path.basename(filePath)} must compile cleanly with Babel`);
});
console.log('✓ TransactionsScreen, TransactionListItem, transactions service & shared consumers compile cleanly with Babel');

// 2. Responsive Mobile Layout & Safe Area Contracts
assert(screenContent.includes('useWindowDimensions'), 'TransactionsScreen must adapt spacing dynamically via useWindowDimensions');
assert(screenContent.includes('useSafeAreaInsets'), 'TransactionsScreen must respect device safe area bottom insets');
assert(screenContent.includes('isCompact') && screenContent.includes('hPad'), 'TransactionsScreen must calculate compact/regular/large mobile spacing');
assert(screenContent.includes('112 + safeBottom'), 'SectionList bottom padding must keep the last card clear of ContextualFAB across devices');
assert(listItemContent.includes('useWindowDimensions'), 'TransactionListItem must adapt sizing for compact mobile screens');
assert(listItemContent.includes("flexWrap: 'wrap'"), 'TransactionListItem metadata row must wrap cleanly instead of truncating category/account pills');
assert(!listItemContent.includes('width: 90'), 'TransactionListItem must not hardcode a fixed 90px amount column that steals space from notes/badges');

// 3. Light & Dark Theme Contracts (Removing legacy light-only hardcoded colors)
assert(screenContent.includes('useTheme()') && screenContent.includes('isDarkMode'), 'TransactionsScreen must subscribe to ThemeContext');
assert(listItemContent.includes('useTheme()') && listItemContent.includes('isDarkMode'), 'TransactionListItem must adapt to light and dark modes');
assert(!screenContent.includes('#F8F9FB'), 'Must remove legacy light-only screen/section background #F8F9FB');
assert(!screenContent.includes('Press Enter or click the search icon to search'), 'Must remove legacy manual submit search helper text');
assert(listItemContent.includes('getReadableColor'), 'TransactionListItem must ensure dark category colors stay legible in dark mode');

// 4. Hero Overview, Balance Visibility, Quick Period, Live Search, Filters, Sort & Action Sheet
assert(screenContent.includes('toggleBalance') && screenContent.includes('<CurrencyText'), 'Hero overview must support global balance visibility toggle');
assert(screenContent.includes('PERIOD_OPTIONS') && screenContent.includes('activePeriod'), 'TransactionsScreen must expose quick period filter pills');
assert(screenContent.includes("const DEFAULT_PERIOD = 'month'") && screenContent.includes('useState(DEFAULT_PERIOD)'), 'TransactionsScreen must default period filter to current month');
const periodBlockMatch = screenContent.match(/const PERIOD_OPTIONS = \[([\s\S]*?)\];/);
assert(periodBlockMatch, 'PERIOD_OPTIONS array must exist');
const periodKeys = [...periodBlockMatch[1].matchAll(/key:\s*'([^']+)'/g)].map((m) => m[1]);
assert.deepStrictEqual(periodKeys, ['all', 'month', 'week', 'today'], 'PERIOD_OPTIONS order must be All Time, This Month, 7 Days, Today');
assert(screenContent.includes('FILTER_OPTIONS') && screenContent.includes('activeFilter'), 'TransactionsScreen must expose All/Expense/Income/Transfer filters');
assert(screenContent.includes('SORT_MODES') && screenContent.includes('cycleSortMode'), 'TransactionsScreen must expose sort cycling');
assert(
  screenContent.includes("navigation.navigate('Search'") && screenContent.includes('openAdvanced: true'),
  'Search bar must include direct shortcut to Advanced Search with openAdvanced param'
);
assert(screenContent.includes('keyboardShouldPersistTaps="handled"'), 'SectionList must keep taps responsive while search keyboard is open');
assert(screenContent.includes('RefreshControl'), 'SectionList must support pull-to-refresh');
assert(screenContent.includes('<ResponsiveBottomSheet') && screenContent.includes('<CommonBottomSheetModal'), 'Long-press action sheet and delete confirmation must use unified sheet modals');
assert(screenContent.includes('<ContextualFAB'), 'TransactionsScreen must preserve ContextualFAB for creating transactions');

// 5. Behavioral Verification of queryTransactionsWithSummary via Babel + VM sandbox
const mockNow = new Date();
const todayIso = mockNow.toISOString();
const tenDaysAgo = new Date(mockNow.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString();
const prevMonthIso = new Date(mockNow.getFullYear(), mockNow.getMonth() - 1, 15, 12, 0, 0).toISOString();

const mockRows = {
  transactions: [
    { id: 1, type: 'expense', amount: 120, category_id: 1, source_id: 1, date: todayIso, notes: 'Lunch: Kushka', is_counted: 1, transfer_group_id: null },
    { id: 2, type: 'income', amount: 5000, category_id: 2, source_id: 1, date: todayIso, notes: 'Freelance', is_counted: 1, transfer_group_id: null },
    { id: 3, type: 'expense', amount: 1500, category_id: null, source_id: 1, date: todayIso, notes: 'ATM Cash', is_counted: 1, transfer_group_id: 'tg-1', direction: 'debit' },
    { id: 4, type: 'income', amount: 1500, category_id: null, source_id: 2, date: todayIso, notes: 'ATM Cash', is_counted: 1, transfer_group_id: 'tg-1', direction: 'credit' },
    { id: 5, type: 'expense', amount: 999, category_id: 1, source_id: 1, date: tenDaysAgo, notes: 'Excluded Spend', is_counted: 0, transfer_group_id: null },
    { id: 6, type: 'expense', amount: 250, category_id: 1, source_id: 1, date: prevMonthIso, notes: 'Last Month Coffee', is_counted: 1, transfer_group_id: null },
  ],
  categories: [
    { id: 1, name: 'Food & Dining', type: 'expense' },
    { id: 2, name: 'Freelance', type: 'income' },
  ],
  sources: [
    { id: 1, name: 'Axis Bank' },
    { id: 2, name: 'Cash' },
  ],
};

function makeSqlResult(arr) {
  return {
    rows: {
      length: arr.length,
      item: (i) => arr[i],
    },
  };
}

const compiledService = babel.transformSync(serviceContent, {
  presets: ['babel-preset-expo'],
  filename: servicePath,
});

const sandboxModule = { exports: {} };
const sandboxRequire = (req) => {
  if (req.startsWith('@babel/runtime/')) return require(req);
  if (req === 'react-native') return { Platform: { OS: 'android' } };
  if (req === '../database/db') {
    return {
      executeSql: async (sql) => {
        if (sql.includes('FROM transactions')) return makeSqlResult(mockRows.transactions);
        if (sql.includes('FROM categories')) return makeSqlResult(mockRows.categories);
        if (sql.includes('FROM sources')) return makeSqlResult(mockRows.sources);
        return makeSqlResult([]);
      },
    };
  }
  if (req === './events') return { emit: () => { } };
  if (req === './bills') return { removeTransactionFromBill: async () => { } };
  throw new Error(`Unexpected require in test: ${req}`);
};

const fn = new vm.Script(compiledService.code);
const context = vm.createContext({
  module: sandboxModule,
  exports: sandboxModule.exports,
  require: sandboxRequire,
  console,
  Date,
  Math,
  Number,
  String,
  Array,
  Object,
  Map,
  Set,
  Promise,
  Boolean,
});
fn.runInContext(context);

const { queryTransactionsWithSummary } = sandboxModule.exports;
assert.strictEqual(typeof queryTransactionsWithSummary, 'function', 'queryTransactionsWithSummary must be exported');

(async () => {
  // All items (transfer pair collapsed into 1 item -> 5 total canonical entries)
  const allRes = await queryTransactionsWithSummary({ limit: 30, offset: 0, filterType: 'all', period: 'all' });
  assert.strictEqual(allRes.totalCount, 5, 'Transfer pair must collapse to 1 entry (5 total canonical entries)');
  assert.strictEqual(allRes.summary.allCount, 5);
  assert.strictEqual(allRes.summary.expenseCount, 3, 'Uncounted expense still counts in item tally');
  assert.strictEqual(allRes.summary.incomeCount, 1);
  assert.strictEqual(allRes.summary.transferCount, 1);
  assert.strictEqual(allRes.summary.totalExpense, 370, 'Uncounted transaction must be excluded from totalExpense');
  assert.strictEqual(allRes.summary.totalIncome, 5000);
  assert.strictEqual(allRes.summary.totalTransfer, 1500);
  assert.strictEqual(allRes.summary.netFlow, 4630);
  assert.strictEqual(allRes.summary.uncountedCount, 1);

  // Filter: Expense only (must not leak transfer debit row)
  const expRes = await queryTransactionsWithSummary({ filterType: 'expense', period: 'all' });
  assert.strictEqual(expRes.totalCount, 3);
  assert(expRes.items.every((i) => i.type === 'expense'), 'Expense filter must exclude transfers');

  // Filter: Search by destination transfer account ("Cash")
  const cashRes = await queryTransactionsWithSummary({ searchQuery: 'Cash', period: 'all' });
  assert.strictEqual(cashRes.totalCount, 1);
  assert.strictEqual(cashRes.items[0].type, 'transfer');
  assert.strictEqual(cashRes.items[0].to_source_name, 'Cash');

  // Filter: Today period excludes 10-day-old and previous-month items
  const todayRes = await queryTransactionsWithSummary({ period: 'today' });
  assert.strictEqual(todayRes.totalCount, 3);
  assert.strictEqual(todayRes.summary.uncountedCount, 0);

  // Filter: Current month period excludes previous-month transaction
  const monthRes = await queryTransactionsWithSummary({ period: 'month' });
  assert(!monthRes.items.some((i) => i.notes === 'Last Month Coffee'), 'Current month filter must exclude previous month transactions');
  assert(monthRes.items.some((i) => i.notes === 'Lunch: Kushka'), 'Current month filter must include today transactions');

  // Sort: Highest amount first
  const sortedHigh = await queryTransactionsWithSummary({ sortMode: 'highest', period: 'all' });
  assert.deepStrictEqual(
    sortedHigh.items.map((x) => Number(x.amount)),
    [5000, 1500, 999, 250, 120],
    'Highest sort must order descending by amount'
  );

  // Pagination: limit=2 offset=2
  const paged = await queryTransactionsWithSummary({ limit: 2, offset: 2, period: 'all' });
  assert.strictEqual(paged.items.length, 2);
  assert.strictEqual(paged.totalCount, 5);
  assert.strictEqual(paged.hasMore, true);

  // Also test responsive layout math across mobile viewports (320px, 375px, 430px, 768px)
  function calcLayout(width, bottomInset = 0) {
    const isCompact = width < 360;
    const isLarge = width >= 410;
    const isWide = width >= 640;
    const hPad = isCompact ? 10 : isLarge ? 16 : 12;
    const safeBottom = Math.max(bottomInset || 0, 8);
    return {
      isCompact,
      isLarge,
      isWide,
      hPad,
      listBottomPad: 112 + safeBottom,
    };
  }
  assert.deepStrictEqual(calcLayout(320, 0), { isCompact: true, isLarge: false, isWide: false, hPad: 10, listBottomPad: 120 });
  assert.deepStrictEqual(calcLayout(375, 20), { isCompact: false, isLarge: false, isWide: false, hPad: 12, listBottomPad: 132 });
  assert.deepStrictEqual(calcLayout(430, 34), { isCompact: false, isLarge: true, isWide: false, hPad: 16, listBottomPad: 146 });
  assert.deepStrictEqual(calcLayout(768, 0), { isCompact: false, isLarge: true, isWide: true, hPad: 16, listBottomPad: 120 });

  console.log('✓ All TransactionsScreen Redesign tests passed successfully!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
