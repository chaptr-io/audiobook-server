import { existsSync } from 'node:fs';
import { readFile, stat, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  bookEbookAlignments,
  type BookEbookAlignmentRow,
  bookEbooks,
  type BookEbookRow,
  books,
  readingProgress,
  type ReadingProgressRow,
  tracks,
} from '../db/schema';
import { getEbookAlignEstimates } from '../lib/ebook-align-benchmarks';
import {
  ALIGNMENT_SIDECAR_FILENAME,
  deleteBookEbook,
  EBOOK_MIME_TYPE,
  listBookEbooks,
  MAX_EBOOK_BYTES,
  resolveBookEbookAbsPath,
  resolveBookFolderDirForSidecar,
  saveBookEbookBytesAsync,
  updateBookEbookMetadata,
} from '../lib/ebook-files';
import { detectEbookFormat, isEpubFormat, validateEbookBuffer } from '../lib/ebook-formats';
import { isRealPathInsideAnyRoot } from '../lib/path-safety';
import { canAccessBook, canUserDownload } from '../lib/permissions';
import { buildContentDisposition } from '../lib/range';
import { BodyTooLargeError, readStreamWithLimit } from '../lib/read-body';
import { requireAdmin } from '../middleware/auth';
import { recordActivity } from '../services/activity-log';
import { listBookVersions, pickBookVersion } from '../services/book-versions';
import { resolveAlignmentAbsPath } from '../services/ebook-aligner';
import { getBookRootDir } from '../services/libraries';
import type { AppDependencies, HonoEnv } from '../types';
import { serializeReadingProgress } from './reading-progress';
import {
  BookEbookSummarySchema,
  ErrorSchema,
  type SerializedBookEbook,
  type SerializedBookEbookAlignmentSummary,
} from './schemas';

export {
  BookEbookSummarySchema,
  type SerializedBookEbook,
  type SerializedBookEbookAlignmentSummary,
};

export function serializeBookEbookAlignment(
  row: BookEbookAlignmentRow
): SerializedBookEbookAlignmentSummary {
  return {
    ebookId: row.ebookId,
    versionId: row.versionId,
    ebookSha256: row.ebookSha256,
    status: row.status,
    cueCount: row.cueCount,
    matchedRatio: row.matchedRatio,
    whisperModel: row.whisperModel ?? null,
    durationMs: row.durationMs ?? null,
    updatedAt: row.updatedAt,
  };
}

export function serializeBookEbook(
  row: BookEbookRow,
  alignment?: BookEbookAlignmentRow | null,
  readingProgressRow?: ReadingProgressRow | null
): SerializedBookEbook {
  const versionToken = row.sha256.slice(0, 12);
  const format = detectEbookFormat({ filename: row.filename, mimeType: row.mimeType });
  return {
    id: row.id,
    bookId: row.bookId,
    label: row.label ?? null,
    isPrimary: Boolean(row.isPrimary),
    filename: row.filename,
    mimeType: row.mimeType,
    format,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    storageKind: row.storageKind,
    source: row.source,
    downloadUrl: `/api/books/${row.bookId}/ebooks/${row.id}/file?v=${versionToken}`,
    alignment:
      alignment && alignment.ebookId === row.id && alignment.ebookSha256 === row.sha256
        ? serializeBookEbookAlignment(alignment)
        : null,
    readingProgress: readingProgressRow ? serializeReadingProgress(readingProgressRow) : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function loadSerializedBookEbooks(
  db: AppDependencies['db'],
  bookId: string,
  userId: string,
  activeVersionId?: string | null
): SerializedBookEbook[] {
  const ebookRows = listBookEbooks(db, bookId);
  if (ebookRows.length === 0) return [];

  const readyAlignments = db
    .select()
    .from(bookEbookAlignments)
    .where(and(eq(bookEbookAlignments.bookId, bookId), eq(bookEbookAlignments.status, 'ready')))
    .orderBy(desc(bookEbookAlignments.updatedAt))
    .all();

  const alignmentByEbookId = new Map<string, BookEbookAlignmentRow>();
  for (const row of readyAlignments) {
    const existing = alignmentByEbookId.get(row.ebookId);
    if (!existing) {
      alignmentByEbookId.set(row.ebookId, row);
    } else if (
      activeVersionId &&
      row.versionId === activeVersionId &&
      existing.versionId !== activeVersionId
    ) {
      alignmentByEbookId.set(row.ebookId, row);
    }
  }

  const rpRows = db
    .select()
    .from(readingProgress)
    .where(and(eq(readingProgress.userId, userId), eq(readingProgress.bookId, bookId)))
    .all();
  const rpByEbookId = new Map(rpRows.map((r) => [r.ebookId, r]));

  return ebookRows.map((eb) =>
    serializeBookEbook(eb, alignmentByEbookId.get(eb.id) ?? null, rpByEbookId.get(eb.id) ?? null)
  );
}

const BookIdParamSchema = z.object({ id: z.string().min(1) });
const BookEbookParamSchema = z.object({
  id: z.string().min(1),
  ebookId: z.string().min(1),
});

const listBookEbooksRoute = createRoute({
  method: 'get',
  path: '/{id}/ebooks',
  tags: ['Books'],
  summary: 'List all ebooks attached to a book',
  request: { params: BookIdParamSchema },
  responses: {
    200: {
      description: 'Attached ebooks list',
      content: {
        'application/json': {
          schema: z.object({
            ebooks: z.array(BookEbookSummarySchema),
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

const createBookEbookRoute = createRoute({
  method: 'post',
  path: '/{id}/ebooks',
  tags: ['Books'],
  summary: 'Upload and attach an ebook file to a book (admin only)',
  request: { params: BookIdParamSchema },
  responses: {
    200: {
      description: 'Uploaded ebook metadata and full updated ebook list',
      content: {
        'application/json': {
          schema: z.object({
            ebook: BookEbookSummarySchema,
            ebooks: z.array(BookEbookSummarySchema),
            fellBackToManaged: z.boolean(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid ebook upload',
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
    413: {
      description: 'Ebook file exceeds size limit',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookEbookRoute = createRoute({
  method: 'get',
  path: '/{id}/ebooks/{ebookId}',
  tags: ['Books'],
  summary: 'Get metadata for a specific ebook attached to a book',
  request: { params: BookEbookParamSchema },
  responses: {
    200: {
      description: 'Ebook metadata',
      content: { 'application/json': { schema: BookEbookSummarySchema } },
    },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateBookEbookRoute = createRoute({
  method: 'patch',
  path: '/{id}/ebooks/{ebookId}',
  tags: ['Books'],
  summary: 'Update an attached ebook label or promote it to primary (admin only)',
  request: {
    params: BookEbookParamSchema,
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            label: z.string().max(120).nullable().optional(),
            isPrimary: z.boolean().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated ebook metadata and full updated ebook list',
      content: {
        'application/json': {
          schema: z.object({
            ebook: BookEbookSummarySchema,
            ebooks: z.array(BookEbookSummarySchema),
          }),
        },
      },
    },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookEbookFileRoute = createRoute({
  method: 'get',
  path: '/{id}/ebooks/{ebookId}/file',
  tags: ['Books'],
  summary: 'Download or stream bytes for a specific attached ebook',
  request: {
    params: BookEbookParamSchema,
    query: z.object({
      v: z.string().optional(),
      download: z.enum(['1', 'true']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Ebook file bytes',
      content: { 'application/octet-stream': { schema: z.any() } },
    },
    304: { description: 'Not Modified' },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteBookEbookRoute = createRoute({
  method: 'delete',
  path: '/{id}/ebooks/{ebookId}',
  tags: ['Books'],
  summary: 'Remove a specific attached ebook from a book (admin only)',
  request: {
    params: BookEbookParamSchema,
    query: z.object({
      deleteLibraryFile: z.enum(['true', 'false']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Ebook removed',
      content: {
        'application/json': {
          schema: z.object({
            deleted: z.boolean(),
            fileDeleted: z.boolean(),
            newPrimaryEbookId: z.string().nullable(),
            ebooks: z.array(BookEbookSummarySchema),
          }),
        },
      },
    },
    400: {
      description: 'Cannot remove sole ebook from an ebook-only book',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Conflicting mutation in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const EbookAlignBucketEstimateSchema = z.object({
  estimatedSec: z.number().int().min(1),
  speedX: z.number().positive(),
  sampleCount: z.number().int().min(1),
});

const getBookEbookAlignEstimatesRoute = createRoute({
  method: 'get',
  path: '/{id}/ebooks/{ebookId}/align-estimates',
  tags: ['Books'],
  summary: 'Get hardware-adaptive Whisper alignment time estimates for an ebook (admin only)',
  request: {
    params: BookEbookParamSchema,
    query: z.object({
      versionId: z.string().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Per-(mode, model) alignment duration estimates learned from past jobs',
      content: {
        'application/json': {
          schema: z.object({
            totalAudioSec: z.number().min(0),
            estimates: z.object({
              fast: z.object({
                tiny: EbookAlignBucketEstimateSchema.nullable(),
                base: EbookAlignBucketEstimateSchema.nullable(),
              }),
              full: z.object({
                tiny: EbookAlignBucketEstimateSchema.nullable(),
                base: EbookAlignBucketEstimateSchema.nullable(),
              }),
            }),
          }),
        },
      },
    },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const alignBookEbookRoute = createRoute({
  method: 'post',
  path: '/{id}/ebooks/{ebookId}/align',
  tags: ['Books'],
  summary: 'Start background Whisper forced alignment for a specific EPUB (admin only)',
  request: {
    params: BookEbookParamSchema,
    body: {
      required: false,
      content: {
        'application/json': {
          schema: z.object({
            versionId: z.string().nullable().optional(),
            mode: z.enum(['fast', 'full']).optional(),
            model: z.enum(['tiny', 'base']).optional(),
          }),
        },
      },
    },
  },
  responses: {
    202: {
      description: 'Alignment batch job started',
      content: {
        'application/json': {
          schema: z.object({ jobId: z.string(), status: z.string() }),
        },
      },
    },
    400: {
      description: 'Non-EPUB ebook, missing audio tracks, or Whisper configuration error',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookEbookAlignmentRoute = createRoute({
  method: 'get',
  path: '/{id}/ebooks/{ebookId}/alignment',
  tags: ['Books'],
  summary: 'Fetch sentence-level alignment map JSON for a specific EPUB',
  request: {
    params: BookEbookParamSchema,
    query: z.object({
      versionId: z.string().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Alignment map JSON',
      content: { 'application/json': { schema: z.any() } },
    },
    304: { description: 'Not Modified' },
    404: {
      description: 'Alignment not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteBookEbookAlignmentRoute = createRoute({
  method: 'delete',
  path: '/{id}/ebooks/{ebookId}/alignment',
  tags: ['Books'],
  summary: 'Delete cached alignment data for a specific ebook (admin only)',
  request: {
    params: BookEbookParamSchema,
    query: z.object({
      versionId: z.string().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Alignment deleted',
      content: { 'application/json': { schema: z.object({ deleted: z.boolean() }) } },
    },
    404: {
      description: 'Book or ebook not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Conflicting mutation in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookEbookRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies): void {
  router.use('/:id/ebooks', async (c, next) => {
    if (c.req.method === 'POST') {
      return requireAdmin(c, next);
    }
    return next();
  });

  router.use('/:id/ebooks/:ebookId', async (c, next) => {
    if (c.req.method === 'PATCH' || c.req.method === 'DELETE') {
      return requireAdmin(c, next);
    }
    return next();
  });

  router.use('/:id/ebooks/:ebookId/align', requireAdmin);
  router.use('/:id/ebooks/:ebookId/align-estimates', requireAdmin);
  router.use('/:id/ebooks/:ebookId/alignment', async (c, next) => {
    if (c.req.method === 'DELETE') {
      return requireAdmin(c, next);
    }
    return next();
  });

  router.openapi(listBookEbooksRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    return c.json({ ebooks: loadSerializedBookEbooks(deps.db, id, auth.userId) }, 200);
  });

  router.openapi(getBookEbookRoute, (c) => {
    const auth = c.get('auth');
    const { id, ebookId } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db
      .select()
      .from(bookEbooks)
      .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, id)))
      .get();
    if (!ebook) {
      return c.json({ error: 'Ebook not found' }, 404);
    }
    const alignmentRow = deps.db
      .select()
      .from(bookEbookAlignments)
      .where(
        and(
          eq(bookEbookAlignments.ebookId, ebookId),
          eq(bookEbookAlignments.ebookSha256, ebook.sha256),
          eq(bookEbookAlignments.status, 'ready')
        )
      )
      .orderBy(desc(bookEbookAlignments.updatedAt))
      .limit(1)
      .get();
    const rpRow = deps.db
      .select()
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.ebookId, ebookId)))
      .get();
    return c.json(serializeBookEbook(ebook, alignmentRow, rpRow), 200);
  });

  router.openapi(getBookEbookFileRoute, async (c) => {
    const auth = c.get('auth');
    const { id, ebookId } = c.req.valid('param');
    const { v, download } = c.req.valid('query');
    if (download && !canUserDownload(auth)) {
      return c.json({ error: 'Download permission is disabled for this account' }, 403);
    }
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db
      .select()
      .from(bookEbooks)
      .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, id)))
      .get();
    if (!ebook) {
      return c.json({ error: 'Ebook not found' }, 404);
    }
    const absPath = resolveBookEbookAbsPath(deps.db, deps.config, book, ebook);
    if (!absPath || !existsSync(absPath)) {
      return c.json({ error: 'Ebook file not found on disk' }, 404);
    }

    const etag = `"${ebook.sha256}"`;
    const ifNoneMatch = c.req.header('if-none-match');
    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === `W/${etag}`)) {
      return c.body(null, 304, { ETag: etag });
    }

    const st = await stat(absPath);
    const versionToken = ebook.sha256.slice(0, 12);
    const cacheControl =
      v && v === versionToken ? 'private, max-age=31536000, immutable' : 'private, no-cache';
    const effectiveMime = ebook.mimeType || EBOOK_MIME_TYPE;
    const isFb2 =
      ebook.filename.toLowerCase().endsWith('.fb2') ||
      effectiveMime.toLowerCase().includes('fictionbook');
    const disposition = download || isFb2 ? 'attachment' : 'inline';

    const file = Bun.file(absPath);
    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': effectiveMime,
        'Content-Length': String(st.size),
        ETag: etag,
        'Cache-Control': cacheControl,
        'Content-Disposition': buildContentDisposition(disposition, ebook.filename),
        'Content-Security-Policy': 'sandbox',
      },
    });
  });

  router.openapi(createBookEbookRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    let bytes: Uint8Array;
    let rawFilename: string | undefined;
    let label: string | null | undefined;
    let isPrimary: boolean | undefined;

    try {
      if (contentType.includes('multipart/form-data')) {
        const form = await c.req.formData();
        const fileEntry = form.get('file');
        if (!(fileEntry instanceof File)) {
          return c.json({ error: 'Missing "file" field in multipart upload.' }, 400);
        }
        rawFilename = fileEntry.name;
        const labelField = form.get('label');
        if (typeof labelField === 'string') {
          label = labelField;
        }
        const primaryField = form.get('isPrimary');
        if (typeof primaryField === 'string') {
          isPrimary = primaryField === 'true' || primaryField === '1';
        }
        if (fileEntry.size > MAX_EBOOK_BYTES) {
          return c.json(
            {
              error: `Ebook file exceeds the ${Math.round(MAX_EBOOK_BYTES / (1024 * 1024))} MB size limit.`,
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
        const labelHeader = c.req.header('x-ebook-label');
        if (labelHeader !== undefined) label = labelHeader;
        const primaryHeader = c.req.header('x-ebook-primary');
        if (primaryHeader !== undefined) {
          isPrimary = primaryHeader === 'true' || primaryHeader === '1';
        }
      }
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        return c.json(
          {
            error: `Ebook file exceeds the ${Math.round(MAX_EBOOK_BYTES / (1024 * 1024))} MB size limit.`,
          },
          413
        );
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to read uploaded ebook.' },
        400
      );
    }

    const validation = validateEbookBuffer(bytes, rawFilename);
    if (!validation.ok) {
      return c.json({ error: validation.error }, 400);
    }

    const effectiveFilename = rawFilename || `${book.title || 'book'}${validation.extension}`;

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
      const saved = await saveBookEbookBytesAsync(
        deps.db,
        deps.config,
        book,
        bytes,
        effectiveFilename,
        {
          source: 'upload',
          label,
          isPrimary,
        }
      );
      recordActivity(deps.db, {
        category: 'book',
        action: 'ebook_uploaded',
        status: 'completed',
        summary: `Attached ebook "${saved.ebook.filename}" to "${book.title}"`,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        targetType: 'book',
        targetId: book.id,
        targetLabel: book.title,
        details: {
          ebookId: saved.ebook.id,
          filename: saved.ebook.filename,
          label: saved.ebook.label,
          isPrimary: saved.ebook.isPrimary,
          sizeBytes: saved.ebook.sizeBytes,
          storageKind: saved.ebook.storageKind,
          fellBackToManaged: saved.fellBackToManaged,
        },
      });
      deps.events.emitLibraryUpdated('book_updated');
      const allEbooks = loadSerializedBookEbooks(deps.db, book.id, auth.userId);
      const serialized =
        allEbooks.find((e) => e.id === saved.ebook.id) ?? serializeBookEbook(saved.ebook);
      return c.json(
        {
          ebook: serialized,
          ebooks: allEbooks,
          fellBackToManaged: saved.fellBackToManaged,
        },
        200
      );
    } finally {
      lock.release();
    }
  });

  router.openapi(updateBookEbookRoute, (c) => {
    const auth = c.get('auth');
    const { id, ebookId } = c.req.valid('param');
    const body = c.req.valid('json');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const updated = updateBookEbookMetadata(deps.db, id, ebookId, {
      ...(body.label !== undefined ? { label: body.label } : {}),
      ...(body.isPrimary !== undefined ? { isPrimary: body.isPrimary } : {}),
    });
    if (!updated) {
      return c.json({ error: 'Ebook not found' }, 404);
    }

    deps.events.emitLibraryUpdated('book_updated');
    const allEbooks = loadSerializedBookEbooks(deps.db, id, auth.userId);
    const serialized = allEbooks.find((e) => e.id === ebookId) ?? serializeBookEbook(updated);
    return c.json({ ebook: serialized, ebooks: allEbooks }, 200);
  });

  router.openapi(deleteBookEbookRoute, (c) => {
    const auth = c.get('auth');
    const { id, ebookId } = c.req.valid('param');
    const { deleteLibraryFile } = c.req.valid('query');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const allBookEbooks = listBookEbooks(deps.db, id);
    const existing = allBookEbooks.find((e) => e.id === ebookId);
    if (!existing) {
      return c.json({ error: 'Ebook not found' }, 404);
    }

    const activeTrack = deps.db
      .select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.bookId, id), isNull(tracks.missingAt)))
      .get();
    if (!activeTrack && allBookEbooks.length <= 1) {
      return c.json(
        {
          error:
            'Cannot remove the only ebook from an ebook-only book. Delete or move the book to the Recycle Bin instead.',
        },
        400
      );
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
      const result = deleteBookEbook(deps.db, deps.config, book, ebookId, {
        deleteLibraryFile: deleteLibraryFile !== 'false',
      });
      recordActivity(deps.db, {
        category: 'book',
        action: 'ebook_deleted',
        status: 'completed',
        summary: `Removed ebook "${existing.filename}" from "${book.title}"`,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        targetType: 'book',
        targetId: book.id,
        targetLabel: book.title,
        details: {
          ebookId,
          filename: existing.filename,
          storageKind: existing.storageKind,
          fileDeleted: result.fileDeleted,
          newPrimaryEbookId: result.newPrimaryEbookId,
        },
      });
      deps.events.emitLibraryUpdated('book_updated');
      return c.json(
        {
          ...result,
          ebooks: loadSerializedBookEbooks(deps.db, id, auth.userId),
        },
        200
      );
    } finally {
      lock.release();
    }
  });

  router.openapi(getBookEbookAlignEstimatesRoute, (c) => {
    const { id, ebookId } = c.req.valid('param');
    const { versionId } = c.req.valid('query');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db
      .select({ id: bookEbooks.id })
      .from(bookEbooks)
      .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, id)))
      .get();
    if (!ebook) {
      return c.json({ error: 'Ebook not found' }, 404);
    }

    let totalAudioSec = book.durationSec ?? 0;
    const allVersions = listBookVersions(deps.db, book.id, { includeTrashed: false });
    const activeVersion = pickBookVersion(allVersions, {
      requestedVersionId: versionId ?? null,
      userPreferredVersionId: null,
    });
    if (activeVersion && activeVersion.durationSec > 0) {
      totalAudioSec = activeVersion.durationSec;
    }

    return c.json(getEbookAlignEstimates(deps.db, deps.config, totalAudioSec), 200);
  });

  router.openapi(alignBookEbookRoute, async (c) => {
    const { id, ebookId } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db
      .select()
      .from(bookEbooks)
      .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, id)))
      .get();
    if (!ebook) {
      return c.json({ error: 'Ebook not found' }, 404);
    }
    if (!isEpubFormat({ filename: ebook.filename, mimeType: ebook.mimeType })) {
      return c.json({ error: 'Audio alignment is currently supported for EPUB ebooks only.' }, 400);
    }
    const activeTrack = deps.db
      .select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.bookId, id), isNull(tracks.missingAt)))
      .get();
    if (!activeTrack) {
      return c.json({ error: 'Book has no active audio tracks to align with the EPUB.' }, 400);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      versionId?: string | null;
      mode?: 'fast' | 'full';
      model?: 'tiny' | 'base';
    };
    const job = deps.batchJobs.startBatchAlignEbooks([id], {
      ebookId,
      versionId: body?.versionId ?? null,
      mode: body?.mode ?? 'fast',
      model: body?.model ?? null,
    });
    return c.json({ jobId: job.jobId, status: job.status }, 202);
  });

  router.openapi(getBookEbookAlignmentRoute, async (c) => {
    const auth = c.get('auth');
    const { id, ebookId } = c.req.valid('param');
    const { versionId } = c.req.valid('query');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db
      .select()
      .from(bookEbooks)
      .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, id)))
      .get();
    if (!ebook) {
      return c.json({ error: 'Ebook not found' }, 404);
    }

    const row = versionId
      ? deps.db
          .select()
          .from(bookEbookAlignments)
          .where(
            and(
              eq(bookEbookAlignments.ebookId, ebookId),
              eq(bookEbookAlignments.versionId, versionId),
              eq(bookEbookAlignments.ebookSha256, ebook.sha256),
              eq(bookEbookAlignments.status, 'ready')
            )
          )
          .get()
      : deps.db
          .select()
          .from(bookEbookAlignments)
          .where(
            and(
              eq(bookEbookAlignments.ebookId, ebookId),
              eq(bookEbookAlignments.ebookSha256, ebook.sha256),
              eq(bookEbookAlignments.status, 'ready')
            )
          )
          .orderBy(desc(bookEbookAlignments.updatedAt))
          .limit(1)
          .get();

    if (!row) {
      return c.json({ error: 'Alignment not found for current EPUB' }, 404);
    }

    const absPath = resolveAlignmentAbsPath(deps.config, row.alignmentPath);
    if (!absPath || !existsSync(absPath)) {
      return c.json({ error: 'Alignment file not found on disk' }, 404);
    }

    const etag = `"${row.ebookSha256.slice(0, 12)}-${row.updatedAt}"`;
    const ifNoneMatch = c.req.header('if-none-match');
    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === `W/${etag}`)) {
      return c.body(null, 304, { ETag: etag });
    }

    const raw = await readFile(absPath, 'utf8');
    return new Response(raw, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ETag: etag,
        'Cache-Control': 'private, no-cache',
      },
    });
  });

  router.openapi(deleteBookEbookAlignmentRoute, async (c) => {
    const auth = c.get('auth');
    const { id, ebookId } = c.req.valid('param');
    const { versionId } = c.req.valid('query');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db
      .select()
      .from(bookEbooks)
      .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, id)))
      .get();
    if (!ebook) {
      return c.json({ error: 'Ebook not found' }, 404);
    }
    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'ebook_alignment_delete',
      bookId: book.id,
    });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409);
    }
    try {
      const conditions = [eq(bookEbookAlignments.ebookId, ebookId)];
      if (versionId) {
        conditions.push(eq(bookEbookAlignments.versionId, versionId));
      }
      const rows = deps.db
        .select()
        .from(bookEbookAlignments)
        .where(and(...conditions))
        .all();
      for (const r of rows) {
        const absPath = resolveAlignmentAbsPath(deps.config, r.alignmentPath);
        if (absPath && existsSync(absPath)) {
          try {
            await unlink(absPath);
          } catch {
            // ignore
          }
        }
      }
      // Only remove sidecar alignment.json if it belongs to this ebook's sha256
      const rootDir = resolve(getBookRootDir(deps.db, deps.config, book));
      const bookDirAbs = resolveBookFolderDirForSidecar(rootDir, book.relativePath);
      if (bookDirAbs) {
        const sidecarAbs = resolve(bookDirAbs, ALIGNMENT_SIDECAR_FILENAME);
        if (existsSync(sidecarAbs) && isRealPathInsideAnyRoot([rootDir], sidecarAbs)) {
          try {
            const rawSidecar = await readFile(sidecarAbs, 'utf8');
            const parsed = JSON.parse(rawSidecar) as { ebookSha256?: string };
            if (!parsed?.ebookSha256 || parsed.ebookSha256 === ebook.sha256) {
              await unlink(sidecarAbs);
            }
          } catch {
            // ignore read-only mount or parse error
          }
        }
      }
      deps.db
        .delete(bookEbookAlignments)
        .where(and(...conditions))
        .run();
      if (rows.length > 0) {
        recordActivity(deps.db, {
          category: 'book',
          action: 'ebook_alignment_deleted',
          status: 'completed',
          summary: `Removed ebook alignment for "${ebook.filename}" on "${book.title}"`,
          actorUserId: auth.userId,
          actorUsername: auth.username,
          details: { bookId: book.id, ebookId },
        });
      }
      deps.events.emitLibraryUpdated('book_updated');
      return c.json({ deleted: rows.length > 0 }, 200);
    } finally {
      lock.release();
    }
  });
}
