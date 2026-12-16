const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

const billsPath = path.resolve(__dirname, '../src/services/bills.js');
const billUtilsPath = path.resolve(__dirname, '../src/services/billUtils.js');
const backupPath = path.resolve(__dirname, '../src/services/backup.js');
const sliceUtilsPath = path.resolve(__dirname, '../src/utils/backupSliceUtils.js');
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

function createIntegrationHarness({ enforceUniqueBillOccurrenceIndex = true } = {}) {
  const storage = new Map();
  const mockLocalStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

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
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (cb) => setTimeout(cb, 0),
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

  const rawDbMod = loadModule(dbPath, 'db.js', (r) => {
    if (r === 'react-native') return { Platform: { OS: 'web' } };
    if (r === 'expo-sqlite') return {};
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in db.js: ${r}`);
  });

  function readRawTable(table) {
    return JSON.parse(mockLocalStorage.getItem('mm_db_' + table) || '[]');
  }

  function writeRawTable(table, rows) {
    mockLocalStorage.setItem('mm_db_' + table, JSON.stringify(rows));
    const maxId = rows.reduce((m, r) => Math.max(m, Number(r.id || 0)), 0);
    mockLocalStorage.setItem('mm_db_' + table + '_meta', JSON.stringify({ nextId: maxId + 1 }));
  }

  function assertBillUniqueIndexIntegrity() {
    if (!enforceUniqueBillOccurrenceIndex) return;
    const rows = readRawTable('bills');
    const seen = new Set();
    for (const r of rows) {
      if (r.parent_bill_id != null && r.recurrence_occurrence_key != null && !r.deleted_at) {
        const k = `${Number(r.parent_bill_id)}|${String(r.recurrence_occurrence_key)}`;
        if (seen.has(k)) {
          throw new Error(`SQLITE_CONSTRAINT: UNIQUE constraint failed: bills.parent_bill_id, bills.recurrence_occurrence_key (${k})`);
        }
        seen.add(k);
      }
    }
  }

  const dbMod = {
    ...rawDbMod,
    async executeSql(sql, params = []) {
      const res = await rawDbMod.executeSql(sql, params);
      if (/^\s*(insert|update)/i.test(sql) && /\bbills\b/i.test(sql)) {
        assertBillUniqueIndexIntegrity();
      }
      return res;
    },
    async executeBatch(statements = []) {
      const res = await rawDbMod.executeBatch(statements);
      if (statements.some((s) => /^\s*(insert|update)/i.test(s.sql) && /\bbills\b/i.test(s.sql))) {
        assertBillUniqueIndexIntegrity();
      }
      return res;
    },
  };

  const eventsMod = loadModule(eventsPath, 'events.js', (r) => {
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in events.js: ${r}`);
  });

  const billUtilsMod = loadModule(billUtilsPath, 'billUtils.js', (r) => {
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in billUtils.js: ${r}`);
  });

  const sliceUtilsMod = loadModule(sliceUtilsPath, 'backupSliceUtils.js', (r) => {
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in backupSliceUtils.js: ${r}`);
  });

  const billsMod = loadModule(billsPath, 'bills.js', (r) => {
    if (r === 'react-native') return { Platform: { OS: 'web' } };
    if (r === '../database/db') return dbMod;
    if (r === './transactions') {
      return {
        async createTransaction() { return 9999; },
        async createTransfer() { return { debitTransactionId: 9998, creditTransactionId: 9999 }; },
      };
    }
    if (r === './events') return eventsMod;
    if (r === './billUtils') return billUtilsMod;
    if (r === './creditCardScheduler') return { async runCreditCardStatementScheduler() {} };
    if (r === './notificationService') return { async syncBillNotifications() {} };
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in bills.js: ${r}`);
  });

  async function clearAllTables() {
    const tables = [
      'categories', 'sources', 'budgets', 'category_budgets',
      'bills', 'bill_linked_transactions', 'bill_deleted_occurrences',
      'transactions', 'loans', 'loan_payments',
      'credit_cards', 'credit_card_statements', 'credit_card_payments',
      'smart_notepads',
    ];
    for (const t of tables) {
      await dbMod.executeSql(`DELETE FROM ${t}`, []);
      mockLocalStorage.setItem('mm_db_' + t + '_meta', JSON.stringify({ nextId: 1 }));
    }
  }

  const backupMod = loadModule(backupPath, 'backup.js', (r) => {
    if (r === 'react-native') return { Platform: { OS: 'web' } };
    if (r === 'expo-file-system') return {};
    if (r === 'expo-sharing') return {};
    if (r === 'expo-document-picker') return {};
    if (r === '../database/db') return dbMod;
    if (r === '../database/init') return { clearAllTables };
    if (r === '../utils/backupSliceUtils') return sliceUtilsMod;
    if (r === './bills') return billsMod;
    if (r === './categories') return { async getCategories() { return readRawTable('categories'); } };
    if (r === './sources') return { async getSources() { return readRawTable('sources'); } };
    if (r === './transactions') return { async getTransactions() { return readRawTable('transactions'); } };
    if (r === './budgets') return { async getBudgets() { return readRawTable('budgets'); } };
    if (r === './loans') return { async getLoans() { return readRawTable('loans'); } };
    if (r === './creditCards') return { async refreshCreditCardTotals() {}, async syncCreditCardBillAmount() {} };
    if (r === '../database/notifications') return { async getNotifications() { return []; }, async getNotificationByType() { return null; } };
    if (r === './notificationService') return { async rescheduleAll() {}, async syncBillNotifications() {} };
    if (r === './automaticBackupService') return { async getAutomaticBackupConfig() { return {}; }, async setAutomaticBackupConfig() {} };
    if (r === './events') return eventsMod;
    if (r.startsWith('@babel/runtime')) return require(r);
    throw new Error(`Unexpected require in backup.js: ${r}`);
  });

  async function initTables() {
    const tableNames = [
      'categories', 'sources', 'budgets', 'category_budgets',
      'bills', 'bill_linked_transactions', 'bill_deleted_occurrences',
      'transactions', 'loans', 'loan_payments',
      'credit_cards', 'credit_card_statements', 'credit_card_payments',
      'smart_notepads', 'notifications',
    ];
    for (const t of tableNames) {
      await dbMod.executeSql(`CREATE TABLE IF NOT EXISTS ${t} (id INTEGER PRIMARY KEY AUTOINCREMENT)`, []);
    }
  }

  return { db: dbMod, bills: billsMod, backup: backupMod, initTables, readRawTable, writeRawTable };
}

async function testMergeRestoreWithSameCycleDifferentDueDayDoesNotViolateUniqueIndex() {
  console.log('1. Testing merge restore when existing DB updated due day (1st -> 12th) in same cycle...');
  const h = createIntegrationHarness({ enforceUniqueBillOccurrenceIndex: true });
  await h.initTables();

  // Existing DB has template 1 (2018-04-12) and Dec 2026 already updated to 12th with key '2026-12'
  h.writeRawTable('categories', [{ id: 1, name: 'Utilities', type: 'expense', is_active: 1 }]);
  h.writeRawTable('sources', [{ id: 1, name: 'Bank', initial_balance: 5000, is_active: 1 }]);
  h.writeRawTable('bills', [
    {
      id: 1, name: 'Electricity', amount: 1200, due_date: '2018-04-12',
      status: 'paid', is_paid: 1, is_recurring: 1, recurrence_type: 'BI_MONTHLY',
      recurrence_interval: 1, category_id: 1, source_id: 1, parent_bill_id: null, deleted_at: null,
    },
    {
      id: 2, name: 'Electricity', amount: 1200, due_date: '2026-12-12',
      status: 'pending', is_paid: 0, is_recurring: 0, parent_bill_id: 1,
      category_id: 1, source_id: 1, recurrence_occurrence_key: '2026-12', deleted_at: null,
    },
  ]);

  // Backup has same template 1 (due_date 2018-04-12) and Dec 2026 still on 1st (paid!) with key '2026-12'
  const backupPayload = {
    version: 4,
    data: {
      categories: [{ id: 1, name: 'Utilities', type: 'expense', is_active: 1 }],
      sources: [{ id: 1, name: 'Bank', initial_balance: 5000, is_active: 1 }],
      transactions: [{ id: 10, type: 'expense', amount: 1200, category_id: 1, source_id: 1, date: '2026-12-01', notes: 'Paid Dec', bill_id: 20 }],
      bills: [
        {
          id: 10, name: 'Electricity', amount: 1200, due_date: '2018-04-12',
          status: 'paid', is_paid: 1, is_recurring: 1, recurrence_type: 'BI_MONTHLY',
          recurrence_interval: 1, category_id: 1, source_id: 1, parent_bill_id: null, deleted_at: null,
        },
        {
          id: 20, name: 'Electricity', amount: 1200, due_date: '2026-12-01',
          status: 'paid', is_paid: 1, is_recurring: 0, parent_bill_id: 10,
          category_id: 1, source_id: 1, linked_transaction_id: 10, recurrence_occurrence_key: '2026-12', deleted_at: null,
        },
      ],
      bill_linked_transactions: [{ id: 1, bill_id: 20, transaction_id: 10 }],
      bill_deleted_occurrences: [],
    },
  };

  const res = await h.backup.restoreBackup(backupPayload, { mode: 'merge' });
  assert.strictEqual(res.success, true, 'Merge restore must succeed without SQLITE_CONSTRAINT unique index error');

  const activeDecBills = h.readRawTable('bills').filter((b) => b.parent_bill_id === 1 && !b.deleted_at);
  assert.strictEqual(activeDecBills.length, 1, 'Must keep single active Dec 2026 occurrence without duplicate');
  assert.strictEqual(Number(activeDecBills[0].is_paid), 1, 'Merged payment from backup must mark the active Dec occurrence as paid');
  console.log('   ✓ Passed');
}

async function testReplaceRestoreWithDuplicateActiveCycleAndSoftDeletedRows() {
  console.log('2. Testing replace restore deduplicates active same-cycle bills and prefers active over soft-deleted...');
  const h = createIntegrationHarness({ enforceUniqueBillOccurrenceIndex: true });
  await h.initTables();

  const backupWithCollision = {
    version: 4,
    data: {
      categories: [{ id: 1, name: 'Utilities', type: 'expense', is_active: 1 }],
      sources: [{ id: 1, name: 'Bank', initial_balance: 5000, is_active: 1 }],
      transactions: [{ id: 50, type: 'expense', amount: 1000, category_id: 1, source_id: 1, date: '2026-10-01', bill_id: 2 }],
      bills: [
        {
          id: 1, name: 'Electricity', amount: 1000, due_date: '2018-04-12',
          status: 'paid', is_paid: 1, is_recurring: 1, recurrence_type: 'BI_MONTHLY',
          recurrence_interval: 1, category_id: 1, source_id: 1, parent_bill_id: null, deleted_at: null,
        },
        // Active paid occurrence
        {
          id: 2, name: 'Electricity', amount: 1000, due_date: '2026-10-01',
          status: 'paid', is_paid: 1, is_recurring: 0, parent_bill_id: 1,
          category_id: 1, source_id: 1, linked_transaction_id: 50, recurrence_occurrence_key: '2026-10', deleted_at: null,
        },
        // Duplicate active unpaid occurrence with SAME '2026-10' key and different due_date
        {
          id: 3, name: 'Electricity', amount: 1000, due_date: '2026-10-12',
          status: 'overdue', is_paid: 0, is_recurring: 0, parent_bill_id: 1,
          category_id: 1, source_id: 1, recurrence_occurrence_key: '2026-10', deleted_at: null,
        },
        // Same name/due_date/parent as an active unpaid row, but soft-deleted with higher id
        {
          id: 4, name: 'Electricity', amount: 1000, due_date: '2026-12-12',
          status: 'pending', is_paid: 0, is_recurring: 0, parent_bill_id: 1,
          category_id: 1, source_id: 1, recurrence_occurrence_key: '2026-12', deleted_at: null,
        },
        {
          id: 5, name: 'Electricity', amount: 1000, due_date: '2026-12-12',
          status: 'pending', is_paid: 0, is_recurring: 0, parent_bill_id: 1,
          category_id: 1, source_id: 1, recurrence_occurrence_key: '2026-12', deleted_at: '2026-12-15T10:00:00.000Z',
        },
      ],
      bill_linked_transactions: [{ id: 1, bill_id: 2, transaction_id: 50 }],
      bill_deleted_occurrences: [],
    },
  };

  const res = await h.backup.restoreBackup(backupWithCollision, 'replace');
  assert.strictEqual(res.success, true, 'Replace restore must succeed without SQLITE_CONSTRAINT');

  const activeRows = h.readRawTable('bills').filter((b) => !b.deleted_at);
  const octActive = activeRows.filter((b) => String(b.due_date).startsWith('2026-10'));
  const decActive = activeRows.filter((b) => String(b.due_date).startsWith('2026-12'));
  assert.strictEqual(octActive.length, 1, 'Active Oct duplicate must be deduplicated cleanly');
  assert.strictEqual(Number(octActive[0].is_paid), 1, 'Paid Oct occurrence must be the winner');
  assert.strictEqual(decActive.length, 1, 'Active Dec row must NOT be shadowed by soft-deleted higher-id row');
  console.log('   ✓ Passed');
}

async function testRestoreLegacyCorruptedBackupHealsAndExportsCleanly() {
  console.log('3. Testing restore of legacy backup (bi_monthly:YYYY-MM-01:1 + duplicates) heals, preserves deleted occurrences, and exports cleanly...');
  const h = createIntegrationHarness({ enforceUniqueBillOccurrenceIndex: true });
  await h.initTables();

  const legacyBackup = {
    version: 4,
    data: {
      categories: [{ id: 1, name: 'Utilities', type: 'expense', is_active: 1 }],
      sources: [{ id: 1, name: 'Bank', initial_balance: 5000, is_active: 1 }],
      transactions: [
        { id: 100, type: 'expense', amount: 900, category_id: 1, source_id: 1, date: '2026-10-01', bill_id: 2 },
      ],
      bills: [
        {
          id: 1, name: 'Shop EB', amount: 900, due_date: '2018-04-12',
          status: 'paid', is_paid: 1, is_recurring: 1, recurrence_type: 'BI_MONTHLY',
          recurrence_interval: 1, recurrence_effective_date: '2018-04-12',
          category_id: 1, source_id: 1, parent_bill_id: null, deleted_at: null,
        },
        {
          id: 2, name: 'Shop EB', amount: 900, due_date: '2026-10-01',
          status: 'paid', is_paid: 1, is_recurring: 0, parent_bill_id: 1,
          category_id: 1, source_id: 1, linked_transaction_id: 100,
          recurrence_occurrence_key: 'bi_monthly:2026-10-01:1', deleted_at: null,
        },
        {
          id: 3, name: 'Shop EB', amount: 900, due_date: '2026-10-12',
          status: 'overdue', is_paid: 0, is_recurring: 0, parent_bill_id: 1,
          category_id: 1, source_id: 1,
          recurrence_occurrence_key: 'bi_monthly:2026-10-12:1', deleted_at: null,
        },
      ],
      bill_linked_transactions: [{ id: 1, bill_id: 2, transaction_id: 100 }],
      bill_deleted_occurrences: [
        { id: 1, parent_bill_id: 1, recurrence_occurrence_key: 'bi_monthly:2025-06-01:1', deleted_at: '2025-06-02T00:00:00.000Z' },
      ],
    },
  };

  const res = await h.backup.restoreBackup(legacyBackup, 'replace');
  assert.strictEqual(res.success, true);

  const activeAfter = h.readRawTable('bills').filter((b) => b.parent_bill_id && !b.deleted_at);
  assert.strictEqual(activeAfter.length, 1, 'Post-restore healDuplicateBills must soft-delete legacy duplicate');
  assert.strictEqual(Number(activeAfter[0].is_paid), 1);
  assert.strictEqual(activeAfter[0].recurrence_occurrence_key, '2026-10');

  // Re-export backup and verify clean export + deleted occurrence preservation
  const exported = await h.backup.generateBackupData({});
  const parsedExport = JSON.parse(exported.backupJson);
  const exportedActive = parsedExport.data.bills.filter((b) => b.parent_bill_id && !b.deleted_at);
  assert.strictEqual(exportedActive.length, 1);
  assert.strictEqual(parsedExport.data.bill_deleted_occurrences.length, 1);
  console.log('   ✓ Passed');
}

(async () => {
  try {
    await testMergeRestoreWithSameCycleDifferentDueDayDoesNotViolateUniqueIndex();
    await testReplaceRestoreWithDuplicateActiveCycleAndSoftDeletedRows();
    await testRestoreLegacyCorruptedBackupHealsAndExportsCleanly();
    console.log('\n✓ All Bill Backup & Restore Compatibility tests passed!');
  } catch (err) {
    console.error('\n✗ Test failed:', err);
    process.exit(1);
  }
})();
