import type { Database } from 'bun:sqlite';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { desc, eq, inArray, notInArray } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import { batchJobs, userDismissedBatchJobs } from '../../db/schema';
import { recordBatchJobActivity } from '../activity-log';
import { type BatchJobKind, type BatchJobState, cloneBatchJobItemResult } from '../events';
import { type BatchJobPauseState, parsePauseStateJson, serializePauseState } from './pause-state';
import {
  type BatchJobRetryPayload,
  parseRetryPayloadJson,
  pruneSucceededFromRetryPayload,
} from './retry-payload';
import { isBatchJobActive, isBatchJobPaused } from './types';

export const MAX_RETAINED_JOBS = 20;
export const MAX_PERSISTED_JOB_RESULTS = 100;
export const MAX_IN_MEMORY_JOB_RESULTS = 500;
export const PERSIST_BATCH_ITEM_INTERVAL = 25;
export const PERSIST_BATCH_TIME_INTERVAL_MS = 1_500;

export const PER_ITEM_PERSIST_KINDS = new Set<BatchJobKind>([
  'convert',
  'organize',
  'move_library',
  'import',
  'batch_delete',
  'embed',
  'align_ebook',
  'recycle_restore',
  'recycle_delete',
  'inbox_delete',
  'prune_missing',
]);

export function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('no such table');
}

export interface BatchJobPersistenceCallbacks {
  isJobRetryable: (job: BatchJobState) => boolean;
  isJobPausable: (job: BatchJobState) => boolean;
  isJobResumable: (job: BatchJobState) => boolean;
}

export class BatchJobPersistence {
  private readonly lastPersistedCompletedBooks = new Map<string, number>();
  private readonly lastPersistedAtMs = new Map<string, number>();
  private readonly succeededBookIds = new Map<string, Set<string>>();
  private readonly skippedBookIds = new Map<string, Set<string>>();
  private readonly failedBookIds = new Map<string, Set<string>>();
  private readonly syncedResultCount = new Map<string, number>();

  constructor(
    private readonly config: AppConfig,
    private readonly db: AppDatabase,
    private readonly sqlite: Database,
    private readonly jobs: Map<string, BatchJobState>,
    private readonly retryPayloads: Map<string, BatchJobRetryPayload>,
    private readonly pauseStates: Map<string, BatchJobPauseState>,
    private readonly callbacks: BatchJobPersistenceCallbacks
  ) {}

  getLastPersistedCompletedBooks(jobId: string): number | undefined {
    return this.lastPersistedCompletedBooks.get(jobId);
  }

  getFailedBookIds(jobId: string): ReadonlySet<string> | undefined {
    return this.failedBookIds.get(jobId);
  }

  clearThrottleForJob(jobId: string): void {
    this.lastPersistedCompletedBooks.delete(jobId);
    this.lastPersistedAtMs.delete(jobId);
  }

  deleteTrackingForJob(jobId: string): void {
    this.lastPersistedCompletedBooks.delete(jobId);
    this.lastPersistedAtMs.delete(jobId);
    this.succeededBookIds.delete(jobId);
    this.skippedBookIds.delete(jobId);
    this.failedBookIds.delete(jobId);
    this.syncedResultCount.delete(jobId);
  }

  syncAndCapJobResults(job: BatchJobState): Set<string> {
    let succeededSet = this.succeededBookIds.get(job.jobId);
    if (!succeededSet) {
      succeededSet = new Set<string>();
      this.succeededBookIds.set(job.jobId, succeededSet);
    }
    let skippedSet = this.skippedBookIds.get(job.jobId);
    if (!skippedSet) {
      skippedSet = new Set<string>();
      this.skippedBookIds.set(job.jobId, skippedSet);
    }
    let failedSet = this.failedBookIds.get(job.jobId);
    if (!failedSet) {
      failedSet = new Set<string>();
      this.failedBookIds.set(job.jobId, failedSet);
    }
    const prevCount = this.syncedResultCount.get(job.jobId) ?? 0;
    const startIdx = prevCount <= job.results.length ? prevCount : 0;
    for (let i = startIdx; i < job.results.length; i++) {
      const result = job.results[i];
      if (!result) continue;
      if (result.status === 'succeeded') {
        succeededSet.add(result.bookId);
      } else if (result.status === 'skipped') {
        skippedSet.add(result.bookId);
      } else if (result.status === 'failed') {
        failedSet.add(result.bookId);
      }
    }
    if (job.results.length > MAX_IN_MEMORY_JOB_RESULTS) {
      job.results.splice(0, job.results.length - MAX_IN_MEMORY_JOB_RESULTS);
    }
    this.syncedResultCount.set(job.jobId, job.results.length);
    return succeededSet;
  }

  persistJobSnapshotIfDue(job: BatchJobState): void {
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
      (PER_ITEM_PERSIST_KINDS.has(job.kind) && job.completedBooks !== lastCompleted) ||
      job.completedBooks - lastCompleted >= PERSIST_BATCH_ITEM_INTERVAL ||
      nowMs - lastAtMs >= PERSIST_BATCH_TIME_INTERVAL_MS;
    if (shouldPersist) {
      this.persistJobSnapshot(job);
    }
  }

  loadPersistedJobs(): void {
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
          parsed.canRetry = this.callbacks.isJobRetryable(parsed);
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
          parsed.canRetry = this.callbacks.isJobRetryable(parsed);
          parsed.canPause = false;
          parsed.canResume = false;
          this.persistJobSnapshot(parsed);
          recordBatchJobActivity(this.db, parsed);
        } else {
          parsed.canRetry = this.callbacks.isJobRetryable(parsed);
          parsed.canPause = this.callbacks.isJobPausable(parsed);
          parsed.canResume = this.callbacks.isJobResumable(parsed);
        }
        this.jobs.set(parsed.jobId, parsed);
        this.syncAndCapJobResults(parsed);
      }

      try {
        if (existsSync(this.config.backupsDir)) {
          for (const entry of readdirSync(this.config.backupsDir)) {
            if (entry.startsWith('.restore-upload-') && entry.endsWith('.tar.gz')) {
              rmSync(join(this.config.backupsDir, entry), { force: true });
            }
          }
        }
      } catch {
        // Best-effort startup temp cleanup.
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

  persistJobSnapshot(job: BatchJobState): void {
    try {
      const succeededIds = this.syncAndCapJobResults(job);
      const resultsSlice =
        job.results.length > MAX_PERSISTED_JOB_RESULTS
          ? job.results.slice(-MAX_PERSISTED_JOB_RESULTS)
          : job.results;
      const snapshot: BatchJobState = {
        ...job,
        canRetry: this.callbacks.isJobRetryable(job),
        canPause: this.callbacks.isJobPausable(job),
        canResume: this.callbacks.isJobResumable(job),
        convertTelemetry: isBatchJobActive(job.status)
          ? job.convertTelemetry
            ? { ...job.convertTelemetry }
            : null
          : null,
        results: resultsSlice.map(cloneBatchJobItemResult),
      };
      const stateJson = JSON.stringify(snapshot);
      const rawRetryPayload = this.retryPayloads.get(snapshot.jobId);
      const pruneIds = new Set<string>(succeededIds);
      if (snapshot.status === 'completed') {
        const skippedIds = this.skippedBookIds.get(snapshot.jobId);
        if (skippedIds) {
          for (const id of skippedIds) pruneIds.add(id);
        }
      }
      const retryPayload =
        rawRetryPayload && pruneIds.size > 0
          ? pruneSucceededFromRetryPayload(rawRetryPayload, pruneIds)
          : rawRetryPayload;
      if (
        retryPayload &&
        retryPayload !== rawRetryPayload &&
        !isBatchJobActive(snapshot.status) &&
        !isBatchJobPaused(snapshot.status)
      ) {
        this.retryPayloads.set(snapshot.jobId, retryPayload);
      }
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
      console.warn(
        `[batch-jobs] Failed to persist job snapshot ${job.jobId}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  prunePersistedJobs(): void {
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
}
