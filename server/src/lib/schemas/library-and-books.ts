import { z } from '@hono/zod-openapi';
import { nullableRef } from './helpers';
import { BookHistoryChangeSchema } from './history-and-admin';
import {
  BookmarkSchema,
  ChapterSchema,
  LibraryFileSchema,
  LibraryParentDirectorySchema,
  ProgressSchema,
  TrackSchema,
} from './player-and-preferences';

export const BookEbookAlignmentSummarySchema = z.object({
  ebookId: z.string(),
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

export const ReadingProgressSchema = z.object({
  bookId: z.string(),
  ebookId: z.string(),
  cfi: z.string().nullable(),
  fraction: z.number().min(0).max(1),
  chapterIndex: z.number().int().min(0).nullable(),
  chapterTitle: z.string().nullable(),
  chapterFraction: z.number().min(0).max(1).nullable(),
  ebookSha256: z.string().nullable(),
  clientUpdatedAt: z.string(),
  serverUpdatedAt: z.string(),
});

export type SerializedReadingProgress = z.infer<typeof ReadingProgressSchema>;

export const BookEbookSummarySchema = z.object({
  id: z.string(),
  bookId: z.string(),
  label: z.string().nullable(),
  isPrimary: z.boolean(),
  filename: z.string(),
  mimeType: z.string(),
  format: BookEbookFormatSchema,
  sizeBytes: z.number().int().min(0),
  sha256: z.string(),
  storageKind: z.enum(['library', 'managed']),
  source: z.enum(['scan', 'upload', 'sync']),
  downloadUrl: z.string(),
  alignment: BookEbookAlignmentSummarySchema.nullable().optional(),
  readingProgress: ReadingProgressSchema.nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type SerializedBookEbook = z.infer<typeof BookEbookSummarySchema>;

export const BOOK_VERSION_ID_REGEX =
  /^(?:ver-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const BookVersionIdSchema = z
  .string()
  .regex(BOOK_VERSION_ID_REGEX, 'Invalid book version ID');

export const AuthorRefSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
  })
  .openapi('AuthorRef');

export const NarratorRefSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
  })
  .openapi('NarratorRef');

export const BookSeriesRefSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    sequence: z.string().nullable(),
  })
  .openapi('BookSeriesRef');

export const LibraryFolderSchema = z
  .object({
    id: z.string().uuid(),
    fullPath: z.string(),
    clientPath: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .openapi('LibraryFolder');

export const FolderLocationSchema = z
  .object({
    folderId: z.string().uuid().nullable(),
    folderFullPath: z.string(),
    relativePath: z.string(),
    fullPath: z.string(),
    bookCount: z.number().int().positive(),
    bookIds: z.array(z.string().uuid()).optional(),
  })
  .openapi('FolderLocation');

export const BookNumberPaddingSchema = z
  .enum(['auto', '2', '3', 'none'])
  .openapi('BookNumberPadding');

export const LibraryOrganizationConfigSchema = z
  .object({
    seriesFolderTemplate: z.string().trim().min(1).max(500),
    standaloneFolderTemplate: z.string().trim().min(1).max(500),
    renameAudioFiles: z.boolean(),
    singleFileTemplate: z.string().trim().min(1).max(300),
    multiFileTemplate: z.string().trim().min(1).max(300),
    bookNumberPadding: BookNumberPaddingSchema,
    groupMultiAuthorSeries: z.boolean(),
    cleanEmptyFolders: z.boolean(),
    useCustomEbookSchema: z.boolean().optional(),
    ebookSeriesFolderTemplate: z.string().trim().min(1).max(500).optional(),
    ebookStandaloneFolderTemplate: z.string().trim().min(1).max(500).optional(),
    renameEbookFiles: z.boolean().optional(),
    ebookFileTemplate: z.string().trim().min(1).max(300).optional(),
  })
  .openapi('LibraryOrganizationConfig');

export const LibraryOrganizationConfigPatchSchema =
  LibraryOrganizationConfigSchema.partial().openapi('LibraryOrganizationConfigPatch');

export const LibrarySummarySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    icon: z.string(),
    usePathFallback: z.boolean(),
    organization: LibraryOrganizationConfigSchema,
    hasCustomOrganization: z.boolean().optional(),
    displayOrder: z.number().int().nonnegative(),
    bookCount: z.number().int().nonnegative(),
    isScanning: z.boolean(),
    folders: z.array(LibraryFolderSchema),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi('LibrarySummary');

export const FilesystemBrowseResponseSchema = z
  .object({
    currentPath: z.string(),
    parentPath: z.string().nullable(),
    defaultPath: z.string(),
    directories: z.array(
      z.object({
        name: z.string(),
        fullPath: z.string(),
      })
    ),
  })
  .openapi('FilesystemBrowseResponse');

export const MatchMethodSchema = z.enum(['quick', 'manual']).openapi('MatchMethod');

export const BookLoudnessSchema = z
  .object({
    integratedLufs: z.number(),
    truePeakDb: z.number(),
    lra: z.number().nullable(),
    analyzedAt: z.string().datetime(),
  })
  .openapi('BookLoudness');

export const BookHardcoverMappingSchema = z.object({
  bookId: z.string().uuid(),
  hardcoverBookId: z.number().int(),
  hardcoverEditionId: z.number().int().nullable(),
  hardcoverSlug: z.string().nullable(),
  hardcoverTitle: z.string().nullable(),
  hardcoverUrl: z.string(),
  matchMethod: z.string(),
  editionAudioSeconds: z.number().int().nullable(),
  editionPages: z.number().int().nullable(),
  lastSyncedPositionSec: z.number().nullable(),
  lastSyncedFinished: z.boolean(),
  lastSyncedAt: z.string().nullable(),
  lastError: z.string().nullable(),
});

const CoverRgbSchema = z.tuple([
  z.number().int().min(0).max(255),
  z.number().int().min(0).max(255),
  z.number().int().min(0).max(255),
]);

export const CoverAmbientPaletteSchema = z
  .object({
    primary: CoverRgbSchema,
    secondary: CoverRgbSchema,
    accent: CoverRgbSchema,
    glow: CoverRgbSchema,
  })
  .openapi('CoverAmbientPalette');

export const BookVersionSchema = z
  .object({
    id: BookVersionIdSchema,
    bookId: z.string().uuid(),
    label: z.string(),
    format: z.string(),
    codec: z.string().nullable(),
    bitrate: z.number().int().nullable(),
    mono: z.boolean(),
    isPrimary: z.boolean(),
    storageSubdir: z.string().nullable(),
    trackCount: z.number().int().nonnegative(),
    totalSizeBytes: z.number().int().nonnegative(),
    durationSec: z.number().nonnegative(),
    sourceVersionId: BookVersionIdSchema.nullable(),
    createdFrom: z.enum(['scan', 'convert', 'restore']),
    trashedAt: z.string().datetime().nullable(),
    trashedRecycleDir: z.string().nullable(),
    trashedByUserId: z.string().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    expiresAt: z.string().datetime().nullable().optional(),
  })
  .openapi('BookVersion');

export const BookSummarySchema = z
  .object({
    id: z.string().uuid(),
    libraryId: z.string().uuid().nullable(),
    title: z.string(),
    subtitle: z.string().nullable(),
    author: z.string().nullable(),
    narrator: z.string().nullable(),
    series: z.string().nullable(),
    seriesIndex: z.string().nullable(),
    authors: z.array(AuthorRefSchema),
    narrators: z.array(NarratorRefSchema),
    seriesList: z.array(BookSeriesRefSchema),
    publisher: z.string().nullable(),
    description: z.string().nullable(),
    hasDescription: z.boolean().optional(),
    publishedYear: z.number().int().nullable(),
    publishedDate: z.string().nullable(),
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
    trackCount: z.number().int().nonnegative().optional(),
    hasAudio: z.boolean().optional(),
    hasEbook: z.boolean().optional(),
    ebookCount: z.number().int().nonnegative().optional(),
    ebookFormats: z.array(BookEbookFormatSchema).optional(),
    chapterCount: z.number().int().nonnegative(),
    audioCodec: z.string().nullable().optional(),
    isSingleFile: z.boolean(),
    isOrganized: z.boolean().nullable(),
    organizedAt: z.string().datetime().nullable(),
    fileMetadataSynced: z.boolean().nullable(),
    fileMetadataDiffCount: z.number().int().nonnegative().nullable(),
    hasCover: z.boolean(),
    coverUrl: z.string().nullable(),
    coverPalette: nullableRef(CoverAmbientPaletteSchema).optional(),
    isMatched: z.boolean(),
    matchedSource: z.string().nullable(),
    matchedSourceUrl: z.string().nullable().optional(),
    matchedMethod: nullableRef(MatchMethodSchema),
    matchedAt: z.string().datetime().nullable(),
    audioTranscript: z.string().nullable().optional(),
    rating: z.number().min(0).max(5).nullable(),
    ratingCount: z.number().int().nonnegative().nullable(),
    ratingSource: z.string().nullable(),
    userRating: z.number().min(0.5).max(5).nullable().optional(),
    userReview: z.string().nullable().optional(),
    userRatingUpdatedAt: z.string().datetime().nullable().optional(),
    missingAt: z.string().datetime().nullable(),
    loudness: nullableRef(BookLoudnessSchema),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    progress: ProgressSchema.nullable(),
    readingProgressSummary: z
      .object({
        ebookId: z.string(),
        fraction: z.number().min(0).max(1),
        chapterIndex: z.number().int().min(0).nullable(),
        chapterTitle: z.string().nullable(),
        serverUpdatedAt: z.string().datetime(),
      })
      .nullable()
      .optional(),
    hardcover: z
      .object({
        enabled: z.boolean(),
        syncReviews: z.boolean().optional(),
        minProgressPercent: z.number().optional(),
        mapping: BookHardcoverMappingSchema.nullable(),
      })
      .optional(),
  })
  .openapi('BookSummary');

export const BookDetailSchema = BookSummarySchema.extend({
  activeVersionId: BookVersionIdSchema.nullable().optional(),
  versions: z.array(BookVersionSchema).optional(),
  folderId: z.string().uuid().nullable(),
  folderFullPath: z.string(),
  relativePath: z.string(),
  fullPath: z.string(),
  pathKind: z.enum(['folder', 'file']),
  tracks: z.array(TrackSchema),
  chapters: z.array(ChapterSchema),
  bookmarks: z.array(BookmarkSchema),
  ebooks: z.array(BookEbookSummarySchema),
}).openapi('BookDetail');

export const BookLibraryFilesSchema = z
  .object({
    pathKind: z.enum(['folder', 'file']),
    libraryFiles: z.array(LibraryFileSchema),
    libraryParentDirectories: z.array(LibraryParentDirectorySchema),
  })
  .openapi('BookLibraryFiles');

export const MissingBookSummarySchema = BookSummarySchema.extend({
  relativePath: z.string(),
  missingTrackCount: z.number().int().nonnegative(),
}).openapi('MissingBookSummary');

export const PreviewBookSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string(),
    coverUrl: z.string().nullable(),
    sequence: z.string().nullable().optional(),
    durationSec: z.number().nonnegative(),
    isFinished: z.boolean(),
  })
  .openapi('PreviewBook');

export const AudibleRegionSchema = z.enum([
  'us',
  'uk',
  'ca',
  'au',
  'de',
  'fr',
  'es',
  'it',
  'in',
  'jp',
]);

export const AudibleSeriesMissingBookSchema = z
  .object({
    asin: z.string(),
    title: z.string(),
    subtitle: z.string().nullable(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    sequence: z.string().nullable(),
    coverUrl: z.string().nullable(),
    publishedDate: z.string().nullable(),
    durationSec: z.number().nonnegative().nullable(),
    rating: z.number().nullable().optional(),
    ratingCount: z.number().int().nonnegative().nullable().optional(),
    dramatized: z.boolean().optional(),
    region: AudibleRegionSchema,
    audibleUrl: z.string(),
  })
  .openapi('AudibleSeriesMissingBook');

export const AudibleAuthorMissingBookSchema = AudibleSeriesMissingBookSchema.extend({
  seriesName: z.string().nullable(),
  trackedBookId: z.string().uuid().nullable().optional(),
}).openapi('AudibleAuthorMissingBook');

export const SeriesSummarySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    description: z.string().nullable(),
    fallbackDescription: z.string().nullable(),
    fallbackDescriptionBookTitle: z.string().nullable(),
    audibleMissingCount: z.number().int().nullable(),
    audibleCheckedAt: z.string().nullable(),
    audibleCheckedRegion: AudibleRegionSchema.nullable(),
    audibleMissingBooks: z.array(AudibleSeriesMissingBookSchema).nullable(),
    ignoreMissingReleased: z.boolean(),
    tracked: z.boolean().optional(),
    trackedLibraryId: z.string().uuid().nullable().optional(),
    trackedAuthorHint: z.string().nullable().optional(),
    hasSplitFolders: z.boolean().optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    bookCount: z.number().int(),
    completedCount: z.number().int(),
    totalDurationSec: z.number().nonnegative(),
    books: z.array(PreviewBookSchema),
  })
  .openapi('SeriesSummary');

export const TrackedBookSourceSchema = z.enum(['audible', 'hardcover', 'manual']);

export const TrackedBookSummarySchema = z
  .object({
    id: z.string().uuid(),
    libraryId: z.string().uuid().nullable(),
    title: z.string(),
    subtitle: z.string().nullable(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    seriesName: z.string().nullable(),
    seriesSequence: z.string().nullable(),
    existingSeriesId: z.string().uuid().nullable(),
    description: z.string().nullable(),
    publishedDate: z.string().nullable(),
    publishedYear: z.number().int().nullable(),
    durationSec: z.number().nonnegative().nullable(),
    coverUrl: z.string().nullable(),
    asin: z.string().nullable(),
    isbn: z.string().nullable(),
    audibleUrl: z.string().nullable(),
    region: AudibleRegionSchema,
    source: TrackedBookSourceSchema,
    externalId: z.string().nullable(),
    rating: z.number().min(0).max(5).nullable(),
    ratingCount: z.number().int().nonnegative().nullable(),
    isUpcoming: z.boolean(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi('TrackedBookSummary');

export const MissingBookDetailSeriesRefSchema = z
  .object({
    id: z.string().uuid().nullable(),
    name: z.string(),
    sequence: z.string().nullable(),
    libraryId: z.string().uuid().nullable(),
  })
  .openapi('MissingBookDetailSeriesRef');

export const MissingBookDetailAuthorRefSchema = z
  .object({
    id: z.string().uuid().nullable(),
    name: z.string(),
  })
  .openapi('MissingBookDetailAuthorRef');

export const MissingBookDetailLibraryRefSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
  })
  .openapi('MissingBookDetailLibraryRef');

export const MissingBookDetailResponseSchema = z
  .object({
    kind: z.enum(['audible', 'gap']),
    asin: z.string().nullable(),
    isbn: z.string().nullable(),
    title: z.string(),
    subtitle: z.string().nullable(),
    authors: z.array(MissingBookDetailAuthorRefSchema),
    narrators: z.array(z.string()),
    series: z.array(MissingBookDetailSeriesRefSchema),
    libraries: z.array(MissingBookDetailLibraryRefSchema),
    description: z.string().nullable(),
    publisher: z.string().nullable(),
    language: z.string().nullable(),
    genres: z.array(z.string()),
    publishedDate: z.string().nullable(),
    publishedYear: z.number().int().nullable(),
    durationSec: z.number().nonnegative().nullable(),
    coverUrl: z.string().nullable(),
    rating: z.number().min(0).max(5).nullable(),
    ratingCount: z.number().int().nonnegative().nullable(),
    region: AudibleRegionSchema,
    audibleUrl: z.string(),
    source: z.enum(['audible', 'gap']),
    origin: z.enum(['series', 'author', 'both', 'gap']),
    isUpcoming: z.boolean(),
    isUnmonitored: z.boolean(),
    unmonitorKey: z.string(),
    trackedBookId: z.string().uuid().nullable(),
    ownedBookId: z.string().uuid().nullable(),
  })
  .openapi('MissingBookDetailResponse');

export const MissingSeriesDetailBookSchema = z
  .object({
    asin: z.string().nullable(),
    title: z.string(),
    sequence: z.string().nullable(),
    publishedDate: z.string().nullable(),
    coverUrl: z.string().nullable(),
    audibleUrl: z.string().nullable(),
    isUpcoming: z.boolean(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    ownedBookId: z.string().uuid().nullable(),
    trackedBookId: z.string().uuid().nullable(),
    isUnmonitored: z.boolean(),
    unmonitorKey: z.string().nullable(),
  })
  .openapi('MissingSeriesDetailBook');

export const MissingSeriesDetailResponseSchema = z
  .object({
    name: z.string(),
    existingSeriesId: z.string().uuid().nullable(),
    existingSeriesLibraryId: z.string().uuid().nullable(),
    primaryAuthor: z.string().nullable(),
    authors: z.array(MissingBookDetailAuthorRefSchema),
    narrators: z.array(z.string()),
    description: z.string().nullable(),
    publisher: z.string().nullable(),
    genres: z.array(z.string()),
    tags: z.array(z.string()),
    coverUrls: z.array(z.string()),
    bookCount: z.number().int().nonnegative(),
    releasedCount: z.number().int().nonnegative(),
    upcomingCount: z.number().int().nonnegative(),
    region: AudibleRegionSchema,
    books: z.array(MissingSeriesDetailBookSchema),
  })
  .openapi('MissingSeriesDetailResponse');

export const SeriesDetailSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    description: z.string().nullable(),
    fallbackDescription: z.string().nullable(),
    fallbackDescriptionBookTitle: z.string().nullable(),
    audibleMissingCount: z.number().int().nullable(),
    audibleCheckedAt: z.string().nullable(),
    audibleCheckedRegion: AudibleRegionSchema.nullable(),
    audibleMissingBooks: z.array(AudibleSeriesMissingBookSchema).nullable(),
    ignoreMissingReleased: z.boolean(),
    tracked: z.boolean().optional(),
    trackedLibraryId: z.string().uuid().nullable().optional(),
    trackedAuthorHint: z.string().nullable().optional(),
    bookCount: z.number().int(),
    completedCount: z.number().int(),
    totalDurationSec: z.number().nonnegative(),
    commonFolder: nullableRef(FolderLocationSchema),
    distinctFolders: z.array(FolderLocationSchema),
    books: z.array(
      BookSummarySchema.extend({
        sequence: z.string().nullable(),
        audioCodec: z.string().nullable().optional(),
      })
    ),
    trackedBooks: z.array(TrackedBookSummarySchema).optional(),
  })
  .openapi('SeriesDetail');

export const AuthorSummarySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    bio: z.string().nullable(),
    hasBio: z.boolean().optional(),
    imageUrl: z.string().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    bookCount: z.number().int(),
    completedCount: z.number().int(),
    totalDurationSec: z.number().nonnegative(),
    audibleMissingBooks: z.array(AudibleAuthorMissingBookSchema).nullable().optional(),
    previewBooks: z.array(PreviewBookSchema),
  })
  .openapi('AuthorSummary');

export const AuthorSeriesSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    bookCount: z.number().int(),
    completedCount: z.number().int(),
    totalDurationSec: z.number().nonnegative(),
    books: z.array(
      BookSummarySchema.extend({
        sequence: z.string().nullable(),
      })
    ),
  })
  .openapi('AuthorSeries');

export const AuthorDetailSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    bio: z.string().nullable(),
    imageUrl: z.string().nullable(),
    updatedAt: z.string().datetime(),
    bookCount: z.number().int(),
    completedCount: z.number().int(),
    totalDurationSec: z.number().nonnegative(),
    audibleMissingCount: z.number().int().nullable(),
    audibleCheckedAt: z.string().nullable(),
    audibleCheckedRegion: z.string().nullable(),
    audibleMissingBooks: z.array(AudibleAuthorMissingBookSchema).nullable(),
    books: z.array(BookSummarySchema),
    series: z.array(AuthorSeriesSchema),
  })
  .openapi('AuthorDetail');

export const NarratorSummarySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    bookCount: z.number().int(),
    totalDurationSec: z.number().nonnegative(),
    previewBooks: z.array(PreviewBookSchema),
  })
  .openapi('NarratorSummary');

export const NarratorDetailSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    bookCount: z.number().int(),
    totalDurationSec: z.number().nonnegative(),
    audibleMissingCount: z.number().int().nullable(),
    audibleCheckedAt: z.string().nullable(),
    audibleCheckedRegion: z.string().nullable(),
    audibleIncludeHardcover: z.boolean().nullable(),
    audibleMissingBooks: z.array(AudibleAuthorMissingBookSchema).nullable(),
    books: z.array(BookSummarySchema),
  })
  .openapi('NarratorDetail');

export const UnmonitoredMissingBookSchema = z
  .object({
    key: z.string(),
    asin: z.string().nullable(),
    seriesId: z.string().nullable(),
    sequence: z.string().nullable(),
    title: z.string(),
    authorLabel: z.string().nullable(),
    seriesName: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi('UnmonitoredMissingBook');

export const UnmonitoredMissingBooksResponseSchema = z
  .object({
    items: z.array(UnmonitoredMissingBookSchema),
    keys: z.array(z.string()),
  })
  .openapi('UnmonitoredMissingBooksResponse');

export const CreateUnmonitoredMissingBookSchema = z
  .object({
    key: z.string().trim().min(1).max(255),
    asin: z.string().trim().min(1).max(64).nullable().optional(),
    seriesId: z.string().uuid().nullable().optional(),
    sequence: z.string().trim().max(64).nullable().optional(),
    title: z.string().trim().min(1).max(500),
    authorLabel: z.string().trim().max(500).nullable().optional(),
    seriesName: z.string().trim().max(500).nullable().optional(),
  })
  .openapi('CreateUnmonitoredMissingBook');

export const ScanRunSchema = z
  .object({
    id: z.string().uuid(),
    libraryId: z.string().uuid().nullable(),
    status: z.enum(['running', 'completed', 'failed', 'aborted', 'cancelled']),
    triggeredBy: z.string().uuid().nullable(),
    startedAt: z.string().datetime(),
    finishedAt: z.string().datetime().nullable(),
    booksAdded: z.number().int(),
    booksUpdated: z.number().int(),
    booksMissing: z.number().int(),
    tracksScanned: z.number().int(),
    tracksSkipped: z.number().int(),
    tracksMoved: z.number().int(),
    error: z.string().nullable(),
  })
  .openapi('ScanRun');

export const ScanChangedBookSchema = z
  .object({
    bookId: z.string().uuid().nullable(),
    libraryId: z.string().uuid().nullable(),
    title: z.string(),
    author: z.string().nullable(),
    action: z.enum(['added', 'updated', 'missing']),
    reasons: z.array(z.string()),
    changes: z.array(BookHistoryChangeSchema).optional(),
  })
  .openapi('ScanChangedBook');

export const ScanHistoryEntrySchema = ScanRunSchema.extend({
  libraryName: z.string().nullable(),
  triggeredByUsername: z.string().nullable(),
}).openapi('ScanHistoryEntry');

export const ScanHistoryResponseSchema = z
  .object({
    runs: z.array(ScanHistoryEntrySchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
  })
  .openapi('ScanHistoryResponse');

export const ScanRunItemsResponseSchema = z
  .object({
    runId: z.string().uuid(),
    total: z.number().int().nonnegative(),
    items: z.array(ScanChangedBookSchema),
  })
  .openapi('ScanRunItemsResponse');

export const EmbedJobSchema = z
  .object({
    jobId: z.string().uuid(),
    bookId: z.string().uuid(),
    bookTitle: z.string(),
    batchJobId: z.string().uuid().nullable(),
    status: z.enum(['running', 'completed', 'cancelled', 'failed']),
    stage: z.enum(['preparing', 'remuxing', 'verifying', 'completed', 'cancelled', 'failed']),
    currentTrack: z.number().int().min(0),
    totalTracks: z.number().int().min(0),
    trackFilename: z.string().nullable(),
    percent: z.number().int().min(0).max(100),
    transferBytesPerSec: z.number().int().min(0).nullable().optional(),
    transferredBytes: z.number().int().min(0).nullable().optional(),
    totalBytes: z.number().int().min(0).nullable().optional(),
    startedAt: z.string().datetime(),
    finishedAt: z.string().datetime().nullable(),
    error: z.string().nullable(),
  })
  .openapi('EmbedJob');

export const MetadataSnapshotSchema = z
  .object({
    title: z.string().nullable(),
    subtitle: z.string().nullable(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    series: z.array(z.string()),
    publisher: z.string().nullable(),
    publishedYear: z.number().int().nullable(),
    publishedDate: z.string().nullable(),
    genres: z.array(z.string()),
    tags: z.array(z.string()),
    language: z.string().nullable(),
    asin: z.string().nullable(),
    isbn: z.string().nullable(),
    explicit: z.boolean().nullable(),
    abridged: z.boolean().nullable(),
    dramatized: z.boolean().nullable().optional(),
    description: z.string().nullable(),
    hasCover: z.boolean().nullable(),
  })
  .openapi('MetadataSnapshot');

export const CoverImageInfoSchema = z
  .object({
    exists: z.boolean(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    sizeBytes: z.number().int().nonnegative(),
    format: z.string().nullable(),
    mimeType: z.string().nullable(),
    sha256: z.string().nullable(),
    filename: z.string().nullable(),
    url: z.string().nullable(),
  })
  .openapi('CoverImageInfo');

export const MetadataSourcesResponseSchema = z
  .object({
    database: MetadataSnapshotSchema,
    databaseCover: nullableRef(CoverImageInfoSchema),
    sidecar: z.object({
      exists: z.boolean(),
      relativePath: z.string().nullable(),
      fullPath: z.string().nullable(),
      metadata: MetadataSnapshotSchema.nullable(),
      cover: nullableRef(CoverImageInfoSchema),
      rawJson: z.string().nullable(),
      error: z.string().nullable(),
    }),
    file: z.object({
      trackId: z.string().uuid().nullable(),
      filename: z.string().nullable(),
      relativePath: z.string().nullable(),
      fullPath: z.string().nullable(),
      exists: z.boolean(),
      metadata: MetadataSnapshotSchema.nullable(),
      cover: nullableRef(CoverImageInfoSchema),
      rawTags: z.record(z.string(), z.string()),
      codec: z.string().nullable(),
      bitrate: z.number().int().nullable(),
      durationSec: z.number().nonnegative().nullable(),
      chapterCount: z.number().int().nonnegative(),
      error: z.string().nullable(),
    }),
  })
  .openapi('MetadataSourcesResponse');

export const SeriesDiscoveryProviderSchema = z.enum(['audible', 'hardcover']);

const TrackedBookHttpUrlSchema = z
  .string()
  .url()
  .max(2000)
  .refine((u) => /^https?:\/\//i.test(u), 'URL must use http:// or https://');

export const DiscoverSeriesBookSchema = z.object({
  title: z.string(),
  sequence: z.string().nullable(),
  publishedDate: z.string().nullable(),
  coverUrl: z.string().nullable(),
  asin: z.string().nullable(),
  audibleUrl: z.string().nullable(),
  hardcoverUrl: z.string().nullable().optional(),
  isUpcoming: z.boolean(),
  authors: z.array(z.string()),
  narrators: z.array(z.string()),
  source: SeriesDiscoveryProviderSchema,
});

export const TrackSeriesDiscoveredBookInputSchema = z.object({
  title: z.string().trim().min(1).max(500),
  sequence: z.string().trim().max(64).nullable(),
  publishedDate: z.string().trim().max(32).nullable(),
  coverUrl: TrackedBookHttpUrlSchema.nullable(),
  asin: z.string().trim().max(64).nullable(),
  audibleUrl: TrackedBookHttpUrlSchema.nullable(),
  hardcoverUrl: TrackedBookHttpUrlSchema.nullable().optional(),
  isUpcoming: z.boolean(),
  authors: z.array(z.string().trim().min(1).max(200)).max(50),
  narrators: z.array(z.string().trim().min(1).max(200)).max(50),
  source: SeriesDiscoveryProviderSchema,
});

export const DiscoverySuggestionMatchTypeSchema = z.enum(['rule', 'series', 'author', 'genre']);

export const DiscoverSeriesCandidateSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    primaryAuthor: z.string().nullable(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    description: z.string().nullable(),
    providers: z.array(SeriesDiscoveryProviderSchema),
    audibleUrl: z.string().nullable(),
    hardcoverUrl: z.string().nullable(),
    bookCount: z.number().int().nonnegative(),
    releasedCount: z.number().int().nonnegative(),
    upcomingCount: z.number().int().nonnegative(),
    coverUrls: z.array(z.string()),
    books: z.array(DiscoverSeriesBookSchema),
    genres: z.array(z.string()),
    tags: z.array(z.string()),
    existingSeriesId: z.string().uuid().nullable(),
    existingBookCount: z.number().int().nonnegative(),
    existingTracked: z.boolean(),
    existingTrackedLibraryId: z.string().uuid().nullable(),
    suggestedLibraryId: z.string().uuid().nullable(),
    suggestionReason: z.string().nullable(),
    suggestionMatchType: DiscoverySuggestionMatchTypeSchema.nullable(),
  })
  .openapi('DiscoverSeriesCandidate');

export const DiscoverSeriesResponseSchema = z
  .object({
    query: z.string(),
    region: AudibleRegionSchema,
    hasHardcover: z.boolean(),
    candidates: z.array(DiscoverSeriesCandidateSchema),
    providerErrors: z.array(
      z.object({
        provider: SeriesDiscoveryProviderSchema,
        message: z.string(),
      })
    ),
  })
  .openapi('DiscoverSeriesResponse');

export const TrackSeriesRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(300),
    authorHint: z.string().trim().max(300).nullable().optional(),
    description: z.string().max(10000).nullable().optional(),
    libraryId: z.string().uuid().nullable().optional(),
    region: AudibleRegionSchema.optional().default('us'),
    discoveredBooks: z.array(TrackSeriesDiscoveredBookInputSchema).max(200).optional(),
  })
  .openapi('TrackSeriesRequest');

export const TrackSeriesResponseSchema = z
  .object({
    series: SeriesDetailSchema,
    created: z.boolean(),
    audibleWarning: z.string().nullable(),
  })
  .openapi('TrackSeriesResponse');

export const SeriesAudibleMissingResponseSchema = z
  .object({
    seriesId: z.string().uuid(),
    seriesName: z.string(),
    region: AudibleRegionSchema,
    items: z.array(AudibleSeriesMissingBookSchema),
  })
  .openapi('SeriesAudibleMissingResponse');

export const AuthorAudibleMissingResponseSchema = z
  .object({
    authorId: z.string().uuid(),
    authorName: z.string(),
    region: AudibleRegionSchema,
    checkedAt: z.string(),
    missingCount: z.number().int(),
    items: z.array(AudibleAuthorMissingBookSchema),
  })
  .openapi('AuthorAudibleMissingResponse');

export const NarratorAudibleMissingResponseSchema = z
  .object({
    narratorId: z.string().uuid(),
    narratorName: z.string(),
    region: AudibleRegionSchema,
    checkedAt: z.string(),
    includeHardcover: z.boolean().optional(),
    missingCount: z.number().int(),
    upcomingCount: z.number().int(),
    items: z.array(AudibleAuthorMissingBookSchema),
  })
  .openapi('NarratorAudibleMissingResponse');

export const MetadataProviderSchema = z
  .enum([
    'audible',
    'itunes',
    'google_books',
    'open_library',
    'hardcover',
    'librivox',
    'internet_archive',
  ])
  .openapi('MetadataProvider');

export const QuickMatchProviderSchema = z
  .enum([
    'auto',
    'audible',
    'itunes',
    'google_books',
    'open_library',
    'hardcover',
    'librivox',
    'internet_archive',
  ])
  .openapi('QuickMatchProvider');

export const AudibleBookMatchSchema = z
  .object({
    asin: z.string(),
    externalId: z.string().nullable().optional(),
    sourceUrl: z.string().nullable().optional(),
    region: AudibleRegionSchema,
    title: z.string(),
    subtitle: z.string().nullable(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    seriesList: z.array(
      z.object({
        name: z.string(),
        sequence: z.string().nullable(),
      })
    ),
    publisher: z.string().nullable(),
    publishedYear: z.number().int().nullable(),
    publishedDate: z.string().nullable(),
    genres: z.array(z.string()),
    tags: z.array(z.string()),
    language: z.string().nullable(),
    isbn: z.string().nullable(),
    explicit: z.boolean(),
    abridged: z.boolean(),
    dramatized: z.boolean().optional(),
    description: z.string().nullable(),
    coverUrl: z.string().nullable(),
    durationSec: z.number().nonnegative().nullable(),
    rating: z.number().min(0).max(5).nullable().optional(),
    ratingCount: z.number().int().nonnegative().nullable().optional(),
    source: z.enum([
      'audnexus',
      'audible',
      'itunes',
      'google_books',
      'open_library',
      'hardcover',
      'librivox',
      'internet_archive',
    ]),
  })
  .openapi('AudibleBookMatch');

export const AudibleMatchConfidenceSchema = z
  .object({
    score: z.number().int().min(0).max(100),
    durationLabel: z.enum(['exact match', 'close match']).nullable(),
    breakdown: z.string(),
    sequenceStatus: z.enum(['match', 'conflict', 'neutral']),
  })
  .openapi('AudibleMatchConfidence');

export const SuggestedAudibleQuerySchema = z
  .object({
    title: z.string(),
    author: z.string().optional(),
    asin: z.string().optional(),
    label: z.string(),
    source: z.enum(['asin', 'filename', 'folder', 'cleaned', 'series', 'db']),
    sourceLabel: z.string(),
  })
  .openapi('SuggestedAudibleQuery');

export const ProviderSearchRequestSchema = z
  .object({
    provider: MetadataProviderSchema,
    region: AudibleRegionSchema.optional(),
    mode: z.enum(['asin', 'title', 'keywords', 'isbn', 'graphql']).optional(),
    params: z.record(z.string(), z.string()),
    url: z.string().optional(),
    resultCount: z.number().int().nonnegative(),
    status: z.enum(['ok', 'rate_limited', 'error']),
    error: z.string().optional(),
  })
  .openapi('ProviderSearchRequest');

export const AudibleSearchInfoSchema = z
  .object({
    appliedTitle: z.string(),
    appliedAuthor: z.string(),
    mode: z.enum(['asin', 'title', 'keywords']),
    fallbackUsed: z.boolean(),
    note: z.string().nullable(),
    attempts: z.number().int().nonnegative(),
    requests: z.array(ProviderSearchRequestSchema).optional(),
  })
  .openapi('AudibleSearchInfo');

export const AudnexusAuthorMatchSchema = z
  .object({
    asin: z.string(),
    region: AudibleRegionSchema,
    name: z.string(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
  })
  .openapi('AudnexusAuthorMatch');

export const BatchJobKindSchema = z.enum([
  'embed',
  'quick_match',
  'rescan',
  'match_authors',
  'merge_authors',
  'merge_narrators',
  'check_series_audible',
  'check_authors_audible',
  'check_narrators_audible',
  'import_file_metadata',
  'check_file_metadata',
  'organize',
  'move_library',
  'import',
  'inbox_scan',
  'inbox_split',
  'analyze_loudness',
  'detect_silence',
  'identify_audio',
  'align_ebook',
  'backup',
  'backup_restore',
  'hardcover_sync',
  'server_sync',
  'batch_delete',
  'recycle_restore',
  'recycle_delete',
  'inbox_delete',
  'prune_missing',
  'convert',
  'refresh_ratings',
  'scheduled_task',
]);

export const OrganizeTrackChangeSchema = z
  .object({
    trackId: z.string().uuid(),
    currentRelativePath: z.string(),
    targetRelativePath: z.string(),
    currentFilename: z.string(),
    targetFilename: z.string(),
    schemaTargetFilename: z.string(),
    hasManualOverride: z.boolean(),
    changed: z.boolean(),
  })
  .openapi('OrganizeTrackChange');

export const OrganizeConflictBookRefSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string(),
    relativePath: z.string(),
    relation: z.enum(['same', 'ancestor', 'descendant']),
    missing: z.boolean().optional(),
  })
  .openapi('OrganizeConflictBookRef');

export const OrganizeBookPlanItemSchema = z
  .object({
    bookId: z.string().uuid(),
    libraryId: z.string().uuid(),
    folderId: z.string().uuid().nullable(),
    folderFullPath: z.string(),
    targetLibraryId: z.string().uuid(),
    targetFolderId: z.string().uuid().nullable(),
    targetFolderFullPath: z.string(),
    libraryChanged: z.boolean(),
    title: z.string(),
    author: z.string().nullable(),
    series: z.string().nullable(),
    seriesId: z.string().uuid().nullable().optional(),
    seriesIndex: z.string().nullable(),
    status: z.enum(['move', 'unchanged', 'conflict', 'skipped']),
    reason: z.string().nullable(),
    conflictBook: nullableRef(OrganizeConflictBookRefSchema).optional(),
    warnings: z.array(z.string()),
    currentRelativePath: z.string(),
    targetRelativePath: z.string(),
    schemaTargetRelativePath: z.string(),
    currentPathKind: z.enum(['folder', 'file']),
    folderChanged: z.boolean(),
    trackRenameCount: z.number().int().nonnegative(),
    isMatched: z.boolean().optional(),
    hasManualOverride: z.boolean(),
    tracks: z.array(OrganizeTrackChangeSchema),
  })
  .openapi('OrganizeBookPlanItem');

export const OrganizePlanSchema = z
  .object({
    totalBooks: z.number().int().nonnegative(),
    willMoveCount: z.number().int().nonnegative(),
    unchangedCount: z.number().int().nonnegative(),
    conflictCount: z.number().int().nonnegative(),
    skippedCount: z.number().int().nonnegative(),
    totalTrackRenames: z.number().int().nonnegative(),
    items: z.array(OrganizeBookPlanItemSchema),
  })
  .openapi('OrganizePlan');

export const BatchJobItemDetailSchema = z
  .object({
    label: z.string(),
    value: z.string(),
    mono: z.boolean().optional(),
    tone: z.enum(['default', 'positive', 'warning', 'danger']).optional(),
    fullWidth: z.boolean().optional(),
  })
  .openapi('BatchJobItemDetail');

export const BatchJobItemResultSchema = z
  .object({
    bookId: z.string().min(1),
    importedBookId: z.string().uuid().optional(),
    title: z.string(),
    status: z.enum(['succeeded', 'skipped', 'failed']),
    message: z.string().optional(),
    details: z.array(BatchJobItemDetailSchema).optional(),
  })
  .openapi('BatchJobItemResult');

export const BatchConvertTelemetrySchema = z
  .object({
    format: z.enum(['m4b', 'opus']),
    bitrate: z.string(),
    mono: z.boolean(),
    isStreamCopy: z.boolean(),
    originalHandling: z.enum(['keep', 'recycle']),
    sourceTrackCount: z.number().int().nonnegative(),
    chapterCount: z.number().int().nonnegative(),
    sourceBytes: z.number().int().nonnegative(),
    totalDurationSec: z.number().nonnegative(),
    encodedDurationSec: z.number().nonnegative(),
    encodingSpeedX: z.number().nonnegative().nullable(),
    outputBytes: z.number().int().nonnegative().nullable(),
    phase: z.enum(['preparing', 'encoding', 'muxing', 'copying', 'finalizing']),
    parallelWorkers: z.number().int().positive().nullable().optional(),
    totalChunks: z.number().int().positive().nullable().optional(),
    completedChunks: z.number().int().nonnegative().nullable().optional(),
    activeWorkers: z.number().int().nonnegative().nullable().optional(),
  })
  .openapi('BatchConvertTelemetry');

export const BatchJobSchema = z
  .object({
    jobId: z.string().uuid(),
    kind: BatchJobKindSchema,
    ownerUserId: z.string().uuid().nullable().optional(),
    status: z.enum([
      'queued',
      'running',
      'pausing',
      'paused',
      'cancelling',
      'completed',
      'cancelled',
      'failed',
    ]),
    queuePosition: z.number().int().positive().nullable().optional(),
    totalBooks: z.number().int().nonnegative(),
    completedBooks: z.number().int().nonnegative(),
    succeededCount: z.number().int().nonnegative(),
    skippedCount: z.number().int().nonnegative(),
    failedCount: z.number().int().nonnegative(),
    currentBookId: z.string().min(1).nullable(),
    currentBookTitle: z.string().nullable(),
    percent: z.number().min(0).max(100),
    stage: z.string().nullable().optional(),
    currentFile: z.string().nullable().optional(),
    transferredBytes: z.number().int().min(0).nullable().optional(),
    totalBytes: z.number().int().min(0).nullable().optional(),
    transferBytesPerSec: z.number().int().min(0).nullable().optional(),
    convertTelemetry: nullableRef(BatchConvertTelemetrySchema).optional(),
    startedAt: z.string().datetime(),
    finishedAt: z.string().datetime().nullable(),
    results: z.array(BatchJobItemResultSchema),
    error: z.string().nullable(),
    canRetry: z.boolean().optional(),
    canPause: z.boolean().optional(),
    canResume: z.boolean().optional(),
    recycleBatchId: z.string().uuid().nullable().optional(),
    recycleBatchLabel: z.string().nullable().optional(),
  })
  .openapi('BatchJob');

export const ConvertSourceInfoSchema = z
  .object({
    fileCount: z.number().int().nonnegative(),
    totalBytes: z.number().int().nonnegative(),
    totalDurationSec: z.number().nonnegative(),
    extensions: z.array(z.string()),
    codecs: z.array(z.string()),
    effectiveBitrateKbps: z.number().nullable(),
    minBitrateKbps: z.number().nullable(),
    maxBitrateKbps: z.number().nullable(),
    channels: z.number().int().nullable(),
    channelLayout: z.string().nullable(),
    sampleRate: z.number().int().nullable(),
  })
  .openapi('ConvertSourceInfo');

export const UpdateBookMetadataSchema = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    subtitle: z.string().trim().max(500).nullable().optional(),
    author: z.string().trim().max(500).nullable().optional(),
    authors: z.array(z.string().trim().min(1).max(200)).optional(),
    narrator: z.string().trim().max(500).nullable().optional(),
    narrators: z.array(z.string().trim().min(1).max(200)).optional(),
    series: z.string().trim().max(500).nullable().optional(),
    seriesIndex: z.string().trim().max(64).nullable().optional(),
    seriesList: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(300),
          sequence: z.string().trim().max(64).nullable().optional(),
        })
      )
      .optional(),
    publisher: z.string().trim().max(300).nullable().optional(),
    description: z.string().max(10000).nullable().optional(),
    publishedYear: z.number().int().min(1000).max(2999).nullable().optional(),
    publishedDate: z
      .string()
      .trim()
      .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, 'Use YYYY-MM-DD or YYYY-MM format')
      .nullable()
      .optional(),
    genres: z.array(z.string().trim().min(1).max(120)).optional(),
    tags: z.array(z.string().trim().min(1).max(120)).optional(),
    language: z.string().trim().max(100).nullable().optional(),
    asin: z.string().trim().max(64).nullable().optional(),
    isbn: z.string().trim().max(64).nullable().optional(),
    explicit: z.boolean().optional(),
    abridged: z.boolean().optional(),
    dramatized: z.boolean().optional(),
    writeSidecar: z.boolean().optional().default(true),
  })
  .openapi('UpdateBookMetadataRequest');

export const BookDiscoveryProviderSchema = z.enum(['audible', 'hardcover']);

export const UpdateTrackedBookRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    subtitle: z.string().trim().max(500).nullable().optional(),
    authors: z.array(z.string().trim().min(1).max(200)).optional(),
    narrators: z.array(z.string().trim().min(1).max(200)).optional(),
    seriesName: z.string().trim().max(300).nullable().optional(),
    seriesSequence: z.string().trim().max(64).nullable().optional(),
    description: z.string().max(10000).nullable().optional(),
    publishedDate: z
      .string()
      .trim()
      .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, 'Use YYYY-MM-DD, YYYY-MM, or YYYY format')
      .nullable()
      .optional(),
    publishedYear: z.number().int().min(1000).max(2999).nullable().optional(),
    durationSec: z.number().nonnegative().nullable().optional(),
    coverUrl: TrackedBookHttpUrlSchema.nullable().optional(),
    asin: z.string().trim().max(64).nullable().optional(),
    isbn: z.string().trim().max(64).nullable().optional(),
    audibleUrl: TrackedBookHttpUrlSchema.nullable().optional(),
    region: AudibleRegionSchema.optional(),
    libraryId: z.string().uuid().nullable().optional(),
  })
  .openapi('UpdateTrackedBookRequest');

export const DiscoverBookCandidateSchema = z
  .object({
    key: z.string(),
    title: z.string(),
    subtitle: z.string().nullable(),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    seriesName: z.string().nullable(),
    seriesSequence: z.string().nullable(),
    description: z.string().nullable(),
    publishedDate: z.string().nullable(),
    publishedYear: z.number().int().nullable(),
    durationSec: z.number().nonnegative().nullable(),
    coverUrl: z.string().nullable(),
    asin: z.string().nullable(),
    isbn: z.string().nullable(),
    audibleUrl: z.string().nullable(),
    hardcoverUrl: z.string().nullable(),
    region: AudibleRegionSchema,
    source: BookDiscoveryProviderSchema,
    providers: z.array(BookDiscoveryProviderSchema),
    externalId: z.string().nullable(),
    rating: z.number().min(0).max(5).nullable(),
    ratingCount: z.number().int().nonnegative().nullable(),
    isUpcoming: z.boolean(),
    genres: z.array(z.string()),
    tags: z.array(z.string()),
    alreadyOwnedBookId: z.string().uuid().nullable(),
    alreadyTrackedBookId: z.string().uuid().nullable(),
    alreadyTrackedBookLibraryId: z.string().uuid().nullable(),
    existingSeriesId: z.string().uuid().nullable(),
    suggestedLibraryId: z.string().uuid().nullable(),
    suggestionReason: z.string().nullable(),
    suggestionMatchType: DiscoverySuggestionMatchTypeSchema.nullable(),
  })
  .openapi('DiscoverBookCandidate');

export const DiscoverBooksResponseSchema = z
  .object({
    query: z.string(),
    region: AudibleRegionSchema,
    hasHardcover: z.boolean(),
    candidates: z.array(DiscoverBookCandidateSchema),
    providerErrors: z.array(
      z.object({
        provider: BookDiscoveryProviderSchema,
        message: z.string(),
      })
    ),
  })
  .openapi('DiscoverBooksResponse');

export const CreateTrackedBookRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    subtitle: z.string().trim().max(500).nullable().optional(),
    authors: z.array(z.string().trim().min(1).max(200)).optional().default([]),
    narrators: z.array(z.string().trim().min(1).max(200)).optional().default([]),
    seriesName: z.string().trim().max(300).nullable().optional(),
    seriesSequence: z.string().trim().max(64).nullable().optional(),
    description: z.string().max(10000).nullable().optional(),
    publishedDate: z
      .string()
      .trim()
      .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, 'Use YYYY-MM-DD, YYYY-MM, or YYYY format')
      .nullable()
      .optional(),
    publishedYear: z.number().int().min(1000).max(2999).nullable().optional(),
    durationSec: z.number().nonnegative().nullable().optional(),
    coverUrl: TrackedBookHttpUrlSchema.nullable().optional(),
    asin: z.string().trim().max(64).nullable().optional(),
    isbn: z.string().trim().max(64).nullable().optional(),
    audibleUrl: TrackedBookHttpUrlSchema.nullable().optional(),
    region: AudibleRegionSchema.optional().default('us'),
    source: TrackedBookSourceSchema.optional().default('audible'),
    externalId: z.string().trim().max(200).nullable().optional(),
    rating: z.number().min(0).max(5).nullable().optional(),
    ratingCount: z.number().int().nonnegative().nullable().optional(),
    libraryId: z.string().uuid().nullable().optional(),
  })
  .openapi('CreateTrackedBookRequest');

export const CreateTrackedBookResponseSchema = z
  .object({
    book: TrackedBookSummarySchema,
    alreadyTracked: z.boolean(),
  })
  .openapi('CreateTrackedBookResponse');
