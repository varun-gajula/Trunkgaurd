import { create } from 'zustand';
import {
  buildDailyAdviceInputJson,
  buildDailyAdviceMessages,
  buildFallbackDailyAdvice,
  buildFallbackWeeklyAdvice,
  buildWeeklyAdviceInputJson,
  buildWeeklyAdviceMessages,
  llamaService,
  summarizeDailyMetrics,
  summarizeWeeklyMetrics,
  validateAdviceNumbers,
  type LocalGgufModel,
} from '@/ai';
import {
  BLE_SCAN_DURATION_MS,
  bleService,
  hasEnoughDataForAdvice,
  RECONNECT_BACKOFF_MS,
  telemetryEngine,
  type ActivityCode,
  type AlertCode,
  type BlePreflightResult,
  type BleScanStats,
  type BleSettingsActionType,
  type CalibRejectReason,
  type CalibStage,
  type CalibUiSnapshot,
  type DeviceStateCode,
  type DiscoveredBleDevice,
  type LiveUiSnapshot,
  type PostureCode,
  type StatusPacket,
} from '@/ble';
import {
  acknowledgeAlerts,
  deleteAllData,
  getAiAdviceList,
  getAlertEvents,
  getAvailableDateKeys,
  getDailyHourlyStats,
  getDailySummary,
  getRangeSummaries,
  getSetting,
  persistTelemetryDeltaBatch,
  saveAiAdvice,
  setSetting,
  SETTINGS_KEYS,
  type AiAdviceRow,
  type AlertEventRow,
  type DailyHourlyBucket,
  type DailySummary,
} from '@/db';
import {
  getDateWindow,
  getWeekWindowForDate,
  shiftDateKey,
  toLocalDateKey,
} from '@/utils/date';
import { canNotifyPosture } from '@/utils/notificationPolicy';
import {
  getNotificationPermissionStatus,
  requestNotificationPermission,
  showAwayAlertsSummaryNotification,
  showPostureAlertNotification,
  startMonitoringForegroundService,
  stopMonitoringForegroundService,
} from '@/utils/notifications';
import { useThemePreferenceStore, type ThemePreference } from './themeStore';

export type ConnectionStatus =
  | 'disconnected'
  | 'scanning'
  | 'connecting'
  | 'reconnecting'
  | 'connected';

const EMPTY_SUMMARY: DailySummary = {
  dateKey: toLocalDateKey(),
  hasData: false,
  backlogRows: 0,
  metrics: {
    wornTime: 0,
    workTime: 0,
    correctPosture: 0,
    badPosture: 0,
    postureScore: 0,
    movingTime: 0,
    fwd: 0,
    left: 0,
    right: 0,
    rec: 0,
    nFwd: 0,
    nLeft: 0,
    nRight: 0,
    nRec: 0,
  },
};

const EMPTY_HOURLY: DailyHourlyBucket[] = Array.from({ length: 24 }, (_, h) => ({
  hour: h,
  label: `${String(h).padStart(2, '0')}`,
  correctSec: 0,
  badSec: 0,
  movingSec: 0,
}));

let writeChain: Promise<void> = Promise.resolve();
let lastNotifiedByPosture: Partial<Record<PostureCode, number>> = {};
let scanCountdownTimer: ReturnType<typeof setInterval> | null = null;
let activeScanRunId = 0;

let manualDisconnect = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttemptIndex = 0;
let autoConnectInFlight = false;
let calibOfferedForSession = false;
let removeAdapterSub: (() => void) | null = null;

function clearScanCountdown(): void {
  if (scanCountdownTimer) {
    clearInterval(scanCountdownTimer);
    scanCountdownTimer = null;
  }
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function upsertSortedDevices(
  list: DiscoveredBleDevice[],
  incoming: DiscoveredBleDevice,
  savedDeviceId: string | null
): DiscoveredBleDevice[] {
  const idx = list.findIndex((d) => d.id === incoming.id);
  const next =
    idx >= 0
      ? list.map((d, i) => (i === idx ? incoming : d))
      : [...list, incoming];

  return [...next].sort((a, b) => {
    if (a.matchesBelt !== b.matchesBelt) return a.matchesBelt ? -1 : 1;
    const aSaved = savedDeviceId !== null && a.id === savedDeviceId;
    const bSaved = savedDeviceId !== null && b.id === savedDeviceId;
    if (aSaved !== bSaved) return aSaved ? -1 : 1;
    const ar = a.rssi ?? -999;
    const br = b.rssi ?? -999;
    if (ar !== br) return br - ar;
    return a.name.localeCompare(b.name);
  });
}

function enqueueDbWrite(task: () => Promise<void>): Promise<void> {
  writeChain = writeChain.then(task).catch((err) => {
    console.warn('[TrunkGuard] DB write failed:', err);
  });
  return writeChain;
}

export interface TrunkGuardState {
  initialized: boolean;
  connectionStatus: ConnectionStatus;
  connectedDeviceName: string | null;
  connectedDeviceId: string | null;
  savedDeviceId: string | null;
  savedDeviceName: string | null;
  discoveredDevices: DiscoveredBleDevice[];
  recalAvailable: boolean;
  hasScannedForBelts: boolean;
  scanSecondsLeft: number;
  reconnectDelaySec: number | null;
  blePreflight: BlePreflightResult | null;
  bleScanStats: BleScanStats;
  bleError: string | null;

  alertsEnabled: boolean;
  notificationsGranted: boolean;
  voiceGuidanceEnabled: boolean;

  // Diffed UI posture scalars (updated <= 2 Hz only on visible state/angle change)
  hasLivePacket: boolean;
  liveSt: DeviceStateCode | null;
  livePost: PostureCode | null;
  liveAct: ActivityCode | null;
  liveAlert: AlertCode;
  liveFlex: number;
  liveLat: number;

  // $TGC calibration scalars
  calibSid: number | null;
  calibStage: CalibStage | null;
  calibRemainS: number;
  calibReason: CalibRejectReason;
  calibLeanUpX10: number;
  calibLeanLoX10: number;
  calibOfferSeq: number;

  // Shared selected date & real DB summaries
  selectedDateKey: string;
  availableDates: string[];
  todaySummary: DailySummary;
  selectedDaySummary: DailySummary;
  selectedDayHourly: DailyHourlyBucket[];
  selectedWeekSummaries: DailySummary[];
  selectedPrevWeekSummaries: DailySummary[];
  weeklySummaries: DailySummary[];
  monthlySummaries: DailySummary[];
  recentAlerts: AlertEventRow[];
  selectedDayAlerts: AlertEventRow[];

  localModels: LocalGgufModel[];
  selectedModelPath: string | null;
  selectedModelName: string | null;
  modelLoading: boolean;
  modelLoadProgress: number;
  modelLoaded: boolean;
  aiGenerating: boolean;
  aiStreamText: string;
  aiError: string | null;
  aiNotice: string | null;
  adviceHistory: AiAdviceRow[];

  initializeApp: () => Promise<void>;
  refreshAnalytics: (dateKey?: string) => Promise<void>;
  setSelectedDateKey: (dateKey: string) => Promise<void>;

  startAutoConnect: () => Promise<void>;
  scanForBelts: () => Promise<void>;
  stopScan: () => Promise<void>;
  connectToBelt: (device: DiscoveredBleDevice) => Promise<void>;
  forgetSavedBelt: () => Promise<void>;
  openBleSettingsAction: (actionType: BleSettingsActionType) => Promise<void>;
  disconnectBelt: () => Promise<void>;

  sendCalibrationStart: () => Promise<boolean>;
  sendCalibrationCancel: () => Promise<boolean>;
  sendHardwareTest: () => Promise<boolean>;
  setVoiceGuidanceEnabled: (enabled: boolean) => Promise<void>;

  deleteAllAppData: () => Promise<void>;

  setThemePreference: (pref: ThemePreference) => Promise<void>;
  setAlertsEnabled: (enabled: boolean) => Promise<void>;
  requestNotifications: () => Promise<boolean>;
  markAlertsRead: (dateKey?: string) => Promise<void>;

  importLocalModel: () => Promise<void>;
  loadSelectedModel: (model: LocalGgufModel) => Promise<void>;
  unloadModel: () => Promise<void>;
  generateDailyAdvice: (dateKey?: string) => Promise<void>;
  generateWeeklyAdvice: (anchorDateKey?: string) => Promise<void>;
  stopAiGeneration: () => Promise<void>;
}

export const useTrunkGuardStore = create<TrunkGuardState>((set, get) => {
  const applyLiveUiSnapshot = (snap: LiveUiSnapshot | null) => {
    if (!snap) {
      set({
        hasLivePacket: false,
        liveSt: null,
        livePost: null,
        liveAct: null,
        liveAlert: 0,
        liveFlex: 0,
        liveLat: 0,
      });
      return;
    }

    const st = get();
    const needsAutoOffer =
      !calibOfferedForSession &&
      snap.st === 0 &&
      (st.calibStage === null || st.calibStage === 0 || st.calibStage === 6);

    if (needsAutoOffer) {
      calibOfferedForSession = true;
    }

    set({
      hasLivePacket: true,
      liveSt: snap.st,
      livePost: snap.post,
      liveAct: snap.act,
      liveAlert: snap.alert,
      liveFlex: snap.flex,
      liveLat: snap.lat,
      ...(needsAutoOffer ? { calibOfferSeq: st.calibOfferSeq + 1 } : {}),
    });
  };

  const applyCalibUiSnapshot = (snap: CalibUiSnapshot | null) => {
    if (!snap) {
      set({
        calibSid: null,
        calibStage: null,
        calibRemainS: 0,
        calibReason: 0,
        calibLeanUpX10: 0,
        calibLeanLoX10: 0,
      });
      return;
    }

    const st = get();
    const needsAutoOffer = !calibOfferedForSession && snap.stage === 0;
    if (needsAutoOffer) {
      calibOfferedForSession = true;
    }

    set({
      calibSid: snap.sid,
      calibStage: snap.stage,
      calibRemainS: snap.remainS,
      calibReason: snap.reason,
      calibLeanUpX10: snap.leanUpX10,
      calibLeanLoX10: snap.leanLoX10,
      ...(needsAutoOffer ? { calibOfferSeq: st.calibOfferSeq + 1 } : {}),
    });
  };

  const scheduleAutoReconnect = (reasonNote?: string) => {
    if (manualDisconnect || bleService.isConnected()) {
      return;
    }
    clearReconnectTimer();
    const delayMs =
      RECONNECT_BACKOFF_MS[
        Math.min(reconnectAttemptIndex, RECONNECT_BACKOFF_MS.length - 1)
      ] ?? 10_000;
    reconnectAttemptIndex += 1;
    const delaySec = Math.round(delayMs / 1000);
    set({
      connectionStatus: 'reconnecting',
      reconnectDelaySec: delaySec,
      ...(reasonNote ? { bleError: null } : {}),
    });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!manualDisconnect && !bleService.isConnected()) {
        void get().startAutoConnect();
      }
    }, delayMs);
  };

  const makeBleCallbacks = () => ({
    onLine: (line: string) => {
      telemetryEngine.ingestLine(line);
    },
    onDisconnected: (reason?: string) => {
      telemetryEngine.stopBatchTimer();
      void telemetryEngine.flushBatchNow(true);
      telemetryEngine.clearLiveSessionState();

      if (manualDisconnect) {
        set({
          connectionStatus: 'disconnected',
          connectedDeviceName: null,
          connectedDeviceId: null,
          reconnectDelaySec: null,
          recalAvailable: true,
        });
        void stopMonitoringForegroundService();
        return;
      }

      set({
        connectionStatus: 'reconnecting',
        connectedDeviceName: null,
        connectedDeviceId: null,
        recalAvailable: true,
        bleError: reason ? `Disconnected: ${reason}` : null,
      });
      scheduleAutoReconnect(reason);
    },
    onError: (msg: string) => {
      set({ bleError: msg });
    },
  });

  const handleConnectionEstablished = async (
    deviceId: string,
    resolvedName: string,
    rxAvailable: boolean
  ) => {
    manualDisconnect = false;
    clearReconnectTimer();
    reconnectAttemptIndex = 0;
    calibOfferedForSession = false;

    telemetryEngine.markReconnectPending();
    telemetryEngine.startBatchTimer();

    await Promise.all([
      setSetting(SETTINGS_KEYS.SAVED_BELT_ID, deviceId),
      setSetting(SETTINGS_KEYS.SAVED_BELT_NAME, resolvedName),
    ]);

    set({
      connectionStatus: 'connected',
      connectedDeviceName: resolvedName,
      connectedDeviceId: deviceId,
      savedDeviceId: deviceId,
      savedDeviceName: resolvedName,
      reconnectDelaySec: null,
      recalAvailable: rxAvailable,
      bleError: null,
      blePreflight: null,
    });

    await startMonitoringForegroundService(
      'TrunkGuard is watching your posture'
    );
  };

  return {
    initialized: false,
    connectionStatus: 'disconnected',
    connectedDeviceName: null,
    connectedDeviceId: null,
    savedDeviceId: null,
    savedDeviceName: null,
    discoveredDevices: [],
    recalAvailable: true,
    hasScannedForBelts: false,
    scanSecondsLeft: 0,
    reconnectDelaySec: null,
    blePreflight: null,
    bleScanStats: { devicesSeenCount: 0, matchedCount: 0, rejectedCount: 0 },
    bleError: null,

    alertsEnabled: true,
    notificationsGranted: false,
    voiceGuidanceEnabled: true,

    hasLivePacket: false,
    liveSt: null,
    livePost: null,
    liveAct: null,
    liveAlert: 0,
    liveFlex: 0,
    liveLat: 0,

    calibSid: null,
    calibStage: null,
    calibRemainS: 0,
    calibReason: 0,
    calibLeanUpX10: 0,
    calibLeanLoX10: 0,
    calibOfferSeq: 0,

    selectedDateKey: toLocalDateKey(),
    availableDates: [],
    todaySummary: EMPTY_SUMMARY,
    selectedDaySummary: EMPTY_SUMMARY,
    selectedDayHourly: EMPTY_HOURLY,
    selectedWeekSummaries: [],
    selectedPrevWeekSummaries: [],
    weeklySummaries: [],
    monthlySummaries: [],
    recentAlerts: [],
    selectedDayAlerts: [],

    localModels: [],
    selectedModelPath: null,
    selectedModelName: null,
    modelLoading: false,
    modelLoadProgress: 0,
    modelLoaded: false,
    aiGenerating: false,
    aiStreamText: '',
    aiError: null,
    aiNotice: null,
    adviceHistory: [],

    initializeApp: async () => {
      if (get().initialized) {
        return;
      }
      await llamaService.copyBundledModelsOnLaunch();
      const todayKey = toLocalDateKey();
      const [
        lastPacketRaw,
        themeRaw,
        alertsRaw,
        modelPath,
        modelName,
        notifGranted,
        savedBeltId,
        savedBeltName,
        voiceRaw,
        initialTodaySummary,
      ] = await Promise.all([
        getSetting(SETTINGS_KEYS.LAST_PACKET),
        getSetting(SETTINGS_KEYS.THEME_PREFERENCE),
        getSetting(SETTINGS_KEYS.ALERTS_ENABLED),
        getSetting(SETTINGS_KEYS.LLAMA_MODEL_PATH),
        getSetting(SETTINGS_KEYS.LLAMA_MODEL_NAME),
        getNotificationPermissionStatus(),
        getSetting(SETTINGS_KEYS.SAVED_BELT_ID),
        getSetting(SETTINGS_KEYS.SAVED_BELT_NAME),
        getSetting(SETTINGS_KEYS.VOICE_GUIDANCE),
        getDailySummary(todayKey),
      ]);

      let lastAcceptedPacket: StatusPacket | null = null;
      if (lastPacketRaw) {
        try {
          lastAcceptedPacket = JSON.parse(lastPacketRaw) as StatusPacket;
        } catch {
          lastAcceptedPacket = null;
        }
      }

      if (themeRaw === 'light' || themeRaw === 'dark' || themeRaw === 'system') {
        useThemePreferenceStore.getState().setPreference(themeRaw);
      }

      const alertsEnabled = alertsRaw !== 'false';
      const voiceGuidanceEnabled = voiceRaw !== 'false';

      const todayAlerts =
        initialTodaySummary.metrics.nFwd +
        initialTodaySummary.metrics.nLeft +
        initialTodaySummary.metrics.nRight +
        initialTodaySummary.metrics.nRec;

      telemetryEngine.configure({
        onLiveUiChange: applyLiveUiSnapshot,
        onCalibUiChange: applyCalibUiSnapshot,
        onPersistBatch: async (deltas, alerts, nextLastPacket) => {
          await enqueueDbWrite(() =>
            persistTelemetryDeltaBatch(deltas, alerts, nextLastPacket)
          );
        },
        onMinuteBoundary: () => {
          void get().refreshAnalytics();
        },
        onPacketAlert: (ev) => {
          if (!get().alertsEnabled) return;
          const nowMs = Date.now();
          if (canNotifyPosture(ev.posture, nowMs, lastNotifiedByPosture)) {
            lastNotifiedByPosture = {
              ...lastNotifiedByPosture,
              [ev.posture]: nowMs,
            };
            void showPostureAlertNotification(
              ev.posture,
              ev.flexDeg,
              ev.latDeg
            );
          }
        },
        onAwaySummary: (count) => {
          if (get().alertsEnabled && count > 0) {
            void showAwayAlertsSummaryNotification(count);
          }
        },
        getTodayKey: (ts) => toLocalDateKey(new Date(ts)),
      });

      telemetryEngine.hydrateFromStorage({
        lastAcceptedPacket,
        todayDateKey: todayKey,
        todayWornSec: initialTodaySummary.metrics.wornTime,
        todayWorkSec: initialTodaySummary.metrics.workTime,
        todayAlerts,
      });

      const models = llamaService.listLocalModels();

      set({
        initialized: true,
        alertsEnabled,
        notificationsGranted: notifGranted,
        savedDeviceId: savedBeltId || null,
        savedDeviceName: savedBeltName || null,
        voiceGuidanceEnabled,
        selectedDateKey: todayKey,
        localModels: models,
        selectedModelPath: modelPath,
        selectedModelName: modelName,
        modelLoaded: llamaService.isLoaded(),
      });

      await get().refreshAnalytics(todayKey);

      removeAdapterSub?.();
      removeAdapterSub = bleService.subscribeAdapterPoweredOn(() => {
        if (!manualDisconnect && !bleService.isConnected()) {
          reconnectAttemptIndex = 0;
          clearReconnectTimer();
          void get().startAutoConnect();
        }
      });

      void get().startAutoConnect();
    },

    refreshAnalytics: async (overrideDateKey) => {
      const todayKey = toLocalDateKey();
      const selectedDateKey = overrideDateKey ?? get().selectedDateKey;
      const monthKeys = getDateWindow(todayKey, 30);
      const weekKeys = getWeekWindowForDate(selectedDateKey);
      const prevWeekAnchor = shiftDateKey(weekKeys[0] ?? selectedDateKey, -1);
      const prevWeekKeys = getWeekWindowForDate(prevWeekAnchor);

      const [
        todaySummary,
        selectedDaySummary,
        selectedDayHourly,
        selectedWeekSummaries,
        selectedPrevWeekSummaries,
        monthlySummaries,
        availableDates,
        recentAlerts,
        selectedDayAlerts,
        adviceHistory,
      ] = await Promise.all([
        getDailySummary(todayKey),
        getDailySummary(selectedDateKey),
        getDailyHourlyStats(selectedDateKey),
        getRangeSummaries(weekKeys),
        getRangeSummaries(prevWeekKeys),
        getRangeSummaries(monthKeys),
        getAvailableDateKeys(),
        getAlertEvents(undefined, 200),
        getAlertEvents(selectedDateKey, 200),
        getAiAdviceList(undefined, 40),
      ]);

      const weeklySummaries = monthlySummaries.slice(-7);

      set({
        todaySummary,
        selectedDaySummary,
        selectedDayHourly,
        selectedWeekSummaries,
        selectedPrevWeekSummaries,
        weeklySummaries,
        monthlySummaries,
        availableDates,
        recentAlerts,
        selectedDayAlerts,
        adviceHistory,
      });
    },

    setSelectedDateKey: async (dateKey) => {
      if (dateKey === get().selectedDateKey) {
        return;
      }
      const weekKeys = getWeekWindowForDate(dateKey);
      const prevWeekAnchor = shiftDateKey(weekKeys[0] ?? dateKey, -1);
      const prevWeekKeys = getWeekWindowForDate(prevWeekAnchor);

      const [
        selectedDaySummary,
        selectedDayHourly,
        selectedWeekSummaries,
        selectedPrevWeekSummaries,
        selectedDayAlerts,
      ] = await Promise.all([
        getDailySummary(dateKey),
        getDailyHourlyStats(dateKey),
        getRangeSummaries(weekKeys),
        getRangeSummaries(prevWeekKeys),
        getAlertEvents(dateKey, 200),
      ]);

      set({
        selectedDateKey: dateKey,
        selectedDaySummary,
        selectedDayHourly,
        selectedWeekSummaries,
        selectedPrevWeekSummaries,
        selectedDayAlerts,
      });
    },

    startAutoConnect: async () => {
      if (
        manualDisconnect ||
        autoConnectInFlight ||
        bleService.isConnected()
      ) {
        return;
      }

      autoConnectInFlight = true;
      clearReconnectTimer();
      clearScanCountdown();
      const autoRunId = ++activeScanRunId;
      set({
        bleError: null,
        blePreflight: null,
        reconnectDelaySec: null,
        scanSecondsLeft: Math.round(BLE_SCAN_DURATION_MS / 1000),
        connectionStatus: 'scanning',
      });

      scanCountdownTimer = setInterval(() => {
        if (activeScanRunId !== autoRunId || !autoConnectInFlight) {
          clearScanCountdown();
          return;
        }
        set((state) => ({
          scanSecondsLeft: Math.max(0, state.scanSecondsLeft - 1),
        }));
      }, 1000);

      try {
        const result = await bleService.autoConnectAnyBelt(
          get().savedDeviceId,
          makeBleCallbacks(),
          {
            requestPermissions: true,
            scanWindowMs: BLE_SCAN_DURATION_MS,
            shouldAbort: () => manualDisconnect || bleService.isConnected(),
            onPreflightFailed: (preflight) => {
              set({
                blePreflight: preflight,
                bleError: preflight.reason,
                connectionStatus: 'disconnected',
              });
            },
            onScanStats: (stats) => {
              set({ bleScanStats: stats });
            },
            onDeviceFound: (device) => {
              if (!device.matchesBelt) {
                return;
              }
              set((state) => ({
                discoveredDevices: upsertSortedDevices(
                  state.discoveredDevices,
                  device,
                  state.savedDeviceId
                ),
              }));
            },
          }
        );

        if (result) {
          await handleConnectionEstablished(
            result.device.id,
            result.resolvedName,
            result.rxAvailable
          );
          return;
        }

        if (!manualDisconnect && !bleService.isConnected()) {
          const preflight = get().blePreflight;
          if (!preflight || preflight.ok) {
            scheduleAutoReconnect('no belt found');
          } else {
            set({ connectionStatus: 'disconnected' });
          }
        }
      } finally {
        clearScanCountdown();
        autoConnectInFlight = false;
      }
    },

    scanForBelts: async () => {
      manualDisconnect = false;
      clearReconnectTimer();
      clearScanCountdown();
      await bleService.stopScan('stopped');
      const runId = ++activeScanRunId;

      set((state) => ({
        bleError: null,
        blePreflight: null,
        discoveredDevices: [],
        reconnectDelaySec: null,
        bleScanStats: { devicesSeenCount: 0, matchedCount: 0, rejectedCount: 0 },
        scanSecondsLeft: Math.round(BLE_SCAN_DURATION_MS / 1000),
        connectionStatus:
          state.connectionStatus === 'connected' ? 'connected' : 'scanning',
      }));

      await bleService.startScan(
        {
          onLog: (msg) => {
            if (msg.startsWith('scan started')) {
              if (runId !== activeScanRunId) return;
              set({
                hasScannedForBelts: true,
                scanSecondsLeft: Math.round(BLE_SCAN_DURATION_MS / 1000),
              });
              clearScanCountdown();
              scanCountdownTimer = setInterval(() => {
                if (runId !== activeScanRunId) {
                  clearScanCountdown();
                  return;
                }
                set((s) => ({
                  scanSecondsLeft: Math.max(0, s.scanSecondsLeft - 1),
                }));
              }, 1000);
            }
          },
          onPreflightFailed: (preflight) => {
            if (runId !== activeScanRunId) return;
            clearScanCountdown();
            set((state) => ({
              blePreflight: preflight,
              bleError: preflight.reason,
              scanSecondsLeft: 0,
              connectionStatus:
                state.connectionStatus === 'scanning'
                  ? 'disconnected'
                  : state.connectionStatus,
            }));
          },
          onDeviceFound: (device) => {
            if (runId !== activeScanRunId || !device.matchesBelt) return;
            set((state) => ({
              discoveredDevices: upsertSortedDevices(
                state.discoveredDevices,
                device,
                state.savedDeviceId
              ),
            }));
          },
          onScanStats: (stats) => {
            if (runId !== activeScanRunId) return;
            set({ bleScanStats: stats });
          },
          onScanFinished: () => {
            if (runId !== activeScanRunId) return;
            clearScanCountdown();
            set((state) => ({
              hasScannedForBelts: true,
              scanSecondsLeft: 0,
              connectionStatus:
                state.connectionStatus === 'scanning'
                  ? 'disconnected'
                  : state.connectionStatus,
            }));
          },
          onError: (msg) => {
            if (runId !== activeScanRunId) return;
            clearScanCountdown();
            set((state) => ({
              bleError: msg,
              scanSecondsLeft: 0,
              connectionStatus:
                state.connectionStatus === 'scanning'
                  ? 'disconnected'
                  : state.connectionStatus,
            }));
          },
        },
        BLE_SCAN_DURATION_MS
      );
    },

    stopScan: async () => {
      clearScanCountdown();
      await bleService.stopScan('stopped');
      set((state) => ({
        scanSecondsLeft: 0,
        hasScannedForBelts:
          state.hasScannedForBelts || state.connectionStatus === 'scanning',
        connectionStatus:
          state.connectionStatus === 'scanning'
            ? 'disconnected'
            : state.connectionStatus,
      }));
    },

    openBleSettingsAction: async (actionType) => {
      await bleService.openSettingsAction(actionType);
    },

    forgetSavedBelt: async () => {
      await Promise.all([
        setSetting(SETTINGS_KEYS.SAVED_BELT_ID, ''),
        setSetting(SETTINGS_KEYS.SAVED_BELT_NAME, ''),
      ]);
      set({ savedDeviceId: null, savedDeviceName: null });
    },

    connectToBelt: async (device) => {
      manualDisconnect = false;
      clearReconnectTimer();
      clearScanCountdown();
      await bleService.stopScan('stopped');

      const chosenLabel = device.name || device.localName || device.id;
      set({
        bleError: null,
        blePreflight: null,
        scanSecondsLeft: 0,
        reconnectDelaySec: null,
        connectionStatus: 'connecting',
        connectedDeviceName: chosenLabel,
        connectedDeviceId: device.id,
        recalAvailable: true,
      });

      const result = await bleService.connect(device.id, makeBleCallbacks());
      if (result) {
        await handleConnectionEstablished(
          device.id,
          result.resolvedName,
          result.rxAvailable
        );
      } else {
        set({
          connectionStatus: 'disconnected',
          connectedDeviceName: null,
          connectedDeviceId: null,
          recalAvailable: true,
        });
      }
    },

    disconnectBelt: async () => {
      manualDisconnect = true;
      clearReconnectTimer();
      clearScanCountdown();
      await bleService.stopScan('stopped');
      telemetryEngine.stopBatchTimer();
      await telemetryEngine.flushBatchNow(true);
      telemetryEngine.clearLiveSessionState();
      await bleService.disconnect();
      await stopMonitoringForegroundService();
      set({
        connectionStatus: 'disconnected',
        connectedDeviceName: null,
        connectedDeviceId: null,
        reconnectDelaySec: null,
        recalAvailable: true,
      });
    },

    sendCalibrationStart: async () => {
      if (!get().recalAvailable) {
        return false;
      }
      const ok = await bleService.sendCalibrationStart();
      if (!ok) {
        set({ bleError: 'Unable to send CAL command: belt RX unavailable.' });
      }
      return ok;
    },

    sendCalibrationCancel: async () => {
      if (!get().recalAvailable) {
        return false;
      }
      const ok = await bleService.sendCalibrationCancel();
      if (!ok) {
        set({
          bleError: 'Unable to send CANCEL command: belt RX unavailable.',
        });
      }
      return ok;
    },

    sendHardwareTest: async () => {
      if (!bleService.isConnected() || !get().recalAvailable) {
        return false;
      }
      const ok = await bleService.sendCommand('TEST\n');
      if (!ok) {
        set({
          bleError: 'Unable to send TEST command: belt RX unavailable.',
        });
      }
      return ok;
    },

    setVoiceGuidanceEnabled: async (enabled) => {
      await setSetting(
        SETTINGS_KEYS.VOICE_GUIDANCE,
        enabled ? 'true' : 'false'
      );
      set({ voiceGuidanceEnabled: enabled });
    },

    deleteAllAppData: async () => {
      manualDisconnect = true;
      clearReconnectTimer();
      clearScanCountdown();
      await bleService.stopScan('stopped');
      telemetryEngine.resetAll();
      if (bleService.isConnected()) {
        await bleService.disconnect();
      }
      await stopMonitoringForegroundService();
      await llamaService.unload();
      await enqueueDbWrite(async () => {
        await deleteAllData();
      });
      lastNotifiedByPosture = {};
      calibOfferedForSession = false;
      useThemePreferenceStore.getState().setPreference('system');
      set({
        connectionStatus: 'disconnected',
        connectedDeviceName: null,
        connectedDeviceId: null,
        savedDeviceId: null,
        savedDeviceName: null,
        discoveredDevices: [],
        recalAvailable: true,
        hasScannedForBelts: false,
        scanSecondsLeft: 0,
        reconnectDelaySec: null,
        blePreflight: null,
        bleScanStats: { devicesSeenCount: 0, matchedCount: 0, rejectedCount: 0 },
        bleError: null,
        alertsEnabled: true,
        voiceGuidanceEnabled: true,
        hasLivePacket: false,
        liveSt: null,
        livePost: null,
        liveAct: null,
        liveAlert: 0,
        liveFlex: 0,
        liveLat: 0,
        calibSid: null,
        calibStage: null,
        calibRemainS: 0,
        calibReason: 0,
        calibLeanUpX10: 0,
        calibLeanLoX10: 0,
        selectedModelPath: null,
        selectedModelName: null,
        modelLoaded: false,
        aiStreamText: '',
        aiError: null,
        aiNotice: null,
      });
      await get().refreshAnalytics(toLocalDateKey());
    },

    setThemePreference: async (pref) => {
      useThemePreferenceStore.getState().setPreference(pref);
      await setSetting(SETTINGS_KEYS.THEME_PREFERENCE, pref);
    },

    setAlertsEnabled: async (enabled) => {
      await setSetting(
        SETTINGS_KEYS.ALERTS_ENABLED,
        enabled ? 'true' : 'false'
      );
      set({ alertsEnabled: enabled });
    },

    requestNotifications: async () => {
      const granted = await requestNotificationPermission();
      set({ notificationsGranted: granted });
      return granted;
    },

    markAlertsRead: async (dateKey) => {
      await telemetryEngine.flushBatchNow(true);
      await acknowledgeAlerts(dateKey);
      const targetDate = dateKey ?? get().selectedDateKey;
      const [recentAlerts, selectedDayAlerts] = await Promise.all([
        getAlertEvents(undefined, 200),
        getAlertEvents(targetDate, 200),
      ]);
      set({ recentAlerts, selectedDayAlerts });
    },

    importLocalModel: async () => {
      set({ aiError: null });
      try {
        const imported = await llamaService.pickAndImportModel();
        if (!imported) {
          return;
        }
        const models = llamaService.listLocalModels();
        set({ localModels: models });
        await get().loadSelectedModel(imported);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Could not import .gguf model.';
        set({ aiError: msg });
      }
    },

    loadSelectedModel: async (model) => {
      set({
        aiError: null,
        aiNotice: null,
        modelLoading: true,
        modelLoadProgress: 0,
        selectedModelPath: model.uri,
        selectedModelName: model.name,
      });
      try {
        await llamaService.loadModel(model.uri, (progress) => {
          set({ modelLoadProgress: progress });
        });
        await Promise.all([
          setSetting(SETTINGS_KEYS.LLAMA_MODEL_PATH, model.uri),
          setSetting(SETTINGS_KEYS.LLAMA_MODEL_NAME, model.name),
        ]);
        set({
          modelLoading: false,
          modelLoadProgress: 100,
          modelLoaded: true,
        });
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Failed to initialize Llama model.';
        set({
          modelLoading: false,
          modelLoaded: false,
          aiError: `${msg} Rule-based fallback advice remains available.`,
        });
      }
    },

    unloadModel: async () => {
      await llamaService.unload();
      set({ modelLoaded: false });
    },

    generateDailyAdvice: async (overrideDateKey) => {
      const state = get();
      const dateKey = overrideDateKey ?? state.selectedDateKey;

      set({
        aiGenerating: true,
        aiStreamText: '',
        aiError: null,
        aiNotice: null,
      });

      try {
        await telemetryEngine.flushBatchNow(false);
        const [summary, alerts, hourly] = await Promise.all([
          getDailySummary(dateKey),
          getAlertEvents(dateKey, 200),
          getDailyHourlyStats(dateKey),
        ]);

        if (!summary.hasData || !hasEnoughDataForAdvice(summary.metrics)) {
          set({
            aiGenerating: false,
            aiStreamText: 'Not enough data yet',
            aiNotice: 'Not enough data yet',
          });
          return;
        }

        const inputJson = buildDailyAdviceInputJson(summary, alerts, hourly);
        const fallbackText = buildFallbackDailyAdvice(inputJson);

        let finalText = fallbackText;
        let usedModelName = 'Rule-Based Fallback';
        let notice: string | null = null;

        if (llamaService.isLoaded()) {
          try {
            const messages = buildDailyAdviceMessages(inputJson);
            const result = await llamaService.generate(messages, (partial) => {
              set({ aiStreamText: partial });
            });
            const check = validateAdviceNumbers(result.text, inputJson);
            if (result.text.length > 0 && check.valid) {
              finalText = result.text;
              usedModelName = state.selectedModelName ?? 'Local GGUF';
            } else {
              notice =
                check.invalidNumbers.length > 0
                  ? `Llama output rejected (ungrounded numbers: ${check.invalidNumbers.slice(0, 4).join(', ')}); used verified rule-based fallback.`
                  : 'Llama returned empty output; used rule-based fallback.';
            }
          } catch (llamaErr) {
            const errMsg =
              llamaErr instanceof Error ? llamaErr.message : 'inference error';
            notice = `Llama failed (${errMsg}); used rule-based fallback.`;
          }
        } else {
          notice =
            'No GGUF model loaded — generated verified 4-part rule-based advice.';
        }

        const saved = await saveAiAdvice({
          scope: 'daily',
          periodKey: dateKey,
          modelName: usedModelName,
          promptSummary: summarizeDailyMetrics(summary),
          adviceText: finalText,
          createdAtMs: Date.now(),
        });
        set((prev) => ({
          aiGenerating: false,
          aiStreamText: finalText,
          aiNotice: notice,
          adviceHistory: [saved, ...prev.adviceHistory],
        }));
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Daily advice generation failed.';
        set({ aiGenerating: false, aiError: msg });
      }
    },

    generateWeeklyAdvice: async (anchorDateKey) => {
      const state = get();
      set({
        aiGenerating: true,
        aiStreamText: '',
        aiError: null,
        aiNotice: null,
      });
      try {
        await telemetryEngine.flushBatchNow(false);
        const anchor = anchorDateKey ?? state.selectedDateKey;
        const weekKeys = getWeekWindowForDate(anchor);
        const prevAnchor = shiftDateKey(weekKeys[0] ?? anchor, -1);
        const prevWeekKeys = getWeekWindowForDate(prevAnchor);
        const [days, prevDays] = await Promise.all([
          getRangeSummaries(weekKeys),
          getRangeSummaries(prevWeekKeys),
        ]);
        const active = days.filter(
          (d) => d.hasData && hasEnoughDataForAdvice(d.metrics)
        );
        if (active.length === 0) {
          set({
            aiGenerating: false,
            aiStreamText: 'Not enough data yet',
            aiNotice: 'Not enough data yet',
          });
          return;
        }

        let curUp = 0;
        let curWork = 0;
        for (const d of days) {
          curUp += d.metrics.correctPosture;
          curWork += d.metrics.workTime;
        }
        let prevUp = 0;
        let prevWork = 0;
        for (const d of prevDays) {
          prevUp += d.metrics.correctPosture;
          prevWork += d.metrics.workTime;
        }
        const curAvg = curWork > 0 ? (100 * curUp) / curWork : 0;
        const delta = prevWork > 0 ? curAvg - (100 * prevUp) / prevWork : 0;

        const inputJson = buildWeeklyAdviceInputJson(days, delta);
        const fallbackText = buildFallbackWeeklyAdvice(inputJson);

        let finalText = fallbackText;
        let usedModelName = 'Rule-Based Fallback';
        let notice: string | null = null;

        if (llamaService.isLoaded()) {
          try {
            const messages = buildWeeklyAdviceMessages(inputJson);
            const result = await llamaService.generate(messages, (partial) => {
              set({ aiStreamText: partial });
            });
            const check = validateAdviceNumbers(result.text, inputJson);
            if (result.text.length > 0 && check.valid) {
              finalText = result.text;
              usedModelName = state.selectedModelName ?? 'Local GGUF';
            } else {
              notice =
                check.invalidNumbers.length > 0
                  ? `Llama output rejected (ungrounded numbers: ${check.invalidNumbers.slice(0, 4).join(', ')}); used verified rule-based fallback.`
                  : 'Llama returned empty output; used rule-based fallback.';
            }
          } catch (llamaErr) {
            const errMsg =
              llamaErr instanceof Error ? llamaErr.message : 'inference error';
            notice = `Llama failed (${errMsg}); used rule-based fallback.`;
          }
        } else {
          notice =
            'No GGUF model loaded — generated verified 4-part rule-based weekly advice.';
        }

        const periodKey = weekKeys[0] ?? anchor;
        const saved = await saveAiAdvice({
          scope: 'weekly',
          periodKey,
          modelName: usedModelName,
          promptSummary: summarizeWeeklyMetrics(days),
          adviceText: finalText,
          createdAtMs: Date.now(),
        });
        set((prev) => ({
          aiGenerating: false,
          aiStreamText: finalText,
          aiNotice: notice,
          adviceHistory: [saved, ...prev.adviceHistory],
        }));
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Weekly advice generation failed.';
        set({ aiGenerating: false, aiError: msg });
      }
    },

    stopAiGeneration: async () => {
      await llamaService.stop();
      set({ aiGenerating: false });
    },
  };
});
