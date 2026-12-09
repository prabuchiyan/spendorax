import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import ResponsiveBottomSheet from './ResponsiveBottomSheet';
import { getReadableColor, getSoftTint } from '../utils/budgetDashboardUtils';

const ICON_CATEGORIES = [
  {
    key: 'featured',
    label: 'Popular',
    color: '#4B7CF3',
    icons: [
      'bank',
      'cash',
      'credit-card-outline',
      'wallet-outline',
      'wallet',
      'piggy-bank-outline',
      'safe',
      'cellphone',
      'chart-line',
      'currency-inr',
      'currency-usd',
      'shield-check-outline',
      'home',
      'shopping',
      'store',
      'car',
      'food',
      'silverware-fork-knife',
      'coffee',
      'gift',
      'lightning-bolt',
      'wifi',
      'heart',
      'tag',
    ],
  },
  {
    key: 'accounts',
    label: 'Accounts',
    color: '#059669',
    icons: [
      'bank',
      'cash',
      'cash-multiple',
      'credit-card-outline',
      'credit-card',
      'wallet-outline',
      'wallet',
      'piggy-bank-outline',
      'safe',
      'cellphone',
      'chart-line',
      'trending-up',
      'currency-inr',
      'currency-usd',
      'briefcase-outline',
      'office-building',
      'shield-check-outline',
      'account-cash',
    ],
  },
  {
    key: 'bills',
    label: 'Bills & Home',
    color: '#F59E0B',
    icons: [
      'home',
      'home-outline',
      'lightning-bolt',
      'water-outline',
      'wifi',
      'television',
      'phone',
      'flash',
      'fire',
      'key-variant',
      'tools',
      'washing-machine',
      'calendar',
      'receipt',
    ],
  },
  {
    key: 'shopping',
    label: 'Food & Shop',
    color: '#8B5CF6',
    icons: [
      'shopping',
      'cart',
      'store',
      'food',
      'silverware-fork-knife',
      'coffee',
      'basket',
      'gift',
      'tag',
      'tshirt-crew',
      'pill',
      'hospital-box',
    ],
  },
  {
    key: 'travel',
    label: 'Travel & More',
    color: '#0EA5A4',
    icons: [
      'car',
      'bus',
      'bike',
      'train',
      'airplane',
      'gas-station',
      'movie',
      'music',
      'gamepad-variant',
      'camera',
      'book-open-variant',
      'dumbbell',
      'bell',
      'star-outline',
    ],
  },
];

function formatIconLabel(name) {
  return String(name || '')
    .replace(/-outline$/i, '')
    .replace(/-/g, ' ');
}

export default function IconPicker({
  visible,
  onClose,
  onSelect,
  selectedIcon = null,
  accentColor = null,
}) {
  const { isDarkMode, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('featured');

  useEffect(() => {
    if (visible) {
      setQuery('');
      setActiveCategory('featured');
    }
  }, [visible]);

  const primaryHex = accentColor || theme?.primary || '#4B7CF3';

  const palette = useMemo(() => {
    const accentReadable = getReadableColor(primaryHex, isDarkMode, '#4B7CF3');
    const accentSoft = getSoftTint(
      primaryHex,
      isDarkMode,
      isDarkMode ? 'rgba(75, 124, 243, 0.16)' : '#EFF4FF'
    );

    if (isDarkMode) {
      return {
        cardBg: theme?.cardBg || '#182234',
        cardBorder: theme?.cardBorder || '#334155',
        tileBg: '#1E293B',
        inputBg: '#131C2E',
        chipBg: '#1E293B',
        textPrimary: theme?.textPrimary || '#F3F4F6',
        textSecondary: theme?.textSecondary || '#9CA3AF',
        textMuted: '#64748B',
        handle: '#475569',
        accent: accentReadable,
        accentSolid: primaryHex,
        accentSoft,
      };
    }
    return {
      cardBg: theme?.cardBg || '#FFFFFF',
      cardBorder: theme?.cardBorder || '#E2E8F0',
      tileBg: '#F8FAFC',
      inputBg: '#F1F5F9',
      chipBg: '#F1F5F9',
      textPrimary: theme?.textPrimary || '#0B1C30',
      textSecondary: theme?.textSecondary || '#64748B',
      textMuted: '#94A3B8',
      handle: '#CBD5E1',
      accent: accentReadable,
      accentSolid: primaryHex,
      accentSoft,
    };
  }, [isDarkMode, theme, primaryHex]);

  const glyphMap = useMemo(() => MaterialCommunityIcons.glyphMap || {}, []);
  const allIcons = useMemo(() => Object.keys(glyphMap), [glyphMap]);

  const curatedByKey = useMemo(() => {
    const result = {};
    const iconColorLookup = {};
    for (const cat of ICON_CATEGORIES) {
      const valid = cat.icons.filter((name) =>
        Object.prototype.hasOwnProperty.call(glyphMap, name)
      );
      result[cat.key] = valid;
      valid.forEach((name) => {
        if (!iconColorLookup[name] && cat.key !== 'featured') {
          iconColorLookup[name] = cat.color;
        }
      });
    }
    return { result, iconColorLookup };
  }, [glyphMap]);

  const list = useMemo(() => {
    const q = (query || '').trim().toLowerCase();
    if (!q) {
      return curatedByKey.result[activeCategory] || curatedByKey.result.featured || [];
    }
    const curatedSet = new Set(
      ICON_CATEGORIES.flatMap((c) => curatedByKey.result[c.key] || [])
    );
    const curatedMatches = Array.from(curatedSet).filter((i) => i.includes(q));
    const otherMatches = allIcons
      .filter((i) => !curatedSet.has(i) && i.includes(q))
      .slice(0, 120);
    return curatedMatches.concat(otherMatches);
  }, [query, activeCategory, curatedByKey, allIcons]);

  return (
    <ResponsiveBottomSheet
      visible={visible}
      avoidKeyboard
      animationType="slide"
      maxHeightRatio={0.86}
      onRequestClose={onClose}
      sheetStyle={[styles.sheetContainer, { backgroundColor: palette.cardBg }]}
    >
      {({ maxHeight, viewportWidth }) => {
        const horizontalPad = viewportWidth < 360 ? 12 : 16;
        const gridGap = viewportWidth < 360 ? 8 : 10;
        const numColumns = viewportWidth >= 520 ? 4 : 3;
        const innerWidth = Math.max(200, viewportWidth - horizontalPad * 2);
        const tileWidth = Math.floor(
          (innerWidth - gridGap * (numColumns - 1)) / numColumns
        );
        const activeCatMeta =
          ICON_CATEGORIES.find((c) => c.key === activeCategory) || ICON_CATEGORIES[0];

        return (
          <View
            style={{
              height: maxHeight,
              width: '100%',
              paddingHorizontal: horizontalPad,
              paddingBottom: Math.max(insets?.bottom || 0, 12),
            }}
          >
            {/* Drag Handle */}
            <View style={styles.handleContainer}>
              <View style={[styles.handle, { backgroundColor: palette.handle }]} />
            </View>

            {/* Header with Live Selected Preview Badge */}
            <View style={styles.headerRow}>
              <View style={styles.headerLeft}>
                <View
                  style={[
                    styles.headerPreviewBadge,
                    { backgroundColor: palette.accentSoft },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={selectedIcon || 'shape-outline'}
                    size={20}
                    color={palette.accent}
                  />
                </View>
                <View style={styles.headerTextWrap}>
                  <Text
                    numberOfLines={1}
                    style={[styles.headerTitle, { color: palette.textPrimary }]}
                  >
                    Choose Icon
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.headerSubtitle, { color: palette.textSecondary }]}
                  >
                    {list.length} {list.length === 1 ? 'icon' : 'icons'} • Tap to apply
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={onClose}
                style={[styles.closeBtn, { backgroundColor: palette.inputBg }]}
              >
                <MaterialCommunityIcons
                  name="close"
                  size={20}
                  color={palette.textSecondary}
                />
              </TouchableOpacity>
            </View>

            {/* Search Input */}
            <View
              style={[
                styles.searchBox,
                {
                  backgroundColor: palette.inputBg,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              <MaterialCommunityIcons
                name="magnify"
                size={19}
                color={palette.textMuted}
                style={styles.searchIcon}
              />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search any icon (bank, card, home, car)..."
                placeholderTextColor={palette.textMuted}
                style={[styles.searchInput, { color: palette.textPrimary }]}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {query.length > 0 && (
                <TouchableOpacity
                  onPress={() => setQuery('')}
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

            {/* Curated Category Filter Pills (shown when not searching) */}
            {!query.trim() && (
              <View style={styles.categoryBarWrap}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.categoryScroll}
                >
                  {ICON_CATEGORIES.map((cat) => {
                    const active = activeCategory === cat.key;
                    const pillColor =
                      cat.key === 'featured' ? palette.accentSolid : cat.color;
                    return (
                      <TouchableOpacity
                        key={cat.key}
                        activeOpacity={0.8}
                        onPress={() => setActiveCategory(cat.key)}
                        style={[
                          styles.categoryPill,
                          {
                            backgroundColor: active ? pillColor : palette.chipBg,
                            borderColor: active ? pillColor : palette.cardBorder,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.categoryPillText,
                            { color: active ? '#FFFFFF' : palette.textSecondary },
                          ]}
                        >
                          {cat.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            {/* Locked-Height Responsive Grid (Never shrinks while typing!) */}
            <FlatList
              key={`cols-${numColumns}`}
              data={list}
              keyExtractor={(i) => i}
              numColumns={numColumns}
              columnWrapperStyle={
                numColumns > 1
                  ? { gap: gridGap, marginBottom: gridGap }
                  : undefined
              }
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={{ flex: 1 }}
              contentContainerStyle={styles.gridContent}
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <View
                    style={[
                      styles.emptyIconCircle,
                      { backgroundColor: palette.inputBg },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name="magnify-close"
                      size={28}
                      color={palette.textMuted}
                    />
                  </View>
                  <Text style={[styles.emptyText, { color: palette.textPrimary }]}>
                    No icons matching "{query.trim()}"
                  </Text>
                  <Text style={[styles.emptySubText, { color: palette.textSecondary }]}>
                    Try keywords like bank, cash, wallet, or car
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const isSelected = Boolean(selectedIcon && selectedIcon === item);
                const tileAccent =
                  curatedByKey.iconColorLookup[item] ||
                  (activeCategory === 'featured'
                    ? palette.accentSolid
                    : activeCatMeta.color) ||
                  palette.accentSolid;

                return (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => {
                      onSelect?.(item);
                      onClose?.();
                    }}
                    style={[
                      styles.itemCard,
                      {
                        width: tileWidth,
                        backgroundColor: isSelected ? tileAccent : palette.tileBg,
                        borderColor: isSelected ? tileAccent : palette.cardBorder,
                      },
                      !isDarkMode && !isSelected && styles.cardShadowLight,
                    ]}
                  >
                    <View
                      style={[
                        styles.iconCircle,
                        {
                          backgroundColor: isSelected
                            ? 'rgba(255,255,255,0.24)'
                            : tileAccent,
                        },
                      ]}
                    >
                      <MaterialCommunityIcons
                        name={item}
                        size={20}
                        color="#FFFFFF"
                      />
                    </View>
                    <Text
                      style={[
                        styles.iconLabel,
                        {
                          color: isSelected ? '#FFFFFF' : palette.textPrimary,
                          fontWeight: isSelected ? '700' : '600',
                        },
                      ]}
                      numberOfLines={2}
                    >
                      {formatIconLabel(item)}
                    </Text>

                    {isSelected && (
                      <View style={styles.checkBadge}>
                        <MaterialCommunityIcons name="check" size={10} color="#FFFFFF" />
                      </View>
                    )}
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        );
      }}
    </ResponsiveBottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetContainer: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    width: '100%',
    maxWidth: '100%',
    overflow: 'hidden',
  },
  handleContainer: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 6,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  headerPreviewBadge: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    flexShrink: 0,
  },
  headerTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
  },
  headerSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 1,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 44,
    marginBottom: 10,
    width: '100%',
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: '500',
    paddingVertical: 0,
  },
  categoryBarWrap: {
    marginBottom: 10,
  },
  categoryScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  categoryPill: {
    paddingHorizontal: 12,
    paddingVertical: 6.5,
    borderRadius: 11,
    borderWidth: 1,
  },
  categoryPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  gridContent: {
    paddingTop: 2,
    paddingBottom: 12,
  },
  itemCard: {
    borderRadius: 16,
    borderWidth: 1,
    minHeight: 88,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  cardShadowLight: {
    ...Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.04,
        shadowRadius: 4,
      },
      android: {
        elevation: 1,
      },
      default: {},
    }),
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 7,
  },
  iconLabel: {
    fontSize: 11.5,
    textAlign: 'center',
    textTransform: 'capitalize',
    lineHeight: 15,
    width: '100%',
  },
  checkBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    gap: 8,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyText: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptySubText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
});
