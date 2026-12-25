import type { BookHistoryChange } from './auth';
import type {
  BookSummary,
  LibraryOrganizationConfig,
  MatchMethod,
  ScanBookAction,
  ScanPhase,
  ScanRun,
} from './library';

export interface ScanChangedBook {
  bookId: string | null;
  libraryId: string | null;
  title: string;
  author: string | null;
  action: ScanBookAction;
  reasons: string[];
  changes?: BookHistoryChange[];
}

export interface ScanHistoryEntry extends ScanRun {
  libraryName: string | null;
  triggeredByUsername: string | null;
}

export interface ScanHistoryResponse {
  runs: ScanHistoryEntry[];
  total: number;
  limit: number;
  offset: number;
}

export interface ScanRunItemsResponse {
  runId: string;
  total: number;
  items: ScanChangedBook[];
}

export type ScanActiveBookStage = 'probing' | 'chapters' | 'cover' | 'metadata' | 'saving';

export interface ScanActiveBook {
  path: string;
  stage: ScanActiveBookStage;
  completedTracks: number;
  totalTracks: number;
  startedAt: string;
}

export interface ScanRecentBook {
  title: string;
  path: string;
  trackCount: number;
  durationMs: number;
  action: 'added' | 'updated' | 'unchanged';
}

export interface ScanProgress {
  runId: string;
  libraryId: string | null;
  libraryName: string | null;
  phase: ScanPhase;
  force?: boolean;
  processedBooks: number;
  totalBooks: number;
  booksAdded: number;
  booksUpdated: number;
  booksMissing: number;
  tracksScanned: number;
  tracksSkipped: number;
  tracksMoved: number;
  totalTracks?: number;
  discoveredFiles?: number;
  discoveredDirs?: number;
  currentDir?: string | null;
  concurrency?: number;
  activeBooks?: ScanActiveBook[];
  recentBooks?: ScanRecentBook[];
  currentBookTitle: string | null;
  percent: number;
  startedAt: string;
  scanningStartedAt?: string | null;
  finishedAt: string | null;
  error: string | null;
  changedBooks?: ScanChangedBook[];
  changedBooksTruncated?: boolean;
}

export interface ScanBooksEvent {
  runId: string;
  libraryId: string;
  books: BookSummary[];
  coverRefreshedIds: string[];
  booksAddedDelta: number;
  booksUpdatedDelta: number;
}

export interface EmbedJob {
  jobId: string;
  bookId: string;
  bookTitle: string;
  batchJobId: string | null;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  stage: 'preparing' | 'remuxing' | 'verifying' | 'completed' | 'cancelled' | 'failed';
  currentTrack: number;
  totalTracks: number;
  trackFilename: string | null;
  percent: number;
  transferBytesPerSec?: number | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export interface UpdateBookMetadataInput {
  title?: string;
  subtitle?: string | null;
  author?: string | null;
  authors?: string[];
  narrator?: string | null;
  narrators?: string[];
  series?: string | null;
  seriesIndex?: string | null;
  seriesList?: Array<{ name: string; sequence?: string | null }>;
  publisher?: string | null;
  description?: string | null;
  publishedYear?: number | null;
  publishedDate?: string | null;
  genres?: string[];
  tags?: string[];
  language?: string | null;
  asin?: string | null;
  isbn?: string | null;
  explicit?: boolean;
  abridged?: boolean;
  writeSidecar?: boolean;
}

export interface MetadataSnapshot {
  title: string | null;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  series: string[];
  publisher: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  asin: string | null;
  isbn: string | null;
  explicit: boolean | null;
  abridged: boolean | null;
  description: string | null;
  hasCover: boolean | null;
}

export interface CoverImageInfo {
  exists: boolean;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  format: string | null;
  mimeType: string | null;
  sha256: string | null;
  filename: string | null;
  url: string | null;
}

export interface MetadataSourcesResponse {
  database: MetadataSnapshot;
  databaseCover: CoverImageInfo | null;
  sidecar: {
    exists: boolean;
    relativePath: string | null;
    fullPath: string | null;
    metadata: MetadataSnapshot | null;
    cover: CoverImageInfo | null;
    rawJson: string | null;
    error: string | null;
  };
  file: {
    trackId: string | null;
    filename: string | null;
    relativePath: string | null;
    fullPath: string | null;
    exists: boolean;
    metadata: MetadataSnapshot | null;
    cover: CoverImageInfo | null;
    rawTags: Record<string, string>;
    codec: string | null;
    bitrate: number | null;
    durationSec: number | null;
    chapterCount: number;
    error: string | null;
  };
}

export type AudibleRegion = 'us' | 'uk' | 'ca' | 'au' | 'de' | 'fr' | 'es' | 'it' | 'in' | 'jp';

export type MetadataProvider =
  | 'audible'
  | 'itunes'
  | 'google_books'
  | 'open_library'
  | 'hardcover'
  | 'librivox'
  | 'internet_archive';

export type QuickMatchProvider = 'auto' | MetadataProvider;

export interface AudibleBookMatch {
  asin: string;
  externalId?: string | null;
  sourceUrl?: string | null;
  region: AudibleRegion;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  seriesList: Array<{ name: string; sequence: string | null }>;
  publisher: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  isbn: string | null;
  explicit: boolean;
  abridged: boolean;
  description: string | null;
  coverUrl: string | null;
  durationSec: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  source:
    | 'audnexus'
    | 'audible'
    | 'itunes'
    | 'google_books'
    | 'open_library'
    | 'hardcover'
    | 'librivox'
    | 'internet_archive';
}

export interface AudibleMatchConfidence {
  score: number;
  durationLabel: 'exact match' | 'close match' | null;
  breakdown: string;
  sequenceStatus: 'match' | 'conflict' | 'neutral';
}

export interface SuggestedAudibleQuery {
  title: string;
  author?: string;
  asin?: string;
  label: string;
  source: 'asin' | 'filename' | 'folder' | 'cleaned' | 'series' | 'db';
  sourceLabel: string;
}

export interface AudibleSearchInfo {
  appliedTitle: string;
  appliedAuthor: string;
  mode: 'asin' | 'title' | 'keywords';
  fallbackUsed: boolean;
  note: string | null;
  attempts: number;
}

export interface BookAudibleSearchResponse {
  items: AudibleBookMatch[];
  confidences: Record<string, AudibleMatchConfidence>;
  suggestedQueries: SuggestedAudibleQuery[];
  searchInfo: AudibleSearchInfo;
}

export interface ApplyAudibleMatchInput extends UpdateBookMetadataInput {
  coverUrl?: string | null;
  embedAudio?: boolean;
  excludeTranslators?: boolean;
  source?: MetadataProvider;
  rating?: number | null;
  ratingCount?: number | null;
}

export type BatchJobKind =
  | 'embed'
  | 'quick_match'
  | 'rescan'
  | 'match_authors'
  | 'merge_authors'
  | 'merge_narrators'
  | 'check_series_audible'
  | 'check_authors_audible'
  | 'import_file_metadata'
  | 'check_file_metadata'
  | 'sync_sidecars'
  | 'organize'
  | 'move_library'
  | 'import'
  | 'inbox_scan'
  | 'analyze_loudness'
  | 'detect_silence'
  | 'backup'
  | 'backup_restore'
  | 'hardcover_sync'
  | 'batch_delete'
  | 'recycle_restore'
  | 'recycle_delete'
  | 'inbox_delete'
  | 'prune_missing'
  | 'convert'
  | 'refresh_ratings'
  | 'scheduled_task';

export type OrganizeScope = 'library' | 'series' | 'book' | 'books';

export interface OrganizeTrackChange {
  trackId: string;
  currentRelativePath: string;
  targetRelativePath: string;
  currentFilename: string;
  targetFilename: string;
  schemaTargetFilename: string;
  hasManualOverride: boolean;
  changed: boolean;
}

export interface OrganizeConflictBookRef {
  id: string;
  title: string;
  relativePath: string;
  relation: 'same' | 'ancestor' | 'descendant';
  missing?: boolean;
}

export interface OrganizeBookPlanItem {
  bookId: string;
  libraryId: string;
  folderId: string | null;
  folderFullPath: string;
  targetLibraryId: string;
  targetFolderId: string | null;
  targetFolderFullPath: string;
  libraryChanged: boolean;
  title: string;
  author: string | null;
  series: string | null;
  seriesIndex: string | null;
  status: 'move' | 'unchanged' | 'conflict' | 'skipped';
  reason: string | null;
  conflictBook?: OrganizeConflictBookRef | null;
  warnings: string[];
  currentRelativePath: string;
  targetRelativePath: string;
  schemaTargetRelativePath: string;
  currentPathKind: 'folder' | 'file';
  folderChanged: boolean;
  trackRenameCount: number;
  isMatched?: boolean;
  hasManualOverride: boolean;
  tracks: OrganizeTrackChange[];
}

export interface OrganizePlan {
  totalBooks: number;
  willMoveCount: number;
  unchangedCount: number;
  conflictCount: number;
  skippedCount: number;
  totalTrackRenames: number;
  items: OrganizeBookPlanItem[];
}

export interface OrganizeBookOverride {
  targetRelativePath?: string;
  trackFilenames?: Record<string, string>;
}

export interface OrganizeRequestInput {
  scope: OrganizeScope;
  libraryId?: string;
  seriesId?: string;
  bookId?: string;
  bookIds?: string[];
  targetLibraryId?: string;
  targetFolderId?: string;
  options?: {
    renameAudioFiles?: boolean;
    cleanEmptyFolders?: boolean;
    configOverride?: Partial<LibraryOrganizationConfig>;
  };
  bookOverrides?: Record<string, OrganizeBookOverride>;
}

export interface BatchJobItemDetail {
  label: string;
  value: string;
  mono?: boolean;
  tone?: 'default' | 'positive' | 'warning' | 'danger';
  fullWidth?: boolean;
}

export interface BatchJobItemResult {
  bookId: string;
  importedBookId?: string;
  title: string;
  status: 'succeeded' | 'skipped' | 'failed';
  message?: string;
  details?: BatchJobItemDetail[];
}

export interface BatchConvertTelemetry {
  format: 'm4b' | 'opus';
  bitrate: string;
  mono: boolean;
  isStreamCopy: boolean;
  originalHandling: 'keep' | 'recycle';
  sourceTrackCount: number;
  chapterCount: number;
  sourceBytes: number;
  totalDurationSec: number;
  encodedDurationSec: number;
  encodingSpeedX: number | null;
  outputBytes: number | null;
  phase: 'preparing' | 'encoding' | 'muxing' | 'copying' | 'finalizing';
  parallelWorkers?: number | null;
  totalChunks?: number | null;
  completedChunks?: number | null;
  activeWorkers?: number | null;
}

export interface BatchJob {
  jobId: string;
  kind: BatchJobKind;
  ownerUserId?: string | null;
  status:
    | 'queued'
    | 'running'
    | 'pausing'
    | 'paused'
    | 'cancelling'
    | 'completed'
    | 'cancelled'
    | 'failed';
  queuePosition?: number | null;
  totalBooks: number;
  completedBooks: number;
  succeededCount: number;
  skippedCount: number;
  failedCount: number;
  currentBookId: string | null;
  currentBookTitle: string | null;
  percent: number;
  stage?: string | null;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
  convertTelemetry?: BatchConvertTelemetry | null;
  startedAt: string;
  finishedAt: string | null;
  results: BatchJobItemResult[];
  error: string | null;
  canRetry?: boolean;
  canPause?: boolean;
  canResume?: boolean;
}

export type BatchListMode = 'replace' | 'add' | 'remove';

export interface BatchMetadataFieldsInput {
  authors?: { mode: BatchListMode; values: string[] };
  narrators?: { mode: BatchListMode; values: string[] };
  series?: { mode: BatchListMode; name: string | null };
  publisher?: string | null;
  publishedYear?: number | null;
  publishedDate?: string | null;
  language?: string | null;
  genres?: { mode: BatchListMode; values: string[] };
  tags?: { mode: BatchListMode; values: string[] };
  explicit?: boolean;
  abridged?: boolean;
}

export type BatchDeleteMode = 'recycle_bin' | 'permanent' | 'db_only';

export interface BatchDeleteResult {
  deletedCount: number;
  trashedCount?: number;
  filesDeletedCount: number;
  deletedBookIds: string[];
  warnings: string[];
}

export type RecycleBinSource = 'library' | 'inbox' | 'version';

export interface RecycledBookItem {
  id: string;
  source: RecycleBinSource;
  sourceKind?: 'folder' | 'file' | null;
  libraryId: string | null;
  libraryName: string | null;
  bookId?: string | null;
  bookTrashed?: boolean;
  versionLabel?: string | null;
  versionFormat?: string | null;
  versionTrackCount?: number | null;
  title: string;
  author: string | null;
  series: string | null;
  seriesIndex: string | null;
  durationSec: number;
  hasCover: boolean;
  coverHash: string | null;
  originalRelativePath: string;
  trashedAt: string;
  trashedByUserId: string | null;
  trashedByUsername: string | null;
  filesMoved: boolean;
  sizeBytes: number | null;
  expiresAt: string | null;
}

export interface RecycleBinListResponse {
  total: number;
  totalSizeBytes: number;
  retentionDays: number;
  items: RecycledBookItem[];
}

export interface RecycleBinRestoreResult {
  restoredCount: number;
  restoredBookIds: string[];
  conflicts: Array<{ bookId: string; title: string; reason: string }>;
  warnings: string[];
}

export interface RecycleBinPurgeResult {
  deletedCount: number;
  filesDeletedCount: number;
  deletedBookIds: string[];
  warnings: string[];
}

export interface ListeningSessionItem {
  id: string;
  bookId: string | null;
  libraryId: string | null;
  bookTitle: string;
  bookAuthor: string | null;
  coverUrl: string | null;
  startedAt: string;
  endedAt: string;
  timeListeningSec: number;
  startPositionSec: number;
  endPositionSec: number;
  playbackRate: number;
}

export interface DailyListeningPoint {
  date: string;
  label: string;
  seconds: number;
  minutes: number;
}

export interface HeatmapDay {
  date: string;
  seconds: number;
}

export interface TimeOfDayBucket {
  key: 'morning' | 'afternoon' | 'evening' | 'night';
  label: string;
  seconds: number;
  percentage: number;
}

export interface WeekdayListeningBucket {
  dayIndex: number;
  label: string;
  totalSeconds: number;
  avgSeconds: number;
}

export type StatsRange = '7d' | '30d' | '90d' | 'year' | 'all';
export type TrendGranularity = 'daily' | 'weekly' | 'monthly';

export interface ListeningSessionsListResponse {
  total: number;
  totalDurationSec: number;
  avgDurationSec: number;
  items: ListeningSessionItem[];
}

export interface UserStatsResponse {
  timeZone: string;
  libraryId: string | null;
  range: StatsRange;
  itemsFinished: number;
  booksFinishedThisYear: number;
  daysListened: number;
  totalListeningSec: number;
  trackedListeningSec: number;
  finishedCreditSec: number;
  todayListeningSec: number;
  rangeListeningSec: number;
  rangeTrackedSec: number;
  rangeCreditedSec: number;
  rangeDaysListened: number;
  rangeDailyAverageSec: number;
  rangeBestDaySec: number;
  rangeBooksFinished: number;
  trendGranularity: TrendGranularity;
  trendPoints: DailyListeningPoint[];
  weekListeningSec: number;
  dailyAverageSec: number;
  bestDaySec: number;
  bestDayAllTimeSec: number;
  daysInARow: number;
  longestStreakDays: number;
  avgPlaybackRate?: number;
  effectiveBookListeningSec?: number;
  timeOfDayBreakdown?: TimeOfDayBucket[];
  weekdayBreakdown?: WeekdayListeningBucket[];
  last7Days: DailyListeningPoint[];
  daysListenedLastYear: number;
  heatmapStartDate: string;
  heatmapEndDate: string;
  heatmapDays: HeatmapDay[];
  recentSessions: ListeningSessionItem[];
  availableYears: number[];
}

export interface LeaderboardItem {
  id: string | null;
  name: string;
  listeningSec: number;
  bookCount: number;
  finishedCount: number;
}

export interface HourlyListeningBucket {
  hour: number;
  label: string;
  seconds: number;
  percentage: number;
}

export interface StatsInsightsResponse {
  timeZone: string;
  libraryId: string | null;
  range: StatsRange;
  topAuthors: LeaderboardItem[];
  topNarrators: LeaderboardItem[];
  topSeries: LeaderboardItem[];
  topGenres: LeaderboardItem[];
  hourlyBreakdown: HourlyListeningBucket[];
  timeOfDayBreakdown: TimeOfDayBucket[];
  weekdayBreakdown: WeekdayListeningBucket[];
  sessionsCount: number;
  avgSessionSec: number;
  avgPlaybackRate: number;
  trackedListeningSec: number;
  effectiveBookListeningSec: number;
  timeSavedSec: number;
  pace: {
    completionRate: number;
    finishedCount: number;
    inProgressCount: number;
    avgBookDurationSec: number;
    avgDaysToFinish: number | null;
    inProgressRemainingSec: number;
    recentDailyPaceSec: number;
    estimatedBacklogDays: number | null;
  };
}

export interface BookLengthBucket {
  key: 'short' | 'medium' | 'long' | 'epic';
  label: string;
  sublabel: string;
  count: number;
  percentage: number;
}

export interface LibraryGenreStat {
  name: string;
  bookCount: number;
  finishedCount: number;
}

export interface LibrarySeriesStat {
  id: string;
  name: string;
  bookCount: number;
  finishedCount: number;
  missingCount: number;
}

export interface CodecBreakdownItem {
  codec: string;
  trackCount: number;
  sizeBytes: number;
  percentage: number;
}

export interface MetadataSourceCount {
  source: string;
  count: number;
}

export interface ServerMediaHealth {
  totalSizeBytes: number;
  totalDurationSec: number;
  totalTracks: number;
  avgBitrateKbps: number;
  codecs: CodecBreakdownItem[];
  metadataMatchedCount: number;
  metadataSources: MetadataSourceCount[];
  loudnessAnalyzedCount: number;
  organizedCount: number;
  multiUser: {
    totalUsers: number;
    activeUsers30d: number;
    serverListeningSec30d: number;
    serverSessionsCount30d: number;
  };
}

export interface LibraryStatsResponse {
  libraryId: string | null;
  completion: {
    totalBooks: number;
    totalDurationSec: number;
    avgBookDurationSec: number;
    finishedCount: number;
    finishedDurationSec: number;
    inProgressCount: number;
    inProgressDurationSec: number;
    unstartedCount: number;
    unstartedDurationSec: number;
  };
  lengthDistribution: BookLengthBucket[];
  topGenres: LibraryGenreStat[];
  seriesSummary: {
    totalSeries: number;
    completedSeries: number;
    inProgressSeries: number;
    unstartedSeries: number;
    totalMissingAudibleBooks: number;
    topSeries: LibrarySeriesStat[];
  };
  serverHealth: ServerMediaHealth | null;
}

export interface RankedStatItem {
  id: string | null;
  name: string;
  listeningSec: number;
  bookCount: number;
}

export interface MonthlyListeningItem {
  monthIndex: number;
  monthName: string;
  listeningSec: number;
}

export interface FinishedBookItem {
  id: string;
  title: string;
  author: string | null;
  coverUrl: string | null;
  durationSec: number;
  finishedAt: string;
}

export interface PersonalYearInReview {
  year: number | 'all';
  timeZone: string;
  libraryId: string | null;
  booksFinished: number;
  timeListeningSec: number;
  trackedListeningSec: number;
  finishedCreditSec: number;
  sessionsCount: number;
  booksListenedCount: number;
  daysListened: number;
  longestStreakDays: number;
  topNarrator: RankedStatItem | null;
  topAuthor: RankedStatItem | null;
  topGenre: RankedStatItem | null;
  topMonth: MonthlyListeningItem | null;
  topNarrators: RankedStatItem[];
  topAuthors: RankedStatItem[];
  topGenres: RankedStatItem[];
  monthlyBreakdown: MonthlyListeningItem[];
  finishedBooks: FinishedBookItem[];
  collageCovers: string[];
}

export interface ServerAdditionItem {
  id: string;
  title: string;
  author: string | null;
  coverUrl: string | null;
  durationSec: number;
  createdAt: string;
}

export interface LibraryCountItem {
  id: string | null;
  name: string;
  bookCount: number;
}

export interface ServerYearInReview {
  year: number | 'all';
  timeZone: string;
  libraryId: string | null;
  booksAdded: number;
  authorsAdded: number;
  sessionsCount: number;
  totalListeningSec: number;
  activeUsersCount: number;
  totalBooksCount: number;
  totalSizeBytes: number;
  addedSizeBytes: number;
  totalDurationSec: number;
  addedDurationSec: number;
  topGenres: LibraryCountItem[];
  topAuthors: LibraryCountItem[];
  sampleAdditions: ServerAdditionItem[];
  collageCovers: string[];
}

export type QuickMatchOverwriteField =
  | 'title'
  | 'subtitle'
  | 'authors'
  | 'narrators'
  | 'series'
  | 'publisher'
  | 'published'
  | 'genres'
  | 'tags'
  | 'language'
  | 'asin'
  | 'isbn'
  | 'explicit'
  | 'abridged'
  | 'description';

export interface AndroidApkInfo {
  available: boolean;
  filename: string | null;
  version: string | null;
  sizeBytes: number | null;
  updatedAt: string | null;
}

export type InboxRoutingRuleField =
  | 'title'
  | 'subtitle'
  | 'genre'
  | 'tag'
  | 'author'
  | 'narrator'
  | 'series'
  | 'publisher'
  | 'keyword';

export interface InboxRoutingRule {
  id: string;
  libraryId: string;
  field: InboxRoutingRuleField;
  pattern: string;
  enabled: boolean;
}

export type InboxSuggestionMatchType =
  | 'subfolder'
  | 'rule'
  | 'series'
  | 'author'
  | 'genre'
  | 'default';

export interface InboxConfigResponse {
  inboxPath: string | null;
  defaultLibraryId: string | null;
  audibleRegion: AudibleRegion;
  autoQuickMatch: boolean;
  excludeTranslators: boolean;
  writeSidecar: boolean;
  analyzeLoudness: boolean;
  routingRules: InboxRoutingRule[];
  exists: boolean;
  valid: boolean;
  error: string | null;
}

export interface InboxCountResponse {
  count: number;
  configured: boolean;
  valid: boolean;
}

export interface InboxTrackInfo {
  filename: string;
  sourceRelativePath: string;
  targetFilename: string;
  title: string | null;
  discNumber: number | null;
  trackNumber: number | null;
  durationSec: number;
  sizeBytes: number;
}

export interface InboxFolderAnomaly {
  kind: 'duplicate_encodes' | 'multiple_books';
  message: string;
  trackCount: number;
}

export interface InboxDuplicateWarning {
  bookId: string;
  peerItemId?: string | null;
  libraryId: string | null;
  libraryName: string | null;
  title: string;
  author: string | null;
  reason: string;
}

export interface InboxStagedItem {
  id: string;
  sourceRelativePath: string;
  sourceKind: 'folder' | 'file';
  selected: boolean;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  series: string | null;
  seriesIndex: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  publisher: string | null;
  description: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  asin: string | null;
  isbn: string | null;
  explicit: boolean;
  abridged: boolean;
  durationSec: number;
  sizeBytes: number;
  trackCount: number;
  hasLocalCover: boolean;
  coverUrl: string | null;
  matchStatus: 'matched' | 'low_confidence' | 'unmatched' | 'manual';
  matchConfidence: number | null;
  matchBreakdown: string | null;
  matchedSource: string | null;
  matchedMethod: MatchMethod | null;
  matchedAt: string | null;
  audioTranscript?: string | null;
  suggestedLibraryId: string;
  suggestedFolderId: string;
  suggestionReason: string;
  suggestionMatchType: InboxSuggestionMatchType;
  targetLibraryId: string;
  targetFolderId: string;
  targetRelativePath: string;
  schemaTargetRelativePath: string;
  manualTargetRelativePath: string | null;
  status: 'ready' | 'conflict';
  conflictReason: string | null;
  warnings: string[];
  duplicate: InboxDuplicateWarning | null;
  folderAnomaly?: InboxFolderAnomaly | null;
  tracks: InboxTrackInfo[];
}

export interface InboxScanResponse {
  scannedAt: string;
  inboxPath: string;
  items: InboxStagedItem[];
}

export interface InboxAudibleSearchResponse {
  items: AudibleBookMatch[];
  confidences?: Record<string, AudibleMatchConfidence>;
  searchInfo: AudibleSearchInfo;
}

export interface AdminMemorySample {
  timestamp: string;
  rssBytes: number;
  heapUsedBytes: number;
  containerCurrentBytes: number | null;
}

export interface AdminSystemDiagnostics {
  timestamp: string;
  uptimeSec: number;
  runtime: {
    bunVersion: string;
    platform: string;
    arch: string;
  };
  process: {
    rssBytes: number;
    peakRssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
    externalBytes: number;
    arrayBuffersBytes: number;
  };
  container: {
    currentBytes: number | null;
    limitBytes: number | null;
    peakBytes: number | null;
  };
  host: {
    totalBytes: number;
    freeBytes: number;
  };
  history: AdminMemorySample[];
}

export interface AdminAndroidClientVersionSummary {
  version: string;
  sessionCount: number;
  userCount: number;
  lastSeenAt: string;
  isOutdated: boolean;
}

export interface AdminAndroidClientEntry {
  sessionId: string;
  username: string;
  deviceName: string | null;
  appVersion: string;
  lastSeenAt: string;
  isOutdated: boolean;
}

export interface AdminAndroidClientsResponse {
  latestApkVersion: string | null;
  versions: AdminAndroidClientVersionSummary[];
  clients: AdminAndroidClientEntry[];
}
