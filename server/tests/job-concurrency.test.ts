import { afterEach, describe, expect, it } from 'bun:test';
import { BackupAlreadyRunningError } from '../src/services/backup';
import { BatchJobConflictError } from '../src/services/batch/types';
import type { BatchJobKind, BatchJobState } from '../src/services/events';
import { InboxValidationError } from '../src/services/inbox';
import { createTestContext, type TestContext } from './helpers/test-app';

const contexts: TestContext[] = [];

function makeCtx(): TestContext {
  const ctx = createTestContext();
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) {
    contexts.pop()?.cleanup();
  }
});

/**
 * Helper to inject a synthetic active job into BatchJobManager's internal maps
 * so concurrency guards can be tested deterministically without sleeping or spawning FFmpeg.
 */
function injectActiveJob(
  ctx: TestContext,
  overrides: Partial<BatchJobState> & { kind: BatchJobKind },
  cancelRequested = false
): BatchJobState {
  const manager = ctx.deps.batchJobs as unknown as {
    jobs: Map<string, BatchJobState>;
    activeJobs: Map<
      string,
      {
        kind: BatchJobKind;
        promise: Promise<BatchJobState>;
        abortController: AbortController;
        cancelRequested: boolean;
        enqueue?: (ids: string[], options: unknown) => number;
      }
    >;
  };
  const jobId = overrides.jobId ?? `synthetic-${overrides.kind}-${Date.now()}-${Math.random()}`;
  const job: BatchJobState = {
    jobId,
    kind: overrides.kind,
    status: cancelRequested ? 'cancelling' : (overrides.status ?? 'running'),
    totalBooks: overrides.totalBooks ?? 1,
    completedBooks: overrides.completedBooks ?? 0,
    succeededCount: 0,
    skippedCount: 0,
    failedCount: 0,
    currentBookId: overrides.currentBookId ?? null,
    currentBookTitle: overrides.currentBookTitle ?? null,
    percent: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    results: [],
    error: null,
  };
  manager.jobs.set(jobId, job);
  manager.activeJobs.set(jobId, {
    kind: job.kind,
    promise: Promise.resolve(job),
    abortController: new AbortController(),
    cancelRequested,
  });
  return job;
}

describe('BatchJobManager concurrency & conflict guards', () => {
  it('deduplicates concurrent detect_silence jobs for the same bookId', () => {
    const ctx = makeCtx();
    const active = injectActiveJob(ctx, {
      kind: 'detect_silence',
      currentBookId: 'book-123',
      currentBookTitle: 'Dune',
    });

    const returned = ctx.deps.batchJobs.startDetectSilenceJob('book-123', 'Dune', []);
    expect(returned.jobId).toBe(active.jobId);
  });

  it('rejects duplicate concurrent batch_delete, recycle_restore, recycle_delete, inbox_delete, and prune_missing jobs', () => {
    const ctx = makeCtx();

    injectActiveJob(ctx, { kind: 'batch_delete' });
    expect(() => ctx.deps.batchJobs.startBatchDeleteJob(['b1'], { mode: 'db_only' })).toThrow(
      BatchJobConflictError
    );

    injectActiveJob(ctx, { kind: 'recycle_restore' });
    expect(() => ctx.deps.batchJobs.startRecycleRestoreJob(['b1'])).toThrow(BatchJobConflictError);
    expect(() => ctx.deps.batchJobs.startRecycleDeleteJob({ bookIds: ['b1'] })).toThrow(
      BatchJobConflictError
    );

    injectActiveJob(ctx, { kind: 'inbox_delete' });
    expect(() =>
      ctx.deps.batchJobs.startInboxDeleteJob(
        [{ sourceRelativePath: 'foo', sourceKind: 'folder', title: 'Foo' }],
        { mode: 'permanent' }
      )
    ).toThrow(BatchJobConflictError);

    injectActiveJob(ctx, { kind: 'prune_missing' });
    expect(() => ctx.deps.batchJobs.startPruneMissingJob()).toThrow(BatchJobConflictError);
  });

  it('blocks backup while backup_restore is active', () => {
    const ctx = makeCtx();
    injectActiveJob(ctx, { kind: 'backup_restore' });

    expect(() =>
      ctx.deps.batchJobs.startBackupJob({
        trigger: 'manual',
        includeCovers: false,
        keepCount: 5,
      })
    ).toThrow(BackupAlreadyRunningError);
  });

  it('enforces mutual exclusion across inbox_scan, import, and inbox_delete', () => {
    const ctx = makeCtx();
    injectActiveJob(ctx, { kind: 'inbox_delete' });

    expect(() => ctx.deps.batchJobs.startInboxScanJob()).toThrow(InboxValidationError);
    expect(() =>
      ctx.deps.batchJobs.startInboxImportJob([], {
        inboxPath: '/tmp/inbox',
        writeSidecar: false,
      })
    ).toThrow(InboxValidationError);
  });

  it('blocks file-mutating batch jobs (embed, rescan, sync_sidecars) while batch_delete is running', () => {
    const ctx = makeCtx();
    injectActiveJob(ctx, { kind: 'batch_delete' });

    expect(() => ctx.deps.batchJobs.startBatchEmbed(['b1'])).toThrow(BatchJobConflictError);
    expect(() => ctx.deps.batchJobs.startBatchRescan(['b1'])).toThrow(BatchJobConflictError);
    expect(() => ctx.deps.batchJobs.startBatchSyncSidecars(['b1'])).toThrow(BatchJobConflictError);
  });
});
