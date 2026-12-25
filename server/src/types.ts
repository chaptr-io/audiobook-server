import type { Database } from 'bun:sqlite';
import type { AppConfig } from './config';
import type { AppDatabase } from './db';
import type { FetchLike } from './lib/audible';
import type { DnsLookupFn } from './lib/url-safety';
import type { BatchJobManager } from './services/batch-jobs';
import type { MetadataEmbedder } from './services/embedder';
import type { EventBus } from './services/events';
import type { HardcoverSyncService } from './services/hardcover-sync';
import type { LibraryScanner } from './services/scanner';
import type { TaskScheduler } from './services/scheduler';
import type { UserRemoteSyncService } from './services/user-remote-sync';

export interface EffectiveUserPermissions {
  canAccessAllLibraries: boolean;
  canDownload: boolean;
  canAccessExplicit: boolean;
  allowedLibraryIds: string[] | null;
}

export interface AuthContext {
  userId: string;
  sessionId: string;
  username: string;
  role: 'admin' | 'user';
  permissions: EffectiveUserPermissions;
}

export interface GraceTokenEntry {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
}

export interface AppDependencies {
  config: AppConfig;
  db: AppDatabase;
  sqlite: Database;
  isShuttingDown?: () => boolean;
  shutdownSignal?: AbortSignal;
  scanner: LibraryScanner;
  events: EventBus;
  embedder: MetadataEmbedder;
  batchJobs: BatchJobManager;
  scheduler?: TaskScheduler;
  hardcoverSync?: HardcoverSyncService;
  userRemoteSync?: UserRemoteSyncService;
  refreshGraceCache: Map<string, GraceTokenEntry>;
  fetchFn?: FetchLike;
  dnsLookupFn?: DnsLookupFn;
  onRequestRestart?: () => void;
}

export interface HonoEnv {
  Variables: {
    auth: AuthContext;
  };
}
