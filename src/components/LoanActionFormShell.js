import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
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
import { Switch } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import MuiDateTimePicker from './MuiDateTimePicker';
import SearchableItemPickerModal from './SearchableItemPickerModal';
import { getReadableColor, getSoftTint } from '../utils/budgetDashboardUtils';
import {
  buildActionInfoHighlights,
  buildActionOverviewStats,
  buildLoanPickerItems,
  computeActionPreview,
  formatActionDateTime,
  formatInrPlain,
  getActionFormMeta,
  safeActionDate,
  sanitizeDecimalInput,
} from '../utils/loanActionFormUtils';

/**
 * Shared full-screen responsive form shell for Loan Details action pages
 * (Pay EMI, Prepay, Receive Payment, Foreclose, Lend More, Top Up).
 * Follows TransactionForm's full-width hero + grouped tap-rows + docked bottom bar.
 */
export default function LoanActionFormShell({
  actionType = 'payment',
  selectedLoan = null,
  loanNameFallback = 'Loan',
  loans = [],
  allowLoanPick = false,
  loanId = null,
  onSelectLoan,
  sources = [],
  sourceId = null,
  onSelectSource,
  categories = [],
  categoryId = null,
  onSelectCategory,
  categoryType = 'expense',
  amount = '',
  onChangeAmount,
  quickAmounts = [],
  showCharges = false,
  charges = '',
  onChangeCharges,
  transactionDate,
  onChangeDate,
  showReduceEmiToggle = false,
  reduceEMI = false,
  onToggleReduceEMI,
  notes = '',
  onChangeNotes,
  errors = {},
  onClearError,
  loading = false,
  onSubmit,
}) {
  const { theme, isDarkMode } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  const [showLoanPicker, setShowLoanPicker] = useState(false);
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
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

  const meta = getActionFormMeta(actionType);
  const isTallScreen = windowHeight >= 760;
  const sectionSpacing = isTallScreen ? 14 : 11;
  const rowPadVertical = isTallScreen ? 14 : 11;
  const heroPadVertical = isTallScreen ? 16 : 13;

  const accent = meta.accent;
  const accentReadable = getReadableColor(accent, isDarkMode);
  const screenBg = isDarkMode ? (theme?.background || theme?.bg || '#0F172A') : '#F8FAFC';
  const cardBg = isDarkMode ? (theme?.cardBg || '#1E293B') : '#FFFFFF';
  const textPrimary = isDarkMode ? '#F9FAFB' : '#111827';
  const textSecondary = isDarkMode ? '#94A3B8' : '#64748B';
  const textMuted = isDarkMode ? '#64748B' : '#94A3B8';
  const borderColor = isDarkMode ? '#334155' : '#E2E8F0';
  const dividerColor = isDarkMode ? '#293548' : '#F1F5F9';
  const danger = isDarkMode ? '#F87171' : '#EF4444';
  const positiveReadable = isDarkMode ? '#34D399' : '#059669';

  const selectedSource = useMemo(
    () => sources.find((s) => String(s.id) === String(sourceId)) || null,
    [sources, sourceId]
  );
  const selectedCategory = useMemo(
    () => categories.find((c) => String(c.id) === String(categoryId)) || null,
    [categories, categoryId]
  );

  const loanPickerItems = useMemo(
    () => buildLoanPickerItems(loans, accent),
    [loans, accent]
  );

  const currentOutstanding =
    selectedLoan && selectedLoan.outstanding_amount !== undefined
      ? Number(selectedLoan.outstanding_amount || 0)
      : null;

  const preview = useMemo(
    () =>
      computeActionPreview({
        actionType,
        currentOutstanding,
        amount,
        charges,
      }),
    [actionType, currentOutstanding, amount, charges]
  );

  const overviewStats = useMemo(
    () => buildActionOverviewStats(selectedLoan),
    [selectedLoan]
  );

  const infoHighlights = useMemo(
    () =>
      buildActionInfoHighlights({
        actionType,
        selectedLoan,
        reduceEMI,
      }),
    [actionType, selectedLoan, reduceEMI]
  );

  const resolvedLoanName = selectedLoan?.loan_name || loanNameFallback;
  const bottomSafePad = Math.max(insets?.bottom || 0, 11);

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: screenBg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View
        pointerEvents={loading ? 'none' : 'auto'}
        style={[styles.mainContainer, { backgroundColor: screenBg, opacity: loading ? 0.65 : 1 }]}
      >
        <ScrollView
          style={styles.flex1}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.scrollBody,
            { paddingBottom: isKeyboardVisible ? 20 : 12 },
          ]}
        >
          {/* 1. COMPACT HERO AMOUNT CARD (Matching TransactionForm) */}
          <View
            style={[
              styles.heroAmountCard,
              {
                backgroundColor: getSoftTint(accent, isDarkMode, isDarkMode ? 0.16 : 0.08),
                borderColor: errors.amount
                  ? danger
                  : getSoftTint(accent, isDarkMode, 0.34),
                paddingVertical: heroPadVertical,
                marginBottom: sectionSpacing,
              },
            ]}
          >
            <View style={styles.amountHeaderRow}>
              <View style={styles.amountHeaderLeft}>
                <MaterialCommunityIcons name={meta.icon} size={15} color={accentReadable} />
                <Text style={[styles.amountLabel, { color: accentReadable }]} numberOfLines={1}>
                  {meta.amountLabel.toUpperCase()} *
                </Text>
              </View>

              <View style={styles.amountHeaderRight}>
                {Array.isArray(quickAmounts) &&
                  quickAmounts.map((q) => (
                    <TouchableOpacity
                      key={q.label}
                      activeOpacity={0.78}
                      disabled={loading}
                      onPress={() => {
                        onChangeAmount?.(String(q.value));
                        onClearError?.('amount');
                      }}
                      style={[
                        styles.quickAmtChip,
                        {
                          backgroundColor: cardBg,
                          borderColor: getSoftTint(accent, isDarkMode, 0.35),
                        },
                      ]}
                    >
                      <Text style={[styles.quickAmtText, { color: accentReadable }]}>
                        {q.label}
                      </Text>
                    </TouchableOpacity>
                  ))}

                {String(amount || '').length > 0 && (
                  <TouchableOpacity
                    onPress={() => {
                      onChangeAmount?.('');
                      onClearError?.('amount');
                    }}
                    activeOpacity={0.7}
                    style={styles.amountClearBtn}
                  >
                    <MaterialCommunityIcons name="close-circle" size={18} color={accentReadable} />
                  </TouchableOpacity>
                )}
              </View>
            </View>

            <View style={styles.amountInputRow}>
              <Text style={[styles.currencyPrefix, { color: errors.amount ? danger : accentReadable }]}>
                ₹
              </Text>
              <TextInput
                value={String(amount ?? '')}
                onChangeText={(text) => {
                  onChangeAmount?.(sanitizeDecimalInput(text));
                  if (errors.amount) onClearError?.('amount');
                }}
                onFocus={() => {
                  if (errors.amount) onClearError?.('amount');
                }}
                placeholder="0.00"
                placeholderTextColor={textMuted}
                keyboardType="decimal-pad"
                returnKeyType="done"
                onSubmitEditing={() => Keyboard.dismiss()}
                selectionColor={accent}
                cursorColor={accent}
                underlineColorAndroid="transparent"
                maxLength={12}
                importantForAutofill="no"
                autoCorrect={false}
                editable={!loading}
                style={[
                  styles.amountInput,
                  { color: errors.amount ? danger : accentReadable },
                  Platform.OS === 'web' && { outlineStyle: 'none' },
                ]}
              />
            </View>

            {errors.amount ? (
              <Text style={[styles.errorText, { color: danger }]}>{errors.amount}</Text>
            ) : preview.label ? (
              <View
                style={[
                  styles.previewPill,
                  {
                    backgroundColor: cardBg,
                    borderColor: preview.isClosing
                      ? getSoftTint('#059669', isDarkMode, 0.35)
                      : getSoftTint(accent, isDarkMode, 0.3),
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name={preview.isClosing ? 'check-circle-outline' : 'calculator-variant-outline'}
                  size={14}
                  color={preview.isClosing ? positiveReadable : accentReadable}
                />
                <Text
                  style={[
                    styles.previewText,
                    { color: preview.isClosing ? positiveReadable : accentReadable },
                  ]}
                  numberOfLines={1}
                >
                  {preview.label}
                </Text>
              </View>
            ) : null}
          </View>

          {/* 1B. FORECLOSURE CHARGES CARD (Clean full-width card matching Notes) */}
          {showCharges ? (
            <View
              style={[
                styles.chargesCardContainer,
                {
                  backgroundColor: cardBg,
                  borderColor,
                  paddingVertical: rowPadVertical,
                  marginBottom: sectionSpacing,
                },
              ]}
            >
              <View style={styles.noteInputRow}>
                <View
                  style={[
                    styles.rowAvatar,
                    { backgroundColor: isDarkMode ? '#3B191E' : '#FEE2E2' },
                  ]}
                >
                  <MaterialCommunityIcons name="cash-minus" size={19} color={accentReadable} />
                </View>

                <View style={styles.rowContent}>
                  <Text style={[styles.rowLabel, { color: textSecondary }]}>
                    Foreclosure Charges (Optional)
                  </Text>
                  <View style={styles.chargesInlineInputRow}>
                    <Text style={[styles.chargesCurrency, { color: textPrimary }]}>₹</Text>
                    <TextInput
                      value={String(charges ?? '')}
                      onChangeText={(text) => onChangeCharges?.(sanitizeDecimalInput(text))}
                      placeholder="0.00"
                      placeholderTextColor={textMuted}
                      keyboardType="decimal-pad"
                      returnKeyType="done"
                      onSubmitEditing={() => Keyboard.dismiss()}
                      selectionColor={accent}
                      cursorColor={accent}
                      underlineColorAndroid="transparent"
                      maxLength={10}
                      autoCorrect={false}
                      editable={!loading}
                      style={[
                        styles.chargesInput,
                        { color: textPrimary },
                        Platform.OS === 'web' && { outlineStyle: 'none' },
                      ]}
                    />
                  </View>
                </View>

                {String(charges || '').length > 0 && (
                  <TouchableOpacity
                    onPress={() => onChangeCharges?.('')}
                    activeOpacity={0.7}
                    style={{ padding: 4 }}
                  >
                    <MaterialCommunityIcons name="close-circle" size={17} color={textSecondary} />
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ) : null}

          {/* 2. INSET-GROUPED FULL-WIDTH TAP-TO-SELECT ROWS (No side-by-side truncation) */}
          <View
            style={[
              styles.groupedCard,
              {
                backgroundColor: cardBg,
                borderColor,
                marginBottom: sectionSpacing,
              },
            ]}
          >
            {/* ROW 1: LOAN */}
            <TouchableOpacity
              disabled={!allowLoanPick || loading}
              activeOpacity={0.7}
              onPress={() => {
                Keyboard.dismiss();
                onClearError?.('loan');
                setShowLoanPicker(true);
              }}
              style={[styles.tapRow, { paddingVertical: rowPadVertical }]}
            >
              <View style={[styles.rowAvatar, { backgroundColor: accent }]}>
                <MaterialCommunityIcons name="bank-outline" size={19} color="#FFFFFF" />
              </View>

              <View style={styles.rowContent}>
                <Text style={[styles.rowLabel, { color: errors.loan ? danger : textSecondary }]} numberOfLines={1}>
                  {meta.loanLabel}
                  {currentOutstanding !== null ? ` · Left ${formatInrPlain(currentOutstanding)}` : ''}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.rowValue, { color: textPrimary, fontWeight: '700' }]}
                >
                  {resolvedLoanName}
                </Text>
                {errors.loan ? (
                  <Text style={[styles.errorText, { color: danger }]}>{errors.loan}</Text>
                ) : null}
              </View>

              {allowLoanPick ? (
                <MaterialCommunityIcons name="chevron-right" size={20} color={textSecondary} />
              ) : null}
            </TouchableOpacity>

            <View style={[styles.rowDivider, { backgroundColor: dividerColor }]} />

            {/* ROW 2: ACCOUNT / PAYMENT SOURCE */}
            <TouchableOpacity
              disabled={loading}
              activeOpacity={0.7}
              onPress={() => {
                Keyboard.dismiss();
                onClearError?.('source');
                setShowSourcePicker(true);
              }}
              style={[styles.tapRow, { paddingVertical: rowPadVertical }]}
            >
              <View
                style={[
                  styles.rowAvatar,
                  {
                    backgroundColor: errors.source
                      ? danger
                      : selectedSource?.color || (isDarkMode ? '#334155' : '#E2E8F0'),
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name={errors.source ? 'alert-circle-outline' : selectedSource?.icon || 'wallet-outline'}
                  size={19}
                  color={selectedSource || errors.source ? '#FFFFFF' : textSecondary}
                />
              </View>

              <View style={styles.rowContent}>
                <Text style={[styles.rowLabel, { color: errors.source ? danger : textSecondary }]}>
                  {meta.sourceLabel} *
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.rowValue,
                    {
                      color: selectedSource ? textPrimary : textSecondary,
                      fontWeight: selectedSource ? '700' : '500',
                    },
                  ]}
                >
                  {selectedSource?.name || 'Select Payment Account'}
                </Text>
                {errors.source ? (
                  <Text style={[styles.errorText, { color: danger }]}>{errors.source}</Text>
                ) : null}
              </View>

              <MaterialCommunityIcons name="chevron-right" size={20} color={textSecondary} />
            </TouchableOpacity>

            <View style={[styles.rowDivider, { backgroundColor: dividerColor }]} />

            {/* ROW 3: CATEGORY */}
            <TouchableOpacity
              disabled={loading}
              activeOpacity={0.7}
              onPress={() => {
                Keyboard.dismiss();
                onClearError?.('category');
                setShowCategoryPicker(true);
              }}
              style={[styles.tapRow, { paddingVertical: rowPadVertical }]}
            >
              <View
                style={[
                  styles.rowAvatar,
                  {
                    backgroundColor: errors.category
                      ? danger
                      : selectedCategory?.color || (isDarkMode ? '#334155' : '#E2E8F0'),
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name={errors.category ? 'alert-circle-outline' : selectedCategory?.icon || 'tag'}
                  size={19}
                  color={selectedCategory || errors.category ? '#FFFFFF' : textSecondary}
                />
              </View>

              <View style={styles.rowContent}>
                <Text style={[styles.rowLabel, { color: errors.category ? danger : textSecondary }]}>
                  {meta.categoryLabel} *
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.rowValue,
                    {
                      color: selectedCategory ? textPrimary : textSecondary,
                      fontWeight: selectedCategory ? '700' : '500',
                    },
                  ]}
                >
                  {selectedCategory?.name || 'Select Category'}
                </Text>
                {errors.category ? (
                  <Text style={[styles.errorText, { color: danger }]}>{errors.category}</Text>
                ) : null}
              </View>

              <MaterialCommunityIcons name="chevron-right" size={20} color={textSecondary} />
            </TouchableOpacity>

            <View style={[styles.rowDivider, { backgroundColor: dividerColor }]} />

            {/* ROW 4: DATE & TIME */}
            <TouchableOpacity
              disabled={loading}
              activeOpacity={0.7}
              onPress={() => {
                Keyboard.dismiss();
                onClearError?.('date');
                setShowDatePicker(true);
              }}
              style={[styles.tapRow, { paddingVertical: rowPadVertical }]}
            >
              <View
                style={[
                  styles.rowAvatar,
                  { backgroundColor: isDarkMode ? '#1E3A5F' : '#DBEAFE' },
                ]}
              >
                <MaterialCommunityIcons name="calendar-clock" size={19} color="#2563EB" />
              </View>

              <View style={styles.rowContent}>
                <Text style={[styles.rowLabel, { color: errors.date ? danger : textSecondary }]}>
                  Date & Time *
                </Text>
                <Text style={[styles.rowValue, { color: textPrimary, fontWeight: '700' }]} numberOfLines={1}>
                  {formatActionDateTime(transactionDate)}
                </Text>
                {errors.date ? (
                  <Text style={[styles.errorText, { color: danger }]}>{errors.date}</Text>
                ) : null}
              </View>

              <MaterialCommunityIcons name="calendar-edit" size={19} color={textSecondary} />
            </TouchableOpacity>
          </View>

          {/* 3. OPTIONAL PREPAY REDUCE EMI TOGGLE CARD */}
          {showReduceEmiToggle ? (
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={loading}
              onPress={() => {
                Keyboard.dismiss();
                onToggleReduceEMI?.(!reduceEMI);
              }}
              style={[
                styles.countToggleCard,
                {
                  backgroundColor: cardBg,
                  borderColor: reduceEMI
                    ? getSoftTint(accent, isDarkMode, 0.5)
                    : borderColor,
                  paddingVertical: rowPadVertical,
                  marginBottom: sectionSpacing,
                },
              ]}
            >
              <View
                style={[
                  styles.rowAvatar,
                  { backgroundColor: getSoftTint(accent, isDarkMode, 0.16) },
                ]}
              >
                <MaterialCommunityIcons name="chart-line" size={19} color={accentReadable} />
              </View>

              <View style={styles.countToggleTextWrap}>
                <Text style={[styles.countToggleTitle, { color: textPrimary }]}>
                  Reduce Monthly EMI
                </Text>
                <Text style={[styles.countToggleSub, { color: textSecondary }]} numberOfLines={1}>
                  Keep tenure same & lower next monthly EMIs
                </Text>
              </View>

              <Switch
                value={Boolean(reduceEMI)}
                onValueChange={() => onToggleReduceEMI?.(!reduceEMI)}
                disabled={loading}
                color={accent}
                style={styles.compactSwitch}
              />
            </TouchableOpacity>
          ) : null}

          {/* 4. NOTE CARD (Matching TransactionForm) */}
          <View
            style={[
              styles.noteCardContainer,
              {
                backgroundColor: cardBg,
                borderColor,
                paddingVertical: rowPadVertical,
                marginBottom: sectionSpacing,
              },
            ]}
          >
            <View style={styles.noteInputRow}>
              <View
                style={[
                  styles.rowAvatar,
                  { backgroundColor: isDarkMode ? '#33271D' : '#FEF3C7' },
                ]}
              >
                <MaterialCommunityIcons name="text-box-outline" size={19} color="#D97706" />
              </View>

              <View style={styles.rowContent}>
                <Text style={[styles.rowLabel, { color: textSecondary }]}>
                  Notes (Optional)
                </Text>
                <TextInput
                  value={notes}
                  onChangeText={onChangeNotes}
                  placeholder="Add remarks (optional)"
                  placeholderTextColor={textSecondary}
                  returnKeyType="done"
                  onSubmitEditing={() => Keyboard.dismiss()}
                  maxLength={250}
                  editable={!loading}
                  selectionColor={accent}
                  cursorColor={accent}
                  underlineColorAndroid="transparent"
                  style={[
                    styles.noteTextInput,
                    { color: textPrimary },
                    Platform.OS === 'web' && { outlineStyle: 'none' },
                  ]}
                />
              </View>

              {String(notes || '').length > 0 && (
                <TouchableOpacity
                  onPress={() => onChangeNotes?.('')}
                  activeOpacity={0.7}
                  style={{ padding: 4 }}
                >
                  <MaterialCommunityIcons name="close-circle" size={17} color={textSecondary} />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* 5. LOAN OVERVIEW SUMMARY CARD */}
          {overviewStats ? (
            <View
              style={[
                styles.loanOverviewCard,
                {
                  backgroundColor: cardBg,
                  borderColor,
                  marginBottom: sectionSpacing,
                },
              ]}
            >
              <View style={styles.overviewHeaderRow}>
                <View style={styles.overviewHeaderLeft}>
                  <MaterialCommunityIcons name="chart-box-outline" size={16} color={accentReadable} />
                  <Text style={[styles.overviewTitle, { color: textPrimary }]}>
                    {overviewStats.isLent ? 'Money Lent Summary' : 'Loan Overview'}
                  </Text>
                </View>

                <View
                  style={[
                    styles.overviewTypeBadge,
                    { backgroundColor: getSoftTint(accent, isDarkMode, 0.14) },
                  ]}
                >
                  <Text style={[styles.overviewTypeText, { color: accentReadable }]} numberOfLines={1}>
                    {overviewStats.typeLabel}
                    {overviewStats.rate > 0 ? ` · ${overviewStats.rate}%` : ''}
                  </Text>
                </View>
              </View>

              <View style={styles.overviewKpiRow}>
                <View
                  style={[
                    styles.overviewKpiTile,
                    {
                      backgroundColor: isDarkMode ? '#11192A' : '#F8FAFC',
                      borderColor,
                    },
                  ]}
                >
                  <Text style={[styles.overviewKpiLabel, { color: textSecondary }]} numberOfLines={1}>
                    Original
                  </Text>
                  <Text
                    style={[styles.overviewKpiValue, { color: textPrimary }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {formatInrPlain(overviewStats.principal)}
                  </Text>
                </View>

                <View
                  style={[
                    styles.overviewKpiTile,
                    {
                      backgroundColor: isDarkMode ? '#11192A' : '#F8FAFC',
                      borderColor,
                    },
                  ]}
                >
                  <Text style={[styles.overviewKpiLabel, { color: textSecondary }]} numberOfLines={1}>
                    {overviewStats.isLent ? 'Received' : 'Paid Back'}
                  </Text>
                  <Text
                    style={[styles.overviewKpiValue, { color: positiveReadable }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {formatInrPlain(overviewStats.paid)}
                  </Text>
                </View>

                <View
                  style={[
                    styles.overviewKpiTile,
                    {
                      backgroundColor: getSoftTint(accent, isDarkMode, 0.08),
                      borderColor: getSoftTint(accent, isDarkMode, 0.25),
                    },
                  ]}
                >
                  <Text style={[styles.overviewKpiLabel, { color: textSecondary }]} numberOfLines={1}>
                    {overviewStats.isLent ? 'Pending' : 'Left to Pay'}
                  </Text>
                  <Text
                    style={[styles.overviewKpiValue, { color: accentReadable }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {formatInrPlain(overviewStats.outstanding)}
                  </Text>
                </View>
              </View>

              <View style={styles.overviewProgressRow}>
                <View
                  style={[
                    styles.overviewProgressTrack,
                    {
                      backgroundColor: isDarkMode
                        ? 'rgba(255,255,255,0.08)'
                        : 'rgba(15,23,42,0.08)',
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.overviewProgressFill,
                      {
                        width: `${overviewStats.paidPct}%`,
                        backgroundColor: accent,
                      },
                    ]}
                  />
                </View>
                <Text style={[styles.overviewProgressPct, { color: textSecondary }]}>
                  {overviewStats.paidPct}% {overviewStats.isLent ? 'received' : 'repaid'}
                </Text>
              </View>
            </View>
          ) : null}

          {/* 6. HELPFUL ACTION GUIDE CARD */}
          <View
            style={[
              styles.actionInfoCard,
              {
                backgroundColor: cardBg,
                borderColor,
              },
            ]}
          >
            <View style={styles.actionInfoHeader}>
              <MaterialCommunityIcons name="information-outline" size={15} color={textSecondary} />
              <Text style={[styles.actionInfoTitle, { color: textSecondary }]}>
                What happens when you save
              </Text>
            </View>

            <View style={styles.actionInfoList}>
              {infoHighlights.map((item, idx) => {
                const itemReadable = getReadableColor(item.accent, isDarkMode);
                return (
                  <View key={`info-${idx}`} style={styles.actionInfoRow}>
                    <View
                      style={[
                        styles.actionInfoDot,
                        { backgroundColor: getSoftTint(item.accent, isDarkMode, 0.16) },
                      ]}
                    >
                      <MaterialCommunityIcons name={item.icon} size={14} color={itemReadable} />
                    </View>
                    <Text style={[styles.actionInfoText, { color: textPrimary }]}>
                      {item.text}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        </ScrollView>

        {/* 5. DOCKED BOTTOM ACTION BAR (Matching TransactionForm) */}
        {!isKeyboardVisible && (
          <View
            style={[
              styles.bottomActionBar,
              {
                backgroundColor: cardBg,
                borderTopColor: borderColor,
                paddingBottom: bottomSafePad,
              },
            ]}
          >
            <TouchableOpacity
              onPress={onSubmit}
              disabled={loading}
              activeOpacity={0.85}
              style={[
                styles.primarySaveBtn,
                {
                  backgroundColor: accent,
                  shadowColor: accent,
                },
              ]}
            >
              {loading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <View style={styles.primaryBtnInner}>
                  <MaterialCommunityIcons name={meta.submitIcon} size={19} color="#FFFFFF" />
                  <Text style={styles.primarySaveBtnText}>
                    {meta.submitLabel}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* COMMON DROPDOWN: LOAN PICKER */}
      {allowLoanPick ? (
        <SearchableItemPickerModal
          visible={showLoanPicker}
          onClose={() => setShowLoanPicker(false)}
          title="Select Loan"
          items={loanPickerItems}
          selectedId={loanId}
          onSelect={(pickedId) => {
            onSelectLoan?.(pickedId);
            onClearError?.('loan');
          }}
          showAllOption={false}
          defaultIcon="bank-outline"
          itemSingular="loan"
          itemPlural="loans"
          placeholder="Search loan name..."
          createAccentColor={accent}
        />
      ) : null}

      {/* COMMON DROPDOWN: SOURCE / ACCOUNT PICKER */}
      <SearchableItemPickerModal
        visible={showSourcePicker}
        onClose={() => setShowSourcePicker(false)}
        title={meta.sourceLabel}
        items={sources}
        selectedId={sourceId}
        onSelect={(pickedId) => {
          onSelectSource?.(pickedId);
          onClearError?.('source');
        }}
        showAllOption={false}
        defaultIcon="wallet-outline"
        itemSingular="account"
        itemPlural="accounts"
        placeholder="Search Cash or Bank account..."
        createAccentColor={accent}
      />

      {/* COMMON DROPDOWN: CATEGORY PICKER */}
      <SearchableItemPickerModal
        visible={showCategoryPicker}
        onClose={() => setShowCategoryPicker(false)}
        title={`Select ${meta.categoryLabel}`}
        items={categories}
        selectedId={categoryId}
        onSelect={(pickedId) => {
          onSelectCategory?.(pickedId);
          onClearError?.('category');
        }}
        showAllOption={false}
        defaultIcon="shape-outline"
        itemSingular="category"
        itemPlural="categories"
        placeholder={`Search ${categoryType} category...`}
        createAccentColor={accent}
      />

      {/* DATE & TIME PICKER */}
      <MuiDateTimePicker
        visible={showDatePicker}
        disableFutureDates={true}
        initialDate={safeActionDate(transactionDate)}
        onClose={() => setShowDatePicker(false)}
        onSelect={(selectedDate) => {
          if (selectedDate) {
            onChangeDate?.(safeActionDate(selectedDate).toISOString());
            onClearError?.('date');
          }
          setShowDatePicker(false);
        }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  flex1: {
    flex: 1,
  },
  mainContainer: {
    flex: 1,
  },
  scrollBody: {
    flexGrow: 1,
    paddingHorizontal: 14,
    paddingTop: 12,
  },
  heroAmountCard: {
    borderRadius: 18,
    borderWidth: 1.5,
    paddingHorizontal: 16,
  },
  amountHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  amountHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  amountLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  amountHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickAmtChip: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  quickAmtText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  amountClearBtn: {
    padding: 2,
  },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  currencyPrefix: {
    fontSize: 30,
    fontWeight: '800',
    marginRight: 6,
  },
  amountInput: {
    flex: 1,
    fontSize: 34,
    fontWeight: '800',
    padding: 0,
    margin: 0,
    minWidth: 0,
  },
  previewPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 5,
    marginTop: 8,
  },
  previewText: {
    fontSize: 12,
    fontWeight: '700',
  },
  chargesCardContainer: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  chargesInlineInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  chargesCurrency: {
    fontSize: 16,
    fontWeight: '800',
  },
  chargesInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    padding: 0,
    margin: 0,
    minWidth: 0,
  },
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
  rowAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  rowContent: {
    flex: 1,
    marginLeft: 12,
    minWidth: 0,
  },
  rowLabel: {
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 2,
  },
  rowValue: {
    fontSize: 15,
  },
  rowDivider: {
    height: 1,
    marginLeft: 64,
  },
  countToggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  countToggleTextWrap: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
    minWidth: 0,
  },
  countToggleTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  countToggleSub: {
    fontSize: 11.5,
    marginTop: 2,
  },
  compactSwitch: {
    transform: [{ scaleX: 0.92 }, { scaleY: 0.92 }],
  },
  noteCardContainer: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  noteInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  noteTextInput: {
    fontSize: 15,
    fontWeight: '600',
    padding: 0,
    margin: 0,
  },
  loanOverviewCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 10,
  },
  overviewHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  overviewHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  overviewTitle: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  overviewTypeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    flexShrink: 1,
  },
  overviewTypeText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  overviewKpiRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 8,
  },
  overviewKpiTile: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 2,
  },
  overviewKpiLabel: {
    fontSize: 10,
    fontWeight: '700',
  },
  overviewKpiValue: {
    fontSize: 13,
    fontWeight: '900',
  },
  overviewProgressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  overviewProgressTrack: {
    flex: 1,
    height: 5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  overviewProgressFill: {
    height: '100%',
    borderRadius: 999,
  },
  overviewProgressPct: {
    fontSize: 11,
    fontWeight: '700',
  },
  actionInfoCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 9,
  },
  actionInfoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actionInfoTitle: {
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  actionInfoList: {
    gap: 8,
  },
  actionInfoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
  },
  actionInfoDot: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  actionInfoText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '500',
  },
  errorText: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 3,
  },
  bottomActionBar: {
    paddingHorizontal: 14,
    paddingTop: 11,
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
  primaryBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primarySaveBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
