import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { getStatementTransactions, updateCreditCardStatement } from '../services/creditCards';
import { useTheme } from '../context/ThemeContext';
import MuiDateTimePicker from '../components/MuiDateTimePicker';
import { formatCurrency } from '../utils/numberUtils';
import { getReadableColor, getSoftTint } from '../utils/budgetDashboardUtils';
import {
  computeStatementClosingPreview,
  deriveEndDateFromStatementDate,
  formatStatementDateLabel,
  getNextCycleStartDate,
  parseLocalDateOnly,
  parseSignedAmount,
  sanitizeDecimalInput,
  toLocalDateKey,
} from '../utils/creditCardFormUtils';

function formatSignedCurrency(amount, prefixSign = false) {
  const num = Number(amount || 0);
  if (num < 0) {
    return `-${formatCurrency(Math.abs(num))}`;
  }
  if (prefixSign && num > 0) {
    return `+${formatCurrency(num)}`;
  }
  return formatCurrency(num);
}

function getSafeButtonColor(hexColor, isDarkMode, fallback) {
  const hex = String(hexColor || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return fallback;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (isDarkMode && lum < 0.12) return fallback;
  return hexColor;
}

function extractInitialStatementFields(data) {
  const statementDate = data?.statement_date
    ? toLocalDateKey(String(data.statement_date).slice(0, 10))
    : '';
  const dueDate = data?.due_date
    ? toLocalDateKey(String(data.due_date).slice(0, 10))
    : '';
  const statementStart = data?.statement_start
    ? toLocalDateKey(String(data.statement_start).slice(0, 10))
    : '';
  const statementEnd = data?.statement_end
    ? toLocalDateKey(String(data.statement_end).slice(0, 10))
    : deriveEndDateFromStatementDate(statementDate);
  return { statementDate, dueDate, statementStart, statementEnd };
}

export default function CreditCardStatementEditScreen({ route, navigation }) {
  const { isDarkMode, theme } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { editData } = route?.params || {};

  const parsedInitialOpening = Number(editData?.opening_balance ?? 0);
  const safeInitialOpening = Number.isFinite(parsedInitialOpening) ? parsedInitialOpening : 0;

  const initialDates = extractInitialStatementFields(editData);
  const initialStartDate = initialDates.statementStart;
  const initialEndDate = initialDates.statementEnd;

  const [statementDate, setStatementDate] = useState(initialDates.statementDate);
  const [dueDate, setDueDate] = useState(initialDates.dueDate);
  const [statementStart, setStatementStart] = useState(initialStartDate);
  const [statementEnd, setStatementEnd] = useState(initialEndDate);
  const [activeDateField, setActiveDateField] = useState(null); // 'statement' | 'due' | 'start' | 'end' | null
  const [cardTxs, setCardTxs] = useState(null);

  const [isOpeningNegative, setIsOpeningNegative] = useState(safeInitialOpening < 0);
  const [openingBalance, setOpeningBalance] = useState(
    editData?.opening_balance != null ? String(Math.abs(safeInitialOpening)) : '0'
  );
  const [fees, setFees] = useState(editData?.fees != null ? String(editData.fees) : '0');
  const [interest, setInterest] = useState(editData?.interest != null ? String(editData.interest) : '0');
  const [refunds, setRefunds] = useState(editData?.refunds != null ? String(editData.refunds) : '0');
  const [saving, setSaving] = useState(false);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setIsKeyboardVisible(true)
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setIsKeyboardVisible(false)
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (!editData) return;
    const nextDates = extractInitialStatementFields(editData);
    if (nextDates.statementDate) setStatementDate(nextDates.statementDate);
    if (nextDates.dueDate) setDueDate(nextDates.dueDate);
    setStatementStart(nextDates.statementStart);
    setStatementEnd(nextDates.statementEnd);
    const rawOpening = Number(editData.opening_balance ?? 0);
    const finiteOpening = Number.isFinite(rawOpening) ? rawOpening : 0;
    setIsOpeningNegative(finiteOpening < 0);
    setOpeningBalance(editData.opening_balance != null ? String(Math.abs(finiteOpening)) : '0');
    setFees(editData.fees != null ? String(editData.fees) : '0');
    setInterest(editData.interest != null ? String(editData.interest) : '0');
    setRefunds(editData.refunds != null ? String(editData.refunds) : '0');
  }, [editData]);

  useEffect(() => {
    let active = true;
    if (!editData?.source_id) {
      setCardTxs(null);
      return undefined;
    }
    getStatementTransactions(editData.source_id, '1900-01-01', '2999-12-31')
      .then((rows) => {
        if (active) setCardTxs(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (active) setCardTxs(null);
      });
    return () => {
      active = false;
    };
  }, [editData?.source_id]);

  const isCompact = windowWidth < 360;
  const isCompactHeight = windowHeight < 680;
  const isTallScreen = windowHeight >= 740;

  const layout = useMemo(() => {
    const isWide = windowWidth >= 640;
    const hPad = isCompact ? 12 : 16;
    const sectionSpacing = isCompactHeight ? 8 : isTallScreen ? 14 : 11;
    const rowPadVertical = isCompactHeight ? 9 : isTallScreen ? 14 : 11;
    const heroPadVertical = isCompactHeight ? 10 : isTallScreen ? 15 : 12;
    const heroAmountSize = isCompactHeight ? 27 : isTallScreen ? 32 : 29;
    const avatarSize = isCompactHeight ? 32 : 36;
    const ctaHeight = isCompactHeight ? 45 : 50;
    const safeBottom = Math.max(insets?.bottom || 0, isCompactHeight ? 8 : 12);
    const distributeCards = !isKeyboardVisible && windowHeight >= 700 && windowHeight <= 920;

    return {
      isCompact,
      isCompactHeight,
      isWide,
      hPad,
      sectionSpacing,
      rowPadVertical,
      heroPadVertical,
      heroAmountSize,
      avatarSize,
      ctaHeight,
      safeBottom,
      distributeCards,
    };
  }, [windowWidth, windowHeight, isCompact, isCompactHeight, isTallScreen, isKeyboardVisible, insets?.bottom]);

  const palette = useMemo(() => {
    const primary = theme?.primary || '#4B7CF3';
    if (isDarkMode) {
      return {
        bg: theme?.bg || '#0B0F17',
        headerBg: theme?.headerBg || '#111827',
        headerBorder: '#1F2937',
        cardBg: theme?.cardBg || '#1E293B',
        cardBorder: theme?.cardBorder || '#334155',
        surfaceSubtle: '#131C2E',
        textPrimary: theme?.textPrimary || '#F9FAFB',
        textSecondary: theme?.textSecondary || '#94A3B8',
        textMuted: '#64748B',
        divider: '#293548',
        primary,
        primarySoft: 'rgba(75, 124, 243, 0.16)',
        primaryBorder: 'rgba(96, 165, 250, 0.35)',
        positive: '#34D399',
        positiveBg: 'rgba(16, 185, 129, 0.14)',
        negative: '#F87171',
        negativeBg: 'rgba(239, 68, 68, 0.14)',
        warning: '#FBBF24',
      };
    }

    return {
      bg: theme?.bg || '#F8FAFC',
      headerBg: theme?.headerBg || '#FFFFFF',
      headerBorder: '#F1F5F9',
      cardBg: theme?.cardBg || '#FFFFFF',
      cardBorder: theme?.cardBorder || '#E2E8F0',
      surfaceSubtle: '#F1F5F9',
      textPrimary: theme?.textPrimary || '#111827',
      textSecondary: theme?.textSecondary || '#64748B',
      textMuted: '#94A3B8',
      divider: '#F1F5F9',
      primary,
      primarySoft: '#EFF6FF',
      primaryBorder: '#BFDBFE',
      positive: '#059669',
      positiveBg: '#ECFDF5',
      negative: '#DC2626',
      negativeBg: '#FEF2F2',
      warning: '#D97706',
    };
  }, [isDarkMode, theme]);

  useLayoutEffect(() => {
    if (typeof navigation?.setOptions === 'function') {
      navigation.setOptions({
        title: 'Edit Statement',
        headerStyle: {
          backgroundColor: palette.headerBg,
          elevation: 0,
          shadowOpacity: 0,
          borderBottomWidth: 1,
          borderBottomColor: palette.headerBorder,
        },
        headerTitleStyle: {
          fontSize: 18,
          fontWeight: '700',
          color: palette.textPrimary,
        },
        headerTintColor: palette.textPrimary,
      });
    }
  }, [navigation, palette.headerBg, palette.headerBorder, palette.textPrimary]);

  const cardTint = editData?.card_color || palette.primary;
  const ctaButtonColor = getSafeButtonColor(cardTint, isDarkMode, palette.primary);
  const accentReadable = getReadableColor(cardTint, isDarkMode, palette.primary);
  const accentSoftBg = getSoftTint(cardTint, isDarkMode, palette.primarySoft);
  const accentSoftBorder = isDarkMode
    ? palette.primaryBorder
    : getSoftTint(cardTint, false, palette.primaryBorder);

  const cycleDatesChanged =
    Boolean(statementStart && initialStartDate && statementStart !== initialStartDate) ||
    Boolean(statementEnd && initialEndDate && statementEnd !== initialEndDate);

  const purchases = useMemo(() => {
    if (
      cycleDatesChanged &&
      Array.isArray(cardTxs) &&
      cardTxs.length > 0 &&
      statementStart &&
      statementEnd
    ) {
      return cardTxs.reduce((sum, tx) => {
        if (tx.type !== 'expense') return sum;
        const dKey = toLocalDateKey(tx.date) || String(tx.date || '').slice(0, 10);
        if (dKey >= statementStart && dKey <= statementEnd) {
          return sum + Number(tx.amount || 0);
        }
        return sum;
      }, 0);
    }
    return Number(editData?.purchases || 0);
  }, [cycleDatesChanged, cardTxs, statementStart, statementEnd, editData?.purchases]);

  const minimumDuePercent = Number(editData?.minimum_due_percent || 0);

  const preview = useMemo(
    () =>
      computeStatementClosingPreview({
        openingBalance,
        isOpeningNegative,
        purchases,
        fees,
        interest,
        refunds,
        minimumDuePercent,
      }),
    [openingBalance, isOpeningNegative, purchases, fees, interest, refunds, minimumDuePercent]
  );

  const originalClosing = Number(editData?.closing_balance ?? 0);
  const balanceDelta = Math.round((preview.closingBalance - originalClosing) * 100) / 100;
  const currentPayments = Number(editData?.payments || 0);
  const isBillPaid =
    Number(editData?.bill_is_paid) === 1 ||
    String(editData?.bill_status || '').toLowerCase() === 'paid' ||
    String(editData?.status || '').toLowerCase() === 'paid';
  const isSettled =
    preview.closingBalance <= 0 ||
    (currentPayments > 0 && currentPayments >= preview.closingBalance) ||
    (isBillPaid && Math.abs(balanceDelta) < 0.01);

  const periodRangeText = useMemo(() => {
    const startLabel = formatStatementDateLabel(statementStart);
    const endLabel = formatStatementDateLabel(statementEnd);
    if (startLabel && endLabel) return `${startLabel} – ${endLabel}`;
    return editData?.card_name ? 'Manual Statement Adjustment' : 'Statement Preview';
  }, [statementStart, statementEnd, editData?.card_name]);

  const nextCycleStartLabel = useMemo(() => {
    const nextStart = getNextCycleStartDate(statementEnd);
    return nextStart ? formatStatementDateLabel(nextStart) : '';
  }, [statementEnd]);

  const breakdownRows = useMemo(
    () => [
      [
        {
          key: 'opening',
          label: 'Opening Balance',
          value: formatSignedCurrency(preview.opening),
          color: preview.opening < 0 ? palette.positive : palette.textPrimary,
        },
        {
          key: 'purchases',
          label: 'Purchases & Debits',
          value: formatSignedCurrency(preview.purchases, true),
          color: palette.textPrimary,
        },
      ],
      [
        {
          key: 'feesInt',
          label: 'Fees & Interest',
          value: formatSignedCurrency(preview.feesAndInterest, true),
          color: preview.feesAndInterest > 0 ? palette.negative : palette.textPrimary,
        },
        {
          key: 'refunds',
          label: 'Refunds',
          value: preview.refunds > 0 ? `-${formatCurrency(preview.refunds)}` : formatCurrency(0),
          color: preview.refunds > 0 ? palette.positive : palette.textPrimary,
        },
      ],
    ],
    [preview, palette]
  );

  const activePickerInitialDate = useMemo(() => {
    const key =
      activeDateField === 'due'
        ? dueDate
        : activeDateField === 'start'
          ? statementStart
          : activeDateField === 'end'
            ? statementEnd
            : statementDate;
    return parseLocalDateOnly(key) || new Date();
  }, [activeDateField, dueDate, statementStart, statementEnd, statementDate]);

  const handleOpeningBalanceChange = (text) => {
    const raw = String(text ?? '');
    if (raw.includes('-')) {
      setIsOpeningNegative(raw.trim().startsWith('-') ? true : !isOpeningNegative);
    }
    setOpeningBalance(sanitizeDecimalInput(raw));
  };

  const openDatePicker = (field) => {
    if (saving) return;
    Keyboard.dismiss();
    setActiveDateField(field);
  };

  async function handleSave() {
    if (saving) return;
    if (statementStart && statementEnd && statementStart > statementEnd) {
      Alert.alert(
        'Invalid Cycle Dates',
        'Cycle start date cannot be after cycle end date.'
      );
      return;
    }
    Keyboard.dismiss();
    setSaving(true);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    try {
      const payload = {
        opening_balance: parseSignedAmount(openingBalance, isOpeningNegative),
        fees: Math.max(0, parseSignedAmount(fees, false)),
        interest: Math.max(0, parseSignedAmount(interest, false)),
        refunds: Math.max(0, parseSignedAmount(refunds, false)),
        statement_start: statementStart || undefined,
        statement_end: statementEnd || undefined,
        statement_date: statementDate || undefined,
        due_date: dueDate || undefined,
      };

      if (editData && editData.id) {
        await updateCreditCardStatement(editData.id, payload);
      }
      navigation.goBack();
    } catch (error) {
      console.error('Error saving statement details:', error);
      Alert.alert(
        'Error',
        error?.message || 'Failed to save statement details. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  }

  const avatarDim = {
    width: layout.avatarSize,
    height: layout.avatarSize,
    borderRadius: layout.avatarSize / 2,
  };

  const dateRows = [
    [
      {
        key: 'statement',
        label: 'STATEMENT DATE',
        value: statementDate,
        icon: 'calendar-month-outline',
      },
      {
        key: 'due',
        label: 'DUE DATE',
        value: dueDate,
        icon: 'calendar-clock-outline',
      },
    ],
    [
      {
        key: 'start',
        label: 'CYCLE START',
        value: statementStart,
        icon: 'calendar-start',
      },
      {
        key: 'end',
        label: 'CYCLE END',
        value: statementEnd,
        icon: 'calendar-end',
      },
    ],
  ];

  const feeInterestFields = [
    {
      key: 'fees',
      label: 'FEES',
      value: fees,
      onChange: (v) => setFees(sanitizeDecimalInput(v)),
      returnKeyType: 'next',
    },
    {
      key: 'interest',
      label: 'INTEREST',
      value: interest,
      onChange: (v) => setInterest(sanitizeDecimalInput(v)),
      returnKeyType: 'next',
    },
  ];

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View
        pointerEvents={saving ? 'none' : 'auto'}
        style={[styles.container, { opacity: saving ? 0.65 : 1 }]}
      >
        <ScrollView
          style={styles.container}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          bounces={false}
          contentContainerStyle={[
            styles.scrollBody,
            {
              paddingHorizontal: layout.hPad,
              paddingTop: layout.distributeCards ? 8 : layout.isCompactHeight ? 10 : 14,
              paddingBottom: layout.distributeCards ? 8 : 14,
              justifyContent: layout.distributeCards ? 'space-evenly' : 'flex-start',
            },
            layout.isWide && styles.wideContainer,
          ]}
        >
          {/* 1. LIVE STATEMENT BALANCE HERO + 2x2 READABLE CALCULATION GRID */}
          <View
            style={[
              styles.heroAmountCard,
              {
                backgroundColor: accentSoftBg,
                borderColor: accentSoftBorder,
                paddingVertical: layout.heroPadVertical,
                marginBottom: layout.distributeCards ? 0 : layout.sectionSpacing,
              },
              !isDarkMode && styles.cardShadowLight,
            ]}
          >
            <View style={styles.heroHeaderRow}>
              <View style={styles.heroTitleLeft}>
                <MaterialCommunityIcons
                  name="file-document-edit-outline"
                  size={15}
                  color={accentReadable}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.heroEyebrow, { color: accentReadable }]}
                >
                  {editData?.card_name
                    ? `${String(editData.card_name).toUpperCase()} · STATEMENT`
                    : 'NEW STATEMENT BALANCE'}
                </Text>
              </View>

              <View style={styles.heroBadgesRight}>
                {Math.abs(balanceDelta) >= 0.01 && (
                  <View
                    style={[
                      styles.deltaPill,
                      {
                        backgroundColor: palette.cardBg,
                        borderColor: palette.cardBorder,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.deltaPillText,
                        { color: balanceDelta > 0 ? palette.warning : palette.positive },
                      ]}
                    >
                      {balanceDelta > 0
                        ? `+${formatCurrency(balanceDelta)}`
                        : `-${formatCurrency(Math.abs(balanceDelta))}`}
                    </Text>
                  </View>
                )}

                <View
                  style={[
                    styles.statusPill,
                    {
                      backgroundColor: isSettled ? palette.positiveBg : palette.cardBg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      { color: isSettled ? palette.positive : accentReadable },
                    ]}
                  >
                    {isSettled ? 'PAID' : 'DUE'}
                  </Text>
                </View>
              </View>
            </View>

            {/* Line 1: Full-width Statement Balance */}
            <View style={styles.heroAmountLine}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
                style={[
                  styles.heroBalanceText,
                  {
                    fontSize: layout.heroAmountSize,
                    color: accentReadable,
                  },
                ]}
              >
                {formatCurrency(preview.closingBalance)}
              </Text>
            </View>

            {/* Line 2: Full-width Billing Period & Minimum Due */}
            <View style={styles.heroSubRow}>
              <View style={styles.heroPeriodWrap}>
                <MaterialCommunityIcons
                  name="calendar-range"
                  size={13}
                  color={palette.textSecondary}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.heroPeriodText, { color: palette.textSecondary }]}
                >
                  {periodRangeText}
                </Text>
              </View>

              {preview.minimumDue > 0 && (
                <Text
                  numberOfLines={1}
                  style={[styles.heroSubValue, { color: palette.textPrimary }]}
                >
                  Min Due {formatCurrency(preview.minimumDue)}
                </Text>
              )}
            </View>

            {/* 2x2 Breakdown Grid — full space for every label & amount */}
            <View
              style={[
                styles.overviewCard,
                {
                  backgroundColor: palette.cardBg,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              {breakdownRows.map((rowPair, rowIdx) => (
                <React.Fragment key={`row-${rowIdx}`}>
                  {rowIdx > 0 && (
                    <View style={[styles.overviewGridHDivider, { backgroundColor: palette.divider }]} />
                  )}
                  <View style={styles.overviewGridRow}>
                    {rowPair.map((col, colIdx) => (
                      <React.Fragment key={col.key}>
                        {colIdx > 0 && (
                          <View style={[styles.kpiDivider, { backgroundColor: palette.divider }]} />
                        )}
                        <View style={styles.overviewGridCell}>
                          <Text
                            numberOfLines={1}
                            style={[styles.overviewKpiLabel, { color: palette.textSecondary }]}
                          >
                            {col.label}
                          </Text>
                          <Text
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.8}
                            style={[styles.overviewKpiValue, { color: col.color }]}
                          >
                            {col.value}
                          </Text>
                        </View>
                      </React.Fragment>
                    ))}
                  </View>
                </React.Fragment>
              ))}
            </View>
          </View>

          {/* 2. BILLING DATES CARD (2 rows x 2 columns: Statement/Due & Cycle Start/End) */}
          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: palette.cardBorder,
                marginBottom: layout.distributeCards ? 0 : layout.sectionSpacing,
              },
              !isDarkMode && styles.cardShadowLight,
            ]}
          >
            {dateRows.map((pair, rowIdx) => (
              <React.Fragment key={`date-row-${rowIdx}`}>
                {rowIdx > 0 && (
                  <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />
                )}
                <View style={styles.splitRow}>
                  {pair.map((df, colIdx) => {
                    const formatted = formatStatementDateLabel(df.value);
                    return (
                      <React.Fragment key={df.key}>
                        {colIdx > 0 && (
                          <View
                            style={[styles.verticalDivider, { backgroundColor: palette.divider }]}
                          />
                        )}
                        <TouchableOpacity
                          activeOpacity={0.75}
                          disabled={saving}
                          onPress={() => openDatePicker(df.key)}
                          style={[
                            styles.splitCell,
                            { paddingVertical: layout.isCompactHeight ? 8 : 10 },
                          ]}
                        >
                          <View style={styles.dateLabelRow}>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.fieldLabel,
                                { color: palette.textSecondary, marginBottom: 0 },
                              ]}
                            >
                              {df.label}
                            </Text>
                            <MaterialCommunityIcons
                              name="pencil-outline"
                              size={13}
                              color={accentReadable}
                            />
                          </View>
                          <View style={styles.datePickValueRow}>
                            <MaterialCommunityIcons
                              name={df.icon}
                              size={15}
                              color={accentReadable}
                            />
                            <Text
                              numberOfLines={1}
                              adjustsFontSizeToFit
                              minimumFontScale={0.85}
                              style={[
                                styles.dateGridValueText,
                                {
                                  color: formatted ? palette.textPrimary : palette.textMuted,
                                },
                              ]}
                            >
                              {formatted || 'Select Date'}
                            </Text>
                          </View>
                        </TouchableOpacity>
                      </React.Fragment>
                    );
                  })}
                </View>
              </React.Fragment>
            ))}

            {Boolean(nextCycleStartLabel) && (
              <View
                style={[
                  styles.nextCycleHintBar,
                  {
                    backgroundColor: palette.surfaceSubtle,
                    borderTopColor: palette.divider,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name="calendar-arrow-right"
                  size={14}
                  color={accentReadable}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.nextCycleHintText, { color: palette.textSecondary }]}
                >
                  Next cycle starts on{' '}
                  <Text style={{ color: palette.textPrimary, fontWeight: '700' }}>
                    {nextCycleStartLabel}
                  </Text>
                </Text>
              </View>
            )}
          </View>

          {/* 3. STATEMENT ADJUSTMENTS CARD */}
          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: palette.cardBorder,
              },
              !isDarkMode && styles.cardShadowLight,
            ]}
          >
            {/* Opening Balance */}
            <View style={[styles.singleRowPad, { paddingVertical: layout.rowPadVertical }]}>
              <View
                style={[
                  styles.rowAvatar,
                  avatarDim,
                  {
                    backgroundColor: isOpeningNegative ? palette.positiveBg : accentSoftBg,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name="scale-balance"
                  size={18}
                  color={isOpeningNegative ? palette.positive : accentReadable}
                />
              </View>

              <View style={styles.rowContent}>
                <View style={styles.labelWithBadgeRow}>
                  <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                    OPENING BALANCE
                  </Text>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    disabled={saving}
                    onPress={() => {
                      Keyboard.dismiss();
                      setIsOpeningNegative((prev) => !prev);
                    }}
                    style={[
                      styles.signTogglePill,
                      {
                        backgroundColor: palette.surfaceSubtle,
                        borderColor: isOpeningNegative ? palette.positive : palette.cardBorder,
                      },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={isOpeningNegative ? 'minus-circle-outline' : 'plus-circle-outline'}
                      size={13}
                      color={isOpeningNegative ? palette.positive : palette.textSecondary}
                    />
                    <Text
                      style={[
                        styles.signToggleText,
                        { color: isOpeningNegative ? palette.positive : palette.textSecondary },
                      ]}
                    >
                      {isOpeningNegative ? 'Credit (-)' : 'Debit (+)'}
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.inlineInputRow}>
                  <Text
                    style={[
                      styles.currencyAffix,
                      { color: isOpeningNegative ? palette.positive : palette.textSecondary },
                    ]}
                  >
                    {isOpeningNegative ? '-₹' : '₹'}
                  </Text>
                  <TextInput
                    value={openingBalance}
                    onChangeText={handleOpeningBalanceChange}
                    placeholder="0.00"
                    placeholderTextColor={palette.textMuted}
                    keyboardType="decimal-pad"
                    returnKeyType="next"
                    editable={!saving}
                    selectionColor={accentReadable}
                    cursorColor={accentReadable}
                    underlineColorAndroid="transparent"
                    style={[
                      styles.rowInput,
                      styles.tabularNum,
                      { color: palette.textPrimary },
                      Platform.OS === 'web' && { outlineStyle: 'none' },
                    ]}
                  />
                </View>
              </View>

              {String(openingBalance).length > 0 && (
                <TouchableOpacity
                  onPress={() => {
                    setOpeningBalance('');
                    setIsOpeningNegative(false);
                  }}
                  disabled={saving}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <MaterialCommunityIcons name="close-circle" size={18} color={palette.textMuted} />
                </TouchableOpacity>
              )}
            </View>

            <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />

            {/* Side-by-side Fees & Interest */}
            <View style={styles.splitRow}>
              {feeInterestFields.map((field, idx) => (
                <React.Fragment key={field.key}>
                  {idx > 0 && (
                    <View style={[styles.verticalDivider, { backgroundColor: palette.divider }]} />
                  )}
                  <View style={[styles.splitCell, { paddingVertical: layout.rowPadVertical }]}>
                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                      {field.label}
                    </Text>
                    <View style={styles.inlineInputRow}>
                      <Text style={[styles.currencyAffix, { color: palette.textSecondary }]}>₹</Text>
                      <TextInput
                        value={field.value}
                        onChangeText={field.onChange}
                        placeholder="0.00"
                        placeholderTextColor={palette.textMuted}
                        keyboardType="decimal-pad"
                        returnKeyType={field.returnKeyType}
                        editable={!saving}
                        selectionColor={accentReadable}
                        cursorColor={accentReadable}
                        underlineColorAndroid="transparent"
                        style={[
                          styles.rowInput,
                          styles.tabularNum,
                          { color: palette.textPrimary },
                          Platform.OS === 'web' && { outlineStyle: 'none' },
                        ]}
                      />
                    </View>
                  </View>
                </React.Fragment>
              ))}
            </View>

            <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />

            {/* Refunds */}
            <View style={[styles.singleRowPad, { paddingVertical: layout.rowPadVertical }]}>
              <View
                style={[
                  styles.rowAvatar,
                  avatarDim,
                  { backgroundColor: palette.positiveBg },
                ]}
              >
                <MaterialCommunityIcons name="cash-refund" size={18} color={palette.positive} />
              </View>

              <View style={styles.rowContent}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                  REFUNDS
                </Text>
                <View style={styles.inlineInputRow}>
                  <Text style={[styles.currencyAffix, { color: palette.positive }]}>₹</Text>
                  <TextInput
                    value={refunds}
                    onChangeText={(v) => setRefunds(sanitizeDecimalInput(v))}
                    placeholder="0.00"
                    placeholderTextColor={palette.textMuted}
                    keyboardType="decimal-pad"
                    returnKeyType="done"
                    onSubmitEditing={() => Keyboard.dismiss()}
                    editable={!saving}
                    selectionColor={accentReadable}
                    cursorColor={accentReadable}
                    underlineColorAndroid="transparent"
                    style={[
                      styles.rowInput,
                      styles.tabularNum,
                      { color: palette.textPrimary },
                      Platform.OS === 'web' && { outlineStyle: 'none' },
                    ]}
                  />
                </View>
              </View>

              {String(refunds).length > 0 && (
                <TouchableOpacity
                  onPress={() => setRefunds('')}
                  disabled={saving}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <MaterialCommunityIcons name="close-circle" size={18} color={palette.textMuted} />
                </TouchableOpacity>
              )}
            </View>
          </View>
        </ScrollView>

        {/* ALWAYS-PINNED BOTTOM ACTION BAR */}
        <View
          style={[
            styles.bottomActionBar,
            {
              backgroundColor: palette.cardBg,
              borderTopColor: palette.cardBorder,
              paddingHorizontal: layout.hPad,
              paddingBottom: layout.safeBottom,
            },
          ]}
        >
          <View style={layout.isWide ? styles.wideContainer : undefined}>
            <TouchableOpacity
              onPress={handleSave}
              disabled={saving}
              activeOpacity={0.85}
              style={[
                styles.primarySaveBtn,
                {
                  height: layout.ctaHeight,
                  backgroundColor: ctaButtonColor,
                  shadowColor: ctaButtonColor,
                },
                saving && { opacity: 0.7 },
              ]}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <View style={styles.primaryBtnInner}>
                  <MaterialCommunityIcons name="check-circle-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.primarySaveBtnText}>Update Statement</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <MuiDateTimePicker
        visible={Boolean(activeDateField)}
        initialDate={activePickerInitialDate}
        minDate={
          activeDateField === 'end' && statementStart
            ? parseLocalDateOnly(statementStart)
            : null
        }
        maxDate={
          activeDateField === 'start' && statementEnd
            ? parseLocalDateOnly(statementEnd)
            : null
        }
        hideTime={true}
        onClose={() => setActiveDateField(null)}
        onSelect={(d) => {
          const pickedKey = toLocalDateKey(d);
          if (pickedKey) {
            if (activeDateField === 'due') {
              setDueDate(pickedKey);
            } else if (activeDateField === 'start') {
              if (statementEnd && pickedKey > statementEnd) {
                Alert.alert(
                  'Invalid Cycle Start',
                  'Cycle start date cannot be after cycle end date.'
                );
              } else {
                setStatementStart(pickedKey);
              }
            } else if (activeDateField === 'end') {
              if (statementStart && pickedKey < statementStart) {
                Alert.alert(
                  'Invalid Cycle End',
                  'Cycle end date cannot be before cycle start date.'
                );
              } else {
                setStatementEnd(pickedKey);
              }
            } else {
              setStatementDate(pickedKey);
              const derivedEnd = deriveEndDateFromStatementDate(pickedKey);
              if (derivedEnd) {
                setStatementEnd(derivedEnd);
              }
            }
          }
          setActiveDateField(null);
        }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  wideContainer: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  scrollBody: {
    flexGrow: 1,
  },
  cardShadowLight: {
    ...Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.05,
        shadowRadius: 8,
      },
      android: {
        elevation: 2,
      },
      default: {},
    }),
  },

  /* 1. Hero Statement Preview Card */
  heroAmountCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 15,
  },
  heroHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  heroTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  heroEyebrow: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  heroBadgesRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  deltaPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  deltaPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  statusPill: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 2.5,
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  heroAmountLine: {
    marginBottom: 4,
  },
  heroBalanceText: {
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  heroSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  heroPeriodWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
    minWidth: 0,
  },
  heroSubValue: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  heroPeriodText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  overviewCard: {
    borderRadius: 13,
    borderWidth: 1,
    overflow: 'hidden',
  },
  overviewGridRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  overviewGridHDivider: {
    height: 1,
  },
  overviewGridCell: {
    flex: 1,
    paddingHorizontal: 11,
    paddingVertical: 8,
    minWidth: 0,
  },
  kpiDivider: {
    width: 1,
    alignSelf: 'stretch',
  },
  overviewKpiLabel: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  overviewKpiValue: {
    fontSize: 13.5,
    fontWeight: '800',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },

  /* 2. Inset-Grouped Cards */
  groupedCard: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  singleRowPad: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  rowAvatar: {
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  rowContent: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
    marginRight: 6,
  },
  labelWithBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 3,
  },
  fieldLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 3,
  },
  signTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  signToggleText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  inlineInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  currencyAffix: {
    fontSize: 17,
    fontWeight: '800',
    marginRight: 4,
  },
  rowInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 17,
    fontWeight: '700',
    padding: 0,
    margin: 0,
  },
  dateValueText: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  dateLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    marginBottom: 4,
  },
  datePickValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  dateGridValueText: {
    flex: 1,
    minWidth: 0,
    fontSize: 14.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  nextCycleHintBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderTopWidth: 1,
  },
  nextCycleHintText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: '500',
  },
  tabularNum: {
    fontVariant: ['tabular-nums'],
  },
  fullDivider: {
    height: 1,
    marginHorizontal: 14,
  },
  splitRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: 14,
  },
  splitCell: {
    flex: 1,
    minWidth: 0,
  },
  verticalDivider: {
    width: 1,
    marginHorizontal: 12,
    marginVertical: 10,
  },

  /* 3. Always-Pinned Bottom Action Bar */
  bottomActionBar: {
    paddingTop: 10,
    borderTopWidth: 1,
  },
  primarySaveBtn: {
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 4,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 5,
  },
  primaryBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  primarySaveBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
});
