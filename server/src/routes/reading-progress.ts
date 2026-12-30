import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, desc, eq, gt } from 'drizzle-orm';
import { books, readingProgress, type ReadingProgressRow } from '../db/schema';
import { canAccessBook } from '../lib/permissions';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // 5 minutes

export const ReadingProgressSchema = z.object({
  bookId: z.string(),
  cfi: z.string().nullable(),
  fraction: z.number().min(0).max(1),
  chapterIndex: z.number().int().min(0).nullable(),
  chapterTitle: z.string().nullable(),
  chapterFraction: z.number().min(0).max(1).nullable(),
  ebookSha256: z.string().nullable(),
  clientUpdatedAt: z.string(),
  serverUpdatedAt: z.string(),
});

export type SerializedReadingProgress = z.infer<typeof ReadingProgressSchema>;

export function serializeReadingProgress(row: ReadingProgressRow): SerializedReadingProgress {
  return {
    bookId: row.bookId,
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
  updatedAt: z.string().datetime().optional(),
});

const getBookReadingProgressRoute = createRoute({
  method: 'get',
  path: '/books/{id}/reading-progress',
  tags: ['Progress'],
  summary: 'Get reading progress for a book',
  request: { params: z.object({ id: z.string().min(1) }) },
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const putBookReadingProgressRoute = createRoute({
  method: 'put',
  path: '/books/{id}/reading-progress',
  tags: ['Progress'],
  summary: 'Upsert reading progress for a book (LWW conflict-safe)',
  request: {
    params: z.object({ id: z.string().min(1) }),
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteBookReadingProgressRoute = createRoute({
  method: 'delete',
  path: '/books/{id}/reading-progress',
  tags: ['Progress'],
  summary: 'Reset/delete reading progress for a book',
  request: { params: z.object({ id: z.string().min(1) }) },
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
      description: 'Book not found',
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
      since: z.string().optional(),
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
  router.use('/reading-progress', requireAuth);

  router.openapi(getBookReadingProgressRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const row = deps.db
      .select()
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.bookId, id)))
      .get();

    return c.json({ readingProgress: row ? serializeReadingProgress(row) : null }, 200);
  });

  router.openapi(putBookReadingProgressRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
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
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.bookId, id)))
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
        body.ebookSha256 !== undefined ? body.ebookSha256 : (existing?.ebookSha256 ?? null),
      clientUpdatedAt,
      serverUpdatedAt: nowIso,
    };

    if (existing) {
      deps.db
        .update(readingProgress)
        .set({
          cfi: nextRow.cfi,
          fraction: nextRow.fraction,
          chapterIndex: nextRow.chapterIndex,
          chapterTitle: nextRow.chapterTitle,
          chapterFraction: nextRow.chapterFraction,
          ebookSha256: nextRow.ebookSha256,
          clientUpdatedAt: nextRow.clientUpdatedAt,
          serverUpdatedAt: nextRow.serverUpdatedAt,
        })
        .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.bookId, id)))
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

  router.openapi(deleteBookReadingProgressRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const existing = deps.db
      .select({ bookId: readingProgress.bookId })
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.bookId, id)))
      .get();
    if (existing) {
      deps.db
        .delete(readingProgress)
        .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.bookId, id)))
        .run();
    }
    return c.json({ deleted: Boolean(existing) }, 200);
  });

  router.openapi(listReadingProgressRoute, (c) => {
    const auth = c.get('auth');
    const { since, limit, offset } = c.req.valid('query');
    const serverTime = new Date().toISOString();

    const conditions = [eq(readingProgress.userId, auth.userId)];
    if (since) {
      conditions.push(gt(readingProgress.serverUpdatedAt, since));
    }

    const rows = deps.db
      .select()
      .from(readingProgress)
      .where(and(...conditions))
      .orderBy(desc(readingProgress.serverUpdatedAt))
      .limit(limit)
      .offset(offset)
      .all();

    return c.json(
      {
        serverTime,
        items: rows.map(serializeReadingProgress),
      },
      200
    );
  });

  return router;
}
