import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Platform,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import ResponsiveBottomSheet from './ResponsiveBottomSheet';
import { useTheme } from '../context/ThemeContext';
import { Colors } from './Theme';
import {
  analyzeBackupContents,
  createDefaultModuleSelection,
  findNextPendingPeriod,
  getYearSelectionState,
  toggleYearSelection,
  toggleMonthSelection,
  summarizeSelection,
} from '../utils/backupSliceUtils';

const MODULE_META = [
  { key: 'transactions', label: 'Transactions', icon: 'swap-horizontal-bold', countKey: 'totalTransactions', autoNote: false },
  { key: 'categories', label: 'Categories', icon: 'shape-outline', countKey: 'categories', autoNote: true },
  { key: 'sources', label: 'Sources', icon: 'wallet-outline', countKey: 'sources', autoNote: true },
  { key: 'smartNotepads', label: 'Smart Notepads', icon: 'notebook-edit-outline', countKey: 'smartNotepads', autoNote: false },
  { key: 'loans', label: 'Loans & EMIs', icon: 'bank-transfer', countKey: 'loans', autoNote: true },
  { key: 'bills', label: 'Bills', icon: 'receipt', countKey: 'bills', autoNote: true },
  { key: 'creditCards', label: 'Credit Cards', icon: 'credit-card-outline', countKey: 'creditCards', autoNote: true },
  { key: 'budgets', label: 'Budgets', icon: 'chart-donut', countKey: 'budgets', autoNote: false },
  { key: 'notifications', label: 'Reminders & Settings', icon: 'bell-outline', countKey: 'notifications', autoNote: false },
];

function StatusBadge({ status, dbCount, totalCount, theme }) {
  if (totalCount <= 0) return null;
  let bg = theme.activeBg;
  let fg = theme.primary;
  let icon = 'clock-outline';
  let text = 'Not Restored';

  if (status === 'synced') {
    bg = theme.successBg || '#DCFCE7';
    fg = theme.success || '#10B981';
    icon = 'check-circle';
    text = 'Synced';
  } else if (status === 'partial') {
    bg = theme.isDark ? 'rgba(245, 158, 11, 0.16)' : '#FEF3C7';
    fg = theme.warning || '#D97706';
    icon = 'progress-check';
    text = `${dbCount.toLocaleString()}/${totalCount.toLocaleString()} in DB`;
  }

  return (
    <View style={[styles.statusBadge, { backgroundColor: bg }]}>
      <MaterialCommunityIcons name={icon} size={12} color={fg} style={{ marginRight: 4 }} />
      <Text style={[styles.statusBadgeText, { color: fg }]}>{text}</Text>
    </View>
  );
}

export default function BackupSelectorModal({
  visible,
  backupData,
  dbSummary,
  onClose,
  onConfirmRestore,
}) {
  const { isDarkMode, theme } = useTheme();
  const [viewMode, setViewMode] = useState('year'); // 'year' | 'month' | 'full'
  const [periodSelection, setPeriodSelection] = useState({ years: [], months: [] });
  const [modules, setModules] = useState(createDefaultModuleSelection);
  const [restoreMode, setRestoreMode] = useState('merge'); // 'merge' | 'replace'
  const [expandedYears, setExpandedYears] = useState({});
  const [monthFilterYear, setMonthFilterYear] = useState('ALL');
  const [modulesExpanded, setModulesExpanded] = useState(false);
  const [confirmReplacePending, setConfirmReplacePending] = useState(false);
  const lastBackupRef = useRef(null);

  const analysis = useMemo(
    () => (backupData ? analyzeBackupContents(backupData, dbSummary) : null),
    [backupData, dbSummary]
  );

  // Initialize sensible selection when backup opens or re-opens after a step
  useEffect(() => {
    if (!visible) {
      setConfirmReplacePending(false);
      return;
    }
    if (!analysis) return;

    setConfirmReplacePending(false);
    const isSameBackupSession = lastBackupRef.current === backupData;
    lastBackupRef.current = backupData;

    if (analysis.years.length === 0) {
      setViewMode('full');
      setPeriodSelection({ years: [], months: [] });
      setRestoreMode('merge');
      return;
    }

    if (isSameBackupSession) {
      setRestoreMode('merge');
      if (viewMode === 'month') {
        const nextMonth = findNextPendingPeriod(analysis, 'month');
        setPeriodSelection(nextMonth ? { years: [], months: [nextMonth.key] } : { years: [], months: [] });
      } else if (viewMode === 'year') {
        const nextYear = findNextPendingPeriod(analysis, 'year');
        setPeriodSelection(nextYear ? { years: [nextYear.key], months: [] } : { years: [], months: [] });
        if (nextYear) {
          setExpandedYears((prev) => ({ ...prev, [nextYear.key]: true }));
        }
      }
      return;
    }

    const defaultModules = createDefaultModuleSelection();
    setModules(defaultModules);
    setModulesExpanded(false);
    setMonthFilterYear('ALL');

    const nextPendingYear = findNextPendingPeriod(analysis, 'year');
    const initialYear = nextPendingYear?.key || analysis.years[0]?.year;

    setViewMode('year');
    setRestoreMode('merge');
    setPeriodSelection(initialYear ? { years: [initialYear], months: [] } : { years: [], months: [] });
    setExpandedYears(initialYear ? { [initialYear]: true } : {});
  }, [visible, backupData, analysis]);

  const effectiveSelection = useMemo(() => {
    if (viewMode === 'full') {
      return {
        scope: 'all',
        years: [],
        months: [],
        modules: createDefaultModuleSelection(),
      };
    }
    return {
      scope: 'custom',
      years: periodSelection.years,
      months: periodSelection.months,
      modules: {
        ...modules,
        autoBackupSettings: modules.notifications,
      },
    };
  }, [viewMode, periodSelection, modules]);

  const summary = useMemo(() => {
    if (!backupData) return null;
    return summarizeSelection(backupData, effectiveSelection);
  }, [backupData, effectiveSelection]);

  if (!backupData || !analysis) return null;

  const isPartialTransactionRestore =
    viewMode !== 'full' &&
    summary &&
    analysis.totalTransactions > 0 &&
    summary.transactionCount < analysis.totalTransactions;

  const activeModuleCount = MODULE_META.filter((m) => modules[m.key]).length;
  const canSubmit = viewMode === 'full' || (summary && summary.totalCount > 0) || modules.notifications;

  const handleSwitchMode = (nextMode) => {
    setViewMode(nextMode);
    if (nextMode === 'full') {
      return;
    }
    setRestoreMode('merge');
    if (nextMode === 'month' && periodSelection.years.length === 0 && periodSelection.months.length === 0) {
      const nextMonth = findNextPendingPeriod(analysis, 'month');
      if (nextMonth) {
        setPeriodSelection({ years: [], months: [nextMonth.key] });
      }
    }
  };

  const handleSelectNextPending = () => {
    if (viewMode === 'month') {
      const nextMonth = findNextPendingPeriod(analysis, 'month') ||
        (analysis.flatMonths[0] ? { key: analysis.flatMonths[0].monthKey } : null);
      if (nextMonth) {
        setPeriodSelection({ years: [], months: [nextMonth.key] });
      }
      return;
    }
    const nextYear = findNextPendingPeriod(analysis, 'year') ||
      (analysis.years[0] ? { key: analysis.years[0].year } : null);
    if (nextYear) {
      setPeriodSelection({ years: [nextYear.key], months: [] });
      setExpandedYears((prev) => ({ ...prev, [nextYear.key]: true }));
    }
  };

  const handleSelectLatest3Months = () => {
    const latest = (analysis.flatMonths || []).slice(0, 3).map((m) => m.monthKey);
    setPeriodSelection({ years: [], months: latest });
  };

  const handleSelectAllYears = () => {
    setPeriodSelection({
      years: analysis.years.map((y) => y.year),
      months: [],
    });
  };

  const handleClearPeriods = () => {
    setPeriodSelection({ years: [], months: [] });
  };

  const handleToggleYearExpand = (yearKey) => {
    setExpandedYears((prev) => ({ ...prev, [yearKey]: !prev[yearKey] }));
  };

  const handleToggleModule = (key) => {
    setModules((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleOnlySmartNotepads = () => {
    setViewMode('year');
    setPeriodSelection({ years: [], months: [] });
    setRestoreMode('merge');
    setModules({
      categories: false,
      sources: false,
      creditCards: false,
      loans: false,
      bills: false,
      budgets: false,
      smartNotepads: true,
      notifications: false,
      autoBackupSettings: false,
      transactions: false,
    });
    setModulesExpanded(true);
  };

  const isMonthSelected = (monthKey, yearKey) =>
    periodSelection.years.includes(yearKey) || periodSelection.months.includes(monthKey);

  const visibleFlatMonths = monthFilterYear === 'ALL'
    ? analysis.flatMonths
    : analysis.flatMonths.filter((m) => m.year === monthFilterYear);

  const renderSelectionLabel = () => {
    if (viewMode === 'full') {
      return `Full Backup • ${analysis.totalTransactions.toLocaleString()} tx`;
    }
    const parts = [];
    if (periodSelection.years.length > 0) {
      parts.push(
        periodSelection.years.length <= 2
          ? periodSelection.years.join(', ')
          : `${periodSelection.years.length} years`
      );
    }
    if (periodSelection.months.length > 0) {
      parts.push(
        periodSelection.months.length === 1
          ? periodSelection.months[0]
          : `${periodSelection.months.length} months`
      );
    }
    if (parts.length === 0) {
      return modules.smartNotepads ? 'Modules Only' : 'Nothing Selected';
    }
    return parts.join(' + ');
  };

  const dateRangeLabel = analysis.yearRange
    ? analysis.yearRange.minYear === analysis.yearRange.maxYear
      ? analysis.yearRange.maxYear
      : `${analysis.yearRange.minYear} – ${analysis.yearRange.maxYear}`
    : 'No dated records';

  return (
    <ResponsiveBottomSheet
      visible={visible}
      onRequestClose={() => {
        if (confirmReplacePending) {
          setConfirmReplacePending(false);
          return;
        }
        onClose?.();
      }}
      maxHeightRatio={0.93}
    >
      {({ maxHeight }) => (
        <View
          style={[
            styles.sheetContainer,
            {
              maxHeight,
              backgroundColor: theme.modalBg || theme.cardBg,
              borderColor: theme.border,
            },
          ]}
        >
          {/* Sheet Handle */}
          <View style={styles.handleRow}>
            <View style={[styles.handleBar, { backgroundColor: theme.border }]} />
          </View>

          {/* Header */}
          <View style={[styles.header, { borderBottomColor: theme.borderSubtle || theme.border }]}>
            <View style={[styles.headerIconBox, { backgroundColor: theme.activeBg }]}>
              <MaterialCommunityIcons name="database-import-outline" size={22} color={Colors.primary} />
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={[styles.title, { color: theme.textPrimary }]} numberOfLines={1}>
                {backupData.fileName || 'Backup Preview & Restore'}
              </Text>
              <Text style={[styles.subtitle, { color: theme.textSecondary }]} numberOfLines={1}>
                {new Date(backupData.timestamp).toLocaleDateString()} • {analysis.totalTransactions.toLocaleString()} tx ({dateRangeLabel})
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: theme.cardBgSecondary }]}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <MaterialCommunityIcons name="close" size={20} color={theme.textSecondary} />
            </TouchableOpacity>
          </View>

          {/* Mode Tabs */}
          <View style={[styles.tabBar, { backgroundColor: theme.cardBgSecondary }]}>
            {[
              { key: 'year', label: 'By Year', icon: 'calendar-range' },
              { key: 'month', label: 'By Month', icon: 'calendar-month' },
              { key: 'full', label: 'Full Backup', icon: 'database-check' },
            ].map((tab) => {
              const active = viewMode === tab.key;
              return (
                <TouchableOpacity
                  key={tab.key}
                  onPress={() => handleSwitchMode(tab.key)}
                  style={[
                    styles.tabItem,
                    active && {
                      backgroundColor: isDarkMode ? Colors.primary : '#FFFFFF',
                      shadowColor: '#000',
                      shadowOpacity: isDarkMode ? 0.25 : 0.08,
                      shadowRadius: 4,
                      elevation: 2,
                    },
                  ]}
                  activeOpacity={0.8}
                >
                  <MaterialCommunityIcons
                    name={tab.icon}
                    size={16}
                    color={active ? (isDarkMode ? '#FFFFFF' : Colors.primary) : theme.textSecondary}
                    style={{ marginRight: 5 }}
                  />
                  <Text
                    style={[
                      styles.tabText,
                      {
                        color: active ? (isDarkMode ? '#FFFFFF' : Colors.primary) : theme.textSecondary,
                        fontWeight: active ? '700' : '600',
                      },
                    ]}
                  >
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Scrollable Body */}
          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator={true}
          >
            {/* Quick Action Strip for Year / Month */}
            {viewMode !== 'full' && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.quickStrip}
              >
                <TouchableOpacity
                  onPress={handleSelectNextPending}
                  style={[styles.quickChip, { backgroundColor: theme.activeBg, borderColor: Colors.primary + '55' }]}
                >
                  <MaterialCommunityIcons name="auto-fix" size={14} color={Colors.primary} style={{ marginRight: 5 }} />
                  <Text style={[styles.quickChipText, { color: Colors.primary }]}>
                    Next Unsynced
                  </Text>
                </TouchableOpacity>

                {viewMode === 'month' ? (
                  <TouchableOpacity
                    onPress={handleSelectLatest3Months}
                    style={[styles.quickChip, { backgroundColor: theme.cardBgSecondary, borderColor: theme.border }]}
                  >
                    <MaterialCommunityIcons name="calendar-clock" size={14} color={theme.textPrimary} style={{ marginRight: 5 }} />
                    <Text style={[styles.quickChipText, { color: theme.textPrimary }]}>Latest 3 Months</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    onPress={handleSelectAllYears}
                    style={[styles.quickChip, { backgroundColor: theme.cardBgSecondary, borderColor: theme.border }]}
                  >
                    <MaterialCommunityIcons name="select-all" size={14} color={theme.textPrimary} style={{ marginRight: 5 }} />
                    <Text style={[styles.quickChipText, { color: theme.textPrimary }]}>All Years</Text>
                  </TouchableOpacity>
                )}

                {analysis.modules.smartNotepads > 0 && (
                  <TouchableOpacity
                    onPress={handleOnlySmartNotepads}
                    style={[styles.quickChip, { backgroundColor: theme.cardBgSecondary, borderColor: theme.border }]}
                  >
                    <MaterialCommunityIcons name="notebook-outline" size={14} color={theme.textPrimary} style={{ marginRight: 5 }} />
                    <Text style={[styles.quickChipText, { color: theme.textPrimary }]}>Notepads Only</Text>
                  </TouchableOpacity>
                )}

                {(periodSelection.years.length > 0 || periodSelection.months.length > 0) && (
                  <TouchableOpacity
                    onPress={handleClearPeriods}
                    style={[styles.quickChip, { backgroundColor: 'transparent', borderColor: theme.border }]}
                  >
                    <MaterialCommunityIcons name="close-circle-outline" size={14} color={theme.textSecondary} style={{ marginRight: 4 }} />
                    <Text style={[styles.quickChipText, { color: theme.textSecondary }]}>Clear</Text>
                  </TouchableOpacity>
                )}
              </ScrollView>
            )}

            {/* VIEW 1: BY YEAR (with expandable Month Grids) */}
            {viewMode === 'year' && (
              <View style={{ gap: 10 }}>
                {analysis.years.map((yearBucket) => {
                  const selState = getYearSelectionState(periodSelection, yearBucket);
                  const isSelected = selState !== 'none';
                  const isExpanded = !!expandedYears[yearBucket.year];
                  const syncRatio = yearBucket.transactionCount > 0
                    ? Math.min(1, yearBucket.dbTransactionCount / yearBucket.transactionCount)
                    : 0;

                  const extras = [];
                  if (yearBucket.billCount > 0) extras.push(`${yearBucket.billCount} bills`);
                  if (yearBucket.budgetCount > 0) extras.push(`${yearBucket.budgetCount} budgets`);
                  if (yearBucket.loanPaymentCount > 0) extras.push(`${yearBucket.loanPaymentCount} EMIs`);
                  if (yearBucket.statementCount > 0) extras.push(`${yearBucket.statementCount} stmts`);

                  return (
                    <View
                      key={yearBucket.year}
                      style={[
                        styles.yearCard,
                        {
                          backgroundColor: isSelected
                            ? (isDarkMode ? 'rgba(75, 124, 243, 0.12)' : '#F5F8FF')
                            : (isDarkMode ? '#141C2B' : '#FFFFFF'),
                          borderColor: selState === 'all'
                            ? Colors.primary
                            : selState === 'partial'
                              ? Colors.primary + '88'
                              : theme.border,
                        },
                      ]}
                    >
                      <View style={styles.yearCardHeader}>
                        <TouchableOpacity
                          onPress={() => setPeriodSelection((prev) => toggleYearSelection(prev, yearBucket.year, analysis))}
                          style={styles.yearSelectArea}
                          activeOpacity={0.75}
                        >
                          <MaterialCommunityIcons
                            name={
                              selState === 'all'
                                ? 'checkbox-marked'
                                : selState === 'partial'
                                  ? 'minus-box'
                                  : 'checkbox-blank-outline'
                            }
                            size={24}
                            color={isSelected ? Colors.primary : theme.textMuted}
                          />
                          <View style={{ flex: 1, marginLeft: 10 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                              <Text style={[styles.yearTitle, { color: theme.textPrimary }]}>
                                {yearBucket.year}
                              </Text>
                              <StatusBadge
                                status={yearBucket.status}
                                dbCount={yearBucket.dbTransactionCount}
                                totalCount={yearBucket.transactionCount}
                                theme={theme}
                              />
                            </View>
                            <Text style={[styles.yearMeta, { color: theme.textSecondary }]}>
                              {yearBucket.transactionCount.toLocaleString()} transactions • {yearBucket.months.length} {yearBucket.months.length === 1 ? 'month' : 'months'}
                              {extras.length > 0 ? ` • ${extras.join(', ')}` : ''}
                            </Text>
                          </View>
                        </TouchableOpacity>

                        <TouchableOpacity
                          onPress={() => handleToggleYearExpand(yearBucket.year)}
                          style={[
                            styles.expandMonthsBtn,
                            {
                              backgroundColor: isExpanded ? theme.activeBg : theme.cardBgSecondary,
                              borderColor: theme.border,
                            },
                          ]}
                        >
                          <Text style={[styles.expandMonthsText, { color: isExpanded ? Colors.primary : theme.textSecondary }]}>
                            Months
                          </Text>
                          <MaterialCommunityIcons
                            name={isExpanded ? 'chevron-up' : 'chevron-down'}
                            size={16}
                            color={isExpanded ? Colors.primary : theme.textSecondary}
                          />
                        </TouchableOpacity>
                      </View>

                      {/* Sync Progress Micro-Bar */}
                      {yearBucket.transactionCount > 0 && (
                        <View style={[styles.microTrack, { backgroundColor: theme.cardBgSecondary }]}>
                          <View
                            style={[
                              styles.microFill,
                              {
                                width: `${Math.round(syncRatio * 100)}%`,
                                backgroundColor: yearBucket.status === 'synced' ? (theme.success || '#10B981') : Colors.primary,
                              },
                            ]}
                          />
                        </View>
                      )}

                      {/* Expanded Interactive Month Grid */}
                      {isExpanded && (
                        <View style={[styles.monthGrid, { borderTopColor: theme.borderSubtle || theme.border }]}>
                          {yearBucket.months.map((m) => {
                            const mSelected = isMonthSelected(m.monthKey, yearBucket.year);
                            return (
                              <TouchableOpacity
                                key={m.monthKey}
                                onPress={() =>
                                  setPeriodSelection((prev) =>
                                    toggleMonthSelection(prev, m.monthKey, yearBucket.year, analysis)
                                  )
                                }
                                style={[
                                  styles.monthTile,
                                  {
                                    backgroundColor: mSelected
                                      ? (isDarkMode ? 'rgba(75, 124, 243, 0.24)' : '#E8F0FE')
                                      : (isDarkMode ? '#1A2438' : '#F8FAFC'),
                                    borderColor: mSelected ? Colors.primary : theme.border,
                                  },
                                ]}
                                activeOpacity={0.75}
                              >
                                <View style={styles.monthTileTop}>
                                  <Text
                                    style={[
                                      styles.monthTileLabel,
                                      { color: mSelected ? Colors.primary : theme.textPrimary },
                                    ]}
                                  >
                                    {m.label}
                                  </Text>
                                  {m.status === 'synced' ? (
                                    <MaterialCommunityIcons name="check-circle" size={14} color={theme.success || '#10B981'} />
                                  ) : m.status === 'partial' ? (
                                    <View style={[styles.partialDot, { backgroundColor: theme.warning || '#F59E0B' }]} />
                                  ) : mSelected ? (
                                    <MaterialCommunityIcons name="check" size={14} color={Colors.primary} />
                                  ) : null}
                                </View>
                                <Text style={[styles.monthTileCount, { color: theme.textSecondary }]}>
                                  {m.transactionCount.toLocaleString()} tx
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            )}

            {/* VIEW 2: BY MONTH (Direct Month-by-Month Picker) */}
            {viewMode === 'month' && (
              <View>
                {/* Year Filter Chips */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, marginBottom: 10 }}
                >
                  {['ALL', ...analysis.years.map((y) => y.year)].map((yr) => {
                    const active = monthFilterYear === yr;
                    return (
                      <TouchableOpacity
                        key={yr}
                        onPress={() => setMonthFilterYear(yr)}
                        style={[
                          styles.yearFilterPill,
                          {
                            backgroundColor: active ? Colors.primary : theme.cardBgSecondary,
                            borderColor: active ? Colors.primary : theme.border,
                          },
                        ]}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '600', color: active ? '#FFFFFF' : theme.textSecondary }}>
                          {yr === 'ALL' ? 'All Years' : yr}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                <View style={{ gap: 8 }}>
                  {visibleFlatMonths.map((m) => {
                    const selected = isMonthSelected(m.monthKey, m.year);
                    return (
                      <TouchableOpacity
                        key={m.monthKey}
                        onPress={() =>
                          setPeriodSelection((prev) => toggleMonthSelection(prev, m.monthKey, m.year, analysis))
                        }
                        style={[
                          styles.flatMonthRow,
                          {
                            backgroundColor: selected
                              ? (isDarkMode ? 'rgba(75, 124, 243, 0.14)' : '#F5F8FF')
                              : (isDarkMode ? '#141C2B' : '#FFFFFF'),
                            borderColor: selected ? Colors.primary : theme.border,
                          },
                        ]}
                        activeOpacity={0.75}
                      >
                        <MaterialCommunityIcons
                          name={selected ? 'checkbox-marked' : 'checkbox-blank-outline'}
                          size={22}
                          color={selected ? Colors.primary : theme.textMuted}
                        />
                        <View style={{ flex: 1, marginLeft: 10 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Text style={[styles.flatMonthTitle, { color: theme.textPrimary }]}>
                              {m.fullLabel}
                            </Text>
                            <StatusBadge
                              status={m.status}
                              dbCount={m.dbTransactionCount}
                              totalCount={m.transactionCount}
                              theme={theme}
                            />
                          </View>
                          <Text style={[styles.yearMeta, { color: theme.textSecondary }]}>
                            {m.transactionCount.toLocaleString()} tx
                            {m.billCount > 0 ? ` • ${m.billCount} bills` : ''}
                            {m.budgetCount > 0 ? ` • ${m.budgetCount} budgets` : ''}
                            {m.loanPaymentCount > 0 ? ` • ${m.loanPaymentCount} EMIs` : ''}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}

            {/* VIEW 3: FULL BACKUP OVERVIEW */}
            {viewMode === 'full' && (
              <View style={styles.fullOverviewGrid}>
                {[
                  { label: 'Transactions', value: analysis.totalTransactions, icon: 'swap-horizontal', color: Colors.primary },
                  { label: 'Categories', value: analysis.modules.categories, icon: 'shape', color: '#10B981' },
                  { label: 'Sources', value: analysis.modules.sources, icon: 'wallet', color: '#F59E0B' },
                  { label: 'Smart Notepads', value: analysis.modules.smartNotepads, icon: 'notebook-edit', color: '#8B5CF6' },
                  { label: 'Bills', value: analysis.modules.bills, icon: 'receipt', color: '#EC4899' },
                  { label: 'Loans', value: analysis.modules.loans, icon: 'bank-transfer', color: '#0EA5E9' },
                  { label: 'Credit Cards', value: analysis.modules.creditCards, icon: 'credit-card', color: '#6366F1' },
                  { label: 'Budgets', value: analysis.modules.budgets, icon: 'chart-donut', color: '#14B8A6' },
                ].map((item) => (
                  <View
                    key={item.label}
                    style={[
                      styles.overviewCard,
                      { backgroundColor: isDarkMode ? '#141C2B' : '#F8FAFC', borderColor: theme.border },
                    ]}
                  >
                    <MaterialCommunityIcons name={item.icon} size={18} color={item.color} />
                    <Text style={[styles.overviewCount, { color: theme.textPrimary }]}>
                      {item.value.toLocaleString()}
                    </Text>
                    <Text style={[styles.overviewLabel, { color: theme.textSecondary }]}>
                      {item.label}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            {/* Collapsible Modules Strip (in Year / Month mode) */}
            {viewMode !== 'full' && (
              <View style={[styles.modulesCard, { backgroundColor: isDarkMode ? '#141C2B' : '#F8FAFC', borderColor: theme.border }]}>
                <TouchableOpacity
                  onPress={() => setModulesExpanded((prev) => !prev)}
                  style={styles.modulesHeader}
                  activeOpacity={0.75}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <MaterialCommunityIcons name="layers-outline" size={18} color={Colors.primary} />
                    <Text style={[styles.modulesHeaderText, { color: theme.textPrimary }]}>
                      Data Modules ({activeModuleCount}/{MODULE_META.length})
                    </Text>
                  </View>
                  <MaterialCommunityIcons
                    name={modulesExpanded ? 'chevron-up' : 'chevron-down'}
                    size={20}
                    color={theme.textSecondary}
                  />
                </TouchableOpacity>

                {modulesExpanded && (
                  <View style={styles.modulesChipWrap}>
                    {MODULE_META.map((mod) => {
                      const active = !!modules[mod.key];
                      const totalCount = mod.countKey === 'totalTransactions'
                        ? analysis.totalTransactions
                        : (analysis.modules[mod.countKey] || 0);
                      const hasPeriods = periodSelection.years.length > 0 || periodSelection.months.length > 0;
                      const showAutoLinked = !active && mod.autoNote && hasPeriods;

                      return (
                        <TouchableOpacity
                          key={mod.key}
                          onPress={() => handleToggleModule(mod.key)}
                          style={[
                            styles.moduleChip,
                            {
                              backgroundColor: active
                                ? theme.activeBg
                                : (isDarkMode ? '#1E293B' : '#FFFFFF'),
                              borderColor: active ? Colors.primary : theme.border,
                            },
                          ]}
                        >
                          <MaterialCommunityIcons
                            name={active ? 'check-circle' : mod.icon}
                            size={15}
                            color={active ? Colors.primary : theme.textSecondary}
                            style={{ marginRight: 5 }}
                          />
                          <Text
                            style={[
                              styles.moduleChipText,
                              { color: active ? Colors.primary : theme.textSecondary },
                            ]}
                          >
                            {mod.label} ({totalCount.toLocaleString()})
                            {showAutoLinked ? ' • Auto-link' : ''}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </View>
            )}

            {/* Partial Restore Balance Advisory */}
            {isPartialTransactionRestore && (
              <View
                style={[
                  styles.infoBanner,
                  {
                    backgroundColor: isDarkMode ? 'rgba(59, 130, 246, 0.14)' : '#EFF6FF',
                    borderColor: isDarkMode ? 'rgba(59, 130, 246, 0.3)' : '#BFDBFE',
                  },
                ]}
              >
                <MaterialCommunityIcons name="information-outline" size={16} color={Colors.primary} style={{ marginTop: 1 }} />
                <Text style={[styles.infoBannerText, { color: theme.textSecondary }]}>
                  Partial restore keeps existing data safe via Merge. Source & card balances update as you restore each period.
                </Text>
              </View>
            )}
          </ScrollView>

          {/* Sticky Footer */}
          <View
            style={[
              styles.footer,
              {
                backgroundColor: theme.modalBg || theme.cardBg,
                borderTopColor: theme.border,
              },
            ]}
          >
            <View style={styles.footerSummaryRow}>
              <Text style={[styles.footerSummaryTitle, { color: theme.textPrimary }]} numberOfLines={1}>
                {renderSelectionLabel()}
              </Text>
              {summary && (
                <Text style={[styles.footerSummaryMeta, { color: theme.textSecondary }]}>
                  {summary.transactionCount.toLocaleString()} tx • Est. {summary.estimatedLabel}
                </Text>
              )}
            </View>

            {/* Restore Mode Pills + CTA */}
            <View style={styles.footerActionRow}>
              <View style={styles.modeToggleGroup}>
                <TouchableOpacity
                  onPress={() => {
                    setConfirmReplacePending(false);
                    setRestoreMode('merge');
                  }}
                  style={[
                    styles.modePill,
                    {
                      backgroundColor: restoreMode === 'merge' ? theme.activeBg : theme.cardBgSecondary,
                      borderColor: restoreMode === 'merge' ? Colors.primary : theme.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: restoreMode === 'merge' ? Colors.primary : theme.textSecondary,
                    }}
                  >
                    Merge
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setRestoreMode('replace')}
                  style={[
                    styles.modePill,
                    {
                      backgroundColor:
                        restoreMode === 'replace'
                          ? (isDarkMode ? 'rgba(239, 68, 68, 0.18)' : '#FEE2E2')
                          : theme.cardBgSecondary,
                      borderColor: restoreMode === 'replace' ? (theme.danger || '#EF4444') : theme.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: restoreMode === 'replace' ? (theme.danger || '#EF4444') : theme.textSecondary,
                    }}
                  >
                    Replace
                  </Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                disabled={!canSubmit}
                onPress={() => {
                  if (restoreMode === 'replace') {
                    setConfirmReplacePending(true);
                    return;
                  }
                  onConfirmRestore({
                    mode: restoreMode,
                    selection: effectiveSelection,
                    selectionLabel: renderSelectionLabel(),
                    summary,
                  });
                }}
                style={[
                  styles.restoreBtn,
                  {
                    backgroundColor: !canSubmit
                      ? theme.cardBgSecondary
                      : restoreMode === 'replace'
                        ? (theme.danger || '#EF4444')
                        : Colors.primary,
                    opacity: canSubmit ? 1 : 0.6,
                  },
                ]}
                activeOpacity={0.85}
              >
                <MaterialCommunityIcons
                  name="backup-restore"
                  size={18}
                  color={canSubmit ? '#FFFFFF' : theme.textMuted}
                  style={{ marginRight: 6 }}
                />
                <Text style={[styles.restoreBtnText, { color: canSubmit ? '#FFFFFF' : theme.textMuted }]}>
                  {restoreMode === 'replace' ? 'Replace & Restore' : 'Restore Selected'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* In-sheet Confirm Replace All overlay (stays strictly above sheet on Android, iOS & Web) */}
          {confirmReplacePending && (
            <View
              style={[
                styles.confirmOverlay,
                { backgroundColor: theme.modalOverlay || 'rgba(15, 23, 42, 0.72)' },
              ]}
            >
              <View
                style={[
                  styles.confirmCard,
                  {
                    backgroundColor: theme.cardBg,
                    borderColor: theme.border,
                  },
                ]}
              >
                <View style={styles.confirmHeader}>
                  <View
                    style={[
                      styles.confirmIconBox,
                      {
                        backgroundColor: isDarkMode
                          ? 'rgba(239, 68, 68, 0.2)'
                          : '#FEE2E2',
                      },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name="alert-outline"
                      size={24}
                      color={theme.danger || '#EF4444'}
                    />
                  </View>
                  <Text style={[styles.confirmTitle, { color: theme.textPrimary }]}>
                    Confirm Replace All
                  </Text>
                </View>

                <Text style={[styles.confirmBody, { color: theme.textSecondary }]}>
                  WARNING: Replace mode will CLEAR ALL existing data on this device and restore only ({renderSelectionLabel()}). This cannot be undone.
                </Text>

                <View style={styles.confirmActions}>
                  <TouchableOpacity
                    onPress={() => setConfirmReplacePending(false)}
                    style={[
                      styles.confirmCancelBtn,
                      {
                        backgroundColor: theme.cardBgSecondary,
                        borderColor: theme.border,
                      },
                    ]}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.confirmBtnText, { color: theme.textPrimary }]}>
                      Cancel
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      setConfirmReplacePending(false);
                      onConfirmRestore({
                        mode: 'replace',
                        selection: effectiveSelection,
                        selectionLabel: renderSelectionLabel(),
                        summary,
                      });
                    }}
                    style={[
                      styles.confirmProceedBtn,
                      { backgroundColor: theme.danger || '#EF4444' },
                    ]}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.confirmBtnText, { color: '#FFFFFF' }]}>
                      Clear & Restore
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          )}
        </View>
      )}
    </ResponsiveBottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetContainer: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
    width: '100%',
    maxWidth: Platform.OS === 'web' ? 680 : '100%',
    alignSelf: 'center',
  },
  handleRow: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 4,
  },
  handleBar: {
    width: 40,
    height: 4,
    borderRadius: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  headerIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBar: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    padding: 4,
    borderRadius: 12,
  },
  tabItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 9,
  },
  tabText: {
    fontSize: 13,
  },
  bodyScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  bodyContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    gap: 12,
  },
  quickStrip: {
    gap: 8,
    paddingBottom: 4,
  },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  yearCard: {
    borderRadius: 14,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  yearCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 8,
  },
  yearSelectArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  yearTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  yearMeta: {
    fontSize: 12,
    marginTop: 3,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  expandMonthsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    gap: 4,
  },
  expandMonthsText: {
    fontSize: 12,
    fontWeight: '600',
  },
  microTrack: {
    height: 3,
    marginHorizontal: 12,
    marginBottom: 10,
    borderRadius: 2,
    overflow: 'hidden',
  },
  microFill: {
    height: '100%',
    borderRadius: 2,
  },
  monthGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 10,
    gap: 8,
    borderTopWidth: 1,
  },
  monthTile: {
    width: '31%',
    minWidth: 90,
    flexGrow: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  monthTileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  monthTileLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  monthTileCount: {
    fontSize: 11,
    marginTop: 2,
  },
  partialDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  yearFilterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  flatMonthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  flatMonthTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  fullOverviewGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  overviewCard: {
    width: '48%',
    flexGrow: 1,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 4,
  },
  overviewCount: {
    fontSize: 18,
    fontWeight: '700',
    marginTop: 2,
  },
  overviewLabel: {
    fontSize: 12,
  },
  modulesCard: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  modulesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  modulesHeaderText: {
    fontSize: 13,
    fontWeight: '700',
    marginLeft: 8,
  },
  modulesChipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 12,
  },
  moduleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 18,
    borderWidth: 1,
  },
  moduleChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    gap: 8,
  },
  infoBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 20 : 14,
    borderTopWidth: 1,
    gap: 10,
  },
  footerSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  footerSummaryTitle: {
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  footerSummaryMeta: {
    fontSize: 12,
    fontWeight: '600',
  },
  footerActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modeToggleGroup: {
    flexDirection: 'row',
    gap: 6,
  },
  modePill: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  restoreBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  restoreBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  confirmOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    zIndex: 100,
    elevation: 24,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  confirmHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  confirmIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmTitle: {
    fontSize: 18,
    fontWeight: '700',
    flex: 1,
  },
  confirmBody: {
    fontSize: 14,
    lineHeight: 20,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
  confirmCancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
  },
  confirmProceedBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  confirmBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
