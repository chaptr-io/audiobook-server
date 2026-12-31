import { describe, expect, test } from 'bun:test';
import type { FetchLike } from './audible';
import { discoverSeriesFromProviders } from './series-discovery';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('discoverSeriesFromProviders', () => {
  test('groups Audible products into series, filters language, deduplicates combos, and counts upcoming', async () => {
    const requestedUrls: string[] = [];
    const fetchFn = async (input: string | URL | Request) => {
      requestedUrls.push(typeof input === 'string' ? input : input.toString());
      return makeJsonResponse({
        products: [
          {
            asin: 'B08V8B2CGV',
            title: 'Dungeon Crawler Carl',
            authors: [{ name: 'Matt Dinniman' }],
            narrators: [{ name: 'Jeff Hays' }],
            publisher_name: 'Soundbooth Theater',
            language: 'english',
            release_date: '2021-02-23',
            product_images: { '500': 'https://m.media-amazon.com/images/carl1.jpg' },
            series: [{ title: 'Dungeon Crawler Carl', sequence: '1' }],
            category_ladders: [
              {
                ladder: [
                  { name: 'Science Fiction & Fantasy' },
                  { name: 'Fantasy' },
                  { name: 'LitRPG' },
                ],
              },
            ],
          },
          {
            asin: 'B09FUT9999',
            title: 'Dungeon Crawler Carl Book 8',
            authors: [{ name: 'Matt Dinniman' }],
            narrators: [{ name: 'Jeff Hays' }],
            publisher_name: 'Soundbooth Theater',
            language: 'english',
            release_date: '2027-05-01',
            product_images: { '500': 'https://m.media-amazon.com/images/carl8.jpg' },
            series: [{ title: 'Dungeon Crawler Carl', sequence: '8' }],
            category_ladders: [
              {
                ladder: [
                  { name: 'Science Fiction & Fantasy' },
                  { name: 'LitRPG' },
                  { name: 'Humorous' },
                ],
              },
            ],
          },
          {
            asin: 'B09COMBO01',
            title: 'Dungeon Crawler Carl Books 1-3 Box Set',
            authors: [{ name: 'Matt Dinniman' }],
            narrators: [{ name: 'Jeff Hays' }],
            language: 'english',
            release_date: '2023-01-01',
            series: [{ title: 'Dungeon Crawler Carl', sequence: '1-3' }],
          },
          {
            asin: 'B09GERMAN1',
            title: 'Dungeon Crawler Carl (Deutsch)',
            authors: [{ name: 'Matt Dinniman' }],
            language: 'german',
            release_date: '2024-01-01',
            series: [{ title: 'Dungeon Crawler Carl', sequence: '1' }],
          },
        ],
      });
    };

    const result = await discoverSeriesFromProviders({
      query: 'Dungeon Crawler Carl',
      region: 'us',
      providers: ['audible'],
      todayIso: '2026-12-18',
      fetchFn: fetchFn as FetchLike,
    });

    expect(result.providerErrors).toEqual([]);
    expect(requestedUrls.length).toBeGreaterThan(0);
    expect(requestedUrls.every((u) => u.includes('category_ladders'))).toBe(true);
    expect(result.candidates).toHaveLength(1);
    const series = result.candidates[0]!;
    expect(series.name).toBe('Dungeon Crawler Carl');
    expect(series.primaryAuthor).toBe('Matt Dinniman');
    expect(series.narrators).toEqual(['Jeff Hays']);
    expect(series.providers).toEqual(['audible']);
    expect(series.genres).toEqual(['Science Fiction & Fantasy']);
    expect(series.tags).toEqual(['LitRPG', 'Fantasy', 'Humorous']);
    expect(series.publisher).toBe('Soundbooth Theater');
    expect(series.bookCount).toBe(2);
    expect(series.releasedCount).toBe(1);
    expect(series.upcomingCount).toBe(1);
    expect(series.coverUrls).toEqual([
      'https://m.media-amazon.com/images/carl1.jpg',
      'https://m.media-amazon.com/images/carl8.jpg',
    ]);
    expect(series.books.map((b) => b.sequence)).toEqual(['1', '8']);
  });

  test('splits identically named series with disjoint authors', async () => {
    const fetchFn = async () =>
      makeJsonResponse({
        products: [
          {
            asin: 'B000000001',
            title: 'Awakening 1',
            authors: [{ name: 'Alice Writer' }],
            language: 'english',
            release_date: '2022-01-01',
            series: [{ title: 'Awakening', sequence: '1' }],
          },
          {
            asin: 'B000000002',
            title: 'Awakening 1',
            authors: [{ name: 'Bob Author' }],
            language: 'english',
            release_date: '2023-01-01',
            series: [{ title: 'Awakening', sequence: '1' }],
          },
        ],
      });

    const result = await discoverSeriesFromProviders({
      query: 'Awakening',
      providers: ['audible'],
      todayIso: '2026-12-18',
      fetchFn: fetchFn as FetchLike,
    });

    expect(result.candidates).toHaveLength(2);
    expect(
      result.candidates.map((c) => c.primaryAuthor ?? '').sort((a, b) => a.localeCompare(b))
    ).toEqual(['Alice Writer', 'Bob Author']);
  });

  test('merges Audible and Hardcover hits and tolerates partial provider errors', async () => {
    let callCount = 0;
    const fetchFn = async (input: string | URL | Request) => {
      callCount++;
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.audible.')) {
        return makeJsonResponse({
          products: [
            {
              asin: 'B01N5AX61W',
              title: 'Unsouled',
              authors: [{ name: 'Will Wight' }],
              narrators: [{ name: 'Travis Baldree' }],
              language: 'english',
              release_date: '2018-09-25',
              series: [{ title: 'Cradle', sequence: '1' }],
            },
          ],
        });
      }
      // Hardcover GraphQL fails on this call
      return new Response('Hardcover error', { status: 502 });
    };

    const result = await discoverSeriesFromProviders({
      query: 'Cradle',
      providers: ['audible', 'hardcover'],
      hardcoverToken: 'test-token',
      todayIso: '2026-12-18',
      fetchFn: fetchFn as FetchLike,
    });

    expect(callCount).toBeGreaterThanOrEqual(2);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]!.name).toBe('Cradle');
    expect(result.candidates[0]!.audibleUrl).toBe('https://www.audible.com/search?keywords=Cradle');
    expect(result.candidates[0]!.hardcoverUrl).toBeNull();
    expect(result.providerErrors).toHaveLength(1);
    expect(result.providerErrors[0]!.provider).toBe('hardcover');
  });

  test('populates direct provider series and book URLs from Audible and Hardcover', async () => {
    const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.audible.')) {
        return makeJsonResponse({
          products: [
            {
              asin: 'B01M1RDL6W',
              title: 'We Are Legion (We Are Bob)',
              authors: [{ name: 'Dennis E. Taylor' }],
              language: 'english',
              release_date: '2016-09-20',
              series: [
                {
                  asin: 'B01N1RDL6W',
                  title: 'Bobiverse',
                  sequence: '1',
                  url: '/series/Bobiverse-Audiobooks/B01N1RDL6W',
                },
              ],
            },
          ],
        });
      }
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      if (rawBody.includes('BooksWithEditions')) {
        return makeJsonResponse({
          data: {
            books: [
              {
                id: 501,
                title: 'Not Till We Are Lost',
                slug: 'not-till-we-are-lost',
                cached_contributors: [{ author: { name: 'Dennis E. Taylor' } }],
                release_year: 2024,
                book_series: [
                  {
                    position: 5,
                    series: { name: 'Bobiverse', slug: 'bobiverse' },
                  },
                ],
                editions: [],
              },
            ],
          },
        });
      }
      return makeJsonResponse({
        data: {
          search: {
            results: {
              hits: [
                {
                  document: {
                    id: 501,
                    title: 'Not Till We Are Lost',
                    author_names: ['Dennis E. Taylor'],
                    release_year: 2024,
                  },
                },
              ],
            },
          },
        },
      });
    };

    const result = await discoverSeriesFromProviders({
      query: 'Bobiverse',
      region: 'us',
      providers: ['audible', 'hardcover'],
      hardcoverToken: 'test-token',
      todayIso: '2026-12-18',
      fetchFn: fetchFn as FetchLike,
    });

    expect(result.providerErrors).toEqual([]);
    expect(result.candidates).toHaveLength(1);
    const series = result.candidates[0]!;
    expect(series.providers).toEqual(['audible', 'hardcover']);
    expect(series.audibleUrl).toBe(
      'https://www.audible.com/series/Bobiverse-Audiobooks/B01N1RDL6W'
    );
    expect(series.hardcoverUrl).toBe('https://hardcover.app/series/bobiverse');
    const hcBook = series.books.find((b) => b.source === 'hardcover');
    expect(hcBook?.hardcoverUrl).toBe('https://hardcover.app/books/not-till-we-are-lost');
  });

  test('excludes decimal sequence books from series coverUrls and prefers Audible covers', async () => {
    const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.audible.')) {
        return makeJsonResponse({
          products: [
            {
              asin: 'B0001',
              title: 'Spellmonger',
              authors: [{ name: 'Terry Mancour' }],
              language: 'english',
              release_date: '2017-02-07',
              product_images: { '500': 'https://audible.example/book1.jpg' },
              series: [{ title: 'Spellmonger', sequence: '1' }],
            },
            {
              asin: 'B0002',
              title: 'Warmage',
              authors: [{ name: 'Terry Mancour' }],
              language: 'english',
              release_date: '2017-05-09',
              product_images: { '500': 'https://audible.example/book2.jpg' },
              series: [{ title: 'Spellmonger', sequence: '2' }],
            },
            {
              asin: 'B0025',
              title: 'The Spellmonger Honeymoon',
              authors: [{ name: 'Terry Mancour' }],
              language: 'english',
              release_date: '2019-10-01',
              product_images: { '500': 'https://audible.example/book2-5.jpg' },
              series: [{ title: 'Spellmonger', sequence: '2.5' }],
            },
            {
              asin: 'B0003',
              title: 'Magelord',
              authors: [{ name: 'Terry Mancour' }],
              language: 'english',
              release_date: '2017-07-25',
              product_images: { '500': 'https://audible.example/book3.jpg' },
              series: [{ title: 'Spellmonger', sequence: '3' }],
            },
            {
              asin: 'B0004',
              title: 'Knights Magi',
              authors: [{ name: 'Terry Mancour' }],
              language: 'english',
              release_date: '2017-11-07',
              product_images: { '500': 'https://audible.example/book4.jpg' },
              series: [{ title: 'Spellmonger', sequence: '4' }],
            },
          ],
        });
      }
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      if (rawBody.includes('BooksWithEditions')) {
        return makeJsonResponse({
          data: {
            books: [
              {
                id: 901,
                title: 'Spellmonger Short Story',
                slug: 'spellmonger-short-story',
                cached_contributors: [{ author: { name: 'Terry Mancour' } }],
                release_year: 2018,
                image: { url: 'https://hardcover.example/novella-1-5.jpg' },
                book_series: [
                  { position: 1.5, series: { name: 'Spellmonger', slug: 'spellmonger' } },
                ],
                editions: [],
              },
            ],
          },
        });
      }
      return makeJsonResponse({
        data: {
          search: {
            results: {
              hits: [
                {
                  document: {
                    id: 901,
                    title: 'Spellmonger Short Story',
                    author_names: ['Terry Mancour'],
                    release_year: 2018,
                  },
                },
              ],
            },
          },
        },
      });
    };

    const result = await discoverSeriesFromProviders({
      query: 'Spellmonger',
      region: 'us',
      providers: ['audible', 'hardcover'],
      hardcoverToken: 'test-token',
      todayIso: '2026-12-18',
      fetchFn: fetchFn as FetchLike,
    });

    expect(result.candidates).toHaveLength(1);
    const series = result.candidates[0]!;
    expect(series.coverUrls).toEqual([
      'https://audible.example/book1.jpg',
      'https://audible.example/book2.jpg',
      'https://audible.example/book3.jpg',
      'https://audible.example/book4.jpg',
    ]);
  });

  test('returns all discovered books without capping at 25', async () => {
    const products = Array.from({ length: 30 }, (_, idx) => ({
      asin: `B00000${String(idx + 1).padStart(4, '0')}`,
      title: `Long Series Book ${idx + 1}`,
      authors: [{ name: 'Prolific Author' }],
      language: 'english',
      release_date: '2020-01-01',
      series: [{ title: 'Long Series', sequence: String(idx + 1) }],
    }));

    const fetchFn = async () => makeJsonResponse({ products });

    const result = await discoverSeriesFromProviders({
      query: 'Long Series',
      providers: ['audible'],
      todayIso: '2026-12-18',
      fetchFn: fetchFn as FetchLike,
    });

    expect(result.candidates).toHaveLength(1);
    const series = result.candidates[0]!;
    expect(series.bookCount).toBe(30);
    expect(series.books).toHaveLength(30);
  });
});
