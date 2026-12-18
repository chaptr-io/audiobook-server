import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, type TestContext } from '../../tests/helpers/test-app';
import { authors, bookAuthors, books, libraries, libraryFolders } from '../db/schema';
import type { BatchJobState } from './events';
import { TaskScheduler } from './scheduler';

describe('TaskScheduler — audible_authors_check', () => {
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

  it('collects eligible non-trashed authors, respects skipCheckedWithinDays, and triggers batch author check', async () => {
    const ctx = makeCtx();
    const lib = ctx.deps.db.select().from(libraries).limit(1).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
    const nowIso = new Date().toISOString();
    const oldIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    ctx.deps.db
      .insert(authors)
      .values([
        {
          id: 'a-unchecked',
          name: 'Unchecked Author',
          nameLower: 'unchecked author',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'a-stale',
          name: 'Stale Author',
          nameLower: 'stale author',
          audibleCheckedAt: oldIso,
          audibleCheckedRegion: 'us',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'a-fresh',
          name: 'Fresh Author',
          nameLower: 'fresh author',
          audibleCheckedAt: nowIso,
          audibleCheckedRegion: 'us',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'a-trashed-only',
          name: 'Trashed Author',
          nameLower: 'trashed author',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .run();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: 'b-1',
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Book 1',
          relativePath: 'b1',
          durationSec: 100,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'b-2',
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Book 2',
          relativePath: 'b2',
          durationSec: 100,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'b-3',
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Book 3',
          relativePath: 'b3',
          durationSec: 100,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'b-trashed',
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Trashed Book',
          relativePath: 'b4',
          durationSec: 100,
          trashedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .run();

    ctx.deps.db
      .insert(bookAuthors)
      .values([
        { bookId: 'b-1', authorId: 'a-unchecked', position: 0 },
        { bookId: 'b-2', authorId: 'a-stale', position: 0 },
        { bookId: 'b-3', authorId: 'a-fresh', position: 0 },
        { bookId: 'b-trashed', authorId: 'a-trashed-only', position: 0 },
      ])
      .run();

    let capturedAuthorIds: string[] = [];
    let capturedRegion: string | undefined;

    const fakeJob: BatchJobState = {
      jobId: 'job-authors-1',
      kind: 'check_authors_audible',
      status: 'completed',
      totalBooks: 2,
      completedBooks: 2,
      succeededCount: 2,
      failedCount: 0,
      skippedCount: 0,
      currentBookId: null,
      currentBookTitle: null,
      percent: 100,
      error: null,
      startedAt: nowIso,
      finishedAt: nowIso,
      results: [],
    };

    ctx.deps.batchJobs.startBatchCheckAuthorsAudible = (authorIds, options) => {
      capturedAuthorIds = [...authorIds].sort();
      capturedRegion = options?.region;
      return fakeJob;
    };
    ctx.deps.batchJobs.getJob = (id) => (id === fakeJob.jobId ? fakeJob : null);

    const scheduler = new TaskScheduler(ctx.deps);
    const task = scheduler.createTask({
      name: 'Weekly Author Check',
      taskType: 'audible_authors_check',
      enabled: true,
      scheduleConfig: { mode: 'weekly', daysOfWeek: [0], hour: 4, minute: 30 },
      options: { libraryId: lib.id, region: 'uk', skipCheckedWithinDays: 7 },
    });

    const triggered = await scheduler.triggerTask(task.id, 'manual');
    expect(triggered?.started).toBe(true);

    // Wait briefly for async task execution to finish
    for (let i = 0; i < 30; i++) {
      const latest = scheduler.getTask(task.id);
      if (latest?.lastStatus === 'completed' || latest?.lastStatus === 'failed') break;
      await new Promise((r) => setTimeout(r, 20));
    }

    expect(capturedAuthorIds).toEqual(['a-stale', 'a-unchecked']);
    expect(capturedRegion).toBe('uk');

    const finalTask = scheduler.getTask(task.id);
    expect(finalTask?.lastStatus).toBe('completed');
    expect(finalTask?.lastSummary).toContain('Checked 2/2 authors');
  });
});
