import { AUDIO_EXTENSIONS, getMimeTypeForExt } from '../../lib/audio-formats';
import { SIDECAR_COVER_EXTENSIONS } from '../../lib/sidecar';

export const RECYCLE_BIN_DIR_NAME = '.recycle-bin';

export const SIDECAR_COVER_EXTS = SIDECAR_COVER_EXTENSIONS;

const EXTRA_RECYCLED_INBOX_AUDIO_EXTS = ['.flac', '.aac', '.wav', '.wma'] as const;

export const RECYCLED_INBOX_AUDIO_MIME_TYPES: Record<string, string> = Object.fromEntries(
  [...AUDIO_EXTENSIONS, ...EXTRA_RECYCLED_INBOX_AUDIO_EXTS].map((ext) => [
    ext,
    getMimeTypeForExt(ext),
  ])
);

export type RecycleBinSource = 'library' | 'inbox' | 'version';

export type RecycleBinMediaKind = 'audiobook' | 'ebook';

export interface RecycleBinFilter {
  libraryId?: string;
  source?: RecycleBinSource;
}

export interface RecycleMoveResult {
  trashedCount: number;
  filesMovedCount: number;
  trashedBookIds: string[];
  warnings: string[];
}

export interface RecycleRestoreResult {
  restoredCount: number;
  restoredBookIds: string[];
  conflicts: Array<{ bookId: string; title: string; reason: string }>;
  warnings: string[];
}

export interface RecyclePurgeResult {
  deletedCount: number;
  filesDeletedCount: number;
  deletedBookIds: string[];
  warnings: string[];
}

export interface RecycledBookItem {
  id: string;
  source: RecycleBinSource;
  sourceKind: 'folder' | 'file' | null;
  mediaKind?: RecycleBinMediaKind;
  hasEbook?: boolean;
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
  trashedBatchId: string | null;
  trashedBatchLabel: string | null;
  filesMoved: boolean;
  sizeBytes: number | null;
  expiresAt: string | null;
}

export interface RecycledInboxAudioFile {
  filePath: string;
  mimeType: string;
  filename: string;
  sizeBytes: number;
}
