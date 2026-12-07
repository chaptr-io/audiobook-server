import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { books, listeningSessions, progress } from '../../db/schema';
import { computeWeakEtag } from '../../lib/etag';
import {
  buildAccessibleBooksConditions,
  canAccessBook,
  canAccessLibrary,
  getAccessScopeEtagKey,
  isContentRestricted,
} from '../../lib/permissions';
import type { AuthContext } from '../../types';
import { buildTrendSeries, resolveStatsRangeBounds, type StatsRange } from './aggregations';
import {
  addDaysToDateKey,
  computeStreaks,
  createDateKeyFormatter,
  createHourFormatter,
  parseDateKey,
  serializeListeningSession,
  WEEKDAY_SHORT,
  weekdayIndexForDateKey,
  weekdayLabelForDateKey,
} from './date-utils';

export interface UserStatsQueryParams {
  tz: string;
  todayKey: string;
  libraryId?: string;
  range: StatsRange;
}

export function computeUserStatsEtag(
  db: AppDatabase,
  auth: AuthContext,
  params: UserStatsQueryParams
): string {
  const { tz, todayKey, libraryId, range } = params;
  const scope = buildAccessibleBooksConditions(auth, libraryId);

  const sessionConditions = [eq(listeningSessions.userId, auth.userId)];
  if (libraryId) {
    sessionConditions.push(eq(listeningSessions.libraryId, libraryId));
  }

  const sessionStamp = scope.impossible
    ? { count: 0, maxEndedAt: '', maxStartedAt: '', maxUpdatedAt: '' }
    : db
        .select({
          count: sql<number>`count(*)`,
          maxEndedAt: sql<string>`coalesce(max(${listeningSessions.endedAt}), '')`,
          maxStartedAt: sql<string>`coalesce(max(${listeningSessions.startedAt}), '')`,
          maxUpdatedAt: sql<string>`coalesce(max(${listeningSessions.updatedAt}), '')`,
        })
        .from(listeningSessions)
        .where(and(...sessionConditions))
        .get();

  const finishedStamp = scope.impossible
    ? { count: 0, maxUpdatedAt: '' }
    : db
        .select({
          count: sql<number>`count(*)`,
          maxUpdatedAt: sql<string>`coalesce(max(${progress.serverUpdatedAt}), '')`,
        })
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), eq(progress.isFinished, true)))
        .get();

  return computeWeakEtag([
    'stats-me-v1',
    auth.userId,
    getAccessScopeEtagKey(auth),
    libraryId,
    range,
    tz,
    todayKey,
    sessionStamp?.count ?? 0,
    sessionStamp?.maxEndedAt ?? '',
    sessionStamp?.maxStartedAt ?? '',
    sessionStamp?.maxUpdatedAt ?? '',
    finishedStamp?.count ?? 0,
    finishedStamp?.maxUpdatedAt ?? '',
  ]);
}

export function buildUserStats(db: AppDatabase, auth: AuthContext, params: UserStatsQueryParams) {
  const { tz, todayKey, libraryId, range } = params;
  const toDateKey = createDateKeyFormatter(tz);
  const currentYear = parseDateKey(todayKey).year;
  const rangeBounds = resolveStatsRangeBounds(range, todayKey);

  const scope = buildAccessibleBooksConditions(auth, libraryId);
  const restricted = isContentRestricted(auth);

  const sessionConditions = [eq(listeningSessions.userId, auth.userId)];
  if (libraryId) {
    sessionConditions.push(eq(listeningSessions.libraryId, libraryId));
  }

  const sessionRows = scope.impossible
    ? []
    : db
        .select({
          session: listeningSessions,
          bookIdJoined: books.id,
          bookLibraryId: books.libraryId,
          bookExplicit: books.explicit,
          coverPath: books.coverPath,
          coverHash: books.coverHash,
          bookUpdatedAt: books.updatedAt,
        })
        .from(listeningSessions)
        .leftJoin(books, eq(listeningSessions.bookId, books.id))
        .where(and(...sessionConditions))
        .orderBy(desc(listeningSessions.endedAt), desc(listeningSessions.startedAt))
        .all()
        .filter((r) => {
          if (!restricted) return true;
          if (r.bookIdJoined) {
            return canAccessBook(auth, {
              libraryId: r.bookLibraryId,
              explicit: Boolean(r.bookExplicit),
              missingAt: null,
            });
          }
          return canAccessLibrary(auth, r.session.libraryId);
        });

  const finishedRows = scope.impossible
    ? []
    : db
        .select({
          bookId: progress.bookId,
          finishedAt: progress.finishedAt,
          creditDuration: progress.creditDuration,
          durationSec: books.durationSec,
          libraryId: books.libraryId,
        })
        .from(progress)
        .innerJoin(books, eq(progress.bookId, books.id))
        .where(
          and(eq(progress.userId, auth.userId), eq(progress.isFinished, true), ...scope.conditions)
        )
        .all();

  const toHour = createHourFormatter(tz);
  const dailySeconds = new Map<string, number>();
  const loggedByBook = new Map<string, number>();
  const yearsSet = new Set<number>([currentYear]);
  const timeOfDaySec: Record<'morning' | 'afternoon' | 'evening' | 'night', number> = {
    morning: 0,
    afternoon: 0,
    evening: 0,
    night: 0,
  };
  let trackedListeningSec = 0;
  let effectiveBookListeningSec = 0;

  for (const row of sessionRows) {
    const sec = Math.max(0, row.session.timeListeningSec);
    const rate = row.session.playbackRate > 0 ? row.session.playbackRate : 1;
    trackedListeningSec += sec;
    effectiveBookListeningSec += sec * rate;

    if (row.session.bookId) {
      loggedByBook.set(row.session.bookId, (loggedByBook.get(row.session.bookId) ?? 0) + sec);
    }

    if (sec >= 1) {
      const startedDate = new Date(row.session.startedAt);
      const key = toDateKey(startedDate);
      dailySeconds.set(key, (dailySeconds.get(key) ?? 0) + sec);
      yearsSet.add(parseDateKey(key).year);

      const hour = toHour(startedDate);
      if (hour >= 5 && hour < 12) timeOfDaySec.morning += sec;
      else if (hour >= 12 && hour < 17) timeOfDaySec.afternoon += sec;
      else if (hour >= 17 && hour < 22) timeOfDaySec.evening += sec;
      else timeOfDaySec.night += sec;
    }
  }

  const avgPlaybackRate =
    trackedListeningSec > 0
      ? Math.round((effectiveBookListeningSec / trackedListeningSec) * 100) / 100
      : 1;

  const totalTodSec =
    timeOfDaySec.morning + timeOfDaySec.afternoon + timeOfDaySec.evening + timeOfDaySec.night;
  const timeOfDayBreakdown: Array<{
    key: 'morning' | 'afternoon' | 'evening' | 'night';
    label: string;
    seconds: number;
    percentage: number;
  }> = [
    {
      key: 'morning',
      label: 'Morning',
      seconds: Math.round(timeOfDaySec.morning * 100) / 100,
      percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.morning / totalTodSec) * 100) : 0,
    },
    {
      key: 'afternoon',
      label: 'Afternoon',
      seconds: Math.round(timeOfDaySec.afternoon * 100) / 100,
      percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.afternoon / totalTodSec) * 100) : 0,
    },
    {
      key: 'evening',
      label: 'Evening',
      seconds: Math.round(timeOfDaySec.evening * 100) / 100,
      percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.evening / totalTodSec) * 100) : 0,
    },
    {
      key: 'night',
      label: 'Night',
      seconds: Math.round(timeOfDaySec.night * 100) / 100,
      percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.night / totalTodSec) * 100) : 0,
    },
  ];

  const weekdayTotals = new Array<number>(7).fill(0);
  const weekdayActiveCounts = new Array<number>(7).fill(0);
  for (const [dateKey, sec] of dailySeconds.entries()) {
    if (sec >= 1) {
      const dow = weekdayIndexForDateKey(dateKey);
      weekdayTotals[dow] = (weekdayTotals[dow] ?? 0) + sec;
      weekdayActiveCounts[dow] = (weekdayActiveCounts[dow] ?? 0) + 1;
    }
  }
  const weekdayBreakdown = WEEKDAY_SHORT.map((label, dayIndex) => {
    const totalSec = weekdayTotals[dayIndex] ?? 0;
    const count = weekdayActiveCounts[dayIndex] ?? 0;
    return {
      dayIndex,
      label,
      totalSeconds: Math.round(totalSec * 100) / 100,
      avgSeconds: count > 0 ? Math.round((totalSec / count) * 100) / 100 : 0,
    };
  });

  // Calculate credited duration for manually-finished books (never double-counting logged sessions)
  let finishedCreditSec = 0;
  let booksFinishedThisYear = 0;
  let rangeBooksFinished = 0;
  let rangeCreditedSec = 0;
  for (const f of finishedRows) {
    const finishedDateKey = f.finishedAt ? toDateKey(new Date(f.finishedAt)) : null;
    if (finishedDateKey) {
      const finishedYear = parseDateKey(finishedDateKey).year;
      yearsSet.add(finishedYear);
      if (finishedYear === currentYear) {
        booksFinishedThisYear++;
      }
    }
    const inRange =
      rangeBounds.startDateKey === null ||
      (finishedDateKey !== null && finishedDateKey >= rangeBounds.startDateKey);
    if (inRange) {
      rangeBooksFinished++;
    }
    if (f.creditDuration) {
      const logged = loggedByBook.get(f.bookId) ?? 0;
      const credit = Math.max(0, (f.durationSec ?? 0) - logged);
      finishedCreditSec += credit;
      if (inRange) {
        rangeCreditedSec += credit;
      }
    }
  }

  let rangeTrackedSec = 0;
  let rangeDaysListened = 0;
  let rangeBestDaySec = 0;
  for (const [dateKey, sec] of dailySeconds.entries()) {
    if (sec < 1) continue;
    if (rangeBounds.startDateKey !== null && dateKey < rangeBounds.startDateKey) continue;
    rangeTrackedSec += sec;
    rangeDaysListened++;
    if (sec > rangeBestDaySec) rangeBestDaySec = sec;
  }
  const rangeListeningSec = rangeTrackedSec + rangeCreditedSec;
  const rangeDailyAverageSec =
    rangeBounds.dayCount !== null
      ? rangeTrackedSec / rangeBounds.dayCount
      : rangeDaysListened > 0
        ? rangeTrackedSec / rangeDaysListened
        : 0;
  const todayListeningSec = dailySeconds.get(todayKey) ?? 0;
  const { granularity: trendGranularity, points: trendPoints } = buildTrendSeries(
    dailySeconds,
    range,
    todayKey
  );

  // For admins, also include years when books were added to the server for Year in Review picker
  if (auth.role === 'admin') {
    const bookYearBounds = db
      .select({
        minCreatedAt: sql<string>`MIN(${books.createdAt})`,
        maxCreatedAt: sql<string>`MAX(${books.createdAt})`,
      })
      .from(books)
      .where(and(isNull(books.missingAt), ...(libraryId ? [eq(books.libraryId, libraryId)] : [])))
      .groupBy(sql`substr(${books.createdAt}, 1, 4)`)
      .all();
    for (const row of bookYearBounds) {
      if (row.minCreatedAt) {
        yearsSet.add(parseDateKey(toDateKey(new Date(row.minCreatedAt))).year);
      }
      if (row.maxCreatedAt) {
        yearsSet.add(parseDateKey(toDateKey(new Date(row.maxCreatedAt))).year);
      }
    }
  }

  const totalListeningSec = trackedListeningSec + finishedCreditSec;

  const last7Days: Array<{ date: string; label: string; seconds: number; minutes: number }> = [];
  let weekListeningSec = 0;
  let bestDaySec = 0;
  for (let offset = -6; offset <= 0; offset++) {
    const dateKey = addDaysToDateKey(todayKey, offset);
    const seconds = dailySeconds.get(dateKey) ?? 0;
    weekListeningSec += seconds;
    if (seconds > bestDaySec) bestDaySec = seconds;
    last7Days.push({
      date: dateKey,
      label: weekdayLabelForDateKey(dateKey),
      seconds: Math.round(seconds * 100) / 100,
      minutes: Math.round(seconds / 60),
    });
  }

  let bestDayAllTimeSec = 0;
  const activeDates = new Set<string>();
  for (const [dateKey, sec] of dailySeconds.entries()) {
    if (sec >= 1) {
      activeDates.add(dateKey);
      if (sec > bestDayAllTimeSec) bestDayAllTimeSec = sec;
    }
  }

  const { currentStreakDays, longestStreakDays } = computeStreaks(activeDates, todayKey);

  const heatmapStartDate = addDaysToDateKey(todayKey, -364);
  const heatmapEndDate = todayKey;
  const heatmapDays: Array<{ date: string; seconds: number }> = [];
  for (const [dateKey, sec] of dailySeconds.entries()) {
    if (dateKey >= heatmapStartDate && dateKey <= heatmapEndDate && sec >= 1) {
      heatmapDays.push({ date: dateKey, seconds: Math.round(sec * 100) / 100 });
    }
  }
  heatmapDays.sort((a, b) => a.date.localeCompare(b.date));

  const meaningfulSessions = sessionRows.filter((r) => r.session.timeListeningSec >= 5);
  const recentPool =
    meaningfulSessions.length > 0
      ? meaningfulSessions
      : sessionRows.filter((r) => r.session.timeListeningSec >= 1);
  const recentSessions = recentPool.slice(0, 10).map((r) =>
    serializeListeningSession(r.session, {
      coverPath: r.coverPath,
      coverHash: r.coverHash,
      updatedAt: r.bookUpdatedAt,
    })
  );

  const availableYears = Array.from(yearsSet).sort((a, b) => b - a);

  return {
    timeZone: tz,
    libraryId: libraryId ?? null,
    range,
    itemsFinished: finishedRows.length,
    booksFinishedThisYear,
    daysListened: activeDates.size,
    totalListeningSec: Math.round(totalListeningSec * 100) / 100,
    trackedListeningSec: Math.round(trackedListeningSec * 100) / 100,
    finishedCreditSec: Math.round(finishedCreditSec * 100) / 100,
    todayListeningSec: Math.round(todayListeningSec * 100) / 100,
    rangeListeningSec: Math.round(rangeListeningSec * 100) / 100,
    rangeTrackedSec: Math.round(rangeTrackedSec * 100) / 100,
    rangeCreditedSec: Math.round(rangeCreditedSec * 100) / 100,
    rangeDaysListened,
    rangeDailyAverageSec: Math.round(rangeDailyAverageSec * 100) / 100,
    rangeBestDaySec: Math.round(rangeBestDaySec * 100) / 100,
    rangeBooksFinished,
    trendGranularity,
    trendPoints,
    weekListeningSec: Math.round(weekListeningSec * 100) / 100,
    dailyAverageSec: Math.round((weekListeningSec / 7) * 100) / 100,
    bestDaySec: Math.round(bestDaySec * 100) / 100,
    bestDayAllTimeSec: Math.round(bestDayAllTimeSec * 100) / 100,
    daysInARow: currentStreakDays,
    longestStreakDays,
    avgPlaybackRate,
    effectiveBookListeningSec: Math.round(effectiveBookListeningSec * 100) / 100,
    timeOfDayBreakdown,
    weekdayBreakdown,
    last7Days,
    daysListenedLastYear: heatmapDays.length,
    heatmapStartDate,
    heatmapEndDate,
    heatmapDays,
    recentSessions,
    availableYears,
  };
}
