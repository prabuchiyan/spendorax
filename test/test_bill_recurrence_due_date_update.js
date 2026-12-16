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

  function makeContext(customRequire) {
    return {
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
    };
  }

  function loadModule(filePath, filename, customRequire) {
    const transformed = compileFile(filePath, filename);
    const mod = { exports: {} };
    vm.runInNewContext(transformed.code, {
      ...makeContext(customRequire),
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

  return { db: dbMod, bills: billsMod, billUtils: billUtilsMod, initTables, readRawTable, writeRawTable };
}

function formatYmd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function testBiMonthly2018DueDateUpdateDoesNotDuplicatePaidBills() {
  console.log('1. Testing BI_MONTHLY 2018 bill due date update (1st -> 12th) does not duplicate earlier paid/skipped cycles...');
  const h = createBillsHarness();
  await h.initTables();

  const templateId = await h.bills.createBill({
    name: 'Pdkt Shop Electricity Bill',
    amount: 1200,
    due_date: '2018-04-01',
    is_recurring: 1,
    recurrence_type: 'BI_MONTHLY',
    recurrence_interval: 1,
    category_id: 1,
    source_id: 1,
  });

  // Mark template + all cycles prior to current month as paid or skipped
  const now = new Date();
  const curMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const allRows = h.readRawTable('bills');
  const priorRows = allRows.filter((b) => String(b.due_date).slice(0, 7) < curMonthPrefix);
  assert(priorRows.length >= 40, `Expected 40+ historical BI_MONTHLY rows since 2018, got ${priorRows.length}`);

  for (let i = 0; i < priorRows.length; i++) {
    if (i < 6) {
      await h.bills.skipBill(priorRows[i].id);
    } else {
      await h.bills.markBillPaid(priorRows[i].id, { source_id: 1, date: priorRows[i].due_date });
    }
  }

  // Simulate user removing/not yet creating current month OR having current month pending
  const beforeCount = h.readRawTable('bills').filter((b) => !b.deleted_at).length;

  // User updates due_date from 1st to 12th (e.g. 2018-04-01 -> 2018-04-12)
  await h.bills.updateBill(templateId, {
    name: 'Pdkt Shop Electricity Bill',
    amount: 1200,
    due_date: '2018-04-12',
    is_recurring: true,
    recurrence_type: 'BI_MONTHLY',
    recurrence_interval: 1,
  });

  const afterRows = h.readRawTable('bills').filter((b) => !b.deleted_at);
  assert.strictEqual(
    afterRows.length,
    beforeCount,
    `Expected NO duplicate bills after updating due_date to 12th; before=${beforeCount}, after=${afterRows.length}`
  );

  // Also verify every prior paid bill remained paid and no new unpaid row was created in its month
  const unpaidPrior = afterRows.filter(
    (b) =>
      String(b.due_date).slice(0, 7) < curMonthPrefix &&
      b.status !== 'paid' &&
      b.status !== 'skipped' &&
      Number(b.is_paid) !== 1
  );
  assert.strictEqual(
    unpaidPrior.length,
    0,
    `Expected 0 unpaid prior occurrences after edit, found ${unpaidPrior.length}: ${JSON.stringify(unpaidPrior.slice(0, 3))}`
  );
  console.log('   ✓ Passed');
}

async function testBiMonthlyCurrentMonthUnpaidUpdatedInPlaceWithoutDuplicate() {
  console.log('2. Testing current-month unpaid BI_MONTHLY bill updates due_date to 12th cleanly without duplicates...');
  const h = createBillsHarness();
  await h.initTables();

  const now = new Date();
  const curMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  // Choose start month in 2018 with same even/odd parity as current month so current month has an occurrence
  const startMonth = (now.getMonth() + 1) % 2 === 0 ? '02' : '01';
  const startDue = `2018-${startMonth}-01`;
  const updatedStartDue = `2018-${startMonth}-12`;

  const templateId = await h.bills.createBill({
    name: 'Parity Bi-Monthly Electricity',
    amount: 950,
    due_date: startDue,
    is_recurring: 1,
    recurrence_type: 'BI_MONTHLY',
    recurrence_interval: 1,
  });

  const beforeRows = h.readRawTable('bills').filter((b) => !b.deleted_at);
  for (const r of beforeRows) {
    if (String(r.due_date).slice(0, 7) < curMonthPrefix) {
      await h.bills.markBillPaid(r.id, { source_id: 1, date: r.due_date });
    }
  }

  const curMonthBefore = beforeRows.filter((b) => String(b.due_date).slice(0, 7) === curMonthPrefix);
  assert.strictEqual(curMonthBefore.length, 1, 'Expected 1 occurrence in current month before edit');

  await h.bills.updateBill(templateId, {
    due_date: updatedStartDue,
    is_recurring: true,
    recurrence_type: 'BI_MONTHLY',
    recurrence_interval: 1,
  });

  const afterRows = h.readRawTable('bills').filter((b) => !b.deleted_at);
  assert.strictEqual(afterRows.length, beforeRows.length, 'Total bill count must remain identical');

  const curMonthAfter = afterRows.filter((b) => String(b.due_date).slice(0, 7) === curMonthPrefix);
  assert.strictEqual(curMonthAfter.length, 1, 'Current month must have exactly 1 occurrence (no duplicate)');
  assert.strictEqual(curMonthAfter[0].due_date, `${curMonthPrefix}-12`, 'Current month unpaid occurrence should reflect new 12th due date');
  console.log('   ✓ Passed');
}

async function testHealLegacyBiMonthlyDuplicatesIncludingMovedCycleDates() {
  console.log('3. Testing healDuplicateBills cleans up legacy bi_monthly:YYYY-MM-01:1 vs bi_monthly:YYYY-MM-12:1 duplicates...');
  const h = createBillsHarness();
  await h.initTables();

  h.writeRawTable('bills', [
    {
      id: 252,
      name: 'Pdkt Shop Electricity Bill',
      amount: 1000,
      due_date: '2018-04-12',
      status: 'paid',
      is_paid: 1,
      is_recurring: 1,
      recurrence_type: 'BI_MONTHLY',
      recurrence_interval: 1,
      recurrence_effective_date: '2018-04-12',
      parent_bill_id: null,
      linked_transaction_id: 5001,
      deleted_at: null,
    },
    {
      id: 253,
      name: 'Pdkt Shop Electricity Bill',
      amount: 1000,
      due_date: '2018-06-01',
      status: 'skipped',
      is_paid: 0,
      is_recurring: 0,
      parent_bill_id: 252,
      recurrence_occurrence_key: 'bi_monthly:2018-06-01:1',
      deleted_at: null,
    },
    // Buggy duplicate for skipped 2018-06 cycle
    {
      id: 400,
      name: 'Pdkt Shop Electricity Bill',
      amount: 1000,
      due_date: '2018-06-12',
      status: 'overdue',
      is_paid: 0,
      is_recurring: 0,
      parent_bill_id: 252,
      recurrence_occurrence_key: 'bi_monthly:2018-06-12:1',
      deleted_at: null,
    },
    // Original paid occurrence whose due_date was adjusted from Apr to May (key stays 2026-04)
    {
      id: 300,
      name: 'Pdkt Shop Electricity Bill',
      amount: 1000,
      due_date: '2026-05-01',
      status: 'paid',
      is_paid: 1,
      is_recurring: 0,
      parent_bill_id: 252,
      recurrence_occurrence_key: 'bi_monthly:2026-04-01:1',
      linked_transaction_id: 5002,
      deleted_at: null,
    },
    // Buggy duplicate for 2026-04 cycle
    {
      id: 401,
      name: 'Pdkt Shop Electricity Bill',
      amount: 1000,
      due_date: '2026-04-12',
      status: 'overdue',
      is_paid: 0,
      is_recurring: 0,
      parent_bill_id: 252,
      recurrence_occurrence_key: 'bi_monthly:2026-04-12:1',
      deleted_at: null,
    },
    // Original paid 2026-10 occurrence
    {
      id: 303,
      name: 'Pdkt Shop Electricity Bill',
      amount: 1000,
      due_date: '2026-10-01',
      status: 'paid',
      is_paid: 1,
      is_recurring: 0,
      parent_bill_id: 252,
      recurrence_occurrence_key: 'bi_monthly:2026-10-01:1',
      linked_transaction_id: 5003,
      deleted_at: null,
    },
    // Buggy duplicate for 2026-10 cycle
    {
      id: 402,
      name: 'Pdkt Shop Electricity Bill',
      amount: 1000,
      due_date: '2026-10-12',
      status: 'overdue',
      is_paid: 0,
      is_recurring: 0,
      parent_bill_id: 252,
      recurrence_occurrence_key: 'bi_monthly:2026-10-12:1',
      deleted_at: null,
    },
  ]);

  h.writeRawTable('transactions', [
    { id: 5001, type: 'expense', amount: 1000, date: '2018-04-01' },
    { id: 5002, type: 'expense', amount: 1000, date: '2026-05-01' },
    { id: 5003, type: 'expense', amount: 1000, date: '2026-10-01' },
  ]);
  h.writeRawTable('bill_linked_transactions', [
    { id: 1, bill_id: 252, transaction_id: 5001 },
    { id: 2, bill_id: 300, transaction_id: 5002 },
    { id: 3, bill_id: 303, transaction_id: 5003 },
  ]);

  await h.bills.healDuplicateBills();

  const surviving = h.readRawTable('bills').filter((b) => !b.deleted_at);
  const survivingIds = surviving.map((b) => b.id).sort((a, b) => a - b);
  assert.deepStrictEqual(
    survivingIds,
    [252, 253, 300, 303],
    `Expected buggy duplicates 400, 401, 402 to be soft-deleted; surviving IDs=${JSON.stringify(survivingIds)}`
  );
  console.log('   ✓ Passed');
}

async function testUpdateTemplateDueDateToCurrentYearPreservesOriginalPaidCycleAndDoesNotBackfill() {
  console.log('4. Testing updating template due_date to current month/year preserves original paid occurrence and resets template payment...');
  const h = createBillsHarness();
  await h.initTables();

  const now = new Date();
  const curMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const cur12 = `${curMonthPrefix}-12`;

  h.writeRawTable('bills', [
    {
      id: 305,
      name: 'Pdkt Ground Floor Electricity Bill',
      amount: 800,
      due_date: '2017-01-01',
      status: 'paid',
      is_paid: 1,
      paid_at: '2017-01-05T10:00:00.000Z',
      is_recurring: 1,
      recurrence_type: 'BI_MONTHLY',
      recurrence_interval: 1,
      parent_bill_id: null,
      linked_transaction_id: 61,
      deleted_at: null,
    },
    {
      id: 364,
      name: 'Pdkt Ground Floor Electricity Bill',
      amount: 800,
      due_date: '2026-09-01',
      status: 'paid',
      is_paid: 1,
      paid_at: '2026-09-05T10:00:00.000Z',
      is_recurring: 0,
      parent_bill_id: 305,
      recurrence_occurrence_key: 'bi_monthly:2026-09-01:1',
      linked_transaction_id: 62,
      deleted_at: null,
    },
  ]);
  h.writeRawTable('transactions', [
    { id: 61, type: 'expense', amount: 800, date: '2017-01-05' },
    { id: 62, type: 'expense', amount: 800, date: '2026-09-05' },
  ]);
  h.writeRawTable('bill_linked_transactions', [
    { id: 1, bill_id: 305, transaction_id: 61 },
    { id: 2, bill_id: 364, transaction_id: 62 },
  ]);

  await h.bills.updateBill(305, {
    due_date: cur12,
    is_recurring: true,
    recurrence_type: 'BI_MONTHLY',
    recurrence_interval: 1,
  });

  const rows = h.readRawTable('bills').filter((b) => !b.deleted_at);
  const templateRow = rows.find((b) => b.id === 305);
  assert.strictEqual(templateRow.due_date, cur12);
  assert.strictEqual(Number(templateRow.is_paid), 0, 'Template moved to new cycle must NOT inherit 2017 paid status');
  assert.notStrictEqual(templateRow.status, 'paid', 'Template moved to new cycle must NOT be marked paid');

  const preserved2017 = rows.find((b) => b.id !== 305 && String(b.due_date).slice(0, 7) === '2017-01');
  assert(preserved2017, 'Original 2017-01 paid occurrence must be preserved as a child row');
  assert.strictEqual(Number(preserved2017.is_paid), 1, 'Preserved 2017-01 occurrence must remain paid');

  // Ensure no historical unpaid backfill bills were inserted between 2017 and cur12
  const unpaidPast = rows.filter(
    (b) => String(b.due_date).slice(0, 10) < cur12 && Number(b.is_paid) !== 1 && b.status !== 'paid'
  );
  assert.strictEqual(unpaidPast.length, 0, `Expected 0 unpaid historical bills, found ${unpaidPast.length}`);
  console.log('   ✓ Passed');
}

async function testShiftedParityOnEstablishedSeriesDoesNotBackfillHistory() {
  console.log('5. Testing shifting 2018 start month parity (2018-04-01 -> 2018-05-12) on established series does not backfill 2018-2026...');
  const h = createBillsHarness();
  await h.initTables();

  const templateId = await h.bills.createBill({
    name: 'Parity Shift Bill',
    amount: 500,
    due_date: '2018-04-01',
    is_recurring: 1,
    recurrence_type: 'BI_MONTHLY',
    recurrence_interval: 1,
  });

  const allBefore = h.readRawTable('bills').filter((b) => !b.deleted_at);
  for (const r of allBefore) {
    await h.bills.markBillPaid(r.id, { source_id: 1, date: r.due_date });
  }

  await h.bills.updateBill(templateId, {
    due_date: '2018-05-12',
    is_recurring: true,
    recurrence_type: 'BI_MONTHLY',
    recurrence_interval: 1,
  });

  const afterRows = h.readRawTable('bills').filter((b) => !b.deleted_at && b.parent_bill_id === templateId);
  const newUnpaidHistorical = afterRows.filter(
    (b) => Number(b.is_paid) !== 1 && b.status !== 'paid' && String(b.due_date).slice(0, 4) < '2026'
  );
  assert.strictEqual(
    newUnpaidHistorical.length,
    0,
    `Shifting start month on established series must not backfill past years, found ${newUnpaidHistorical.length}`
  );

  const series = await h.bills.getBillSeries(templateId);
  const unpaidInSeries = series.filter((b) => Number(b.is_paid) !== 1 && b.status !== 'paid' && String(b.due_date).slice(0, 4) < '2026');
  assert.strictEqual(unpaidInSeries.length, 0, 'getBillSeries must not expose unpaid anchor template as 2018 overdue bill');

  const currentMonthBills = await h.bills.getBillsForCurrentMonth({});
  const overdueInCurrentMonth = currentMonthBills.filter((b) => b.status === 'overdue');
  assert.strictEqual(overdueInCurrentMonth.length, 0, 'getBillsForCurrentMonth must not report 2018 anchor as overdue');
  console.log('   ✓ Passed');
}

async function testQuarterlyHalfYearlyAndDeletedPreservationAndYearlyAfterMonthly() {
  console.log('6. Testing QUARTERLY, HALF_YEARLY, deleted exclusion preservation, and MONTHLY->YEARLY safety...');
  const h = createBillsHarness();
  await h.initTables();

  // 6a. QUARTERLY 2022-01-01 -> 2022-01-12
  const qId = await h.bills.createBill({
    name: 'Quarterly Water',
    amount: 400,
    due_date: '2022-01-01',
    is_recurring: 1,
    recurrence_type: 'QUARTERLY',
    recurrence_interval: 1,
  });
  const qBefore = h.readRawTable('bills').filter((b) => (b.id === qId || b.parent_bill_id === qId) && !b.deleted_at);
  for (const r of qBefore) await h.bills.markBillPaid(r.id, { source_id: 1, date: r.due_date });

  await h.bills.updateBill(qId, {
    due_date: '2022-01-12',
    is_recurring: true,
    recurrence_type: 'QUARTERLY',
    recurrence_interval: 1,
  });
  const qAfter = h.readRawTable('bills').filter((b) => (b.id === qId || b.parent_bill_id === qId) && !b.deleted_at);
  assert.strictEqual(qAfter.length, qBefore.length, 'QUARTERLY update must not duplicate paid cycles');

  // 6b. HALF_YEARLY 2022-01-01 -> 2022-01-12
  const hyId = await h.bills.createBill({
    name: 'Car Service',
    amount: 5000,
    due_date: '2022-01-01',
    is_recurring: 1,
    recurrence_type: 'HALF_YEARLY',
    recurrence_interval: 1,
  });
  const hyBefore = h.readRawTable('bills').filter((b) => (b.id === hyId || b.parent_bill_id === hyId) && !b.deleted_at);
  for (const r of hyBefore) await h.bills.markBillPaid(r.id, { source_id: 1, date: r.due_date });

  await h.bills.updateBill(hyId, {
    due_date: '2022-01-12',
    is_recurring: true,
    recurrence_type: 'HALF_YEARLY',
    recurrence_interval: 1,
  });
  const hyAfter = h.readRawTable('bills').filter((b) => (b.id === hyId || b.parent_bill_id === hyId) && !b.deleted_at);
  assert.strictEqual(hyAfter.length, hyBefore.length, 'HALF_YEARLY update must not duplicate paid cycles');

  // 6c. MONTHLY with intentionally deleted occurrence in 2024-05 stays deleted when due_date changes 1st -> 12th
  const mId = await h.bills.createBill({
    name: 'Monthly Internet',
    amount: 700,
    due_date: '2023-01-01',
    is_recurring: 1,
    recurrence_type: 'MONTHLY',
    recurrence_interval: 1,
  });
  const m202405 = h.readRawTable('bills').find((b) => b.parent_bill_id === mId && b.due_date === '2024-05-01');
  assert(m202405, 'Expected 2024-05-01 monthly occurrence');
  await h.bills.softDeleteBillOccurrence(m202405.id, false, m202405.due_date);

  await h.bills.updateBill(mId, {
    due_date: '2023-01-12',
    is_recurring: true,
    recurrence_type: 'MONTHLY',
    recurrence_interval: 1,
  });
  const resurrected = h.readRawTable('bills').find(
    (b) => b.parent_bill_id === mId && !b.deleted_at && String(b.due_date).slice(0, 7) === '2024-05'
  );
  assert.strictEqual(resurrected, undefined, 'Deleted 2024-05 occurrence must NOT be resurrected when changing due day');

  // 6d. MONTHLY converted to YEARLY keeps historical monthly children distinct
  const yId = 900;
  const existingBills = h.readRawTable('bills');
  existingBills.push(
    { id: yId, name: 'Post Office', amount: 1500, due_date: '2024-04-01', is_recurring: 1, recurrence_type: 'yearly', recurrence_interval: 1, recurrence_effective_date: '2026-08-21', status: 'paid', is_paid: 1, parent_bill_id: null, deleted_at: null },
    { id: 901, name: 'Post Office', amount: 1500, due_date: '2026-03-01', is_recurring: 0, parent_bill_id: yId, recurrence_occurrence_key: '2026-03', status: 'overdue', is_paid: 0, deleted_at: null },
    { id: 902, name: 'Post Office', amount: 1500, due_date: '2026-05-01', is_recurring: 0, parent_bill_id: yId, recurrence_occurrence_key: '2026-05', status: 'overdue', is_paid: 0, deleted_at: null },
    { id: 903, name: 'Post Office', amount: 1500, due_date: '2026-06-01', is_recurring: 0, parent_bill_id: yId, recurrence_occurrence_key: '2026-06', status: 'overdue', is_paid: 0, deleted_at: null }
  );
  h.writeRawTable('bills', existingBills);
  await h.bills.healDuplicateBills();
  const postOfficeRemaining = h.readRawTable('bills').filter((b) => b.parent_bill_id === yId && !b.deleted_at);
  assert.strictEqual(postOfficeRemaining.length, 3, 'healDuplicateBills must not collapse historical monthly children of a yearly-converted template');

  console.log('   ✓ Passed');
}

async function testRunRecurringSchedulerCreatesNextOccurrenceWithoutReferenceError() {
  console.log('7. Testing runRecurringScheduler creates next upcoming occurrence within 7 days with valid key...');
  const h = createBillsHarness();
  await h.initTables();

  const targetDate = new Date();
  targetDate.setDate(targetDate.getDate() + 3); // 3 days from today -> within 7-day window
  const targetStr = formatYmd(targetDate);
  const twoMonthsEarlier = h.billUtils.addRecurrence
    ? new Date(targetDate.getFullYear(), targetDate.getMonth() - 2, targetDate.getDate())
    : new Date(targetDate);
  const startStr = formatYmd(twoMonthsEarlier);

  const tid = await h.bills.createBill({
    name: 'Upcoming Bi-Monthly Test',
    amount: 300,
    due_date: startStr,
    is_recurring: 1,
    recurrence_type: 'BI_MONTHLY',
    recurrence_interval: 1,
  });

  // Remove the target occurrence if backfillBillOccurrences already created it in current month
  const rows = h.readRawTable('bills').filter((b) => !(b.parent_bill_id === tid && String(b.due_date).slice(0, 7) === targetStr.slice(0, 7)));
  h.writeRawTable('bills', rows);

  await h.bills.runRecurringScheduler();

  const created = h.readRawTable('bills').find((b) => b.parent_bill_id === tid && !b.deleted_at && b.due_date === targetStr);
  assert(created, `Expected runRecurringScheduler to create upcoming occurrence ${targetStr}`);
  assert.strictEqual(created.recurrence_occurrence_key, targetStr.slice(0, 7), 'Created occurrence must have normalized YYYY-MM recurrence_occurrence_key');
  console.log('   ✓ Passed');
}

(async () => {
  try {
    await testBiMonthly2018DueDateUpdateDoesNotDuplicatePaidBills();
    await testBiMonthlyCurrentMonthUnpaidUpdatedInPlaceWithoutDuplicate();
    await testHealLegacyBiMonthlyDuplicatesIncludingMovedCycleDates();
    await testUpdateTemplateDueDateToCurrentYearPreservesOriginalPaidCycleAndDoesNotBackfill();
    await testShiftedParityOnEstablishedSeriesDoesNotBackfillHistory();
    await testQuarterlyHalfYearlyAndDeletedPreservationAndYearlyAfterMonthly();
    await testRunRecurringSchedulerCreatesNextOccurrenceWithoutReferenceError();
    console.log('\n✓ All bill recurrence & due-date update tests passed!');
  } catch (err) {
    console.error('\n✗ Test failed:', err);
    process.exit(1);
  }
})();
