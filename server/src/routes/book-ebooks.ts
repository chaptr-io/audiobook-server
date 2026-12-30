import { existsSync, statSync } from 'node:fs';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { bookEbooks, type BookEbookRow, books } from '../db/schema';
import {
  deleteBookEbook,
  EBOOK_MIME_TYPE,
  MAX_EBOOK_BYTES,
  resolveBookEbookAbsPath,
  saveBookEbookBytes,
  validateEpubBuffer,
} from '../lib/ebook-files';
import { canAccessBook } from '../lib/permissions';
import { readStreamWithLimit } from '../lib/read-body';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import { recordActivity } from '../services/activity-log';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

export const BookEbookSummarySchema = z.object({
  bookId: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int().min(0),
  sha256: z.string(),
  storageKind: z.enum(['library', 'managed']),
  source: z.enum(['scan', 'upload', 'sync']),
  downloadUrl: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type SerializedBookEbook = z.infer<typeof BookEbookSummarySchema>;

export function serializeBookEbook(row: BookEbookRow): SerializedBookEbook {
  const versionToken = row.sha256.slice(0, 12);
  return {
    bookId: row.bookId,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    storageKind: row.storageKind,
    source: row.source,
    downloadUrl: `/api/books/${row.bookId}/ebook/file?v=${versionToken}`,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const BookIdParamSchema = z.object({ id: z.string().min(1) });

const getBookEbookRoute = createRoute({
  method: 'get',
  path: '/{id}/ebook',
  tags: ['Books'],
  summary: 'Get companion EPUB metadata for a book',
  request: { params: BookIdParamSchema },
  responses: {
    200: {
      description: 'Companion EPUB metadata',
      content: { 'application/json': { schema: BookEbookSummarySchema } },
    },
    404: {
      description: 'Book or companion EPUB not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookEbookFileRoute = createRoute({
  method: 'get',
  path: '/{id}/ebook/file',
  tags: ['Books'],
  summary: 'Download or stream companion EPUB bytes',
  request: {
    params: BookIdParamSchema,
    query: z.object({ v: z.string().optional() }),
  },
  responses: {
    200: {
      description: 'EPUB file bytes',
      content: { 'application/epub+zip': { schema: z.any() } },
    },
    304: { description: 'Not Modified' },
    404: {
      description: 'Book or companion EPUB not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const putBookEbookRoute = createRoute({
  method: 'put',
  path: '/{id}/ebook',
  tags: ['Books'],
  summary: 'Upload or replace companion EPUB for a book (admin only)',
  request: { params: BookIdParamSchema },
  responses: {
    200: {
      description: 'Uploaded companion EPUB metadata',
      content: {
        'application/json': {
          schema: z.object({
            ebook: BookEbookSummarySchema,
            fellBackToManaged: z.boolean(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid EPUB upload',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Conflicting mutation in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteBookEbookRoute = createRoute({
  method: 'delete',
  path: '/{id}/ebook',
  tags: ['Books'],
  summary: 'Remove companion EPUB from a book (admin only)',
  request: {
    params: BookIdParamSchema,
    query: z.object({
      deleteLibraryFile: z.enum(['true', 'false']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Companion EPUB removed',
      content: {
        'application/json': {
          schema: z.object({
            deleted: z.boolean(),
            fileDeleted: z.boolean(),
          }),
        },
      },
    },
    404: {
      description: 'Book or companion EPUB not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Conflicting mutation in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookEbookRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies): void {
  const requireAuth = createAuthMiddleware(deps);

  router.use('/:id/ebook', requireAuth);
  router.use('/:id/ebook/*', requireAuth);

  router.openapi(getBookEbookRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db.select().from(bookEbooks).where(eq(bookEbooks.bookId, id)).get();
    if (!ebook) {
      return c.json({ error: 'Companion EPUB not found' }, 404);
    }
    return c.json(serializeBookEbook(ebook), 200);
  });

  router.openapi(getBookEbookFileRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { v } = c.req.valid('query');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db.select().from(bookEbooks).where(eq(bookEbooks.bookId, id)).get();
    if (!ebook) {
      return c.json({ error: 'Companion EPUB not found' }, 404);
    }
    const absPath = resolveBookEbookAbsPath(deps.db, deps.config, book, ebook);
    if (!absPath || !existsSync(absPath)) {
      return c.json({ error: 'Companion EPUB file not found on disk' }, 404);
    }

    const etag = `"${ebook.sha256}"`;
    const ifNoneMatch = c.req.header('if-none-match');
    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === `W/${etag}`)) {
      return c.body(null, 304, { ETag: etag });
    }

    const st = statSync(absPath);
    const versionToken = ebook.sha256.slice(0, 12);
    const cacheControl =
      v && v === versionToken ? 'private, max-age=31536000, immutable' : 'private, no-cache';

    const safeDispositionName = ebook.filename.replace(/["\\\r\n]/g, '_');
    const file = Bun.file(absPath);
    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': ebook.mimeType || EBOOK_MIME_TYPE,
        'Content-Length': String(st.size),
        ETag: etag,
        'Cache-Control': cacheControl,
        'Content-Disposition': `inline; filename="${safeDispositionName}"`,
      },
    });
  });

  router.use('/:id/ebook', async (c, next) => {
    if (c.req.method === 'PUT' || c.req.method === 'DELETE') {
      return requireAdmin(c, next);
    }
    return next();
  });

  router.openapi(putBookEbookRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    let bytes: Uint8Array;
    let rawFilename: string | undefined;

    try {
      if (contentType.includes('multipart/form-data')) {
        const form = await c.req.formData();
        const fileEntry = form.get('file');
        if (!(fileEntry instanceof File)) {
          return c.json({ error: 'Missing "file" field in multipart upload.' }, 400);
        }
        rawFilename = fileEntry.name;
        if (fileEntry.size > MAX_EBOOK_BYTES) {
          return c.json(
            {
              error: `EPUB file exceeds the ${Math.round(MAX_EBOOK_BYTES / (1024 * 1024))} MB size limit.`,
            },
            400
          );
        }
        bytes = new Uint8Array(await fileEntry.arrayBuffer());
      } else {
        const stream = c.req.raw.body;
        if (!stream) {
          return c.json({ error: 'Request body is empty.' }, 400);
        }
        bytes = await readStreamWithLimit(stream, MAX_EBOOK_BYTES);
        rawFilename = c.req.header('x-ebook-filename') ?? undefined;
      }
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to read uploaded EPUB.' },
        400
      );
    }

    const validation = validateEpubBuffer(bytes);
    if (!validation.ok) {
      return c.json({ error: validation.error }, 400);
    }

    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'ebook_upload',
      bookId: book.id,
    });
    if (!lock.ok) {
      return c.json(
        { error: lock.reason || 'Another file operation is already running on this book.' },
        409
      );
    }

    try {
      const saved = saveBookEbookBytes(deps.db, deps.config, book, bytes, rawFilename, 'upload');
      recordActivity(deps.db, {
        category: 'book',
        action: 'ebook_uploaded',
        status: 'completed',
        summary: `Attached companion EPUB "${saved.ebook.filename}" to "${book.title}"`,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        targetType: 'book',
        targetId: book.id,
        targetLabel: book.title,
        details: {
          filename: saved.ebook.filename,
          sizeBytes: saved.ebook.sizeBytes,
          storageKind: saved.ebook.storageKind,
          fellBackToManaged: saved.fellBackToManaged,
        },
      });
      deps.events.emitLibraryUpdated('book_updated');
      return c.json(
        {
          ebook: serializeBookEbook(saved.ebook),
          fellBackToManaged: saved.fellBackToManaged,
        },
        200
      );
    } finally {
      lock.release();
    }
  });

  router.openapi(deleteBookEbookRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { deleteLibraryFile } = c.req.valid('query');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existing = deps.db.select().from(bookEbooks).where(eq(bookEbooks.bookId, id)).get();
    if (!existing) {
      return c.json({ error: 'Companion EPUB not found' }, 404);
    }

    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'ebook_delete',
      bookId: book.id,
    });
    if (!lock.ok) {
      return c.json(
        { error: lock.reason || 'Another file operation is already running on this book.' },
        409
      );
    }

    try {
      const result = deleteBookEbook(deps.db, deps.config, book, {
        deleteLibraryFile: deleteLibraryFile !== 'false',
      });
      recordActivity(deps.db, {
        category: 'book',
        action: 'ebook_deleted',
        status: 'completed',
        summary: `Removed companion EPUB "${existing.filename}" from "${book.title}"`,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        targetType: 'book',
        targetId: book.id,
        targetLabel: book.title,
        details: {
          filename: existing.filename,
          storageKind: existing.storageKind,
          fileDeleted: result.fileDeleted,
        },
      });
      deps.events.emitLibraryUpdated('book_updated');
      return c.json(result, 200);
    } finally {
      lock.release();
    }
  });
}
