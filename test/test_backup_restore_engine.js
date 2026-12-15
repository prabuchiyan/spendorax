const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

console.log('=== Testing Backup & Restore Engine (TDD) ===');

const backupPath = path.resolve(__dirname, '../src/services/backup.js');
const dbPath = path.resolve(__dirname, '../src/database/db.js');
const sliceUtilsPath = path.resolve(__dirname, '../src/utils/backupSliceUtils.js');

function compileFile(filePath, filename) {
  const source = fs.readFileSync(filePath, 'utf8');
  return babel.transformSync(source, {
    filename,
    presets: ['babel-preset-expo'],
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  });
}

function loadSliceUtils() {
  const transformed = compileFile(sliceUtilsPath, 'backupSliceUtils.js');
  const mod = { exports: {} };
  vm.runInNewContext(transformed.code, {
    module: mod,
    exports: mod.exports,
    console, Date, Math, Number, String, Array, Object, Map, Set, JSON,
    require: (r) => {
      if (r.startsWith('@babel/runtime')) return require(r);
      throw new Error(`Unexpected require in backupSliceUtils: ${r}`);
    },
  });
  return mod.exports;
}

// ---------------------------------------------------------------------------
// 1. Test Web executeBatch optimization & atomicity in src/database/db.js
// ---------------------------------------------------------------------------
async function testWebDbBatching() {
  const storage = new Map();
  let setItemCount = 0;
  const mockLocalStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => {
      setItemCount += 1;
      storage.set(k, String(v));
    },
  };

  const transformed = compileFile(dbPath, 'db.js');
  const mod = { exports: {} };
  vm.runInNewContext(transformed.code, {
    module: mod,
    exports: mod.exports,
    console, Date, Math, Number, String, Array, Object, Map, Set, JSON, Promise, RegExp, Error,
    localStorage: mockLocalStorage,
    require: (r) => {
      if (r === 'react-native') return { Platform: { OS: 'web' } };
      if (r === 'expo-sqlite') return {};
      if (r.startsWith('@babel/runtime')) return require(r);
      throw new Error(`Unexpected require in db.js: ${r}`);
    },
  });

  const { executeBatch, executeSql } = mod.exports;
  await executeSql('CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY)');
  setItemCount = 0;

  const stmts = [];
  for (let i = 0; i < 500; i++) {
    stmts.push({
      sql: 'INSERT INTO transactions (type, amount, date) VALUES (?,?,?)',
      params: ['expense', 100 + i, '2026-11-05'],
    });
  }

  const results = await executeBatch(stmts);
  assert.strictEqual(results.length, 500);
  assert.strictEqual(results[0].insertId, 1);
  assert.strictEqual(results[499].insertId, 500);
  // With batched localStorage buffering, 500 inserts should flush table+meta once (~2 setItem calls), NOT 1000!
  assert.ok(setItemCount <= 4, `Expected <= 4 localStorage writes for batch of 500, got ${setItemCount}`);

  // Verify rollback on error inside Web executeBatch
  let threw = false;
  try {
    await executeBatch([
      { sql: 'INSERT INTO transactions (type, amount, date) VALUES (?,?,?)', params: ['expense', 999, '2026-11-06'] },
      { sql: 'INSERT INTO broken_syntax', params: [] },
    ]);
  } catch (e) {
    threw = true;
  }
  assert.strictEqual(threw, true, 'Invalid batch statement must throw');
  const check = await executeSql('SELECT * FROM transactions');
  assert.strictEqual(check.rows.length, 500, 'Failed batch must roll back partial web inserts');
  console.log('✓ Web db.js executeBatch optimization & atomicity passed');
}

// ---------------------------------------------------------------------------
// 2. Build realistic in-memory SQL store for backup.js engine tests
// ---------------------------------------------------------------------------
function createBackupSandbox(initialTables = {}, platformOS = 'android') {
  const sliceUtils = loadSliceUtils();
  const tables = {
    categories: [],
    sources: [],
    budgets: [],
    category_budgets: [],
    bills: [],
    bill_linked_transactions: [],
    bill_deleted_occurrences: [],
    transactions: [],
    loans: [],
    loan_payments: [],
    credit_cards: [],
    credit_card_statements: [],
    credit_card_payments: [],
    smart_notepads: [],
    notifications: [{ id: 1, type: 'DAILY_SPEND', enabled: 1, hour: 21, minute: 0, title: 'Daily', body: 'Log' }],
  };
  const nextIds = {};
  for (const key of Object.keys(tables)) {
    const arr = Array.isArray(initialTables[key]) ? initialTables[key].map((r) => ({ ...r })) : [];
    tables[key] = arr;
    nextIds[key] = arr.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
  }

  let selectQueryCount = 0;
  let txSelectCount = 0;
  let batchCallCount = 0;
  const emittedEvents = [];

  const makeRows = (arr) => ({
    length: arr.length,
    _array: arr,
    item: (i) => arr[i],
  });

  function runSingleSql(sql, params = []) {
    const s = sql.trim();
    const l = s.toLowerCase();

    if (l.startsWith('select')) {
      selectQueryCount += 1;

      if (l.includes('strftime') && l.includes('from transactions')) {
        const counts = new Map();
        for (const tx of tables.transactions) {
          const p = sliceUtils.parseBackupPeriod(tx.date || tx.created_at);
          counts.set(p.monthKey, (counts.get(p.monthKey) || 0) + 1);
        }
        const out = Array.from(counts.entries()).map(([month_key, count]) => ({ month_key, count }));
        return { rows: makeRows(out), rowsAffected: 0 };
      }

      if (l.includes('count(*) as count from transactions')) {
        return { rows: makeRows([{ count: tables.transactions.length }]), rowsAffected: 0 };
      }

      const m = s.match(/from\s+([a-zA-Z0-9_]+)/i);
      const table = m ? m[1] : null;
      let rows = [...(tables[table] || [])];
      if (table === 'transactions') txSelectCount += 1;

      if (l.includes('where id = ?') && params.length === 1) {
        rows = rows.filter((r) => String(r.id) === String(params[0]));
      } else if (l.includes('where type = ?') && l.includes('amount = ?') && l.includes('date = ?')) {
        rows = rows.filter(
          (r) =>
            String(r.type) === String(params[0]) &&
            Number(r.amount) === Number(params[1]) &&
            String(r.date) === String(params[2])
        );
      } else if (l.includes('where name = ? and type = ?')) {
        rows = rows.filter((r) => r.name === params[0] && r.type === params[1]);
      } else if (l.includes('where name = ?')) {
        rows = rows.filter((r) => r.name === params[0]);
      } else if (l.includes('where title = ?')) {
        rows = rows.filter((r) => r.title === params[0]);
      }

      return { rows: makeRows(rows), rowsAffected: 0 };
    }

    if (l.startsWith('insert')) {
      const m = s.match(/^insert(?:\s+or\s+(?:ignore|replace))?\s+into\s+([a-zA-Z0-9_]+)\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)/i);
      if (!m) throw new Error(`Unsupported INSERT in test mock: ${s}`);
      const table = m[1];
      const cols = m[2].split(',').map((c) => c.trim());
      const row = {};
      cols.forEach((col, idx) => {
        row[col] = params[idx] !== undefined ? params[idx] : null;
      });
      if (row.id == null) {
        row.id = nextIds[table]++;
      } else {
        row.id = Number(row.id);
        nextIds[table] = Math.max(nextIds[table], row.id + 1);
      }
      if (/insert\s+or\s+ignore/i.test(s) && table === 'bill_linked_transactions') {
        const exists = tables[table].some(
          (r) => String(r.bill_id) === String(row.bill_id) && String(r.transaction_id) === String(row.transaction_id)
        );
        if (exists) return { insertId: null, rows: makeRows([]), rowsAffected: 0 };
      }
      if (/insert\s+or\s+replace/i.test(s)) {
        tables[table] = tables[table].filter((r) => String(r.id) !== String(row.id));
      }
      tables[table].push(row);
      return { insertId: row.id, rows: makeRows([]), rowsAffected: 1 };
    }

    if (l.startsWith('update')) {
      const m = s.match(/^update\s+([a-zA-Z0-9_]+)\s+set\s+([\s\S]+?)\s+where\s+(.+)$/i);
      if (!m) return { rows: makeRows([]), rowsAffected: 0 };
      const table = m[1];
      const setParts = m[2].split(',').map((p) => p.trim());
      let pIdx = 0;
      const updates = {};
      for (const part of setParts) {
        const [col, expr] = part.split('=').map((x) => x.trim());
        updates[col] = expr === '?' ? params[pIdx++] : expr;
      }
      const wherePart = m[3].trim();
      const idMatch = wherePart.match(/id\s*=\s*\?/i);
      let changed = 0;
      if (idMatch) {
        const targetId = params[pIdx++];
        for (const r of tables[table]) {
          if (String(r.id) === String(targetId)) {
            Object.assign(r, updates);
            changed += 1;
          }
        }
      }
      return { rows: makeRows([]), rowsAffected: changed };
    }

    if (l.startsWith('delete')) {
      const m = s.match(/delete\s+from\s+([a-zA-Z0-9_]+)(?:\s+where\s+(.+))?/i);
      const table = m[1];
      if (!m[2]) {
        const count = tables[table]?.length || 0;
        if (tables[table]) tables[table] = [];
        return { rows: makeRows([]), rowsAffected: count };
      }
      if (/id\s*>\s*\?/i.test(m[2])) {
        const threshold = Number(params[0]);
        const before = tables[table].length;
        tables[table] = tables[table].filter((r) => Number(r.id) <= threshold);
        return { rows: makeRows([]), rowsAffected: before - tables[table].length };
      }
      return { rows: makeRows([]), rowsAffected: 0 };
    }

    return { rows: makeRows([]), rowsAffected: 0 };
  }

  const executeSqlMock = async (sql, params = []) => runSingleSql(sql, params);
  const executeBatchMock = async (statements = []) => {
    batchCallCount += 1;
    return statements.map((stmt) => runSingleSql(stmt.sql, stmt.params || []));
  };

  const clearAllTablesMock = async () => {
    for (const k of Object.keys(tables)) {
      if (k !== 'notifications') tables[k] = [];
      nextIds[k] = 1;
    }
  };

  const transformed = compileFile(backupPath, 'backup.js');
  const mod = { exports: {} };
  vm.runInNewContext(transformed.code, {
    module: mod,
    exports: mod.exports,
    console, Date, Math, Number, String, Array, Object, Map, Set, JSON, Promise, RegExp, Error,
    setTimeout, clearTimeout, requestAnimationFrame: (cb) => setTimeout(cb, 0),
    require: (r) => {
      if (r === 'react-native') {
        return {
          Platform: { OS: platformOS },
          InteractionManager: {
            runAfterInteractions: () => {
              throw new Error('InteractionManager.runAfterInteractions must NOT be used in restore loop!');
            },
          },
        };
      }
      if (r === 'expo-file-system') return {};
      if (r === 'expo-sharing') return {};
      if (r === 'expo-document-picker') return {};
      if (r === '../database/db') return { executeSql: executeSqlMock, executeBatch: executeBatchMock };
      if (r === '../database/init') return { clearAllTables: clearAllTablesMock };
      if (r === '../utils/backupSliceUtils') return sliceUtils;
      if (r === './categories') return { getCategories: async () => tables.categories, createCategory: async () => {} };
      if (r === './sources') return { getSources: async () => tables.sources, createSource: async () => {} };
      if (r === './transactions') return { getTransactions: async () => tables.transactions, createTransaction: async () => {} };
      if (r === './budgets') {
        return {
          getBudgets: async () => tables.budgets,
          createBudget: async (b) => {
            const res = await executeSqlMock(
              'INSERT INTO budgets (category_id, monthly_limit, month) VALUES (?,?,?)',
              [b.category_id, b.monthly_limit, b.month]
            );
            return res.insertId;
          },
        };
      }
      if (r === './bills') {
        return {
          getBills: async () => tables.bills,
          healDuplicateBills: async () => {},
          syncBillStatuses: async () => {},
        };
      }
      if (r === './loans') return { getLoans: async () => tables.loans };
      if (r === './creditCards') {
        return {
          refreshCreditCardTotals: async () => {},
          syncCreditCardBillAmount: async () => {},
        };
      }
      if (r === '../database/notifications') {
        return {
          getNotifications: async () => tables.notifications,
          updateNotification: async () => {},
          getNotificationByType: async () => tables.notifications[0],
        };
      }
      if (r === './notificationService') {
        return { rescheduleAll: async () => {}, syncBillNotifications: async () => {} };
      }
      if (r === './automaticBackupService') {
        return { getAutomaticBackupConfig: async () => null, setAutomaticBackupConfig: async () => {} };
      }
      if (r === './events') {
        return {
          emit: (ev, payload) => emittedEvents.push({ ev, payload }),
        };
      }
      if (r.startsWith('@babel/runtime')) return require(r);
      throw new Error(`Unexpected require in backup.js: ${r}`);
    },
  });

  return {
    backup: mod.exports,
    tables,
    emittedEvents,
    getCounters: () => ({ selectQueryCount, txSelectCount, batchCallCount }),
    resetCounters: () => {
      selectQueryCount = 0;
      txSelectCount = 0;
      batchCallCount = 0;
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Heavy 18,500+ transaction restore performance & progress test
// ---------------------------------------------------------------------------
async function testHeavyRestoreAndIncrementalYearMonth() {
  const sb = createBackupSandbox({}, 'android');

  // Generate 18,500 transactions spread across 2024, 2025, 2026
  const txs = [];
  for (let i = 1; i <= 18500; i++) {
    const year = i <= 6000 ? 2024 : i <= 12500 ? 2025 : 2026;
    const month = String(((i - 1) % 12) + 1).padStart(2, '0');
    const day = String(((i - 1) % 28) + 1).padStart(2, '0');
    txs.push({
      id: i,
      type: i % 5 === 0 ? 'income' : 'expense',
      amount: 100 + (i % 900),
      category_id: (i % 2) + 1,
      source_id: 1,
      date: `${year}-${month}-${day}`,
      notes: `Tx ${i}`,
      is_counted: 1,
    });
  }

  const bigBackup = {
    version: 4,
    timestamp: '2026-12-09T12:00:00.000Z',
    data: {
      categories: [
        { id: 1, name: 'Food', type: 'expense' },
        { id: 2, name: 'Salary', type: 'income' },
      ],
      sources: [{ id: 1, name: 'Bank', initial_balance: 5000 }],
      budgets: [
        { id: 1, category_id: 1, monthly_limit: 5000, month: '2026-11' },
        { id: 2, category_id: 1, monthly_limit: 4000, month: '2025-05' },
      ],
      category_budgets: [],
      bills: [
        { id: 10, name: 'Rent', amount: 15000, due_date: '2026-01-01', is_recurring: 1, parent_bill_id: null, category_id: 1, source_id: 1 },
        { id: 11, name: 'Rent', amount: 15000, due_date: '2026-11-01', is_recurring: 0, parent_bill_id: 10, category_id: 1, source_id: 1, linked_transaction_id: 18500 },
      ],
      bill_linked_transactions: [{ id: 1, bill_id: 11, transaction_id: 18500 }],
      bill_deleted_occurrences: [],
      loans: [],
      loan_payments: [],
      credit_cards: [],
      credit_card_statements: [],
      credit_card_payments: [],
      smart_notepads: [{ id: 1, title: 'My Sheet', data: '[]', total_income: 10, total_expense: 5, net_total: 5 }],
      notifications: [],
      transactions: txs,
    },
  };

  // A. Selective Year-wise restore: ONLY 2026 in merge mode
  const progressEvents = [];
  const start = Date.now();
  const res2026 = await sb.backup.restoreBackup(
    bigBackup,
    {
      mode: 'merge',
      selection: {
        scope: 'custom',
        years: ['2026'],
        months: [],
        modules: {
          categories: true,
          sources: true,
          creditCards: true,
          loans: true,
          bills: true,
          budgets: true,
          smartNotepads: true,
          notifications: false,
          autoBackupSettings: false,
          transactions: true,
        },
      },
    },
    (pct, msg, details) => progressEvents.push({ pct, msg, details })
  );
  const elapsed2026 = Date.now() - start;

  assert.strictEqual(res2026.success, true);
  assert.strictEqual(sb.tables.transactions.length, 6000, 'Only 6,000 transactions from 2026 should be restored');
  assert.strictEqual(sb.tables.budgets.length, 1, 'Only 2026 budget should be restored');
  assert.strictEqual(sb.tables.smart_notepads.length, 1);
  assert.ok(progressEvents.length >= 3, 'Should emit rich progress updates');
  assert.ok(progressEvents[progressEvents.length - 1].details, 'Progress callback should include details object');

  const counters2026 = sb.getCounters();
  assert.ok(counters2026.txSelectCount <= 2, `Expected at most 2 SELECTs on transactions, got ${counters2026.txSelectCount}`);
  assert.ok(counters2026.batchCallCount > 0, 'Expected executeBatch to be used');
  assert.ok(elapsed2026 < 3000, `2026 restore took too long (${elapsed2026}ms)`);

  // Check getLocalBackupSummary reflects 2026 months only
  const summary = await sb.backup.getLocalBackupSummary();
  assert.strictEqual(summary.totalTransactions, 6000);
  assert.strictEqual(summary.months['2026-11'], 500);
  assert.strictEqual(summary.months['2025-05'] || 0, 0);

  // B. Now restore 2025 in merge mode -> categories/sources should NOT duplicate, 2025 txs added!
  sb.resetCounters();
  const res2025 = await sb.backup.restoreBackup(bigBackup, {
    mode: 'merge',
    selection: {
      scope: 'custom',
      years: ['2025'],
      months: [],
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
    },
  });
  assert.strictEqual(res2025.success, true);
  assert.strictEqual(sb.tables.categories.length, 2, 'Categories must not duplicate on incremental restore');
  assert.strictEqual(sb.tables.sources.length, 1, 'Sources must not duplicate on incremental restore');
  assert.strictEqual(sb.tables.transactions.length, 12500, '2026 (6000) + 2025 (6500) = 12,500 transactions');
  assert.strictEqual(sb.tables.budgets.length, 2, '2025 budget should now be added');

  // C. Re-running 2026-11 should skip all 500 duplicates cleanly
  const resDup = await sb.backup.restoreBackup(bigBackup, {
    mode: 'merge',
    selection: {
      scope: 'custom',
      years: [],
      months: ['2026-11'],
      modules: { transactions: true, budgets: true, smartNotepads: false },
    },
  });
  assert.strictEqual(sb.tables.transactions.length, 12500, 'Re-restoring 2026-11 must skip duplicates');
  assert.strictEqual(resDup.counts.restored, 0);
  assert.ok(resDup.counts.skipped >= 500);

  // D. Full replace of all 18,500 transactions must complete fast via executeBatch without InteractionManager!
  sb.resetCounters();
  const fullStart = Date.now();
  const resAll = await sb.backup.restoreBackup(bigBackup, 'replace');
  const fullElapsed = Date.now() - fullStart;
  assert.strictEqual(resAll.success, true);
  assert.strictEqual(sb.tables.transactions.length, 18500);
  assert.ok(fullElapsed < 3000, `Full 18,500 restore took too long (${fullElapsed}ms)`);

  // E. Export progress test
  const exportEvents = [];
  const exported = await sb.backup.generateBackupData({}, (pct, msg, details) => exportEvents.push({ pct, msg, details }));
  assert.ok(exported.backupJson.length > 0);
  assert.ok(exportEvents.length >= 2);
  assert.strictEqual(exportEvents[exportEvents.length - 1].pct, 100);

  console.log(`✓ 18,500 tx full restore (${fullElapsed}ms) + year/month incremental tests passed!`);
}

async function testMergeRollbackOnFailure() {
  const sb = createBackupSandbox({
    categories: [{ id: 1, name: 'Food', type: 'expense' }],
    sources: [{ id: 1, name: 'Cash', initial_balance: 500 }],
    transactions: [
      { id: 1, type: 'expense', amount: 100, category_id: 1, source_id: 1, date: '2026-01-01', notes: 'Existing' },
    ],
  });

  // Force an error when inserting smart_notepads mid-restore
  const brokenBackup = {
    version: 4,
    data: {
      categories: [{ id: 9, name: 'Travel', type: 'expense' }],
      sources: [{ id: 9, name: 'Wallet', initial_balance: 0 }],
      transactions: [
        { id: 99, type: 'expense', amount: 250, category_id: 9, source_id: 9, date: '2026-05-01', notes: 'NewTx' },
      ],
      smart_notepads: [{ id: 1, title: 'Valid' }],
    },
  };

  // Inject failure during smart_notepads insert by making title trigger a throw via getter
  Object.defineProperty(brokenBackup.data.smart_notepads[0], 'title', {
    get() {
      throw new Error('Simulated mid-restore failure');
    },
  });

  let failed = false;
  try {
    await sb.backup.restoreBackup(brokenBackup, 'merge');
  } catch (e) {
    failed = true;
  }

  assert.strictEqual(failed, true, 'Broken merge must throw');
  assert.strictEqual(sb.tables.categories.length, 1, 'Rollback must delete newly inserted category');
  assert.strictEqual(sb.tables.sources.length, 1, 'Rollback must delete newly inserted source');
  assert.strictEqual(sb.tables.transactions.length, 1, 'Rollback must delete newly inserted transaction');
  assert.strictEqual(sb.tables.transactions[0].notes, 'Existing', 'Existing data must remain intact');
  console.log('✓ Merge rollback safety test passed!');
}

(async () => {
  await testWebDbBatching();
  await testHeavyRestoreAndIncrementalYearMonth();
  await testMergeRollbackOnFailure();
  console.log('✓ All Backup & Restore Engine tests passed!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
