import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, desc, eq, gt, isNull } from 'drizzle-orm';
import { bookEbooks, books, readingProgress, type ReadingProgressRow } from '../db/schema';
import { canAccessBook, isContentRestricted } from '../lib/permissions';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema, ReadingProgressSchema, type SerializedReadingProgress } from './schemas';

export { ReadingProgressSchema, type SerializedReadingProgress };

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // 5 minutes

export function serializeReadingProgress(row: ReadingProgressRow): SerializedReadingProgress {
  return {
    bookId: row.bookId,
    ebookId: row.ebookId,
    cfi: row.cfi ?? null,
    fraction: Math.max(0, Math.min(1, Number.isFinite(row.fraction) ? row.fraction : 0)),
    chapterIndex: row.chapterIndex ?? null,
    chapterTitle: row.chapterTitle ?? null,
    chapterFraction:
      row.chapterFraction !== null && row.chapterFraction !== undefined
        ? Math.max(0, Math.min(1, row.chapterFraction))
        : null,
    ebookSha256: row.ebookSha256 ?? null,
    clientUpdatedAt: row.clientUpdatedAt,
    serverUpdatedAt: row.serverUpdatedAt,
  };
}

const UpsertReadingProgressBodySchema = z.object({
  cfi: z.string().max(4096).nullable().optional(),
  fraction: z.number().finite().min(0).max(1),
  chapterIndex: z.number().int().min(0).nullable().optional(),
  chapterTitle: z.string().max(512).nullable().optional(),
  chapterFraction: z.number().finite().min(0).max(1).nullable().optional(),
  ebookSha256: z.string().max(128).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }).optional(),
});

const BookIdParamSchema = z.object({ id: z.string().min(1) });
const BookEbookParamSchema = z.object({
  id: z.string().min(1),
  ebookId: z.string().min(1),
});

const listBookReadingProgressRoute = createRoute({
  method: 'get',
  path: '/books/{id}/reading-progress',
  tags: ['Progress'],
  summary: 'List reading progress entries across all ebooks of a book',
  request: { params: BookIdParamSchema },
  responses: {
    200: {
      description: 'Per-ebook reading progress list for the book',
      content: {
        'application/json': {
          schema: z.object({ items: z.array(ReadingProgressSchema) }),
        },
      },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteAllBookReadingProgressRoute = createRoute({
  method: 'delete',
  path: '/books/{id}/reading-progress',
  tags: ['Progress'],
  summary: 'Reset/delete reading progress across all ebooks of a book',
  request: { params: BookIdParamSchema },
  responses: {
    200: {
      description: 'Reading progress cleared',
      content: {
        'application/json': {
          schema: z.object({ deleted: z.boolean(), deletedCount: z.number().int().min(0) }),
        },
      },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getEbookReadingProgressRoute = createRoute({
  method: 'get',
  path: '/books/{id}/ebooks/{ebookId}/reading-progress',
  tags: ['Progress'],
  summary: 'Get reading progress for a specific ebook of a book',
  request: { params: BookEbookParamSchema },
  responses: {
    200: {
      description: 'Reading progress (or null)',
      content: {
        'application/json': {
          schema: z.object({ readingProgress: ReadingProgressSchema.nullable() }),
        },
      },
    },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const putEbookReadingProgressRoute = createRoute({
  method: 'put',
  path: '/books/{id}/ebooks/{ebookId}/reading-progress',
  tags: ['Progress'],
  summary: 'Upsert reading progress for a specific ebook of a book (LWW conflict-safe)',
  request: {
    params: BookEbookParamSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: UpsertReadingProgressBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated reading progress',
      content: {
        'application/json': {
          schema: z.object({
            applied: z.boolean(),
            readingProgress: ReadingProgressSchema,
          }),
        },
      },
    },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteEbookReadingProgressRoute = createRoute({
  method: 'delete',
  path: '/books/{id}/ebooks/{ebookId}/reading-progress',
  tags: ['Progress'],
  summary: 'Reset/delete reading progress for a specific ebook of a book',
  request: { params: BookEbookParamSchema },
  responses: {
    200: {
      description: 'Reading progress cleared',
      content: {
        'application/json': {
          schema: z.object({ deleted: z.boolean() }),
        },
      },
    },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const listReadingProgressRoute = createRoute({
  method: 'get',
  path: '/reading-progress',
  tags: ['Progress'],
  summary: 'List reading progress updates for the authenticated user',
  request: {
    query: z.object({
      since: z.string().datetime({ offset: true }).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(200),
      offset: z.coerce.number().int().min(0).default(0),
    }),
  },
  responses: {
    200: {
      description: 'Delta reading progress list',
      content: {
        'application/json': {
          schema: z.object({
            serverTime: z.string(),
            items: z.array(ReadingProgressSchema),
          }),
        },
      },
    },
  },
});

export function createReadingProgressRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('/books/:id/reading-progress', requireAuth);
  router.use('/books/:id/ebooks/:ebookId/reading-progress', requireAuth);
  router.use('/reading-progress', requireAuth);

  router.openapi(listBookReadingProgressRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const rows = deps.db
      .select()
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.bookId, id)))
      .orderBy(desc(readingProgress.serverUpdatedAt), asc(readingProgress.ebookId))
      .all();
    return c.json({ items: rows.map(serializeReadingProgress) }, 200);
  });

  router.openapi(deleteAllBookReadingProgressRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const existing = deps.db
      .select({ ebookId: readingProgress.ebookId })
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.bookId, id)))
      .all();
    if (existing.length > 0) {
      deps.db
        .delete(readingProgress)
        .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.bookId, id)))
        .run();
    }
    return c.json({ deleted: existing.length > 0, deletedCount: existing.length }, 200);
  });

  router.openapi(getEbookReadingProgressRoute, (c) => {
    const auth = c.get('auth');
    const { id, ebookId } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db
      .select({ id: bookEbooks.id })
      .from(bookEbooks)
      .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, id)))
      .get();
    if (!ebook) {
      return c.json({ error: 'Ebook not found' }, 404);
    }
    const row = deps.db
      .select()
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.ebookId, ebookId)))
      .get();

    return c.json({ readingProgress: row ? serializeReadingProgress(row) : null }, 200);
  });

  router.openapi(putEbookReadingProgressRoute, (c) => {
    const auth = c.get('auth');
    const { id, ebookId } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db
      .select({ id: bookEbooks.id, sha256: bookEbooks.sha256 })
      .from(bookEbooks)
      .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, id)))
      .get();
    if (!ebook) {
      return c.json({ error: 'Ebook not found' }, 404);
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const parsedIncomingMs = body.updatedAt ? Date.parse(body.updatedAt) : nowMs;
    const clampedClientMs =
      Number.isFinite(parsedIncomingMs) && parsedIncomingMs <= nowMs + MAX_FUTURE_SKEW_MS
        ? parsedIncomingMs
        : nowMs;
    const clientUpdatedAt = new Date(clampedClientMs).toISOString();

    const existing = deps.db
      .select()
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.ebookId, ebookId)))
      .get();

    if (existing) {
      const existingMs = Date.parse(existing.clientUpdatedAt);
      if (Number.isFinite(existingMs) && clampedClientMs < existingMs) {
        return c.json(
          {
            applied: false,
            readingProgress: serializeReadingProgress(existing),
          },
          200
        );
      }
    }

    const nextRow: ReadingProgressRow = {
      userId: auth.userId,
      bookId: id,
      ebookId,
      cfi: body.cfi !== undefined ? body.cfi : (existing?.cfi ?? null),
      fraction: body.fraction,
      chapterIndex:
        body.chapterIndex !== undefined ? body.chapterIndex : (existing?.chapterIndex ?? null),
      chapterTitle:
        body.chapterTitle !== undefined ? body.chapterTitle : (existing?.chapterTitle ?? null),
      chapterFraction:
        body.chapterFraction !== undefined
          ? body.chapterFraction
          : (existing?.chapterFraction ?? null),
      ebookSha256:
        body.ebookSha256 !== undefined
          ? (body.ebookSha256 ?? ebook.sha256)
          : (existing?.ebookSha256 ?? ebook.sha256),
      clientUpdatedAt,
      serverUpdatedAt: nowIso,
    };

    if (existing) {
      deps.db
        .update(readingProgress)
        .set({
          bookId: id,
          cfi: nextRow.cfi,
          fraction: nextRow.fraction,
          chapterIndex: nextRow.chapterIndex,
          chapterTitle: nextRow.chapterTitle,
          chapterFraction: nextRow.chapterFraction,
          ebookSha256: nextRow.ebookSha256,
          clientUpdatedAt: nextRow.clientUpdatedAt,
          serverUpdatedAt: nextRow.serverUpdatedAt,
        })
        .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.ebookId, ebookId)))
        .run();
    } else {
      deps.db.insert(readingProgress).values(nextRow).run();
    }

    const serialized = serializeReadingProgress(nextRow);
    deps.events.emitReadingProgress(auth.userId, auth.sessionId, serialized);
    if (book.durationSec <= 0) {
      deps.hardcoverSync?.scheduleProgressSync(auth.userId, id, {
        overallPositionSec: Math.round(nextRow.fraction * 10_000),
        isFinished: nextRow.fraction >= 0.995,
        finishedAt: null,
        wasFinished: false,
        durationSec: book.durationSec,
      });
    }

    return c.json(
      {
        applied: true,
        readingProgress: serialized,
      },
      200
    );
  });

  router.openapi(deleteEbookReadingProgressRoute, (c) => {
    const auth = c.get('auth');
    const { id, ebookId } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db
      .select({ id: bookEbooks.id })
      .from(bookEbooks)
      .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, id)))
      .get();
    if (!ebook) {
      return c.json({ error: 'Ebook not found' }, 404);
    }
    const existing = deps.db
      .select({ ebookId: readingProgress.ebookId })
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.ebookId, ebookId)))
      .get();
    if (existing) {
      deps.db
        .delete(readingProgress)
        .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.ebookId, ebookId)))
        .run();
    }
    return c.json({ deleted: Boolean(existing) }, 200);
  });

  router.openapi(listReadingProgressRoute, (c) => {
    const auth = c.get('auth');
    const { since, limit, offset } = c.req.valid('query');
    const serverTime = new Date().toISOString();

    const conditions = [eq(readingProgress.userId, auth.userId), isNull(books.trashedAt)];
    if (since) {
      conditions.push(gt(readingProgress.serverUpdatedAt, new Date(since).toISOString()));
    }

    const restricted = isContentRestricted(auth);
    const query = deps.db
      .select({
        progress: readingProgress,
        bookLibraryId: books.libraryId,
        bookExplicit: books.explicit,
      })
      .from(readingProgress)
      .innerJoin(books, eq(readingProgress.bookId, books.id))
      .where(and(...conditions))
      .orderBy(desc(readingProgress.serverUpdatedAt), asc(readingProgress.ebookId));

    const items = restricted
      ? query
          .all()
          .filter((row) =>
            canAccessBook(auth, { libraryId: row.bookLibraryId, explicit: row.bookExplicit })
          )
          .slice(offset, offset + limit)
          .map((row) => row.progress)
      : query
          .limit(limit)
          .offset(offset)
          .all()
          .map((row) => row.progress);

    return c.json(
      {
        serverTime,
        items: items.map(serializeReadingProgress),
      },
      200
    );
  });

  return router;
}
