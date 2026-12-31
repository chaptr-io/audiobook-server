import { existsSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  bookEbookAlignments,
  type BookEbookAlignmentRow,
  bookEbooks,
  type BookEbookRow,
  books,
  tracks,
} from '../db/schema';
import { getEbookAlignEstimates } from '../lib/ebook-align-benchmarks';
import {
  ALIGNMENT_SIDECAR_FILENAME,
  deleteBookEbook,
  EBOOK_MIME_TYPE,
  MAX_EBOOK_BYTES,
  resolveBookEbookAbsPath,
  resolveBookFolderDirForSidecar,
  saveBookEbookBytes,
} from '../lib/ebook-files';
import { detectEbookFormat, isEpubFormat, validateEbookBuffer } from '../lib/ebook-formats';
import { isRealPathInsideAnyRoot } from '../lib/path-safety';
import { canAccessBook } from '../lib/permissions';
import { buildContentDisposition } from '../lib/range';
import { BodyTooLargeError, readStreamWithLimit } from '../lib/read-body';
import { requireAdmin } from '../middleware/auth';
import { recordActivity } from '../services/activity-log';
import { resolveAlignmentAbsPath } from '../services/ebook-aligner';
import { listBookVersions, pickBookVersion } from '../services/book-versions';
import { getBookRootDir } from '../services/libraries';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

export const BookEbookAlignmentSummarySchema = z.object({
  versionId: z.string(),
  ebookSha256: z.string(),
  status: z.enum(['ready', 'failed']),
  cueCount: z.number().int().min(0),
  matchedRatio: z.number().min(0).max(1),
  whisperModel: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  updatedAt: z.string(),
});

export type SerializedBookEbookAlignmentSummary = z.infer<typeof BookEbookAlignmentSummarySchema>;

export const BookEbookFormatSchema = z.enum(['epub', 'azw3', 'mobi', 'fb2', 'cbz', 'pdf']);

export const BookEbookSummarySchema = z.object({
  bookId: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  format: BookEbookFormatSchema.optional(),
  sizeBytes: z.number().int().min(0),
  sha256: z.string(),
  storageKind: z.enum(['library', 'managed']),
  source: z.enum(['scan', 'upload', 'sync']),
  downloadUrl: z.string(),
  alignment: BookEbookAlignmentSummarySchema.nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type SerializedBookEbook = z.infer<typeof BookEbookSummarySchema>;

export function serializeBookEbookAlignment(
  row: BookEbookAlignmentRow
): SerializedBookEbookAlignmentSummary {
  return {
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
  alignment?: BookEbookAlignmentRow | null
): SerializedBookEbook {
  const versionToken = row.sha256.slice(0, 12);
  const format = detectEbookFormat({ filename: row.filename, mimeType: row.mimeType });
  return {
    bookId: row.bookId,
    filename: row.filename,
    mimeType: row.mimeType,
    format,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    storageKind: row.storageKind,
    source: row.source,
    downloadUrl: `/api/books/${row.bookId}/ebook/file?v=${versionToken}`,
    alignment:
      alignment && alignment.ebookSha256 === row.sha256
        ? serializeBookEbookAlignment(alignment)
        : null,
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
    400: {
      description: 'Cannot remove sole EPUB from an ebook-only book',
      content: { 'application/json': { schema: ErrorSchema } },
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
    400: {
      description: 'Cannot remove sole EPUB from an ebook-only book',
      content: { 'application/json': { schema: ErrorSchema } },
    },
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
    413: {
      description: 'EPUB file exceeds size limit',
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
    400: {
      description: 'Cannot remove sole EPUB from an ebook-only book',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book or companion EPUB not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Conflicting mutation in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    413: {
      description: 'EPUB file exceeds size limit',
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
  path: '/{id}/ebook/align-estimates',
  tags: ['Books'],
  summary: 'Get hardware-adaptive Whisper alignment time estimates for a book (admin only)',
  request: {
    params: BookIdParamSchema,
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Conflicting mutation in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const alignBookEbookRoute = createRoute({
  method: 'post',
  path: '/{id}/ebook/align',
  tags: ['Books'],
  summary: 'Start background Whisper forced alignment for a book companion EPUB (admin only)',
  request: {
    params: BookIdParamSchema,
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
      description: 'Missing companion EPUB or Whisper configuration',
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

const getBookEbookAlignmentRoute = createRoute({
  method: 'get',
  path: '/{id}/ebook/alignment',
  tags: ['Books'],
  summary: 'Fetch sentence-level alignment map JSON for a book companion EPUB',
  request: {
    params: BookIdParamSchema,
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
  path: '/{id}/ebook/alignment',
  tags: ['Books'],
  summary: 'Delete cached alignment data for a book (admin only)',
  request: { params: BookIdParamSchema },
  responses: {
    200: {
      description: 'Alignment deleted',
      content: { 'application/json': { schema: z.object({ deleted: z.boolean() }) } },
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

export function registerBookEbookRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies): void {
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
    const alignmentRow = deps.db
      .select()
      .from(bookEbookAlignments)
      .where(
        and(
          eq(bookEbookAlignments.bookId, id),
          eq(bookEbookAlignments.ebookSha256, ebook.sha256),
          eq(bookEbookAlignments.status, 'ready')
        )
      )
      .orderBy(desc(bookEbookAlignments.updatedAt))
      .limit(1)
      .get();
    return c.json(serializeBookEbook(ebook, alignmentRow), 200);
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

    const file = Bun.file(absPath);
    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': ebook.mimeType || EBOOK_MIME_TYPE,
        'Content-Length': String(st.size),
        ETag: etag,
        'Cache-Control': cacheControl,
        'Content-Disposition': buildContentDisposition('inline', ebook.filename),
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
      if (err instanceof BodyTooLargeError) {
        return c.json(
          {
            error: `EPUB file exceeds the ${Math.round(MAX_EBOOK_BYTES / (1024 * 1024))} MB size limit.`,
          },
          413
        );
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to read uploaded EPUB.' },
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
      const saved = saveBookEbookBytes(
        deps.db,
        deps.config,
        book,
        bytes,
        effectiveFilename,
        'upload'
      );
      recordActivity(deps.db, {
        category: 'book',
        action: 'ebook_uploaded',
        status: 'completed',
        summary: `Attached companion ebook "${saved.ebook.filename}" to "${book.title}"`,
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

    const activeTrack = deps.db
      .select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.bookId, id), isNull(tracks.missingAt)))
      .get();
    if (!activeTrack) {
      return c.json(
        {
          error:
            'Cannot remove the EPUB from an ebook-only book. Delete or move the book to the Recycle Bin instead.',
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

  router.use('/:id/ebook/align', requireAdmin);
  router.use('/:id/ebook/align-estimates', requireAdmin);
  router.use('/:id/ebook/alignment', async (c, next) => {
    if (c.req.method === 'DELETE') {
      return requireAdmin(c, next);
    }
    return next();
  });

  router.openapi(getBookEbookAlignEstimatesRoute, (c) => {
    const { id } = c.req.valid('param');
    const { versionId } = c.req.valid('query');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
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
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db.select().from(bookEbooks).where(eq(bookEbooks.bookId, id)).get();
    if (!ebook) {
      return c.json({ error: 'Attach a companion EPUB before aligning.' }, 400);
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
      versionId: body?.versionId ?? null,
      mode: body?.mode ?? 'fast',
      model: body?.model ?? null,
    });
    return c.json({ jobId: job.jobId, status: job.status }, 202);
  });

  router.openapi(getBookEbookAlignmentRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { versionId } = c.req.valid('query');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const ebook = deps.db.select().from(bookEbooks).where(eq(bookEbooks.bookId, id)).get();
    if (!ebook) {
      return c.json({ error: 'Companion EPUB not found' }, 404);
    }

    const row = versionId
      ? deps.db
          .select()
          .from(bookEbookAlignments)
          .where(
            and(
              eq(bookEbookAlignments.bookId, id),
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
              eq(bookEbookAlignments.bookId, id),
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

    const raw = readFileSync(absPath, 'utf8');
    return new Response(raw, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ETag: etag,
        'Cache-Control': 'private, no-cache',
      },
    });
  });

  router.openapi(deleteBookEbookAlignmentRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || book.trashedAt) {
      return c.json({ error: 'Book not found' }, 404);
    }
    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'ebook_alignment_delete',
      bookId: book.id,
    });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409);
    }
    try {
      const rows = deps.db
        .select()
        .from(bookEbookAlignments)
        .where(eq(bookEbookAlignments.bookId, id))
        .all();
      for (const r of rows) {
        const absPath = resolveAlignmentAbsPath(deps.config, r.alignmentPath);
        if (absPath && existsSync(absPath)) {
          try {
            unlinkSync(absPath);
          } catch {
            // ignore
          }
        }
      }
      const rootDir = resolve(getBookRootDir(deps.db, deps.config, book));
      const bookDirAbs = resolveBookFolderDirForSidecar(rootDir, book.relativePath);
      if (bookDirAbs) {
        const sidecarAbs = resolve(bookDirAbs, ALIGNMENT_SIDECAR_FILENAME);
        if (existsSync(sidecarAbs) && isRealPathInsideAnyRoot([rootDir], sidecarAbs)) {
          try {
            unlinkSync(sidecarAbs);
          } catch {
            // ignore read-only mount
          }
        }
      }
      deps.db.delete(bookEbookAlignments).where(eq(bookEbookAlignments.bookId, id)).run();
      if (rows.length > 0) {
        recordActivity(deps.db, {
          category: 'book',
          action: 'ebook_alignment_deleted',
          status: 'completed',
          summary: `Removed ebook alignment for "${book.title}"`,
          actorUserId: auth.userId,
          actorUsername: auth.username,
          details: { bookId: book.id },
        });
      }
      deps.events.emitLibraryUpdated('book_updated');
      return c.json({ deleted: rows.length > 0 }, 200);
    } finally {
      lock.release();
    }
  });
}
