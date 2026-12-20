import notifee, {
  AndroidForegroundServiceType,
  AndroidImportance,
  AuthorizationStatus,
} from '@notifee/react-native';
import { Platform } from 'react-native';
import { POSTURE_LABELS, type PostureCode } from '@/ble/protocol';
import { formatAwayAlertSummary } from './notificationPolicy';

const ALERT_CHANNEL_ID = 'trunkguard-alerts';
const MONITOR_CHANNEL_ID = 'trunkguard-monitor';
const FG_NOTIFICATION_ID = 'trunkguard-fg-service';

let channelsReady = false;
let fgRegistered = false;
let fgActive = false;

/** Registers the Notifee Android foreground service runner once at startup. */
export function registerForegroundServiceRunner(): void {
  if (fgRegistered || Platform.OS !== 'android') {
    return;
  }
  fgRegistered = true;
  try {
    notifee.registerForegroundService(() => new Promise<void>(() => {}));
  } catch {
    // Safe fallback if native module is unavailable in test environment
  }
}

async function ensureChannels(): Promise<void> {
  if (channelsReady || Platform.OS !== 'android') {
    return;
  }
  await notifee.createChannel({
    id: ALERT_CHANNEL_ID,
    name: 'Posture Alerts',
    description: 'Notifications when TrunkGuard detects sustained lean posture',
    importance: AndroidImportance.HIGH,
    vibration: true,
  });
  await notifee.createChannel({
    id: MONITOR_CHANNEL_ID,
    name: 'Belt Monitoring Service',
    description: 'Persistent status while TrunkGuard telemetry is active',
    importance: AndroidImportance.LOW,
  });
  channelsReady = true;
}

/** Requests OS notification permission and returns whether notifications are allowed. */
export async function requestNotificationPermission(): Promise<boolean> {
  try {
    const settings = await notifee.requestPermission();
    return (
      settings.authorizationStatus === AuthorizationStatus.AUTHORIZED ||
      settings.authorizationStatus === AuthorizationStatus.PROVISIONAL
    );
  } catch {
    return false;
  }
}

export async function getNotificationPermissionStatus(): Promise<boolean> {
  try {
    const settings = await notifee.getNotificationSettings();
    return (
      settings.authorizationStatus === AuthorizationStatus.AUTHORIZED ||
      settings.authorizationStatus === AuthorizationStatus.PROVISIONAL
    );
  } catch {
    return false;
  }
}

/** Starts or updates the Android foreground service notification while monitoring posture. */
export async function startMonitoringForegroundService(
  body = 'TrunkGuard is watching your posture'
): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  try {
    registerForegroundServiceRunner();
    await ensureChannels();

    await notifee.displayNotification({
      id: FG_NOTIFICATION_ID,
      title: 'TrunkGuard',
      body,
      android: {
        channelId: MONITOR_CHANNEL_ID,
        asForegroundService: true,
        ongoing: true,
        onlyAlertOnce: true,
        foregroundServiceTypes: [
          AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
        ],
        pressAction: {
          id: 'default',
        },
      },
    });
    fgActive = true;
  } catch {
    // Non-fatal if OS blocks foreground service without permission
  }
}

export async function stopMonitoringForegroundService(): Promise<void> {
  if (Platform.OS !== 'android' || !fgActive) {
    return;
  }
  fgActive = false;
  try {
    await notifee.stopForegroundService();
  } catch {
    // Ignore if already stopped
  }
}

/** Displays a local posture lean alert notification via Notifee. */
export async function showPostureAlertNotification(
  posture: PostureCode,
  flexDeg: number,
  latDeg: number
): Promise<void> {
  try {
    await ensureChannels();
    const label = POSTURE_LABELS[posture] ?? 'Posture Lean';
    const adviceHint =
      posture === 0
        ? 'Lift your chest and bring your ears back over your shoulders.'
        : posture === 1
          ? 'Level both shoulders and shift weight back to center.'
          : posture === 3
            ? 'Level both shoulders and avoid leaning right on the armrest.'
            : 'Bring your upper back upright against a neutral support.';

    await notifee.displayNotification({
      title: `${label} Alert`,
      body: `Trunk ${flexDeg}° / Side ${latDeg}° — ${adviceHint}`,
      android: {
        channelId: ALERT_CHANNEL_ID,
        importance: AndroidImportance.HIGH,
        pressAction: {
          id: 'default',
        },
      },
    });
  } catch {
    // Non-fatal if notifications are disabled
  }
}

/** Displays a single summary notification for alerts accumulated while disconnected/away. */
export async function showAwayAlertsSummaryNotification(
  count: number
): Promise<void> {
  if (count <= 0) {
    return;
  }
  try {
    await ensureChannels();
    await notifee.displayNotification({
      title: 'TrunkGuard Reconnected',
      body: formatAwayAlertSummary(count),
      android: {
        channelId: ALERT_CHANNEL_ID,
        importance: AndroidImportance.HIGH,
        pressAction: {
          id: 'default',
        },
      },
    });
  } catch {
    // Non-fatal if notifications are disabled
  }
}
