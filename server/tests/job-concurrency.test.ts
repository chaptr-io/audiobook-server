import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setInboxConfig } from '../src/lib/app-settings';
import type { BatchJobKind, BatchJobState } from '../src/services/events';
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

  it('queues duplicate concurrent batch_delete, recycle_restore, recycle_delete, inbox_delete, and prune_missing jobs', () => {
    const ctx = makeCtx();

    injectActiveJob(ctx, { kind: 'batch_delete' });
    const queuedDelete = ctx.deps.batchJobs.startBatchDeleteJob(['b1'], { mode: 'db_only' });
    expect(queuedDelete.status).toBe('queued');
    expect(queuedDelete.queuePosition).toBeGreaterThanOrEqual(1);

    injectActiveJob(ctx, { kind: 'recycle_restore' });
    const queuedRestore = ctx.deps.batchJobs.startRecycleRestoreJob(['b1']);
    expect(queuedRestore.status).toBe('queued');
    const queuedRecycleDelete = ctx.deps.batchJobs.startRecycleDeleteJob({ bookIds: ['b1'] });
    expect(queuedRecycleDelete.status).toBe('queued');

    injectActiveJob(ctx, { kind: 'inbox_delete' });
    const queuedInboxDelete = ctx.deps.batchJobs.startInboxDeleteJob(
      [{ sourceRelativePath: 'foo', sourceKind: 'folder', title: 'Foo' }],
      { mode: 'permanent' }
    );
    expect(queuedInboxDelete.status).toBe('queued');

    injectActiveJob(ctx, { kind: 'prune_missing' });
    const queuedPrune = ctx.deps.batchJobs.startPruneMissingJob();
    expect(queuedPrune.status).toBe('queued');
  });

  it('queues backup while backup_restore is active', () => {
    const ctx = makeCtx();
    injectActiveJob(ctx, { kind: 'backup_restore' });

    const queuedBackup = ctx.deps.batchJobs.startBackupJob({
      trigger: 'manual',
      includeCovers: false,
      keepCount: 5,
    });
    expect(queuedBackup.status).toBe('queued');
    expect(queuedBackup.stage).toBe('Waiting for Restore Backup');
  });

  it('queues inbox_scan and import behind an active inbox_delete job', () => {
    const ctx = makeCtx();
    const inboxDir = join(ctx.audiobooksDir, '..', 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.config, { inboxPath: inboxDir });

    injectActiveJob(ctx, { kind: 'inbox_delete' });

    const queuedScan = ctx.deps.batchJobs.startInboxScanJob();
    expect(queuedScan.status).toBe('queued');
    expect(queuedScan.stage).toBe('Waiting for Delete Inbox Items');

    const queuedImport = ctx.deps.batchJobs.startInboxImportJob([], {
      inboxPath: inboxDir,
      writeSidecar: false,
    });
    expect(queuedImport.status).toBe('queued');
  });

  it('queues file-mutating batch jobs (embed, rescan, sync_sidecars) while batch_delete is running', () => {
    const ctx = makeCtx();
    injectActiveJob(ctx, { kind: 'batch_delete' });

    const queuedEmbed = ctx.deps.batchJobs.startBatchEmbed(['b1']);
    expect(queuedEmbed.status).toBe('queued');
    expect(queuedEmbed.stage).toBe('Waiting for Delete Audiobooks');

    const queuedRescan = ctx.deps.batchJobs.startBatchRescan(['b1']);
    expect(queuedRescan.status).toBe('queued');

    const queuedSync = ctx.deps.batchJobs.startBatchSyncSidecars(['b1']);
    expect(queuedSync.status).toBe('queued');
  });
});
