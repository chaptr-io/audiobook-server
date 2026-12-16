import type { Database } from 'bun:sqlite';
import { eq, inArray } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { type Author, authors, type Book, books, type Series, series } from '../db/schema';
import type { AudibleRegion, FetchLike } from '../lib/audible';
import type { SilenceDetectOptions, SilenceDetectResult } from '../lib/chapters';
import { generateId } from '../lib/crypto';
import { isAbortError } from '../lib/ffprobe';
import type { AppDependencies } from '../types';
import type {
  CreateBackupOptions,
  CreateBackupResult,
  StageRestoreOptions,
  StageRestoreResult,
} from './backup';
import {
  startBatchCheckAuthorsAudible,
  startBatchCheckSeriesAudible,
  startBatchMatchAuthors,
  startBatchQuickMatch,
} from './batch/runners/audible-jobs';
import {
  type BatchDeleteJobOptions,
  startBatchDeleteJob,
  startInboxDeleteJob,
  startPruneMissingJob,
  startRecycleDeleteJob,
  startRecycleRestoreJob,
} from './batch/runners/cleanup-jobs';
import { type BatchConvertJobOptions, startBatchConvertJob } from './batch/runners/convert-jobs';
import type {
  BatchJobHost,
  BatchQueueItem,
  BookTelemetryUpdate,
  InboxScanResult,
} from './batch/runners/host';
import {
  startBackupJob,
  startBackupRestoreJob,
  startHardcoverSync,
} from './batch/runners/maintenance-jobs';
import {
  startBatchAnalyzeLoudness,
  startBatchCheckFileMetadata,
  startBatchEmbed,
  startBatchImportFileMetadata,
  startBatchRescan,
  startBatchSyncSidecars,
  startDetectSilenceJob,
} from './batch/runners/metadata-jobs';
import {
  pruneInboxScanResultsFromCache,
  startBatchOrganize,
  startInboxImportJob,
  startInboxScanJob,
} from './batch/runners/organize-inbox-jobs';
import { startBatchRefreshRatings } from './batch/runners/refresh-ratings';
import {
  type BatchCheckFileMetadataOptions,
  type BatchEmbedOptions,
  type BatchImportFileMetadataOptions,
  type BatchMatchAuthorsOptions,
  type BatchQuickMatchOptions,
  type BatchRefreshRatingsOptions,
  type BatchRescanOptions,
  type BatchSyncSidecarsOptions,
  type CancelBatchJobOutcome,
  isBatchJobActive,
  QUICK_MATCH_OVERWRITE_FIELDS,
  type QuickMatchOverwriteField,
} from './batch/types';
import type { MetadataEmbedder } from './embedder';
import type { BatchJobItemResult, BatchJobKind, BatchJobState, EventBus } from './events';
import type { HardcoverSyncService } from './hardcover-sync';
import {
  type InboxDeleteItemInput,
  type InboxStagedItem,
  invalidateInboxListingCache,
  loadPersistedInboxScanCache,
  prunePersistedInboxScanCache,
  updatePersistedInboxScanItems,
} from './inbox';
import type { InternalOrganizePlan } from './organizer';
import type { RecycleBinSource } from './recycle-bin';
import type { LibraryScanner } from './scanner';

export {
  type BatchCheckFileMetadataOptions,
  type BatchEmbedOptions,
  type BatchImportFileMetadataOptions,
  type BatchMatchAuthorsOptions,
  type BatchQuickMatchOptions,
  type BatchRefreshRatingsOptions,
  type BatchRescanOptions,
  type BatchSyncSidecarsOptions,
  type CancelBatchJobOutcome,
  type InboxScanResult,
  QUICK_MATCH_OVERWRITE_FIELDS,
  type QuickMatchOverwriteField,
};

const MAX_RETAINED_JOBS = 20;
const TELEMETRY_EMIT_INTERVAL_MS = 200;

interface ActiveBatchJobEntry {
  kind: BatchJobKind;
  promise: Promise<BatchJobState>;
  abortController: AbortController;
  cancelRequested: boolean;
  enqueue?: (ids: string[], options: unknown) => number;
}

export class BatchJobManager {
  private readonly jobs = new Map<string, BatchJobState>();
  private readonly activeJobs = new Map<string, ActiveBatchJobEntry>();
  private readonly organizingLibraryIds = new Set<string>();
  private readonly lastTelemetryEmitMs = new Map<string, number>();
  private readonly inboxScanResults = new Map<string, InboxScanResult>();
  private latestInboxScanJobId: string | null = null;
  private readonly silenceDetectResults = new Map<
    string,
    { bookId: string; result: SilenceDetectResult }
  >();
  private readonly backupResults = new Map<string, CreateBackupResult>();
  private readonly backupRestoreResults = new Map<string, StageRestoreResult>();
  private readonly host: BatchJobHost;

  constructor(
    private readonly config: AppConfig,
    private readonly db: AppDatabase,
    private readonly sqlite: Database,
    private readonly scanner: LibraryScanner,
    private readonly embedder: MetadataEmbedder,
    private readonly events: EventBus,
    private readonly getFetchFn: () => FetchLike
  ) {
    this.host = {
      config: this.config,
      db: this.db,
      sqlite: this.sqlite,
      scanner: this.scanner,
      embedder: this.embedder,
      events: this.events,
      organizingLibraryIds: this.organizingLibraryIds,
      lastTelemetryEmitMs: this.lastTelemetryEmitMs,
      inboxScanResults: this.inboxScanResults,
      silenceDetectResults: this.silenceDetectResults,
      backupResults: this.backupResults,
      backupRestoreResults: this.backupRestoreResults,
      getFetchFn: () => this.getFetchFn(),
      setLatestInboxScanJobId: (jobId) => {
        this.latestInboxScanJobId = jobId;
      },
      getJobRef: (jobId) => this.jobs.get(jobId),
      cloneJob: (job) => this.cloneJob(job),
      getActiveJobs: () => this.getActiveJobs(),
      hasActiveJobKind: (kinds) => this.hasActiveJobKind(kinds),
      cleanupActiveJob: (jobId) => {
        this.lastTelemetryEmitMs.delete(jobId);
        this.activeJobs.delete(jobId);
      },
      applyBookTelemetry: (job, update) => this.applyBookTelemetry(job, update),
      clearJobTelemetry: (job) => this.clearJobTelemetry(job),
      launchJob: (kind, totalBooks, runner, enqueue, ownerUserId, initialCurrent) =>
        this.launchJob(kind, totalBooks, runner, enqueue, ownerUserId, initialCurrent),
      launchQueueableJob: (kind, ids, options, runner) =>
        this.launchQueueableJob(kind, ids, options, runner),
      runSequentialJob: (jobId, queue, worker, completionReason, signal) =>
        this.runSequentialJob(jobId, queue, worker, completionReason, signal),
      runSequentialSeriesJob: (jobId, queue, worker, signal) =>
        this.runSequentialSeriesJob(jobId, queue, worker, signal),
      runSequentialAuthorJob: (jobId, queue, worker, signal) =>
        this.runSequentialAuthorJob(jobId, queue, worker, signal),
    };
  }

  isOrganizingLibrary(libraryId?: string): boolean {
    if (!libraryId) {
      return this.organizingLibraryIds.size > 0;
    }
    return this.organizingLibraryIds.has(libraryId);
  }

  getOrganizingLibraryIds(): ReadonlySet<string> {
    return new Set(this.organizingLibraryIds);
  }

  listJobs(options?: { maxResults?: number }): BatchJobState[] {
    const maxResults = options?.maxResults;
    return Array.from(this.jobs.values())
      .map((j) => this.cloneJob(j, maxResults))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  getActiveJobs(options?: { maxResults?: number }): BatchJobState[] {
    const maxResults = options?.maxResults;
    return Array.from(this.jobs.values())
      .filter((j) => isBatchJobActive(j.status))
      .map((j) => this.cloneJob(j, maxResults))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  hasActiveJobKind(kinds: readonly BatchJobKind[]): BatchJobState | null {
    for (const job of this.getActiveJobs()) {
      if (kinds.includes(job.kind)) {
        return job;
      }
    }
    return null;
  }

  getJob(jobId: string): BatchJobState | null {
    const job = this.jobs.get(jobId);
    return job ? this.cloneJob(job) : null;
  }

  getSilenceDetectResult(jobId: string): { bookId: string; result: SilenceDetectResult } | null {
    return this.silenceDetectResults.get(jobId) ?? null;
  }

  getBackupResult(jobId: string): CreateBackupResult | null {
    return this.backupResults.get(jobId) ?? null;
  }

  getLatestSilenceDetectForBook(
    bookId: string
  ):
    | { status: 'running'; job: BatchJobState }
    | { status: 'completed'; jobId: string; result: SilenceDetectResult }
    | null {
    for (const job of this.jobs.values()) {
      if (
        job.kind === 'detect_silence' &&
        (job.status === 'running' || job.status === 'cancelling') &&
        job.currentBookId === bookId
      ) {
        return { status: 'running', job: this.cloneJob(job) };
      }
    }

    let latest: { jobId: string; result: SilenceDetectResult } | null = null;
    for (const [jobId, entry] of this.silenceDetectResults.entries()) {
      if (entry.bookId === bookId) {
        latest = { jobId, result: entry.result };
      }
    }
    return latest ? { status: 'completed', jobId: latest.jobId, result: latest.result } : null;
  }

  clearSilenceDetectResultsForBook(bookId: string): void {
    for (const [jobId, entry] of this.silenceDetectResults.entries()) {
      if (entry.bookId === bookId) {
        this.silenceDetectResults.delete(jobId);
      }
    }
  }

  waitForJob(jobId: string): Promise<BatchJobState | null> {
    const active = this.activeJobs.get(jobId);
    if (active) return active.promise;
    return Promise.resolve(this.getJob(jobId));
  }

  async cancelJob(jobId: string, waitTimeoutMs = 5000): Promise<CancelBatchJobOutcome> {
    const entry = this.activeJobs.get(jobId);
    if (!entry) {
      const existing = this.jobs.get(jobId);
      if (existing) {
        return { outcome: 'not_running', job: this.cloneJob(existing) };
      }
      return { outcome: 'not_found' };
    }

    if (!entry.cancelRequested) {
      entry.cancelRequested = true;
      const job = this.jobs.get(jobId);
      if (job && job.status === 'running') {
        job.status = 'cancelling';
        this.events.emitBatchProgress(job);
      }
      entry.abortController.abort();
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const settled = await Promise.race([
      entry.promise.then((job) => ({ finished: true as const, job })),
      new Promise<{ finished: false }>((resolveTimeout) => {
        timer = setTimeout(() => resolveTimeout({ finished: false }), waitTimeoutMs);
      }),
    ]).finally(() => {
      if (timer !== null) clearTimeout(timer);
    });

    if (settled.finished) {
      return {
        outcome: settled.job.status === 'cancelled' ? 'cancelled' : 'not_running',
        job: settled.job,
      };
    }

    const current = this.getJob(jobId);
    if (!current) {
      return { outcome: 'not_found' };
    }
    return { outcome: 'cancelling', job: current };
  }

  startBatchEmbed(bookIds: string[], options: BatchEmbedOptions = {}): BatchJobState {
    return startBatchEmbed(this.host, bookIds, options);
  }

  startBatchConvert(bookIds: string[], options: BatchConvertJobOptions): BatchJobState {
    return startBatchConvertJob(this.host, bookIds, options);
  }

  startBatchRescan(bookIds: string[], options: BatchRescanOptions = {}): BatchJobState {
    return startBatchRescan(this.host, bookIds, options);
  }

  startBatchImportFileMetadata(
    bookIds: string[],
    options: BatchImportFileMetadataOptions = {}
  ): BatchJobState {
    return startBatchImportFileMetadata(this.host, bookIds, options);
  }

  startBatchAnalyzeLoudness(bookIds: string[], options: { force?: boolean } = {}): BatchJobState {
    return startBatchAnalyzeLoudness(this.host, bookIds, options);
  }

  startBatchCheckFileMetadata(
    bookIds: string[],
    options: BatchCheckFileMetadataOptions = {}
  ): BatchJobState {
    return startBatchCheckFileMetadata(this.host, bookIds, options);
  }

  startBatchSyncSidecars(bookIds: string[], options: BatchSyncSidecarsOptions = {}): BatchJobState {
    return startBatchSyncSidecars(this.host, bookIds, options);
  }

  startBatchQuickMatch(bookIds: string[], options: BatchQuickMatchOptions = {}): BatchJobState {
    return startBatchQuickMatch(this.host, bookIds, options);
  }

  startBatchRefreshRatings(
    bookIds: string[],
    options: BatchRefreshRatingsOptions = {}
  ): BatchJobState {
    return startBatchRefreshRatings(this.host, bookIds, options);
  }

  startBatchCheckSeriesAudible(
    seriesIds: string[],
    options: {
      region?: AudibleRegion;
      onlyUnchecked?: boolean;
      updateOwnedRatings?: boolean;
      onlyMissingRatings?: boolean;
      updatedRatingBookIds?: Set<string>;
    } = {}
  ): BatchJobState {
    return startBatchCheckSeriesAudible(this.host, seriesIds, options);
  }

  startBatchCheckAuthorsAudible(
    authorIds: string[],
    options: { region?: AudibleRegion; onlyUnchecked?: boolean } = {}
  ): BatchJobState {
    return startBatchCheckAuthorsAudible(this.host, authorIds, options);
  }

  startBatchMatchAuthors(
    authorIds: string[],
    options: BatchMatchAuthorsOptions = {}
  ): BatchJobState {
    return startBatchMatchAuthors(this.host, authorIds, options);
  }

  startBatchOrganize(
    internalPlan: InternalOrganizePlan,
    options: { selectedBookIds?: string[] } = {}
  ): BatchJobState {
    return startBatchOrganize(this.host, internalPlan, options);
  }

  startInboxImportJob(
    items: InboxStagedItem[],
    options: {
      inboxPath: string;
      writeSidecar: boolean;
      analyzeLoudness?: boolean;
      triggeredByUserId?: string | null;
      triggeredByUsername?: string | null;
    }
  ): BatchJobState {
    return startInboxImportJob(this.host, items, options);
  }

  getInboxScanResult(jobId?: string): InboxScanResult | null {
    const targetId = jobId ?? this.latestInboxScanJobId;
    if (targetId) {
      const inMem = this.inboxScanResults.get(targetId);
      if (inMem) return inMem;
    }
    if (!jobId) {
      const persisted = loadPersistedInboxScanCache(this.db);
      if (persisted) {
        return {
          scannedAt: persisted.scannedAt,
          inboxPath: persisted.inboxPath,
          items: persisted.items,
        };
      }
    }
    return null;
  }

  updateLatestInboxScanItems(items: InboxStagedItem[]): void {
    updatePersistedInboxScanItems(this.db, items);
    const targetId = this.latestInboxScanJobId;
    if (!targetId) return;
    const cached = this.inboxScanResults.get(targetId);
    if (!cached) return;
    const normalizePath = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const cachedPaths = new Set(cached.items.map((it) => normalizePath(it.sourceRelativePath)));
    const incomingPaths = new Set(items.map((it) => normalizePath(it.sourceRelativePath)));
    if (
      cachedPaths.size !== incomingPaths.size ||
      [...incomingPaths].some((p) => !cachedPaths.has(p))
    ) {
      return;
    }
    this.inboxScanResults.set(targetId, { ...cached, items });
  }

  pruneInboxScanResults(sourceRelativePaths: string[]): void {
    pruneInboxScanResultsFromCache(this.inboxScanResults, sourceRelativePaths);
    prunePersistedInboxScanCache(this.db, sourceRelativePaths);
    invalidateInboxListingCache();
  }

  startInboxScanJob(
    options: {
      region?: AudibleRegion;
      autoQuickMatch?: boolean;
      force?: boolean;
      hardcoverToken?: string;
    } = {}
  ): BatchJobState {
    return startInboxScanJob(this.host, options);
  }

  startHardcoverSync(
    userId: string,
    hardcoverSync: HardcoverSyncService,
    options?: { force?: boolean }
  ): BatchJobState {
    return startHardcoverSync(this.host, userId, hardcoverSync, options);
  }

  startBackupJob(options: Omit<CreateBackupOptions, 'signal' | 'onProgress'>): BatchJobState {
    return startBackupJob(this.host, options);
  }

  startBackupRestoreJob(
    deps: AppDependencies,
    archivePath: string,
    options: Omit<StageRestoreOptions, 'signal' | 'onProgress' | 'deferRestart'> & {
      displayName?: string;
      deleteArchiveOnFinish?: boolean;
    }
  ): BatchJobState {
    return startBackupRestoreJob(this.host, deps, archivePath, options);
  }

  getBackupRestoreResult(jobId: string): StageRestoreResult | null {
    return this.backupRestoreResults.get(jobId) ?? null;
  }

  startBatchDeleteJob(bookIds: string[], options: BatchDeleteJobOptions): BatchJobState {
    return startBatchDeleteJob(this.host, bookIds, options);
  }

  startRecycleRestoreJob(
    bookIds: string[],
    actor?: { userId?: string | null; username?: string | null } | null
  ): BatchJobState {
    return startRecycleRestoreJob(this.host, bookIds, actor);
  }

  startRecycleDeleteJob(options: {
    bookIds?: string[];
    libraryId?: string;
    source?: RecycleBinSource;
  }): BatchJobState {
    return startRecycleDeleteJob(this.host, options);
  }

  startInboxDeleteJob(
    items: InboxDeleteItemInput[],
    options: {
      mode: 'recycle_bin' | 'permanent';
      actorUserId?: string | null;
      onDeletedPaths?: (paths: string[]) => void;
    }
  ): BatchJobState {
    return startInboxDeleteJob(this.host, items, options);
  }

  startPruneMissingJob(libraryId?: string): BatchJobState {
    return startPruneMissingJob(this.host, libraryId);
  }

  startDetectSilenceJob(
    bookId: string,
    bookTitle: string,
    trackInputs: Array<{ absPath: string; durationSec: number }>,
    options: SilenceDetectOptions = {}
  ): BatchJobState {
    return startDetectSilenceJob(this.host, bookId, bookTitle, trackInputs, options);
  }

  private enqueueIntoRunningJob<TOptions>(
    kind: BatchJobKind,
    ids: string[],
    options: TOptions
  ): BatchJobState | null {
    for (const [jobId, entry] of this.activeJobs.entries()) {
      if (entry.kind !== kind || entry.cancelRequested || !entry.enqueue) continue;
      const job = this.jobs.get(jobId);
      if (job?.status !== 'running') continue;

      const added = entry.enqueue(ids, options);
      if (added > 0) {
        job.totalBooks += added;
        job.percent = Math.round((job.completedBooks / Math.max(1, job.totalBooks)) * 100);
        this.events.emitBatchProgress(job);
      }
      return this.cloneJob(job);
    }
    return null;
  }

  private launchQueueableJob<TOptions>(
    kind: BatchJobKind,
    ids: string[],
    options: TOptions,
    runner: (
      jobId: string,
      queue: BatchQueueItem<TOptions>[],
      signal: AbortSignal
    ) => Promise<BatchJobState>
  ): BatchJobState {
    const uniqueIds = Array.from(new Set(ids));
    const existing = this.enqueueIntoRunningJob(kind, uniqueIds, options);
    if (existing) {
      return existing;
    }

    const seenIds = new Set<string>(uniqueIds);
    const queue: BatchQueueItem<TOptions>[] = uniqueIds.map((id) => ({ id, options }));
    const enqueue = (newIds: string[], newOptions: unknown): number => {
      let added = 0;
      for (const id of newIds) {
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        queue.push({ id, options: newOptions as TOptions });
        added++;
      }
      return added;
    };

    return this.launchJob(
      kind,
      queue.length,
      (jobId, signal) => runner(jobId, queue, signal),
      enqueue
    );
  }

  private launchJob(
    kind: BatchJobKind,
    totalBooks: number,
    runner: (jobId: string, signal: AbortSignal) => Promise<BatchJobState>,
    enqueue?: (ids: string[], options: unknown) => number,
    ownerUserId?: string | null,
    initialCurrent?: { bookId: string | null; bookTitle: string | null }
  ): BatchJobState {
    const job = this.createJob(kind, totalBooks, ownerUserId);
    if (initialCurrent) {
      job.currentBookId = initialCurrent.bookId;
      job.currentBookTitle = initialCurrent.bookTitle;
    }
    const abortController = new AbortController();
    const promise = Promise.resolve()
      .then(() => runner(job.jobId, abortController.signal))
      .catch((err): BatchJobState => {
        const failed = this.jobs.get(job.jobId);
        this.activeJobs.delete(job.jobId);
        this.lastTelemetryEmitMs.delete(job.jobId);
        if (failed && failed.status === 'running') {
          failed.status = 'failed';
          failed.currentBookId = null;
          failed.currentBookTitle = null;
          failed.error = err instanceof Error ? err.message : String(err);
          failed.finishedAt = new Date().toISOString();
          this.events.emitBatchProgress(failed);
          return this.cloneJob(failed);
        }
        return this.cloneJob(job);
      });
    this.activeJobs.set(job.jobId, {
      kind,
      promise,
      abortController,
      cancelRequested: false,
      enqueue,
    });
    this.events.emitBatchProgress(job);
    return this.cloneJob(job);
  }

  private async runSequentialSeriesJob<TOptions>(
    jobId: string,
    queue: BatchQueueItem<TOptions>[],
    worker: (
      seriesId: string,
      seriesRow: Series | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<{ status: 'succeeded' | 'skipped' | 'failed'; message?: string }>,
    signal: AbortSignal
  ): Promise<BatchJobState> {
    try {
      const seriesById = new Map<string, Series>();
      for (let offset = 0; offset < queue.length; offset += 200) {
        const chunkIds = queue.slice(offset, offset + 200).map((item) => item.id);
        if (chunkIds.length === 0) continue;
        for (const row of this.db.select().from(series).where(inArray(series.id, chunkIds)).all()) {
          seriesById.set(row.id, row);
        }
      }

      let cancelled = false;
      let lastEmitAt = 0;
      const emitThrottled = (job: BatchJobState, force = false) => {
        const now = Date.now();
        if (force || now - lastEmitAt >= 200) {
          lastEmitAt = now;
          this.events.emitBatchProgress(job);
        }
      };

      for (let i = 0; i < queue.length; i++) {
        if (signal.aborted) {
          cancelled = true;
          break;
        }

        const item = queue[i]!;
        const seriesId = item.id;
        let seriesRow = seriesById.get(seriesId);
        if (seriesRow === undefined && !seriesById.has(seriesId)) {
          seriesRow = this.db.select().from(series).where(eq(series.id, seriesId)).get();
          if (seriesRow) seriesById.set(seriesId, seriesRow);
        }
        const title = seriesRow?.name ?? seriesId;

        const current = this.jobs.get(jobId)!;
        current.currentBookId = seriesId;
        current.currentBookTitle = title;
        current.percent = Math.round((current.completedBooks / Math.max(1, queue.length)) * 100);
        emitThrottled(current, i === 0);

        let itemResult: BatchJobItemResult;
        try {
          const outcome = await worker(seriesId, seriesRow, signal, item.options);
          itemResult = {
            bookId: seriesId,
            title,
            status: outcome.status,
            message: outcome.message,
          };
        } catch (err) {
          if (isAbortError(err) || signal.aborted) {
            cancelled = true;
            break;
          }
          itemResult = {
            bookId: seriesId,
            title,
            status: 'failed',
            message: err instanceof Error ? err.message : String(err),
          };
        }

        const next = this.jobs.get(jobId)!;
        next.results.push(itemResult);
        next.completedBooks = next.results.length;
        if (itemResult.status === 'succeeded') next.succeededCount++;
        else if (itemResult.status === 'skipped') next.skippedCount++;
        else next.failedCount++;
        next.percent = Math.round((next.completedBooks / Math.max(1, queue.length)) * 100);
        emitThrottled(next, i === queue.length - 1);

        if (signal.aborted) {
          if (next.completedBooks < queue.length) {
            cancelled = true;
          }
          break;
        }
      }

      const done = this.jobs.get(jobId)!;
      done.currentBookId = null;
      done.currentBookTitle = null;
      done.finishedAt = new Date().toISOString();
      if (cancelled) {
        done.status = 'cancelled';
        done.percent = Math.round((done.completedBooks / Math.max(1, queue.length)) * 100);
      } else {
        done.status = 'completed';
        done.percent = 100;
      }
      this.events.emitBatchProgress(done);

      if (done.succeededCount > 0) {
        this.events.emitLibraryUpdated('entity_updated');
      }

      return this.cloneJob(done);
    } catch (err) {
      const failed = this.jobs.get(jobId)!;
      failed.status = 'failed';
      failed.currentBookId = null;
      failed.currentBookTitle = null;
      failed.error = err instanceof Error ? err.message : String(err);
      failed.finishedAt = new Date().toISOString();
      this.events.emitBatchProgress(failed);
      return this.cloneJob(failed);
    } finally {
      this.activeJobs.delete(jobId);
      this.lastTelemetryEmitMs.delete(jobId);
    }
  }

  private async runSequentialAuthorJob<TOptions>(
    jobId: string,
    queue: BatchQueueItem<TOptions>[],
    worker: (
      authorId: string,
      author: Author | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<{ status: 'succeeded' | 'skipped' | 'failed'; message?: string }>,
    signal: AbortSignal
  ): Promise<BatchJobState> {
    try {
      const authorsById = new Map<string, Author>();
      for (let offset = 0; offset < queue.length; offset += 200) {
        const chunkIds = queue.slice(offset, offset + 200).map((item) => item.id);
        if (chunkIds.length === 0) continue;
        for (const row of this.db
          .select()
          .from(authors)
          .where(inArray(authors.id, chunkIds))
          .all()) {
          authorsById.set(row.id, row);
        }
      }

      let cancelled = false;
      let lastEmitAt = 0;
      const emitThrottled = (job: BatchJobState, force = false) => {
        const now = Date.now();
        if (force || now - lastEmitAt >= 200) {
          lastEmitAt = now;
          this.events.emitBatchProgress(job);
        }
      };

      for (let i = 0; i < queue.length; i++) {
        if (signal.aborted) {
          cancelled = true;
          break;
        }

        const item = queue[i]!;
        const authorId = item.id;
        let author = authorsById.get(authorId);
        if (author === undefined && !authorsById.has(authorId)) {
          author = this.db.select().from(authors).where(eq(authors.id, authorId)).get();
          if (author) authorsById.set(authorId, author);
        }
        const title = author?.name ?? authorId;

        const current = this.jobs.get(jobId)!;
        current.currentBookId = authorId;
        current.currentBookTitle = title;
        current.percent = Math.round((current.completedBooks / Math.max(1, queue.length)) * 100);
        emitThrottled(current, i === 0);

        let itemResult: BatchJobItemResult;
        try {
          const outcome = await worker(authorId, author, signal, item.options);
          itemResult = {
            bookId: authorId,
            title,
            status: outcome.status,
            message: outcome.message,
          };
        } catch (err) {
          if (isAbortError(err) || signal.aborted) {
            cancelled = true;
            break;
          }
          itemResult = {
            bookId: authorId,
            title,
            status: 'failed',
            message: err instanceof Error ? err.message : String(err),
          };
        }

        const next = this.jobs.get(jobId)!;
        next.results.push(itemResult);
        next.completedBooks = next.results.length;
        if (itemResult.status === 'succeeded') next.succeededCount++;
        else if (itemResult.status === 'skipped') next.skippedCount++;
        else next.failedCount++;
        next.percent = Math.round((next.completedBooks / Math.max(1, queue.length)) * 100);
        emitThrottled(next, i === queue.length - 1);

        if (signal.aborted) {
          if (next.completedBooks < queue.length) {
            cancelled = true;
          }
          break;
        }
      }

      const done = this.jobs.get(jobId)!;
      done.currentBookId = null;
      done.currentBookTitle = null;
      done.finishedAt = new Date().toISOString();
      if (cancelled) {
        done.status = 'cancelled';
        done.percent = Math.round((done.completedBooks / Math.max(1, queue.length)) * 100);
      } else {
        done.status = 'completed';
        done.percent = 100;
      }
      this.events.emitBatchProgress(done);

      if (done.succeededCount > 0) {
        this.events.emitLibraryUpdated('entity_updated');
      }

      return this.cloneJob(done);
    } catch (err) {
      const failed = this.jobs.get(jobId)!;
      failed.status = 'failed';
      failed.currentBookId = null;
      failed.currentBookTitle = null;
      failed.error = err instanceof Error ? err.message : String(err);
      failed.finishedAt = new Date().toISOString();
      this.events.emitBatchProgress(failed);
      return this.cloneJob(failed);
    } finally {
      this.activeJobs.delete(jobId);
      this.lastTelemetryEmitMs.delete(jobId);
    }
  }

  private applyBookTelemetry(job: BatchJobState, update: BookTelemetryUpdate): void {
    const prevStage = job.stage ?? null;
    const prevFile = job.currentFile ?? null;

    if (update.stage !== undefined) job.stage = update.stage;
    if (update.currentFile !== undefined) job.currentFile = update.currentFile;
    if (update.transferredBytes !== undefined) job.transferredBytes = update.transferredBytes;
    if (update.totalBytes !== undefined) job.totalBytes = update.totalBytes;
    if (update.transferBytesPerSec !== undefined) {
      job.transferBytesPerSec = update.transferBytesPerSec;
    }
    if (update.convertTelemetry !== undefined) {
      job.convertTelemetry = update.convertTelemetry ? { ...update.convertTelemetry } : null;
    }

    if (typeof update.bookFraction === 'number' && Number.isFinite(update.bookFraction)) {
      const clampedFrac = Math.max(0, Math.min(0.99, update.bookFraction));
      const computed = Math.min(
        99,
        Math.round(((job.completedBooks + clampedFrac) / Math.max(1, job.totalBooks)) * 100)
      );
      job.percent = Math.max(job.percent, computed);
    }

    const stageOrFileChanged =
      (job.stage ?? null) !== prevStage || (job.currentFile ?? null) !== prevFile;
    const now = Date.now();
    const lastEmit = this.lastTelemetryEmitMs.get(job.jobId) ?? 0;
    if (stageOrFileChanged || now - lastEmit >= TELEMETRY_EMIT_INTERVAL_MS) {
      this.lastTelemetryEmitMs.set(job.jobId, now);
      this.events.emitBatchProgress(job);
    }
  }

  private clearJobTelemetry(job: BatchJobState): void {
    job.stage = null;
    job.currentFile = null;
    job.transferredBytes = null;
    job.totalBytes = null;
    job.transferBytesPerSec = null;
    job.convertTelemetry = null;
  }

  private createJob(
    kind: BatchJobKind,
    totalBooks: number,
    ownerUserId?: string | null
  ): BatchJobState {
    const job: BatchJobState = {
      jobId: generateId(),
      kind,
      ownerUserId: ownerUserId ?? null,
      status: 'running',
      totalBooks,
      completedBooks: 0,
      succeededCount: 0,
      skippedCount: 0,
      failedCount: 0,
      currentBookId: null,
      currentBookTitle: null,
      percent: 0,
      stage: null,
      currentFile: null,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      convertTelemetry: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      results: [],
      error: null,
    };

    this.jobs.set(job.jobId, job);
    this.trimOldJobs();
    return job;
  }

  private trimOldJobs(): void {
    if (this.jobs.size <= MAX_RETAINED_JOBS) return;
    const finished = Array.from(this.jobs.values())
      .filter((j) => !isBatchJobActive(j.status))
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    while (this.jobs.size > MAX_RETAINED_JOBS && finished.length > 0) {
      const oldest = finished.shift();
      if (oldest) {
        this.jobs.delete(oldest.jobId);
        this.inboxScanResults.delete(oldest.jobId);
        this.silenceDetectResults.delete(oldest.jobId);
        this.backupResults.delete(oldest.jobId);
        this.backupRestoreResults.delete(oldest.jobId);
        if (this.latestInboxScanJobId === oldest.jobId) {
          this.latestInboxScanJobId = null;
        }
      }
    }
  }

  private cloneJob(job: BatchJobState, maxResults?: number): BatchJobState {
    const resultsSlice =
      maxResults !== undefined && job.results.length > maxResults
        ? job.results.slice(-maxResults)
        : job.results;
    return {
      ...job,
      convertTelemetry: job.convertTelemetry ? { ...job.convertTelemetry } : null,
      results: resultsSlice.map((r) => ({ ...r })),
    };
  }

  private async runSequentialJob<TOptions>(
    jobId: string,
    queue: BatchQueueItem<TOptions>[],
    worker: (
      bookId: string,
      book: Book | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<{ status: 'succeeded' | 'skipped' | 'failed'; message?: string }>,
    completionReason: 'book_updated' | 'scan',
    signal: AbortSignal
  ): Promise<BatchJobState> {
    try {
      const booksById = new Map<string, Book>();
      for (let offset = 0; offset < queue.length; offset += 200) {
        const chunkIds = queue.slice(offset, offset + 200).map((item) => item.id);
        if (chunkIds.length === 0) continue;
        for (const row of this.db.select().from(books).where(inArray(books.id, chunkIds)).all()) {
          booksById.set(row.id, row);
        }
      }

      let cancelled = false;
      let lastEmitAt = 0;
      const emitThrottled = (job: BatchJobState, force = false) => {
        const now = Date.now();
        if (force || now - lastEmitAt >= 200) {
          lastEmitAt = now;
          this.events.emitBatchProgress(job);
        }
      };

      for (let i = 0; i < queue.length; i++) {
        if (signal.aborted) {
          cancelled = true;
          break;
        }

        const item = queue[i]!;
        const bookId = item.id;
        let book = booksById.get(bookId);
        if (book === undefined && !booksById.has(bookId)) {
          book = this.db.select().from(books).where(eq(books.id, bookId)).get();
          if (book) booksById.set(bookId, book);
        }
        const title = book?.title ?? bookId;

        const current = this.jobs.get(jobId)!;
        current.currentBookId = bookId;
        current.currentBookTitle = title;
        current.percent = Math.round((current.completedBooks / Math.max(1, queue.length)) * 100);
        emitThrottled(current, i === 0);

        let itemResult: BatchJobItemResult;
        try {
          const outcome = await worker(bookId, book, signal, item.options);
          itemResult = {
            bookId,
            title,
            status: outcome.status,
            message: outcome.message,
          };
        } catch (err) {
          if (isAbortError(err) || signal.aborted) {
            cancelled = true;
            break;
          }
          itemResult = {
            bookId,
            title,
            status: 'failed',
            message: err instanceof Error ? err.message : String(err),
          };
        }

        const next = this.jobs.get(jobId)!;
        this.clearJobTelemetry(next);
        next.results.push(itemResult);
        next.completedBooks = next.results.length;
        if (itemResult.status === 'succeeded') next.succeededCount++;
        else if (itemResult.status === 'skipped') next.skippedCount++;
        else next.failedCount++;
        next.percent = Math.round((next.completedBooks / Math.max(1, queue.length)) * 100);
        emitThrottled(next, i === queue.length - 1);

        if (signal.aborted) {
          if (next.completedBooks < queue.length) {
            cancelled = true;
          }
          break;
        }
      }

      const done = this.jobs.get(jobId)!;
      done.currentBookId = null;
      done.currentBookTitle = null;
      this.clearJobTelemetry(done);
      done.finishedAt = new Date().toISOString();
      if (cancelled) {
        done.status = 'cancelled';
        done.percent = Math.round((done.completedBooks / Math.max(1, queue.length)) * 100);
      } else {
        done.status = 'completed';
        done.percent = 100;
      }
      this.events.emitBatchProgress(done);

      if (done.succeededCount > 0 || (completionReason === 'scan' && done.completedBooks > 0)) {
        this.events.emitLibraryUpdated(completionReason);
      }

      return this.cloneJob(done);
    } catch (err) {
      const failed = this.jobs.get(jobId)!;
      failed.status = 'failed';
      failed.currentBookId = null;
      failed.currentBookTitle = null;
      this.clearJobTelemetry(failed);
      failed.error = err instanceof Error ? err.message : String(err);
      failed.finishedAt = new Date().toISOString();
      this.events.emitBatchProgress(failed);
      return this.cloneJob(failed);
    } finally {
      this.lastTelemetryEmitMs.delete(jobId);
      this.activeJobs.delete(jobId);
    }
  }
}
