import React, { useState, useEffect, useMemo, useCallback, useLayoutEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  TouchableOpacity,
  Platform,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Switch } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import MuiDateTimePicker from '../components/MuiDateTimePicker';
import CommonBottomSheetModal from '../components/CommonBottomSheetModal';
import ResponsiveBottomSheet from '../components/ResponsiveBottomSheet';
import SearchableItemPickerModal from '../components/SearchableItemPickerModal';
import LoanGuideModal from '../components/LoanGuideModal';
import { calculateEMI } from '../services/loanCalculations';
import { createLoan, getLoanById, updateLoan, deleteLoan } from '../services/loans';
import { getSources } from '../services/sources';
import { getCategories } from '../services/categories';
import { formatCompactAmount } from '../utils/numberUtils';
import { getReadableColor, getSoftTint } from '../utils/budgetDashboardUtils';
import {
  DIRECTION_META,
  normalizeDirection,
  findLoanTypeMeta,
  getQuickLoanTypes,
  sortLoanTypesForDirection,
  pickDefaultCategoryId,
  buildSuggestedLoanTitle,
  parseLoanAmountInput,
  applyQuickAmountAdd,
  formatRupeesPlain,
  buildPlainLanguageSummary,
  validateLoanForm,
  buildLoanSubmitPayload,
  computeGridTileWidth,
  getLoanFormLayout,
} from '../utils/loanFormUtils';

const QUICK_AMOUNT_DELTAS = [500, 1000, 5000, 10000];
const QUICK_TENURE_MONTHS = ['3', '6', '12', '24', '36'];

function asDate(value) {
  if (!value) return new Date();
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? new Date() : value;
  }
  const parsed = new Date(String(value).trim());
  if (!Number.isNaN(parsed.getTime())) return parsed;
  console.warn('[LoanForm] Invalid loan_start_date:', value);
  return new Date();
}

function getInitialDate(value) {
  if (!value) return new Date().toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function getLocalDayKey(dateObj) {
  const d = asDate(dateObj);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateFriendly(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';

  const day = String(d.getDate()).padStart(2, '0');
  const month = d.toLocaleString('en-IN', { month: 'short' });
  const year = d.getFullYear();
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;

  return `${day} ${month} ${year}, ${hours}:${minutes} ${ampm}`;
}

function getQuickDateTag(value) {
  const targetKey = getLocalDayKey(value);
  const now = new Date();
  if (targetKey === getLocalDayKey(now)) return 'Today';
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (targetKey === getLocalDayKey(yesterday)) return 'Yesterday';
  return '';
}

export default function LoanFormScreen({ navigation, route }) {
  const { theme, isDarkMode } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const rawId = route?.params?.id ?? route?.params?.loanId;
  const editId = rawId != null && rawId !== '' ? Number(rawId) : null;
  const initialDirection = normalizeDirection(route?.params?.initialDirection);

  const [loanData, setLoanData] = useState({
    loan_name: '',
    loan_type: initialDirection === 'LENT' ? 'Friend' : 'Other',
    lender: '',
    loan_direction: initialDirection,
    principal_amount: '',
    interest_rate: '0',
    loan_start_date: new Date().toISOString(),
    tenure_months: '',
    emi_amount: '',
    emi_day: '',
    outstanding_amount: '',
    notes: '',
  });

  const [errors, setErrors] = useState({});
  const [loadingLoan, setLoadingLoan] = useState(!!editId);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [hasEmi, setHasEmi] = useState(false);
  const [showOptionalDetails, setShowOptionalDetails] = useState(false);

  const [showTypePicker, setShowTypePicker] = useState(false);
  const [showStartPicker, setShowStartPicker] = useState(false);
  const [showDueDayPicker, setShowDueDayPicker] = useState(false);
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [showGuideModal, setShowGuideModal] = useState(false);

  const [sources, setSources] = useState([]);
  const [sourceId, setSourceId] = useState(null);
  const [categories, setCategories] = useState([]);
  const [categoryId, setCategoryId] = useState(null);
  const [measuredCardWidth, setMeasuredCardWidth] = useState(0);

  const loanNameTouchedRef = useRef(!!editId);
  const loanTypeTouchedRef = useRef(!!editId);
  const categoryManualRef = useRef(!!editId);
  const outstandingEditedRef = useRef(false);

  const layout = useMemo(
    () => getLoanFormLayout(windowWidth, insets?.bottom || 0),
    [windowWidth, insets?.bottom]
  );

  const direction = normalizeDirection(loanData.loan_direction);
  const cfg = DIRECTION_META[direction] || DIRECTION_META.BORROWED;

  const palette = useMemo(() => {
    const accent = direction === 'LENT' ? '#7C3AED' : '#2563EB';
    if (isDarkMode) {
      return {
        bg: theme?.bg || '#0B0F17',
        cardBg: theme?.cardBg || '#182234',
        surfaceSubtle: theme?.cardBgSecondary || '#1E293B',
        inputBg: '#11192A',
        inputBorder: '#334155',
        border: theme?.cardBorder || '#334155',
        divider: '#253248',
        textPrimary: theme?.textPrimary || '#F8FAFC',
        textSecondary: theme?.textSecondary || '#94A3B8',
        textMuted: '#64748B',
        accent,
        accentReadable: direction === 'LENT' ? '#C4B5FD' : '#93C5FD',
        accentSoft: direction === 'LENT' ? 'rgba(124, 58, 237, 0.20)' : 'rgba(37, 99, 235, 0.20)',
        accentBorder: direction === 'LENT' ? 'rgba(167, 139, 250, 0.42)' : 'rgba(96, 165, 250, 0.42)',
        heroBg: direction === 'LENT' ? '#4C1D95' : '#1E3A8A',
        heroBorder: direction === 'LENT' ? '#7C3AED' : '#3B82F6',
        stepWho: '#38BDF8',
        stepMoney: '#34D399',
        stepPlan: '#FBBF24',
        danger: '#F87171',
        dangerSoft: 'rgba(239, 68, 68, 0.16)',
        dangerBorder: 'rgba(248, 113, 113, 0.32)',
        success: '#34D399',
        successSoft: 'rgba(16, 185, 129, 0.14)',
        successBorder: 'rgba(52, 211, 153, 0.30)',
        sheetHandle: '#475569',
      };
    }

    return {
      bg: theme?.bg || '#F4F7FC',
      cardBg: theme?.cardBg || '#FFFFFF',
      surfaceSubtle: theme?.cardBgSecondary || '#F1F5F9',
      inputBg: '#F8FAFC',
      inputBorder: '#CBD5E1',
      border: theme?.cardBorder || '#E2E8F0',
      divider: '#E2E8F0',
      textPrimary: theme?.textPrimary || '#0F172A',
      textSecondary: theme?.textSecondary || '#475569',
      textMuted: '#64748B',
      accent,
      accentReadable: accent,
      accentSoft: direction === 'LENT' ? '#F3EEFF' : '#ECF3FF',
      accentBorder: direction === 'LENT' ? '#C4B5FD' : '#93C5FD',
      heroBg: direction === 'LENT' ? '#6D28D9' : '#1D4ED8',
      heroBorder: direction === 'LENT' ? '#5B21B6' : '#1E40AF',
      stepWho: '#0284C7',
      stepMoney: '#059669',
      stepPlan: '#D97706',
      danger: '#DC2626',
      dangerSoft: '#FEF2F2',
      dangerBorder: '#FECACA',
      success: '#059669',
      successSoft: '#ECFDF5',
      successBorder: '#A7F3D0',
      sheetHandle: '#CBD5E1',
    };
  }, [isDarkMode, theme, direction]);

  useLayoutEffect(() => {
    if (typeof navigation?.setOptions !== 'function') return;
    navigation.setOptions({
      title: editId ? cfg.headerEditTitle : cfg.headerAddTitle,
      headerRight: () => (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => setShowGuideModal(true)}
          style={[
            styles.headerGuidePill,
            {
              backgroundColor: isDarkMode ? '#2D2006' : '#FEF3C7',
              borderColor: isDarkMode ? '#78350F' : '#FDE68A',
            },
          ]}
        >
          <MaterialCommunityIcons
            name="lightbulb-on-outline"
            size={15}
            color={isDarkMode ? '#FBBF24' : '#D97706'}
          />
          <Text
            style={[
              styles.headerGuidePillText,
              { color: isDarkMode ? '#FDE68A' : '#92400E' },
            ]}
          >
            Guide
          </Text>
        </TouchableOpacity>
      ),
    });
  }, [navigation, editId, cfg.headerEditTitle, cfg.headerAddTitle, isDarkMode]);

  // Load existing loan or lent record when editing
  useEffect(() => {
    if (!editId) return undefined;

    let mounted = true;
    async function loadLoan() {
      try {
        setLoadingLoan(true);
        const d = await getLoanById(editId);
        if (!mounted || !d) return;

        loanNameTouchedRef.current = true;
        loanTypeTouchedRef.current = true;
        categoryManualRef.current = true;
        outstandingEditedRef.current = false;

        setLoanData({
          loan_name: d.loan_name || '',
          loan_type: d.loan_type || 'Other',
          lender: d.lender || '',
          loan_direction: normalizeDirection(d.loan_direction),
          principal_amount: d.principal_amount != null ? String(d.principal_amount) : '',
          interest_rate: d.interest_rate != null ? String(d.interest_rate) : '0',
          loan_start_date: getInitialDate(d.loan_start_date),
          tenure_months: d.tenure_months != null && Number(d.tenure_months) > 0 ? String(d.tenure_months) : '',
          emi_amount: d.emi_amount != null && Number(d.emi_amount) > 0 ? String(d.emi_amount) : '',
          emi_day: d.emi_day != null && Number(d.emi_day) > 0 ? String(d.emi_day) : '',
          outstanding_amount: d.outstanding_amount != null ? String(d.outstanding_amount) : '',
          notes: d.notes || '',
          created_at: d.created_at,
          updated_at: d.updated_at,
          status: d.status,
          principal_paid: d.principal_paid || 0,
        });

        if (d.source_id != null) setSourceId(d.source_id);
        if (d.category_id != null) setCategoryId(d.category_id);

        if (
          Number(d.interest_rate) > 0 ||
          Number(d.tenure_months) > 0 ||
          Number(d.emi_amount) > 0 ||
          Number(d.emi_day) > 0
        ) {
          setHasEmi(true);
        }
      } catch (e) {
        console.error('Failed to load loan:', e);
        if (mounted) {
          setErrors({ form: e?.message || 'Failed to load loan' });
        }
      } finally {
        if (mounted) setLoadingLoan(false);
      }
    }

    loadLoan();
    return () => {
      mounted = false;
    };
  }, [editId]);

  // Load accounts
  useEffect(() => {
    let mounted = true;
    async function loadSources() {
      try {
        const src = await getSources(true);
        if (!mounted) return;
        const safeSrc = Array.isArray(src) ? src : [];
        setSources(safeSrc);
        if (!editId && safeSrc.length > 0) {
          setSourceId((previous) => previous ?? safeSrc[0].id);
        }
      } catch (e) {
        console.warn('Failed to load sources', e);
      }
    }
    loadSources();
    return () => {
      mounted = false;
    };
  }, [editId]);

  // Load categories
  useEffect(() => {
    let mounted = true;
    async function loadCategories() {
      try {
        const cats = await getCategories(true);
        if (!mounted) return;
        setCategories(Array.isArray(cats) ? cats : []);
      } catch (e) {
        console.warn('Failed to load categories', e);
      }
    }
    loadCategories();
    return () => {
      mounted = false;
    };
  }, []);

  // Auto-select sensible default category in Create mode unless user chose manually
  useEffect(() => {
    if (editId || categories.length === 0 || categoryManualRef.current) return;
    const defaultCatId = pickDefaultCategoryId(direction, categories);
    if (defaultCatId != null) {
      setCategoryId(defaultCatId);
      setErrors((prev) => {
        if (!prev.categoryId) return prev;
        const next = { ...prev };
        delete next.categoryId;
        return next;
      });
    }
  }, [editId, direction, categories]);

  const setField = useCallback((key, value) => {
    setLoanData((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!previous[key] && !previous.form) return previous;
      const next = { ...previous };
      delete next[key];
      delete next.form;
      return next;
    });
  }, []);

  const handleDirectionChange = useCallback(
    (nextDir) => {
      const normalized = normalizeDirection(nextDir);
      if (normalized === direction) return;

      setLoanData((previous) => ({
        ...previous,
        loan_direction: normalized,
        loan_type:
          !editId && !loanTypeTouchedRef.current
            ? normalized === 'LENT'
              ? 'Friend'
              : 'Other'
            : previous.loan_type,
      }));

      if (!editId) {
        categoryManualRef.current = false;
        setCategoryId(pickDefaultCategoryId(normalized, categories));
      }
      setErrors((prev) => {
        if (!prev.categoryId && !prev.loan_name) return prev;
        const next = { ...prev };
        delete next.categoryId;
        delete next.loan_name;
        return next;
      });
    },
    [direction, editId, categories]
  );

  const suggestedTitle = useMemo(
    () =>
      buildSuggestedLoanTitle({
        direction,
        lender: loanData.lender,
        loanType: loanData.loan_type,
      }),
    [direction, loanData.lender, loanData.loan_type]
  );

  const resolvedTitle = useMemo(() => {
    const manual = String(loanData.loan_name || '').trim();
    if (editId) return manual;
    if (manual) return manual;
    return suggestedTitle;
  }, [editId, loanData.loan_name, suggestedTitle]);

  const quickTypes = useMemo(
    () => getQuickLoanTypes(direction, loanData.loan_type),
    [direction, loanData.loan_type]
  );

  const sortedAllTypes = useMemo(() => sortLoanTypesForDirection(direction), [direction]);

  const searchableQuickTypes = useMemo(
    () =>
      quickTypes.map((item) => ({
        id: item.key,
        name: item.label,
        icon: item.icon,
        color: item.color,
      })),
    [quickTypes]
  );

  const searchableLoanTypes = useMemo(() => {
    const mapped = sortedAllTypes.map((item) => ({
      id: item.key,
      name: item.label,
      icon: item.icon,
      color: item.color,
    }));
    const currentMeta = findLoanTypeMeta(loanData.loan_type);
    if (
      currentMeta?.key &&
      !mapped.some((m) => m.id.toLowerCase() === currentMeta.key.toLowerCase())
    ) {
      mapped.unshift({
        id: currentMeta.key,
        name: currentMeta.label,
        icon: currentMeta.icon,
        color: currentMeta.color,
      });
    }
    return mapped;
  }, [sortedAllTypes, loanData.loan_type]);

  const directionCategories = useMemo(() => {
    const expectedType = direction === 'LENT' ? 'expense' : 'income';
    return categories.filter(
      (cat) => String(cat.type || '').trim().toLowerCase() === expectedType
    );
  }, [categories, direction]);

  const selectedSource = useMemo(
    () => sources.find((s) => Number(s.id) === Number(sourceId)),
    [sources, sourceId]
  );

  const visibleAccounts = useMemo(() => {
    if (sources.length <= 6) return sources;
    const topFive = sources.slice(0, 5);
    if (selectedSource && !topFive.some((s) => Number(s.id) === Number(selectedSource.id))) {
      topFive[4] = selectedSource;
    }
    return topFive;
  }, [sources, selectedSource]);

  const selectedCategory = useMemo(
    () => categories.find((c) => Number(c.id) === Number(categoryId)),
    [categories, categoryId]
  );

  const calculatedEmiSuggestion = useMemo(() => {
    const principal = Number.parseFloat(loanData.principal_amount);
    const tenure = Number.parseInt(loanData.tenure_months, 10);
    const rate = Number.parseFloat(loanData.interest_rate || '0');
    if (!Number.isFinite(principal) || principal <= 0 || !Number.isFinite(tenure) || tenure <= 0) {
      return 0;
    }
    return Math.round(calculateEMI(principal, Number.isFinite(rate) && rate >= 0 ? rate : 0, tenure));
  }, [loanData.principal_amount, loanData.tenure_months, loanData.interest_rate]);

  const quickDateTag = useMemo(
    () => getQuickDateTag(loanData.loan_start_date),
    [loanData.loan_start_date]
  );

  const liveSummaryText = useMemo(
    () =>
      buildPlainLanguageSummary({
        direction,
        amount: loanData.principal_amount,
        personName: loanData.lender,
        title: resolvedTitle,
        sourceName: selectedSource?.name || '',
        dateLabel: quickDateTag || formatDateFriendly(loanData.loan_start_date),
        hasEmi,
        emiAmount: loanData.emi_amount,
        emiDay: loanData.emi_day,
        isEditMode: !!editId,
        outstandingAmount: loanData.outstanding_amount,
      }),
    [
      direction,
      loanData.principal_amount,
      loanData.lender,
      loanData.loan_start_date,
      loanData.emi_amount,
      loanData.emi_day,
      loanData.outstanding_amount,
      resolvedTitle,
      selectedSource?.name,
      quickDateTag,
      hasEmi,
      editId,
    ]
  );

  const setQuickDay = useCallback(
    (daysAgo) => {
      const existing = asDate(loanData.loan_start_date);
      const now = new Date();
      const target = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - daysAgo,
        existing.getHours(),
        existing.getMinutes(),
        0,
        0
      );
      setField('loan_start_date', target.toISOString());
    },
    [loanData.loan_start_date, setField]
  );

  async function submit() {
    if (submitting || deleting) return;

    const validation = validateLoanForm(loanData, {
      editId,
      sourceId,
      categoryId,
      resolvedTitle,
    });

    if (!validation.valid) {
      setErrors(validation.errors);
      if (validation.errors.categoryId) {
        setShowOptionalDetails(true);
      }
      if (validation.errors.emi_amount || validation.errors.interest_rate) {
        setHasEmi(true);
      }
      return;
    }

    let normalizedStartDate;
    try {
      const parsedStartDate = asDate(loanData.loan_start_date);
      if (Number.isNaN(parsedStartDate.getTime())) {
        throw new Error('Invalid date');
      }
      normalizedStartDate = parsedStartDate.toISOString();
    } catch (e) {
      setErrors((prev) => ({ ...prev, loan_start_date: 'Please choose a valid date' }));
      return;
    }

    const payload = buildLoanSubmitPayload(loanData, {
      editId,
      hasEmi,
      sourceId,
      categoryId,
      normalizedStartDate,
      resolvedTitle,
      outstandingEdited: outstandingEditedRef.current,
    });

    try {
      setSubmitting(true);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (editId) {
        await updateLoan(editId, payload);
      } else {
        await createLoan(payload);
      }
      navigation.goBack();
    } catch (e) {
      console.error('Save loan failed:', e);
      setErrors({ form: e?.message || 'Could not save right now. Please try again.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDelete() {
    if (!editId || deleting) return;
    try {
      setDeleting(true);
      await deleteLoan(editId);
      setShowConfirmDelete(false);
      navigation.popToTop();
    } catch (e) {
      console.error('Delete loan failed:', e);
      setShowConfirmDelete(false);
      setErrors({ form: e?.message || 'Failed to delete entry' });
    } finally {
      setDeleting(false);
    }
  }

  function handleCancel() {
    if (submitting || deleting) return;
    navigation.goBack();
  }

  if (loadingLoan) {
    return (
      <View style={[styles.loaderContainer, { backgroundColor: palette.bg }]}>
        <ActivityIndicator size="large" color={palette.accent} />
        <Text style={[styles.loaderText, { color: palette.textSecondary }]}>Loading details...</Text>
      </View>
    );
  }

  const selectedTypeMeta = findLoanTypeMeta(loanData.loan_type);
  const principalPaid = Number(loanData.principal_paid || 0);

  const fallbackInnerWidth = Math.max(200, windowWidth - layout.hPad * 2 - layout.cardPad * 2 - 2);
  const cardInnerWidth = measuredCardWidth > 0 ? measuredCardWidth : fallbackInnerWidth;
  const gridGap = 8;

  const typeCols = layout.isCompact ? 2 : 3;
  const typeTileWidth = computeGridTileWidth(cardInnerWidth, typeCols, gridGap);

  const hasMoreAccountsTile = sources.length > 6;
  const totalAccountSlots = visibleAccounts.length + (hasMoreAccountsTile ? 1 : 0);
  const accountCols = totalAccountSlots <= 1 ? 1 : 2;
  const accountTileWidth = computeGridTileWidth(cardInnerWidth, accountCols, gridGap);

  const heroAmountNumber = Number.parseFloat(parseLoanAmountInput(loanData.principal_amount)) || 0;
  const heroAmountDisplay = heroAmountNumber > 0 ? formatRupeesPlain(heroAmountNumber) : '₹0';
  const heroSubline = [
    String(loanData.lender || '').trim()
      ? `${direction === 'LENT' ? 'To' : 'From'} ${String(loanData.lender).trim()}`
      : cfg.cardHint,
    !editId && selectedSource?.name ? selectedSource.name : '',
    quickDateTag || formatDateFriendly(loanData.loan_start_date).split(',')[0],
  ]
    .filter(Boolean)
    .join(' · ');

  const cardSurfaceStyle = {
    backgroundColor: palette.cardBg,
    borderColor: palette.border,
    borderRadius: layout.cardRadius,
    padding: layout.cardPad,
    ...(isDarkMode ? {} : styles.cardShadowLight),
  };

  function renderSectionHeader({ icon, color, title, badge, rightContent }) {
    return (
      <View style={styles.cardHeaderRow}>
        <View style={styles.cardHeaderLeft}>
          <View
            style={[
              styles.cardHeaderIconBox,
              { backgroundColor: getSoftTint(color, isDarkMode ? 0.22 : 0.14) },
            ]}
          >
            <MaterialCommunityIcons name={icon} size={18} color={color} />
          </View>
          <Text numberOfLines={1} style={[styles.cardHeaderTitle, { color: palette.textPrimary }]}>
            {title}
          </Text>
          {badge ? (
            <View
              style={[
                styles.stepPill,
                { backgroundColor: getSoftTint(color, isDarkMode ? 0.18 : 0.12) },
              ]}
            >
              <Text style={[styles.stepPillText, { color }]}>{badge}</Text>
            </View>
          ) : null}
        </View>
        {rightContent || null}
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingHorizontal: layout.hPad,
            paddingBottom: layout.safeBottom + 24,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* TOP FORM ERROR BANNER */}
        {errors.form ? (
          <View
            style={[
              styles.formError,
              { backgroundColor: palette.dangerSoft, borderColor: palette.dangerBorder },
            ]}
          >
            <MaterialCommunityIcons name="alert-circle-outline" size={20} color={palette.danger} />
            <Text style={[styles.formErrorText, { color: palette.danger }]}>{errors.form}</Text>
          </View>
        ) : null}

        {/* 0. COLORFUL TOP HERO BANNER */}
        <View
          style={[
            styles.heroBanner,
            {
              backgroundColor: palette.heroBg,
              borderColor: palette.heroBorder,
              borderRadius: layout.cardRadius,
              padding: layout.cardPad + 2,
            },
          ]}
        >
          <View style={styles.heroOrbTopRight} />
          <View style={styles.heroOrbBottomLeft} />

          <View style={styles.heroTopRow}>
            <View style={styles.heroBadgeGroup}>
              <View style={styles.heroModePill}>
                <Text style={styles.heroModePillText}>
                  {editId ? `EDIT ${cfg.shortLabel.toUpperCase()}` : `NEW ${cfg.shortLabel.toUpperCase()}`}
                </Text>
              </View>
              <View style={styles.heroTypePill}>
                <MaterialCommunityIcons
                  name={selectedTypeMeta?.icon || 'tag-outline'}
                  size={12}
                  color="#FFFFFF"
                  style={{ marginRight: 4 }}
                />
                <Text numberOfLines={1} style={styles.heroTypePillText}>
                  {selectedTypeMeta?.label || loanData.loan_type}
                </Text>
              </View>
            </View>

            <View style={styles.heroMedallion}>
              <MaterialCommunityIcons name={cfg.icon} size={24} color="#FFFFFF" />
            </View>
          </View>

          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            style={[styles.heroAmountText, { fontSize: layout.amountFontSize + 4 }]}
          >
            {heroAmountDisplay}
          </Text>
          <Text numberOfLines={1} style={styles.heroSubtitle}>
            {heroSubline}
          </Text>
        </View>

        {/* 1. PLAIN-LANGUAGE DIRECTION CARDS */}
        <View style={styles.directionRow}>
          {['BORROWED', 'LENT'].map((dirKey) => {
            const meta = DIRECTION_META[dirKey];
            const active = direction === dirKey;
            const activeTint = getSoftTint(meta.color, isDarkMode ? 0.22 : 0.11);
            const activeColor = getReadableColor(meta.color, isDarkMode);

            return (
              <TouchableOpacity
                key={dirKey}
                activeOpacity={0.85}
                disabled={submitting}
                onPress={() => handleDirectionChange(dirKey)}
                style={[
                  styles.directionCard,
                  {
                    borderRadius: layout.cardRadius - 2,
                    backgroundColor: active ? activeTint : palette.cardBg,
                    borderColor: active ? meta.color : palette.border,
                    borderWidth: active ? 2 : 1,
                    ...(isDarkMode || active ? {} : styles.cardShadowLight),
                  },
                ]}
              >
                <View style={styles.directionCardTop}>
                  <View
                    style={[
                      styles.directionIconBadge,
                      {
                        backgroundColor: active
                          ? meta.color
                          : getSoftTint(meta.color, isDarkMode ? 0.18 : 0.12),
                      },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={meta.icon}
                      size={20}
                      color={active ? '#FFFFFF' : activeColor}
                    />
                  </View>

                  {active ? (
                    <View style={[styles.directionBadgePill, { backgroundColor: meta.color }]}>
                      <MaterialCommunityIcons name="check" size={11} color="#FFFFFF" />
                      <Text style={styles.directionBadgePillText}>{meta.cardBadge}</Text>
                    </View>
                  ) : (
                    <Text style={[styles.directionInactiveTag, { color: activeColor }]}>
                      {meta.cardBadge}
                    </Text>
                  )}
                </View>

                <Text
                  numberOfLines={1}
                  style={[
                    styles.directionCardTitle,
                    { color: active ? activeColor : palette.textPrimary },
                  ]}
                >
                  {meta.cardTitle}
                </Text>
                <Text
                  numberOfLines={2}
                  style={[styles.directionCardHint, { color: palette.textSecondary }]}
                >
                  {meta.cardHint}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* 2. WHO & TYPE CARD */}
        <View style={[styles.card, cardSurfaceStyle]}>
          <View
            onLayout={(e) => {
              const w = Math.floor(e?.nativeEvent?.layout?.width || 0);
              if (w > 120 && Math.abs(w - measuredCardWidth) > 2) {
                setMeasuredCardWidth(w);
              }
            }}
          >
            {renderSectionHeader({
              icon: 'account-heart-outline',
              color: palette.stepWho,
              title: 'Who & What Type',
              badge: 'Step 1',
            })}

            {/* WHO (PERSON / BANK) */}
            <Text style={[styles.fieldLabel, { color: palette.textPrimary }]}>{cfg.personQuestion}</Text>
            <View
              style={[
                styles.inputBox,
                {
                  backgroundColor: palette.inputBg,
                  borderColor: errors.loan_name ? palette.danger : palette.inputBorder,
                },
              ]}
            >
              <View
                style={[
                  styles.inputLeadingBadge,
                  { backgroundColor: getSoftTint(palette.stepWho, isDarkMode ? 0.22 : 0.14) },
                ]}
              >
                <MaterialCommunityIcons name="account-outline" size={17} color={palette.stepWho} />
              </View>
              <TextInput
                value={loanData.lender}
                onChangeText={(text) => setField('lender', text)}
                placeholder={cfg.personPlaceholder}
                placeholderTextColor={palette.textMuted}
                editable={!submitting}
                style={[styles.textInput, { color: palette.textPrimary }]}
                returnKeyType="next"
              />
              {loanData.lender ? (
                <TouchableOpacity onPress={() => setField('lender', '')} hitSlop={8}>
                  <MaterialCommunityIcons name="close-circle" size={18} color={palette.textMuted} />
                </TouchableOpacity>
              ) : null}
            </View>

            {/* SYMMETRIC TYPE GRID */}
            <View style={styles.sectionLabelRow}>
              <Text style={[styles.fieldLabel, { color: palette.textPrimary, marginBottom: 0 }]}>
                What type?
              </Text>
              <TouchableOpacity
                activeOpacity={0.78}
                onPress={() => setShowTypePicker(true)}
                style={[
                  styles.morePillBtn,
                  {
                    backgroundColor: getSoftTint(palette.stepWho, isDarkMode ? 0.18 : 0.1),
                    borderColor: getSoftTint(palette.stepWho, isDarkMode ? 0.36 : 0.24),
                  },
                ]}
              >
                <Text style={[styles.moreLinkText, { color: palette.stepWho }]}>All types</Text>
                <MaterialCommunityIcons name="chevron-right" size={15} color={palette.stepWho} />
              </TouchableOpacity>
            </View>

            <View style={[styles.uniformGrid, { gap: gridGap }]}>
              {quickTypes.map((item) => {
                const selected =
                  String(loanData.loan_type || '').toLowerCase() === item.key.toLowerCase();
                const itemColor = item.color || cfg.color;
                const readable = getReadableColor(itemColor, isDarkMode);

                return (
                  <TouchableOpacity
                    key={item.key}
                    activeOpacity={0.82}
                    disabled={submitting}
                    onPress={() => {
                      loanTypeTouchedRef.current = true;
                      setField('loan_type', item.key);
                    }}
                    style={[
                      styles.gridTileCard,
                      {
                        width: typeTileWidth,
                        backgroundColor: selected
                          ? getSoftTint(itemColor, isDarkMode ? 0.24 : 0.13)
                          : palette.surfaceSubtle,
                        borderColor: selected ? itemColor : palette.border,
                        borderWidth: selected ? 1.5 : 1,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.gridTileIconCircle,
                        {
                          backgroundColor: selected
                            ? itemColor
                            : getSoftTint(itemColor, isDarkMode ? 0.22 : 0.15),
                        },
                      ]}
                    >
                      <MaterialCommunityIcons
                        name={item.icon || 'tag-outline'}
                        size={18}
                        color={selected ? '#FFFFFF' : readable}
                      />
                    </View>
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.gridTileLabel,
                        {
                          color: selected ? readable : palette.textPrimary,
                          fontWeight: selected ? '800' : '600',
                        },
                      ]}
                    >
                      {item.label}
                    </Text>
                    {selected ? (
                      <View style={[styles.tileCheckDot, { backgroundColor: itemColor }]}>
                        <MaterialCommunityIcons name="check" size={9} color="#FFFFFF" />
                      </View>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* SHORT NAME / TITLE */}
            <View style={[styles.sectionLabelRow, { marginTop: 14 }]}>
              <Text style={[styles.fieldLabel, { color: palette.textPrimary, marginBottom: 0 }]}>
                {cfg.titleQuestion}
              </Text>
              {!editId && !loanData.loan_name && suggestedTitle ? (
                <View
                  style={[
                    styles.autoBadge,
                    { backgroundColor: palette.accentSoft, borderColor: palette.accentBorder },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[styles.autoHintPill, { color: palette.accentReadable }]}
                  >
                    Auto: {suggestedTitle}
                  </Text>
                </View>
              ) : null}
            </View>

            <View
              style={[
                styles.inputBox,
                {
                  backgroundColor: palette.inputBg,
                  borderColor: errors.loan_name ? palette.danger : palette.inputBorder,
                },
              ]}
            >
              <View
                style={[
                  styles.inputLeadingBadge,
                  {
                    backgroundColor: getSoftTint(
                      selectedTypeMeta?.color || palette.accent,
                      isDarkMode ? 0.22 : 0.14
                    ),
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name={selectedTypeMeta?.icon || 'file-document-outline'}
                  size={17}
                  color={getReadableColor(selectedTypeMeta?.color || palette.accent, isDarkMode)}
                />
              </View>
              <TextInput
                value={loanData.loan_name}
                onChangeText={(text) => {
                  loanNameTouchedRef.current = text.trim().length > 0;
                  setField('loan_name', text);
                }}
                placeholder={suggestedTitle || cfg.titlePlaceholder}
                placeholderTextColor={palette.textMuted}
                editable={!submitting}
                style={[styles.textInput, { color: palette.textPrimary }]}
              />
              {loanData.loan_name ? (
                <TouchableOpacity
                  onPress={() => {
                    loanNameTouchedRef.current = false;
                    setField('loan_name', '');
                  }}
                  hitSlop={8}
                >
                  <MaterialCommunityIcons name="close-circle" size={18} color={palette.textMuted} />
                </TouchableOpacity>
              ) : null}
            </View>
            {errors.loan_name ? (
              <Text style={[styles.fieldError, { color: palette.danger }]}>{errors.loan_name}</Text>
            ) : null}
          </View>
        </View>

        {/* 3. HOW MUCH, ACCOUNT & DATE CARD */}
        <View style={[styles.card, cardSurfaceStyle]}>
          {renderSectionHeader({
            icon: 'cash-multiple',
            color: palette.stepMoney,
            title: 'Money & Date',
            badge: 'Step 2',
          })}

          {/* HERO AMOUNT BOX */}
          <Text style={[styles.fieldLabel, { color: palette.textPrimary }]}>{cfg.amountQuestion}</Text>
          <View
            style={[
              styles.amountBox,
              {
                backgroundColor: getSoftTint(palette.stepMoney, isDarkMode ? 0.14 : 0.08),
                borderColor: errors.principal_amount
                  ? palette.danger
                  : getSoftTint(palette.stepMoney, isDarkMode ? 0.45 : 0.35),
              },
            ]}
          >
            <View style={[styles.rupeeBadge, { backgroundColor: palette.stepMoney }]}>
              <Text style={styles.rupeeBadgeText}>₹</Text>
            </View>
            <TextInput
              value={loanData.principal_amount}
              onChangeText={(text) => setField('principal_amount', parseLoanAmountInput(text))}
              placeholder="0"
              placeholderTextColor={palette.textMuted}
              keyboardType={Platform.OS === 'ios' ? 'decimal-pad' : 'numeric'}
              editable={!submitting}
              style={[
                styles.amountInput,
                { color: palette.textPrimary, fontSize: layout.amountFontSize },
              ]}
            />
            {loanData.principal_amount ? (
              <TouchableOpacity
                onPress={() => setField('principal_amount', '')}
                style={[
                  styles.clearChip,
                  { backgroundColor: palette.cardBg, borderColor: palette.border },
                ]}
              >
                <Text style={[styles.clearChipText, { color: palette.textSecondary }]}>Clear</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {errors.principal_amount ? (
            <Text style={[styles.fieldError, { color: palette.danger }]}>
              {errors.principal_amount}
            </Text>
          ) : null}

          {/* EQUAL 4-COLUMN COMPACT ADD ROW */}
          <View style={styles.quickAmountRow}>
            {QUICK_AMOUNT_DELTAS.map((delta) => (
              <TouchableOpacity
                key={delta}
                activeOpacity={0.8}
                disabled={submitting}
                onPress={() =>
                  setField('principal_amount', applyQuickAmountAdd(loanData.principal_amount, delta))
                }
                style={[
                  styles.quickAddChip,
                  {
                    backgroundColor: getSoftTint(palette.stepMoney, isDarkMode ? 0.14 : 0.09),
                    borderColor: getSoftTint(palette.stepMoney, isDarkMode ? 0.34 : 0.26),
                  },
                ]}
              >
                <Text numberOfLines={1} style={[styles.quickAddText, { color: palette.stepMoney }]}>
                  +{formatCompactAmount(delta)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* REMAINING BALANCE (EDIT MODE ONLY) */}
          {editId ? (
            <View style={{ marginTop: 14 }}>
              <View style={styles.sectionLabelRow}>
                <Text style={[styles.fieldLabel, { color: palette.textPrimary, marginBottom: 0 }]}>
                  {cfg.outstandingLabel}
                </Text>
                {principalPaid > 0 ? (
                  <View
                    style={[
                      styles.paidBadgePill,
                      { backgroundColor: palette.successSoft, borderColor: palette.successBorder },
                    ]}
                  >
                    <Text style={[styles.paidHintText, { color: palette.success }]}>
                      Paid: {formatRupeesPlain(principalPaid)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <View
                style={[
                  styles.inputBox,
                  {
                    backgroundColor: palette.inputBg,
                    borderColor: errors.outstanding_amount ? palette.danger : palette.inputBorder,
                  },
                ]}
              >
                <View
                  style={[
                    styles.inputLeadingBadge,
                    { backgroundColor: palette.successSoft },
                  ]}
                >
                  <MaterialCommunityIcons name="wallet-outline" size={17} color={palette.success} />
                </View>
                <TextInput
                  value={loanData.outstanding_amount}
                  onChangeText={(text) => {
                    outstandingEditedRef.current = true;
                    setField('outstanding_amount', parseLoanAmountInput(text));
                  }}
                  placeholder="0"
                  placeholderTextColor={palette.textMuted}
                  keyboardType={Platform.OS === 'ios' ? 'decimal-pad' : 'numeric'}
                  editable={!submitting}
                  style={[styles.textInput, { color: palette.textPrimary }]}
                />
              </View>
              {errors.outstanding_amount ? (
                <Text style={[styles.fieldError, { color: palette.danger }]}>
                  {errors.outstanding_amount}
                </Text>
              ) : null}
            </View>
          ) : null}

          {/* SYMMETRIC ACCOUNT GRID (CREATE MODE ONLY) */}
          {!editId ? (
            <View style={{ marginTop: 14 }}>
              <View style={styles.sectionLabelRow}>
                <Text style={[styles.fieldLabel, { color: palette.textPrimary, marginBottom: 0 }]}>
                  {cfg.sourceQuestion}
                </Text>
                {sources.length > 6 ? (
                  <TouchableOpacity
                    activeOpacity={0.78}
                    onPress={() => setShowSourcePicker(true)}
                    style={[
                      styles.morePillBtn,
                      {
                        backgroundColor: getSoftTint(palette.stepMoney, isDarkMode ? 0.18 : 0.1),
                        borderColor: getSoftTint(palette.stepMoney, isDarkMode ? 0.36 : 0.24),
                      },
                    ]}
                  >
                    <Text style={[styles.moreLinkText, { color: palette.stepMoney }]}>
                      All ({sources.length})
                    </Text>
                    <MaterialCommunityIcons name="chevron-right" size={15} color={palette.stepMoney} />
                  </TouchableOpacity>
                ) : null}
              </View>

              {visibleAccounts.length > 0 ? (
                <View style={[styles.uniformGrid, { gap: gridGap }]}>
                  {visibleAccounts.map((src) => {
                    const selected = Number(src.id) === Number(sourceId);
                    const srcColor = src.color || cfg.color;
                    const readable = getReadableColor(srcColor, isDarkMode);
                    return (
                      <TouchableOpacity
                        key={src.id}
                        activeOpacity={0.82}
                        disabled={submitting}
                        onPress={() => {
                          setSourceId(src.id);
                          setErrors((prev) => {
                            if (!prev.sourceId) return prev;
                            const next = { ...prev };
                            delete next.sourceId;
                            return next;
                          });
                        }}
                        style={[
                          styles.accountTileCard,
                          {
                            width: accountTileWidth,
                            paddingRight: selected ? 20 : 10,
                            backgroundColor: selected
                              ? getSoftTint(srcColor, isDarkMode ? 0.24 : 0.13)
                              : palette.surfaceSubtle,
                            borderColor: selected ? srcColor : palette.border,
                            borderWidth: selected ? 1.5 : 1,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.accountTileIconCircle,
                            {
                              backgroundColor: selected
                                ? srcColor
                                : getSoftTint(srcColor, isDarkMode ? 0.22 : 0.15),
                            },
                          ]}
                        >
                          <MaterialCommunityIcons
                            name={src.icon || 'wallet-outline'}
                            size={16}
                            color={selected ? '#FFFFFF' : readable}
                          />
                        </View>
                        <Text
                          numberOfLines={2}
                          style={[
                            styles.accountTileLabel,
                            {
                              color: selected ? readable : palette.textPrimary,
                              fontWeight: selected ? '800' : '600',
                            },
                          ]}
                        >
                          {src.name}
                        </Text>
                        {selected ? (
                          <View style={[styles.tileCheckDot, { backgroundColor: srcColor }]}>
                            <MaterialCommunityIcons name="check" size={9} color="#FFFFFF" />
                          </View>
                        ) : null}
                      </TouchableOpacity>
                    );
                  })}

                  {hasMoreAccountsTile ? (
                    <TouchableOpacity
                      activeOpacity={0.82}
                      onPress={() => setShowSourcePicker(true)}
                      style={[
                        styles.accountTileCard,
                        {
                          width: accountTileWidth,
                          backgroundColor: palette.surfaceSubtle,
                          borderColor: palette.border,
                          borderStyle: 'dashed',
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.accountTileIconCircle,
                          { backgroundColor: getSoftTint(palette.accent, isDarkMode ? 0.22 : 0.12) },
                        ]}
                      >
                        <MaterialCommunityIcons
                          name="dots-horizontal"
                          size={16}
                          color={palette.accentReadable}
                        />
                      </View>
                      <Text
                        numberOfLines={2}
                        style={[styles.accountTileLabel, { color: palette.accentReadable, fontWeight: '700' }]}
                      >
                        More ({sources.length - 5})
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => setShowSourcePicker(true)}
                  style={[
                    styles.selectRowBtn,
                    { backgroundColor: palette.inputBg, borderColor: palette.inputBorder },
                  ]}
                >
                  <Text style={[styles.selectRowText, { color: palette.textSecondary }]}>
                    {selectedSource?.name || 'No accounts found — tap to check'}
                  </Text>
                  <MaterialCommunityIcons name="chevron-down" size={20} color={palette.textMuted} />
                </TouchableOpacity>
              )}

              {errors.sourceId ? (
                <Text style={[styles.fieldError, { color: palette.danger }]}>{errors.sourceId}</Text>
              ) : null}
            </View>
          ) : null}

          {/* DATE QUICK SHORTCUTS */}
          <View style={{ marginTop: 14 }}>
            <Text style={[styles.fieldLabel, { color: palette.textPrimary }]}>{cfg.dateQuestion}</Text>
            <View style={styles.dateQuickRow}>
              <TouchableOpacity
                activeOpacity={0.82}
                disabled={submitting}
                onPress={() => setQuickDay(0)}
                style={[
                  styles.dateQuickChip,
                  {
                    backgroundColor: quickDateTag === 'Today' ? palette.accent : palette.surfaceSubtle,
                    borderColor: quickDateTag === 'Today' ? palette.accent : palette.border,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name="calendar-today"
                  size={15}
                  color={quickDateTag === 'Today' ? '#FFFFFF' : palette.accentReadable}
                  style={{ marginRight: 5 }}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.dateQuickText,
                    { color: quickDateTag === 'Today' ? '#FFFFFF' : palette.textPrimary },
                  ]}
                >
                  Today
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.82}
                disabled={submitting}
                onPress={() => setQuickDay(1)}
                style={[
                  styles.dateQuickChip,
                  {
                    backgroundColor:
                      quickDateTag === 'Yesterday' ? palette.accent : palette.surfaceSubtle,
                    borderColor: quickDateTag === 'Yesterday' ? palette.accent : palette.border,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name="calendar-arrow-left"
                  size={15}
                  color={quickDateTag === 'Yesterday' ? '#FFFFFF' : palette.accentReadable}
                  style={{ marginRight: 5 }}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.dateQuickText,
                    { color: quickDateTag === 'Yesterday' ? '#FFFFFF' : palette.textPrimary },
                  ]}
                >
                  Yesterday
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.82}
                disabled={submitting}
                onPress={() => setShowStartPicker(true)}
                style={[
                  styles.dateQuickChip,
                  {
                    backgroundColor: !quickDateTag ? palette.accent : palette.surfaceSubtle,
                    borderColor: !quickDateTag ? palette.accent : palette.border,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name="calendar-edit"
                  size={15}
                  color={!quickDateTag ? '#FFFFFF' : palette.accentReadable}
                  style={{ marginRight: 5 }}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.dateQuickText,
                    { color: !quickDateTag ? '#FFFFFF' : palette.textPrimary },
                  ]}
                >
                  Pick Date
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              activeOpacity={0.78}
              onPress={() => setShowStartPicker(true)}
              style={[
                styles.datePreviewPill,
                { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
              ]}
            >
              <MaterialCommunityIcons name="clock-outline" size={14} color={palette.accentReadable} />
              <Text style={[styles.datePreviewText, { color: palette.textSecondary }]}>
                {formatDateFriendly(loanData.loan_start_date)} · Tap to adjust time
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* 4. OPTIONAL MONTHLY PAYMENT (EMI) + NOTE + ADVANCED CATEGORY */}
        <View style={[styles.card, cardSurfaceStyle]}>
          {renderSectionHeader({
            icon: 'calendar-sync-outline',
            color: palette.stepPlan,
            title: 'Monthly Plan & Note',
            badge: 'Optional',
          })}

          {/* MONTHLY PLAN TOGGLE */}
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => setHasEmi((prev) => !prev)}
            style={[
              styles.switchCardRow,
              {
                backgroundColor: hasEmi
                  ? getSoftTint(palette.stepPlan, isDarkMode ? 0.16 : 0.1)
                  : palette.surfaceSubtle,
                borderColor: hasEmi
                  ? getSoftTint(palette.stepPlan, isDarkMode ? 0.42 : 0.32)
                  : palette.border,
              },
            ]}
          >
            <View
              style={[
                styles.switchIconCircle,
                {
                  backgroundColor: hasEmi
                    ? palette.stepPlan
                    : getSoftTint(palette.stepPlan, isDarkMode ? 0.2 : 0.14),
                },
              ]}
            >
              <MaterialCommunityIcons
                name="calendar-sync-outline"
                size={20}
                color={hasEmi ? '#FFFFFF' : palette.stepPlan}
              />
            </View>
            <View style={styles.switchTextWrap}>
              <Text style={[styles.switchLabel, { color: palette.textPrimary }]}>{cfg.emiQuestion}</Text>
              <Text style={[styles.switchHint, { color: palette.textSecondary }]}>{cfg.emiHint}</Text>
            </View>
            <Switch value={hasEmi} onValueChange={setHasEmi} color={palette.stepPlan} />
          </TouchableOpacity>

          {hasEmi ? (
            <View style={[styles.emiPanel, { borderTopColor: palette.divider }]}>
              {/* HOW MANY MONTHS + EQUAL 5-COL BAR */}
              <Text style={[styles.fieldLabel, { color: palette.textPrimary }]}>
                How many months? (Optional)
              </Text>
              <View style={styles.quickTenureRow}>
                {QUICK_TENURE_MONTHS.map((m) => {
                  const active = String(loanData.tenure_months) === m;
                  return (
                    <TouchableOpacity
                      key={m}
                      activeOpacity={0.8}
                      onPress={() => setField('tenure_months', m)}
                      style={[
                        styles.tenurePill,
                        {
                          backgroundColor: active ? palette.stepPlan : palette.surfaceSubtle,
                          borderColor: active ? palette.stepPlan : palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.tenurePillText,
                          { color: active ? '#FFFFFF' : palette.textPrimary },
                        ]}
                      >
                        {m}m
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={layout.isCompact ? styles.stackedRow : styles.splitRow}>
                <View style={layout.isCompact ? styles.fullCol : styles.halfCol}>
                  <Text style={[styles.subLabel, { color: palette.textSecondary }]}>Total months</Text>
                  <View
                    style={[
                      styles.inputBox,
                      { backgroundColor: palette.inputBg, borderColor: palette.inputBorder },
                    ]}
                  >
                    <View
                      style={[
                        styles.inputLeadingBadge,
                        { backgroundColor: getSoftTint(palette.stepPlan, isDarkMode ? 0.2 : 0.14) },
                      ]}
                    >
                      <MaterialCommunityIcons name="calendar-range" size={16} color={palette.stepPlan} />
                    </View>
                    <TextInput
                      value={loanData.tenure_months}
                      onChangeText={(text) => setField('tenure_months', parseLoanAmountInput(text))}
                      placeholder="e.g. 12"
                      placeholderTextColor={palette.textMuted}
                      keyboardType="numeric"
                      editable={!submitting}
                      style={[styles.textInput, { color: palette.textPrimary }]}
                    />
                  </View>
                </View>

                <View style={layout.isCompact ? styles.fullCol : styles.halfCol}>
                  <Text style={[styles.subLabel, { color: palette.textSecondary }]}>
                    Yearly interest %
                  </Text>
                  <View
                    style={[
                      styles.inputBox,
                      {
                        backgroundColor: palette.inputBg,
                        borderColor: errors.interest_rate ? palette.danger : palette.inputBorder,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.inputLeadingBadge,
                        { backgroundColor: getSoftTint(palette.stepPlan, isDarkMode ? 0.2 : 0.14) },
                      ]}
                    >
                      <MaterialCommunityIcons name="percent-outline" size={16} color={palette.stepPlan} />
                    </View>
                    <TextInput
                      value={loanData.interest_rate}
                      onChangeText={(text) => setField('interest_rate', parseLoanAmountInput(text))}
                      placeholder="0"
                      placeholderTextColor={palette.textMuted}
                      keyboardType={Platform.OS === 'ios' ? 'decimal-pad' : 'numeric'}
                      editable={!submitting}
                      style={[styles.textInput, { color: palette.textPrimary }]}
                    />
                  </View>
                  {errors.interest_rate ? (
                    <Text style={[styles.fieldError, { color: palette.danger }]}>
                      {errors.interest_rate}
                    </Text>
                  ) : null}
                </View>
              </View>

              {/* MONTHLY PAYMENT + AUTO-CALC HELPER */}
              <View style={[styles.sectionLabelRow, { marginTop: 12 }]}>
                <Text style={[styles.subLabel, { color: palette.textSecondary, marginBottom: 0 }]}>
                  {cfg.emiAmountLabel}
                </Text>
                {calculatedEmiSuggestion > 0 ? (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => setField('emi_amount', String(calculatedEmiSuggestion))}
                    style={[
                      styles.autoCalcChip,
                      { backgroundColor: palette.successSoft, borderColor: palette.successBorder },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name="calculator-variant-outline"
                      size={13}
                      color={palette.success}
                    />
                    <Text style={[styles.autoCalcText, { color: palette.success }]}>
                      Use {formatRupeesPlain(calculatedEmiSuggestion)}/mo
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              <View
                style={[
                  styles.inputBox,
                  {
                    backgroundColor: palette.inputBg,
                    borderColor: errors.emi_amount ? palette.danger : palette.inputBorder,
                  },
                ]}
              >
                <View
                  style={[
                    styles.inputLeadingBadge,
                    { backgroundColor: palette.successSoft },
                  ]}
                >
                  <MaterialCommunityIcons name="cash" size={17} color={palette.success} />
                </View>
                <TextInput
                  value={loanData.emi_amount}
                  onChangeText={(text) => setField('emi_amount', parseLoanAmountInput(text))}
                  placeholder="0"
                  placeholderTextColor={palette.textMuted}
                  keyboardType={Platform.OS === 'ios' ? 'decimal-pad' : 'numeric'}
                  editable={!submitting}
                  style={[styles.textInput, { color: palette.textPrimary }]}
                />
              </View>
              {errors.emi_amount ? (
                <Text style={[styles.fieldError, { color: palette.danger }]}>{errors.emi_amount}</Text>
              ) : null}

              {/* WHICH DAY EVERY MONTH */}
              <Text style={[styles.subLabel, { color: palette.textSecondary, marginTop: 12 }]}>
                Which day every month?
              </Text>
              <TouchableOpacity
                activeOpacity={0.8}
                disabled={submitting}
                onPress={() => setShowDueDayPicker(true)}
                style={[
                  styles.selectRowBtn,
                  { backgroundColor: palette.inputBg, borderColor: palette.inputBorder },
                ]}
              >
                <View style={styles.selectRowLeft}>
                  <View
                    style={[
                      styles.inputLeadingBadge,
                      { backgroundColor: getSoftTint(palette.stepPlan, isDarkMode ? 0.2 : 0.14) },
                    ]}
                  >
                    <MaterialCommunityIcons name="calendar-clock" size={17} color={palette.stepPlan} />
                  </View>
                  <Text style={[styles.selectRowText, { color: palette.textPrimary }]}>
                    {loanData.emi_day
                      ? `Day ${loanData.emi_day} of every month`
                      : 'Tap to pick monthly reminder day'}
                  </Text>
                </View>
                <MaterialCommunityIcons name="chevron-down" size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>
          ) : null}

          {/* OPTIONAL NOTE */}
          <View style={[styles.divider, { backgroundColor: palette.divider, marginTop: 14 }]} />
          <Text style={[styles.fieldLabel, { color: palette.textPrimary }]}>
            Short note (Optional)
          </Text>
          <View
            style={[
              styles.inputBox,
              styles.noteBox,
              { backgroundColor: palette.inputBg, borderColor: palette.inputBorder },
            ]}
          >
            <View
              style={[
                styles.inputLeadingBadge,
                {
                  marginTop: 4,
                  backgroundColor: getSoftTint(palette.accent, isDarkMode ? 0.2 : 0.12),
                },
              ]}
            >
              <MaterialCommunityIcons
                name="note-text-outline"
                size={16}
                color={palette.accentReadable}
              />
            </View>
            <TextInput
              value={loanData.notes}
              onChangeText={(text) => setField('notes', text)}
              placeholder="e.g. For hospital bill or return next month"
              placeholderTextColor={palette.textMuted}
              multiline
              editable={!submitting}
              style={[styles.textInput, styles.noteInput, { color: palette.textPrimary }]}
            />
          </View>

          {/* COLLAPSIBLE AUTO-SELECTED CATEGORY (FOR ADVANCED USERS) */}
          {!editId ? (
            <View style={{ marginTop: 12 }}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setShowOptionalDetails((prev) => !prev)}
                style={[
                  styles.advancedToggleRow,
                  {
                    backgroundColor: errors.categoryId ? palette.dangerSoft : palette.surfaceSubtle,
                    borderColor: errors.categoryId ? palette.dangerBorder : palette.border,
                  },
                ]}
              >
                <View style={styles.selectRowLeft}>
                  <View
                    style={[
                      styles.categoryMiniDot,
                      {
                        backgroundColor: errors.categoryId
                          ? palette.dangerSoft
                          : getSoftTint(selectedCategory?.color || palette.accent, isDarkMode ? 0.24 : 0.16),
                      },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={selectedCategory?.icon || 'shape-outline'}
                      size={14}
                      color={
                        errors.categoryId
                          ? palette.danger
                          : getReadableColor(selectedCategory?.color || palette.accent, isDarkMode)
                      }
                    />
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.advancedToggleText,
                      { color: errors.categoryId ? palette.danger : palette.textSecondary },
                    ]}
                  >
                    Category: {selectedCategory?.name || 'Select category'}
                  </Text>
                </View>
                <Text style={[styles.moreLinkText, { color: palette.accentReadable }]}>
                  {showOptionalDetails ? 'Hide' : 'Change'}
                </Text>
              </TouchableOpacity>

              {showOptionalDetails ? (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => setShowCategoryPicker(true)}
                  style={[
                    styles.selectRowBtn,
                    {
                      marginTop: 8,
                      backgroundColor: palette.inputBg,
                      borderColor: errors.categoryId ? palette.danger : palette.inputBorder,
                    },
                  ]}
                >
                  <View style={styles.selectRowLeft}>
                    <View
                      style={[
                        styles.inputLeadingBadge,
                        {
                          backgroundColor: getSoftTint(
                            selectedCategory?.color || palette.accent,
                            isDarkMode ? 0.22 : 0.14
                          ),
                        },
                      ]}
                    >
                      <MaterialCommunityIcons
                        name={selectedCategory?.icon || 'shape-outline'}
                        size={17}
                        color={getReadableColor(
                          selectedCategory?.color || palette.accent,
                          isDarkMode
                        )}
                      />
                    </View>
                    <Text style={[styles.selectRowText, { color: palette.textPrimary }]}>
                      {selectedCategory?.name || 'Pick a category'}
                    </Text>
                  </View>
                  <MaterialCommunityIcons name="chevron-down" size={20} color={palette.textMuted} />
                </TouchableOpacity>
              ) : null}

              {errors.categoryId ? (
                <Text style={[styles.fieldError, { color: palette.danger }]}>
                  {errors.categoryId}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* 5. VIBRANT PLAIN-LANGUAGE CHECK SUMMARY */}
        <View
          style={[
            styles.summaryBanner,
            {
              backgroundColor: palette.cardBg,
              borderColor: palette.accentBorder,
              borderLeftColor: palette.accent,
              borderRadius: layout.cardRadius - 2,
              ...(isDarkMode ? {} : styles.cardShadowLight),
            },
          ]}
        >
          <View style={[styles.summaryIconCircle, { backgroundColor: palette.accentSoft }]}>
            <MaterialCommunityIcons
              name="check-decagram-outline"
              size={19}
              color={palette.accentReadable}
            />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.summaryHeading, { color: palette.accentReadable }]}>
              Quick Check Before Saving
            </Text>
            <Text style={[styles.summaryText, { color: palette.textPrimary }]}>
              {liveSummaryText}
            </Text>
          </View>
        </View>

        {/* 6. ALIGNED PRIMARY ACTIONS */}
        <View style={styles.actionRow}>
          <TouchableOpacity
            activeOpacity={0.82}
            disabled={submitting || deleting}
            onPress={handleCancel}
            style={[
              styles.cancelButton,
              { backgroundColor: palette.cardBg, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.cancelButtonText, { color: palette.textSecondary }]}>Cancel</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.88}
            disabled={submitting || deleting}
            onPress={submit}
            style={[
              styles.saveButton,
              {
                backgroundColor: palette.accent,
                shadowColor: palette.accent,
                opacity: submitting || deleting ? 0.72 : 1,
              },
            ]}
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 8 }} />
            ) : (
              <MaterialCommunityIcons
                name="check-circle-outline"
                size={20}
                color="#FFFFFF"
                style={{ marginRight: 8 }}
              />
            )}
            <Text style={styles.saveButtonText}>
              {submitting
                ? editId
                  ? 'Updating...'
                  : 'Saving...'
                : editId
                  ? `Update ${cfg.shortLabel}`
                  : `Save ${cfg.shortLabel}`}
            </Text>
          </TouchableOpacity>
        </View>

        {editId ? (
          <TouchableOpacity
            activeOpacity={0.78}
            disabled={submitting || deleting}
            onPress={() => setShowConfirmDelete(true)}
            style={styles.deleteAction}
          >
            <MaterialCommunityIcons name="delete-outline" size={18} color={palette.danger} />
            <Text style={[styles.deleteActionText, { color: palette.danger }]}>
              Delete this {cfg.shortLabel.toLowerCase()}
            </Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>

      {/* DELETE CONFIRMATION SHEET */}
      <CommonBottomSheetModal
        visible={showConfirmDelete}
        type="danger"
        title={`Delete ${cfg.shortLabel}?`}
        subtitle={`Are you sure you want to permanently remove this ${cfg.shortLabel.toLowerCase()} record?`}
        confirmLabel={`Delete ${cfg.shortLabel}`}
        cancelLabel="Cancel"
        loading={deleting}
        warnings={[
          {
            title: `${cfg.shortLabel} Removed`,
            text: `All ${cfg.shortLabel.toLowerCase()} terms, schedules, and details will be deleted.`,
          },
          {
            title: 'Linked Transactions Cleared',
            text: 'Payments and transactions linked to this entry will be removed cleanly.',
          },
          { title: 'Cannot Be Undone', text: 'This action cannot be reversed.' },
        ]}
        onCancel={() => {
          if (!deleting) setShowConfirmDelete(false);
        }}
        onConfirm={confirmDelete}
      />

      {/* ALL LOAN TYPES COMMON SEARCHABLE PICKER */}
      <SearchableItemPickerModal
        visible={showTypePicker}
        onClose={() => setShowTypePicker(false)}
        title="Choose Type"
        items={searchableLoanTypes}
        frequentItems={searchableQuickTypes}
        frequentLabel="Quick picks"
        selectedId={selectedTypeMeta?.key || loanData.loan_type}
        onSelect={(pickedKey) => {
          loanTypeTouchedRef.current = true;
          setField('loan_type', pickedKey);
        }}
        showAllOption={false}
        defaultIcon="tag-outline"
        itemSingular="type"
        itemPlural="types"
        placeholder="Search type (e.g. Friend, Gold, Bank)..."
        emptyText="No type found"
        createAccentColor={palette.accent}
      />

      {/* MONTHLY DUE DAY PICKER SHEET */}
      <ResponsiveBottomSheet
        visible={showDueDayPicker}
        maxHeightRatio={0.76}
        onRequestClose={() => setShowDueDayPicker(false)}
        sheetStyle={{ backgroundColor: palette.cardBg, borderTopLeftRadius: 22, borderTopRightRadius: 22 }}
      >
        {({ maxHeight, viewportWidth }) => {
          const dayTileSize = computeGridTileWidth(Math.max(240, (viewportWidth || windowWidth) - 32), 7, 6);
          return (
            <View style={[styles.sheetBody, { maxHeight }]}>
              <View style={[styles.sheetHandle, { backgroundColor: palette.sheetHandle }]} />
              <View style={styles.sheetHeader}>
                <View style={styles.sheetTitleWrap}>
                  <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>
                    Pick Day of Month
                  </Text>
                  <Text style={[styles.sheetSubtitle, { color: palette.textSecondary }]}>
                    Select which date you get reminded every month
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setShowDueDayPicker(false)}
                  style={[styles.sheetCloseBtn, { backgroundColor: palette.surfaceSubtle }]}
                >
                  <MaterialCommunityIcons name="close" size={20} color={palette.textSecondary} />
                </TouchableOpacity>
              </View>

              <ScrollView
                showsVerticalScrollIndicator={false}
                style={{ flexGrow: 0, flexShrink: 1, maxHeight: Math.max(120, maxHeight - 95) }}
                contentContainerStyle={{ paddingBottom: layout.safeBottom + 10 }}
              >
                <View style={styles.dayGrid}>
                  {Array.from({ length: 31 }).map((_, index) => {
                    const day = String(index + 1);
                    const selected = String(loanData.emi_day) === day;
                    return (
                      <TouchableOpacity
                        key={day}
                        activeOpacity={0.8}
                        onPress={() => {
                          setField('emi_day', day);
                          setShowDueDayPicker(false);
                        }}
                        style={[
                          styles.dayTile,
                          {
                            width: dayTileSize,
                            height: Math.min(48, Math.max(38, dayTileSize)),
                            backgroundColor: selected ? palette.accent : palette.surfaceSubtle,
                            borderColor: selected ? palette.accent : palette.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.dayText,
                            { color: selected ? '#FFFFFF' : palette.textPrimary },
                          ]}
                        >
                          {day}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {loanData.emi_day ? (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => {
                      setField('emi_day', '');
                      setShowDueDayPicker(false);
                    }}
                    style={[
                      styles.clearDayBtn,
                      { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
                    ]}
                  >
                    <Text style={[styles.clearDayText, { color: palette.textSecondary }]}>
                      Clear selected day
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </ScrollView>
            </View>
          );
        }}
      </ResponsiveBottomSheet>

      {/* ACCOUNT SEARCHABLE PICKER */}
      <SearchableItemPickerModal
        visible={showSourcePicker}
        onClose={() => setShowSourcePicker(false)}
        title={cfg.sourceQuestion}
        items={sources}
        selectedId={sourceId}
        onSelect={(pickedId) => {
          setSourceId(pickedId);
          setErrors((prev) => {
            if (!prev.sourceId) return prev;
            const next = { ...prev };
            delete next.sourceId;
            return next;
          });
        }}
        showAllOption={false}
        defaultIcon="wallet-outline"
        itemSingular="account"
        itemPlural="accounts"
        placeholder="Search Cash or Bank account..."
        createAccentColor={palette.accent}
      />

      {/* CATEGORY SEARCHABLE PICKER */}
      <SearchableItemPickerModal
        visible={showCategoryPicker}
        onClose={() => setShowCategoryPicker(false)}
        title={`Pick ${cfg.categoryLabel}`}
        items={directionCategories}
        selectedId={categoryId}
        onSelect={(pickedId) => {
          categoryManualRef.current = true;
          setCategoryId(pickedId);
          setErrors((prev) => {
            if (!prev.categoryId) return prev;
            const next = { ...prev };
            delete next.categoryId;
            return next;
          });
        }}
        showAllOption={false}
        defaultIcon="shape-outline"
        itemSingular="category"
        itemPlural="categories"
        placeholder="Search category..."
        createAccentColor={palette.accent}
      />

      {/* FULL DATE & TIME PICKER */}
      <MuiDateTimePicker
        visible={showStartPicker}
        initialDate={asDate(loanData.loan_start_date)}
        onClose={() => setShowStartPicker(false)}
        onSelect={(selectedDate) => {
          if (selectedDate) {
            setField('loan_start_date', asDate(selectedDate).toISOString());
          }
          setShowStartPicker(false);
        }}
      />

      {/* LOAN & LENT GUIDE MODAL */}
      <LoanGuideModal
        visible={showGuideModal}
        onClose={() => setShowGuideModal(false)}
        direction={direction}
        isFormContext
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    paddingTop: 12,
    gap: 12,
  },
  loaderContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loaderText: {
    marginTop: 10,
    fontSize: 13,
    fontWeight: '600',
  },
  formError: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  formErrorText: {
    flex: 1,
    marginLeft: 8,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  heroBanner: {
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  heroOrbTopRight: {
    position: 'absolute',
    right: -28,
    top: -30,
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
  },
  heroOrbBottomLeft: {
    position: 'absolute',
    left: -24,
    bottom: -36,
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  heroBadgeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
    minWidth: 0,
    paddingRight: 8,
  },
  heroModePill: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  heroModePillText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  heroTypePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.22)',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
    maxWidth: '65%',
  },
  heroTypePillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  heroMedallion: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.20)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  heroAmountText: {
    color: '#FFFFFF',
    fontWeight: '800',
    letterSpacing: -0.5,
    marginBottom: 3,
  },
  heroSubtitle: {
    color: 'rgba(255, 255, 255, 0.88)',
    fontSize: 12.5,
    fontWeight: '600',
  },
  cardShadowLight: {
    ...Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.06,
        shadowRadius: 8,
      },
      android: {
        elevation: 2,
      },
      default: {},
    }),
  },
  directionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  directionCard: {
    flex: 1,
    minWidth: 0,
    padding: 12,
    justifyContent: 'space-between',
  },
  directionCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  directionIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  directionBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    paddingHorizontal: 7,
    paddingVertical: 3,
    gap: 3,
  },
  directionBadgePillText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  directionInactiveTag: {
    fontSize: 11,
    fontWeight: '700',
    opacity: 0.8,
  },
  directionCardTitle: {
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 2,
  },
  directionCardHint: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '500',
  },
  card: {
    borderWidth: 1,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    gap: 8,
  },
  cardHeaderIconBox: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cardHeaderTitle: {
    fontSize: 15,
    fontWeight: '800',
    flexShrink: 1,
  },
  stepPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
  },
  stepPillText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  fieldLabel: {
    fontSize: 13.5,
    fontWeight: '700',
    marginBottom: 7,
  },
  subLabel: {
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 5,
  },
  sectionLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 8,
    gap: 8,
  },
  morePillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
    gap: 2,
  },
  moreLinkText: {
    fontSize: 12,
    fontWeight: '700',
  },
  autoBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    maxWidth: '54%',
  },
  autoHintPill: {
    fontSize: 11,
    fontWeight: '700',
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    minHeight: 50,
  },
  inputLeadingBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 9,
    flexShrink: 0,
  },
  textInput: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '600',
    paddingVertical: 10,
    minWidth: 0,
  },
  noteBox: {
    alignItems: 'flex-start',
    paddingTop: 8,
    paddingBottom: 8,
    minHeight: 72,
  },
  noteInput: {
    paddingTop: 4,
    paddingBottom: 4,
    textAlignVertical: 'top',
    minHeight: 52,
  },
  fieldError: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 5,
    marginLeft: 2,
  },
  uniformGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  gridTileCard: {
    borderRadius: 13,
    paddingHorizontal: 8,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    minHeight: 82,
  },
  gridTileIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  gridTileLabel: {
    fontSize: 12,
    lineHeight: 15,
    textAlign: 'center',
  },
  tileCheckDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 15,
    height: 15,
    borderRadius: 7.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountTileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 9,
    minHeight: 54,
    position: 'relative',
    gap: 8,
  },
  accountTileIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  accountTileLabel: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 16,
    minWidth: 0,
  },
  amountBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 12,
    minHeight: 64,
  },
  rupeeBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    flexShrink: 0,
  },
  rupeeBadgeText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  amountInput: {
    flex: 1,
    fontWeight: '800',
    paddingVertical: 10,
    minWidth: 0,
  },
  clearChip: {
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginLeft: 6,
  },
  clearChipText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  quickAmountRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 9,
  },
  quickAddChip: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 10,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  quickAddText: {
    fontSize: 12,
    fontWeight: '800',
  },
  paidBadgePill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
  },
  paidHintText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  dateQuickRow: {
    flexDirection: 'row',
    gap: 8,
  },
  dateQuickChip: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  dateQuickText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  datePreviewPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 8,
    gap: 6,
  },
  datePreviewText: {
    fontSize: 12,
    fontWeight: '600',
  },
  switchCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  switchIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  switchTextWrap: {
    flex: 1,
    minWidth: 0,
    paddingRight: 8,
  },
  switchLabel: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  switchHint: {
    fontSize: 11.5,
    marginTop: 2,
    lineHeight: 15,
  },
  emiPanel: {
    borderTopWidth: 1,
    marginTop: 12,
    paddingTop: 12,
  },
  quickTenureRow: {
    flexDirection: 'row',
    gap: 7,
    marginBottom: 11,
  },
  tenurePill: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 10,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tenurePillText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  splitRow: {
    flexDirection: 'row',
    gap: 10,
  },
  stackedRow: {
    gap: 10,
  },
  halfCol: {
    flex: 1,
    minWidth: 0,
  },
  fullCol: {
    width: '100%',
  },
  autoCalcChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 4,
  },
  autoCalcText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  selectRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    minHeight: 50,
  },
  selectRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    paddingRight: 8,
  },
  selectRowText: {
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
  },
  divider: {
    height: 1,
    marginBottom: 12,
  },
  advancedToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  categoryMiniDot: {
    width: 24,
    height: 24,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
    flexShrink: 0,
  },
  advancedToggleText: {
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  summaryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderLeftWidth: 4,
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 10,
  },
  summaryIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  summaryHeading: {
    fontSize: 11.5,
    fontWeight: '800',
    marginBottom: 2,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  summaryText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
  },
  cancelButton: {
    width: 100,
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
  saveButton: {
    flex: 1,
    minHeight: 52,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    ...Platform.select({
      ios: {
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.24,
        shadowRadius: 8,
      },
      android: {
        elevation: 3,
      },
      default: {},
    }),
  },
  saveButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  deleteAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  deleteActionText: {
    marginLeft: 6,
    fontSize: 13.5,
    fontWeight: '700',
  },
  sheetBody: {
    paddingHorizontal: 16,
    paddingTop: 10,
    flexShrink: 1,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    marginBottom: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sheetTitleWrap: {
    flex: 1,
    paddingRight: 10,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  sheetSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  sheetCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    gap: 6,
    paddingTop: 4,
  },
  dayTile: {
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  clearDayBtn: {
    marginTop: 12,
    borderWidth: 1,
    borderRadius: 12,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearDayText: {
    fontSize: 13,
    fontWeight: '700',
  },
  headerGuidePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    marginRight: Platform.OS === 'web' ? 10 : 4,
  },
  headerGuidePillText: {
    fontSize: 12,
    fontWeight: '800',
  },
});
