const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

const RealDate = Date;

function createOffsetDateClass(fixedNowUtcMs, offsetMinutes = 330) {
  const offsetMs = offsetMinutes * 60 * 1000;
  let currentNowMs = fixedNowUtcMs;

  class MockDate {
    constructor(...args) {
      if (args.length === 0) {
        this._utcMs = currentNowMs;
      } else if (args.length === 1) {
        if (args[0] instanceof MockDate) {
          this._utcMs = args[0]._utcMs;
        } else if (typeof args[0] === 'number') {
          this._utcMs = args[0];
        } else {
          this._utcMs = new RealDate(args[0]).getTime();
        }
      } else {
        const [y, m, d = 1, H = 0, M = 0, S = 0, ms = 0] = args;
        this._utcMs = RealDate.UTC(y, m, d, H, M, S, ms) - offsetMs;
      }
    }

    static now() {
      return currentNowMs;
    }
    static UTC(...args) {
      return RealDate.UTC(...args);
    }
    static parse(str) {
      return RealDate.parse(str);
    }
    static setNow(utcMs) {
      currentNowMs = utcMs;
    }

    _localDate() {
      return new RealDate(this._utcMs + offsetMs);
    }
    getTime() {
      return this._utcMs;
    }
    valueOf() {
      return this._utcMs;
    }
    toISOString() {
      return new RealDate(this._utcMs).toISOString();
    }
    getFullYear() {
      return this._localDate().getUTCFullYear();
    }
    getMonth() {
      return this._localDate().getUTCMonth();
    }
    getDate() {
      return this._localDate().getUTCDate();
    }
    getDay() {
      return this._localDate().getUTCDay();
    }
    getHours() {
      return this._localDate().getUTCHours();
    }
    getMinutes() {
      return this._localDate().getUTCMinutes();
    }
    getSeconds() {
      return this._localDate().getUTCSeconds();
    }
    getMilliseconds() {
      return this._localDate().getUTCMilliseconds();
    }
    getTimezoneOffset() {
      return -offsetMinutes;
    }
    setHours(h, m = 0, s = 0, ms = 0) {
      const ld = this._localDate();
      this._utcMs =
        RealDate.UTC(ld.getUTCFullYear(), ld.getUTCMonth(), ld.getUTCDate(), h, m, s, ms) -
        offsetMs;
      return this._utcMs;
    }
  }

  return MockDate;
}

function makeRows(arr) {
  return {
    length: arr.length,
    item(i) {
      return arr[i];
    },
  };
}

function createMemoryDb() {
  const tables = {
    budgets: [],
    category_budgets: [],
    transactions: [],
    categories: [],
  };
  const nextIds = {
    budgets: 1,
    category_budgets: 1,
    transactions: 1,
    categories: 1,
  };

  async function executeSql(sql, params = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    const lower = normalized.toLowerCase();

    if (lower.startsWith('insert into budgets')) {
      const [category_id, monthly_limit, month] = params;
      const row = {
        id: nextIds.budgets++,
        category_id,
        monthly_limit,
        month,
      };
      tables.budgets.push(row);
      return { insertId: row.id, rows: makeRows([]) };
    }

    if (lower.startsWith('update budgets set')) {
      const [category_id, monthly_limit, month, id] = params;
      const row = tables.budgets.find((b) => Number(b.id) === Number(id));
      if (row) {
        row.category_id = category_id;
        row.monthly_limit = monthly_limit;
        row.month = month;
      }
      return { rows: makeRows([]) };
    }

    if (lower === 'select * from budgets where month = ?') {
      const [m] = params;
      return { rows: makeRows(tables.budgets.filter((b) => b.month === m)) };
    }

    if (lower === 'select * from budgets where id = ?') {
      const [id] = params;
      return { rows: makeRows(tables.budgets.filter((b) => Number(b.id) === Number(id))) };
    }

    if (lower === 'select * from budgets') {
      return { rows: makeRows([...tables.budgets]) };
    }

    if (lower.startsWith('select * from category_budgets where month = ? and year = ?')) {
      const [month, year] = params;
      return {
        rows: makeRows(
          tables.category_budgets.filter(
            (b) => Number(b.month) === Number(month) && Number(b.year) === Number(year)
          )
        ),
      };
    }

    if (lower.startsWith('select * from categories')) {
      return { rows: makeRows([...tables.categories]) };
    }

    if (
      lower.includes('from transactions') &&
      lower.includes("type = 'expense'") &&
      lower.includes("replace(date, ' ', 't') >= ?")
    ) {
      const [startDateStr, endDateStr] = params;
      const filtered = tables.transactions
        .filter((tx) => {
          if (tx.type !== 'expense') return false;
          if (tx.transfer_group_id !== null && tx.transfer_group_id !== undefined) return false;
          if (tx.is_counted !== null && tx.is_counted !== undefined && Number(tx.is_counted) === 0) {
            return false;
          }
          const d = String(tx.date || '').replace(' ', 'T');
          return d >= startDateStr && d <= endDateStr;
        })
        .sort((a, b) => {
          const dA = String(a.date || '').replace(' ', 'T');
          const dB = String(b.date || '').replace(' ', 'T');
          if (dA > dB) return -1;
          if (dA < dB) return 1;
          return b.id - a.id;
        });
      return { rows: makeRows(filtered) };
    }

    if (lower === "select * from transactions where type = 'expense' and transfer_group_id is null") {
      return {
        rows: makeRows(
          tables.transactions.filter(
            (tx) =>
              tx.type === 'expense' &&
              (tx.transfer_group_id === null || tx.transfer_group_id === undefined)
          )
        ),
      };
    }

    if (lower.includes('select sum(amount) as spent from transactions')) {
      const likePrefix = String(params[0] || '').replace(/%$/, '');
      const hasCat = params.length > 1;
      const catId = hasCat ? params[1] : null;
      const sum = tables.transactions
        .filter((tx) => {
          if (tx.type !== 'expense') return false;
          if (tx.transfer_group_id !== null && tx.transfer_group_id !== undefined) return false;
          if (tx.direction === 'transfer') return false;
          if (tx.is_counted !== null && tx.is_counted !== undefined && Number(tx.is_counted) === 0) {
            return false;
          }
          const d = String(tx.date || '').replace(' ', 'T');
          if (!d.startsWith(likePrefix)) return false;
          if (hasCat && Number(tx.category_id) !== Number(catId)) return false;
          return true;
        })
        .reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
      return { rows: makeRows([{ spent: sum }]) };
    }

    if (lower.includes('select category_id, sum(amount) as spent from transactions')) {
      const likePrefix = String(params[0] || '').replace(/%$/, '');
      const grouped = {};
      tables.transactions.forEach((tx) => {
        if (tx.type !== 'expense') return;
        if (tx.transfer_group_id !== null && tx.transfer_group_id !== undefined) return;
        if (tx.direction === 'transfer') return;
        if (tx.is_counted !== null && tx.is_counted !== undefined && Number(tx.is_counted) === 0) {
          return;
        }
        const d = String(tx.date || '').replace(' ', 'T');
        if (!d.startsWith(likePrefix)) return;
        const cid = tx.category_id;
        grouped[cid] = (grouped[cid] || 0) + Number(tx.amount || 0);
      });
      return {
        rows: makeRows(
          Object.entries(grouped).map(([category_id, spent]) => ({
            category_id: category_id === 'null' ? null : Number(category_id),
            spent,
          }))
        ),
      };
    }

    throw new Error(`Unhandled SQL in test db: ${normalized}`);
  }

  return { tables, executeSql };
}

function compileAndLoadModules(MockDate, db, platformOS = 'android') {
  const cache = {};
  const srcRoot = path.resolve(__dirname, '../src');

  function loadSourceModule(absPath) {
    if (cache[absPath]) return cache[absPath].exports;
    const code = fs.readFileSync(absPath, 'utf8');
    const transformed = babel.transformSync(code, {
      presets: ['babel-preset-expo'],
      filename: absPath,
    });
    const mod = { exports: {} };
    cache[absPath] = mod;

    const localRequire = (req) => {
      if (req.startsWith('@babel/runtime/')) return require(req);
      if (req === 'react-native') return { Platform: { OS: platformOS } };
      if (req.endsWith('/database/db') || req === '../database/db') {
        return { executeSql: db.executeSql };
      }
      if (req === './events') {
        return { emit: () => {}, on: () => () => {} };
      }
      if (req === './bills') {
        return { removeTransactionFromBill: async () => {} };
      }
      if (req === './categories') {
        return {
          getCategories: async () => db.tables.categories,
        };
      }
      if (req.startsWith('.')) {
        const resolved = path.resolve(path.dirname(absPath), `${req.replace(/\.js$/, '')}.js`);
        if (fs.existsSync(resolved)) {
          return loadSourceModule(resolved);
        }
      }
      throw new Error(`Unexpected require "${req}" from ${absPath}`);
    };

    const fn = new Function('module', 'exports', 'require', 'Date', transformed.code);
    fn(mod, mod.exports, localRequire, MockDate);
    return mod.exports;
  }

  return {
    budgets: loadSourceModule(path.join(srcRoot, 'services/budgets.js')),
    categoryBudgets: loadSourceModule(path.join(srcRoot, 'services/categoryBudgets.js')),
    transactions: loadSourceModule(path.join(srcRoot, 'services/transactions.js')),
    dateUtils: loadSourceModule(path.join(srcRoot, 'utils/dateUtils.js')),
  };
}

(async () => {
  console.log('Testing Budget Month Rollover at 12:01 AM IST (+05:30)...');

  // 2026-12-01 00:01:00 IST (+05:30) == 2026-11-30 18:31:00 UTC
  const DEC_1_0001_IST = RealDate.UTC(2026, 10, 30, 18, 31, 0, 0);
  const MockDate = createOffsetDateClass(DEC_1_0001_IST, 330);

  // Sanity check our MockDate accurately mirrors IST 12:01 AM on Dec 1
  const probe = new MockDate();
  assert.strictEqual(probe.getFullYear(), 2026);
  assert.strictEqual(probe.getMonth(), 11);
  assert.strictEqual(probe.getDate(), 1);
  assert.strictEqual(probe.getHours(), 0);
  assert.strictEqual(probe.getMinutes(), 1);
  assert.strictEqual(probe.toISOString(), '2026-11-30T18:31:00.000Z');

  // 1. Default getHomeBudgets() at 12:01 AM IST on Dec 1 must NOT leak November's budget
  {
    const db = createMemoryDb();
    db.tables.budgets.push({ id: 1, category_id: null, monthly_limit: 50000, month: '2026-11' });
    db.tables.transactions.push({
      id: 1,
      type: 'expense',
      amount: 12000,
      category_id: 2,
      date: '2026-11-15T10:00:00.000Z',
      transfer_group_id: null,
      is_counted: 1,
    });

    const { budgets } = compileAndLoadModules(MockDate, db);
    const homeBudgets = await budgets.getHomeBudgets();
    assert.deepStrictEqual(
      homeBudgets,
      [],
      'At 12:01 AM IST on Dec 1, getHomeBudgets() must not return 2026-11 budget'
    );
  }

  // 2. When 2026-12 budget exists, getHomeBudgets() at 12:01 AM IST returns December budget & Dec spend
  {
    const db = createMemoryDb();
    db.tables.budgets.push(
      { id: 1, category_id: null, monthly_limit: 50000, month: '2026-11' },
      { id: 2, category_id: null, monthly_limit: 60000, month: '2026-12' }
    );
    db.tables.transactions.push(
      {
        id: 1,
        type: 'expense',
        amount: 12000,
        category_id: 2,
        date: '2026-11-30T18:29:00.000Z', // 2026-11-30 23:59 IST
        transfer_group_id: null,
        is_counted: 1,
      },
      {
        id: 2,
        type: 'expense',
        amount: 500,
        category_id: 2,
        date: '2026-11-30T18:31:00.000Z', // 2026-12-01 00:01 IST
        transfer_group_id: null,
        is_counted: 1,
      }
    );

    const { budgets } = compileAndLoadModules(MockDate, db);
    const homeBudgets = await budgets.getHomeBudgets();
    assert.strictEqual(homeBudgets.length, 1, 'Should load December 2026-12 budget');
    assert.strictEqual(homeBudgets[0].budget.month, '2026-12');
    assert.strictEqual(homeBudgets[0].budget.monthly_limit, 60000);
    assert.strictEqual(homeBudgets[0].spent, 500, 'Must count 12:01 AM IST Dec 1 expense in December');
    assert.strictEqual(homeBudgets[0].remaining, 59500);
  }

  // 3. createBudget, getBudgetsForMonth, updateBudget, getBudgetsWithRemaining default to local 2026-12 at 12:01 AM IST
  {
    const db = createMemoryDb();
    db.tables.transactions.push({
      id: 1,
      type: 'expense',
      amount: 750,
      category_id: 2,
      date: '2026-11-30T18:31:00.000Z', // 2026-12-01 00:01 IST
      transfer_group_id: null,
      is_counted: 1,
    });
    const { budgets } = compileAndLoadModules(MockDate, db);
    const createdId = await budgets.createBudget({ category_id: null, monthly_limit: 45000 });
    assert.strictEqual(db.tables.budgets[0].month, '2026-12', 'createBudget must store local month 2026-12');

    const monthRows = await budgets.getBudgetsForMonth();
    assert.strictEqual(monthRows.length, 1);
    assert.strictEqual(monthRows[0].id, createdId);

    await budgets.updateBudget(createdId, { category_id: null, monthly_limit: 48000 });
    assert.strictEqual(db.tables.budgets[0].month, '2026-12', 'updateBudget must keep local month 2026-12');

    const withRemaining = await budgets.getBudgetsWithRemaining();
    assert.strictEqual(withRemaining.length, 1);
    assert.strictEqual(withRemaining[0].spent, 750, 'getBudgetsWithRemaining must count Dec 1 00:01 IST expense');
  }

  // 4. getCategoryBudgetSummary(12, 2026) counts Dec 1 00:01 IST transaction in December, excluding Nov 30 23:59 IST
  {
    const db = createMemoryDb();
    db.tables.categories.push({ id: 2, name: 'Food', icon: 'food', color: '#F59E0B' });
    db.tables.category_budgets.push({ id: 1, category_id: 2, amount: 5000, month: 12, year: 2026 });
    db.tables.transactions.push(
      {
        id: 1,
        type: 'expense',
        amount: 900,
        category_id: 2,
        date: '2026-11-30T18:29:00.000Z', // Nov 30 23:59 IST
        transfer_group_id: null,
        is_counted: 1,
      },
      {
        id: 2,
        type: 'expense',
        amount: 500,
        category_id: 2,
        date: '2026-11-30T18:31:00.000Z', // Dec 1 00:01 IST
        transfer_group_id: null,
        is_counted: 1,
      }
    );
    const { categoryBudgets } = compileAndLoadModules(MockDate, db);
    const summary = await categoryBudgets.getCategoryBudgetSummary(12, 2026);
    assert.strictEqual(summary.length, 1);
    assert.strictEqual(summary[0].spent, 500, 'Category budget summary must count Dec 1 00:01 IST expense');
    assert.strictEqual(summary[0].remaining, 4500);
  }

  // 5. dateUtils local helpers: getLocalMonthKey & getMsUntilNextLocalMidnight
  {
    const { dateUtils } = compileAndLoadModules(MockDate, createMemoryDb());
    assert.strictEqual(typeof dateUtils.getLocalMonthKey, 'function', 'dateUtils must export getLocalMonthKey');
    assert.strictEqual(dateUtils.getLocalMonthKey(new MockDate()), '2026-12');
    assert.strictEqual(typeof dateUtils.getMsUntilNextLocalMidnight, 'function', 'dateUtils must export getMsUntilNextLocalMidnight');
    const nov30_2359_ist = new MockDate(RealDate.UTC(2026, 10, 30, 18, 29, 0, 0));
    const msUntilMidnight = dateUtils.getMsUntilNextLocalMidnight(nov30_2359_ist);
    assert.strictEqual(msUntilMidnight, 60 * 1000, 'At 23:59:00 local, ms until midnight must be 60000ms');
  }

  // 5b. Web platform parity at 12:01 AM IST
  {
    const db = createMemoryDb();
    db.tables.categories.push({ id: 2, name: 'Food', icon: 'food', color: '#F59E0B' });
    db.tables.budgets.push(
      { id: 1, category_id: null, monthly_limit: 50000, month: '2026-11' },
      { id: 2, category_id: null, monthly_limit: 60000, month: '2026-12' }
    );
    db.tables.category_budgets.push({ id: 1, category_id: 2, amount: 5000, month: 12, year: 2026 });
    db.tables.transactions.push(
      {
        id: 1,
        type: 'expense',
        amount: 900,
        category_id: 2,
        date: '2026-11-30T18:29:00.000Z',
        transfer_group_id: null,
        is_counted: 1,
      },
      {
        id: 2,
        type: 'expense',
        amount: 500,
        category_id: 2,
        date: '2026-11-30T18:31:00.000Z',
        transfer_group_id: null,
        is_counted: 1,
      }
    );

    const { budgets, categoryBudgets } = compileAndLoadModules(MockDate, db, 'web');
    const homeBudgets = await budgets.getHomeBudgets();
    assert.strictEqual(homeBudgets.length, 1);
    assert.strictEqual(homeBudgets[0].budget.month, '2026-12');
    assert.strictEqual(homeBudgets[0].spent, 500);

    const summary = await categoryBudgets.getCategoryBudgetSummary(12, 2026);
    assert.strictEqual(summary[0].spent, 500);
  }

  // 5c. Negative UTC offset (UTC-5 at 2026-11-30 23:59 local == 2026-12-01T04:59:00Z UTC)
  {
    const EST_NOV_30_2359 = RealDate.UTC(2026, 11, 1, 4, 59, 0, 0);
    const EstDate = createOffsetDateClass(EST_NOV_30_2359, -300);
    const db = createMemoryDb();
    db.tables.budgets.push(
      { id: 1, category_id: null, monthly_limit: 50000, month: '2026-11' },
      { id: 2, category_id: null, monthly_limit: 60000, month: '2026-12' }
    );
    const { budgets } = compileAndLoadModules(EstDate, db);
    const homeBudgets = await budgets.getHomeBudgets();
    assert.strictEqual(homeBudgets.length, 1);
    assert.strictEqual(homeBudgets[0].budget.month, '2026-11', 'Must remain on local November before midnight in UTC-5');
  }

  // 6. HomeScreen & BudgetsScreen lifecycle, Babel compilation & explicit local month contracts
  {
    const filesToCompile = [
      '../src/utils/dateUtils.js',
      '../src/services/budgets.js',
      '../src/services/categoryBudgets.js',
      '../src/screens/HomeScreen.js',
      '../src/screens/BudgetsScreen.js',
    ];
    filesToCompile.forEach((rel) => {
      const abs = path.resolve(__dirname, rel);
      const res = babel.transformFileSync(abs, { presets: ['babel-preset-expo'] });
      assert(res && res.code, `${rel} must compile cleanly with Babel`);
    });

    const homeCode = fs.readFileSync(path.resolve(__dirname, '../src/screens/HomeScreen.js'), 'utf8');
    const budgetsScreenCode = fs.readFileSync(path.resolve(__dirname, '../src/screens/BudgetsScreen.js'), 'utf8');

    assert(
      homeCode.includes('getHomeBudgetsService(monthKey)') || homeCode.includes('getHomeBudgetsService(getLocalMonthKey'),
      'HomeScreen must pass explicit local monthKey to getHomeBudgetsService'
    );
    assert(homeCode.includes('AppState'), 'HomeScreen must listen to AppState active transitions for date/month rollover');
    assert(homeCode.includes('lastLoadedDateKeyRef'), 'HomeScreen must track lastLoadedDateKeyRef for focus/resume rollover');
    assert(homeCode.includes('getMsUntilNextLocalMidnight'), 'HomeScreen must schedule local midnight refresh');

    assert(
      budgetsScreenCode.includes('getBudgetsForMonth(monthKey') || budgetsScreenCode.includes('getBudgetsForMonth(liveMonthKey'),
      'BudgetsScreen must pass explicit local monthKey to getBudgetsForMonth'
    );
  }

  console.log('✓ All Budget Month Rollover tests passed!');
})().catch((err) => {
  console.error('✗ Budget Month Rollover test failed:', err);
  process.exit(1);
});
