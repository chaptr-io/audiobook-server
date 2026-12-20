import { afterEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  books,
  bookSeries,
  libraries,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
} from '../db/schema';
import {
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
  searchAudibleSeriesBooks,
} from '../lib/audible/missing-books';
import { discoverBooksFromProviders } from '../lib/book-discovery';
import { reconcileBookSeriesAudibleMissing } from './relations';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';

describe('Wave 6 audit regressions (discovery, tracking, reconciliation, ETags & matching)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  test('missing-books filters protect distinct ASINs, expand combo sequences, filter by author, tighten fuzzy match, and dedup unnumbered entries', async () => {
    const missingSeries = filterMissingAudibleSeriesBooks(
      [
        {
          asin: 'B000A1',
          title: 'Chronicle',
          subtitle: null,
          authors: ['Jane Doe'],
          narrators: [],
          sequence: null,
          coverUrl: null,
          publishedDate: '2025-01-01',
          durationSec: 3600,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B000A1',
        },
        {
          asin: 'B000A1',
          title: 'Chronicle',
          subtitle: null,
          authors: ['Jane Doe'],
          narrators: [],
          sequence: null,
          coverUrl: null,
          publishedDate: '2025-01-01',
          durationSec: 3600,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B000A1',
        },
        {
          asin: 'B000A2',
          title: 'Book 2',
          subtitle: null,
          authors: ['Jane Doe'],
          narrators: [],
          sequence: '2',
          coverUrl: null,
          publishedDate: '2025-02-01',
          durationSec: 3600,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B000A2',
        },
      ],
      [
        { asin: 'B000OWN1', title: 'Chronicle', sequence: null },
        { asin: 'B000COMBO', title: 'Omnibus', sequence: 'Books 1-3' },
      ]
    );
    // Distinct ASIN keeps unnumbered B000A1 once; Books 1-3 combo covers sequence 2
    expect(missingSeries.map((m) => m.asin)).toEqual(['B000A1']);

    const missingAuthor = filterMissingAudibleAuthorBooks(
      [
        {
          asin: 'B000AUTH2',
          title: 'Same Title',
          subtitle: null,
          authors: ['Jane Doe'],
          narrators: [],
          seriesName: 'Saga',
          sequence: '2',
          coverUrl: null,
          publishedDate: '2025-03-01',
          durationSec: 3600,
          region: 'us',
          audibleUrl: 'https://www.audible.com/pd/B000AUTH2',
        },
      ],
      [
        {
          asin: 'B000AUTH1',
          title: 'Same Title',
          series: [{ name: 'Saga', sequence: '1' }],
        },
      ]
    );
    expect(missingAuthor).toHaveLength(1);

    const found = await searchAudibleSeriesBooks({
      seriesName: 'War',
      author: 'Brandon Sanderson',
      region: 'us',
      fetchFn: async () =>
        Response.json({
          products: [
            {
              asin: 'B0WRONG',
              title: 'Starship Wars',
              authors: [{ name: 'Other Author' }],
              series: [{ title: 'Starship Wars', sequence: '1' }],
              language: 'english',
            },
            {
              asin: 'B0RIGHT',
              title: 'War',
              authors: [{ name: 'Brandon Sanderson' }],
              series: [{ title: 'War', sequence: '1' }],
              language: 'english',
            },
          ],
        }),
    });
    expect(found.map((f) => f.asin)).toEqual(['B0RIGHT']);
  });

  test('discoverBooksFromProviders keeps distinct ASINs/sequences separate and recomputes isUpcoming on merge', async () => {
    const res = await discoverBooksFromProviders({
      query: 'Chronicle',
      region: 'us',
      providers: ['audible', 'hardcover'],
      hardcoverToken: 'tok',
      todayIso: '2026-06-15',
      fetchFn: async (url, _init) => {
        const u = String(url);
        if (u.includes('audible.')) {
          return Response.json({
            products: [
              {
                asin: 'B000ONE',
                title: 'Chronicle',
                authors: [{ name: 'Jane Doe' }],
                series: [{ title: 'Chronicle', sequence: '1' }],
                language: 'english',
              },
              {
                asin: 'B000TWO',
                title: 'Chronicle',
                authors: [{ name: 'Jane Doe' }],
                series: [{ title: 'Chronicle', sequence: '2' }],
                language: 'english',
              },
            ],
          });
        }
        if (u.includes('hardcover')) {
          const body = JSON.parse(String((_init as RequestInit | undefined)?.body ?? '{}')) as {
            query?: string;
          };
          if (body.query?.includes('BooksWithEditions')) {
            return Response.json({
              data: {
                books: [
                  {
                    id: 99,
                    title: 'Chronicle',
                    cached_contributors: [{ author: { name: 'Jane Doe' } }],
                    release_date: '2026-12-31',
                    editions: [],
                  },
                ],
              },
            });
          }
          return Response.json({
            data: {
              search: {
                results: {
                  hits: [
                    {
                      document: {
                        id: 99,
                        title: 'Chronicle',
                        author_names: ['Jane Doe'],
                      },
                    },
                  ],
                },
              },
            },
          });
        }
        return Response.json({ products: [] });
      },
    });
    // Distinct ASINs B000ONE and B000TWO are NOT collapsed together
    const asins = res.candidates.map((c) => c.asin).filter(Boolean);
    expect(asins).toEqual(expect.arrayContaining(['B000ONE', 'B000TWO']));
    // Merged candidate adopts Hardcover's future release date and recomputes isUpcoming = true
    const merged = res.candidates.find((c) => c.providers.includes('hardcover'));
    expect(merged?.publishedDate).toBe('2026-12-31');
    expect(merged?.isUpcoming).toBe(true);
  });

  test('tracked-books handles distinct ASINs, authorless dedup, typography normalization, audibleUrl rebuild on PATCH, and entity_updated events', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin', 'adminpass123');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const events: string[] = [];
    const unsub = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'library_updated') events.push(ev.reason);
    });
    try {
      const r1 = await ctx.app.request('/api/tracked-books', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: 'Same Title',
          authors: ['Jane Doe'],
          asin: 'B000TB1',
          seriesName: 'Hunter’s Code',
          region: 'us',
          source: 'manual',
        }),
      });
      expect(r1.status).toBe(201);
      const b1 = (await r1.json()) as { book: { id: string; seriesName: string } };
      expect(b1.book.seriesName).toBe("Hunter's Code");

      // Same title + author with DISTINCT ASIN creates a second tracked book
      const r2 = await ctx.app.request('/api/tracked-books', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: 'Same Title',
          authors: ['Jane Doe'],
          asin: 'B000TB2',
          region: 'us',
          source: 'manual',
        }),
      });
      expect(r2.status).toBe(201);

      // Authorless manual entries deduplicate cleanly
      const a1 = await ctx.app.request('/api/tracked-books', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: 'Solo Unknown',
          authors: [],
          region: 'us',
          source: 'manual',
        }),
      });
      const a2 = await ctx.app.request('/api/tracked-books', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: 'Solo Unknown',
          authors: [],
          region: 'us',
          source: 'manual',
        }),
      });
      expect(a1.status).toBe(201);
      expect(a2.status).toBe(200);
      expect(((await a2.json()) as { alreadyTracked: boolean }).alreadyTracked).toBe(true);

      // PATCH region updates auto-generated audibleUrl
      const patchRes = await ctx.app.request(`/api/tracked-books/${b1.book.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ region: 'uk' }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as { audibleUrl: string };
      expect(patched.audibleUrl).toContain('audible.co.uk');

      const delRes = await ctx.app.request(`/api/tracked-books/${b1.book.id}`, {
        method: 'DELETE',
        headers,
      });
      expect(delRes.status).toBe(200);
      expect(events.filter((r) => r === 'entity_updated').length).toBeGreaterThanOrEqual(4);
    } finally {
      unsub();
    }
  });

  test('reconcileBookSeriesAudibleMissing updates series, authors, tracked_books, and timestamps while respecting distinct ASINs', () => {
    ctx = createTestContext();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const oldIso = '2025-01-01T00:00:00.000Z';
    const bookId = crypto.randomUUID();
    const seriesId = crypto.randomUUID();
    const authorId = crypto.randomUUID();
    const tbMatchId = crypto.randomUUID();
    const tbDistinctId = crypto.randomUUID();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        title: 'Dune',
        author: 'Frank Herbert',
        asin: 'B000OWNDUNE',
        relativePath: 'dune',
        createdAt: oldIso,
        updatedAt: oldIso,
      })
      .run();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Dune',
        nameLower: 'dune',
        audibleMissingCount: 1,
        audibleMissingJson: JSON.stringify([
          { asin: 'B000OWNDUNE', title: 'Dune', authors: ['Frank Herbert'], sequence: '1' },
        ]),
        createdAt: oldIso,
        updatedAt: oldIso,
      })
      .run();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Frank Herbert',
        nameLower: 'frank herbert',
        audibleMissingCount: 1,
        audibleMissingJson: JSON.stringify([
          { asin: 'B000OWNDUNE', title: 'Dune', authors: ['Frank Herbert'], sequence: '1' },
        ]),
        createdAt: oldIso,
        updatedAt: oldIso,
      })
      .run();
    ctx.deps.db.insert(bookSeries).values({ bookId, seriesId, sequence: '1' }).run();
    ctx.deps.db.insert(bookAuthors).values({ bookId, authorId }).run();
    ctx.deps.db
      .insert(trackedBooks)
      .values([
        {
          id: tbMatchId,
          title: 'Dune',
          authorsJson: JSON.stringify(['Frank Herbert']),
          asin: 'B000OWNDUNE',
          region: 'us',
          source: 'audible',
          createdAt: oldIso,
          updatedAt: oldIso,
        },
        {
          id: tbDistinctId,
          title: 'Dune',
          authorsJson: JSON.stringify(['Frank Herbert']),
          asin: 'B000DIFFASIN',
          region: 'us',
          source: 'audible',
          createdAt: oldIso,
          updatedAt: oldIso,
        },
      ])
      .run();

    reconcileBookSeriesAudibleMissing(ctx.deps.db, bookId);

    const sAfter = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get()!;
    const aAfter = ctx.deps.db.select().from(authors).where(eq(authors.id, authorId)).get()!;
    expect(sAfter.audibleMissingCount).toBe(0);
    expect(sAfter.updatedAt).not.toBe(oldIso);
    expect(aAfter.audibleMissingCount).toBe(0);
    expect(aAfter.updatedAt).not.toBe(oldIso);

    const remainingTb = ctx.deps.db.select().from(trackedBooks).all();
    expect(remainingTb.map((r) => r.id)).toEqual([tbDistinctId]);
  });

  test('series & releases ETags invalidate properly, PATCH /series/:id normalizes typography, and author-audible forwards fetchFn & signal', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin', 'adminpass123');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const nowIso = new Date().toISOString();
    const seriesId = crypto.randomUUID();
    const authorId = crypto.randomUUID();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Test',
        nameLower: 'test',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Jane Doe',
        nameLower: 'jane doe',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const sRes1 = await ctx.app.request('/api/series', { headers });
    const etag1 = sRes1.headers.get('etag')!;
    ctx.deps.db
      .insert(unmonitoredMissingBooks)
      .values({ key: 'asin:B0UNMON1', asin: 'B0UNMON1', title: 'Hidden', createdAt: nowIso })
      .run();
    const sRes2 = await ctx.app.request('/api/series', {
      headers: { ...headers, 'If-None-Match': etag1 },
    });
    expect(sRes2.status).toBe(200);

    const patchRes = await ctx.app.request(`/api/series/${seriesId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name: 'King’s Blades' }),
    });
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { name: string }).name).toBe("King's Blades");

    let fetchUsed = false;
    let sawSignal = false;
    ctx.deps.fetchFn = async (_url, init) => {
      fetchUsed = true;
      sawSignal = Boolean(init?.signal);
      return Response.json({ products: [] });
    };
    const authorRes = await ctx.app.request(`/api/authors/${authorId}/audible-missing?region=us`, {
      headers,
    });
    expect(authorRes.status).toBe(200);
    expect(fetchUsed).toBe(true);
    expect(sawSignal).toBe(true);

    // Releases window ETag includes seriesCount
    const relRes1 = await ctx.app.request('/api/releases/window', { headers });
    const relEtag1 = relRes1.headers.get('etag')!;
    ctx.deps.db
      .insert(series)
      .values({
        id: crypto.randomUUID(),
        name: 'Second',
        nameLower: 'second',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    const relRes2 = await ctx.app.request('/api/releases/window', {
      headers: { ...headers, 'If-None-Match': relEtag1 },
    });
    expect(relRes2.status).toBe(200);

    // PATCH /api/books/:id editing ISBN reconciles tracked_books
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const bookId = crypto.randomUUID();
    const tbId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        title: 'ISBN Reconcile Test',
        relativePath: 'isbn-test',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(trackedBooks)
      .values({
        id: tbId,
        title: 'Different Title',
        authorsJson: JSON.stringify(['Author']),
        isbn: '9780441172719',
        region: 'us',
        source: 'manual',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const patchBookRes = await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ isbn: '9780441172719' }),
    });
    expect(patchBookRes.status).toBe(200);
    expect(
      ctx.deps.db.select().from(trackedBooks).where(eq(trackedBooks.id, tbId)).get()
    ).toBeUndefined();
  });
});
