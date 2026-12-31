import { describe, expect, test } from 'bun:test';
import { createAudibleRateLimitGate, type FetchLike } from '../../lib/audible';
import type { QuickMatchBookInput } from '../../lib/audible-match';
import {
  buildInitialGroupMetadata,
  resolveAutoMatchCoverUrl,
  runAutoQuickMatchForStagedBook,
} from './scan';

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
        ebookProviders: [
          { id: 'hardcover', enabled: true },
          { id: 'google_books', enabled: true },
          { id: 'open_library', enabled: true },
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
        ebookProviders: [
          { id: 'hardcover', enabled: true },
          { id: 'google_books', enabled: true },
          { id: 'open_library', enabled: true },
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

  test('external providers try filename/folder fallback queries before falling through to lower-priority providers', async () => {
    const requestedUrls: string[] = [];
    const hardcoverQueries: string[] = [];

    const dragonsteelInput: QuickMatchBookInput = {
      title: 'Cosmere Prime: Dragonsteel',
      subtitle: null,
      author: 'Brandon Sanderson',
      authors: ['Brandon Sanderson'],
      narrator: 'Michael Kramer, Kate Reading',
      narrators: ['Michael Kramer', 'Kate Reading'],
      series: 'Prime',
      seriesIndex: null,
      seriesList: [{ name: 'Prime', sequence: null }],
      publishedYear: null,
      durationSec: 97408,
      asin: null,
      relativePath: 'Brandon Sanderson/Cosmere/Prime/Dragonsteel Prime by Brandon Sanderson',
      primaryTrackFilename: 'Dragonsteel Prime by Brandon Sanderson.m4b',
      trackFilenames: ['Dragonsteel Prime by Brandon Sanderson.m4b'],
    };

    const fetchFn: FetchLike = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('api.audible.com')) {
        return makeJsonResponse({ products: [] });
      }

      if (url.includes('api.hardcover.app/v1/graphql')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query?: string;
          variables?: { query?: string; ids?: number[] };
        };
        if (body.query?.includes('SearchHardcoverBooks')) {
          const q = body.variables?.query ?? '';
          hardcoverQueries.push(q);
          if (q.toLowerCase().includes('dragonsteel prime')) {
            return makeJsonResponse({
              data: {
                search: {
                  results: {
                    hits: [
                      {
                        document: {
                          id: 99001,
                          title: 'Dragonsteel Prime',
                          slug: 'dragonsteel-prime',
                          author_names: ['Brandon Sanderson'],
                          release_year: 2024,
                        },
                      },
                    ],
                  },
                },
              },
            });
          }
          return makeJsonResponse({ data: { search: { results: { hits: [] } } } });
        }
        if (body.query?.includes('BooksWithEditions')) {
          return makeJsonResponse({
            data: {
              books: [
                {
                  id: 99001,
                  title: 'Dragonsteel Prime',
                  subtitle: 'The 2001 Alternate Version',
                  slug: 'dragonsteel-prime',
                  release_year: 2024,
                  release_date: '2024-03-01',
                  description: 'A Sanderson curiosity.',
                  cached_contributors: [{ author: { name: 'Brandon Sanderson' } }],
                  cached_tags: { Genre: ['Fantasy', 'Adventure'] },
                  book_series: [],
                  image: { url: 'https://assets.hardcover.app/dragonsteel-prime.jpg' },
                  editions: [
                    {
                      id: 99002,
                      book_id: 99001,
                      title: 'Dragonsteel Prime',
                      edition_format: 'Audiobook',
                      audio_seconds: 97380,
                      cached_contributors: [
                        { author: { name: 'Michael Kramer' }, contribution: 'Narrator' },
                        { author: { name: 'Kate Reading' }, contribution: 'Narrator' },
                      ],
                      publisher: { name: 'Dragonsteel, LLC' },
                      image: { url: 'https://assets.hardcover.app/dragonsteel-prime-audio.jpg' },
                      reading_format: { format: 'Audiobook' },
                    },
                  ],
                },
              ],
            },
          });
        }
      }

      if (url.includes('www.googleapis.com/books/v1/volumes')) {
        return makeJsonResponse({
          items: [
            {
              id: 'gb-dp-1',
              volumeInfo: {
                title: 'Dragonsteel Prime',
                authors: ['Brandon Sanderson'],
                publishedDate: '2024',
              },
            },
          ],
        });
      }

      return makeJsonResponse({}, 404);
    };

    const result = await runAutoQuickMatchForStagedBook({
      input: dragonsteelInput,
      region: 'us',
      fetchFn,
      hardcoverToken: 'test-hc-token',
      autoMatchSettings: {
        providers: [
          { id: 'audible', enabled: true },
          { id: 'hardcover', enabled: true },
          { id: 'google_books', enabled: true },
          { id: 'itunes', enabled: false },
          { id: 'open_library', enabled: false },
          { id: 'librivox', enabled: false },
          { id: 'internet_archive', enabled: false },
        ],
        ebookProviders: [
          { id: 'hardcover', enabled: true },
          { id: 'google_books', enabled: true },
          { id: 'open_library', enabled: true },
        ],
        enrichAudibleWithAudnexus: true,
        minConfidence: 60,
        confidentMatchThreshold: 85,
      },
    });

    expect(hardcoverQueries).toEqual([
      'Cosmere Prime: Dragonsteel Brandon Sanderson',
      'Dragonsteel Prime Brandon Sanderson',
    ]);
    expect(result.match).not.toBeNull();
    expect(result.match?.source).toBe('hardcover');
    expect(result.match?.title).toBe('Dragonsteel Prime');
    expect(result.confidence).toBeGreaterThanOrEqual(85);
    expect(requestedUrls.some((u) => u.includes('googleapis.com'))).toBe(false);
  });

  test('preserves local/embedded cover instead of replacing it with a Google Books cover URL', () => {
    const gbCover =
      'https://books.google.com/books/content?id=oOqRtAEACAAJ&printsec=frontcover&img=1&zoom=0&source=gbs_api';
    const audibleCover = 'https://m.media-amazon.com/images/I/91RKhKcQLkL._SL2400_.jpg';

    expect(
      resolveAutoMatchCoverUrl({ source: 'google_books', coverUrl: gbCover }, true)
    ).toBeNull();
    expect(resolveAutoMatchCoverUrl({ source: 'google_books', coverUrl: gbCover }, false)).toBe(
      gbCover
    );
    expect(resolveAutoMatchCoverUrl({ source: 'audible', coverUrl: audibleCover }, true)).toBe(
      audibleCover
    );
  });

  test('waits and retries Audible on HTTP 429 (honoring Retry-After) instead of falling back to iTunes', async () => {
    let nowMs = 10_000;
    const sleptMs: number[] = [];
    const waitEvents: number[] = [];
    const gate = createAudibleRateLimitGate({
      nowFn: () => nowMs,
      sleepFn: async (ms) => {
        sleptMs.push(ms);
        nowMs += ms;
      },
    });

    let audibleCalls = 0;
    let itunesCalled = false;
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        audibleCalls++;
        if (audibleCalls === 1) {
          return new Response('Rate limited', {
            status: 429,
            headers: { 'retry-after': '7' },
          });
        }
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
        return makeJsonResponse({}, 404);
      }
      if (url.includes('itunes.apple.com')) {
        itunesCalled = true;
      }
      return makeJsonResponse({}, 404);
    };

    const result = await runAutoQuickMatchForStagedBook({
      input: sampleInput,
      region: 'us',
      fetchFn,
      audibleRateLimitGate: gate,
      onAudibleRateLimitWait: ({ waitMs }) => waitEvents.push(waitMs),
    });

    expect(audibleCalls).toBe(2);
    expect(itunesCalled).toBe(false);
    expect(sleptMs).toEqual([7_000]);
    expect(waitEvents).toEqual([7_000]);
    expect(result.match?.source).toBe('audible');
    expect(result.match?.asin).toBe('B003ZWFO7E');
  });

  test('shared AudibleRateLimitGate pauses concurrent workers, uses exponential backoff, and resets on success', async () => {
    let nowMs = 1_000;
    const sleeps: number[] = [];
    const gate = createAudibleRateLimitGate({
      baseDelayMs: 2_000,
      maxDelayMs: 30_000,
      nowFn: () => nowMs,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        nowMs += ms;
      },
    });

    const firstDelay = gate.recordRateLimit(null);
    expect(firstDelay).toBe(2_000);

    // Second worker sees the shared block and waits until it clears
    const notified: number[] = [];
    await gate.waitIfBlocked(undefined, (ms) => notified.push(ms));
    expect(notified).toEqual([2_000]);
    expect(sleeps).toEqual([2_000]);

    // Consecutive 429 doubles the delay
    const secondDelay = gate.recordRateLimit(null);
    expect(secondDelay).toBe(4_000);

    // Success resets the streak back to baseDelayMs
    gate.recordSuccess();
    const afterSuccessDelay = gate.recordRateLimit(null);
    expect(afterSuccessDelay).toBe(2_000);
  });

  test('falls back to external providers after Audible exhausts 429 retries', async () => {
    let nowMs = 0;
    const sleeps: number[] = [];
    const gate = createAudibleRateLimitGate({
      baseDelayMs: 2_000,
      nowFn: () => nowMs,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        nowMs += ms;
      },
    });

    let audibleCalls = 0;
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        audibleCalls++;
        return new Response('Rate limited', { status: 429 });
      }
      if (url.includes('www.googleapis.com/books/v1/volumes')) {
        return makeJsonResponse({
          items: [
            {
              id: 'gb-wok-fallback',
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
      audibleRateLimitGate: gate,
      maxAudibleRateLimitRetries: 2,
    });

    // 1 initial attempt + 2 retries = 3 Audible calls before falling back
    expect(audibleCalls).toBe(3);
    expect(sleeps).toEqual([2_000, 4_000]);
    expect(result.match?.source).toBe('google_books');
  });

  test('aborts immediately when AbortSignal fires during a rate-limit wait', async () => {
    const controller = new AbortController();
    const gate = createAudibleRateLimitGate({ baseDelayMs: 60_000 });
    gate.recordRateLimit(null);

    const waitPromise = gate.waitIfBlocked(controller.signal);
    controller.abort();

    await expect(waitPromise).rejects.toThrow('Audible search cancelled');
  });

  test('continues remaining Audible queries when initial Audible match is below confidentMatchThreshold (wrong duration) instead of falling through to iTunes', async () => {
    const dramatizedInput: QuickMatchBookInput = {
      title: 'Alcatraz 3 - The Knights of Crystallia',
      subtitle: null,
      author: 'Brandon Sanderson',
      authors: ['Brandon Sanderson'],
      narrator: 'GraphicAudio',
      narrators: ['GraphicAudio'],
      series: 'Alcatraz vs the Evil Librarians',
      seriesIndex: '3',
      seriesList: [{ name: 'Alcatraz vs the Evil Librarians', sequence: '3' }],
      publishedYear: null,
      durationSec: 5 * 3600 + 32 * 60, // 19920s (GraphicAudio duration)
      asin: null,
      relativePath:
        'Brandon Sanderson/Alcatraz vs the Evil Librarians/Graphic Audio/03 GA - Alcatraz 3 - The Knights of Crystallia',
      primaryTrackFilename: 'ALCATRAZ03P01.mp3',
      trackFilenames: ['ALCATRAZ03P01.mp3'],
    };

    let itunesCalled = false;
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        const parsed = new URL(url);
        const titleParam = (parsed.searchParams.get('title') ?? '').toLowerCase();
        const kwParam = (parsed.searchParams.get('keywords') ?? '').toLowerCase();
        // Later query (stripped title or GA folder title) returns the matching GraphicAudio edition
        if (titleParam === 'the knights of crystallia' || kwParam.includes('ga - alcatraz')) {
          return makeJsonResponse({
            products: [
              {
                asin: '1648812066',
                title: 'Alcatraz Versus The Knights of Crystallia [Dramatized Adaptation]',
                subtitle: 'Alcatraz, Book 3',
                authors: [{ name: 'Brandon Sanderson' }],
                narrators: [{ name: 'A Full Cast' }],
                series: [{ title: 'Alcatraz versus the Evil Librarians', sequence: '3' }],
                runtime_length_min: 332,
                publisher_name: 'GraphicAudio',
                language: 'english',
              },
            ],
          });
        }
        // Initial prefixed query only returns the wrong-duration regular edition (~75%)
        return makeJsonResponse({
          products: [
            {
              asin: 'B007L779NG',
              title: 'The Knights of Crystallia',
              authors: [{ name: 'Brandon Sanderson' }],
              narrators: [{ name: 'Ramon de Ocampo' }],
              series: [{ title: 'Alcatraz vs. the Evil Librarians', sequence: '3' }],
              runtime_length_min: 406,
              publisher_name: 'Recorded Books',
              language: 'english',
            },
          ],
        });
      }
      if (url.includes('api.audnex.us/books/')) {
        return makeJsonResponse({}, 404);
      }
      if (url.includes('itunes.apple.com')) {
        itunesCalled = true;
      }
      return makeJsonResponse({}, 404);
    };

    const result = await runAutoQuickMatchForStagedBook({
      input: dramatizedInput,
      region: 'us',
      fetchFn,
    });

    expect(itunesCalled).toBe(false);
    expect(result.match?.source).toBe('audible');
    expect(result.match?.asin).toBe('1648812066');
    expect(result.confidence).toBeGreaterThanOrEqual(85);
  });

  test('emits live onStatus details for Audible region searches, Audnexus enrichment, and external fallbacks', async () => {
    const audibleStatuses: string[] = [];
    const audibleFetch: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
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
        });
      }
      return makeJsonResponse({}, 404);
    };

    await runAutoQuickMatchForStagedBook({
      input: sampleInput,
      region: 'us',
      fetchFn: audibleFetch,
      onStatus: (detail) => audibleStatuses.push(detail),
    });

    expect(audibleStatuses.some((s) => s.startsWith('Searching Audible (US)'))).toBe(true);
    expect(audibleStatuses).toContain('Enriching via Audnexus');

    const fallbackStatuses: string[] = [];
    const fallbackFetch: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.audible.')) {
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
              },
            },
          ],
        });
      }
      return makeJsonResponse({}, 404);
    };

    await runAutoQuickMatchForStagedBook({
      input: sampleInput,
      region: 'us',
      fetchFn: fallbackFetch,
      onStatus: (detail) => fallbackStatuses.push(detail),
    });

    expect(fallbackStatuses.some((s) => s.startsWith('Searching Audible (UK)'))).toBe(true);
    expect(fallbackStatuses.some((s) => s.startsWith('Searching Google Books'))).toBe(true);
  });
});

describe('buildInitialGroupMetadata', () => {
  test('does not infer series or author from inbox folder/file paths', () => {
    const meta = buildInitialGroupMetadata(
      {
        folderId: 'inbox',
        folderFullPath: '/inbox',
        bookRelPath: 'John Scalzi Collection/John Scalzi - The God Engines.mp3',
        isSingleFile: true,
        files: [
          {
            folderId: 'inbox',
            folderFullPath: '/inbox',
            absPath: '/inbox/John Scalzi Collection/John Scalzi - The God Engines.mp3',
            relPath: 'John Scalzi Collection/John Scalzi - The God Engines.mp3',
            dirRelPath: 'John Scalzi Collection',
            filename: 'John Scalzi - The God Engines.mp3',
            ext: '.mp3',
            sizeBytes: 1024,
            mtimeMs: 0,
          },
        ],
        coverSearchDirs: [],
        imagesByDir: new Map(),
      },
      [
        {
          title: 'The God Engines',
          album: null,
          artist: 'John Scalzi',
          albumArtist: null,
          narrator: null,
          series: null,
          seriesIndex: null,
          seriesList: [],
          subtitle: null,
          publisher: null,
          publishedYear: 2009,
          publishedDate: null,
          description: null,
          genres: ['Audio Book'],
          tags: [],
          language: null,
          asin: null,
          isbn: null,
          explicit: false,
          abridged: false,
          durationSec: 11700,
          bitrate: 64000,
          codec: 'mp3',
          sampleRate: 44100,
          channels: 2,
          hasEmbeddedCover: false,
          chapters: [],
          trackNumber: null,
          discNumber: null,
          rawTags: {},
        },
      ],
      null
    );

    expect(meta.title).toBe('The God Engines');
    expect(meta.authors).toEqual(['John Scalzi']);
    expect(meta.series).toBeNull();
    expect(meta.seriesIndex).toBeNull();
  });
});
