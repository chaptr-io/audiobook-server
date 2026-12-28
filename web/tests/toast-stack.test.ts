import { describe, expect, it } from 'bun:test';
import {
  formatEmbedRunningSubtitle,
  getEmbedStageLabel,
  isEmbedWaitingForFirstByte,
} from '../src/components/batch/batch-toast-utils';
import {
  formatItemRate,
  getBatchJobDetailLinkLabel,
  getBatchJobEntityLabel,
  getBatchJobItemHref,
  getBatchJobPrimaryTarget,
  getBatchJobResultHref,
  getDismissibleToastSummary,
  getFinishedToastKeys,
  getSortedToastItems,
  getToastTraySummary,
  isBatchJobRunning,
  isEmbedRunning,
  isRecycleBatchConsumedByJobs,
  isScanRunning,
  isServerBackedBatchJob,
  mergeBatchJobUpdate,
} from '../src/lib/toast-stack';
import type { BatchJob, EmbedJob, ScanProgress } from '../src/types/api';

function makeBatchJob(overrides: Partial<BatchJob> = {}): BatchJob {
  return {
    jobId: 'job-1',
    kind: 'quick_match',
    status: 'completed',
    totalBooks: 5,
    completedBooks: 5,
    succeededCount: 5,
    skippedCount: 0,
    failedCount: 0,
    currentBookId: null,
    currentBookTitle: null,
    percent: 100,
    startedAt: '2026-11-24T12:00:00.000Z',
    finishedAt: '2026-11-24T12:01:00.000Z',
    results: [],
    error: null,
    ...overrides,
  };
}

function makeScan(overrides: Partial<ScanProgress> = {}): ScanProgress {
  return {
    runId: 'scan-1',
    libraryId: 'lib-1',
    libraryName: 'litrpg',
    phase: 'completed',
    processedBooks: 10,
    totalBooks: 10,
    booksAdded: 0,
    booksUpdated: 0,
    booksMissing: 0,
    tracksScanned: 0,
    tracksSkipped: 10,
    tracksMoved: 0,
    currentBookTitle: null,
    percent: 100,
    startedAt: '2026-11-24T12:00:00.000Z',
    finishedAt: '2026-11-24T12:01:00.000Z',
    error: null,
    ...overrides,
  };
}

function makeEmbed(overrides: Partial<EmbedJob> = {}): EmbedJob {
  return {
    jobId: 'embed-1',
    bookId: 'book-1',
    bookTitle: 'Sample Book',
    batchJobId: null,
    status: 'completed',
    stage: 'completed',
    currentTrack: 1,
    totalTracks: 1,
    trackFilename: null,
    percent: 100,
    startedAt: '2026-11-24T12:00:00.000Z',
    finishedAt: '2026-11-24T12:01:00.000Z',
    error: null,
    ...overrides,
  };
}

describe('toast stack running predicates', () => {
  it('identifies active vs finished batch job statuses', () => {
    expect(isBatchJobRunning('running')).toBe(true);
    expect(isBatchJobRunning('cancelling')).toBe(true);
    expect(isBatchJobRunning('completed')).toBe(false);
    expect(isBatchJobRunning('cancelled')).toBe(false);
    expect(isBatchJobRunning('failed')).toBe(false);
  });

  it('identifies active vs finished scan phases', () => {
    expect(isScanRunning('discovering')).toBe(true);
    expect(isScanRunning('scanning')).toBe(true);
    expect(isScanRunning('finalizing')).toBe(true);
    expect(isScanRunning('cancelling')).toBe(true);
    expect(isScanRunning('completed')).toBe(false);
    expect(isScanRunning('cancelled')).toBe(false);
    expect(isScanRunning('failed')).toBe(false);
    expect(isScanRunning('aborted')).toBe(false);
  });

  it('identifies active vs finished embed statuses', () => {
    expect(isEmbedRunning('running')).toBe(true);
    expect(isEmbedRunning('completed')).toBe(false);
    expect(isEmbedRunning('cancelled')).toBe(false);
    expect(isEmbedRunning('failed')).toBe(false);
  });
});

describe('getDismissibleToastSummary', () => {
  it('returns empty summary for empty lists', () => {
    expect(
      getDismissibleToastSummary({
        jobs: [],
        scans: [],
        embeds: [],
        canDismissScan: true,
        canDismissEmbed: true,
      })
    ).toEqual({
      dismissibleJobIds: [],
      dismissibleScanRunIds: [],
      dismissibleEmbedJobIds: [],
      canDismissDownloadToast: false,
      canDismissUploadToast: false,
      dismissibleCount: 0,
      hasRunning: false,
    });
  });

  it('collects all finished jobs, scans, and embeds when nothing is running', () => {
    const summary = getDismissibleToastSummary({
      jobs: [
        makeBatchJob({ jobId: 'job-1', status: 'completed' }),
        makeBatchJob({ jobId: 'job-2', status: 'failed' }),
        makeBatchJob({ jobId: 'job-3', status: 'cancelled' }),
      ],
      scans: [
        makeScan({ runId: 'scan-1', phase: 'completed' }),
        makeScan({ runId: 'scan-2', phase: 'aborted' }),
      ],
      embeds: [
        makeEmbed({ jobId: 'embed-1', status: 'completed' }),
        makeEmbed({ jobId: 'embed-2', status: 'failed' }),
      ],
      canDismissScan: true,
      canDismissEmbed: true,
    });

    expect(summary).toEqual({
      dismissibleJobIds: ['job-1', 'job-2', 'job-3'],
      dismissibleScanRunIds: ['scan-1', 'scan-2'],
      dismissibleEmbedJobIds: ['embed-1', 'embed-2'],
      canDismissDownloadToast: false,
      canDismissUploadToast: false,
      dismissibleCount: 7,
      hasRunning: false,
    });
  });

  it('excludes running and cancelling toasts while flagging hasRunning', () => {
    const summary = getDismissibleToastSummary({
      jobs: [
        makeBatchJob({ jobId: 'job-run', status: 'running' }),
        makeBatchJob({ jobId: 'job-cancel', status: 'cancelling' }),
        makeBatchJob({ jobId: 'job-done', status: 'completed' }),
      ],
      scans: [
        makeScan({ runId: 'scan-run', phase: 'scanning' }),
        makeScan({ runId: 'scan-done', phase: 'completed' }),
      ],
      embeds: [
        makeEmbed({ jobId: 'embed-run', status: 'running' }),
        makeEmbed({ jobId: 'embed-done', status: 'completed' }),
      ],
      canDismissScan: true,
      canDismissEmbed: true,
    });

    expect(summary).toEqual({
      dismissibleJobIds: ['job-done'],
      dismissibleScanRunIds: ['scan-done'],
      dismissibleEmbedJobIds: ['embed-done'],
      canDismissDownloadToast: false,
      canDismissUploadToast: false,
      dismissibleCount: 3,
      hasRunning: true,
    });
  });

  it('respects canDismissScan and canDismissEmbed flags', () => {
    const summary = getDismissibleToastSummary({
      jobs: [makeBatchJob({ jobId: 'job-1', status: 'completed' })],
      scans: [makeScan({ runId: 'scan-1', phase: 'completed' })],
      embeds: [makeEmbed({ jobId: 'embed-1', status: 'completed' })],
      canDismissScan: false,
      canDismissEmbed: false,
    });

    expect(summary).toEqual({
      dismissibleJobIds: ['job-1'],
      dismissibleScanRunIds: [],
      dismissibleEmbedJobIds: [],
      canDismissDownloadToast: false,
      canDismissUploadToast: false,
      dismissibleCount: 1,
      hasRunning: false,
    });
  });

  it('tracks download toast dismissibility and running state', () => {
    expect(
      getDismissibleToastSummary({
        jobs: [],
        scans: [],
        embeds: [],
        canDismissScan: true,
        canDismissEmbed: true,
        hasDownloadToast: true,
        isDownloadRunning: true,
        canDismissDownload: true,
      })
    ).toEqual({
      dismissibleJobIds: [],
      dismissibleScanRunIds: [],
      dismissibleEmbedJobIds: [],
      canDismissDownloadToast: false,
      canDismissUploadToast: false,
      dismissibleCount: 0,
      hasRunning: true,
    });

    expect(
      getDismissibleToastSummary({
        jobs: [],
        scans: [],
        embeds: [],
        canDismissScan: true,
        canDismissEmbed: true,
        hasDownloadToast: true,
        isDownloadRunning: false,
        canDismissDownload: true,
      })
    ).toEqual({
      dismissibleJobIds: [],
      dismissibleScanRunIds: [],
      dismissibleEmbedJobIds: [],
      canDismissDownloadToast: true,
      canDismissUploadToast: false,
      dismissibleCount: 1,
      hasRunning: false,
    });
  });
});

describe('mergeBatchJobUpdate', () => {
  it('ignores a stale initial Starting snapshot when SSE already populated book #1', () => {
    const sseRunning = makeBatchJob({
      kind: 'embed',
      status: 'running',
      totalBooks: 912,
      completedBooks: 0,
      succeededCount: 0,
      currentBookId: 'book-1',
      currentBookTitle: 'Shadow Slave 9',
      percent: 0,
      finishedAt: null,
    });
    const staleHttpInit = makeBatchJob({
      kind: 'embed',
      status: 'running',
      totalBooks: 912,
      completedBooks: 0,
      succeededCount: 0,
      currentBookId: null,
      currentBookTitle: null,
      percent: 0,
      finishedAt: null,
    });

    const merged = mergeBatchJobUpdate(sseRunning, staleHttpInit);
    expect(merged).toBe(sseRunning);
    expect(merged.currentBookId).toBe('book-1');
    expect(merged.currentBookTitle).toBe('Shadow Slave 9');
  });

  it('ignores out-of-order snapshots with lower completedBooks, results, or percent', () => {
    const newer = makeBatchJob({
      kind: 'embed',
      status: 'running',
      totalBooks: 10,
      completedBooks: 3,
      succeededCount: 3,
      currentBookId: 'book-4',
      currentBookTitle: 'Book 4',
      percent: 30,
      finishedAt: null,
      results: [
        { bookId: 'book-1', title: 'Book 1', status: 'succeeded' },
        { bookId: 'book-2', title: 'Book 2', status: 'succeeded' },
        { bookId: 'book-3', title: 'Book 3', status: 'succeeded' },
      ],
    });
    const older = makeBatchJob({
      kind: 'embed',
      status: 'running',
      totalBooks: 10,
      completedBooks: 2,
      succeededCount: 2,
      currentBookId: 'book-3',
      currentBookTitle: 'Book 3',
      percent: 20,
      finishedAt: null,
      results: [
        { bookId: 'book-1', title: 'Book 1', status: 'succeeded' },
        { bookId: 'book-2', title: 'Book 2', status: 'succeeded' },
      ],
    });

    expect(mergeBatchJobUpdate(newer, older)).toBe(newer);
  });

  it('preserves cancelling status across out-of-order updates and upgrades stale cancel snapshots', () => {
    const cancelling = makeBatchJob({
      kind: 'embed',
      status: 'cancelling',
      totalBooks: 10,
      completedBooks: 2,
      succeededCount: 2,
      currentBookId: 'book-3',
      currentBookTitle: 'Book 3',
      percent: 20,
      finishedAt: null,
    });
    const forwardRunning = makeBatchJob({
      kind: 'embed',
      status: 'running',
      totalBooks: 10,
      completedBooks: 3,
      succeededCount: 3,
      currentBookId: 'book-4',
      currentBookTitle: 'Book 4',
      percent: 30,
      finishedAt: null,
    });

    const keptCancelling = mergeBatchJobUpdate(cancelling, forwardRunning);
    expect(keptCancelling.status).toBe('cancelling');
    expect(keptCancelling.completedBooks).toBe(3);
    expect(keptCancelling.currentBookTitle).toBe('Book 4');

    const running = makeBatchJob({
      kind: 'embed',
      status: 'running',
      totalBooks: 10,
      completedBooks: 3,
      succeededCount: 3,
      currentBookId: 'book-4',
      currentBookTitle: 'Book 4',
      percent: 30,
      finishedAt: null,
    });
    const staleCancelling = makeBatchJob({
      kind: 'embed',
      status: 'cancelling',
      totalBooks: 10,
      completedBooks: 2,
      succeededCount: 2,
      currentBookId: 'book-3',
      currentBookTitle: 'Book 3',
      percent: 20,
      finishedAt: null,
    });

    const upgraded = mergeBatchJobUpdate(running, staleCancelling);
    expect(upgraded.status).toBe('cancelling');
    expect(upgraded.completedBooks).toBe(3);
    expect(upgraded.currentBookTitle).toBe('Book 4');
  });

  it('accepts terminal transitions and ignores active updates after completion', () => {
    const running = makeBatchJob({
      kind: 'embed',
      status: 'running',
      totalBooks: 2,
      completedBooks: 1,
      succeededCount: 1,
      currentBookId: 'book-2',
      currentBookTitle: 'Book 2',
      percent: 50,
      finishedAt: null,
    });
    const completed = makeBatchJob({
      kind: 'embed',
      status: 'completed',
      totalBooks: 2,
      completedBooks: 2,
      succeededCount: 2,
      currentBookId: null,
      currentBookTitle: null,
      percent: 100,
    });

    expect(mergeBatchJobUpdate(running, completed)).toBe(completed);
    expect(mergeBatchJobUpdate(completed, running)).toBe(completed);
  });

  it('preserves stage transitions and live byte telemetry updates on active jobs', () => {
    const probing = makeBatchJob({
      kind: 'inbox_scan',
      status: 'running',
      totalBooks: 4,
      completedBooks: 4,
      currentBookId: null,
      currentBookTitle: 'Last Book',
      percent: 80,
      stage: 'Probing audio files',
      finishedAt: null,
    });
    const computing = makeBatchJob({
      kind: 'inbox_scan',
      status: 'running',
      totalBooks: 4,
      completedBooks: 4,
      currentBookId: null,
      currentBookTitle: null,
      percent: 95,
      stage: 'Computing destinations',
      finishedAt: null,
    });

    const mergedStage = mergeBatchJobUpdate(probing, computing);
    expect(mergedStage.stage).toBe('Computing destinations');
    expect(mergedStage.percent).toBe(95);

    const importing = makeBatchJob({
      kind: 'import',
      status: 'running',
      totalBooks: 1,
      completedBooks: 0,
      currentBookId: 'item-1',
      currentBookTitle: 'Big Audiobook',
      percent: 45,
      stage: 'Copying files',
      currentFile: 'Part 1.m4b',
      transferredBytes: 45_000_000,
      totalBytes: 100_000_000,
      transferBytesPerSec: 12_500_000,
      finishedAt: null,
    });
    const mergedImport = mergeBatchJobUpdate(
      makeBatchJob({
        kind: 'import',
        status: 'running',
        totalBooks: 1,
        completedBooks: 0,
        currentBookId: 'item-1',
        currentBookTitle: 'Big Audiobook',
        percent: 10,
        finishedAt: null,
      }),
      importing
    );
    expect(mergedImport.transferredBytes).toBe(45_000_000);
    expect(mergedImport.transferBytesPerSec).toBe(12_500_000);
    expect(mergedImport.currentFile).toBe('Part 1.m4b');
  });

  it('accepts multi-stage inbox_scan transitions where completedBooks resets at a higher percent and rejects stale earlier-stage snapshots', () => {
    const probing = makeBatchJob({
      kind: 'inbox_scan',
      status: 'running',
      totalBooks: 6,
      completedBooks: 5,
      currentBookId: null,
      currentBookTitle: 'Etherious: Originator',
      percent: 48,
      stage: 'Probing audio files',
      finishedAt: null,
    });
    const matchingStart = makeBatchJob({
      kind: 'inbox_scan',
      status: 'running',
      totalBooks: 6,
      completedBooks: 0,
      currentBookId: null,
      currentBookTitle: 'Father of Nations',
      percent: 55,
      stage: 'Matching on Audible',
      finishedAt: null,
    });
    const matchingNext = makeBatchJob({
      kind: 'inbox_scan',
      status: 'running',
      totalBooks: 6,
      completedBooks: 1,
      currentBookId: null,
      currentBookTitle: 'Orcs',
      percent: 61,
      stage: 'Matching on Audible',
      finishedAt: null,
    });

    const transitioned = mergeBatchJobUpdate(probing, matchingStart);
    expect(transitioned.stage).toBe('Matching on Audible');
    expect(transitioned.completedBooks).toBe(0);
    expect(transitioned.percent).toBe(55);
    expect(transitioned.currentBookTitle).toBe('Father of Nations');

    const advanced = mergeBatchJobUpdate(transitioned, matchingNext);
    expect(advanced.stage).toBe('Matching on Audible');
    expect(advanced.completedBooks).toBe(1);
    expect(advanced.percent).toBe(61);

    // Out-of-order earlier-stage snapshot must still be rejected
    expect(mergeBatchJobUpdate(transitioned, probing)).toBe(transitioned);
  });
});

describe('getBatchJobItemHref', () => {
  it('returns /books/:id for book-based batch job kinds', () => {
    const bookKinds = [
      'embed',
      'quick_match',
      'rescan',
      'import_file_metadata',
      'check_file_metadata',
      'organize',
    ] as const;

    for (const kind of bookKinds) {
      expect(getBatchJobItemHref(kind, 'book-123')).toBe('/books/book-123');
    }
  });

  it('returns /authors/:id for match_authors jobs', () => {
    expect(getBatchJobItemHref('match_authors', 'author-456')).toBe('/authors/author-456');
  });

  it('returns null for import and inbox_scan jobs', () => {
    expect(getBatchJobItemHref('import', 'staged-1')).toBeNull();
    expect(getBatchJobItemHref('inbox_scan', 'staged-2')).toBeNull();
  });

  it('returns null when itemId is empty, null, or undefined', () => {
    expect(getBatchJobItemHref('embed', '')).toBeNull();
    expect(getBatchJobItemHref('quick_match', null)).toBeNull();
    expect(getBatchJobItemHref('match_authors', undefined)).toBeNull();
  });

  it('returns library-scoped paths for series, authors, and narrators when libraryId is provided', () => {
    expect(getBatchJobItemHref('check_series_audible', 'series-1', 'lib-scifi')).toBe(
      '/library/lib-scifi/series/series-1'
    );
    expect(getBatchJobItemHref('check_authors_audible', 'author-2', 'lib-scifi')).toBe(
      '/library/lib-scifi/authors/author-2'
    );
    expect(getBatchJobItemHref('merge_narrators', 'narrator-3', 'lib-scifi')).toBe(
      '/library/lib-scifi/narrators/narrator-3'
    );
    expect(getBatchJobItemHref('check_series_audible', 'series-1')).toBe('/series/series-1');
  });

  it('returns null for non-navigable job kinds', () => {
    expect(getBatchJobItemHref('batch_delete', 'book-1')).toBeNull();
    expect(getBatchJobItemHref('inbox_delete', 'staged-1')).toBeNull();
    expect(getBatchJobItemHref('prune_missing', 'book-2')).toBeNull();
    expect(getBatchJobItemHref('scheduled_task', 'task-1')).toBeNull();
  });

  it('URL-encodes special characters in item IDs', () => {
    expect(getBatchJobItemHref('embed', 'book/with spaces?1')).toBe(
      '/books/book%2Fwith%20spaces%3F1'
    );
    expect(getBatchJobItemHref('match_authors', 'author/a b')).toBe('/authors/author%2Fa%20b');
  });
});

describe('getBatchJobEntityLabel', () => {
  it('returns human-readable entity labels for job kinds', () => {
    expect(getBatchJobEntityLabel('check_series_audible')).toBe('Series');
    expect(getBatchJobEntityLabel('check_authors_audible')).toBe('Author');
    expect(getBatchJobEntityLabel('match_authors')).toBe('Author');
    expect(getBatchJobEntityLabel('merge_narrators')).toBe('Narrator');
    expect(getBatchJobEntityLabel('quick_match')).toBe('Book');
    expect(getBatchJobEntityLabel('backup')).toBeNull();
  });
});

describe('getBatchJobResultHref', () => {
  it('returns /books/:importedBookId for succeeded import results', () => {
    expect(
      getBatchJobResultHref('import', {
        bookId: 'staged-1',
        importedBookId: 'lib-book-1',
        status: 'succeeded',
      })
    ).toBe('/books/lib-book-1');
    expect(
      getBatchJobResultHref('import', {
        bookId: 'staged-1',
        importedBookId: 'book/with spaces',
        status: 'succeeded',
      })
    ).toBe('/books/book%2Fwith%20spaces');
  });

  it('returns null for import results without importedBookId or non-succeeded status', () => {
    expect(
      getBatchJobResultHref('import', {
        bookId: 'staged-1',
        status: 'succeeded',
      })
    ).toBeNull();
    expect(
      getBatchJobResultHref('import', {
        bookId: 'staged-1',
        importedBookId: 'lib-book-1',
        status: 'failed',
      })
    ).toBeNull();
    expect(
      getBatchJobResultHref('import', {
        bookId: 'staged-1',
        importedBookId: 'lib-book-1',
        status: 'skipped',
      })
    ).toBeNull();
  });

  it('delegates to getBatchJobItemHref for non-import kinds', () => {
    expect(
      getBatchJobResultHref('organize', {
        bookId: 'book-123',
        status: 'succeeded',
      })
    ).toBe('/books/book-123');
    expect(
      getBatchJobResultHref('match_authors', {
        bookId: 'author-456',
        status: 'succeeded',
      })
    ).toBe('/authors/author-456');
    expect(
      getBatchJobResultHref('inbox_scan', {
        bookId: 'staged-2',
        status: 'succeeded',
      })
    ).toBeNull();
  });
});

describe('getBatchJobPrimaryTarget', () => {
  it('returns the target book for a completed single-book import with importedBookId', () => {
    const job = makeBatchJob({
      kind: 'import',
      status: 'completed',
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 1,
      skippedCount: 0,
      failedCount: 0,
      results: [
        {
          bookId: 'staged-1',
          importedBookId: 'book-abc',
          title: 'Project Hail Mary',
          status: 'succeeded',
        },
      ],
    });
    expect(getBatchJobPrimaryTarget(job)).toEqual({
      href: '/books/book-abc',
      title: 'Project Hail Mary',
    });
  });

  it('returns the target book for completed single-book organize and move_library jobs', () => {
    for (const kind of ['organize', 'move_library'] as const) {
      const job = makeBatchJob({
        kind,
        status: 'completed',
        totalBooks: 1,
        completedBooks: 1,
        succeededCount: 1,
        skippedCount: 0,
        failedCount: 0,
        results: [
          {
            bookId: 'book-xyz',
            title: 'The Way of Kings',
            status: 'succeeded',
          },
        ],
      });
      expect(getBatchJobPrimaryTarget(job)).toEqual({
        href: '/books/book-xyz',
        title: 'The Way of Kings',
      });
    }
  });

  it('returns null for multi-book, non-completed, partial-failure, or unrelated job kinds', () => {
    expect(
      getBatchJobPrimaryTarget(
        makeBatchJob({
          kind: 'import',
          status: 'completed',
          totalBooks: 2,
          completedBooks: 2,
          succeededCount: 2,
          results: [
            { bookId: 's1', importedBookId: 'b1', title: 'Book 1', status: 'succeeded' },
            { bookId: 's2', importedBookId: 'b2', title: 'Book 2', status: 'succeeded' },
          ],
        })
      )
    ).toBeNull();

    expect(
      getBatchJobPrimaryTarget(
        makeBatchJob({
          kind: 'import',
          status: 'running',
          totalBooks: 1,
          completedBooks: 0,
          succeededCount: 1,
          results: [{ bookId: 's1', importedBookId: 'b1', title: 'Book 1', status: 'succeeded' }],
        })
      )
    ).toBeNull();

    expect(
      getBatchJobPrimaryTarget(
        makeBatchJob({
          kind: 'import',
          status: 'completed',
          totalBooks: 2,
          completedBooks: 2,
          succeededCount: 1,
          failedCount: 1,
          results: [
            { bookId: 's1', importedBookId: 'b1', title: 'Book 1', status: 'succeeded' },
            { bookId: 's2', title: 'Book 2', status: 'failed' },
          ],
        })
      )
    ).toBeNull();

    expect(
      getBatchJobPrimaryTarget(
        makeBatchJob({
          kind: 'import',
          status: 'completed',
          totalBooks: 2,
          completedBooks: 2,
          succeededCount: 1,
          skippedCount: 1,
          results: [
            { bookId: 's1', importedBookId: 'b1', title: 'Book 1', status: 'succeeded' },
            { bookId: 's2', title: 'Book 2', status: 'skipped' },
          ],
        })
      )
    ).toBeNull();

    expect(
      getBatchJobPrimaryTarget(
        makeBatchJob({
          kind: 'import',
          status: 'completed',
          totalBooks: 1,
          completedBooks: 1,
          succeededCount: 1,
          results: [{ bookId: 's1', title: 'Book 1', status: 'succeeded' }],
        })
      )
    ).toBeNull();

    expect(
      getBatchJobPrimaryTarget(
        makeBatchJob({
          kind: 'quick_match',
          status: 'completed',
          totalBooks: 1,
          completedBooks: 1,
          succeededCount: 1,
          results: [{ bookId: 'b1', title: 'Book 1', status: 'succeeded' }],
        })
      )
    ).toBeNull();
  });
});

describe('formatItemRate', () => {
  it('formats items/sec and items/min cleanly', () => {
    expect(formatItemRate(null)).toBeNull();
    expect(formatItemRate(0)).toBeNull();
    expect(formatItemRate(-1)).toBeNull();
    expect(formatItemRate(12.4)).toBe('12 books/s');
    expect(formatItemRate(2.34)).toBe('2.3 books/s');
    expect(formatItemRate(0.5)).toBe('30 books/min');
    expect(formatItemRate(1 / 60)).toBe('1 book/min');
    expect(formatItemRate(0.005)).toBe('<1 book/min');
  });
});

describe('mergeBatchJobUpdate queue expansion', () => {
  it('accepts incoming snapshot when totalBooks grows even if percent drops', () => {
    const existing = makeBatchJob({
      kind: 'embed',
      status: 'running',
      totalBooks: 4,
      completedBooks: 2,
      succeededCount: 2,
      percent: 50,
      currentBookId: 'b3',
      currentBookTitle: 'Book 3',
      results: [
        { bookId: 'b1', title: 'Book 1', status: 'succeeded' },
        { bookId: 'b2', title: 'Book 2', status: 'succeeded' },
      ],
    });

    const expanded = makeBatchJob({
      ...existing,
      totalBooks: 8,
      percent: 25,
    });

    const merged = mergeBatchJobUpdate(existing, expanded);
    expect(merged.totalBooks).toBe(8);
    expect(merged.percent).toBe(25);
  });

  it('ignores stale snapshot when totalBooks shrinks', () => {
    const existing = makeBatchJob({
      kind: 'embed',
      status: 'running',
      totalBooks: 8,
      completedBooks: 2,
      succeededCount: 2,
      percent: 25,
      currentBookId: 'b3',
      currentBookTitle: 'Book 3',
      results: [
        { bookId: 'b1', title: 'Book 1', status: 'succeeded' },
        { bookId: 'b2', title: 'Book 2', status: 'succeeded' },
      ],
    });

    const stale = makeBatchJob({
      ...existing,
      totalBooks: 4,
      percent: 50,
    });

    const merged = mergeBatchJobUpdate(existing, stale);
    expect(merged).toBe(existing);
  });
});

describe('embed toast waiting-for-storage helpers', () => {
  const baseEmbed = {
    jobId: 'embed-1',
    bookId: 'book-1',
    bookTitle: 'Green World',
    batchJobId: 'batch-1',
    status: 'running' as const,
    stage: 'preparing' as const,
    currentTrack: 1,
    totalTracks: 1,
    trackFilename: 'Green World.m4b',
    percent: 0,
    transferBytesPerSec: null,
    transferredBytes: 0,
    totalBytes: 703_600_000,
    startedAt: '2026-12-05T07:53:13.000Z',
    finishedAt: null,
    error: null,
  };

  it('detects waiting-for-first-byte only while preparing at 0% and 0 bytes', () => {
    expect(isEmbedWaitingForFirstByte(baseEmbed)).toBe(true);
    expect(isEmbedWaitingForFirstByte({ ...baseEmbed, transferredBytes: 1024 * 1024 })).toBe(false);
    expect(isEmbedWaitingForFirstByte({ ...baseEmbed, percent: 1 })).toBe(false);
    expect(isEmbedWaitingForFirstByte({ ...baseEmbed, stage: 'remuxing' })).toBe(false);
    expect(isEmbedWaitingForFirstByte({ ...baseEmbed, status: 'completed' })).toBe(false);
  });

  it('switches subtitle to Waiting for storage after 2s at 0 B and back once bytes move', () => {
    expect(getEmbedStageLabel('preparing')).toBe('Staging file locally');
    expect(getEmbedStageLabel('preparing', { waitingForStorage: true })).toBe(
      'Waiting for storage…'
    );
    expect(formatEmbedRunningSubtitle(baseEmbed, 1)).toContain('Staging file locally');
    expect(formatEmbedRunningSubtitle(baseEmbed, 2)).toContain('Waiting for storage…');
    expect(
      formatEmbedRunningSubtitle({ ...baseEmbed, percent: 1, transferredBytes: 1024 * 1024 }, 8)
    ).toContain('Staging file locally');
  });
});

describe('backup batch job toast helpers', () => {
  it('does not link backup filenames as book routes', () => {
    expect(getBatchJobItemHref('backup', 'audiobook-backup-20261206-manual.tar.gz')).toBeNull();
    expect(
      getBatchJobResultHref('backup', {
        bookId: 'audiobook-backup-20261206-manual.tar.gz',
        status: 'succeeded',
      })
    ).toBeNull();
    expect(
      getBatchJobItemHref('backup_restore', 'audiobook-backup-20261206-manual.tar.gz')
    ).toBeNull();
    expect(getBatchJobEntityLabel('backup_restore')).toBeNull();
    expect(
      getBatchJobResultHref('recycle_restore', {
        bookId: 'recycled-1',
        importedBookId: 'book-restored-1',
        status: 'succeeded',
      })
    ).toBe('/books/book-restored-1');
    expect(
      getBatchJobResultHref('recycle_restore', {
        bookId: 'recycled-inbox-1',
        status: 'succeeded',
      })
    ).toBeNull();
    expect(
      getBatchJobResultHref('recycle_restore', {
        bookId: 'recycled-1',
        importedBookId: 'book-restored-1',
        status: 'failed',
      })
    ).toBeNull();
    expect(getBatchJobDetailLinkLabel('quick_match')).toBe('View Book');
    expect(getBatchJobDetailLinkLabel('match_authors')).toBe('View Author');
    expect(getBatchJobDetailLinkLabel('merge_narrators')).toBe('View Narrator');
    expect(getBatchJobDetailLinkLabel('check_series_audible')).toBe('View Series');
  });
});

describe('isServerBackedBatchJob and mergeBatchJobUpdate polish', () => {
  it('distinguishes server-backed jobs from legacy client-only synthetic batch jobs', () => {
    expect(isServerBackedBatchJob('merge_authors', 'uuid-server-job')).toBe(true);
    expect(isServerBackedBatchJob('merge_narrators', 'uuid-server-job')).toBe(true);
    expect(isServerBackedBatchJob('merge_authors', 'merge-authors-12345')).toBe(false);
    expect(isServerBackedBatchJob('merge_narrators', 'merge-narrators-12345')).toBe(false);
    expect(isServerBackedBatchJob('quick_match', 'client-12345')).toBe(false);
    expect(isServerBackedBatchJob('recycle_restore')).toBe(true);
    expect(isServerBackedBatchJob('recycle_delete')).toBe(true);

    expect(isServerBackedBatchJob('import')).toBe(true);
    expect(isServerBackedBatchJob('inbox_scan')).toBe(true);
    expect(isServerBackedBatchJob('organize')).toBe(true);
    expect(isServerBackedBatchJob('analyze_loudness')).toBe(true);
    expect(isServerBackedBatchJob('backup')).toBe(true);
    expect(isServerBackedBatchJob('hardcover_sync')).toBe(true);
  });

  it('preserves fuller local results when a finished job receives a shorter windowed poll snapshot', () => {
    const fullResults = Array.from({ length: 40 }, (_, i) => ({
      bookId: `book-${i}`,
      title: `Book ${i}`,
      status: 'succeeded' as const,
    }));
    const existing = makeBatchJob({
      status: 'completed',
      totalBooks: 40,
      completedBooks: 40,
      succeededCount: 40,
      results: fullResults,
    });
    const windowed = makeBatchJob({
      ...existing,
      results: fullResults.slice(-25),
    });

    expect(mergeBatchJobUpdate(existing, windowed)).toBe(existing);
  });

  it('returns the existing reference when an incoming snapshot is identical', () => {
    const existing = makeBatchJob({
      kind: 'import',
      status: 'running',
      totalBooks: 5,
      completedBooks: 1,
      succeededCount: 1,
      currentBookId: 'book-2',
      currentBookTitle: 'Book 2',
      percent: 25,
      stage: 'Copying files',
      currentFile: 'part1.mp3',
      transferredBytes: 1024,
      totalBytes: 4096,
      transferBytesPerSec: 512,
      finishedAt: null,
      results: [
        { bookId: 'book-1', importedBookId: 'lib-1', title: 'Book 1', status: 'succeeded' },
      ],
    });
    const identicalClone = makeBatchJob({
      ...existing,
      results: existing.results.map((r) => ({ ...r })),
    });

    expect(mergeBatchJobUpdate(existing, identicalClone)).toBe(existing);

    const terminalExisting = makeBatchJob({
      kind: 'import',
      status: 'completed',
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 1,
      percent: 100,
      results: [
        { bookId: 'book-1', importedBookId: 'lib-1', title: 'Book 1', status: 'succeeded' },
      ],
    });
    const terminalClone = makeBatchJob({
      ...terminalExisting,
      results: terminalExisting.results.map((r) => ({ ...r })),
    });
    expect(mergeBatchJobUpdate(terminalExisting, terminalClone)).toBe(terminalExisting);

    // Changing item.details must return the incoming snapshot instead of existing
    const withDetails = makeBatchJob({
      ...existing,
      results: [
        {
          bookId: 'book-1',
          importedBookId: 'lib-1',
          title: 'Book 1',
          status: 'succeeded',
          details: [{ label: 'Size', value: '10 MB', mono: true }],
        },
      ],
    });
    const withUpdatedDetails = makeBatchJob({
      ...withDetails,
      results: [
        {
          bookId: 'book-1',
          importedBookId: 'lib-1',
          title: 'Book 1',
          status: 'succeeded',
          details: [{ label: 'Size', value: '12 MB', mono: true }],
        },
      ],
    });
    const withIdenticalDetails = makeBatchJob({
      ...withDetails,
      results: [
        {
          bookId: 'book-1',
          importedBookId: 'lib-1',
          title: 'Book 1',
          status: 'succeeded',
          details: [{ label: 'Size', value: '10 MB', mono: true }],
        },
      ],
    });
    expect(mergeBatchJobUpdate(withDetails, withIdenticalDetails)).toBe(withDetails);
    expect(mergeBatchJobUpdate(withDetails, withUpdatedDetails)).toBe(withUpdatedDetails);
  });

  it('ignores an out-of-order active snapshot with stage: null when existing already has a live stage', () => {
    const withStage = makeBatchJob({
      kind: 'import',
      status: 'running',
      totalBooks: 5,
      completedBooks: 0,
      succeededCount: 0,
      currentBookId: 'book-1',
      currentBookTitle: 'The Rocky Road to Success',
      percent: 0,
      stage: 'Moving files',
      finishedAt: null,
    });
    const withoutStage = makeBatchJob({
      ...withStage,
      stage: null,
    });

    expect(mergeBatchJobUpdate(withStage, withoutStage)).toBe(withStage);
  });
});

describe('getToastTraySummary', () => {
  it('returns an empty summary when no tasks exist', () => {
    expect(
      getToastTraySummary({
        jobs: [],
        scans: [],
        embeds: [],
        downloadSummary: null,
        uploadSummary: null,
      })
    ).toEqual({
      totalCount: 0,
      activeCount: 0,
      runningCount: 0,
      queuedCount: 0,
      pausedCount: 0,
      finishedCount: 0,
      unreadFinishedCount: 0,
      badgeCount: 0,
      errorCount: 0,
      aggregatePercent: null,
      hasAny: false,
    });
  });

  it('aggregates running percent, finished counts, and errors across all task types', () => {
    const summary = getToastTraySummary({
      jobs: [
        makeBatchJob({ jobId: 'j1', status: 'running', percent: 40, finishedAt: null }),
        makeBatchJob({ jobId: 'j2', status: 'completed', failedCount: 1, percent: 100 }),
      ],
      scans: [makeScan({ runId: 's1', phase: 'scanning', percent: 80, finishedAt: null })],
      embeds: [makeEmbed({ jobId: 'e1', status: 'failed', error: 'FFmpeg failed', percent: 100 })],
      downloadSummary: { isRunning: true, percent: 60, hasFailures: false },
      uploadSummary: { isRunning: false, percent: 100, hasFailures: true },
    });

    expect(summary).toEqual({
      totalCount: 6,
      activeCount: 3,
      runningCount: 3,
      queuedCount: 0,
      pausedCount: 0,
      finishedCount: 3,
      unreadFinishedCount: 3,
      badgeCount: 6,
      errorCount: 3,
      aggregatePercent: 60,
      hasAny: true,
    });
  });

  it('returns null aggregatePercent when all tasks are finished', () => {
    const summary = getToastTraySummary({
      jobs: [makeBatchJob({ status: 'completed', percent: 100 })],
      scans: [makeScan({ phase: 'completed', percent: 100 })],
      embeds: [],
      downloadSummary: null,
      uploadSummary: null,
    });

    expect(summary).toEqual({
      totalCount: 2,
      activeCount: 0,
      runningCount: 0,
      queuedCount: 0,
      pausedCount: 0,
      finishedCount: 2,
      unreadFinishedCount: 2,
      badgeCount: 2,
      errorCount: 0,
      aggregatePercent: null,
      hasAny: true,
    });
  });

  it('tracks queued jobs separately without skewing aggregatePercent', () => {
    const summary = getToastTraySummary({
      jobs: [
        makeBatchJob({ jobId: 'j1', status: 'running', percent: 60, finishedAt: null }),
        makeBatchJob({
          jobId: 'j2',
          status: 'queued',
          queuePosition: 1,
          percent: 0,
          finishedAt: null,
        }),
        makeBatchJob({
          jobId: 'j3',
          status: 'queued',
          queuePosition: 2,
          percent: 0,
          finishedAt: null,
        }),
      ],
      scans: [],
      embeds: [],
    });

    expect(summary).toEqual({
      totalCount: 3,
      activeCount: 3,
      runningCount: 1,
      queuedCount: 2,
      pausedCount: 0,
      finishedCount: 0,
      unreadFinishedCount: 0,
      badgeCount: 3,
      errorCount: 0,
      aggregatePercent: 60,
      hasAny: true,
    });
  });

  it('transitions queued -> running cleanly in mergeBatchJobUpdate and never regresses running -> queued', () => {
    const queued = makeBatchJob({
      jobId: 'q1',
      status: 'queued',
      queuePosition: 2,
      stage: 'Waiting for Merge / Convert Audio',
      percent: 0,
      finishedAt: null,
    });
    const advancedQueue = makeBatchJob({
      ...queued,
      queuePosition: 1,
      stage: 'Waiting for Merge / Convert Audio',
    });
    expect(mergeBatchJobUpdate(queued, advancedQueue).queuePosition).toBe(1);

    const started = makeBatchJob({
      ...queued,
      status: 'running',
      queuePosition: null,
      stage: 'Encoding Opus audio',
      percent: 5,
    });
    const mergedStarted = mergeBatchJobUpdate(advancedQueue, started);
    expect(mergedStarted.status).toBe('running');
    expect(mergedStarted.queuePosition).toBeNull();

    // Stale queued snapshot must not overwrite running job
    expect(mergeBatchJobUpdate(mergedStarted, advancedQueue).status).toBe('running');
  });

  it('clamps out-of-range percentages when computing aggregatePercent', () => {
    const summary = getToastTraySummary({
      jobs: [makeBatchJob({ status: 'running', percent: 150, finishedAt: null })],
      scans: [makeScan({ phase: 'scanning', percent: -10, finishedAt: null })],
      embeds: [],
    });

    expect(summary.aggregatePercent).toBe(50);
  });

  it('counts only active and unread finished toasts in badgeCount when readFinishedKeys is provided', () => {
    const runningJob = makeBatchJob({
      jobId: 'j-run',
      status: 'running',
      percent: 80,
      finishedAt: null,
    });
    const readDone1 = makeBatchJob({
      jobId: 'j-done-1',
      status: 'completed',
      percent: 100,
      finishedAt: '2026-12-18T16:31:00.000Z',
    });
    const readDone2 = makeBatchJob({
      jobId: 'j-done-2',
      status: 'completed',
      percent: 100,
      finishedAt: '2026-12-18T16:29:00.000Z',
    });
    const unreadDone = makeBatchJob({
      jobId: 'j-done-3',
      status: 'completed',
      percent: 100,
      finishedAt: '2026-12-18T16:35:00.000Z',
    });

    const readKeys = new Set(
      getFinishedToastKeys({
        jobs: [runningJob, readDone1, readDone2],
        scans: [],
        embeds: [],
      })
    );

    // Running job is not included in finished keys
    expect(readKeys.size).toBe(2);

    const mixedSummary = getToastTraySummary({
      jobs: [runningJob, readDone1, readDone2, unreadDone],
      scans: [],
      embeds: [],
      readFinishedKeys: readKeys,
    });
    expect(mixedSummary.totalCount).toBe(4);
    expect(mixedSummary.activeCount).toBe(1);
    expect(mixedSummary.finishedCount).toBe(3);
    expect(mixedSummary.unreadFinishedCount).toBe(1);
    expect(mixedSummary.badgeCount).toBe(2);

    // When all finished items are read and nothing is running, badgeCount drops to 0
    const allReadKeys = new Set(
      getFinishedToastKeys({
        jobs: [readDone1, readDone2, unreadDone],
        scans: [],
        embeds: [],
      })
    );
    const allReadSummary = getToastTraySummary({
      jobs: [readDone1, readDone2, unreadDone],
      scans: [],
      embeds: [],
      readFinishedKeys: allReadKeys,
    });
    expect(allReadSummary.totalCount).toBe(3);
    expect(allReadSummary.finishedCount).toBe(3);
    expect(allReadSummary.unreadFinishedCount).toBe(0);
    expect(allReadSummary.badgeCount).toBe(0);
    expect(allReadSummary.hasAny).toBe(true);
  });

  it('produces a new finished key when a subsequent download or upload completes', () => {
    const firstDownload = {
      isRunning: false,
      percent: 100,
      hasFailures: false,
      totalCount: 1,
      completedCount: 1,
      failedCount: 0,
      startedAtMs: 1700000001000,
    };
    const readKeys = new Set(
      getFinishedToastKeys({
        jobs: [],
        scans: [],
        embeds: [],
        downloadSummary: firstDownload,
      })
    );

    expect(
      getToastTraySummary({
        jobs: [],
        scans: [],
        embeds: [],
        downloadSummary: firstDownload,
        readFinishedKeys: readKeys,
      }).badgeCount
    ).toBe(0);

    const secondDownload = {
      ...firstDownload,
      totalCount: 2,
      completedCount: 2,
    };
    expect(
      getToastTraySummary({
        jobs: [],
        scans: [],
        embeds: [],
        downloadSummary: secondDownload,
        readFinishedKeys: readKeys,
      }).badgeCount
    ).toBe(1);
  });
});

describe('toast sorting helpers', () => {
  it('sorts all toast types by startedAt descending (newest first)', () => {
    const olderJob = makeBatchJob({
      jobId: 'job-old',
      startedAt: '2026-04-10T10:00:00.000Z',
    });
    const newestJob = makeBatchJob({
      jobId: 'job-new',
      startedAt: '2026-04-10T10:05:00.000Z',
    });
    const scan = makeScan({
      runId: 'scan-1',
      startedAt: '2026-04-10T10:03:00.000Z',
    });
    const embed = makeEmbed({
      jobId: 'embed-1',
      startedAt: '2026-04-10T10:01:00.000Z',
    });
    const downloadSummary = {
      startedAtMs: Date.parse('2026-04-10T10:04:00.000Z'),
    };
    const uploadSummary = {
      startedAtMs: Date.parse('2026-04-10T10:02:00.000Z'),
    };

    const sorted = getSortedToastItems({
      jobs: [olderJob, newestJob],
      scans: [scan],
      embeds: [embed],
      downloadSummary,
      uploadSummary,
    });

    const ids = sorted.map((item) => {
      switch (item.kind) {
        case 'upload':
          return 'upload';
        case 'download':
          return 'download';
        case 'embed':
          return item.embed.jobId;
        case 'scan':
          return item.scan.runId;
        case 'job':
          return item.job.jobId;
        default:
          return '';
      }
    });

    expect(ids).toEqual(['job-new', 'download', 'scan-1', 'upload', 'embed-1', 'job-old']);
  });

  it('places toasts with missing or invalid startedAt at the bottom and preserves tie order', () => {
    const sameTime = '2026-04-10T12:00:00.000Z';
    const jobA = makeBatchJob({ jobId: 'job-a', startedAt: sameTime });
    const jobB = makeBatchJob({ jobId: 'job-b', startedAt: sameTime });
    const invalidJob = makeBatchJob({ jobId: 'job-invalid', startedAt: 'not-a-date' });
    const nullDownload = { startedAtMs: null };

    const sorted = getSortedToastItems({
      jobs: [invalidJob, jobA, jobB],
      scans: [],
      embeds: [],
      downloadSummary: nullDownload,
      uploadSummary: null,
    });

    const ids = sorted.map((item) => (item.kind === 'job' ? item.job.jobId : item.kind));
    expect(ids).toEqual(['job-a', 'job-b', 'download', 'job-invalid']);
  });

  it('propagates convertTelemetry updates in mergeBatchJobUpdate even when percent is unchanged', () => {
    const existing = makeBatchJob({
      kind: 'convert',
      status: 'running',
      totalBooks: 1,
      completedBooks: 0,
      succeededCount: 0,
      percent: 40,
      stage: 'Encoding Opus chunks (2/8)',
      currentBookId: 'book-1',
      currentBookTitle: 'Beginnings',
      convertTelemetry: {
        format: 'opus',
        bitrate: '48k',
        mono: true,
        isStreamCopy: false,
        originalHandling: 'keep',
        sourceTrackCount: 12,
        chapterCount: 40,
        sourceBytes: 500_000_000,
        totalDurationSec: 58140,
        encodedDurationSec: 20000,
        encodingSpeedX: 38.2,
        outputBytes: 110_000_000,
        phase: 'encoding',
        parallelWorkers: 8,
        totalChunks: 8,
        completedChunks: 2,
        activeWorkers: 8,
      },
    });

    const incoming: BatchJob = {
      ...existing,
      convertTelemetry: {
        ...existing.convertTelemetry!,
        encodedDurationSec: 23292,
        encodingSpeedX: 42.5,
        outputBytes: 140_000_000,
        completedChunks: 3,
      },
    };

    const merged = mergeBatchJobUpdate(existing, incoming);
    expect(merged).not.toBe(existing);
    expect(merged.convertTelemetry?.encodingSpeedX).toBe(42.5);
    expect(merged.convertTelemetry?.completedChunks).toBe(3);

    // Identical telemetry snapshot preserves referential equality
    const sameAgain = mergeBatchJobUpdate(merged, {
      ...merged,
      convertTelemetry: { ...merged.convertTelemetry! },
    });
    expect(sameAgain).toBe(merged);
  });

  it('accepts truncated 25-item live progress updates after a full-results snapshot', () => {
    const fullResults = Array.from({ length: 473 }, (_, i) => ({
      bookId: `book-${i + 1}`,
      title: `Book ${i + 1}`,
      status: 'skipped' as const,
      message: 'Unchanged (4.7★)',
    }));
    const existing = makeBatchJob({
      kind: 'refresh_ratings',
      status: 'running',
      totalBooks: 2490,
      completedBooks: 473,
      succeededCount: 143,
      skippedCount: 330,
      currentBookId: 'book-474',
      currentBookTitle: 'Advent of the Density God',
      percent: 19,
      finishedAt: null,
      results: fullResults,
    });

    const windowedNext = makeBatchJob({
      kind: 'refresh_ratings',
      status: 'running',
      totalBooks: 2490,
      completedBooks: 474,
      succeededCount: 144,
      skippedCount: 330,
      currentBookId: 'book-475',
      currentBookTitle: 'Next Book',
      percent: 19,
      finishedAt: null,
      results: Array.from({ length: 25 }, (_, i) => ({
        bookId: `book-${450 + i}`,
        title: `Book ${450 + i}`,
        status: 'succeeded' as const,
        message: '4.8★ · audible',
      })),
    });

    const merged = mergeBatchJobUpdate(existing, windowedNext);
    expect(merged).toBe(windowedNext);
    expect(merged.completedBooks).toBe(474);
    expect(merged.currentBookTitle).toBe('Next Book');

    // Also accepts a windowed update at the same completedBooks when currentBook advances
    const windowedSameCompleted = makeBatchJob({
      ...existing,
      currentBookId: 'book-475',
      currentBookTitle: 'Slow Next Book',
      results: fullResults.slice(-25),
    });
    expect(mergeBatchJobUpdate(existing, windowedSameCompleted)).toBe(windowedSameCompleted);

    // Still rejects an out-of-order snapshot with fewer results at the same small completedBooks count
    const smallExisting = makeBatchJob({
      kind: 'refresh_ratings',
      status: 'running',
      totalBooks: 10,
      completedBooks: 3,
      succeededCount: 3,
      currentBookId: 'book-4',
      currentBookTitle: 'Book 4',
      percent: 30,
      finishedAt: null,
      results: fullResults.slice(0, 3),
    });
    const smallStale = makeBatchJob({
      ...smallExisting,
      results: fullResults.slice(0, 2),
    });
    expect(mergeBatchJobUpdate(smallExisting, smallStale)).toBe(smallExisting);
  });

  it('transitions paused -> running and paused -> queued on resume while rejecting stale pre-pause snapshots', () => {
    const paused = makeBatchJob({
      jobId: 'convert-1',
      kind: 'convert',
      status: 'paused',
      totalBooks: 34,
      completedBooks: 1,
      succeededCount: 1,
      percent: 3,
      stage: 'Paused',
      finishedAt: null,
      canResume: true,
      canPause: false,
      results: [{ bookId: 'b1', title: 'Book 1', status: 'succeeded', message: 'M4B (Opus 48k)' }],
    });

    const resumedRunning = makeBatchJob({
      ...paused,
      status: 'running',
      stage: 'Preparing tracks & chapters',
      currentBookId: 'b2',
      currentBookTitle: 'Book 2',
      canResume: false,
      canPause: true,
    });
    const mergedRunning = mergeBatchJobUpdate(paused, resumedRunning);
    expect(mergedRunning).toBe(resumedRunning);
    expect(mergedRunning.status).toBe('running');

    const resumedQueued = makeBatchJob({
      ...paused,
      status: 'queued',
      queuePosition: 1,
      stage: 'Waiting for Organize Files',
      canResume: false,
      canPause: true,
    });
    const mergedQueued = mergeBatchJobUpdate(paused, resumedQueued);
    expect(mergedQueued).toBe(resumedQueued);
    expect(mergedQueued.status).toBe('queued');

    // Stale pre-pause pausing snapshot must not regress paused back to pausing
    const stalePausing = makeBatchJob({
      ...paused,
      status: 'pausing',
      stage: 'Encoding Opus audio',
      canResume: false,
    });
    expect(mergeBatchJobUpdate(paused, stalePausing)).toBe(paused);

    // Stale pre-pause running snapshot with lower completedBooks must not regress paused
    const staleRegressedRunning = makeBatchJob({
      ...paused,
      status: 'running',
      completedBooks: 0,
      succeededCount: 0,
      percent: 2,
      canResume: false,
    });
    expect(mergeBatchJobUpdate(paused, staleRegressedRunning)).toBe(paused);
  });

  it('preserves pausing status when merging active updates and prioritizes cancelling over pausing', () => {
    const running = makeBatchJob({
      jobId: 'convert-2',
      kind: 'convert',
      status: 'running',
      totalBooks: 10,
      completedBooks: 1,
      percent: 15,
      stage: 'Encoding Opus audio',
      finishedAt: null,
    });
    const pausing = makeBatchJob({
      ...running,
      status: 'pausing',
      percent: 16,
    });
    const mergedToPausing = mergeBatchJobUpdate(running, pausing);
    expect(mergedToPausing.status).toBe('pausing');

    const inFlightRunningTick = makeBatchJob({
      ...running,
      status: 'running',
      percent: 18,
    });
    const keptPausing = mergeBatchJobUpdate(mergedToPausing, inFlightRunningTick);
    expect(keptPausing.status).toBe('pausing');
    expect(keptPausing.percent).toBe(18);

    const cancelling = makeBatchJob({
      ...keptPausing,
      status: 'cancelling',
    });
    expect(mergeBatchJobUpdate(keptPausing, cancelling).status).toBe('cancelling');
  });

  it('tracks paused jobs separately in tray summary and excludes them from dismissible jobs', () => {
    const pausedJob = makeBatchJob({
      jobId: 'paused-1',
      kind: 'convert',
      status: 'paused',
      totalBooks: 34,
      completedBooks: 1,
      succeededCount: 1,
      percent: 3,
      finishedAt: null,
      canResume: true,
    });
    const finishedJob = makeBatchJob({
      jobId: 'done-1',
      status: 'completed',
      percent: 100,
    });

    const traySummary = getToastTraySummary({
      jobs: [pausedJob, finishedJob],
      scans: [],
      embeds: [],
    });
    expect(traySummary).toEqual({
      totalCount: 2,
      activeCount: 1,
      runningCount: 0,
      queuedCount: 0,
      pausedCount: 1,
      finishedCount: 1,
      unreadFinishedCount: 1,
      badgeCount: 2,
      errorCount: 0,
      aggregatePercent: null,
      hasAny: true,
    });

    const dismissible = getDismissibleToastSummary({
      jobs: [pausedJob, finishedJob],
      scans: [],
      embeds: [],
      canDismissScan: true,
      canDismissEmbed: true,
    });
    expect(dismissible.dismissibleJobIds).toEqual(['done-1']);
    expect(dismissible.dismissibleCount).toBe(1);
    expect(dismissible.hasRunning).toBe(true);
  });
});

describe('isRecycleBatchConsumedByJobs', () => {
  it('returns true once all deleted books are permanently deleted or restored by later recycle jobs', () => {
    const deleteJob = makeBatchJob({
      jobId: 'del-1',
      kind: 'batch_delete',
      status: 'completed',
      totalBooks: 2,
      completedBooks: 2,
      succeededCount: 2,
      recycleBatchId: 'batch-1',
      startedAt: '2026-12-27T10:00:00.000Z',
      finishedAt: '2026-12-27T10:00:02.000Z',
      results: [
        { bookId: 'book-a', title: 'Book A', status: 'succeeded' },
        { bookId: 'book-b', title: 'Book B', status: 'succeeded' },
      ],
    });

    const partialPurge = makeBatchJob({
      jobId: 'purge-1',
      kind: 'recycle_delete',
      status: 'completed',
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 1,
      startedAt: '2026-12-27T10:01:00.000Z',
      finishedAt: '2026-12-27T10:01:02.000Z',
      results: [{ bookId: 'book-a', title: 'Book A', status: 'succeeded' }],
    });

    // Only 1 of 2 books purged — still undoable for the remaining book
    expect(isRecycleBatchConsumedByJobs(deleteJob, [deleteJob, partialPurge])).toBe(false);

    const remainingRestore = makeBatchJob({
      jobId: 'restore-1',
      kind: 'recycle_restore',
      status: 'completed',
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 1,
      startedAt: '2026-12-27T10:02:00.000Z',
      finishedAt: '2026-12-27T10:02:02.000Z',
      results: [{ bookId: 'book-b', title: 'Book B', status: 'succeeded' }],
    });

    // Both books are now gone from the Recycle Bin
    expect(
      isRecycleBatchConsumedByJobs(deleteJob, [deleteJob, partialPurge, remainingRestore])
    ).toBe(true);
  });

  it('ignores earlier or still-running recycle jobs', () => {
    const deleteJob = makeBatchJob({
      jobId: 'del-2',
      kind: 'batch_delete',
      status: 'completed',
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 1,
      recycleBatchId: 'batch-2',
      startedAt: '2026-12-27T10:05:00.000Z',
      finishedAt: '2026-12-27T10:05:02.000Z',
      results: [{ bookId: 'book-a', title: 'Book A', status: 'succeeded' }],
    });

    const earlierPurge = makeBatchJob({
      jobId: 'purge-old',
      kind: 'recycle_delete',
      status: 'completed',
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 1,
      startedAt: '2026-12-27T10:00:00.000Z',
      finishedAt: '2026-12-27T10:00:02.000Z',
      results: [{ bookId: 'book-a', title: 'Book A', status: 'succeeded' }],
    });

    const runningPurge = makeBatchJob({
      jobId: 'purge-running',
      kind: 'recycle_delete',
      status: 'running',
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 1,
      startedAt: '2026-12-27T10:06:00.000Z',
      finishedAt: null,
      results: [{ bookId: 'book-a', title: 'Book A', status: 'succeeded' }],
    });

    expect(isRecycleBatchConsumedByJobs(deleteJob, [deleteJob, earlierPurge, runningPurge])).toBe(
      false
    );
  });
});
