import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSidecarMetadata, writeSidecarMetadata } from '../src/lib/sidecar';
import {
  createCoverImage,
  createM4bWithChaptersAndCover,
  createMp3Fixture,
} from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Optional Sidecar metadata.json & cover.jpg/cover.png Support', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('reads optional metadata.json (flat & Audiobookshelf formats) on scan and picks up edits without re-probing audio', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    // Book 1: folder book with Audiobookshelf-style metadata.json
    const book1Dir = join(ctx.audiobooksDir, 'Frank Herbert', 'Dune');
    await createMp3Fixture(join(book1Dir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Wrong Embedded Title',
      album: 'Wrong Album',
      artist: 'Wrong Artist',
    });
    writeFileSync(
      join(book1Dir, 'metadata.json'),
      JSON.stringify(
        {
          title: 'Dune (Deluxe)',
          authors: ['Frank Herbert'],
          narrators: ['Scott Brick', 'Simon Vance'],
          series: ['Dune Chronicles #1'],
          description: 'Desert planet Arrakis.',
          publishedYear: '1965',
        },
        null,
        2
      ),
      'utf8'
    );

    // Book 2: standalone file WITHOUT metadata.json (still works completely normally)
    await createMp3Fixture(join(ctx.audiobooksDir, 'PlainBook.mp3'), {
      durationSec: 1.0,
      title: 'Plain Book',
      artist: 'Normal Author',
    });

    const scan1Res = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scan1Res.status).toBe(200);

    const list1 = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as {
      items: Array<{
        id: string;
        title: string;
        author: string | null;
        narrator: string | null;
        series: string | null;
        seriesIndex: string | null;
        description: string | null;
        publishedYear: number | null;
      }>;
    };

    const dune = list1.items.find((b) => b.title === 'Dune (Deluxe)')!;
    expect(dune).toBeDefined();
    expect(dune.author).toBe('Frank Herbert');
    expect(dune.narrator).toBe('Scott Brick, Simon Vance');
    expect(dune.series).toBe('Dune Chronicles');
    expect(dune.seriesIndex).toBe('1');
    expect(dune.description).toBe('Desert planet Arrakis.');
    expect(dune.publishedYear).toBe(1965);

    const plain = list1.items.find((b) => b.title === 'Plain Book')!;
    expect(plain).toBeDefined();
    expect(plain.author).toBe('Normal Author');

    // Edit metadata.json on disk & re-scan -> audio files are skipped, DB metadata updates!
    writeFileSync(
      join(book1Dir, 'metadata.json'),
      JSON.stringify({
        title: 'Dune (Updated)',
        author: 'Frank Herbert',
        series: 'Dune',
        seriesIndex: '01',
      }),
      'utf8'
    );

    const scan2Res = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    const scan2 = (await scan2Res.json()) as {
      booksUpdated: number;
      tracksScanned: number;
      tracksSkipped: number;
    };
    expect(scan2.tracksScanned).toBe(0);
    expect(scan2.tracksSkipped).toBe(2);
    expect(scan2.booksUpdated).toBe(1);

    const duneAfter = (await (
      await ctx.app.request(`/api/books/${dune.id}`, { headers: authHeaders })
    ).json()) as { title: string; series: string; seriesIndex: string };
    expect(duneAfter.title).toBe('Dune (Updated)');
    expect(duneAfter.series).toBe('Dune');
    expect(duneAfter.seriesIndex).toBe('01');
  });

  it('allows admin PATCH /api/books/:id and PUT /api/books/:id/cover to write sidecar metadata.json & cover.png', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Terry Pratchett', 'Guards! Guards!');
    await createM4bWithChaptersAndCover(join(bookDir, 'guards.m4b'), ctx.rootDir, {
      title: 'Guards Guards',
      artist: 'Terry Pratchett',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1500 }],
      includeCover: true,
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const list = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = list.items[0]!.id;

    // Non-admin blocked from editing metadata or uploading covers
    const forbiddenPatch = await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Hacked' }),
    });
    expect(forbiddenPatch.status).toBe(403);

    // Admin PATCH updates DB and writes metadata.json alongside the book
    const patchRes = await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Guards! Guards!',
        narrator: 'Nigel Planer',
        series: 'Discworld',
        seriesIndex: '8',
        publishedYear: 1989,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      sidecarWritten: boolean;
      book: {
        title: string;
        narrator: string;
        series: string;
        seriesIndex: string;
        publishedYear: number;
      };
    };
    expect(patched.sidecarWritten).toBe(true);
    expect(patched.book.title).toBe('Guards! Guards!');
    expect(patched.book.series).toBe('Discworld');

    const sidecarPath = join(bookDir, 'metadata.json');
    expect(existsSync(sidecarPath)).toBe(true);
    const onDisk = JSON.parse(readFileSync(sidecarPath, 'utf8')) as {
      title: string;
      narrator: string;
      series: string[];
      seriesIndex?: string;
      publishedYear: number;
    };
    expect(onDisk.title).toBe('Guards! Guards!');
    expect(onDisk.narrator).toBe('Nigel Planer');
    expect(onDisk.series).toEqual(['Discworld #8']);
    expect(onDisk.seriesIndex).toBeUndefined();
    expect(onDisk.publishedYear).toBe(1989);

    // Admin PUT /api/books/:id/cover writes cover.png alongside the book & refreshes cached cover
    const originalCoverRes = await ctx.app.request(`/api/books/${bookId}/cover`, {
      headers: adminHeaders,
    });
    const originalCoverBytes = new Uint8Array(await originalCoverRes.arrayBuffer());

    const pngTmpPath = join(ctx.rootDir, 'new-cover.png');
    await createCoverImage(pngTmpPath, 'yellow');
    const pngBytes = new Uint8Array(await Bun.file(pngTmpPath).arrayBuffer());

    const uploadRes = await ctx.app.request(`/api/books/${bookId}/cover`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'image/png',
      },
      body: pngBytes,
    });
    expect(uploadRes.status).toBe(200);
    const uploadJson = (await uploadRes.json()) as { coverUrl: string; sidecarWritten: boolean };
    expect(uploadJson.sidecarWritten).toBe(true);
    expect(existsSync(join(bookDir, 'cover.png'))).toBe(true);

    const updatedCoverRes = await ctx.app.request(uploadJson.coverUrl, { headers: adminHeaders });
    expect(updatedCoverRes.status).toBe(200);
    const updatedCoverBytes = new Uint8Array(await updatedCoverRes.arrayBuffer());
    expect(updatedCoverBytes.byteLength).toBeGreaterThan(0);
    expect(
      Buffer.compare(Buffer.from(originalCoverBytes), Buffer.from(updatedCoverBytes))
    ).not.toBe(0);

    // Immediate scan right after PUT /cover with sidecar write must NOT report Cover refreshed
    const postUploadScanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    const postUploadScan = (await postUploadScanRes.json()) as {
      booksUpdated: number;
      tracksScanned: number;
      tracksSkipped: number;
    };
    expect(postUploadScan.tracksScanned).toBe(0);
    expect(postUploadScan.tracksSkipped).toBe(1);
    expect(postUploadScan.booksUpdated).toBe(0);

    // Manually dropping a newer cover.png overrides cover on re-scan without re-probing audio
    const manualCoverPath = join(bookDir, 'cover.png');
    await createCoverImage(manualCoverPath, 'purple');
    const futureTime = new Date(Date.now() + 5000);
    utimesSync(manualCoverPath, futureTime, futureTime);

    const rescanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    const rescan = (await rescanRes.json()) as {
      booksUpdated: number;
      tracksScanned: number;
      tracksSkipped: number;
    };
    expect(rescan.tracksScanned).toBe(0);
    expect(rescan.tracksSkipped).toBe(1);
    expect(rescan.booksUpdated).toBe(1);

    // Re-scanning again right after refreshing a future-dated cover must not refresh again
    const repeatScanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    const repeatScan = (await repeatScanRes.json()) as {
      booksUpdated: number;
      tracksScanned: number;
      tracksSkipped: number;
    };
    expect(repeatScan.tracksScanned).toBe(0);
    expect(repeatScan.tracksSkipped).toBe(1);
    expect(repeatScan.booksUpdated).toBe(0);
  });

  it('restores match tracking from metadata.json on scan (including future sources) and preserves it across manual PATCH edits and scans', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Ursula K. Le Guin', 'A Wizard of Earthsea');
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'A Wizard of Earthsea',
      artist: 'Ursula K. Le Guin',
    });

    const matchedAt = '2026-08-10T14:30:00.000Z';
    const sidecarPath = join(bookDir, 'metadata.json');
    writeFileSync(
      sidecarPath,
      JSON.stringify(
        {
          title: 'A Wizard of Earthsea',
          author: 'Ursula K. Le Guin',
          matchedSource: 'hardcover',
          matchedMethod: 'manual',
          matchedAt,
        },
        null,
        2
      ),
      'utf8'
    );

    const scan1Res = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scan1Res.status).toBe(200);

    const list1 = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as {
      items: Array<{
        id: string;
        isMatched: boolean;
        matchedSource: string | null;
        matchedMethod: string | null;
        matchedAt: string | null;
      }>;
    };
    const book = list1.items[0]!;
    expect(book.isMatched).toBe(true);
    expect(book.matchedSource).toBe('hardcover');
    expect(book.matchedMethod).toBe('manual');
    expect(book.matchedAt).toBe(matchedAt);

    // Immediate re-scan reports 0 updates
    const scan2 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders })
    ).json()) as { booksUpdated: number };
    expect(scan2.booksUpdated).toBe(0);

    // Normal PATCH edit with writeSidecar=true preserves match status in DB and metadata.json
    const patchRes = await ctx.app.request(`/api/books/${book.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        publisher: 'Recorded Books',
        writeSidecar: true,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      book: {
        isMatched: boolean;
        matchedSource: string | null;
        matchedMethod: string | null;
        matchedAt: string | null;
      };
    };
    expect(patched.book.isMatched).toBe(true);
    expect(patched.book.matchedSource).toBe('hardcover');
    expect(patched.book.matchedMethod).toBe('manual');
    expect(patched.book.matchedAt).toBe(matchedAt);

    const sidecarAfterPatch = JSON.parse(readFileSync(sidecarPath, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(sidecarAfterPatch['matchedSource']).toBe('hardcover');
    expect(sidecarAfterPatch['matchedMethod']).toBe('manual');
    expect(sidecarAfterPatch['matchedAt']).toBe(matchedAt);

    // If an external tool rewrites metadata.json without match keys, scanning does NOT wipe DB match status
    writeFileSync(
      sidecarPath,
      JSON.stringify(
        {
          title: 'A Wizard of Earthsea',
          author: 'Ursula K. Le Guin',
          publisher: 'Recorded Books',
        },
        null,
        2
      ),
      'utf8'
    );

    const scan3 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders })
    ).json()) as { booksUpdated: number };
    expect(scan3.booksUpdated).toBe(0);

    const afterExternalRewrite = (await (
      await ctx.app.request(`/api/books/${book.id}`, { headers: adminHeaders })
    ).json()) as {
      isMatched: boolean;
      matchedSource: string | null;
      matchedMethod: string | null;
      matchedAt: string | null;
    };
    expect(afterExternalRewrite.isMatched).toBe(true);
    expect(afterExternalRewrite.matchedSource).toBe('hardcover');
    expect(afterExternalRewrite.matchedMethod).toBe('manual');
    expect(afterExternalRewrite.matchedAt).toBe(matchedAt);
  });

  it('filters GET /api/books by matched=true and matched=false', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const matchedDir = join(ctx.audiobooksDir, 'Author A', 'Matched Book');
    await createMp3Fixture(join(matchedDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Matched Book',
      artist: 'Author A',
    });
    writeFileSync(
      join(matchedDir, 'metadata.json'),
      JSON.stringify(
        {
          title: 'Matched Book',
          author: 'Author A',
          matchedSource: 'audible',
          matchedMethod: 'quick',
          matchedAt: '2026-08-10T14:30:00.000Z',
        },
        null,
        2
      ),
      'utf8'
    );

    const unmatchedDir = join(ctx.audiobooksDir, 'Author B', 'Unmatched Book');
    await createMp3Fixture(join(unmatchedDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Unmatched Book',
      artist: 'Author B',
    });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    const allRes = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { total: number; items: Array<{ title: string; isMatched: boolean }> };
    expect(allRes.total).toBe(2);

    const matchedRes = (await (
      await ctx.app.request('/api/books?matched=true', { headers: adminHeaders })
    ).json()) as { total: number; items: Array<{ title: string; isMatched: boolean }> };
    expect(matchedRes.total).toBe(1);
    expect(matchedRes.items.map((b) => b.title)).toEqual(['Matched Book']);
    expect(matchedRes.items[0]?.isMatched).toBe(true);

    const unmatchedRes = (await (
      await ctx.app.request('/api/books?matched=false', { headers: adminHeaders })
    ).json()) as { total: number; items: Array<{ title: string; isMatched: boolean }> };
    expect(unmatchedRes.total).toBe(1);
    expect(unmatchedRes.items.map((b) => b.title)).toEqual(['Unmatched Book']);
    expect(unmatchedRes.items[0]?.isMatched).toBe(false);
  });

  it('syncs sibling book sidecars when editing one book updates shared entity casing', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const book1Dir = join(ctx.audiobooksDir, 'Author', 'Book One');
    const book2Dir = join(ctx.audiobooksDir, 'Author', 'Book Two');
    await createMp3Fixture(join(book1Dir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Book One',
      album: 'Book One',
      artist: 'frank herbert',
    });
    await createMp3Fixture(join(book2Dir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Book Two',
      album: 'Book Two',
      artist: 'frank herbert',
    });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    const list = (await (await ctx.app.request('/api/books', { headers: authHeaders })).json()) as {
      items: Array<{ id: string; title: string; author: string | null }>;
    };
    const book1 = list.items.find((b) => b.title === 'Book One')!;
    expect(book1.author).toBe('frank herbert');

    // Update Book One's author casing -> sibling Book Two's DB summary and metadata.json must sync
    const patchRes = await ctx.app.request(`/api/books/${book1.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        authors: ['Frank Herbert'],
        writeSidecar: true,
      }),
    });
    expect(patchRes.status).toBe(200);

    const siblingSidecarPath = join(book2Dir, 'metadata.json');
    expect(existsSync(siblingSidecarPath)).toBe(true);
    const siblingSidecar = JSON.parse(readFileSync(siblingSidecarPath, 'utf8')) as {
      author?: string;
    };
    expect(siblingSidecar.author).toBe('Frank Herbert');
  });

  it('persists audioTranscript in metadata.json and ingests it during library scans', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Brandon Sanderson', 'Warbreaker');
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Warbreaker',
      album: 'Warbreaker',
      artist: 'Brandon Sanderson',
    });
    const sidecarPath = join(bookDir, 'metadata.json');
    const transcript =
      'Whole Story Audiobooks presents Warbreaker, by Brandon Sanderson, narrated by James Yaegashi.';

    const wrote = writeSidecarMetadata(sidecarPath, {
      title: 'Warbreaker',
      subtitle: null,
      author: 'Brandon Sanderson',
      narrator: 'James Yaegashi',
      series: 'Warbreaker',
      seriesIndex: '1',
      publisher: 'Whole Story Audiobooks',
      description: null,
      publishedYear: 2009,
      publishedDate: '2009',
      genres: ['Fantasy'],
      tags: [],
      language: 'English',
      asin: null,
      isbn: null,
      explicit: false,
      abridged: false,
      audioTranscript: transcript,
    });
    expect(wrote).toBe(true);

    const parsed = readSidecarMetadata(sidecarPath);
    expect(parsed?.audioTranscript).toBe(transcript);

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    const list = (await (await ctx.app.request('/api/books', { headers: authHeaders })).json()) as {
      items: Array<{ id: string; title: string; audioTranscript: string | null }>;
    };
    const warbreaker = list.items.find((b) => b.title === 'Warbreaker');
    expect(warbreaker?.audioTranscript).toBe(transcript);
  });
});
