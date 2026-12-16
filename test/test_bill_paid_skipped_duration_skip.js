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

function monthYm(offsetMonths) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offsetMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function testPaidOccurrenceMovedWithinBiMonthlyDurationPreventsNewBillInDuration() {
  console.log('1. Testing paid BI_MONTHLY occurrence shifted to 2nd month of duration prevents creating duplicate in 1st month...');
  const h = createBillsHarness();
  await h.initTables();

  const curYm = monthYm(0); // 1st month of current bi-monthly duration
  const nextYm = monthYm(1); // 2nd month of current bi-monthly duration
  const startYm = monthYm(-4);

  h.writeRawTable('bills', [
    {
      id: 1, name: 'Water Tax', amount: 1500, due_date: `${startYm}-01`, status: 'paid', is_paid: 1,
      is_recurring: 1, recurrence_type: 'BI_MONTHLY', recurrence_interval: 1,
      recurrence_effective_date: `${startYm}-01`, parent_bill_id: null, deleted_at: null,
    },
    {
      id: 2, name: 'Water Tax', amount: 1500, due_date: `${monthYm(-2)}-01`, status: 'paid', is_paid: 1,
      is_recurring: 0, parent_bill_id: 1, recurrence_occurrence_key: monthYm(-2), deleted_at: null,
    },
    // Current duration's occurrence was edited to next month (still inside the same 2-month window) and marked PAID!
    {
      id: 3, name: 'Water Tax', amount: 1500, due_date: `${nextYm}-05`, status: 'paid', is_paid: 1,
      is_recurring: 0, parent_bill_id: 1, recurrence_occurrence_key: nextYm, deleted_at: null,
    },
  ]);

  await h.bills.backfillBillOccurrences(1);
  await h.bills.getBillsForCurrentMonth();
  await h.bills.runRecurringScheduler();

  const activeChildren = h.readRawTable('bills').filter((b) => b.parent_bill_id === 1 && !b.deleted_at);
  assert.strictEqual(
    activeChildren.length,
    2,
    `Must NOT create a duplicate child for ${curYm} when ${nextYm}-05 in same duration is paid (found ${activeChildren.length})`
  );
  console.log('   ✓ Passed');
}

async function testSkippedOccurrenceWithinDurationPreventsNewBillCreation() {
  console.log('2. Testing skipped occurrence in same duration prevents backfill / scheduler / current-month from recreating...');
  const h = createBillsHarness();
  await h.initTables();

  const curYm = monthYm(0);
  const nextYm = monthYm(1);
  const startYm = monthYm(-2);

  h.writeRawTable('bills', [
    {
      id: 1, name: 'Club Maintenance', amount: 2200, due_date: `${startYm}-01`, status: 'paid', is_paid: 1,
      is_recurring: 1, recurrence_type: 'BI_MONTHLY', recurrence_interval: 1,
      recurrence_effective_date: `${startYm}-01`, parent_bill_id: null, deleted_at: null,
    },
    // Occurrence for current duration moved to nextYm-08 and SKIPPED, with no recurrence_occurrence_key
    {
      id: 2, name: 'Club Maintenance', amount: 2200, due_date: `${nextYm}-08`, status: 'skipped', is_paid: 0,
      is_recurring: 0, parent_bill_id: 1, recurrence_occurrence_key: null, deleted_at: null,
    },
  ]);

  await h.bills.backfillBillOccurrences(1);
  const currentList = await h.bills.getBillsForCurrentMonth();
  await h.bills.runRecurringScheduler();

  const activeChildren = h.readRawTable('bills').filter((b) => b.parent_bill_id === 1 && !b.deleted_at);
  assert.strictEqual(
    activeChildren.length,
    1,
    `Must NOT create a new bill for ${curYm} when ${nextYm}-08 in the same duration is skipped (found ${activeChildren.length})`
  );
  const clubItem = currentList.find((b) => b.name === 'Club Maintenance');
  assert(clubItem && clubItem.status === 'skipped', 'Current-month view must reflect the skipped occurrence instead of generating a pending duplicate');
  console.log('   ✓ Passed');
}

async function testHealDuplicateBillsSkipsPendingDuplicateInPaidOrSkippedDurationAndPreservesRuleHistory() {
  console.log('3. Testing healDuplicateBills soft-deletes unpaid duplicate in same paid/skipped duration while preserving pre-effective history...');
  const h = createBillsHarness();
  await h.initTables();

  const curYm = monthYm(0);
  const nextYm = monthYm(1);
  const prevYm = monthYm(-1);
  const startYm = monthYm(-4);

  h.writeRawTable('bills', [
    {
      id: 1, name: 'Quarterly Tax', amount: 3000, due_date: `${startYm}-01`, status: 'paid', is_paid: 1,
      is_recurring: 1, recurrence_type: 'QUARTERLY', recurrence_interval: 1,
      recurrence_effective_date: `${curYm}-01`, parent_bill_id: null, deleted_at: null,
    },
    // Legitimate old MONTHLY paid bill BEFORE recurrence_effective_date (must be preserved!)
    {
      id: 2, name: 'Quarterly Tax', amount: 1000, due_date: `${prevYm}-01`, status: 'paid', is_paid: 1,
      is_recurring: 0, parent_bill_id: 1, recurrence_occurrence_key: prevYm, deleted_at: null,
    },
    // Skipped occurrence in current duration
    {
      id: 3, name: 'Quarterly Tax', amount: 3000, due_date: `${curYm}-12`, status: 'skipped', is_paid: 0,
      is_recurring: 0, parent_bill_id: 1, recurrence_occurrence_key: curYm, deleted_at: null,
    },
    // Duplicate pending occurrence in same duration (e.g., created in nextYm before key normalization)
    {
      id: 4, name: 'Quarterly Tax', amount: 3000, due_date: `${nextYm}-01`, status: 'pending', is_paid: 0,
      is_recurring: 0, parent_bill_id: 1, recurrence_occurrence_key: nextYm, deleted_at: null,
    },
  ]);

  await h.bills.healDuplicateBills();

  const activeRows = h.readRawTable('bills').filter((b) => !b.deleted_at);
  assert.strictEqual(activeRows.some((r) => r.id === 2), true, 'Pre-effective history (id 2) must be preserved');
  assert.strictEqual(activeRows.some((r) => r.id === 3), true, 'Skipped occurrence in duration (id 3) must win');
  assert.strictEqual(activeRows.some((r) => r.id === 4), false, 'Unpaid duplicate in same duration (id 4) must be soft-deleted');
  console.log('   ✓ Passed');
}

(async () => {
  try {
    await testPaidOccurrenceMovedWithinBiMonthlyDurationPreventsNewBillInDuration();
    await testSkippedOccurrenceWithinDurationPreventsNewBillCreation();
    await testHealDuplicateBillsSkipsPendingDuplicateInPaidOrSkippedDurationAndPreservesRuleHistory();
    console.log('\n✓ All paid/skipped duration duplicate-prevention tests passed!');
  } catch (err) {
    console.error('\n✗ Test failed:', err);
    process.exit(1);
  }
})();
