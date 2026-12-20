import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import ts from 'typescript';

const rootDir = path.resolve(import.meta.dirname, '..');
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trunkguard-test-'));

const filesToCompile = [
  'src/utils/base64.ts',
  'src/utils/date.ts',
  'src/utils/notificationPolicy.ts',
  'src/ble/protocol.ts',
  'src/ble/telemetryEngine.ts',
  'src/ai/prompts.ts',
];

for (const rel of filesToCompile) {
  const srcPath = path.join(rootDir, rel);
  const srcText = fs.readFileSync(srcPath, 'utf8');
  const transpiled = ts.transpileModule(srcText, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: srcPath,
  });
  const outPath = path.join(outDir, rel.replace(/^src\//, '').replace(/\.ts$/, '.js'));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, transpiled.outputText, 'utf8');
}

const require = createRequire(import.meta.url);
const Module = require('node:module');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) {
    return origResolve.call(
      this,
      path.join(outDir, request.slice(2)),
      parent,
      isMain,
      options
    );
  }
  return origResolve.call(this, request, parent, isMain, options);
};

const { decodeBase64, encodeBase64 } = require(path.join(outDir, 'utils/base64.js'));
const {
  CALIB_REJECT_MESSAGES,
  CALIB_STAGE_DESCRIPTIONS,
  classifySerialLine,
  COMMAND_CAL,
  COMMAND_CANCEL,
  COMMAND_RECAL,
  computeChecksum,
  computePacketDelta,
  computePostureMetrics,
  evaluateDiscoveredBleDevice,
  extractAlertFromPacketField,
  formatCalibLine,
  formatStatusLine,
  hasEnoughDataForAdvice,
  isLivePacketFresh,
  LineChunkAssembler,
  parseCalibLine,
  parseStatusLine,
} = require(path.join(outDir, 'ble/protocol.js'));
const {
  ANGLE_REDRAW_THRESHOLD_DEG,
  SERIAL_BUFFER_MAX,
  TelemetryEngine,
} = require(path.join(outDir, 'ble/telemetryEngine.js'));
const {
  canNotifyPosture,
  formatAwayAlertSummary,
} = require(path.join(outDir, 'utils/notificationPolicy.js'));
const {
  formatCompactDuration,
  formatLongDateHeader,
  getWeekWindowForDate,
} = require(path.join(outDir, 'utils/date.js'));

function sliceIntoTestChunks(lineWithNewline, maxBytes = 20) {
  const chunks = [];
  for (let i = 0; i < lineWithNewline.length; i += maxBytes) {
    chunks.push(lineWithNewline.slice(i, i + maxBytes));
  }
  return chunks;
}
const {
  buildDailyAdviceInputJson,
  buildFallbackDailyAdvice,
  buildFallbackWeeklyAdvice,
  buildWeeklyAdviceInputJson,
  validateAdviceNumbers,
} = require(path.join(outDir, 'ai/prompts.js'));

test('parses exact PROTOCOL.md example line and validates XOR checksum', () => {
  const example =
    '$TGS,42603,299,1,1,0,0,12,-52,266,46,58,33,48,27,54,2,1,2,1*71';
  const pkt = parseStatusLine(example, 1000);
  assert.ok(pkt !== null);
  assert.equal(pkt.sid, 42603);
  assert.equal(pkt.seq, 299);
  assert.equal(pkt.st, 1);
  assert.equal(pkt.post, 1);
  assert.equal(pkt.act, 0);
  assert.equal(pkt.alert, 0);
  assert.equal(pkt.flex, 12);
  assert.equal(pkt.lat, -52);
  assert.equal(pkt.worn_s, 266);
  assert.equal(
    pkt.up_s + pkt.fwd_s + pkt.left_s + pkt.right_s + pkt.rec_s + pkt.move_s,
    pkt.worn_s
  );
  assert.equal(pkt.n_fwd, 2);
  assert.equal(pkt.n_left, 1);
  assert.equal(pkt.n_right, 2);
  assert.equal(pkt.n_rec, 1);
});

test('drops lines with wrong checksum or malformed structure', () => {
  assert.equal(
    parseStatusLine(
      '$TGS,42603,299,1,1,0,0,12,-52,266,46,58,33,48,27,54,2,1,2,1*72'
    ),
    null
  );
  assert.equal(parseStatusLine('$TGS,1,2,3*00'), null);
  assert.equal(parseStatusLine('BAD,1,2*00'), null);
  assert.equal(
    computeChecksum(
      'TGS,42603,299,1,1,0,0,12,-52,266,46,58,33,48,27,54,2,1,2,1'
    ),
    '71'
  );
});

test('LineChunkAssembler reassembles <= 20-byte BLE chunks cleanly', () => {
  const line = `${formatStatusLine({
    sid: 1001,
    seq: 1,
    st: 1,
    post: 4,
    act: 0,
    alert: 0,
    flex: 2,
    lat: -1,
    worn_s: 10,
    up_s: 10,
    fwd_s: 0,
    left_s: 0,
    right_s: 0,
    rec_s: 0,
    move_s: 0,
    n_fwd: 0,
    n_left: 0,
    n_right: 0,
    n_rec: 0,
  })}\n`;

  const chunks = sliceIntoTestChunks(line, 20);
  assert.ok(chunks.length >= 3);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 20);
  }

  const assembler = new LineChunkAssembler();
  const collected = [];
  for (const chunk of chunks) {
    collected.push(...assembler.pushChunk(chunk));
  }
  assert.equal(collected.length, 1);
  assert.ok(parseStatusLine(collected[0]) !== null);
});

test('delta rule ignores st!=1, diffs same sid, and marks restart as backlog', () => {
  const p0 = parseStatusLine(
    formatStatusLine({
      sid: 500,
      seq: 1,
      st: 0,
      post: 4,
      act: 0,
      alert: 0,
      flex: 0,
      lat: 0,
      worn_s: 5,
      up_s: 5,
      fwd_s: 0,
      left_s: 0,
      right_s: 0,
      rec_s: 0,
      move_s: 0,
      n_fwd: 0,
      n_left: 0,
      n_right: 0,
      n_rec: 0,
    })
  );
  const r0 = computePacketDelta(p0, null, '2026-12-18');
  assert.equal(r0.ignoredNonRunning, true);
  assert.equal(r0.delta, null);

  const p1 = parseStatusLine(
    formatStatusLine({
      sid: 500,
      seq: 2,
      st: 1,
      post: 4,
      act: 0,
      alert: 0,
      flex: 1,
      lat: 0,
      worn_s: 10,
      up_s: 8,
      fwd_s: 2,
      left_s: 0,
      right_s: 0,
      rec_s: 0,
      move_s: 0,
      n_fwd: 1,
      n_left: 0,
      n_right: 0,
      n_rec: 0,
    })
  );
  const r1 = computePacketDelta(p1, null, '2026-12-18');
  assert.equal(r1.delta.isBacklog, true);
  assert.equal(r1.delta.worn_s, 10);
  assert.equal(r1.delta.up_s, 8);

  const p2 = parseStatusLine(
    formatStatusLine({
      sid: 500,
      seq: 3,
      st: 1,
      post: 4,
      act: 0,
      alert: 0,
      flex: 1,
      lat: 0,
      worn_s: 15,
      up_s: 13,
      fwd_s: 2,
      left_s: 0,
      right_s: 0,
      rec_s: 0,
      move_s: 0,
      n_fwd: 1,
      n_left: 0,
      n_right: 0,
      n_rec: 0,
    })
  );
  const r2 = computePacketDelta(p2, r1.nextLastPacket, '2026-12-18');
  assert.equal(r2.delta.isBacklog, false);
  assert.equal(r2.delta.worn_s, 5);
  assert.equal(r2.delta.up_s, 5);
  assert.equal(r2.delta.fwd_s, 0);

  // Restart with new sid
  const p3 = parseStatusLine(
    formatStatusLine({
      sid: 501,
      seq: 1,
      st: 1,
      post: 0,
      act: 0,
      alert: 1,
      flex: 18,
      lat: 0,
      worn_s: 3,
      up_s: 1,
      fwd_s: 2,
      left_s: 0,
      right_s: 0,
      rec_s: 0,
      move_s: 0,
      n_fwd: 1,
      n_left: 0,
      n_right: 0,
      n_rec: 0,
    })
  );
  const r3 = computePacketDelta(p3, r2.nextLastPacket, '2026-12-18');
  assert.equal(r3.delta.isBacklog, true);
  assert.equal(r3.delta.worn_s, 3);
  assert.equal(r3.delta.fwd_s, 2);

  // Counter went down with same sid -> restart/backlog, no negative delta
  const p4 = parseStatusLine(
    formatStatusLine({
      sid: 501,
      seq: 2,
      st: 1,
      post: 4,
      act: 0,
      alert: 0,
      flex: 2,
      lat: 0,
      worn_s: 2,
      up_s: 2,
      fwd_s: 0,
      left_s: 0,
      right_s: 0,
      rec_s: 0,
      move_s: 0,
      n_fwd: 0,
      n_left: 0,
      n_right: 0,
      n_rec: 0,
    })
  );
  const r4 = computePacketDelta(p4, r3.nextLastPacket, '2026-12-18');
  assert.equal(r4.delta.isBacklog, true);
  assert.equal(r4.delta.worn_s, 2);
  assert.equal(r4.delta.up_s, 2);
});

test('computePostureMetrics handles zero divisor and PROTOCOL.md formulas', () => {
  const zero = computePostureMetrics({
    worn_s: 0,
    up_s: 0,
    fwd_s: 0,
    left_s: 0,
    right_s: 0,
    rec_s: 0,
    move_s: 0,
    n_fwd: 0,
    n_left: 0,
    n_right: 0,
    n_rec: 0,
  });
  assert.equal(zero.postureScore, 0);

  const sample = computePostureMetrics({
    worn_s: 120,
    up_s: 75,
    fwd_s: 10,
    left_s: 5,
    right_s: 5,
    rec_s: 5,
    move_s: 20,
    n_fwd: 1,
    n_left: 0,
    n_right: 0,
    n_rec: 0,
  });
  assert.equal(sample.wornTime, 120);
  assert.equal(sample.workTime, 100);
  assert.equal(sample.correctPosture, 75);
  assert.equal(sample.badPosture, 25);
  assert.equal(sample.postureScore, 75);
  assert.equal(sample.movingTime, 20);
});

test('base64 round-trip encodes and decodes RECAL command cleanly', () => {
  assert.equal(decodeBase64(encodeBase64('RECAL\n')), 'RECAL\n');
});

test('alerts are created only from packet alert field and live packets expire after 5s', () => {
  const baseFields = {
    sid: 700,
    seq: 1,
    st: 1,
    post: 0,
    act: 0,
    alert: 0,
    flex: 19,
    lat: 2,
    worn_s: 20,
    up_s: 15,
    fwd_s: 5,
    left_s: 0,
    right_s: 0,
    rec_s: 0,
    move_s: 0,
    n_fwd: 2,
    n_left: 0,
    n_right: 0,
    n_rec: 0,
  };

  // Even when cumulative counter n_fwd > 0, alert=0 creates no alert event
  const noAlertPkt = parseStatusLine(formatStatusLine(baseFields), 10_000);
  assert.equal(
    extractAlertFromPacketField(noAlertPkt, 0, '2026-12-19'),
    null
  );

  // Active alert=1 (forward lean) creates posture=0 alert on transition
  const activeAlertPkt = parseStatusLine(
    formatStatusLine({ ...baseFields, seq: 2, alert: 1 }),
    11_000
  );
  const created = extractAlertFromPacketField(activeAlertPkt, 0, '2026-12-19');
  assert.ok(created !== null);
  assert.equal(created.posture, 0);

  // Same active alert held across next packet does not duplicate event
  assert.equal(
    extractAlertFromPacketField(activeAlertPkt, 1, '2026-12-19'),
    null
  );

  // st!=1 does not emit posture alert
  const calibAlertPkt = parseStatusLine(
    formatStatusLine({ ...baseFields, st: 0, alert: 1 }),
    12_000
  );
  assert.equal(
    extractAlertFromPacketField(calibAlertPkt, 0, '2026-12-19'),
    null
  );

  // 5-second live packet freshness check
  assert.equal(isLivePacketFresh(true, 10_000, 14_999), true);
  assert.equal(isLivePacketFresh(true, 10_000, 15_000), true);
  assert.equal(isLivePacketFresh(true, 10_000, 15_001), false);
  assert.equal(isLivePacketFresh(false, 10_000, 10_500), false);
  assert.equal(isLivePacketFresh(true, null, 10_500), false);

  // AI advice sufficiency guard
  assert.equal(hasEnoughDataForAdvice({ wornTime: 0, workTime: 0 }), false);
  assert.equal(hasEnoughDataForAdvice({ wornTime: 10, workTime: 8 }), true);
});

test('fallback advice produces 4-part format and number guard rejects hallucinations', () => {
  const summary = {
    dateKey: '2026-12-18',
    hasData: true,
    backlogRows: 0,
    metrics: {
      wornTime: 3600,
      workTime: 3000,
      correctPosture: 2400,
      badPosture: 600,
      postureScore: 80,
      movingTime: 600,
      fwd: 420,
      left: 120,
      right: 60,
      rec: 0,
      nFwd: 3,
      nLeft: 1,
      nRight: 0,
      nRec: 0,
    },
  };
  const input = buildDailyAdviceInputJson(summary, [], null);
  const fallback = buildFallbackDailyAdvice(input);
  assert.ok(fallback.includes('1. Summary:'));
  assert.ok(fallback.includes('2. Main Slip:'));
  assert.ok(fallback.includes('3. Peak Window:'));
  assert.ok(fallback.includes('4. Next Action:'));
  assert.equal(validateAdviceNumbers(fallback, input).valid, true);

  const hallucinated =
    '1. Summary: You wore the belt 99 minutes with 17 alerts.\n2. Main Slip: Forward lean.\n3. Peak Window: 14:00.\n4. Next Action: Sit tall.';
  const badCheck = validateAdviceNumbers(hallucinated, input);
  assert.equal(badCheck.valid, false);
  assert.ok(badCheck.invalidNumbers.includes('99'));
  assert.ok(badCheck.invalidNumbers.includes('17'));

  const weekInput = buildWeeklyAdviceInputJson([summary], 4.5);
  const weekFallback = buildFallbackWeeklyAdvice(weekInput);
  assert.ok(weekFallback.includes('1. Summary:'));
  assert.equal(validateAdviceNumbers(weekFallback, weekInput).valid, true);
});

test('fixed 60s notification cooldown, away summary, and DateBar helpers work', () => {
  const noon = new Date(2026, 11, 20, 12, 0, 0).getTime();
  assert.equal(canNotifyPosture(0, noon, {}), true);
  assert.equal(canNotifyPosture(0, noon + 30_000, { 0: noon }), false);
  assert.equal(canNotifyPosture(1, noon + 30_000, { 0: noon }), true);
  assert.equal(canNotifyPosture(0, noon + 60_000, { 0: noon }), true);
  assert.equal(formatAwayAlertSummary(3), '3 alerts while you were away');

  assert.equal(formatLongDateHeader('2026-12-20'), 'Sun, 20 Dec 2026');
  assert.equal(formatCompactDuration(0), '0m');
  assert.equal(formatCompactDuration(45), '45s');
  assert.equal(formatCompactDuration(12 * 60), '12m');
  assert.equal(formatCompactDuration(80 * 60), '1h20m');

  const week = getWeekWindowForDate('2026-12-20');
  assert.equal(week.length, 7);
  assert.equal(week[0], '2026-12-14');
  assert.equal(week[6], '2026-12-20');

  const alertCls = classifySerialLine('#TG,alert,START,fwd', 1000);
  assert.equal(alertCls.kind, 'text');
  const decCls = classifySerialLine('#TG,dec,up=4,fwd=1', 1000);
  assert.equal(decCls.kind, 'text');
});

test('BLE scan matching accepts TrunkGuard names, scan-response localName, case-insensitivity, and NUS UUID', () => {
  const withDash = evaluateDiscoveredBleDevice({
    id: 'AA:BB:CC:01:02:03',
    name: 'TrunkGuard-4406',
    localName: null,
    serviceUUIDs: null,
  });
  assert.equal(withDash.matchesBelt, true);
  assert.equal(withDash.displayName, 'TrunkGuard-4406');

  const noDashLower = evaluateDiscoveredBleDevice({
    id: 'AA:BB:CC:01:02:04',
    name: 'trunkguard',
    localName: null,
    serviceUUIDs: [],
  });
  assert.equal(noDashLower.matchesBelt, true);

  const scanRspLocal = evaluateDiscoveredBleDevice({
    id: 'AA:BB:CC:01:02:05',
    name: null,
    localName: 'TrunkGuard-Beta',
    serviceUUIDs: null,
  });
  assert.equal(scanRspLocal.matchesBelt, true);
  assert.equal(scanRspLocal.displayName, 'TrunkGuard-Beta');

  const nusOnly = evaluateDiscoveredBleDevice({
    id: 'AA:BB:CC:01:02:06',
    name: 'ESP32_Dev',
    localName: null,
    serviceUUIDs: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'],
  });
  assert.equal(nusOnly.matchesBelt, true);
  assert.equal(nusOnly.displayName, 'ESP32_Dev');

  const otherNamed = evaluateDiscoveredBleDevice({
    id: 'AA:BB:CC:01:02:07',
    name: 'Mi Scale',
    localName: null,
    serviceUUIDs: ['180f'],
  });
  assert.equal(otherNamed.matchesBelt, false);
  assert.equal(otherNamed.isNamed, true);
  assert.ok(otherNamed.rejectReason?.includes('Mi Scale'));

  const unnamedAdv = evaluateDiscoveredBleDevice({
    id: 'AA:BB:CC:01:02:08',
    name: null,
    localName: null,
    serviceUUIDs: null,
  });
  assert.equal(unnamedAdv.matchesBelt, false);
  assert.equal(unnamedAdv.isNamed, false);
  assert.ok(unnamedAdv.rejectReason?.includes('scan response'));
});

test('parses $TGC calibration packets, serial text lines (#TG/#ESP), commands, and bad checksum errors', () => {
  assert.equal(COMMAND_CAL, 'CAL\n');
  assert.equal(COMMAND_CANCEL, 'CANCEL\n');
  assert.equal(COMMAND_RECAL, 'RECAL\n');

  const rawTgc = formatCalibLine({
    sid: 48120,
    seq: 7,
    stage: 3,
    remain_s: 8,
    reason: 0,
    lean_up_x10: 304,
    lean_lo_x10: 298,
  });
  const parsedTgc = parseCalibLine(rawTgc, 2000);
  assert.ok(parsedTgc !== null);
  assert.equal(parsedTgc.sid, 48120);
  assert.equal(parsedTgc.seq, 7);
  assert.equal(parsedTgc.stage, 3);
  assert.equal(parsedTgc.remain_s, 8);
  assert.equal(parsedTgc.lean_up_x10, 304);
  assert.equal(parsedTgc.lean_lo_x10, 298);
  assert.ok(CALIB_STAGE_DESCRIPTIONS[3].instruction.includes('30 degrees'));
  assert.ok(CALIB_REJECT_MESSAGES[2].hint.includes('30 degrees'));

  const corruptedTgc = rawTgc.slice(0, -2) + '00';
  assert.equal(parseCalibLine(corruptedTgc, 2000), null);
  const clsBad = classifySerialLine(corruptedTgc, 2000);
  assert.equal(clsBad.kind, 'error');
  assert.equal(clsBad.badChecksum, true);

  const espText = classifySerialLine('#ESP,Bridge online', 2000);
  assert.equal(espText.kind, 'text');
  assert.equal(espText.badChecksum, false);

  const tgText = classifySerialLine('#TG,Calibration started', 2000);
  assert.equal(tgText.kind, 'text');
  assert.equal(tgText.badChecksum, false);

  const fixturePath = path.join(
    rootDir,
    'scripts',
    'test-fixtures',
    'recorded_belt_packets.txt'
  );
  const fixtureLines = fs
    .readFileSync(fixturePath, 'utf8')
    .trim()
    .split(/\r?\n/);
  const classified = fixtureLines.map((line) => classifySerialLine(line, 5000));
  assert.equal(classified.filter((c) => c.kind === 'text').length, 3);
  assert.equal(classified.filter((c) => c.kind === 'tgc').length, 11);
  assert.equal(classified.filter((c) => c.kind === 'tgs').length, 6);
  assert.equal(
    classified.filter((c) => c.kind === 'error' && c.badChecksum).length,
    1
  );
});

test('TelemetryEngine enforces 500-line ring buffer, diffed UI updates (>=3 deg), st!=1 guard, and batched writes', async () => {
  const engine = new TelemetryEngine();
  const liveUpdates = [];
  const calibUpdates = [];
  const batches = [];
  const minuteBoundaries = [];
  const alertsEmitted = [];

  engine.configure({
    onLiveUiChange: (snap) => {
      if (snap) liveUpdates.push(snap);
    },
    onCalibUiChange: (snap) => {
      if (snap) calibUpdates.push(snap);
    },
    onPersistBatch: async (deltas, alerts) => {
      batches.push({ deltas, alerts });
    },
    onMinuteBoundary: (dateKey) => {
      minuteBoundaries.push(dateKey);
    },
    onPacketAlert: (alert) => {
      alertsEmitted.push(alert);
    },
    onAwaySummary: () => {},
    getTodayKey: () => '2026-12-20',
  });

  engine.hydrateFromStorage({
    lastAcceptedPacket: null,
    todayDateKey: '2026-12-20',
    todayWornSec: 0,
    todayWorkSec: 0,
    todayAlerts: 0,
  });

  // Ring buffer eviction > 500
  for (let i = 1; i <= 520; i += 1) {
    engine.ingestLine(`#TG,line-${i}`, 1000 + i);
  }
  assert.equal(engine.getSerialLines().length, SERIAL_BUFFER_MAX);
  assert.equal(engine.getSerialLines()[0].rawLine, '#TG,line-21');

  // Calib packet updates calib snapshot without touching DB
  const tgc = formatCalibLine({
    sid: 500,
    seq: 1,
    stage: 2,
    remain_s: 9,
    reason: 0,
    lean_up_x10: 0,
    lean_lo_x10: 0,
  });
  engine.ingestLine(tgc, 2000);
  assert.equal(calibUpdates.length, 1);
  assert.equal(calibUpdates[0].stage, 2);

  // st=0 packet shows live UI but produces zero DB deltas and zero alerts
  const st0Line = formatStatusLine({
    sid: 500,
    seq: 2,
    st: 0,
    post: 4,
    act: 0,
    alert: 1,
    flex: 2,
    lat: 1,
    worn_s: 10,
    up_s: 10,
    fwd_s: 0,
    left_s: 0,
    right_s: 0,
    rec_s: 0,
    move_s: 0,
    n_fwd: 1,
    n_left: 0,
    n_right: 0,
    n_rec: 0,
  });
  engine.ingestLine(st0Line, 3000);
  await engine.flushBatchNow();
  assert.equal(batches.length, 0);
  assert.equal(alertsEmitted.length, 0);

  // st=1 initial live UI publish
  const makeTgs = (seq, flex, worn, up, fwd, alertCode, nFwd) =>
    formatStatusLine({
      sid: 500,
      seq,
      st: 1,
      post: alertCode === 1 ? 0 : 4,
      act: 0,
      alert: alertCode,
      flex,
      lat: 0,
      worn_s: worn,
      up_s: up,
      fwd_s: fwd,
      left_s: 0,
      right_s: 0,
      rec_s: 0,
      move_s: 0,
      n_fwd: nFwd,
      n_left: 0,
      n_right: 0,
      n_rec: 0,
    });

  engine.ingestLine(makeTgs(3, 5, 50, 50, 0, 0, 0), 4000);
  const countAfterFirst = liveUpdates.length;
  // Angle moves by <3 deg after 600ms -> NO UI update!
  engine.ingestLine(makeTgs(4, 5 + (ANGLE_REDRAW_THRESHOLD_DEG - 1), 52, 52, 0, 0, 0), 4600);
  assert.equal(liveUpdates.length, countAfterFirst);

  // Crossing whole minute (62 s > 60 s) + angle delta >= 3 deg after >= 500ms -> updates UI & triggers minute boundary on flush
  engine.ingestLine(makeTgs(5, 5 + ANGLE_REDRAW_THRESHOLD_DEG, 62, 62, 0, 0, 0), 5200);
  assert.equal(liveUpdates.length, countAfterFirst + 1);
  await engine.flushBatchNow();
  assert.equal(batches.length, 1);
  assert.equal(minuteBoundaries.length, 1);
  engine.resetAll();
});

test.after(() => {
  fs.rmSync(outDir, { recursive: true, force: true });
});
