import { describe, expect, test } from 'bun:test';
import type { DownloadEntry } from '../src/context/DownloadsContext';
import { summarizeSeriesDownloads } from '../src/lib/series-downloads';
import type { BookSummary } from '../src/types/api';

function makeBook(id: string, overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id,
    libraryId: 'lib-1',
    title: `Book ${id}`,
    subtitle: null,
    author: 'Author',
    narrator: null,
    series: 'Series',
    seriesIndex: id,
    authors: [{ id: 'a1', name: 'Author' }],
    narrators: [],
    seriesList: [{ id: 's1', name: 'Series', sequence: id }],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 100_000_000,
    chapterCount: 0,
    isSingleFile: true,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    hasCover: true,
    coverUrl: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: true,
    matchedSource: 'audible',
    matchedMethod: 'quick',
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  };
}

function makeDownload(
  bookId: string,
  status: DownloadEntry['status'],
  bytesDownloaded = 0,
  totalBytes = 100_000_000
): DownloadEntry {
  return {
    bookId,
    title: `Book ${bookId}`,
    author: 'Author',
    coverUrl: null,
    durationSec: 3600,
    status,
    bytesDownloaded,
    totalBytes,
    error: null,
    downloadedAt: status === 'downloaded' ? '2026-01-02T00:00:00.000Z' : null,
    progress: null,
  };
}

describe('summarizeSeriesDownloads', () => {
  test('excludes missing and already-downloaded books and respects skipFinished', () => {
    const books = [
      makeBook('1', {
        sizeBytes: 100,
        progress: {
          bookId: '1',
          trackId: 't1',
          positionSec: 3600,
          isFinished: true,
          finishedAt: '2026-01-01T00:00:00.000Z',
          clientUpdatedAt: '2026-01-01T00:00:00.000Z',
          serverUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      }),
      makeBook('2', { sizeBytes: 200 }), // already downloaded
      makeBook('3', { sizeBytes: 300 }), // remaining unread
      makeBook('4', { sizeBytes: 400, missingAt: '2026-01-01T00:00:00.000Z' }), // missing
    ];

    const downloads: Record<string, DownloadEntry> = {
      '2': makeDownload('2', 'downloaded', 200, 200),
    };

    const skipped = summarizeSeriesDownloads(books, (id) => downloads[id] ?? null, true);
    expect(skipped.availableBooks.map((b) => b.id)).toEqual(['1', '2', '3']);
    expect(skipped.missingCount).toBe(1);
    expect(skipped.downloadedBooks.map((b) => b.id)).toEqual(['2']);
    expect(skipped.remainingBooks.map((b) => b.id)).toEqual(['1', '3']);
    expect(skipped.finishedRemainingCount).toBe(1);
    expect(skipped.targetBooks.map((b) => b.id)).toEqual(['3']);
    expect(skipped.targetBytes).toBe(300);
    expect(skipped.allDownloaded).toBe(false);

    const included = summarizeSeriesDownloads(books, (id) => downloads[id] ?? null, false);
    expect(included.targetBooks.map((b) => b.id)).toEqual(['1', '3']);
    expect(included.targetBytes).toBe(400);
  });

  test('marks allDownloaded true when all non-missing books are downloaded', () => {
    const books = [makeBook('1'), makeBook('2', { missingAt: '2026-01-01T00:00:00.000Z' })];
    const downloads: Record<string, DownloadEntry> = {
      '1': makeDownload('1', 'downloaded', 100, 100),
    };

    const summary = summarizeSeriesDownloads(books, (id) => downloads[id] ?? null, true);
    expect(summary.allDownloaded).toBe(true);
    expect(summary.targetBooks).toEqual([]);
    expect(summary.targetBytes).toBe(0);
  });

  test('computes active progress across downloaded, downloading, and queued books', () => {
    const books = [
      makeBook('1', { sizeBytes: 100 }),
      makeBook('2', { sizeBytes: 100 }),
      makeBook('3', { sizeBytes: 200 }),
    ];
    const downloads: Record<string, DownloadEntry> = {
      '1': makeDownload('1', 'downloaded', 100, 100),
      '2': makeDownload('2', 'downloading', 50, 100),
      '3': makeDownload('3', 'queued', 0, 200),
    };

    const summary = summarizeSeriesDownloads(books, (id) => downloads[id] ?? null, true);
    expect(summary.isDownloading).toBe(true);
    expect(summary.activeBooks.map((b) => b.id)).toEqual(['2', '3']);
    expect(summary.activeCompletedCount).toBe(1);
    expect(summary.activeTotalCount).toBe(3);
    // (100 + 50 + 0) / (100 + 100 + 200) = 150 / 400 = 37.5 -> 38%
    expect(summary.activePercent).toBe(38);
  });
});
