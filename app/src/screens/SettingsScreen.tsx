import React, { useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useShallow } from 'zustand/react/shallow';
import {
  useThemePreferenceStore,
  useTrunkGuardStore,
  type ThemePreference,
} from '@/state';
import { useAppTheme } from '@/utils';
import { Card, PillButton } from './components';

const THEME_OPTIONS: { label: string; value: ThemePreference }[] = [
  { label: 'System', value: 'system' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
];

export function SettingsScreen() {
  const theme = useAppTheme();
  const router = useRouter();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [testMessage, setTestMessage] = useState<string | null>(null);
  const [testIsError, setTestIsError] = useState(false);

  const {
    connectionStatus,
    connectedDeviceName,
    savedDeviceId,
    savedDeviceName,
    discoveredDevices,
    recalAvailable,
    hasScannedForBelts,
    scanSecondsLeft,
    reconnectDelaySec,
    blePreflight,
    bleScanStats,
    bleError,
    alertsEnabled,
    notificationsGranted,
    voiceGuidanceEnabled,
    localModels,
    selectedModelName,
    modelLoaded,
    modelLoading,
    modelLoadProgress,
    aiError,
    startAutoConnect,
    scanForBelts,
    stopScan,
    connectToBelt,
    forgetSavedBelt,
    openBleSettingsAction,
    disconnectBelt,
    sendHardwareTest,
    setVoiceGuidanceEnabled,
    deleteAllAppData,
    setThemePreference,
    setAlertsEnabled,
    requestNotifications,
    importLocalModel,
    loadSelectedModel,
    unloadModel,
  } = useTrunkGuardStore(
    useShallow((s) => ({
      connectionStatus: s.connectionStatus,
      connectedDeviceName: s.connectedDeviceName,
      savedDeviceId: s.savedDeviceId,
      savedDeviceName: s.savedDeviceName,
      discoveredDevices: s.discoveredDevices,
      recalAvailable: s.recalAvailable,
      hasScannedForBelts: s.hasScannedForBelts,
      scanSecondsLeft: s.scanSecondsLeft,
      reconnectDelaySec: s.reconnectDelaySec,
      blePreflight: s.blePreflight,
      bleScanStats: s.bleScanStats,
      bleError: s.bleError,
      alertsEnabled: s.alertsEnabled,
      notificationsGranted: s.notificationsGranted,
      voiceGuidanceEnabled: s.voiceGuidanceEnabled,
      localModels: s.localModels,
      selectedModelName: s.selectedModelName,
      modelLoaded: s.modelLoaded,
      modelLoading: s.modelLoading,
      modelLoadProgress: s.modelLoadProgress,
      aiError: s.aiError,
      startAutoConnect: s.startAutoConnect,
      scanForBelts: s.scanForBelts,
      stopScan: s.stopScan,
      connectToBelt: s.connectToBelt,
      forgetSavedBelt: s.forgetSavedBelt,
      openBleSettingsAction: s.openBleSettingsAction,
      disconnectBelt: s.disconnectBelt,
      sendHardwareTest: s.sendHardwareTest,
      setVoiceGuidanceEnabled: s.setVoiceGuidanceEnabled,
      deleteAllAppData: s.deleteAllAppData,
      setThemePreference: s.setThemePreference,
      setAlertsEnabled: s.setAlertsEnabled,
      requestNotifications: s.requestNotifications,
      importLocalModel: s.importLocalModel,
      loadSelectedModel: s.loadSelectedModel,
      unloadModel: s.unloadModel,
    }))
  );

  const themePref = useThemePreferenceStore((s) => s.preference);
  const isConnected = connectionStatus === 'connected';

  const handleHardwareTest = async () => {
    setTestMessage(null);
    setTestIsError(false);
    const ok = await sendHardwareTest();
    if (ok) {
      setTestMessage('Test sent. Listen for the buzzer and watch the red LED');
      setTestIsError(false);
    } else {
      setTestMessage('Connect your belt first to run the buzzer and LED test.');
      setTestIsError(true);
    }
  };

  const confirmDeleteAll = () => {
    Alert.alert(
      'Delete all data',
      'This deletes all posture data, alerts, advice, and saved preferences on this phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete all',
          style: 'destructive',
          onPress: () => {
            void deleteAllAppData();
            setStatusMessage('All data deleted.');
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      <View
        style={[styles.topBar, { borderBottomColor: theme.colors.border }]}
      >
        <Pressable
          onPress={() => router.back()}
          accessibilityLabel="Back"
          style={({ pressed }) => [
            styles.backBtn,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Ionicons
            name="chevron-back"
            size={22}
            color={theme.colors.textPrimary}
          />
        </Pressable>
        <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
          Settings
        </Text>
        <View style={styles.backBtnPlaceholder} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Card>
          <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
            Belt Connection
          </Text>
          <Text style={[styles.subText, { color: theme.colors.textSecondary }]}>
            {isConnected
              ? recalAvailable
                ? `Connected to ${connectedDeviceName ?? 'TrunkGuard'}`
                : `Connected to ${connectedDeviceName ?? 'TrunkGuard'} · Recalibrate from phone unavailable`
              : connectionStatus === 'scanning'
                ? `Scanning (${scanSecondsLeft} s left)...`
                : connectionStatus === 'connecting'
                  ? `Connecting to ${connectedDeviceName ?? 'belt'}...`
                  : connectionStatus === 'reconnecting'
                    ? `Reconnecting in ${reconnectDelaySec ?? 1} s...`
                    : 'Belt not connected'}
          </Text>

          {savedDeviceId ? (
            <View
              style={[
                styles.savedBox,
                {
                  backgroundColor: theme.colors.surfaceElevated,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <View style={styles.rowText}>
                <Text
                  style={[styles.savedTitle, { color: theme.colors.textPrimary }]}
                  numberOfLines={1}
                >
                  Remembered: {savedDeviceName || savedDeviceId}
                </Text>
                <Text
                  style={[styles.savedMeta, { color: theme.colors.textMuted }]}
                  numberOfLines={1}
                >
                  {savedDeviceId}
                </Text>
              </View>
              {connectionStatus === 'disconnected' ||
              connectionStatus === 'reconnecting' ? (
                <Pressable onPress={() => void startAutoConnect()} hitSlop={8}>
                  <Text
                    style={[styles.linkText, { color: theme.colors.accent }]}
                  >
                    Connect
                  </Text>
                </Pressable>
              ) : null}
              <Pressable onPress={() => void forgetSavedBelt()} hitSlop={8}>
                <Text
                  style={[
                    styles.linkText,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  Forget
                </Text>
              </Pressable>
            </View>
          ) : null}

          {bleError ? (
            <View
              style={[
                styles.alertBox,
                {
                  borderColor: theme.posture.reclined,
                  backgroundColor: theme.colors.surfaceElevated,
                },
              ]}
            >
              <Text style={[styles.errText, { color: theme.posture.reclined }]}>
                {bleError}
              </Text>
              {blePreflight &&
              blePreflight.actionType !== 'none' &&
              blePreflight.buttonLabel ? (
                <PillButton
                  label={blePreflight.buttonLabel}
                  variant="secondary"
                  onPress={() =>
                    void openBleSettingsAction(blePreflight.actionType)
                  }
                />
              ) : null}
            </View>
          ) : null}

          <View style={styles.rowGap}>
            {connectionStatus === 'scanning' ? (
              <PillButton
                label={`Stop Scan (${scanSecondsLeft}s)`}
                variant="secondary"
                onPress={() => void stopScan()}
                style={styles.flexBtn}
              />
            ) : isConnected ? (
              <PillButton
                label="Disconnect Belt"
                variant="secondary"
                onPress={() => void disconnectBelt()}
                style={styles.flexBtn}
              />
            ) : (
              <PillButton
                label={hasScannedForBelts ? 'Scan again' : 'Scan for Belt'}
                icon="bluetooth"
                onPress={() => void scanForBelts()}
                style={styles.flexBtn}
              />
            )}
          </View>

          {discoveredDevices.map((dev) => {
            const rssiText =
              dev.rssi !== null ? `RSSI ${dev.rssi} dBm` : 'RSSI n/a';
            const tag =
              savedDeviceId === dev.id
                ? ' · Saved'
                : dev.matchesBelt
                  ? ' · TrunkGuard'
                  : '';
            return (
              <Pressable
                key={dev.id}
                onPress={() => void connectToBelt(dev)}
                style={[
                  styles.deviceRow,
                  {
                    backgroundColor: theme.colors.surfaceElevated,
                    borderColor: dev.matchesBelt
                      ? theme.colors.accent
                      : theme.colors.border,
                  },
                ]}
              >
                <View style={styles.rowText}>
                  <Text
                    style={[
                      styles.deviceName,
                      { color: theme.colors.textPrimary },
                    ]}
                    numberOfLines={1}
                  >
                    {dev.name}
                  </Text>
                  <Text
                    style={[styles.deviceMeta, { color: theme.colors.textMuted }]}
                    numberOfLines={1}
                  >
                    {rssiText} · {dev.id}
                    {tag}
                  </Text>
                </View>
                <Text style={[styles.linkText, { color: theme.colors.accent }]}>
                  Connect
                </Text>
              </Pressable>
            );
          })}

          {connectionStatus !== 'scanning' &&
          !isConnected &&
          hasScannedForBelts &&
          discoveredDevices.length === 0 &&
          !bleError ? (
            <View
              style={[
                styles.emptyScanBox,
                {
                  backgroundColor: theme.colors.surfaceElevated,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Text
                style={[styles.subText, { color: theme.colors.textSecondary }]}
              >
                {bleScanStats.devicesSeenCount > 0
                  ? `No TrunkGuard belt matched (${bleScanStats.devicesSeenCount} other BLE device(s) seen). Make sure the belt is powered on and tap Scan again.`
                  : 'No BLE devices responded during the 15 s scan. Make sure the belt is powered on and tap Scan again.'}
              </Text>
            </View>
          ) : null}
        </Card>

        <Card>
          <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
            Calibration & Tools
          </Text>
          <View style={styles.rowGap}>
            <PillButton
              label="Calibrate"
              icon="compass-outline"
              onPress={() => router.push('/calibrate')}
              style={styles.flexBtn}
            />
            <PillButton
              label="Belt monitor"
              icon="terminal-outline"
              variant="secondary"
              onPress={() => router.push('/belt-monitor')}
              style={styles.flexBtn}
            />
          </View>

          <PillButton
            label="Test buzzer and LED"
            icon="volume-high-outline"
            variant="secondary"
            onPress={() => void handleHardwareTest()}
            disabled={!isConnected || !recalAvailable}
          />
          {testMessage ? (
            <Text
              style={[
                styles.subText,
                {
                  color: testIsError
                    ? theme.posture.reclined
                    : theme.posture.correct,
                },
              ]}
            >
              {testMessage}
            </Text>
          ) : null}

          <View style={styles.rowBetween}>
            <View style={styles.rowText}>
              <Text
                style={[styles.toggleTitle, { color: theme.colors.textPrimary }]}
              >
                Voice guidance
              </Text>
              <Text
                style={[styles.subText, { color: theme.colors.textSecondary }]}
              >
                Speak each calibration step aloud
              </Text>
            </View>
            <Switch
              value={voiceGuidanceEnabled}
              onValueChange={(val) => void setVoiceGuidanceEnabled(val)}
              trackColor={{
                false: theme.colors.border,
                true: theme.colors.accent,
              }}
            />
          </View>

          <View style={styles.rowBetween}>
            <View style={styles.rowText}>
              <Text
                style={[styles.toggleTitle, { color: theme.colors.textPrimary }]}
              >
                Posture notifications
              </Text>
              <Text
                style={[styles.subText, { color: theme.colors.textSecondary }]}
              >
                {notificationsGranted
                  ? 'Enabled (fixed 60 s cooldown per posture)'
                  : 'Notification permission needed'}
              </Text>
            </View>
            <Switch
              value={alertsEnabled}
              onValueChange={(val) => void setAlertsEnabled(val)}
              trackColor={{
                false: theme.colors.border,
                true: theme.colors.accent,
              }}
            />
          </View>
          {!notificationsGranted ? (
            <PillButton
              label="Allow Notifications"
              variant="secondary"
              onPress={() => void requestNotifications()}
            />
          ) : null}
        </Card>

        <Card>
          <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
            Battery & Auto-start Help
          </Text>
          <Text style={[styles.subText, { color: theme.colors.textSecondary }]}>
            On ColorOS, set Battery usage to Unrestricted and enable Auto-launch
            so TrunkGuard keeps monitoring with the screen off.
          </Text>
          <View style={styles.rowGap}>
            <PillButton
              label="Battery settings"
              variant="secondary"
              onPress={() => void openBleSettingsAction('battery_settings')}
              style={styles.flexBtn}
            />
            <PillButton
              label="App permissions"
              variant="secondary"
              onPress={() => void openBleSettingsAction('app_settings')}
              style={styles.flexBtn}
            />
          </View>
        </Card>

        <Card>
          <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
            Appearance
          </Text>
          <View style={styles.chipRow}>
            {THEME_OPTIONS.map((opt) => {
              const active = themePref === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => void setThemePreference(opt.value)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active
                        ? theme.colors.accentDark
                        : theme.colors.surfaceElevated,
                      borderColor: active
                        ? theme.colors.accentDark
                        : theme.colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: active ? '#FFFFFF' : theme.colors.textPrimary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Card>

        <Card>
          <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
            Llama Model (.gguf)
          </Text>
          <Text style={[styles.subText, { color: theme.colors.textSecondary }]}>
            {modelLoaded
              ? `Loaded: ${selectedModelName ?? 'Local GGUF'}`
              : modelLoading
                ? `Loading (${Math.round(modelLoadProgress)}%)...`
                : 'No .gguf loaded (fallback active)'}
          </Text>
          {aiError ? (
            <Text style={[styles.errText, { color: theme.posture.reclined }]}>
              {aiError}
            </Text>
          ) : null}
          <PillButton
            label="Import .gguf Model"
            variant="secondary"
            onPress={() => void importLocalModel()}
            disabled={modelLoading}
          />
          {modelLoaded ? (
            <PillButton
              label="Unload Model"
              variant="secondary"
              onPress={() => void unloadModel()}
            />
          ) : null}
          {localModels.map((m) => (
            <PillButton
              key={m.uri}
              label={`Load ${m.name}`}
              variant="secondary"
              onPress={() => void loadSelectedModel(m)}
              disabled={modelLoading}
            />
          ))}
        </Card>

        <Card>
          <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
            Delete All Data
          </Text>
          {statusMessage ? (
            <Text style={[styles.subText, { color: theme.colors.accent }]}>
              {statusMessage}
            </Text>
          ) : null}
          <PillButton
            label="Delete All Data"
            variant="danger"
            onPress={confirmDeleteAll}
          />
        </Card>

        <Card>
          <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
            About
          </Text>
          <Text style={[styles.subText, { color: theme.colors.textPrimary }]}>
            TrunkGuard v1.0.0 · Built with Llama
          </Text>
          <Text style={[styles.licenseText, { color: theme.colors.textMuted }]}>
            All posture data and AI advice stay on this phone. On-device
            inference uses llama.rn (llama.cpp). Llama 3.2 is licensed under the
            Llama 3.2 Community License, Copyright © Meta Platforms, Inc. All
            Rights Reserved.
          </Text>
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnPlaceholder: {
    width: 44,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
  },
  content: {
    padding: 16,
    gap: 14,
    paddingBottom: 32,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  subText: {
    fontSize: 13,
    lineHeight: 18,
  },
  errText: {
    fontSize: 13,
    fontWeight: '600',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowGap: {
    flexDirection: 'row',
    gap: 10,
  },
  flexBtn: {
    flex: 1,
  },
  deviceRow: {
    minHeight: 56,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  deviceName: {
    fontSize: 14,
    fontWeight: '700',
  },
  deviceMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  savedBox: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  savedTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  savedMeta: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  toggleTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  alertBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  emptyScanBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  linkText: {
    fontSize: 14,
    fontWeight: '700',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 13,
    fontWeight: '700',
  },
  licenseText: {
    fontSize: 12,
    lineHeight: 17,
  },
});
