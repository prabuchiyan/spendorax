import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import ColorPicker from 'react-native-wheel-color-picker';
import { useTheme } from '../context/ThemeContext';
import ResponsiveBottomSheet from './ResponsiveBottomSheet';

const EXTENDED_COLORS = [
  '#4B7CF3', '#3B82F6', '#2563EB', '#6366F1', '#8B5CF6',
  '#A78BFA', '#F97316', '#FB923C', '#F59E0B', '#FBBF24',
  '#16A34A', '#22C55E', '#059669', '#84CC16', '#DC2626',
  '#EF4444', '#F43F5E', '#DB2777', '#0EA5A4', '#14B8A6',
  '#06B6D4', '#0891B2', '#334155', '#475569', '#64748B',
];

export default function ColorPickerModal({ visible, onClose, onSelect, currentColor }) {
  const { isDarkMode, theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [mode, setMode] = useState('palette'); // 'palette' | 'custom'
  const [customColorInput, setCustomColorInput] = useState(currentColor || '#4B7CF3');

  useEffect(() => {
    if (visible) {
      setCustomColorInput(currentColor || '#4B7CF3');
    }
  }, [visible, currentColor]);

  const palette = useMemo(() => {
    const primary = theme?.primary || '#4B7CF3';
    if (isDarkMode) {
      return {
        cardBg: theme?.cardBg || '#182234',
        cardBorder: theme?.cardBorder || '#334155',
        surfaceSubtle: '#1E293B',
        inputBg: '#131C2E',
        textPrimary: theme?.textPrimary || '#F3F4F6',
        textSecondary: theme?.textSecondary || '#9CA3AF',
        handle: '#475569',
        primary,
        activeRing: '#F8FAFC',
      };
    }
    return {
      cardBg: theme?.cardBg || '#FFFFFF',
      cardBorder: theme?.cardBorder || '#E2E8F0',
      surfaceSubtle: '#F1F5F9',
      inputBg: '#F1F5F9',
      textPrimary: theme?.textPrimary || '#0B1C30',
      textSecondary: theme?.textSecondary || '#64748B',
      handle: '#CBD5E1',
      primary,
      activeRing: '#0F172A',
    };
  }, [isDarkMode, theme]);

  const handleApplyCustomColor = () => {
    let normalized = String(customColorInput || '').trim();
    if (/^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(normalized)) {
      normalized = `#${normalized}`;
    }
    if (normalized) {
      onSelect?.(normalized);
    }
    onClose?.();
  };

  const rawHexTrimmed = String(customColorInput || '').trim();
  const safeCustomHex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(rawHexTrimmed)
    ? rawHexTrimmed
    : /^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(rawHexTrimmed)
      ? `#${rawHexTrimmed}`
      : currentColor || palette.primary;

  const activeColorHex = String(
    (mode === 'custom' ? safeCustomHex : currentColor) || '#4B7CF3'
  ).toUpperCase();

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
        const innerWidth = Math.max(200, viewportWidth - horizontalPad * 2);
        const modalHeight = Math.min(maxHeight, 480);
        const numColumns = viewportWidth >= 560 ? 7 : viewportWidth < 340 ? 4 : 5;
        const swatchGap = viewportWidth < 360 ? 10 : 12;
        const swatchSize = Math.min(
          52,
          Math.floor((innerWidth - swatchGap * (numColumns - 1)) / numColumns)
        );
        const gridWidth = swatchSize * numColumns + swatchGap * (numColumns - 1);
        const bodyHeight = Math.max(190, modalHeight - 156);
        const wheelHeight = Math.max(150, bodyHeight - 122);

        return (
          <View
            style={{
              height: modalHeight,
              width: '100%',
              paddingHorizontal: horizontalPad,
              paddingBottom: Math.max(insets?.bottom || 0, 14),
            }}
          >
            {/* Drag Handle */}
            <View style={styles.handleContainer}>
              <View style={[styles.handle, { backgroundColor: palette.handle }]} />
            </View>

            {/* Header with Live Color Preview Swatch */}
            <View style={styles.headerRow}>
              <View style={styles.headerLeft}>
                <View
                  style={[
                    styles.headerColorBadge,
                    { backgroundColor: activeColorHex },
                  ]}
                >
                  <MaterialCommunityIcons name="palette" size={19} color="#FFFFFF" />
                </View>
                <View style={styles.headerTextWrap}>
                  <Text
                    numberOfLines={1}
                    style={[styles.headerTitle, { color: palette.textPrimary }]}
                  >
                    Select Color
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.headerSubtitle, { color: palette.textSecondary }]}
                  >
                    Active: {activeColorHex}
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

            {/* Full-Width Segmented Mode Switch */}
            <View
              style={[
                styles.segmentedTrack,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setMode('palette')}
                style={[
                  styles.segmentBtn,
                  mode === 'palette' && { backgroundColor: palette.primary },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: mode === 'palette' ? '#FFFFFF' : palette.textSecondary },
                  ]}
                >
                  Palette
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setMode('custom')}
                style={[
                  styles.segmentBtn,
                  mode === 'custom' && { backgroundColor: palette.primary },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: mode === 'custom' ? '#FFFFFF' : palette.textSecondary },
                  ]}
                >
                  Custom
                </Text>
              </TouchableOpacity>
            </View>

            {/* Locked-Height Mode Body (Fixed sheet height across both tabs!) */}
            {mode === 'palette' ? (
              <ScrollView
                showsVerticalScrollIndicator={false}
                style={{ flex: 1 }}
                contentContainerStyle={styles.paletteScrollContent}
              >
                <View
                  style={[
                    styles.paletteGrid,
                    {
                      width: gridWidth,
                      gap: swatchGap,
                    },
                  ]}
                >
                  {EXTENDED_COLORS.map((c) => {
                    const isSelected =
                      String(currentColor || '').toUpperCase() === c.toUpperCase();
                    return (
                      <TouchableOpacity
                        key={c}
                        activeOpacity={0.8}
                        onPress={() => {
                          onSelect?.(c);
                          onClose?.();
                        }}
                        style={{
                          width: swatchSize,
                          height: swatchSize,
                          borderRadius: swatchSize / 2,
                          backgroundColor: c,
                          borderWidth: isSelected ? 3 : 0,
                          borderColor: palette.activeRing,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {isSelected && (
                          <MaterialCommunityIcons
                            name="check"
                            size={Math.round(swatchSize * 0.44)}
                            color="#FFFFFF"
                          />
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
            ) : (
              <View style={styles.customContainer}>
                <View style={[styles.wheelWrap, { height: wheelHeight }]}>
                  <ColorPicker
                    color={customColorInput}
                    onColorChangeComplete={(picked) => setCustomColorInput(picked)}
                    thumbSize={26}
                    sliderSize={26}
                    noSnap={true}
                    row={false}
                    swatches={false}
                  />
                </View>

                <View>
                  <View style={styles.hexRow}>
                    <View
                      style={[
                        styles.hexPreview,
                        {
                          backgroundColor: safeCustomHex,
                          borderColor: palette.cardBorder,
                        },
                      ]}
                    />
                    <Text style={[styles.hexLabel, { color: palette.textSecondary }]}>
                      HEX
                    </Text>
                    <TextInput
                      value={customColorInput}
                      onChangeText={setCustomColorInput}
                      style={[
                        styles.hexInput,
                        {
                          color: palette.textPrimary,
                          backgroundColor: palette.inputBg,
                          borderColor: palette.cardBorder,
                        },
                      ]}
                      autoCapitalize="characters"
                      autoCorrect={false}
                    />
                  </View>

                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={handleApplyCustomColor}
                    style={[
                      styles.applyBtn,
                      { backgroundColor: safeCustomHex },
                    ]}
                  >
                    <Text style={styles.applyBtnText}>Apply Color</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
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
  headerColorBadge: {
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
  segmentedTrack: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    padding: 4,
    gap: 4,
    marginBottom: 14,
    width: '100%',
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  paletteScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingVertical: 6,
  },
  paletteGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignSelf: 'center',
  },
  customContainer: {
    flex: 1,
    justifyContent: 'space-between',
    width: '100%',
  },
  wheelWrap: {
    width: '100%',
  },
  hexRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
    gap: 10,
    width: '100%',
  },
  hexPreview: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    flexShrink: 0,
  },
  hexLabel: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.5,
    flexShrink: 0,
  },
  hexInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 15,
    fontWeight: '700',
  },
  applyBtn: {
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  applyBtnText: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '800',
  },
});
