import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { eq, inArray } from 'drizzle-orm';
import { libraries } from '../../db/schema';
import { getInboxConfig, setInboxConfig } from '../../lib/app-settings';
import { tolerateOptionalJsonBody } from '../../middleware/optional-json-body';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import {
  countInboxBooks,
  type InboxPreviewInput,
  InboxValidationError,
  invalidateInboxListingCache,
  invalidateInboxPathValidationCache,
  listInboxBookRelativePaths,
  previewInboxItems,
  scanInbox,
  validateInboxPathAsync,
} from '../../services/inbox';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  BatchJobSchema,
  ErrorSchema,
  InboxConfigResponseSchema,
  InboxCountResponseSchema,
  InboxPreviewRequestSchema,
  InboxPreviewResponseSchema,
  InboxScanRequestSchema,
  InboxScanResponseSchema,
  InboxSplitRequestSchema,
  UpdateInboxConfigRequestSchema,
} from './schemas';

const getInboxConfigRoute = createRoute({
  method: 'get',
  path: '/config',
  tags: ['Inbox'],
  summary: 'Get current inbox folder configuration and validation status (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Inbox configuration and directory validation status',
      content: { 'application/json': { schema: InboxConfigResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getInboxCountRoute = createRoute({
  method: 'get',
  path: '/count',
  tags: ['Inbox'],
  summary: 'Get lightweight count of audiobooks waiting in the inbox folder (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Inbox audiobook count and configuration status',
      content: { 'application/json': { schema: InboxCountResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateInboxConfigRoute = createRoute({
  method: 'patch',
  path: '/config',
  tags: ['Inbox'],
  summary: 'Update inbox folder configuration (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateInboxConfigRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated inbox configuration',
      content: { 'application/json': { schema: InboxConfigResponseSchema } },
    },
    400: {
      description: 'Invalid inbox folder or default library',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const scanInboxRoute = createRoute({
  method: 'post',
  path: '/scan',
  tags: ['Inbox'],
  summary:
    'Scan the inbox folder, probe audio tags, run Audible Quick Match, and preview target placements (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: { 'application/json': { schema: InboxScanRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Staged inbox items ready for review',
      content: { 'application/json': { schema: InboxScanResponseSchema } },
    },
    400: {
      description: 'Inbox path not configured or invalid',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const startInboxScanRoute = createRoute({
  method: 'post',
  path: '/scan/start',
  tags: ['Inbox'],
  summary: 'Start an asynchronous inbox scan job with live toast progress (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: { 'application/json': { schema: InboxScanRequestSchema } },
    },
  },
  responses: {
    202: {
      description: 'Inbox scan batch job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Inbox path not configured or invalid',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'An inbox scan is already running',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getInboxScanResultRoute = createRoute({
  method: 'get',
  path: '/scan/result',
  tags: ['Inbox'],
  summary: 'Fetch staged items from a completed inbox scan job (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      jobId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Staged inbox items from completed scan job',
      content: { 'application/json': { schema: InboxScanResponseSchema } },
    },
    204: {
      description: 'No fresh cached inbox scan result available',
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Inbox scan result not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const previewInboxRoute = createRoute({
  method: 'post',
  path: '/preview',
  tags: ['Inbox'],
  summary:
    'Recompute destination paths, track renames, duplicates, and conflicts after edits (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: InboxPreviewRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated staged inbox items with recomputed targets',
      content: { 'application/json': { schema: InboxPreviewResponseSchema } },
    },
    400: {
      description: 'Invalid preview request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const startInboxSplitRoute = createRoute({
  method: 'post',
  path: '/split/start',
  tags: ['Inbox'],
  summary:
    'Start an asynchronous job to split a multi-file inbox folder into individual staged audiobooks (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: InboxSplitRequestSchema } },
    },
  },
  responses: {
    202: {
      description: 'Inbox split job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid split request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Another inbox operation is currently running',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerInboxConfigAndScanRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies,
  protectedInboxDirs: string[]
): void {
  router.openapi(getInboxConfigRoute, async (c) => {
    const cfg = getInboxConfig(deps.db, deps.config);
    const val = await validateInboxPathAsync(deps.db, cfg.inboxPath, protectedInboxDirs, {
      signal: c.req.raw.signal,
    });
    return c.json(
      {
        ...cfg,
        inboxPath: val.normalizedPath ?? cfg.inboxPath,
        exists: val.exists,
        valid: val.valid,
        error: cfg.inboxPath ? val.error : null,
      },
      200
    );
  });

  router.openapi(getInboxCountRoute, async (c) => {
    const result = await countInboxBooks({ config: deps.config, db: deps.db });
    return c.json(result, 200);
  });

  router.openapi(updateInboxConfigRoute, async (c) => {
    const body = c.req.valid('json');
    let nextInboxPath = body.inboxPath;
    if (body.inboxPath !== undefined && body.inboxPath !== null && body.inboxPath.trim() !== '') {
      const val = await validateInboxPathAsync(deps.db, body.inboxPath, protectedInboxDirs, {
        signal: c.req.raw.signal,
      });
      if (!val.valid) {
        return c.json({ error: val.error ?? 'Invalid inbox path' }, 400);
      }
      nextInboxPath = val.normalizedPath;
    }

    if (body.defaultLibraryId !== undefined && body.defaultLibraryId !== null) {
      const lib = deps.db
        .select({ id: libraries.id })
        .from(libraries)
        .where(eq(libraries.id, body.defaultLibraryId))
        .get();
      if (!lib) {
        return c.json({ error: 'Selected default library does not exist' }, 400);
      }
    }

    if (body.routingRules !== undefined && body.routingRules.length > 0) {
      const ruleLibIds = Array.from(new Set(body.routingRules.map((r) => r.libraryId)));
      const foundLibs = deps.db
        .select({ id: libraries.id })
        .from(libraries)
        .where(inArray(libraries.id, ruleLibIds))
        .all();
      const foundSet = new Set(foundLibs.map((l) => l.id));
      const invalidId = ruleLibIds.find((id) => !foundSet.has(id));
      if (invalidId) {
        return c.json({ error: 'Routing rule references a library that does not exist' }, 400);
      }
    }

    const updated = setInboxConfig(deps.db, deps.config, {
      ...body,
      ...(nextInboxPath !== undefined ? { inboxPath: nextInboxPath } : {}),
    });
    invalidateInboxListingCache();
    invalidateInboxPathValidationCache(deps.db);
    const val = await validateInboxPathAsync(deps.db, updated.inboxPath, protectedInboxDirs, {
      signal: c.req.raw.signal,
      bypassCache: true,
    });
    return c.json(
      {
        ...updated,
        inboxPath: val.normalizedPath ?? updated.inboxPath,
        exists: val.exists,
        valid: val.valid,
        error: updated.inboxPath ? val.error : null,
      },
      200
    );
  });

  router.openapi(scanInboxRoute, async (c) => {
    const lock = deps.batchJobs.tryAcquireSyncMutation({ kind: 'inbox_scan', inbox: true });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409 as never);
    }

    const body = c.req.valid('json') ?? {};

    try {
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      const result = await scanInbox(
        { config: deps.config, db: deps.db, fetchFn: deps.fetchFn },
        {
          region: body.region,
          autoQuickMatch: body.autoQuickMatch,
          force: body.force,
          skipMatched: body.skipMatched,
          hardcoverToken,
          signal: c.req.raw.signal,
        }
      );
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    } finally {
      lock.release();
    }
  });

  router.openapi(startInboxScanRoute, async (c) => {
    const body = c.req.valid('json') ?? {};

    try {
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      const job = deps.batchJobs.startInboxScanJob({
        region: body.region,
        autoQuickMatch: body.autoQuickMatch,
        force: body.force,
        skipMatched: body.skipMatched,
        hardcoverToken,
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  router.openapi(getInboxScanResultRoute, async (c) => {
    const { jobId } = c.req.valid('query');
    const result = deps.batchJobs.getInboxScanResult(jobId);
    if (!result) {
      if (jobId) {
        return c.json({ error: 'Inbox scan result not found' }, 404);
      }
      return c.body(null, 204);
    }

    if (!jobId) {
      const live = await listInboxBookRelativePaths({ config: deps.config, db: deps.db });
      if (!live.valid || !live.inboxPath || live.inboxPath !== result.inboxPath) {
        return c.body(null, 204);
      }

      const cachedPaths = new Set(
        result.items.map((it) =>
          it.sourceRelativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
        )
      );
      const splitFolders = result.splitFolders ?? {};
      const expectedPaths = new Set<string>();
      for (const livePath of live.bookPaths) {
        const splitEntry = splitFolders[livePath];
        if (splitEntry && splitEntry.trackRelPaths.length > 0) {
          for (const tp of splitEntry.trackRelPaths) {
            expectedPaths.add(tp.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''));
          }
        } else {
          expectedPaths.add(livePath);
        }
      }
      if (
        expectedPaths.size !== cachedPaths.size ||
        [...expectedPaths].some((p) => !cachedPaths.has(p))
      ) {
        return c.body(null, 204);
      }

      if (result.items.length > 0) {
        try {
          const refreshedItems = previewInboxItems(
            { config: deps.config, db: deps.db, fetchFn: deps.fetchFn },
            result.items as InboxPreviewInput[]
          );
          return c.json(
            { scannedAt: result.scannedAt, inboxPath: result.inboxPath, items: refreshedItems },
            200
          );
        } catch (err) {
          if (!(err instanceof InboxValidationError)) {
            throw err;
          }
        }
      }
    }

    return c.json(
      { scannedAt: result.scannedAt, inboxPath: result.inboxPath, items: result.items },
      200
    );
  });

  router.openapi(previewInboxRoute, (c) => {
    const body = c.req.valid('json');
    try {
      let previewInputs: InboxPreviewInput[];
      if (body.items !== undefined) {
        previewInputs = body.items as InboxPreviewInput[];
      } else {
        const cached = deps.batchJobs.getInboxScanResult();
        if (!cached || cached.items.length === 0) {
          return c.json({ error: 'Inbox scan cache is not available; send full items' }, 409);
        }
        if (
          body.expectedItemCount !== undefined &&
          cached.items.length !== body.expectedItemCount
        ) {
          return c.json({ error: 'Inbox scan cache item count diverged; send full items' }, 409);
        }
        const cachedIdSet = new Set(cached.items.map((it) => it.id));
        const patches = body.patches ?? [];
        if (patches.some((p) => !cachedIdSet.has(p.id))) {
          return c.json({ error: 'Inbox scan cache item IDs diverged; send full items' }, 409);
        }
        const patchById = new Map(patches.map((p) => [p.id, p]));
        previewInputs = cached.items.map((existing) => {
          const patch = patchById.get(existing.id);
          return (patch ? { ...existing, ...patch } : existing) as InboxPreviewInput;
        });
      }
      const items = previewInboxItems(
        { config: deps.config, db: deps.db, fetchFn: deps.fetchFn },
        previewInputs
      );
      deps.batchJobs.updateLatestInboxScanItems(items);
      return c.json({ items }, 200);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  router.openapi(startInboxSplitRoute, (c) => {
    if (deps.batchJobs.hasActiveInboxUpload()) {
      return c.json({ error: 'Cannot split inbox folder while an inbox upload is running' }, 409);
    }
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const hardcoverToken = auth?.userId
      ? (getUserHardcoverToken(deps.db, deps.config, auth.userId) ?? undefined)
      : undefined;
    try {
      const job = deps.batchJobs.startInboxSplitJob({
        sourceRelativePath: body.sourceRelativePath,
        trackRelativePaths: body.trackRelativePaths,
        region: body.region,
        autoQuickMatch: body.autoQuickMatch,
        hardcoverToken,
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });
}
