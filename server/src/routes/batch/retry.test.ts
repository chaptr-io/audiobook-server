import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import { batchJobs } from '../../db/schema';
import { BatchJobManager } from '../../services/batch-jobs';
import { filterIdsForRetry } from '../../services/batch/retry-payload';
import type { BatchJobState } from '../../services/events';

describe('POST /api/books/batch/jobs/:jobId/retry', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  function reloadBatchJobsFromDb() {
    ctx.deps.batchJobs = new BatchJobManager(
      ctx.deps.config,
      ctx.deps.db,
      ctx.deps.sqlite,
      ctx.deps.scanner,
      ctx.deps.embedder,
      ctx.deps.events,
      () => ctx.deps.fetchFn ?? fetch
    );
  }

  it('retries a failed job, returns 202, and auto-dismisses the old job', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    const failedJobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const book1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01';
    const book2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02';

    ctx.deps.db
      .insert(batchJobs)
      .values({
        jobId: failedJobId,
        kind: 'rescan',
        ownerUserId: null,
        status: 'failed',
        startedAt: now,
        finishedAt: now,
        stateJson: JSON.stringify({
          jobId: failedJobId,
          kind: 'rescan',
          ownerUserId: null,
          status: 'failed',
          totalBooks: 2,
          completedBooks: 1,
          succeededCount: 1,
          skippedCount: 0,
          failedCount: 0,
          currentBookId: null,
          currentBookTitle: null,
          percent: 50,
          startedAt: now,
          finishedAt: now,
          results: [{ bookId: book1, title: 'Book 1', status: 'succeeded' }],
          error: 'Interrupted by server restart',
        }),
        retryPayloadJson: JSON.stringify({
          kind: 'rescan',
          bookIds: [book1, book2],
          options: { rescanMetadata: true },
        }),
      })
      .run();

    reloadBatchJobsFromDb();

    const retryRes = await ctx.app.request(`/api/books/batch/jobs/${failedJobId}/retry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(retryRes.status).toBe(202);
    const nextJob = (await retryRes.json()) as BatchJobState;
    expect(nextJob.jobId).not.toBe(failedJobId);
    expect(nextJob.kind).toBe('rescan');
    expect(nextJob.totalBooks).toBe(1);

    // Old job should be dismissed for the requesting admin
    const listRes = await ctx.app.request('/api/books/batch/jobs', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      items: BatchJobState[];
      dismissedJobIds: string[];
    };
    expect(listBody.dismissedJobIds).toContain(failedJobId);
    expect(listBody.items.some((j) => j.jobId === failedJobId)).toBe(false);
  });

  it('retries only failed items for a completed job with partial failures', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    const partialJobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    const bookOk = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb11';
    const bookSkipped = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb12';
    const bookFailed = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb13';

    ctx.deps.db
      .insert(batchJobs)
      .values({
        jobId: partialJobId,
        kind: 'rescan',
        ownerUserId: null,
        status: 'completed',
        startedAt: now,
        finishedAt: now,
        stateJson: JSON.stringify({
          jobId: partialJobId,
          kind: 'rescan',
          ownerUserId: null,
          status: 'completed',
          totalBooks: 3,
          completedBooks: 3,
          succeededCount: 1,
          skippedCount: 1,
          failedCount: 1,
          currentBookId: null,
          currentBookTitle: null,
          percent: 100,
          startedAt: now,
          finishedAt: now,
          results: [
            { bookId: bookOk, title: 'Book OK', status: 'succeeded' },
            { bookId: bookSkipped, title: 'Book Skipped', status: 'skipped' },
            { bookId: bookFailed, title: 'Book Failed', status: 'failed', message: 'I/O error' },
          ],
          error: null,
        }),
        retryPayloadJson: JSON.stringify({
          kind: 'rescan',
          bookIds: [bookOk, bookSkipped, bookFailed],
          options: { rescanMetadata: false },
        }),
      })
      .run();

    reloadBatchJobsFromDb();

    const getRes = await ctx.app.request(`/api/books/batch/jobs/${partialJobId}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(getRes.status).toBe(200);
    const existing = (await getRes.json()) as BatchJobState;
    expect(existing.canRetry).toBe(true);

    const retryRes = await ctx.app.request(`/api/books/batch/jobs/${partialJobId}/retry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(retryRes.status).toBe(202);
    const nextJob = (await retryRes.json()) as BatchJobState;
    expect(nextJob.totalBooks).toBe(1);
  });

  it('returns 409 for fully completed jobs and 403 for non-admin retrying global jobs', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const user = await registerUser(ctx.app, 'listener');
    const now = new Date().toISOString();
    const completedJobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';

    ctx.deps.db
      .insert(batchJobs)
      .values({
        jobId: completedJobId,
        kind: 'rescan',
        ownerUserId: null,
        status: 'completed',
        startedAt: now,
        finishedAt: now,
        stateJson: JSON.stringify({
          jobId: completedJobId,
          kind: 'rescan',
          ownerUserId: null,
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
          results: [
            { bookId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb21', title: 'Book', status: 'succeeded' },
          ],
          error: null,
        }),
        retryPayloadJson: JSON.stringify({
          kind: 'rescan',
          bookIds: ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb21'],
          options: {},
        }),
      })
      .run();

    reloadBatchJobsFromDb();

    const forbiddenRes = await ctx.app.request(`/api/books/batch/jobs/${completedJobId}/retry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.body.accessToken}` },
    });
    expect(forbiddenRes.status).toBe(403);

    const conflictRes = await ctx.app.request(`/api/books/batch/jobs/${completedJobId}/retry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(conflictRes.status).toBe(409);
  });

  it('filterIdsForRetry returns empty array for completed job when no failed IDs remain in results', () => {
    const ids = ['b1', 'b2', 'b3'];
    const result = filterIdsForRetry(ids, {
      status: 'completed',
      results: [
        { bookId: 'b2', title: 'Book 2', status: 'succeeded' },
        { bookId: 'b3', title: 'Book 3', status: 'succeeded' },
      ],
    });
    expect(result).toEqual([]);
  });

  it('filterIdsForRetry still retries only failed IDs on completed job when present', () => {
    const ids = ['b1', 'b2', 'b3'];
    const result = filterIdsForRetry(ids, {
      status: 'completed',
      results: [
        { bookId: 'b1', title: 'Book 1', status: 'succeeded' },
        { bookId: 'b2', title: 'Book 2', status: 'failed', message: 'boom' },
        { bookId: 'b3', title: 'Book 3', status: 'succeeded' },
      ],
    });
    expect(result).toEqual(['b2']);
  });
});
