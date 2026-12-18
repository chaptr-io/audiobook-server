import type { ListeningSession } from '../../db/schema';
import { buildBookCoverUrl } from '../../lib/serializers';

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function resolveTimeZone(tz?: string): string {
  if (!tz) return 'UTC';
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

export function createDateKeyFormatter(tz: string) {
  if (tz === 'UTC' || tz === 'Etc/UTC') {
    return (date: Date): string => {
      const y = date.getUTCFullYear();
      const m = String(date.getUTCMonth() + 1).padStart(2, '0');
      const d = String(date.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    };
  }
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return (date: Date): string => {
    const parts = fmt.formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  };
}

export function parseDateKey(dateKey: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  return {
    year: Number.isFinite(y) ? y! : 1970,
    month: Number.isFinite(m) ? m! : 1,
    day: Number.isFinite(d) ? d! : 1,
  };
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const { year, month, day } = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays, 12, 0, 0));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function weekdayIndexForDateKey(dateKey: string): number {
  const { year, month, day } = parseDateKey(dateKey);
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0)).getUTCDay();
}

export function weekdayLabelForDateKey(dateKey: string): string {
  return WEEKDAY_SHORT[weekdayIndexForDateKey(dateKey)] ?? 'Mon';
}

export function createHourFormatter(tz: string) {
  if (tz === 'UTC' || tz === 'Etc/UTC') {
    return (date: Date): number => date.getUTCHours();
  }
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: '2-digit',
    hourCycle: 'h23',
  });
  return (date: Date): number => {
    const parts = fmt.formatToParts(date);
    const raw = parts.find((p) => p.type === 'hour')?.value ?? '0';
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed % 24 : 0;
  };
}

export function computeStreaks(
  activeDateKeys: Set<string>,
  todayKey: string
): { currentStreakDays: number; longestStreakDays: number } {
  if (activeDateKeys.size === 0) {
    return { currentStreakDays: 0, longestStreakDays: 0 };
  }

  // Current streak: consecutive days ending today (or yesterday if not listened yet today)
  let currentStreakDays = 0;
  let cursor = activeDateKeys.has(todayKey)
    ? todayKey
    : activeDateKeys.has(addDaysToDateKey(todayKey, -1))
      ? addDaysToDateKey(todayKey, -1)
      : null;

  while (cursor && activeDateKeys.has(cursor)) {
    currentStreakDays++;
    cursor = addDaysToDateKey(cursor, -1);
  }

  // Longest streak across all active date keys
  const sorted = Array.from(activeDateKeys).sort();
  let longestStreakDays = 0;
  let run = 0;
  let prev: string | null = null;
  for (const key of sorted) {
    if (prev && addDaysToDateKey(prev, 1) === key) {
      run++;
    } else {
      run = 1;
    }
    if (run > longestStreakDays) longestStreakDays = run;
    prev = key;
  }

  return { currentStreakDays, longestStreakDays };
}

export function safeParseStringArray(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  } catch {
    return [];
  }
}

export function serializeListeningSession(
  s: ListeningSession,
  cover?: {
    coverPath: string | null | undefined;
    coverHash?: string | null | undefined;
    updatedAt?: string | null | undefined;
  }
) {
  return {
    id: s.id,
    bookId: s.bookId,
    libraryId: s.libraryId,
    bookTitle: s.bookTitle,
    bookAuthor: s.bookAuthor,
    coverUrl: buildBookCoverUrl(s.bookId, cover?.coverPath, cover?.coverHash, cover?.updatedAt),
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    timeListeningSec: Math.round(s.timeListeningSec * 100) / 100,
    startPositionSec: Math.round(s.startPositionSec * 100) / 100,
    endPositionSec: Math.round(s.endPositionSec * 100) / 100,
    playbackRate: s.playbackRate,
  };
}
