import { describe, expect, it } from 'bun:test';
import type { DownloadEntry } from '../src/context/DownloadsContext';
import { buildDownloadToastSummary } from '../src/lib/download-toast';
import {
  extractPersistedToastState,
  getPersistedToastsStorageKey,
  getReadTaskKeysStorageKey,
  loadPersistedToastState,
  loadReadTaskKeys,
  savePersistedToastState,
  saveReadTaskKeys,
  type ToastStorageLike,
} from '../src/lib/toast-persistence';
import { buildUploadToastSummary, type InboxUploadFileEntry } from '../src/lib/upload-toast';
import type { BatchJob, EmbedJob, ScanChangedBook, ScanProgress } from '../src/types/api';

function createMemoryStorage(options?: { failFirstSetItem?: boolean }): ToastStorageLike & {
  store: Map<string, string>;
  setItemCalls: number;
} {
  const store = new Map<string, string>();
  let setItemCalls = 0;
  return {
    store,
    get setItemCalls() {
      return setItemCalls;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      setItemCalls += 1;
      if (options?.failFirstSetItem && setItemCalls === 1) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

function makeBatchJob(overrides: Partial<BatchJob> = {}): BatchJob {
  return {
    jobId: 'job-1',
    kind: 'quick_match',
    status: 'completed',
    totalBooks: 2,
    completedBooks: 2,
    succeededCount: 2,
    skippedCount: 0,
    failedCount: 0,
    currentBookId: null,
    currentBookTitle: null,
    percent: 100,
    startedAt: '2026-12-07T10:00:00.000Z',
    finishedAt: '2026-12-07T10:01:00.000Z',
    results: [
      { bookId: 'b1', title: 'Book One', status: 'succeeded', message: 'Matched' },
      { bookId: 'b2', title: 'Book Two', status: 'succeeded', message: 'Matched' },
    ],
    error: null,
    ...overrides,
  };
}

function makeScan(overrides: Partial<ScanProgress> = {}): ScanProgress {
  return {
    runId: 'scan-1',
    libraryId: 'lib-1',
    libraryName: 'Main Library',
    phase: 'completed',
    processedBooks: 10,
    totalBooks: 10,
    booksAdded: 1,
    booksUpdated: 0,
    booksMissing: 0,
    tracksScanned: 10,
    tracksSkipped: 0,
    tracksMoved: 0,
    currentBookTitle: null,
    percent: 100,
    startedAt: '2026-12-07T10:00:00.000Z',
    finishedAt: '2026-12-07T10:01:00.000Z',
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
    startedAt: '2026-12-07T10:00:00.000Z',
    finishedAt: '2026-12-07T10:01:00.000Z',
    error: null,
    ...overrides,
  };
}

function makeDownloadEntry(overrides: Partial<DownloadEntry> = {}): DownloadEntry {
  return {
    bookId: 'book-1',
    title: 'Downloaded Book',
    author: 'Author Name',
    coverUrl: '/api/books/book-1/cover',
    durationSec: 3600,
    status: 'downloaded',
    bytesDownloaded: 1024,
    totalBytes: 1024,
    bytesPerSec: 512,
    error: null,
    downloadedAt: '2026-12-07T10:01:00.000Z',
    progress: null,
    localCoverObjectUrl: 'blob:http://localhost/cover-1',
    ...overrides,
  };
}

function makeUploadEntry(overrides: Partial<InboxUploadFileEntry> = {}): InboxUploadFileEntry {
  return {
    id: 'up-1',
    filename: 'book.m4b',
    relativePath: 'book.m4b',
    totalBytes: 2048,
    bytesUploaded: 2048,
    bytesPerSec: 1024,
    status: 'uploaded',
    error: null,
    ...overrides,
  };
}

describe('toast-persistence', () => {
  it('extracts only finished toasts and omits running toasts across all 5 categories', () => {
    const downloadDone = makeDownloadEntry({ bookId: 'd-done', status: 'downloaded' });
    const downloadFailed = makeDownloadEntry({
      bookId: 'd-fail',
      status: 'failed',
      error: 'Network error',
    });
    const downloadSummary = buildDownloadToastSummary(
      ['d-done', 'd-fail'],
      {
        'd-done': downloadDone,
        'd-fail': downloadFailed,
      },
      1700000005000
    );

    const uploadDone = makeUploadEntry({ id: 'u-1', status: 'uploaded' });
    const uploadSummary = buildUploadToastSummary([uploadDone], 1700000000000);

    const extracted = extractPersistedToastState({
      batchJobs: [
        makeBatchJob({ jobId: 'job-running', status: 'running' }),
        makeBatchJob({ jobId: 'job-cancelling', status: 'cancelling' }),
        makeBatchJob({ jobId: 'job-done', status: 'completed' }),
        makeBatchJob({ jobId: 'job-failed', status: 'failed', error: 'Boom' }),
        makeBatchJob({ jobId: 'job-cancelled', status: 'cancelled' }),
      ],
      scans: [
        makeScan({ runId: 'scan-running', phase: 'scanning' }),
        makeScan({ runId: 'scan-done', phase: 'completed' }),
        makeScan({ runId: 'scan-failed', phase: 'failed', error: 'Disk full' }),
      ],
      embeds: [
        makeEmbed({ jobId: 'embed-running', status: 'running' }),
        makeEmbed({ jobId: 'embed-batch', batchJobId: 'job-done', status: 'completed' }),
        makeEmbed({ jobId: 'embed-done', status: 'completed' }),
      ],
      trackedDownloadIds: ['d-done', 'd-fail'],
      downloadSummary,
      uploadSummary,
    });

    expect(extracted.batchJobs.map((j) => j.jobId)).toEqual([
      'job-done',
      'job-failed',
      'job-cancelled',
    ]);
    expect(extracted.scans.map((s) => s.runId)).toEqual(['scan-done', 'scan-failed']);
    expect(extracted.embeds.map((e) => e.jobId)).toEqual(['embed-done']);
    expect(extracted.downloads?.trackedIds).toEqual(['d-done', 'd-fail']);
    expect(extracted.downloads?.startedAtMs).toBe(1700000005000);
    expect(extracted.downloads?.items[0]?.localCoverObjectUrl).toBeNull();
    expect(extracted.downloads?.items[0]?.bytesPerSec).toBeNull();
    expect(extracted.upload?.items).toHaveLength(1);
    expect(extracted.upload?.items[0]?.bytesPerSec).toBeNull();
    expect(extracted.upload?.startedAtMs).toBe(1700000000000);
  });

  it('does not persist downloads or uploads while they are still running', () => {
    const activeDownload = makeDownloadEntry({ bookId: 'd-run', status: 'downloading' });
    const downloadSummary = buildDownloadToastSummary(['d-run'], { 'd-run': activeDownload });
    const activeUpload = makeUploadEntry({ id: 'u-run', status: 'uploading' });
    const uploadSummary = buildUploadToastSummary([activeUpload], 1700000000000);

    const extracted = extractPersistedToastState({
      batchJobs: [],
      scans: [],
      embeds: [],
      trackedDownloadIds: ['d-run'],
      downloadSummary,
      uploadSummary,
    });

    expect(extracted.downloads).toBeNull();
    expect(extracted.upload).toBeNull();
  });

  it('round-trips persisted state per user and removes storage key when empty', () => {
    const storage = createMemoryStorage();
    const dlEntry = makeDownloadEntry({ bookId: 'dl-a', status: 'downloaded' });
    const dlSummary = buildDownloadToastSummary(['dl-a'], { 'dl-a': dlEntry }, 1700000009000);
    const state = extractPersistedToastState({
      batchJobs: [makeBatchJob({ jobId: 'job-a' })],
      scans: [makeScan({ runId: 'scan-a' })],
      embeds: [makeEmbed({ jobId: 'embed-a' })],
      trackedDownloadIds: ['dl-a'],
      downloadSummary: dlSummary,
      uploadSummary: null,
    });

    savePersistedToastState('user-1', state, storage);
    expect(storage.store.has(getPersistedToastsStorageKey('user-1'))).toBe(true);
    expect(storage.store.has(getPersistedToastsStorageKey('user-2'))).toBe(false);

    const loadedUser1 = loadPersistedToastState('user-1', storage);
    expect(loadedUser1.batchJobs.map((j) => j.jobId)).toEqual(['job-a']);
    expect(loadedUser1.scans.map((s) => s.runId)).toEqual(['scan-a']);
    expect(loadedUser1.embeds.map((e) => e.jobId)).toEqual(['embed-a']);
    expect(loadedUser1.downloads?.startedAtMs).toBe(1700000009000);

    const loadedUser2 = loadPersistedToastState('user-2', storage);
    expect(loadedUser2.batchJobs).toEqual([]);
    expect(loadedUser2.scans).toEqual([]);
    expect(loadedUser2.embeds).toEqual([]);

    // Clearing all toasts removes the key from storage
    savePersistedToastState(
      'user-1',
      extractPersistedToastState({
        batchJobs: [],
        scans: [],
        embeds: [],
        trackedDownloadIds: [],
        downloadSummary: null,
        uploadSummary: null,
      }),
      storage
    );
    expect(storage.store.has(getPersistedToastsStorageKey('user-1'))).toBe(false);
  });

  it('trims oversized scan changedBooks and compacts on QuotaExceededError', () => {
    const manyChanges: ScanChangedBook[] = Array.from({ length: 80 }, (_, idx) => ({
      bookId: `book-${idx}`,
      libraryId: 'lib-1',
      title: `Book ${idx}`,
      author: null,
      action: 'added',
      reasons: ['new'],
    }));
    const state = extractPersistedToastState({
      batchJobs: [makeBatchJob({ jobId: 'job-big' })],
      scans: [
        makeScan({
          runId: 'scan-big',
          booksAdded: 80,
          changedBooks: manyChanges,
          changedBooksTruncated: false,
        }),
      ],
      embeds: [],
      trackedDownloadIds: [],
      downloadSummary: null,
      uploadSummary: null,
    });

    expect(state.scans[0]?.changedBooks).toHaveLength(50);
    expect(state.scans[0]?.changedBooksTruncated).toBe(true);

    const storage = createMemoryStorage({ failFirstSetItem: true });
    savePersistedToastState('user-1', state, storage);
    expect(storage.setItemCalls).toBe(2);

    const loaded = loadPersistedToastState('user-1', storage);
    expect(loaded.batchJobs[0]?.jobId).toBe('job-big');
    expect(loaded.batchJobs[0]?.results).toEqual([]);
    expect(loaded.scans[0]?.runId).toBe('scan-big');
    expect(loaded.scans[0]?.changedBooks).toBeUndefined();
    expect(loaded.scans[0]?.changedBooksTruncated).toBe(true);
  });

  it('recovers cleanly from corrupt JSON or wrong schema version', () => {
    const storage = createMemoryStorage();
    const key = getPersistedToastsStorageKey('user-1');

    storage.setItem(key, '{invalid json');
    expect(loadPersistedToastState('user-1', storage).batchJobs).toEqual([]);

    storage.setItem(key, JSON.stringify({ version: 99, batchJobs: [makeBatchJob()] }));
    expect(loadPersistedToastState('user-1', storage).batchJobs).toEqual([]);
  });

  it('persists, deduplicates, and caps dismissedBatchJobIds while staying backward-compatible with v1 payloads', () => {
    const storage = createMemoryStorage();
    const key = getPersistedToastsStorageKey('user-1');

    // Legacy v1 payload without dismissedBatchJobIds loads cleanly
    storage.setItem(
      key,
      JSON.stringify({
        version: 1,
        batchJobs: [makeBatchJob()],
        scans: [],
        embeds: [],
        downloads: null,
        upload: null,
      })
    );
    expect(loadPersistedToastState('user-1', storage).dismissedBatchJobIds).toEqual([]);

    // Deduplicates and caps to 100 most recent IDs
    const ids = Array.from({ length: 120 }, (_, i) => `job-${i}`);
    ids.push('job-119');
    const extracted = extractPersistedToastState({
      batchJobs: [],
      dismissedBatchJobIds: ids,
      scans: [],
      embeds: [],
      trackedDownloadIds: [],
      downloadSummary: null,
      uploadSummary: null,
    });
    expect(extracted.dismissedBatchJobIds?.length).toBe(100);
    expect(extracted.dismissedBatchJobIds?.[0]).toBe('job-20');
    expect(extracted.dismissedBatchJobIds?.[99]).toBe('job-119');

    savePersistedToastState('user-1', extracted, storage);
    const loaded = loadPersistedToastState('user-1', storage);
    expect(loaded.dismissedBatchJobIds?.length).toBe(100);
    expect(loaded.dismissedBatchJobIds?.[0]).toBe('job-20');
    expect(loaded.dismissedBatchJobIds?.[99]).toBe('job-119');
  });

  it('round-trips and caps read task keys per user', () => {
    const storage = createMemoryStorage();
    const keys = new Set(Array.from({ length: 115 }, (_, i) => `batch:job-${i}:completed:`));

    saveReadTaskKeys('user-1', keys, storage);
    expect(storage.store.has(getReadTaskKeysStorageKey('user-1'))).toBe(true);
    expect(storage.store.has(getReadTaskKeysStorageKey('user-2'))).toBe(false);

    const loaded = loadReadTaskKeys('user-1', storage);
    expect(loaded.size).toBe(100);
    expect(loaded.has('batch:job-14:completed:')).toBe(false);
    expect(loaded.has('batch:job-15:completed:')).toBe(true);
    expect(loaded.has('batch:job-114:completed:')).toBe(true);

    expect(loadReadTaskKeys('user-2', storage).size).toBe(0);

    saveReadTaskKeys('user-1', new Set(), storage);
    expect(storage.store.has(getReadTaskKeysStorageKey('user-1'))).toBe(false);
  });
});
