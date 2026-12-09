import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import {
  getTransactionType,
  getAmountPrefix,
  getTypeIcon,
} from '../utils/transactionUtils';
import CurrencyText from './CurrencyText';

function parseHexLuminance(hex) {
  if (typeof hex !== 'string') return 0.5;
  let clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return 0.5;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function getReadableColor(hex, isDarkMode, fallback) {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return fallback;
  const lum = parseHexLuminance(hex);
  if (isDarkMode && lum < 0.22) return '#94A3B8';
  if (!isDarkMode && lum > 0.86) return '#475569';
  return hex;
}

function getSoftTint(hex, isDarkMode, fallbackBg) {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return fallbackBg;
  let clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallbackBg;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${isDarkMode ? 0.18 : 0.12})`;
}

function TransactionListItem({
  item,
  category,
  source,
  toSource,
  currentSourceId,
  isLast,
  showDate,
  hideAmount,
  onPress,
  onLongPress,
  onPressItem,
  onLongPressItem,
}) {
  const { isDarkMode, theme } = useTheme();
  const { width } = useWindowDimensions();
  const isCompact = width < 360;

  const type = getTransactionType(item);

  const palette = isDarkMode
    ? {
      cardBg: theme?.cardBg || '#182234',
      cardBorder: theme?.cardBorder || '#334155',
      surfaceSubtle: '#1E293B',
      textPrimary: theme?.textPrimary || '#F3F4F6',
      textSecondary: theme?.textSecondary || '#9CA3AF',
      textMuted: '#64748B',
      income: '#34D399',
      expense: '#F87171',
      transfer: '#60A5FA',
      transferBg: 'rgba(59, 130, 246, 0.16)',
      uncountedBg: '#1E293B',
      uncountedText: '#94A3B8',
    }
    : {
      cardBg: theme?.cardBg || '#FFFFFF',
      cardBorder: theme?.cardBorder || '#E2E8F0',
      surfaceSubtle: '#F1F5F9',
      textPrimary: theme?.textPrimary || '#0B1C30',
      textSecondary: theme?.textSecondary || '#64748B',
      textMuted: '#94A3B8',
      income: '#059669',
      expense: '#DC2626',
      transfer: '#2563EB',
      transferBg: '#EFF6FF',
      uncountedBg: '#F1F5F9',
      uncountedText: '#64748B',
    };

  let amountColor =
    type === 'income'
      ? palette.income
      : type === 'transfer'
        ? palette.transfer
        : palette.expense;
  let prefix = getAmountPrefix(type);

  if (type === 'transfer' && currentSourceId) {
    if (String(item.source_id) === String(currentSourceId)) {
      amountColor = palette.expense;
      prefix = '- ';
    } else if (String(item.toAccount) === String(currentSourceId)) {
      amountColor = palette.income;
      prefix = '+ ';
    }
  }

  const accentColor =
    type === 'income'
      ? palette.income
      : type === 'transfer'
        ? amountColor
        : palette.expense;

  const rawIconColor =
    type === 'transfer'
      ? accentColor
      : category?.color || accentColor;
  const readableIconColor = getReadableColor(rawIconColor, isDarkMode, accentColor);
  const iconBoxBg = getSoftTint(
    rawIconColor,
    isDarkMode,
    isDarkMode ? palette.surfaceSubtle : '#EFF6FF',
  );
  const badgeBg = getSoftTint(rawIconColor, isDarkMode, palette.surfaceSubtle);

  const transactionDate = new Date(item.date);
  const isValidTxDate = !Number.isNaN(transactionDate.getTime());
  const timeText = isValidTxDate
    ? transactionDate.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
    : '';
  const dateText = isValidTxDate
    ? transactionDate.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
    : '';

  const isUncounted = item.is_counted === 0;
  const fromName = source?.name || item.source_name || 'No account';
  const toName = toSource?.name || item.to_source_name || 'No account';
  const categoryName = category?.name || item.category_name || 'Uncategorized';

  const cardRadius = isCompact ? 15 : 17;
  const iconBoxSize = isCompact ? 42 : 46;
  const iconBoxRadius = isCompact ? 13 : 14;
  const rowPadH = isCompact ? 11 : 13;
  const rowPadV = isCompact ? 10 : 12;

  return (
    <TouchableOpacity
      activeOpacity={0.84}
      onPress={onPressItem ? () => onPressItem(item) : onPress}
      onLongPress={onLongPressItem ? () => onLongPressItem(item) : onLongPress}
      delayLongPress={260}
      style={{
        marginBottom: isLast ? 12 : 9,
      }}
    >
      <View
        style={[
          styles.card,
          {
            backgroundColor: palette.cardBg,
            borderColor: palette.cardBorder,
            borderLeftColor: isUncounted ? palette.textMuted : accentColor,
            borderRadius: cardRadius,
            paddingHorizontal: rowPadH,
            paddingVertical: rowPadV,
            minHeight: isCompact ? 72 : 78,
          },
          !isDarkMode && styles.cardShadowLight,
        ]}
      >
        <View style={styles.row}>
          {/* CATEGORY / TRANSFER ICON */}
          <View
            style={[
              styles.iconBox,
              {
                width: iconBoxSize,
                height: iconBoxSize,
                borderRadius: iconBoxRadius,
                backgroundColor: iconBoxBg,
                marginRight: isCompact ? 10 : 12,
              },
            ]}
          >
            <MaterialCommunityIcons
              name={
                type === 'transfer'
                  ? 'swap-horizontal'
                  : category?.icon || getTypeIcon(type)
              }
              size={isCompact ? 20 : 22}
              color={readableIconColor}
            />
          </View>

          {/* MIDDLE DETAILS */}
          <View style={styles.middleCol}>
            <Text
              numberOfLines={2}
              ellipsizeMode="tail"
              style={[
                styles.notesText,
                {
                  fontSize: isCompact ? 14 : 15,
                  lineHeight: isCompact ? 18 : 20,
                  color: isUncounted ? palette.textSecondary : palette.textPrimary,
                },
              ]}
            >
              {item.notes || (type === 'transfer' ? 'Account Transfer' : categoryName)}
            </Text>

            {/* CATEGORY + ACCOUNT METADATA (wraps cleanly on narrow phones) */}
            <View style={styles.metaWrap}>
              {type === 'transfer' ? (
                <>
                  <View
                    style={[
                      styles.transferBadge,
                      { backgroundColor: palette.transferBg },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.transferBadgeText,
                        { color: palette.transfer },
                      ]}
                    >
                      Transfer
                    </Text>
                  </View>

                  <View style={styles.transferRoute}>
                    <Text
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={[styles.sourceText, { color: palette.textSecondary }]}
                    >
                      {fromName}
                    </Text>
                    <MaterialCommunityIcons
                      name="arrow-right"
                      size={11}
                      color={palette.textMuted}
                      style={{ marginHorizontal: 3, flexShrink: 0 }}
                    />
                    <Text
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={[styles.sourceText, { color: palette.textSecondary }]}
                    >
                      {toName}
                    </Text>
                  </View>
                </>
              ) : (
                <>
                  <View
                    style={[
                      styles.categoryBadge,
                      {
                        backgroundColor: badgeBg,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={[
                        styles.categoryBadgeText,
                        { color: readableIconColor },
                      ]}
                    >
                      {categoryName}
                    </Text>
                  </View>

                  <View style={styles.sourceInline}>
                    <View
                      style={[
                        styles.metaDot,
                        { backgroundColor: palette.textMuted },
                      ]}
                    />
                    <Text
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={[styles.sourceText, { color: palette.textSecondary }]}
                    >
                      {fromName}
                    </Text>
                  </View>
                </>
              )}
            </View>
          </View>

          {/* RIGHT AMOUNT & TIME COLUMN */}
          <View
            style={[
              styles.amountCol,
              {
                minWidth: isCompact ? 64 : 72,
                maxWidth: isCompact ? '40%' : '42%',
              },
            ]}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.76}
              style={[
                styles.amountText,
                {
                  fontSize: isCompact ? 14.5 : 15.5,
                  color: isUncounted ? palette.textMuted : amountColor,
                  textDecorationLine: isUncounted ? 'line-through' : 'none',
                },
              ]}
            >
              {hideAmount ? (
                '••••••'
              ) : (
                <>
                  {prefix}
                  <CurrencyText amount={item.amount} />
                </>
              )}
            </Text>

            {isUncounted && (
              <View
                style={[
                  styles.uncountedBadge,
                  { backgroundColor: palette.uncountedBg },
                ]}
              >
                <Text
                  style={[
                    styles.uncountedText,
                    { color: palette.uncountedText },
                  ]}
                >
                  {item.type === 'expense' ? 'NOT SPEND' : 'NOT INCOME'}
                </Text>
              </View>
            )}

            {showDate && dateText ? (
              <View style={styles.timeRow}>
                <MaterialCommunityIcons
                  name="calendar-month-outline"
                  size={11}
                  color={palette.textMuted}
                />
                <Text style={[styles.dateText, { color: palette.textSecondary }]}>
                  {dateText}
                </Text>
              </View>
            ) : null}

            {timeText ? (
              <View style={styles.timeRow}>
                <MaterialCommunityIcons
                  name="clock-outline"
                  size={11}
                  color={palette.textMuted}
                />
                <Text style={[styles.timeText, { color: palette.textMuted }]}>
                  {timeText}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderLeftWidth: 4,
    justifyContent: 'center',
  },
  cardShadowLight: {
    ...Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.05,
        shadowRadius: 8,
      },
      android: {
        elevation: 2,
      },
      default: {},
    }),
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBox: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  middleCol: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    paddingRight: 8,
  },
  notesText: {
    fontWeight: '700',
    letterSpacing: -0.15,
  },
  metaWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    rowGap: 4,
    columnGap: 6,
    marginTop: 6,
  },
  categoryBadge: {
    borderRadius: 7,
    paddingHorizontal: 7,
    paddingVertical: 3,
    maxWidth: '100%',
  },
  categoryBadgeText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
  },
  transferBadge: {
    borderRadius: 7,
    paddingHorizontal: 7,
    paddingVertical: 3,
    flexShrink: 0,
  },
  transferBadgeText: {
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  transferRoute: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
  },
  sourceInline: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
  },
  metaDot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    marginRight: 5,
    flexShrink: 0,
  },
  sourceText: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  amountCol: {
    flexShrink: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  amountText: {
    textAlign: 'right',
    fontWeight: '800',
    letterSpacing: -0.25,
    fontVariant: ['tabular-nums'],
  },
  uncountedBadge: {
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  uncountedText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.35,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 4,
  },
  dateText: {
    fontSize: 10.5,
    fontWeight: '700',
    marginLeft: 3,
  },
  timeText: {
    fontSize: 10.5,
    fontWeight: '600',
    marginLeft: 3,
  },
});

export default React.memo(TransactionListItem);
