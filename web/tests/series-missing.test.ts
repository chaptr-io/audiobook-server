import { describe, expect, test } from 'bun:test';
import {
  countSeriesGridItems,
  filterSeriesGridItems,
  type SeriesGridItem,
} from '../src/lib/series-missing';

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
