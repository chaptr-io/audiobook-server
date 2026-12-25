export type UserDataSyncCategory =
  | 'preferences'
  | 'progress'
  | 'listeningSessions'
  | 'bookmarks'
  | 'playbackHistory'
  | 'collections'
  | 'notes'
  | 'userRatings'
  | 'archivedUserData'
  | 'hardcoverMappings'
  | 'missingAndUpcoming'
  | 'ratings'
  | 'loudness'
  | 'bookMetadata'
  | 'chapters'
  | 'bookCovers'
  | 'authorSeriesProfiles'
  | 'serverConfig';

export type UserDataSyncMode = 'merge' | 'overwrite';
export type UserDataRemoteDirection = 'bidirectional' | 'pull' | 'push';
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
  supportedCategories?: string[];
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
  userRatings?: unknown[];
  archivedUserData?: unknown;
  hardcoverMappings?: unknown;
  missingAndUpcoming?: unknown;
  ratings?: unknown[];
  loudness?: unknown[];
  bookMetadata?: unknown[];
  chapters?: unknown[];
  bookCovers?: unknown[];
  authorSeriesProfiles?: unknown;
  serverConfig?: unknown;
}

export interface UserDataSyncChangeItem {
  category: UserDataSyncCategory;
  action: 'created' | 'updated';
  label: string;
  detail?: string;
  bookId?: string;
}

export interface NeededBookCoverTransfer {
  sourceBookKey: string;
  targetBookId: string;
  expectedHash: string;
  expectedMtimeMs: number;
  expectedMime: string | null;
  expectedCoverUpdatedAt?: string | null;
}

export interface NeededAuthorImageTransfer {
  sourceAuthorId: string;
  authorNameLower: string;
  targetAuthorId: string;
  expectedHash: string;
  expectedMtimeMs: number;
}

export interface UserDataImportResult {
  dryRun: boolean;
  mode: UserDataSyncMode;
  categories: UserDataSyncCategory[];
  bookMatching: BookMatchSummary;
  stats: Record<UserDataSyncCategory, CategorySyncStats>;
  changes?: UserDataSyncChangeItem[];
  totalChangeItems?: number;
  neededBookCovers?: NeededBookCoverTransfer[];
  neededAuthorImages?: NeededAuthorImageTransfer[];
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
  pullResult?: UserDataImportResult;
  pushResult?: UserDataImportResult;
  result: UserDataImportResult;
}

export interface UserAutoSyncSettings {
  connected: boolean;
  remoteUrl: string | null;
  remoteUsername: string | null;
  direction: UserDataRemoteDirection;
  categories: UserDataSyncCategory[];
  autoSyncEnabled: boolean;
  intervalMinutes: number;
  nextSyncAt: string | null;
  lastSyncedAt: string | null;
  lastStatus: 'completed' | 'up_to_date' | 'failed' | null;
  lastSummary: string | null;
  lastError: string | null;
  isRunning: boolean;
}

export interface ConnectAutoSyncInput {
  remoteUrl: string;
  username: string;
  password: string;
  direction?: UserDataRemoteDirection;
  categories?: UserDataSyncCategory[];
  autoSyncEnabled?: boolean;
  intervalMinutes?: number;
}

export interface UpdateAutoSyncInput {
  direction?: UserDataRemoteDirection;
  categories?: UserDataSyncCategory[];
  autoSyncEnabled?: boolean;
  intervalMinutes?: number;
}

export interface RunAutoSyncInput {
  dryRun?: boolean;
  direction?: UserDataRemoteDirection;
  categories?: UserDataSyncCategory[];
}

export interface RunAutoSyncResponse extends RemoteUserDataSyncResponse {
  settings: UserAutoSyncSettings;
}
