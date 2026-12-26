import { describe, expect, it } from 'bun:test';
import {
  buildSeriesBookCountMap,
  compareBooks,
  computeBayesianRating,
  computeRatingSortPrior,
  DEFAULT_RATING_SORT_PRIOR,
  isValidLibrarySort,
  LIBRARY_SORT_DEFAULTS,
} from '../src/lib/sort';
import type { BookSummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary> & { id: string; title: string }): BookSummary {
  return {
    libraryId: 'lib-1',
    subtitle: null,
    author: null,
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [],
    narrators: [],
    seriesList: [],
    publisher: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    description: null,
    publishedYear: null,
    publishedDate: null,
    durationSec: 3600,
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
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  };
}

describe('library sort: title', () => {
  it('recognizes title as a valid LibrarySort and rejects legacy series sort', () => {
    expect(isValidLibrarySort('title')).toBe(true);
    expect(LIBRARY_SORT_DEFAULTS.title).toBe('asc');
    expect(isValidLibrarySort('series')).toBe(false);
  });
});

describe('library sort: series_books', () => {
  it('recognizes series_books as a valid LibrarySort defaulting to desc', () => {
    expect(isValidLibrarySort('series_books')).toBe(true);
    expect(LIBRARY_SORT_DEFAULTS.series_books).toBe('desc');
  });

  it('sorts books by series book count desc, grouping by series and sequence, with standalone books last', () => {
    const books: BookSummary[] = [
      makeBook({ id: 's1', title: 'Zebra Standalone' }),
      makeBook({
        id: 'b1',
        title: 'Duology Two',
        seriesList: [{ id: 'ser-duo', name: 'Beta Duology', sequence: '2' }],
      }),
      makeBook({
        id: 't2',
        title: 'Trilogy Two',
        seriesList: [{ id: 'ser-tri', name: 'Alpha Trilogy', sequence: '2' }],
      }),
      makeBook({
        id: 'b2',
        title: 'Duology One',
        seriesList: [{ id: 'ser-duo', name: 'Beta Duology', sequence: '1' }],
      }),
      makeBook({
        id: 't1',
        title: 'Trilogy One',
        seriesList: [{ id: 'ser-tri', name: 'Alpha Trilogy', sequence: '1' }],
      }),
      makeBook({
        id: 't3',
        title: 'Trilogy Three',
        seriesList: [{ id: 'ser-tri', name: 'Alpha Trilogy', sequence: '3' }],
      }),
      makeBook({ id: 's2', title: 'Aardvark Standalone' }),
    ];

    const counts = buildSeriesBookCountMap(books);
    expect(counts.get('ser-tri')).toBe(3);
    expect(counts.get('ser-duo')).toBe(2);

    const sortedDesc = [...books].sort((a, b) =>
      compareBooks(a, b, 'series_books', 'desc', counts)
    );
    expect(sortedDesc.map((b) => b.id)).toEqual(['t1', 't2', 't3', 'b2', 'b1', 's2', 's1']);

    const sortedAsc = [...books].sort((a, b) => compareBooks(a, b, 'series_books', 'asc', counts));
    expect(sortedAsc.map((b) => b.id)).toEqual(['b2', 'b1', 't1', 't2', 't3', 's2', 's1']);
  });
});

describe('library sort: progress', () => {
  it('recognizes progress as a valid LibrarySort defaulting to desc', () => {
    expect(isValidLibrarySort('progress')).toBe(true);
    expect(LIBRARY_SORT_DEFAULTS.progress).toBe('desc');
  });

  it('sorts descending as in-progress (high to low), then 100% completed, then 0% unstarted', () => {
    const books: BookSummary[] = [
      makeBook({ id: 'unread', title: 'Unread Book', durationSec: 1000, progress: null }),
      makeBook({
        id: 'quarter',
        title: 'Quarter Book',
        durationSec: 1000,
        progress: {
          bookId: 'quarter',
          trackId: 't1',
          positionSec: 250,
          overallPositionSec: 250,
          isFinished: false,
          finishedAt: null,
          clientUpdatedAt: '2026-01-01T00:00:00.000Z',
          serverUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      }),
      makeBook({
        id: 'half',
        title: 'Halfway Book',
        durationSec: 1000,
        progress: {
          bookId: 'half',
          trackId: 't1',
          positionSec: 500,
          overallPositionSec: 500,
          isFinished: false,
          finishedAt: null,
          clientUpdatedAt: '2026-01-01T00:00:00.000Z',
          serverUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      }),
      makeBook({
        id: 'done',
        title: 'Finished Book',
        durationSec: 1000,
        progress: {
          bookId: 'done',
          trackId: 't1',
          positionSec: 1000,
          overallPositionSec: 1000,
          isFinished: true,
          finishedAt: '2026-01-01T00:00:00.000Z',
          clientUpdatedAt: '2026-01-01T00:00:00.000Z',
          serverUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      }),
    ];

    const desc = [...books].sort((a, b) => compareBooks(a, b, 'progress', 'desc'));
    expect(desc.map((b) => b.id)).toEqual(['half', 'quarter', 'done', 'unread']);

    const asc = [...books].sort((a, b) => compareBooks(a, b, 'progress', 'asc'));
    expect(asc.map((b) => b.id)).toEqual(['unread', 'quarter', 'half', 'done']);
  });

  it('sorts by Bayesian weighted star rating with unrated books last', () => {
    const books = [
      makeBook({ id: 'unrated', title: 'A Unrated Book', rating: null, ratingCount: null }),
      makeBook({ id: 'low', title: 'Low Rated', rating: 3.4, ratingCount: 120 }),
      makeBook({ id: 'high-few', title: 'High Few Reviews', rating: 4.8, ratingCount: 25 }),
      makeBook({ id: 'high-many', title: 'High Many Reviews', rating: 4.8, ratingCount: 1500 }),
      makeBook({ id: 'zero', title: 'Zero Rating', rating: 0, ratingCount: 0 }),
    ];

    const desc = [...books].sort((a, b) => compareBooks(a, b, 'rating', 'desc'));
    expect(desc.map((b) => b.id)).toEqual(['high-many', 'high-few', 'low', 'unrated', 'zero']);

    const asc = [...books].sort((a, b) => compareBooks(a, b, 'rating', 'asc'));
    expect(asc.map((b) => b.id)).toEqual(['low', 'high-few', 'high-many', 'unrated', 'zero']);
  });

  it('ranks well-reviewed 4.8 books above low-review 5.0 books and missing-count 5.0 books', () => {
    const prior = { mean: 4.5, weight: 50 };
    const books = [
      makeBook({ id: 'five-tiny', title: 'Five Tiny', rating: 5.0, ratingCount: 3 }),
      makeBook({ id: 'five-no-count', title: 'Five No Count', rating: 5.0, ratingCount: null }),
      makeBook({ id: 'popular-great', title: 'Popular Great', rating: 4.8, ratingCount: 5000 }),
      makeBook({ id: 'solid-mid', title: 'Solid Mid', rating: 4.7, ratingCount: 600 }),
    ];

    const desc = [...books].sort((a, b) =>
      compareBooks(a, b, 'rating', 'desc', undefined, undefined, undefined, prior)
    );
    expect(desc.map((b) => b.id)).toEqual([
      'popular-great',
      'solid-mid',
      'five-tiny',
      'five-no-count',
    ]);
  });
});

describe('computeRatingSortPrior & computeBayesianRating', () => {
  it('falls back to default prior when library has too few rated books', () => {
    expect(computeRatingSortPrior([])).toEqual(DEFAULT_RATING_SORT_PRIOR);
    expect(
      computeRatingSortPrior([
        { rating: 4.9, ratingCount: 10 },
        { rating: 4.8, ratingCount: 20 },
      ])
    ).toEqual(DEFAULT_RATING_SORT_PRIOR);
  });

  it('calibrates mean from rated books and clamps p25 weight to [20, 100]', () => {
    const lowCountBooks = [
      { rating: 4.0, ratingCount: 5 },
      { rating: 4.5, ratingCount: 8 },
      { rating: 4.5, ratingCount: 12 },
      { rating: 4.5, ratingCount: 15 },
      { rating: 5.0, ratingCount: 18 },
    ];
    const lowPrior = computeRatingSortPrior(lowCountBooks);
    expect(lowPrior.mean).toBeCloseTo(4.5, 5);
    expect(lowPrior.weight).toBe(20);

    const highCountBooks = [
      { rating: 4.4, ratingCount: 400 },
      { rating: 4.6, ratingCount: 800 },
      { rating: 4.6, ratingCount: 1200 },
      { rating: 4.7, ratingCount: 2500 },
      { rating: 4.7, ratingCount: 5000 },
    ];
    const highPrior = computeRatingSortPrior(highCountBooks);
    expect(highPrior.mean).toBeCloseTo(4.6, 5);
    expect(highPrior.weight).toBe(100);
  });

  it('pulls missing-count ratings to prior mean and returns null for unrated', () => {
    const prior = { mean: 4.4, weight: 50 };
    expect(computeBayesianRating(null, 100, prior)).toBeNull();
    expect(computeBayesianRating(0, 100, prior)).toBeNull();
    expect(computeBayesianRating(5.0, null, prior)).toBeCloseTo(4.4, 5);
    expect(computeBayesianRating(5.0, 50, prior)).toBeCloseTo(4.7, 5);
  });
});
