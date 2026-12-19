import type { Database } from 'bun:sqlite';
import { desc, eq, inArray, notInArray } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  type Author,
  authors,
  batchJobs,
  type Book,
  books,
  type Series,
  series,
  userDismissedBatchJobs,
} from '../db/schema';
import type { AudibleRegion, FetchLike } from '../lib/audible';
import type { SilenceDetectOptions, SilenceDetectResult } from '../lib/chapters';
import { generateId } from '../lib/crypto';
import { isAbortError } from '../lib/ffprobe';
import type { AppDependencies } from '../types';
import { recordBatchJobActivity } from './activity-log';
import type {
  CreateBackupOptions,
  CreateBackupResult,
  StageRestoreOptions,
  StageRestoreResult,
} from './backup';
import { createThrottledLibraryNotifier } from './batch/throttled-library-notify';

function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('no such table');
}
import {
  type BatchJobPauseState,
  isBatchJobKindPausable,
  parsePauseStateJson,
  serializePauseState,
} from './batch/pause-state';
import {
  type BatchJobRetryPayload,
  dispatchRetryPayload,
  isBatchJobStatusRetryable,
  mergeRetryPayloads,
  parseRetryPayloadJson,
  pruneSucceededFromRetryPayload,
  type RetryDispatchContext,
  stripQuickMatchSecrets,
  stripRefreshRatingsSecrets,
} from './batch/retry-payload';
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
  isBatchJobExecuting,
  isBatchJobPaused,
  type JobConflictSpec,
  type PauseBatchJobOutcome,
  QUICK_MATCH_OVERWRITE_FIELDS,
  type QuickMatchOverwriteField,
  type ResumeBatchJobOutcome,
} from './batch/types';
import {
  type AuthorMergeGroupInput,
  type NarratorMergeGroupInput,
  startBatchMergeAuthorsJob,
  startBatchMergeNarratorsJob,
} from './merge-entities';
import type { BookHistoryActor } from './book-history';
import type { MetadataEmbedder } from './embedder';
import {
  type BatchJobItemResult,
  type BatchJobKind,
  type BatchJobState,
  cloneBatchJobItemResult,
  type EventBus,
} from './events';
import type { BatchWorkerOutcome } from './batch/runners/host';
import { getUserHardcoverToken, type HardcoverSyncService } from './hardcover-sync';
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
const MAX_PERSISTED_JOB_RESULTS = 100;
const MAX_IN_MEMORY_JOB_RESULTS = 500;
const PERSIST_BATCH_ITEM_INTERVAL = 25;
const PERSIST_BATCH_TIME_INTERVAL_MS = 1_500;
const TELEMETRY_EMIT_INTERVAL_MS = 200;

const JOB_KIND_WAITING_LABELS: Record<BatchJobKind, string> = {
  embed: 'Quick Embed Metadata',
  quick_match: 'Quick Match',
  rescan: 'Re-Scan',
  match_authors: 'Match Authors',
  merge_authors: 'Merge Duplicate Authors',
  merge_narrators: 'Merge Duplicate Narrators',
  check_series_audible: 'Check Series on Audible',
  check_authors_audible: 'Check Authors on Audible',
  import_file_metadata: 'Import File Metadata',
  check_file_metadata: 'Check File Metadata',
  sync_sidecars: 'Sync metadata.json Sidecars',
  analyze_loudness: 'Analyze Loudness',
  detect_silence: 'Detect Silence Chapters',
  organize: 'Organize Files',
  move_library: 'Move to Library',
  import: 'Import from Inbox',
  inbox_scan: 'Scan Inbox',
  backup: 'Database Backup',
  backup_restore: 'Restore Backup',
  hardcover_sync: 'Sync to Hardcover',
  batch_delete: 'Delete Audiobooks',
  recycle_restore: 'Restore from Recycle Bin',
  recycle_delete: 'Delete from Recycle Bin',
  inbox_delete: 'Delete Inbox Items',
  prune_missing: 'Purge Missing Items',
  convert: 'Merge / Convert Audio',
  refresh_ratings: 'Refresh Ratings',
  scheduled_task: 'Scheduled Task',
};

interface ActiveBatchJobEntry {
  kind: BatchJobKind;
  promise: Promise<BatchJobState>;
  abortController: AbortController;
  cancelRequested: boolean;
  pauseRequested: boolean;
  enqueue?: (ids: string[], options: unknown) => number;
  conflictSpec?: JobConflictSpec;
  lockOrganizingLibraryIds?: readonly string[];
}

interface QueuedBatchJobEntry {
  jobId: string;
  kind: BatchJobKind;
  conflictSpec: JobConflictSpec;
  abortController: AbortController;
  runner: (jobId: string, signal: AbortSignal) => Promise<BatchJobState>;
  resolvePromise: (job: BatchJobState) => void;
  enqueue?: (ids: string[], options: unknown) => number;
  getPauseState?: () => BatchJobPauseState;
}

export class BatchJobManager {
  private readonly jobs = new Map<string, BatchJobState>();
  private readonly activeJobs = new Map<string, ActiveBatchJobEntry>();
  private readonly queuedJobs: QueuedBatchJobEntry[] = [];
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
  private readonly retryPayloads = new Map<string, BatchJobRetryPayload>();
  private readonly pauseStates = new Map<string, BatchJobPauseState>();
  private readonly lastPersistedCompletedBooks = new Map<string, number>();
  private readonly lastPersistedAtMs = new Map<string, number>();
  private readonly succeededBookIds = new Map<string, Set<string>>();
  private readonly syncedResultCount = new Map<string, number>();
  private pendingResumeContext: {
    existingJobId: string;
    queue: BatchQueueItem<unknown>[];
  } | null = null;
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
    const eventsWithRetryFlag = new Proxy(this.events, {
      get: (target, prop, receiver) => {
        if (prop === 'emitBatchProgress') {
          return (job: BatchJobState) => {
            this.emitBatchProgress(job);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    this.host = {
      config: this.config,
      db: this.db,
      sqlite: this.sqlite,
      scanner: this.scanner,
      embedder: this.embedder,
      events: eventsWithRetryFlag,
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
      hasRunningJobKind: (kinds) => this.hasRunningJobKind(kinds),
      cleanupActiveJob: (jobId) => {
        const entry = this.activeJobs.get(jobId);
        if (entry?.lockOrganizingLibraryIds) {
          for (const libId of entry.lockOrganizingLibraryIds) {
            this.organizingLibraryIds.delete(libId);
          }
        }
        this.lastTelemetryEmitMs.delete(jobId);
        this.activeJobs.delete(jobId);
      },
      applyBookTelemetry: (job, update) => this.applyBookTelemetry(job, update),
      clearJobTelemetry: (job) => this.clearJobTelemetry(job),
      isPauseRequested: (jobId) => this.isPauseRequested(jobId),
      pauseJobAtBoundary: (jobId, pauseState) => this.pauseJobAtBoundary(jobId, pauseState),
      launchJob: (
        kind,
        totalBooks,
        runner,
        enqueue,
        ownerUserId,
        initialCurrent,
        conflictSpec,
        options
      ) =>
        this.launchJob(
          kind,
          totalBooks,
          runner,
          enqueue,
          ownerUserId,
          initialCurrent,
          conflictSpec,
          options
        ),
      launchQueueableJob: (kind, ids, options, runner, conflictSpec, resumeOptions) =>
        this.launchQueueableJob(kind, ids, options, runner, conflictSpec, resumeOptions),
      runSequentialJob: (jobId, queue, worker, completionReason, signal, options) =>
        this.runSequentialJob(jobId, queue, worker, completionReason, signal, options),
      runSequentialSeriesJob: (jobId, queue, worker, signal) =>
        this.runSequentialSeriesJob(jobId, queue, worker, signal),
      runSequentialAuthorJob: (jobId, queue, worker, signal) =>
        this.runSequentialAuthorJob(jobId, queue, worker, signal),
    };

    this.loadPersistedJobs();

    if (typeof this.events?.subscribe === 'function') {
      this.events.subscribe((event) => {
        if (
          event.type === 'scan_status' &&
          (event.run.status === 'completed' ||
            event.run.status === 'failed' ||
            event.run.status === 'cancelled' ||
            event.run.status === 'aborted')
        ) {
          if (this.queuedJobs.length > 0) {
            // Defer by one turn so LibraryScanner's `.finally()` removes its activeScans lock first.
            setTimeout(() => this.drainQueue(), 0);
          }
        }
      });
    }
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

  hasRunningJobKind(kinds: readonly BatchJobKind[]): BatchJobState | null {
    for (const job of this.jobs.values()) {
      if (isBatchJobExecuting(job.status) && kinds.includes(job.kind)) {
        return this.cloneJob(job);
      }
    }
    return null;
  }

  getJob(jobId: string): BatchJobState | null {
    const job = this.jobs.get(jobId);
    return job ? this.cloneJob(job) : null;
  }

  getDismissedJobIds(userId: string): string[] {
    try {
      return this.db
        .select({ jobId: userDismissedBatchJobs.jobId })
        .from(userDismissedBatchJobs)
        .where(eq(userDismissedBatchJobs.userId, userId))
        .all()
        .map((row) => row.jobId);
    } catch {
      return [];
    }
  }

  dismissJob(userId: string, jobId: string): 'dismissed' | 'running' {
    const existing = this.jobs.get(jobId);
    if (existing && (isBatchJobActive(existing.status) || isBatchJobPaused(existing.status))) {
      return 'running';
    }
    try {
      if (existing) {
        this.persistJobSnapshot(existing);
      }
      const row = this.db
        .select({ jobId: batchJobs.jobId })
        .from(batchJobs)
        .where(eq(batchJobs.jobId, jobId))
        .get();
      if (row) {
        this.db
          .insert(userDismissedBatchJobs)
          .values({
            userId,
            jobId,
            dismissedAt: new Date().toISOString(),
          })
          .onConflictDoNothing()
          .run();
      }
    } catch (err) {
      if (!isMissingTableError(err)) {
        console.warn(
          `[batch-jobs] Failed to persist dismissal for job ${jobId}:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }
    return 'dismissed';
  }

  dismissFinishedJobs(userId: string, isAdmin: boolean, requestedJobIds?: string[]): string[] {
    const requestedSet = requestedJobIds ? new Set(requestedJobIds) : null;
    const finishedVisible = Array.from(this.jobs.values()).filter((job) => {
      if (isBatchJobActive(job.status) || isBatchJobPaused(job.status)) return false;
      const visible = job.ownerUserId ? job.ownerUserId === userId : isAdmin;
      if (!visible) return false;
      if (requestedSet && !requestedSet.has(job.jobId)) return false;
      return true;
    });

    const dismissedIds = new Set<string>(finishedVisible.map((j) => j.jobId));
    if (requestedJobIds) {
      for (const id of requestedJobIds) {
        const memJob = this.jobs.get(id);
        if (!memJob) {
          // Already pruned on server; still propagate dismissal to other open clients
          dismissedIds.add(id);
        }
      }
    }

    if (finishedVisible.length > 0) {
      const nowIso = new Date().toISOString();
      try {
        const tx = this.sqlite.transaction(() => {
          for (const job of finishedVisible) {
            this.persistJobSnapshot(job);
            this.db
              .insert(userDismissedBatchJobs)
              .values({
                userId,
                jobId: job.jobId,
                dismissedAt: nowIso,
              })
              .onConflictDoNothing()
              .run();
          }
        });
        tx();
      } catch (err) {
        if (!isMissingTableError(err)) {
          console.warn(
            '[batch-jobs] Failed to persist finished-job dismissals:',
            err instanceof Error ? err.message : String(err)
          );
        }
      }
    }

    return Array.from(dismissedIds);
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
    const queuedIdx = this.queuedJobs.findIndex((q) => q.jobId === jobId);
    if (queuedIdx !== -1) {
      const [queued] = this.queuedJobs.splice(queuedIdx, 1);
      this.activeJobs.delete(jobId);
      const job = this.jobs.get(jobId);
      if (job) {
        job.status = 'cancelled';
        job.queuePosition = null;
        job.stage = null;
        job.currentBookId = null;
        job.currentBookTitle = null;
        job.finishedAt = new Date().toISOString();
        this.persistJobSnapshot(job);
        this.prunePersistedJobs();
        this.emitBatchProgress(job);
        const snapshot = this.cloneJob(job);
        queued?.resolvePromise(snapshot);
        this.drainQueue();
        return { outcome: 'cancelled', job: snapshot };
      }
      this.drainQueue();
      return { outcome: 'not_found' };
    }

    const entry = this.activeJobs.get(jobId);
    if (!entry) {
      const existing = this.jobs.get(jobId);
      if (existing) {
        if (existing.status === 'paused') {
          this.pauseStates.delete(jobId);
          existing.status = 'cancelled';
          existing.queuePosition = null;
          existing.stage = null;
          existing.currentBookId = null;
          existing.currentBookTitle = null;
          this.clearJobTelemetry(existing);
          existing.finishedAt = new Date().toISOString();
          this.persistJobSnapshot(existing);
          this.prunePersistedJobs();
          this.emitBatchProgress(existing);
          return { outcome: 'cancelled', job: this.cloneJob(existing) };
        }
        return { outcome: 'not_running', job: this.cloneJob(existing) };
      }
      return { outcome: 'not_found' };
    }

    if (!entry.cancelRequested) {
      entry.cancelRequested = true;
      entry.pauseRequested = false;
      const job = this.jobs.get(jobId);
      if (job && (job.status === 'running' || job.status === 'pausing')) {
        job.status = 'cancelling';
        this.emitBatchProgress(job);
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

  async pauseJob(jobId: string, waitTimeoutMs = 5000): Promise<PauseBatchJobOutcome> {
    const existing = this.jobs.get(jobId);
    if (!existing) {
      return { outcome: 'not_found' };
    }
    if (!isBatchJobKindPausable(existing.kind)) {
      return { outcome: 'not_pausable', job: this.cloneJob(existing) };
    }

    const queuedIdx = this.queuedJobs.findIndex((q) => q.jobId === jobId);
    if (queuedIdx !== -1) {
      const queued = this.queuedJobs[queuedIdx]!;
      const pauseState = queued.getPauseState?.();
      if (!pauseState) {
        return { outcome: 'not_pausable', job: this.cloneJob(existing) };
      }
      this.queuedJobs.splice(queuedIdx, 1);
      this.activeJobs.delete(jobId);
      const pausedSnapshot = this.pauseJobAtBoundary(jobId, pauseState);
      queued.resolvePromise(pausedSnapshot);
      this.drainQueue();
      return { outcome: 'paused', job: pausedSnapshot };
    }

    const entry = this.activeJobs.get(jobId);
    if (!entry) {
      if (existing.status === 'paused') {
        return { outcome: 'paused', job: this.cloneJob(existing) };
      }
      return { outcome: 'not_running', job: this.cloneJob(existing) };
    }

    if (entry.cancelRequested || existing.status === 'cancelling') {
      return { outcome: 'not_running', job: this.cloneJob(existing) };
    }

    if (!entry.pauseRequested) {
      entry.pauseRequested = true;
      if (existing.status === 'running') {
        existing.status = 'pausing';
        this.emitBatchProgress(existing);
      }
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
        outcome: settled.job.status === 'paused' ? 'paused' : 'not_running',
        job: settled.job,
      };
    }

    const current = this.getJob(jobId);
    if (!current) {
      return { outcome: 'not_found' };
    }
    return { outcome: 'pausing', job: current };
  }

  resumeJob(
    jobId: string,
    context: Omit<RetryDispatchContext, 'db' | 'config'> = {}
  ): ResumeBatchJobOutcome {
    const existing = this.jobs.get(jobId);
    if (!existing) {
      return { outcome: 'not_found' };
    }
    if (existing.status !== 'paused') {
      return { outcome: 'not_paused', job: this.cloneJob(existing) };
    }

    const pauseState = this.pauseStates.get(jobId);
    if (!pauseState) {
      existing.status = 'failed';
      existing.error = 'Unable to resume: persisted pause state is missing or corrupted';
      existing.finishedAt = new Date().toISOString();
      this.persistJobSnapshot(existing);
      this.emitBatchProgress(existing);
      return { outcome: 'failed', job: this.cloneJob(existing) };
    }

    const remainingCount =
      pauseState.kind === 'convert' ? pauseState.bookIds.length : pauseState.queue.length;
    if (remainingCount === 0) {
      this.pauseStates.delete(jobId);
      existing.status = 'completed';
      existing.percent = 100;
      existing.finishedAt = new Date().toISOString();
      this.persistJobSnapshot(existing);
      this.emitBatchProgress(existing);
      return { outcome: 'resumed', job: this.cloneJob(existing) };
    }

    this.pauseStates.delete(jobId);
    existing.finishedAt = null;
    existing.error = null;

    try {
      const resumed = this.dispatchResumePauseState(jobId, pauseState, context);
      return { outcome: 'resumed', job: resumed };
    } catch (err) {
      existing.status = 'failed';
      existing.error = err instanceof Error ? err.message : 'Unable to resume batch job';
      existing.finishedAt = new Date().toISOString();
      this.persistJobSnapshot(existing);
      this.emitBatchProgress(existing);
      return { outcome: 'failed', job: this.cloneJob(existing) };
    }
  }

  private dispatchResumePauseState(
    jobId: string,
    pauseState: BatchJobPauseState,
    context: Omit<RetryDispatchContext, 'db' | 'config'>
  ): BatchJobState {
    if (pauseState.kind === 'convert') {
      return startBatchConvertJob(this.host, pauseState.bookIds, pauseState.options, jobId);
    }

    const resolveHardcoverToken = (): string | undefined => {
      if (!context.actorUserId) return undefined;
      return getUserHardcoverToken(this.db, this.config, context.actorUserId) ?? undefined;
    };

    const hydratedQueue: BatchQueueItem<unknown>[] =
      pauseState.kind === 'quick_match'
        ? (() => {
            const hardcoverToken = resolveHardcoverToken();
            return pauseState.queue.map((item) => ({
              id: item.id,
              options: { ...item.options, ...(hardcoverToken ? { hardcoverToken } : {}) },
            }));
          })()
        : pauseState.kind === 'refresh_ratings'
          ? (() => {
              const hardcoverToken = resolveHardcoverToken();
              const googleBooksApiKey = this.config.GOOGLE_BOOKS_API_KEY || undefined;
              return pauseState.queue.map((item) => ({
                id: item.id,
                options: {
                  ...item.options,
                  ...(hardcoverToken ? { hardcoverToken } : {}),
                  ...(googleBooksApiKey ? { googleBooksApiKey } : {}),
                },
              }));
            })()
          : (pauseState.queue as BatchQueueItem<unknown>[]);

    this.pendingResumeContext = { existingJobId: jobId, queue: hydratedQueue };
    try {
      switch (pauseState.kind) {
        case 'embed':
          return startBatchEmbed(this.host, [], {});
        case 'rescan':
          return startBatchRescan(this.host, [], {});
        case 'import_file_metadata':
          return startBatchImportFileMetadata(this.host, [], {});
        case 'sync_sidecars':
          return startBatchSyncSidecars(this.host, [], {});
        case 'quick_match':
          return startBatchQuickMatch(this.host, [], {});
        case 'refresh_ratings':
          return startBatchRefreshRatings(this.host, [], {});
        case 'analyze_loudness':
          return startBatchAnalyzeLoudness(this.host, [], {});
        case 'check_file_metadata':
          return startBatchCheckFileMetadata(this.host, [], {});
        case 'check_series_audible':
          return startBatchCheckSeriesAudible(this.host, [], {});
        case 'check_authors_audible':
          return startBatchCheckAuthorsAudible(this.host, [], {});
        case 'match_authors':
          return startBatchMatchAuthors(this.host, [], {});
      }
    } finally {
      this.pendingResumeContext = null;
    }
  }

  private isPauseRequested(jobId: string): boolean {
    const entry = this.activeJobs.get(jobId);
    return Boolean(entry?.pauseRequested && !entry.cancelRequested);
  }

  private pauseJobAtBoundary(jobId: string, pauseState: BatchJobPauseState): BatchJobState {
    const job = this.jobs.get(jobId)!;
    this.pauseStates.set(jobId, pauseState);
    job.status = 'paused';
    job.queuePosition = null;
    job.currentBookId = null;
    job.currentBookTitle = null;
    this.clearJobTelemetry(job);
    job.stage = 'Paused';
    job.percent = Math.round((job.completedBooks / Math.max(1, job.totalBooks)) * 100);
    this.persistJobSnapshot(job);
    this.emitBatchProgress(job);
    return this.cloneJob(job);
  }

  retryJob(
    jobId: string,
    context: Omit<RetryDispatchContext, 'db' | 'config'> = {}
  ):
    | { outcome: 'started'; job: BatchJobState; previousJob: BatchJobState }
    | { outcome: 'not_found' }
    | { outcome: 'not_retryable'; reason: string; job: BatchJobState } {
    const existing = this.jobs.get(jobId);
    if (!existing) {
      return { outcome: 'not_found' };
    }
    if (isBatchJobActive(existing.status)) {
      return {
        outcome: 'not_retryable',
        reason: 'Batch job is still running',
        job: this.cloneJob(existing),
      };
    }
    if (!isBatchJobStatusRetryable(existing)) {
      return {
        outcome: 'not_retryable',
        reason: 'Only cancelled, failed, or partially failed batch jobs can be retried',
        job: this.cloneJob(existing),
      };
    }
    const payload = this.retryPayloads.get(jobId);
    if (!payload) {
      return {
        outcome: 'not_retryable',
        reason: 'This task does not support retry',
        job: this.cloneJob(existing),
      };
    }
    try {
      const nextJob = dispatchRetryPayload(this, payload, existing, {
        ...context,
        db: this.db,
        config: this.config,
      });
      return {
        outcome: 'started',
        job: nextJob,
        previousJob: this.cloneJob(existing),
      };
    } catch (err) {
      return {
        outcome: 'not_retryable',
        reason: err instanceof Error ? err.message : 'Unable to retry batch job',
        job: this.cloneJob(existing),
      };
    }
  }

  private isJobRetryable(job: BatchJobState): boolean {
    return isBatchJobStatusRetryable(job) && this.retryPayloads.has(job.jobId);
  }

  private isJobPausable(job: BatchJobState): boolean {
    return (
      (job.status === 'running' || job.status === 'queued') && isBatchJobKindPausable(job.kind)
    );
  }

  private isJobResumable(job: BatchJobState): boolean {
    return job.status === 'paused' && this.pauseStates.has(job.jobId);
  }

  private syncAndCapJobResults(job: BatchJobState): Set<string> {
    let succeededSet = this.succeededBookIds.get(job.jobId);
    if (!succeededSet) {
      succeededSet = new Set<string>();
      this.succeededBookIds.set(job.jobId, succeededSet);
    }
    const prevCount = this.syncedResultCount.get(job.jobId) ?? 0;
    const startIdx = prevCount <= job.results.length ? prevCount : 0;
    for (let i = startIdx; i < job.results.length; i++) {
      const result = job.results[i];
      if (result && result.status === 'succeeded') {
        succeededSet.add(result.bookId);
      }
    }
    if (job.results.length > MAX_IN_MEMORY_JOB_RESULTS) {
      job.results.splice(0, job.results.length - MAX_IN_MEMORY_JOB_RESULTS);
    }
    this.syncedResultCount.set(job.jobId, job.results.length);
    return succeededSet;
  }

  private persistJobSnapshotIfDue(job: BatchJobState): void {
    this.syncAndCapJobResults(job);
    if (!isBatchJobActive(job.status)) {
      this.persistJobSnapshot(job);
      return;
    }
    const lastCompleted = this.lastPersistedCompletedBooks.get(job.jobId);
    const lastAtMs = this.lastPersistedAtMs.get(job.jobId) ?? 0;
    const nowMs = Date.now();
    const shouldPersist =
      lastCompleted === undefined ||
      lastCompleted === 0 ||
      job.completedBooks - lastCompleted >= PERSIST_BATCH_ITEM_INTERVAL ||
      nowMs - lastAtMs >= PERSIST_BATCH_TIME_INTERVAL_MS;
    if (shouldPersist) {
      this.persistJobSnapshot(job);
    }
  }

  private emitBatchProgress(job: BatchJobState): void {
    job.canRetry = this.isJobRetryable(job);
    job.canPause = this.isJobPausable(job);
    job.canResume = this.isJobResumable(job);
    if (
      isBatchJobActive(job.status) &&
      job.completedBooks !== this.lastPersistedCompletedBooks.get(job.jobId)
    ) {
      this.persistJobSnapshotIfDue(job);
    }
    this.events.emitBatchProgress(job);
  }

  /**
   * Synchronously flush all currently active in-memory batch jobs to SQLite.
   * Called during graceful shutdown so completed item progress is preserved even if
   * in-flight cancellation times out before runners unwind.
   */
  persistActiveSnapshots(): void {
    for (const job of this.jobs.values()) {
      if (isBatchJobActive(job.status)) {
        this.persistJobSnapshot(job);
      }
    }
  }

  private attachRetryPayload(job: BatchJobState, payload: BatchJobRetryPayload): BatchJobState {
    const existing = this.retryPayloads.get(job.jobId);
    const merged = existing ? mergeRetryPayloads(existing, payload) : payload;
    this.retryPayloads.set(job.jobId, merged);
    const live = this.jobs.get(job.jobId);
    if (live) {
      this.persistJobSnapshot(live);
      return this.cloneJob(live);
    }
    return job;
  }

  startBatchEmbed(bookIds: string[], options: BatchEmbedOptions = {}): BatchJobState {
    return this.attachRetryPayload(startBatchEmbed(this.host, bookIds, options), {
      kind: 'embed',
      bookIds: Array.from(new Set(bookIds)),
      options: { ...options },
    });
  }

  startBatchConvert(bookIds: string[], options: BatchConvertJobOptions): BatchJobState {
    return this.attachRetryPayload(startBatchConvertJob(this.host, bookIds, options), {
      kind: 'convert',
      bookIds: Array.from(new Set(bookIds)),
      options: { ...options },
    });
  }

  startBatchMergeAuthors(
    merges: AuthorMergeGroupInput[],
    actor?: BookHistoryActor | null
  ): BatchJobState {
    return this.attachRetryPayload(startBatchMergeAuthorsJob(this.host, merges, actor), {
      kind: 'merge_authors',
      merges: merges.map((m) => ({ ...m, sourceAuthorIds: [...m.sourceAuthorIds] })),
      actor: actor ?? null,
    });
  }

  startBatchMergeNarrators(
    merges: NarratorMergeGroupInput[],
    actor?: BookHistoryActor | null
  ): BatchJobState {
    return this.attachRetryPayload(startBatchMergeNarratorsJob(this.host, merges, actor), {
      kind: 'merge_narrators',
      merges: merges.map((m) => ({ ...m, sourceNarratorIds: [...m.sourceNarratorIds] })),
      actor: actor ?? null,
    });
  }

  startBatchRescan(bookIds: string[], options: BatchRescanOptions = {}): BatchJobState {
    return this.attachRetryPayload(startBatchRescan(this.host, bookIds, options), {
      kind: 'rescan',
      bookIds: Array.from(new Set(bookIds)),
      options: { ...options },
    });
  }

  startBatchImportFileMetadata(
    bookIds: string[],
    options: BatchImportFileMetadataOptions = {}
  ): BatchJobState {
    return this.attachRetryPayload(startBatchImportFileMetadata(this.host, bookIds, options), {
      kind: 'import_file_metadata',
      bookIds: Array.from(new Set(bookIds)),
      options: { ...options },
    });
  }

  startBatchAnalyzeLoudness(bookIds: string[], options: { force?: boolean } = {}): BatchJobState {
    return this.attachRetryPayload(startBatchAnalyzeLoudness(this.host, bookIds, options), {
      kind: 'analyze_loudness',
      bookIds: Array.from(new Set(bookIds)),
      options: { ...options },
    });
  }

  startBatchCheckFileMetadata(
    bookIds: string[],
    options: BatchCheckFileMetadataOptions = {}
  ): BatchJobState {
    return this.attachRetryPayload(startBatchCheckFileMetadata(this.host, bookIds, options), {
      kind: 'check_file_metadata',
      bookIds: Array.from(new Set(bookIds)),
      options: { ...options },
    });
  }

  startBatchSyncSidecars(bookIds: string[], options: BatchSyncSidecarsOptions = {}): BatchJobState {
    return this.attachRetryPayload(startBatchSyncSidecars(this.host, bookIds, options), {
      kind: 'sync_sidecars',
      bookIds: Array.from(new Set(bookIds)),
      options: { ...options },
    });
  }

  startBatchQuickMatch(bookIds: string[], options: BatchQuickMatchOptions = {}): BatchJobState {
    return this.attachRetryPayload(startBatchQuickMatch(this.host, bookIds, options), {
      kind: 'quick_match',
      bookIds: Array.from(new Set(bookIds)),
      options: stripQuickMatchSecrets(options),
    });
  }

  startBatchRefreshRatings(
    bookIds: string[],
    options: BatchRefreshRatingsOptions = {}
  ): BatchJobState {
    return this.attachRetryPayload(startBatchRefreshRatings(this.host, bookIds, options), {
      kind: 'refresh_ratings',
      bookIds: Array.from(new Set(bookIds)),
      options: stripRefreshRatingsSecrets(options),
    });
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
    const { updatedRatingBookIds: _ignored, ...serializableOptions } = options;
    return this.attachRetryPayload(startBatchCheckSeriesAudible(this.host, seriesIds, options), {
      kind: 'check_series_audible',
      seriesIds: Array.from(new Set(seriesIds)),
      options: serializableOptions,
    });
  }

  startBatchCheckAuthorsAudible(
    authorIds: string[],
    options: { region?: AudibleRegion; onlyUnchecked?: boolean } = {}
  ): BatchJobState {
    return this.attachRetryPayload(startBatchCheckAuthorsAudible(this.host, authorIds, options), {
      kind: 'check_authors_audible',
      authorIds: Array.from(new Set(authorIds)),
      options: { ...options },
    });
  }

  startBatchMatchAuthors(
    authorIds: string[],
    options: BatchMatchAuthorsOptions = {}
  ): BatchJobState {
    return this.attachRetryPayload(startBatchMatchAuthors(this.host, authorIds, options), {
      kind: 'match_authors',
      authorIds: Array.from(new Set(authorIds)),
      options: { ...options },
    });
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
    const { hardcoverToken: _hc, ...serializableOptions } = options;
    return this.attachRetryPayload(startInboxScanJob(this.host, options), {
      kind: 'inbox_scan',
      options: serializableOptions,
    });
  }

  startHardcoverSync(
    userId: string,
    hardcoverSync: HardcoverSyncService,
    options?: { force?: boolean }
  ): BatchJobState {
    return this.attachRetryPayload(startHardcoverSync(this.host, userId, hardcoverSync, options), {
      kind: 'hardcover_sync',
      userId,
      options: options ? { ...options } : undefined,
    });
  }

  startBackupJob(options: Omit<CreateBackupOptions, 'signal' | 'onProgress'>): BatchJobState {
    return this.attachRetryPayload(startBackupJob(this.host, options), {
      kind: 'backup',
      options: { ...options },
    });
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
    return this.attachRetryPayload(startBatchDeleteJob(this.host, bookIds, options), {
      kind: 'batch_delete',
      bookIds: Array.from(new Set(bookIds)),
      options: { ...options },
    });
  }

  startRecycleRestoreJob(
    bookIds: string[],
    actor?: { userId?: string | null; username?: string | null } | null
  ): BatchJobState {
    return this.attachRetryPayload(startRecycleRestoreJob(this.host, bookIds, actor), {
      kind: 'recycle_restore',
      bookIds: Array.from(new Set(bookIds)),
      actor: actor ?? null,
    });
  }

  startRecycleDeleteJob(options: {
    bookIds?: string[];
    libraryId?: string;
    source?: RecycleBinSource;
  }): BatchJobState {
    return this.attachRetryPayload(startRecycleDeleteJob(this.host, options), {
      kind: 'recycle_delete',
      options: {
        ...options,
        bookIds: options.bookIds ? Array.from(new Set(options.bookIds)) : undefined,
      },
    });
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
    return this.attachRetryPayload(startPruneMissingJob(this.host, libraryId), {
      kind: 'prune_missing',
      libraryId,
    });
  }

  startDetectSilenceJob(
    bookId: string,
    bookTitle: string,
    trackInputs: Array<{ absPath: string; durationSec: number }>,
    options: SilenceDetectOptions = {}
  ): BatchJobState {
    return this.attachRetryPayload(
      startDetectSilenceJob(this.host, bookId, bookTitle, trackInputs, options),
      {
        kind: 'detect_silence',
        bookId,
        options: { ...options },
      }
    );
  }

  private enqueueIntoRunningJob<TOptions>(
    kind: BatchJobKind,
    ids: string[],
    options: TOptions
  ): BatchJobState | null {
    for (const [jobId, entry] of this.activeJobs.entries()) {
      if (entry.kind !== kind || entry.cancelRequested || !entry.enqueue) continue;
      const job = this.jobs.get(jobId);
      if (!job || (job.status !== 'running' && job.status !== 'queued')) continue;

      const added = entry.enqueue(ids, options);
      if (added > 0) {
        job.totalBooks += added;
        job.percent = Math.round((job.completedBooks / Math.max(1, job.totalBooks)) * 100);
        this.emitBatchProgress(job);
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
    ) => Promise<BatchJobState>,
    conflictSpec?: JobConflictSpec,
    resumeOptions?: {
      existingJobId?: string;
      queue?: BatchQueueItem<TOptions>[];
    }
  ): BatchJobState {
    const effectiveResume =
      resumeOptions ??
      (this.pendingResumeContext
        ? {
            existingJobId: this.pendingResumeContext.existingJobId,
            queue: this.pendingResumeContext.queue as BatchQueueItem<TOptions>[],
          }
        : undefined);
    this.pendingResumeContext = null;

    if (!effectiveResume?.existingJobId) {
      const uniqueIds = Array.from(new Set(ids));
      const existing = this.enqueueIntoRunningJob(kind, uniqueIds, options);
      if (existing) {
        return existing;
      }
    }

    const queue: BatchQueueItem<TOptions>[] = effectiveResume?.queue
      ? effectiveResume.queue.map((item) => ({ ...item }))
      : Array.from(new Set(ids)).map((id) => ({ id, options }));
    const seenIds = new Set<string>(queue.map((item) => item.id));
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

    const getPauseState = isBatchJobKindPausable(kind)
      ? () => ({ kind, queue: queue.slice() }) as BatchJobPauseState
      : undefined;

    return this.launchJob(
      kind,
      queue.length,
      (jobId, signal) => runner(jobId, queue, signal),
      enqueue,
      undefined,
      undefined,
      conflictSpec,
      {
        existingJobId: effectiveResume?.existingJobId,
        getPauseState,
      }
    );
  }

  private hasConflictBetweenSpecs(
    kindA: BatchJobKind,
    specA: JobConflictSpec | undefined,
    kindB: BatchJobKind,
    specB: JobConflictSpec | undefined
  ): boolean {
    if (specA?.conflictingKinds?.includes(kindB)) return true;
    if (specB?.conflictingKinds?.includes(kindA)) return true;
    const locksA = specA?.lockOrganizingLibraryIds ?? [];
    const locksB = specB?.lockOrganizingLibraryIds ?? [];
    if (specA?.requiresNoAnyOrganize && locksB.length > 0) return true;
    if (specB?.requiresNoAnyOrganize && locksA.length > 0) return true;
    if (locksB.length > 0 && specA?.libraryIds?.some((id) => locksB.includes(id))) return true;
    if (locksA.length > 0 && specB?.libraryIds?.some((id) => locksA.includes(id))) return true;
    if (locksA.length > 0 && locksB.some((id) => locksA.includes(id))) return true;
    return false;
  }

  private getBlockingReason(
    kind: BatchJobKind,
    spec: JobConflictSpec | undefined,
    earlierQueued: readonly QueuedBatchJobEntry[]
  ): string | null {
    // 1. Check currently executing (running/cancelling) jobs symmetrically
    for (const [activeId, activeEntry] of this.activeJobs.entries()) {
      const activeJob = this.jobs.get(activeId);
      if (!activeJob || !isBatchJobExecuting(activeJob.status)) continue;
      if (this.hasConflictBetweenSpecs(kind, spec, activeEntry.kind, activeEntry.conflictSpec)) {
        return `Waiting for ${JOB_KIND_WAITING_LABELS[activeEntry.kind]}`;
      }
    }

    // 2. Check active library scans and organizingLibraryIds locks
    if (spec?.requiresNoAnyScan && this.scanner.isRunning()) {
      return 'Waiting for Library Scan';
    }
    if (spec?.requiresNoAnyOrganize && this.organizingLibraryIds.size > 0) {
      return 'Waiting for Organize Files';
    }
    const checkLibIds = new Set<string>([
      ...(spec?.libraryIds ?? []),
      ...(spec?.lockOrganizingLibraryIds ?? []),
    ]);
    for (const libId of checkLibIds) {
      if (this.scanner.isRunning(libId)) {
        return 'Waiting for Library Scan';
      }
      if (this.organizingLibraryIds.has(libId)) {
        return 'Waiting for Organize Files';
      }
    }

    // 3. Check earlier queued jobs for FIFO fairness (do not jump ahead of conflicting queued jobs)
    for (const prev of earlierQueued) {
      if (this.hasConflictBetweenSpecs(kind, spec, prev.kind, prev.conflictSpec)) {
        return `Waiting for ${JOB_KIND_WAITING_LABELS[prev.kind]}`;
      }
    }

    return null;
  }

  private executeJobNow(
    job: BatchJobState,
    runner: (jobId: string, signal: AbortSignal) => Promise<BatchJobState>,
    abortController: AbortController,
    options: {
      enqueue?: (ids: string[], options: unknown) => number;
      conflictSpec?: JobConflictSpec;
      resolveExternal?: (finalJob: BatchJobState) => void;
    }
  ): Promise<BatchJobState> {
    const lockIds = options.conflictSpec?.lockOrganizingLibraryIds;
    if (lockIds) {
      for (const libId of lockIds) {
        this.organizingLibraryIds.add(libId);
      }
    }

    const promise = Promise.resolve()
      .then(() => runner(job.jobId, abortController.signal))
      .catch((err): BatchJobState => {
        const failed = this.jobs.get(job.jobId);
        this.activeJobs.delete(job.jobId);
        this.lastTelemetryEmitMs.delete(job.jobId);
        if (failed && isBatchJobExecuting(failed.status)) {
          failed.status = 'failed';
          failed.currentBookId = null;
          failed.currentBookTitle = null;
          failed.error = err instanceof Error ? err.message : String(err);
          failed.finishedAt = new Date().toISOString();
          failed.canRetry = this.isJobRetryable(failed);
          this.emitBatchProgress(failed);
          return this.cloneJob(failed);
        }
        return this.cloneJob(job);
      })
      .finally(() => {
        if (lockIds) {
          for (const libId of lockIds) {
            this.organizingLibraryIds.delete(libId);
          }
        }
        this.lastTelemetryEmitMs.delete(job.jobId);
        this.activeJobs.delete(job.jobId);
        const finalJob = this.jobs.get(job.jobId);
        if (finalJob && !isBatchJobActive(finalJob.status)) {
          this.persistJobSnapshot(finalJob);
          this.lastPersistedCompletedBooks.delete(job.jobId);
          this.lastPersistedAtMs.delete(job.jobId);
          this.prunePersistedJobs();
        }
        if (options.resolveExternal) {
          options.resolveExternal(this.cloneJob(finalJob ?? job));
        }
        this.drainQueue();
      });

    this.activeJobs.set(job.jobId, {
      kind: job.kind,
      promise,
      abortController,
      cancelRequested: false,
      pauseRequested: false,
      enqueue: options.enqueue,
      conflictSpec: options.conflictSpec,
      lockOrganizingLibraryIds: lockIds,
    });

    return promise;
  }

  private drainQueue(): void {
    if (this.queuedJobs.length === 0) return;

    const remaining: QueuedBatchJobEntry[] = [];
    for (const queued of this.queuedJobs) {
      const job = this.jobs.get(queued.jobId);
      if (!job || job.status !== 'queued') {
        continue;
      }
      const blockingReason = this.getBlockingReason(queued.kind, queued.conflictSpec, remaining);
      if (blockingReason !== null) {
        remaining.push(queued);
        continue;
      }

      // Unblocked — transition to running and launch immediately
      job.status = 'running';
      job.queuePosition = null;
      job.stage = null;
      job.startedAt = new Date().toISOString();
      this.persistJobSnapshot(job);
      void this.executeJobNow(job, queued.runner, queued.abortController, {
        enqueue: queued.enqueue,
        conflictSpec: queued.conflictSpec,
        resolveExternal: queued.resolvePromise,
      });
      this.emitBatchProgress(job);
    }

    this.queuedJobs.length = 0;
    this.queuedJobs.push(...remaining);

    // Update queuePosition & waiting stage for still-queued jobs
    const seenEarlier: QueuedBatchJobEntry[] = [];
    for (let i = 0; i < this.queuedJobs.length; i++) {
      const queued = this.queuedJobs[i]!;
      const job = this.jobs.get(queued.jobId);
      if (!job || job.status !== 'queued') continue;
      const nextPos = i + 1;
      const nextStage =
        this.getBlockingReason(queued.kind, queued.conflictSpec, seenEarlier) ?? 'Waiting in queue';
      seenEarlier.push(queued);
      if (job.queuePosition !== nextPos || job.stage !== nextStage) {
        job.queuePosition = nextPos;
        job.stage = nextStage;
        this.emitBatchProgress(job);
      }
    }
  }

  private launchJob(
    kind: BatchJobKind,
    totalBooks: number,
    runner: (jobId: string, signal: AbortSignal) => Promise<BatchJobState>,
    enqueue?: (ids: string[], options: unknown) => number,
    ownerUserId?: string | null,
    initialCurrent?: { bookId: string | null; bookTitle: string | null },
    conflictSpec?: JobConflictSpec,
    options?: {
      existingJobId?: string;
      getPauseState?: () => BatchJobPauseState;
    }
  ): BatchJobState {
    const blockingReason = this.getBlockingReason(kind, conflictSpec, this.queuedJobs);
    const abortController = new AbortController();
    const existingJob = options?.existingJobId ? this.jobs.get(options.existingJobId) : undefined;

    if (blockingReason !== null) {
      const job = existingJob
        ? (() => {
            existingJob.status = 'queued';
            existingJob.queuePosition = this.queuedJobs.length + 1;
            existingJob.stage = blockingReason;
            return existingJob;
          })()
        : this.createJob(kind, totalBooks, ownerUserId, 'queued');
      if (!existingJob && initialCurrent) {
        job.currentBookId = initialCurrent.bookId;
        job.currentBookTitle = initialCurrent.bookTitle;
      }
      job.queuePosition = this.queuedJobs.length + 1;
      job.stage = blockingReason;
      this.persistJobSnapshot(job);

      let resolvePromise!: (finalJob: BatchJobState) => void;
      const deferredPromise = new Promise<BatchJobState>((resolve) => {
        resolvePromise = resolve;
      });

      this.queuedJobs.push({
        jobId: job.jobId,
        kind,
        conflictSpec: conflictSpec ?? {},
        abortController,
        runner,
        resolvePromise,
        enqueue,
        getPauseState: options?.getPauseState,
      });

      this.activeJobs.set(job.jobId, {
        kind,
        promise: deferredPromise,
        abortController,
        cancelRequested: false,
        pauseRequested: false,
        enqueue,
        conflictSpec,
        lockOrganizingLibraryIds: conflictSpec?.lockOrganizingLibraryIds,
      });

      this.emitBatchProgress(job);
      return this.cloneJob(job);
    }

    const job = existingJob
      ? (() => {
          existingJob.status = 'running';
          existingJob.queuePosition = null;
          existingJob.stage = null;
          this.persistJobSnapshot(existingJob);
          return existingJob;
        })()
      : this.createJob(kind, totalBooks, ownerUserId, 'running');
    if (!existingJob && initialCurrent) {
      job.currentBookId = initialCurrent.bookId;
      job.currentBookTitle = initialCurrent.bookTitle;
    }
    void this.executeJobNow(job, runner, abortController, {
      enqueue,
      conflictSpec,
    });
    this.emitBatchProgress(job);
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
    ) => Promise<BatchWorkerOutcome>,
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
      const libraryNotifier = createThrottledLibraryNotifier((reason, bId, lId) =>
        this.events.emitLibraryUpdated(reason, bId, lId)
      );
      let lastEmitAt = 0;
      const emitThrottled = (job: BatchJobState, force = false) => {
        const now = Date.now();
        if (force || now - lastEmitAt >= 200) {
          lastEmitAt = now;
          this.emitBatchProgress(job);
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
        current.percent = Math.round(
          (current.completedBooks / Math.max(1, current.totalBooks)) * 100
        );
        emitThrottled(current, i === 0);

        let itemResult: BatchJobItemResult;
        try {
          const outcome = await worker(seriesId, seriesRow, signal, item.options);
          itemResult = {
            bookId: seriesId,
            title,
            status: outcome.status,
            message: outcome.message,
            ...(outcome.details && outcome.details.length > 0 ? { details: outcome.details } : {}),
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
        next.completedBooks++;
        if (itemResult.status === 'succeeded') {
          next.succeededCount++;
          libraryNotifier.notify('entity_updated');
        } else if (itemResult.status === 'skipped') {
          next.skippedCount++;
        } else {
          next.failedCount++;
        }
        next.percent = Math.round((next.completedBooks / Math.max(1, next.totalBooks)) * 100);
        this.persistJobSnapshotIfDue(next);
        emitThrottled(next, i === queue.length - 1);

        if (signal.aborted) {
          if (i < queue.length - 1) {
            cancelled = true;
          }
          break;
        }
        if (this.isPauseRequested(jobId) && i < queue.length - 1) {
          libraryNotifier.flush();
          return this.pauseJobAtBoundary(jobId, {
            kind: next.kind,
            queue: queue.slice(i + 1),
          } as BatchJobPauseState);
        }
      }

      const done = this.jobs.get(jobId)!;
      done.currentBookId = null;
      done.currentBookTitle = null;
      done.finishedAt = new Date().toISOString();
      if (cancelled) {
        done.status = 'cancelled';
        done.percent = Math.round((done.completedBooks / Math.max(1, done.totalBooks)) * 100);
      } else {
        done.status = 'completed';
        done.percent = 100;
      }
      this.emitBatchProgress(done);

      libraryNotifier.flush();

      return this.cloneJob(done);
    } catch (err) {
      const failed = this.jobs.get(jobId)!;
      failed.status = 'failed';
      failed.currentBookId = null;
      failed.currentBookTitle = null;
      failed.error = err instanceof Error ? err.message : String(err);
      failed.finishedAt = new Date().toISOString();
      this.emitBatchProgress(failed);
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
    ) => Promise<BatchWorkerOutcome>,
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
      const libraryNotifier = createThrottledLibraryNotifier((reason, bId, lId) =>
        this.events.emitLibraryUpdated(reason, bId, lId)
      );
      let lastEmitAt = 0;
      const emitThrottled = (job: BatchJobState, force = false) => {
        const now = Date.now();
        if (force || now - lastEmitAt >= 200) {
          lastEmitAt = now;
          this.emitBatchProgress(job);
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
        current.percent = Math.round(
          (current.completedBooks / Math.max(1, current.totalBooks)) * 100
        );
        emitThrottled(current, i === 0);

        let itemResult: BatchJobItemResult;
        try {
          const outcome = await worker(authorId, author, signal, item.options);
          itemResult = {
            bookId: authorId,
            title,
            status: outcome.status,
            message: outcome.message,
            ...(outcome.details && outcome.details.length > 0 ? { details: outcome.details } : {}),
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
        next.completedBooks++;
        if (itemResult.status === 'succeeded') {
          next.succeededCount++;
          libraryNotifier.notify('entity_updated');
        } else if (itemResult.status === 'skipped') {
          next.skippedCount++;
        } else {
          next.failedCount++;
        }
        next.percent = Math.round((next.completedBooks / Math.max(1, next.totalBooks)) * 100);
        this.persistJobSnapshotIfDue(next);
        emitThrottled(next, i === queue.length - 1);

        if (signal.aborted) {
          if (i < queue.length - 1) {
            cancelled = true;
          }
          break;
        }
        if (this.isPauseRequested(jobId) && i < queue.length - 1) {
          libraryNotifier.flush();
          return this.pauseJobAtBoundary(jobId, {
            kind: next.kind,
            queue: queue.slice(i + 1),
          } as BatchJobPauseState);
        }
      }

      const done = this.jobs.get(jobId)!;
      done.currentBookId = null;
      done.currentBookTitle = null;
      done.finishedAt = new Date().toISOString();
      if (cancelled) {
        done.status = 'cancelled';
        done.percent = Math.round((done.completedBooks / Math.max(1, done.totalBooks)) * 100);
      } else {
        done.status = 'completed';
        done.percent = 100;
      }
      this.emitBatchProgress(done);

      libraryNotifier.flush();

      return this.cloneJob(done);
    } catch (err) {
      const failed = this.jobs.get(jobId)!;
      failed.status = 'failed';
      failed.currentBookId = null;
      failed.currentBookTitle = null;
      failed.error = err instanceof Error ? err.message : String(err);
      failed.finishedAt = new Date().toISOString();
      this.emitBatchProgress(failed);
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
      this.emitBatchProgress(job);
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
    ownerUserId?: string | null,
    status: 'queued' | 'running' = 'running'
  ): BatchJobState {
    const job: BatchJobState = {
      jobId: generateId(),
      kind,
      ownerUserId: ownerUserId ?? null,
      status,
      queuePosition: null,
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
    this.persistJobSnapshot(job);
    return job;
  }

  private loadPersistedJobs(): void {
    try {
      const nonTerminalStatuses: BatchJobState['status'][] = [
        'queued',
        'running',
        'pausing',
        'paused',
        'cancelling',
      ];
      const activeRows = this.db
        .select()
        .from(batchJobs)
        .where(inArray(batchJobs.status, nonTerminalStatuses))
        .orderBy(desc(batchJobs.startedAt))
        .all();
      const finishedRows = this.db
        .select()
        .from(batchJobs)
        .where(notInArray(batchJobs.status, nonTerminalStatuses))
        .orderBy(desc(batchJobs.startedAt))
        .limit(MAX_RETAINED_JOBS)
        .all();
      const rows = [...activeRows, ...finishedRows];

      const nowIso = new Date().toISOString();
      for (const row of rows) {
        let parsed: BatchJobState;
        try {
          parsed = JSON.parse(row.stateJson) as BatchJobState;
        } catch {
          continue;
        }
        if (!parsed || typeof parsed.jobId !== 'string' || typeof parsed.kind !== 'string') {
          continue;
        }
        const retryPayload = parseRetryPayloadJson(row.retryPayloadJson);
        if (retryPayload) {
          this.retryPayloads.set(parsed.jobId, retryPayload);
        }
        const pauseState = parsePauseStateJson(row.pauseStateJson);
        if (pauseState && parsed.status === 'paused') {
          this.pauseStates.set(parsed.jobId, pauseState);
        }
        if (isBatchJobActive(parsed.status)) {
          parsed = {
            ...parsed,
            status: 'failed',
            queuePosition: null,
            currentBookId: null,
            currentBookTitle: null,
            stage: null,
            currentFile: null,
            convertTelemetry: null,
            finishedAt: parsed.finishedAt ?? nowIso,
            error: parsed.error ?? 'Interrupted by server restart',
          };
          parsed.canRetry = this.isJobRetryable(parsed);
          parsed.canPause = false;
          parsed.canResume = false;
          this.persistJobSnapshot(parsed);
          recordBatchJobActivity(this.db, parsed);
        } else if (parsed.status === 'paused' && !pauseState) {
          parsed = {
            ...parsed,
            status: 'failed',
            queuePosition: null,
            currentBookId: null,
            currentBookTitle: null,
            stage: null,
            currentFile: null,
            convertTelemetry: null,
            finishedAt: parsed.finishedAt ?? nowIso,
            error: 'Unable to resume: persisted pause state is missing or corrupted',
          };
          parsed.canRetry = this.isJobRetryable(parsed);
          parsed.canPause = false;
          parsed.canResume = false;
          this.persistJobSnapshot(parsed);
          recordBatchJobActivity(this.db, parsed);
        } else {
          parsed.canRetry = this.isJobRetryable(parsed);
          parsed.canPause = this.isJobPausable(parsed);
          parsed.canResume = this.isJobResumable(parsed);
        }
        this.jobs.set(parsed.jobId, parsed);
        this.syncAndCapJobResults(parsed);
      }
    } catch (err) {
      if (!isMissingTableError(err)) {
        console.warn(
          '[batch-jobs] Failed to hydrate persisted jobs:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  private persistJobSnapshot(job: BatchJobState): void {
    try {
      const succeededIds = this.syncAndCapJobResults(job);
      const resultsSlice =
        job.results.length > MAX_PERSISTED_JOB_RESULTS
          ? job.results.slice(-MAX_PERSISTED_JOB_RESULTS)
          : job.results;
      const snapshot: BatchJobState = {
        ...job,
        canRetry: this.isJobRetryable(job),
        canPause: this.isJobPausable(job),
        canResume: this.isJobResumable(job),
        convertTelemetry: isBatchJobActive(job.status)
          ? job.convertTelemetry
            ? { ...job.convertTelemetry }
            : null
          : null,
        results: resultsSlice.map(cloneBatchJobItemResult),
      };
      const stateJson = JSON.stringify(snapshot);
      const rawRetryPayload = this.retryPayloads.get(snapshot.jobId);
      const retryPayload =
        rawRetryPayload && succeededIds.size > 0
          ? pruneSucceededFromRetryPayload(rawRetryPayload, succeededIds)
          : rawRetryPayload;
      const retryPayloadJson = retryPayload ? JSON.stringify(retryPayload) : null;
      const pauseState = this.pauseStates.get(snapshot.jobId);
      const pauseStateJson = pauseState ? serializePauseState(pauseState) : null;
      this.db
        .insert(batchJobs)
        .values({
          jobId: snapshot.jobId,
          kind: snapshot.kind,
          ownerUserId: snapshot.ownerUserId ?? null,
          status: snapshot.status,
          startedAt: snapshot.startedAt,
          finishedAt: snapshot.finishedAt ?? null,
          stateJson,
          retryPayloadJson,
          pauseStateJson,
        })
        .onConflictDoUpdate({
          target: batchJobs.jobId,
          set: {
            status: snapshot.status,
            finishedAt: snapshot.finishedAt ?? null,
            stateJson,
            retryPayloadJson,
            pauseStateJson,
          },
        })
        .run();
      this.lastPersistedCompletedBooks.set(snapshot.jobId, snapshot.completedBooks);
      this.lastPersistedAtMs.set(snapshot.jobId, Date.now());
    } catch (err) {
      // Never fail a batch job if persistence encounters an error, but surface it in logs
      console.warn(
        `[batch-jobs] Failed to persist job snapshot ${job.jobId}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  private prunePersistedJobs(): void {
    try {
      const finishedRows = this.db
        .select({ jobId: batchJobs.jobId })
        .from(batchJobs)
        .where(
          notInArray(batchJobs.status, ['queued', 'running', 'pausing', 'paused', 'cancelling'])
        )
        .orderBy(desc(batchJobs.startedAt))
        .all();

      if (finishedRows.length <= MAX_RETAINED_JOBS) return;
      const toDelete = finishedRows.slice(MAX_RETAINED_JOBS).map((row) => row.jobId);
      if (toDelete.length > 0) {
        this.db.delete(batchJobs).where(inArray(batchJobs.jobId, toDelete)).run();
      }
    } catch (err) {
      if (!isMissingTableError(err)) {
        console.warn(
          '[batch-jobs] Failed to prune persisted jobs:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  private trimOldJobs(): void {
    if (this.jobs.size <= MAX_RETAINED_JOBS) return;
    const finished = Array.from(this.jobs.values())
      .filter((j) => !isBatchJobActive(j.status) && !isBatchJobPaused(j.status))
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    while (this.jobs.size > MAX_RETAINED_JOBS && finished.length > 0) {
      const oldest = finished.shift();
      if (oldest) {
        this.jobs.delete(oldest.jobId);
        this.inboxScanResults.delete(oldest.jobId);
        this.silenceDetectResults.delete(oldest.jobId);
        this.backupResults.delete(oldest.jobId);
        this.backupRestoreResults.delete(oldest.jobId);
        this.retryPayloads.delete(oldest.jobId);
        this.pauseStates.delete(oldest.jobId);
        this.lastPersistedCompletedBooks.delete(oldest.jobId);
        this.lastPersistedAtMs.delete(oldest.jobId);
        this.succeededBookIds.delete(oldest.jobId);
        this.syncedResultCount.delete(oldest.jobId);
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
      canRetry: this.isJobRetryable(job),
      canPause: this.isJobPausable(job),
      canResume: this.isJobResumable(job),
      convertTelemetry: job.convertTelemetry ? { ...job.convertTelemetry } : null,
      results: resultsSlice.map(cloneBatchJobItemResult),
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
    ) => Promise<BatchWorkerOutcome>,
    completionReason: 'book_updated' | 'scan',
    signal: AbortSignal,
    options?: { notifyPerItem?: boolean }
  ): Promise<BatchJobState> {
    try {
      const booksById = new Map<string, Book>();
      const BOOK_PRELOAD_CHUNK_SIZE = 100;
      const loadBooksChunk = (startIdx: number) => {
        booksById.clear();
        const chunkIds = queue
          .slice(startIdx, startIdx + BOOK_PRELOAD_CHUNK_SIZE)
          .map((item) => item.id);
        if (chunkIds.length === 0) return;
        for (const row of this.db.select().from(books).where(inArray(books.id, chunkIds)).all()) {
          booksById.set(row.id, row);
        }
      };

      let cancelled = false;
      const libraryNotifier = createThrottledLibraryNotifier((reason, bId, lId) =>
        this.events.emitLibraryUpdated(reason, bId, lId)
      );
      let lastEmitAt = 0;
      const emitThrottled = (job: BatchJobState, force = false) => {
        const now = Date.now();
        if (force || now - lastEmitAt >= 200) {
          lastEmitAt = now;
          this.emitBatchProgress(job);
        }
      };

      for (let i = 0; i < queue.length; i++) {
        if (signal.aborted) {
          cancelled = true;
          break;
        }
        if (i % BOOK_PRELOAD_CHUNK_SIZE === 0) {
          loadBooksChunk(i);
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
        current.percent = Math.round(
          (current.completedBooks / Math.max(1, current.totalBooks)) * 100
        );
        emitThrottled(current, i === 0);

        let itemResult: BatchJobItemResult;
        try {
          const outcome = await worker(bookId, book, signal, item.options);
          itemResult = {
            bookId,
            title,
            status: outcome.status,
            message: outcome.message,
            ...(outcome.details && outcome.details.length > 0 ? { details: outcome.details } : {}),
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
        next.completedBooks++;
        if (itemResult.status === 'succeeded') next.succeededCount++;
        else if (itemResult.status === 'skipped') next.skippedCount++;
        else next.failedCount++;
        next.percent = Math.round((next.completedBooks / Math.max(1, next.totalBooks)) * 100);
        this.persistJobSnapshotIfDue(next);
        emitThrottled(next, i === queue.length - 1);

        if (
          options?.notifyPerItem &&
          (itemResult.status === 'succeeded' || completionReason === 'scan')
        ) {
          libraryNotifier.notify(completionReason, bookId, book?.libraryId ?? undefined);
        }

        if (signal.aborted) {
          if (i < queue.length - 1) {
            cancelled = true;
          }
          break;
        }
        if (this.isPauseRequested(jobId) && i < queue.length - 1) {
          if (options?.notifyPerItem) {
            libraryNotifier.flush();
          }
          return this.pauseJobAtBoundary(jobId, {
            kind: next.kind,
            queue: queue.slice(i + 1),
          } as BatchJobPauseState);
        }
      }

      const done = this.jobs.get(jobId)!;
      done.currentBookId = null;
      done.currentBookTitle = null;
      this.clearJobTelemetry(done);
      done.finishedAt = new Date().toISOString();
      if (cancelled) {
        done.status = 'cancelled';
        done.percent = Math.round((done.completedBooks / Math.max(1, done.totalBooks)) * 100);
      } else {
        done.status = 'completed';
        done.percent = 100;
      }
      this.emitBatchProgress(done);

      if (options?.notifyPerItem) {
        libraryNotifier.flush();
      } else if (
        done.succeededCount > 0 ||
        (completionReason === 'scan' && done.completedBooks > 0)
      ) {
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
      this.emitBatchProgress(failed);
      return this.cloneJob(failed);
    } finally {
      this.lastTelemetryEmitMs.delete(jobId);
      this.activeJobs.delete(jobId);
    }
  }
}
