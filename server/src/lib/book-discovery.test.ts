import { describe, expect, test } from 'bun:test';
import type { FetchLike } from './audible';
import { discoverBooksFromProviders } from './book-discovery';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('discoverBooksFromProviders', () => {
  test('discovers standalone and single series books, filters language, detects upcoming, and merges Audible + Hardcover', async () => {
    const requestedAudibleUrls: string[] = [];
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.audible.')) {
        requestedAudibleUrls.push(url);
        return makeJsonResponse({
          products: [
            {
              asin: 'B08G9PRS1K',
              title: 'Project Hail Mary',
              subtitle: 'A Novel',
              authors: [{ name: 'Andy Weir' }],
              narrators: [{ name: 'Ray Porter' }],
              publisher_name: 'Audible Studios',
              language: 'english',
              release_date: '2021-05-04',
              runtime_length_min: 970,
              product_images: { '500': 'https://m.media-amazon.com/images/phm.jpg' },
              category_ladders: [
                {
                  ladder: [{ name: 'Science Fiction & Fantasy' }, { name: 'Science Fiction' }],
                },
              ],
              rating: {
                overall_distribution: { display_average_rating: 4.9, num_ratings: 120000 },
              },
            },
            {
              asin: 'B09FUT0003',
              title: 'The Winds of Tomorrow',
              authors: [{ name: 'Jane Author' }],
              narrators: [{ name: 'Sam Voice' }],
              language: 'english',
              release_date: '2027-08-10',
              series: [{ title: 'Storm Saga', sequence: '3' }],
            },
            {
              asin: 'B09DEUTSCH',
              title: 'Project Hail Mary (Deutsch)',
              authors: [{ name: 'Andy Weir' }],
              language: 'german',
              release_date: '2021-05-04',
            },
          ],
        });
      }
      // Hardcover GraphQL search response (numeric id + hits structure)
      return makeJsonResponse({
        data: {
          search: {
            results: {
              hits: [
                {
                  document: {
                    id: 101,
                    title: 'Project Hail Mary',
                    author_names: ['Andy Weir'],
                    release_year: 2021,
                    isbns: ['9780593135204'],
                    image: { url: 'https://hardcover.app/phm.jpg' },
                  },
                },
                {
                  document: {
                    id: 102,
                    title: 'Project Hail Mary Companion',
                    author_names: ['Andy Weir'],
                    release_year: 2026,
                  },
                },
              ],
            },
          },
        },
      });
    };

    const result = await discoverBooksFromProviders({
      query: 'Project Hail Mary',
      region: 'us',
      providers: ['audible', 'hardcover'],
      hardcoverToken: 'test-token',
      todayIso: '2026-12-18',
      fetchFn,
    });

    expect(result.providerErrors).toEqual([]);
    expect(requestedAudibleUrls.length).toBeGreaterThan(0);
    expect(requestedAudibleUrls.every((u) => u.includes('category_ladders'))).toBe(true);
    expect(result.candidates).toHaveLength(3);

    const phm = result.candidates.find((c) => c.asin === 'B08G9PRS1K');
    expect(phm).toBeDefined();
    expect(phm?.providers.sort((a, b) => a.localeCompare(b))).toEqual(['audible', 'hardcover']);
    expect(phm?.seriesName).toBeNull();
    expect(phm?.isUpcoming).toBe(false);
    expect(phm?.narrators).toEqual(['Ray Porter']);
    expect(phm?.coverUrl).toBe('https://m.media-amazon.com/images/phm.jpg');
    expect(phm?.genres).toEqual(['Science Fiction & Fantasy']);
    expect(phm?.tags).toEqual(['Science Fiction']);
    expect(phm?.publisher).toBe('Audible Studios');

    const hcOnly = result.candidates.find((c) => c.title === 'Project Hail Mary Companion');
    expect(hcOnly?.source).toBe('hardcover');

    const seriesBook = result.candidates.find((c) => c.asin === 'B09FUT0003');
    expect(seriesBook).toBeDefined();
    expect(seriesBook?.seriesName).toBe('Storm Saga');
    expect(seriesBook?.seriesSequence).toBe('3');
    expect(seriesBook?.isUpcoming).toBe(true);
  });

  test('returns partial results and providerErrors when Hardcover fails', async () => {
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.audible.')) {
        return makeJsonResponse({
          products: [
            {
              asin: 'B085735R38',
              title: 'Piranesi',
              authors: [{ name: 'Susanna Clarke' }],
              narrators: [{ name: 'Chiwetel Ejiofor' }],
              language: 'english',
              release_date: '2020-09-15',
            },
          ],
        });
      }
      return new Response('Hardcover error', { status: 502 });
    };

    const result = await discoverBooksFromProviders({
      query: 'Piranesi',
      region: 'us',
      providers: ['audible', 'hardcover'],
      hardcoverToken: 'test-token',
      todayIso: '2026-12-18',
      fetchFn,
    });

    expect(result.providerErrors).toHaveLength(1);
    expect(result.providerErrors[0]?.provider).toBe('hardcover');
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.title).toBe('Piranesi');
  });

  test('merges and deduplicates genres and tags from Audible and Hardcover', async () => {
    const fetchFn: FetchLike = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.audible.')) {
        return makeJsonResponse({
          products: [
            {
              asin: 'B08G9PRS1K',
              title: 'Project Hail Mary',
              authors: [{ name: 'Andy Weir' }],
              language: 'english',
              release_date: '2021-05-04',
              category_ladders: [
                {
                  ladder: [
                    { name: 'Science Fiction & Fantasy' },
                    { name: 'Science Fiction' },
                    { name: 'Hard Science Fiction' },
                  ],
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
                id: 101,
                title: 'Project Hail Mary',
                slug: 'project-hail-mary',
                cached_contributors: [{ author: { name: 'Andy Weir' } }],
                cached_tags: {
                  Genre: [{ tag: 'Science Fiction' }, { tag: 'Space Opera' }],
                },
                release_year: 2021,
                editions: [{ id: 1, book_id: 101, isbn_13: '9780593135204' }],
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
                    id: 101,
                    title: 'Project Hail Mary',
                    author_names: ['Andy Weir'],
                    release_year: 2021,
                  },
                },
              ],
            },
          },
        },
      });
    };

    const result = await discoverBooksFromProviders({
      query: 'Project Hail Mary',
      region: 'us',
      providers: ['audible', 'hardcover'],
      hardcoverToken: 'test-token',
      todayIso: '2026-12-18',
      fetchFn,
    });

    expect(result.candidates).toHaveLength(1);
    const cand = result.candidates[0]!;
    expect(cand.genres).toEqual(['Science Fiction & Fantasy', 'Science Fiction', 'Space Opera']);
    expect(cand.tags).toEqual(['Science Fiction', 'Hard Science Fiction']);
    expect(cand.providers).toEqual(['audible', 'hardcover']);
    expect(cand.audibleUrl).toBe('https://www.audible.com/pd/B08G9PRS1K');
    expect(cand.hardcoverUrl).toBe('https://hardcover.app/books/project-hail-mary');
  });
});
