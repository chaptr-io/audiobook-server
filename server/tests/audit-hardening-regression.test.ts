import { afterEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  archivedReadingProgress,
  bookEbooks,
  bookmarks,
  books,
  bookVersions,
  collectionBooks,
  collections,
  libraries,
  libraryFolders,
  playbackPositionHistory,
  progress,
  tracks,
} from '../src/db/schema';
import {
  formatMetadataProviderLabel,
  hasSeriesOrSequenceConfirmation,
  isCleanAudibleCandidateScore,
} from '../src/lib/auto-match-fallback';
import { assertSufficientDiskSpace } from '../src/lib/disk-space';
import {
  extractEbookMetadataFromFile,
  extractEbookMetadataFromFileAsync,
} from '../src/lib/ebook-metadata';
import { embedEpubMetadataFileAsync } from '../src/lib/epub-embed';
import { verifyIdToken } from '../src/lib/oidc';
import {
  writeFileAtomicAsync,
  writeSidecarCoverAsync,
  writeSidecarMetadataAsync,
} from '../src/lib/sidecar';
import { cleanupEmptyParentDirs, computePathSizeBytes } from '../src/services/recycle-bin/helpers';
import { isBatchJobKindPausable, parsePauseStateJson } from '../src/services/batch/pause-state';
import {
  dispatchRetryPayload,
  mergeRetryPayloads,
  pruneSucceededFromRetryPayload,
  type RetryableJobLauncher,
} from '../src/services/batch/retry-payload';
import { loadSmartEvalDataset } from '../src/services/smart-collections';
import { exportUserData, importUserData } from '../src/services/user-data-sync';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('server audit hardening regressions', () => {
  const contexts: TestContext[] = [];
  const extraTempDirs: string[] = [];

  afterEach(() => {
    while (contexts.length > 0) {
      contexts.pop()!.cleanup();
    }
    while (extraTempDirs.length > 0) {
      rmSync(extraTempDirs.pop()!, { recursive: true, force: true });
    }
  });

  function makeCtx(): TestContext {
    const ctx = createTestContext();
    contexts.push(ctx);
    return ctx;
  }

  test('align_ebook is wired into pause/resume and retry payload registries', () => {
    expect(isBatchJobKindPausable('align_ebook')).toBe(true);

    const parsed = parsePauseStateJson(
      JSON.stringify({
        kind: 'align_ebook',
        queue: [{ id: 'book-1', options: { mode: 'fast', model: 'tiny' } }],
      })
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.kind).toBe('align_ebook');

    const pruned = pruneSucceededFromRetryPayload(
      { kind: 'align_ebook', bookIds: ['b1', 'b2'], options: { mode: 'full' } },
      new Set(['b1'])
    );
    expect(pruned.kind === 'align_ebook' && pruned.bookIds).toEqual(['b2']);

    const merged = mergeRetryPayloads(
      { kind: 'align_ebook', bookIds: ['b1'], options: { mode: 'fast' } },
      { kind: 'align_ebook', bookIds: ['b1', 'b2'], options: { mode: 'fast' } }
    );
    expect(merged.kind === 'align_ebook' && merged.bookIds).toEqual(['b1', 'b2']);

    let launchedIds: string[] = [];
    const launcher = {
      startBatchAlignEbooks(bookIds: string[]) {
        launchedIds = bookIds;
        return { id: 'job-align-retry' };
      },
    } as unknown as RetryableJobLauncher;
    const ctx = makeCtx();
    dispatchRetryPayload(
      launcher,
      { kind: 'align_ebook', bookIds: ['b1', 'b2'], options: { mode: 'fast' } },
      { status: 'failed', results: [{ bookId: 'b1', status: 'succeeded' } as never] },
      { db: ctx.deps.db, config: ctx.deps.config }
    );
    expect(launchedIds).toEqual(['b2']);
  });

  test('archivedReadingProgress exports and imports via server-to-server sync', async () => {
    const src = makeCtx();
    const dst = makeCtx();
    const srcAdmin = await registerUser(src.app, 'syncadmin', 'Password123!');
    const dstAdmin = await registerUser(dst.app, 'syncadmin', 'Password123!');
    const now = new Date().toISOString();

    src.deps.db
      .insert(archivedReadingProgress)
      .values({
        id: crypto.randomUUID(),
        userId: srcAdmin.body.user.id,
        asin: 'B09TEST123',
        isbn: null,
        ebookSha256: 'abc123sha256',
        titleNorm: 'the archived ebook',
        authorNorm: 'jane author',
        relativePathNorm: 'jane author/the archived ebook/book.epub',
        cfi: 'epubcfi(/6/4!/4/2)',
        fraction: 0.42,
        chapterIndex: 3,
        chapterTitle: 'Chapter 4',
        chapterFraction: 0.5,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
        archivedAt: now,
      })
      .run();

    const snapshot = await exportUserData(src.deps, srcAdmin.body.user.id, {
      categories: ['archivedUserData'],
    });
    expect(snapshot.archivedUserData?.readingProgress).toHaveLength(1);
    expect(snapshot.archivedUserData?.readingProgress?.[0]?.ebookSha256).toBe('abc123sha256');

    const result = await importUserData(dst.deps, dstAdmin.body.user.id, snapshot, {
      mode: 'merge',
      categories: ['archivedUserData'],
    });
    expect(result.stats.archivedUserData.created).toBe(1);

    const imported = dst.deps.db
      .select()
      .from(archivedReadingProgress)
      .where(eq(archivedReadingProgress.userId, dstAdmin.body.user.id))
      .all();
    expect(imported).toHaveLength(1);
    expect(imported[0]?.cfi).toBe('epubcfi(/6/4!/4/2)');
    expect(imported[0]?.fraction).toBeCloseTo(0.42, 4);
  });

  test('audio streaming rejects tracks whose symlink target escapes the library root', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'streamadmin', 'Password123!');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

    const outsideDir = mkdtempSync(join(tmpdir(), 'abs-escape-stream-'));
    extraTempDirs.push(outsideDir);
    writeFileSync(join(outsideDir, 'secret.mp3'), 'OUTSIDE-SECRET');
    symlinkSync(join(outsideDir, 'secret.mp3'), join(ctx.audiobooksDir, 'escape.mp3'));

    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    const trackId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        relativePath: 'escape.mp3',
        title: 'Escaped Track',
        durationSec: 10,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: trackId,
        bookId,
        trackIndex: 0,
        filename: 'escape.mp3',
        relativePath: 'escape.mp3',
        mimeType: 'audio/mpeg',
        sizeBytes: 14,
        durationSec: 10,
        mtimeMs: Date.now(),
        fingerprint: 'fp-escape-stream',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request(`/api/tracks/${trackId}/stream`, { headers });
    expect(res.status).toBe(404);
  });

  test('verifyIdToken forwards networkOptions and blocks private-IP JWKS targets', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        iss: 'https://idp.example.com',
        aud: 'client-1',
        nonce: 'n1',
        sub: 'user-1',
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString('base64url');
    const fakeToken = `${header}.${payload}.sig`;

    let fetchCalled = false;
    await expect(
      verifyIdToken(
        {
          idToken: fakeToken,
          expectedIssuer: 'https://idp.example.com',
          expectedAudience: 'client-1',
          expectedNonce: 'n1',
          jwksUri: 'https://idp.example.com/.well-known/jwks.json',
        },
        async () => {
          fetchCalled = true;
          return new Response(JSON.stringify({ keys: [] }), { status: 200 });
        },
        {
          skipDnsLookup: false,
          dnsLookupFn: async () => ['127.0.0.1'],
        }
      )
    ).rejects.toThrow(/blocked|private|loopback|reserved/i);
    expect(fetchCalled).toBe(false);
  });

  test('batch metadata edit and cover upload return 409 when a conflicting sync lock is active', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'lockadmin', 'Password123!');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        relativePath: 'LockedBook',
        title: 'Locked Book',
        durationSec: 60,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const held = ctx.deps.batchJobs.tryAcquireSyncMutation({ kind: 'batch_delete' });
    expect(held.ok).toBe(true);
    try {
      const metaRes = await ctx.app.request('/api/books/batch/metadata', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ bookIds: [bookId], fields: { title: 'Updated' } }),
      });
      expect(metaRes.status).toBe(409);

      const coverRes = await ctx.app.request(`/api/books/${bookId}/cover`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'image/png',
        },
        body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      });
      expect(coverRes.status).toBe(409);
    } finally {
      if (held.ok) held.release();
    }
  });

  test('legacy Android (< 1.22.0) omits 0-track ebook-only books on books and collection endpoints', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'compatadmin', 'Password123!');
    const baseHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const now = new Date().toISOString();

    const audioBookId = crypto.randomUUID();
    const ebookOnlyId = crypto.randomUUID();
    mkdirSync(join(ctx.audiobooksDir, 'AudioBook'), { recursive: true });
    mkdirSync(join(ctx.audiobooksDir, 'EbookOnly'), { recursive: true });

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: audioBookId,
          libraryId: lib.id,
          relativePath: 'AudioBook',
          title: 'Audio Book',
          durationSec: 600,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: ebookOnlyId,
          libraryId: lib.id,
          relativePath: 'EbookOnly/book.epub',
          title: 'Ebook Only',
          durationSec: 0,
          isSingleFile: true,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: crypto.randomUUID(),
        bookId: audioBookId,
        trackIndex: 0,
        filename: '01.mp3',
        relativePath: 'AudioBook/01.mp3',
        mimeType: 'audio/mpeg',
        sizeBytes: 100,
        durationSec: 600,
        mtimeMs: Date.now(),
        fingerprint: 'fp-compat-audio',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(bookEbooks)
      .values({
        id: `ebk-${ebookOnlyId}`,
        bookId: ebookOnlyId,
        isPrimary: true,
        storageKind: 'library',
        relativePath: 'EbookOnly/book.epub',
        filename: 'book.epub',
        mimeType: 'application/epub+zip',
        sizeBytes: 100,
        mtimeMs: Date.now(),
        sha256: 'sha-compat-ebook',
        source: 'scan',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const colId = crypto.randomUUID();
    ctx.deps.db
      .insert(collections)
      .values({
        id: colId,
        userId: admin.body.user.id,
        name: 'Mixed Shelf',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(collectionBooks)
      .values([
        { collectionId: colId, bookId: audioBookId, sortOrder: 0, addedAt: now },
        { collectionId: colId, bookId: ebookOnlyId, sortOrder: 1, addedAt: now },
      ])
      .run();

    // Legacy Android 1.21.5 gets audio-only books
    const legacyBooksRes = await ctx.app.request('/api/books', {
      headers: { ...baseHeaders, 'X-App-Version': '1.21.5' },
    });
    expect(legacyBooksRes.status).toBe(200);
    const legacyBooks = (await legacyBooksRes.json()) as { items: Array<{ id: string }> };
    expect(legacyBooks.items.map((b) => b.id)).toEqual([audioBookId]);

    const legacyColRes = await ctx.app.request(`/api/collections/${colId}`, {
      headers: { ...baseHeaders, 'X-App-Version': '1.21.5' },
    });
    expect(legacyColRes.status).toBe(200);
    const legacyCol = (await legacyColRes.json()) as {
      collection: { books: Array<{ id: string }> };
    };
    expect(legacyCol.collection.books.map((b) => b.id)).toEqual([audioBookId]);

    // Current Android 1.22.0 sees both books
    const modernBooksRes = await ctx.app.request('/api/books', {
      headers: { ...baseHeaders, 'X-App-Version': '1.22.0' },
    });
    expect(modernBooksRes.status).toBe(200);
    const modernBooks = (await modernBooksRes.json()) as { items: Array<{ id: string }> };
    expect(modernBooks.items.map((b) => b.id).sort()).toEqual([audioBookId, ebookOnlyId].sort());
  });

  test('smart-collection catalog cache reflects fresh per-user progress and invalidates on library revision', async () => {
    const ctx = makeCtx();
    const user1 = await registerUser(ctx.app, 'smartu1', 'Password123!');
    const user2 = await registerUser(ctx.app, 'smartu2', 'Password123!');
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        relativePath: 'SmartBook',
        title: 'Original Title',
        durationSec: 120,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const auth1 = {
      userId: user1.body.user.id,
      sessionId: 's1',
      username: 'smartu1',
      role: 'admin' as const,
      permissions: {
        canAccessAllLibraries: true,
        allowedLibraryIds: [] as string[],
        canDownload: true,
        canAccessExplicit: true,
      },
    };
    const auth2 = { ...auth1, userId: user2.body.user.id, sessionId: 's2', username: 'smartu2' };

    const first = loadSmartEvalDataset(ctx.deps, auth1);
    expect(first[0]?.status).toBe('unread');

    // Update user1 progress WITHOUT bumping library revision — user1 sees finished, user2 still sees unread
    ctx.deps.db
      .insert(progress)
      .values({
        userId: auth1.userId,
        bookId,
        trackId: null,
        positionSec: 120,
        isFinished: true,
        finishedAt: now,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    expect(loadSmartEvalDataset(ctx.deps, auth1)[0]?.status).toBe('finished');
    expect(loadSmartEvalDataset(ctx.deps, auth2)[0]?.status).toBe('unread');

    // Update book title and bump library revision — cache refreshes
    ctx.deps.db.update(books).set({ title: 'Renamed Title' }).where(eq(books.id, bookId)).run();
    ctx.deps.events.emitLibraryUpdated('book_updated');
    expect(loadSmartEvalDataset(ctx.deps, auth1)[0]?.title).toBe('Renamed Title');
  });

  test('writeFileAtomicAsync and writeSidecarMetadataAsync write and merge sidecars without blocking', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'abs-async-sidecar-'));
    extraTempDirs.push(dir);
    const metaPath = join(dir, 'metadata.json');

    await writeFileAtomicAsync(metaPath, JSON.stringify({ customField: 'preserved' }), {
      allowCreateDir: true,
    });
    const ok = await writeSidecarMetadataAsync(metaPath, {
      title: 'Async Book',
      subtitle: null,
      author: 'Async Author',
      narrator: null,
      series: 'Async Series',
      seriesIndex: '2',
      publisher: null,
      description: null,
      publishedYear: 2025,
      publishedDate: '2025-01-01',
      genres: ['Sci-Fi'],
      tags: [],
      language: 'English',
      asin: null,
      isbn: null,
      explicit: false,
      abridged: false,
    });
    expect(ok).toBe(true);
    const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
    expect(parsed.customField).toBe('preserved');
    expect(parsed.title).toBe('Async Book');
    expect(parsed.series).toEqual(['Async Series #2']);
  });

  test('assertSufficientDiskSpace passes for small needs and rejects impossible multi-exabyte needs', async () => {
    await expect(
      assertSufficientDiskSpace(tmpdir(), 1024, 'temporary staging (/tmp)')
    ).resolves.toBeUndefined();
    await expect(
      assertSufficientDiskSpace(tmpdir(), 1024 ** 5, 'temporary staging (/tmp)')
    ).rejects.toThrow(/Insufficient disk space/);
  });

  test('extractEbookMetadataFromFile reads large PDF metadata via head+tail window', () => {
    const dir = mkdtempSync(join(tmpdir(), 'abs-large-pdf-'));
    extraTempDirs.push(dir);
    const pdfPath = join(dir, 'large.pdf');
    const head = Buffer.from('%PDF-1.7\n');
    const middle = Buffer.alloc(600 * 1024, 0x20); // > 512 KiB triggers head+tail read
    const tail = Buffer.from(
      '\n1 0 obj\n<< /Title (Head Tail PDF) /Author (Ada Lovelace) >>\nendobj\n%%EOF\n'
    );
    writeFileSync(pdfPath, Buffer.concat([head, middle, tail]));

    const parsed = extractEbookMetadataFromFile(pdfPath);
    expect(parsed?.title).toBe('Head Tail PDF');
    expect(parsed?.authors).toEqual(['Ada Lovelace']);
  });

  test('auto-match-fallback helpers score clean candidates and format provider labels consistently', () => {
    expect(
      isCleanAudibleCandidateScore(
        {
          disqualified: false,
          sequenceStatus: 'match',
          confidencePercent: 85,
          narratorScore: 0.9,
          durationScore: 0.9,
        },
        80
      )
    ).toBe(true);
    expect(
      isCleanAudibleCandidateScore(
        {
          disqualified: false,
          sequenceStatus: 'match',
          confidencePercent: 85,
          narratorScore: 0.2,
          durationScore: 0.9,
        },
        80
      )
    ).toBe(false);
    expect(hasSeriesOrSequenceConfirmation({ sequenceStatus: 'neutral', seriesScore: 0.75 })).toBe(
      true
    );
    expect(formatMetadataProviderLabel('itunes')).toBe('iTunes');
    expect(formatMetadataProviderLabel('itunes', { itunesLabel: 'Apple Books' })).toBe(
      'Apple Books'
    );
  });

  test('writeSidecarCoverAsync writes cover and removes stale alternate extensions without blocking', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sidecar-cover-async-'));
    try {
      const bookDir = join(dir, 'Author', 'Book');
      mkdirSync(bookDir, { recursive: true });
      writeFileSync(join(bookDir, 'cover.png'), new Uint8Array([1, 2, 3]));
      writeFileSync(join(bookDir, 'cover.jpeg'), new Uint8Array([4, 5, 6]));

      const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
      const written = await writeSidecarCoverAsync(dir, 'Author/Book', '.jpg', jpgBytes);
      expect(written).toBe(join(bookDir, 'cover.jpg'));
      expect(existsSync(join(bookDir, 'cover.jpg'))).toBe(true);
      expect(existsSync(join(bookDir, 'cover.png'))).toBe(false);
      expect(existsSync(join(bookDir, 'cover.jpeg'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('async recycle-bin helpers compute recursive size and prune empty parent dirs', async () => {
    const root = mkdtempSync(join(tmpdir(), 'recycle-helpers-async-'));
    try {
      const nested = join(root, 'a', 'b', 'c');
      mkdirSync(nested, { recursive: true });
      writeFileSync(join(nested, 'file.bin'), new Uint8Array(1234));
      expect(await computePathSizeBytes(join(root, 'a'))).toBe(1234);

      rmSync(join(nested, 'file.bin'));
      await cleanupEmptyParentDirs(nested, root);
      expect(existsSync(join(root, 'a'))).toBe(false);
      expect(existsSync(root)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('removed legacy synchronous batch/inbox/audio-identify endpoints return 404', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'syncgoneadmin', 'Password123!');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const fakeBookId = crypto.randomUUID();
    for (const [path, body] of [
      ['/api/books/batch/delete', { bookIds: [fakeBookId] }],
      ['/api/inbox/split', { sourceRelativePath: 'A', trackRelativePaths: ['A/1.mp3', 'A/2.mp3'] }],
      ['/api/inbox/identify-audio', { trackRelativePaths: ['book.m4b'] }],
      [`/api/books/${fakeBookId}/identify-audio`, {}],
    ] as const) {
      const res = await ctx.app.request(path, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(404);
    }
  });

  test('download-check and ABS library items handle 0-track ebook-only books cleanly', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'ebookcompatadmin', 'Password123!');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const now = new Date().toISOString();
    const ebookOnlyId = crypto.randomUUID();

    ctx.deps.db
      .insert(books)
      .values({
        id: ebookOnlyId,
        libraryId: lib.id,
        relativePath: 'EbookOnly/book.epub',
        title: 'Ebook Only Compat',
        durationSec: 0,
        isSingleFile: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(bookEbooks)
      .values({
        id: `ebk-${ebookOnlyId}`,
        bookId: ebookOnlyId,
        isPrimary: true,
        storageKind: 'library',
        relativePath: 'EbookOnly/book.epub',
        filename: 'book.epub',
        mimeType: 'application/epub+zip',
        sizeBytes: 512,
        mtimeMs: Date.now(),
        sha256: 'sha-ebook-compat',
        source: 'scan',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const dlCheckRes = await ctx.app.request('/api/books/download-check', {
      method: 'POST',
      headers,
      body: JSON.stringify({ bookIds: [ebookOnlyId] }),
    });
    expect(dlCheckRes.status).toBe(200);
    const dlCheckBody = (await dlCheckRes.json()) as {
      items: Record<string, { status: string; tracks: unknown[] }>;
    };
    expect(dlCheckBody.items[ebookOnlyId]?.status).toBe('ok');
    expect(dlCheckBody.items[ebookOnlyId]?.tracks).toEqual([]);

    const absLoginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ebookcompatadmin', password: 'Password123!' }),
    });
    expect(absLoginRes.status).toBe(200);
    const absLogin = (await absLoginRes.json()) as { user: { token: string } };
    const absRes = await ctx.app.request(`/abs/api/libraries/${lib.id}/items`, {
      headers: { Authorization: `Bearer ${absLogin.user.token}` },
    });
    expect(absRes.status).toBe(200);
    const absBody = (await absRes.json()) as {
      results: Array<{
        id: string;
        media: { numAudioFiles?: number; ebookFormat?: string | null };
      }>;
    };
    const item = absBody.results.find((r) => r.id === ebookOnlyId);
    expect(item).toBeDefined();
    expect(item?.media.numAudioFiles).toBe(0);
    expect(item?.media.ebookFormat).toBe('epub');
  });

  test('embedEpubMetadataFileAsync and extractEbookMetadataFromFileAsync round-trip EPUB off the main thread', async () => {
    const { strToU8, zipSync } = await import('fflate');
    const dir = mkdtempSync(join(tmpdir(), 'epub-async-'));
    try {
      const epubPath = join(dir, 'sample.epub');
      const initialOpf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Initial Title</dc:title>
    <dc:creator>Old Author</dc:creator>
  </metadata>
  <manifest></manifest>
  <spine></spine>
</package>`;
      const initialBytes = zipSync({
        mimetype: [strToU8('application/epub+zip'), { level: 0 }],
        'META-INF/container.xml': strToU8(
          `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
        ),
        'OEBPS/content.opf': strToU8(initialOpf),
      });
      writeFileSync(epubPath, initialBytes);

      const embedded = await embedEpubMetadataFileAsync(epubPath, {
        title: 'Async Updated Title',
        authors: ['Ada Lovelace'],
        series: 'Analytical',
        seriesIndex: '2',
      });
      expect(embedded.sizeBytes).toBeGreaterThan(0);

      const extracted = await extractEbookMetadataFromFileAsync(epubPath);
      expect(extracted?.title).toBe('Async Updated Title');
      expect(extracted?.authors).toEqual(['Ada Lovelace']);
      expect(extracted?.series).toBe('Analytical');
      expect(extracted?.seriesIndex).toBe('2');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('DELETE /api/books/:id/files updates bookmarks.timeSec and resets playbackPositionHistory.positionSec on fallback reassignment', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'filedeladmin', 'Password123!');
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const folder = ctx.deps.db.select().from(libraryFolders).all()[0]!;
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const t0Id = crypto.randomUUID();
    const t1Id = crypto.randomUUID();
    const t2Id = crypto.randomUUID();

    const bookDir = join(folder.fullPath, 'FallbackBook');
    mkdirSync(bookDir, { recursive: true });
    writeFileSync(join(bookDir, '01.mp3'), Buffer.from('a'));
    writeFileSync(join(bookDir, '02.mp3'), Buffer.from('b'));
    writeFileSync(join(bookDir, '03.mp3'), Buffer.from('c'));

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        relativePath: 'FallbackBook',
        title: 'Fallback Book',
        durationSec: 450,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(bookVersions)
      .values({
        id: versionId,
        bookId,
        label: 'MP3',
        format: 'mp3',
        isPrimary: true,
        trackCount: 3,
        totalSizeBytes: 3,
        durationSec: 450,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(tracks)
      .values([
        {
          id: t0Id,
          bookId,
          versionId,
          folderId: folder.id,
          relativePath: 'FallbackBook/01.mp3',
          filename: '01.mp3',
          trackIndex: 0,
          durationSec: 120,
          sizeBytes: 1,
          mtimeMs: 1,
          fingerprint: 'fp-fb-0',
          mimeType: 'audio/mpeg',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: t1Id,
          bookId,
          versionId,
          folderId: folder.id,
          relativePath: 'FallbackBook/02.mp3',
          filename: '02.mp3',
          trackIndex: 1,
          durationSec: 150,
          sizeBytes: 1,
          mtimeMs: 1,
          fingerprint: 'fp-fb-1',
          mimeType: 'audio/mpeg',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: t2Id,
          bookId,
          versionId,
          folderId: folder.id,
          relativePath: 'FallbackBook/03.mp3',
          filename: '03.mp3',
          trackIndex: 2,
          durationSec: 180,
          sizeBytes: 1,
          mtimeMs: 1,
          fingerprint: 'fp-fb-2',
          mimeType: 'audio/mpeg',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const bmId = crypto.randomUUID();
    ctx.deps.db
      .insert(bookmarks)
      .values({
        id: bmId,
        userId: admin.body.user.id,
        bookId,
        trackId: t1Id,
        positionSec: 80,
        timeSec: 200,
        title: 'Mid Track 2',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const histId = crypto.randomUUID();
    ctx.deps.db
      .insert(playbackPositionHistory)
      .values({
        id: histId,
        userId: admin.body.user.id,
        bookId,
        trackId: t1Id,
        positionSec: 140,
        reason: 'pause',
        createdAt: now,
      })
      .run();

    const delRes = await ctx.app.request(
      `/api/books/${bookId}/files?path=${encodeURIComponent('FallbackBook/02.mp3')}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(delRes.status).toBe(200);

    const updatedBm = ctx.deps.db.select().from(bookmarks).where(eq(bookmarks.id, bmId)).get();
    expect(updatedBm?.trackId).toBe(t2Id);
    expect(updatedBm?.positionSec).toBe(0);
    // Remaining track before t2Id is t0Id (120s)
    expect(updatedBm?.timeSec).toBe(120);

    const updatedHist = ctx.deps.db
      .select()
      .from(playbackPositionHistory)
      .where(eq(playbackPositionHistory.id, histId))
      .get();
    expect(updatedHist?.trackId).toBe(t2Id);
    expect(updatedHist?.positionSec).toBe(0);
  });

  test('POST /api/books/batch/download includes non-primary active version and releases download slots on abort', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'zipadmin', 'Password123!');
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const folder = ctx.deps.db.select().from(libraryFolders).all()[0]!;
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    const nonPrimaryVersionId = crypto.randomUUID();
    const trackId = crypto.randomUUID();

    const bookDir = join(folder.fullPath, 'NonPrimaryZipBook');
    mkdirSync(bookDir, { recursive: true });
    writeFileSync(join(bookDir, 'audio.m4b'), Buffer.from('audio-bytes'));

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        relativePath: 'NonPrimaryZipBook',
        title: 'Non-Primary Zip Book',
        durationSec: 60,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(bookVersions)
      .values({
        id: nonPrimaryVersionId,
        bookId,
        label: 'M4B',
        format: 'm4b',
        isPrimary: false,
        trackCount: 1,
        totalSizeBytes: 11,
        durationSec: 60,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: trackId,
        bookId,
        versionId: nonPrimaryVersionId,
        folderId: folder.id,
        relativePath: 'NonPrimaryZipBook/audio.m4b',
        filename: 'audio.m4b',
        trackIndex: 0,
        durationSec: 60,
        sizeBytes: 11,
        mtimeMs: 1,
        fingerprint: 'fp-zip-np',
        mimeType: 'audio/mp4',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Abort 3 requests without consuming the stream body — slots must release so the 4th still succeeds (cap is 2 per user)
    for (let i = 0; i < 3; i++) {
      const ac = new AbortController();
      const abortedRes = await ctx.app.request('/api/books/batch/download', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ bookIds: [bookId] }),
        signal: ac.signal,
      });
      expect(abortedRes.status).toBe(200);
      ac.abort();
    }

    const okRes = await ctx.app.request('/api/books/batch/download', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: [bookId] }),
    });
    expect(okRes.status).toBe(200);
    const bytes = new Uint8Array(await okRes.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(22);
  });
});
