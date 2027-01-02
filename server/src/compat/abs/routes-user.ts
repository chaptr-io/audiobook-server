import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, like, sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import { bookmarks, books, listeningSessions, progress } from '../../db/schema';
import { canAccessBook, isContentRestricted } from '../../lib/permissions';
import { queryInChunks } from '../../lib/sql-chunks';
import type { AppDependencies, AuthContext } from '../../types';
import { type AbsEnv, buildAbsLoginResponse } from './auth';
import {
  mapAbsBookmark,
  mapAbsLibraryItem,
  mapAbsMediaProgress,
  parseJsonStringArray,
  toUnixMs,
} from './mappers';
import {
  computeAbsOverallPositionsByBook,
  computeAbsSingleOverallPositionSec,
  loadBookRelations,
  parseAbsJsonBody,
  upsertBookProgress,
} from './routes-shared';

export function registerAbsUserRoutes(router: Hono<AbsEnv>, deps: AppDependencies) {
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
      .filter((r) => canAccessBook(auth, r.book));

    const bookIds = progRows.map((r) => r.book.id);
    const rels = loadBookRelations(deps, bookIds);
    const overallPosByBook = computeAbsOverallPositionsByBook(
      deps,
      progRows.map((r) => r.prog)
    );

    const activeProgRows = progRows.filter((r) => (overallPosByBook.get(r.book.id) ?? 0) > 0);

    const libraryItems = activeProgRows.map((r) =>
      mapAbsLibraryItem({
        book: r.book,
        tracks: rels.tracksByBook.get(r.book.id) ?? [],
        chapters: rels.chaptersByBook.get(r.book.id) ?? [],
        authors: rels.authorsByBook.get(r.book.id),
        narrators: rels.narratorsByBook.get(r.book.id),
        series: rels.seriesByBook.get(r.book.id),
        progress: r.prog,
        overallPositionSec: overallPosByBook.get(r.book.id),
        ebook: rels.ebookByBook.get(r.book.id) ?? null,
      })
    );

    return c.json({ libraryItems });
  });

  function accessibleBookConditions(auth: AuthContext) {
    const conds = [isNull(books.trashedAt)];
    if (isContentRestricted(auth)) {
      if (!auth.permissions.canAccessAllLibraries) {
        const allowedIds = auth.permissions.allowedLibraryIds ?? [];
        if (allowedIds.length > 0) {
          conds.push(inArray(books.libraryId, allowedIds));
        } else {
          conds.push(sql`0 = 1`);
        }
      }
      if (!auth.permissions.canAccessExplicit) {
        conds.push(eq(books.explicit, false));
      }
    }
    return conds;
  }

  router.get('/api/me/listening-stats', (c) => {
    const auth = c.get('auth');
    const historyRows = deps.db
      .select({ session: listeningSessions })
      .from(listeningSessions)
      .innerJoin(books, eq(listeningSessions.bookId, books.id))
      .where(and(eq(listeningSessions.userId, auth.userId), ...accessibleBookConditions(auth)))
      .orderBy(desc(listeningSessions.startedAt))
      .all()
      .map((r) => r.session);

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
    const rawItemsPerPage = Number(c.req.query('itemsPerPage') ?? 10);
    const itemsPerPage = Number.isFinite(rawItemsPerPage)
      ? Math.min(100, Math.max(1, Math.floor(rawItemsPerPage)))
      : 10;
    const rawPage = Number(c.req.query('page') ?? 0);
    const page = Number.isFinite(rawPage) ? Math.max(0, Math.floor(rawPage)) : 0;
    const whereClause = and(
      eq(listeningSessions.userId, auth.userId),
      ...accessibleBookConditions(auth)
    );

    const total =
      deps.db
        .select({ count: sql<number>`count(*)` })
        .from(listeningSessions)
        .innerJoin(books, eq(listeningSessions.bookId, books.id))
        .where(whereClause)
        .get()?.count ?? 0;

    const slice = deps.db
      .select({ session: listeningSessions })
      .from(listeningSessions)
      .innerJoin(books, eq(listeningSessions.bookId, books.id))
      .where(whereClause)
      .orderBy(desc(listeningSessions.startedAt))
      .limit(itemsPerPage)
      .offset(page * itemsPerPage)
      .all()
      .map((r) => r.session);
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
      total,
      numPages: Math.ceil(total / itemsPerPage),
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
    return c.json(mapAbsMediaProgress(prog, book, computeAbsSingleOverallPositionSec(deps, prog)));
  });

  function buildAbsYearStats(auth: AuthContext, userId: string | null, yearNum: number) {
    const yearLike = `${yearNum}-%`;
    const yearSessions = userId
      ? deps.db
          .select()
          .from(listeningSessions)
          .where(
            and(eq(listeningSessions.userId, userId), like(listeningSessions.startedAt, yearLike))
          )
          .all()
      : deps.db
          .select()
          .from(listeningSessions)
          .where(like(listeningSessions.startedAt, yearLike))
          .all();

    const bookIds = Array.from(
      new Set(yearSessions.map((s) => s.bookId).filter((id): id is string => Boolean(id)))
    );
    const yearBooks = queryInChunks(bookIds, (chunk) =>
      deps.db
        .select()
        .from(books)
        .where(and(inArray(books.id, chunk), isNull(books.trashedAt)))
        .all()
    ).filter((b) => canAccessBook(auth, b));
    const bookMap = new Map(yearBooks.map((b) => [b.id, b]));

    const finishedThisYear = userId
      ? deps.db
          .select()
          .from(progress)
          .where(
            and(
              eq(progress.userId, userId),
              eq(progress.isFinished, true),
              like(progress.finishedAt, yearLike)
            )
          )
          .all()
      : deps.db
          .select()
          .from(progress)
          .where(and(eq(progress.isFinished, true), like(progress.finishedAt, yearLike)))
          .all();
    const finishedBookIds = Array.from(new Set(finishedThisYear.map((p) => p.bookId)));
    const finishedBooks = queryInChunks(finishedBookIds, (chunk) =>
      deps.db
        .select()
        .from(books)
        .where(and(inArray(books.id, chunk), isNull(books.trashedAt)))
        .all()
    ).filter((b) => canAccessBook(auth, b));

    let totalListeningTime = 0;
    const authorTime = new Map<string, number>();
    const genreTime = new Map<string, number>();
    const narratorTime = new Map<string, number>();
    const monthTime = new Map<number, number>();
    const dayTime = new Map<string, number>();

    for (const s of yearSessions) {
      const b = s.bookId ? bookMap.get(s.bookId) : undefined;
      if (!b) continue;
      const dur = Math.max(0, s.timeListeningSec ?? 0);
      totalListeningTime += dur;
      const d = new Date(s.startedAt);
      if (!Number.isNaN(d.getTime())) {
        monthTime.set(d.getUTCMonth(), (monthTime.get(d.getUTCMonth()) ?? 0) + dur);
        const dayKey = s.startedAt.slice(0, 10);
        dayTime.set(dayKey, (dayTime.get(dayKey) ?? 0) + dur);
      }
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
    return c.json(buildAbsYearStats(auth, auth.userId, yearNum));
  });

  router.get('/api/stats/year/:year', (c) => {
    const auth = c.get('auth');
    const yearNum = Number(c.req.param('year'));
    if (!Number.isInteger(yearNum) || yearNum < 1970 || yearNum > 2100) {
      return c.json({ error: 'Invalid year' }, 400);
    }
    return c.json(buildAbsYearStats(auth, auth.role === 'admin' ? null : auth.userId, yearNum));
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
    const parsed = await parseAbsJsonBody(
      c,
      z.object({
        currentTime: z.number().optional().catch(undefined),
        isFinished: z.boolean().optional().catch(undefined),
      })
    );
    if (!parsed.ok) {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const updated = upsertBookProgress(deps, auth.userId, bookId, {
      currentTime: parsed.data.currentTime,
      isFinished: parsed.data.isFinished,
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
    const parsed = await parseAbsJsonBody(
      c,
      z.object({
        time: z.number().finite().optional().catch(undefined),
        title: z.string().max(500).optional(),
      })
    );
    if (!parsed.ok) {
      return c.json({ error: 'Invalid bookmark payload' }, 400);
    }
    const time = parsed.data.time !== undefined ? Math.max(0, parsed.data.time) : 0;
    const title = parsed.data.title?.trim() || 'Bookmark';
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
    deps.events.emitBookmarksUpdated(auth.userId, auth.sessionId, bookId);
    return c.json(
      created
        ? mapAbsBookmark(created)
        : { libraryItemId: bookId, time, title, createdAt: Date.now() }
    );
  });

  router.patch('/api/me/item/:id/bookmark', async (c) => {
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
    const parsed = await parseAbsJsonBody(
      c,
      z.object({
        time: z.number().finite().optional().catch(undefined),
        title: z.string().max(500).optional(),
      })
    );
    if (!parsed.ok) {
      return c.json({ error: 'Invalid bookmark payload' }, 400);
    }
    const time = parsed.data.time ?? -1;
    const title = parsed.data.title?.trim() ?? '';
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
    deps.events.emitBookmarksUpdated(auth.userId, auth.sessionId, bookId);
    return c.json(updated ? mapAbsBookmark(updated) : mapAbsBookmark(existing));
  });

  router.delete('/api/me/item/:id/bookmark/:time', (c) => {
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
    const time = Number(c.req.param('time'));
    const existing = deps.db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, auth.userId), eq(bookmarks.bookId, bookId)))
      .all()
      .find((b) => Math.abs((b.timeSec ?? b.positionSec) - time) < 0.5);

    if (existing) {
      deps.db.delete(bookmarks).where(eq(bookmarks.id, existing.id)).run();
      deps.events.emitBookmarksUpdated(auth.userId, auth.sessionId, bookId);
    }
    return c.json({});
  });
}
