const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  return new Date(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0);
}

/** Formats a Date into local YYYY-MM-DD key. */
export function toLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Shifts a YYYY-MM-DD key by deltaDays (negative for past days). */
export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const dt = parseDateKey(dateKey);
  dt.setDate(dt.getDate() + deltaDays);
  return toLocalDateKey(dt);
}

/** Returns an ordered array of dateKeys ending at endDateKey (oldest first). */
export function getDateWindow(endDateKey: string, days: number): string[] {
  const result: string[] = [];
  for (let offset = -(days - 1); offset <= 0; offset += 1) {
    result.push(shiftDateKey(endDateKey, offset));
  }
  return result;
}

/** Returns the 7-day Mon..Sun week window containing dateKey (oldest first). */
export function getWeekWindowForDate(dateKey: string): string[] {
  const dt = parseDateKey(dateKey);
  const dow = dt.getDay(); // 0=Sun..6=Sat
  const daysSinceMonday = (dow + 6) % 7;
  const monday = new Date(dt);
  monday.setDate(dt.getDate() - daysSinceMonday);
  const out: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    out.push(toLocalDateKey(d));
  }
  return out;
}

/** Formats a YYYY-MM-DD key as "Sun, 20 Dec 2026". */
export function formatLongDateHeader(dateKey: string): string {
  const dt = parseDateKey(dateKey);
  const wk = WEEKDAY_SHORT[dt.getDay()] ?? '';
  const mon = MONTH_SHORT[dt.getMonth()] ?? '';
  return `${wk}, ${dt.getDate()} ${mon} ${dt.getFullYear()}`;
}

/** Formats a YYYY-MM-DD key into a single weekday letter ("S", "M", ...). */
export function formatWeekdayLetter(dateKey: string): string {
  const dt = parseDateKey(dateKey);
  return WEEKDAY_LETTER[dt.getDay()] ?? '';
}

/** Formats a YYYY-MM-DD key into day-of-month number string ("20"). */
export function formatDayNumber(dateKey: string): string {
  return String(parseDateKey(dateKey).getDate());
}

/** Formats a YYYY-MM-DD key into a short weekday label like "Sun". */
export function formatShortDay(dateKey: string): string {
  const dt = parseDateKey(dateKey);
  return WEEKDAY_SHORT[dt.getDay()] ?? '';
}

/** Formats a YYYY-MM-DD key into a readable label like "20 Dec 2026". */
export function formatReadableDate(dateKey: string): string {
  const dt = parseDateKey(dateKey);
  const mon = MONTH_SHORT[dt.getMonth()] ?? '';
  return `${dt.getDate()} ${mon} ${dt.getFullYear()}`;
}

/** Formats a duration in seconds using plain words (e.g. "1 h 20 min", "12 min", "45 s"). */
export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe === 0) {
    return '0 min';
  }
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  if (hours > 0) {
    return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`;
  }
  if (mins > 0) {
    return `${mins} min`;
  }
  return `${secs} s`;
}

/** Compact chip duration format (e.g. "1h 20m", "12m", "45s"). */
export function formatCompactDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe === 0) {
    return '0m';
  }
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h${mins}m` : `${hours}h`;
  }
  if (mins > 0) {
    return `${mins}m`;
  }
  return `${secs}s`;
}

/** Formats a timestamp in ms to local HH:MM:SS. */
export function formatTimeOfDay(timestampMs: number): string {
  const dt = new Date(timestampMs);
  return dt.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
