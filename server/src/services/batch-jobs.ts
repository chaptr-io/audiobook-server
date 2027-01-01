import type { Database } from 'bun:sqlite';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import type { AudibleRegion, FetchLike } from '../lib/audible';
import type { AudioIdentifyResult } from '../lib/audio-identify';
import type { SilenceDetectOptions, SilenceDetectResult } from '../lib/chapters';
import type { AppDependencies } from '../types';
import {
  type CreateBackupOptions,
  type CreateBackupResult,
  onRestoreStagingEnded,
  type StageRestoreOptions,
  type StageRestoreResult,
} from './backup';
import {
  type ActiveBatchJobEntry,
  getBlockingReason,
  type QueuedBatchJobEntry,
} from './batch/conflicts';
import {
  type BatchJobControlHost,
  cancelBatchJob,
  pauseBatchJob,
  resumeBatchJob,
  retryBatchJob,
} from './batch/job-controls';
import { isEffectivePauseRequested } from './batch/lifecycle';
import { type BatchJobPauseState, isBatchJobKindPausable } from './batch/pause-state';
import { BatchJobPersistence, MAX_RETAINED_JOBS } from './batch/persistence';
import { BatchResultCaches } from './batch/result-caches';
import {
  type BatchJobRetryPayload,
  isBatchJobStatusRetryable,
  mergeRetryPayloads,
  type RetryDispatchContext,
  stripQuickMatchSecrets,
  stripRefreshRatingsSecrets,
} from './batch/retry-payload';
import {
  startBatchCheckAuthorsAudible,
  startBatchCheckNarratorsAudible,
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
import {
  type BatchAlignEbooksOptions,
  startBatchAlignEbooks,
} from './batch/runners/ebook-align-jobs';
import type {
  BatchJobHost,
  BatchQueueItem,
  BookTelemetryUpdate,
  InboxScanResult,
  ServerSyncJobResultEntry,
} from './batch/runners/host';
import {
  startBackupJob,
  startBackupRestoreJob,
  startHardcoverSync,
  type StartServerSyncJobOptions,
  startServerSyncJob,
} from './batch/runners/maintenance-jobs';
import {
  type StartIdentifyAudioJobInput,
  startBatchAnalyzeLoudness,
  startBatchCheckFileMetadata,
  startBatchEmbed,
  startBatchImportFileMetadata,
  startBatchRescan,
  startDetectSilenceJob,
  startIdentifyAudioJob,
} from './batch/runners/metadata-jobs';
import {
  startBatchOrganize,
  startInboxImportJob,
  startInboxScanJob,
  startInboxSplitJob,
} from './batch/runners/organize-inbox-jobs';
import { startBatchRefreshRatings } from './batch/runners/refresh-ratings';
import {
  runSequentialAuthorJob,
  runSequentialBookJob,
  runSequentialNarratorJob,
  type SequentialRunnerHost,
  runSequentialSeriesJob,
} from './batch/sequential-runner';
import { SyncMutationLockRegistry, type SyncMutationScope } from './batch/sync-mutation-locks';
import {
  applyBatchBookTelemetry,
  clearBatchJobTelemetry,
  cloneBatchJobState,
  createBatchJobState,
} from './batch/telemetry';
import {
  type BatchCheckFileMetadataOptions,
  type BatchEmbedOptions,
  type BatchImportFileMetadataOptions,
  type BatchMatchAuthorsOptions,
  type BatchQuickMatchOptions,
  type BatchRefreshRatingsOptions,
  type BatchRescanOptions,
  type CancelBatchJobOutcome,
  isBatchJobActive,
  isBatchJobExecuting,
  isBatchJobPaused,
  type JobConflictSpec,
  type PauseBatchJobOutcome,
  QUICK_MATCH_OVERWRITE_FIELDS,
  type ResumeBatchJobOutcome,
} from './batch/types';
import type { BookHistoryActor } from './book-history';
import type { MetadataEmbedder } from './embedder';
import type { BatchJobKind, BatchJobState, EventBus } from './events';
import type { HardcoverSyncService } from './hardcover-sync';
import type { InboxDeleteItemInput, InboxStagedItem } from './inbox';
import {
  type AuthorMergeGroupInput,
  type NarratorMergeGroupInput,
  startBatchMergeAuthorsJob,
  startBatchMergeNarratorsJob,
} from './merge-entities';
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
  type CancelBatchJobOutcome,
  type InboxScanResult,
  QUICK_MATCH_OVERWRITE_FIELDS,
  type SyncMutationScope,
};

export class BatchJobManager {
  private readonly jobs = new Map<string, BatchJobState>();
  private readonly activeJobs = new Map<string, ActiveBatchJobEntry>();
  private readonly queuedJobs: QueuedBatchJobEntry[] = [];
  private readonly organizingLibraryIds = new Set<string>();
  private unsubscribeEvents: (() => void) | null = null;
  private unsubscribeRestoreStagingEnded: (() => void) | null = null;
  private readonly lastTelemetryEmitMs = new Map<string, number>();
  private readonly caches: BatchResultCaches;
  private readonly syncLocks: SyncMutationLockRegistry;
  private readonly persistence: BatchJobPersistence;
  private readonly retryPayloads = new Map<string, BatchJobRetryPayload>();
  private readonly pauseStates = new Map<string, BatchJobPauseState>();
  private pendingResumeContext: {
    existingJobId: string;
    queue: BatchQueueItem<unknown>[];
  } | null = null;
  private readonly host: BatchJobHost;
  private readonly controlHost: BatchJobControlHost;
  private readonly sequentialHost: SequentialRunnerHost;

  constructor(
    private readonly config: AppConfig,
    private readonly db: AppDatabase,
    private readonly sqlite: Database,
    private readonly scanner: LibraryScanner,
    private readonly embedder: MetadataEmbedder,
    private readonly events: EventBus,
    private readonly getFetchFn: () => FetchLike
  ) {
    this.caches = new BatchResultCaches(this.db);
    this.syncLocks = new SyncMutationLockRegistry({
      scanner: this.scanner,
      embedder: this.embedder,
      isOrganizingLibrary: (libraryId) => this.isOrganizingLibrary(libraryId),
      hasRunningJobKind: (kinds) => this.hasRunningJobKind(kinds),
      hasActiveJobKind: (kinds) => this.hasActiveJobKind(kinds),
      onMutationReleased: () => {
        if (this.queuedJobs.length > 0) {
          setTimeout(() => this.drainQueue(), 0);
        }
      },
    });
    this.persistence = new BatchJobPersistence(
      this.config,
      this.db,
      this.sqlite,
      this.jobs,
      this.retryPayloads,
      this.pauseStates,
      {
        isJobRetryable: (job) => this.isJobRetryable(job),
        isJobPausable: (job) => this.isJobPausable(job),
        isJobResumable: (job) => this.isJobResumable(job),
      }
    );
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
    this.sequentialHost = {
      db: this.db,
      events: this.events,
      jobs: this.jobs,
      activeJobs: this.activeJobs,
      lastTelemetryEmitMs: this.lastTelemetryEmitMs,
      isPauseRequested: (jobId) => this.isPauseRequested(jobId),
      pauseJobAtBoundary: (jobId, pauseState) => this.pauseJobAtBoundary(jobId, pauseState),
      clearJobTelemetry: (job) => this.clearJobTelemetry(job),
      persistJobSnapshotIfDue: (job) => this.persistJobSnapshotIfDue(job),
      emitBatchProgress: (job) => this.emitBatchProgress(job),
      cloneJob: (job, maxResults) => this.cloneJob(job, maxResults),
    };
    this.host = {
      config: this.config,
      db: this.db,
      sqlite: this.sqlite,
      scanner: this.scanner,
      embedder: this.embedder,
      events: eventsWithRetryFlag,
      organizingLibraryIds: this.organizingLibraryIds,
      lastTelemetryEmitMs: this.lastTelemetryEmitMs,
      inboxScanResults: this.caches.inboxScanResults,
      silenceDetectResults: this.caches.silenceDetectResults,
      audioIdentifyResults: this.caches.audioIdentifyResults,
      backupResults: this.caches.backupResults,
      backupRestoreResults: this.caches.backupRestoreResults,
      serverSyncResults: this.caches.serverSyncResults,
      getFetchFn: () => this.getFetchFn(),
      setLatestInboxScanJobId: (jobId) => {
        this.caches.setLatestInboxScanJobId(jobId);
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
        runSequentialBookJob(
          this.sequentialHost,
          jobId,
          queue,
          worker,
          completionReason,
          signal,
          options
        ),
      runSequentialSeriesJob: (jobId, queue, worker, signal) =>
        runSequentialSeriesJob(this.sequentialHost, jobId, queue, worker, signal),
      runSequentialAuthorJob: (jobId, queue, worker, signal) =>
        runSequentialAuthorJob(this.sequentialHost, jobId, queue, worker, signal),
      runSequentialNarratorJob: (jobId, queue, worker, signal) =>
        runSequentialNarratorJob(this.sequentialHost, jobId, queue, worker, signal),
      enqueueAnalyzeLoudness: (bookIds) => {
        if (bookIds.length > 0) {
          this.startBatchAnalyzeLoudness(bookIds);
        }
      },
    };
    this.controlHost = {
      config: this.config,
      db: this.db,
      manager: this,
      runnerHost: this.host,
      jobs: this.jobs,
      activeJobs: this.activeJobs,
      queuedJobs: this.queuedJobs,
      pauseStates: this.pauseStates,
      retryPayloads: this.retryPayloads,
      persistence: this.persistence,
      setPendingResumeContext: (ctx) => {
        this.pendingResumeContext = ctx;
      },
      getJob: (jobId) => this.getJob(jobId),
      cloneJob: (job, maxResults) => this.cloneJob(job, maxResults),
      clearJobTelemetry: (job) => this.clearJobTelemetry(job),
      persistJobSnapshot: (job) => this.persistJobSnapshot(job),
      prunePersistedJobs: () => this.prunePersistedJobs(),
      emitBatchProgress: (job) => this.emitBatchProgress(job),
      drainQueue: () => this.drainQueue(),
      pauseJobAtBoundary: (jobId, pauseState) => this.pauseJobAtBoundary(jobId, pauseState),
    };

    this.loadPersistedJobs();

    if (typeof this.events?.subscribe === 'function') {
      this.unsubscribeEvents = this.events.subscribe((event) => {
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
        } else if (
          event.type === 'embed_progress' &&
          (event.job.status === 'completed' ||
            event.job.status === 'failed' ||
            event.job.status === 'cancelled')
        ) {
          if (this.queuedJobs.length > 0) {
            setTimeout(() => this.drainQueue(), 0);
          }
        }
      });
    }
    this.unsubscribeRestoreStagingEnded = onRestoreStagingEnded(() => {
      if (this.queuedJobs.length > 0) {
        setTimeout(() => this.drainQueue(), 0);
      }
    });
  }

  private disposed = false;

  dispose(): void {
    this.disposed = true;
    this.unsubscribeEvents?.();
    this.unsubscribeEvents = null;
    this.unsubscribeRestoreStagingEnded?.();
    this.unsubscribeRestoreStagingEnded = null;
  }

  isOrganizingLibrary(libraryId?: string): boolean {
    if (!libraryId) {
      return this.organizingLibraryIds.size > 0;
    }
    return this.organizingLibraryIds.has(libraryId);
  }

  hasActiveSyncMutation(libraryId?: string): boolean {
    return this.syncLocks.hasActiveSyncMutation(libraryId);
  }

  hasActiveBookMutation(bookId: string): boolean {
    return this.syncLocks.hasActiveBookMutation(bookId);
  }

  hasActiveInboxUpload(): boolean {
    return this.syncLocks.hasActiveInboxUpload();
  }

  tryAcquireSyncMutation(
    scope: SyncMutationScope
  ): { ok: true; release: () => void } | { ok: false; reason: string } {
    return this.syncLocks.tryAcquireSyncMutation(scope);
  }

  hasScanConflictingJob(libraryId?: string): boolean {
    return this.syncLocks.hasScanConflictingJob(libraryId);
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
    return this.persistence.getDismissedJobIds(userId);
  }

  dismissJob(userId: string, jobId: string): 'dismissed' | 'running' {
    return this.persistence.dismissJob(userId, jobId);
  }

  dismissFinishedJobs(userId: string, isAdmin: boolean, requestedJobIds?: string[]): string[] {
    return this.persistence.dismissFinishedJobs(userId, isAdmin, requestedJobIds);
  }

  getSilenceDetectResult(jobId: string): { bookId: string; result: SilenceDetectResult } | null {
    return this.caches.getSilenceDetectResult(jobId);
  }

  getAudioIdentifyResult(jobId: string): { targetId: string; result: AudioIdentifyResult } | null {
    return this.caches.getAudioIdentifyResult(jobId);
  }

  getBackupResult(jobId: string): CreateBackupResult | null {
    return this.caches.getBackupResult(jobId);
  }

  getServerSyncResult(jobId: string, ownerUserId: string): ServerSyncJobResultEntry | null {
    return this.caches.getServerSyncResult(jobId, ownerUserId);
  }

  getLatestSilenceDetectForBook(
    bookId: string
  ):
    | { status: 'running'; job: BatchJobState }
    | { status: 'completed'; jobId: string; result: SilenceDetectResult }
    | null {
    return this.caches.getLatestSilenceDetectForBook(bookId, this.jobs.values(), (j) =>
      this.cloneJob(j)
    );
  }

  clearSilenceDetectResultsForBook(bookId: string): void {
    this.caches.clearSilenceDetectResultsForBook(bookId);
  }

  waitForJob(jobId: string): Promise<BatchJobState | null> {
    const active = this.activeJobs.get(jobId);
    if (active) return active.promise;
    return Promise.resolve(this.getJob(jobId));
  }

  cancelJob(jobId: string, waitTimeoutMs = 5000): Promise<CancelBatchJobOutcome> {
    return cancelBatchJob(this.controlHost, jobId, waitTimeoutMs);
  }

  pauseJob(jobId: string, waitTimeoutMs = 5000): Promise<PauseBatchJobOutcome> {
    return pauseBatchJob(this.controlHost, jobId, waitTimeoutMs);
  }

  resumeJob(
    jobId: string,
    context: Omit<RetryDispatchContext, 'db' | 'config'> = {}
  ): ResumeBatchJobOutcome {
    return resumeBatchJob(this.controlHost, jobId, context);
  }

  private isPauseRequested(jobId: string): boolean {
    return isEffectivePauseRequested(this.activeJobs.get(jobId));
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
    return retryBatchJob(this.controlHost, jobId, context);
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

  private persistJobSnapshotIfDue(job: BatchJobState): void {
    this.persistence.persistJobSnapshotIfDue(job);
  }

  private emitBatchProgress(job: BatchJobState): void {
    job.canRetry = this.isJobRetryable(job);
    job.canPause = this.isJobPausable(job);
    job.canResume = this.isJobResumable(job);
    if (
      isBatchJobActive(job.status) &&
      job.completedBooks !== this.persistence.getLastPersistedCompletedBooks(job.jobId)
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

  startBatchAlignEbooks(bookIds: string[], options: BatchAlignEbooksOptions = {}): BatchJobState {
    return this.attachRetryPayload(startBatchAlignEbooks(this.host, bookIds, options), {
      kind: 'align_ebook',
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
      hardcoverToken?: string | null;
    } = {}
  ): BatchJobState {
    const {
      updatedRatingBookIds: _ignored,
      hardcoverToken: _ignoredToken,
      ...serializableOptions
    } = options;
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

  startBatchCheckNarratorsAudible(
    narratorIds: string[],
    options: { region?: AudibleRegion; onlyUnchecked?: boolean } = {}
  ): BatchJobState {
    return this.attachRetryPayload(
      startBatchCheckNarratorsAudible(this.host, narratorIds, options),
      {
        kind: 'check_narrators_audible',
        narratorIds: Array.from(new Set(narratorIds)),
        options: { ...options },
      }
    );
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
      analyzeLoudness?: boolean;
      triggeredByUserId?: string | null;
      triggeredByUsername?: string | null;
    }
  ): BatchJobState {
    return startInboxImportJob(this.host, items, options);
  }

  getInboxScanResult(jobId?: string): InboxScanResult | null {
    return this.caches.getInboxScanResult(jobId);
  }

  updateLatestInboxScanItems(items: InboxStagedItem[]): void {
    this.caches.updateLatestInboxScanItems(items);
  }

  replaceInboxScanItem(sourceRelativePath: string, replacementItems: InboxStagedItem[]): void {
    this.caches.replaceInboxScanItem(sourceRelativePath, replacementItems);
  }

  pruneInboxScanResults(sourceRelativePaths: string[]): void {
    this.caches.pruneInboxScanResults(sourceRelativePaths);
  }

  startInboxScanJob(
    options: {
      region?: AudibleRegion;
      autoQuickMatch?: boolean;
      force?: boolean;
      skipMatched?: boolean;
      hardcoverToken?: string;
    } = {}
  ): BatchJobState {
    const { hardcoverToken: _hc, ...serializableOptions } = options;
    return this.attachRetryPayload(startInboxScanJob(this.host, options), {
      kind: 'inbox_scan',
      options: serializableOptions,
    });
  }

  startInboxSplitJob(options: {
    sourceRelativePath: string;
    trackRelativePaths: string[];
    region?: AudibleRegion;
    autoQuickMatch?: boolean;
    hardcoverToken?: string;
  }): BatchJobState {
    return startInboxSplitJob(this.host, options);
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
    return this.caches.getBackupRestoreResult(jobId);
  }

  startServerSyncJob(options: StartServerSyncJobOptions): BatchJobState {
    return startServerSyncJob(this.host, options);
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
      batchLabel?: string | null;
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

  startIdentifyAudioJob(input: StartIdentifyAudioJobInput): BatchJobState {
    return startIdentifyAudioJob(this.host, input);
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

  private resolveBlockingReason(
    kind: BatchJobKind,
    spec: JobConflictSpec | undefined,
    earlierQueued: readonly QueuedBatchJobEntry[]
  ): string | null {
    return getBlockingReason(kind, spec, earlierQueued, {
      jobs: this.jobs,
      activeJobs: this.activeJobs,
      organizingLibraryIds: this.organizingLibraryIds,
      scanner: this.scanner,
      embedder: this.embedder,
      syncLocks: this.syncLocks,
      hasActiveInboxUpload: () => this.hasActiveInboxUpload(),
    });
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
          this.persistence.clearThrottleForJob(job.jobId);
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
    if (this.disposed || this.queuedJobs.length === 0) return;

    const remaining: QueuedBatchJobEntry[] = [];
    for (const queued of this.queuedJobs) {
      const job = this.jobs.get(queued.jobId);
      if (!job || job.status !== 'queued') {
        continue;
      }
      const blockingReason = this.resolveBlockingReason(
        queued.kind,
        queued.conflictSpec,
        remaining
      );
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
        this.resolveBlockingReason(queued.kind, queued.conflictSpec, seenEarlier) ??
        'Waiting in queue';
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
      onCancelQueued?: () => void;
    }
  ): BatchJobState {
    const blockingReason = this.resolveBlockingReason(kind, conflictSpec, this.queuedJobs);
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
        onCancelQueued: options?.onCancelQueued,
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

  private applyBookTelemetry(job: BatchJobState, update: BookTelemetryUpdate): void {
    applyBatchBookTelemetry(job, update, this.lastTelemetryEmitMs, (j) =>
      this.emitBatchProgress(j)
    );
  }

  private clearJobTelemetry(job: BatchJobState): void {
    clearBatchJobTelemetry(job);
  }

  private createJob(
    kind: BatchJobKind,
    totalBooks: number,
    ownerUserId?: string | null,
    status: 'queued' | 'running' = 'running'
  ): BatchJobState {
    const job = createBatchJobState(kind, totalBooks, ownerUserId, status);
    this.jobs.set(job.jobId, job);
    this.trimOldJobs();
    this.persistJobSnapshot(job);
    return job;
  }

  private loadPersistedJobs(): void {
    this.persistence.loadPersistedJobs();
  }

  private persistJobSnapshot(job: BatchJobState): void {
    this.persistence.persistJobSnapshot(job);
  }

  private prunePersistedJobs(): void {
    this.persistence.prunePersistedJobs();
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
        this.caches.deleteForJob(oldest.jobId);
        this.retryPayloads.delete(oldest.jobId);
        this.pauseStates.delete(oldest.jobId);
        this.persistence.deleteTrackingForJob(oldest.jobId);
      }
    }
  }

  private cloneJob(job: BatchJobState, maxResults?: number): BatchJobState {
    return cloneBatchJobState(
      job,
      {
        canRetry: this.isJobRetryable(job),
        canPause: this.isJobPausable(job),
        canResume: this.isJobResumable(job),
      },
      maxResults
    );
  }
}
