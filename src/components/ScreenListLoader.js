import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../context/ThemeContext';

/**
 * Non-blocking, theme-adaptive inline loader with pulsing skeleton cards.
 * Keeps headers, navigation, and controls interactive while initial data loads.
 */
export default function ScreenListLoader({
  message = 'Loading...',
  count = 3,
  compact = false,
  showBanner = true,
  style,
}) {
  const { isDarkMode, theme } = useTheme();
  const pulse = useRef(new Animated.Value(0.6)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
          isInteraction: false,
        }),
        Animated.timing(pulse, {
          toValue: 0.55,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
          isInteraction: false,
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [pulse]);

  const cardBg = theme?.cardBg || (isDarkMode ? '#182234' : '#FFFFFF');
  const cardBorder = theme?.cardBorder || (isDarkMode ? '#334155' : '#E2E8F0');
  const surfaceSubtle = isDarkMode ? '#1E293B' : '#F1F5F9';
  const primary = theme?.primary || '#4B7CF3';
  const textSecondary = theme?.textSecondary || (isDarkMode ? '#9CA3AF' : '#64748B');

  const safeCount = Math.max(0, Number(count || 0));

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact, style]}>
      {showBanner && (
        <View
          style={[
            styles.bannerCard,
            compact && styles.bannerCardCompact,
            { backgroundColor: cardBg, borderColor: cardBorder },
          ]}
        >
          <ActivityIndicator size="small" color={primary} />
          <Text numberOfLines={2} style={[styles.bannerText, { color: textSecondary }]}>
            {message}
          </Text>
        </View>
      )}

      {Array.from({ length: safeCount }).map((_, idx) => (
        <Animated.View
          key={`screen-loader-card-${idx}`}
          style={[
            styles.skeletonCard,
            compact && styles.skeletonCardCompact,
            {
              backgroundColor: cardBg,
              borderColor: cardBorder,
              opacity: pulse,
            },
          ]}
        >
          <View
            style={[
              styles.skeletonAvatar,
              compact && styles.skeletonAvatarCompact,
              { backgroundColor: surfaceSubtle },
            ]}
          />
          <View style={styles.skeletonContent}>
            <View style={[styles.skeletonLinePrimary, { backgroundColor: surfaceSubtle }]} />
            <View style={[styles.skeletonLineSecondary, { backgroundColor: surfaceSubtle }]} />
          </View>
          <View style={[styles.skeletonAmount, { backgroundColor: surfaceSubtle }]} />
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 10,
    marginTop: 6,
  },
  wrapCompact: {
    gap: 8,
    marginTop: 2,
  },
  bannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  bannerCardCompact: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
  },
  bannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  skeletonCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 15,
  },
  skeletonCardCompact: {
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  skeletonAvatar: {
    width: 44,
    height: 44,
    borderRadius: 13,
  },
  skeletonAvatarCompact: {
    width: 36,
    height: 36,
    borderRadius: 11,
  },
  skeletonContent: {
    flex: 1,
    gap: 8,
  },
  skeletonLinePrimary: {
    height: 14,
    width: '68%',
    borderRadius: 7,
  },
  skeletonLineSecondary: {
    height: 11,
    width: '44%',
    borderRadius: 6,
  },
  skeletonAmount: {
    height: 16,
    width: 62,
    borderRadius: 8,
  },
});
