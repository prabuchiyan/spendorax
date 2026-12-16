const assert = require('assert');
const fs = require('fs');
const path = require('path');

console.log('Testing Bill Mark Paid / Pay Now vs Link Eligibility Rules...');

const billUtilsPath = path.resolve(__dirname, '../src/services/billUtils.js');
const billCardPath = path.resolve(__dirname, '../src/components/BillCard.js');
const billsScreenPath = path.resolve(__dirname, '../src/screens/BillsScreen.js');
const billDetailPath = path.resolve(__dirname, '../src/screens/BillDetailScreen.js');
const linkModalPath = path.resolve(__dirname, '../src/components/LinkTransactionModal.js');

const billUtilsSrc = fs.readFileSync(billUtilsPath, 'utf8');
assert(
  billUtilsSrc.includes('export function canBillBeMarkedPaid'),
  'billUtils.js must export canBillBeMarkedPaid'
);

// Extract and evaluate pure ES module functions from billUtils.js without external bundler
const babel = require('@babel/core');
const transformed = babel.transformSync(billUtilsSrc, {
  filename: billUtilsPath,
  presets: ['@babel/preset-env'],
});
const mod = { exports: {} };
const fn = new Function('exports', 'module', 'require', transformed.code);
fn(mod.exports, mod, require);

const { canBillBeMarkedPaid, BILL_STATUS } = mod.exports;
assert.strictEqual(typeof canBillBeMarkedPaid, 'function', 'canBillBeMarkedPaid must be a function');

// Fixed reference "today": 2026-12-15 (mid December 2026)
const nowDec2026 = new Date(2026, 11, 15, 12, 0, 0);

console.log('1. Testing MONTHLY & one-time bills...');
assert.strictEqual(
  canBillBeMarkedPaid({ due_date: '2026-12-01', recurrence_type: 'MONTHLY', status: 'pending' }, { now: nowDec2026 }),
  true,
  'Current month bill must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid({ due_date: '2026-11-05', recurrence_type: 'MONTHLY', status: 'overdue' }, { now: nowDec2026 }),
  true,
  'Last month bill (prior monthly cycle) must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid({ due_date: '2027-01-12', recurrence_type: 'MONTHLY', status: 'pending' }, { now: nowDec2026 }),
  true,
  'Future month bill must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid({ due_date: '2027-05-01', is_recurring: 0, status: 'pending' }, { now: nowDec2026 }),
  true,
  'Future one-time bill must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid({ due_date: '2026-10-01', recurrence_type: 'MONTHLY', status: 'overdue' }, { now: nowDec2026 }),
  false,
  '2 months old monthly bill must NOT be payable (Link only)'
);
assert.strictEqual(
  canBillBeMarkedPaid({ due_date: '2020-06-12', recurrence_type: 'MONTHLY', status: 'overdue' }, { now: nowDec2026 }),
  false,
  'Historical 2020 overdue bill must NOT be payable (Link only)'
);
assert.strictEqual(
  canBillBeMarkedPaid({ due_date: '2026-10-01', is_recurring: 0, status: 'overdue' }, { now: nowDec2026 }),
  false,
  'Older one-time bill before last month must NOT be payable (Link only)'
);
assert.strictEqual(
  canBillBeMarkedPaid({ due_date: null, is_recurring: 0, status: 'pending' }, { now: nowDec2026 }),
  true,
  'One-time bill without due_date should still allow Mark as Paid'
);

console.log('2. Testing BI_MONTHLY & QUARTERLY prior-cycle handling...');
// Even bi-monthly: Dec-Jan (current), Oct-Nov (prior cycle), Aug-Sep (older)
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2026-12-01', status: 'pending' },
    { recurrenceType: 'BI_MONTHLY', anchorDate: '2018-04-01', now: nowDec2026 }
  ),
  true,
  'Current BI_MONTHLY cycle must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2026-10-01', status: 'overdue' },
    { recurrenceType: 'BI_MONTHLY', anchorDate: '2018-04-01', now: nowDec2026 }
  ),
  true,
  'Immediately previous BI_MONTHLY cycle (Oct-Nov) must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2026-08-01', status: 'overdue' },
    { recurrenceType: 'BI_MONTHLY', anchorDate: '2018-04-01', now: nowDec2026 }
  ),
  false,
  'Older BI_MONTHLY cycle (Aug-Sep) must NOT be payable (Link only)'
);

// Odd bi-monthly: Nov-Dec (current), Sep-Oct (prior cycle), Jul-Aug (older)
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2026-09-01', _templateRecurrenceType: 'BI_MONTHLY', _templateAnchorDate: '2026-01-01', status: 'overdue' },
    { now: nowDec2026 }
  ),
  true,
  'Immediately previous odd BI_MONTHLY cycle (Sep-Oct) via child template metadata must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2026-07-01', _templateRecurrenceType: 'BI_MONTHLY', _templateAnchorDate: '2026-01-01', status: 'overdue' },
    { now: nowDec2026 }
  ),
  false,
  'Older odd BI_MONTHLY cycle (Jul-Aug) must NOT be payable (Link only)'
);

// Quarterly: Oct-Dec (current Q4), Jul-Sep (prior Q3), Apr-Jun (older Q2), Jan-Mar 2027 (future Q1)
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2026-07-01', status: 'overdue' },
    { recurrenceType: 'QUARTERLY', anchorDate: '2025-01-01', now: nowDec2026 }
  ),
  true,
  'Prior QUARTERLY cycle (Q3 Jul-Sep) must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2026-04-01', status: 'overdue' },
    { recurrenceType: 'QUARTERLY', anchorDate: '2025-01-01', now: nowDec2026 }
  ),
  false,
  'Older QUARTERLY cycle (Q2 Apr-Jun) must NOT be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2027-01-01', status: 'pending' },
    { recurrenceType: 'QUARTERLY', anchorDate: '2025-01-01', now: nowDec2026 }
  ),
  true,
  'Future QUARTERLY cycle must be payable'
);

console.log('3. Testing YEARLY & settled/skipped bills...');
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2026-02-15', recurrence_type: 'YEARLY', status: 'overdue' },
    { now: nowDec2026 }
  ),
  true,
  'Current-year YEARLY bill must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2025-02-15', recurrence_type: 'YEARLY', status: 'overdue' },
    { now: nowDec2026 }
  ),
  true,
  'Immediately previous YEARLY cycle (2025) must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2027-02-15', recurrence_type: 'YEARLY', status: 'pending' },
    { now: nowDec2026 }
  ),
  true,
  'Future-year YEARLY bill must be payable'
);
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2024-02-15', recurrence_type: 'YEARLY', status: 'overdue' },
    { now: nowDec2026 }
  ),
  false,
  'Older YEARLY bill (2024) must NOT be payable (Link only)'
);
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2026-12-01', recurrence_type: 'MONTHLY', status: BILL_STATUS.PAID, is_paid: 1 },
    { now: nowDec2026 }
  ),
  false,
  'Already paid bill must return false'
);
assert.strictEqual(
  canBillBeMarkedPaid(
    { due_date: '2026-12-01', recurrence_type: 'MONTHLY', status: BILL_STATUS.SKIPPED },
    { now: nowDec2026 }
  ),
  false,
  'Skipped bill must return false'
);

console.log('4. Verifying UI wiring across BillCard, BillsScreen, BillDetailScreen & LinkTransactionModal...');
assert(fs.existsSync(linkModalPath), 'Shared LinkTransactionModal.js component must exist');
const billCardSrc = fs.readFileSync(billCardPath, 'utf8');
const billsScreenSrc = fs.readFileSync(billsScreenPath, 'utf8');
const billDetailSrc = fs.readFileSync(billDetailPath, 'utf8');

assert(billCardSrc.includes('canBillBeMarkedPaid'), 'BillCard must check canBillBeMarkedPaid');
assert(billCardSrc.includes('onLink') && billCardSrc.includes('Link'), 'BillCard must render Link action when Pay Now is disabled');
assert(billsScreenSrc.includes('canBillBeMarkedPaid'), 'BillsScreen action sheet must check canBillBeMarkedPaid');
assert(billsScreenSrc.includes('LinkTransactionModal') && billsScreenSrc.includes('linkAdditionalTransaction'), 'BillsScreen must support linking transactions directly');
assert(billDetailSrc.includes('canBillBeMarkedPaid'), 'BillDetailScreen must use canBillBeMarkedPaid for isPayable');
assert(!billDetailSrc.includes('if (dueDate.getFullYear() > now.getFullYear()) return false;'), 'BillDetailScreen must allow future bills to be marked as paid');

console.log('5. Testing end-to-end bills service -> preferred occurrence -> canBillBeMarkedPaid metadata flow...');
(async () => {
  const vm = require('vm');
  const billsPath = path.resolve(__dirname, '../src/services/bills.js');
  const dbPath = path.resolve(__dirname, '../src/database/db.js');
  const eventsPath = path.resolve(__dirname, '../src/services/events.js');

  const storage = new Map();
  const mockLocalStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

  function compileAndLoad(filePath, filename, customRequire) {
    const code = babel.transformSync(fs.readFileSync(filePath, 'utf8'), {
      filename,
      presets: ['babel-preset-expo'],
      plugins: ['@babel/plugin-transform-modules-commonjs'],
    }).code;
    const m = { exports: {} };
    vm.runInNewContext(code, {
      console, Date, Math, Number, String, Array, Object, Map, Set, JSON, Promise, RegExp, Error, Boolean,
      parseInt, parseFloat, isNaN, isFinite,
      localStorage: mockLocalStorage,
      require: customRequire,
      module: m,
      exports: m.exports,
    });
    return m.exports;
  }

  const dbMod = compileAndLoad(dbPath, 'db.js', (r) => {
    if (r === 'react-native') return { Platform: { OS: 'web' } };
    if (r === 'expo-sqlite') return {};
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in db.js: ${r}`);
  });
  const eventsMod = compileAndLoad(eventsPath, 'events.js', (r) => {
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in events.js: ${r}`);
  });
  const billUtilsLoaded = compileAndLoad(billUtilsPath, 'billUtils.js', (r) => {
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in billUtils.js: ${r}`);
  });
  const billsMod = compileAndLoad(billsPath, 'bills.js', (r) => {
    if (r === 'react-native') return { Platform: { OS: 'web' } };
    if (r === '../database/db') return dbMod;
    if (r === './transactions') return { async createTransaction() { return 1; }, async createTransfer() { return { debitTransactionId: 1 }; } };
    if (r === './events') return eventsMod;
    if (r === './billUtils') return billUtilsLoaded;
    if (r === './creditCardScheduler') return { async runCreditCardStatementScheduler() {} };
    if (r === './notificationService') return { async syncBillNotifications() {} };
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in bills.js: ${r}`);
  });

  for (const t of ['bills', 'bill_linked_transactions', 'bill_deleted_occurrences', 'transactions', 'categories', 'sources', 'credit_cards', 'credit_card_statements']) {
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS ${t} (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
  }

  const realToday = new Date();
  const pad2 = (n) => String(n).padStart(2, '0');
  const curY = realToday.getFullYear();
  const curM = realToday.getMonth() + 1;
  const fiveMonthsAgo = new Date(curY, curM - 1 - 5, 1);
  const halfYearlyDueStr = `${fiveMonthsAgo.getFullYear()}-${pad2(fiveMonthsAgo.getMonth() + 1)}-01`;
  const oldAnchor = new Date(fiveMonthsAgo.getFullYear() - 1, fiveMonthsAgo.getMonth(), 1);
  const oldAnchorStr = `${oldAnchor.getFullYear()}-${pad2(oldAnchor.getMonth() + 1)}-01`;

  const seedBills = [
    { id: 100, name: 'Service Tata Tiago Car', amount: 10000, due_date: oldAnchorStr, is_recurring: 1, recurrence_type: 'HALF_YEARLY', recurrence_interval: 1, is_paid: 0, status: 'pending', parent_bill_id: null },
    { id: 101, name: 'Service Tata Tiago Car', amount: 10000, due_date: oldAnchorStr, is_recurring: 0, recurrence_type: null, recurrence_interval: 1, is_paid: 1, status: 'paid', parent_bill_id: 100, recurrence_occurrence_key: oldAnchorStr.slice(0, 7) },
    { id: 102, name: 'Service Tata Tiago Car', amount: 10000, due_date: halfYearlyDueStr, is_recurring: 0, recurrence_type: null, recurrence_interval: 1, is_paid: 0, status: 'overdue', parent_bill_id: 100, recurrence_occurrence_key: halfYearlyDueStr.slice(0, 7) },
    { id: 200, name: 'Pdkt Shop Electricity Bill', amount: 1500, due_date: '2018-10-12', is_recurring: 1, recurrence_type: 'BI_MONTHLY', recurrence_interval: 1, is_paid: 0, status: 'pending', parent_bill_id: null },
    { id: 201, name: 'Pdkt Shop Electricity Bill', amount: 1500, due_date: '2018-10-12', is_recurring: 0, recurrence_type: null, recurrence_interval: 1, is_paid: 0, status: 'overdue', parent_bill_id: 200, recurrence_occurrence_key: '2018-10' },
  ];
  mockLocalStorage.setItem('mm_db_bills', JSON.stringify(seedBills));
  mockLocalStorage.setItem('mm_db_bills_meta', JSON.stringify({ nextId: 202 }));

  const monthRows = await billsMod.getBillsForCurrentMonth({ status: 'all' });
  const carRow = monthRows.find((b) => b.name === 'Service Tata Tiago Car');
  assert(carRow, 'HALF_YEARLY overdue bill in active cycle must be returned by getBillsForCurrentMonth');
  assert.strictEqual(
    carRow._templateRecurrenceType,
    'HALF_YEARLY',
    'getBillsForCurrentMonth must attach _templateRecurrenceType onto child rows'
  );

  const seriesMap = await billsMod.getBillSeriesMultiple([100, 200]);
  const carPref = mod.exports.getPreferredBillOccurrence(carRow, seriesMap[100]);
  const mergedCar = {
    ...carRow,
    ...carPref,
    _templateRecurrenceType: carPref._templateRecurrenceType || carRow._templateRecurrenceType || carRow.recurrence_type,
    _templateAnchorDate: carPref._templateAnchorDate || carRow._templateAnchorDate || carRow.due_date,
  };
  assert.strictEqual(
    canBillBeMarkedPaid(mergedCar),
    true,
    'HALF_YEARLY bill before next cycle generation must allow Mark as Paid / Pay Now'
  );

  const elecRow = monthRows.find((b) => b.name === 'Pdkt Shop Electricity Bill' && String(b.due_date).startsWith('2018'));
  if (elecRow) {
    assert.strictEqual(
      canBillBeMarkedPaid(elecRow),
      false,
      'Old 2018 overdue occurrence must return false (Link only)'
    );
  }

  console.log('✓ All Bill Mark Paid / Pay Now vs Link Eligibility tests passed!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
