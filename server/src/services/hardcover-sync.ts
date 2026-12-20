import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  books,
  progress,
  type UserHardcoverBookRow,
  type UserHardcoverSettingsRow,
  userHardcoverBooks,
  userHardcoverSettings,
  users,
} from '../db/schema';
import type { FetchLike } from '../lib/audible';
import { decryptSecret, encryptSecret, generateId } from '../lib/crypto';
import {
  buildHardcoverAutoMatchQueries,
  computeHardcoverProgressPayload,
  HardcoverApiError,
  type HardcoverBookCandidate,
  HardcoverClient,
  type HardcoverEdition,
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
  >,
  current: { overallPositionSec: number; isFinished: boolean }
): boolean {
  if (!mapping.lastSyncedAt || mapping.lastError) {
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
  private readonly pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly lastAutoSyncState = new Map<string, { atMs: number; percent: number }>();

  constructor(
    private readonly config: AppConfig,
    private readonly db: AppDatabase,
    private readonly getFetchFn: () => FetchLike = () => fetch
  ) {}

  shutdown(): void {
    for (const timer of this.pendingTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
    this.clients.clear();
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
    return new HardcoverClient({
      token,
      fetchFn: this.getFetchFn(),
      minRequestIntervalMs: this.config.NODE_ENV === 'test' ? 0 : 1050,
      retryBaseDelayMs: this.config.NODE_ENV === 'test' ? 0 : 1500,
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
    minProgressPercent: number;
  } {
    const row = this.getSettingsRow(userId);
    return {
      hasToken: Boolean(row?.encryptedToken),
      enabled: Boolean(row?.enabled),
      minProgressPercent: row?.minProgressPercent ?? DEFAULT_MIN_PROGRESS_PERCENT,
    };
  }

  getSettings(userId: string): SerializedHardcoverSettings {
    const row = this.getSettingsRow(userId);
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
      hasToken: Boolean(row?.encryptedToken),
      hardcoverUserId: row?.hardcoverUserId ?? null,
      hardcoverUsername: row?.hardcoverUsername ?? null,
      enabled: Boolean(row?.enabled),
      autoSync: row ? Boolean(row.autoSync) : true,
      minProgressPercent: row?.minProgressPercent ?? DEFAULT_MIN_PROGRESS_PERCENT,
      minMatchConfidence: row?.minMatchConfidence ?? DEFAULT_MIN_MATCH_CONFIDENCE,
      lastSyncedAt: row?.lastSyncedAt ?? null,
      lastError: row?.lastError ?? null,
      matchedBooksCount,
      syncedBooksCount,
    };
  }

  async testConnection(
    userId: string,
    rawToken?: string | null
  ): Promise<{ ok: boolean; user?: { id: number; username: string }; error?: string }> {
    const token =
      rawToken && rawToken.trim().length > 0
        ? normalizeHardcoverToken(rawToken)
        : this.getDecryptedToken(this.getSettingsRow(userId));

    if (!token) {
      return { ok: false, error: 'No Hardcover API token provided or saved' };
    }

    try {
      const client = this.createClientForToken(token);
      const me = await client.getMe();
      return { ok: true, user: me };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to Hardcover';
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

    if (patch.clearToken) {
      nextEncryptedToken = null;
      nextHardcoverUserId = null;
      nextHardcoverUsername = null;
      nextLastError = null;
      this.clients.delete(userId);
    } else if (typeof patch.token === 'string' && patch.token.trim().length > 0) {
      const normalized = normalizeHardcoverToken(patch.token);
      const client = this.createClientForToken(normalized);
      const me = await client.getMe();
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
    const nextMinProgress =
      patch.minProgressPercent !== undefined
        ? Math.max(0, Math.min(100, patch.minProgressPercent))
        : (existing?.minProgressPercent ?? DEFAULT_MIN_PROGRESS_PERCENT);
    const nextMinMatchConfidence =
      patch.minMatchConfidence !== undefined
        ? Math.max(0, Math.min(1, patch.minMatchConfidence))
        : (existing?.minMatchConfidence ?? DEFAULT_MIN_MATCH_CONFIDENCE);

    if (existing) {
      this.db
        .update(userHardcoverSettings)
        .set({
          encryptedToken: nextEncryptedToken,
          hardcoverUserId: nextHardcoverUserId,
          hardcoverUsername: nextHardcoverUsername,
          enabled: nextEnabled,
          autoSync: nextAutoSync,
          minProgressPercent: nextMinProgress,
          minMatchConfidence: nextMinMatchConfidence,
          lastError: nextLastError,
          updatedAt: nowIso,
        })
        .where(eq(userHardcoverSettings.userId, userId))
        .run();
    } else {
      this.db
        .insert(userHardcoverSettings)
        .values({
          userId,
          encryptedToken: nextEncryptedToken,
          hardcoverUserId: nextHardcoverUserId,
          hardcoverUsername: nextHardcoverUsername,
          enabled: nextEnabled,
          autoSync: nextAutoSync,
          minProgressPercent: nextMinProgress,
          minMatchConfidence: nextMinMatchConfidence,
          lastSyncedAt: null,
          lastError: nextLastError,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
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
    limit = 8
  ): Promise<HardcoverBookCandidate[]> {
    const resolved = this.getClientForUser(userId);
    if (!resolved) {
      throw new HardcoverApiError('Hardcover is not connected for this user', {
        isAuthError: true,
      });
    }
    const trimmed = query.trim();
    const normalized = normalizeHardcoverSearchQuery(trimmed);
    const results = await resolved.client.searchBooks(normalized, limit);
    if (results.length > 0 || normalized === trimmed) {
      return results;
    }
    return resolved.client.searchBooks(trimmed, limit);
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
  ): Promise<{ mapping: SerializedHardcoverBookMapping; syncResult?: SyncBookResult }> {
    const nowIso = new Date().toISOString();
    const existing = this.db
      .select()
      .from(userHardcoverBooks)
      .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId)))
      .get();

    const changedBook = existing && existing.hardcoverBookId !== input.hardcoverBookId;
    const changedEdition =
      existing && existing.hardcoverEditionId !== (input.hardcoverEditionId ?? null);
    const resetSyncState = Boolean(changedBook || changedEdition);

    if (existing) {
      this.db
        .update(userHardcoverBooks)
        .set({
          hardcoverBookId: input.hardcoverBookId,
          hardcoverEditionId: input.hardcoverEditionId ?? null,
          hardcoverSlug: input.hardcoverSlug ?? existing.hardcoverSlug,
          hardcoverTitle: input.hardcoverTitle ?? existing.hardcoverTitle,
          hardcoverUserBookId: changedBook ? null : existing.hardcoverUserBookId,
          hardcoverReadId: changedBook ? null : existing.hardcoverReadId,
          matchMethod: 'manual',
          editionAudioSeconds: input.editionAudioSeconds ?? null,
          editionPages: input.editionPages ?? null,
          lastSyncedPositionSec: resetSyncState ? null : existing.lastSyncedPositionSec,
          lastSyncedFinished: resetSyncState ? false : existing.lastSyncedFinished,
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
        .run();
    }

    if (input.syncNow) {
      const syncResult = await this.syncBook(userId, bookId, { force: true });
      const updated = this.getBookMapping(userId, bookId)!;
      return { mapping: updated, syncResult };
    }

    return { mapping: this.getBookMapping(userId, bookId)! };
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
    if (!settings?.enabled || !settings.autoSync || !settings.encryptedToken) {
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
    const existingTimer = this.pendingTimers.get(key);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.pendingTimers.delete(key);
    }

    const runNow = () => {
      this.pendingTimers.delete(key);
      if (this.lastAutoSyncState.size >= 2000) {
        const oldestKey = this.lastAutoSyncState.keys().next().value;
        if (oldestKey !== undefined) this.lastAutoSyncState.delete(oldestKey);
      }
      this.lastAutoSyncState.set(key, { atMs: Date.now(), percent });
      void this.syncBook(userId, bookId, { force: finishedChanged }).catch(() => {
        // Errors are already persisted on mapping/settings
      });
    };

    if (finishedChanged) {
      // Milestone change: sync right away (non-blocking)
      const timer = setTimeout(runNow, this.config.NODE_ENV === 'test' ? 0 : 250);
      this.pendingTimers.set(key, timer);
      return;
    }

    const prev = this.lastAutoSyncState.get(key);
    const now = Date.now();
    const elapsed = prev ? now - prev.atMs : Infinity;
    const deltaPercent = prev ? Math.abs(percent - prev.percent) : Infinity;

    if (elapsed >= AUTO_SYNC_THROTTLE_MS || deltaPercent >= AUTO_SYNC_DELTA_PERCENT) {
      const delay = this.config.NODE_ENV === 'test' ? 0 : AUTO_SYNC_DEBOUNCE_MS;
      const timer = setTimeout(runNow, delay);
      this.pendingTimers.set(key, timer);
    }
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
        matchedBook = idCandidates[0]!;
        matchedEdition = pickBestEdition(matchedBook.editions, {
          localDurationSec: book.durationSec,
          asin: cleanAsin,
          isbn: cleanIsbn,
        });
        const matchedByAsin =
          cleanAsin && matchedEdition && normalizeIdentifier(matchedEdition.asin) === cleanAsin;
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
      lastSyncedAt: null,
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.db.insert(userHardcoverBooks).values(row).run();
    return row;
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
    const resolved = this.getClientForUser(userId);
    if (!resolved) {
      return { status: 'failed', message: 'Hardcover is not connected', mapping: null };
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
    if (!auth || !canAccessBook(auth, book) || (book.trashedAt !== null && auth.role !== 'admin')) {
      return { status: 'skipped', message: 'Book is not accessible', mapping: null };
    }

    const prog = this.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, userId), eq(progress.bookId, bookId)))
      .get();

    if (!prog) {
      return {
        status: 'skipped',
        message: 'No listening progress yet',
        mapping: this.getBookMapping(userId, bookId),
      };
    }

    const offsetSec =
      opts?.trackOffsetSec !== undefined
        ? opts.trackOffsetSec
        : computeSingleProgressTrackOffset(this.db, prog);
    const overallPositionSec = Math.max(0, offsetSec + prog.positionSec);
    const durationSec = Math.max(0, book.durationSec || 0);
    const percent = prog.isFinished
      ? 100
      : durationSec > 0
        ? (overallPositionSec / durationSec) * 100
        : 0;

    if (
      !opts?.force &&
      !prog.isFinished &&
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
      if (
        existingRow &&
        isHardcoverSyncUpToDate(existingRow, {
          overallPositionSec,
          isFinished: prog.isFinished,
        })
      ) {
        return {
          status: 'skipped',
          message: 'Already up to date',
          mapping: serializeHardcoverMapping(existingRow),
        };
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

      // Fetch remote user_book state if we don't have IDs yet
      let remoteUserBookId = mapping.hardcoverUserBookId;
      let remoteReadId = mapping.hardcoverReadId;
      let startedAt: string | null | undefined;

      if (!remoteUserBookId || !remoteReadId) {
        opts?.onStage?.('Checking Hardcover shelf…');
        const remote = await client.getUserBook(mapping.hardcoverBookId, {
          signal: opts?.signal,
          onStatus: opts?.onStage,
          stepLabel: 'Checking Hardcover shelf',
        });
        if (remote) {
          remoteUserBookId = remote.id;
          if (remote.latestRead) {
            remoteReadId = remote.latestRead.id;
            startedAt = remote.latestRead.startedAt;
          }
        }
      }

      const payload = computeHardcoverProgressPayload({
        overallPositionSec,
        durationSec,
        isFinished: prog.isFinished,
        finishedAt: prog.finishedAt,
        editionAudioSeconds: mapping.editionAudioSeconds,
        editionPages: mapping.editionPages,
      });

      opts?.onStage?.('Updating Hardcover status…');
      const userBookId = await client.upsertUserBook(
        {
          existingUserBookId: remoteUserBookId,
          bookId: mapping.hardcoverBookId,
          editionId: mapping.hardcoverEditionId,
          statusId: payload.statusId,
        },
        {
          signal: opts?.signal,
          onStatus: opts?.onStage,
          stepLabel: 'Updating Hardcover status',
        }
      );

      const todayIso = new Date().toISOString().slice(0, 10);
      opts?.onStage?.('Updating reading progress…');
      const readId = await client.upsertUserBookRead(
        {
          userBookId,
          existingReadId: remoteReadId,
          editionId: mapping.hardcoverEditionId,
          progressSeconds: payload.progressSeconds,
          progressPages: payload.progressPages,
          startedAt: startedAt ?? todayIso,
          finishedAt: payload.finishedAt ?? null,
        },
        {
          signal: opts?.signal,
          onStatus: opts?.onStage,
          stepLabel: 'Updating reading progress',
        }
      );

      const nowIso = new Date().toISOString();
      const mappingId = mapping.id;
      this.db.transaction((tx) => {
        tx.update(userHardcoverBooks)
          .set({
            hardcoverUserBookId: userBookId,
            hardcoverReadId: readId,
            lastSyncedPositionSec: overallPositionSec,
            lastSyncedFinished: prog.isFinished,
            lastSyncedAt: nowIso,
            lastError: null,
            updatedAt: nowIso,
          })
          .where(eq(userHardcoverBooks.id, mappingId))
          .run();

        tx.update(userHardcoverSettings)
          .set({
            lastSyncedAt: nowIso,
            lastError: null,
            updatedAt: nowIso,
          })
          .where(eq(userHardcoverSettings.userId, userId))
          .run();
      });

      const updated = this.getBookMapping(userId, bookId);
      const label = prog.isFinished
        ? 'Marked as Read on Hardcover'
        : `Synced ${Math.round(percent)}% to Hardcover`;
      return { status: 'succeeded', message: label, mapping: updated };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      const msg = err instanceof Error ? err.message : 'Hardcover sync failed';
      const nowIso = new Date().toISOString();
      this.db.transaction((tx) => {
        if (mapping) {
          tx.update(userHardcoverBooks)
            .set({ lastError: msg, updatedAt: nowIso })
            .where(eq(userHardcoverBooks.id, mapping.id))
            .run();
        }
        tx.update(userHardcoverSettings)
          .set({ lastError: msg, updatedAt: nowIso })
          .where(eq(userHardcoverSettings.userId, userId))
          .run();
      });

      return {
        status: 'failed',
        message: msg,
        mapping: this.getBookMapping(userId, bookId),
      };
    }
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
          force: true,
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
          message: err instanceof Error ? err.message : 'Hardcover sync failed',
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
        stage: `Synced ${completedBooks}/${totalBooks}`,
        itemResult: builtItemResult,
      });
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
}
