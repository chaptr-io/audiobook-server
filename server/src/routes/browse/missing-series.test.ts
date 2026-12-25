import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import {
  authors,
  books,
  libraries,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
} from '../../db/schema';
import type { FetchLike } from '../../lib/audible';
import { clearMissingSeriesDiscoveryCache } from './missing-series';

describe('Missing Series Detail API', () => {
  let ctx: TestContext;

  afterEach(() => {
    clearMissingSeriesDiscoveryCache();
    ctx?.cleanup();
  });

  it('discovers a missing series from Audible, cross-references owned/tracked/unmonitored books & local authors, and caches', async () => {
    let fetchCount = 0;
    const mockFetch: FetchLike = async () => {
      fetchCount++;
      return new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B001OWNED',
              title: 'Storm Front',
              authors: [{ name: 'Jim Butcher' }],
              narrators: [{ name: 'James Marsters' }],
              series: [{ title: 'The Dresden Files', sequence: '1' }],
              release_date: '2000-04-01',
              language: 'english',
              product_images: { '500': 'https://example.com/df1.jpg' },
              publisher_name: 'Penguin Audio',
              publisher_summary: '<p>Harry Dresden is a wizard in Chicago.</p>',
            },
            {
              asin: 'B002TRACK',
              title: 'Fool Moon',
              authors: [{ name: 'Jim Butcher' }],
              narrators: [{ name: 'James Marsters' }],
              series: [{ title: 'The Dresden Files', sequence: '2' }],
              release_date: '2001-01-01',
              language: 'english',
              product_images: { '500': 'https://example.com/df2.jpg' },
            },
            {
              asin: 'B003MISS',
              title: 'Grave Peril',
              authors: [{ name: 'Jim Butcher' }],
              narrators: [{ name: 'James Marsters' }],
              series: [{ title: 'The Dresden Files', sequence: '3' }],
              release_date: '2001-09-01',
              language: 'english',
              product_images: { '500': 'https://example.com/df3.jpg' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = mockFetch;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const libId = crypto.randomUUID();
    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();

    const authorId = crypto.randomUUID();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Jim Butcher',
        nameLower: 'jim butcher',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const ownedBookId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: ownedBookId,
        libraryId: libId,
        title: 'Storm Front',
        asin: 'B001OWNED',
        relativePath: 'storm-front',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const trackedBookId = crypto.randomUUID();
    ctx.deps.db
      .insert(trackedBooks)
      .values({
        id: trackedBookId,
        libraryId: libId,
        title: 'Fool Moon',
        asin: 'B002TRACK',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(unmonitoredMissingBooks)
      .values({
        key: 'asin:B003MISS',
        title: 'Grave Peril',
        createdAt: now,
      })
      .run();

    const res = await ctx.app.request(
      '/api/missing-series/detail?name=The+Dresden+Files&author=Jim+Butcher&region=us',
      { headers: { Authorization: `Bearer ${admin.body.accessToken}` } }
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.name).toBe('The Dresden Files');
    expect(body.existingSeriesId).toBeNull();
    expect(body.authors).toEqual([{ id: authorId, name: 'Jim Butcher' }]);
    expect(body.narrators).toEqual(['James Marsters']);
    expect(body.bookCount).toBe(3);
    expect(body.releasedCount).toBe(3);
    expect(body.upcomingCount).toBe(0);
    expect(body.books).toHaveLength(3);

    expect(body.books[0]).toMatchObject({
      asin: 'B001OWNED',
      ownedBookId,
      trackedBookId: null,
      isUnmonitored: false,
    });
    expect(body.books[1]).toMatchObject({
      asin: 'B002TRACK',
      ownedBookId: null,
      trackedBookId,
      isUnmonitored: false,
    });
    expect(body.books[2]).toMatchObject({
      asin: 'B003MISS',
      ownedBookId: null,
      trackedBookId: null,
      isUnmonitored: true,
    });

    const firstFetchCount = fetchCount;
    expect(firstFetchCount).toBeGreaterThan(0);

    // Second request should hit the LRU cache
    const res2 = await ctx.app.request(
      '/api/missing-series/detail?name=The+Dresden+Files&author=Jim+Butcher&region=us',
      { headers: { Authorization: `Bearer ${admin.body.accessToken}` } }
    );
    expect(res2.status).toBe(200);
    expect(fetchCount).toBe(firstFetchCount);
  });

  it('returns existingSeriesId when the series already exists in the library', async () => {
    const mockFetch: FetchLike = async () =>
      new Response(JSON.stringify({ products: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    ctx = createTestContext();
    ctx.deps.fetchFn = mockFetch;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const libId = crypto.randomUUID();
    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();

    const seriesId = crypto.randomUUID();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'The Expanse',
        nameLower: 'the expanse',
        tracked: true,
        trackedLibraryId: libId,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request('/api/missing-series/detail?name=The+Expanse', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.existingSeriesId).toBe(seriesId);
    expect(body.existingSeriesLibraryId).toBe(libId);
  });

  it('rejects empty name with 400', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');

    const res = await ctx.app.request('/api/missing-series/detail?name=', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(400);
  });

  it('does not leak restricted series, fallbackBooks, or author IDs when user has zero allowed libraries', async () => {
    const { authors, bookAuthors, bookSeries, users } = await import('../../db/schema');
    const { eq } = await import('drizzle-orm');
    ctx = createTestContext();
    ctx.deps.fetchFn = async () =>
      new Response(JSON.stringify({ products: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    await registerUser(ctx.app, 'admin');
    const restricted = await registerUser(ctx.app, 'nolibs');
    ctx.deps.db
      .update(users)
      .set({ canAccessAllLibraries: false, canAccessExplicit: false })
      .where(eq(users.id, restricted.body.user.id))
      .run();

    const now = new Date().toISOString();
    const libId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const seriesId = crypto.randomUUID();
    const authorId = crypto.randomUUID();
    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Restricted Lib', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        title: 'Secret Book',
        author: 'Hidden Writer',
        relativePath: 'Hidden Writer/Secret Book',
        durationSec: 1000,
        explicit: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Hidden Saga',
        nameLower: 'hidden saga',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.insert(bookSeries).values({ bookId, seriesId, sequence: '1' }).run();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Hidden Writer',
        nameLower: 'hidden writer',
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B0HIDDEN99',
            title: 'Hidden Saga 2',
            seriesName: 'Hidden Saga',
            sequence: '2',
            authors: ['Hidden Writer'],
          },
        ]),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.insert(bookAuthors).values({ bookId, authorId }).run();

    const res = await ctx.app.request(
      '/api/missing-series/detail?name=Hidden+Saga&author=Hidden+Writer',
      { headers: { Authorization: `Bearer ${restricted.body.accessToken}` } }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      existingSeriesId: string | null;
      existingSeriesLibraryId: string | null;
      books: unknown[];
      authors: Array<{ id: string | null; name: string }>;
    };
    expect(body.existingSeriesId).toBeNull();
    expect(body.existingSeriesLibraryId).toBeNull();
    expect(body.books).toHaveLength(0);
    expect(body.authors.every((a) => a.id === null)).toBe(true);
  });
});
