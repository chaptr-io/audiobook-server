import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, type TestContext } from '../../tests/helpers/test-app';
import { trackedBooks, unmonitoredMissingBooks } from '../db/schema';
import {
  persistDiscoveredTrackedBooks,
  resolveSeriesTrackedLibraryId,
  syncHardcoverTrackedBooksForSeries,
} from './series-hardcover-sync';

describe('persistDiscoveredTrackedBooks', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('skips books that are in unmonitored_missing_books by ASIN or series+sequence/title', () => {
    ctx = createTestContext();
    const db = ctx.deps.db;
    const nowIso = '2026-12-21T12:00:00.000Z';

    db.insert(unmonitoredMissingBooks)
      .values([
        {
          key: 'asin:B0H22WP8VS',
          asin: 'B0H22WP8VS',
          seriesId: null,
          sequence: '2',
          title: 'Sisters in Magic',
          authorLabel: 'Glynn Stewart',
          seriesName: 'Spirit Knight',
          createdAt: nowIso,
        },
        {
          key: 'gap:series-1:3',
          asin: null,
          seriesId: null,
          sequence: '3',
          title: 'Third Book',
          authorLabel: 'Glynn Stewart',
          seriesName: 'Spirit Knight',
          createdAt: nowIso,
        },
      ])
      .run();

    const inserted = persistDiscoveredTrackedBooks({
      db,
      seriesName: 'Spirit Knight',
      libraryId: null,
      region: 'us',
      ownedBooks: [],
      audibleMissingBooks: [],
      discoveredBooks: [
        {
          title: 'Sisters in Magic',
          sequence: '2',
          publishedDate: '2027-01-21',
          asin: 'B0H22WP8VS',
          authors: ['Glynn Stewart'],
          narrators: [],
          source: 'hardcover',
        },
        {
          title: 'Third Book',
          sequence: '3',
          publishedDate: '2027-06-01',
          asin: null,
          authors: ['Glynn Stewart'],
          narrators: [],
          source: 'hardcover',
        },
        {
          title: 'Fourth Book',
          sequence: '4',
          publishedDate: '2027-11-01',
          asin: 'B0NEWBOOK4',
          authors: ['Glynn Stewart'],
          narrators: [],
          source: 'hardcover',
        },
      ],
      nowIso,
    });

    expect(inserted).toBe(1);
    const rows = db.select().from(trackedBooks).all();
    expect(rows.map((r) => r.title)).toEqual(['Fourth Book']);
  });
});

describe('resolveSeriesTrackedLibraryId', () => {
  it('prefers explicit trackedLibraryId, falls back to sole owned libraryId, else null', () => {
    expect(resolveSeriesTrackedLibraryId('lib-tracked', ['lib-a'])).toBe('lib-tracked');
    expect(resolveSeriesTrackedLibraryId(null, ['lib-a', 'lib-a'])).toBe('lib-a');
    expect(resolveSeriesTrackedLibraryId(null, ['lib-a', 'lib-b'])).toBeNull();
    expect(resolveSeriesTrackedLibraryId(null, [])).toBeNull();
  });
});

describe('syncHardcoverTrackedBooksForSeries', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('persists only Hardcover books that have an audiobook edition', async () => {
    ctx = createTestContext();
    const db = ctx.deps.db;

    const mockFetch = async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
      if (body.query.includes('SearchHardcoverBooks')) {
        return Response.json({
          data: {
            search: {
              results: {
                hits: [
                  { document: { id: 3001, title: 'Book Twelve Audio', slug: 'book-12-audio' } },
                  { document: { id: 3002, title: 'Book Thirteen Ebook', slug: 'book-13-ebook' } },
                ],
              },
            },
          },
        });
      }
      return Response.json({
        data: {
          books: [
            {
              id: 3001,
              title: 'Book Twelve Audio',
              slug: 'book-12-audio',
              release_date: '2027-03-15',
              cached_contributors: [{ author: { name: 'Shawn Wilson' }, contribution: null }],
              book_series: [{ position: 12, series: { name: 'Ultimate Level 1' } }],
              editions: [
                {
                  id: 101,
                  audio_seconds: 48000,
                  reading_format: { format: 'Audiobook' },
                },
              ],
            },
            {
              id: 3002,
              title: 'Book Thirteen Ebook',
              slug: 'book-13-ebook',
              release_date: '2027-07-01',
              cached_contributors: [{ author: { name: 'Shawn Wilson' }, contribution: null }],
              book_series: [{ position: 13, series: { name: 'Ultimate Level 1' } }],
              editions: [
                {
                  id: 102,
                  pages: 500,
                  reading_format: { format: 'Kindle' },
                },
              ],
            },
          ],
        },
      });
    };

    const inserted = await syncHardcoverTrackedBooksForSeries({
      db,
      seriesName: 'Ultimate Level 1',
      authorHint: 'Shawn Wilson',
      libraryId: null,
      region: 'us',
      hardcoverToken: 'tok_test',
      ownedBooks: [{ title: 'Book Eleven', sequence: '11', asin: 'B0OWNED11' }],
      audibleMissingBooks: [],
      fetchFn: mockFetch,
      nowIso: '2026-12-25T10:00:00.000Z',
    });

    expect(inserted).toBe(1);
    const rows = db.select().from(trackedBooks).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe('Book Twelve Audio');
    expect(rows[0]?.source).toBe('hardcover');
  });

  it('returns 0 gracefully on Hardcover HTTP 429 rate limits without inserting rows', async () => {
    ctx = createTestContext();
    const db = ctx.deps.db;
    let attempts = 0;

    const inserted = await syncHardcoverTrackedBooksForSeries({
      db,
      seriesName: 'Ultimate Level 1',
      authorHint: 'Shawn Wilson',
      libraryId: null,
      region: 'us',
      hardcoverToken: 'tok_test',
      ownedBooks: [],
      audibleMissingBooks: [],
      fetchFn: async () => {
        attempts++;
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': new Date(Date.now() + 25).toISOString() },
        });
      },
    });

    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(inserted).toBe(0);
    expect(db.select().from(trackedBooks).all()).toHaveLength(0);
  });

  it('returns 0 gracefully on Hardcover HTTP 502 upstream errors without inserting rows', async () => {
    ctx = createTestContext();
    const db = ctx.deps.db;
    let attempts = 0;

    const inserted = await syncHardcoverTrackedBooksForSeries({
      db,
      seriesName: 'Ultimate Level 1',
      authorHint: 'Shawn Wilson',
      libraryId: null,
      region: 'us',
      hardcoverToken: 'tok_test',
      ownedBooks: [],
      audibleMissingBooks: [],
      fetchFn: async () => {
        attempts++;
        return new Response('Bad Gateway', {
          status: 502,
          headers: { 'Retry-After': new Date(Date.now() + 25).toISOString() },
        });
      },
    });

    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(inserted).toBe(0);
    expect(db.select().from(trackedBooks).all()).toHaveLength(0);
  });

  it('returns 0 gracefully when Hardcover returns malformed JSON', async () => {
    ctx = createTestContext();
    const db = ctx.deps.db;
    let attempts = 0;

    const inserted = await syncHardcoverTrackedBooksForSeries({
      db,
      seriesName: 'Ultimate Level 1',
      authorHint: 'Shawn Wilson',
      libraryId: null,
      region: 'us',
      hardcoverToken: 'tok_test',
      ownedBooks: [],
      audibleMissingBooks: [],
      fetchFn: async () => {
        attempts++;
        return new Response('<html>502 Bad Gateway</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      },
    });

    expect(attempts).toBe(3);
    expect(inserted).toBe(0);
    expect(db.select().from(trackedBooks).all()).toHaveLength(0);
  }, 15_000);

  it('returns 0 gracefully when Hardcover responds with a GraphQL errors array', async () => {
    ctx = createTestContext();
    const db = ctx.deps.db;

    const insertedOnSearchError = await syncHardcoverTrackedBooksForSeries({
      db,
      seriesName: 'Ultimate Level 1',
      authorHint: 'Shawn Wilson',
      libraryId: null,
      region: 'us',
      hardcoverToken: 'tok_test',
      ownedBooks: [],
      audibleMissingBooks: [],
      fetchFn: async () =>
        Response.json({
          errors: [{ message: 'GraphQL validation failure' }],
        }),
    });

    expect(insertedOnSearchError).toBe(0);
    expect(db.select().from(trackedBooks).all()).toHaveLength(0);

    // Also tolerate GraphQL errors on the follow-up BooksWithEditions enrichment query
    const insertedOnEnrichError = await syncHardcoverTrackedBooksForSeries({
      db,
      seriesName: 'Ultimate Level 1',
      authorHint: 'Shawn Wilson',
      libraryId: null,
      region: 'us',
      hardcoverToken: 'tok_test',
      ownedBooks: [],
      audibleMissingBooks: [],
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
        if (body.query.includes('SearchHardcoverBooks')) {
          return Response.json({
            data: {
              search: {
                results: {
                  hits: [{ document: { id: 4001, title: 'Book 12', slug: 'book-12' } }],
                },
              },
            },
          });
        }
        return Response.json({
          errors: [{ message: 'Database query failed' }],
        });
      },
    });

    expect(insertedOnEnrichError).toBe(0);
    expect(db.select().from(trackedBooks).all()).toHaveLength(0);
  });

  it('handles books with missing or null editions without throwing and still persists valid audiobook siblings', async () => {
    ctx = createTestContext();
    const db = ctx.deps.db;

    const inserted = await syncHardcoverTrackedBooksForSeries({
      db,
      seriesName: 'Ultimate Level 1',
      authorHint: 'Shawn Wilson',
      libraryId: null,
      region: 'us',
      hardcoverToken: 'tok_test',
      ownedBooks: [],
      audibleMissingBooks: [],
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
        if (body.query.includes('SearchHardcoverBooks')) {
          return Response.json({
            data: {
              search: {
                results: {
                  hits: [
                    { document: { id: 5001, title: 'Missing Editions Book', slug: 'missing-ed' } },
                    { document: { id: 5002, title: 'Null Editions Book', slug: 'null-ed' } },
                    { document: { id: 5003, title: 'Valid Audio Book', slug: 'valid-audio' } },
                  ],
                },
              },
            },
          });
        }
        return Response.json({
          data: {
            books: [
              {
                id: 5001,
                title: 'Missing Editions Book',
                slug: 'missing-ed',
                cached_contributors: [{ author: { name: 'Shawn Wilson' }, contribution: null }],
                book_series: [{ position: 14, series: { name: 'Ultimate Level 1' } }],
                // editions intentionally omitted
              },
              {
                id: 5002,
                title: 'Null Editions Book',
                slug: 'null-ed',
                cached_contributors: [{ author: { name: 'Shawn Wilson' }, contribution: null }],
                book_series: [{ position: 15, series: { name: 'Ultimate Level 1' } }],
                editions: null,
              },
              {
                id: 5003,
                title: 'Valid Audio Book',
                slug: 'valid-audio',
                release_date: '2027-09-01',
                cached_contributors: [{ author: { name: 'Shawn Wilson' }, contribution: null }],
                book_series: [{ position: 16, series: { name: 'Ultimate Level 1' } }],
                editions: [
                  {
                    id: 555,
                    audio_seconds: 39600,
                    reading_format: { format: 'Audiobook' },
                  },
                ],
              },
            ],
          },
        });
      },
    });

    expect(inserted).toBe(1);
    const rows = db.select().from(trackedBooks).all();
    expect(rows.map((r) => r.title)).toEqual(['Valid Audio Book']);
  });
});
