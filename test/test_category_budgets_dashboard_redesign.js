const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

console.log('Testing CategoryBudgetsDashboard & budgetDashboardUtils Redesign...');

const utilsPath = path.resolve(__dirname, '../src/utils/budgetDashboardUtils.js');
assert(fs.existsSync(utilsPath), 'src/utils/budgetDashboardUtils.js must exist');

const utilsCode = fs.readFileSync(utilsPath, 'utf8');
const compiledUtils = babel.transformSync(utilsCode, {
  presets: ['babel-preset-expo'],
  filename: utilsPath,
});
assert(compiledUtils && compiledUtils.code, 'budgetDashboardUtils.js must compile cleanly with Babel');

const sandboxModule = { exports: {} };
const sandboxRequire = (req) => {
  if (req.startsWith('@babel/runtime/')) return require(req);
  throw new Error(`Unexpected require in budgetDashboardUtils: ${req}`);
};

const fn = new Function('module', 'exports', 'require', compiledUtils.code);
fn(sandboxModule, sandboxModule.exports, sandboxRequire);

const {
  getReadableColor,
  getSoftTint,
  getBudgetStatusKey,
  computeCurrentMonthPace,
  buildCurrentMonthCategoryAndOtherData,
  buildBudgetDashboardMetrics,
  filterAndSortCategoryBudgets,
  getResponsiveBudgetLayout,
} = sandboxModule.exports;

// 1. Pace calculation on start and end of month
assert.deepStrictEqual(
  computeCurrentMonthPace(new Date(2026, 10, 1)),
  { daysInMonth: 30, daysElapsed: 1, daysRemaining: 29 },
  'Day 1 of Nov must report 1 elapsed and 29 remaining'
);
assert.deepStrictEqual(
  computeCurrentMonthPace(new Date(2026, 10, 30)),
  { daysInMonth: 30, daysElapsed: 30, daysRemaining: 0 },
  'Last day of Nov must report 30 elapsed and 0 remaining'
);

// 2. Review Focus: Zero-limit overall budget row treated as unconfigured
(function test_zero_limit_overall_budget_treated_as_unconfigured() {
  const metrics = buildBudgetDashboardMetrics({
    overallBudgetEntry: { budget: { id: 1, monthly_limit: 0 }, spent: 1200, remaining: -1200 },
    categoryBudgets: [],
    otherCategorySpending: [{ categoryId: 2, categoryName: 'Food', amount: 1200 }],
    referenceDate: new Date(2026, 10, 15),
  });
  assert.strictEqual(metrics.hasOverallBudget, false, 'Zero monthly_limit row must count as unconfigured overall budget');
  assert.strictEqual(metrics.overallLimit, 0);
  assert.strictEqual(metrics.overallUtilization, 0);
  assert.strictEqual(metrics.suggestedDailyAllowance, 0);
  assert.strictEqual(metrics.totalMonthSpend, 1200);
})();

// 3. Review Focus: Uncategorized expenses reconcile & Archived categories preserve metadata
(function test_uncategorized_expenses_reconcile_and_archived_category_preserves_metadata() {
  const categoriesMap = {
    '1': { id: 1, name: 'Food & Dining', icon: 'food', color: '#F59E0B', is_active: 1 },
    '2': { id: 2, name: 'Travel', icon: 'car', color: '#3B82F6', is_active: 0 },
    '9': { id: 9, name: 'Legacy Archived', icon: 'archive-outline', color: '#8B5CF6', is_active: 0 },
  };
  const budgets = [
    { id: 10, category_id: 1, amount: 1000 },
    { id: 11, category_id: 9, amount: 400 },
  ];
  const transactions = [
    { id: 1, category_id: 1, amount: 500 },
    { id: 2, category_id: 2, amount: 200 },
    { id: 3, category_id: null, amount: 300 },
    { id: 4, category_id: undefined, amount: 0 },
    { id: 5, category_id: '   ', amount: 100 },
    { id: 6, category_id: 9, amount: 250 },
  ];

  const { categoryBudgets, otherCategorySpending } = buildCurrentMonthCategoryAndOtherData({
    budgets,
    transactions,
    categoriesMap,
  });

  assert.strictEqual(categoryBudgets.length, 2);
  assert.strictEqual(categoryBudgets[0].spent, 500);
  assert.strictEqual(categoryBudgets[0].remaining, 500);
  assert.strictEqual(categoryBudgets[0].percentage, 50);
  assert.strictEqual(categoryBudgets[1].categoryName, 'Legacy Archived', 'Archived budgeted category must preserve name');
  assert.strictEqual(categoryBudgets[1].color, '#8B5CF6');
  assert.strictEqual(categoryBudgets[1].spent, 250);

  assert.strictEqual(otherCategorySpending.length, 2);
  const archivedTravel = otherCategorySpending.find((x) => String(x.categoryId) === '2');
  const uncategorized = otherCategorySpending.find((x) => x.isUncategorized === true);

  assert(archivedTravel, 'Archived unbudgeted category must appear in Others');
  assert.strictEqual(archivedTravel.categoryName, 'Travel', 'Archived category must keep real name');
  assert.strictEqual(archivedTravel.color, '#3B82F6');
  assert.strictEqual(archivedTravel.amount, 200);

  assert(uncategorized, 'Expenses with null or blank category_id must appear in Uncategorized bucket');
  assert.strictEqual(uncategorized.categoryId, null);
  assert.strictEqual(uncategorized.categoryName, 'Uncategorized');
  assert.strictEqual(uncategorized.amount, 400);

  const budgetedSpent = categoryBudgets.reduce((s, b) => s + b.spent, 0);
  const unbudgetedSpent = otherCategorySpending.reduce((s, o) => s + o.amount, 0);
  assert.strictEqual(budgetedSpent + unbudgetedSpent, 1350, 'Budgeted + unbudgeted must reconcile to total expense');
})();

// 3b. Over-allocated limits, budget === 0 && spent > 0, and null overallBudgetEntry
(function test_overallocated_and_null_overall_and_zero_budget_spent() {
  const { categoryBudgets } = buildCurrentMonthCategoryAndOtherData({
    budgets: [{ id: 1, category_id: 1, amount: 0 }],
    transactions: [{ id: 1, category_id: 1, amount: 150 }],
    categoriesMap: { '1': { id: 1, name: 'Misc', icon: 'tag', color: '#10B981' } },
  });
  assert.strictEqual(categoryBudgets[0].exceeded, true, 'Zero limit with positive spend must mark exceeded');
  assert.strictEqual(categoryBudgets[0].percentage, 0, 'Zero limit must not divide by zero');

  const overAllocated = buildBudgetDashboardMetrics({
    overallBudgetEntry: { budget: { id: 1, monthly_limit: 5000 }, spent: 2500, remaining: 2500 },
    categoryBudgets: [
      { id: 1, categoryId: 1, categoryName: 'Food', budget: 4000, spent: 2000, remaining: 2000, percentage: 50, exceeded: false },
      { id: 2, categoryId: 2, categoryName: 'Rent', budget: 3000, spent: 500, remaining: 2500, percentage: 16.6, exceeded: false },
    ],
    otherCategorySpending: [],
    referenceDate: new Date(2026, 10, 10),
  });
  assert.strictEqual(overAllocated.allocatedLimit, 7000);
  assert.strictEqual(overAllocated.unallocatedAmount, -2000, 'Over-allocated limits must yield negative unallocatedAmount');
  assert.strictEqual(overAllocated.allocationPct, 140);

  const noOverall = buildBudgetDashboardMetrics({
    overallBudgetEntry: null,
    categoryBudgets: [
      { id: 1, categoryId: 1, categoryName: 'Food', budget: 4000, spent: 1200, remaining: 2800, percentage: 30, exceeded: false },
    ],
    otherCategorySpending: [{ categoryId: 2, categoryName: 'Other', amount: 300 }],
    referenceDate: new Date(2026, 10, 15),
  });
  assert.strictEqual(noOverall.hasOverallBudget, false);
  assert.strictEqual(noOverall.overallLimit, 0);
  assert.strictEqual(noOverall.totalMonthSpend, 1500);
  assert.strictEqual(noOverall.suggestedDailyAllowance, 0);
})();

// 4. Review Focus: Zero limits & month boundary math (no NaN / Infinity)
(function test_zero_limits_and_month_boundary_pace() {
  const categoryBudgets = [
    { id: 1, categoryId: 1, categoryName: 'Diwali', budget: 3000, spent: 3670, remaining: -670, percentage: 122.33, exceeded: true },
    { id: 2, categoryId: 2, categoryName: 'DTH', budget: 200, spent: 190, remaining: 10, percentage: 95, exceeded: false },
    { id: 3, categoryId: 3, categoryName: 'Groceries', budget: 5000, spent: 2500, remaining: 2500, percentage: 50, exceeded: false },
    { id: 4, categoryId: 4, categoryName: 'ZeroCap', budget: 0, spent: 0, remaining: 0, percentage: 0, exceeded: false },
  ];
  const otherCategorySpending = [
    { categoryId: 5, categoryName: 'Snacks', amount: 640 },
  ];
  const metrics = buildBudgetDashboardMetrics({
    overallBudgetEntry: { budget: { id: 1, monthly_limit: 10000 }, spent: 7000, remaining: 3000 },
    categoryBudgets,
    otherCategorySpending,
    referenceDate: new Date(2026, 10, 30), // last day -> daysRemaining = 0
  });

  assert.strictEqual(metrics.hasOverallBudget, true);
  assert.strictEqual(metrics.overallLimit, 10000);
  assert.strictEqual(metrics.overallSpent, 7000);
  assert.strictEqual(metrics.overallRemaining, 3000);
  assert.strictEqual(metrics.overallUtilization, 70);
  assert.strictEqual(metrics.allocatedLimit, 8200);
  assert.strictEqual(metrics.unallocatedAmount, 1800);
  assert.strictEqual(metrics.allocationPct, 82);
  assert.strictEqual(metrics.budgetedSpent, 6360);
  assert.strictEqual(metrics.unbudgetedSpent, 640);
  assert(Math.abs(metrics.unbudgetedSharePct - (640 / 7000) * 100) < 0.01);
  assert.strictEqual(metrics.overCount, 1);
  assert.strictEqual(metrics.nearCount, 1);
  assert.strictEqual(metrics.onTrackCount, 2);
  assert.strictEqual(metrics.totalOverAmount, 670);
  assert.strictEqual(metrics.suggestedDailyAllowance, 0, 'daysRemaining === 0 must yield 0 without Infinity');
  assert(Number.isFinite(metrics.actualDailyAvg) && Number.isFinite(metrics.projectedMonthSpend));
})();

// 5. Status classification, filtering, sorting & color/layout helpers
assert.strictEqual(getBudgetStatusKey({ budget: 100, spent: 101, percentage: 101, exceeded: true }), 'over');
assert.strictEqual(getBudgetStatusKey({ budget: 100, spent: 80, percentage: 80, exceeded: false }), 'near');
assert.strictEqual(getBudgetStatusKey({ budget: 100, spent: 79, percentage: 79, exceeded: false }), 'track');

const sampleBudgets = [
  { id: 1, categoryName: 'Diwali', budget: 3000, spent: 3670, remaining: -670, percentage: 122.3, exceeded: true },
  { id: 2, categoryName: 'Groceries', budget: 5000, spent: 4000, remaining: 1000, percentage: 80, exceeded: false },
  { id: 3, categoryName: 'Bills', budget: 2000, spent: 500, remaining: 1500, percentage: 25, exceeded: false },
];

assert.deepStrictEqual(
  filterAndSortCategoryBudgets(sampleBudgets, { statusFilter: 'over' }).map((b) => b.id),
  [1]
);
assert.deepStrictEqual(
  filterAndSortCategoryBudgets(sampleBudgets, { searchQuery: 'groc' }).map((b) => b.id),
  [2]
);
assert.deepStrictEqual(
  filterAndSortCategoryBudgets(sampleBudgets, { sortMode: 'spent_desc' }).map((b) => b.id),
  [2, 1, 3]
);
assert.deepStrictEqual(
  filterAndSortCategoryBudgets(sampleBudgets, { sortMode: 'remaining_asc' }).map((b) => b.id),
  [1, 2, 3]
);
assert.deepStrictEqual(
  filterAndSortCategoryBudgets(sampleBudgets, { sortMode: 'name_asc' }).map((b) => b.id),
  [3, 1, 2]
);

assert.strictEqual(getReadableColor('#1F2D3D', true, '#4B7CF3'), '#94A3B8', 'Dark colors must lighten in dark mode');
assert.strictEqual(getSoftTint('#4B7CF3', false, '#EFF4FF'), 'rgba(75, 124, 243, 0.12)');

assert.deepStrictEqual(getResponsiveBudgetLayout(320, 0), {
  isCompact: true,
  isLarge: false,
  isWide: false,
  hPad: 10,
  cardPad: 12,
  cardRadius: 16,
  heroAmountSize: 23,
  tileAmountSize: 13.5,
  listBottomPad: 36,
});
assert.deepStrictEqual(getResponsiveBudgetLayout(768, 20), {
  isCompact: false,
  isLarge: true,
  isWide: true,
  hPad: 16,
  cardPad: 16,
  cardRadius: 20,
  heroAmountSize: 28,
  tileAmountSize: 15.5,
  listBottomPad: 44,
});

console.log('✓ Task 1 budgetDashboardUtils tests passed!');

// 6. Task 2 UI, Theme, Responsive Layout & Navigation Contracts on CategoryBudgetsDashboard.js
const screenPath = path.resolve(__dirname, '../src/screens/CategoryBudgetsDashboard.js');
assert(fs.existsSync(screenPath), 'src/screens/CategoryBudgetsDashboard.js must exist');
const screenContent = fs.readFileSync(screenPath, 'utf8');

const compiledScreen = babel.transformSync(screenContent, {
  presets: ['babel-preset-expo'],
  filename: screenPath,
});
assert(compiledScreen && compiledScreen.code, 'CategoryBudgetsDashboard.js must compile cleanly with Babel');

// Theme & privacy
assert(screenContent.includes('useTheme()') && screenContent.includes('isDarkMode'), 'CategoryBudgetsDashboard must support Light and Dark themes');
assert(screenContent.includes('toggleBalance') && screenContent.includes('<CurrencyText'), 'CategoryBudgetsDashboard must integrate global balance visibility toggle');
[
  '#EEF8F2',
  '#F8FCFA',
  '#FFF5F5',
  '#DCEDE4',
  '#E5F1EB',
  '#2F7355',
  '#718078',
  '#FBFDFC',
  'theme.bgApp',
].forEach((legacyToken) => {
  assert(!screenContent.includes(legacyToken), `Must remove legacy light-only token ${legacyToken}`);
});

// Responsive layout & non-truncating cards
assert(screenContent.includes('useWindowDimensions') && screenContent.includes('useSafeAreaInsets'), 'Must use useWindowDimensions and useSafeAreaInsets for responsive mobile spacing');
assert(screenContent.includes('getResponsiveBudgetLayout'), 'Must apply responsive layout helper');
assert(screenContent.includes('numberOfLines={2}'), 'Category titles must allow 2 lines instead of single-line cut-off');
assert(
  !screenContent.includes('width: "15%"') && !screenContent.includes('width: "60%"') && !screenContent.includes('width: "25%"'),
  'Must remove rigid percentage column widths in favor of flex responsive columns'
);

// Live reload, current-month insights, filters, search, sort & expandable Others
assert(screenContent.includes('useFocusEffect') && screenContent.includes('RefreshControl'), 'Must reload live current-month data on focus and pull-to-refresh');
assert(screenContent.includes('getCategories(false)'), 'Must resolve archived categories metadata via getCategories(false)');
assert(screenContent.includes('getHomeBudgets(monthKey)'), 'Must pass explicit local YYYY-MM monthKey to getHomeBudgets');
assert(screenContent.includes('buildCurrentMonthCategoryAndOtherData') && screenContent.includes('buildBudgetDashboardMetrics'), 'Must compute category/other breakdown and budget metrics from helper');
assert(screenContent.includes('CURRENT MONTH BUDGET'), 'Must display Current Month Budget hero section');
assert(screenContent.includes('STATUS_FILTERS') && screenContent.includes('SORT_MODES'), 'Must expose Over/Near/OnTrack filters and sorting');
assert(screenContent.includes('keyboardShouldPersistTaps="handled"'), 'FlatList must keep search input responsive');
assert(screenContent.includes('<ResponsiveBottomSheet'), 'Must provide category action sheet via ResponsiveBottomSheet');

// Navigation safety (Stack -> Drawer routing and Uncategorized guard)
(function test_drawer_route_navigation_and_contracts() {
  assert(
    screenContent.includes("navigation.navigate('Drawer', { screen: 'Budgets' })") ||
      screenContent.includes('navigation.navigate("Drawer", { screen: "Budgets" })'),
    'Must navigate to Drawer -> Budgets cleanly from Stack screen'
  );
  assert(
    screenContent.includes('isUncategorized') &&
      (screenContent.includes("navigation.navigate('Drawer', { screen: 'Transactions' })") ||
        screenContent.includes('navigation.navigate("Drawer", { screen: "Transactions" })')),
    'Uncategorized items without categoryId must route to Drawer -> Transactions instead of CategoriesDetails'
  );
  assert(screenContent.includes("navigation.navigate('BudgetCreate'"), 'Action sheet Edit Limit must route to BudgetCreate');
  assert(screenContent.includes("navigation.navigate('CategoriesDetails'"), 'Budgeted category cards must drill down to CategoriesDetails');
})();

// 7. Review Fix-Pass Regression Assertions
assert(
  screenContent.includes('metrics.overallRemaining < 0 || metrics.overCount > 0'),
  'Total Spent tile must switch to palette.negative whenever overCount > 0 so dark mode active count pill stays legible'
);
assert(
  screenContent.includes('Math.round(metrics.actualDailyAvg)') &&
    screenContent.includes('Math.round(metrics.suggestedDailyAllowance)') &&
    screenContent.includes('Math.round(metrics.projectedMonthSpend)'),
  'Daily pace & projected values must be rounded before compact formatting so rupees never render 3 decimal places'
);
assert(
  !screenContent.includes('metrics.overallRemaining <= 0\n                      ? palette.negative'),
  'Exact 100% spent (overallRemaining === 0) must not render Over cap in red'
);
assert(
  screenContent.includes("metrics.overallRemaining < 0\n                    ? 'Over cap'\n                    : metrics.overallRemaining === 0"),
  'Exact 100% spent must distinguish overallRemaining === 0 from overallRemaining < 0'
);
assert(
  screenContent.includes('styles.overTotalText') && screenContent.includes('numberOfLines={2}'),
  'Over-limit summary text must allow 2 lines on compact viewports'
);
assert(
  screenContent.includes('styles.budgetMeta') && screenContent.includes('adjustsFontSizeToFit'),
  'Budget meta & pace text must scale cleanly instead of clipping on 320px viewports'
);
assert(
  screenContent.includes('({ maxHeight })') && screenContent.includes('<ScrollView') && screenContent.includes('insets?.bottom || 0'),
  'Action sheet must respect maxHeight ScrollView clamping and bottom safe area inset'
);

console.log('✓ All CategoryBudgetsDashboard Redesign tests passed successfully!');
