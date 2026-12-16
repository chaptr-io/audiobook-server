import { describe, expect, it } from 'bun:test';
import {
  buildSeriesBookCountMap,
  compareBooks,
  isValidLibrarySort,
  LIBRARY_SORT_DEFAULTS,
} from '../src/lib/sort';
import type { BookSummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary> & { id: string; title: string }): BookSummary {
  return {
    id: overrides.id,
    libraryId: 'lib-1',
    title: overrides.title,
    subtitle: null,
    author: null,
    narrator: null,
    series: overrides.series ?? null,
    seriesIndex: overrides.seriesIndex ?? null,
    authors: [],
    narrators: [],
    seriesList: overrides.seriesList ?? [],
    genres: [],
    tags: [],
    description: null,
    publishedYear: null,
    publishedDate: null,
    durationSec: 3600,
    sizeBytes: 1000,
    coverUrl: null,
    coverUpdatedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  } as BookSummary;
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
          trackId: 't1',
          positionSec: 250,
          overallPositionSec: 250,
          isFinished: false,
          clientUpdatedAt: '2026-01-01T00:00:00.000Z',
          serverUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      }),
      makeBook({
        id: 'half',
        title: 'Halfway Book',
        durationSec: 1000,
        progress: {
          trackId: 't1',
          positionSec: 500,
          overallPositionSec: 500,
          isFinished: false,
          clientUpdatedAt: '2026-01-01T00:00:00.000Z',
          serverUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      }),
      makeBook({
        id: 'done',
        title: 'Finished Book',
        durationSec: 1000,
        progress: {
          trackId: 't1',
          positionSec: 1000,
          overallPositionSec: 1000,
          isFinished: true,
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

  it('sorts by star rating with unrated books last and ratingCount tie-breaking', () => {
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
    expect(asc.map((b) => b.id)).toEqual(['low', 'high-many', 'high-few', 'unrated', 'zero']);
  });
});
