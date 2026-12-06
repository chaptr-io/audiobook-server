import {
  addDaysToDateKey,
  MONTH_NAMES,
  parseDateKey,
  weekdayLabelForDateKey,
} from './date-utils';

export type StatsRange = '7d' | '30d' | '90d' | 'year' | 'all';
export type TrendGranularity = 'daily' | 'weekly' | 'monthly';

export interface TrendPoint {
  date: string;
  label: string;
  seconds: number;
  minutes: number;
}

export interface HourlyListeningBucket {
  hour: number;
  label: string;
  seconds: number;
  percentage: number;
}

export interface BookLengthBucket {
  key: 'short' | 'medium' | 'long' | 'epic';
  label: string;
  sublabel: string;
  count: number;
  percentage: number;
}

export interface RangeBounds {
  startDateKey: string | null;
  endDateKey: string;
  dayCount: number | null;
  granularity: TrendGranularity;
}

export function daysBetweenDateKeys(startKey: string, endKey: string): number {
  const s = parseDateKey(startKey);
  const e = parseDateKey(endKey);
  const startUtc = Date.UTC(s.year, s.month - 1, s.day, 12, 0, 0);
  const endUtc = Date.UTC(e.year, e.month - 1, e.day, 12, 0, 0);
  return Math.max(0, Math.round((endUtc - startUtc) / 86_400_000));
}

export function resolveStatsRangeBounds(range: StatsRange, todayKey: string): RangeBounds {
  if (range === '7d') {
    return {
      startDateKey: addDaysToDateKey(todayKey, -6),
      endDateKey: todayKey,
      dayCount: 7,
      granularity: 'daily',
    };
  }
  if (range === '30d') {
    return {
      startDateKey: addDaysToDateKey(todayKey, -29),
      endDateKey: todayKey,
      dayCount: 30,
      granularity: 'daily',
    };
  }
  if (range === '90d') {
    return {
      startDateKey: addDaysToDateKey(todayKey, -89),
      endDateKey: todayKey,
      dayCount: 90,
      granularity: 'daily',
    };
  }
  if (range === 'year') {
    const { year } = parseDateKey(todayKey);
    const startDateKey = `${year}-01-01`;
    return {
      startDateKey,
      endDateKey: todayKey,
      dayCount: daysBetweenDateKeys(startDateKey, todayKey) + 1,
      granularity: 'weekly',
    };
  }
  return {
    startDateKey: null,
    endDateKey: todayKey,
    dayCount: null,
    granularity: 'monthly',
  };
}

function formatShortMonthDay(dateKey: string): string {
  const { month, day } = parseDateKey(dateKey);
  const monthShort = (MONTH_NAMES[month - 1] ?? 'Jan').slice(0, 3);
  return `${monthShort} ${day}`;
}

export function buildTrendSeries(
  dailySeconds: Map<string, number>,
  range: StatsRange,
  todayKey: string
): { granularity: TrendGranularity; points: TrendPoint[] } {
  const bounds = resolveStatsRangeBounds(range, todayKey);

  if (bounds.granularity === 'daily' && bounds.startDateKey && bounds.dayCount) {
    const points: TrendPoint[] = [];
    for (let i = 0; i < bounds.dayCount; i++) {
      const dateKey = addDaysToDateKey(bounds.startDateKey, i);
      const sec = dailySeconds.get(dateKey) ?? 0;
      const label =
        range === '7d' ? weekdayLabelForDateKey(dateKey) : formatShortMonthDay(dateKey);
      points.push({
        date: dateKey,
        label,
        seconds: Math.round(sec * 100) / 100,
        minutes: Math.round(sec / 60),
      });
    }
    return { granularity: 'daily', points };
  }

  if (bounds.granularity === 'weekly' && bounds.startDateKey) {
    const points: TrendPoint[] = [];
    let cursor = bounds.startDateKey;
    while (cursor <= todayKey) {
      let bucketSec = 0;
      for (let d = 0; d < 7; d++) {
        const dayKey = addDaysToDateKey(cursor, d);
        if (dayKey > todayKey) break;
        bucketSec += dailySeconds.get(dayKey) ?? 0;
      }
      points.push({
        date: cursor,
        label: formatShortMonthDay(cursor),
        seconds: Math.round(bucketSec * 100) / 100,
        minutes: Math.round(bucketSec / 60),
      });
      cursor = addDaysToDateKey(cursor, 7);
    }
    return { granularity: 'weekly', points };
  }

  // Monthly buckets for 'all'
  const monthlyTotals = new Map<string, number>();
  let earliestYM: string | null = null;
  for (const [dateKey, sec] of dailySeconds.entries()) {
    if (sec < 1) continue;
    const ym = dateKey.slice(0, 7);
    monthlyTotals.set(ym, (monthlyTotals.get(ym) ?? 0) + sec);
    if (!earliestYM || ym < earliestYM) {
      earliestYM = ym;
    }
  }

  const todayParts = parseDateKey(todayKey);
  const currentYM = `${todayParts.year}-${String(todayParts.month).padStart(2, '0')}`;

  if (!earliestYM) {
    // Return last 6 empty months
    const points: TrendPoint[] = [];
    for (let offset = -5; offset <= 0; offset++) {
      const dt = new Date(Date.UTC(todayParts.year, todayParts.month - 1 + offset, 1, 12, 0, 0));
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth() + 1;
      const ym = `${y}-${String(m).padStart(2, '0')}`;
      points.push({
        date: `${ym}-01`,
        label: `${(MONTH_NAMES[m - 1] ?? 'Jan').slice(0, 3)} ${String(y).slice(2)}`,
        seconds: 0,
        minutes: 0,
      });
    }
    return { granularity: 'monthly', points };
  }

  const startParts = parseDateKey(`${earliestYM}-01`);
  const points: TrendPoint[] = [];
  let y = startParts.year;
  let m = startParts.month;
  // Cap at 60 months (5 years) to prevent runaway arrays from bad timestamps
  const maxMonths = 60;
  let count = 0;
  while (count < maxMonths) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    const sec = monthlyTotals.get(ym) ?? 0;
    points.push({
      date: `${ym}-01`,
      label: `${(MONTH_NAMES[m - 1] ?? 'Jan').slice(0, 3)} ${String(y).slice(2)}`,
      seconds: Math.round(sec * 100) / 100,
      minutes: Math.round(sec / 60),
    });
    if (ym >= currentYM) break;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    count++;
  }
  return { granularity: 'monthly', points };
}

function formatHourLabel(hour: number): string {
  if (hour === 0) return '12a';
  if (hour < 12) return `${hour}a`;
  if (hour === 12) return '12p';
  return `${hour - 12}p`;
}

export function computeHourlyBreakdown(
  sessions: Array<{ startedAt: string; timeListeningSec: number }>,
  toHour: (date: Date) => number
): HourlyListeningBucket[] {
  const totals = new Array<number>(24).fill(0);
  let grandTotal = 0;
  for (const s of sessions) {
    const sec = Math.max(0, s.timeListeningSec);
    if (sec < 1) continue;
    const h = toHour(new Date(s.startedAt));
    if (h >= 0 && h < 24) {
      totals[h] = (totals[h] ?? 0) + sec;
      grandTotal += sec;
    }
  }
  return totals.map((sec, hour) => ({
    hour,
    label: formatHourLabel(hour),
    seconds: Math.round(sec * 100) / 100,
    percentage: grandTotal > 0 ? Math.round((sec / grandTotal) * 1000) / 10 : 0,
  }));
}

export interface PaceInsightsInput {
  finishedBooks: Array<{
    bookId: string;
    durationSec: number;
    finishedAt: string | null;
  }>;
  inProgressBooks: Array<{
    bookId: string;
    durationSec: number;
    positionSec: number;
  }>;
  firstSessionByBook: Map<string, string>;
  dailySeconds: Map<string, number>;
  todayKey: string;
}

export interface PaceInsightsResult {
  completionRate: number;
  finishedCount: number;
  inProgressCount: number;
  avgBookDurationSec: number;
  avgDaysToFinish: number | null;
  inProgressRemainingSec: number;
  recentDailyPaceSec: number;
  estimatedBacklogDays: number | null;
}

export function computeCompletionAndPace(input: PaceInsightsInput): PaceInsightsResult {
  const finishedCount = input.finishedBooks.length;
  const inProgressCount = input.inProgressBooks.length;
  const totalStarted = finishedCount + inProgressCount;
  const completionRate =
    totalStarted > 0 ? Math.round((finishedCount / totalStarted) * 100) : 0;

  let finishedDurationSum = 0;
  let finishedDurationCount = 0;
  let daysToFinishSum = 0;
  let daysToFinishCount = 0;

  for (const b of input.finishedBooks) {
    if (b.durationSec > 0) {
      finishedDurationSum += b.durationSec;
      finishedDurationCount++;
    }
    if (b.finishedAt) {
      const firstStarted = input.firstSessionByBook.get(b.bookId);
      if (firstStarted) {
        const diffMs = Date.parse(b.finishedAt) - Date.parse(firstStarted);
        if (Number.isFinite(diffMs) && diffMs >= 0) {
          const days = Math.max(0.1, diffMs / 86_400_000);
          if (days <= 365) {
            daysToFinishSum += days;
            daysToFinishCount++;
          }
        }
      }
    }
  }

  const avgBookDurationSec =
    finishedDurationCount > 0 ? Math.round(finishedDurationSum / finishedDurationCount) : 0;
  const avgDaysToFinish =
    daysToFinishCount > 0
      ? Math.round((daysToFinishSum / daysToFinishCount) * 10) / 10
      : null;

  let inProgressRemainingSec = 0;
  for (const b of input.inProgressBooks) {
    const remaining = Math.max(0, b.durationSec - b.positionSec);
    inProgressRemainingSec += remaining;
  }

  // Recent 30-day daily average pace
  let last30Sec = 0;
  for (let offset = -29; offset <= 0; offset++) {
    const key = addDaysToDateKey(input.todayKey, offset);
    last30Sec += input.dailySeconds.get(key) ?? 0;
  }
  const recentDailyPaceSec = Math.round((last30Sec / 30) * 100) / 100;
  const estimatedBacklogDays =
    inProgressRemainingSec > 0 && recentDailyPaceSec >= 60
      ? Math.ceil(inProgressRemainingSec / recentDailyPaceSec)
      : null;

  return {
    completionRate,
    finishedCount,
    inProgressCount,
    avgBookDurationSec,
    avgDaysToFinish,
    inProgressRemainingSec: Math.round(inProgressRemainingSec),
    recentDailyPaceSec,
    estimatedBacklogDays,
  };
}

export function bucketBookLengths(durationsSec: number[]): BookLengthBucket[] {
  let short = 0;
  let medium = 0;
  let long = 0;
  let epic = 0;

  for (const sec of durationsSec) {
    if (!Number.isFinite(sec) || sec <= 0) continue;
    const hours = sec / 3600;
    if (hours < 5) short++;
    else if (hours < 12) medium++;
    else if (hours < 24) long++;
    else epic++;
  }

  const total = short + medium + long + epic;
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

  return [
    { key: 'short', label: 'Short', sublabel: '< 5h', count: short, percentage: pct(short) },
    { key: 'medium', label: 'Medium', sublabel: '5–12h', count: medium, percentage: pct(medium) },
    { key: 'long', label: 'Long', sublabel: '12–24h', count: long, percentage: pct(long) },
    { key: 'epic', label: 'Epic', sublabel: '24h+', count: epic, percentage: pct(epic) },
  ];
}
