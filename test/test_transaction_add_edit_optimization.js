const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

console.log('Testing Transaction Add/Edit Optimization, Query Scoping & Functional Parity...');

const root = path.resolve(__dirname, '..');

function loadTransformedModule(relPath, customRequire, { platformOS = 'android', mod = { exports: {} } } = {}) {
  const absPath = path.join(root, relPath);
  const code = fs.readFileSync(absPath, 'utf8');
  const transformed = babel.transformSync(code, {
    filename: absPath,
    caller: { name: 'metro', bundler: 'metro', platform: platformOS },
    presets: ['babel-preset-expo'],
    plugins: ['@babel/plugin-transform-modules-commonjs'],
    babelrc: false,
    configFile: false,
  });

  const sandbox = {
    module: mod,
    exports: mod.exports,
    console: { ...console, log: () => {}, warn: console.warn, error: console.error },
    Date,
    Intl,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    Promise,
    JSON,
    Boolean,
    Error,
    RegExp,
    setTimeout,
    clearTimeout,
    require: (reqPath) => {
      if (reqPath === 'react-native') return { Platform: { OS: platformOS } };
      if (reqPath.startsWith('@babel/runtime')) return require(reqPath);
      return customRequire(reqPath, absPath);
    },
  };

  vm.runInNewContext(transformed.code, sandbox, { filename: `${relPath}.compiled.js` });
  return mod.exports;
}

function makeRows(arr) {
  return {
    length: arr.length,
    _array: arr,
    item(i) {
      return arr[i];
    },
  };
}

function createRealisticDb({ txCount = 2500 } = {}) {
  const tables = {
    categories: [
      { id: 1, name: 'Food', type: 'expense', icon: 'food', color: '#EF4444', is_active: 1 },
      { id: 2, name: 'Salary', type: 'income', icon: 'cash', color: '#10B981', is_active: 1 },
      { id: 3, name: 'Utilities', type: 'expense', icon: 'flash', color: '#F59E0B', is_active: 1 },
    ],
    sources: [
      { id: 1, name: 'HDFC Bank', type: 'bank', initial_balance: 50000, is_active: 1, icon: 'bank', color: '#2563EB' },
      { id: 2, name: 'Cash', type: 'cash', initial_balance: 5000, is_active: 1, icon: 'cash', color: '#10B981' },
      { id: 3, name: 'HDFC Regalia', type: 'credit_card', initial_balance: 0, is_active: 1, icon: 'credit-card-outline', color: '#7C3AED' },
      { id: 4, name: 'ICICI Coral', type: 'credit_card', initial_balance: 0, is_active: 1, icon: 'credit-card-outline', color: '#DC2626' },
    ],
    credit_cards: [
      {
        id: 1,
        name: 'HDFC Regalia',
        source_id: 3,
        credit_limit: 200000,
        outstanding: 0,
        available_limit: 200000,
        statement_day: 15,
        due_after_days: 15,
        minimum_due_percent: 5,
        interest_rate_percent: 0,
        status: 'active',
        payment_bill_id: 100,
      },
      {
        id: 2,
        name: 'ICICI Coral',
        source_id: 4,
        credit_limit: 100000,
        outstanding: 0,
        available_limit: 100000,
        statement_day: 10,
        due_after_days: 15,
        minimum_due_percent: 5,
        interest_rate_percent: 0,
        status: 'active',
        payment_bill_id: 101,
      },
    ],
    bills: [
      {
        id: 100,
        name: 'HDFC Regalia',
        amount: 0,
        due_date: null,
        status: 'pending',
        is_recurring: 1,
        recurrence_type: 'monthly',
        recurrence_interval: 1,
        category_id: null,
        source_id: null,
        notes: 'Recurring payment template for HDFC Regalia',
        is_paid: 0,
        parent_bill_id: null,
        deleted_at: null,
      },
      {
        id: 101,
        name: 'ICICI Coral',
        amount: 0,
        due_date: null,
        status: 'pending',
        is_recurring: 1,
        recurrence_type: 'monthly',
        recurrence_interval: 1,
        category_id: null,
        source_id: null,
        notes: 'Recurring payment template for ICICI Coral',
        is_paid: 0,
        parent_bill_id: null,
        deleted_at: null,
      },
      {
        id: 200,
        name: 'Electricity Bill',
        amount: 1850,
        due_date: new Date().toISOString().slice(0, 10),
        status: 'pending',
        is_recurring: 0,
        category_id: 3,
        source_id: 1,
        notes: 'Monthly power bill',
        is_paid: 0,
        parent_bill_id: null,
        deleted_at: null,
      },
      {
        id: 201,
        name: 'Internet Bill',
        amount: 999,
        due_date: new Date().toISOString().slice(0, 10),
        status: 'paid',
        is_recurring: 0,
        category_id: 3,
        source_id: 1,
        notes: 'Fiber',
        is_paid: 1,
        linked_transaction_id: 10,
        parent_bill_id: null,
        deleted_at: null,
      },
    ],
    bill_linked_transactions: [{ id: 1, bill_id: 201, transaction_id: 10 }],
    bill_deleted_occurrences: [],
    credit_card_statements: [],
    loans: [
      {
        id: 1,
        loan_name: 'Bike Loan',
        loan_type: 'Auto',
        lender: 'HDFC',
        loan_direction: 'BORROWED',
        principal_amount: 100000,
        original_principal_amount: 100000,
        interest_rate: 10,
        tenure_months: 24,
        emi_amount: 4614,
        emi_day: 5,
        outstanding_amount: 100000,
        principal_paid: 0,
        interest_paid: 0,
        total_paid: 0,
        remaining_months: 24,
        status: 'Active',
        transaction_id: null,
      },
    ],
    loan_payments: [],
    notifications: [
      { id: 1, type: 'BILL_DUE', enabled: 1, hour: 9, minute: 0, reference_id: null },
      { id: 2, type: 'LOAN_EMI', enabled: 1, hour: 9, minute: 0, reference_id: null },
      { id: 3, type: 'STATEMENT_GENERATED', enabled: 0, hour: 9, minute: 0, reference_id: null },
    ],
    transactions: [],
  };

  const nextIds = {
    transactions: 1,
    bills: 300,
    bill_linked_transactions: 10,
    credit_card_statements: 1,
    loan_payments: 1,
    notifications: 10,
  };

  const now = new Date();
  for (let i = 0; i < txCount; i++) {
    const id = nextIds.transactions++;
    const daysAgo = (i % 180) + 1;
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12, 0, 0);
    const sourceId = i % 20 === 0 ? 3 : (i % 2) + 1;
    tables.transactions.push({
      id,
      type: i % 10 === 5 ? 'income' : 'expense',
      amount: id === 10 ? 999 : 100 + (i % 500),
      category_id: i % 10 === 0 ? 2 : 1,
      source_id: sourceId,
      date: d.toISOString(),
      notes: `Merchant #${i % 40}`,
      bill_id: id === 10 ? 201 : null,
      transfer_group_id: null,
      direction: null,
      loan_id: null,
      loan_payment_type: null,
      principal_component: null,
      interest_component: null,
      outstanding_after_payment: null,
      linked_date: null,
      is_counted: 1,
    });
  }

  const sqlCalls = [];
  let batchCalls = 0;

  async function executeSql(sql, params = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    const lower = normalized.toLowerCase();
    sqlCalls.push({ sql: normalized, params });

    if (lower.startsWith('create table') || lower.startsWith('alter table') || lower.startsWith('create index')) {
      return { rows: makeRows([]), rowsAffected: 0 };
    }

    // INSERT
    if (lower.startsWith('insert')) {
      const m = normalized.match(/^insert(?:\s+or\s+ignore)?\s+into\s+([a-zA-Z0-9_]+)\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)/i);
      if (!m) throw new Error(`Mock unhandled INSERT: ${normalized}`);
      const table = m[1];
      const cols = m[2].split(',').map((c) => c.trim());
      const valsRaw = m[3].split(',').map((v) => v.trim());
      const obj = { id: nextIds[table]++ };
      let pIdx = 0;
      for (let i = 0; i < cols.length; i++) {
        const expr = valsRaw[i];
        if (expr === '?') obj[cols[i]] = params[pIdx++];
        else if (/^datetime\(/i.test(expr)) obj[cols[i]] = new Date().toISOString();
        else if (/^\d+$/.test(expr)) obj[cols[i]] = Number(expr);
        else obj[cols[i]] = expr.replace(/^['"]|['"]$/g, '');
      }
      if (!tables[table]) tables[table] = [];
      if (/insert\s+or\s+ignore/i.test(normalized) && table === 'bill_linked_transactions') {
        const exists = tables[table].some(
          (r) => Number(r.bill_id) === Number(obj.bill_id) && Number(r.transaction_id) === Number(obj.transaction_id)
        );
        if (exists) return { insertId: null, rowsAffected: 0, rows: makeRows([]) };
      }
      tables[table].push(obj);
      return { insertId: obj.id, rowsAffected: 1, rows: makeRows([]) };
    }

    // DELETE
    if (lower.startsWith('delete from')) {
      const m = normalized.match(/^delete from ([a-zA-Z0-9_]+)(?: where (.+))?$/i);
      const table = m[1];
      const where = m[2];
      const before = tables[table].length;
      if (!where) {
        tables[table] = [];
        return { rowsAffected: before, rows: makeRows([]) };
      }
      if (/^id = \?$/i.test(where)) {
        tables[table] = tables[table].filter((r) => Number(r.id) !== Number(params[0]));
      } else if (/^loan_id = \?$/i.test(where)) {
        tables[table] = tables[table].filter((r) => Number(r.loan_id) !== Number(params[0]));
      } else if (/^bill_id = \? and transaction_id = \?$/i.test(where)) {
        tables[table] = tables[table].filter(
          (r) => !(Number(r.bill_id) === Number(params[0]) && Number(r.transaction_id) === Number(params[1]))
        );
      } else if (/^type = \?$/i.test(where)) {
        tables[table] = tables[table].filter((r) => r.type !== params[0]);
      } else {
        throw new Error(`Mock unhandled DELETE: ${normalized}`);
      }
      return { rowsAffected: before - tables[table].length, rows: makeRows([]) };
    }

    // UPDATE
    if (lower.startsWith('update ')) {
      if (lower.startsWith('update bills set deleted_at = null')) {
        return { rowsAffected: 0, rows: makeRows([]) };
      }
      const m = normalized.match(/^update ([a-zA-Z0-9_]+) set (.+?) where (.+)$/i);
      if (!m) throw new Error(`Mock unhandled UPDATE: ${normalized}`);
      const table = m[1];
      const setParts = m[2].split(',').map((s) => s.trim());
      const where = m[3].trim();
      let pIdx = 0;
      const assignments = setParts.map((part) => {
        const eq = part.indexOf('=');
        const col = part.slice(0, eq).trim();
        const rhs = part.slice(eq + 1).trim();
        if (rhs === '?') return { col, val: params[pIdx++] };
        if (/^datetime\(/i.test(rhs)) return { col, val: new Date().toISOString() };
        if (rhs.toLowerCase() === 'null') return { col, val: null };
        if (/^-?\d+(\.\d+)?$/.test(rhs)) return { col, val: Number(rhs) };
        if (rhs === 'closing_balance') return { col, copyCol: 'closing_balance' };
        return { col, val: rhs.replace(/^['"]|['"]$/g, '') };
      });

      const matchRow = (r) => {
        if (/^id = \?$/i.test(where)) return Number(r.id) === Number(params[pIdx]);
        if (/^bill_id = \?$/i.test(where)) return Number(r.bill_id) === Number(params[pIdx]);
        if (/^id = \? and bill_id = \?$/i.test(where)) {
          return Number(r.id) === Number(params[pIdx]) && Number(r.bill_id) === Number(params[pIdx + 1]);
        }
        throw new Error(`Mock unhandled UPDATE WHERE: ${normalized}`);
      };

      let affected = 0;
      for (const r of tables[table]) {
        if (matchRow(r)) {
          affected++;
          for (const a of assignments) {
            r[a.col] = a.copyCol ? r[a.copyCol] : a.val;
          }
        }
      }
      return { rowsAffected: affected, rows: makeRows([]) };
    }

    // SELECT queries
    if (lower.includes('select coalesce(sum(case when type')) {
      const sourceId = Number(params[0]);
      const outstanding = tables.transactions
        .filter((t) => Number(t.source_id) === sourceId)
        .reduce((acc, t) => acc + (t.type === 'expense' ? Number(t.amount || 0) : t.type === 'income' ? -Number(t.amount || 0) : 0), 0);
      return { rows: makeRows([{ outstanding }]) };
    }

    if (lower.includes('select source_id, type, sum(amount) as total from transactions')) {
      const grouped = new Map();
      for (const t of tables.transactions) {
        if (t.source_id == null) continue;
        const k = `${t.source_id}|${t.type}`;
        if (!grouped.has(k)) grouped.set(k, { source_id: t.source_id, type: t.type, total: 0 });
        grouped.get(k).total += Number(t.amount || 0);
      }
      return { rows: makeRows(Array.from(grouped.values())) };
    }

    if (lower.includes('group by lower(t.notes), t.type')) {
      const map = new Map();
      for (const t of tables.transactions) {
        if (!t.notes || t.transfer_group_id) continue;
        const k = `${String(t.notes).toLowerCase()}|${t.type}`;
        const cat = tables.categories.find((c) => Number(c.id) === Number(t.category_id));
        if (!map.has(k)) {
          map.set(k, {
            category_id: t.category_id,
            type: t.type,
            notes: t.notes,
            last_used: t.date,
            usage_count: 1,
            category_name: cat?.name || null,
            icon: cat?.icon || null,
            color: cat?.color || null,
          });
        } else {
          const prev = map.get(k);
          prev.usage_count += 1;
          if (t.date > prev.last_used) prev.last_used = t.date;
        }
      }
      return { rows: makeRows(Array.from(map.values())) };
    }

    if (lower.includes('select category_id, count(*) as count from transactions')) {
      const cutoff = params[0];
      const map = new Map();
      for (const t of tables.transactions) {
        if (t.type !== 'transfer' && t.date >= cutoff && t.category_id != null) {
          map.set(t.category_id, (map.get(t.category_id) || 0) + 1);
        }
      }
      return { rows: makeRows(Array.from(map.entries()).map(([category_id, count]) => ({ category_id, count }))) };
    }

    if (lower.includes('select source_id, count(*) as count from transactions')) {
      const cutoff = params[0];
      const map = new Map();
      for (const t of tables.transactions) {
        if (t.date >= cutoff && t.source_id != null) {
          map.set(t.source_id, (map.get(t.source_id) || 0) + 1);
        }
      }
      return { rows: makeRows(Array.from(map.entries()).map(([source_id, count]) => ({ source_id, count }))) };
    }

    if (lower.includes('from transactions') && lower.includes('source_id in (')) {
      const sSet = new Set(params.map(Number));
      return { rows: makeRows(tables.transactions.filter((t) => sSet.has(Number(t.source_id)))) };
    }

    if (lower.includes('from transactions') && /\bwhere id in \(/i.test(lower)) {
      const idSet = new Set(params.map(Number));
      return { rows: makeRows(tables.transactions.filter((t) => idSet.has(Number(t.id)))) };
    }

    if (lower.includes('from transactions') && lower.includes('source_id = ?')) {
      const sid = Number(params[0]);
      return { rows: makeRows(tables.transactions.filter((t) => Number(t.source_id) === sid)) };
    }

    if (lower.includes('from transactions') && lower.includes('loan_id = ?')) {
      const lid = Number(params[0]);
      return { rows: makeRows(tables.transactions.filter((t) => Number(t.loan_id) === lid).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) };
    }

    if (lower.includes('from transactions') && lower.includes('transfer_group_id = ?')) {
      const gid = String(params[0]);
      return { rows: makeRows(tables.transactions.filter((t) => String(t.transfer_group_id) === gid)) };
    }

    if (lower.includes('from transactions') && lower.includes('where id = ?')) {
      const id = Number(params[0]);
      return { rows: makeRows(tables.transactions.filter((t) => Number(t.id) === id)) };
    }

    if (lower.includes('from transactions') && lower.includes('transfer_group_id is not null')) {
      return { rows: makeRows(tables.transactions.filter((t) => t.transfer_group_id != null && t.transfer_group_id !== '')) };
    }

    if (lower === 'select * from transactions' || lower === 'select id, amount, transfer_group_id, type, direction from transactions') {
      return { rows: makeRows([...tables.transactions]) };
    }

    if (lower.includes('from categories')) {
      return { rows: makeRows([...tables.categories]) };
    }

    if (lower.includes('from sources')) {
      if (lower.includes('where id = ?')) {
        return { rows: makeRows(tables.sources.filter((s) => Number(s.id) === Number(params[0]))) };
      }
      if (lower.includes('id in (')) {
        const sSet = new Set(params.map(Number));
        return { rows: makeRows(tables.sources.filter((s) => sSet.has(Number(s.id)))) };
      }
      return { rows: makeRows([...tables.sources]) };
    }

    if (lower.includes('from credit_cards')) {
      let rows = [...tables.credit_cards];
      if (lower.includes('where id = ?')) rows = rows.filter((c) => Number(c.id) === Number(params[0]));
      else if (lower.includes('where source_id = ?')) rows = rows.filter((c) => Number(c.source_id) === Number(params[0]));
      else if (lower.includes('where source_id in (')) {
        const pCount = (lower.match(/\?/g) || []).length;
        const set = new Set(params.slice(0, pCount).map(Number));
        rows = rows.filter((c) => set.has(Number(c.source_id)));
      } else if (lower.includes('where id in (')) {
        const set = new Set(params.map(Number));
        rows = rows.filter((c) => set.has(Number(c.id)));
      }
      if (lower.includes("status = 'active'")) rows = rows.filter((c) => c.status === 'active');
      return { rows: makeRows(rows) };
    }

    if (lower.includes('from credit_card_statements')) {
      let rows = [...tables.credit_card_statements];
      if (lower.includes('where card_id = ?')) rows = rows.filter((s) => Number(s.card_id) === Number(params[0]));
      else if (lower.includes('where card_id in (')) {
        const set = new Set(params.map(Number));
        rows = rows.filter((s) => set.has(Number(s.card_id)));
      } else if (lower.includes('where bill_id = ?')) rows = rows.filter((s) => Number(s.bill_id) === Number(params[0]));
      else if (lower.includes('where id = ?')) rows = rows.filter((s) => Number(s.id) === Number(params[0]));
      return { rows: makeRows(rows) };
    }

    if (lower.includes('from bill_linked_transactions blt join transactions')) {
      const bid = Number(params[0]);
      const links = tables.bill_linked_transactions.filter((l) => Number(l.bill_id) === bid);
      const out = links
        .map((l) => tables.transactions.find((t) => Number(t.id) === Number(l.transaction_id)))
        .filter(Boolean);
      return { rows: makeRows(out) };
    }

    if (lower.includes('from bill_linked_transactions')) {
      if (lower.includes('where bill_id = ?')) {
        return { rows: makeRows(tables.bill_linked_transactions.filter((l) => Number(l.bill_id) === Number(params[0]))) };
      }
      if (lower.includes('where bill_id in (')) {
        const set = new Set(params.map(Number));
        return { rows: makeRows(tables.bill_linked_transactions.filter((l) => set.has(Number(l.bill_id)))) };
      }
      if (lower.includes('where transaction_id in (')) {
        const set = new Set(params.map(Number));
        return { rows: makeRows(tables.bill_linked_transactions.filter((l) => set.has(Number(l.transaction_id)))) };
      }
      return { rows: makeRows([...tables.bill_linked_transactions]) };
    }

    if (lower.includes('from bills b left join bill_linked_transactions')) {
      const half = params.length / 2;
      const txSet = new Set(params.slice(0, half).map(Number));
      const matchedBillIds = new Set();
      for (const l of tables.bill_linked_transactions) {
        if (txSet.has(Number(l.transaction_id))) matchedBillIds.add(Number(l.bill_id));
      }
      for (const b of tables.bills) {
        if (b.linked_transaction_id != null && txSet.has(Number(b.linked_transaction_id))) {
          matchedBillIds.add(Number(b.id));
        }
      }
      const includeDeleted = !lower.includes('b.deleted_at is null');
      return {
        rows: makeRows(tables.bills.filter((b) => matchedBillIds.has(Number(b.id)) && (includeDeleted || !b.deleted_at))),
      };
    }

    if (lower.includes('from bills')) {
      let rows = [...tables.bills];
      if (lower.includes('where id = ?')) rows = rows.filter((b) => Number(b.id) === Number(params[0]));
      else if (lower.includes('where parent_bill_id = ?')) rows = rows.filter((b) => Number(b.parent_bill_id) === Number(params[0]));
      else if (lower.includes('where id in (')) {
        const idCount = (lower.match(/\?/g) || []).length;
        const set = new Set(params.slice(0, idCount).map(Number));
        rows = rows.filter((b) => set.has(Number(b.id)) || set.has(Number(b.parent_bill_id)));
      }
      if (lower.includes('deleted_at is null')) rows = rows.filter((b) => !b.deleted_at);
      if (lower.includes('is_paid = 0')) rows = rows.filter((b) => Number(b.is_paid) === 0);
      if (lower.includes('is_recurring = 0')) rows = rows.filter((b) => Number(b.is_recurring) === 0);
      return { rows: makeRows(rows) };
    }

    if (lower.includes('from loans')) {
      if (lower.includes('where id = ?')) {
        return { rows: makeRows(tables.loans.filter((l) => Number(l.id) === Number(params[0]))) };
      }
      return { rows: makeRows([...tables.loans]) };
    }

    if (lower.includes('from notifications')) {
      if (lower.includes('where type = ?')) {
        return { rows: makeRows(tables.notifications.filter((n) => n.type === params[0])) };
      }
      return { rows: makeRows([...tables.notifications]) };
    }

    throw new Error(`Mock unhandled SQL: ${normalized}`);
  }

  async function executeBatch(statements = []) {
    batchCalls += 1;
    for (const stmt of statements) {
      await executeSql(stmt.sql, stmt.params || []);
    }
  }

  return {
    tables,
    sqlCalls,
    getBatchCalls: () => batchCalls,
    resetLogs: () => {
      sqlCalls.length = 0;
      batchCalls = 0;
    },
    executeSql,
    executeBatch,
  };
}

function buildServiceBundle(db, { platformOS = 'android' } = {}) {
  const cache = {};
  const listeners = {};
  const eventsMock = {
    on: (ev, cb) => {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(cb);
      return () => eventsMock.off(ev, cb);
    },
    off: (ev, cb) => {
      if (!listeners[ev]) return;
      const idx = listeners[ev].indexOf(cb);
      if (idx !== -1) listeners[ev].splice(idx, 1);
    },
    emit: (ev, payload) => {
      emittedEvents.push({ ev, payload });
      (listeners[ev] || []).slice().forEach((cb) => {
        try { cb(payload); } catch (_) {}
      });
    },
  };
  const emittedEvents = [];
  let scheduledNotifs = 0;
  let cancelledNotifs = 0;

  const expoNotificationsMock = {
    setNotificationHandler: () => {},
    scheduleNotificationAsync: async () => {
      scheduledNotifs += 1;
      return `notif-${scheduledNotifs}`;
    },
    cancelScheduledNotificationAsync: async () => {
      cancelledNotifs += 1;
    },
    cancelAllScheduledNotificationsAsync: async () => {},
    addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
  };

  function resolveService(reqPath, fromAbs) {
    if (reqPath === '../database/db') return { executeSql: db.executeSql, executeBatch: db.executeBatch };
    if (reqPath === '../database/notifications') {
      return {
        getNotificationByType: async (type) => db.tables.notifications.find((n) => n.type === type) || null,
        isNotificationEnabled: async (type) =>
          Boolean(db.tables.notifications.find((n) => n.type === type)?.enabled),
      };
    }
    if (reqPath === './events' || reqPath === '../services/events') return eventsMock;
    if (reqPath === 'expo-notifications') return expoNotificationsMock;
    if (reqPath.startsWith('.')) {
      const targetAbs = path.resolve(path.dirname(fromAbs), `${reqPath.replace(/\.js$/, '')}.js`);
      const rel = path.relative(root, targetAbs).replace(/\\/g, '/');
      if (!cache[rel]) {
        const mod = { exports: {} };
        cache[rel] = mod.exports;
        loadTransformedModule(rel, resolveService, { platformOS, mod });
        cache[rel] = mod.exports;
      }
      return cache[rel];
    }
    throw new Error(`Unexpected require ${reqPath} from ${fromAbs}`);
  }

  const transactions = resolveService('./src/services/transactions', path.join(root, 'dummy.js'));
  const creditCards = resolveService('./src/services/creditCards', path.join(root, 'dummy.js'));
  const creditCardScheduler = resolveService('./src/services/creditCardScheduler', path.join(root, 'dummy.js'));
  const bills = resolveService('./src/services/bills', path.join(root, 'dummy.js'));
  const loans = resolveService('./src/services/loans', path.join(root, 'dummy.js'));

  return {
    transactions,
    creditCards,
    creditCardScheduler,
    bills,
    loans,
    emittedEvents,
    getNotifCounts: () => ({ scheduledNotifs, cancelledNotifs }),
    resetMetrics: () => {
      db.resetLogs();
      emittedEvents.length = 0;
      scheduledNotifs = 0;
      cancelledNotifs = 0;
    },
  };
}

async function run() {
  // 1. Structural contracts for hidden UI modals, lazy mounting, DB pragmas/indexes, and blurred screen deferrals
  const dbSrc = fs.readFileSync(path.join(root, 'src/database/db.js'), 'utf8');
  const initSrc = fs.readFileSync(path.join(root, 'src/database/init.js'), 'utf8');
  const formSrc = fs.readFileSync(path.join(root, 'src/components/TransactionForm.js'), 'utf8');
  const pickerSrc = fs.readFileSync(path.join(root, 'src/components/SearchableItemPickerModal.js'), 'utf8');
  const datePickerSrc = fs.readFileSync(path.join(root, 'src/components/MuiDateTimePicker.js'), 'utf8');
  const homeSrc = fs.readFileSync(path.join(root, 'src/screens/HomeScreen.js'), 'utf8');
  const reportsSrc = fs.readFileSync(path.join(root, 'src/screens/ReportsScreen.js'), 'utf8');
  const spendAreasSrc = fs.readFileSync(path.join(root, 'src/screens/SpendAreasDashboard.js'), 'utf8');
  const loanListSrc = fs.readFileSync(path.join(root, 'src/screens/LoanListScreen.js'), 'utf8');
  const loanDetailsSrc = fs.readFileSync(path.join(root, 'src/screens/LoanDetailsScreen.js'), 'utf8');

  assert(dbSrc.includes('journal_mode = WAL') && dbSrc.includes('executeBatch'), 'db.js must enable WAL pragma and export executeBatch');
  assert(initSrc.includes('idx_transactions_source_id') && initSrc.includes('idx_bill_linked_tx_bill_id') && initSrc.includes('idx_credit_cards_source_id'), 'init.js must create hot lookup indexes');
  assert(formSrc.includes('showCategoryCreateModal &&') && formSrc.includes('showSourceCreateModal &&'), 'TransactionForm must lazy-render CategoryCreateScreen and SourceCreateScreen modals only when visible');
  assert(pickerSrc.includes('if (!visible) return null'), 'SearchableItemPickerModal must return null when hidden');
  assert(datePickerSrc.includes('if (!visible) return null'), 'MuiDateTimePicker must return null when hidden');
  assert(homeSrc.includes('isFocused'), 'HomeScreen must defer reloads when blurred');
  assert(reportsSrc.includes('isFocused'), 'ReportsScreen must defer reloads when blurred');
  assert(spendAreasSrc.includes('isFocused'), 'SpendAreasDashboard must defer reloads when blurred');
  assert(loanListSrc.includes('isFocused'), 'LoanListScreen must defer reloads when blurred');
  assert(loanDetailsSrc.includes('isFocused'), 'LoanDetailsScreen must defer reloads when blurred');

  // 2. Runtime service optimization & parity checks
  console.log('1. Checking structural contracts OK; building service bundle...');
  const db = createRealisticDb({ txCount: 2500 });
  const env = buildServiceBundle(db, { platformOS: 'android' });
  console.log('2. Service bundle built; running runtime tests...');

  // 2a. Note suggestions & usage cache
  env.resetMetrics();
  const notes1 = await env.transactions.getTransactionNoteSuggestions();
  assert(notes1.length > 0, 'Must return note suggestions');
  const firstSqlCount = db.sqlCalls.length;
  assert(firstSqlCount > 0);
  env.resetMetrics();
  const notes2 = await env.transactions.getTransactionNoteSuggestions();
  assert.strictEqual(db.sqlCalls.length, 0, 'Repeated getTransactionNoteSuggestions must hit cache with 0 SQL calls');
  assert.strictEqual(notes2.length, notes1.length);

  // 2b. getBillsForTransaction & getAvailableBillsForTransactionLink must NOT scan full transactions table
  env.resetMetrics();
  const linked = await env.bills.getBillsForTransaction(10, true);
  assert.strictEqual(linked.length, 1);
  const avail = await env.bills.getAvailableBillsForTransactionLink(10, linked);
  assert(avail.some((b) => b.id === 200), 'Unpaid bill must appear in available bills');
  assert(!avail.some((b) => b.id === 201), 'Paid bill must not appear in available bills');
  const fullTxScans = db.sqlCalls.filter(
    (c) =>
      c.sql.toLowerCase().includes('from transactions') &&
      !c.sql.toLowerCase().includes('where ')
  );
  assert.strictEqual(fullTxScans.length, 0, `Must NEVER full-scan transactions when loading bills for form (found ${fullTxScans.length})`);

  // 2c. Non-card transaction create & update must NOT run credit card statement scheduler or bill table scans
  env.resetMetrics();
  const createdId = await env.transactions.createTransaction({
    type: 'expense',
    amount: 350,
    category_id: 1,
    source_id: 2, // Cash
    date: new Date().toISOString(),
    notes: 'Coffee',
  });
  await env.creditCardScheduler.onCardTransactionChanged(2);
  const schedulerQueriesOnCash = db.sqlCalls.filter((c) => c.sql.toLowerCase().includes('credit_card_statements'));
  assert.strictEqual(schedulerQueriesOnCash.length, 0, 'Cash transaction must never touch credit_card_statements');
  assert.strictEqual(
    env.emittedEvents.filter((e) => e.ev === 'transactionsChanged').length,
    1,
    'createTransaction must emit transactionsChanged once'
  );

  // Check note suggestions cache invalidated after createTransaction
  env.resetMetrics();
  const notesAfterCreate = await env.transactions.getTransactionNoteSuggestions();
  assert(db.sqlCalls.length > 0, 'Cache must invalidate after transaction creation');
  assert(notesAfterCreate.some((n) => n.notes === 'Coffee'), 'New note must appear in suggestions');

  // 2d. Credit Card transaction add + scoped scheduler parity (must NOT load non-card txs or touch unrelated cards)
  env.resetMetrics();
  const ccTxDate = new Date(Date.now() - 35 * 86400 * 1000).toISOString();
  const ccTxId = await env.transactions.createTransaction(
    {
      type: 'expense',
      amount: 1200,
      category_id: 1,
      source_id: 3, // HDFC Regalia
      date: ccTxDate,
      notes: 'Flight ticket',
    },
    { skipCreditCardRefresh: true }
  );
  await env.creditCardScheduler.onCardTransactionChanged(3);

  const ccTxQueries = db.sqlCalls.filter((c) => c.sql.toLowerCase().includes('from transactions'));
  assert(
    ccTxQueries.every((c) => c.sql.toLowerCase().includes('source_id')),
    'Scoped credit card sync must only query transactions for the affected card source_id'
  );
  const iciciQueries = db.sqlCalls.filter(
    (c) => c.sql.toLowerCase().includes('credit_cards') && c.params.includes(2)
  );
  assert.strictEqual(iciciQueries.length, 0, 'Touching HDFC Regalia must not refresh unrelated ICICI Coral');

  const hdfcCard = db.tables.credit_cards.find((c) => c.id === 1);
  const expectedHdfcOutstanding = db.tables.transactions
    .filter((t) => Number(t.source_id) === 3)
    .reduce((acc, t) => acc + (t.type === 'expense' ? t.amount : -t.amount), 0);
  assert.strictEqual(hdfcCard.outstanding, expectedHdfcOutstanding, 'Card outstanding must stay 100% accurate');
  assert.strictEqual(hdfcCard.available_limit, 200000 - expectedHdfcOutstanding, 'Card available limit must stay 100% accurate');
  assert(db.tables.credit_card_statements.some((s) => s.card_id === 1), 'Past cycle statement must be generated for card 1');

  // Edit that CC transaction -> updates statement & card outstanding accurately
  env.resetMetrics();
  await env.transactions.updateTransaction(ccTxId, { amount: 1500 }, { skipCreditCardRefresh: true });
  await env.creditCardScheduler.onCardTransactionChanged(3);
  const hdfcCardAfterEdit = db.tables.credit_cards.find((c) => c.id === 1);
  assert.strictEqual(hdfcCardAfterEdit.outstanding, expectedHdfcOutstanding + 300, 'Edited card tx must update outstanding accurately');

  // 2e. Non-CC Bill link/unlink must NOT run credit card scheduler
  env.resetMetrics();
  await env.bills.linkBillToTransaction(200, createdId);
  assert(
    !db.sqlCalls.some((c) => c.sql.toLowerCase().includes('select * from transactions')),
    'Linking regular bill must not scan entire transactions table'
  );
  assert(
    !db.sqlCalls.some((c) => c.sql.toLowerCase().includes('from credit_cards where status') || c.sql.toLowerCase().includes('select * from credit_cards')),
    'Linking regular bill must not run full credit card scheduler'
  );
  const bill200 = db.tables.bills.find((b) => b.id === 200);
  assert.strictEqual(bill200.status, 'partially_paid', 'Partially paid bill status must match exact logic');

  // 2f. Loan link & recalculation uses batch transaction and preserves exact numbers
  env.resetMetrics();
  const emiTxId = await env.transactions.createTransaction({
    type: 'expense',
    amount: 5000,
    category_id: 1,
    source_id: 1, // HDFC Bank
    date: new Date().toISOString(),
    notes: 'Bike EMI',
  });
  await env.loans.linkTransactionToLoan(emiTxId, 1, { paymentType: 'EMI' });
  assert(db.getBatchCalls() >= 1, 'recalculateLoanFromLinkedTransactions must execute SQL writes in a batch transaction');
  const loan1 = db.tables.loans.find((l) => l.id === 1);
  assert.strictEqual(loan1.total_paid, 5000);
  assert(loan1.outstanding_amount < 100000, 'Loan outstanding must decrease after EMI link');

  // 3. Babel compile check on all modified source files
  const filesToCompile = [
    'src/database/db.js',
    'src/database/init.js',
    'src/services/transactions.js',
    'src/services/creditCards.js',
    'src/services/creditCardScheduler.js',
    'src/services/bills.js',
    'src/services/loans.js',
    'src/services/notificationService.js',
    'src/components/TransactionForm.js',
    'src/components/SearchableItemPickerModal.js',
    'src/components/MuiDateTimePicker.js',
    'src/components/ResponsiveBottomSheet.js',
    'src/screens/HomeScreen.js',
    'src/screens/ReportsScreen.js',
    'src/screens/SpendAreasDashboard.js',
    'src/screens/LoanListScreen.js',
    'src/screens/LoanDetailsScreen.js',
  ];
  console.log('3. Runtime tests OK; checking Babel compilation...');
  for (const rel of filesToCompile) {
    const abs = path.join(root, rel);
    const out = babel.transformFileSync(abs, {
      caller: { name: 'metro', bundler: 'metro', platform: 'android' },
      presets: ['babel-preset-expo'],
      babelrc: false,
      configFile: false,
    });
    assert(out && out.code, `${rel} must compile cleanly with Babel`);
  }

  console.log('✓ All Transaction Add/Edit Optimization & Parity tests passed!');
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
