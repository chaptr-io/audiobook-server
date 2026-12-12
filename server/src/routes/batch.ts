import { existsSync, rmSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { books, type Progress, progress, tracks } from '../db/schema';
import { AUDIO_EXTENSIONS } from '../lib/audio-formats';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import {
  normalizeStringList,
  parsePublishedDateString,
  parseStringListJson,
  serializeStringListJson,
} from '../lib/metadata-utils';
import {
  isInsideRoot,
  isStrictlyInsideRoot,
  resolveCoverPath,
  resolvePathInsideRoot,
} from '../lib/path-safety';
import { canAccessBook, canUserDownload } from '../lib/permissions';
import { computeProgressTrackOffsets } from '../lib/progress-offset';
import { isStandaloneFileBook } from '../lib/series-folder';
import {
  resolveSidecarCoverPath,
  resolveSidecarMetadataPath,
  writeSidecarMetadata,
} from '../lib/sidecar';
import { createStoreZipStream, sanitizeZipSegment, type ZipStreamEntry } from '../lib/zip-stream';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import { BatchJobConflictError } from '../services/batch/types';
import { QUICK_MATCH_OVERWRITE_FIELDS } from '../services/batch-jobs';
import { recordBookDiff } from '../services/book-history';
import { getBookRootDir, getTrackRootDir } from '../services/libraries';
import { evaluateBooksOrganizationStatus } from '../services/organizer';
import { archiveBooksUserData } from '../services/progress-archive';
import { moveBooksToRecycleBin } from '../services/recycle-bin';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from '../services/relations';
import type { AppDependencies, HonoEnv } from '../types';
import { serializeBookSummary, serializeProgress } from './books';
import { syncBookSidecars } from './browse/shared';
import {
  AudibleRegionSchema,
  BatchJobSchema,
  BookSummarySchema,
  ErrorSchema,
  ProgressSchema,
  QuickMatchProviderSchema,
} from './schemas';

const BatchBookIdsSchema = z.array(z.string().uuid()).min(1).max(5000);

const ListPatchModeSchema = z.enum(['replace', 'add', 'remove']);

const StringListPatchSchema = z.object({
  mode: ListPatchModeSchema,
  values: z.array(z.string().trim().min(1).max(200)),
});

const SeriesPatchSchema = z.object({
  mode: ListPatchModeSchema,
  name: z.string().trim().max(300).nullable(),
});

const BatchProgressBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    isFinished: z.boolean(),
    finishedAt: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .openapi('BatchProgressRequest');

const BatchMetadataBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    fields: z.object({
      authors: StringListPatchSchema.optional(),
      narrators: StringListPatchSchema.optional(),
      series: SeriesPatchSchema.optional(),
      publisher: z.string().trim().max(300).nullable().optional(),
      publishedYear: z.number().int().min(1000).max(2999).nullable().optional(),
      publishedDate: z
        .string()
        .trim()
        .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, 'Use YYYY-MM-DD or YYYY-MM format')
        .nullable()
        .optional(),
      language: z.string().trim().max(100).nullable().optional(),
      genres: StringListPatchSchema.optional(),
      tags: StringListPatchSchema.optional(),
      explicit: z.boolean().optional(),
      abridged: z.boolean().optional(),
    }),
    writeSidecar: z.boolean().optional().default(true),
  })
  .openapi('BatchMetadataRequest');

const BatchDeleteBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    deleteFiles: z.boolean().optional().default(false),
    mode: z.enum(['recycle_bin', 'permanent', 'db_only']).optional(),
  })
  .openapi('BatchDeleteRequest');

const BatchEmbedBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    embedCover: z.boolean().optional().default(true),
  })
  .openapi('BatchEmbedRequest');

const QuickMatchOverwriteFieldSchema = z.enum(QUICK_MATCH_OVERWRITE_FIELDS);

const BatchQuickMatchBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    region: AudibleRegionSchema.optional().default('us'),
    provider: QuickMatchProviderSchema.optional().default('auto'),
    overwriteFields: z.boolean().optional().default(false),
    overwriteFieldList: z.array(QuickMatchOverwriteFieldSchema).optional(),
    overwriteCover: z.boolean().optional().default(false),
    skipMatched: z.boolean().optional().default(true),
    skipIfAsin: z.boolean().optional().default(false),
    writeSidecar: z.boolean().optional().default(true),
    excludeTranslators: z.boolean().optional().default(true),
  })
  .openapi('BatchQuickMatchRequest');

const BatchRescanBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    rescanMetadata: z.boolean().optional().default(true),
  })
  .openapi('BatchRescanRequest');

const BatchImportFileMetadataBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema.optional(),
    libraryId: z.string().uuid().optional(),
    writeSidecar: z.boolean().optional().default(true),
    importCover: z.boolean().optional().default(false),
  })
  .refine((v) => Boolean((v.bookIds && v.bookIds.length > 0) || v.libraryId), {
    message: 'Provide either bookIds or libraryId',
  })
  .openapi('BatchImportFileMetadataRequest');

const BatchCheckFileMetadataBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema.optional(),
    libraryId: z.string().uuid().optional(),
    onlyUnchecked: z.boolean().optional().default(false),
  })
  .refine((v) => Boolean((v.bookIds && v.bookIds.length > 0) || v.libraryId), {
    message: 'Provide either bookIds or libraryId',
  })
  .openapi('BatchCheckFileMetadataRequest');

function applyStringListPatch(
  existing: string[],
  patch: { mode: 'replace' | 'add' | 'remove'; values: string[] }
): string[] {
  const normalizedIncoming = normalizeStringList(patch.values);
  if (patch.mode === 'replace') {
    return normalizedIncoming;
  }
  if (patch.mode === 'add') {
    return normalizeStringList([...existing, ...normalizedIncoming]);
  }
  const removeSet = new Set(normalizedIncoming.map((v) => v.toLowerCase()));
  return existing.filter((v) => !removeSet.has(v.toLowerCase()));
}

function applySeriesPatch(
  existing: SeriesEntryInput[],
  patch: { mode: 'replace' | 'add' | 'remove'; name: string | null }
): SeriesEntryInput[] {
  const cleanName = patch.name?.trim() || null;

  if (patch.mode === 'replace') {
    if (!cleanName) return [];
    // Preserve this book's existing sequence if it already has one
    const matchingExisting = existing.find((s) => s.name.toLowerCase() === cleanName.toLowerCase());
    const preservedSequence = matchingExisting?.sequence ?? existing[0]?.sequence ?? null;
    return [{ name: cleanName, sequence: preservedSequence }];
  }

  if (patch.mode === 'add') {
    if (!cleanName) return existing;
    if (existing.some((s) => s.name.toLowerCase() === cleanName.toLowerCase())) {
      return existing;
    }
    return [...existing, { name: cleanName, sequence: null }];
  }

  // remove
  if (!cleanName) return [];
  const target = cleanName.toLowerCase();
  return existing.filter((s) => s.name.toLowerCase() !== target);
}

const batchProgressRoute = createRoute({
  method: 'post',
  path: '/progress',
  tags: ['Batch Operations'],
  summary: 'Mark multiple audiobooks as finished or unfinished for the current user',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchProgressBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated progress entries',
      content: {
        'application/json': {
          schema: z.object({
            updatedCount: z.number().int().nonnegative(),
            items: z.array(ProgressSchema),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const batchMetadataRoute = createRoute({
  method: 'patch',
  path: '/metadata',
  tags: ['Batch Operations'],
  summary: 'Batch edit metadata across multiple audiobooks (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchMetadataBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated audiobooks',
      content: {
        'application/json': {
          schema: z.object({
            updatedCount: z.number().int().nonnegative(),
            sidecarsWritten: z.number().int().nonnegative(),
            items: z.array(BookSummarySchema),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchDeleteRoute = createRoute({
  method: 'post',
  path: '/delete',
  tags: ['Batch Operations'],
  summary: 'Delete multiple audiobooks from the database and optionally from disk (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchDeleteBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Deleted audiobooks summary',
      content: {
        'application/json': {
          schema: z.object({
            deletedCount: z.number().int().nonnegative(),
            trashedCount: z.number().int().nonnegative(),
            filesDeletedCount: z.number().int().nonnegative(),
            deletedBookIds: z.array(z.string().uuid()),
            warnings: z.array(z.string()),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchEmbedRoute = createRoute({
  method: 'post',
  path: '/embed',
  tags: ['Batch Operations'],
  summary: 'Queue sequential metadata embedding for multiple audiobooks (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchEmbedBodySchema } },
      required: true,
    },
  },
  responses: {
    202: {
      description: 'Batch embed job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchQuickMatchRoute = createRoute({
  method: 'post',
  path: '/quick-match',
  tags: ['Batch Operations'],
  summary: 'Queue sequential Audible Quick Match for multiple audiobooks (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchQuickMatchBodySchema } },
      required: true,
    },
  },
  responses: {
    202: {
      description: 'Batch Quick Match job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchRescanRoute = createRoute({
  method: 'post',
  path: '/rescan',
  tags: ['Batch Operations'],
  summary: 'Queue sequential targeted re-scan for multiple audiobooks (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchRescanBodySchema } },
      required: true,
    },
  },
  responses: {
    202: {
      description: 'Batch re-scan job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchImportFileMetadataRoute = createRoute({
  method: 'post',
  path: '/import-file-metadata',
  tags: ['Batch Operations'],
  summary:
    'Queue sequential import of embedded audio file metadata (and optional sidecar metadata.json update) for selected books or an entire library (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchImportFileMetadataBodySchema } },
      required: true,
    },
  },
  responses: {
    202: {
      description: 'Batch file metadata import job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'No matching books found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchCheckFileMetadataRoute = createRoute({
  method: 'post',
  path: '/check-file-metadata',
  tags: ['Batch Operations'],
  summary:
    'Queue a read-only check comparing embedded audio file metadata against database metadata for selected books or an entire library (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchCheckFileMetadataBodySchema } },
      required: true,
    },
  },
  responses: {
    202: {
      description: 'Batch file metadata check job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'No matching books found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const BatchSyncSidecarsBodySchema = z
  .object({
    bookIds: z.array(z.string().uuid()).min(1).max(2000).optional(),
    libraryId: z.string().uuid().optional(),
    scope: z.enum(['matched_or_analyzed', 'matched', 'all']).optional(),
    onlyMatched: z.boolean().optional(),
    skipUpToDate: z.boolean().optional().default(true),
  })
  .openapi('BatchSyncSidecarsRequest');

const batchSyncSidecarsRoute = createRoute({
  method: 'post',
  path: '/sync-sidecars',
  tags: ['Batch Operations'],
  summary:
    'Queue background write/backfill of metadata.json sidecars (including match status) for matched books or a library (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchSyncSidecarsBodySchema } },
      required: false,
    },
  },
  responses: {
    202: {
      description: 'Batch sidecar sync job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'No matching books found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const BatchAnalyzeLoudnessBodySchema = z
  .object({
    bookIds: z.array(z.string().uuid()).min(1).max(2000).optional(),
    libraryId: z.string().uuid().optional(),
    force: z.boolean().optional(),
  })
  .openapi('BatchAnalyzeLoudnessRequest');

const batchAnalyzeLoudnessRoute = createRoute({
  method: 'post',
  path: '/analyze-loudness',
  tags: ['Batch Operations'],
  summary:
    'Queue background EBU R128 loudness analysis for unanalyzed or selected books (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchAnalyzeLoudnessBodySchema } },
      required: false,
    },
  },
  responses: {
    202: {
      description: 'Batch loudness analysis job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'No matching books found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const listBatchJobsRoute = createRoute({
  method: 'get',
  path: '/jobs',
  tags: ['Batch Operations'],
  summary: 'List active and recent batch jobs (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Batch jobs list',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(BatchJobSchema),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBatchJobRoute = createRoute({
  method: 'get',
  path: '/jobs/{jobId}',
  tags: ['Batch Operations'],
  summary: 'Get status of a batch job (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      jobId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Batch job state',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Batch job not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const cancelBatchJobRoute = createRoute({
  method: 'post',
  path: '/jobs/{jobId}/cancel',
  tags: ['Batch Operations'],
  summary: 'Cancel an in-progress batch job (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      jobId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Batch job cancelled',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    202: {
      description: 'Batch job cancellation requested and stopping',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Batch job not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Batch job is not currently running',
      content: {
        'application/json': {
          schema: z.object({
            error: z.string(),
            job: BatchJobSchema,
          }),
        },
      },
    },
  },
});

export function createBatchRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  // Admin-only routes
  router.use('/metadata', requireAdmin);
  router.use('/delete', requireAdmin);
  router.use('/delete/*', requireAdmin);
  router.use('/embed', requireAdmin);
  router.use('/quick-match', requireAdmin);
  router.use('/rescan', requireAdmin);
  router.use('/import-file-metadata', requireAdmin);
  router.use('/check-file-metadata', requireAdmin);
  router.use('/sync-sidecars', requireAdmin);
  router.use('/analyze-loudness', requireAdmin);
  // Note: /jobs routes enforce admin-only for global jobs and owner-only for user-scoped jobs (e.g. hardcover_sync)

  // 1. Batch Progress (Mark Finished / Unfinished) - any authenticated user
  router.openapi(batchProgressRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const uniqueIds = Array.from(new Set(body.bookIds));

    const foundBooks = deps.db
      .select()
      .from(books)
      .where(and(inArray(books.id, uniqueIds), isNull(books.missingAt)))
      .all()
      .filter((b) => canAccessBook(auth, b));

    if (foundBooks.length === 0) {
      return c.json({ updatedCount: 0, items: [] }, 200);
    }

    const foundIds = foundBooks.map((b) => b.id);
    const allTracks = deps.db
      .select()
      .from(tracks)
      .where(and(inArray(tracks.bookId, foundIds), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();

    const tracksByBook = new Map<string, typeof allTracks>();
    for (const t of allTracks) {
      const list = tracksByBook.get(t.bookId) ?? [];
      list.push(t);
      tracksByBook.set(t.bookId, list);
    }

    const existingRows = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, foundIds)))
      .all();
    const existingByBook = new Map<string, Progress>();
    for (const row of existingRows) {
      existingByBook.set(row.bookId, row);
    }

    const nowIso = new Date().toISOString();
    const updatedRows: Progress[] = [];

    const tx = deps.sqlite.transaction(() => {
      for (const b of foundBooks) {
        const existing = existingByBook.get(b.id);
        const bookTracks = tracksByBook.get(b.id) ?? [];
        const lastTrack = bookTracks[bookTracks.length - 1];

        const parsedBatchFinishedAt =
          body.isFinished && body.finishedAt && Number.isFinite(Date.parse(body.finishedAt))
            ? new Date(Date.parse(body.finishedAt)).toISOString()
            : null;

        const nextRow: Progress = {
          userId: auth.userId,
          bookId: b.id,
          trackId: body.isFinished ? (lastTrack?.id ?? existing?.trackId ?? null) : null,
          preferredVersionId: existing?.preferredVersionId ?? null,
          positionSec: body.isFinished ? (lastTrack?.durationSec ?? b.durationSec ?? 0) : 0,
          isFinished: body.isFinished,
          finishedAt: body.isFinished
            ? (parsedBatchFinishedAt ?? existing?.finishedAt ?? nowIso)
            : null,
          creditDuration: body.isFinished,
          playbackRate: existing?.playbackRate ?? null,
          volumeBoostDb: existing?.volumeBoostDb ?? null,
          autoNormalizeEnabled: existing?.autoNormalizeEnabled ?? null,
          drcEnabled: existing?.drcEnabled ?? null,
          eqPreset: existing?.eqPreset ?? null,
          eqBands: existing?.eqBands ?? null,
          clientUpdatedAt: nowIso,
          serverUpdatedAt: nowIso,
        };

        if (existing) {
          deps.db
            .update(progress)
            .set({
              trackId: nextRow.trackId,
              positionSec: nextRow.positionSec,
              isFinished: nextRow.isFinished,
              finishedAt: nextRow.finishedAt,
              creditDuration: nextRow.creditDuration,
              clientUpdatedAt: nextRow.clientUpdatedAt,
              serverUpdatedAt: nextRow.serverUpdatedAt,
            })
            .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, b.id)))
            .run();
        } else {
          deps.db.insert(progress).values(nextRow).run();
        }
        updatedRows.push(nextRow);
      }
    });
    tx();

    const progressOffsets = computeProgressTrackOffsets(deps.db, updatedRows);
    const serialized = updatedRows
      .map((r) => serializeProgress(r, progressOffsets.get(r.bookId) ?? 0))
      .filter((r): r is NonNullable<ReturnType<typeof serializeProgress>> => r !== null);

    for (const p of serialized) {
      deps.events.emitProgress(auth.userId, auth.sessionId, p);
    }

    return c.json({ updatedCount: serialized.length, items: serialized }, 200);
  });

  // 2. Batch Edit Metadata (Admin only)
  router.openapi(batchMetadataRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const uniqueIds = Array.from(new Set(body.bookIds));
    const fields = body.fields;

    const existingBooks = deps.db.select().from(books).where(inArray(books.id, uniqueIds)).all();

    if (existingBooks.length === 0) {
      return c.json({ updatedCount: 0, sidecarsWritten: 0, items: [] }, 200);
    }

    const foundIds = existingBooks.map((b) => b.id);
    const existingRelMap = loadBookRelationsMap(deps.db, foundIds);
    const nowIso = new Date().toISOString();
    const siblingBookIds = new Set<string>();

    const tx = deps.sqlite.transaction(() => {
      for (const existing of existingBooks) {
        const existingRel = existingRelMap.get(existing.id);

        const currentAuthors =
          existingRel && existingRel.authors.length > 0
            ? existingRel.authors.map((a) => a.name)
            : splitNames(existing.author);
        const currentNarrators =
          existingRel && existingRel.narrators.length > 0
            ? existingRel.narrators.map((n) => n.name)
            : splitNames(existing.narrator);
        const currentSeries: SeriesEntryInput[] =
          existingRel && existingRel.seriesList.length > 0
            ? existingRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
            : existing.series
              ? [{ name: existing.series, sequence: existing.seriesIndex }]
              : [];

        const nextAuthors = fields.authors
          ? applyStringListPatch(currentAuthors, fields.authors)
          : currentAuthors;
        const nextNarrators = fields.narrators
          ? applyStringListPatch(currentNarrators, fields.narrators)
          : currentNarrators;
        const nextSeries = fields.series
          ? applySeriesPatch(currentSeries, fields.series)
          : currentSeries;

        const nextGenres = fields.genres
          ? applyStringListPatch(parseStringListJson(existing.genresJson), fields.genres)
          : parseStringListJson(existing.genresJson);
        const nextTags = fields.tags
          ? applyStringListPatch(parseStringListJson(existing.tagsJson), fields.tags)
          : parseStringListJson(existing.tagsJson);

        let nextPublishedDate = existing.publishedDate;
        let nextPublishedYear = existing.publishedYear;
        if (fields.publishedDate !== undefined) {
          const parsed = parsePublishedDateString(fields.publishedDate);
          nextPublishedDate = parsed.publishedDate;
          if (fields.publishedYear === undefined && parsed.publishedYear !== null) {
            nextPublishedYear = parsed.publishedYear;
          }
        }
        if (fields.publishedYear !== undefined) {
          nextPublishedYear = fields.publishedYear;
        }

        const summaries = syncBookRelations(
          deps.db,
          existing.id,
          {
            authors: nextAuthors,
            narrators: nextNarrators,
            series: nextSeries,
          },
          nowIso,
          { updateEntityCasing: true }
        );
        for (const sid of summaries.siblingBookIds) {
          siblingBookIds.add(sid);
        }

        deps.db
          .update(books)
          .set({
            author: summaries.authorSummary,
            narrator: summaries.narratorSummary,
            series: summaries.seriesSummary,
            seriesIndex: summaries.seriesIndexSummary,
            publisher: fields.publisher !== undefined ? fields.publisher : existing.publisher,
            publishedYear: nextPublishedYear,
            publishedDate: nextPublishedDate,
            genresJson: serializeStringListJson(nextGenres),
            tagsJson: serializeStringListJson(nextTags),
            language: fields.language !== undefined ? fields.language : existing.language,
            explicit: fields.explicit !== undefined ? fields.explicit : existing.explicit,
            abridged: fields.abridged !== undefined ? fields.abridged : existing.abridged,
            updatedAt: nowIso,
          })
          .where(eq(books.id, existing.id))
          .run();
      }

      cleanupOrphanedEntities(deps.db);
    });
    tx();

    const externalSiblingIds = Array.from(siblingBookIds).filter((sid) => !foundIds.includes(sid));
    if (externalSiblingIds.length > 0) {
      syncBookSidecars(deps, externalSiblingIds);
    }

    const updatedBooks = deps.db.select().from(books).where(inArray(books.id, foundIds)).all();
    const updatedRelMap = loadBookRelationsMap(deps.db, foundIds);

    const existingById = new Map(existingBooks.map((b) => [b.id, b]));
    for (const updated of updatedBooks) {
      const before = existingById.get(updated.id);
      if (before) {
        recordBookDiff(deps.db, {
          before,
          after: updated,
          action: 'batch_edit',
          source: 'batch',
          actor: { userId: auth.userId, username: auth.username },
        });
      }
    }

    let sidecarsWritten = 0;
    if (body.writeSidecar) {
      for (const updated of updatedBooks) {
        const rel = updatedRelMap.get(updated.id);
        const rootDir = getBookRootDir(deps.db, deps.config, updated);
        const sidecarPath = resolveSidecarMetadataPath(rootDir, updated.relativePath);
        if (sidecarPath) {
          const ok = writeSidecarMetadata(sidecarPath, {
            title: updated.title,
            subtitle: updated.subtitle,
            author: updated.author,
            narrator: updated.narrator,
            series: updated.series,
            seriesIndex: updated.seriesIndex,
            seriesList: (rel?.seriesList ?? []).map((s) => ({
              name: s.name,
              sequence: s.sequence,
            })),
            publisher: updated.publisher,
            description: updated.description,
            publishedYear: updated.publishedYear,
            publishedDate: updated.publishedDate,
            genres: parseStringListJson(updated.genresJson),
            tags: parseStringListJson(updated.tagsJson),
            language: updated.language,
            asin: updated.asin,
            isbn: updated.isbn,
            explicit: updated.explicit,
            abridged: updated.abridged,
            matchedSource: updated.matchedSource,
            matchedMethod: updated.matchedMethod,
            matchedAt: updated.matchedAt,
          });
          if (ok) sidecarsWritten++;
        }
      }
    }

    const userProgressRows = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, foundIds)))
      .all();
    const progressByBook = new Map<string, Progress>();
    for (const p of userProgressRows) progressByBook.set(p.bookId, p);

    deps.events.emitLibraryUpdated('book_updated');

    const orgStatusMap = evaluateBooksOrganizationStatus(deps.db, updatedBooks, updatedRelMap);
    const trackOffsets = computeProgressTrackOffsets(
      deps.db,
      updatedBooks.map((b) => progressByBook.get(b.id))
    );

    return c.json(
      {
        updatedCount: updatedBooks.length,
        sidecarsWritten,
        items: updatedBooks.map((b) =>
          serializeBookSummary(
            b,
            progressByBook.get(b.id),
            updatedRelMap.get(b.id),
            orgStatusMap.get(b.id) ?? null,
            undefined,
            { trackOffsetSec: trackOffsets.get(b.id) ?? 0 }
          )
        ),
      },
      200
    );
  });

  // 3. Batch Delete (Admin only)
  router.openapi(batchDeleteRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const uniqueIds = Array.from(new Set(body.bookIds));
    const effectiveMode = body.mode ?? (body.deleteFiles ? 'permanent' : 'db_only');

    if (effectiveMode === 'recycle_bin') {
      const res = moveBooksToRecycleBin(deps, uniqueIds, auth.userId, auth.username);
      return c.json(
        {
          deletedCount: res.trashedCount,
          trashedCount: res.trashedCount,
          filesDeletedCount: res.filesMovedCount,
          deletedBookIds: res.trashedBookIds,
          warnings: res.warnings,
        },
        200
      );
    }

    const selectedSet = new Set(uniqueIds);
    const shouldDeleteFiles = effectiveMode === 'permanent';

    const targetBooks = deps.db.select().from(books).where(inArray(books.id, uniqueIds)).all();

    if (targetBooks.length === 0) {
      return c.json(
        {
          deletedCount: 0,
          trashedCount: 0,
          filesDeletedCount: 0,
          deletedBookIds: [],
          warnings: [],
        },
        200
      );
    }

    const warnings: string[] = [];
    let filesDeletedCount = 0;

    if (shouldDeleteFiles) {
      const allBooksInDb = deps.db.select().from(books).all();
      const nonSelectedBooks = allBooksInDb.filter((b) => !selectedSet.has(b.id));

      for (const book of targetBooks) {
        const rootDir = resolve(getBookRootDir(deps.db, deps.config, book));
        const absBookPath = resolvePathInsideRoot(rootDir, book.relativePath, { strict: true });

        if (!absBookPath) {
          warnings.push(`Skipped deleting files for "${book.title}": unsafe path`);
          continue;
        }

        const isStandaloneFile =
          AUDIO_EXTENSIONS.has(extname(book.relativePath).toLowerCase()) &&
          isStandaloneFileBook(book.relativePath, { absBookPath });
        try {
          if (isStandaloneFile) {
            if (existsSync(absBookPath)) {
              rmSync(absBookPath, { force: true });
              filesDeletedCount++;
            }
            const sidecarMeta = resolveSidecarMetadataPath(rootDir, book.relativePath);
            if (sidecarMeta && existsSync(sidecarMeta)) {
              rmSync(sidecarMeta, { force: true });
            }
            for (const ext of ['.jpg', '.png', '.webp'] as const) {
              const sidecarCover = resolveSidecarCoverPath(rootDir, book.relativePath, ext);
              if (sidecarCover && existsSync(sidecarCover)) {
                rmSync(sidecarCover, { force: true });
              }
            }
          } else {
            // Safety guard: check if any non-selected book lives inside this directory
            const hasNestedOtherBook = nonSelectedBooks.some((other) => {
              const otherRoot = resolve(getBookRootDir(deps.db, deps.config, other));
              const otherAbs = resolve(otherRoot, other.relativePath);
              return isInsideRoot(absBookPath, otherAbs);
            });

            if (hasNestedOtherBook) {
              const bookTracks = deps.db
                .select()
                .from(tracks)
                .where(eq(tracks.bookId, book.id))
                .all();
              let deletedAny = false;
              for (const t of bookTracks) {
                const trackRoot = resolve(getTrackRootDir(deps.db, deps.config, t));
                const trackAbs = resolve(trackRoot, t.relativePath);
                if (
                  isStrictlyInsideRoot(trackRoot, trackAbs) &&
                  existsSync(trackAbs) &&
                  statSync(trackAbs).isFile()
                ) {
                  rmSync(trackAbs, { force: true });
                  deletedAny = true;
                }
              }
              if (deletedAny) filesDeletedCount++;
              warnings.push(
                `Kept shared folder for "${book.title}" because another book exists inside it (deleted audio files only).`
              );
            } else if (existsSync(absBookPath)) {
              rmSync(absBookPath, { recursive: true, force: true });
              filesDeletedCount++;
            }
          }
        } catch (err) {
          warnings.push(
            `Failed to delete files for "${book.title}": ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    }

    const targetIds = targetBooks.map((b) => b.id);
    const tx = deps.sqlite.transaction(() => {
      archiveBooksUserData(deps.db, targetIds);
      deps.db.delete(books).where(inArray(books.id, targetIds)).run();
      cleanupOrphanedEntities(deps.db);
    });
    tx();

    // Clean up cached cover images
    for (const b of targetBooks) {
      const coverAbs = resolveCoverPath(deps.config.coversDir, b.coverPath);
      if (coverAbs) {
        try {
          rmSync(coverAbs, { force: true });
        } catch {
          // ignore
        }
      }
      invalidateCoverThumbnail(deps.config.coversDir, b.id);
    }

    deps.events.emitLibraryUpdated('prune');

    return c.json(
      {
        deletedCount: targetIds.length,
        trashedCount: 0,
        filesDeletedCount,
        deletedBookIds: targetIds,
        warnings,
      },
      200
    );
  });

  // 3b. Async Batch Delete / Trash (Admin only, 202 Accepted)
  const batchDeleteStartRoute = createRoute({
    method: 'post',
    path: '/delete/start',
    tags: ['Batch'],
    summary: 'Start an asynchronous batch delete/trash job (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              bookIds: z.array(z.string().uuid()).min(1).max(2000),
              mode: z.enum(['recycle_bin', 'db_only', 'delete_files']).optional(),
              deleteFiles: z.boolean().optional(),
            }),
          },
        },
      },
    },
    responses: {
      202: {
        description: 'Batch delete job started',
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

  router.openapi(batchDeleteStartRoute, (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const mode = body.mode ?? (body.deleteFiles ? 'delete_files' : 'recycle_bin');
    const job = deps.batchJobs.startBatchDeleteJob(body.bookIds, {
      mode,
      actorUserId: auth?.userId ?? null,
      actorUsername: auth?.username ?? null,
    });
    return c.json(job, 202);
  });

  // 4. Batch Quick Embed Metadata (Admin only)
  router.openapi(batchEmbedRoute, (c) => {
    const body = c.req.valid('json');
    const job = deps.batchJobs.startBatchEmbed(body.bookIds, {
      embedCover: body.embedCover,
    });
    return c.json(job, 202);
  });

  // 5. Batch Quick Match (Admin only)
  router.openapi(batchQuickMatchRoute, (c) => {
    const body = c.req.valid('json');
    const job = deps.batchJobs.startBatchQuickMatch(body.bookIds, {
      region: body.region,
      provider: body.provider,
      overwriteFields: body.overwriteFields,
      overwriteFieldList: body.overwriteFieldList,
      overwriteCover: body.overwriteCover,
      skipMatched: body.skipMatched,
      skipIfAsin: body.skipIfAsin,
      writeSidecar: body.writeSidecar,
      excludeTranslators: body.excludeTranslators,
    });
    return c.json(job, 202);
  });

  // 6. Batch Re-Scan (Admin only)
  router.openapi(batchRescanRoute, (c) => {
    const body = c.req.valid('json');
    const job = deps.batchJobs.startBatchRescan(body.bookIds, {
      rescanMetadata: body.rescanMetadata,
    });
    return c.json(job, 202);
  });

  // 6b. Batch Import from Embedded Audio File Metadata (Admin only)
  router.openapi(batchImportFileMetadataRoute, (c) => {
    const body = c.req.valid('json');
    let targetBookIds: string[];

    if (body.bookIds && body.bookIds.length > 0) {
      targetBookIds = body.bookIds;
    } else if (body.libraryId) {
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(and(eq(books.libraryId, body.libraryId), isNull(books.missingAt)))
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    } else {
      targetBookIds = [];
    }

    if (targetBookIds.length === 0) {
      return c.json({ error: 'No active audiobooks found to import metadata for' }, 400);
    }

    const job = deps.batchJobs.startBatchImportFileMetadata(targetBookIds, {
      writeSidecar: body.writeSidecar,
      importCover: body.importCover,
    });
    return c.json(job, 202);
  });

  // 6c. Batch Check Embedded Audio File Metadata Sync (Admin only)
  router.openapi(batchCheckFileMetadataRoute, (c) => {
    const body = c.req.valid('json');
    let targetBookIds: string[];

    if (body.bookIds && body.bookIds.length > 0) {
      targetBookIds = body.bookIds;
    } else if (body.libraryId) {
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(and(eq(books.libraryId, body.libraryId), isNull(books.missingAt)))
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    } else {
      targetBookIds = [];
    }

    if (targetBookIds.length === 0) {
      return c.json({ error: 'No active audiobooks found to check metadata for' }, 400);
    }

    const job = deps.batchJobs.startBatchCheckFileMetadata(targetBookIds, {
      onlyUnchecked: body.onlyUnchecked,
    });
    return c.json(job, 202);
  });

  // 6c-2. Batch Sync metadata.json Sidecars (Admin only)
  router.openapi(batchSyncSidecarsRoute, (c) => {
    const body = c.req.valid('json') ?? { skipUpToDate: true };
    const scope =
      body.scope ??
      (body.onlyMatched === false
        ? 'all'
        : body.onlyMatched === true
          ? 'matched'
          : 'matched_or_analyzed');
    const skipUpToDate = body.skipUpToDate ?? true;
    let targetBookIds: string[];

    if (body.bookIds && body.bookIds.length > 0) {
      targetBookIds = body.bookIds;
    } else {
      const conditions = [isNull(books.missingAt), isNull(books.trashedAt)];
      if (body.libraryId) {
        conditions.push(eq(books.libraryId, body.libraryId));
      }
      if (scope === 'matched') {
        conditions.push(or(isNotNull(books.matchedSource), isNotNull(books.matchedAt))!);
      } else if (scope === 'matched_or_analyzed') {
        conditions.push(
          or(
            isNotNull(books.matchedSource),
            isNotNull(books.matchedAt),
            isNotNull(books.loudnessI)
          )!
        );
      }
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(and(...conditions))
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    }

    if (targetBookIds.length === 0) {
      return c.json(
        {
          error:
            scope === 'matched'
              ? 'No matched audiobooks found to sync metadata.json for'
              : scope === 'matched_or_analyzed'
                ? 'No matched or loudness-analyzed audiobooks found to sync metadata.json for'
                : 'No active audiobooks found to sync metadata.json for',
        },
        400
      );
    }

    const job = deps.batchJobs.startBatchSyncSidecars(targetBookIds, {
      scope,
      skipUpToDate,
    });
    return c.json(job, 202);
  });

  // 6d. Batch Analyze Loudness (Admin only)
  router.openapi(batchAnalyzeLoudnessRoute, (c) => {
    const body = c.req.valid('json') ?? {};
    let targetBookIds: string[];

    if (body.bookIds && body.bookIds.length > 0) {
      targetBookIds = body.bookIds;
    } else if (body.libraryId) {
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(
          and(eq(books.libraryId, body.libraryId), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    } else {
      targetBookIds = deps.db
        .select({ id: books.id })
        .from(books)
        .where(and(isNull(books.missingAt), isNull(books.trashedAt)))
        .orderBy(asc(books.title))
        .all()
        .map((b) => b.id);
    }

    if (targetBookIds.length === 0) {
      return c.json({ error: 'No active audiobooks found to analyze loudness for' }, 400);
    }

    const job = deps.batchJobs.startBatchAnalyzeLoudness(targetBookIds, {
      force: body.force,
    });
    return c.json(job, 202);
  });

  // 7. Batch Jobs status (Admin sees global jobs + own user-scoped jobs; non-admin sees only own user-scoped jobs)
  router.post('/convert', requireAdmin, async (c) => {
    const auth = c.get('auth');
    const body = (await c.req.json().catch(() => null)) as {
      bookIds?: unknown;
      format?: unknown;
      bitrate?: unknown;
      mono?: unknown;
      sourceVersionId?: unknown;
      originalHandling?: unknown;
    } | null;

    if (!body || !Array.isArray(body.bookIds) || body.bookIds.length === 0) {
      return c.json({ error: 'bookIds must be a non-empty array' }, 400);
    }
    const bookIds = body.bookIds.filter(
      (id): id is string => typeof id === 'string' && id.length > 0
    );
    if (bookIds.length === 0) {
      return c.json({ error: 'bookIds must contain valid book IDs' }, 400);
    }
    if (body.format !== 'm4b' && body.format !== 'opus') {
      return c.json({ error: 'format must be "m4b" or "opus"' }, 400);
    }
    const validBitrates =
      body.format === 'm4b' ? ['auto', '64k', '96k', '128k'] : ['auto', '32k', '48k', '64k'];
    const bitrate =
      typeof body.bitrate === 'string' && validBitrates.includes(body.bitrate)
        ? (body.bitrate as 'auto' | '32k' | '48k' | '64k' | '96k' | '128k')
        : body.format === 'm4b'
          ? 'auto'
          : '48k';

    const sourceVersionId =
      typeof body.sourceVersionId === 'string' && body.sourceVersionId.length > 0
        ? body.sourceVersionId
        : undefined;
    const originalHandling =
      body.originalHandling === 'keep' || body.originalHandling === 'recycle'
        ? body.originalHandling
        : 'keep';

    try {
      const job = deps.batchJobs.startBatchConvert(bookIds, {
        format: body.format,
        bitrate,
        mono: Boolean(body.mono && body.format === 'opus'),
        sourceVersionId,
        originalHandling,
        actor: { userId: auth.userId, username: auth.username },
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof BatchJobConflictError) {
        return c.json({ error: err.message }, 409);
      }
      throw err;
    }
  });

  router.openapi(listBatchJobsRoute, (c) => {
    const auth = c.get('auth');
    const all = deps.batchJobs.listJobs();
    const visible = all.filter((j) =>
      j.ownerUserId ? j.ownerUserId === auth.userId : auth.role === 'admin'
    );
    return c.json({ items: visible }, 200);
  });

  router.openapi(getBatchJobRoute, (c) => {
    const auth = c.get('auth');
    const { jobId } = c.req.valid('param');
    const job = deps.batchJobs.getJob(jobId);
    if (!job) {
      if (auth.role !== 'admin') {
        return c.json({ error: 'Admin access required' }, 403);
      }
      return c.json({ error: 'Batch job not found' }, 404);
    }
    const allowed = job.ownerUserId ? job.ownerUserId === auth.userId : auth.role === 'admin';
    if (!allowed) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    return c.json(job, 200);
  });

  router.openapi(cancelBatchJobRoute, async (c) => {
    const auth = c.get('auth');
    const { jobId } = c.req.valid('param');
    const existing = deps.batchJobs.getJob(jobId);
    if (!existing) {
      if (auth.role !== 'admin') {
        return c.json({ error: 'Admin access required' }, 403);
      }
      return c.json({ error: 'Batch job not found' }, 404);
    }
    const allowed = existing.ownerUserId
      ? existing.ownerUserId === auth.userId
      : auth.role === 'admin';
    if (!allowed) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    const result = await deps.batchJobs.cancelJob(jobId);
    if (result.outcome === 'not_found') {
      return c.json({ error: 'Batch job not found' }, 404);
    }
    if (result.outcome === 'not_running') {
      return c.json(
        {
          error: 'Batch job is not currently running',
          job: result.job,
        },
        409
      );
    }
    if (result.outcome === 'cancelling') {
      return c.json(result.job, 202);
    }
    return c.json(result.job, 200);
  });

  // 8. Batch Download ZIP (Any authenticated user with download permission; supports JSON or native form POST)
  router.post('/download', async (c) => {
    const auth = c.get('auth');
    if (!canUserDownload(auth)) {
      return c.json({ error: 'Download permission required' }, 403);
    }
    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    let rawBookIds: unknown = null;

    if (contentType.includes('application/json')) {
      try {
        const parsed = z
          .object({ bookIds: z.array(z.string()).optional() })
          .safeParse(await c.req.json());
        if (!parsed.success) {
          return c.json({ error: 'Invalid JSON body' }, 400);
        }
        rawBookIds = parsed.data.bookIds;
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    } else if (
      contentType.includes('application/x-www-form-urlencoded') ||
      contentType.includes('multipart/form-data')
    ) {
      const form = await c.req.parseBody();
      const field = form['bookIds'];
      if (typeof field === 'string') {
        const trimmed = field.trim();
        if (trimmed.startsWith('[')) {
          try {
            rawBookIds = JSON.parse(trimmed);
          } catch {
            return c.json({ error: 'Invalid bookIds JSON' }, 400);
          }
        } else {
          rawBookIds = trimmed
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        }
      } else if (Array.isArray(field)) {
        rawBookIds = field.filter((v): v is string => typeof v === 'string');
      }
    } else {
      return c.json({ error: 'Unsupported Content-Type' }, 400);
    }

    const parsedIds = BatchBookIdsSchema.safeParse(rawBookIds);
    if (!parsedIds.success) {
      return c.json({ error: 'Provide between 1 and 5000 valid book IDs' }, 400);
    }

    const uniqueIds = Array.from(new Set(parsedIds.data));
    const foundBooks = deps.db
      .select()
      .from(books)
      .where(and(inArray(books.id, uniqueIds), isNull(books.missingAt)))
      .all()
      .filter((b) => canAccessBook(auth, b));

    if (foundBooks.length === 0) {
      return c.json({ error: 'No matching audiobooks found' }, 404);
    }

    // Preserve requested order
    const bookById = new Map(foundBooks.map((b) => [b.id, b]));
    const orderedBooks = uniqueIds
      .map((id) => bookById.get(id))
      .filter((b): b is NonNullable<typeof b> => Boolean(b));

    const foundIds = orderedBooks.map((b) => b.id);
    const activeTracks = deps.db
      .select()
      .from(tracks)
      .where(and(inArray(tracks.bookId, foundIds), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();

    const tracksByBook = new Map<string, typeof activeTracks>();
    for (const t of activeTracks) {
      const list = tracksByBook.get(t.bookId) ?? [];
      list.push(t);
      tracksByBook.set(t.bookId, list);
    }

    const entries: ZipStreamEntry[] = [];
    const usedFolderNames = new Map<string, number>();

    for (const book of orderedBooks) {
      const bookTracks = tracksByBook.get(book.id) ?? [];
      const baseFolder = sanitizeZipSegment(book.title, 'audiobook');
      const count = (usedFolderNames.get(baseFolder.toLowerCase()) ?? 0) + 1;
      usedFolderNames.set(baseFolder.toLowerCase(), count);
      const folderName = count === 1 ? baseFolder : `${baseFolder} (${count})`;

      const usedFileNames = new Map<string, number>();

      for (const track of bookTracks) {
        const trackRoot = resolve(getTrackRootDir(deps.db, deps.config, track));
        const absPath = resolvePathInsideRoot(trackRoot, track.relativePath, { strict: true });
        if (!absPath || !existsSync(absPath)) continue;

        let stat;
        try {
          stat = statSync(absPath);
          if (!stat.isFile()) continue;
        } catch {
          continue;
        }

        const safeName = sanitizeZipSegment(track.filename, `track-${track.trackIndex + 1}`);
        const nameCount = (usedFileNames.get(safeName.toLowerCase()) ?? 0) + 1;
        usedFileNames.set(safeName.toLowerCase(), nameCount);
        let finalFileName = safeName;
        if (nameCount > 1) {
          const ext = extname(safeName);
          const stem = ext ? safeName.slice(0, -ext.length) : safeName;
          finalFileName = `${stem} (${nameCount})${ext}`;
        }

        entries.push({
          archivePath: `${folderName}/${finalFileName}`,
          absPath,
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
        });
      }
    }

    if (entries.length === 0) {
      return c.json(
        { error: 'No downloadable audio files found for the selected audiobooks' },
        404
      );
    }

    const zipFilename =
      orderedBooks.length === 1
        ? `${sanitizeZipSegment(orderedBooks[0]!.title, 'audiobook')}.zip`
        : `audiobooks-${orderedBooks.length}-items.zip`;

    const stream = createStoreZipStream(entries, { signal: c.req.raw.signal });
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${zipFilename.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(zipFilename)}`,
        'Cache-Control': 'no-store',
      },
    });
  });

  return router;
}
