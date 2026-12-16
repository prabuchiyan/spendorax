const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

const billsPath = path.resolve(__dirname, '../src/services/bills.js');
const billUtilsPath = path.resolve(__dirname, '../src/services/billUtils.js');
const dbPath = path.resolve(__dirname, '../src/database/db.js');
const eventsPath = path.resolve(__dirname, '../src/services/events.js');

function compileFile(filePath, filename) {
  const source = fs.readFileSync(filePath, 'utf8');
  return babel.transformSync(source, {
    filename,
    presets: ['babel-preset-expo'],
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  });
}

function createBillsHarness() {
  const storage = new Map();
  const mockLocalStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

  let nextTxId = 1000;

  function loadModule(filePath, filename, customRequire) {
    const transformed = compileFile(filePath, filename);
    const mod = { exports: {} };
    vm.runInNewContext(transformed.code, {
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
      Promise,
      RegExp,
      Error,
      Boolean,
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
      localStorage: mockLocalStorage,
      require: customRequire,
      module: mod,
      exports: mod.exports,
    });
    return mod.exports;
  }

  const dbMod = loadModule(dbPath, 'db.js', (r) => {
    if (r === 'react-native') return { Platform: { OS: 'web' } };
    if (r === 'expo-sqlite') return {};
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in db.js: ${r}`);
  });

  const eventsMod = loadModule(eventsPath, 'events.js', (r) => {
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in events.js: ${r}`);
  });

  const billUtilsMod = loadModule(billUtilsPath, 'billUtils.js', (r) => {
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in billUtils.js: ${r}`);
  });

  const transactionsStub = {
    async createTransaction(fields) {
      const id = nextTxId++;
      await dbMod.executeSql(
        `INSERT INTO transactions (id, type, amount, category_id, source_id, date, notes, bill_id) VALUES (?,?,?,?,?,?,?,?)`,
        [id, fields.type || 'expense', fields.amount, fields.category_id, fields.source_id, fields.date, fields.notes, fields.bill_id || null]
      );
      return id;
    },
    async createTransfer() {
      return { debitTransactionId: nextTxId++, creditTransactionId: nextTxId++ };
    },
  };

  const billsMod = loadModule(billsPath, 'bills.js', (r) => {
    if (r === 'react-native') return { Platform: { OS: 'web' } };
    if (r === '../database/db') return dbMod;
    if (r === './transactions') return transactionsStub;
    if (r === './events') return eventsMod;
    if (r === './billUtils') return billUtilsMod;
    if (r === './creditCardScheduler') return { async runCreditCardStatementScheduler() {} };
    if (r === './notificationService') return { async syncBillNotifications() {} };
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in bills.js: ${r}`);
  });

  async function initTables() {
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS bills (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS bill_linked_transactions (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS bill_deleted_occurrences (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS sources (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS credit_cards (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS credit_card_statements (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
  }

  function readRawTable(table) {
    return JSON.parse(mockLocalStorage.getItem('mm_db_' + table) || '[]');
  }

  function writeRawTable(table, rows) {
    mockLocalStorage.setItem('mm_db_' + table, JSON.stringify(rows));
    const maxId = rows.reduce((m, r) => Math.max(m, Number(r.id || 0)), 0);
    mockLocalStorage.setItem('mm_db_' + table + '_meta', JSON.stringify({ nextId: maxId + 1 }));
  }

  return { db: dbMod, bills: billsMod, initTables, readRawTable, writeRawTable };
}

function addMonthsYmd(baseYmd, deltaMonths) {
  const [y, m, d] = baseYmd.split('-').map(Number);
  const dt = new Date(y, m - 1 + deltaMonths, Math.min(d, 28));
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

async function testUpdateBillWithPastEndDatePrunesUnpaidChildren() {
  console.log('1. Testing updateBill setting past end date soft-deletes unpaid future children while preserving paid ones...');
  const h = createBillsHarness();
  await h.initTables();

  const now = new Date();
  const curMonthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-05`;
  const startDate = addMonthsYmd(curMonthStart, -12);
  const newEndDate = addMonthsYmd(curMonthStart, -6).slice(0, 7) + '-28';
  const paidAfterEndDate = addMonthsYmd(curMonthStart, -4); // > newEndDate, but paid!

  const templateId = await h.bills.createBill({
    name: 'Gym Subscription',
    amount: 1500,
    due_date: startDate,
    is_recurring: true,
    recurrence_type: 'MONTHLY',
    recurrence_end_date: null,
  });

  const beforeSeries = await h.bills.getBillSeries(templateId);
  const targetPaidChild = beforeSeries.find((b) => String(b.due_date).slice(0, 10) === paidAfterEndDate);
  assert(targetPaidChild, 'Expected occurrence at paidAfterEndDate before setting end date');
  await h.bills.markBillPaid(targetPaidChild.id, 1500);

  // Now shorten recurrence_end_date into the past
  await h.bills.updateBill(templateId, {
    recurrence_end_date: newEndDate,
  });

  const afterSeries = await h.bills.getBillSeries(templateId);
  const unpaidPastEnd = afterSeries.filter(
    (b) =>
      b.parent_bill_id === templateId &&
      String(b.due_date).slice(0, 10) > newEndDate &&
      Number(b.is_paid) !== 1 &&
      b.status !== 'paid'
  );
  assert.strictEqual(
    unpaidPastEnd.length,
    0,
    `Expected 0 unpaid child rows past ${newEndDate}, found: ${unpaidPastEnd.map((x) => x.due_date).join(', ')}`
  );

  const preservedPaid = afterSeries.find((b) => b.id === targetPaidChild.id);
  assert(preservedPaid && Number(preservedPaid.is_paid) === 1, 'Already-paid occurrence past end date must be preserved');
  console.log('   ✓ Passed');
}

async function testHealDuplicateBillsPrunesStalePostEndDateUnpaidChildren() {
  console.log('2. Testing healDuplicateBills prunes pre-existing unpaid occurrences past template recurrence_end_date...');
  const h = createBillsHarness();
  await h.initTables();

  const now = new Date();
  const ym = (delta) => {
    const dt = new Date(now.getFullYear(), now.getMonth() + delta, 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
  };

  const endDate = `${ym(-5)}-28`;
  h.writeRawTable('bills', [
    {
      id: 1, name: 'Magazine', amount: 300, due_date: `${ym(-8)}-05`, status: 'paid', is_paid: 1,
      is_recurring: 1, recurrence_type: 'MONTHLY', recurrence_interval: 1,
      recurrence_end_date: endDate, parent_bill_id: null, deleted_at: null,
    },
    {
      id: 2, name: 'Magazine', amount: 300, due_date: `${ym(-5)}-05`, status: 'paid', is_paid: 1,
      is_recurring: 0, parent_bill_id: 1, recurrence_occurrence_key: ym(-5), deleted_at: null,
    },
    {
      id: 3, name: 'Magazine', amount: 300, due_date: `${ym(-4)}-05`, status: 'skipped', is_paid: 0,
      is_recurring: 0, parent_bill_id: 1, recurrence_occurrence_key: ym(-4), deleted_at: null,
    },
    {
      id: 4, name: 'Magazine', amount: 300, due_date: `${ym(-1)}-05`, status: 'pending', is_paid: 0,
      is_recurring: 0, parent_bill_id: 1, recurrence_occurrence_key: ym(-1), deleted_at: null,
    },
    {
      id: 5, name: 'Magazine', amount: 300, due_date: `${ym(0)}-05`, status: 'pending', is_paid: 0,
      is_recurring: 0, parent_bill_id: 1, recurrence_occurrence_key: ym(0), deleted_at: null,
    },
  ]);

  await h.bills.healDuplicateBills();

  const rawBills = h.readRawTable('bills');
  const activeRows = rawBills.filter((r) => !r.deleted_at);
  assert.strictEqual(activeRows.some((r) => r.id === 4), false, 'Stale unpaid child past end date (id 4) must be soft-deleted');
  assert.strictEqual(activeRows.some((r) => r.id === 5), false, 'Stale current-month unpaid child past end date (id 5) must be soft-deleted');
  assert.strictEqual(activeRows.some((r) => r.id === 2), true, 'Valid paid occurrence on/before end date must remain active');
  assert.strictEqual(activeRows.some((r) => r.id === 3), true, 'Skipped historical occurrence must be preserved');
  console.log('   ✓ Passed');
}

async function testCurrentMonthPropagatesEndDateForInactiveClassification() {
  console.log('3. Testing getBillsForCurrentMonth propagates template recurrence_end_date onto ended child fallback...');
  const h = createBillsHarness();
  await h.initTables();

  const now = new Date();
  const ym = (delta) => {
    const dt = new Date(now.getFullYear(), now.getMonth() + delta, 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
  };
  const endDate = `${ym(-2)}-28`;

  h.writeRawTable('bills', [
    {
      id: 1, name: 'Course EMI', amount: 2500, due_date: `${ym(-4)}-10`, status: 'paid', is_paid: 1,
      is_recurring: 1, recurrence_type: 'MONTHLY', recurrence_interval: 1,
      recurrence_end_date: endDate, parent_bill_id: null, deleted_at: null,
    },
    {
      id: 2, name: 'Course EMI', amount: 2500, due_date: `${ym(-2)}-10`, status: 'paid', is_paid: 1,
      is_recurring: 0, recurrence_type: null, recurrence_end_date: null,
      parent_bill_id: 1, recurrence_occurrence_key: ym(-2), deleted_at: null,
    },
  ]);

  const currentBills = await h.bills.getBillsForCurrentMonth();
  const emiCard = currentBills.find((b) => b.name === 'Course EMI');
  assert(emiCard, 'Ended series card should still resolve cleanly in list data');
  assert.strictEqual(
    emiCard.recurrence_end_date,
    endDate,
    `Expected template recurrence_end_date (${endDate}) on returned series item so BillsScreen moves it to Inactive`
  );
  console.log('   ✓ Passed');
}

async function testClearingEndDateLaterResumesGenerationCleanly() {
  console.log('4. Testing clearing recurrence_end_date later cleanly resumes generation without deletion tombstones blocking...');
  const h = createBillsHarness();
  await h.initTables();

  const now = new Date();
  const curMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-05`;
  const startDate = addMonthsYmd(curMonth, -4);
  const shortEndDate = addMonthsYmd(curMonth, -2).slice(0, 7) + '-28';

  const templateId = await h.bills.createBill({
    name: 'Cloud Hosting',
    amount: 800,
    due_date: startDate,
    is_recurring: true,
    recurrence_type: 'MONTHLY',
    recurrence_end_date: null,
  });

  await h.bills.updateBill(templateId, { recurrence_end_date: shortEndDate });
  const deletedMarkers = h.readRawTable('bill_deleted_occurrences');
  assert.strictEqual(deletedMarkers.length, 0, 'End-date pruning should not insert permanent user-deletion tombstones');

  await h.bills.updateBill(templateId, { recurrence_end_date: null });
  const resumedSeries = await h.bills.getBillSeries(templateId);
  const hasCurrentMonth = resumedSeries.some(
    (b) => String(b.due_date).slice(0, 7) === curMonth.slice(0, 7)
  );
  assert.strictEqual(hasCurrentMonth, true, 'Current month should regenerate once recurrence_end_date is cleared');
  console.log('   ✓ Passed');
}

(async () => {
  try {
    await testUpdateBillWithPastEndDatePrunesUnpaidChildren();
    await testHealDuplicateBillsPrunesStalePostEndDateUnpaidChildren();
    await testCurrentMonthPropagatesEndDateForInactiveClassification();
    await testClearingEndDateLaterResumesGenerationCleanly();
    console.log('\n✓ All past end-date cleanup & inactive handling tests passed!');
  } catch (err) {
    console.error('\n✗ Test failed:', err);
    process.exit(1);
  }
})();
