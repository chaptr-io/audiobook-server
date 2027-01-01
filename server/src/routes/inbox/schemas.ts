import { z } from '@hono/zod-openapi';
import { INBOX_ROUTING_RULE_FIELDS } from '../../lib/app-settings';
import { isEbookFilename } from '../../lib/ebook-formats';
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
} from '../schemas';

export const InboxRoutingRuleFieldSchema = z.enum(INBOX_ROUTING_RULE_FIELDS);

export const InboxRoutingRuleSchema = z
  .object({
    id: z.string().min(1).max(100),
    libraryId: z.string().uuid(),
    field: InboxRoutingRuleFieldSchema,
    pattern: z.string().trim().min(1).max(200),
    enabled: z.boolean(),
  })
  .openapi('InboxRoutingRule');

export const InboxConfigResponseSchema = z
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

export const InboxCountResponseSchema = z
  .object({
    count: z.number().int().nonnegative(),
    configured: z.boolean(),
    valid: z.boolean(),
  })
  .openapi('InboxCountResponse');

export const UpdateInboxConfigRequestSchema = z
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

export const SafeSingleFilenameSchema = z
  .string()
  .min(1)
  .refine(
    (v) => v !== '.' && v !== '..' && !v.includes('/') && !v.includes('\\') && !v.includes('\0'),
    'Filename must not contain path separators or traversal segments'
  );

export const InboxTrackInfoSchema = z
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

export const InboxFolderAnomalySchema = z
  .object({
    kind: z.enum(['duplicate_encodes', 'multiple_books']),
    message: z.string(),
    trackCount: z.number().int().min(2),
  })
  .openapi('InboxFolderAnomaly');

export const InboxConflictTargetSchema = z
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

export const InboxDuplicateWarningSchema = z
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

export const InboxEmbeddedMetadataSchema = z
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

export const InboxFileMetadataChapterSchema = z
  .object({
    index: z.number().int().nonnegative(),
    title: z.string(),
    startSec: z.number().nonnegative(),
    endSec: z.number().nonnegative(),
  })
  .openapi('InboxFileMetadataChapter');

export const InboxFileMetadataResponseSchema = z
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

export const InboxTargetBookSummarySchema = z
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

export const SafeEbookFilenameSchema = SafeSingleFilenameSchema.refine(
  (value) => isEbookFilename(value),
  'Filename must have a supported ebook extension'
);

export const InboxEbookInfoSchema = z
  .object({
    filename: SafeEbookFilenameSchema,
    sourceRelativePath: z.string(),
    targetFilename: SafeEbookFilenameSchema,
    sizeBytes: z.number().int().nonnegative(),
  })
  .openapi('InboxEbookInfo');

export const InboxStagedItemSchema = z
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

export const InboxPreviewItemInputSchema = z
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

export const InboxScanRequestSchema = z
  .object({
    region: AudibleRegionSchema.optional(),
    autoQuickMatch: z.boolean().optional(),
    force: z.boolean().optional(),
    skipMatched: z.boolean().optional(),
  })
  .openapi('InboxScanRequest');

export const InboxScanResponseSchema = z
  .object({
    scannedAt: z.string().datetime(),
    inboxPath: z.string(),
    items: z.array(InboxStagedItemSchema),
  })
  .openapi('InboxScanResponse');

export const InboxPreviewPatchSchema = InboxPreviewItemInputSchema.partial().extend({
  id: z.string().min(1),
});

export const InboxPreviewRequestSchema = z
  .object({
    items: z.array(InboxPreviewItemInputSchema).max(500).optional(),
    patches: z.array(InboxPreviewPatchSchema).max(500).optional(),
    expectedItemCount: z.number().int().nonnegative().optional(),
  })
  .refine((v) => v.items !== undefined || v.patches !== undefined, {
    message: 'Either items or patches must be provided',
  })
  .openapi('InboxPreviewRequest');

export const InboxPreviewResponseSchema = z
  .object({
    items: z.array(InboxStagedItemSchema),
  })
  .openapi('InboxPreviewResponse');

export const InboxSplitRequestSchema = z
  .object({
    sourceRelativePath: z.string().min(1),
    trackRelativePaths: z.array(z.string().min(1)).min(2),
    region: AudibleRegionSchema.optional(),
    autoQuickMatch: z.boolean().optional(),
  })
  .openapi('InboxSplitRequest');

export const InboxImportRequestSchema = z
  .object({
    items: z.array(InboxPreviewItemInputSchema).min(1).max(500),
    analyzeLoudness: z.boolean().optional(),
  })
  .openapi('InboxImportRequest');

export const InboxAudibleSearchResponseSchema = z
  .object({
    items: z.array(AudibleBookMatchSchema),
    confidences: z.record(z.string(), AudibleMatchConfidenceSchema).optional(),
    searchInfo: AudibleSearchInfoSchema,
  })
  .openapi('InboxAudibleSearchResponse');

export const InboxUploadResponseSchema = z
  .object({
    relativePath: z.string(),
    filename: z.string(),
    sizeBytes: z.number().int().nonnegative(),
  })
  .openapi('InboxUploadResponse');

export const InboxDeleteItemInputSchema = z
  .object({
    sourceRelativePath: z.string().min(1).max(1000),
    sourceKind: z.enum(['folder', 'file']),
    title: z.string().max(500).optional(),
    author: z.string().max(500).nullable().optional(),
    durationSec: z.number().nonnegative().optional(),
  })
  .openapi('InboxDeleteItemInput');

export const InboxDeleteRequestSchema = z
  .object({
    items: z.array(InboxDeleteItemInputSchema).min(1).max(500),
    mode: z.enum(['recycle_bin', 'permanent']).optional().default('recycle_bin'),
    batchLabel: z.string().trim().min(1).max(120).optional(),
  })
  .openapi('InboxDeleteRequest');

export const InboxDeleteResponseSchema = z
  .object({
    mode: z.enum(['recycle_bin', 'permanent']),
    deletedCount: z.number().int().nonnegative(),
    deletedPaths: z.array(z.string()),
    recycledIds: z.array(z.string().uuid()),
  })
  .openapi('InboxDeleteResponse');

export {
  AudibleBookMatchSchema,
  AudibleMatchConfidenceSchema,
  AudibleRegionSchema,
  AudibleSearchInfoSchema,
  BatchJobSchema,
  ErrorSchema,
  InboxHistoryResponseSchema,
  QuickMatchProviderSchema,
};
