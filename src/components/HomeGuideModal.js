import React, { useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import ResponsiveBottomSheet from './ResponsiveBottomSheet';
import { getHomeGuideContent } from '../utils/appGuideData';
import { getReadableColor, getSoftTint } from '../utils/budgetDashboardUtils';

/**
 * Plain-language app guide bottom-sheet for the Home Screen.
 * Clean neutral surfaces with soft-tinted icon accents matching LoanGuideModal.
 */
export default function HomeGuideModal({
  visible,
  onClose,
  onQuickAdd = null,
}) {
  const { theme, isDarkMode } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();

  const guide = useMemo(() => getHomeGuideContent(), []);

  const isCompact = windowWidth < 360;
  const primaryAccent = theme?.primary || '#4B7CF3';
  const primaryReadable = getReadableColor(primaryAccent, isDarkMode);

  const surfaceBg = theme?.cardBg || (isDarkMode ? '#1E293B' : '#FFFFFF');
  const subtleBg = isDarkMode ? '#0F172A' : '#F8FAFC';
  const borderColor = theme?.border || (isDarkMode ? '#334155' : '#E2E8F0');
  const textPrimary = theme?.textPrimary || (isDarkMode ? '#F8FAFC' : '#0F172A');
  const textSecondary = theme?.textSecondary || (isDarkMode ? '#94A3B8' : '#475569');
  const bottomSafePad = Math.max(insets.bottom || 0, 14);

  return (
    <ResponsiveBottomSheet
      visible={visible}
      onRequestClose={onClose}
      maxHeightRatio={0.88}
      sheetStyle={{
        backgroundColor: surfaceBg,
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        borderTopWidth: 1,
        borderColor,
      }}
    >
      {({ maxHeight }) => (
        <View style={[styles.sheetContainer, { maxHeight }]}>
          <View
            style={[
              styles.dragHandle,
              { backgroundColor: isDarkMode ? '#475569' : '#CBD5E1' },
            ]}
          />

          {/* SOFT-TINTED HEADER BANNER */}
          <View
            style={[
              styles.guideHeroHeader,
              {
                backgroundColor: getSoftTint(primaryAccent, isDarkMode, isDarkMode ? 0.14 : 0.07),
                borderColor: getSoftTint(primaryAccent, isDarkMode, 0.24),
                marginHorizontal: isCompact ? 12 : 16,
              },
            ]}
          >
            <View style={styles.headerLeft}>
              <View style={styles.headerIconCircle}>
                <MaterialCommunityIcons name="lightbulb-on" size={19} color="#FFFFFF" />
              </View>
              <View style={styles.headerTextWrap}>
                <View style={styles.heroBadgeRow}>
                  <View
                    style={[
                      styles.heroBadgePill,
                      { backgroundColor: getSoftTint(primaryAccent, isDarkMode, 0.16) },
                    ]}
                  >
                    <Text style={[styles.heroBadgeText, { color: primaryReadable }]}>
                      APP GUIDE
                    </Text>
                  </View>
                  <Text style={[styles.headerTitle, { color: textPrimary }]} numberOfLines={1}>
                    How to Use SpendoraX
                  </Text>
                </View>
                <Text style={[styles.headerSubtitle, { color: textSecondary }]} numberOfLines={1}>
                  Easy steps to track daily money, bills & goals
                </Text>
              </View>
            </View>

            <TouchableOpacity
              onPress={onClose}
              style={[
                styles.closeCircle,
                { backgroundColor: isDarkMode ? '#334155' : '#E2E8F0' },
              ]}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <MaterialCommunityIcons name="close" size={17} color={textSecondary} />
            </TouchableOpacity>
          </View>

          {/* BODY */}
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.bodyScroll,
              { paddingHorizontal: isCompact ? 12 : 16 },
            ]}
          >
            {/* 2 QUICK OVERVIEW CARDS */}
            <View style={styles.modeCardsGrid}>
              {guide.quickCards.map((card) => {
                const readable = getReadableColor(card.accent, isDarkMode);
                return (
                  <View
                    key={card.id}
                    style={[
                      styles.simpleRuleCard,
                      {
                        backgroundColor: subtleBg,
                        borderColor,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.ruleIconBox,
                        { backgroundColor: getSoftTint(card.accent, isDarkMode, 0.18) },
                      ]}
                    >
                      <MaterialCommunityIcons name={card.icon} size={18} color={readable} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={styles.modeTitleRow}>
                        <Text style={[styles.ruleTitle, { color: textPrimary }]}>
                          {card.title}
                        </Text>
                        <View
                          style={[
                            styles.modeBadge,
                            { backgroundColor: getSoftTint(card.accent, isDarkMode, 0.18) },
                          ]}
                        >
                          <Text style={[styles.modeBadgeText, { color: readable }]}>
                            {card.badge}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.ruleDesc, { color: textSecondary }]}>
                        {card.description}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>

            {/* NUMBERED SECTIONS */}
            {guide.sections.map((section, sectionIndex) => {
              const secReadable = getReadableColor(section.accent, isDarkMode);
              return (
                <View key={section.id} style={styles.sectionBlock}>
                  <View style={styles.sectionHeaderRow}>
                    <View
                      style={[
                        styles.stepNumberBadge,
                        { backgroundColor: section.accent },
                      ]}
                    >
                      <Text style={styles.stepNumberText}>{sectionIndex + 1}</Text>
                    </View>
                    <Text style={[styles.sectionTitle, { color: textPrimary }]}>
                      {section.title}
                    </Text>
                    <MaterialCommunityIcons
                      name={section.icon}
                      size={16}
                      color={secReadable}
                    />
                  </View>

                  <View
                    style={[
                      styles.tipsContainer,
                      { backgroundColor: subtleBg, borderColor },
                    ]}
                  >
                    {section.items.map((item, idx) => {
                      const itemReadable = getReadableColor(item.accent, isDarkMode);
                      const isLast = idx === section.items.length - 1;
                      return (
                        <View
                          key={`${section.id}-${idx}`}
                          style={[
                            styles.tipRow,
                            !isLast && { borderBottomWidth: 1, borderBottomColor: borderColor },
                          ]}
                        >
                          <View
                            style={[
                              styles.tipCircle,
                              { backgroundColor: getSoftTint(item.accent, isDarkMode, 0.16) },
                            ]}
                          >
                            <MaterialCommunityIcons
                              name={item.icon}
                              size={16}
                              color={itemReadable}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <View style={styles.tipTitleRow}>
                              <Text style={[styles.tipTitle, { color: textPrimary }]}>
                                {item.title}
                              </Text>
                              {item.tag ? (
                                <View
                                  style={[
                                    styles.itemTagPill,
                                    {
                                      backgroundColor: getSoftTint(item.accent, isDarkMode, 0.16),
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[styles.itemTagText, { color: itemReadable }]}
                                  >
                                    {item.tag}
                                  </Text>
                                </View>
                              ) : null}
                            </View>
                            <Text style={[styles.tipText, { color: textSecondary }]}>
                              {item.description}
                            </Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              );
            })}

            {/* SHORT TIP */}
            <View
              style={[
                styles.summaryHelpBox,
                {
                  backgroundColor: isDarkMode ? '#2D2006' : '#FFFBEB',
                  borderColor: isDarkMode ? '#78350F' : '#FDE68A',
                },
              ]}
            >
              <MaterialCommunityIcons
                name="shield-check-outline"
                size={17}
                color={isDarkMode ? '#FBBF24' : '#B45309'}
              />
              <Text
                style={[
                  styles.summaryHelpText,
                  { color: isDarkMode ? '#FEF3C7' : '#78350F' },
                ]}
              >
                Tip: Start by adding your Cash/Bank account once, then tap + daily to track spending.
              </Text>
            </View>
          </ScrollView>

          {/* FOOTER */}
          <View
            style={[
              styles.footerRow,
              {
                borderTopColor: borderColor,
                paddingBottom: bottomSafePad,
              },
            ]}
          >
            {typeof onQuickAdd === 'function' ? (
              <View style={styles.footerSplitRow}>
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() => {
                    onClose?.();
                    onQuickAdd();
                  }}
                  style={[
                    styles.quickAddBtn,
                    {
                      backgroundColor: getSoftTint(primaryAccent, isDarkMode, 0.14),
                      borderColor: getSoftTint(primaryAccent, isDarkMode, 0.32),
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name="plus-circle-outline"
                    size={17}
                    color={primaryReadable}
                  />
                  <Text style={[styles.quickAddBtnText, { color: primaryReadable }]}>
                    Add Entry
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={onClose}
                  style={[styles.gotItBtn, { flex: 1, backgroundColor: primaryAccent }]}
                >
                  <Text style={styles.gotItBtnText}>Got It</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={onClose}
                style={[styles.gotItBtn, { backgroundColor: primaryAccent }]}
              >
                <Text style={styles.gotItBtnText}>Got It</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}
    </ResponsiveBottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetContainer: {
    width: '100%',
    flexShrink: 1,
  },
  dragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 8,
  },
  guideHeroHeader: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 4,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    gap: 10,
  },
  headerIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  heroBadgePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  heroBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  headerTitle: {
    fontSize: 15.5,
    fontWeight: '900',
    flexShrink: 1,
  },
  headerSubtitle: {
    fontSize: 11.5,
    fontWeight: '500',
    marginTop: 2,
  },
  closeCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  bodyScroll: {
    paddingTop: 10,
    paddingBottom: 16,
    gap: 12,
  },
  modeCardsGrid: {
    gap: 8,
  },
  simpleRuleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    padding: 11,
    gap: 10,
  },
  ruleIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  modeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 2,
  },
  ruleTitle: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  modeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  modeBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  ruleDesc: {
    fontSize: 12.2,
    lineHeight: 17,
    fontWeight: '500',
  },
  sectionBlock: {
    gap: 7,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 2,
    gap: 8,
  },
  stepNumberBadge: {
    width: 21,
    height: 21,
    borderRadius: 10.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  stepNumberText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
  },
  sectionTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '800',
  },
  tipsContainer: {
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  tipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 9.5,
    gap: 10,
  },
  tipCircle: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  tipTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 2,
  },
  tipTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  itemTagPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 5,
  },
  itemTagText: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  tipText: {
    fontSize: 12,
    lineHeight: 16.5,
  },
  summaryHelpBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 10,
    gap: 8,
  },
  summaryHelpText: {
    flex: 1,
    fontSize: 12.2,
    fontWeight: '700',
  },
  footerRow: {
    paddingHorizontal: 18,
    paddingTop: 11,
    borderTopWidth: 1,
  },
  footerSplitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  quickAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 6,
  },
  quickAddBtnText: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  gotItBtn: {
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gotItBtnText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '800',
  },
});
