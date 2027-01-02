import { existsSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { desc, eq, isNotNull } from 'drizzle-orm';
import type { Context } from 'hono';
import { books, bookVersions, users } from '../db/schema';
import { MAX_RECYCLE_BIN_RETENTION_DAYS, setRecycleBinRetentionDays } from '../lib/app-settings';
import { EBOOK_MIME_TYPE, listBookEbooks, resolveBookEbookAbsPath } from '../lib/ebook-files';
import { safeClientError } from '../lib/error-response';
import { buildContentDisposition, serveAudioFile } from '../lib/range';
import { purgeBookVersion, restoreBookVersion } from '../services/book-versions';
import {
  emptyRecycleBin,
  getRecycledInboxPlaybackDetail,
  getRecycledVersionPlaybackDetail,
  listRecycledBooks,
  permanentlyDeleteRecycledBooks,
  resolveRecycleBatchItemIds,
  resolveRecycledInboxCover,
  resolveRecycledInboxEbookFile,
  resolveRecycledInboxPreviewFile,
  resolveRecycledVersionPreviewFile,
  restoreRecycledBooks,
} from '../services/recycle-bin';
import { tolerateOptionalJsonBody } from '../middleware/optional-json-body';
import { RecycledPlaybackDetailSchema } from '../services/recycle-bin/preview-schema';
import type { AppDependencies, HonoEnv } from '../types';
import { BatchJobSchema, BookVersionIdSchema, BookVersionSchema, ErrorSchema } from './schemas';

// Recycled items can be books/inbox items (UUID), newly created book versions (UUID),
// or backfilled primary book versions from migration 0070 (`ver-<uuid>`).
const RecycleItemIdSchema = BookVersionIdSchema.describe('Recycle bin item ID');

const RecycledBookItemSchema = z.object({
  id: RecycleItemIdSchema,
  source: z.enum(['library', 'inbox', 'version']),
  sourceKind: z.enum(['folder', 'file']).nullable(),
  mediaKind: z.enum(['audiobook', 'ebook']).optional(),
  hasEbook: z.boolean().optional(),
  libraryId: z.string().uuid().nullable(),
  libraryName: z.string().nullable(),
  bookId: z.string().uuid().nullable().optional(),
  bookTrashed: z.boolean().optional(),
  versionLabel: z.string().nullable().optional(),
  versionFormat: z.string().nullable().optional(),
  versionTrackCount: z.number().int().nonnegative().nullable().optional(),
  title: z.string(),
  author: z.string().nullable(),
  series: z.string().nullable(),
  seriesIndex: z.string().nullable(),
  durationSec: z.number(),
  hasCover: z.boolean(),
  coverHash: z.string().nullable(),
  originalRelativePath: z.string(),
  trashedAt: z.string(),
  trashedByUserId: z.string().uuid().nullable(),
  trashedByUsername: z.string().nullable(),
  trashedBatchId: z.string().uuid().nullable(),
  trashedBatchLabel: z.string().nullable(),
  filesMoved: z.boolean(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  expiresAt: z.string().nullable(),
});

const listRecycleBinRoute = createRoute({
  method: 'get',
  path: '/recycle-bin',
  tags: ['Admin'],
  summary: 'List audiobooks, inbox items, and audio versions in the Recycle Bin (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      source: z.enum(['library', 'inbox', 'version']).optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Recycle Bin contents',
      content: {
        'application/json': {
          schema: z.object({
            total: z.number().int().nonnegative(),
            totalSizeBytes: z.number().int().nonnegative(),
            retentionDays: z.number().int().nonnegative(),
            items: z.array(RecycledBookItemSchema),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const restoreRecycleBinRoute = createRoute({
  method: 'post',
  path: '/recycle-bin/restore',
  tags: ['Admin'],
  summary: 'Restore audiobooks from the Recycle Bin (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              bookIds: z.array(RecycleItemIdSchema).min(1).max(5000).optional(),
              batchId: z.string().uuid().optional(),
            })
            .refine((val) => Boolean(val.batchId) || (val.bookIds && val.bookIds.length > 0), {
              message: 'Provide either bookIds or batchId',
            }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Restore results',
      content: {
        'application/json': {
          schema: z.object({
            restoredCount: z.number().int().nonnegative(),
            restoredBookIds: z.array(RecycleItemIdSchema),
            conflicts: z.array(
              z.object({
                bookId: RecycleItemIdSchema,
                title: z.string(),
                reason: z.string(),
              })
            ),
            warnings: z.array(z.string()),
          }),
        },
      },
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
      description: 'Batch not found or already restored',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteRecycleBinRoute = createRoute({
  method: 'delete',
  path: '/recycle-bin',
  tags: ['Admin'],
  summary: 'Permanently delete specific items from the Recycle Bin or empty it (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      source: z.enum(['library', 'inbox', 'version']).optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }),
    body: {
      content: {
        'application/json': {
          schema: z.object({
            bookIds: z.array(RecycleItemIdSchema).min(1).max(5000).optional(),
          }),
        },
      },
      required: false,
    },
  },
  responses: {
    200: {
      description: 'Permanent deletion results',
      content: {
        'application/json': {
          schema: z.object({
            deletedCount: z.number().int().nonnegative(),
            filesDeletedCount: z.number().int().nonnegative(),
            deletedBookIds: z.array(RecycleItemIdSchema),
            warnings: z.array(z.string()),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateRecycleBinSettingsRoute = createRoute({
  method: 'patch',
  path: '/recycle-bin/settings',
  tags: ['Admin'],
  summary: 'Update Recycle Bin auto-purge retention policy (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: z.object({
            retentionDays: z.number().int().min(0).max(MAX_RECYCLE_BIN_RETENTION_DAYS),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated Recycle Bin settings',
      content: {
        'application/json': {
          schema: z.object({
            retentionDays: z.number().int().nonnegative(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const streamRecycledInboxParams = z.object({
  id: RecycleItemIdSchema,
});

const streamRecycledInboxQuery = z.object({
  track: z.coerce.number().int().min(0).optional().default(0),
});

const streamRecycledInboxResponses = {
  200: { description: 'Full audio stream' },
  206: { description: 'Partial audio stream (Range request)' },
  304: { description: 'Not Modified' },
  401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  403: {
    description: 'Admin privileges required',
    content: { 'application/json': { schema: ErrorSchema } },
  },
  404: {
    description: 'Audio file not found',
    content: { 'application/json': { schema: ErrorSchema } },
  },
  416: { description: 'Range Not Satisfiable' },
};

const streamRecycledInboxGetRoute = createRoute({
  method: 'get',
  path: '/recycle-bin/inbox/{id}/stream',
  tags: ['Admin'],
  summary: 'Stream a preview audio file for a recycled inbox item (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: streamRecycledInboxParams, query: streamRecycledInboxQuery },
  responses: streamRecycledInboxResponses,
});

const streamRecycledInboxHeadRoute = createRoute({
  method: 'head',
  path: '/recycle-bin/inbox/{id}/stream',
  tags: ['Admin'],
  summary: 'Probe headers for a recycled inbox item preview audio file (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: streamRecycledInboxParams, query: streamRecycledInboxQuery },
  responses: streamRecycledInboxResponses,
});

const recycledInboxPlaybackRoute = createRoute({
  method: 'get',
  path: '/recycle-bin/inbox/{id}/playback',
  tags: ['Admin'],
  summary: 'Get BookDetail-compatible playback metadata for a recycled inbox item (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: streamRecycledInboxParams },
  responses: {
    200: {
      description: 'Playback metadata for the recycled inbox item',
      content: {
        'application/json': {
          schema: RecycledPlaybackDetailSchema,
        },
      },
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
      description: 'Recycled inbox item or audio not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const recycledInboxCoverRoute = createRoute({
  method: 'get',
  path: '/recycle-bin/inbox/{id}/cover',
  tags: ['Admin'],
  summary: 'Get cover art for a recycled inbox item (sidecar or embedded, admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: streamRecycledInboxParams },
  responses: {
    200: { description: 'Cover image bytes' },
    304: { description: 'Not Modified' },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Cover not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const recycledEbookResponses = {
  200: { description: 'EPUB file bytes' },
  304: { description: 'Not Modified' },
  401: {
    description: 'Unauthorized',
    content: { 'application/json': { schema: ErrorSchema } },
  },
  403: {
    description: 'Admin privileges required',
    content: { 'application/json': { schema: ErrorSchema } },
  },
  404: {
    description: 'Recycled EPUB not found',
    content: { 'application/json': { schema: ErrorSchema } },
  },
};

const recycledInboxEbookRoute = createRoute({
  method: 'get',
  path: '/recycle-bin/inbox/{id}/ebook',
  tags: ['Admin'],
  summary: 'Serve the EPUB file for a recycled inbox item for in-browser preview (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: streamRecycledInboxParams },
  responses: recycledEbookResponses,
});

const recycledBookEbookRoute = createRoute({
  method: 'get',
  path: '/recycle-bin/books/{id}/ebook',
  tags: ['Admin'],
  summary: 'Serve the EPUB file for a recycled library book for in-browser preview (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: streamRecycledInboxParams },
  responses: recycledEbookResponses,
});

const streamRecycledVersionGetRoute = createRoute({
  method: 'get',
  path: '/recycle-bin/versions/{id}/stream',
  tags: ['Admin'],
  summary: 'Stream a preview audio file for a recycled audio version (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: streamRecycledInboxParams, query: streamRecycledInboxQuery },
  responses: streamRecycledInboxResponses,
});

const streamRecycledVersionHeadRoute = createRoute({
  method: 'head',
  path: '/recycle-bin/versions/{id}/stream',
  tags: ['Admin'],
  summary: 'Probe headers for a recycled audio version preview file (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: streamRecycledInboxParams, query: streamRecycledInboxQuery },
  responses: streamRecycledInboxResponses,
});

const recycledVersionPlaybackRoute = createRoute({
  method: 'get',
  path: '/recycle-bin/versions/{id}/playback',
  tags: ['Admin'],
  summary: 'Get BookDetail-compatible playback metadata for a recycled audio version (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: streamRecycledInboxParams },
  responses: {
    200: {
      description: 'Playback metadata for the recycled audio version',
      content: {
        'application/json': {
          schema: RecycledPlaybackDetailSchema,
        },
      },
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
      description: 'Recycled audio version not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerAdminRecycleBinRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.openapi(listRecycleBinRoute, async (c) => {
    const { libraryId, source, limit, offset } = c.req.valid('query');
    const result = await listRecycledBooks(deps, { libraryId, source });
    if (limit !== undefined || offset !== undefined) {
      const start = offset ?? 0;
      return c.json(
        {
          ...result,
          items:
            limit !== undefined
              ? result.items.slice(start, start + limit)
              : result.items.slice(start),
        },
        200
      );
    }
    return c.json(result, 200);
  });

  router.openapi(restoreRecycleBinRoute, async (c) => {
    const { bookIds, batchId } = c.req.valid('json');
    const auth = c.get('auth');
    const lock = deps.batchJobs.tryAcquireSyncMutation({ kind: 'recycle_restore' });
    if (!lock.ok) return c.json({ error: lock.reason } as never, 409 as never);
    try {
      const targetIds = batchId
        ? Array.from(new Set([...(bookIds ?? []), ...resolveRecycleBatchItemIds(deps, batchId)]))
        : (bookIds ?? []);
      if (targetIds.length === 0) {
        return c.json(
          { error: 'This batch has already been restored or removed from the Recycle Bin' },
          404
        );
      }
      return c.json(
        await restoreRecycledBooks(
          deps,
          targetIds,
          auth ? { userId: auth.userId, username: auth.username } : null
        ),
        200
      );
    } finally {
      lock.release();
    }
  });

  router.openapi(deleteRecycleBinRoute, async (c) => {
    const { libraryId, source } = c.req.valid('query');
    const body = c.req.valid('json');
    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'recycle_delete',
      libraryId: libraryId ?? null,
    });
    if (!lock.ok) return c.json({ error: lock.reason } as never, 409 as never);
    try {
      if (body?.bookIds && body.bookIds.length > 0) {
        return c.json(await permanentlyDeleteRecycledBooks(deps, body.bookIds), 200);
      }
      return c.json(await emptyRecycleBin(deps, { libraryId, source }), 200);
    } finally {
      lock.release();
    }
  });

  const startRecycleRestoreRoute = createRoute({
    method: 'post',
    path: '/recycle-bin/restore/start',
    tags: ['Admin'],
    summary: 'Start an asynchronous recycle-bin restore job (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: z
              .object({
                bookIds: z.array(RecycleItemIdSchema).min(1).max(2000).optional(),
                batchId: z.string().uuid().optional(),
              })
              .refine((val) => Boolean(val.batchId) || (val.bookIds && val.bookIds.length > 0), {
                message: 'Provide either bookIds or batchId',
              }),
          },
        },
      },
    },
    responses: {
      202: {
        description: 'Recycle-bin restore job started',
        content: { 'application/json': { schema: BatchJobSchema } },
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
        description: 'Batch not found or already restored',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(startRecycleRestoreRoute, (c) => {
    const { bookIds, batchId } = c.req.valid('json');
    const auth = c.get('auth');
    const targetIds = batchId
      ? Array.from(new Set([...(bookIds ?? []), ...resolveRecycleBatchItemIds(deps, batchId)]))
      : (bookIds ?? []);
    if (targetIds.length === 0) {
      return c.json(
        { error: 'This batch has already been restored or removed from the Recycle Bin' },
        404
      );
    }
    const job = deps.batchJobs.startRecycleRestoreJob(
      targetIds,
      auth ? { userId: auth.userId, username: auth.username } : null
    );
    return c.json(job, 202);
  });

  const startRecycleDeleteRoute = createRoute({
    method: 'post',
    path: '/recycle-bin/delete/start',
    tags: ['Admin'],
    summary: 'Start an asynchronous recycle-bin permanent delete or empty job (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [tolerateOptionalJsonBody] as const,
    request: {
      query: z.object({
        libraryId: z.string().uuid().optional(),
        source: z.enum(['library', 'inbox', 'version']).optional(),
      }),
      body: {
        required: false,
        content: {
          'application/json': {
            schema: z
              .object({ bookIds: z.array(RecycleItemIdSchema).max(2000).optional() })
              .optional(),
          },
        },
      },
    },
    responses: {
      202: {
        description: 'Recycle-bin delete job started',
        content: { 'application/json': { schema: BatchJobSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(startRecycleDeleteRoute, (c) => {
    const { libraryId, source } = c.req.valid('query');
    const body = c.req.valid('json');
    const job = deps.batchJobs.startRecycleDeleteJob({
      bookIds: body?.bookIds,
      libraryId,
      source,
    });
    return c.json(job, 202);
  });

  router.openapi(updateRecycleBinSettingsRoute, (c) => {
    const { retentionDays } = c.req.valid('json');
    const saved = setRecycleBinRetentionDays(deps.db, retentionDays);
    return c.json({ retentionDays: saved }, 200);
  });

  function servePreviewStream(
    c: Context<HonoEnv>,
    resolved: { filePath: string; mimeType: string } | null,
    etagPrefix: string,
    id: string,
    trackIndex: number
  ) {
    if (!resolved) {
      return c.json({ error: 'Audio preview not found' }, 404);
    }

    let st;
    try {
      st = statSync(resolved.filePath);
    } catch {
      return c.json({ error: 'Audio preview not found' }, 404);
    }
    if (!st.isFile()) {
      return c.json({ error: 'Audio preview not found' }, 404);
    }

    const etag = `"${etagPrefix}-${id}-${trackIndex}-${st.size}-${Math.floor(st.mtimeMs)}"`;
    return serveAudioFile(c, {
      filePath: resolved.filePath,
      mimeType: resolved.mimeType,
      etag,
      lastModifiedMs: st.mtimeMs,
      filename: basename(resolved.filePath),
      download: false,
    });
  }

  router.openapi(streamRecycledInboxGetRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { track } = c.req.valid('query');
    return servePreviewStream(
      c,
      resolveRecycledInboxPreviewFile(deps, id, track),
      'recycled-inbox',
      id,
      track
    );
  });

  router.openapi(streamRecycledInboxHeadRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { track } = c.req.valid('query');
    return servePreviewStream(
      c,
      resolveRecycledInboxPreviewFile(deps, id, track),
      'recycled-inbox',
      id,
      track
    );
  });

  router.openapi(recycledInboxPlaybackRoute, async (c) => {
    const { id } = c.req.valid('param');
    const detail = await getRecycledInboxPlaybackDetail(deps, id);
    if (!detail) {
      return c.json({ error: 'Recycled inbox item or audio not found' }, 404);
    }
    return c.json(detail, 200);
  });

  router.openapi(streamRecycledVersionGetRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { track } = c.req.valid('query');
    return servePreviewStream(
      c,
      resolveRecycledVersionPreviewFile(deps, id, track),
      'recycled-version',
      id,
      track
    );
  });

  router.openapi(streamRecycledVersionHeadRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { track } = c.req.valid('query');
    return servePreviewStream(
      c,
      resolveRecycledVersionPreviewFile(deps, id, track),
      'recycled-version',
      id,
      track
    );
  });

  router.openapi(recycledVersionPlaybackRoute, (c) => {
    const { id } = c.req.valid('param');
    const detail = getRecycledVersionPlaybackDetail(deps, id);
    if (!detail) {
      return c.json({ error: 'Recycled audio version not found' }, 404);
    }
    return c.json(detail, 200);
  });

  router.openapi(recycledInboxCoverRoute, async (c) => {
    const { id } = c.req.valid('param');
    const cover = await resolveRecycledInboxCover(deps, id);
    if (!cover) {
      return c.json({ error: 'Cover not found' }, 404);
    }

    const ifNoneMatch = c.req.header('if-none-match');
    if (ifNoneMatch && ifNoneMatch.trim() === cover.etag) {
      return c.body(null, 304, {
        ETag: cover.etag,
        'Cache-Control': 'private, max-age=3600',
      });
    }

    return c.body(new Uint8Array(cover.bytes), 200, {
      'Content-Type': cover.mimeType,
      'Content-Length': String(cover.bytes.byteLength),
      ETag: cover.etag,
      'Cache-Control': 'private, max-age=3600',
    });
  });

  const serveRecycledEbookFile = (
    c: Context<HonoEnv>,
    filePath: string,
    filename: string,
    etag: string,
    mimeType: string = EBOOK_MIME_TYPE
  ) => {
    const ifNoneMatch = c.req.header('if-none-match');
    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === `W/${etag}`)) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'private, no-cache',
        },
      });
    }

    let st;
    try {
      st = statSync(filePath);
    } catch {
      return c.json({ error: 'Recycled EPUB file not found' }, 404);
    }
    if (!st.isFile()) {
      return c.json({ error: 'Recycled EPUB file not found' }, 404);
    }

    const effectiveMime = mimeType || EBOOK_MIME_TYPE;
    const isFb2 =
      effectiveMime.toLowerCase().includes('fictionbook') ||
      filename.toLowerCase().endsWith('.fb2');
    const file = Bun.file(filePath);
    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': effectiveMime,
        'Content-Length': String(st.size),
        ETag: etag,
        'Cache-Control': 'private, no-cache',
        'Content-Disposition': buildContentDisposition(isFb2 ? 'attachment' : 'inline', filename),
        'Content-Security-Policy': 'sandbox',
      },
    });
  };

  router.openapi(recycledInboxEbookRoute, (c) => {
    const { id } = c.req.valid('param');
    const resolved = resolveRecycledInboxEbookFile(deps, id);
    if (!resolved) {
      return c.json({ error: 'Recycled ebook not found' }, 404);
    }
    const etag = `"recycled-inbox-ebook-${id}-${resolved.sizeBytes}-${Math.floor(resolved.mtimeMs)}"`;
    return serveRecycledEbookFile(c, resolved.filePath, resolved.filename, etag, resolved.mimeType);
  });

  router.openapi(recycledBookEbookRoute, (c) => {
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book?.trashedAt) {
      return c.json({ error: 'Recycled book not found' }, 404);
    }
    const ebook = listBookEbooks(deps.db, id)[0] ?? null;
    if (!ebook) {
      return c.json({ error: 'Recycled book EPUB not found' }, 404);
    }
    const absPath = resolveBookEbookAbsPath(deps.db, deps.config, book, ebook);
    if (!absPath || !existsSync(absPath)) {
      return c.json({ error: 'Recycled EPUB file not found on disk' }, 404);
    }
    const etag = `"recycled-book-ebook-${ebook.sha256}"`;
    return serveRecycledEbookFile(c, absPath, ebook.filename, etag, ebook.mimeType);
  });

  // Recycled audio versions (from conversions or manual version deletion)
  const listRecycledVersionsRoute = createRoute({
    method: 'get',
    path: '/recycle-bin/versions',
    tags: ['Admin', 'Recycle Bin'],
    summary: 'List recycled book audio versions (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Recycled audio versions',
        content: {
          'application/json': {
            schema: z.object({
              total: z.number().int().nonnegative(),
              totalSizeBytes: z.number().int().nonnegative(),
              items: z.array(
                z
                  .object({
                    id: BookVersionIdSchema,
                    bookId: z.string().uuid(),
                    bookTitle: z.string(),
                    bookAuthor: z.string().nullable(),
                    label: z.string(),
                    format: z.string(),
                    codec: z.string().nullable(),
                    bitrate: z.number().int().nullable(),
                    mono: z.boolean(),
                    trackCount: z.number().int().nonnegative(),
                    totalSizeBytes: z.number().int().nonnegative(),
                    durationSec: z.number().nonnegative(),
                    trashedAt: z.string().nullable(),
                    trashedByUserId: z.string().uuid().nullable(),
                    trashedByUsername: z.string().nullable(),
                  })
                  .openapi('RecycledBookVersionItem')
              ),
            }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(listRecycledVersionsRoute, (c) => {
    const rows = deps.db
      .select({
        id: bookVersions.id,
        bookId: bookVersions.bookId,
        bookTitle: books.title,
        bookAuthor: books.author,
        label: bookVersions.label,
        format: bookVersions.format,
        codec: bookVersions.codec,
        bitrate: bookVersions.bitrate,
        mono: bookVersions.mono,
        trackCount: bookVersions.trackCount,
        totalSizeBytes: bookVersions.totalSizeBytes,
        durationSec: bookVersions.durationSec,
        trashedAt: bookVersions.trashedAt,
        trashedByUserId: bookVersions.trashedByUserId,
        trashedByUsername: users.username,
      })
      .from(bookVersions)
      .innerJoin(books, eq(bookVersions.bookId, books.id))
      .leftJoin(users, eq(bookVersions.trashedByUserId, users.id))
      .where(isNotNull(bookVersions.trashedAt))
      .orderBy(desc(bookVersions.trashedAt))
      .all();

    const totalSizeBytes = rows.reduce((sum, r) => sum + (r.totalSizeBytes || 0), 0);
    return c.json({ total: rows.length, totalSizeBytes, items: rows }, 200);
  });

  const restoreRecycledVersionRoute = createRoute({
    method: 'post',
    path: '/recycle-bin/versions/{versionId}/restore',
    tags: ['Admin', 'Recycle Bin'],
    summary: 'Restore a recycled book audio version (admin only)',
    security: [{ BearerAuth: [] }],
    request: { params: z.object({ versionId: BookVersionIdSchema }) },
    responses: {
      200: {
        description: 'Version restored',
        content: {
          'application/json': {
            schema: z.object({ version: BookVersionSchema }),
          },
        },
      },
      400: {
        description: 'Restore failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Recycled version not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(restoreRecycledVersionRoute, async (c) => {
    const auth = c.get('auth');
    const { versionId } = c.req.valid('param');
    const version = deps.db.select().from(bookVersions).where(eq(bookVersions.id, versionId)).get();
    if (!version?.trashedAt) {
      return c.json({ error: 'Recycled version not found' }, 404);
    }
    const bookRow = deps.db
      .select({ libraryId: books.libraryId })
      .from(books)
      .where(eq(books.id, version.bookId))
      .get();
    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'version_restore',
      bookId: version.bookId,
      libraryId: bookRow?.libraryId ?? null,
    });
    if (!lock.ok) return c.json({ error: lock.reason } as never, 409 as never);
    try {
      const restored = await restoreBookVersion(deps.db, version.bookId, versionId, {
        userId: auth.userId,
        username: auth.username,
      });
      return c.json({ version: restored }, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Restore failed', {
            logContext: 'recycle-bin-version-restore',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      lock.release();
    }
  });

  const purgeRecycledVersionRoute = createRoute({
    method: 'delete',
    path: '/recycle-bin/versions/{versionId}',
    tags: ['Admin', 'Recycle Bin'],
    summary: 'Permanently purge a recycled book audio version (admin only)',
    security: [{ BearerAuth: [] }],
    request: { params: z.object({ versionId: BookVersionIdSchema }) },
    responses: {
      200: {
        description: 'Version purged',
        content: {
          'application/json': {
            schema: z.object({
              deletedFiles: z.boolean(),
              sizeBytes: z.number().int().nonnegative(),
            }),
          },
        },
      },
      400: {
        description: 'Purge failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Recycled version not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(purgeRecycledVersionRoute, (c) => {
    const auth = c.get('auth');
    const { versionId } = c.req.valid('param');
    const version = deps.db.select().from(bookVersions).where(eq(bookVersions.id, versionId)).get();
    const bookRow = version
      ? deps.db
          .select({ libraryId: books.libraryId })
          .from(books)
          .where(eq(books.id, version.bookId))
          .get()
      : null;
    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'version_purge',
      bookId: version?.bookId ?? null,
      libraryId: bookRow?.libraryId ?? null,
    });
    if (!lock.ok) return c.json({ error: lock.reason } as never, 409 as never);
    try {
      const result = purgeBookVersion(deps.db, versionId, {
        userId: auth.userId,
        username: auth.username,
      });
      return c.json(result, 200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'Recycled version not found') {
        return c.json({ error: 'Recycled version not found' }, 404);
      }
      return c.json(
        {
          error: safeClientError(err, 'Purge failed', {
            logContext: 'recycle-bin-version-purge',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    } finally {
      lock.release();
    }
  });
}
