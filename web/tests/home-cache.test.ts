import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  clearHomeCaches,
  readCachedHomeSnapshot,
  writeCachedHomeSnapshot,
} from '../src/lib/home-cache';
import type { BookSummary, SeriesSummary } from '../src/types/api';

function makeBook(id: string, overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id,
    libraryId: 'lib-1',
    title: `Book ${id}`,
    subtitle: null,
    author: 'Author',
    authors: [{ id: 'a-1', name: 'Author' }],
    narrator: null,
    narrators: [],
    series: null,
    seriesIndex: null,
    seriesList: [],
    genres: [],
    tags: [],
    description: null,
    publisher: null,
    publishedYear: null,
    publishedDate: null,
    isbn: null,
    asin: null,
    language: null,
    explicit: false,
    abridged: false,
    durationSec: 36000,
    sizeBytes: 1000,
    chapterCount: 0,
    isSingleFile: true,
    isOrganized: null,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  };
}

function makeSeries(
  id: string,
  bookIds: string[],
  overrides: Partial<SeriesSummary> = {}
): SeriesSummary {
  return {
    id,
    name: `Series ${id}`,
    description: null,
    fallbackDescription: null,
    fallbackDescriptionBookTitle: null,
    audibleMissingCount: null,
    audibleMissingBooks: null,
    audibleCheckedAt: null,
    audibleCheckedRegion: null,
    ignoreMissingReleased: false,
    bookCount: bookIds.length,
    completedCount: 0,
    totalDurationSec: bookIds.length * 36000,
    books: bookIds.map((bookId, idx) => ({
      id: bookId,
      title: `Book ${bookId}`,
      sequence: String(idx + 1),
      coverUrl: null,
      durationSec: 36000,
      isFinished: false,
    })),
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('home-cache', () => {
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    clearHomeCaches();
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  it('preserves Up Next in Your Series entries and their required books on large libraries', () => {
    const books: BookSummary[] = [];
    const seriesList: SeriesSummary[] = [];

    // 40 unread series with 6 books each = 240 books (> FULL_LIBRARY_CACHE_LIMIT of 200)
    for (let i = 0; i < 40; i++) {
      const seriesBookIds: string[] = [];
      for (let j = 0; j < 6; j++) {
        const id = `filler-${i}-${j}`;
        seriesBookIds.push(id);
        books.push(
          makeBook(id, { createdAt: `2025-01-01T00:00:${String(i).padStart(2, '0')}.000Z` })
        );
      }
      seriesList.push(makeSeries(`series-filler-${String(i).padStart(2, '0')}`, seriesBookIds));
    }

    // Add an active "Up Next" series past index 30 (e.g., alphabetical 'Z' series)
    const finishedBook = makeBook('upnext-book-1', {
      progress: {
        bookId: 'upnext-book-1',
        trackId: 't-1',
        positionSec: 36000,
        overallPositionSec: 36000,
        isFinished: true,
        finishedAt: '2026-11-29T12:00:00.000Z',
        clientUpdatedAt: '2026-11-29T12:00:00.000Z',
        serverUpdatedAt: '2026-11-29T12:00:00.000Z',
      },
    });
    const nextUnstartedBook = makeBook('upnext-book-2');
    books.push(finishedBook, nextUnstartedBook);
    seriesList.push(makeSeries('series-z-active', ['upnext-book-1', 'upnext-book-2']));

    writeCachedHomeSnapshot('lib-1', books, seriesList);
    const snapshot = readCachedHomeSnapshot('lib-1');

    expect(snapshot).not.toBeNull();
    expect(snapshot!.isFullLibrary).toBe(false);
    expect(snapshot!.seriesList.some((s) => s.id === 'series-z-active')).toBe(true);
    expect(snapshot!.books.some((b) => b.id === 'upnext-book-1')).toBe(true);
    expect(snapshot!.books.some((b) => b.id === 'upnext-book-2')).toBe(true);
  });
});
