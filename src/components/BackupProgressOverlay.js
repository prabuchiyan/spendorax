import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  Modal,
  StyleSheet,
  Animated,
  TouchableOpacity,
  Platform,
} from 'react-native';
import { Portal } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { Colors } from './Theme';
import { formatDurationMs, resolveRestoreStepIndex } from '../utils/backupSliceUtils';

const RESTORE_STEPS = ['Preparing', 'Masters & Links', 'Period Data', 'Finalizing'];
const EXPORT_STEPS = ['Setup & Masters', 'Transactions', 'Cards & Notes', 'Writing File'];

export default function BackupProgressOverlay({
  visible,
  operation = 'restore', // 'restore' | 'export'
  status = 'running', // 'running' | 'completed' | 'error'
  selectionLabel = '',
  percentage = 0,
  message = '',
  details = null,
  result = null,
  errorMessage = '',
  hasMorePeriods = false,
  onRestoreAnother,
  onDone,
}) {
  const { isDarkMode, theme } = useTheme();
  const animProgress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) {
      animProgress.setValue(0);
      return;
    }
    const target = status === 'completed' ? 100 : Math.max(0, Math.min(100, Number(percentage) || 0));
    Animated.timing(animProgress, {
      toValue: target,
      duration: 180,
      useNativeDriver: false,
    }).start();
  }, [visible, percentage, status, animProgress]);

  if (!visible) return null;

  const isExport = operation === 'export';
  const steps = isExport ? EXPORT_STEPS : RESTORE_STEPS;
  const activeStepIdx = status === 'completed'
    ? steps.length
    : isExport
      ? Math.max(0, (details?.stepIndex || 1) - 1)
      : resolveRestoreStepIndex(details?.phase);

  const processed = details?.processedItems ?? 0;
  const total = details?.totalItems ?? 0;
  const restoredCount = result?.counts?.restored ?? details?.counts?.restored ?? 0;
  const skippedCount = result?.counts?.skipped ?? details?.counts?.skipped ?? 0;
  const elapsedMs = result?.elapsedMs ?? details?.elapsedMs ?? 0;
  const etaMs = details?.estimatedRemainingMs;

  const barWidth = animProgress.interpolate({
    inputRange: [0, 100],
    outputRange: ['0%', '100%'],
  });

  const titleText =
    status === 'completed'
      ? (isExport ? 'Backup Ready!' : 'Restore Complete!')
      : status === 'error'
        ? (isExport ? 'Backup Failed' : 'Restore Failed')
        : (isExport ? 'Creating Backup...' : 'Restoring Backup...');

  const accentColor =
    status === 'completed'
      ? (theme.success || '#10B981')
      : status === 'error'
        ? (theme.danger || '#EF4444')
        : Colors.primary;

  const cardContent = (
    <View style={[styles.backdrop, { backgroundColor: theme.modalOverlay || 'rgba(15, 23, 42, 0.7)' }]}>
      <View
        style={[
          styles.card,
          {
            backgroundColor: theme.modalBg || theme.cardBg,
            borderColor: theme.border,
          },
        ]}
      >
        {/* Header */}
        <View style={styles.headerRow}>
          <View style={[styles.iconBadge, { backgroundColor: accentColor + '20' }]}>
            <MaterialCommunityIcons
              name={
                status === 'completed'
                  ? 'check-decagram'
                  : status === 'error'
                    ? 'alert-circle'
                    : isExport
                      ? 'cloud-upload-outline'
                      : 'backup-restore'
              }
              size={28}
              color={accentColor}
            />
          </View>
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={[styles.title, { color: theme.textPrimary }]}>{titleText}</Text>
            {!!selectionLabel && (
              <Text style={[styles.scopeLabel, { color: theme.textSecondary }]} numberOfLines={1}>
                Scope: {selectionLabel}
              </Text>
            )}
          </View>
          <View style={[styles.pctPill, { backgroundColor: accentColor + '18' }]}>
            <Text style={[styles.pctText, { color: accentColor }]}>
              {status === 'completed' ? 100 : Math.round(percentage)}%
            </Text>
          </View>
        </View>

        {/* Animated Progress Bar */}
        <View style={[styles.progressTrack, { backgroundColor: theme.cardBgSecondary }]}>
          <Animated.View
            style={[
              styles.progressFill,
              {
                width: barWidth,
                backgroundColor: accentColor,
              },
            ]}
          />
        </View>

        {/* Current Stage Message */}
        <Text style={[styles.statusMessage, { color: status === 'error' ? accentColor : theme.textSecondary }]}>
          {status === 'error'
            ? (errorMessage || 'An unexpected error occurred. Existing data was protected.')
            : status === 'completed'
              ? (isExport
                  ? 'Your backup file was generated successfully.'
                  : `Finished in ${formatDurationMs(elapsedMs)}.`)
              : (message || 'Processing...')}
        </Text>

        {/* Stepper */}
        {status !== 'error' && (
          <View style={[styles.stepperBox, { backgroundColor: isDarkMode ? '#121926' : '#F8FAFC', borderColor: theme.border }]}>
            {steps.map((label, idx) => {
              const isDone = idx < activeStepIdx || status === 'completed';
              const isCurrent = idx === activeStepIdx && status === 'running';
              return (
                <View key={label} style={styles.stepRow}>
                  <MaterialCommunityIcons
                    name={isDone ? 'check-circle' : isCurrent ? 'progress-clock' : 'circle-outline'}
                    size={16}
                    color={isDone ? (theme.success || '#10B981') : isCurrent ? Colors.primary : theme.textMuted}
                  />
                  <Text
                    style={[
                      styles.stepText,
                      {
                        color: isDone || isCurrent ? theme.textPrimary : theme.textMuted,
                        fontWeight: isCurrent ? '700' : '500',
                      },
                    ]}
                  >
                    {label}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        {/* Telemetry Grid */}
        {!isExport && status !== 'error' && (
          <View style={styles.telemetryRow}>
            <View style={[styles.metricTile, { backgroundColor: theme.cardBgSecondary }]}>
              <Text style={[styles.metricLabel, { color: theme.textSecondary }]}>Processed</Text>
              <Text style={[styles.metricValue, { color: theme.textPrimary }]}>
                {total > 0 ? `${processed.toLocaleString()}/${total.toLocaleString()}` : processed.toLocaleString()}
              </Text>
            </View>
            <View style={[styles.metricTile, { backgroundColor: theme.cardBgSecondary }]}>
              <Text style={[styles.metricLabel, { color: theme.textSecondary }]}>Added / Skipped</Text>
              <Text style={[styles.metricValue, { color: theme.textPrimary }]}>
                +{restoredCount.toLocaleString()} / {skippedCount.toLocaleString()}
              </Text>
            </View>
            <View style={[styles.metricTile, { backgroundColor: theme.cardBgSecondary }]}>
              <Text style={[styles.metricLabel, { color: theme.textSecondary }]}>
                {status === 'completed' ? 'Duration' : 'ETA'}
              </Text>
              <Text style={[styles.metricValue, { color: theme.textPrimary }]}>
                {status === 'completed'
                  ? formatDurationMs(elapsedMs)
                  : etaMs != null
                    ? formatDurationMs(etaMs)
                    : formatDurationMs(elapsedMs)}
              </Text>
            </View>
          </View>
        )}

        {/* Action Buttons when Completed or Failed */}
        {(status === 'completed' || status === 'error') && (
          <View style={styles.actionsRow}>
            {status === 'completed' && !isExport && hasMorePeriods && onRestoreAnother && (
              <TouchableOpacity
                onPress={onRestoreAnother}
                style={[styles.primaryBtn, { backgroundColor: Colors.primary }]}
                activeOpacity={0.85}
              >
                <MaterialCommunityIcons name="calendar-arrow-right" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={styles.primaryBtnText}>Restore Next Period</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={onDone}
              style={[
                hasMorePeriods && status === 'completed' && !isExport ? styles.secondaryBtn : styles.primaryBtn,
                {
                  backgroundColor:
                    hasMorePeriods && status === 'completed' && !isExport
                      ? theme.cardBgSecondary
                      : accentColor,
                  borderColor: theme.border,
                  borderWidth: hasMorePeriods && status === 'completed' && !isExport ? 1 : 0,
                },
              ]}
              activeOpacity={0.85}
            >
              <Text
                style={[
                  styles.primaryBtnText,
                  {
                    color:
                      hasMorePeriods && status === 'completed' && !isExport
                        ? theme.textPrimary
                        : '#FFFFFF',
                  },
                ]}
              >
                {status === 'error' ? 'Close' : 'Done'}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );

  if (Platform.OS === 'web') {
    return <Portal>{cardContent}</Portal>;
  }

  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="fade">
      {cardContent}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    zIndex: 10000,
    elevation: 30,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBadge: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
  },
  scopeLabel: {
    fontSize: 12,
    marginTop: 2,
  },
  pctPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  pctText: {
    fontSize: 14,
    fontWeight: '800',
  },
  progressTrack: {
    height: 10,
    borderRadius: 6,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 6,
  },
  statusMessage: {
    fontSize: 13,
    lineHeight: 18,
  },
  stepperBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  stepRow: {
    width: '47%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stepText: {
    fontSize: 12,
  },
  telemetryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  metricTile: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  metricLabel: {
    fontSize: 10,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  metricValue: {
    fontSize: 13,
    fontWeight: '700',
    marginTop: 3,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
  },
  secondaryBtn: {
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
