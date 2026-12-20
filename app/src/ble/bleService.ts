import {
  Linking,
  NativeModules,
  PermissionsAndroid,
  Platform,
} from 'react-native';
import {
  BleManager,
  ScanCallbackType,
  ScanMode,
  State as BleAdapterState,
  type Device,
  type ScanOptions,
  type Subscription,
} from 'react-native-ble-plx';
import { decodeBase64, encodeBase64 } from '@/utils/base64';
import {
  COMMAND_CAL,
  COMMAND_CANCEL,
  COMMAND_RECAL,
  evaluateDiscoveredBleDevice,
  LineChunkAssembler,
  NUS_RX_CHAR_UUID,
  NUS_SERVICE_UUID,
  NUS_TX_CHAR_UUID,
} from './protocol';

export const BLE_SCAN_DURATION_MS = 15000;
export const RECONNECT_BACKOFF_MS = [1000, 2000, 5000, 10000] as const;

export type BleSettingsActionType =
  | 'none'
  | 'app_settings'
  | 'bluetooth_settings'
  | 'location_settings'
  | 'battery_settings';

export interface BlePreflightResult {
  ok: boolean;
  kind:
    | 'ok'
    | 'permission_denied'
    | 'bluetooth_off'
    | 'location_off'
    | 'unsupported';
  reason: string | null;
  actionType: BleSettingsActionType;
  buttonLabel: string | null;
}

export interface DiscoveredBleDevice {
  id: string;
  name: string;
  localName: string | null;
  rssi: number | null;
  serviceUUIDs: string[];
  matchesBelt: boolean;
  matchReason: string | null;
}

export interface BleScanStats {
  devicesSeenCount: number;
  matchedCount: number;
  rejectedCount: number;
}

export interface BleConnectResult {
  device: Device;
  resolvedName: string;
  rxAvailable: boolean;
}

export interface BleCallbacks {
  onLine: (line: string) => void;
  onDisconnected?: (reason?: string) => void;
  onError?: (message: string) => void;
  onLog?: (message: string) => void;
}

export interface BleScanCallbacks {
  onDeviceFound?: (device: DiscoveredBleDevice) => void;
  onScanStats?: (stats: BleScanStats) => void;
  onLog?: (message: string) => void;
  onPreflightFailed?: (preflight: BlePreflightResult) => void;
  onScanFinished?: (reason: 'timeout' | 'stopped' | 'error') => void;
  onError?: (message: string) => void;
}

interface TrunkGuardBleHelpersNative {
  isLocationEnabled?: () => Promise<boolean>;
  openBluetoothSettings?: () => Promise<boolean>;
  openLocationSettings?: () => Promise<boolean>;
  openAppSettings?: () => Promise<boolean>;
  openBatterySettings?: () => Promise<boolean>;
}

function getAndroidSdkVersion(): number {
  if (Platform.OS !== 'android') {
    return 0;
  }
  return typeof Platform.Version === 'number'
    ? Platform.Version
    : Number.parseInt(String(Platform.Version), 10) || 0;
}

function getBleHelpersModule(): TrunkGuardBleHelpersNative | undefined {
  return NativeModules.TrunkGuardBleHelpers as
    | TrunkGuardBleHelpersNative
    | undefined;
}

function formatBleError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object') {
    const rec = err as {
      message?: string;
      reason?: string | null;
      errorCode?: number | string;
    };
    const parts: string[] = [];
    if (rec.message) parts.push(rec.message);
    if (rec.reason && rec.reason !== rec.message) parts.push(rec.reason);
    if (rec.errorCode !== undefined) parts.push(`code=${rec.errorCode}`);
    if (parts.length > 0) {
      return parts.join(' · ');
    }
  }
  return err instanceof Error ? err.message : fallback;
}

class TrunkGuardBleService {
  private manager: BleManager | null = null;
  private connectedDevice: Device | null = null;
  private notifySub: Subscription | null = null;
  private disconnectSub: Subscription | null = null;
  private scanTimer: ReturnType<typeof setTimeout> | null = null;
  private scanActive = false;
  private scanGeneration = 0;
  private connectGeneration = 0;
  private activeScanOnFinished:
    | ((reason: 'timeout' | 'stopped' | 'error') => void)
    | null = null;
  private adapterStateSub: Subscription | null = null;
  private rxServiceUuid: string | null = null;
  private rxCharUuid: string | null = null;
  private rxWritableWithResponse = false;
  private rxWritableWithoutResponse = false;
  private rxAvailable = false;
  private assembler = new LineChunkAssembler();

  subscribeAdapterPoweredOn(onPoweredOn: () => void): () => void {
    this.adapterStateSub?.remove();
    const manager = this.getManager();
    let prev: BleAdapterState | null = null;
    this.adapterStateSub = manager.onStateChange((next) => {
      if (next === BleAdapterState.PoweredOn && prev !== BleAdapterState.PoweredOn) {
        onPoweredOn();
      }
      prev = next;
    }, false);
    return () => {
      this.adapterStateSub?.remove();
      this.adapterStateSub = null;
    };
  }

  private getManager(): BleManager {
    if (!this.manager) {
      this.manager = new BleManager();
    }
    return this.manager;
  }

  private emitLog(
    message: string,
    onLog?: (entry: string) => void,
    level: 'info' | 'warn' = 'info'
  ): void {
    const formatted = `[TrunkGuard][BLE] ${message}`;
    if (level === 'warn') {
      console.warn(formatted);
    } else {
      console.info(formatted);
    }
    onLog?.(message);
  }

  async openSettingsAction(actionType: BleSettingsActionType): Promise<void> {
    const helpers = getBleHelpersModule();
    try {
      if (actionType === 'bluetooth_settings') {
        if (helpers?.openBluetoothSettings) {
          await helpers.openBluetoothSettings();
          return;
        }
        if (Platform.OS === 'android') {
          await Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS');
          return;
        }
      } else if (actionType === 'location_settings') {
        if (helpers?.openLocationSettings) {
          await helpers.openLocationSettings();
          return;
        }
        if (Platform.OS === 'android') {
          await Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS');
          return;
        }
      } else if (actionType === 'app_settings') {
        if (helpers?.openAppSettings) {
          await helpers.openAppSettings();
          return;
        }
      } else if (actionType === 'battery_settings') {
        if (helpers?.openBatterySettings) {
          await helpers.openBatterySettings();
          return;
        }
        if (Platform.OS === 'android') {
          await Linking.sendIntent(
            'android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS'
          );
          return;
        }
      }
      await Linking.openSettings();
    } catch {
      await Linking.openSettings().catch(() => {});
    }
  }

  /**
   * Checks runtime BLE/Location permissions, Location Services (Android <= 11),
   * and Bluetooth adapter state, returning actionable diagnostics if blocked.
   */
  async preflightBle(requestIfMissing = true): Promise<BlePreflightResult> {
    if (Platform.OS !== 'android') {
      const state = await this.getSettledAdapterState();
      if (state !== BleAdapterState.PoweredOn) {
        return {
          ok: false,
          kind: 'bluetooth_off',
          reason: `Bluetooth adapter is ${state}. Turn Bluetooth on to scan for your belt.`,
          actionType: 'bluetooth_settings',
          buttonLabel: 'Open Settings',
        };
      }
      return {
        ok: true,
        kind: 'ok',
        reason: null,
        actionType: 'none',
        buttonLabel: null,
      };
    }

    const sdk = getAndroidSdkVersion();

    if (sdk >= 31) {
      const perms = [
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      ];

      let missing = false;
      const statusMap: Record<string, string> = {};

      if (!requestIfMissing) {
        for (const p of perms) {
          const has = await PermissionsAndroid.check(p);
          statusMap[p] = has
            ? PermissionsAndroid.RESULTS.GRANTED
            : PermissionsAndroid.RESULTS.DENIED;
          if (!has) missing = true;
        }
      } else {
        const res = await PermissionsAndroid.requestMultiple(perms);
        for (const p of perms) {
          statusMap[p] = res[p] ?? PermissionsAndroid.RESULTS.DENIED;
          if (statusMap[p] !== PermissionsAndroid.RESULTS.GRANTED) {
            missing = true;
          }
        }
      }

      if (missing) {
        const deniedLabels: string[] = [];
        let neverAskAgain = false;
        if (
          statusMap[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] !==
          PermissionsAndroid.RESULTS.GRANTED
        ) {
          const st = statusMap[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN];
          deniedLabels.push(
            `BLUETOOTH_SCAN (${st === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? 'permanently denied in system settings' : 'denied'})`
          );
          if (st === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
            neverAskAgain = true;
          }
        }
        if (
          statusMap[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] !==
          PermissionsAndroid.RESULTS.GRANTED
        ) {
          const st = statusMap[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT];
          deniedLabels.push(
            `BLUETOOTH_CONNECT (${st === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? 'permanently denied in system settings' : 'denied'})`
          );
          if (st === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
            neverAskAgain = true;
          }
        }

        const guidance = neverAskAgain
          ? 'Open App Settings -> Permissions -> Nearby devices and allow access.'
          : 'Nearby devices permission was denied.';
        return {
          ok: false,
          kind: 'permission_denied',
          reason: `Missing Android 12+ permission(s): ${deniedLabels.join(', ')}. ${guidance}`,
          actionType: 'app_settings',
          buttonLabel: 'Open App Settings',
        };
      }
    } else {
      const finePerm = PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION;
      let fineStatus: string;
      if (!requestIfMissing) {
        fineStatus = (await PermissionsAndroid.check(finePerm))
          ? PermissionsAndroid.RESULTS.GRANTED
          : PermissionsAndroid.RESULTS.DENIED;
      } else {
        fineStatus = await PermissionsAndroid.request(finePerm);
      }

      if (fineStatus !== PermissionsAndroid.RESULTS.GRANTED) {
        const blocked = fineStatus === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN;
        return {
          ok: false,
          kind: 'permission_denied',
          reason: blocked
            ? 'ACCESS_FINE_LOCATION was permanently denied. Android 11 and below require Location permission for BLE scanning — enable it in App Settings.'
            : 'ACCESS_FINE_LOCATION was denied. Android 11 and below require Location permission for BLE scanning.',
          actionType: 'app_settings',
          buttonLabel: 'Open App Settings',
        };
      }

      const helpers = getBleHelpersModule();
      if (helpers?.isLocationEnabled) {
        try {
          const locationOn = await helpers.isLocationEnabled();
          if (!locationOn) {
            return {
              ok: false,
              kind: 'location_off',
              reason:
                'Location services are turned off. Android 11 and below require system Location to be ON to discover BLE devices.',
              actionType: 'location_settings',
              buttonLabel: 'Open Location Settings',
            };
          }
        } catch {
          // If check fails unexpectedly, let BLE adapter decide and surface any scan error
        }
      }
    }

    const adapterState = await this.getSettledAdapterState();
    if (adapterState === BleAdapterState.Unsupported) {
      return {
        ok: false,
        kind: 'unsupported',
        reason: 'Bluetooth Low Energy is not supported on this device.',
        actionType: 'none',
        buttonLabel: null,
      };
    }
    if (adapterState === BleAdapterState.Unauthorized) {
      return {
        ok: false,
        kind: 'permission_denied',
        reason:
          'Bluetooth permission is unauthorized. Allow Nearby devices / Bluetooth access in App Settings.',
        actionType: 'app_settings',
        buttonLabel: 'Open App Settings',
      };
    }
    if (adapterState !== BleAdapterState.PoweredOn) {
      return {
        ok: false,
        kind: 'bluetooth_off',
        reason: `Bluetooth is turned off (state: ${adapterState}). Turn Bluetooth ON to scan for your belt.`,
        actionType: 'bluetooth_settings',
        buttonLabel: 'Open Bluetooth Settings',
      };
    }

    return {
      ok: true,
      kind: 'ok',
      reason: null,
      actionType: 'none',
      buttonLabel: null,
    };
  }

  private async getSettledAdapterState(): Promise<BleAdapterState> {
    const manager = this.getManager();
    try {
      const current = await manager.state();
      if (
        current !== BleAdapterState.Unknown &&
        current !== BleAdapterState.Resetting
      ) {
        return current;
      }

      return await new Promise<BleAdapterState>((resolve) => {
        let settled = false;
        const finish = (nextState: BleAdapterState) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          sub.remove();
          resolve(nextState);
        };
        const sub = manager.onStateChange((nextState) => {
          if (
            nextState !== BleAdapterState.Unknown &&
            nextState !== BleAdapterState.Resetting
          ) {
            finish(nextState);
          }
        }, true);
        const timer = setTimeout(() => {
          finish(current);
        }, 1200);
      });
    } catch {
      return BleAdapterState.Unknown;
    }
  }

  async startScan(
    callbacks: BleScanCallbacks,
    durationMs = BLE_SCAN_DURATION_MS
  ): Promise<void> {
    const preflight = await this.preflightBle(true);
    if (!preflight.ok) {
      const msg = preflight.reason || 'Cannot start BLE scan.';
      this.emitLog(`scan blocked: ${msg}`, callbacks.onLog, 'warn');
      callbacks.onPreflightFailed?.(preflight);
      callbacks.onError?.(msg);
      return;
    }

    // Stop any previous scan cleanly before starting a new one.
    await this.stopScan('stopped');

    const myGen = ++this.scanGeneration;
    this.scanActive = true;
    this.activeScanOnFinished = callbacks.onScanFinished ?? null;

    const manager = this.getManager();
    const sdk = getAndroidSdkVersion();
    const scanOptions: ScanOptions = {
      allowDuplicates: true,
      scanMode: ScanMode.LowLatency,
      callbackType: ScanCallbackType.AllMatches,
      ...(Platform.OS === 'android' && sdk >= 26 ? { legacyScan: false } : {}),
    };

    const seenById = new Map<
      string,
      {
        signature: string;
        matched: boolean;
        emittedName: string;
        rssi: number | null;
      }
    >();

    const reportStats = () => {
      let matchedCount = 0;
      let rejectedCount = 0;
      for (const entry of seenById.values()) {
        if (entry.matched) matchedCount += 1;
        else rejectedCount += 1;
      }
      callbacks.onScanStats?.({
        devicesSeenCount: seenById.size,
        matchedCount,
        rejectedCount,
      });
    };

    this.emitLog(
      `scan started (UUID filter=none, duration=${Math.round(durationMs / 1000)}s, LowLatency, AllMatches)`,
      callbacks.onLog
    );
    reportStats();

    try {
      await manager.startDeviceScan(null, scanOptions, (error, device) => {
        if (myGen !== this.scanGeneration || !this.scanActive) {
          return;
        }
        if (error) {
          const msg = formatBleError(error, 'BLE scan failed');
          this.emitLog(`scan error: ${msg}`, callbacks.onLog, 'warn');
          callbacks.onError?.(msg);
          void this.stopScan('error');
          return;
        }
        if (!device) {
          return;
        }

        const evaluation = evaluateDiscoveredBleDevice({
          id: device.id,
          name: device.name,
          localName: device.localName,
          serviceUUIDs: device.serviceUUIDs,
        });

        const uuids = (device.serviceUUIDs ?? []).filter(
          (u): u is string => typeof u === 'string'
        );
        const signature = `${evaluation.matchesBelt ? 'M' : 'R'}|${device.name ?? ''}|${device.localName ?? ''}|${uuids.join(',')}`;
        const prev = seenById.get(device.id);
        const signatureChanged = !prev || prev.signature !== signature;
        const rssiDelta =
          prev && prev.rssi !== null && device.rssi !== null
            ? Math.abs(prev.rssi - device.rssi)
            : 99;

        seenById.set(device.id, {
          signature,
          matched: evaluation.matchesBelt,
          emittedName: evaluation.displayName,
          rssi: device.rssi ?? prev?.rssi ?? null,
        });

        if (signatureChanged) {
          if (evaluation.matchesBelt) {
            this.emitLog(
              `accepted ${device.id} (${evaluation.displayName}, rssi=${device.rssi ?? 'n/a'}): ${evaluation.matchReason}`,
              callbacks.onLog
            );
          } else {
            this.emitLog(
              `rejected ${device.id} (rssi=${device.rssi ?? 'n/a'}): ${evaluation.rejectReason}`,
              callbacks.onLog
            );
          }
          reportStats();
        }

        // Emit matched belts AND every named BLE device (for "Show all nearby devices").
        // Also emit again when scan response enriches name/localName or RSSI changes noticeably.
        if (
          (evaluation.matchesBelt || evaluation.isNamed) &&
          (signatureChanged || rssiDelta >= 4)
        ) {
          callbacks.onDeviceFound?.({
            id: device.id,
            name: evaluation.displayName,
            localName: device.localName ?? null,
            rssi: device.rssi ?? null,
            serviceUUIDs: uuids,
            matchesBelt: evaluation.matchesBelt,
            matchReason: evaluation.matchReason,
          });
        }
      });
    } catch (err) {
      if (myGen === this.scanGeneration) {
        const msg = formatBleError(err, 'Failed to start BLE scan.');
        this.emitLog(`scan start failed: ${msg}`, callbacks.onLog, 'warn');
        callbacks.onError?.(msg);
        await this.stopScan('error');
      }
      return;
    }

    if (myGen !== this.scanGeneration) {
      return;
    }

    this.scanTimer = setTimeout(() => {
      if (myGen === this.scanGeneration && this.scanActive) {
        this.emitLog(
          `scan finished after ${Math.round(durationMs / 1000)}s (${seenById.size} devices seen)`,
          callbacks.onLog
        );
        void this.stopScan('timeout');
      }
    }, durationMs);
  }

  async stopScan(reason: 'timeout' | 'stopped' | 'error' = 'stopped'): Promise<void> {
    this.scanGeneration += 1;
    if (this.scanTimer) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    const wasActive = this.scanActive;
    const onFinished = this.activeScanOnFinished;
    this.scanActive = false;
    this.activeScanOnFinished = null;

    if (this.manager) {
      try {
        await this.manager.stopDeviceScan();
      } catch {
        // Ignore stopDeviceScan errors when no scan is active
      }
      if (wasActive) {
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
    }

    if (wasActive) {
      onFinished?.(reason);
    }
  }

  /**
   * Auto-scans (no UUID filter) and connects to savedDeviceId if found (preferring it
   * for the first 3s when configured), or to the first matching TrunkGuard / NUS device.
   */
  async autoConnectAnyBelt(
    savedDeviceId: string | null,
    callbacks: BleCallbacks,
    options?: {
      requestPermissions?: boolean;
      scanWindowMs?: number;
      onDeviceFound?: (dev: DiscoveredBleDevice) => void;
      onScanStats?: (stats: BleScanStats) => void;
      onPreflightFailed?: (preflight: BlePreflightResult) => void;
      shouldAbort?: () => boolean;
    }
  ): Promise<BleConnectResult | null> {
    const preflight = await this.preflightBle(
      options?.requestPermissions ?? true
    );
    if (!preflight.ok) {
      const msg =
        preflight.reason ||
        'Auto-connect blocked until BLE permissions/adapter are ready.';
      this.emitLog(`auto-connect blocked: ${msg}`, callbacks.onLog, 'warn');
      options?.onPreflightFailed?.(preflight);
      callbacks.onError?.(msg);
      return null;
    }

    if (options?.shouldAbort?.()) {
      return null;
    }

    await this.stopScan('stopped');

    const scanWindowMs = options?.scanWindowMs ?? BLE_SCAN_DURATION_MS;
    const myGen = ++this.scanGeneration;
    this.scanActive = true;

    this.emitLog(
      `scan started (auto-connect, target=${savedDeviceId ?? 'first TrunkGuard/NUS'}, duration=${Math.round(scanWindowMs / 1000)}s)`,
      callbacks.onLog
    );

    const seenById = new Map<
      string,
      {
        signature: string;
        matched: boolean;
      }
    >();

    const reportStats = () => {
      let matchedCount = 0;
      let rejectedCount = 0;
      for (const entry of seenById.values()) {
        if (entry.matched) matchedCount += 1;
        else rejectedCount += 1;
      }
      options?.onScanStats?.({
        devicesSeenCount: seenById.size,
        matchedCount,
        rejectedCount,
      });
    };

    reportStats();

    const chosenId = await new Promise<string | null>((resolve) => {
      let settled = false;
      let fallbackCandidateId: string | null = null;
      let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

      const finish = (id: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(scanDeadlineTimer);
        if (fallbackTimer) clearTimeout(fallbackTimer);
        resolve(id);
      };

      const sdk = getAndroidSdkVersion();
      const scanOptions: ScanOptions = {
        allowDuplicates: true,
        scanMode: ScanMode.LowLatency,
        callbackType: ScanCallbackType.AllMatches,
        ...(Platform.OS === 'android' && sdk >= 26 ? { legacyScan: false } : {}),
      };

      this.getManager()
        .startDeviceScan(null, scanOptions, (err, device) => {
          if (settled || myGen !== this.scanGeneration || options?.shouldAbort?.()) {
            finish(null);
            return;
          }
          if (err) {
            const msg = formatBleError(err, 'BLE auto-scan failed');
            this.emitLog(`scan error: ${msg}`, callbacks.onLog, 'warn');
            callbacks.onError?.(msg);
            finish(null);
            return;
          }
          if (!device) {
            return;
          }

          const evaluation = evaluateDiscoveredBleDevice({
            id: device.id,
            name: device.name,
            localName: device.localName,
            serviceUUIDs: device.serviceUUIDs,
          });
          const uuids = (device.serviceUUIDs ?? []).filter(
            (u): u is string => typeof u === 'string'
          );
          const sig = `${evaluation.matchesBelt ? 'M' : 'R'}|${device.name ?? ''}|${device.localName ?? ''}|${uuids.join(',')}`;
          const prev = seenById.get(device.id);
          const changed = !prev || prev.signature !== sig;
          seenById.set(device.id, { signature: sig, matched: evaluation.matchesBelt });

          if (changed) {
            if (evaluation.matchesBelt) {
              this.emitLog(
                `accepted ${device.id} (${evaluation.displayName}, rssi=${device.rssi ?? 'n/a'}): ${evaluation.matchReason}`,
                callbacks.onLog
              );
            } else {
              this.emitLog(
                `rejected ${device.id} (rssi=${device.rssi ?? 'n/a'}): ${evaluation.rejectReason}`,
                callbacks.onLog
              );
            }
            reportStats();
          }

          if (evaluation.matchesBelt || evaluation.isNamed) {
            options?.onDeviceFound?.({
              id: device.id,
              name: evaluation.displayName,
              localName: device.localName ?? null,
              rssi: device.rssi ?? null,
              serviceUUIDs: uuids,
              matchesBelt: evaluation.matchesBelt,
              matchReason: evaluation.matchReason,
            });
          }

          if (savedDeviceId && device.id === savedDeviceId) {
            this.emitLog(
              `matched saved belt ${device.id} (${evaluation.displayName || 'unnamed'})`,
              callbacks.onLog
            );
            finish(device.id);
            return;
          }

          if (evaluation.matchesBelt) {
            if (!savedDeviceId) {
              finish(device.id);
              return;
            }
            if (!fallbackCandidateId) {
              fallbackCandidateId = device.id;
              fallbackTimer = setTimeout(() => {
                if (!settled && fallbackCandidateId) {
                  finish(fallbackCandidateId);
                }
              }, 3000);
            }
          }
        })
        .catch((err) => {
          const msg = formatBleError(err, 'Failed to start BLE scan');
          this.emitLog(`scan start failed: ${msg}`, callbacks.onLog, 'warn');
          callbacks.onError?.(msg);
          finish(null);
        });

      const scanDeadlineTimer = setTimeout(() => {
        if (!settled && fallbackCandidateId) {
          finish(fallbackCandidateId);
        } else {
          finish(null);
        }
      }, scanWindowMs);
    });

    await this.stopScan(chosenId ? 'stopped' : 'timeout');

    if (!chosenId || options?.shouldAbort?.()) {
      this.emitLog(
        `auto-scan finished (${seenById.size} devices seen, no matching belt selected)`,
        callbacks.onLog,
        'warn'
      );
      return null;
    }

    return this.connect(chosenId, callbacks);
  }

  async connect(
    deviceId: string,
    callbacks: BleCallbacks
  ): Promise<BleConnectResult | null> {
    const preflight = await this.preflightBle(true);
    if (!preflight.ok) {
      const msg = preflight.reason || 'Bluetooth permissions denied.';
      this.emitLog(`connect blocked: ${msg}`, callbacks.onLog, 'warn');
      callbacks.onError?.(msg);
      return null;
    }

    const connectGen = ++this.connectGeneration;
    await this.stopScan('stopped');
    await this.disconnectInternal();

    const manager = this.getManager();
    try {
      this.emitLog(`connecting to ${deviceId}...`, callbacks.onLog);
      const device = await manager.connectToDevice(deviceId, {
        autoConnect: false,
        timeout: 10000,
      });
      if (connectGen !== this.connectGeneration) {
        try {
          await device.cancelConnection();
        } catch {
          // Ignore stale connection attempt
        }
        return null;
      }
      try {
        await device.requestMTU(185);
      } catch {
        // 20-byte default MTU is supported via LineChunkAssembler
      }

      const readyDevice = await device.discoverAllServicesAndCharacteristics();
      if (connectGen !== this.connectGeneration) {
        try {
          await readyDevice.cancelConnection();
        } catch {
          // Ignore stale connection attempt
        }
        return null;
      }
      const services = await readyDevice.services();
      const nusService = services.find(
        (s) => s.uuid.toLowerCase() === NUS_SERVICE_UUID.toLowerCase()
      );

      if (!nusService) {
        const foundList = services.map((s) => s.uuid).join(', ') || 'none';
        const msg = `Nordic UART Service (${NUS_SERVICE_UUID}) not found on ${readyDevice.name || deviceId}. Discovered services: [${foundList}]`;
        this.emitLog(msg, callbacks.onLog, 'warn');
        callbacks.onError?.(msg);
        try {
          await readyDevice.cancelConnection();
        } catch {
          // Ignore
        }
        return null;
      }

      const chars = await nusService.characteristics();
      const txChar = chars.find(
        (c) => c.uuid.toLowerCase() === NUS_TX_CHAR_UUID.toLowerCase()
      );

      if (!txChar || (!txChar.isNotifiable && !txChar.isIndicatable)) {
        const charList =
          chars
            .map(
              (c) =>
                `${c.uuid}(N:${c.isNotifiable ? 1 : 0}/W:${c.isWritableWithResponse || c.isWritableWithoutResponse ? 1 : 0})`
            )
            .join(', ') || 'none';
        const msg = !txChar
          ? `NUS TX notify characteristic (${NUS_TX_CHAR_UUID}) not found. Characteristics: [${charList}]`
          : `NUS TX characteristic (${NUS_TX_CHAR_UUID}) is neither notifiable nor indicatable.`;
        this.emitLog(msg, callbacks.onLog, 'warn');
        callbacks.onError?.(msg);
        try {
          await readyDevice.cancelConnection();
        } catch {
          // Ignore
        }
        return null;
      }

      const rxChar = chars.find(
        (c) =>
          c.uuid.toLowerCase() === NUS_RX_CHAR_UUID.toLowerCase() &&
          (c.isWritableWithResponse || c.isWritableWithoutResponse)
      );

      this.connectedDevice = readyDevice;
      this.rxServiceUuid = nusService.uuid;
      this.rxCharUuid = rxChar ? rxChar.uuid : null;
      this.rxWritableWithResponse = Boolean(rxChar?.isWritableWithResponse);
      this.rxWritableWithoutResponse = Boolean(
        rxChar?.isWritableWithoutResponse
      );
      this.rxAvailable = Boolean(rxChar);
      this.assembler.reset();

      if (!this.rxAvailable) {
        this.emitLog(
          `connected to ${readyDevice.name || deviceId} (TX notify ready; RX write missing — Recalibrate from phone unavailable)`,
          callbacks.onLog,
          'warn'
        );
      } else {
        this.emitLog(
          `connected to ${readyDevice.name || deviceId} (TX notify + RX write ready)`,
          callbacks.onLog
        );
      }

      this.disconnectSub = readyDevice.onDisconnected((err) => {
        if (
          connectGen !== this.connectGeneration ||
          this.connectedDevice?.id !== readyDevice.id
        ) {
          return;
        }
        const reason = err ? formatBleError(err, 'link lost') : undefined;
        this.emitLog(
          `disconnected from ${readyDevice.id}${reason ? `: ${reason}` : ''}`,
          callbacks.onLog,
          err ? 'warn' : 'info'
        );
        this.cleanupSubscriptions();
        this.clearConnectionState();
        callbacks.onDisconnected?.(reason);
      });

      this.notifySub = readyDevice.monitorCharacteristicForService(
        nusService.uuid,
        txChar.uuid,
        (error, characteristic) => {
          if (
            connectGen !== this.connectGeneration ||
            this.connectedDevice?.id !== readyDevice.id
          ) {
            return;
          }
          if (error) {
            const msg = formatBleError(error, 'BLE notify error');
            this.emitLog(`notify error: ${msg}`, callbacks.onLog, 'warn');
            callbacks.onError?.(msg);
            return;
          }
          if (!characteristic?.value) {
            return;
          }
          const chunk = decodeBase64(characteristic.value);
          const lines = this.assembler.pushChunk(chunk);
          for (const line of lines) {
            callbacks.onLine(line);
          }
        }
      );

      const resolvedName =
        readyDevice.name?.trim() ||
        readyDevice.localName?.trim() ||
        'TrunkGuard (NUS)';

      return {
        device: readyDevice,
        resolvedName,
        rxAvailable: this.rxAvailable,
      };
    } catch (err) {
      const msg = formatBleError(
        err,
        'Unable to connect to TrunkGuard device.'
      );
      this.emitLog(`connect error: ${msg}`, callbacks.onLog, 'warn');
      callbacks.onError?.(msg);
      await this.disconnect();
      return null;
    }
  }

  /** Writes a newline-terminated ASCII command to the belt RX characteristic. */
  async sendCommand(command: string): Promise<boolean> {
    if (!this.connectedDevice || !this.rxAvailable || !this.rxCharUuid) {
      return false;
    }
    const line = command.endsWith('\n') ? command : `${command}\n`;
    const serviceUuid = this.rxServiceUuid ?? NUS_SERVICE_UUID;
    const charUuid = this.rxCharUuid ?? NUS_RX_CHAR_UUID;
    const payload = encodeBase64(line);

    if (this.rxWritableWithResponse) {
      try {
        await this.connectedDevice.writeCharacteristicWithResponseForService(
          serviceUuid,
          charUuid,
          payload
        );
        return true;
      } catch {
        // Fallback to without-response if supported
      }
    }

    if (this.rxWritableWithoutResponse || !this.rxWritableWithResponse) {
      try {
        await this.connectedDevice.writeCharacteristicWithoutResponseForService(
          serviceUuid,
          charUuid,
          payload
        );
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  /** Sends "CAL\n" to the BLE RX characteristic to start calibration. */
  async sendCalibrationStart(): Promise<boolean> {
    return this.sendCommand(COMMAND_CAL);
  }

  /** Sends "CANCEL\n" to the BLE RX characteristic to stop calibration in progress. */
  async sendCalibrationCancel(): Promise<boolean> {
    return this.sendCommand(COMMAND_CANCEL);
  }

  /** Sends "RECAL\n" (alias of CAL) to the BLE RX characteristic. */
  async sendRecalibrate(): Promise<boolean> {
    return this.sendCommand(COMMAND_RECAL);
  }

  async disconnect(): Promise<void> {
    this.connectGeneration += 1;
    await this.disconnectInternal();
  }

  private async disconnectInternal(): Promise<void> {
    this.cleanupSubscriptions();
    const device = this.connectedDevice;
    this.clearConnectionState();
    if (device) {
      try {
        await device.cancelConnection();
      } catch {
        // Ignore if already disconnected
      }
    }
  }

  isConnected(): boolean {
    return this.connectedDevice !== null;
  }

  hasRxCharacteristic(): boolean {
    return this.rxAvailable;
  }

  private clearConnectionState(): void {
    this.connectedDevice = null;
    this.rxServiceUuid = null;
    this.rxCharUuid = null;
    this.rxWritableWithResponse = false;
    this.rxWritableWithoutResponse = false;
    this.rxAvailable = false;
  }

  private cleanupSubscriptions(): void {
    this.notifySub?.remove();
    this.notifySub = null;
    this.disconnectSub?.remove();
    this.disconnectSub = null;
    this.assembler.reset();
  }
}

export const bleService = new TrunkGuardBleService();
