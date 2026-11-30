function parseHexRgb(hex) {
  if (typeof hex !== 'string') return null;
  let clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

/**
 * Ensures category accent colors remain readable against light or dark card surfaces.
 */
export function getReadableColor(hex, isDarkMode, fallback) {
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallback;
  const lum = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
  if (isDarkMode && lum < 0.22) return '#94A3B8';
  if (!isDarkMode && lum > 0.86) return '#475569';
  return hex;
}

/**
 * Returns a soft rgba tint background matching a category color for light or dark mode.
 */
export function getSoftTint(hex, isDarkMode, fallbackBg) {
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallbackBg;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${isDarkMode ? 0.18 : 0.12})`;
}

/**
 * Classifies a budget row into 'over', 'near', or 'track'.
 */
export function getBudgetStatusKey(budget) {
  const limit = Number(budget?.budget || 0);
  const spent = Number(budget?.spent || 0);
  const pct = Number(budget?.percentage || 0);
  if (Boolean(budget?.exceeded) || (limit > 0 && spent > limit) || pct > 100) {
    return 'over';
  }
  if (pct >= 80) return 'near';
  return 'track';
}

/**
 * Computes elapsed and remaining days within the reference calendar month.
 */
export function computeCurrentMonthPace(referenceDate = new Date()) {
  const ref = referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
    ? referenceDate
    : new Date();
  const year = ref.getFullYear();
  const monthIndex = ref.getMonth();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const daysElapsed = Math.max(1, Math.min(daysInMonth, ref.getDate()));
  const daysRemaining = Math.max(0, daysInMonth - ref.getDate());
  return {
    daysInMonth,
    daysElapsed,
    daysRemaining,
  };
}

/**
 * Builds consistent categoryBudgets and unbudgeted otherCategorySpending lists
 * from a single current-month transaction snapshot.
 */
export function buildCurrentMonthCategoryAndOtherData({
  budgets = [],
  transactions = [],
  categoriesMap = {},
} = {}) {
  const safeBudgets = Array.isArray(budgets) ? budgets : [];
  const safeTransactions = Array.isArray(transactions) ? transactions : [];

  const spentByCategory = {};
  let uncategorizedSpent = 0;

  for (const tx of safeTransactions) {
    const amount = Number(tx?.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    if (
      tx?.category_id === null ||
      tx?.category_id === undefined ||
      String(tx.category_id).trim() === ''
    ) {
      uncategorizedSpent += amount;
      continue;
    }

    const catKey = String(tx.category_id).trim();
    spentByCategory[catKey] = (spentByCategory[catKey] || 0) + amount;
  }

  const budgetedCategoryIds = new Set(
    safeBudgets
      .filter((b) => b?.category_id !== null && b?.category_id !== undefined)
      .map((b) => String(b.category_id))
  );

  const categoryBudgets = safeBudgets.map((budget) => {
    const categoryId = budget.category_id;
    const category =
      categoriesMap?.[String(categoryId)] ||
      categoriesMap?.[Number(categoryId)] ||
      {};
    const budgetAmount = Number(budget.amount || 0);
    const spent = Number(spentByCategory[String(categoryId)] || 0);
    const remaining = budgetAmount - spent;
    const percentage = budgetAmount > 0 ? (spent / budgetAmount) * 100 : 0;

    return {
      id: budget.id,
      categoryId,
      categoryName: category.name || 'Uncategorized',
      icon: category.icon || 'tag',
      color: category.color || '#64748B',
      budget: budgetAmount,
      spent,
      remaining,
      percentage,
      exceeded: budgetAmount > 0 ? spent > budgetAmount : spent > 0,
    };
  });

  const otherCategorySpending = Object.entries(spentByCategory)
    .filter(([catKey, amount]) => !budgetedCategoryIds.has(catKey) && amount > 0)
    .map(([catKey, amount]) => {
      const category =
        categoriesMap?.[catKey] ||
        categoriesMap?.[Number(catKey)] ||
        {};
      return {
        categoryId: category.id ?? catKey,
        categoryName: category.name || 'Uncategorized',
        icon: category.icon || 'tag',
        color: category.color || '#64748B',
        amount: Number(amount || 0),
        isUncategorized: false,
      };
    });

  if (uncategorizedSpent > 0) {
    otherCategorySpending.push({
      categoryId: null,
      categoryName: 'Uncategorized',
      icon: 'help-circle-outline',
      color: '#64748B',
      amount: uncategorizedSpent,
      isUncategorized: true,
    });
  }

  otherCategorySpending.sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0));

  return {
    categoryBudgets,
    otherCategorySpending,
  };
}

/**
 * Computes complete current-month budget overview, allocation, leakage, and daily pace metrics.
 */
export function buildBudgetDashboardMetrics({
  overallBudgetEntry = null,
  categoryBudgets = [],
  otherCategorySpending = [],
  referenceDate = new Date(),
} = {}) {
  const safeBudgets = Array.isArray(categoryBudgets) ? categoryBudgets : [];
  const safeOthers = Array.isArray(otherCategorySpending) ? otherCategorySpending : [];
  const pace = computeCurrentMonthPace(referenceDate);

  const rawLimit = Number(overallBudgetEntry?.budget?.monthly_limit || 0);
  const hasOverallBudget = Boolean(overallBudgetEntry?.budget && rawLimit > 0);
  const overallLimit = hasOverallBudget ? rawLimit : 0;

  let allocatedLimit = 0;
  let budgetedSpent = 0;
  let overCount = 0;
  let nearCount = 0;
  let onTrackCount = 0;
  let totalOverAmount = 0;

  for (const b of safeBudgets) {
    const limit = Number(b?.budget || 0);
    const spent = Number(b?.spent || 0);
    allocatedLimit += limit;
    budgetedSpent += spent;

    const status = getBudgetStatusKey(b);
    if (status === 'over') {
      overCount += 1;
      totalOverAmount += Math.max(0, spent - limit);
    } else if (status === 'near') {
      nearCount += 1;
    } else {
      onTrackCount += 1;
    }
  }

  const unbudgetedSpent = safeOthers.reduce(
    (sum, item) => sum + Number(item?.amount || 0),
    0
  );

  const rawOverallSpent = Number(overallBudgetEntry?.spent || 0);
  const totalMonthSpend = hasOverallBudget
    ? rawOverallSpent
    : budgetedSpent + unbudgetedSpent;
  const overallSpent = totalMonthSpend;
  const overallRemaining = hasOverallBudget ? overallLimit - overallSpent : 0;
  const overallUtilization = overallLimit > 0 ? (overallSpent / overallLimit) * 100 : 0;

  const unallocatedAmount = hasOverallBudget ? overallLimit - allocatedLimit : 0;
  const allocationPct = overallLimit > 0 ? (allocatedLimit / overallLimit) * 100 : 0;
  const unbudgetedSharePct = totalMonthSpend > 0 ? (unbudgetedSpent / totalMonthSpend) * 100 : 0;

  const actualDailyAvg = pace.daysElapsed > 0 ? totalMonthSpend / pace.daysElapsed : 0;
  const dailyBudgetTarget = overallLimit > 0 && pace.daysInMonth > 0
    ? overallLimit / pace.daysInMonth
    : 0;
  const suggestedDailyAllowance =
    hasOverallBudget && pace.daysRemaining > 0 && overallRemaining > 0
      ? overallRemaining / pace.daysRemaining
      : 0;
  const projectedMonthSpend = actualDailyAvg * pace.daysInMonth;

  return {
    ...pace,
    hasOverallBudget,
    overallLimit,
    overallSpent,
    overallRemaining,
    overallUtilization,
    allocatedLimit,
    unallocatedAmount,
    allocationPct,
    budgetedSpent,
    unbudgetedSpent,
    totalMonthSpend,
    unbudgetedSharePct,
    actualDailyAvg,
    dailyBudgetTarget,
    suggestedDailyAllowance,
    projectedMonthSpend,
    overCount,
    nearCount,
    onTrackCount,
    totalOverAmount,
  };
}

/**
 * Filters and sorts category budget entries for display.
 */
export function filterAndSortCategoryBudgets(
  categoryBudgets = [],
  { searchQuery = '', statusFilter = 'all', sortMode = 'pct_desc' } = {}
) {
  const safeList = Array.isArray(categoryBudgets) ? categoryBudgets : [];
  const q = String(searchQuery || '').trim().toLowerCase();

  const filtered = safeList.filter((b) => {
    if (statusFilter && statusFilter !== 'all' && getBudgetStatusKey(b) !== statusFilter) {
      return false;
    }
    if (q && !String(b?.categoryName || '').toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sortMode === 'spent_desc') {
      return Number(b?.spent || 0) - Number(a?.spent || 0);
    }
    if (sortMode === 'remaining_asc') {
      return Number(a?.remaining || 0) - Number(b?.remaining || 0);
    }
    if (sortMode === 'name_asc') {
      return String(a?.categoryName || '').localeCompare(String(b?.categoryName || ''));
    }
    return Number(b?.percentage || 0) - Number(a?.percentage || 0);
  });
}

/**
 * Computes responsive spacing and typography tokens across mobile & tablet widths.
 */
export function getResponsiveBudgetLayout(width = 375, bottomInset = 0) {
  const safeWidth = Number(width || 375);
  const isCompact = safeWidth < 360;
  const isLarge = safeWidth >= 410;
  const isWide = safeWidth >= 640;
  const hPad = isCompact ? 10 : isLarge ? 16 : 12;
  const cardPad = isCompact ? 12 : isLarge ? 16 : 14;
  const cardRadius = isCompact ? 16 : 18;
  const heroAmountSize = isCompact ? 23 : isLarge ? 28 : 25;
  const tileAmountSize = isCompact ? 13.5 : isLarge ? 15.5 : 14.5;
  const safeBottom = Math.max(Number(bottomInset || 0), 12);

  return {
    isCompact,
    isLarge,
    isWide,
    hPad,
    cardPad,
    cardRadius: isWide ? 20 : cardRadius,
    heroAmountSize,
    tileAmountSize,
    listBottomPad: safeBottom + 24,
  };
}
