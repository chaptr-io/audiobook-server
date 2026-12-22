import type { BookSummary } from './library';

export interface UserPermissions {
  canAccessAllLibraries: boolean;
  canDownload: boolean;
  canAccessExplicit: boolean;
  allowedLibraryIds: string[];
}

export type SsoProviderPreset = 'google' | 'pocket_id' | 'authentik' | 'generic';

export interface UserSsoIdentity {
  id: string;
  providerId: string;
  providerSlug: string;
  providerName: string;
  providerPreset: SsoProviderPreset;
  subject: string;
  email: string | null;
  createdAt: string;
  lastLoginAt: string;
}

export interface User {
  id: string;
  username: string;
  email?: string | null;
  hasPassword?: boolean;
  role: 'admin' | 'user';
  isActive?: boolean;
  permissions?: UserPermissions;
  ssoIdentities?: UserSsoIdentity[];
  createdAt: string;
}

export interface CreateAdminUserPayload {
  username: string;
  email?: string | null;
  password?: string;
  role?: 'admin' | 'user';
  canAccessAllLibraries?: boolean;
  allowedLibraryIds?: string[];
  canDownload?: boolean;
  canAccessExplicit?: boolean;
}

export interface UpdateAdminUserPayload {
  email?: string | null;
  password?: string;
  clearPassword?: boolean;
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
  accessToken?: string;
  refreshToken?: string;
  expiresIn: number;
  sessionId: string;
  user: User;
}

export interface SsoProviderPublic {
  id: string;
  slug: string;
  displayName: string;
  preset: SsoProviderPreset;
}

export interface AdminSsoProvider extends SsoProviderPublic {
  enabled: boolean;
  displayOrder: number;
  issuerUrl: string;
  clientId: string;
  hasClientSecret: boolean;
  scopes: string;
  autoRegister: boolean;
  allowedEmails: string[];
  allowedDomains: string[];
  allowedGroups: string[];
  groupsClaim: string;
  callbackUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSsoProviderPayload {
  slug: string;
  displayName: string;
  preset?: SsoProviderPreset;
  enabled?: boolean;
  displayOrder?: number;
  issuerUrl: string;
  clientId: string;
  clientSecret?: string;
  scopes?: string;
  autoRegister?: boolean;
  allowedEmails?: string[];
  allowedDomains?: string[];
  allowedGroups?: string[];
  groupsClaim?: string;
}

export interface UpdateSsoProviderPayload extends Partial<CreateSsoProviderPayload> {
  clearClientSecret?: boolean;
}

export interface DiscoverSsoProviderResponse {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string | null;
  jwksUri: string;
}

export interface AuthStatus {
  registrationOpen: boolean;
  isInitialSetup: boolean;
  localLoginEnabled: boolean;
  ssoProviders: SsoProviderPublic[];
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
  disableLocalLogin: boolean;
  bookHistoryEnabled: boolean;
  bookHistoryStats: BookHistoryStats;
}
