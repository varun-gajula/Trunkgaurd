import type { PosturePalette } from '@/utils/theme';

export const NUS_SERVICE_UUID = '6E400001-B5A3-F393-E0A9-E50E24DCCA9E';
export const NUS_TX_CHAR_UUID = '6E400003-B5A3-F393-E0A9-E50E24DCCA9E';
export const NUS_RX_CHAR_UUID = '6E400002-B5A3-F393-E0A9-E50E24DCCA9E';
export const DEVICE_NAME_BASE = 'TrunkGuard';
export const DEVICE_NAME_PREFIX = 'TrunkGuard-';
export const COMMAND_CAL = 'CAL\n';
export const COMMAND_CANCEL = 'CANCEL\n';
export const COMMAND_RECAL = 'RECAL\n';
export const MOVING_TIME_LABEL = 'Walking / standing / moving';
export const LIVE_PACKET_STALE_MS = 5000;

export type CalibStage = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type CalibRejectReason = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface CalibPacket {
  sid: number;
  seq: number;
  stage: CalibStage;
  remain_s: number;
  reason: CalibRejectReason;
  lean_up_x10: number;
  lean_lo_x10: number;
  rawLine: string;
  receivedAt: number;
}

export const CALIB_STAGE_DESCRIPTIONS: Record<
  CalibStage,
  { title: string; instruction: string; spoken: string }
> = {
  0: {
    title: 'Calibration needed',
    instruction: 'Sit ready and press Start to begin belt calibration.',
    spoken: 'Calibration needed. Press Start when ready.',
  },
  1: {
    title: 'Get ready',
    instruction:
      'Get ready: sit the way you normally sit and put your phone down',
    spoken: 'Get ready: sit the way you normally sit and put your phone down.',
  },
  2: {
    title: 'Keep still upright',
    instruction: 'Sit comfortably, back supported, and keep completely still',
    spoken: 'Sit comfortably, back supported, and keep completely still.',
  },
  3: {
    title: 'Lean forward 30°',
    instruction: 'Lean forward about 30 degrees now, back straight',
    spoken: 'Lean forward about 30 degrees now, back straight.',
  },
  4: {
    title: 'Hold the lean',
    instruction: 'Hold that lean and keep completely still',
    spoken: 'Hold that lean and keep completely still.',
  },
  5: {
    title: 'Calibration accepted',
    instruction:
      'Calibration accepted. Your posture is now measured from this position',
    spoken:
      'Calibration accepted. Your posture is now measured from this position.',
  },
  6: {
    title: 'Calibration rejected',
    instruction: 'Calibration could not be completed. Review the reason below.',
    spoken: 'Calibration rejected.',
  },
  7: {
    title: 'Running',
    instruction: 'Belt calibration complete and posture tracking is running.',
    spoken: 'Belt calibration complete.',
  },
};

export const CALIB_REJECT_MESSAGES: Record<
  CalibRejectReason,
  { label: string; hint: string }
> = {
  0: {
    label: 'Calibration stopped',
    hint: 'Press Try again when you are ready.',
  },
  1: {
    label: 'Not still enough',
    hint: 'You moved — stay still and try again.',
  },
  2: {
    label: 'Lean size outside 15–60°',
    hint: 'Lean more or less, about 30 degrees.',
  },
  3: {
    label: 'Gravity reading wrong',
    hint: 'Check both sensors are fixed firmly and not loose.',
  },
  4: {
    label: 'Sensors disagree on lean size',
    hint: 'Check both sensors are fixed firmly and not loose.',
  },
  5: {
    label: 'Pose missing',
    hint: 'Check the sensors and try again.',
  },
  6: {
    label: 'Not enough upright data (sensor problem)',
    hint: 'Check the sensors and ensure they are attached firmly.',
  },
};

export interface BleScanMatchEvaluation {
  id: string;
  displayName: string;
  isNamed: boolean;
  matchesBelt: boolean;
  matchReason: string | null;
  rejectReason: string | null;
}

/** Checks if an advertised BLE device name or localName starts with "TrunkGuard" (case-insensitive). */
export function matchesTrunkGuardName(name?: string | null): boolean {
  if (!name) {
    return false;
  }
  return name.trim().toLowerCase().startsWith(DEVICE_NAME_BASE.toLowerCase());
}

/** Checks whether advertised serviceUUIDs contain the Nordic UART Service UUID (case-insensitive). */
export function hasNusServiceUuid(
  serviceUUIDs?: readonly string[] | null
): boolean {
  if (!serviceUUIDs || serviceUUIDs.length === 0) {
    return false;
  }
  const target = NUS_SERVICE_UUID.toLowerCase();
  return serviceUUIDs.some(
    (uuid) => typeof uuid === 'string' && uuid.trim().toLowerCase() === target
  );
}

/** Evaluates a scanned BLE device packet or scan response against TrunkGuard matching rules. */
export function evaluateDiscoveredBleDevice(info: {
  id: string;
  name?: string | null;
  localName?: string | null;
  serviceUUIDs?: readonly string[] | null;
}): BleScanMatchEvaluation {
  const trimmedName = info.name?.trim() || '';
  const trimmedLocal = info.localName?.trim() || '';
  const nameMatched = matchesTrunkGuardName(trimmedName);
  const localMatched = matchesTrunkGuardName(trimmedLocal);
  const uuidMatched = hasNusServiceUuid(info.serviceUUIDs);

  const matchesBelt = nameMatched || localMatched || uuidMatched;
  const rawDisplay = trimmedName || trimmedLocal;
  const isNamed = rawDisplay.length > 0;
  const displayName = rawDisplay || (uuidMatched ? 'TrunkGuard (NUS)' : '');

  let matchReason: string | null = null;
  let rejectReason: string | null = null;

  if (nameMatched) {
    matchReason = `name "${trimmedName}" starts with "TrunkGuard"`;
  } else if (localMatched) {
    matchReason = `localName "${trimmedLocal}" starts with "TrunkGuard"`;
  } else if (uuidMatched) {
    matchReason = `advertises NUS service ${NUS_SERVICE_UUID}`;
  } else if (!isNamed) {
    rejectReason =
      'no name/localName yet (waiting for scan response) and no NUS UUID';
  } else {
    const uuidText =
      info.serviceUUIDs && info.serviceUUIDs.length > 0
        ? info.serviceUUIDs.join(', ')
        : 'none';
    rejectReason = `name "${rawDisplay}" does not start with "TrunkGuard" and serviceUUIDs=[${uuidText}] lacks NUS`;
  }

  return {
    id: info.id,
    displayName,
    isNamed,
    matchesBelt,
    matchReason,
    rejectReason,
  };
}

export type DeviceStateCode = 0 | 1 | 2;
export type PostureCode = 0 | 1 | 2 | 3 | 4;
export type ActivityCode = 0 | 1;
export type AlertCode = 0 | 1 | 2 | 3 | 4;

export interface StatusCounters {
  worn_s: number;
  up_s: number;
  fwd_s: number;
  left_s: number;
  right_s: number;
  rec_s: number;
  move_s: number;
  n_fwd: number;
  n_left: number;
  n_right: number;
  n_rec: number;
}

export interface StatusPacket extends StatusCounters {
  sid: number;
  seq: number;
  st: DeviceStateCode;
  post: PostureCode;
  act: ActivityCode;
  alert: AlertCode;
  flex: number;
  lat: number;
  rawLine: string;
  receivedAt: number;
}

export interface PostureDelta extends StatusCounters {
  dateKey: string;
  timestampMs: number;
  sid: number;
  seq: number;
  isBacklog: boolean;
}

export interface PostureMetrics {
  wornTime: number;
  workTime: number;
  correctPosture: number;
  badPosture: number;
  postureScore: number;
  movingTime: number;
  fwd: number;
  left: number;
  right: number;
  rec: number;
  nFwd: number;
  nLeft: number;
  nRight: number;
  nRec: number;
}

export const POSTURE_LABELS: Record<PostureCode, string> = {
  0: 'Forward Lean',
  1: 'Left Lean',
  2: 'Reclined',
  3: 'Right Lean',
  4: 'Upright',
};

export const DEVICE_STATE_LABELS: Record<DeviceStateCode, string> = {
  0: 'Not running (needs calibration or calibrating)',
  1: 'Running',
  2: 'Sensor problem',
};

export const ALERT_LABELS: Record<AlertCode, string> = {
  0: 'No Alert',
  1: 'Forward Lean Alert',
  2: 'Left Lean Alert',
  3: 'Reclined Alert',
  4: 'Right Lean Alert',
};

/** Maps a live posture + activity state to its colour-blind-safe theme colour. */
export function getPostureColor(
  post: PostureCode,
  act: ActivityCode,
  palette: PosturePalette
): string {
  if (act === 1) {
    return palette.moving;
  }
  switch (post) {
    case 4:
      return palette.correct;
    case 0:
      return palette.forwardLean;
    case 1:
      return palette.leftLean;
    case 3:
      return palette.rightLean;
    case 2:
      return palette.reclined;
  }
}

/** Computes two-digit uppercase hex XOR checksum of characters between '$' and '*'. */
export function computeChecksum(payloadBetweenDollarAndStar: string): string {
  let xor = 0;
  for (let i = 0; i < payloadBetweenDollarAndStar.length; i += 1) {
    xor ^= payloadBetweenDollarAndStar.charCodeAt(i);
  }
  return (xor & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

/** Formats a TrunkGuard status packet into a checksummed $TGS,...*CS line. */
export function formatStatusLine(
  fields: Omit<StatusPacket, 'rawLine' | 'receivedAt'>
): string {
  const payload = [
    'TGS',
    fields.sid,
    fields.seq,
    fields.st,
    fields.post,
    fields.act,
    fields.alert,
    fields.flex,
    fields.lat,
    fields.worn_s,
    fields.up_s,
    fields.fwd_s,
    fields.left_s,
    fields.right_s,
    fields.rec_s,
    fields.move_s,
    fields.n_fwd,
    fields.n_left,
    fields.n_right,
    fields.n_rec,
  ].join(',');
  return `$${payload}*${computeChecksum(payload)}`;
}

/** Formats a $TGC calibration packet into a checksummed $TGC,...*CS line. */
export function formatCalibLine(
  fields: Omit<CalibPacket, 'rawLine' | 'receivedAt'>
): string {
  const payload = [
    'TGC',
    fields.sid,
    fields.seq,
    fields.stage,
    fields.remain_s,
    fields.reason,
    fields.lean_up_x10,
    fields.lean_lo_x10,
  ].join(',');
  return `$${payload}*${computeChecksum(payload)}`;
}

/** Inspects a $-framed line's XOR checksum; returns valid=false & badChecksum=true when checksum fails. */
export function inspectDollarChecksum(trimmedLine: string): {
  hasStarChecksum: boolean;
  valid: boolean;
  badChecksum: boolean;
  payload: string | null;
} {
  if (!trimmedLine.startsWith('$')) {
    return {
      hasStarChecksum: false,
      valid: false,
      badChecksum: false,
      payload: null,
    };
  }
  const starIndex = trimmedLine.indexOf('*');
  if (starIndex <= 1) {
    return {
      hasStarChecksum: false,
      valid: false,
      badChecksum: false,
      payload: null,
    };
  }
  const hex = trimmedLine.slice(starIndex + 1);
  if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
    return {
      hasStarChecksum: true,
      valid: false,
      badChecksum: true,
      payload: trimmedLine.slice(1, starIndex),
    };
  }
  const payload = trimmedLine.slice(1, starIndex);
  const expected = computeChecksum(payload);
  const valid = expected === hex.toUpperCase();
  return {
    hasStarChecksum: true,
    valid,
    badChecksum: !valid,
    payload,
  };
}

const STRICT_INT_RE = /^-?\d+$/;

function parseStrictInt(token: string | undefined): number | null {
  if (token === undefined || !STRICT_INT_RE.test(token)) {
    return null;
  }
  const value = Number.parseInt(token, 10);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Parses and checksum-validates one $TGS status line.
 * Returns null if syntax, field count, integer range, or XOR checksum fails.
 */
export function parseStatusLine(
  rawLine: string,
  receivedAt: number = Date.now()
): StatusPacket | null {
  const trimmed = rawLine.trim();
  if (!trimmed.startsWith('$TGS,')) {
    return null;
  }

  const starIndex = trimmed.indexOf('*');
  if (starIndex <= 1) {
    return null;
  }

  const hex = trimmed.slice(starIndex + 1);
  if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
    return null;
  }

  const payload = trimmed.slice(1, starIndex);
  if (computeChecksum(payload) !== hex.toUpperCase()) {
    return null;
  }

  const parts = payload.split(',');
  if (parts.length !== 20 || parts[0] !== 'TGS') {
    return null;
  }

  const nums: number[] = [];
  for (let i = 1; i < parts.length; i += 1) {
    const parsed = parseStrictInt(parts[i]);
    if (parsed === null) {
      return null;
    }
    nums.push(parsed);
  }

  const [
    sid,
    seq,
    st,
    post,
    act,
    alert,
    flex,
    lat,
    worn_s,
    up_s,
    fwd_s,
    left_s,
    right_s,
    rec_s,
    move_s,
    n_fwd,
    n_left,
    n_right,
    n_rec,
  ] = nums;

  if (
    st < 0 ||
    st > 2 ||
    post < 0 ||
    post > 4 ||
    act < 0 ||
    act > 1 ||
    alert < 0 ||
    alert > 4 ||
    seq < 0 ||
    worn_s < 0 ||
    up_s < 0 ||
    fwd_s < 0 ||
    left_s < 0 ||
    right_s < 0 ||
    rec_s < 0 ||
    move_s < 0 ||
    n_fwd < 0 ||
    n_left < 0 ||
    n_right < 0 ||
    n_rec < 0
  ) {
    return null;
  }

  return {
    sid,
    seq,
    st: st as DeviceStateCode,
    post: post as PostureCode,
    act: act as ActivityCode,
    alert: alert as AlertCode,
    flex,
    lat,
    worn_s,
    up_s,
    fwd_s,
    left_s,
    right_s,
    rec_s,
    move_s,
    n_fwd,
    n_left,
    n_right,
    n_rec,
    rawLine: trimmed,
    receivedAt,
  };
}

/**
 * Parses and checksum-validates one $TGC calibration line:
 * $TGC,sid,seq,stage,remain_s,reason,lean_up_x10,lean_lo_x10*CS
 */
export function parseCalibLine(
  rawLine: string,
  receivedAt: number = Date.now()
): CalibPacket | null {
  const trimmed = rawLine.trim();
  if (!trimmed.startsWith('$TGC,')) {
    return null;
  }

  const cs = inspectDollarChecksum(trimmed);
  if (!cs.valid || !cs.payload) {
    return null;
  }

  const parts = cs.payload.split(',');
  if (parts.length !== 8 || parts[0] !== 'TGC') {
    return null;
  }

  const nums: number[] = [];
  for (let i = 1; i < parts.length; i += 1) {
    const parsed = parseStrictInt(parts[i]);
    if (parsed === null) {
      return null;
    }
    nums.push(parsed);
  }

  const [sid, seq, stage, remain_s, reason, lean_up_x10, lean_lo_x10] = nums;
  if (
    seq < 0 ||
    stage < 0 ||
    stage > 7 ||
    remain_s < 0 ||
    reason < 0 ||
    reason > 6
  ) {
    return null;
  }

  return {
    sid,
    seq,
    stage: stage as CalibStage,
    remain_s,
    reason: reason as CalibRejectReason,
    lean_up_x10,
    lean_lo_x10,
    rawLine: trimmed,
    receivedAt,
  };
}

export type SerialLineClassification =
  | { kind: 'tgs'; packet: StatusPacket; rawLine: string; badChecksum: false }
  | { kind: 'tgc'; calib: CalibPacket; rawLine: string; badChecksum: false }
  | { kind: 'text'; rawLine: string; badChecksum: false }
  | { kind: 'error'; rawLine: string; badChecksum: boolean; reason: string };

/**
 * Classifies one incoming BLE line cleanly:
 * - #TG, / #ESP, diagnostic text lines
 * - $TGS status packets (strict XOR checksum + schema)
 * - $TGC calibration packets (strict XOR checksum + schema)
 * - malformed / bad checksum lines
 */
export function classifySerialLine(
  rawLine: string,
  receivedAt: number = Date.now()
): SerialLineClassification {
  const trimmed = rawLine.trim();

  if (trimmed.startsWith('#TG,') || trimmed.startsWith('#ESP,')) {
    return { kind: 'text', rawLine: trimmed, badChecksum: false };
  }

  if (trimmed.startsWith('$TGS,')) {
    const pkt = parseStatusLine(trimmed, receivedAt);
    if (pkt) {
      return { kind: 'tgs', packet: pkt, rawLine: trimmed, badChecksum: false };
    }
    const cs = inspectDollarChecksum(trimmed);
    return {
      kind: 'error',
      rawLine: trimmed,
      badChecksum: cs.badChecksum,
      reason: cs.badChecksum ? 'bad checksum' : 'invalid $TGS packet',
    };
  }

  if (trimmed.startsWith('$TGC,')) {
    const calib = parseCalibLine(trimmed, receivedAt);
    if (calib) {
      return { kind: 'tgc', calib, rawLine: trimmed, badChecksum: false };
    }
    const cs = inspectDollarChecksum(trimmed);
    return {
      kind: 'error',
      rawLine: trimmed,
      badChecksum: cs.badChecksum,
      reason: cs.badChecksum ? 'bad checksum' : 'invalid $TGC packet',
    };
  }

  const cs = inspectDollarChecksum(trimmed);
  return {
    kind: 'error',
    rawLine: trimmed,
    badChecksum: cs.badChecksum,
    reason: cs.badChecksum ? 'bad checksum' : 'unrecognized line',
  };
}

/**
 * Buffers BLE notification chunks (up to 20 bytes each) and extracts complete '\n'-terminated lines.
 */
export class LineChunkAssembler {
  private buffer = '';

  pushChunk(chunk: string): string[] {
    if (!chunk) {
      return [];
    }
    this.buffer += chunk;
    const lines: string[] = [];
    let newlineIdx = this.buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = this.buffer.slice(0, newlineIdx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(newlineIdx + 1);
      if (line.length > 0) {
        lines.push(line);
      }
      newlineIdx = this.buffer.indexOf('\n');
    }
    return lines;
  }

  reset(): void {
    this.buffer = '';
  }
}

const COUNTER_KEYS: (keyof StatusCounters)[] = [
  'worn_s',
  'up_s',
  'fwd_s',
  'left_s',
  'right_s',
  'rec_s',
  'move_s',
  'n_fwd',
  'n_left',
  'n_right',
  'n_rec',
];

export interface DeltaResult {
  nextLastPacket: StatusPacket | null;
  delta: PostureDelta | null;
  ignoredNonRunning: boolean;
}

/**
 * Applies the PROTOCOL.md delta rule:
 * - Packets with st != 1 are ignored for counting (still displayed live).
 * - Same sid with non-decreasing counters -> difference of every counter (isBacklog = false).
 * - Changed sid, missing prior packet, or any counter went down -> packet's counters as delta, marked backlog.
 * - Negative deltas are never produced.
 */
export function computePacketDelta(
  packet: StatusPacket,
  lastPacket: StatusPacket | null,
  dateKey: string
): DeltaResult {
  if (packet.st !== 1) {
    return {
      nextLastPacket: lastPacket,
      delta: null,
      ignoredNonRunning: true,
    };
  }

  const canDiff =
    lastPacket !== null &&
    packet.sid === lastPacket.sid &&
    packet.worn_s >= lastPacket.worn_s &&
    COUNTER_KEYS.every((key) => packet[key] >= lastPacket[key]);

  if (canDiff && lastPacket !== null) {
    const delta: PostureDelta = {
      dateKey,
      timestampMs: packet.receivedAt,
      sid: packet.sid,
      seq: packet.seq,
      worn_s: Math.max(0, packet.worn_s - lastPacket.worn_s),
      up_s: Math.max(0, packet.up_s - lastPacket.up_s),
      fwd_s: Math.max(0, packet.fwd_s - lastPacket.fwd_s),
      left_s: Math.max(0, packet.left_s - lastPacket.left_s),
      right_s: Math.max(0, packet.right_s - lastPacket.right_s),
      rec_s: Math.max(0, packet.rec_s - lastPacket.rec_s),
      move_s: Math.max(0, packet.move_s - lastPacket.move_s),
      n_fwd: Math.max(0, packet.n_fwd - lastPacket.n_fwd),
      n_left: Math.max(0, packet.n_left - lastPacket.n_left),
      n_right: Math.max(0, packet.n_right - lastPacket.n_right),
      n_rec: Math.max(0, packet.n_rec - lastPacket.n_rec),
      isBacklog: false,
    };

    return {
      nextLastPacket: packet,
      delta,
      ignoredNonRunning: false,
    };
  }

  // Board restarted or first packet for a new session: use packet counters as delta, mark backlog.
  const backlogDelta: PostureDelta = {
    dateKey,
    timestampMs: packet.receivedAt,
    sid: packet.sid,
    seq: packet.seq,
    worn_s: Math.max(0, packet.worn_s),
    up_s: Math.max(0, packet.up_s),
    fwd_s: Math.max(0, packet.fwd_s),
    left_s: Math.max(0, packet.left_s),
    right_s: Math.max(0, packet.right_s),
    rec_s: Math.max(0, packet.rec_s),
    move_s: Math.max(0, packet.move_s),
    n_fwd: Math.max(0, packet.n_fwd),
    n_left: Math.max(0, packet.n_left),
    n_right: Math.max(0, packet.n_right),
    n_rec: Math.max(0, packet.n_rec),
    isBacklog: true,
  };

  return {
    nextLastPacket: packet,
    delta: backlogDelta,
    ignoredNonRunning: false,
  };
}

/** Computes derived metrics per PROTOCOL.md definitions. */
export function computePostureMetrics(counts: StatusCounters): PostureMetrics {
  const workTime =
    counts.up_s + counts.fwd_s + counts.left_s + counts.right_s + counts.rec_s;
  const badPosture =
    counts.fwd_s + counts.left_s + counts.right_s + counts.rec_s;
  const postureScore = workTime > 0 ? (100 * counts.up_s) / workTime : 0;

  return {
    wornTime: counts.worn_s,
    workTime,
    correctPosture: counts.up_s,
    badPosture,
    postureScore,
    movingTime: counts.move_s,
    fwd: counts.fwd_s,
    left: counts.left_s,
    right: counts.right_s,
    rec: counts.rec_s,
    nFwd: counts.n_fwd,
    nLeft: counts.n_left,
    nRight: counts.n_right,
    nRec: counts.n_rec,
  };
}

/** Returns true only while BLE is connected and a valid $TGS packet arrived within 5 seconds. */
export function isLivePacketFresh(
  connected: boolean,
  lastPacketAtMs: number | null,
  nowMs: number = Date.now()
): boolean {
  if (!connected || lastPacketAtMs === null) {
    return false;
  }
  const ageMs = nowMs - lastPacketAtMs;
  return ageMs >= 0 && ageMs <= LIVE_PACKET_STALE_MS;
}

export interface PacketAlertEvent {
  dateKey: string;
  timestampMs: number;
  posture: PostureCode;
  flexDeg: number;
  latDeg: number;
  isBacklog: boolean;
}

/** Creates a posture alert event strictly from the received packet's active alert field (st === 1 and alert 1..4). */
export function extractAlertFromPacketField(
  packet: StatusPacket,
  prevAlertCode: AlertCode,
  dateKey: string
): PacketAlertEvent | null {
  if (packet.st !== 1 || packet.alert === 0 || packet.alert === prevAlertCode) {
    return null;
  }
  return {
    dateKey,
    timestampMs: packet.receivedAt,
    posture: (packet.alert - 1) as PostureCode,
    flexDeg: packet.flex,
    latDeg: packet.lat,
    isBacklog: false,
  };
}

/** Checks whether stored metrics contain real telemetry data sufficient for AI advice. */
export function hasEnoughDataForAdvice(metrics: {
  wornTime: number;
  workTime: number;
}): boolean {
  return metrics.wornTime > 0 || metrics.workTime > 0;
}
