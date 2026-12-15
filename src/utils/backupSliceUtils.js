const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const DEFAULT_MODULES = {
  categories: true,
  sources: true,
  creditCards: true,
  loans: true,
  bills: true,
  budgets: true,
  smartNotepads: true,
  notifications: true,
  autoBackupSettings: true,
  transactions: true,
};

/**
 * Parse a date string into local calendar year and YYYY-MM month key,
 * matching reports.js local date semantics.
 */
export function parseBackupPeriod(rawDate) {
  if (!rawDate) {
    return { year: 'Other', month: null, monthKey: 'undated', isUndated: true };
  }

  const trimmed = String(rawDate).trim();
  if (!trimmed) {
    return { year: 'Other', month: null, monthKey: 'undated', isUndated: true };
  }

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  let dateObj = null;

  if (dateOnlyMatch) {
    const y = Number(dateOnlyMatch[1]);
    const m = Number(dateOnlyMatch[2]);
    const d = Number(dateOnlyMatch[3]);
    if (y >= 1900 && m >= 1 && m <= 12) {
      dateObj = new Date(y, m - 1, d);
    }
  } else {
    const normalized = trimmed.includes(' ') && !trimmed.includes('T')
      ? trimmed.replace(' ', 'T')
      : trimmed;
    const parsed = new Date(normalized);
    if (!Number.isNaN(parsed.getTime())) {
      dateObj = parsed;
    }
  }

  if (!dateObj || Number.isNaN(dateObj.getTime())) {
    return { year: 'Other', month: null, monthKey: 'undated', isUndated: true };
  }

  const yearNum = dateObj.getFullYear();
  const monthNum = dateObj.getMonth() + 1;
  const year = String(yearNum);
  const monthKey = `${year}-${String(monthNum).padStart(2, '0')}`;

  return {
    year,
    month: monthNum,
    monthKey,
    isUndated: false,
  };
}

function parseYearMonthKey(monthKey) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(monthKey || '').trim());
  if (!m) {
    return { year: 'Other', month: null, monthKey: 'undated', isUndated: true };
  }
  const monthNum = Number(m[2]);
  if (monthNum < 1 || monthNum > 12) {
    return { year: 'Other', month: null, monthKey: 'undated', isUndated: true };
  }
  return {
    year: m[1],
    month: monthNum,
    monthKey: `${m[1]}-${m[2]}`,
    isUndated: false,
  };
}

export function getMonthShortLabel(monthNum) {
  if (!monthNum || monthNum < 1 || monthNum > 12) return 'Other';
  return MONTH_NAMES[monthNum - 1];
}

export function formatMonthKeyLabel(monthKey) {
  if (!monthKey || monthKey === 'undated') return 'Undated';
  const parsed = parseYearMonthKey(monthKey);
  if (parsed.isUndated) return String(monthKey);
  return `${getMonthShortLabel(parsed.month)} ${parsed.year}`;
}

export function formatDurationMs(ms) {
  const safeMs = Math.max(0, Number(ms) || 0);
  if (safeMs < 1000) return '< 1s';
  const totalSeconds = Math.round(safeMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function resolvePeriodStatus(backupCount, dbCount) {
  if (backupCount <= 0) return 'synced';
  if (dbCount <= 0) return 'pending';
  if (dbCount >= backupCount) return 'synced';
  return 'partial';
}

function getOrCreateYearBucket(yearsMap, year) {
  if (!yearsMap.has(year)) {
    yearsMap.set(year, {
      year,
      transactionCount: 0,
      incomeCount: 0,
      expenseCount: 0,
      incomeTotal: 0,
      expenseTotal: 0,
      budgetCount: 0,
      billCount: 0,
      loanPaymentCount: 0,
      statementCount: 0,
      ccPaymentCount: 0,
      dbTransactionCount: 0,
      monthsMap: new Map(),
    });
  }
  return yearsMap.get(year);
}

function getOrCreateMonthBucket(yearBucket, period, dbMonthsMap) {
  if (!yearBucket.monthsMap.has(period.monthKey)) {
    const dbTxCount = Number(dbMonthsMap?.[period.monthKey] || 0);
    yearBucket.monthsMap.set(period.monthKey, {
      monthKey: period.monthKey,
      year: period.year,
      month: period.month,
      label: period.isUndated ? 'Undated' : getMonthShortLabel(period.month),
      fullLabel: formatMonthKeyLabel(period.monthKey),
      isUndated: period.isUndated,
      transactionCount: 0,
      incomeCount: 0,
      expenseCount: 0,
      incomeTotal: 0,
      expenseTotal: 0,
      budgetCount: 0,
      billCount: 0,
      loanPaymentCount: 0,
      statementCount: 0,
      ccPaymentCount: 0,
      dbTransactionCount: dbTxCount,
      status: 'pending',
    });
  }
  return yearBucket.monthsMap.get(period.monthKey);
}

/**
 * Summarize backup contents into Year -> Month buckets and module counts,
 * comparing against optional local DB period summary for sync status.
 */
export function analyzeBackupContents(backupData, dbSummary = null) {
  const data = (backupData && backupData.data) || {};
  const transactions = Array.isArray(data.transactions) ? data.transactions : [];
  const categories = Array.isArray(data.categories) ? data.categories : [];
  const sources = Array.isArray(data.sources) ? data.sources : [];
  const budgets = Array.isArray(data.budgets) ? data.budgets : [];
  const categoryBudgets = Array.isArray(data.category_budgets)
    ? data.category_budgets
    : (Array.isArray(data.categoryBudgets) ? data.categoryBudgets : []);
  const bills = Array.isArray(data.bills) ? data.bills : [];
  const loans = Array.isArray(data.loans) ? data.loans : [];
  const loanPayments = Array.isArray(data.loan_payments) ? data.loan_payments : [];
  const creditCards = Array.isArray(data.credit_cards) ? data.credit_cards : [];
  const statements = Array.isArray(data.credit_card_statements) ? data.credit_card_statements : [];
  const ccPayments = Array.isArray(data.credit_card_payments) ? data.credit_card_payments : [];
  const smartNotepads = Array.isArray(data.smart_notepads)
    ? data.smart_notepads
    : (Array.isArray(data.paper_ledgers) ? data.paper_ledgers : []);
  const notifications = Array.isArray(data.notifications)
    ? data.notifications
    : (Array.isArray(data.notification_settings) ? data.notification_settings : []);

  const dbMonthsMap = (dbSummary && dbSummary.months) || {};
  const yearsMap = new Map();

  for (const tx of transactions) {
    const period = parseBackupPeriod(tx.date || tx.created_at);
    const yb = getOrCreateYearBucket(yearsMap, period.year);
    const mb = getOrCreateMonthBucket(yb, period, dbMonthsMap);
    const amount = Number(tx.amount) || 0;

    yb.transactionCount += 1;
    mb.transactionCount += 1;

    if (tx.type === 'income') {
      yb.incomeCount += 1;
      yb.incomeTotal += amount;
      mb.incomeCount += 1;
      mb.incomeTotal += amount;
    } else if (tx.type === 'expense') {
      yb.expenseCount += 1;
      yb.expenseTotal += amount;
      mb.expenseCount += 1;
      mb.expenseTotal += amount;
    }
  }

  for (const b of budgets) {
    const period = parseYearMonthKey(b.month);
    const yb = getOrCreateYearBucket(yearsMap, period.year);
    const mb = getOrCreateMonthBucket(yb, period, dbMonthsMap);
    yb.budgetCount += 1;
    mb.budgetCount += 1;
  }

  for (const cb of categoryBudgets) {
    const key = cb.year && cb.month
      ? `${cb.year}-${String(cb.month).padStart(2, '0')}`
      : 'undated';
    const period = parseYearMonthKey(key);
    const yb = getOrCreateYearBucket(yearsMap, period.year);
    const mb = getOrCreateMonthBucket(yb, period, dbMonthsMap);
    yb.budgetCount += 1;
    mb.budgetCount += 1;
  }

  for (const bill of bills) {
    if (Number(bill.is_recurring) === 1 && !bill.parent_bill_id) continue;
    const period = parseBackupPeriod(bill.due_date || bill.paid_at || bill.created_at);
    const yb = getOrCreateYearBucket(yearsMap, period.year);
    const mb = getOrCreateMonthBucket(yb, period, dbMonthsMap);
    yb.billCount += 1;
    mb.billCount += 1;
  }

  for (const lp of loanPayments) {
    const period = parseBackupPeriod(lp.payment_date || lp.created_at);
    const yb = getOrCreateYearBucket(yearsMap, period.year);
    const mb = getOrCreateMonthBucket(yb, period, dbMonthsMap);
    yb.loanPaymentCount += 1;
    mb.loanPaymentCount += 1;
  }

  for (const stmt of statements) {
    const period = parseBackupPeriod(stmt.statement_date || stmt.statement_end || stmt.due_date);
    const yb = getOrCreateYearBucket(yearsMap, period.year);
    const mb = getOrCreateMonthBucket(yb, period, dbMonthsMap);
    yb.statementCount += 1;
    mb.statementCount += 1;
  }

  for (const ccp of ccPayments) {
    const period = parseBackupPeriod(ccp.payment_date || ccp.created_at);
    const yb = getOrCreateYearBucket(yearsMap, period.year);
    const mb = getOrCreateMonthBucket(yb, period, dbMonthsMap);
    yb.ccPaymentCount += 1;
    mb.ccPaymentCount += 1;
  }

  const sortYears = (a, b) => {
    if (a.year === 'Other') return 1;
    if (b.year === 'Other') return -1;
    return Number(b.year) - Number(a.year);
  };

  const years = Array.from(yearsMap.values())
    .map((yb) => {
      const months = Array.from(yb.monthsMap.values())
        .map((mb) => {
          const itemCount =
            mb.transactionCount +
            mb.budgetCount +
            mb.billCount +
            mb.loanPaymentCount +
            mb.statementCount +
            mb.ccPaymentCount;
          return {
            ...mb,
            itemCount,
            status: resolvePeriodStatus(mb.transactionCount, mb.dbTransactionCount),
          };
        })
        .sort((a, b) => {
          if (a.isUndated) return 1;
          if (b.isUndated) return -1;
          return (a.month || 0) - (b.month || 0);
        });

      const dbTxTotal = months.reduce(
        (sum, m) => sum + Math.min(m.transactionCount, m.dbTransactionCount),
        0
      );
      const itemCount =
        yb.transactionCount +
        yb.budgetCount +
        yb.billCount +
        yb.loanPaymentCount +
        yb.statementCount +
        yb.ccPaymentCount;

      return {
        year: yb.year,
        transactionCount: yb.transactionCount,
        incomeCount: yb.incomeCount,
        expenseCount: yb.expenseCount,
        incomeTotal: yb.incomeTotal,
        expenseTotal: yb.expenseTotal,
        budgetCount: yb.budgetCount,
        billCount: yb.billCount,
        loanPaymentCount: yb.loanPaymentCount,
        statementCount: yb.statementCount,
        ccPaymentCount: yb.ccPaymentCount,
        itemCount,
        dbTransactionCount: dbTxTotal,
        status: resolvePeriodStatus(yb.transactionCount, dbTxTotal),
        months,
      };
    })
    .sort(sortYears);

  const flatMonths = years
    .flatMap((y) => y.months)
    .sort((a, b) => {
      if (a.isUndated) return 1;
      if (b.isUndated) return -1;
      return b.monthKey.localeCompare(a.monthKey);
    });

  const numericYears = years.filter((y) => y.year !== 'Other').map((y) => y.year);
  const yearRange = numericYears.length > 0
    ? {
        minYear: numericYears[numericYears.length - 1],
        maxYear: numericYears[0],
      }
    : null;

  return {
    timestamp: backupData?.timestamp || null,
    version: backupData?.version || null,
    totalTransactions: transactions.length,
    totalRecords:
      transactions.length +
      categories.length +
      sources.length +
      budgets.length +
      categoryBudgets.length +
      bills.length +
      loans.length +
      loanPayments.length +
      creditCards.length +
      statements.length +
      ccPayments.length +
      smartNotepads.length,
    yearRange,
    years,
    flatMonths,
    modules: {
      categories: categories.length,
      sources: sources.length,
      creditCards: creditCards.length,
      loans: loans.length,
      bills: bills.length,
      budgets: budgets.length + categoryBudgets.length,
      smartNotepads: smartNotepads.length,
      notifications: notifications.length + (data.auto_backup_settings ? 1 : 0),
    },
  };
}

function getNormalizedModules(modules) {
  return {
    ...DEFAULT_MODULES,
    ...(modules || {}),
  };
}

/**
 * Filter a backup payload down to selected years, months, and modules while
 * automatically preserving transfer legs and referenced master dependencies.
 */
export function sliceBackupForRestore(backupData, selection = null) {
  if (!backupData || !backupData.data || !selection || selection.scope === 'all') {
    return backupData;
  }

  const data = backupData.data;
  const modules = getNormalizedModules(selection.modules);
  const selectedYears = new Set(Array.isArray(selection.years) ? selection.years.map(String) : []);
  const selectedMonths = new Set(Array.isArray(selection.months) ? selection.months.map(String) : []);
  const hasPeriodFilter = selectedYears.size > 0 || selectedMonths.size > 0;

  const matchesPeriod = (period) => {
    if (!hasPeriodFilter) return false;
    return selectedYears.has(period.year) || selectedMonths.has(period.monthKey);
  };

  const allCategories = Array.isArray(data.categories) ? data.categories : [];
  const allSources = Array.isArray(data.sources) ? data.sources : [];
  const allCreditCards = Array.isArray(data.credit_cards) ? data.credit_cards : [];
  const allBills = Array.isArray(data.bills) ? data.bills : [];
  const allBillLinkedTxs = Array.isArray(data.bill_linked_transactions) ? data.bill_linked_transactions : [];
  const allBillDeleted = Array.isArray(data.bill_deleted_occurrences) ? data.bill_deleted_occurrences : [];
  const allLoans = Array.isArray(data.loans) ? data.loans : [];
  const allLoanPayments = Array.isArray(data.loan_payments) ? data.loan_payments : [];
  const allStatements = Array.isArray(data.credit_card_statements) ? data.credit_card_statements : [];
  const allCcPayments = Array.isArray(data.credit_card_payments) ? data.credit_card_payments : [];
  const allBudgets = Array.isArray(data.budgets) ? data.budgets : [];
  const allCategoryBudgets = Array.isArray(data.category_budgets)
    ? data.category_budgets
    : (Array.isArray(data.categoryBudgets) ? data.categoryBudgets : []);
  const allTransactions = Array.isArray(data.transactions) ? data.transactions : [];
  const allSmartNotepads = Array.isArray(data.smart_notepads)
    ? data.smart_notepads
    : (Array.isArray(data.paper_ledgers) ? data.paper_ledgers : []);
  const allNotifications = Array.isArray(data.notifications)
    ? data.notifications
    : (Array.isArray(data.notification_settings) ? data.notification_settings : []);

  // 1. Transactions (include both legs of any matched transfer_group_id)
  let selectedTransactions = [];
  if (modules.transactions && hasPeriodFilter) {
    const matchedTransferGroups = new Set();
    const initialTxIds = new Set();

    for (const tx of allTransactions) {
      const period = parseBackupPeriod(tx.date || tx.created_at);
      if (matchesPeriod(period)) {
        initialTxIds.add(tx.id);
        if (tx.transfer_group_id) {
          matchedTransferGroups.add(tx.transfer_group_id);
        }
      }
    }

    selectedTransactions = allTransactions.filter(
      (tx) =>
        initialTxIds.has(tx.id) ||
        (tx.transfer_group_id && matchedTransferGroups.has(tx.transfer_group_id))
    );
  }

  // 2. Budgets & Category Budgets
  const selectedBudgets = modules.budgets && hasPeriodFilter
    ? allBudgets.filter((b) => matchesPeriod(parseYearMonthKey(b.month)))
    : [];

  const selectedCategoryBudgets = modules.budgets && hasPeriodFilter
    ? allCategoryBudgets.filter((cb) => {
        const key = cb.year && cb.month
          ? `${cb.year}-${String(cb.month).padStart(2, '0')}`
          : 'undated';
        return matchesPeriod(parseYearMonthKey(key));
      })
    : [];

  // 3. Period-bound bills, loan payments, statements, and CC payments
  const selectedLoanPayments = (hasPeriodFilter && (modules.loans || modules.transactions))
    ? allLoanPayments.filter((lp) => matchesPeriod(parseBackupPeriod(lp.payment_date || lp.created_at)))
    : (modules.loans && !hasPeriodFilter ? allLoanPayments : []);

  const selectedStatements = (hasPeriodFilter && (modules.creditCards || modules.transactions))
    ? allStatements.filter((s) => matchesPeriod(parseBackupPeriod(s.statement_date || s.statement_end || s.due_date)))
    : (modules.creditCards && !hasPeriodFilter ? allStatements : []);

  const selectedCcPayments = (hasPeriodFilter && (modules.creditCards || modules.transactions))
    ? allCcPayments.filter((p) => matchesPeriod(parseBackupPeriod(p.payment_date || p.created_at)))
    : (modules.creditCards && !hasPeriodFilter ? allCcPayments : []);

  // 4. Resolve bills (explicit module OR period occurrences OR referenced by selected transactions/cards/statements)
  const billById = new Map(allBills.map((b) => [b.id, b]));
  const neededBillIds = new Set();

  if (modules.bills) {
    for (const bill of allBills) {
      const isTemplate = Number(bill.is_recurring) === 1 && !bill.parent_bill_id;
      if (!hasPeriodFilter || isTemplate) {
        neededBillIds.add(bill.id);
      } else if (matchesPeriod(parseBackupPeriod(bill.due_date || bill.paid_at || bill.created_at))) {
        neededBillIds.add(bill.id);
      }
    }
  } else if (hasPeriodFilter && modules.transactions) {
    for (const bill of allBills) {
      const isTemplate = Number(bill.is_recurring) === 1 && !bill.parent_bill_id;
      if (!isTemplate && matchesPeriod(parseBackupPeriod(bill.due_date || bill.paid_at || bill.created_at))) {
        neededBillIds.add(bill.id);
      }
    }
  }

  for (const tx of selectedTransactions) {
    if (tx.bill_id != null) neededBillIds.add(tx.bill_id);
  }
  for (const stmt of selectedStatements) {
    if (stmt.bill_id != null) neededBillIds.add(stmt.bill_id);
  }

  // 5. Resolve loans (explicit module OR referenced by selected loan_payments / transactions)
  const neededLoanIds = new Set();
  if (modules.loans) {
    for (const loan of allLoans) neededLoanIds.add(loan.id);
  }
  for (const lp of selectedLoanPayments) {
    if (lp.loan_id != null) neededLoanIds.add(lp.loan_id);
  }
  for (const tx of selectedTransactions) {
    if (tx.loan_id != null) neededLoanIds.add(tx.loan_id);
  }
  const selectedLoans = allLoans.filter((l) => neededLoanIds.has(l.id));

  // 6. Resolve credit cards (explicit module OR referenced by statements/payments/tx source_ids)
  const cardBySourceId = new Map();
  for (const card of allCreditCards) {
    if (card.source_id != null) cardBySourceId.set(card.source_id, card);
  }

  const neededCardIds = new Set();
  if (modules.creditCards) {
    for (const card of allCreditCards) neededCardIds.add(card.id);
  }
  for (const stmt of selectedStatements) {
    if (stmt.card_id != null) neededCardIds.add(stmt.card_id);
  }
  for (const p of selectedCcPayments) {
    if (p.card_id != null) neededCardIds.add(p.card_id);
  }
  for (const tx of selectedTransactions) {
    const matchedCard = cardBySourceId.get(tx.source_id);
    if (matchedCard) neededCardIds.add(matchedCard.id);
  }

  const selectedCreditCards = allCreditCards.filter((c) => neededCardIds.has(c.id));
  for (const card of selectedCreditCards) {
    if (card.payment_bill_id != null) neededBillIds.add(card.payment_bill_id);
  }

  // Ensure parent recurring bill templates are included for any needed child bills
  for (const billId of Array.from(neededBillIds)) {
    const bill = billById.get(billId);
    if (bill && bill.parent_bill_id != null) {
      neededBillIds.add(bill.parent_bill_id);
    }
  }
  const selectedBills = allBills.filter((b) => neededBillIds.has(b.id));

  const selectedTxIdSet = new Set(selectedTransactions.map((t) => t.id));
  const selectedBillIdSet = new Set(selectedBills.map((b) => b.id));

  const selectedBillDeletedOccurrences = allBillDeleted.filter(
    (occ) => selectedBillIdSet.has(occ.parent_bill_id)
  );
  const selectedBillLinkedTransactions = allBillLinkedTxs.filter(
    (link) => selectedBillIdSet.has(link.bill_id) || selectedTxIdSet.has(link.transaction_id)
  );

  // 7. Resolve categories & sources (explicit module OR referenced dependencies)
  const neededCatIds = new Set();
  const neededSrcIds = new Set();

  if (modules.categories) {
    for (const c of allCategories) neededCatIds.add(c.id);
  } else {
    for (const tx of selectedTransactions) if (tx.category_id != null) neededCatIds.add(tx.category_id);
    for (const b of selectedBills) if (b.category_id != null) neededCatIds.add(b.category_id);
    for (const b of selectedBudgets) if (b.category_id != null) neededCatIds.add(b.category_id);
    for (const cb of selectedCategoryBudgets) if (cb.category_id != null) neededCatIds.add(cb.category_id);
    for (const lp of selectedLoanPayments) if (lp.payment_category_id != null) neededCatIds.add(lp.payment_category_id);
  }

  if (modules.sources) {
    for (const s of allSources) neededSrcIds.add(s.id);
  } else {
    for (const tx of selectedTransactions) if (tx.source_id != null) neededSrcIds.add(tx.source_id);
    for (const b of selectedBills) if (b.source_id != null) neededSrcIds.add(b.source_id);
    for (const c of selectedCreditCards) if (c.source_id != null) neededSrcIds.add(c.source_id);
    for (const p of selectedCcPayments) if (p.source_id != null) neededSrcIds.add(p.source_id);
    for (const lp of selectedLoanPayments) if (lp.payment_source_id != null) neededSrcIds.add(lp.payment_source_id);
  }

  const selectedCategories = allCategories.filter((c) => neededCatIds.has(c.id));
  const selectedSources = allSources.filter((s) => neededSrcIds.has(s.id));

  // 8. Standalone modules
  const selectedSmartNotepads = modules.smartNotepads ? allSmartNotepads : [];
  const selectedNotifications = modules.notifications ? allNotifications : [];
  const selectedAutoBackupSettings = modules.autoBackupSettings ? (data.auto_backup_settings || null) : null;

  return {
    ...backupData,
    data: {
      transactions: selectedTransactions,
      categories: selectedCategories,
      sources: selectedSources,
      budgets: selectedBudgets,
      category_budgets: selectedCategoryBudgets,
      categoryBudgets: selectedCategoryBudgets,
      bills: selectedBills,
      bill_linked_transactions: selectedBillLinkedTransactions,
      bill_deleted_occurrences: selectedBillDeletedOccurrences,
      loans: selectedLoans,
      loan_payments: selectedLoanPayments,
      credit_cards: selectedCreditCards,
      credit_card_statements: selectedStatements,
      credit_card_payments: selectedCcPayments,
      notifications: selectedNotifications,
      auto_backup_settings: selectedAutoBackupSettings,
      smart_notepads: selectedSmartNotepads,
    },
  };
}

/**
 * Pick the newest year or month that is not yet fully synced in the local DB.
 */
export function findNextPendingPeriod(analysis, granularity = 'year') {
  if (!analysis || !Array.isArray(analysis.years)) return null;

  if (granularity === 'month') {
    for (const m of analysis.flatMonths || []) {
      if (m.status !== 'synced') {
        return { type: 'month', key: m.monthKey, label: m.fullLabel };
      }
    }
    return null;
  }

  for (const y of analysis.years) {
    if (y.status !== 'synced') {
      return { type: 'year', key: y.year, label: y.year };
    }
  }
  return null;
}

/**
 * Compute lightweight summary metrics for the selection footer & confirmation.
 */
export function summarizeSelection(backupData, selection) {
  const sliced = sliceBackupForRestore(backupData, selection);
  const d = (sliced && sliced.data) || {};
  const txCount = Array.isArray(d.transactions) ? d.transactions.length : 0;
  const totalCount =
    txCount +
    (d.categories?.length || 0) +
    (d.sources?.length || 0) +
    (d.budgets?.length || 0) +
    (d.category_budgets?.length || 0) +
    (d.bills?.length || 0) +
    (d.loans?.length || 0) +
    (d.loan_payments?.length || 0) +
    (d.credit_cards?.length || 0) +
    (d.credit_card_statements?.length || 0) +
    (d.credit_card_payments?.length || 0) +
    (d.smart_notepads?.length || 0);

  // Rough optimistic estimate with executeBatch (~2500 rows/sec on mobile)
  const estimatedMs = Math.max(500, Math.round((totalCount / 2500) * 1000));

  return {
    transactionCount: txCount,
    totalCount,
    smartNotepadsCount: d.smart_notepads?.length || 0,
    billsCount: d.bills?.length || 0,
    loansCount: d.loans?.length || 0,
    categoriesCount: d.categories?.length || 0,
    sourcesCount: d.sources?.length || 0,
    estimatedMs,
    estimatedLabel: formatDurationMs(estimatedMs),
  };
}

export function createDefaultModuleSelection() {
  return { ...DEFAULT_MODULES };
}

export function getYearSelectionState(periodSelection, yearBucket) {
  const years = Array.isArray(periodSelection?.years) ? periodSelection.years : [];
  const months = Array.isArray(periodSelection?.months) ? periodSelection.months : [];
  if (!yearBucket) return 'none';
  if (years.includes(yearBucket.year)) return 'all';

  const yearMonthKeys = (yearBucket.months || []).map((m) => m.monthKey);
  if (yearMonthKeys.length === 0) return 'none';
  const matched = yearMonthKeys.filter((k) => months.includes(k));
  if (matched.length === 0) return 'none';
  if (matched.length === yearMonthKeys.length) return 'all';
  return 'partial';
}

export function toggleYearSelection(periodSelection, targetYear, analysis) {
  const prevYears = Array.isArray(periodSelection?.years) ? [...periodSelection.years] : [];
  const prevMonths = Array.isArray(periodSelection?.months) ? [...periodSelection.months] : [];
  const yearBucket = (analysis?.years || []).find((y) => y.year === targetYear);
  const yearMonthKeys = new Set((yearBucket?.months || []).map((m) => m.monthKey));

  const currentState = getYearSelectionState({ years: prevYears, months: prevMonths }, yearBucket);
  if (currentState === 'all') {
    return {
      years: prevYears.filter((y) => y !== targetYear),
      months: prevMonths.filter((m) => !yearMonthKeys.has(m)),
    };
  }

  const nextYears = prevYears.includes(targetYear) ? prevYears : [...prevYears, targetYear];
  const nextMonths = prevMonths.filter((m) => !yearMonthKeys.has(m));
  return { years: nextYears, months: nextMonths };
}

export function toggleMonthSelection(periodSelection, monthKey, yearKey, analysis) {
  const prevYears = Array.isArray(periodSelection?.years) ? [...periodSelection.years] : [];
  const prevMonths = Array.isArray(periodSelection?.months) ? [...periodSelection.months] : [];
  const yearBucket = (analysis?.years || []).find((y) => y.year === yearKey);
  const yearMonthKeys = (yearBucket?.months || []).map((m) => m.monthKey);

  // If the entire parent year was selected, expand it into sibling months except the toggled one
  if (prevYears.includes(yearKey)) {
    const nextYears = prevYears.filter((y) => y !== yearKey);
    const expanded = yearMonthKeys.filter((k) => k !== monthKey);
    const nextMonths = Array.from(new Set([...prevMonths, ...expanded]));
    return { years: nextYears, months: nextMonths };
  }

  const hasMonth = prevMonths.includes(monthKey);
  let nextMonths = hasMonth
    ? prevMonths.filter((k) => k !== monthKey)
    : [...prevMonths, monthKey];

  // Collapse back into parent year when every month of the year is selected
  if (yearMonthKeys.length > 0 && yearMonthKeys.every((k) => nextMonths.includes(k))) {
    const monthSet = new Set(yearMonthKeys);
    nextMonths = nextMonths.filter((k) => !monthSet.has(k));
    const nextYears = prevYears.includes(yearKey) ? prevYears : [...prevYears, yearKey];
    return { years: nextYears, months: nextMonths };
  }

  return { years: prevYears, months: nextMonths };
}

export function resolveRestoreStepIndex(phase) {
  switch (phase) {
    case 'preparing':
    case 'indexing':
    case 'rollback':
      return 0;
    case 'masters':
      return 1;
    case 'transactions':
    case 'bills_loans':
    case 'cards':
    case 'notepads':
      return 2;
    case 'finalizing':
      return 3;
    case 'done':
      return 4;
    default:
      return 0;
  }
}

export default {
  parseBackupPeriod,
  getMonthShortLabel,
  formatMonthKeyLabel,
  formatDurationMs,
  analyzeBackupContents,
  sliceBackupForRestore,
  findNextPendingPeriod,
  summarizeSelection,
  createDefaultModuleSelection,
  getYearSelectionState,
  toggleYearSelection,
  toggleMonthSelection,
  resolveRestoreStepIndex,
};
