import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from 'bun:test';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { DownloadEntry } from '../src/context/DownloadsContext';
import { useJobToastTracker } from '../src/hooks/useJobToastTracker';
import { activityApi } from '../src/lib/api/activity';
import { batchApi } from '../src/lib/api/batch';
import { booksApi } from '../src/lib/api/books';
import { ApiError } from '../src/lib/api/client';
import { scansApi } from '../src/lib/api/scans';
import * as eventsModule from '../src/lib/events';
import * as queryClientModule from '../src/lib/query-client';
import {
  extractPersistedToastState,
  getPersistedToastsStorageKey,
  loadPersistedToastState,
  savePersistedToastState,
} from '../src/lib/toast-persistence';
import type {
  BatchJob,
  EmbedJob,
  LibrarySummary,
  ScanChangedBook,
  ScanProgress,
  ScanRun,
} from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const EXPECTED_RETURN_KEYS = [
  'scanningLibraryIds',
  'scanningLibraryIdsRef',
  'setScanningLibraryIds',
  'embedJobs',
  'cancellingEmbedBookIds',
  'batchJobs',
  'cancellingBatchJobIds',
  'pausingBatchJobIds',
  'resumingBatchJobIds',
  'retryingBatchJobIds',
  'scanProgressList',
  'scanProgressListRef',
  'setScanProgressList',
  'cancellingScanRunIds',
  'retryingScanRunIds',
  'retryingEmbedJobIds',
  'setCancellingScanRunIds',
  'setDirectCancellingLibraryIds',
  'visibleStandaloneEmbeds',
  'downloadToastSummary',
  'uploadToastSummary',
  'activeScanProgress',
  'quickScanning',
  'cancellingLibraryIds',
  'initialServerJobsHydrated',
  'upsertBatchJob',
  'syncServerBatchJobs',
  'refreshRunningBatchJobs',
  'refreshRunningScans',
  'upsertEmbedJob',
  'dismissEmbedJob',
  'refreshRunningEmbedJobs',
  'handleStartInboxUpload',
  'handleCancelInboxUpload',
  'handleDismissInboxUpload',
  'handleDismissAllToasts',
  'handleLoadScanItems',
  'handleCancelEmbed',
  'handleCancelBatchJob',
  'handlePauseBatchJob',
  'handleResumeBatchJob',
  'handleRetryBatchJob',
  'handleDismissBatchJob',
  'handleRetryScan',
  'handleRetryEmbed',
  'handleDismissScan',
  'handleDismissDownloads',
  'handleScanCompleted',
  'handleScanProgressEvent',
  'handleBatchProgressEvent',
  'handleBatchJobsDismissedEvent',
].sort();

function makeLibrary(overrides: Partial<LibrarySummary> = {}): LibrarySummary {
  return {
    id: 'lib-1',
    name: 'Main Library',
    paths: ['/audiobooks'],
    bookCount: 10,
    isDefault: true,
    isScanning: false,
    ...overrides,
  } as LibrarySummary;
}

function makeBatchJob(overrides: Partial<BatchJob> = {}): BatchJob {
  return {
    jobId: 'job-1',
    kind: 'quick_match',
    status: 'running',
    totalBooks: 2,
    completedBooks: 0,
    succeededCount: 0,
    skippedCount: 0,
    failedCount: 0,
    currentBookId: 'book-1',
    currentBookTitle: 'Book One',
    percent: 25,
    startedAt: '2026-12-20T10:00:00.000Z',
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
    libraryName: 'Main Library',
    phase: 'scanning',
    processedBooks: 1,
    totalBooks: 4,
    booksAdded: 1,
    booksUpdated: 0,
    booksMissing: 0,
    tracksScanned: 1,
    tracksSkipped: 0,
    tracksMoved: 0,
    currentBookTitle: 'Dune',
    percent: 25,
    startedAt: '2026-12-20T10:00:00.000Z',
    finishedAt: null,
    error: null,
    ...overrides,
  };
}

function makeScanRun(overrides: Partial<ScanRun> = {}): ScanRun {
  return {
    id: 'scan-1',
    libraryId: 'lib-1',
    status: 'completed',
    force: false,
    booksAdded: 2,
    booksUpdated: 1,
    booksMissing: 0,
    error: null,
    startedAt: '2026-12-20T10:00:00.000Z',
    finishedAt: '2026-12-20T10:01:00.000Z',
    ...overrides,
  } as ScanRun;
}

function makeEmbed(overrides: Partial<EmbedJob> = {}): EmbedJob {
  return {
    jobId: 'embed-1',
    bookId: 'book-1',
    bookTitle: 'Book One',
    batchJobId: null,
    status: 'running',
    stage: 'preparing',
    currentTrack: 1,
    totalTracks: 2,
    trackFilename: '01.m4b',
    percent: 40,
    startedAt: '2026-12-20T10:00:00.000Z',
    finishedAt: null,
    error: null,
    ...overrides,
  };
}

function makeDownload(overrides: Partial<DownloadEntry> = {}): DownloadEntry {
  return {
    bookId: 'dl-1',
    title: 'Download One',
    author: 'Author One',
    coverUrl: '/api/books/dl-1/cover',
    durationSec: 3600,
    status: 'downloading',
    bytesDownloaded: 500,
    totalBytes: 1000,
    bytesPerSec: 100,
    error: null,
    downloadedAt: null,
    progress: null,
    localCoverObjectUrl: null,
    ...overrides,
  };
}

interface FakeInterval {
  id: number;
  delayMs: number;
  fn: () => void;
  cleared: boolean;
}

interface HarnessOptions {
  userId?: string | null;
  isAdmin?: boolean;
  activeLibraryId?: string | null;
  activeLibrary?: LibrarySummary | null;
  libraries?: LibrarySummary[];
  downloadItems?: DownloadEntry[];
  liveConnected?: boolean;
  onReleasePlayerForBookIds?: (bookIds: string[]) => Promise<void>;
}

function createWrapper() {
  const client = queryClientModule.createAppQueryClient();
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function flushAsync(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('useJobToastTracker', () => {
  let dom: DomTestEnvironment;
  let intervals: FakeInterval[];
  let nextIntervalId: number;
  let nowMs: number;
  let listBatchJobsSpy: ReturnType<typeof spyOn<typeof batchApi, 'listBatchJobs'>>;
  let getBatchJobSpy: ReturnType<typeof spyOn<typeof batchApi, 'getBatchJob'>>;
  let cancelBatchJobSpy: ReturnType<typeof spyOn<typeof batchApi, 'cancelBatchJob'>>;
  let pauseBatchJobSpy: ReturnType<typeof spyOn<typeof batchApi, 'pauseBatchJob'>>;
  let resumeBatchJobSpy: ReturnType<typeof spyOn<typeof batchApi, 'resumeBatchJob'>>;
  let retryBatchJobSpy: ReturnType<typeof spyOn<typeof batchApi, 'retryBatchJob'>>;
  let dismissBatchJobSpy: ReturnType<typeof spyOn<typeof batchApi, 'dismissBatchJob'>>;
  let dismissFinishedBatchJobsSpy: ReturnType<
    typeof spyOn<typeof batchApi, 'dismissFinishedBatchJobs'>
  >;
  let getScanStatusSpy: ReturnType<typeof spyOn<typeof scansApi, 'getScanStatus'>>;
  let getScanRunItemsSpy: ReturnType<typeof spyOn<typeof scansApi, 'getScanRunItems'>>;
  let triggerScanSpy: ReturnType<typeof spyOn<typeof scansApi, 'triggerScan'>>;
  let getEmbedStatusSpy: ReturnType<typeof spyOn<typeof booksApi, 'getEmbedStatus'>>;
  let cancelEmbedSpy: ReturnType<typeof spyOn<typeof booksApi, 'cancelEmbed'>>;
  let startEmbedSpy: ReturnType<typeof spyOn<typeof booksApi, 'startEmbed'>>;
  let reportClientActivitySpy: ReturnType<typeof spyOn<typeof activityApi, 'reportClientActivity'>>;
  let reconnectSpy: ReturnType<typeof spyOn<typeof eventsModule, 'requestServerEventsReconnect'>>;
  let invalidateCatalogSpy: ReturnType<
    typeof spyOn<typeof queryClientModule, 'invalidateCatalogQueries'>
  >;

  beforeAll(() => {
    dom = setupDomEnvironment();
  });

  beforeEach(() => {
    localStorage.clear();
    intervals = [];
    nextIntervalId = 1;
    nowMs = Date.parse('2026-12-20T10:05:00.000Z');
    spyOn(Date, 'now').mockImplementation(() => nowMs);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    spyOn(dom.window, 'setInterval').mockImplementation(((fn: () => void, delay?: number) => {
      const entry: FakeInterval = {
        id: nextIntervalId++,
        delayMs: delay ?? 0,
        fn,
        cleared: false,
      };
      intervals.push(entry);
      return entry.id as unknown as ReturnType<typeof setInterval>;
    }) as typeof dom.window.setInterval);
    spyOn(dom.window, 'clearInterval').mockImplementation(((id: unknown) => {
      const entry = intervals.find((item) => item.id === id);
      if (entry) entry.cleared = true;
    }) as typeof dom.window.clearInterval);

    listBatchJobsSpy = spyOn(batchApi, 'listBatchJobs').mockResolvedValue({
      items: [],
      dismissedJobIds: [],
    });
    getBatchJobSpy = spyOn(batchApi, 'getBatchJob').mockResolvedValue(makeBatchJob());
    cancelBatchJobSpy = spyOn(batchApi, 'cancelBatchJob').mockResolvedValue(
      makeBatchJob({ status: 'cancelled' })
    );
    pauseBatchJobSpy = spyOn(batchApi, 'pauseBatchJob').mockResolvedValue(
      makeBatchJob({ status: 'paused' })
    );
    resumeBatchJobSpy = spyOn(batchApi, 'resumeBatchJob').mockResolvedValue(
      makeBatchJob({ status: 'running' })
    );
    retryBatchJobSpy = spyOn(batchApi, 'retryBatchJob').mockResolvedValue(
      makeBatchJob({ jobId: 'job-retry', status: 'running' })
    );
    dismissBatchJobSpy = spyOn(batchApi, 'dismissBatchJob').mockResolvedValue({
      ok: true,
    } as never);
    dismissFinishedBatchJobsSpy = spyOn(batchApi, 'dismissFinishedBatchJobs').mockResolvedValue({
      ok: true,
    } as never);
    getScanStatusSpy = spyOn(scansApi, 'getScanStatus').mockResolvedValue({
      isRunning: false,
      runningLibraryIds: [],
      latestRun: null,
    } as never);
    getScanRunItemsSpy = spyOn(scansApi, 'getScanRunItems').mockResolvedValue({
      items: [],
    } as never);
    triggerScanSpy = spyOn(scansApi, 'triggerScan').mockResolvedValue({} as never);
    getEmbedStatusSpy = spyOn(booksApi, 'getEmbedStatus').mockResolvedValue({ job: null } as never);
    cancelEmbedSpy = spyOn(booksApi, 'cancelEmbed').mockResolvedValue({
      job: makeEmbed({ status: 'cancelled' }),
    } as never);
    startEmbedSpy = spyOn(booksApi, 'startEmbed').mockResolvedValue(
      makeEmbed({ jobId: 'embed-2', status: 'running' })
    );
    reportClientActivitySpy = spyOn(activityApi, 'reportClientActivity').mockImplementation(
      () => {}
    );
    reconnectSpy = spyOn(eventsModule, 'requestServerEventsReconnect').mockImplementation(() => {});
    invalidateCatalogSpy = spyOn(queryClientModule, 'invalidateCatalogQueries').mockImplementation(
      () => {}
    );
  });

  afterEach(() => {
    cleanup();
    mock.restore();
  });

  afterAll(() => {
    dom.cleanup();
  });

  function renderTracker(options: HarnessOptions = {}) {
    const liveConnectedRef = { current: options.liveConnected ?? true };
    const loadAllCalls: number[] = [];
    const loadLibrariesCalls: number[] = [];
    const refreshInboxCalls: Array<{ force?: boolean } | undefined> = [];
    const inboxCountChanges: Array<number | undefined> = [];
    let refreshKeyBumps = 0;

    const loadAllRef = {
      current: async () => {
        loadAllCalls.push(1);
      },
    };
    const loadLibrariesRef = {
      current: async () => {
        loadLibrariesCalls.push(1);
      },
    };
    const refreshInboxCountRef = {
      current: (opts?: { force?: boolean }) => {
        refreshInboxCalls.push(opts);
      },
    };
    const bumpRefreshKey = () => {
      refreshKeyBumps += 1;
    };
    const onInboxCountChanged = (nextCount?: number) => {
      inboxCountChanges.push(nextCount);
    };

    const hookResult = renderHook(
      (props: {
        userId: string | null;
        isAdmin: boolean;
        activeLibraryId: string | null;
        activeLibrary: LibrarySummary | null;
        libraries: LibrarySummary[];
        downloadItems: DownloadEntry[];
      }) =>
        useJobToastTracker({
          ...props,
          liveConnectedRef,
          loadAllRef,
          loadLibrariesRef,
          refreshInboxCountRef,
          bumpRefreshKey,
          onInboxCountChanged,
          onReleasePlayerForBookIds: options.onReleasePlayerForBookIds,
        }),
      {
        wrapper: createWrapper(),
        initialProps: {
          userId: options.userId !== undefined ? options.userId : 'user-1',
          isAdmin: options.isAdmin ?? true,
          activeLibraryId: options.activeLibraryId ?? 'lib-1',
          activeLibrary: options.activeLibrary ?? makeLibrary(),
          libraries: options.libraries ?? [makeLibrary()],
          downloadItems: options.downloadItems ?? [],
        },
      }
    );

    return {
      ...hookResult,
      liveConnectedRef,
      loadAllCalls,
      loadLibrariesCalls,
      refreshInboxCalls,
      inboxCountChanges,
      getRefreshKeyBumps: () => refreshKeyBumps,
    };
  }

  it('exposes the exact return shape and marks unauthenticated users hydrated immediately', () => {
    const { result } = renderTracker({ userId: null });
    expect(Object.keys(result.current).sort()).toEqual(EXPECTED_RETURN_KEYS);
    expect(result.current.initialServerJobsHydrated).toBe(true);
    expect(listBatchJobsSpy).not.toHaveBeenCalled();
  });

  it('hydrates batch jobs on mount, respects dismissed IDs, and marks missing running jobs failed after 2 polls', async () => {
    const staleRunning = makeBatchJob({
      jobId: 'job-missing',
      startedAt: new Date(nowMs - 10_000).toISOString(),
    });
    const dismissedFinished = makeBatchJob({
      jobId: 'job-dismissed',
      status: 'completed',
      finishedAt: new Date(nowMs - 5_000).toISOString(),
    });
    const activeJob = makeBatchJob({
      jobId: 'job-active',
      status: 'running',
      startedAt: new Date(nowMs - 2_000).toISOString(),
    });

    savePersistedToastState(
      'user-1',
      extractPersistedToastState({
        batchJobs: [dismissedFinished],
        dismissedBatchJobIds: ['job-old-dismissed'],
        scans: [],
        embeds: [],
        trackedDownloadIds: [],
        downloadSummary: null,
        uploadSummary: null,
      })
    );

    listBatchJobsSpy.mockResolvedValueOnce({
      items: [activeJob, dismissedFinished],
      dismissedJobIds: ['job-dismissed'],
    });

    const { result } = renderTracker({ userId: 'user-1' });
    await act(async () => {
      await flushAsync();
    });

    expect(result.current.initialServerJobsHydrated).toBe(true);
    expect(result.current.batchJobs.map((j) => j.jobId)).toEqual(['job-active']);

    // Track a stale running server job and simulate two consecutive polls omitting it
    act(() => {
      result.current.upsertBatchJob(staleRunning);
    });
    listBatchJobsSpy.mockResolvedValue({ items: [activeJob], dismissedJobIds: [] });

    await act(async () => {
      result.current.syncServerBatchJobs();
      await flushAsync();
    });
    expect(result.current.batchJobs.find((j) => j.jobId === 'job-missing')?.status).toBe('running');

    await act(async () => {
      result.current.syncServerBatchJobs();
      await flushAsync();
    });
    const marked = result.current.batchJobs.find((j) => j.jobId === 'job-missing');
    expect(marked?.status).toBe('failed');
    expect(marked?.error).toContain('Server restarted or lost track');
  });

  it('upserts batch jobs, caps at 20 prioritizing running/paused, reconnects SSE, and refreshes catalog on finish', async () => {
    const tracker = renderTracker({ liveConnected: false });
    await act(async () => {
      await flushAsync();
    });

    act(() => {
      tracker.result.current.upsertBatchJob(makeBatchJob({ jobId: 'client-1', status: 'running' }));
    });
    expect(reconnectSpy).not.toHaveBeenCalled();

    act(() => {
      tracker.result.current.upsertBatchJob(
        makeBatchJob({ jobId: 'srv-import', kind: 'import', status: 'running', percent: 30 })
      );
    });
    expect(reconnectSpy).toHaveBeenCalledTimes(1);

    // Lower percent while running should not regress
    act(() => {
      tracker.result.current.upsertBatchJob(
        makeBatchJob({ jobId: 'srv-import', kind: 'import', status: 'running', percent: 10 })
      );
    });
    expect(tracker.result.current.batchJobs.find((j) => j.jobId === 'srv-import')?.percent).toBe(
      30
    );

    // Transition running -> completed refreshes library and inbox count
    act(() => {
      tracker.result.current.upsertBatchJob(
        makeBatchJob({
          jobId: 'srv-import',
          kind: 'import',
          status: 'completed',
          percent: 100,
          completedBooks: 2,
          succeededCount: 2,
          finishedAt: new Date(nowMs).toISOString(),
        })
      );
    });
    expect(invalidateCatalogSpy).toHaveBeenCalledWith({ includeLibraries: true });
    expect(tracker.loadLibrariesCalls).toHaveLength(1);
    expect(tracker.loadAllCalls).toHaveLength(1);
    expect(tracker.getRefreshKeyBumps()).toBe(1);
    expect(tracker.refreshInboxCalls).toEqual([{ force: true }]);

    // Cap at 20 preserving running/paused jobs
    act(() => {
      for (let i = 0; i < 20; i++) {
        tracker.result.current.upsertBatchJob(
          makeBatchJob({
            jobId: `done-${i}`,
            status: 'completed',
            finishedAt: new Date(nowMs + i).toISOString(),
          })
        );
      }
      tracker.result.current.upsertBatchJob(makeBatchJob({ jobId: 'paused-1', status: 'paused' }));
      tracker.result.current.upsertBatchJob(
        makeBatchJob({ jobId: 'running-1', status: 'running' })
      );
    });
    expect(tracker.result.current.batchJobs).toHaveLength(20);
    expect(tracker.result.current.batchJobs.some((j) => j.jobId === 'paused-1')).toBe(true);
    expect(tracker.result.current.batchJobs.some((j) => j.jobId === 'running-1')).toBe(true);
  });

  it('handles batch cancel/pause/resume/retry (including player release and 409 refresh) and dismiss events', async () => {
    const releasedBookIds: string[][] = [];
    const tracker = renderTracker({
      onReleasePlayerForBookIds: async (ids) => {
        releasedBookIds.push(ids);
      },
    });
    await act(async () => {
      await flushAsync();
    });

    const convertJob = makeBatchJob({
      jobId: 'job-convert',
      kind: 'convert',
      status: 'failed',
      currentBookId: 'book-curr',
      results: [{ bookId: 'book-res', title: 'Res Book', status: 'failed', message: 'Boom' }],
    });
    act(() => {
      tracker.result.current.upsertBatchJob(convertJob);
      tracker.result.current.upsertBatchJob(
        makeBatchJob({ jobId: 'job-ctl', kind: 'quick_match', status: 'running' })
      );
    });

    cancelBatchJobSpy.mockResolvedValueOnce(
      makeBatchJob({ jobId: 'job-ctl', status: 'cancelled', succeededCount: 1 })
    );
    await act(async () => {
      await tracker.result.current.handleCancelBatchJob('job-ctl');
    });
    expect(tracker.loadAllCalls.length).toBeGreaterThanOrEqual(1);

    pauseBatchJobSpy.mockRejectedValueOnce(new ApiError(409, 'Conflict'));
    getBatchJobSpy.mockResolvedValueOnce(makeBatchJob({ jobId: 'job-ctl', status: 'paused' }));
    await act(async () => {
      await tracker.result.current.handlePauseBatchJob('job-ctl');
      await flushAsync();
    });
    expect(getBatchJobSpy).toHaveBeenCalledWith('job-ctl');

    resumeBatchJobSpy.mockResolvedValueOnce(makeBatchJob({ jobId: 'job-ctl', status: 'running' }));
    await act(async () => {
      await tracker.result.current.handleResumeBatchJob('job-ctl');
    });
    expect(tracker.result.current.batchJobs.find((j) => j.jobId === 'job-ctl')?.status).toBe(
      'running'
    );

    retryBatchJobSpy.mockResolvedValueOnce(
      makeBatchJob({ jobId: 'job-convert-retry', kind: 'convert', status: 'running' })
    );
    await act(async () => {
      await tracker.result.current.handleRetryBatchJob('job-convert');
    });
    expect(releasedBookIds).toEqual([['book-curr', 'book-res']]);
    expect(tracker.result.current.batchJobs.some((j) => j.jobId === 'job-convert')).toBe(false);
    expect(tracker.result.current.batchJobs.some((j) => j.jobId === 'job-convert-retry')).toBe(
      true
    );

    act(() => {
      tracker.result.current.handleDismissBatchJob('job-ctl');
    });
    expect(dismissBatchJobSpy).toHaveBeenCalledWith('job-ctl');

    act(() => {
      tracker.result.current.upsertBatchJob(
        makeBatchJob({ jobId: 'job-ext-done', status: 'completed' })
      );
      tracker.result.current.upsertBatchJob(
        makeBatchJob({ jobId: 'job-ext-run', status: 'running' })
      );
      tracker.result.current.handleBatchJobsDismissedEvent(['job-ext-done', 'job-ext-run']);
    });
    expect(tracker.result.current.batchJobs.some((j) => j.jobId === 'job-ext-done')).toBe(false);
    expect(tracker.result.current.batchJobs.some((j) => j.jobId === 'job-ext-run')).toBe(true);
  });

  it('tracks scan SSE events, derived scan state, scan item loading, retry, dismiss, and stale poll recovery', async () => {
    const tracker = renderTracker();
    await act(async () => {
      await flushAsync();
    });

    const changedBooks: ScanChangedBook[] = [
      {
        bookId: 'b1',
        libraryId: 'lib-1',
        title: 'Dune',
        author: 'Frank Herbert',
        action: 'added',
        reasons: ['new'],
      },
    ];

    act(() => {
      tracker.result.current.handleScanProgressEvent(
        makeScan({ runId: 'scan-1', changedBooks, changedBooksTruncated: true })
      );
    });
    expect(tracker.result.current.quickScanning).toBe(true);
    expect(tracker.result.current.scanningLibraryIds.has('lib-1')).toBe(true);
    expect(tracker.result.current.activeScanProgress?.runId).toBe('scan-1');

    // Follow-up progress event without changedBooks preserves existing changedBooks
    act(() => {
      tracker.result.current.handleScanProgressEvent(
        makeScan({ runId: 'scan-1', phase: 'cancelling', percent: 60 })
      );
    });
    expect(tracker.result.current.scanProgressList[0]?.changedBooks).toEqual(changedBooks);
    expect(tracker.result.current.cancellingLibraryIds.has('lib-1')).toBe(true);

    // Load full scan items
    getScanRunItemsSpy.mockResolvedValueOnce({ items: changedBooks } as never);
    await act(async () => {
      const items = await tracker.result.current.handleLoadScanItems('scan-1');
      expect(items).toEqual(changedBooks);
    });
    expect(tracker.result.current.scanProgressList[0]?.changedBooksTruncated).toBe(false);

    // Stale scan poll ignores transient fetch errors, then resolves completed run
    getScanStatusSpy
      .mockResolvedValueOnce({ isRunning: false, runningLibraryIds: [], latestRun: null } as never)
      .mockRejectedValueOnce(new Error('502 Bad Gateway'));
    await act(async () => {
      tracker.result.current.refreshRunningScans();
      await flushAsync();
    });
    expect(tracker.result.current.scanProgressList[0]?.phase).toBe('cancelling');

    getScanStatusSpy
      .mockResolvedValueOnce({ isRunning: false, runningLibraryIds: [], latestRun: null } as never)
      .mockResolvedValueOnce({
        isRunning: false,
        runningLibraryIds: [],
        latestRun: makeScanRun({ id: 'scan-1', status: 'completed', booksAdded: 3 }),
      } as never);
    await act(async () => {
      tracker.result.current.refreshRunningScans();
      await flushAsync();
    });
    expect(tracker.result.current.scanProgressList[0]?.phase).toBe('completed');
    expect(tracker.result.current.scanProgressList[0]?.percent).toBe(100);
    expect(tracker.result.current.scanProgressList[0]?.booksAdded).toBe(3);
    expect(invalidateCatalogSpy).toHaveBeenCalledWith({ includeLibraries: true });

    // Retry scan triggers triggerScan and removes old entry
    await act(async () => {
      await tracker.result.current.handleRetryScan(
        makeScan({ runId: 'scan-1', phase: 'failed', force: true })
      );
    });
    expect(triggerScanSpy).toHaveBeenCalledWith(true, 'lib-1', true);
    expect(tracker.result.current.scanProgressList).toEqual([]);

    // handleScanCompleted caps list at 5 and handleDismissScan removes one
    act(() => {
      for (let i = 0; i < 6; i++) {
        tracker.result.current.handleScanCompleted(
          makeScan({ runId: `done-scan-${i}`, phase: 'completed' })
        );
      }
    });
    expect(tracker.result.current.scanProgressList).toHaveLength(5);
    act(() => {
      tracker.result.current.handleDismissScan('done-scan-5');
    });
    expect(tracker.result.current.scanProgressList).toHaveLength(4);
  });

  it('tracks embed jobs, prevents regressions, handles cancel/retry, and filters visibleStandaloneEmbeds', async () => {
    const released: string[][] = [];
    const tracker = renderTracker({
      onReleasePlayerForBookIds: async (ids) => {
        released.push(ids);
      },
    });
    await act(async () => {
      await flushAsync();
    });

    act(() => {
      tracker.result.current.upsertEmbedJob(makeEmbed({ jobId: 'e1', bookId: 'b1', percent: 50 }));
      tracker.result.current.upsertEmbedJob(
        makeEmbed({ jobId: 'e-batch', bookId: 'b2', batchJobId: 'job-1', status: 'running' })
      );
    });
    expect(tracker.result.current.visibleStandaloneEmbeds.map((e) => e.jobId)).toEqual(['e1']);

    // Lower percent while running is ignored
    act(() => {
      tracker.result.current.upsertEmbedJob(makeEmbed({ jobId: 'e1', bookId: 'b1', percent: 20 }));
    });
    expect(tracker.result.current.embedJobs.b1?.percent).toBe(50);

    // Completing invalidates that book's catalog cache and ignores later running regression
    act(() => {
      tracker.result.current.upsertEmbedJob(
        makeEmbed({ jobId: 'e1', bookId: 'b1', status: 'completed', percent: 100 })
      );
    });
    expect(invalidateCatalogSpy).toHaveBeenCalledWith({ bookId: 'b1', includeLibraries: true });
    act(() => {
      tracker.result.current.upsertEmbedJob(
        makeEmbed({ jobId: 'e1', bookId: 'b1', status: 'running', percent: 60 })
      );
    });
    expect(tracker.result.current.embedJobs.b1?.status).toBe('completed');

    // Retry releases player audio handles, starts new embed, dismisses old one
    startEmbedSpy.mockResolvedValueOnce(
      makeEmbed({ jobId: 'e1-retry', bookId: 'b1', status: 'running', percent: 0 })
    );
    await act(async () => {
      await tracker.result.current.handleRetryEmbed(
        makeEmbed({ jobId: 'e1', bookId: 'b1', status: 'failed' })
      );
    });
    expect(released).toEqual([['b1']]);
    expect(tracker.result.current.visibleStandaloneEmbeds.map((e) => e.jobId)).toEqual([
      'e1-retry',
    ]);

    // Cancel clears cancelling flag on error
    cancelEmbedSpy.mockRejectedValueOnce(new Error('network'));
    await act(async () => {
      await tracker.result.current.handleCancelEmbed('b1');
    });
    expect(tracker.result.current.cancellingEmbedBookIds.has('b1')).toBe(false);

    // Dismiss hides embed
    act(() => {
      tracker.result.current.dismissEmbedJob('e1-retry');
    });
    expect(tracker.result.current.visibleStandaloneEmbeds).toEqual([]);
  });

  it('skips polling while SSE is fresh, polls when stale/disconnected, and clears intervals on unmount', async () => {
    const tracker = renderTracker({ liveConnected: true });
    await act(async () => {
      await flushAsync();
    });

    act(() => {
      tracker.result.current.handleBatchProgressEvent(
        makeBatchJob({ jobId: 'job-poll', status: 'running' })
      );
      tracker.result.current.handleScanProgressEvent(
        makeScan({ runId: 'scan-poll', phase: 'scanning' })
      );
      tracker.result.current.upsertEmbedJob(
        makeEmbed({ jobId: 'embed-poll', bookId: 'book-poll', status: 'running' })
      );
    });

    const batchInterval = intervals.find((i) => i.delayMs === 3000 && !i.cleared);
    const scanInterval = intervals.find((i) => i.delayMs === 4000 && !i.cleared);
    const embedIntervals = intervals.filter((i) => i.delayMs === 3000 && !i.cleared);
    expect(batchInterval).toBeTruthy();
    expect(scanInterval).toBeTruthy();
    expect(embedIntervals).toHaveLength(2);

    listBatchJobsSpy.mockClear();
    getScanStatusSpy.mockClear();
    getEmbedStatusSpy.mockClear();

    // SSE is fresh (<12s) -> all three poll callbacks skip network calls
    await act(async () => {
      for (const entry of embedIntervals) entry.fn();
      scanInterval!.fn();
      await flushAsync();
    });
    expect(listBatchJobsSpy).not.toHaveBeenCalled();
    expect(getScanStatusSpy).not.toHaveBeenCalled();
    expect(getEmbedStatusSpy).not.toHaveBeenCalled();

    // Advance clock past 12s -> all three poll callbacks execute
    getScanStatusSpy.mockResolvedValueOnce({
      isRunning: true,
      runningLibraryIds: ['lib-1'],
      latestRun: null,
    } as never);
    nowMs += 15_000;
    await act(async () => {
      for (const entry of embedIntervals) entry.fn();
      scanInterval!.fn();
      await flushAsync();
    });
    expect(listBatchJobsSpy).toHaveBeenCalledTimes(1);
    expect(getScanStatusSpy).toHaveBeenCalledTimes(1);
    expect(getEmbedStatusSpy).toHaveBeenCalledWith('book-poll');

    // Unmount clears every registered interval
    tracker.unmount();
    expect(intervals.every((i) => i.cleared)).toBe(true);
  });

  it('tracks downloads, reports finished activity, dismisses finished toasts only, and isolates persistence per user', async () => {
    const tracker = renderTracker({
      userId: 'user-1',
      downloadItems: [makeDownload({ bookId: 'dl-1', status: 'downloading' })],
    });
    await act(async () => {
      await flushAsync();
    });

    expect(tracker.result.current.downloadToastSummary?.isRunning).toBe(true);

    // Download completes -> activity reported
    tracker.rerender({
      userId: 'user-1',
      isAdmin: true,
      activeLibraryId: 'lib-1',
      activeLibrary: makeLibrary(),
      libraries: [makeLibrary()],
      downloadItems: [
        makeDownload({
          bookId: 'dl-1',
          status: 'downloaded',
          bytesDownloaded: 1000,
          downloadedAt: new Date(nowMs).toISOString(),
        }),
      ],
    });
    expect(tracker.result.current.downloadToastSummary?.isRunning).toBe(false);
    expect(reportClientActivitySpy).toHaveBeenCalledTimes(1);
    expect(reportClientActivitySpy.mock.calls[0]?.[0]).toMatchObject({
      kind: 'download',
      status: 'completed',
      bookId: 'dl-1',
    });

    // Add mix of running & finished items, then dismiss all
    act(() => {
      tracker.result.current.upsertBatchJob(
        makeBatchJob({ jobId: 'job-done', status: 'completed' })
      );
      tracker.result.current.upsertBatchJob(makeBatchJob({ jobId: 'job-run', status: 'running' }));
      tracker.result.current.handleScanProgressEvent(
        makeScan({ runId: 'scan-done', phase: 'completed' })
      );
      tracker.result.current.handleScanProgressEvent(
        makeScan({ runId: 'scan-run', phase: 'scanning' })
      );
      tracker.result.current.upsertEmbedJob(
        makeEmbed({ jobId: 'embed-done', bookId: 'eb-1', status: 'completed' })
      );
      tracker.result.current.upsertEmbedJob(
        makeEmbed({ jobId: 'embed-run', bookId: 'eb-2', status: 'running' })
      );
    });

    // Finished state persists under user-1
    expect(loadPersistedToastState('user-1').batchJobs.map((j) => j.jobId)).toEqual(['job-done']);

    act(() => {
      tracker.result.current.handleDismissAllToasts();
    });
    expect(dismissFinishedBatchJobsSpy).toHaveBeenCalledWith(['job-done']);
    expect(tracker.result.current.batchJobs.map((j) => j.jobId)).toEqual(['job-run']);
    expect(tracker.result.current.scanProgressList.map((s) => s.runId)).toEqual(['scan-run']);
    expect(tracker.result.current.visibleStandaloneEmbeds.map((e) => e.jobId)).toEqual([
      'embed-run',
    ]);
    expect(tracker.result.current.downloadToastSummary).toBeNull();

    // Switching userId loads user-2 persisted state without leaking user-1 state into user-2
    savePersistedToastState(
      'user-2',
      extractPersistedToastState({
        batchJobs: [makeBatchJob({ jobId: 'u2-job', status: 'completed' })],
        scans: [],
        embeds: [],
        trackedDownloadIds: [],
        downloadSummary: null,
        uploadSummary: null,
      })
    );
    tracker.rerender({
      userId: 'user-2',
      isAdmin: true,
      activeLibraryId: 'lib-1',
      activeLibrary: makeLibrary(),
      libraries: [makeLibrary()],
      downloadItems: [],
    });
    await act(async () => {
      await flushAsync();
    });
    expect(tracker.result.current.batchJobs.map((j) => j.jobId)).toEqual(['u2-job']);
    expect(localStorage.getItem(getPersistedToastsStorageKey('user-2'))).toContain('u2-job');
  });
});
