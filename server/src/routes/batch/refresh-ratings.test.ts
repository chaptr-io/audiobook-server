import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import { bookSeries, books, libraries, series } from '../../db/schema';
import type { BatchJobState } from '../../services/events';

function createAudibleCatalogProduct(overrides: {
  asin: string;
  title: string;
  author: string;
  seriesName?: string;
  sequence?: string;
  rating?: number;
  ratingCount?: number;
  releaseDate?: string;
}) {
  return {
    asin: overrides.asin,
    title: overrides.title,
    authors: [{ name: overrides.author }],
    series: overrides.seriesName
      ? [{ title: overrides.seriesName, sequence: overrides.sequence ?? '1' }]
      : [],
    language: 'english',
    release_date: overrides.releaseDate ?? '2022-05-01',
    rating:
      overrides.rating != null
        ? {
            overall_distribution: {
              display_average_rating: String(overrides.rating),
              num_ratings: overrides.ratingCount ?? 100,
            },
          }
        : undefined,
  };
}

describe('POST /api/books/batch/refresh-ratings with grouped series', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  function seedLibraryData() {
    const now = new Date().toISOString();
    const libId = '00000000-0000-4000-8000-000000000001';
    const seriesId = '00000000-0000-4000-8000-000000000010';
    const book1Id = '00000000-0000-4000-8000-000000000101';
    const book2Id = '00000000-0000-4000-8000-000000000102';
    const standaloneId = '00000000-0000-4000-8000-000000000103';

    ctx.deps.db
      .insert(libraries)
      .values({
        id: libId,
        name: 'Audiobooks',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Galactic Chronicles',
        nameLower: 'galactic chronicles',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: book1Id,
          libraryId: libId,
          relativePath: 'book1',
          title: 'Star Dawn',
          author: 'Jane Author',
          asin: 'B001SERIES1',
          language: 'English',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: book2Id,
          libraryId: libId,
          relativePath: 'book2',
          title: 'Star Dusk',
          author: 'Jane Author',
          asin: 'B002UNMATCH',
          language: 'English',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: standaloneId,
          libraryId: libId,
          relativePath: 'standalone',
          title: 'Solo Voyage',
          author: 'Other Author',
          asin: 'B004STAND01',
          language: 'English',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(bookSeries)
      .values([
        { bookId: book1Id, seriesId, sequence: '1' },
        { bookId: book2Id, seriesId, sequence: '2' },
      ])
      .run();

    return { libId, seriesId, book1Id, book2Id, standaloneId };
  }

  it('checks selected series for missing released books and refreshes remaining book ratings', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const { seriesId, book1Id, book2Id, standaloneId } = seedLibraryData();

    const directAsinLookups: string[] = [];
    ctx.deps.fetchFn = (async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      // Audible series catalog search
      if (url.includes('/1.0/catalog/products?')) {
        return new Response(
          JSON.stringify({
            products: [
              createAudibleCatalogProduct({
                asin: 'B001SERIES1',
                title: 'Star Dawn',
                author: 'Jane Author',
                seriesName: 'Galactic Chronicles',
                sequence: '1',
                rating: 4.8,
                ratingCount: 1200,
              }),
              createAudibleCatalogProduct({
                asin: 'B003MISSING',
                title: 'Star Eclipse',
                author: 'Jane Author',
                seriesName: 'Galactic Chronicles',
                sequence: '3',
                rating: 4.9,
                ratingCount: 800,
                releaseDate: '2023-06-15',
              }),
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Direct Audible product lookup by ASIN for remaining books
      const asinMatch = url.match(/\/1\.0\/catalog\/products\/([A-Z0-9]+)/);
      if (asinMatch) {
        const asin = asinMatch[1]!;
        directAsinLookups.push(asin);
        if (asin === 'B002UNMATCH') {
          return new Response(
            JSON.stringify({
              product: createAudibleCatalogProduct({
                asin,
                title: 'Star Dusk',
                author: 'Jane Author',
                rating: 4.6,
                ratingCount: 540,
              }),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (asin === 'B004STAND01') {
          return new Response(
            JSON.stringify({
              product: createAudibleCatalogProduct({
                asin,
                title: 'Solo Voyage',
                author: 'Other Author',
                rating: 4.3,
                ratingCount: 210,
              }),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }

      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    const refreshJobDone = new Promise<BatchJobState>((resolve) => {
      const unsubscribe = ctx.deps.events.subscribe((event) => {
        if (
          event.type === 'batch_progress' &&
          event.job.kind === 'refresh_ratings' &&
          event.job.status !== 'running'
        ) {
          unsubscribe();
          resolve(event.job);
        }
      });
    });

    const res = await ctx.app.request('/api/books/batch/refresh-ratings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookIds: [book1Id, book2Id, standaloneId],
        seriesIds: [seriesId],
        region: 'us',
      }),
    });

    expect(res.status).toBe(202);
    const initialJob = (await res.json()) as BatchJobState;
    expect(initialJob.kind).toBe('check_series_audible');

    const finalSeriesJob = await ctx.deps.batchJobs.waitForJob(initialJob.jobId);
    expect(finalSeriesJob?.status).toBe('completed');

    const finalRefreshJob = await refreshJobDone;
    expect(finalRefreshJob.status).toBe('completed');
    expect(finalRefreshJob.totalBooks).toBe(2);

    // Series should have 1 missing released book persisted
    const updatedSeries = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    expect(updatedSeries?.audibleMissingCount).toBe(1);
    expect(updatedSeries?.audibleMissingJson).toContain('B003MISSING');

    // Book 1 updated via series search (no redundant direct ASIN lookup)
    const updatedBook1 = ctx.deps.db.select().from(books).where(eq(books.id, book1Id)).get();
    expect(updatedBook1?.rating).toBe(4.8);
    expect(updatedBook1?.ratingCount).toBe(1200);
    expect(directAsinLookups).not.toContain('B001SERIES1');

    // Book 2 (unmatched in series search) and standalone Book 4 updated via follow-up rating refresh
    const updatedBook2 = ctx.deps.db.select().from(books).where(eq(books.id, book2Id)).get();
    expect(updatedBook2?.rating).toBe(4.6);
    expect(updatedBook2?.ratingCount).toBe(540);

    const updatedStandalone = ctx.deps.db
      .select()
      .from(books)
      .where(eq(books.id, standaloneId))
      .get();
    expect(updatedStandalone?.rating).toBe(4.3);
    expect(updatedStandalone?.ratingCount).toBe(210);
    expect(directAsinLookups.sort()).toEqual(['B002UNMATCH', 'B004STAND01']);
  });

  it('runs only refresh_ratings when seriesIds is omitted', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const { seriesId, standaloneId } = seedLibraryData();

    ctx.deps.fetchFn = (async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/1.0/catalog/products/B004STAND01')) {
        return new Response(
          JSON.stringify({
            product: createAudibleCatalogProduct({
              asin: 'B004STAND01',
              title: 'Solo Voyage',
              author: 'Other Author',
              rating: 4.5,
              ratingCount: 300,
            }),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    const res = await ctx.app.request('/api/books/batch/refresh-ratings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookIds: [standaloneId],
        region: 'us',
      }),
    });

    expect(res.status).toBe(202);
    const job = (await res.json()) as BatchJobState;
    expect(job.kind).toBe('refresh_ratings');

    const finalJob = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(finalJob?.status).toBe('completed');

    const updatedStandalone = ctx.deps.db
      .select()
      .from(books)
      .where(eq(books.id, standaloneId))
      .get();
    expect(updatedStandalone?.rating).toBe(4.5);

    const untouchedSeries = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    expect(untouchedSeries?.audibleCheckedAt).toBeNull();
  });

  it('skips follow-up refresh_ratings when check_series_audible is cancelled', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const { seriesId, book1Id, standaloneId } = seedLibraryData();

    let refreshJobStarted = false;
    ctx.deps.events.subscribe((event) => {
      if (event.type === 'batch_progress' && event.job.kind === 'refresh_ratings') {
        refreshJobStarted = true;
      }
    });

    let resolveFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      resolveFetchStarted = resolve;
    });

    ctx.deps.fetchFn = (async (_input, init) => {
      resolveFetchStarted();
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as typeof fetch;

    const res = await ctx.app.request('/api/books/batch/refresh-ratings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookIds: [book1Id, standaloneId],
        seriesIds: [seriesId],
        region: 'us',
      }),
    });

    expect(res.status).toBe(202);
    const job = (await res.json()) as BatchJobState;
    await fetchStarted;

    const cancelOutcome = await ctx.deps.batchJobs.cancelJob(job.jobId);
    expect(cancelOutcome.outcome).toBe('cancelled');

    // Allow microtasks to settle
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(refreshJobStarted).toBe(false);
  });
});
