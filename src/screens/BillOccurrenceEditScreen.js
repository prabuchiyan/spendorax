import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { updateBill } from '../services/bills';
import { getCategories } from '../services/categories';
import { getSources } from '../services/sources';
import {
  BILL_STATUS,
  formatCurrency,
  getBillDisplayStatus,
  getOccurrenceDateConstraints,
} from '../services/billUtils';
import MuiDateTimePicker from '../components/MuiDateTimePicker';
import SearchableItemPickerModal from '../components/SearchableItemPickerModal';
import { useTheme } from '../context/ThemeContext';

const REMINDER_OPTIONS = [
  { label: 'Due', value: 0 },
  { label: '1d', value: 1 },
  { label: '2d', value: 2 },
  { label: '3d', value: 3 },
  { label: '5d', value: 5 },
  { label: '7d', value: 7 },
];

function sanitizeAmountInput(text) {
  const cleaned = String(text ?? '').replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  if (parts.length <= 2) return cleaned;
  return `${parts[0]}.${parts.slice(1).join('')}`;
}

function formatDisplayDate(dateStr) {
  if (!dateStr) return '';
  if (dateStr instanceof Date) {
    if (isNaN(dateStr.getTime())) return '';
    return dateStr.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  const year = parseInt(parts[0], 10);
  const monthIdx = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  const d = new Date(year, monthIdx, day);
  if (isNaN(d.getTime())) return clean;
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatCycleSubtitle(dateStr) {
  if (!dateStr) return 'Schedule';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
  if (isNaN(d.getTime())) return clean;
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

function formatRecurrenceBadge(bill) {
  if (!bill) return 'Occurrence';
  if (!bill.is_recurring && !bill.parent_bill_id) return 'One-Time';
  const raw = String(bill.recurrence_type || 'MONTHLY').trim().toUpperCase();
  switch (raw) {
    case 'BI_MONTHLY':
    case 'BIMONTHLY':
      return 'Bi-Monthly';
    case 'QUARTERLY':
      return 'Quarterly';
    case 'HALF_YEARLY':
      return 'Half-Yearly';
    case 'YEARLY':
    case 'ANNUAL':
      return 'Yearly';
    case 'WEEKLY':
      return 'Weekly';
    case 'DAILY':
      return 'Daily';
    case 'MONTHLY':
    default:
      return 'Monthly';
  }
}

export default function BillOccurrenceEditScreen({ route, navigation }) {
  const { isDarkMode, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { occurrence, bill } = route?.params || {};

  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [categoryId, setCategoryId] = useState(null);
  const [sourceId, setSourceId] = useState(null);
  const [reminderDays, setReminderDays] = useState(2);
  const [autoPay, setAutoPay] = useState(false);
  const [notes, setNotes] = useState('');

  const [categories, setCategories] = useState([]);
  const [sources, setSources] = useState([]);
  const [showDuePicker, setShowDuePicker] = useState(false);
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [showSourcePicker, setShowSourcePicker] = useState(false);

  const [constraints, setConstraints] = useState({ minDate: null, maxDate: null });
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState({});
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);

  useEffect(() => {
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
    if (occurrence || bill) {
      const target = occurrence || bill;
      setAmount(target?.amount != null ? String(target.amount) : '');
      const currentDueDate = target?.due_date ? String(target.due_date).slice(0, 10) : '';
      setDueDate(currentDueDate);
      setCategoryId(target?.category_id ?? bill?.category_id ?? null);
      setSourceId(target?.source_id ?? bill?.source_id ?? null);
      setReminderDays(Number(target?.reminder_days_before ?? bill?.reminder_days_before ?? 2));
      setAutoPay(Boolean(target?.auto_pay ?? bill?.auto_pay));
      setNotes(String(target?.notes ?? bill?.notes ?? ''));

      if (bill) {
        const { minDate, maxDate } = getOccurrenceDateConstraints({
          recurrenceType: bill.recurrence_type,
          occurrenceDate: currentDueDate,
          startDate: bill.due_date,
          endDate: bill.recurrence_end_date,
        });
        setConstraints({ minDate, maxDate });
      }
    }
  }, [occurrence, bill]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [allCats, allSources] = await Promise.all([
          getCategories(true),
          getSources(true),
        ]);
        if (!active) return;
        const expenseCats = (allCats || []).filter(
          (c) => !c?.type || String(c.type).toLowerCase() === 'expense'
        );
        setCategories(expenseCats);
        setSources(allSources || []);
      } catch (err) {
        console.warn('[BillOccurrenceEdit] Failed loading categories/sources:', err);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const layout = useMemo(() => {
    const isCompact = windowWidth < 375;
    const isCompactHeight = windowHeight < 700;
    const isTallScreen = windowHeight >= 780;
    const isWide = windowWidth >= 680;
    return {
      isCompact,
      isCompactHeight,
      isTallScreen,
      isWide,
      hPad: isCompact ? 12 : 14,
      avatarSize: isCompactHeight ? 32 : 36,
      sectionSpacing: isCompactHeight ? 8 : isTallScreen ? 12 : 10,
      rowPadVertical: isCompactHeight ? 9 : isTallScreen ? 12 : 10,
      heroPadVertical: isCompactHeight ? 11 : isTallScreen ? 15 : 13,
      heroAmountSize: isCompactHeight ? 28 : 32,
      ctaHeight: isCompactHeight ? 46 : 48,
      topInset: Math.max(insets?.top || 0, Platform.OS === 'ios' ? 44 : 12),
      bottomSafePad: Math.max(insets?.bottom || 0, 10),
    };
  }, [windowWidth, windowHeight, insets?.top, insets?.bottom]);

  const palette = useMemo(() => {
    const primary = theme?.primary || '#2563EB';
    if (isDarkMode) {
      return {
        bg: theme?.bg || '#0B0F17',
        headerBg: theme?.cardBg || '#111827',
        headerBorder: '#1F2937',
        cardBg: theme?.cardBg || '#1E293B',
        cardBorder: theme?.cardBorder || '#334155',
        surfaceSubtle: '#11192A',
        textPrimary: theme?.textPrimary || '#F9FAFB',
        textSecondary: theme?.textSecondary || '#94A3B8',
        textMuted: '#64748B',
        divider: '#293548',
        accent: '#2563EB',
        accentReadable: '#60A5FA',
        accentSoft: 'rgba(37, 99, 235, 0.16)',
        accentBorder: 'rgba(96, 165, 250, 0.35)',
        dateAvatarBg: '#1E3A5F',
        positive: '#34D399',
        positiveSoft: 'rgba(16, 185, 129, 0.16)',
        warning: '#FBBF24',
        warningSoft: 'rgba(245, 158, 11, 0.16)',
        amberAvatarBg: '#33271D',
        danger: '#F87171',
        dangerSoft: 'rgba(239, 68, 68, 0.14)',
        primary,
      };
    }

    return {
      bg: theme?.bg || '#F8FAFC',
      headerBg: theme?.headerBg || '#FFFFFF',
      headerBorder: '#E2E8F0',
      cardBg: theme?.cardBg || '#FFFFFF',
      cardBorder: theme?.cardBorder || '#E2E8F0',
      surfaceSubtle: '#F1F5F9',
      textPrimary: theme?.textPrimary || '#111827',
      textSecondary: theme?.textSecondary || '#64748B',
      textMuted: '#94A3B8',
      divider: '#F1F5F9',
      accent: '#2563EB',
      accentReadable: '#2563EB',
      accentSoft: '#EFF6FF',
      accentBorder: '#BFDBFE',
      dateAvatarBg: '#DBEAFE',
      positive: '#059669',
      positiveSoft: '#ECFDF5',
      warning: '#D97706',
      warningSoft: '#FFFBEB',
      amberAvatarBg: '#FEF3C7',
      danger: '#DC2626',
      dangerSoft: '#FEF2F2',
      primary,
    };
  }, [isDarkMode, theme]);

  useLayoutEffect(() => {
    if (typeof navigation?.setOptions === 'function') {
      navigation.setOptions({ headerShown: false });
    }
  }, [navigation]);

  const selectedCategory = useMemo(
    () => categories.find((c) => Number(c.id) === Number(categoryId)) || null,
    [categories, categoryId]
  );

  const selectedSource = useMemo(
    () => sources.find((s) => Number(s.id) === Number(sourceId)) || null,
    [sources, sourceId]
  );

  const parsedAmount = useMemo(() => {
    const num = parseFloat(amount);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }, [amount]);

  const paidAmount = Number(occurrence?.paid_amount ?? occurrence?.total_paid ?? 0);
  const templateAmount = Number(bill?.amount ?? occurrence?.amount ?? 0);
  const originalOccAmount = Number(occurrence?.amount ?? bill?.amount ?? 0);
  const remainingAmount = Math.max(0, Math.round((parsedAmount - paidAmount) * 100) / 100);
  const settledPct =
    parsedAmount > 0
      ? Math.min(100, Math.round((paidAmount / parsedAmount) * 100))
      : paidAmount > 0
        ? 100
        : 0;
  const amountDelta = Math.round((parsedAmount - originalOccAmount) * 100) / 100;

  const liveStatus = useMemo(() => {
    const previewObj = {
      ...(occurrence || bill || {}),
      amount: parsedAmount > 0 ? parsedAmount : originalOccAmount,
      due_date: dueDate || occurrence?.due_date || bill?.due_date,
    };
    const info = getBillDisplayStatus(previewObj);
    const label = info?.label || 'Pending';
    const lower = label.toLowerCase();
    if (lower === 'paid' || previewObj.status === BILL_STATUS.PAID) {
      return { label: 'Paid', color: palette.positive, bg: palette.positiveSoft, icon: 'check-circle' };
    }
    if (lower === 'skipped' || previewObj.status === BILL_STATUS.SKIPPED) {
      return { label: 'Skipped', color: palette.textSecondary, bg: palette.surfaceSubtle, icon: 'skip-next-circle-outline' };
    }
    if (lower === 'partially paid') {
      return { label: 'Partial', color: palette.accentReadable, bg: palette.accentSoft, icon: 'progress-clock' };
    }
    if (lower.includes('overdue')) {
      return { label: 'Overdue', color: palette.danger, bg: palette.dangerSoft, icon: 'alert-circle-outline' };
    }
    return { label, color: palette.warning, bg: palette.warningSoft, icon: 'clock-outline' };
  }, [occurrence, bill, parsedAmount, originalOccAmount, dueDate, palette]);

  async function handleSave() {
    const targetId = occurrence?.id ?? bill?.id;
    if (!targetId) return;

    const newErrors = {};
    const amt = parseFloat(amount);

    if (!amount || isNaN(amt) || amt <= 0) {
      newErrors.amount = 'Please enter a valid amount';
    }
    if (!dueDate) {
      newErrors.dueDate = 'Please select a due date';
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    try {
      setLoading(true);
      await new Promise((resolve) => requestAnimationFrame(resolve)); // allow UI to render loading

      const safeReminderDays = Math.max(0, parseInt(reminderDays, 10) || 0);
      await updateBill(targetId, {
        amount: amt,
        due_date: dueDate,
        category_id: categoryId ?? null,
        source_id: sourceId ?? null,
        reminder_days_before: safeReminderDays,
        auto_pay: autoPay ? 1 : 0,
        notes: notes.trim() ? notes.trim() : null,
      });

      if (navigation.canGoBack()) {
        navigation.navigate({
          name: 'BillDetail',
          params: { occurrenceId: targetId, preservedDueDate: dueDate },
          merge: true,
        });
      } else {
        navigation.goBack();
      }
    } catch (e) {
      console.error('[BillOccurrenceEdit] Save occurrence failed:', e);
      Alert.alert('Error', e?.message || 'Failed to save occurrence.');
    } finally {
      setLoading(false);
    }
  }

  function handleCancel() {
    Keyboard.dismiss();
    const targetId = occurrence?.id ?? bill?.id;
    const origDueDate = occurrence?.due_date ?? bill?.due_date;
    if (navigation.canGoBack()) {
      navigation.navigate({
        name: 'BillDetail',
        params: { occurrenceId: targetId, preservedDueDate: origDueDate },
        merge: true,
      });
    } else {
      navigation.goBack();
    }
  }

  const billDisplayName = bill?.name || occurrence?.name || 'Bill Occurrence';
  const recurrenceLabel = formatRecurrenceBadge(bill || occurrence);
  const cycleSubtitle = formatCycleSubtitle(dueDate || occurrence?.due_date || bill?.due_date);
  const hasDateWindow = Boolean(constraints.minDate && constraints.maxDate);
  const showTemplateResetChip =
    templateAmount > 0 && Math.abs(parsedAmount - templateAmount) > 0.009;
  const avatarDimStyle = {
    width: layout.avatarSize,
    height: layout.avatarSize,
    borderRadius: layout.avatarSize / 2,
  };

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View
        pointerEvents={loading ? 'none' : 'auto'}
        style={[styles.container, { backgroundColor: palette.bg, opacity: loading ? 0.65 : 1 }]}
      >
        {/* EDGE-TO-EDGE FULL-SCREEN TOP BAR */}
        <View
          style={[
            styles.topBar,
            {
              backgroundColor: palette.headerBg,
              borderBottomColor: palette.headerBorder,
              paddingTop: layout.topInset,
              paddingHorizontal: layout.hPad,
            },
          ]}
        >
          <View style={styles.topBarLeft}>
            <TouchableOpacity
              aria-label="Go Back"
              activeOpacity={0.75}
              disabled={loading}
              onPress={handleCancel}
              style={[
                styles.headerBackButton,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              <MaterialCommunityIcons name="arrow-left" size={20} color={palette.textPrimary} />
            </TouchableOpacity>

            <View style={styles.headerTitleWrap}>
              <Text numberOfLines={1} style={[styles.headerTitle, { color: palette.textPrimary }]}>
                Edit Occurrence
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.headerSubtitle, { color: palette.textSecondary }]}
              >
                {cycleSubtitle} · {recurrenceLabel}
              </Text>
            </View>
          </View>

          <View style={[styles.headerStatusPill, { backgroundColor: liveStatus.bg }]}>
            <MaterialCommunityIcons name={liveStatus.icon} size={13} color={liveStatus.color} />
            <Text numberOfLines={1} style={[styles.headerStatusText, { color: liveStatus.color }]}>
              {liveStatus.label}
            </Text>
          </View>
        </View>

        {/* COMPACT SINGLE-SCREEN FORM BODY (uniform tight spacing, no dead vertical gaps) */}
        <ScrollView
          style={styles.container}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          bounces={false}
          contentContainerStyle={[
            styles.scrollBody,
            {
              paddingHorizontal: layout.hPad,
              paddingTop: layout.isCompactHeight ? 8 : 12,
              paddingBottom: isKeyboardVisible ? 12 : 14,
            },
            layout.isWide && styles.wideContainer,
          ]}
        >
          {/* 1. HERO AMOUNT + INLINE PAYMENT BREAKDOWN CARD */}
          <View
            style={[
              styles.heroAmountCard,
              {
                backgroundColor: palette.accentSoft,
                borderColor: errors.amount ? palette.danger : palette.accentBorder,
                paddingVertical: layout.heroPadVertical,
                marginBottom: layout.sectionSpacing,
              },
              !isDarkMode && styles.cardShadowLight,
            ]}
          >
            <View style={styles.amountHeaderRow}>
              <View style={styles.amountHeaderLeft}>
                <MaterialCommunityIcons
                  name="calendar-edit"
                  size={15}
                  color={palette.accentReadable}
                />
                <Text
                  style={[styles.amountLabel, { color: palette.accentReadable }]}
                  numberOfLines={1}
                >
                  OCCURRENCE AMOUNT *
                </Text>
              </View>

              <View style={styles.amountHeaderRight}>
                {showTemplateResetChip && (
                  <TouchableOpacity
                    activeOpacity={0.78}
                    disabled={loading}
                    onPress={() => {
                      setAmount(String(templateAmount));
                      if (errors.amount) {
                        setErrors((prev) => ({ ...prev, amount: undefined }));
                      }
                    }}
                    style={[
                      styles.quickAmtChip,
                      {
                        backgroundColor: palette.cardBg,
                        borderColor: palette.accentBorder,
                      },
                    ]}
                  >
                    <Text style={[styles.quickAmtText, { color: palette.accentReadable }]}>
                      Default {formatCurrency(templateAmount)}
                    </Text>
                  </TouchableOpacity>
                )}

                {String(amount || '').length > 0 && (
                  <TouchableOpacity
                    onPress={() => {
                      setAmount('');
                      setErrors((prev) => ({ ...prev, amount: undefined }));
                    }}
                    disabled={loading}
                    activeOpacity={0.7}
                    style={styles.amountClearBtn}
                  >
                    <MaterialCommunityIcons
                      name="close-circle"
                      size={18}
                      color={palette.accentReadable}
                    />
                  </TouchableOpacity>
                )}
              </View>
            </View>

            <View style={styles.amountInputRow}>
              <Text
                style={[
                  styles.currencyPrefix,
                  { color: errors.amount ? palette.danger : palette.accentReadable },
                ]}
              >
                ₹
              </Text>
              <TextInput
                value={amount}
                onChangeText={(val) => {
                  setAmount(sanitizeAmountInput(val));
                  if (errors.amount) {
                    setErrors((prev) => ({ ...prev, amount: undefined }));
                  }
                }}
                placeholder="0.00"
                placeholderTextColor={palette.textMuted}
                keyboardType="decimal-pad"
                returnKeyType="done"
                onSubmitEditing={() => Keyboard.dismiss()}
                selectionColor={palette.accent}
                cursorColor={palette.accent}
                underlineColorAndroid="transparent"
                maxLength={12}
                autoCorrect={false}
                editable={!loading}
                style={[
                  styles.amountInput,
                  {
                    fontSize: layout.heroAmountSize,
                    color: errors.amount ? palette.danger : palette.accentReadable,
                  },
                  Platform.OS === 'web' && { outlineStyle: 'none' },
                ]}
              />
              {parsedAmount > 0 && Math.abs(amountDelta) > 0.009 && (
                <View
                  style={[
                    styles.deltaPill,
                    {
                      backgroundColor: palette.cardBg,
                      borderColor: palette.accentBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.deltaPillText,
                      { color: amountDelta > 0 ? palette.warning : palette.positive },
                    ]}
                    numberOfLines={1}
                  >
                    {amountDelta > 0
                      ? `+${formatCurrency(amountDelta)}`
                      : `-${formatCurrency(Math.abs(amountDelta))}`}
                  </Text>
                </View>
              )}
            </View>

            {!!errors.amount && (
              <View style={styles.errorRow}>
                <MaterialCommunityIcons
                  name="alert-circle-outline"
                  size={15}
                  color={palette.danger}
                />
                <Text style={[styles.errorText, { color: palette.danger }]}>
                  {errors.amount}
                </Text>
              </View>
            )}

            {/* COMPACT INLINE BREAKDOWN BAR */}
            <View
              style={[
                styles.overviewCard,
                {
                  backgroundColor: palette.cardBg,
                  borderColor: palette.accentBorder,
                },
              ]}
            >
              <View style={styles.overviewKpiRow}>
                <View style={styles.overviewKpiCol}>
                  <Text style={[styles.overviewKpiLabel, { color: palette.textSecondary }]} numberOfLines={1}>
                    Due
                  </Text>
                  <Text
                    style={[styles.overviewKpiValue, { color: palette.accentReadable }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {formatCurrency(parsedAmount)}
                  </Text>
                </View>

                <View style={[styles.kpiDivider, { backgroundColor: palette.divider }]} />

                <View style={styles.overviewKpiCol}>
                  <Text style={[styles.overviewKpiLabel, { color: palette.textSecondary }]} numberOfLines={1}>
                    Paid
                  </Text>
                  <Text
                    style={[styles.overviewKpiValue, { color: palette.positive }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {formatCurrency(paidAmount)}
                  </Text>
                </View>

                <View style={[styles.kpiDivider, { backgroundColor: palette.divider }]} />

                <View style={styles.overviewKpiCol}>
                  <Text style={[styles.overviewKpiLabel, { color: palette.textSecondary }]} numberOfLines={1}>
                    Left
                  </Text>
                  <Text
                    style={[
                      styles.overviewKpiValue,
                      { color: remainingAmount === 0 ? palette.positive : palette.textPrimary },
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {formatCurrency(remainingAmount)}
                  </Text>
                </View>
              </View>

              {paidAmount > 0 && (
                <View style={[styles.overviewProgressTrack, { backgroundColor: palette.surfaceSubtle }]}>
                  <View
                    style={[
                      styles.overviewProgressFill,
                      { width: `${settledPct}%`, backgroundColor: palette.positive },
                    ]}
                  />
                </View>
              )}
            </View>
          </View>

          {/* 2. SCHEDULE, ACCOUNT, CATEGORY, REMINDER & AUTO-PAY IN ONE GROUPED CARD */}
          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: errors.dueDate ? palette.danger : palette.cardBorder,
                marginBottom: layout.sectionSpacing,
              },
              !isDarkMode && styles.cardShadowLight,
            ]}
          >
            {/* ROW 1: DUE DATE */}
            <TouchableOpacity
              activeOpacity={0.7}
              disabled={loading}
              onPress={() => {
                Keyboard.dismiss();
                setShowDuePicker(true);
              }}
              style={[styles.tapRow, { paddingVertical: layout.rowPadVertical }]}
            >
              <View
                style={[
                  styles.rowAvatar,
                  avatarDimStyle,
                  {
                    backgroundColor: errors.dueDate
                      ? palette.dangerSoft
                      : palette.dateAvatarBg,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name={errors.dueDate ? 'alert-circle-outline' : 'calendar-month-outline'}
                  size={18}
                  color={errors.dueDate ? palette.danger : palette.accentReadable}
                />
              </View>

              <View style={styles.rowContent}>
                <View style={styles.dueTopLine}>
                  <Text
                    style={[
                      styles.rowLabel,
                      { color: errors.dueDate ? palette.danger : palette.textSecondary },
                    ]}
                  >
                    Due Date *
                  </Text>
                  {hasDateWindow && !errors.dueDate && (
                    <Text
                      numberOfLines={1}
                      style={[styles.windowHintInline, { color: palette.textMuted }]}
                    >
                      {formatDisplayDate(constraints.minDate)} – {formatDisplayDate(constraints.maxDate)}
                    </Text>
                  )}
                </View>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.rowValue,
                    { color: dueDate ? palette.textPrimary : palette.textMuted },
                  ]}
                >
                  {dueDate ? formatDisplayDate(dueDate) : 'Select due date'}
                </Text>
                {!!errors.dueDate && (
                  <Text style={[styles.inlineErrorText, { color: palette.danger }]}>
                    {errors.dueDate}
                  </Text>
                )}
              </View>

              <MaterialCommunityIcons
                name="calendar-edit"
                size={18}
                color={palette.textSecondary}
              />
            </TouchableOpacity>

            <View style={[styles.rowDivider, { backgroundColor: palette.divider }]} />

            {/* ROW 2: SIDE-BY-SIDE PAYMENT ACCOUNT & CATEGORY */}
            <View style={styles.splitRow}>
              <TouchableOpacity
                activeOpacity={0.7}
                disabled={loading}
                onPress={() => {
                  Keyboard.dismiss();
                  setShowSourcePicker(true);
                }}
                style={[styles.splitCell, { paddingVertical: layout.rowPadVertical }]}
              >
                <View
                  style={[
                    styles.smallAvatar,
                    {
                      backgroundColor: selectedSource?.color
                        ? `${selectedSource.color}20`
                        : palette.accentSoft,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={selectedSource?.icon || 'wallet-outline'}
                    size={16}
                    color={selectedSource?.color || palette.accentReadable}
                  />
                </View>
                <View style={styles.splitTextCol}>
                  <Text style={[styles.rowLabel, { color: palette.textSecondary }]} numberOfLines={1}>
                    Account
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.splitValue,
                      { color: selectedSource ? palette.textPrimary : palette.textMuted },
                    ]}
                  >
                    {selectedSource?.name || 'None'}
                  </Text>
                </View>
                <MaterialCommunityIcons name="chevron-right" size={16} color={palette.textMuted} />
              </TouchableOpacity>

              <View style={[styles.splitVerticalDivider, { backgroundColor: palette.divider }]} />

              <TouchableOpacity
                activeOpacity={0.7}
                disabled={loading}
                onPress={() => {
                  Keyboard.dismiss();
                  setShowCategoryPicker(true);
                }}
                style={[styles.splitCell, { paddingVertical: layout.rowPadVertical }]}
              >
                <View
                  style={[
                    styles.smallAvatar,
                    {
                      backgroundColor: selectedCategory?.color
                        ? `${selectedCategory.color}20`
                        : palette.surfaceSubtle,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={selectedCategory?.icon || 'tag-outline'}
                    size={16}
                    color={selectedCategory?.color || palette.textSecondary}
                  />
                </View>
                <View style={styles.splitTextCol}>
                  <Text style={[styles.rowLabel, { color: palette.textSecondary }]} numberOfLines={1}>
                    Category
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.splitValue,
                      { color: selectedCategory ? palette.textPrimary : palette.textMuted },
                    ]}
                  >
                    {selectedCategory?.name || 'None'}
                  </Text>
                </View>
                <MaterialCommunityIcons name="chevron-right" size={16} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            <View style={[styles.rowDivider, { backgroundColor: palette.divider }]} />

            {/* ROW 3: REMINDER CHIPS */}
            <View style={[styles.preferenceBlock, { paddingVertical: layout.rowPadVertical }]}>
              <View style={styles.preferenceTopRow}>
                <View
                  style={[
                    styles.rowAvatar,
                    avatarDimStyle,
                    { backgroundColor: palette.amberAvatarBg },
                  ]}
                >
                  <MaterialCommunityIcons
                    name="bell-outline"
                    size={18}
                    color={palette.warning}
                  />
                </View>

                <View style={styles.rowContent}>
                  <Text style={[styles.rowLabel, { color: palette.textSecondary }]}>
                    Reminder
                  </Text>
                  <View style={styles.chipsWrap}>
                    {REMINDER_OPTIONS.map((opt) => {
                      const selected = Number(reminderDays) === opt.value;
                      return (
                        <TouchableOpacity
                          key={opt.value}
                          activeOpacity={0.8}
                          disabled={loading}
                          onPress={() => setReminderDays(opt.value)}
                          style={[
                            styles.reminderChip,
                            {
                              backgroundColor: selected
                                ? palette.accentSoft
                                : palette.surfaceSubtle,
                              borderColor: selected
                                ? palette.accentBorder
                                : palette.cardBorder,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.reminderChipText,
                              {
                                color: selected
                                  ? palette.accentReadable
                                  : palette.textSecondary,
                              },
                            ]}
                          >
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              </View>
            </View>

            <View style={[styles.rowDivider, { backgroundColor: palette.divider }]} />

            {/* ROW 4: AUTO-PAY TOGGLE */}
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={loading}
              onPress={() => setAutoPay((prev) => !prev)}
              style={[styles.tapRow, { paddingVertical: layout.rowPadVertical }]}
            >
              <View
                style={[
                  styles.rowAvatar,
                  avatarDimStyle,
                  { backgroundColor: palette.positiveSoft },
                ]}
              >
                <MaterialCommunityIcons
                  name="autorenew"
                  size={18}
                  color={palette.positive}
                />
              </View>

              <View style={styles.rowContent}>
                <Text style={[styles.rowValue, { color: palette.textPrimary }]}>
                  Auto-pay
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.rowHint, { color: palette.textSecondary }]}
                >
                  {autoPay ? 'Enabled for this occurrence' : 'Manual payment confirmation'}
                </Text>
              </View>

              <Switch
                value={autoPay}
                onValueChange={setAutoPay}
                disabled={loading}
                trackColor={{
                  false: isDarkMode ? '#334155' : '#CBD5E1',
                  true: palette.positive,
                }}
                thumbColor="#FFFFFF"
                style={styles.compactSwitch}
              />
            </TouchableOpacity>
          </View>

          {/* 3. NOTES CARD */}
          <View
            style={[
              styles.noteCardContainer,
              {
                backgroundColor: palette.cardBg,
                borderColor: palette.cardBorder,
                paddingVertical: layout.rowPadVertical,
                marginBottom: layout.sectionSpacing,
              },
              !isDarkMode && styles.cardShadowLight,
            ]}
          >
            <View style={styles.noteInputRow}>
              <View
                style={[
                  styles.rowAvatar,
                  avatarDimStyle,
                  { backgroundColor: palette.amberAvatarBg },
                ]}
              >
                <MaterialCommunityIcons
                  name="text-box-outline"
                  size={18}
                  color={palette.warning}
                />
              </View>

              <View style={styles.rowContent}>
                <Text style={[styles.rowLabel, { color: palette.textSecondary }]}>
                  Notes (Optional)
                </Text>
                <TextInput
                  value={notes}
                  onChangeText={setNotes}
                  placeholder="Add notes or reference..."
                  placeholderTextColor={palette.textMuted}
                  multiline
                  numberOfLines={2}
                  blurOnSubmit={true}
                  returnKeyType="done"
                  onSubmitEditing={() => Keyboard.dismiss()}
                  maxLength={250}
                  editable={!loading}
                  selectionColor={palette.accent}
                  cursorColor={palette.accent}
                  underlineColorAndroid="transparent"
                  style={[
                    styles.noteTextInput,
                    { color: palette.textPrimary },
                    Platform.OS === 'web' && { outlineStyle: 'none' },
                  ]}
                />
              </View>

              {String(notes || '').length > 0 && (
                <TouchableOpacity
                  onPress={() => setNotes('')}
                  activeOpacity={0.7}
                  style={styles.noteClearBtn}
                >
                  <MaterialCommunityIcons
                    name="close-circle"
                    size={17}
                    color={palette.textSecondary}
                  />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* 4. BILL SERIES & SCHEDULE CONTEXT CARD (Full bill name + metadata, fills screen cleanly) */}
          <View
            style={[
              styles.seriesCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: palette.cardBorder,
              },
              !isDarkMode && styles.cardShadowLight,
            ]}
          >
            <View style={styles.seriesTopRow}>
              <View
                style={[
                  styles.rowAvatar,
                  avatarDimStyle,
                  { backgroundColor: palette.accentSoft },
                ]}
              >
                <MaterialCommunityIcons
                  name="receipt"
                  size={18}
                  color={palette.accentReadable}
                />
              </View>

              <View style={styles.seriesTitleCol}>
                <Text style={[styles.rowLabel, { color: palette.textSecondary }]}>
                  Bill Series
                </Text>
                <Text
                  numberOfLines={2}
                  style={[styles.seriesNameText, { color: palette.textPrimary }]}
                >
                  {billDisplayName}
                </Text>
              </View>

              <View
                style={[
                  styles.seriesFreqPill,
                  { backgroundColor: palette.surfaceSubtle, borderColor: palette.cardBorder },
                ]}
              >
                <Text style={[styles.seriesFreqText, { color: palette.textSecondary }]}>
                  {recurrenceLabel}
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.seriesMetaRow,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              <View style={styles.seriesMetaItem}>
                <Text style={[styles.seriesMetaLabel, { color: palette.textMuted }]} numberOfLines={1}>
                  Template Default
                </Text>
                <Text style={[styles.seriesMetaValue, { color: palette.textPrimary }]} numberOfLines={1}>
                  {formatCurrency(templateAmount)}
                </Text>
              </View>

              <View style={[styles.kpiDivider, { backgroundColor: palette.divider }]} />

              <View style={styles.seriesMetaItem}>
                <Text style={[styles.seriesMetaLabel, { color: palette.textMuted }]} numberOfLines={1}>
                  Started
                </Text>
                <Text style={[styles.seriesMetaValue, { color: palette.textPrimary }]} numberOfLines={1}>
                  {bill?.due_date ? formatDisplayDate(bill.due_date) : formatDisplayDate(dueDate) || '—'}
                </Text>
              </View>

              <View style={[styles.kpiDivider, { backgroundColor: palette.divider }]} />

              <View style={styles.seriesMetaItem}>
                <Text style={[styles.seriesMetaLabel, { color: palette.textMuted }]} numberOfLines={1}>
                  End Date
                </Text>
                <Text style={[styles.seriesMetaValue, { color: palette.textPrimary }]} numberOfLines={1}>
                  {bill?.recurrence_end_date ? formatDisplayDate(bill.recurrence_end_date) : 'Ongoing'}
                </Text>
              </View>
            </View>
          </View>
        </ScrollView>

        {/* ALWAYS-PINNED BOTTOM ACTION BAR (No scrolling or keyboard-dismiss needed to submit) */}
        <View
          style={[
            styles.bottomActionBar,
            {
              backgroundColor: palette.cardBg,
              borderTopColor: palette.cardBorder,
              paddingHorizontal: layout.hPad,
              paddingBottom: layout.bottomSafePad,
            },
          ]}
        >
          <View
            style={[
              styles.bottomActionRow,
              layout.isWide && styles.wideContainer,
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={loading}
              onPress={handleCancel}
              style={[
                styles.cancelBtn,
                {
                  height: layout.ctaHeight,
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              <Text style={[styles.cancelBtnText, { color: palette.textSecondary }]}>
                Cancel
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              disabled={loading}
              onPress={handleSave}
              style={[
                styles.primarySaveBtn,
                {
                  height: layout.ctaHeight,
                  backgroundColor: palette.accent,
                  shadowColor: palette.accent,
                },
                loading && { opacity: 0.7 },
              ]}
            >
              {loading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <View style={styles.primaryBtnInner}>
                  <MaterialCommunityIcons
                    name="check-circle-outline"
                    size={19}
                    color="#FFFFFF"
                  />
                  <Text style={styles.primarySaveBtnText}>Save Changes</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <MuiDateTimePicker
        visible={showDuePicker}
        initialDate={dueDate ? new Date(`${dueDate}T00:00:00`) : new Date()}
        minDate={constraints.minDate}
        maxDate={constraints.maxDate}
        hideTime={true}
        onClose={() => setShowDuePicker(false)}
        onSelect={(selectedDate) => {
          if (selectedDate) {
            const y = selectedDate.getFullYear();
            const m = String(selectedDate.getMonth() + 1).padStart(2, '0');
            const d = String(selectedDate.getDate()).padStart(2, '0');
            setDueDate(`${y}-${m}-${d}`);
            setErrors((prev) => ({ ...prev, dueDate: undefined }));
          }
          setShowDuePicker(false);
        }}
      />

      <SearchableItemPickerModal
        visible={showSourcePicker}
        onClose={() => setShowSourcePicker(false)}
        title="Payment Account"
        items={sources}
        selectedId={sourceId}
        onSelect={(pickedId) => setSourceId(pickedId ?? null)}
        showAllOption={true}
        allLabel="No Account"
        allIcon="wallet-outline"
        defaultIcon="wallet-outline"
        itemSingular="account"
        itemPlural="accounts"
        placeholder="Search Cash or Bank account..."
        createAccentColor={palette.accent}
      />

      <SearchableItemPickerModal
        visible={showCategoryPicker}
        onClose={() => setShowCategoryPicker(false)}
        title="Bill Category"
        items={categories}
        selectedId={categoryId}
        onSelect={(pickedId) => setCategoryId(pickedId ?? null)}
        showAllOption={true}
        allLabel="Uncategorized"
        allIcon="tag-outline"
        defaultIcon="tag"
        itemSingular="category"
        itemPlural="categories"
        placeholder="Search expense categories..."
        createAccentColor={palette.accent}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  wideContainer: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: 1,
    gap: 10,
  },
  topBarLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    gap: 10,
  },
  headerBackButton: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerTitleWrap: {
    flex: 1,
    minWidth: 0,
  },
  headerTitle: {
    fontSize: 16.5,
    fontWeight: '800',
  },
  headerSubtitle: {
    fontSize: 11.5,
    fontWeight: '500',
    marginTop: 1,
  },
  headerStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    flexShrink: 0,
  },
  headerStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  scrollBody: {
    flexGrow: 1,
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
  heroAmountCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  amountHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
  },
  amountHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  amountLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  amountHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickAmtChip: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  quickAmtText: {
    fontSize: 10,
    fontWeight: '800',
  },
  amountClearBtn: {
    padding: 2,
  },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2,
  },
  currencyPrefix: {
    fontSize: 26,
    fontWeight: '800',
    marginRight: 6,
  },
  amountInput: {
    flex: 1,
    minWidth: 0,
    fontWeight: '800',
    paddingVertical: 2,
    letterSpacing: 0.3,
  },
  deltaPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
    marginLeft: 8,
  },
  deltaPillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  overviewCard: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 6,
    gap: 6,
  },
  overviewKpiRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  overviewKpiCol: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 4,
    minWidth: 0,
  },
  kpiDivider: {
    width: 1,
    height: 22,
  },
  overviewKpiLabel: {
    fontSize: 10,
    fontWeight: '600',
  },
  overviewKpiValue: {
    fontSize: 13,
    fontWeight: '800',
    marginTop: 1,
  },
  overviewProgressTrack: {
    height: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  overviewProgressFill: {
    height: '100%',
    borderRadius: 999,
  },
  groupedCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  tapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  rowAvatar: {
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
    flexShrink: 0,
  },
  rowContent: {
    flex: 1,
    minWidth: 0,
    paddingRight: 6,
  },
  dueTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  windowHintInline: {
    fontSize: 10.5,
    fontWeight: '500',
    flexShrink: 1,
  },
  rowLabel: {
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 1,
  },
  rowValue: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  rowHint: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 1,
  },
  inlineErrorText: {
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 2,
  },
  rowDivider: {
    height: 1,
    marginLeft: 56,
  },
  splitRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  splitCell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    minWidth: 0,
    gap: 8,
  },
  smallAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  splitTextCol: {
    flex: 1,
    minWidth: 0,
  },
  splitValue: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  splitVerticalDivider: {
    width: 1,
  },
  preferenceBlock: {
    paddingHorizontal: 12,
  },
  preferenceTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  reminderChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  reminderChipText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  compactSwitch: {
    transform: [{ scaleX: 0.9 }, { scaleY: 0.9 }],
  },
  noteCardContainer: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  noteInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  noteTextInput: {
    fontSize: 14,
    fontWeight: '600',
    padding: 0,
    margin: 0,
  },
  noteClearBtn: {
    padding: 4,
  },
  seriesCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 10,
  },
  seriesTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  seriesTitleCol: {
    flex: 1,
    minWidth: 0,
    paddingRight: 8,
  },
  seriesNameText: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 19,
  },
  seriesFreqPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
    flexShrink: 0,
  },
  seriesFreqText: {
    fontSize: 11,
    fontWeight: '700',
  },
  seriesMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 11,
    borderWidth: 1,
    paddingVertical: 7,
    paddingHorizontal: 6,
  },
  seriesMetaItem: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 4,
    minWidth: 0,
  },
  seriesMetaLabel: {
    fontSize: 10,
    fontWeight: '600',
  },
  seriesMetaValue: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 1,
  },
  bottomActionBar: {
    paddingTop: 10,
    borderTopWidth: 1,
  },
  bottomActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cancelBtn: {
    flex: 1,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  primarySaveBtn: {
    flex: 1.8,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
    elevation: 4,
  },
  primaryBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  primarySaveBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
});
