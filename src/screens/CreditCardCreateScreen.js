import React, { useState, useEffect, useMemo, useLayoutEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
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
import { createCreditCard, updateCreditCard } from '../services/creditCards';
import events from '../services/events';
import ColorPickerModal from '../components/ColorPickerModal';
import { formatAmount } from '../utils/numberUtils';
import { getReadableColor, getSoftTint } from '../utils/budgetDashboardUtils';
import {
  CARD_NETWORK_OPTIONS,
  sanitizeLast4,
  sanitizeDecimalInput,
  sanitizeCycleDay,
  parseStatementDay,
  sanitizeDueDays,
  parseDueDays,
  formatCardNumberPreview,
} from '../utils/creditCardFormUtils';

const COLOR_SUGGESTIONS = [
  '#4B7CF3',
  '#0F172A',
  '#059669',
  '#0EA5A4',
  '#7C3AED',
  '#D97706',
  '#DC2626',
];

export default function CreditCardCreateScreen({ route, navigation }) {
  const { isDarkMode, theme } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const { editData } = route?.params || {};
  const isEditMode = Boolean(editData && editData.id);

  const [name, setName] = useState('');
  const [bank, setBank] = useState('');
  const [last4, setLast4] = useState('');
  const [network, setNetwork] = useState('');
  const [showCustomNetwork, setShowCustomNetwork] = useState(false);
  const [creditLimit, setCreditLimit] = useState('');
  const [statementDay, setStatementDay] = useState('');
  const [dueAfterDays, setDueAfterDays] = useState('');
  const [minimumDuePercent, setMinimumDuePercent] = useState('');
  const [interestRatePercent, setInterestRatePercent] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [color, setColor] = useState('#4B7CF3');
  const [status, setStatus] = useState(true);
  const [showRates, setShowRates] = useState(false);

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

  const isCompact = windowWidth < 360;
  const isCompactHeight = windowHeight < 680;
  const isTallScreen = windowHeight >= 760;

  const layout = useMemo(() => {
    const isWide = windowWidth >= 640;
    const hPad = isCompact ? 11 : 14;
    const sectionSpacing = isCompactHeight ? 9 : isTallScreen ? 13 : 11;
    const rowPadVertical = isCompactHeight ? 9 : isTallScreen ? 12 : 10;
    const cardFacePad = isCompact ? 14 : 16;
    const avatarSize = isCompactHeight ? 32 : 36;
    const indentLeft = avatarSize + 26;
    const colorDotSize = isCompact || isCompactHeight ? 24 : 27;
    const safeBottom = Math.max(insets?.bottom || 0, 11);

    return {
      isCompact,
      isWide,
      hPad,
      sectionSpacing,
      rowPadVertical,
      cardFacePad,
      avatarSize,
      indentLeft,
      colorDotSize,
      safeBottom,
    };
  }, [windowWidth, isCompact, isCompactHeight, isTallScreen, insets?.bottom]);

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
        inputBg: '#131C2E',
        textPrimary: theme?.textPrimary || '#F9FAFB',
        textSecondary: theme?.textSecondary || '#94A3B8',
        textMuted: '#64748B',
        divider: '#293548',
        primary,
        primarySoft: 'rgba(75, 124, 243, 0.16)',
        primaryBorder: 'rgba(96, 165, 250, 0.35)',
        primaryText: '#93C5FD',
        positive: '#34D399',
        positiveBg: 'rgba(16, 185, 129, 0.14)',
        negative: '#F87171',
        warning: '#FBBF24',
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
      inputBg: '#F8FAFC',
      textPrimary: theme?.textPrimary || '#111827',
      textSecondary: theme?.textSecondary || '#64748B',
      textMuted: '#94A3B8',
      divider: '#F1F5F9',
      primary,
      primarySoft: '#EFF6FF',
      primaryBorder: '#BFDBFE',
      primaryText: '#2563EB',
      positive: '#059669',
      positiveBg: '#ECFDF5',
      negative: '#DC2626',
      warning: '#D97706',
      activeSwatchRing: '#0F172A',
    };
  }, [isDarkMode, theme]);

  useLayoutEffect(() => {
    if (typeof navigation?.setOptions === 'function') {
      navigation.setOptions({
        title: isEditMode ? 'Edit Card' : 'New Card',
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
      setBank(editData.bank || '');
      setLast4(sanitizeLast4(editData.last4 || ''));
      const savedNet = String(editData.network || '').trim();
      setNetwork(savedNet);
      if (
        savedNet &&
        !CARD_NETWORK_OPTIONS.some((n) => n.toLowerCase() === savedNet.toLowerCase())
      ) {
        setShowCustomNetwork(true);
      }
      setCreditLimit(editData.credit_limit ? String(editData.credit_limit) : '');
      setStatementDay(editData.statement_day ? String(editData.statement_day) : '');
      setDueAfterDays(editData.due_after_days ? String(editData.due_after_days) : '');
      const minDue = Number(editData.minimum_due_percent || 0);
      const apr = Number(editData.interest_rate_percent || 0);
      setMinimumDuePercent(minDue > 0 ? String(minDue) : '');
      setInterestRatePercent(apr > 0 ? String(apr) : '');
      if (minDue > 0 || apr > 0) {
        setShowRates(true);
      }
      setCurrency(editData.currency || 'INR');
      setColor(editData.color || '#4B7CF3');
      setStatus(editData.status !== 'inactive');
    }
  }, [editData]);

  async function handleSave() {
    if (saving) return;
    Keyboard.dismiss();

    const trimmedName = name.trim();
    const nextErrors = {};
    if (!trimmedName) {
      nextErrors.name = 'Card name is required';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    try {
      setSaving(true);
      await new Promise((resolve) => requestAnimationFrame(resolve));

      const payload = {
        name: trimmedName,
        bank: bank.trim() || null,
        last4: sanitizeLast4(last4) || null,
        network: network.trim() || null,
        credit_limit: parseFloat(sanitizeDecimalInput(creditLimit)) || 0,
        statement_day: parseStatementDay(statementDay),
        due_after_days: parseDueDays(dueAfterDays),
        minimum_due_percent: parseFloat(sanitizeDecimalInput(minimumDuePercent)) || 0,
        interest_rate_percent: parseFloat(sanitizeDecimalInput(interestRatePercent)) || 0,
        currency: String(currency || 'INR').trim().toUpperCase() || 'INR',
        color,
        notes: editData?.notes ?? null,
        status: isEditMode ? (status ? 'active' : 'inactive') : 'active',
      };

      if (isEditMode) {
        await updateCreditCard(editData.id, payload);
      } else {
        await createCreditCard(payload);
      }

      events.emit('sourcesChanged');
      navigation?.goBack?.();
    } catch (error) {
      console.error('Error saving credit card:', error);
      Alert.alert('Error', 'Failed to save credit card. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  const displayName = name.trim() || 'Your Credit Card';
  const cardTint = color || '#4B7CF3';
  const ctaColor = cardTint;
  const accentReadable = getReadableColor(cardTint, isDarkMode, palette.primary);
  const accentSoftBg = getSoftTint(cardTint, isDarkMode, palette.primarySoft);
  const numericLimit = parseFloat(sanitizeDecimalInput(creditLimit)) || 0;
  const topTag = bank.trim() ? bank.trim().toUpperCase() : 'CREDIT CARD';
  const networkTag = network.trim() ? network.trim().toUpperCase() : 'NETWORK';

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
          contentContainerStyle={[
            {
              paddingHorizontal: layout.hPad,
              paddingTop: 12,
              paddingBottom: 16,
              flexGrow: 1,
            },
            layout.isWide && styles.wideContainer,
          ]}
        >
          {/* 1. LIVE BRANDED CREDIT CARD FACE PREVIEW */}
          <View
            style={[
              styles.cardFace,
              {
                backgroundColor: cardTint,
                padding: layout.cardFacePad,
                marginBottom: layout.sectionSpacing,
                shadowColor: cardTint,
              },
            ]}
          >
            <View style={styles.decorCircleOne} />
            <View style={styles.decorCircleTwo} />

            <View style={styles.cardTopRow}>
              <View style={styles.cardBrandRow}>
                <View style={styles.emvChip}>
                  <View style={styles.chipLineH} />
                  <View style={styles.chipLineVLeft} />
                  <View style={styles.chipLineVRight} />
                </View>
                <View style={styles.cardTopMeta}>
                  <Text numberOfLines={1} style={styles.cardBankLabel}>
                    {topTag}
                  </Text>
                  <Text numberOfLines={1} style={styles.cardNetworkText}>
                    {networkTag}
                  </Text>
                </View>
              </View>

              <View style={styles.cardTopRight}>
                {isEditMode && (
                  <View
                    style={[
                      styles.cardStatusPill,
                      {
                        backgroundColor: status
                          ? 'rgba(16, 185, 129, 0.25)'
                          : 'rgba(239, 68, 68, 0.28)',
                      },
                    ]}
                  >
                    <Text style={styles.cardStatusPillText}>
                      {status ? 'ACTIVE' : 'INACTIVE'}
                    </Text>
                  </View>
                )}
                <MaterialCommunityIcons
                  name="contactless-payment"
                  size={20}
                  color="rgba(255,255,255,0.85)"
                />
              </View>
            </View>

            <Text
              numberOfLines={1}
              style={[
                styles.cardNumberMask,
                { fontSize: isCompact ? 16 : 18 },
              ]}
            >
              {formatCardNumberPreview(last4)}
            </Text>

            <View style={styles.cardBottomRow}>
              <Text numberOfLines={1} style={styles.cardHolderTitle}>
                {displayName}
              </Text>
              <Text numberOfLines={1} style={styles.cardLimitPreview}>
                {numericLimit > 0
                  ? `Limit ₹${formatAmount(numericLimit)}`
                  : 'Limit ₹0.00'}
              </Text>
            </View>
          </View>

          {/* 2. IDENTITY, LIMIT & NETWORK GROUPED CARD */}
          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: errors.name ? palette.negative : palette.cardBorder,
                marginBottom: layout.sectionSpacing,
              },
            ]}
          >
            {/* Card Name * */}
            <View style={[styles.singleRowPad, { paddingVertical: layout.rowPadVertical }]}>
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
                  name="credit-card-outline"
                  size={18}
                  color={accentReadable}
                />
              </View>

              <View style={styles.rowContent}>
                <View style={styles.labelWithBadgeRow}>
                  <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                    CARD NAME <Text style={{ color: palette.negative }}>*</Text>
                  </Text>
                  {!!errors.name && (
                    <Text style={[styles.errorBadgeText, { color: palette.negative }]}>
                      {errors.name}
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
                  placeholder="e.g. HDFC Millennia"
                  placeholderTextColor={palette.textMuted}
                  editable={!saving}
                  maxLength={50}
                  returnKeyType="next"
                  style={[styles.rowInput, { color: palette.textPrimary }]}
                />
              </View>

              {name.length > 0 && (
                <TouchableOpacity
                  onPress={() => setName('')}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <MaterialCommunityIcons
                    name="close-circle"
                    size={17}
                    color={palette.textMuted}
                  />
                </TouchableOpacity>
              )}
            </View>

            <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />

            {/* Two-Column: Bank | Last 4 Digits */}
            <View style={styles.splitRow}>
              <View style={[styles.splitCell, { paddingVertical: layout.rowPadVertical }]}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                  BANK
                </Text>
                <TextInput
                  value={bank}
                  onChangeText={setBank}
                  placeholder="e.g. HDFC"
                  placeholderTextColor={palette.textMuted}
                  editable={!saving}
                  maxLength={30}
                  returnKeyType="next"
                  style={[styles.rowInput, { color: palette.textPrimary }]}
                />
              </View>

              <View style={[styles.verticalDivider, { backgroundColor: palette.divider }]} />

              <View style={[styles.splitCell, { paddingVertical: layout.rowPadVertical }]}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                  LAST 4 DIGITS
                </Text>
                <TextInput
                  value={last4}
                  onChangeText={(t) => setLast4(sanitizeLast4(t))}
                  placeholder="1234"
                  placeholderTextColor={palette.textMuted}
                  keyboardType="numeric"
                  maxLength={4}
                  editable={!saving}
                  returnKeyType="next"
                  style={[styles.rowInput, styles.tabularNum, { color: palette.textPrimary }]}
                />
              </View>
            </View>

            <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />

            {/* Credit Limit */}
            <View style={[styles.singleRowPad, { paddingVertical: layout.rowPadVertical }]}>
              <View
                style={[
                  styles.currencyCircle,
                  {
                    width: layout.avatarSize,
                    height: layout.avatarSize,
                    borderRadius: layout.avatarSize / 2,
                    backgroundColor: palette.positiveBg,
                  },
                ]}
              >
                <Text style={[styles.currencySign, { color: palette.positive }]}>₹</Text>
              </View>

              <View style={styles.rowContent}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                  CREDIT LIMIT
                </Text>
                <TextInput
                  value={creditLimit}
                  onChangeText={(val) => setCreditLimit(sanitizeDecimalInput(val))}
                  placeholder="0.00"
                  placeholderTextColor={palette.textMuted}
                  keyboardType="decimal-pad"
                  editable={!saving}
                  returnKeyType="done"
                  onSubmitEditing={() => Keyboard.dismiss()}
                  style={[
                    styles.rowInput,
                    styles.tabularNum,
                    { color: palette.textPrimary, fontSize: 17 },
                  ]}
                />
              </View>

              {String(creditLimit).length > 0 && (
                <TouchableOpacity
                  onPress={() => setCreditLimit('')}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <MaterialCommunityIcons
                    name="close-circle"
                    size={17}
                    color={palette.textMuted}
                  />
                </TouchableOpacity>
              )}
            </View>

            <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />

            {/* Card Network Quick Pills + Optional Custom Input */}
            <View style={{ paddingHorizontal: 14, paddingVertical: layout.rowPadVertical }}>
              <View style={styles.labelWithBadgeRow}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                  NETWORK
                </Text>
                <TouchableOpacity
                  activeOpacity={0.75}
                  onPress={() => setShowCustomNetwork((prev) => !prev)}
                >
                  <Text style={[styles.customNetLink, { color: palette.primaryText }]}>
                    {showCustomNetwork ? 'Use presets' : 'Custom network'}
                  </Text>
                </TouchableOpacity>
              </View>

              {showCustomNetwork ? (
                <TextInput
                  value={network}
                  onChangeText={setNetwork}
                  placeholder="e.g. Diners Club, Discover"
                  placeholderTextColor={palette.textMuted}
                  editable={!saving}
                  maxLength={24}
                  returnKeyType="done"
                  onSubmitEditing={() => Keyboard.dismiss()}
                  style={[
                    styles.customNetworkInput,
                    {
                      color: palette.textPrimary,
                      backgroundColor: palette.inputBg,
                      borderColor: palette.cardBorder,
                    },
                  ]}
                />
              ) : (
                <View style={styles.networkPillsRow}>
                  {CARD_NETWORK_OPTIONS.map((opt) => {
                    const selected =
                      String(network || '').toLowerCase() === opt.toLowerCase();
                    return (
                      <TouchableOpacity
                        key={opt}
                        activeOpacity={0.8}
                        disabled={saving}
                        onPress={() => {
                          Keyboard.dismiss();
                          setNetwork(selected ? '' : opt);
                        }}
                        style={[
                          styles.networkPill,
                          {
                            backgroundColor: selected
                              ? palette.primarySoft
                              : palette.surfaceSubtle,
                            borderColor: selected
                              ? palette.primaryBorder
                              : palette.cardBorder,
                          },
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.networkPillText,
                            {
                              color: selected
                                ? palette.primaryText
                                : palette.textSecondary,
                            },
                          ]}
                        >
                          {opt}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>
          </View>

          {/* 3. BILLING CYCLE, COLOR & EDIT/RATES GROUPED CARD */}
          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: palette.cardBorder,
              },
            ]}
          >
            {/* Statement Day & Due After Days */}
            <View style={styles.splitRow}>
              <View style={[styles.splitCell, { paddingVertical: layout.rowPadVertical }]}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                  STATEMENT DAY (1–31)
                </Text>
                <TextInput
                  value={statementDay}
                  onChangeText={(t) => setStatementDay(sanitizeCycleDay(t))}
                  placeholder="e.g. 5"
                  placeholderTextColor={palette.textMuted}
                  keyboardType="numeric"
                  maxLength={2}
                  editable={!saving}
                  returnKeyType="next"
                  style={[styles.rowInput, styles.tabularNum, { color: palette.textPrimary }]}
                />
              </View>

              <View style={[styles.verticalDivider, { backgroundColor: palette.divider }]} />

              <View style={[styles.splitCell, { paddingVertical: layout.rowPadVertical }]}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                  DUE AFTER DAYS
                </Text>
                <TextInput
                  value={dueAfterDays}
                  onChangeText={(t) => setDueAfterDays(sanitizeDueDays(t))}
                  placeholder="e.g. 20"
                  placeholderTextColor={palette.textMuted}
                  keyboardType="numeric"
                  maxLength={2}
                  editable={!saving}
                  returnKeyType="done"
                  onSubmitEditing={() => Keyboard.dismiss()}
                  style={[styles.rowInput, styles.tabularNum, { color: palette.textPrimary }]}
                />
              </View>
            </View>

            <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />

            {/* Card Color Row + Quiet Swatch Suggestions */}
            <View>
              <TouchableOpacity
                activeOpacity={0.75}
                disabled={saving}
                onPress={() => {
                  Keyboard.dismiss();
                  setShowColorPicker(true);
                }}
                style={[styles.singleRowPad, { paddingTop: layout.rowPadVertical, paddingBottom: 8 }]}
              >
                <View
                  style={[
                    styles.rowAvatar,
                    {
                      width: layout.avatarSize,
                      height: layout.avatarSize,
                      borderRadius: layout.avatarSize / 2,
                      backgroundColor: cardTint,
                    },
                  ]}
                >
                  <MaterialCommunityIcons name="palette-outline" size={18} color="#FFFFFF" />
                </View>

                <View style={styles.rowContent}>
                  <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                    CARD COLOR
                  </Text>
                  <Text style={[styles.rowValueText, { color: palette.textPrimary }]}>
                    {String(cardTint).toUpperCase()}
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
                  styles.colorSuggestionsRow,
                  {
                    marginLeft: layout.indentLeft,
                    paddingBottom: layout.rowPadVertical,
                  },
                ]}
              >
                {COLOR_SUGGESTIONS.map((swatchColor) => {
                  const selected =
                    String(cardTint).toUpperCase() === swatchColor.toUpperCase();
                  return (
                    <TouchableOpacity
                      key={swatchColor}
                      activeOpacity={0.8}
                      disabled={saving}
                      onPress={() => {
                        Keyboard.dismiss();
                        setColor(swatchColor);
                      }}
                      style={{
                        width: layout.colorDotSize,
                        height: layout.colorDotSize,
                        borderRadius: layout.colorDotSize / 2,
                        backgroundColor: swatchColor,
                        borderWidth: selected ? 2.5 : 0,
                        borderColor: palette.activeSwatchRing,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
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

            {/* EDIT MODE ONLY: Active / Inactive Card Status */}
            {isEditMode && (
              <>
                <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />
                <View
                  style={[styles.singleRowPad, { paddingVertical: layout.rowPadVertical }]}
                >
                  <View
                    style={[
                      styles.rowAvatar,
                      {
                        width: layout.avatarSize,
                        height: layout.avatarSize,
                        borderRadius: layout.avatarSize / 2,
                        backgroundColor: status
                          ? palette.positiveBg
                          : palette.surfaceSubtle,
                      },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={status ? 'check-circle-outline' : 'pause-circle-outline'}
                      size={18}
                      color={status ? palette.positive : palette.textSecondary}
                    />
                  </View>

                  <View style={styles.rowContent}>
                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                      CARD STATUS
                    </Text>
                    <Text style={[styles.rowValueText, { color: palette.textPrimary }]}>
                      Card Status: {status ? 'Active' : 'Inactive'}
                    </Text>
                  </View>

                  <Switch
                    value={status}
                    onValueChange={setStatus}
                    disabled={saving}
                    trackColor={{
                      false: isDarkMode ? '#4B5563' : '#CBD5E1',
                      true: palette.positive,
                    }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </>
            )}

            <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />

            {/* Expandable Rates & Fees Section */}
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => {
                Keyboard.dismiss();
                setShowRates((prev) => !prev);
              }}
              style={[styles.singleRowPad, { paddingVertical: layout.rowPadVertical }]}
            >
              <View
                style={[
                  styles.rowAvatar,
                  {
                    width: layout.avatarSize,
                    height: layout.avatarSize,
                    borderRadius: layout.avatarSize / 2,
                    backgroundColor: palette.primarySoft,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name="percent-outline"
                  size={18}
                  color={palette.primaryText}
                />
              </View>

              <View style={styles.rowContent}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                  RATES & FEES (OPTIONAL)
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.ratesSummaryText, { color: palette.textPrimary }]}
                >
                  {minimumDuePercent || interestRatePercent
                    ? `Min Due ${minimumDuePercent || '0'}% · Interest ${interestRatePercent || '0'}%`
                    : 'Tap to configure Min Due % & Interest Rate %'}
                </Text>
              </View>

              <MaterialCommunityIcons
                name={showRates ? 'chevron-up' : 'chevron-down'}
                size={20}
                color={palette.textSecondary}
              />
            </TouchableOpacity>

            {showRates && (
              <>
                <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />
                <View style={styles.splitRow}>
                  <View style={[styles.splitCell, { paddingVertical: layout.rowPadVertical }]}>
                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                      MIN DUE %
                    </Text>
                    <TextInput
                      value={minimumDuePercent}
                      onChangeText={(v) => setMinimumDuePercent(sanitizeDecimalInput(v))}
                      placeholder="e.g. 5"
                      placeholderTextColor={palette.textMuted}
                      keyboardType="decimal-pad"
                      editable={!saving}
                      style={[
                        styles.rowInput,
                        styles.tabularNum,
                        { color: palette.textPrimary },
                      ]}
                    />
                  </View>

                  <View style={[styles.verticalDivider, { backgroundColor: palette.divider }]} />

                  <View style={[styles.splitCell, { paddingVertical: layout.rowPadVertical }]}>
                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                      INTEREST RATE %
                    </Text>
                    <TextInput
                      value={interestRatePercent}
                      onChangeText={(v) => setInterestRatePercent(sanitizeDecimalInput(v))}
                      placeholder="e.g. 3"
                      placeholderTextColor={palette.textMuted}
                      keyboardType="decimal-pad"
                      editable={!saving}
                      style={[
                        styles.rowInput,
                        styles.tabularNum,
                        { color: palette.textPrimary },
                      ]}
                    />
                  </View>
                </View>
              </>
            )}
          </View>
        </ScrollView>

        {/* Pinned Save CTA Footer Bar (hidden when mobile keyboard is open) */}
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
                    backgroundColor: ctaColor,
                    shadowColor: ctaColor,
                  },
                  saving && { opacity: 0.7 },
                ]}
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primarySaveBtnText}>
                    {isEditMode ? 'Update Card' : 'Save Card'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>

      <ColorPickerModal
        visible={showColorPicker}
        onClose={() => setShowColorPicker(false)}
        onSelect={setColor}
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

  /* 1. Branded Credit Card Preview Face */
  cardFace: {
    borderRadius: 18,
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    elevation: 6,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 10,
  },
  decorCircleOne: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(255,255,255,0.08)',
    top: -45,
    right: -35,
  },
  decorCircleTwo: {
    position: 'absolute',
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: 'rgba(255,255,255,0.06)',
    bottom: -40,
    left: -20,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  cardBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    marginRight: 8,
  },
  emvChip: {
    width: 34,
    height: 24,
    borderRadius: 6,
    backgroundColor: 'rgba(253, 224, 71, 0.34)',
    borderWidth: 1,
    borderColor: 'rgba(253, 224, 71, 0.65)',
    marginRight: 10,
    position: 'relative',
    overflow: 'hidden',
    flexShrink: 0,
  },
  chipLineH: {
    position: 'absolute',
    top: 11,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(253, 224, 71, 0.65)',
  },
  chipLineVLeft: {
    position: 'absolute',
    left: 11,
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: 'rgba(253, 224, 71, 0.65)',
  },
  chipLineVRight: {
    position: 'absolute',
    right: 11,
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: 'rgba(253, 224, 71, 0.65)',
  },
  cardTopMeta: {
    flex: 1,
    minWidth: 0,
  },
  cardBankLabel: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  cardNetworkText: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginTop: 1,
  },
  cardTopRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  cardStatusPill: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 7,
  },
  cardStatusPillText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  cardNumberMask: {
    color: '#FFFFFF',
    fontWeight: '800',
    letterSpacing: 2,
    marginBottom: 12,
    fontVariant: ['tabular-nums'],
  },
  cardBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  cardHolderTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
    minWidth: 0,
  },
  cardLimitPreview: {
    color: 'rgba(255,255,255,0.92)',
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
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
  currencyCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  currencySign: {
    fontSize: 17,
    fontWeight: '900',
  },
  rowContent: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
  },
  labelWithBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  fieldLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  errorBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 2,
  },
  rowInput: {
    fontSize: 15,
    fontWeight: '700',
    padding: 0,
    margin: 0,
  },
  rowValueText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  ratesSummaryText: {
    fontSize: 13.5,
    fontWeight: '600',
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
    marginVertical: 8,
  },
  customNetLink: {
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 2,
  },
  networkPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 6,
  },
  networkPill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  networkPillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  customNetworkInput: {
    marginTop: 6,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    height: 38,
    fontSize: 14,
    fontWeight: '700',
  },
  colorSuggestionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginRight: 14,
  },

  /* 3. Bottom Action Bar */
  bottomActionBar: {
    paddingTop: 10,
    borderTopWidth: 1,
  },
  primarySaveBtn: {
    height: 50,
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
