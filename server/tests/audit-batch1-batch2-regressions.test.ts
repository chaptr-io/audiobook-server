import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import {
  authors,
  bookAuthors,
  bookEbooks,
  bookHistory,
  books,
  bookSeries,
  libraries,
  progress,
  series,
  tracks,
} from '../src/db/schema';
import { getAudioIdentifySettings, setAudioIdentifySettings } from '../src/lib/app-settings';
import { generateId } from '../src/lib/crypto';
import {
  readSidecarMetadata,
  writeSidecarChaptersAsync,
  writeSidecarLoudnessAsync,
} from '../src/lib/sidecar';
import { alignBookEbook } from '../src/services/ebook-aligner';
import { sweepLibraryAndInboxTempsAsync } from '../src/services/startup-temp-sweep';
import { importUserData } from '../src/services/user-data-sync';
import { writeSyncBookEbookBytes } from '../src/services/user-data-sync-assets';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

function createMinimalEpub(): Uint8Array {
  return zipSync({
    'META-INF/container.xml': strToU8(`<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0"?>
      <package xmlns="http://www.idpf.org/opf" version="3.0">
        <manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
        <spine><itemref idref="ch1"/></spine>
      </package>`),
    'OEBPS/ch1.xhtml': strToU8(`<html><body><p>Hello world.</p></body></html>`),
  });
}

describe('Server audit Batch 1 & Batch 2 regressions', () => {
  let ctx: TestContext;
  let extraTempDir: string | null = null;

  afterEach(() => {
    ctx?.cleanup();
    if (extraTempDir) {
      rmSync(extraTempDir, { recursive: true, force: true });
      extraTempDir = null;
    }
  });

  test('alignBookEbook rejects unsafe openaiBaseUrl via SSRF syntax guard', async () => {
    ctx = createTestContext();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();
    const bookId = generateId();
    const bookDir = join(ctx.audiobooksDir, 'SSRF Test Book');
    mkdirSync(bookDir, { recursive: true });
    writeFileSync(join(bookDir, 'book.epub'), createMinimalEpub());

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        title: 'SSRF Test Book',
        relativePath: 'SSRF Test Book',
        isSingleFile: false,
        durationSec: 60,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(bookEbooks)
      .values({
        id: `ebk-${bookId}`,
        bookId,
        isPrimary: true,
        storageKind: 'library',
        folderId: null,
        relativePath: 'SSRF Test Book/book.epub',
        filename: 'book.epub',
        mimeType: 'application/epub+zip',
        sizeBytes: 100,
        mtimeMs: Date.now(),
        sha256: 'abc123',
        source: 'scan',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    setAudioIdentifySettings(ctx.deps.db, ctx.deps.config, {
      openaiBaseUrl: 'http://169.254.169.254/latest/meta-data',
    });

    await expect(
      alignBookEbook({
        db: ctx.deps.db,
        config: ctx.deps.config,
        bookId,
      })
    ).rejects.toThrow();
  });

  test('user-data-sync-catalog ignores unsafe openaiBaseUrl during serverConfig import', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    setAudioIdentifySettings(ctx.deps.db, ctx.deps.config, {
      openaiBaseUrl: 'https://api.openai.com/v1',
    });

    const snapshot = {
      format: 'audiobook-server-user-data' as const,
      version: 1 as const,
      exportedAt: new Date().toISOString(),
      sourceUser: { username: 'admin', role: 'admin' as const },
      categories: ['serverConfig'] as const,
      books: {},
      serverConfig: {
        appSettings: {},
        libraries: [],
        libraryConfigs: [],
        libraryOrganizerConfigs: [],
        ssoProviders: [],
        audioIdentifySettings: {
          provider: 'openai_compatible' as const,
          geminiModel: 'gemini-2.5-flash',
          openaiBaseUrl: 'http://169.254.169.254/v1',
          openaiModel: 'whisper-1',
          introSeconds: 60,
          outroSeconds: 30,
          autoFallbackInInbox: false,
          updatedAt: new Date(Date.now() + 60_000).toISOString(),
        },
      },
    };

    await importUserData(ctx.deps, admin.body.user.id, snapshot as never, {
      mode: 'overwrite',
      categories: ['serverConfig'],
    });

    const after = getAudioIdentifySettings(ctx.deps.db, ctx.deps.config);
    expect(after.openaiBaseUrl).toBe('https://api.openai.com/v1');
  });

  test('writeSyncBookEbookBytes stores synced ebooks in managed storage and never writes to host library folders', async () => {
    ctx = createTestContext();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();
    const bookId = generateId();
    const bookDir = join(ctx.audiobooksDir, 'Author', 'Sync Boundary Book');
    mkdirSync(bookDir, { recursive: true });

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        title: 'Sync Boundary Book',
        relativePath: 'Author/Sync Boundary Book',
        isSingleFile: false,
        durationSec: 120,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const written = await writeSyncBookEbookBytes(ctx.deps, bookId, createMinimalEpub(), {
      filename: 'Sync Boundary Book.epub',
    });
    expect(written).not.toBeNull();

    const row = ctx.deps.db.select().from(bookEbooks).where(eq(bookEbooks.bookId, bookId)).get();
    expect(row?.storageKind).toBe('managed');
    expect(row?.source).toBe('sync');
    expect(existsSync(join(bookDir, 'Sync Boundary Book.epub'))).toBe(false);
    expect(existsSync(join(ctx.deps.config.ebooksDir, row!.relativePath))).toBe(true);
  });

  test('book-history revert returns 409 when a conflicting mutation lock is held for the book', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();
    const bookId = generateId();
    const entryId = generateId();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        title: 'New Title',
        relativePath: 'Lock Book',
        isSingleFile: false,
        durationSec: 60,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(bookHistory)
      .values({
        id: entryId,
        bookId,
        action: 'edit',
        source: 'manual',
        actorUserId: admin.body.user.id,
        actorUsername: 'admin',
        summary: 'Edited title',
        changesJson: JSON.stringify([
          { field: 'title', before: 'Old Title', after: 'New Title', revertible: true },
        ]),
        createdAt: now,
      })
      .run();

    const lock = ctx.deps.batchJobs.tryAcquireSyncMutation({
      kind: 'cover_upload',
      bookId,
      libraryId: lib.id,
    });
    expect(lock.ok).toBe(true);
    try {
      const res = await ctx.app.request(`/api/books/${bookId}/history/${entryId}/revert`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields: ['title'] }),
      });
      expect(res.status).toBe(409);
    } finally {
      if (lock.ok) lock.release();
    }
  });

  test('startup-temp-sweep skips symlinked temp entries pointing outside library root', async () => {
    ctx = createTestContext();
    extraTempDir = mkdtempSync(join(tmpdir(), 'outside-target-'));
    const outsideFile = join(extraTempDir, 'important.txt');
    writeFileSync(outsideFile, 'do not delete');

    const symlinkTempPath = join(ctx.audiobooksDir, '.sidecar-tmp-symlink');
    symlinkSync(outsideFile, symlinkTempPath);

    const res = await sweepLibraryAndInboxTempsAsync(
      { config: ctx.deps.config, db: ctx.deps.db },
      { cutoffMs: Date.now() + 60_000 }
    );
    expect(res.removedLibraryTemp).toBe(0);
    expect(existsSync(outsideFile)).toBe(true);
    expect(existsSync(symlinkTempPath)).toBe(true);
  });

  test('COMPAT(android < 1.22.0) hides 0-track ebook-only books on /api/series/:id and /api/authors/:id', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();

    const seriesId = generateId();
    const authorId = generateId();
    const audioBookId = generateId();
    const ebookOnlyId = generateId();

    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Mixed Series',
        nameLower: 'mixed series',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Mixed Author',
        nameLower: 'mixed author',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: audioBookId,
          libraryId: lib.id,
          title: 'Audio Entry',
          relativePath: 'Audio Entry',
          isSingleFile: false,
          durationSec: 300,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: ebookOnlyId,
          libraryId: lib.id,
          title: 'Ebook Only Entry',
          relativePath: 'Ebook Only Entry',
          isSingleFile: false,
          durationSec: 0,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(tracks)
      .values({
        id: generateId(),
        bookId: audioBookId,
        trackIndex: 0,
        filename: '01.m4b',
        relativePath: 'Audio Entry/01.m4b',
        durationSec: 300,
        sizeBytes: 1024,
        mtimeMs: Date.now(),
        mimeType: 'audio/mp4',
        fingerprint: 'fp-audio-entry-1',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(bookSeries)
      .values([
        { bookId: audioBookId, seriesId, sequence: '1' },
        { bookId: ebookOnlyId, seriesId, sequence: '2' },
      ])
      .run();
    ctx.deps.db
      .insert(bookAuthors)
      .values([
        { bookId: audioBookId, authorId },
        { bookId: ebookOnlyId, authorId },
      ])
      .run();

    // Old Android APK (< 1.22.0) should only see the audio book
    const oldSeriesRes = await ctx.app.request(`/api/series/${seriesId}`, {
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'User-Agent': 'AudiobookServerAndroid/1.21.0',
      },
    });
    expect(oldSeriesRes.status).toBe(200);
    const oldSeriesBody = (await oldSeriesRes.json()) as { books: Array<{ id: string }> };
    expect(oldSeriesBody.books.map((b) => b.id)).toEqual([audioBookId]);

    const oldAuthorRes = await ctx.app.request(`/api/authors/${authorId}`, {
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'X-App-Version': '1.21.5',
      },
    });
    expect(oldAuthorRes.status).toBe(200);
    const oldAuthorBody = (await oldAuthorRes.json()) as { books: Array<{ id: string }> };
    expect(oldAuthorBody.books.map((b) => b.id)).toEqual([audioBookId]);

    // Modern Android APK (>= 1.22.0) and web should see both
    const newSeriesRes = await ctx.app.request(`/api/series/${seriesId}`, {
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'User-Agent': 'AudiobookServerAndroid/1.22.0',
      },
    });
    const newSeriesBody = (await newSeriesRes.json()) as { books: Array<{ id: string }> };
    expect(newSeriesBody.books.map((b) => b.id).sort()).toEqual([audioBookId, ebookOnlyId].sort());

    const newAuthorRes = await ctx.app.request(`/api/authors/${authorId}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    const newAuthorBody = (await newAuthorRes.json()) as { books: Array<{ id: string }> };
    expect(newAuthorBody.books.map((b) => b.id).sort()).toEqual([audioBookId, ebookOnlyId].sort());
  });

  test('writeSidecarChaptersAsync and writeSidecarLoudnessAsync persist cleanly without clobbering', async () => {
    extraTempDir = mkdtempSync(join(tmpdir(), 'sidecar-async-test-'));
    const sidecarPath = join(extraTempDir, 'metadata.json');
    writeFileSync(sidecarPath, JSON.stringify({ title: 'Keep Me' }));

    const chOk = await writeSidecarChaptersAsync(sidecarPath, [
      { title: 'Ch 1', startSec: 0, endSec: 60 },
    ]);
    expect(chOk).toBe(true);

    const loudOk = await writeSidecarLoudnessAsync(sidecarPath, {
      integratedLufs: -18.5,
      truePeakDb: -1.2,
      lra: 5.4,
      analyzedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(loudOk).toBe(true);

    const parsed = readSidecarMetadata(sidecarPath);
    expect(parsed?.title).toBe('Keep Me');
    expect(parsed?.chapters?.length).toBe(1);
    expect(parsed?.loudness?.integratedLufs).toBe(-18.5);
  });

  test('GET /api/collections/:id exposes overallPositionSec on multi-track shelf books', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();
    const bookId = generateId();
    const track1Id = generateId();
    const track2Id = generateId();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        title: 'Multi-Track Book',
        relativePath: 'Multi-Track Book',
        isSingleFile: false,
        durationSec: 300,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(tracks)
      .values([
        {
          id: track1Id,
          bookId,
          trackIndex: 0,
          filename: '01.mp3',
          relativePath: 'Multi-Track Book/01.mp3',
          durationSec: 120,
          sizeBytes: 1000,
          mtimeMs: Date.now(),
          mimeType: 'audio/mpeg',
          fingerprint: 'fp-mt-1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: track2Id,
          bookId,
          trackIndex: 1,
          filename: '02.mp3',
          relativePath: 'Multi-Track Book/02.mp3',
          durationSec: 180,
          sizeBytes: 1000,
          mtimeMs: Date.now(),
          mimeType: 'audio/mpeg',
          fingerprint: 'fp-mt-2',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(progress)
      .values({
        userId: admin.body.user.id,
        bookId,
        trackId: track2Id,
        positionSec: 30,
        isFinished: false,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    const createColRes = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Progress Shelf' }),
    });
    expect(createColRes.status).toBe(201);
    const created = (await createColRes.json()) as { collection: { id: string } };

    const addBooksRes = await ctx.app.request(`/api/collections/${created.collection.id}/books`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: [bookId] }),
    });
    expect(addBooksRes.status).toBe(200);

    const detailRes = await ctx.app.request(`/api/collections/${created.collection.id}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      collection: {
        books: Array<{
          id: string;
          progress: {
            trackId: string | null;
            positionSec: number;
            overallPositionSec: number;
          } | null;
        }>;
      };
    };
    const shelfBook = detail.collection.books.find((b) => b.id === bookId);
    expect(shelfBook?.progress?.positionSec).toBe(30);
    expect(shelfBook?.progress?.overallPositionSec).toBe(150);
  });
});
