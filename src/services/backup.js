import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import { executeSql, executeBatch } from '../database/db';
import { clearAllTables } from '../database/init';
import { getCategories } from './categories';
import { getSources } from './sources';
import { getTransactions } from './transactions';
import { getBudgets } from './budgets';
import { getBills, normalizeOccurrenceKey } from './bills';
import { getLoans } from './loans';
import { getNotifications, updateNotification, getNotificationByType } from '../database/notifications';
import { rescheduleAll, syncBillNotifications } from './notificationService';
import { parseBackupPeriod, sliceBackupForRestore } from '../utils/backupSliceUtils';
import events from './events';

const BACKUP_VERSION = 4;
const MOBILE_BATCH_SIZE = 250;
const WEB_BATCH_SIZE = 500;

function getBatchSize() {
  return Platform.OS === 'web' ? WEB_BATCH_SIZE : MOBILE_BATCH_SIZE;
}

function rowsToArray(res) {
  const arr = [];
  if (!res || !res.rows) return arr;
  for (let i = 0; i < res.rows.length; i++) {
    arr.push(res.rows.item(i));
  }
  return arr;
}

async function yieldToUI() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function createProgressEmitter(onProgress) {
  let lastPercentage = 0;
  let lastEmitAt = 0;
  const startedAt = Date.now();

  return (percentage, message, details = {}, force = false) => {
    if (!onProgress) return;
    const clamped = Math.max(lastPercentage, Math.min(100, Math.round(percentage)));
    lastPercentage = clamped;

    const now = Date.now();
    if (!force && clamped < 100 && now - lastEmitAt < 60) {
      return;
    }
    lastEmitAt = now;

    const elapsedMs = now - startedAt;
    const processed = details.processedItems ?? 0;
    const total = details.totalItems ?? 0;
    let estimatedRemainingMs = null;
    if (processed > 0 && total > processed && elapsedMs > 150) {
      const rate = processed / elapsedMs;
      if (rate > 0) {
        estimatedRemainingMs = Math.max(0, Math.round((total - processed) / rate));
      }
    } else if (clamped >= 100) {
      estimatedRemainingMs = 0;
    }

    onProgress(clamped, message, {
      ...details,
      percentage: clamped,
      elapsedMs,
      estimatedRemainingMs,
    });
  };
}

export async function getLocalBackupSummary() {
  try {
    const res = await executeSql('SELECT date, created_at FROM transactions');
    const rows = rowsToArray(res);
    const months = {};
    for (const row of rows) {
      const period = parseBackupPeriod(row.date || row.created_at);
      months[period.monthKey] = (months[period.monthKey] || 0) + 1;
    }
    return {
      totalTransactions: rows.length,
      months,
    };
  } catch (e) {
    console.warn('getLocalBackupSummary failed:', e);
    return { totalTransactions: 0, months: {} };
  }
}

export async function generateBackupData(optionsOrProgress = {}, maybeProgress = null) {
  const onProgress = typeof optionsOrProgress === 'function' ? optionsOrProgress : maybeProgress;
  const emitProgress = createProgressEmitter(onProgress);

  try {
    emitProgress(5, 'Reading categories, sources & budgets...', {
      phase: 'masters',
      stepIndex: 1,
      totalSteps: 4,
    }, true);

    const categories = await getCategories(false);
    const sources = await getSources(false);
    const budgets = await getBudgets();
    const loans = await getLoans();

    emitProgress(20, 'Reading transactions...', {
      phase: 'transactions',
      stepIndex: 2,
      totalSteps: 4,
    }, true);

    // Transactions - direct SQL query to prevent date-parsing exclusions
    let transactions = [];
    try {
      const txRes = await executeSql('SELECT * FROM transactions ORDER BY id ASC');
      transactions = rowsToArray(txRes);
    } catch (e) {
      console.warn('Direct transactions query failed, falling back to getTransactions', e);
      transactions = await getTransactions(1000000, 'Yes');
    }

    emitProgress(45, `Packing ${transactions.length.toLocaleString()} transactions & bills...`, {
      phase: 'bills_loans',
      stepIndex: 2,
      totalSteps: 4,
      totalItems: transactions.length,
    }, true);

    // Bills - direct SQL query to preserve all recurrence keys and metadata
    let bills = [];
    try {
      const { syncBillStatuses } = require('./bills');
      await syncBillStatuses();
      const billsRes = await executeSql('SELECT * FROM bills ORDER BY id ASC');
      bills = rowsToArray(billsRes);
    } catch (e) {
      console.warn('Direct bills query failed, falling back to getBills', e);
      bills = await getBills();
    }

    let loanPayments = [];
    try {
      loanPayments = rowsToArray(await executeSql('SELECT * FROM loan_payments'));
    } catch (e) {
      loanPayments = [];
    }

    let categoryBudgets = [];
    try {
      categoryBudgets = rowsToArray(await executeSql('SELECT * FROM category_budgets'));
    } catch (e) {
      categoryBudgets = [];
    }

    let billLinkedTransactions = [];
    try {
      billLinkedTransactions = rowsToArray(await executeSql('SELECT * FROM bill_linked_transactions'));
    } catch (e) {
      billLinkedTransactions = [];
    }

    let billDeletedOccurrences = [];
    try {
      billDeletedOccurrences = rowsToArray(await executeSql('SELECT * FROM bill_deleted_occurrences'));
    } catch (e) {
      billDeletedOccurrences = [];
    }

    emitProgress(65, 'Reading credit cards & smart notepads...', {
      phase: 'cards_notepads',
      stepIndex: 3,
      totalSteps: 4,
    }, true);

    let creditCards = [];
    try {
      creditCards = rowsToArray(await executeSql('SELECT * FROM credit_cards'));
    } catch (e) {
      creditCards = [];
    }

    let creditCardStatements = [];
    try {
      creditCardStatements = rowsToArray(await executeSql('SELECT * FROM credit_card_statements'));
    } catch (e) {
      creditCardStatements = [];
    }

    let creditCardPayments = [];
    try {
      creditCardPayments = rowsToArray(await executeSql('SELECT * FROM credit_card_payments'));
    } catch (e) {
      creditCardPayments = [];
    }

    // Backfill bill_id on transactions from bill_linked_transactions.
    if (billLinkedTransactions.length > 0) {
      const txToBillId = {};
      for (const link of billLinkedTransactions) {
        if (
          link.transaction_id != null &&
          link.bill_id != null &&
          txToBillId[link.transaction_id] === undefined
        ) {
          txToBillId[link.transaction_id] = link.bill_id;
        }
      }

      for (let i = 0; i < transactions.length; i++) {
        const tx = transactions[i];
        if (!tx.bill_id && txToBillId[tx.id] != null) {
          transactions[i] = { ...tx, bill_id: txToBillId[tx.id] };
        }
      }
    }

    let notifications = [];
    try {
      notifications = await getNotifications();
    } catch (e) {
      notifications = [];
    }

    let autoBackupSettings = null;
    try {
      const { getAutomaticBackupConfig } = require('./automaticBackupService');
      const cfg = await getAutomaticBackupConfig();
      if (cfg) {
        autoBackupSettings = {
          enabled: cfg.enabled || false,
          backupTime: cfg.backupTime || '23:00',
        };
      }
    } catch (e) {
      autoBackupSettings = null;
    }

    let smartNotepads = [];
    try {
      smartNotepads = rowsToArray(
        await executeSql('SELECT * FROM smart_notepads ORDER BY is_pinned DESC, updated_at DESC')
      );
    } catch (e) {
      console.warn('Direct smart_notepads query failed, falling back to empty list', e);
      smartNotepads = [];
    }

    emitProgress(82, 'Serializing backup file...', {
      phase: 'packing',
      stepIndex: 4,
      totalSteps: 4,
    }, true);
    await yieldToUI();

    const backupData = {
      version: BACKUP_VERSION,
      timestamp: new Date().toISOString(),
      data: {
        transactions,
        categories,
        sources,
        budgets,
        category_budgets: categoryBudgets,
        bills,
        bill_linked_transactions: billLinkedTransactions,
        bill_deleted_occurrences: billDeletedOccurrences,
        loans,
        loan_payments: loanPayments,
        credit_cards: creditCards,
        credit_card_statements: creditCardStatements,
        credit_card_payments: creditCardPayments,
        notifications,
        auto_backup_settings: autoBackupSettings,
        smart_notepads: smartNotepads,
      },
    };

    const backupJson = JSON.stringify(backupData);
    emitProgress(100, 'Backup data ready!', {
      phase: 'done',
      stepIndex: 4,
      totalSteps: 4,
      totalItems: transactions.length,
      processedItems: transactions.length,
    }, true);

    return { backupJson, backupData };
  } catch (error) {
    console.error('Data generation for backup failed:', error);
    throw error;
  }
}

export async function exportBackup(onProgress = null) {
  const emitProgress = createProgressEmitter(onProgress);
  try {
    const { backupJson, backupData } = await generateBackupData({}, (pct, msg, details) => {
      // Reserve 90..100% for file write & native share sheet
      const scaled = Math.min(88, Math.round(pct * 0.88));
      emitProgress(scaled, msg, details);
    });
    const fileName = `SpendoraX_Backup_${new Date().toISOString().split('T')[0]}.json`;

    emitProgress(92, 'Writing backup file...', {
      phase: 'finalizing',
      stepIndex: 4,
      totalSteps: 4,
    }, true);
    await yieldToUI();

    if (Platform.OS === 'web') {
      const blob = new Blob([backupJson], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
      emitProgress(100, 'Backup downloaded!', { phase: 'done', stepIndex: 4, totalSteps: 4 }, true);
      return { success: true, timestamp: backupData.timestamp, fileName };
    }

    const fileUri = FileSystem.cacheDirectory + fileName;
    await FileSystem.writeAsStringAsync(fileUri, backupJson);

    emitProgress(97, 'Opening share options...', {
      phase: 'finalizing',
      stepIndex: 4,
      totalSteps: 4,
    }, true);

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(fileUri);
    } else {
      throw new Error('Sharing is not available on this device');
    }

    emitProgress(100, 'Backup exported!', { phase: 'done', stepIndex: 4, totalSteps: 4 }, true);
    return { success: true, timestamp: backupData.timestamp, fileName };
  } catch (error) {
    console.error('Export failed:', error);
    throw error;
  }
}

export async function pickBackupFile() {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'application/json',
      copyToCacheDirectory: true,
    });

    if (result.canceled || !result.assets || result.assets.length === 0) {
      return null;
    }

    const asset = result.assets[0];
    let fileContent;

    if (Platform.OS === 'web') {
      if (asset.file) {
        fileContent = await asset.file.text();
      } else {
        const response = await fetch(asset.uri);
        fileContent = await response.text();
      }
    } else {
      fileContent = await FileSystem.readAsStringAsync(asset.uri);
    }

    const backupData = JSON.parse(fileContent);

    const normalizedData = backupData.data || {};
    const legacyCategoryBudgets = Array.isArray(normalizedData.categoryBudgets)
      ? normalizedData.categoryBudgets
      : [];
    const categoryBudgets = Array.isArray(normalizedData.category_budgets)
      ? normalizedData.category_budgets
      : legacyCategoryBudgets;

    if (backupData.data) {
      backupData.data.category_budgets = categoryBudgets;
      backupData.data.categoryBudgets = categoryBudgets;
    }

    if (!backupData.version) {
      throw new Error('Invalid backup file');
    }

    if (!backupData.data) {
      throw new Error('Backup data is missing');
    }

    if (backupData.version === 1) {
      const requiredKeys = [
        'transactions',
        'categories',
        'sources',
        'budgets',
        'bills',
        'loans',
        'loan_payments',
        'notifications',
      ];

      for (const key of requiredKeys) {
        if (!Array.isArray(backupData.data[key])) {
          throw new Error(`Missing required data: ${key}`);
        }
      }

      backupData.data.category_budgets ??= [];
      backupData.data.categoryBudgets ??= backupData.data.category_budgets;
      backupData.data.bill_linked_transactions ??= [];
      backupData.data.bill_deleted_occurrences ??= [];
      backupData.data.credit_cards ??= [];
      backupData.data.credit_card_statements ??= [];
      backupData.data.credit_card_payments ??= [];
      backupData.data.notifications ??= backupData.data.notification_settings ?? [];
      backupData.data.smart_notepads ??= backupData.data.paper_ledgers ?? [];
      backupData.fileName = asset.name || null;
      backupData.fileSize = asset.size ?? null;

      return backupData;
    }

    if (backupData.version >= 2) {
      const requiredKeys = [
        'transactions',
        'categories',
        'sources',
        'budgets',
        'category_budgets',
        'bills',
        'bill_linked_transactions',
        'loans',
        'loan_payments',
      ];

      for (const key of requiredKeys) {
        const legacyKey = key === 'category_budgets' ? 'categoryBudgets' : key;
        if (!Array.isArray(backupData.data[key]) && !Array.isArray(backupData.data[legacyKey])) {
          throw new Error(`Missing required data: ${key}`);
        }
      }

      if (backupData.version >= 3) {
        const newKeys = ['credit_cards', 'credit_card_statements', 'credit_card_payments'];
        for (const key of newKeys) {
          if (!Array.isArray(backupData.data[key])) {
            throw new Error(`Missing required data: ${key}`);
          }
        }
      } else {
        backupData.data.credit_cards ??= [];
        backupData.data.credit_card_statements ??= [];
        backupData.data.credit_card_payments ??= [];
      }

      backupData.data.bill_deleted_occurrences ??= [];
      backupData.data.notifications ??= backupData.data.notification_settings ?? [];
      backupData.data.category_budgets ??= backupData.data.categoryBudgets ?? [];
      backupData.data.categoryBudgets ??= backupData.data.category_budgets ?? [];
      backupData.data.auto_backup_settings ??= null;
      backupData.data.smart_notepads ??= backupData.data.paper_ledgers ?? [];
      backupData.fileName = asset.name || null;
      backupData.fileSize = asset.size ?? null;

      return backupData;
    }

    throw new Error(`Unsupported backup version: ${backupData.version}`);
  } catch (error) {
    console.error('Picking file failed:', error);
    throw error;
  }
}

// =======================================================
// Restore Helpers & Batch Engine
// =======================================================

function makeTxDedupKey(type, amount, date, notes, loanId, billId) {
  return `${type || ''}|${Number(amount ?? 0)}|${date || ''}|${notes || ''}|${loanId || 0}|${billId || 0}`;
}

function makeBillDedupKey(name, dueDate, parentBillId) {
  return `${name || ''}|${dueDate || ''}|${parentBillId ?? ''}`;
}

function normalizeBillOccurrenceKey(key, recurrenceType = null) {
  if (!key) return null;
  if (typeof normalizeOccurrenceKey === 'function') {
    return normalizeOccurrenceKey(key, recurrenceType);
  }
  return String(key).trim() || null;
}

function scoreBillCandidate(bill) {
  return (
    (!bill?.deleted_at ? 16 : 0) +
    (bill?.is_paid ? 4 : 0) +
    (bill?.linked_transaction_id ? 2 : 0) +
    (bill?.status === 'SKIPPED' ? 1 : 0)
  );
}

async function runStatementChunks(items, prepareStatement, onChunkProgress, chunkSize = getBatchSize()) {
  if (!Array.isArray(items) || items.length === 0) return;

  for (let i = 0; i < items.length; i += chunkSize) {
    const slice = items.slice(i, i + chunkSize);
    const statements = [];
    const callbacks = [];
    let skippedInChunk = 0;

    for (const item of slice) {
      const prepared = prepareStatement(item);
      if (!prepared) {
        skippedInChunk += 1;
        continue;
      }
      statements.push({ sql: prepared.sql, params: prepared.params });
      callbacks.push(prepared.onSuccess || null);
    }

    if (statements.length > 0) {
      const results = await executeBatch(statements);
      for (let k = 0; k < results.length; k++) {
        if (callbacks[k]) {
          callbacks[k](results[k]);
        }
      }
    }

    if (onChunkProgress) {
      onChunkProgress({
        processedDelta: slice.length,
        restoredDelta: statements.length,
        skippedDelta: skippedInChunk,
      });
    }

    await yieldToUI();
  }
}

function deduplicateBills(rawBills, rawBillLinkedTxs) {
  const rawBillById = new Map();
  for (const bill of rawBills) {
    if (bill && bill.id != null) {
      rawBillById.set(bill.id, bill);
    }
  }

  const pickBetterBill = (candidate, current) => {
    const candidateScore = scoreBillCandidate(candidate);
    const currentScore = scoreBillCandidate(current);
    return (
      candidateScore > currentScore ||
      (candidateScore === currentScore && Number(candidate.id || 0) > Number(current.id || 0))
    );
  };

  // Pass 1: collapse exact name + due_date + parent_bill_id duplicates (preferring active & paid rows).
  const bestByExactSlot = new Map();
  for (const bill of rawBills) {
    const key = makeBillDedupKey(bill.name, bill.due_date, bill.parent_bill_id);
    const current = bestByExactSlot.get(key);
    if (!current || pickBetterBill(bill, current)) {
      bestByExactSlot.set(key, bill);
    }
  }

  const pass1WinnerSet = new Set(Array.from(bestByExactSlot.values()).map((b) => b.id));
  const pass1LoserToWinner = {};
  for (const bill of rawBills) {
    if (pass1WinnerSet.has(bill.id)) continue;
    const key = makeBillDedupKey(bill.name, bill.due_date, bill.parent_bill_id);
    const winner = bestByExactSlot.get(key);
    if (winner) pass1LoserToWinner[bill.id] = winner.id;
  }

  // Pass 2: collapse active recurring child duplicates sharing (parent_bill_id, normalized occurrence cycle),
  // matching SQLite idx_bills_recurring_occurrence even when due_date days differ.
  const pass1Survivors = Array.from(bestByExactSlot.values());
  const survivorById = new Map(pass1Survivors.map((b) => [b.id, b]));
  const bestByCycleSlot = new Map();
  const nonCycleSurvivors = [];

  for (const bill of pass1Survivors) {
    const resolvedParentId = bill.parent_bill_id
      ? (pass1LoserToWinner[bill.parent_bill_id] ?? bill.parent_bill_id)
      : null;

    if (!bill.deleted_at && resolvedParentId != null && bill.recurrence_occurrence_key) {
      const parentBill = survivorById.get(resolvedParentId) || rawBillById.get(resolvedParentId);
      const effectiveType = bill.recurrence_type || parentBill?.recurrence_type || null;
      const normKey = normalizeBillOccurrenceKey(bill.recurrence_occurrence_key, effectiveType);
      if (normKey) {
        const cycleKey = `${resolvedParentId}|${normKey}`;
        const current = bestByCycleSlot.get(cycleKey);
        if (!current || pickBetterBill(bill, current)) {
          bestByCycleSlot.set(cycleKey, bill);
        }
        continue;
      }
    }

    nonCycleSurvivors.push(bill);
  }

  const dedupedBills = [...nonCycleSurvivors, ...Array.from(bestByCycleSlot.values())];
  const finalWinnerSet = new Set(dedupedBills.map((b) => b.id));
  const pass2LoserToWinner = {};

  for (const bill of pass1Survivors) {
    if (finalWinnerSet.has(bill.id)) continue;
    const resolvedParentId = bill.parent_bill_id
      ? (pass1LoserToWinner[bill.parent_bill_id] ?? bill.parent_bill_id)
      : null;
    if (!bill.deleted_at && resolvedParentId != null && bill.recurrence_occurrence_key) {
      const parentBill = survivorById.get(resolvedParentId) || rawBillById.get(resolvedParentId);
      const effectiveType = bill.recurrence_type || parentBill?.recurrence_type || null;
      const normKey = normalizeBillOccurrenceKey(bill.recurrence_occurrence_key, effectiveType);
      if (normKey) {
        const winner = bestByCycleSlot.get(`${resolvedParentId}|${normKey}`);
        if (winner) pass2LoserToWinner[bill.id] = winner.id;
      }
    }
  }

  const discardedToWinner = {};
  for (const bill of rawBills) {
    if (finalWinnerSet.has(bill.id)) continue;
    let targetId = bill.id;
    for (let depth = 0; depth < 8 && !finalWinnerSet.has(targetId); depth++) {
      const nextId = pass1LoserToWinner[targetId] ?? pass2LoserToWinner[targetId];
      if (nextId === undefined || nextId === targetId) break;
      targetId = nextId;
    }
    if (targetId !== bill.id && finalWinnerSet.has(targetId)) {
      discardedToWinner[bill.id] = targetId;
    }
  }

  const seenPairs = new Set();
  const fixedLinkedTxs = rawBillLinkedTxs
    .map((item) => ({
      ...item,
      bill_id: discardedToWinner[item.bill_id] !== undefined
        ? discardedToWinner[item.bill_id]
        : item.bill_id,
    }))
    .filter((item) => {
      const k = `${item.bill_id}|${item.transaction_id}`;
      if (seenPairs.has(k)) return false;
      seenPairs.add(k);
      return true;
    });

  return {
    dedupedBills,
    dedupedBillLinkedTxs: fixedLinkedTxs,
    discardedToWinner,
  };
}

async function safeQueryRows(sql, params = []) {
  try {
    return rowsToArray(await executeSql(sql, params));
  } catch (e) {
    return [];
  }
}

async function captureReplaceSnapshot() {
  return {
    categories: await safeQueryRows('SELECT * FROM categories'),
    sources: await safeQueryRows('SELECT * FROM sources'),
    budgets: await safeQueryRows('SELECT * FROM budgets'),
    category_budgets: await safeQueryRows('SELECT * FROM category_budgets'),
    bills: await safeQueryRows('SELECT * FROM bills'),
    bill_linked_transactions: await safeQueryRows('SELECT * FROM bill_linked_transactions'),
    bill_deleted_occurrences: await safeQueryRows('SELECT * FROM bill_deleted_occurrences'),
    transactions: await safeQueryRows('SELECT * FROM transactions'),
    loans: await safeQueryRows('SELECT * FROM loans'),
    loan_payments: await safeQueryRows('SELECT * FROM loan_payments'),
    credit_cards: await safeQueryRows('SELECT * FROM credit_cards'),
    credit_card_statements: await safeQueryRows('SELECT * FROM credit_card_statements'),
    credit_card_payments: await safeQueryRows('SELECT * FROM credit_card_payments'),
    smart_notepads: await safeQueryRows('SELECT * FROM smart_notepads'),
  };
}

async function captureMergeMaxIds() {
  const tables = [
    'categories',
    'sources',
    'budgets',
    'category_budgets',
    'bills',
    'bill_linked_transactions',
    'bill_deleted_occurrences',
    'transactions',
    'loans',
    'loan_payments',
    'credit_cards',
    'credit_card_statements',
    'credit_card_payments',
    'smart_notepads',
  ];
  const maxIds = {};
  for (const table of tables) {
    const rows = await safeQueryRows(`SELECT id FROM ${table}`);
    let maxId = 0;
    for (const r of rows) {
      const n = Number(r.id) || 0;
      if (n > maxId) maxId = n;
    }
    maxIds[table] = maxId;
  }
  return maxIds;
}

async function restoreReplaceSnapshot(originalData, emitProgress) {
  emitProgress(95, 'Restoring previous database...', { phase: 'rollback' }, true);
  await clearAllTables();

  await runStatementChunks(
    originalData.categories,
    (cat) => ({
      sql: 'INSERT INTO categories (id, name, type, icon, color, is_active, created_at) VALUES (?,?,?,?,?,?,?)',
      params: [cat.id, cat.name, cat.type, cat.icon, cat.color, cat.is_active, cat.created_at],
    })
  );
  await runStatementChunks(
    originalData.sources,
    (src) => ({
      sql: 'INSERT INTO sources (id, name, type, initial_balance, is_active, icon, color) VALUES (?,?,?,?,?,?,?)',
      params: [src.id, src.name, src.type, src.initial_balance, src.is_active, src.icon, src.color],
    })
  );
  await runStatementChunks(
    originalData.bills,
    (bill) => ({
      sql: `INSERT INTO bills (
        id, name, amount, due_date, status, is_recurring, recurrence_type, recurrence_interval,
        recurrence_end_date, category_id, source_id, reminder_days_before, last_reminded_at,
        auto_pay, notes, attachment_url, linked_transaction_id, paid_at, is_paid,
        parent_bill_id, recurrence_occurrence_key, recurrence_effective_date,
        created_at, updated_at, deleted_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [
        bill.id, bill.name, bill.amount, bill.due_date, bill.status, bill.is_recurring ? 1 : 0,
        bill.recurrence_type, bill.recurrence_interval, bill.recurrence_end_date,
        bill.category_id, bill.source_id, bill.reminder_days_before, bill.last_reminded_at,
        bill.auto_pay ? 1 : 0, bill.notes, bill.attachment_url, bill.linked_transaction_id,
        bill.paid_at, bill.is_paid ? 1 : 0, bill.parent_bill_id || null,
        bill.recurrence_occurrence_key || null, bill.recurrence_effective_date || null,
        bill.created_at, bill.updated_at, bill.deleted_at || null,
      ],
    })
  );
  await runStatementChunks(
    originalData.transactions,
    (tx) => ({
      sql: `INSERT INTO transactions (
        id, type, amount, category_id, source_id, date, notes, bill_id,
        transfer_group_id, direction, loan_id, loan_payment_type,
        principal_component, interest_component, outstanding_after_payment,
        linked_date, is_counted, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [
        tx.id, tx.type, tx.amount, tx.category_id, tx.source_id, tx.date, tx.notes, tx.bill_id,
        tx.transfer_group_id || null, tx.direction || null, tx.loan_id || null, tx.loan_payment_type || null,
        tx.principal_component ?? null, tx.interest_component ?? null, tx.outstanding_after_payment ?? null,
        tx.linked_date || null, tx.is_counted !== undefined ? tx.is_counted : 1, tx.created_at,
      ],
    })
  );
  await runStatementChunks(
    originalData.budgets,
    (b) => ({
      sql: 'INSERT INTO budgets (id, category_id, monthly_limit, month) VALUES (?,?,?,?)',
      params: [b.id, b.category_id, b.monthly_limit, b.month],
    })
  );
  await runStatementChunks(
    originalData.category_budgets,
    (cb) => ({
      sql: 'INSERT INTO category_budgets (id, category_id, amount, month, year, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
      params: [cb.id, cb.category_id, cb.amount, cb.month, cb.year, cb.created_at, cb.updated_at],
    })
  );
  await runStatementChunks(
    originalData.loans,
    (loan) => ({
      sql: `INSERT INTO loans (
        id, loan_name, loan_type, lender, loan_direction, principal_amount, original_principal_amount,
        interest_rate, loan_start_date, loan_end_date, tenure_months, emi_amount, emi_day,
        outstanding_amount, principal_paid, interest_paid, total_paid, total_prepayment,
        remaining_months, status, notes, transaction_id, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [
        loan.id, loan.loan_name, loan.loan_type, loan.lender, loan.loan_direction || 'BORROWED',
        loan.principal_amount, loan.original_principal_amount ?? loan.principal_amount ?? 0,
        loan.interest_rate, loan.loan_start_date, loan.loan_end_date, loan.tenure_months,
        loan.emi_amount, loan.emi_day, loan.outstanding_amount, loan.principal_paid,
        loan.interest_paid, loan.total_paid, loan.total_prepayment || 0, loan.remaining_months,
        loan.status, loan.notes, loan.transaction_id || null, loan.created_at, loan.updated_at,
      ],
    })
  );
  await runStatementChunks(
    originalData.loan_payments,
    (p) => ({
      sql: `INSERT INTO loan_payments (
        id, loan_id, payment_date, payment_amount, principal_component, interest_component,
        remaining_balance, payment_type, payment_source_id, payment_category_id, transaction_id, remarks, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [
        p.id, p.loan_id, p.payment_date, p.payment_amount, p.principal_component, p.interest_component,
        p.remaining_balance, p.payment_type, p.payment_source_id, p.payment_category_id || null,
        p.transaction_id, p.remarks, p.created_at,
      ],
    })
  );
  await runStatementChunks(
    originalData.bill_deleted_occurrences,
    (occ) => ({
      sql: 'INSERT INTO bill_deleted_occurrences (id, parent_bill_id, recurrence_occurrence_key, deleted_at) VALUES (?,?,?,?)',
      params: [occ.id, occ.parent_bill_id, occ.recurrence_occurrence_key, occ.deleted_at],
    })
  );
  await runStatementChunks(
    originalData.bill_linked_transactions,
    (blt) => ({
      sql: 'INSERT INTO bill_linked_transactions (id, bill_id, transaction_id, linked_at) VALUES (?,?,?,?)',
      params: [blt.id, blt.bill_id, blt.transaction_id, blt.linked_at],
    })
  );
  await runStatementChunks(
    originalData.credit_cards,
    (card) => ({
      sql: `INSERT INTO credit_cards (
        id, name, bank, last4, network, credit_limit, outstanding, available_limit,
        statement_day, due_after_days, minimum_due_percent, interest_rate_percent,
        currency, color, notes, status, source_id, payment_bill_id, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [
        card.id, card.name, card.bank, card.last4, card.network, card.credit_limit,
        card.outstanding, card.available_limit, card.statement_day, card.due_after_days,
        card.minimum_due_percent, card.interest_rate_percent || 0, card.currency, card.color,
        card.notes, card.status, card.source_id, card.payment_bill_id || null, card.created_at, card.updated_at,
      ],
    })
  );
  await runStatementChunks(
    originalData.credit_card_statements,
    (stmt) => ({
      sql: `INSERT INTO credit_card_statements (
        id, card_id, bill_id, statement_start, statement_end, statement_date, due_date,
        opening_balance, purchases, refunds, fees, interest, payments, closing_balance,
        minimum_due, is_generated, generated_at, status, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [
        stmt.id, stmt.card_id, stmt.bill_id || null, stmt.statement_start, stmt.statement_end,
        stmt.statement_date, stmt.due_date, stmt.opening_balance, stmt.purchases, stmt.refunds,
        stmt.fees, stmt.interest, stmt.payments, stmt.closing_balance, stmt.minimum_due,
        stmt.is_generated !== undefined ? stmt.is_generated : 1, stmt.generated_at || null,
        stmt.status, stmt.created_at,
      ],
    })
  );
  await runStatementChunks(
    originalData.credit_card_payments,
    (payment) => ({
      sql: `INSERT INTO credit_card_payments (
        id, card_id, statement_id, bank_transaction_id, card_transaction_id,
        amount, payment_date, source_id, notes, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      params: [
        payment.id, payment.card_id, payment.statement_id, payment.bank_transaction_id,
        payment.card_transaction_id, payment.amount, payment.payment_date, payment.source_id,
        payment.notes, payment.created_at,
      ],
    })
  );
  await runStatementChunks(
    originalData.smart_notepads,
    (sn) => ({
      sql: `INSERT OR REPLACE INTO smart_notepads (
        id, title, data, total_income, total_expense, net_total, is_pinned, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?)`,
      params: [
        sn.id, sn.title, sn.data, sn.total_income, sn.total_expense, sn.net_total,
        sn.is_pinned, sn.created_at, sn.updated_at,
      ],
    })
  );
}

async function rollbackMergeByMaxIds(maxIds, emitProgress) {
  emitProgress(95, 'Undoing partial merge...', { phase: 'rollback' }, true);
  const stmts = [];
  for (const [table, maxId] of Object.entries(maxIds)) {
    stmts.push({ sql: `DELETE FROM ${table} WHERE id > ?`, params: [maxId] });
  }
  await executeBatch(stmts);
}

export async function restoreBackup(backupData, modeOrOptions = 'replace', onProgress = null) {
  const isStringMode = typeof modeOrOptions === 'string';
  const mode = isStringMode ? modeOrOptions : (modeOrOptions?.mode || 'merge');
  const selection = isStringMode ? null : (modeOrOptions?.selection || null);

  const emitProgress = createProgressEmitter(onProgress);
  const startTime = Date.now();

  const effectiveBackup =
    selection && selection.scope === 'custom'
      ? sliceBackupForRestore(backupData, selection)
      : backupData;

  let replaceSnapshot = null;
  let mergeMaxIds = null;

  if (mode === 'replace') {
    replaceSnapshot = await captureReplaceSnapshot();
  } else {
    mergeMaxIds = await captureMergeMaxIds();
  }

  try {
    emitProgress(1, 'Preparing restore...', {
      phase: 'preparing',
      stepIndex: 1,
      totalSteps: 4,
      processedItems: 0,
      totalItems: 0,
      counts: { restored: 0, skipped: 0 },
    }, true);
    await yieldToUI();

    if (mode === 'replace') {
      emitProgress(3, 'Clearing existing database...', {
        phase: 'preparing',
        stepIndex: 1,
        totalSteps: 4,
      }, true);
      await clearAllTables();
      await yieldToUI();
    }

    const rawData = effectiveBackup?.data || {};
    const {
      categories = [],
      sources = [],
      budgets = [],
      category_budgets = [],
      categoryBudgets = [],
      bills = [],
      bill_linked_transactions = [],
      transactions = [],
      loans = [],
      loan_payments = [],
      bill_deleted_occurrences = [],
      credit_cards = [],
      credit_card_statements = [],
      credit_card_payments = [],
      notifications = [],
      notification_settings = [],
      smart_notepads = [],
      paper_ledgers = [],
    } = rawData;

    const restoredSmartNotepads =
      Array.isArray(smart_notepads) && smart_notepads.length > 0
        ? smart_notepads
        : (Array.isArray(paper_ledgers) ? paper_ledgers : []);

    const restoredCategoryBudgets =
      Array.isArray(category_budgets) && category_budgets.length > 0
        ? category_budgets
        : categoryBudgets;

    const restoredNotifications =
      notifications.length > 0 ? notifications : notification_settings;

    const { dedupedBills, dedupedBillLinkedTxs, discardedToWinner } =
      deduplicateBills(bills, bill_linked_transactions);

    const cleanBills = dedupedBills;
    const cleanBillLinkedTxs = dedupedBillLinkedTxs;
    const billsWithLinkedTx = cleanBills.filter((b) => b.linked_transaction_id);

    const totalItems =
      categories.length +
      sources.length +
      cleanBills.length +
      transactions.length +
      budgets.length +
      billsWithLinkedTx.length +
      loans.length +
      loan_payments.length +
      restoredCategoryBudgets.length +
      cleanBillLinkedTxs.length +
      credit_cards.length +
      credit_card_statements.length +
      credit_card_payments.length +
      restoredSmartNotepads.length;

    let processedItems = 0;
    let restoredCount = 0;
    let skippedCount = 0;

    const emitStepProgress = (delta, stepMessage, phase, stepIndex, force = false) => {
      processedItems += delta.processedDelta || 0;
      restoredCount += delta.restoredDelta || 0;
      skippedCount += delta.skippedDelta || 0;
      const pct = totalItems > 0
        ? Math.min(93, Math.max(4, Math.round(4 + (processedItems / totalItems) * 89)))
        : 90;
      emitProgress(
        pct,
        `${stepMessage} (${processedItems.toLocaleString()}/${totalItems.toLocaleString()})`,
        {
          phase,
          stepIndex,
          totalSteps: 4,
          processedItems,
          totalItems,
          counts: { restored: restoredCount, skipped: skippedCount },
        },
        force
      );
    };

    // Pre-load merge lookup indexes in memory once (eliminates 18,000+ per-row SELECTs!)
    const existingCats = new Map();
    const existingSrcs = new Map();
    const existingCards = new Map();
    const existingBills = new Map();
    const existingDeletedBills = new Map();
    const existingBillCycleSlots = new Map();
    const existingBillRecurrenceById = new Map();
    const existingBillMetaById = new Map();
    const existingLoansByBase = new Map();
    const existingTxs = new Map();
    const existingTxBillById = new Map();
    const existingStmts = new Map();
    const existingCcPays = new Set();
    const existingLoanPays = new Set();
    const existingBudgets = new Set();
    const existingCatBudgets = new Set();
    const existingBillLinks = new Set();
    const existingDeletedOccs = new Set();
    const existingNotepads = new Set();

    if (mode === 'merge') {
      emitProgress(4, 'Indexing existing records for fast merge...', {
        phase: 'indexing',
        stepIndex: 1,
        totalSteps: 4,
        processedItems: 0,
        totalItems,
        counts: { restored: 0, skipped: 0 },
      }, true);

      for (const c of await safeQueryRows('SELECT id, name, type FROM categories')) {
        existingCats.set(`${c.name}|${c.type}`, c.id);
      }
      for (const s of await safeQueryRows('SELECT id, name FROM sources')) {
        existingSrcs.set(s.name, s.id);
      }
      for (const card of await safeQueryRows('SELECT id, name, last4, bank FROM credit_cards')) {
        existingCards.set(`${card.name}|${card.last4 ?? ''}|${card.bank ?? ''}`, card.id);
      }
      const existingBillRows = await safeQueryRows(
        'SELECT id, name, due_date, parent_bill_id, recurrence_type, recurrence_occurrence_key, deleted_at, is_paid, status, paid_at, linked_transaction_id FROM bills'
      );
      for (const b of existingBillRows) {
        if (b.recurrence_type) {
          existingBillRecurrenceById.set(b.id, b.recurrence_type);
        }
      }
      for (const b of existingBillRows) {
        const billDedupKey = makeBillDedupKey(b.name, b.due_date, b.parent_bill_id);
        if (b.deleted_at) {
          if (!existingDeletedBills.has(billDedupKey)) {
            existingDeletedBills.set(billDedupKey, b.id);
          }
          continue;
        }
        existingBills.set(billDedupKey, b.id);
        existingBillMetaById.set(b.id, { ...b });
        if (b.parent_bill_id && b.recurrence_occurrence_key) {
          const parentType = existingBillRecurrenceById.get(b.parent_bill_id) || b.recurrence_type || null;
          const normKey = normalizeBillOccurrenceKey(b.recurrence_occurrence_key, parentType);
          if (normKey) {
            existingBillCycleSlots.set(`${b.parent_bill_id}|${normKey}`, b.id);
          }
        }
      }
      for (const l of await safeQueryRows('SELECT id, loan_name, lender, loan_start_date, loan_direction, principal_amount, original_principal_amount, transaction_id FROM loans')) {
        const key = `${l.loan_name}|${l.lender}|${l.loan_start_date}`;
        if (!existingLoansByBase.has(key)) existingLoansByBase.set(key, []);
        existingLoansByBase.get(key).push(l);
      }
      for (const tx of await safeQueryRows('SELECT id, type, amount, date, notes, loan_id, bill_id FROM transactions')) {
        const key = makeTxDedupKey(tx.type, tx.amount, tx.date, tx.notes, tx.loan_id, tx.bill_id);
        if (!existingTxs.has(key)) existingTxs.set(key, tx.id);
        existingTxBillById.set(tx.id, tx.bill_id ?? null);
      }
      for (const st of await safeQueryRows('SELECT id, card_id, statement_date FROM credit_card_statements')) {
        existingStmts.set(`${st.card_id}|${st.statement_date}`, st.id);
      }
      for (const cp of await safeQueryRows('SELECT card_id, payment_date, amount FROM credit_card_payments')) {
        existingCcPays.add(`${cp.card_id}|${cp.payment_date}|${Number(cp.amount)}`);
      }
      for (const lp of await safeQueryRows('SELECT loan_id, payment_date, payment_amount, payment_type FROM loan_payments')) {
        existingLoanPays.add(`${lp.loan_id}|${lp.payment_date}|${Number(lp.payment_amount)}|${lp.payment_type}`);
      }
      for (const bg of await safeQueryRows('SELECT category_id, month FROM budgets')) {
        existingBudgets.add(`${bg.category_id ?? ''}|${bg.month}`);
      }
      for (const cb of await safeQueryRows('SELECT category_id, month, year FROM category_budgets')) {
        existingCatBudgets.add(`${cb.category_id}|${cb.month}|${cb.year}`);
      }
      for (const bl of await safeQueryRows('SELECT bill_id, transaction_id FROM bill_linked_transactions')) {
        existingBillLinks.add(`${bl.bill_id}|${bl.transaction_id}`);
      }
      for (const occ of await safeQueryRows('SELECT parent_bill_id, recurrence_occurrence_key FROM bill_deleted_occurrences')) {
        const parentType = existingBillRecurrenceById.get(occ.parent_bill_id) || null;
        const normKey =
          normalizeBillOccurrenceKey(occ.recurrence_occurrence_key, parentType) ||
          occ.recurrence_occurrence_key;
        existingDeletedOccs.add(`${occ.parent_bill_id}|${normKey}`);
      }
      for (const sn of await safeQueryRows('SELECT title FROM smart_notepads')) {
        existingNotepads.add((sn.title || '').trim());
      }
    }

    const categoryMap = {};
    const sourceMap = {};
    const billMap = {};
    const transactionMap = {};
    const loanMap = {};
    const cardMap = {};
    const statementMap = {};

    const backupTxById = new Map();
    for (const tx of transactions) {
      backupTxById.set(tx.id, tx);
    }

    const resolveTxIdAcrossPasses = (backupTxId) => {
      if (!backupTxId) return null;
      if (transactionMap[backupTxId]) return transactionMap[backupTxId];
      if (mode === 'merge') {
        const bTx = backupTxById.get(backupTxId);
        if (bTx) {
          const mappedLoanId = bTx.loan_id ? (loanMap[bTx.loan_id] || 0) : 0;
          const mappedBillId = bTx.bill_id
            ? (billMap[discardedToWinner[bTx.bill_id] ?? bTx.bill_id] || 0)
            : 0;
          const k = makeTxDedupKey(bTx.type, bTx.amount, bTx.date, bTx.notes, mappedLoanId, mappedBillId);
          return existingTxs.get(k) || null;
        }
      }
      return null;
    };

    // 1. Categories
    await runStatementChunks(
      categories,
      (cat) => {
        const dedupKey = `${cat.name}|${cat.type}`;
        if (mode === 'merge' && existingCats.has(dedupKey)) {
          categoryMap[cat.id] = existingCats.get(dedupKey);
          return null;
        }
        const now = cat.created_at || new Date().toISOString();
        return {
          sql: 'INSERT INTO categories (name, type, icon, color, is_active, created_at) VALUES (?,?,?,?,?,?)',
          params: [
            cat.name,
            cat.type,
            cat.icon || null,
            cat.color || null,
            cat.is_active !== undefined ? (cat.is_active ? 1 : 0) : 1,
            now,
          ],
          onSuccess: (res) => {
            categoryMap[cat.id] = res.insertId;
            existingCats.set(dedupKey, res.insertId);
          },
        };
      },
      (delta) => emitStepProgress(delta, 'Restoring categories...', 'masters', 2)
    );

    // 2. Sources
    await runStatementChunks(
      sources,
      (src) => {
        if (mode === 'merge' && existingSrcs.has(src.name)) {
          sourceMap[src.id] = existingSrcs.get(src.name);
          return null;
        }
        return {
          sql: 'INSERT INTO sources (name, type, initial_balance, is_active, icon, color) VALUES (?,?,?,?,?,?)',
          params: [
            src.name,
            src.type || null,
            src.initial_balance ?? 0,
            src.is_active !== undefined ? (src.is_active ? 1 : 0) : 1,
            src.icon || null,
            src.color || null,
          ],
          onSuccess: (res) => {
            sourceMap[src.id] = res.insertId;
            existingSrcs.set(src.name, res.insertId);
          },
        };
      },
      (delta) => emitStepProgress(delta, 'Restoring sources...', 'masters', 2)
    );

    // 3. Credit Cards
    await runStatementChunks(
      credit_cards,
      (card) => {
        const dedupKey = `${card.name}|${card.last4 ?? ''}|${card.bank ?? ''}`;
        if (mode === 'merge' && existingCards.has(dedupKey)) {
          cardMap[card.id] = existingCards.get(dedupKey);
          return null;
        }
        const mappedSourceId = card.source_id ? (sourceMap[card.source_id] || null) : null;
        const now = card.created_at || new Date().toISOString();
        const updatedAt = card.updated_at || new Date().toISOString();
        return {
          sql: `INSERT INTO credit_cards (
            name, bank, last4, network, credit_limit, outstanding,
            available_limit, statement_day, due_after_days, minimum_due_percent,
            interest_rate_percent, currency, color, notes, status, source_id, created_at, updated_at
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          params: [
            card.name,
            card.bank,
            card.last4,
            card.network,
            card.credit_limit,
            card.outstanding,
            card.available_limit,
            card.statement_day,
            card.due_after_days,
            card.minimum_due_percent,
            card.interest_rate_percent || 0,
            card.currency,
            card.color,
            card.notes,
            card.status,
            mappedSourceId,
            now,
            updatedAt,
          ],
          onSuccess: (res) => {
            cardMap[card.id] = res.insertId;
            existingCards.set(dedupKey, res.insertId);
          },
        };
      },
      (delta) => emitStepProgress(delta, 'Restoring credit cards...', 'masters', 2)
    );

    // 4. Bills (two passes: root/template bills first, then child occurrence bills)
    const rootBills = cleanBills.filter((b) => !b.parent_bill_id).sort((a, b) => (a.id || 0) - (b.id || 0));
    const childBills = cleanBills.filter((b) => !!b.parent_bill_id).sort((a, b) => (a.id || 0) - (b.id || 0));

    const backupBillById = new Map();
    for (const b of bills) {
      if (b && b.id != null) backupBillById.set(b.id, b);
    }
    for (const b of cleanBills) {
      if (b && b.id != null) backupBillById.set(b.id, b);
    }
    const pendingActiveCycleWinnerIds = new Map();
    const pendingActiveCycleAliases = new Map();
    const mergedBillPaymentPromotions = [];

    const promoteMatchedBillPaymentIfNeeded = (matchedId, incomingBill) => {
      const existingMeta = existingBillMetaById.get(matchedId);
      const incomingPaid = Number(incomingBill.is_paid) === 1 || incomingBill.is_paid === true || incomingBill.status === 'paid';
      if (!existingMeta || existingMeta.deleted_at || !incomingPaid) return;
      const existingPaid = Number(existingMeta.is_paid) === 1 || existingMeta.is_paid === true || existingMeta.status === 'paid';
      if (existingPaid) return;

      const now = new Date().toISOString();
      const promotedPaidAt = incomingBill.paid_at || existingMeta.paid_at || now;
      const promotedStatus = 'paid';
      existingMeta.is_paid = 1;
      existingMeta.status = promotedStatus;
      existingMeta.paid_at = promotedPaidAt;
      mergedBillPaymentPromotions.push({
        id: matchedId,
        status: promotedStatus,
        paidAt: promotedPaidAt,
        updatedAt: now,
      });
    };

    const buildBillStatement = (bill) => {
      const resolvedParentBackupId = bill.parent_bill_id
        ? (discardedToWinner[bill.parent_bill_id] ?? bill.parent_bill_id)
        : null;
      const mappedParentId = resolvedParentBackupId
        ? (billMap[resolvedParentBackupId] || resolvedParentBackupId)
        : null;
      const insertedParentId = resolvedParentBackupId
        ? (billMap[resolvedParentBackupId] || null)
        : null;
      const dedupKey = makeBillDedupKey(bill.name, bill.due_date, mappedParentId);
      const parentBackupBill = resolvedParentBackupId ? backupBillById.get(resolvedParentBackupId) : null;
      const effectiveRecurrenceType =
        bill.recurrence_type ||
        parentBackupBill?.recurrence_type ||
        (insertedParentId ? existingBillRecurrenceById.get(insertedParentId) : null) ||
        null;
      const normalizedOccurrenceKey = bill.recurrence_occurrence_key
        ? normalizeBillOccurrenceKey(bill.recurrence_occurrence_key, effectiveRecurrenceType)
        : null;
      const cycleSlotKey =
        !bill.deleted_at && insertedParentId && normalizedOccurrenceKey
          ? `${insertedParentId}|${normalizedOccurrenceKey}`
          : null;

      if (mode === 'merge') {
        if (bill.deleted_at) {
          if (existingDeletedBills.has(dedupKey)) {
            billMap[bill.id] = existingDeletedBills.get(dedupKey);
            return null;
          }
        } else {
          if (existingBills.has(dedupKey)) {
            const matchedId = existingBills.get(dedupKey);
            billMap[bill.id] = matchedId;
            promoteMatchedBillPaymentIfNeeded(matchedId, bill);
            return null;
          }
          if (cycleSlotKey && existingBillCycleSlots.has(cycleSlotKey)) {
            const matchedId = existingBillCycleSlots.get(cycleSlotKey);
            billMap[bill.id] = matchedId;
            promoteMatchedBillPaymentIfNeeded(matchedId, bill);
            return null;
          }
        }
      }

      if (cycleSlotKey && pendingActiveCycleWinnerIds.has(cycleSlotKey)) {
        const winnerBackupId = pendingActiveCycleWinnerIds.get(cycleSlotKey);
        const existingInsertId = billMap[winnerBackupId];
        if (existingInsertId) {
          billMap[bill.id] = existingInsertId;
        } else {
          const aliases = pendingActiveCycleAliases.get(cycleSlotKey) || [];
          aliases.push(bill.id);
          pendingActiveCycleAliases.set(cycleSlotKey, aliases);
        }
        return null;
      }

      if (cycleSlotKey) {
        pendingActiveCycleWinnerIds.set(cycleSlotKey, bill.id);
      }

      const now = new Date().toISOString();
      return {
        sql: `INSERT INTO bills (
          name, amount, due_date, status,
          is_recurring, recurrence_type, recurrence_interval, recurrence_end_date,
          category_id, source_id, reminder_days_before, last_reminded_at,
          auto_pay, notes, attachment_url,
          linked_transaction_id, paid_at, is_paid,
          parent_bill_id, recurrence_occurrence_key, recurrence_effective_date,
          created_at, updated_at, deleted_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        params: [
          bill.name,
          bill.amount,
          bill.due_date,
          bill.status,
          bill.is_recurring ? 1 : 0,
          bill.recurrence_type ? String(bill.recurrence_type).toUpperCase() : null,
          1,
          bill.recurrence_end_date || null,
          categoryMap[bill.category_id] || null,
          sourceMap[bill.source_id] || null,
          bill.reminder_days_before ?? 2,
          bill.last_reminded_at || null,
          bill.auto_pay ? 1 : 0,
          bill.notes || null,
          bill.attachment_url || null,
          null,
          bill.paid_at || null,
          bill.is_paid ? 1 : 0,
          insertedParentId,
          normalizedOccurrenceKey || bill.recurrence_occurrence_key || null,
          bill.recurrence_effective_date || null,
          bill.created_at || now,
          bill.updated_at || now,
          bill.deleted_at || null,
        ],
        onSuccess: (res) => {
          billMap[bill.id] = res.insertId;
          if (bill.deleted_at) {
            existingDeletedBills.set(dedupKey, res.insertId);
          } else {
            existingBills.set(dedupKey, res.insertId);
            if (cycleSlotKey) {
              existingBillCycleSlots.set(cycleSlotKey, res.insertId);
              const aliases = pendingActiveCycleAliases.get(cycleSlotKey);
              if (aliases) {
                for (const aliasId of aliases) {
                  billMap[aliasId] = res.insertId;
                }
                pendingActiveCycleAliases.delete(cycleSlotKey);
              }
            }
          }
          if (bill.recurrence_type) {
            existingBillRecurrenceById.set(res.insertId, bill.recurrence_type);
          }
        },
      };
    };

    await runStatementChunks(
      rootBills,
      buildBillStatement,
      (delta) => emitStepProgress(delta, 'Restoring bill templates...', 'masters', 2)
    );
    await runStatementChunks(
      childBills,
      buildBillStatement,
      (delta) => emitStepProgress(delta, 'Restoring bills...', 'masters', 2)
    );

    if (mergedBillPaymentPromotions.length > 0) {
      await runStatementChunks(
        mergedBillPaymentPromotions,
        (promo) => ({
          sql: 'UPDATE bills SET is_paid = ?, status = ?, paid_at = ?, updated_at = ? WHERE id = ?',
          params: [1, promo.status, promo.paidAt, promo.updatedAt, promo.id],
        })
      );
    }

    // 4b. Reconnect credit_cards.payment_bill_id
    const ccBillUpdateStmts = [];
    for (const card of credit_cards) {
      if (!card.payment_bill_id) continue;
      const newCardId = cardMap[card.id];
      const newBillId = billMap[discardedToWinner[card.payment_bill_id] ?? card.payment_bill_id];
      if (!newCardId || !newBillId) continue;
      ccBillUpdateStmts.push({
        sql: 'UPDATE credit_cards SET payment_bill_id = ? WHERE id = ?',
        params: [newBillId, newCardId],
      });
    }
    if (ccBillUpdateStmts.length > 0) {
      await executeBatch(ccBillUpdateStmts);
    }

    // 4c. Loans
    const sortedLoans = [...loans].sort((a, b) => new Date(a.loan_start_date) - new Date(b.loan_start_date));
    await runStatementChunks(
      sortedLoans,
      (loan) => {
        const baseKey = `${loan.loan_name}|${loan.lender}|${loan.loan_start_date}`;
        if (mode === 'merge' && existingLoansByBase.has(baseKey)) {
          const targetDir = loan.loan_direction || 'BORROWED';
          const targetOrigPrincipal = Number(loan.original_principal_amount ?? loan.principal_amount ?? 0);
          const match = existingLoansByBase.get(baseKey).find((row) => {
            const rowDir = row.loan_direction || 'BORROWED';
            const rowOrig = Number(row.original_principal_amount ?? row.principal_amount ?? 0);
            return (
              rowDir === targetDir &&
              (rowOrig === targetOrigPrincipal || Number(row.principal_amount) === Number(loan.principal_amount))
            );
          });
          if (match) {
            loanMap[loan.id] = match.id;
            return null;
          }
        }

        return {
          sql: `INSERT INTO loans (
            loan_name, loan_type, lender, loan_direction,
            principal_amount, original_principal_amount, interest_rate, loan_start_date, loan_end_date,
            tenure_months, emi_amount, emi_day, outstanding_amount,
            principal_paid, interest_paid, total_paid, total_prepayment,
            remaining_months, status, notes, created_at, updated_at
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          params: [
            loan.loan_name,
            loan.loan_type,
            loan.lender,
            loan.loan_direction || 'BORROWED',
            loan.principal_amount,
            loan.original_principal_amount ?? loan.principal_amount ?? 0,
            loan.interest_rate,
            loan.loan_start_date,
            loan.loan_end_date,
            loan.tenure_months,
            loan.emi_amount,
            loan.emi_day,
            loan.outstanding_amount,
            loan.principal_paid,
            loan.interest_paid,
            loan.total_paid,
            loan.total_prepayment || 0,
            loan.remaining_months,
            loan.status || 'Active',
            loan.notes,
            loan.created_at || new Date().toISOString(),
            loan.updated_at || new Date().toISOString(),
          ],
          onSuccess: (res) => {
            loanMap[loan.id] = res.insertId;
            if (!existingLoansByBase.has(baseKey)) existingLoansByBase.set(baseKey, []);
            existingLoansByBase.get(baseKey).push({
              id: res.insertId,
              loan_name: loan.loan_name,
              lender: loan.lender,
              loan_start_date: loan.loan_start_date,
              loan_direction: loan.loan_direction || 'BORROWED',
              principal_amount: loan.principal_amount,
              original_principal_amount: loan.original_principal_amount ?? loan.principal_amount ?? 0,
            });
          },
        };
      },
      (delta) => emitStepProgress(delta, 'Restoring loans...', 'masters', 2)
    );

    // 5. Transactions (fast batched inserts with O(1) duplicate map)
    const sortedTransactions = [...transactions].sort((a, b) => new Date(a.date) - new Date(b.date));
    await runStatementChunks(
      sortedTransactions,
      (tx) => {
        const resolvedBackupBillId = tx.bill_id ? (discardedToWinner[tx.bill_id] ?? tx.bill_id) : null;
        const mappedBillId = resolvedBackupBillId ? (billMap[resolvedBackupBillId] || null) : null;
        const mappedLoanId = tx.loan_id ? (loanMap[tx.loan_id] || null) : null;
        const txDate = tx.date || new Date().toISOString();
        const dedupKey = makeTxDedupKey(tx.type, tx.amount, txDate, tx.notes, mappedLoanId, mappedBillId);

        if (mode === 'merge' && existingTxs.has(dedupKey)) {
          transactionMap[tx.id] = existingTxs.get(dedupKey);
          return null;
        }

        const mappedCategoryId = categoryMap[tx.category_id] || null;
        const mappedSourceId = sourceMap[tx.source_id] || null;
        const isCounted = tx.is_counted !== undefined ? (tx.is_counted ? 1 : 0) : 1;
        const createdAt = tx.created_at || new Date().toISOString();

        return {
          sql: `INSERT INTO transactions (
            type, amount, category_id, source_id, date, notes, bill_id,
            transfer_group_id, direction, loan_id, loan_payment_type,
            principal_component, interest_component, outstanding_after_payment,
            linked_date, is_counted, created_at
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          params: [
            tx.type,
            tx.amount,
            mappedCategoryId,
            mappedSourceId,
            txDate,
            tx.notes || null,
            mappedBillId,
            tx.transfer_group_id || null,
            tx.direction || null,
            mappedLoanId,
            tx.loan_payment_type || null,
            tx.principal_component ?? null,
            tx.interest_component ?? null,
            tx.outstanding_after_payment ?? null,
            tx.linked_date || null,
            isCounted,
            createdAt,
          ],
          onSuccess: (res) => {
            transactionMap[tx.id] = res.insertId;
            existingTxs.set(dedupKey, res.insertId);
            existingTxBillById.set(res.insertId, mappedBillId);
          },
        };
      },
      (delta) => emitStepProgress(delta, 'Importing transactions...', 'transactions', 3)
    );

    // 5b. Link restored transaction_id back to loans
    const loanLinkStmts = [];
    for (const loan of loans) {
      if (!loan.transaction_id) continue;
      const newLoanId = loanMap[loan.id];
      const newTxId = resolveTxIdAcrossPasses(loan.transaction_id);
      if (!newLoanId || !newTxId) continue;
      loanLinkStmts.push({
        sql: 'UPDATE loans SET transaction_id = ? WHERE id = ?',
        params: [newTxId, newLoanId],
      });
    }
    if (loanLinkStmts.length > 0) {
      await executeBatch(loanLinkStmts);
    }

    // 6. Update Bills with linked transactions
    await runStatementChunks(
      billsWithLinkedTx,
      (bill) => {
        const newBillId = billMap[bill.id];
        const newTransactionId = resolveTxIdAcrossPasses(bill.linked_transaction_id);
        if (!newBillId || !newTransactionId) return null;
        const existingMeta = existingBillMetaById.get(newBillId);
        if (mode === 'merge' && existingMeta?.linked_transaction_id) {
          return null;
        }
        return {
          sql: 'UPDATE bills SET linked_transaction_id = ?, updated_at = ? WHERE id = ?',
          params: [newTransactionId, new Date().toISOString(), newBillId],
          onSuccess: () => {
            if (existingMeta) {
              existingMeta.linked_transaction_id = newTransactionId;
            }
          },
        };
      },
      (delta) => emitStepProgress(delta, 'Linking bill payments...', 'bills_loans', 3)
    );

    // 7. Credit card statements
    await runStatementChunks(
      credit_card_statements || [],
      (statement) => {
        const newCardId = cardMap[statement.card_id];
        if (!newCardId) return null;
        const dedupKey = `${newCardId}|${statement.statement_date}`;
        if (mode === 'merge' && existingStmts.has(dedupKey)) {
          statementMap[statement.id] = existingStmts.get(dedupKey);
          return null;
        }
        const targetBillId = statement.bill_id
          ? (discardedToWinner[statement.bill_id] ?? statement.bill_id)
          : null;
        const mappedBillId = targetBillId ? (billMap[targetBillId] || null) : null;

        return {
          sql: `INSERT INTO credit_card_statements (
            card_id, bill_id, statement_start, statement_end, statement_date, due_date,
            opening_balance, purchases, refunds, fees, interest, payments,
            closing_balance, minimum_due, is_generated, generated_at, status, created_at
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          params: [
            newCardId,
            mappedBillId,
            statement.statement_start,
            statement.statement_end,
            statement.statement_date,
            statement.due_date,
            statement.opening_balance,
            statement.purchases,
            statement.refunds,
            statement.fees,
            statement.interest,
            statement.payments,
            statement.closing_balance,
            statement.minimum_due,
            statement.is_generated !== undefined ? statement.is_generated : 1,
            statement.generated_at || null,
            statement.status,
            statement.created_at || new Date().toISOString(),
          ],
          onSuccess: (res) => {
            statementMap[statement.id] = res.insertId;
            existingStmts.set(dedupKey, res.insertId);
          },
        };
      },
      (delta) => emitStepProgress(delta, 'Importing card statements...', 'cards', 3)
    );

    // 8. Credit card payments
    await runStatementChunks(
      credit_card_payments || [],
      (payment) => {
        const newCardId = cardMap[payment.card_id];
        if (!newCardId) return null;
        const dedupKey = `${newCardId}|${payment.payment_date}|${Number(payment.amount)}`;
        if (mode === 'merge' && existingCcPays.has(dedupKey)) return null;

        const newBankTransactionId = resolveTxIdAcrossPasses(payment.bank_transaction_id);
        const newCardTransactionId = resolveTxIdAcrossPasses(payment.card_transaction_id);

        return {
          sql: `INSERT INTO credit_card_payments (
            card_id, statement_id, bank_transaction_id, card_transaction_id, amount, payment_date,
            source_id, notes, created_at
          ) VALUES (?,?,?,?,?,?,?,?,?)`,
          params: [
            newCardId,
            payment.statement_id ? (statementMap[payment.statement_id] || null) : null,
            newBankTransactionId,
            newCardTransactionId,
            payment.amount,
            payment.payment_date,
            payment.source_id ? (sourceMap[payment.source_id] || null) : null,
            payment.notes,
            payment.created_at || new Date().toISOString(),
          ],
          onSuccess: () => existingCcPays.add(dedupKey),
        };
      },
      (delta) => emitStepProgress(delta, 'Importing card payments...', 'cards', 3)
    );

    // 9. Loan payments
    await runStatementChunks(
      loan_payments || [],
      (payment) => {
        const newLoanId = loanMap[payment.loan_id];
        if (!newLoanId) return null;
        const dedupKey = `${newLoanId}|${payment.payment_date}|${Number(payment.payment_amount)}|${payment.payment_type}`;
        if (mode === 'merge' && existingLoanPays.has(dedupKey)) return null;

        const newTransactionId = resolveTxIdAcrossPasses(payment.transaction_id);
        return {
          sql: `INSERT INTO loan_payments (
            loan_id, payment_date, payment_amount, principal_component,
            interest_component, remaining_balance, payment_type, payment_source_id,
            payment_category_id, transaction_id, remarks, created_at
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          params: [
            newLoanId,
            payment.payment_date,
            payment.payment_amount,
            payment.principal_component,
            payment.interest_component,
            payment.remaining_balance,
            payment.payment_type,
            payment.payment_source_id ? (sourceMap[payment.payment_source_id] || null) : null,
            payment.payment_category_id ? (categoryMap[payment.payment_category_id] || null) : null,
            newTransactionId,
            payment.remarks,
            payment.created_at,
          ],
          onSuccess: () => existingLoanPays.add(dedupKey),
        };
      },
      (delta) => emitStepProgress(delta, 'Importing loan payments...', 'bills_loans', 3)
    );

    // 10. Budgets (direct batched INSERT)
    await runStatementChunks(
      budgets,
      (budget) => {
        const mappedCategoryId = budget.category_id != null ? (categoryMap[budget.category_id] || null) : null;
        const dedupKey = `${mappedCategoryId ?? ''}|${budget.month}`;
        if (mode === 'merge' && existingBudgets.has(dedupKey)) return null;
        return {
          sql: 'INSERT INTO budgets (category_id, monthly_limit, month) VALUES (?,?,?)',
          params: [mappedCategoryId, budget.monthly_limit, budget.month],
          onSuccess: () => existingBudgets.add(dedupKey),
        };
      },
      (delta) => emitStepProgress(delta, 'Importing budgets...', 'bills_loans', 3)
    );

    // 10b. Category Budgets
    await runStatementChunks(
      restoredCategoryBudgets || [],
      (item) => {
        const mappedCatId = categoryMap[item.category_id];
        if (!mappedCatId) return null;
        const dedupKey = `${mappedCatId}|${item.month}|${item.year}`;
        if (mode === 'merge' && existingCatBudgets.has(dedupKey)) return null;
        return {
          sql: `INSERT OR REPLACE INTO category_budgets (
            category_id, amount, month, year, created_at, updated_at
          ) VALUES (?,?,?,?,?,?)`,
          params: [
            mappedCatId,
            item.amount,
            item.month,
            item.year,
            item.created_at || new Date().toISOString(),
            item.updated_at || new Date().toISOString(),
          ],
          onSuccess: () => existingCatBudgets.add(dedupKey),
        };
      },
      (delta) => emitStepProgress(delta, 'Importing category budgets...', 'bills_loans', 3)
    );

    // 10c. Bill Deleted Occurrences
    const cleanDeletedOccurrences = Array.isArray(bill_deleted_occurrences) ? bill_deleted_occurrences : [];
    await runStatementChunks(
      cleanDeletedOccurrences,
      (occ) => {
        const resolvedParentBackupId = discardedToWinner[occ.parent_bill_id] ?? occ.parent_bill_id;
        const newParentId = billMap[resolvedParentBackupId];
        if (!newParentId) return null;
        const parentType =
          backupBillById.get(resolvedParentBackupId)?.recurrence_type ||
          existingBillRecurrenceById.get(newParentId) ||
          null;
        const normalizedKey =
          normalizeBillOccurrenceKey(occ.recurrence_occurrence_key, parentType) ||
          occ.recurrence_occurrence_key;
        const dedupKey = `${newParentId}|${normalizedKey}`;
        if (mode === 'merge' && existingDeletedOccs.has(dedupKey)) return null;
        return {
          sql: 'INSERT OR IGNORE INTO bill_deleted_occurrences (parent_bill_id, recurrence_occurrence_key, deleted_at) VALUES (?,?,?)',
          params: [newParentId, normalizedKey, occ.deleted_at],
          onSuccess: () => existingDeletedOccs.add(dedupKey),
        };
      }
    );

    // 10d. Bill Linked Transactions + backfill transactions.bill_id
    const txBillBackfillStmts = [];
    await runStatementChunks(
      cleanBillLinkedTxs || [],
      (item) => {
        const newBillId = billMap[item.bill_id];
        const newTransactionId = resolveTxIdAcrossPasses(item.transaction_id);
        if (!newBillId || !newTransactionId) return null;

        const existingBillIdOnTx = existingTxBillById.get(newTransactionId);
        if (existingBillIdOnTx == null || existingBillIdOnTx === 0) {
          txBillBackfillStmts.push({
            sql: 'UPDATE transactions SET bill_id = ? WHERE id = ?',
            params: [newBillId, newTransactionId],
          });
          existingTxBillById.set(newTransactionId, newBillId);
        }

        const dedupKey = `${newBillId}|${newTransactionId}`;
        if (mode === 'merge' && existingBillLinks.has(dedupKey)) return null;
        return {
          sql: 'INSERT INTO bill_linked_transactions (bill_id, transaction_id, linked_at) VALUES (?,?,?)',
          params: [newBillId, newTransactionId, item.linked_at || new Date().toISOString()],
          onSuccess: () => existingBillLinks.add(dedupKey),
        };
      },
      (delta) => emitStepProgress(delta, 'Linking bill history...', 'bills_loans', 3)
    );

    if (txBillBackfillStmts.length > 0) {
      await runStatementChunks(txBillBackfillStmts, (s) => s);
    }

    // 10e. Smart Notepads
    if (restoredSmartNotepads.length > 0) {
      await runStatementChunks(
        restoredSmartNotepads,
        (item) => {
          const trimmedTitle = (item.title || '').trim();
          if (!trimmedTitle) return null;
          if (mode === 'merge' && existingNotepads.has(trimmedTitle)) return null;

          let dataStr = '';
          if (typeof item.data === 'string') {
            dataStr = item.data;
          } else if (item.data != null) {
            dataStr = JSON.stringify(item.data);
          } else {
            dataStr = JSON.stringify([]);
          }

          if (mode === 'replace' && item.id != null) {
            return {
              sql: `INSERT OR REPLACE INTO smart_notepads (
                id, title, data, total_income, total_expense, net_total, is_pinned, created_at, updated_at
              ) VALUES (?,?,?,?,?,?,?,?,?)`,
              params: [
                item.id,
                trimmedTitle,
                dataStr,
                Number(item.total_income) || 0,
                Number(item.total_expense) || 0,
                Number(item.net_total) || 0,
                item.is_pinned ? 1 : 0,
                item.created_at || new Date().toISOString(),
                item.updated_at || new Date().toISOString(),
              ],
            };
          }

          return {
            sql: `INSERT INTO smart_notepads (
              title, data, total_income, total_expense, net_total, is_pinned, created_at, updated_at
            ) VALUES (?,?,?,?,?,?,?,?)`,
            params: [
              trimmedTitle,
              dataStr,
              Number(item.total_income) || 0,
              Number(item.total_expense) || 0,
              Number(item.net_total) || 0,
              item.is_pinned ? 1 : 0,
              item.created_at || new Date().toISOString(),
              item.updated_at || new Date().toISOString(),
            ],
            onSuccess: () => existingNotepads.add(trimmedTitle),
          };
        },
        (delta) => emitStepProgress(delta, 'Importing Smart Notepads...', 'notepads', 3)
      );
    }

    // Post-restore synchronization lifecycle
    emitProgress(95, 'Synchronizing credit cards & bills...', {
      phase: 'finalizing',
      stepIndex: 4,
      totalSteps: 4,
      processedItems: totalItems,
      totalItems,
      counts: { restored: restoredCount, skipped: skippedCount },
    }, true);

    try {
      const { refreshCreditCardTotals, syncCreditCardBillAmount } = require('./creditCards');
      const allCards = Object.values(cardMap);
      for (const cardId of allCards) {
        if (!cardId) continue;
        try {
          await refreshCreditCardTotals(cardId);
          await syncCreditCardBillAmount(cardId);
        } catch (cardErr) {
          console.warn(`Failed to sync credit card ${cardId} post-restore:`, cardErr);
        }
      }
    } catch (e) {
      console.warn('Post-restore credit card sync failed:', e);
    }

    if (cleanBills.length > 0 || cleanBillLinkedTxs.length > 0) {
      try {
        const { healDuplicateBills, syncBillStatuses } = require('./bills');
        await healDuplicateBills();
        await syncBillStatuses();
      } catch (e) {
        console.warn('Post-restore bill healing failed:', e);
      }
    }

    if (restoredNotifications.length > 0) {
      for (const ns of restoredNotifications) {
        try {
          const safeHour = typeof ns.hour === 'string' ? 9 : Number(ns.hour) || 0;
          const safeMinute = typeof ns.minute === 'string' ? 0 : Number(ns.minute) || 0;
          const safeEnabled = ns.enabled === 1 || ns.enabled === true ? 1 : 0;

          const existing = await getNotificationByType(ns.type);
          if (existing) {
            await updateNotification(existing.id, {
              enabled: safeEnabled,
              hour: safeHour,
              minute: safeMinute,
              title: ns.title || existing.title,
              body: ns.body || existing.body,
            });
          }
        } catch (e) {
          console.warn('Failed to restore notification setting', ns.type, e);
        }
      }

      try {
        await rescheduleAll();
        await syncBillNotifications();
      } catch (e) {
        console.warn('Failed to reschedule notifications after restore', e);
      }
    }

    if (rawData.auto_backup_settings) {
      try {
        const { getAutomaticBackupConfig, setAutomaticBackupConfig } = require('./automaticBackupService');
        const currentCfg = await getAutomaticBackupConfig();
        const incoming = rawData.auto_backup_settings;
        const mergedCfg = {
          ...currentCfg,
          backupTime: incoming.backupTime || currentCfg.backupTime || '23:00',
          enabled: incoming.enabled ? (Platform.OS === 'android' ? !!currentCfg.directoryUri : true) : false,
        };
        await setAutomaticBackupConfig(mergedCfg);
      } catch (e) {
        console.warn('Failed to restore auto backup settings:', e);
      }
    }

    const elapsedMs = Date.now() - startTime;
    emitProgress(100, 'Restore completed successfully!', {
      phase: 'done',
      stepIndex: 4,
      totalSteps: 4,
      processedItems: totalItems,
      totalItems,
      counts: { restored: restoredCount, skipped: skippedCount },
    }, true);

    events.emit('transactionsChanged', { action: 'restore' });
    events.emit('categoriesChanged', { action: 'restore' });
    events.emit('sourcesChanged', { action: 'restore' });
    events.emit('billsChanged', { action: 'restore' });
    events.emit('loansChanged', { action: 'restore' });
    events.emit('loanPaymentsChanged', { action: 'restore' });
    events.emit('budgetsChanged', { action: 'restore' });
    events.emit('statementChanged', { action: 'restore' });
    await yieldToUI();

    return {
      success: true,
      counts: { restored: restoredCount, skipped: skippedCount },
      elapsedMs,
    };
  } catch (error) {
    console.error('Restore failed:', error);
    try {
      if (mode === 'replace' && replaceSnapshot) {
        await restoreReplaceSnapshot(replaceSnapshot, emitProgress);
      } else if (mode === 'merge' && mergeMaxIds) {
        await rollbackMergeByMaxIds(mergeMaxIds, emitProgress);
      }
    } catch (rollbackErr) {
      console.error('Database rollback failed critically:', rollbackErr);
    }
    throw error;
  }
}
