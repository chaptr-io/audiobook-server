import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import { books, libraries, userHardcoverBooks } from '../db/schema';

describe('book-audible routes (reviews authz & cache isolation)', () => {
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
});
