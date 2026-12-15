import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, InteractionManager } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { getCategories } from '../services/categories';
import { getTransactionDates, getTransactionsByDateRange } from '../services/transactions';
import { getSources } from '../services/sources';
import events from '../services/events';
import CurrencyText from '../components/CurrencyText';
import { Chip } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Card from '../components/Card';
import { useTheme } from '../context/ThemeContext';
import { Colors, Spacing } from '../components/Theme';
import { usePageLoader } from '../context/PageLoaderContext';
import PageLoader from '../components/PageLoader';
// Redux imports
import { setCategoriesMap as setReduxCategoriesMap } from '../redux/slices/categorySlice';
import { useAppDispatch } from '../redux/hooks';
import { getTransactionType } from '../utils/transactionUtils';

function CategoryDonut({ data = [], categoriesMap = {} }) {
  const total = data.reduce((sum, d) => sum + Number(d.amount || 0), 0);
  const screenWidth = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 360;
  const size = Math.min(280, Math.max(210, screenWidth - 70));
  const strokeWidth = Math.max(22, Math.min(30, size * 0.11));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const totalText = `₹${total.toLocaleString('en-IN')}`;
  let totalFontSize = 22;
  if (totalText.length >= 15) {
    totalFontSize = 14;
  } else if (totalText.length >= 13) {
    totalFontSize = 16;
  } else if (totalText.length >= 11) {
    totalFontSize = 18;
  } else if (totalText.length >= 9) {
    totalFontSize = 20;
  }
  // Highest spending category
  const highestCategory = data.length
    ? data.reduce((max, item) =>
      Number(item.amount || 0) >
        Number(max.amount || 0)
        ? item
        : max
    )
    : null;
  const highestCategoryName = highestCategory
    ? categoriesMap[highestCategory.category_id]?.name ||
    categoriesMap[Number(highestCategory.category_id)]?.name ||
    highestCategory.category_name ||
    'Category'
    : '';
  const categoryCount = data.length;
  const highestPercent =
    total > 0 && highestCategory
      ? Math.round(
        (Number(highestCategory.amount || 0) / total) * 100
      )
      : 0;
  let cumulative = 0;
  return (
    <View
      style={{
        width: '100%',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 6,
      }}
    >
      <View
        style={{
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
        >
          {data.map((d, i) => {
            const value = Number(d.amount || 0);
            const percent = total > 0 ? value / total : 0;
            const cat = categoriesMap[d.category_id] || categoriesMap[Number(d.category_id)] || {};
            const color = cat.color || '#DCEDE4';
            const strokeDasharray = `${circumference * percent} ${circumference}`;
            const rotation = total > 0 ? (cumulative / total) * 360 : -90;
            cumulative += value;
            return (
              <Circle
                key={i}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                stroke={color}
                strokeWidth={strokeWidth}
                fill="none"
                strokeDasharray={strokeDasharray}
                rotation={rotation - 90}
                originX={size / 2}
                originY={size / 2}
                strokeLinecap="butt"
              />
            );
          })}
        </Svg>

        {/* CENTER SUMMARY */}
        <View
          style={{
            position: 'absolute',
            width: size * 0.58,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {/* TOTAL SPEND */}
          <Text
            style={{
              fontSize: 12,
              fontWeight: '700',
              color: '#718078',
              letterSpacing: 0.2,
              marginBottom: 3,
            }}
          >
            TOTAL SPEND
          </Text>

          {/* TOTAL AMOUNT */}
          <CurrencyText
            amount={total}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.5}
            style={{
              width: '100%',
              textAlign: 'center',
              fontSize: totalFontSize,
              fontWeight: '900',
              color: '#2F7355',
              letterSpacing: -0.7,
            }}
          />

          {/* DIVIDER */}
          <View
            style={{
              width: '55%',
              height: 1,
              backgroundColor: '#DCEDE4',
              marginVertical: 7,
            }}
          />

          {/* CATEGORY COUNT */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <MaterialCommunityIcons
              name="shape-outline"
              size={13}
              color="#5C8D76"
              style={{ marginRight: 4 }}
            />

            <Text
              style={{
                fontSize: 10,
                fontWeight: '700',
                color: '#60746A',
              }}
            >
              {categoryCount}{' '}
              {categoryCount === 1
                ? 'category'
                : 'categories'}
            </Text>
          </View>
          {/* TOP CATEGORY */}
          {highestCategory && (
            <View
              style={{
                marginTop: 5,
                maxWidth: '100%',
                alignItems: 'center',
              }}
            >
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={{
                  maxWidth: '100%',
                  fontSize: 9,
                  fontWeight: '600',
                  color: '#8A9690',
                  textAlign: 'center',
                }}
              >
                Highest: {highestCategoryName}
              </Text>

              <Text
                style={{
                  fontSize: 10,
                  fontWeight: '800',
                  color: '#3F8F6B',
                  marginTop: 1,
                }}
              >
                {highestPercent}% of spend
              </Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

export default function SpendAreasDashboard({ route, navigation }) {
  const { isDarkMode, theme } = useTheme();
  const dispatch = useAppDispatch();
  const params = route?.params || {};
  const {
    visible: loaderVisible,
    show: showPageLoader,
    hide: hidePageLoader,
  } = usePageLoader();
  const periodScrollRef = useRef(null);

  const periodChipPositions = useRef({});
  const periodScrollWidth = useRef(0);
  const [transactions, setTransactions] = useState([]);
  const [isFetching, setIsFetching] = useState(true);
  const [transactionDates, setTransactionDates] = useState([]);
  const [categoriesMap, setLocalCategoriesMap] = useState({});
  const [sourcesMap, setSourcesMap] = useState({});
  const [filterMode, setFilterMode] = useState(params.mode || 'monthly');
  const [selectedPeriod, setSelectedPeriod] = useState(() => {
    if (params.periodLabel) return params.periodLabel;
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    if (params.mode === 'daily') {
      return `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }
    if (params.mode === 'yearly') {
      return String(currentYear);
    }
    return `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
  });
  const [refreshKey, setRefreshKey] = useState(0);

  const hasLoadedRef = useRef(false);
  const dirtyRef = useRef(false);

  async function loadInitialData() {
    hasLoadedRef.current = true;
    dirtyRef.current = false;
    setIsFetching(true);
    try {
      const [
        catsAll,
        sourcesAll,
        datesData,
      ] = await Promise.all([
        getCategories(true),
        getSources(true),
        getTransactionDates(),
      ]);
      // CATEGORIES
      const cmap = {};
      (catsAll || []).forEach(c => {
        cmap[String(c.id)] = c;
      });
      setLocalCategoriesMap(cmap);
      dispatch(setReduxCategoriesMap(cmap));
      // SOURCES
      const smap = {};
      (sourcesAll || []).forEach(source => {
        smap[String(source.id)] = source;
      });
      setSourcesMap(smap);
      // TRANSACTIONS
      setTransactionDates(datesData || []);
    } catch (e) {
      console.error('Error loading dashboard data:', e);
      setLocalCategoriesMap({});
      dispatch(setReduxCategoriesMap({}));
      setSourcesMap({});
      setTransactionDates([]);
      setTransactions([]);
    } finally {
      setIsFetching(false);
    }
  }

  useEffect(() => {
    loadInitialData();
    let interactionTask = null;
    const unsubscribe = navigation.addListener(
      'focus',
      () => {
        if (hasLoadedRef.current && !dirtyRef.current) {
          return;
        }
        interactionTask?.cancel?.();
        interactionTask = InteractionManager.runAfterInteractions(() => {
          if (
            typeof navigation?.isFocused === 'function' &&
            !navigation.isFocused()
          ) {
            return;
          }
          if (dirtyRef.current || !hasLoadedRef.current) {
            loadInitialData();
            setRefreshKey(prev => prev + 1);
          }
        });
      }
    );

    const refreshOrDefer = () => {
      const isFocused =
        typeof navigation?.isFocused === 'function' ? navigation.isFocused() : true;
      if (!isFocused) {
        dirtyRef.current = true;
        return;
      }
      loadInitialData();
      setRefreshKey(prev => prev + 1);
    };

    const offTx = events.on('transactionsChanged', refreshOrDefer);
    const offCat = events.on('categoriesChanged', refreshOrDefer);
    const offSrc = events.on('sourcesChanged', refreshOrDefer);

    return () => {
      interactionTask?.cancel?.();
      unsubscribe();
      if (typeof offTx === 'function') offTx();
      if (typeof offCat === 'function') offCat();
      if (typeof offSrc === 'function') offSrc();
    };
  }, [navigation]);

  // Sync state if parameters change
  useEffect(() => {
    if (params.mode) {
      setFilterMode(params.mode);
    }
    if (params.periodLabel) {
      setSelectedPeriod(params.periodLabel);
    }
  }, [params.mode, params.periodLabel]);



  const allPeriods = useMemo(() => {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    // WEEKLY
    // Calendar week = Sunday -> Saturday
    // The first week starts from the 1st of the month and ends
    // on the first Saturday.
    // Example:
    // Sep 2026 -> 1-5, 6-12, 13-19, 20-26, 27-30
    // Oct 2026 -> 1-3, 4-10, 11-17, 18-24, 25-31
    // Nov 2026 -> 1-7, 8-14, 15-21, 22-28, 29-30
    if (filterMode === 'weekly') {
      const periods = [];
      const lastDayOfMonth = new Date(
        currentYear,
        currentMonth + 1,
        0
      ).getDate();
      const currentDay = now.getDate();
      let weekStartDay = 1;
      while (weekStartDay <= lastDayOfMonth) {
        let weekEndDay;
        if (weekStartDay === 1) {
          // First week:
          // Find the first Saturday of the month.
          const firstDay = new Date(
            currentYear,
            currentMonth,
            1
          );

          const firstDayWeekday = firstDay.getDay();
          // Sunday = 0
          // Monday = 1
          // ...
          // Saturday = 6
          const daysUntilSaturday =
            (6 - firstDayWeekday + 7) % 7;

          weekEndDay =
            Math.min(
              1 + daysUntilSaturday,
              lastDayOfMonth
            );
        } else {
          // All following weeks are Sunday -> Saturday.
          weekEndDay = Math.min(
            weekStartDay + 6,
            lastDayOfMonth
          );
        }
        // Only show weeks that have already started.
        if (weekStartDay > currentDay) {
          break;
        }
        const key =
          `${currentYear}-${String(
            currentMonth + 1
          ).padStart(2, '0')}-` +
          `${String(weekStartDay).padStart(2, '0')}_` +
          `${String(weekEndDay).padStart(2, '0')}`;

        periods.push(key);

        weekStartDay =
          weekEndDay + 1;
      }
      // Newest -> oldest
      return periods.reverse();
    }
    // OTHER MODES
    const periods = new Set();
    const currentMonthKey = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    const currentDayKey = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const currentYearKey = String(currentYear);

    // Always ensure the current calendar period is included
    if (filterMode === 'monthly') {
      periods.add(currentMonthKey);
    } else if (filterMode === 'daily') {
      periods.add(currentDayKey);
    } else if (filterMode === 'yearly') {
      periods.add(currentYearKey);
    }

    transactionDates.forEach(t => {
      if (!t.date) return;
      const dateStr = String(t.date).replace(' ', 'T');
      const dateObj = new Date(dateStr);
      if (isNaN(dateObj.getTime())) {
        return;
      }

      const transactionYear = dateObj.getFullYear();
      const transactionMonth = dateObj.getMonth();
      const transactionDate = dateObj.getDate();

      // DAILY
      if (filterMode === 'daily') {
        if (
          transactionYear !== currentYear ||
          transactionMonth !== currentMonth
        ) {
          return;
        }

        periods.add(
          `${transactionYear}-${String(transactionMonth + 1).padStart(2, '0')}-${String(transactionDate).padStart(2, '0')}`
        );

        return;
      }
      // MONTHLY
      if (filterMode === 'monthly') {
        periods.add(
          `${transactionYear}-${String(transactionMonth + 1).padStart(2, '0')}`
        );
        return;
      }
      // YEARLY
      if (filterMode === 'yearly') {
        periods.add(
          String(transactionYear)
        );
      }
    });
    // Newest -> oldest
    return Array.from(periods).sort(
      (a, b) => {
        const dateA =
          a.split('_')[0];

        const dateB =
          b.split('_')[0];

        return dateB.localeCompare(
          dateA
        );
      }
    );
  }, [transactionDates, filterMode]);

  // Fallback selectedPeriod to the current or latest period if none is selected or matches the mode
  useEffect(() => {
    if (allPeriods.length === 0) return;
    // Keep the selected period if it is still valid.
    if (
      selectedPeriod &&
      allPeriods.includes(selectedPeriod)
    ) {
      return;
    }

    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    const currentMonthKey = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    const currentDayKey = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const currentYearKey = String(currentYear);

    if (filterMode === 'monthly' && allPeriods.includes(currentMonthKey)) {
      setSelectedPeriod(currentMonthKey);
    } else if (filterMode === 'daily' && allPeriods.includes(currentDayKey)) {
      setSelectedPeriod(currentDayKey);
    } else if (filterMode === 'yearly' && allPeriods.includes(currentYearKey)) {
      setSelectedPeriod(currentYearKey);
    } else {
      setSelectedPeriod(allPeriods[0]);
    }
  }, [allPeriods, selectedPeriod, filterMode]);

  // Format period label for presentation
  const formatPeriodLabel = useCallback((label) => {
    if (!label) return '';
    if (filterMode === 'daily') {
      const date = new Date(`${label}T00:00:00`);
      if (isNaN(date.getTime())) return label;
      return date.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    }
    if (filterMode === 'weekly') {
      const parts = label.split('_');
      if (parts.length !== 2) return label;
      const startDate = new Date(`${parts[0]}T00:00:00`);
      if (isNaN(startDate.getTime())) return label;
      const endDate = new Date(startDate);
      const endDay = parseInt(parts[1], 10);
      endDate.setDate(endDay);
      const startText = startDate.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
      });
      const endText = endDate.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
      });
      return `${startText} - ${endText}`;
    }
    if (filterMode === 'monthly') {
      const parts = label.split('-');
      if (parts.length < 2) return label;
      const year = parts[0];
      const month = parts[1];
      const months = [
        'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
        'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
      ];
      const index = parseInt(month, 10) - 1;
      const monthName = months[index] || month;
      return `${monthName} ${year}`;
    }
    return label;
  }, [filterMode]);

  // Fetch subset of transactions for the selected period
  useEffect(() => {
    async function loadPeriodTransactions() {
      if (!selectedPeriod) return;
      setIsFetching(true);
      try {
        let startDate = null;
        let endDate = null;

        let startObj = null;
        let endObj = null;

        if (filterMode === 'daily') {
          const parts = selectedPeriod.split('-');
          startObj = new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
          endObj = new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999);
        } else if (filterMode === 'monthly') {
          const parts = selectedPeriod.split('-');
          const year = parseInt(parts[0], 10);
          const month = parseInt(parts[1], 10);
          startObj = new Date(year, month - 1, 1, 0, 0, 0, 0);
          endObj = new Date(year, month, 0, 23, 59, 59, 999);
        } else if (filterMode === 'yearly') {
          const year = parseInt(selectedPeriod, 10);
          startObj = new Date(year, 0, 1, 0, 0, 0, 0);
          endObj = new Date(year, 11, 31, 23, 59, 59, 999);
        } else if (filterMode === 'weekly') {
          const parts = selectedPeriod.split('_');
          const p = parts[0].split('-');
          const year = parseInt(p[0], 10);
          const month = parseInt(p[1], 10);
          const sDay = parseInt(p[2], 10);
          const eDay = parseInt(parts[1], 10);
          startObj = new Date(year, month - 1, sDay, 0, 0, 0, 0);
          endObj = new Date(year, month - 1, eDay, 23, 59, 59, 999);
        }

        if (startObj && endObj) {
          startDate = startObj.toISOString();
          endDate = endObj.toISOString();
        }

        const tx = await getTransactionsByDateRange(null, startDate, endDate);
        setTransactions(tx || []);
      } catch (e) {
        console.error(e);
        setTransactions([]);
      } finally {
        setIsFetching(false);
      }
    }
    loadPeriodTransactions();
  }, [selectedPeriod, filterMode, refreshKey]);

  // Aggregate category spending on client-side
  const topCategories = useMemo(() => {
    if (transactions.length === 0 || !selectedPeriod) return [];
    const byId = {};
    transactions.forEach(t => {
      // Must be expense
      if (String(t.type || '').toLowerCase() !== 'expense') return;
      // Must not be a transfer
      if (t.transfer_group_id || t.is_transfer || getTransactionType(t) === 'transfer') return;
      // Must be counted in spend/budget (is_counted !== 0)
      if (t.is_counted !== null && t.is_counted !== undefined && Number(t.is_counted) === 0) return;
      if (!t.date) return;
      // Uncategorized expenses must NOT be included
      // in Spend Areas or Total Spend calculations.
      if (
        t.category_id === null ||
        t.category_id === undefined ||
        String(t.category_id).trim() === '' ||
        String(t.category_id).toLowerCase() === 'uncategorized' ||
        String(t.category_id).toLowerCase() === 'null'
      ) {
        return;
      }
      const amount = Number(t.amount || 0);
      if (amount <= 0) return;

      const cid = String(t.category_id);
      byId[cid] = (byId[cid] || 0) + amount;
    });

    return Object.keys(byId).map(k => {
      const cat = categoriesMap[k] || categoriesMap[Number(k)] || { name: 'Uncategorized' };
      return { category_id: k, category_name: cat.name || 'Uncategorized', amount: byId[k] };
    }).sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0));
  }, [transactions, selectedPeriod, categoriesMap]);

  const selectedPeriodTransactions = useMemo(() => {
    if (!transactions.length || !selectedPeriod) return [];
    return transactions
      .filter(transaction => {
        if (transaction.transfer_group_id || transaction.is_transfer || getTransactionType(transaction) === 'transfer') return false;
        if (String(transaction.type || '').toLowerCase() !== 'expense') return false;
        if (!transaction.date) return false;
        return true;
      })
      .sort(
        (a, b) =>
          new Date(String(b.date).replace(' ', 'T')) -
          new Date(String(a.date).replace(' ', 'T'))
      );
  }, [
    transactions,
    selectedPeriod,
  ]);

  const totalSpend = useMemo(() => {
    return topCategories.reduce((sum, c) => sum + Number(c.amount || 0), 0);
  }, [topCategories]);

  const focusSelectedPeriod = useCallback((period) => {
    if (!period) return;
    const position = periodChipPositions.current[period];
    if (!position) return;
    const chipCenter = position.x + position.width / 2;
    const targetX = chipCenter - periodScrollWidth.current / 2;
    periodScrollRef.current?.scrollTo({
      x: Math.max(0, targetX),
      animated: true,
    });
  }, []);

  // GROUP SELECTED PERIOD TRANSACTIONS
  // Weekly  -> group by DAY
  // Monthly -> group by WEEK
  // Yearly  -> group by MONTH
  // Daily   -> no grouping
  const groupedTransactions = useMemo(() => {
    if (!selectedPeriodTransactions.length) return [];
    // DAILY
    // One selected day, so no additional grouping required.
    if (filterMode === 'daily') {
      return [
        {
          key: selectedPeriod,
          label: formatPeriodLabel(selectedPeriod),
          transactions: selectedPeriodTransactions,
        },
      ];
    }
    const groups = {};
    selectedPeriodTransactions.forEach((transaction) => {
      if (!transaction.date) return;
      const rawDate = String(transaction.date).trim();
      const normalizedDate = rawDate.includes('T')
        ? rawDate
        : rawDate.replace(' ', 'T');
      const date = new Date(normalizedDate);
      if (isNaN(date.getTime())) return;
      const year = date.getFullYear();
      const month = date.getMonth();
      const day = date.getDate();
      let key;
      let label;
      // WEEKLY → GROUP BY DAY
      if (filterMode === 'weekly') {
        key =
          `${year}-${String(month + 1).padStart(2, '0')}-` +
          `${String(day).padStart(2, '0')}`;

        label = date.toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        });
      }
      // MONTHLY → GROUP BY WEEK
      else if (filterMode === 'monthly') {
        // MONTHLY → GROUP BY CALENDAR WEEK
        // Calendar week = Sunday -> Saturday.
        // The first week starts from the 1st of the month and ends on the first Saturday.
        // This MUST match the Weekly period selector above.
        const firstDayOfMonth = new Date(year, month, 1);
        const firstDayWeekday = firstDayOfMonth.getDay();
        const lastDayOfMonth =
          new Date(
            year,
            month + 1,
            0
          ).getDate();
        let weekStartDay;
        let weekEndDay;
        let weekNumber;
        if (day <= (
          1 +
          ((6 - firstDayWeekday + 7) % 7)
        )) {
          // First partial/full week.
          weekNumber = 1;
          weekStartDay = 1;
          weekEndDay =
            Math.min(
              1 +
              ((6 - firstDayWeekday + 7) % 7),
              lastDayOfMonth
            );
        } else {
          // Subsequent Sunday -> Saturday weeks.
          const firstWeekEndDay =
            1 +
            ((6 - firstDayWeekday + 7) % 7);
          const daysAfterFirstWeek = day - firstWeekEndDay - 1;
          weekNumber =
            Math.floor(
              daysAfterFirstWeek / 7
            ) + 2;
          weekStartDay =
            firstWeekEndDay + 1 +
            Math.floor(
              daysAfterFirstWeek / 7
            ) * 7;
          weekEndDay =
            Math.min(
              weekStartDay + 6,
              lastDayOfMonth
            );
        }
        key =
          `${year}-${String(
            month + 1
          ).padStart(2, '0')}-` +
          `${String(
            weekStartDay
          ).padStart(2, '0')}_` +
          `${String(
            weekEndDay
          ).padStart(2, '0')}`;

        const monthName =
          date.toLocaleDateString(
            'en-IN',
            {
              month: 'short',
            }
          );
        label =
          `Week ${weekNumber} • ` +
          `${String(
            weekStartDay
          ).padStart(2, '0')} ` +
          `${monthName} - ` +
          `${String(
            weekEndDay
          ).padStart(2, '0')} ` +
          `${monthName}`;
      }
      // YEARLY → GROUP BY MONTH
      else if (filterMode === 'yearly') {
        key = `${year}-${String(month + 1).padStart(2, '0')}`;
        label = date.toLocaleDateString('en-IN', {
          month: 'long',
          year: 'numeric',
        });
      }
      if (!key) return;
      if (!groups[key]) {
        groups[key] = {
          key,
          label,
          transactions: [],
        };
      }
      groups[key].transactions.push(transaction);
    });
    // Newest group first
    return Object.values(groups).sort((a, b) =>
      b.key.localeCompare(a.key)
    );
  }, [
    selectedPeriodTransactions,
    filterMode,
    selectedPeriod,
    formatPeriodLabel,
  ]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ padding: Spacing.xs, paddingBottom: 120 }}>
        {/* MODE SELECTOR */}
        <View style={styles.tabContainer}>
          {['daily', 'weekly', 'monthly', 'yearly'].map((m) => {
            const isSelected = filterMode === m;
            return (
              <Chip
                key={m}
                mode="outlined"
                selected={false}
                onPress={() => {
                  if (filterMode === m) return;
                  setIsFetching(true);
                  setTransactions([]);
                  setTimeout(() => {
                    setFilterMode(m);
                    const now = new Date();
                    const currentYear = now.getFullYear();
                    const currentMonth = now.getMonth();
                    if (m === 'monthly') {
                      setSelectedPeriod(`${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`);
                    } else if (m === 'daily') {
                      setSelectedPeriod(`${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`);
                    } else if (m === 'yearly') {
                      setSelectedPeriod(String(currentYear));
                    } else {
                      setSelectedPeriod(null);
                    }
                  }, 0);
                }}
                style={[
                  styles.chip,
                  isSelected && {
                    borderColor: Colors.primary,
                    backgroundColor: '#e6f7ff',
                  },
                ]}
                textStyle={[
                  styles.chipText,
                  isSelected && {
                    color: Colors.primary,
                    fontWeight: '600',
                  },
                ]}
              >
                {m.charAt(0).toUpperCase() + m.slice(1)}
              </Chip>
            );
          })}
        </View>

        {/* PERIOD SELECTOR */}
        {allPeriods.length > 0 && (
          <View style={styles.periodSelectorWrapper}>
            <ScrollView
              ref={periodScrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.periodSelectorContainer}
              contentContainerStyle={styles.periodSelectorContent}
              onLayout={(event) => {
                periodScrollWidth.current = event.nativeEvent.layout.width;
                // Focus selected month after the ScrollView has received its actual width.
                if (selectedPeriod) {
                  requestAnimationFrame(() => {
                    focusSelectedPeriod(selectedPeriod);
                  });
                }
              }}
            >
              {allPeriods.map((p) => {
                const isSelected = selectedPeriod === p;
                return (
                  <TouchableOpacity
                    key={p}
                    activeOpacity={0.75}
                    onLayout={(event) => {
                      const {
                        x,
                        width,
                      } = event.nativeEvent.layout;

                      periodChipPositions.current[p] = {
                        x,
                        width,
                      };

                      // If this is the selected month, focus it after its position is known.
                      if (isSelected) {
                        requestAnimationFrame(() => {
                          focusSelectedPeriod(p);
                        });
                      }
                    }}
                    onPress={() => {
                      if (selectedPeriod === p) return;
                      setIsFetching(true);
                      setTransactions([]);
                      setTimeout(() => {
                        setSelectedPeriod(p);
                        // Immediately focus the selected period.
                        requestAnimationFrame(() => {
                          focusSelectedPeriod(p);
                        });
                      }, 0);
                    }}
                    style={[
                      styles.periodChip,
                      isSelected &&
                      styles.periodChipSelected,
                    ]}
                  >
                    <Text
                      style={[
                        styles.periodChipText,
                        isSelected &&
                        styles.periodChipTextSelected,
                      ]}
                    >
                      {formatPeriodLabel(p)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}

        {isFetching ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 50 }}>
            <ActivityIndicator size="large" color={Colors.primary} />
            <Text style={{ marginTop: 12, color: Colors.muted, fontWeight: '600' }}>Loading data...</Text>
          </View>
        ) : (
          <>
            {/* SPEND SUMMARY CARD */}
            <Card>
              <Text
                style={{
                  fontWeight: '800',
                  marginBottom: 8,
                  fontSize: 16,
                  color: '#2F7355',
                }}
              >
                Spend Areas {selectedPeriod ? `(${formatPeriodLabel(selectedPeriod)})` : ''}
              </Text>

              {topCategories.length ? (
                <View
                  style={{
                    alignItems: 'center',
                    width: '100%',
                    marginBottom: 8,
                    marginTop: 2,
                  }}
                >
                  <CategoryDonut data={topCategories} categoriesMap={categoriesMap} />
                </View>
              ) : (
                <Text style={{ color: Colors.muted, marginVertical: 20, textAlign: 'center' }}>No spend data for this period</Text>
              )}

              {topCategories.map(c => {
                const cat = categoriesMap[c.category_id] || categoriesMap[Number(c.category_id)] || {};
                const color = cat.color || '#4B7CF3';
                const icon = cat.icon || 'tag';
                const amount = Number(c.amount || 0);
                const percent = totalSpend > 0 ? (amount / totalSpend) * 100 : 0;
                const isTargetCategory = String(params.categoryId) === String(c.category_id);
                return (
                  <TouchableOpacity
                    key={c.category_id}
                    activeOpacity={0.88}
                    onPress={() =>
                      navigation.navigate('CategoriesDetails', {
                        categoryId: c.category_id,
                        categoryName: c.category_name,
                        mode: filterMode,
                        periodLabel: selectedPeriod,
                      })
                    }
                  >
                    <View
                      style={[
                        styles.categoryRowContainer,
                        isTargetCategory && styles.highlightCategoryRow,
                      ]}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          width: '100%',
                        }}
                      >
                        {/* LEFT — 15% Category Icon */}
                        <View
                          style={{
                            width: '15%',
                            alignItems: 'flex-start',
                            justifyContent: 'center',
                          }}
                        >
                          <View
                            style={{
                              width: 42,
                              height: 42,
                              borderRadius: 14,
                              backgroundColor: color,
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <MaterialCommunityIcons
                              name={icon}
                              size={21}
                              color="#FFFFFF"
                            />
                          </View>
                        </View>

                        {/*  MIDDLE — 60%  */}
                        <View
                          style={{
                            width: '60%',
                            paddingHorizontal: 5,
                            minWidth: 0,
                          }}
                        >
                          {/* Category */}
                          <Text
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            style={{
                              fontSize: 14,
                              fontWeight: '800',
                              color: '#2F7355',
                              marginBottom: 3,
                            }}
                          >
                            {c.category_name}
                          </Text>

                          {/* Amount */}
                          <Text
                            numberOfLines={1}
                            style={{
                              fontSize: 11,
                              fontWeight: '600',
                              color: '#718078',
                              marginBottom: 7,
                            }}
                          >
                            ₹{amount.toLocaleString('en-IN')}
                          </Text>
                          {/* Progress */}
                          <View
                            style={{
                              width: '100%',
                              height: 7,
                              backgroundColor: '#DCEDE4',
                              borderRadius: 10,
                              overflow: 'hidden',
                            }}
                          >
                            <View
                              style={{
                                width: `${Math.min(
                                  100,
                                  Math.max(0, percent)
                                )}%`,
                                height: '100%',
                                backgroundColor: '#3F8F6B',
                                borderRadius: 10,
                              }}
                            />
                          </View>
                        </View>
                        {/* RIGHT — 25% Percentage */}
                        <View
                          style={{
                            width: '25%',
                            alignItems: 'flex-end',
                            justifyContent: 'center',
                            paddingLeft: 5,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 18,
                              fontWeight: '900',
                              color: '#3F8F6B',
                              letterSpacing: -0.4,
                            }}
                          >
                            {Math.round(percent)}%
                          </Text>

                          <Text
                            style={{
                              fontSize: 10,
                              fontWeight: '600',
                              color: '#718078',
                              marginTop: 3,
                              textAlign: 'right',
                            }}
                          >
                            of total spend
                          </Text>
                        </View>

                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </Card>

            {/* SELECTED PERIOD TRANSACTIONS */}
            <View style={styles.transactionsSection}>
              {/* SECTION HEADER */}
              <View style={styles.transactionsHeader}>
                <View>
                  <Text style={[styles.transactionsTitle, { color: isDarkMode ? "#6EE7B7" : "#2F7355" }]}>
                    Transactions
                  </Text>

                  <Text style={[styles.transactionsSubtitle, { color: isDarkMode ? "#9CA3AF" : "#718078" }]}>
                    {selectedPeriod
                      ? `${formatPeriodLabel(selectedPeriod)} • ${selectedPeriodTransactions.length
                      } ${selectedPeriodTransactions.length === 1
                        ? 'transaction'
                        : 'transactions'
                      }`
                      : 'Selected period'}
                  </Text>
                </View>

                <View style={[styles.transactionCountBadge, { backgroundColor: isDarkMode ? "#1e293b" : "#E6F2EC" }]}>
                  <Text style={styles.transactionCountText}>
                    {selectedPeriodTransactions.length}
                  </Text>
                </View>
              </View>

              {selectedPeriodTransactions.length === 0 ? (

                /* EMPTY */
                <View style={styles.emptyTransactions}>
                  <View style={styles.emptyTransactionsIcon}>
                    <MaterialCommunityIcons
                      name="clipboard-text-outline"
                      size={36}
                      color="#AEB4BC"
                    />
                  </View>
                  <Text style={[styles.emptyTransactionsTitle, { color: theme.textPrimary }]}>
                    No transactions yet
                  </Text>
                  <Text style={[styles.emptyTransactionsText, { color: theme.textSecondary }]}>
                    No expenses found for this period
                  </Text>
                </View>
              ) : (
                /* GROUPED TRANSACTION CARDS */
                groupedTransactions.map((group, groupIndex) => (
                  <View
                    key={group.key}
                    style={{
                      marginBottom:
                        groupIndex === groupedTransactions.length - 1
                          ? 4
                          : 14,
                    }}
                  >
                    {/* GROUP HEADER */}
                    {filterMode !== 'daily' && (
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          marginBottom: 8,
                          paddingHorizontal: 3,
                        }}
                      >
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            flex: 1,
                          }}
                        >
                          <View
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: 4,
                              backgroundColor: '#3F8F6B',
                              marginRight: 7,
                            }}
                          />

                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: '800',
                              color: '#486356',
                              letterSpacing: -0.1,
                            }}
                          >
                            {group.label}
                          </Text>
                        </View>
                        {/* GROUP TRANSACTION COUNT */}
                        <View
                          style={{
                            backgroundColor: '#EAF4EE',
                            borderRadius: 10,
                            paddingHorizontal: 7,
                            paddingVertical: 3,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 9,
                              fontWeight: '800',
                              color: '#3F8F6B',
                            }}
                          >
                            {group.transactions.length}
                          </Text>
                        </View>
                      </View>
                    )}
                    {/* TRANSACTIONS INSIDE GROUP */}
                    {group.transactions.map((item, index) => {
                      const category = categoriesMap[item.category_id] || {};
                      const amountColor = '#E35D6A';
                      const prefix = '-';
                      const accentColor = '#E35D6A';
                      const iconColor = category.color || accentColor;
                      const rawTransactionDate = String(item.date || '').trim();
                      const normalizedTransactionDate = rawTransactionDate.includes('T')
                        ? rawTransactionDate
                        : rawTransactionDate.replace(' ', 'T');
                      const transactionDate = new Date(normalizedTransactionDate);
                      const dateText = !isNaN(transactionDate.getTime())
                        ? transactionDate.toLocaleDateString(
                          'en-IN',
                          {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          }
                        )
                        : rawTransactionDate;
                      const timeText = !isNaN(transactionDate.getTime())
                        ? transactionDate.toLocaleTimeString(
                          'en-IN',
                          {
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          }
                        )
                        : '';
                      const isLast = index === group.transactions.length - 1;
                      return (
                        <TouchableOpacity
                          key={String(item.id)}
                          activeOpacity={0.88}
                          onPress={() =>
                            navigation.navigate(
                              'TransactionAdd',
                              {
                                isEdit: true,
                                transaction: item,
                              }
                            )
                          }
                          style={{
                            marginBottom: isLast ? 8 : 8,
                          }}
                        >

                          {/*  EXISTING TRANSACTION CARD */}
                          <View
                            style={{
                              backgroundColor: '#FFFFFF',
                              borderRadius: 17,
                              overflow: 'hidden',

                              shadowColor: '#000',
                              shadowOffset: {
                                width: 0,
                                height: 3,
                              },
                              shadowOpacity: 0.06,
                              shadowRadius: 8,
                              elevation: 2,
                            }}
                          >
                            {/* LEFT ACCENT */}
                            <View
                              style={{
                                position: 'absolute',
                                left: 0,
                                top: 0,
                                bottom: 0,
                                width: 4,
                                backgroundColor:
                                  accentColor,
                              }}
                            />

                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                minHeight: 82,
                                paddingLeft: 15,
                                paddingRight: 12,
                                paddingVertical: 12,
                              }}
                            >
                              {/* CATEGORY ICON */}
                              <View
                                style={{
                                  width: 50,
                                  height: 50,
                                  borderRadius: 16,
                                  backgroundColor:
                                    iconColor,
                                  justifyContent: 'center',
                                  alignItems: 'center',
                                  marginRight: 12,

                                  shadowColor: iconColor,
                                  shadowOffset: {
                                    width: 0,
                                    height: 3,
                                  },
                                  shadowOpacity: 0.22,
                                  shadowRadius: 6,
                                  elevation: 3,
                                }}
                              >
                                <MaterialCommunityIcons
                                  name={
                                    category.icon ||
                                    'arrow-up-circle-outline'
                                  }
                                  size={23}
                                  color="#FFFFFF"
                                />
                              </View>
                              {/* MIDDLE DETAILS */}
                              <View
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  justifyContent: 'center',
                                  paddingRight: 8,
                                }}
                              >
                                {/* NOTES */}
                                <Text
                                  numberOfLines={2}
                                  ellipsizeMode="tail"
                                  style={{
                                    fontSize: 15,
                                    lineHeight: 19,
                                    fontWeight: '800',
                                    color: Colors.text,
                                    letterSpacing: -0.15,
                                  }}
                                >
                                  {item.notes || 'No notes'}
                                </Text>
                                {/* SOURCE */}
                                <View
                                  style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    marginTop: 6,
                                    minWidth: 0,
                                  }}
                                >
                                  <Text
                                    numberOfLines={1}
                                    ellipsizeMode="tail"
                                    style={{
                                      flex: 1,
                                      minWidth: 0,
                                      color: '#9299A3',
                                      fontSize: 11,
                                      lineHeight: 14,
                                      fontWeight: '600',
                                    }}
                                  >
                                    {sourcesMap[
                                      String(item.source_id)
                                    ]?.name ||
                                      item.source_name ||
                                      item.source?.name ||
                                      'No source'}
                                  </Text>
                                </View>
                              </View>
                              {/* RIGHT AMOUNT COLUMN */}
                              <View
                                style={{
                                  width: 90,
                                  flexShrink: 0,
                                  alignItems: 'flex-end',
                                  justifyContent: 'center',
                                }}
                              >
                                {/* AMOUNT */}
                                <Text
                                  numberOfLines={1}
                                  adjustsFontSizeToFit
                                  minimumFontScale={0.75}
                                  style={{
                                    width: '100%',
                                    textAlign: 'right',
                                    fontSize: 15,
                                    fontWeight: '900',
                                    color:
                                      item.is_counted === 0
                                        ? '#9CA3AF'
                                        : amountColor,
                                    letterSpacing: -0.35,
                                    textDecorationLine:
                                      item.is_counted === 0
                                        ? 'line-through'
                                        : 'none',
                                  }}
                                >
                                  {prefix}₹
                                  {Number(
                                    item.amount || 0
                                  ).toFixed(2)}
                                </Text>
                                {/* NOT COUNTED */}
                                {item.is_counted === 0 && (
                                  <View
                                    style={{
                                      backgroundColor:
                                        '#F3F4F6',
                                      borderRadius: 4,
                                      paddingHorizontal: 6,
                                      paddingVertical: 2,
                                      marginTop: 3,
                                      alignSelf: 'flex-end',
                                    }}
                                  >
                                    <Text
                                      style={{
                                        fontSize: 9,
                                        color: '#9CA3AF',
                                        fontWeight: '700',
                                        letterSpacing: 0.3,
                                      }}
                                    >
                                      NOT SPEND
                                    </Text>
                                  </View>
                                )}
                                {/* TRANSACTION DATE + TIME */}
                                <View
                                  style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    justifyContent: 'flex-end',
                                    marginTop: 6,
                                    minHeight: 15,
                                  }}
                                >
                                  <Text
                                    style={{
                                      color: '#A3A9B2',
                                      fontSize: 10,
                                      fontWeight: '600',
                                      marginLeft: 3,
                                    }}
                                    numberOfLines={1}
                                  >
                                    {dateText}
                                    {timeText
                                      ? ` • ${timeText}`
                                      : ''}
                                  </Text>
                                </View>

                              </View>
                            </View>
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>
      <PageLoader visible={loaderVisible} />
    </View>
  );
}

const styles = StyleSheet.create({
  tabContainer: {
    flexDirection: 'row',
    width: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  chip: {
    flex: 1,
    minWidth: 0,
    marginHorizontal: 0,
    justifyContent: 'center',
  },
  chipText: {
    textAlign: 'center',
    fontSize: 13,
  },
  periodSelectorWrapper: {
    marginTop: 10,
    marginBottom: 14,
  },
  periodSelectorContainer: {
    width: '100%',
  },
  periodSelectorContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 4,
    gap: 8,
  },
  periodChip: {
    height: 36,
    minWidth: 64,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#D9E1EA',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodChipSelected: {
    backgroundColor: '#3F8F6B',
    borderColor: '#3F8F6B',
  },
  periodChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text,
    textAlign: 'center',
  },
  periodChipTextSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  periodSelectorContainer: {
    width: '100%',
  },
  periodSelectorContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 4,
    gap: 8,
  },
  periodChip: {
    height: 36,
    minWidth: 64,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#D9E1EA',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodChipSelected: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  periodChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text,
    textAlign: 'center',
  },
  periodChipTextSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  categoryRowContainer: {
    marginBottom: 10,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: '#F8FCFA',
    borderWidth: 1,
    borderColor: '#E5F1EB',
  },
  highlightCategoryRow: {
    backgroundColor: '#F8FCFA',
    borderWidth: 1,
    borderColor: '#BFDCCD',
  },
  transactionsSection: {
    marginTop: 4,
  },
  transactionsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  transactionsTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#2F7355',
  },
  transactionsSubtitle: {
    fontSize: 11,
    fontWeight: '600',
    color: '#718078',
    marginTop: 3,
  },
  transactionCountBadge: {
    minWidth: 32,
    height: 32,
    paddingHorizontal: 8,
    borderRadius: 16,
    backgroundColor: '#E6F2EC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  transactionCountText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#2F7355',
  },
  emptyTransactions: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 35,
  },
  emptyTransactionsIcon: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#EEF0F3',
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyTransactionsTitle: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '700',
    marginTop: 14,
  },
  emptyTransactionsText: {
    color: Colors.muted,
    fontSize: 12,
    marginTop: 5,
    textAlign: 'center',
  },
});
