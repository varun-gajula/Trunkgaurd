import * as SQLite from 'expo-sqlite';
import {
  computePostureMetrics,
  type PostureCode,
  type PostureDelta,
  type PostureMetrics,
  type StatusPacket,
} from '@/ble/protocol';

const DB_NAME = 'trunkguard.db';

export interface DailySummary {
  dateKey: string;
  metrics: PostureMetrics;
  backlogRows: number;
  hasData: boolean;
}

export interface AlertEventInput {
  dateKey: string;
  timestampMs: number;
  posture: PostureCode;
  flexDeg: number;
  latDeg: number;
  isBacklog: boolean;
}

export interface AlertEventRow extends AlertEventInput {
  id: number;
  acknowledged: boolean;
}

export interface AiAdviceRow {
  id: number;
  scope: 'daily' | 'weekly';
  periodKey: string;
  modelName: string;
  promptSummary: string;
  adviceText: string;
  createdAtMs: number;
}

export const SETTINGS_KEYS = {
  LAST_PACKET: 'last_packet_json',
  THEME_PREFERENCE: 'theme_preference',
  ALERTS_ENABLED: 'alerts_enabled',
  LLAMA_MODEL_PATH: 'llama_model_path',
  LLAMA_MODEL_NAME: 'llama_model_name',
  SAVED_BELT_ID: 'saved_belt_id',
  SAVED_BELT_NAME: 'saved_belt_name',
  VOICE_GUIDANCE: 'voice_guidance',
  BATTERY_SETUP_DISMISSED: 'battery_setup_dismissed',
} as const;

export interface DailyHourlyBucket {
  hour: number;
  label: string;
  correctSec: number;
  badSec: number;
  movingSec: number;
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function openAndMigrate(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(DB_NAME);
  await db.execAsync(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS telemetry_deltas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date_key TEXT NOT NULL,
      timestamp_ms INTEGER NOT NULL,
      sid INTEGER NOT NULL,
      seq INTEGER NOT NULL,
      worn_s INTEGER NOT NULL,
      up_s INTEGER NOT NULL,
      fwd_s INTEGER NOT NULL,
      left_s INTEGER NOT NULL,
      right_s INTEGER NOT NULL,
      rec_s INTEGER NOT NULL,
      move_s INTEGER NOT NULL,
      n_fwd INTEGER NOT NULL,
      n_left INTEGER NOT NULL,
      n_right INTEGER NOT NULL,
      n_rec INTEGER NOT NULL,
      is_backlog INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_telemetry_date_key
      ON telemetry_deltas (date_key);

    CREATE INDEX IF NOT EXISTS idx_telemetry_ts
      ON telemetry_deltas (timestamp_ms);

    CREATE TABLE IF NOT EXISTS alert_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date_key TEXT NOT NULL,
      timestamp_ms INTEGER NOT NULL,
      posture INTEGER NOT NULL,
      flex_deg INTEGER NOT NULL,
      lat_deg INTEGER NOT NULL,
      is_backlog INTEGER NOT NULL DEFAULT 0,
      acknowledged INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_alerts_date_key
      ON alert_events (date_key, timestamp_ms DESC);

    CREATE TABLE IF NOT EXISTS ai_advice (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL,
      period_key TEXT NOT NULL,
      model_name TEXT NOT NULL,
      prompt_summary TEXT NOT NULL,
      advice_text TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_advice_scope_period
      ON ai_advice (scope, period_key, created_at_ms DESC);

    CREATE TABLE IF NOT EXISTS app_kv (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  return db;
}

/** Returns the initialized singleton SQLite database handle. */
export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = openAndMigrate();
  }
  return dbPromise;
}

function deltaHasCounts(delta: PostureDelta): boolean {
  return (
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
  );
}

async function insertDeltaStmt(
  db: SQLite.SQLiteDatabase,
  delta: PostureDelta
): Promise<void> {
  await db.runAsync(
    `INSERT INTO telemetry_deltas (
      date_key, timestamp_ms, sid, seq,
      worn_s, up_s, fwd_s, left_s, right_s, rec_s, move_s,
      n_fwd, n_left, n_right, n_rec, is_backlog
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      delta.dateKey,
      delta.timestampMs,
      delta.sid,
      delta.seq,
      delta.worn_s,
      delta.up_s,
      delta.fwd_s,
      delta.left_s,
      delta.right_s,
      delta.rec_s,
      delta.move_s,
      delta.n_fwd,
      delta.n_left,
      delta.n_right,
      delta.n_rec,
      delta.isBacklog ? 1 : 0,
    ]
  );
}

async function insertAlertStmt(
  db: SQLite.SQLiteDatabase,
  ev: AlertEventInput
): Promise<void> {
  await db.runAsync(
    `INSERT INTO alert_events (
      date_key, timestamp_ms, posture, flex_deg, lat_deg, is_backlog, acknowledged
    ) VALUES (?, ?, ?, ?, ?, ?, 0)`,
    [
      ev.dateKey,
      ev.timestampMs,
      ev.posture,
      ev.flexDeg,
      ev.latDeg,
      ev.isBacklog ? 1 : 0,
    ]
  );
}

/** Atomically stores a batch of real counter deltas, alert events, and latest accepted packet. */
export async function persistTelemetryDeltaBatch(
  deltas: PostureDelta[],
  alerts: AlertEventInput[],
  nextLastPacket: StatusPacket | null
): Promise<void> {
  if (deltas.length === 0 && alerts.length === 0 && !nextLastPacket) {
    return;
  }
  const db = await getDb();
  await db.withExclusiveTransactionAsync(async () => {
    for (const delta of deltas) {
      if (deltaHasCounts(delta)) {
        await insertDeltaStmt(db, delta);
      }
    }
    for (const ev of alerts) {
      await insertAlertStmt(db, ev);
    }
    if (nextLastPacket) {
      await db.runAsync(
        `INSERT INTO app_kv (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [SETTINGS_KEYS.LAST_PACKET, JSON.stringify(nextLastPacket)]
      );
    }
  });
}

interface AggRow {
  date_key: string;
  worn_s: number | null;
  up_s: number | null;
  fwd_s: number | null;
  left_s: number | null;
  right_s: number | null;
  rec_s: number | null;
  move_s: number | null;
  n_fwd: number | null;
  n_left: number | null;
  n_right: number | null;
  n_rec: number | null;
  backlog_rows: number | null;
  row_count: number | null;
}

function rowToSummary(dateKey: string, row: AggRow | null): DailySummary {
  const counts = {
    worn_s: row?.worn_s ?? 0,
    up_s: row?.up_s ?? 0,
    fwd_s: row?.fwd_s ?? 0,
    left_s: row?.left_s ?? 0,
    right_s: row?.right_s ?? 0,
    rec_s: row?.rec_s ?? 0,
    move_s: row?.move_s ?? 0,
    n_fwd: row?.n_fwd ?? 0,
    n_left: row?.n_left ?? 0,
    n_right: row?.n_right ?? 0,
    n_rec: row?.n_rec ?? 0,
  };
  return {
    dateKey,
    metrics: computePostureMetrics(counts),
    backlogRows: row?.backlog_rows ?? 0,
    hasData: (row?.row_count ?? 0) > 0,
  };
}

/** Aggregates all telemetry deltas for a given YYYY-MM-DD local date. */
export async function getDailySummary(dateKey: string): Promise<DailySummary> {
  const db = await getDb();
  const row = await db.getFirstAsync<AggRow>(
    `SELECT
      ? AS date_key,
      COALESCE(SUM(worn_s), 0) AS worn_s,
      COALESCE(SUM(up_s), 0) AS up_s,
      COALESCE(SUM(fwd_s), 0) AS fwd_s,
      COALESCE(SUM(left_s), 0) AS left_s,
      COALESCE(SUM(right_s), 0) AS right_s,
      COALESCE(SUM(rec_s), 0) AS rec_s,
      COALESCE(SUM(move_s), 0) AS move_s,
      COALESCE(SUM(n_fwd), 0) AS n_fwd,
      COALESCE(SUM(n_left), 0) AS n_left,
      COALESCE(SUM(n_right), 0) AS n_right,
      COALESCE(SUM(n_rec), 0) AS n_rec,
      COALESCE(SUM(is_backlog), 0) AS backlog_rows,
      COUNT(*) AS row_count
    FROM telemetry_deltas
    WHERE date_key = ?`,
    [dateKey, dateKey]
  );
  return rowToSummary(dateKey, row);
}

/** Aggregates telemetry deltas across an ordered list of YYYY-MM-DD keys. */
export async function getRangeSummaries(
  dateKeys: string[]
): Promise<DailySummary[]> {
  if (dateKeys.length === 0) {
    return [];
  }
  const db = await getDb();
  const placeholders = dateKeys.map(() => '?').join(',');
  const rows = await db.getAllAsync<AggRow>(
    `SELECT
      date_key,
      COALESCE(SUM(worn_s), 0) AS worn_s,
      COALESCE(SUM(up_s), 0) AS up_s,
      COALESCE(SUM(fwd_s), 0) AS fwd_s,
      COALESCE(SUM(left_s), 0) AS left_s,
      COALESCE(SUM(right_s), 0) AS right_s,
      COALESCE(SUM(rec_s), 0) AS rec_s,
      COALESCE(SUM(move_s), 0) AS move_s,
      COALESCE(SUM(n_fwd), 0) AS n_fwd,
      COALESCE(SUM(n_left), 0) AS n_left,
      COALESCE(SUM(n_right), 0) AS n_right,
      COALESCE(SUM(n_rec), 0) AS n_rec,
      COALESCE(SUM(is_backlog), 0) AS backlog_rows,
      COUNT(*) AS row_count
    FROM telemetry_deltas
    WHERE date_key IN (${placeholders})
    GROUP BY date_key`,
    dateKeys
  );

  const byKey = new Map<string, AggRow>();
  for (const row of rows) {
    byKey.set(row.date_key, row);
  }
  return dateKeys.map((dk) => rowToSummary(dk, byKey.get(dk) ?? null));
}

/** Returns distinct dates that have telemetry data, newest first. */
export async function getAvailableDateKeys(): Promise<string[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ date_key: string }>(
    `SELECT DISTINCT date_key FROM telemetry_deltas ORDER BY date_key DESC`
  );
  return rows.map((r) => r.date_key);
}

/** Fetches alert events, optionally filtered to a single dateKey. */
export async function getAlertEvents(
  dateKey?: string,
  limit = 100
): Promise<AlertEventRow[]> {
  const db = await getDb();
  const rows = dateKey
    ? await db.getAllAsync<{
        id: number;
        date_key: string;
        timestamp_ms: number;
        posture: number;
        flex_deg: number;
        lat_deg: number;
        is_backlog: number;
        acknowledged: number;
      }>(
        `SELECT id, date_key, timestamp_ms, posture, flex_deg, lat_deg, is_backlog, acknowledged
         FROM alert_events
         WHERE date_key = ?
         ORDER BY timestamp_ms DESC
         LIMIT ?`,
        [dateKey, limit]
      )
    : await db.getAllAsync<{
        id: number;
        date_key: string;
        timestamp_ms: number;
        posture: number;
        flex_deg: number;
        lat_deg: number;
        is_backlog: number;
        acknowledged: number;
      }>(
        `SELECT id, date_key, timestamp_ms, posture, flex_deg, lat_deg, is_backlog, acknowledged
         FROM alert_events
         ORDER BY timestamp_ms DESC
         LIMIT ?`,
        [limit]
      );

  return rows.map((r) => ({
    id: r.id,
    dateKey: r.date_key,
    timestampMs: r.timestamp_ms,
    posture: r.posture as PostureCode,
    flexDeg: r.flex_deg,
    latDeg: r.lat_deg,
    isBacklog: r.is_backlog === 1,
    acknowledged: r.acknowledged === 1,
  }));
}

export async function acknowledgeAlerts(dateKey?: string): Promise<void> {
  const db = await getDb();
  if (dateKey) {
    await db.runAsync(
      `UPDATE alert_events SET acknowledged = 1 WHERE date_key = ?`,
      [dateKey]
    );
  } else {
    await db.runAsync(`UPDATE alert_events SET acknowledged = 1`);
  }
}

export async function saveAiAdvice(
  input: Omit<AiAdviceRow, 'id'>
): Promise<AiAdviceRow> {
  const db = await getDb();
  const res = await db.runAsync(
    `INSERT INTO ai_advice (
      scope, period_key, model_name, prompt_summary, advice_text, created_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      input.scope,
      input.periodKey,
      input.modelName,
      input.promptSummary,
      input.adviceText,
      input.createdAtMs,
    ]
  );
  return {
    id: res.lastInsertRowId,
    ...input,
  };
}

export async function getAiAdviceList(
  scope?: 'daily' | 'weekly',
  limit = 20
): Promise<AiAdviceRow[]> {
  const db = await getDb();
  const rows = scope
    ? await db.getAllAsync<{
        id: number;
        scope: 'daily' | 'weekly';
        period_key: string;
        model_name: string;
        prompt_summary: string;
        advice_text: string;
        created_at_ms: number;
      }>(
        `SELECT id, scope, period_key, model_name, prompt_summary, advice_text, created_at_ms
         FROM ai_advice
         WHERE scope = ?
         ORDER BY created_at_ms DESC
         LIMIT ?`,
        [scope, limit]
      )
    : await db.getAllAsync<{
        id: number;
        scope: 'daily' | 'weekly';
        period_key: string;
        model_name: string;
        prompt_summary: string;
        advice_text: string;
        created_at_ms: number;
      }>(
        `SELECT id, scope, period_key, model_name, prompt_summary, advice_text, created_at_ms
         FROM ai_advice
         ORDER BY created_at_ms DESC
         LIMIT ?`,
        [limit]
      );

  return rows.map((r) => ({
    id: r.id,
    scope: r.scope,
    periodKey: r.period_key,
    modelName: r.model_name,
    promptSummary: r.prompt_summary,
    adviceText: r.advice_text,
    createdAtMs: r.created_at_ms,
  }));
}

export async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    `SELECT value FROM app_kv WHERE key = ?`,
    [key]
  );
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO app_kv (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value]
  );
}

/** Deletes all telemetry, alerts, AI advice, and persisted app state. */
export async function deleteAllData(): Promise<void> {
  const db = await getDb();
  await db.withExclusiveTransactionAsync(async () => {
    await db.execAsync(`
      DELETE FROM telemetry_deltas;
      DELETE FROM alert_events;
      DELETE FROM ai_advice;
      DELETE FROM app_kv;
    `);
  });
}

interface TelemetryRowSlim {
  timestamp_ms: number;
  up_s: number;
  fwd_s: number;
  left_s: number;
  right_s: number;
  rec_s: number;
  move_s: number;
}

/** Computes hour-by-hour correct vs bad durations for a date. */
export async function getDailyHourlyStats(
  dateKey: string
): Promise<DailyHourlyBucket[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<TelemetryRowSlim>(
    `SELECT timestamp_ms, up_s, fwd_s, left_s, right_s, rec_s, move_s
     FROM telemetry_deltas
     WHERE date_key = ?
     ORDER BY timestamp_ms ASC`,
    [dateKey]
  );

  const buckets: DailyHourlyBucket[] = Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    label: `${String(h).padStart(2, '0')}`,
    correctSec: 0,
    badSec: 0,
    movingSec: 0,
  }));

  for (const r of rows) {
    const hour = new Date(r.timestamp_ms).getHours();
    const bucket = buckets[hour];
    if (bucket) {
      bucket.correctSec += r.up_s;
      bucket.badSec += r.fwd_s + r.left_s + r.right_s + r.rec_s;
      bucket.movingSec += r.move_s;
    }
  }

  return buckets;
}
