import { describe, expect, it } from 'bun:test';
import { mapServerSearchToGlobalResults } from '../src/lib/useServerSearch';
import type { BookSummary, ServerSearchResponse } from '../src/types/api';

function makeBook(id: string, title: string, libraryId = 'lib-1'): BookSummary {
  return {
    id,
    libraryId,
    title,
    subtitle: null,
    author: 'Brandon Sanderson',
    authors: [{ id: 'a1', name: 'Brandon Sanderson' }],
    narrator: 'Michael Kramer',
    narrators: [{ id: 'n1', name: 'Michael Kramer' }],
    series: 'The Stormlight Archive',
    seriesIndex: '1',
    seriesList: [{ id: 's1', name: 'The Stormlight Archive', sequence: '1' }],
    publisher: null,
    description: null,
    publishedYear: 2010,
    publishedDate: '2010-08-31',
    genres: [],
    tags: [],
    language: 'en',
    asin: 'B001',
    isbn: null,
    explicit: false,
    abridged: false,
    hasCover: false,
    coverUrl: null,
    durationSec: 3600,
    sizeBytes: 1000,
    chapterCount: 1,
    isSingleFile: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    missingAt: null,
    progress: null,
    isMatched: true,
    matchedSource: 'audible',
    matchedMethod: 'quick',
    matchedAt: null,
    isOrganized: null,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
  };
}

describe('mapServerSearchToGlobalResults', () => {
  it('hydrates missing/upcoming books, applies unmonitored filter, and maps entity library IDs', () => {
    const response: ServerSearchResponse = {
      query: 'stormlight',
      books: [makeBook('b1', 'The Way of Kings', 'lib-1')],
      totalBooks: 1,
      upcomingBooks: [
        {
          key: 'search-missing-asin-B00UP1',
          book: {
            asin: 'B00UP1',
            title: 'Stormlight 6',
            subtitle: null,
            authors: ['Brandon Sanderson'],
            narrators: ['Michael Kramer'],
            sequence: '6',
            seriesName: 'The Stormlight Archive',
            coverUrl: null,
            publishedDate: '2099-12-01',
            durationSec: null,
            audibleUrl: 'https://www.audible.com/pd/B00UP1',
            region: 'us',
          },
          seriesId: 's1',
          seriesName: 'The Stormlight Archive',
          authorId: null,
          authorName: 'Brandon Sanderson',
          libraryId: 'lib-2',
          isUpcoming: true,
        },
      ],
      totalUpcomingBooks: 1,
      missingBooks: [
        {
          key: 'search-missing-asin-B00M1',
          book: {
            asin: 'B00M1',
            title: 'Words of Radiance',
            subtitle: null,
            authors: ['Brandon Sanderson'],
            narrators: ['Michael Kramer'],
            sequence: '2',
            seriesName: 'The Stormlight Archive',
            coverUrl: null,
            publishedDate: '2014-03-04',
            durationSec: 170000,
            audibleUrl: 'https://www.audible.com/pd/B00M1',
            region: 'us',
          },
          seriesId: 's1',
          seriesName: 'The Stormlight Archive',
          authorId: null,
          authorName: 'Brandon Sanderson',
          libraryId: 'lib-2',
          isUpcoming: false,
        },
      ],
      totalMissingBooks: 1,
      series: [],
      totalSeries: 0,
      authors: [],
      totalAuthors: 0,
      narrators: [],
      totalNarrators: 0,
      totalCount: 3,
    };

    const mapped = mapServerSearchToGlobalResults(response, {
      unmonitoredKeys: new Set(['asin:B00M1']),
      customSearchLinks: [],
    });

    expect(mapped.results.totalBooks).toBe(1);
    expect(mapped.results.totalUpcomingBooks).toBe(1);
    expect(mapped.results.upcomingBooks[0]?.item.isUpcoming).toBe(true);
    expect(mapped.results.totalMissingBooks).toBe(0);
    expect(mapped.results.missingBooks).toHaveLength(0);
    expect(mapped.results.totalCount).toBe(2);
    expect(mapped.entityLibraryIds.series.get('s1')).toBe('lib-2');
  });
});
