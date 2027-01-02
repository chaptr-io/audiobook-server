import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull(),
  usernameLower: text('username_lower').notNull().unique(),
  email: text('email'),
  emailLower: text('email_lower').unique(),
  passwordHash: text('password_hash'),
  role: text('role', { enum: ['admin', 'user'] })
    .notNull()
    .default('user'),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  canAccessAllLibraries: integer('can_access_all_libraries', { mode: 'boolean' })
    .notNull()
    .default(true),
  canDownload: integer('can_download', { mode: 'boolean' }).notNull().default(true),
  canAccessExplicit: integer('can_access_explicit', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const ssoProviders = sqliteTable(
  'sso_providers',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    displayName: text('display_name').notNull(),
    preset: text('preset', { enum: ['google', 'pocket_id', 'authentik', 'generic'] })
      .notNull()
      .default('generic'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    displayOrder: integer('display_order').notNull().default(0),
    issuerUrl: text('issuer_url').notNull(),
    clientId: text('client_id').notNull(),
    clientSecretEncrypted: text('client_secret_encrypted'),
    scopes: text('scopes').notNull().default('openid email profile'),
    autoRegister: integer('auto_register', { mode: 'boolean' }).notNull().default(false),
    allowedEmailsJson: text('allowed_emails_json').notNull().default('[]'),
    allowedDomainsJson: text('allowed_domains_json').notNull().default('[]'),
    allowedGroupsJson: text('allowed_groups_json').notNull().default('[]'),
    groupsClaim: text('groups_claim').notNull().default('groups'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_sso_providers_enabled_order').on(table.enabled, table.displayOrder)]
);

export const userIdentities = sqliteTable(
  'user_identities',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    providerId: text('provider_id')
      .notNull()
      .references(() => ssoProviders.id, { onDelete: 'cascade' }),
    subject: text('subject').notNull(),
    email: text('email'),
    createdAt: text('created_at').notNull(),
    lastLoginAt: text('last_login_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_user_identities_provider_subject').on(table.providerId, table.subject),
    index('idx_user_identities_user_id').on(table.userId),
  ]
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    refreshTokenHash: text('refresh_token_hash').notNull().unique(),
    prevRefreshTokenHash: text('prev_refresh_token_hash'),
    prevTokenGraceUntil: text('prev_token_grace_until'),
    audience: text('audience').notNull().default('native'),
    deviceName: text('device_name'),
    userAgent: text('user_agent'),
    androidAppVersion: text('android_app_version'),
    androidAppLastSeenAt: text('android_app_last_seen_at'),
    createdAt: text('created_at').notNull(),
    lastUsedAt: text('last_used_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
  },
  (table) => [
    index('idx_sessions_user_id').on(table.userId),
    index('idx_sessions_prev_token_hash').on(table.prevRefreshTokenHash),
    index('idx_sessions_expires_at').on(table.expiresAt),
  ]
);

export const libraries = sqliteTable(
  'libraries',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    icon: text('icon').notNull().default('headphones'),
    usePathFallback: integer('use_path_fallback', { mode: 'boolean' }).notNull().default(true),
    organizationConfigJson: text('organization_config_json'),
    displayOrder: integer('display_order').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_libraries_updated_at').on(table.updatedAt)]
);

export const libraryFolders = sqliteTable(
  'library_folders',
  {
    id: text('id').primaryKey(),
    libraryId: text('library_id')
      .notNull()
      .references(() => libraries.id, { onDelete: 'cascade' }),
    fullPath: text('full_path').notNull(),
    clientPath: text('client_path'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('idx_library_folders_library_path').on(table.libraryId, table.fullPath)]
);

export const books = sqliteTable(
  'books',
  {
    id: text('id').primaryKey(),
    libraryId: text('library_id').references(() => libraries.id, { onDelete: 'cascade' }),
    folderId: text('folder_id').references(() => libraryFolders.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    author: text('author'),
    narrator: text('narrator'),
    series: text('series'),
    seriesIndex: text('series_index'),
    allSeriesText: text('all_series_text'),
    publisher: text('publisher'),
    description: text('description'),
    publishedYear: integer('published_year'),
    publishedDate: text('published_date'),
    genresJson: text('genres_json').notNull().default('[]'),
    tagsJson: text('tags_json').notNull().default('[]'),
    language: text('language'),
    asin: text('asin'),
    isbn: text('isbn'),
    explicit: integer('explicit', { mode: 'boolean' }).notNull().default(false),
    abridged: integer('abridged', { mode: 'boolean' }).notNull().default(false),
    dramatized: integer('dramatized', { mode: 'boolean' }).notNull().default(false),
    durationSec: real('duration_sec').notNull().default(0),
    relativePath: text('relative_path').notNull(),
    isSingleFile: integer('is_single_file', { mode: 'boolean' }).notNull().default(false),
    organizedAt: text('organized_at'),
    coverPath: text('cover_path'),
    coverMime: text('cover_mime'),
    coverHash: text('cover_hash'),
    coverPaletteJson: text('cover_palette_json'),
    fileMetadataJson: text('file_metadata_json'),
    scanCacheJson: text('scan_cache_json'),
    matchedSource: text('matched_source'),
    matchedSourceUrl: text('matched_source_url'),
    matchedMethod: text('matched_method'),
    matchedAt: text('matched_at'),
    audioTranscript: text('audio_transcript'),
    rating: real('rating'),
    ratingCount: integer('rating_count'),
    ratingSource: text('rating_source'),
    ratingCheckedAt: text('rating_checked_at'),
    missingAt: text('missing_at'),
    trashedAt: text('trashed_at'),
    trashedOriginalRelativePath: text('trashed_original_relative_path'),
    trashedByUserId: text('trashed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    trashedFilesMoved: integer('trashed_files_moved', { mode: 'boolean' }).notNull().default(false),
    trashedSizeBytes: integer('trashed_size_bytes'),
    trashedBatchId: text('trashed_batch_id'),
    trashedBatchLabel: text('trashed_batch_label'),
    loudnessI: real('loudness_i'),
    loudnessTp: real('loudness_tp'),
    loudnessLra: real('loudness_lra'),
    loudnessAnalyzedAt: text('loudness_analyzed_at'),
    metadataUpdatedAt: text('metadata_updated_at'),
    chaptersUpdatedAt: text('chapters_updated_at'),
    coverUpdatedAt: text('cover_updated_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_books_folder_relative_path').on(table.folderId, table.relativePath),
    index('idx_books_missing_at').on(table.missingAt),
    index('idx_books_trashed_at').on(table.trashedAt),
    index('idx_books_title').on(table.title),
    index('idx_books_author').on(table.author),
    index('idx_books_matched_at').on(table.matchedAt),
    index('idx_books_asin').on(table.asin),
    index('idx_books_updated_at').on(table.updatedAt),
    index('idx_books_created_at').on(table.createdAt),
    index('idx_books_published_date').on(table.publishedDate),
    index('idx_books_duration_sec').on(table.durationSec),
    index('idx_books_trashed_by_user_id').on(table.trashedByUserId),
    index('idx_books_trashed_batch_id').on(table.trashedBatchId),
    index('idx_books_library_created').on(table.libraryId, table.createdAt),
    index('idx_books_library_missing_trashed_title').on(
      table.libraryId,
      table.missingAt,
      table.trashedAt,
      table.title
    ),
    index('idx_books_has_file_metadata')
      .on(table.libraryId)
      .where(sql`${table.fileMetadataJson} IS NOT NULL`),
  ]
);

export const bookVersions = sqliteTable(
  'book_versions',
  {
    id: text('id').primaryKey(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    format: text('format').notNull(),
    codec: text('codec'),
    bitrate: integer('bitrate'),
    mono: integer('mono', { mode: 'boolean' }).notNull().default(false),
    isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
    storageSubdir: text('storage_subdir'),
    trackCount: integer('track_count').notNull().default(0),
    totalSizeBytes: integer('total_size_bytes').notNull().default(0),
    durationSec: real('duration_sec').notNull().default(0),
    sourceVersionId: text('source_version_id').references((): AnySQLiteColumn => bookVersions.id, {
      onDelete: 'set null',
    }),
    createdFrom: text('created_from', { enum: ['scan', 'convert', 'restore'] })
      .notNull()
      .default('scan'),
    trashedAt: text('trashed_at'),
    trashedRecycleDir: text('trashed_recycle_dir'),
    trashedByUserId: text('trashed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_book_versions_book_primary').on(table.bookId, table.isPrimary),
    index('idx_book_versions_trashed_at').on(table.trashedAt),
    index('idx_book_versions_updated_at').on(table.updatedAt),
    index('idx_book_versions_trashed_by_user_id').on(table.trashedByUserId),
    index('idx_book_versions_source_version_id').on(table.sourceVersionId),
    index('idx_book_versions_non_primary')
      .on(table.bookId, table.id)
      .where(sql`${table.isPrimary} = 0`),
  ]
);

export const tracks = sqliteTable(
  'tracks',
  {
    id: text('id').primaryKey(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    versionId: text('version_id').references(() => bookVersions.id, { onDelete: 'cascade' }),
    folderId: text('folder_id').references(() => libraryFolders.id, { onDelete: 'cascade' }),
    relativePath: text('relative_path').notNull(),
    filename: text('filename').notNull(),
    title: text('title'),
    trackIndex: integer('track_index').notNull(),
    discNumber: integer('disc_number'),
    trackNumber: integer('track_number'),
    durationSec: real('duration_sec').notNull().default(0),
    sizeBytes: integer('size_bytes').notNull(),
    mtimeMs: integer('mtime_ms').notNull(),
    fingerprint: text('fingerprint').notNull(),
    mimeType: text('mime_type').notNull(),
    codec: text('codec'),
    bitrate: integer('bitrate'),
    sampleRate: integer('sample_rate'),
    channels: integer('channels'),
    missingAt: text('missing_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_tracks_book_missing_index').on(table.bookId, table.missingAt, table.trackIndex),
    index('idx_tracks_version_missing_index').on(
      table.versionId,
      table.missingAt,
      table.trackIndex
    ),
    uniqueIndex('idx_tracks_folder_relative_path').on(table.folderId, table.relativePath),
    index('idx_tracks_fingerprint').on(table.fingerprint),
    index('idx_tracks_missing_at').on(table.missingAt),
  ]
);

export const chapters = sqliteTable(
  'chapters',
  {
    id: text('id').primaryKey(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    trackId: text('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'cascade' }),
    chapterIndex: integer('chapter_index').notNull(),
    title: text('title').notNull(),
    startSec: real('start_sec').notNull(),
    endSec: real('end_sec').notNull(),
  },
  (table) => [
    index('idx_chapters_book_id').on(table.bookId),
    index('idx_chapters_track_id').on(table.trackId),
  ]
);

export const progress = sqliteTable(
  'progress',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    trackId: text('track_id').references(() => tracks.id, { onDelete: 'set null' }),
    preferredVersionId: text('preferred_version_id').references(() => bookVersions.id, {
      onDelete: 'set null',
    }),
    positionSec: real('position_sec').notNull().default(0),
    isFinished: integer('is_finished', { mode: 'boolean' }).notNull().default(false),
    finishedAt: text('finished_at'),
    creditDuration: integer('credit_duration', { mode: 'boolean' }).notNull().default(true),
    playbackRate: real('playback_rate'),
    volumeBoostDb: integer('volume_boost_db'),
    autoNormalizeEnabled: integer('auto_normalize_enabled', { mode: 'boolean' }),
    drcEnabled: integer('drc_enabled', { mode: 'boolean' }),
    eqPreset: text('eq_preset'),
    eqBands: text('eq_bands'),
    clientUpdatedAt: text('client_updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.bookId] }),
    index('idx_progress_user_updated').on(table.userId, table.serverUpdatedAt),
    index('idx_progress_book_id').on(table.bookId),
    index('idx_progress_track_id').on(table.trackId),
    index('idx_progress_preferred_version_id').on(table.preferredVersionId),
    index('idx_progress_user_finished_updated').on(
      table.userId,
      table.isFinished,
      table.serverUpdatedAt
    ),
  ]
);

export const listeningSessions = sqliteTable(
  'listening_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id').references(() => books.id, { onDelete: 'set null' }),
    libraryId: text('library_id').references(() => libraries.id, { onDelete: 'set null' }),
    deviceSessionId: text('device_session_id').references(() => sessions.id, {
      onDelete: 'set null',
    }),
    bookTitle: text('book_title').notNull(),
    bookAuthor: text('book_author'),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at').notNull(),
    timeListeningSec: real('time_listening_sec').notNull().default(0),
    startPositionSec: real('start_position_sec').notNull().default(0),
    endPositionSec: real('end_position_sec').notNull().default(0),
    playbackRate: real('playback_rate').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_listening_sessions_user_started').on(table.userId, table.startedAt),
    index('idx_listening_sessions_user_book').on(table.userId, table.bookId),
    index('idx_listening_sessions_started').on(table.startedAt),
    index('idx_listening_sessions_book_id').on(table.bookId),
    index('idx_listening_sessions_library_id').on(table.libraryId),
    index('idx_listening_sessions_device_session_id').on(table.deviceSessionId),
    index('idx_listening_sessions_user_ended').on(table.userId, table.endedAt, table.startedAt),
    index('idx_listening_sessions_user_lib_ended').on(table.userId, table.libraryId, table.endedAt),
  ]
);

export const scanRuns = sqliteTable(
  'scan_runs',
  {
    id: text('id').primaryKey(),
    libraryId: text('library_id').references(() => libraries.id, { onDelete: 'set null' }),
    status: text('status', {
      enum: ['running', 'completed', 'failed', 'aborted', 'cancelled'],
    }).notNull(),
    triggeredBy: text('triggered_by').references(() => users.id, { onDelete: 'set null' }),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
    booksAdded: integer('books_added').notNull().default(0),
    booksUpdated: integer('books_updated').notNull().default(0),
    booksMissing: integer('books_missing').notNull().default(0),
    tracksScanned: integer('tracks_scanned').notNull().default(0),
    tracksSkipped: integer('tracks_skipped').notNull().default(0),
    tracksMoved: integer('tracks_moved').notNull().default(0),
    error: text('error'),
  },
  (table) => [
    index('idx_scan_runs_started_at').on(table.startedAt),
    index('idx_scan_runs_library_started_at').on(table.libraryId, table.startedAt),
    index('idx_scan_runs_triggered_by').on(table.triggeredBy),
  ]
);

export const scanRunItems = sqliteTable(
  'scan_run_items',
  {
    id: text('id').primaryKey(),
    scanRunId: text('scan_run_id')
      .notNull()
      .references(() => scanRuns.id, { onDelete: 'cascade' }),
    bookId: text('book_id').references(() => books.id, { onDelete: 'set null' }),
    libraryId: text('library_id').references(() => libraries.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    author: text('author'),
    action: text('action', { enum: ['added', 'updated', 'missing'] }).notNull(),
    reasonsJson: text('reasons_json').notNull().default('[]'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_scan_run_items_run_action').on(table.scanRunId, table.action),
    index('idx_scan_run_items_book_id').on(table.bookId),
    index('idx_scan_run_items_library_id').on(table.libraryId),
  ]
);

export const authors = sqliteTable(
  'authors',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    nameLower: text('name_lower').notNull().unique(),
    bio: text('bio'),
    imagePath: text('image_path'),
    imageHash: text('image_hash'),
    audibleMissingCount: integer('audible_missing_count'),
    audibleMissingJson: text('audible_missing_json'),
    audibleCheckedAt: text('audible_checked_at'),
    audibleCheckedRegion: text('audible_checked_region'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_authors_updated_at').on(table.updatedAt)]
);

export const bookAuthors = sqliteTable(
  'book_authors',
  {
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => authors.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.bookId, table.authorId] }),
    index('idx_book_authors_author_id').on(table.authorId),
  ]
);

export const narrators = sqliteTable(
  'narrators',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    nameLower: text('name_lower').notNull().unique(),
    audibleMissingCount: integer('audible_missing_count'),
    audibleMissingJson: text('audible_missing_json'),
    audibleCheckedAt: text('audible_checked_at'),
    audibleCheckedRegion: text('audible_checked_region'),
    audibleIncludeHardcover: integer('audible_include_hardcover', { mode: 'boolean' }),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_narrators_updated_at').on(table.updatedAt)]
);

export const bookNarrators = sqliteTable(
  'book_narrators',
  {
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    narratorId: text('narrator_id')
      .notNull()
      .references(() => narrators.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.bookId, table.narratorId] }),
    index('idx_book_narrators_narrator_id').on(table.narratorId),
  ]
);

export const series = sqliteTable(
  'series',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    nameLower: text('name_lower').notNull().unique(),
    description: text('description'),
    audibleMissingCount: integer('audible_missing_count'),
    audibleMissingJson: text('audible_missing_json'),
    audibleCheckedAt: text('audible_checked_at'),
    audibleCheckedRegion: text('audible_checked_region'),
    ignoreMissingReleased: integer('ignore_missing_released', { mode: 'boolean' })
      .notNull()
      .default(false),
    tracked: integer('tracked', { mode: 'boolean' }).notNull().default(false),
    trackedLibraryId: text('tracked_library_id').references(() => libraries.id, {
      onDelete: 'set null',
    }),
    trackedAuthorHint: text('tracked_author_hint'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_series_tracked_library').on(table.tracked, table.trackedLibraryId),
    index('idx_series_tracked_library_id').on(table.trackedLibraryId),
    index('idx_series_updated_at').on(table.updatedAt),
  ]
);

export const unmonitoredMissingBooks = sqliteTable(
  'unmonitored_missing_books',
  {
    key: text('key').primaryKey(),
    asin: text('asin'),
    seriesId: text('series_id').references(() => series.id, { onDelete: 'cascade' }),
    sequence: text('sequence'),
    title: text('title').notNull(),
    authorLabel: text('author_label'),
    seriesName: text('series_name'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_unmonitored_missing_books_series_id').on(table.seriesId),
    index('idx_unmonitored_missing_books_created_at').on(table.createdAt),
  ]
);

export const trackedBooks = sqliteTable(
  'tracked_books',
  {
    id: text('id').primaryKey(),
    libraryId: text('library_id').references(() => libraries.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    authorsJson: text('authors_json').notNull().default('[]'),
    narratorsJson: text('narrators_json').notNull().default('[]'),
    seriesName: text('series_name'),
    seriesSequence: text('series_sequence'),
    description: text('description'),
    publishedDate: text('published_date'),
    publishedYear: integer('published_year'),
    durationSec: real('duration_sec'),
    coverUrl: text('cover_url'),
    asin: text('asin'),
    isbn: text('isbn'),
    audibleUrl: text('audible_url'),
    region: text('region').notNull().default('us'),
    source: text('source', { enum: ['audible', 'hardcover', 'manual'] })
      .notNull()
      .default('audible'),
    externalId: text('external_id'),
    rating: real('rating'),
    ratingCount: integer('rating_count'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_tracked_books_library_id').on(table.libraryId),
    index('idx_tracked_books_asin').on(table.asin),
    index('idx_tracked_books_updated_at').on(table.updatedAt),
    index('idx_tracked_books_published_date').on(table.publishedDate),
  ]
);

export const bookSeries = sqliteTable(
  'book_series',
  {
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    seriesId: text('series_id')
      .notNull()
      .references(() => series.id, { onDelete: 'cascade' }),
    sequence: text('sequence'),
    position: integer('position').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.bookId, table.seriesId] }),
    index('idx_book_series_series_id').on(table.seriesId),
  ]
);

export const bookmarks = sqliteTable(
  'bookmarks',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    trackId: text('track_id').references(() => tracks.id, { onDelete: 'set null' }),
    positionSec: real('position_sec').notNull().default(0),
    timeSec: real('time_sec').notNull().default(0),
    title: text('title').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_bookmarks_user_book_time').on(table.userId, table.bookId, table.timeSec),
    index('idx_bookmarks_book_id').on(table.bookId),
    index('idx_bookmarks_track_id').on(table.trackId),
  ]
);

export const userBookRatings = sqliteTable(
  'user_book_ratings',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    rating: real('rating'),
    review: text('review'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.bookId] }),
    index('idx_user_book_ratings_book_id').on(table.bookId),
  ]
);

export const archivedBookProgress = sqliteTable(
  'archived_book_progress',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    asin: text('asin'),
    isbn: text('isbn'),
    normalizedTitle: text('normalized_title').notNull(),
    normalizedAuthor: text('normalized_author'),
    relativePath: text('relative_path').notNull(),
    durationSec: real('duration_sec').notNull().default(0),
    trackIndex: integer('track_index'),
    positionSec: real('position_sec').notNull().default(0),
    overallPositionSec: real('overall_position_sec'),
    isFinished: integer('is_finished', { mode: 'boolean' }).notNull().default(false),
    finishedAt: text('finished_at'),
    creditDuration: integer('credit_duration', { mode: 'boolean' }).notNull().default(true),
    playbackRate: real('playback_rate'),
    volumeBoostDb: integer('volume_boost_db'),
    autoNormalizeEnabled: integer('auto_normalize_enabled', { mode: 'boolean' }),
    drcEnabled: integer('drc_enabled', { mode: 'boolean' }),
    eqPreset: text('eq_preset'),
    eqBands: text('eq_bands'),
    clientUpdatedAt: text('client_updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    archivedAt: text('archived_at').notNull(),
  },
  (table) => [
    index('idx_archived_progress_user_id').on(table.userId),
    index('idx_archived_progress_asin').on(table.asin),
    index('idx_archived_progress_isbn').on(table.isbn),
    index('idx_archived_progress_rel_path').on(table.relativePath),
    index('idx_archived_progress_title_author').on(table.normalizedTitle, table.normalizedAuthor),
  ]
);

export const archivedBookBookmarks = sqliteTable(
  'archived_book_bookmarks',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    asin: text('asin'),
    isbn: text('isbn'),
    normalizedTitle: text('normalized_title').notNull(),
    normalizedAuthor: text('normalized_author'),
    relativePath: text('relative_path').notNull(),
    durationSec: real('duration_sec').notNull().default(0),
    trackIndex: integer('track_index'),
    positionSec: real('position_sec').notNull().default(0),
    timeSec: real('time_sec').notNull().default(0),
    title: text('title').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at').notNull(),
  },
  (table) => [
    index('idx_archived_bookmarks_user_id').on(table.userId),
    index('idx_archived_bookmarks_asin').on(table.asin),
    index('idx_archived_bookmarks_isbn').on(table.isbn),
    index('idx_archived_bookmarks_rel_path').on(table.relativePath),
    index('idx_archived_bookmarks_title_author').on(table.normalizedTitle, table.normalizedAuthor),
  ]
);

export const archivedUserBookRatings = sqliteTable(
  'archived_user_book_ratings',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    asin: text('asin'),
    isbn: text('isbn'),
    normalizedTitle: text('normalized_title').notNull(),
    normalizedAuthor: text('normalized_author'),
    relativePath: text('relative_path').notNull(),
    durationSec: real('duration_sec').notNull().default(0),
    rating: real('rating'),
    review: text('review'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at').notNull(),
  },
  (table) => [
    index('idx_archived_user_ratings_user_id').on(table.userId),
    index('idx_archived_user_ratings_asin').on(table.asin),
    index('idx_archived_user_ratings_isbn').on(table.isbn),
    index('idx_archived_user_ratings_rel_path').on(table.relativePath),
    index('idx_archived_user_ratings_title_author').on(
      table.normalizedTitle,
      table.normalizedAuthor
    ),
  ]
);

export const userPreferences = sqliteTable('user_preferences', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  useChapterTrack: integer('use_chapter_track', { mode: 'boolean' }).notNull().default(true),
  showChapterSkipButtons: integer('show_chapter_skip_buttons', { mode: 'boolean' })
    .notNull()
    .default(false),
  rewindSec: integer('rewind_sec').notNull().default(15),
  forwardSec: integer('forward_sec').notNull().default(15),
  longRewindSec: integer('long_rewind_sec').notNull().default(300),
  longForwardSec: integer('long_forward_sec').notNull().default(300),
  smartRewindEnabled: integer('smart_rewind_enabled', { mode: 'boolean' }).notNull().default(false),
  smartRewindMaxSec: integer('smart_rewind_max_sec').notNull().default(30),
  autoPlayNextInSeries: integer('auto_play_next_in_series', { mode: 'boolean' })
    .notNull()
    .default(true),
  autoPlayNextIncludeDecimals: integer('auto_play_next_include_decimals', { mode: 'boolean' })
    .notNull()
    .default(true),
  shakeToResetSleepTimer: integer('shake_to_reset_sleep_timer', { mode: 'boolean' })
    .notNull()
    .default(false),
  shakeToResetIntensity: integer('shake_to_reset_intensity').notNull().default(50),
  shakeToResetWindowSec: integer('shake_to_reset_window_sec').notNull().default(0),
  sleepTimerResetToneEnabled: integer('sleep_timer_reset_tone_enabled', { mode: 'boolean' })
    .notNull()
    .default(true),
  sleepTimerResetTonePreset: text('sleep_timer_reset_tone_preset').notNull().default('soft_chime'),
  sleepTimerResetToneLoudness: integer('sleep_timer_reset_tone_loudness'),
  sleepTimerResetToneDuckPercent: integer('sleep_timer_reset_tone_duck_percent')
    .notNull()
    .default(0),
  sleepTimerWarningToneEnabled: integer('sleep_timer_warning_tone_enabled', { mode: 'boolean' })
    .notNull()
    .default(false),
  sleepTimerWarningLeadSec: integer('sleep_timer_warning_lead_sec').notNull().default(30),
  sleepTimerWarningTonePreset: text('sleep_timer_warning_tone_preset')
    .notNull()
    .default('soft_chime'),
  sleepTimerWarningToneLoudness: integer('sleep_timer_warning_tone_loudness'),
  sleepTimerWarningToneDuckPercent: integer('sleep_timer_warning_tone_duck_percent')
    .notNull()
    .default(0),
  sleepTimerFadeOutEnabled: integer('sleep_timer_fade_out_enabled', { mode: 'boolean' })
    .notNull()
    .default(false),
  sleepTimerFadeOutSec: integer('sleep_timer_fade_out_sec').notNull().default(30),
  headsetRewindToneEnabled: integer('headset_rewind_tone_enabled', { mode: 'boolean' })
    .notNull()
    .default(false),
  headsetRewindTonePreset: text('headset_rewind_tone_preset').notNull().default('soft_ping'),
  headsetRewindToneLoudness: integer('headset_rewind_tone_loudness'),
  headsetRewindToneDuckPercent: integer('headset_rewind_tone_duck_percent').notNull().default(0),
  pageTransitionMs: integer('page_transition_ms').notNull().default(0),
  theme: text('theme').notNull().default('warm-stone'),
  customThemes: text('custom_themes').notNull().default('[]'),
  favoriteThemes: text('favorite_themes').notNull().default('[]'),
  themeStyle: text('theme_style'),
  androidTheme: text('android_theme'),
  androidThemeStyle: text('android_theme_style'),
  eqPreset: text('eq_preset').notNull().default('off'),
  eqBands: text('eq_bands').notNull().default('[0,0,0,0,0]'),
  defaultPlaybackRate: real('default_playback_rate').notNull().default(1),
  defaultVolumeBoostDb: integer('default_volume_boost_db').notNull().default(0),
  autoNormalizeEnabled: integer('auto_normalize_enabled', { mode: 'boolean' })
    .notNull()
    .default(true),
  drcEnabled: integer('drc_enabled', { mode: 'boolean' }).notNull().default(false),
  customSearchLinks: text('custom_search_links').notNull().default('[]'),
  searchLinksLayout: text('search_links_layout'),
  searchAllLibraries: integer('search_all_libraries', { mode: 'boolean' }).notNull().default(false),
  narratorDiscoveryIncludeHardcover: integer('narrator_discovery_include_hardcover', {
    mode: 'boolean',
  })
    .notNull()
    .default(false),
  dailyGoalMinutes: integer('daily_goal_minutes').notNull().default(30),
  annualBooksGoal: integer('annual_books_goal').notNull().default(0),
  homeLayout: text('home_layout'),
  uiLocale: text('ui_locale').notNull().default('auto'),
  readerSettings: text('reader_settings'),
  updatedAt: text('updated_at').notNull(),
});

export const playbackPositionHistory = sqliteTable(
  'playback_position_history',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    trackId: text('track_id').references(() => tracks.id, { onDelete: 'set null' }),
    positionSec: real('position_sec').notNull(),
    chapterTitle: text('chapter_title'),
    reason: text('reason').notNull().default('seek'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_playback_history_user_book_created').on(table.userId, table.bookId, table.createdAt),
    index('idx_playback_pos_history_book_id').on(table.bookId),
    index('idx_playback_pos_history_track_id').on(table.trackId),
  ]
);

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const userLibraries = sqliteTable(
  'user_libraries',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    libraryId: text('library_id')
      .notNull()
      .references(() => libraries.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.libraryId] }),
    index('idx_user_libraries_library_id').on(table.libraryId),
  ]
);

export const bookHistory = sqliteTable(
  'book_history',
  {
    id: text('id').primaryKey(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    source: text('source').notNull(),
    summary: text('summary').notNull(),
    changesJson: text('changes_json').notNull().default('[]'),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorUsername: text('actor_username'),
    scanRunId: text('scan_run_id').references(() => scanRuns.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_book_history_book_created').on(table.bookId, table.createdAt),
    index('idx_book_history_created').on(table.createdAt),
    index('idx_book_history_scan_run_id').on(table.scanRunId),
    index('idx_book_history_actor_user_id').on(table.actorUserId),
  ]
);

export const inboxHistory = sqliteTable(
  'inbox_history',
  {
    id: text('id').primaryKey(),
    action: text('action', { enum: ['imported', 'failed', 'uploaded'] }).notNull(),
    sourcePath: text('source_path').notNull(),
    title: text('title').notNull(),
    author: text('author'),
    bookId: text('book_id').references(() => books.id, { onDelete: 'set null' }),
    libraryId: text('library_id').references(() => libraries.id, { onDelete: 'set null' }),
    libraryName: text('library_name'),
    audibleMatched: integer('audible_matched', { mode: 'boolean' }).notNull().default(false),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorUsername: text('actor_username'),
    error: text('error'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_inbox_history_created').on(table.createdAt),
    index('idx_inbox_history_action').on(table.action),
    index('idx_inbox_history_action_created').on(table.action, table.createdAt),
    index('idx_inbox_history_book_id').on(table.bookId),
    index('idx_inbox_history_library_id').on(table.libraryId),
    index('idx_inbox_history_actor_user_id').on(table.actorUserId),
  ]
);

export const userNotes = sqliteTable('user_notes', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  content: text('content').notNull().default(''),
  updatedAt: text('updated_at').notNull(),
});

export const activityLog = sqliteTable(
  'activity_log',
  {
    id: text('id').primaryKey(),
    category: text('category').notNull(),
    action: text('action').notNull(),
    status: text('status').notNull().default('completed'),
    summary: text('summary').notNull(),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorUsername: text('actor_username'),
    targetType: text('target_type'),
    targetId: text('target_id'),
    targetLabel: text('target_label'),
    toastKind: text('toast_kind'),
    detailsJson: text('details_json').notNull().default('{}'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_activity_log_created').on(table.createdAt),
    index('idx_activity_log_category_created').on(table.category, table.createdAt),
    index('idx_activity_log_status_created').on(table.status, table.createdAt),
    index('idx_activity_log_toast_created').on(table.toastKind, table.createdAt),
    index('idx_activity_log_actor_created').on(table.actorUserId, table.createdAt),
  ]
);

export const bookPathHistory = sqliteTable(
  'book_path_history',
  {
    id: text('id').primaryKey(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    previousRelativePath: text('previous_relative_path'),
    newRelativePath: text('new_relative_path').notNull(),
    trackChangesJson: text('track_changes_json').notNull().default('[]'),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorUsername: text('actor_username'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_book_path_history_book_id_created_at').on(table.bookId, table.createdAt),
    index('idx_book_path_history_actor_user_id').on(table.actorUserId),
  ]
);

export const scheduledTasks = sqliteTable(
  'scheduled_tasks',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    taskType: text('task_type').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    cronExpression: text('cron_expression').notNull(),
    scheduleConfigJson: text('schedule_config_json'),
    optionsJson: text('options_json').notNull().default('{}'),
    lastRunAt: text('last_run_at'),
    lastStatus: text('last_status'),
    lastSummary: text('last_summary'),
    nextRunAt: text('next_run_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_scheduled_tasks_enabled_next').on(table.enabled, table.nextRunAt)]
);

export const scheduledTaskRuns = sqliteTable(
  'scheduled_task_runs',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => scheduledTasks.id, { onDelete: 'cascade' }),
    trigger: text('trigger').notNull(),
    status: text('status').notNull(),
    summary: text('summary'),
    error: text('error'),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
  },
  (table) => [index('idx_scheduled_task_runs_task_started').on(table.taskId, table.startedAt)]
);

export const recycledInboxItems = sqliteTable(
  'recycled_inbox_items',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    author: text('author'),
    sourceKind: text('source_kind').notNull(), // 'folder' | 'file'
    originalRelativePath: text('original_relative_path').notNull(),
    binRelativePath: text('bin_relative_path').notNull(),
    inboxRootPath: text('inbox_root_path').notNull(),
    durationSec: real('duration_sec').notNull().default(0),
    sizeBytes: integer('size_bytes'),
    filesMoved: integer('files_moved', { mode: 'boolean' }).notNull().default(true),
    trashedAt: text('trashed_at').notNull(),
    trashedByUserId: text('trashed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    trashedBatchId: text('trashed_batch_id'),
    trashedBatchLabel: text('trashed_batch_label'),
  },
  (table) => [
    index('idx_recycled_inbox_items_trashed_at').on(table.trashedAt),
    index('idx_recycled_inbox_items_trashed_by_user_id').on(table.trashedByUserId),
    index('idx_recycled_inbox_items_trashed_batch_id').on(table.trashedBatchId),
  ]
);

export const userHardcoverSettings = sqliteTable('user_hardcover_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  encryptedToken: text('encrypted_token'),
  hardcoverUserId: integer('hardcover_user_id'),
  hardcoverUsername: text('hardcover_username'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  autoSync: integer('auto_sync', { mode: 'boolean' }).notNull().default(true),
  syncReviews: integer('sync_reviews', { mode: 'boolean' }).notNull().default(false),
  minProgressPercent: real('min_progress_percent').notNull().default(5),
  minMatchConfidence: real('min_match_confidence').notNull().default(0.85),
  lastSyncedAt: text('last_synced_at'),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const userHardcoverBooks = sqliteTable(
  'user_hardcover_books',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    hardcoverBookId: integer('hardcover_book_id').notNull(),
    hardcoverEditionId: integer('hardcover_edition_id'),
    hardcoverSlug: text('hardcover_slug'),
    hardcoverTitle: text('hardcover_title'),
    hardcoverUserBookId: integer('hardcover_user_book_id'),
    hardcoverReadId: integer('hardcover_read_id'),
    matchMethod: text('match_method').notNull(), // 'asin' | 'isbn' | 'title_author' | 'manual'
    editionAudioSeconds: integer('edition_audio_seconds'),
    editionPages: integer('edition_pages'),
    lastSyncedPositionSec: real('last_synced_position_sec'),
    lastSyncedFinished: integer('last_synced_finished', { mode: 'boolean' })
      .notNull()
      .default(false),
    lastSyncedRating: real('last_synced_rating'),
    lastSyncedReview: text('last_synced_review'),
    lastSyncedAt: text('last_synced_at'),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_user_hardcover_books_user_book').on(table.userId, table.bookId),
    index('idx_user_hardcover_books_book_id').on(table.bookId),
    index('idx_user_hardcover_books_user_updated').on(table.userId, table.updatedAt),
  ]
);

export const collections = sqliteTable(
  'collections',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    isShared: integer('is_shared', { mode: 'boolean' }).notNull().default(false),
    isSmart: integer('is_smart', { mode: 'boolean' }).notNull().default(false),
    smartRulesJson: text('smart_rules_json'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_collections_user_id').on(table.userId),
    index('idx_collections_is_shared').on(table.isShared),
  ]
);

export const collectionBooks = sqliteTable(
  'collection_books',
  {
    collectionId: text('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    addedAt: text('added_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.collectionId, table.bookId] }),
    index('idx_collection_books_order').on(table.collectionId, table.sortOrder),
    index('idx_collection_books_book_id').on(table.bookId),
  ]
);

export const userRemoteSyncSettings = sqliteTable(
  'user_remote_sync_settings',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    remoteUrl: text('remote_url').notNull(),
    remoteUsername: text('remote_username').notNull(),
    encryptedRefreshToken: text('encrypted_refresh_token'),
    direction: text('direction', { enum: ['bidirectional', 'push', 'pull'] })
      .notNull()
      .default('bidirectional'),
    categoriesJson: text('categories_json').notNull(),
    autoSyncEnabled: integer('auto_sync_enabled', { mode: 'boolean' }).notNull().default(false),
    intervalMinutes: integer('interval_minutes').notNull().default(60),
    nextSyncAt: text('next_sync_at'),
    lastSyncedAt: text('last_synced_at'),
    lastStatus: text('last_status'),
    lastSummary: text('last_summary'),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_user_remote_sync_due').on(table.autoSyncEnabled, table.nextSyncAt)]
);

export const batchJobs = sqliteTable(
  'batch_jobs',
  {
    jobId: text('job_id').primaryKey(),
    kind: text('kind').notNull(),
    ownerUserId: text('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
    status: text('status', {
      enum: [
        'queued',
        'running',
        'pausing',
        'paused',
        'cancelling',
        'completed',
        'cancelled',
        'failed',
      ],
    }).notNull(),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
    stateJson: text('state_json').notNull(),
    retryPayloadJson: text('retry_payload_json'),
    pauseStateJson: text('pause_state_json'),
  },
  (table) => [
    index('idx_batch_jobs_started_at').on(table.startedAt),
    index('idx_batch_jobs_status_started_at').on(table.status, table.startedAt),
    index('idx_batch_jobs_owner_user_id').on(table.ownerUserId),
  ]
);

export const userDismissedBatchJobs = sqliteTable(
  'user_dismissed_batch_jobs',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    jobId: text('job_id')
      .notNull()
      .references(() => batchJobs.jobId, { onDelete: 'cascade' }),
    dismissedAt: text('dismissed_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.jobId] }),
    index('idx_user_dismissed_batch_jobs_job_id').on(table.jobId),
  ]
);

export const archivedBookCollections = sqliteTable(
  'archived_book_collections',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    collectionId: text('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    asin: text('asin'),
    isbn: text('isbn'),
    normalizedTitle: text('normalized_title').notNull(),
    normalizedAuthor: text('normalized_author'),
    relativePath: text('relative_path').notNull(),
    durationSec: real('duration_sec').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    addedAt: text('added_at').notNull(),
    archivedAt: text('archived_at').notNull(),
  },
  (table) => [
    index('idx_archived_collections_user_id').on(table.userId),
    index('idx_archived_collections_collection_id').on(table.collectionId),
    index('idx_archived_collections_asin').on(table.asin),
    index('idx_archived_collections_isbn').on(table.isbn),
    index('idx_archived_collections_rel_path').on(table.relativePath),
    index('idx_archived_collections_title_author').on(
      table.normalizedTitle,
      table.normalizedAuthor
    ),
  ]
);

export const archivedUserHardcoverBooks = sqliteTable(
  'archived_user_hardcover_books',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    asin: text('asin'),
    isbn: text('isbn'),
    normalizedTitle: text('normalized_title').notNull(),
    normalizedAuthor: text('normalized_author'),
    relativePath: text('relative_path').notNull(),
    durationSec: real('duration_sec').notNull().default(0),
    hardcoverBookId: integer('hardcover_book_id').notNull(),
    hardcoverEditionId: integer('hardcover_edition_id'),
    hardcoverSlug: text('hardcover_slug'),
    hardcoverTitle: text('hardcover_title'),
    hardcoverUserBookId: integer('hardcover_user_book_id'),
    hardcoverReadId: integer('hardcover_read_id'),
    matchMethod: text('match_method').notNull(),
    editionAudioSeconds: integer('edition_audio_seconds'),
    editionPages: integer('edition_pages'),
    lastSyncedPositionSec: real('last_synced_position_sec'),
    lastSyncedFinished: integer('last_synced_finished', { mode: 'boolean' })
      .notNull()
      .default(false),
    lastSyncedRating: real('last_synced_rating'),
    lastSyncedReview: text('last_synced_review'),
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    archivedAt: text('archived_at').notNull(),
  },
  (table) => [
    index('idx_archived_hardcover_user_id').on(table.userId),
    index('idx_archived_hardcover_asin').on(table.asin),
    index('idx_archived_hardcover_isbn').on(table.isbn),
    index('idx_archived_hardcover_rel_path').on(table.relativePath),
    index('idx_archived_hardcover_title_author').on(table.normalizedTitle, table.normalizedAuthor),
  ]
);

export const bookEbooks = sqliteTable(
  'book_ebooks',
  {
    id: text('id').primaryKey(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    label: text('label'),
    isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
    storageKind: text('storage_kind', { enum: ['library', 'managed'] })
      .notNull()
      .default('library'),
    folderId: text('folder_id').references(() => libraryFolders.id, { onDelete: 'set null' }),
    relativePath: text('relative_path').notNull(),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull().default('application/epub+zip'),
    sizeBytes: integer('size_bytes').notNull(),
    mtimeMs: integer('mtime_ms').notNull(),
    sha256: text('sha256').notNull(),
    source: text('source', { enum: ['scan', 'upload', 'sync'] })
      .notNull()
      .default('scan'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_book_ebooks_book_primary').on(table.bookId, table.isPrimary),
    uniqueIndex('idx_book_ebooks_single_primary')
      .on(table.bookId)
      .where(sql`${table.isPrimary} = 1`),
    uniqueIndex('idx_book_ebooks_book_storage_path').on(
      table.bookId,
      table.storageKind,
      table.relativePath
    ),
    index('idx_book_ebooks_folder_id').on(table.folderId),
    index('idx_book_ebooks_sha256').on(table.sha256),
  ]
);

export const bookEbookAlignments = sqliteTable(
  'book_ebook_alignments',
  {
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    ebookId: text('ebook_id')
      .notNull()
      .references(() => bookEbooks.id, { onDelete: 'cascade' }),
    versionId: text('version_id').notNull(),
    ebookSha256: text('ebook_sha256').notNull(),
    status: text('status', { enum: ['ready', 'failed'] })
      .notNull()
      .default('ready'),
    alignmentPath: text('alignment_path').notNull(),
    cueCount: integer('cue_count').notNull().default(0),
    matchedRatio: real('matched_ratio').notNull().default(0),
    whisperModel: text('whisper_model'),
    durationMs: integer('duration_ms'),
    error: text('error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.ebookId, table.versionId] }),
    index('idx_book_ebook_alignments_book_id').on(table.bookId),
    index('idx_book_ebook_alignments_ebook_id').on(table.ebookId),
  ]
);

export const readingProgress = sqliteTable(
  'reading_progress',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    ebookId: text('ebook_id')
      .notNull()
      .references(() => bookEbooks.id, { onDelete: 'cascade' }),
    cfi: text('cfi'),
    fraction: real('fraction').notNull().default(0),
    chapterIndex: integer('chapter_index'),
    chapterTitle: text('chapter_title'),
    chapterFraction: real('chapter_fraction'),
    ebookSha256: text('ebook_sha256'),
    clientUpdatedAt: text('client_updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.ebookId] }),
    index('idx_reading_progress_user_updated').on(table.userId, table.serverUpdatedAt),
    index('idx_reading_progress_user_book').on(table.userId, table.bookId),
    index('idx_reading_progress_book_id').on(table.bookId),
    index('idx_reading_progress_ebook_id').on(table.ebookId),
  ]
);

export const archivedReadingProgress = sqliteTable(
  'archived_reading_progress',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    asin: text('asin'),
    isbn: text('isbn'),
    ebookSha256: text('ebook_sha256'),
    ebookFilename: text('ebook_filename'),
    titleNorm: text('title_norm').notNull(),
    authorNorm: text('author_norm'),
    relativePathNorm: text('relative_path_norm'),
    cfi: text('cfi'),
    fraction: real('fraction').notNull().default(0),
    chapterIndex: integer('chapter_index'),
    chapterTitle: text('chapter_title'),
    chapterFraction: real('chapter_fraction'),
    clientUpdatedAt: text('client_updated_at').notNull(),
    serverUpdatedAt: text('server_updated_at').notNull(),
    archivedAt: text('archived_at').notNull(),
  },
  (table) => [
    index('idx_archived_reading_progress_user').on(table.userId),
    index('idx_archived_reading_progress_sha').on(table.userId, table.ebookSha256),
    index('idx_archived_reading_progress_title').on(table.userId, table.titleNorm),
  ]
);

export type BatchJobRow = typeof batchJobs.$inferSelect;
export type NewBatchJobRow = typeof batchJobs.$inferInsert;
export type UserDismissedBatchJobRow = typeof userDismissedBatchJobs.$inferSelect;
export type NewUserDismissedBatchJobRow = typeof userDismissedBatchJobs.$inferInsert;

export type UserRemoteSyncSettingsRow = typeof userRemoteSyncSettings.$inferSelect;
export type NewUserRemoteSyncSettingsRow = typeof userRemoteSyncSettings.$inferInsert;

export type CollectionRow = typeof collections.$inferSelect;
export type NewCollectionRow = typeof collections.$inferInsert;
export type CollectionBookRow = typeof collectionBooks.$inferSelect;

export type UserHardcoverSettingsRow = typeof userHardcoverSettings.$inferSelect;
export type NewUserHardcoverSettingsRow = typeof userHardcoverSettings.$inferInsert;
export type UserHardcoverBookRow = typeof userHardcoverBooks.$inferSelect;
export type NewUserHardcoverBookRow = typeof userHardcoverBooks.$inferInsert;

export type RecycledInboxItemRow = typeof recycledInboxItems.$inferSelect;
export type NewRecycledInboxItemRow = typeof recycledInboxItems.$inferInsert;

export type ScheduledTaskRow = typeof scheduledTasks.$inferSelect;
export type NewScheduledTaskRow = typeof scheduledTasks.$inferInsert;
export type ScheduledTaskRunRow = typeof scheduledTaskRuns.$inferSelect;
export type NewScheduledTaskRunRow = typeof scheduledTaskRuns.$inferInsert;

export type User = typeof users.$inferSelect;
export type SsoProviderRow = typeof ssoProviders.$inferSelect;
export type NewSsoProviderRow = typeof ssoProviders.$inferInsert;
export type UserIdentityRow = typeof userIdentities.$inferSelect;
export type NewUserIdentityRow = typeof userIdentities.$inferInsert;
export type BookPathHistoryRow = typeof bookPathHistory.$inferSelect;
export type NewBookPathHistoryRow = typeof bookPathHistory.$inferInsert;
export type UserNote = typeof userNotes.$inferSelect;
export type ActivityLogRow = typeof activityLog.$inferSelect;
export type NewActivityLogRow = typeof activityLog.$inferInsert;
export type UserLibrary = typeof userLibraries.$inferSelect;
export type NewUserLibrary = typeof userLibraries.$inferInsert;
export type BookHistoryRow = typeof bookHistory.$inferSelect;
export type NewBookHistoryRow = typeof bookHistory.$inferInsert;
export type InboxHistoryRow = typeof inboxHistory.$inferSelect;
export type NewInboxHistoryRow = typeof inboxHistory.$inferInsert;
export type Session = typeof sessions.$inferSelect;
export type Library = typeof libraries.$inferSelect;
export type LibraryFolder = typeof libraryFolders.$inferSelect;
export type Book = typeof books.$inferSelect;
export type Track = typeof tracks.$inferSelect;
export type Chapter = typeof chapters.$inferSelect;
export type Progress = typeof progress.$inferSelect;
export type PlaybackPositionHistoryRow = typeof playbackPositionHistory.$inferSelect;
export type Bookmark = typeof bookmarks.$inferSelect;
export type ArchivedBookProgress = typeof archivedBookProgress.$inferSelect;
export type ArchivedBookBookmark = typeof archivedBookBookmarks.$inferSelect;
export type ArchivedBookCollectionRow = typeof archivedBookCollections.$inferSelect;
export type ArchivedUserHardcoverBookRow = typeof archivedUserHardcoverBooks.$inferSelect;
export type UserPreference = typeof userPreferences.$inferSelect;
export type AppSetting = typeof appSettings.$inferSelect;
export type ListeningSession = typeof listeningSessions.$inferSelect;
export type ScanRun = typeof scanRuns.$inferSelect;
export type ScanRunItem = typeof scanRunItems.$inferSelect;
export type Author = typeof authors.$inferSelect;
export type Narrator = typeof narrators.$inferSelect;
export type Series = typeof series.$inferSelect;
export type TrackedBookRow = typeof trackedBooks.$inferSelect;
export type NewTrackedBookRow = typeof trackedBooks.$inferInsert;
export type BookEbookRow = typeof bookEbooks.$inferSelect;
export type NewBookEbookRow = typeof bookEbooks.$inferInsert;
export type BookEbookAlignmentRow = typeof bookEbookAlignments.$inferSelect;
export type NewBookEbookAlignmentRow = typeof bookEbookAlignments.$inferInsert;
export type ReadingProgressRow = typeof readingProgress.$inferSelect;
export type NewReadingProgressRow = typeof readingProgress.$inferInsert;
