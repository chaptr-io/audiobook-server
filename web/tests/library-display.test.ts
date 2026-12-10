import { describe, expect, it } from 'bun:test';
import {
  type CollapsedSeriesGroup,
  compareDisplayEntries,
  getCollapsedSeriesMissingReleasedCount,
  getMissingSeriesMetaLine,
  getSeriesSortMetaLine,
  groupAndSortMissingBooksBySeries,
  LIBRARY_SORT_OPTIONS,
  type LibraryDisplayEntry,
  shouldFlattenSingleBookSeries,
} from '../src/lib/library-display';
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

function makeSeriesGroup(
  overrides: Partial<CollapsedSeriesGroup> & { key: string; seriesId: string | null; name: string }
): CollapsedSeriesGroup {
  return {
    kind: 'series',
    author: 'Author Name',
    books: [makeBook({ id: `${overrides.key}-b1`, title: `${overrides.name} #1` })],
    completedCount: 0,
    totalDurationSec: 3600,
    totalSizeBytes: 1000,
    minCreatedAt: '2026-01-01T00:00:00.000Z',
    maxCreatedAt: '2026-01-01T00:00:00.000Z',
    minPublishedKey: '2024',
    maxPublishedKey: '2024',
    maxLastPlayedKey: null,
    ...overrides,
  };
}

describe('shouldFlattenSingleBookSeries', () => {
  it('flattens 1-book series in default All view for normal sorts', () => {
    expect(shouldFlattenSingleBookSeries('all', 'title')).toBe(true);
    expect(shouldFlattenSingleBookSeries('all', 'recent')).toBe(true);
    expect(shouldFlattenSingleBookSeries('all', 'series_books')).toBe(true);
  });

  it('keeps 1-book series as series cards when filtered to Series', () => {
    expect(shouldFlattenSingleBookSeries('series', 'title')).toBe(false);
    expect(shouldFlattenSingleBookSeries('series', 'missing_released')).toBe(false);
  });

  it('keeps 1-book series as series cards when sorting by missing_released', () => {
    expect(shouldFlattenSingleBookSeries('all', 'missing_released')).toBe(false);
  });
});

describe('missing_released display helpers for collapsed series', () => {
  it('looks up missing released count by seriesId or normalized name despite series: key prefix', () => {
    const counts = new Map<string, number>([
      ['ser-1', 3],
      ['name:alpha saga', 3],
      ['name:name only series', 2],
    ]);

    const byIdGroup = makeSeriesGroup({
      key: 'series:ser-1',
      seriesId: 'ser-1',
      name: 'Alpha Saga',
    });
    const byNameGroup = makeSeriesGroup({
      key: 'series:name:name only series',
      seriesId: null,
      name: 'Name Only Series',
    });
    const zeroGroup = makeSeriesGroup({
      key: 'series:ser-none',
      seriesId: 'ser-none',
      name: 'Complete Series',
    });

    expect(getCollapsedSeriesMissingReleasedCount(byIdGroup, counts)).toBe(3);
    expect(getCollapsedSeriesMissingReleasedCount(byNameGroup, counts)).toBe(2);
    expect(getCollapsedSeriesMissingReleasedCount(zeroGroup, counts)).toBe(0);

    expect(getSeriesSortMetaLine(byIdGroup, 'missing_released', 'desc', counts)).toBe('3 missing');
    expect(getSeriesSortMetaLine(byNameGroup, 'missing_released', 'desc', counts)).toBe(
      '2 missing'
    );
    expect(getSeriesSortMetaLine(zeroGroup, 'missing_released', 'desc', counts)).toBeNull();
  });

  it('sorts 1-book and multi-book series by missing released count ahead of standalone books', () => {
    const counts = new Map<string, number>([
      ['ser-one-book', 4],
      ['ser-multi', 2],
    ]);

    const entries: LibraryDisplayEntry[] = [
      {
        kind: 'book',
        key: 'standalone-1',
        book: makeBook({ id: 'standalone-1', title: 'AAA Standalone' }),
      },
      makeSeriesGroup({
        key: 'series:ser-zero',
        seriesId: 'ser-zero',
        name: 'AAA Zero Missing',
      }),
      makeSeriesGroup({
        key: 'series:ser-multi',
        seriesId: 'ser-multi',
        name: 'Beta Multi',
      }),
      makeSeriesGroup({
        key: 'series:ser-one-book',
        seriesId: 'ser-one-book',
        name: 'Zeta Single Book Series',
      }),
    ];

    entries.sort((a, b) =>
      compareDisplayEntries(a, b, 'missing_released', 'desc', undefined, counts)
    );

    expect(entries.map((e) => e.key)).toEqual([
      'series:ser-one-book',
      'series:ser-multi',
      'standalone-1',
      'series:ser-zero',
    ]);
  });
});

describe('title sort display entries', () => {
  it('sorts grouped series cards by series title and ungrouped/standalone books by book title', () => {
    const entries: LibraryDisplayEntry[] = [
      {
        kind: 'book',
        key: 'b-zebra',
        book: makeBook({ id: 'b-zebra', title: 'Zebra Book' }),
      },
      makeSeriesGroup({
        key: 'series:ser-dungeon',
        seriesId: 'ser-dungeon',
        name: 'Dungeon Crawler Carl',
        books: [makeBook({ id: 'dcc-1', title: 'A Book With A Title' })],
      }),
      {
        kind: 'book',
        key: 'b-apple',
        book: makeBook({ id: 'b-apple', title: 'Apple Book' }),
      },
    ];

    entries.sort((a, b) => compareDisplayEntries(a, b, 'title', 'asc'));

    expect(entries.map((e) => e.key)).toEqual(['b-apple', 'series:ser-dungeon', 'b-zebra']);
  });
});

describe('progress sort display entries', () => {
  it('places in-progress items ahead of 100% completed ahead of 0% unstarted when sorting desc', () => {
    const entries: LibraryDisplayEntry[] = [
      {
        kind: 'book',
        key: 'b-unread',
        book: makeBook({ id: 'b-unread', title: 'Unread Book', durationSec: 1000, progress: null }),
      },
      makeSeriesGroup({
        key: 'series:ser-done',
        seriesId: 'ser-done',
        name: 'Completed Series',
        completedCount: 1,
        books: [
          makeBook({
            id: 'sd-1',
            title: 'Completed Series #1',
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
        ],
      }),
      makeSeriesGroup({
        key: 'series:ser-mid',
        seriesId: 'ser-mid',
        name: 'Active Series',
        completedCount: 0,
        totalDurationSec: 2000,
        books: [
          makeBook({
            id: 'sm-1',
            title: 'Active Series #1',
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
          makeBook({
            id: 'sm-2',
            title: 'Active Series #2',
            durationSec: 1000,
            progress: null,
          }),
        ],
      }),
      {
        kind: 'book',
        key: 'b-high',
        book: makeBook({
          id: 'b-high',
          title: 'Almost Done Book',
          durationSec: 1000,
          progress: {
            trackId: 't1',
            positionSec: 800,
            overallPositionSec: 800,
            isFinished: false,
            clientUpdatedAt: '2026-01-01T00:00:00.000Z',
            serverUpdatedAt: '2026-01-01T00:00:00.000Z',
          },
        }),
      },
    ];

    entries.sort((a, b) => compareDisplayEntries(a, b, 'progress', 'desc'));
    expect(entries.map((e) => e.key)).toEqual([
      'b-high',
      'series:ser-mid',
      'series:ser-done',
      'b-unread',
    ]);
  });
});

describe('missing books series grouping', () => {
  it('omits missing_released from LIBRARY_SORT_OPTIONS', () => {
    expect(LIBRARY_SORT_OPTIONS.some((o) => o.value === 'missing_released')).toBe(false);
  });

  it('groups missing books by series and sorts by missing count or release date', () => {
    const ownedBooks = [
      makeBook({
        id: 'b-1',
        title: 'Alpha 1',
        author: 'Author A',
        seriesList: [{ id: 'ser-a', name: 'Alpha', sequence: '1' }],
      }),
      makeBook({
        id: 'b-2',
        title: 'Beta 1',
        author: 'Author B',
        seriesList: [{ id: 'ser-b', name: 'Beta', sequence: '1' }],
      }),
    ];

    const missingEntries = [
      {
        seriesId: 'ser-a',
        seriesName: 'Alpha',
        seriesHref: '/series/ser-a',
        missing: {
          authorLabel: 'Author A',
          publishedDate: '2026-05-01',
          publishedYear: 2026,
          durationSec: 3600,
        },
      },
      {
        seriesId: 'ser-b',
        seriesName: 'Beta',
        seriesHref: '/series/ser-b',
        missing: {
          authorLabel: 'Author B',
          publishedDate: '2026-03-15',
          publishedYear: 2026,
          durationSec: 7200,
        },
      },
      {
        seriesId: 'ser-b',
        seriesName: 'Beta',
        seriesHref: '/series/ser-b',
        missing: {
          authorLabel: 'Author B',
          publishedDate: '2026-08-20',
          publishedYear: 2026,
          durationSec: 7200,
        },
      },
    ];

    const byCount = groupAndSortMissingBooksBySeries(
      missingEntries,
      ownedBooks,
      'series_books',
      'desc'
    );
    expect(byCount.map((g) => [g.seriesId, g.missingCount])).toEqual([
      ['ser-b', 2],
      ['ser-a', 1],
    ]);
    expect(byCount[0]?.seriesGroup.books).toHaveLength(1);
    expect(getMissingSeriesMetaLine(byCount[0]!, 'series_books', 'desc', false)).toBe('2 missing');
  });
});
