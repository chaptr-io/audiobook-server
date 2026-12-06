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
  breakdown?: BackupArchiveBreakdown;
}

export interface BackupsListResponse {
  backups: BackupItem[];
  totalSizeBytes: number;
  currentBreakdown?: LiveBackupBreakdown;
}

export interface RestoreBackupResponse {
  stagedManifest: BackupManifest | null;
  safetyBackupFilename: string;
  clearSessions: boolean;
  coverCount: number;
  restarting: boolean;
}
