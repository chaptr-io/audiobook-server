import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  authors,
  bookEbooks,
  books,
  bookSeries,
  libraries,
  libraryFolders,
  series,
  tracks,
} from '../db/schema';
import { runAutoMatchForBook } from '../lib/auto-match';
import { setAutoMatchSettings } from '../lib/app-settings';
import { QUICK_MATCH_CONCURRENCY } from './batch/runners/audible-jobs';
import { createCoverImage, createMp3Fixture } from '../../tests/helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';

describe('metadata matching, provider error handling, and batch runners', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  test('Quick Match preserves populated fields on sparse overwrite, rejects trashed books, and waits behind active scans', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Frank Herbert', 'Dune');
    mkdirSync(bookDir, { recursive: true });
    await createMp3Fixture(join(bookDir, 'Dune.mp3'), {
      durationSec: 120,
      title: 'Dune',
      artist: 'Frank Herbert',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };
    const duneId = listJson.items[0]!.id;

    // Seed rich metadata + a second trashed book
    ctx.deps.db
      .update(books)
      .set({
        asin: 'B00000ORIG',
        description: 'Original rich description',
        narrator: 'Scott Brick',
        series: 'Dune Chronicles',
        seriesIndex: '1',
        dramatized: true,
      })
      .where(eq(books.id, duneId))
      .run();

    const trashedId = crypto.randomUUID();
    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values({
        id: trashedId,
        libraryId: defaultLib.id,
        title: 'Trashed Book',
        relativePath: 'Trashed/Book',
        durationSec: 60,
        trashedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    // Force Open Library fallback returning a sparse match with empty ASIN, no narrators/series/description
    setAutoMatchSettings(ctx.deps.db, {
      providers: [
        { id: 'open_library', enabled: true },
        { id: 'audible', enabled: false },
        { id: 'itunes', enabled: false },
        { id: 'google_books', enabled: false },
        { id: 'hardcover', enabled: false },
        { id: 'librivox', enabled: false },
        { id: 'internet_archive', enabled: false },
      ],
      enrichAudibleWithAudnexus: false,
      minConfidence: 50,
      confidentMatchThreshold: 60,
    });

    ctx.deps.fetchFn = async () =>
      Response.json({
        docs: [
          {
            key: '/works/OL1W',
            title: 'Dune',
            author_name: ['Frank Herbert'],
            first_publish_year: 1965,
          },
        ],
      });

    const job = ctx.deps.batchJobs.startBatchQuickMatch([duneId, trashedId], {
      provider: 'auto',
      overwriteFields: true,
      skipMatched: false,
      writeSidecar: false,
    });
    const done = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(done?.status).toBe('completed');
    expect(done?.succeededCount).toBe(1);

    const updatedDune = ctx.deps.db.select().from(books).where(eq(books.id, duneId)).get()!;
    expect(updatedDune.asin).toBe('B00000ORIG');
    expect(updatedDune.description).toBe('Original rich description');
    expect(updatedDune.narrator).toBe('Scott Brick');
    expect(updatedDune.series).toBe('Dune Chronicles');
    expect(updatedDune.seriesIndex).toBe('1');
    expect(updatedDune.dramatized).toBe(true);
    expect(updatedDune.metadataUpdatedAt).toBeTruthy();

    const trashedRes = done?.results.find((r) => r.bookId === trashedId);
    expect(trashedRes?.status).toBe('failed');
    expect(trashedRes?.message).toBe('Book is in the recycle bin');

    // Verify conflictSpec queues quick_match behind an active scan
    const origIsRunning = ctx.deps.scanner.isRunning.bind(ctx.deps.scanner);
    ctx.deps.scanner.isRunning = () => true;
    try {
      const queued = ctx.deps.batchJobs.startBatchQuickMatch([duneId], {
        provider: 'auto',
        skipMatched: false,
        writeSidecar: false,
      });
      expect(queued.status).toBe('queued');
      await ctx.deps.batchJobs.cancelJob(queued.jobId, 1000);
    } finally {
      ctx.deps.scanner.isRunning = origIsRunning;
    }
  });

  test('series audible-missing route returns 502 and batch series check preserves cached missing books on 429/503', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const seriesId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const cachedMissing = [
      {
        asin: 'B099CACHED',
        title: 'Cached Missing Book',
        authors: ['Frank Herbert'],
        releaseDate: '2024-01-01',
        sequence: '2',
        region: 'us',
      },
    ];
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Dune',
        nameLower: 'dune',
        tracked: true,
        trackedAuthorHint: 'Frank Herbert',
        audibleMissingCount: 1,
        audibleMissingJson: JSON.stringify(cachedMissing),
        audibleCheckedAt: nowIso,
        audibleCheckedRegion: 'us',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    ctx.deps.fetchFn = async () => new Response('Rate limited', { status: 429 });

    const routeRes = await ctx.app.request(`/api/series/${seriesId}/audible-missing?region=us`, {
      headers: adminHeaders,
    });
    expect(routeRes.status).toBe(502);

    const afterRoute = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get()!;
    expect(afterRoute.audibleMissingCount).toBe(1);
    expect(JSON.parse(afterRoute.audibleMissingJson!)).toHaveLength(1);

    ctx.deps.fetchFn = async () => new Response('Service unavailable', { status: 503 });
    const job = ctx.deps.batchJobs.startBatchCheckSeriesAudible([seriesId], { region: 'us' });
    const done = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(done?.failedCount).toBe(1);

    const afterBatch = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get()!;
    expect(afterBatch.audibleMissingCount).toBe(1);
    expect(JSON.parse(afterBatch.audibleMissingJson!)).toHaveLength(1);
  });

  test('startBatchMatchAuthors invalidates existing author thumbnail when updating portrait', async () => {
    ctx = createTestContext();
    const authorId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Brandon Sanderson',
        nameLower: 'brandon sanderson',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const thumbDir = join(ctx.config.coversDir, 'thumbs');
    mkdirSync(thumbDir, { recursive: true });
    const thumbPath = join(thumbDir, `author-${authorId}.webp`);
    writeFileSync(thumbPath, Buffer.from('stale-thumb'));
    expect(existsSync(thumbPath)).toBe(true);

    const imgFile = join(ctx.rootDir, 'portrait.jpg');
    await createCoverImage(imgFile, 'blue');
    const imgBytes = await Bun.file(imgFile).bytes();

    ctx.deps.fetchFn = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.audnex.us/authors')) {
        if (urlStr.includes('?name=')) {
          return Response.json([{ asin: 'B001IGFHW6', name: 'Brandon Sanderson' }]);
        }
        return Response.json({
          asin: 'B001IGFHW6',
          name: 'Brandon Sanderson',
          description: 'Author bio',
          image: 'https://m.media-amazon.com/images/I/portrait.jpg',
        });
      }
      return new Response(imgBytes, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    };

    const job = ctx.deps.batchJobs.startBatchMatchAuthors([authorId], {
      region: 'us',
      overwriteImage: true,
      overwriteBio: true,
    });
    const done = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(done?.succeededCount).toBe(1);
    expect(existsSync(thumbPath)).toBe(false);
  });

  test('analyze_loudness percent stays <= 100 on resumed run cancel', async () => {
    ctx = createTestContext();
    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const b1 = crypto.randomUUID();
    const b2 = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values([
        {
          id: b1,
          libraryId: defaultLib.id,
          title: 'Book 1',
          relativePath: 'b1',
          durationSec: 60,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: b2,
          libraryId: defaultLib.id,
          title: 'Book 2',
          relativePath: 'b2',
          durationSec: 60,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .run();

    const job = ctx.deps.batchJobs.startBatchAnalyzeLoudness([b1, b2]);
    const done = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(done).toBeTruthy();
    expect(done!.percent).toBeLessThanOrEqual(100);
    expect(done!.percent).toBeGreaterThanOrEqual(0);
  });

  test('runAutoMatchForBook keeps distinct external provider candidates that both have empty ASIN', async () => {
    ctx = createTestContext();
    const autoMatchSettings = setAutoMatchSettings(ctx.deps.db, {
      providers: [
        { id: 'open_library', enabled: true },
        { id: 'audible', enabled: false },
        { id: 'itunes', enabled: false },
        { id: 'google_books', enabled: false },
        { id: 'hardcover', enabled: false },
        { id: 'librivox', enabled: false },
        { id: 'internet_archive', enabled: false },
      ],
      enrichAudibleWithAudnexus: false,
      minConfidence: 95,
      confidentMatchThreshold: 99,
    });

    // First candidate has low score (wrong author), second matches closer — both lack ASIN.
    // With the old `${source}:${asin}` key, the second candidate was dropped before scoring.
    const res = await runAutoMatchForBook({
      input: {
        title: 'Quantum Garden',
        subtitle: null,
        author: 'Derek Kunsken',
        authors: ['Derek Kunsken'],
        narrator: null,
        narrators: [],
        series: null,
        seriesIndex: null,
        seriesList: [],
        publishedYear: 2019,
        durationSec: null,
        asin: null,
        relativePath: 'Derek Kunsken/Quantum Garden',
        primaryTrackFilename: '01.m4b',
        trackFilenames: ['01.m4b'],
      },
      region: 'us',
      provider: 'auto',
      autoMatchSettings,
      fetchFn: async () =>
        Response.json({
          docs: [
            {
              key: '/works/OL1W',
              title: 'Completely Unrelated Title',
              author_name: ['Wrong Author'],
              first_publish_year: 1990,
            },
            {
              key: '/works/OL2W',
              title: 'Quantum',
              author_name: ['Derek Kunsken'],
              first_publish_year: 2019,
            },
          ],
        }),
    });

    expect(res.match).toBeNull();
    expect(res.confidence).not.toBeNull();
    expect(res.confidence!).toBeGreaterThan(40);
  });

  test('sidecar import preserves structured seriesList and metadata-sources resolves cross-folder tracks', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const secondRoot = join(ctx.rootDir, 'extra-root');
    mkdirSync(secondRoot, { recursive: true });
    const folder1 = ctx.deps.db.select().from(libraryFolders).get()!;
    const folder2Id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(libraryFolders)
      .values({
        id: folder2Id,
        libraryId: defaultLib.id,
        fullPath: secondRoot,
        createdAt: nowIso,
      })
      .run();

    const bookDir = join(ctx.audiobooksDir, 'Brandon Sanderson', 'Mistborn');
    mkdirSync(bookDir, { recursive: true });
    writeFileSync(
      join(bookDir, 'metadata.json'),
      JSON.stringify({
        title: 'The Final Empire',
        authors: ['Brandon Sanderson'],
        seriesList: [
          { name: 'Mistborn', sequence: 'Book 1' },
          { name: 'Cosmere', sequence: '1 - 3' },
        ],
      })
    );

    const crossTrackRel = 'CrossFolder/01 Track.mp3';
    mkdirSync(join(secondRoot, 'CrossFolder'), { recursive: true });
    await createMp3Fixture(join(secondRoot, crossTrackRel), {
      durationSec: 10,
      title: 'Cross Folder Track',
      artist: 'Brandon Sanderson',
    });

    const bookId = crypto.randomUUID();
    const trackId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: defaultLib.id,
        folderId: folder1.id,
        title: 'Old Title',
        relativePath: 'Brandon Sanderson/Mistborn',
        durationSec: 10,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: trackId,
        bookId,
        folderId: folder2Id,
        trackIndex: 0,
        filename: '01 Track.mp3',
        relativePath: crossTrackRel,
        durationSec: 10,
        sizeBytes: 1000,
        mtimeMs: Date.now(),
        fingerprint: 'fp-cross-folder',
        mimeType: 'audio/mpeg',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    // Cross-folder track inspection finds the file in secondRoot
    const sourcesRes = await ctx.app.request(
      `/api/books/${bookId}/metadata-sources?trackId=${trackId}`,
      { headers: adminHeaders }
    );
    expect(sourcesRes.status).toBe(200);
    const sourcesJson = (await sourcesRes.json()) as {
      file: { exists: boolean; fullPath: string | null };
    };
    expect(sourcesJson.file.exists).toBe(true);
    expect(sourcesJson.file.fullPath).toContain('extra-root');

    // Sidecar import preserves structured seriesList values
    const importRes = await ctx.app.request(`/api/books/${bookId}/metadata-sources/import`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ source: 'sidecar', importCover: false, writeSidecar: false }),
    });
    expect(importRes.status).toBe(200);

    const linkedSeries = ctx.deps.db
      .select({ name: series.name, sequence: bookSeries.sequence })
      .from(bookSeries)
      .innerJoin(series, eq(bookSeries.seriesId, series.id))
      .where(eq(bookSeries.bookId, bookId))
      .all();
    expect(linkedSeries).toEqual(
      expect.arrayContaining([
        { name: 'Mistborn', sequence: 'Book 1' },
        { name: 'Cosmere', sequence: '1 - 3' },
      ])
    );

    const importedBook = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    expect(importedBook.metadataUpdatedAt).toBeTruthy();
  });

  test('Quick Match runs with bounded concurrency and supports pause/resume cleanly', async () => {
    ctx = createTestContext();
    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const nowIso = new Date().toISOString();

    const bookIds: string[] = [];
    for (let i = 1; i <= 6; i++) {
      const id = crypto.randomUUID();
      bookIds.push(id);
      ctx.deps.db
        .insert(books)
        .values({
          id,
          libraryId: defaultLib.id,
          title: `Concurrent Book ${i}`,
          author: `Author ${i}`,
          relativePath: `Author ${i}/Concurrent Book ${i}`,
          durationSec: 3600,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
    }

    setAutoMatchSettings(ctx.deps.db, {
      providers: [
        { id: 'audible', enabled: true },
        { id: 'itunes', enabled: false },
        { id: 'google_books', enabled: false },
        { id: 'open_library', enabled: false },
        { id: 'hardcover', enabled: false },
        { id: 'librivox', enabled: false },
        { id: 'internet_archive', enabled: false },
      ],
      enrichAudibleWithAudnexus: false,
      minConfidence: 50,
      confidentMatchThreshold: 60,
    });

    let inFlight = 0;
    let maxInFlight = 0;
    const releaseGates: Array<() => void> = [];

    const makeAudibleProduct = (title: string, author: string, idx: number) => ({
      asin: `B00CONC00${idx}`,
      title,
      authors: [{ name: author }],
      narrators: [{ name: 'Narrator' }],
      runtime_length_min: 60,
      language: 'english',
    });

    // 1. Verify bounded concurrency (1 < maxInFlight <= QUICK_MATCH_CONCURRENCY)
    ctx.deps.fetchFn = async (input) => {
      const url = new URL(String(input));
      const title = url.searchParams.get('title') ?? url.searchParams.get('keywords') ?? '';
      const numMatch = title.match(/Concurrent Book (\d+)/);
      const idx = numMatch ? Number(numMatch[1]) : 1;

      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
      inFlight--;

      return Response.json({
        products: [makeAudibleProduct(`Concurrent Book ${idx}`, `Author ${idx}`, idx)],
      });
    };

    const job = ctx.deps.batchJobs.startBatchQuickMatch(bookIds, {
      provider: 'auto',
      skipMatched: false,
      writeSidecar: false,
    });
    const done = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(done?.status).toBe('completed');
    expect(done?.succeededCount).toBe(6);
    expect(done?.completedBooks).toBe(6);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(QUICK_MATCH_CONCURRENCY);

    // 2. Verify pause/resume with concurrent workers drains in-flight items without duplicating or dropping remaining books
    let batchStarted = 0;
    let resolveFirstWaveFull!: () => void;
    const firstWaveFull = new Promise<void>((resolve) => {
      resolveFirstWaveFull = resolve;
    });

    ctx.deps.fetchFn = async (input) => {
      const url = new URL(String(input));
      const title = url.searchParams.get('title') ?? url.searchParams.get('keywords') ?? '';
      const numMatch = title.match(/Concurrent Book (\d+)/);
      const idx = numMatch ? Number(numMatch[1]) : 1;

      batchStarted++;
      if (batchStarted <= QUICK_MATCH_CONCURRENCY) {
        if (batchStarted === QUICK_MATCH_CONCURRENCY) {
          resolveFirstWaveFull();
        }
        await new Promise<void>((resolve) => {
          releaseGates.push(resolve);
        });
      }

      return Response.json({
        products: [makeAudibleProduct(`Concurrent Book ${idx}`, `Author ${idx}`, idx)],
      });
    };

    const pauseJob = ctx.deps.batchJobs.startBatchQuickMatch(bookIds, {
      provider: 'auto',
      skipMatched: false,
      writeSidecar: false,
    });

    await firstWaveFull;
    const pausePromise = ctx.deps.batchJobs.pauseJob(pauseJob.jobId, 2000);
    for (const release of releaseGates) release();

    const pauseOutcome = await pausePromise;
    expect(pauseOutcome.outcome).toBe('paused');
    if (pauseOutcome.outcome !== 'paused') {
      throw new Error(`Expected paused outcome, got ${pauseOutcome.outcome}`);
    }
    expect(pauseOutcome.job.status).toBe('paused');
    expect(pauseOutcome.job.completedBooks).toBe(QUICK_MATCH_CONCURRENCY);
    expect(pauseOutcome.job.succeededCount).toBe(QUICK_MATCH_CONCURRENCY);

    const resumedOutcome = ctx.deps.batchJobs.resumeJob(pauseJob.jobId);
    expect(resumedOutcome.outcome).toBe('resumed');
    const finalResumed = await ctx.deps.batchJobs.waitForJob(pauseJob.jobId);
    expect(finalResumed?.status).toBe('completed');
    expect(finalResumed?.completedBooks).toBe(6);
    expect(finalResumed?.succeededCount).toBe(6);
    const uniqueResultBookIds = new Set(finalResumed?.results.map((r) => r.bookId));
    expect(uniqueResultBookIds.size).toBe(6);
  });

  test('Quick Match uses ebookProviders and skips Audible for ebook-only books', async () => {
    ctx = createTestContext();
    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const nowIso = new Date().toISOString();
    const bookId = crypto.randomUUID();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: defaultLib.id,
        title: 'Piranesi',
        author: 'Susanna Clarke',
        relativePath: 'Susanna Clarke/Piranesi',
        durationSec: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    ctx.deps.db
      .insert(bookEbooks)
      .values({
        id: `ebk-${bookId}`,
        bookId,
        isPrimary: true,
        storageKind: 'library',
        relativePath: 'Susanna Clarke/Piranesi/Piranesi.epub',
        filename: 'Piranesi.epub',
        mimeType: 'application/epub+zip',
        sizeBytes: 2048,
        mtimeMs: Date.now(),
        sha256: 'ebook-sha256-piranesi',
        source: 'scan',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    setAutoMatchSettings(ctx.deps.db, {
      providers: [
        { id: 'audible', enabled: true },
        { id: 'hardcover', enabled: false },
        { id: 'itunes', enabled: false },
        { id: 'google_books', enabled: false },
        { id: 'open_library', enabled: false },
        { id: 'librivox', enabled: false },
        { id: 'internet_archive', enabled: false },
      ],
      ebookProviders: [
        { id: 'google_books', enabled: true },
        { id: 'hardcover', enabled: false },
        { id: 'itunes', enabled: false },
        { id: 'open_library', enabled: false },
      ],
      enrichAudibleWithAudnexus: false,
      minConfidence: 50,
      confidentMatchThreshold: 60,
    });

    const requestedUrls: string[] = [];
    ctx.deps.fetchFn = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('googleapis.com/books/v1/volumes')) {
        return Response.json({
          items: [
            {
              id: 'gb-piranesi-1',
              volumeInfo: {
                title: 'Piranesi',
                authors: ['Susanna Clarke'],
                publishedDate: '2020-09-15',
                publisher: 'Bloomsbury Publishing',
                description: 'Piranesi lives in the House.',
                language: 'en',
                industryIdentifiers: [{ type: 'ISBN_13', identifier: '9781635575637' }],
                infoLink: 'https://books.google.com/books?id=gb-piranesi-1',
              },
            },
          ],
        });
      }
      throw new Error(`Unexpected provider request: ${url}`);
    };

    const job = ctx.deps.batchJobs.startBatchQuickMatch([bookId], {
      provider: 'auto',
      skipMatched: false,
      overwriteFields: true,
      writeSidecar: false,
    });
    const done = await ctx.deps.batchJobs.waitForJob(job.jobId);

    expect(done?.status).toBe('completed');
    expect(done?.succeededCount).toBe(1);
    expect(requestedUrls.some((u) => u.includes('audible.'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('googleapis.com/books/v1/volumes'))).toBe(true);

    const updated = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    expect(updated.matchedSource).toBe('google_books');
    expect(updated.isbn).toBe('9781635575637');
    expect(done?.results[0]?.message).toBe('Matched "Piranesi" (gb:gb-piranesi-1)');
  });
});
