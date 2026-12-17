import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  bookSeries,
  books,
  listeningSessions,
  progress,
  series,
  tracks,
  users,
} from '../../db/schema';
import { isBookMatched } from '../../lib/match-status';
import { buildAccessibleBooksConditions } from '../../lib/permissions';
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
  const userProgressRows =
    bookIds.length === 0
      ? []
      : db
          .select({
            bookId: progress.bookId,
            positionSec: progress.positionSec,
            isFinished: progress.isFinished,
          })
          .from(progress)
          .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, bookIds)))
          .all();

  const progressByBook = new Map(userProgressRows.map((p) => [p.bookId, p]));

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
    const isInProg = !isFin && (p?.positionSec ?? 0) > 0;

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
  const avgBookDurationSec = totalBooks > 0 ? Math.round(totalDurationSec / totalBooks) : 0;
  const lengthDistribution = bucketBookLengths(accessibleBooks.map((b) => b.durationSec ?? 0));
  const topGenres = Array.from(genreMap.values())
    .sort((a, b) => b.bookCount - a.bookCount)
    .slice(0, 10);

  const seriesBookRows =
    bookIds.length === 0
      ? []
      : db
          .select({
            bookId: bookSeries.bookId,
            seriesId: series.id,
            seriesName: series.name,
            audibleMissingCount: series.audibleMissingCount,
          })
          .from(bookSeries)
          .innerJoin(series, eq(bookSeries.seriesId, series.id))
          .where(inArray(bookSeries.bookId, bookIds))
          .all();

  const seriesAcc = new Map<
    string,
    { id: string; name: string; bookCount: number; finishedCount: number; missingCount: number }
  >();
  for (const r of seriesBookRows) {
    let entry = seriesAcc.get(r.seriesId);
    if (!entry) {
      entry = {
        id: r.seriesId,
        name: r.seriesName,
        bookCount: 0,
        finishedCount: 0,
        missingCount: Math.max(0, r.audibleMissingCount ?? 0),
      };
      seriesAcc.set(r.seriesId, entry);
    }
    entry.bookCount++;
    if (progressByBook.get(r.bookId)?.isFinished) {
      entry.finishedCount++;
    }
  }

  let completedSeries = 0;
  let inProgressSeries = 0;
  let unstartedSeries = 0;
  let totalMissingAudibleBooks = 0;
  for (const s of seriesAcc.values()) {
    totalMissingAudibleBooks += s.missingCount;
    if (s.bookCount > 0 && s.finishedCount >= s.bookCount) {
      completedSeries++;
    } else if (s.finishedCount > 0) {
      inProgressSeries++;
    } else {
      unstartedSeries++;
    }
  }

  const topSeries = Array.from(seriesAcc.values())
    .sort((a, b) => {
      const aInProg = a.finishedCount > 0 && a.finishedCount < a.bookCount ? 1 : 0;
      const bInProg = b.finishedCount > 0 && b.finishedCount < b.bookCount ? 1 : 0;
      if (bInProg !== aInProg) return bInProg - aInProg;
      if (b.missingCount !== a.missingCount) return b.missingCount - a.missingCount;
      return b.bookCount - a.bookCount;
    })
    .slice(0, 8);

  let serverHealth: ServerMediaHealth | null = null;
  if (auth.role === 'admin') {
    const trackRows =
      bookIds.length === 0
        ? []
        : db
            .select({
              sizeBytes: tracks.sizeBytes,
              codec: tracks.codec,
              bitrate: tracks.bitrate,
            })
            .from(tracks)
            .where(and(isNull(tracks.missingAt), inArray(tracks.bookId, bookIds)))
            .all();

    let totalSizeBytes = 0;
    let bitrateSum = 0;
    let bitrateCount = 0;
    const codecMap = new Map<string, { codec: string; trackCount: number; sizeBytes: number }>();

    for (const t of trackRows) {
      const size = Math.max(0, t.sizeBytes ?? 0);
      totalSizeBytes += size;
      if (t.bitrate && t.bitrate > 0) {
        bitrateSum += t.bitrate;
        bitrateCount++;
      }
      const codecLabel = (t.codec?.trim() || 'unknown').toUpperCase();
      let entry = codecMap.get(codecLabel);
      if (!entry) {
        entry = { codec: codecLabel, trackCount: 0, sizeBytes: 0 };
        codecMap.set(codecLabel, entry);
      }
      entry.trackCount++;
      entry.sizeBytes += size;
    }

    const totalTracks = trackRows.length;
    const avgBitrateKbps = bitrateCount > 0 ? Math.round(bitrateSum / bitrateCount / 1000) : 0;
    const codecs = Array.from(codecMap.values())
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
    let organizedCount = 0;
    const sourceCounts = new Map<string, number>();

    for (const b of accessibleBooks) {
      if (isBookMatched(b)) {
        metadataMatchedCount++;
        const src = b.matchedSource?.trim() || 'unknown';
        sourceCounts.set(src, (sourceCounts.get(src) ?? 0) + 1);
      }
      if (b.loudnessAnalyzedAt) loudnessAnalyzedCount++;
      if (b.organizedAt) organizedCount++;
    }

    const metadataSources = Array.from(sourceCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([source, count]) => ({ source, count }));

    const thirtyDaysAgoIso = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const totalUsersRow = db
      .select({ count: sql<number>`COUNT(*)` })
      .from(users)
      .get();
    const recentServerSessions = db
      .select({
        userId: listeningSessions.userId,
        timeListeningSec: listeningSessions.timeListeningSec,
      })
      .from(listeningSessions)
      .where(
        and(
          gte(listeningSessions.startedAt, thirtyDaysAgoIso),
          ...(libraryId ? [eq(listeningSessions.libraryId, libraryId)] : [])
        )
      )
      .all();

    const activeUsersSet = new Set<string>();
    let serverListeningSec30d = 0;
    for (const s of recentServerSessions) {
      if (s.timeListeningSec >= 1) {
        activeUsersSet.add(s.userId);
        serverListeningSec30d += s.timeListeningSec;
      }
    }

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
        activeUsers30d: activeUsersSet.size,
        serverListeningSec30d: Math.round(serverListeningSec30d * 100) / 100,
        serverSessionsCount30d: recentServerSessions.length,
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
