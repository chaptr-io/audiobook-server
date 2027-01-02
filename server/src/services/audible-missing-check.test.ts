import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  bookEbooks,
  bookNarrators,
  books,
  bookSeries,
  libraries,
  narrators,
  series,
  unmonitoredMissingBooks,
  userHardcoverSettings,
} from '../db/schema';
import { encryptSecret } from '../lib/crypto';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';

function makeAudibleSeriesResponse(
  products: Array<{
    asin: string;
    title: string;
    seriesTitle: string;
    sequence: string;
    releaseDate?: string;
    isDramatized?: boolean;
  }>
) {
  return new Response(
    JSON.stringify({
      products: products.map((p) => ({
        asin: p.asin,
        title: p.title,
        authors: [{ name: 'Jane Author' }],
        narrators: [{ name: 'Pat Narrator' }],
        release_date: p.releaseDate ?? '2020-01-01',
        runtime_length_min: 600,
        language: 'english',
        format_type: 'unabridged',
        series: [{ title: p.seriesTitle, sequence: p.sequence }],
        product_images: { '500': 'https://m.media-amazon.com/images/I/test.jpg' },
        ...(p.isDramatized ? { subtitle: 'Dramatized Adaptation' } : {}),
      })),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

async function waitForBatchJob(ctx: TestContext, jobId: string) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const current = ctx.deps.batchJobs.getJob(jobId);
    if (current && (current.status === 'completed' || current.status === 'failed')) {
      return current;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  return ctx.deps.batchJobs.getJob(jobId);
}

describe('audible-missing-check unified drift regressions', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  async function seedLibraryAndAdmin() {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    const libId = '00000000-0000-4000-8000-000000000101';
    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', displayOrder: 0, createdAt: now, updatedAt: now })
      .run();
    return {
      admin,
      libId,
      now,
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
    };
  }

  function seedHardcoverToken(userId: string, token: string, now: string) {
    ctx.deps.db
      .insert(userHardcoverSettings)
      .values({
        userId,
        encryptedToken: encryptSecret(token, ctx.deps.config.JWT_SECRET, 'hardcover-token'),
        enabled: true,
        autoSync: false,
        syncReviews: false,
        minProgressPercent: 5,
        minMatchConfidence: 0.85,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  it('batch series check preserves opposite dramatized edition cache and honors unmonitored_missing_books', async () => {
    const { libId, now } = await seedLibraryAndAdmin();
    const seriesId = '00000000-0000-4000-8000-000000000201';
    const bookId = '00000000-0000-4000-8000-000000000301';

    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Mist Saga',
        nameLower: 'mist saga',
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B0DRAMATIZED1',
            title: 'Mist Book 2 (Dramatized Adaptation)',
            authors: ['Jane Author'],
            narrators: ['Full Cast'],
            sequence: '2',
            publishedDate: '2021-01-01',
            durationSec: 3600,
            dramatized: true,
            region: 'us',
            audibleUrl: 'https://www.audible.com/pd/B0DRAMATIZED1',
          },
        ]),
        audibleMissingCount: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        title: 'Mist Book 1',
        author: 'Jane Author',
        relativePath: 'Jane Author/Mist Book 1',
        asin: 'B0STANDARD1',
        dramatized: false,
        durationSec: 3600,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db.insert(bookSeries).values({ bookId, seriesId, sequence: '1' }).run();

    ctx.deps.db
      .insert(unmonitoredMissingBooks)
      .values({
        key: 'asin:B0STANDARD2',
        asin: 'B0STANDARD2',
        seriesId,
        sequence: '2',
        title: 'Mist Book 2',
        createdAt: now,
      })
      .run();

    ctx.deps.fetchFn = async () =>
      makeAudibleSeriesResponse([
        { asin: 'B0STANDARD1', title: 'Mist Book 1', seriesTitle: 'Mist Saga', sequence: '1' },
        { asin: 'B0STANDARD2', title: 'Mist Book 2', seriesTitle: 'Mist Saga', sequence: '2' },
        { asin: 'B0STANDARD3', title: 'Mist Book 3', seriesTitle: 'Mist Saga', sequence: '3' },
      ]);

    const job = ctx.deps.batchJobs.startBatchCheckSeriesAudible([seriesId], { region: 'us' });
    const finalJob = await waitForBatchJob(ctx, job.jobId);
    expect(finalJob?.status).toBe('completed');

    const row = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get()!;
    const cached = JSON.parse(row.audibleMissingJson!) as Array<{
      asin: string;
      dramatized?: boolean;
    }>;
    expect(cached.some((item) => item.asin === 'B0DRAMATIZED1' && item.dramatized === true)).toBe(
      true
    );
    expect(cached.some((item) => item.asin === 'B0STANDARD2')).toBe(true);
    expect(cached.some((item) => item.asin === 'B0STANDARD3')).toBe(true);
    expect(row.audibleMissingCount).toBe(2);
  });

  it('single narrator refresh and batch narrator check both honor unmonitored_missing_books and Hardcover merge', async () => {
    const { admin, libId, now, headers } = await seedLibraryAndAdmin();
    const narratorId = '00000000-0000-4000-8000-000000000401';
    const bookId = '00000000-0000-4000-8000-000000000501';

    seedHardcoverToken(admin.body.user.id, 'hc-test-token', now);

    ctx.deps.db
      .insert(narrators)
      .values({
        id: narratorId,
        name: 'Pat Narrator',
        nameLower: 'pat narrator',
        audibleIncludeHardcover: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        title: 'Owned Narration',
        narrator: 'Pat Narrator',
        relativePath: 'Pat Narrator/Owned Narration',
        asin: 'B0NARR0001',
        durationSec: 3600,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.insert(bookNarrators).values({ bookId, narratorId, position: 0 }).run();
    ctx.deps.db
      .insert(unmonitoredMissingBooks)
      .values({
        key: 'asin:B0NARR0002',
        asin: 'B0NARR0002',
        title: 'Ignored Narration',
        createdAt: now,
      })
      .run();

    let hardcoverCalled = 0;
    ctx.deps.fetchFn = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('hardcover.app')) {
        hardcoverCalled++;
        return new Response(
          JSON.stringify({
            data: {
              books: [],
              search: { results: { hits: [] } },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B0NARR0001',
              title: 'Owned Narration',
              authors: [{ name: 'Jane Author' }],
              narrators: [{ name: 'Pat Narrator' }],
              release_date: '2020-01-01',
              runtime_length_min: 600,
              language: 'english',
            },
            {
              asin: 'B0NARR0002',
              title: 'Ignored Narration',
              authors: [{ name: 'Jane Author' }],
              narrators: [{ name: 'Pat Narrator' }],
              release_date: '2021-01-01',
              runtime_length_min: 600,
              language: 'english',
            },
            {
              asin: 'B0NARR0003',
              title: 'Missing Narration',
              authors: [{ name: 'Jane Author' }],
              narrators: [{ name: 'Pat Narrator' }],
              release_date: '2022-01-01',
              runtime_length_min: 600,
              language: 'english',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const singleRes = await ctx.app.request(
      `/api/narrators/${narratorId}/audible-missing/refresh?region=us&includeHardcover=true`,
      { method: 'POST', headers }
    );
    expect(singleRes.status).toBe(200);
    const singleBody = (await singleRes.json()) as {
      missingCount: number;
      items: Array<{ asin: string; title: string }>;
    };
    expect(singleBody.missingCount).toBe(1);

    const job = ctx.deps.batchJobs.startBatchCheckNarratorsAudible([narratorId], { region: 'us' });
    const finalJob = await waitForBatchJob(ctx, job.jobId);
    expect(finalJob?.status).toBe('completed');

    const row = ctx.deps.db.select().from(narrators).where(eq(narrators.id, narratorId)).get()!;
    expect(row.audibleMissingCount).toBe(1);
    expect(row.audibleIncludeHardcover).toBe(true);
    expect(hardcoverCalled).toBeGreaterThanOrEqual(2);
  });

  it('batch author check preserves Hardcover-merged results and honors unmonitored keys', async () => {
    const { admin, libId, now } = await seedLibraryAndAdmin();
    const authorId = '00000000-0000-4000-8000-000000000601';
    const bookId = '00000000-0000-4000-8000-000000000701';

    seedHardcoverToken(admin.body.user.id, 'hc-author-token', now);

    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'HC Test Author',
        nameLower: 'hc test author',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        title: 'Author Owned Book',
        author: 'HC Test Author',
        relativePath: 'HC Test Author/Owned',
        asin: 'B0AUTH0001',
        durationSec: 3600,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.insert(bookAuthors).values({ bookId, authorId, position: 0 }).run();

    let hardcoverCalled = false;
    ctx.deps.fetchFn = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('hardcover.app')) {
        hardcoverCalled = true;
        return new Response(
          JSON.stringify({
            data: {
              books: [],
              search: { results: { hits: [] } },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B0AUTH0001',
              title: 'Author Owned Book',
              authors: [{ name: 'HC Test Author' }],
              release_date: '2020-01-01',
              runtime_length_min: 600,
              language: 'english',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const job = ctx.deps.batchJobs.startBatchCheckAuthorsAudible([authorId], { region: 'us' });
    const finalJob = await waitForBatchJob(ctx, job.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(hardcoverCalled).toBe(true);
  });

  it('COMPAT(android < 1.22.0): getNarratorRoute omits 0-track ebook-only books for older APKs', async () => {
    const { libId, now, headers } = await seedLibraryAndAdmin();
    const narratorId = '00000000-0000-4000-8000-000000000801';
    const ebookOnlyId = '00000000-0000-4000-8000-000000000901';
    ctx.deps.db
      .insert(narrators)
      .values({
        id: narratorId,
        name: 'Voice Actor',
        nameLower: 'voice actor',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(books)
      .values({
        id: ebookOnlyId,
        libraryId: libId,
        title: 'Ebook Only Entry',
        narrator: 'Voice Actor',
        relativePath: 'Voice Actor/Ebook Only',
        durationSec: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(bookNarrators)
      .values({ bookId: ebookOnlyId, narratorId, position: 0 })
      .run();
    ctx.deps.db
      .insert(bookEbooks)
      .values({
        id: '00000000-0000-4000-8000-000000000902',
        bookId: ebookOnlyId,
        filename: 'book.epub',
        storageKind: 'managed',
        relativePath: 'ebooks/book.epub',
        mimeType: 'application/epub+zip',
        sizeBytes: 100,
        mtimeMs: 1000,
        sha256: 'abc',
        isPrimary: true,
        source: 'upload',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const oldRes = await ctx.app.request(`/api/narrators/${narratorId}`, {
      headers: { ...headers, 'x-app-version': '1.21.9' },
    });
    expect(oldRes.status).toBe(200);
    const oldBody = (await oldRes.json()) as { bookCount: number; books: Array<{ id: string }> };
    expect(oldBody.bookCount).toBe(0);
    expect(oldBody.books).toHaveLength(0);

    const newRes = await ctx.app.request(`/api/narrators/${narratorId}`, {
      headers: { ...headers, 'x-app-version': '1.22.0' },
    });
    expect(newRes.status).toBe(200);
    const newBody = (await newRes.json()) as { bookCount: number; books: Array<{ id: string }> };
    expect(newBody.bookCount).toBe(1);
    expect(newBody.books).toHaveLength(1);
  });
});
