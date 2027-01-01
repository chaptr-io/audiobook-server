import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import { books, libraries, userHardcoverBooks } from '../db/schema';

describe('book-match routes (reviews authz, cache isolation & auto-search)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('enforces library, explicit, and trashedAt authorization on GET /api/books/:id/reviews', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const listenerHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
    };

    const now = new Date().toISOString();
    const libA = '00000000-0000-4000-8000-000000001001';
    const libB = '00000000-0000-4000-8000-000000001002';
    ctx.deps.db
      .insert(libraries)
      .values([
        { id: libA, name: 'Allowed', createdAt: now, updatedAt: now },
        { id: libB, name: 'Restricted', createdAt: now, updatedAt: now },
      ])
      .run();

    await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        canAccessAllLibraries: false,
        canAccessExplicit: false,
        allowedLibraryIds: [libA],
      }),
    });

    const restrictedBookId = '00000000-0000-4000-8000-000000002001';
    const explicitBookId = '00000000-0000-4000-8000-000000002002';
    const trashedBookId = '00000000-0000-4000-8000-000000002003';
    ctx.deps.db
      .insert(books)
      .values([
        {
          id: restrictedBookId,
          libraryId: libB,
          title: 'Secret',
          asin: 'B0SECRET01',
          relativePath: 'secret',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: explicitBookId,
          libraryId: libA,
          title: 'Explicit',
          asin: 'B0EXPLIC01',
          explicit: true,
          relativePath: 'explicit',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: trashedBookId,
          libraryId: libA,
          title: 'Trashed',
          asin: 'B0TRASH001',
          trashedAt: now,
          relativePath: 'trashed',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    for (const id of [restrictedBookId, explicitBookId, trashedBookId]) {
      const res = await ctx.app.request(`/api/books/${id}/reviews`, { headers: listenerHeaders });
      expect(res.status).toBe(404);
    }
  });

  it('isolates Hardcover review cache by hardcoverBookId across users and handles Hardcover errors without 500', async () => {
    ctx = createTestContext();
    const userA = await registerUser(ctx.app, 'admin');
    const userB = await registerUser(ctx.app, 'userb');
    const headersA = {
      Authorization: `Bearer ${userA.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const headersB = {
      Authorization: `Bearer ${userB.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    let failReviews = false;
    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        query?: string;
        variables?: { bookId?: number };
      };
      if (body.query?.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 1, username: 'u' }] } });
      }
      if (body.query?.includes('BookReviews')) {
        if (failReviews) {
          return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
        }
        const hcId = body.variables?.bookId ?? 0;
        return Response.json({
          data: {
            books_by_pk: {
              id: hcId,
              slug: `book-${hcId}`,
              rating: hcId === 1001 ? 4.1 : 4.9,
              ratings_count: hcId,
              ratings_distribution: [],
              user_books: [
                {
                  id: hcId * 10,
                  rating: hcId === 1001 ? 4 : 5,
                  review_raw: `Review for ${hcId}`,
                  reviewed_at: '2026-01-01T00:00:00Z',
                  likes_count: 1,
                  user: { username: `reviewer-${hcId}`, name: `Reviewer ${hcId}` },
                },
              ],
            },
          },
        });
      }
      return Response.json({ data: {} });
    };

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ token: 'hc_tok_a', enabled: true }),
    });
    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers: headersB,
      body: JSON.stringify({ token: 'hc_tok_b', enabled: true }),
    });

    const now = new Date().toISOString();
    const bookId = '00000000-0000-4000-8000-000000003001';
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'Shared Book',
        relativePath: 'shared-book',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(userHardcoverBooks)
      .values([
        {
          id: '00000000-0000-4000-8000-000000004001',
          userId: userA.body.user.id,
          bookId,
          hardcoverBookId: 1001,
          matchMethod: 'manual',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: '00000000-0000-4000-8000-000000004002',
          userId: userB.body.user.id,
          bookId,
          hardcoverBookId: 2002,
          matchMethod: 'manual',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const resA = await ctx.app.request(`/api/books/${bookId}/reviews?provider=hardcover`, {
      headers: headersA,
    });
    expect(resA.status).toBe(200);
    const bodyA = (await resA.json()) as { sourceUrl: string; reviews: Array<{ body: string }> };
    expect(bodyA.sourceUrl).toBe('https://hardcover.app/books/book-1001');
    expect(bodyA.reviews[0]?.body).toBe('Review for 1001');

    const resB = await ctx.app.request(`/api/books/${bookId}/reviews?provider=hardcover`, {
      headers: headersB,
    });
    expect(resB.status).toBe(200);
    const bodyB = (await resB.json()) as { sourceUrl: string; reviews: Array<{ body: string }> };
    expect(bodyB.sourceUrl).toBe('https://hardcover.app/books/book-2002');
    expect(bodyB.reviews[0]?.body).toBe('Review for 2002');

    // Uncached page with Hardcover 401 returns graceful 200 empty payload, not 500
    failReviews = true;
    const errRes = await ctx.app.request(`/api/books/${bookId}/reviews?provider=hardcover&page=2`, {
      headers: headersA,
    });
    expect(errRes.status).toBe(200);
    const errBody = (await errRes.json()) as { reviews: unknown[] };
    expect(errBody.reviews).toEqual([]);
  });

  it('preserves book title on non-Audible auto search when path contains ASIN, supports ISBN-only auto manual search, and stamps metadataUpdatedAt/coverUpdatedAt', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const capturedUrls: string[] = [];
    ctx.deps.fetchFn = async (input) => {
      const url = String(input);
      capturedUrls.push(url);
      if (url.includes('openlibrary.org/search.json')) {
        return Response.json({
          numFound: 1,
          docs: [
            {
              key: '/works/OL1W',
              title: 'Dune',
              author_name: ['Frank Herbert'],
              isbn: ['9780441172719'],
            },
          ],
        });
      }
      if (url.includes('googleapis.com/books/v1/volumes')) {
        return Response.json({
          items: [
            {
              id: 'gb1',
              volumeInfo: {
                title: 'Dune',
                authors: ['Frank Herbert'],
                industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780441172719' }],
              },
            },
          ],
        });
      }
      return Response.json({ products: [] });
    };

    const now = new Date().toISOString();
    const bookId = '00000000-0000-4000-8000-000000005001';
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'Dune',
        author: 'Frank Herbert',
        relativePath: 'Frank Herbert/Dune [B00B7NPRY8]',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // 1. Path ASIN must NOT send empty title to Open Library in mode=auto
    const olRes = await ctx.app.request(
      `/api/books/${bookId}/audible/search?provider=open_library&mode=auto`,
      { headers }
    );
    expect(olRes.status).toBe(200);
    const olUrl = capturedUrls.find((u) => u.includes('openlibrary.org'));
    expect(olUrl).toBeTruthy();
    expect(new URL(olUrl!).searchParams.get('title')).toBe('Dune');

    // 2. Manual ISBN-only search in default provider=auto succeeds instead of 400
    const isbnRes = await ctx.app.request(
      `/api/books/${bookId}/audible/search?provider=auto&mode=manual&isbn=9780441172719`,
      { headers }
    );
    expect(isbnRes.status).toBe(200);
    const isbnBody = (await isbnRes.json()) as { items: Array<{ title: string }> };
    expect(isbnBody.items[0]?.title).toBe('Dune');

    // 3. Apply, mark manual, and clear match stamp metadataUpdatedAt
    const applyRes = await ctx.app.request(`/api/books/${bookId}/audible/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: 'Dune', asin: 'B00B7NPRY8', writeSidecar: false }),
    });
    expect(applyRes.status).toBe(200);
    const afterApply = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    expect(afterApply.metadataUpdatedAt).toBeTruthy();

    const clearRes = await ctx.app.request(`/api/books/${bookId}/match?writeSidecar=false`, {
      method: 'DELETE',
      headers,
    });
    expect(clearRes.status).toBe(200);
    const afterClear = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    expect(afterClear.metadataUpdatedAt).toBeTruthy();
    expect(afterClear.metadataUpdatedAt! >= afterApply.metadataUpdatedAt!).toBe(true);
  });

  it('auto-mode book search falls back to UK Audible on narrator mismatch and enriches with UK region', async () => {
    const capturedUrls: string[] = [];
    ctx = createTestContext();
    ctx.deps.fetchFn = (async (input: string | URL | Request) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      capturedUrls.push(url);
      if (url.includes('api.audible.com/1.0/catalog/products')) {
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
      if (url.includes('api.audnex.us/books/B07HQ8D5F9?region=uk')) {
        return new Response(
          JSON.stringify({
            asin: 'B07HQ8D5F9',
            title: 'Skyward',
            authors: [{ name: 'Brandon Sanderson' }],
            narrators: [{ name: 'Sophie Aldred' }],
            runtimeLengthMin: 925,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'Skyward',
        author: 'Brandon Sanderson',
        narrator: 'Sophie Aldred',
        durationSec: 925 * 60,
        relativePath: 'Brandon Sanderson/Skyward',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request(
      `/api/books/${bookId}/audible/search?provider=audible&mode=auto&region=us`,
      { headers }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ asin: string; region: string; narrators: string[] }>;
    };
    expect(body.items[0]?.asin).toBe('B07HQ8D5F9');
    expect(body.items[0]?.region).toBe('uk');
    expect(body.items[0]?.narrators).toEqual(['Sophie Aldred']);
    expect(
      capturedUrls.some(
        (u) => u.includes('api.audible.co.uk/1.0/catalog/products') && u.includes('Sophie+Aldred')
      )
    ).toBe(true);
    expect(capturedUrls.some((u) => u.includes('api.audnex.us/books/B07HQ8D5F9?region=uk'))).toBe(
      true
    );
  });

  it('forwards manual publisher filter to Audible catalog search and supports publisher-only queries', async () => {
    const capturedUrls: string[] = [];
    ctx = createTestContext();
    ctx.deps.fetchFn = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      capturedUrls.push(url);
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B09PUBTEST',
                title: 'Magical Girl Crystal Genocide',
                authors: [{ name: 'Raven Stagger' }],
                narrators: [{ name: 'Dori Sachs' }],
                publisher_name: 'Soundbooth Theater',
                runtime_length_min: 600,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'Magical Girl Crystal Genocide',
        author: 'Raven Stagger',
        narrator: 'Dori Sachs',
        publisher: 'Soundbooth Theater',
        durationSec: 600 * 60,
        relativePath: 'Raven Stagger/Magical Girl Crystal Genocide',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request(
      `/api/books/${bookId}/audible/search?provider=audible&mode=manual&publisher=Soundbooth%20Theater&region=us`,
      { headers }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ asin: string; publisher: string | null }>;
    };
    expect(body.items[0]?.asin).toBe('B09PUBTEST');
    expect(body.items[0]?.publisher).toBe('Soundbooth Theater');
    expect(
      capturedUrls.some(
        (u) =>
          u.includes('api.audible.com/1.0/catalog/products') &&
          u.includes('publisher=Soundbooth+Theater')
      )
    ).toBe(true);
  });

  it('does not fall back to saved book.isbn in manual auto search when only publisher is queried', async () => {
    const capturedUrls: string[] = [];
    ctx = createTestContext();
    ctx.deps.fetchFn = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      capturedUrls.push(url);
      if (url.includes('api.audible.')) {
        return new Response(JSON.stringify({ products: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'Unique',
        author: 'Sean Oswald',
        publisher: 'Podium Audio',
        isbn: '9781234567890',
        relativePath: 'Sean Oswald/Unique',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request(
      `/api/books/${bookId}/audible/search?provider=auto&mode=manual&publisher=Podium%20Audio&region=us`,
      { headers }
    );
    expect(res.status).toBe(200);
    expect(capturedUrls.some((u) => u.includes('9781234567890'))).toBe(false);
    expect(capturedUrls.every((u) => u.includes('api.audible.'))).toBe(true);
  });

  it('does not send raw .epub double-dash filenames to external providers in ebook auto-search mode', async () => {
    const capturedUrls: string[] = [];
    ctx = createTestContext();
    ctx.deps.fetchFn = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      capturedUrls.push(url);
      if (url.includes('itunes.apple.com')) {
        return new Response(JSON.stringify({ resultCount: 0, results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('googleapis.com/books')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('openlibrary.org')) {
        return new Response(JSON.stringify({ docs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'Death Makes Me Stronger',
        author: 'Eric Vall',
        publisher: 'Eric Vall',
        relativePath:
          '_harem/Eric Vall/Death Makes Me Stronger/Death Makes Me Stronger Book 02/epub/Death Makes Me Stronger 1 -- Eric Vall -- Death Makes Me Stronger 1, 2023 -- Eric Vall.epub',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request(
      `/api/books/${bookId}/audible/search?provider=auto&mode=auto&mediaType=ebook&region=us`,
      { headers }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      searchInfo: { appliedTitle: string; appliedAuthor: string };
    };
    expect(capturedUrls.length).toBeGreaterThan(0);
    for (const url of capturedUrls) {
      const decoded = decodeURIComponent(url);
      expect(decoded).not.toContain('.epub');
      expect(decoded).not.toContain('--');
    }
    expect(body.searchInfo.appliedTitle).not.toContain('.epub');
    expect(body.searchInfo.appliedTitle).not.toContain('--');
    expect(body.searchInfo.appliedTitle).toMatch(/^Death Makes Me Stronger\b/);
    expect(body.searchInfo.appliedAuthor).toBe('Eric Vall');
  });

  it('tries exact DB title first in ebook auto-search, stops if confident, and falls back to path cues if not confident', async () => {
    const capturedTerms: string[] = [];
    let returnConfidentOnDirectTitle = true;

    ctx = createTestContext();
    ctx.deps.fetchFn = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('itunes.apple.com')) {
        const parsed = new URL(url);
        const term = parsed.searchParams.get('term') ?? '';
        capturedTerms.push(term);
        if (returnConfidentOnDirectTitle && term === 'Death Makes Me Stronger Eric Vall') {
          return new Response(
            JSON.stringify({
              resultCount: 1,
              results: [
                {
                  trackId: 1001,
                  trackName: 'Death Makes Me Stronger',
                  artistName: 'Eric Vall',
                  releaseDate: '2025-01-01T00:00:00Z',
                  genres: ['Fantasy'],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (!returnConfidentOnDirectTitle && term.includes('Book 1')) {
          return new Response(
            JSON.stringify({
              resultCount: 1,
              results: [
                {
                  trackId: 1002,
                  trackName: 'Death Makes Me Stronger Book 1',
                  artistName: 'Eric Vall',
                  releaseDate: '2025-01-01T00:00:00Z',
                  genres: ['Fantasy'],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ resultCount: 0, results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('googleapis.com/books')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('openlibrary.org')) {
        return new Response(JSON.stringify({ docs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'Death Makes Me Stronger',
        author: 'Eric Vall',
        relativePath:
          '_harem/Eric Vall/Death Makes Me Stronger/Death Makes Me Stronger Book 01/epub/Death Makes Me Stronger 1 -- Eric Vall -- Death Makes Me Stronger 1, 2023 -- Eric Vall.epub',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Case 1: Pass 1 (exact DB title) returns a confident match -> stops without running Book 1 cue
    const res1 = await ctx.app.request(
      `/api/books/${bookId}/audible/search?provider=auto&mode=auto&mediaType=ebook&region=us`,
      { headers }
    );
    expect(res1.status).toBe(200);
    expect(capturedTerms).toEqual(['Death Makes Me Stronger Eric Vall']);

    // Case 2: Pass 1 returns no confident match -> falls back to Pass 2 (path/filename Book 1 cue)
    capturedTerms.length = 0;
    returnConfidentOnDirectTitle = false;
    const res2 = await ctx.app.request(
      `/api/books/${bookId}/audible/search?provider=auto&mode=auto&mediaType=ebook&region=us`,
      { headers }
    );
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as {
      items: Array<{ title: string }>;
      searchInfo: { fallbackUsed: boolean; requests: Array<{ provider: string }> };
    };
    expect(capturedTerms[0]).toBe('Death Makes Me Stronger Eric Vall');
    expect(capturedTerms.some((t) => t.includes('Book 1'))).toBe(true);
    expect(body2.items[0]?.title).toBe('Death Makes Me Stronger Book 1');
    expect(body2.searchInfo.fallbackUsed).toBe(true);
    expect(body2.searchInfo.requests.length).toBeGreaterThanOrEqual(2);
  });
});
