import type { PostureCode } from '@/ble/protocol';

export const POSTURE_COOLDOWN_MS = 60_000;

/**
 * Returns true if a posture notification is permitted under the fixed
 * 60-second per-posture rate limit.
 */
export function canNotifyPosture(
  posture: PostureCode,
  nowMs: number,
  lastNotifiedByPosture: Partial<Record<PostureCode, number>>
): boolean {
  const prev = lastNotifiedByPosture[posture];
  if (prev !== undefined && nowMs - prev < POSTURE_COOLDOWN_MS) {
    return false;
  }
  return true;
}

/**
 * Formats the reconnect/backlog summary notification text when alerts occurred while away.
 */
export function formatAwayAlertSummary(count: number): string {
  return count === 1
    ? '1 alert while you were away'
    : `${count} alerts while you were away`;
}
