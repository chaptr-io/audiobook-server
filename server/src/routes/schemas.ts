import { z } from '@hono/zod-openapi';

export const ErrorSchema = z
  .object({
    error: z.string(),
  })
  .openapi('Error');

export const UserPermissionsSchema = z
  .object({
    canAccessAllLibraries: z.boolean(),
    canDownload: z.boolean(),
    canAccessExplicit: z.boolean(),
    allowedLibraryIds: z.array(z.string().uuid()),
  })
  .openapi('UserPermissions');

export const UserSsoIdentitySchema = z
  .object({
    id: z.string().uuid(),
    providerId: z.string().uuid(),
    providerSlug: z.string(),
    providerName: z.string(),
    providerPreset: z.enum(['google', 'pocket_id', 'authentik', 'generic']),
    subject: z.string(),
    email: z.string().nullable(),
    createdAt: z.string(),
    lastLoginAt: z.string(),
  })
  .openapi('UserSsoIdentity');

export const UserSchema = z
  .object({
    id: z.string().uuid(),
    username: z.string(),
    email: z.string().nullable().optional(),
    hasPassword: z.boolean().optional(),
    role: z.enum(['admin', 'user']),
    isActive: z.boolean(),
    permissions: UserPermissionsSchema,
    ssoIdentities: z.array(UserSsoIdentitySchema).optional(),
    createdAt: z.string().datetime(),
  })
  .openapi('User');

export const SessionSchema = z
  .object({
    id: z.string().uuid(),
    deviceName: z.string().nullable(),
    userAgent: z.string().nullable(),
    createdAt: z.string().datetime(),
    lastUsedAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    isCurrent: z.boolean(),
  })
  .openapi('Session');

export const AuthTokensResponseSchema = z
  .object({
    accessToken: z.string(),
    refreshToken: z.string(),
    expiresIn: z.number().int(),
    sessionId: z.string().uuid(),
    user: UserSchema,
  })
  .openapi('AuthTokensResponse');

export const SsoProviderPublicSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    displayName: z.string(),
    preset: z.enum(['google', 'pocket_id', 'authentik', 'generic']),
  })
  .openapi('SsoProviderPublic');

export const AuthStatusSchema = z
  .object({
    registrationOpen: z.boolean(),
    isInitialSetup: z.boolean(),
    localLoginEnabled: z.boolean(),
    ssoProviders: z.array(SsoProviderPublicSchema),
  })
  .openapi('AuthStatus');

export const BookHistoryStatsSchema = z
  .object({
    totalEntries: z.number().int().nonnegative(),
    booksWithHistory: z.number().int().nonnegative(),
  })
  .openapi('BookHistoryStats');

export const BookHistoryChangeSchema = z
  .object({
    field: z.string(),
    before: z.unknown(),
    after: z.unknown(),
    revertible: z.boolean(),
  })
  .openapi('BookHistoryChange');

export const BookHistoryEntrySchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid(),
    action: z.string(),
    source: z.string(),
    summary: z.string(),
    changes: z.array(BookHistoryChangeSchema),
    actorUserId: z.string().uuid().nullable(),
    actorUsername: z.string().nullable(),
    scanRunId: z.string().uuid().nullable(),
    createdAt: z.string(),
  })
  .openapi('BookHistoryEntry');

export const BookHistoryResponseSchema = z
  .object({
    enabled: z.boolean(),
    entries: z.array(BookHistoryEntrySchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
  })
  .openapi('BookHistoryResponse');

export const BookPathHistoryTrackChangeSchema = z
  .object({
    before: z.string(),
    after: z.string(),
  })
  .openapi('BookPathHistoryTrackChange');

export const BookPathHistoryEntrySchema = z
  .object({
    id: z.string(),
    action: z.string(),
    previousRelativePath: z.string().nullable(),
    newRelativePath: z.string(),
    trackChanges: z.array(BookPathHistoryTrackChangeSchema),
    actorUsername: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .openapi('BookPathHistoryEntry');

export const BookPathHistoryResponseSchema = z
  .object({
    currentRelativePath: z.string(),
    currentTracks: z.array(
      z.object({
        relativePath: z.string(),
        filename: z.string(),
      })
    ),
    entries: z.array(BookPathHistoryEntrySchema),
  })
  .openapi('BookPathHistoryResponse');

export const RevertBookHistorySchema = z
  .object({
    fields: z.array(z.string().min(1)).optional(),
    writeSidecar: z.boolean().optional().default(true),
  })
  .openapi('RevertBookHistoryRequest');

export const InboxHistoryEntrySchema = z
  .object({
    id: z.string().uuid(),
    action: z.enum(['imported', 'failed', 'uploaded']),
    sourcePath: z.string(),
    title: z.string(),
    author: z.string().nullable(),
    bookId: z.string().uuid().nullable(),
    libraryId: z.string().uuid().nullable(),
    libraryName: z.string().nullable(),
    audibleMatched: z.boolean(),
    actorUserId: z.string().uuid().nullable(),
    actorUsername: z.string().nullable(),
    error: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi('InboxHistoryEntry');

export const InboxHistoryResponseSchema = z
  .object({
    entries: z.array(InboxHistoryEntrySchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
  })
  .openapi('InboxHistoryResponse');

export const AdminSettingsSchema = z
  .object({
    allowRegistration: z.boolean(),
    disableLocalLogin: z.boolean(),
    bookHistoryEnabled: z.boolean(),
    bookHistoryStats: BookHistoryStatsSchema,
  })
  .openapi('AdminSettings');

export const UpdateAdminSettingsSchema = z
  .object({
    allowRegistration: z.boolean().optional(),
    disableLocalLogin: z.boolean().optional(),
    bookHistoryEnabled: z.boolean().optional(),
  })
  .openapi('UpdateAdminSettingsRequest');

export const ProgressSchema = z
  .object({
    bookId: z.string().uuid(),
    trackId: z.string().uuid().nullable(),
    positionSec: z.number().nonnegative(),
    overallPositionSec: z.number().nonnegative().optional(),
    isFinished: z.boolean(),
    finishedAt: z.string().datetime().nullable(),
    playbackRate: z.number().min(0.5).max(3).nullable().optional(),
    volumeBoostDb: z.number().int().min(0).max(12).nullable().optional(),
    autoNormalizeEnabled: z.boolean().nullable().optional(),
    drcEnabled: z.boolean().nullable().optional(),
    eqPreset: z
      .enum(['off', 'vocal_clarity', 'reduce_bass', 'treble_boost', 'warm', 'custom'])
      .nullable()
      .optional(),
    eqBands: z.array(z.number().min(-12).max(12)).length(5).nullable().optional(),
    clientUpdatedAt: z.string().datetime(),
    serverUpdatedAt: z.string().datetime(),
  })
  .openapi('Progress');

export const PlaybackPositionHistoryReasonSchema = z.enum([
  'seek',
  'chapter',
  'skip',
  'pause',
  'resume',
  'history_jump',
]);

export const PlaybackPositionHistoryEntrySchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid(),
    trackId: z.string().uuid().nullable(),
    positionSec: z.number().nonnegative(),
    chapterTitle: z.string().nullable(),
    reason: PlaybackPositionHistoryReasonSchema,
    createdAt: z.string().datetime(),
  })
  .openapi('PlaybackPositionHistoryEntry');

export const TrackSchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid(),
    filename: z.string(),
    relativePath: z.string(),
    fullPath: z.string(),
    title: z.string().nullable(),
    trackIndex: z.number().int().nonnegative(),
    discNumber: z.number().int().nullable(),
    trackNumber: z.number().int().nullable(),
    durationSec: z.number().nonnegative(),
    sizeBytes: z.number().int().nonnegative(),
    mimeType: z.string(),
    codec: z.string().nullable(),
    bitrate: z.number().int().nullable(),
    fingerprint: z.string(),
    streamUrl: z.string(),
    downloadUrl: z.string(),
  })
  .openapi('Track');

export const DownloadCheckRequestSchema = z
  .object({
    bookIds: z.array(z.string().uuid()).max(200),
  })
  .openapi('DownloadCheckRequest');

export const DownloadCheckTrackSchema = z
  .object({
    id: z.string().uuid(),
    fingerprint: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    durationSec: z.number().nonnegative(),
  })
  .openapi('DownloadCheckTrack');

export const DownloadCheckItemSchema = z
  .object({
    status: z.enum(['ok', 'missing']),
    updatedAt: z.string().datetime().nullable(),
    coverUrl: z.string().nullable(),
    title: z.string().nullable(),
    author: z.string().nullable(),
    durationSec: z.number().nonnegative(),
    tracks: z.array(DownloadCheckTrackSchema),
  })
  .openapi('DownloadCheckItem');

export const DownloadCheckResponseSchema = z
  .object({
    items: z.record(z.string().uuid(), DownloadCheckItemSchema),
  })
  .openapi('DownloadCheckResponse');

export const LibraryFileTypeSchema = z
  .enum(['audio', 'image', 'metadata', 'document', 'unknown'])
  .openapi('LibraryFileType');

export const LibraryFileSchema = z
  .object({
    filename: z.string(),
    relativePath: z.string(),
    fullPath: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    fileType: LibraryFileTypeSchema,
    downloadUrl: z.string(),
  })
  .openapi('LibraryFile');

export const LibraryDirectoryEntrySchema = z
  .object({
    name: z.string(),
    relativePath: z.string(),
    fullPath: z.string(),
    kind: z.enum(['directory', 'file']),
    sizeBytes: z.number().int().nonnegative().nullable(),
    fileType: LibraryFileTypeSchema.nullable(),
  })
  .openapi('LibraryDirectoryEntry');

export const LibraryParentDirectorySchema = z
  .object({
    name: z.string(),
    relativePath: z.string(),
    fullPath: z.string(),
    entries: z.array(LibraryDirectoryEntrySchema),
  })
  .openapi('LibraryParentDirectory');

export const ChapterSchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid(),
    trackId: z.string().uuid(),
    chapterIndex: z.number().int().nonnegative(),
    title: z.string(),
    startSec: z.number().nonnegative(),
    endSec: z.number().nonnegative(),
  })
  .openapi('Chapter');

export const BookmarkSchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid(),
    trackId: z.string().uuid().nullable(),
    positionSec: z.number().nonnegative(),
    timeSec: z.number().nonnegative(),
    title: z.string(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi('Bookmark');

export const ShakeIntensitySchema = z.number().int().min(0).max(100);
export const TonePresetSchema = z.enum([
  'soft_chime',
  'warm_bell',
  'gentle_pulse',
  'crystal_harp',
  'wood_marimba',
  'music_box',
  'deep_gong',
  'soft_triple',
]);
export const SingleTonePresetSchema = z.enum([
  'soft_ping',
  'warm_bell',
  'wood_tap',
  'crisp_blip',
  'gentle_pulse',
  'crystal_tick',
  'music_box',
  'deep_bowl',
]);
export const ShakeResetWindowSecSchema = z
  .number()
  .int()
  .refine((v) => v === 0 || (v >= 5 && v <= 3600), {
    message: 'Must be 0 (anytime) or between 5 and 3600 seconds',
  });

export const BuiltinVisualThemeSchema = z.enum([
  'oled-black',
  'warm-stone',
  'graphite',
  'gunmetal',
  'ash-amber',
  'midnight-blue',
  'deep-forest',
  'nordic-frost',
  'velvet-plum',
  'crimson-study',
  'sunset-copper',
  'slate-dusk',
  'warm-taupe',
  'overcast',
  'sandstone',
  'warm-paper',
  'clean-light',
  'sage-mist',
  'rose-quartz',
  'lavender-cloud',
  'coastal-breeze',
  'solarized-cream',
  'nordic-snow',
  'dracula',
  'tokyo-night',
  'catppuccin-mocha',
  'gruvbox-dark',
  'one-dark',
  'monokai-pro',
  'solarized-dark',
  'github-dark',
  'rose-pine',
  'kanagawa',
  'vscode-dark',
  'phosphor-terminal',
  'catppuccin-latte',
  'gruvbox-light',
  'github-light',
  'rose-pine-dawn',
  'custom',
]);

export const VisualThemeSchema = z.union([
  BuiltinVisualThemeSchema,
  z.string().regex(/^custom:[a-zA-Z0-9_-]{1,64}$/, 'Expected built-in theme ID or custom:<id>'),
]);

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected #RRGGBB hex color');

export const BorderStylePresetSchema = z
  .enum(['default', 'subtle', 'minimal', 'none'])
  .openapi('BorderStylePreset');

export const ShadowStylePresetSchema = z
  .enum(['none', 'subtle', 'default', 'dramatic'])
  .openapi('ShadowStylePreset');

export const RadiusStylePresetSchema = z
  .enum(['sharp', 'default', 'rounded'])
  .openapi('RadiusStylePreset');

export const ShadowTintSchema = z
  .union([z.literal('default'), z.literal('accent'), HexColorSchema])
  .openapi('ShadowTint');

export const ThemeStyleSchema = z
  .object({
    borders: BorderStylePresetSchema,
    borderStrength: z.number().int().min(0).max(150),
    shadows: ShadowStylePresetSchema,
    shadowStrength: z.number().int().min(0).max(200),
    shadowTint: ShadowTintSchema,
    radius: RadiusStylePresetSchema,
    ambientGlow: z.number().int().min(0).max(150),
  })
  .openapi('ThemeStyle');

export const ThemeStyleOverrideSchema = ThemeStyleSchema.partial().openapi('ThemeStyleOverride');

export const CustomVisualThemeSchema = z
  .object({
    mode: z.enum(['dark', 'light']),
    bg: HexColorSchema,
    surface: HexColorSchema,
    border: HexColorSchema,
    text: HexColorSchema,
    muted: HexColorSchema,
    accent: HexColorSchema,
    style: ThemeStyleOverrideSchema.optional(),
  })
  .openapi('CustomVisualTheme');

export const SavedCustomVisualThemeSchema = CustomVisualThemeSchema.extend({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, 'Expected alphanumeric/dash/underscore id'),
  name: z.string().trim().min(1).max(40),
}).openapi('SavedCustomVisualTheme');

export const EqPresetSchema = z.enum([
  'off',
  'vocal_clarity',
  'reduce_bass',
  'treble_boost',
  'warm',
  'custom',
]);

export const EqBandsSchema = z.array(z.number().min(-12).max(12)).length(5);

export const CustomSearchLinkSchema = z
  .object({
    id: z.string().min(1).max(64),
    label: z.string().min(1).max(40),
    urlTemplate: z.string().min(1).max(500),
  })
  .openapi('CustomSearchLink');

export const HomeSectionItemSchema = z
  .object({
    id: z.string().min(1).max(120),
    visible: z.boolean(),
  })
  .openapi('HomeSectionItem');

export const PlayerPreferencesSchema = z
  .object({
    useChapterTrack: z.boolean(),
    showChapterSkipButtons: z.boolean(),
    rewindSec: z.number().int().min(1).max(300),
    forwardSec: z.number().int().min(1).max(300),
    smartRewindEnabled: z.boolean(),
    smartRewindMaxSec: z.number().int().min(5).max(120),
    shakeToResetSleepTimer: z.boolean(),
    shakeToResetIntensity: ShakeIntensitySchema,
    shakeToResetWindowSec: ShakeResetWindowSecSchema,
    sleepTimerResetToneEnabled: z.boolean(),
    sleepTimerResetTonePreset: TonePresetSchema,
    sleepTimerResetToneLoudness: z.number().int().min(0).max(100).nullable(),
    sleepTimerResetToneDuckPercent: z.number().int().min(0).max(100),
    sleepTimerWarningToneEnabled: z.boolean(),
    sleepTimerWarningLeadSec: z.number().int().min(5).max(3600),
    sleepTimerWarningTonePreset: TonePresetSchema,
    sleepTimerWarningToneLoudness: z.number().int().min(0).max(100).nullable(),
    sleepTimerWarningToneDuckPercent: z.number().int().min(0).max(100),
    headsetRewindToneEnabled: z.boolean(),
    headsetRewindTonePreset: SingleTonePresetSchema,
    headsetRewindToneLoudness: z.number().int().min(0).max(100).nullable(),
    headsetRewindToneDuckPercent: z.number().int().min(0).max(100),
    pageTransitionMs: z.number().int().min(0).max(2000),
    theme: VisualThemeSchema,
    customThemes: z.array(SavedCustomVisualThemeSchema).max(20),
    themeStyle: ThemeStyleSchema,
    androidTheme: VisualThemeSchema.nullable().optional(),
    androidThemeStyle: ThemeStyleSchema.nullable().optional(),
    eqPreset: EqPresetSchema,
    eqBands: EqBandsSchema,
    defaultPlaybackRate: z.number().min(0.5).max(3),
    defaultVolumeBoostDb: z.number().int().min(0).max(12),
    autoNormalizeEnabled: z.boolean(),
    drcEnabled: z.boolean(),
    customSearchLinks: z.array(CustomSearchLinkSchema),
    searchAllLibraries: z.boolean(),
    dailyGoalMinutes: z.number().int().min(0).max(600),
    annualBooksGoal: z.number().int().min(0).max(500),
    homeLayout: z.array(HomeSectionItemSchema).max(60).nullable(),
    updatedAt: z.string().datetime().nullable(),
  })
  .openapi('PlayerPreferences');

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

export const DistinctTitleFiltersSchema = z
  .object({
    ignoredPhrases: z.array(z.string().max(120)).max(200),
    extraGenreKeywords: z.array(z.string().max(40)).max(200),
  })
  .openapi('DistinctTitleFilters');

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
    distinctTitleFilters: DistinctTitleFiltersSchema.optional(),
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
    publishedYear: z.number().int().nullable(),
    publishedDate: z.string().nullable(),
    genres: z.array(z.string()),
    tags: z.array(z.string()),
    language: z.string().nullable(),
    asin: z.string().nullable(),
    isbn: z.string().nullable(),
    explicit: z.boolean(),
    abridged: z.boolean(),
    durationSec: z.number().nonnegative(),
    sizeBytes: z.number().int().nonnegative(),
    chapterCount: z.number().int().nonnegative(),
    isSingleFile: z.boolean(),
    organizePathPinned: z.boolean(),
    isOrganized: z.boolean().nullable(),
    organizedAt: z.string().datetime().nullable(),
    fileMetadataSynced: z.boolean().nullable(),
    fileMetadataDiffCount: z.number().int().nonnegative().nullable(),
    hasCover: z.boolean(),
    coverUrl: z.string().nullable(),
    isMatched: z.boolean(),
    matchedSource: z.string().nullable(),
    matchedMethod: MatchMethodSchema.nullable(),
    matchedAt: z.string().datetime().nullable(),
    missingAt: z.string().datetime().nullable(),
    loudness: BookLoudnessSchema.nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    progress: ProgressSchema.nullable(),
  })
  .openapi('BookSummary');

export const BookDetailSchema = BookSummarySchema.extend({
  folderId: z.string().uuid().nullable(),
  folderFullPath: z.string(),
  relativePath: z.string(),
  fullPath: z.string(),
  pathKind: z.enum(['folder', 'file']),
  tracks: z.array(TrackSchema),
  chapters: z.array(ChapterSchema),
  bookmarks: z.array(BookmarkSchema),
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

export const SeriesSummarySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    description: z.string().nullable(),
    fallbackDescription: z.string().nullable(),
    fallbackDescriptionBookTitle: z.string().nullable(),
    audibleMissingCount: z.number().int().nullable(),
    audibleCheckedAt: z.string().nullable(),
    audibleCheckedRegion: z.string().nullable(),
    audibleMissingBooks: z.array(z.any()).nullable(),
    ignoreMissingReleased: z.boolean(),
    hasSplitFolders: z.boolean().optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    bookCount: z.number().int(),
    completedCount: z.number().int(),
    totalDurationSec: z.number().nonnegative(),
    books: z.array(PreviewBookSchema),
  })
  .openapi('SeriesSummary');

export const SeriesDetailSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    description: z.string().nullable(),
    fallbackDescription: z.string().nullable(),
    fallbackDescriptionBookTitle: z.string().nullable(),
    audibleMissingCount: z.number().int().nullable(),
    audibleCheckedAt: z.string().nullable(),
    audibleCheckedRegion: z.string().nullable(),
    audibleMissingBooks: z.array(z.any()).nullable(),
    ignoreMissingReleased: z.boolean(),
    bookCount: z.number().int(),
    completedCount: z.number().int(),
    totalDurationSec: z.number().nonnegative(),
    commonFolder: FolderLocationSchema.nullable(),
    distinctFolders: z.array(FolderLocationSchema),
    books: z.array(
      BookSummarySchema.extend({
        sequence: z.string().nullable(),
      })
    ),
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
    audibleMissingBooks: z.array(z.any()).nullable().optional(),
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
    audibleMissingBooks: z.array(z.any()).nullable(),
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
    databaseCover: CoverImageInfoSchema.nullable(),
    sidecar: z.object({
      exists: z.boolean(),
      relativePath: z.string().nullable(),
      fullPath: z.string().nullable(),
      metadata: MetadataSnapshotSchema.nullable(),
      cover: CoverImageInfoSchema.nullable(),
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
      cover: CoverImageInfoSchema.nullable(),
      rawTags: z.record(z.string(), z.string()),
      codec: z.string().nullable(),
      bitrate: z.number().int().nullable(),
      durationSec: z.number().nonnegative().nullable(),
      chapterCount: z.number().int().nonnegative(),
      error: z.string().nullable(),
    }),
  })
  .openapi('MetadataSourcesResponse');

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
    region: AudibleRegionSchema,
    audibleUrl: z.string(),
  })
  .openapi('AudibleSeriesMissingBook');

export const SeriesAudibleMissingResponseSchema = z
  .object({
    seriesId: z.string().uuid(),
    seriesName: z.string(),
    region: AudibleRegionSchema,
    items: z.array(AudibleSeriesMissingBookSchema),
  })
  .openapi('SeriesAudibleMissingResponse');

export const AudibleAuthorMissingBookSchema = AudibleSeriesMissingBookSchema.extend({
  seriesName: z.string().nullable(),
}).openapi('AudibleAuthorMissingBook');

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

export const MetadataProviderSchema = z
  .enum(['audible', 'itunes', 'google_books', 'open_library'])
  .openapi('MetadataProvider');

export const QuickMatchProviderSchema = z
  .enum(['auto', 'audible', 'itunes', 'google_books', 'open_library'])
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
    description: z.string().nullable(),
    coverUrl: z.string().nullable(),
    durationSec: z.number().nonnegative().nullable(),
    source: z.enum(['audnexus', 'audible', 'itunes', 'google_books', 'open_library']),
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

export const AudibleSearchInfoSchema = z
  .object({
    appliedTitle: z.string(),
    appliedAuthor: z.string(),
    mode: z.enum(['asin', 'title', 'keywords']),
    fallbackUsed: z.boolean(),
    note: z.string().nullable(),
    attempts: z.number().int().nonnegative(),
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
  'check_series_audible',
  'check_authors_audible',
  'import_file_metadata',
  'check_file_metadata',
  'sync_sidecars',
  'organize',
  'move_library',
  'import',
  'inbox_scan',
  'analyze_loudness',
  'detect_silence',
  'backup',
  'backup_restore',
  'hardcover_sync',
  'batch_delete',
  'recycle_restore',
  'recycle_delete',
  'inbox_delete',
  'prune_missing',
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
    seriesIndex: z.string().nullable(),
    status: z.enum(['move', 'unchanged', 'pinned', 'conflict', 'skipped']),
    reason: z.string().nullable(),
    warnings: z.array(z.string()),
    currentRelativePath: z.string(),
    targetRelativePath: z.string(),
    schemaTargetRelativePath: z.string(),
    currentPathKind: z.enum(['folder', 'file']),
    folderChanged: z.boolean(),
    trackRenameCount: z.number().int().nonnegative(),
    isPathPinned: z.boolean(),
    hasManualOverride: z.boolean(),
    pinPathAfterMove: z.boolean(),
    tracks: z.array(OrganizeTrackChangeSchema),
  })
  .openapi('OrganizeBookPlanItem');

export const OrganizePlanSchema = z
  .object({
    totalBooks: z.number().int().nonnegative(),
    willMoveCount: z.number().int().nonnegative(),
    unchangedCount: z.number().int().nonnegative(),
    pinnedCount: z.number().int().nonnegative(),
    conflictCount: z.number().int().nonnegative(),
    skippedCount: z.number().int().nonnegative(),
    totalTrackRenames: z.number().int().nonnegative(),
    items: z.array(OrganizeBookPlanItemSchema),
  })
  .openapi('OrganizePlan');

export const BatchJobItemResultSchema = z
  .object({
    bookId: z.string().uuid(),
    importedBookId: z.string().uuid().optional(),
    title: z.string(),
    status: z.enum(['succeeded', 'skipped', 'failed']),
    message: z.string().optional(),
  })
  .openapi('BatchJobItemResult');

export const BatchJobSchema = z
  .object({
    jobId: z.string().uuid(),
    kind: BatchJobKindSchema,
    status: z.enum(['running', 'cancelling', 'completed', 'cancelled', 'failed']),
    totalBooks: z.number().int().nonnegative(),
    completedBooks: z.number().int().nonnegative(),
    succeededCount: z.number().int().nonnegative(),
    skippedCount: z.number().int().nonnegative(),
    failedCount: z.number().int().nonnegative(),
    currentBookId: z.string().uuid().nullable(),
    currentBookTitle: z.string().nullable(),
    percent: z.number().min(0).max(100),
    stage: z.string().nullable().optional(),
    currentFile: z.string().nullable().optional(),
    transferredBytes: z.number().int().min(0).nullable().optional(),
    totalBytes: z.number().int().min(0).nullable().optional(),
    transferBytesPerSec: z.number().int().min(0).nullable().optional(),
    startedAt: z.string().datetime(),
    finishedAt: z.string().datetime().nullable(),
    results: z.array(BatchJobItemResultSchema),
    error: z.string().nullable(),
  })
  .openapi('BatchJob');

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
    writeSidecar: z.boolean().optional().default(true),
  })
  .openapi('UpdateBookMetadataRequest');
