import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import { getGoogleBooksApiKey } from '../../lib/app-settings';
import type { BatchJobManager } from '../batch-jobs';
import type { BatchJobItemResult, BatchJobState } from '../events';
import { getUserHardcoverToken } from '../hardcover-sync';
import type { ActiveBatchJobEntry, QueuedBatchJobEntry } from './conflicts';
import { evaluateCancelJob, evaluatePauseJob, evaluateResumeJob } from './lifecycle';
import { type BatchJobPauseState, isBatchJobKindPausable } from './pause-state';
import type { BatchJobPersistence } from './persistence';
import {
  type BatchJobRetryPayload,
  dispatchRetryPayload,
  isBatchJobStatusRetryable,
  type RetryDispatchContext,
} from './retry-payload';
import {
  startBatchCheckAuthorsAudible,
  startBatchCheckNarratorsAudible,
  startBatchCheckSeriesAudible,
  startBatchMatchAuthors,
  startBatchQuickMatch,
} from './runners/audible-jobs';
import { startBatchConvertJob } from './runners/convert-jobs';
import { startBatchAlignEbooks } from './runners/ebook-align-jobs';
import type { BatchJobHost, BatchQueueItem } from './runners/host';
import {
  startBatchAnalyzeLoudness,
  startBatchCheckFileMetadata,
  startBatchEmbed,
  startBatchImportFileMetadata,
  startBatchRescan,
} from './runners/metadata-jobs';
import { startBatchRefreshRatings } from './runners/refresh-ratings';
import {
  type CancelBatchJobOutcome,
  isBatchJobActive,
  type PauseBatchJobOutcome,
  type ResumeBatchJobOutcome,
} from './types';

export interface BatchJobControlHost {
  config: AppConfig;
  db: AppDatabase;
  manager: BatchJobManager;
  runnerHost: BatchJobHost;
  jobs: Map<string, BatchJobState>;
  activeJobs: Map<string, ActiveBatchJobEntry>;
  queuedJobs: QueuedBatchJobEntry[];
  pauseStates: Map<string, BatchJobPauseState>;
  retryPayloads: Map<string, BatchJobRetryPayload>;
  persistence: BatchJobPersistence;
  setPendingResumeContext: (
    ctx: { existingJobId: string; queue: BatchQueueItem<unknown>[] } | null
  ) => void;
  getJob: (jobId: string) => BatchJobState | null;
  cloneJob: (job: BatchJobState, maxResults?: number) => BatchJobState;
  clearJobTelemetry: (job: BatchJobState) => void;
  persistJobSnapshot: (job: BatchJobState) => void;
  prunePersistedJobs: () => void;
  emitBatchProgress: (job: BatchJobState) => void;
  drainQueue: () => void;
  pauseJobAtBoundary: (jobId: string, pauseState: BatchJobPauseState) => BatchJobState;
}

export async function cancelBatchJob(
  host: BatchJobControlHost,
  jobId: string,
  waitTimeoutMs = 5000
): Promise<CancelBatchJobOutcome> {
  const queuedIdx = host.queuedJobs.findIndex((q) => q.jobId === jobId);
  const entry = host.activeJobs.get(jobId);
  const existing = host.jobs.get(jobId);

  if (queuedIdx === -1 && !entry && !existing) {
    return { outcome: 'not_found' };
  }

  const decision = evaluateCancelJob({
    status: existing?.status ?? 'queued',
    inQueue: queuedIdx !== -1,
    hasActiveEntry: Boolean(entry),
    cancelRequested: Boolean(entry?.cancelRequested),
  });

  if (decision === 'cancel_queued') {
    const [queued] = host.queuedJobs.splice(queuedIdx, 1);
    try {
      queued?.onCancelQueued?.();
    } catch {
      // Best-effort cleanup of queued job resources (e.g., staged restore upload).
    }
    host.activeJobs.delete(jobId);
    const job = host.jobs.get(jobId);
    if (job) {
      job.status = 'cancelled';
      job.queuePosition = null;
      job.stage = null;
      job.currentBookId = null;
      job.currentBookTitle = null;
      job.finishedAt = new Date().toISOString();
      host.persistJobSnapshot(job);
      host.prunePersistedJobs();
      host.emitBatchProgress(job);
      const snapshot = host.cloneJob(job);
      queued?.resolvePromise(snapshot);
      host.drainQueue();
      return { outcome: 'cancelled', job: snapshot };
    }
    host.drainQueue();
    return { outcome: 'not_found' };
  }

  if (decision === 'cancel_paused' && existing) {
    host.pauseStates.delete(jobId);
    existing.status = 'cancelled';
    existing.queuePosition = null;
    existing.stage = null;
    existing.currentBookId = null;
    existing.currentBookTitle = null;
    host.clearJobTelemetry(existing);
    existing.finishedAt = new Date().toISOString();
    host.persistJobSnapshot(existing);
    host.prunePersistedJobs();
    host.emitBatchProgress(existing);
    return { outcome: 'cancelled', job: host.cloneJob(existing) };
  }

  if (decision === 'not_running' || !entry) {
    return existing
      ? { outcome: 'not_running', job: host.cloneJob(existing) }
      : { outcome: 'not_found' };
  }

  if (decision === 'request_cancel') {
    entry.cancelRequested = true;
    entry.pauseRequested = false;
    const job = host.jobs.get(jobId);
    if (job && (job.status === 'running' || job.status === 'pausing')) {
      job.status = 'cancelling';
      host.emitBatchProgress(job);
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

  const current = host.getJob(jobId);
  if (!current) {
    return { outcome: 'not_found' };
  }
  return { outcome: 'cancelling', job: current };
}

export async function pauseBatchJob(
  host: BatchJobControlHost,
  jobId: string,
  waitTimeoutMs = 5000
): Promise<PauseBatchJobOutcome> {
  const existing = host.jobs.get(jobId);
  if (!existing) {
    return { outcome: 'not_found' };
  }

  const queuedIdx = host.queuedJobs.findIndex((q) => q.jobId === jobId);
  const queued = queuedIdx !== -1 ? host.queuedJobs[queuedIdx]! : null;
  const queuedPauseState = queued ? (queued.getPauseState?.() ?? null) : null;
  const entry = host.activeJobs.get(jobId);

  const decision = evaluatePauseJob({
    status: existing.status,
    pausable: isBatchJobKindPausable(existing.kind),
    inQueue: queuedIdx !== -1,
    hasQueuedPauseState: queuedPauseState !== null,
    hasActiveEntry: Boolean(entry),
    cancelRequested: Boolean(entry?.cancelRequested),
    pauseRequested: Boolean(entry?.pauseRequested),
  });

  if (decision === 'not_pausable') {
    return { outcome: 'not_pausable', job: host.cloneJob(existing) };
  }

  if (decision === 'pause_queued' && queued && queuedPauseState) {
    host.queuedJobs.splice(queuedIdx, 1);
    host.activeJobs.delete(jobId);
    const pausedSnapshot = host.pauseJobAtBoundary(jobId, queuedPauseState);
    queued.resolvePromise(pausedSnapshot);
    host.drainQueue();
    return { outcome: 'paused', job: pausedSnapshot };
  }

  if (decision === 'already_paused') {
    return { outcome: 'paused', job: host.cloneJob(existing) };
  }

  if (decision === 'not_running' || !entry) {
    return { outcome: 'not_running', job: host.cloneJob(existing) };
  }

  if (decision === 'request_pause') {
    entry.pauseRequested = true;
    if (existing.status === 'running') {
      existing.status = 'pausing';
      host.emitBatchProgress(existing);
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

  const current = host.getJob(jobId);
  if (!current) {
    return { outcome: 'not_found' };
  }
  return { outcome: 'pausing', job: current };
}

function dispatchResumePauseState(
  host: BatchJobControlHost,
  jobId: string,
  pauseState: BatchJobPauseState,
  context: Omit<RetryDispatchContext, 'db' | 'config'>
): BatchJobState {
  if (pauseState.kind === 'convert') {
    return startBatchConvertJob(host.runnerHost, pauseState.bookIds, pauseState.options, jobId);
  }

  const resolveHardcoverToken = (): string | undefined => {
    if (!context.actorUserId) return undefined;
    return getUserHardcoverToken(host.db, host.config, context.actorUserId) ?? undefined;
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
            const googleBooksApiKey =
              getGoogleBooksApiKey(host.db, host.config).apiKey ?? undefined;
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

  host.setPendingResumeContext({ existingJobId: jobId, queue: hydratedQueue });
  try {
    switch (pauseState.kind) {
      case 'embed':
        return startBatchEmbed(host.runnerHost, [], {});
      case 'align_ebook':
        return startBatchAlignEbooks(host.runnerHost, [], {});
      case 'rescan':
        return startBatchRescan(host.runnerHost, [], {});
      case 'import_file_metadata':
        return startBatchImportFileMetadata(host.runnerHost, [], {});
      case 'quick_match':
        return startBatchQuickMatch(host.runnerHost, [], {});
      case 'refresh_ratings':
        return startBatchRefreshRatings(host.runnerHost, [], {});
      case 'analyze_loudness':
        return startBatchAnalyzeLoudness(host.runnerHost, [], {});
      case 'check_file_metadata':
        return startBatchCheckFileMetadata(host.runnerHost, [], {});
      case 'check_series_audible':
        return startBatchCheckSeriesAudible(host.runnerHost, [], {});
      case 'check_authors_audible':
        return startBatchCheckAuthorsAudible(host.runnerHost, [], {});
      case 'check_narrators_audible':
        return startBatchCheckNarratorsAudible(host.runnerHost, [], {});
      case 'match_authors':
        return startBatchMatchAuthors(host.runnerHost, [], {});
    }
  } finally {
    host.setPendingResumeContext(null);
  }
}

export function resumeBatchJob(
  host: BatchJobControlHost,
  jobId: string,
  context: Omit<RetryDispatchContext, 'db' | 'config'> = {}
): ResumeBatchJobOutcome {
  const existing = host.jobs.get(jobId);
  if (!existing) {
    return { outcome: 'not_found' };
  }

  const pauseState = host.pauseStates.get(jobId);
  const remainingCount = pauseState
    ? pauseState.kind === 'convert'
      ? pauseState.bookIds.length
      : pauseState.queue.length
    : 0;

  const decision = evaluateResumeJob({
    status: existing.status,
    hasPauseState: pauseState !== undefined,
    pauseStateRemainingCount: remainingCount,
  });

  if (decision === 'not_paused') {
    return { outcome: 'not_paused', job: host.cloneJob(existing) };
  }

  if (decision === 'fail_missing_pause_state') {
    existing.status = 'failed';
    existing.error = 'Unable to resume: persisted pause state is missing or corrupted';
    existing.finishedAt = new Date().toISOString();
    host.persistJobSnapshot(existing);
    host.emitBatchProgress(existing);
    return { outcome: 'failed', job: host.cloneJob(existing) };
  }

  if (decision === 'complete_empty_pause_state') {
    host.pauseStates.delete(jobId);
    existing.status = 'completed';
    existing.percent = 100;
    existing.finishedAt = new Date().toISOString();
    host.persistJobSnapshot(existing);
    host.emitBatchProgress(existing);
    return { outcome: 'resumed', job: host.cloneJob(existing) };
  }

  host.pauseStates.delete(jobId);
  existing.finishedAt = null;
  existing.error = null;

  try {
    const resumed = dispatchResumePauseState(host, jobId, pauseState!, context);
    return { outcome: 'resumed', job: resumed };
  } catch (err) {
    existing.status = 'failed';
    existing.error = err instanceof Error ? err.message : 'Unable to resume batch job';
    existing.finishedAt = new Date().toISOString();
    host.persistJobSnapshot(existing);
    host.emitBatchProgress(existing);
    return { outcome: 'failed', job: host.cloneJob(existing) };
  }
}

export function retryBatchJob(
  host: BatchJobControlHost,
  jobId: string,
  context: Omit<RetryDispatchContext, 'db' | 'config'> = {}
):
  | { outcome: 'started'; job: BatchJobState; previousJob: BatchJobState }
  | { outcome: 'not_found' }
  | { outcome: 'not_retryable'; reason: string; job: BatchJobState } {
  const existing = host.jobs.get(jobId);
  if (!existing) {
    return { outcome: 'not_found' };
  }
  if (isBatchJobActive(existing.status)) {
    return {
      outcome: 'not_retryable',
      reason: 'Batch job is still running',
      job: host.cloneJob(existing),
    };
  }
  if (!isBatchJobStatusRetryable(existing)) {
    return {
      outcome: 'not_retryable',
      reason: 'Only cancelled, failed, or partially failed batch jobs can be retried',
      job: host.cloneJob(existing),
    };
  }
  const payload = host.retryPayloads.get(jobId);
  if (!payload) {
    return {
      outcome: 'not_retryable',
      reason: 'This task does not support retry',
      job: host.cloneJob(existing),
    };
  }
  try {
    let jobForRetry = existing;
    if (existing.status === 'completed') {
      const trackedFailed = host.persistence.getFailedBookIds(jobId);
      if (trackedFailed && trackedFailed.size > 0) {
        const presentFailed = new Set(
          existing.results.filter((r) => r.status === 'failed').map((r) => r.bookId)
        );
        const missingFailedResults: BatchJobItemResult[] = [];
        for (const id of trackedFailed) {
          if (!presentFailed.has(id)) {
            missingFailedResults.push({
              bookId: id,
              title: id,
              status: 'failed',
              message: 'Failed (truncated from recent results)',
            });
          }
        }
        if (missingFailedResults.length > 0) {
          jobForRetry = {
            ...existing,
            results: [...missingFailedResults, ...existing.results],
          };
        }
      }
    }
    const nextJob = dispatchRetryPayload(host.manager, payload, jobForRetry, {
      ...context,
      db: host.db,
      config: host.config,
    });
    return {
      outcome: 'started',
      job: nextJob,
      previousJob: host.cloneJob(existing),
    };
  } catch (err) {
    return {
      outcome: 'not_retryable',
      reason: err instanceof Error ? err.message : 'Unable to retry batch job',
      job: host.cloneJob(existing),
    };
  }
}
