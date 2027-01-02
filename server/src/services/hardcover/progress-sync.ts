import { and, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import { books, progress, type UserHardcoverSettingsRow } from '../../db/schema';
import { HardcoverApiError, type HardcoverClient } from '../../lib/hardcover';
import { canAccessBook } from '../../lib/permissions';
import { computeProgressTrackOffsets } from '../../lib/progress-offset';
import { recordActivity } from '../activity-log';
import { buildItemDetails, formatBatchDuration } from '../batch/result-details';
import type { BatchJobItemResult } from '../events';
import { decryptSettingsToken, getSettingsRow, loadUserAuthContext } from './auth-settings';
import type { SyncBookResult } from './mapping';

export const AUTO_SYNC_THROTTLE_MS = 2 * 60 * 1000; // 2 minutes
export const AUTO_SYNC_DEBOUNCE_MS = 4_000; // 4 seconds
export const AUTO_SYNC_DELTA_PERCENT = 5;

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

export interface PendingSyncTimerEntry {
  timer: ReturnType<typeof setTimeout>;
  force: boolean;
}

export interface AutoSyncStateEntry {
  atMs: number;
  percent: number;
}

export function clearPendingTimersForUser(
  pendingTimers: Map<string, PendingSyncTimerEntry>,
  userId: string
): void {
  const prefix = `${userId}:`;
  for (const [key, entry] of pendingTimers) {
    if (key.startsWith(prefix)) {
      clearTimeout(entry.timer);
      pendingTimers.delete(key);
    }
  }
}

export function scheduleDebouncedProgressSync(
  deps: {
    config: AppConfig;
    db: AppDatabase;
    pendingTimers: Map<string, PendingSyncTimerEntry>;
    lastAutoSyncState: Map<string, AutoSyncStateEntry>;
    syncBook: (userId: string, bookId: string, opts?: { force?: boolean }) => Promise<unknown>;
  },
  userId: string,
  bookId: string,
  snapshot: ProgressSyncSnapshot
): void {
  const { config, db, pendingTimers, lastAutoSyncState } = deps;
  const settings = getSettingsRow(db, userId);
  if (!settings?.enabled || !settings.autoSync || !decryptSettingsToken(config, settings)) {
    return;
  }

  let rawDuration = snapshot.durationSec;
  if (rawDuration === undefined) {
    const book = db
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
    (durationSec > 0 ? percent >= settings.minProgressPercent : snapshot.overallPositionSec >= 60);

  if (!finishedChanged && !meetsThreshold) {
    return;
  }

  const key = `${userId}:${bookId}`;
  const existingEntry = pendingTimers.get(key);
  // Preserve an existing pending milestone (force: true) timer when a non-milestone tick arrives
  if (existingEntry && existingEntry.force && !finishedChanged) {
    return;
  }

  const runNow = (forceRun: boolean) => {
    pendingTimers.delete(key);
    const liveSettings = getSettingsRow(db, userId);
    if (
      !liveSettings?.enabled ||
      !liveSettings.autoSync ||
      !decryptSettingsToken(config, liveSettings)
    ) {
      return;
    }
    if (lastAutoSyncState.size >= 2000) {
      const oldestKey = lastAutoSyncState.keys().next().value;
      if (oldestKey !== undefined) lastAutoSyncState.delete(oldestKey);
    }
    lastAutoSyncState.set(key, { atMs: Date.now(), percent });
    void deps.syncBook(userId, bookId, { force: forceRun }).catch(() => {
      // Errors are already persisted on mapping/settings
    });
  };

  if (finishedChanged) {
    if (existingEntry) {
      clearTimeout(existingEntry.timer);
      pendingTimers.delete(key);
    }
    // Milestone change: sync right away (non-blocking)
    const timer = setTimeout(() => runNow(true), config.NODE_ENV === 'test' ? 0 : 250);
    pendingTimers.set(key, { timer, force: true });
    return;
  }

  const prev = lastAutoSyncState.get(key);
  const now = Date.now();
  const elapsed = prev ? now - prev.atMs : Infinity;
  const deltaPercent = prev ? Math.abs(percent - prev.percent) : Infinity;

  if (elapsed >= AUTO_SYNC_THROTTLE_MS || deltaPercent >= AUTO_SYNC_DELTA_PERCENT) {
    if (existingEntry) {
      clearTimeout(existingEntry.timer);
      pendingTimers.delete(key);
    }
    const delay = config.NODE_ENV === 'test' ? 0 : AUTO_SYNC_DEBOUNCE_MS;
    const timer = setTimeout(() => runNow(false), delay);
    pendingTimers.set(key, { timer, force: false });
  }
}

export async function syncAllBooksForUser(
  deps: {
    db: AppDatabase;
    getClientForUser: (
      userId: string
    ) => { client: HardcoverClient; settings: UserHardcoverSettingsRow } | null;
    syncBook: (
      userId: string,
      bookId: string,
      opts?: {
        force?: boolean;
        skipIfUnchanged?: boolean;
        signal?: AbortSignal;
        trackOffsetSec?: number;
        onStage?: (stage: string) => void;
      }
    ) => Promise<SyncBookResult>;
  },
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
  const { db } = deps;
  const resolved = deps.getClientForUser(userId);
  if (!resolved) {
    throw new HardcoverApiError('Hardcover is not connected for this user', {
      isAuthError: true,
    });
  }

  const auth = loadUserAuthContext(db, userId);
  if (!auth) {
    throw new HardcoverApiError('User not found', { isAuthError: true });
  }

  const rows = db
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
    db,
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
      result = await deps.syncBook(userId, row.bookId, {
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
  recordActivity(db, {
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
