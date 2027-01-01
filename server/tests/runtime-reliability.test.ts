import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { scanRuns } from '../src/db/schema';
import {
  type BatchJobItemResult,
  type BatchJobState,
  EventBus,
  MAX_LIVE_BATCH_RESULTS,
  type ServerEvent,
} from '../src/services/events';
import { createTestContext, type TestContext } from './helpers/test-app';

function makeBatchResults(count: number): BatchJobItemResult[] {
  return Array.from({ length: count }, (_, i) => ({
    bookId: `book-${i}`,
    title: `Book ${i}`,
    status: 'succeeded',
  }));
}

function makeBatchJobState(
  jobId: string,
  status: BatchJobState['status'],
  results: BatchJobItemResult[],
  startedAt = '2026-01-01T00:00:00.000Z'
): BatchJobState {
  return {
    jobId,
    kind: 'rescan',
    status,
    totalBooks: results.length,
    completedBooks: results.length,
    succeededCount: results.length,
    skippedCount: 0,
    failedCount: 0,
    currentBookId: null,
    currentBookTitle: null,
    percent: status === 'completed' ? 100 : 50,
    startedAt,
    finishedAt: status === 'running' || status === 'cancelling' ? null : startedAt,
    results,
    error: null,
  };
}

describe('runtime reliability — event bus, batch cache, and stale scan recovery', () => {
  const contexts: TestContext[] = [];

  afterEach(() => {
    while (contexts.length > 0) {
      contexts.pop()?.cleanup();
    }
  });

  describe('EventBus.emitBatchProgress live results bounding', () => {
    it('caps results to the most recent MAX_LIVE_BATCH_RESULTS items while running or cancelling', () => {
      const bus = new EventBus();
      const received: ServerEvent[] = [];
      bus.subscribe((event) => received.push(event));

      const allResults = makeBatchResults(MAX_LIVE_BATCH_RESULTS + 15);

      bus.emitBatchProgress(makeBatchJobState('job-1', 'running', allResults));
      bus.emitBatchProgress(makeBatchJobState('job-1', 'cancelling', allResults));

      expect(received).toHaveLength(2);
      for (const evt of received) {
        expect(evt.type).toBe('batch_progress');
        if (evt.type === 'batch_progress') {
          expect(evt.job.results).toHaveLength(MAX_LIVE_BATCH_RESULTS);
          expect(evt.job.results[0]?.bookId).toBe('book-15');
          expect(evt.job.results.at(-1)?.bookId).toBe(`book-${MAX_LIVE_BATCH_RESULTS + 14}`);
        }
      }
    });

    it('preserves full results on terminal statuses', () => {
      const bus = new EventBus();
      const received: ServerEvent[] = [];
      bus.subscribe((event) => received.push(event));

      const allResults = makeBatchResults(MAX_LIVE_BATCH_RESULTS + 10);
      bus.emitBatchProgress(makeBatchJobState('job-2', 'completed', allResults));

      expect(received).toHaveLength(1);
      const evt = received[0]!;
      expect(evt.type).toBe('batch_progress');
      if (evt.type === 'batch_progress') {
        expect(evt.job.results).toHaveLength(MAX_LIVE_BATCH_RESULTS + 10);
        expect(evt.job.results[0]?.bookId).toBe('book-0');
      }
    });
  });

  describe('BatchJobManager.trimOldJobs auxiliary cache eviction', () => {
    it('evicts inboxScanResults, silenceDetectResults, backupResults, and backupRestoreResults when old jobs are trimmed', () => {
      const ctx = createTestContext();
      contexts.push(ctx);

      const manager = ctx.deps.batchJobs as unknown as {
        jobs: Map<string, BatchJobState>;
        caches: {
          inboxScanResults: Map<string, unknown>;
          silenceDetectResults: Map<string, unknown>;
          backupResults: Map<string, unknown>;
          backupRestoreResults: Map<string, unknown>;
          latestInboxScanJobId: string | null;
        };
        trimOldJobs: () => void;
      };

      // Populate 22 finished jobs (MAX_RETAINED_JOBS is 20), with oldest two having cached results.
      for (let i = 0; i < 22; i++) {
        const jobId = `job-${String(i).padStart(2, '0')}`;
        const startedAt = new Date(Date.UTC(2026, 0, 1, 0, i, 0)).toISOString();
        manager.jobs.set(jobId, makeBatchJobState(jobId, 'completed', [], startedAt));
      }

      manager.caches.inboxScanResults.set('job-00', { items: [] });
      manager.caches.silenceDetectResults.set('job-00', { bookId: 'b1', result: {} });
      manager.caches.backupResults.set('job-00', { filename: 'b.tar.gz' });
      manager.caches.backupRestoreResults.set('job-00', { staged: true });
      manager.caches.latestInboxScanJobId = 'job-00';

      // Keep one entry on a retained job to ensure we only evict trimmed jobs.
      manager.caches.backupResults.set('job-21', { filename: 'latest.tar.gz' });

      manager.trimOldJobs();

      expect(manager.jobs.size).toBe(20);
      expect(manager.jobs.has('job-00')).toBe(false);
      expect(manager.jobs.has('job-01')).toBe(false);
      expect(manager.caches.inboxScanResults.has('job-00')).toBe(false);
      expect(manager.caches.silenceDetectResults.has('job-00')).toBe(false);
      expect(manager.caches.backupResults.has('job-00')).toBe(false);
      expect(manager.caches.backupRestoreResults.has('job-00')).toBe(false);
      expect(manager.caches.latestInboxScanJobId).toBeNull();
      expect(manager.caches.backupResults.has('job-21')).toBe(true);
    });
  });

  describe('LibraryScanner.recoverStaleScanRuns', () => {
    it('marks running scan_runs rows as aborted and leaves terminal rows unchanged', () => {
      const ctx = createTestContext();
      contexts.push(ctx);

      const startedAt = '2026-01-01T00:00:00.000Z';
      ctx.deps.db
        .insert(scanRuns)
        .values([
          {
            id: 'stale-run-1',
            libraryId: null,
            status: 'running',
            triggeredBy: null,
            startedAt,
            finishedAt: null,
          },
          {
            id: 'completed-run-1',
            libraryId: null,
            status: 'completed',
            triggeredBy: null,
            startedAt,
            finishedAt: '2026-01-01T00:01:00.000Z',
          },
        ])
        .run();

      const recovered = ctx.deps.scanner.recoverStaleScanRuns();
      expect(recovered).toBe(1);

      const staleRow = ctx.deps.db
        .select()
        .from(scanRuns)
        .where(eq(scanRuns.id, 'stale-run-1'))
        .get();
      expect(staleRow?.status).toBe('aborted');
      expect(staleRow?.error).toBe('Interrupted by server restart');
      expect(staleRow?.finishedAt).toBeTruthy();

      const completedRow = ctx.deps.db
        .select()
        .from(scanRuns)
        .where(eq(scanRuns.id, 'completed-run-1'))
        .get();
      expect(completedRow?.status).toBe('completed');
      expect(completedRow?.error).toBeNull();

      // Idempotent when called again with no running rows.
      expect(ctx.deps.scanner.recoverStaleScanRuns()).toBe(0);
    });
  });
});
