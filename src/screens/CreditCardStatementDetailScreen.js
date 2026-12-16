import React, { useState, useCallback, useEffect, useLayoutEffect, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
  useWindowDimensions,
} from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { getCreditCardStatementById, getStatementTransactions } from "../services/creditCards";
import { healBogusStatementRefunds } from "../services/creditCardScheduler";
import CurrencyText from "../components/CurrencyText";
import { formatCurrency } from "../utils/numberUtils";
import events from "../services/events";
import { useTheme } from "../context/ThemeContext";
import { useBalanceVisibility } from "../context/BalanceVisibilityContext";
import { getReadableColor, getSoftTint } from "../utils/budgetDashboardUtils";
import { formatStatementDateLabel, parseLocalDateOnly } from "../utils/creditCardFormUtils";

function formatDate(value) {
  if (!value) return "-";
  const clean = String(value).slice(0, 10);
  return formatStatementDateLabel(clean) || String(value);
}

function getSafeCardBg(hexColor, fallback) {
  const hex = String(hexColor || "").replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return fallback;
  return hexColor;
}

export default function CreditCardStatementDetailScreen({ route, navigation }) {
  const { isDarkMode, theme } = useTheme();
  const { balanceVisible, toggleBalance } = useBalanceVisibility();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { statementId } = route.params;

  const [statement, setStatement] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);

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
        chipBg: "#1E293B",
        chipText: "#CBD5E1",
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
      warningBg: "#FFFBEB",
      negative: "#DC2626",
      negativeBg: "#FEF2F2",
      chipBg: "#E2E8F0",
      chipText: "#475569",
    };
  }, [isDarkMode, theme]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      try {
        await healBogusStatementRefunds();
      } catch (e) {
        console.warn("[CreditCardStatementDetail] Healing error:", e);
      }
      const st = await getCreditCardStatementById(statementId);
      if (st) {
        setStatement(st);
        if (st.source_id) {
          const txs = await getStatementTransactions(st.source_id, st.statement_start, st.statement_end);
          setTransactions(txs);
        }
      }
    } catch (err) {
      console.error("Failed to load statement details", err);
    } finally {
      setLoading(false);
    }
  }, [statementId]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  useEffect(() => {
    const unsub = events.on("statementChanged", () => {
      loadData();
    });
    return () => unsub();
  }, [loadData]);

  useLayoutEffect(() => {
    if (typeof navigation?.setOptions !== "function") return;
    navigation.setOptions({
      title: "Statement Details",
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
      headerRight: statement
        ? () => (
            <View style={styles.headerActionsRow}>
              <TouchableOpacity
                onPress={toggleBalance}
                activeOpacity={0.75}
                accessibilityLabel={balanceVisible ? "Hide amounts" : "Show amounts"}
                style={[
                  styles.headerActionBtn,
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
              <TouchableOpacity
                onPress={() => navigation.navigate("CreditCardStatementEdit", { editData: statement })}
                activeOpacity={0.75}
                accessibilityLabel="Edit Statement"
                style={[
                  styles.headerActionBtn,
                  {
                    backgroundColor: palette.primarySoft,
                    borderColor: palette.primaryBorder,
                  },
                ]}
              >
                <MaterialCommunityIcons name="pencil-outline" size={18} color={palette.primaryText} />
              </TouchableOpacity>
            </View>
          )
        : undefined,
    });
  }, [navigation, statement, palette, balanceVisible, toggleBalance]);

  const isStatementPaid = (stmt) => {
    if (!stmt) return false;
    const isBillPaid =
      Number(stmt.bill_is_paid) === 1 ||
      stmt.bill_is_paid === true ||
      stmt.bill_is_paid === "1" ||
      String(stmt.bill_is_paid).toLowerCase() === "true";
    const isStatusPaid =
      String(stmt.bill_status).toLowerCase() === "paid" ||
      String(stmt.status).toLowerCase() === "paid";
    const closingBal = Number(stmt.closing_balance || 0);
    const isBalancePaid = closingBal <= 0;
    return isBillPaid || isStatusPaid || isBalancePaid;
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: palette.bg }]}>
        <ActivityIndicator size="large" color={palette.primary} />
      </View>
    );
  }

  if (!statement) {
    return (
      <View style={[styles.center, { backgroundColor: palette.bg }]}>
        <Text style={[styles.errorText, { color: palette.textSecondary }]}>Statement not found.</Text>
      </View>
    );
  }

  const paid = isStatementPaid(statement);
  const cardFaceColor = getSafeCardBg(statement.card_color, palette.primary);
  const accentReadable = getReadableColor(cardFaceColor, isDarkMode, palette.primary);
  const accentSoftBg = getSoftTint(cardFaceColor, isDarkMode, palette.primarySoft);

  const closingBal = Number(statement.closing_balance || 0);
  const paymentsMade = Number(statement.payments || 0);
  const refundsAmt = Number(statement.refunds || 0);
  const feesAmt = Number(statement.fees || 0);
  const interestAmt = Number(statement.interest || 0);
  const feesAndInt = feesAmt + interestAmt;
  const remainingDue = paid ? 0 : Math.max(0, closingBal - paymentsMade);
  const paidPct = closingBal > 0 ? Math.min(100, Math.round((paymentsMade / closingBal) * 100)) : paid ? 100 : 0;

  const maskOrCurrency = (amount) => (balanceVisible ? formatCurrency(amount) : "••••••");

  const summaryMetrics = [
    {
      key: "opening",
      label: "Opening Balance",
      value: maskOrCurrency(statement.opening_balance),
      icon: "scale-balance",
      iconBg: accentSoftBg,
      iconColor: accentReadable,
      valueColor: Number(statement.opening_balance || 0) < 0 ? palette.positive : palette.textPrimary,
      caption: null,
    },
    {
      key: "purchases",
      label: "Purchases & Debits",
      value: maskOrCurrency(statement.purchases),
      icon: "cart-outline",
      iconBg: palette.primarySoft,
      iconColor: palette.primaryText,
      valueColor: palette.textPrimary,
      caption: null,
    },
    {
      key: "payments",
      label: "Payments & Credits",
      value: maskOrCurrency(paymentsMade + refundsAmt),
      icon: "check-decagram-outline",
      iconBg: palette.positiveBg,
      iconColor: palette.positive,
      valueColor: palette.positive,
      caption: refundsAmt > 0 ? `Includes ${maskOrCurrency(refundsAmt)} refunds` : null,
      captionColor: palette.positive,
    },
    {
      key: "fees",
      label: "Fees & Interest",
      value: maskOrCurrency(feesAndInt),
      icon: "percent-outline",
      iconBg: feesAndInt > 0 ? palette.negativeBg : palette.surfaceSubtle,
      iconColor: feesAndInt > 0 ? palette.negative : palette.textSecondary,
      valueColor: feesAndInt > 0 ? palette.negative : palette.textPrimary,
      caption:
        feesAmt > 0 || interestAmt > 0
          ? [
              feesAmt > 0 ? `Fees: ${maskOrCurrency(feesAmt)}` : null,
              interestAmt > 0 ? `Interest: ${maskOrCurrency(interestAmt)}` : null,
            ]
              .filter(Boolean)
              .join(" · ")
          : null,
      captionColor: palette.textSecondary,
    },
  ];

  const renderHeader = () => (
    <View>
      {/* 1. BRANDED CREDIT CARD STATEMENT HERO */}
      <View
        style={[
          styles.heroShell,
          {
            backgroundColor: palette.cardBg,
            borderColor: palette.cardBorder,
          },
          !isDarkMode && styles.cardShadowLight,
        ]}
      >
        <View style={[styles.cardFace, { backgroundColor: cardFaceColor }]}>
          <View style={styles.decorCircleOne} />
          <View style={styles.decorCircleTwo} />

          <View style={styles.cardTopRow}>
            <View style={styles.cardBrandRow}>
              <View style={styles.emvChip}>
                <View style={styles.chipLineH} />
                <View style={styles.chipLineVLeft} />
                <View style={styles.chipLineVRight} />
              </View>
              <View style={styles.cardBrandMeta}>
                <Text numberOfLines={1} style={styles.bankName}>
                  {statement.card_name || "Credit Card"}
                </Text>
                <Text style={styles.statementEyebrow}>E-STATEMENT</Text>
              </View>
            </View>

            <View style={styles.cardTopRight}>
              <View
                style={[
                  styles.statusPill,
                  {
                    backgroundColor: paid ? "rgba(16, 185, 129, 0.28)" : "rgba(255, 255, 255, 0.22)",
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name={paid ? "check-circle" : "clock-outline"}
                  size={12}
                  color="#FFFFFF"
                />
                <Text style={styles.statusPillText}>{paid ? "PAID" : "DUE"}</Text>
              </View>
              <MaterialCommunityIcons
                name="contactless-payment"
                size={20}
                color="rgba(255,255,255,0.85)"
              />
            </View>
          </View>

          <View style={styles.cardAmountFooter}>
            <View style={styles.cardAmountLeft}>
              <Text style={styles.cardMicroLabel}>
                {paymentsMade > 0 && !paid ? "REMAINING DUE" : "TOTAL AMOUNT DUE"}
              </Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
                style={styles.cardHeroAmount}
              >
                {maskOrCurrency(paymentsMade > 0 && !paid ? remainingDue : closingBal)}
              </Text>
            </View>

            <View style={styles.cardAmountRight}>
              <Text style={styles.cardMicroLabel}>MIN DUE</Text>
              <Text numberOfLines={1} style={styles.cardMinDueValue}>
                {maskOrCurrency(statement.minimum_due)}
              </Text>
            </View>
          </View>
        </View>

        {/* Statement & Due Dates Strip */}
        <View style={[styles.cardDatesBody, { backgroundColor: palette.cardBg }]}>
          <View
            style={[
              styles.datesStrip,
              {
                backgroundColor: palette.surfaceSubtle,
                borderColor: palette.cardBorder,
              },
            ]}
          >
            <View style={styles.dateItem}>
              <View style={styles.dateLabelRow}>
                <MaterialCommunityIcons
                  name="calendar-check-outline"
                  size={14}
                  color={accentReadable}
                />
                <Text style={[styles.dateLabel, { color: palette.textSecondary }]}>
                  Statement Date
                </Text>
              </View>
              <Text style={[styles.dateValue, { color: palette.textPrimary }]}>
                {formatDate(statement.statement_date)}
              </Text>
            </View>

            <View style={[styles.dateVerticalDivider, { backgroundColor: palette.cardBorder }]} />

            <View style={styles.dateItem}>
              <View style={styles.dateLabelRow}>
                <MaterialCommunityIcons
                  name="calendar-clock-outline"
                  size={14}
                  color={paid ? palette.positive : palette.negative}
                />
                <Text style={[styles.dateLabel, { color: palette.textSecondary }]}>
                  Payment Due Date
                </Text>
              </View>
              <Text
                style={[
                  styles.dateValue,
                  { color: paid ? palette.positive : palette.negative },
                ]}
              >
                {formatDate(statement.due_date)}
              </Text>
            </View>
          </View>

          <View style={styles.periodRow}>
            <MaterialCommunityIcons name="calendar-range" size={14} color={palette.textMuted} />
            <Text style={[styles.periodText, { color: palette.textSecondary }]}>
              Billing Period: {formatDate(statement.statement_start)} – {formatDate(statement.statement_end)}
            </Text>
          </View>
        </View>
      </View>

      {/* 2. ACCOUNT SUMMARY CARD */}
      <View
        style={[
          styles.summaryCard,
          {
            backgroundColor: palette.cardBg,
            borderColor: palette.cardBorder,
          },
          !isDarkMode && styles.cardShadowLight,
        ]}
      >
        <View style={styles.summaryHeaderRow}>
          <View style={styles.summaryTitleGroup}>
            <View style={[styles.summaryHeaderIcon, { backgroundColor: accentSoftBg }]}>
              <MaterialCommunityIcons name="chart-box-outline" size={17} color={accentReadable} />
            </View>
            <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>
              Account Summary
            </Text>
          </View>

          <TouchableOpacity
            style={[
              styles.summaryEditBtn,
              {
                backgroundColor: palette.primarySoft,
                borderColor: palette.primaryBorder,
              },
            ]}
            activeOpacity={0.78}
            onPress={() => navigation.navigate("CreditCardStatementEdit", { editData: statement })}
          >
            <MaterialCommunityIcons name="pencil" size={13} color={palette.primaryText} />
            <Text style={[styles.summaryEditBtnText, { color: palette.primaryText }]}>Edit</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.summaryGrid}>
          {[summaryMetrics.slice(0, 2), summaryMetrics.slice(2, 4)].map((rowPair, rowIdx) => (
            <View key={`summary-row-${rowIdx}`} style={styles.summaryGridRow}>
              {rowPair.map((metric) => (
                <View
                  key={metric.key}
                  style={[
                    styles.summaryTile,
                    {
                      backgroundColor: palette.surfaceSubtle,
                      borderColor: palette.cardBorder,
                    },
                  ]}
                >
                  <View style={styles.summaryTileTop}>
                    <View style={[styles.summaryTileIcon, { backgroundColor: metric.iconBg }]}>
                      <MaterialCommunityIcons name={metric.icon} size={13} color={metric.iconColor} />
                    </View>
                    <Text
                      numberOfLines={2}
                      style={[styles.summaryLabel, { color: palette.textSecondary }]}
                    >
                      {metric.label}
                    </Text>
                  </View>

                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                    style={[styles.summaryValue, { color: metric.valueColor }]}
                  >
                    {metric.value}
                  </Text>

                  {!!metric.caption && (
                    <Text
                      numberOfLines={2}
                      style={[styles.breakdownText, { color: metric.captionColor }]}
                    >
                      {metric.caption}
                    </Text>
                  )}
                </View>
              ))}
            </View>
          ))}
        </View>

        {(paymentsMade > 0 || paid) && (
          <View style={styles.progressBlock}>
            <View style={styles.progressLabelsRow}>
              <Text style={[styles.progressCaption, { color: palette.textSecondary }]}>
                Paid {maskOrCurrency(paid ? closingBal : paymentsMade)}
              </Text>
              <Text style={[styles.progressPct, { color: palette.positive }]}>
                {paid ? "100%" : `${paidPct}%`} settled
              </Text>
            </View>
            <View style={[styles.progressTrack, { backgroundColor: palette.divider }]}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${paid ? 100 : paidPct}%`,
                    backgroundColor: palette.positive,
                  },
                ]}
              />
            </View>
          </View>
        )}

        <View style={[styles.divider, { backgroundColor: palette.divider }]} />

        <View style={styles.totalsRow}>
          <View style={styles.totalCol}>
            <Text style={[styles.totalLabel, { color: palette.textSecondary }]}>
              Total Amount Due
            </Text>
            <Text style={[styles.totalValue, { color: palette.textPrimary }]}>
              {maskOrCurrency(closingBal)}
            </Text>
          </View>
          <View style={[styles.totalCol, { alignItems: "flex-end" }]}>
            <Text style={[styles.totalLabel, { color: palette.textSecondary }]}>
              Minimum Amount Due
            </Text>
            <Text style={[styles.totalValueSecondary, { color: palette.textPrimary }]}>
              {maskOrCurrency(statement.minimum_due)}
            </Text>
          </View>
        </View>
      </View>

      {/* 3. TRANSACTION DETAILS SECTION HEADER */}
      <View style={styles.transactionsHeaderRow}>
        <View style={styles.transactionsTitleGroup}>
          <Text style={[styles.transactionsHeader, { color: palette.textPrimary }]}>
            Transaction Details
          </Text>
          <View style={[styles.sectionCountBadge, { backgroundColor: palette.chipBg }]}>
            <Text style={[styles.sectionCountText, { color: palette.chipText }]}>
              {transactions.length}
            </Text>
          </View>
        </View>
        {transactions.length > 0 && (
          <Text style={[styles.transactionsHint, { color: palette.textMuted }]}>
            In billing period
          </Text>
        )}
      </View>
    </View>
  );

  const renderTransaction = ({ item }) => {
    const isCredit = item.type === "income" || item.type === "transfer_in";
    const isNotCounted =
      item.is_counted !== null &&
      item.is_counted !== undefined &&
      Number(item.is_counted) === 0;
    const txDateObj = parseLocalDateOnly(item.date);
    const txDay = txDateObj ? String(txDateObj.getDate()) : formatDate(item.date).split(" ")[0];
    const txMonth = txDateObj
      ? txDateObj.toLocaleDateString("en-IN", { month: "short" }).toUpperCase()
      : String(formatDate(item.date).split(" ")[1] || "").toUpperCase();

    return (
      <View
        style={[
          styles.transactionRow,
          {
            backgroundColor: palette.cardBg,
            borderColor: palette.cardBorder,
          },
          !isDarkMode && styles.cardShadowLight,
        ]}
      >
        <View
          style={[
            styles.txDateBadge,
            {
              backgroundColor: palette.surfaceSubtle,
              borderColor: palette.cardBorder,
            },
          ]}
        >
          <Text style={[styles.txDate, { color: palette.textPrimary }]}>{txDay}</Text>
          <Text style={[styles.txMonth, { color: palette.textSecondary }]}>{txMonth}</Text>
        </View>

        <View style={styles.txDetailsCol}>
          <Text style={[styles.txNote, { color: palette.textPrimary }]} numberOfLines={2}>
            {item.notes || item.category_name || item.type || "Transaction"}
          </Text>
          {!!item.payee && (
            <Text style={[styles.txPayee, { color: palette.textSecondary }]} numberOfLines={1}>
              {item.payee}
            </Text>
          )}
          {isNotCounted && (
            <View
              style={[
                styles.notCountedTag,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              <Text style={[styles.notCountedTagText, { color: palette.textSecondary }]}>
                {item.type === "expense" ? "Not a Spend" : "Not a Income"}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.txAmountCol}>
          {balanceVisible ? (
            <CurrencyText
              style={[
                styles.txAmount,
                { color: isCredit ? palette.positive : palette.textPrimary },
              ]}
              amount={item.amount}
            />
          ) : (
            <Text style={[styles.txAmount, { color: palette.textPrimary }]}>••••</Text>
          )}
          <View
            style={[
              styles.txBadge,
              {
                backgroundColor: isCredit ? palette.positiveBg : palette.surfaceSubtle,
              },
            ]}
          >
            <Text
              style={[
                styles.txCrDr,
                { color: isCredit ? palette.positive : palette.textSecondary },
              ]}
            >
              {isCredit ? "CR" : "DR"}
            </Text>
          </View>
        </View>
      </View>
    );
  };

  const showPayBar = Boolean(statement.bill_id && !paid);

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <FlatList
        style={styles.flex1}
        data={transactions}
        keyExtractor={(item) => String(item.id)}
        ListHeaderComponent={renderHeader}
        renderItem={renderTransaction}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: showPayBar ? 20 : Math.max(24, (insets?.bottom || 0) + 16) },
          isWide && styles.wideContainer,
        ]}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View
            style={[
              styles.emptyStateCard,
              {
                backgroundColor: palette.cardBg,
                borderColor: palette.cardBorder,
              },
            ]}
          >
            <View style={[styles.emptyIconCircle, { backgroundColor: palette.surfaceSubtle }]}>
              <MaterialCommunityIcons
                name="text-box-remove-outline"
                size={34}
                color={palette.textMuted}
              />
            </View>
            <Text style={[styles.emptyTitle, { color: palette.textPrimary }]}>
              No Transactions
            </Text>
            <Text style={[styles.emptyText, { color: palette.textSecondary }]}>
              No transactions found for this billing period.
            </Text>
          </View>
        }
      />

      {showPayBar && (
        <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: palette.cardBg,
              borderTopColor: palette.cardBorder,
              paddingBottom: Math.max(insets?.bottom || 0, 12),
            },
          ]}
        >
          <View style={isWide ? styles.wideContainer : undefined}>
            <TouchableOpacity
              activeOpacity={0.85}
              style={[
                styles.payButton,
                {
                  backgroundColor: palette.primary,
                  shadowColor: palette.primary,
                },
              ]}
              onPress={() =>
                navigation.navigate("BillDetail", {
                  billId: statement.bill_id,
                  occurrenceId: statement.bill_id,
                })
              }
            >
              <MaterialCommunityIcons name="credit-card-check-outline" size={19} color="#FFFFFF" />
              <Text style={styles.payButtonText}>View & Pay Bill</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flex1: {
    flex: 1,
  },
  wideContainer: {
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  errorText: {
    fontSize: 16,
    fontWeight: "600",
  },
  listContent: {
    paddingHorizontal: 14,
    paddingTop: 14,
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
  headerActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginRight: 12,
  },
  headerActionBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  /* 1. Branded Card Statement Hero */
  heroShell: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: "hidden",
    marginBottom: 14,
  },
  cardFace: {
    padding: 18,
    position: "relative",
    overflow: "hidden",
  },
  decorCircleOne: {
    position: "absolute",
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: "rgba(255,255,255,0.08)",
    top: -48,
    right: -35,
  },
  decorCircleTwo: {
    position: "absolute",
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: "rgba(255,255,255,0.06)",
    bottom: -40,
    left: -20,
  },
  cardTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  cardBrandRow: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  emvChip: {
    width: 34,
    height: 24,
    borderRadius: 6,
    backgroundColor: "rgba(253, 224, 71, 0.34)",
    borderWidth: 1,
    borderColor: "rgba(253, 224, 71, 0.65)",
    marginRight: 11,
    position: "relative",
    overflow: "hidden",
    flexShrink: 0,
  },
  chipLineH: {
    position: "absolute",
    top: 11,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: "rgba(253, 224, 71, 0.65)",
  },
  chipLineVLeft: {
    position: "absolute",
    left: 11,
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: "rgba(253, 224, 71, 0.65)",
  },
  chipLineVRight: {
    position: "absolute",
    right: 11,
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: "rgba(253, 224, 71, 0.65)",
  },
  cardBrandMeta: {
    flex: 1,
    minWidth: 0,
  },
  bankName: {
    fontSize: 17,
    fontWeight: "800",
    color: "#FFFFFF",
    letterSpacing: 0.2,
  },
  statementEyebrow: {
    fontSize: 10,
    fontWeight: "700",
    color: "rgba(255,255,255,0.8)",
    marginTop: 2,
    letterSpacing: 0.8,
  },
  cardTopRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 0,
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusPillText: {
    color: "#FFFFFF",
    fontSize: 10.5,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  cardAmountFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    gap: 12,
  },
  cardAmountLeft: {
    flex: 1,
    minWidth: 0,
  },
  cardAmountRight: {
    alignItems: "flex-end",
    flexShrink: 0,
  },
  cardMicroLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "rgba(255,255,255,0.78)",
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  cardHeroAmount: {
    fontSize: 27,
    fontWeight: "900",
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
  },
  cardMinDueValue: {
    fontSize: 15,
    fontWeight: "800",
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
  },
  cardDatesBody: {
    padding: 14,
  },
  datesStrip: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  dateItem: {
    flex: 1,
    minWidth: 0,
  },
  dateLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginBottom: 3,
  },
  dateVerticalDivider: {
    width: 1,
    height: 28,
    marginHorizontal: 12,
  },
  dateLabel: {
    fontSize: 11,
    fontWeight: "600",
  },
  dateValue: {
    fontSize: 14.5,
    fontWeight: "800",
  },
  periodRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 10,
  },
  periodText: {
    fontSize: 12,
    fontWeight: "600",
  },

  /* 2. Account Summary Card */
  summaryCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    marginBottom: 18,
  },
  summaryHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  summaryTitleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  summaryHeaderIcon: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "800",
  },
  summaryEditBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    gap: 4,
  },
  summaryEditBtnText: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  summaryGrid: {
    gap: 10,
  },
  summaryGridRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 10,
  },
  summaryTile: {
    flex: 1,
    minWidth: 0,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 11,
  },
  summaryTileTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 7,
  },
  summaryTileIcon: {
    width: 22,
    height: 22,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  summaryLabel: {
    fontSize: 10.5,
    fontWeight: "600",
    lineHeight: 13.5,
    flex: 1,
    minWidth: 0,
  },
  summaryValue: {
    fontSize: 15,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  breakdownText: {
    fontSize: 11,
    marginTop: 3,
    fontWeight: "600",
  },
  progressBlock: {
    marginTop: 12,
  },
  progressLabelsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 5,
  },
  progressCaption: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  progressPct: {
    fontSize: 11.5,
    fontWeight: "700",
  },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
  },
  divider: {
    height: 1,
    marginVertical: 14,
  },
  totalsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  totalCol: {
    flex: 1,
    minWidth: 0,
  },
  totalLabel: {
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 3,
  },
  totalValue: {
    fontSize: 20,
    fontWeight: "900",
    fontVariant: ["tabular-nums"],
  },
  totalValueSecondary: {
    fontSize: 17,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },

  /* 3. Transactions Section */
  transactionsHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  transactionsTitleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  transactionsHeader: {
    fontSize: 17,
    fontWeight: "800",
  },
  sectionCountBadge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  sectionCountText: {
    fontSize: 11.5,
    fontWeight: "800",
  },
  transactionsHint: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  transactionRow: {
    flexDirection: "row",
    padding: 13,
    marginBottom: 9,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: "center",
  },
  txDateBadge: {
    width: 46,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
    flexShrink: 0,
  },
  txDate: {
    fontSize: 16,
    fontWeight: "800",
    lineHeight: 19,
  },
  txMonth: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  txDetailsCol: {
    flex: 1,
    justifyContent: "center",
    minWidth: 0,
  },
  txNote: {
    fontSize: 14.5,
    fontWeight: "700",
    marginBottom: 2,
  },
  txPayee: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  notCountedTag: {
    alignSelf: "flex-start",
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    marginTop: 5,
  },
  notCountedTagText: {
    fontSize: 10,
    fontWeight: "700",
  },
  txAmountCol: {
    alignItems: "flex-end",
    justifyContent: "center",
    marginLeft: 10,
    flexShrink: 0,
    gap: 4,
  },
  txAmount: {
    fontSize: 15,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  txBadge: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  txCrDr: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  emptyStateCard: {
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    paddingVertical: 32,
    paddingHorizontal: 24,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 15.5,
    fontWeight: "800",
    marginBottom: 4,
  },
  emptyText: {
    fontSize: 13,
    fontWeight: "500",
    textAlign: "center",
  },

  /* 4. Docked Bottom Bar */
  bottomBar: {
    paddingHorizontal: 14,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  payButton: {
    height: 50,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    elevation: 4,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
  },
  payButtonText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
    letterSpacing: 0.2,
  },
});
