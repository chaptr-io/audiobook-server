import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import type { UserHardcoverSettingsRow } from '../db/schema';
import type { FetchLike } from '../lib/audible';
import {
  HardcoverApiError,
  type HardcoverBookCandidate,
  type HardcoverClient,
} from '../lib/hardcover';
import { getSharedHardcoverClient } from '../lib/hardcover-pool';
import {
  decryptSettingsToken,
  getAnyAdminHardcoverToken,
  getSerializedSettings,
  getSettingsRow,
  getUserHardcoverToken,
  getUserSyncConfigFromDb,
  type SerializedHardcoverSettings,
  testHardcoverConnection,
  updateHardcoverSettings,
} from './hardcover/auth-settings';
import {
  syncBookRatingToHardcover as runSyncBookRatingToHardcover,
  syncHardcoverBook,
} from './hardcover/library-sync';
import {
  getBookMapping as getBookMappingRow,
  getBookMappingsForBooks as getBookMappingsForBooksMap,
  isHardcoverSyncUpToDate,
  searchHardcoverBooksForUser,
  type SerializedHardcoverBookMapping,
  type SyncBookResult,
  unlinkBookMapping,
  upsertManualMatchRow,
} from './hardcover/mapping';
import {
  type AutoSyncStateEntry,
  clearPendingTimersForUser as clearUserTimers,
  type HardcoverBulkProgressUpdate,
  type PendingSyncTimerEntry,
  type ProgressSyncSnapshot,
  scheduleDebouncedProgressSync,
  syncAllBooksForUser as runSyncAllBooksForUser,
} from './hardcover/progress-sync';

export {
  getAnyAdminHardcoverToken,
  getUserHardcoverToken,
  isHardcoverSyncUpToDate,
  type HardcoverBulkProgressUpdate,
  type ProgressSyncSnapshot,
  type SerializedHardcoverBookMapping,
  type SerializedHardcoverSettings,
  type SyncBookResult,
};

export class HardcoverSyncService {
  private readonly clients = new Map<string, { tokenHash: string; client: HardcoverClient }>();
  private readonly pendingTimers = new Map<string, PendingSyncTimerEntry>();
  private readonly lastAutoSyncState = new Map<string, AutoSyncStateEntry>();
  private readonly bookLocks = new Map<string, Promise<unknown>>();
  private shuttingDown = false;

  constructor(
    private readonly config: AppConfig,
    private readonly db: AppDatabase,
    private readonly getFetchFn: () => FetchLike = () => fetch
  ) {}

  async shutdown(timeoutMs = 8_000): Promise<void> {
    this.shuttingDown = true;
    for (const entry of this.pendingTimers.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingTimers.clear();
    this.clients.clear();
    const active = Array.from(this.bookLocks.values());
    if (active.length > 0) {
      await Promise.race([
        Promise.allSettled(active),
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, timeoutMs);
          t.unref?.();
        }),
      ]);
    }
  }

  private clearPendingTimersForUser(userId: string): void {
    clearUserTimers(this.pendingTimers, userId);
  }

  private withBookLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.bookLocks.get(key) ?? Promise.resolve();
    const run = prev.then(
      () => {
        if (this.shuttingDown) {
          throw new Error('Server is shutting down');
        }
        return fn();
      },
      () => {
        if (this.shuttingDown) {
          throw new Error('Server is shutting down');
        }
        return fn();
      }
    );
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    this.bookLocks.set(key, tail);
    void tail.finally(() => {
      if (this.bookLocks.get(key) === tail) {
        this.bookLocks.delete(key);
      }
    });
    return run;
  }

  private createClientForToken(token: string): HardcoverClient {
    return getSharedHardcoverClient(token, this.getFetchFn(), {
      isTest: this.config.NODE_ENV === 'test',
    });
  }

  private getClientForUser(userId: string): {
    client: HardcoverClient;
    settings: UserHardcoverSettingsRow;
  } | null {
    const settings = getSettingsRow(this.db, userId);
    const token = decryptSettingsToken(this.config, settings);
    if (!settings || !token) return null;

    const cached = this.clients.get(userId);
    if (cached && cached.tokenHash === settings.encryptedToken) {
      return { client: cached.client, settings };
    }
    const client = this.createClientForToken(token);
    this.clients.set(userId, { tokenHash: settings.encryptedToken!, client });
    return { client, settings };
  }

  getUserSyncConfig(userId: string): {
    hasToken: boolean;
    enabled: boolean;
    syncReviews: boolean;
    minProgressPercent: number;
  } {
    return getUserSyncConfigFromDb(this.db, this.config, userId);
  }

  getSettings(userId: string): SerializedHardcoverSettings {
    return getSerializedSettings(this.db, this.config, userId);
  }

  async testConnection(
    userId: string,
    rawToken?: string | null
  ): Promise<{ ok: boolean; user?: { id: number; username: string }; error?: string }> {
    return testHardcoverConnection(
      this.config,
      this.db,
      (token) => this.createClientForToken(token),
      userId,
      rawToken
    );
  }

  async updateSettings(
    userId: string,
    patch: {
      token?: string | null;
      clearToken?: boolean;
      enabled?: boolean;
      autoSync?: boolean;
      syncReviews?: boolean;
      minProgressPercent?: number;
      minMatchConfidence?: number;
    }
  ): Promise<SerializedHardcoverSettings> {
    return updateHardcoverSettings(
      {
        config: this.config,
        db: this.db,
        createClientForToken: (token) => this.createClientForToken(token),
        setClientForUser: (uid, tokenHash, client) => this.clients.set(uid, { tokenHash, client }),
        deleteClientForUser: (uid) => this.clients.delete(uid),
        clearPendingTimersForUser: (uid) => this.clearPendingTimersForUser(uid),
      },
      userId,
      patch
    );
  }

  getBookMapping(userId: string, bookId: string): SerializedHardcoverBookMapping | null {
    return getBookMappingRow(this.db, userId, bookId);
  }

  getBookMappingsForBooks(
    userId: string,
    bookIds: string[]
  ): Map<string, SerializedHardcoverBookMapping> {
    return getBookMappingsForBooksMap(this.db, userId, bookIds);
  }

  async searchBooksForUser(
    userId: string,
    query: string,
    limit = 8,
    signal?: AbortSignal
  ): Promise<HardcoverBookCandidate[]> {
    const resolved = this.getClientForUser(userId);
    if (!resolved) {
      throw new HardcoverApiError('Hardcover is not connected for this user', {
        isAuthError: true,
      });
    }
    return searchHardcoverBooksForUser(resolved.client, query, limit, signal);
  }

  async setManualMatch(
    userId: string,
    bookId: string,
    input: {
      hardcoverBookId: number;
      hardcoverEditionId?: number | null;
      hardcoverSlug?: string | null;
      hardcoverTitle?: string | null;
      editionAudioSeconds?: number | null;
      editionPages?: number | null;
      syncNow?: boolean;
    }
  ): Promise<{ mapping: SerializedHardcoverBookMapping | null; syncResult?: SyncBookResult }> {
    await this.withBookLock(`${userId}:${bookId}`, async () => {
      upsertManualMatchRow(this.db, userId, bookId, input);
    });

    if (input.syncNow) {
      const syncResult = await this.syncBook(userId, bookId, { force: true });
      const updated = this.getBookMapping(userId, bookId);
      return { mapping: updated, syncResult };
    }

    return { mapping: this.getBookMapping(userId, bookId) };
  }

  unlinkBook(userId: string, bookId: string): boolean {
    return unlinkBookMapping(this.db, userId, bookId);
  }

  scheduleProgressSync(userId: string, bookId: string, snapshot: ProgressSyncSnapshot): void {
    scheduleDebouncedProgressSync(
      {
        config: this.config,
        db: this.db,
        pendingTimers: this.pendingTimers,
        lastAutoSyncState: this.lastAutoSyncState,
        syncBook: (uid, bid, opts) => this.syncBook(uid, bid, opts),
      },
      userId,
      bookId,
      snapshot
    );
  }

  async syncBook(
    userId: string,
    bookId: string,
    opts?: {
      force?: boolean;
      skipIfUnchanged?: boolean;
      signal?: AbortSignal;
      trackOffsetSec?: number;
      onStage?: (stage: string) => void;
    }
  ): Promise<SyncBookResult> {
    return syncHardcoverBook(
      {
        db: this.db,
        getClientForUser: (uid) => this.getClientForUser(uid),
        withBookLock: (key, fn) => this.withBookLock(key, fn),
      },
      userId,
      bookId,
      opts
    );
  }

  async syncAllBooksForUser(
    userId: string,
    opts?: {
      force?: boolean;
      signal?: AbortSignal;
      onProgress?: (update: HardcoverBulkProgressUpdate) => void;
    }
  ): Promise<{
    totalBooks: number;
    succeededCount: number;
    skippedCount: number;
    failedCount: number;
    cancelled: boolean;
  }> {
    return runSyncAllBooksForUser(
      {
        db: this.db,
        getClientForUser: (uid) => this.getClientForUser(uid),
        syncBook: (uid, bid, syncOpts) => this.syncBook(uid, bid, syncOpts),
      },
      userId,
      opts
    );
  }

  async syncBookRatingToHardcover(
    userId: string,
    bookId: string,
    patch: { rating?: number | null; review?: string | null }
  ): Promise<void> {
    return runSyncBookRatingToHardcover(
      {
        db: this.db,
        getClientForUser: (uid) => this.getClientForUser(uid),
        withBookLock: (key, fn) => this.withBookLock(key, fn),
      },
      userId,
      bookId,
      patch
    );
  }
}
