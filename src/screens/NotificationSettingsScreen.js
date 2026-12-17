import { useTheme } from '../context/ThemeContext';
import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Switch,
  Alert
} from
  "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import MuiDateTimePicker from "../components/MuiDateTimePicker";
import ScreenListLoader from "../components/ScreenListLoader";
import {
  getNotifications,
  updateNotification
} from
  "../database/notifications";
import {
  scheduleNotification,
  cancelNotification,
  requestPermission,
  syncBillNotifications,
  syncLoanEmiNotifications
} from
  "../services/notificationService";

const TYPE_META = {
  STATEMENT_GENERATED: {
    icon: "credit-card-check-outline",
    color: "#2563EB",
    bg: "#DBEAFE",
    label: "Statement Generated Alert",
    description: "Instant notification whenever a credit card statement is ready.",
    isInstant: true,
  },
  BILL_GENERATED: {
    icon: "file-plus-outline",
    color: "#0D9488",
    bg: "#CCFBF1",
    label: "New Bill Generated Alert",
    description: "Instant notification whenever a recurring bill occurrence is scheduled.",
    isInstant: true,
  },
  BILL_DUE: {
    icon: "file-document-alert-outline",
    color: "#DC2626",
    bg: "#FEE2E2",
    label: "Bill Due Reminder",
    description:
      "Alerts you before and on the day your bills are due."
  },
  LOAN_EMI: {
    icon: "bank-outline",
    color: "#059669",
    bg: "#D1FAE5",
    label: "Loan EMI Reminder",
    description: "Alerts you before and on your EMI due day for each active loan."
  },
  DAILY_SPEND: {
    icon: "calendar-check-outline",
    color: "#7C3AED",
    bg: "#EDE9FE",
    label: "Daily Expense Reminder",
    description: "Reminds you every day to log your expenses."
  },
  YESTERDAY_SPEND: {
    icon: "calendar-clock",
    color: "#EA580C",
    bg: "#FED7AA",
    label: "Missed Expense Alert",
    description: "Notifies if you didn't record any expense yesterday."
  }
};

function pad(n) {
  return String(n).padStart(2, "0");
}

function formatTime(hour, minute) {
  const h = hour % 12 || 12;
  const ampm = hour >= 12 ? "PM" : "AM";
  return `${h}:${pad(minute)} ${ampm}`;
}

export default function NotificationSettingsScreen() {
  const { isDarkMode, theme } = useTheme();
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const mountedRef = useRef(true);
  const [editingId, setEditingId] = useState(null);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [tempTime, setTempTime] = useState(new Date());
  const [saving, setSaving] = useState(null);
  const editingNotificationRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const rows = await getNotifications();
      if (mountedRef.current) {
        setNotifications(rows || []);
      }
    } catch (e) {
      console.warn("NotificationSettingsScreen load error:", e);
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    load();
    return () => {
      mountedRef.current = false;
    };
  }, [load]);

  async function handleToggle(notification) {
    const newEnabled = notification.enabled ? 0 : 1;

    if (newEnabled === 1) {
      const granted = await requestPermission();
      if (!granted) {
        Alert.alert(
          "Permission Required",
          "Please enable notifications for SpendoraX in your device settings.",
          [{ text: "OK" }]
        );
        return;
      }
    }

    setSaving(notification.id);
    try {
      if (notification.type === 'BILL_DUE') {
        await updateNotification(notification.id, { enabled: newEnabled });
        await syncBillNotifications();
      } else if (notification.type === 'LOAN_EMI') {
        await updateNotification(notification.id, { enabled: newEnabled });
        await syncLoanEmiNotifications();
      } else if (notification.type === 'STATEMENT_GENERATED' || notification.type === 'BILL_GENERATED') {
        await updateNotification(notification.id, { enabled: newEnabled });
      } else {
        // DAILY_SPEND / YESTERDAY_SPEND repeating OS triggers
        if (newEnabled === 1) {
          let title = notification.title;
          let body = notification.body;
          if (notification.type === 'DAILY_SPEND') {
            title = '📝 Daily Expense Check-in';
            body = "Spent anything today? Take 15 seconds to log your expenses and keep your budget in check 🎯";
          } else if (notification.type === 'YESTERDAY_SPEND') {
            title = '⚠️ Missed Expense Alert';
            body = "No expenses logged for yesterday. Forgot to record a spend or had a zero-spend day? Tap to review 📊";
          }

          const identifier = await scheduleNotification({
            id: notification.id,
            title,
            body,
            hour: notification.hour,
            minute: notification.minute,
            payload: notification.payload,
            channelId: 'daily_reminders_channel'
          });
          await updateNotification(notification.id, {
            enabled: 1,
            title,
            body,
            notification_identifier: identifier
          });
        } else {
          if (notification.notification_identifier) {
            await cancelNotification(notification.notification_identifier);
          }
          await updateNotification(notification.id, {
            enabled: 0,
            notification_identifier: null
          });
        }
      }

      await load();
    } catch (e) {
      console.warn("Toggle notification failed", e);
      Alert.alert("Error", "Failed to update notification. Please try again.");
    } finally {
      setSaving(null);
    }
  }

  function openTimePicker(notification) {
    const d = new Date();
    d.setHours(notification.hour, notification.minute, 0, 0);
    setTempTime(d);
    setEditingId(notification.id);
    editingNotificationRef.current = notification; // ← store full object in ref
    setShowTimePicker(true);
  }

  async function saveTime(selectedTime) {
    const notification = editingNotificationRef.current;
    if (!notification) return;

    const timeToSave = selectedTime || tempTime;
    const hour = timeToSave.getHours();
    const minute = timeToSave.getMinutes();

    setSaving(notification.id);
    try {
      if (notification.type === 'BILL_DUE') {
        await updateNotification(notification.id, { hour, minute });
        await syncBillNotifications();
      } else if (notification.type === 'LOAN_EMI') {
        await updateNotification(notification.id, { hour, minute });
        await syncLoanEmiNotifications();
      } else if (notification.type === 'STATEMENT_GENERATED' || notification.type === 'BILL_GENERATED') {
        await updateNotification(notification.id, { hour, minute });
      } else {
        // DAILY_SPEND / YESTERDAY_SPEND
        let title = notification.title;
        let body = notification.body;
        if (notification.type === 'DAILY_SPEND') {
          title = '📝 Daily Expense Check-in';
          body = "Spent anything today? Take 15 seconds to log your expenses and keep your budget in check 🎯";
        } else if (notification.type === 'YESTERDAY_SPEND') {
          title = '⚠️ Missed Expense Alert';
          body = "No expenses logged for yesterday. Forgot to record a spend or had a zero-spend day? Tap to review 📊";
        }

        if (notification.enabled) {
          const identifier = await scheduleNotification({
            id: notification.id,
            title,
            body,
            hour,
            minute,
            payload: notification.payload,
            channelId: 'daily_reminders_channel'
          });
          await updateNotification(notification.id, {
            hour,
            minute,
            title,
            body,
            notification_identifier: identifier
          });
        } else {
          await updateNotification(notification.id, { hour, minute, title, body });
        }
      }

      setShowTimePicker(false);
      setEditingId(null);
      editingNotificationRef.current = null;
      await load();
    } catch (e) {
      console.warn("Save time failed", e);
      Alert.alert("Error", "Failed to save reminder time.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>

        {/* Header info */}
        <View style={styles.infoCard}>
          <MaterialCommunityIcons
            name="bell-ring-outline"
            size={24}
            color="#7C3AED" />

          <Text style={styles.infoText}>
            Enable reminders to stay on top of your expenses, bills, and loan
            EMIs. Each reminder can be scheduled at your preferred time.
          </Text>
        </View>

        {loading && notifications.length === 0 ? (
          <ScreenListLoader message="Loading notification preferences..." count={3} />
        ) : (
          notifications.map((notification) => {
          const meta = TYPE_META[notification.type] || {
            icon: "bell-outline",
            color: "#64748B",
            bg: "#F1F5F9",
            label: notification.title,
            description: notification.body
          };
          const isSaving = saving === notification.id;
          const isEnabled = Boolean(notification.enabled);

          return (
            <View
              key={notification.id}
              style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.border }, isEnabled && (isDarkMode ? { borderColor: meta.color + "60", backgroundColor: theme.cardBg } : styles.cardActive)]}>

              {/* Icon + Label row */}
              <View style={styles.cardHeader}>
                <View style={[styles.iconWrap, { backgroundColor: meta.bg }]}>
                  <MaterialCommunityIcons
                    name={meta.icon}
                    size={24}
                    color={meta.color} />

                </View>
                <View style={{ flex: 1, marginLeft: 14 }}>
                  <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>{meta.label}</Text>
                  <Text style={[styles.cardDesc, { color: theme.textSecondary }]}>{meta.description}</Text>
                </View>
                <Switch
                  value={isEnabled}
                  onValueChange={() => handleToggle(notification)}
                  disabled={isSaving}
                  trackColor={{ false: "#E2E8F0", true: meta.color + "60" }}
                  thumbColor={isEnabled ? meta.color : "#94A3B8"} />

              </View>

              {/* Time row — only shown when enabled and not an instant event type */}
              {isEnabled && !meta.isInstant &&
                <TouchableOpacity
                  style={[styles.timeRow, { borderColor: meta.color + "40", backgroundColor: theme.cardBg }]}
                  onPress={() => openTimePicker(notification)}
                  activeOpacity={0.8}>

                  <MaterialCommunityIcons
                    name="clock-outline"
                    size={18}
                    color={meta.color} />

                  <Text style={[styles.timeText, { color: meta.color }]}>
                    {formatTime(notification.hour, notification.minute)}
                  </Text>
                  <MaterialCommunityIcons
                    name="pencil-outline"
                    size={16}
                    color={meta.color}
                    style={{ marginLeft: "auto" }} />

                </TouchableOpacity>
              }
            </View>);

        })
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Time Picker */}
      <MuiDateTimePicker
        visible={showTimePicker}
        initialDate={tempTime || new Date()}
        hideDate={true}
        onClose={() => {
          setShowTimePicker(false);
          setEditingId(null);
        }}
        onSelect={(selected) => {
          if (selected) {
            setTempTime(selected);
            saveTime(selected);
          } else {
            setShowTimePicker(false);
            setEditingId(null);
          }
        }} />

    </View>);

}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F3F6FB" },
  content: { padding: 16, paddingBottom: 80 },

  infoCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: "#EDE9FE",
    borderRadius: 18,
    padding: 16,
    marginBottom: 20,
    gap: 12
  },
  infoText: {
    flex: 1,
    fontSize: 13,
    color: "#4C1D95",
    lineHeight: 20
  },

  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    elevation: 2,
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 }
  },
  cardActive: {
    borderColor: "#C4B5FD",
    backgroundColor: "#FDFCFF"
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center"
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center"
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: "#111827"
  },
  cardDesc: {
    fontSize: 12,
    color: "#64748B",
    marginTop: 3,
    lineHeight: 18
  },

  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    gap: 8
  },
  timeText: {
    fontSize: 15,
    fontWeight: "700"
  },

  pickerOverlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(15,23,42,0.45)"
  },
  pickerSheet: {
    backgroundColor: "#FFF",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 24,
    paddingBottom: 40
  },
  pickerHandle: {
    width: 42,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#D6D6D6",
    alignSelf: "center",
    marginBottom: 16
  },
  pickerTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: "#111827",
    marginBottom: 20,
    textAlign: "center"
  },
  pickerButtons: {
    flexDirection: "row",
    marginTop: 24
  }
});