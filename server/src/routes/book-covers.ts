import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { eq, inArray } from 'drizzle-orm';
import { books } from '../db/schema';
import { getBookHistoryEnabled } from '../lib/app-settings';
import { fetchRemoteImage } from '../lib/audible';
import { archiveBookCover } from '../lib/cover-history';
import { searchCoverImages } from '../lib/cover-image-search';
import { extractCoverPaletteFromFile, serializeCoverPalette } from '../lib/cover-palette';
import { getOrCreateCoverThumbnail, invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { safeClientError } from '../lib/error-response';
import { extractAndResizeCover } from '../lib/ffprobe';
import { imageExtFromMime, inspectImageBytes, inspectImageFile } from '../lib/image-info';
import { resolveCoverPath } from '../lib/path-safety';
import { canAccessBook } from '../lib/permissions';
import { BodyTooLargeError, readStreamWithLimit } from '../lib/read-body';
import { buildBookCoverUrl, getBookCoverVersionToken, toCoverHashToken } from '../lib/serializers';
import {
  computeSeriesCollageCacheKey,
  getOrCreateSeriesCollageThumbnail,
  type SeriesCollageSource,
} from '../lib/series-cover-thumbs';
import { writeSidecarCover } from '../lib/sidecar';
import { requireAdmin } from '../middleware/auth';
import { recordBookDiff } from '../services/book-history';
import { getBookRootDir } from '../services/libraries';
import type { AppDependencies, HonoEnv } from '../types';
import { CoverAmbientPaletteSchema, ErrorSchema } from './schemas';

const MAX_COVER_BYTES = 15 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const getSeriesCollageRoute = createRoute({
  method: 'get',
  path: '/series-collage',
  tags: ['Books'],
  summary: 'Get cached composite 2-4 book series cover collage thumbnail (WebP/JPEG)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      ids: z.string().min(1).max(200),
      size: z.enum(['thumb', 'medium', 'small']).optional().default('thumb'),
      v: z.string().max(128).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Composite collage image bytes',
      content: {
        'image/webp': { schema: z.string() },
        'image/jpeg': { schema: z.string() },
      },
    },
    304: {
      description: 'Not Modified',
    },
    400: {
      description: 'Invalid book IDs',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'One or more covers not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getCoverRoute = createRoute({
  method: 'get',
  path: '/{id}/cover',
  tags: ['Books'],
  summary: 'Get cached cover art image (full resolution or 500x500 WebP thumbnail) for a book',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      size: z.enum(['full', 'thumb', 'small']).optional().default('full'),
      v: z.string().max(128).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Cover image bytes',
      content: {
        'image/jpeg': { schema: z.string() },
        'image/webp': { schema: z.string() },
        'image/png': { schema: z.string() },
      },
    },
    304: {
      description: 'Not Modified',
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Cover not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const importCoverFromUrlRoute = createRoute({
  method: 'post',
  path: '/{id}/cover/from-url',
  tags: ['Books'],
  summary: 'Fetch and save a book cover from a remote HTTPS/HTTP image URL (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: {
        'application/json': {
          schema: z.object({
            url: z.string().trim().url().max(2000),
            writeSidecar: z.boolean().optional().default(true),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Cover fetched and saved',
      content: {
        'application/json': {
          schema: z.object({
            coverUrl: z.string(),
            coverPalette: CoverAmbientPaletteSchema.nullable().optional(),
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid URL or image',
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Failed to download remote cover image',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const uploadCoverRoute = createRoute({
  method: 'put',
  path: '/{id}/cover',
  tags: ['Books'],
  summary:
    'Upload cover image (JPEG/PNG/WebP via multipart form "file" or raw body) and write sidecar cover alongside book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      writeSidecar: z.enum(['true', 'false']).optional().default('true'),
    }),
  },
  responses: {
    200: {
      description: 'Cover updated',
      content: {
        'application/json': {
          schema: z.object({
            coverUrl: z.string(),
            coverPalette: CoverAmbientPaletteSchema.nullable().optional(),
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid or unsupported image',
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const searchCoverImagesRoute = createRoute({
  method: 'get',
  path: '/cover-search',
  tags: ['Books'],
  summary: 'Search web images for book cover art (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [requireAdmin] as const,
  request: {
    query: z.object({
      q: z.string().trim().min(1).max(300),
    }),
  },
  responses: {
    200: {
      description: 'Web image search results',
      content: {
        'application/json': {
          schema: z.object({
            results: z.array(
              z.object({
                title: z.string(),
                imageUrl: z.string(),
                thumbnailUrl: z.string(),
                width: z.number().nullable(),
                height: z.number().nullable(),
                sourceUrl: z.string().nullable(),
              })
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
    502: {
      description: 'Upstream image search failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookCoverRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies): void {
  router.openapi(searchCoverImagesRoute, async (c) => {
    const { q } = c.req.valid('query');
    try {
      const response = await searchCoverImages(q, { signal: c.req.raw.signal });
      return c.json(response, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Image search failed', {
            logContext: 'cover-image-search',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }
  });

  router.openapi(getSeriesCollageRoute, async (c) => {
    const auth = c.get('auth');
    const { ids: rawIds, size, v } = c.req.valid('query');
    const requestedIds = rawIds
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);

    if (
      requestedIds.length < 2 ||
      requestedIds.length > 4 ||
      !requestedIds.every((id) => UUID_RE.test(id))
    ) {
      return c.json({ error: 'ids must contain 2 to 4 valid book UUIDs' }, 400);
    }

    const foundBooks = deps.db.select().from(books).where(inArray(books.id, requestedIds)).all();
    const bookById = new Map(foundBooks.map((b) => [b.id, b]));

    const sources: SeriesCollageSource[] = [];
    for (const id of requestedIds) {
      const book = bookById.get(id);
      if (!book || !canAccessBook(auth, book) || !book.coverPath) {
        return c.json({ error: 'Cover not found' }, 404);
      }
      const sourceAbsPath = resolveCoverPath(deps.config.coversDir, book.coverPath);
      if (!sourceAbsPath || !(await Bun.file(sourceAbsPath).exists())) {
        return c.json({ error: 'Cover file missing on disk' }, 404);
      }
      sources.push({
        bookId: book.id,
        sourceAbsPath,
        versionToken: getBookCoverVersionToken(book) ?? '0',
      });
    }

    const collage = await getOrCreateSeriesCollageThumbnail(deps.config.coversDir, sources, size);
    if (!collage) {
      return c.json({ error: 'Failed to generate series collage' }, 404);
    }

    const collageFile = Bun.file(collage.path);
    if (!(await collageFile.exists())) {
      return c.json({ error: 'Collage file missing on disk' }, 404);
    }

    const cacheKey = computeSeriesCollageCacheKey(sources, size);
    const requestedVersion = v?.trim() || null;
    const cacheControl = requestedVersion
      ? 'private, max-age=31536000, immutable'
      : 'private, max-age=3600';

    const etag = `"collage-${size}-${cacheKey}-${collageFile.size}"`;
    const headers: Record<string, string> = {
      'Content-Type': collage.mimeType,
      ETag: etag,
      'Cache-Control': cacheControl,
    };

    if (c.req.header('if-none-match') === etag) {
      return new Response(null, { status: 304, headers });
    }

    return new Response(collageFile, { status: 200, headers });
  });

  router.openapi(getCoverRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { size, v } = c.req.valid('query');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book) || !book.coverPath) {
      return c.json({ error: 'Cover not found' }, 404);
    }

    const fullCoverPath = resolveCoverPath(deps.config.coversDir, book.coverPath);
    if (!fullCoverPath) {
      return c.json({ error: 'Cover not found' }, 404);
    }
    const fullCoverFile = Bun.file(fullCoverPath);
    if (!(await fullCoverFile.exists())) {
      return c.json({ error: 'Cover file missing on disk' }, 404);
    }

    let servedFile = fullCoverFile;
    let servedMime = book.coverMime ?? 'image/jpeg';

    if (size === 'thumb' || size === 'small') {
      const thumb = await getOrCreateCoverThumbnail(
        deps.config.coversDir,
        book.id,
        fullCoverPath,
        size
      );
      if (thumb) {
        const thumbFile = Bun.file(thumb.path);
        if (await thumbFile.exists()) {
          servedFile = thumbFile;
          servedMime = thumb.mimeType;
        }
      }
    }

    const requestedVersion = v?.trim() || null;
    const expectedToken = getBookCoverVersionToken(book);
    let cacheControl = 'private, no-cache';
    if (requestedVersion) {
      if (book.coverHash && requestedVersion === book.coverHash) {
        cacheControl = 'private, max-age=31536000, immutable';
      } else if (!book.coverHash && expectedToken && requestedVersion === expectedToken) {
        cacheControl = 'private, max-age=3600';
      }
    }

    const etag = book.coverHash
      ? `"cover-${size}-${book.id}-${book.coverHash}-${servedFile.size}-${Math.trunc(servedFile.lastModified)}"`
      : `"cover-${size}-${book.id}-${servedFile.size}-${Math.trunc(servedFile.lastModified)}"`;
    const headers: Record<string, string> = {
      'Content-Type': servedMime,
      ETag: etag,
      'Cache-Control': cacheControl,
    };

    if (c.req.header('if-none-match') === etag) {
      return new Response(null, { status: 304, headers });
    }

    return new Response(servedFile, { status: 200, headers });
  });

  router.use('/:id/cover', async (c, next) => {
    if (c.req.method === 'PUT') {
      return requireAdmin(c, next);
    }
    return next();
  });

  router.openapi(uploadCoverRoute, async (c) => {
    const { id } = c.req.valid('param');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const contentType = c.req.header('content-type') ?? '';
    let imageBytes: Uint8Array | null = null;
    let ext: '.jpg' | '.png' | '.webp' | null = null;

    if (contentType.toLowerCase().includes('multipart/form-data')) {
      const form = await c.req.formData();
      const fileEntry = form.get('file');
      if (!fileEntry || typeof fileEntry === 'string') {
        return c.json({ error: 'Multipart form must include a "file" image field' }, 400);
      }
      if (fileEntry.size > MAX_COVER_BYTES) {
        return c.json({ error: 'Cover image must be between 1 byte and 15 MB' }, 400);
      }
      imageBytes = new Uint8Array(await fileEntry.arrayBuffer());
      ext = imageExtFromMime(fileEntry.type);
      if (!ext) {
        const rawMime = fileEntry.type.split(';')[0]?.trim().toLowerCase() ?? '';
        if (!rawMime || rawMime === 'application/octet-stream') {
          const detected = inspectImageBytes(imageBytes);
          ext = detected.mimeType ? imageExtFromMime(detected.mimeType) : null;
        }
      }
      if (!ext) {
        return c.json({ error: 'Unsupported image type (use JPEG, PNG, or WebP)' }, 400);
      }
    } else {
      ext = imageExtFromMime(contentType);
      if (!ext) {
        return c.json(
          {
            error:
              'Unsupported Content-Type (use image/jpeg, image/png, image/webp, or multipart/form-data)',
          },
          400
        );
      }
      const contentLength = Number.parseInt(c.req.header('content-length') ?? '', 10);
      if (Number.isFinite(contentLength) && contentLength > MAX_COVER_BYTES) {
        return c.json({ error: 'Cover image must be between 1 byte and 15 MB' }, 400);
      }
      try {
        imageBytes = await readStreamWithLimit(c.req.raw.body, MAX_COVER_BYTES);
      } catch (err) {
        if (err instanceof BodyTooLargeError) {
          return c.json({ error: 'Cover image must be between 1 byte and 15 MB' }, 400);
        }
        throw err;
      }
    }

    if (!imageBytes || imageBytes.byteLength === 0 || imageBytes.byteLength > MAX_COVER_BYTES) {
      return c.json({ error: 'Cover image must be between 1 byte and 15 MB' }, 400);
    }

    const tempPath = join(tmpdir(), `cover-upload-${book.id}-${Date.now()}${ext}`);
    try {
      writeFileSync(tempPath, imageBytes);

      const historyEnabled = getBookHistoryEnabled(deps.db);
      if (historyEnabled) {
        archiveBookCover(deps.config.coversDir, book.id, book.coverPath, book.coverHash);
      }

      const coverFilename = `${book.id}.jpg`;
      const cachedDestPath = join(deps.config.coversDir, coverFilename);
      const ok = await extractAndResizeCover(tempPath, cachedDestPath);
      if (!ok) {
        return c.json({ error: 'Uploaded file is not a valid image' }, 400);
      }

      const bookRootDir = getBookRootDir(deps.db, deps.config, book);
      const sidecarWritten =
        writeSidecarCover(bookRootDir, book.relativePath, ext, imageBytes, cachedDestPath) !== null;

      const cachedMeta = inspectImageFile(cachedDestPath);
      const coverHash = toCoverHashToken(cachedMeta?.sha256);
      const coverPalette = await extractCoverPaletteFromFile(cachedDestPath);
      const coverPaletteJson = coverPalette ? serializeCoverPalette(coverPalette) : null;
      if (historyEnabled) {
        archiveBookCover(deps.config.coversDir, book.id, coverFilename, coverHash);
      }
      const updatedAt = new Date().toISOString();
      invalidateCoverThumbnail(deps.config.coversDir, book.id);
      void getOrCreateCoverThumbnail(deps.config.coversDir, book.id, cachedDestPath).catch(
        () => {}
      );
      deps.db
        .update(books)
        .set({
          coverPath: coverFilename,
          coverMime: cachedMeta?.mimeType ?? 'image/jpeg',
          coverHash,
          coverPaletteJson,
          coverUpdatedAt: updatedAt,
          updatedAt,
        })
        .where(eq(books.id, book.id))
        .run();

      const updatedCoverBook = deps.db.select().from(books).where(eq(books.id, book.id)).get();
      if (updatedCoverBook) {
        const coverAuth = c.get('auth');
        recordBookDiff(deps.db, {
          before: book,
          after: updatedCoverBook,
          action: 'cover_update',
          source: 'manual',
          summary: sidecarWritten
            ? 'Uploaded cover image (saved to book folder)'
            : 'Uploaded cover image',
          actor: { userId: coverAuth.userId, username: coverAuth.username },
          recordIfEmpty: true,
        });
      }

      deps.events.emitLibraryUpdated('cover_updated', book.id);

      return c.json(
        {
          coverUrl: buildBookCoverUrl(book.id, coverFilename, coverHash, updatedAt)!,
          coverPalette,
          sidecarWritten,
        },
        200
      );
    } finally {
      rmSync(tempPath, { force: true });
    }
  });

  router.use('/:id/cover/from-url', requireAdmin);

  router.openapi(importCoverFromUrlRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { url } = c.req.valid('json');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    let imageBytes: Uint8Array;
    let ext: '.jpg' | '.png' | '.webp';
    try {
      const downloaded = await fetchRemoteImage(url, deps.fetchFn ?? fetch);
      imageBytes = downloaded.bytes;
      ext = downloaded.ext;
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Failed to download cover image', {
            logContext: 'book-cover-from-url',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }

    const tempPath = join(tmpdir(), `cover-url-${book.id}-${Date.now()}${ext}`);
    try {
      writeFileSync(tempPath, imageBytes);

      const historyEnabled = getBookHistoryEnabled(deps.db);
      if (historyEnabled) {
        archiveBookCover(deps.config.coversDir, book.id, book.coverPath, book.coverHash);
      }

      const coverFilename = `${book.id}.jpg`;
      const cachedDestPath = join(deps.config.coversDir, coverFilename);
      const ok = await extractAndResizeCover(tempPath, cachedDestPath);
      if (!ok) {
        return c.json({ error: 'Downloaded file is not a valid image' }, 400);
      }

      const bookRootDir = getBookRootDir(deps.db, deps.config, book);
      const sidecarWritten =
        writeSidecarCover(bookRootDir, book.relativePath, ext, imageBytes, cachedDestPath) !== null;

      const cachedMeta = inspectImageFile(cachedDestPath);
      const coverHash = toCoverHashToken(cachedMeta?.sha256);
      const coverPalette = await extractCoverPaletteFromFile(cachedDestPath);
      const coverPaletteJson = coverPalette ? serializeCoverPalette(coverPalette) : null;
      if (historyEnabled) {
        archiveBookCover(deps.config.coversDir, book.id, coverFilename, coverHash);
      }
      const updatedAt = new Date().toISOString();
      invalidateCoverThumbnail(deps.config.coversDir, book.id);
      void getOrCreateCoverThumbnail(deps.config.coversDir, book.id, cachedDestPath).catch(
        () => {}
      );
      deps.db
        .update(books)
        .set({
          coverPath: coverFilename,
          coverMime: cachedMeta?.mimeType ?? 'image/jpeg',
          coverHash,
          coverPaletteJson,
          coverUpdatedAt: updatedAt,
          updatedAt,
        })
        .where(eq(books.id, book.id))
        .run();

      const updatedCoverBook = deps.db.select().from(books).where(eq(books.id, book.id)).get();
      if (updatedCoverBook) {
        const coverAuth = c.get('auth');
        recordBookDiff(deps.db, {
          before: book,
          after: updatedCoverBook,
          action: 'cover_update',
          source: 'manual',
          summary: sidecarWritten
            ? 'Imported cover image from URL (saved to book folder)'
            : 'Imported cover image from URL',
          actor: { userId: coverAuth.userId, username: coverAuth.username },
          recordIfEmpty: true,
        });
      }

      deps.events.emitLibraryUpdated('cover_updated', book.id);

      return c.json(
        {
          coverUrl: buildBookCoverUrl(book.id, coverFilename, coverHash, updatedAt)!,
          coverPalette,
          sidecarWritten,
        },
        200
      );
    } finally {
      rmSync(tempPath, { force: true });
    }
  });
}
