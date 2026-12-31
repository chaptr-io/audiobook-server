import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { eq, inArray } from 'drizzle-orm';
import type { Context } from 'hono';
import { libraries } from '../db/schema';
import {
  getAudioIdentifyResolvedConfig,
  getAutoMatchSettings,
  getGoogleBooksApiKey,
  getInboxConfig,
  INBOX_ROUTING_RULE_FIELDS,
  setInboxConfig,
} from '../lib/app-settings';
import { AudioIdentifyError, identifyAudiobookFromAudio } from '../lib/audio-identify';
import { loadAudioIdentifyLibraryHints } from '../lib/audio-identify-hints';
import { type AudibleBookMatch, combineTitleWithSeriesSearchPhrase } from '../lib/audible';
import { scoreAudibleCandidate, toConfidenceDTO } from '../lib/audible-match';
import { searchAudibleAcrossRegions } from '../lib/auto-match';
import {
  type ExternalMetadataProvider,
  getMatchKey,
  type ProviderSearchRequestTrace,
  resolveAutoMatchProvidersForMedia,
  searchExternalMetadataProvider,
} from '../lib/metadata-providers';
import { safeClientError } from '../lib/error-response';
import { findEbooksInBookDir } from '../lib/ebook-files';
import {
  detectEbookFormat,
  getEbookMimeType,
  isEbookFilename,
  stripBookFileExtension,
} from '../lib/ebook-formats';
import { extractEbookMetadataFromFile as extractEpubMetadataFromFile } from '../lib/ebook-metadata';
import { probeAudioFileFast } from '../lib/fast-probe';
import { combineAbortSignals } from '../lib/spawn-utils';
import {
  extractEmbeddedCoverBytes,
  findExistingSidecarCoverPath,
  inspectImageBytes,
} from '../lib/image-info';
import {
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  resolvePathInsideRoot,
} from '../lib/path-safety';
import { buildContentDisposition, serveAudioFile } from '../lib/range';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import { recordActivity } from '../services/activity-log';
import { getUserHardcoverToken } from '../services/hardcover-sync';
import {
  countInboxBooks,
  deleteInboxItemsAsync,
  type InboxPreviewInput,
  InboxValidationError,
  invalidateInboxListingCache,
  invalidateInboxPathValidationCache,
  listInboxBookRelativePaths,
  previewInboxItems,
  saveInboxUploadStream,
  scanInbox,
  splitInboxFolderItem,
  validateInboxPathAsync,
} from '../services/inbox';
import {
  clearInboxHistory,
  getInboxHistoryPage,
  recordInboxHistory,
} from '../services/inbox-history';
import { tolerateOptionalJsonBody } from '../middleware/optional-json-body';
import type { AppDependencies, HonoEnv } from '../types';
import {
  AudibleBookMatchSchema,
  AudibleMatchConfidenceSchema,
  AudibleRegionSchema,
  AudibleSearchInfoSchema,
  BatchJobSchema,
  ErrorSchema,
  InboxHistoryResponseSchema,
  MatchMethodSchema,
  nullableRef,
  QuickMatchProviderSchema,
} from './schemas';

const InboxRoutingRuleFieldSchema = z.enum(INBOX_ROUTING_RULE_FIELDS);

const InboxRoutingRuleSchema = z
  .object({
    id: z.string().min(1).max(100),
    libraryId: z.string().uuid(),
    field: InboxRoutingRuleFieldSchema,
    pattern: z.string().trim().min(1).max(200),
    enabled: z.boolean(),
  })
  .openapi('InboxRoutingRule');

const InboxConfigResponseSchema = z
  .object({
    inboxPath: z.string().nullable(),
    defaultLibraryId: z.string().uuid().nullable(),
    audibleRegion: AudibleRegionSchema,
    autoQuickMatch: z.boolean(),
    excludeTranslators: z.boolean(),
    analyzeLoudness: z.boolean(),
    routingRules: z.array(InboxRoutingRuleSchema),
    exists: z.boolean(),
    valid: z.boolean(),
    error: z.string().nullable(),
  })
  .openapi('InboxConfigResponse');

const InboxCountResponseSchema = z
  .object({
    count: z.number().int().nonnegative(),
    configured: z.boolean(),
    valid: z.boolean(),
  })
  .openapi('InboxCountResponse');

const UpdateInboxConfigRequestSchema = z
  .object({
    inboxPath: z.string().max(1000).nullable().optional(),
    defaultLibraryId: z.string().uuid().nullable().optional(),
    audibleRegion: AudibleRegionSchema.optional(),
    autoQuickMatch: z.boolean().optional(),
    excludeTranslators: z.boolean().optional(),
    analyzeLoudness: z.boolean().optional(),
    routingRules: z.array(InboxRoutingRuleSchema).max(100).optional(),
  })
  .openapi('UpdateInboxConfigRequest');

const SafeSingleFilenameSchema = z
  .string()
  .min(1)
  .refine(
    (v) => v !== '.' && v !== '..' && !v.includes('/') && !v.includes('\\') && !v.includes('\0'),
    'Filename must not contain path separators or traversal segments'
  );

const InboxTrackInfoSchema = z
  .object({
    filename: SafeSingleFilenameSchema,
    sourceRelativePath: z.string(),
    targetFilename: SafeSingleFilenameSchema,
    title: z.string().nullable(),
    discNumber: z.number().int().nullable(),
    trackNumber: z.number().int().nullable(),
    durationSec: z.number().nonnegative(),
    sizeBytes: z.number().int().nonnegative(),
  })
  .openapi('InboxTrackInfo');

const InboxFolderAnomalySchema = z
  .object({
    kind: z.enum(['duplicate_encodes', 'multiple_books']),
    message: z.string(),
    trackCount: z.number().int().min(2),
  })
  .openapi('InboxFolderAnomaly');

const InboxConflictTargetSchema = z
  .object({
    kind: z.enum(['book', 'inbox_item']),
    bookId: z.string().uuid().nullable(),
    peerItemId: z.string().uuid().nullable(),
    libraryId: z.string().uuid().nullable(),
    libraryName: z.string().nullable(),
    title: z.string(),
    missing: z.boolean().optional(),
    relation: z.enum(['same', 'ancestor', 'descendant']).optional(),
    relativePath: z.string().nullable().optional(),
  })
  .openapi('InboxConflictTarget');

const InboxDuplicateWarningSchema = z
  .object({
    bookId: z.union([z.string().uuid(), z.literal('')]),
    peerItemId: z.string().uuid().nullable().optional(),
    libraryId: z.string().uuid().nullable(),
    libraryName: z.string().nullable(),
    title: z.string(),
    author: z.string().nullable(),
    reason: z.string(),
  })
  .openapi('InboxDuplicateWarning');

const InboxEmbeddedMetadataSchema = z
  .object({
    title: z.string(),
    subtitle: z.string().nullable(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    series: z.string().nullable(),
    seriesIndex: z.string().nullable(),
    publishedYear: z.number().int().nullable(),
    publishedDate: z.string().nullable(),
    publisher: z.string().nullable(),
    description: z.string().nullable(),
    genres: z.array(z.string()),
    tags: z.array(z.string()),
    language: z.string().nullable(),
    asin: z.string().nullable(),
    isbn: z.string().nullable(),
    explicit: z.boolean(),
    abridged: z.boolean(),
    dramatized: z.boolean(),
    hasSidecar: z.boolean(),
  })
  .openapi('InboxEmbeddedMetadata');

const InboxFileMetadataChapterSchema = z
  .object({
    index: z.number().int().nonnegative(),
    title: z.string(),
    startSec: z.number().nonnegative(),
    endSec: z.number().nonnegative(),
  })
  .openapi('InboxFileMetadataChapter');

const InboxFileMetadataResponseSchema = z
  .object({
    relativePath: z.string(),
    filename: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    durationSec: z.number().nonnegative(),
    codec: z.string().nullable(),
    bitrate: z.number().int().nullable(),
    channels: z.number().int().nullable(),
    channelLayout: z.string().nullable(),
    sampleRate: z.number().int().nullable(),
    hasEmbeddedCover: z.boolean(),
    parsed: z.object({
      title: z.string().nullable(),
      subtitle: z.string().nullable(),
      album: z.string().nullable(),
      artist: z.string().nullable(),
      albumArtist: z.string().nullable(),
      authors: z.array(z.string()).optional(),
      narrator: z.string().nullable(),
      series: z.string().nullable(),
      seriesIndex: z.string().nullable(),
      publisher: z.string().nullable(),
      publishedYear: z.number().int().nullable(),
      publishedDate: z.string().nullable(),
      language: z.string().nullable(),
      asin: z.string().nullable(),
      isbn: z.string().nullable(),
      genres: z.array(z.string()),
      tags: z.array(z.string()),
      description: z.string().nullable(),
      trackNumber: z.number().int().nullable(),
      discNumber: z.number().int().nullable(),
      explicit: z.boolean(),
      abridged: z.boolean(),
    }),
    chapters: z.array(InboxFileMetadataChapterSchema),
    rawTags: z.record(z.string(), z.string()),
  })
  .openapi('InboxFileMetadataResponse');

const InboxTargetBookSummarySchema = z
  .object({
    id: z.string().uuid(),
    libraryId: z.string().uuid().nullable(),
    libraryName: z.string().nullable(),
    title: z.string(),
    author: z.string().nullable(),
    relativePath: z.string(),
    hasAudio: z.boolean(),
    hasEbook: z.boolean(),
  })
  .openapi('InboxTargetBookSummary');

const SafeEbookFilenameSchema = SafeSingleFilenameSchema.refine(
  (value) => isEbookFilename(value),
  'Filename must have a supported ebook extension'
);

const InboxEbookInfoSchema = z
  .object({
    filename: SafeEbookFilenameSchema,
    sourceRelativePath: z.string(),
    targetFilename: SafeEbookFilenameSchema,
    sizeBytes: z.number().int().nonnegative(),
  })
  .openapi('InboxEbookInfo');

const InboxStagedItemSchema = z
  .object({
    id: z.string().uuid(),
    sourceRelativePath: z.string(),
    sourceKind: z.enum(['folder', 'file']),
    mediaKind: z.enum(['audiobook', 'ebook']).optional(),
    importAction: z.enum(['create', 'attach_ebook', 'merge_audio']).optional(),
    forceCreateNew: z.boolean().optional(),
    targetBookId: z.string().uuid().nullable().optional(),
    targetBookSummary: nullableRef(InboxTargetBookSummarySchema).optional(),
    replaceExistingEbook: z.boolean().optional(),
    ebook: nullableRef(InboxEbookInfoSchema).optional(),
    selected: z.boolean(),
    title: z.string(),
    subtitle: z.string().nullable(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    series: z.string().nullable(),
    seriesIndex: z.string().nullable(),
    existingSeriesId: z.string().uuid().nullable().optional(),
    existingSeriesLibraryId: z.string().uuid().nullable().optional(),
    publishedYear: z.number().int().nullable(),
    publishedDate: z.string().nullable(),
    publisher: z.string().nullable(),
    description: z.string().nullable(),
    genres: z.array(z.string()),
    tags: z.array(z.string()),
    language: z.string().nullable(),
    asin: z.string().nullable(),
    isbn: z.string().nullable(),
    explicit: z.boolean(),
    abridged: z.boolean(),
    dramatized: z.boolean().optional(),
    durationSec: z.number().nonnegative(),
    sizeBytes: z.number().int().nonnegative(),
    trackCount: z.number().int().nonnegative(),
    hasLocalCover: z.boolean(),
    coverUrl: z.string().nullable(),
    matchStatus: z.enum(['matched', 'low_confidence', 'unmatched', 'manual']),
    matchConfidence: z.number().int().min(0).max(100).nullable(),
    matchBreakdown: z.string().nullable(),
    matchedSource: z.string().nullable(),
    matchedSourceUrl: z.string().nullable().optional(),
    matchedMethod: nullableRef(MatchMethodSchema),
    matchedAt: z.string().nullable(),
    audioTranscript: z.string().nullable().optional(),
    suggestedLibraryId: z.string().uuid(),
    suggestedFolderId: z.string(),
    suggestionReason: z.string(),
    suggestionMatchType: z.enum(['subfolder', 'rule', 'series', 'author', 'genre', 'default']),
    targetLibraryId: z.string().uuid(),
    targetFolderId: z.string(),
    targetRelativePath: z.string(),
    schemaTargetRelativePath: z.string(),
    manualTargetRelativePath: z.string().nullable(),
    status: z.enum(['ready', 'conflict']),
    conflictReason: z.string().nullable(),
    conflictTarget: nullableRef(InboxConflictTargetSchema).optional(),
    potentialConflictTargets: z.array(InboxConflictTargetSchema).optional(),
    warnings: z.array(z.string()),
    duplicate: nullableRef(InboxDuplicateWarningSchema),
    folderAnomaly: nullableRef(InboxFolderAnomalySchema).optional(),
    embeddedMetadata: nullableRef(InboxEmbeddedMetadataSchema).optional(),
    tracks: z.array(InboxTrackInfoSchema),
  })
  .openapi('InboxStagedItem');

const InboxPreviewItemInputSchema = z
  .object({
    id: z.string().uuid(),
    sourceRelativePath: z.string(),
    sourceKind: z.enum(['folder', 'file']),
    mediaKind: z.enum(['audiobook', 'ebook']).optional(),
    importAction: z.enum(['create', 'attach_ebook', 'merge_audio']).optional(),
    forceCreateNew: z.boolean().optional(),
    targetBookId: z.string().uuid().nullable().optional(),
    replaceExistingEbook: z.boolean().optional(),
    ebook: z
      .object({
        filename: SafeEbookFilenameSchema,
        sourceRelativePath: z.string(),
        targetFilename: SafeEbookFilenameSchema.optional(),
        sizeBytes: z.number().int().nonnegative(),
      })
      .nullable()
      .optional(),
    selected: z.boolean().optional(),
    title: z.string(),
    subtitle: z.string().nullable().optional(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    series: z.string().nullable().optional(),
    seriesIndex: z.string().nullable().optional(),
    publishedYear: z.number().int().nullable().optional(),
    publishedDate: z.string().nullable().optional(),
    publisher: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    genres: z.array(z.string()).optional(),
    tags: z.array(z.string()).optional(),
    language: z.string().nullable().optional(),
    asin: z.string().nullable().optional(),
    isbn: z.string().nullable().optional(),
    explicit: z.boolean().optional(),
    abridged: z.boolean().optional(),
    dramatized: z.boolean().optional(),
    durationSec: z.number().nonnegative().optional(),
    sizeBytes: z.number().int().nonnegative().optional(),
    hasLocalCover: z.boolean().optional(),
    coverUrl: z.string().nullable().optional(),
    matchStatus: z.enum(['matched', 'low_confidence', 'unmatched', 'manual']).optional(),
    matchConfidence: z.number().int().min(0).max(100).nullable().optional(),
    matchBreakdown: z.string().nullable().optional(),
    matchedSource: z.string().nullable().optional(),
    matchedSourceUrl: z.string().nullable().optional(),
    matchedMethod: nullableRef(MatchMethodSchema).optional(),
    matchedAt: z.string().nullable().optional(),
    audioTranscript: z.string().nullable().optional(),
    suggestedLibraryId: z.string().uuid().optional(),
    suggestedFolderId: z.string().optional(),
    suggestionReason: z.string().optional(),
    suggestionMatchType: z
      .enum(['subfolder', 'rule', 'series', 'author', 'genre', 'default'])
      .optional(),
    targetLibraryId: z.string().uuid(),
    targetFolderId: z.string().nullable().optional(),
    manualTargetRelativePath: z.string().nullable().optional(),
    folderAnomaly: nullableRef(InboxFolderAnomalySchema).optional(),
    embeddedMetadata: nullableRef(InboxEmbeddedMetadataSchema).optional(),
    tracks: z.array(
      z.object({
        filename: SafeSingleFilenameSchema,
        sourceRelativePath: z.string(),
        targetFilename: SafeSingleFilenameSchema.optional(),
        title: z.string().nullable().optional(),
        discNumber: z.number().int().nullable().optional(),
        trackNumber: z.number().int().nullable().optional(),
        durationSec: z.number().nonnegative(),
        sizeBytes: z.number().int().nonnegative(),
      })
    ),
  })
  .openapi('InboxPreviewItemInput');

const InboxScanRequestSchema = z
  .object({
    region: AudibleRegionSchema.optional(),
    autoQuickMatch: z.boolean().optional(),
    force: z.boolean().optional(),
    skipMatched: z.boolean().optional(),
  })
  .openapi('InboxScanRequest');

const InboxScanResponseSchema = z
  .object({
    scannedAt: z.string().datetime(),
    inboxPath: z.string(),
    items: z.array(InboxStagedItemSchema),
  })
  .openapi('InboxScanResponse');

const InboxPreviewPatchSchema = InboxPreviewItemInputSchema.partial().extend({
  id: z.string().min(1),
});

const InboxPreviewRequestSchema = z
  .object({
    items: z.array(InboxPreviewItemInputSchema).max(500).optional(),
    patches: z.array(InboxPreviewPatchSchema).max(500).optional(),
    expectedItemCount: z.number().int().nonnegative().optional(),
  })
  .refine((v) => v.items !== undefined || v.patches !== undefined, {
    message: 'Either items or patches must be provided',
  })
  .openapi('InboxPreviewRequest');

const InboxPreviewResponseSchema = z
  .object({
    items: z.array(InboxStagedItemSchema),
  })
  .openapi('InboxPreviewResponse');

const InboxSplitRequestSchema = z
  .object({
    sourceRelativePath: z.string().min(1),
    trackRelativePaths: z.array(z.string().min(1)).min(2),
    region: AudibleRegionSchema.optional(),
    autoQuickMatch: z.boolean().optional(),
  })
  .openapi('InboxSplitRequest');

const InboxImportRequestSchema = z
  .object({
    items: z.array(InboxPreviewItemInputSchema).min(1).max(500),
    analyzeLoudness: z.boolean().optional(),
  })
  .openapi('InboxImportRequest');

const InboxAudibleSearchResponseSchema = z
  .object({
    items: z.array(AudibleBookMatchSchema),
    confidences: z.record(z.string(), AudibleMatchConfidenceSchema).optional(),
    searchInfo: AudibleSearchInfoSchema,
  })
  .openapi('InboxAudibleSearchResponse');

const InboxUploadResponseSchema = z
  .object({
    relativePath: z.string(),
    filename: z.string(),
    sizeBytes: z.number().int().nonnegative(),
  })
  .openapi('InboxUploadResponse');

const InboxDeleteItemInputSchema = z
  .object({
    sourceRelativePath: z.string().min(1).max(1000),
    sourceKind: z.enum(['folder', 'file']),
    title: z.string().max(500).optional(),
    author: z.string().max(500).nullable().optional(),
    durationSec: z.number().nonnegative().optional(),
  })
  .openapi('InboxDeleteItemInput');

const InboxDeleteRequestSchema = z
  .object({
    items: z.array(InboxDeleteItemInputSchema).min(1).max(500),
    mode: z.enum(['recycle_bin', 'permanent']).optional().default('recycle_bin'),
    batchLabel: z.string().trim().min(1).max(120).optional(),
  })
  .openapi('InboxDeleteRequest');

const InboxDeleteResponseSchema = z
  .object({
    mode: z.enum(['recycle_bin', 'permanent']),
    deletedCount: z.number().int().nonnegative(),
    deletedPaths: z.array(z.string()),
    recycledIds: z.array(z.string().uuid()),
  })
  .openapi('InboxDeleteResponse');

const getInboxConfigRoute = createRoute({
  method: 'get',
  path: '/config',
  tags: ['Inbox'],
  summary: 'Get current inbox folder configuration and validation status (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Inbox configuration and directory validation status',
      content: { 'application/json': { schema: InboxConfigResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getInboxCountRoute = createRoute({
  method: 'get',
  path: '/count',
  tags: ['Inbox'],
  summary: 'Get lightweight count of audiobooks waiting in the inbox folder (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Inbox audiobook count and configuration status',
      content: { 'application/json': { schema: InboxCountResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateInboxConfigRoute = createRoute({
  method: 'patch',
  path: '/config',
  tags: ['Inbox'],
  summary: 'Update inbox folder configuration (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateInboxConfigRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated inbox configuration',
      content: { 'application/json': { schema: InboxConfigResponseSchema } },
    },
    400: {
      description: 'Invalid inbox folder or default library',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const scanInboxRoute = createRoute({
  method: 'post',
  path: '/scan',
  tags: ['Inbox'],
  summary:
    'Scan the inbox folder, probe audio tags, run Audible Quick Match, and preview target placements (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: { 'application/json': { schema: InboxScanRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Staged inbox items ready for review',
      content: { 'application/json': { schema: InboxScanResponseSchema } },
    },
    400: {
      description: 'Inbox path not configured or invalid',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const startInboxScanRoute = createRoute({
  method: 'post',
  path: '/scan/start',
  tags: ['Inbox'],
  summary: 'Start an asynchronous inbox scan job with live toast progress (admin only)',
  security: [{ BearerAuth: [] }],
  middleware: [tolerateOptionalJsonBody] as const,
  request: {
    body: {
      required: false,
      content: { 'application/json': { schema: InboxScanRequestSchema } },
    },
  },
  responses: {
    202: {
      description: 'Inbox scan batch job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Inbox path not configured or invalid',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'An inbox scan is already running',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getInboxScanResultRoute = createRoute({
  method: 'get',
  path: '/scan/result',
  tags: ['Inbox'],
  summary: 'Fetch staged items from a completed inbox scan job (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      jobId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Staged inbox items from completed scan job',
      content: { 'application/json': { schema: InboxScanResponseSchema } },
    },
    204: {
      description: 'No fresh cached inbox scan result available',
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Inbox scan result not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const previewInboxRoute = createRoute({
  method: 'post',
  path: '/preview',
  tags: ['Inbox'],
  summary:
    'Recompute destination paths, track renames, duplicates, and conflicts after edits (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: InboxPreviewRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated staged inbox items with recomputed targets',
      content: { 'application/json': { schema: InboxPreviewResponseSchema } },
    },
    400: {
      description: 'Invalid preview request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const splitInboxRoute = createRoute({
  method: 'post',
  path: '/split',
  tags: ['Inbox'],
  summary:
    'Split a multi-file staged inbox folder into individual staged file items without modifying disk (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: InboxSplitRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Individual staged inbox items created from the split folder',
      content: { 'application/json': { schema: InboxPreviewResponseSchema } },
    },
    400: {
      description: 'Invalid split request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Source audio file not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Another inbox operation is currently running',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const startInboxSplitRoute = createRoute({
  method: 'post',
  path: '/split/start',
  tags: ['Inbox'],
  summary:
    'Start an asynchronous job to split a multi-file inbox folder into individual staged audiobooks (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: InboxSplitRequestSchema } },
    },
  },
  responses: {
    202: {
      description: 'Inbox split job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid split request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Another inbox operation is currently running',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const audibleSearchInboxRoute = createRoute({
  method: 'get',
  path: '/audible-search',
  tags: ['Inbox'],
  summary: 'Search Audible catalog for matching a staged inbox audiobook (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      title: z.string().trim().optional(),
      author: z.string().trim().optional(),
      publisher: z.string().trim().optional(),
      series: z.string().trim().optional(),
      seriesIndex: z.string().trim().optional(),
      asin: z.string().trim().optional(),
      isbn: z.string().trim().optional(),
      durationSec: z.coerce.number().nonnegative().optional(),
      narrators: z.string().trim().optional(),
      explicitNarrator: z.enum(['true', 'false']).optional(),
      relativePath: z.string().trim().optional(),
      region: AudibleRegionSchema.optional().default('us'),
      provider: QuickMatchProviderSchema.optional().default('auto'),
      mediaType: z.enum(['audiobook', 'ebook']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Audible search results',
      content: { 'application/json': { schema: InboxAudibleSearchResponseSchema } },
    },
    502: {
      description: 'Upstream metadata provider failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    400: {
      description: 'Missing search query',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const executeInboxImportRoute = createRoute({
  method: 'post',
  path: '/import',
  tags: ['Inbox'],
  summary:
    'Move selected staged audiobooks from the inbox into their target libraries and scan them (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: InboxImportRequestSchema } },
    },
  },
  responses: {
    202: {
      description: 'Inbox import batch job started',
      content: { 'application/json': { schema: BatchJobSchema } },
    },
    400: {
      description: 'Invalid import payload or conflicts present',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Target library is currently scanning or organizing',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const uploadInboxFileRoute = createRoute({
  method: 'post',
  path: '/upload',
  tags: ['Inbox'],
  summary: 'Stream an audiobook or sidecar file into the configured inbox folder (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      relativePath: z.string().min(1).max(1000),
      skipActivityLog: z.enum(['true', 'false']).optional(),
    }),
  },
  responses: {
    201: {
      description: 'File uploaded to inbox folder',
      content: { 'application/json': { schema: InboxUploadResponseSchema } },
    },
    400: {
      description: 'Inbox not configured or invalid upload path/file',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'File already exists at target inbox path',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const completeInboxUploadBatchRoute = createRoute({
  method: 'post',
  path: '/upload/complete',
  tags: ['Inbox'],
  summary:
    'Record one consolidated Activity History entry after a multi-file inbox upload batch (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            uploadedCount: z.number().int().nonnegative(),
            failedCount: z.number().int().nonnegative().optional(),
            totalBytes: z.number().int().nonnegative().optional(),
            durationMs: z.number().int().nonnegative().optional(),
            targetFolder: z.string().max(500).nullable().optional(),
            files: z.array(z.string().max(500)).max(50).optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Upload batch activity recorded',
      content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteInboxItemsRoute = createRoute({
  method: 'post',
  path: '/delete',
  tags: ['Inbox'],
  summary: 'Permanently delete one or more staged audiobooks from the inbox folder (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: InboxDeleteRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Inbox items deleted from disk',
      content: { 'application/json': { schema: InboxDeleteResponseSchema } },
    },
    400: {
      description: 'Invalid inbox path or item',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'An inbox scan or import is currently running',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createInboxRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth, requireAdmin);

  const protectedInboxDirs = [deps.config.DATA_DIR, deps.config.coversDir, deps.config.backupsDir];

  router.openapi(getInboxConfigRoute, async (c) => {
    const cfg = getInboxConfig(deps.db, deps.config);
    const val = await validateInboxPathAsync(deps.db, cfg.inboxPath, protectedInboxDirs, {
      signal: c.req.raw.signal,
    });
    return c.json(
      {
        ...cfg,
        inboxPath: val.normalizedPath ?? cfg.inboxPath,
        exists: val.exists,
        valid: val.valid,
        error: cfg.inboxPath ? val.error : null,
      },
      200
    );
  });

  router.openapi(getInboxCountRoute, async (c) => {
    const result = await countInboxBooks({ config: deps.config, db: deps.db });
    return c.json(result, 200);
  });

  router.openapi(updateInboxConfigRoute, async (c) => {
    const body = c.req.valid('json');
    let nextInboxPath = body.inboxPath;
    if (body.inboxPath !== undefined && body.inboxPath !== null && body.inboxPath.trim() !== '') {
      const val = await validateInboxPathAsync(deps.db, body.inboxPath, protectedInboxDirs, {
        signal: c.req.raw.signal,
      });
      if (!val.valid) {
        return c.json({ error: val.error ?? 'Invalid inbox path' }, 400);
      }
      nextInboxPath = val.normalizedPath;
    }

    if (body.defaultLibraryId !== undefined && body.defaultLibraryId !== null) {
      const lib = deps.db
        .select({ id: libraries.id })
        .from(libraries)
        .where(eq(libraries.id, body.defaultLibraryId))
        .get();
      if (!lib) {
        return c.json({ error: 'Selected default library does not exist' }, 400);
      }
    }

    if (body.routingRules !== undefined && body.routingRules.length > 0) {
      const ruleLibIds = Array.from(new Set(body.routingRules.map((r) => r.libraryId)));
      const foundLibs = deps.db
        .select({ id: libraries.id })
        .from(libraries)
        .where(inArray(libraries.id, ruleLibIds))
        .all();
      const foundSet = new Set(foundLibs.map((l) => l.id));
      const invalidId = ruleLibIds.find((id) => !foundSet.has(id));
      if (invalidId) {
        return c.json({ error: 'Routing rule references a library that does not exist' }, 400);
      }
    }

    const updated = setInboxConfig(deps.db, deps.config, {
      ...body,
      ...(nextInboxPath !== undefined ? { inboxPath: nextInboxPath } : {}),
    });
    invalidateInboxListingCache();
    invalidateInboxPathValidationCache(deps.db);
    const val = await validateInboxPathAsync(deps.db, updated.inboxPath, protectedInboxDirs, {
      signal: c.req.raw.signal,
      bypassCache: true,
    });
    return c.json(
      {
        ...updated,
        inboxPath: val.normalizedPath ?? updated.inboxPath,
        exists: val.exists,
        valid: val.valid,
        error: updated.inboxPath ? val.error : null,
      },
      200
    );
  });

  router.openapi(scanInboxRoute, async (c) => {
    const lock = deps.batchJobs.tryAcquireSyncMutation({ kind: 'inbox_scan', inbox: true });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409 as never);
    }

    const body = c.req.valid('json') ?? {};

    try {
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      const result = await scanInbox(
        { config: deps.config, db: deps.db, fetchFn: deps.fetchFn },
        {
          region: body.region,
          autoQuickMatch: body.autoQuickMatch,
          force: body.force,
          skipMatched: body.skipMatched,
          hardcoverToken,
          signal: c.req.raw.signal,
        }
      );
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    } finally {
      lock.release();
    }
  });

  router.openapi(startInboxScanRoute, async (c) => {
    const body = c.req.valid('json') ?? {};

    try {
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      const job = deps.batchJobs.startInboxScanJob({
        region: body.region,
        autoQuickMatch: body.autoQuickMatch,
        force: body.force,
        skipMatched: body.skipMatched,
        hardcoverToken,
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  router.openapi(getInboxScanResultRoute, async (c) => {
    const { jobId } = c.req.valid('query');
    const result = deps.batchJobs.getInboxScanResult(jobId);
    if (!result) {
      if (jobId) {
        return c.json({ error: 'Inbox scan result not found' }, 404);
      }
      return c.body(null, 204);
    }

    if (!jobId) {
      const live = await listInboxBookRelativePaths({ config: deps.config, db: deps.db });
      if (!live.valid || !live.inboxPath || live.inboxPath !== result.inboxPath) {
        return c.body(null, 204);
      }

      const cachedPaths = new Set(
        result.items.map((it) =>
          it.sourceRelativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
        )
      );
      const splitFolders = result.splitFolders ?? {};
      const expectedPaths = new Set<string>();
      for (const livePath of live.bookPaths) {
        const splitEntry = splitFolders[livePath];
        if (splitEntry && splitEntry.trackRelPaths.length > 0) {
          for (const tp of splitEntry.trackRelPaths) {
            expectedPaths.add(tp.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''));
          }
        } else {
          expectedPaths.add(livePath);
        }
      }
      if (
        expectedPaths.size !== cachedPaths.size ||
        [...expectedPaths].some((p) => !cachedPaths.has(p))
      ) {
        return c.body(null, 204);
      }

      if (result.items.length > 0) {
        try {
          const refreshedItems = previewInboxItems(
            { config: deps.config, db: deps.db, fetchFn: deps.fetchFn },
            result.items as InboxPreviewInput[]
          );
          return c.json(
            { scannedAt: result.scannedAt, inboxPath: result.inboxPath, items: refreshedItems },
            200
          );
        } catch (err) {
          if (!(err instanceof InboxValidationError)) {
            throw err;
          }
        }
      }
    }

    return c.json(
      { scannedAt: result.scannedAt, inboxPath: result.inboxPath, items: result.items },
      200
    );
  });

  router.openapi(previewInboxRoute, (c) => {
    const body = c.req.valid('json');
    try {
      let previewInputs: InboxPreviewInput[];
      if (body.items !== undefined) {
        previewInputs = body.items as InboxPreviewInput[];
      } else {
        const cached = deps.batchJobs.getInboxScanResult();
        if (!cached || cached.items.length === 0) {
          return c.json({ error: 'Inbox scan cache is not available; send full items' }, 409);
        }
        if (
          body.expectedItemCount !== undefined &&
          cached.items.length !== body.expectedItemCount
        ) {
          return c.json({ error: 'Inbox scan cache item count diverged; send full items' }, 409);
        }
        const cachedIdSet = new Set(cached.items.map((it) => it.id));
        const patches = body.patches ?? [];
        if (patches.some((p) => !cachedIdSet.has(p.id))) {
          return c.json({ error: 'Inbox scan cache item IDs diverged; send full items' }, 409);
        }
        const patchById = new Map(patches.map((p) => [p.id, p]));
        previewInputs = cached.items.map((existing) => {
          const patch = patchById.get(existing.id);
          return (patch ? { ...existing, ...patch } : existing) as InboxPreviewInput;
        });
      }
      const items = previewInboxItems(
        { config: deps.config, db: deps.db, fetchFn: deps.fetchFn },
        previewInputs
      );
      deps.batchJobs.updateLatestInboxScanItems(items);
      return c.json({ items }, 200);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  router.openapi(splitInboxRoute, async (c) => {
    const lock = deps.batchJobs.tryAcquireSyncMutation({ kind: 'inbox_split', inbox: true });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409);
    }

    const body = c.req.valid('json');
    const auth = c.get('auth');
    const hardcoverToken = auth?.userId
      ? (getUserHardcoverToken(deps.db, deps.config, auth.userId) ?? undefined)
      : undefined;
    try {
      const items = await splitInboxFolderItem(
        { config: deps.config, db: deps.db, fetchFn: deps.fetchFn },
        {
          sourceRelativePath: body.sourceRelativePath,
          trackRelativePaths: body.trackRelativePaths,
          region: body.region,
          autoQuickMatch: body.autoQuickMatch,
          hardcoverToken,
          protectedDirs: protectedInboxDirs,
          signal: c.req.raw.signal,
        }
      );
      deps.batchJobs.replaceInboxScanItem(body.sourceRelativePath, items);
      return c.json({ items }, 200);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        return c.json({ error: err.message }, err.statusCode === 404 ? 404 : 400);
      }
      throw err;
    } finally {
      lock.release();
    }
  });

  router.openapi(startInboxSplitRoute, (c) => {
    if (deps.batchJobs.hasActiveInboxUpload()) {
      return c.json({ error: 'Cannot split inbox folder while an inbox upload is running' }, 409);
    }
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const hardcoverToken = auth?.userId
      ? (getUserHardcoverToken(deps.db, deps.config, auth.userId) ?? undefined)
      : undefined;
    try {
      const job = deps.batchJobs.startInboxSplitJob({
        sourceRelativePath: body.sourceRelativePath,
        trackRelativePaths: body.trackRelativePaths,
        region: body.region,
        autoQuickMatch: body.autoQuickMatch,
        hardcoverToken,
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  router.openapi(audibleSearchInboxRoute, async (c) => {
    const {
      title,
      author,
      publisher,
      series,
      seriesIndex,
      asin,
      isbn,
      durationSec,
      narrators,
      explicitNarrator,
      relativePath,
      region,
      provider,
      mediaType,
    } = c.req.valid('query');
    const isEbookOnly = mediaType === 'ebook';
    const cleanTitle = title?.trim() || undefined;
    const cleanAuthor = author?.trim() || undefined;
    const cleanPublisher = publisher?.trim() || undefined;
    const cleanSeries = series?.trim() || undefined;
    const cleanSeriesIndex = seriesIndex?.trim() || undefined;
    const externalQueryTitle =
      combineTitleWithSeriesSearchPhrase(cleanTitle, cleanSeries, cleanSeriesIndex) || undefined;
    const cleanAsin = asin?.trim() || undefined;
    const cleanIsbn = isbn?.trim() || undefined;
    const parsedNarrators = narrators
      ? narrators
          .split(/[,;]+/)
          .map((n) => n.trim())
          .filter(Boolean)
      : [];
    const cleanNarrator = parsedNarrators[0];
    const isExplicitNarrator = explicitNarrator === 'true' && parsedNarrators.length > 0;
    const fetchFn = deps.fetchFn ?? fetch;
    const requestSignal = c.req.raw.signal;

    const scoreBookInput = {
      title: cleanTitle ?? '',
      author: cleanAuthor ?? null,
      authors: cleanAuthor ? [cleanAuthor] : [],
      narrator: isEbookOnly ? null : parsedNarrators.length > 0 ? parsedNarrators.join(', ') : null,
      narrators: isEbookOnly ? [] : parsedNarrators,
      explicitNarrator: isEbookOnly ? false : isExplicitNarrator,
      series: cleanSeries ?? null,
      seriesIndex: cleanSeriesIndex ?? null,
      durationSec: isEbookOnly
        ? null
        : typeof durationSec === 'number' && durationSec > 0
          ? durationSec
          : null,
      relativePath: relativePath?.trim() || cleanTitle || '',
      asin: cleanAsin ?? null,
    };

    const autoMatchSettings = getAutoMatchSettings(deps.db);

    const scoreCache = new WeakMap<AudibleBookMatch, ReturnType<typeof scoreAudibleCandidate>>();
    const getScored = (item: AudibleBookMatch) => {
      let cached = scoreCache.get(item);
      if (!cached) {
        cached = scoreAudibleCandidate(scoreBookInput, item);
        scoreCache.set(item, cached);
      }
      return cached;
    };

    const scoreItems = (items: AudibleBookMatch[]): AudibleBookMatch[] => {
      if (!cleanTitle && !cleanAuthor && !cleanNarrator && !cleanSeries) return items;
      return [...items].sort((a, b) => getScored(b).score - getScored(a).score);
    };

    const formatSearchPayload = (rankedItems: AudibleBookMatch[]) => {
      const items: AudibleBookMatch[] = [];
      const confidences: Record<string, ReturnType<typeof toConfidenceDTO>> = {};
      for (const item of rankedItems) {
        const dto = toConfidenceDTO(getScored(item));
        items.push(item);
        confidences[`${item.source}:${getMatchKey(item)}`] = dto;
      }
      return { items, confidences };
    };

    const isConfidentMatch = (items: AudibleBookMatch[], threshold: number): boolean => {
      const top = items[0];
      if (!top) return false;
      if (!cleanTitle && !cleanAuthor) return true;
      const scored = getScored(top);
      return scored.sequenceStatus !== 'conflict' && scored.confidencePercent >= threshold;
    };

    if (provider !== 'audible' && provider !== 'auto') {
      if (!externalQueryTitle && !cleanAuthor && !cleanIsbn && !cleanAsin) {
        return c.json({ error: 'Provide a title, author, series, ISBN, or ASIN to search' }, 400);
      }
      const providerRequests: ProviderSearchRequestTrace[] = [];
      try {
        const rawItems = await searchExternalMetadataProvider(provider, {
          title: externalQueryTitle,
          author: cleanAuthor,
          isbn: cleanIsbn,
          asin: cleanAsin,
          region,
          limit: 12,
          fetchFn,
          signal: requestSignal,
          googleBooksApiKey: getGoogleBooksApiKey(deps.db, deps.config).apiKey ?? undefined,
          hardcoverToken:
            getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined,
          preferEbookEdition: isEbookOnly,
          onRequest: (trace) => providerRequests.push(trace),
        });
        const rankedItems = scoreItems(rawItems);
        const formatted = formatSearchPayload(rankedItems);
        return c.json(
          {
            items: formatted.items,
            confidences: formatted.confidences,
            searchInfo: {
              appliedTitle: externalQueryTitle ?? '',
              appliedAuthor: cleanAuthor ?? '',
              mode: 'title' as const,
              fallbackUsed: false,
              note: null,
              attempts: Math.max(1, providerRequests.length),
              requests: providerRequests,
            },
          },
          200
        );
      } catch (err) {
        return c.json(
          {
            error: safeClientError(err, 'External metadata search failed', {
              logContext: 'inbox-metadata-search',
              nodeEnv: deps.config.NODE_ENV,
            }),
          },
          502
        );
      }
    }

    const hasIsbnOnlyAuto =
      provider === 'auto' &&
      !cleanTitle &&
      !cleanAuthor &&
      !cleanPublisher &&
      !cleanSeries &&
      !cleanAsin &&
      !cleanNarrator &&
      Boolean(cleanIsbn);
    if (
      !cleanTitle &&
      !cleanAuthor &&
      !cleanPublisher &&
      !cleanSeries &&
      !cleanAsin &&
      !cleanNarrator &&
      !hasIsbnOnlyAuto
    ) {
      return c.json(
        {
          error: 'Provide a title, author, narrator, publisher, series, or ASIN to search Audible',
        },
        400
      );
    }

    const runAutoFallbacks = async (
      baseAttempts: number,
      initialItems: AudibleBookMatch[],
      initialRequests: ProviderSearchRequestTrace[],
      asPrimaryEbook = false
    ) => {
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      const googleBooksApiKey = getGoogleBooksApiKey(deps.db, deps.config).apiKey ?? undefined;
      const autoSettings = getAutoMatchSettings(deps.db);
      const fallbackOrder = resolveAutoMatchProvidersForMedia(
        autoSettings,
        Boolean(hardcoverToken),
        isEbookOnly ? 'ebook' : 'audiobook'
      ).filter((p): p is ExternalMetadataProvider => p !== 'audible');
      const pooled: AudibleBookMatch[] = [...initialItems];
      let attempts = baseAttempts;
      for (const extProvider of fallbackOrder) {
        attempts += 1;
        try {
          const extItems = await searchExternalMetadataProvider(extProvider, {
            title: externalQueryTitle,
            author: cleanAuthor,
            isbn: cleanIsbn,
            asin: cleanAsin,
            region,
            limit: 12,
            fetchFn,
            signal: requestSignal,
            googleBooksApiKey,
            hardcoverToken,
            preferEbookEdition: isEbookOnly,
            onRequest: (trace) => initialRequests.push(trace),
          });
          if (extItems.length > 0) {
            pooled.push(...extItems);
            if (isConfidentMatch(scoreItems(extItems), autoSettings.confidentMatchThreshold)) {
              break;
            }
          }
        } catch {
          // Continue to next fallback provider
        }
      }
      if (pooled.length === initialItems.length) return null;
      const rankedPooled = scoreItems(pooled);
      const formatted = formatSearchPayload(rankedPooled);
      return {
        items: formatted.items,
        confidences: formatted.confidences,
        searchInfo: {
          appliedTitle: cleanTitle ?? cleanIsbn ?? '',
          appliedAuthor: cleanAuthor ?? '',
          mode: 'title' as const,
          fallbackUsed: !asPrimaryEbook,
          note: asPrimaryEbook ? null : 'Searched fallback providers',
          attempts,
          requests: initialRequests,
        },
      };
    };

    if (hasIsbnOnlyAuto) {
      const isbnRequests: ProviderSearchRequestTrace[] = [];
      const fallbackRes = await runAutoFallbacks(0, [], isbnRequests, isEbookOnly);
      if (fallbackRes) {
        return c.json(fallbackRes, 200);
      }
      return c.json(
        {
          items: [],
          confidences: {},
          searchInfo: {
            appliedTitle: cleanIsbn ?? '',
            appliedAuthor: '',
            mode: 'title' as const,
            fallbackUsed: !isEbookOnly,
            note: 'No ISBN matches found across fallback providers',
            attempts: Math.max(1, isbnRequests.length),
            requests: isbnRequests,
          },
        },
        200
      );
    }

    if (provider === 'auto' && isEbookOnly) {
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      const ebookProviders = resolveAutoMatchProvidersForMedia(
        autoMatchSettings,
        Boolean(hardcoverToken),
        'ebook'
      );
      if (!ebookProviders.includes('audible')) {
        const ebookRequests: ProviderSearchRequestTrace[] = [];
        const ebookRes = await runAutoFallbacks(0, [], ebookRequests, true);
        if (ebookRes) {
          return c.json(ebookRes, 200);
        }
        return c.json(
          {
            items: [],
            confidences: {},
            searchInfo: {
              appliedTitle: externalQueryTitle ?? cleanIsbn ?? '',
              appliedAuthor: cleanAuthor ?? '',
              mode: 'title' as const,
              fallbackUsed: false,
              note: null,
              attempts: Math.max(1, ebookRequests.length),
              requests: ebookRequests,
            },
          },
          200
        );
      }
    }

    let res: Awaited<ReturnType<typeof searchAudibleAcrossRegions>>;
    try {
      res = await searchAudibleAcrossRegions({
        title: cleanTitle,
        author: cleanAuthor,
        narrator: cleanNarrator,
        publisher: cleanPublisher,
        series: cleanSeries,
        seriesIndex: cleanSeriesIndex,
        asin: cleanAsin,
        primaryRegion: region,
        numResults: 10,
        scoreBookInput,
        confidentThreshold: autoMatchSettings.confidentMatchThreshold,
        allowRegionFallback: provider === 'auto',
        fetchFn,
        signal: requestSignal,
      });
    } catch (err) {
      const safeMsg = safeClientError(err, 'Audible search failed');
      if (provider === 'auto') {
        res = {
          items: [] as AudibleBookMatch[],
          info: {
            originalTitle: cleanTitle ?? '',
            originalAuthor: cleanAuthor ?? '',
            appliedTitle: cleanTitle ?? '',
            appliedAuthor: cleanAuthor ?? '',
            mode: 'title' as const,
            fallbackUsed: true,
            reason: 'raw_fallback' as const,
            note: safeMsg,
            attempts: 0,
            requests: [] as ProviderSearchRequestTrace[],
          },
        };
      } else {
        return c.json({ error: safeMsg }, 502);
      }
    }
    const rankedAudible = scoreItems(res.items);
    const allRequests: ProviderSearchRequestTrace[] = [...(res.info.requests ?? [])];
    if (provider === 'auto') {
      if (!isConfidentMatch(rankedAudible, autoMatchSettings.confidentMatchThreshold)) {
        const fallbackRes = await runAutoFallbacks(res.info.attempts, res.items, allRequests);
        if (fallbackRes) {
          return c.json(fallbackRes, 200);
        }
      }
    }
    const formatted = formatSearchPayload(rankedAudible);
    return c.json(
      {
        items: formatted.items,
        confidences: formatted.confidences,
        searchInfo: {
          ...res.info,
          requests: allRequests,
        },
      },
      200
    );
  });

  router.openapi(executeInboxImportRoute, async (c) => {
    const body = c.req.valid('json');
    const cfg = getInboxConfig(deps.db, deps.config);
    const val = await validateInboxPathAsync(deps.db, cfg.inboxPath, protectedInboxDirs, {
      signal: c.req.raw.signal,
    });
    if (!val.valid || !val.normalizedPath) {
      return c.json({ error: val.error ?? 'Inbox folder is not configured or invalid' }, 400);
    }

    try {
      const previewed = previewInboxItems(
        { config: deps.config, db: deps.db, fetchFn: deps.fetchFn },
        body.items.map((it) => ({ ...it, selected: true })) as InboxPreviewInput[]
      );
      const conflicts = previewed.filter((it) => it.status === 'conflict');
      if (conflicts.length > 0) {
        const first = conflicts[0]!;
        return c.json(
          {
            error: `Cannot import "${first.title}": ${first.conflictReason ?? 'destination conflict'}`,
          },
          400
        );
      }

      const auth = c.get('auth');
      const job = deps.batchJobs.startInboxImportJob(previewed, {
        inboxPath: val.normalizedPath,
        analyzeLoudness: body.analyzeLoudness ?? cfg.analyzeLoudness,
        triggeredByUserId: auth.userId,
        triggeredByUsername: auth.username,
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  router.openapi(uploadInboxFileRoute, async (c) => {
    const lock = deps.batchJobs.tryAcquireSyncMutation({ kind: 'inbox_upload', inbox: true });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409);
    }

    try {
      const { relativePath, skipActivityLog } = c.req.valid('query');
      const cfg = getInboxConfig(deps.db, deps.config);
      const val = await validateInboxPathAsync(deps.db, cfg.inboxPath, protectedInboxDirs, {
        signal: c.req.raw.signal,
      });
      if (!val.valid || !val.normalizedPath) {
        return c.json({ error: val.error ?? 'Inbox folder is not configured or invalid' }, 400);
      }

      const auth = c.get('auth');
      const result = await saveInboxUploadStream(val.normalizedPath, relativePath, c.req.raw.body);
      invalidateInboxListingCache(val.normalizedPath);
      recordInboxHistory(deps.db, {
        action: 'uploaded',
        sourcePath: result.relativePath,
        title: result.relativePath,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        skipActivityLog: skipActivityLog === 'true',
      });
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    } finally {
      lock.release();
    }
  });

  router.openapi(completeInboxUploadBatchRoute, (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const failedCount = body.failedCount ?? 0;
    const totalCount = body.uploadedCount + failedCount;
    if (totalCount > 0) {
      const status = body.uploadedCount === 0 && failedCount > 0 ? 'failed' : 'completed';
      const folderSuffix = body.targetFolder ? ` → ${body.targetFolder}` : '';
      recordActivity(deps.db, {
        category: 'transfer',
        action: 'inbox_uploaded_batch',
        status,
        summary: `Uploaded ${body.uploadedCount}/${totalCount} file${totalCount === 1 ? '' : 's'} to inbox${failedCount > 0 ? ` (${failedCount} failed)` : ''}${folderSuffix}`,
        actorUserId: auth.userId,
        actorUsername: auth.username,
        targetType: 'inbox',
        targetId: null,
        targetLabel: body.targetFolder || `${totalCount} files`,
        details: {
          uploadedCount: body.uploadedCount,
          failedCount,
          totalBytes: body.totalBytes ?? null,
          durationMs: body.durationMs ?? null,
          targetFolder: body.targetFolder ?? null,
          files: body.files ?? [],
        },
      });
    }
    return c.json({ ok: true }, 200);
  });

  router.openapi(deleteInboxItemsRoute, async (c) => {
    const lock = deps.batchJobs.tryAcquireSyncMutation({ kind: 'inbox_delete', inbox: true });
    if (!lock.ok) {
      return c.json({ error: lock.reason }, 409);
    }

    const body = c.req.valid('json');
    try {
      const auth = c.get('auth');
      const trashedBatchId = body.mode === 'recycle_bin' ? randomUUID() : null;
      const trashedBatchLabel =
        body.mode === 'recycle_bin' ? body.batchLabel?.trim().slice(0, 120) || null : null;
      const result = await deleteInboxItemsAsync({ config: deps.config, db: deps.db }, body.items, {
        mode: body.mode,
        actorUserId: auth?.userId ?? null,
        trashedBatchId,
        trashedBatchLabel,
        signal: c.req.raw.signal,
        onPartialDeleted: (paths) => deps.batchJobs.pruneInboxScanResults(paths),
      });
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    } finally {
      lock.release();
    }
  });

  const startInboxDeleteRoute = createRoute({
    method: 'post',
    path: '/delete/start',
    tags: ['Inbox'],
    summary: 'Start an asynchronous inbox delete/trash job (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: z.object({
              items: z
                .array(
                  z.object({
                    sourceRelativePath: z.string().min(1),
                    sourceKind: z.enum(['folder', 'file']),
                    title: z.string().optional(),
                    author: z.string().nullable().optional(),
                    durationSec: z.number().optional(),
                  })
                )
                .min(1)
                .max(2000),
              mode: z.enum(['recycle_bin', 'permanent']).optional(),
              batchLabel: z.string().trim().min(1).max(120).optional(),
            }),
          },
        },
      },
    },
    responses: {
      202: {
        description: 'Inbox delete job started',
        content: { 'application/json': { schema: BatchJobSchema } },
      },
      400: {
        description: 'Invalid inbox delete request',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Forbidden',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      409: {
        description: 'Inbox scan, import, or delete is currently running',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(startInboxDeleteRoute, (c) => {
    const body = c.req.valid('json');
    for (const activeJob of deps.batchJobs.getActiveJobs()) {
      if (
        activeJob.kind === 'import' ||
        activeJob.kind === 'inbox_scan' ||
        activeJob.kind === 'inbox_delete'
      ) {
        return c.json(
          { error: 'Cannot delete inbox items while an inbox scan, import, or delete is running' },
          409
        );
      }
    }
    try {
      const auth = c.get('auth');
      const job = deps.batchJobs.startInboxDeleteJob(body.items, {
        mode: body.mode ?? 'recycle_bin',
        actorUserId: auth?.userId ?? null,
        batchLabel: body.batchLabel ?? null,
        onDeletedPaths: (deletedPaths) => deps.batchJobs.pruneInboxScanResults(deletedPaths),
      });
      return c.json(job, 202);
    } catch (err) {
      if (err instanceof InboxValidationError) {
        if (err.statusCode === 409) return c.json({ error: err.message }, 409);
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  const getInboxHistoryRoute = createRoute({
    method: 'get',
    path: '/history',
    tags: ['Inbox'],
    summary: 'List inbox import/upload history (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        action: z.enum(['imported', 'failed', 'uploaded']).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional().default(30),
        offset: z.coerce.number().int().min(0).optional().default(0),
      }),
    },
    responses: {
      200: {
        description: 'Inbox history',
        content: { 'application/json': { schema: InboxHistoryResponseSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    },
  });

  const clearInboxHistoryRoute = createRoute({
    method: 'delete',
    path: '/history',
    tags: ['Inbox'],
    summary: 'Clear all inbox history (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Inbox history cleared',
        content: {
          'application/json': {
            schema: z.object({ deletedCount: z.number().int().nonnegative() }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    },
  });

  router.openapi(getInboxHistoryRoute, (c) => {
    const { action, limit, offset } = c.req.valid('query');
    const { entries, total } = getInboxHistoryPage(deps.db, { action, limit, offset });
    return c.json({ entries, total, limit, offset }, 200);
  });

  router.openapi(clearInboxHistoryRoute, (c) => {
    const deletedCount = clearInboxHistory(deps.db);
    return c.json({ deletedCount }, 200);
  });

  const INBOX_AUDIO_MIME_TYPES: Record<string, string> = {
    '.mp3': 'audio/mpeg',
    '.m4b': 'audio/mp4',
    '.m4a': 'audio/mp4',
    '.mp4': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/opus',
    '.flac': 'audio/flac',
    '.wav': 'audio/wav',
    '.aac': 'audio/aac',
    '.wma': 'audio/x-ms-wma',
  };

  const streamInboxQuery = z.object({
    path: z.string().min(1).max(2000),
  });

  const streamInboxResponses = {
    200: { description: 'Full audio stream' },
    206: { description: 'Partial audio stream (Range request)' },
    304: { description: 'Not Modified' },
    400: {
      description: 'Invalid path or inbox not configured',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Audio file not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    416: { description: 'Range Not Satisfiable' },
  };

  const streamInboxGetRoute = createRoute({
    method: 'get',
    path: '/stream',
    tags: ['Inbox'],
    summary: 'Stream a staged inbox audio file for preview (admin only)',
    security: [{ BearerAuth: [] }],
    request: { query: streamInboxQuery },
    responses: streamInboxResponses,
  });

  const streamInboxHeadRoute = createRoute({
    method: 'head',
    path: '/stream',
    tags: ['Inbox'],
    summary: 'Probe staged inbox audio file headers (admin only)',
    security: [{ BearerAuth: [] }],
    request: { query: streamInboxQuery },
    responses: streamInboxResponses,
  });

  async function handleInboxStream(c: Context<HonoEnv>, relativePath: string) {
    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const cleanedRel = relativePath.replace(/^\/+/, '');
    if (!cleanedRel || cleanedRel.includes('\0')) {
      return c.json({ error: 'Invalid audio file path' }, 400);
    }
    const firstSegment = cleanedRel.split(/[\\/]/)[0]?.toLowerCase();
    if (firstSegment === '.recycle-bin') {
      return c.json({ error: 'Invalid audio file path' }, 400);
    }

    const fullPath = resolvePathInsideRoot(inboxConfig.inboxPath, cleanedRel, { strict: true });
    if (!fullPath || !isRealPathInsideAnyRoot([inboxConfig.inboxPath], fullPath)) {
      return c.json({ error: 'Invalid audio file path' }, 400);
    }

    const ext = extname(fullPath).toLowerCase();
    const mimeType = INBOX_AUDIO_MIME_TYPES[ext];
    if (!mimeType) {
      return c.json({ error: 'Unsupported audio file format' }, 400);
    }

    let st;
    try {
      st = statSync(fullPath);
    } catch {
      return c.json({ error: 'Audio file not found' }, 404);
    }

    if (!st.isFile()) {
      return c.json({ error: 'Audio file not found' }, 404);
    }

    const etag = `"inbox-${st.size}-${Math.floor(st.mtimeMs)}"`;
    return serveAudioFile(c, {
      filePath: fullPath,
      mimeType,
      etag,
      lastModifiedMs: st.mtimeMs,
      filename: basename(fullPath),
      download: false,
    });
  }

  router.openapi(streamInboxGetRoute, async (c) => {
    const { path } = c.req.valid('query');
    return handleInboxStream(c, path);
  });

  router.openapi(streamInboxHeadRoute, async (c) => {
    const { path } = c.req.valid('query');
    return handleInboxStream(c, path);
  });

  const getInboxEbookRoute = createRoute({
    method: 'get',
    path: '/ebook',
    tags: ['Inbox'],
    summary: 'Serve a staged inbox EPUB file for in-browser preview (admin only)',
    security: [{ BearerAuth: [] }],
    request: { query: streamInboxQuery },
    responses: {
      200: { description: 'EPUB file bytes' },
      304: { description: 'Not Modified' },
      400: {
        description: 'Invalid path, unsupported format, or inbox not configured',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
      404: {
        description: 'EPUB file not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getInboxEbookRoute, async (c) => {
    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const { path: relativePath } = c.req.valid('query');
    const cleanedRel = relativePath.replace(/^\/+/, '');
    if (!cleanedRel || cleanedRel.includes('\0')) {
      return c.json({ error: 'Invalid ebook file path' }, 400);
    }
    const firstSegment = cleanedRel.split(/[\\/]/)[0]?.toLowerCase();
    if (firstSegment === '.recycle-bin') {
      return c.json({ error: 'Invalid ebook file path' }, 400);
    }

    const fullPath = resolvePathInsideRoot(inboxConfig.inboxPath, cleanedRel, { strict: true });
    if (!fullPath || !isRealPathInsideAnyRoot([inboxConfig.inboxPath], fullPath)) {
      return c.json({ error: 'Invalid ebook file path' }, 400);
    }

    if (!isEbookFilename(fullPath)) {
      return c.json({ error: 'Unsupported ebook file format' }, 400);
    }

    let st;
    try {
      st = statSync(fullPath);
    } catch {
      return c.json({ error: 'Ebook file not found' }, 404);
    }

    if (!st.isFile()) {
      return c.json({ error: 'Ebook file not found' }, 404);
    }

    const etag = `"inbox-ebook-${st.size}-${Math.floor(st.mtimeMs)}"`;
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

    const file = Bun.file(fullPath);
    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': getEbookMimeType(fullPath),
        'Content-Length': String(st.size),
        ETag: etag,
        'Cache-Control': 'private, no-cache',
        'Content-Disposition': buildContentDisposition('inline', basename(fullPath)),
      },
    });
  });

  const InboxAudioIdentifyResultSchema = z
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
    .openapi('InboxAudioIdentifyResult');

  const identifyInboxAudioRoute = createRoute({
    method: 'post',
    path: '/identify-audio',
    tags: ['Inbox'],
    summary: 'Identify a staged inbox audiobook by analyzing intro/outro audio clips (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: z.object({
              trackRelativePaths: z.array(z.string().min(1)).min(1).max(200),
              durationSec: z.number().nonnegative().nullable().optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Extracted bibliographic metadata and transcript from audio intro/outro',
        content: { 'application/json': { schema: InboxAudioIdentifyResultSchema } },
      },
      400: {
        description: 'Invalid request or audio identification disabled',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      502: {
        description: 'Audio identification provider failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  const resolveFirstAndLastInboxAudioTrack = (
    inboxPath: string,
    trackRelativePaths: string[]
  ): [string, string] | null => {
    const resolveValidTrack = (rawRel: string): string | null => {
      const cleanedRel = rawRel.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!cleanedRel || cleanedRel.includes('\0')) return null;
      if (cleanedRel.split('/')[0]?.toLowerCase() === '.recycle-bin') return null;
      const fullPath = resolvePathInsideRoot(inboxPath, cleanedRel, { strict: true });
      if (!fullPath || !isRealPathInsideAnyRoot([inboxPath], fullPath)) return null;
      const ext = extname(fullPath).toLowerCase();
      if (!INBOX_AUDIO_MIME_TYPES[ext]) return null;
      try {
        if (statSync(fullPath).isFile()) return fullPath;
      } catch {
        // skip unreadable track
      }
      return null;
    };
    let firstTrackPath: string | null = null;
    let firstIdx = -1;
    for (let i = 0; i < trackRelativePaths.length; i++) {
      const resolved = resolveValidTrack(trackRelativePaths[i]!);
      if (resolved) {
        firstTrackPath = resolved;
        firstIdx = i;
        break;
      }
    }
    if (!firstTrackPath) return null;
    let lastTrackPath = firstTrackPath;
    for (let i = trackRelativePaths.length - 1; i > firstIdx; i--) {
      const resolved = resolveValidTrack(trackRelativePaths[i]!);
      if (resolved) {
        lastTrackPath = resolved;
        break;
      }
    }
    return [firstTrackPath, lastTrackPath];
  };

  router.openapi(identifyInboxAudioRoute, async (c) => {
    const audioSettings = getAudioIdentifyResolvedConfig(deps.db, deps.config);
    if (!audioSettings.enabled || !audioSettings.configured) {
      return c.json(
        {
          error:
            'Audio intro identification is not enabled or configured. Configure it in Admin → Integrations.',
        },
        400
      );
    }

    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const { trackRelativePaths, durationSec } = c.req.valid('json');
    const resolvedTracks = resolveFirstAndLastInboxAudioTrack(
      inboxConfig.inboxPath,
      trackRelativePaths
    );
    if (!resolvedTracks) {
      return c.json({ error: 'No readable inbox audio tracks found for identification' }, 400);
    }

    const identifyAbort = combineAbortSignals(c.req.raw.signal, deps.shutdownSignal);
    try {
      const hints = loadAudioIdentifyLibraryHints(deps.db);
      const result = await identifyAudiobookFromAudio({
        trackPaths: resolvedTracks,
        totalDurationSec: durationSec ?? null,
        settings: audioSettings,
        hints,
        fetchFn: deps.fetchFn,
        signal: identifyAbort.signal,
      });
      return c.json(result, 200);
    } catch (err) {
      const msg =
        err instanceof AudioIdentifyError
          ? err.message
          : safeClientError(err, 'Audio intro identification failed');
      return c.json({ error: msg }, 502);
    } finally {
      identifyAbort.cleanup();
    }
  });

  const startIdentifyInboxAudioRoute = createRoute({
    method: 'post',
    path: '/identify-audio/start',
    tags: ['Inbox'],
    summary:
      'Start a background job to identify an inbox item from intro/outro audio clips with live progress (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              trackRelativePaths: z.array(z.string().min(1)).min(1).max(200),
              durationSec: z.number().nonnegative().nullable().optional(),
              title: z.string().trim().max(300).optional(),
              itemKey: z.string().trim().max(300).optional(),
            }),
          },
        },
        required: true,
      },
    },
    responses: {
      202: {
        description: 'Audio identification job started',
        content: { 'application/json': { schema: BatchJobSchema } },
      },
      400: {
        description: 'Invalid request or audio identification disabled',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(startIdentifyInboxAudioRoute, async (c) => {
    const audioSettings = getAudioIdentifyResolvedConfig(deps.db, deps.config);
    if (!audioSettings.enabled || !audioSettings.configured) {
      return c.json(
        {
          error:
            'Audio intro identification is not enabled or configured. Configure it in Admin → Integrations.',
        },
        400
      );
    }

    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const { trackRelativePaths, durationSec, title, itemKey } = c.req.valid('json');
    const resolvedTracks = resolveFirstAndLastInboxAudioTrack(
      inboxConfig.inboxPath,
      trackRelativePaths
    );
    if (!resolvedTracks) {
      return c.json({ error: 'No readable inbox audio tracks found for identification' }, 400);
    }

    const fallbackName = basename(resolvedTracks[0]).replace(/\.[^.]+$/, '') || 'Inbox audiobook';
    const targetId = `inbox:${itemKey?.trim() || trackRelativePaths[0]}`;
    const job = deps.batchJobs.startIdentifyAudioJob({
      targetId,
      bookId: null,
      title: title?.trim() || fallbackName,
      trackPaths: resolvedTracks,
      totalDurationSec: durationSec ?? null,
      settings: audioSettings,
    });
    return c.json(job, 202);
  });

  const getInboxCoverRoute = createRoute({
    method: 'get',
    path: '/cover',
    tags: ['Inbox'],
    summary: 'Get local cover art for a staged inbox item (sidecar or embedded, admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        sourceRelativePath: z.string().optional(),
        trackRelativePath: z.string().optional(),
      }),
    },
    responses: {
      200: { description: 'Cover image bytes' },
      400: {
        description: 'Inbox not configured or invalid path',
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
        description: 'Inbox item or local cover not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getInboxCoverRoute, async (c) => {
    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const { sourceRelativePath, trackRelativePath } = c.req.valid('query');
    const rawSourceRel = (sourceRelativePath ?? '').replace(/^\/+/, '');
    if (
      !rawSourceRel ||
      rawSourceRel.includes('\0') ||
      rawSourceRel.split(/[\\/]/)[0]?.toLowerCase() === '.recycle-bin'
    ) {
      return c.json({ error: 'Invalid sourceRelativePath' }, 400);
    }

    const sourceAbsPath = resolvePathInsideRoot(inboxConfig.inboxPath, rawSourceRel, {
      strict: true,
    });
    if (!sourceAbsPath || !isRealPathInsideAnyRoot([inboxConfig.inboxPath], sourceAbsPath)) {
      return c.json({ error: 'Path is outside inbox' }, 400);
    }

    let sourceStat: ReturnType<typeof statSync> | null = null;
    try {
      sourceStat = statSync(sourceAbsPath);
    } catch {
      return c.json({ error: 'Inbox item not found' }, 404);
    }

    const sendImageBytes = (bytes: Uint8Array) => {
      const info = inspectImageBytes(bytes);
      const contentType = info?.mimeType ?? 'image/jpeg';
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=300',
        },
      });
    };

    if (sourceStat.isDirectory()) {
      const sidecarCover = findExistingSidecarCoverPath(inboxConfig.inboxPath, rawSourceRel);
      if (sidecarCover && isRealPathInsideAnyRoot([inboxConfig.inboxPath], sidecarCover)) {
        try {
          const bytes = new Uint8Array(await readFile(sidecarCover));
          if (bytes.length > 0) return sendImageBytes(bytes);
        } catch {
          // fall through to embedded cover extraction
        }
      }
      // Fallback: check for an EPUB cover inside an ebook-only inbox folder
      if (!trackRelativePath) {
        const folderEpubs = findEbooksInBookDir(sourceAbsPath);
        if (folderEpubs[0] && isRealPathInsideAnyRoot([inboxConfig.inboxPath], folderEpubs[0])) {
          const parsed = extractEpubMetadataFromFile(folderEpubs[0], { includeCover: true });
          if (parsed?.cover && parsed.cover.bytes.byteLength > 0) {
            return sendImageBytes(parsed.cover.bytes);
          }
        }
      }
    } else if (sourceStat.isFile()) {
      const stem = stripBookFileExtension(sourceAbsPath);
      const parentDir = dirname(sourceAbsPath);
      for (const imgExt of ['.jpg', '.jpeg', '.png', '.webp']) {
        const candidate = join(parentDir, `${stem}${imgExt}`);
        if (existsSync(candidate) && isRealPathInsideAnyRoot([inboxConfig.inboxPath], candidate)) {
          try {
            const bytes = new Uint8Array(await readFile(candidate));
            if (bytes.length > 0) return sendImageBytes(bytes);
          } catch {
            // fall through
          }
        }
      }
      if (isEbookFilename(sourceAbsPath)) {
        const parsed = extractEpubMetadataFromFile(sourceAbsPath, { includeCover: true });
        if (parsed?.cover && parsed.cover.bytes.byteLength > 0) {
          return sendImageBytes(parsed.cover.bytes);
        }
        return c.json({ error: 'No local cover found' }, 404);
      }
      if (!INBOX_AUDIO_MIME_TYPES[extname(sourceAbsPath).toLowerCase()]) {
        return c.json({ error: 'No local cover found' }, 404);
      }
      const embedded = await extractEmbeddedCoverBytes(sourceAbsPath, c.req.raw.signal);
      if (embedded && embedded.length > 0) {
        return sendImageBytes(embedded);
      }
      return c.json({ error: 'No local cover found' }, 404);
    }

    const rawTrackRel = (trackRelativePath ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (
      rawTrackRel &&
      !rawTrackRel.includes('\0') &&
      rawTrackRel.split('/')[0]?.toLowerCase() !== '.recycle-bin'
    ) {
      const trackAbsPath = resolvePathInsideRoot(inboxConfig.inboxPath, rawTrackRel, {
        strict: true,
      });
      if (
        trackAbsPath &&
        isRealPathInsideAnyRoot([inboxConfig.inboxPath], trackAbsPath) &&
        (!sourceStat.isDirectory() || isStrictlyInsideRoot(sourceAbsPath, trackAbsPath)) &&
        INBOX_AUDIO_MIME_TYPES[extname(trackAbsPath).toLowerCase()]
      ) {
        try {
          if (statSync(trackAbsPath).isFile()) {
            const embedded = await extractEmbeddedCoverBytes(trackAbsPath, c.req.raw.signal);
            if (embedded && embedded.length > 0) {
              return sendImageBytes(embedded);
            }
          }
        } catch {
          // fall through to 404
        }
      }
    }

    return c.json({ error: 'No local cover found' }, 404);
  });

  const getInboxFileMetadataRoute = createRoute({
    method: 'get',
    path: '/file-metadata',
    tags: ['Inbox'],
    summary:
      'Inspect embedded audio metadata, raw tags, and chapters for an inbox file (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        path: z.string().min(1),
      }),
    },
    responses: {
      200: {
        description: 'Embedded audio metadata and raw tags',
        content: { 'application/json': { schema: InboxFileMetadataResponseSchema } },
      },
      400: {
        description: 'Inbox not configured or invalid path',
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
        description: 'Inbox file not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      500: {
        description: 'Failed to inspect audio file metadata',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getInboxFileMetadataRoute, async (c) => {
    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const { path: rawPath } = c.req.valid('query');
    const relPath = rawPath.replace(/^\/+/, '');
    if (
      !relPath ||
      relPath.includes('\0') ||
      relPath.split(/[\\/]/)[0]?.toLowerCase() === '.recycle-bin'
    ) {
      return c.json({ error: 'Invalid file path' }, 400);
    }

    const absPath = resolvePathInsideRoot(inboxConfig.inboxPath, relPath, { strict: true });
    if (!absPath || !isRealPathInsideAnyRoot([inboxConfig.inboxPath], absPath)) {
      return c.json({ error: 'Path is outside inbox' }, 400);
    }

    const ext = extname(absPath).toLowerCase();
    const isEbook = isEbookFilename(absPath);
    if (!INBOX_AUDIO_MIME_TYPES[ext] && !isEbook) {
      return c.json({ error: 'Unsupported audio or ebook file type' }, 400);
    }

    let fileStat: ReturnType<typeof statSync>;
    try {
      fileStat = statSync(absPath);
      if (!fileStat.isFile()) {
        return c.json({ error: 'Inbox file not found' }, 404);
      }
    } catch {
      return c.json({ error: 'Inbox file not found' }, 404);
    }

    if (isEbook) {
      const ebookFormat = detectEbookFormat({ filename: absPath });
      const parsed = extractEpubMetadataFromFile(absPath);
      if (!parsed) {
        return c.json(
          { error: `Failed to parse embedded ${ebookFormat.toUpperCase()} metadata` },
          500
        );
      }
      const sortedRawTags: Record<string, string> = {};
      if (parsed.rawTags) {
        for (const key of Object.keys(parsed.rawTags).sort((a, b) => a.localeCompare(b))) {
          const val = parsed.rawTags[key];
          if (val !== undefined) sortedRawTags[key] = val;
        }
      }
      return c.json(
        {
          relativePath: relPath,
          filename: basename(absPath),
          sizeBytes: fileStat.size,
          durationSec: 0,
          codec: ebookFormat,
          bitrate: null,
          channels: null,
          channelLayout: null,
          sampleRate: null,
          hasEmbeddedCover: Boolean(parsed.coverZipPath || parsed.coverHref),
          parsed: {
            title: parsed.title,
            subtitle: parsed.subtitle,
            album: parsed.title,
            artist: parsed.authors.join(', ') || null,
            albumArtist: parsed.authors.join(', ') || null,
            authors: parsed.authors,
            narrator: null,
            series: parsed.series,
            seriesIndex: parsed.seriesIndex,
            publisher: parsed.publisher,
            publishedYear: parsed.publishedYear,
            publishedDate: parsed.publishedDate,
            language: parsed.language,
            asin: parsed.asin,
            isbn: parsed.isbn,
            genres: parsed.genres,
            tags: [],
            description: parsed.description,
            trackNumber: null,
            discNumber: null,
            explicit: false,
            abridged: false,
          },
          chapters: [],
          rawTags: sortedRawTags,
        },
        200
      );
    }

    try {
      const probe = await probeAudioFileFast(absPath, c.req.raw.signal);
      const sortedRawTags: Record<string, string> = {};
      for (const key of Object.keys(probe.rawTags).sort((a, b) => a.localeCompare(b))) {
        const val = probe.rawTags[key];
        if (val !== undefined) sortedRawTags[key] = val;
      }

      return c.json(
        {
          relativePath: relPath,
          filename: basename(absPath),
          sizeBytes: fileStat.size,
          durationSec: probe.durationSec,
          codec: probe.codec,
          bitrate: probe.bitrate,
          channels: probe.channels ?? null,
          channelLayout: probe.channelLayout ?? null,
          sampleRate: probe.sampleRate ?? null,
          hasEmbeddedCover: probe.hasEmbeddedCover,
          parsed: {
            title: probe.title,
            subtitle: probe.subtitle,
            album: probe.album,
            artist: probe.artist,
            albumArtist: probe.albumArtist,
            narrator: probe.narrator,
            series: probe.series,
            seriesIndex: probe.seriesIndex,
            publisher: probe.publisher,
            publishedYear: probe.publishedYear,
            publishedDate: probe.publishedDate,
            language: probe.language,
            asin: probe.asin,
            isbn: probe.isbn,
            genres: probe.genres,
            tags: probe.tags,
            description: probe.description,
            trackNumber: probe.trackNumber,
            discNumber: probe.discNumber,
            explicit: probe.explicit,
            abridged: probe.abridged,
          },
          chapters: probe.chapters.map((ch) => ({
            index: ch.index,
            title: ch.title,
            startSec: ch.startSec,
            endSec: ch.endSec,
          })),
          rawTags: sortedRawTags,
        },
        200
      );
    } catch (err) {
      return c.json({ error: safeClientError(err, 'Failed to read embedded metadata') }, 500);
    }
  });

  return router;
}
