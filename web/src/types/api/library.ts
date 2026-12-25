import type { CoverAmbientPalette } from '../../lib/cover-palette';
import type { BookHardcoverStatusResponse } from './hardcover';
import type { AudibleRegion } from './jobs-and-stats';
import type {
  Bookmark,
  Chapter,
  LibraryFile,
  LibraryParentDirectory,
  Progress,
  Track,
} from './player';

export interface AuthorRef {
  id: string;
  name: string;
}

export interface NarratorRef {
  id: string;
  name: string;
}

export interface BookSeriesRef {
  id: string;
  name: string;
  sequence: string | null;
}

export type LibraryIconName =
  | 'headphones'
  | 'book'
  | 'book-open'
  | 'library'
  | 'rocket'
  | 'zap'
  | 'radio'
  | 'sparkles'
  | 'sword'
  | 'ghost'
  | 'globe'
  | 'compass'
  | 'flame'
  | 'heart'
  | 'skull'
  | 'crown'
  | 'music'
  | 'mic'
  | 'folder'
  | 'star'
  | 'wand'
  | 'brain'
  | 'shield'
  | 'scroll';

export interface LibraryFolder {
  id: string;
  fullPath: string;
  clientPath: string | null;
  createdAt: string;
}

export interface FolderLocation {
  folderId: string | null;
  folderFullPath: string;
  relativePath: string;
  fullPath: string;
  bookCount: number;
  bookIds?: string[];
}

export type BookNumberPadding = 'auto' | '2' | '3' | 'none';

export interface LibraryOrganizationConfig {
  seriesFolderTemplate: string;
  standaloneFolderTemplate: string;
  renameAudioFiles: boolean;
  singleFileTemplate: string;
  multiFileTemplate: string;
  bookNumberPadding: BookNumberPadding;
  groupMultiAuthorSeries: boolean;
  cleanEmptyFolders: boolean;
}

export interface LibrarySummary {
  id: string;
  name: string;
  icon: string;
  usePathFallback: boolean;
  organization: LibraryOrganizationConfig;
  displayOrder: number;
  bookCount: number;
  isScanning: boolean;
  folders: LibraryFolder[];
  createdAt: string;
  updatedAt: string;
}

export interface FilesystemBrowseResponse {
  currentPath: string;
  parentPath: string | null;
  defaultPath: string;
  directories: Array<{
    name: string;
    fullPath: string;
  }>;
}

export type MatchMethod = 'quick' | 'manual';

export interface BookLoudness {
  integratedLufs: number;
  truePeakDb: number;
  lra: number | null;
  analyzedAt: string;
}

export interface BookSummary {
  id: string;
  libraryId: string | null;
  title: string;
  subtitle: string | null;
  author: string | null;
  narrator: string | null;
  series: string | null;
  seriesIndex: string | null;
  authors: AuthorRef[];
  narrators: NarratorRef[];
  seriesList: BookSeriesRef[];
  publisher: string | null;
  description: string | null;
  hasDescription?: boolean;
  publishedYear: number | null;
  publishedDate: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  asin: string | null;
  isbn: string | null;
  explicit: boolean;
  abridged: boolean;
  durationSec: number;
  sizeBytes: number;
  chapterCount?: number;
  audioCodec?: string | null;
  isSingleFile: boolean;
  isOrganized: boolean | null;
  organizedAt?: string | null;
  fileMetadataSynced: boolean | null;
  fileMetadataDiffCount: number | null;
  hasCover: boolean;
  coverUrl: string | null;
  coverPalette?: CoverAmbientPalette | null;
  isMatched: boolean;
  matchedSource: string | null;
  matchedMethod: MatchMethod | null;
  matchedAt: string | null;
  audioTranscript?: string | null;
  rating?: number | null;
  ratingCount?: number | null;
  ratingSource?: string | null;
  userRating?: number | null;
  userReview?: string | null;
  userRatingUpdatedAt?: string | null;
  missingAt: string | null;
  loudness?: BookLoudness | null;
  createdAt: string;
  updatedAt: string;
  progress: Progress | null;
  hardcover?: BookHardcoverStatusResponse;
}

export interface BookReviewItem {
  id: string;
  title: string | null;
  body: string;
  authorName: string;
  submissionDate: string | null;
  overallRating: number | null;
  performanceRating: number | null;
  storyRating: number | null;
  helpfulCount: number | null;
}

export type BookReviewsProvider = 'audible' | 'hardcover';

export interface BookReviewsResponse {
  source: string | null;
  availableProviders?: BookReviewsProvider[];
  region: string;
  sourceUrl: string | null;
  overallRating: number | null;
  performanceRating: number | null;
  storyRating: number | null;
  ratingCount: number | null;
  starCounts: { 1: number; 2: number; 3: number; 4: number; 5: number } | null;
  page: number;
  hasMore: boolean;
  reviews: BookReviewItem[];
}

export interface BookPathHistoryTrackChange {
  before: string;
  after: string;
}

export interface BookPathHistoryEntry {
  id: string;
  action: string;
  previousRelativePath: string | null;
  newRelativePath: string;
  trackChanges: BookPathHistoryTrackChange[];
  actorUsername: string | null;
  createdAt: string;
}

export interface BookPathHistoryResponse {
  currentRelativePath: string;
  currentTracks: Array<{
    relativePath: string;
    filename: string;
  }>;
  entries: BookPathHistoryEntry[];
}

export interface BookVersion {
  id: string;
  bookId: string;
  label: string;
  format: string;
  codec: string | null;
  bitrate: number | null;
  mono: boolean;
  isPrimary: boolean;
  storageSubdir: string | null;
  trackCount: number;
  totalSizeBytes: number;
  durationSec: number;
  sourceVersionId: string | null;
  createdFrom: 'scan' | 'convert' | 'restore';
  trashedAt: string | null;
  trashedRecycleDir: string | null;
  trashedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt?: string | null;
}

export interface BookDetail extends BookSummary {
  folderId: string | null;
  folderFullPath: string;
  relativePath: string;
  fullPath: string;
  pathKind: 'folder' | 'file';
  activeVersionId?: string | null;
  versions?: BookVersion[];
  tracks: Track[];
  chapters: Chapter[];
  bookmarks: Bookmark[];
}

export interface BookLibraryFiles {
  pathKind: 'folder' | 'file';
  libraryFiles: LibraryFile[];
  libraryParentDirectories: LibraryParentDirectory[];
}

export interface MissingBookSummary extends BookSummary {
  relativePath: string;
  missingTrackCount: number;
}

export interface MissingTrackSummary {
  id: string;
  relativePath: string;
  filename: string;
  durationSec: number;
  missingAt: string;
}

export interface BookWithMissingTracks {
  bookId: string;
  title: string;
  author: string | null;
  coverUrl: string | null;
  missingTracks: MissingTrackSummary[];
}

export interface MissingLibraryResponse {
  total: number;
  orphanedTracksCount: number;
  items: MissingBookSummary[];
  booksWithMissingTracks?: BookWithMissingTracks[];
}

export interface PreviewBook {
  id: string;
  title: string;
  coverUrl: string | null;
  sequence?: string | null;
  durationSec: number;
  isFinished: boolean;
}

export interface SeriesSummary {
  id: string;
  name: string;
  description: string | null;
  fallbackDescription: string | null;
  fallbackDescriptionBookTitle: string | null;
  audibleMissingCount: number | null;
  audibleCheckedAt: string | null;
  audibleCheckedRegion: AudibleRegion | null;
  audibleMissingBooks?: AudibleMissingBook[] | null;
  ignoreMissingReleased?: boolean;
  tracked?: boolean;
  trackedLibraryId?: string | null;
  trackedAuthorHint?: string | null;
  hasSplitFolders?: boolean;
  createdAt: string;
  updatedAt: string;
  bookCount: number;
  completedCount: number;
  totalDurationSec: number;
  books: PreviewBook[];
}

export interface SeriesDetail {
  id: string;
  name: string;
  description: string | null;
  fallbackDescription: string | null;
  fallbackDescriptionBookTitle: string | null;
  audibleMissingCount: number | null;
  audibleCheckedAt: string | null;
  audibleCheckedRegion: AudibleRegion | null;
  audibleMissingBooks: AudibleMissingBook[] | null;
  ignoreMissingReleased?: boolean;
  tracked?: boolean;
  trackedLibraryId?: string | null;
  trackedAuthorHint?: string | null;
  bookCount: number;
  completedCount: number;
  totalDurationSec: number;
  commonFolder: FolderLocation | null;
  distinctFolders: FolderLocation[];
  books: Array<BookSummary & { sequence: string | null; audioCodec?: string | null }>;
  trackedBooks?: TrackedBookSummary[];
}

export type SeriesDiscoveryProvider = 'audible' | 'hardcover';

export interface DiscoverSeriesBook {
  title: string;
  sequence: string | null;
  publishedDate: string | null;
  coverUrl: string | null;
  asin: string | null;
  audibleUrl: string | null;
  isUpcoming: boolean;
  authors: string[];
  narrators: string[];
  source: SeriesDiscoveryProvider;
}

export type DiscoverySuggestionMatchType = 'rule' | 'series' | 'author' | 'genre';

export interface DiscoverSeriesCandidate {
  key: string;
  name: string;
  primaryAuthor: string | null;
  authors: string[];
  narrators: string[];
  description: string | null;
  providers: SeriesDiscoveryProvider[];
  bookCount: number;
  releasedCount: number;
  upcomingCount: number;
  coverUrls: string[];
  books: DiscoverSeriesBook[];
  genres: string[];
  tags: string[];
  existingSeriesId: string | null;
  existingBookCount: number;
  existingTracked: boolean;
  existingTrackedLibraryId: string | null;
  suggestedLibraryId: string | null;
  suggestionReason: string | null;
  suggestionMatchType: DiscoverySuggestionMatchType | null;
}

export interface DiscoverSeriesResponse {
  query: string;
  region: AudibleRegion;
  hasHardcover: boolean;
  candidates: DiscoverSeriesCandidate[];
  providerErrors: Array<{
    provider: SeriesDiscoveryProvider;
    message: string;
  }>;
}

export interface TrackSeriesPayload {
  name: string;
  authorHint?: string | null;
  description?: string | null;
  libraryId?: string | null;
  region?: AudibleRegion;
  discoveredBooks?: DiscoverSeriesBook[];
}

export interface TrackSeriesResponse {
  series: SeriesDetail;
  created: boolean;
  audibleWarning: string | null;
}

export type BookDiscoveryProvider = 'audible' | 'hardcover';
export type TrackedBookSource = 'audible' | 'hardcover' | 'manual';

export interface TrackedBookSummary {
  id: string;
  libraryId: string | null;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  seriesName: string | null;
  seriesSequence: string | null;
  existingSeriesId: string | null;
  description: string | null;
  publishedDate: string | null;
  publishedYear: number | null;
  durationSec: number | null;
  coverUrl: string | null;
  asin: string | null;
  isbn: string | null;
  audibleUrl: string | null;
  region: AudibleRegion;
  source: TrackedBookSource;
  externalId: string | null;
  rating: number | null;
  ratingCount: number | null;
  isUpcoming: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DiscoverBookCandidate {
  key: string;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  seriesName: string | null;
  seriesSequence: string | null;
  description: string | null;
  publishedDate: string | null;
  publishedYear: number | null;
  durationSec: number | null;
  coverUrl: string | null;
  asin: string | null;
  isbn: string | null;
  audibleUrl: string | null;
  region: AudibleRegion;
  source: BookDiscoveryProvider;
  providers: BookDiscoveryProvider[];
  externalId: string | null;
  rating: number | null;
  ratingCount: number | null;
  isUpcoming: boolean;
  genres: string[];
  tags: string[];
  alreadyOwnedBookId: string | null;
  alreadyTrackedBookId: string | null;
  alreadyTrackedBookLibraryId: string | null;
  existingSeriesId: string | null;
  suggestedLibraryId: string | null;
  suggestionReason: string | null;
  suggestionMatchType: DiscoverySuggestionMatchType | null;
}

export interface DiscoverBooksResponse {
  query: string;
  region: AudibleRegion;
  hasHardcover: boolean;
  candidates: DiscoverBookCandidate[];
  providerErrors: Array<{
    provider: BookDiscoveryProvider;
    message: string;
  }>;
}

export interface CreateTrackedBookPayload {
  title: string;
  subtitle?: string | null;
  authors?: string[];
  narrators?: string[];
  seriesName?: string | null;
  seriesSequence?: string | null;
  description?: string | null;
  publishedDate?: string | null;
  publishedYear?: number | null;
  durationSec?: number | null;
  coverUrl?: string | null;
  asin?: string | null;
  isbn?: string | null;
  audibleUrl?: string | null;
  region?: AudibleRegion;
  source?: TrackedBookSource;
  externalId?: string | null;
  rating?: number | null;
  ratingCount?: number | null;
  libraryId?: string | null;
}

export interface CreateTrackedBookResponse {
  book: TrackedBookSummary;
  alreadyTracked: boolean;
}

export interface UpdateTrackedBookPayload {
  title?: string;
  subtitle?: string | null;
  authors?: string[];
  narrators?: string[];
  seriesName?: string | null;
  seriesSequence?: string | null;
  description?: string | null;
  publishedDate?: string | null;
  publishedYear?: number | null;
  durationSec?: number | null;
  coverUrl?: string | null;
  asin?: string | null;
  isbn?: string | null;
  audibleUrl?: string | null;
  region?: AudibleRegion;
  libraryId?: string | null;
}

export interface AudibleMissingBook {
  asin: string;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  sequence: string | null;
  coverUrl: string | null;
  publishedDate: string | null;
  durationSec: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  region: AudibleRegion;
  audibleUrl: string;
}

export interface MissingBookDetailSeriesRef {
  id: string | null;
  name: string;
  sequence: string | null;
  libraryId: string | null;
}

export interface MissingBookDetailAuthorRef {
  id: string | null;
  name: string;
}

export interface MissingBookDetailLibraryRef {
  id: string;
  name: string;
}

export interface MissingBookDetail {
  kind: 'audible' | 'gap';
  asin: string | null;
  isbn: string | null;
  title: string;
  subtitle: string | null;
  authors: MissingBookDetailAuthorRef[];
  narrators: string[];
  series: MissingBookDetailSeriesRef[];
  libraries: MissingBookDetailLibraryRef[];
  description: string | null;
  publisher: string | null;
  language: string | null;
  genres: string[];
  publishedDate: string | null;
  publishedYear: number | null;
  durationSec: number | null;
  coverUrl: string | null;
  rating: number | null;
  ratingCount: number | null;
  region: AudibleRegion;
  audibleUrl: string;
  source: 'audible' | 'gap';
  origin: 'series' | 'author' | 'both' | 'gap';
  isUpcoming: boolean;
  isUnmonitored: boolean;
  unmonitorKey: string;
  trackedBookId: string | null;
  ownedBookId: string | null;
}

export interface MissingBookDetailPreview {
  title: string;
  authorLabel?: string | null;
  narrators?: string[];
  coverUrl?: string | null;
  publishedDate?: string | null;
  publishedYear?: number | null;
  durationSec?: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  asin?: string | null;
  audibleUrl?: string;
  sequence?: string | null;
  seriesId?: string | null;
  seriesName?: string | null;
  source?: 'audible' | 'gap';
  isUpcoming?: boolean;
  isUnmonitored?: boolean;
}

export interface MissingSeriesDetailBook {
  asin: string | null;
  title: string;
  sequence: string | null;
  publishedDate: string | null;
  coverUrl: string | null;
  audibleUrl: string | null;
  isUpcoming: boolean;
  authors: string[];
  narrators: string[];
  ownedBookId: string | null;
  trackedBookId: string | null;
  isUnmonitored: boolean;
  unmonitorKey: string | null;
}

export interface MissingSeriesDetail {
  name: string;
  existingSeriesId: string | null;
  existingSeriesLibraryId: string | null;
  primaryAuthor: string | null;
  authors: MissingBookDetailAuthorRef[];
  narrators: string[];
  description: string | null;
  publisher: string | null;
  genres: string[];
  tags: string[];
  coverUrls: string[];
  bookCount: number;
  releasedCount: number;
  upcomingCount: number;
  region: AudibleRegion;
  books: MissingSeriesDetailBook[];
}

export interface MissingSeriesDetailPreview {
  name: string;
  primaryAuthor?: string | null;
  authors?: string[];
  narrators?: string[];
  description?: string | null;
  publisher?: string | null;
  genres?: string[];
  tags?: string[];
  coverUrls?: string[];
  bookCount?: number;
  releasedCount?: number;
  upcomingCount?: number;
}

export interface SeriesAudibleMissingResponse {
  seriesId: string;
  seriesName: string;
  region: AudibleRegion;
  items: AudibleMissingBook[];
}

export interface AudibleAuthorMissingBook extends AudibleMissingBook {
  seriesName: string | null;
}

export interface AuthorAudibleMissingResponse {
  authorId: string;
  authorName: string;
  region: AudibleRegion;
  checkedAt: string;
  missingCount: number;
  items: AudibleAuthorMissingBook[];
}

export interface AuthorSummary {
  id: string;
  name: string;
  bio: string | null;
  hasBio?: boolean;
  imageUrl: string | null;
  createdAt: string;
  updatedAt: string;
  bookCount: number;
  completedCount: number;
  totalDurationSec: number;
  audibleMissingBooks?: AudibleAuthorMissingBook[] | null;
  previewBooks: PreviewBook[];
}

export interface AuthorSeries {
  id: string;
  name: string;
  bookCount: number;
  completedCount: number;
  totalDurationSec: number;
  books: Array<BookSummary & { sequence: string | null }>;
}

export interface AuthorDetail {
  id: string;
  name: string;
  bio: string | null;
  imageUrl: string | null;
  updatedAt: string;
  bookCount: number;
  completedCount: number;
  totalDurationSec: number;
  audibleMissingCount: number | null;
  audibleCheckedAt: string | null;
  audibleCheckedRegion: string | null;
  audibleMissingBooks: AudibleAuthorMissingBook[] | null;
  books: BookSummary[];
  series: AuthorSeries[];
}

export interface AudnexusAuthorMatch {
  asin: string;
  region: AudibleRegion;
  name: string;
  description: string | null;
  imageUrl: string | null;
}

export interface NarratorSummary {
  id: string;
  name: string;
  bookCount: number;
  totalDurationSec: number;
  previewBooks: PreviewBook[];
}

export interface UnmonitoredMissingBook {
  key: string;
  asin: string | null;
  seriesId: string | null;
  sequence: string | null;
  title: string;
  authorLabel: string | null;
  seriesName: string | null;
  createdAt: string;
}

export interface UnmonitoredMissingBooksResponse {
  items: UnmonitoredMissingBook[];
  keys: string[];
}

export interface NarratorDetail {
  id: string;
  name: string;
  bookCount: number;
  totalDurationSec: number;
  books: BookSummary[];
}

export interface ScanRun {
  id: string;
  libraryId: string | null;
  status: 'running' | 'completed' | 'failed' | 'aborted' | 'cancelled';
  triggeredBy: string | null;
  startedAt: string;
  finishedAt: string | null;
  booksAdded: number;
  booksUpdated: number;
  booksMissing: number;
  tracksScanned: number;
  tracksSkipped: number;
  tracksMoved: number;
  error: string | null;
}

export type ScanPhase =
  | 'discovering'
  | 'scanning'
  | 'finalizing'
  | 'cancelling'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'aborted';

export type ScanBookAction = 'added' | 'updated' | 'missing';

export interface ServerSearchSeriesItem extends SeriesSummary {
  libraryId: string | null;
}

export interface ServerSearchAuthorItem extends AuthorSummary {
  libraryId: string | null;
}

export interface ServerSearchNarratorItem extends NarratorSummary {
  libraryId: string | null;
}

export interface ServerSearchMissingBookItem {
  key: string;
  book: AudibleAuthorMissingBook;
  seriesId: string | null;
  seriesName: string | null;
  authorId: string | null;
  authorName: string | null;
  libraryId: string | null;
  trackedBookId?: string | null;
  isUpcoming: boolean;
}

export interface ServerSearchResponse {
  query: string;
  books: BookSummary[];
  totalBooks: number;
  upcomingBooks: ServerSearchMissingBookItem[];
  totalUpcomingBooks: number;
  missingBooks: ServerSearchMissingBookItem[];
  totalMissingBooks: number;
  series: ServerSearchSeriesItem[];
  totalSeries: number;
  authors: ServerSearchAuthorItem[];
  totalAuthors: number;
  narrators: ServerSearchNarratorItem[];
  totalNarrators: number;
  totalCount: number;
}

export type AudioIdentifyProvider = 'gemini' | 'openai_compatible';

export interface AudioIdentifySettings {
  enabled: boolean;
  provider: AudioIdentifyProvider;
  geminiModel: string;
  openaiBaseUrl: string;
  openaiModel: string;
  introSeconds: number;
  outroSeconds: number;
  autoFallbackInInbox: boolean;
  hasApiKey: boolean;
  configured: boolean;
}

export interface AudioIdentifyResult {
  provider: AudioIdentifyProvider;
  model: string;
  title: string | null;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  series: string | null;
  seriesIndex: string | null;
  publisher: string | null;
  publishedYear: number | null;
  abridged: boolean | null;
  dramatized: boolean | null;
  transcript: string;
  elapsedMs: number;
}
