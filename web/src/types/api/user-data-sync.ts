export type UserDataSyncCategory =
  | 'preferences'
  | 'progress'
  | 'listeningSessions'
  | 'bookmarks'
  | 'playbackHistory'
  | 'collections'
  | 'notes';

export type UserDataSyncMode = 'merge' | 'overwrite';
export type UserDataRemoteDirection = 'pull' | 'push';
export type BookMatchMethod = 'fingerprint' | 'path' | 'asin' | 'isbn' | 'titleAuthor';

export interface CategorySyncStats {
  created: number;
  updated: number;
  skipped: number;
  unmatched: number;
}

export interface BookMatchSummary {
  totalSourceBooks: number;
  matchedBooks: number;
  unmatchedBooks: number;
  matchBreakdown: Record<BookMatchMethod, number>;
  unmatchedSamples: Array<{
    title: string;
    author: string | null;
    relativePath: string;
  }>;
}

export interface UserDataExportSnapshot {
  format: 'audiobook-server-user-data';
  version: 1;
  exportedAt: string;
  source: {
    username: string;
  };
  books: Record<string, unknown>;
  preferences?: Record<string, unknown> | null;
  progress?: unknown[];
  listeningSessions?: unknown[];
  bookmarks?: unknown[];
  playbackHistory?: unknown[];
  collections?: unknown[];
  notes?: { content: string; updatedAt: string } | null;
}

export interface UserDataImportResult {
  dryRun: boolean;
  mode: UserDataSyncMode;
  categories: UserDataSyncCategory[];
  bookMatching: BookMatchSummary;
  stats: Record<UserDataSyncCategory, CategorySyncStats>;
}

export interface UserDataImportInput {
  snapshot: UserDataExportSnapshot;
  mode: UserDataSyncMode;
  categories?: UserDataSyncCategory[];
  dryRun?: boolean;
}

export interface RemoteUserDataSyncInput {
  remoteUrl: string;
  username: string;
  password: string;
  direction: UserDataRemoteDirection;
  mode: UserDataSyncMode;
  categories?: UserDataSyncCategory[];
  dryRun?: boolean;
}

export interface RemoteUserDataSyncResponse {
  direction: UserDataRemoteDirection;
  remoteUrl: string;
  remoteUser: {
    username: string;
  };
  result: UserDataImportResult;
}
