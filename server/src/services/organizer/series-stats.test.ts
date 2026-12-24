import { describe, expect, test } from 'bun:test';
import type { BookRelationsDTO } from '../relations';
import { computeSeriesStatsFromBooks, type SeriesStatsBookRow } from './series-stats';

function makeRow(overrides: Partial<SeriesStatsBookRow> & { id: string }): SeriesStatsBookRow {
  return {
    title: 'Untitled',
    author: 'Author A',
    series: null,
    seriesIndex: null,
    missingAt: null,
    ...overrides,
  };
}

describe('computeSeriesStatsFromBooks', () => {
  test('computes maxSequenceInt across decimals/ranges and skips missing books', () => {
    const rows: SeriesStatsBookRow[] = [
      makeRow({ id: 'b1', title: 'Book 1', series: 'Mistborn', seriesIndex: '1' }),
      makeRow({ id: 'b2', title: 'Book 2.5', series: 'Mistborn', seriesIndex: '2.5' }),
      makeRow({ id: 'b3', title: 'Omnibus', series: 'Mistborn', seriesIndex: '3-5' }),
      makeRow({
        id: 'b4',
        title: 'Missing Book 99',
        series: 'Mistborn',
        seriesIndex: '99',
        missingAt: '2026-01-01T00:00:00.000Z',
      }),
    ];

    const stats = computeSeriesStatsFromBooks(rows, new Map());
    expect(stats.get('mistborn')).toEqual({
      maxSequenceInt: 5,
      canonicalAuthor: 'Author A',
    });
  });

  test('breaks canonical author ties by highest count, then earliest sequence rank, then natural sort', () => {
    // Count winner beats earliest rank
    const countRows: SeriesStatsBookRow[] = [
      makeRow({
        id: 'c1',
        title: 'Early',
        author: 'Zed Author',
        series: 'Count Series',
        seriesIndex: '1',
      }),
      makeRow({
        id: 'c2',
        title: 'Mid',
        author: 'Bob Author',
        series: 'Count Series',
        seriesIndex: '2',
      }),
      makeRow({
        id: 'c3',
        title: 'Late',
        author: 'Bob Author',
        series: 'Count Series',
        seriesIndex: '3',
      }),
    ];
    const countStats = computeSeriesStatsFromBooks(countRows, new Map());
    expect(countStats.get('count series')?.canonicalAuthor).toBe('Bob Author');

    // Equal count: earliest sequence rank wins even if alphabetically later
    const rankRows: SeriesStatsBookRow[] = [
      makeRow({
        id: 'r2',
        title: 'Second',
        author: 'Alice Author',
        series: 'Rank Series',
        seriesIndex: '2',
      }),
      makeRow({
        id: 'r1',
        title: 'First',
        author: 'Zed Author',
        series: 'Rank Series',
        seriesIndex: '1',
      }),
    ];
    const rankStats = computeSeriesStatsFromBooks(rankRows, new Map());
    expect(rankStats.get('rank series')?.canonicalAuthor).toBe('Zed Author');
  });

  test('prefers relation map over flat columns and honors filterSeriesKeys', () => {
    const rows: SeriesStatsBookRow[] = [
      makeRow({
        id: 'b1',
        title: 'Book 1',
        author: 'Flat Author',
        series: 'Flat Series',
        seriesIndex: '1',
      }),
      makeRow({
        id: 'b2',
        title: 'Book 2',
        author: 'Other Author',
        series: 'Other Series',
        seriesIndex: '12',
      }),
    ];

    const relMap = new Map<string, BookRelationsDTO>([
      [
        'b1',
        {
          authors: [{ id: 'a1', name: 'Relation Author' }],
          narrators: [],
          seriesList: [{ id: 's1', name: 'Relation Series', sequence: '10' }],
        },
      ],
    ]);

    const filtered = computeSeriesStatsFromBooks(rows, relMap, new Set(['relation series']));
    expect(filtered.size).toBe(1);
    expect(filtered.get('relation series')).toEqual({
      maxSequenceInt: 10,
      canonicalAuthor: 'Relation Author',
    });

    // Empty filter set short-circuits to empty map
    expect(computeSeriesStatsFromBooks(rows, relMap, new Set()).size).toBe(0);
  });
});
