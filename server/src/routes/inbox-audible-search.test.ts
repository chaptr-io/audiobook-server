import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import { userHardcoverSettings } from '../db/schema';
import { setAutoMatchSettings } from '../lib/app-settings';
import type { FetchLike } from '../lib/audible';
import { encryptSecret } from '../lib/crypto';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('GET /api/inbox/audible-search', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('returns confidence scores with duration matching and stops early on confident Hardcover hit', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('api.audible.com')) {
        return makeJsonResponse({ products: [] });
      }
      if (url.includes('api.hardcover.app/v1/graphql')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
        if (body.query?.includes('SearchHardcoverBooks')) {
          return makeJsonResponse({
            data: {
              search: {
                results: {
                  hits: [
                    {
                      document: {
                        id: 42001,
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
        if (body.query?.includes('BooksWithEditions')) {
          return makeJsonResponse({
            data: {
              books: [
                {
                  id: 42001,
                  title: 'Dragonsteel Prime',
                  subtitle: 'The 2001 Alternate Version',
                  slug: 'dragonsteel-prime',
                  release_year: 2024,
                  release_date: '2024-03-01',
                  cached_contributors: [{ author: { name: 'Brandon Sanderson' } }],
                  cached_tags: { Genre: ['Fantasy'] },
                  book_series: [],
                  image: { url: 'https://assets.hardcover.app/dp.jpg' },
                  editions: [
                    {
                      id: 42002,
                      book_id: 42001,
                      title: 'Dragonsteel Prime',
                      edition_format: 'Audiobook',
                      audio_seconds: 97400,
                      cached_contributors: [
                        { author: { name: 'Michael Kramer' }, contribution: 'Narrator' },
                      ],
                      publisher: { name: 'Dragonsteel, LLC' },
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
              id: 'gb-dp',
              volumeInfo: {
                title: 'Dragonsteel Prime',
                authors: ['Brandon Sanderson'],
              },
            },
          ],
        });
      }
      return makeJsonResponse({}, 404);
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(userHardcoverSettings)
      .values({
        userId: admin.body.user.id,
        encryptedToken: encryptSecret(
          'test-hc-token',
          ctx.deps.config.JWT_SECRET,
          'hardcover-token'
        ),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    setAutoMatchSettings(ctx.deps.db, {
      providers: [
        { id: 'audible', enabled: true },
        { id: 'hardcover', enabled: true },
        { id: 'google_books', enabled: true },
        { id: 'itunes', enabled: false },
        { id: 'open_library', enabled: false },
        { id: 'librivox', enabled: false },
        { id: 'internet_archive', enabled: false },
      ],
      enrichAudibleWithAudnexus: true,
      minConfidence: 60,
      confidentMatchThreshold: 85,
    });

    const qs = new URLSearchParams({
      title: 'Dragonsteel Prime',
      author: 'Brandon Sanderson',
      durationSec: '97408',
      narrators: 'Michael Kramer',
      relativePath: 'Brandon Sanderson/Cosmere/Prime/Dragonsteel Prime by Brandon Sanderson',
      provider: 'auto',
    });

    const res = await ctx.app.request(`/api/inbox/audible-search?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      items: Array<{ source: string; externalId?: string; title: string }>;
      confidences?: Record<
        string,
        { score: number; durationLabel: string | null; breakdown: string }
      >;
    };

    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.source).toBe('hardcover');
    expect(body.confidences?.['hardcover:hc:42001']).toBeDefined();
    expect(body.confidences?.['hardcover:hc:42001']?.score).toBeGreaterThanOrEqual(95);
    expect(body.confidences?.['hardcover:hc:42001']?.durationLabel).toBe('exact match');
    expect(requestedUrls.some((u) => u.includes('googleapis.com'))).toBe(false);
  });

  it('passes narrator and region to Audible search and ranks matching narrator first', async () => {
    const requestedUrls: string[] = [];
    const fetchFn = (async (input: string | URL | Request) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);

      if (url.includes('api.audible.co.uk/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B07H7Q5D3M',
                title: 'Skyward',
                authors: [{ name: 'Brandon Sanderson' }],
                narrators: [{ name: 'Suzy Jackson' }],
                runtime_length_min: 928,
              },
              {
                asin: 'B07HQ8D5F9',
                title: 'Skyward',
                authors: [{ name: 'Brandon Sanderson' }],
                narrators: [{ name: 'Sophie Aldred' }],
                runtime_length_min: 925,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');

    const qs = new URLSearchParams({
      title: 'Skyward',
      author: 'Brandon Sanderson',
      narrators: 'Sophie Aldred',
      explicitNarrator: 'true',
      region: 'uk',
      provider: 'audible',
    });

    const res = await ctx.app.request(`/api/inbox/audible-search?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      items: Array<{ asin: string; region: string; narrators: string[] }>;
    };

    expect(body.items).toHaveLength(2);
    expect(body.items[0]?.asin).toBe('B07HQ8D5F9');
    expect(body.items[0]?.region).toBe('uk');
    expect(body.items[0]?.narrators).toEqual(['Sophie Aldred']);
    expect(
      requestedUrls.some(
        (u) =>
          u.includes('api.audible.co.uk/1.0/catalog/products') &&
          u.includes('narrator=Sophie+Aldred')
      )
    ).toBe(true);
  });

  it('in provider=auto tries sibling Audible UK before falling back to Hardcover when US narrator mismatches', async () => {
    const requestedUrls: string[] = [];
    const fetchFn = (async (input: string | URL | Request) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);

      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B09USDEFIANT',
                title: 'Defiant',
                authors: [{ name: 'Brandon Sanderson' }],
                narrators: [{ name: 'Suzy Jackson' }],
                runtime_length_min: 924,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('api.audible.co.uk/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B09UKDEFIANT',
                title: 'Defiant',
                authors: [{ name: 'Brandon Sanderson' }],
                narrators: [{ name: 'Sophie Aldred' }],
                runtime_length_min: 924,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('api.hardcover.app')) {
        throw new Error('Should not fall back to Hardcover when Audible UK matches');
      }

      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');

    const qs = new URLSearchParams({
      title: 'Defiant',
      author: 'Brandon Sanderson',
      narrators: 'Sophie Aldred',
      explicitNarrator: 'true',
      durationSec: String(924 * 60),
      region: 'us',
      provider: 'auto',
    });

    const res = await ctx.app.request(`/api/inbox/audible-search?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      items: Array<{ asin: string; region: string; source: string; narrators: string[] }>;
    };

    expect(body.items[0]?.asin).toBe('B09UKDEFIANT');
    expect(body.items[0]?.region).toBe('uk');
    expect(body.items[0]?.narrators).toEqual(['Sophie Aldred']);
    expect(requestedUrls.some((u) => u.includes('api.hardcover.app'))).toBe(false);
  });

  it('allows series-only search and sends series + seriesIndex as Audible keywords', async () => {
    const requestedUrls: string[] = [];
    const fetchFn = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(url);
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0H1VWQG5M',
                title: 'Unique',
                authors: [{ name: 'Sean Oswald' }],
                series: [{ title: 'Welcome to the Multiverse', sequence: '12' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');

    const qs = new URLSearchParams({
      series: 'Welcome to the Multiverse',
      seriesIndex: '12',
      region: 'us',
      provider: 'audible',
    });

    const res = await ctx.app.request(`/api/inbox/audible-search?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ asin: string }> };
    expect(body.items[0]?.asin).toBe('B0H1VWQG5M');
    const audibleUrl = new URL(
      requestedUrls.find((u) => u.includes('api.audible.com/1.0/catalog/products'))!
    );
    expect(audibleUrl.searchParams.get('keywords')).toBe('Welcome to the Multiverse 12');
  });

  it('uses ebook provider order without querying Audible when mediaType=ebook and provider=auto', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('api.hardcover.app/v1/graphql')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
        if (body.query?.includes('SearchHardcoverBooks')) {
          return makeJsonResponse({
            data: {
              search: {
                results: {
                  hits: [
                    {
                      document: {
                        id: 55001,
                        title: 'The Final Empire',
                        slug: 'the-final-empire',
                        author_names: ['Brandon Sanderson'],
                        release_year: 2006,
                      },
                    },
                  ],
                },
              },
            },
          });
        }
        if (body.query?.includes('BooksWithEditions')) {
          return makeJsonResponse({
            data: {
              books: [
                {
                  id: 55001,
                  title: 'The Final Empire',
                  subtitle: null,
                  slug: 'the-final-empire',
                  release_year: 2006,
                  release_date: '2006-07-17',
                  cached_contributors: [{ author: { name: 'Brandon Sanderson' } }],
                  cached_tags: { Genre: ['Fantasy'] },
                  book_series: [{ position: 1, series: { name: 'Mistborn' } }],
                  image: { url: 'https://assets.hardcover.app/mistborn.jpg' },
                  editions: [
                    {
                      id: 55002,
                      book_id: 55001,
                      title: 'The Final Empire',
                      edition_format: 'Ebook',
                      audio_seconds: null,
                      isbn_13: '9780765311788',
                      cached_contributors: [],
                      publisher: { name: 'Tor Books' },
                      reading_format: { format: 'Ebook' },
                    },
                  ],
                },
              ],
            },
          });
        }
      }
      return makeJsonResponse({}, 404);
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(userHardcoverSettings)
      .values({
        userId: admin.body.user.id,
        encryptedToken: encryptSecret(
          'test-hc-token',
          ctx.deps.config.JWT_SECRET,
          'hardcover-token'
        ),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    setAutoMatchSettings(ctx.deps.db, {
      providers: [
        { id: 'audible', enabled: true },
        { id: 'itunes', enabled: true },
        { id: 'google_books', enabled: true },
        { id: 'hardcover', enabled: true },
        { id: 'open_library', enabled: true },
        { id: 'librivox', enabled: false },
        { id: 'internet_archive', enabled: false },
      ],
      enrichAudibleWithAudnexus: true,
      minConfidence: 60,
      confidentMatchThreshold: 85,
    });

    const qs = new URLSearchParams({
      title: 'The Final Empire',
      author: 'Brandon Sanderson',
      provider: 'auto',
      mediaType: 'ebook',
    });

    const res = await ctx.app.request(`/api/inbox/audible-search?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      items: Array<{
        source: string;
        title: string;
        narrators: string[];
        durationSec: number | null;
      }>;
      searchInfo?: { fallbackUsed: boolean; note: string | null };
    };

    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.source).toBe('hardcover');
    expect(body.items[0]?.narrators).toEqual([]);
    expect(body.items[0]?.durationSec).toBeNull();
    expect(body.searchInfo?.fallbackUsed).toBe(false);
    expect(requestedUrls.some((u) => u.includes('api.audible.com'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('itunes.apple.com'))).toBe(false);
  });

  it('uses configured ebookProviders even when Google Books and Open Library are disabled in audiobook providers', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('www.googleapis.com/books/v1/volumes')) {
        return makeJsonResponse({
          items: [
            {
              id: 'gb-ebook-1',
              volumeInfo: {
                title: 'The Final Empire',
                authors: ['Brandon Sanderson'],
                publishedDate: '2006-07-17',
              },
            },
          ],
        });
      }
      return makeJsonResponse({}, 404);
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    setAutoMatchSettings(ctx.deps.db, {
      providers: [
        { id: 'audible', enabled: true },
        { id: 'hardcover', enabled: true },
        { id: 'itunes', enabled: false },
        { id: 'google_books', enabled: false },
        { id: 'open_library', enabled: false },
        { id: 'librivox', enabled: false },
        { id: 'internet_archive', enabled: false },
      ],
      ebookProviders: [
        { id: 'google_books', enabled: true },
        { id: 'open_library', enabled: true },
        { id: 'hardcover', enabled: false },
      ],
      enrichAudibleWithAudnexus: true,
      minConfidence: 60,
      confidentMatchThreshold: 85,
    });

    const qs = new URLSearchParams({
      title: 'The Final Empire',
      author: 'Brandon Sanderson',
      provider: 'auto',
      mediaType: 'ebook',
    });

    const res = await ctx.app.request(`/api/inbox/audible-search?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      items: Array<{ source: string; title: string }>;
      searchInfo?: { fallbackUsed: boolean };
    };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.source).toBe('google_books');
    expect(body.searchInfo?.fallbackUsed).toBe(false);
    expect(requestedUrls.some((u) => u.includes('googleapis.com'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('api.audible.com'))).toBe(false);
  });
});
