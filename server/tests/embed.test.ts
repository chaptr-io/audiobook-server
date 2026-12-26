import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { chapters, tracks } from '../src/db/schema';
import { parseMetadataFromTags, probeAudioFile } from '../src/lib/ffprobe';
import { readId3v2MetadataAsync, readId3v2MultiValueTagsAsync } from '../src/lib/id3v2';
import {
  cleanupOrphanedTrackEmbedTemps,
  computeTagIoProgress,
  copyFileWithProgress,
  flushFileData,
  parseProcIoCounters,
  removeFileWithRetry,
  remuxMp4Container,
  runMutagenTag,
} from '../src/services/embedder';
import type { EmbedJobState } from '../src/services/events';
import {
  createCoverImage,
  createM4bWithChaptersAndCover,
  createMp3Fixture,
} from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Embed Metadata into Audio Files (with Live Progress)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('embeds metadata + cover into .m4b (preserving chapters) and multi-file .mp3, streams progress, and preserves IDs/progress on re-scan', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const m4bPath = join(ctx.audiobooksDir, 'EmbedBook.m4b');
    await createM4bWithChaptersAndCover(m4bPath, ctx.rootDir, {
      title: 'Original Title',
      artist: 'Original Author',
      chapters: [
        { title: 'Prologue', startMs: 0, endMs: 1000 },
        { title: 'Chapter One', startMs: 1000, endMs: 2500 },
      ],
      includeCover: false,
    });

    const mp3Dir = join(ctx.audiobooksDir, 'Author X', 'MultiEmbed');
    const mp3One = join(mp3Dir, '01.mp3');
    const mp3Two = join(mp3Dir, '02.mp3');
    await createMp3Fixture(mp3One, { durationSec: 1.5, frequency: 440, title: 'Track 1' });
    await createMp3Fixture(mp3Two, { durationSec: 1.5, frequency: 520, title: 'Track 2' });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const m4bBook = listJson.items.find((b) => b.title === 'Original Title')!;
    const mp3Book = listJson.items.find((b) => b.id !== m4bBook.id)!;

    // Non-admin blocked
    const forbidden = await ctx.app.request(`/api/books/${m4bBook.id}/embed`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${regular.body.accessToken}` },
    });
    expect(forbidden.status).toBe(403);

    // Save user progress before embedding to verify it stays 100% intact
    await ctx.app.request(`/api/books/${m4bBook.id}/progress`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ positionSec: 1.25 }),
    });

    // Edit metadata & upload cover for .m4b book (including all extended audiobook fields)
    await ctx.app.request(`/api/books/${m4bBook.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Embedded Title',
        subtitle: 'An Extended Subtitle',
        author: 'Embedded Author',
        narrator: 'Embedded Narrator',
        publisher: 'Embedded Audio Press',
        seriesList: [{ name: 'Embedded Saga', sequence: '3' }],
        publishedDate: '2024-06-15',
        genres: ['LitRPG', 'Fantasy'],
        tags: ['progression', 'dungeon'],
        language: 'en',
        asin: 'B0EMBED123',
        isbn: '9781234567897',
        explicit: true,
        abridged: false,
        description: 'A freshly embedded description.',
        writeSidecar: false,
      }),
    });

    const coverPath = join(ctx.rootDir, 'embed-cover.jpg');
    await createCoverImage(coverPath, 'orange');
    const coverBytes = new Uint8Array(await Bun.file(coverPath).arrayBuffer());
    const coverUpload = await ctx.app.request(`/api/books/${m4bBook.id}/cover?writeSidecar=false`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'image/jpeg',
      },
      body: coverBytes,
    });
    expect(coverUpload.status).toBe(200);

    // Subscribe to EventBus to verify live embed_progress events
    const receivedJobs: EmbedJobState[] = [];
    const unsub = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'embed_progress' && ev.job.bookId === m4bBook.id) {
        receivedJobs.push(ev.job);
      }
    });

    const startRes = await ctx.app.request(`/api/books/${m4bBook.id}/embed`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ embedCover: true }),
    });
    expect(startRes.status).toBe(202);
    const startedM4b = (await startRes.json()) as EmbedJobState;
    expect(startedM4b.bookTitle).toBe('Embedded Title');
    expect(startedM4b.batchJobId).toBeNull();

    const finishedM4b = await ctx.deps.embedder.waitForJob(m4bBook.id);
    unsub();

    expect(finishedM4b?.status).toBe('completed');
    expect(finishedM4b?.bookTitle).toBe('Embedded Title');
    expect(finishedM4b?.batchJobId).toBeNull();
    expect(finishedM4b?.percent).toBe(100);
    expect(ctx.deps.embedder.getActiveJobs()).toEqual([]);
    expect(receivedJobs.some((j) => j.stage === 'remuxing')).toBe(true);
    expect(receivedJobs.some((j) => j.stage === 'verifying')).toBe(true);
    expect(receivedJobs.some((j) => j.percent === 97)).toBe(true);
    expect(receivedJobs.some((j) => j.percent === 98)).toBe(true);
    expect(receivedJobs.some((j) => j.percent === 99)).toBe(true);
    for (let i = 1; i < receivedJobs.length; i++) {
      expect(receivedJobs[i]!.percent).toBeGreaterThanOrEqual(receivedJobs[i - 1]!.percent);
    }
    expect(receivedJobs[receivedJobs.length - 1]?.status).toBe('completed');

    // Verify GET /api/books/:id/embed reports completed status
    const statusRes = await ctx.app.request(`/api/books/${m4bBook.id}/embed`, {
      headers: adminHeaders,
    });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { job: EmbedJobState };
    expect(statusJson.job.status).toBe('completed');

    // Verify actual .m4b file on disk has ALL embedded tags, extended fields, series, cover, AND original chapters!
    const probedM4b = await probeAudioFile(m4bPath);
    expect(probedM4b.title).toBe('Embedded Title');
    expect(probedM4b.subtitle).toBe('An Extended Subtitle');
    expect(probedM4b.artist).toBe('Embedded Author');
    expect(probedM4b.narrator).toBe('Embedded Narrator');
    expect(probedM4b.publisher).toBe('Embedded Audio Press');
    expect(probedM4b.series).toBe('Embedded Saga');
    expect(probedM4b.seriesIndex).toBe('3');
    expect(probedM4b.publishedYear).toBe(2024);
    expect(probedM4b.publishedDate).toBe('2024-06-15');
    expect(probedM4b.genres).toEqual(['LitRPG', 'Fantasy']);
    expect(probedM4b.tags).toEqual(['progression', 'dungeon']);
    expect(probedM4b.language).toBe('en');
    expect(probedM4b.asin).toBe('B0EMBED123');
    expect(probedM4b.isbn).toBe('9781234567897');
    expect(probedM4b.explicit).toBe(true);
    expect(probedM4b.abridged).toBe(false);
    expect(probedM4b.hasEmbeddedCover).toBe(true);
    expect(probedM4b.chapters.map((c) => c.title)).toEqual(['Prologue', 'Chapter One']);

    // Also test multi-file .mp3 embedding (with extended fields, multiple genres/tags, cover, & fractional series sequence)
    await ctx.app.request(`/api/books/${mp3Book.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Multi MP3 Book',
        subtitle: 'MP3 Subtitle',
        author: 'MP3 Author',
        narrator: 'MP3 Narrator',
        publisher: 'MP3 Press',
        seriesList: [{ name: 'MP3 Series', sequence: '2.5' }],
        publishedYear: 2023,
        genres: ['Science Fiction & Fantasy', 'Mystery, Thriller & Suspense'],
        tags: ['Science Fiction', 'Adventure', 'Cyberpunk'],
        language: 'en',
        asin: 'B0MP3TEST1',
        abridged: true,
        writeSidecar: false,
      }),
    });

    const mp3CoverUpload = await ctx.app.request(
      `/api/books/${mp3Book.id}/cover?writeSidecar=false`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'image/jpeg',
        },
        body: coverBytes,
      }
    );
    expect(mp3CoverUpload.status).toBe(200);

    const startMp3 = await ctx.app.request(`/api/books/${mp3Book.id}/embed`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ embedCover: true }),
    });
    expect(startMp3.status).toBe(202);
    const finishedMp3 = await ctx.deps.embedder.waitForJob(mp3Book.id);
    expect(finishedMp3?.status).toBe('completed');
    expect(finishedMp3?.totalTracks).toBe(2);

    const probedMp3 = await probeAudioFile(mp3One);
    expect(probedMp3.album).toBe('Multi MP3 Book');
    expect(probedMp3.subtitle).toBe('MP3 Subtitle');
    expect(probedMp3.artist).toBe('MP3 Author');
    expect(probedMp3.narrator).toBe('MP3 Narrator');
    expect(probedMp3.publisher).toBe('MP3 Press');
    expect(probedMp3.series).toBe('MP3 Series');
    expect(probedMp3.seriesIndex).toBe('2.5');
    expect(probedMp3.publishedYear).toBe(2023);
    expect(probedMp3.genres).toEqual(['Science Fiction & Fantasy', 'Mystery, Thriller & Suspense']);
    expect(probedMp3.tags).toEqual(['Science Fiction', 'Adventure', 'Cyberpunk']);
    expect(probedMp3.rawTags['TAGS']).toBe('Science Fiction; Adventure; Cyberpunk');
    expect(probedMp3.language).toBe('en');
    expect(probedMp3.asin).toBe('B0MP3TEST1');
    expect(probedMp3.abridged).toBe(true);
    expect(probedMp3.hasEmbeddedCover).toBe(true);

    // Metadata inspector should report file genres & tags completely in sync with DB on MP3
    const mp3Sources = (await (
      await ctx.app.request(`/api/books/${mp3Book.id}/metadata-sources`, { headers: adminHeaders })
    ).json()) as {
      database: { genres: string[]; tags: string[] };
      file: { metadata: { genres: string[]; tags: string[] } | null };
    };
    expect(mp3Sources.file.metadata?.genres).toEqual(mp3Sources.database.genres);
    expect(mp3Sources.file.metadata?.tags).toEqual(mp3Sources.database.tags);

    // Incremental re-scan skips all 3 embedded tracks (fingerprints & mtime updated cleanly) and preserves progress!
    const rescanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    const rescan = (await rescanRes.json()) as {
      booksAdded: number;
      tracksScanned: number;
      tracksSkipped: number;
    };
    expect(rescan.booksAdded).toBe(0);
    expect(rescan.tracksScanned).toBe(0);
    expect(rescan.tracksSkipped).toBe(3);

    const m4bDetail = (await (
      await ctx.app.request(`/api/books/${m4bBook.id}`, { headers: adminHeaders })
    ).json()) as { progress: { positionSec: number } | null };
    expect(m4bDetail.progress?.positionSec).toBe(1.25);
  });

  it('embeds and round-trips multiple series and clears stale series/sequence tags on MP3 and M4B', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const mp3Dir = join(ctx.audiobooksDir, 'Terry Pratchett', 'The Colour of Magic');
    const mp3One = join(mp3Dir, '01.mp3');
    const mp3Two = join(mp3Dir, '02.mp3');
    await createMp3Fixture(mp3One, { durationSec: 1.0, frequency: 440, title: 'Part 1' });
    await createMp3Fixture(mp3Two, { durationSec: 1.0, frequency: 480, title: 'Part 2' });

    const m4bPath = join(ctx.audiobooksDir, 'MultiSeries.m4b');
    await createM4bWithChaptersAndCover(m4bPath, ctx.rootDir, {
      title: 'Multi Series M4B',
      artist: 'Terry Pratchett',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1200 }],
      includeCover: false,
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string; isSingleFile: boolean }> };
    const mp3Book = listJson.items.find((b) => !b.isSingleFile)!;
    const m4bBook = listJson.items.find((b) => b.isSingleFile)!;

    const embedAndWait = async (bookId: string) => {
      const res = await ctx.app.request(`/api/books/${bookId}/embed`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ embedCover: false }),
      });
      expect(res.status).toBe(202);
      const done = await ctx.deps.embedder.waitForJob(bookId);
      expect(done?.status).toBe('completed');
    };

    const fetchSeriesSync = async (bookId: string) => {
      const res = await ctx.app.request(`/api/books/${bookId}/metadata-sources`, {
        headers: adminHeaders,
      });
      expect(res.status).toBe(200);
      return (await res.json()) as {
        database: { series: string[] };
        file: { metadata: { series: string[] } | null; rawTags: Record<string, string> };
      };
    };

    // 1. Embed 2 series into both multi-file MP3 and M4B
    const multiSeries = [
      { name: 'Discworld', sequence: '1' },
      { name: 'Discworld: Rincewind', sequence: '1' },
    ];
    for (const bookId of [mp3Book.id, m4bBook.id]) {
      const patchRes = await ctx.app.request(`/api/books/${bookId}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'The Colour of Magic',
          author: 'Terry Pratchett',
          narrator: 'Colin Morgan',
          seriesList: multiSeries,
          writeSidecar: false,
        }),
      });
      expect(patchRes.status).toBe(200);
      await embedAndWait(bookId);
    }

    const probedMp3One = await probeAudioFile(mp3One);
    const probedMp3Two = await probeAudioFile(mp3Two);
    const probedM4b = await probeAudioFile(m4bPath);
    for (const probed of [probedMp3One, probedMp3Two, probedM4b]) {
      expect(probed.series).toBe('Discworld');
      expect(probed.seriesIndex).toBe('1');
      expect(probed.seriesList).toEqual(multiSeries);
      expect(probed.rawTags['SERIES']).toBe('Discworld');
      expect(probed.rawTags['SERIES-PART']).toBe('1');
      expect(probed.rawTags['grouping']).toBe('Discworld #1; Discworld: Rincewind #1');
    }

    const mp3Sources1 = await fetchSeriesSync(mp3Book.id);
    const m4bSources1 = await fetchSeriesSync(m4bBook.id);
    expect(mp3Sources1.file.metadata?.series).toEqual(['Discworld #1', 'Discworld: Rincewind #1']);
    expect(mp3Sources1.file.metadata?.series).toEqual(mp3Sources1.database.series);
    expect(m4bSources1.file.metadata?.series).toEqual(['Discworld #1', 'Discworld: Rincewind #1']);
    expect(m4bSources1.file.metadata?.series).toEqual(m4bSources1.database.series);

    // Re-embedding unchanged multi-series MP3 skips rewriting the file (tone unchanged)
    const beforeUnchanged = statSync(mp3One);
    await embedAndWait(mp3Book.id);
    const afterUnchanged = statSync(mp3One);
    expect(afterUnchanged.mtimeMs).toBe(beforeUnchanged.mtimeMs);
    expect(afterUnchanged.size).toBe(beforeUnchanged.size);

    // 2. Remove primary sequence while keeping secondary sequence -> stale SERIES-PART/PART/MVIN removed
    const primaryNoSeq = [
      { name: 'Discworld', sequence: null },
      { name: 'Discworld: Rincewind', sequence: '1' },
    ];
    for (const bookId of [mp3Book.id, m4bBook.id]) {
      await ctx.app.request(`/api/books/${bookId}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ seriesList: primaryNoSeq, writeSidecar: false }),
      });
      await embedAndWait(bookId);
    }

    const mp3Sources2 = await fetchSeriesSync(mp3Book.id);
    const m4bSources2 = await fetchSeriesSync(m4bBook.id);
    expect(mp3Sources2.file.metadata?.series).toEqual(['Discworld', 'Discworld: Rincewind #1']);
    expect(mp3Sources2.file.metadata?.series).toEqual(mp3Sources2.database.series);
    expect(m4bSources2.file.metadata?.series).toEqual(['Discworld', 'Discworld: Rincewind #1']);
    expect(m4bSources2.file.metadata?.series).toEqual(m4bSources2.database.series);

    // 3. Reduce to 1 series with non-integer sequence
    for (const bookId of [mp3Book.id, m4bBook.id]) {
      await ctx.app.request(`/api/books/${bookId}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({
          seriesList: [{ name: 'Discworld', sequence: '2.5' }],
          writeSidecar: false,
        }),
      });
      await embedAndWait(bookId);
    }

    const mp3Sources3 = await fetchSeriesSync(mp3Book.id);
    const m4bSources3 = await fetchSeriesSync(m4bBook.id);
    expect(mp3Sources3.file.metadata?.series).toEqual(['Discworld #2.5']);
    expect(m4bSources3.file.metadata?.series).toEqual(['Discworld #2.5']);

    // 4. Clear all series -> stale series tags are removed completely
    for (const bookId of [mp3Book.id, m4bBook.id]) {
      await ctx.app.request(`/api/books/${bookId}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ seriesList: [], writeSidecar: false }),
      });
      await embedAndWait(bookId);
    }

    const mp3Sources4 = await fetchSeriesSync(mp3Book.id);
    const m4bSources4 = await fetchSeriesSync(m4bBook.id);
    expect(mp3Sources4.file.metadata?.series).toEqual([]);
    expect(m4bSources4.file.metadata?.series).toEqual([]);
  });

  it('losslessly remuxes MP4/M4B containers preserving audio, cover, and chapters', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'remux-mp4-test-'));
    try {
      const srcPath = join(dir, 'source.m4b');
      const dstPath = join(dir, 'remuxed.m4b');
      await createM4bWithChaptersAndCover(srcPath, dir, {
        title: 'Remux Book',
        artist: 'Remux Author',
        chapters: [
          { title: 'Opening Credits', startMs: 0, endMs: 900 },
          { title: 'Chapter 1', startMs: 900, endMs: 1800 },
          { title: 'End Credits', startMs: 1800, endMs: 2500 },
        ],
        includeCover: true,
      });

      const before = await probeAudioFile(srcPath);
      await remuxMp4Container(srcPath, dstPath);
      const after = await probeAudioFile(dstPath);

      expect(after.durationSec).toBeGreaterThan(0);
      expect(Math.abs(after.durationSec - before.durationSec)).toBeLessThan(0.2);
      expect(after.codec).toBe(before.codec);
      expect(after.hasEmbeddedCover).toBe(true);
      expect(after.chapters.map((c) => c.title)).toEqual([
        'Opening Credits',
        'Chapter 1',
        'End Credits',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('aborts copyFileWithProgress mid-transfer when signal fires and reports transfer speeds', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'embed-copy-abort-'));
    try {
      const srcPath = join(dir, 'source.bin');
      const dstPath = join(dir, 'dest.bin');
      const size = 128 * 1024; // 128 KB (4 x 32 KB windows)
      writeFileSync(srcPath, Buffer.alloc(size, 0x55));

      const controller = new AbortController();
      const observedSpeeds: Array<number | undefined> = [];
      const observedCopied: Array<number | undefined> = [];

      await expect(
        copyFileWithProgress(
          srcPath,
          dstPath,
          size,
          (_frac, bytesPerSec, copiedBytes) => {
            observedSpeeds.push(bytesPerSec);
            observedCopied.push(copiedBytes);
            controller.abort();
          },
          {
            chunkBytes: 16 * 1024,
            flushIntervalBytes: 32 * 1024,
            signal: controller.signal,
            flushHandle: async () => {},
          }
        )
      ).rejects.toMatchObject({ name: 'AbortError' });

      expect(observedSpeeds.length).toBe(1);
      expect(observedSpeeds[0]).toBeGreaterThan(0);
      expect(observedCopied[0]).toBe(32 * 1024);

      expect(parseProcIoCounters('rchar: 1048576\nwchar: 85\nwrite_bytes: 0\n')).toEqual({
        rchar: 1048576,
        wchar: 85,
      });
      expect(parseProcIoCounters('invalid')).toBeNull();

      // Read-only phase: rchar advances to full file size -> 50% of tagging stage
      expect(computeTagIoProgress(1000, 0, 1000)).toEqual({
        fraction: 0.5,
        processedBytes: 500,
      });
      // Write phase: rchar full, wchar half -> 75% of tagging stage
      expect(computeTagIoProgress(1000, 500, 1000)).toEqual({
        fraction: 0.75,
        processedBytes: 750,
      });
      // Header-only read + full write -> clamped to 0.95 fraction & fileSizeBytes
      expect(computeTagIoProgress(100, 1200, 1000)).toEqual({
        fraction: 0.95,
        processedBytes: 1000,
      });

      // Stall timeout guard kills a hung process promptly and returns non-zero + timedOut
      const stallStart = Date.now();
      const stalledResult = await runMutagenTag(null, {
        command: ['sleep', '10'],
        stallTimeoutMs: 400,
        maxTimeoutMs: 5_000,
      });
      expect(Date.now() - stallStart).toBeLessThan(3_000);
      expect(stalledResult.timedOut).toBe(true);
      expect(stalledResult.exitCode).not.toBe(0);
      expect(stalledResult.stderr).toContain('stalled');

      // Retryable SMB lock removal (EBUSY -> succeeds on 3rd attempt)
      let attempts = 0;
      const removedOk = await removeFileWithRetry(join(dir, 'busy.tmp'), {
        maxAttempts: 4,
        baseDelayMs: 1,
        removeFn: async () => {
          attempts++;
          if (attempts < 3) {
            const err = new Error('SMB busy') as NodeJS.ErrnoException;
            err.code = 'EBUSY';
            throw err;
          }
        },
      });
      expect(removedOk).toBe(true);
      expect(attempts).toBe(3);

      // Orphaned embed temp sweep removes stale __embed-tmp-*.tmp* files while sparing active & real files
      const trackPath = join(dir, 'Book 05.m4b');
      const staleTmp = join(dir, '__embed-tmp-Book 05.m4b.284b731d-0.tmp.m4b');
      const activeTmp = join(dir, '__embed-tmp-Book 05.m4b.aaaaaaaa-0.tmp.m4b');
      const coverFile = join(dir, 'cover.jpg');
      writeFileSync(trackPath, 'audio');
      writeFileSync(staleTmp, 'stale');
      writeFileSync(activeTmp, 'active');
      writeFileSync(coverFile, 'cover');

      const swept = await cleanupOrphanedTrackEmbedTemps(trackPath, new Set([activeTmp]));
      expect(swept).toBe(1);
      expect(readFileSync(trackPath, 'utf8')).toBe('audio');
      expect(readFileSync(activeTmp, 'utf8')).toBe('active');
      expect(readFileSync(coverFile, 'utf8')).toBe('cover');
      expect(() => statSync(staleTmp)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('cancels a running single-book embed via POST /api/books/:id/embed/cancel leaving the original file untouched', async () => {
    ctx = createTestContext();
    try {
      const admin = await registerUser(ctx.app, 'admin');
      const adminHeaders = {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      };

      const m4bPath = join(ctx.audiobooksDir, 'CancelMe.m4b');
      await createM4bWithChaptersAndCover(m4bPath, ctx.rootDir, {
        title: 'Original Unchanged Title',
        artist: 'Author One',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1200 }],
        includeCover: false,
      });
      const beforeBytes = readFileSync(m4bPath);

      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
      const listJson = (await (
        await ctx.app.request('/api/books', { headers: adminHeaders })
      ).json()) as { items: Array<{ id: string }> };
      const bookId = listJson.items[0]!.id;

      await ctx.app.request(`/api/books/${bookId}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ title: 'Should Not Be Written', writeSidecar: false }),
      });

      const startRes = await ctx.app.request(`/api/books/${bookId}/embed`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ embedCover: false }),
      });
      expect(startRes.status).toBe(202);

      const cancelRes = await ctx.app.request(`/api/books/${bookId}/embed/cancel`, {
        method: 'POST',
        headers: adminHeaders,
      });
      expect(cancelRes.status).toBe(200);
      const cancelBody = (await cancelRes.json()) as {
        outcome: string;
        job: EmbedJobState;
      };
      expect(['cancelled', 'not_running']).toContain(cancelBody.outcome);
      if (cancelBody.outcome === 'cancelled') {
        expect(cancelBody.job.status).toBe('cancelled');
        expect(cancelBody.job.stage).toBe('cancelled');
        expect(cancelBody.job.transferBytesPerSec).toBeNull();
        expect(readFileSync(m4bPath).equals(beforeBytes)).toBe(true);
      }
    } finally {
      ctx.cleanup();
    }
  });
});

function encodeSynchsafe32(n: number): number[] {
  return [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
}

function buildId3v24Frame(id: string, payload: Uint8Array): Uint8Array {
  const header = new Uint8Array(10);
  for (let i = 0; i < 4; i++) header[i] = id.charCodeAt(i);
  const sz = encodeSynchsafe32(payload.length);
  header[4] = sz[0]!;
  header[5] = sz[1]!;
  header[6] = sz[2]!;
  header[7] = sz[3]!;
  const out = new Uint8Array(10 + payload.length);
  out.set(header, 0);
  out.set(payload, 10);
  return out;
}

describe('ID3v2 multi-value frame parser', () => {
  it('parses UTF-8, UTF-16LE with BOM, and repeated TXXX frames while skipping APIC frames', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'id3v2-test-'));
    try {
      const mp3Path = join(dir, 'sample.mp3');

      // 1. Fake APIC frame (should be skipped without reading)
      const apicFrame = buildId3v24Frame('APIC', new Uint8Array(2048).fill(0xab));

      // 2. UTF-8 TXXX TAGS with null-separated values + trailing null
      const tagsPayload = Buffer.concat([
        Buffer.from([0x03]),
        Buffer.from('TAGS\0Science Fiction\0Adventure\0Cyberpunk\0', 'utf8'),
      ]);
      const tagsFrame = buildId3v24Frame('TXXX', tagsPayload);

      // 3. UTF-16LE with BOM TCON with two genres
      const bom = Buffer.from([0xff, 0xfe]);
      const null16 = Buffer.from([0x00, 0x00]);
      const genrePayload = Buffer.concat([
        Buffer.from([0x01]),
        bom,
        Buffer.from('LitRPG', 'utf16le'),
        null16,
        bom,
        Buffer.from('Fantasy', 'utf16le'),
        null16,
      ]);
      const genreFrame = buildId3v24Frame('TCON', genrePayload);

      // 4. Two separate Latin-1 TXXX frames with the same description
      const mood1 = buildId3v24Frame(
        'TXXX',
        Buffer.concat([Buffer.from([0x00]), Buffer.from('MOOD\0Dark', 'latin1')])
      );
      const mood2 = buildId3v24Frame(
        'TXXX',
        Buffer.concat([Buffer.from([0x00]), Buffer.from('MOOD\0Fast-Paced', 'latin1')])
      );

      // 5. Single-value TXXX frame (should NOT be returned)
      const single = buildId3v24Frame(
        'TXXX',
        Buffer.concat([Buffer.from([0x03]), Buffer.from('ASIN\0B0SINGLE01\0', 'utf8')])
      );

      const body = Buffer.concat([apicFrame, tagsFrame, genreFrame, mood1, mood2, single]);
      const header = Buffer.from([
        0x49,
        0x44,
        0x33, // "ID3"
        0x04,
        0x00, // v2.4.0
        0x00, // flags
        ...encodeSynchsafe32(body.length),
      ]);
      writeFileSync(mp3Path, Buffer.concat([header, body]));

      const parsed = await readId3v2MultiValueTagsAsync(mp3Path);
      const byKey = new Map(parsed.map((p) => [p.defaultKey.toLowerCase(), p.values]));

      expect(byKey.get('tags')).toEqual(['Science Fiction', 'Adventure', 'Cyberpunk']);
      expect(byKey.get('genre')).toEqual(['LitRPG', 'Fantasy']);
      expect(byKey.get('mood')).toEqual(['Dark', 'Fast-Paced']);
      expect(byKey.has('asin')).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('copyFileWithProgress periodic flush behavior', () => {
  it('flushes periodically, delays 1.0 until after final flush and close, and copies bytes identically', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'embed-copy-test-'));
    try {
      const srcPath = join(dir, 'source.bin');
      const dstPath = join(dir, 'dest.bin');
      const size = 100 * 1024; // 100 KB (3 x 32 KB windows + 4 KB tail)
      const payload = Buffer.alloc(size);
      for (let i = 0; i < size; i++) payload[i] = i & 0xff;
      writeFileSync(srcPath, payload);

      const events: string[] = [];
      const fractions: number[] = [];

      await copyFileWithProgress(
        srcPath,
        dstPath,
        size,
        (frac) => {
          fractions.push(frac);
          events.push(`frac:${frac.toFixed(2)}`);
        },
        {
          chunkBytes: 16 * 1024,
          flushIntervalBytes: 32 * 1024,
          flushHandle: async (handle) => {
            events.push('flush');
            await flushFileData(handle);
          },
        }
      );

      expect(readFileSync(dstPath).equals(payload)).toBe(true);
      // Expect 4 flushes (32 KB, 64 KB, 96 KB, plus trailing 4 KB) before final 1.0
      expect(events.filter((e) => e === 'flush').length).toBe(4);
      expect(events[events.length - 2]).toBe('flush');
      expect(events[events.length - 1]).toBe('frac:1.00');
      expect(fractions.length).toBe(4);
      expect(fractions[0]).toBeCloseTo(32 / 100, 4);
      expect(fractions[1]).toBeCloseTo(64 / 100, 4);
      expect(fractions[2]).toBeCloseTo(96 / 100, 4);
      expect(fractions[3]).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('emits initial progress after the 1 MB warmup chunk when flushIntervalBytes is 0', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'embed-copy-warmup-'));
    try {
      const srcPath = join(dir, 'source.bin');
      const dstPath = join(dir, 'dest.bin');
      const size = 2 * 1024 * 1024 + 128 * 1024; // ~2.125 MB (> 1 MB warmup, < 8 MB default chunk)
      const payload = Buffer.alloc(size);
      for (let i = 0; i < size; i++) payload[i] = (i * 31) & 0xff;
      writeFileSync(srcPath, payload);

      const updates: Array<{ frac: number; copiedBytes: number | undefined }> = [];
      await copyFileWithProgress(srcPath, dstPath, size, (frac, _speed, copiedBytes) => {
        updates.push({ frac, copiedBytes });
      });

      expect(readFileSync(dstPath).equals(payload)).toBe(true);
      expect(updates.length).toBeGreaterThanOrEqual(2);
      expect(updates[0]!.copiedBytes).toBe(1024 * 1024);
      expect(updates[0]!.frac).toBeCloseTo((1024 * 1024) / size, 4);
      expect(updates[updates.length - 1]!.frac).toBe(1);
      expect(updates[updates.length - 1]!.copiedBytes).toBe(size);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('propagates real I/O flush errors and ignores unsupported-datasync errno codes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'embed-copy-err-'));
    try {
      const srcPath = join(dir, 'source.bin');
      const dstPath = join(dir, 'dest.bin');
      const payload = Buffer.alloc(40 * 1024, 0x42);
      writeFileSync(srcPath, payload);

      const fractions: number[] = [];
      await expect(
        copyFileWithProgress(srcPath, dstPath, payload.length, (frac) => fractions.push(frac), {
          chunkBytes: 16 * 1024,
          flushIntervalBytes: 32 * 1024,
          flushHandle: async () => {
            const err = new Error('SMB flush I/O error') as NodeJS.ErrnoException;
            err.code = 'EIO';
            throw err;
          },
        })
      ).rejects.toThrow('SMB flush I/O error');
      expect(fractions).not.toContain(1);

      // Unsupported datasync errno (e.g. ENOTSUP / EINVAL) should not fail the copy
      await expect(
        flushFileData({
          datasync: async () => {
            const err = new Error('not supported') as NodeJS.ErrnoException;
            err.code = 'ENOTSUP';
            throw err;
          },
        } as never)
      ).resolves.toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('overwrites stale lowercase TXXX:description/synopsis/narrator and extra COMM frames when embedding MP3 metadata', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'embed-mp3-stale-txxx-'));
    try {
      const mp3Path = join(dir, 'track.mp3');
      await createMp3Fixture(mp3Path, { durationSec: 1.0, frequency: 440, title: 'Track 1' });

      // Seed stale lowercase TXXX:description, TXXX:synopsis, TXXX:narrator, and extra COMM frames
      // (mirrors GraphicAudio / third-party MP3 releases that caused persistent post-embed diffs).
      const seedProc = Bun.spawn(
        [
          'python3',
          '-c',
          `
import sys
from mutagen.id3 import COMM, ID3, ID3NoHeaderError, TXXX
path = sys.argv[1]
try:
    tags = ID3(path)
except ID3NoHeaderError:
    tags = ID3()
tags.add(COMM(encoding=3, lang="eng", desc="", text=["Fresh DB description."]))
tags.add(COMM(encoding=3, lang="eng", desc="description", text=["Old COMM description."]))
tags.add(TXXX(encoding=3, desc="description", text=["Stale GraphicAudio cast list description."]))
tags.add(TXXX(encoding=3, desc="synopsis", text=["Stale synopsis text."]))
tags.add(TXXX(encoding=3, desc="narrator", text=["Old Lowercase Narrator"]))
tags.save(path, v2_version=4)
`,
          mp3Path,
        ],
        { stdout: 'pipe', stderr: 'pipe' }
      );
      expect(await seedProc.exited).toBe(0);

      const res = await runMutagenTag({
        filePath: mp3Path,
        ext: '.mp3',
        title: 'Track 1',
        album: 'Dungeon Born',
        subtitle: null,
        artist: 'Dakota Krout',
        albumArtist: 'Dakota Krout',
        narrator: 'Updated Full Cast',
        composer: 'Updated Full Cast',
        publisher: null,
        date: null,
        genres: [],
        description: 'Fresh DB description.',
        seriesList: [],
        tags: [],
        language: null,
        asin: null,
        isbn: null,
        explicit: false,
        abridged: false,
        coverPath: null,
      });
      expect(res.exitCode).toBe(0);
      expect(res.unchanged).toBe(false);

      // Re-running with identical payload should now be a no-op (unchanged)
      const second = await runMutagenTag({
        filePath: mp3Path,
        ext: '.mp3',
        title: 'Track 1',
        album: 'Dungeon Born',
        subtitle: null,
        artist: 'Dakota Krout',
        albumArtist: 'Dakota Krout',
        narrator: 'Updated Full Cast',
        composer: 'Updated Full Cast',
        publisher: null,
        date: null,
        genres: [],
        description: 'Fresh DB description.',
        seriesList: [],
        tags: [],
        language: null,
        asin: null,
        isbn: null,
        explicit: false,
        abridged: false,
        coverPath: null,
      });
      expect(second.exitCode).toBe(0);
      expect(second.unchanged).toBe(true);

      // Both fast ID3v2 reader and ffprobe must read back the new description & narrator
      const id3 = await readId3v2MetadataAsync(mp3Path);
      expect(id3).not.toBeNull();
      const parsedId3 = parseMetadataFromTags(id3!.rawTags);
      expect(parsedId3.description).toBe('Fresh DB description.');
      expect(parsedId3.narrator).toBe('Updated Full Cast');
      expect(Object.keys(id3!.rawTags).some((k) => k.toLowerCase() === 'synopsis')).toBe(false);

      const probed = await probeAudioFile(mp3Path);
      expect(probed.description).toBe('Fresh DB description.');
      expect(probed.narrator).toBe('Updated Full Cast');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('removes optional embedded tags when cleared to null/empty in MP3 and M4B (Finding #11)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mutagen-clear-tags-'));
    try {
      const mp3Path = join(dir, 'clear-test.mp3');
      const m4bPath = join(dir, 'clear-test.m4b');
      await createMp3Fixture(mp3Path, { durationSec: 1.0, frequency: 440, title: 'Clear Test' });
      await createM4bWithChaptersAndCover(m4bPath, dir, {
        title: 'Clear Test M4B',
        artist: 'Author One',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1000 }],
        includeCover: false,
      });

      for (const filePath of [mp3Path, m4bPath]) {
        const ext = extname(filePath);
        const populated = await runMutagenTag({
          filePath,
          ext,
          title: 'Clear Test',
          album: 'Clear Test',
          subtitle: 'Old Subtitle',
          artist: 'Author One',
          albumArtist: 'Author One',
          narrator: 'Narrator One',
          composer: 'Narrator One',
          publisher: 'Old Publisher',
          date: '2024',
          genres: ['Fantasy', 'Sci-Fi'],
          description: 'Old description text.',
          seriesList: [],
          tags: ['TagA', 'TagB'],
          language: 'English',
          asin: 'B0OLDASIN1',
          isbn: '9780000000001',
          explicit: false,
          abridged: false,
          coverPath: null,
        });
        expect(populated.exitCode).toBe(0);

        const cleared = await runMutagenTag({
          filePath,
          ext,
          title: 'Clear Test',
          album: 'Clear Test',
          subtitle: null,
          artist: 'Author One',
          albumArtist: 'Author One',
          narrator: null,
          composer: null,
          publisher: null,
          date: null,
          genres: [],
          description: null,
          seriesList: [],
          tags: [],
          language: null,
          asin: null,
          isbn: null,
          explicit: false,
          abridged: false,
          coverPath: null,
        });
        expect(cleared.exitCode).toBe(0);
        expect(cleared.unchanged).toBe(false);

        const probed = await probeAudioFile(filePath);
        expect(probed.subtitle).toBeNull();
        expect(probed.publisher).toBeNull();
        expect(probed.description).toBeNull();
        expect(probed.genres).toEqual([]);
        expect(probed.tags).toEqual([]);
        expect(probed.language).toBeNull();
        expect(probed.asin).toBeNull();
        expect(probed.isbn).toBeNull();
        expect(probed.narrator).toBeNull();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('MP4 long chapter embed regression', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('embeds long (>50m) MP4 chapters without INT32 timescale overflow and preserves embedded cover when embedCover=false', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const m4bPath = join(ctx.audiobooksDir, 'LongChapterOpus.m4b');
    const proc = Bun.spawnSync([
      'ffmpeg',
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=48000:cl=mono:d=2',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=64x64:d=1',
      '-map',
      '0:a',
      '-map',
      '1:v',
      '-c:a',
      'libopus',
      '-b:a',
      '32k',
      '-c:v',
      'mjpeg',
      '-frames:v',
      '1',
      '-disposition:v:0',
      'attached_pic',
      '-metadata',
      'title=Long Chapter Opus',
      '-f',
      'mp4',
      m4bPath,
    ]);
    expect(proc.exitCode).toBe(0);

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };
    const book = listJson.items.find((b) => b.title === 'Long Chapter Opus')!;
    const track = ctx.deps.db.select().from(tracks).where(eq(tracks.bookId, book.id)).get()!;

    // Insert chapters longer than 49m42s (2,982.6s), which previously overflowed INT32 at 1/720000 timescale
    ctx.deps.db.delete(chapters).where(eq(chapters.bookId, book.id)).run();
    ctx.deps.db
      .insert(chapters)
      .values([
        {
          id: 'long-ch-1',
          bookId: book.id,
          trackId: track.id,
          chapterIndex: 0,
          title: 'Long Chapter 1',
          startSec: 0,
          endSec: 3500,
        },
        {
          id: 'long-ch-2',
          bookId: book.id,
          trackId: track.id,
          chapterIndex: 1,
          title: 'Long Chapter 2',
          startSec: 3500,
          endSec: 7000,
        },
      ])
      .run();

    const startRes = await ctx.app.request(`/api/books/${book.id}/embed`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ embedCover: false, embedChapters: true }),
    });
    expect(startRes.status).toBe(202);

    let finishedStatus: string | undefined;
    for (let i = 0; i < 60; i++) {
      const statusJson = (await (
        await ctx.app.request(`/api/books/${book.id}/embed`, { headers: adminHeaders })
      ).json()) as { job: EmbedJobState | null };
      finishedStatus = statusJson.job?.status;
      if (finishedStatus === 'completed' || finishedStatus === 'failed') {
        expect(statusJson.job?.error).toBeNull();
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(finishedStatus).toBe('completed');

    const probeProc = Bun.spawnSync([
      'ffprobe',
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_chapters',
      '-show_streams',
      m4bPath,
    ]);
    const probed = JSON.parse(probeProc.stdout.toString()) as {
      streams: Array<{ codec_type: string; codec_tag_string?: string }>;
      chapters: Array<{
        time_base: string;
        start_time: string;
        end_time: string;
        tags?: { title?: string };
      }>;
    };

    expect(probed.chapters).toHaveLength(2);
    expect(probed.chapters[0]?.tags?.title).toBe('Long Chapter 1');
    expect(Number(probed.chapters[0]?.start_time)).toBeCloseTo(0, 2);
    expect(Number(probed.chapters[0]?.end_time)).toBeCloseTo(3500, 2);
    expect(probed.chapters[1]?.tags?.title).toBe('Long Chapter 2');
    expect(Number(probed.chapters[1]?.start_time)).toBeCloseTo(3500, 2);
    expect(Number(probed.chapters[1]?.end_time)).toBeCloseTo(7000, 2);
    expect(probed.streams.some((s) => s.codec_tag_string === 'gpmd')).toBe(false);
    expect(probed.streams.some((s) => s.codec_type === 'video')).toBe(true);
  });
});
