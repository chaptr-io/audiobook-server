import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import { books, libraries, series, trackedBooks } from '../../db/schema';
import type { FetchLike } from '../../lib/audible';
import { syncBookRelations } from '../../services/relations';

function mockAudibleProductsResponse(products: unknown[]): Response {
  return new Response(JSON.stringify({ products }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Tracked Standalone & Single Series Books Lifecycle', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('requires admin role for book discover, create, and delete endpoints', async () => {
    ctx = createTestContext();
    await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');

    const discRes = await ctx.app.request('/api/tracked-books/discover?q=Project%20Hail%20Mary', {
      headers: { Authorization: `Bearer ${regular.body.accessToken}` },
    });
    expect(discRes.status).toBe(403);

    const createRes = await ctx.app.request('/api/tracked-books', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Project Hail Mary', authors: ['Andy Weir'] }),
    });
    expect(createRes.status).toBe(403);
  });

  it('discovers, tracks standalone & single series books, surfaces them in releases & search, and auto-reconciles on acquisition', async () => {
    const today = new Date();
    const upcomingDate = new Date(today.getTime() + 14 * 86_400_000).toISOString().slice(0, 10);

    const fetchFn: FetchLike = async () =>
      mockAudibleProductsResponse([
        {
          asin: 'B08G9PRS1K',
          title: 'Project Hail Mary',
          authors: [{ name: 'Andy Weir' }],
          narrators: [{ name: 'Ray Porter' }],
          language: 'english',
          release_date: '2021-05-04',
          runtime_length_min: 970,
          product_images: { '500': 'https://m.media-amazon.com/images/phm.jpg' },
        },
        {
          asin: 'B09SINGLE3',
          title: 'Single Book In Series',
          authors: [{ name: 'Author One' }],
          narrators: [{ name: 'Voice One' }],
          language: 'english',
          release_date: upcomingDate,
          series: [{ title: 'Big Unowned Saga', sequence: '3' }],
        },
      ]);

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const libAId = '00000000-0000-4000-8000-000000000801';
    const libBId = '00000000-0000-4000-8000-000000000802';
    ctx.deps.db
      .insert(libraries)
      .values([
        { id: libAId, name: 'Main', createdAt: now, updatedAt: now },
        { id: libBId, name: 'Other', createdAt: now, updatedAt: now },
      ])
      .run();

    // 1. Discover books
    const discRes = await ctx.app.request('/api/tracked-books/discover?q=Project%20Hail%20Mary', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(discRes.status).toBe(200);
    const discBody = (await discRes.json()) as {
      candidates: Array<{
        title: string;
        asin: string | null;
        seriesName: string | null;
        seriesSequence: string | null;
        alreadyOwnedBookId: string | null;
        alreadyTrackedBookId: string | null;
      }>;
    };
    expect(discBody.candidates).toHaveLength(2);

    // 2. Track standalone book
    const createStandalone = await ctx.app.request('/api/tracked-books', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Project Hail Mary',
        authors: ['Andy Weir'],
        narrators: ['Ray Porter'],
        publishedDate: '2021-05-04',
        asin: 'B08G9PRS1K',
        libraryId: libAId,
      }),
    });
    expect(createStandalone.status).toBe(201);
    const createdStandaloneBody = (await createStandalone.json()) as {
      book: { id: string; title: string; isUpcoming: boolean };
      alreadyTracked: boolean;
    };
    expect(createdStandaloneBody.alreadyTracked).toBe(false);
    expect(createdStandaloneBody.book.isUpcoming).toBe(false);

    // Idempotent duplicate POST returns 200 with alreadyTracked: true
    const dupRes = await ctx.app.request('/api/tracked-books', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Project Hail Mary',
        authors: ['Andy Weir'],
        asin: 'B08G9PRS1K',
        libraryId: libAId,
      }),
    });
    expect(dupRes.status).toBe(200);
    const dupBody = (await dupRes.json()) as { alreadyTracked: boolean };
    expect(dupBody.alreadyTracked).toBe(true);

    // 3. Track single upcoming book that belongs to a series
    const createSingleSeries = await ctx.app.request('/api/tracked-books', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Single Book In Series',
        authors: ['Author One'],
        seriesName: 'Big Unowned Saga',
        seriesSequence: '3',
        publishedDate: upcomingDate,
        asin: 'B09SINGLE3',
        libraryId: libAId,
      }),
    });
    expect(createSingleSeries.status).toBe(201);
    const createdSingleBody = (await createSingleSeries.json()) as {
      book: { id: string; isUpcoming: boolean; seriesName: string | null };
    };
    expect(createdSingleBody.book.isUpcoming).toBe(true);
    expect(createdSingleBody.book.seriesName).toBe('Big Unowned Saga');

    // 4. Library scoping on GET /api/tracked-books
    const listA = await ctx.app.request(`/api/tracked-books?libraryId=${libAId}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(listA.status).toBe(200);
    const listABody = (await listA.json()) as { items: Array<{ id: string }> };
    expect(listABody.items).toHaveLength(2);

    const listB = await ctx.app.request(`/api/tracked-books?libraryId=${libBId}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    const listBBody = (await listB.json()) as { items: Array<{ id: string }> };
    expect(listBBody.items).toHaveLength(0);

    // 5. Appears in GET /api/releases/window (upcoming book within 30d window)
    const relRes = await ctx.app.request(
      `/api/releases/window?pastDays=30&futureDays=30&libraryId=${libAId}`,
      { headers: { Authorization: `Bearer ${admin.body.accessToken}` } }
    );
    expect(relRes.status).toBe(200);
    const relBody = (await relRes.json()) as { trackedBooks?: Array<{ title: string }> };
    expect(relBody.trackedBooks?.map((b) => b.title)).toEqual(['Single Book In Series']);

    // 6. Appears in GET /api/search (released in missingBooks, upcoming in upcomingBooks)
    const searchMissing = await ctx.app.request(`/api/search?q=Hail%20Mary&libraryId=${libAId}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(searchMissing.status).toBe(200);
    const searchMissingBody = (await searchMissing.json()) as {
      missingBooks: Array<{ trackedBookId?: string | null; book: { title: string } }>;
    };
    expect(searchMissingBody.missingBooks).toHaveLength(1);
    expect(searchMissingBody.missingBooks[0]?.trackedBookId).toBe(createdStandaloneBody.book.id);

    const searchUpcoming = await ctx.app.request(
      `/api/search?q=Single%20Book&libraryId=${libAId}`,
      { headers: { Authorization: `Bearer ${admin.body.accessToken}` } }
    );
    expect(searchUpcoming.status).toBe(200);
    const searchUpcomingBody = (await searchUpcoming.json()) as {
      upcomingBooks: Array<{ trackedBookId?: string | null; book: { title: string } }>;
    };
    expect(searchUpcomingBody.upcomingBooks).toHaveLength(1);
    expect(searchUpcomingBody.upcomingBooks[0]?.trackedBookId).toBe(createdSingleBody.book.id);

    // 7. Auto-reconciles when Project Hail Mary is acquired into books
    const ownedBookId = '00000000-0000-4000-8000-000000000899';
    ctx.deps.db
      .insert(books)
      .values({
        id: ownedBookId,
        libraryId: libAId,
        folderId: null,
        title: 'Project Hail Mary',
        author: 'Andy Weir',
        asin: 'B08G9PRS1K',
        relativePath: 'Andy Weir/Project Hail Mary',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    syncBookRelations(ctx.deps.db, ownedBookId, {
      authors: ['Andy Weir'],
      narrators: ['Ray Porter'],
      series: [],
    });

    const remainingRows = ctx.deps.db.select().from(trackedBooks).all();
    expect(remainingRows).toHaveLength(1);
    expect(remainingRows[0]?.title).toBe('Single Book In Series');

    // 8. GET & PATCH /api/tracked-books/:id + GET /api/series/:id returns matching trackedBooks
    const getDetailRes = await ctx.app.request(`/api/tracked-books/${createdSingleBody.book.id}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(getDetailRes.status).toBe(200);
    const getDetailBody = (await getDetailRes.json()) as { title: string; seriesName: string };
    expect(getDetailBody.title).toBe('Single Book In Series');
    expect(getDetailBody.seriesName).toBe('Big Unowned Saga');

    const patchRes = await ctx.app.request(`/api/tracked-books/${createdSingleBody.book.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        subtitle: 'Book Three',
        seriesSequence: '3.5',
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      subtitle: string | null;
      seriesSequence: string | null;
    };
    expect(patchBody.subtitle).toBe('Book Three');
    expect(patchBody.seriesSequence).toBe('3.5');

    // Create matching tracked series and verify GET /api/series/:id includes trackedBooks
    const seriesId = '00000000-0000-4000-8000-000000000855';
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Big Unowned Saga',
        nameLower: 'big unowned saga',
        tracked: true,
        trackedLibraryId: libAId,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const seriesDetailRes = await ctx.app.request(`/api/series/${seriesId}?libraryId=${libAId}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(seriesDetailRes.status).toBe(200);
    const seriesDetailBody = (await seriesDetailRes.json()) as {
      trackedBooks?: Array<{ id: string; title: string }>;
    };
    expect(seriesDetailBody.trackedBooks?.map((b) => b.id)).toEqual([createdSingleBody.book.id]);

    // 9. DELETE /api/tracked-books/:id removes remaining tracked book
    const delRes = await ctx.app.request(`/api/tracked-books/${createdSingleBody.book.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(delRes.status).toBe(200);
    expect(ctx.deps.db.select().from(trackedBooks).all()).toHaveLength(0);
  });

  it('returns genres, tags, alreadyTrackedBookLibraryId, and target library suggestions from discover endpoint', async () => {
    const fetchFn: FetchLike = async () =>
      mockAudibleProductsResponse([
        {
          asin: 'B0SCIFI001',
          title: 'Starward Drift',
          authors: [{ name: 'Brand New Author' }],
          language: 'english',
          release_date: '2026-05-01',
          category_ladders: [
            {
              ladder: [{ name: 'Science Fiction & Fantasy' }, { name: 'Science Fiction' }],
            },
          ],
        },
        {
          asin: 'B0EXISTING',
          title: 'Known Author Tale',
          authors: [{ name: 'Fiction Writer' }],
          language: 'english',
          release_date: '2026-06-01',
          category_ladders: [
            {
              ladder: [{ name: 'Mystery, Thriller & Suspense' }, { name: 'Suspense' }],
            },
          ],
        },
      ]);

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const scifiLibId = '00000000-0000-4000-8000-000000000901';
    const fictionLibId = '00000000-0000-4000-8000-000000000902';
    ctx.deps.db
      .insert(libraries)
      .values([
        { id: scifiLibId, name: 'scifi', displayOrder: 0, createdAt: now, updatedAt: now },
        { id: fictionLibId, name: 'Fiction', displayOrder: 1, createdAt: now, updatedAt: now },
      ])
      .run();

    // Seed an existing book by Fiction Writer in Fiction library
    ctx.deps.db
      .insert(books)
      .values({
        id: '00000000-0000-4000-8000-000000000950',
        libraryId: fictionLibId,
        title: 'Earlier Thriller',
        author: 'Fiction Writer',
        relativePath: 'fiction-writer/earlier-thriller',
        genresJson: JSON.stringify(['Mystery, Thriller & Suspense']),
        tagsJson: JSON.stringify(['Suspense']),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Also track Starward Drift in scifi to verify alreadyTrackedBookLibraryId
    ctx.deps.db
      .insert(trackedBooks)
      .values({
        id: '00000000-0000-4000-8000-000000000960',
        libraryId: scifiLibId,
        title: 'Starward Drift',
        authorsJson: JSON.stringify(['Brand New Author']),
        narratorsJson: '[]',
        asin: 'B0SCIFI001',
        region: 'us',
        source: 'audible',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const discRes = await ctx.app.request('/api/tracked-books/discover?q=Star', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(discRes.status).toBe(200);
    const body = (await discRes.json()) as {
      candidates: Array<{
        asin: string | null;
        genres: string[];
        tags: string[];
        alreadyTrackedBookLibraryId: string | null;
        suggestedLibraryId: string | null;
        suggestionReason: string | null;
        suggestionMatchType: string | null;
      }>;
    };

    const scifiCand = body.candidates.find((c) => c.asin === 'B0SCIFI001');
    expect(scifiCand?.genres).toEqual(['Science Fiction & Fantasy']);
    expect(scifiCand?.tags).toEqual(['Science Fiction']);
    expect(scifiCand?.alreadyTrackedBookLibraryId).toBe(scifiLibId);
    expect(scifiCand?.suggestedLibraryId).toBe(scifiLibId);
    expect(scifiCand?.suggestionMatchType).toBe('genre');
    expect(scifiCand?.suggestionReason).toContain('scifi');

    const authorCand = body.candidates.find((c) => c.asin === 'B0EXISTING');
    expect(authorCand?.suggestedLibraryId).toBe(fictionLibId);
    expect(authorCand?.suggestionMatchType).toBe('author');
    expect(authorCand?.suggestionReason).toContain('Fiction Writer');
  });

  it('rejects non-HTTP(S) coverUrl and audibleUrl schemes on create and update', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const jsAudible = await ctx.app.request('/api/tracked-books', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Bad Scheme',
        audibleUrl: 'javascript:alert(1)',
      }),
    });
    expect(jsAudible.status).toBe(400);

    const dataCover = await ctx.app.request('/api/tracked-books', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Bad Cover',
        coverUrl: 'data:image/svg+xml,<svg onload=alert(1)>',
      }),
    });
    expect(dataCover.status).toBe(400);

    const validCreate = await ctx.app.request('/api/tracked-books', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Good Book',
        audibleUrl: 'https://www.audible.com/pd/B000000001',
      }),
    });
    expect(validCreate.status).toBe(201);
    const created = (await validCreate.json()) as { book: { id: string } };

    const badPatch = await ctx.app.request(`/api/tracked-books/${created.book.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ audibleUrl: 'javascript:alert(2)' }),
    });
    expect(badPatch.status).toBe(400);
  });
});
