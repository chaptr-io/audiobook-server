import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseMetadataFromTags, probeAudioFile } from '../src/lib/ffprobe';
import {
  readId3v2CoverBytes,
  readId3v2CoverBytesAsync,
  readId3v2Metadata,
  readId3v2MetadataAsync,
} from '../src/lib/id3v2';
import type { CoverImageInfo } from '../src/lib/image-info';
import type { MetadataSnapshot } from '../src/lib/metadata-sources';
import {
  createCoverImage,
  createM4bWithChaptersAndCover,
  createMp3Fixture,
} from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

interface SourcesResponse {
  database: MetadataSnapshot;
  databaseCover: CoverImageInfo | null;
  sidecar: {
    exists: boolean;
    relativePath: string | null;
    fullPath: string | null;
    metadata: MetadataSnapshot | null;
    cover: CoverImageInfo | null;
    rawJson: string | null;
    error: string | null;
  };
  file: {
    trackId: string | null;
    filename: string | null;
    exists: boolean;
    metadata: MetadataSnapshot | null;
    cover: CoverImageInfo | null;
    rawTags: Record<string, string>;
    chapterCount: number;
    error: string | null;
  };
}

describe('Admin Metadata Sources Inspector (DB vs metadata.json vs Audio File)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('enforces admin-only access and reports live differences before and after sidecar write + tone embed', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const listenerHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };

    const bookDir = join(ctx.audiobooksDir, 'Author Z', 'SyncBook');
    mkdirSync(bookDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(bookDir, '01 SyncBook.m4b'), ctx.rootDir, {
      title: 'Initial File Title',
      artist: 'Initial Author',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1500 }],
      includeCover: false,
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listJson.items[0]!.id;

    // Non-admin blocked
    const forbidden = await ctx.app.request(`/api/books/${bookId}/metadata-sources`, {
      headers: listenerHeaders,
    });
    expect(forbidden.status).toBe(403);

    // 1. Initial state: no sidecar yet, file matches initial title
    const before = (await (
      await ctx.app.request(`/api/books/${bookId}/metadata-sources`, { headers: adminHeaders })
    ).json()) as SourcesResponse;
    expect(before.database.title).toBe('Initial File Title');
    expect(before.sidecar.exists).toBe(false);
    expect(before.sidecar.metadata).toBeNull();
    expect(before.file.exists).toBe(true);
    expect(before.file.metadata?.title).toBe('Initial File Title');
    expect(before.file.chapterCount).toBe(1);

    // 2. Edit metadata & write sidecar (do not embed yet -> file is out of sync!)
    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Synced Title',
        subtitle: 'Synced Subtitle',
        author: 'Synced Author',
        narrator: 'Synced Narrator',
        publisher: 'Synced Audio',
        seriesList: [{ name: 'Synced Saga', sequence: '1' }],
        publishedDate: '2025-03-10',
        genres: ['LitRPG', 'Sci-Fi'],
        tags: ['progression', 'portal'],
        language: 'English',
        asin: 'B0SYNC1234',
        isbn: '9780000000001',
        explicit: true,
        abridged: false,
        description: 'Fully synced description.',
        writeSidecar: true,
      }),
    });

    // Generate a full 2400x2400 JPEG cover to verify full-res preservation across DB, sidecar, and audio file
    const coverPath = join(ctx.rootDir, 'sync-cover-2400.jpg');
    const coverProc = Bun.spawn(
      [
        'ffmpeg',
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=purple:s=2400x2400:d=1',
        '-frames:v',
        '1',
        coverPath,
      ],
      { stdout: 'pipe', stderr: 'pipe' }
    );
    expect(await coverProc.exited).toBe(0);
    const coverBytes = new Uint8Array(await Bun.file(coverPath).arrayBuffer());
    await ctx.app.request(`/api/books/${bookId}/cover?writeSidecar=true`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'image/jpeg',
      },
      body: coverBytes,
    });

    const afterPatch = (await (
      await ctx.app.request(`/api/books/${bookId}/metadata-sources`, { headers: adminHeaders })
    ).json()) as SourcesResponse;

    expect(afterPatch.database.title).toBe('Synced Title');
    expect(afterPatch.sidecar.exists).toBe(true);
    expect(afterPatch.sidecar.metadata?.title).toBe('Synced Title');
    expect(afterPatch.sidecar.metadata?.asin).toBe('B0SYNC1234');
    expect(afterPatch.sidecar.rawJson).toContain('"Synced Title"');
    // File still has old title prior to embedding
    expect(afterPatch.file.metadata?.title).toBe('Initial File Title');

    // 3. Embed with tone -> all 3 sources now match!
    const embedRes = await ctx.app.request(`/api/books/${bookId}/embed`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ embedCover: true }),
    });
    expect(embedRes.status).toBe(202);
    const embedDone = await ctx.deps.embedder.waitForJob(bookId);
    expect(embedDone?.status).toBe('completed');

    const afterEmbed = (await (
      await ctx.app.request(`/api/books/${bookId}/metadata-sources`, { headers: adminHeaders })
    ).json()) as SourcesResponse;

    expect(afterEmbed.file.metadata?.title).toBe('Synced Title');
    expect(afterEmbed.file.metadata?.subtitle).toBe('Synced Subtitle');
    expect(afterEmbed.file.metadata?.authors).toEqual(['Synced Author']);
    expect(afterEmbed.file.metadata?.narrators).toEqual(['Synced Narrator']);
    expect(afterEmbed.file.metadata?.series).toEqual(['Synced Saga #1']);
    expect(afterEmbed.file.metadata?.publisher).toBe('Synced Audio');
    expect(afterEmbed.file.metadata?.publishedDate).toBe('2025-03-10');
    expect(afterEmbed.file.metadata?.genres).toEqual(['LitRPG', 'Sci-Fi']);
    expect(afterEmbed.file.metadata?.tags).toEqual(['progression', 'portal']);
    expect(afterEmbed.file.metadata?.language).toBe('English');
    expect(afterEmbed.file.metadata?.asin).toBe('B0SYNC1234');
    expect(afterEmbed.file.metadata?.isbn).toBe('9780000000001');
    expect(afterEmbed.file.metadata?.explicit).toBe(true);
    expect(afterEmbed.file.metadata?.abridged).toBe(false);
    expect(afterEmbed.file.metadata?.hasCover).toBe(true);
    expect(afterEmbed.file.rawTags['ASIN']).toBe('B0SYNC1234');

    // Verify all 3 covers (Database, Sidecar, Embedded File) are 2400x2400 AND byte-for-byte identical!
    expect(afterEmbed.databaseCover?.width).toBe(2400);
    expect(afterEmbed.databaseCover?.height).toBe(2400);
    expect(afterEmbed.sidecar.cover?.width).toBe(2400);
    expect(afterEmbed.sidecar.cover?.height).toBe(2400);
    expect(afterEmbed.file.cover?.width).toBe(2400);
    expect(afterEmbed.file.cover?.height).toBe(2400);
    expect(afterEmbed.databaseCover?.sha256).toBeTruthy();
    expect(afterEmbed.sidecar.cover?.sha256).toBe(afterEmbed.databaseCover?.sha256);
    expect(afterEmbed.file.cover?.sha256).toBe(afterEmbed.databaseCover?.sha256);

    // Verify live cover streaming endpoints work for admin and block non-admin
    for (const url of [
      afterEmbed.databaseCover!.url!,
      afterEmbed.sidecar.cover!.url!,
      afterEmbed.file.cover!.url!,
    ]) {
      const ok = await ctx.app.request(url, { headers: adminHeaders });
      expect(ok.status).toBe(200);
      expect(ok.headers.get('content-type')).toBe('image/jpeg');
      const blocked = await ctx.app.request(url, { headers: listenerHeaders });
      expect(blocked.status).toBe(403);
    }

    // 4. Overwrite Database from edited metadata.json (full replace clears omitted fields!)
    writeFileSync(
      join(bookDir, 'metadata.json'),
      JSON.stringify({
        title: 'Sidecar Override Title',
        authors: ['Sidecar Author'],
        narrators: ['Sidecar Narrator'],
        series: ['Sidecar Series #4'],
        publisher: 'Sidecar Press',
        publishedYear: 2022,
        genres: ['Mystery'],
        tags: ['noir'],
        language: 'English',
        asin: 'B0SIDECAR9',
        explicit: false,
        abridged: true,
        description: 'Restored directly from metadata.json.',
      })
    );

    const forbiddenImport = await ctx.app.request(`/api/books/${bookId}/metadata-sources/import`, {
      method: 'POST',
      headers: { ...listenerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'sidecar', importCover: true }),
    });
    expect(forbiddenImport.status).toBe(403);

    const sidecarImportRes = await ctx.app.request(`/api/books/${bookId}/metadata-sources/import`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ source: 'sidecar', importCover: true }),
    });
    expect(sidecarImportRes.status).toBe(200);
    const sidecarImportJson = (await sidecarImportRes.json()) as {
      book: {
        title: string;
        subtitle: string | null;
        isbn: string | null;
        asin: string | null;
        abridged: boolean;
        explicit: boolean;
        tags: string[];
      };
      coverUpdated: boolean;
    };
    expect(sidecarImportJson.book.title).toBe('Sidecar Override Title');
    expect(sidecarImportJson.book.subtitle).toBeNull();
    expect(sidecarImportJson.book.isbn).toBeNull();
    expect(sidecarImportJson.book.asin).toBe('B0SIDECAR9');
    expect(sidecarImportJson.book.abridged).toBe(true);
    expect(sidecarImportJson.book.explicit).toBe(false);
    expect(sidecarImportJson.book.tags).toEqual(['noir']);
    expect(sidecarImportJson.coverUpdated).toBe(true);

    // 5. Overwriting Database from embedded audio file tags merges populated audio tags,
    //    preserves fields absent from the audio file, and optionally repairs metadata.json
    writeFileSync(
      join(bookDir, 'metadata.json'),
      JSON.stringify({
        title: 'Sidecar Override Title',
        authors: ['Wrong Folder Author'],
        asin: 'B0SIDECAR9',
        tags: ['noir'],
        chapters: [{ id: 0, start: 0, end: 10, title: 'Opening' }],
      }),
      'utf8'
    );

    const fileImportRes = await ctx.app.request(`/api/books/${bookId}/metadata-sources/import`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ source: 'file', importCover: true, writeSidecar: true }),
    });
    expect(fileImportRes.status).toBe(200);
    const fileImportJson = (await fileImportRes.json()) as {
      book: {
        title: string;
        author: string | null;
        asin: string | null;
        tags: string[];
      };
      coverUpdated: boolean;
      sidecarWritten: boolean;
    };
    expect(fileImportJson.book.title).toBe('Synced Title');
    expect(fileImportJson.book.author).toBe('Synced Author');
    expect(fileImportJson.book.asin).toBe('B0SYNC1234');
    expect(fileImportJson.book.tags).toEqual(['progression', 'portal']);
    expect(fileImportJson.coverUpdated).toBe(true);
    expect(fileImportJson.sidecarWritten).toBe(true);

    // Verify metadata.json was repaired while preserving extra ABS keys like chapters
    const repairedSidecar = JSON.parse(readFileSync(join(bookDir, 'metadata.json'), 'utf8')) as {
      title?: string;
      author?: string;
      authors?: unknown;
      chapters?: Array<{ title: string }>;
    };
    expect(repairedSidecar.title).toBe('Synced Title');
    expect(repairedSidecar.author).toBe('Synced Author');
    expect(repairedSidecar.authors).toBeUndefined();
    expect(repairedSidecar.chapters?.[0]?.title).toBe('Opening');
  });

  it('keeps comma-containing genres like "Mystery, Thriller & Suspense" in sync across DB, sidecar, and embedded audio file', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Freida McFadden', 'Housemaid');
    mkdirSync(bookDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(bookDir, 'Housemaid.m4b'), ctx.rootDir, {
      title: 'The Housemaid Is Watching',
      artist: 'Freida McFadden',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1200 }],
      includeCover: false,
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listJson.items[0]!.id;

    // 1. Single Audible-style genre with a comma
    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        genres: ['Mystery, Thriller & Suspense'],
        tags: ['Thriller & Suspense', 'Crime Thrillers', 'Domestic Thrillers'],
        writeSidecar: true,
      }),
    });

    const embed1 = await ctx.app.request(`/api/books/${bookId}/embed`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ embedCover: false }),
    });
    expect(embed1.status).toBe(202);
    expect((await ctx.deps.embedder.waitForJob(bookId))?.status).toBe('completed');

    const sources1 = (await (
      await ctx.app.request(`/api/books/${bookId}/metadata-sources`, { headers: adminHeaders })
    ).json()) as SourcesResponse;
    expect(sources1.database.genres).toEqual(['Mystery, Thriller & Suspense']);
    expect(sources1.sidecar.metadata?.genres).toEqual(['Mystery, Thriller & Suspense']);
    expect(sources1.file.metadata?.genres).toEqual(['Mystery, Thriller & Suspense']);
    expect(sources1.file.metadata?.tags).toEqual([
      'Thriller & Suspense',
      'Crime Thrillers',
      'Domestic Thrillers',
    ]);

    // 2. Multiple genres where one contains a comma -> semicolon-delimited embed round-trips cleanly
    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        genres: ['Mystery, Thriller & Suspense', 'Literature & Fiction'],
        writeSidecar: true,
      }),
    });

    const embed2 = await ctx.app.request(`/api/books/${bookId}/embed`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ embedCover: false }),
    });
    expect(embed2.status).toBe(202);
    expect((await ctx.deps.embedder.waitForJob(bookId))?.status).toBe('completed');

    const sources2 = (await (
      await ctx.app.request(`/api/books/${bookId}/metadata-sources`, { headers: adminHeaders })
    ).json()) as SourcesResponse;
    expect(sources2.database.genres).toEqual([
      'Mystery, Thriller & Suspense',
      'Literature & Fiction',
    ]);
    expect(sources2.sidecar.metadata?.genres).toEqual([
      'Mystery, Thriller & Suspense',
      'Literature & Fiction',
    ]);
    expect(sources2.file.metadata?.genres).toEqual([
      'Mystery, Thriller & Suspense',
      'Literature & Fiction',
    ]);
  });

  it('inspects MP3 tags and embedded cover via fast ID3v2 path in full parity with ffprobe', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Dan Sugralinov', 'Disgardium');
    mkdirSync(bookDir, { recursive: true });
    const mp3Path = join(bookDir, 'Disgardium.mp3');
    await createMp3Fixture(mp3Path, {
      title: 'Initial MP3 Title',
      album: 'Initial MP3 Title',
      artist: 'Dan Sugralinov',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listJson.items[0]!.id;

    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Disgardium Book 1',
        subtitle: 'Class-A Threat',
        author: 'Dan Sugralinov',
        narrator: 'Daniel Thomas May',
        publisher: 'Tantor Audio',
        seriesList: [{ name: 'Disgardium', sequence: '1' }],
        publishedDate: '2023-12-26',
        genres: ['Science Fiction & Fantasy', 'Mystery, Thriller & Suspense'],
        tags: ['Science Fiction', 'Adventure', 'Cyberpunk'],
        language: 'English',
        asin: 'B0MP3FAST1',
        isbn: '9798350869525',
        explicit: true,
        abridged: false,
        description: 'Alex Sheppard enters Disgardium.\nThe world will never be the same.',
        writeSidecar: true,
      }),
    });

    const coverPath = join(ctx.rootDir, 'mp3-cover.jpg');
    await createCoverImage(coverPath, 'teal');
    const coverBytes = new Uint8Array(await Bun.file(coverPath).arrayBuffer());
    const coverRes = await ctx.app.request(`/api/books/${bookId}/cover?writeSidecar=true`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'image/jpeg',
      },
      body: coverBytes,
    });
    expect(coverRes.status).toBe(200);

    const embedRes = await ctx.app.request(`/api/books/${bookId}/embed`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ embedCover: true }),
    });
    expect(embedRes.status).toBe(202);
    expect((await ctx.deps.embedder.waitForJob(bookId))?.status).toBe('completed');

    const sources = (await (
      await ctx.app.request(`/api/books/${bookId}/metadata-sources`, { headers: adminHeaders })
    ).json()) as SourcesResponse;
    const probed = await probeAudioFile(mp3Path);

    expect(sources.file.exists).toBe(true);
    expect(sources.file.error).toBeNull();
    expect(sources.file.metadata?.title).toBe('Disgardium Book 1');
    expect(sources.file.metadata?.subtitle).toBe(probed.subtitle);
    expect(sources.file.metadata?.authors).toEqual(['Dan Sugralinov']);
    expect(sources.file.metadata?.narrators).toEqual(['Daniel Thomas May']);
    expect(sources.file.metadata?.series).toEqual(['Disgardium #1']);
    expect(sources.file.metadata?.publisher).toBe('Tantor Audio');
    expect(sources.file.metadata?.publishedDate).toBe('2023-12-26');
    expect(sources.file.metadata?.publishedYear).toBe(2023);
    expect(sources.file.metadata?.genres).toEqual([
      'Science Fiction & Fantasy',
      'Mystery, Thriller & Suspense',
    ]);
    expect(sources.file.metadata?.tags).toEqual(['Science Fiction', 'Adventure', 'Cyberpunk']);
    expect(sources.file.metadata?.language).toBe('English');
    expect(sources.file.metadata?.asin).toBe('B0MP3FAST1');
    expect(sources.file.metadata?.isbn).toBe('9798350869525');
    expect(sources.file.metadata?.explicit).toBe(true);
    expect(sources.file.metadata?.abridged).toBe(false);
    expect(sources.file.metadata?.description).toBe(
      'Alex Sheppard enters Disgardium.\nThe world will never be the same.'
    );
    expect(sources.file.metadata?.hasCover).toBe(true);

    // Embedded cover bytes extracted directly from APIC match DB cover byte-for-byte
    expect(sources.file.cover?.width).toBe(300);
    expect(sources.file.cover?.height).toBe(300);
    expect(sources.file.cover?.sha256).toBe(sources.databaseCover?.sha256);

    // Live cover streaming endpoint serves exact same bytes via fast ID3v2 APIC extraction
    const streamCoverRes = await ctx.app.request(sources.file.cover!.url!, {
      headers: adminHeaders,
    });
    expect(streamCoverRes.status).toBe(200);
    expect(streamCoverRes.headers.get('content-type')).toBe('image/jpeg');
    const streamedBytes = new Uint8Array(await streamCoverRes.arrayBuffer());
    expect(streamedBytes.byteLength).toBe(coverBytes.byteLength);
  });

  it('preserves multiple embedded series across file-metadata import and fresh library scan', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Terry Pratchett', 'The Colour of Magic');
    mkdirSync(bookDir, { recursive: true });
    const mp3Path = join(bookDir, '01 - The Colour of Magic.mp3');
    await createMp3Fixture(mp3Path, {
      title: 'The Colour of Magic',
      album: 'The Colour of Magic',
      artist: 'Terry Pratchett',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const list1 = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = list1.items[0]!.id;

    // Set multiple series and embed into audio file (no sidecar)
    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        seriesList: [
          { name: 'Discworld', sequence: '1' },
          { name: 'Discworld: Rincewind', sequence: '1' },
        ],
        writeSidecar: false,
      }),
    });

    const embedRes = await ctx.app.request(`/api/books/${bookId}/embed`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ embedCover: false }),
    });
    expect(embedRes.status).toBe(202);
    expect((await ctx.deps.embedder.waitForJob(bookId))?.status).toBe('completed');

    // Overwrite DB with different single series, then restore from embedded audio file + write sidecar
    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        seriesList: [{ name: 'Wrong Series', sequence: '99' }],
        writeSidecar: false,
      }),
    });

    const importRes = await ctx.app.request(`/api/books/${bookId}/metadata-sources/import`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ source: 'file', importCover: false, writeSidecar: true }),
    });
    expect(importRes.status).toBe(200);
    const imported = (await importRes.json()) as {
      book: {
        series: string | null;
        seriesIndex: string | null;
        seriesList: Array<{ name: string; sequence: string | null }>;
      };
      sidecarWritten: boolean;
    };
    expect(imported.book.series).toBe('Discworld');
    expect(imported.book.seriesIndex).toBe('1');
    expect(imported.book.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))).toEqual([
      { name: 'Discworld', sequence: '1' },
      { name: 'Discworld: Rincewind', sequence: '1' },
    ]);
    expect(imported.sidecarWritten).toBe(true);

    const savedSidecar = JSON.parse(readFileSync(join(bookDir, 'metadata.json'), 'utf8')) as {
      series?: unknown;
    };
    expect(savedSidecar.series).toEqual(['Discworld #1', 'Discworld: Rincewind #1']);

    // Verify a brand-new server scanning the embedded MP3 (without metadata.json) recovers all series
    const freshCtx = createTestContext();
    try {
      const freshAdmin = await registerUser(freshCtx.app, 'admin2');
      const freshHeaders = {
        Authorization: `Bearer ${freshAdmin.body.accessToken}`,
        'Content-Type': 'application/json',
      };
      const freshBookDir = join(freshCtx.audiobooksDir, 'Terry Pratchett', 'The Colour of Magic');
      mkdirSync(freshBookDir, { recursive: true });
      writeFileSync(join(freshBookDir, '01 - The Colour of Magic.mp3'), readFileSync(mp3Path));

      await freshCtx.app.request('/api/admin/scan', { method: 'POST', headers: freshHeaders });
      const freshList = (await (
        await freshCtx.app.request('/api/books', { headers: freshHeaders })
      ).json()) as {
        items: Array<{
          series: string | null;
          seriesIndex: string | null;
          seriesList: Array<{ name: string; sequence: string | null }>;
        }>;
      };
      expect(freshList.items).toHaveLength(1);
      expect(freshList.items[0]!.series).toBe('Discworld');
      expect(freshList.items[0]!.seriesIndex).toBe('1');
      expect(
        freshList.items[0]!.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
      ).toEqual([
        { name: 'Discworld', sequence: '1' },
        { name: 'Discworld: Rincewind', sequence: '1' },
      ]);
    } finally {
      freshCtx.cleanup();
    }
  });
});

describe('parseMetadataFromTags multi-series parsing', () => {
  it('parses multi-series grouping when matching primary SERIES while ignoring unrelated grouping tags', () => {
    const matched = parseMetadataFromTags({
      SERIES: 'Discworld',
      'SERIES-PART': '1',
      grouping: 'Discworld #1; Discworld: Rincewind #1',
    });
    expect(matched.series).toBe('Discworld');
    expect(matched.seriesIndex).toBe('1');
    expect(matched.seriesList).toEqual([
      { name: 'Discworld', sequence: '1' },
      { name: 'Discworld: Rincewind', sequence: '1' },
    ]);

    const unrelatedGrouping = parseMetadataFromTags({
      SERIES: 'Discworld',
      'SERIES-PART': '1',
      grouping: 'Audiobooks; Fantasy',
    });
    expect(unrelatedGrouping.series).toBe('Discworld');
    expect(unrelatedGrouping.seriesIndex).toBe('1');
    expect(unrelatedGrouping.seriesList).toEqual([{ name: 'Discworld', sequence: '1' }]);
  });

  it('supports grouping-only multi-series, GRP1, CONTENTGROUP, and comma/colon series names', () => {
    const groupingOnly = parseMetadataFromTags({
      grouping: 'Cosmere #16; Mistborn: Wax & Wayne #1',
    });
    expect(groupingOnly.seriesList).toEqual([
      { name: 'Cosmere', sequence: '16' },
      { name: 'Mistborn: Wax & Wayne', sequence: '1' },
    ]);

    const grp1Only = parseMetadataFromTags({
      GRP1: 'A, B & C #1; Discworld: Rincewind #2.5',
    });
    expect(grp1Only.seriesList).toEqual([
      { name: 'A, B & C', sequence: '1' },
      { name: 'Discworld: Rincewind', sequence: '2.5' },
    ]);

    const contentGroup = parseMetadataFromTags({
      CONTENTGROUP: 'Main Saga #1; Spin-Off',
    });
    expect(contentGroup.seriesList).toEqual([
      { name: 'Main Saga', sequence: '1' },
      { name: 'Spin-Off', sequence: null },
    ]);
  });

  it('supports semicolon-delimited SERIES tags while preserving single series names containing semicolons and orphan index fallback', () => {
    const multiExplicit = parseMetadataFromTags({
      SERIES: 'Discworld #1; Discworld: Rincewind #1',
    });
    expect(multiExplicit.seriesList).toEqual([
      { name: 'Discworld', sequence: '1' },
      { name: 'Discworld: Rincewind', sequence: '1' },
    ]);

    const parallelExplicit = parseMetadataFromTags({
      SERIES: 'Discworld; Discworld: Rincewind',
      'SERIES-PART': '1; 2',
    });
    expect(parallelExplicit.seriesList).toEqual([
      { name: 'Discworld', sequence: '1' },
      { name: 'Discworld: Rincewind', sequence: '2' },
    ]);

    const semicolonInSingleName = parseMetadataFromTags({
      SERIES: 'Steins;Gate',
      'SERIES-PART': '1',
      grouping: 'Steins;Gate #1',
    });
    expect(semicolonInSingleName.series).toBe('Steins;Gate');
    expect(semicolonInSingleName.seriesIndex).toBe('1');
    expect(semicolonInSingleName.seriesList).toEqual([{ name: 'Steins;Gate', sequence: '1' }]);

    const orphanIndex = parseMetadataFromTags({
      'SERIES-PART': '3',
    });
    expect(orphanIndex.series).toBeNull();
    expect(orphanIndex.seriesIndex).toBe('3');
    expect(orphanIndex.seriesList).toEqual([]);
  });
});

function encodeSynchsafe32(n: number): number[] {
  return [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
}

function encodeUint32BE(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function buildId3Frame(
  id: string,
  payload: Uint8Array,
  opts: { major?: 3 | 4; flags1?: number; forceNonSynchsafe?: boolean } = {}
): Uint8Array {
  const major = opts.major ?? 4;
  const header = new Uint8Array(10);
  for (let i = 0; i < 4; i++) header[i] = id.charCodeAt(i);
  const sz =
    major === 4 && !opts.forceNonSynchsafe
      ? encodeSynchsafe32(payload.length)
      : encodeUint32BE(payload.length);
  header[4] = sz[0]!;
  header[5] = sz[1]!;
  header[6] = sz[2]!;
  header[7] = sz[3]!;
  header[9] = opts.flags1 ?? 0;
  const out = new Uint8Array(10 + payload.length);
  out.set(header, 0);
  out.set(payload, 10);
  return out;
}

function applyUnsync(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    out.push(b);
    if (
      b === 0xff &&
      i + 1 < bytes.length &&
      ((bytes[i + 1]! & 0xe0) === 0xe0 || bytes[i + 1] === 0x00)
    ) {
      out.push(0x00);
    }
  }
  return new Uint8Array(out);
}

describe('ID3v2 single-pass metadata & APIC cover parser', () => {
  it('parses ID3v2.4 frames, COMM, CHAP chapters, numeric TCON, and prefers Front Cover APIC', () => {
    const dir = mkdtempSync(join(tmpdir(), 'id3v2-full-'));
    try {
      const mp3Path = join(dir, 'v24.mp3');
      const backCoverImg = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02]);
      const frontCoverImg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

      const tit2 = buildId3Frame(
        'TIT2',
        Buffer.concat([Buffer.from([0x03]), Buffer.from('Test Book\0', 'utf8')])
      );
      const tpe1 = buildId3Frame(
        'TPE1',
        Buffer.concat([Buffer.from([0x03]), Buffer.from('Author One', 'utf8')])
      );
      const tcon = buildId3Frame(
        'TCON',
        Buffer.concat([Buffer.from([0x03]), Buffer.from('(183)\0Fantasy\0', 'utf8')])
      );
      const tdrc = buildId3Frame(
        'TDRC',
        Buffer.concat([Buffer.from([0x03]), Buffer.from('2024-05-10', 'utf8')])
      );
      const commIgnored = buildId3Frame(
        'COMM',
        Buffer.concat([
          Buffer.from([0x00]),
          Buffer.from('eng'),
          Buffer.from('iTunNORM\0 00000000', 'latin1'),
        ])
      );
      const commReal = buildId3Frame(
        'COMM',
        Buffer.concat([
          Buffer.from([0x03]),
          Buffer.from('eng'),
          Buffer.from('\0Real synopsis here.', 'utf8'),
        ])
      );

      // CHAP frame with embedded TIT2 sub-frame
      const chapSubTitle = buildId3Frame(
        'TIT2',
        Buffer.concat([Buffer.from([0x03]), Buffer.from('Prologue', 'utf8')])
      );
      const chapPayload = Buffer.concat([
        Buffer.from('chp0\0', 'latin1'),
        Buffer.from(encodeUint32BE(0)),
        Buffer.from(encodeUint32BE(12000)),
        Buffer.from(encodeUint32BE(0xffffffff)),
        Buffer.from(encodeUint32BE(0xffffffff)),
        chapSubTitle,
      ]);
      const chap = buildId3Frame('CHAP', chapPayload);

      // Non-front APIC first (type 0x04 = back cover), then UTF-16LE front cover APIC (type 0x03)
      const backApic = buildId3Frame(
        'APIC',
        Buffer.concat([
          Buffer.from([0x00]),
          Buffer.from('image/png\0', 'latin1'),
          Buffer.from([0x04, 0x00]),
          backCoverImg,
        ])
      );
      const frontApic = buildId3Frame(
        'APIC',
        Buffer.concat([
          Buffer.from([0x01]),
          Buffer.from('image/jpeg\0', 'latin1'),
          Buffer.from([0x03]),
          Buffer.from([0xff, 0xfe]),
          Buffer.from('Cover', 'utf16le'),
          Buffer.from([0x00, 0x00]),
          frontCoverImg,
        ])
      );

      const body = Buffer.concat([
        tit2,
        tpe1,
        tcon,
        tdrc,
        commIgnored,
        commReal,
        chap,
        backApic,
        frontApic,
      ]);
      const header = Buffer.from([
        0x49,
        0x44,
        0x33,
        0x04,
        0x00,
        0x00,
        ...encodeSynchsafe32(body.length),
      ]);
      writeFileSync(mp3Path, Buffer.concat([header, body]));

      const parsed = readId3v2Metadata(mp3Path, { includeCover: true });
      expect(parsed).not.toBeNull();
      expect(parsed!.hasUnsupportedFrame).toBe(false);
      expect(parsed!.rawTags['title']).toBe('Test Book');
      expect(parsed!.rawTags['artist']).toBe('Author One');
      expect(parsed!.rawTags['genre']).toBe('Audiobook; Fantasy');
      expect(parsed!.rawTags['date']).toBe('2024-05-10');
      expect(parsed!.rawTags['comment']).toBe('Real synopsis here.');
      expect(parsed!.chapters).toEqual([{ index: 0, title: 'Prologue', startSec: 0, endSec: 12 }]);
      expect(parsed!.hasEmbeddedCover).toBe(true);
      expect(Array.from(parsed!.coverBytes!)).toEqual(Array.from(frontCoverImg));

      const coverRes = readId3v2CoverBytes(mp3Path);
      expect(coverRes.status).toBe('found');
      if (coverRes.status === 'found') {
        expect(Array.from(coverRes.bytes)).toEqual(Array.from(frontCoverImg));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('handles ID3v2.3 TYER+TDAT, tag-level unsync APIC, no-cover detection, and compressed fallback', () => {
    const dir = mkdtempSync(join(tmpdir(), 'id3v2-v23-'));
    try {
      // 1. ID3v2.3 with TYER + TDAT and tag-level unsynchronised APIC JPEG bytes (0xFF 0xD8 0xFF 0xE0)
      const v23Path = join(dir, 'v23.mp3');
      const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0x00, 0x42]);
      const tyer = buildId3Frame(
        'TYER',
        Buffer.concat([Buffer.from([0x00]), Buffer.from('2021', 'latin1')]),
        { major: 3 }
      );
      const tdat = buildId3Frame(
        'TDAT',
        Buffer.concat([Buffer.from([0x00]), Buffer.from('1508', 'latin1')]),
        { major: 3 }
      );
      const apic = buildId3Frame(
        'APIC',
        Buffer.concat([
          Buffer.from([0x00]),
          Buffer.from('image/jpeg\0', 'latin1'),
          Buffer.from([0x03, 0x00]),
          jpegBytes,
        ]),
        { major: 3 }
      );
      const unsyncedBody = applyUnsync(Buffer.concat([tyer, tdat, apic]));
      const v23Header = Buffer.from([
        0x49,
        0x44,
        0x33,
        0x03,
        0x00,
        0x80,
        ...encodeSynchsafe32(unsyncedBody.length),
      ]);
      writeFileSync(v23Path, Buffer.concat([v23Header, unsyncedBody]));

      const parsedV23 = readId3v2Metadata(v23Path, { includeCover: true });
      expect(parsedV23).not.toBeNull();
      expect(parsedV23!.rawTags['date']).toBe('2021-08-15');
      expect(Array.from(parsedV23!.coverBytes!)).toEqual(Array.from(jpegBytes));

      // 2. Valid ID3v2.4 header without APIC returns cover status 'none' (no ffmpeg needed)
      const noCoverPath = join(dir, 'nocover.mp3');
      const onlyTitle = buildId3Frame(
        'TIT2',
        Buffer.concat([Buffer.from([0x03]), Buffer.from('No Art', 'utf8')])
      );
      const ncHeader = Buffer.from([
        0x49,
        0x44,
        0x33,
        0x04,
        0x00,
        0x00,
        ...encodeSynchsafe32(onlyTitle.length),
      ]);
      writeFileSync(noCoverPath, Buffer.concat([ncHeader, onlyTitle]));
      expect(readId3v2CoverBytes(noCoverPath)).toEqual({ status: 'none' });

      // 3. Compressed frame flags trigger fallback so ffprobe/ffmpeg handles it safely
      const compressedPath = join(dir, 'compressed.mp3');
      const compFrame = buildId3Frame('APIC', new Uint8Array([0x00, 0x01, 0x02, 0x03]), {
        major: 4,
        flags1: 0x08,
      });
      const cHeader = Buffer.from([
        0x49,
        0x44,
        0x33,
        0x04,
        0x00,
        0x00,
        ...encodeSynchsafe32(compFrame.length),
      ]);
      writeFileSync(compressedPath, Buffer.concat([cHeader, compFrame]));
      expect(readId3v2Metadata(compressedPath)?.hasUnsupportedFrame).toBe(true);
      expect(readId3v2CoverBytes(compressedPath)).toEqual({ status: 'fallback' });

      // 4. Non-ID3v2 file returns null / fallback
      const rawPath = join(dir, 'noid3.mp3');
      writeFileSync(
        rawPath,
        new Uint8Array([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
      );
      expect(readId3v2Metadata(rawPath)).toBeNull();
      expect(readId3v2CoverBytes(rawPath)).toEqual({ status: 'fallback' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses ID3v2.2 3-char frames, PIC cover art, unsync, and rejects compressed v2.2 tags', async () => {
    const buildV22Frame = (id: string, payload: Uint8Array): Buffer => {
      const header = Buffer.alloc(6);
      header.write(id, 0, 3, 'ascii');
      header[3] = (payload.length >> 16) & 0xff;
      header[4] = (payload.length >> 8) & 0xff;
      header[5] = payload.length & 0xff;
      return Buffer.concat([header, payload]);
    };

    const dir = mkdtempSync(join(tmpdir(), 'id3v2-v22-'));
    try {
      const otherImg = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02]);
      const frontImg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

      const frames = Buffer.concat([
        buildV22Frame(
          'TT2',
          Buffer.concat([Buffer.from([0x00]), Buffer.from('March to the Stars', 'latin1')])
        ),
        buildV22Frame(
          'TAL',
          Buffer.concat([Buffer.from([0x00]), Buffer.from('EoM 03 - March to the Stars', 'latin1')])
        ),
        buildV22Frame(
          'TP1',
          Buffer.concat([Buffer.from([0x00]), Buffer.from('David Weber & John Ringo', 'latin1')])
        ),
        buildV22Frame(
          'TCO',
          Buffer.concat([Buffer.from([0x00]), Buffer.from('Audiobook', 'latin1')])
        ),
        buildV22Frame('TYE', Buffer.concat([Buffer.from([0x00]), Buffer.from('2003', 'latin1')])),
        buildV22Frame('TDA', Buffer.concat([Buffer.from([0x00]), Buffer.from('0102', 'latin1')])),
        buildV22Frame(
          'TXX',
          Buffer.concat([Buffer.from([0x00]), Buffer.from('ASIN\0B00000TEST', 'latin1')])
        ),
        buildV22Frame(
          'COM',
          Buffer.concat([
            Buffer.from([0x00]),
            Buffer.from('eng', 'ascii'),
            Buffer.from('\0Prince Roger marches on.', 'latin1'),
          ])
        ),
        // External URL PIC ("-->") should be ignored
        buildV22Frame(
          'PIC',
          Buffer.concat([
            Buffer.from([0x00]),
            Buffer.from('-->', 'ascii'),
            Buffer.from([0x03, 0x00]),
            Buffer.from('https://example.com/a.jpg', 'latin1'),
          ])
        ),
        // Other (0x00) followed by Front Cover (0x03) — Front Cover should win
        buildV22Frame(
          'PIC',
          Buffer.concat([
            Buffer.from([0x00]),
            Buffer.from('PNG', 'ascii'),
            Buffer.from([0x00, 0x00]),
            otherImg,
          ])
        ),
        buildV22Frame(
          'PIC',
          Buffer.concat([
            Buffer.from([0x00]),
            Buffer.from('JPG', 'ascii'),
            Buffer.from([0x03, 0x00]),
            frontImg,
          ])
        ),
      ]);

      const v22Path = join(dir, 'v22.mp3');
      const v22Header = Buffer.from([
        0x49,
        0x44,
        0x33,
        0x02,
        0x00,
        0x00,
        ...encodeSynchsafe32(frames.length),
      ]);
      writeFileSync(v22Path, Buffer.concat([v22Header, frames]));

      const parsed = readId3v2Metadata(v22Path, { includeCover: true });
      expect(parsed).not.toBeNull();
      expect(parsed!.hasUnsupportedFrame).toBe(false);
      expect(parsed!.rawTags['title']).toBe('March to the Stars');
      expect(parsed!.rawTags['album']).toBe('EoM 03 - March to the Stars');
      expect(parsed!.rawTags['artist']).toBe('David Weber & John Ringo');
      expect(parsed!.rawTags['genre']).toBe('Audiobook');
      expect(parsed!.rawTags['date']).toBe('2003-02-01');
      expect(parsed!.rawTags['ASIN']).toBe('B00000TEST');
      expect(parsed!.rawTags['comment']).toBe('Prince Roger marches on.');
      expect(parsed!.hasEmbeddedCover).toBe(true);
      expect(Array.from(parsed!.coverBytes!)).toEqual(Array.from(frontImg));

      const parsedAsync = await readId3v2MetadataAsync(v22Path, { includeCover: true });
      expect(parsedAsync).toEqual(parsed);
      const coverAsync = await readId3v2CoverBytesAsync(v22Path);
      expect(coverAsync.status).toBe('found');
      if (coverAsync.status === 'found') {
        expect(Array.from(coverAsync.bytes)).toEqual(Array.from(frontImg));
      }

      // Whole-tag unsynchronised ID3v2.2 (flags = 0x80)
      const unsyncedPath = join(dir, 'v22-unsync.mp3');
      const unsyncPic = buildV22Frame(
        'PIC',
        Buffer.concat([
          Buffer.from([0x00]),
          Buffer.from('JPG', 'ascii'),
          Buffer.from([0x03, 0x00]),
          frontImg,
        ])
      );
      const unsyncBody = applyUnsync(unsyncPic);
      const unsyncHeader = Buffer.from([
        0x49,
        0x44,
        0x33,
        0x02,
        0x00,
        0x80,
        ...encodeSynchsafe32(unsyncBody.length),
      ]);
      writeFileSync(unsyncedPath, Buffer.concat([unsyncHeader, unsyncBody]));
      const unsyncCover = await readId3v2CoverBytesAsync(unsyncedPath);
      expect(unsyncCover.status).toBe('found');
      if (unsyncCover.status === 'found') {
        expect(Array.from(unsyncCover.bytes)).toEqual(Array.from(frontImg));
      }

      // ID3v2.2 compression flag (flags = 0x40) must return null / fallback
      const compPath = join(dir, 'v22-compressed.mp3');
      const compHeader = Buffer.from([
        0x49,
        0x44,
        0x33,
        0x02,
        0x00,
        0x40,
        ...encodeSynchsafe32(frames.length),
      ]);
      writeFileSync(compPath, Buffer.concat([compHeader, frames]));
      expect(readId3v2Metadata(compPath)).toBeNull();
      expect(await readId3v2CoverBytesAsync(compPath)).toEqual({ status: 'fallback' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
