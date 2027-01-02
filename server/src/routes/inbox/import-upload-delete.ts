import { randomUUID } from 'node:crypto';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { getInboxConfig } from '../../lib/app-settings';
import { recordActivity } from '../../services/activity-log';
import {
  deleteInboxItemsAsync,
  type InboxPreviewInput,
  InboxValidationError,
  invalidateInboxListingCache,
  previewInboxItems,
  saveInboxUploadStream,
  validateInboxPathAsync,
} from '../../services/inbox';
import {
  clearInboxHistory,
  getInboxHistoryPage,
  recordInboxHistory,
} from '../../services/inbox-history';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  BatchJobSchema,
  ErrorSchema,
  InboxDeleteRequestSchema,
  InboxDeleteResponseSchema,
  InboxHistoryResponseSchema,
  InboxImportRequestSchema,
  InboxUploadResponseSchema,
} from './schemas';

const executeInboxImportRoute = createRoute({
  method: 'post',
  path: '/import',
  tags: ['Inbox'],
  summary:
    'Move selected staged audiobooks from the inbox into their target libraries and scan them (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: InboxImportRequestSchema } },
    },
  },
  responses: {
    202: {
      description: 'Inbox import batch job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid import payload or conflicts present',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Target library is currently scanning or organizing',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const uploadInboxFileRoute = createRoute({
  method: 'post',
  path: '/upload',
  tags: ['Inbox'],
  summary: 'Stream an audiobook or sidecar file into the configured inbox folder (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      relativePath: z.string().min(1).max(1000),
      skipActivityLog: z.enum(['true', 'false']).optional(),
    }),
  },
  responses: {
    201: {
      description: 'File uploaded to inbox folder',
      content: { 'application/json': { schema: InboxUploadResponseSchema } },
    },
    400: {
      description: 'Inbox not configured or invalid upload path/file',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'File already exists at target inbox path',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    507: {
      description: 'Insufficient free disk space for inbox upload',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const completeInboxUploadBatchRoute = createRoute({
  method: 'post',
  path: '/upload/complete',
  tags: ['Inbox'],
  summary:
    'Record one consolidated Activity History entry after a multi-file inbox upload batch (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            uploadedCount: z.number().int().nonnegative(),
            failedCount: z.number().int().nonnegative().optional(),
            totalBytes: z.number().int().nonnegative().optional(),
            durationMs: z.number().int().nonnegative().optional(),
            targetFolder: z.string().max(500).nullable().optional(),
            files: z.array(z.string().max(500)).max(50).optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Upload batch activity recorded',
      content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteInboxItemsRoute = createRoute({
  method: 'post',
  path: '/delete',
  tags: ['Inbox'],
  summary: 'Permanently delete one or more staged audiobooks from the inbox folder (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: InboxDeleteRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Inbox items deleted from disk',
      content: { 'application/json': { schema: InboxDeleteResponseSchema } },
    },
    400: {
      description: 'Invalid inbox path or item',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'An inbox scan or import is currently running',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerInboxImportUploadDeleteRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies,
  protectedInboxDirs: string[]
): void {
  router.openapi(executeInboxImportRoute, async (c) => {
    const body = c.req.valid('json');
    const cfg = getInboxConfig(deps.db, deps.config);
    const val = await validateInboxPathAsync(deps.db, cfg.inboxPath, protectedInboxDirs, {
      signal: c.req.raw.signal,
    });
    if (!val.valid || !val.normalizedPath) {
      return c.json({ error: val.error ?? 'Inbox folder is not configured or invalid' }, 400);
    }

    try {
      const previewed = previewInboxItems(
        { config: deps.config, db: deps.db, fetchFn: deps.fetchFn },
        body.items.map((it) => ({ ...it, selected: true })) as InboxPreviewInput[]
      );
      const conflicts = previewed.filter((it) => it.status === 'conflict');
      if (conflicts.length > 0) {
        const first = conflicts[0]!;
        return c.json(
          {
            error: `Cannot import "${first.title}": ${first.conflictReason ?? 'destination conflict'}`,
          },
          400
        );
      }

      const auth = c.get('auth');
      const job = deps.batchJobs.startInboxImportJob(previewed, {
        inboxPath: val.normalizedPath,
        analyzeLoudness: body.analyzeLoudness ?? cfg.analyzeLoudness,
        triggeredByUserId: auth.userId,
        triggeredByUsername: auth.username,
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

  router.openapi(uploadInboxFileRoute, async (c) => {
    const lock = deps.batchJobs.tryAcquireSyncMutation({ kind: 'inbox_upload', inbox: true });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409);
    }

    try {
      const { relativePath, skipActivityLog } = c.req.valid('query');
      const cfg = getInboxConfig(deps.db, deps.config);
      const val = await validateInboxPathAsync(deps.db, cfg.inboxPath, protectedInboxDirs, {
        signal: c.req.raw.signal,
      });
      if (!val.valid || !val.normalizedPath) {
        return c.json({ error: val.error ?? 'Inbox folder is not configured or invalid' }, 400);
      }

      const auth = c.get('auth');
      const result = await saveInboxUploadStream(val.normalizedPath, relativePath, c.req.raw.body);
      invalidateInboxListingCache(val.normalizedPath);
      recordInboxHistory(deps.db, {
        action: 'uploaded',
        sourcePath: result.relativePath,
        title: result.relativePath,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        skipActivityLog: skipActivityLog === 'true',
      });
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        if (err.statusCode === 507) return c.json({ error: err.message }, 507);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    } finally {
      lock.release();
    }
  });

  router.openapi(completeInboxUploadBatchRoute, (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const failedCount = body.failedCount ?? 0;
    const totalCount = body.uploadedCount + failedCount;
    if (totalCount > 0) {
      const status = body.uploadedCount === 0 && failedCount > 0 ? 'failed' : 'completed';
      const folderSuffix = body.targetFolder ? ` → ${body.targetFolder}` : '';
      recordActivity(deps.db, {
        category: 'transfer',
        action: 'inbox_uploaded_batch',
        status,
        summary: `Uploaded ${body.uploadedCount}/${totalCount} file${totalCount === 1 ? '' : 's'} to inbox${failedCount > 0 ? ` (${failedCount} failed)` : ''}${folderSuffix}`,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        targetType: 'inbox',
        targetId: null,
        targetLabel: body.targetFolder || `${totalCount} files`,
        details: {
          uploadedCount: body.uploadedCount,
          failedCount,
          totalBytes: body.totalBytes ?? null,
          durationMs: body.durationMs ?? null,
          targetFolder: body.targetFolder ?? null,
          files: body.files ?? [],
        },
      });
    }
    return c.json({ ok: true }, 200);
  });

  router.openapi(deleteInboxItemsRoute, async (c) => {
    const lock = deps.batchJobs.tryAcquireSyncMutation({ kind: 'inbox_delete', inbox: true });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409);
    }

    const body = c.req.valid('json');
    try {
      const auth = c.get('auth');
      const trashedBatchId = body.mode === 'recycle_bin' ? randomUUID() : null;
      const trashedBatchLabel =
        body.mode === 'recycle_bin' ? body.batchLabel?.trim().slice(0, 120) || null : null;
      const result = await deleteInboxItemsAsync({ config: deps.config, db: deps.db }, body.items, {
        mode: body.mode,
        actorUserId: auth?.userId ?? null,
        trashedBatchId,
        trashedBatchLabel,
        signal: c.req.raw.signal,
        onPartialDeleted: (paths) => deps.batchJobs.pruneInboxScanResults(paths),
      });
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    } finally {
      lock.release();
    }
  });

  const startInboxDeleteRoute = createRoute({
    method: 'post',
    path: '/delete/start',
    tags: ['Inbox'],
    summary: 'Start an asynchronous inbox delete/trash job (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: z.object({
              items: z
                .array(
                  z.object({
                    sourceRelativePath: z.string().min(1),
                    sourceKind: z.enum(['folder', 'file']),
                    title: z.string().optional(),
                    author: z.string().nullable().optional(),
                    durationSec: z.number().optional(),
                  })
                )
                .min(1)
                .max(2000),
              mode: z.enum(['recycle_bin', 'permanent']).optional(),
              batchLabel: z.string().trim().min(1).max(120).optional(),
            }),
          },
        },
      },
    },
    responses: {
      202: {
        description: 'Inbox delete job started',
        content: { 'application/json': { schema: BatchJobSchema } },
      },
      400: {
        description: 'Invalid inbox delete request',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Forbidden',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Inbox scan, import, or delete is currently running',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(startInboxDeleteRoute, (c) => {
    const body = c.req.valid('json');
    for (const activeJob of deps.batchJobs.getActiveJobs()) {
      if (
        activeJob.kind === 'import' ||
        activeJob.kind === 'inbox_scan' ||
        activeJob.kind === 'inbox_delete'
      ) {
        return c.json(
          { error: 'Cannot delete inbox items while an inbox scan, import, or delete is running' },
          409
        );
      }
    }
    try {
      const auth = c.get('auth');
      const job = deps.batchJobs.startInboxDeleteJob(body.items, {
        mode: body.mode ?? 'recycle_bin',
        actorUserId: auth?.userId ?? null,
        batchLabel: body.batchLabel ?? null,
        onDeletedPaths: (deletedPaths) => deps.batchJobs.pruneInboxScanResults(deletedPaths),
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

  const getInboxHistoryRoute = createRoute({
    method: 'get',
    path: '/history',
    tags: ['Inbox'],
    summary: 'List inbox import/upload history (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        action: z.enum(['imported', 'failed', 'uploaded']).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional().default(30),
        offset: z.coerce.number().int().min(0).optional().default(0),
      }),
    },
    responses: {
      200: {
        description: 'Inbox history',
        content: { 'application/json': { schema: InboxHistoryResponseSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    },
  });

  const clearInboxHistoryRoute = createRoute({
    method: 'delete',
    path: '/history',
    tags: ['Inbox'],
    summary: 'Clear all inbox history (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Inbox history cleared',
        content: {
          'application/json': {
            schema: z.object({ deletedCount: z.number().int().nonnegative() }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    },
  });

  router.openapi(getInboxHistoryRoute, (c) => {
    const { action, limit, offset } = c.req.valid('query');
    const { entries, total } = getInboxHistoryPage(deps.db, { action, limit, offset });
    return c.json({ entries, total, limit, offset }, 200);
  });

  router.openapi(clearInboxHistoryRoute, (c) => {
    const deletedCount = clearInboxHistory(deps.db);
    return c.json({ deletedCount }, 200);
  });
}
