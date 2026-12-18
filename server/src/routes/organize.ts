import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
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

  return router;
}
