import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import {
  readSyncAuthorImageBytes,
  readSyncBookAlignmentBytes,
  readSyncBookCoverBytes,
  readSyncBookEbookBytes,
  SYNC_MAX_ALIGNMENT_BYTES,
  SYNC_MAX_EBOOK_BYTES,
  SYNC_MAX_IMAGE_BYTES,
  writeSyncAuthorImageBytes,
  writeSyncBookAlignmentBytes,
  writeSyncBookCoverBytes,
  writeSyncBookEbookBytes,
} from '../../services/user-data-sync-assets';
import type { AppDependencies, HonoEnv } from '../../types';
import { ErrorSchema } from '../schemas';

const getSyncBookCoverAssetRoute = createRoute({
  method: 'get',
  path: '/assets/book-cover/{bookId}',
  tags: ['User Data Sync'],
  summary: 'Download raw book cover asset bytes for server-to-server sync',
  security: [{ BearerAuth: [] }],
  request: { params: z.object({ bookId: z.string().min(1).max(128) }) },
  responses: {
    200: { description: 'Raw image bytes' },
    404: {
      description: 'Book cover not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const uploadSyncBookCoverAssetRoute = createRoute({
  method: 'post',
  path: '/assets/book-cover/{bookId}',
  tags: ['User Data Sync'],
  summary: 'Upload raw book cover asset bytes for server-to-server sync',
  security: [{ BearerAuth: [] }],
  request: { params: z.object({ bookId: z.string().min(1).max(128) }) },
  responses: {
    200: {
      description: 'Book cover asset saved',
      content: {
        'application/json': {
          schema: z.object({
            ok: z.boolean(),
            coverHash: z.string(),
            coverMime: z.string(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid image payload',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getSyncBookEbookAssetRoute = createRoute({
  method: 'get',
  path: '/assets/book-ebook/{bookId}',
  tags: ['User Data Sync'],
  summary: 'Download raw ebook bytes for server-to-server sync',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ bookId: z.string().min(1).max(128) }),
    query: z.object({
      ebookId: z.string().max(128).optional(),
      sha256: z.string().max(128).optional(),
    }),
  },
  responses: {
    200: { description: 'Raw EPUB bytes' },
    404: {
      description: 'Book ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const uploadSyncBookEbookAssetRoute = createRoute({
  method: 'post',
  path: '/assets/book-ebook/{bookId}',
  tags: ['User Data Sync'],
  summary: 'Upload raw companion EPUB bytes for server-to-server sync',
  security: [{ BearerAuth: [] }],
  request: { params: z.object({ bookId: z.string().min(1).max(128) }) },
  responses: {
    200: {
      description: 'Book ebook asset saved',
      content: {
        'application/json': {
          schema: z.object({
            ok: z.boolean(),
            sha256: z.string(),
            filename: z.string(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid EPUB payload',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getSyncBookEbookAlignmentAssetRoute = createRoute({
  method: 'get',
  path: '/assets/book-ebook-alignment/{bookId}',
  tags: ['User Data Sync'],
  summary: 'Download Whisper alignment JSON for server-to-server sync',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ bookId: z.string().min(1).max(128) }),
    query: z.object({
      ebookSha256: z.string().max(128).optional(),
      versionId: z.string().max(128).optional(),
    }),
  },
  responses: {
    200: { description: 'Raw alignment JSON bytes' },
    404: {
      description: 'Book ebook alignment not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const uploadSyncBookEbookAlignmentAssetRoute = createRoute({
  method: 'post',
  path: '/assets/book-ebook-alignment/{bookId}',
  tags: ['User Data Sync'],
  summary: 'Upload Whisper alignment JSON for server-to-server sync',
  security: [{ BearerAuth: [] }],
  request: { params: z.object({ bookId: z.string().min(1).max(128) }) },
  responses: {
    200: {
      description: 'Book ebook alignment asset saved',
      content: {
        'application/json': {
          schema: z.object({
            ok: z.boolean(),
            cueCount: z.number().int().nonnegative(),
            matchedRatio: z.number(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid alignment payload',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getSyncAuthorImageAssetRoute = createRoute({
  method: 'get',
  path: '/assets/author-image/{authorId}',
  tags: ['User Data Sync'],
  summary: 'Download raw author portrait asset bytes for server-to-server sync',
  security: [{ BearerAuth: [] }],
  request: { params: z.object({ authorId: z.string().min(1).max(128) }) },
  responses: {
    200: { description: 'Raw image bytes' },
    404: {
      description: 'Author image not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const uploadSyncAuthorImageAssetRoute = createRoute({
  method: 'post',
  path: '/assets/author-image/{authorId}',
  tags: ['User Data Sync'],
  summary: 'Upload raw author portrait asset bytes for server-to-server sync',
  security: [{ BearerAuth: [] }],
  request: { params: z.object({ authorId: z.string().min(1).max(128) }) },
  responses: {
    200: {
      description: 'Author image asset saved',
      content: {
        'application/json': {
          schema: z.object({
            ok: z.boolean(),
            imageHash: z.string(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid image payload',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Author not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerAssetSyncRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  // Binary asset sync routes (book covers & author portraits)
  router.openapi(getSyncBookCoverAssetRoute, (c) => {
    const { bookId } = c.req.valid('param');
    const asset = readSyncBookCoverBytes(deps, bookId);
    if (!asset) {
      return c.json({ error: 'Book cover not found' }, 404);
    }
    const headers: Record<string, string> = {
      'Content-Type': asset.mime,
      'X-Asset-Hash': asset.hash,
      'X-Asset-Mtime-Ms': String(asset.mtimeMs),
      'Cache-Control': 'no-store',
    };
    if (asset.coverUpdatedAt) {
      headers['X-Asset-Cover-Updated-At'] = asset.coverUpdatedAt;
    }
    return new Response(new Uint8Array(asset.bytes), {
      status: 200,
      headers,
    });
  });

  router.openapi(uploadSyncBookCoverAssetRoute, async (c) => {
    const { bookId } = c.req.valid('param');
    const rawMtime = c.req.header('x-asset-mtime-ms') ?? c.req.query('mtimeMs');
    const mtimeMs = rawMtime ? Number(rawMtime) : null;
    const rawCoverUpdatedAt = c.req.header('x-asset-cover-updated-at');
    const coverUpdatedAt =
      rawCoverUpdatedAt === undefined
        ? undefined
        : rawCoverUpdatedAt === '' || rawCoverUpdatedAt === 'null'
          ? null
          : rawCoverUpdatedAt;
    const mime = c.req.header('content-type') ?? null;
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > SYNC_MAX_IMAGE_BYTES) {
      return c.json({ error: 'Invalid image payload size' }, 400);
    }
    const written = await writeSyncBookCoverBytes(deps, bookId, buf, {
      mtimeMs: Number.isFinite(mtimeMs) ? mtimeMs : null,
      mime,
      coverUpdatedAt,
    });
    if (!written) {
      return c.json({ error: 'Book not found or invalid cover image' }, 404);
    }
    return c.json({ ok: true, ...written }, 200);
  });

  router.openapi(getSyncBookEbookAssetRoute, async (c) => {
    const { bookId } = c.req.valid('param');
    const { ebookId, sha256 } = c.req.valid('query');
    const asset = await readSyncBookEbookBytes(deps, bookId, { ebookId, sha256 });
    if (!asset) {
      return c.json({ error: 'Book ebook not found' }, 404);
    }
    const headers: Record<string, string> = {
      'Content-Type': asset.mime,
      'X-Asset-Ebook-Id': asset.ebookId,
      'X-Asset-Hash': asset.sha256,
      'X-Asset-Filename': encodeURIComponent(asset.filename),
      'X-Asset-Is-Primary': asset.isPrimary ? '1' : '0',
      'X-Asset-Updated-At': asset.updatedAt,
      'Cache-Control': 'no-store',
    };
    if (asset.label) headers['X-Asset-Label'] = encodeURIComponent(asset.label);
    return new Response(new Uint8Array(asset.bytes), { status: 200, headers });
  });

  router.openapi(uploadSyncBookEbookAssetRoute, async (c) => {
    const { bookId } = c.req.valid('param');
    const rawFilename = c.req.header('x-asset-filename');
    let filename: string | null = null;
    if (rawFilename) {
      try {
        filename = decodeURIComponent(rawFilename);
      } catch {
        filename = rawFilename;
      }
    }
    const rawLabel = c.req.header('x-asset-label');
    let label: string | null | undefined;
    if (rawLabel !== undefined) {
      try {
        label = decodeURIComponent(rawLabel);
      } catch {
        label = rawLabel;
      }
    }
    const rawIsPrimary = c.req.header('x-asset-is-primary');
    const isPrimary =
      rawIsPrimary === '1' || rawIsPrimary === 'true'
        ? true
        : rawIsPrimary === '0' || rawIsPrimary === 'false'
          ? false
          : undefined;
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > SYNC_MAX_EBOOK_BYTES) {
      return c.json({ error: 'Invalid ebook payload size' }, 400);
    }
    const written = await writeSyncBookEbookBytes(deps, bookId, buf, {
      filename,
      label,
      isPrimary,
    });
    if (!written) {
      return c.json({ error: 'Book not found or invalid ebook' }, 404);
    }
    return c.json({ ok: true, ...written }, 200);
  });

  router.openapi(getSyncBookEbookAlignmentAssetRoute, async (c) => {
    const { bookId } = c.req.valid('param');
    const { ebookSha256, versionId } = c.req.valid('query');
    const asset = await readSyncBookAlignmentBytes(deps, bookId, { ebookSha256, versionId });
    if (!asset) {
      return c.json({ error: 'Book ebook alignment not found' }, 404);
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Asset-Ebook-Sha256': asset.ebookSha256,
      'X-Asset-Version-Id': asset.versionId,
      'X-Asset-Updated-At': asset.updatedAt,
      'Cache-Control': 'no-store',
    };
    if (asset.whisperModel) headers['X-Asset-Whisper-Model'] = asset.whisperModel;
    if (asset.durationMs != null) headers['X-Asset-Duration-Ms'] = String(asset.durationMs);
    return new Response(new Uint8Array(asset.bytes), { status: 200, headers });
  });

  router.openapi(uploadSyncBookEbookAlignmentAssetRoute, async (c) => {
    const { bookId } = c.req.valid('param');
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > SYNC_MAX_ALIGNMENT_BYTES) {
      return c.json({ error: 'Invalid alignment payload size' }, 400);
    }
    const rawDur = c.req.header('x-asset-duration-ms');
    const durationMs = rawDur ? Number(rawDur) : null;
    const written = await writeSyncBookAlignmentBytes(deps, bookId, buf, {
      ebookSha256: c.req.header('x-asset-ebook-sha256') ?? null,
      versionId: c.req.header('x-asset-version-id') ?? null,
      whisperModel: c.req.header('x-asset-whisper-model') ?? null,
      durationMs: Number.isFinite(durationMs) ? durationMs : null,
      updatedAt: c.req.header('x-asset-updated-at') ?? null,
    });
    if (!written) {
      return c.json({ error: 'Book/ebook not found or invalid alignment JSON' }, 404);
    }
    return c.json({ ok: true, ...written }, 200);
  });

  router.openapi(getSyncAuthorImageAssetRoute, (c) => {
    const { authorId } = c.req.valid('param');
    const asset = readSyncAuthorImageBytes(deps, authorId);
    if (!asset) {
      return c.json({ error: 'Author image not found' }, 404);
    }
    return new Response(new Uint8Array(asset.bytes), {
      status: 200,
      headers: {
        'Content-Type': asset.mime,
        'X-Asset-Hash': asset.hash,
        'X-Asset-Mtime-Ms': String(asset.mtimeMs),
        'Cache-Control': 'no-store',
      },
    });
  });

  router.openapi(uploadSyncAuthorImageAssetRoute, async (c) => {
    const { authorId } = c.req.valid('param');
    const rawMtime = c.req.header('x-asset-mtime-ms') ?? c.req.query('mtimeMs');
    const mtimeMs = rawMtime ? Number(rawMtime) : null;
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > SYNC_MAX_IMAGE_BYTES) {
      return c.json({ error: 'Invalid image payload size' }, 400);
    }
    const written = writeSyncAuthorImageBytes(deps, authorId, buf, {
      mtimeMs: Number.isFinite(mtimeMs) ? mtimeMs : null,
    });
    if (!written) {
      return c.json({ error: 'Author not found or invalid portrait image' }, 404);
    }
    return c.json({ ok: true, ...written }, 200);
  });
}
