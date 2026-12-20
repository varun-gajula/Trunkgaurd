import {
  classifySerialLine,
  computePacketDelta,
  extractAlertFromPacketField,
  type ActivityCode,
  type AlertCode,
  type CalibPacket,
  type CalibRejectReason,
  type CalibStage,
  type DeviceStateCode,
  type PacketAlertEvent,
  type PostureCode,
  type PostureDelta,
  type StatusPacket,
} from './protocol';

export const SERIAL_BUFFER_MAX = 500;
export const UI_PUBLISH_MIN_INTERVAL_MS = 500;
export const ANGLE_REDRAW_THRESHOLD_DEG = 3;
export const DB_BATCH_WRITE_INTERVAL_MS = 10_000;

export type SerialLogKind = 'tgs' | 'tgc' | 'text' | 'error';

export interface SerialLogEntry {
  id: number;
  timestampMs: number;
  timestampText: string;
  rawLine: string;
  kind: SerialLogKind;
  badChecksum: boolean;
  note?: string;
}

export interface LiveUiSnapshot {
  st: DeviceStateCode;
  post: PostureCode;
  act: ActivityCode;
  alert: AlertCode;
  flex: number;
  lat: number;
}

export interface CalibUiSnapshot {
  sid: number;
  stage: CalibStage;
  remainS: number;
  reason: CalibRejectReason;
  leanUpX10: number;
  leanLoX10: number;
}

export interface TelemetryDiagnosticsSnapshot {
  acceptedPackets: number;
  droppedPackets: number;
  seqExpectedCount: number;
  seqLostCount: number;
  lastPacketAtMs: number | null;
  serialLineCount: number;
}

export interface TelemetryEngineCallbacks {
  onLiveUiChange: (snapshot: LiveUiSnapshot | null) => void;
  onCalibUiChange: (snapshot: CalibUiSnapshot | null) => void;
  onPersistBatch: (
    deltas: PostureDelta[],
    alerts: PacketAlertEvent[],
    nextLastPacket: StatusPacket | null
  ) => Promise<void>;
  onMinuteBoundary: (todayDateKey: string) => void;
  onPacketAlert: (alert: PacketAlertEvent) => void;
  onAwaySummary: (count: number) => void;
  getTodayKey: (timestampMs: number) => string;
}

function formatLineTimestamp(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const mmm = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${mmm}`;
}

/**
 * Pure background telemetry processor.
 * - Keeps a 500-line ring buffer of raw lines for Belt Monitor without triggering app-wide React renders.
 * - Stores latest $TGS and $TGC packets in plain memory fields.
 * - Publishes UI snapshots at <= 2 Hz ONLY when displayed posture/state/activity/alert or angle (>= 3 deg) changes.
 * - Batches real st === 1 counter deltas to SQLite every 10 seconds and signals chart refresh only on whole-minute boundaries.
 */
export class TelemetryEngine {
  private callbacks: TelemetryEngineCallbacks | null = null;
  private serialBuffer: SerialLogEntry[] = [];
  private nextLineId = 1;
  private serialListeners = new Set<(entries: SerialLogEntry[]) => void>();
  private serialNotifyTimer: ReturnType<typeof setTimeout> | null = null;

  private latestTgsPacket: StatusPacket | null = null;
  private latestTgcPacket: CalibPacket | null = null;
  private lastValidPacketAtMs: number | null = null;
  private lastAcceptedTgsPacket: StatusPacket | null = null;
  private lastAlertCode: AlertCode = 0;

  private acceptedPackets = 0;
  private droppedPackets = 0;
  private lastSeqSeen: number | null = null;
  private lastSeqSid: number | null = null;
  private seqExpectedCount = 0;
  private seqLostCount = 0;

  private lastPublishedUi: LiveUiSnapshot | null = null;
  private pendingUi: LiveUiSnapshot | null = null;
  private lastUiPublishAtMs = 0;
  private uiPublishTimer: ReturnType<typeof setTimeout> | null = null;

  private lastPublishedCalib: CalibUiSnapshot | null = null;
  private pendingReconnectSummary = false;

  private pendingDeltas: PostureDelta[] = [];
  private pendingAlerts: PacketAlertEvent[] = [];
  private pendingLastPacket: StatusPacket | null = null;
  private dbFlushTimer: ReturnType<typeof setInterval> | null = null;
  private flushInFlight: Promise<void> | null = null;

  // Whole-minute boundary tracking for current day so charts re-render only on new whole minutes
  private trackedDateKey = '';
  private baseDateWornSec = 0;
  private baseDateWorkSec = 0;
  private baseDateAlerts = 0;
  private pendingWornSec = 0;
  private pendingWorkSec = 0;
  private pendingAlertCount = 0;
  private lastReportedWornMin = -1;
  private lastReportedWorkMin = -1;
  private lastReportedAlerts = -1;

  configure(callbacks: TelemetryEngineCallbacks): void {
    this.callbacks = callbacks;
  }

  hydrateFromStorage(params: {
    lastAcceptedPacket: StatusPacket | null;
    todayDateKey: string;
    todayWornSec: number;
    todayWorkSec: number;
    todayAlerts: number;
  }): void {
    this.lastAcceptedTgsPacket = params.lastAcceptedPacket;
    this.trackedDateKey = params.todayDateKey;
    this.baseDateWornSec = params.todayWornSec;
    this.baseDateWorkSec = params.todayWorkSec;
    this.baseDateAlerts = params.todayAlerts;
    this.pendingWornSec = 0;
    this.pendingWorkSec = 0;
    this.pendingAlertCount = 0;
    this.lastReportedWornMin = Math.floor(params.todayWornSec / 60);
    this.lastReportedWorkMin = Math.floor(params.todayWorkSec / 60);
    this.lastReportedAlerts = params.todayAlerts;
  }

  startBatchTimer(): void {
    if (this.dbFlushTimer) {
      return;
    }
    this.dbFlushTimer = setInterval(() => {
      void this.flushBatchNow();
    }, DB_BATCH_WRITE_INTERVAL_MS);
  }

  stopBatchTimer(): void {
    if (this.dbFlushTimer) {
      clearInterval(this.dbFlushTimer);
      this.dbFlushTimer = null;
    }
  }

  markReconnectPending(): void {
    this.pendingReconnectSummary = true;
  }

  clearLiveSessionState(): void {
    if (this.uiPublishTimer) {
      clearTimeout(this.uiPublishTimer);
      this.uiPublishTimer = null;
    }
    this.latestTgsPacket = null;
    this.latestTgcPacket = null;
    this.lastValidPacketAtMs = null;
    this.lastAlertCode = 0;
    this.lastPublishedUi = null;
    this.pendingUi = null;
    this.lastPublishedCalib = null;
    this.callbacks?.onLiveUiChange(null);
    this.callbacks?.onCalibUiChange(null);
  }

  resetAll(): void {
    this.stopBatchTimer();
    this.clearLiveSessionState();
    this.serialBuffer = [];
    this.lastAcceptedTgsPacket = null;
    this.pendingDeltas = [];
    this.pendingAlerts = [];
    this.pendingLastPacket = null;
    this.acceptedPackets = 0;
    this.droppedPackets = 0;
    this.lastSeqSeen = null;
    this.lastSeqSid = null;
    this.seqExpectedCount = 0;
    this.seqLostCount = 0;
    this.trackedDateKey = '';
    this.baseDateWornSec = 0;
    this.baseDateWorkSec = 0;
    this.baseDateAlerts = 0;
    this.pendingWornSec = 0;
    this.pendingWorkSec = 0;
    this.pendingAlertCount = 0;
    this.lastReportedWornMin = -1;
    this.lastReportedWorkMin = -1;
    this.lastReportedAlerts = -1;
    this.emitSerialListeners();
  }

  getLastValidPacketAtMs(): number | null {
    return this.lastValidPacketAtMs;
  }

  getLatestTgsPacket(): StatusPacket | null {
    return this.latestTgsPacket;
  }

  getLatestTgcPacket(): CalibPacket | null {
    return this.latestTgcPacket;
  }

  getDiagnostics(): TelemetryDiagnosticsSnapshot {
    return {
      acceptedPackets: this.acceptedPackets,
      droppedPackets: this.droppedPackets,
      seqExpectedCount: this.seqExpectedCount,
      seqLostCount: this.seqLostCount,
      lastPacketAtMs: this.lastValidPacketAtMs,
      serialLineCount: this.serialBuffer.length,
    };
  }

  getSerialLines(): SerialLogEntry[] {
    return this.serialBuffer;
  }

  clearSerialLines(): void {
    this.serialBuffer = [];
    this.emitSerialListeners();
  }

  subscribeSerialLines(listener: (entries: SerialLogEntry[]) => void): () => void {
    this.serialListeners.add(listener);
    listener([...this.serialBuffer]);
    return () => {
      this.serialListeners.delete(listener);
    };
  }

  appendSerialEntry(
    rawLine: string,
    kind: SerialLogKind,
    badChecksum = false,
    note?: string,
    nowMs = Date.now()
  ): void {
    const entry: SerialLogEntry = {
      id: this.nextLineId++,
      timestampMs: nowMs,
      timestampText: formatLineTimestamp(nowMs),
      rawLine,
      kind,
      badChecksum,
      note,
    };
    this.serialBuffer.push(entry);
    if (this.serialBuffer.length > SERIAL_BUFFER_MAX) {
      this.serialBuffer.shift();
    }
    this.scheduleSerialListeners();
  }

  private scheduleSerialListeners(): void {
    if (this.serialListeners.size === 0 || this.serialNotifyTimer) {
      return;
    }
    this.serialNotifyTimer = setTimeout(() => {
      this.serialNotifyTimer = null;
      this.emitSerialListeners();
    }, 200);
  }

  private emitSerialListeners(): void {
    if (this.serialListeners.size === 0) {
      return;
    }
    const copy = [...this.serialBuffer];
    for (const listener of this.serialListeners) {
      listener(copy);
    }
  }

  /** Processes one raw '\n'-terminated line from the belt BLE TX characteristic. */
  ingestLine(rawLine: string, nowMs: number = Date.now()): void {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      return;
    }

    const classified = classifySerialLine(trimmed, nowMs);
    this.appendSerialEntry(
      classified.rawLine,
      classified.kind,
      classified.badChecksum,
      classified.kind === 'error' ? classified.reason : undefined,
      nowMs
    );

    if (classified.kind === 'text') {
      return;
    }

    if (classified.kind === 'error') {
      this.droppedPackets += 1;
      return;
    }

    if (classified.kind === 'tgc') {
      const calib = classified.calib;
      this.latestTgcPacket = calib;
      this.lastValidPacketAtMs = nowMs;
      this.acceptedPackets += 1;
      this.maybePublishCalib(calib);
      return;
    }

    const packet = classified.packet;
    const prevPacketAt = this.lastValidPacketAtMs;
    this.latestTgsPacket = packet;
    this.lastValidPacketAtMs = nowMs;
    this.acceptedPackets += 1;

    if (
      this.lastSeqSid === packet.sid &&
      this.lastSeqSeen !== null &&
      packet.seq > this.lastSeqSeen
    ) {
      const gap = packet.seq - this.lastSeqSeen;
      this.seqExpectedCount += gap;
      if (gap > 1) {
        this.seqLostCount += gap - 1;
      }
    } else {
      this.seqExpectedCount += 1;
    }
    this.lastSeqSeen = packet.seq;
    this.lastSeqSid = packet.sid;

    // Publish live UI only when posture/state/activity/alert changes or angle moves >= 3 deg
    this.maybeScheduleLiveUi(packet, nowMs);

    const todayKey =
      this.callbacks?.getTodayKey(packet.receivedAt) ??
      new Date(packet.receivedAt).toISOString().slice(0, 10);
    const deltaResult = computePacketDelta(
      packet,
      this.lastAcceptedTgsPacket,
      todayKey
    );

    // Do not write statistics or emit posture alerts while st !== 1
    if (!deltaResult.delta) {
      this.lastAlertCode = packet.alert;
      return;
    }

    this.lastAcceptedTgsPacket = deltaResult.nextLastPacket;
    const delta = deltaResult.delta;

    const packetAlert = extractAlertFromPacketField(
      packet,
      this.lastAlertCode,
      todayKey
    );
    this.lastAlertCode = packet.alert;

    const isAwayGap = prevPacketAt !== null && nowMs - prevPacketAt > 15_000;
    const isReconnectBacklog =
      this.pendingReconnectSummary || isAwayGap || delta.isBacklog;
    this.pendingReconnectSummary = false;

    const awayAlertCount =
      delta.n_fwd + delta.n_left + delta.n_right + delta.n_rec;

    if (
      delta.worn_s > 0 ||
      delta.up_s > 0 ||
      delta.fwd_s > 0 ||
      delta.left_s > 0 ||
      delta.right_s > 0 ||
      delta.rec_s > 0 ||
      delta.move_s > 0 ||
      delta.n_fwd > 0 ||
      delta.n_left > 0 ||
      delta.n_right > 0 ||
      delta.n_rec > 0
    ) {
      this.pendingDeltas.push(delta);
    }
    if (packetAlert) {
      this.pendingAlerts.push(packetAlert);
    }
    if (deltaResult.nextLastPacket) {
      this.pendingLastPacket = deltaResult.nextLastPacket;
    }

    // Track current day whole-minute increments
    if (this.trackedDateKey !== todayKey) {
      this.trackedDateKey = todayKey;
      this.baseDateWornSec = 0;
      this.baseDateWorkSec = 0;
      this.baseDateAlerts = 0;
      this.pendingWornSec = 0;
      this.pendingWorkSec = 0;
      this.pendingAlertCount = 0;
      this.lastReportedWornMin = -1;
      this.lastReportedWorkMin = -1;
      this.lastReportedAlerts = -1;
    }
    this.pendingWornSec += delta.worn_s;
    this.pendingWorkSec +=
      delta.up_s + delta.fwd_s + delta.left_s + delta.right_s + delta.rec_s;
    this.pendingAlertCount +=
      delta.n_fwd + delta.n_left + delta.n_right + delta.n_rec + (packetAlert ? 1 : 0);

    if (isReconnectBacklog && awayAlertCount > 0) {
      this.callbacks?.onAwaySummary(awayAlertCount);
    } else if (packetAlert) {
      this.callbacks?.onPacketAlert(packetAlert);
    }
  }

  private maybePublishCalib(calib: CalibPacket): void {
    const next: CalibUiSnapshot = {
      sid: calib.sid,
      stage: calib.stage,
      remainS: calib.remain_s,
      reason: calib.reason,
      leanUpX10: calib.lean_up_x10,
      leanLoX10: calib.lean_lo_x10,
    };
    const prev = this.lastPublishedCalib;
    if (
      prev &&
      prev.sid === next.sid &&
      prev.stage === next.stage &&
      prev.remainS === next.remainS &&
      prev.reason === next.reason &&
      prev.leanUpX10 === next.leanUpX10 &&
      prev.leanLoX10 === next.leanLoX10
    ) {
      return;
    }
    this.lastPublishedCalib = next;
    this.callbacks?.onCalibUiChange(next);
  }

  private maybeScheduleLiveUi(packet: StatusPacket, nowMs: number): void {
    const candidate: LiveUiSnapshot = {
      st: packet.st,
      post: packet.post,
      act: packet.act,
      alert: packet.alert,
      flex: packet.flex,
      lat: packet.lat,
    };
    const prev = this.lastPublishedUi;

    const changed =
      !prev ||
      prev.st !== candidate.st ||
      prev.post !== candidate.post ||
      prev.act !== candidate.act ||
      prev.alert !== candidate.alert ||
      Math.abs(candidate.flex - prev.flex) >= ANGLE_REDRAW_THRESHOLD_DEG ||
      Math.abs(candidate.lat - prev.lat) >= ANGLE_REDRAW_THRESHOLD_DEG;

    if (!changed) {
      return;
    }

    this.pendingUi = candidate;
    const elapsed = nowMs - this.lastUiPublishAtMs;
    if (elapsed >= UI_PUBLISH_MIN_INTERVAL_MS) {
      this.flushUiPublish(nowMs);
      return;
    }

    if (!this.uiPublishTimer) {
      const waitMs = Math.max(20, UI_PUBLISH_MIN_INTERVAL_MS - elapsed);
      this.uiPublishTimer = setTimeout(() => {
        this.uiPublishTimer = null;
        this.flushUiPublish(Date.now());
      }, waitMs);
    }
  }

  private flushUiPublish(nowMs: number): void {
    if (!this.pendingUi) {
      return;
    }
    const next = this.pendingUi;
    this.pendingUi = null;
    this.lastPublishedUi = next;
    this.lastUiPublishAtMs = nowMs;
    this.callbacks?.onLiveUiChange(next);
  }

  /** Flushes batched real telemetry deltas and alerts to SQLite and refreshes UI only on whole-minute change. */
  async flushBatchNow(forceRefresh = false): Promise<void> {
    if (this.flushInFlight) {
      await this.flushInFlight;
    }

    const deltas = this.pendingDeltas;
    const alerts = this.pendingAlerts;
    const lastPkt = this.pendingLastPacket;

    if (deltas.length === 0 && alerts.length === 0 && !lastPkt) {
      return;
    }

    this.pendingDeltas = [];
    this.pendingAlerts = [];
    this.pendingLastPacket = null;

    const persistPromise = (async () => {
      if (this.callbacks?.onPersistBatch) {
        await this.callbacks.onPersistBatch(deltas, alerts, lastPkt);
      }
      this.baseDateWornSec += this.pendingWornSec;
      this.baseDateWorkSec += this.pendingWorkSec;
      this.baseDateAlerts += this.pendingAlertCount;
      this.pendingWornSec = 0;
      this.pendingWorkSec = 0;
      this.pendingAlertCount = 0;

      const wornMin = Math.floor(this.baseDateWornSec / 60);
      const workMin = Math.floor(this.baseDateWorkSec / 60);
      const crossedMinute =
        forceRefresh ||
        wornMin !== this.lastReportedWornMin ||
        workMin !== this.lastReportedWorkMin ||
        this.baseDateAlerts !== this.lastReportedAlerts;

      if (crossedMinute) {
        this.lastReportedWornMin = wornMin;
        this.lastReportedWorkMin = workMin;
        this.lastReportedAlerts = this.baseDateAlerts;
        this.callbacks?.onMinuteBoundary(this.trackedDateKey);
      }
    })();

    this.flushInFlight = persistPromise;
    try {
      await persistPromise;
    } finally {
      this.flushInFlight = null;
    }
  }
}

export const telemetryEngine = new TelemetryEngine();
