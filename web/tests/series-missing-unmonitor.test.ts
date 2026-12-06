import { describe, expect, test } from 'bun:test';
import {
  buildAuthorMissingBookItems,
  getMissingBookUnmonitorKey,
  mergeSeriesBooksWithMissing,
} from '../src/lib/series-missing';

describe('unmonitored missing books helpers', () => {
  test('getMissingBookUnmonitorKey uses asin for Audible items and series-gap for gaps', () => {
    expect(
      getMissingBookUnmonitorKey(
        { asin: 'B08TEST123', sequence: '2', key: 'missing-asin-B08TEST123' },
        'series-1'
      )
    ).toBe('asin:B08TEST123');

    expect(
      getMissingBookUnmonitorKey(
        { asin: null, sequence: '2', key: 'missing-gap-2' },
        'series-1'
      )
    ).toBe('series-gap:series-1:2');
  });

  test('mergeSeriesBooksWithMissing excludes unmonitored books from counts and items by default', () => {
    const audibleMissing = [
      {
        asin: 'B08AAA',
        title: 'Book Two',
        subtitle: null,
        authors: ['Jane Doe'],
        narrators: [],
        sequence: '2',
        coverUrl: null,
        publishedDate: '2020-01-01',
        durationSec: 3600,
        audibleUrl: 'https://www.audible.com/pd/B08AAA',
        region: 'us' as const,
      },
      {
        asin: 'B08BBB',
        title: 'Book Three',
        subtitle: null,
        authors: ['Jane Doe'],
        narrators: [],
        sequence: '3',
        coverUrl: null,
        publishedDate: '2099-01-01',
        durationSec: 3600,
        audibleUrl: 'https://www.audible.com/pd/B08BBB',
        region: 'us' as const,
      },
    ];
    const unmonitoredKeys = new Set(['asin:B08AAA', 'series-gap:s1:4']);

    const hidden = mergeSeriesBooksWithMissing(
      [],
      [4],
      audibleMissing,
      { name: 'Test Series' },
      'us',
      [],
      { seriesId: 's1', unmonitoredKeys, includeUnmonitored: false }
    );
    expect(hidden.missingCount).toBe(0);
    expect(hidden.upcomingCount).toBe(1);
    expect(hidden.unmonitoredCount).toBe(2);
    expect(hidden.items).toHaveLength(1);

    const shown = mergeSeriesBooksWithMissing(
      [],
      [4],
      audibleMissing,
      { name: 'Test Series' },
      'us',
      [],
      { seriesId: 's1', unmonitoredKeys, includeUnmonitored: true }
    );
    expect(shown.missingCount).toBe(0);
    expect(shown.upcomingCount).toBe(1);
    expect(shown.unmonitoredCount).toBe(2);
    expect(shown.items).toHaveLength(3);
    const unmonitoredItems = shown.items.filter(
      (i) => i.kind === 'missing' && i.missing.isUnmonitored
    );
    expect(unmonitoredItems).toHaveLength(2);
  });

  test('buildAuthorMissingBookItems respects unmonitoredKeys and includeUnmonitored', () => {
    const items = [
      {
        asin: 'B08AAA',
        title: 'Standalone One',
        subtitle: null,
        authors: ['Jane Doe'],
        narrators: [],
        seriesName: null,
        sequence: null,
        coverUrl: null,
        publishedDate: '2021-01-01',
        durationSec: 3600,
        audibleUrl: 'https://www.audible.com/pd/B08AAA',
        region: 'us' as const,
      },
    ];
    const unmonitoredKeys = new Set(['asin:B08AAA']);

    expect(
      buildAuthorMissingBookItems(items, [], { unmonitoredKeys, includeUnmonitored: false })
    ).toHaveLength(0);

    const included = buildAuthorMissingBookItems(items, [], {
      unmonitoredKeys,
      includeUnmonitored: true,
    });
    expect(included).toHaveLength(1);
    expect(included[0]?.missing.isUnmonitored).toBe(true);
  });
});
