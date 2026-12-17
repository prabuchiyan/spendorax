const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

const root = path.resolve(__dirname, '..');

function createHarness() {
  const storage = new Map();
  const mockLocalStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

  const cache = new Map();

  function loadModule(relPath) {
    const absPath = path.resolve(root, relPath);
    if (cache.has(absPath)) return cache.get(absPath).exports;

    const source = fs.readFileSync(absPath, 'utf8');
    const transformed = babel.transformSync(source, {
      filename: absPath,
      presets: ['babel-preset-expo'],
      plugins: ['@babel/plugin-transform-modules-commonjs'],
    });

    const mod = { exports: {} };
    cache.set(absPath, mod);

    const customRequire = (req) => {
      if (req === 'react-native') {
        return { Platform: { OS: 'web' }, Alert: { alert() {} } };
      }
      if (req === 'expo-sqlite') return {};
      if (req === 'expo-notifications') return { scheduleNotificationAsync: async () => {} };
      if (req.startsWith('@babel/runtime')) return require(req);
      if (req.endsWith('notificationService') || req.endsWith('notifications')) {
        return {
          async syncBillNotifications() {},
          async isNotificationEnabled() { return false; },
        };
      }
      if (req.endsWith('/sources') || req === './sources') {
        return {
          async createSource({ name, type, initial_balance = 0 }) {
            const db = loadModule('src/database/db.js');
            const res = await db.executeSql(
              `INSERT INTO sources (name, type, initial_balance, is_active, created_at) VALUES (?,?,?,?,?)`,
              [name, type, initial_balance, 1, new Date().toISOString()]
            );
            return res.insertId;
          },
          async updateSource() {},
        };
      }
      if (req.endsWith('/transactions') || req === './transactions') {
        return {
          async createTransaction({ type, amount, category_id, source_id, date, notes, bill_id }) {
            const db = loadModule('src/database/db.js');
            const res = await db.executeSql(
              `INSERT INTO transactions (type, amount, category_id, source_id, date, notes, bill_id, is_counted, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
              [type, amount, category_id || null, source_id, date, notes || null, bill_id || null, 1, new Date().toISOString()]
            );
            return res.insertId;
          },
          async createTransfer({ fromAccount, toAccount, amount, note, date }) {
            const db = loadModule('src/database/db.js');
            const debit = await db.executeSql(
              `INSERT INTO transactions (type, amount, source_id, date, notes, is_transfer, transfer_group_id, created_at) VALUES (?,?,?,?,?,?,?,?)`,
              ['expense', amount, fromAccount, date, note || '', 1, `grp_${Date.now()}`, new Date().toISOString()]
            );
            const credit = await db.executeSql(
              `INSERT INTO transactions (type, amount, source_id, date, notes, is_transfer, transfer_group_id, created_at) VALUES (?,?,?,?,?,?,?,?)`,
              ['income', amount, toAccount, date, note || '', 1, `grp_${Date.now()}`, new Date().toISOString()]
            );
            return { debitTransactionId: debit.insertId, creditTransactionId: credit.insertId };
          },
        };
      }
      if (req.startsWith('.')) {
        const resolved = path.resolve(path.dirname(absPath), req);
        const candidates = [resolved, `${resolved}.js`, `${resolved}.ts`];
        const found = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
        if (found) {
          return loadModule(path.relative(root, found));
        }
      }
      throw new Error(`Unexpected require in ${relPath}: ${req}`);
    };

    const ctx = {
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
    };

    vm.runInNewContext(transformed.code, ctx);
    return mod.exports;
  }

  const db = loadModule('src/database/db.js');
  const bills = loadModule('src/services/bills.js');
  const creditCards = loadModule('src/services/creditCards.js');
  const scheduler = loadModule('src/services/creditCardScheduler.js');

  async function initTables() {
    await db.executeSql(`CREATE TABLE IF NOT EXISTS sources (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await db.executeSql(`CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await db.executeSql(`CREATE TABLE IF NOT EXISTS bills (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await db.executeSql(`CREATE TABLE IF NOT EXISTS bill_linked_transactions (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await db.executeSql(`CREATE TABLE IF NOT EXISTS bill_deleted_occurrences (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await db.executeSql(`CREATE TABLE IF NOT EXISTS credit_cards (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await db.executeSql(`CREATE TABLE IF NOT EXISTS credit_card_statements (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    await db.executeSql(`CREATE TABLE IF NOT EXISTS credit_card_payments (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
  }

  function activeChildBills(paymentBillId) {
    const rows = JSON.parse(mockLocalStorage.getItem('mm_db_bills') || '[]');
    return rows.filter(
      (b) => Number(b.parent_bill_id) === Number(paymentBillId) && !b.deleted_at
    );
  }

  function cardStatements(cardId) {
    const rows = JSON.parse(mockLocalStorage.getItem('mm_db_credit_card_statements') || '[]');
    return rows
      .filter((s) => Number(s.card_id) === Number(cardId))
      .sort((a, b) => String(a.statement_date || '').localeCompare(String(b.statement_date || '')));
  }

  return {
    db,
    bills,
    creditCards,
    scheduler,
    initTables,
    activeChildBills,
    cardStatements,
  };
}

async function seedCardAndTemplate(h, { name, statementDay, dueAfterDays, txDatesAndAmounts }) {
  const srcRes = await h.db.executeSql(
    `INSERT INTO sources (name, type, initial_balance, is_active, created_at) VALUES (?,?,?,?,?)`,
    [name, 'credit_card', 0, 1, '2025-01-01T00:00:00.000Z']
  );
  const sourceId = srcRes.insertId;

  const tplRes = await h.db.executeSql(
    `INSERT INTO bills (name, amount, due_date, status, is_recurring, recurrence_type, recurrence_interval, source_id, notes, is_paid, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      name,
      0,
      `2025-12-${String(dueAfterDays).padStart(2, '0')}`,
      'pending',
      1,
      'monthly',
      1,
      sourceId,
      `Recurring payment template for ${name}`,
      0,
      '2025-10-01T00:00:00.000Z',
      '2025-10-01T00:00:00.000Z',
    ]
  );
  const paymentBillId = tplRes.insertId;

  const cardRes = await h.db.executeSql(
    `INSERT INTO credit_cards (name, credit_limit, statement_day, due_after_days, minimum_due_percent, interest_rate_percent, color, status, source_id, payment_bill_id, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [name, 100000, statementDay, dueAfterDays, 5, 0, '#059669', 'active', sourceId, paymentBillId, '2025-10-01T00:00:00.000Z', '2025-10-01T00:00:00.000Z']
  );
  const cardId = cardRes.insertId;

  for (const tx of txDatesAndAmounts) {
    await h.db.executeSql(
      `INSERT INTO transactions (type, amount, source_id, date, notes, is_counted, created_at) VALUES (?,?,?,?,?,?,?)`,
      [tx.type || 'expense', tx.amount, sourceId, tx.date, tx.notes || 'Purchase', 1, '2025-10-01T00:00:00.000Z']
    );
  }

  return { cardId, sourceId, paymentBillId };
}

async function runTests() {
  console.log('Testing Credit Card Statement Edit Duplicate-Bill Prevention & Cycle Chaining...');

  // ── 1. Editing statement_date + due_date must NOT create duplicate bill or statement on scheduler run ──
  {
    const h = createHarness();
    await h.initTables();
    const { cardId, paymentBillId } = await seedCardAndTemplate(h, {
      name: 'SBI Card',
      statementDay: 13,
      dueAfterDays: 20,
      txDatesAndAmounts: [{ date: '2025-10-20', amount: 2500 }],
    });

    await h.scheduler.runCreditCardStatementScheduler({ cardIds: [cardId] });
    const initialStmts = h.cardStatements(cardId);
    assert.strictEqual(initialStmts.length, 1, 'Baseline Nov statement should be generated once');
    const novStmt = initialStmts[0];
    assert.strictEqual(novStmt.statement_date, '2025-11-13');
    assert.strictEqual(novStmt.statement_start, '2025-10-13');
    assert.strictEqual(novStmt.statement_end, '2025-11-12');
    assert.strictEqual(h.activeChildBills(paymentBillId).length, 1);

    await h.creditCards.updateCreditCardStatement(novStmt.id, {
      statement_date: '2025-11-15',
      due_date: '2025-12-06',
    });

    // Re-running scheduler and recurring bill maintenance (just like navigating back to Statements/Bills)
    await h.scheduler.runCreditCardStatementScheduler({ cardIds: [cardId] });
    await h.bills.healDuplicateBills();
    await h.bills.runRecurringScheduler();

    const afterStmts = h.cardStatements(cardId);
    const afterBills = h.activeChildBills(paymentBillId);
    assert.strictEqual(afterStmts.length, 1, 'Editing statement_date & due_date must NOT create a duplicate statement');
    assert.strictEqual(afterBills.length, 1, 'Editing statement_date & due_date must NOT create a duplicate bill');
    assert.strictEqual(afterStmts[0].id, novStmt.id);
    assert.strictEqual(afterStmts[0].statement_date, '2025-11-15', 'Edited statement_date must be preserved');
    assert.strictEqual(afterStmts[0].statement_end, '2025-11-14', 'statement_end must auto-update to statement_date - 1 day');
    assert.strictEqual(afterStmts[0].due_date, '2025-12-06', 'Edited due_date must be preserved');
    assert.strictEqual(afterBills[0].id, novStmt.bill_id);
    assert.strictEqual(afterBills[0].due_date, '2025-12-06');
  }

  // ── 2. Month-boundary statement_date & due_date edits must not duplicate or soft-delete bills ──
  {
    const h = createHarness();
    await h.initTables();
    const { cardId, paymentBillId } = await seedCardAndTemplate(h, {
      name: 'Month Boundary Card',
      statementDay: 1,
      dueAfterDays: 20,
      txDatesAndAmounts: [
        { date: '2025-10-15', amount: 1200 },
        { date: '2025-11-15', amount: 1800 },
      ],
    });

    await h.scheduler.runCreditCardStatementScheduler({ cardIds: [cardId] });
    const stmtsBefore = h.cardStatements(cardId);
    assert.strictEqual(stmtsBefore.length, 2);
    const decStmt = stmtsBefore[1]; // 2025-12-01 (period 2025-11-01..2025-11-30)

    // Move Dec statement_date back across month boundary to 2025-11-29 (now Nov 1 and Nov 29 share YYYY-MM)
    // and move due_date into same month (2025-12-20, or same month as another statement)
    await h.creditCards.updateCreditCardStatement(decStmt.id, {
      statement_date: '2025-11-29',
      due_date: '2025-12-20',
    });

    await h.scheduler.runCreditCardStatementScheduler({ cardIds: [cardId] });
    await h.bills.healDuplicateBills();
    await h.bills.runRecurringScheduler();

    const stmtsAfter = h.cardStatements(cardId);
    const billsAfter = h.activeChildBills(paymentBillId);
    assert.strictEqual(stmtsAfter.length, 2, 'Cross-month statement_date edit must keep exactly 2 statements');
    assert.strictEqual(billsAfter.length, 2, 'Cross-month edit must keep both statement bills active');

    const editedDec = stmtsAfter.find((s) => Number(s.id) === Number(decStmt.id));
    assert.strictEqual(editedDec.statement_date, '2025-11-29');
    assert.strictEqual(editedDec.statement_end, '2025-11-28');
    assert.strictEqual(editedDec.due_date, '2025-12-20');
  }

  // ── 3. Updating statement start/end updates BOTH existing & next-to-be-generated cycle start = end + 1 day ──
  {
    const h = createHarness();
    await h.initTables();
    const { cardId, paymentBillId } = await seedCardAndTemplate(h, {
      name: 'Chain Test Card',
      statementDay: 13,
      dueAfterDays: 20,
      txDatesAndAmounts: [
        { date: '2025-10-20', amount: 1000 }, // Nov cycle
        { date: '2025-11-14', amount: 500 },  // Moves from Dec -> Nov when Nov ends 2025-11-15
        { date: '2025-11-25', amount: 800 },  // Stays in Dec cycle
        { date: '2025-12-18', amount: 300 },  // Moves from Jan -> Dec if Dec ends 2025-12-19
        { date: '2025-12-25', amount: 400 },  // Stays in Jan cycle starting 2025-12-20
      ],
    });

    await h.scheduler.runCreditCardStatementScheduler({ cardIds: [cardId] });
    const initial = h.cardStatements(cardId);
    assert.strictEqual(initial.length, 3, 'Should have Nov 2025, Dec 2025, Jan 2026 statements');
    const [nov, dec, jan] = initial;
    assert.strictEqual(nov.purchases, 1000);
    assert.strictEqual(dec.purchases, 1300);
    assert.strictEqual(jan.purchases, 700);

    // Edit Nov statement: statement_date 2025-11-13 -> 2025-11-16 (end -> 2025-11-15)
    await h.creditCards.updateCreditCardStatement(nov.id, {
      statement_date: '2025-11-16',
      due_date: '2025-12-06',
    });

    const afterNovEdit = h.cardStatements(cardId);
    assert.strictEqual(afterNovEdit.length, 3);
    assert.strictEqual(h.activeChildBills(paymentBillId).length, 3);

    const nov1 = afterNovEdit.find((s) => s.id === nov.id);
    const dec1 = afterNovEdit.find((s) => s.id === dec.id);
    assert.strictEqual(nov1.statement_end, '2025-11-15');
    assert.strictEqual(nov1.purchases, 1500, 'Nov cycle must include 2025-11-14 purchase');
    assert.strictEqual(dec1.statement_start, '2025-11-16', 'Next cycle (Dec) must start on next day of Nov end date');
    assert.strictEqual(dec1.statement_end, '2025-12-12', 'Next cycle (Dec) end date stays on regular statement_day - 1');
    assert.strictEqual(dec1.statement_date, '2025-12-13', 'Next cycle (Dec) statement date stays on regular statement_day');
    assert.strictEqual(dec1.purchases, 800, 'Dec cycle must NOT double-count 2025-11-14 purchase');

    // Now explicitly edit Dec start/end dates too and check Jan updates to end + 1
    await h.creditCards.updateCreditCardStatement(dec.id, {
      statement_start: '2025-11-16',
      statement_end: '2025-12-19',
      statement_date: '2025-12-20',
      due_date: '2026-01-10',
    });

    const afterDecEdit = h.cardStatements(cardId);
    assert.strictEqual(afterDecEdit.length, 3);
    assert.strictEqual(h.activeChildBills(paymentBillId).length, 3);
    const dec2 = afterDecEdit.find((s) => s.id === dec.id);
    const jan2 = afterDecEdit.find((s) => s.id === jan.id);
    assert.strictEqual(dec2.statement_end, '2025-12-19');
    assert.strictEqual(dec2.purchases, 1100, 'Dec must include 800 + 300 from 2025-12-18');
    assert.strictEqual(jan2.statement_start, '2025-12-20', 'Jan cycle must start on next day of Dec end date');
    assert.strictEqual(jan2.purchases, 400, 'Jan must exclude 2025-12-18 moved to Dec');

    // Re-run regenerateCreditCardStatement on edited Nov — must keep edited dates & Dec start date
    await h.scheduler.regenerateCreditCardStatement(nov.id);
    const afterRegen = h.cardStatements(cardId);
    assert.strictEqual(afterRegen.length, 3);
    assert.strictEqual(afterRegen.find((s) => s.id === nov.id).statement_end, '2025-11-15');
    assert.strictEqual(afterRegen.find((s) => s.id === dec.id).statement_start, '2025-11-16');
  }

  // ── 4. Paid statement date edit preserves paid state and updates next cycle start date ──
  {
    const h = createHarness();
    await h.initTables();
    const { cardId, paymentBillId } = await seedCardAndTemplate(h, {
      name: 'Paid Chain Card',
      statementDay: 13,
      dueAfterDays: 20,
      txDatesAndAmounts: [
        { date: '2025-10-20', amount: 1000 },
        { date: '2025-11-14', amount: 250 },
        { date: '2025-11-22', amount: 600 },
      ],
    });

    await h.scheduler.runCreditCardStatementScheduler({ cardIds: [cardId] });
    const [nov, dec] = h.cardStatements(cardId);

    // Mark Nov bill paid directly in DB
    await h.db.executeSql(
      `UPDATE bills SET status = 'paid', is_paid = 1, paid_at = '2025-12-01T00:00:00.000Z' WHERE id = ?`,
      [nov.bill_id]
    );
    await h.db.executeSql(
      `UPDATE credit_card_statements SET status = 'paid', payments = closing_balance WHERE id = ?`,
      [nov.id]
    );

    await h.creditCards.updateCreditCardStatement(nov.id, {
      statement_date: '2025-11-15',
      due_date: '2025-12-05',
    });
    await h.scheduler.runCreditCardStatementScheduler({ cardIds: [cardId] });

    const stmts = h.cardStatements(cardId);
    assert.strictEqual(stmts.length, 2, 'Paid statement edit must not duplicate statements');
    assert.strictEqual(h.activeChildBills(paymentBillId).length, 2, 'Paid statement edit must not duplicate bills');
    assert.strictEqual(stmts[0].status, 'paid');
    assert.strictEqual(stmts[0].statement_end, '2025-11-14');
    assert.strictEqual(stmts[0].due_date, '2025-12-05');
    assert.strictEqual(stmts[1].statement_start, '2025-11-15', 'Next cycle after edited paid statement starts on end + 1 day');
  }

  // ── 4B. Future next cycle created later starts on edited end + 1 day ──
  {
    const h = createHarness();
    await h.initTables();
    const { cardId, sourceId, paymentBillId } = await seedCardAndTemplate(h, {
      name: 'Delayed Cycle Card',
      statementDay: 13,
      dueAfterDays: 20,
      txDatesAndAmounts: [{ date: '2025-10-20', amount: 1000 }],
    });

    await h.scheduler.runCreditCardStatementScheduler({ cardIds: [cardId] });
    const [nov] = h.cardStatements(cardId);
    assert.strictEqual(nov.statement_end, '2025-11-12');

    await h.creditCards.updateCreditCardStatement(nov.id, {
      statement_date: '2025-11-16',
      due_date: '2025-12-06',
    });

    // Now transactions arrive on Nov 14 (belongs to edited Nov ending Nov 15) and Nov 25 (Dec cycle starting Nov 16)
    await h.db.executeSql(
      `INSERT INTO transactions (type, amount, source_id, date, notes, is_counted, created_at) VALUES (?,?,?,?,?,?,?)`,
      ['expense', 250, sourceId, '2025-11-14', 'Late Nov spend', 1, '2025-11-14T00:00:00.000Z']
    );
    await h.db.executeSql(
      `INSERT INTO transactions (type, amount, source_id, date, notes, is_counted, created_at) VALUES (?,?,?,?,?,?,?)`,
      ['expense', 700, sourceId, '2025-11-25', 'Dec spend', 1, '2025-11-25T00:00:00.000Z']
    );

    await h.scheduler.runCreditCardStatementScheduler({ cardIds: [cardId] });

    const stmts = h.cardStatements(cardId);
    assert.strictEqual(stmts.length, 2, 'Nov + newly generated Dec statement only');
    assert.strictEqual(h.activeChildBills(paymentBillId).length, 2);
    assert.strictEqual(stmts[0].statement_end, '2025-11-15');
    assert.strictEqual(stmts[0].purchases, 1250);
    assert.strictEqual(stmts[1].statement_start, '2025-11-16', 'Newly created Dec statement must start on Nov end + 1 day');
    assert.strictEqual(stmts[1].purchases, 700);
  }

  // ── 5. Pure helpers & Edit Screen contract check ──
  const formUtilsPath = path.resolve(root, 'src/utils/creditCardFormUtils.js');
  const formUtilsCompiled = babel.transformSync(fs.readFileSync(formUtilsPath, 'utf8'), {
    filename: formUtilsPath,
    presets: ['babel-preset-expo'],
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  });
  const formUtilsMod = { exports: {} };
  vm.runInNewContext(formUtilsCompiled.code, {
    console, Date, Math, Number, String, Array, Object, Error, Boolean, RegExp, parseInt, parseFloat, isNaN, isFinite,
    module: formUtilsMod,
    exports: formUtilsMod.exports,
    require: (r) => {
      if (r.startsWith('@babel/runtime')) return require(r);
      throw new Error(`Unexpected require in creditCardFormUtils.js: ${r}`);
    },
  });
  const formUtils = formUtilsMod.exports;
  assert.strictEqual(typeof formUtils.addDaysToLocalDateKey, 'function', 'addDaysToLocalDateKey must exist');
  assert.strictEqual(formUtils.addDaysToLocalDateKey('2026-12-13', -1), '2026-12-12');
  assert.strictEqual(formUtils.addDaysToLocalDateKey('2026-11-30', 1), '2026-12-01');
  assert.strictEqual(typeof formUtils.getNextCycleStartDate, 'function', 'getNextCycleStartDate must exist');
  assert.strictEqual(formUtils.getNextCycleStartDate('2026-12-14'), '2026-12-15');

  const editScreenSrc = fs.readFileSync(path.resolve(root, 'src/screens/CreditCardStatementEditScreen.js'), 'utf8');
  assert(editScreenSrc.includes('CYCLE START'), 'Edit screen must render Cycle Start picker');
  assert(editScreenSrc.includes('CYCLE END'), 'Edit screen must render Cycle End picker');
  assert(editScreenSrc.includes('statement_start'), 'Edit screen must submit statement_start');
  assert(editScreenSrc.includes('statement_end'), 'Edit screen must submit statement_end');

  console.log('✓ All Credit Card Statement Edit Cycle Sync tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
