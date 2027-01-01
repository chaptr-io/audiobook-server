import { eq, inArray } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  type Author,
  authors,
  type Book,
  books,
  type Narrator,
  narrators,
  type Series,
  series,
} from '../../db/schema';
import { isAbortError } from '../../lib/ffprobe';
import type { BatchJobItemResult, BatchJobState, EventBus } from '../events';
import type { ActiveBatchJobEntry } from './conflicts';
import type { BatchJobPauseState } from './pause-state';
import type { BatchQueueItem, BatchWorkerOutcome } from './runners/host';
import { createThrottledLibraryNotifier } from './throttled-library-notify';

export interface SequentialRunnerHost {
  db: AppDatabase;
  events: EventBus;
  jobs: Map<string, BatchJobState>;
  activeJobs: Map<string, ActiveBatchJobEntry>;
  lastTelemetryEmitMs: Map<string, number>;
  isPauseRequested: (jobId: string) => boolean;
  pauseJobAtBoundary: (jobId: string, pauseState: BatchJobPauseState) => BatchJobState;
  clearJobTelemetry: (job: BatchJobState) => void;
  persistJobSnapshotIfDue: (job: BatchJobState) => void;
  emitBatchProgress: (job: BatchJobState) => void;
  cloneJob: (job: BatchJobState, maxResults?: number) => BatchJobState;
}

async function runSequentialItems<TItem extends { id: string }, TOptions>(
  host: SequentialRunnerHost,
  params: {
    jobId: string;
    queue: BatchQueueItem<TOptions>[];
    chunkSize: number;
    preload: (chunkIds: string[]) => TItem[];
    loadOne: (itemId: string) => TItem | undefined;
    getTitle: (row: TItem | undefined, itemId: string) => string;
    worker: (
      itemId: string,
      row: TItem | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<BatchWorkerOutcome>;
    signal: AbortSignal;
    clearTelemetry: boolean;
    onItemFinished?: (
      itemResult: BatchJobItemResult,
      row: TItem | undefined,
      itemId: string,
      notifier: ReturnType<typeof createThrottledLibraryNotifier>
    ) => void;
    onJobFinished?: (
      done: BatchJobState,
      notifier: ReturnType<typeof createThrottledLibraryNotifier>
    ) => void;
    flushOnPause: boolean;
    concurrency?: number;
  }
): Promise<BatchJobState> {
  const {
    jobId,
    queue,
    chunkSize,
    preload,
    loadOne,
    getTitle,
    worker,
    signal,
    clearTelemetry,
    onItemFinished,
    onJobFinished,
    flushOnPause,
    concurrency = 1,
  } = params;
  try {
    const rowsById = new Map<string, TItem>();
    let loadedChunkStart = -1;
    const loadChunk = (startIdx: number) => {
      rowsById.clear();
      const chunkIds = queue.slice(startIdx, startIdx + chunkSize).map((item) => item.id);
      if (chunkIds.length === 0) return;
      for (const row of preload(chunkIds)) {
        rowsById.set(row.id, row);
      }
    };
    const ensureChunkLoaded = (idx: number) => {
      const chunkStart = Math.floor(idx / chunkSize) * chunkSize;
      if (chunkStart !== loadedChunkStart) {
        loadedChunkStart = chunkStart;
        loadChunk(chunkStart);
      }
    };

    let cancelled = false;
    const libraryNotifier = createThrottledLibraryNotifier((reason, bId, lId) =>
      host.events.emitLibraryUpdated(reason, bId, lId)
    );
    let lastEmitAt = 0;
    const emitThrottled = (job: BatchJobState, force = false) => {
      const now = Date.now();
      if (force || now - lastEmitAt >= 200) {
        lastEmitAt = now;
        host.emitBatchProgress(job);
      }
    };

    const maxConcurrency = Math.max(1, Math.floor(concurrency));
    const activeItems = new Map<string, string>();
    const syncActiveBook = (job: BatchJobState) => {
      const first = activeItems.entries().next().value as [string, string] | undefined;
      job.currentBookId = first ? first[0] : null;
      job.currentBookTitle = first ? first[1] : null;
    };

    let nextIdx = 0;

    const runWorker = async () => {
      while (true) {
        if (signal.aborted) {
          cancelled = true;
          break;
        }
        if (host.isPauseRequested(jobId)) {
          break;
        }

        const idx = nextIdx;
        if (idx >= queue.length) {
          break;
        }
        nextIdx = idx + 1;

        ensureChunkLoaded(idx);

        const item = queue[idx]!;
        const itemId = item.id;
        let row = rowsById.get(itemId);
        if (row === undefined && !rowsById.has(itemId)) {
          row = loadOne(itemId);
          if (row) rowsById.set(itemId, row);
        }
        const title = getTitle(row, itemId);

        activeItems.set(itemId, title);
        const current = host.jobs.get(jobId)!;
        syncActiveBook(current);
        current.percent = Math.round(
          (current.completedBooks / Math.max(1, current.totalBooks)) * 100
        );
        emitThrottled(current, idx === 0);

        let itemResult: BatchJobItemResult;
        try {
          const outcome = await worker(itemId, row, signal, item.options);
          itemResult = {
            bookId: itemId,
            title,
            status: outcome.status,
            message: outcome.message,
            ...(outcome.details && outcome.details.length > 0 ? { details: outcome.details } : {}),
          };
        } catch (err) {
          activeItems.delete(itemId);
          if (isAbortError(err) || signal.aborted) {
            cancelled = true;
            break;
          }
          itemResult = {
            bookId: itemId,
            title,
            status: 'failed',
            message: err instanceof Error ? err.message : String(err),
          };
        }
        activeItems.delete(itemId);

        const next = host.jobs.get(jobId)!;
        syncActiveBook(next);
        if (clearTelemetry && activeItems.size === 0) {
          host.clearJobTelemetry(next);
        }
        next.results.push(itemResult);
        next.completedBooks++;
        if (itemResult.status === 'succeeded') next.succeededCount++;
        else if (itemResult.status === 'skipped') next.skippedCount++;
        else next.failedCount++;
        next.percent = Math.round((next.completedBooks / Math.max(1, next.totalBooks)) * 100);
        host.persistJobSnapshotIfDue(next);
        emitThrottled(next, next.completedBooks >= next.totalBooks);

        onItemFinished?.(itemResult, row, itemId, libraryNotifier);

        if (signal.aborted) {
          if (next.completedBooks < queue.length) {
            cancelled = true;
          }
          break;
        }
      }
    };

    const workerCount = Math.min(maxConcurrency, queue.length);
    if (workerCount > 0) {
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    }

    if (host.isPauseRequested(jobId) && !signal.aborted && nextIdx < queue.length) {
      if (flushOnPause) {
        libraryNotifier.flush();
      }
      const next = host.jobs.get(jobId)!;
      return host.pauseJobAtBoundary(jobId, {
        kind: next.kind,
        queue: queue.slice(nextIdx),
      } as BatchJobPauseState);
    }

    const done = host.jobs.get(jobId)!;
    if (signal.aborted && done.completedBooks < queue.length) {
      cancelled = true;
    }
    done.currentBookId = null;
    done.currentBookTitle = null;
    if (clearTelemetry) host.clearJobTelemetry(done);
    done.finishedAt = new Date().toISOString();
    if (cancelled) {
      done.status = 'cancelled';
      done.percent = Math.round((done.completedBooks / Math.max(1, done.totalBooks)) * 100);
    } else {
      done.status = 'completed';
      done.percent = 100;
    }
    host.emitBatchProgress(done);

    onJobFinished?.(done, libraryNotifier);

    return host.cloneJob(done);
  } catch (err) {
    const failed = host.jobs.get(jobId)!;
    failed.status = 'failed';
    failed.currentBookId = null;
    failed.currentBookTitle = null;
    if (clearTelemetry) host.clearJobTelemetry(failed);
    failed.error = err instanceof Error ? err.message : String(err);
    failed.finishedAt = new Date().toISOString();
    host.emitBatchProgress(failed);
    return host.cloneJob(failed);
  } finally {
    host.lastTelemetryEmitMs.delete(jobId);
    host.activeJobs.delete(jobId);
  }
}

function runSequentialEntityJob<TEntity extends { id: string; name: string }, TOptions>(
  host: SequentialRunnerHost,
  jobId: string,
  queue: BatchQueueItem<TOptions>[],
  preload: (chunkIds: string[]) => TEntity[],
  loadOne: (entityId: string) => TEntity | undefined,
  worker: (
    entityId: string,
    entityRow: TEntity | undefined,
    signal: AbortSignal,
    options: TOptions
  ) => Promise<BatchWorkerOutcome>,
  signal: AbortSignal
): Promise<BatchJobState> {
  return runSequentialItems<TEntity, TOptions>(host, {
    jobId,
    queue,
    chunkSize: 200,
    preload,
    loadOne,
    getTitle: (row, id) => row?.name ?? id,
    worker,
    signal,
    clearTelemetry: false,
    onItemFinished: (itemResult, _row, _id, notifier) => {
      if (itemResult.status === 'succeeded') {
        notifier.notify('entity_updated');
      }
    },
    onJobFinished: (_done, notifier) => {
      notifier.flush();
    },
    flushOnPause: true,
  });
}

export function runSequentialSeriesJob<TOptions>(
  host: SequentialRunnerHost,
  jobId: string,
  queue: BatchQueueItem<TOptions>[],
  worker: (
    seriesId: string,
    seriesRow: Series | undefined,
    signal: AbortSignal,
    options: TOptions
  ) => Promise<BatchWorkerOutcome>,
  signal: AbortSignal
): Promise<BatchJobState> {
  return runSequentialEntityJob(
    host,
    jobId,
    queue,
    (chunkIds) => host.db.select().from(series).where(inArray(series.id, chunkIds)).all(),
    (id) => host.db.select().from(series).where(eq(series.id, id)).get(),
    worker,
    signal
  );
}

export function runSequentialAuthorJob<TOptions>(
  host: SequentialRunnerHost,
  jobId: string,
  queue: BatchQueueItem<TOptions>[],
  worker: (
    authorId: string,
    author: Author | undefined,
    signal: AbortSignal,
    options: TOptions
  ) => Promise<BatchWorkerOutcome>,
  signal: AbortSignal
): Promise<BatchJobState> {
  return runSequentialEntityJob(
    host,
    jobId,
    queue,
    (chunkIds) => host.db.select().from(authors).where(inArray(authors.id, chunkIds)).all(),
    (id) => host.db.select().from(authors).where(eq(authors.id, id)).get(),
    worker,
    signal
  );
}

export function runSequentialNarratorJob<TOptions>(
  host: SequentialRunnerHost,
  jobId: string,
  queue: BatchQueueItem<TOptions>[],
  worker: (
    narratorId: string,
    narrator: Narrator | undefined,
    signal: AbortSignal,
    options: TOptions
  ) => Promise<BatchWorkerOutcome>,
  signal: AbortSignal
): Promise<BatchJobState> {
  return runSequentialEntityJob(
    host,
    jobId,
    queue,
    (chunkIds) => host.db.select().from(narrators).where(inArray(narrators.id, chunkIds)).all(),
    (id) => host.db.select().from(narrators).where(eq(narrators.id, id)).get(),
    worker,
    signal
  );
}

export function runSequentialBookJob<TOptions>(
  host: SequentialRunnerHost,
  jobId: string,
  queue: BatchQueueItem<TOptions>[],
  worker: (
    bookId: string,
    book: Book | undefined,
    signal: AbortSignal,
    options: TOptions
  ) => Promise<BatchWorkerOutcome>,
  completionReason: 'book_updated' | 'scan',
  signal: AbortSignal,
  options?: { notifyPerItem?: boolean; concurrency?: number }
): Promise<BatchJobState> {
  return runSequentialItems<Book, TOptions>(host, {
    jobId,
    queue,
    chunkSize: 100,
    preload: (chunkIds) => host.db.select().from(books).where(inArray(books.id, chunkIds)).all(),
    loadOne: (bookId) => host.db.select().from(books).where(eq(books.id, bookId)).get(),
    getTitle: (book, bookId) => book?.title ?? bookId,
    worker,
    signal,
    clearTelemetry: true,
    concurrency: options?.concurrency,
    onItemFinished: options?.notifyPerItem
      ? (itemResult, book, bookId, notifier) => {
          if (itemResult.status === 'succeeded' || completionReason === 'scan') {
            notifier.notify(completionReason, bookId, book?.libraryId ?? undefined);
          }
        }
      : undefined,
    onJobFinished: (done, notifier) => {
      if (options?.notifyPerItem) {
        notifier.flush();
      } else if (
        done.succeededCount > 0 ||
        (completionReason === 'scan' && done.completedBooks > 0)
      ) {
        host.events.emitLibraryUpdated(completionReason);
      }
    },
    flushOnPause: Boolean(options?.notifyPerItem),
  });
}
