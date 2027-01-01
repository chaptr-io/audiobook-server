import { and, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  bookSeries,
  books,
  bookVersions,
  listeningSessions,
  progress,
  readingProgress,
  series,
  tracks,
  users,
} from '../../db/schema';
import { isBookMatched } from '../../lib/match-status';
import { buildAccessibleBooksConditions, canAccessTrackedSeries } from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { queryInChunks } from '../../lib/sql-chunks';
import { evaluateBooksOrganizationStatus } from '../organizer';
import type { AuthContext } from '../../types';
import { bucketBookLengths } from './aggregations';
import { safeParseStringArray } from './date-utils';

export interface ServerMediaHealth {
  totalSizeBytes: number;
  totalDurationSec: number;
  totalTracks: number;
  avgBitrateKbps: number;
  codecs: Array<{
    codec: string;
    trackCount: number;
    sizeBytes: number;
    percentage: number;
  }>;
  metadataMatchedCount: number;
  metadataSources: Array<{
    source: string;
    count: number;
  }>;
  loudnessAnalyzedCount: number;
  organizedCount: number;
  multiUser: {
    totalUsers: number;
    activeUsers30d: number;
    serverListeningSec30d: number;
    serverSessionsCount30d: number;
  };
}

export function buildLibraryStats(
  db: AppDatabase,
  auth: AuthContext,
  params: { libraryId?: string }
) {
  const { libraryId } = params;
  const scope = buildAccessibleBooksConditions(auth, libraryId);

  const accessibleBooks = scope.impossible
    ? []
    : db
        .select({
          id: books.id,
          durationSec: books.durationSec,
          genresJson: books.genresJson,
          matchedAt: books.matchedAt,
          matchedSource: books.matchedSource,
          loudnessAnalyzedAt: books.loudnessAnalyzedAt,
          organizedAt: books.organizedAt,
        })
        .from(books)
        .where(and(isNull(books.missingAt), isNull(books.trashedAt), ...scope.conditions))
        .all();

  const bookIds = accessibleBooks.map((b) => b.id);
  const userProgressRows = queryInChunks(bookIds, (chunk) =>
    db
      .select({
        bookId: progress.bookId,
        trackId: progress.trackId,
        positionSec: progress.positionSec,
        isFinished: progress.isFinished,
      })
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, chunk)))
      .all()
  );

  const progressTrackOffsets = computeProgressTrackOffsets(
    db,
    userProgressRows.filter((p) => !p.isFinished)
  );
  const progressByBook = new Map(userProgressRows.map((p) => [p.bookId, p]));

  const userReadingProgressRows = queryInChunks(bookIds, (chunk) =>
    db
      .select({
        bookId: readingProgress.bookId,
        fraction: readingProgress.fraction,
      })
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), inArray(readingProgress.bookId, chunk)))
      .all()
  );
  const readingFractionByBook = new Map<string, number>();
  for (const r of userReadingProgressRows) {
    const prev = readingFractionByBook.get(r.bookId) ?? 0;
    const next = Number.isFinite(r.fraction) ? r.fraction : 0;
    if (next > prev) {
      readingFractionByBook.set(r.bookId, next);
    }
  }
  const inProgressBookIds = new Set<string>();

  let totalDurationSec = 0;
  let finishedCount = 0;
  let finishedDurationSec = 0;
  let inProgressCount = 0;
  let inProgressDurationSec = 0;
  let unstartedCount = 0;
  let unstartedDurationSec = 0;

  const genreMap = new Map<string, { name: string; bookCount: number; finishedCount: number }>();

  for (const b of accessibleBooks) {
    const dur = Math.max(0, b.durationSec ?? 0);
    totalDurationSec += dur;
    const p = progressByBook.get(b.id);
    const isFin = Boolean(p?.isFinished);
    const overallPosSec = p
      ? (progressTrackOffsets.get(b.id) ?? 0) + Math.max(0, p.positionSec ?? 0)
      : 0;
    const readingFrac = readingFractionByBook.get(b.id) ?? 0;
    const isInProg = !isFin && (overallPosSec > 0 || readingFrac > 0);
    if (isInProg) {
      inProgressBookIds.add(b.id);
    }

    if (isFin) {
      finishedCount++;
      finishedDurationSec += dur;
    } else if (isInProg) {
      inProgressCount++;
      inProgressDurationSec += dur;
    } else {
      unstartedCount++;
      unstartedDurationSec += dur;
    }

    for (const g of safeParseStringArray(b.genresJson)) {
      const key = g.toLowerCase();
      let entry = genreMap.get(key);
      if (!entry) {
        entry = { name: g, bookCount: 0, finishedCount: 0 };
        genreMap.set(key, entry);
      }
      entry.bookCount++;
      if (isFin) entry.finishedCount++;
    }
  }

  const totalBooks = accessibleBooks.length;
  const audioBookCount = accessibleBooks.filter((b) => (b.durationSec ?? 0) > 0).length;
  const avgBookDurationSec = audioBookCount > 0 ? Math.round(totalDurationSec / audioBookCount) : 0;
  const lengthDistribution = bucketBookLengths(accessibleBooks.map((b) => b.durationSec ?? 0));
  const topGenres = Array.from(genreMap.values())
    .sort((a, b) => b.bookCount - a.bookCount)
    .slice(0, 10);

  const seriesBookRows = queryInChunks(bookIds, (chunk) =>
    db
      .select({
        bookId: bookSeries.bookId,
        seriesId: series.id,
        seriesName: series.name,
        audibleMissingCount: series.audibleMissingCount,
        ignoreMissingReleased: series.ignoreMissingReleased,
      })
      .from(bookSeries)
      .innerJoin(series, eq(bookSeries.seriesId, series.id))
      .where(inArray(bookSeries.bookId, chunk))
      .all()
  );

  const seriesAcc = new Map<
    string,
    {
      id: string;
      name: string;
      bookCount: number;
      finishedCount: number;
      inProgressBookCount: number;
      missingCount: number;
    }
  >();
  for (const r of seriesBookRows) {
    let entry = seriesAcc.get(r.seriesId);
    if (!entry) {
      entry = {
        id: r.seriesId,
        name: r.seriesName,
        bookCount: 0,
        finishedCount: 0,
        inProgressBookCount: 0,
        missingCount: r.ignoreMissingReleased ? 0 : Math.max(0, r.audibleMissingCount ?? 0),
      };
      seriesAcc.set(r.seriesId, entry);
    }
    entry.bookCount++;
    if (progressByBook.get(r.bookId)?.isFinished) {
      entry.finishedCount++;
    } else if (inProgressBookIds.has(r.bookId)) {
      entry.inProgressBookCount++;
    }
  }

  // Include tracked 0-book series scoped to this library in totalSeries / totalMissingAudibleBooks
  const trackedSeriesRows = db
    .select({
      id: series.id,
      name: series.name,
      trackedLibraryId: series.trackedLibraryId,
      audibleMissingCount: series.audibleMissingCount,
      ignoreMissingReleased: series.ignoreMissingReleased,
    })
    .from(series)
    .where(eq(series.tracked, true))
    .all();
  for (const ts of trackedSeriesRows) {
    if (seriesAcc.has(ts.id)) continue;
    if (!canAccessTrackedSeries(auth, ts.trackedLibraryId, libraryId)) continue;
    seriesAcc.set(ts.id, {
      id: ts.id,
      name: ts.name,
      bookCount: 0,
      finishedCount: 0,
      inProgressBookCount: 0,
      missingCount: ts.ignoreMissingReleased ? 0 : Math.max(0, ts.audibleMissingCount ?? 0),
    });
  }

  let completedSeries = 0;
  let inProgressSeries = 0;
  let unstartedSeries = 0;
  let totalMissingAudibleBooks = 0;
  for (const s of seriesAcc.values()) {
    totalMissingAudibleBooks += s.missingCount;
    if (s.bookCount > 0 && s.finishedCount >= s.bookCount) {
      completedSeries++;
    } else if (s.finishedCount > 0 || s.inProgressBookCount > 0) {
      inProgressSeries++;
    } else {
      unstartedSeries++;
    }
  }

  const topSeries = Array.from(seriesAcc.values())
    .sort((a, b) => {
      const aInProg =
        (a.finishedCount > 0 || a.inProgressBookCount > 0) && a.finishedCount < a.bookCount ? 1 : 0;
      const bInProg =
        (b.finishedCount > 0 || b.inProgressBookCount > 0) && b.finishedCount < b.bookCount ? 1 : 0;
      if (bInProg !== aInProg) return bInProg - aInProg;
      if (b.missingCount !== a.missingCount) return b.missingCount - a.missingCount;
      return b.bookCount - a.bookCount;
    })
    .slice(0, 8)
    .map(({ inProgressBookCount: _omit, ...rest }) => rest);

  let serverHealth: ServerMediaHealth | null = null;
  if (auth.role === 'admin') {
    const codecExpr = sql<string>`UPPER(COALESCE(NULLIF(TRIM(${tracks.codec}), ''), 'unknown'))`;
    const primaryTrackCond = or(
      isNull(tracks.versionId),
      and(eq(bookVersions.isPrimary, true), isNull(bookVersions.trashedAt))
    );
    const codecRows =
      bookIds.length === 0
        ? []
        : db
            .select({
              codec: codecExpr,
              trackCount: sql<number>`COUNT(*)`,
              sizeBytes: sql<number>`COALESCE(SUM(CASE WHEN ${tracks.sizeBytes} > 0 THEN ${tracks.sizeBytes} ELSE 0 END), 0)`,
              bitrateSum: sql<number>`COALESCE(SUM(CASE WHEN ${tracks.bitrate} > 0 THEN ${tracks.bitrate} ELSE 0 END), 0)`,
              bitrateCount: sql<number>`COALESCE(SUM(CASE WHEN ${tracks.bitrate} > 0 THEN 1 ELSE 0 END), 0)`,
            })
            .from(tracks)
            .innerJoin(books, eq(tracks.bookId, books.id))
            .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
            .where(
              and(
                isNull(tracks.missingAt),
                isNull(books.missingAt),
                isNull(books.trashedAt),
                primaryTrackCond,
                ...scope.conditions
              )
            )
            .groupBy(codecExpr)
            .all();

    let totalSizeBytes = 0;
    let totalTracks = 0;
    let bitrateSum = 0;
    let bitrateCount = 0;

    for (const row of codecRows) {
      totalSizeBytes += Number(row.sizeBytes) || 0;
      totalTracks += Number(row.trackCount) || 0;
      bitrateSum += Number(row.bitrateSum) || 0;
      bitrateCount += Number(row.bitrateCount) || 0;
    }

    const avgBitrateKbps = bitrateCount > 0 ? Math.round(bitrateSum / bitrateCount / 1000) : 0;
    const codecs = codecRows
      .map((row) => ({
        codec: row.codec,
        trackCount: Number(row.trackCount) || 0,
        sizeBytes: Number(row.sizeBytes) || 0,
      }))
      .sort((a, b) => b.sizeBytes - a.sizeBytes)
      .slice(0, 6)
      .map((entry) => ({
        codec: entry.codec,
        trackCount: entry.trackCount,
        sizeBytes: entry.sizeBytes,
        percentage: totalTracks > 0 ? Math.round((entry.trackCount / totalTracks) * 100) : 0,
      }));

    let metadataMatchedCount = 0;
    let loudnessAnalyzedCount = 0;
    const fullBooksForOrg = queryInChunks(bookIds, (chunk) =>
      db.select().from(books).where(inArray(books.id, chunk)).all()
    );
    const orgStatusMap = evaluateBooksOrganizationStatus(db, fullBooksForOrg);
    let organizedCount = 0;
    const sourceCounts = new Map<string, number>();

    for (const b of accessibleBooks) {
      if (isBookMatched(b)) {
        metadataMatchedCount++;
        const src = b.matchedSource?.trim() || 'unknown';
        sourceCounts.set(src, (sourceCounts.get(src) ?? 0) + 1);
      }
      if (b.loudnessAnalyzedAt) loudnessAnalyzedCount++;
      if (orgStatusMap.get(b.id) === true) organizedCount++;
    }

    const metadataSources = Array.from(sourceCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([source, count]) => ({ source, count }));

    const thirtyDaysAgoIso = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const totalUsersRow = db
      .select({ count: sql<number>`COUNT(*)` })
      .from(users)
      .get();
    const recentSessionsAgg = db
      .select({
        totalSessions: sql<number>`COALESCE(SUM(CASE WHEN ${listeningSessions.timeListeningSec} >= 1 THEN 1 ELSE 0 END), 0)`,
        activeUsers: sql<number>`COUNT(DISTINCT CASE WHEN ${listeningSessions.timeListeningSec} >= 1 THEN ${listeningSessions.userId} END)`,
        totalSec: sql<number>`COALESCE(SUM(CASE WHEN ${listeningSessions.timeListeningSec} >= 1 THEN ${listeningSessions.timeListeningSec} ELSE 0 END), 0)`,
      })
      .from(listeningSessions)
      .where(
        and(
          gte(listeningSessions.startedAt, thirtyDaysAgoIso),
          ...(libraryId ? [eq(listeningSessions.libraryId, libraryId)] : [])
        )
      )
      .get();

    const serverListeningSec30d = Number(recentSessionsAgg?.totalSec) || 0;

    serverHealth = {
      totalSizeBytes,
      totalDurationSec: Math.round(totalDurationSec * 100) / 100,
      totalTracks,
      avgBitrateKbps,
      codecs,
      metadataMatchedCount,
      metadataSources,
      loudnessAnalyzedCount,
      organizedCount,
      multiUser: {
        totalUsers: totalUsersRow?.count ?? 0,
        activeUsers30d: Number(recentSessionsAgg?.activeUsers) || 0,
        serverListeningSec30d: Math.round(serverListeningSec30d * 100) / 100,
        serverSessionsCount30d: Number(recentSessionsAgg?.totalSessions) || 0,
      },
    };
  }

  return {
    libraryId: libraryId ?? null,
    completion: {
      totalBooks,
      totalDurationSec: Math.round(totalDurationSec * 100) / 100,
      avgBookDurationSec,
      finishedCount,
      finishedDurationSec: Math.round(finishedDurationSec * 100) / 100,
      inProgressCount,
      inProgressDurationSec: Math.round(inProgressDurationSec * 100) / 100,
      unstartedCount,
      unstartedDurationSec: Math.round(unstartedDurationSec * 100) / 100,
    },
    lengthDistribution,
    topGenres,
    seriesSummary: {
      totalSeries: seriesAcc.size,
      completedSeries,
      inProgressSeries,
      unstartedSeries,
      totalMissingAudibleBooks,
      topSeries,
    },
    serverHealth,
  };
}
