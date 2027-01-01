import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { safeClientError } from '../lib/error-response';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import { tolerateOptionalJsonBody } from '../middleware/optional-json-body';
import { recordActivity } from '../services/activity-log';
import {
  exportUserData,
  importUserData,
  PortableBookRefSchema,
  USER_DATA_SYNC_CATEGORIES,
  UserDataExportV1Schema,
  type UserDataSyncCategory,
  UserDataSyncCategorySchema,
  UserDataSyncModeSchema,
} from '../services/user-data-sync';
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
} from '../services/user-data-sync-assets';
import {
  createPinnedRemoteSyncFetch,
  type ExecuteRemoteSyncOutput,
  executeRemoteSyncWithToken,
  extractRemoteError,
  formatRemoteSyncFetchError,
  REMOTE_SYNC_MAX_AUTH_BYTES,
  RemoteSyncAlreadyRunningError,
  RemoteSyncError,
  type RemoteSyncProgressUpdate,
  type ResolvedRemoteSyncTarget,
  readJsonSafe,
  resolveRemoteSyncTarget,
  type UserDataRemoteDirection,
  UserDataRemoteDirectionSchema,
  UserRemoteSyncService,
} from '../services/user-remote-sync';
import type { AppDependencies, HonoEnv } from '../types';
import { BatchJobSchema, ErrorSchema } from './schemas';

const MAX_IMPORT_DECOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MiB cap against gzip bombs

const ExportQuerySchema = z.object({
  categories: z.string().optional(),
  since: z.string().datetime({ offset: true }).optional(),
  download: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});

const ImportBodySchema = z.object({
  snapshot: UserDataExportV1Schema,
  mode: UserDataSyncModeSchema.default('merge'),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
  dryRun: z.boolean().optional().default(false),
  expectAssetTransfers: z.boolean().optional().default(false),
});

const RemoteSyncBodySchema = z.object({
  remoteUrl: z.string().min(1).max(500),
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(500),
  direction: UserDataRemoteDirectionSchema,
  mode: UserDataSyncModeSchema.default('merge'),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
  dryRun: z.boolean().optional().default(false),
});

const ConnectAutoSyncBodySchema = z.object({
  remoteUrl: z.string().min(1).max(500),
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(500),
  direction: UserDataRemoteDirectionSchema.optional().default('bidirectional'),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
  autoSyncEnabled: z.boolean().optional().default(true),
  intervalMinutes: z.number().int().min(5).max(10080).optional().default(60),
});

const UpdateAutoSyncBodySchema = z.object({
  direction: UserDataRemoteDirectionSchema.optional(),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
  autoSyncEnabled: z.boolean().optional(),
  intervalMinutes: z.number().int().min(5).max(10080).optional(),
});

const RunAutoSyncBodySchema = z.object({
  dryRun: z.boolean().optional().default(false),
  direction: UserDataRemoteDirectionSchema.optional(),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
});

const CategorySyncStatsSchema = z
  .object({
    created: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    unmatched: z.number().int().nonnegative(),
  })
  .openapi('CategorySyncStats');

const BookMatchSummarySchema = z
  .object({
    totalSourceBooks: z.number().int().nonnegative(),
    matchedBooks: z.number().int().nonnegative(),
    unmatchedBooks: z.number().int().nonnegative(),
    matchBreakdown: z.object({
      fingerprint: z.number().int().nonnegative(),
      path: z.number().int().nonnegative(),
      asin: z.number().int().nonnegative(),
      isbn: z.number().int().nonnegative(),
      titleAuthor: z.number().int().nonnegative(),
    }),
    unmatchedSamples: z.array(
      z.object({
        title: z.string(),
        author: z.string().nullable(),
        relativePath: z.string(),
      })
    ),
  })
  .openapi('BookMatchSummary');

const UserDataSyncChangeItemSchema = z
  .object({
    category: UserDataSyncCategorySchema,
    action: z.enum(['created', 'updated']),
    label: z.string(),
    detail: z.string().optional(),
    bookId: z.string().optional(),
  })
  .openapi('UserDataSyncChangeItem');

const NeededBookCoverTransferSchema = z
  .object({
    sourceBookKey: z.string(),
    targetBookId: z.string(),
    expectedHash: z.string(),
    expectedMtimeMs: z.number(),
    expectedMime: z.string().nullable(),
    expectedCoverUpdatedAt: z.string().nullable().optional(),
  })
  .openapi('NeededBookCoverTransfer');

const NeededAuthorImageTransferSchema = z
  .object({
    sourceAuthorId: z.string(),
    authorNameLower: z.string(),
    targetAuthorId: z.string(),
    expectedHash: z.string(),
    expectedMtimeMs: z.number(),
  })
  .openapi('NeededAuthorImageTransfer');

const UserDataImportStatsSchema = z.object(
  Object.fromEntries(
    USER_DATA_SYNC_CATEGORIES.map((category) => [category, CategorySyncStatsSchema])
  ) as Record<UserDataSyncCategory, typeof CategorySyncStatsSchema>
);

const UserDataExportResponseSchema = UserDataExportV1Schema.extend({
  books: z.record(z.string(), PortableBookRefSchema),
}).openapi('UserDataExportSnapshot');

const NeededBookEbookTransferSchema = z
  .object({
    sourceBookKey: z.string(),
    sourceEbookId: z.string().optional(),
    targetBookId: z.string(),
    expectedSha256: z.string(),
    expectedFilename: z.string(),
    expectedLabel: z.string().nullable().optional(),
    expectedIsPrimary: z.boolean().optional(),
    expectedUpdatedAt: z.string(),
  })
  .openapi('NeededBookEbookTransfer');

const NeededBookEbookAlignmentTransferSchema = z
  .object({
    sourceBookKey: z.string(),
    targetBookId: z.string(),
    expectedEbookSha256: z.string(),
    expectedVersionId: z.string(),
    expectedWhisperModel: z.string().nullable(),
    expectedDurationMs: z.number().int().nullable(),
    expectedUpdatedAt: z.string(),
  })
  .openapi('NeededBookEbookAlignmentTransfer');

const UserDataImportResultSchema = z
  .object({
    dryRun: z.boolean(),
    mode: UserDataSyncModeSchema,
    categories: z.array(UserDataSyncCategorySchema),
    bookMatching: BookMatchSummarySchema,
    stats: UserDataImportStatsSchema,
    changes: z.array(UserDataSyncChangeItemSchema).optional(),
    totalChangeItems: z.number().int().nonnegative().optional(),
    neededBookCovers: z.array(NeededBookCoverTransferSchema).optional(),
    neededAuthorImages: z.array(NeededAuthorImageTransferSchema).optional(),
    neededBookEbooks: z.array(NeededBookEbookTransferSchema).optional(),
    neededBookEbookAlignments: z.array(NeededBookEbookAlignmentTransferSchema).optional(),
  })
  .openapi('UserDataImportResult');

const RemoteUserDataSyncResponseSchema = z
  .object({
    direction: UserDataRemoteDirectionSchema,
    remoteUrl: z.string(),
    remoteUser: z.object({ username: z.string() }),
    pullResult: UserDataImportResultSchema.optional(),
    pushResult: UserDataImportResultSchema.optional(),
    result: UserDataImportResultSchema,
  })
  .openapi('RemoteUserDataSyncResponse');

const UserAutoSyncSettingsSchema = z
  .object({
    connected: z.boolean(),
    remoteUrl: z.string().nullable(),
    remoteUsername: z.string().nullable(),
    direction: UserDataRemoteDirectionSchema,
    categories: z.array(UserDataSyncCategorySchema),
    autoSyncEnabled: z.boolean(),
    intervalMinutes: z.number().int().positive(),
    nextSyncAt: z.string().nullable(),
    lastSyncedAt: z.string().nullable(),
    lastStatus: z.enum(['completed', 'up_to_date', 'failed']).nullable(),
    lastSummary: z.string().nullable(),
    lastError: z.string().nullable(),
    isRunning: z.boolean(),
  })
  .openapi('UserAutoSyncSettings');

const RunAutoSyncResponseSchema = RemoteUserDataSyncResponseSchema.extend({
  settings: UserAutoSyncSettingsSchema,
}).openapi('RunAutoSyncResponse');

const ServerSyncJobResultResponseSchema = RemoteUserDataSyncResponseSchema.extend({
  settings: UserAutoSyncSettingsSchema.optional(),
}).openapi('ServerSyncJobResultResponse');

function formatSyncDirectionShort(direction: UserDataRemoteDirection): string {
  if (direction === 'bidirectional') return 'Bi-directional';
  if (direction === 'push') return 'Push';
  return 'Pull';
}

function formatSyncHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return rawUrl;
  }
}

function recordOneOffRemoteSyncActivity(
  deps: AppDependencies,
  params: {
    userId: string;
    username: string;
    baseUrl: string;
    remoteUsername: string;
    direction: UserDataRemoteDirection;
    mode: 'merge' | 'overwrite';
    categories: UserDataSyncCategory[];
    durationMs: number;
    syncOut: ExecuteRemoteSyncOutput;
  }
): void {
  const { syncOut, direction, baseUrl, remoteUsername, mode, categories, durationMs } = params;
  const pulledChanges = Object.values(syncOut.pullResult?.stats ?? {}).reduce(
    (sum, s) => sum + (s?.created ?? 0) + (s?.updated ?? 0),
    0
  );
  const pushedChanges = Object.values(syncOut.pushResult?.stats ?? {}).reduce(
    (sum, s) => sum + (s?.created ?? 0) + (s?.updated ?? 0),
    0
  );
  const totalChanges = pulledChanges + pushedChanges;
  const action =
    direction === 'bidirectional'
      ? 'user_data_remote_bidirectional'
      : direction === 'pull'
        ? 'user_data_remote_pull'
        : 'user_data_remote_push';
  const summaryVerb =
    direction === 'bidirectional'
      ? `Bi-directionally synced user data with ${baseUrl} (@${remoteUsername}) (${pulledChanges} pulled, ${pushedChanges} pushed)`
      : direction === 'pull'
        ? `Pulled user data from ${baseUrl} (@${remoteUsername}) (${mode}, ${pulledChanges} changes)`
        : `Pushed user data to ${baseUrl} (@${remoteUsername}) (${mode}, ${pushedChanges} changes)`;

  recordActivity(deps.db, {
    category: 'sync',
    action,
    status: totalChanges > 0 ? 'completed' : 'info',
    summary: summaryVerb,
    actorUserId: params.userId,
    actorUsername: params.username,
    details: {
      trigger: 'manual',
      remoteUrl: baseUrl,
      remoteUsername,
      direction,
      mode,
      categories,
      durationMs,
      pulledChanges,
      pushedChanges,
      ...(syncOut.pullResult
        ? {
            pull: {
              bookMatching: syncOut.pullResult.bookMatching,
              stats: syncOut.pullResult.stats,
              changes: syncOut.pullResult.changes ?? [],
              totalChangeItems: syncOut.pullResult.totalChangeItems ?? 0,
            },
          }
        : {}),
      ...(syncOut.pushResult
        ? {
            push: {
              bookMatching: syncOut.pushResult.bookMatching,
              stats: syncOut.pushResult.stats,
              changes: syncOut.pushResult.changes ?? [],
              totalChangeItems: syncOut.pushResult.totalChangeItems ?? 0,
            },
          }
        : {}),
    },
  });
}

function parseCategoriesParam(raw: string | undefined): {
  categories: UserDataSyncCategory[] | undefined;
  invalid: string[];
} {
  if (!raw?.trim()) return { categories: undefined, invalid: [] };
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const valid: UserDataSyncCategory[] = [];
  const invalid: string[] = [];
  for (const part of parts) {
    const parsed = UserDataSyncCategorySchema.safeParse(part);
    if (parsed.success) {
      if (!valid.includes(parsed.data)) valid.push(parsed.data);
    } else {
      invalid.push(part);
    }
  }
  return { categories: valid.length > 0 ? valid : undefined, invalid };
}

const exportRoute = createRoute({
  method: 'get',
  path: '/export',
  tags: ['User Data Sync'],
  summary: 'Export portable user-specific metadata snapshot',
  security: [{ BearerAuth: [] }],
  request: {
    query: ExportQuerySchema,
  },
  responses: {
    200: {
      description: 'Portable user data export snapshot (JSON)',
      content: { 'application/json': { schema: UserDataExportResponseSchema } },
    },
    400: {
      description: 'Invalid categories parameter',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const importRoute = createRoute({
  method: 'post',
  path: '/import',
  tags: ['User Data Sync'],
  summary: 'Import or preview (dryRun) a portable user-specific metadata snapshot',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ImportBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Import or dry-run preview summary',
      content: { 'application/json': { schema: UserDataImportResultSchema } },
    },
    400: {
      description: 'Invalid snapshot or options',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const remoteSyncRoute = createRoute({
  method: 'post',
  path: '/remote-sync',
  tags: ['User Data Sync'],
  summary: 'Directly pull, push, or bi-directionally sync user metadata with another server',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RemoteSyncBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Remote sync or dry-run preview result',
      content: { 'application/json': { schema: RemoteUserDataSyncResponseSchema } },
    },
    400: {
      description: 'Invalid remote URL or options',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized locally or on remote server',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Could not reach or communicate with remote server',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getAutoSyncRoute = createRoute({
  method: 'get',
  path: '/auto-sync',
  tags: ['User Data Sync'],
  summary: 'Get saved remote sync connection & auto-sync settings for the current user',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Saved auto-sync settings',
      content: { 'application/json': { schema: UserAutoSyncSettingsSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const connectAutoSyncRoute = createRoute({
  method: 'post',
  path: '/auto-sync/connect',
  tags: ['User Data Sync'],
  summary: 'Connect and save an encrypted revocable session for auto-sync',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ConnectAutoSyncBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Connected and saved auto-sync settings',
      content: { 'application/json': { schema: UserAutoSyncSettingsSchema } },
    },
    400: {
      description: 'Invalid URL or parameters',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Authentication failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Remote server unreachable',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateAutoSyncRoute = createRoute({
  method: 'patch',
  path: '/auto-sync',
  tags: ['User Data Sync'],
  summary: 'Update saved auto-sync schedule, direction, or categories',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateAutoSyncBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated auto-sync settings',
      content: { 'application/json': { schema: UserAutoSyncSettingsSchema } },
    },
    404: {
      description: 'No saved connection found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    500: {
      description: 'Failed to update auto-sync settings',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const runAutoSyncRoute = createRoute({
  method: 'post',
  path: '/auto-sync/run',
  tags: ['User Data Sync'],
  summary: 'Trigger a 1-click Smart Merge sync (or dry-run preview) using the saved connection',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: { 'application/json': { schema: RunAutoSyncBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Sync or dry-run preview result with updated settings',
      content: { 'application/json': { schema: RunAutoSyncResponseSchema } },
    },
    400: {
      description: 'Invalid request body',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Remote session expired or revoked',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'No saved connection found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Sync already in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Remote server error',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const disconnectAutoSyncRoute = createRoute({
  method: 'delete',
  path: '/auto-sync',
  tags: ['User Data Sync'],
  summary: 'Revoke remote sync session and delete saved auto-sync connection',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Disconnected auto-sync settings',
      content: { 'application/json': { schema: UserAutoSyncSettingsSchema } },
    },
  },
});

const runAutoSyncAsyncRoute = createRoute({
  method: 'post',
  path: '/auto-sync/run-async',
  tags: ['User Data Sync'],
  summary:
    'Start a background server sync job using the saved connection (streams via BatchJobToast)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: { 'application/json': { schema: RunAutoSyncBodySchema } },
    },
  },
  responses: {
    202: {
      description: 'Server sync batch job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid request body',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'No saved connection found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Sync already in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    503: {
      description: 'Background jobs unavailable',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const remoteSyncAsyncRoute = createRoute({
  method: 'post',
  path: '/remote-sync/async',
  tags: ['User Data Sync'],
  summary: 'Start a background one-off server-to-server sync job (streams via BatchJobToast)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RemoteSyncBodySchema } },
    },
  },
  responses: {
    202: {
      description: 'Server sync batch job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid remote URL or options',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Sync already in progress',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    503: {
      description: 'Background jobs unavailable',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getServerSyncJobResultRoute = createRoute({
  method: 'get',
  path: '/sync-jobs/{jobId}/result',
  tags: ['User Data Sync'],
  summary: 'Retrieve detailed sync summary for a completed manual server sync job',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      jobId: z.string().min(1).max(128),
    }),
  },
  responses: {
    200: {
      description: 'Detailed server sync result',
      content: { 'application/json': { schema: ServerSyncJobResultResponseSchema } },
    },
    404: {
      description: 'Sync job result not found or expired',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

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

export function createUserDataSyncRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);
  const getRemoteSyncService = () => {
    if (!deps.userRemoteSync) {
      deps.userRemoteSync = new UserRemoteSyncService(deps);
    }
    return deps.userRemoteSync;
  };

  router.use('*', requireAuth, requireAdmin);

  // Transparently decompress additive `Content-Encoding: gzip` bodies on POST /import
  // with a strict decompressed size limit to guard against gzip bombs.
  router.use('/import', async (c, next) => {
    const contentEncoding = (c.req.header('content-encoding') ?? '').toLowerCase();
    if (c.req.method === 'POST' && contentEncoding.includes('gzip')) {
      let compressed: Uint8Array;
      try {
        // Read directly from c.req.raw so Hono's c.req.bodyCache isn't populated with compressed bytes
        compressed = new Uint8Array(await c.req.raw.arrayBuffer());
      } catch {
        return c.json({ error: 'Failed to read compressed import payload' }, 400);
      }
      let decompressed: Uint8Array;
      try {
        // Use streaming DecompressionStream with hard byte cap so gzip bombs abort early
        const stream = new Response(Buffer.from(compressed)).body!.pipeThrough(
          new DecompressionStream('gzip')
        );
        const reader = stream.getReader();
        const chunks: Uint8Array[] = [];
        let totalBytes = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            totalBytes += value.byteLength;
            if (totalBytes > MAX_IMPORT_DECOMPRESSED_BYTES) {
              await reader.cancel().catch(() => {});
              return c.json(
                { error: 'Decompressed import payload exceeds maximum allowed size (50 MiB)' },
                413
              );
            }
            chunks.push(value);
          }
        }
        decompressed = new Uint8Array(totalBytes);
        let offset = 0;
        for (const chunk of chunks) {
          decompressed.set(chunk, offset);
          offset += chunk.byteLength;
        }
      } catch {
        return c.json({ error: 'Invalid gzip-encoded import payload' }, 400);
      }
      const nextHeaders = new Headers(c.req.raw.headers);
      nextHeaders.delete('content-encoding');
      nextHeaders.set('content-length', String(decompressed.byteLength));
      if (!nextHeaders.has('content-type')) {
        nextHeaders.set('content-type', 'application/json');
      }
      const rebuilt = new Request(c.req.raw.url, {
        method: c.req.raw.method,
        headers: nextHeaders,
        body: Buffer.from(decompressed),
      });
      c.req.raw = rebuilt;
      delete (c.req.bodyCache as Record<string, unknown>).arrayBuffer;
      delete (c.req.bodyCache as Record<string, unknown>).text;
      delete (c.req.bodyCache as Record<string, unknown>).json;
    }
    return next();
  });

  router.openapi(exportRoute, async (c) => {
    const auth = c.get('auth');
    const query = c.req.valid('query');
    const { categories, invalid } = parseCategoriesParam(query.categories);
    if (invalid.length > 0) {
      return c.json({ error: `Unknown export categories: ${invalid.join(', ')}` }, 400);
    }
    const snapshot = await exportUserData(deps, auth.userId, {
      categories,
      since: query.since,
    });
    c.header('X-Sync-Gzip-Import', '1');

    if (query.download) {
      const safeUser = auth.username.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'user';
      const dateStr = new Date().toISOString().slice(0, 10);
      c.header(
        'Content-Disposition',
        `attachment; filename="audiobook-user-data-${safeUser}-${dateStr}.json"`
      );
      c.header('Cache-Control', 'no-store');
    }

    return c.json(snapshot, 200);
  });

  router.openapi(importRoute, async (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const result = await importUserData(deps, auth.userId, body.snapshot, {
      mode: body.mode,
      categories: body.categories,
      dryRun: body.dryRun,
      expectAssetTransfers: body.expectAssetTransfers,
      auth,
      sessionId: auth.sessionId,
      actorUsername: auth.username,
      sourceLabel: `JSON (${body.snapshot.source.username})`,
    });
    return c.json(result, 200);
  });

  router.openapi(remoteSyncRoute, async (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    let target: ResolvedRemoteSyncTarget;
    try {
      target = await resolveRemoteSyncTarget(deps, body.remoteUrl);
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof RemoteSyncError
              ? err.message
              : 'Remote server URL must be a valid http:// or https:// URL.',
        },
        400
      );
    }
    const baseUrl = target.baseUrl;
    const fetchImpl = createPinnedRemoteSyncFetch(deps, target.resolvedAddresses);

    const categories = body.categories ?? [...USER_DATA_SYNC_CATEGORIES];
    const hasBinaryAssets =
      categories.includes('bookCovers') || categories.includes('authorSeriesProfiles');
    const syncSignal = AbortSignal.any([
      c.req.raw.signal,
      AbortSignal.timeout(hasBinaryAssets ? 300_000 : 120_000),
    ]);

    // 1. Authenticate against remote server
    let loginRes: Response;
    try {
      loginRes = await fetchImpl(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: body.username.trim(),
          password: body.password,
          deviceName: 'Advanced Audiobook Server Sync',
          setCookies: false,
        }),
        redirect: 'error',
        signal: AbortSignal.any([syncSignal, AbortSignal.timeout(15_000)]),
      });
    } catch (err) {
      return c.json(
        { error: formatRemoteSyncFetchError(err, 'Could not reach remote server') },
        502
      );
    }

    if (loginRes.status >= 300 && loginRes.status < 400) {
      return c.json(
        { error: 'Could not reach remote server: remote server returned a disallowed redirect.' },
        502
      );
    }

    let loginJson: unknown;
    try {
      loginJson = await readJsonSafe(loginRes, REMOTE_SYNC_MAX_AUTH_BYTES);
    } catch (err) {
      return c.json(
        { error: err instanceof RemoteSyncError ? err.message : 'Remote login response invalid' },
        502
      );
    }
    if (!loginRes.ok) {
      const msg = extractRemoteError(loginJson, `Remote login failed with HTTP ${loginRes.status}`);
      return c.json({ error: `Remote server authentication failed: ${msg}` }, 401);
    }

    const loginParsed = z
      .object({
        accessToken: z.string().min(1),
        refreshToken: z.string().min(1).optional(),
        user: z.object({ username: z.string() }).optional(),
      })
      .safeParse(loginJson);
    if (!loginParsed.success) {
      return c.json(
        { error: 'Remote server returned an unexpected login response. Verify the URL.' },
        502
      );
    }

    const { accessToken, refreshToken } = loginParsed.data;
    const remoteUsername = loginParsed.data.user?.username ?? body.username.trim();

    const startedAtMs = Date.now();
    try {
      const effectiveMode = body.direction === 'bidirectional' ? 'merge' : body.mode;
      const syncOut = await executeRemoteSyncWithToken(deps, auth.userId, {
        baseUrl,
        accessToken,
        remoteUsername,
        direction: body.direction,
        mode: effectiveMode,
        categories,
        dryRun: body.dryRun,
        sessionId: auth.sessionId,
        actorUsername: auth.username,
        signal: syncSignal,
      });

      if (!body.dryRun) {
        recordOneOffRemoteSyncActivity(deps, {
          userId: auth.userId,
          username: auth.username,
          baseUrl,
          remoteUsername,
          direction: body.direction,
          mode: effectiveMode,
          categories,
          durationMs: Date.now() - startedAtMs,
          syncOut,
        });
      }

      return c.json(syncOut, 200);
    } catch (err) {
      if (err instanceof RemoteSyncError) {
        const status = err.status === 401 ? 401 : err.status === 400 ? 400 : 502;
        return c.json({ error: err.message }, status);
      }
      return c.json(
        {
          error: safeClientError(err, 'Remote sync failed', {
            logContext: 'user-data-remote-sync',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    } finally {
      if (refreshToken) {
        try {
          await fetchImpl(`${baseUrl}/api/auth/logout`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ refreshToken }),
            redirect: 'error',
            signal: AbortSignal.timeout(5_000),
          });
        } catch {
          // Ignore logout cleanup failure
        }
      }
    }
  });

  // --- Saved Connection & Auto-Sync Routes ---

  router.openapi(getAutoSyncRoute, (c) => {
    const auth = c.get('auth');
    const settings = getRemoteSyncService().getSettings(auth.userId);
    return c.json(settings, 200);
  });

  router.openapi(connectAutoSyncRoute, async (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    try {
      const settings = await getRemoteSyncService().connect(auth.userId, body);
      return c.json(settings, 200);
    } catch (err) {
      if (err instanceof RemoteSyncError) {
        const status = err.status === 400 ? 400 : err.status === 401 ? 401 : 502;
        return c.json({ error: err.message }, status);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to connect', {
            logContext: 'user-data-auto-sync-connect',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }
  });

  router.openapi(updateAutoSyncRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    try {
      const settings = getRemoteSyncService().updateSettings(auth.userId, body);
      return c.json(settings, 200);
    } catch (err) {
      if (err instanceof RemoteSyncError && err.status === 404) {
        return c.json({ error: err.message }, 404);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to update auto-sync settings', {
            logContext: 'user-data-auto-sync-update',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        500
      );
    }
  });

  router.openapi(runAutoSyncRoute, async (c) => {
    const auth = c.get('auth');
    const parsedBody = c.req.valid('json') ?? { dryRun: false };

    try {
      const result = await getRemoteSyncService().runSavedSync(auth.userId, {
        dryRun: parsedBody.dryRun,
        trigger: 'manual',
        directionOverride: parsedBody.direction,
        categoriesOverride: parsedBody.categories,
        sessionId: auth.sessionId,
        actorUsername: auth.username,
        signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(300_000)]),
      });
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof RemoteSyncError) {
        const status =
          err.status === 400
            ? 400
            : err.status === 401
              ? 401
              : err.status === 404
                ? 404
                : err.status === 409
                  ? 409
                  : 502;
        return c.json({ error: err.message }, status);
      }
      return c.json(
        {
          error: safeClientError(err, 'Sync failed', {
            logContext: 'user-data-auto-sync-run',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }
  });

  router.openapi(disconnectAutoSyncRoute, async (c) => {
    const auth = c.get('auth');
    const settings = await getRemoteSyncService().disconnect(auth.userId);
    return c.json(settings, 200);
  });

  router.openapi(runAutoSyncAsyncRoute, async (c) => {
    const auth = c.get('auth');
    if (!deps.batchJobs) {
      return c.json({ error: 'Background jobs are not available on this server.' }, 503);
    }

    const parsedBody = c.req.valid('json') ?? { dryRun: false };

    const remoteSync = getRemoteSyncService();
    const currentSettings = remoteSync.getSettings(auth.userId);
    if (!currentSettings.connected || !currentSettings.remoteUrl) {
      return c.json({ error: 'No saved remote sync connection found. Connect first.' }, 404);
    }
    if (currentSettings.isRunning) {
      return c.json({ error: 'A remote sync is already running for your account.' }, 409);
    }

    const effectiveDirection = parsedBody.direction ?? currentSettings.direction;
    const label = `${formatSyncDirectionShort(effectiveDirection)} · ${formatSyncHost(currentSettings.remoteUrl)}`;

    try {
      const job = deps.batchJobs.startServerSyncJob({
        userId: auth.userId,
        label,
        executor: async ({ signal, onProgress }) => {
          const runResult = await remoteSync.runSavedSync(auth.userId, {
            dryRun: false,
            trigger: 'manual',
            directionOverride: parsedBody.direction,
            categoriesOverride: parsedBody.categories,
            sessionId: auth.sessionId,
            actorUsername: auth.username,
            signal,
            onProgress,
          });
          const { settings, ...output } = runResult;
          return { output, settings };
        },
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof RemoteSyncAlreadyRunningError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to start server sync job', {
            logContext: 'user-data-auto-sync-run-async',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    }
  });

  router.openapi(remoteSyncAsyncRoute, async (c) => {
    const auth = c.get('auth');
    if (!deps.batchJobs) {
      return c.json({ error: 'Background jobs are not available on this server.' }, 503);
    }

    const body = c.req.valid('json');
    let target: ResolvedRemoteSyncTarget;
    try {
      target = await resolveRemoteSyncTarget(deps, body.remoteUrl);
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof RemoteSyncError
              ? err.message
              : 'Remote server URL must be a valid http:// or https:// URL.',
        },
        400
      );
    }

    const baseUrl = target.baseUrl;
    const hostLabel = formatSyncHost(baseUrl);
    const categories = body.categories ?? [...USER_DATA_SYNC_CATEGORIES];
    const effectiveMode = body.direction === 'bidirectional' ? 'merge' : body.mode;
    const label = `${formatSyncDirectionShort(body.direction)} · ${hostLabel}`;

    try {
      const job = deps.batchJobs.startServerSyncJob({
        userId: auth.userId,
        label,
        executor: async ({ signal, onProgress }) => {
          const fetchImpl = createPinnedRemoteSyncFetch(deps, target.resolvedAddresses);
          const emit = (update: RemoteSyncProgressUpdate) => onProgress(update);

          emit({ stage: `Connecting to ${hostLabel}…`, percent: 3 });

          let loginRes: Response;
          try {
            loginRes = await fetchImpl(`${baseUrl}/api/auth/login`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                username: body.username.trim(),
                password: body.password,
                deviceName: 'Advanced Audiobook Server Sync',
                setCookies: false,
              }),
              redirect: 'error',
              signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
            });
          } catch (err) {
            if (signal.aborted) {
              throw new RemoteSyncError('Remote sync cancelled.', 499);
            }
            throw new RemoteSyncError(
              formatRemoteSyncFetchError(err, 'Could not reach remote server'),
              502
            );
          }

          if (loginRes.status >= 300 && loginRes.status < 400) {
            throw new RemoteSyncError(
              'Could not reach remote server: remote server returned a disallowed redirect.',
              502
            );
          }

          const loginJson = await readJsonSafe(loginRes, REMOTE_SYNC_MAX_AUTH_BYTES, signal);
          if (!loginRes.ok) {
            const msg = extractRemoteError(
              loginJson,
              `Remote login failed with HTTP ${loginRes.status}`
            );
            throw new RemoteSyncError(`Remote server authentication failed: ${msg}`, 401);
          }

          const loginParsed = z
            .object({
              accessToken: z.string().min(1),
              refreshToken: z.string().min(1).optional(),
              user: z.object({ username: z.string() }).optional(),
            })
            .safeParse(loginJson);
          if (!loginParsed.success) {
            throw new RemoteSyncError(
              'Remote server returned an unexpected login response. Verify the URL.',
              502
            );
          }

          const { accessToken, refreshToken } = loginParsed.data;
          const remoteUsername = loginParsed.data.user?.username ?? body.username.trim();
          const startedAtMs = Date.now();

          try {
            const syncOut = await executeRemoteSyncWithToken(deps, auth.userId, {
              baseUrl,
              accessToken,
              remoteUsername,
              direction: body.direction,
              mode: effectiveMode,
              categories,
              dryRun: false,
              sessionId: auth.sessionId,
              actorUsername: auth.username,
              signal,
              onProgress: emit,
            });

            recordOneOffRemoteSyncActivity(deps, {
              userId: auth.userId,
              username: auth.username,
              baseUrl,
              remoteUsername,
              direction: body.direction,
              mode: effectiveMode,
              categories,
              durationMs: Date.now() - startedAtMs,
              syncOut,
            });

            return { output: syncOut };
          } finally {
            if (refreshToken) {
              try {
                await fetchImpl(`${baseUrl}/api/auth/logout`, {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({ refreshToken }),
                  redirect: 'error',
                  signal: AbortSignal.timeout(5_000),
                });
              } catch {
                // Ignore logout cleanup failure
              }
            }
          }
        },
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof RemoteSyncAlreadyRunningError) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        {
          error: safeClientError(err, 'Failed to start remote sync job', {
            logContext: 'user-data-remote-sync-async',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    }
  });

  router.openapi(getServerSyncJobResultRoute, (c) => {
    const auth = c.get('auth');
    const { jobId } = c.req.valid('param');
    const entry = deps.batchJobs?.getServerSyncResult(jobId, auth.userId) ?? null;
    if (!entry) {
      return c.json({ error: 'Server sync job result not found or expired.' }, 404);
    }
    return c.json(
      {
        ...entry.output,
        ...(entry.settings ? { settings: entry.settings } : {}),
      },
      200
    );
  });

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

  return router;
}
