import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { books } from '../db/schema';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import { recordBookDiff } from '../services/book-history';
import { OrganizeValidationError, planOrganization } from '../services/organizer';
import type { AppDependencies, HonoEnv } from '../types';
import {
  BatchJobSchema,
  ErrorSchema,
  LibraryOrganizationConfigPatchSchema,
  OrganizePlanSchema,
} from './schemas';

const OrganizeOptionsSchema = z.object({
  renameAudioFiles: z.boolean().optional(),
  cleanEmptyFolders: z.boolean().optional(),
  configOverride: LibraryOrganizationConfigPatchSchema.optional(),
});

const OrganizeBookOverrideSchema = z
  .object({
    targetRelativePath: z.string().max(500).optional(),
    trackFilenames: z.record(z.string(), z.string().max(300)).optional(),
    pinPath: z.boolean().optional(),
  })
  .openapi('OrganizeBookOverride');

const OrganizePreviewBodySchema = z
  .object({
    scope: z.enum(['library', 'series', 'book', 'books']),
    libraryId: z.string().uuid().optional(),
    seriesId: z.string().uuid().optional(),
    bookId: z.string().uuid().optional(),
    bookIds: z.array(z.string().uuid()).min(1).max(5000).optional(),
    targetLibraryId: z.string().uuid().optional(),
    targetFolderId: z.string().uuid().optional(),
    options: OrganizeOptionsSchema.optional(),
    bookOverrides: z.record(z.string(), OrganizeBookOverrideSchema).optional(),
  })
  .openapi('OrganizePreviewRequest');

const OrganizeExecuteBodySchema = OrganizePreviewBodySchema.extend({
  selectedBookIds: z.array(z.string().uuid()).max(5000).optional(),
}).openapi('OrganizeExecuteRequest');

const PinBookPathParamsSchema = z.object({
  bookId: z.string().uuid(),
});

const PinBookPathBodySchema = z
  .object({
    pinned: z.boolean(),
  })
  .openapi('OrganizeBookPinRequest');

const PinBookPathResponseSchema = z
  .object({
    bookId: z.string().uuid(),
    organizePathPinned: z.boolean(),
  })
  .openapi('OrganizeBookPinResponse');

const previewOrganizeRoute = createRoute({
  method: 'post',
  path: '/preview',
  tags: ['Organizer'],
  summary:
    'Dry-run preview of filesystem reorganization for a library, series, book, or selection (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: OrganizePreviewBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Dry-run organization plan',
      content: { 'application/json': { schema: OrganizePlanSchema } },
    },
    400: {
      description: 'Invalid scope or organization template',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Target library, series, or book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const executeOrganizeRoute = createRoute({
  method: 'post',
  path: '/execute',
  tags: ['Organizer'],
  summary:
    'Queue a background file organization batch job for a library, series, book, or selection (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: OrganizeExecuteBodySchema } },
    },
  },
  responses: {
    202: {
      description: 'File organization batch job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid scope or organization template',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Target library, series, or book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Target library is currently scanning or being organized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const pinBookPathRoute = createRoute({
  method: 'patch',
  path: '/books/{bookId}/pin',
  tags: ['Organizer'],
  summary:
    'Pin or unpin an audiobook’s current filesystem path so future schema organization skips or includes it (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: PinBookPathParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: PinBookPathBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated book path pin state',
      content: { 'application/json': { schema: PinBookPathResponseSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Audiobook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createOrganizeRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth, requireAdmin);

  router.openapi(previewOrganizeRoute, async (c) => {
    const body = c.req.valid('json');
    try {
      const result = await planOrganization(
        { db: deps.db, config: deps.config, embedder: deps.embedder },
        body
      );
      return c.json(result.plan, 200);
    } catch (err) {
      if (err instanceof OrganizeValidationError) {
        return c.json({ error: err.message }, err.statusCode === 404 ? 404 : 400);
      }
      throw err;
    }
  });

  router.openapi(executeOrganizeRoute, async (c) => {
    const body = c.req.valid('json');
    if (
      (body.libraryId && deps.batchJobs.isOrganizingLibrary(body.libraryId)) ||
      (body.targetLibraryId && deps.batchJobs.isOrganizingLibrary(body.targetLibraryId))
    ) {
      return c.json(
        { error: 'An organize job is already running for one of the selected libraries' },
        409
      );
    }
    try {
      const internalPlan = await planOrganization(
        { db: deps.db, config: deps.config, embedder: deps.embedder },
        body
      );
      const job = deps.batchJobs.startBatchOrganize(internalPlan, {
        selectedBookIds: body.selectedBookIds,
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof OrganizeValidationError) {
        if (err.statusCode === 404) return c.json({ error: err.message }, 404);
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  router.openapi(pinBookPathRoute, (c) => {
    const { bookId } = c.req.valid('param');
    const { pinned } = c.req.valid('json');
    const existing = deps.db.select().from(books).where(eq(books.id, bookId)).get();
    if (!existing) {
      return c.json({ error: 'Audiobook not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    deps.db
      .update(books)
      .set({
        organizePathPinned: pinned,
        updatedAt: nowIso,
      })
      .where(eq(books.id, bookId))
      .run();

    const updated = deps.db.select().from(books).where(eq(books.id, bookId)).get();
    if (updated) {
      const auth = c.get('auth');
      recordBookDiff(deps.db, {
        before: existing,
        after: updated,
        action: 'edit',
        source: 'manual',
        summary: pinned ? 'Pinned book path' : 'Unpinned book path',
        actor: { userId: auth.userId, username: auth.username },
      });
    }

    deps.events.emitLibraryUpdated('book_updated', existing.id, existing.libraryId ?? undefined);
    return c.json({ bookId: existing.id, organizePathPinned: pinned }, 200);
  });

  return router;
}
