import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  books,
  listeningSessions,
  progress,
  readingProgress,
  type UserHardcoverBookRow,
  type UserHardcoverSettingsRow,
  userBookRatings,
  userHardcoverBooks,
  userHardcoverSettings,
  users,
} from '../db/schema';
import type { FetchLike } from '../lib/audible';
import { decryptSecret, encryptSecret, generateId } from '../lib/crypto';
import { getSharedHardcoverClient, invalidateSharedHardcoverClient } from '../lib/hardcover-pool';
import {
  buildHardcoverAutoMatchQueries,
  computeHardcoverProgressPayload,
  HARDCOVER_STATUS,
  HardcoverApiError,
  type HardcoverBookCandidate,
  HardcoverClient,
  type HardcoverEdition,
  type HardcoverStatusId,
  isAudioEdition,
  isHardcoverBookNotFoundError,
  normalizeHardcoverSearchQuery,
  normalizeHardcoverToken,
  normalizeIdentifier,
  pickBestEdition,
  scoreBookMatch,
} from '../lib/hardcover';
import {
  canAccessBook,
  loadUserAllowedLibraryIds,
  resolveEffectivePermissions,
} from '../lib/permissions';
import {
  computeProgressTrackOffsets,
  computeSingleProgressTrackOffset,
} from '../lib/progress-offset';
import type { AuthContext } from '../types';
import { recordActivity } from './activity-log';
import { buildItemDetails, formatBatchDuration } from './batch/result-details';
import type { BatchJobItemResult } from './events';

const HARDCOVER_TOKEN_PURPOSE = 'hardcover-token';

export function getUserHardcoverToken(
  db: AppDatabase,
  config: AppConfig,
  userId: string | null | undefined
): string | null {
  if (!userId) return null;
  const row = db
    .select()
    .from(userHardcoverSettings)
    .where(eq(userHardcoverSettings.userId, userId))
    .get();
  if (!row?.encryptedToken) return null;
  try {
    return decryptSecret(row.encryptedToken, config.JWT_SECRET, HARDCOVER_TOKEN_PURPOSE);
  } catch {
    return null;
  }
}

export function getAnyAdminHardcoverToken(db: AppDatabase, config: AppConfig): string | null {
  const rows = db
    .select({
      encryptedToken: userHardcoverSettings.encryptedToken,
    })
    .from(userHardcoverSettings)
    .innerJoin(users, eq(userHardcoverSettings.userId, users.id))
    .where(eq(users.role, 'admin'))
    .all();

  for (const row of rows) {
    if (!row.encryptedToken) continue;
    try {
      const token = decryptSecret(row.encryptedToken, config.JWT_SECRET, HARDCOVER_TOKEN_PURPOSE);
      if (token.trim()) return token;
    } catch {
      // Try next admin token if decryption fails
    }
  }
  return null;
}
const AUTO_SYNC_THROTTLE_MS = 2 * 60 * 1000; // 2 minutes
const AUTO_SYNC_DEBOUNCE_MS = 4_000; // 4 seconds
const AUTO_SYNC_DELTA_PERCENT = 5;
const DEFAULT_MIN_PROGRESS_PERCENT = 5;
const DEFAULT_MIN_MATCH_CONFIDENCE = 0.85;
const SYNC_UNCHANGED_TOLERANCE_SEC = 15;

export function isHardcoverSyncUpToDate(
  mapping: Pick<
    UserHardcoverBookRow,
    'lastSyncedAt' | 'lastError' | 'lastSyncedPositionSec' | 'lastSyncedFinished'
  > &
    Partial<Pick<UserHardcoverBookRow, 'lastSyncedRating' | 'lastSyncedReview'>>,
  current: {
    overallPositionSec: number;
    isFinished: boolean;
    rating?: number | null;
    review?: string | null;
    syncReviews?: boolean;
  }
): boolean {
  if (!mapping.lastSyncedAt || mapping.lastError) {
    return false;
  }
  if (
    current.rating !== undefined &&
    (current.rating ?? null) !== (mapping.lastSyncedRating ?? null)
  ) {
    return false;
  }
  if (
    current.syncReviews &&
    current.review !== undefined &&
    (current.review ?? null) !== (mapping.lastSyncedReview ?? null)
  ) {
    return false;
  }
  if (current.isFinished && mapping.lastSyncedFinished) {
    return true;
  }
  if (current.isFinished !== mapping.lastSyncedFinished) {
    return false;
  }
  if (mapping.lastSyncedPositionSec === null) {
    return false;
  }
  return (
    Math.abs(current.overallPositionSec - mapping.lastSyncedPositionSec) <
    SYNC_UNCHANGED_TOLERANCE_SEC
  );
}

export interface SerializedHardcoverSettings {
  hasToken: boolean;
  hardcoverUserId: number | null;
  hardcoverUsername: string | null;
  enabled: boolean;
  autoSync: boolean;
  syncReviews: boolean;
  minProgressPercent: number;
  minMatchConfidence: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  matchedBooksCount: number;
  syncedBooksCount: number;
}

export interface SerializedHardcoverBookMapping {
  bookId: string;
  hardcoverBookId: number;
  hardcoverEditionId: number | null;
  hardcoverSlug: string | null;
  hardcoverTitle: string | null;
  hardcoverUrl: string;
  matchMethod: string;
  editionAudioSeconds: number | null;
  editionPages: number | null;
  lastSyncedPositionSec: number | null;
  lastSyncedFinished: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface SyncBookResult {
  status: 'succeeded' | 'skipped' | 'failed';
  message: string;
  mapping: SerializedHardcoverBookMapping | null;
  isAuthError?: boolean;
}

export interface ProgressSyncSnapshot {
  overallPositionSec: number;
  isFinished: boolean;
  finishedAt: string | null;
  wasFinished: boolean;
  durationSec?: number | null;
}

export interface HardcoverBulkProgressUpdate {
  completedBooks: number;
  totalBooks: number;
  succeededCount: number;
  skippedCount: number;
  failedCount: number;
  currentBookId: string | null;
  currentBookTitle: string | null;
  stage: string;
  itemResult?: BatchJobItemResult;
}

function buildHardcoverUrl(slug: string | null, bookId: number): string {
  return slug ? `https://hardcover.app/books/${slug}` : `https://hardcover.app/books/${bookId}`;
}

export function serializeHardcoverMapping(
  row: UserHardcoverBookRow
): SerializedHardcoverBookMapping {
  return {
    bookId: row.bookId,
    hardcoverBookId: row.hardcoverBookId,
    hardcoverEditionId: row.hardcoverEditionId,
    hardcoverSlug: row.hardcoverSlug,
    hardcoverTitle: row.hardcoverTitle,
    hardcoverUrl: buildHardcoverUrl(row.hardcoverSlug, row.hardcoverBookId),
    matchMethod: row.matchMethod,
    editionAudioSeconds: row.editionAudioSeconds,
    editionPages: row.editionPages,
    lastSyncedPositionSec: row.lastSyncedPositionSec,
    lastSyncedFinished: row.lastSyncedFinished,
    lastSyncedAt: row.lastSyncedAt,
    lastError: row.lastError,
  };
}

export class HardcoverSyncService {
  private readonly clients = new Map<string, { tokenHash: string; client: HardcoverClient }>();
  private readonly pendingTimers = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; force: boolean }
  >();
  private readonly lastAutoSyncState = new Map<string, { atMs: number; percent: number }>();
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
    const prefix = `${userId}:`;
    for (const [key, entry] of this.pendingTimers) {
      if (key.startsWith(prefix)) {
        clearTimeout(entry.timer);
        this.pendingTimers.delete(key);
      }
    }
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

  private hasUndecryptableToken(row: UserHardcoverSettingsRow | null): boolean {
    return Boolean(row?.encryptedToken) && this.getDecryptedToken(row) === null;
  }

  private getSettingsRow(userId: string): UserHardcoverSettingsRow | null {
    return (
      this.db
        .select()
        .from(userHardcoverSettings)
        .where(eq(userHardcoverSettings.userId, userId))
        .get() ?? null
    );
  }

  private getDecryptedToken(row: UserHardcoverSettingsRow | null): string | null {
    if (!row?.encryptedToken) return null;
    try {
      return decryptSecret(row.encryptedToken, this.config.JWT_SECRET, HARDCOVER_TOKEN_PURPOSE);
    } catch {
      return null;
    }
  }

  private loadUserAuthContext(userId: string): AuthContext | null {
    const user = this.db
      .select({
        id: users.id,
        username: users.username,
        role: users.role,
        canAccessAllLibraries: users.canAccessAllLibraries,
        canDownload: users.canDownload,
        canAccessExplicit: users.canAccessExplicit,
      })
      .from(users)
      .where(eq(users.id, userId))
      .get();
    if (!user) return null;
    const allowedLibraryIds = loadUserAllowedLibraryIds(this.db, userId);
    return {
      userId: user.id,
      username: user.username,
      role: user.role,
      permissions: resolveEffectivePermissions(user, allowedLibraryIds),
      sessionId: '',
    };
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
    const settings = this.getSettingsRow(userId);
    const token = this.getDecryptedToken(settings);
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
    const row = this.getSettingsRow(userId);
    const hasToken = Boolean(this.getDecryptedToken(row));
    return {
      hasToken,
      enabled: Boolean(row?.enabled && hasToken),
      syncReviews: Boolean(row?.syncReviews),
      minProgressPercent: row?.minProgressPercent ?? DEFAULT_MIN_PROGRESS_PERCENT,
    };
  }

  getSettings(userId: string): SerializedHardcoverSettings {
    const row = this.getSettingsRow(userId);
    const undecryptable = this.hasUndecryptableToken(row);
    const hasToken = Boolean(row?.encryptedToken) && !undecryptable;
    const counts = this.db
      .select({
        matchedBooksCount: sql<number>`count(*)`,
        syncedBooksCount: sql<number>`coalesce(sum(case when ${userHardcoverBooks.lastSyncedAt} is not null then 1 else 0 end), 0)`,
      })
      .from(userHardcoverBooks)
      .where(eq(userHardcoverBooks.userId, userId))
      .get();

    const matchedBooksCount = Number(counts?.matchedBooksCount ?? 0);
    const syncedBooksCount = Number(counts?.syncedBooksCount ?? 0);

    return {
      hasToken,
      hardcoverUserId: row?.hardcoverUserId ?? null,
      hardcoverUsername: row?.hardcoverUsername ?? null,
      enabled: Boolean(row?.enabled),
      autoSync: row ? Boolean(row.autoSync) : true,
      syncReviews: Boolean(row?.syncReviews),
      minProgressPercent: row?.minProgressPercent ?? DEFAULT_MIN_PROGRESS_PERCENT,
      minMatchConfidence: row?.minMatchConfidence ?? DEFAULT_MIN_MATCH_CONFIDENCE,
      lastSyncedAt: row?.lastSyncedAt ?? null,
      lastError: undecryptable
        ? row?.lastError ||
          'Saved Hardcover API token could not be decrypted. Please reconnect your token.'
        : (row?.lastError ?? null),
      matchedBooksCount,
      syncedBooksCount,
    };
  }

  async testConnection(
    userId: string,
    rawToken?: string | null
  ): Promise<{ ok: boolean; user?: { id: number; username: string }; error?: string }> {
    try {
      const token =
        rawToken && rawToken.trim().length > 0
          ? normalizeHardcoverToken(rawToken)
          : this.getDecryptedToken(this.getSettingsRow(userId));

      if (!token) {
        return { ok: false, error: 'No Hardcover API token provided or saved' };
      }

      const client = this.createClientForToken(token);
      const me = await client.getMe();
      return { ok: true, user: me };
    } catch (err) {
      const msg = err instanceof HardcoverApiError ? err.message : 'Failed to connect to Hardcover';
      return { ok: false, error: msg };
    }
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
    const nowIso = new Date().toISOString();
    const existing = this.getSettingsRow(userId);

    let nextEncryptedToken = existing?.encryptedToken ?? null;
    let nextHardcoverUserId = existing?.hardcoverUserId ?? null;
    let nextHardcoverUsername = existing?.hardcoverUsername ?? null;
    let nextLastError = existing?.lastError ?? null;
    let shouldResetRemoteMappings = false;

    if (patch.clearToken) {
      nextEncryptedToken = null;
      nextHardcoverUserId = null;
      nextHardcoverUsername = null;
      nextLastError = null;
      shouldResetRemoteMappings = true;
      const prevToken = this.getDecryptedToken(existing);
      if (prevToken) invalidateSharedHardcoverClient(prevToken);
      this.clients.delete(userId);
    } else if (typeof patch.token === 'string' && patch.token.trim().length > 0) {
      const normalized = normalizeHardcoverToken(patch.token);
      const client = this.createClientForToken(normalized);
      const me = await client.getMe();
      if (existing?.hardcoverUserId != null && me.id !== existing.hardcoverUserId) {
        shouldResetRemoteMappings = true;
      }
      nextEncryptedToken = encryptSecret(
        normalized,
        this.config.JWT_SECRET,
        HARDCOVER_TOKEN_PURPOSE
      );
      nextHardcoverUserId = me.id;
      nextHardcoverUsername = me.username;
      nextLastError = null;
      this.clients.set(userId, { tokenHash: nextEncryptedToken, client });
    }

    const nextEnabled = patch.clearToken
      ? false
      : patch.enabled !== undefined
        ? patch.enabled
        : existing
          ? existing.enabled
          : Boolean(nextEncryptedToken);
    const nextAutoSync =
      patch.autoSync !== undefined ? patch.autoSync : existing ? existing.autoSync : true;
    const nextSyncReviews =
      patch.syncReviews !== undefined ? patch.syncReviews : existing ? existing.syncReviews : false;
    const nextMinProgress =
      patch.minProgressPercent !== undefined
        ? Math.max(0, Math.min(100, patch.minProgressPercent))
        : (existing?.minProgressPercent ?? DEFAULT_MIN_PROGRESS_PERCENT);
    const nextMinMatchConfidence =
      patch.minMatchConfidence !== undefined
        ? Math.max(0, Math.min(1, patch.minMatchConfidence))
        : (existing?.minMatchConfidence ?? DEFAULT_MIN_MATCH_CONFIDENCE);

    this.db.transaction((tx) => {
      if (shouldResetRemoteMappings) {
        tx.update(userHardcoverBooks)
          .set({
            hardcoverUserBookId: null,
            hardcoverReadId: null,
            lastSyncedAt: null,
            lastSyncedPositionSec: null,
            lastSyncedFinished: false,
            lastSyncedRating: null,
            lastSyncedReview: null,
            lastError: null,
            updatedAt: nowIso,
          })
          .where(eq(userHardcoverBooks.userId, userId))
          .run();
      }
      if (existing) {
        tx.update(userHardcoverSettings)
          .set({
            encryptedToken: nextEncryptedToken,
            hardcoverUserId: nextHardcoverUserId,
            hardcoverUsername: nextHardcoverUsername,
            enabled: nextEnabled,
            autoSync: nextAutoSync,
            syncReviews: nextSyncReviews,
            minProgressPercent: nextMinProgress,
            minMatchConfidence: nextMinMatchConfidence,
            lastError: nextLastError,
            updatedAt: nowIso,
          })
          .where(eq(userHardcoverSettings.userId, userId))
          .run();
      } else {
        tx.insert(userHardcoverSettings)
          .values({
            userId,
            encryptedToken: nextEncryptedToken,
            hardcoverUserId: nextHardcoverUserId,
            hardcoverUsername: nextHardcoverUsername,
            enabled: nextEnabled,
            autoSync: nextAutoSync,
            syncReviews: nextSyncReviews,
            minProgressPercent: nextMinProgress,
            minMatchConfidence: nextMinMatchConfidence,
            lastSyncedAt: null,
            lastError: nextLastError,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run();
      }
    });

    if (patch.clearToken || !nextEnabled || !nextAutoSync) {
      this.clearPendingTimersForUser(userId);
    }

    return this.getSettings(userId);
  }

  getBookMapping(userId: string, bookId: string): SerializedHardcoverBookMapping | null {
    const row = this.db
      .select()
      .from(userHardcoverBooks)
      .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId)))
      .get();
    return row ? serializeHardcoverMapping(row) : null;
  }

  getBookMappingsForBooks(
    userId: string,
    bookIds: string[]
  ): Map<string, SerializedHardcoverBookMapping> {
    const map = new Map<string, SerializedHardcoverBookMapping>();
    if (bookIds.length === 0) return map;
    const rows = this.db
      .select()
      .from(userHardcoverBooks)
      .where(
        and(eq(userHardcoverBooks.userId, userId), inArray(userHardcoverBooks.bookId, bookIds))
      )
      .all();
    for (const row of rows) {
      map.set(row.bookId, serializeHardcoverMapping(row));
    }
    return map;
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
    const trimmed = query.trim();
    const normalized = normalizeHardcoverSearchQuery(trimmed);
    const results = await resolved.client.searchBooks(normalized, limit, signal);
    if (results.length > 0 || normalized === trimmed || signal?.aborted) {
      return results;
    }
    return resolved.client.searchBooks(trimmed, limit, signal);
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
      const nowIso = new Date().toISOString();
      const existing = this.db
        .select()
        .from(userHardcoverBooks)
        .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId)))
        .get();

      const changedBook = Boolean(existing && existing.hardcoverBookId !== input.hardcoverBookId);
      const changedEdition = Boolean(
        existing && existing.hardcoverEditionId !== (input.hardcoverEditionId ?? null)
      );
      const resetSyncState = changedBook || changedEdition;

      const nextSlug = changedBook
        ? (input.hardcoverSlug ?? null)
        : (input.hardcoverSlug ?? existing?.hardcoverSlug ?? null);
      const nextTitle = changedBook
        ? (input.hardcoverTitle ?? null)
        : (input.hardcoverTitle ?? existing?.hardcoverTitle ?? null);

      if (existing) {
        this.db
          .update(userHardcoverBooks)
          .set({
            hardcoverBookId: input.hardcoverBookId,
            hardcoverEditionId: input.hardcoverEditionId ?? null,
            hardcoverSlug: nextSlug,
            hardcoverTitle: nextTitle,
            hardcoverUserBookId: changedBook ? null : existing.hardcoverUserBookId,
            hardcoverReadId: changedBook ? null : existing.hardcoverReadId,
            matchMethod: 'manual',
            editionAudioSeconds: input.editionAudioSeconds ?? null,
            editionPages: input.editionPages ?? null,
            lastSyncedPositionSec: resetSyncState ? null : existing.lastSyncedPositionSec,
            lastSyncedFinished: resetSyncState ? false : existing.lastSyncedFinished,
            lastSyncedRating: resetSyncState ? null : existing.lastSyncedRating,
            lastSyncedReview: resetSyncState ? null : existing.lastSyncedReview,
            lastSyncedAt: resetSyncState ? null : existing.lastSyncedAt,
            lastError: null,
            updatedAt: nowIso,
          })
          .where(eq(userHardcoverBooks.id, existing.id))
          .run();
      } else {
        this.db
          .insert(userHardcoverBooks)
          .values({
            id: generateId(),
            userId,
            bookId,
            hardcoverBookId: input.hardcoverBookId,
            hardcoverEditionId: input.hardcoverEditionId ?? null,
            hardcoverSlug: input.hardcoverSlug ?? null,
            hardcoverTitle: input.hardcoverTitle ?? null,
            hardcoverUserBookId: null,
            hardcoverReadId: null,
            matchMethod: 'manual',
            editionAudioSeconds: input.editionAudioSeconds ?? null,
            editionPages: input.editionPages ?? null,
            lastSyncedPositionSec: null,
            lastSyncedFinished: false,
            lastSyncedAt: null,
            lastError: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .onConflictDoNothing()
          .run();
      }
    });

    if (input.syncNow) {
      const syncResult = await this.syncBook(userId, bookId, { force: true });
      const updated = this.getBookMapping(userId, bookId);
      return { mapping: updated, syncResult };
    }

    return { mapping: this.getBookMapping(userId, bookId) };
  }

  unlinkBook(userId: string, bookId: string): boolean {
    const existing = this.db
      .select({ id: userHardcoverBooks.id })
      .from(userHardcoverBooks)
      .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId)))
      .get();
    if (!existing) return false;
    this.db.delete(userHardcoverBooks).where(eq(userHardcoverBooks.id, existing.id)).run();
    return true;
  }

  scheduleProgressSync(userId: string, bookId: string, snapshot: ProgressSyncSnapshot): void {
    const settings = this.getSettingsRow(userId);
    if (!settings?.enabled || !settings.autoSync || !this.getDecryptedToken(settings)) {
      return;
    }

    let rawDuration = snapshot.durationSec;
    if (rawDuration === undefined) {
      const book = this.db
        .select({ durationSec: books.durationSec })
        .from(books)
        .where(eq(books.id, bookId))
        .get();
      if (!book) return;
      rawDuration = book.durationSec;
    }

    const durationSec = Math.max(0, rawDuration || 0);
    const percent = snapshot.isFinished
      ? 100
      : durationSec > 0
        ? (snapshot.overallPositionSec / durationSec) * 100
        : 0;

    const finishedChanged = snapshot.isFinished !== snapshot.wasFinished;
    const meetsThreshold =
      snapshot.isFinished ||
      (durationSec > 0
        ? percent >= settings.minProgressPercent
        : snapshot.overallPositionSec >= 60);

    if (!finishedChanged && !meetsThreshold) {
      return;
    }

    const key = `${userId}:${bookId}`;
    const existingEntry = this.pendingTimers.get(key);
    // Preserve an existing pending milestone (force: true) timer when a non-milestone tick arrives
    if (existingEntry && existingEntry.force && !finishedChanged) {
      return;
    }

    const runNow = (forceRun: boolean) => {
      this.pendingTimers.delete(key);
      const liveSettings = this.getSettingsRow(userId);
      if (
        !liveSettings?.enabled ||
        !liveSettings.autoSync ||
        !this.getDecryptedToken(liveSettings)
      ) {
        return;
      }
      if (this.lastAutoSyncState.size >= 2000) {
        const oldestKey = this.lastAutoSyncState.keys().next().value;
        if (oldestKey !== undefined) this.lastAutoSyncState.delete(oldestKey);
      }
      this.lastAutoSyncState.set(key, { atMs: Date.now(), percent });
      void this.syncBook(userId, bookId, { force: forceRun }).catch(() => {
        // Errors are already persisted on mapping/settings
      });
    };

    if (finishedChanged) {
      if (existingEntry) {
        clearTimeout(existingEntry.timer);
        this.pendingTimers.delete(key);
      }
      // Milestone change: sync right away (non-blocking)
      const timer = setTimeout(() => runNow(true), this.config.NODE_ENV === 'test' ? 0 : 250);
      this.pendingTimers.set(key, { timer, force: true });
      return;
    }

    const prev = this.lastAutoSyncState.get(key);
    const now = Date.now();
    const elapsed = prev ? now - prev.atMs : Infinity;
    const deltaPercent = prev ? Math.abs(percent - prev.percent) : Infinity;

    if (elapsed >= AUTO_SYNC_THROTTLE_MS || deltaPercent >= AUTO_SYNC_DELTA_PERCENT) {
      if (existingEntry) {
        clearTimeout(existingEntry.timer);
        this.pendingTimers.delete(key);
      }
      const delay = this.config.NODE_ENV === 'test' ? 0 : AUTO_SYNC_DEBOUNCE_MS;
      const timer = setTimeout(() => runNow(false), delay);
      this.pendingTimers.set(key, { timer, force: false });
    }
  }

  private async findAutoMatch(
    client: HardcoverClient,
    book: {
      id: string;
      title: string;
      author: string | null;
      asin: string | null;
      isbn: string | null;
      durationSec: number;
    },
    opts?: {
      minMatchConfidence?: number;
      signal?: AbortSignal;
      onStage?: (stage: string) => void;
    }
  ): Promise<{
    matchedBook: HardcoverBookCandidate;
    matchedEdition: HardcoverEdition | null;
    matchMethod: 'asin' | 'isbn' | 'title_author';
  } | null> {
    let matchedBook: HardcoverBookCandidate | null = null;
    let matchedEdition: HardcoverEdition | null = null;
    let matchMethod: 'asin' | 'isbn' | 'title_author' | null = null;

    // 1. Try ASIN / ISBN identifier match first
    const cleanAsin = normalizeIdentifier(book.asin);
    const cleanIsbn = normalizeIdentifier(book.isbn);
    if (cleanAsin || cleanIsbn) {
      opts?.onStage?.('Checking ASIN/ISBN on Hardcover…');
      const idCandidates = await client.findEditionsByIdentifiers(
        { asin: cleanAsin, isbn: cleanIsbn },
        {
          signal: opts?.signal,
          onStatus: opts?.onStage,
          stepLabel: 'Checking ASIN/ISBN',
        }
      );
      if (idCandidates.length > 0) {
        const asinCandidate = cleanAsin
          ? idCandidates.find((cand) =>
              cand.editions.some((ed) => normalizeIdentifier(ed.asin) === cleanAsin)
            )
          : undefined;
        let candidateBook = asinCandidate ?? idCandidates[0]!;
        let candidateEdition = pickBestEdition(candidateBook.editions, {
          localDurationSec: book.durationSec,
          asin: cleanAsin,
          isbn: cleanIsbn,
        });

        // If identifier lookup returned only non-audio editions, fetch all editions of that book
        // so an audiobook edition can be selected when available.
        if (!candidateEdition || !isAudioEdition(candidateEdition)) {
          opts?.onStage?.('Checking audiobook editions on Hardcover…');
          const enriched = await client.getBooksWithEditions([candidateBook.id], {
            signal: opts?.signal,
            onStatus: opts?.onStage,
            stepLabel: 'Checking editions',
          });
          const full = enriched.find((cand) => cand.id === candidateBook.id);
          if (full && full.editions.length > 0) {
            candidateBook = {
              ...full,
              authors: full.authors.length > 0 ? full.authors : candidateBook.authors,
              coverUrl: full.coverUrl ?? candidateBook.coverUrl,
            };
            candidateEdition = pickBestEdition(candidateBook.editions, {
              localDurationSec: book.durationSec,
              asin: cleanAsin,
              isbn: cleanIsbn,
            });
          }
        }

        matchedBook = candidateBook;
        matchedEdition = candidateEdition;
        const matchedByAsin =
          cleanAsin &&
          (candidateBook.editions.some((ed) => normalizeIdentifier(ed.asin) === cleanAsin) ||
            (matchedEdition && normalizeIdentifier(matchedEdition.asin) === cleanAsin));
        matchMethod = matchedByAsin ? 'asin' : 'isbn';
      }
    }

    // 2. Fallback to strict Title + Author search (with initial normalization & safe fallbacks)
    if (!matchedBook) {
      const searchQueries = buildHardcoverAutoMatchQueries(book.title, book.author);
      for (let idx = 0; idx < searchQueries.length; idx++) {
        const searchQuery = searchQueries[idx]!;
        const stepLabel =
          searchQueries.length > 1
            ? `Searching Hardcover (${idx + 1}/${searchQueries.length})`
            : 'Searching Hardcover';
        opts?.onStage?.(`${stepLabel}…`);

        let candidates = await client.searchBooks(searchQuery, 8, {
          signal: opts?.signal,
          onStatus: opts?.onStage,
          stepLabel,
          includeEditions: false,
        });

        // If the book has an author and any search hits lacked author_names, fetch full records so scoring is accurate
        if (book.author && candidates.some((cand) => cand.authors.length === 0)) {
          opts?.onStage?.('Loading Hardcover book details…');
          const enriched = await client.getBooksWithEditions(
            candidates.map((cand) => cand.id),
            {
              signal: opts?.signal,
              onStatus: opts?.onStage,
              stepLabel: 'Loading book details',
            }
          );
          const enrichedById = new Map(enriched.map((cand) => [cand.id, cand]));
          candidates = candidates.map((cand) => {
            const full = enrichedById.get(cand.id);
            if (!full) return cand;
            return {
              ...full,
              authors: full.authors.length > 0 ? full.authors : cand.authors,
              coverUrl: full.coverUrl ?? cand.coverUrl,
            };
          });
        }

        let bestScore = 0;
        let bestCandidate: HardcoverBookCandidate | null = null;
        for (const cand of candidates) {
          const score = scoreBookMatch(
            { title: book.title, author: book.author },
            { title: cand.title, authors: cand.authors }
          );
          if (score > bestScore) {
            bestScore = score;
            bestCandidate = cand;
          }
        }
        const minMatchConfidence = opts?.minMatchConfidence ?? DEFAULT_MIN_MATCH_CONFIDENCE;
        if (bestCandidate && bestScore >= minMatchConfidence) {
          let resolvedBook = bestCandidate;
          if (resolvedBook.editions.length === 0) {
            opts?.onStage?.('Loading Hardcover editions…');
            const enriched = await client.getBooksWithEditions([bestCandidate.id], {
              signal: opts?.signal,
              onStatus: opts?.onStage,
              stepLabel: 'Loading editions',
            });
            const full = enriched.find((cand) => cand.id === bestCandidate.id);
            if (full) {
              resolvedBook = {
                ...full,
                authors: full.authors.length > 0 ? full.authors : bestCandidate.authors,
                coverUrl: full.coverUrl ?? bestCandidate.coverUrl,
              };
            }
          }
          matchedBook = resolvedBook;
          matchedEdition = pickBestEdition(resolvedBook.editions, {
            localDurationSec: book.durationSec,
          });
          matchMethod = 'title_author';
          break;
        }
      }
    }

    if (!matchedBook || !matchMethod) {
      return null;
    }

    return { matchedBook, matchedEdition, matchMethod };
  }

  private async resolveOrCreateMapping(
    userId: string,
    client: HardcoverClient,
    book: {
      id: string;
      title: string;
      author: string | null;
      asin: string | null;
      isbn: string | null;
      durationSec: number;
    },
    opts?: {
      minMatchConfidence?: number;
      signal?: AbortSignal;
      onStage?: (stage: string) => void;
    }
  ): Promise<UserHardcoverBookRow | null> {
    const existing = this.db
      .select()
      .from(userHardcoverBooks)
      .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, book.id)))
      .get();
    if (existing) return existing;

    const found = await this.findAutoMatch(client, book, opts);
    if (!found) {
      return null;
    }
    const { matchedBook, matchedEdition, matchMethod } = found;

    const nowIso = new Date().toISOString();
    const row: UserHardcoverBookRow = {
      id: generateId(),
      userId,
      bookId: book.id,
      hardcoverBookId: matchedBook.id,
      hardcoverEditionId: matchedEdition?.id ?? null,
      hardcoverSlug: matchedBook.slug,
      hardcoverTitle: matchedBook.title,
      hardcoverUserBookId: null,
      hardcoverReadId: null,
      matchMethod,
      editionAudioSeconds: matchedEdition?.audioSeconds ?? null,
      editionPages: matchedEdition?.pages ?? null,
      lastSyncedPositionSec: null,
      lastSyncedFinished: false,
      lastSyncedRating: null,
      lastSyncedReview: null,
      lastSyncedAt: null,
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.db.insert(userHardcoverBooks).values(row).onConflictDoNothing().run();
    return (
      this.db
        .select()
        .from(userHardcoverBooks)
        .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, book.id)))
        .get() ?? row
    );
  }

  private async recoverDeletedHardcoverMapping(
    userId: string,
    client: HardcoverClient,
    book: {
      id: string;
      title: string;
      author: string | null;
      asin: string | null;
      isbn: string | null;
      durationSec: number;
    },
    mapping: UserHardcoverBookRow,
    opts?: {
      minMatchConfidence?: number;
      signal?: AbortSignal;
      onStage?: (stage: string) => void;
    }
  ): Promise<UserHardcoverBookRow | null> {
    let replacementBook: HardcoverBookCandidate | null = null;
    let replacementEdition: HardcoverEdition | null = null;
    let replacementMethod: string = mapping.matchMethod;

    // 1. Follow Hardcover's canonical_id pointer first (exact, safe even for manual matches)
    opts?.onStage?.('Checking if Hardcover book was merged…');
    const canonicalId = await client.getCanonicalBookId(mapping.hardcoverBookId, {
      signal: opts?.signal,
      onStatus: opts?.onStage,
      stepLabel: 'Checking merged Hardcover book',
    });
    if (canonicalId != null && canonicalId !== mapping.hardcoverBookId) {
      const enriched = await client.getBooksWithEditions([canonicalId], {
        signal: opts?.signal,
        onStatus: opts?.onStage,
        stepLabel: 'Loading canonical Hardcover book',
      });
      const canonicalBook = enriched.find((cand) => cand.id === canonicalId);
      if (canonicalBook) {
        replacementBook = canonicalBook;
        replacementEdition = pickBestEdition(canonicalBook.editions, {
          localDurationSec: book.durationSec,
          asin: book.asin,
          isbn: book.isbn,
        });
      }
    }

    // 2. Fallback: for auto-matched books only, re-run strict auto-match to find the canonical book
    if (!replacementBook && mapping.matchMethod !== 'manual') {
      opts?.onStage?.('Re-matching merged Hardcover book…');
      const found = await this.findAutoMatch(client, book, opts);
      if (found && found.matchedBook.id !== mapping.hardcoverBookId) {
        replacementBook = found.matchedBook;
        replacementEdition = found.matchedEdition;
        replacementMethod = found.matchMethod;
      }
    }

    if (!replacementBook || replacementBook.id === mapping.hardcoverBookId) {
      return null;
    }

    const nowIso = new Date().toISOString();
    this.db
      .update(userHardcoverBooks)
      .set({
        hardcoverBookId: replacementBook.id,
        hardcoverEditionId: replacementEdition?.id ?? null,
        hardcoverSlug: replacementBook.slug,
        hardcoverTitle: replacementBook.title,
        hardcoverUserBookId: null,
        hardcoverReadId: null,
        matchMethod: replacementMethod,
        editionAudioSeconds: replacementEdition?.audioSeconds ?? null,
        editionPages: replacementEdition?.pages ?? null,
        lastError: null,
        updatedAt: nowIso,
      })
      .where(
        and(
          eq(userHardcoverBooks.id, mapping.id),
          eq(userHardcoverBooks.hardcoverBookId, mapping.hardcoverBookId)
        )
      )
      .run();

    return (
      this.db
        .select()
        .from(userHardcoverBooks)
        .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, book.id)))
        .get() ?? null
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
    return this.withBookLock(`${userId}:${bookId}`, async () => {
      const resolved = this.getClientForUser(userId);
      if (!resolved) {
        return {
          status: 'failed',
          message: 'Hardcover is not connected',
          mapping: null,
          isAuthError: true,
        };
      }
      const { client, settings } = resolved;

      const book = this.db
        .select({
          id: books.id,
          title: books.title,
          author: books.author,
          asin: books.asin,
          isbn: books.isbn,
          durationSec: books.durationSec,
          libraryId: books.libraryId,
          explicit: books.explicit,
          missingAt: books.missingAt,
          trashedAt: books.trashedAt,
        })
        .from(books)
        .where(eq(books.id, bookId))
        .get();

      if (!book) {
        return { status: 'failed', message: 'Book not found', mapping: null };
      }

      const auth = this.loadUserAuthContext(userId);
      if (
        !auth ||
        !canAccessBook(auth, book) ||
        (book.trashedAt !== null && auth.role !== 'admin')
      ) {
        return { status: 'skipped', message: 'Book is not accessible', mapping: null };
      }

      const prog = this.db
        .select()
        .from(progress)
        .where(and(eq(progress.userId, userId), eq(progress.bookId, bookId)))
        .get();

      const readingProg =
        !prog || (book.durationSec ?? 0) <= 0
          ? this.db
              .select()
              .from(readingProgress)
              .where(and(eq(readingProgress.userId, userId), eq(readingProgress.bookId, bookId)))
              .all()
              .sort(
                (a, b) =>
                  b.fraction - a.fraction || b.serverUpdatedAt.localeCompare(a.serverUpdatedAt)
              )[0]
          : undefined;

      if (!prog && (!readingProg || readingProg.fraction <= 0)) {
        return {
          status: 'skipped',
          message: 'No listening or reading progress yet',
          mapping: this.getBookMapping(userId, bookId),
        };
      }

      const rawDurationSec = Math.max(0, book.durationSec || 0);
      const useReadingFallback =
        rawDurationSec <= 0 && Boolean(readingProg && readingProg.fraction > 0);
      const offsetSec = prog
        ? opts?.trackOffsetSec !== undefined
          ? opts.trackOffsetSec
          : computeSingleProgressTrackOffset(this.db, prog)
        : 0;
      const overallPositionSec = useReadingFallback
        ? Math.round(Math.min(1, Math.max(0, readingProg!.fraction)) * 10_000)
        : prog
          ? Math.max(0, offsetSec + prog.positionSec)
          : 0;
      const durationSec = useReadingFallback ? 10_000 : rawDurationSec;
      const isFinished = Boolean(prog?.isFinished);
      const finishedAt = prog?.finishedAt ?? null;
      const percent = isFinished
        ? 100
        : durationSec > 0
          ? (overallPositionSec / durationSec) * 100
          : 0;

      if (
        !opts?.force &&
        !isFinished &&
        (durationSec > 0 ? percent < settings.minProgressPercent : overallPositionSec < 60)
      ) {
        return {
          status: 'skipped',
          message: `Below ${settings.minProgressPercent}% minimum progress threshold`,
          mapping: this.getBookMapping(userId, bookId),
        };
      }

      const shouldSkipUnchanged = opts?.skipIfUnchanged ?? !opts?.force;
      if (shouldSkipUnchanged) {
        const existingRow = this.db
          .select()
          .from(userHardcoverBooks)
          .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId)))
          .get();
        if (existingRow) {
          const ratingRow = this.db
            .select({ rating: userBookRatings.rating, review: userBookRatings.review })
            .from(userBookRatings)
            .where(and(eq(userBookRatings.userId, userId), eq(userBookRatings.bookId, bookId)))
            .get();
          if (
            isHardcoverSyncUpToDate(existingRow, {
              overallPositionSec,
              isFinished,
              rating: ratingRow?.rating ?? null,
              review: ratingRow?.review ?? null,
              syncReviews: resolved.settings.syncReviews,
            })
          ) {
            return {
              status: 'skipped',
              message: 'Already up to date',
              mapping: serializeHardcoverMapping(existingRow),
            };
          }
        }
      }

      let mapping: UserHardcoverBookRow | null = null;
      try {
        mapping = await this.resolveOrCreateMapping(userId, client, book, {
          minMatchConfidence: settings.minMatchConfidence,
          signal: opts?.signal,
          onStage: opts?.onStage,
        });
        if (!mapping) {
          return {
            status: 'skipped',
            message: 'No confident Hardcover match found (match manually on Book Detail)',
            mapping: null,
          };
        }

        let attemptedBookRecovery = false;
        while (true) {
          const activeMapping = mapping;
          const hadCachedIds = Boolean(
            activeMapping.hardcoverUserBookId || activeMapping.hardcoverReadId
          );

          // Always inspect remote user_book state before writing to preserve DNF status,
          // avoid regressing higher remote progress, and create new re-reads for completed books.
          opts?.onStage?.('Checking Hardcover shelf…');
          const remote = await client.getUserBook(activeMapping.hardcoverBookId, {
            signal: opts?.signal,
            onStatus: opts?.onStage,
            stepLabel: 'Checking Hardcover shelf',
          });

          let remoteUserBookId: number | null = remote ? remote.id : null;
          let remoteReadId: number | null = null;

          const REREAD_GRACE_MS = 24 * 60 * 60 * 1000;
          const isRereadOfCompletedBook = (
            remoteBook: NonNullable<typeof remote> | null | undefined
          ): boolean => {
            if (!remoteBook || isFinished) return false;
            const completed =
              remoteBook.latestRead?.finishedAt != null ||
              remoteBook.statusId === HARDCOVER_STATUS.READ;
            if (!completed) return false;
            if (!activeMapping.lastSyncedFinished) return true;
            // Finished through this server: treat restarting >24h later as a re-read,
            // and within 24h as undoing an accidental finish.
            if (activeMapping.lastSyncedAt) {
              const syncedMs = Date.parse(activeMapping.lastSyncedAt);
              if (Number.isFinite(syncedMs)) {
                return Date.now() - syncedMs > REREAD_GRACE_MS;
              }
            }
            if (remoteBook.latestRead?.finishedAt) {
              const finishedMs = Date.parse(`${remoteBook.latestRead.finishedAt}T23:59:59Z`);
              if (Number.isFinite(finishedMs)) {
                return Date.now() - finishedMs > REREAD_GRACE_MS;
              }
            }
            return false;
          };

          let isReread = false;
          if (remote) {
            if (remote.statusId === HARDCOVER_STATUS.DNF && !opts?.force) {
              return {
                status: 'skipped',
                message: 'Book is marked Did Not Finish on Hardcover (use force sync to override)',
                mapping: serializeHardcoverMapping(activeMapping),
              };
            }

            if (isRereadOfCompletedBook(remote)) {
              // Re-read policy: do NOT overwrite a historical completed read; insert a new read row.
              isReread = true;
              remoteReadId = null;
            } else if (
              !opts?.force &&
              !isFinished &&
              remote.latestRead &&
              !remote.latestRead.finishedAt
            ) {
              let remotePct: number | null = null;
              const audioDenom =
                activeMapping.editionAudioSeconds && activeMapping.editionAudioSeconds > 0
                  ? activeMapping.editionAudioSeconds
                  : durationSec;
              if (remote.latestRead.progressSeconds != null && audioDenom > 0) {
                remotePct = (remote.latestRead.progressSeconds / audioDenom) * 100;
              } else if (
                remote.latestRead.progressPages != null &&
                activeMapping.editionPages &&
                activeMapping.editionPages > 0
              ) {
                remotePct = (remote.latestRead.progressPages / activeMapping.editionPages) * 100;
              }
              if (remotePct !== null && remotePct > percent + 1) {
                return {
                  status: 'skipped',
                  message:
                    'Remote Hardcover progress is further ahead (use force sync to override)',
                  mapping: serializeHardcoverMapping(activeMapping),
                };
              }
              remoteReadId = remote.latestRead.id;
            } else if (remote.latestRead) {
              remoteReadId = remote.latestRead.id;
            }
          }

          const payload = computeHardcoverProgressPayload({
            overallPositionSec,
            durationSec,
            isFinished,
            finishedAt,
            editionAudioSeconds: activeMapping.editionAudioSeconds,
            editionPages: activeMapping.editionPages,
          });

          const buildProgressMetrics = (
            latestRead: NonNullable<typeof remote>['latestRead'] | undefined
          ): { progressSeconds?: number | null; progressPages?: number | null } => {
            const metrics: { progressSeconds?: number | null; progressPages?: number | null } = {
              ...(payload.progressSeconds !== undefined
                ? { progressSeconds: payload.progressSeconds }
                : {}),
              ...(payload.progressPages !== undefined
                ? { progressPages: payload.progressPages }
                : {}),
            };
            if (remoteReadId != null && latestRead) {
              if (payload.progressSeconds !== undefined && latestRead.progressPages != null) {
                metrics.progressPages = null;
              } else if (
                payload.progressPages !== undefined &&
                latestRead.progressSeconds != null
              ) {
                metrics.progressSeconds = null;
              }
            }
            return metrics;
          };

          const resolveNewReadStartedAt = (
            reread: boolean,
            previousFinishedAt?: string | null
          ): string => {
            const todayIso = new Date().toISOString().slice(0, 10);
            const rereadAfter = reread
              ? (activeMapping.lastSyncedAt ??
                (previousFinishedAt ? `${previousFinishedAt}T23:59:59.999Z` : null))
              : null;
            const earliest = this.db
              .select({ startedAt: listeningSessions.startedAt })
              .from(listeningSessions)
              .where(
                rereadAfter
                  ? and(
                      eq(listeningSessions.userId, userId),
                      eq(listeningSessions.bookId, bookId),
                      gt(listeningSessions.startedAt, rereadAfter)
                    )
                  : and(eq(listeningSessions.userId, userId), eq(listeningSessions.bookId, bookId))
              )
              .orderBy(asc(listeningSessions.startedAt))
              .get();
            const candidate =
              earliest?.startedAt && /^\d{4}-\d{2}-\d{2}/.test(earliest.startedAt)
                ? earliest.startedAt.slice(0, 10)
                : todayIso;
            if (payload.finishedAt && candidate > payload.finishedAt) {
              return payload.finishedAt;
            }
            return candidate;
          };

          const localRatingRow = this.db
            .select()
            .from(userBookRatings)
            .where(and(eq(userBookRatings.userId, userId), eq(userBookRatings.bookId, bookId)))
            .get();
          let effectiveLocalRating: number | null = localRatingRow?.rating ?? null;
          let effectiveLocalReview: string | null = localRatingRow?.review ?? null;

          const shouldPullRemoteRating =
            remote?.rating != null &&
            (effectiveLocalRating === null ||
              (remote.rating !== activeMapping.lastSyncedRating &&
                effectiveLocalRating === activeMapping.lastSyncedRating));

          const shouldPullRemoteReview =
            Boolean(settings.syncReviews) &&
            remote?.reviewRaw != null &&
            (effectiveLocalReview === null ||
              (remote.reviewRaw !== activeMapping.lastSyncedReview &&
                effectiveLocalReview === activeMapping.lastSyncedReview));

          if (shouldPullRemoteRating || shouldPullRemoteReview) {
            const pullNowIso = new Date().toISOString();
            const nextPulledRating = shouldPullRemoteRating ? remote!.rating : effectiveLocalRating;
            const nextPulledReview = shouldPullRemoteReview
              ? remote!.reviewRaw
              : effectiveLocalReview;
            this.db
              .insert(userBookRatings)
              .values({
                userId,
                bookId,
                rating: nextPulledRating,
                review: nextPulledReview,
                createdAt: localRatingRow?.createdAt ?? pullNowIso,
                updatedAt: pullNowIso,
              })
              .onConflictDoUpdate({
                target: [userBookRatings.userId, userBookRatings.bookId],
                set: {
                  rating: nextPulledRating,
                  review: nextPulledReview,
                  updatedAt: pullNowIso,
                },
              })
              .run();
            effectiveLocalRating = nextPulledRating;
            effectiveLocalReview = nextPulledReview;
          }

          const ratingToPush =
            effectiveLocalRating !== activeMapping.lastSyncedRating &&
            (effectiveLocalRating !== null || activeMapping.lastSyncedRating !== null)
              ? effectiveLocalRating
              : undefined;

          const reviewToPush =
            Boolean(settings.syncReviews) &&
            effectiveLocalReview !== activeMapping.lastSyncedReview &&
            (effectiveLocalReview !== null || activeMapping.lastSyncedReview !== null)
              ? effectiveLocalReview
              : undefined;

          const performUpsert = async (
            targetUserBookId: number | null,
            targetReadId: number | null,
            latestRead: NonNullable<typeof remote>['latestRead'] | undefined
          ) => {
            const metrics = buildProgressMetrics(latestRead);

            if (targetUserBookId != null && targetReadId != null) {
              // Update the existing read first (including finished_at) before updating
              // user_book status_id so transitioning to READ does not cause Hardcover
              // to auto-create a duplicate finished read.
              opts?.onStage?.('Updating reading progress…');
              const readId = await client.upsertUserBookRead(
                {
                  userBookId: targetUserBookId,
                  existingReadId: targetReadId,
                  editionId: activeMapping.hardcoverEditionId,
                  ...metrics,
                  finishedAt: payload.finishedAt ?? null,
                },
                {
                  signal: opts?.signal,
                  onStatus: opts?.onStage,
                  stepLabel: 'Updating reading progress',
                }
              );

              opts?.onStage?.('Updating Hardcover status…');
              const userBookId = await client.upsertUserBook(
                {
                  existingUserBookId: targetUserBookId,
                  bookId: activeMapping.hardcoverBookId,
                  editionId: activeMapping.hardcoverEditionId,
                  statusId: payload.statusId,
                  ...(ratingToPush !== undefined ? { rating: ratingToPush } : {}),
                  ...(reviewToPush !== undefined ? { reviewRaw: reviewToPush } : {}),
                },
                {
                  signal: opts?.signal,
                  onStatus: opts?.onStage,
                  stepLabel: 'Updating Hardcover status',
                }
              );
              return { userBookId, readId };
            }

            opts?.onStage?.('Updating Hardcover status…');
            const userBookId = await client.upsertUserBook(
              {
                existingUserBookId: targetUserBookId,
                bookId: activeMapping.hardcoverBookId,
                editionId: activeMapping.hardcoverEditionId,
                statusId: payload.statusId,
                ...(ratingToPush !== undefined ? { rating: ratingToPush } : {}),
                ...(reviewToPush !== undefined ? { reviewRaw: reviewToPush } : {}),
              },
              {
                signal: opts?.signal,
                onStatus: opts?.onStage,
                stepLabel: 'Updating Hardcover status',
              }
            );

            // Hardcover's insert_user_book / update_user_book automatically creates a
            // user_book_read row when setting status_id to CURRENTLY_READING or READ.
            // Re-fetch to adopt any newly auto-created read instead of inserting a duplicate.
            let effectiveReadId: number | null = targetReadId;
            if (effectiveReadId == null) {
              const afterUpsert = await client.getUserBook(activeMapping.hardcoverBookId, {
                signal: opts?.signal,
                onStatus: opts?.onStage,
                stepLabel: 'Checking Hardcover shelf',
              });
              const autoCreatedRead = afterUpsert?.latestRead;
              if (autoCreatedRead && autoCreatedRead.id !== latestRead?.id) {
                effectiveReadId = autoCreatedRead.id;
              }
            }

            const startedAtForWrite = resolveNewReadStartedAt(isReread, latestRead?.finishedAt);
            opts?.onStage?.('Updating reading progress…');
            const readId = await client.upsertUserBookRead(
              {
                userBookId,
                existingReadId: effectiveReadId,
                editionId: activeMapping.hardcoverEditionId,
                ...metrics,
                startedAt: startedAtForWrite,
                finishedAt: payload.finishedAt ?? null,
              },
              {
                signal: opts?.signal,
                onStatus: opts?.onStage,
                stepLabel: 'Updating reading progress',
              }
            );
            return { userBookId, readId };
          };

          let userBookId: number;
          let readId: number;
          try {
            const result = await performUpsert(remoteUserBookId, remoteReadId, remote?.latestRead);
            userBookId = result.userBookId;
            readId = result.readId;
          } catch (upsertErr) {
            if (isHardcoverBookNotFoundError(upsertErr)) {
              if (!attemptedBookRecovery) {
                attemptedBookRecovery = true;
                const recovered = await this.recoverDeletedHardcoverMapping(
                  userId,
                  client,
                  book,
                  activeMapping,
                  {
                    minMatchConfidence: settings.minMatchConfidence,
                    signal: opts?.signal,
                    onStage: opts?.onStage,
                  }
                );
                if (recovered) {
                  mapping = recovered;
                  continue;
                }
              }
              throw new HardcoverApiError(
                'This Hardcover book appears to have been merged or deleted — use Change match to relink.'
              );
            }

            const canRetryStaleIds =
              upsertErr instanceof HardcoverApiError &&
              !upsertErr.isAuthError &&
              !upsertErr.isRateLimited &&
              !upsertErr.isTransient &&
              (hadCachedIds || remoteUserBookId != null || remoteReadId != null);
            if (!canRetryStaleIds) throw upsertErr;

            opts?.onStage?.('Refreshing Hardcover shelf state…');
            const refreshed = await client.getUserBook(activeMapping.hardcoverBookId, {
              signal: opts?.signal,
              onStatus: opts?.onStage,
              stepLabel: 'Refreshing Hardcover shelf',
            });
            remoteUserBookId = refreshed ? refreshed.id : null;
            isReread = isRereadOfCompletedBook(refreshed);
            remoteReadId = refreshed && !isReread ? (refreshed.latestRead?.id ?? null) : null;
            const retried = await performUpsert(
              remoteUserBookId,
              remoteReadId,
              refreshed?.latestRead
            );
            userBookId = retried.userBookId;
            readId = retried.readId;
          }

          const nowIso = new Date().toISOString();
          const mappingId = activeMapping.id;
          const expectedHardcoverBookId = activeMapping.hardcoverBookId;
          this.db.transaction((tx) => {
            tx.update(userHardcoverBooks)
              .set({
                hardcoverUserBookId: userBookId,
                hardcoverReadId: readId,
                lastSyncedPositionSec: overallPositionSec,
                lastSyncedFinished: isFinished,
                ...(ratingToPush !== undefined || shouldPullRemoteRating
                  ? { lastSyncedRating: effectiveLocalRating }
                  : {}),
                ...(reviewToPush !== undefined || shouldPullRemoteReview
                  ? { lastSyncedReview: effectiveLocalReview }
                  : {}),
                lastSyncedAt: nowIso,
                lastError: null,
              })
              .where(
                and(
                  eq(userHardcoverBooks.id, mappingId),
                  eq(userHardcoverBooks.hardcoverBookId, expectedHardcoverBookId)
                )
              )
              .run();

            tx.update(userHardcoverSettings)
              .set({
                lastSyncedAt: nowIso,
                lastError: null,
              })
              .where(eq(userHardcoverSettings.userId, userId))
              .run();
          });

          const updated = this.getBookMapping(userId, bookId);
          const label = isFinished
            ? 'Marked as Read on Hardcover'
            : `Synced ${Math.round(percent)}% to Hardcover`;
          return { status: 'succeeded', message: label, mapping: updated };
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
        const isAuthError = err instanceof HardcoverApiError && err.isAuthError;
        const msg =
          err instanceof HardcoverApiError ? err.message : 'Hardcover sync failed unexpectedly';
        this.db.transaction((tx) => {
          if (mapping && !isAuthError) {
            tx.update(userHardcoverBooks)
              .set({ lastError: msg })
              .where(
                and(
                  eq(userHardcoverBooks.id, mapping.id),
                  eq(userHardcoverBooks.hardcoverBookId, mapping.hardcoverBookId)
                )
              )
              .run();
          }
          tx.update(userHardcoverSettings)
            .set({ lastError: msg })
            .where(eq(userHardcoverSettings.userId, userId))
            .run();
        });

        return {
          status: 'failed',
          message: msg,
          mapping: this.getBookMapping(userId, bookId),
          ...(isAuthError ? { isAuthError: true } : {}),
        };
      }
    });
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
    const resolved = this.getClientForUser(userId);
    if (!resolved) {
      throw new HardcoverApiError('Hardcover is not connected for this user', {
        isAuthError: true,
      });
    }

    const auth = this.loadUserAuthContext(userId);
    if (!auth) {
      throw new HardcoverApiError('User not found', { isAuthError: true });
    }

    const rows = this.db
      .select({
        progress,
        bookId: books.id,
        title: books.title,
        durationSec: books.durationSec,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
      })
      .from(progress)
      .innerJoin(books, eq(progress.bookId, books.id))
      .where(and(eq(progress.userId, userId), isNull(books.missingAt), isNull(books.trashedAt)))
      .all()
      .filter((r) => canAccessBook(auth, r));

    const offsets = computeProgressTrackOffsets(
      this.db,
      rows.map((r) => r.progress)
    );

    // Filter to books meeting threshold or finished so we don't report untouched 0% rows
    const minPercent = resolved.settings.minProgressPercent;
    const eligible = rows.filter((r) => {
      if (r.progress.isFinished) return true;
      const overall = Math.max(0, (offsets.get(r.bookId) ?? 0) + r.progress.positionSec);
      if (r.durationSec > 0) {
        return (overall / r.durationSec) * 100 >= minPercent;
      }
      return overall >= 60;
    });

    const syncStartMs = Date.now();
    const totalBooks = eligible.length;
    let completedBooks = 0;
    let succeededCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let cancelled = false;
    const itemResults: BatchJobItemResult[] = [];

    opts?.onProgress?.({
      completedBooks: 0,
      totalBooks,
      succeededCount: 0,
      skippedCount: 0,
      failedCount: 0,
      currentBookId: null,
      currentBookTitle: null,
      stage: totalBooks === 0 ? 'No books with listening progress to sync' : 'Syncing books…',
    });

    for (const row of eligible) {
      if (opts?.signal?.aborted) {
        cancelled = true;
        break;
      }

      opts?.onProgress?.({
        completedBooks,
        totalBooks,
        succeededCount,
        skippedCount,
        failedCount,
        currentBookId: row.bookId,
        currentBookTitle: row.title,
        stage: 'Checking book status…',
      });

      let result: SyncBookResult;
      try {
        result = await this.syncBook(userId, row.bookId, {
          force: Boolean(opts?.force),
          skipIfUnchanged: !opts?.force,
          signal: opts?.signal,
          trackOffsetSec: offsets.get(row.bookId) ?? 0,
          onStage: (stage) => {
            opts?.onProgress?.({
              completedBooks,
              totalBooks,
              succeededCount,
              skippedCount,
              failedCount,
              currentBookId: row.bookId,
              currentBookTitle: row.title,
              stage,
            });
          },
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          cancelled = true;
          break;
        }
        result = {
          status: 'failed',
          message:
            err instanceof HardcoverApiError ? err.message : 'Hardcover sync failed unexpectedly',
          mapping: null,
        };
      }

      completedBooks++;
      if (result.status === 'succeeded') succeededCount++;
      else if (result.status === 'skipped') skippedCount++;
      else failedCount++;

      const overallSec = Math.max(0, (offsets.get(row.bookId) ?? 0) + row.progress.positionSec);
      const progressText = row.progress.isFinished
        ? 'Finished'
        : row.durationSec > 0
          ? `${Math.min(100, Math.round((overallSec / row.durationSec) * 100))}% (${formatBatchDuration(overallSec)} / ${formatBatchDuration(row.durationSec)})`
          : formatBatchDuration(overallSec);
      const itemDetails = buildItemDetails([
        result.mapping?.hardcoverTitle && {
          label: 'Hardcover book',
          value: result.mapping.hardcoverTitle,
          fullWidth: true,
        },
        result.mapping?.matchMethod && {
          label: 'Match method',
          value: result.mapping.matchMethod,
        },
        { label: 'Progress', value: progressText },
      ]);
      const builtItemResult: BatchJobItemResult = {
        bookId: row.bookId,
        title: row.title,
        status: result.status,
        message: result.message,
        ...(itemDetails ? { details: itemDetails } : {}),
      };
      itemResults.push(builtItemResult);

      opts?.onProgress?.({
        completedBooks,
        totalBooks,
        succeededCount,
        skippedCount,
        failedCount,
        currentBookId: row.bookId,
        currentBookTitle: row.title,
        stage: result.isAuthError
          ? 'Stopped due to Hardcover authentication error'
          : `Synced ${completedBooks}/${totalBooks}`,
        itemResult: builtItemResult,
      });

      if (result.isAuthError) {
        break;
      }
    }

    const inlineResults = itemResults.slice(0, 100);
    recordActivity(this.db, {
      category: 'job',
      action: 'hardcover_sync',
      status: cancelled ? 'info' : failedCount > 0 && succeededCount === 0 ? 'failed' : 'completed',
      summary: cancelled
        ? `Hardcover sync cancelled (${succeededCount} synced, ${skippedCount} skipped, ${failedCount} failed)`
        : `Hardcover sync finished (${succeededCount} synced, ${skippedCount} skipped, ${failedCount} failed)`,
      actorUserId: userId,
      details: {
        kind: 'hardcover_sync',
        totalBooks,
        completedBooks,
        succeededBooks: succeededCount,
        skippedBooks: skippedCount,
        failedBooks: failedCount,
        cancelled,
        durationMs: Math.max(0, Date.now() - syncStartMs),
        totalResults: itemResults.length,
        resultsTruncated: itemResults.length > inlineResults.length,
        results: inlineResults,
      },
    });

    return { totalBooks, succeededCount, skippedCount, failedCount, cancelled };
  }

  async syncBookRatingToHardcover(
    userId: string,
    bookId: string,
    patch: { rating?: number | null; review?: string | null }
  ): Promise<void> {
    try {
      await this.withBookLock(`${userId}:${bookId}`, async () => {
        try {
          const resolved = this.getClientForUser(userId);
          if (!resolved || !resolved.settings.enabled) return;

          const hasRatingUpdate = patch.rating !== undefined;
          const hasReviewUpdate = resolved.settings.syncReviews && patch.review !== undefined;
          if (!hasRatingUpdate && !hasReviewUpdate) return;

          const mapping = this.db
            .select()
            .from(userHardcoverBooks)
            .where(
              and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId))
            )
            .get();
          if (!mapping) return;

          const { client } = resolved;
          let existingUserBookId = mapping.hardcoverUserBookId ?? null;
          if (!existingUserBookId) {
            const remote = await client.getUserBook(mapping.hardcoverBookId);
            existingUserBookId = remote?.id ?? null;
          }

          const isOnlyClearing =
            (!hasRatingUpdate || patch.rating === null) &&
            (!hasReviewUpdate || patch.review === null);
          // Avoid creating a brand new Hardcover shelf entry just to clear a null rating/review.
          if (!existingUserBookId && isOnlyClearing) {
            return;
          }

          let initialStatusId: HardcoverStatusId | undefined;
          if (!existingUserBookId) {
            const prog = this.db
              .select({
                isFinished: progress.isFinished,
                trackId: progress.trackId,
                positionSec: progress.positionSec,
              })
              .from(progress)
              .where(and(eq(progress.userId, userId), eq(progress.bookId, bookId)))
              .get();
            const overallPosSec = prog
              ? computeSingleProgressTrackOffset(this.db, { bookId, trackId: prog.trackId }) +
                Math.max(0, prog.positionSec)
              : 0;
            initialStatusId = prog?.isFinished
              ? HARDCOVER_STATUS.READ
              : overallPosSec > 0
                ? HARDCOVER_STATUS.CURRENTLY_READING
                : HARDCOVER_STATUS.WANT_TO_READ;
          }

          const userBookId = await client.upsertUserBook({
            existingUserBookId,
            bookId: mapping.hardcoverBookId,
            editionId: mapping.hardcoverEditionId,
            ...(initialStatusId !== undefined ? { statusId: initialStatusId } : {}),
            ...(hasRatingUpdate ? { rating: patch.rating } : {}),
            ...(hasReviewUpdate ? { reviewRaw: patch.review } : {}),
          });

          const nowIso = new Date().toISOString();
          this.db
            .update(userHardcoverBooks)
            .set({
              hardcoverUserBookId: userBookId,
              ...(hasRatingUpdate ? { lastSyncedRating: patch.rating } : {}),
              ...(hasReviewUpdate ? { lastSyncedReview: patch.review } : {}),
              updatedAt: nowIso,
            })
            .where(
              and(
                eq(userHardcoverBooks.id, mapping.id),
                eq(userHardcoverBooks.hardcoverBookId, mapping.hardcoverBookId)
              )
            )
            .run();
        } catch {
          // Non-blocking: local rating/review is already persisted; ignore transient Hardcover errors.
        }
      });
    } catch {
      // Non-blocking: ignore shutdown/lock errors on fire-and-forget rating syncs.
    }
  }
}
