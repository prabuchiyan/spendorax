import { executeSql } from './db';
import { createLoanTables } from './loanTables';
import { Platform } from 'react-native';
import events from '../services/events';

export async function initDB() {
  try {
    // Categories
    await executeSql(`CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      icon TEXT,
      color TEXT,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    );`);

    // Sources
    await executeSql(`CREATE TABLE IF NOT EXISTS sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT,
      initial_balance REAL DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      icon TEXT,
      color TEXT
    );`);

    // Transactions (include loan-linking columns)
    await executeSql(`CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      amount REAL NOT NULL,
      category_id INTEGER,
      source_id INTEGER,
      date TEXT,
      notes TEXT,
      bill_id INTEGER,
      transfer_group_id TEXT,
      direction TEXT,
      -- loan linking fields
      loan_id INTEGER,
      loan_payment_type TEXT,
      principal_component REAL,
      interest_component REAL,
      outstanding_after_payment REAL,
      linked_date TEXT,
      is_counted INTEGER DEFAULT 1,   -- 1 = counted in calculations, 0 = excluded
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(category_id) REFERENCES categories(id),
      FOREIGN KEY(source_id) REFERENCES sources(id)
    );`);

    // Budgets
    await executeSql(`CREATE TABLE IF NOT EXISTS budgets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER,
      monthly_limit REAL NOT NULL,
      month TEXT NOT NULL
    );`);

    // Category Budgets
    await executeSql(`CREATE TABLE IF NOT EXISTS category_budgets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      month INTEGER NOT NULL,
      year INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(category_id, month, year)
    );`);

    // Bills
    await executeSql(`CREATE TABLE IF NOT EXISTS bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      amount REAL NOT NULL,
      due_date TEXT,
      status TEXT DEFAULT 'pending',
      is_recurring INTEGER DEFAULT 0,
      recurrence_type TEXT,
      recurrence_interval INTEGER DEFAULT 1,
      recurrence_end_date TEXT,
      category_id INTEGER,
      source_id INTEGER,
      reminder_days_before INTEGER DEFAULT 2,
      last_reminded_at TEXT,
      auto_pay INTEGER DEFAULT 0,
      notes TEXT,
      attachment_url TEXT,
      linked_transaction_id INTEGER,
      paid_at TEXT,
      is_paid INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      deleted_at TEXT
    );`);

    // Credit Cards
    await executeSql(`CREATE TABLE IF NOT EXISTS credit_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      bank TEXT,
      last4 TEXT,
      network TEXT,
      credit_limit REAL DEFAULT 0,
      outstanding REAL DEFAULT 0,
      available_limit REAL DEFAULT 0,
      statement_day INTEGER,
      due_after_days INTEGER,
      minimum_due_percent REAL DEFAULT 0,
      interest_rate_percent REAL DEFAULT 0,
      currency TEXT,
      color TEXT,
      notes TEXT,
      status TEXT DEFAULT 'active',
      source_id INTEGER,
      payment_bill_id INTEGER,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(source_id) REFERENCES sources(id),
      FOREIGN KEY(payment_bill_id) REFERENCES bills(id)
    );`);

    try {
      await executeSql(`ALTER TABLE credit_cards ADD COLUMN interest_rate_percent REAL DEFAULT 0`);
    } catch (e) {
      // Column already exists
    }

    await executeSql(`CREATE TABLE IF NOT EXISTS credit_card_statements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id INTEGER NOT NULL,
    bill_id INTEGER,
    statement_start TEXT,
    statement_end TEXT,
    statement_date TEXT,
    due_date TEXT,
    opening_balance REAL DEFAULT 0,
    purchases REAL DEFAULT 0,
    refunds REAL DEFAULT 0,
    fees REAL DEFAULT 0,
    interest REAL DEFAULT 0,
    payments REAL DEFAULT 0,
    closing_balance REAL DEFAULT 0,
    minimum_due REAL DEFAULT 0,
    is_generated INTEGER DEFAULT 1,
    generated_at TEXT,
    status TEXT,
    is_notified INTEGER DEFAULT 0,
    created_at TEXT DEFAULT(datetime('now'))
);`);

    try {
      await executeSql(`ALTER TABLE credit_card_statements ADD COLUMN is_notified INTEGER DEFAULT 0`);
    } catch (e) {
      // Column already exists
    }

    await executeSql(`CREATE TABLE IF NOT EXISTS credit_card_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id INTEGER NOT NULL,
    statement_id INTEGER,
    bank_transaction_id INTEGER,
    card_transaction_id INTEGER,
    amount REAL NOT NULL,
    payment_date TEXT NOT NULL,
    source_id INTEGER,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);`);

    // Smart Notepads (continuous math calculation sheets)
    await executeSql(`CREATE TABLE IF NOT EXISTS smart_notepads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      data TEXT NOT NULL,
      total_income REAL DEFAULT 0,
      total_expense REAL DEFAULT 0,
      net_total REAL DEFAULT 0,
      is_pinned INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );`);

    // Migration from legacy paper_ledgers if present
    try {
      await executeSql(`INSERT OR IGNORE INTO smart_notepads SELECT * FROM paper_ledgers`);
      await executeSql(`DROP TABLE IF EXISTS paper_ledgers`);
    } catch (_) {
      // Table doesn't exist, ignore
    }

    // Migrate legacy is_paid rows to status column
    try {
      await executeSql(
        `UPDATE bills SET status = 'paid', paid_at = datetime('now') WHERE is_paid = 1 AND (status IS NULL OR status = 'pending')`,
        []
      );
      const today = new Date().toISOString().slice(0, 10);
      await executeSql(
        `UPDATE bills SET status = 'overdue' WHERE is_paid = 0 AND due_date < ? AND (status IS NULL OR status = 'pending')`,
        [today]
      );
      await executeSql(
        `UPDATE bills SET status = 'pending' WHERE is_paid = 0 AND (status IS NULL OR status = '')`,
        []
      );
    } catch (e) {
      // web shim may not support complex UPDATE; handled in service layer
    }

    try {
      await executeSql(`ALTER TABLE bills ADD COLUMN parent_bill_id INTEGER NULL`);
    } catch (e) {
      // Column already exists on upgraded installs — safe to ignore
    }

    // 1. parent_bill_id — links occurrence rows to their template
    try {
      await executeSql(`ALTER TABLE bills ADD COLUMN parent_bill_id INTEGER NULL`);
    } catch (e) { /* column already exists on upgraded installs */ }

    // 2. bill_linked_transactions — junction table for Issue 3 (multiple tx links)
    try {
      await executeSql(`
    CREATE TABLE IF NOT EXISTS bill_linked_transactions (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_id        INTEGER NOT NULL,
      transaction_id INTEGER NOT NULL,
      linked_at      TEXT DEFAULT (datetime('now')),
      UNIQUE(bill_id, transaction_id)
    )
  `);
    } catch (e) {
      console.warn('bill_linked_transactions table creation failed', e);
    }

    // 3. Back-fill junction table from legacy linked_transaction_id column
    //    Web-safe: the localStorage SQL shim does not support INSERT ... SELECT.
    try {
      const billsRes = await executeSql(
        `SELECT * FROM bills`,
        []
      );

      const bills = [];

      for (let i = 0; i < billsRes.rows.length; i++) {
        bills.push(billsRes.rows.item(i));
      }

      for (const bill of bills) {
        if (
          bill.deleted_at ||
          bill.linked_transaction_id == null
        ) {
          continue;
        }

        try {
          await executeSql(
            `INSERT OR IGNORE INTO bill_linked_transactions
              (bill_id, transaction_id)
              VALUES (?, ?)`,
            [
              bill.id,
              bill.linked_transaction_id,
            ]
          );
        } catch (insertError) {
          console.warn(
            'Failed to back-fill bill transaction link:',
            {
              billId: bill.id,
              transactionId: bill.linked_transaction_id,
              error: insertError,
            }
          );
        }
      }
    } catch (e) {
      console.warn(
        'bill_linked_transactions back-fill failed',
        e
      );
    }

    // 4. Trigger immediate backfill of all recurring bill occurrences
    //    so existing users get past + future dues generated on first launch.
    try {
      const { backfillBillOccurrences, healDuplicateBills } = require('../services/bills');
      const { executeSql: sql } = require('./db');
      const templatesRes = await sql(
        `SELECT *
         FROM bills
         WHERE is_recurring = 1
          AND parent_bill_id IS NULL
          AND deleted_at IS NULL`
      );
      for (let i = 0; i < templatesRes.rows.length; i++) {
        const bill = templatesRes.rows.item(i);
        if (
          bill.notes &&
          bill.notes.startsWith('Recurring payment template for')
        ) {
          continue;
        }
        await backfillBillOccurrences(bill.id);
      }
      await healDuplicateBills();
    } catch (e) {
      console.warn('Recurring bill backfill on init failed', e);
    }

    console.log('Database initialized');
    try {
      await createLoanTables();
    } catch (e) {
      console.warn('Loan tables creation failed', e);
    }

    try {
      const { createNotificationsTable } = require('./notifications');
      await createNotificationsTable();
      await executeSql(`DELETE FROM notifications WHERE type IN ('CREDIT_CARD_STATEMENT', 'CREDIT_CARD_DUE') AND reference_id IS NULL`);
    } catch (e) {
      console.warn('Notifications table creation failed', e);
    }

    // IMPORTANT:
    // Do NOT reset notification preferences here.
    // The enabled/disabled state is managed by the Notification Settings screen
    // and must persist across app restarts.

    try {
      await executeSql('ALTER TABLE loan_payments ADD COLUMN payment_category_id INTEGER');
    } catch (e) {
      // Column already exists or DB platform does not support ALTER TABLE
    }
    // Ensure loans table has loan_direction column for older DBs
    try { await executeSql('ALTER TABLE transactions ADD COLUMN loan_id INTEGER'); } catch (e) { }
    try { await executeSql('ALTER TABLE transactions ADD COLUMN loan_payment_type TEXT'); } catch (e) { }
    try { await executeSql('ALTER TABLE transactions ADD COLUMN principal_component REAL'); } catch (e) { }
    try { await executeSql('ALTER TABLE transactions ADD COLUMN interest_component REAL'); } catch (e) { }
    try { await executeSql('ALTER TABLE transactions ADD COLUMN outstanding_after_payment REAL'); } catch (e) { }
    try { await executeSql('ALTER TABLE transactions ADD COLUMN linked_date TEXT'); } catch (e) { }
    try { await executeSql('ALTER TABLE transactions ADD COLUMN is_counted INTEGER DEFAULT 1'); } catch (e) { }
    try { await executeSql("ALTER TABLE loans ADD COLUMN loan_direction TEXT DEFAULT 'BORROWED'"); } catch (e) { }
    try { await executeSql(`ALTER TABLE loans ADD COLUMN transaction_id INTEGER NULL`); } catch (e) { }

    if (Platform.OS !== 'web') {
      try {
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_transactions_transfer_group ON transactions(transfer_group_id);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_transactions_source_id ON transactions(source_id);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_transactions_category_id ON transactions(category_id);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_transactions_loan_id ON transactions(loan_id);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_transactions_type_date ON transactions(type, date);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_bill_linked_tx_bill_id ON bill_linked_transactions(bill_id);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_bill_linked_tx_tx_id ON bill_linked_transactions(transaction_id);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_bills_parent_bill_id ON bills(parent_bill_id);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_bills_deleted_at ON bills(deleted_at);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_credit_cards_source_id ON credit_cards(source_id);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_cc_statements_card_id ON credit_card_statements(card_id);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_cc_statements_bill_id ON credit_card_statements(bill_id);`);
        await executeSql(`CREATE INDEX IF NOT EXISTS idx_loan_payments_loan_id ON loan_payments(loan_id);`);
      } catch (e) {
        // Ignore on unsupported SQLite shims
      }
    }
    // Seed defaults if empty (helpful for web/local dev)
    try {
      const cats = await executeSql('SELECT * FROM categories', []);
      if (cats.rows.length === 0) {
        const defaultCats = [
          // 💰 Income
          ['Salary', 'income', 'cash-multiple', '#16A34A'],
          ['Interest', 'income', 'percent', '#22C55E'],
          ['Money Received', 'income', 'arrow-down-bold-circle', '#10B981'],

          // 🔁 Transfers / Lending
          ['Money Given', 'expense', 'arrow-up-bold-circle', '#EF4444'],
          ['Wallet Transfer', 'expense', 'swap-horizontal', '#6366F1'],

          // 🍔 Food
          ['Food & Dining', 'expense', 'silverware-fork-knife', '#F59E0B'],
          ['Snacks', 'expense', 'food-variant', '#FBBF24'],

          // 🏠 Living
          ['Rent', 'expense', 'home-account', '#3B82F6'],
          ['Groceries', 'expense', 'cart', '#F97316'],
          ['Utilities', 'expense', 'lightning-bolt', '#64748B'],
          ['Home Improvement', 'expense', 'hammer-wrench', '#A16207'],

          // 📱 Bills & Services
          ['Mobile Recharge', 'expense', 'cellphone', '#0EA5E9'],
          ['DTH', 'expense', 'television-play', '#8B5CF6'],
          ['Printing & Stationery', 'expense', 'printer', '#6B7280'],

          // 🚗 Transport
          ['Transport', 'expense', 'bus', '#14B8A6'],
          ['Bike / Vehicle', 'expense', 'motorbike', '#DC2626'],

          // 🎁 Social
          ['Gifts', 'expense', 'gift', '#EC4899'],
          ['Family', 'expense', 'account-group', '#F43F5E'],
          ['Donations', 'expense', 'hand-heart', '#22C55E'],

          // 🎉 Lifestyle
          ['Entertainment', 'expense', 'movie-open', '#7C3AED'],
          ['Savings', 'expense', 'piggy-bank', '#059669'],
          ['Loan / EMI', 'expense', 'bank-transfer', '#B91C1C'],
          ['Bank Charges', 'expense', 'bank', '#374151'],
          ['Misc', 'expense', 'dots-horizontal', '#9CA3AF'],
        ];

        for (const c of defaultCats) {
          await executeSql(
            'INSERT INTO categories (name, type, icon, color) VALUES (?,?,?,?)',
            c
          );
        }
      }
    } catch (e) {
      console.warn('Seeding categories failed', e);
    }

    try {
      const src = await executeSql('SELECT * FROM sources', []);
      if (src.rows.length === 0) {
        const defaults = [['Cash', null, 0], ['Bank', null, 0]];
        for (const s of defaults) {
          await executeSql('INSERT INTO sources (name, type, initial_balance) VALUES (?,?,?)', s);
        }
      }
    } catch (e) {
      console.warn('Seeding sources failed', e);
    }
  } catch (err) {
    console.error('DB init error', err);
  }
}

export async function clearAllTables() {
  const tables = [
    'transactions',
    'bills',
    'bill_linked_transactions',
    'budgets',
    'category_budgets',
    'categories',
    'sources',
    'credit_cards',
    'credit_card_statements',
    'credit_card_payments',
    'loan_payments',
    'loans',
    'notifications',
    'bill_deleted_occurrences',
    'smart_notepads'
  ];
  console.log('Prabu tables', tables);

  try {
    for (const table of tables) {
      console.log('Prabu table', table);
      await executeSql(`DELETE FROM ${table}`);

      if (Platform.OS !== 'web') {
        try {
          await executeSql(`DELETE FROM sqlite_sequence WHERE name = ?`, [table]);
        } catch (seqError) {
          console.warn(`Failed to reset SQLite sequence for ${table}:`, seqError);
        }
      } else {
        const prefix = 'mm_db_';
        localStorage.setItem(`${prefix}${table}`, JSON.stringify([]));
        localStorage.setItem(`${prefix}${table}_meta`, JSON.stringify({ nextId: 1 }));
      }
    }
    events.emit('transactionsChanged', { action: 'clearAll' });
    events.emit('categoriesChanged', { action: 'clearAll' });
    events.emit('sourcesChanged', { action: 'clearAll' });
  } catch (e) {
    console.error('Clear DB failed', e);
    throw e;
  }
}

