import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { books } from '../db/schema';
import { HardcoverApiError } from '../lib/hardcover';
import { canAccessBook } from '../lib/permissions';
import { createAuthMiddleware } from '../middleware/auth';
import { tolerateOptionalJsonBody } from '../middleware/optional-json-body';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema, nullableRef } from './schemas';

const HardcoverSettingsSchema = z
  .object({
    hasToken: z.boolean(),
    hardcoverUserId: z.number().int().nullable(),
    hardcoverUsername: z.string().nullable(),
    enabled: z.boolean(),
    autoSync: z.boolean(),
    syncReviews: z.boolean(),
    minProgressPercent: z.number(),
    minMatchConfidence: z.number(),
    lastSyncedAt: z.string().nullable(),
    lastError: z.string().nullable(),
    matchedBooksCount: z.number().int(),
    syncedBooksCount: z.number().int(),
  })
  .openapi('HardcoverSettings');

const UpdateHardcoverSettingsBodySchema = z
  .object({
    token: z.string().max(2048).nullable().optional(),
    clearToken: z.boolean().optional(),
    enabled: z.boolean().optional(),
    autoSync: z.boolean().optional(),
    syncReviews: z.boolean().optional(),
    minProgressPercent: z.number().min(0).max(100).optional(),
    minMatchConfidence: z.number().min(0).max(1).optional(),
  })
  .openapi('UpdateHardcoverSettingsRequest');

const HardcoverEditionSchema = z.object({
  id: z.number().int(),
  bookId: z.number().int(),
  title: z.string().nullable(),
  editionFormat: z.string().nullable(),
  isbn10: z.string().nullable(),
  isbn13: z.string().nullable(),
  asin: z.string().nullable(),
  audioSeconds: z.number().int().nullable(),
  pages: z.number().int().nullable(),
});

const HardcoverSearchCandidateSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  slug: z.string().nullable(),
  authors: z.array(z.string()),
  releaseYear: z.number().int().nullable(),
  coverUrl: z.string().nullable(),
  editions: z.array(HardcoverEditionSchema),
});

const HardcoverBookMappingSchema = z
  .object({
    bookId: z.string().uuid(),
    hardcoverBookId: z.number().int(),
    hardcoverEditionId: z.number().int().nullable(),
    hardcoverSlug: z.string().nullable(),
    hardcoverTitle: z.string().nullable(),
    hardcoverUrl: z.string(),
    matchMethod: z.string(),
    editionAudioSeconds: z.number().int().nullable(),
    editionPages: z.number().int().nullable(),
    lastSyncedPositionSec: z.number().nullable(),
    lastSyncedFinished: z.boolean(),
    lastSyncedAt: z.string().nullable(),
    lastError: z.string().nullable(),
  })
  .openapi('HardcoverBookMapping');

const getSettingsRoute = createRoute({
  method: 'get',
  path: '/settings',
  tags: ['Hardcover'],
  summary: 'Get current user Hardcover sync settings',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Hardcover settings',
      content: { 'application/json': { schema: HardcoverSettingsSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    503: {
      description: 'Hardcover sync service unavailable',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const putSettingsRoute = createRoute({
  method: 'put',
  path: '/settings',
  tags: ['Hardcover'],
  summary: 'Update current user Hardcover sync settings and token',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: UpdateHardcoverSettingsBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated Hardcover settings',
      content: { 'application/json': { schema: HardcoverSettingsSchema } },
    },
    400: {
      description: 'Invalid token or request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    503: {
      description: 'Hardcover sync service unavailable',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const TestConnectionBodySchema = z.object({
  token: z.string().max(2048).nullable().optional(),
});

const SyncAllBodySchema = z.object({
  force: z.boolean().optional(),
});

const testConnectionRoute = createRoute({
  method: 'post',
  path: '/test',
  tags: ['Hardcover'],
  summary: 'Test Hardcover API token',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: TestConnectionBodySchema,
        },
      },
      required: false,
    },
  },
  responses: {
    200: {
      description: 'Connection test result',
      content: {
        'application/json': {
          schema: z.object({
            ok: z.boolean(),
            user: z.object({ id: z.number().int(), username: z.string() }).optional(),
            error: z.string().optional(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid request body',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const syncAllRoute = createRoute({
  method: 'post',
  path: '/sync-all',
  tags: ['Hardcover'],
  summary:
    'Start async bulk Hardcover sync for current user (optional JSON body { force?: boolean })',
  security: [{ BearerAuth: [] }],
  responses: {
    202: {
      description: 'Bulk sync job started',
      content: {
        'application/json': {
          schema: z.object({ jobId: z.string() }),
        },
      },
    },
    400: {
      description: 'Hardcover not configured or invalid request body',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    503: {
      description: 'Hardcover sync service unavailable',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const searchRoute = createRoute({
  method: 'get',
  path: '/search',
  tags: ['Hardcover'],
  summary: 'Search Hardcover books and editions for manual matching',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      q: z.string().min(1).max(300),
      limit: z.coerce.number().int().min(1).max(20).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Matching Hardcover books',
      content: {
        'application/json': {
          schema: z.object({ items: z.array(HardcoverSearchCandidateSchema) }),
        },
      },
    },
    400: {
      description: 'Hardcover not connected or search failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    503: {
      description: 'Hardcover sync service unavailable',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookStatusRoute = createRoute({
  method: 'get',
  path: '/books/{bookId}',
  tags: ['Hardcover'],
  summary: 'Get Hardcover mapping and sync status for a book',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ bookId: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Book Hardcover status',
      content: {
        'application/json': {
          schema: z.object({
            enabled: z.boolean(),
            minProgressPercent: z.number().optional(),
            mapping: nullableRef(HardcoverBookMappingSchema),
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

const putBookMatchRoute = createRoute({
  method: 'put',
  path: '/books/{bookId}/match',
  tags: ['Hardcover'],
  summary: 'Manually link a book to a Hardcover book/edition',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ bookId: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: z.object({
            hardcoverBookId: z.number().int().positive(),
            hardcoverEditionId: z.number().int().positive().nullable().optional(),
            hardcoverSlug: z.string().max(300).nullable().optional(),
            hardcoverTitle: z.string().max(500).nullable().optional(),
            editionAudioSeconds: z.number().int().min(0).nullable().optional(),
            editionPages: z.number().int().min(0).nullable().optional(),
            syncNow: z.boolean().optional(),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated Hardcover mapping',
      content: {
        'application/json': {
          schema: z.object({
            mapping: HardcoverBookMappingSchema,
            syncStatus: z.enum(['succeeded', 'skipped', 'failed']).optional(),
            syncMessage: z.string().optional(),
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

const deleteBookMatchRoute = createRoute({
  method: 'delete',
  path: '/books/{bookId}/match',
  tags: ['Hardcover'],
  summary: 'Unlink a book from Hardcover',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ bookId: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Unlinked',
      content: { 'application/json': { schema: z.object({ removed: z.boolean() }) } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const syncBookRoute = createRoute({
  method: 'post',
  path: '/books/{bookId}/sync',
  tags: ['Hardcover'],
  summary: 'Sync a single book to Hardcover immediately',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ bookId: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Sync result',
      content: {
        'application/json': {
          schema: z.object({
            status: z.enum(['succeeded', 'skipped', 'failed']),
            message: z.string(),
            mapping: nullableRef(HardcoverBookMappingSchema),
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

export function createHardcoverRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  const ensureBookAccessible = (auth: HonoEnv['Variables']['auth'], bookId: string): boolean => {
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
    if (!book || !canAccessBook(auth, book) || (book.trashedAt !== null && auth.role !== 'admin')) {
      return false;
    }
    return true;
  };

  router.openapi(getSettingsRoute, (c) => {
    const auth = c.get('auth');
    if (!deps.hardcoverSync) {
      return c.json({ error: 'Hardcover sync service unavailable' }, 503);
    }
    return c.json(deps.hardcoverSync.getSettings(auth.userId), 200);
  });

  router.openapi(putSettingsRoute, async (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    if (!deps.hardcoverSync) {
      return c.json({ error: 'Hardcover sync service unavailable' }, 503);
    }
    try {
      const updated = await deps.hardcoverSync.updateSettings(auth.userId, body);
      return c.json(updated, 200);
    } catch (err) {
      const msg =
        err instanceof HardcoverApiError ? err.message : 'Failed to update Hardcover settings';
      return c.json({ error: msg }, 400);
    }
  });

  router.openapi(testConnectionRoute, async (c) => {
    const auth = c.get('auth');
    let token: string | null | undefined;
    const rawBody = await c.req.text();
    if (rawBody.trim().length > 0) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
      const parsed = TestConnectionBodySchema.safeParse(parsedJson);
      if (!parsed.success) {
        return c.json({ error: 'Invalid token field; expected a string or null' }, 400);
      }
      token = parsed.data.token;
    }
    if (!deps.hardcoverSync) {
      return c.json({ ok: false, error: 'Hardcover sync service unavailable' }, 200);
    }
    try {
      const result = await deps.hardcoverSync.testConnection(auth.userId, token);
      return c.json(result, 200);
    } catch (err) {
      const msg =
        err instanceof HardcoverApiError ? err.message : 'Failed to test Hardcover connection';
      return c.json({ ok: false, error: msg }, 200);
    }
  });

  router.openapi(syncAllRoute, async (c) => {
    const auth = c.get('auth');
    if (!deps.hardcoverSync) {
      return c.json({ error: 'Hardcover sync service unavailable' }, 503);
    }
    const settings = deps.hardcoverSync.getSettings(auth.userId);
    if (!settings.hasToken) {
      return c.json({ error: 'Connect a Hardcover API token before syncing' }, 400);
    }
    let force = false;
    const rawBody = await c.req.text();
    if (rawBody.trim().length > 0) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
      const parsed = SyncAllBodySchema.safeParse(parsedJson);
      if (!parsed.success) {
        return c.json({ error: 'Invalid force field; expected a boolean' }, 400);
      }
      force = parsed.data.force ?? false;
    }
    const job = deps.batchJobs.startHardcoverSync(auth.userId, deps.hardcoverSync, { force });
    return c.json({ jobId: job.jobId }, 202);
  });

  router.openapi(searchRoute, async (c) => {
    const auth = c.get('auth');
    const { q, limit } = c.req.valid('query');
    if (!deps.hardcoverSync) {
      return c.json({ error: 'Hardcover sync service unavailable' }, 503);
    }
    try {
      const items = await deps.hardcoverSync.searchBooksForUser(auth.userId, q, limit ?? 8);
      return c.json({ items }, 200);
    } catch (err) {
      const msg = err instanceof HardcoverApiError ? err.message : 'Hardcover search failed';
      return c.json({ error: msg }, 400);
    }
  });

  router.openapi(getBookStatusRoute, (c) => {
    const auth = c.get('auth');
    const { bookId } = c.req.valid('param');
    if (!ensureBookAccessible(auth, bookId)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const settings = deps.hardcoverSync?.getSettings(auth.userId);
    const mapping = deps.hardcoverSync?.getBookMapping(auth.userId, bookId) ?? null;
    return c.json(
      {
        enabled: Boolean(settings?.enabled && settings?.hasToken),
        minProgressPercent: settings?.minProgressPercent ?? 5,
        mapping,
      },
      200
    );
  });

  router.openapi(putBookMatchRoute, async (c) => {
    const auth = c.get('auth');
    const { bookId } = c.req.valid('param');
    const body = c.req.valid('json');
    if (!ensureBookAccessible(auth, bookId) || !deps.hardcoverSync) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const result = await deps.hardcoverSync.setManualMatch(auth.userId, bookId, body);
    if (!result.mapping) {
      return c.json({ error: 'Book not found' }, 404);
    }
    return c.json(
      {
        mapping: result.mapping,
        syncStatus: result.syncResult?.status,
        syncMessage: result.syncResult?.message,
      },
      200
    );
  });

  router.openapi(deleteBookMatchRoute, (c) => {
    const auth = c.get('auth');
    const { bookId } = c.req.valid('param');
    if (!ensureBookAccessible(auth, bookId) || !deps.hardcoverSync) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const removed = deps.hardcoverSync.unlinkBook(auth.userId, bookId);
    return c.json({ removed }, 200);
  });

  router.openapi(syncBookRoute, async (c) => {
    const auth = c.get('auth');
    const { bookId } = c.req.valid('param');
    if (!ensureBookAccessible(auth, bookId) || !deps.hardcoverSync) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const result = await deps.hardcoverSync.syncBook(auth.userId, bookId, { force: true });
    return c.json(result, 200);
  });

  return router;
}
