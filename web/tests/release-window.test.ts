import { describe, expect, it } from 'bun:test';
import {
  buildReleaseWindowEntries,
  groupReleaseEntriesBySeries,
  loadReleaseViewSettings,
  type ReleaseEntry,
  saveReleaseViewSettings,
} from '../src/lib/release-window';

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

  it('propagates libraryNames for owned, series-missing, and author-missing entries', () => {
    const res = buildReleaseWindowEntries({
      books: [
        {
          id: 'b1',
          libraryId: 'lib-1',
          title: 'Owned Recent Book',
          author: 'Jane Doe',
          authors: [{ id: 'a1', name: 'Jane Doe' }],
          seriesList: [],
          seriesIndex: null,
          publishedDate: '2026-06-10',
          publishedYear: 2026,
          asin: 'B010',
        } as unknown as Parameters<typeof buildReleaseWindowEntries>[0]['books'][number],
      ],
      seriesMissing: [
        {
          key: 's1:asin:B001',
          seriesId: 's1',
          seriesName: 'Test Series',
          seriesHref: '/series/s1',
          libraryNames: ['Sci-Fi', 'LitRPG'],
          missing: {
            key: 'asin:B001',
            source: 'audible',
            title: 'Series Missing Book',
            sequence: '2',
            sequenceSort: 2,
            authorLabel: 'Jane Doe',
            publishedYear: 2026,
            publishedDate: '2026-06-05',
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
      authorMissing: [
        {
          authorId: 'a2',
          authorName: 'John Smith',
          authorHref: '/authors/a2',
          libraryNames: ['Fantasy'],
          entry: {
            key: 'asin:B003',
            seriesName: null,
            missing: {
              key: 'asin:B003',
              source: 'audible',
              title: 'Author Upcoming Book',
              sequence: null,
              sequenceSort: null,
              authorLabel: 'John Smith',
              publishedYear: 2026,
              publishedDate: '2026-07-10',
              durationSec: 36000,
              coverUrl: null,
              asin: 'B003',
              audibleUrl: 'https://www.audible.com/pd/B003',
              audibleTld: 'com',
              customSearchLinks: [],
              isUpcoming: true,
              isUnmonitored: false,
            },
          },
        },
      ],
      pastDays: 30,
      futureDays: 90,
      libraryNamesById: { 'lib-1': 'Main Library' },
      todayIso,
    });

    expect(res.recent).toHaveLength(2);
    expect(res.recent[0]?.libraryNames).toEqual(['Main Library']);
    expect(res.recent[1]?.libraryNames).toEqual(['Sci-Fi', 'LitRPG']);
    expect(res.upcoming).toHaveLength(1);
    expect(res.upcoming[0]?.libraryNames).toEqual(['Fantasy']);
  });
});

describe('release view settings persistence', () => {
  it('defaults activeTab to recent and persists tab changes', () => {
    const store = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    try {
      expect(loadReleaseViewSettings().activeTab).toBe('recent');
      expect(loadReleaseViewSettings().groupBySeries).toBe(false);
      saveReleaseViewSettings({ activeTab: 'upcoming', groupBySeries: true });
      expect(loadReleaseViewSettings().activeTab).toBe('upcoming');
      expect(loadReleaseViewSettings().groupBySeries).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevStorage,
      });
    }
  });
});

describe('groupReleaseEntriesBySeries', () => {
  const makeMissingEntry = (
    key: string,
    title: string,
    publishedDate: string,
    seriesName: string | null,
    seriesId: string | null = null,
    seriesHref: string | null = null,
    libraryNames: string[] = []
  ): ReleaseEntry => ({
    kind: 'missing',
    key,
    publishedDate,
    daysFromToday: -1,
    title,
    authorLabel: 'Author A',
    seriesId,
    seriesName,
    seriesHref,
    asin: null,
    libraryNames,
    isUnmonitored: false,
    missing: {
      key,
      source: 'audible',
      title,
      sequence: null,
      sequenceSort: null,
      authorLabel: 'Author A',
      publishedYear: 2026,
      publishedDate,
      durationSec: 36000,
      coverUrl: `https://example.com/${key}.jpg`,
      asin: null,
      audibleUrl: `https://www.audible.com/pd/${key}`,
      audibleTld: 'com',
      customSearchLinks: [],
      isUpcoming: false,
      isUnmonitored: false,
    },
  });

  it('collapses 2+ releases in the same series at the first chronological position and keeps singletons individual', () => {
    const entries: ReleaseEntry[] = [
      makeMissingEntry(
        'm1',
        'Chicken 6',
        '2026-06-14',
        'Beware of Chicken',
        's-chicken',
        '/series/s-chicken',
        ['LitRPG']
      ),
      makeMissingEntry('m2', 'Standalone Hit', '2026-06-12', null),
      makeMissingEntry(
        'm3',
        'Solo Series Book',
        '2026-06-11',
        'Solo Series',
        's-solo',
        '/series/s-solo'
      ),
      makeMissingEntry('m4', 'Chicken 5', '2026-06-10', 'beware of chicken', null, '/authors/a1', [
        'Fantasy',
      ]),
    ];

    const items = groupReleaseEntriesBySeries(entries);
    expect(items).toHaveLength(3);

    expect(items[0]?.kind).toBe('series-group');
    if (items[0]?.kind === 'series-group') {
      expect(items[0].group.seriesName).toBe('Beware of Chicken');
      expect(items[0].group.seriesId).toBe('s-chicken');
      expect(items[0].group.seriesHref).toBe('/series/s-chicken');
      expect(items[0].group.publishedDate).toBe('2026-06-14');
      expect(items[0].group.entries).toHaveLength(2);
      expect(items[0].group.missingCount).toBe(2);
      expect(items[0].group.ownedCount).toBe(0);
      expect(items[0].group.libraryNames).toEqual(['LitRPG', 'Fantasy']);
      expect(items[0].group.previewBooks).toHaveLength(2);
    }

    expect(items[1]?.kind).toBe('entry');
    expect(items[2]?.kind).toBe('entry');
  });

  it('caps previewBooks at 4 for 2x2 collages', () => {
    const entries: ReleaseEntry[] = [1, 2, 3, 4, 5].map((n) =>
      makeMissingEntry(
        `m${n}`,
        `Book ${n}`,
        `2026-06-0${n}`,
        'Big Series',
        's-big',
        '/series/s-big'
      )
    );

    const items = groupReleaseEntriesBySeries(entries);
    expect(items).toHaveLength(1);
    expect(items[0]?.kind).toBe('series-group');
    if (items[0]?.kind === 'series-group') {
      expect(items[0].group.entries).toHaveLength(5);
      expect(items[0].group.previewBooks).toHaveLength(4);
    }
  });
});
