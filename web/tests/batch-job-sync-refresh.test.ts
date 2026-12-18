import { describe, expect, it } from 'bun:test';
import { detectBatchJobSyncTransitions } from '../src/lib/toast-stack';
import type { BatchJob } from '../src/types/api';

function makeBatchJob(overrides: Partial<BatchJob> = {}): BatchJob {
  return {
    jobId: 'job-1',
    kind: 'convert',
    status: 'running',
    totalBooks: 11,
    completedBooks: 0,
    succeededCount: 0,
    skippedCount: 0,
    failedCount: 0,
    currentBookId: 'book-1',
    currentBookTitle: 'Book 1',
    percent: 10,
    startedAt: '2026-12-18T16:28:00.000Z',
    finishedAt: null,
    results: [],
    error: null,
    ...overrides,
  };
}

describe('detectBatchJobSyncTransitions', () => {
  it('flags library refresh when a running convert job completes via sync poll', () => {
    const prev = [makeBatchJob({ jobId: 'convert-1', kind: 'convert', status: 'running' })];
    const incoming = [
      makeBatchJob({
        jobId: 'convert-1',
        kind: 'convert',
        status: 'completed',
        completedBooks: 11,
        succeededCount: 11,
        percent: 100,
        currentBookId: null,
        currentBookTitle: null,
        finishedAt: '2026-12-18T16:33:33.000Z',
      }),
    ];

    const result = detectBatchJobSyncTransitions(prev, incoming);

    expect(result.shouldRefreshLibrary).toBe(true);
    expect(result.inboxJobFinished).toBe(false);
    expect(result.inactiveJobIds).toEqual(['convert-1']);
    expect(result.nonPausedJobIds).toEqual(['convert-1']);
  });

  it('flags library refresh when a queued job finishes while SSE was disconnected', () => {
    const prev = [makeBatchJob({ jobId: 'convert-2', kind: 'convert', status: 'queued' })];
    const incoming = [
      makeBatchJob({
        jobId: 'convert-2',
        kind: 'convert',
        status: 'completed',
        completedBooks: 3,
        succeededCount: 3,
        percent: 100,
      }),
    ];

    const result = detectBatchJobSyncTransitions(prev, incoming);

    expect(result.shouldRefreshLibrary).toBe(true);
    expect(result.inactiveJobIds).toEqual(['convert-2']);
  });

  it('does not trigger spurious refresh for already-completed jobs on initial hydrate', () => {
    const completed = makeBatchJob({
      jobId: 'convert-old',
      kind: 'convert',
      status: 'completed',
      completedBooks: 11,
      succeededCount: 11,
      percent: 100,
    });

    expect(detectBatchJobSyncTransitions([], [completed]).shouldRefreshLibrary).toBe(false);
    expect(detectBatchJobSyncTransitions([completed], [completed]).shouldRefreshLibrary).toBe(
      false
    );
  });

  it('does not trigger library refresh for backup, paused, or zero-success failed jobs', () => {
    const prev = [
      makeBatchJob({ jobId: 'backup-1', kind: 'backup', status: 'running' }),
      makeBatchJob({ jobId: 'convert-paused', kind: 'convert', status: 'pausing' }),
      makeBatchJob({ jobId: 'convert-failed', kind: 'convert', status: 'running' }),
    ];
    const incoming = [
      makeBatchJob({
        jobId: 'backup-1',
        kind: 'backup',
        status: 'completed',
        succeededCount: 1,
      }),
      makeBatchJob({
        jobId: 'convert-paused',
        kind: 'convert',
        status: 'paused',
        succeededCount: 2,
      }),
      makeBatchJob({
        jobId: 'convert-failed',
        kind: 'convert',
        status: 'failed',
        succeededCount: 0,
        failedCount: 3,
      }),
    ];

    const result = detectBatchJobSyncTransitions(prev, incoming);

    expect(result.shouldRefreshLibrary).toBe(false);
    expect(result.inboxJobFinished).toBe(false);
    expect(result.inactiveJobIds).toEqual(['backup-1', 'convert-paused', 'convert-failed']);
    expect(result.nonPausedJobIds).toEqual(['backup-1', 'convert-failed']);
  });

  it('flags inboxJobFinished for import and inbox_scan jobs even with zero succeededCount', () => {
    const prev = [makeBatchJob({ jobId: 'inbox-1', kind: 'inbox_scan', status: 'running' })];
    const incoming = [
      makeBatchJob({
        jobId: 'inbox-1',
        kind: 'inbox_scan',
        status: 'completed',
        succeededCount: 0,
      }),
    ];

    const result = detectBatchJobSyncTransitions(prev, incoming);

    expect(result.shouldRefreshLibrary).toBe(false);
    expect(result.inboxJobFinished).toBe(true);
  });
});
