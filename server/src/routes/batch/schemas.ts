import { createRoute, z } from '@hono/zod-openapi';
import { tolerateOptionalJsonBody } from '../../middleware/optional-json-body';
import { QUICK_MATCH_OVERWRITE_FIELDS } from '../../services/batch-jobs';
import {
  AudibleRegionSchema,
  BatchJobSchema,
  BookSummarySchema,
  BookVersionIdSchema,
  ConvertSourceInfoSchema,
  ErrorSchema,
  ProgressSchema,
  QuickMatchProviderSchema,
} from '../schemas';

export const BatchBookIdsSchema = z.array(z.string().uuid()).min(1).max(5000);

export const ListPatchModeSchema = z.enum(['replace', 'add', 'remove']);

export const StringListPatchSchema = z.object({
  mode: ListPatchModeSchema,
  values: z.array(z.string().trim().min(1).max(200)),
});

export const SeriesPatchSchema = z.object({
  mode: ListPatchModeSchema,
  name: z.string().trim().max(300).nullable(),
});

export const BatchProgressBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    isFinished: z.boolean(),
    finishedAt: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .openapi('BatchProgressRequest');

export const BatchMetadataBodySchema = z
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
      dramatized: z.boolean().optional(),
    }),
    writeSidecar: z.boolean().optional().default(true),
  })
  .openapi('BatchMetadataRequest');

export const BatchDeleteBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    deleteFiles: z.boolean().optional().default(false),
    mode: z.enum(['recycle_bin', 'permanent', 'delete_files', 'db_only']).optional(),
    batchLabel: z.string().trim().min(1).max(120).optional(),
  })
  .openapi('BatchDeleteRequest');

export const BatchEmbedBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    embedCover: z.boolean().optional().default(true),
  })
  .openapi('BatchEmbedRequest');

export const QuickMatchOverwriteFieldSchema = z.enum(QUICK_MATCH_OVERWRITE_FIELDS);

export const BatchManualMatchBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    action: z.enum(['mark', 'clear']),
    includeProviderMatched: z.boolean().optional().default(false),
    writeSidecar: z.boolean().optional().default(true),
  })
  .openapi('BatchManualMatchRequest');

export const BatchQuickMatchBodySchema = z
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

export const BatchRescanBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema,
    rescanMetadata: z.boolean().optional().default(true),
  })
  .openapi('BatchRescanRequest');

export const BatchImportFileMetadataBodySchema = z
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

export const BatchCheckFileMetadataBodySchema = z
  .object({
    bookIds: BatchBookIdsSchema.optional(),
    libraryId: z.string().uuid().optional(),
    onlyUnchecked: z.boolean().optional().default(false),
  })
  .refine((v) => Boolean((v.bookIds && v.bookIds.length > 0) || v.libraryId), {
    message: 'Provide either bookIds or libraryId',
  })
  .openapi('BatchCheckFileMetadataRequest');

export const BatchSyncSidecarsBodySchema = z
  .object({
    bookIds: z.array(z.string().uuid()).min(1).max(2000).optional(),
    libraryId: z.string().uuid().optional(),
    scope: z.enum(['matched_or_analyzed', 'matched', 'all']).optional(),
    onlyMatched: z.boolean().optional(),
    skipUpToDate: z.boolean().optional().default(true),
  })
  .openapi('BatchSyncSidecarsRequest');

export const BatchAnalyzeLoudnessBodySchema = z
  .object({
    bookIds: z.array(z.string().uuid()).min(1).max(2000).optional(),
    libraryId: z.string().uuid().optional(),
    force: z.boolean().optional(),
  })
  .openapi('BatchAnalyzeLoudnessRequest');

export const batchProgressRoute = createRoute({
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

export const batchManualMatchRoute = createRoute({
  method: 'post',
  path: '/manual-match',
  tags: ['Batch Operations'],
  summary: 'Mark multiple audiobooks as manually verified or clear their match status (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: BatchManualMatchBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated match status for selected audiobooks',
      content: {
        'application/json': {
          schema: z.object({
            updatedCount: z.number().int().nonnegative(),
            skippedCount: z.number().int().nonnegative(),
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

export const batchMetadataRoute = createRoute({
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

export const batchDeleteRoute = createRoute({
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

export const batchDeleteStartRoute = createRoute({
  method: 'post',
  path: '/delete/start',
  tags: ['Batch Operations'],
  summary: 'Start an asynchronous batch delete/trash job (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            bookIds: z.array(z.string().uuid()).min(1).max(2000),
            mode: z.enum(['recycle_bin', 'db_only', 'delete_files', 'permanent']).optional(),
            deleteFiles: z.boolean().optional(),
            batchLabel: z.string().trim().min(1).max(120).optional(),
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

export const batchEmbedRoute = createRoute({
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

export const batchQuickMatchRoute = createRoute({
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

export const batchRescanRoute = createRoute({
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

export const batchImportFileMetadataRoute = createRoute({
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

export const batchCheckFileMetadataRoute = createRoute({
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

export const batchSyncSidecarsRoute = createRoute({
  method: 'post',
  path: '/sync-sidecars',
  tags: ['Batch Operations'],
  summary:
    'Queue background write/backfill of metadata.json sidecars (including match status) for matched books or a library (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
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

export const batchAnalyzeLoudnessRoute = createRoute({
  method: 'post',
  path: '/analyze-loudness',
  tags: ['Batch Operations'],
  summary:
    'Queue background EBU R128 loudness analysis for unanalyzed or selected books (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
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

export const BatchRefreshRatingsBodySchema = z
  .object({
    bookIds: z.array(z.string().uuid()).min(1).max(500).optional(),
    seriesIds: z.array(z.string().uuid()).min(1).max(500).optional(),
    libraryId: z.string().uuid().optional(),
    onlyMissing: z.boolean().optional().default(false),
    region: AudibleRegionSchema.optional().default('us'),
    scopeLabel: z.string().max(120).optional(),
  })
  .openapi('BatchRefreshRatingsRequest');

export const batchRefreshRatingsRoute = createRoute({
  method: 'post',
  path: '/refresh-ratings',
  tags: ['Batch Operations'],
  summary: 'Queue background rating refresh from metadata providers (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      content: { 'application/json': { schema: BatchRefreshRatingsBodySchema } },
      required: false,
    },
  },
  responses: {
    202: {
      description: 'Batch rating refresh job started',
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

export const BatchConvertInfoBodySchema = z.object({
  bookIds: z.array(z.string().uuid()).min(1).max(500),
});

export const batchConvertInfoRoute = createRoute({
  method: 'post',
  path: '/convert-info',
  tags: ['Batch Operations'],
  summary: 'Inspect conversion source info for a batch of books (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: BatchConvertInfoBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Conversion source info per book',
      content: {
        'application/json': {
          schema: z.object({
            items: z.record(z.string(), ConvertSourceInfoSchema),
          }),
        },
      },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const ConvertBitrateSchema = z.enum(['auto', '32k', '48k', '64k', '96k', '128k']);

export const BatchConvertBodySchema = z.object({
  bookIds: z.array(z.string().uuid()).min(1).max(500),
  format: z.enum(['m4b', 'opus']),
  bitrate: ConvertBitrateSchema.optional(),
  mono: z.boolean().optional(),
  sourceVersionId: BookVersionIdSchema.optional(),
  originalHandling: z.enum(['keep', 'recycle']).optional().default('keep'),
  perBookOptions: z
    .record(
      z.string(),
      z.object({
        bitrate: ConvertBitrateSchema.optional(),
        mono: z.boolean().optional(),
      })
    )
    .optional(),
});

export const batchConvertRoute = createRoute({
  method: 'post',
  path: '/convert',
  tags: ['Batch Operations'],
  summary: 'Queue background audio conversion for a batch of books (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: BatchConvertBodySchema } },
    },
  },
  responses: {
    202: {
      description: 'Batch conversion job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Conflicting job running',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export const listBatchJobsRoute = createRoute({
  method: 'get',
  path: '/jobs',
  tags: ['Batch Operations'],
  summary: 'List active and recent batch jobs',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      limit: z.coerce.number().int().min(1).max(100).optional(),
      offset: z.coerce.number().int().min(0).optional(),
      status: z.string().max(40).optional(),
      kind: z.string().max(60).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Batch jobs list',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(BatchJobSchema),
            dismissedJobIds: z.array(z.string()),
            total: z.number().int().optional(),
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

export const getBatchJobRoute = createRoute({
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

export const cancelBatchJobRoute = createRoute({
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

export const pauseBatchJobRoute = createRoute({
  method: 'post',
  path: '/jobs/{jobId}/pause',
  tags: ['Batch Operations'],
  summary: 'Pause a running or queued batch job at the next item boundary',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      jobId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Batch job paused',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    202: {
      description: 'Batch job pause requested and waiting for current item to finish',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Batch job not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Batch job cannot be paused',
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

export const resumeBatchJobRoute = createRoute({
  method: 'post',
  path: '/jobs/{jobId}/resume',
  tags: ['Batch Operations'],
  summary: 'Resume a paused batch job',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      jobId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Batch job resumed (running or queued)',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Batch job not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Batch job cannot be resumed',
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

export const retryBatchJobRoute = createRoute({
  method: 'post',
  path: '/jobs/{jobId}/retry',
  tags: ['Batch Operations'],
  summary: 'Retry a cancelled, failed, or partially failed batch job',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      jobId: z.string().uuid(),
    }),
  },
  responses: {
    202: {
      description: 'Retried batch job queued or started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Forbidden',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Batch job not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Batch job cannot be retried',
      content: {
        'application/json': {
          schema: z.object({
            error: z.string(),
            job: BatchJobSchema.optional(),
          }),
        },
      },
    },
  },
});

export const dismissBatchJobRoute = createRoute({
  method: 'post',
  path: '/jobs/{jobId}/dismiss',
  tags: ['Batch Operations'],
  summary: 'Dismiss a finished batch job for the current user (synced across devices)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      jobId: z.string().min(1),
    }),
  },
  responses: {
    200: {
      description: 'Batch job dismissed',
      content: {
        'application/json': {
          schema: z.object({
            dismissed: z.literal(true),
            jobId: z.string(),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    409: {
      description: 'Cannot dismiss a running batch job',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export const dismissFinishedBatchJobsRoute = createRoute({
  method: 'post',
  path: '/jobs/dismiss-finished',
  tags: ['Batch Operations'],
  summary: 'Dismiss finished batch jobs for the current user (synced across devices)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              jobIds: z.array(z.string().min(1)).max(100).optional(),
            })
            .optional(),
        },
      },
      required: false,
    },
  },
  responses: {
    200: {
      description: 'Finished batch jobs dismissed',
      content: {
        'application/json': {
          schema: z.object({
            dismissedJobIds: z.array(z.string()),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

export const BatchAudioIdentifyResultSchema = z
  .object({
    provider: z.enum(['gemini', 'openai_compatible']),
    model: z.string(),
    title: z.string().nullable(),
    subtitle: z.string().nullable(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    series: z.string().nullable(),
    seriesIndex: z.string().nullable(),
    publisher: z.string().nullable(),
    publishedYear: z.number().int().nullable(),
    abridged: z.boolean().nullable(),
    dramatized: z.boolean().nullable(),
    transcript: z.string(),
    elapsedMs: z.number().int().nonnegative(),
  })
  .openapi('BatchAudioIdentifyResult');

export const getAudioIdentifyJobResultRoute = createRoute({
  method: 'get',
  path: '/jobs/{jobId}/audio-identify-result',
  tags: ['Batch Operations'],
  summary: 'Get the completed audio identification result for an identify_audio job (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      jobId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Completed audio identification result',
      content: {
        'application/json': {
          schema: BatchAudioIdentifyResultSchema,
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Audio identification result not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});
