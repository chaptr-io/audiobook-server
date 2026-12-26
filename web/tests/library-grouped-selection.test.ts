import { describe, expect, it } from 'bun:test';
import type { LibraryDisplayEntry } from '../src/lib/library-display';
import { getSelectedGroupedSeriesIds } from '../src/pages/LibraryPage';
import type { BookSummary } from '../src/types/api';

function makeBook(id: string, title: string): BookSummary {
  return {
    id,
    title,
    subtitle: null,
    author: 'Author',
    narrator: null,
    series: null,
    seriesIndex: null,
    seriesList: [],
    authors: [],
    narrators: [],
    description: null,
    publishedYear: null,
    publishedDate: null,
    language: 'English',
    publisher: null,
    isbn: null,
    asin: null,
    explicit: false,
    abridged: false,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    durationSec: 3600,
    sizeBytes: 1000,
    chapterCount: 0,
    isSingleFile: true,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    libraryId: 'lib-1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    progress: null,
    genres: [],
    tags: [],
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    isOrganized: null,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
  };
}

function makeSeriesEntry(
  seriesId: string | null,
  name: string,
  books: BookSummary[]
): LibraryDisplayEntry {
  return {
    kind: 'series',
    key: `series:${name.toLowerCase()}`,
    seriesId,
    name,
    author: 'Author',
    books,
    coverBooks: books.map((book) => ({
      id: book.id,
      title: book.title,
      coverUrl: book.coverUrl,
      author: book.author,
    })),
    completedCount: 0,
    totalDurationSec: 3600 * books.length,
    totalSizeBytes: 1000 * books.length,
    minCreatedAt: '2026-01-01T00:00:00Z',
    maxCreatedAt: '2026-01-01T00:00:00Z',
    minPublishedKey: null,
    maxPublishedKey: null,
    maxLastPlayedKey: null,
    avgRating: null,
    totalRatingCount: 0,
  };
}

describe('getSelectedGroupedSeriesIds', () => {
  const b1 = makeBook('b1', 'Book 1');
  const b2 = makeBook('b2', 'Book 2');
  const b3 = makeBook('b3', 'Book 3');
  const b4 = makeBook('b4', 'Book 4');
  const standalone = makeBook('b5', 'Standalone');

  const entries: LibraryDisplayEntry[] = [
    makeSeriesEntry('series-1', 'First Series', [b1, b2]),
    makeSeriesEntry('series-2', 'Second Series', [b3, b4]),
    makeSeriesEntry(null, 'Unlinked Series', [makeBook('b6', 'Book 6')]),
    { kind: 'book', key: standalone.id, book: standalone },
  ];

  it('returns empty array when grouped mode is off', () => {
    expect(getSelectedGroupedSeriesIds(entries, new Set(['b1', 'b2']), false)).toEqual([]);
  });

  it('returns empty array when nothing is selected', () => {
    expect(getSelectedGroupedSeriesIds(entries, new Set(), true)).toEqual([]);
  });

  it('returns series IDs only for fully selected grouped series entries', () => {
    // series-1 fully selected, series-2 only partially selected, standalone selected
    const selected = new Set(['b1', 'b2', 'b3', 'b5', 'b6']);
    expect(getSelectedGroupedSeriesIds(entries, selected, true)).toEqual(['series-1']);
  });

  it('returns multiple series IDs in display order and deduplicates', () => {
    const duplicateEntries: LibraryDisplayEntry[] = [
      ...entries,
      makeSeriesEntry('series-1', 'First Series Duplicate', [b1, b2]),
    ];
    const selected = new Set(['b1', 'b2', 'b3', 'b4']);
    expect(getSelectedGroupedSeriesIds(duplicateEntries, selected, true)).toEqual([
      'series-1',
      'series-2',
    ]);
  });
});
