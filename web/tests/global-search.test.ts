import { describe, expect, it } from 'bun:test';
import { type GlobalSearchInput, searchLibraryEntities } from '../src/lib/global-search';
import type {
  AudibleAuthorMissingBook,
  AudibleMissingBook,
  AuthorSummary,
  BookSummary,
  SeriesSummary,
} from '../src/types/api';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    folderId: 'folder-1',
    title: 'The Way of Kings',
    subtitle: null,
    author: 'Brandon Sanderson',
    narrator: 'Michael Kramer',
    series: 'The Stormlight Archive',
    seriesSequence: '1',
    authors: [{ id: 'author-1', name: 'Brandon Sanderson' }],
    narrators: [{ id: 'narr-1', name: 'Michael Kramer' }],
    seriesList: [{ id: 'series-1', name: 'The Stormlight Archive', sequence: '1' }],
    publisher: 'Macmillan Audio',
    publishedYear: 2010,
    publishedDate: '2010-08-31',
    language: 'en',
    isbn: null,
    asin: 'B003ZWFO7E',
    genres: ['Fantasy'],
    tags: ['Epic'],
    explicit: false,
    abridged: false,
    description: null,
    coverUrl: null,
    durationSec: 163800,
    sizeBytes: 1000,
    trackCount: 1,
    relativePath: 'Brandon Sanderson/The Way of Kings',
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    progress: null,
    ...overrides,
  } as BookSummary;
}

function makeAudibleMissing(overrides: Partial<AudibleMissingBook> = {}): AudibleMissingBook {
  return {
    asin: 'B0MISSING1',
    title: 'Words of Radiance',
    subtitle: 'Book Two of the Stormlight Archive',
    authors: ['Brandon Sanderson'],
    narrators: ['Michael Kramer', 'Kate Reading'],
    sequence: '2',
    coverUrl: 'https://example.com/cover.jpg',
    publishedDate: '2014-03-04',
    durationSec: 173000,
    region: 'us',
    audibleUrl: 'https://www.audible.com/pd/B0MISSING1',
    ...overrides,
  };
}

function makeSeries(overrides: Partial<SeriesSummary> = {}): SeriesSummary {
  return {
    id: 'series-1',
    name: 'The Stormlight Archive',
    description: null,
    fallbackDescription: null,
    fallbackDescriptionBookTitle: null,
    audibleMissingCount: 1,
    audibleCheckedAt: '2026-01-01T00:00:00Z',
    audibleCheckedRegion: 'us',
    audibleMissingBooks: [],
    ignoreMissingReleased: false,
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    bookCount: 1,
    completedCount: 0,
    totalDurationSec: 163800,
    books: [],
    ...overrides,
  };
}

function makeAuthor(overrides: Partial<AuthorSummary> = {}): AuthorSummary {
  return {
    id: 'author-1',
    name: 'Brandon Sanderson',
    bio: null,
    imageUrl: null,
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    bookCount: 1,
    completedCount: 0,
    totalDurationSec: 163800,
    audibleMissingBooks: null,
    previewBooks: [],
    ...overrides,
  };
}

describe('searchLibraryEntities (missing & upcoming books)', () => {
  const TODAY = '2026-06-01';

  const baseInput: GlobalSearchInput = {
    books: [makeBook()],
    seriesList: [
      makeSeries({
        audibleMissingBooks: [
          makeAudibleMissing({
            asin: 'B0MISSING1',
            title: 'Words of Radiance',
            publishedDate: '2014-03-04',
            sequence: '2',
          }),
          makeAudibleMissing({
            asin: 'B0UPCOMING1',
            title: 'Stormlight Six',
            subtitle: 'Future Volume',
            publishedDate: '2027-11-15',
            sequence: '6',
          }),
        ],
      }),
    ],
    authorsList: [
      makeAuthor({
        audibleMissingBooks: [
          // Duplicate ASIN with series missing book — should be deduplicated
          {
            ...makeAudibleMissing({
              asin: 'B0MISSING1',
              title: 'Words of Radiance',
              publishedDate: '2014-03-04',
            }),
            seriesName: 'The Stormlight Archive',
          } as AudibleAuthorMissingBook,
          // Standalone author-only missing book
          {
            ...makeAudibleMissing({
              asin: 'B0STANDALONE1',
              title: 'Elantris',
              subtitle: 'Tenth Anniversary Edition',
              narrators: ['Jack Garrett'],
              sequence: null,
              publishedDate: '2015-10-06',
            }),
            seriesName: null,
          } as AudibleAuthorMissingBook,
          // Standalone upcoming author book
          {
            ...makeAudibleMissing({
              asin: 'B0UPCOMING2',
              title: 'Isles of the Emberdark',
              subtitle: null,
              narrators: ['Michael Kramer'],
              sequence: null,
              publishedDate: '2026-09-01',
            }),
            seriesName: null,
          } as AudibleAuthorMissingBook,
        ],
      }),
    ],
    narratorsList: [],
  };

  it('finds missing released books and upcoming releases separately', () => {
    const res = searchLibraryEntities(baseInput, 'Brandon Sanderson', { todayIso: TODAY });
    expect(res.totalBooks).toBe(1);
    expect(res.totalMissingBooks).toBe(2);
    expect(res.totalUpcomingBooks).toBe(2);
    expect(res.missingBooks.map((m) => m.item.asin)).toEqual(['B0STANDALONE1', 'B0MISSING1']);
    // Upcoming books tie-broken chronologically (soonest release first)
    expect(res.upcomingBooks.map((u) => u.item.asin)).toEqual(['B0UPCOMING2', 'B0UPCOMING1']);
  });

  it('matches by title, narrator, ASIN, and release year', () => {
    const byTitle = searchLibraryEntities(baseInput, 'radiance', { todayIso: TODAY });
    expect(byTitle.missingBooks).toHaveLength(1);
    expect(byTitle.missingBooks[0]?.seriesId).toBe('series-1');
    expect(byTitle.missingBooks[0]?.item.title).toBe('Words of Radiance');

    const byNarrator = searchLibraryEntities(baseInput, 'jack garrett', { todayIso: TODAY });
    expect(byNarrator.missingBooks).toHaveLength(1);
    expect(byNarrator.missingBooks[0]?.item.title).toBe('Elantris');
    expect(byNarrator.missingBooks[0]?.authorId).toBe('author-1');
    expect(byNarrator.missingBooks[0]?.seriesId).toBeNull();

    const byAsin = searchLibraryEntities(baseInput, 'B0UPCOMING1', { todayIso: TODAY });
    expect(byAsin.upcomingBooks).toHaveLength(1);
    expect(byAsin.upcomingBooks[0]?.item.title).toBe('Stormlight Six');

    const byYear = searchLibraryEntities(baseInput, '2027', { todayIso: TODAY });
    expect(byYear.upcomingBooks).toHaveLength(1);
    expect(byYear.upcomingBooks[0]?.item.asin).toBe('B0UPCOMING1');
  });

  it('excludes unmonitored books, ignored series, and already-owned ASINs', () => {
    const inputWithIgnored: GlobalSearchInput = {
      ...baseInput,
      seriesList: [
        makeSeries({
          id: 'series-1',
          name: 'The Stormlight Archive',
          ignoreMissingReleased: true,
          audibleMissingBooks: baseInput.seriesList[0]!.audibleMissingBooks,
        }),
        makeSeries({
          id: 'series-2',
          name: 'Owned ASIN Series',
          audibleMissingBooks: [
            makeAudibleMissing({
              asin: 'B003ZWFO7E', // already owned in baseInput.books[0]
              title: 'The Way of Kings',
            }),
          ],
        }),
      ],
    };

    const res = searchLibraryEntities(inputWithIgnored, 'Sanderson', {
      todayIso: TODAY,
      unmonitoredKeys: new Set(['asin:B0STANDALONE1']),
    });
    // series-1 is ignored (so B0MISSING1 & B0UPCOMING1 excluded even via author),
    // B003ZWFO7E is already owned, B0STANDALONE1 is unmonitored => only B0UPCOMING2 remains
    expect(res.totalMissingBooks).toBe(0);
    expect(res.totalUpcomingBooks).toBe(1);
    expect(res.upcomingBooks[0]?.item.asin).toBe('B0UPCOMING2');
  });

  it('respects limitPerGroup while preserving total counts', () => {
    const res = searchLibraryEntities(baseInput, 'Sanderson', {
      todayIso: TODAY,
      limitPerGroup: 1,
    });
    expect(res.missingBooks).toHaveLength(1);
    expect(res.totalMissingBooks).toBe(2);
    expect(res.upcomingBooks).toHaveLength(1);
    expect(res.totalUpcomingBooks).toBe(2);
    expect(res.totalCount).toBe(
      res.totalBooks +
        res.totalUpcomingBooks +
        res.totalMissingBooks +
        res.totalSeries +
        res.totalAuthors +
        res.totalNarrators
    );
  });
});
