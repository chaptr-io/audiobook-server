import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { z } from 'zod';
import {
  authors,
  bookAuthors,
  bookEbooks,
  bookNarrators,
  bookSeries,
  books,
  bookVersions,
  chapters,
  listeningSessions,
  narrators,
  type Progress,
  progress,
  series,
  sessions,
  tracks,
  users,
} from '../../db/schema';
import {
  canAccessBook,
  loadUserAllowedLibraryIds,
  resolveEffectivePermissions,
} from '../../lib/permissions';
import {
  computeProgressTrackOffsets,
  computeSingleProgressTrackOffset,
} from '../../lib/progress-offset';
import { serializeProgressRecord } from '../../lib/serializers';
import { chunkArray, queryInChunks } from '../../lib/sql-chunks';
import { getNonPrimaryVersionIds } from '../../services/book-versions';
import type { AppDependencies, AuthContext } from '../../types';
import { type BookAuthorEntry, type BookSeriesEntry, mapAbsMediaProgress } from './mappers';

export const ABS_PLAYBACK_SESSION_IDLE_TTL_MS = 12 * 60 * 60 * 1000;
export const ABS_PLAYBACK_SESSION_MAX_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_ACTIVE_ABS_PLAYBACK_SESSIONS = 10_000;
export const MAX_ACTIVE_ABS_PLAYBACK_SESSIONS_PER_USER = 50;

export interface ActiveAbsPlaybackSession {
  id: string;
  userId: string;
  authSessionId: string;
  bookId: string;
  startedAtMs: number;
  lastUpdatedAtMs: number;
}

export function isAbsPlaybackSessionExpired(
  session: Pick<ActiveAbsPlaybackSession, 'startedAtMs' | 'lastUpdatedAtMs'>,
  nowMs = Date.now()
): boolean {
  return (
    nowMs - session.lastUpdatedAtMs > ABS_PLAYBACK_SESSION_IDLE_TTL_MS ||
    nowMs - session.startedAtMs > ABS_PLAYBACK_SESSION_MAX_TTL_MS
  );
}

export function pruneAbsPlaybackSessions(
  map: Map<string, ActiveAbsPlaybackSession>,
  nowMs = Date.now(),
  maxEntries = MAX_ACTIVE_ABS_PLAYBACK_SESSIONS,
  forUserId?: string,
  maxPerUser = MAX_ACTIVE_ABS_PLAYBACK_SESSIONS_PER_USER
): void {
  for (const [key, session] of map) {
    if (isAbsPlaybackSessionExpired(session, nowMs)) {
      map.delete(key);
    }
  }
  if (forUserId) {
    const effectiveUserMax = Math.max(1, maxPerUser);
    const userKeys: string[] = [];
    for (const [key, session] of map) {
      if (session.userId === forUserId) {
        userKeys.push(key);
      }
    }
    let excess = userKeys.length - (effectiveUserMax - 1);
    for (let i = 0; i < excess && i < userKeys.length; i++) {
      map.delete(userKeys[i]!);
    }
  }
  const effectiveMax = Math.max(1, maxEntries);
  while (map.size >= effectiveMax) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function resolveActivePlaybackAccess(
  deps: AppDependencies,
  active: ActiveAbsPlaybackSession,
  nowMs: number
): { auth: AuthContext; book: typeof books.$inferSelect } | null {
  if (isAbsPlaybackSessionExpired(active, nowMs)) {
    return null;
  }

  const nowIso = new Date(nowMs).toISOString();
  const sessionRow = deps.db
    .select({
      id: sessions.id,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
      userId: users.id,
      username: users.username,
      role: users.role,
      isActive: users.isActive,
      canAccessAllLibraries: users.canAccessAllLibraries,
      canDownload: users.canDownload,
      canAccessExplicit: users.canAccessExplicit,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.id, active.authSessionId),
        eq(sessions.userId, active.userId),
        isNull(sessions.revokedAt)
      )
    )
    .get();

  if (!sessionRow?.isActive || sessionRow.expiresAt <= nowIso) {
    return null;
  }

  const allowedLibraryIds =
    sessionRow.role === 'admin' || sessionRow.canAccessAllLibraries
      ? []
      : loadUserAllowedLibraryIds(deps.db, sessionRow.userId);
  const freshAuth: AuthContext = {
    userId: sessionRow.userId,
    username: sessionRow.username,
    role: sessionRow.role as 'admin' | 'user',
    sessionId: sessionRow.id,
    permissions: resolveEffectivePermissions(sessionRow, allowedLibraryIds),
  };

  const book = deps.db
    .select()
    .from(books)
    .where(and(eq(books.id, active.bookId), isNull(books.trashedAt)))
    .get();

  if (!book || !canAccessBook(freshAuth, book)) {
    return null;
  }

  return { auth: freshAuth, book };
}

export function computeAbsOverallPositionsByBook(
  deps: AppDependencies,
  progressRows: Iterable<Pick<Progress, 'bookId' | 'trackId' | 'positionSec'> | null | undefined>
): Map<string, number> {
  const rows = Array.from(progressRows).filter(
    (r): r is Pick<Progress, 'bookId' | 'trackId' | 'positionSec'> => Boolean(r)
  );
  const offsets = computeProgressTrackOffsets(deps.db, rows);
  const result = new Map<string, number>();
  for (const r of rows) {
    result.set(r.bookId, (offsets.get(r.bookId) ?? 0) + Math.max(0, r.positionSec ?? 0));
  }
  return result;
}

export function computeAbsSingleOverallPositionSec(
  deps: AppDependencies,
  prog: Pick<Progress, 'bookId' | 'trackId' | 'positionSec'> | null | undefined
): number {
  if (!prog) return 0;
  return computeSingleProgressTrackOffset(deps.db, prog) + Math.max(0, prog.positionSec ?? 0);
}

export const MAX_ABS_ITEMS_LIMIT = 1000;
export const MAX_ABS_LOCAL_SESSIONS = 200;
export const MAX_ABS_TIME_LISTENING_SEC = 86_400;

export function loadBookCounts(
  deps: AppDependencies,
  bookIds: string[]
): Map<
  string,
  { trackCount: number; chapterCount: number; sizeBytes: number; durationSec: number }
> {
  const result = new Map<
    string,
    { trackCount: number; chapterCount: number; sizeBytes: number; durationSec: number }
  >();
  if (bookIds.length === 0) return result;

  const chunks = chunkArray(bookIds);
  const nonPrimaryVersionIds = new Set<string>();
  for (const chunk of chunks) {
    const rows = deps.db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .where(and(inArray(bookVersions.bookId, chunk), eq(bookVersions.isPrimary, false)))
      .all();
    for (const v of rows) nonPrimaryVersionIds.add(v.id);
  }

  for (const chunk of chunks) {
    const trackRows = deps.db
      .select({
        id: tracks.id,
        bookId: tracks.bookId,
        versionId: tracks.versionId,
        sizeBytes: tracks.sizeBytes,
        durationSec: tracks.durationSec,
      })
      .from(tracks)
      .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt)))
      .all();
    const activeTrackIds: string[] = [];
    for (const t of trackRows) {
      if (t.versionId && nonPrimaryVersionIds.has(t.versionId)) continue;
      activeTrackIds.push(t.id);
      const entry = result.get(t.bookId) ?? {
        trackCount: 0,
        chapterCount: 0,
        sizeBytes: 0,
        durationSec: 0,
      };
      entry.trackCount += 1;
      entry.sizeBytes += t.sizeBytes ?? 0;
      entry.durationSec += t.durationSec ?? 0;
      result.set(t.bookId, entry);
    }

    if (activeTrackIds.length > 0) {
      const chapterRows = queryInChunks(activeTrackIds, (trackChunk) =>
        deps.db
          .select({
            bookId: chapters.bookId,
            count: sql<number>`count(*)`,
          })
          .from(chapters)
          .where(inArray(chapters.trackId, trackChunk))
          .groupBy(chapters.bookId)
          .all()
      );
      for (const ch of chapterRows) {
        const entry = result.get(ch.bookId) ?? {
          trackCount: 0,
          chapterCount: 0,
          sizeBytes: 0,
          durationSec: 0,
        };
        entry.chapterCount += Number(ch.count ?? 0);
        result.set(ch.bookId, entry);
      }
    }
  }

  return result;
}

export function loadBookRelations(
  deps: AppDependencies,
  bookIds: string[],
  options?: { includeTracksAndChapters?: boolean }
) {
  const includeTracksAndChapters = options?.includeTracksAndChapters ?? true;
  const tracksByBook = new Map<string, (typeof tracks.$inferSelect)[]>();
  const chaptersByBook = new Map<string, (typeof chapters.$inferSelect)[]>();
  const authorsByBook = new Map<string, BookAuthorEntry[]>();
  const narratorsByBook = new Map<string, string[]>();
  const seriesByBook = new Map<string, BookSeriesEntry[]>();
  const ebookByBook = new Map<
    string,
    { filename: string; relativePath: string; sizeBytes: number; mtimeMs: number }
  >();

  if (bookIds.length === 0) {
    return {
      tracksByBook,
      chaptersByBook,
      authorsByBook,
      narratorsByBook,
      seriesByBook,
      ebookByBook,
    };
  }

  const bookIdChunks = chunkArray(bookIds);
  if (includeTracksAndChapters) {
    const nonPrimaryVersionIds = new Set<string>();
    for (const chunk of bookIdChunks) {
      const rows = deps.db
        .select({ id: bookVersions.id })
        .from(bookVersions)
        .where(and(inArray(bookVersions.bookId, chunk), eq(bookVersions.isPrimary, false)))
        .all();
      for (const v of rows) nonPrimaryVersionIds.add(v.id);
    }

    const activeTrackIds: string[] = [];
    const trackOrderById = new Map<string, number>();
    for (const chunk of bookIdChunks) {
      const allTracks = deps.db
        .select()
        .from(tracks)
        .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt)))
        .all();
      for (const t of allTracks) {
        if (t.versionId && nonPrimaryVersionIds.has(t.versionId)) continue;
        activeTrackIds.push(t.id);
        trackOrderById.set(t.id, t.trackIndex);
        const list = tracksByBook.get(t.bookId) ?? [];
        list.push(t);
        tracksByBook.set(t.bookId, list);
      }
    }

    if (activeTrackIds.length > 0) {
      const allChapters = queryInChunks(activeTrackIds, (trackChunk) =>
        deps.db.select().from(chapters).where(inArray(chapters.trackId, trackChunk)).all()
      );
      for (const ch of allChapters) {
        const list = chaptersByBook.get(ch.bookId) ?? [];
        list.push(ch);
        chaptersByBook.set(ch.bookId, list);
      }
      for (const list of chaptersByBook.values()) {
        list.sort((a, b) => {
          const trackCmp =
            (a.trackId ? (trackOrderById.get(a.trackId) ?? 0) : 0) -
            (b.trackId ? (trackOrderById.get(b.trackId) ?? 0) : 0);
          return trackCmp !== 0 ? trackCmp : a.chapterIndex - b.chapterIndex;
        });
      }
    }
  }

  const allAuthors: Array<{ bookId: string; id: string; name: string; position: number }> = [];
  for (const chunk of bookIdChunks) {
    allAuthors.push(
      ...deps.db
        .select({
          bookId: bookAuthors.bookId,
          id: authors.id,
          name: authors.name,
          position: bookAuthors.position,
        })
        .from(bookAuthors)
        .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
        .where(inArray(bookAuthors.bookId, chunk))
        .all()
    );
  }
  allAuthors.sort((a, b) => a.position - b.position);
  for (const row of allAuthors) {
    const list = authorsByBook.get(row.bookId) ?? [];
    list.push({ id: row.id, name: row.name });
    authorsByBook.set(row.bookId, list);
  }

  const allNarrators: Array<{ bookId: string; name: string; position: number }> = [];
  for (const chunk of bookIdChunks) {
    allNarrators.push(
      ...deps.db
        .select({
          bookId: bookNarrators.bookId,
          name: narrators.name,
          position: bookNarrators.position,
        })
        .from(bookNarrators)
        .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
        .where(inArray(bookNarrators.bookId, chunk))
        .all()
    );
  }
  allNarrators.sort((a, b) => a.position - b.position);
  for (const row of allNarrators) {
    const list = narratorsByBook.get(row.bookId) ?? [];
    list.push(row.name);
    narratorsByBook.set(row.bookId, list);
  }

  const allSeries: Array<{
    bookId: string;
    id: string;
    name: string;
    sequence: string | null;
    position: number;
  }> = [];
  for (const chunk of bookIdChunks) {
    allSeries.push(
      ...deps.db
        .select({
          bookId: bookSeries.bookId,
          id: series.id,
          name: series.name,
          sequence: bookSeries.sequence,
          position: bookSeries.position,
        })
        .from(bookSeries)
        .innerJoin(series, eq(bookSeries.seriesId, series.id))
        .where(inArray(bookSeries.bookId, chunk))
        .all()
    );
  }
  allSeries.sort((a, b) => a.position - b.position);
  for (const row of allSeries) {
    const list = seriesByBook.get(row.bookId) ?? [];
    list.push({ id: row.id, name: row.name, sequence: row.sequence });
    seriesByBook.set(row.bookId, list);
  }

  for (const chunk of bookIdChunks) {
    const ebookRows = deps.db
      .select({
        bookId: bookEbooks.bookId,
        filename: bookEbooks.filename,
        relativePath: bookEbooks.relativePath,
        sizeBytes: bookEbooks.sizeBytes,
        mtimeMs: bookEbooks.mtimeMs,
        isPrimary: bookEbooks.isPrimary,
        createdAt: bookEbooks.createdAt,
      })
      .from(bookEbooks)
      .where(inArray(bookEbooks.bookId, chunk))
      .orderBy(desc(bookEbooks.isPrimary), asc(bookEbooks.createdAt))
      .all();
    for (const row of ebookRows) {
      if (ebookByBook.has(row.bookId)) continue;
      ebookByBook.set(row.bookId, {
        filename: row.filename,
        relativePath: row.relativePath,
        sizeBytes: row.sizeBytes,
        mtimeMs: row.mtimeMs,
      });
    }
  }

  return {
    tracksByBook,
    chaptersByBook,
    authorsByBook,
    narratorsByBook,
    seriesByBook,
    ebookByBook,
  };
}

export function upsertBookProgress(
  deps: AppDependencies,
  userId: string,
  bookId: string,
  update: {
    currentTime?: number;
    isFinished?: boolean;
    timeListened?: number;
  }
) {
  const book = deps.db
    .select()
    .from(books)
    .where(and(eq(books.id, bookId), isNull(books.trashedAt)))
    .get();
  if (!book) return null;

  const existing = deps.db
    .select()
    .from(progress)
    .where(and(eq(progress.userId, userId), eq(progress.bookId, bookId)))
    .get();

  const nonPrimaryVersionIds = getNonPrimaryVersionIds(deps.db, bookId);
  const allActiveTracks = deps.db
    .select({
      id: tracks.id,
      versionId: tracks.versionId,
      trackIndex: tracks.trackIndex,
      durationSec: tracks.durationSec,
    })
    .from(tracks)
    .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
    .all();

  let targetTracks = allActiveTracks
    .filter((t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId))
    .sort((a, b) => a.trackIndex - b.trackIndex);

  if (existing?.preferredVersionId) {
    const preferredVersion = deps.db
      .select({ id: bookVersions.id, trashedAt: bookVersions.trashedAt })
      .from(bookVersions)
      .where(and(eq(bookVersions.id, existing.preferredVersionId), eq(bookVersions.bookId, bookId)))
      .get();
    if (preferredVersion && preferredVersion.trashedAt === null) {
      const preferredTracks = allActiveTracks
        .filter((t) => t.versionId === preferredVersion.id)
        .sort((a, b) => a.trackIndex - b.trackIndex);
      if (preferredTracks.length > 0) {
        targetTracks = preferredTracks;
      }
    }
  }

  const nowIso = new Date().toISOString();
  const nextPosition =
    typeof update.currentTime === 'number' && Number.isFinite(update.currentTime)
      ? Math.max(0, update.currentTime)
      : existing
        ? computeAbsSingleOverallPositionSec(deps, existing)
        : 0;

  const targetDuration =
    targetTracks.length > 0
      ? targetTracks.reduce((sum, t) => sum + Math.max(0, t.durationSec ?? 0), 0)
      : Math.max(0, book.durationSec ?? 0);
  const duration = targetDuration > 0 ? targetDuration : Math.max(0, book.durationSec ?? 0);
  const nextFinished =
    typeof update.isFinished === 'boolean'
      ? update.isFinished
      : duration > 0 && nextPosition >= duration - 1
        ? true
        : (existing?.isFinished ?? false);

  const nextFinishedAt = nextFinished ? (existing?.finishedAt ?? nowIso) : null;
  const nextCreditDuration = nextFinished
    ? existing?.isFinished
      ? existing.creditDuration
      : true
    : false;

  // Convert ABS book-overall currentTime to per-track { trackId, positionSec }
  let resolvedTrackId: string | null = targetTracks[0]?.id ?? existing?.trackId ?? null;
  let resolvedPositionSec = nextPosition;
  if (targetTracks.length > 0) {
    let remaining = Math.max(0, nextPosition);
    for (const t of targetTracks) {
      const dur = Math.max(0, t.durationSec ?? 0);
      if (remaining < dur || t === targetTracks[targetTracks.length - 1]) {
        resolvedTrackId = t.id;
        resolvedPositionSec = dur > 0 ? Math.min(remaining, dur) : remaining;
        break;
      }
      remaining -= dur;
    }
  }
  if (!nextFinished && resolvedPositionSec <= 0 && resolvedTrackId === targetTracks[0]?.id) {
    resolvedTrackId = null;
    resolvedPositionSec = 0;
  }

  deps.sqlite.transaction(() => {
    if (existing) {
      deps.db
        .update(progress)
        .set({
          trackId: resolvedTrackId,
          positionSec: resolvedPositionSec,
          isFinished: nextFinished,
          finishedAt: nextFinishedAt,
          creditDuration: nextCreditDuration,
          clientUpdatedAt: nowIso,
          serverUpdatedAt: nowIso,
        })
        .where(and(eq(progress.userId, userId), eq(progress.bookId, bookId)))
        .run();
    } else {
      deps.db
        .insert(progress)
        .values({
          userId,
          bookId,
          trackId: resolvedTrackId,
          positionSec: resolvedPositionSec,
          isFinished: nextFinished,
          finishedAt: nextFinishedAt,
          creditDuration: nextCreditDuration,
          playbackRate: null,
          clientUpdatedAt: nowIso,
          serverUpdatedAt: nowIso,
        })
        .run();
    }

    if (
      typeof update.timeListened === 'number' &&
      Number.isFinite(update.timeListened) &&
      update.timeListened > 0
    ) {
      const clampedListened = Math.min(MAX_ABS_TIME_LISTENING_SEC, update.timeListened);
      deps.db
        .insert(listeningSessions)
        .values({
          id: randomUUID(),
          userId,
          bookId,
          libraryId: book.libraryId ?? null,
          deviceSessionId: null,
          bookTitle: book.title,
          bookAuthor: book.author ?? null,
          startedAt: nowIso,
          endedAt: nowIso,
          timeListeningSec: clampedListened,
          startPositionSec: Math.max(0, nextPosition - clampedListened),
          endPositionSec: nextPosition,
          playbackRate: existing?.playbackRate ?? 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
    }
  })();

  const saved = deps.db
    .select()
    .from(progress)
    .where(and(eq(progress.userId, userId), eq(progress.bookId, bookId)))
    .get();

  if (saved) {
    const offsetSec = computeSingleProgressTrackOffset(deps.db, saved);
    const serialized = serializeProgressRecord(saved, offsetSec);
    deps.events.emitProgress(userId, 'abs', serialized);
    deps.hardcoverSync?.scheduleProgressSync(userId, bookId, {
      overallPositionSec: serialized.overallPositionSec,
      isFinished: saved.isFinished,
      finishedAt: saved.finishedAt,
      wasFinished: Boolean(existing?.isFinished),
      durationSec: book.durationSec,
    });
  }

  return saved ? mapAbsMediaProgress(saved, book, nextPosition) : null;
}

export function filterAccessibleBooks(auth: AuthContext, rows: (typeof books.$inferSelect)[]) {
  return rows.filter((b) => canAccessBook(auth, b));
}

export async function parseAbsJsonBody<T extends z.ZodTypeAny>(
  c: Context,
  schema: T
): Promise<{ ok: true; data: z.infer<T> } | { ok: false }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false };
  }
  return { ok: true, data: parsed.data };
}
