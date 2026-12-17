import React, { useState, useMemo, useCallback, useLayoutEffect, useRef, useEffect } from 'react';
import {
  View,
  Text,
  FlatList,
  ScrollView,
  TextInput,
  TouchableOpacity,
  RefreshControl,
  StyleSheet,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { useBalanceVisibility } from '../context/BalanceVisibilityContext';
import {
  useBudgets,
  useCategoryBudgets,
  useOtherCategorySpending,
  useOthersExpanded,
  useAppDispatch,
} from '../redux/hooks';
import {
  setBudgets,
  setCategoryBudgets,
  setOtherCategorySpending,
  setOthersExpanded,
} from '../redux/slices/budgetSlice';
import { setCategoriesMap } from '../redux/slices/categorySlice';
import { getHomeBudgets } from '../services/budgets';
import { getCategoryBudgetsForMonth } from '../services/categoryBudgets';
import { getHomeExpenseTransactions } from '../services/transactions';
import { getCategories } from '../services/categories';
import CurrencyText from '../components/CurrencyText';
import ScreenListLoader from '../components/ScreenListLoader';
import ResponsiveBottomSheet from '../components/ResponsiveBottomSheet';
import { formatCompactAmount } from '../utils/numberUtils';
import {
  getReadableColor,
  getSoftTint,
  getBudgetStatusKey,
  buildCurrentMonthCategoryAndOtherData,
  buildBudgetDashboardMetrics,
  filterAndSortCategoryBudgets,
  getResponsiveBudgetLayout,
} from '../utils/budgetDashboardUtils';

const STATUS_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'over', label: 'Over' },
  { key: 'near', label: 'Near Limit' },
  { key: 'track', label: 'On Track' },
];

const SORT_MODES = [
  { key: 'pct_desc', label: 'Highest %', icon: 'trending-up' },
  { key: 'spent_desc', label: 'Most Spent', icon: 'sort-descending' },
  { key: 'remaining_asc', label: 'Most Over', icon: 'alert-decagram-outline' },
  { key: 'name_asc', label: 'Name A–Z', icon: 'sort-alphabetical-ascending' },
];

function formatRupees(value, maximumFractionDigits = 0) {
  return `₹${Number(value || 0).toLocaleString('en-IN', {
    maximumFractionDigits,
  })}`;
}

export default function CategoryBudgetsDashboard({ navigation }) {
  const { isDarkMode, theme } = useTheme();
  const { balanceVisible, toggleBalance } = useBalanceVisibility();
  const dispatch = useAppDispatch();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const reduxBudgets = useBudgets();
  const reduxCategoryBudgets = useCategoryBudgets();
  const reduxOthers = useOtherCategorySpending();
  const othersExpanded = useOthersExpanded();

  const [budgetsState, setBudgetsState] = useState(reduxBudgets || []);
  const [categoryBudgetsState, setCategoryBudgetsState] = useState(reduxCategoryBudgets || []);
  const [othersState, setOthersState] = useState(reduxOthers || []);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortMode, setSortMode] = useState('pct_desc');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [initialLoading, setInitialLoading] = useState(
    !Array.isArray(reduxCategoryBudgets) || reduxCategoryBudgets.length === 0
  );
  const [actionSheetItem, setActionSheetItem] = useState(null);

  const flatListRef = useRef(null);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();
  const currentMonthLabel = now.toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
  });

  const layout = useMemo(
    () => getResponsiveBudgetLayout(windowWidth, insets?.bottom),
    [windowWidth, insets?.bottom]
  );

  const palette = useMemo(() => {
    const primary = theme?.primary || '#4B7CF3';
    if (isDarkMode) {
      return {
        bg: theme?.bg || '#0B0F17',
        cardBg: theme?.cardBg || '#182234',
        cardBorder: theme?.cardBorder || '#334155',
        surfaceSubtle: '#1E293B',
        inputBg: '#131C2E',
        textPrimary: theme?.textPrimary || '#F3F4F6',
        textSecondary: theme?.textSecondary || '#9CA3AF',
        textMuted: '#64748B',
        divider: '#253248',
        primary,
        primarySoft: 'rgba(75, 124, 243, 0.16)',
        primaryBorder: 'rgba(96, 165, 250, 0.32)',
        primaryText: '#93C5FD',
        positive: '#34D399',
        positiveBg: 'rgba(16, 185, 129, 0.14)',
        positiveBorder: 'rgba(52, 211, 153, 0.28)',
        warning: '#FBBF24',
        warningBg: 'rgba(245, 158, 11, 0.15)',
        warningBorder: 'rgba(251, 191, 36, 0.28)',
        negative: '#F87171',
        negativeBg: 'rgba(239, 68, 68, 0.14)',
        negativeBorder: 'rgba(248, 113, 113, 0.28)',
        editBg: 'rgba(59, 130, 246, 0.15)',
        editBorder: 'rgba(96, 165, 250, 0.28)',
        editIcon: '#60A5FA',
        badgeBg: '#1E293B',
        badgeText: '#CBD5E1',
      };
    }

    return {
      bg: theme?.bg || '#F8F9FF',
      cardBg: theme?.cardBg || '#FFFFFF',
      cardBorder: theme?.cardBorder || '#E2E8F0',
      surfaceSubtle: '#F1F5F9',
      inputBg: '#FFFFFF',
      textPrimary: theme?.textPrimary || '#0B1C30',
      textSecondary: theme?.textSecondary || '#64748B',
      textMuted: '#94A3B8',
      divider: '#F1F5F9',
      primary,
      primarySoft: '#EFF4FF',
      primaryBorder: '#BFDBFE',
      primaryText: '#2563EB',
      positive: '#059669',
      positiveBg: '#ECFDF5',
      positiveBorder: '#A7F3D0',
      warning: '#D97706',
      warningBg: '#FFFBEB',
      warningBorder: '#FDE68A',
      negative: '#DC2626',
      negativeBg: '#FEF2F2',
      negativeBorder: '#FECACA',
      editBg: '#EFF6FF',
      editBorder: '#DBEAFE',
      editIcon: '#2563EB',
      badgeBg: '#E2E8F0',
      badgeText: '#475569',
    };
  }, [isDarkMode, theme]);

  const navigateToBudgets = useCallback(() => {
    navigation.navigate('Drawer', { screen: 'Budgets' });
  }, [navigation]);

  const navigateToCategoryOrTransactions = useCallback(
    (item) => {
      if (item?.isUncategorized || item?.categoryId === null || item?.categoryId === undefined) {
        navigation.navigate('Drawer', { screen: 'Transactions' });
        return;
      }
      navigation.navigate('CategoriesDetails', {
        categoryId: item.categoryId,
        categoryName: item.categoryName,
      });
    },
    [navigation]
  );

  useLayoutEffect(() => {
    navigation.setOptions({
      title: 'Budgets Dashboard',
      headerStyle: {
        backgroundColor: theme?.headerBg || (isDarkMode ? '#0B0F17' : '#FFFFFF'),
      },
      headerTintColor: theme?.headerText || palette.textPrimary,
      headerTitleStyle: {
        fontWeight: '700',
        color: theme?.headerText || palette.textPrimary,
      },
      headerRight: () => (
        <TouchableOpacity
          activeOpacity={0.78}
          onPress={navigateToBudgets}
          accessibilityLabel="Manage budgets"
          style={[
            styles.headerManageBtn,
            {
              backgroundColor: palette.primarySoft,
              borderColor: palette.primaryBorder,
            },
          ]}
        >
          <MaterialCommunityIcons
            name="cog-outline"
            size={16}
            color={palette.primaryText}
          />
          {!layout.isCompact && (
            <Text style={[styles.headerManageText, { color: palette.primaryText }]}>
              Manage
            </Text>
          )}
        </TouchableOpacity>
      ),
    });
  }, [navigation, theme, isDarkMode, palette, layout.isCompact, navigateToBudgets]);

  const loadDashboard = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    const refNow = new Date();
    const month = refNow.getMonth() + 1;
    const year = refNow.getFullYear();
    const monthKey = `${year}-${String(month).padStart(2, '0')}`;

    try {
      const [allCategories, homeBudgets, monthExpenses, rawCatBudgets] = await Promise.all([
        getCategories(false),
        getHomeBudgets(monthKey),
        getHomeExpenseTransactions(refNow),
        getCategoryBudgetsForMonth(month, year),
      ]);

      if (!mountedRef.current || seq !== requestSeqRef.current) return;

      const safeCategories = Array.isArray(allCategories) ? allCategories : [];
      const allCategoriesMap = {};
      const activeCategoriesMap = {};

      safeCategories.forEach((c) => {
        allCategoriesMap[String(c.id)] = c;
        if (c.is_active === undefined || Number(c.is_active) === 1) {
          activeCategoriesMap[c.id] = c;
        }
      });

      const { categoryBudgets, otherCategorySpending } =
        buildCurrentMonthCategoryAndOtherData({
          budgets: rawCatBudgets,
          transactions: monthExpenses,
          categoriesMap: allCategoriesMap,
        });

      const safeBudgets = Array.isArray(homeBudgets) ? homeBudgets : [];
      setBudgetsState(safeBudgets);
      setCategoryBudgetsState(categoryBudgets);
      setOthersState(otherCategorySpending);

      dispatch(setCategoriesMap(activeCategoriesMap));
      dispatch(setBudgets(safeBudgets));
      dispatch(setCategoryBudgets(categoryBudgets));
      dispatch(setOtherCategorySpending(otherCategorySpending));
    } catch (error) {
      console.error('CategoryBudgetsDashboard load error:', error);
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setInitialLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [dispatch]);

  useFocusEffect(
    useCallback(() => {
      loadDashboard();
    }, [loadDashboard])
  );

  const handleRefresh = useCallback(() => {
    setIsRefreshing(true);
    loadDashboard();
  }, [loadDashboard]);

  const overallBudgetEntry = useMemo(() => {
    if (!Array.isArray(budgetsState) || budgetsState.length === 0) return null;
    return (
      budgetsState.find((item) => item?.budget?.category_id == null) ||
      budgetsState[0] ||
      null
    );
  }, [budgetsState]);

  const metrics = useMemo(
    () =>
      buildBudgetDashboardMetrics({
        overallBudgetEntry,
        categoryBudgets: categoryBudgetsState,
        otherCategorySpending: othersState,
        referenceDate: new Date(),
      }),
    [overallBudgetEntry, categoryBudgetsState, othersState]
  );

  const filteredBudgets = useMemo(
    () =>
      filterAndSortCategoryBudgets(categoryBudgetsState, {
        searchQuery,
        statusFilter,
        sortMode,
      }),
    [categoryBudgetsState, searchQuery, statusFilter, sortMode]
  );

  const overallHealth = useMemo(() => {
    if (!metrics.hasOverallBudget) {
      return {
        label: 'No Overall Cap',
        color: palette.primaryText,
        bg: palette.primarySoft,
      };
    }
    if (metrics.overallRemaining < 0 || metrics.overallUtilization > 100) {
      return {
        label: 'Over Budget',
        color: palette.negative,
        bg: palette.negativeBg,
      };
    }
    if (metrics.overallUtilization >= 80) {
      return {
        label: 'Near Limit',
        color: palette.warning,
        bg: palette.warningBg,
      };
    }
    return {
      label: 'On Track',
      color: palette.positive,
      bg: palette.positiveBg,
    };
  }, [metrics, palette]);

  const activeSort = SORT_MODES.find((m) => m.key === sortMode) || SORT_MODES[0];

  const cycleSortMode = useCallback(() => {
    setSortMode((prev) => {
      const idx = SORT_MODES.findIndex((m) => m.key === prev);
      return SORT_MODES[(idx + 1) % SORT_MODES.length].key;
    });
  }, []);

  const toggleStatusFilter = useCallback((target) => {
    setStatusFilter((prev) => (prev === target ? 'all' : target));
  }, []);

  const resetFilters = useCallback(() => {
    setSearchQuery('');
    setStatusFilter('all');
    setSortMode('pct_desc');
  }, []);

  const hasOverAllocatedCategories =
    metrics.hasOverallBudget && metrics.unallocatedAmount < 0;

  const isProjectedOver =
    metrics.hasOverallBudget && metrics.projectedMonthSpend > metrics.overallLimit;

  const renderHeroKpiTile = ({
    keyProp,
    filterKey,
    countText,
    label,
    amountText,
    icon,
    tintColor,
    bgColor,
  }) => {
    const isActive = filterKey ? statusFilter === filterKey : false;
    return (
      <TouchableOpacity
        key={keyProp}
        activeOpacity={filterKey ? 0.8 : 1}
        disabled={!filterKey}
        onPress={filterKey ? () => toggleStatusFilter(filterKey) : undefined}
        style={[
          styles.heroStatTile,
          {
            padding: layout.isCompact ? 10 : 12,
            backgroundColor: isActive ? bgColor : palette.surfaceSubtle,
            borderColor: isActive ? tintColor : palette.cardBorder,
            borderWidth: isActive ? 1.5 : 1,
          },
        ]}
      >
        <View style={styles.heroStatTop}>
          <View style={[styles.heroStatIcon, { backgroundColor: bgColor }]}>
            <MaterialCommunityIcons name={icon} size={15} color={tintColor} />
          </View>
          {countText ? (
            <View
              style={[
                styles.heroStatCountPill,
                { backgroundColor: isActive ? tintColor : palette.badgeBg },
              ]}
            >
              <Text
                style={[
                  styles.heroStatCountText,
                  {
                    color: isActive
                      ? isDarkMode && tintColor === palette.textPrimary
                        ? '#0B0F17'
                        : '#FFFFFF'
                      : palette.badgeText,
                  },
                ]}
              >
                {countText}
              </Text>
            </View>
          ) : null}
        </View>

        <Text
          numberOfLines={1}
          style={[styles.heroStatLabel, { color: palette.textSecondary }]}
        >
          {label}
        </Text>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          style={[
            styles.heroStatAmount,
            { color: tintColor, fontSize: layout.tileAmountSize },
          ]}
        >
          {amountText}
        </Text>
      </TouchableOpacity>
    );
  };

  const listHeader = (
    <View style={styles.headerBlock}>
      {/* Current-Month Budget Command Hero Card */}
      <View
        style={[
          styles.heroCard,
          {
            backgroundColor: palette.cardBg,
            borderColor: palette.cardBorder,
            borderRadius: layout.cardRadius,
            padding: layout.cardPad,
          },
          !isDarkMode && styles.cardShadowLight,
        ]}
      >
        {/* Top Row: Eyebrow + Month + Health Pill + Eye Toggle */}
        <View style={styles.heroTopRow}>
          <View style={styles.heroTitleGroup}>
            <View
              style={[
                styles.heroBadgeIcon,
                { backgroundColor: palette.positiveBg },
              ]}
            >
              <MaterialCommunityIcons
                name="chart-donut"
                size={18}
                color={palette.positive}
              />
            </View>
            <View style={styles.heroTitleTextCol}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                style={[
                  styles.heroEyebrow,
                  {
                    color: palette.textSecondary,
                    fontSize: layout.isCompact ? 9.5 : 10.5,
                  },
                ]}
              >
                CURRENT MONTH BUDGET
              </Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                style={[styles.heroSubMeta, { color: palette.textMuted }]}
              >
                {currentMonthLabel} · {metrics.daysRemaining}{' '}
                {metrics.daysRemaining === 1 ? 'day' : 'days'} left
              </Text>
            </View>
          </View>

          <View style={[styles.heroRightControls, layout.isCompact && { gap: 5 }]}>
            <View
              style={[
                styles.healthPill,
                {
                  backgroundColor: overallHealth.bg,
                  paddingHorizontal: layout.isCompact ? 7 : 9,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.healthPillText,
                  {
                    color: overallHealth.color,
                    fontSize: layout.isCompact ? 10 : 10.5,
                  },
                ]}
              >
                {overallHealth.label}
              </Text>
            </View>
            <TouchableOpacity
              onPress={toggleBalance}
              activeOpacity={0.75}
              accessibilityLabel={balanceVisible ? 'Hide amounts' : 'Show amounts'}
              style={[
                styles.eyeToggleBtn,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              <MaterialCommunityIcons
                name={balanceVisible ? 'eye-outline' : 'eye-off-outline'}
                size={18}
                color={palette.textSecondary}
              />
            </TouchableOpacity>
          </View>
        </View>

        {/* Headline Limit / Unconfigured Prompt */}
        {metrics.hasOverallBudget ? (
          <>
            <View style={styles.heroCapRow}>
              <CurrencyText
                amount={metrics.overallLimit}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.74}
                style={[
                  styles.heroTotalAmount,
                  {
                    color: palette.textPrimary,
                    fontSize: layout.heroAmountSize,
                  },
                ]}
              />
              <Text style={[styles.heroCapCaption, { color: palette.textMuted }]}>
                monthly limit
              </Text>
            </View>

            <View style={styles.heroUtilBlock}>
              <View style={styles.heroUtilHeader}>
                <Text style={[styles.heroUtilLabel, { color: palette.textSecondary }]}>
                  Overall Utilization ({metrics.daysElapsed}/{metrics.daysInMonth} days)
                </Text>
                <Text style={[styles.heroUtilPct, { color: overallHealth.color }]}>
                  {Math.round(metrics.overallUtilization)}% used
                </Text>
              </View>
              <View
                style={[
                  styles.heroUtilTrack,
                  { backgroundColor: palette.surfaceSubtle },
                ]}
              >
                <View
                  style={[
                    styles.heroUtilFill,
                    {
                      width: `${Math.min(100, Math.max(0, metrics.overallUtilization))}%`,
                      backgroundColor: overallHealth.color,
                    },
                  ]}
                />
              </View>
            </View>
          </>
        ) : (
          <View
            style={[
              styles.noCapBanner,
              {
                backgroundColor: palette.primarySoft,
                borderColor: palette.primaryBorder,
              },
            ]}
          >
            <View style={styles.noCapTextCol}>
              <Text style={[styles.noCapTitle, { color: palette.textPrimary }]}>
                Total Spend:{' '}
                <CurrencyText
                  amount={metrics.totalMonthSpend}
                  minimumFractionDigits={0}
                  maximumFractionDigits={0}
                />
              </Text>
              <Text style={[styles.noCapSub, { color: palette.textSecondary }]}>
                Set an overall monthly limit to track safe daily allowance.
              </Text>
            </View>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={navigateToBudgets}
              style={[styles.noCapBtn, { backgroundColor: palette.primary }]}
            >
              <Text style={styles.noCapBtnText}>Set Cap</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Two Spacious KPI Tiles (Spent vs Remaining / Category Cap) */}
        <View style={[styles.heroStatsRow, { gap: layout.isCompact ? 8 : 10 }]}>
          {renderHeroKpiTile({
            keyProp: 'spent',
            filterKey: metrics.overCount > 0 ? 'over' : null,
            countText:
              metrics.overCount > 0 ? `${metrics.overCount} over` : undefined,
            label: 'Total Spent',
            amountText: balanceVisible
              ? formatCompactAmount(metrics.overallSpent)
              : '••••',
            icon: 'cash-minus',
            tintColor:
              metrics.overallRemaining < 0 || metrics.overCount > 0
                ? palette.negative
                : palette.textPrimary,
            bgColor:
              metrics.overallRemaining < 0 || metrics.overCount > 0
                ? palette.negativeBg
                : palette.primarySoft,
          })}
          {metrics.hasOverallBudget
            ? renderHeroKpiTile({
              keyProp: 'remaining',
              filterKey: metrics.onTrackCount > 0 ? 'track' : null,
              countText: `${metrics.onTrackCount} ok`,
              label: metrics.overallRemaining < 0 ? 'Exceeded By' : 'Remaining',
              amountText: balanceVisible
                ? formatCompactAmount(Math.abs(metrics.overallRemaining))
                : '••••',
              icon:
                metrics.overallRemaining < 0
                  ? 'alert-circle-outline'
                  : 'shield-check-outline',
              tintColor:
                metrics.overallRemaining < 0
                  ? palette.negative
                  : palette.positive,
              bgColor:
                metrics.overallRemaining < 0
                  ? palette.negativeBg
                  : palette.positiveBg,
            })
            : renderHeroKpiTile({
              keyProp: 'allocated',
              filterKey: null,
              countText: `${categoryBudgetsState.length} cats`,
              label: 'Category Caps',
              amountText: balanceVisible
                ? formatCompactAmount(metrics.allocatedLimit)
                : '••••',
              icon: 'shape-outline',
              tintColor: palette.primaryText,
              bgColor: palette.primarySoft,
            })}
        </View>

        {/* Daily Spending Pace Strip */}
        <View
          style={[
            styles.paceStrip,
            {
              backgroundColor: palette.surfaceSubtle,
              borderColor: palette.cardBorder,
            },
          ]}
        >
          <View style={styles.paceCol}>
            <Text style={[styles.paceLabel, { color: palette.textMuted }]}>
              DAILY AVG
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.76}
              style={[styles.paceValue, { color: palette.textPrimary }]}
            >
              {balanceVisible
                ? `${formatCompactAmount(Math.round(metrics.actualDailyAvg))}/d`
                : '••••'}
            </Text>
          </View>

          <View style={[styles.paceDivider, { backgroundColor: palette.cardBorder }]} />

          <View style={styles.paceCol}>
            <Text style={[styles.paceLabel, { color: palette.textMuted }]}>
              {metrics.hasOverallBudget ? 'SAFE / DAY' : 'TARGET'}
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.76}
              style={[
                styles.paceValue,
                {
                  color: !metrics.hasOverallBudget
                    ? palette.textSecondary
                    : metrics.overallRemaining < 0
                      ? palette.negative
                      : metrics.overallRemaining === 0
                        ? palette.warning
                        : palette.positive,
                },
              ]}
            >
              {!balanceVisible
                ? '••••'
                : !metrics.hasOverallBudget
                  ? 'Not set'
                  : metrics.overallRemaining < 0
                    ? 'Over cap'
                    : metrics.overallRemaining === 0
                      ? 'Limit hit'
                      : metrics.daysRemaining === 0
                        ? formatCompactAmount(Math.round(metrics.overallRemaining))
                        : `${formatCompactAmount(Math.round(metrics.suggestedDailyAllowance))}/d`}
            </Text>
          </View>

          <View style={[styles.paceDivider, { backgroundColor: palette.cardBorder }]} />

          <View style={styles.paceCol}>
            <Text style={[styles.paceLabel, { color: palette.textMuted }]}>
              PROJECTED
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.76}
              style={[
                styles.paceValue,
                {
                  color: isProjectedOver ? palette.warning : palette.textPrimary,
                },
              ]}
            >
              {balanceVisible
                ? formatCompactAmount(Math.round(metrics.projectedMonthSpend))
                : '••••'}
            </Text>
          </View>
        </View>

        {/* Allocation & Unbudgeted Leakage Insights */}
        {(categoryBudgetsState.length > 0 || othersState.length > 0) && (
          <View style={styles.insightRowsWrap}>
            {metrics.hasOverallBudget && categoryBudgetsState.length > 0 && (
              <View
                style={[
                  styles.insightRow,
                  {
                    backgroundColor: hasOverAllocatedCategories
                      ? palette.warningBg
                      : palette.surfaceSubtle,
                    borderColor: hasOverAllocatedCategories
                      ? palette.warningBorder
                      : palette.cardBorder,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name={
                    hasOverAllocatedCategories
                      ? 'alert-outline'
                      : 'chart-pie'
                  }
                  size={16}
                  color={
                    hasOverAllocatedCategories
                      ? palette.warning
                      : palette.primaryText
                  }
                />
                <Text
                  numberOfLines={2}
                  style={[styles.insightText, { color: palette.textSecondary }]}
                >
                  Allocated{' '}
                  <Text style={[styles.insightBold, { color: palette.textPrimary }]}>
                    {balanceVisible ? formatRupees(metrics.allocatedLimit) : '••••'}
                  </Text>{' '}
                  ({Math.round(metrics.allocationPct)}%) ·{' '}
                  {hasOverAllocatedCategories ? (
                    <Text style={[styles.insightBold, { color: palette.warning }]}>
                      {balanceVisible
                        ? `${formatRupees(Math.abs(metrics.unallocatedAmount))} above monthly cap`
                        : 'Over monthly cap'}
                    </Text>
                  ) : (
                    <Text style={{ color: palette.positive, fontWeight: '700' }}>
                      {balanceVisible
                        ? `${formatRupees(metrics.unallocatedAmount)} unallocated`
                        : '•••• unallocated'}
                    </Text>
                  )}
                </Text>
              </View>
            )}

            {metrics.unbudgetedSpent > 0 && (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  dispatch(setOthersExpanded(true));
                  flatListRef.current?.scrollToEnd?.({ animated: true });
                }}
                style={[
                  styles.insightRow,
                  {
                    backgroundColor: palette.surfaceSubtle,
                    borderColor: palette.cardBorder,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name="dots-horizontal-circle-outline"
                  size={16}
                  color={palette.textSecondary}
                />
                <Text
                  numberOfLines={2}
                  style={[styles.insightText, { color: palette.textSecondary }]}
                >
                  Unbudgeted ("Others"):{' '}
                  <Text style={[styles.insightBold, { color: palette.textPrimary }]}>
                    {balanceVisible ? formatRupees(metrics.unbudgetedSpent) : '••••'}
                  </Text>{' '}
                  ({Math.round(metrics.unbudgetedSharePct)}% of month spend)
                </Text>
                <MaterialCommunityIcons
                  name="chevron-down"
                  size={16}
                  color={palette.textMuted}
                />
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>

      {/* Search, Status Filters & Sort Controls (when category budgets exist) */}
      {categoryBudgetsState.length > 0 && (
        <>
          <View
            style={[
              styles.searchBarBox,
              {
                height: layout.isCompact ? 45 : 48,
                backgroundColor: palette.inputBg,
                borderColor: palette.cardBorder,
              },
              !isDarkMode && styles.cardShadowLight,
            ]}
          >
            <MaterialCommunityIcons
              name="magnify"
              size={20}
              color={palette.textSecondary}
            />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search budgeted categories..."
              placeholderTextColor={palette.textMuted}
              style={[styles.searchInput, { color: palette.textPrimary }]}
              autoCorrect={false}
              returnKeyType="search"
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity
                onPress={() => setSearchQuery('')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <MaterialCommunityIcons
                  name="close-circle"
                  size={18}
                  color={palette.textMuted}
                />
              </TouchableOpacity>
            )}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterPillsScroll}
            keyboardShouldPersistTaps="handled"
          >
            {STATUS_FILTERS.map((opt) => {
              const count =
                opt.key === 'all'
                  ? categoryBudgetsState.length
                  : opt.key === 'over'
                    ? metrics.overCount
                    : opt.key === 'near'
                      ? metrics.nearCount
                      : metrics.onTrackCount;
              const active = statusFilter === opt.key;
              const activeBg =
                opt.key === 'over'
                  ? palette.negative
                  : opt.key === 'near'
                    ? palette.warning
                    : opt.key === 'track'
                      ? palette.positive
                      : palette.primary;

              return (
                <TouchableOpacity
                  key={opt.key}
                  activeOpacity={0.8}
                  onPress={() => setStatusFilter(opt.key)}
                  style={[
                    styles.filterPill,
                    {
                      backgroundColor: active ? activeBg : palette.cardBg,
                      borderColor: active ? activeBg : palette.cardBorder,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.filterPillText,
                      { color: active ? '#FFFFFF' : palette.textSecondary },
                    ]}
                  >
                    {opt.label} ({count})
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <View style={styles.sectionHeaderRow}>
            <View style={styles.sectionTitleGroup}>
              <Text
                numberOfLines={1}
                style={[styles.listTitle, { color: palette.textPrimary }]}
              >
                {statusFilter === 'over'
                  ? 'Over Budget Categories'
                  : statusFilter === 'near'
                    ? 'Near Limit Categories'
                    : statusFilter === 'track'
                      ? 'On Track Categories'
                      : 'Category Budgets'}
              </Text>
              <View
                style={[styles.listCountBadge, { backgroundColor: palette.badgeBg }]}
              >
                <Text style={[styles.listCountText, { color: palette.badgeText }]}>
                  {filteredBudgets.length}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={cycleSortMode}
              style={[
                styles.sortPill,
                {
                  backgroundColor:
                    sortMode !== 'pct_desc' ? palette.primarySoft : palette.cardBg,
                  borderColor:
                    sortMode !== 'pct_desc'
                      ? palette.primaryBorder
                      : palette.cardBorder,
                },
              ]}
            >
              <MaterialCommunityIcons
                name={activeSort.icon}
                size={15}
                color={
                  sortMode !== 'pct_desc'
                    ? palette.primaryText
                    : palette.textSecondary
                }
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.sortPillText,
                  {
                    color:
                      sortMode !== 'pct_desc'
                        ? palette.primaryText
                        : palette.textSecondary,
                  },
                ]}
              >
                {activeSort.label}
              </Text>
            </TouchableOpacity>
          </View>

          {metrics.totalOverAmount > 0 && statusFilter === 'all' && (
            <View
              style={[
                styles.overTotalBanner,
                {
                  backgroundColor: palette.negativeBg,
                  borderColor: palette.negativeBorder,
                },
              ]}
            >
              <MaterialCommunityIcons
                name="alert-circle-outline"
                size={16}
                color={palette.negative}
              />
              <Text
                numberOfLines={2}
                style={[styles.overTotalText, { color: palette.negative }]}
              >
                {metrics.overCount}{' '}
                {metrics.overCount === 1 ? 'category is' : 'categories are'} over
                limit by{' '}
                {balanceVisible ? formatRupees(metrics.totalOverAmount) : '••••'}
              </Text>
            </View>
          )}
        </>
      )}
    </View>
  );

  const renderBudgetCard = useCallback(
    ({ item: budget }) => {
      const percentage = Math.round(Number(budget.percentage || 0));
      const statusKey = getBudgetStatusKey(budget);
      const isOver = statusKey === 'over';
      const isNear = statusKey === 'near';

      const statusColor = isOver
        ? palette.negative
        : isNear
          ? palette.warning
          : palette.positive;
      const statusSoftBg = isOver
        ? palette.negativeBg
        : isNear
          ? palette.warningBg
          : palette.positiveBg;

      const rawColor = budget.color || palette.primary;
      const readableCatColor = getReadableColor(rawColor, isDarkMode, palette.primary);
      const iconBg = getSoftTint(rawColor, isDarkMode, palette.primarySoft);

      const spent = Number(budget.spent || 0);
      const limit = Number(budget.budget || 0);
      const remaining = Number(budget.remaining || 0);
      const fillWidth = Math.min(100, Math.max(0, Number(budget.percentage || 0)));

      return (
        <TouchableOpacity
          activeOpacity={0.84}
          onPress={() => navigateToCategoryOrTransactions(budget)}
          onLongPress={() => setActionSheetItem(budget)}
          delayLongPress={260}
          style={[
            styles.budgetCard,
            {
              backgroundColor: palette.cardBg,
              borderColor: palette.cardBorder,
              borderLeftColor: readableCatColor,
              borderRadius: layout.cardRadius,
              paddingHorizontal: layout.isCompact ? 12 : 14,
              paddingTop: layout.isCompact ? 11 : 13,
              paddingBottom: 10,
            },
            !isDarkMode && styles.cardShadowLight,
          ]}
        >
          <View style={styles.budgetTopRow}>
            <View
              style={[
                styles.budgetIconBox,
                {
                  width: layout.isCompact ? 42 : 44,
                  height: layout.isCompact ? 42 : 44,
                  borderRadius: layout.isCompact ? 13 : 14,
                  backgroundColor: iconBg,
                },
              ]}
            >
              <MaterialCommunityIcons
                name={budget.icon || 'tag-outline'}
                size={layout.isCompact ? 20 : 22}
                color={readableCatColor}
              />
            </View>

            <View style={styles.budgetInfoCol}>
              <Text
                numberOfLines={2}
                ellipsizeMode="tail"
                style={[styles.budgetName, { color: palette.textPrimary }]}
              >
                {budget.categoryName}
              </Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[styles.budgetMeta, { color: palette.textSecondary }]}
              >
                {balanceVisible
                  ? `${formatRupees(spent)} of ${formatRupees(limit)}`
                  : '•••••• of ••••••'}
              </Text>
            </View>

            <View style={styles.budgetPctCol}>
              <Text
                numberOfLines={1}
                style={[styles.budgetPctValue, { color: statusColor }]}
              >
                {percentage}%
              </Text>
              <View style={[styles.statusBadge, { backgroundColor: statusSoftBg }]}>
                <Text style={[styles.statusBadgeText, { color: statusColor }]}>
                  {isOver ? 'OVER' : isNear ? 'NEAR LIMIT' : 'ON TRACK'}
                </Text>
              </View>
            </View>
          </View>

          <View
            style={[
              styles.progressTrack,
              { backgroundColor: palette.surfaceSubtle },
            ]}
          >
            <View
              style={[
                styles.progressFill,
                {
                  width: `${fillWidth}%`,
                  backgroundColor: statusColor,
                },
              ]}
            />
          </View>

          <View style={[styles.budgetFooter, { borderTopColor: palette.divider }]}>
            <View style={styles.footerRemainingRow}>
              <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
              <Text
                numberOfLines={1}
                style={[
                  styles.footerRemainingText,
                  { color: isOver ? palette.negative : palette.textSecondary },
                ]}
              >
                {!balanceVisible
                  ? isOver
                    ? '•••• over limit'
                    : '•••• left'
                  : remaining >= 0
                    ? `${formatRupees(remaining)} left`
                    : `${formatRupees(Math.abs(remaining))} over limit`}
              </Text>
            </View>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={(e) => {
                e?.stopPropagation?.();
                setActionSheetItem(budget);
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel={`More actions for ${budget.categoryName}`}
              style={[
                styles.moreActionsPill,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              <MaterialCommunityIcons
                name="dots-horizontal"
                size={18}
                color={palette.textSecondary}
              />
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      );
    },
    [palette, isDarkMode, layout, balanceVisible, navigateToCategoryOrTransactions]
  );

  const listFooter = useMemo(() => {
    if (!othersState || othersState.length === 0) return null;

    const othersTotal = metrics.unbudgetedSpent;
    const totalSpend = metrics.totalMonthSpend;
    const othersPct =
      totalSpend > 0 ? Math.round((othersTotal / totalSpend) * 100) : 0;

    return (
      <View style={styles.othersSectionWrap}>
        <View style={styles.othersSectionHeader}>
          <Text style={[styles.listTitle, { color: palette.textPrimary }]}>
            Unbudgeted Categories
          </Text>
          <View
            style={[styles.listCountBadge, { backgroundColor: palette.badgeBg }]}
          >
            <Text style={[styles.listCountText, { color: palette.badgeText }]}>
              {othersState.length}
            </Text>
          </View>
        </View>

        <TouchableOpacity
          activeOpacity={0.84}
          onPress={() => dispatch(setOthersExpanded(!othersExpanded))}
          style={[
            styles.budgetCard,
            {
              backgroundColor: palette.cardBg,
              borderColor: palette.cardBorder,
              borderLeftColor: palette.textSecondary,
              borderRadius: layout.cardRadius,
              paddingHorizontal: layout.isCompact ? 12 : 14,
              paddingTop: layout.isCompact ? 11 : 13,
              paddingBottom: 11,
              marginBottom: othersExpanded ? 8 : 0,
            },
            !isDarkMode && styles.cardShadowLight,
          ]}
        >
          <View style={styles.budgetTopRow}>
            <View
              style={[
                styles.budgetIconBox,
                {
                  width: layout.isCompact ? 42 : 44,
                  height: layout.isCompact ? 42 : 44,
                  borderRadius: layout.isCompact ? 13 : 14,
                  backgroundColor: palette.surfaceSubtle,
                },
              ]}
            >
              <MaterialCommunityIcons
                name={othersExpanded ? 'chevron-up' : 'dots-horizontal'}
                size={22}
                color={palette.textSecondary}
              />
            </View>

            <View style={styles.budgetInfoCol}>
              <Text
                numberOfLines={2}
                style={[styles.budgetName, { color: palette.textPrimary }]}
              >
                Others (No Budget Limit)
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.budgetMeta, { color: palette.textSecondary }]}
              >
                {balanceVisible
                  ? `${formatRupees(othersTotal)} spent across ${othersState.length} ${othersState.length === 1 ? 'category' : 'categories'
                  }`
                  : '•••••• spent'}
              </Text>
            </View>

            <View style={styles.budgetPctCol}>
              <Text
                numberOfLines={1}
                style={[styles.budgetPctValue, { color: palette.textSecondary }]}
              >
                {othersPct}%
              </Text>
              <Text style={[styles.othersPctCaption, { color: palette.textMuted }]}>
                of total spend
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.progressTrack,
              { backgroundColor: palette.surfaceSubtle },
            ]}
          >
            <View
              style={[
                styles.progressFill,
                {
                  width: `${Math.min(100, Math.max(0, othersPct))}%`,
                  backgroundColor: palette.textSecondary,
                },
              ]}
            />
          </View>
        </TouchableOpacity>

        {othersExpanded && (
          <View
            style={[
              styles.othersNestedList,
              { borderLeftColor: palette.cardBorder },
            ]}
          >
            {othersState.map((item, idx) => {
              const amt = Number(item.amount || 0);
              const shareOfOthers =
                othersTotal > 0 ? Math.round((amt / othersTotal) * 100) : 0;
              const rawColor = item.color || palette.primary;
              const readableColor = getReadableColor(
                rawColor,
                isDarkMode,
                palette.primary
              );
              const softBg = getSoftTint(rawColor, isDarkMode, palette.primarySoft);

              return (
                <TouchableOpacity
                  key={item.categoryId ?? `uncat-${idx}`}
                  activeOpacity={0.84}
                  onPress={() => navigateToCategoryOrTransactions(item)}
                  style={[
                    styles.nestedOtherCard,
                    {
                      backgroundColor: palette.cardBg,
                      borderColor: palette.cardBorder,
                      marginBottom: idx === othersState.length - 1 ? 0 : 8,
                    },
                    !isDarkMode && styles.cardShadowLight,
                  ]}
                >
                  <View
                    style={[
                      styles.nestedIconBox,
                      { backgroundColor: softBg },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={item.icon || 'tag-outline'}
                      size={18}
                      color={readableColor}
                    />
                  </View>

                  <View style={styles.nestedInfoCol}>
                    <Text
                      numberOfLines={2}
                      style={[styles.nestedName, { color: palette.textPrimary }]}
                    >
                      {item.categoryName}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[styles.nestedMeta, { color: palette.textSecondary }]}
                    >
                      {balanceVisible ? `${formatRupees(amt)} spent` : '•••••• spent'}
                    </Text>
                  </View>

                  <View style={styles.nestedRightCol}>
                    <Text style={[styles.nestedPct, { color: readableColor }]}>
                      {shareOfOthers}%
                    </Text>
                    <Text style={[styles.nestedPctSub, { color: palette.textMuted }]}>
                      of Others
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>
    );
  }, [
    othersState,
    othersExpanded,
    metrics.unbudgetedSpent,
    metrics.totalMonthSpend,
    palette,
    layout.cardRadius,
    layout.isCompact,
    isDarkMode,
    balanceVisible,
    dispatch,
    navigateToCategoryOrTransactions,
  ]);

  const sheetCategoryColor = actionSheetItem?.color || palette.primary;
  const readableSheetColor = getReadableColor(
    sheetCategoryColor,
    isDarkMode,
    palette.primary
  );

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <FlatList
        ref={flatListRef}
        data={filteredBudgets}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderBudgetCard}
        ListHeaderComponent={listHeader}
        ListFooterComponent={listFooter}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            tintColor={palette.primary}
            colors={[palette.primary]}
          />
        }
        contentContainerStyle={[
          {
            paddingHorizontal: layout.hPad,
            paddingTop: 10,
            paddingBottom: layout.listBottomPad,
            flexGrow: 1,
          },
          layout.isWide && styles.wideContainer,
        ]}
        ListEmptyComponent={
          initialLoading && categoryBudgetsState.length === 0 ? (
            <ScreenListLoader message="Loading budget dashboard..." />
          ) : (
            <View
              style={[
                styles.emptyStateCard,
                {
                  backgroundColor: palette.cardBg,
                  borderColor: palette.cardBorder,
                  borderRadius: layout.cardRadius,
                },
                !isDarkMode && styles.cardShadowLight,
              ]}
            >
              <View
                style={[
                  styles.emptyIconCircle,
                  { backgroundColor: palette.primarySoft },
                ]}
              >
                <MaterialCommunityIcons
                  name={
                    categoryBudgetsState.length > 0
                      ? 'magnify-close'
                      : 'bullseye-arrow'
                  }
                  size={32}
                  color={palette.primary}
                />
              </View>

              <Text style={[styles.emptyTitle, { color: palette.textPrimary }]}>
                {categoryBudgetsState.length > 0
                  ? 'No matching category budgets'
                  : 'No category budgets set'}
              </Text>

              <Text
                style={[styles.emptySubtitle, { color: palette.textSecondary }]}
              >
                {categoryBudgetsState.length > 0
                  ? 'Try clearing your search or status filter.'
                  : `Set category spending limits for ${currentMonthLabel} to track progress here.`}
              </Text>

              <TouchableOpacity
                activeOpacity={0.85}
                onPress={
                  categoryBudgetsState.length > 0
                    ? resetFilters
                    : navigateToBudgets
                }
                style={[
                  styles.emptyActionBtn,
                  {
                    backgroundColor: palette.primarySoft,
                    borderColor: palette.primaryBorder,
                  },
                ]}
              >
                <Text
                  style={[styles.emptyActionText, { color: palette.primaryText }]}
                >
                  {categoryBudgetsState.length > 0
                    ? 'Reset Filters'
                    : 'Set Category Budgets'}
                </Text>
              </TouchableOpacity>
            </View>
          )
        }
      />

      {/* Category Budget Action Sheet */}
      <ResponsiveBottomSheet
        visible={Boolean(actionSheetItem)}
        animationType="slide"
        maxHeightRatio={0.75}
        backdropColor={
          isDarkMode ? 'rgba(0, 0, 0, 0.72)' : 'rgba(15, 23, 42, 0.55)'
        }
        onRequestClose={() => setActionSheetItem(null)}
        sheetStyle={[
          styles.actionSheetContainer,
          {
            backgroundColor: palette.cardBg,
            borderColor: palette.cardBorder,
            paddingBottom:
              Math.max(insets?.bottom || 0, Platform.OS === 'ios' ? 24 : 16) + 8,
          },
        ]}
      >
        {({ maxHeight }) =>
          actionSheetItem ? (
            <View>
              <View
                style={[
                  styles.sheetHandle,
                  { backgroundColor: palette.cardBorder },
                ]}
              />
              <ScrollView
                showsVerticalScrollIndicator={false}
                bounces={false}
                style={{ maxHeight: Math.max(180, maxHeight - 40) }}
              >
                <View style={styles.sheetHeaderRow}>
                <View style={styles.sheetHeaderLeft}>
                  <View
                    style={[
                      styles.sheetIconBox,
                      {
                        backgroundColor: getSoftTint(
                          sheetCategoryColor,
                          isDarkMode,
                          palette.primarySoft
                        ),
                      },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={actionSheetItem.icon || 'tag-outline'}
                      size={20}
                      color={readableSheetColor}
                    />
                  </View>
                  <View style={styles.sheetHeaderTextWrap}>
                    <Text
                      numberOfLines={2}
                      style={[styles.sheetTitle, { color: palette.textPrimary }]}
                    >
                      {actionSheetItem.categoryName}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.sheetSubtitle,
                        { color: palette.textSecondary },
                      ]}
                    >
                      {balanceVisible
                        ? `${formatRupees(actionSheetItem.spent)} of ${formatRupees(
                          actionSheetItem.budget
                        )} (${Math.round(Number(actionSheetItem.percentage || 0))}%)`
                        : '•••••• of ••••••'}
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  onPress={() => setActionSheetItem(null)}
                  style={[
                    styles.sheetCloseBtn,
                    { backgroundColor: palette.surfaceSubtle },
                  ]}
                >
                  <MaterialCommunityIcons
                    name="close"
                    size={18}
                    color={palette.textSecondary}
                  />
                </TouchableOpacity>
              </View>

              <View style={styles.actionTilesRow}>
                <TouchableOpacity
                  activeOpacity={0.82}
                  onPress={() => {
                    const target = actionSheetItem;
                    setActionSheetItem(null);
                    navigateToCategoryOrTransactions(target);
                  }}
                  style={[
                    styles.actionTile,
                    {
                      backgroundColor: palette.positiveBg,
                      borderColor: palette.positiveBorder,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.actionTileIconCircle,
                      { backgroundColor: palette.cardBg },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name="format-list-bulleted"
                      size={20}
                      color={palette.positive}
                    />
                  </View>
                  <Text
                    style={[
                      styles.actionTileTitle,
                      { color: palette.textPrimary },
                    ]}
                  >
                    Transactions
                  </Text>
                  <Text
                    style={[
                      styles.actionTileSub,
                      { color: palette.textSecondary },
                    ]}
                  >
                    View spending details
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.82}
                  onPress={() => {
                    const target = actionSheetItem;
                    setActionSheetItem(null);
                    navigation.navigate('BudgetCreate', {
                      editData: target,
                      selectedMonth: currentMonth,
                      selectedYear: currentYear,
                    });
                  }}
                  style={[
                    styles.actionTile,
                    {
                      backgroundColor: palette.editBg,
                      borderColor: palette.editBorder,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.actionTileIconCircle,
                      { backgroundColor: palette.cardBg },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name="pencil-outline"
                      size={20}
                      color={palette.editIcon}
                    />
                  </View>
                  <Text
                    style={[
                      styles.actionTileTitle,
                      { color: palette.textPrimary },
                    ]}
                  >
                    Edit Limit
                  </Text>
                  <Text
                    style={[
                      styles.actionTileSub,
                      { color: palette.textSecondary },
                    ]}
                  >
                    Adjust category cap
                  </Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                activeOpacity={0.82}
                onPress={() => {
                  setActionSheetItem(null);
                  navigateToBudgets();
                }}
                style={[
                  styles.sheetLinkRow,
                  {
                    backgroundColor: palette.surfaceSubtle,
                    borderColor: palette.cardBorder,
                  },
                ]}
              >
                <View
                  style={[
                    styles.sheetLinkIcon,
                    { backgroundColor: palette.primarySoft },
                  ]}
                >
                  <MaterialCommunityIcons
                    name="cog-outline"
                    size={18}
                    color={palette.primaryText}
                  />
                </View>
                <View style={styles.sheetLinkTextWrap}>
                  <Text style={[styles.sheetLinkTitle, { color: palette.textPrimary }]}>
                    Manage All Budgets
                  </Text>
                  <Text style={[styles.sheetLinkSub, { color: palette.textSecondary }]}>
                    Set monthly limit, copy or delete budgets
                  </Text>
                </View>
                <MaterialCommunityIcons
                  name="chevron-right"
                  size={20}
                  color={palette.textMuted}
                />
              </TouchableOpacity>
              </ScrollView>
            </View>
          ) : null
        }
      </ResponsiveBottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  wideContainer: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  headerManageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 11,
    borderWidth: 1,
    marginRight: 10,
    gap: 5,
  },
  headerManageText: {
    fontSize: 12,
    fontWeight: '800',
  },
  headerBlock: {
    paddingBottom: 6,
  },
  cardShadowLight: {
    ...Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.06,
        shadowRadius: 10,
      },
      android: {
        elevation: 2,
      },
      default: {},
    }),
  },
  heroCard: {
    borderWidth: 1,
    marginBottom: 12,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
  },
  heroBadgeIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    flexShrink: 0,
  },
  heroTitleTextCol: {
    flex: 1,
    minWidth: 0,
  },
  heroEyebrow: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.65,
  },
  heroSubMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 2,
  },
  heroRightControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  healthPill: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 9,
  },
  healthPillText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  eyeToggleBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCapRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  heroTotalAmount: {
    fontWeight: '900',
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  heroCapCaption: {
    fontSize: 12,
    fontWeight: '600',
  },
  heroUtilBlock: {
    marginTop: 10,
  },
  heroUtilHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    gap: 8,
  },
  heroUtilLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    flex: 1,
  },
  heroUtilPct: {
    fontSize: 12,
    fontWeight: '800',
  },
  heroUtilTrack: {
    width: '100%',
    height: 8,
    borderRadius: 99,
    overflow: 'hidden',
  },
  heroUtilFill: {
    height: '100%',
    borderRadius: 99,
  },
  noCapBanner: {
    marginTop: 12,
    borderRadius: 13,
    borderWidth: 1,
    padding: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  noCapTextCol: {
    flex: 1,
    minWidth: 0,
  },
  noCapTitle: {
    fontSize: 14,
    fontWeight: '800',
  },
  noCapSub: {
    fontSize: 11.5,
    fontWeight: '500',
    marginTop: 2,
    lineHeight: 16,
  },
  noCapBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    flexShrink: 0,
  },
  noCapBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  heroStatsRow: {
    flexDirection: 'row',
    marginTop: 12,
  },
  heroStatTile: {
    flex: 1,
    minWidth: 0,
    borderRadius: 14,
  },
  heroStatTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 7,
  },
  heroStatIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroStatCountPill: {
    paddingHorizontal: 7,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroStatCountText: {
    fontSize: 10,
    fontWeight: '800',
  },
  heroStatLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  heroStatAmount: {
    fontWeight: '900',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  paceStrip: {
    marginTop: 10,
    borderRadius: 13,
    borderWidth: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  paceCol: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  paceDivider: {
    width: 1,
    height: 24,
  },
  paceLabel: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.45,
  },
  paceValue: {
    fontSize: 13,
    fontWeight: '800',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  insightRowsWrap: {
    marginTop: 9,
    gap: 7,
  },
  insightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  insightText: {
    flex: 1,
    minWidth: 0,
    fontSize: 11.5,
    fontWeight: '600',
    lineHeight: 16,
  },
  insightBold: {
    fontWeight: '800',
  },
  searchBarBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 13,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: '500',
    marginLeft: 9,
    marginRight: 6,
    paddingVertical: 0,
  },
  filterPillsScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 4,
    paddingRight: 4,
  },
  filterPill: {
    paddingHorizontal: 12,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    marginBottom: 4,
    gap: 10,
  },
  sectionTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
  },
  listTitle: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  listCountBadge: {
    marginLeft: 8,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 10,
  },
  listCountText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  sortPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    height: 32,
    borderRadius: 11,
    borderWidth: 1,
    gap: 5,
    flexShrink: 0,
  },
  sortPillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  overTotalBanner: {
    marginTop: 6,
    marginBottom: 2,
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  overTotalText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    fontWeight: '700',
  },
  budgetCard: {
    borderWidth: 1,
    borderLeftWidth: 4,
    marginBottom: 10,
  },
  budgetTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  budgetIconBox: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  budgetInfoCol: {
    flex: 1,
    minWidth: 0,
    marginLeft: 11,
    marginRight: 8,
  },
  budgetName: {
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 20,
  },
  budgetMeta: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  budgetPctCol: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  budgetPctValue: {
    fontSize: 17,
    fontWeight: '900',
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  statusBadge: {
    marginTop: 3,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 7,
  },
  statusBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  progressTrack: {
    width: '100%',
    height: 7,
    borderRadius: 99,
    overflow: 'hidden',
    marginTop: 11,
  },
  progressFill: {
    height: '100%',
    borderRadius: 99,
  },
  budgetFooter: {
    marginTop: 10,
    paddingTop: 9,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  footerRemainingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
    flexShrink: 0,
  },
  footerRemainingText: {
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
  },
  moreActionsPill: {
    height: 28,
    minWidth: 38,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  othersSectionWrap: {
    marginTop: 8,
  },
  othersSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  othersPctCaption: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 2,
  },
  othersNestedList: {
    marginLeft: 10,
    paddingLeft: 10,
    borderLeftWidth: 2,
    marginTop: 2,
  },
  nestedOtherCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  nestedIconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  nestedInfoCol: {
    flex: 1,
    minWidth: 0,
    marginLeft: 10,
    marginRight: 8,
  },
  nestedName: {
    fontSize: 13.5,
    fontWeight: '700',
    lineHeight: 18,
  },
  nestedMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 2,
  },
  nestedRightCol: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  nestedPct: {
    fontSize: 14.5,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  nestedPctSub: {
    fontSize: 9.5,
    fontWeight: '600',
    marginTop: 1,
  },
  emptyStateCard: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    paddingHorizontal: 22,
    paddingVertical: 32,
    marginTop: 8,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 12.5,
    fontWeight: '500',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
    maxWidth: 280,
  },
  emptyActionBtn: {
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
  },
  emptyActionText: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  actionSheetContainer: {
    width: '100%',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 28 : 20,
  },
  sheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    gap: 10,
  },
  sheetHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
  },
  sheetIconBox: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
    flexShrink: 0,
  },
  sheetHeaderTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  sheetSubtitle: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  actionTilesRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  actionTile: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    alignItems: 'flex-start',
  },
  actionTileIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  actionTileTitle: {
    fontSize: 14,
    fontWeight: '800',
  },
  actionTileSub: {
    fontSize: 11.5,
    fontWeight: '500',
    marginTop: 2,
  },
  sheetLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  sheetLinkIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  sheetLinkTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  sheetLinkTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  sheetLinkSub: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 1,
  },
});
