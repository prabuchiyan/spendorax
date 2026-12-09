const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

console.log('Testing LoanFormScreen & loanFormUtils Plain-Language Mobile Redesign...');

const utilsPath = path.resolve(__dirname, '../src/utils/loanFormUtils.js');
const screenPath = path.resolve(__dirname, '../src/screens/LoanFormScreen.js');

assert(fs.existsSync(utilsPath), 'src/utils/loanFormUtils.js must exist');
assert(fs.existsSync(screenPath), 'src/screens/LoanFormScreen.js must exist');

const utilsContent = fs.readFileSync(utilsPath, 'utf8');
const screenContent = fs.readFileSync(screenPath, 'utf8');

// 1. Babel Compilation Checks
for (const filePath of [utilsPath, screenPath]) {
  const code = fs.readFileSync(filePath, 'utf8');
  const transformed = babel.transformSync(code, {
    filename: path.basename(filePath),
    presets: ['babel-preset-expo'],
  });
  assert(transformed && transformed.code, `${path.basename(filePath)} must compile cleanly with Babel`);
}

// 2. UI, Accessibility, Dark/Light Theme & Mobile Contracts
assert(screenContent.includes('useTheme()') && screenContent.includes('isDarkMode'), 'LoanFormScreen must support light and dark mode via ThemeContext');
assert(screenContent.includes('useWindowDimensions'), 'LoanFormScreen must adapt layout dynamically via useWindowDimensions');
assert(screenContent.includes('useSafeAreaInsets'), 'LoanFormScreen must respect safe area bottom insets');
assert(!screenContent.includes('#F5F7FB'), 'LoanFormScreen must remove hardcoded light-only screen background #F5F7FB');
assert(!screenContent.includes('<Modal'), 'LoanFormScreen must use ResponsiveBottomSheet/SearchableItemPickerModal instead of hardcoded Modal sheets');
assert(screenContent.includes('ResponsiveBottomSheet'), 'LoanFormScreen must use ResponsiveBottomSheet for due day picker');
assert(screenContent.includes('SearchableItemPickerModal'), 'LoanFormScreen must use SearchableItemPickerModal for searchable pickers');
assert(
  screenContent.includes('title="Choose Type"') && !screenContent.includes('styles.typeRow'),
  'Choose Type picker must use common SearchableItemPickerModal design instead of a custom typeRow list'
);
assert(screenContent.includes('CommonBottomSheetModal'), 'LoanFormScreen must preserve CommonBottomSheetModal for delete confirmation');
assert(screenContent.includes('MuiDateTimePicker'), 'LoanFormScreen must preserve MuiDateTimePicker for custom date/time selection');
assert(screenContent.includes('loanFormUtils'), 'LoanFormScreen must use loanFormUtils pure helpers');

// Plain-language & beginner-friendly ergonomics checks
assert(
  (screenContent.includes('Took Money') || utilsContent.includes('Took Money')) &&
    (screenContent.includes('Gave Money') || utilsContent.includes('Gave Money')),
  'Must display plain-language Borrowed vs Lent options'
);
assert(screenContent.includes('Yesterday') && screenContent.includes('Today'), 'Must offer quick 1-tap Today/Yesterday date shortcuts');
assert(screenContent.includes('notes'), 'Must expose optional Notes input cleanly on the form');
assert(screenContent.includes('calculateEMI'), 'Must reuse calculateEMI helper to assist users filling EMI terms');
assert(screenContent.includes('formatCompactAmount'), 'Must format quick amount chips compactly so all 4 fit cleanly in one row');
assert(screenContent.includes('computeGridTileWidth'), 'Must compute exact symmetric tile widths for Type and Account grids');
assert(screenContent.includes('heroBanner'), 'Must render colorful top hero banner for visual clarity');
assert(
  !screenContent.includes('accountTileLabel') ||
    (screenContent.includes('accountCols = totalAccountSlots <= 1 ? 1 : 2') &&
      screenContent.includes('numberOfLines={2}')),
  'Account grid must use <= 2 columns with 2-line wrapping so source names do not cut off on mobile'
);

// 3. Pure Helper Unit Tests (loanFormUtils)
const {
  LOAN_TYPES,
  DIRECTION_META,
  pickDefaultCategoryId,
  buildSuggestedLoanTitle,
  getQuickLoanTypes,
  sortLoanTypesForDirection,
  parseLoanAmountInput,
  applyQuickAmountAdd,
  buildPlainLanguageSummary,
  validateLoanForm,
  buildLoanSubmitPayload,
  getLoanFormLayout,
  computeGridTileWidth,
} = require('../src/utils/loanFormUtils');

assert.strictEqual(LOAN_TYPES.length, 27, 'Must preserve all 27 existing LOAN_TYPES for backward compatibility');
assert(DIRECTION_META.BORROWED && DIRECTION_META.LENT, 'DIRECTION_META must define BORROWED and LENT configs');

// 3a. Smart default category selection
const sampleCategories = [
  { id: 1, name: 'Salary', type: 'income' },
  { id: 2, name: 'Money Received', type: 'income' },
  { id: 3, name: 'Food & Dining', type: 'expense' },
  { id: 4, name: 'Money Given', type: 'expense' },
  { id: 5, name: 'Loan / EMI', type: 'expense' },
];
assert.strictEqual(pickDefaultCategoryId('BORROWED', sampleCategories), 2, 'BORROWED should auto-pick Money Received');
assert.strictEqual(pickDefaultCategoryId('LENT', sampleCategories), 4, 'LENT should auto-pick Money Given');
assert.strictEqual(pickDefaultCategoryId('BORROWED', [{ id: 9, name: 'Other Income', type: 'income' }]), 9, 'Fallback to first matching type');
assert.strictEqual(pickDefaultCategoryId('LENT', []), null);

// 3b. Suggested Loan Title generation
assert.strictEqual(
  buildSuggestedLoanTitle({ direction: 'LENT', lender: 'Ravi', loanType: 'Friend' }),
  'Money to Ravi'
);
assert.strictEqual(
  buildSuggestedLoanTitle({ direction: 'BORROWED', lender: 'Ravi', loanType: 'Friend' }),
  'Loan from Ravi'
);
assert.strictEqual(
  buildSuggestedLoanTitle({ direction: 'BORROWED', lender: 'SBI Bank', loanType: 'Home' }),
  'Home Loan - SBI Bank'
);
assert.strictEqual(
  buildSuggestedLoanTitle({ direction: 'BORROWED', lender: '', loanType: 'Gold' }),
  'Gold Loan'
);
assert.strictEqual(
  buildSuggestedLoanTitle({ direction: 'LENT', lender: '', loanType: 'Other' }),
  'Money Lent'
);

// 3c. Direction-aware quick types always include legacy edited types & keep balanced grid count (6)
const lentQuick = getQuickLoanTypes('LENT', 'NBFC');
assert.strictEqual(lentQuick.length, 6, 'Quick loan types must keep 6 balanced tiles (2x3 / 3x2 grid)');
assert(lentQuick.some((t) => t.key === 'Friend'), 'LENT quick types must prioritize Friend');
assert(lentQuick.some((t) => t.key === 'NBFC'), 'Editing legacy NBFC loan must surface NBFC in quick chips');
const borrowedQuick = getQuickLoanTypes('BORROWED', 'Mortgage');
assert.strictEqual(borrowedQuick.length, 6);
assert(borrowedQuick.some((t) => t.key === 'Mortgage'), 'Editing legacy Mortgage loan must surface Mortgage in quick chips');
const sortedLent = sortLoanTypesForDirection('LENT');
assert.strictEqual(sortedLent.length, 27);
assert.strictEqual(sortedLent[0].key, 'Friend');

// Grid tile width math never overflows container
for (const w of [260, 300, 340, 400, 680]) {
  for (const cols of [2, 3, 7]) {
    const gap = 8;
    const tileW = computeGridTileWidth(w, cols, gap);
    assert(tileW > 0, `Tile width must be positive for width ${w}, cols ${cols}`);
    assert(tileW * cols + gap * (cols - 1) <= w, `Grid overflow at width ${w}, cols ${cols}`);
  }
}

// 3d. Amount parsing & quick add chips
assert.strictEqual(parseLoanAmountInput('12,500.50'), '12500.50');
assert.strictEqual(parseLoanAmountInput('abc100.25.8'), '100.25');
assert.strictEqual(applyQuickAmountAdd('', 500), '500');
assert.strictEqual(applyQuickAmountAdd('1500', 1000), '2500');

// 3e. Live plain-language summary
const summaryLent = buildPlainLanguageSummary({
  direction: 'LENT',
  amount: '5000',
  personName: 'Kumar',
  title: 'Money to Kumar',
  sourceName: 'Cash',
  dateLabel: 'Today',
  hasEmi: false,
});
assert(
  summaryLent.includes('5,000') && summaryLent.includes('Kumar') && summaryLent.includes('Cash'),
  `Plain-language summary should clearly explain action, amount, person, and account; got: ${summaryLent}`
);

// 3f. Validation compatibility (Create vs Edit)
const badCreate = validateLoanForm(
  { loan_name: '', lender: '', principal_amount: '0', interest_rate: '0', emi_amount: '' },
  { editId: null, sourceId: null, categoryId: null, resolvedTitle: '' }
);
assert(!badCreate.valid);
assert(badCreate.errors.loan_name && badCreate.errors.principal_amount && badCreate.errors.sourceId && badCreate.errors.categoryId);

const goodCreateWithAutoTitle = validateLoanForm(
  { loan_name: '', lender: 'Ravi', principal_amount: '1500', interest_rate: '0', emi_amount: '' },
  { editId: null, sourceId: 1, categoryId: 2, resolvedTitle: 'Money to Ravi' }
);
assert.strictEqual(goodCreateWithAutoTitle.valid, true, 'Create must succeed cleanly when resolvedTitle is provided');

const goodEditWithoutSourceOrCat = validateLoanForm(
  { loan_name: 'Old Home Loan', lender: 'HDFC', principal_amount: '250000', interest_rate: '8.5', emi_amount: '5000' },
  { editId: 42, sourceId: null, categoryId: null, resolvedTitle: 'Old Home Loan' }
);
assert.strictEqual(goodEditWithoutSourceOrCat.valid, true, 'Edit must succeed without requiring sourceId/categoryId');

// 3g. Payload builder preserves exact DB & loans.js semantics
const createPayload = buildLoanSubmitPayload(
  {
    loan_name: '',
    loan_type: 'Friend',
    lender: 'Ravi',
    loan_direction: 'LENT',
    principal_amount: '5000',
    interest_rate: '12',
    tenure_months: '10',
    emi_amount: '550',
    emi_day: '5',
    outstanding_amount: '',
    notes: 'For medical help',
    status: 'Active',
  },
  {
    editId: null,
    hasEmi: false,
    sourceId: 3,
    categoryId: 4,
    normalizedStartDate: '2026-12-01T10:00:00.000Z',
    resolvedTitle: 'Money to Ravi',
    outstandingEdited: false,
  }
);
assert.strictEqual(createPayload.loan_name, 'Money to Ravi');
assert.strictEqual(createPayload.loan_direction, 'LENT');
assert.strictEqual(createPayload.principal_amount, 5000);
assert.strictEqual(createPayload.original_principal_amount, 5000);
assert.strictEqual(createPayload.outstanding_amount, 5000);
assert.strictEqual(createPayload.source_id, 3);
assert.strictEqual(createPayload.category_id, 4);
assert.strictEqual(createPayload.notes, 'For medical help');
assert.strictEqual(createPayload.emi_amount, undefined, 'Create without EMI should omit emi fields');

// Edit existing Closed loan where principal increased -> reactivates to Active, zeros EMI when hasEmi=false, does not mutate input
const originalInput = Object.freeze({
  loan_name: 'Gold Loan',
  loan_type: 'Gold',
  lender: 'SBI',
  loan_direction: 'BORROWED',
  principal_amount: '15000',
  interest_rate: '9',
  tenure_months: '12',
  emi_amount: '1300',
  emi_day: '7',
  outstanding_amount: '10000',
  principal_paid: 5000,
  status: 'Closed',
  notes: '',
});
const editPayload = buildLoanSubmitPayload(originalInput, {
  editId: 99,
  hasEmi: false,
  sourceId: 1,
  categoryId: 2,
  normalizedStartDate: '2026-12-01T10:00:00.000Z',
  resolvedTitle: 'Gold Loan',
  outstandingEdited: true,
});
assert.strictEqual(editPayload.status, 'Active', 'Increasing principal above principal_paid on Closed loan must reactivate to Active');
assert.strictEqual(editPayload.interest_rate, 0);
assert.strictEqual(editPayload.tenure_months, 0);
assert.strictEqual(editPayload.emi_amount, 0);
assert.strictEqual(editPayload.emi_day, 0);
assert.strictEqual(editPayload.outstanding_amount, 10000);
assert.strictEqual(editPayload.source_id, undefined, 'Edit mode must not overwrite source_id');
assert.strictEqual(editPayload.category_id, undefined, 'Edit mode must not overwrite category_id');

// Edit unpaid loan (principal_paid=0) syncs outstanding when principal edited and outstanding wasn't customized
const editUnpaidPayload = buildLoanSubmitPayload(
  {
    loan_name: 'Bike',
    loan_type: 'Two Wheeler',
    lender: 'Dealer',
    loan_direction: 'BORROWED',
    principal_amount: '60000',
    interest_rate: '10',
    tenure_months: '24',
    emi_amount: '2750',
    emi_day: '10',
    outstanding_amount: '50000',
    principal_paid: 0,
    status: 'Active',
  },
  {
    editId: 77,
    hasEmi: true,
    normalizedStartDate: '2026-12-01T10:00:00.000Z',
    resolvedTitle: 'Bike',
    outstandingEdited: false,
  }
);
assert.strictEqual(editUnpaidPayload.outstanding_amount, 60000);
assert.strictEqual(editUnpaidPayload.interest_rate, 10);
assert.strictEqual(editUnpaidPayload.tenure_months, 24);
assert.strictEqual(editUnpaidPayload.emi_amount, 2750);
assert.strictEqual(editUnpaidPayload.emi_day, 10);

// 3h. Responsive layout metrics across widths
for (const w of [320, 375, 430, 768]) {
  const layout = getLoanFormLayout(w, 20);
  assert(layout.hPad > 0 && layout.cardPad > 0 && layout.safeBottom >= 20);
  assert(layout.amountFontSize >= 22);
}

// 4. Rules-of-Hooks & Edit Mode Transition Test (reproduces loadingLoan=true -> false transition)
async function verifyEditModeHookStability() {
  const transformedCjs = babel.transformSync(screenContent, {
    filename: 'LoanFormScreen.js',
    presets: ['babel-preset-expo'],
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  });

  // Ensure no hook call appears after any early return in LoanFormScreen
  const earlyReturnIdx = screenContent.indexOf('if (loadingLoan)');
  assert(earlyReturnIdx !== -1, 'LoanFormScreen must handle loadingLoan early return');
  const afterEarlyReturn = screenContent.slice(earlyReturnIdx);
  const hookAfterReturn = afterEarlyReturn.match(/\b(useState|useEffect|useMemo|useCallback|useLayoutEffect|useRef|useTheme|useWindowDimensions|useSafeAreaInsets)\s*\(/);
  assert(!hookAfterReturn, `Hook called after early return: ${hookAfterReturn && hookAfterReturn[0]}`);

  // Runtime execution with a strict React hook-order checker across loading -> loaded edit renders
  let hookIndex = 0;
  let isFirstRender = true;
  const hookSlots = [];
  const effects = [];

  function trackHook(kind, initFn) {
    const idx = hookIndex++;
    if (isFirstRender) {
      const slot = { kind, value: initFn() };
      hookSlots.push(slot);
      return slot;
    }
    if (idx >= hookSlots.length) {
      throw new Error('Rendered more hooks than during the previous render.');
    }
    if (hookSlots[idx].kind !== kind) {
      throw new Error(`Hook order changed at index ${idx}: expected ${hookSlots[idx].kind}, got ${kind}`);
    }
    return hookSlots[idx];
  }

  const reactMock = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    Fragment: 'Fragment',
    useState: (initial) => {
      const slot = trackHook('useState', () =>
        typeof initial === 'function' ? initial() : initial
      );
      const setter = (updater) => {
        slot.value = typeof updater === 'function' ? updater(slot.value) : updater;
      };
      return [slot.value, setter];
    },
    useRef: (initial) => trackHook('useRef', () => ({ current: initial })).value,
    useMemo: (factory, deps) => trackHook('useMemo', factory).value,
    useCallback: (fn) => trackHook('useCallback', () => fn).value,
    useEffect: (fn, deps) => {
      trackHook('useEffect', () => null);
      effects.push(fn);
    },
    useLayoutEffect: (fn, deps) => {
      trackHook('useLayoutEffect', () => null);
      effects.push(fn);
    },
  };

  const fakeLoan = {
    id: 42,
    loan_name: 'Gold Loan',
    loan_type: 'Gold',
    lender: 'SBI Bank',
    loan_direction: 'BORROWED',
    principal_amount: 50000,
    interest_rate: 9,
    loan_start_date: '2026-11-01T10:00:00.000Z',
    tenure_months: 12,
    emi_amount: 4373,
    emi_day: 5,
    outstanding_amount: 42000,
    principal_paid: 8000,
    status: 'Active',
    notes: 'Existing loan',
  };

  const sandboxModule = { exports: {} };
  const dummyComp = () => null;
  const rnStub = {
    View: 'View',
    Text: 'Text',
    TextInput: 'TextInput',
    ScrollView: 'ScrollView',
    TouchableOpacity: 'TouchableOpacity',
    ActivityIndicator: 'ActivityIndicator',
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    Platform: { OS: 'android', select: (o) => o.android ?? o.default },
    StyleSheet: { create: (s) => s },
    useWindowDimensions: () => {
      trackHook('useWindowDimensions', () => ({ width: 375, height: 780 }));
      return { width: 375, height: 780 };
    },
  };

  const sandbox = {
    module: sandboxModule,
    exports: sandboxModule.exports,
    React: reactMock,
    console,
    Promise,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    requestAnimationFrame: (cb) => cb(),
    require: (reqPath) => {
      if (reqPath === 'react') return reactMock;
      if (reqPath === 'react/jsx-runtime') {
        return { jsx: reactMock.createElement, jsxs: reactMock.createElement, Fragment: 'Fragment' };
      }
      if (reqPath === 'react-native') return rnStub;
      if (reqPath === 'react-native-safe-area-context') {
        return {
          useSafeAreaInsets: () => trackHook('useSafeAreaInsets', () => ({ top: 0, bottom: 20 })).value,
        };
      }
      if (reqPath === 'react-native-paper') return { Switch: dummyComp };
      if (reqPath === '@expo/vector-icons') return { MaterialCommunityIcons: dummyComp };
      if (reqPath === '../context/ThemeContext') {
        return {
          useTheme: () =>
            trackHook('useTheme', () => ({ isDarkMode: false, theme: {} })).value,
        };
      }
      if (reqPath.startsWith('../components/')) return dummyComp;
      if (reqPath === '../services/loanCalculations') return { calculateEMI: () => 4373 };
      if (reqPath === '../services/loans') {
        return {
          createLoan: async () => 1,
          getLoanById: async () => fakeLoan,
          updateLoan: async () => {},
          deleteLoan: async () => true,
        };
      }
      if (reqPath === '../services/sources') return { getSources: async () => [{ id: 1, name: 'Bank' }] };
      if (reqPath === '../services/categories') return { getCategories: async () => [{ id: 1, name: 'Money Received', type: 'income' }] };
      if (reqPath === '../utils/budgetDashboardUtils') {
        return { getReadableColor: (c) => c, getSoftTint: (c) => c };
      }
      if (reqPath === '../utils/numberUtils') return { formatCompactAmount: (v) => `₹${v}` };
      if (reqPath === '../utils/loanFormUtils') return require(path.resolve(__dirname, '../src/utils/loanFormUtils.js'));
      if (reqPath.startsWith('@babel/runtime')) return require(reqPath);
      throw new Error(`Unexpected require in LoanFormScreen sandbox: ${reqPath}`);
    },
  };

  vm.runInNewContext(transformedCjs.code, sandbox, { filename: 'LoanFormScreen.compiled.js' });
  const LoanFormScreen = sandboxModule.exports.default;
  const props = {
    navigation: { goBack: () => {}, popToTop: () => {}, setOptions: () => {} },
    route: { params: { id: 42 } },
  };

  // Render 1 (loadingLoan = true)
  hookIndex = 0;
  isFirstRender = true;
  const tree1 = LoanFormScreen(props);
  assert.strictEqual(tree1.type, 'View', 'Render 1 in Edit mode must show loading view');
  isFirstRender = false;

  // Flush effects (triggers getLoanById -> setLoadingLoan(false))
  for (const eff of effects) {
    eff();
  }
  await new Promise((r) => setTimeout(r, 10));

  // Render 2 (loadingLoan = false, full existing loan rendered)
  hookIndex = 0;
  const tree2 = LoanFormScreen(props);
  assert.strictEqual(tree2.type, 'KeyboardAvoidingView', 'Render 2 after loan load must render full form view');
  assert.strictEqual(hookIndex, hookSlots.length, 'Render 2 must execute exact same hook count as Render 1');
}

verifyEditModeHookStability()
  .then(() => {
    console.log('✓ All LoanForm Redesign tests passed successfully!');
  })
  .catch((err) => {
    console.error('TEST FAILED:', err);
    process.exit(1);
  });
