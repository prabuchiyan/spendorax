import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, ScrollView, StyleSheet, Alert, Platform, ActivityIndicator } from 'react-native';
import * as FileSystem from 'expo-file-system';
import {
  Text,
  Button,
  Card,
  Title,
  Paragraph,
  Divider,
  Switch,
  TouchableRipple,
} from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  exportBackup,
  pickBackupFile,
  restoreBackup,
  getLocalBackupSummary,
} from '../services/backup';
import { useTheme } from '../context/ThemeContext';
import { Colors, Spacing } from '../components/Theme';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getAutomaticBackupConfig,
  setAutomaticBackupConfig,
  getAutomaticBackupStatus,
} from '../services/automaticBackupService';
import MuiDateTimePicker from '../components/MuiDateTimePicker';
import BackupSelectorModal from '../components/BackupSelectorModal';
import BackupProgressOverlay from '../components/BackupProgressOverlay';
import { analyzeBackupContents, findNextPendingPeriod } from '../utils/backupSliceUtils';

const LAST_BACKUP_KEY = 'mm_last_backup_time';

const INITIAL_PROGRESS_STATE = {
  visible: false,
  operation: 'restore',
  status: 'running',
  selectionLabel: '',
  percentage: 0,
  message: '',
  details: null,
  result: null,
  errorMessage: '',
  hasMorePeriods: false,
};

export default function BackupScreen() {
  const { isDarkMode, theme } = useTheme();
  const [lastBackupTime, setLastBackupTime] = useState(null);
  const [dbSummary, setDbSummary] = useState({ totalTransactions: 0, months: {} });
  const [loadingSummary, setLoadingSummary] = useState(true);
  const mountedRef = useRef(true);
  const [backupData, setBackupData] = useState(null);
  const [showSelector, setShowSelector] = useState(false);
  const [progressState, setProgressState] = useState(INITIAL_PROGRESS_STATE);

  const [autoConfig, setAutoConfig] = useState({ enabled: false, backupTime: '23:00' });
  const [autoStatus, setAutoStatus] = useState(null);
  const [showTimePicker, setShowTimePicker] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshLocalSummary = useCallback(async () => {
    try {
      const summary = await getLocalBackupSummary();
      if (mountedRef.current) {
        setDbSummary(summary);
      }
      return summary;
    } catch (e) {
      console.warn('BackupScreen summary error:', e);
      return { totalTransactions: 0, months: {} };
    } finally {
      if (mountedRef.current) {
        setLoadingSummary(false);
      }
    }
  }, []);

  useEffect(() => {
    loadLastBackupTime();
    loadAutoBackupSettings();
    refreshLocalSummary();
  }, [refreshLocalSummary]);

  async function loadAutoBackupSettings() {
    const config = await getAutomaticBackupConfig();
    const status = await getAutomaticBackupStatus();
    setAutoConfig(config);
    setAutoStatus(status);
  }

  async function promptSelectFolder() {
    try {
      Alert.alert(
        'Select Backup Folder',
        "Please create or select a folder (e.g., 'SpendoraX') inside your Documents folder to store automatic backups.\n\nNote: Android prevents saving directly to the root 'Downloads' folder.",
        [
          {
            text: 'Cancel',
            style: 'cancel',
            onPress: () => {
              if (!autoConfig.directoryUri) {
                setAutoConfig((prev) => ({ ...prev, enabled: false }));
              }
            },
          },
          {
            text: 'Choose Folder',
            onPress: async () => {
              try {
                const permissions = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
                if (!permissions.granted) {
                  Alert.alert('Permission Required', 'You must select a folder to save automatic backups.');
                  if (!autoConfig.directoryUri) {
                    setAutoConfig((prev) => ({ ...prev, enabled: false }));
                  }
                  return;
                }
                const newConfig = { ...autoConfig, enabled: true, directoryUri: permissions.directoryUri };
                setAutoConfig(newConfig);
                await setAutomaticBackupConfig(newConfig);
                await loadAutoBackupSettings();
              } catch (err) {
                Alert.alert('Error', 'Could not request folder permissions.');
                if (!autoConfig.directoryUri) {
                  setAutoConfig((prev) => ({ ...prev, enabled: false }));
                }
              }
            },
          },
        ]
      );
    } catch (e) {
      Alert.alert('Error', 'Could not request folder permissions.');
      console.error(e);
    }
  }

  function getFolderDisplayName(uri) {
    if (!uri) return 'Not selected';
    try {
      const decoded = decodeURIComponent(uri);
      const colonIndex = decoded.lastIndexOf(':');
      if (colonIndex !== -1) {
        const pathPart = decoded.substring(colonIndex + 1);
        const segments = pathPart.split('/').filter(Boolean);
        return segments.length > 0 ? segments.slice(-2).join('/') : pathPart;
      }
      const slashSegments = decoded.split('/').filter(Boolean);
      return slashSegments.length > 0 ? slashSegments[slashSegments.length - 1] : 'Selected folder';
    } catch (e) {
      return 'Selected folder';
    }
  }

  async function toggleAutoBackup(newValue) {
    if (newValue && Platform.OS === 'android') {
      let isUriValid = false;
      if (autoConfig.directoryUri) {
        try {
          await FileSystem.StorageAccessFramework.readDirectoryAsync(autoConfig.directoryUri);
          isUriValid = true;
        } catch (e) {
          isUriValid = false;
        }
      }

      if (isUriValid) {
        const newConfig = { ...autoConfig, enabled: true };
        setAutoConfig(newConfig);
        await setAutomaticBackupConfig(newConfig);
        await loadAutoBackupSettings();
        return;
      }

      await promptSelectFolder();
    } else {
      const newConfig = { ...autoConfig, enabled: newValue };
      setAutoConfig(newConfig);
      await setAutomaticBackupConfig(newConfig);
      await loadAutoBackupSettings();
    }
  }

  async function handleTimeChange(date) {
    setShowTimePicker(false);
    if (!date) return;
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    const newTime = `${hours}:${minutes}`;
    const newConfig = { ...autoConfig, backupTime: newTime };
    setAutoConfig(newConfig);
    await setAutomaticBackupConfig(newConfig);
  }

  function formatTime(timeStr) {
    if (!timeStr) return '';
    const [h, m] = timeStr.split(':');
    const date = new Date();
    date.setHours(parseInt(h, 10));
    date.setMinutes(parseInt(m, 10));
    return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  }

  async function loadLastBackupTime() {
    try {
      const time = await AsyncStorage.getItem(LAST_BACKUP_KEY);
      if (time) setLastBackupTime(time);
    } catch (e) {}
  }

  async function handleExport() {
    setProgressState({
      visible: true,
      operation: 'export',
      status: 'running',
      selectionLabel: `Full Backup (${dbSummary.totalTransactions.toLocaleString()} tx)`,
      percentage: 2,
      message: 'Starting backup...',
      details: { stepIndex: 1, totalSteps: 4 },
      result: null,
      errorMessage: '',
      hasMorePeriods: false,
    });

    try {
      const result = await exportBackup((percentage, message, details) => {
        setProgressState((prev) => ({
          ...prev,
          percentage,
          message,
          details,
        }));
      });
      if (result.success) {
        setLastBackupTime(result.timestamp);
        await AsyncStorage.setItem(LAST_BACKUP_KEY, result.timestamp);
        setProgressState((prev) => ({
          ...prev,
          status: 'completed',
          percentage: 100,
          message: 'Backup exported successfully!',
          result,
        }));
      }
    } catch (error) {
      setProgressState((prev) => ({
        ...prev,
        status: 'error',
        errorMessage: error?.message || 'Failed to export backup',
      }));
    }
  }

  async function handlePickFile() {
    try {
      const [data, summary] = await Promise.all([pickBackupFile(), refreshLocalSummary()]);
      if (data) {
        setDbSummary(summary);
        setBackupData(data);
        setShowSelector(true);
      }
    } catch (error) {
      Alert.alert('Error', 'Failed to read backup file: ' + error.message);
    }
  }

  function handleRequestRestore(request) {
    if (!request) return;
    executeRestore(request);
  }

  async function executeRestore(request) {
    if (!backupData || !request) return;
    setShowSelector(false);

    if (Platform.OS === 'ios') {
      await new Promise((resolve) => setTimeout(resolve, 120));
    }

    setProgressState({
      visible: true,
      operation: 'restore',
      status: 'running',
      selectionLabel: request.selectionLabel || 'Backup Restore',
      percentage: 0,
      message: 'Preparing restore...',
      details: {
        phase: 'preparing',
        stepIndex: 1,
        totalSteps: 4,
        processedItems: 0,
        totalItems: request.summary?.totalCount || 0,
        counts: { restored: 0, skipped: 0 },
      },
      result: null,
      errorMessage: '',
      hasMorePeriods: false,
    });

    await new Promise((resolve) => setTimeout(resolve, 40));

    try {
      const result = await restoreBackup(
        backupData,
        { mode: request.mode, selection: request.selection },
        (percentage, message, details) => {
          setProgressState((prev) => ({
            ...prev,
            percentage,
            message,
            details,
          }));
        }
      );

      const updatedSummary = await refreshLocalSummary();
      await loadAutoBackupSettings();
      const updatedAnalysis = analyzeBackupContents(backupData, updatedSummary);
      const hasMore = Boolean(findNextPendingPeriod(updatedAnalysis, 'month'));

      setProgressState((prev) => ({
        ...prev,
        status: 'completed',
        percentage: 100,
        message: 'Restore completed successfully!',
        result,
        hasMorePeriods: hasMore,
      }));
    } catch (error) {
      setProgressState((prev) => ({
        ...prev,
        status: 'error',
        errorMessage: error?.message || 'Restore failed',
      }));
    }
  }

  function handleProgressDone() {
    const wasRestore = progressState.operation === 'restore';
    setProgressState(INITIAL_PROGRESS_STATE);
    if (wasRestore) {
      setBackupData(null);
    }
  }

  function handleRestoreAnotherPeriod() {
    setProgressState(INITIAL_PROGRESS_STATE);
    setShowSelector(true);
  }

  const cardDynamicStyle = {
    backgroundColor: theme.cardBg,
    borderColor: theme.border,
    borderWidth: isDarkMode ? 1 : 0,
  };

  const monthCountInDb = Object.keys(dbSummary.months || {}).length;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ padding: Spacing.xs }}>
        {/* Local DB Status Strip */}
        <View
          style={[
            styles.dbStatusStrip,
            {
              backgroundColor: isDarkMode ? '#141C2B' : '#EFF4FF',
              borderColor: isDarkMode ? theme.border : '#D5E2FF',
            },
          ]}
        >
          <MaterialCommunityIcons name="database-outline" size={20} color={Colors.primary} />
          <View style={{ flex: 1, marginLeft: 10 }}>
            {loadingSummary ? (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <ActivityIndicator size="small" color={Colors.primary} style={{ marginRight: 10 }} />
                <View>
                  <Text style={[styles.dbStatusTitle, { color: theme.textPrimary }]}>
                    Checking stored data...
                  </Text>
                  <Text style={[styles.dbStatusSub, { color: theme.textSecondary }]}>
                    Reading transactions on this device
                  </Text>
                </View>
              </View>
            ) : (
              <>
                <Text style={[styles.dbStatusTitle, { color: theme.textPrimary }]}>
                  {dbSummary.totalTransactions.toLocaleString()} Transactions Stored
                </Text>
                <Text style={[styles.dbStatusSub, { color: theme.textSecondary }]}>
                  {monthCountInDb > 0
                    ? `Spanning ${monthCountInDb} ${monthCountInDb === 1 ? 'month' : 'months'} on this device`
                    : 'No transactions on this device yet'}
                </Text>
              </>
            )}
          </View>
        </View>

        <Card style={[styles.card, cardDynamicStyle]}>
          <Card.Content>
            <Title style={[styles.cardTitle, { color: theme.textPrimary }]}>
              <MaterialCommunityIcons name="cloud-upload" size={24} color={Colors.primary} /> Export Data
            </Title>
            <Paragraph style={[styles.description, { color: theme.textSecondary }]}>
              Create a backup of all your transactions, categories, sources, budgets, category budgets, bills, loans, credit cards, and smart notepads.
            </Paragraph>
            <Button
              mode="contained"
              onPress={handleExport}
              style={styles.button}
              icon="share-variant"
            >
              Generate & Share Backup
            </Button>
            {lastBackupTime && (
              <Text style={styles.timestamp}>
                Last backup: {new Date(lastBackupTime).toLocaleString()}
              </Text>
            )}
          </Card.Content>
        </Card>

        <Card style={[styles.card, cardDynamicStyle]}>
          <Card.Content>
            <Title style={[styles.cardTitle, { color: theme.textPrimary }]}>
              <MaterialCommunityIcons name="cloud-download" size={24} color={Colors.accent} /> Restore Data
            </Title>
            <Paragraph style={[styles.description, { color: theme.textSecondary }]}>
              Restore all data at once or restore step-by-step by Year, Month, or individual Modules (Smart Notepads, Loans, Bills, and more).
            </Paragraph>
            <Button
              mode="outlined"
              onPress={handlePickFile}
              style={styles.button}
              textColor={Colors.accent}
              icon="file-search"
            >
              Select Backup File
            </Button>
          </Card.Content>
        </Card>

        <Card style={[styles.card, cardDynamicStyle]}>
          <Card.Content>
            <Title style={[styles.cardTitle, { color: theme.textPrimary }]}>
              <MaterialCommunityIcons name="calendar-clock" size={24} color={Colors.primary} /> Automatic Backup
            </Title>
            <Paragraph style={[styles.description, { color: theme.textSecondary }]}>
              {Platform.OS === 'android'
                ? 'Automatically back up your data daily to your selected folder.'
                : "Automatically back up your data daily to your device's Documents folder."}
            </Paragraph>

            <View style={styles.rowItem}>
              <Text style={[styles.rowLabel, { color: theme.textPrimary }]}>Enable Automatic Backup</Text>
              <Switch
                value={autoConfig.enabled}
                onValueChange={toggleAutoBackup}
                color={Colors.primary}
              />
            </View>

            {Platform.OS === 'android' && (
              <>
                <Divider style={{ marginVertical: 8, backgroundColor: theme.border }} />
                <TouchableRipple onPress={promptSelectFolder} disabled={!autoConfig.enabled}>
                  <View style={[styles.rowItem, { opacity: autoConfig.enabled ? 1 : 0.5 }]}>
                    <Text style={[styles.rowLabel, { color: theme.textPrimary }]}>Backup Folder</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <Text style={[styles.timeValue, { maxWidth: 170 }]} numberOfLines={1}>
                        {getFolderDisplayName(autoConfig.directoryUri)}
                      </Text>
                      <MaterialCommunityIcons name="chevron-right" size={20} color={Colors.muted} />
                    </View>
                  </View>
                </TouchableRipple>
              </>
            )}

            <Divider style={{ marginVertical: 8, backgroundColor: theme.border }} />

            <TouchableRipple onPress={() => setShowTimePicker(true)} disabled={!autoConfig.enabled}>
              <View style={[styles.rowItem, { opacity: autoConfig.enabled ? 1 : 0.5 }]}>
                <Text style={[styles.rowLabel, { color: theme.textPrimary }]}>Backup Time</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={styles.timeValue}>{formatTime(autoConfig.backupTime)}</Text>
                  <MaterialCommunityIcons name="chevron-right" size={20} color={Colors.muted} />
                </View>
              </View>
            </TouchableRipple>

            {autoStatus && autoStatus.lastAttemptDate && (
              <View style={{ marginTop: 8 }}>
                <Text style={[styles.timestamp, { color: autoStatus.lastStatus === 'FAILED' ? '#E46A6A' : Colors.muted }]}>
                  Last attempted: {autoStatus.lastAttemptDate} ({autoStatus.lastStatus})
                </Text>
                {autoStatus.lastStatus === 'FAILED' && autoStatus.lastErrorMessage && (
                  <Text style={[styles.timestamp, { color: '#E46A6A', marginTop: 4 }]}>
                    Error: {autoStatus.lastErrorMessage}
                  </Text>
                )}
              </View>
            )}
          </Card.Content>
        </Card>
      </ScrollView>

      <MuiDateTimePicker
        visible={showTimePicker}
        initialDate={(() => {
          const d = new Date();
          const [h, m] = autoConfig.backupTime.split(':');
          d.setHours(parseInt(h, 10), parseInt(m, 10), 0, 0);
          return d;
        })()}
        onClose={() => setShowTimePicker(false)}
        onSelect={handleTimeChange}
        hideDate={true}
      />

      {/* Interactive Year / Month / Module Restore Selector */}
      <BackupSelectorModal
        visible={showSelector}
        backupData={backupData}
        dbSummary={dbSummary}
        onClose={() => {
          setShowSelector(false);
          setBackupData(null);
        }}
        onConfirmRestore={handleRequestRestore}
      />

      {/* Rich Animated Progress Overlay for Export & Restore */}
      <BackupProgressOverlay
        visible={progressState.visible}
        operation={progressState.operation}
        status={progressState.status}
        selectionLabel={progressState.selectionLabel}
        percentage={progressState.percentage}
        message={progressState.message}
        details={progressState.details}
        result={progressState.result}
        errorMessage={progressState.errorMessage}
        hasMorePeriods={progressState.hasMorePeriods}
        onRestoreAnother={handleRestoreAnotherPeriod}
        onDone={handleProgressDone}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  dbStatusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: Spacing.xs,
  },
  dbStatusTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  dbStatusSub: {
    fontSize: 12,
    marginTop: 1,
  },
  card: {
    marginBottom: Spacing.xs,
    elevation: 2,
    borderRadius: 12,
  },
  cardTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  description: {
    color: Colors.muted,
    marginBottom: 16,
  },
  button: {
    marginVertical: 8,
    borderRadius: 8,
  },
  timestamp: {
    fontSize: 12,
    color: Colors.muted,
    textAlign: 'center',
    marginTop: 8,
  },
  rowItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  rowLabel: {
    fontSize: 16,
  },
  timeValue: {
    fontSize: 16,
    fontWeight: 'bold',
    color: Colors.primary,
    marginRight: 8,
  },
});
