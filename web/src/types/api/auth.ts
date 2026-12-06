import type { BookSummary } from './library';

export interface UserPermissions {
  canAccessAllLibraries: boolean;
  canDownload: boolean;
  canAccessExplicit: boolean;
  allowedLibraryIds: string[];
}

export interface User {
  id: string;
  username: string;
  role: 'admin' | 'user';
  isActive?: boolean;
  permissions?: UserPermissions;
  createdAt: string;
}

export interface UpdateAdminUserPayload {
  role?: 'admin' | 'user';
  isActive?: boolean;
  canAccessAllLibraries?: boolean;
  allowedLibraryIds?: string[];
  canDownload?: boolean;
  canAccessExplicit?: boolean;
}

export interface Session {
  id: string;
  deviceName: string | null;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  sessionId: string;
  user: User;
}

export interface AuthStatus {
  registrationOpen: boolean;
  isInitialSetup: boolean;
}

export interface BookHistoryStats {
  totalEntries: number;
  booksWithHistory: number;
}

export interface BookHistoryChange {
  field: string;
  before: unknown;
  after: unknown;
  revertible: boolean;
}

export interface BookHistoryEntry {
  id: string;
  bookId: string;
  action: string;
  source: string;
  summary: string;
  changes: BookHistoryChange[];
  actorUserId: string | null;
  actorUsername: string | null;
  scanRunId?: string | null;
  createdAt: string;
}

export interface BookHistoryResponse {
  enabled: boolean;
  entries: BookHistoryEntry[];
  total: number;
  limit: number;
  offset: number;
}

export interface RevertBookHistoryResponse {
  book: BookSummary;
  revertedFields: string[];
  sidecarWritten: boolean;
}

export interface InboxHistoryEntry {
  id: string;
  action: 'imported' | 'failed' | 'uploaded';
  sourcePath: string;
  title: string;
  author: string | null;
  bookId: string | null;
  libraryId: string | null;
  libraryName: string | null;
  audibleMatched: boolean;
  actorUserId: string | null;
  actorUsername: string | null;
  error: string | null;
  createdAt: string;
}

export interface InboxHistoryResponse {
  entries: InboxHistoryEntry[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminSettings {
  allowRegistration: boolean;
  bookHistoryEnabled: boolean;
  bookHistoryStats: BookHistoryStats;
}

