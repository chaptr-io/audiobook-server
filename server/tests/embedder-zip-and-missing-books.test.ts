import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  authors,
  books,
  libraries,
  libraryFolders,
  series,
  trackedBooks,
  tracks,
  unmonitoredMissingBooks,
  users,
} from '../src/db/schema';
import type { FetchLike } from '../src/lib/audible';
import { clearMissingBookEnrichmentCache } from '../src/routes/browse/missing-books';
import { BatchJobSchema } from '../src/routes/schemas/library-and-books';
import { exportUserData, importUserData } from '../src/services/user-data-sync';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('embedder cancellation, ZIP streaming, missing books, and delta sync', () => {
  let ctx: TestContext;

  afterEach(() => {
    clearMissingBookEnrichmentCache();
    ctx?.cleanup();
  });

  it('MetadataEmbedder transitions to cancelled and releases lock when aborted with pre-aborted signal', async () => {
    ctx = createTestContext();
    const now = new Date().toISOString();
    const libId = crypto.randomUUID();
    const bookId = crypto.randomUUID();

    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId: null,
        title: 'Pre-aborted Embed Book',
        author: 'Author',
        relativePath: 'Author/Book',
        durationSec: 600,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: crypto.randomUUID(),
        bookId,
        trackIndex: 0,
        filename: '01.mp3',
        relativePath: 'Author/Book/01.mp3',
        durationSec: 600,
        sizeBytes: 1024,
        mtimeMs: Date.now(),
        mimeType: 'audio/mpeg',
        fingerprint: 'fp-1',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const preAborted = new AbortController();
    preAborted.abort();

    const started = ctx.deps.embedder.startEmbed(bookId, { signal: preAborted.signal });
    expect(started.status).toBe('started');

    const finalJob = await ctx.deps.embedder.waitForJob(bookId);
    expect(finalJob?.status).toBe('cancelled');
    expect(finalJob?.finishedAt).not.toBeNull();
    expect(ctx.deps.embedder.getActiveJobs()).toHaveLength(0);

    // Must not deadlock subsequent file mutations or cancelEmbed
    const lock = ctx.deps.batchJobs.tryAcquireSyncMutation({ kind: 'recycle_delete', bookId });
    expect(lock.ok).toBe(true);
    if (lock.ok) lock.release();
  });

  it('Batch ZIP download streams via pull and cancels cleanly without locked-stream TypeError', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    const libId = crypto.randomUUID();
    const folderId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const bookDir = join(ctx.audiobooksDir, 'ZipBook');
    mkdirSync(bookDir, { recursive: true });
    const filePath = join(bookDir, '01.mp3');
    writeFileSync(filePath, Buffer.alloc(64 * 1024, 0x41));

    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(libraryFolders)
      .values({ id: folderId, libraryId: libId, fullPath: ctx.audiobooksDir, createdAt: now })
      .run();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId,
        title: 'Zip Stream Book',
        author: 'Author',
        relativePath: 'ZipBook',
        durationSec: 600,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: crypto.randomUUID(),
        bookId,
        trackIndex: 0,
        filename: '01.mp3',
        relativePath: 'ZipBook/01.mp3',
        durationSec: 600,
        sizeBytes: 64 * 1024,
        mtimeMs: Date.now(),
        mimeType: 'audio/mpeg',
        fingerprint: 'fp-zip',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request('/api/books/batch/download', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: [bookId] }),
    });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    // Cancelling the consumer reader must succeed without throwing ReadableStream locked TypeError
    await expect(reader.cancel('client-abort')).resolves.toBeUndefined();
  });

  it('GET /api/missing-books/audible/{asin} enriches unpersisted Narrator-discovered ASINs and preserves hc:<id> casing', async () => {
    let fetchCalls = 0;
    const mockFetch: FetchLike = async (input) => {
      fetchCalls++;
      const url = String(input);
      if (url.includes('api.audible.com/1.0/catalog/products/B0NARRAT01')) {
        return new Response(
          JSON.stringify({
            product: {
              asin: 'B0NARRAT01',
              title: 'Narrator Discovered Book',
              authors: [{ name: 'Discovery Author' }],
              narrators: [{ name: 'Discovery Narrator' }],
              publisher_summary: '<p>Live narrator discovery synopsis.</p>',
              release_date: '2026-04-01',
              runtime_length_min: 600,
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

    const res = await ctx.app.request('/api/missing-books/audible/B0NARRAT01?region=us', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      asin: string;
      title: string;
      description: string | null;
      narrators: string[];
    };
    expect(body.asin).toBe('B0NARRAT01');
    expect(body.title).toBe('Narrator Discovered Book');
    expect(body.description).toContain('Live narrator discovery synopsis');
    expect(body.narrators).toEqual(['Discovery Narrator']);

    // Synthetic Hardcover ID: preserves lowercase `hc:<id>`, matches unmonitored key, skips Audible fetch
    const authorId = crypto.randomUUID();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'HC Author',
        nameLower: 'hc author',
        audibleCheckedRegion: 'us',
        audibleMissingJson: JSON.stringify([
          {
            asin: 'hc:98765',
            title: 'Hardcover Only Book',
            authors: ['HC Author'],
            narrators: [],
            publishedDate: '2026-05-01',
            region: 'us',
            audibleUrl: '',
          },
        ]),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(unmonitoredMissingBooks)
      .values({
        key: 'asin:hc:98765',
        asin: 'hc:98765',
        title: 'Hardcover Only Book',
        createdAt: now,
      })
      .run();

    const callsBeforeHc = fetchCalls;
    const hcRes = await ctx.app.request(
      `/api/missing-books/audible/HC:98765?authorId=${authorId}`,
      {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(hcRes.status).toBe(200);
    expect(fetchCalls).toBe(callsBeforeHc);
    const hcBody = (await hcRes.json()) as {
      asin: string;
      unmonitorKey: string;
      isUnmonitored: boolean;
    };
    expect(hcBody.asin).toBe('hc:98765');
    expect(hcBody.unmonitorKey).toBe('asin:hc:98765');
    expect(hcBody.isUnmonitored).toBe(true);
  });

  it('DELETE /api/missing-books/unmonitored/{key} handles literal % without double-decoding or 500 URIError', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    const keyWithPercent = 'series-gap:abc:50%';
    ctx.deps.db
      .insert(unmonitoredMissingBooks)
      .values({ key: keyWithPercent, title: '50% Book', createdAt: now })
      .run();

    const delRes = await ctx.app.request(
      `/api/missing-books/unmonitored/${encodeURIComponent(keyWithPercent)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(delRes.status).toBe(200);
    const remaining = ctx.deps.db
      .select()
      .from(unmonitoredMissingBooks)
      .where(eq(unmonitoredMissingBooks.key, keyWithPercent))
      .all();
    expect(remaining).toHaveLength(0);
  });

  it('Delta user-data export retains books for ratings and importUserData resolves canAccessAllLibraries without options.auth', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const now = new Date().toISOString();
    const libId = crypto.randomUUID();
    const bookId = crypto.randomUUID();

    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId: null,
        title: 'Rated Book',
        author: 'Author',
        asin: 'B0RATED001',
        relativePath: 'Author/Rated Book',
        durationSec: 3600,
        rating: 4.9,
        ratingCount: 1200,
        ratingSource: 'audible',
        ratingCheckedAt: '2026-12-20T00:00:00.000Z',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const exported = await exportUserData(ctx.deps, admin.body.user.id, {
      categories: ['ratings'],
      since: '2026-12-19T00:00:00.000Z',
    });
    expect(exported.ratings).toHaveLength(1);
    expect(Object.keys(exported.books)).toContain(bookId);

    const exportedOlder = await exportUserData(ctx.deps, admin.body.user.id, {
      categories: ['ratings'],
      since: '2026-12-25T00:00:00.000Z',
    });
    expect(exportedOlder.ratings).toHaveLength(0);
    expect(Object.keys(exportedOlder.books)).toHaveLength(0);

    // Non-admin with canAccessAllLibraries=true calling importUserData without options.auth
    ctx.deps.db
      .update(users)
      .set({ canAccessAllLibraries: true })
      .where(eq(users.id, listener.body.user.id))
      .run();

    const importRes = await importUserData(
      ctx.deps,
      listener.body.user.id,
      {
        format: 'audiobook-server-user-data',
        version: 1,
        exportedAt: now,
        source: { username: 'listener' },
        books: exported.books,
        userRatings: [
          {
            bookKey: bookId,
            rating: 5,
            review: 'Great!',
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
      {
        categories: ['userRatings'],
        mode: 'merge',
      }
    );
    expect(importRes.stats.userRatings.created).toBe(1);
    expect(importRes.stats.userRatings.unmatched).toBe(0);
  });

  it('UserRemoteSyncService.runSavedSync returns settings.isRunning === false after completion', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const validExportSnapshot = await exportUserData(ctx.deps, admin.body.user.id, {
      categories: ['progress'],
    });

    ctx.deps.fetchFn = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/auth/login') || url.includes('/api/auth/refresh')) {
        return new Response(
          JSON.stringify({
            accessToken: 'tok-access',
            refreshToken: 'tok-refresh',
            user: { id: 'remote-admin', username: 'admin', role: 'admin' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/api/user-data/export')) {
        return new Response(JSON.stringify(validExportSnapshot), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/user-data/import')) {
        return new Response(
          JSON.stringify({
            dryRun: true,
            mode: 'merge',
            bookMatching: { total: 0, matched: 0, unmatched: 0 },
            stats: {},
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    await ctx.deps.userRemoteSync!.connect(admin.body.user.id, {
      remoteUrl: 'https://93.184.216.34:3000',
      username: 'admin',
      password: 'password123',
      direction: 'pull',
      categories: ['progress'],
    });

    const result = await ctx.deps.userRemoteSync!.runSavedSync(admin.body.user.id, {
      dryRun: true,
    });
    expect(result.settings.isRunning).toBe(false);
  });

  it('PATCH /api/preferences preserves legacy solid chrome backdrop migration', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');

    const res = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        themeStyle: {
          headerChromeStyle: 'solid',
          playerChromeStyle: 'solid',
          bottomChromeStyle: 'solid',
        },
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      themeStyle: {
        headerChromeStyle: string;
        classicTopHeaderBackdrop: string;
        classicStickyHeaderBackdrop: string;
        playerChromeStyle: string;
        classicPlayerBackdrop: string;
        bottomChromeStyle: string;
        classicBottomBackdrop: string;
      };
    };
    expect(body.themeStyle.headerChromeStyle).toBe('classic');
    expect(body.themeStyle.classicTopHeaderBackdrop).toBe('solid');
    expect(body.themeStyle.classicStickyHeaderBackdrop).toBe('solid');
    expect(body.themeStyle.playerChromeStyle).toBe('classic');
    expect(body.themeStyle.classicPlayerBackdrop).toBe('solid');
    expect(body.themeStyle.bottomChromeStyle).toBe('classic');
    expect(body.themeStyle.classicBottomBackdrop).toBe('solid');
  });

  it('enforces required JSON bodies with 400, tolerates empty optional JSON bodies, and validates non-UUID BatchJob item keys', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeader = { Authorization: `Bearer ${admin.body.accessToken}` };

    // Missing Content-Type on required-body mutating routes -> 400 (not 500 or empty 202)
    const missingCtCol = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: authHeader,
    });
    expect(missingCtCol.status).toBe(400);

    const missingCtCron = await ctx.app.request('/api/admin/schedules/preview-cron', {
      method: 'POST',
      headers: authHeader,
    });
    expect(missingCtCron.status).toBe(400);

    const missingCtBatchDel = await ctx.app.request('/api/books/batch/delete/start', {
      method: 'POST',
      headers: authHeader,
    });
    expect(missingCtBatchDel.status).toBe(400);

    // Optional-body route with Content-Type: application/json and empty body -> not 400
    const emptyOptLogout = await ctx.app.request('/api/auth/logout', {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: '',
    });
    expect(emptyOptLogout.status).toBe(200);

    // Non-UUID item keys (backup filename, inbox relPath, recycle ver-<uuid>, prune 'all') match BatchJobSchema
    const parsed = BatchJobSchema.safeParse({
      jobId: crypto.randomUUID(),
      kind: 'backup',
      status: 'completed',
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 1,
      skippedCount: 0,
      failedCount: 0,
      currentBookId: 'audiobook-backup-20261226-manual.tar.gz',
      currentBookTitle: 'Manual Backup',
      percent: 100,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      results: [
        {
          bookId: 'audiobook-backup-20261226-manual.tar.gz',
          title: 'Manual Backup',
          status: 'succeeded',
        },
        {
          bookId: 'ver-11111111-2222-3333-4444-555555555555',
          title: 'Recycled Version',
          status: 'succeeded',
        },
      ],
      error: null,
    });
    expect(parsed.success).toBe(true);
  });

  it('GET /api/search normalizes invalid audibleCheckedRegion and attaches trackedBookId when also in missing JSON', async () => {
    ctx = createTestContext();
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
        name: 'Tracked Overlap Saga',
        nameLower: 'tracked overlap saga',
        tracked: true,
        trackedLibraryId: libId,
        audibleCheckedRegion: 'legacy-invalid-region',
        audibleMissingCount: 1,
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B0OVERLAP1',
            title: 'Overlapping Tracked Book',
            authors: ['Overlap Author'],
            narrators: [],
            sequence: '2',
            publishedDate: '2025-01-01',
            region: 'us',
            audibleUrl: 'https://www.audible.com/pd/B0OVERLAP1',
          },
        ]),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(trackedBooks)
      .values({
        id: trackedId,
        libraryId: libId,
        title: 'Overlapping Tracked Book',
        authorsJson: JSON.stringify(['Overlap Author']),
        narratorsJson: JSON.stringify([]),
        seriesName: 'Tracked Overlap Saga',
        seriesSequence: '2',
        asin: 'B0OVERLAP1',
        publishedDate: '2025-01-01',
        region: 'us',
        source: 'audible',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request('/api/search?q=Tracked+Overlap', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      series: Array<{ id: string; audibleCheckedRegion: string | null }>;
      missingBooks: Array<{ book: { asin: string }; trackedBookId: string | null }>;
    };
    const matchedSeries = body.series.find((s) => s.id === seriesId);
    expect(matchedSeries?.audibleCheckedRegion).toBeNull();

    const resBook = await ctx.app.request('/api/search?q=Overlapping+Tracked', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(resBook.status).toBe(200);
    const bodyBook = (await resBook.json()) as {
      missingBooks: Array<{ book: { asin: string }; trackedBookId: string | null }>;
    };
    const hit = bodyBook.missingBooks.find((m) => m.book.asin === 'B0OVERLAP1');
    expect(hit?.trackedBookId).toBe(trackedId);
  });
});
