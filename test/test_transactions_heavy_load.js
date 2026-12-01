const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

console.log('Testing Transactions Heavy Load, Query Optimization & Menu Responsiveness...');

const txServicePath = path.resolve(__dirname, '../src/services/transactions.js');
const screenPath = path.resolve(__dirname, '../src/screens/TransactionsScreen.js');
const drawerPath = path.resolve(__dirname, '../navigation/DrawerNavigator.js');
const initDbPath = path.resolve(__dirname, '../src/database/init.js');
const categoriesPath = path.resolve(__dirname, '../src/services/categories.js');
const sourcesPath = path.resolve(__dirname, '../src/services/sources.js');
const backupPath = path.resolve(__dirname, '../src/services/backup.js');

const txServiceSource = fs.readFileSync(txServicePath, 'utf8');
const screenSource = fs.readFileSync(screenPath, 'utf8');
const drawerSource = fs.readFileSync(drawerPath, 'utf8');
const initDbSource = fs.readFileSync(initDbPath, 'utf8');
const categoriesSource = fs.readFileSync(categoriesPath, 'utf8');
const sourcesSource = fs.readFileSync(sourcesPath, 'utf8');
const backupSource = fs.readFileSync(backupPath, 'utf8');

function compileModule(code, filename) {
  return babel.transformSync(code, {
    filename,
    presets: ['babel-preset-expo'],
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  });
}

function buildTransactionsSandbox({ rows, platformOS = 'android', simulateSqlDateFilter = false } = {}) {
  const sqlCalls = [];
  const listeners = {};
  const eventsMock = {
    on: (ev, cb) => {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(cb);
      return () => {
        const idx = listeners[ev].indexOf(cb);
        if (idx !== -1) listeners[ev].splice(idx, 1);
      };
    },
    off: (ev, cb) => {
      if (!listeners[ev]) return;
      const idx = listeners[ev].indexOf(cb);
      if (idx !== -1) listeners[ev].splice(idx, 1);
    },
    emit: (ev, payload) => {
      (listeners[ev] || []).slice().forEach((cb) => cb(payload));
    },
  };

  let dateCtorCount = 0;
  const RealDate = Date;
  class CountingDate extends RealDate {
    constructor(...args) {
      dateCtorCount += 1;
      super(...args);
    }
  }
  CountingDate.now = () => RealDate.now();
  CountingDate.parse = (s) => RealDate.parse(s);
  CountingDate.UTC = (...args) => RealDate.UTC(...args);

  const makeSqlResult = (arr) => ({
    rows: {
      length: arr.length,
      item: (idx) => arr[idx],
      _array: arr,
    },
    insertId: 999999,
    rowsAffected: 1,
  });

  const executeSqlMock = async (sql, params = []) => {
    sqlCalls.push({ sql, params });
    if (sql.includes('FROM transactions')) {
      let data = rows.transactions;
      if (simulateSqlDateFilter && sql.includes('date >= ? AND date < ?') && params.length >= 2) {
        const [startStr, endStr] = params;
        data = rows.transactions.filter((tx) => {
          if (!tx.date || !/^\d{4}-\d{2}-\d{2}/.test(tx.date)) return true;
          return tx.date >= startStr && tx.date < endStr;
        });
      }
      return makeSqlResult(data);
    }
    if (sql.includes('FROM categories')) return makeSqlResult(rows.categories);
    if (sql.includes('FROM sources')) return makeSqlResult(rows.sources);
    return makeSqlResult([]);
  };

  const sandboxModule = { exports: {} };
  const transformed = compileModule(txServiceSource, 'transactions.js');

  const sandbox = {
    module: sandboxModule,
    exports: sandboxModule.exports,
    console,
    Date: CountingDate,
    Intl,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    Promise,
    JSON,
    setTimeout,
    clearTimeout,
    require: (reqPath) => {
      if (reqPath === 'react-native') return { Platform: { OS: platformOS } };
      if (reqPath === '../database/db') return { executeSql: executeSqlMock };
      if (reqPath === './events') return eventsMock;
      if (reqPath === './creditCards') return { syncCreditCardBalance: async () => {} };
      if (reqPath === './bills') return { removeTransactionFromBill: async () => {} };
      if (reqPath === '../utils/dateUtils') return require(path.resolve(__dirname, '../src/utils/dateUtils.js'));
      if (reqPath.startsWith('@babel/runtime')) return require(reqPath);
      throw new Error(`Unexpected require in sandbox: ${reqPath}`);
    },
  };

  vm.runInNewContext(transformed.code, sandbox, { filename: 'transactions.compiled.js' });

  return {
    exports: sandboxModule.exports,
    sqlCalls,
    eventsMock,
    getDateCtorCount: () => dateCtorCount,
    resetCounters: () => {
      sqlCalls.length = 0;
      dateCtorCount = 0;
    },
  };
}

function generateHeavyDataset(count = 6000) {
  const now = new Date();
  const transactions = [];

  for (let i = 0; i < count; i++) {
    // Spread across ~24 months (~730 days); keep ~200 rows in current month
    const daysAgo = i < 180 ? (i % 5) : 35 + (i % 700);
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12, i % 60, 0);
    const isTransfer = i % 50 === 0;
    if (isTransfer) {
      const grp = `tg_${i}`;
      transactions.push({
        id: i * 2 + 1,
        type: 'expense',
        direction: 'debit',
        transfer_group_id: grp,
        amount: 100 + (i % 500),
        category_id: 1,
        source_id: 1,
        date: d.toISOString(),
        notes: `Transfer ${i}`,
        is_counted: 1,
      });
      transactions.push({
        id: i * 2 + 2,
        type: 'income',
        direction: 'credit',
        transfer_group_id: grp,
        amount: 100 + (i % 500),
        category_id: 1,
        source_id: 2,
        date: d.toISOString(),
        notes: `Transfer ${i}`,
        is_counted: 1,
      });
    } else {
      transactions.push({
        id: i * 2 + 1,
        type: i % 5 === 0 ? 'income' : 'expense',
        direction: null,
        transfer_group_id: null,
        amount: 50 + (i % 900),
        category_id: i % 5 === 0 ? 2 : 1,
        source_id: (i % 2) + 1,
        date: d.toISOString(),
        notes: `Sample entry #${i}`,
        is_counted: i % 25 === 0 ? 0 : 1,
      });
    }
  }

  // Add a boundary UTC transaction that corresponds to local start of current month (12:01 AM local)
  const localMonthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 1, 0);
  transactions.push({
    id: 900001,
    type: 'expense',
    direction: null,
    transfer_group_id: null,
    amount: 42,
    category_id: 1,
    source_id: 1,
    date: localMonthStart.toISOString(),
    notes: 'Month Boundary Midnight Entry',
    is_counted: 1,
  });

  return {
    categories: [
      { id: 1, name: 'Food', color: '#EF4444', icon: 'food' },
      { id: 2, name: 'Salary', color: '#10B981', icon: 'cash' },
    ],
    sources: [
      { id: 1, name: 'Bank' },
      { id: 2, name: 'Cash' },
    ],
    transactions,
  };
}

async function run() {
  // 0. Compile all modified modules with Babel to catch any syntax issues
  for (const filePath of [drawerPath, initDbPath, categoriesPath, sourcesPath, backupPath, screenPath, txServicePath]) {
    const src = fs.readFileSync(filePath, 'utf8');
    const out = compileModule(src, path.basename(filePath));
    assert(out && out.code, `${path.basename(filePath)} must compile cleanly with Babel`);
  }

  // 1. Structural & architectural checks preventing menu lock/freeze on TransactionsScreen
  assert(
    initDbSource.includes('idx_transactions_date') && initDbSource.includes('idx_transactions_transfer_group'),
    'src/database/init.js must create SQLite indexes idx_transactions_date and idx_transactions_transfer_group'
  );
  assert(
    initDbSource.includes("events.emit('transactionsChanged'") && initDbSource.includes('clearAllTables'),
    'src/database/init.js clearAllTables must emit transactionsChanged'
  );
  assert(
    categoriesSource.includes('categoriesChanged') && sourcesSource.includes('sourcesChanged'),
    'categories.js and sources.js services must emit categoriesChanged and sourcesChanged on mutations'
  );
  assert(
    backupSource.includes("events.emit('transactionsChanged'") || backupSource.includes('events.emit("transactionsChanged"'),
    'backup.js restoreBackup must emit change events after restore completes'
  );

  // DrawerNavigator safety guards
  assert(
    drawerSource.includes('try {') && drawerSource.includes('finally {') && drawerSource.includes('navigatingRef.current = false'),
    'DrawerNavigator handleNavigate must reset navigatingRef.current in a try/finally block so failed navigation never wedges the menu'
  );
  assert(
    drawerSource.includes('freezeOnBlur: true'),
    'DrawerNavigator must enable freezeOnBlur: true so background heavy screens do not stall active menu/navigation'
  );

  // TransactionsScreen anti-freeze contracts
  assert(
    !screenSource.includes('showLoader(') && !screenSource.includes('<PageLoader'),
    'TransactionsScreen must NOT use full-screen pointerEvents="auto" PageLoader blocking overlay that freezes header/menu touches'
  );
  assert(
    screenSource.includes('loadTransactionsRef') && screenSource.includes("events.on('transactionsChanged'"),
    'TransactionsScreen must track DB mutations via events dirty flags and stable refs instead of reloading everything on every focus and every filter change'
  );
  assert(
    !screenSource.includes('dispatch(setTransactions(merged))'),
    'TransactionsScreen loadMore must NOT dispatch huge merged arrays into Redux on every scroll page'
  );

  // 2. Heavy data behavioral & efficiency benchmarks
  const dataset = generateHeavyDataset(4000);
  const env = buildTransactionsSandbox({
    rows: dataset,
    platformOS: 'android',
    simulateSqlDateFilter: true,
  });
  const { queryTransactionsWithSummary } = env.exports;

  // 2a. Native period='month' must issue date-scoped SQL pre-filter AND preserve month-start boundary entries
  env.resetCounters();
  const monthRes = await queryTransactionsWithSummary({
    limit: 30,
    offset: 0,
    period: 'month',
    filterType: 'all',
    sortMode: 'newest',
  });
  const txSqlCall = env.sqlCalls.find((c) => c.sql.includes('FROM transactions'));
  assert(txSqlCall, 'Expected a SQL query against transactions');
  assert(
    txSqlCall.sql.includes('date >= ?') && txSqlCall.sql.includes('date < ?') && txSqlCall.params.length >= 2,
    'Native queryTransactionsWithSummary with period="month" must pre-filter transactions using SQL date bounds'
  );

  // Check boundary entry (12:01 AM local on month start, even when UTC is prior day) is NEVER missed
  env.resetCounters();
  const allMonthRes = await queryTransactionsWithSummary({
    limit: 500,
    offset: 0,
    period: 'month',
    filterType: 'all',
    sortMode: 'newest',
  });
  assert(
    allMonthRes.items.some((item) => item.notes === 'Month Boundary Midnight Entry'),
    'SQL date pre-filter must keep local month-start midnight transactions across UTC timezones'
  );

  // 2b. Linear O(N) Date parsing on heavy period='all' query (NOT O(N log N) inside sort!)
  env.resetCounters();
  const page0 = await queryTransactionsWithSummary({
    limit: 30,
    offset: 0,
    period: 'all',
    filterType: 'all',
    sortMode: 'newest',
  });
  const page0DateCount = env.getDateCtorCount();
  assert(
    page0DateCount <= dataset.transactions.length * 2 + 50,
    `Expected O(N) Date allocations (<= ${dataset.transactions.length * 2 + 50}), got ${page0DateCount} — sort comparator must not re-parse dates!`
  );
  assert.strictEqual(page0.items.length, 30, 'First page must return 30 items');
  assert.strictEqual(page0.hasMore, true, 'Heavy dataset must have more pages');

  // 2c. Pagination cache: offset > 0 must NOT re-scan transactions table
  env.resetCounters();
  const page1 = await queryTransactionsWithSummary({
    limit: 30,
    offset: 30,
    period: 'all',
    filterType: 'all',
    sortMode: 'newest',
  });
  const page2 = await queryTransactionsWithSummary({
    limit: 30,
    offset: 60,
    period: 'all',
    filterType: 'all',
    sortMode: 'newest',
  });
  const paginationSqlCalls = env.sqlCalls.filter((c) => c.sql.includes('FROM transactions')).length;
  assert.strictEqual(
    paginationSqlCalls,
    0,
    `Pagination loadMore (offset > 0) must reuse cached sorted result without re-querying SQL (got ${paginationSqlCalls} SQL calls)`
  );
  assert.strictEqual(page1.items.length, 30);
  assert.strictEqual(page2.items.length, 30);
  assert.notStrictEqual(page0.items[0].id, page1.items[0].id, 'Page 1 must advance past Page 0');
  assert.notStrictEqual(page1.items[0].id, page2.items[0].id, 'Page 2 must advance past Page 1');

  // 2d. Cache invalidation when transactionsChanged fires
  dataset.transactions.push({
    id: 900999,
    type: 'expense',
    direction: null,
    transfer_group_id: null,
    amount: 777,
    category_id: 1,
    source_id: 1,
    date: new Date().toISOString(),
    notes: 'Freshly Added Entry',
    is_counted: 1,
  });
  env.eventsMock.emit('transactionsChanged', { action: 'create', id: 900999 });
  env.resetCounters();
  const afterEventPage1 = await queryTransactionsWithSummary({
    limit: 30,
    offset: 30,
    period: 'all',
    filterType: 'all',
    sortMode: 'newest',
  });
  assert(
    env.sqlCalls.some((c) => c.sql.includes('FROM transactions')),
    'After transactionsChanged event, queryTransactionsWithSummary must invalidate cache and re-query DB'
  );
  assert.strictEqual(afterEventPage1.totalCount, page0.totalCount + 1);

  console.log('✓ All Transactions Heavy Load & Menu Responsiveness tests passed!');
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
