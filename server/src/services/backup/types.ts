export type BackupTrigger = 'manual' | 'scheduled' | 'pre-restore';

export type BackupDbCategoryId = 'catalog' | 'listening' | 'history' | 'users_settings' | 'other';

export interface BackupDbTableBreakdown {
  name: string;
  sizeBytes: number;
  rowCount: number;
}

export interface BackupDbCategorySummary {
  id: BackupDbCategoryId;
  label: string;
  sizeBytes: number;
  rowCount: number;
}

export interface BackupDbCategoryBreakdown extends BackupDbCategorySummary {
  description: string;
  tables: BackupDbTableBreakdown[];
}

export interface BackupArchiveBreakdown {
  dbSizeBytes: number;
  coversSizeBytes: number;
  coverCount: number;
  manifestSizeBytes: number;
  uncompressedTotalBytes: number;
  compressedTotalBytes: number;
  dbCategories?: BackupDbCategorySummary[];
}

export interface LiveBackupBreakdown {
  database: {
    sizeBytes: number;
    walBytes: number;
    freelistBytes: number;
    categories: BackupDbCategoryBreakdown[];
  };
  covers: {
    count: number;
    sizeBytes: number;
  };
  excluded: {
    coverThumbsCount: number;
    coverThumbsSizeBytes: number;
  };
  estimatedUncompressedWithCoversBytes: number;
  estimatedUncompressedDbOnlyBytes: number;
}

export interface BackupManifest {
  version: 1;
  createdAt: string;
  trigger: BackupTrigger;
  includeCovers: boolean;
  dbSizeBytes: number;
  coverCount: number;
  coversSizeBytes?: number;
  dbBreakdown?: BackupDbCategorySummary[];
  stats: {
    users: number;
    libraries: number;
    books: number;
    tracks: number;
  };
}

export interface BackupItem {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  trigger: BackupTrigger;
  includeCovers: boolean | null;
  manifest: BackupManifest | null;
  breakdown: BackupArchiveBreakdown;
}

export interface BackupProgressUpdate {
  stage: string;
  percent: number;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
}

export class BackupAlreadyRunningError extends Error {
  readonly statusCode = 409;
  constructor(message = 'A backup is already running') {
    super(message);
    this.name = 'BackupAlreadyRunningError';
  }
}

export interface CreateBackupOptions {
  trigger: BackupTrigger;
  includeCovers?: boolean;
  keepCount?: number;
  actorUserId?: string | null;
  actorUsername?: string | null;
  signal?: AbortSignal;
  onProgress?: (update: BackupProgressUpdate) => void;
}

export interface CreateBackupResult {
  backup: BackupItem;
  prunedCount: number;
}

export interface StageRestoreOptions {
  clearSessions?: boolean;
  actorUserId?: string | null;
  actorUsername?: string | null;
  signal?: AbortSignal;
  onProgress?: (update: BackupProgressUpdate) => void;
  /** When true, caller triggers `deps.onRequestRestart?.()` after emitting final SSE state. */
  deferRestart?: boolean;
}

export interface StageRestoreResult {
  stagedManifest: BackupManifest | null;
  safetyBackupFilename: string;
  clearSessions: boolean;
  coverCount: number;
  restarting: boolean;
}

export const BACKUP_FILENAME_RE = /^[a-zA-Z0-9._-]+\.tar\.gz$/;
export const PENDING_RESTORE_DIR_NAME = '.pending-restore';
export const REQUIRED_SCHEMA_TABLES = ['users', 'libraries', 'books', 'tracks'];
export const MAX_RESTORE_ARCHIVE_ENTRIES = 100_000;
export const MAX_RESTORE_UNCOMPRESSED_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB
