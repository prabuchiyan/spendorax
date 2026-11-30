import React, { useState, useEffect, useMemo, useCallback, useLayoutEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Keyboard,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { getSources, createSource, updateSource } from '../services/sources';
import { getSourceTransactionBalances } from '../services/transactions';
import { formatAmount } from '../utils/numberUtils';
import events from '../services/events';
import IconPicker from '../components/IconPicker';
import ColorPickerModal from '../components/ColorPickerModal';
import { getReadableColor, getSoftTint } from '../utils/budgetDashboardUtils';
import {
  ACCOUNT_TYPE_OPTIONS,
  sanitizeBalanceInput,
  parseSignedBalance,
  computeAccountPreviewState,
  hasDuplicateAccountName,
  normalizeAccountType,
} from '../utils/sourceFormUtils';

const ICON_SUGGESTIONS = [
  'bank',
  'cash',
  'credit-card-outline',
  'wallet-outline',
  'piggy-bank-outline',
  'cellphone',
];

const COLOR_SUGGESTIONS = [
  '#4B7CF3',
  '#059669',
  '#0EA5A4',
  '#8B5CF6',
  '#F59E0B',
  '#EF4444',
  '#334155',
];

function formatSignedRupees(value) {
  const num = Number(value || 0);
  const absFormatted = formatAmount(Math.abs(num));
  return num < 0 ? `-₹${absFormatted}` : `₹${absFormatted}`;
}

export default function SourceCreateScreen({ route, navigation }) {
  const { isDarkMode, theme } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const { editData, onSourceCreated } = route?.params || {};
  const isEditMode = Boolean(editData && editData.id);
  const canSetHeaderOptions = typeof navigation?.setOptions === 'function';

  const [name, setName] = useState('');
  const [accountType, setAccountType] = useState(null);
  const [initialBalanceInput, setInitialBalanceInput] = useState('');
  const [isNegative, setIsNegative] = useState(false);
  const [icon, setIcon] = useState('bank');
  const [color, setColor] = useState('#4B7CF3');
  const [appearanceCustomized, setAppearanceCustomized] = useState(false);
  const [existingSources, setExistingSources] = useState([]);
  const [loadedTxDelta, setLoadedTxDelta] = useState(null);

  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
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

  const isCompactHeight = windowHeight < 680;
  const isTallScreen = windowHeight >= 760;

  const layout = useMemo(() => {
    const isCompact = windowWidth < 360;
    const isWide = windowWidth >= 640;
    const hPad = isCompact ? 11 : 14;
    const avatarSize = isCompactHeight ? 32 : 38;
    const indentLeft = avatarSize + 26;
    const sectionSpacing = isCompactHeight ? 8 : isTallScreen ? 14 : 10;
    const rowPadVertical = isCompactHeight ? 8 : isTallScreen ? 13 : 10;
    const heroPadVertical = isCompactHeight ? 11 : isTallScreen ? 17 : 13;
    const heroAmountSize = isCompactHeight ? 28 : 34;
    const heroPrefixSize = isCompactHeight ? 24 : 30;
    const iconChipSize = isCompact || isCompactHeight ? 28 : isTallScreen ? 34 : 31;
    const colorDotSize = isCompact || isCompactHeight ? 23 : isTallScreen ? 27 : 25;
    const ctaHeight = isCompactHeight ? 46 : 50;
    const safeBottom = Math.max(insets?.bottom || 0, isCompactHeight ? 8 : 11);
    const safeTop = Math.max(insets?.top || 0, 10);
    const distributeCards = !isKeyboardVisible && windowHeight <= 920;

    return {
      isCompact,
      isWide,
      hPad,
      avatarSize,
      indentLeft,
      sectionSpacing,
      rowPadVertical,
      heroPadVertical,
      heroAmountSize,
      heroPrefixSize,
      iconChipSize,
      colorDotSize,
      ctaHeight,
      safeBottom,
      safeTop,
      distributeCards,
    };
  }, [
    windowWidth,
    windowHeight,
    isCompactHeight,
    isTallScreen,
    isKeyboardVisible,
    insets?.bottom,
    insets?.top,
  ]);

  const palette = useMemo(() => {
    const primary = theme?.primary || '#4B7CF3';
    if (isDarkMode) {
      return {
        bg: theme?.bg || '#0B0F17',
        headerBg: theme?.headerBg || '#111827',
        headerBorder: '#1F2937',
        cardBg: theme?.cardBg || '#1E293B',
        cardBorder: theme?.cardBorder || '#334155',
        surfaceSubtle: '#1A2234',
        textPrimary: theme?.textPrimary || '#F9FAFB',
        textSecondary: theme?.textSecondary || '#94A3B8',
        textMuted: '#64748B',
        divider: '#293548',
        primary,
        primarySoft: 'rgba(75, 124, 243, 0.16)',
        primaryBorder: 'rgba(96, 165, 250, 0.35)',
        primaryText: '#93C5FD',
        positive: '#34D399',
        negative: '#F87171',
        negativeBg: 'rgba(239, 68, 68, 0.14)',
        negativeBorder: 'rgba(248, 113, 113, 0.34)',
        warning: '#FBBF24',
        typeAvatarBg: '#1E3A5F',
        typeAvatarIcon: '#60A5FA',
        activeSwatchRing: '#F8FAFC',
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
      primaryText: '#2563EB',
      positive: '#059669',
      negative: '#DC2626',
      negativeBg: '#FEF2F2',
      negativeBorder: '#FECACA',
      warning: '#D97706',
      typeAvatarBg: '#DBEAFE',
      typeAvatarIcon: '#2563EB',
      activeSwatchRing: '#0F172A',
    };
  }, [isDarkMode, theme]);

  useLayoutEffect(() => {
    if (typeof navigation?.setOptions === 'function') {
      navigation.setOptions({
        title: isEditMode ? 'Edit Account' : 'New Account',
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
  }, [navigation, isEditMode, palette.headerBg, palette.headerBorder, palette.textPrimary]);

  useEffect(() => {
    if (editData) {
      setName(editData.name || '');
      const rawInit = Number(editData.initial_balance ?? 0);
      if (Number.isFinite(rawInit) && rawInit < 0) {
        setIsNegative(true);
        setInitialBalanceInput(String(Math.abs(rawInit)));
      } else {
        setIsNegative(false);
        setInitialBalanceInput(
          editData.initial_balance !== undefined && editData.initial_balance !== null
            ? String(editData.initial_balance)
            : '0'
        );
      }
      setIcon(editData.icon || 'bank');
      setColor(editData.color || '#4B7CF3');
      setAccountType(normalizeAccountType(editData.type));
      setAppearanceCustomized(true);
    }
  }, [editData]);

  const loadContext = useCallback(async () => {
    try {
      const [sourcesList, balanceMap] = await Promise.all([
        getSources(true),
        isEditMode ? getSourceTransactionBalances() : Promise.resolve({}),
      ]);
      setExistingSources(Array.isArray(sourcesList) ? sourcesList : []);
      if (isEditMode && editData?.id !== undefined && editData?.id !== null) {
        const delta = Number(balanceMap?.[String(editData.id)] || 0);
        if (Number.isFinite(delta)) {
          setLoadedTxDelta(delta);
        }
      }
    } catch (error) {
      console.error('SourceCreateScreen loadContext error:', error);
    }
  }, [isEditMode, editData?.id]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const previewState = useMemo(
    () =>
      computeAccountPreviewState({
        initialBalanceInput,
        isNegative,
        editData,
        txDelta: loadedTxDelta,
      }),
    [initialBalanceInput, isNegative, editData, loadedTxDelta]
  );

  const duplicateNameWarning = useMemo(
    () =>
      hasDuplicateAccountName({
        name,
        existingSources,
        editingId: editData?.id ?? null,
      }),
    [name, existingSources, editData?.id]
  );

  const handleSelectAccountType = (opt) => {
    Keyboard.dismiss();
    const nextType = accountType === opt.key ? null : opt.key;
    setAccountType(nextType);
    if (nextType && !isEditMode && !appearanceCustomized) {
      setIcon(opt.defaultIcon);
      setColor(opt.defaultColor);
    }
  };

  const handleBalanceChange = (val) => {
    setInitialBalanceInput(sanitizeBalanceInput(val));
  };

  async function handleSave() {
    if (saving) return;
    Keyboard.dismiss();

    const trimmedName = name.trim();
    const nextErrors = {};
    if (!trimmedName) {
      nextErrors.name = 'Required';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    const signedInitial = parseSignedBalance(initialBalanceInput, isNegative);
    const resolvedType =
      accountType !== null && accountType !== undefined
        ? accountType
        : editData?.type ?? null;

    const payload = {
      name: trimmedName,
      type: resolvedType,
      initial_balance: signedInitial,
      icon,
      color,
      is_active: editData?.is_active ?? 1,
    };

    try {
      setSaving(true);
      await new Promise((resolve) => requestAnimationFrame(resolve));

      if (isEditMode) {
        await updateSource(editData.id, payload);
      } else {
        await createSource(payload);
      }

      events.emit('sourcesChanged');
      if (typeof onSourceCreated === 'function') {
        await onSourceCreated();
      }
      navigation?.goBack?.();
    } catch (error) {
      console.error('Error saving source:', error);
      Alert.alert('Error', 'Failed to save account. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  const displayName = name.trim() || 'Your Account';
  const accentReadable = getReadableColor(color, isDarkMode, palette.primary);
  const accentSoftBg = getSoftTint(color, isDarkMode, palette.primarySoft);
  const heroBg = isNegative ? palette.negativeBg : accentSoftBg;
  const heroBorder = isNegative ? palette.negativeBorder : accentReadable;
  const heroValueColor = isNegative ? palette.negative : accentReadable;
  const summaryBalanceColor = previewState.isOverdrawn
    ? palette.negative
    : previewState.projectedBalance > 0
      ? palette.positive
      : palette.textPrimary;

  const activeTypeLabel =
    ACCOUNT_TYPE_OPTIONS.find((t) => t.key === accountType)?.label ||
    (accountType ? String(accountType).toUpperCase() : null);

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Inline Modal Header when rendered inside TransactionForm modal */}
      {!canSetHeaderOptions && (
        <View
          style={[
            styles.modalTopHeader,
            {
              backgroundColor: palette.headerBg,
              borderBottomColor: palette.headerBorder,
              paddingTop: layout.safeTop,
              paddingHorizontal: layout.hPad,
            },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.8}
            disabled={saving}
            onPress={() => {
              Keyboard.dismiss();
              navigation?.goBack?.();
            }}
            style={[
              styles.modalCloseBtn,
              {
                backgroundColor: palette.surfaceSubtle,
                borderColor: palette.cardBorder,
              },
            ]}
          >
            <MaterialCommunityIcons
              name="close"
              size={19}
              color={palette.textPrimary}
            />
          </TouchableOpacity>
          <Text style={[styles.modalTopTitle, { color: palette.textPrimary }]}>
            {isEditMode ? 'Edit Account' : 'New Account'}
          </Text>
          <View style={styles.modalHeaderSpacer} />
        </View>
      )}

      <View
        pointerEvents={saving ? 'none' : 'auto'}
        style={[styles.container, { opacity: saving ? 0.65 : 1 }]}
      >
        {/* FIXED SINGLE-PAGE NON-SCROLLING FORM CONTAINER (Matched to TransactionForm fixedFormBody) */}
        <View
          style={[
            styles.fixedFormBody,
            {
              paddingHorizontal: layout.hPad,
              paddingTop: isCompactHeight ? 8 : 12,
              paddingBottom: isCompactHeight ? 8 : 12,
              justifyContent: layout.distributeCards ? 'space-between' : 'flex-start',
            },
            layout.isWide && styles.wideContainer,
          ]}
        >
          {/* 1. HERO OPENING BALANCE CARD */}
          <View
            style={[
              styles.heroAmountCard,
              {
                backgroundColor: heroBg,
                borderColor: heroBorder,
                paddingVertical: layout.heroPadVertical,
                marginBottom: layout.distributeCards ? 0 : layout.sectionSpacing,
              },
            ]}
          >
            <View style={styles.amountHeaderRow}>
              <View style={styles.createTypeHeader}>
                <MaterialCommunityIcons name={icon} size={15} color={heroValueColor} />
                <Text style={[styles.amountLabel, { color: heroValueColor }]}>
                  {isEditMode ? 'INITIAL BALANCE' : 'OPENING BALANCE'}
                </Text>
              </View>

              <View style={styles.amountHeaderRight}>
                {String(initialBalanceInput).length > 0 && (
                  <TouchableOpacity
                    onPress={() => {
                      setInitialBalanceInput('');
                      setIsNegative(false);
                    }}
                    activeOpacity={0.7}
                    style={styles.amountClearBtn}
                  >
                    <MaterialCommunityIcons
                      name="close-circle"
                      size={18}
                      color={heroValueColor}
                    />
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={saving}
                  onPress={() => {
                    Keyboard.dismiss();
                    setIsNegative((prev) => !prev);
                  }}
                  style={[
                    styles.signTogglePill,
                    {
                      backgroundColor: palette.cardBg,
                      borderColor: isNegative ? palette.negative : palette.positive,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={isNegative ? 'minus-circle-outline' : 'plus-circle-outline'}
                    size={13}
                    color={isNegative ? palette.negative : palette.positive}
                  />
                  <Text
                    style={[
                      styles.signToggleText,
                      { color: isNegative ? palette.negative : palette.positive },
                    ]}
                  >
                    {isNegative ? 'Overdrawn' : 'Positive'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.amountInputRow}>
              <Text
                style={[
                  styles.currencyPrefix,
                  { color: heroValueColor, fontSize: layout.heroPrefixSize },
                ]}
              >
                {isNegative ? '-₹' : '₹'}
              </Text>
              <TextInput
                value={initialBalanceInput}
                onChangeText={handleBalanceChange}
                placeholder="0.00"
                placeholderTextColor={palette.textMuted}
                keyboardType="decimal-pad"
                returnKeyType="done"
                onSubmitEditing={() => Keyboard.dismiss()}
                editable={!saving}
                style={[
                  styles.amountInput,
                  { color: heroValueColor, fontSize: layout.heroAmountSize },
                ]}
                selectionColor={heroValueColor}
              />
            </View>

            <Text
              numberOfLines={1}
              style={[styles.heroSubCaption, { color: palette.textSecondary }]}
            >
              {isEditMode
                ? `Current: ${formatSignedRupees(previewState.projectedBalance)} · Activity: ${previewState.txDelta > 0 ? '+' : ''}${formatSignedRupees(previewState.txDelta)}`
                : isNegative
                  ? 'Tracked as an overdrawn opening balance'
                  : 'Starting amount before recorded transactions'}
            </Text>
          </View>

          {/* 2. ACCOUNT NAME CARD */}
          <View
            style={[
              styles.noteCardContainer,
              {
                backgroundColor: palette.cardBg,
                borderColor: errors.name ? palette.negative : palette.cardBorder,
                paddingVertical: layout.rowPadVertical,
                marginBottom: layout.distributeCards ? 0 : layout.sectionSpacing,
              },
            ]}
          >
            <View style={styles.noteInputRow}>
              <View
                style={[
                  styles.rowAvatar,
                  {
                    width: layout.avatarSize,
                    height: layout.avatarSize,
                    borderRadius: layout.avatarSize / 2,
                    backgroundColor: color || palette.primary,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name={icon}
                  size={isCompactHeight ? 16 : 19}
                  color="#FFFFFF"
                />
              </View>

              <View style={styles.rowContent}>
                <View style={styles.nameLabelRow}>
                  <Text style={[styles.rowLabel, { color: palette.textSecondary }]}>
                    Account Name <Text style={{ color: palette.negative }}>*</Text>
                  </Text>
                  {!!errors.name && (
                    <Text style={[styles.inlineBadgeText, { color: palette.negative }]}>
                      Account name is required
                    </Text>
                  )}
                  {!errors.name && duplicateNameWarning && (
                    <Text style={[styles.inlineBadgeText, { color: palette.warning }]}>
                      Name already exists
                    </Text>
                  )}
                </View>

                <TextInput
                  value={name}
                  onChangeText={(val) => {
                    setName(val);
                    if (errors.name) {
                      setErrors((prev) => ({ ...prev, name: undefined }));
                    }
                  }}
                  placeholder="e.g. HDFC Bank, Cash Wallet"
                  placeholderTextColor={palette.textMuted}
                  editable={!saving}
                  maxLength={50}
                  returnKeyType="done"
                  onSubmitEditing={() => Keyboard.dismiss()}
                  style={[
                    styles.noteTextInput,
                    { color: palette.textPrimary },
                    errors.name && { color: palette.negative },
                  ]}
                />
              </View>

              {name.length > 0 && (
                <TouchableOpacity
                  onPress={() => setName('')}
                  activeOpacity={0.7}
                  style={styles.clearSmallBtn}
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

          {/* 3. INSET-GROUPED ROWS CARD: Account Type + Icon (with suggestions) + Color (with suggestions) */}
          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: palette.cardBorder,
                marginBottom: layout.distributeCards ? 0 : layout.sectionSpacing,
              },
            ]}
          >
            {/* ROW 1: ACCOUNT TYPE */}
            <View>
              <View
                style={[
                  styles.tapRow,
                  { paddingTop: layout.rowPadVertical, paddingBottom: 7 },
                ]}
              >
                <View
                  style={[
                    styles.rowAvatar,
                    {
                      width: layout.avatarSize,
                      height: layout.avatarSize,
                      borderRadius: layout.avatarSize / 2,
                      backgroundColor: palette.typeAvatarBg,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name="shape-outline"
                    size={isCompactHeight ? 16 : 19}
                    color={palette.typeAvatarIcon}
                  />
                </View>

                <View style={styles.rowContent}>
                  <Text style={[styles.rowLabel, { color: palette.textSecondary }]}>
                    Account Type
                  </Text>
                  <Text
                    style={[
                      styles.rowValue,
                      {
                        color: activeTypeLabel
                          ? palette.textPrimary
                          : palette.textSecondary,
                        fontWeight: activeTypeLabel ? '700' : '500',
                      },
                    ]}
                  >
                    {activeTypeLabel || 'Optional'}
                  </Text>
                </View>
              </View>

              <View
                style={[
                  styles.equalChipsRow,
                  { paddingBottom: layout.rowPadVertical },
                ]}
              >
                {ACCOUNT_TYPE_OPTIONS.map((opt) => {
                  const selected = accountType === opt.key;
                  const shortLabel = opt.key === 'wallet' ? 'UPI' : opt.label;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      activeOpacity={0.8}
                      disabled={saving}
                      onPress={() => handleSelectAccountType(opt)}
                      style={[
                        styles.typeEqualBtn,
                        {
                          paddingVertical: isCompactHeight ? 5.5 : 7,
                          backgroundColor: selected
                            ? palette.primarySoft
                            : palette.surfaceSubtle,
                          borderColor: selected
                            ? palette.primaryBorder
                            : palette.cardBorder,
                        },
                      ]}
                    >
                      <MaterialCommunityIcons
                        name={opt.defaultIcon}
                        size={13}
                        color={selected ? palette.primaryText : palette.textSecondary}
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.typeEqualText,
                          {
                            color: selected
                              ? palette.primaryText
                              : palette.textSecondary,
                          },
                        ]}
                      >
                        {shortLabel}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View
              style={[
                styles.rowDivider,
                { backgroundColor: palette.divider, marginLeft: layout.indentLeft },
              ]}
            />

            {/* ROW 2: ACCOUNT ICON + QUIET INLINE ICON SUGGESTIONS */}
            <View>
              <TouchableOpacity
                activeOpacity={0.7}
                disabled={saving}
                onPress={() => {
                  Keyboard.dismiss();
                  setShowIconPicker(true);
                }}
                style={[
                  styles.tapRow,
                  { paddingTop: layout.rowPadVertical, paddingBottom: 7 },
                ]}
              >
                <View
                  style={[
                    styles.rowAvatar,
                    {
                      width: layout.avatarSize,
                      height: layout.avatarSize,
                      borderRadius: layout.avatarSize / 2,
                      backgroundColor: color || palette.primary,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={icon}
                    size={isCompactHeight ? 16 : 19}
                    color="#FFFFFF"
                  />
                </View>

                <View style={styles.rowContent}>
                  <Text style={[styles.rowLabel, { color: palette.textSecondary }]}>
                    Account Icon
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.rowValue,
                      {
                        color: palette.textPrimary,
                        fontWeight: '700',
                        textTransform: 'capitalize',
                      },
                    ]}
                  >
                    {icon.replace(/-/g, ' ')}
                  </Text>
                </View>

                <MaterialCommunityIcons
                  name="chevron-right"
                  size={20}
                  color={palette.textSecondary}
                />
              </TouchableOpacity>

              <View
                style={[
                  styles.suggestionsRow,
                  {
                    marginLeft: layout.indentLeft,
                    paddingBottom: layout.rowPadVertical,
                  },
                ]}
              >
                {ICON_SUGGESTIONS.map((iconName) => {
                  const selected = icon === iconName;
                  return (
                    <TouchableOpacity
                      key={iconName}
                      activeOpacity={0.8}
                      disabled={saving}
                      onPress={() => {
                        Keyboard.dismiss();
                        setIcon(iconName);
                        setAppearanceCustomized(true);
                      }}
                      style={[
                        styles.iconSuggestionChip,
                        {
                          width: layout.iconChipSize,
                          height: layout.iconChipSize,
                          borderRadius: Math.round(layout.iconChipSize * 0.34),
                          backgroundColor: selected
                            ? accentSoftBg
                            : palette.surfaceSubtle,
                          borderColor: selected ? accentReadable : palette.cardBorder,
                        },
                      ]}
                    >
                      <MaterialCommunityIcons
                        name={iconName}
                        size={Math.round(layout.iconChipSize * 0.54)}
                        color={selected ? accentReadable : palette.textSecondary}
                      />
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View
              style={[
                styles.rowDivider,
                { backgroundColor: palette.divider, marginLeft: layout.indentLeft },
              ]}
            />

            {/* ROW 3: ACCENT COLOR + QUIET INLINE COLOR SUGGESTIONS */}
            <View>
              <TouchableOpacity
                activeOpacity={0.7}
                disabled={saving}
                onPress={() => {
                  Keyboard.dismiss();
                  setShowColorPicker(true);
                }}
                style={[
                  styles.tapRow,
                  { paddingTop: layout.rowPadVertical, paddingBottom: 7 },
                ]}
              >
                <View
                  style={[
                    styles.rowAvatar,
                    {
                      width: layout.avatarSize,
                      height: layout.avatarSize,
                      borderRadius: layout.avatarSize / 2,
                      backgroundColor: color || palette.primary,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name="palette-outline"
                    size={isCompactHeight ? 16 : 19}
                    color="#FFFFFF"
                  />
                </View>

                <View style={styles.rowContent}>
                  <Text style={[styles.rowLabel, { color: palette.textSecondary }]}>
                    Accent Color
                  </Text>
                  <View style={styles.colorValueRow}>
                    <View
                      style={[
                        styles.colorInlineDot,
                        { backgroundColor: color || palette.primary },
                      ]}
                    />
                    <Text
                      style={[
                        styles.rowValue,
                        { color: palette.textPrimary, fontWeight: '700' },
                      ]}
                    >
                      {String(color || '#4B7CF3').toUpperCase()}
                    </Text>
                  </View>
                </View>

                <MaterialCommunityIcons
                  name="chevron-right"
                  size={20}
                  color={palette.textSecondary}
                />
              </TouchableOpacity>

              <View
                style={[
                  styles.suggestionsRow,
                  {
                    marginLeft: layout.indentLeft,
                    paddingBottom: layout.rowPadVertical,
                  },
                ]}
              >
                {COLOR_SUGGESTIONS.map((swatchColor) => {
                  const selected =
                    String(color || '').toUpperCase() === swatchColor.toUpperCase();
                  return (
                    <TouchableOpacity
                      key={swatchColor}
                      activeOpacity={0.8}
                      disabled={saving}
                      onPress={() => {
                        Keyboard.dismiss();
                        setColor(swatchColor);
                        setAppearanceCustomized(true);
                      }}
                      style={[
                        styles.colorSuggestionDot,
                        {
                          width: layout.colorDotSize,
                          height: layout.colorDotSize,
                          borderRadius: layout.colorDotSize / 2,
                          backgroundColor: swatchColor,
                          borderWidth: selected ? 2.5 : 0,
                          borderColor: palette.activeSwatchRing,
                        },
                      ]}
                    >
                      {selected && (
                        <MaterialCommunityIcons
                          name="check"
                          size={Math.round(layout.colorDotSize * 0.52)}
                          color="#FFFFFF"
                        />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>

          {/* 4. LIVE ACCOUNT PREVIEW SUMMARY CARD */}
          <View
            style={[
              styles.previewSummaryCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: accentReadable,
                paddingVertical: layout.rowPadVertical,
              },
            ]}
          >
            <View
              style={[
                styles.rowAvatar,
                {
                  width: layout.avatarSize,
                  height: layout.avatarSize,
                  borderRadius: layout.avatarSize / 2,
                  backgroundColor: accentSoftBg,
                },
              ]}
            >
              <MaterialCommunityIcons
                name={icon}
                size={isCompactHeight ? 16 : 19}
                color={accentReadable}
              />
            </View>

            <View style={styles.summaryMidCol}>
              <Text
                numberOfLines={1}
                style={[styles.summaryTitle, { color: palette.textPrimary }]}
              >
                {displayName}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.summarySub, { color: palette.textSecondary }]}
              >
                {activeTypeLabel || 'Payment Account'} ·{' '}
                {isEditMode ? 'Updated preview' : 'New account preview'}
              </Text>
            </View>

            <View style={styles.summaryRightCol}>
              <Text
                numberOfLines={1}
                style={[styles.summaryBalance, { color: summaryBalanceColor }]}
              >
                {formatSignedRupees(previewState.projectedBalance)}
              </Text>
              <Text style={[styles.summaryStatusTag, { color: summaryBalanceColor }]}>
                {previewState.isOverdrawn
                  ? 'OVERDRAWN'
                  : isEditMode
                    ? 'CURRENT'
                    : 'OPENING'}
              </Text>
            </View>
          </View>
        </View>

        {/* 5. FIXED BOTTOM ACTION BAR (Hidden while keyboard is open, matched to TransactionForm) */}
        {!isKeyboardVisible && (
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
                    backgroundColor: color || palette.primary,
                    shadowColor: color || palette.primary,
                  },
                  saving && { opacity: 0.7 },
                ]}
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primarySaveBtnText}>
                    {isEditMode ? 'Update Account' : 'Save Account'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>

      <IconPicker
        visible={showIconPicker}
        onClose={() => setShowIconPicker(false)}
        selectedIcon={icon}
        accentColor={color}
        onSelect={(pickedIcon) => {
          setIcon(pickedIcon);
          setAppearanceCustomized(true);
        }}
      />
      <ColorPickerModal
        visible={showColorPicker}
        onClose={() => setShowColorPicker(false)}
        onSelect={(pickedColor) => {
          setColor(pickedColor);
          setAppearanceCustomized(true);
        }}
        currentColor={color}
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
  fixedFormBody: {
    flex: 1,
  },
  modalTopHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  modalCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTopTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  modalHeaderSpacer: {
    width: 34,
  },

  /* 1. Hero Balance Input Card */
  heroAmountCard: {
    borderRadius: 18,
    borderWidth: 1.5,
    paddingHorizontal: 16,
  },
  amountHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  createTypeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
  },
  amountLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  amountHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  amountClearBtn: {
    padding: 2,
  },
  signTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 9,
    borderWidth: 1,
  },
  signToggleText: {
    fontSize: 11,
    fontWeight: '800',
  },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  currencyPrefix: {
    fontWeight: '800',
    marginRight: 6,
  },
  amountInput: {
    flex: 1,
    fontWeight: '800',
    padding: 0,
    margin: 0,
    fontVariant: ['tabular-nums'],
  },
  heroSubCaption: {
    fontSize: 11.5,
    fontWeight: '500',
    marginTop: 5,
  },

  /* 2. Account Name Card */
  noteCardContainer: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  noteInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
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
  },
  nameLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowLabel: {
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 2,
  },
  inlineBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 2,
  },
  rowValue: {
    fontSize: 14.5,
  },
  noteTextInput: {
    fontSize: 15.5,
    fontWeight: '700',
    padding: 0,
    margin: 0,
  },
  clearSmallBtn: {
    padding: 4,
  },

  /* 3. Inset-Grouped Rows Card */
  groupedCard: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  tapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  rowDivider: {
    height: 1,
  },
  equalChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  typeEqualBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  typeEqualText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  suggestionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginRight: 14,
  },
  iconSuggestionChip: {
    borderWidth: 1.25,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorSuggestionDot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  colorInlineDot: {
    width: 11,
    height: 11,
    borderRadius: 5.5,
  },

  /* 4. Live Preview Summary Card */
  previewSummaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  summaryMidCol: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
    marginRight: 8,
  },
  summaryTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  summarySub: {
    fontSize: 11.5,
    marginTop: 2,
  },
  summaryRightCol: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  summaryBalance: {
    fontSize: 15.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  summaryStatusTag: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.4,
    marginTop: 2,
  },

  /* 5. Bottom Action Bar */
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
  primarySaveBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
