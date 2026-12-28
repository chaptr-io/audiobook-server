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
      getMissingBookUnmonitorKey({ asin: null, sequence: '2', key: 'missing-gap-2' }, 'series-1')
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

  test('mergeSeriesBooksWithMissing replaces synthetic gap placeholder when a tracked book covers that sequence', () => {
    const result = mergeSeriesBooksWithMissing(
      [],
      [1, 3],
      [],
      { name: 'Alcatraz vs the Evil Librarians', author: 'Brandon Sanderson' },
      'us',
      [],
      {
        seriesId: 'series-alcatraz',
        trackedBooks: [
          {
            id: 'tb-1',
            libraryId: 'lib-1',
            title: 'Alcatraz vs. the Evil Librarians',
            subtitle: null,
            authors: ['Brandon Sanderson'],
            narrators: [],
            seriesName: 'Alcatraz vs the Evil Librarians',
            seriesSequence: '1',
            description: null,
            publishedDate: '2007-01-01',
            publishedYear: 2007,
            coverUrl: 'https://example.com/alcatraz-1.jpg',
            asin: null,
            isbn: null,
            externalId: null,
            audibleUrl: null,
            durationSec: null,
            rating: null,
            ratingCount: null,
            region: 'us',
            source: 'hardcover',
            isUpcoming: false,
            existingSeriesId: 'series-alcatraz',
            createdAt: '2026-12-27T00:00:00.000Z',
            updatedAt: '2026-12-27T00:00:00.000Z',
          },
        ],
      }
    );

    expect(result.missingCount).toBe(2);
    expect(result.items).toHaveLength(2);
    expect(
      result.items.map((i) => (i.kind === 'missing' ? i.missing.title : i.book.title))
    ).toEqual(['Alcatraz vs. the Evil Librarians', 'Book #3']);
    expect(
      result.items.some((i) => i.kind === 'missing' && i.missing.key === 'missing-gap-1')
    ).toBe(false);
    expect(result.items[0]?.kind === 'missing' && result.items[0].missing.trackedBookId).toBe(
      'tb-1'
    );
  });

  test('mergeSeriesBooksWithMissing enriches matching Audible missing book with trackedBookId and keeps it monitored', () => {
    const audibleMissing = [
      {
        asin: 'B08AAA',
        title: 'Book One',
        subtitle: null,
        authors: ['Jane Doe'],
        narrators: [],
        sequence: '1',
        coverUrl: null,
        publishedDate: '2020-01-01',
        durationSec: 3600,
        audibleUrl: 'https://www.audible.com/pd/B08AAA',
        region: 'us' as const,
      },
    ];
    const result = mergeSeriesBooksWithMissing(
      [],
      [1],
      audibleMissing,
      { name: 'Test Series' },
      'us',
      [],
      {
        seriesId: 's1',
        unmonitoredKeys: new Set(['asin:B08AAA']),
        includeUnmonitored: false,
        trackedBooks: [
          {
            id: 'tb-aaa',
            libraryId: 'lib-1',
            title: 'Book One',
            subtitle: null,
            authors: ['Jane Doe'],
            narrators: ['Narrator A'],
            seriesName: 'Test Series',
            seriesSequence: '1',
            description: null,
            publishedDate: '2020-01-01',
            publishedYear: 2020,
            coverUrl: null,
            asin: 'B08AAA',
            isbn: null,
            externalId: null,
            audibleUrl: 'https://www.audible.com/pd/B08AAA',
            durationSec: 3600,
            rating: null,
            ratingCount: null,
            region: 'us',
            source: 'audible',
            isUpcoming: false,
            existingSeriesId: 's1',
            createdAt: '2026-12-27T00:00:00.000Z',
            updatedAt: '2026-12-27T00:00:00.000Z',
          },
        ],
      }
    );

    expect(result.missingCount).toBe(1);
    expect(result.unmonitoredCount).toBe(0);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.kind === 'missing' && result.items[0].missing.trackedBookId).toBe(
      'tb-aaa'
    );
    expect(result.items[0]?.kind === 'missing' && result.items[0].missing.narrators).toEqual([
      'Narrator A',
    ]);
  });
});
