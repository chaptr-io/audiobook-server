import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { type Bookmark, bookmarks, books, progress, tracks } from '../db/schema';
import { generateId } from '../lib/crypto';
import { canAccessBook } from '../lib/permissions';
import { createAuthMiddleware } from '../middleware/auth';
import { resolveBookVersion } from '../services/book-versions';
import type { AppDependencies, HonoEnv } from '../types';
import { BookmarkSchema, ErrorSchema } from './schemas';

export function serializeBookmark(b: Bookmark) {
  return {
    id: b.id,
    bookId: b.bookId,
    trackId: b.trackId,
    positionSec: b.positionSec,
    timeSec: b.timeSec,
    title: b.title,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatClockLabel(seconds: number): string {
  const rounded = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

const CreateBookmarkBodySchema = z
  .object({
    trackId: z.string().uuid().nullable().optional(),
    positionSec: z.number().min(0).nullable().optional(),
    timeSec: z.number().min(0).nullable().optional(),
    title: z.string().trim().max(250).nullable().optional(),
  })
  .openapi('CreateBookmarkRequest');

const UpdateBookmarkBodySchema = z
  .object({
    title: z.string().trim().min(1, 'Bookmark title is required').max(250),
  })
  .openapi('UpdateBookmarkRequest');

const listBookmarksRoute = createRoute({
  method: 'get',
  path: '/books/{id}/bookmarks',
  tags: ['Bookmarks'],
  summary: 'List per-user bookmarks for an audiobook',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      limit: z.coerce.number().int().min(1).max(500).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Bookmarks sorted chronologically by book timestamp',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(BookmarkSchema),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const createBookmarkRoute = createRoute({
  method: 'post',
  path: '/books/{id}/bookmarks',
  tags: ['Bookmarks'],
  summary: 'Create a bookmark for the authenticated user on an audiobook',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: CreateBookmarkBodySchema } },
      required: true,
    },
  },
  responses: {
    201: {
      description: 'Bookmark created',
      content: {
        'application/json': {
          schema: z.object({
            bookmark: BookmarkSchema,
          }),
        },
      },
    },
    400: {
      description: 'Invalid position or trackId',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateBookmarkRoute = createRoute({
  method: 'patch',
  path: '/books/{id}/bookmarks/{bookmarkId}',
  tags: ['Bookmarks'],
  summary: 'Update a bookmark title/note',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
      bookmarkId: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: UpdateBookmarkBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Bookmark updated',
      content: {
        'application/json': {
          schema: z.object({
            bookmark: BookmarkSchema,
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Bookmark not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteBookmarkRoute = createRoute({
  method: 'delete',
  path: '/books/{id}/bookmarks/{bookmarkId}',
  tags: ['Bookmarks'],
  summary: 'Delete a bookmark',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
      bookmarkId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Bookmark deleted',
      content: {
        'application/json': {
          schema: z.object({
            deleted: z.boolean(),
            id: z.string().uuid(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Bookmark not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createBookmarkRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('/books/:id/bookmarks', requireAuth);
  router.use('/books/:id/bookmarks/:bookmarkId', requireAuth);

  router.openapi(listBookmarksRoute, (c) => {
    const auth = c.get('auth');
    const { id: bookId } = c.req.valid('param');
    const { limit, offset } = c.req.valid('query');

    const book = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
      })
      .from(books)
      .where(eq(books.id, bookId))
      .get();

    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const allRows = deps.db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, auth.userId), eq(bookmarks.bookId, bookId)))
      .orderBy(asc(bookmarks.timeSec), asc(bookmarks.createdAt))
      .all();

    const start = offset ?? 0;
    const rows = limit !== undefined ? allRows.slice(start, start + limit) : allRows.slice(start);

    return c.json({ items: rows.map(serializeBookmark) }, 200);
  });

  router.openapi(createBookmarkRoute, (c) => {
    const auth = c.get('auth');
    const { id: bookId } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        explicit: books.explicit,
        durationSec: books.durationSec,
        trashedAt: books.trashedAt,
        missingAt: books.missingAt,
      })
      .from(books)
      .where(eq(books.id, bookId))
      .get();

    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const allBookTracks = deps.db
      .select({
        id: tracks.id,
        versionId: tracks.versionId,
        trackIndex: tracks.trackIndex,
        durationSec: tracks.durationSec,
      })
      .from(tracks)
      .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();

    let resolvedTrackId: string | null = null;
    let resolvedPositionSec = 0;
    let resolvedTimeSec = 0;

    const matchedTrack = body.trackId
      ? (allBookTracks.find((t) => t.id === body.trackId) ?? null)
      : null;

    if (body.trackId && !matchedTrack && (body.timeSec === undefined || body.timeSec === null)) {
      return c.json({ error: 'trackId does not belong to this book' }, 400);
    }

    if (matchedTrack) {
      // Scope duration accumulation strictly to sibling tracks of the same version
      const versionTracks = allBookTracks.filter((t) => t.versionId === matchedTrack.versionId);
      const trackIdx = versionTracks.findIndex((t) => t.id === matchedTrack.id);
      const rawPos = Math.max(0, body.positionSec ?? 0);
      resolvedPositionSec = round2(
        matchedTrack.durationSec > 0 ? Math.min(rawPos, matchedTrack.durationSec) : rawPos
      );
      let priorDuration = 0;
      for (let i = 0; i < trackIdx; i++) {
        priorDuration += Math.max(0, versionTracks[i]!.durationSec);
      }
      resolvedTrackId = matchedTrack.id;
      resolvedTimeSec = round2(priorDuration + resolvedPositionSec);
    } else if (body.timeSec !== undefined && body.timeSec !== null) {
      const userProgress = deps.db
        .select({ preferredVersionId: progress.preferredVersionId })
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, bookId)))
        .get();
      const activeVersion = resolveBookVersion(deps.db, bookId, {
        userPreferredVersionId: userProgress?.preferredVersionId ?? null,
      });
      const bookTracks = activeVersion
        ? deps.db
            .select({
              id: tracks.id,
              versionId: tracks.versionId,
              trackIndex: tracks.trackIndex,
              durationSec: tracks.durationSec,
            })
            .from(tracks)
            .where(
              and(
                eq(tracks.bookId, bookId),
                eq(tracks.versionId, activeVersion.id),
                isNull(tracks.missingAt)
              )
            )
            .orderBy(asc(tracks.trackIndex))
            .all()
        : allBookTracks;
      const tracksTotal = bookTracks.reduce((sum, t) => sum + Math.max(0, t.durationSec), 0);
      const maxBookDuration = tracksTotal > 0 ? tracksTotal : book.durationSec;
      const clampedOverall = round2(
        maxBookDuration > 0
          ? Math.min(Math.max(0, body.timeSec), maxBookDuration)
          : Math.max(0, body.timeSec)
      );
      resolvedTimeSec = clampedOverall;

      if (bookTracks.length === 0) {
        resolvedTrackId = null;
        resolvedPositionSec = clampedOverall;
      } else {
        let elapsed = 0;
        let matched = false;
        for (let i = 0; i < bookTracks.length; i++) {
          const t = bookTracks[i]!;
          const dur = Math.max(0, t.durationSec);
          const isLast = i === bookTracks.length - 1;
          if (clampedOverall < elapsed + dur || isLast) {
            resolvedTrackId = t.id;
            const localPos = Math.max(0, clampedOverall - elapsed);
            resolvedPositionSec = round2(dur > 0 ? Math.min(localPos, dur) : localPos);
            matched = true;
            break;
          }
          elapsed += dur;
        }
        if (!matched) {
          const last = bookTracks[bookTracks.length - 1]!;
          resolvedTrackId = last.id;
          resolvedPositionSec = round2(Math.max(0, last.durationSec));
        }
      }
    } else {
      return c.json({ error: 'Provide either trackId or timeSec when creating a bookmark' }, 400);
    }

    const nowIso = new Date().toISOString();
    const title =
      body.title && body.title.length > 0
        ? body.title
        : `Bookmark at ${formatClockLabel(resolvedTimeSec)}`;

    const row: Bookmark = {
      id: generateId(),
      userId: auth.userId,
      bookId,
      trackId: resolvedTrackId,
      positionSec: resolvedPositionSec,
      timeSec: resolvedTimeSec,
      title,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    deps.db.insert(bookmarks).values(row).run();
    deps.events.emitBookmarksUpdated(auth.userId, auth.sessionId, bookId);

    c.header('Location', `/api/books/${bookId}/bookmarks/${row.id}`);
    return c.json({ bookmark: serializeBookmark(row) }, 201);
  });

  router.openapi(updateBookmarkRoute, (c) => {
    const auth = c.get('auth');
    const { id: bookId, bookmarkId } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
      })
      .from(books)
      .where(eq(books.id, bookId))
      .get();

    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Bookmark not found' }, 404);
    }

    const existing = deps.db
      .select()
      .from(bookmarks)
      .where(
        and(
          eq(bookmarks.id, bookmarkId),
          eq(bookmarks.bookId, bookId),
          eq(bookmarks.userId, auth.userId)
        )
      )
      .get();

    if (!existing) {
      return c.json({ error: 'Bookmark not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    deps.db
      .update(bookmarks)
      .set({
        title: body.title,
        updatedAt: nowIso,
      })
      .where(eq(bookmarks.id, existing.id))
      .run();

    const updated: Bookmark = {
      ...existing,
      title: body.title,
      updatedAt: nowIso,
    };

    deps.events.emitBookmarksUpdated(auth.userId, auth.sessionId, bookId);
    return c.json({ bookmark: serializeBookmark(updated) }, 200);
  });

  router.openapi(deleteBookmarkRoute, (c) => {
    const auth = c.get('auth');
    const { id: bookId, bookmarkId } = c.req.valid('param');

    const book = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
      })
      .from(books)
      .where(eq(books.id, bookId))
      .get();

    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Bookmark not found' }, 404);
    }

    const existing = deps.db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .where(
        and(
          eq(bookmarks.id, bookmarkId),
          eq(bookmarks.bookId, bookId),
          eq(bookmarks.userId, auth.userId)
        )
      )
      .get();

    if (!existing) {
      return c.json({ error: 'Bookmark not found' }, 404);
    }

    deps.db.delete(bookmarks).where(eq(bookmarks.id, existing.id)).run();
    deps.events.emitBookmarksUpdated(auth.userId, auth.sessionId, bookId);

    return c.json({ deleted: true, id: bookmarkId }, 200);
  });

  return router;
}
