import { describe, expect, it } from 'bun:test';
import type { DownloadToastSummary } from '../src/lib/download-toast';
import {
  createTaskNotificationSnapshot,
  diffTaskNotificationSnapshots,
  type TaskNotificationInput,
} from '../src/lib/task-sonner';
import type { InboxUploadToastSummary } from '../src/lib/upload-toast';
import type { BatchJob, EmbedJob, ScanProgress } from '../src/types/api';

function emptyInput(overrides: Partial<TaskNotificationInput> = {}): TaskNotificationInput {
  return {
    jobs: [],
    scans: [],
    embeds: [],
    downloadSummary: null,
    uploadSummary: null,
    ...overrides,
  };
}

function makeBatchJob(overrides: Partial<BatchJob> = {}): BatchJob {
  return {
    jobId: 'job-1',
    kind: 'quick_match',
    status: 'running',
    totalBooks: 5,
    completedBooks: 0,
    succeededCount: 0,
    skippedCount: 0,
    failedCount: 0,
    currentBookId: null,
    currentBookTitle: null,
    percent: 0,
    startedAt: '2026-12-26T00:00:00.000Z',
    finishedAt: null,
    results: [],
    error: null,
    ...overrides,
  };
}

function makeScan(overrides: Partial<ScanProgress> = {}): ScanProgress {
  return {
    runId: 'scan-1',
    libraryId: 'lib-1',
    libraryName: 'Audiobooks',
    phase: 'scanning',
    totalBooks: 10,
    processedBooks: 2,
    booksAdded: 1,
    booksUpdated: 0,
    booksMissing: 0,
    tracksScanned: 5,
    tracksSkipped: 0,
    tracksMoved: 0,
    currentBookTitle: null,
    percent: 20,
    startedAt: '2026-12-26T00:00:00.000Z',
    finishedAt: null,
    error: null,
    ...overrides,
  };
}

function makeEmbed(overrides: Partial<EmbedJob> = {}): EmbedJob {
  return {
    jobId: 'embed-1',
    bookId: 'book-1',
    bookTitle: 'Dune',
    batchJobId: null,
    status: 'running',
    stage: 'remuxing',
    currentTrack: 1,
    totalTracks: 1,
    trackFilename: null,
    percent: 25,
    startedAt: '2026-12-26T00:00:00.000Z',
    finishedAt: null,
    error: null,
    ...overrides,
  };
}

function makeDownloadSummary(overrides: Partial<DownloadToastSummary> = {}): DownloadToastSummary {
  return {
    items: [],
    activeItems: [],
    completedItems: [],
    failedItems: [],
    currentItem: null,
    totalCount: 2,
    completedCount: 0,
    failedCount: 0,
    activeCount: 2,
    bytesDownloaded: 0,
    totalBytes: 1000,
    bytesPerSec: null,
    percent: 0,
    isRunning: true,
    hasFailures: false,
    startedAtMs: 1_700_000_000_000,
    ...overrides,
  };
}

function makeUploadSummary(
  overrides: Partial<InboxUploadToastSummary> = {}
): InboxUploadToastSummary {
  return {
    items: [],
    activeItems: [],
    completedItems: [],
    failedItems: [],
    cancelledItems: [],
    currentItem: null,
    totalCount: 1,
    completedCount: 0,
    failedCount: 0,
    cancelledCount: 0,
    activeCount: 1,
    bytesUploaded: 0,
    totalBytes: 500,
    bytesPerSec: null,
    percent: 0,
    isRunning: true,
    hasFailures: false,
    isCancelled: false,
    startedAtMs: 1_700_000_000_000,
    ...overrides,
  };
}

describe('task-sonner transition diffing', () => {
  it('does not emit notifications when snapshot is unchanged or hydrated with finished jobs', () => {
    const initial = emptyInput({
      jobs: [makeBatchJob({ jobId: 'old-done', status: 'completed', succeededCount: 3 })],
    });
    const snap = createTaskNotificationSnapshot(initial);
    const { events } = diffTaskNotificationSnapshots(snap, initial);
    expect(events).toEqual([]);

    // A previously unseen already-completed server job (e.g. from initial sync) should not fire
    const afterSync = diffTaskNotificationSnapshots(
      snap,
      emptyInput({
        jobs: [
          makeBatchJob({ jobId: 'old-done', status: 'completed', succeededCount: 3 }),
          makeBatchJob({ jobId: 'server-history', status: 'completed', succeededCount: 1 }),
        ],
      })
    );
    expect(afterSync.events).toEqual([]);
  });

  it('emits start and finish notifications for batch jobs with matching BatchJobToast keys', () => {
    const snap0 = createTaskNotificationSnapshot(emptyInput());
    const runningJob = makeBatchJob({ jobId: 'job-42', kind: 'quick_match', totalBooks: 4 });

    const step1 = diffTaskNotificationSnapshots(snap0, emptyInput({ jobs: [runningJob] }));
    expect(step1.events).toEqual([
      {
        taskKey: 'job:job-42',
        phase: 'started',
        tone: 'running',
        title: 'Quick Match started',
        description: '4 items',
      },
    ]);

    // Progress update while still running should not re-notify
    const step2 = diffTaskNotificationSnapshots(
      step1.nextSnapshot,
      emptyInput({ jobs: [{ ...runningJob, percent: 50, completedBooks: 2 }] })
    );
    expect(step2.events).toEqual([]);

    // Completion emits a success notification using the same taskKey
    const step3 = diffTaskNotificationSnapshots(
      step2.nextSnapshot,
      emptyInput({
        jobs: [
          {
            ...runningJob,
            status: 'completed',
            completedBooks: 4,
            succeededCount: 3,
            skippedCount: 1,
            percent: 100,
          },
        ],
      })
    );
    expect(step3.events).toEqual([
      {
        taskKey: 'job:job-42',
        phase: 'finished',
        tone: 'success',
        title: 'Quick Match finished',
        description: '3 succeeded · 1 skipped',
      },
    ]);
  });

  it('emits error tone when a batch job fails or finishes with errors', () => {
    const runningJob = makeBatchJob({ jobId: 'job-err', kind: 'convert', totalBooks: 2 });
    const snap = createTaskNotificationSnapshot(emptyInput({ jobs: [runningJob] }));

    const failed = diffTaskNotificationSnapshots(
      snap,
      emptyInput({
        jobs: [
          {
            ...runningJob,
            status: 'failed',
            failedCount: 2,
            error: 'FFmpeg exited with code 1',
          },
        ],
      })
    );
    expect(failed.events[0]).toEqual({
      taskKey: 'job:job-err',
      phase: 'finished',
      tone: 'error',
      title: 'Merge / Convert Audio failed',
      description: 'FFmpeg exited with code 1',
    });

    const partial = diffTaskNotificationSnapshots(
      snap,
      emptyInput({
        jobs: [
          {
            ...runningJob,
            status: 'completed',
            succeededCount: 1,
            failedCount: 1,
          },
        ],
      })
    );
    expect(partial.events[0]).toEqual({
      taskKey: 'job:job-err',
      phase: 'finished',
      tone: 'error',
      title: 'Merge / Convert Audio finished with errors',
      description: '1 succeeded · 1 failed',
    });
  });

  it('emits start and finish notifications for scans, embeds, downloads, and uploads', () => {
    const snap0 = createTaskNotificationSnapshot(emptyInput());
    const scan = makeScan({ runId: 'run-7', libraryName: 'Sci-Fi' });
    const embed = makeEmbed({ jobId: 'emb-9', bookTitle: 'Project Hail Mary' });
    const downloadSummary = makeDownloadSummary({ totalCount: 3 });
    const uploadSummary = makeUploadSummary({ totalCount: 2 });

    const started = diffTaskNotificationSnapshots(
      snap0,
      emptyInput({
        scans: [scan],
        embeds: [embed],
        downloadSummary,
        uploadSummary,
      })
    );
    expect(started.events.map((e) => ({ key: e.taskKey, phase: e.phase, title: e.title }))).toEqual(
      [
        { key: 'scan:run-7', phase: 'started', title: 'Scanning “Sci-Fi”' },
        { key: 'embed:emb-9', phase: 'started', title: 'Embedding metadata' },
        { key: 'downloads', phase: 'started', title: 'Downloading 3 books' },
        { key: 'uploads', phase: 'started', title: 'Uploading 2 files' },
      ]
    );

    const finished = diffTaskNotificationSnapshots(
      started.nextSnapshot,
      emptyInput({
        scans: [{ ...scan, phase: 'completed', booksAdded: 2, booksUpdated: 1 }],
        embeds: [{ ...embed, status: 'completed', percent: 100 }],
        downloadSummary: {
          ...downloadSummary,
          isRunning: false,
          activeCount: 0,
          completedCount: 3,
          percent: 100,
        },
        uploadSummary: {
          ...uploadSummary,
          isRunning: false,
          activeCount: 0,
          completedCount: 2,
          percent: 100,
        },
      })
    );
    expect(
      finished.events.map((e) => ({
        key: e.taskKey,
        phase: e.phase,
        tone: e.tone,
        title: e.title,
      }))
    ).toEqual([
      { key: 'scan:run-7', phase: 'finished', tone: 'success', title: '“Sci-Fi” scan finished' },
      { key: 'embed:emb-9', phase: 'finished', tone: 'success', title: 'Metadata embedded' },
      { key: 'downloads', phase: 'finished', tone: 'success', title: '3 downloads complete' },
      { key: 'uploads', phase: 'finished', tone: 'success', title: '2 files uploaded' },
    ]);
  });

  it('dismisses the downloads toast when an active download is cancelled and cleared', () => {
    const snap0 = createTaskNotificationSnapshot(emptyInput());
    const started = diffTaskNotificationSnapshots(
      snap0,
      emptyInput({ downloadSummary: makeDownloadSummary({ totalCount: 1 }) })
    );
    expect(started.events).toHaveLength(1);
    expect(started.dismissIds).toEqual([]);

    const cancelled = diffTaskNotificationSnapshots(
      started.nextSnapshot,
      emptyInput({ downloadSummary: null })
    );
    expect(cancelled.events).toEqual([]);
    expect(cancelled.dismissIds).toEqual(['downloads']);
  });
});
