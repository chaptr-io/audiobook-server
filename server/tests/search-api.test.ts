import { afterEach, describe, expect, test } from 'bun:test';
import { searchBookIdsFts } from '../src/db/fts';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  libraries,
  libraryFolders,
  narrators,
  series,
  unmonitoredMissingBooks,
} from '../src/db/schema';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

const contexts: TestContext[] = [];

function makeCtx(): TestContext {
  const ctx = createTestContext();
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) {
    contexts.pop()?.cleanup();
  }
});

describe('GET /api/search & FTS optimizations', () => {
  test('searches books (FTS5 + BM25), series, authors, narrators, and missing/upcoming releases across libraries', async () => {
    const ctx = makeCtx();
    const { body: admin } = await registerUser(ctx.app, 'admin', 'password123');

    const lib1 = ctx.deps.db.select().from(libraries).get()!;
    const folder1 = ctx.deps.db.select().from(libraryFolders).get()!;
    const now = new Date().toISOString();

    const lib2Id = '22222222-2222-4222-8222-222222222222';
    const folder2Id = '33333333-3333-4333-8333-333333333333';
    ctx.deps.db
      .insert(libraries)
      .values({
        id: lib2Id,
        name: 'Sci-Fi Library',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(libraryFolders)
      .values({
        id: folder2Id,
        libraryId: lib2Id,
        fullPath: '/tmp/scifi-lib',
        createdAt: now,
      })
      .run();

    const authorId = '44444444-4444-4444-8444-444444444444';
    const narratorId = '55555555-5555-4555-8555-555555555555';
    const seriesId = '66666666-6666-4666-8666-666666666666';

    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Brandon Sanderson',
        nameLower: 'brandon sanderson',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(narrators)
      .values({
        id: narratorId,
        name: 'Michael Kramer',
        nameLower: 'michael kramer',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'The Stormlight Archive',
        nameLower: 'the stormlight archive',
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B00OWNED01',
            title: 'The Way of Kings',
            subtitle: null,
            authors: ['Brandon Sanderson'],
            narrators: ['Michael Kramer'],
            sequence: '1',
            coverUrl: null,
            publishedDate: '2010-08-31',
            durationSec: 162000,
            audibleUrl: 'https://www.audible.com/pd/B00OWNED01',
            region: 'us',
          },
          {
            asin: 'B00MISSING1',
            title: 'Words of Radiance',
            subtitle: 'Stormlight Book 2',
            authors: ['Brandon Sanderson'],
            narrators: ['Michael Kramer'],
            sequence: '2',
            coverUrl: null,
            publishedDate: '2014-03-04',
            durationSec: 170000,
            audibleUrl: 'https://www.audible.com/pd/B00MISSING1',
            region: 'us',
          },
          {
            asin: 'B00UNMON01',
            title: 'Stormlight Unmonitored Novella',
            subtitle: null,
            authors: ['Brandon Sanderson'],
            narrators: ['Michael Kramer'],
            sequence: '2.5',
            coverUrl: null,
            publishedDate: '2016-11-22',
            durationSec: 20000,
            audibleUrl: 'https://www.audible.com/pd/B00UNMON01',
            region: 'us',
          },
          {
            asin: 'B00UPCOM01',
            title: 'Stormlight Future Volume',
            subtitle: null,
            authors: ['Brandon Sanderson'],
            narrators: ['Michael Kramer'],
            sequence: '6',
            coverUrl: null,
            publishedDate: '2099-12-01',
            durationSec: null,
            audibleUrl: 'https://www.audible.com/pd/B00UPCOM01',
            region: 'us',
          },
        ]),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(unmonitoredMissingBooks)
      .values({
        key: 'asin:B00UNMON01',
        asin: 'B00UNMON01',
        seriesId,
        title: 'Stormlight Unmonitored Novella',
        createdAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: 'book-1',
          libraryId: lib1.id,
          folderId: folder1.id,
          relativePath: 'book-1',
          title: 'The Way of Kings',
          author: 'Brandon Sanderson',
          narrator: 'Michael Kramer',
          series: 'The Stormlight Archive',
          description: 'Epic fantasy on Roshar.',
          asin: 'B00OWNED01',
          durationSec: 162000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'book-2',
          libraryId: lib2Id,
          folderId: folder2Id,
          relativePath: 'book-2',
          title: 'Stormlight Companion',
          author: 'Brandon Sanderson',
          narrator: 'Michael Kramer',
          description: 'A companion guide in library 2.',
          durationSec: 3600,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(bookAuthors)
      .values([
        { bookId: 'book-1', authorId, position: 0 },
        { bookId: 'book-2', authorId, position: 0 },
      ])
      .run();
    ctx.deps.db
      .insert(bookNarrators)
      .values([
        { bookId: 'book-1', narratorId, position: 0 },
        { bookId: 'book-2', narratorId, position: 0 },
      ])
      .run();
    ctx.deps.db
      .insert(bookSeries)
      .values([{ bookId: 'book-1', seriesId, sequence: '1', position: 0 }])
      .run();

    // FTS helper scopes by libraryId
    expect(searchBookIdsFts(ctx.deps.sqlite, 'stormlight', { libraryId: lib1.id })).toEqual([
      'book-1',
    ]);
    expect(searchBookIdsFts(ctx.deps.sqlite, 'stormlight', { libraryId: lib2Id })).toEqual([
      'book-2',
    ]);

    // All-libraries unified search
    const allRes = await ctx.app.request('/api/search?q=stormlight', {
      headers: { Authorization: `Bearer ${admin.accessToken}` },
    });
    expect(allRes.status).toBe(200);
    const etag = allRes.headers.get('etag');
    expect(etag).toBeTruthy();

    const body = (await allRes.json()) as {
      books: Array<{ id: string; description: string | null; isOrganized: boolean | null }>;
      totalBooks: number;
      series: Array<{ id: string; libraryId: string | null; books: Array<{ id: string }> }>;
      missingBooks: Array<{ book: { asin: string } }>;
      upcomingBooks: Array<{ book: { asin: string } }>;
    };

    expect(body.totalBooks).toBe(2);
    expect(body.books.map((b) => b.id).sort()).toEqual(['book-1', 'book-2']);
    // Compact payload: description omitted & org status skipped
    expect(body.books[0]?.description).toBeNull();
    expect(body.books[0]?.isOrganized).toBeNull();

    expect(body.series.map((s) => s.id)).toEqual([seriesId]);
    expect(body.series[0]?.libraryId).toBe(lib1.id);
    expect(body.series[0]?.books.map((b) => b.id)).toEqual(['book-1']);
    // Owned ASIN and unmonitored ASIN excluded; released vs upcoming separated
    expect(body.missingBooks.map((m) => m.book.asin)).toEqual(['B00MISSING1']);
    expect(body.upcomingBooks.map((m) => m.book.asin)).toEqual(['B00UPCOM01']);

    // ETag 304 Not Modified
    const cachedRes = await ctx.app.request('/api/search?q=stormlight', {
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'If-None-Match': etag!,
      },
    });
    expect(cachedRes.status).toBe(304);

    // Single-library scoped search
    const lib2Res = await ctx.app.request(
      `/api/search?q=stormlight&libraryId=${encodeURIComponent(lib2Id)}`,
      { headers: { Authorization: `Bearer ${admin.accessToken}` } }
    );
    expect(lib2Res.status).toBe(200);
    const lib2Body = (await lib2Res.json()) as {
      books: Array<{ id: string }>;
      series: Array<{ id: string }>;
    };
    expect(lib2Body.books.map((b) => b.id)).toEqual(['book-2']);
    expect(lib2Body.series).toEqual([]);

    // /api/books?includeOrgStatus=false&compact=true skips org status & descriptions
    const booksRes = await ctx.app.request(
      `/api/books?libraryId=${encodeURIComponent(lib1.id)}&search=stormlight&compact=true&includeOrgStatus=false`,
      { headers: { Authorization: `Bearer ${admin.accessToken}` } }
    );
    expect(booksRes.status).toBe(200);
    const booksBody = (await booksRes.json()) as {
      items: Array<{ id: string; description: string | null; isOrganized: boolean | null }>;
    };
    expect(booksBody.items).toHaveLength(1);
    expect(booksBody.items[0]?.description).toBeNull();
    expect(booksBody.items[0]?.isOrganized).toBeNull();
  });
});
