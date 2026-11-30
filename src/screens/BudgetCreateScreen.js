import React, { useState, useEffect, useMemo, useCallback, useLayoutEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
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
import { saveCategoryBudget, getCategoryBudgetSummary } from '../services/categoryBudgets';
import { getBudgetsForMonth, updateBudget, createBudget } from '../services/budgets';
import { getCategories } from '../services/categories';
import { getHomeExpenseTransactions } from '../services/transactions';
import events from '../services/events';
import SearchableItemPickerModal from '../components/SearchableItemPickerModal';
import { getReadableColor, getSoftTint } from '../utils/budgetDashboardUtils';

const LIMIT_PRESETS = [
  { label: '₹1K', value: '1000' },
  { label: '₹2.5K', value: '2500' },
  { label: '₹5K', value: '5000' },
  { label: '₹10K', value: '10000' },
  { label: '₹15K', value: '15000' },
];

function formatRupees(value, maximumFractionDigits = 0) {
  return `₹${Number(value || 0).toLocaleString('en-IN', {
    maximumFractionDigits,
  })}`;
}

export default function BudgetCreateScreen({ route, navigation }) {
  const { isDarkMode, theme } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const editData = route?.params?.editData;
  const now = new Date();
  const targetMonth = Number(route?.params?.selectedMonth) || now.getMonth() + 1;
  const targetYear = Number(route?.params?.selectedYear) || now.getFullYear();
  const targetDate = useMemo(
    () => new Date(targetYear, targetMonth - 1, 1),
    [targetYear, targetMonth]
  );
  const monthLabel = useMemo(
    () =>
      targetDate.toLocaleDateString('en-IN', {
        month: 'short',
        year: 'numeric',
      }),
    [targetDate]
  );
  const monthKey = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
  const isEditMode = Boolean(editData);

  const [selectedCategory, setSelectedCategory] = useState(null);
  const [categoryBudgetAmount, setCategoryBudgetAmount] = useState('');
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [categories, setCategories] = useState([]);
  const [existingBudgetsByCategory, setExistingBudgetsByCategory] = useState({});
  const [monthSpentByCategory, setMonthSpentByCategory] = useState({});
  const [overallLimit, setOverallLimit] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState({});

  const layout = useMemo(() => {
    const isCompact = windowWidth < 360;
    const isLarge = windowWidth >= 410;
    const isWide = windowWidth >= 640;
    const hPad = isCompact ? 10 : isLarge ? 16 : 12;
    const cardPad = isCompact ? 12 : isLarge ? 16 : 14;
    const cardRadius = isCompact ? 16 : 18;
    const safeBottom = Math.max(insets?.bottom || 0, 12);
    return {
      isCompact,
      isLarge,
      isWide,
      hPad,
      cardPad,
      cardRadius,
      heroAmountSize: isCompact ? 24 : isLarge ? 30 : 27,
      safeBottom,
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
        positive: '#34D399',
        positiveBg: 'rgba(16, 185, 129, 0.14)',
        positiveBorder: 'rgba(52, 211, 153, 0.28)',
        warning: '#FBBF24',
        warningBg: 'rgba(245, 158, 11, 0.15)',
        warningBorder: 'rgba(251, 191, 36, 0.28)',
        negative: '#F87171',
        negativeBg: 'rgba(239, 68, 68, 0.14)',
        negativeBorder: 'rgba(248, 113, 113, 0.28)',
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
    };
  }, [isDarkMode, theme]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: isEditMode ? 'Edit Budget' : 'Add Budget',
      headerStyle: {
        backgroundColor: theme?.headerBg || (isDarkMode ? '#0B0F17' : '#FFFFFF'),
      },
      headerTintColor: theme?.headerText || palette.textPrimary,
      headerTitleStyle: {
        fontWeight: '700',
        color: theme?.headerText || palette.textPrimary,
      },
    });
  }, [navigation, isEditMode, theme, isDarkMode, palette.textPrimary]);

  useEffect(() => {
    if (editData) {
      setSelectedCategory({
        id: editData.categoryId,
        name: editData.categoryName,
        icon: editData.icon,
        color: editData.color,
      });
      setCategoryBudgetAmount(
        editData.budget !== undefined && editData.budget !== null
          ? String(editData.budget)
          : ''
      );
    }
  }, [editData]);

  const loadContext = useCallback(async () => {
    try {
      const [allCats, existingSummaries, monthExpenses, monthOverallRows] =
        await Promise.all([
          getCategories(true),
          getCategoryBudgetSummary(targetMonth, targetYear),
          getHomeExpenseTransactions(targetDate),
          getBudgetsForMonth(monthKey),
        ]);

      const expenseCats = (allCats || []).filter(
        (c) => String(c?.type || 'expense').toLowerCase() === 'expense'
      );
      setCategories(expenseCats);

      const budgetMap = {};
      (existingSummaries || []).forEach((b) => {
        if (b?.categoryId !== null && b?.categoryId !== undefined) {
          budgetMap[String(b.categoryId)] = Number(b.budget || 0);
        }
      });
      setExistingBudgetsByCategory(budgetMap);

      const spentMap = {};
      (monthExpenses || []).forEach((tx) => {
        if (tx?.category_id === null || tx?.category_id === undefined) return;
        const amt = Number(tx.amount || 0);
        if (!Number.isFinite(amt) || amt <= 0) return;
        const key = String(tx.category_id);
        spentMap[key] = (spentMap[key] || 0) + amt;
      });
      setMonthSpentByCategory(spentMap);

      const general =
        (monthOverallRows || []).find((r) => r.category_id == null) ||
        monthOverallRows?.[0];
      setOverallLimit(Number(general?.monthly_limit || 0));
    } catch (error) {
      console.error('BudgetCreateScreen loadContext error:', error);
    }
  }, [targetMonth, targetYear, targetDate, monthKey]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const frequentSpentCategories = useMemo(() => {
    return [...categories]
      .filter((c) => Number(monthSpentByCategory[String(c.id)] || 0) > 0)
      .sort(
        (a, b) =>
          Number(monthSpentByCategory[String(b.id)] || 0) -
          Number(monthSpentByCategory[String(a.id)] || 0)
      )
      .slice(0, 6);
  }, [categories, monthSpentByCategory]);

  const parsedLimit = useMemo(() => {
    const cleaned = String(categoryBudgetAmount || '').replace(/,/g, '').trim();
    const num = parseFloat(cleaned);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }, [categoryBudgetAmount]);

  const selectedCategorySpent = selectedCategory
    ? Number(monthSpentByCategory[String(selectedCategory.id)] || 0)
    : 0;
  const existingSelectedLimit = selectedCategory
    ? existingBudgetsByCategory[String(selectedCategory.id)]
    : undefined;

  const previewUtilization =
    parsedLimit > 0 ? (selectedCategorySpent / parsedLimit) * 100 : 0;
  const previewRemaining = parsedLimit - selectedCategorySpent;
  const isPreviewOver = parsedLimit > 0 && selectedCategorySpent > parsedLimit;
  const isPreviewNear = !isPreviewOver && previewUtilization >= 80;

  const previewStatusColor = isPreviewOver
    ? palette.negative
    : isPreviewNear
      ? palette.warning
      : palette.positive;

  const otherCategoriesAllocated = useMemo(() => {
    const selectedIdStr =
      selectedCategory?.id !== null && selectedCategory?.id !== undefined
        ? String(selectedCategory.id)
        : null;
    return Object.entries(existingBudgetsByCategory).reduce(
      (sum, [catId, val]) => (catId === selectedIdStr ? sum : sum + Number(val || 0)),
      0
    );
  }, [existingBudgetsByCategory, selectedCategory]);

  const projectedAllocatedTotal = otherCategoriesAllocated + parsedLimit;

  async function syncOverallBudget() {
    const budgets = await getCategoryBudgetSummary(targetMonth, targetYear);
    const totalCategoryBudgets = (budgets || []).reduce(
      (sum, item) => sum + Number(item.budget || 0),
      0
    );
    const rows = await getBudgetsForMonth(monthKey);
    const general = (rows || []).find((r) => r.category_id == null);

    if (general) {
      await updateBudget(general.id, {
        category_id: null,
        monthly_limit: totalCategoryBudgets,
        month: monthKey,
      });
    } else if (totalCategoryBudgets > 0) {
      await createBudget({
        monthly_limit: totalCategoryBudgets,
        category_id: null,
        month: monthKey,
      });
    }
  }

  async function handleSaveBudget() {
    const nextErrors = {};
    if (!selectedCategory) {
      nextErrors.category = 'Please select an expense category';
    }
    if (parsedLimit <= 0) {
      nextErrors.amount = 'Please enter a valid spending limit above ₹0';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    try {
      setLoading(true);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await saveCategoryBudget(
        selectedCategory.id,
        parsedLimit,
        targetMonth,
        targetYear
      );
      await syncOverallBudget();
      events.emit('budgetsChanged');
      navigation.goBack();
    } catch (e) {
      Alert.alert('Error', e?.message || 'Failed to save category budget.');
    } finally {
      setLoading(false);
    }
  }

  const handleAmountChange = (val) => {
    const sanitized = String(val || '').replace(/[^0-9.]/g, '');
    const parts = sanitized.split('.');
    const normalized =
      parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : sanitized;
    setCategoryBudgetAmount(normalized);
    setErrors((prev) => ({ ...prev, amount: undefined }));
  };

  const handleSelectCategory = (catId) => {
    const found = categories.find((c) => String(c.id) === String(catId));
    if (!found) return;
    setSelectedCategory(found);
    setErrors((prev) => ({ ...prev, category: undefined }));

    if (!categoryBudgetAmount.trim() && existingBudgetsByCategory[String(found.id)] > 0) {
      setCategoryBudgetAmount(String(existingBudgetsByCategory[String(found.id)]));
    }
  };

  const heroRawColor = selectedCategory?.color || palette.positive;
  const heroReadableColor = getReadableColor(
    heroRawColor,
    isDarkMode,
    palette.positive
  );
  const heroSoftBg = getSoftTint(heroRawColor, isDarkMode, palette.positiveBg);

  const matchSpendRounded =
    selectedCategorySpent > 0 ? Math.ceil(selectedCategorySpent) : 0;

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View
        pointerEvents={loading ? 'none' : 'auto'}
        style={[styles.container, { opacity: loading ? 0.65 : 1 }]}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            {
              paddingHorizontal: layout.hPad,
              paddingTop: 12,
              paddingBottom: layout.safeBottom + 24,
              flexGrow: 1,
            },
            layout.isWide && styles.wideContainer,
          ]}
        >
          {/* Adaptive Light / Dark Hero Preview Card */}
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
                <View style={[styles.heroBadgeIcon, { backgroundColor: heroSoftBg }]}>
                  <MaterialCommunityIcons
                    name={selectedCategory?.icon || 'bullseye-arrow'}
                    size={20}
                    color={heroReadableColor}
                  />
                </View>
                <View style={styles.heroTitleTextCol}>
                  <Text
                    numberOfLines={1}
                    style={[styles.heroEyebrow, { color: palette.textSecondary }]}
                  >
                    CATEGORY SPENDING LIMIT
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.heroSubMeta, { color: palette.textMuted }]}
                  >
                    {isEditMode
                      ? 'Update monthly budget cap'
                      : 'Set a spending cap to stay on track'}
                  </Text>
                </View>
              </View>

              <View
                style={[
                  styles.monthPill,
                  {
                    backgroundColor: palette.primarySoft,
                    borderColor: palette.primaryBorder,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.monthPillText, { color: palette.primaryText }]}
                >
                  {monthLabel}
                </Text>
              </View>
            </View>

            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              style={[
                styles.heroLimitValue,
                {
                  fontSize: layout.heroAmountSize,
                  color: parsedLimit > 0 ? palette.positive : palette.textMuted,
                },
              ]}
            >
              {parsedLimit > 0 ? formatRupees(parsedLimit, 2) : '₹0.00'}
            </Text>

            {selectedCategory ? (
              <View
                style={[
                  styles.previewBox,
                  {
                    backgroundColor: palette.surfaceSubtle,
                    borderColor: palette.cardBorder,
                  },
                ]}
              >
                <View style={styles.previewTopRow}>
                  <Text
                    numberOfLines={1}
                    style={[styles.previewLabel, { color: palette.textSecondary }]}
                  >
                    {monthLabel} spent in {selectedCategory.name}:{' '}
                    <Text style={{ color: palette.textPrimary, fontWeight: '800' }}>
                      {formatRupees(selectedCategorySpent)}
                    </Text>
                  </Text>
                  {parsedLimit > 0 && (
                    <Text
                      style={[styles.previewPct, { color: previewStatusColor }]}
                    >
                      {Math.round(previewUtilization)}%
                    </Text>
                  )}
                </View>

                {parsedLimit > 0 && (
                  <>
                    <View
                      style={[
                        styles.previewTrack,
                        { backgroundColor: palette.cardBorder },
                      ]}
                    >
                      <View
                        style={[
                          styles.previewFill,
                          {
                            width: `${Math.min(100, Math.max(0, previewUtilization))}%`,
                            backgroundColor: previewStatusColor,
                          },
                        ]}
                      />
                    </View>
                    <View style={styles.previewBottomRow}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.previewRemain,
                          { color: previewStatusColor },
                        ]}
                      >
                        {isPreviewOver
                          ? `${formatRupees(Math.abs(previewRemaining))} already over this limit`
                          : `${formatRupees(previewRemaining)} remaining under limit`}
                      </Text>
                    </View>
                  </>
                )}

                {projectedAllocatedTotal > 0 && (
                  <Text
                    numberOfLines={2}
                    style={[styles.allocationMeta, { color: palette.textMuted }]}
                  >
                    Total across category budgets: {formatRupees(projectedAllocatedTotal)}
                    {overallLimit > 0
                      ? ` (current monthly cap: ${formatRupees(overallLimit)})`
                      : ''}
                  </Text>
                )}
              </View>
            ) : (
              <View
                style={[
                  styles.previewBox,
                  {
                    backgroundColor: palette.surfaceSubtle,
                    borderColor: palette.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.previewHint, { color: palette.textSecondary }]}>
                  Pick an expense category below to view this month's spending and remaining headroom.
                </Text>
              </View>
            )}
          </View>

          {/* Category Selector Card */}
          <View
            style={[
              styles.formCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: errors.category ? palette.negative : palette.cardBorder,
                borderRadius: layout.cardRadius,
                padding: layout.cardPad,
              },
              !isDarkMode && styles.cardShadowLight,
            ]}
          >
            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
              EXPENSE CATEGORY <Text style={{ color: palette.negative }}>*</Text>
            </Text>

            <TouchableOpacity
              activeOpacity={0.82}
              disabled={loading}
              onPress={() => {
                setShowCategoryPicker(true);
                setErrors((prev) => ({ ...prev, category: undefined }));
              }}
              style={[
                styles.pickerTrigger,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: errors.category
                    ? palette.negative
                    : palette.cardBorder,
                },
              ]}
            >
              <View
                style={[
                  styles.pickerIconBox,
                  {
                    backgroundColor: selectedCategory
                      ? getSoftTint(
                        selectedCategory.color,
                        isDarkMode,
                        palette.primarySoft
                      )
                      : palette.primarySoft,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name={selectedCategory?.icon || 'shape-outline'}
                  size={21}
                  color={
                    selectedCategory
                      ? getReadableColor(
                        selectedCategory.color,
                        isDarkMode,
                        palette.primary
                      )
                      : palette.primaryText
                  }
                />
              </View>

              <View style={styles.pickerTextCol}>
                <Text
                  numberOfLines={2}
                  style={[
                    styles.pickerValue,
                    {
                      color: selectedCategory
                        ? palette.textPrimary
                        : palette.textMuted,
                    },
                  ]}
                >
                  {selectedCategory
                    ? selectedCategory.name
                    : 'Choose an expense category'}
                </Text>
                {selectedCategory &&
                  !isEditMode &&
                  existingSelectedLimit > 0 ? (
                  <Text
                    numberOfLines={1}
                    style={[styles.existingHint, { color: palette.warning }]}
                  >
                    Current {monthLabel} limit: {formatRupees(existingSelectedLimit)} (saving updates it)
                  </Text>
                ) : null}
              </View>

              <MaterialCommunityIcons
                name="chevron-down"
                size={22}
                color={palette.textMuted}
              />
            </TouchableOpacity>

            {!!errors.category && (
              <View style={styles.errorRow}>
                <MaterialCommunityIcons
                  name="alert-circle-outline"
                  size={15}
                  color={palette.negative}
                />
                <Text style={[styles.errorText, { color: palette.negative }]}>
                  {errors.category}
                </Text>
              </View>
            )}
          </View>

          {/* Budget Limit Input + Quick Presets Card */}
          <View
            style={[
              styles.formCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: errors.amount ? palette.negative : palette.cardBorder,
                borderRadius: layout.cardRadius,
                padding: layout.cardPad,
              },
              !isDarkMode && styles.cardShadowLight,
            ]}
          >
            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
              MONTHLY BUDGET LIMIT <Text style={{ color: palette.negative }}>*</Text>
            </Text>
            <Text style={[styles.fieldHint, { color: palette.textMuted }]}>
              Enter an amount or tap a quick preset below
            </Text>

            <View
              style={[
                styles.limitInputBox,
                {
                  backgroundColor: palette.inputBg,
                  borderColor: errors.amount
                    ? palette.negative
                    : palette.cardBorder,
                },
              ]}
            >
              <View
                style={[
                  styles.currencyTag,
                  { backgroundColor: palette.positiveBg },
                ]}
              >
                <Text style={[styles.currencyTagText, { color: palette.positive }]}>
                  ₹
                </Text>
              </View>
              <TextInput
                value={categoryBudgetAmount}
                onChangeText={handleAmountChange}
                keyboardType="decimal-pad"
                placeholder="0.00"
                placeholderTextColor={palette.textMuted}
                editable={!loading}
                returnKeyType="done"
                style={[styles.limitInput, { color: palette.textPrimary }]}
              />
              {String(categoryBudgetAmount).length > 0 && (
                <TouchableOpacity
                  onPress={() => setCategoryBudgetAmount('')}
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

            {!!errors.amount && (
              <View style={styles.errorRow}>
                <MaterialCommunityIcons
                  name="alert-circle-outline"
                  size={15}
                  color={palette.negative}
                />
                <Text style={[styles.errorText, { color: palette.negative }]}>
                  {errors.amount}
                </Text>
              </View>
            )}

            <View style={styles.presetsWrap}>
              {matchSpendRounded > 0 && (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    setCategoryBudgetAmount(String(matchSpendRounded));
                    setErrors((prev) => ({ ...prev, amount: undefined }));
                  }}
                  style={[
                    styles.presetChip,
                    {
                      backgroundColor:
                        parsedLimit === matchSpendRounded
                          ? palette.primarySoft
                          : palette.surfaceSubtle,
                      borderColor:
                        parsedLimit === matchSpendRounded
                          ? palette.primaryBorder
                          : palette.cardBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.presetChipText,
                      {
                        color:
                          parsedLimit === matchSpendRounded
                            ? palette.primaryText
                            : palette.textSecondary,
                      },
                    ]}
                  >
                    Match Spend ({formatRupees(matchSpendRounded)})
                  </Text>
                </TouchableOpacity>
              )}

              {LIMIT_PRESETS.map((preset) => {
                const selected = parsedLimit === Number(preset.value);
                return (
                  <TouchableOpacity
                    key={preset.value}
                    activeOpacity={0.8}
                    onPress={() => {
                      setCategoryBudgetAmount(preset.value);
                      setErrors((prev) => ({ ...prev, amount: undefined }));
                    }}
                    style={[
                      styles.presetChip,
                      {
                        backgroundColor: selected
                          ? palette.positiveBg
                          : palette.surfaceSubtle,
                        borderColor: selected
                          ? palette.positive
                          : palette.cardBorder,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.presetChipText,
                        {
                          color: selected
                            ? palette.positive
                            : palette.textSecondary,
                        },
                      ]}
                    >
                      {preset.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          <View style={styles.spacer} />

          {/* Save CTA */}
          <TouchableOpacity
            activeOpacity={0.85}
            disabled={loading}
            onPress={handleSaveBudget}
            style={[
              styles.saveBtn,
              {
                backgroundColor: palette.positive,
                borderRadius: layout.cardRadius,
              },
              loading && { opacity: 0.7 },
            ]}
          >
            {loading ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <MaterialCommunityIcons
                  name="check-circle-outline"
                  size={20}
                  color="#FFFFFF"
                />
                <Text style={styles.saveBtnText}>
                  {isEditMode ? 'Update Budget' : 'Save Budget'}
                </Text>
              </>
            )}
          </TouchableOpacity>
        </ScrollView>
      </View>

      {/* Unified Category Picker Bottom Sheet */}
      <SearchableItemPickerModal
        visible={showCategoryPicker}
        onClose={() => setShowCategoryPicker(false)}
        title="Select Expense Category"
        placeholder="Search expense categories..."
        items={categories}
        selectedId={selectedCategory?.id ?? null}
        onSelect={handleSelectCategory}
        showAllOption={false}
        defaultIcon="tag"
        itemSingular="category"
        itemPlural="categories"
        frequentItems={frequentSpentCategories}
        frequentLabel="TOP SPENT THIS MONTH"
        emptyText="No expense categories found"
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
    width: 40,
    height: 40,
    borderRadius: 13,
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
  monthPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    flexShrink: 0,
  },
  monthPillText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  heroLimitValue: {
    fontWeight: '900',
    letterSpacing: -0.6,
    marginTop: 12,
    fontVariant: ['tabular-nums'],
  },
  previewBox: {
    marginTop: 12,
    borderRadius: 13,
    borderWidth: 1,
    padding: 11,
  },
  previewTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewLabel: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    minWidth: 0,
  },
  previewPct: {
    fontSize: 12.5,
    fontWeight: '800',
    flexShrink: 0,
  },
  previewTrack: {
    width: '100%',
    height: 7,
    borderRadius: 99,
    overflow: 'hidden',
    marginTop: 8,
  },
  previewFill: {
    height: '100%',
    borderRadius: 99,
  },
  previewBottomRow: {
    marginTop: 6,
  },
  previewRemain: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  allocationMeta: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 6,
    lineHeight: 15,
  },
  previewHint: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
  },
  formCard: {
    borderWidth: 1,
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  fieldHint: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 3,
  },
  pickerTrigger: {
    marginTop: 10,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
  },
  pickerIconBox: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
    flexShrink: 0,
  },
  pickerTextCol: {
    flex: 1,
    minWidth: 0,
    marginRight: 8,
  },
  pickerValue: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  existingHint: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
  },
  limitInputBox: {
    marginTop: 10,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
  },
  currencyTag: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    flexShrink: 0,
  },
  currencyTagText: {
    fontSize: 18,
    fontWeight: '900',
  },
  limitInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 22,
    fontWeight: '800',
    paddingVertical: 0,
    fontVariant: ['tabular-nums'],
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 5,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  presetsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 11,
    borderWidth: 1,
  },
  presetChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  spacer: {
    flex: 1,
    minHeight: 16,
  },
  saveBtn: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
});
