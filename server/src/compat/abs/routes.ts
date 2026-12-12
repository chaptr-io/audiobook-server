import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import {
  authors,
  bookAuthors,
  bookmarks,
  bookNarrators,
  bookSeries,
  books,
  bookVersions,
  chapters,
  collectionBooks,
  collections,
  libraries,
  libraryFolders,
  listeningSessions,
  narrators,
  progress,
  series,
  sessions,
  tracks,
  users,
} from '../../db/schema';
import { getOrCreateCoverThumbnail } from '../../lib/cover-thumbs';
import { resolveCoverPath, resolvePathInsideRoot } from '../../lib/path-safety';
import {
  canAccessBook,
  canAccessLibrary,
  canUserDownload,
  loadUserAllowedLibraryIds,
  resolveEffectivePermissions,
} from '../../lib/permissions';
import { serveAudioFile } from '../../lib/range';
import { getNonPrimaryVersionIds } from '../../services/book-versions';
import { getTrackRootDir } from '../../services/libraries';
import type { AppDependencies, AuthContext } from '../../types';
import { type AbsEnv, buildAbsLoginResponse, createAbsAuthMiddleware } from './auth';
import {
  type BookAuthorEntry,
  type BookSeriesEntry,
  mapAbsBookmark,
  mapAbsLibrary,
  mapAbsLibraryItem,
  mapAbsMediaProgress,
  mapAbsPlaybackSession,
  parseJsonStringArray,
  toUnixMs,
} from './mappers';

export const ABS_PLAYBACK_SESSION_IDLE_TTL_MS = 12 * 60 * 60 * 1000;
export const ABS_PLAYBACK_SESSION_MAX_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_ACTIVE_ABS_PLAYBACK_SESSIONS = 10_000;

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
  maxEntries = MAX_ACTIVE_ABS_PLAYBACK_SESSIONS
): void {
  for (const [key, session] of map) {
    if (isAbsPlaybackSessionExpired(session, nowMs)) {
      map.delete(key);
    }
  }
  const effectiveMax = Math.max(1, maxEntries);
  while (map.size >= effectiveMax) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function resolveActivePlaybackAccess(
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

export const MAX_ABS_ITEMS_LIMIT = 1000;
export const MAX_ABS_LOCAL_SESSIONS = 200;
export const MAX_ABS_TIME_LISTENING_SEC = 86_400;
const ABS_SQL_IN_CHUNK_SIZE = 400;

function chunkIds<T>(items: T[], size = ABS_SQL_IN_CHUNK_SIZE): T[][] {
  if (items.length <= size) return items.length > 0 ? [items] : [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function loadBookRelations(deps: AppDependencies, bookIds: string[]) {
  const tracksByBook = new Map<string, (typeof tracks.$inferSelect)[]>();
  const chaptersByBook = new Map<string, (typeof chapters.$inferSelect)[]>();
  const authorsByBook = new Map<string, BookAuthorEntry[]>();
  const narratorsByBook = new Map<string, string[]>();
  const seriesByBook = new Map<string, BookSeriesEntry[]>();

  if (bookIds.length === 0) {
    return { tracksByBook, chaptersByBook, authorsByBook, narratorsByBook, seriesByBook };
  }

  const bookIdChunks = chunkIds(bookIds);
  const nonPrimaryVersionIds = new Set<string>();
  for (const chunk of bookIdChunks) {
    const rows = deps.db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .where(and(inArray(bookVersions.bookId, chunk), eq(bookVersions.isPrimary, false)))
      .all();
    for (const v of rows) nonPrimaryVersionIds.add(v.id);
  }

  for (const chunk of bookIdChunks) {
    const allTracks = deps.db
      .select()
      .from(tracks)
      .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt)))
      .all();
    for (const t of allTracks) {
      if (t.versionId && nonPrimaryVersionIds.has(t.versionId)) continue;
      const list = tracksByBook.get(t.bookId) ?? [];
      list.push(t);
      tracksByBook.set(t.bookId, list);
    }
  }

  for (const chunk of bookIdChunks) {
    const allChapters = deps.db
      .select()
      .from(chapters)
      .where(inArray(chapters.bookId, chunk))
      .all();
    for (const ch of allChapters) {
      const list = chaptersByBook.get(ch.bookId) ?? [];
      list.push(ch);
      chaptersByBook.set(ch.bookId, list);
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

  return { tracksByBook, chaptersByBook, authorsByBook, narratorsByBook, seriesByBook };
}

function upsertBookProgress(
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

  const nowIso = new Date().toISOString();
  const nextPosition =
    typeof update.currentTime === 'number' && Number.isFinite(update.currentTime)
      ? Math.max(0, update.currentTime)
      : (existing?.positionSec ?? 0);

  const duration = Math.max(0, book.durationSec ?? 0);
  const nextFinished =
    typeof update.isFinished === 'boolean'
      ? update.isFinished
      : duration > 0 && nextPosition >= duration - 1
        ? true
        : (existing?.isFinished ?? false);

  const nextFinishedAt = nextFinished ? (existing?.finishedAt ?? nowIso) : null;

  const nonPrimaryVersionIds = getNonPrimaryVersionIds(deps.db, bookId);
  const firstTrack = deps.db
    .select({ id: tracks.id, versionId: tracks.versionId })
    .from(tracks)
    .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
    .all()
    .filter((t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId))
    .sort((a, b) => a.id.localeCompare(b.id))[0];

  if (existing) {
    deps.db
      .update(progress)
      .set({
        positionSec: nextPosition,
        isFinished: nextFinished,
        finishedAt: nextFinishedAt,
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
        trackId: firstTrack?.id ?? null,
        positionSec: nextPosition,
        isFinished: nextFinished,
        finishedAt: nextFinishedAt,
        playbackRate: 1,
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

  const saved = deps.db
    .select()
    .from(progress)
    .where(and(eq(progress.userId, userId), eq(progress.bookId, bookId)))
    .get();

  return saved ? mapAbsMediaProgress(saved, book) : null;
}

function filterAccessibleBooks(auth: AuthContext, rows: (typeof books.$inferSelect)[]) {
  return rows.filter((b) => canAccessBook(auth, b));
}

export function registerAbsApiRoutes(router: Hono<AbsEnv>, deps: AppDependencies) {
  const requireAbsAuth = createAbsAuthMiddleware(deps);
  const activePlaybackSessions = new Map<string, ActiveAbsPlaybackSession>();

  // ABS v2.26+ serves item covers without auth so <img> tags don't leak tokens in URLs.
  router.get('/api/items/:id/cover', async (c) => {
    const bookId = c.req.param('id');
    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt)))
      .get();

    if (!book?.coverPath) {
      return c.json({ error: 'Cover not found' }, 404);
    }

    const fullCoverPath = resolveCoverPath(deps.config.coversDir, book.coverPath);
    if (!fullCoverPath || !existsSync(fullCoverPath)) {
      return c.json({ error: 'Cover file missing' }, 404);
    }

    const widthParam = Number(c.req.query('width') ?? 0);
    if (widthParam > 0 && widthParam <= 400) {
      const thumb = await getOrCreateCoverThumbnail(
        deps.config.coversDir,
        book.id,
        fullCoverPath,
        widthParam <= 200 ? 'small' : 'thumb'
      );
      if (thumb && existsSync(thumb.path)) {
        return new Response(Bun.file(thumb.path), {
          status: 200,
          headers: {
            'Content-Type': thumb.mimeType,
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }
    }

    return new Response(Bun.file(fullCoverPath), {
      status: 200,
      headers: {
        'Content-Type': book.coverMime ?? 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  });

  router.use('/api/*', requireAbsAuth);

  // --- User & Progress ---

  router.get('/api/me', (c) => {
    const auth = c.get('auth');
    const token = c.get('absToken');
    const loginPayload = buildAbsLoginResponse(deps, auth, token);
    if (!loginPayload) return c.json({ error: 'User not found' }, 404);
    return c.json(loginPayload.user);
  });

  router.get('/api/me/items-in-progress', (c) => {
    const auth = c.get('auth');
    const progRows = deps.db
      .select({ prog: progress, book: books })
      .from(progress)
      .innerJoin(books, eq(progress.bookId, books.id))
      .where(
        and(
          eq(progress.userId, auth.userId),
          eq(progress.isFinished, false),
          isNull(books.trashedAt)
        )
      )
      .orderBy(desc(progress.serverUpdatedAt))
      .all()
      .filter((r) => canAccessBook(auth, r.book) && r.prog.positionSec > 0);

    const bookIds = progRows.map((r) => r.book.id);
    const rels = loadBookRelations(deps, bookIds);

    const libraryItems = progRows.map((r) =>
      mapAbsLibraryItem({
        book: r.book,
        tracks: rels.tracksByBook.get(r.book.id) ?? [],
        chapters: rels.chaptersByBook.get(r.book.id) ?? [],
        authors: rels.authorsByBook.get(r.book.id),
        narrators: rels.narratorsByBook.get(r.book.id),
        series: rels.seriesByBook.get(r.book.id),
        progress: r.prog,
      })
    );

    return c.json({ libraryItems });
  });

  router.get('/api/me/listening-stats', (c) => {
    const auth = c.get('auth');
    const historyRows = deps.db
      .select()
      .from(listeningSessions)
      .where(eq(listeningSessions.userId, auth.userId))
      .orderBy(desc(listeningSessions.startedAt))
      .all();

    let totalTime = 0;
    const days: Record<string, number> = {};
    const dayOfWeek: Record<string, number> = {};
    const items: Record<
      string,
      { id: string; timeListening: number; mediaMetadata: { title: string } }
    > = {};
    const todayStr = new Date().toISOString().slice(0, 10);
    let today = 0;

    for (const row of historyRows) {
      const sec = Math.max(0, row.timeListeningSec ?? 0);
      totalTime += sec;
      const dateStr = row.startedAt.slice(0, 10);
      days[dateStr] = (days[dateStr] ?? 0) + sec;
      if (dateStr === todayStr) today += sec;

      const parsed = new Date(row.startedAt);
      if (!Number.isNaN(parsed.getTime())) {
        const dow = parsed.toLocaleDateString('en-US', { weekday: 'long' });
        dayOfWeek[dow] = (dayOfWeek[dow] ?? 0) + sec;
      }

      if (row.bookId) {
        let itemEntry = items[row.bookId];
        if (!itemEntry) {
          itemEntry = {
            id: row.bookId,
            timeListening: 0,
            mediaMetadata: { title: row.bookTitle },
          };
          items[row.bookId] = itemEntry;
        }
        itemEntry.timeListening += sec;
      }
    }

    const recentSessions = historyRows.slice(0, 10).map((r) => {
      const startedTs = toUnixMs(r.startedAt);
      const updatedTs = toUnixMs(r.endedAt || r.updatedAt);
      return {
        id: r.id,
        userId: auth.userId,
        libraryId: r.libraryId ?? '',
        libraryItemId: r.bookId ?? '',
        mediaType: 'book',
        displayTitle: r.bookTitle,
        displayAuthor: r.bookAuthor || 'Unknown Author',
        coverPath: r.bookId ? `/abs/api/items/${r.bookId}/cover` : null,
        duration: 0,
        timeListening: r.timeListeningSec ?? 0,
        startTime: r.startPositionSec ?? 0,
        currentTime: r.endPositionSec ?? 0,
        startedAt: startedTs,
        updatedAt: updatedTs,
        date: r.startedAt.slice(0, 10),
      };
    });

    return c.json({
      totalTime,
      items,
      days,
      dayOfWeek,
      today,
      recentSessions,
    });
  });

  router.get('/api/me/listening-sessions', (c) => {
    const auth = c.get('auth');
    const itemsPerPage = Math.min(100, Math.max(1, Number(c.req.query('itemsPerPage') ?? 10)));
    const page = Math.max(0, Number(c.req.query('page') ?? 0));

    const allRows = deps.db
      .select()
      .from(listeningSessions)
      .where(eq(listeningSessions.userId, auth.userId))
      .orderBy(desc(listeningSessions.startedAt))
      .all();

    const slice = allRows.slice(page * itemsPerPage, (page + 1) * itemsPerPage);
    const sessionsOut = slice.map((r) => {
      const startedTs = toUnixMs(r.startedAt);
      const updatedTs = toUnixMs(r.endedAt || r.updatedAt);
      return {
        id: r.id,
        userId: auth.userId,
        libraryId: r.libraryId ?? '',
        libraryItemId: r.bookId ?? '',
        mediaType: 'book',
        displayTitle: r.bookTitle,
        displayAuthor: r.bookAuthor || 'Unknown Author',
        coverPath: r.bookId ? `/abs/api/items/${r.bookId}/cover` : null,
        duration: 0,
        timeListening: r.timeListeningSec ?? 0,
        startTime: r.startPositionSec ?? 0,
        currentTime: r.endPositionSec ?? 0,
        startedAt: startedTs,
        updatedAt: updatedTs,
        date: r.startedAt.slice(0, 10),
      };
    });

    return c.json({
      total: allRows.length,
      numPages: Math.ceil(allRows.length / itemsPerPage),
      page,
      itemsPerPage,
      sessions: sessionsOut,
    });
  });

  router.get('/api/me/progress/:id', (c) => {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt)))
      .get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Not found' }, 404);
    }
    const prog = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, bookId)))
      .get();
    if (!prog) {
      return c.json({ error: 'Progress not found' }, 404);
    }
    return c.json(mapAbsMediaProgress(prog, book));
  });

  function buildAbsYearStats(userId: string | null, yearNum: number) {
    const yearPrefix = `${yearNum}-`;
    const sessionRows = userId
      ? deps.db.select().from(listeningSessions).where(eq(listeningSessions.userId, userId)).all()
      : deps.db.select().from(listeningSessions).all();

    const yearSessions = sessionRows.filter((s) => s.startedAt.startsWith(yearPrefix));
    const bookIds = Array.from(
      new Set(yearSessions.map((s) => s.bookId).filter((id): id is string => Boolean(id)))
    );
    const yearBooks: Array<typeof books.$inferSelect> = [];
    for (const chunk of chunkIds(bookIds)) {
      yearBooks.push(...deps.db.select().from(books).where(inArray(books.id, chunk)).all());
    }
    const bookMap = new Map(yearBooks.map((b) => [b.id, b]));

    const progRows = userId
      ? deps.db.select().from(progress).where(eq(progress.userId, userId)).all()
      : deps.db.select().from(progress).all();
    const finishedThisYear = progRows.filter(
      (p) => p.isFinished && p.finishedAt?.startsWith(yearPrefix)
    );
    const finishedBookIds = Array.from(new Set(finishedThisYear.map((p) => p.bookId)));
    const finishedBooks: Array<typeof books.$inferSelect> = [];
    for (const chunk of chunkIds(finishedBookIds)) {
      finishedBooks.push(...deps.db.select().from(books).where(inArray(books.id, chunk)).all());
    }

    let totalListeningTime = 0;
    const authorTime = new Map<string, number>();
    const genreTime = new Map<string, number>();
    const narratorTime = new Map<string, number>();
    const monthTime = new Map<number, number>();
    const dayTime = new Map<string, number>();

    for (const s of yearSessions) {
      const dur = Math.max(0, s.timeListeningSec ?? 0);
      totalListeningTime += dur;
      const d = new Date(s.startedAt);
      if (!Number.isNaN(d.getTime())) {
        monthTime.set(d.getUTCMonth(), (monthTime.get(d.getUTCMonth()) ?? 0) + dur);
        const dayKey = s.startedAt.slice(0, 10);
        dayTime.set(dayKey, (dayTime.get(dayKey) ?? 0) + dur);
      }
      const b = s.bookId ? bookMap.get(s.bookId) : undefined;
      if (b) {
        if (b.author) {
          authorTime.set(b.author, (authorTime.get(b.author) ?? 0) + dur);
        }
        if (b.narrator) {
          narratorTime.set(b.narrator, (narratorTime.get(b.narrator) ?? 0) + dur);
        }
        for (const g of parseJsonStringArray(b.genresJson)) {
          genreTime.set(g, (genreTime.get(g) ?? 0) + dur);
        }
      }
    }

    const topAuthors = Array.from(authorTime.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, time]) => ({ id: name, name, time }));
    const topGenres = Array.from(genreTime.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([genre, time]) => ({ genre, time }));
    const topNarrators = Array.from(narratorTime.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, time]) => ({ name, time }));

    const mostListenedMonthEntry = Array.from(monthTime.entries()).sort((a, b) => b[1] - a[1])[0];
    const mostListenedDayEntry = Array.from(dayTime.entries()).sort((a, b) => b[1] - a[1])[0];

    return {
      numBooksFinished: finishedBooks.length,
      numBooksListened: yearBooks.length,
      numListeningSessions: yearSessions.length,
      totalListeningTime,
      totalListeningSessions: yearSessions.length,
      booksWithCovers: yearBooks.filter((b) => Boolean(b.coverPath)).map((b) => b.id),
      finishedBooksWithCovers: finishedBooks.filter((b) => Boolean(b.coverPath)).map((b) => b.id),
      topAuthors,
      topGenres,
      topNarrators,
      mostListenedMonth: mostListenedMonthEntry
        ? { month: mostListenedMonthEntry[0], time: mostListenedMonthEntry[1] }
        : { month: 0, time: 0 },
      mostListenedDay: mostListenedDayEntry
        ? { date: mostListenedDayEntry[0], time: mostListenedDayEntry[1] }
        : { date: `${yearNum}-01-01`, time: 0 },
      listeningTimeByMonth: Array.from({ length: 12 }, (_, m) => ({
        month: m,
        time: monthTime.get(m) ?? 0,
      })),
    };
  }

  router.get('/api/me/stats/year/:year', (c) => {
    const auth = c.get('auth');
    const yearNum = Number(c.req.param('year'));
    if (!Number.isInteger(yearNum) || yearNum < 1970 || yearNum > 2100) {
      return c.json({ error: 'Invalid year' }, 400);
    }
    return c.json(buildAbsYearStats(auth.userId, yearNum));
  });

  router.get('/api/stats/year/:year', (c) => {
    const auth = c.get('auth');
    const yearNum = Number(c.req.param('year'));
    if (!Number.isInteger(yearNum) || yearNum < 1970 || yearNum > 2100) {
      return c.json({ error: 'Invalid year' }, 400);
    }
    return c.json(buildAbsYearStats(auth.role === 'admin' ? null : auth.userId, yearNum));
  });

  router.patch('/api/me/progress/:id', async (c) => {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt)))
      .get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Not found' }, 404);
    }
    let body: { currentTime?: unknown; isFinished?: unknown } = {};
    try {
      body = (await c.req.json()) as { currentTime?: unknown; isFinished?: unknown };
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const updated = upsertBookProgress(deps, auth.userId, bookId, {
      currentTime: typeof body.currentTime === 'number' ? body.currentTime : undefined,
      isFinished: typeof body.isFinished === 'boolean' ? body.isFinished : undefined,
    });
    if (!updated) return c.json({ error: 'Not found' }, 404);
    return c.json({});
  });

  router.post('/api/me/item/:id/bookmark', async (c) => {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt)))
      .get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Not found' }, 404);
    }
    let body: { time?: unknown; title?: unknown };
    try {
      body = (await c.req.json()) as { time?: unknown; title?: unknown };
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const time =
      typeof body.time === 'number' && Number.isFinite(body.time) ? Math.max(0, body.time) : 0;
    const title =
      typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'Bookmark';
    const nowIso = new Date().toISOString();

    const bmId = randomUUID();
    deps.db
      .insert(bookmarks)
      .values({
        id: bmId,
        userId: auth.userId,
        bookId,
        trackId: null,
        positionSec: time,
        timeSec: time,
        title,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const created = deps.db.select().from(bookmarks).where(eq(bookmarks.id, bmId)).get();
    return c.json(
      created
        ? mapAbsBookmark(created)
        : { libraryItemId: bookId, time, title, createdAt: Date.now() }
    );
  });

  router.patch('/api/me/item/:id/bookmark', async (c) => {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    let body: { time?: unknown; title?: unknown };
    try {
      body = (await c.req.json()) as { time?: unknown; title?: unknown };
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const time = typeof body.time === 'number' ? body.time : -1;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const existing = deps.db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, auth.userId), eq(bookmarks.bookId, bookId)))
      .all()
      .find((b) => Math.abs((b.timeSec ?? b.positionSec) - time) < 0.5);

    if (!existing) {
      return c.json({ error: 'Bookmark not found' }, 404);
    }
    const nowIso = new Date().toISOString();
    deps.db
      .update(bookmarks)
      .set({ title: title || existing.title, updatedAt: nowIso })
      .where(eq(bookmarks.id, existing.id))
      .run();

    const updated = deps.db.select().from(bookmarks).where(eq(bookmarks.id, existing.id)).get();
    return c.json(updated ? mapAbsBookmark(updated) : mapAbsBookmark(existing));
  });

  router.delete('/api/me/item/:id/bookmark/:time', (c) => {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    const time = Number(c.req.param('time'));
    const existing = deps.db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, auth.userId), eq(bookmarks.bookId, bookId)))
      .all()
      .find((b) => Math.abs((b.timeSec ?? b.positionSec) - time) < 0.5);

    if (existing) {
      deps.db.delete(bookmarks).where(eq(bookmarks.id, existing.id)).run();
    }
    return c.json({});
  });

  // --- Libraries & Browsing ---

  router.get('/api/libraries', (c) => {
    const auth = c.get('auth');
    const allLibs = deps.db.select().from(libraries).all();
    const accessible = allLibs
      .filter((lib) => canAccessLibrary(auth, lib.id))
      .sort((a, b) => a.displayOrder - b.displayOrder);

    const folders = deps.db.select().from(libraryFolders).all();
    const foldersByLib = new Map<string, (typeof libraryFolders.$inferSelect)[]>();
    for (const f of folders) {
      const list = foldersByLib.get(f.libraryId) ?? [];
      list.push(f);
      foldersByLib.set(f.libraryId, list);
    }

    return c.json({
      libraries: accessible.map((lib) => mapAbsLibrary(lib, foldersByLib.get(lib.id) ?? [])),
    });
  });

  router.get('/api/libraries/:id', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }
    const lib = deps.db.select().from(libraries).where(eq(libraries.id, libId)).get();
    if (!lib) return c.json({ error: 'Library not found' }, 404);
    const folders = deps.db
      .select()
      .from(libraryFolders)
      .where(eq(libraryFolders.libraryId, libId))
      .all();
    const mappedLib = mapAbsLibrary(lib, folders);

    const include = (c.req.query('include') ?? '').split(',').map((s) => s.trim());
    if (include.includes('filterdata')) {
      const libBooks = filterAccessibleBooks(
        auth,
        deps.db
          .select()
          .from(books)
          .where(and(eq(books.libraryId, libId), isNull(books.trashedAt)))
          .all()
      );
      const bookIds = libBooks.map((b) => b.id);
      const rels = loadBookRelations(deps, bookIds);

      const authorsMap = new Map<string, string>();
      const seriesMap = new Map<string, string>();
      const genresSet = new Set<string>();
      const tagsSet = new Set<string>();
      const narratorsSet = new Set<string>();
      const languagesSet = new Set<string>();

      for (const b of libBooks) {
        for (const a of rels.authorsByBook.get(b.id) ?? []) {
          authorsMap.set(a.id, a.name);
        }
        for (const s of rels.seriesByBook.get(b.id) ?? []) {
          seriesMap.set(s.id, s.name);
        }
        for (const g of parseJsonStringArray(b.genresJson)) {
          genresSet.add(g);
        }
        for (const t of parseJsonStringArray(b.tagsJson)) {
          tagsSet.add(t);
        }
        for (const n of rels.narratorsByBook.get(b.id) ?? []) {
          narratorsSet.add(n);
        }
        if (b.narrator) {
          narratorsSet.add(b.narrator);
        }
        if (b.language) {
          languagesSet.add(b.language);
        }
      }

      return c.json({
        library: mappedLib,
        filterdata: {
          authors: Array.from(authorsMap.entries())
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          genres: Array.from(genresSet).sort((a, b) => a.localeCompare(b)),
          tags: Array.from(tagsSet).sort((a, b) => a.localeCompare(b)),
          series: Array.from(seriesMap.entries())
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          narrators: Array.from(narratorsSet).sort((a, b) => a.localeCompare(b)),
          languages: Array.from(languagesSet).sort((a, b) => a.localeCompare(b)),
        },
        issues: 0,
        numUserPlaylists: 0,
      });
    }

    return c.json(mappedLib);
  });

  router.get('/api/libraries/:id/items', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const rawLimit = Number(c.req.query('limit') ?? 0);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), MAX_ABS_ITEMS_LIMIT)
        : MAX_ABS_ITEMS_LIMIT;
    const rawPage = Number(c.req.query('page') ?? 0);
    const page = Number.isFinite(rawPage) && rawPage >= 0 ? Math.floor(rawPage) : 0;
    const sort = c.req.query('sort') ?? 'media.metadata.title';
    const isDesc = c.req.query('desc') === '1' || c.req.query('desc') === 'true';
    const filterParam = c.req.query('filter')?.trim() ?? '';

    const rawBooks = deps.db
      .select()
      .from(books)
      .where(and(eq(books.libraryId, libId), isNull(books.trashedAt)))
      .all();

    let accessible = filterAccessibleBooks(auth, rawBooks);

    if (filterParam) {
      const dotIdx = filterParam.indexOf('.');
      const group = dotIdx >= 0 ? filterParam.slice(0, dotIdx) : filterParam;
      const encodedVal = dotIdx >= 0 ? filterParam.slice(dotIdx + 1) : '';
      let filterVal = '';
      if (encodedVal) {
        try {
          filterVal = Buffer.from(decodeURIComponent(encodedVal), 'base64').toString('utf8');
        } catch {
          filterVal = encodedVal;
        }
      }
      const filterLower = filterVal.toLowerCase();

      if (filterVal) {
        if (group === 'genres') {
          accessible = accessible.filter((b) =>
            parseJsonStringArray(b.genresJson).some((g) => g.toLowerCase() === filterLower)
          );
        } else if (group === 'tags') {
          accessible = accessible.filter((b) =>
            parseJsonStringArray(b.tagsJson).some((t) => t.toLowerCase() === filterLower)
          );
        } else if (group === 'languages') {
          accessible = accessible.filter((b) => (b.language ?? '').toLowerCase() === filterLower);
        } else if (group === 'authors' || group === 'series' || group === 'narrators') {
          const allIds = accessible.map((b) => b.id);
          const filterRels = loadBookRelations(deps, allIds);
          if (group === 'authors') {
            accessible = accessible.filter((b) =>
              (filterRels.authorsByBook.get(b.id) ?? []).some(
                (a) => a.id === filterVal || a.name.toLowerCase() === filterLower
              )
            );
          } else if (group === 'series') {
            accessible = accessible.filter((b) =>
              (filterRels.seriesByBook.get(b.id) ?? []).some(
                (s) => s.id === filterVal || s.name.toLowerCase() === filterLower
              )
            );
          } else if (group === 'narrators') {
            accessible = accessible.filter(
              (b) =>
                (b.narrator ?? '').toLowerCase() === filterLower ||
                (filterRels.narratorsByBook.get(b.id) ?? []).some(
                  (n) => n.toLowerCase() === filterLower
                )
            );
          }
        } else if (group === 'progress') {
          const progRows = deps.db
            .select()
            .from(progress)
            .where(eq(progress.userId, auth.userId))
            .all();
          const progByBook = new Map(progRows.map((p) => [p.bookId, p]));
          accessible = accessible.filter((b) => {
            const p = progByBook.get(b.id);
            if (filterLower === 'finished') return Boolean(p?.isFinished);
            if (filterLower === 'not-finished') return !p?.isFinished;
            if (filterLower === 'in-progress')
              return Boolean(p && !p.isFinished && p.positionSec > 0);
            if (filterLower === 'not-started') return !p || (!p.isFinished && p.positionSec <= 0);
            return true;
          });
        }
      }
    }

    if (sort === 'random') {
      for (let i = accessible.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = accessible[i]!;
        accessible[i] = accessible[j]!;
        accessible[j] = tmp;
      }
    } else {
      const progByBook =
        sort === 'progress' || sort === 'progress.createdAt' || sort === 'progress.finishedAt'
          ? new Map(
              deps.db
                .select()
                .from(progress)
                .where(eq(progress.userId, auth.userId))
                .all()
                .map((p) => [p.bookId, p])
            )
          : null;

      accessible.sort((a, b) => {
        let cmp = 0;
        if (sort === 'addedAt' || sort === 'birthtimeMs') {
          cmp = toUnixMs(a.createdAt) - toUnixMs(b.createdAt);
        } else if (sort === 'mtimeMs') {
          cmp = toUnixMs(a.updatedAt) - toUnixMs(b.updatedAt);
        } else if (sort === 'media.metadata.publishedYear') {
          cmp = (a.publishedYear ?? 0) - (b.publishedYear ?? 0);
        } else if (sort === 'media.metadata.authorName' || sort === 'media.metadata.authorNameLF') {
          cmp = (a.author ?? '').localeCompare(b.author ?? '');
        } else if (sort === 'media.duration') {
          cmp = (a.durationSec ?? 0) - (b.durationSec ?? 0);
        } else if (sort === 'progress' || sort === 'progress.createdAt') {
          cmp =
            toUnixMs(progByBook?.get(a.id)?.serverUpdatedAt) -
            toUnixMs(progByBook?.get(b.id)?.serverUpdatedAt);
        } else if (sort === 'progress.finishedAt') {
          cmp =
            toUnixMs(progByBook?.get(a.id)?.finishedAt) -
            toUnixMs(progByBook?.get(b.id)?.finishedAt);
        } else {
          cmp = a.title.localeCompare(b.title);
        }
        return isDesc ? -cmp : cmp;
      });
    }

    const total = accessible.length;
    const paged = accessible.slice(page * limit, (page + 1) * limit);
    const bookIds = paged.map((b) => b.id);
    const rels = loadBookRelations(deps, bookIds);

    const results = paged.map((b) =>
      mapAbsLibraryItem({
        book: b,
        tracks: rels.tracksByBook.get(b.id) ?? [],
        chapters: rels.chaptersByBook.get(b.id) ?? [],
        authors: rels.authorsByBook.get(b.id),
        narrators: rels.narratorsByBook.get(b.id),
        series: rels.seriesByBook.get(b.id),
      })
    );

    return c.json({
      results,
      total,
      limit,
      page,
      sortBy: sort,
      sortDesc: isDesc,
      minified: c.req.query('minified') === '1',
      collapseseries: false,
      include: '',
    });
  });

  router.get('/api/libraries/:id/personalized', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') ?? 10)));
    const libBooks = filterAccessibleBooks(
      auth,
      deps.db
        .select()
        .from(books)
        .where(and(eq(books.libraryId, libId), isNull(books.trashedAt)))
        .all()
    );

    const progRows = deps.db.select().from(progress).where(eq(progress.userId, auth.userId)).all();
    const progByBook = new Map(progRows.map((p) => [p.bookId, p]));

    const continueListeningBooks = libBooks
      .filter((b) => {
        const p = progByBook.get(b.id);
        return p && !p.isFinished && p.positionSec > 0;
      })
      .sort(
        (a, b) =>
          toUnixMs(progByBook.get(b.id)?.serverUpdatedAt) -
          toUnixMs(progByBook.get(a.id)?.serverUpdatedAt)
      )
      .slice(0, limit);

    const recentlyAddedBooks = [...libBooks]
      .sort((a, b) => toUnixMs(b.createdAt) - toUnixMs(a.createdAt))
      .slice(0, limit);

    const neededIds = Array.from(
      new Set([...continueListeningBooks.map((b) => b.id), ...recentlyAddedBooks.map((b) => b.id)])
    );
    const rels = loadBookRelations(deps, neededIds);

    const mapShelfBook = (b: typeof books.$inferSelect) =>
      mapAbsLibraryItem({
        book: b,
        tracks: rels.tracksByBook.get(b.id) ?? [],
        chapters: rels.chaptersByBook.get(b.id) ?? [],
        authors: rels.authorsByBook.get(b.id),
        narrators: rels.narratorsByBook.get(b.id),
        series: rels.seriesByBook.get(b.id),
        progress: progByBook.get(b.id) ?? null,
      });

    const shelves = [];
    if (continueListeningBooks.length > 0) {
      shelves.push({
        id: 'continue-listening',
        label: 'Continue Listening',
        labelStringKey: 'LabelContinueListening',
        type: 'book',
        entities: continueListeningBooks.map(mapShelfBook),
        total: continueListeningBooks.length,
      });
    }
    shelves.push({
      id: 'recently-added',
      label: 'Recently Added',
      labelStringKey: 'LabelRecentlyAdded',
      type: 'book',
      entities: recentlyAddedBooks.map(mapShelfBook),
      total: recentlyAddedBooks.length,
    });

    return c.json(shelves);
  });

  router.get('/api/libraries/:id/series', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const libBooks = filterAccessibleBooks(
      auth,
      deps.db
        .select()
        .from(books)
        .where(and(eq(books.libraryId, libId), isNull(books.trashedAt)))
        .all()
    );
    const bookIds = libBooks.map((b) => b.id);
    const bookMap = new Map(libBooks.map((b) => [b.id, b]));
    const rels = loadBookRelations(deps, bookIds);

    const seriesGroups = new Map<
      string,
      { id: string; name: string; books: (typeof books.$inferSelect)[] }
    >();

    for (const b of libBooks) {
      const bSeries = rels.seriesByBook.get(b.id) ?? [];
      for (const s of bSeries) {
        const group = seriesGroups.get(s.id) ?? { id: s.id, name: s.name, books: [] };
        group.books.push(b);
        seriesGroups.set(s.id, group);
      }
    }

    const results = Array.from(seriesGroups.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((g) => ({
        id: g.id,
        name: g.name,
        nameIgnorePrefix: g.name,
        description: null,
        addedAt: toUnixMs(g.books[0]?.createdAt),
        totalDuration: g.books.reduce((sum, b) => sum + (b.durationSec ?? 0), 0),
        books: g.books.map((b) =>
          mapAbsLibraryItem({
            book: bookMap.get(b.id)!,
            tracks: rels.tracksByBook.get(b.id) ?? [],
            chapters: rels.chaptersByBook.get(b.id) ?? [],
            authors: rels.authorsByBook.get(b.id),
            narrators: rels.narratorsByBook.get(b.id),
            series: rels.seriesByBook.get(b.id),
          })
        ),
      }));

    return c.json({
      results,
      total: results.length,
      limit: results.length,
      page: 0,
    });
  });

  router.get('/api/series/:id', (c) => {
    const auth = c.get('auth');
    const seriesId = c.req.param('id');
    const seriesRow = deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    if (!seriesRow) {
      return c.json({ error: 'Series not found' }, 404);
    }

    const seriesBookRows = deps.db
      .select({ book: books, sequence: bookSeries.sequence })
      .from(bookSeries)
      .innerJoin(books, eq(bookSeries.bookId, books.id))
      .where(and(eq(bookSeries.seriesId, seriesId), isNull(books.trashedAt)))
      .all()
      .filter((r) => canAccessBook(auth, r.book))
      .sort((a, b) => {
        const na = Number(a.sequence ?? Number.MAX_SAFE_INTEGER);
        const nb = Number(b.sequence ?? Number.MAX_SAFE_INTEGER);
        if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
        return a.book.title.localeCompare(b.book.title);
      });

    if (seriesBookRows.length === 0) {
      return c.json({ error: 'Series not found' }, 404);
    }

    const bookIds = seriesBookRows.map((r) => r.book.id);
    const rels = loadBookRelations(deps, bookIds);

    return c.json({
      id: seriesRow.id,
      name: seriesRow.name,
      nameIgnorePrefix: seriesRow.name,
      description: seriesRow.description ?? null,
      addedAt: toUnixMs(seriesRow.createdAt),
      updatedAt: toUnixMs(seriesRow.updatedAt),
      totalDuration: seriesBookRows.reduce((sum, r) => sum + (r.book.durationSec ?? 0), 0),
      books: seriesBookRows.map((r) =>
        mapAbsLibraryItem({
          book: r.book,
          tracks: rels.tracksByBook.get(r.book.id) ?? [],
          chapters: rels.chaptersByBook.get(r.book.id) ?? [],
          authors: rels.authorsByBook.get(r.book.id),
          narrators: rels.narratorsByBook.get(r.book.id),
          series: rels.seriesByBook.get(r.book.id),
        })
      ),
    });
  });

  router.get('/api/authors/:id', (c) => {
    const auth = c.get('auth');
    const authorId = c.req.param('id');
    const authorRow = deps.db.select().from(authors).where(eq(authors.id, authorId)).get();
    if (!authorRow) {
      return c.json({ error: 'Author not found' }, 404);
    }

    const authorBookRows = deps.db
      .select({ book: books })
      .from(bookAuthors)
      .innerJoin(books, eq(bookAuthors.bookId, books.id))
      .where(and(eq(bookAuthors.authorId, authorId), isNull(books.trashedAt)))
      .all()
      .filter((r) => canAccessBook(auth, r.book));

    if (authorBookRows.length === 0) {
      return c.json({ error: 'Author not found' }, 404);
    }

    const bookIds = authorBookRows.map((r) => r.book.id);
    const rels = loadBookRelations(deps, bookIds);

    return c.json({
      id: authorRow.id,
      asin: null,
      name: authorRow.name,
      description: authorRow.bio ?? null,
      imagePath: null,
      addedAt: toUnixMs(authorRow.createdAt),
      updatedAt: toUnixMs(authorRow.updatedAt),
      libraryItems: authorBookRows.map((r) =>
        mapAbsLibraryItem({
          book: r.book,
          tracks: rels.tracksByBook.get(r.book.id) ?? [],
          chapters: rels.chaptersByBook.get(r.book.id) ?? [],
          authors: rels.authorsByBook.get(r.book.id),
          narrators: rels.narratorsByBook.get(r.book.id),
          series: rels.seriesByBook.get(r.book.id),
        })
      ),
      series: [],
    });
  });

  router.get('/api/libraries/:id/authors', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const libBooks = filterAccessibleBooks(
      auth,
      deps.db
        .select()
        .from(books)
        .where(and(eq(books.libraryId, libId), isNull(books.trashedAt)))
        .all()
    );
    const rels = loadBookRelations(
      deps,
      libBooks.map((b) => b.id)
    );

    const authorCounts = new Map<string, { id: string; name: string; numBooks: number }>();
    for (const b of libBooks) {
      const bAuthors = rels.authorsByBook.get(b.id) ?? [];
      for (const a of bAuthors) {
        const entry = authorCounts.get(a.id) ?? { id: a.id, name: a.name, numBooks: 0 };
        entry.numBooks += 1;
        authorCounts.set(a.id, entry);
      }
    }

    const authorsOut = Array.from(authorCounts.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => ({
        id: a.id,
        name: a.name,
        description: null,
        imagePath: null,
        numBooks: a.numBooks,
      }));

    return c.json({ authors: authorsOut });
  });

  router.get('/api/libraries/:id/collections', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const userCols = deps.db
      .select()
      .from(collections)
      .where(eq(collections.userId, auth.userId))
      .all();

    const colIds = userCols.map((col) => col.id);
    const colBookRows: Array<{ collectionId: string; book: typeof books.$inferSelect }> = [];
    for (const chunk of chunkIds(colIds)) {
      colBookRows.push(
        ...deps.db
          .select({ collectionId: collectionBooks.collectionId, book: books })
          .from(collectionBooks)
          .innerJoin(books, eq(collectionBooks.bookId, books.id))
          .where(and(inArray(collectionBooks.collectionId, chunk), isNull(books.trashedAt)))
          .all()
          .filter((r) => r.book.libraryId === libId && canAccessBook(auth, r.book))
      );
    }

    const allBookIds = Array.from(new Set(colBookRows.map((r) => r.book.id)));
    const rels = loadBookRelations(deps, allBookIds);

    const results = userCols.map((col) => {
      const items = colBookRows
        .filter((r) => r.collectionId === col.id)
        .map((r) =>
          mapAbsLibraryItem({
            book: r.book,
            tracks: rels.tracksByBook.get(r.book.id) ?? [],
            chapters: rels.chaptersByBook.get(r.book.id) ?? [],
            authors: rels.authorsByBook.get(r.book.id),
            narrators: rels.narratorsByBook.get(r.book.id),
            series: rels.seriesByBook.get(r.book.id),
          })
        );
      return {
        id: col.id,
        libraryId: libId,
        userId: col.userId,
        name: col.name,
        description: col.description ?? null,
        books: items,
        lastUpdate: toUnixMs(col.updatedAt),
        createdAt: toUnixMs(col.createdAt),
      };
    });

    return c.json({
      results,
      total: results.length,
      limit: results.length,
      page: 0,
    });
  });

  router.get('/api/libraries/:id/search', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    if (!q) {
      return c.json({ book: [], authors: [], series: [], tags: [], narrators: [] });
    }

    const libBooks = filterAccessibleBooks(
      auth,
      deps.db
        .select()
        .from(books)
        .where(and(eq(books.libraryId, libId), isNull(books.trashedAt)))
        .all()
    );

    const matchedBooks = libBooks
      .filter(
        (b) =>
          b.title.toLowerCase().includes(q) ||
          (b.author ?? '').toLowerCase().includes(q) ||
          (b.series ?? '').toLowerCase().includes(q)
      )
      .slice(0, 25);

    const rels = loadBookRelations(
      deps,
      matchedBooks.map((b) => b.id)
    );

    return c.json({
      book: matchedBooks.map((b) => ({
        libraryItem: mapAbsLibraryItem({
          book: b,
          tracks: rels.tracksByBook.get(b.id) ?? [],
          chapters: rels.chaptersByBook.get(b.id) ?? [],
          authors: rels.authorsByBook.get(b.id),
          narrators: rels.narratorsByBook.get(b.id),
          series: rels.seriesByBook.get(b.id),
        }),
        matchKey: 'title',
        matchText: b.title,
      })),
      authors: [],
      series: [],
      tags: [],
      narrators: [],
    });
  });

  // --- Items, Covers, Playback & Downloads ---

  router.get('/api/items/:id', (c) => {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt)))
      .get();

    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Item not found' }, 404);
    }

    const expanded = c.req.query('expanded') === '1' || c.req.query('expanded') === 'true';
    const include = (c.req.query('include') ?? '').split(',');
    const rels = loadBookRelations(deps, [book.id]);
    const prog = include.includes('progress')
      ? deps.db
          .select()
          .from(progress)
          .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, book.id)))
          .get()
      : null;

    return c.json(
      mapAbsLibraryItem({
        book,
        tracks: rels.tracksByBook.get(book.id) ?? [],
        chapters: rels.chaptersByBook.get(book.id) ?? [],
        authors: rels.authorsByBook.get(book.id),
        narrators: rels.narratorsByBook.get(book.id),
        series: rels.seriesByBook.get(book.id),
        progress: prog ?? null,
        expanded,
      })
    );
  });

  router.post('/api/items/:id/play', async (c) => {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt)))
      .get();

    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Item not found' }, 404);
    }

    let deviceInfo: Record<string, unknown> = {};
    try {
      const body = (await c.req.json()) as { deviceInfo?: Record<string, unknown> };
      if (body.deviceInfo && typeof body.deviceInfo === 'object') {
        deviceInfo = body.deviceInfo;
      }
    } catch {
      // optional body
    }

    const rels = loadBookRelations(deps, [book.id]);
    const prog = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, book.id)))
      .get();

    const sessionId = randomUUID();
    const nowMs = Date.now();
    pruneAbsPlaybackSessions(activePlaybackSessions, nowMs);
    activePlaybackSessions.set(sessionId, {
      id: sessionId,
      userId: auth.userId,
      authSessionId: auth.sessionId,
      bookId: book.id,
      startedAtMs: nowMs,
      lastUpdatedAtMs: nowMs,
    });

    return c.json(
      mapAbsPlaybackSession({
        sessionId,
        auth,
        book,
        tracks: rels.tracksByBook.get(book.id) ?? [],
        chapters: rels.chaptersByBook.get(book.id) ?? [],
        authors: rels.authorsByBook.get(book.id) ?? [],
        narrators: rels.narratorsByBook.get(book.id) ?? [],
        series: rels.seriesByBook.get(book.id) ?? [],
        currentTime: prog?.isFinished ? 0 : (prog?.positionSec ?? 0),
        deviceInfo,
      })
    );
  });

  async function handleAbsTrackFile(c: Context<AbsEnv>, download: boolean) {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    const trackId = c.req.param('ino');
    if (!bookId || !trackId) {
      return c.json({ error: 'File not found' }, 404);
    }

    const row = deps.db
      .select({ track: tracks, book: books })
      .from(tracks)
      .innerJoin(books, eq(tracks.bookId, books.id))
      .where(and(eq(tracks.id, trackId), eq(tracks.bookId, bookId), isNull(books.trashedAt)))
      .get();

    if (!row || !canAccessBook(auth, row.book) || row.track.missingAt !== null) {
      return c.json({ error: 'File not found' }, 404);
    }

    if (download && !canUserDownload(auth)) {
      return c.json({ error: 'Download permission required' }, 403);
    }

    const trackRootDir = getTrackRootDir(deps.db, deps.config, row.track);
    const filePath = resolvePathInsideRoot(trackRootDir, row.track.relativePath);
    if (!filePath || !existsSync(filePath)) {
      return c.json({ error: 'Audio file not found on disk' }, 404);
    }

    return serveAudioFile(c, {
      filePath,
      mimeType: row.track.mimeType || 'audio/mpeg',
      etag: `"${row.track.fingerprint}"`,
      lastModifiedMs: row.track.mtimeMs ?? undefined,
      filename: row.track.filename,
      download,
    });
  }

  router.on(['GET', 'HEAD'], '/api/items/:id/file/:ino', (c) => handleAbsTrackFile(c, false));
  router.on(['GET', 'HEAD'], '/api/items/:id/file/:ino/download', (c) =>
    handleAbsTrackFile(c, true)
  );

  // ABS v2.26+ Android/mobile apps stream tracks from /public/session/:sessionId/track/:index
  async function handleAbsSessionTrack(c: Context<AbsEnv>) {
    const sessionId = c.req.param('sessionId');
    const trackIndexParam = Number(c.req.param('index'));
    if (!sessionId || !Number.isInteger(trackIndexParam) || trackIndexParam < 1) {
      return c.json({ error: 'Track not found' }, 404);
    }

    const nowMs = Date.now();
    const active = activePlaybackSessions.get(sessionId);
    const access = active ? resolveActivePlaybackAccess(deps, active, nowMs) : null;
    if (!active || !access) {
      if (active) {
        activePlaybackSessions.delete(sessionId);
      }
      return c.json({ error: 'Playback session not found' }, 404);
    }
    active.lastUpdatedAtMs = nowMs;
    activePlaybackSessions.delete(sessionId);
    activePlaybackSessions.set(sessionId, active);

    const nonPrimaryVersionIds = getNonPrimaryVersionIds(deps.db, active.bookId);
    const bookTracks = deps.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, active.bookId), isNull(tracks.missingAt)))
      .all()
      .filter((t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId))
      .sort((a, b) => a.trackIndex - b.trackIndex);

    const track = bookTracks[trackIndexParam - 1];
    if (!track) {
      return c.json({ error: 'Track not found' }, 404);
    }

    const trackRootDir = getTrackRootDir(deps.db, deps.config, track);
    const filePath = resolvePathInsideRoot(trackRootDir, track.relativePath);
    if (!filePath || !existsSync(filePath)) {
      return c.json({ error: 'Audio file not found on disk' }, 404);
    }

    return serveAudioFile(c, {
      filePath,
      mimeType: track.mimeType || 'audio/mpeg',
      etag: `"${track.fingerprint}"`,
      lastModifiedMs: track.mtimeMs ?? undefined,
      filename: track.filename,
      download: false,
    });
  }

  router.on(['GET', 'HEAD'], '/public/session/:sessionId/track/:index', (c) =>
    handleAbsSessionTrack(c)
  );

  // --- Playback Session Sync (Online & Offline) ---

  async function handleSessionSync(c: Context<AbsEnv>) {
    const auth = c.get('auth');
    const sessionId = c.req.param('id');
    const active = sessionId ? activePlaybackSessions.get(sessionId) : undefined;
    if (!active || active.userId !== auth.userId) {
      return c.json({ error: 'Playback session not found' }, 404);
    }
    const nowMs = Date.now();
    const access = resolveActivePlaybackAccess(deps, active, nowMs);
    if (!access) {
      activePlaybackSessions.delete(active.id);
      return c.json({ error: 'Playback session not found' }, 404);
    }

    let body: { currentTime?: unknown; timeListened?: unknown; duration?: unknown } = {};
    try {
      body = (await c.req.json()) as {
        currentTime?: unknown;
        timeListened?: unknown;
        duration?: unknown;
      };
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    active.lastUpdatedAtMs = nowMs;
    activePlaybackSessions.delete(active.id);
    activePlaybackSessions.set(active.id, active);
    upsertBookProgress(deps, auth.userId, active.bookId, {
      currentTime: typeof body.currentTime === 'number' ? body.currentTime : undefined,
      timeListened: typeof body.timeListened === 'number' ? body.timeListened : undefined,
    });

    return c.json({});
  }

  async function handleSessionClose(c: Context<AbsEnv>) {
    const auth = c.get('auth');
    const sessionId = c.req.param('id');
    const active = sessionId ? activePlaybackSessions.get(sessionId) : undefined;
    if (!active || active.userId !== auth.userId) {
      return c.body(null, 200);
    }

    const access = resolveActivePlaybackAccess(deps, active, Date.now());
    if (access) {
      try {
        const body = (await c.req.json()) as { currentTime?: unknown; timeListened?: unknown };
        upsertBookProgress(deps, auth.userId, active.bookId, {
          currentTime: typeof body.currentTime === 'number' ? body.currentTime : undefined,
          timeListened: typeof body.timeListened === 'number' ? body.timeListened : undefined,
        });
      } catch {
        // body is optional on close
      }
    }

    activePlaybackSessions.delete(active.id);
    return c.json({});
  }

  router.post('/api/session/:id/sync', handleSessionSync);
  router.post('/api/sessions/:id/sync', handleSessionSync);
  router.post('/api/session/:id/close', handleSessionClose);
  router.post('/api/sessions/:id/close', handleSessionClose);

  router.post('/api/session/local', async (c) => {
    const auth = c.get('auth');
    let body: {
      libraryItemId?: unknown;
      currentTime?: unknown;
      timeListening?: unknown;
      duration?: unknown;
    };
    try {
      body = (await c.req.json()) as {
        libraryItemId?: unknown;
        currentTime?: unknown;
        timeListening?: unknown;
        duration?: unknown;
      };
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const bookId = typeof body.libraryItemId === 'string' ? body.libraryItemId : '';
    if (!bookId) return c.json({ error: 'libraryItemId is required' }, 400);

    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt)))
      .get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Item not found' }, 404);
    }

    upsertBookProgress(deps, auth.userId, bookId, {
      currentTime: typeof body.currentTime === 'number' ? body.currentTime : undefined,
      timeListened: typeof body.timeListening === 'number' ? body.timeListening : undefined,
    });

    return c.json({});
  });

  router.post('/api/session/local-all', async (c) => {
    const auth = c.get('auth');
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const body = rawBody as {
      sessions?: unknown;
    };

    if (body.sessions !== undefined && !Array.isArray(body.sessions)) {
      return c.json({ error: 'sessions must be an array' }, 400);
    }
    const list = Array.isArray(body.sessions) ? body.sessions : [];
    if (list.length > MAX_ABS_LOCAL_SESSIONS) {
      return c.json({ error: `Too many sessions in batch (max ${MAX_ABS_LOCAL_SESSIONS})` }, 400);
    }

    const results: Array<{
      id: string;
      success: boolean;
      progressSynced?: boolean;
      error?: string;
    }> = [];
    deps.sqlite.transaction(() => {
      for (const rawItem of list) {
        if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
          results.push({ id: '', success: false, error: 'Invalid session entry' });
          continue;
        }
        const s = rawItem as {
          id?: unknown;
          libraryItemId?: unknown;
          currentTime?: unknown;
          timeListening?: unknown;
        };
        const sessionId = typeof s.id === 'string' ? s.id : '';
        const bookId = typeof s.libraryItemId === 'string' ? s.libraryItemId : '';
        const book = bookId
          ? deps.db
              .select()
              .from(books)
              .where(and(eq(books.id, bookId), isNull(books.trashedAt)))
              .get()
          : null;
        if (!book || !canAccessBook(auth, book)) {
          results.push({ id: sessionId, success: false, error: 'Item not found' });
          continue;
        }
        upsertBookProgress(deps, auth.userId, bookId, {
          currentTime: typeof s.currentTime === 'number' ? s.currentTime : undefined,
          timeListened: typeof s.timeListening === 'number' ? s.timeListening : undefined,
        });
        results.push({ id: sessionId, success: true, progressSynced: true });
      }
    })();

    return c.json({ results });
  });
}
