import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import {
  activityLog,
  authors,
  batchJobs,
  bookAuthors,
  bookNarrators,
  books,
  libraries,
  libraryFolders,
  narrators,
  userDismissedBatchJobs,
  users,
} from '../db/schema';
import { pruneSucceededFromRetryPayload } from './batch/retry-payload';
import { BatchJobManager } from './batch-jobs';
import type { MetadataEmbedder } from './embedder';
import { cloneBatchJobItemResult, EventBus } from './events';
import type { LibraryScanner } from './scanner';

async function waitForJobDone(manager: BatchJobManager, jobId: string) {
  for (let i = 0; i < 100; i++) {
    const job = manager.getJob(jobId);
    if (job && job.status !== 'running' && job.status !== 'cancelling') {
      return job;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for batch job ${jobId}`);
}

describe('BatchJobManager persistence, synced dismissals & entity merges', () => {
  let conn: DatabaseConnection;
  let rootDir: string;
  let config: AppConfig;
  let events: EventBus;
  let manager: BatchJobManager;
  const now = '2026-12-17T00:00:00.000Z';
  const adminId = '11111111-1111-4111-8111-111111111111';
  const user2Id = '22222222-2222-4222-8222-222222222222';
  const libId = '33333333-3333-4333-8333-333333333333';
  const folderId = '44444444-4444-4444-8444-444444444444';

  function makeManager() {
    return new BatchJobManager(
      config,
      conn.db,
      conn.sqlite,
      {} as LibraryScanner,
      {} as MetadataEmbedder,
      events,
      () => fetch
    );
  }

  beforeEach(() => {
    conn = createDatabase(':memory:');
    runMigrations(conn.db);
    rootDir = mkdtempSync(join(tmpdir(), 'batch-jobs-persist-'));
    config = {
      AUDIOBOOKS_DIR: rootDir,
      coversDir: join(rootDir, 'covers'),
      SCAN_CONCURRENCY: 2,
    } as AppConfig;
    events = new EventBus();

    conn.db
      .insert(users)
      .values([
        {
          id: adminId,
          username: 'admin',
          usernameLower: 'admin',
          role: 'admin',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: user2Id,
          username: 'reader',
          usernameLower: 'reader',
          role: 'user',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(libraries)
      .values({
        id: libId,
        name: 'Main',
        icon: 'headphones',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(libraryFolders)
      .values({
        id: folderId,
        libraryId: libId,
        fullPath: rootDir,
        createdAt: now,
      })
      .run();

    manager = makeManager();
  });

  afterEach(() => {
    conn.close();
    rmSync(rootDir, { recursive: true, force: true });
  });

  test('server-backed author merge job persists across simulated server restart', async () => {
    const targetAuthorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const dupAuthorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    const bookId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

    conn.db
      .insert(authors)
      .values([
        {
          id: targetAuthorId,
          name: 'J.K. Rowling',
          nameLower: 'j.k. rowling',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: dupAuthorId,
          name: 'J. K. Rowling',
          nameLower: 'j. k. rowling',
          bio: 'Adopted bio',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId,
        relativePath: 'book-1',
        title: 'Sample Book',
        author: 'J. K. Rowling',
        durationSec: 120,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db.insert(bookAuthors).values({ bookId, authorId: dupAuthorId, position: 0 }).run();

    const started = manager.startBatchMergeAuthors(
      [{ targetAuthorId, sourceAuthorIds: [dupAuthorId] }],
      { userId: adminId, username: 'admin' }
    );
    expect(started.kind).toBe('merge_authors');

    const completed = await waitForJobDone(manager, started.jobId);
    expect(completed.status).toBe('completed');
    expect(completed.succeededCount).toBe(1);
    expect(completed.results).toHaveLength(1);
    expect(completed.results[0]?.bookId).toBe(targetAuthorId);

    // Duplicate author deleted and bio preserved on target
    expect(conn.db.select().from(authors).where(eq(authors.id, dupAuthorId)).get()).toBeUndefined();
    expect(conn.db.select().from(authors).where(eq(authors.id, targetAuthorId)).get()?.bio).toBe(
      'Adopted bio'
    );

    // Simulated server restart: fresh BatchJobManager reloads finished job from SQLite
    const restarted = makeManager();
    const reloaded = restarted.getJob(started.jobId);
    expect(reloaded).not.toBeNull();
    expect(reloaded?.status).toBe('completed');
    expect(reloaded?.kind).toBe('merge_authors');
    expect(reloaded?.succeededCount).toBe(1);
    expect(reloaded?.results[0]?.title).toBe('J.K. Rowling');
  });

  test('server-backed narrator merge job persists across simulated server restart', async () => {
    const targetNarratorId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
    const dupNarratorId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';
    const bookId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';

    conn.db
      .insert(narrators)
      .values([
        {
          id: targetNarratorId,
          name: 'Ray Porter',
          nameLower: 'ray porter',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: dupNarratorId,
          name: 'Porter, Ray',
          nameLower: 'porter, ray',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId,
        relativePath: 'book-2',
        title: 'Project Hail Mary',
        narrator: 'Porter, Ray',
        durationSec: 120,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db.insert(bookNarrators).values({ bookId, narratorId: dupNarratorId, position: 0 }).run();

    const started = manager.startBatchMergeNarrators(
      [{ targetNarratorId, sourceNarratorIds: [dupNarratorId] }],
      { userId: adminId, username: 'admin' }
    );
    const completed = await waitForJobDone(manager, started.jobId);
    expect(completed.status).toBe('completed');
    expect(completed.succeededCount).toBe(1);

    const restarted = makeManager();
    expect(restarted.getJob(started.jobId)?.kind).toBe('merge_narrators');
    expect(restarted.getJob(started.jobId)?.status).toBe('completed');
  });

  test('marks lingering running jobs as failed on server restart', () => {
    const interruptedId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
    conn.db
      .insert(batchJobs)
      .values({
        jobId: interruptedId,
        kind: 'convert',
        ownerUserId: null,
        status: 'running',
        startedAt: now,
        finishedAt: null,
        stateJson: JSON.stringify({
          jobId: interruptedId,
          kind: 'convert',
          ownerUserId: null,
          status: 'running',
          totalBooks: 2,
          completedBooks: 0,
          succeededCount: 0,
          skippedCount: 0,
          failedCount: 0,
          currentBookId: 'book-1',
          currentBookTitle: 'Book 1',
          percent: 35,
          startedAt: now,
          finishedAt: null,
          results: [],
          error: null,
        }),
      })
      .run();

    const restarted = makeManager();
    const recovered = restarted.getJob(interruptedId);
    expect(recovered?.status).toBe('failed');
    expect(recovered?.error).toBe('Interrupted by server restart');
    expect(recovered?.currentBookId).toBeNull();
    expect(recovered?.finishedAt).not.toBeNull();
  });

  test('persists per-user dismissals across restarts and cascades on job pruning', async () => {
    const jobIds: string[] = [];
    for (let i = 0; i < 22; i++) {
      const targetId = `10000000-0000-4000-8000-${String(i * 2 + 1).padStart(12, '0')}`;
      const dupId = `10000000-0000-4000-8000-${String(i * 2 + 2).padStart(12, '0')}`;
      conn.db
        .insert(authors)
        .values([
          {
            id: targetId,
            name: `Author ${i}`,
            nameLower: `author ${i}`,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: dupId,
            name: `Author ${i} Dup`,
            nameLower: `author ${i} dup`,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      const started = manager.startBatchMergeAuthors(
        [{ targetAuthorId: targetId, sourceAuthorIds: [dupId] }],
        { userId: adminId, username: 'admin' }
      );
      await waitForJobDone(manager, started.jobId);
      jobIds.push(started.jobId);

      // Dismiss the very first job before it eventually gets pruned
      if (i === 0) {
        expect(manager.dismissJob(adminId, started.jobId)).toBe('dismissed');
      }
    }

    // Dismiss the newest job for admin only (not user2)
    const newestJobId = jobIds[jobIds.length - 1]!;
    expect(manager.dismissJob(adminId, newestJobId)).toBe('dismissed');

    const restarted = makeManager();
    expect(restarted.getDismissedJobIds(adminId)).toContain(newestJobId);
    expect(restarted.getDismissedJobIds(user2Id)).toEqual([]);

    // Oldest jobs beyond 20 were pruned from batch_jobs and cascaded out of user_dismissed_batch_jobs
    const remainingRows = conn.db.select().from(batchJobs).all();
    expect(remainingRows.length).toBeLessThanOrEqual(20);
    const oldestDismissal = conn.db
      .select()
      .from(userDismissedBatchJobs)
      .where(eq(userDismissedBatchJobs.jobId, jobIds[0]!))
      .get();
    expect(oldestDismissal).toBeUndefined();
  });

  test('persists retry payload across restart and retries remaining items only', () => {
    const interruptedId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';
    const book1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01';
    const book2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02';
    const book3 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03';
    conn.db
      .insert(batchJobs)
      .values({
        jobId: interruptedId,
        kind: 'convert',
        ownerUserId: null,
        status: 'running',
        startedAt: now,
        finishedAt: null,
        stateJson: JSON.stringify({
          jobId: interruptedId,
          kind: 'convert',
          ownerUserId: null,
          status: 'running',
          totalBooks: 3,
          completedBooks: 1,
          succeededCount: 1,
          skippedCount: 0,
          failedCount: 0,
          currentBookId: book2,
          currentBookTitle: 'Book 2',
          percent: 33,
          startedAt: now,
          finishedAt: null,
          results: [{ bookId: book1, title: 'Book 1', status: 'succeeded' }],
          error: null,
        }),
        retryPayloadJson: JSON.stringify({
          kind: 'convert',
          bookIds: [book1, book2, book3],
          options: { format: 'm4b', bitrate: '64k', mono: false },
        }),
      })
      .run();

    const restarted = makeManager();
    const recovered = restarted.getJob(interruptedId);
    expect(recovered?.status).toBe('failed');
    expect(recovered?.error).toBe('Interrupted by server restart');
    expect(recovered?.canRetry).toBe(true);

    const retried = restarted.retryJob(interruptedId, {
      actorUserId: adminId,
      actorUsername: 'admin',
    });
    expect(retried.outcome).toBe('started');
    if (retried.outcome === 'started') {
      expect(retried.job.jobId).not.toBe(interruptedId);
      expect(retried.job.kind).toBe('convert');
      // Book 1 already succeeded, so only Book 2 & Book 3 should be retried
      expect(retried.job.totalBooks).toBe(2);
    }
  });

  test('strips secret tokens before persisting retry_payload_json', () => {
    const bookId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb99';
    const started = manager.startBatchQuickMatch([bookId], {
      region: 'us',
      hardcoverToken: 'super-secret-hc-token',
    });
    const row = conn.db.select().from(batchJobs).where(eq(batchJobs.jobId, started.jobId)).get();
    expect(row?.retryPayloadJson).toBeTruthy();
    expect(row?.retryPayloadJson).not.toContain('super-secret-hc-token');
  });

  test('marks legacy jobs without retry payload as non-retryable', () => {
    const legacyId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3';
    conn.db
      .insert(batchJobs)
      .values({
        jobId: legacyId,
        kind: 'convert',
        ownerUserId: null,
        status: 'failed',
        startedAt: now,
        finishedAt: now,
        stateJson: JSON.stringify({
          jobId: legacyId,
          kind: 'convert',
          ownerUserId: null,
          status: 'failed',
          totalBooks: 1,
          completedBooks: 0,
          succeededCount: 0,
          skippedCount: 0,
          failedCount: 1,
          currentBookId: null,
          currentBookTitle: null,
          percent: 0,
          startedAt: now,
          finishedAt: now,
          results: [],
          error: 'Interrupted by server restart',
        }),
        retryPayloadJson: null,
      })
      .run();

    const restarted = makeManager();
    const recovered = restarted.getJob(legacyId);
    expect(recovered?.canRetry).toBe(false);
    const result = restarted.retryJob(legacyId);
    expect(result.outcome).toBe('not_retryable');
  });

  test('pauses a running job at item boundary, persists across restart, and resumes in-place', async () => {
    const pausedId = 'ffffffff-ffff-4fff-8fff-fffffffffff1';
    conn.db
      .insert(batchJobs)
      .values({
        jobId: pausedId,
        kind: 'embed',
        ownerUserId: null,
        status: 'paused',
        startedAt: now,
        finishedAt: null,
        stateJson: JSON.stringify({
          jobId: pausedId,
          kind: 'embed',
          ownerUserId: null,
          status: 'paused',
          totalBooks: 2,
          completedBooks: 1,
          succeededCount: 1,
          skippedCount: 0,
          failedCount: 0,
          currentBookId: null,
          currentBookTitle: null,
          percent: 50,
          stage: 'Paused',
          startedAt: now,
          finishedAt: null,
          results: [{ bookId: 'book-done', title: 'Done Book', status: 'succeeded' }],
          error: null,
        }),
        pauseStateJson: JSON.stringify({
          kind: 'embed',
          queue: [{ id: 'missing-book-after-pause', options: { embedCover: true } }],
        }),
      })
      .run();

    // Paused job survives restart intact
    const restarted = makeManager();
    const recovered = restarted.getJob(pausedId);
    expect(recovered?.status).toBe('paused');
    expect(recovered?.canResume).toBe(true);
    expect(recovered?.canPause).toBe(false);
    expect(restarted.dismissJob(adminId, pausedId)).toBe('running');

    // Resuming in-place runs remaining item (missing book -> fails that item cleanly)
    const resumeOutcome = restarted.resumeJob(pausedId, { actorUserId: adminId });
    expect(resumeOutcome.outcome).toBe('resumed');
    const finalJob = await waitForJobDone(restarted, pausedId);
    expect(finalJob.status).toBe('completed');
    expect(finalJob.totalBooks).toBe(2);
    expect(finalJob.completedBooks).toBe(2);
    expect(finalJob.succeededCount).toBe(1);
    expect(finalJob.failedCount).toBe(1);
    expect(finalJob.results[1]?.message).toBe('Book not found or missing');
  });

  test('cancels a paused job immediately and marks corrupt pause state as failed on restart', async () => {
    const cancelPausedId = 'ffffffff-ffff-4fff-8fff-fffffffffff2';
    const corruptPausedId = 'ffffffff-ffff-4fff-8fff-fffffffffff3';
    conn.db
      .insert(batchJobs)
      .values([
        {
          jobId: cancelPausedId,
          kind: 'embed',
          ownerUserId: null,
          status: 'paused',
          startedAt: now,
          finishedAt: null,
          stateJson: JSON.stringify({
            jobId: cancelPausedId,
            kind: 'embed',
            ownerUserId: null,
            status: 'paused',
            totalBooks: 2,
            completedBooks: 1,
            succeededCount: 1,
            skippedCount: 0,
            failedCount: 0,
            currentBookId: null,
            currentBookTitle: null,
            percent: 50,
            startedAt: now,
            finishedAt: null,
            results: [],
            error: null,
          }),
          pauseStateJson: JSON.stringify({
            kind: 'embed',
            queue: [{ id: 'book-2', options: { embedCover: true } }],
          }),
        },
        {
          jobId: corruptPausedId,
          kind: 'embed',
          ownerUserId: null,
          status: 'paused',
          startedAt: now,
          finishedAt: null,
          stateJson: JSON.stringify({
            jobId: corruptPausedId,
            kind: 'embed',
            ownerUserId: null,
            status: 'paused',
            totalBooks: 2,
            completedBooks: 1,
            succeededCount: 1,
            skippedCount: 0,
            failedCount: 0,
            currentBookId: null,
            currentBookTitle: null,
            percent: 50,
            startedAt: now,
            finishedAt: null,
            results: [],
            error: null,
          }),
          pauseStateJson: null,
        },
      ])
      .run();

    const restarted = makeManager();
    expect(restarted.getJob(corruptPausedId)?.status).toBe('failed');
    expect(restarted.getJob(corruptPausedId)?.error).toContain('pause state');

    const cancelled = await restarted.cancelJob(cancelPausedId);
    expect(cancelled.outcome).toBe('cancelled');
    expect(cancelled.outcome === 'cancelled' && cancelled.job.status).toBe('cancelled');
  });

  test('checkpoints completed items while running, logs interrupted run to history, and retries remaining items only', async () => {
    const book1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbc01';
    const book2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbc02';
    const book3 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbc03';

    conn.db
      .insert(books)
      .values([
        {
          id: book1,
          libraryId: libId,
          folderId,
          relativePath: 'rescan-book-1',
          title: 'Book One',
          durationSec: 100,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: book2,
          libraryId: libId,
          folderId,
          relativePath: 'rescan-book-2',
          title: 'Book Two',
          durationSec: 100,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: book3,
          libraryId: libId,
          folderId,
          relativePath: 'rescan-book-3',
          title: 'Book Three',
          durationSec: 100,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    let releaseBook2!: () => void;
    let book2StartedResolve!: () => void;
    const book2Started = new Promise<void>((resolve) => {
      book2StartedResolve = resolve;
    });
    const book2Gate = new Promise<void>((resolve) => {
      releaseBook2 = resolve;
    });

    const stubScanner = {
      rescanBook: async (bookId: string) => {
        if (bookId === book2) {
          book2StartedResolve();
          await book2Gate;
        }
        return { ok: true, status: 'updated', tracksScanned: 1 };
      },
    } as unknown as LibraryScanner;

    const liveManager = new BatchJobManager(
      config,
      conn.db,
      conn.sqlite,
      stubScanner,
      {} as MetadataEmbedder,
      events,
      () => fetch
    );

    const started = liveManager.startBatchRescan([book1, book2, book3], {
      rescanMetadata: true,
    });

    try {
      await book2Started;
      // Wait for throttled emit / checkpoint after book1 completes
      for (let i = 0; i < 40; i++) {
        const row = conn.db
          .select()
          .from(batchJobs)
          .where(eq(batchJobs.jobId, started.jobId))
          .get();
        const persisted = row ? JSON.parse(row.stateJson) : null;
        if (persisted?.completedBooks === 1) break;
        await new Promise((r) => setTimeout(r, 20));
      }

      // Verify SQLite already checkpointed book1 before any server restart
      const persistedRow = conn.db
        .select()
        .from(batchJobs)
        .where(eq(batchJobs.jobId, started.jobId))
        .get();
      expect(persistedRow).toBeDefined();
      const persistedState = JSON.parse(persistedRow!.stateJson);
      expect(persistedState.completedBooks).toBe(1);
      expect(persistedState.succeededCount).toBe(1);
      expect(persistedState.results).toHaveLength(1);
      expect(persistedState.results[0]?.bookId).toBe(book1);
      const persistedRetryPayload = JSON.parse(persistedRow!.retryPayloadJson!);
      expect(persistedRetryPayload.bookIds).toEqual([book2, book3]);

      // Simulate abrupt server restart while book2 is still in flight
      const restarted = new BatchJobManager(
        config,
        conn.db,
        conn.sqlite,
        stubScanner,
        {} as MetadataEmbedder,
        events,
        () => fetch
      );
      const recovered = restarted.getJob(started.jobId);
      expect(recovered?.status).toBe('failed');
      expect(recovered?.error).toBe('Interrupted by server restart');
      expect(recovered?.completedBooks).toBe(1);
      expect(recovered?.succeededCount).toBe(1);
      expect(recovered?.canRetry).toBe(true);

      // Interrupted job should be logged to Activity History with completed progress
      const historyRows = conn.db
        .select()
        .from(activityLog)
        .where(eq(activityLog.targetId, started.jobId))
        .all();
      expect(historyRows).toHaveLength(1);
      expect(historyRows[0]?.category).toBe('job');
      expect(historyRows[0]?.status).toBe('failed');
      expect(historyRows[0]?.summary).toContain('(1/3)');
      expect(historyRows[0]?.summary).toContain('Interrupted by server restart');
      const details = JSON.parse(historyRows[0]!.detailsJson);
      expect(details.completedBooks).toBe(1);
      expect(details.succeededBooks).toBe(1);
      expect(details.results).toHaveLength(1);
      expect(details.results[0]?.bookId).toBe(book1);

      // A second restart must not duplicate the Activity History entry
      makeManager();
      const historyRowsAfterSecondRestart = conn.db
        .select()
        .from(activityLog)
        .where(eq(activityLog.targetId, started.jobId))
        .all();
      expect(historyRowsAfterSecondRestart).toHaveLength(1);

      // Retrying after restart should only schedule the 2 remaining books (book2, book3)
      const retried = restarted.retryJob(started.jobId, {
        actorUserId: adminId,
        actorUsername: 'admin',
      });
      expect(retried.outcome).toBe('started');
      if (retried.outcome === 'started') {
        expect(retried.job.jobId).not.toBe(started.jobId);
        expect(retried.job.totalBooks).toBe(2);
      }
    } finally {
      releaseBook2();
      await liveManager.cancelJob(started.jobId, 1000);
    }
  });

  test('pruneSucceededFromRetryPayload preserves only uncompleted IDs for batches over 100 items', () => {
    const allIds = Array.from({ length: 150 }, (_, i) => `book-${i + 1}`);
    const succeededIds = new Set(allIds.slice(0, 120));
    const pruned = pruneSucceededFromRetryPayload(
      {
        kind: 'convert',
        bookIds: allIds,
        options: { format: 'opus', bitrate: '48k', mono: true },
      },
      succeededIds
    );
    expect(pruned.kind).toBe('convert');
    if (pruned.kind === 'convert') {
      expect(pruned.bookIds).toEqual(allIds.slice(120));
    }

    // Falls back to original list if all IDs succeeded
    const allSucceeded = pruneSucceededFromRetryPayload(
      {
        kind: 'convert',
        bookIds: allIds.slice(0, 2),
        options: { format: 'opus', bitrate: '48k', mono: true },
      },
      new Set(allIds.slice(0, 2))
    );
    if (allSucceeded.kind === 'convert') {
      expect(allSucceeded.bookIds).toEqual(allIds.slice(0, 2));
    }
  });

  test('deep-clones BatchJobItemResult.details across cloneBatchJobItemResult, EventBus, and SQLite reload', async () => {
    // 1. cloneBatchJobItemResult must not alias nested details objects
    const original = {
      bookId: 'book-1',
      title: 'Dune',
      status: 'succeeded' as const,
      message: 'Converted',
      details: [{ label: 'Profile', value: 'M4B · Opus 48k mono', mono: true }],
    };
    const cloned = cloneBatchJobItemResult(original);
    cloned.details![0]!.value = 'Mutated';
    expect(original.details[0]!.value).toBe('M4B · Opus 48k mono');

    // 2. EventBus.emitBatchProgress must emit deep-cloned details
    const emitted: Array<{ value: string | undefined }> = [];
    const unsub = events.subscribe((ev) => {
      if (ev.type === 'batch_progress') {
        const item = ev.job.results[0];
        emitted.push({ value: item?.details?.[0]?.value });
        if (item?.details?.[0]) {
          item.details[0].value = 'Corrupted by subscriber';
        }
      }
    });
    try {
      events.emitBatchProgress({
        jobId: 'job-details-sse',
        kind: 'convert',
        status: 'completed',
        totalBooks: 1,
        completedBooks: 1,
        succeededCount: 1,
        skippedCount: 0,
        failedCount: 0,
        currentBookId: null,
        currentBookTitle: null,
        percent: 100,
        startedAt: now,
        finishedAt: now,
        results: [original],
        error: null,
      });
      expect(emitted[0]?.value).toBe('M4B · Opus 48k mono');
      expect(original.details[0]!.value).toBe('M4B · Opus 48k mono');
    } finally {
      unsub();
    }

    // 3. BatchJobManager persistence round-trip preserves structured details (merge_authors)
    const targetAuthorId = 'author-target-1';
    const sourceAuthorId = 'author-source-1';
    const bookId = 'book-merge-1';
    conn.db
      .insert(authors)
      .values([
        {
          id: targetAuthorId,
          name: 'Brandon Sanderson',
          nameLower: 'brandon sanderson',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: sourceAuthorId,
          name: 'B. Sanderson',
          nameLower: 'b. sanderson',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    conn.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId,
        relativePath: 'Brandon Sanderson/Mistborn',
        title: 'Mistborn',
        author: 'B. Sanderson',
        durationSec: 3600,
        isSingleFile: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    conn.db.insert(bookAuthors).values({ bookId, authorId: sourceAuthorId, position: 0 }).run();

    const started = manager.startBatchMergeAuthors([
      { targetAuthorId, sourceAuthorIds: [sourceAuthorId] },
    ]);
    const finished = await waitForJobDone(manager, started.jobId);
    expect(finished.status).toBe('completed');
    expect(finished.results[0]?.details).toEqual([
      { label: 'Duplicates merged', value: '1' },
      { label: 'Books updated', value: '1' },
      { label: 'Merged from', value: 'B. Sanderson', fullWidth: true },
    ]);

    // Mutating returned details must not mutate manager state
    finished.results[0]!.details![0]!.value = '999';
    expect(manager.getJob(started.jobId)?.results[0]?.details?.[0]?.value).toBe('1');

    // Reload into a brand-new BatchJobManager from SQLite
    const reloaded = makeManager();
    const persisted = reloaded.getJob(started.jobId);
    expect(persisted?.results[0]?.details).toEqual([
      { label: 'Duplicates merged', value: '1' },
      { label: 'Books updated', value: '1' },
      { label: 'Merged from', value: 'B. Sanderson', fullWidth: true },
    ]);
  });

  test('caps in-memory results at 500 while pruning all >500 succeeded book IDs on retry', async () => {
    const totalBooks = 520;
    const failedBookIds = new Set(Array.from({ length: 10 }, (_, i) => `cap-book-${i + 510}`));
    const allIds = Array.from({ length: totalBooks }, (_, i) => `cap-book-${i}`);

    conn.db
      .insert(books)
      .values(
        allIds.map((id) => ({
          id,
          libraryId: libId,
          folderId,
          relativePath: id,
          title: id,
          durationSec: 60,
          createdAt: now,
          updatedAt: now,
        }))
      )
      .run();

    const stubScanner = {
      rescanBook: async (bookId: string) => {
        if (failedBookIds.has(bookId)) {
          return { ok: false, error: 'Simulated failure' };
        }
        return { ok: true, status: 'updated', tracksScanned: 1 };
      },
    } as unknown as LibraryScanner;

    const liveManager = new BatchJobManager(
      config,
      conn.db,
      conn.sqlite,
      stubScanner,
      {} as MetadataEmbedder,
      events,
      () => fetch
    );

    const started = liveManager.startBatchRescan(allIds, { rescanMetadata: true });
    const done = await waitForJobDone(liveManager, started.jobId);
    expect(done.status).toBe('completed');
    expect(done.completedBooks).toBe(520);
    expect(done.succeededCount).toBe(510);
    expect(done.failedCount).toBe(10);
    expect(done.results.length).toBe(500);
    expect(done.canRetry).toBe(true);

    const retried = liveManager.retryJob(started.jobId, {
      actorUserId: adminId,
      actorUsername: 'admin',
    });
    expect(retried.outcome).toBe('started');
    if (retried.outcome === 'started') {
      expect(retried.job.totalBooks).toBe(10);
      await liveManager.cancelJob(retried.job.jobId, 1000);
    }
  });

  test('strips non-serializable updatedRatingBookIds Set from check_series_audible pause state', async () => {
    const { sanitizePauseState } = await import('./batch/pause-state');
    const sanitized = sanitizePauseState({
      kind: 'check_series_audible',
      queue: [
        {
          id: 's1',
          options: {
            region: 'us',
            updatedRatingBookIds: new Set(['b1']),
          } as { region?: 'us' },
        },
      ],
    });
    expect(sanitized.kind).toBe('check_series_audible');
    if (sanitized.kind === 'check_series_audible') {
      expect('updatedRatingBookIds' in sanitized.queue[0]!.options).toBe(false);
    }
  });
});
