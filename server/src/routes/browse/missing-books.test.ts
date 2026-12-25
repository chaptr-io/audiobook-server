import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import {
  authors,
  bookAuthors,
  bookSeries,
  books,
  libraries,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
  userLibraries,
  users,
} from '../../db/schema';
import type { FetchLike } from '../../lib/audible';
import { clearMissingBookEnrichmentCache } from './missing-books';

describe('Missing Books Detail API', () => {
  let ctx: TestContext;

  afterEach(() => {
    clearMissingBookEnrichmentCache();
    ctx?.cleanup();
  });

  it('resolves a series Audible missing book, enriches description from Audible/Audnexus, and caches the lookup', async () => {
    let fetchCount = 0;
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      fetchCount++;
      if (url.includes('api.audible.com/1.0/catalog/products/B01DXD8S72')) {
        return new Response(
          JSON.stringify({
            product: {
              asin: 'B01DXD8S72',
              title: 'A Court of Mist and Fury',
              subtitle: 'A Court of Thorns and Roses, Book 2',
              authors: [{ name: 'Sarah J. Maas' }],
              narrators: [{ name: 'Jennifer Ikeda' }],
              series: [
                { title: 'Maasverse', sequence: '2' },
                { title: 'A Court of Thorns and Roses', sequence: '2' },
              ],
              publisher_summary:
                '<p>Feyre has undergone more trials than one human woman can carry.</p>',
              publisher_name: 'Recorded Books',
              isbn: '9781520023236',
              language: 'english',
              release_date: '2016-05-03',
              runtime_length_min: 1396,
              product_images: { '1024': 'https://m.media-amazon.com/images/acomaf-1024.jpg' },
              rating: {
                overall_distribution: {
                  display_average_rating: '4.8',
                  num_ratings: 61400,
                },
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = mockFetch;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const libId = crypto.randomUUID();
    const authorId = crypto.randomUUID();
    const seriesId = crypto.randomUUID();
    const bookId = crypto.randomUUID();

    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'scifi', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Sarah J. Maas',
        nameLower: 'sarah j. maas',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId: null,
        title: 'House of Earth and Blood',
        author: 'Sarah J. Maas',
        relativePath: 'Sarah J. Maas/House of Earth and Blood',
        durationSec: 100000,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.insert(bookAuthors).values({ bookId, authorId }).run();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Maasverse',
        nameLower: 'maasverse',
        audibleMissingCount: 1,
        audibleCheckedRegion: 'us',
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B01DXD8S72',
            title: 'A Court of Mist and Fury',
            subtitle: null,
            authors: ['Sarah J. Maas'],
            narrators: ['Jennifer Ikeda'],
            sequence: '2',
            coverUrl: 'https://m.media-amazon.com/images/acomaf-500.jpg',
            publishedDate: '2016-05-03',
            durationSec: 83760,
            rating: 4.8,
            ratingCount: 61400,
            region: 'us',
            audibleUrl: 'https://www.audible.com/pd/B01DXD8S72',
          },
        ]),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.insert(bookSeries).values({ bookId, seriesId, sequence: '1' }).run();

    const res = await ctx.app.request(
      `/api/missing-books/audible/b01dxd8s72?seriesId=${seriesId}`,
      {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      kind: string;
      asin: string;
      isbn: string | null;
      title: string;
      subtitle: string | null;
      description: string | null;
      publisher: string | null;
      authors: Array<{ id: string | null; name: string }>;
      series: Array<{
        id: string | null;
        name: string;
        sequence: string | null;
        libraryId: string | null;
      }>;
      libraries: Array<{ id: string; name: string }>;
      origin: string;
      isUnmonitored: boolean;
      unmonitorKey: string;
      trackedBookId: string | null;
      ownedBookId: string | null;
    };

    expect(body.kind).toBe('audible');
    expect(body.asin).toBe('B01DXD8S72');
    expect(body.title).toBe('A Court of Mist and Fury');
    expect(body.subtitle).toBe('A Court of Thorns and Roses, Book 2');
    expect(body.description).toContain('Feyre has undergone more trials');
    expect(body.isbn).toBe('9781520023236');
    expect(body.publisher).toBe('Recorded Books');
    expect(body.authors).toEqual([{ id: authorId, name: 'Sarah J. Maas' }]);
    expect(body.series[0]).toMatchObject({ id: seriesId, name: 'Maasverse', sequence: '2' });
    expect(body.series[1]).toMatchObject({
      id: null,
      name: 'A Court of Thorns and Roses',
      sequence: '2',
      libraryId: null,
    });
    expect(body.libraries).toEqual([{ id: libId, name: 'scifi' }]);
    expect(body.origin).toBe('series');
    expect(body.isUnmonitored).toBe(false);
    expect(body.unmonitorKey).toBe('asin:B01DXD8S72');
    expect(body.trackedBookId).toBeNull();
    expect(body.ownedBookId).toBeNull();

    const firstFetchCount = fetchCount;
    expect(firstFetchCount).toBeGreaterThan(0);

    // Second request hits in-memory enrichment cache
    const res2 = await ctx.app.request('/api/missing-books/audible/B01DXD8S72', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res2.status).toBe(200);
    expect(fetchCount).toBe(firstFetchCount);
  });

  it('gracefully falls back when Audible enrichment fails and reflects unmonitored state', async () => {
    const failingFetch: FetchLike = async () => {
      throw new Error('Network unreachable');
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = failingFetch;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    const authorId = crypto.randomUUID();

    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Rebecca Yarros',
        nameLower: 'rebecca yarros',
        audibleCheckedRegion: 'us',
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B0AUTH0001',
            title: 'Standalone Author Missing',
            subtitle: null,
            authors: ['Rebecca Yarros'],
            narrators: ['Teddy Hamilton'],
            seriesName: 'Untracked Saga',
            sequence: '1',
            coverUrl: 'https://m.media-amazon.com/images/auth1.jpg',
            publishedDate: '2026-01-15',
            durationSec: 36000,
            rating: 4.7,
            ratingCount: 500,
            region: 'us',
            audibleUrl: 'https://www.audible.com/pd/B0AUTH0001',
          },
        ]),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(unmonitoredMissingBooks)
      .values({
        key: 'asin:B0AUTH0001',
        asin: 'B0AUTH0001',
        title: 'Standalone Author Missing',
        createdAt: now,
      })
      .run();

    const res = await ctx.app.request(
      `/api/missing-books/audible/B0AUTH0001?authorId=${authorId}`,
      {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      title: string;
      description: string | null;
      origin: string;
      isUnmonitored: boolean;
      series: Array<{
        id: string | null;
        name: string;
        sequence: string | null;
        libraryId: string | null;
      }>;
    };
    expect(body.title).toBe('Standalone Author Missing');
    expect(body.description).toBeNull();
    expect(body.origin).toBe('author');
    expect(body.isUnmonitored).toBe(true);
    expect(body.series).toEqual([
      { id: null, name: 'Untracked Saga', sequence: '1', libraryId: null },
    ]);
  });

  it('returns 404 for unknown ASINs and enforces library access restrictions for non-admin users', async () => {
    ctx = createTestContext();
    ctx.deps.fetchFn = async () => new Response('Not found', { status: 404 });
    const admin = await registerUser(ctx.app, 'admin');
    const restricted = await registerUser(ctx.app, 'restricted');
    const now = new Date().toISOString();

    const libA = crypto.randomUUID();
    const libB = crypto.randomUUID();
    const seriesId = crypto.randomUUID();
    const bookId = crypto.randomUUID();

    ctx.deps.db
      .insert(libraries)
      .values([
        { id: libA, name: 'Library A', createdAt: now, updatedAt: now },
        { id: libB, name: 'Library B', createdAt: now, updatedAt: now },
      ])
      .run();

    ctx.deps.db
      .update(users)
      .set({ canAccessAllLibraries: false })
      .where(eq(users.id, restricted.body.user.id))
      .run();
    ctx.deps.db
      .insert(userLibraries)
      .values({ userId: restricted.body.user.id, libraryId: libB, createdAt: now })
      .run();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libA,
        folderId: null,
        title: 'Secret Series Book 1',
        author: 'Hidden Author',
        relativePath: 'Hidden Author/Book 1',
        durationSec: 1000,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Secret Series',
        nameLower: 'secret series',
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B0SECRET02',
            title: 'Secret Series Book 2',
            authors: ['Hidden Author'],
            narrators: [],
            sequence: '2',
            region: 'us',
            audibleUrl: 'https://www.audible.com/pd/B0SECRET02',
          },
        ]),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.insert(bookSeries).values({ bookId, seriesId, sequence: '1' }).run();

    // Unknown ASIN -> 404 even for admin
    const unknownRes = await ctx.app.request('/api/missing-books/audible/B0DOESNOTEXIST', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(unknownRes.status).toBe(404);

    // Restricted user without access to libA -> 404
    const restrictedRes = await ctx.app.request('/api/missing-books/audible/B0SECRET02', {
      headers: { Authorization: `Bearer ${restricted.body.accessToken}` },
    });
    expect(restrictedRes.status).toBe(404);

    // Restricted user with ZERO allowed libraries (scope.impossible === true) -> 404 on both ASIN and gap routes
    const zeroLibUser = await registerUser(ctx.app, 'zerolib');
    ctx.deps.db
      .update(users)
      .set({ canAccessAllLibraries: false, canAccessExplicit: false })
      .where(eq(users.id, zeroLibUser.body.user.id))
      .run();
    const zeroAsinRes = await ctx.app.request('/api/missing-books/audible/B0SECRET02', {
      headers: { Authorization: `Bearer ${zeroLibUser.body.accessToken}` },
    });
    expect(zeroAsinRes.status).toBe(404);
    const zeroGapRes = await ctx.app.request(`/api/missing-books/gap/${seriesId}/2`, {
      headers: { Authorization: `Bearer ${zeroLibUser.body.accessToken}` },
    });
    expect(zeroGapRes.status).toBe(404);

    // Admin can access it -> 200
    const adminRes = await ctx.app.request('/api/missing-books/audible/B0SECRET02', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(adminRes.status).toBe(200);
  });

  it('resolves sequence-gap missing books and detects trackedBookId on ASIN matches', async () => {
    ctx = createTestContext();
    ctx.deps.fetchFn = async () => new Response('Not found', { status: 404 });
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    const libId = crypto.randomUUID();
    const seriesId = crypto.randomUUID();
    const trackedId = crypto.randomUUID();

    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Fantasy', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Gap Saga',
        nameLower: 'gap saga',
        tracked: true,
        trackedLibraryId: libId,
        trackedAuthorHint: 'Jane Author',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(trackedBooks)
      .values({
        id: trackedId,
        libraryId: libId,
        title: 'Tracked Match',
        authorsJson: JSON.stringify(['Jane Author']),
        narratorsJson: JSON.stringify([]),
        asin: 'B0TRACK001',
        region: 'us',
        source: 'audible',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const gapRes = await ctx.app.request(`/api/missing-books/gap/${seriesId}/2`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(gapRes.status).toBe(200);
    const gapBody = (await gapRes.json()) as {
      kind: string;
      title: string;
      unmonitorKey: string;
      series: Array<{ id: string; name: string; sequence: string }>;
      libraries: Array<{ id: string; name: string }>;
    };
    expect(gapBody.kind).toBe('gap');
    expect(gapBody.title).toBe('Book #2');
    expect(gapBody.unmonitorKey).toBe(`series-gap:${seriesId}:2`);
    expect(gapBody.series[0]).toMatchObject({ id: seriesId, name: 'Gap Saga', sequence: '2' });
    expect(gapBody.libraries).toEqual([{ id: libId, name: 'Fantasy' }]);

    const trackedRes = await ctx.app.request('/api/missing-books/audible/B0TRACK001', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(trackedRes.status).toBe(200);
    const trackedBody = (await trackedRes.json()) as { trackedBookId: string | null };
    expect(trackedBody.trackedBookId).toBe(trackedId);
  });
});
