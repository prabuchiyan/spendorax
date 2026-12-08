const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

const root = path.join(__dirname, '..');

function assertCompiles(relPath) {
  const fullPath = path.join(root, relPath);
  assert.ok(fs.existsSync(fullPath), `Expected file to exist: ${relPath}`);
  const src = fs.readFileSync(fullPath, 'utf8');
  babel.transformSync(src, {
    filename: fullPath,
    presets: ['babel-preset-expo'],
    babelrc: false,
    configFile: false,
  });
  return src;
}

console.log('Testing Loan Details Action Pages Redesign (Single Page + Common Dropdown)...');

// 1. Unit tests on pure loanActionFormUtils helpers
const utils = require('../src/utils/loanActionFormUtils');

assert.strictEqual(utils.sanitizeDecimalInput('12,34.5.6'), '1234.56');
assert.strictEqual(utils.sanitizeDecimalInput('abc'), '');

for (const type of ['payment', 'prepayment', 'receive', 'foreclose', 'lendMore', 'topUp']) {
  const meta = utils.getActionFormMeta(type);
  assert.ok(meta.title && meta.accent && meta.icon && meta.submitLabel && meta.amountLabel, `Missing meta for ${type}`);
}

// Balance previews across modes
const payPreview = utils.computeActionPreview({
  actionType: 'payment',
  currentOutstanding: 10000,
  amount: '2500',
});
assert.strictEqual(payPreview.afterBalance, 7500);
assert.ok(payPreview.label.includes('7,500'));

const zeroPreview = utils.computeActionPreview({
  actionType: 'prepayment',
  currentOutstanding: 5000,
  amount: '5000',
});
assert.strictEqual(zeroPreview.afterBalance, 0);
assert.ok(zeroPreview.label.toLowerCase().includes('closed'));

const foreclosePreview = utils.computeActionPreview({
  actionType: 'foreclose',
  currentOutstanding: 10000,
  amount: '10000',
  charges: '500',
});
assert.strictEqual(foreclosePreview.totalPayout, 10500);
assert.ok(foreclosePreview.label.includes('10,500'));

const advancePreview = utils.computeActionPreview({
  actionType: 'lendMore',
  currentOutstanding: 4000,
  amount: '1500',
});
assert.strictEqual(advancePreview.afterBalance, 5500);

// Validation parity checks
const invalidRes = utils.validateLoanActionForm({
  loanId: null,
  requireLoan: true,
  amount: '',
  sourceId: null,
  categoryId: null,
  transactionDate: '',
  actionVerb: 'payment',
});
assert.strictEqual(invalidRes.valid, false);
assert.ok(invalidRes.errors.loan && invalidRes.errors.amount && invalidRes.errors.source && invalidRes.errors.category);

const validRes = utils.validateLoanActionForm({
  loanId: 5,
  requireLoan: true,
  amount: '1200',
  sourceId: 2,
  categoryId: 3,
  transactionDate: new Date().toISOString(),
  actionVerb: 'payment',
});
assert.strictEqual(validRes.valid, true);
assert.deepStrictEqual(validRes.errors, {});

// Picker items builder for common SearchableItemPickerModal
const loanItems = utils.buildLoanPickerItems([
  { id: 10, loan_name: 'Gold Loan 1', loan_type: 'Gold', outstanding_amount: 50000 },
]);
assert.strictEqual(loanItems.length, 1);
assert.strictEqual(loanItems[0].id, 10);
assert.ok(loanItems[0].name.includes('Gold Loan 1') && loanItems[0].name.includes('50,000'));
assert.ok(loanItems[0].icon && loanItems[0].color);

// Loan overview stats & plain-language action info cards
assert.strictEqual(typeof utils.buildActionOverviewStats, 'function', 'buildActionOverviewStats must be exported');
assert.strictEqual(typeof utils.buildActionInfoHighlights, 'function', 'buildActionInfoHighlights must be exported');

const overviewStats = utils.buildActionOverviewStats({
  principal_amount: 100000,
  outstanding_amount: 40000,
  principal_paid: 60000,
  emi_amount: 5000,
  loan_direction: 'BORROWED',
  loan_type: 'Gold',
});
assert.strictEqual(overviewStats.principal, 100000);
assert.strictEqual(overviewStats.paid, 60000);
assert.strictEqual(overviewStats.outstanding, 40000);
assert.strictEqual(overviewStats.paidPct, 60);

const prepayNotesReduce = utils.buildActionInfoHighlights({
  actionType: 'prepayment',
  selectedLoan: { emi_amount: 5000, emi_day: 5 },
  reduceEMI: true,
});
assert.ok(Array.isArray(prepayNotesReduce) && prepayNotesReduce.length >= 2);
assert.ok(JSON.stringify(prepayNotesReduce).toLowerCase().includes('lower monthly emi'));

// 2. Shared full-screen shell follows TransactionForm responsive layout & common SearchableItemPickerModal dropdowns
const shellSrc = assertCompiles('src/components/LoanActionFormShell.js');
assert.ok(shellSrc.includes('SearchableItemPickerModal'), 'Shared form shell must use common SearchableItemPickerModal dropdown');
assert.ok(shellSrc.includes('MuiDateTimePicker'), 'Shared form shell must use MuiDateTimePicker');
assert.ok(shellSrc.includes('disableFutureDates'), 'Shared form shell must preserve disableFutureDates on MuiDateTimePicker');
assert.ok(shellSrc.includes('useTheme') && shellSrc.includes('isDarkMode'), 'Shared form shell must adapt cleanly to light/dark themes');
assert.ok(!shellSrc.includes('<Modal'), 'Shared form shell must not implement custom raw <Modal dropdowns');
assert.ok(
  shellSrc.includes('heroAmountCard') &&
    shellSrc.includes('groupedCard') &&
    shellSrc.includes('tapRow') &&
    shellSrc.includes('bottomActionBar'),
  'LoanActionFormShell must match TransactionForm full-width responsive hero, groupedCard tap rows, and pinned bottomActionBar'
);
assert.ok(
  shellSrc.includes('useWindowDimensions') && shellSrc.includes('isKeyboardVisible'),
  'LoanActionFormShell must adapt vertical spacing to viewport height and hide docked footer while keyboard is open'
);
assert.ok(!shellSrc.includes('twoColRow'), 'LoanActionFormShell must use full-width tapRow items so Account & Category names never truncate');
assert.ok(
  shellSrc.includes('chargesCardContainer') &&
    !shellSrc.includes('chargesInlineRow') &&
    shellSrc.includes('previewPill'),
  'Foreclosure Charges must render as a clean full-width card below the hero card with a crisp cardBg previewPill'
);
assert.ok(
  shellSrc.includes('loanOverviewCard') && shellSrc.includes('actionInfoCard'),
  'LoanActionFormShell must render rich Loan Overview KPI card and What Happens Next info card to fill screen cleanly'
);

// 3. All 4 Loan Details action screens compile, use the shared shell, keep source unselected by default, preserve service contracts, and remove raw picker boilerplate
const paymentSrc = assertCompiles('src/screens/LoanPaymentScreen.js');
assert.ok(paymentSrc.includes('LoanActionFormShell'), 'LoanPaymentScreen must use LoanActionFormShell');
assert.ok(paymentSrc.includes('recordPayment') && paymentSrc.includes('recordPrepayment') && paymentSrc.includes('reduceEMI'), 'LoanPaymentScreen must preserve EMI, Prepayment, and Receive logic');
assert.ok(!paymentSrc.includes('<Modal'), 'LoanPaymentScreen must replace custom raw Modals with common SearchableItemPickerModal');
assert.ok(!paymentSrc.includes('#F3F6FB'), 'LoanPaymentScreen must remove hardcoded light-only root background');
assert.ok(!paymentSrc.includes('setSourceId('), 'LoanPaymentScreen must leave sourceId unselected by default for user selection');

const forecloseSrc = assertCompiles('src/screens/LoanForeclosureScreen.js');
assert.ok(forecloseSrc.includes('LoanActionFormShell'), 'LoanForeclosureScreen must use LoanActionFormShell');
assert.ok(forecloseSrc.includes('forecloseLoan') && forecloseSrc.includes('foreclosureCharges'), 'LoanForeclosureScreen must preserve forecloseLoan and charges payload');
assert.ok(!forecloseSrc.includes('<Modal'), 'LoanForeclosureScreen must replace custom raw Modals');
assert.ok(!forecloseSrc.includes('#F3F6FB'), 'LoanForeclosureScreen must remove hardcoded light-only root background');
assert.ok(!forecloseSrc.includes('setSourceId('), 'LoanForeclosureScreen must leave sourceId unselected by default for user selection');

const lendMoreSrc = assertCompiles('src/screens/LendMoreScreen.js');
assert.ok(lendMoreSrc.includes('LoanActionFormShell'), 'LendMoreScreen must use LoanActionFormShell');
assert.ok(lendMoreSrc.includes('recordAdvance'), 'LendMoreScreen must preserve recordAdvance call');
assert.ok(!lendMoreSrc.includes('<Modal'), 'LendMoreScreen must replace custom raw Modals');
assert.ok(!lendMoreSrc.includes('#F3F6FB'), 'LendMoreScreen must remove hardcoded light-only root background');
assert.ok(!lendMoreSrc.includes('setSourceId('), 'LendMoreScreen must leave sourceId unselected by default for user selection');

const topUpSrc = assertCompiles('src/screens/TopUpScreen.js');
assert.ok(topUpSrc.includes('LoanActionFormShell'), 'TopUpScreen must use LoanActionFormShell');
assert.ok(topUpSrc.includes('recordTopUp'), 'TopUpScreen must preserve recordTopUp call');
assert.ok(!topUpSrc.includes('<Modal'), 'TopUpScreen must replace custom raw Modals');
assert.ok(!topUpSrc.includes('setSourceId('), 'TopUpScreen must leave sourceId unselected by default for user selection');

console.log('✓ All Loan Details Action Pages Redesign tests passed successfully!');
