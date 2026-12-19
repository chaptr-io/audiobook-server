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
    expect(result.providerErrors).toHaveLength(1);
    expect(result.providerErrors[0]!.provider).toBe('hardcover');
  });
});
