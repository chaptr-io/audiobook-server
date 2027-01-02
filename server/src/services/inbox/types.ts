import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import type { Library, LibraryFolder } from '../../db/schema';
import { AUDIO_EXTENSIONS } from '../../lib/audio-formats';
import type { FetchLike } from '../../lib/audible';
import type { MatchMethod } from '../../lib/match-status';
import type { InboxFolderAnomaly } from '../../lib/multi-book-detector';
import { SIDECAR_COVER_EXTENSIONS } from '../../lib/sidecar';

export { AUDIO_EXTENSIONS };
export type { InboxFolderAnomaly };

export const COVER_EXTENSIONS = new Set<string>(SIDECAR_COVER_EXTENSIONS);
export const ALLOWED_INBOX_UPLOAD_EXTENSIONS = new Set([
  '.mp3',
  '.m4b',
  '.m4a',
  '.mp4',
  '.ogg',
  '.opus',
  '.epub',
  '.pdf',
  '.azw3',
  '.mobi',
  '.azw',
  '.fb2',
  '.fbz',
  '.cbz',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.cue',
  '.nfo',
  '.opf',
  '.json',
  '.txt',
]);
export const PREFERRED_COVER_NAMES = ['cover', 'folder', 'front', 'album', 'artwork'];

export class InboxValidationError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 404 | 409 | 507 = 400
  ) {
    super(message);
    this.name = 'InboxValidationError';
  }
}

export interface InboxPathValidation {
  valid: boolean;
  normalizedPath: string | null;
  exists: boolean;
  error: string | null;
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

export type InboxSuggestionMatchType =
  | 'subfolder'
  | 'rule'
  | 'series'
  | 'author'
  | 'genre'
  | 'default';

export type DiscoverySuggestionMatchType = 'rule' | 'series' | 'author' | 'genre';

export interface DiscoveryLibrarySuggestion {
  libraryId: string;
  reason: string;
  matchType: DiscoverySuggestionMatchType;
}

export interface InboxLibrarySuggestion {
  libraryId: string;
  folderId: string;
  reason: string;
  matchType: InboxSuggestionMatchType;
}

export interface InboxConflictTarget {
  kind: 'book' | 'inbox_item';
  bookId: string | null;
  peerItemId: string | null;
  libraryId: string | null;
  libraryName: string | null;
  title: string;
  missing?: boolean;
  relation?: 'same' | 'ancestor' | 'descendant';
  relativePath?: string | null;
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

export interface InboxEmbeddedMetadataSnapshot {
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
  dramatized: boolean;
  hasSidecar: boolean;
}

export type InboxMediaKind = 'audiobook' | 'ebook';
export type InboxImportAction = 'create' | 'attach_ebook' | 'merge_audio';

export interface InboxTargetBookSummary {
  id: string;
  libraryId: string | null;
  libraryName: string | null;
  title: string;
  author: string | null;
  relativePath: string;
  hasAudio: boolean;
  hasEbook: boolean;
}

export interface InboxEbookInfo {
  filename: string;
  sourceRelativePath: string;
  targetFilename: string;
  sizeBytes: number;
}

export interface InboxStagedItem {
  id: string;
  sourceRelativePath: string;
  sourceKind: 'folder' | 'file';
  mediaKind?: InboxMediaKind;
  importAction?: InboxImportAction;
  forceCreateNew?: boolean;
  targetBookId?: string | null;
  targetBookSummary?: InboxTargetBookSummary | null;
  replaceExistingEbook?: boolean;
  ebook?: InboxEbookInfo | null;
  selected: boolean;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  series: string | null;
  seriesIndex: string | null;
  existingSeriesId?: string | null;
  existingSeriesLibraryId?: string | null;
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
  dramatized: boolean;
  durationSec: number;
  sizeBytes: number;
  trackCount: number;
  hasLocalCover: boolean;
  coverUrl: string | null;
  matchStatus: 'matched' | 'low_confidence' | 'unmatched' | 'manual';
  matchConfidence: number | null;
  matchBreakdown: string | null;
  matchedSource: string | null;
  matchedSourceUrl?: string | null;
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
  conflictTarget?: InboxConflictTarget | null;
  potentialConflictTargets?: InboxConflictTarget[];
  warnings: string[];
  duplicate: InboxDuplicateWarning | null;
  folderAnomaly?: InboxFolderAnomaly | null;
  embeddedMetadata?: InboxEmbeddedMetadataSnapshot | null;
  tracks: InboxTrackInfo[];
}

export interface InboxPreviewInput {
  id: string;
  sourceRelativePath: string;
  sourceKind: 'folder' | 'file';
  mediaKind?: InboxMediaKind;
  importAction?: InboxImportAction;
  forceCreateNew?: boolean;
  targetBookId?: string | null;
  replaceExistingEbook?: boolean;
  ebook?: {
    filename: string;
    sourceRelativePath: string;
    targetFilename?: string;
    sizeBytes: number;
  } | null;
  selected?: boolean;
  title: string;
  subtitle?: string | null;
  authors: string[];
  narrators: string[];
  series?: string | null;
  seriesIndex?: string | null;
  publishedYear?: number | null;
  publishedDate?: string | null;
  publisher?: string | null;
  description?: string | null;
  genres?: string[];
  tags?: string[];
  language?: string | null;
  asin?: string | null;
  isbn?: string | null;
  explicit?: boolean;
  abridged?: boolean;
  dramatized?: boolean;
  durationSec?: number;
  sizeBytes?: number;
  hasLocalCover?: boolean;
  coverUrl?: string | null;
  matchStatus?: 'matched' | 'low_confidence' | 'unmatched' | 'manual';
  matchConfidence?: number | null;
  matchBreakdown?: string | null;
  matchedSource?: string | null;
  matchedSourceUrl?: string | null;
  matchedMethod?: MatchMethod | null;
  matchedAt?: string | null;
  audioTranscript?: string | null;
  suggestedLibraryId?: string;
  suggestedFolderId?: string;
  suggestionReason?: string;
  suggestionMatchType?: InboxSuggestionMatchType;
  targetLibraryId: string;
  targetFolderId?: string | null;
  manualTargetRelativePath?: string | null;
  folderAnomaly?: InboxFolderAnomaly | null;
  embeddedMetadata?: InboxEmbeddedMetadataSnapshot | null;
  tracks: Array<{
    filename: string;
    sourceRelativePath: string;
    targetFilename?: string;
    title?: string | null;
    discNumber?: number | null;
    trackNumber?: number | null;
    durationSec: number;
    sizeBytes: number;
  }>;
}

export interface InboxDeps {
  config: AppConfig;
  db: AppDatabase;
  fetchFn?: FetchLike;
}

export interface LibraryLookupContext {
  orderedLibraries: Library[];
  libraryById: Map<string, Library>;
  libraryByNormName: Map<string, Library>;
  foldersByLibraryId: Map<string, LibraryFolder[]>;
  activeBookCountByLibId: Map<string, number>;
  seriesCountsByNorm: Map<string, Map<string, { displayName: string; count: number }>>;
  trackedSeriesLibraryByNorm: Map<string, { libraryId: string; displayName: string }>;
  authorCountsByNorm: Map<string, Map<string, { displayName: string; count: number }>>;
  genreCountsByNorm: Map<string, Map<string, { displayName: string; count: number }>>;
}

export interface SuggestTargetLibraryMetadata {
  sourcePathForSubfolder?: string | null;
  title?: string | null;
  subtitle?: string | null;
  series?: string | null;
  authors: string[];
  narrators?: string[];
  publisher?: string | null;
  genres?: string[];
  tags?: string[];
}

export interface InboxScanProgressUpdate {
  stage: string;
  totalBooks: number;
  completedBooks: number;
  currentTitle?: string | null;
  detail?: string | null;
  percent: number;
}

export interface InboxImportItemProgressUpdate {
  stage: string;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
  bookFraction?: number;
}

export interface InboxCountResult {
  count: number;
  configured: boolean;
  valid: boolean;
}

export interface InboxBookPathListResult {
  inboxPath: string | null;
  configured: boolean;
  valid: boolean;
  bookPaths: string[];
}

export interface InboxUploadTarget {
  normalizedRelativePath: string;
  targetAbsPath: string;
  filename: string;
}

export interface InboxUploadResult {
  relativePath: string;
  filename: string;
  sizeBytes: number;
}

export type InboxDeleteMode = 'recycle_bin' | 'permanent';

export interface InboxDeleteItemInput {
  sourceRelativePath: string;
  sourceKind: 'folder' | 'file';
  title?: string;
  author?: string | null;
  durationSec?: number;
}

export interface InboxDeleteOptions {
  mode?: InboxDeleteMode;
  actorUserId?: string | null;
  trashedBatchId?: string | null;
  trashedBatchLabel?: string | null;
  preValidatedContext?: {
    inboxRoot: string;
    libraryNormNames: Set<string>;
  };
  /** Called in finally if at least one item was deleted before an error or completion. */
  onPartialDeleted?: (deletedPaths: string[]) => void;
}

export interface InboxDeleteResult {
  mode: InboxDeleteMode;
  deletedCount: number;
  deletedPaths: string[];
  recycledIds: string[];
}
