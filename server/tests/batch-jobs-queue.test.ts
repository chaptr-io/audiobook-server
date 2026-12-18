import { afterEach, describe, expect, it } from 'bun:test';
import { books } from '../src/db/schema';
import { BatchJobManager } from '../src/services/batch-jobs';
import type { MetadataEmbedder } from '../src/services/embedder';
import type { EmbedJobState } from '../src/services/events';
import type { LibraryScanner } from '../src/services/scanner';
import { createTestContext, type TestContext } from './helpers/test-app';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('BatchJobManager per-kind queuing', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('queues subsequent embed triggers into the active job, deduplicating IDs and preserving per-item options', async () => {
    ctx = createTestContext();

    const now = new Date().toISOString();
    for (const id of ['book-1', 'book-2', 'book-3']) {
      ctx.deps.db
        .insert(books)
        .values({
          id,
          title: `Title ${id}`,
          relativePath: `folder/${id}`,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    const firstBookGate = createDeferred<EmbedJobState>();
    const embedCalls: Array<{ bookId: string; embedCover?: boolean }> = [];

    const mockEmbedder = {
      startEmbed: (bookId: string, opts: { embedCover?: boolean }) => {
        embedCalls.push({ bookId, embedCover: opts.embedCover });
        return { status: 'started' as const, job: {} as EmbedJobState };
      },
      waitForJob: async (bookId: string): Promise<EmbedJobState> => {
        if (bookId === 'book-1') {
          return firstBookGate.promise;
        }
        return { status: 'completed' } as EmbedJobState;
      },
    } as unknown as MetadataEmbedder;

    const manager = new BatchJobManager(
      ctx.config,
      ctx.deps.db,
      ctx.deps.sqlite,
      ctx.deps.scanner,
      mockEmbedder,
      ctx.deps.events,
      () => fetch
    );

    const first = manager.startBatchEmbed(['book-1'], { embedCover: true });
    expect(first.status).toBe('running');
    expect(first.totalBooks).toBe(1);

    // Wait a tick so book-1 is in flight
    await Promise.resolve();
    await Promise.resolve();

    // Queue book-1 (duplicate), book-2, and book-3 with embedCover: false
    const second = manager.startBatchEmbed(['book-1', 'book-2', 'book-3'], { embedCover: false });
    expect(second.jobId).toBe(first.jobId);
    expect(second.totalBooks).toBe(3);

    // Release book-1 so the queue drains
    firstBookGate.resolve({ status: 'completed' } as EmbedJobState);

    const finalJob = await manager.waitForJob(first.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.totalBooks).toBe(3);
    expect(finalJob?.completedBooks).toBe(3);
    expect(finalJob?.succeededCount).toBe(3);
    expect(embedCalls).toEqual([
      { bookId: 'book-1', embedCover: true },
      { bookId: 'book-2', embedCover: false },
      { bookId: 'book-3', embedCover: false },
    ]);
  });

  it('keeps different batch job kinds independent', async () => {
    ctx = createTestContext();

    const now = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values({
        id: 'book-1',
        title: 'Title 1',
        relativePath: 'folder/book-1',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const embedGate = createDeferred<EmbedJobState>();
    const mockEmbedder = {
      startEmbed: () => ({ status: 'started' as const, job: {} as EmbedJobState }),
      waitForJob: () => embedGate.promise,
    } as unknown as MetadataEmbedder;

    const mockScanner = {
      rescanBook: async () => ({ ok: true, status: 'updated', tracksScanned: 1 }),
    } as unknown as LibraryScanner;

    const manager = new BatchJobManager(
      ctx.config,
      ctx.deps.db,
      ctx.deps.sqlite,
      mockScanner,
      mockEmbedder,
      ctx.deps.events,
      () => fetch
    );

    const embedJob = manager.startBatchEmbed(['book-1']);
    const rescanJob = manager.startBatchRescan(['book-1']);

    expect(rescanJob.jobId).not.toBe(embedJob.jobId);
    expect(rescanJob.kind).toBe('rescan');

    embedGate.resolve({ status: 'completed' } as EmbedJobState);
    await Promise.all([manager.waitForJob(embedJob.jobId), manager.waitForJob(rescanJob.jobId)]);
  });

  it('starts a new job instead of appending when the existing job is cancelling', async () => {
    ctx = createTestContext();

    const now = new Date().toISOString();
    for (const id of ['book-1', 'book-2']) {
      ctx.deps.db
        .insert(books)
        .values({
          id,
          title: `Title ${id}`,
          relativePath: `folder/${id}`,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    const firstGate = createDeferred<EmbedJobState>();
    const mockEmbedder = {
      startEmbed: () => ({ status: 'started' as const, job: {} as EmbedJobState }),
      waitForJob: async (bookId: string): Promise<EmbedJobState> => {
        if (bookId === 'book-1') return firstGate.promise;
        return { status: 'completed' } as EmbedJobState;
      },
    } as unknown as MetadataEmbedder;

    const manager = new BatchJobManager(
      ctx.config,
      ctx.deps.db,
      ctx.deps.sqlite,
      ctx.deps.scanner,
      mockEmbedder,
      ctx.deps.events,
      () => fetch
    );

    const first = manager.startBatchEmbed(['book-1']);
    await Promise.resolve();
    await Promise.resolve();

    // Begin cancelling without waiting for completion
    const cancelPromise = manager.cancelJob(first.jobId, 50);

    const second = manager.startBatchEmbed(['book-2']);
    expect(second.jobId).not.toBe(first.jobId);

    firstGate.resolve({ status: 'cancelled' } as EmbedJobState);
    await cancelPromise;
    const secondFinal = await manager.waitForJob(second.jobId);
    expect(secondFinal?.status).toBe('completed');
    expect(secondFinal?.succeededCount).toBe(1);
  });

  it('queues conflicting jobs in FIFO order, updates queuePosition on cancel, and drains automatically', async () => {
    ctx = createTestContext();

    let scanRunning = true;
    const mockScanner = {
      isRunning: () => scanRunning,
      pruneMissing: () => ({ booksPruned: 0, tracksPruned: 0 }),
      rescanBook: async () => ({ ok: true, status: 'updated', tracksScanned: 1 }),
    } as unknown as LibraryScanner;

    const manager = new BatchJobManager(
      ctx.config,
      ctx.deps.db,
      ctx.deps.sqlite,
      mockScanner,
      ctx.deps.embedder,
      ctx.deps.events,
      () => fetch
    );

    // 1. Submit three prune_missing jobs while a library scan is running: all three should queue in FIFO order
    const first = manager.startPruneMissingJob();
    const second = manager.startPruneMissingJob();
    const third = manager.startPruneMissingJob();

    expect(first.status).toBe('queued');
    expect(first.queuePosition).toBe(1);
    expect(first.stage).toBe('Waiting for Library Scan');

    expect(second.status).toBe('queued');
    expect(second.queuePosition).toBe(2);

    expect(third.status).toBe('queued');
    expect(third.queuePosition).toBe(3);

    // 2. Cancel the middle queued job immediately; third job should advance to queuePosition 2
    const cancelOutcome = await manager.cancelJob(second.jobId);
    expect(cancelOutcome.outcome).toBe('cancelled');
    if (cancelOutcome.outcome === 'cancelled') {
      expect(cancelOutcome.job.status).toBe('cancelled');
      expect(cancelOutcome.job.queuePosition).toBeNull();
    }
    expect(manager.getJob(third.jobId)?.queuePosition).toBe(2);

    // 3. Finish the library scan and emit terminal scan_status; queued jobs should drain in order
    scanRunning = false;
    ctx.deps.events.emitScanStatus({
      id: 'scan-run-1',
      libraryId: null,
      status: 'completed',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      booksAdded: 0,
      booksUpdated: 0,
      booksMissing: 0,
      tracksScanned: 0,
      tracksSkipped: 0,
      tracksMoved: 0,
      error: null,
      triggeredBy: null,
    });

    const [firstFinal, thirdFinal] = await Promise.all([
      manager.waitForJob(first.jobId),
      manager.waitForJob(third.jobId),
    ]);

    expect(firstFinal?.status).toBe('completed');
    expect(firstFinal?.queuePosition).toBeNull();
    expect(thirdFinal?.status).toBe('completed');
    expect(thirdFinal?.queuePosition).toBeNull();
  });

  it('queues multiple convert jobs behind each other instead of throwing 409', async () => {
    ctx = createTestContext();

    const now = new Date().toISOString();
    for (const id of ['book-c1', 'book-c2']) {
      ctx.deps.db
        .insert(books)
        .values({
          id,
          title: `Book ${id}`,
          relativePath: `folder/${id}`,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    const manager = new BatchJobManager(
      ctx.config,
      ctx.deps.db,
      ctx.deps.sqlite,
      ctx.deps.scanner,
      ctx.deps.embedder,
      ctx.deps.events,
      () => fetch
    );

    const job1 = manager.startBatchConvert(['book-c1'], {
      format: 'opus',
      bitrate: '48k',
      mono: true,
    });
    const job2 = manager.startBatchConvert(['book-c2'], {
      format: 'm4b',
      bitrate: '64k',
    });

    expect(job1.status).toBe('running');
    expect(job2.status).toBe('queued');
    expect(job2.queuePosition).toBe(1);
    expect(job2.stage).toBe('Waiting for Merge / Convert Audio');

    // Cancel queued job2 before it starts, and let job1 settle
    const cancel2 = await manager.cancelJob(job2.jobId);
    expect(cancel2.outcome).toBe('cancelled');

    const final1 = await manager.waitForJob(job1.jobId);
    expect(final1).not.toBeNull();
  });
});
