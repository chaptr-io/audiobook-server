import { generateId } from '../../lib/crypto';
import { type BatchJobKind, type BatchJobState, cloneBatchJobItemResult } from '../events';
import type { BookTelemetryUpdate } from './runners/host';

export const TELEMETRY_EMIT_INTERVAL_MS = 200;

export function createBatchJobState(
  kind: BatchJobKind,
  totalBooks: number,
  ownerUserId?: string | null,
  status: 'queued' | 'running' = 'running'
): BatchJobState {
  return {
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
}

export function cloneBatchJobState(
  job: BatchJobState,
  flags: { canRetry: boolean; canPause: boolean; canResume: boolean },
  maxResults?: number
): BatchJobState {
  const resultsSlice =
    maxResults !== undefined && job.results.length > maxResults
      ? job.results.slice(-maxResults)
      : job.results;
  return {
    ...job,
    canRetry: flags.canRetry,
    canPause: flags.canPause,
    canResume: flags.canResume,
    convertTelemetry: job.convertTelemetry ? { ...job.convertTelemetry } : null,
    results: resultsSlice.map(cloneBatchJobItemResult),
  };
}

export function applyBatchBookTelemetry(
  job: BatchJobState,
  update: BookTelemetryUpdate,
  lastTelemetryEmitMs: Map<string, number>,
  emitBatchProgress: (job: BatchJobState) => void
): void {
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
  const lastEmit = lastTelemetryEmitMs.get(job.jobId) ?? 0;
  if (stageOrFileChanged || now - lastEmit >= TELEMETRY_EMIT_INTERVAL_MS) {
    lastTelemetryEmitMs.set(job.jobId, now);
    emitBatchProgress(job);
  }
}

export function clearBatchJobTelemetry(job: BatchJobState): void {
  job.stage = null;
  job.currentFile = null;
  job.transferredBytes = null;
  job.totalBytes = null;
  job.transferBytesPerSec = null;
  job.convertTelemetry = null;
}
