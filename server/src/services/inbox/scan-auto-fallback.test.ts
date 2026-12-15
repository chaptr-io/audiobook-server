import { describe, expect, test } from 'bun:test';
import type { FetchLike } from '../../lib/audible';
import type { QuickMatchBookInput } from '../../lib/audible-match';
import { runAutoQuickMatchForStagedBook } from './scan';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const sampleInput: QuickMatchBookInput = {
  title: 'The Way of Kings',
  subtitle: null,
  author: 'Brandon Sanderson',
  authors: ['Brandon Sanderson'],
  narrator: null,
  narrators: [],
  series: null,
  seriesIndex: null,
  seriesList: [],
  publishedYear: 2010,
  durationSec: null,
  asin: null,
  relativePath: 'Brandon Sanderson/The Way of Kings',
  primaryTrackFilename: '01.m4b',
  trackFilenames: ['01.m4b'],
};

describe('runAutoQuickMatchForStagedBook auto provider fallback', () => {
  test('prefers Audible and enriches via Audnexus without calling external fallbacks', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return makeJsonResponse({
          products: [
            {
              asin: 'B003ZWFO7E',
              title: 'The Way of Kings',
              authors: [{ name: 'Brandon Sanderson' }],
              narrators: [{ name: 'Michael Kramer' }, { name: 'Kate Reading' }],
              release_date: '2010-08-31',
              publisher_name: 'Macmillan Audio',
              language: 'english',
            },
          ],
        });
      }
      if (url.includes('api.audnex.us/books/B003ZWFO7E')) {
        return makeJsonResponse({
          asin: 'B003ZWFO7E',
          title: 'The Way of Kings',
          authors: [{ name: 'Brandon Sanderson' }],
          narrators: [{ name: 'Michael Kramer' }, { name: 'Kate Reading' }],
          publisherName: 'Macmillan Audio',
          releaseDate: '2010-08-31T00:00:00.000Z',
          language: 'english',
        });
      }

      return makeJsonResponse({}, 404);
    };

    const result = await runAutoQuickMatchForStagedBook({
      input: sampleInput,
      region: 'us',
      fetchFn,
    });

    expect(result.match).not.toBeNull();
    expect(result.match?.asin).toBe('B003ZWFO7E');
    expect(result.match?.source).toBe('audnexus');
    expect(requestedUrls.some((u) => u.includes('googleapis.com'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('openlibrary.org'))).toBe(false);
  });

  test('falls back to external providers when Audible returns no matches and skips Audnexus', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('api.audible.com')) {
        return makeJsonResponse({ products: [] });
      }
      if (url.includes('www.googleapis.com/books/v1/volumes')) {
        return makeJsonResponse({
          items: [
            {
              id: 'gb-wok-1',
              volumeInfo: {
                title: 'The Way of Kings',
                authors: ['Brandon Sanderson'],
                publishedDate: '2010-08-31',
                publisher: 'Tor Books',
                description: 'Epic fantasy novel.',
                imageLinks: {
                  thumbnail:
                    'https://books.google.com/books/content?id=gb-wok-1&printsec=frontcover',
                },
              },
            },
          ],
        });
      }

      return makeJsonResponse({}, 404);
    };

    const result = await runAutoQuickMatchForStagedBook({
      input: sampleInput,
      region: 'us',
      fetchFn,
    });

    expect(result.match).not.toBeNull();
    expect(result.match?.source).toBe('google_books');
    expect(result.match?.title).toBe('The Way of Kings');
    expect(requestedUrls.some((u) => u.includes('api.audnex.us'))).toBe(false);
  });

  test('continues to next fallback provider on transient upstream error', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('api.audible.com')) {
        return makeJsonResponse({ products: [] });
      }
      if (url.includes('www.googleapis.com/books/v1/volumes')) {
        return makeJsonResponse({ error: 'Rate limit exceeded' }, 429);
      }
      if (url.includes('openlibrary.org/search.json')) {
        return makeJsonResponse({
          docs: [
            {
              key: '/works/OL15358691W',
              title: 'The Way of Kings',
              author_name: ['Brandon Sanderson'],
              first_publish_year: 2010,
              publisher: ['Tor Books'],
            },
          ],
        });
      }

      return makeJsonResponse({}, 404);
    };

    const result = await runAutoQuickMatchForStagedBook({
      input: sampleInput,
      region: 'us',
      fetchFn,
    });

    expect(result.match).not.toBeNull();
    expect(result.match?.source).toBe('open_library');
    expect(result.match?.title).toBe('The Way of Kings');
    expect(requestedUrls.some((u) => u.includes('googleapis.com'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('openlibrary.org'))).toBe(true);
  });

  test('respects custom provider order and enrichAudibleWithAudnexus=false', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('www.googleapis.com/books/v1/volumes')) {
        return makeJsonResponse({
          items: [
            {
              id: 'gb-first-1',
              volumeInfo: {
                title: 'The Way of Kings',
                authors: ['Brandon Sanderson'],
                publishedDate: '2010-08-31',
              },
            },
          ],
        });
      }

      return makeJsonResponse({}, 404);
    };

    const result = await runAutoQuickMatchForStagedBook({
      input: sampleInput,
      region: 'us',
      fetchFn,
      autoMatchSettings: {
        providers: [
          { id: 'google_books', enabled: true },
          { id: 'audible', enabled: true },
          { id: 'itunes', enabled: false },
          { id: 'hardcover', enabled: false },
          { id: 'open_library', enabled: false },
          { id: 'librivox', enabled: false },
          { id: 'internet_archive', enabled: false },
        ],
        enrichAudibleWithAudnexus: false,
        minConfidence: 60,
        confidentMatchThreshold: 75,
      },
    });

    expect(result.match).not.toBeNull();
    expect(result.match?.source).toBe('google_books');
    expect(requestedUrls.some((u) => u.includes('api.audible.com'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('api.audnex.us'))).toBe(false);
  });

  test('continues to next provider when match is below confidentMatchThreshold and picks higher score', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('www.googleapis.com/books/v1/volumes')) {
        // Partial title match (scores between 60% and 95%)
        return makeJsonResponse({
          items: [
            {
              id: 'gb-partial-1',
              volumeInfo: {
                title: 'The Way of Kings: Part One',
                authors: ['Brandon Sanderson'],
              },
            },
          ],
        });
      }
      if (url.includes('openlibrary.org/search.json')) {
        // Exact match (scores 100%)
        return makeJsonResponse({
          docs: [
            {
              key: '/works/OL15358691W',
              title: 'The Way of Kings',
              author_name: ['Brandon Sanderson'],
              first_publish_year: 2010,
            },
          ],
        });
      }

      return makeJsonResponse({}, 404);
    };

    const result = await runAutoQuickMatchForStagedBook({
      input: sampleInput,
      region: 'us',
      fetchFn,
      autoMatchSettings: {
        providers: [
          { id: 'google_books', enabled: true },
          { id: 'open_library', enabled: true },
          { id: 'audible', enabled: false },
          { id: 'itunes', enabled: false },
          { id: 'hardcover', enabled: false },
          { id: 'librivox', enabled: false },
          { id: 'internet_archive', enabled: false },
        ],
        enrichAudibleWithAudnexus: false,
        minConfidence: 60,
        confidentMatchThreshold: 95,
      },
    });

    expect(requestedUrls.some((u) => u.includes('googleapis.com'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('openlibrary.org'))).toBe(true);
    expect(result.match).not.toBeNull();
    expect(result.match?.source).toBe('open_library');
  });
});
