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
});
