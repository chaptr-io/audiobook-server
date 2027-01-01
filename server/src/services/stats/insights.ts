import { and, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { queryInChunks } from '../../lib/sql-chunks';
import type { AppDatabase } from '../../db';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  listeningSessions,
  narrators,
  progress,
  series,
} from '../../db/schema';
import {
  buildAccessibleBooksConditions,
  canAccessBook,
  canAccessLibrary,
  isContentRestricted,
} from '../../lib/permissions';
import type { AuthContext } from '../../types';
import {
  computeCompletionAndPace,
  computeHourlyBreakdown,
  resolveStatsRangeBounds,
  type StatsRange,
} from './aggregations';
import {
  createDateKeyFormatter,
  createHourFormatter,
  resolveTimeZone,
  safeParseStringArray,
  WEEKDAY_SHORT,
  weekdayIndexForDateKey,
} from './date-utils';

export function buildStatsInsights(
  db: AppDatabase,
  auth: AuthContext,
  params: { rawTz?: string; libraryId?: string; range: StatsRange }
) {
  const { rawTz, libraryId, range } = params;
  const tz = resolveTimeZone(rawTz);
  const toDateKey = createDateKeyFormatter(tz);
  const toHour = createHourFormatter(tz);
  const todayKey = toDateKey(new Date());
  const bounds = resolveStatsRangeBounds(range, todayKey);
  const scope = buildAccessibleBooksConditions(auth, libraryId);
  const restricted = isContentRestricted(auth);

  const sessionConditions = [eq(listeningSessions.userId, auth.userId)];
  if (libraryId) {
    sessionConditions.push(eq(listeningSessions.libraryId, libraryId));
  }

  // Aggregate all-time per-book logged seconds and first session timestamp in SQLite
  const allLoggedByBook = new Map<string, number>();
  const firstSessionByBook = new Map<string, string>();
  if (!scope.impossible) {
    const perBookRows = db
      .select({
        bookId: listeningSessions.bookId,
        bookIdJoined: books.id,
        bookLibraryId: books.libraryId,
        bookExplicit: books.explicit,
        sessionLibraryId: listeningSessions.libraryId,
        totalSec: sql<number>`coalesce(sum(max(0, ${listeningSessions.timeListeningSec})), 0)`,
        firstStartedAt: sql<string>`min(${listeningSessions.startedAt})`,
      })
      .from(listeningSessions)
      .leftJoin(books, eq(listeningSessions.bookId, books.id))
      .where(and(...sessionConditions, isNotNull(listeningSessions.bookId)))
      .groupBy(
        listeningSessions.bookId,
        books.id,
        books.libraryId,
        books.explicit,
        listeningSessions.libraryId
      )
      .all();

    for (const r of perBookRows) {
      if (!r.bookId) continue;
      if (restricted) {
        const allowed = r.bookIdJoined
          ? canAccessBook(auth, {
              libraryId: r.bookLibraryId,
              explicit: Boolean(r.bookExplicit),
              missingAt: null,
            })
          : canAccessLibrary(auth, r.sessionLibraryId);
        if (!allowed) continue;
      }
      allLoggedByBook.set(r.bookId, (allLoggedByBook.get(r.bookId) ?? 0) + (r.totalSec ?? 0));
      const prevFirst = firstSessionByBook.get(r.bookId);
      if (r.firstStartedAt && (!prevFirst || r.firstStartedAt < prevFirst)) {
        firstSessionByBook.set(r.bookId, r.firstStartedAt);
      }
    }
  }

  // Only load non-trivial sessions (>= 1s) with projected columns for TZ-local daily/hourly bucketing
  const allSessions = scope.impossible
    ? []
    : db
        .select({
          session: {
            bookId: listeningSessions.bookId,
            libraryId: listeningSessions.libraryId,
            startedAt: listeningSessions.startedAt,
            timeListeningSec: listeningSessions.timeListeningSec,
            playbackRate: listeningSessions.playbackRate,
          },
          bookIdJoined: books.id,
          bookLibraryId: books.libraryId,
          bookExplicit: books.explicit,
          bookGenresJson: books.genresJson,
        })
        .from(listeningSessions)
        .leftJoin(books, eq(listeningSessions.bookId, books.id))
        .where(and(...sessionConditions, gte(listeningSessions.timeListeningSec, 1)))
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

  const allProgressRows = scope.impossible
    ? []
    : db
        .select({
          bookId: progress.bookId,
          trackId: progress.trackId,
          positionSec: progress.positionSec,
          isFinished: progress.isFinished,
          finishedAt: progress.finishedAt,
          creditDuration: progress.creditDuration,
          durationSec: books.durationSec,
          genresJson: books.genresJson,
        })
        .from(progress)
        .innerJoin(books, eq(progress.bookId, books.id))
        .where(and(eq(progress.userId, auth.userId), ...scope.conditions))
        .all();

  const progressTrackOffsets = computeProgressTrackOffsets(
    db,
    allProgressRows.filter((p) => !p.isFinished)
  );

  const allDailySeconds = new Map<string, number>();
  const rangeSessions: typeof allSessions = [];

  for (const row of allSessions) {
    const sec = Math.max(0, row.session.timeListeningSec);
    if (sec >= 1) {
      const key = toDateKey(new Date(row.session.startedAt));
      allDailySeconds.set(key, (allDailySeconds.get(key) ?? 0) + sec);
      if (bounds.startDateKey === null || key >= bounds.startDateKey) {
        rangeSessions.push(row);
      }
    }
  }

  const rangeBookSec = new Map<string, number>();
  const rangeFinishedBookIds = new Set<string>();
  const bookGenresById = new Map<string, string[]>();
  const rangeDailySeconds = new Map<string, number>();

  let trackedListeningSec = 0;
  let effectiveBookListeningSec = 0;
  const timeOfDaySec: Record<'morning' | 'afternoon' | 'evening' | 'night', number> = {
    morning: 0,
    afternoon: 0,
    evening: 0,
    night: 0,
  };

  for (const row of rangeSessions) {
    const sec = Math.max(0, row.session.timeListeningSec);
    const rate = row.session.playbackRate > 0 ? row.session.playbackRate : 1;
    trackedListeningSec += sec;
    effectiveBookListeningSec += sec * rate;

    const startedDate = new Date(row.session.startedAt);
    const key = toDateKey(startedDate);
    rangeDailySeconds.set(key, (rangeDailySeconds.get(key) ?? 0) + sec);

    const hour = toHour(startedDate);
    if (hour >= 5 && hour < 12) timeOfDaySec.morning += sec;
    else if (hour >= 12 && hour < 17) timeOfDaySec.afternoon += sec;
    else if (hour >= 17 && hour < 22) timeOfDaySec.evening += sec;
    else timeOfDaySec.night += sec;

    if (row.session.bookId) {
      rangeBookSec.set(row.session.bookId, (rangeBookSec.get(row.session.bookId) ?? 0) + sec);
      if (row.bookGenresJson && !bookGenresById.has(row.session.bookId)) {
        bookGenresById.set(row.session.bookId, safeParseStringArray(row.bookGenresJson));
      }
    }
  }

  const finishedBooksForPace: Array<{
    bookId: string;
    durationSec: number;
    finishedAt: string | null;
  }> = [];
  const inProgressBooksForPace: Array<{
    bookId: string;
    durationSec: number;
    positionSec: number;
  }> = [];

  for (const p of allProgressRows) {
    if (p.isFinished) {
      finishedBooksForPace.push({
        bookId: p.bookId,
        durationSec: p.durationSec ?? 0,
        finishedAt: p.finishedAt,
      });
      const finishedKey = p.finishedAt ? toDateKey(new Date(p.finishedAt)) : null;
      const inRange =
        bounds.startDateKey === null ||
        (finishedKey !== null && finishedKey >= bounds.startDateKey);
      if (inRange) {
        rangeFinishedBookIds.add(p.bookId);
        bookGenresById.set(p.bookId, safeParseStringArray(p.genresJson));
        if (p.creditDuration) {
          const logged = allLoggedByBook.get(p.bookId) ?? 0;
          const credit = Math.max(0, (p.durationSec ?? 0) - logged);
          if (credit > 0) {
            rangeBookSec.set(p.bookId, (rangeBookSec.get(p.bookId) ?? 0) + credit);
          }
        }
      }
    } else {
      const overallPositionSec =
        (progressTrackOffsets.get(p.bookId) ?? 0) + Math.max(0, p.positionSec);
      if (overallPositionSec > 0) {
        inProgressBooksForPace.push({
          bookId: p.bookId,
          durationSec: p.durationSec ?? 0,
          positionSec: overallPositionSec,
        });
      }
    }
  }

  const relevantBookIds = Array.from(new Set([...rangeBookSec.keys(), ...rangeFinishedBookIds]));

  type LeaderboardBucket = {
    id: string | null;
    name: string;
    listeningSec: number;
    books: Set<string>;
    finished: Set<string>;
  };

  const authorAcc = new Map<string, LeaderboardBucket>();
  const narratorAcc = new Map<string, LeaderboardBucket>();
  const seriesAcc = new Map<string, LeaderboardBucket>();
  const genreAcc = new Map<string, LeaderboardBucket>();

  const addBucket = (
    map: Map<string, LeaderboardBucket>,
    key: string,
    id: string | null,
    name: string,
    bookId: string,
    sec: number,
    isFin: boolean
  ) => {
    let entry = map.get(key);
    if (!entry) {
      entry = { id, name, listeningSec: 0, books: new Set(), finished: new Set() };
      map.set(key, entry);
    }
    entry.listeningSec += sec;
    entry.books.add(bookId);
    if (isFin) entry.finished.add(bookId);
  };

  if (relevantBookIds.length > 0) {
    const baRows = queryInChunks(relevantBookIds, (chunk) =>
      db
        .select({ bookId: bookAuthors.bookId, authorId: authors.id, authorName: authors.name })
        .from(bookAuthors)
        .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
        .where(inArray(bookAuthors.bookId, chunk))
        .all()
    );
    for (const r of baRows) {
      const sec = rangeBookSec.get(r.bookId) ?? 0;
      const isFin = rangeFinishedBookIds.has(r.bookId);
      if (sec > 0 || isFin) {
        addBucket(authorAcc, r.authorId, r.authorId, r.authorName, r.bookId, sec, isFin);
      }
    }

    const bnRows = queryInChunks(relevantBookIds, (chunk) =>
      db
        .select({
          bookId: bookNarrators.bookId,
          narratorId: narrators.id,
          narratorName: narrators.name,
        })
        .from(bookNarrators)
        .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
        .where(inArray(bookNarrators.bookId, chunk))
        .all()
    );
    for (const r of bnRows) {
      const sec = rangeBookSec.get(r.bookId) ?? 0;
      const isFin = rangeFinishedBookIds.has(r.bookId);
      if (sec > 0 || isFin) {
        addBucket(narratorAcc, r.narratorId, r.narratorId, r.narratorName, r.bookId, sec, isFin);
      }
    }

    const bsRows = queryInChunks(relevantBookIds, (chunk) =>
      db
        .select({ bookId: bookSeries.bookId, seriesId: series.id, seriesName: series.name })
        .from(bookSeries)
        .innerJoin(series, eq(bookSeries.seriesId, series.id))
        .where(inArray(bookSeries.bookId, chunk))
        .all()
    );
    for (const r of bsRows) {
      const sec = rangeBookSec.get(r.bookId) ?? 0;
      const isFin = rangeFinishedBookIds.has(r.bookId);
      if (sec > 0 || isFin) {
        addBucket(seriesAcc, r.seriesId, r.seriesId, r.seriesName, r.bookId, sec, isFin);
      }
    }

    for (const bookId of relevantBookIds) {
      const sec = rangeBookSec.get(bookId) ?? 0;
      const isFin = rangeFinishedBookIds.has(bookId);
      if (sec <= 0 && !isFin) continue;
      const genres = bookGenresById.get(bookId) ?? [];
      for (const g of genres) {
        addBucket(genreAcc, g.toLowerCase(), null, g, bookId, sec, isFin);
      }
    }
  }

  const toLeaderboard = (map: Map<string, LeaderboardBucket>) =>
    Array.from(map.values())
      .sort((a, b) => b.listeningSec - a.listeningSec || b.finished.size - a.finished.size)
      .slice(0, 8)
      .map((e) => ({
        id: e.id,
        name: e.name,
        listeningSec: Math.round(e.listeningSec * 100) / 100,
        bookCount: e.books.size,
        finishedCount: e.finished.size,
      }));

  const hourlyBreakdown = computeHourlyBreakdown(
    rangeSessions.map((r) => ({
      startedAt: r.session.startedAt,
      timeListeningSec: r.session.timeListeningSec,
    })),
    toHour
  );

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
  for (const [dateKey, sec] of rangeDailySeconds.entries()) {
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

  const sessionsCount = rangeSessions.length;
  const avgSessionSec =
    sessionsCount > 0 ? Math.round((trackedListeningSec / sessionsCount) * 100) / 100 : 0;
  const avgPlaybackRate =
    trackedListeningSec > 0
      ? Math.round((effectiveBookListeningSec / trackedListeningSec) * 100) / 100
      : 1;
  const timeSavedSec = Math.max(
    0,
    Math.round((effectiveBookListeningSec - trackedListeningSec) * 100) / 100
  );

  const pace = computeCompletionAndPace({
    finishedBooks: finishedBooksForPace,
    inProgressBooks: inProgressBooksForPace,
    firstSessionByBook,
    dailySeconds: allDailySeconds,
    todayKey,
  });

  return {
    timeZone: tz,
    libraryId: libraryId ?? null,
    range,
    topAuthors: toLeaderboard(authorAcc),
    topNarrators: toLeaderboard(narratorAcc),
    topSeries: toLeaderboard(seriesAcc),
    topGenres: toLeaderboard(genreAcc),
    hourlyBreakdown,
    timeOfDayBreakdown,
    weekdayBreakdown,
    sessionsCount,
    avgSessionSec,
    avgPlaybackRate,
    trackedListeningSec: Math.round(trackedListeningSec * 100) / 100,
    effectiveBookListeningSec: Math.round(effectiveBookListeningSec * 100) / 100,
    timeSavedSec,
    pace,
  };
}
