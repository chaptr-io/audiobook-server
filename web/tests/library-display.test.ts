import { describe, expect, it } from 'bun:test';
import {
  buildCollapsedSeriesCoverBooks,
  type CollapsedSeriesGroup,
  compareDisplayEntries,
  computeSeriesRatingStats,
  getBookSortMetaLine,
  getDisplayEntryAlphaKey,
  getSeriesSortMetaLine,
  LIBRARY_SORT_OPTIONS,
  type LibraryDisplayEntry,
  type MissingBookEntry,
  shouldFlattenSingleBookSeries,
} from '../src/lib/library-display';
import type { AudibleMissingBook, BookSummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary>): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Book 1',
    subtitle: null,
    author: 'Author',
    authors: [],
    narrator: null,
    narrators: [],
    series: [],
    description: null,
    publishedYear: 2026,
    publishedDate: '2026-01-01',
    publisher: null,
    language: 'en',
    isbn: null,
    asin: null,
    genres: [],
    tags: [],
    durationSec: 3600,
    sizeBytes: 1000,
    trackCount: 1,
    hasCover: false,
    coverUpdatedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    ...overrides,
  } as BookSummary;
}

describe('computeSeriesRatingStats', () => {
  it('computes average across owned books when no missing books are provided', () => {
    const stats = computeSeriesRatingStats([
      makeBook({ id: 'b1', rating: 5.0, ratingCount: 100 }),
      makeBook({ id: 'b2', rating: 4.0, ratingCount: 50 }),
    ]);
    expect(stats.avgRating).toBe(4.5);
    expect(stats.weightedRating).toBeCloseTo((5.0 * 100 + 4.0 * 50) / 150, 5);
    expect(stats.ratedCount).toBe(2);
    expect(stats.totalRatingCount).toBe(150);
  });

  it('prevents a 2-review 5.0 novella from inflating weightedRating over popular books', () => {
    const stats = computeSeriesRatingStats([
      makeBook({ id: 'b1', rating: 4.6, ratingCount: 4000 }),
      makeBook({ id: 'b2', rating: 4.6, ratingCount: 4000 }),
      makeBook({ id: 'novella', rating: 5.0, ratingCount: 2 }),
    ]);
    expect(stats.avgRating).toBeCloseTo((4.6 + 4.6 + 5.0) / 3, 5);
    expect(stats.weightedRating).toBeLessThan(4.601);
    expect(stats.totalRatingCount).toBe(8002);
  });

  it('includes rated missing books and skips unrated or zero-rated missing books', () => {
    const stats = computeSeriesRatingStats(
      [makeBook({ id: 'b1', rating: 5.0, ratingCount: 100 })],
      [
        { rating: 4.4, ratingCount: 200 },
        { rating: 4.7, ratingCount: 300 },
        { rating: null, ratingCount: null },
        { rating: 0, ratingCount: 0 },
      ]
    );
    expect(stats.avgRating).toBeCloseTo((5.0 + 4.4 + 4.7) / 3, 5);
    expect(stats.ratedCount).toBe(3);
    expect(stats.totalRatingCount).toBe(600);
  });

  it('returns null avgRating when neither owned nor missing books are rated', () => {
    const stats = computeSeriesRatingStats(
      [makeBook({ id: 'b1', rating: null })],
      [{ rating: null, ratingCount: null }]
    );
    expect(stats.avgRating).toBeNull();
    expect(stats.weightedRating).toBeNull();
    expect(stats.ratedCount).toBe(0);
    expect(stats.totalRatingCount).toBe(0);
  });
});

describe('Bayesian rating sort for display entries and meta lines', () => {
  function makeSeriesEntry(overrides: Partial<CollapsedSeriesGroup>): CollapsedSeriesGroup {
    return {
      kind: 'series',
      key: 'series:s1',
      seriesId: 's1',
      name: 'Series 1',
      author: 'Author',
      books: [],
      completedCount: 0,
      totalDurationSec: 3600,
      totalSizeBytes: 1000,
      minCreatedAt: '2026-01-01T00:00:00.000Z',
      maxCreatedAt: '2026-01-01T00:00:00.000Z',
      minPublishedKey: null,
      maxPublishedKey: null,
      maxLastPlayedKey: null,
      avgRating: null,
      weightedRating: null,
      totalRatingCount: 0,
      ...overrides,
    };
  }

  it('ranks well-reviewed books and series ahead of low-review 5.0 series', () => {
    const prior = { mean: 4.5, weight: 50 };
    const entries: LibraryDisplayEntry[] = [
      makeSeriesEntry({
        key: 'series:niche',
        name: 'Niche Five-Star Series',
        avgRating: 5.0,
        weightedRating: 5.0,
        totalRatingCount: 4,
      }),
      {
        kind: 'book',
        key: 'book:b-popular',
        book: makeBook({ id: 'b-popular', title: 'Popular Book', rating: 4.8, ratingCount: 2000 }),
      },
      makeSeriesEntry({
        key: 'series:popular',
        name: 'Popular Series',
        avgRating: 4.75,
        weightedRating: 4.85,
        totalRatingCount: 10000,
      }),
      makeSeriesEntry({
        key: 'series:unrated',
        name: 'A Unrated Series',
        avgRating: null,
        weightedRating: null,
        totalRatingCount: 0,
      }),
    ];

    const sorted = [...entries].sort((a, b) =>
      compareDisplayEntries(a, b, 'rating', 'desc', undefined, undefined, undefined, prior)
    );
    expect(sorted.map((e) => e.key)).toEqual([
      'series:popular',
      'book:b-popular',
      'series:niche',
      'series:unrated',
    ]);
  });

  it('formats review counts in rating sort metadata lines when present', () => {
    expect(getBookSortMetaLine(makeBook({ rating: 4.8, ratingCount: 1250 }), 'rating')).toBe(
      '★ 4.8 (1.3k)'
    );
    expect(getBookSortMetaLine(makeBook({ rating: 4.8, ratingCount: null }), 'rating')).toBe(
      '★ 4.8'
    );
    expect(
      getSeriesSortMetaLine(
        makeSeriesEntry({ avgRating: 4.7, totalRatingCount: 3400 }),
        'rating',
        'desc'
      )
    ).toBe('★ 4.7 avg (3.4k)');
    expect(
      getSeriesSortMetaLine(
        makeSeriesEntry({ avgRating: 4.7, totalRatingCount: 0 }),
        'rating',
        'desc'
      )
    ).toBe('★ 4.7 avg');
  });
});

describe('shouldFlattenSingleBookSeries', () => {
  it('flattens a 1-book series in default All view when it has no missing books', () => {
    expect(shouldFlattenSingleBookSeries('all', 'title')).toBe(true);
    expect(shouldFlattenSingleBookSeries('all', 'rating', false)).toBe(true);
  });

  it('keeps a 1-book series grouped as a series card when it has monitored missing books', () => {
    expect(shouldFlattenSingleBookSeries('all', 'title', true)).toBe(false);
    expect(shouldFlattenSingleBookSeries('all', 'rating', true)).toBe(false);
  });

  it('keeps a 1-book series grouped when filtered to Series or sorted by Missing Released Books', () => {
    expect(shouldFlattenSingleBookSeries('series', 'title', false)).toBe(false);
    expect(shouldFlattenSingleBookSeries('all', 'missing_released', false)).toBe(false);
  });
});

function makeMissingBook(overrides: Partial<AudibleMissingBook>): AudibleMissingBook {
  return {
    asin: 'B000000001',
    title: 'Missing Book',
    subtitle: null,
    authors: ['Author'],
    narrators: [],
    sequence: '1',
    coverUrl: 'https://example.com/missing.jpg',
    publishedDate: '2025-01-01',
    durationSec: 3600,
    region: 'us',
    audibleUrl: 'https://audible.com/pd/B000000001',
    ...overrides,
  };
}

describe('buildCollapsedSeriesCoverBooks', () => {
  it('returns undefined when there are already 4+ owned books or no missing books', () => {
    const owned = [1, 2, 3, 4].map((n) => makeBook({ id: `b${n}`, title: `Book ${n}` }));
    expect(
      buildCollapsedSeriesCoverBooks(owned, [makeMissingBook({ asin: 'M5' })])
    ).toBeUndefined();
    expect(buildCollapsedSeriesCoverBooks([owned[0]!], [])).toBeUndefined();
  });

  it('merges owned and missing books in sequence order up to 4 tiles', () => {
    const owned = [
      makeBook({
        id: 'owned-3',
        title: 'Book 3',
        coverUrl: '/api/books/owned-3/cover',
        seriesList: [{ id: 's1', name: 'Test Series', sequence: '3' }],
      }),
    ];
    const missing = [
      makeMissingBook({
        asin: 'M1',
        title: 'Book 1',
        sequence: '1',
        coverUrl: 'https://img/1.jpg',
      }),
      makeMissingBook({
        asin: 'M2',
        title: 'Book 2',
        sequence: '2',
        coverUrl: 'https://img/2.jpg',
      }),
      makeMissingBook({
        asin: 'M4',
        title: 'Book 4',
        sequence: '4',
        coverUrl: 'https://img/4.jpg',
      }),
      makeMissingBook({
        asin: 'M5',
        title: 'Book 5',
        sequence: '5',
        coverUrl: 'https://img/5.jpg',
      }),
    ];

    const tiles = buildCollapsedSeriesCoverBooks(owned, missing);
    expect(tiles).toHaveLength(4);
    expect(tiles?.map((t) => ({ id: t.id, isMissing: Boolean(t.isMissing) }))).toEqual([
      { id: 'missing:M1', isMissing: true },
      { id: 'missing:M2', isMissing: true },
      { id: 'owned-3', isMissing: false },
      { id: 'missing:M4', isMissing: true },
    ]);
  });

  it('accepts tracked/missing cover inputs without ASIN using key fallback', () => {
    const tiles = buildCollapsedSeriesCoverBooks(
      [],
      [
        {
          key: 'tracked-book:tb-1',
          title: 'Untagged Book',
          coverUrl: 'https://img/tb1.jpg',
          authorLabel: 'Some Author',
          sequence: '1',
        },
      ]
    );
    expect(tiles).toEqual([
      {
        id: 'missing:tracked-book:tb-1',
        title: 'Untagged Book',
        coverUrl: 'https://img/tb1.jpg',
        author: 'Some Author',
        isMissing: true,
      },
    ]);
  });
});

describe('MissingBookEntry display sorting and alpha keys', () => {
  function makeMissingEntry(overrides: Partial<MissingBookEntry> = {}): MissingBookEntry {
    return {
      kind: 'missing',
      key: 'missing:1',
      seriesId: null,
      seriesName: null,
      seriesHref: null,
      seriesBookCount: 0,
      seriesMissingCount: 1,
      trackedBookId: null,
      createdAt: '2026-06-01T00:00:00.000Z',
      missing: {
        key: 'missing:1',
        sequence: null,
        sequenceSort: Number.POSITIVE_INFINITY,
        title: 'Gamma Missing',
        authorLabel: 'Zed Writer',
        narrators: ['Nar One'],
        coverUrl: null,
        publishedDate: '2026-05-01',
        publishedYear: 2026,
        durationSec: 7200,
        rating: 4.9,
        ratingCount: 500,
        audibleUrl: 'https://audible.com/pd/B1',
        audibleTld: 'com',
        customSearchLinks: [],
        source: 'audible',
        asin: 'B1',
        isUpcoming: false,
      },
      ...overrides,
    };
  }

  it('derives alpha keys for missing entries by title, author, and last-first author', () => {
    const entry = makeMissingEntry();
    expect(getDisplayEntryAlphaKey(entry, 'title')).toBe('Gamma Missing');
    expect(getDisplayEntryAlphaKey(entry, 'author')).toBe('Zed Writer');
    expect(getDisplayEntryAlphaKey(entry, 'author_last_first')).toBe('Writer, Zed');
  });

  it('sorts mixed owned, series, and missing entries across title, author, published, duration, recent, rating, and series_books', () => {
    const owned: LibraryDisplayEntry = {
      kind: 'book',
      key: 'book:b1',
      book: makeBook({
        id: 'b1',
        title: 'Alpha Owned',
        author: 'Alice Adams',
        publishedDate: '2025-01-01',
        durationSec: 3600,
        createdAt: '2026-01-01T00:00:00.000Z',
        rating: 4.2,
        ratingCount: 100,
        seriesList: [{ id: 's1', name: 'Saga', sequence: '1' }],
      }),
    };
    const missing = makeMissingEntry();
    const seriesEntry: LibraryDisplayEntry = {
      kind: 'series',
      key: 'series:s1',
      seriesId: 's1',
      name: 'Beta Series',
      author: 'Bob Baker',
      books: [],
      completedCount: 0,
      totalDurationSec: 10800,
      totalSizeBytes: 0,
      minCreatedAt: '2026-03-01T00:00:00.000Z',
      maxCreatedAt: '2026-03-01T00:00:00.000Z',
      minPublishedKey: '2027-01-01',
      maxPublishedKey: '2027-01-01',
      maxLastPlayedKey: null,
      avgRating: 4.5,
      weightedRating: 4.5,
      totalRatingCount: 200,
    };

    const entries: LibraryDisplayEntry[] = [missing, seriesEntry, owned];
    const prior = { mean: 4.4, weight: 50 };
    const counts = new Map([['s1', 2]]);

    expect(
      [...entries].sort((a, b) => compareDisplayEntries(a, b, 'title', 'asc')).map((e) => e.key)
    ).toEqual(['book:b1', 'series:s1', 'missing:1']);
    expect(
      [...entries].sort((a, b) => compareDisplayEntries(a, b, 'author', 'asc')).map((e) => e.key)
    ).toEqual(['book:b1', 'series:s1', 'missing:1']);
    expect(
      [...entries]
        .sort((a, b) => compareDisplayEntries(a, b, 'published', 'desc'))
        .map((e) => e.key)
    ).toEqual(['series:s1', 'missing:1', 'book:b1']);
    expect(
      [...entries].sort((a, b) => compareDisplayEntries(a, b, 'duration', 'desc')).map((e) => e.key)
    ).toEqual(['series:s1', 'missing:1', 'book:b1']);
    expect(
      [...entries].sort((a, b) => compareDisplayEntries(a, b, 'recent', 'desc')).map((e) => e.key)
    ).toEqual(['missing:1', 'series:s1', 'book:b1']);
    expect(
      [...entries]
        .sort((a, b) =>
          compareDisplayEntries(a, b, 'rating', 'desc', counts, undefined, undefined, prior)
        )
        .map((e) => e.key)
    ).toEqual(['missing:1', 'series:s1', 'book:b1']);
    expect(
      [...entries]
        .sort((a, b) => compareDisplayEntries(a, b, 'series_books', 'desc', counts))
        .map((e) => e.key)
    ).toEqual(['book:b1', 'series:s1', 'missing:1']);
  });

  it('labels published sort as Publish Date and formats series publish dates cleanly', () => {
    const publishedOption = LIBRARY_SORT_OPTIONS.find((opt) => opt.value === 'published');
    expect(publishedOption?.label).toBe('Publish Date');

    const baseGroup: CollapsedSeriesGroup = {
      kind: 'series',
      key: 'series:s1',
      seriesId: 's1',
      name: 'Saga',
      author: 'Author',
      books: [],
      completedCount: 0,
      totalDurationSec: 0,
      totalSizeBytes: 0,
      minCreatedAt: '2024-01-01T00:00:00.000Z',
      maxCreatedAt: '2026-01-01T00:00:00.000Z',
      minPublishedKey: '2024-03-15',
      maxPublishedKey: '2026-00-00',
      maxLastPlayedKey: null,
      avgRating: null,
      weightedRating: null,
      totalRatingCount: 0,
    };

    expect(getSeriesSortMetaLine(baseGroup, 'published', 'asc')).toBe('Mar 15, 2024');
    expect(getSeriesSortMetaLine(baseGroup, 'published', 'desc')).toBe('2026');
    expect(
      getSeriesSortMetaLine({ ...baseGroup, maxPublishedKey: '2026-07-00' }, 'published', 'desc')
    ).toBe('Jul 2026');
    expect(
      getSeriesSortMetaLine({ ...baseGroup, maxPublishedKey: null }, 'published', 'desc')
    ).toBeNull();
  });

  it('sorts collapsed series groups, single books, and unrated entries by my_rating using Bayesian shrinkage', () => {
    const userPrior = { mean: 4.0, weight: 2 };
    const fiveStarSingleBook: LibraryDisplayEntry = {
      kind: 'book',
      key: 'book:single-5',
      book: makeBook({ id: 'single-5', title: 'Single 5', userRating: 5 }),
    };
    const multiBookFiveStarSeries: LibraryDisplayEntry = {
      kind: 'series',
      key: 'series:multi-5',
      seriesId: 'multi-5',
      name: 'Multi 5 Series',
      author: 'Author A',
      books: [
        makeBook({ id: 'm1', title: 'M1', userRating: 5 }),
        makeBook({ id: 'm2', title: 'M2', userRating: 5 }),
        makeBook({ id: 'm3', title: 'M3', userRating: 5 }),
      ],
      completedCount: 0,
      totalDurationSec: 3600,
      totalSizeBytes: 0,
      minCreatedAt: '2026-01-01T00:00:00.000Z',
      maxCreatedAt: '2026-01-01T00:00:00.000Z',
      minPublishedKey: null,
      maxPublishedKey: null,
      maxLastPlayedKey: null,
      avgRating: null,
      weightedRating: null,
      totalRatingCount: 0,
      avgUserRating: 5.0,
      userRatedCount: 3,
    };
    const unratedSeries: LibraryDisplayEntry = {
      ...multiBookFiveStarSeries,
      key: 'series:unrated',
      seriesId: 'unrated',
      name: 'AAA Unrated Series',
      books: [makeBook({ id: 'u1', title: 'U1', userRating: null })],
      avgUserRating: null,
      userRatedCount: 0,
    };
    const missing = makeMissingEntry();

    const sorted = [missing, unratedSeries, fiveStarSingleBook, multiBookFiveStarSeries].sort(
      (a, b) =>
        compareDisplayEntries(
          a,
          b,
          'my_rating',
          'desc',
          undefined,
          undefined,
          undefined,
          undefined,
          userPrior
        )
    );

    // 3-book 5★ series (W=4.6) outranks 1-book 5★ (W=4.33); unrated/missing sort last
    expect(sorted.map((e) => e.key)).toEqual([
      'series:multi-5',
      'book:single-5',
      'series:unrated',
      'missing:1',
    ]);
    expect(getSeriesSortMetaLine(multiBookFiveStarSeries, 'my_rating', 'desc')).toBe(
      '★ 5.0 avg (3)'
    );
    expect(getSeriesSortMetaLine(unratedSeries, 'my_rating', 'desc')).toBeNull();
  });
});
