import type { RNLlamaOAICompatibleMessage } from 'llama.rn';
import { MOVING_TIME_LABEL } from '@/ble/protocol';
import type {
  AlertEventRow,
  DailyHourlyBucket,
  DailySummary,
} from '@/db/database';
import { formatDuration } from '@/utils/date';

export interface DailyAdviceInputJson {
  date: string;
  posture_score_pct: number;
  worn_min: number;
  work_min: number;
  upright_min: number;
  bad_min: number;
  moving_min: number;
  forward_lean_min: number;
  left_lean_min: number;
  right_lean_min: number;
  reclined_min: number;
  alerts_total: number;
  alerts_forward: number;
  alerts_left: number;
  alerts_right: number;
  alerts_reclined: number;
  dominant_bad_posture: string;
  peak_hour: string;
  peak_hour_bad_min: number;
  logged_alert_events: number;
}

export interface WeeklyAdviceInputJson {
  days_logged: number;
  avg_score_pct: number;
  change_vs_prev_pp: number;
  total_worn_min: number;
  total_work_min: number;
  total_upright_min: number;
  total_bad_min: number;
  total_moving_min: number;
  total_alerts: number;
  best_day: string;
  best_score_pct: number;
  worst_day: string;
  worst_score_pct: number;
  dominant_bad_posture: string;
  dominant_bad_min: number;
}

function toMins(sec: number): number {
  return Math.round(sec / 60);
}

function getDominantBadPosture(counts: {
  fwd: number;
  left: number;
  right: number;
  rec: number;
}): { label: string; seconds: number } {
  const pairs: [string, number][] = [
    ['Forward lean', counts.fwd],
    ['Left lean', counts.left],
    ['Right lean', counts.right],
    ['Reclined', counts.rec],
  ];
  pairs.sort((a, b) => b[1] - a[1]);
  const top = pairs[0];
  return top && top[1] > 0
    ? { label: top[0], seconds: top[1] }
    : { label: 'None', seconds: 0 };
}

export function buildDailyAdviceInputJson(
  summary: DailySummary,
  alerts: AlertEventRow[],
  hourly?: DailyHourlyBucket[] | null
): DailyAdviceInputJson {
  const m = summary.metrics;
  const dom = getDominantBadPosture(m);
  const dayAlerts = alerts.filter((a) => a.dateKey === summary.dateKey).length;

  let peakHourLabel = 'None';
  let peakBadSec = 0;
  if (hourly) {
    for (const h of hourly) {
      if (h.badSec > peakBadSec) {
        peakBadSec = h.badSec;
        peakHourLabel = `${h.label}:00`;
      }
    }
  }

  return {
    date: summary.dateKey,
    posture_score_pct: Math.round(m.postureScore * 10) / 10,
    worn_min: toMins(m.wornTime),
    work_min: toMins(m.workTime),
    upright_min: toMins(m.correctPosture),
    bad_min: toMins(m.badPosture),
    moving_min: toMins(m.movingTime),
    forward_lean_min: toMins(m.fwd),
    left_lean_min: toMins(m.left),
    right_lean_min: toMins(m.right),
    reclined_min: toMins(m.rec),
    alerts_total: m.nFwd + m.nLeft + m.nRight + m.nRec,
    alerts_forward: m.nFwd,
    alerts_left: m.nLeft,
    alerts_right: m.nRight,
    alerts_reclined: m.nRec,
    dominant_bad_posture: dom.label,
    peak_hour: peakHourLabel,
    peak_hour_bad_min: toMins(peakBadSec),
    logged_alert_events: dayAlerts,
  };
}

export function buildWeeklyAdviceInputJson(
  days: DailySummary[],
  scoreDelta: number
): WeeklyAdviceInputJson {
  const active = days.filter((d) => d.hasData && d.metrics.workTime > 0);
  let worn = 0;
  let work = 0;
  let up = 0;
  let bad = 0;
  let move = 0;
  let fwd = 0;
  let left = 0;
  let right = 0;
  let rec = 0;
  let alerts = 0;

  let best: DailySummary | null = null;
  let worst: DailySummary | null = null;

  for (const d of active) {
    const m = d.metrics;
    worn += m.wornTime;
    work += m.workTime;
    up += m.correctPosture;
    bad += m.badPosture;
    move += m.movingTime;
    fwd += m.fwd;
    left += m.left;
    right += m.right;
    rec += m.rec;
    alerts += m.nFwd + m.nLeft + m.nRight + m.nRec;
    if (!best || m.postureScore > best.metrics.postureScore) best = d;
    if (!worst || m.postureScore < worst.metrics.postureScore) worst = d;
  }

  const dom = getDominantBadPosture({ fwd, left, right, rec });

  return {
    days_logged: active.length,
    avg_score_pct:
      work > 0 ? Math.round(((100 * up) / work) * 10) / 10 : 0,
    change_vs_prev_pp: Math.round(scoreDelta * 10) / 10,
    total_worn_min: toMins(worn),
    total_work_min: toMins(work),
    total_upright_min: toMins(up),
    total_bad_min: toMins(bad),
    total_moving_min: toMins(move),
    total_alerts: alerts,
    best_day: best?.dateKey ?? 'None',
    best_score_pct: best ? Math.round(best.metrics.postureScore * 10) / 10 : 0,
    worst_day: worst?.dateKey ?? 'None',
    worst_score_pct: worst
      ? Math.round(worst.metrics.postureScore * 10) / 10
      : 0,
    dominant_bad_posture: dom.label,
    dominant_bad_min: toMins(dom.seconds),
  };
}

function actionForPostureLabel(label: string): string {
  switch (label) {
    case 'Forward lean':
      return 'Raise your screen to eye level and bring your keyboard closer so your chin stays stacked above your ribs.';
    case 'Left lean':
      return 'Balance weight evenly across both sit-bones and check that your left armrest is not lower than your desk.';
    case 'Right lean':
      return 'Center your mouse closer to your midline so your right shoulder does not drift outward.';
    case 'Reclined':
      return 'Sit back into lumbar support at belt height instead of sliding forward and slumping.';
    default:
      return 'Keep alternating focused upright desk blocks with brief standing or walking breaks.';
  }
}

/** Rule-based 4-part fallback advice grounded strictly in the daily input JSON. */
export function buildFallbackDailyAdvice(input: DailyAdviceInputJson): string {
  const slipDetail =
    input.dominant_bad_posture === 'None'
      ? `You kept bad posture at ${input.bad_min} min across ${input.work_min} min of desk work, with ${input.alerts_total} alerts.`
      : `${input.dominant_bad_posture} was your main slip (${input.bad_min} min total bad posture; Forward ${input.forward_lean_min} min, Left ${input.left_lean_min} min, Right ${input.right_lean_min} min, Reclined ${input.reclined_min} min) across ${input.alerts_total} alerts.`;

  const peakLine =
    input.peak_hour === 'None'
      ? `Moving time was ${input.moving_min} min (${MOVING_TIME_LABEL}).`
      : `Most slouching happened around ${input.peak_hour} (${input.peak_hour_bad_min} min), with ${input.moving_min} min in ${MOVING_TIME_LABEL}.`;

  return [
    `1. Summary: On ${input.date}, your posture score was ${input.posture_score_pct}% over ${input.worn_min} min worn (${input.upright_min} min upright, ${input.moving_min} min moving).`,
    `2. Main Slip: ${slipDetail}`,
    `3. Peak Window: ${peakLine}`,
    `4. Next Action: ${actionForPostureLabel(input.dominant_bad_posture)}`,
  ].join('\n\n');
}

/** Rule-based 4-part fallback advice grounded strictly in the weekly input JSON. */
export function buildFallbackWeeklyAdvice(
  input: WeeklyAdviceInputJson
): string {
  const deltaPrefix = input.change_vs_prev_pp >= 0 ? '+' : '';
  return [
    `1. Summary: Across ${input.days_logged} active days, you averaged ${input.avg_score_pct}% (${deltaPrefix}${input.change_vs_prev_pp} pp change) over ${input.total_worn_min} min worn and ${input.total_moving_min} min moving.`,
    `2. Main Slip: ${input.dominant_bad_posture} led your ${input.total_bad_min} min of bad posture (${input.dominant_bad_min} min) with ${input.total_alerts} total alerts.`,
    `3. Range: Best day was ${input.best_day} (${input.best_score_pct}%), lowest day was ${input.worst_day} (${input.worst_score_pct}%).`,
    `4. Next Action: ${actionForPostureLabel(input.dominant_bad_posture)}`,
  ].join('\n\n');
}

function collectAllowedNumbers(value: unknown, out: Set<number>): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.add(Math.abs(value));
    out.add(Math.round(Math.abs(value)));
    out.add(Math.floor(Math.abs(value)));
    out.add(Math.ceil(Math.abs(value)));
    return;
  }
  if (typeof value === 'string') {
    const matches = value.match(/\d+(?:\.\d+)?/g);
    if (matches) {
      for (const m of matches) {
        const parsed = Number.parseFloat(m);
        if (Number.isFinite(parsed)) {
          out.add(parsed);
          out.add(Math.round(parsed));
        }
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectAllowedNumbers(item, out);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) {
      collectAllowedNumbers(v, out);
    }
  }
}

/**
 * Rejects any model answer containing a number not present in the input JSON
 * (ignoring structural 1./2./3./4. section heading prefixes).
 */
export function validateAdviceNumbers(
  adviceText: string,
  inputJson: object
): { valid: boolean; invalidNumbers: string[] } {
  const allowed = new Set<number>();
  collectAllowedNumbers(inputJson, allowed);

  const stripped = adviceText.replace(/^\s*[1-4]\.\s+/gm, '');
  const matches = stripped.match(/\d+(?:\.\d+)?/g) ?? [];
  const invalidNumbers: string[] = [];

  for (const token of matches) {
    const num = Number.parseFloat(token);
    if (!Number.isFinite(num)) continue;
    const rounded1 = Math.round(num * 10) / 10;
    if (!allowed.has(num) && !allowed.has(rounded1)) {
      invalidNumbers.push(token);
    }
  }

  return {
    valid: invalidNumbers.length === 0,
    invalidNumbers,
  };
}

export function summarizeDailyMetrics(summary: DailySummary): string {
  const m = summary.metrics;
  return [
    `Date ${summary.dateKey}`,
    `Score ${m.postureScore.toFixed(1)}%`,
    `Worn ${formatDuration(m.wornTime)}`,
    `Work ${formatDuration(m.workTime)}`,
    `Upright ${formatDuration(m.correctPosture)}`,
    `Bad ${formatDuration(m.badPosture)}`,
    `Alerts ${m.nFwd + m.nLeft + m.nRight + m.nRec}`,
  ].join(' · ');
}

export function buildDailyAdviceMessages(
  inputJson: DailyAdviceInputJson
): RNLlamaOAICompatibleMessage[] {
  return [
    {
      role: 'system',
      content:
        'You are TrunkGuard, an offline posture coach. Reply in exact 4-part format:\n1. Summary: ...\n2. Main Slip: ...\n3. Peak Window: ...\n4. Next Action: ...\nUse ONLY numbers present in the JSON below. Do not invent any new numbers, durations, or counts. Keep under 140 words.',
    },
    {
      role: 'user',
      content: `Daily posture JSON:\n${JSON.stringify(inputJson, null, 2)}`,
    },
  ];
}

export function summarizeWeeklyMetrics(days: DailySummary[]): string {
  const active = days.filter((d) => d.hasData && d.metrics.workTime > 0);
  if (active.length === 0) {
    return 'No active posture days recorded in this 7-day window';
  }
  const avgScore =
    active.reduce((acc, d) => acc + d.metrics.postureScore, 0) / active.length;
  const totalWorn = active.reduce((acc, d) => acc + d.metrics.wornTime, 0);
  return `${active.length} active days · Avg score ${avgScore.toFixed(1)}% · Worn ${formatDuration(totalWorn)}`;
}

export function buildWeeklyAdviceMessages(
  inputJson: WeeklyAdviceInputJson
): RNLlamaOAICompatibleMessage[] {
  return [
    {
      role: 'system',
      content:
        'You are TrunkGuard, an offline posture coach. Reply in exact 4-part format:\n1. Summary: ...\n2. Main Slip: ...\n3. Range: ...\n4. Next Action: ...\nUse ONLY numbers present in the JSON below. Do not invent any new numbers. Keep under 150 words.',
    },
    {
      role: 'user',
      content: `Weekly posture JSON:\n${JSON.stringify(inputJson, null, 2)}`,
    },
  ];
}
