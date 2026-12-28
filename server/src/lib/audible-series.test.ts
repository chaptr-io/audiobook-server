import { describe, expect, it } from 'bun:test';
import {
  type AudibleAuthorBookItem,
  type AudibleSeriesBookItem,
  countReleasedMissingBooks,
  type FetchLike,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
  inferPreferredLanguage,
  isBoxSetOrComboBook,
  isReleasedAudibleBook,
  mergeHardcoverAuthorBooks,
  normalizeAudibleLanguage,
  searchAudibleAuthorBooks,
  searchAudibleNarratorBooks,
  searchAudibleSeriesBooks,
} from './audible';

describe('searchAudibleSeriesBooks', () => {
  it('filters catalog products to matching series and sorts by sequence', async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B003',
              title: 'Book Three',
              authors: [{ name: 'Jane Author' }],
              narrators: [{ name: 'John Voice' }],
              series: [{ title: 'The Star Chronicles', sequence: '3' }],
              release_date: '2022-05-01',
              runtime_length_min: 600,
              product_images: { '500': 'https://m.media-amazon.com/images/I/book3.jpg' },
            },
            {
              asin: 'B001',
              title: 'Book One',
              authors: [{ name: 'Jane Author' }],
              series: [{ title: 'Star Chronicles', sequence: '1' }],
              release_date: '2020-01-01',
              runtime_length_min: 480,
            },
            {
              asin: 'B999',
              title: 'Unrelated Book',
              authors: [{ name: 'Other Author' }],
              series: [{ title: 'Different Saga', sequence: '1' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const results = await searchAudibleSeriesBooks({
      seriesName: 'Star Chronicles',
      author: 'Jane Author',
      region: 'us',
      fetchFn: mockFetch,
    });

    expect(results).toHaveLength(2);
    expect(results[0]!.asin).toBe('B001');
    expect(results[0]!.sequence).toBe('1');
    expect(results[0]!.audibleUrl).toBe('https://www.audible.com/pd/B001');
    expect(results[1]!.asin).toBe('B003');
    expect(results[1]!.sequence).toBe('3');
    expect(results[1]!.coverUrl).toBe('https://m.media-amazon.com/images/I/book3.jpg');
  });

  it('prefers exact series matches over spinoff substring matches sharing a sequence number', async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B-SPINOFF-3',
              title: 'Agents of Mars',
              authors: [{ name: 'Glynn Stewart' }],
              series: [{ title: "Starship's Mage: Red Falcon", sequence: '3' }],
              release_date: '2018-06-01',
              runtime_length_min: 671,
            },
            {
              asin: 'B-MAIN-3',
              title: 'Voice of Mars',
              authors: [{ name: 'Glynn Stewart' }],
              series: [{ title: "Starship's Mage", sequence: '3' }],
              release_date: '2024-12-10',
              runtime_length_min: 584,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const results = await searchAudibleSeriesBooks({
      seriesName: "Starship's Mage",
      author: 'Glynn Stewart',
      region: 'us',
      fetchFn: mockFetch,
    });

    expect(results).toHaveLength(1);
    expect(results[0]!.asin).toBe('B-MAIN-3');
    expect(results[0]!.title).toBe('Voice of Mars');
    expect(results[0]!.sequence).toBe('3');
  });

  it('matches dramatized series against Audible base series and filters to dramatized editions', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (url) => {
      requestedUrls.push(String(url));
      return new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B-STD-1',
              title: 'Alcatraz Versus the Evil Librarians',
              authors: [{ name: 'Brandon Sanderson' }],
              series: [{ title: 'Alcatraz versus the Evil Librarians', sequence: '1' }],
              publisher_name: 'Recorded Books',
              release_date: '2016-01-01',
              runtime_length_min: 420,
            },
            {
              asin: 'B-GA-1',
              title: 'Alcatraz Versus the Evil Librarians [Dramatized Adaptation]',
              authors: [{ name: 'Brandon Sanderson' }],
              series: [{ title: 'Alcatraz versus the Evil Librarians', sequence: '1' }],
              publisher_name: 'GraphicAudio',
              release_date: '2022-01-01',
              runtime_length_min: 334,
            },
            {
              asin: 'B-GA-2',
              title: "The Scrivener's Bones [Dramatized Adaptation]",
              authors: [{ name: 'Brandon Sanderson' }],
              series: [{ title: 'Alcatraz versus the Evil Librarians', sequence: '2' }],
              publisher_name: 'GraphicAudio',
              release_date: '2022-06-01',
              runtime_length_min: 360,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const dramatizedResults = await searchAudibleSeriesBooks({
      seriesName: 'Alcatraz versus the Evil Librarians',
      author: 'Brandon Sanderson',
      region: 'us',
      edition: 'dramatized',
      fetchFn: mockFetch,
    });

    expect(requestedUrls[0]).toContain('dramatized');
    expect(dramatizedResults.map((r) => r.asin)).toEqual(['B-GA-1', 'B-GA-2']);
    expect(dramatizedResults.every((r) => r.dramatized === true)).toBe(true);
    expect(dramatizedResults[0]!.title).toBe('Alcatraz Versus the Evil Librarians');

    const standardResults = await searchAudibleSeriesBooks({
      seriesName: 'Alcatraz versus the Evil Librarians',
      author: 'Brandon Sanderson',
      region: 'us',
      edition: 'standard',
      fetchFn: mockFetch,
    });
    expect(standardResults.map((r) => r.asin)).toEqual(['B-STD-1']);
    expect(standardResults[0]!.dramatized).toBe(false);
  });

  it('falls back to substring series matches when no exact match exists', async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B-SUB-1',
              title: 'First Entry',
              authors: [{ name: 'Author A' }],
              series: [{ title: 'Galactic Empire: Origins', sequence: '1' }],
              release_date: '2021-01-01',
              runtime_length_min: 500,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const results = await searchAudibleSeriesBooks({
      seriesName: 'Galactic Empire',
      author: 'Author A',
      region: 'us',
      fetchFn: mockFetch,
    });

    expect(results).toHaveLength(1);
    expect(results[0]!.asin).toBe('B-SUB-1');
  });
});

describe('filterMissingAudibleSeriesBooks', () => {
  const audibleBooks: AudibleSeriesBookItem[] = [
    {
      asin: 'B001',
      title: 'First Book',
      subtitle: null,
      authors: ['Author A'],
      narrators: [],
      sequence: '1',
      coverUrl: null,
      publishedDate: '2020-01-01',
      durationSec: 36000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/B001',
    },
    {
      asin: 'B002',
      title: 'Second Book',
      subtitle: null,
      authors: ['Author A'],
      narrators: [],
      sequence: '2',
      coverUrl: null,
      publishedDate: '2021-01-01',
      durationSec: 36000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/B002',
    },
    {
      asin: 'B003',
      title: 'Third Book',
      subtitle: null,
      authors: ['Author A'],
      narrators: [],
      sequence: '3',
      coverUrl: null,
      publishedDate: '2022-01-01',
      durationSec: 36000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/B003',
    },
    {
      asin: 'B003-ALT',
      title: 'Third Book (Abridged)',
      subtitle: null,
      authors: ['Author A'],
      narrators: [],
      sequence: '3',
      coverUrl: null,
      publishedDate: '2022-01-01',
      durationSec: 18000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/B003-ALT',
    },
    {
      asin: 'B004',
      title: 'Fourth Book',
      subtitle: null,
      authors: ['Author A'],
      narrators: [],
      sequence: '4',
      coverUrl: null,
      publishedDate: '2023-01-01',
      durationSec: 36000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/B004',
    },
  ];

  it('excludes owned books by ASIN, sequence, omnibus range, and deduplicates editions', () => {
    const missing = filterMissingAudibleSeriesBooks(audibleBooks, [
      { asin: 'B001', sequence: '1', title: 'First Book' },
      { asin: null, sequence: '2', title: 'Different Local Title' },
    ]);

    expect(missing.map((b) => b.asin)).toEqual(['B003', 'B004']);
  });
});

describe('isReleasedAudibleBook & countReleasedMissingBooks', () => {
  it('distinguishes released books from future pre-orders', () => {
    expect(isReleasedAudibleBook('2026-11-28', '2026-11-29')).toBe(true);
    expect(isReleasedAudibleBook('2026-11-29', '2026-11-29')).toBe(true);
    expect(isReleasedAudibleBook('2026-12-01', '2026-11-29')).toBe(false);
    expect(isReleasedAudibleBook(null, '2026-11-29')).toBe(true);
    expect(
      countReleasedMissingBooks(
        [{ publishedDate: '2025-01-01' }, { publishedDate: '2027-06-15' }, { publishedDate: null }],
        '2026-11-29'
      )
    ).toBe(2);
  });
});

describe('filterMissingAudibleAuthorBooks', () => {
  const audibleAuthorBooks: AudibleAuthorBookItem[] = [
    {
      asin: 'A001',
      title: 'Owned Series Book 1',
      subtitle: null,
      authors: ['Author A'],
      narrators: [],
      seriesName: 'First Series',
      sequence: '1',
      coverUrl: null,
      publishedDate: '2020-01-01',
      durationSec: 36000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/A001',
    },
    {
      asin: 'A002',
      title: 'Owned Series Book 2',
      subtitle: null,
      authors: ['Author A'],
      narrators: [],
      seriesName: 'First Series',
      sequence: '2',
      coverUrl: null,
      publishedDate: '2021-01-01',
      durationSec: 36000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/A002',
    },
    {
      asin: 'A002-ALT',
      title: 'Owned Series Book 2 (Abridged)',
      subtitle: null,
      authors: ['Author A'],
      narrators: [],
      seriesName: 'First Series',
      sequence: '2',
      coverUrl: null,
      publishedDate: '2021-01-01',
      durationSec: 18000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/A002-ALT',
    },
    {
      asin: 'U001',
      title: 'Unowned Series Book 1',
      subtitle: null,
      authors: ['Author A'],
      narrators: [],
      seriesName: 'Brand New Series',
      sequence: '1',
      coverUrl: null,
      publishedDate: '2022-01-01',
      durationSec: 36000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/U001',
    },
    {
      asin: 'S001',
      title: 'Standalone Novel',
      subtitle: null,
      authors: ['Author A'],
      narrators: [],
      seriesName: null,
      sequence: null,
      coverUrl: null,
      publishedDate: '2023-01-01',
      durationSec: 30000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/S001',
    },
    {
      asin: 'S001-ALT',
      title: 'Standalone Novel',
      subtitle: 'Special Edition',
      authors: ['Author A'],
      narrators: [],
      seriesName: null,
      sequence: null,
      coverUrl: null,
      publishedDate: '2023-01-01',
      durationSec: 30000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/S001-ALT',
    },
  ];

  it('keeps missing books from owned series, unowned series, and standalones while deduplicating editions', () => {
    const missing = filterMissingAudibleAuthorBooks(audibleAuthorBooks, [
      {
        asin: 'A001',
        title: 'Owned Series Book 1',
        series: [{ name: 'First Series', sequence: '1' }],
      },
    ]);

    expect(missing.map((b) => b.asin)).toEqual(['A002', 'U001', 'S001']);
  });
});

describe('Audible language filtering', () => {
  it('normalizes language names and ISO codes and infers preferred language with region fallback', () => {
    expect(normalizeAudibleLanguage('English')).toBe('english');
    expect(normalizeAudibleLanguage('en-US')).toBe('english');
    expect(normalizeAudibleLanguage('de')).toBe('german');
    expect(normalizeAudibleLanguage('Deutsch')).toBe('german');
    expect(normalizeAudibleLanguage(null)).toBeNull();

    expect(inferPreferredLanguage(['en-US', 'English', null], 'us')).toBe('english');
    expect(inferPreferredLanguage(['de', 'Deutsch', 'en'], 'us')).toBe('german');
    expect(inferPreferredLanguage([null, undefined, ''], 'us')).toBe('english');
    expect(inferPreferredLanguage([], 'de')).toBe('german');
  });

  it('excludes foreign-language editions on series lookup so English edition is not shadowed by alphabetical title sort', async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B0GERMAN9',
              title: 'Das Siebente Reich: Teil 2',
              language: 'german',
              authors: [{ name: 'Michael Chatfield' }],
              series: [{ title: 'The Ten Realms', sequence: '9' }],
            },
            {
              asin: 'B0ENGLISH9',
              title: 'The Seventh Realm, Part 2',
              language: 'english',
              authors: [{ name: 'Michael Chatfield' }],
              series: [{ title: 'The Ten Realms', sequence: '9' }],
            },
            {
              asin: 'B0NOLANG10',
              title: 'The Eighth Realm',
              authors: [{ name: 'Michael Chatfield' }],
              series: [{ title: 'The Ten Realms', sequence: '10' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const results = await searchAudibleSeriesBooks({
      seriesName: 'The Ten Realms',
      author: 'Michael Chatfield',
      region: 'us',
      fetchFn: mockFetch,
    });

    expect(results.map((b) => b.asin)).toEqual(['B0ENGLISH9', 'B0NOLANG10']);

    const germanResults = await searchAudibleSeriesBooks({
      seriesName: 'The Ten Realms',
      author: 'Michael Chatfield',
      region: 'us',
      language: 'de',
      fetchFn: mockFetch,
    });

    expect(germanResults.map((b) => b.asin)).toEqual(['B0GERMAN9', 'B0NOLANG10']);
  });

  it('excludes foreign-language editions on author lookup', async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B0GERMAN9',
              title: 'Das Siebente Reich: Teil 2',
              language: 'german',
              authors: [{ name: 'Michael Chatfield' }],
              series: [{ title: 'The Ten Realms', sequence: '9' }],
            },
            {
              asin: 'B0ENGLISH9',
              title: 'The Seventh Realm, Part 2',
              language: 'english',
              authors: [{ name: 'Michael Chatfield' }],
              series: [{ title: 'The Ten Realms', sequence: '9' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const results = await searchAudibleAuthorBooks({
      authorName: 'Michael Chatfield',
      region: 'us',
      fetchFn: mockFetch,
    });

    expect(results.map((b) => b.asin)).toEqual(['B0ENGLISH9']);
  });
});

describe('box set and combo book filtering', () => {
  const makeSeriesItem = (
    overrides: Partial<AudibleSeriesBookItem> & Pick<AudibleSeriesBookItem, 'asin' | 'title'>
  ): AudibleSeriesBookItem => ({
    subtitle: null,
    authors: ['John Hindmarsh'],
    narrators: ['Shawn Compton'],
    sequence: null,
    coverUrl: null,
    publishedDate: '2024-01-30',
    durationSec: 36000,
    region: 'us',
    audibleUrl: `https://www.audible.com/pd/${overrides.asin}`,
    ...overrides,
  });

  it('detects box sets, omnibuses, and multi-book ranges without flagging normal books', () => {
    expect(isBoxSetOrComboBook({ title: 'Jack Foster Space Opera Box Set', sequence: '1-3' })).toBe(
      true
    );
    expect(isBoxSetOrComboBook({ title: 'The Complete Trilogy', sequence: null })).toBe(true);
    expect(isBoxSetOrComboBook({ title: 'Star Saga Omnibus', sequence: null })).toBe(true);
    expect(isBoxSetOrComboBook({ title: 'Star Saga', subtitle: 'Books 1-3', sequence: null })).toBe(
      true
    );
    expect(isBoxSetOrComboBook({ title: 'Star Saga 3-in-1', sequence: null })).toBe(true);
    expect(isBoxSetOrComboBook({ title: 'Two-Pack', sequence: '1 & 2' })).toBe(true);

    // Negative cases: individual books, decimal novellas, short story collections
    expect(isBoxSetOrComboBook({ title: 'Violent Graduation', sequence: '1' })).toBe(false);
    expect(isBoxSetOrComboBook({ title: 'Side Story', sequence: '1.5' })).toBe(false);
    expect(
      isBoxSetOrComboBook({ title: 'Arcanum Unbounded: The Cosmere Collection', sequence: null })
    ).toBe(false);
  });

  it('prefers individual Book #1 over #1-3 Box Set even when the box set sorts alphabetically first', () => {
    const audibleBooks: AudibleSeriesBookItem[] = [
      makeSeriesItem({
        asin: 'B-BOX-1-3',
        title: 'Jack Foster Space Opera Box Set',
        sequence: '1-3',
        durationSec: 115920,
      }),
      makeSeriesItem({
        asin: 'B-BOOK-1',
        title: 'Violent Graduation',
        sequence: '1',
      }),
      makeSeriesItem({
        asin: 'B-BOOK-2',
        title: 'Rescue the Princess',
        sequence: '2',
      }),
      makeSeriesItem({
        asin: 'B-BOOK-3',
        title: "Jack's Planet",
        sequence: '3',
      }),
      makeSeriesItem({
        asin: 'B-COMPLETE',
        title: 'Jack Foster Space Opera Complete Series',
        sequence: null,
      }),
    ];

    const missing = filterMissingAudibleSeriesBooks(audibleBooks, [
      { asin: 'B-BOOK-2', sequence: '2', title: 'Rescue the Princess' },
      { asin: 'B-BOOK-3', sequence: '3', title: "Jack's Planet" },
    ]);

    expect(missing.map((b) => b.asin)).toEqual(['B-BOOK-1']);
  });

  it('falls back to a box set if it covers a book with no individual Audible listing', () => {
    const audibleBooks: AudibleSeriesBookItem[] = [
      makeSeriesItem({
        asin: 'B-BOX-1-3',
        title: 'Jack Foster Space Opera Box Set',
        sequence: '1-3',
      }),
      makeSeriesItem({
        asin: 'B-BOOK-2',
        title: 'Rescue the Princess',
        sequence: '2',
      }),
      makeSeriesItem({
        asin: 'B-BOOK-3',
        title: "Jack's Planet",
        sequence: '3',
      }),
    ];

    const missing = filterMissingAudibleSeriesBooks(audibleBooks, [
      { asin: 'B-BOOK-2', sequence: '2', title: 'Rescue the Princess' },
      { asin: 'B-BOOK-3', sequence: '3', title: "Jack's Planet" },
    ]);

    expect(missing.map((b) => b.asin)).toEqual(['B-BOX-1-3']);
  });

  it('ignores a box set when all of its covered books are already owned', () => {
    const audibleBooks: AudibleSeriesBookItem[] = [
      makeSeriesItem({
        asin: 'B-BOX-1-3',
        title: 'Jack Foster Space Opera Box Set',
        sequence: '1-3',
      }),
    ];

    const missing = filterMissingAudibleSeriesBooks(audibleBooks, [
      { asin: 'B-BOOK-1', sequence: '1', title: 'Violent Graduation' },
      { asin: 'B-BOOK-2', sequence: '2', title: 'Rescue the Princess' },
      { asin: 'B-BOOK-3', sequence: '3', title: "Jack's Planet" },
    ]);

    expect(missing).toEqual([]);
  });

  it('ignores series and standalone box sets on author lookup when individual books exist', () => {
    const audibleAuthorBooks: AudibleAuthorBookItem[] = [
      {
        ...makeSeriesItem({
          asin: 'B-BOX-1-3',
          title: 'Jack Foster Space Opera Box Set',
          sequence: '1-3',
        }),
        seriesName: 'Jack Foster Space Opera',
      },
      {
        ...makeSeriesItem({
          asin: 'B-BOOK-1',
          title: 'Violent Graduation',
          sequence: '1',
        }),
        seriesName: 'Jack Foster Space Opera',
      },
      {
        ...makeSeriesItem({
          asin: 'B-OMNIBUS',
          title: 'John Hindmarsh Sci-Fi Box Set',
          sequence: null,
        }),
        seriesName: null,
      },
    ];

    const missing = filterMissingAudibleAuthorBooks(audibleAuthorBooks, [
      {
        asin: 'B-BOOK-2',
        title: 'Rescue the Princess',
        series: [{ name: 'Jack Foster Space Opera', sequence: '2' }],
      },
      {
        asin: 'B-BOOK-3',
        title: "Jack's Planet",
        series: [{ name: 'Jack Foster Space Opera', sequence: '3' }],
      },
    ]);

    expect(missing.map((b) => b.asin)).toEqual(['B-BOOK-1']);
  });

  it('does not hide numbered missing books when every book in the series shares the same title', () => {
    const audibleBooks = [
      {
        asin: 'B-HC-1',
        title: "The Hunter's Code",
        subtitle: 'Book 1',
        authors: ['Yuri Vinokuroff'],
        narrators: [],
        sequence: '1',
        coverUrl: 'https://m.media-amazon.com/images/I/hc1.jpg',
        publishedYear: 2024,
        publishedDate: '2024-01-01',
        durationSec: 30000,
        region: 'us' as const,
        audibleUrl: 'https://www.audible.com/pd/B-HC-1',
      },
      {
        asin: 'B-HC-8',
        title: "The Hunter's Code",
        subtitle: 'Book 8',
        authors: ['Yuri Vinokuroff'],
        narrators: [],
        sequence: '8',
        coverUrl: 'https://m.media-amazon.com/images/I/hc8.jpg',
        publishedYear: 2025,
        publishedDate: '2025-06-01',
        durationSec: 30000,
        region: 'us' as const,
        audibleUrl: 'https://www.audible.com/pd/B-HC-8',
      },
      {
        asin: 'B-HC-12',
        title: "The Hunter's Code",
        subtitle: 'Book 12',
        authors: ['Yuri Vinokuroff'],
        narrators: [],
        sequence: '12',
        coverUrl: 'https://m.media-amazon.com/images/I/hc12.jpg',
        publishedYear: 2026,
        publishedDate: '2026-08-11',
        durationSec: 31020,
        region: 'us' as const,
        audibleUrl: 'https://www.audible.com/pd/B-HC-12',
      },
    ];

    const missing = filterMissingAudibleSeriesBooks(audibleBooks, [
      { asin: 'B-HC-1', title: "The Hunter's Code", sequence: '1' },
    ]);

    expect(missing.map((b) => b.asin)).toEqual(['B-HC-8', 'B-HC-12']);
  });

  it('searchAudibleAuthorBooks also queries -ReleaseDate to discover upcoming pre-orders', async () => {
    const requestedSorts: string[] = [];
    const results = await searchAudibleAuthorBooks({
      authorName: 'Glynn Stewart',
      region: 'us',
      maxPages: 1,
      fetchFn: async (input) => {
        const url = new URL(String(input));
        const sort = url.searchParams.get('products_sort_by') ?? '';
        requestedSorts.push(sort);
        if (sort === '-ReleaseDate') {
          return Response.json({
            products: [
              {
                asin: 'B0UPCOMING1',
                title: 'Future Star',
                authors: [{ name: 'Glynn Stewart' }],
                release_date: '2099-05-01',
                language: 'english',
                series: [{ title: "Starship's Mage", sequence: '21' }],
              },
            ],
          });
        }
        return Response.json({
          products: [
            {
              asin: 'B0RELEASED1',
              title: "Starship's Mage",
              authors: [{ name: 'Glynn Stewart' }],
              release_date: '2016-01-01',
              language: 'english',
              series: [{ title: "Starship's Mage", sequence: '1' }],
            },
          ],
        });
      },
    });

    expect(requestedSorts).toEqual(['Relevance', '-ReleaseDate']);
    expect(results.map((b) => b.asin)).toEqual(['B0RELEASED1', 'B0UPCOMING1']);
  });

  it('mergeHardcoverAuthorBooks appends unique Hardcover upcoming books and deduplicates against Audible', () => {
    const audibleBooks = [
      {
        asin: 'B0AUDIBLE1',
        title: 'Existing Book',
        subtitle: null,
        authors: ['Glynn Stewart'],
        narrators: ['Jeffrey Kafer'],
        seriesName: 'Castle Federation',
        sequence: '1',
        coverUrl: null,
        publishedDate: '2020-01-01',
        durationSec: 36000,
        rating: 4.5,
        ratingCount: 100,
        language: 'english',
        region: 'us' as const,
        audibleUrl: 'https://www.audible.com/pd/B0AUDIBLE1',
      },
    ];

    const merged = mergeHardcoverAuthorBooks(
      audibleBooks,
      [
        {
          hardcoverBookId: 101,
          asin: 'B0AUDIBLE1',
          title: 'Existing Book',
          subtitle: null,
          slug: 'existing-book',
          authors: ['Glynn Stewart'],
          seriesName: 'Castle Federation',
          sequence: '1',
          coverUrl: null,
          publishedDate: '2020-01-01',
          durationSec: 36000,
          rating: 4.4,
          ratingCount: 50,
        },
        {
          hardcoverBookId: 202,
          asin: null,
          title: 'Upcoming Hardcover Exclusive',
          subtitle: null,
          slug: 'upcoming-hardcover-exclusive',
          authors: ['Glynn Stewart'],
          seriesName: 'Castle Federation',
          sequence: '7',
          coverUrl: 'https://assets.hardcover.app/cover.jpg',
          publishedDate: '2099-09-15',
          durationSec: null,
          rating: null,
          ratingCount: null,
        },
      ],
      'us'
    );

    expect(merged).toHaveLength(2);
    expect(merged[1]).toMatchObject({
      asin: 'hc:202',
      title: 'Upcoming Hardcover Exclusive',
      seriesName: 'Castle Federation',
      sequence: '7',
      publishedDate: '2099-09-15',
      audibleUrl: 'https://hardcover.app/books/upcoming-hardcover-exclusive',
    });
  });
});

describe('searchAudibleNarratorBooks', () => {
  it('queries Audible by narrator, merges -ReleaseDate upcoming results, and filters by narrator/language', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (url) => {
      const urlStr = String(url);
      requestedUrls.push(urlStr);
      if (urlStr.includes('products_sort_by=-ReleaseDate')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0UPCOMING1',
                title: 'Future Dungeon',
                authors: [{ name: 'Matt Dinniman' }],
                narrators: [{ name: 'Jeff Hays' }, { name: 'Annie Ellicott' }],
                series: [{ title: 'Dungeon Crawler Carl', sequence: '8' }],
                language: 'english',
                release_date: '2027-06-15',
                runtime_length_min: 900,
              },
              {
                asin: 'B0RELEASED1',
                title: 'Already Seen Book',
                authors: [{ name: 'Matt Dinniman' }],
                narrators: [{ name: 'Jeff Hays' }],
                series: [{ title: 'Dungeon Crawler Carl', sequence: '1' }],
                language: 'english',
                release_date: '2021-02-01',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B0RELEASED1',
              title: 'Already Seen Book',
              authors: [{ name: 'Matt Dinniman' }],
              narrators: [{ name: 'Jeff Hays' }],
              series: [{ title: 'Dungeon Crawler Carl', sequence: '1' }],
              language: 'english',
              release_date: '2021-02-01',
              runtime_length_min: 810,
              rating: {
                overall_distribution: { display_average_rating: '4.9', num_ratings: 12000 },
              },
            },
            {
              asin: 'B0GERMAN01',
              title: 'Deutsche Ausgabe',
              authors: [{ name: 'Matt Dinniman' }],
              narrators: [{ name: 'Jeff Hays' }],
              language: 'german',
              release_date: '2024-01-01',
            },
            {
              asin: 'B0OTHERNAR',
              title: 'Wrong Narrator Book',
              authors: [{ name: 'Matt Dinniman' }],
              narrators: [{ name: 'Someone Else' }],
              language: 'english',
              release_date: '2024-01-01',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const results = await searchAudibleNarratorBooks({
      narratorName: 'Jeff Hays',
      region: 'us',
      language: 'en',
      fetchFn: mockFetch,
    });

    expect(requestedUrls.some((u) => u.includes('narrator=Jeff+Hays'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('products_sort_by=-ReleaseDate'))).toBe(true);
    expect(results.map((r) => r.asin)).toEqual(['B0RELEASED1', 'B0UPCOMING1']);
    expect(results[0]!.rating).toBe(4.9);
    expect(results[1]!.narrators).toEqual(['Jeff Hays', 'Annie Ellicott']);
    expect(results[1]!.publishedDate).toBe('2027-06-15');
  });

  it('matches narrator initials and spacing variations', async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B0RCBRAY01',
              title: 'Columbus Day',
              authors: [{ name: 'Craig Alanson' }],
              narrators: [{ name: 'R. C. Bray' }],
              language: 'english',
              release_date: '2016-10-01',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const results = await searchAudibleNarratorBooks({
      narratorName: 'R.C. Bray',
      region: 'us',
      fetchFn: mockFetch,
    });

    expect(results).toHaveLength(1);
    expect(results[0]!.asin).toBe('B0RCBRAY01');
  });
});
