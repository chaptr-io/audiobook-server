import { describe, expect, test } from 'bun:test';
import {
  collectUpcomingSeriesReleases,
  countSeriesGridItems,
  filterSeriesGridItems,
  type SeriesGridItem,
} from '../src/lib/series-missing';
import type { AudibleMissingBook } from '../src/types/api';

function makeBook(overrides: Partial<AudibleMissingBook>): AudibleMissingBook {
  return {
    asin: 'B000000001',
    title: 'Sample Upcoming Book',
    subtitle: null,
    authors: ['Jane Author'],
    narrators: ['John Narrator'],
    sequence: '4',
    coverUrl: 'https://example.com/cover.jpg',
    publishedDate: '2027-03-15',
    durationSec: 36000,
    region: 'us',
    audibleUrl: 'https://www.audible.com/pd/B000000001',
    ...overrides,
  };
}

describe('collectUpcomingSeriesReleases', () => {
  const todayIso = '2026-12-03';

  test('collects only future releases and sorts soonest first', () => {
    const result = collectUpcomingSeriesReleases(
      [
        {
          id: 'series-a',
          name: 'Alpha Series',
          ignoreMissingReleased: false,
          audibleMissingBooks: [
            makeBook({ asin: 'B001', title: 'Later Book', publishedDate: '2027-06-01' }),
            makeBook({ asin: 'B002', title: 'Past Book', publishedDate: '2026-11-01' }),
            makeBook({ asin: 'B003', title: 'Today Book', publishedDate: '2026-12-03' }),
          ],
        },
        {
          id: 'series-b',
          name: 'Beta Series',
          ignoreMissingReleased: false,
          audibleMissingBooks: [
            makeBook({ asin: 'B004', title: 'Sooner Book', publishedDate: '2027-01-10' }),
          ],
        },
      ],
      [],
      { todayIso }
    );

    expect(result.map((r) => r.item.asin)).toEqual(['B004', 'B001']);
    expect(result[0]?.seriesId).toBe('series-b');
    expect(result[0]?.seriesName).toBe('Beta Series');
    expect(result[0]?.item.isUpcoming).toBe(true);
    expect(result[1]?.seriesId).toBe('series-a');
  });

  test('excludes series with ignoreMissingReleased, unmonitored ASINs, and duplicate ASINs', () => {
    const result = collectUpcomingSeriesReleases(
      [
        {
          id: 'series-ignored',
          name: 'Ignored Series',
          ignoreMissingReleased: true,
          audibleMissingBooks: [
            makeBook({ asin: 'B010', title: 'Ignored Book', publishedDate: '2027-02-01' }),
          ],
        },
        {
          id: 'series-1',
          name: 'First Series',
          ignoreMissingReleased: false,
          audibleMissingBooks: [
            makeBook({ asin: 'B011', title: 'Unmonitored Book', publishedDate: '2027-02-02' }),
            makeBook({ asin: 'B012', title: 'Shared Book', publishedDate: '2027-02-03' }),
          ],
        },
        {
          id: 'series-2',
          name: 'Second Series',
          ignoreMissingReleased: false,
          audibleMissingBooks: [
            makeBook({ asin: 'B012', title: 'Shared Book', publishedDate: '2027-02-03' }),
          ],
        },
      ],
      [],
      {
        todayIso,
        unmonitoredKeys: new Set(['asin:B011']),
      }
    );

    expect(result).toHaveLength(1);
    expect(result[0]?.item.asin).toBe('B012');
    expect(result[0]?.seriesId).toBe('series-1');
  });
});

function makeOwnedGridItem(key: string, sequence: string | null): SeriesGridItem {
  return {
    kind: 'owned',
    key,
    book: {
      id: key,
      sequence,
    } as SeriesGridItem extends { kind: 'owned'; book: infer B } ? B : never,
    sequenceSort: sequence ? Number.parseFloat(sequence) : Number.POSITIVE_INFINITY,
    originalIndex: 0,
  };
}

function makeMissingGridItem(key: string, isUpcoming: boolean): SeriesGridItem {
  return {
    kind: 'missing',
    key,
    missing: {
      key,
      sequence: '3',
      sequenceSort: 3,
      title: isUpcoming ? 'Upcoming Book' : 'Missing Book',
      authorLabel: null,
      coverUrl: null,
      publishedDate: null,
      publishedYear: null,
      durationSec: null,
      audibleUrl: `https://www.audible.com/search?keywords=${encodeURIComponent(key)}`,
      audibleTld: 'com',
      customSearchLinks: [],
      source: 'audible',
      asin: null,
      isUpcoming,
      isUnmonitored: false,
    },
    sequenceSort: 3,
    originalIndex: 0,
  };
}

describe('countSeriesGridItems & filterSeriesGridItems', () => {
  const items: SeriesGridItem[] = [
    makeOwnedGridItem('owned-1', '1'),
    makeOwnedGridItem('owned-1.5', '1.5'),
    makeOwnedGridItem('owned-unnumbered-null', null),
    makeOwnedGridItem('owned-unnumbered-blank', '   '),
    makeMissingGridItem('missing-1', false),
    makeMissingGridItem('upcoming-1', true),
  ];

  test('counts missing, upcoming, and all items', () => {
    expect(countSeriesGridItems(items)).toEqual({
      all: 6,
      missing: 1,
      upcoming: 1,
    });
  });

  test('filters items by each SeriesBookFilter value', () => {
    expect(filterSeriesGridItems(items, 'all').map((i) => i.key)).toEqual([
      'owned-1',
      'owned-1.5',
      'owned-unnumbered-null',
      'owned-unnumbered-blank',
      'missing-1',
      'upcoming-1',
    ]);
    expect(filterSeriesGridItems(items, 'missing').map((i) => i.key)).toEqual(['missing-1']);
    expect(filterSeriesGridItems(items, 'upcoming').map((i) => i.key)).toEqual(['upcoming-1']);
  });
});
