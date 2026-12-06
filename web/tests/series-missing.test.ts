import { describe, expect, test } from 'bun:test';
import { collectUpcomingSeriesReleases } from '../src/lib/series-missing';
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
