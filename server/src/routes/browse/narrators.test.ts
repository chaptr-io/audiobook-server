import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import {
  bookNarrators,
  books,
  bookSeries,
  libraries,
  narrators,
  series,
  trackedBooks,
  userLibraries,
  users,
} from '../../db/schema';
import type { FetchLike } from '../../lib/audible';

describe('Narrator Audible Missing API', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('returns missing and upcoming books, excludes owned ASINs & narrator books, keeps alternate-narrator editions, and attaches trackedBookId', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('products_sort_by=-ReleaseDate')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0UPCOMING8',
                title: 'This Inevitable Ruin',
                authors: [{ name: 'Matt Dinniman' }],
                narrators: [{ name: 'Jeff Hays' }],
                series: [{ title: 'Dungeon Crawler Carl', sequence: '8' }],
                language: 'english',
                release_date: '2099-05-01',
                runtime_length_min: 1100,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          products: [
            {
              // Owned by this narrator (matched by ASIN) -> excluded
              asin: 'B0OWNEDDCC1',
              title: 'Dungeon Crawler Carl',
              authors: [{ name: 'Matt Dinniman' }],
              narrators: [{ name: 'Jeff Hays' }],
              series: [{ title: 'Dungeon Crawler Carl', sequence: '1' }],
              language: 'english',
              release_date: '2021-02-01',
            },
            {
              // Owned by this narrator without ASIN (matched by title/series) -> excluded
              asin: 'B0OWNEDNOASIN',
              title: "Carl's Doomsday Scenario",
              authors: [{ name: 'Matt Dinniman' }],
              narrators: [{ name: 'Jeff Hays' }],
              series: [{ title: 'Dungeon Crawler Carl', sequence: '2' }],
              language: 'english',
              release_date: '2021-05-01',
            },
            {
              // Owned in library by exact ASIN even without narrator link -> excluded
              asin: 'B0UNTAGGED1',
              title: 'Untagged Library Book',
              authors: [{ name: 'Some Author' }],
              narrators: [{ name: 'Jeff Hays' }],
              language: 'english',
              release_date: '2022-01-01',
            },
            {
              // Same title owned with a DIFFERENT narrator & ASIN -> kept visible
              asin: 'B0JEFFRECODE',
              title: 'Classic Sci-Fi Novel',
              authors: [{ name: 'Classic Author' }],
              narrators: [{ name: 'Jeff Hays' }],
              language: 'english',
              release_date: '2024-03-15',
            },
            {
              // Missing and already tracked -> included with trackedBookId
              asin: 'B0TRACKED03',
              title: 'The Dungeon Anarchist Cookbook',
              authors: [{ name: 'Matt Dinniman' }],
              narrators: [{ name: 'Jeff Hays' }],
              series: [{ title: 'Dungeon Crawler Carl', sequence: '3' }],
              language: 'english',
              release_date: '2021-08-01',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = mockFetch;
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const now = new Date().toISOString();

    const libId = crypto.randomUUID();
    const narratorId = crypto.randomUUID();
    const otherNarratorId = crypto.randomUUID();
    const seriesId = crypto.randomUUID();
    const trackedId = crypto.randomUUID();

    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(narrators)
      .values([
        {
          id: narratorId,
          name: 'Jeff Hays',
          nameLower: 'jeff hays',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: otherNarratorId,
          name: 'Other Narrator',
          nameLower: 'other narrator',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Dungeon Crawler Carl',
        nameLower: 'dungeon crawler carl',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const book1Id = crypto.randomUUID();
    const book2Id = crypto.randomUUID();
    const bookUntaggedId = crypto.randomUUID();
    const bookOtherNarId = crypto.randomUUID();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: book1Id,
          libraryId: libId,
          title: 'Dungeon Crawler Carl',
          asin: 'B0OWNEDDCC1',
          language: 'en',
          relativePath: 'dcc-1',
          durationSec: 40000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: book2Id,
          libraryId: libId,
          title: "Carl's Doomsday Scenario",
          asin: null,
          language: 'en',
          relativePath: 'dcc-2',
          durationSec: 40000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: bookUntaggedId,
          libraryId: libId,
          title: 'Untagged Library Book',
          asin: 'B0UNTAGGED1',
          language: 'en',
          relativePath: 'untagged',
          durationSec: 30000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: bookOtherNarId,
          libraryId: libId,
          title: 'Classic Sci-Fi Novel',
          asin: 'B0OTHERED01',
          language: 'en',
          relativePath: 'classic',
          durationSec: 35000,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(bookNarrators)
      .values([
        { bookId: book1Id, narratorId },
        { bookId: book2Id, narratorId },
        { bookId: bookOtherNarId, narratorId: otherNarratorId },
      ])
      .run();
    ctx.deps.db
      .insert(bookSeries)
      .values([
        { bookId: book1Id, seriesId, sequence: '1' },
        { bookId: book2Id, seriesId, sequence: '2' },
      ])
      .run();
    ctx.deps.db
      .insert(trackedBooks)
      .values({
        id: trackedId,
        libraryId: libId,
        title: 'The Dungeon Anarchist Cookbook',
        asin: 'B0TRACKED03',
        region: 'us',
        source: 'audible',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Non-admin user can call the read-only discovery endpoint
    const res = await ctx.app.request(
      `/api/narrators/${narratorId}/audible-missing?libraryId=${libId}`,
      {
        headers: { Authorization: `Bearer ${listener.body.accessToken}` },
      }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      narratorId: string;
      narratorName: string;
      region: string;
      missingCount: number;
      upcomingCount: number;
      items: Array<{ asin: string; trackedBookId?: string | null }>;
    };

    expect(body.narratorId).toBe(narratorId);
    expect(body.narratorName).toBe('Jeff Hays');
    expect(body.region).toBe('us');
    expect(body.missingCount).toBe(2);
    expect(body.upcomingCount).toBe(1);
    expect(body.items.map((i) => i.asin)).toEqual(['B0TRACKED03', 'B0UPCOMING8', 'B0JEFFRECODE']);
    expect(body.items.find((i) => i.asin === 'B0TRACKED03')?.trackedBookId).toBe(trackedId);
    expect(body.items.find((i) => i.asin === 'B0JEFFRECODE')?.trackedBookId).toBeUndefined();
    expect(requestedUrls.some((u) => u.includes('narrator=Jeff+Hays'))).toBe(true);

    // Unknown narrator returns 404
    const notFound = await ctx.app.request(
      `/api/narrators/${crypto.randomUUID()}/audible-missing`,
      { headers: { Authorization: `Bearer ${admin.body.accessToken}` } }
    );
    expect(notFound.status).toBe(404);
  });

  it('enforces library access restrictions and returns 502 on upstream failure', async () => {
    ctx = createTestContext();
    ctx.deps.fetchFn = async () => new Response('Upstream error', { status: 500 });
    const admin = await registerUser(ctx.app, 'admin');
    const restricted = await registerUser(ctx.app, 'restricted');
    const now = new Date().toISOString();

    const libA = crypto.randomUUID();
    const libB = crypto.randomUUID();
    const narratorId = crypto.randomUUID();
    const bookId = crypto.randomUUID();

    ctx.deps.db
      .insert(libraries)
      .values([
        { id: libA, name: 'Lib A', createdAt: now, updatedAt: now },
        { id: libB, name: 'Lib B', createdAt: now, updatedAt: now },
      ])
      .run();
    ctx.deps.db
      .insert(narrators)
      .values({
        id: narratorId,
        name: 'Ray Porter',
        nameLower: 'ray porter',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libA,
        title: 'Project Hail Mary',
        relativePath: 'phm',
        durationSec: 50000,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.insert(bookNarrators).values({ bookId, narratorId }).run();

    // Restrict user to libB only
    ctx.deps.db
      .update(users)
      .set({ canAccessAllLibraries: false })
      .where(eq(users.id, restricted.body.user.id))
      .run();
    ctx.deps.db
      .insert(userLibraries)
      .values({ userId: restricted.body.user.id, libraryId: libB, createdAt: now })
      .run();

    const denied = await ctx.app.request(`/api/narrators/${narratorId}/audible-missing`, {
      headers: { Authorization: `Bearer ${restricted.body.accessToken}` },
    });
    expect(denied.status).toBe(404);

    const upstreamErr = await ctx.app.request(`/api/narrators/${narratorId}/audible-missing`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(upstreamErr.status).toBe(502);
  });
});
