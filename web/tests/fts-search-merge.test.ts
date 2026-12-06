import { describe, expect, test } from 'bun:test';
import type { GlobalSearchResults } from '../src/lib/global-search';
import { mergeFtsBookResults } from '../src/lib/useFtsBookSearch';
import type { BookSummary } from '../src/types/api';

function makeBook(id: string, title: string): BookSummary {
  return {
    id,
    libraryId: 'lib-1',
    title,
    subtitle: null,
    author: 'Author',
    narrator: null,
    series: null,
    seriesIndex: null,
    publishedYear: null,
    publisher: null,
    isbn: null,
    asin: null,
    description: null,
    genres: [],
    tags: [],
    explicit: false,
    abridged: false,
    authors: [],
    narrators: [],
    seriesList: [],
    durationSec: 3600,
    sizeBytes: 1000,
    trackCount: 1,
    hasCover: false,
    coverUrl: null,
    matchedAt: null,
    loudnessLufs: null,
    loudnessPeak: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    missingAt: null,
    progress: null,
  };
}

function makeLocalResults(books: BookSummary[]): GlobalSearchResults {
  return {
    books,
    totalBooks: books.length,
    upcomingBooks: [],
    totalUpcomingBooks: 0,
    missingBooks: [],
    totalMissingBooks: 0,
    series: [],
    totalSeries: 2,
    authors: [],
    totalAuthors: 1,
    narrators: [],
    totalNarrators: 0,
    totalCount: books.length + 3,
  };
}

describe('mergeFtsBookResults', () => {
  test('returns local results unchanged when fts is null or query mismatches', () => {
    const local = makeLocalResults([makeBook('local-1', 'Local Match')]);
    expect(mergeFtsBookResults(local, null, 'stormlight')).toBe(local);
    expect(
      mergeFtsBookResults(
        local,
        { query: 'other', items: [makeBook('fts-1', 'FTS Match')], total: 1 },
        'stormlight'
      )
    ).toBe(local);
  });

  test('upgrades book list to BM25-ranked FTS results and updates totals', () => {
    const local = makeLocalResults([makeBook('local-1', 'Local Match')]);
    const ftsBooks = [
      makeBook('fts-1', 'Stormlight Title Match'),
      makeBook('fts-2', 'Stormlight Description Match'),
      makeBook('fts-3', 'Another Match'),
    ];
    const merged = mergeFtsBookResults(
      local,
      { query: 'stormlight', items: ftsBooks, total: 12 },
      '  stormlight  ',
      2
    );

    expect(merged.books.map((b) => b.id)).toEqual(['fts-1', 'fts-2']);
    expect(merged.totalBooks).toBe(12);
    expect(merged.totalCount).toBe(15); // 12 books + 2 series + 1 author
    expect(merged.totalSeries).toBe(2);
    expect(merged.totalAuthors).toBe(1);
  });
});
