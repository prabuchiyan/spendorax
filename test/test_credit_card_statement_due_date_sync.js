const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

const creditCardsPath = path.resolve(__dirname, '../src/services/creditCards.js');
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

function createCreditCardHarness() {
  const storage = new Map();
  const mockLocalStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

  let notificationSyncCalls = 0;
  const emittedEvents = [];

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
  eventsMod.on('statementChanged', () => emittedEvents.push('statementChanged'));
  eventsMod.on('transactionsChanged', () => emittedEvents.push('transactionsChanged'));
  eventsMod.on('billsChanged', () => emittedEvents.push('billsChanged'));

  const billUtilsMod = loadModule(billUtilsPath, 'billUtils.js', (r) => {
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in billUtils.js: ${r}`);
  });

  const notificationStub = {
    async syncBillNotifications() {
      notificationSyncCalls += 1;
    },
  };

  const billsMod = loadModule(billsPath, 'bills.js', (r) => {
    if (r === 'react-native') return { Platform: { OS: 'web' } };
    if (r === '../database/db') return dbMod;
    if (r === './transactions') return { async createTransaction() { return 1; }, async createTransfer() { return {}; } };
    if (r === './events') return eventsMod;
    if (r === './billUtils') return billUtilsMod;
    if (r === './creditCardScheduler') return { async runCreditCardStatementScheduler() {} };
    if (r === './notificationService') return notificationStub;
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in bills.js: ${r}`);
  });

  const creditCardsMod = loadModule(creditCardsPath, 'creditCards.js', (r) => {
    if (r === 'react-native') return { Platform: { OS: 'web' } };
    if (r === '../database/db') return dbMod;
    if (r === './sources') return { async createSource() { return 1; }, async updateSource() {} };
    if (r === './transactions') return { async createTransfer() { return {}; } };
    if (r === './bills') return billsMod;
    if (r === './events') return eventsMod;
    if (r === './billUtils') return billUtilsMod;
    if (r === './creditCardScheduler') return { async runCreditCardStatementScheduler() {} };
    if (r === './notificationService') return notificationStub;
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in creditCards.js: ${r}`);
  });

  async function initTables() {
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS sources (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS bills (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS bill_linked_transactions (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS credit_cards (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS credit_card_statements (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
  }

  return {
    db: dbMod,
    creditCards: creditCardsMod,
    initTables,
    getNotificationSyncCalls: () => notificationSyncCalls,
    getEmittedEvents: () => emittedEvents,
    clearEvents: () => { emittedEvents.length = 0; },
  };
}

async function runTests() {
  console.log('Testing Credit Card Statement Due Date Sync & Linked Bill Update...');
  const h = createCreditCardHarness();
  await h.initTables();

  const srcRes = await h.db.executeSql(
    `INSERT INTO sources (name, type, initial_balance, is_active) VALUES (?,?,?,?)`,
    ['HDFC Millennia', 'credit_card', 0, 1]
  );
  const sourceId = srcRes.insertId;

  const cardRes = await h.db.executeSql(
    `INSERT INTO credit_cards (name, credit_limit, minimum_due_percent, color, status, source_id) VALUES (?,?,?,?,?,?)`,
    ['HDFC Millennia', 100000, 5, '#059669', 'active', sourceId]
  );
  const cardId = cardRes.insertId;

  const billRes = await h.db.executeSql(
    `INSERT INTO bills (name, amount, due_date, status, is_paid, notes, deleted_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`,
    ['HDFC Millennia', 11961, '2026-12-25', 'pending', 0, 'Statement 2026-12-13\n\nRecurring payment template for HDFC Millennia', null, '2026-12-13T00:00:00.000Z']
  );
  const billId = billRes.insertId;

  const stmtRes = await h.db.executeSql(
    `INSERT INTO credit_card_statements (card_id, bill_id, statement_start, statement_end, statement_date, due_date, opening_balance, purchases, refunds, fees, interest, payments, closing_balance, minimum_due, is_generated, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [cardId, billId, '2026-11-13', '2026-12-12', '2026-12-13', '2026-12-25', -0.23, 11961.23, 0, 0, 0, 0, 11961, 598.05, 1, 'generated']
  );
  const stmtId = stmtRes.insertId;

  // 1. getCreditCardStatementById exposes minimum_due_percent
  const fetched = await h.creditCards.getCreditCardStatementById(stmtId);
  assert.strictEqual(fetched.minimum_due_percent, 5, 'getCreditCardStatementById must expose card minimum_due_percent');

  // 2. Updating statement + due_date syncs credit_card_statements AND linked bill due_date + notifications
  const prevNotifCount = h.getNotificationSyncCalls();
  h.clearEvents();
  await h.creditCards.updateCreditCardStatement(stmtId, {
    opening_balance: -0.23,
    fees: 100,
    interest: 0,
    refunds: 0,
    statement_date: '2026-12-14',
    due_date: '2026-12-30',
  });

  const updatedStmtRes = await h.db.executeSql(`SELECT * FROM credit_card_statements WHERE id = ?`, [stmtId]);
  const updatedStmt = updatedStmtRes.rows.item(0);
  assert.strictEqual(updatedStmt.statement_date, '2026-12-14');
  assert.strictEqual(updatedStmt.due_date, '2026-12-30');
  assert.strictEqual(updatedStmt.opening_balance, -0.23);
  assert.strictEqual(updatedStmt.closing_balance, 12061);
  assert.strictEqual(updatedStmt.minimum_due, 603.05);
  assert.strictEqual(updatedStmt.is_generated, 0);

  const updatedBillRes = await h.db.executeSql(`SELECT * FROM bills WHERE id = ?`, [billId]);
  const updatedBill = updatedBillRes.rows.item(0);
  assert.strictEqual(updatedBill.due_date, '2026-12-30', 'Linked bill due_date must update to match statement due_date');
  assert.strictEqual(updatedBill.amount, 12061);
  assert(updatedBill.notes.includes('Statement 2026-12-14'), 'Linked bill notes must track updated statement_date');
  assert.notStrictEqual(updatedBill.updated_at, '2026-12-13T00:00:00.000Z', 'Linked bill updated_at must refresh');
  assert(h.getNotificationSyncCalls() > prevNotifCount, 'Must refresh bill notifications when statement/bill updates');
  assert(h.getEmittedEvents().includes('statementChanged') && h.getEmittedEvents().includes('billsChanged'));

  // 3. Partial update without due_date preserves existing due_date on both statement and linked bill
  await h.creditCards.updateCreditCardStatement(stmtId, {
    statement_date: '2026-12-15',
  });
  const afterPartialStmt = (await h.db.executeSql(`SELECT * FROM credit_card_statements WHERE id = ?`, [stmtId])).rows.item(0);
  const afterPartialBill = (await h.db.executeSql(`SELECT * FROM bills WHERE id = ?`, [billId])).rows.item(0);
  assert.strictEqual(afterPartialStmt.due_date, '2026-12-30', 'Partial update must preserve statement due_date');
  assert.strictEqual(afterPartialBill.due_date, '2026-12-30', 'Partial update must preserve linked bill due_date');

  // 4. Soft-deleted linked bill is not modified or resurrected
  const delBillRes = await h.db.executeSql(
    `INSERT INTO bills (name, amount, due_date, status, is_paid, notes, deleted_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`,
    ['Old Deleted Bill', 500, '2026-10-20', 'pending', 0, 'Statement 2026-10-13', '2026-10-14T00:00:00.000Z', '2026-10-14T00:00:00.000Z']
  );
  const delStmtRes = await h.db.executeSql(
    `INSERT INTO credit_card_statements (card_id, bill_id, statement_start, statement_end, statement_date, due_date, opening_balance, purchases, refunds, fees, interest, payments, closing_balance, minimum_due, is_generated, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [cardId, delBillRes.insertId, '2026-09-13', '2026-10-12', '2026-10-13', '2026-10-20', 0, 500, 0, 0, 0, 0, 500, 25, 1, 'generated']
  );
  await h.creditCards.updateCreditCardStatement(delStmtRes.insertId, {
    due_date: '2026-10-25',
  });
  const untouchedDelBill = (await h.db.executeSql(`SELECT * FROM bills WHERE id = ?`, [delBillRes.insertId])).rows.item(0);
  assert.strictEqual(untouchedDelBill.due_date, '2026-10-20', 'Soft-deleted linked bill must remain untouched');
  assert.strictEqual(untouchedDelBill.deleted_at, '2026-10-14T00:00:00.000Z');

  console.log('✓ All Credit Card Statement Due Date Sync tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
