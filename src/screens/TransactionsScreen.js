import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  SectionList,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Platform,
  InteractionManager,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import {
  queryTransactionsWithSummary,
  deleteTransaction,
} from '../services/transactions';
import { getCategories } from '../services/categories';
import { getSources } from '../services/sources';
import ContextualFAB from '../components/ContextualFAB';
import TransactionListItem from '../components/TransactionListItem';
import CurrencyText from '../components/CurrencyText';
import ResponsiveBottomSheet from '../components/ResponsiveBottomSheet';
import CommonBottomSheetModal from '../components/CommonBottomSheetModal';
import events from '../services/events';
import { useTheme } from '../context/ThemeContext';
import { useBalanceVisibility } from '../context/BalanceVisibilityContext';
import {
  setTransactions,
  setError as setTransactionError,
} from '../redux/slices/transactionSlice';
import { setCategoriesMap } from '../redux/slices/categorySlice';
import { setSources as setReduxSources } from '../redux/slices/sourceSlice';
import { useAppDispatch } from '../redux/hooks';
import { getDateKey } from '../utils/dateUtils';
import { formatCompactAmount } from '../utils/numberUtils';

const DEFAULT_PERIOD = 'month';

const PERIOD_OPTIONS = [
  { key: 'all', label: 'All Time' },
  { key: 'month', label: 'This Month' },
  { key: 'week', label: '7 Days' },
  { key: 'today', label: 'Today' },
];

const FILTER_OPTIONS = [
  { key: 'all', label: 'All', icon: 'format-list-bulleted' },
  { key: 'expense', label: 'Expense', icon: 'arrow-up' },
  { key: 'income', label: 'Income', icon: 'arrow-down' },
  { key: 'transfer', label: 'Transfer', icon: 'swap-horizontal' },
];

const SORT_MODES = [
  { key: 'newest', label: 'Newest', icon: 'sort-clock-descending-outline' },
  { key: 'oldest', label: 'Oldest', icon: 'sort-clock-ascending-outline' },
  { key: 'highest', label: 'Highest ₹', icon: 'sort-descending' },
  { key: 'lowest', label: 'Lowest ₹', icon: 'sort-ascending' },
];

const EMPTY_SUMMARY = {
  allCount: 0,
  expenseCount: 0,
  incomeCount: 0,
  transferCount: 0,
  totalExpense: 0,
  totalIncome: 0,
  totalTransfer: 0,
  netFlow: 0,
  uncountedCount: 0,
};

const LIMIT = 30;

export default function TransactionsScreen({ navigation }) {
  const { isDarkMode, theme } = useTheme();
  const { balanceVisible, toggleBalance } = useBalanceVisibility();
  const dispatch = useAppDispatch();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [items, setItems] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [summary, setSummary] = useState(EMPTY_SUMMARY);
  const [categories, setCategories] = useState([]);
  const [sourceOptions, setSourceOptions] = useState([]);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [activePeriod, setActivePeriod] = useState(DEFAULT_PERIOD);
  const [activeFilter, setActiveFilter] = useState('all');
  const [sortMode, setSortMode] = useState('newest');

  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isFiltering, setIsFiltering] = useState(false);

  const [actionSheetItem, setActionSheetItem] = useState(null);
  const [deleteConfirmVisible, setDeleteConfirmVisible] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const hasLoadedOnceRef = useRef(false);
  const dirtyRef = useRef(true);
  const metaDirtyRef = useRef(true);
  const hasLoadedMetaOnceRef = useRef(false);
  const isFirstFilterEffectRef = useRef(true);
  const loadingMoreRef = useRef(false);
  const requestSeqRef = useRef(0);

  const layout = useMemo(() => {
    const isCompact = windowWidth < 360;
    const isLarge = windowWidth >= 410;
    const isWide = windowWidth >= 640;
    const hPad = isCompact ? 10 : isLarge ? 16 : 12;
    const cardPad = isCompact ? 12 : isLarge ? 16 : 14;
    const cardRadius = isCompact ? 16 : 18;
    const heroAmountSize = isCompact ? 22 : isLarge ? 28 : 25;
    const tilePad = isCompact ? 10 : 12;
    const tileAmountSize = isCompact ? 13.5 : isLarge ? 15.5 : 14.5;
    const safeBottom = Math.max(insets?.bottom || 0, 8);
    return {
      isCompact,
      isLarge,
      isWide,
      hPad,
      cardPad,
      cardRadius,
      heroAmountSize,
      tilePad,
      tileAmountSize,
      fabBottom: safeBottom + 16,
      fabRight: Math.max(hPad, 16),
      listBottomPad: 112 + safeBottom,
    };
  }, [windowWidth, insets?.bottom]);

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
        income: '#34D399',
        incomeBg: 'rgba(16, 185, 129, 0.14)',
        incomeBorder: 'rgba(52, 211, 153, 0.28)',
        expense: '#F87171',
        expenseBg: 'rgba(239, 68, 68, 0.14)',
        expenseBorder: 'rgba(248, 113, 113, 0.28)',
        transfer: '#60A5FA',
        transferBg: 'rgba(59, 130, 246, 0.16)',
        transferBorder: 'rgba(96, 165, 250, 0.30)',
        editBg: 'rgba(59, 130, 246, 0.15)',
        editBorder: 'rgba(96, 165, 250, 0.28)',
        editIcon: '#60A5FA',
        deleteBg: 'rgba(239, 68, 68, 0.14)',
        deleteBorder: 'rgba(248, 113, 113, 0.28)',
        deleteIcon: '#F87171',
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
      income: '#059669',
      incomeBg: '#ECFDF5',
      incomeBorder: '#A7F3D0',
      expense: '#DC2626',
      expenseBg: '#FEF2F2',
      expenseBorder: '#FECACA',
      transfer: '#2563EB',
      transferBg: '#EFF6FF',
      transferBorder: '#BFDBFE',
      editBg: '#EFF6FF',
      editBorder: '#DBEAFE',
      editIcon: '#2563EB',
      deleteBg: '#FEF2F2',
      deleteBorder: '#FEE2E2',
      deleteIcon: '#EF4444',
      badgeBg: '#E2E8F0',
      badgeText: '#475569',
    };
  }, [isDarkMode, theme]);

  const categoryMap = useMemo(() => {
    const map = {};
    (categories || []).forEach((c) => {
      map[String(c.id)] = c;
    });
    return map;
  }, [categories]);

  const sourceMap = useMemo(() => {
    const map = {};
    (sourceOptions || []).forEach((s) => {
      map[String(s.id)] = s;
    });
    return map;
  }, [sourceOptions]);

  const loadCategoriesAndSources = useCallback(async () => {
    try {
      const [categoriesData, sourcesData] = await Promise.all([
        getCategories(true),
        getSources(true),
      ]);
      const safeCats = categoriesData || [];
      const safeSources = sourcesData || [];

      setCategories(safeCats);
      const cmap = {};
      safeCats.forEach((c) => {
        cmap[c.id] = c;
      });
      dispatch(setCategoriesMap(cmap));

      setSourceOptions(safeSources);
      dispatch(setReduxSources(safeSources));
    } catch (error) {
      console.error('Error loading static data:', error);
    }
  }, [dispatch]);

  const loadTransactions = useCallback(
    async ({ silent = false } = {}) => {
      const seq = ++requestSeqRef.current;
      if (!silent) {
        setIsFiltering(true);
      }

      try {
        const res = await queryTransactionsWithSummary({
          limit: LIMIT,
          offset: 0,
          searchQuery,
          filterType: activeFilter,
          period: activePeriod,
          sortMode,
        });

        if (seq !== requestSeqRef.current) return;

        const nextItems = res?.items || [];
        setItems(nextItems);
        setTotalCount(Number(res?.totalCount || 0));
        setSummary(res?.summary || EMPTY_SUMMARY);
        setHasMore(Boolean(res?.hasMore));
        setPage(1);
        hasLoadedOnceRef.current = true;
        dirtyRef.current = false;
        dispatch(setTransactions(nextItems));
      } catch (error) {
        if (seq !== requestSeqRef.current) return;
        console.error('Error loading transaction data:', error);
        setItems([]);
        setTotalCount(0);
        setSummary(EMPTY_SUMMARY);
        setHasMore(false);
        dispatch(setTransactionError(error.message));
      } finally {
        if (seq === requestSeqRef.current) {
          setIsFiltering(false);
          setIsRefreshing(false);
        }
      }
    },
    [
      searchQuery,
      activeFilter,
      activePeriod,
      sortMode,
      dispatch,
    ]
  );

  const loadTransactionsRef = useRef(loadTransactions);
  loadTransactionsRef.current = loadTransactions;

  const loadMetaRef = useRef(loadCategoriesAndSources);
  loadMetaRef.current = loadCategoriesAndSources;

  useEffect(() => {
    const offTx = events.on('transactionsChanged', () => {
      dirtyRef.current = true;
    });
    const offCat = events.on('categoriesChanged', () => {
      metaDirtyRef.current = true;
      dirtyRef.current = true;
    });
    const offSrc = events.on('sourcesChanged', () => {
      metaDirtyRef.current = true;
      dirtyRef.current = true;
    });
    return () => {
      offTx?.();
      offCat?.();
      offSrc?.();
    };
  }, []);

  // Debounce live search input so typing feels smooth and immediate
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery(searchInput);
    }, 240);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (isFirstFilterEffectRef.current) {
      isFirstFilterEffectRef.current = false;
      return;
    }
    loadTransactions({ silent: false });
  }, [loadTransactions]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const task = InteractionManager.runAfterInteractions(() => {
        if (!active) return;
        if (!hasLoadedMetaOnceRef.current || metaDirtyRef.current) {
          hasLoadedMetaOnceRef.current = true;
          metaDirtyRef.current = false;
          loadMetaRef.current?.();
        }
        if (!hasLoadedOnceRef.current || dirtyRef.current) {
          loadTransactionsRef.current?.({
            silent: hasLoadedOnceRef.current,
          });
        }
      });
      return () => {
        active = false;
        task?.cancel?.();
      };
    }, [])
  );

  const handleRefresh = useCallback(() => {
    setIsRefreshing(true);
    metaDirtyRef.current = false;
    hasLoadedMetaOnceRef.current = true;
    dirtyRef.current = true;
    loadCategoriesAndSources();
    loadTransactions({ silent: true });
  }, [loadCategoriesAndSources, loadTransactions]);

  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMore || loadingMoreRef.current || isFiltering) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const seqAtStart = requestSeqRef.current;
    try {
      const res = await queryTransactionsWithSummary({
        limit: LIMIT,
        offset: page * LIMIT,
        searchQuery,
        filterType: activeFilter,
        period: activePeriod,
        sortMode,
      });

      if (seqAtStart !== requestSeqRef.current) return;

      const nextItems = res?.items || [];
      if (nextItems.length > 0) {
        setItems((prev) => {
          const existingIds = new Set(prev.map((x) => String(x.id)));
          return [
            ...prev,
            ...nextItems.filter((x) => !existingIds.has(String(x.id))),
          ];
        });
        setPage((prev) => prev + 1);
      }
      setHasMore(Boolean(res?.hasMore));
    } catch (error) {
      console.error('Error loading more transactions:', error);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [
    hasMore,
    loadingMore,
    isFiltering,
    page,
    searchQuery,
    activeFilter,
    activePeriod,
    sortMode,
  ]);

  const handleOpenActionSheet = useCallback((item) => {
    setActionSheetItem(item);
  }, []);

  const keyExtractor = useCallback((item) => String(item.id), []);

  const handleEdit = useCallback(
    (item) => {
      navigation.navigate('TransactionAdd', {
        isEdit: true,
        transaction: item,
      });
    },
    [navigation]
  );

  const toggleTypeFilter = useCallback((target) => {
    setActiveFilter((prev) => (prev === target ? 'all' : target));
  }, []);

  const cycleSortMode = useCallback(() => {
    setSortMode((prev) => {
      const idx = SORT_MODES.findIndex((m) => m.key === prev);
      return SORT_MODES[(idx + 1) % SORT_MODES.length].key;
    });
  }, []);

  const resetAllFilters = useCallback(() => {
    setSearchInput('');
    setSearchQuery('');
    setActiveFilter('all');
    setActivePeriod(DEFAULT_PERIOD);
    setSortMode('newest');
  }, []);

  const activeSort = SORT_MODES.find((m) => m.key === sortMode) || SORT_MODES[0];
  const activePeriodLabel =
    PERIOD_OPTIONS.find((p) => p.key === activePeriod)?.label || 'This Month';

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    activeFilter !== 'all' ||
    activePeriod !== DEFAULT_PERIOD ||
    sortMode !== 'newest';

  // Group items by date when sorted chronologically; keep single ordered section when sorted by amount
  const groupedTransactions = useMemo(() => {
    if (sortMode === 'highest' || sortMode === 'lowest') {
      if (items.length === 0) return [];
      const dailyExpense = items.reduce(
        (sum, item) =>
          String(item.type || '').toLowerCase() === 'expense' && item.is_counted !== 0
            ? sum + Number(item.amount || 0)
            : sum,
        0
      );
      const dailyIncome = items.reduce(
        (sum, item) =>
          String(item.type || '').toLowerCase() === 'income' && item.is_counted !== 0
            ? sum + Number(item.amount || 0)
            : sum,
        0
      );
      return [
        {
          key: `sorted-${sortMode}`,
          title: sortMode === 'highest' ? 'Highest Amount First' : 'Lowest Amount First',
          data: items,
          dailyExpense,
          dailyIncome,
        },
      ];
    }

    const groups = {};
    items.forEach((item) => {
      const key = getDateKey(item.date) || 'unknown';
      if (!groups[key]) groups[key] = [];
      groups[key].push(item);
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    const sortedKeys = Object.keys(groups).sort((a, b) =>
      sortMode === 'oldest' ? a.localeCompare(b) : b.localeCompare(a)
    );

    return sortedKeys.map((dateKey) => {
      let title = 'Unknown Date';
      const parts = dateKey.split('-').map(Number);
      if (parts.length === 3 && parts.every((n) => !Number.isNaN(n))) {
        const [year, month, day] = parts;
        const date = new Date(year, month - 1, day);
        date.setHours(0, 0, 0, 0);
        if (date.getTime() === today.getTime()) {
          title = 'Today';
        } else if (date.getTime() === yesterday.getTime()) {
          title = 'Yesterday';
        } else {
          title = date.toLocaleDateString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          });
        }
      }

      const dailyExpense = groups[dateKey].reduce(
        (sum, item) =>
          String(item.type || '').toLowerCase() === 'expense' && item.is_counted !== 0
            ? sum + Number(item.amount || 0)
            : sum,
        0
      );

      const dailyIncome = groups[dateKey].reduce(
        (sum, item) =>
          String(item.type || '').toLowerCase() === 'income' && item.is_counted !== 0
            ? sum + Number(item.amount || 0)
            : sum,
        0
      );

      return {
        key: dateKey,
        title,
        dateKey,
        data: groups[dateKey],
        dailyExpense,
        dailyIncome,
      };
    });
  }, [items, sortMode]);

  const heroHeadline = useMemo(() => {
    if (activeFilter === 'expense') {
      return {
        eyebrow: 'TOTAL EXPENSES',
        amount: summary.totalExpense,
        prefix: summary.totalExpense > 0 ? '-' : '',
        color: palette.expense,
      };
    }
    if (activeFilter === 'income') {
      return {
        eyebrow: 'TOTAL INCOME',
        amount: summary.totalIncome,
        prefix: summary.totalIncome > 0 ? '+' : '',
        color: palette.income,
      };
    }
    if (activeFilter === 'transfer') {
      return {
        eyebrow: 'TOTAL TRANSFERS',
        amount: summary.totalTransfer,
        prefix: '',
        color: palette.transfer,
      };
    }
    return {
      eyebrow: 'NET CASH FLOW',
      amount: Math.abs(summary.netFlow),
      prefix: summary.netFlow > 0 ? '+' : summary.netFlow < 0 ? '-' : '',
      color:
        summary.netFlow < 0
          ? palette.expense
          : summary.netFlow > 0
            ? palette.income
            : palette.textPrimary,
    };
  }, [activeFilter, summary, palette]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isDeleting) return;
    try {
      setIsDeleting(true);
      await deleteTransaction(deleteTarget.id);
      setDeleteConfirmVisible(false);
      setDeleteTarget(null);
      await loadTransactions({ silent: true });
    } catch (e) {
      console.error('Error deleting transaction:', e);
    } finally {
      setIsDeleting(false);
    }
  };

  const renderStatTile = ({
    filterKey,
    count,
    label,
    amountValue,
    icon,
    tintColor,
    bgColor,
  }) => {
    const isActive = activeFilter === filterKey;
    return (
      <TouchableOpacity
        key={filterKey}
        activeOpacity={0.8}
        onPress={() => toggleTypeFilter(filterKey)}
        style={[
          styles.heroStatTile,
          {
            padding: layout.tilePad,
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
          <View
            style={[
              styles.heroStatCountPill,
              { backgroundColor: isActive ? tintColor : palette.badgeBg },
            ]}
          >
            <Text
              style={[
                styles.heroStatCountText,
                { color: isActive ? '#FFFFFF' : palette.badgeText },
              ]}
            >
              {count}
            </Text>
          </View>
        </View>

        <Text
          numberOfLines={1}
          style={[styles.heroStatLabel, { color: palette.textSecondary }]}
        >
          {label}
        </Text>
        <Text
          numberOfLines={1}
          style={[
            styles.heroStatAmount,
            { color: tintColor, fontSize: layout.tileAmountSize },
          ]}
        >
          {balanceVisible ? formatCompactAmount(amountValue) : '••••'}
        </Text>
      </TouchableOpacity>
    );
  };

  const listHeader = (
    <View style={styles.headerBlock}>
      {/* Adaptive Light / Dark Cash Flow Overview Hero Card */}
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
        <View style={styles.heroTopRow}>
          <View style={styles.heroTitleGroup}>
            <View
              style={[
                styles.heroBadgeIcon,
                { backgroundColor: palette.primarySoft },
              ]}
            >
              <MaterialCommunityIcons
                name="swap-vertical-bold"
                size={18}
                color={palette.primary}
              />
            </View>
            <View style={styles.heroTitleTextCol}>
              <Text
                numberOfLines={1}
                style={[styles.heroEyebrow, { color: palette.textSecondary }]}
              >
                {heroHeadline.eyebrow}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.heroSubMeta, { color: palette.textMuted }]}
              >
                {totalCount} {totalCount === 1 ? 'transaction' : 'transactions'} ·{' '}
                {activePeriodLabel}
              </Text>
            </View>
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

        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          style={[
            styles.heroNetAmount,
            {
              color: heroHeadline.color,
              fontSize: layout.heroAmountSize,
            },
          ]}
        >
          {balanceVisible ? (
            <>
              {heroHeadline.prefix}
              <CurrencyText amount={heroHeadline.amount} />
            </>
          ) : (
            '••••••'
          )}
        </Text>

        {/* Quick Period Selector Pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.periodRow}
          keyboardShouldPersistTaps="handled"
        >
          {PERIOD_OPTIONS.map((opt) => {
            const active = activePeriod === opt.key;
            return (
              <TouchableOpacity
                key={opt.key}
                activeOpacity={0.8}
                onPress={() => setActivePeriod(opt.key)}
                style={[
                  styles.periodPill,
                  {
                    backgroundColor: active
                      ? palette.primarySoft
                      : palette.surfaceSubtle,
                    borderColor: active
                      ? palette.primaryBorder
                      : palette.cardBorder,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.periodPillText,
                    {
                      color: active ? palette.primaryText : palette.textSecondary,
                      fontWeight: active ? '800' : '600',
                    },
                  ]}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Interactive Expense & Income Breakdown Tiles */}
        <View style={[styles.heroStatsRow, { gap: layout.isCompact ? 8 : 10 }]}>
          {renderStatTile({
            filterKey: 'expense',
            count: summary.expenseCount,
            label: 'Expense',
            amountValue: summary.totalExpense,
            icon: 'trending-down',
            tintColor: palette.expense,
            bgColor: palette.expenseBg,
          })}
          {renderStatTile({
            filterKey: 'income',
            count: summary.incomeCount,
            label: 'Income',
            amountValue: summary.totalIncome,
            icon: 'trending-up',
            tintColor: palette.income,
            bgColor: palette.incomeBg,
          })}
        </View>

        {/* Full-width Transfers Strip (Prevents 3-column rupee truncation on narrow mobile) */}
        {summary.transferCount > 0 && (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => toggleTypeFilter('transfer')}
            style={[
              styles.transferStrip,
              {
                backgroundColor:
                  activeFilter === 'transfer'
                    ? palette.transferBg
                    : palette.surfaceSubtle,
                borderColor:
                  activeFilter === 'transfer'
                    ? palette.transfer
                    : palette.cardBorder,
                borderWidth: activeFilter === 'transfer' ? 1.5 : 1,
              },
            ]}
          >
            <View style={styles.transferStripLeft}>
              <View
                style={[
                  styles.transferStripIcon,
                  { backgroundColor: palette.transferBg },
                ]}
              >
                <MaterialCommunityIcons
                  name="swap-horizontal"
                  size={15}
                  color={palette.transfer}
                />
              </View>
              <Text
                numberOfLines={1}
                style={[
                  styles.transferStripLabel,
                  { color: palette.textSecondary },
                ]}
              >
                Transfers ({summary.transferCount})
              </Text>
            </View>
            <Text
              numberOfLines={1}
              style={[
                styles.transferStripValue,
                { color: palette.transfer },
              ]}
            >
              {balanceVisible
                ? formatCompactAmount(summary.totalTransfer)
                : '••••'}
            </Text>
          </TouchableOpacity>
        )}

        {summary.uncountedCount > 0 && (
          <Text style={[styles.uncountedNote, { color: palette.textMuted }]}>
            {summary.uncountedCount}{' '}
            {summary.uncountedCount === 1 ? 'entry' : 'entries'} marked uncounted
            and excluded from totals
          </Text>
        )}
      </View>

      {/* Modern Live Search Bar + Direct Advanced Search Shortcut */}
      <View
        style={[
          styles.searchBarBox,
          {
            height: layout.isCompact ? 46 : 48,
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
          value={searchInput}
          onChangeText={setSearchInput}
          onSubmitEditing={() => setSearchQuery(searchInput)}
          placeholder="Search notes, category, account, ₹..."
          placeholderTextColor={palette.textMuted}
          style={[styles.searchInput, { color: palette.textPrimary }]}
          autoCorrect={false}
          returnKeyType="search"
        />
        {searchInput.length > 0 && (
          <TouchableOpacity
            onPress={() => {
              setSearchInput('');
              setSearchQuery('');
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={{ marginRight: 6 }}
          >
            <MaterialCommunityIcons
              name="close-circle"
              size={18}
              color={palette.textMuted}
            />
          </TouchableOpacity>
        )}

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() =>
            navigation.navigate('Search', {
              openAdvanced: true,
              openAdvancedRequestId: Date.now(),
            })
          }
          accessibilityLabel="Open advanced search"
          style={[
            styles.advancedBtn,
            {
              backgroundColor: palette.primarySoft,
              borderColor: palette.primaryBorder,
            },
          ]}
        >
          <MaterialCommunityIcons
            name="tune-variant"
            size={16}
            color={palette.primaryText}
          />
          {!layout.isCompact && (
            <Text
              numberOfLines={1}
              style={[styles.advancedBtnText, { color: palette.primaryText }]}
            >
              Advanced
            </Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Horizontal Scrollable Filter Pills (Zero clipping on compact phones) */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterPillsScroll}
        keyboardShouldPersistTaps="handled"
      >
        {FILTER_OPTIONS.map((opt) => {
          const count =
            opt.key === 'all'
              ? summary.allCount
              : opt.key === 'expense'
                ? summary.expenseCount
                : opt.key === 'income'
                  ? summary.incomeCount
                  : summary.transferCount;
          const active = activeFilter === opt.key;
          const activeBg =
            opt.key === 'expense'
              ? palette.expense
              : opt.key === 'income'
                ? palette.income
                : opt.key === 'transfer'
                  ? palette.transfer
                  : palette.primary;

          return (
            <TouchableOpacity
              key={opt.key}
              activeOpacity={0.8}
              onPress={() => setActiveFilter(opt.key)}
              style={[
                styles.filterPill,
                {
                  backgroundColor: active ? activeBg : palette.cardBg,
                  borderColor: active ? activeBg : palette.cardBorder,
                },
              ]}
            >
              <MaterialCommunityIcons
                name={opt.icon}
                size={14}
                color={active ? '#FFFFFF' : palette.textSecondary}
                style={{ marginRight: 5 }}
              />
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

      {/* Results Header + Sort Mode */}
      <View style={styles.resultsHeaderRow}>
        <View style={styles.resultsTitleGroup}>
          <Text
            numberOfLines={1}
            style={[styles.listTitle, { color: palette.textPrimary }]}
          >
            {searchQuery.trim()
              ? 'Search Results'
              : activeFilter === 'expense'
                ? 'Expenses'
                : activeFilter === 'income'
                  ? 'Income'
                  : activeFilter === 'transfer'
                    ? 'Transfers'
                    : 'Recent Activity'}
          </Text>
          <View
            style={[styles.listCountBadge, { backgroundColor: palette.badgeBg }]}
          >
            <Text style={[styles.listCountText, { color: palette.badgeText }]}>
              {totalCount}
            </Text>
          </View>
          {isFiltering && (
            <ActivityIndicator
              size="small"
              color={palette.primary}
              style={{ marginLeft: 8 }}
            />
          )}
        </View>

        <TouchableOpacity
          activeOpacity={0.75}
          onPress={cycleSortMode}
          style={[
            styles.sortPill,
            {
              backgroundColor:
                sortMode !== 'newest' ? palette.primarySoft : palette.cardBg,
              borderColor:
                sortMode !== 'newest'
                  ? palette.primaryBorder
                  : palette.cardBorder,
            },
          ]}
        >
          <MaterialCommunityIcons
            name={activeSort.icon}
            size={15}
            color={
              sortMode !== 'newest'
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
                  sortMode !== 'newest'
                    ? palette.primaryText
                    : palette.textSecondary,
              },
            ]}
          >
            {activeSort.label}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderSectionHeader = useCallback(
    ({ section }) => (
      <View
        style={[
          styles.sectionHeaderWrap,
          { backgroundColor: palette.bg },
        ]}
      >
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleCol}>
            <Text
              numberOfLines={1}
              style={[styles.sectionTitle, { color: palette.textPrimary }]}
            >
              {section.title}
            </Text>
            <Text style={[styles.sectionCountText, { color: palette.textMuted }]}>
              {section.data.length}{' '}
              {section.data.length === 1 ? 'transaction' : 'transactions'}
            </Text>
          </View>

          <View style={styles.sectionTotalsRow}>
            {section.dailyIncome > 0 && (
              <View
                style={[
                  styles.dailyTotalChip,
                  { backgroundColor: palette.incomeBg },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.dailyTotalText, { color: palette.income }]}
                >
                  +
                  <CurrencyText
                    amount={section.dailyIncome}
                    minimumFractionDigits={0}
                    maximumFractionDigits={0}
                  />
                </Text>
              </View>
            )}

            {section.dailyExpense > 0 && (
              <View
                style={[
                  styles.dailyTotalChip,
                  { backgroundColor: palette.expenseBg },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.dailyTotalText, { color: palette.expense }]}
                >
                  -
                  <CurrencyText
                    amount={section.dailyExpense}
                    minimumFractionDigits={0}
                    maximumFractionDigits={0}
                  />
                </Text>
              </View>
            )}
          </View>
        </View>
      </View>
    ),
    [palette]
  );

  const renderItem = useCallback(
    ({ item, index, section }) => {
      const category =
        item.category_id != null ? categoryMap[String(item.category_id)] : null;
      const source =
        item.source_id != null ? sourceMap[String(item.source_id)] : null;
      const toSource =
        item.type === 'transfer' && item.toAccount != null
          ? sourceMap[String(item.toAccount)]
          : null;
      const isLast = index === section.data.length - 1;

      return (
        <TransactionListItem
          item={item}
          category={category}
          source={source}
          toSource={toSource}
          isLast={isLast}
          showDate={sortMode === 'highest' || sortMode === 'lowest'}
          onPressItem={handleEdit}
          onLongPressItem={handleOpenActionSheet}
        />
      );
    },
    [categoryMap, sourceMap, sortMode, handleEdit, handleOpenActionSheet]
  );

  const sheetCategory =
    actionSheetItem?.category_id != null
      ? categoryMap[String(actionSheetItem.category_id)]
      : null;
  const sheetSource =
    actionSheetItem?.source_id != null
      ? sourceMap[String(actionSheetItem.source_id)]
      : null;

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <SectionList
        sections={groupedTransactions}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        renderSectionHeader={renderSectionHeader}
        ListHeaderComponent={listHeader}
        showsVerticalScrollIndicator={false}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        removeClippedSubviews={false}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        updateCellsBatchingPeriod={50}
        windowSize={7}
        onEndReached={loadMore}
        onEndReachedThreshold={0.2}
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
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footerLoader}>
              <ActivityIndicator size="small" color={palette.primary} />
              <Text
                style={[styles.footerText, { color: palette.textSecondary }]}
              >
                Loading more transactions...
              </Text>
            </View>
          ) : hasMore ? (
            <View style={styles.footerLoader}>
              <MaterialCommunityIcons
                name="chevron-double-up"
                size={20}
                color={palette.textMuted}
              />
              <Text style={[styles.footerText, { color: palette.textMuted }]}>
                Scroll for {Math.max(0, totalCount - items.length)} more
              </Text>
            </View>
          ) : items.length > 0 ? (
            <View style={styles.footerEnd}>
              <Text style={[styles.footerEndText, { color: palette.textMuted }]}>
                Showing all {items.length} matching{' '}
                {items.length === 1 ? 'transaction' : 'transactions'}
              </Text>
            </View>
          ) : null
        }
        ListEmptyComponent={
          isFiltering ? (
            <View style={styles.loadingEmptyWrap}>
              <ActivityIndicator size="small" color={palette.primary} />
            </View>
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
                    hasActiveFilters ? 'magnify-close' : 'clipboard-text-outline'
                  }
                  size={34}
                  color={palette.primary}
                />
              </View>

              <Text style={[styles.emptyTitle, { color: palette.textPrimary }]}>
                {hasActiveFilters
                  ? 'No matching transactions'
                  : activePeriod === 'month'
                    ? 'No transactions this month'
                    : 'No transactions yet'}
              </Text>

              <Text
                style={[styles.emptySubtitle, { color: palette.textSecondary }]}
              >
                {hasActiveFilters
                  ? 'Try adjusting your search keywords, period, or transaction type filter.'
                  : activePeriod === 'month'
                    ? 'Tap + to add an entry, or view All Time to browse earlier months.'
                    : 'Tap the + button below to record your first expense, income, or transfer.'}
              </Text>

              {hasActiveFilters ? (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={resetAllFilters}
                  style={[
                    styles.resetFilterBtn,
                    {
                      backgroundColor: palette.primarySoft,
                      borderColor: palette.primaryBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.resetFilterText,
                      { color: palette.primaryText },
                    ]}
                  >
                    Reset Filters
                  </Text>
                </TouchableOpacity>
              ) : activePeriod === 'month' ? (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => setActivePeriod('all')}
                  style={[
                    styles.resetFilterBtn,
                    {
                      backgroundColor: palette.primarySoft,
                      borderColor: palette.primaryBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.resetFilterText,
                      { color: palette.primaryText },
                    ]}
                  >
                    View All Time
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )
        }
      />

      {/* Floating Contextual + Button */}
      <ContextualFAB
        icon="plus"
        style={{
          bottom: layout.fabBottom,
          right: layout.fabRight,
        }}
        actions={[
          {
            icon: 'arrow-down',
            label: 'Expense',
            color: '#E35D6A',
            style: { backgroundColor: '#fff' },
            onPress: () =>
              navigation.navigate('TransactionAdd', { initialType: 'expense' }),
          },
          {
            icon: 'arrow-up',
            label: 'Income',
            color: '#3F8F6B',
            style: { backgroundColor: '#fff' },
            onPress: () =>
              navigation.navigate('TransactionAdd', { initialType: 'income' }),
          },
          {
            icon: 'swap-horizontal',
            label: 'Transfer',
            color: '#4B7CF3',
            style: { backgroundColor: '#fff' },
            onPress: () =>
              navigation.navigate('TransactionAdd', { initialType: 'transfer' }),
          },
        ]}
      />

      {/* Long-Press Transaction Quick Action Sheet */}
      <ResponsiveBottomSheet
        visible={Boolean(actionSheetItem)}
        animationType="slide"
        maxHeightRatio={0.78}
        backdropColor={
          isDarkMode ? 'rgba(0, 0, 0, 0.72)' : 'rgba(15, 23, 42, 0.55)'
        }
        onRequestClose={() => setActionSheetItem(null)}
        sheetStyle={[
          styles.actionSheetContainer,
          {
            backgroundColor: palette.cardBg,
            borderColor: palette.cardBorder,
          },
        ]}
      >
        {() =>
          actionSheetItem ? (
            <View>
              <View
                style={[
                  styles.sheetHandle,
                  { backgroundColor: palette.cardBorder },
                ]}
              />
              <View style={styles.sheetHeaderRow}>
                <View style={styles.sheetHeaderTextWrap}>
                  <Text
                    style={[styles.sheetTitle, { color: palette.textPrimary }]}
                  >
                    Transaction Actions
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.sheetSubtitle,
                      { color: palette.textSecondary },
                    ]}
                  >
                    {actionSheetItem.notes ||
                      sheetCategory?.name ||
                      'Quick options'}
                  </Text>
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
                  activeOpacity={0.8}
                  onPress={() => {
                    const target = actionSheetItem;
                    setActionSheetItem(null);
                    handleEdit(target);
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
                    Edit
                  </Text>
                  <Text
                    style={[
                      styles.actionTileSub,
                      { color: palette.textSecondary },
                    ]}
                  >
                    Modify details
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    const target = actionSheetItem;
                    setActionSheetItem(null);
                    setDeleteTarget(target);
                    setDeleteConfirmVisible(true);
                  }}
                  style={[
                    styles.actionTile,
                    {
                      backgroundColor: palette.deleteBg,
                      borderColor: palette.deleteBorder,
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
                      name="trash-can-outline"
                      size={20}
                      color={palette.deleteIcon}
                    />
                  </View>
                  <Text
                    style={[
                      styles.actionTileTitle,
                      { color: palette.deleteIcon },
                    ]}
                  >
                    Delete
                  </Text>
                  <Text
                    style={[
                      styles.actionTileSub,
                      { color: palette.textSecondary },
                    ]}
                  >
                    Remove entry
                  </Text>
                </TouchableOpacity>
              </View>

              {sheetSource && (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    setActionSheetItem(null);
                    navigation.navigate('SourcesDetails', {
                      sourceId: sheetSource.id,
                      sourceName: sheetSource.name,
                    });
                  }}
                  style={[
                    styles.sheetLinkRow,
                    {
                      backgroundColor: palette.surfaceSubtle,
                      borderColor: palette.cardBorder,
                      marginBottom: sheetCategory ? 8 : 0,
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
                      name="bank-outline"
                      size={18}
                      color={palette.primary}
                    />
                  </View>
                  <View style={styles.sheetLinkTextWrap}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.sheetLinkTitle,
                        { color: palette.textPrimary },
                      ]}
                    >
                      View {sheetSource.name}
                    </Text>
                    <Text
                      style={[
                        styles.sheetLinkSub,
                        { color: palette.textSecondary },
                      ]}
                    >
                      Inspect account history & balance
                    </Text>
                  </View>
                  <MaterialCommunityIcons
                    name="chevron-right"
                    size={20}
                    color={palette.textMuted}
                  />
                </TouchableOpacity>
              )}

              {sheetCategory && actionSheetItem.type !== 'transfer' && (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    setActionSheetItem(null);
                    navigation.navigate('CategoriesDetails', {
                      categoryId: sheetCategory.id,
                      categoryName: sheetCategory.name,
                    });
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
                      name={sheetCategory.icon || 'tag-outline'}
                      size={18}
                      color={palette.primary}
                    />
                  </View>
                  <View style={styles.sheetLinkTextWrap}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.sheetLinkTitle,
                        { color: palette.textPrimary },
                      ]}
                    >
                      View {sheetCategory.name}
                    </Text>
                    <Text
                      style={[
                        styles.sheetLinkSub,
                        { color: palette.textSecondary },
                      ]}
                    >
                      Inspect category spending & trends
                    </Text>
                  </View>
                  <MaterialCommunityIcons
                    name="chevron-right"
                    size={20}
                    color={palette.textMuted}
                  />
                </TouchableOpacity>
              )}
            </View>
          ) : null
        }
      </ResponsiveBottomSheet>

      {/* Delete Confirmation Sheet */}
      <CommonBottomSheetModal
        visible={deleteConfirmVisible}
        onCancel={() => {
          if (!isDeleting) {
            setDeleteConfirmVisible(false);
            setDeleteTarget(null);
          }
        }}
        onConfirm={handleConfirmDelete}
        loading={isDeleting}
        type="danger"
        title="Delete Transaction?"
        subtitle={
          deleteTarget?.notes ||
          (deleteTarget?.type === 'transfer'
            ? 'Account Transfer'
            : 'This action cannot be undone')
        }
        warnings={
          deleteTarget?.type === 'transfer'
            ? [
              {
                title: 'Transfer Pair',
                text: 'Both debit and credit entries for this transfer will be removed.',
              },
              {
                title: 'Account Balances',
                text: 'Source and destination balances will update automatically.',
              },
            ]
            : [
              {
                title: 'Balance & Reports',
                text: 'Account balances, budgets, and reports will recalculate immediately.',
              },
            ]
        }
        confirmLabel="Delete Transaction"
        confirmIcon="trash-can-outline"
      />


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
  },
  heroTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    marginRight: 10,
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
    letterSpacing: 0.7,
  },
  heroSubMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 2,
  },
  eyeToggleBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  heroNetAmount: {
    fontWeight: '900',
    letterSpacing: -0.6,
    marginTop: 10,
    fontVariant: ['tabular-nums'],
  },
  periodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 12,
    paddingRight: 4,
  },
  periodPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  periodPillText: {
    fontSize: 11.5,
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
    minWidth: 24,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroStatCountText: {
    fontSize: 10.5,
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
  transferStrip: {
    marginTop: 9,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  transferStripLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    marginRight: 8,
  },
  transferStripIcon: {
    width: 26,
    height: 26,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  transferStripLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  transferStripValue: {
    fontSize: 13.5,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  uncountedNote: {
    fontSize: 10.5,
    fontWeight: '500',
    marginTop: 8,
  },
  searchBarBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 15,
    borderWidth: 1,
    paddingLeft: 13,
    paddingRight: 7,
    marginBottom: 11,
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
  advancedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    height: 32,
    borderRadius: 10,
    borderWidth: 1,
    gap: 5,
    flexShrink: 0,
  },
  advancedBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  filterPillsScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 4,
    paddingRight: 4,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    height: 35,
    borderRadius: 18,
    borderWidth: 1,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  resultsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    marginBottom: 2,
    gap: 10,
  },
  resultsTitleGroup: {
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
  sectionHeaderWrap: {
    paddingTop: 12,
    paddingBottom: 7,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitleCol: {
    flex: 1,
    minWidth: 0,
  },
  sectionTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.45,
  },
  sectionCountText: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  sectionTotalsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  dailyTotalChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  dailyTotalText: {
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  footerLoader: {
    paddingVertical: 18,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  footerText: {
    fontSize: 12,
    fontWeight: '600',
  },
  footerEnd: {
    paddingVertical: 16,
    alignItems: 'center',
  },
  footerEndText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  loadingEmptyWrap: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  emptyStateCard: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    paddingHorizontal: 22,
    paddingVertical: 34,
    marginTop: 8,
  },
  emptyIconCircle: {
    width: 66,
    height: 66,
    borderRadius: 22,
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
  resetFilterBtn: {
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
  },
  resetFilterText: {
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
  },
  sheetHeaderTextWrap: {
    flex: 1,
    minWidth: 0,
    paddingRight: 10,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
  },
  sheetSubtitle: {
    fontSize: 12,
    fontWeight: '500',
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
