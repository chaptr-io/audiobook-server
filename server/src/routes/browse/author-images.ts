import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq, isNull } from 'drizzle-orm';
import { authors, bookAuthors, books } from '../../db/schema';
import { fetchRemoteImage } from '../../lib/audible';
import { getOrCreateCoverThumbnail, invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { safeClientError } from '../../lib/error-response';
import { isNotModified } from '../../lib/etag';
import { extractAndResizeCover } from '../../lib/ffprobe';
import {
  imageExtFromMime,
  inspectImageBytes,
  inspectImageFile,
  inspectImageFileAsync,
} from '../../lib/image-info';
import { buildAccessibleBooksConditions, isContentRestricted } from '../../lib/permissions';
import { BodyTooLargeError, readStreamWithLimit } from '../../lib/read-body';
import { toCoverHashToken } from '../../lib/serializers';
import type { AppDependencies, HonoEnv } from '../../types';
import { ErrorSchema } from '../schemas';
import { idParam, MAX_AUTHOR_IMAGE_BYTES, resolveAuthorImageFullPath } from './shared';

const AUTHOR_MIME_CACHE_MAX = 1000;
const authorMimeCache = new Map<string, string>();

async function getCachedAuthorMime(
  fullPath: string,
  size: number,
  lastModified: number
): Promise<string> {
  const key = `${fullPath}:${size}:${Math.trunc(lastModified)}`;
  const cached = authorMimeCache.get(key);
  if (cached) return cached;
  const meta = await inspectImageFileAsync(fullPath);
  const mime = meta?.mimeType ?? 'image/jpeg';
  if (authorMimeCache.size >= AUTHOR_MIME_CACHE_MAX) {
    const oldest = authorMimeCache.keys().next().value;
    if (oldest !== undefined) authorMimeCache.delete(oldest);
  }
  authorMimeCache.set(key, mime);
  return mime;
}

const getAuthorImageRoute = createRoute({
  method: 'get',
  path: '/authors/{id}/image',
  tags: ['Browse'],
  summary: 'Get an author portrait image',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: z.object({
      v: z.string().max(128).optional(),
      size: z.enum(['full', 'thumb', 'small']).optional().default('full'),
    }),
  },
  responses: {
    200: { description: 'Author portrait image' },
    304: { description: 'Not Modified' },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Image not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const uploadAuthorImageRoute = createRoute({
  method: 'put',
  path: '/authors/{id}/image',
  tags: ['Browse'],
  summary: 'Upload or fetch an author portrait image (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: idParam },
  responses: {
    200: {
      description: 'Updated author portrait',
      content: {
        'application/json': {
          schema: z.object({
            imageUrl: z.string(),
            updatedAt: z.string().datetime(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid image or URL',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Author not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteAuthorImageRoute = createRoute({
  method: 'delete',
  path: '/authors/{id}/image',
  tags: ['Browse'],
  summary: 'Remove an author portrait image (admin only)',
  security: [{ BearerAuth: [] }],
  request: { params: idParam },
  responses: {
    200: {
      description: 'Deleted author portrait',
      content: {
        'application/json': {
          schema: z.object({
            deleted: z.boolean(),
            updatedAt: z.string().datetime(),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Author not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export async function saveAuthorPortraitBytes(
  coversDir: string,
  authorId: string,
  bytes: Uint8Array,
  ext: '.jpg' | '.png' | '.webp'
): Promise<{ relImagePath: string; imageHash: string | null }> {
  const tempPath = join(tmpdir(), `author-portrait-${authorId}-${Date.now()}${ext}`);
  try {
    writeFileSync(tempPath, bytes);
    const relImagePath = `authors/${authorId}.jpg`;
    const destPath = join(coversDir, relImagePath);
    const ok = await extractAndResizeCover(tempPath, destPath);
    if (!ok) {
      throw new Error('Uploaded file is not a valid image');
    }
    const meta = inspectImageFile(destPath);
    const imageHash = meta ? toCoverHashToken(meta.sha256) : null;
    return { relImagePath, imageHash };
  } finally {
    rmSync(tempPath, { force: true });
  }
}

export function registerAuthorImageRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.openapi(getAuthorImageRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { v, size } = c.req.valid('query');
    const author = deps.db.select().from(authors).where(eq(authors.id, id)).get();
    if (!author?.imagePath) {
      return c.json({ error: 'Author image not found' }, 404);
    }

    if (isContentRestricted(auth)) {
      const scope = buildAccessibleBooksConditions(auth);
      if (scope.impossible) {
        return c.json({ error: 'Author image not found' }, 404);
      }
      const accessibleBook = deps.db
        .select({ id: books.id })
        .from(bookAuthors)
        .innerJoin(
          books,
          and(
            eq(bookAuthors.bookId, books.id),
            isNull(books.missingAt),
            isNull(books.trashedAt),
            ...scope.conditions
          )
        )
        .where(eq(bookAuthors.authorId, id))
        .limit(1)
        .get();
      if (!accessibleBook) {
        return c.json({ error: 'Author image not found' }, 404);
      }
    }

    const fullPath = resolveAuthorImageFullPath(deps.config.coversDir, author.imagePath);
    if (!fullPath) {
      return c.json({ error: 'Author image not found' }, 404);
    }

    const imageFile = Bun.file(fullPath);
    if (!(await imageFile.exists())) {
      return c.json({ error: 'Author image file missing on disk' }, 404);
    }

    let servedFile = imageFile;
    let servedMime: string | null = null;

    if (size === 'thumb' || size === 'small') {
      const thumb = await getOrCreateCoverThumbnail(
        deps.config.coversDir,
        `author-${author.id}`,
        fullPath,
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
    const cacheControl =
      requestedVersion && requestedVersion === author.updatedAt
        ? 'private, max-age=3600'
        : 'private, no-cache';
    const etag = `"author-img-${size}-${author.id}-${servedFile.size}-${Math.trunc(servedFile.lastModified)}"`;

    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': cacheControl,
        },
      });
    }

    const finalMime =
      servedMime ?? (await getCachedAuthorMime(fullPath, servedFile.size, servedFile.lastModified));
    const headers: Record<string, string> = {
      'Content-Type': finalMime,
      ETag: etag,
      'Cache-Control': cacheControl,
    };

    return new Response(servedFile, { status: 200, headers });
  });

  router.openapi(uploadAuthorImageRoute, async (c) => {
    const { id } = c.req.valid('param');
    const author = deps.db.select().from(authors).where(eq(authors.id, id)).get();
    if (!author) {
      return c.json({ error: 'Author not found' }, 404);
    }

    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    let imageBytes: Uint8Array | null = null;
    let ext: '.jpg' | '.png' | '.webp' | null = null;

    if (contentType.includes('application/json')) {
      let rawUrl = '';
      try {
        const parsed = z
          .object({ imageUrl: z.string().trim().min(1) })
          .safeParse(await c.req.json());
        if (!parsed.success) {
          return c.json({ error: 'Provide an imageUrl string' }, 400);
        }
        rawUrl = parsed.data.imageUrl;
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
      try {
        const downloaded = await fetchRemoteImage(rawUrl, deps.fetchFn);
        imageBytes = downloaded.bytes;
        ext = downloaded.ext;
      } catch (err) {
        return c.json(
          {
            error: safeClientError(err, 'Failed to fetch author image', {
              logContext: 'author-image-fetch',
              nodeEnv: deps.config.NODE_ENV,
            }),
          },
          400
        );
      }
    } else if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const fileEntry = form.get('file');
      if (!fileEntry || typeof fileEntry === 'string') {
        return c.json({ error: 'Multipart form must include a "file" image field' }, 400);
      }
      if (fileEntry.size > MAX_AUTHOR_IMAGE_BYTES) {
        return c.json({ error: 'Author image must be between 1 byte and 15 MB' }, 400);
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
              'Unsupported Content-Type (use image/jpeg, image/png, image/webp, multipart/form-data, or application/json)',
          },
          400
        );
      }
      const contentLength = Number.parseInt(c.req.header('content-length') ?? '', 10);
      if (Number.isFinite(contentLength) && contentLength > MAX_AUTHOR_IMAGE_BYTES) {
        return c.json({ error: 'Author image must be between 1 byte and 15 MB' }, 400);
      }
      try {
        imageBytes = await readStreamWithLimit(c.req.raw.body, MAX_AUTHOR_IMAGE_BYTES);
      } catch (err) {
        if (err instanceof BodyTooLargeError) {
          return c.json({ error: 'Author image must be between 1 byte and 15 MB' }, 400);
        }
        throw err;
      }
    }

    if (
      !imageBytes ||
      imageBytes.byteLength === 0 ||
      imageBytes.byteLength > MAX_AUTHOR_IMAGE_BYTES
    ) {
      return c.json({ error: 'Author image must be between 1 byte and 15 MB' }, 400);
    }

    try {
      const { relImagePath, imageHash } = await saveAuthorPortraitBytes(
        deps.config.coversDir,
        author.id,
        imageBytes,
        ext
      );
      if (author.imagePath && author.imagePath !== relImagePath) {
        const oldFullPath = resolveAuthorImageFullPath(deps.config.coversDir, author.imagePath);
        if (oldFullPath) {
          try {
            rmSync(oldFullPath, { force: true });
          } catch {
            // ignore cleanup errors
          }
        }
      }
      invalidateCoverThumbnail(deps.config.coversDir, `author-${author.id}`);
      const nowIso = new Date().toISOString();
      deps.db
        .update(authors)
        .set({ imagePath: relImagePath, imageHash, updatedAt: nowIso })
        .where(eq(authors.id, author.id))
        .run();

      deps.events.emitLibraryUpdated('entity_updated');
      return c.json({ imageUrl: `/api/authors/${author.id}/image`, updatedAt: nowIso }, 200);
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Failed to save author image', {
            logContext: 'author-image-save',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    }
  });

  router.openapi(deleteAuthorImageRoute, (c) => {
    const { id } = c.req.valid('param');
    const author = deps.db.select().from(authors).where(eq(authors.id, id)).get();
    if (!author) {
      return c.json({ error: 'Author not found' }, 404);
    }

    if (author.imagePath) {
      const fullPath = resolveAuthorImageFullPath(deps.config.coversDir, author.imagePath);
      if (fullPath) {
        rmSync(fullPath, { force: true });
      }
    }
    invalidateCoverThumbnail(deps.config.coversDir, `author-${author.id}`);

    const nowIso = new Date().toISOString();
    deps.db
      .update(authors)
      .set({ imagePath: null, imageHash: null, updatedAt: nowIso })
      .where(eq(authors.id, author.id))
      .run();

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json({ deleted: true, updatedAt: nowIso }, 200);
  });
}
