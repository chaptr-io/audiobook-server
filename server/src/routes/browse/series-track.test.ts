import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import { books, libraries, series, trackedBooks, userHardcoverSettings } from '../../db/schema';
import type { FetchLike } from '../../lib/audible';
import { encryptSecret } from '../../lib/crypto';
import { cleanupOrphanedEntities, syncBookRelations } from '../../services/relations';

function mockAudibleProductsResponse(products: unknown[]): Response {
  return new Response(JSON.stringify({ products }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Tracked Series Discovery & Lifecycle', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('requires admin role for discover and track endpoints', async () => {
    ctx = createTestContext();
    await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');

    const discRes = await ctx.app.request('/api/series/discover?q=Cradle', {
      headers: { Authorization: `Bearer ${regular.body.accessToken}` },
    });
    expect(discRes.status).toBe(403);

    const trackRes = await ctx.app.request('/api/series/track', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Cradle' }),
    });
    expect(trackRes.status).toBe(403);
  });

  it('discovers series, tracks 0-book series, respects includeTracked & library scoping, survives cleanup, and graduates when Book 1 is imported', async () => {
    const fetchFn: FetchLike = async () =>
      mockAudibleProductsResponse([
        {
          asin: 'B08V8B2CGV',
          title: 'Dungeon Crawler Carl',
          authors: [{ name: 'Matt Dinniman' }],
          narrators: [{ name: 'Jeff Hays' }],
          language: 'english',
          release_date: '2026-12-01',
          product_images: { '500': 'https://m.media-amazon.com/images/dcc1.jpg' },
          series: [{ title: 'Dungeon Crawler Carl', sequence: '1' }],
        },
        {
          asin: 'B09FUT0008',
          title: 'Dungeon Crawler Carl Book 8',
          authors: [{ name: 'Matt Dinniman' }],
          narrators: [{ name: 'Jeff Hays' }],
          language: 'english',
          release_date: '2027-06-15',
          product_images: { '500': 'https://m.media-amazon.com/images/dcc8.jpg' },
          series: [{ title: 'Dungeon Crawler Carl', sequence: '8' }],
        },
      ]);

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const libAId = '00000000-0000-4000-8000-000000000701';
    const libBId = '00000000-0000-4000-8000-000000000702';
    ctx.deps.db
      .insert(libraries)
      .values([
        { id: libAId, name: 'Main Audiobooks', createdAt: now, updatedAt: now },
        { id: libBId, name: 'Kids', createdAt: now, updatedAt: now },
      ])
      .run();

    // 1. Discover series
    const discRes = await ctx.app.request('/api/series/discover?q=Dungeon%20Crawler%20Carl', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(discRes.status).toBe(200);
    const discBody = (await discRes.json()) as {
      candidates: Array<{
        name: string;
        primaryAuthor: string | null;
        existingSeriesId: string | null;
        bookCount: number;
      }>;
    };
    expect(discBody.candidates).toHaveLength(1);
    expect(discBody.candidates[0]!.name).toBe('Dungeon Crawler Carl');
    expect(discBody.candidates[0]!.primaryAuthor).toBe('Matt Dinniman');
    expect(discBody.candidates[0]!.existingSeriesId).toBeNull();

    // 2. Track the discovered series in Library A
    const trackRes = await ctx.app.request('/api/series/track', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Dungeon Crawler Carl',
        authorHint: 'Matt Dinniman',
        libraryId: libAId,
        region: 'us',
      }),
    });
    expect(trackRes.status).toBe(201);
    const trackBody = (await trackRes.json()) as {
      created: boolean;
      audibleWarning: string | null;
      series: {
        id: string;
        name: string;
        tracked: boolean;
        trackedLibraryId: string | null;
        trackedAuthorHint: string | null;
        bookCount: number;
        audibleMissingCount: number | null;
        audibleMissingBooks: Array<{ asin: string; title: string }> | null;
      };
    };
    expect(trackBody.created).toBe(true);
    expect(trackBody.audibleWarning).toBeNull();
    expect(trackBody.series.tracked).toBe(true);
    expect(trackBody.series.trackedLibraryId).toBe(libAId);
    expect(trackBody.series.trackedAuthorHint).toBe('Matt Dinniman');
    expect(trackBody.series.bookCount).toBe(0);
    expect(trackBody.series.audibleMissingBooks?.length).toBe(2);
    const seriesId = trackBody.series.id;

    // 3. Re-discovering now annotates existingSeriesId + existingTracked
    const discAgainRes = await ctx.app.request('/api/series/discover?q=Dungeon%20Crawler%20Carl', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    const discAgainBody = (await discAgainRes.json()) as {
      candidates: Array<{ existingSeriesId: string | null; existingTracked: boolean }>;
    };
    expect(discAgainBody.candidates[0]!.existingSeriesId).toBe(seriesId);
    expect(discAgainBody.candidates[0]!.existingTracked).toBe(true);

    // 4. Orphan cleanup preserves 0-book tracked series
    cleanupOrphanedEntities(ctx.deps.db);
    const stillExists = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    expect(stillExists).toBeDefined();

    // 5. GET /api/series omits 0-book tracked series by default (Android Auto safety)
    const defaultListRes = await ctx.app.request('/api/series', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    const defaultList = (await defaultListRes.json()) as { items: Array<{ id: string }> };
    expect(defaultList.items).toHaveLength(0);

    // 6. GET /api/series?includeTracked=true scopes by libraryId
    const libAListRes = await ctx.app.request(
      `/api/series?includeTracked=true&libraryId=${libAId}`,
      {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    const libAList = (await libAListRes.json()) as {
      items: Array<{ id: string; tracked?: boolean; bookCount: number }>;
    };
    expect(libAList.items).toHaveLength(1);
    expect(libAList.items[0]!.id).toBe(seriesId);
    expect(libAList.items[0]!.tracked).toBe(true);
    expect(libAList.items[0]!.bookCount).toBe(0);

    const libBListRes = await ctx.app.request(
      `/api/series?includeTracked=true&libraryId=${libBId}`,
      {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    const libBList = (await libBListRes.json()) as { items: Array<{ id: string }> };
    expect(libBList.items).toHaveLength(0);

    // 7. GET /api/releases/window includes tracked 0-book series releases
    const relRes = await ctx.app.request(
      `/api/releases/window?pastDays=180&futureDays=all&libraryId=${libAId}`,
      { headers: { Authorization: `Bearer ${admin.body.accessToken}` } }
    );
    expect(relRes.status).toBe(200);
    const relBody = (await relRes.json()) as {
      seriesMissing: Array<{ seriesId: string; items: Array<{ asin: string }> }>;
    };
    expect(relBody.seriesMissing.some((s) => s.seriesId === seriesId)).toBe(true);

    // 8. GET /api/search finds the tracked series and its missing books
    const searchRes = await ctx.app.request(`/api/search?q=Crawler&libraryId=${libAId}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as {
      series: Array<{ id: string; tracked?: boolean }>;
      missingBooks: Array<{ seriesId: string | null }>;
      upcomingBooks: Array<{ seriesId: string | null }>;
    };
    expect(searchBody.series.some((s) => s.id === seriesId && s.tracked)).toBe(true);
    expect(searchBody.missingBooks.length + searchBody.upcomingBooks.length).toBeGreaterThanOrEqual(
      1
    );

    // 9. Importing Book 1 links to the exact same tracked series row and reconciles missing books
    const book1Id = '00000000-0000-4000-8000-000000000799';
    ctx.deps.db
      .insert(books)
      .values({
        id: book1Id,
        libraryId: libAId,
        title: 'Dungeon Crawler Carl',
        author: 'Matt Dinniman',
        asin: 'B08V8B2CGV',
        relativePath: 'dcc-1',
        durationSec: 48000,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    syncBookRelations(ctx.deps.db, book1Id, {
      authors: ['Matt Dinniman'],
      narrators: ['Jeff Hays'],
      series: [{ name: 'Dungeon Crawler Carl', sequence: '1' }],
    });

    const graduatedRes = await ctx.app.request(`/api/series/${seriesId}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(graduatedRes.status).toBe(200);
    const graduated = (await graduatedRes.json()) as {
      id: string;
      bookCount: number;
      audibleMissingBooks: Array<{ asin: string }> | null;
    };
    expect(graduated.bookCount).toBe(1);
    expect(graduated.audibleMissingBooks?.map((b) => b.asin)).toEqual(['B09FUT0008']);
  });

  it('queues and executes batch Audible check for 0-book tracked series using trackedAuthorHint', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (input) => {
      requestedUrls.push(typeof input === 'string' ? input : input.toString());
      return mockAudibleProductsResponse([
        {
          asin: 'B07CRADLE1',
          title: 'Unsouled',
          authors: [{ name: 'Will Wight' }],
          narrators: [{ name: 'Travis Baldree' }],
          language: 'english',
          release_date: '2018-09-25',
          series: [{ title: 'Cradle', sequence: '1' }],
        },
      ]);
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const libId = '00000000-0000-4000-8000-000000000801';
    const seriesId = '00000000-0000-4000-8000-000000000802';
    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Sci-Fi', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Cradle',
        nameLower: 'cradle',
        tracked: true,
        trackedLibraryId: libId,
        trackedAuthorHint: 'Will Wight',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const batchRes = await ctx.app.request('/api/series/batch/check-audible', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ region: 'us', libraryId: libId }),
    });
    expect(batchRes.status).toBe(202);
    const job = (await batchRes.json()) as { id: string };

    // Poll briefly until the in-memory batch job settles
    for (let i = 0; i < 40; i++) {
      const current = ctx.deps.batchJobs.getJob(job.id);
      if (current && (current.status === 'completed' || current.status === 'failed')) {
        expect(current.status).toBe('completed');
        expect(current.succeededCount).toBe(1);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    expect(requestedUrls.some((u) => u.includes('Will+Wight'))).toBe(true);
    const updated = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    expect(updated?.audibleCheckedAt).toBeTruthy();
    expect(updated?.audibleMissingCount).toBe(1);
  });

  it('returns aggregated genres, tags, and library suggestions from /api/series/discover', async () => {
    const fetchFn: FetchLike = async () =>
      mockAudibleProductsResponse([
        {
          asin: 'B0SCIFI101',
          title: 'Orbit One',
          authors: [{ name: 'Nova Author' }],
          language: 'english',
          release_date: '2025-01-01',
          series: [{ title: 'Orbit Saga', sequence: '1' }],
          category_ladders: [
            {
              ladder: [{ name: 'Science Fiction & Fantasy' }, { name: 'Science Fiction' }],
            },
          ],
        },
        {
          asin: 'B0SCIFI102',
          title: 'Orbit Two',
          authors: [{ name: 'Nova Author' }],
          language: 'english',
          release_date: '2026-01-01',
          series: [{ title: 'Orbit Saga', sequence: '2' }],
          category_ladders: [
            {
              ladder: [
                { name: 'Science Fiction & Fantasy' },
                { name: 'Science Fiction' },
                { name: 'Space Opera' },
              ],
            },
          ],
        },
      ]);

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const scifiLibId = '00000000-0000-4000-8000-000000000911';
    const litrpgLibId = '00000000-0000-4000-8000-000000000912';
    ctx.deps.db
      .insert(libraries)
      .values([
        { id: scifiLibId, name: 'scifi', displayOrder: 0, createdAt: now, updatedAt: now },
        { id: litrpgLibId, name: 'litrpg', displayOrder: 1, createdAt: now, updatedAt: now },
      ])
      .run();

    const discRes = await ctx.app.request('/api/series/discover?q=Orbit', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(discRes.status).toBe(200);
    const body = (await discRes.json()) as {
      candidates: Array<{
        name: string;
        genres: string[];
        tags: string[];
        suggestedLibraryId: string | null;
        suggestionReason: string | null;
        suggestionMatchType: string | null;
      }>;
    };
    expect(body.candidates).toHaveLength(1);
    const cand = body.candidates[0]!;
    expect(cand.genres).toEqual(['Science Fiction & Fantasy']);
    expect(cand.tags).toEqual(['Science Fiction', 'Space Opera']);
    expect(cand.suggestedLibraryId).toBe(scifiLibId);
    expect(cand.suggestionMatchType).toBe('genre');
    expect(cand.suggestionReason).toContain('scifi');
  });

  it('updates trackedLibraryId via PATCH /api/series/:id, moves series across library scopes, supports null, and rejects missing libraries', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const libAId = '00000000-0000-4000-8000-000000000951';
    const libBId = '00000000-0000-4000-8000-000000000952';
    const missingLibId = '00000000-0000-4000-8000-000000000999';
    const seriesId = '00000000-0000-4000-8000-000000000953';

    ctx.deps.db
      .insert(libraries)
      .values([
        { id: libAId, name: 'litrpg', displayOrder: 0, createdAt: now, updatedAt: now },
        { id: libBId, name: 'scifi', displayOrder: 1, createdAt: now, updatedAt: now },
      ])
      .run();

    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Love, Death + Robots',
        nameLower: 'love, death + robots',
        tracked: true,
        trackedLibraryId: libAId,
        trackedAuthorHint: 'John Scalzi',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // 1. Reassign from libAId -> libBId
    const patchRes = await ctx.app.request(`/api/series/${seriesId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ trackedLibraryId: libBId }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as { trackedLibraryId: string | null };
    expect(patchBody.trackedLibraryId).toBe(libBId);

    const rowAfterMove = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    expect(rowAfterMove?.trackedLibraryId).toBe(libBId);

    const listARes = await ctx.app.request(`/api/series?libraryId=${libAId}&includeTracked=true`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(listARes.status).toBe(200);
    const listA = (await listARes.json()) as { items: Array<{ id: string }> };
    expect(listA.items.some((s) => s.id === seriesId)).toBe(false);

    const listBRes = await ctx.app.request(`/api/series?libraryId=${libBId}&includeTracked=true`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(listBRes.status).toBe(200);
    const listB = (await listBRes.json()) as {
      items: Array<{ id: string; trackedLibraryId: string | null }>;
    };
    expect(listB.items.some((s) => s.id === seriesId && s.trackedLibraryId === libBId)).toBe(true);

    // 2. Clear trackedLibraryId -> null (All libraries for admin)
    const clearRes = await ctx.app.request(`/api/series/${seriesId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ trackedLibraryId: null }),
    });
    expect(clearRes.status).toBe(200);
    const clearBody = (await clearRes.json()) as { trackedLibraryId: string | null };
    expect(clearBody.trackedLibraryId).toBeNull();

    const [bothARes, bothBRes] = await Promise.all([
      ctx.app.request(`/api/series?libraryId=${libAId}&includeTracked=true`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }),
      ctx.app.request(`/api/series?libraryId=${libBId}&includeTracked=true`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }),
    ]);
    const bothA = (await bothARes.json()) as { items: Array<{ id: string }> };
    const bothB = (await bothBRes.json()) as { items: Array<{ id: string }> };
    expect(bothA.items.some((s) => s.id === seriesId)).toBe(true);
    expect(bothB.items.some((s) => s.id === seriesId)).toBe(true);

    // 3. Reject non-existent library UUID with 404
    const missingLibRes = await ctx.app.request(`/api/series/${seriesId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ trackedLibraryId: missingLibId }),
    });
    expect(missingLibRes.status).toBe(404);
    const missingLibBody = (await missingLibRes.json()) as { error: string };
    expect(missingLibBody.error).toBe('Library not found');
  });

  it('keeps matching tracked_books in sync when a series trackedLibraryId or name changes via PATCH /api/series/:id', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const litrpgLibId = '00000000-0000-4000-8000-000000000961';
    const fantasyLibId = '00000000-0000-4000-8000-000000000962';
    const seriesId = '00000000-0000-4000-8000-000000000963';
    const trackedBookId = '00000000-0000-4000-8000-000000000964';
    const otherTrackedBookId = '00000000-0000-4000-8000-000000000965';

    ctx.deps.db
      .insert(libraries)
      .values([
        { id: litrpgLibId, name: 'litrpg', displayOrder: 0, createdAt: now, updatedAt: now },
        { id: fantasyLibId, name: 'fantasy', displayOrder: 1, createdAt: now, updatedAt: now },
      ])
      .run();

    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Cool series',
        nameLower: 'cool series',
        tracked: true,
        trackedLibraryId: litrpgLibId,
        trackedAuthorHint: 'Cool author',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(trackedBooks)
      .values([
        {
          id: trackedBookId,
          libraryId: litrpgLibId,
          title: 'Cool title',
          authorsJson: JSON.stringify(['Cool author']),
          narratorsJson: JSON.stringify([]),
          seriesName: 'Cool series',
          seriesSequence: '1',
          region: 'us',
          source: 'manual',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: otherTrackedBookId,
          libraryId: litrpgLibId,
          title: 'Unrelated book',
          authorsJson: JSON.stringify(['Other author']),
          narratorsJson: JSON.stringify([]),
          seriesName: 'Other series',
          seriesSequence: '1',
          region: 'us',
          source: 'manual',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // 1. Move series from litrpg -> fantasy; matching tracked book should move too
    const moveRes = await ctx.app.request(`/api/series/${seriesId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ trackedLibraryId: fantasyLibId }),
    });
    expect(moveRes.status).toBe(200);

    const movedBook = ctx.deps.db
      .select()
      .from(trackedBooks)
      .where(eq(trackedBooks.id, trackedBookId))
      .get();
    expect(movedBook?.libraryId).toBe(fantasyLibId);

    const unrelatedBook = ctx.deps.db
      .select()
      .from(trackedBooks)
      .where(eq(trackedBooks.id, otherTrackedBookId))
      .get();
    expect(unrelatedBook?.libraryId).toBe(litrpgLibId);

    // Verify litrpg no longer returns the orphaned tracked book, while fantasy returns both series and book
    const litrpgTrackedRes = await ctx.app.request(`/api/tracked-books?libraryId=${litrpgLibId}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    const litrpgTracked = (await litrpgTrackedRes.json()) as { items: Array<{ id: string }> };
    expect(litrpgTracked.items.some((b) => b.id === trackedBookId)).toBe(false);

    const fantasyTrackedRes = await ctx.app.request(
      `/api/tracked-books?libraryId=${fantasyLibId}`,
      { headers: { Authorization: `Bearer ${admin.body.accessToken}` } }
    );
    const fantasyTracked = (await fantasyTrackedRes.json()) as { items: Array<{ id: string }> };
    expect(fantasyTracked.items.some((b) => b.id === trackedBookId)).toBe(true);

    // 2. Rename series and clear library to null in one PATCH; tracked book updates both fields
    const renameRes = await ctx.app.request(`/api/series/${seriesId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name: 'Cooler series', trackedLibraryId: null }),
    });
    expect(renameRes.status).toBe(200);

    const renamedBook = ctx.deps.db
      .select()
      .from(trackedBooks)
      .where(eq(trackedBooks.id, trackedBookId))
      .get();
    expect(renamedBook?.seriesName).toBe('Cooler series');
    expect(renamedBook?.libraryId).toBeNull();
  });

  it('persists Hardcover-only upcoming discoveredBooks as tracked books without duplicating Audible results', async () => {
    const fetchFn: FetchLike = async () =>
      mockAudibleProductsResponse([
        {
          asin: 'B0H2PPP4CY',
          title: 'Spirit Blade',
          authors: [{ name: 'Glynn Stewart' }],
          narrators: [{ name: 'Nick Cracknell' }],
          language: 'english',
          release_date: '2026-08-18',
          product_images: { '500': 'https://m.media-amazon.com/images/spirit-blade.jpg' },
          series: [{ title: 'Spirit Knight', sequence: '1' }],
        },
      ]);

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    const libId = '00000000-0000-4000-8000-000000000750';
    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'SciFi', createdAt: now, updatedAt: now })
      .run();

    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const trackRes = await ctx.app.request('/api/series/track', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Spirit Knight',
        authorHint: 'Glynn Stewart',
        libraryId: libId,
        region: 'us',
        discoveredBooks: [
          {
            title: 'Spirit Blade',
            sequence: '1',
            publishedDate: '2026-08-18',
            coverUrl: 'https://m.media-amazon.com/images/spirit-blade.jpg',
            asin: 'B0H2PPP4CY',
            audibleUrl: 'https://www.audible.com/pd/B0H2PPP4CY',
            isUpcoming: false,
            authors: ['Glynn Stewart'],
            narrators: ['Nick Cracknell'],
            source: 'audible',
          },
          {
            title: 'Sisters in Magic',
            sequence: '2',
            publishedDate: '2027-01-21',
            coverUrl: 'https://assets.hardcover.app/sisters-in-magic.jpg',
            asin: null,
            audibleUrl: null,
            isUpcoming: true,
            authors: ['Glynn Stewart'],
            narrators: [],
            source: 'hardcover',
          },
        ],
      }),
    });
    expect(trackRes.status).toBe(201);
    const trackBody = (await trackRes.json()) as {
      series: { id: string; audibleMissingBooks: Array<{ title: string }> | null };
    };
    const seriesId = trackBody.series.id;

    // GET /api/series/:id should include the Hardcover-only upcoming book in trackedBooks
    // and NOT duplicate Book #1 (which Audible already returned).
    const detailRes = await ctx.app.request(`/api/series/${seriesId}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      audibleMissingBooks: Array<{ title: string }> | null;
      trackedBooks?: Array<{
        title: string;
        seriesSequence: string | null;
        publishedDate: string | null;
        isUpcoming: boolean;
        source: string;
      }>;
    };
    expect(detail.audibleMissingBooks?.map((b) => b.title)).toEqual(['Spirit Blade']);
    expect(detail.trackedBooks).toHaveLength(1);
    expect(detail.trackedBooks?.[0]).toMatchObject({
      title: 'Sisters in Magic',
      seriesSequence: '2',
      publishedDate: '2027-01-21',
      isUpcoming: true,
      source: 'hardcover',
    });
  });

  it('keeps GET /api/series/:id/audible-missing read-only without persisting trackedBooks or series cache', async () => {
    const fetchFn: FetchLike = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('hardcover.app')) {
        const reqBody = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
        if (reqBody.query?.includes('BooksWithEditions')) {
          return new Response(
            JSON.stringify({
              data: {
                books: [
                  {
                    id: 101,
                    title: 'Spirit Blade',
                    slug: 'spirit-blade',
                    release_date: '2026-08-18',
                    contributions: [{ author: { name: 'Glynn Stewart' } }],
                    book_series: [{ position: 1, series: { name: 'Spirit Knight' } }],
                    editions: [],
                  },
                  {
                    id: 102,
                    title: 'Sisters in Magic',
                    slug: 'sisters-in-magic',
                    release_date: '2027-01-21',
                    image: { url: 'https://assets.hardcover.app/sisters-in-magic.jpg' },
                    contributions: [{ author: { name: 'Glynn Stewart' } }],
                    book_series: [{ position: 2, series: { name: 'Spirit Knight' } }],
                    editions: [
                      {
                        id: 1020,
                        audio_seconds: 36000,
                        reading_format: { format: 'Audiobook' },
                      },
                    ],
                  },
                ],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            data: {
              search: {
                results: {
                  hits: [
                    {
                      document: {
                        id: 101,
                        title: 'Spirit Blade',
                        author_names: ['Glynn Stewart'],
                        release_date: '2026-08-18',
                        featured_series: {
                          position: 1,
                          series: { name: 'Spirit Knight' },
                        },
                      },
                    },
                    {
                      document: {
                        id: 102,
                        title: 'Sisters in Magic',
                        author_names: ['Glynn Stewart'],
                        release_date: '2027-01-21',
                        image: { url: 'https://assets.hardcover.app/sisters-in-magic.jpg' },
                        featured_series: {
                          position: 2,
                          series: { name: 'Spirit Knight' },
                        },
                      },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return mockAudibleProductsResponse([
        {
          asin: 'B0SPIRIT01',
          title: 'Spirit Blade',
          authors: [{ name: 'Glynn Stewart' }],
          language: 'english',
          release_date: '2026-08-18',
          series: [{ title: 'Spirit Knight', sequence: '1' }],
        },
      ]);
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const libId = '00000000-0000-4000-8000-000000000971';
    const seriesId = '00000000-0000-4000-8000-000000000972';
    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'scifi', displayOrder: 0, createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Spirit Knight',
        nameLower: 'spirit knight',
        tracked: true,
        trackedLibraryId: libId,
        trackedAuthorHint: 'Glynn Stewart',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(userHardcoverSettings)
      .values({
        userId: admin.body.user.id,
        encryptedToken: encryptSecret(
          'hc-test-token',
          ctx.deps.config.JWT_SECRET,
          'hardcover-token'
        ),
        enabled: true,
        autoSync: false,
        syncReviews: false,
        minProgressPercent: 5,
        minMatchConfidence: 0.85,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const refreshRes = await ctx.app.request(`/api/series/${seriesId}/audible-missing?region=us`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(refreshRes.status).toBe(200);

    // GET must remain strictly read-only: no trackedBooks or series cache writes
    expect(ctx.deps.db.select().from(trackedBooks).all()).toHaveLength(0);
    const seriesAfterGet = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    expect(seriesAfterGet?.audibleCheckedAt).toBeNull();

    // POST /refresh persists discovered Hardcover tracked books and series cache without duplicates
    const postRefreshRes = await ctx.app.request(
      `/api/series/${seriesId}/audible-missing/refresh?region=us`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(postRefreshRes.status).toBe(200);

    const trackedRows = ctx.deps.db.select().from(trackedBooks).all();
    expect(trackedRows).toHaveLength(1);
    expect(trackedRows[0]).toMatchObject({
      title: 'Sisters in Magic',
      seriesName: 'Spirit Knight',
      seriesSequence: '2',
      publishedDate: '2027-01-21',
      source: 'hardcover',
      libraryId: libId,
    });

    const secondPostRefreshRes = await ctx.app.request(
      `/api/series/${seriesId}/audible-missing/refresh?region=us`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(secondPostRefreshRes.status).toBe(200);
    expect(ctx.deps.db.select().from(trackedBooks).all()).toHaveLength(1);
  });

  it('discovers upcoming Hardcover books in startBatchCheckSeriesAudible and tolerates Hardcover failures', async () => {
    let failHardcover = false;
    const fetchFn: FetchLike = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('hardcover.app')) {
        if (failHardcover) {
          return new Response('Hardcover error', { status: 400 });
        }
        const reqBody = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
        if (reqBody.query?.includes('BooksWithEditions')) {
          return new Response(
            JSON.stringify({
              data: {
                books: [
                  {
                    id: 102,
                    title: 'Sisters in Magic',
                    slug: 'sisters-in-magic',
                    release_date: '2027-01-21',
                    contributions: [{ author: { name: 'Glynn Stewart' } }],
                    book_series: [{ position: 2, series: { name: 'Spirit Knight' } }],
                    editions: [
                      {
                        id: 1020,
                        audio_seconds: 36000,
                        reading_format: { format: 'Audiobook' },
                      },
                    ],
                  },
                ],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            data: {
              search: {
                results: {
                  hits: [
                    {
                      document: {
                        id: 102,
                        title: 'Sisters in Magic',
                        author_names: ['Glynn Stewart'],
                        release_date: '2027-01-21',
                        featured_series: {
                          position: 2,
                          series: { name: 'Spirit Knight' },
                        },
                      },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return mockAudibleProductsResponse([
        {
          asin: 'B0SPIRIT01',
          title: 'Spirit Blade',
          authors: [{ name: 'Glynn Stewart' }],
          language: 'english',
          release_date: '2026-08-18',
          series: [{ title: 'Spirit Knight', sequence: '1' }],
        },
      ]);
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const libId = '00000000-0000-4000-8000-000000000981';
    const seriesId = '00000000-0000-4000-8000-000000000982';
    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'scifi', displayOrder: 0, createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Spirit Knight',
        nameLower: 'spirit knight',
        tracked: true,
        trackedLibraryId: libId,
        trackedAuthorHint: 'Glynn Stewart',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(userHardcoverSettings)
      .values({
        userId: admin.body.user.id,
        encryptedToken: encryptSecret(
          'hc-test-token',
          ctx.deps.config.JWT_SECRET,
          'hardcover-token'
        ),
        enabled: true,
        autoSync: false,
        syncReviews: false,
        minProgressPercent: 5,
        minMatchConfidence: 0.85,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // 1. Hardcover failure should not fail the Audible check
    failHardcover = true;
    const res1 = await ctx.app.request(`/api/series/${seriesId}/audible-missing?region=us`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res1.status).toBe(200);
    expect(ctx.deps.db.select().from(trackedBooks).all()).toHaveLength(0);

    // 2. Batch check without explicit token should resolve admin token and persist Hardcover book
    failHardcover = false;
    const job = ctx.deps.batchJobs.startBatchCheckSeriesAudible([seriesId], { region: 'us' });
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const current = ctx.deps.batchJobs.getJob(job.jobId);
      if (current && (current.status === 'completed' || current.status === 'failed')) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    const finalJob = ctx.deps.batchJobs.getJob(job.jobId);
    expect(finalJob?.status).toBe('completed');
    const trackedRows = ctx.deps.db.select().from(trackedBooks).all();
    expect(trackedRows).toHaveLength(1);
    expect(trackedRows[0]?.title).toBe('Sisters in Magic');
    expect(trackedRows[0]?.source).toBe('hardcover');
  });
});
