import React, { useState, useCallback, useMemo, useLayoutEffect } from "react";
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  Platform,
  useWindowDimensions,
} from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getAllCreditCardStatements, updateCreditCardStatement } from "../services/creditCards";
import { regenerateCreditCardStatement, runCreditCardStatementScheduler } from "../services/creditCardScheduler";
import { MaterialCommunityIcons, Feather } from "@expo/vector-icons";
import { useAppDispatch, useCreditCardStatements } from "../redux/hooks";
import { setStatements } from "../redux/slices/creditCardSlice";
import { formatCurrency } from "../utils/numberUtils";
import { useTheme } from "../context/ThemeContext";
import { useBalanceVisibility } from "../context/BalanceVisibilityContext";
import { getReadableColor, getSoftTint } from "../utils/budgetDashboardUtils";
import {
  formatStatementDateLabel,
  parseLocalDateOnly,
  toLocalDateKey,
} from "../utils/creditCardFormUtils";
import MuiDateTimePicker from "../components/MuiDateTimePicker";
import CommonBottomSheetModal from "../components/CommonBottomSheetModal";

function formatDate(value) {
  if (!value) return "-";
  const clean = String(value).slice(0, 10);
  return formatStatementDateLabel(clean) || String(value);
}

const FILTER_OPTIONS = [
  { key: "all", label: "All" },
  { key: "due", label: "Due" },
  { key: "paid", label: "Paid" },
];

export default function CreditCardStatementsScreen({ route, navigation }) {
  const { isDarkMode, theme } = useTheme();
  const { balanceVisible, toggleBalance } = useBalanceVisibility();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { sourceId, cardId } = route?.params || {};
  const dispatch = useAppDispatch();
  const reduxStatements = useCreditCardStatements();
  const statements = reduxStatements || [];

  const [regenerateTarget, setRegenerateTarget] = useState(null);
  const [regenerating, setRegenerating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [datePickerTarget, setDatePickerTarget] = useState(null);
  const [datePickerVisible, setDatePickerVisible] = useState(false);
  const [updatingDate, setUpdatingDate] = useState(false);
  const [filterMode, setFilterMode] = useState("all");

  const isWide = windowWidth >= 680;

  const palette = useMemo(() => {
    const primary = theme?.primary || "#4B7CF3";
    if (isDarkMode) {
      return {
        bg: theme?.bg || "#0B0F17",
        headerBg: theme?.headerBg || "#111827",
        headerBorder: "#1F2937",
        cardBg: theme?.cardBg || "#182234",
        cardBorder: theme?.cardBorder || "#334155",
        surfaceSubtle: "#1E293B",
        divider: "#293548",
        textPrimary: theme?.textPrimary || "#F8FAFC",
        textSecondary: theme?.textSecondary || "#94A3B8",
        textMuted: "#64748B",
        primary,
        primarySoft: "rgba(75, 124, 243, 0.16)",
        primaryBorder: "rgba(96, 165, 250, 0.35)",
        primaryText: "#93C5FD",
        positive: "#34D399",
        positiveBg: "rgba(16, 185, 129, 0.14)",
        warning: "#FBBF24",
        warningBg: "rgba(245, 158, 11, 0.15)",
        negative: "#F87171",
        negativeBg: "rgba(239, 68, 68, 0.14)",
      };
    }

    return {
      bg: theme?.bg || "#F8F9FF",
      headerBg: theme?.headerBg || "#FFFFFF",
      headerBorder: "#F1F5F9",
      cardBg: theme?.cardBg || "#FFFFFF",
      cardBorder: theme?.cardBorder || "#E2E8F0",
      surfaceSubtle: "#F8FAFC",
      divider: "#F1F5F9",
      textPrimary: theme?.textPrimary || "#0B1C30",
      textSecondary: theme?.textSecondary || "#64748B",
      textMuted: "#94A3B8",
      primary,
      primarySoft: "#EFF4FF",
      primaryBorder: "#BFDBFE",
      primaryText: "#2563EB",
      positive: "#059669",
      positiveBg: "#ECFDF5",
      warning: "#D97706",
      warningBg: "#FEF3C7",
      negative: "#DC2626",
      negativeBg: "#FEF2F2",
    };
  }, [isDarkMode, theme]);

  useLayoutEffect(() => {
    if (typeof navigation?.setOptions !== "function") return;
    navigation.setOptions({
      title: "Credit Card Statements",
      headerStyle: {
        backgroundColor: palette.headerBg,
        elevation: 0,
        shadowOpacity: 0,
        borderBottomWidth: 1,
        borderBottomColor: palette.headerBorder,
      },
      headerTitleStyle: {
        fontSize: 18,
        fontWeight: "700",
        color: palette.textPrimary,
      },
      headerTintColor: palette.textPrimary,
      headerRight: () => (
        <TouchableOpacity
          onPress={toggleBalance}
          activeOpacity={0.75}
          accessibilityLabel={balanceVisible ? "Hide statement amounts" : "Show statement amounts"}
          style={[
            styles.headerEyeBtn,
            {
              backgroundColor: palette.surfaceSubtle,
              borderColor: palette.cardBorder,
            },
          ]}
        >
          <MaterialCommunityIcons
            name={balanceVisible ? "eye-outline" : "eye-off-outline"}
            size={18}
            color={palette.textPrimary}
          />
        </TouchableOpacity>
      ),
    });
  }, [navigation, palette, balanceVisible, toggleBalance]);

  const filterStatements = useCallback(
    (items) => {
      if (!items || items.length === 0) return [];
      if (!sourceId && !cardId) return items;

      const filtered = items.filter((item) => {
        if (sourceId && Number(item.source_id) === Number(sourceId)) return true;
        if (cardId && Number(item.card_id) === Number(cardId)) return true;
        return false;
      });

      if (filtered.length === 0 && items.length > 0) {
        console.warn(
          `[CreditCardStatements] Filter sourceId=${sourceId}, cardId=${cardId} returned 0 results. Falling back to all statements.`
        );
        const uniqueCardIds = [...new Set(items.map((it) => it.card_id))];
        if (uniqueCardIds.length === 1) {
          return items;
        }
      }

      return filtered;
    },
    [sourceId, cardId]
  );

  const load = async () => {
    try {
      setLoading(true);
      await runCreditCardStatementScheduler();
      const items = await getAllCreditCardStatements();
      dispatch(setStatements(filterStatements(items)));
    } catch (e) {
      console.warn("[CreditCardStatements] Scheduler sync error:", e);
      try {
        const items = await getAllCreditCardStatements();
        dispatch(setStatements(filterStatements(items)));
      } catch (err) {
        console.error("[CreditCardStatements] Fallback fetch error:", err);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleOpenDatePicker = (statement) => {
    setDatePickerTarget(statement);
    setDatePickerVisible(true);
  };

  const handleSelectStatementDate = async (newDate) => {
    if (!datePickerTarget || !newDate || updatingDate) return;
    try {
      setUpdatingDate(true);
      setDatePickerVisible(false);
      const newDateStr = toLocalDateKey(newDate);
      if (!newDateStr) return;
      await updateCreditCardStatement(datePickerTarget.id, {
        statement_date: newDateStr,
      });
      await load();
      Alert.alert("Success", "Statement date updated successfully.");
    } catch (err) {
      console.error("[CreditCardStatements] Update date error:", err);
      Alert.alert("Error", err?.message || "Failed to update statement date.");
    } finally {
      setUpdatingDate(false);
      setDatePickerTarget(null);
    }
  };

  const handleRegenerateStatement = useCallback((statement) => {
    setRegenerateTarget(statement);
  }, []);

  const confirmRegenerateStatement = useCallback(async () => {
    if (!regenerateTarget || regenerating) return;
    try {
      setRegenerating(true);
      await regenerateCreditCardStatement(regenerateTarget.id);
      const items = await getAllCreditCardStatements();
      dispatch(setStatements(filterStatements(items)));
      setRegenerateTarget(null);
    } catch (error) {
      console.error("[CreditCardStatements] Regenerate failed:", error);
      setRegenerateTarget(null);
      Alert.alert(
        "Regenerate Failed",
        error?.message || "Unable to regenerate the statement."
      );
    } finally {
      setRegenerating(false);
    }
  }, [regenerateTarget, regenerating, dispatch, filterStatements]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [sourceId, cardId, filterStatements])
  );

  const isStatementPaid = (statement) => {
    const isBillPaid =
      Number(statement.bill_is_paid) === 1 ||
      statement.bill_is_paid === true ||
      statement.bill_is_paid === "1" ||
      String(statement.bill_is_paid).toLowerCase() === "true";
    const isStatusPaid =
      String(statement.bill_status).toLowerCase() === "paid" ||
      String(statement.status).toLowerCase() === "paid";
    const closingBal = Number(statement.closing_balance || 0);
    const isBalancePaid = closingBal <= 0;

    return isBillPaid || isStatusPaid || isBalancePaid;
  };

  const { totalDue, totalMinimum, dueCount, paidCount } = useMemo(() => {
    return statements.reduce(
      (acc, statement) => {
        if (isStatementPaid(statement)) {
          acc.paidCount += 1;
          return acc;
        }
        acc.dueCount += 1;
        const remaining = Math.max(
          0,
          Number(statement.closing_balance || 0) - Number(statement.payments || 0)
        );
        const remainingMin = Math.max(
          0,
          Number(statement.minimum_due || 0) - Number(statement.payments || 0)
        );
        acc.totalDue += remaining;
        acc.totalMinimum += remainingMin;
        return acc;
      },
      { totalDue: 0, totalMinimum: 0, dueCount: 0, paidCount: 0 }
    );
  }, [statements]);

  const displayedStatements = useMemo(() => {
    if (filterMode === "due") return statements.filter((s) => !isStatementPaid(s));
    if (filterMode === "paid") return statements.filter((s) => isStatementPaid(s));
    return statements;
  }, [statements, filterMode]);

  const pickerInitialDate = useMemo(
    () => parseLocalDateOnly(datePickerTarget?.statement_date) || new Date(),
    [datePickerTarget?.statement_date]
  );

  const maskOrCurrency = (amount) => (balanceVisible ? formatCurrency(amount) : "••••••");

  const listHeader = (
    <View style={styles.headerBlock}>
      {/* HERO OVERVIEW CARD */}
      <View
        style={[
          styles.heroCard,
          {
            backgroundColor: palette.cardBg,
            borderColor: palette.cardBorder,
          },
          !isDarkMode && styles.cardShadowLight,
        ]}
      >
        <View style={styles.heroTop}>
          <View style={styles.heroTitleGroup}>
            <View style={[styles.heroIconWrapper, { backgroundColor: palette.primarySoft }]}>
              <MaterialCommunityIcons name="receipt" size={21} color={palette.primaryText} />
            </View>
            <View style={styles.heroTopTextRow}>
              <Text style={[styles.heroTitle, { color: palette.textSecondary }]}>
                TOTAL STATEMENT DUE
              </Text>
              <Text style={[styles.heroSubtitle, { color: palette.textMuted }]}>
                {statements.length} {statements.length === 1 ? "statement" : "statements"}
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.heroStatusPill,
              { backgroundColor: dueCount === 0 ? palette.positiveBg : palette.warningBg },
            ]}
          >
            <View
              style={[
                styles.heroStatusDot,
                { backgroundColor: dueCount === 0 ? palette.positive : palette.warning },
              ]}
            />
            <Text
              style={[
                styles.heroStatusText,
                { color: dueCount === 0 ? palette.positive : palette.warning },
              ]}
            >
              {dueCount === 0 ? "All Clear" : `${dueCount} Due`}
            </Text>
          </View>
        </View>

        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          style={[styles.heroAmount, { color: palette.textPrimary }]}
        >
          {maskOrCurrency(totalDue)}
        </Text>

        {/* Three Metric Sub-Tiles */}
        <View
          style={[
            styles.statsStrip,
            {
              backgroundColor: palette.surfaceSubtle,
              borderColor: palette.cardBorder,
            },
          ]}
        >
          <View style={styles.heroStatItem}>
            <Text style={[styles.heroStatLabel, { color: palette.textSecondary }]}>
              MINIMUM DUE
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.heroStatValue, { color: palette.textPrimary }]}
            >
              {maskOrCurrency(totalMinimum)}
            </Text>
          </View>

          <View style={[styles.heroStatDivider, { backgroundColor: palette.cardBorder }]} />

          <View style={styles.heroStatItem}>
            <Text style={[styles.heroStatLabel, { color: palette.textSecondary }]}>
              STATEMENTS
            </Text>
            <Text style={[styles.heroStatValue, { color: palette.textPrimary }]}>
              {statements.length}
            </Text>
          </View>

          <View style={[styles.heroStatDivider, { backgroundColor: palette.cardBorder }]} />

          <View style={styles.heroStatItem}>
            <Text style={[styles.heroStatLabel, { color: palette.textSecondary }]}>
              PAID
            </Text>
            <Text style={[styles.heroStatValue, { color: palette.positive }]}>{paidCount}</Text>
          </View>
        </View>
      </View>

      {/* FILTER CHIPS */}
      {statements.length > 0 && (
        <View style={styles.filterRow}>
          {FILTER_OPTIONS.map((opt) => {
            const active = filterMode === opt.key;
            const count =
              opt.key === "all" ? statements.length : opt.key === "due" ? dueCount : paidCount;
            return (
              <TouchableOpacity
                key={opt.key}
                activeOpacity={0.78}
                onPress={() => setFilterMode(opt.key)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? palette.primarySoft : palette.cardBg,
                    borderColor: active ? palette.primaryBorder : palette.cardBorder,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    { color: active ? palette.primaryText : palette.textSecondary },
                  ]}
                >
                  {opt.label} ({count})
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      {loading && statements.length === 0 ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={palette.primary} />
          <Text style={[styles.loadingText, { color: palette.textSecondary }]}>
            Loading credit card statements...
          </Text>
        </View>
      ) : (
        <FlatList
          data={displayedStatements}
          keyExtractor={(item) => String(item.id)}
          ListHeaderComponent={listHeader}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(36, (insets?.bottom || 0) + 24) },
            isWide && styles.wideContainer,
          ]}
          showsVerticalScrollIndicator={false}
          refreshing={loading}
          onRefresh={load}
          ListEmptyComponent={
            <View
              style={[
                styles.emptyState,
                {
                  backgroundColor: palette.cardBg,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              <View style={[styles.emptyIconContainer, { backgroundColor: palette.surfaceSubtle }]}>
                <MaterialCommunityIcons
                  name="file-document-outline"
                  size={36}
                  color={palette.textMuted}
                />
              </View>
              <Text style={[styles.emptyTitle, { color: palette.textPrimary }]}>
                {statements.length > 0 ? `No ${filterMode.toUpperCase()} Statements` : "No Statements Found"}
              </Text>
              <Text style={[styles.emptySubtitle, { color: palette.textSecondary }]}>
                {statements.length > 0
                  ? "Switch filter above to view your other statements."
                  : "You don't have any generated statements yet."}
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const isPaid = isStatementPaid(item);
            const paymentsMade = Number(item.payments || 0);
            const remainingBal = Math.max(0, Number(item.closing_balance || 0) - paymentsMade);
            const itemColor = item.card_color || palette.primary;
            const accentReadable = getReadableColor(itemColor, isDarkMode, palette.primary);
            const accentSoftBg = getSoftTint(itemColor, isDarkMode, palette.primarySoft);

            return (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() =>
                  navigation.navigate("CreditCardStatementDetail", {
                    statementId: item.id,
                  })
                }
                style={[
                  styles.statementCard,
                  {
                    backgroundColor: palette.cardBg,
                    borderColor: palette.cardBorder,
                    borderLeftColor: itemColor,
                  },
                  !isDarkMode && styles.cardShadowLight,
                ]}
              >
                {/* Card Top Header */}
                <View style={styles.cardHeader}>
                  <View style={styles.cardHeaderLeft}>
                    <View style={[styles.cardIconWrapper, { backgroundColor: accentSoftBg }]}>
                      <MaterialCommunityIcons
                        name="credit-card-outline"
                        size={19}
                        color={accentReadable}
                      />
                    </View>
                    <View style={styles.cardTitleCol}>
                      <Text numberOfLines={1} style={[styles.cardName, { color: palette.textPrimary }]}>
                        {item.card_name || "Credit Card"}
                      </Text>
                      <TouchableOpacity
                        activeOpacity={0.7}
                        onPress={(e) => {
                          e?.stopPropagation?.();
                          handleOpenDatePicker(item);
                        }}
                        style={styles.cardDateBtn}
                      >
                        <Text numberOfLines={1} style={[styles.cardDate, { color: palette.textSecondary }]}>
                          Generated on {formatDate(item.statement_date)}
                        </Text>
                        <MaterialCommunityIcons
                          name="pencil"
                          size={12}
                          color={palette.primaryText}
                          style={{ marginLeft: 4 }}
                        />
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View
                    style={[
                      styles.statusBadge,
                      { backgroundColor: isPaid ? palette.positiveBg : palette.primarySoft },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={isPaid ? "check-circle" : "clock-outline"}
                      size={12}
                      color={isPaid ? palette.positive : palette.primaryText}
                    />
                    <Text
                      style={[
                        styles.statusText,
                        { color: isPaid ? palette.positive : palette.primaryText },
                      ]}
                    >
                      {isPaid ? "PAID" : "DUE"}
                    </Text>
                  </View>
                </View>

                {/* Period & Due Date Strip */}
                <View
                  style={[
                    styles.cycleStrip,
                    {
                      backgroundColor: palette.surfaceSubtle,
                      borderColor: palette.cardBorder,
                    },
                  ]}
                >
                  <View style={styles.detailRow}>
                    <Feather name="calendar" size={13} color={palette.textMuted} />
                    <Text numberOfLines={1} style={[styles.detailText, { color: palette.textSecondary }]}>
                      Period:{" "}
                      <Text style={[styles.detailValue, { color: palette.textPrimary }]}>
                        {formatDate(item.statement_start)} – {formatDate(item.statement_end)}
                      </Text>
                    </Text>
                  </View>

                  <View style={[styles.detailRow, { marginBottom: 0 }]}>
                    <Feather name="clock" size={13} color={palette.textMuted} />
                    <Text numberOfLines={1} style={[styles.detailText, { color: palette.textSecondary }]}>
                      Due By:{" "}
                      <Text
                        style={[
                          styles.detailValue,
                          { color: isPaid ? palette.positive : palette.negative },
                        ]}
                      >
                        {formatDate(item.due_date)}
                      </Text>
                    </Text>
                  </View>
                </View>

                {/* Row 1 of Footer: Non-Wrapping Balances */}
                <View style={styles.footerBalancesRow}>
                  <View style={styles.footerBalanceBox}>
                    <Text style={[styles.footerBalanceLabel, { color: palette.textSecondary }]}>
                      CLOSING BALANCE
                    </Text>
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                      style={[styles.footerBalanceAmount, { color: palette.textPrimary }]}
                    >
                      {maskOrCurrency(item.closing_balance)}
                    </Text>
                    {paymentsMade > 0 && (
                      <Text style={[styles.paidSubText, { color: palette.positive }]}>
                        Paid: {maskOrCurrency(paymentsMade)}
                      </Text>
                    )}
                  </View>

                  <View style={styles.minDueBox}>
                    <Text style={[styles.minDueLabel, { color: palette.textSecondary }]}>
                      {isPaid ? "STATUS" : "REMAINING DUE"}
                    </Text>
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                      style={[
                        styles.minDueAmount,
                        { color: isPaid ? palette.positive : palette.textPrimary },
                      ]}
                    >
                      {isPaid ? "Fully Paid" : maskOrCurrency(remainingBal)}
                    </Text>
                  </View>
                </View>

                {/* Row 2 of Footer: Clean Action Strip */}
                <View style={[styles.footerActionsRow, { borderTopColor: palette.divider }]}>
                  <Text style={[styles.minDueHint, { color: palette.textMuted }]}>
                    {Number(item.minimum_due || 0) > 0 && !isPaid
                      ? `Min Due ${maskOrCurrency(item.minimum_due)}`
                      : "Tap card for breakdown"}
                  </Text>

                  <View style={styles.footerActions}>
                    <TouchableOpacity
                      activeOpacity={0.75}
                      style={[
                        styles.editDateBtn,
                        {
                          backgroundColor: palette.primarySoft,
                          borderColor: palette.primaryBorder,
                        },
                      ]}
                      onPress={(e) => {
                        e?.stopPropagation?.();
                        handleOpenDatePicker(item);
                      }}
                    >
                      <MaterialCommunityIcons name="calendar-edit" size={14} color={palette.primaryText} />
                      <Text style={[styles.actionBtnText, { color: palette.primaryText }]}>Date</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.75}
                      style={[
                        styles.regenerateBtn,
                        {
                          backgroundColor: palette.surfaceSubtle,
                          borderColor: palette.cardBorder,
                        },
                      ]}
                      onPress={(e) => {
                        e?.stopPropagation?.();
                        handleRegenerateStatement(item);
                      }}
                    >
                      <Feather name="refresh-cw" size={13} color={palette.textSecondary} />
                      <Text style={[styles.actionBtnText, { color: palette.textSecondary }]}>Sync</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}

      <CommonBottomSheetModal
        visible={!!regenerateTarget}
        type="info"
        icon="refresh"
        title="Regenerate Statement?"
        subtitle={
          regenerateTarget
            ? `Statement from ${formatDate(regenerateTarget.statement_date)} for ${regenerateTarget.card_name || "Credit Card"}`
            : ""
        }
        confirmLabel="Regenerate"
        cancelLabel="Cancel"
        confirmIcon="refresh"
        loading={regenerating}
        warningTitle="Statement Recalculation Notice"
        warnings={[
          {
            title: "Recalculate Statement",
            text: "Recalculates total dues and balances from latest transactions.",
          },
          { title: "Payments Safe", text: "Bills already marked as paid will remain paid." },
          {
            title: "Automatic Sync",
            text: "Linked expenses and statement totals will sync immediately.",
          },
        ]}
        onCancel={() => {
          if (!regenerating) setRegenerateTarget(null);
        }}
        onConfirm={confirmRegenerateStatement}
      />

      <MuiDateTimePicker
        visible={datePickerVisible}
        initialDate={pickerInitialDate}
        hideTime={true}
        onClose={() => {
          setDatePickerVisible(false);
          setDatePickerTarget(null);
        }}
        onSelect={handleSelectStatementDate}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  wideContainer: {
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
  },
  cardShadowLight: {
    ...Platform.select({
      ios: {
        shadowColor: "#0F172A",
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
  headerEyeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 14,
  },
  headerBlock: {
    marginBottom: 14,
  },
  heroCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
  },
  heroTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 10,
  },
  heroTitleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  heroIconWrapper: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  heroTopTextRow: {
    flex: 1,
    minWidth: 0,
  },
  heroTitle: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.6,
  },
  heroSubtitle: {
    fontSize: 11.5,
    fontWeight: "600",
    marginTop: 1,
  },
  heroStatusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    flexShrink: 0,
  },
  heroStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  heroStatusText: {
    fontSize: 11,
    fontWeight: "800",
  },
  heroAmount: {
    fontSize: 28,
    fontWeight: "900",
    letterSpacing: -0.4,
    fontVariant: ["tabular-nums"],
    marginBottom: 14,
  },
  statsStrip: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 8,
  },
  heroStatItem: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 4,
    minWidth: 0,
  },
  heroStatDivider: {
    width: 1,
    height: 26,
  },
  heroStatLabel: {
    fontSize: 9.5,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  heroStatValue: {
    fontSize: 14,
    fontWeight: "800",
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 12,
  },
  filterChip: {
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  listContent: {
    paddingHorizontal: 14,
    paddingTop: 14,
  },
  emptyState: {
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 40,
    paddingHorizontal: 24,
  },
  emptyIconContainer: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16.5,
    fontWeight: "800",
    marginBottom: 5,
  },
  emptySubtitle: {
    fontSize: 13,
    textAlign: "center",
  },
  statementCard: {
    marginBottom: 12,
    padding: 15,
    borderRadius: 20,
    borderWidth: 1,
    borderLeftWidth: 4,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 12,
  },
  cardHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    minWidth: 0,
  },
  cardIconWrapper: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 11,
    flexShrink: 0,
  },
  cardTitleCol: {
    flex: 1,
    minWidth: 0,
  },
  cardName: {
    fontSize: 16,
    fontWeight: "800",
  },
  cardDateBtn: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 2,
  },
  cardDate: {
    fontSize: 11.5,
    fontWeight: "500",
    flexShrink: 1,
  },
  statusBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    flexShrink: 0,
  },
  statusText: {
    fontSize: 10.5,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  cycleStrip: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
    marginBottom: 12,
    gap: 5,
  },
  detailRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  detailText: {
    fontSize: 12.5,
    marginLeft: 7,
    flex: 1,
  },
  detailValue: {
    fontWeight: "700",
  },
  footerBalancesRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 11,
  },
  footerBalanceBox: {
    flex: 1,
    minWidth: 0,
  },
  footerBalanceLabel: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  footerBalanceAmount: {
    fontSize: 17.5,
    fontWeight: "900",
    fontVariant: ["tabular-nums"],
  },
  paidSubText: {
    fontSize: 11,
    fontWeight: "700",
    marginTop: 2,
  },
  minDueBox: {
    flex: 1,
    alignItems: "flex-end",
    minWidth: 0,
  },
  minDueLabel: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  minDueAmount: {
    fontSize: 16,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  footerActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    paddingTop: 10,
    gap: 8,
  },
  minDueHint: {
    fontSize: 11.5,
    fontWeight: "600",
    flex: 1,
  },
  footerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 0,
  },
  editDateBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  regenerateBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: "700",
  },
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 60,
  },
  loadingText: {
    fontSize: 14,
    fontWeight: "600",
    marginTop: 12,
  },
});
