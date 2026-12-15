const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

console.log('=== Testing Backup Slice Utils (TDD) ===');

const utilsPath = path.resolve(__dirname, '../src/utils/backupSliceUtils.js');

function loadUtils() {
  const source = fs.readFileSync(utilsPath, 'utf8');
  const transformed = babel.transformSync(source, {
    filename: 'backupSliceUtils.js',
    presets: ['babel-preset-expo'],
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  });
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    console,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    JSON,
    require: (reqPath) => {
      if (reqPath.startsWith('@babel/runtime')) return require(reqPath);
      throw new Error(`Unexpected require: ${reqPath}`);
    },
  };
  vm.runInNewContext(transformed.code, sandbox, { filename: 'backupSliceUtils.compiled.js' });
  return mod.exports;
}

const utils = loadUtils();

// 1. parseBackupPeriod tests
assert.deepEqual(utils.parseBackupPeriod('2026-11-05'), {
  year: '2026',
  month: 11,
  monthKey: '2026-11',
  isUndated: false,
});

assert.deepEqual(utils.parseBackupPeriod('2025-02-14 09:30:00'), {
  year: '2025',
  month: 2,
  monthKey: '2025-02',
  isUndated: false,
});

assert.deepEqual(utils.parseBackupPeriod(null), {
  year: 'Other',
  month: null,
  monthKey: 'undated',
  isUndated: true,
});

// Sample backup dataset covering 2025, 2026, undated, transfers, loans, bills, CC, smart notepads
const sampleBackup = {
  version: 4,
  timestamp: '2026-12-09T10:00:00.000Z',
  data: {
    categories: [
      { id: 1, name: 'Food', type: 'expense' },
      { id: 2, name: 'Salary', type: 'income' },
      { id: 3, name: 'UnusedCat', type: 'expense' },
    ],
    sources: [
      { id: 10, name: 'Cash', initial_balance: 500 },
      { id: 11, name: 'HDFC Bank', initial_balance: 10000 },
      { id: 12, name: 'HDFC Card', type: 'credit_card', initial_balance: 0 },
      { id: 13, name: 'UnusedWallet', initial_balance: 0 },
    ],
    credit_cards: [
      { id: 20, name: 'HDFC Millennia', source_id: 12, payment_bill_id: 30 },
      { id: 21, name: 'Unused Card', source_id: 13, payment_bill_id: null },
    ],
    bills: [
      { id: 30, name: 'HDFC Card Bill', due_date: '2025-01-05', is_recurring: 1, parent_bill_id: null, category_id: 1 },
      { id: 31, name: 'Rent', due_date: '2025-01-01', is_recurring: 1, parent_bill_id: null, category_id: 1, source_id: 11 },
      { id: 32, name: 'Rent', due_date: '2026-11-01', is_recurring: 0, parent_bill_id: 31, category_id: 1, source_id: 11, linked_transaction_id: 102 },
      { id: 33, name: 'Internet', due_date: '2025-06-15', is_recurring: 0, parent_bill_id: null, category_id: 1, source_id: 10 },
    ],
    bill_linked_transactions: [
      { id: 1, bill_id: 32, transaction_id: 102 },
      { id: 2, bill_id: 33, transaction_id: 100 },
    ],
    bill_deleted_occurrences: [
      { id: 1, parent_bill_id: 31, recurrence_occurrence_key: '2025-08', deleted_at: '2025-08-02' },
    ],
    loans: [
      { id: 40, loan_name: 'Car Loan', lender: 'SBI', loan_start_date: '2025-03-01', principal_amount: 500000 },
      { id: 41, loan_name: 'Old Loan', lender: 'Friend', loan_start_date: '2023-01-01', principal_amount: 10000 },
    ],
    loan_payments: [
      { id: 50, loan_id: 40, payment_date: '2026-11-10', payment_amount: 12000, payment_source_id: 11, payment_category_id: 1, transaction_id: 103 },
      { id: 51, loan_id: 41, payment_date: '2025-06-05', payment_amount: 2000, payment_source_id: 10, transaction_id: 100 },
    ],
    credit_card_statements: [
      { id: 60, card_id: 20, bill_id: 32, statement_date: '2026-11-20', closing_balance: 3000 },
      { id: 61, card_id: 21, statement_date: '2025-06-20', closing_balance: 1000 },
    ],
    credit_card_payments: [
      { id: 70, card_id: 20, statement_id: 60, bank_transaction_id: 104, card_transaction_id: 105, amount: 3000, payment_date: '2026-11-25', source_id: 11 },
    ],
    budgets: [
      { id: 80, category_id: 1, monthly_limit: 5000, month: '2026-11' },
      { id: 81, category_id: 1, monthly_limit: 4000, month: '2025-06' },
    ],
    category_budgets: [
      { id: 90, category_id: 1, amount: 2500, month: 11, year: 2026 },
      { id: 91, category_id: 1, amount: 2000, month: 6, year: 2025 },
    ],
    transactions: [
      { id: 100, type: 'expense', amount: 200, category_id: 1, source_id: 10, date: '2025-06-10', notes: 'Lunch' },
      { id: 101, type: 'income', amount: 50000, category_id: 2, source_id: 11, date: '2026-11-01', notes: 'Salary' },
      { id: 102, type: 'expense', amount: 15000, category_id: 1, source_id: 11, date: '2026-11-02', bill_id: 32, notes: 'Rent' },
      { id: 103, type: 'expense', amount: 12000, category_id: 1, source_id: 11, date: '2026-11-10', loan_id: 40, notes: 'EMI' },
      { id: 104, type: 'expense', amount: 3000, source_id: 11, date: '2026-11-25', transfer_group_id: 'cc_pay_1', direction: 'debit', notes: 'CC Payment' },
      { id: 105, type: 'income', amount: 3000, source_id: 12, date: '2026-12-01', transfer_group_id: 'cc_pay_1', direction: 'credit', notes: 'CC Payment' },
      { id: 106, type: 'expense', amount: 150, category_id: 1, source_id: 10, date: null, notes: 'No date tx' },
    ],
    smart_notepads: [
      { id: 200, title: 'Nov Calc', data: '[]', total_income: 100, total_expense: 50, net_total: 50 },
    ],
    notifications: [{ id: 1, type: 'DAILY_SPEND', enabled: 1 }],
    auto_backup_settings: { enabled: true, backupTime: '22:00' },
  },
};

// 2. analyzeBackupContents tests
const dbSummary = {
  months: {
    '2025-06': 1,
    '2026-11': 2,
  },
  totalTransactions: 3,
};

const analysis = utils.analyzeBackupContents(sampleBackup, dbSummary);
assert.strictEqual(analysis.totalTransactions, 7);
assert.strictEqual(analysis.years[0].year, '2026');
assert.strictEqual(analysis.years[1].year, '2025');
assert.strictEqual(analysis.years[2].year, 'Other');

const y2026 = analysis.years[0];
assert.strictEqual(y2026.transactionCount, 5); // 101, 102, 103, 104, 105
assert.strictEqual(y2026.status, 'partial');
assert.strictEqual(y2026.months.length, 2); // 2026-11 and 2026-12
const nov2026 = y2026.months.find((m) => m.monthKey === '2026-11');
assert.strictEqual(nov2026.transactionCount, 4);
assert.strictEqual(nov2026.dbTransactionCount, 2);
assert.strictEqual(nov2026.status, 'partial');

const y2025 = analysis.years[1];
assert.strictEqual(y2025.transactionCount, 1);
assert.strictEqual(y2025.status, 'synced');

assert.strictEqual(analysis.modules.smartNotepads, 1);
assert.strictEqual(analysis.modules.loans, 2);

// 3. sliceBackupForRestore - single month (2026-11) with auto-dependency resolution & transfer-pair preservation
const slicedNov = utils.sliceBackupForRestore(sampleBackup, {
  scope: 'custom',
  years: [],
  months: ['2026-11'],
  modules: {
    categories: false,
    sources: false,
    creditCards: false,
    loans: false,
    bills: false,
    budgets: true,
    smartNotepads: false,
    notifications: false,
    autoBackupSettings: false,
    transactions: true,
  },
});

// Transfer pair 104 (2026-11) & 105 (2026-12) must both be preserved!
assert.deepEqual(
  slicedNov.data.transactions.map((t) => t.id).sort((a, b) => a - b),
  [101, 102, 103, 104, 105],
  'Selected month transactions + transfer pair leg must be included'
);
// Auto-linked dependencies: categories 1 & 2 (not 3), sources 11 & 12 (not 10 or 13), loan 40 (not 41), recurring template bill 31 + bill 32 + bill 30 (from card 20), credit card 20 (not 21)
assert.deepEqual(
  slicedNov.data.categories.map((c) => c.id).sort((a, b) => a - b),
  [1, 2]
);
assert.deepEqual(
  slicedNov.data.sources.map((s) => s.id).sort((a, b) => a - b),
  [11, 12]
);
assert.deepEqual(
  slicedNov.data.loans.map((l) => l.id),
  [40]
);
assert.deepEqual(
  slicedNov.data.credit_cards.map((c) => c.id),
  [20]
);
assert.ok(slicedNov.data.bills.some((b) => b.id === 31), 'Parent recurring bill template must be included');
assert.ok(slicedNov.data.bills.some((b) => b.id === 32), 'Child bill in selected month must be included');
assert.strictEqual(slicedNov.data.bill_deleted_occurrences.length, 1, 'Deleted occurrences of included parent bill must be included');
assert.strictEqual(slicedNov.data.smart_notepads.length, 0, 'Unselected smart notepads should be excluded');
assert.strictEqual(slicedNov.data.budgets.length, 1);
assert.strictEqual(slicedNov.data.budgets[0].id, 80);
assert.strictEqual(slicedNov.data.category_budgets.length, 1);
assert.strictEqual(slicedNov.data.category_budgets[0].id, 90);
assert.strictEqual(slicedNov.data.notifications.length, 0);
assert.strictEqual(slicedNov.data.auto_backup_settings, null);

// 4. sliceBackupForRestore - Smart Notepads only
const slicedNotepads = utils.sliceBackupForRestore(sampleBackup, {
  scope: 'custom',
  years: [],
  months: [],
  modules: {
    categories: false,
    sources: false,
    creditCards: false,
    loans: false,
    bills: false,
    budgets: false,
    smartNotepads: true,
    notifications: false,
    autoBackupSettings: false,
    transactions: false,
  },
});

assert.strictEqual(slicedNotepads.data.transactions.length, 0);
assert.strictEqual(slicedNotepads.data.smart_notepads.length, 1);
assert.strictEqual(slicedNotepads.data.smart_notepads[0].id, 200);

console.log('✓ All Backup Slice Utils tests passed!');
