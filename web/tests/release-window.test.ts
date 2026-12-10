import { describe, expect, it } from 'bun:test';
import { buildReleaseWindowEntries } from '../src/lib/release-window';

describe('buildReleaseWindowEntries', () => {
  const todayIso = '2026-06-15';

  it('filters recent and upcoming entries and evaluates unmonitoredKeys via Set lookup', () => {
    const res = buildReleaseWindowEntries({
      books: [],
      seriesMissing: [
        {
          key: 's1:asin:B001',
          seriesId: 's1',
          seriesName: 'Test Series',
          seriesHref: '/series/s1',
          missing: {
            key: 'asin:B001',
            source: 'audible',
            title: 'Recent Missing Book',
            sequence: '2',
            sequenceSort: 2,
            authorLabel: 'Jane Doe',
            publishedYear: 2026,
            publishedDate: '2026-06-01',
            durationSec: 36000,
            coverUrl: null,
            asin: 'B001',
            audibleUrl: 'https://www.audible.com/pd/B001',
            audibleTld: 'com',
            customSearchLinks: [],
            isUpcoming: false,
            isUnmonitored: false,
          },
        },
        {
          key: 's1:asin:B002',
          seriesId: 's1',
          seriesName: 'Test Series',
          seriesHref: '/series/s1',
          missing: {
            key: 'asin:B002',
            source: 'audible',
            title: 'Upcoming Missing Book',
            sequence: '3',
            sequenceSort: 3,
            authorLabel: 'Jane Doe',
            publishedYear: 2026,
            publishedDate: '2026-07-01',
            durationSec: 36000,
            coverUrl: null,
            asin: 'B002',
            audibleUrl: 'https://www.audible.com/pd/B002',
            audibleTld: 'com',
            customSearchLinks: [],
            isUpcoming: true,
            isUnmonitored: false,
          },
        },
      ],
      authorMissing: [],
      pastDays: 30,
      futureDays: 90,
      sourceFilter: 'missing',
      includeUnmonitored: false,
      unmonitoredKeys: new Set(['asin:B001']),
      todayIso,
    });

    expect(res.unmonitoredInWindowCount).toBe(1);
    expect(res.recent).toHaveLength(0);
    expect(res.upcoming).toHaveLength(1);
    expect(res.upcoming[0]?.kind === 'missing' && res.upcoming[0].isUnmonitored).toBe(false);
  });

  it('includes unmonitored items with isUnmonitored=true when includeUnmonitored is true', () => {
    const res = buildReleaseWindowEntries({
      books: [],
      seriesMissing: [
        {
          key: 's1:asin:B001',
          seriesId: 's1',
          seriesName: 'Test Series',
          seriesHref: '/series/s1',
          missing: {
            key: 'asin:B001',
            source: 'audible',
            title: 'Recent Missing Book',
            sequence: '2',
            sequenceSort: 2,
            authorLabel: 'Jane Doe',
            publishedYear: 2026,
            publishedDate: '2026-06-01',
            durationSec: 36000,
            coverUrl: null,
            asin: 'B001',
            audibleUrl: 'https://www.audible.com/pd/B001',
            audibleTld: 'com',
            customSearchLinks: [],
            isUpcoming: false,
            isUnmonitored: false,
          },
        },
      ],
      authorMissing: [],
      pastDays: 30,
      futureDays: 90,
      sourceFilter: 'missing',
      includeUnmonitored: true,
      unmonitoredKeys: new Set(['asin:B001']),
      todayIso,
    });

    expect(res.unmonitoredInWindowCount).toBe(1);
    expect(res.recent).toHaveLength(1);
    expect(res.recent[0]?.kind === 'missing' && res.recent[0].isUnmonitored).toBe(true);
  });
});
