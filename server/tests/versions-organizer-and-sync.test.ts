import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  books,
  bookVersions,
  chapters,
  libraries,
  libraryFolders,
  progress,
  tracks,
} from '../src/db/schema';
import { buildAttachmentDisposition } from '../src/lib/range';
import { mergeAuthorGroup } from '../src/services/merge-entities';
import { executeSingleBookMove, planOrganization } from '../src/services/organizer';
import { loadBookRelationsMap } from '../src/services/relations';
import { buildLibraryStats } from '../src/services/stats/library-stats';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

let ctx: TestContext | null = null;

afterEach(() => {
  ctx?.cleanup();
  ctx = null;
});

describe('book versions, organizer multi-version moves, and sync timestamps', () => {
  it('buildAttachmentDisposition safely encodes Unicode filenames without throwing in Bun Response (Finding #3)', () => {
    const names = [
      'Book — Part 1: "The Hero’s Journey" (日本語).m4b',
      'Кириллица – Chapter 01….mp3',
      'Line\r\nBreak\\Quote".zip',
    ];
    for (const name of names) {
      const header = buildAttachmentDisposition(name);
      expect(header).toContain("filename*=UTF-8''");
      // Must never throw ByteString validation error in WHATWG Fetch Headers/Response
      const res = new Response('ok', {
        status: 200,
        headers: { 'Content-Disposition': header },
      });
      expect(res.headers.get('content-disposition')).toBe(header);
    }
  });

  it('accepts backfilled ver-<uuid> book version IDs across version, detail, and progress routes (Finding #2)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookPath = join(ctx.audiobooksDir, 'Author A', 'Backfilled Book', '01.mp3');
    await createMp3Fixture(bookPath, { durationSec: 2, frequency: 440, title: 'Ch 1' });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });

    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string }>;
    };
    const bookId = listJson.items[0]!.id;
    const verId = `ver-${bookId}`;
    const now = new Date().toISOString();

    ctx.deps.db
      .insert(bookVersions)
      .values({
        id: verId,
        bookId,
        label: 'MP3 · Original',
        format: 'mp3',
        codec: 'mp3',
        bitrate: 64000,
        mono: false,
        isPrimary: true,
        storageSubdir: null,
        trackCount: 1,
        totalSizeBytes: 1000,
        durationSec: 2,
        sourceVersionId: null,
        createdFrom: 'scan',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.update(tracks).set({ versionId: verId }).where(eq(tracks.bookId, bookId)).run();

    const detailRes = await ctx.app.request(`/api/books/${bookId}?versionId=${verId}`, { headers });
    expect(detailRes.status).toBe(200);

    const convertInfoRes = await ctx.app.request(
      `/api/books/${bookId}/convert-info?versionId=${verId}`,
      { headers }
    );
    expect(convertInfoRes.status).toBe(200);

    const progressRes = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        preferredVersionId: verId,
        positionSec: 1,
        isFinished: false,
      }),
    });
    expect(progressRes.status).toBe(200);
  });

  it('scanner attaches replaced tracks to existing primary book_versions row and refreshes download-check (Finding #5)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Author Replace', 'Book Replace');
    const track1 = join(bookDir, '01.mp3');
    await createMp3Fixture(track1, { durationSec: 2, frequency: 440, title: 'Track 1' });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });

    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string }>;
    };
    const bookId = listJson.items[0]!.id;

    // Trigger lazy primary book_versions creation via GET /books/:id
    const firstDetail = await ctx.app.request(`/api/books/${bookId}`, { headers });
    expect(firstDetail.status).toBe(200);
    const primaryVersionBefore = ctx.deps.db
      .select()
      .from(bookVersions)
      .where(eq(bookVersions.bookId, bookId))
      .get();
    expect(primaryVersionBefore).toBeTruthy();

    // Replace track on disk with a brand-new file and scan
    rmSync(track1);
    const track2 = join(bookDir, '02-replaced.mp3');
    await createMp3Fixture(track2, { durationSec: 4, frequency: 520, title: 'Track 2' });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });

    // Before opening GET /books/:id, download-check must see the new track (not missing)
    const checkRes = await ctx.app.request('/api/books/download-check', {
      method: 'POST',
      headers,
      body: JSON.stringify({ bookIds: [bookId] }),
    });
    expect(checkRes.status).toBe(200);
    const checkJson = (await checkRes.json()) as {
      items: Record<string, { status: string; tracks: Array<{ id: string }> }>;
    };
    expect(checkJson.items[bookId]?.status).toBe('ok');
    expect(checkJson.items[bookId]?.tracks.length).toBe(1);

    const activeTracks = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, bookId))
      .all()
      .filter((t) => t.missingAt === null);
    expect(activeTracks).toHaveLength(1);
    expect(activeTracks[0]!.versionId).toBe(primaryVersionBefore!.id);

    const primaryVersionAfter = ctx.deps.db
      .select()
      .from(bookVersions)
      .where(eq(bookVersions.id, primaryVersionBefore!.id))
      .get();
    expect(primaryVersionAfter?.durationSec).toBeGreaterThan(3);
  });

  it('organizer moves standalone single-file alternate versions into destination folder (Finding #7)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const standalonePath = join(ctx.audiobooksDir, 'SoloBook.mp3');
    await createMp3Fixture(standalonePath, {
      durationSec: 2,
      frequency: 440,
      title: 'Solo Book',
      artist: 'Solo Author',
    });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });

    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string }>;
    };
    const bookId = listJson.items[0]!.id;
    await ctx.app.request(`/api/books/${bookId}`, { headers });

    const bookRow = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    const libFolder = ctx.deps.db
      .select()
      .from(libraryFolders)
      .where(eq(libraryFolders.libraryId, bookRow.libraryId!))
      .get()!;
    const altVersionId = crypto.randomUUID();
    const altSubdir = `.versions/${bookId}/${altVersionId}`;
    const altFileAbs = join(libFolder.fullPath, altSubdir, 'alt.mp3');
    mkdirSync(join(libFolder.fullPath, altSubdir), { recursive: true });
    await createMp3Fixture(altFileAbs, { durationSec: 2, frequency: 660, title: 'Alt' });
    const now = new Date().toISOString();

    ctx.deps.db
      .insert(bookVersions)
      .values({
        id: altVersionId,
        bookId,
        label: 'Opus · 64k',
        format: 'mp3',
        codec: 'mp3',
        bitrate: 64000,
        mono: false,
        isPrimary: false,
        storageSubdir: altSubdir,
        trackCount: 1,
        totalSizeBytes: 500,
        durationSec: 2,
        sourceVersionId: null,
        createdFrom: 'convert',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: crypto.randomUUID(),
        bookId,
        versionId: altVersionId,
        folderId: libFolder.id,
        relativePath: `${altSubdir}/alt.mp3`,
        filename: 'alt.mp3',
        title: 'Alt',
        trackIndex: 0,
        durationSec: 2,
        sizeBytes: 500,
        mtimeMs: Date.now(),
        fingerprint: 'alt-fp-1',
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 64000,
        sampleRate: 44100,
        channels: 1,
        missingAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const plan = await planOrganization(
      { db: ctx.deps.db, config: ctx.deps.config, embedder: ctx.deps.embedder },
      { scope: 'books', bookIds: [bookId] }
    );
    expect(plan.plan.items).toHaveLength(1);
    const moveRes = await executeSingleBookMove({
      db: ctx.deps.db,
      sqlite: ctx.deps.sqlite,
      embedder: ctx.deps.embedder,
      item: plan.plan.items[0]!,
      cleanEmptyFolders: true,
      srcHasNestedOtherBooks: false,
    });
    expect(moveRes.status).toBe('succeeded');

    const updatedBook = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    const updatedAlt = ctx.deps.db
      .select()
      .from(bookVersions)
      .where(eq(bookVersions.id, altVersionId))
      .get()!;
    expect(updatedAlt.storageSubdir).toBe(`${updatedBook.relativePath}/.versions/${altVersionId}`);
    expect(existsSync(join(libFolder.fullPath, updatedAlt.storageSubdir!, 'alt.mp3'))).toBe(true);
    const updatedAltTrack = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.versionId, altVersionId))
      .get()!;
    expect(updatedAltTrack.relativePath).toBe(
      `${updatedBook.relativePath}/.versions/${altVersionId}/alt.mp3`
    );
  });

  it('stamps metadataUpdatedAt on batch metadata edit and manual-match clear for Smart Merge (Finding #8)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const p = join(ctx.audiobooksDir, 'Author Sync', 'Book Sync', '01.mp3');
    await createMp3Fixture(p, { durationSec: 2, frequency: 440, title: 'Sync Book' });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });

    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string }>;
    };
    const bookId = listJson.items[0]!.id;

    // Clear metadataUpdatedAt to verify batch metadata edit stamps it
    ctx.deps.db.update(books).set({ metadataUpdatedAt: null }).where(eq(books.id, bookId)).run();
    const editRes = await ctx.app.request('/api/books/batch/metadata', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ bookIds: [bookId], fields: { publisher: 'Test Pub' } }),
    });
    expect(editRes.status).toBe(200);
    const afterEdit = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    expect(afterEdit.metadataUpdatedAt).toBeTruthy();

    // Mark then clear manual match -> clear must also stamp metadataUpdatedAt
    await ctx.app.request('/api/books/batch/manual-match', {
      method: 'POST',
      headers,
      body: JSON.stringify({ bookIds: [bookId], action: 'mark' }),
    });
    ctx.deps.db.update(books).set({ metadataUpdatedAt: null }).where(eq(books.id, bookId)).run();
    const clearRes = await ctx.app.request('/api/books/batch/manual-match', {
      method: 'POST',
      headers,
      body: JSON.stringify({ bookIds: [bookId], action: 'clear' }),
    });
    expect(clearRes.status).toBe(200);
    const afterClear = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    expect(afterClear.matchedAt).toBeNull();
    expect(afterClear.metadataUpdatedAt).toBeTruthy();
  });

  it('ABS maps multi-track chapters with cumulative offsets, emits progress events, and shares login lockout (Finding #13 & S1)', async () => {
    ctx = createTestContext({ TRUST_PROXY: 'true' });
    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Multi Track Author', 'Multi Track Book');
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 10,
      frequency: 440,
      title: 'T1',
    });
    await createMp3Fixture(join(bookDir, '02.mp3'), {
      durationSec: 12,
      frequency: 480,
      title: 'T2',
    });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });

    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string }>;
    };
    const bookId = listJson.items[0]!.id;
    const bookTracks = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, bookId))
      .all()
      .sort((a, b) => a.trackIndex - b.trackIndex);
    expect(bookTracks).toHaveLength(2);

    // Insert track-local chapters (both tracks start at chapterIndex 0, startSec 0)
    ctx.deps.db.delete(chapters).where(eq(chapters.bookId, bookId)).run();
    ctx.deps.db
      .insert(chapters)
      .values([
        {
          id: crypto.randomUUID(),
          bookId,
          trackId: bookTracks[0]!.id,
          chapterIndex: 0,
          title: 'Part 1',
          startSec: 0,
          endSec: bookTracks[0]!.durationSec,
        },
        {
          id: crypto.randomUUID(),
          bookId,
          trackId: bookTracks[1]!.id,
          chapterIndex: 0,
          title: 'Part 2',
          startSec: 0,
          endSec: bookTracks[1]!.durationSec,
        },
      ])
      .run();

    // Sign into ABS
    const absLoginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'password1234' }),
    });
    expect(absLoginRes.status).toBe(200);
    const absLogin = (await absLoginRes.json()) as { user: { token: string } };
    const absHeaders = {
      Authorization: `Bearer ${absLogin.user.token}`,
      'Content-Type': 'application/json',
    };

    const itemRes = await ctx.app.request(`/abs/api/items/${bookId}?expanded=1`, {
      headers: absHeaders,
    });
    expect(itemRes.status).toBe(200);
    const itemJson = (await itemRes.json()) as {
      media: { chapters: Array<{ title: string; start: number; end: number }> };
    };
    expect(itemJson.media.chapters).toHaveLength(2);
    expect(itemJson.media.chapters[0]!.title).toBe('Part 1');
    expect(itemJson.media.chapters[0]!.start).toBe(0);
    expect(itemJson.media.chapters[1]!.title).toBe('Part 2');
    expect(itemJson.media.chapters[1]!.start).toBeCloseTo(bookTracks[0]!.durationSec, 1);

    // ABS progress update emits progress SSE event, leaves playbackRate null, and sets creditDuration on finish
    let sawProgressEvent = false;
    const unsub = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'progress' && ev.progress.bookId === bookId) sawProgressEvent = true;
    });
    try {
      const progRes = await ctx.app.request(`/abs/api/me/progress/${bookId}`, {
        method: 'PATCH',
        headers: absHeaders,
        body: JSON.stringify({ currentTime: 5, isFinished: true }),
      });
      expect(progRes.status).toBe(200);
    } finally {
      unsub();
    }
    expect(sawProgressEvent).toBe(true);
    const progRow = ctx.deps.db.select().from(progress).where(eq(progress.bookId, bookId)).get()!;
    expect(progRow.playbackRate).toBeNull();
    expect(progRow.creditDuration).toBe(true);

    // Shared per-account lockout across /api/auth/login and /abs/login (Finding S1).
    // Rotate X-Forwarded-For across failed attempts so per-IP rate limiting is never tripped
    // and we verify the shared username lockout tracker in both directions.
    await registerUser(ctx.app, 'lock_from_native', 'password1234');
    await registerUser(ctx.app, 'lock_from_abs', 'password1234');

    // Direction 1: 20 failed logins on /api/auth/login lock out /abs/login with 429 + Retry-After
    for (let i = 0; i < 20; i += 1) {
      const failRes = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.100.${i + 1}`,
        },
        body: JSON.stringify({
          username: 'lock_from_native',
          password: 'wrong-password-123',
          setCookies: false,
        }),
      });
      expect(failRes.status).toBe(401);
    }

    const lockedOnAbs = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.10',
      },
      body: JSON.stringify({ username: 'lock_from_native', password: 'password1234' }),
    });
    expect(lockedOnAbs.status).toBe(429);
    expect(Number(lockedOnAbs.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    const lockedOnAbsBody = (await lockedOnAbs.json()) as { error: string };
    expect(lockedOnAbsBody.error).toContain('Too many failed login attempts for this account');

    // Direction 2: 20 failed logins on /abs/login lock out /api/auth/login with 429 + Retry-After
    for (let i = 0; i < 20; i += 1) {
      const failRes = await ctx.app.request('/abs/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.101.${i + 1}`,
        },
        body: JSON.stringify({
          username: 'lock_from_abs',
          password: 'wrong-password-123',
        }),
      });
      expect(failRes.status).toBe(401);
    }

    const lockedOnNative = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.20',
      },
      body: JSON.stringify({
        username: 'lock_from_abs',
        password: 'password1234',
        setCookies: false,
      }),
    });
    expect(lockedOnNative.status).toBe(429);
    expect(Number(lockedOnNative.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    const lockedOnNativeBody = (await lockedOnNative.json()) as { error: string };
    expect(lockedOnNativeBody.error).toContain('Too many failed login attempts for this account');

    // Control: an unlocked account from the same fresh IP still logs in cleanly (confirms account-level lockout)
    const controlLogin = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.20',
      },
      body: JSON.stringify({
        username: 'admin',
        password: 'password1234',
        setCookies: false,
      }),
    });
    expect(controlLogin.status).toBe(200);
  }, 30_000);

  it('mergeAuthorGroup preserves shared live author image and reconciles missing books (Finding S2)', async () => {
    ctx = createTestContext();
    const now = new Date().toISOString();
    const targetId = crypto.randomUUID();
    const sourceId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const lib = ctx.deps.db.select().from(libraries).get()!;

    const sharedRelPath = `authors/${targetId}.jpg`;
    const sharedFullPath = join(ctx.deps.config.coversDir, sharedRelPath);
    mkdirSync(join(ctx.deps.config.coversDir, 'authors'), { recursive: true });
    writeFileSync(sharedFullPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    ctx.deps.db
      .insert(authors)
      .values([
        {
          id: targetId,
          name: 'J. R. R. Tolkien',
          nameLower: 'j. r. r. tolkien',
          imagePath: sharedRelPath,
          imageHash: 'abc123',
          audibleMissingCount: 1,
          audibleMissingJson: JSON.stringify([
            { asin: 'B00HOBBIT1', title: 'The Hobbit', authors: ['J. R. R. Tolkien'] },
          ]),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: sourceId,
          name: 'J.R.R. Tolkien',
          nameLower: 'j.r.r. tolkien',
          imagePath: sharedRelPath,
          imageHash: 'abc123',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        title: 'The Hobbit',
        author: 'J.R.R. Tolkien',
        asin: 'B00HOBBIT1',
        relativePath: 'Tolkien/The Hobbit',
        durationSec: 100,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.insert(bookAuthors).values({ bookId, authorId: sourceId, position: 0 }).run();

    await mergeAuthorGroup(
      { db: ctx.deps.db, sqlite: ctx.deps.sqlite, config: ctx.deps.config },
      { targetAuthorId: targetId, sourceAuthorIds: [sourceId] }
    );

    // Live shared image must NOT be deleted
    expect(existsSync(sharedFullPath)).toBe(true);
    // Missing list must be reconciled now that target owns The Hobbit
    const updatedTarget = ctx.deps.db.select().from(authors).where(eq(authors.id, targetId)).get()!;
    expect(updatedTarget.audibleMissingCount).toBe(0);
    expect(JSON.parse(updatedTarget.audibleMissingJson ?? '[]')).toEqual([]);
  });

  it('stats and book chapter counts exclude non-primary/alternate version tracks (Finding #17)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const p = join(ctx.audiobooksDir, 'Stats Author', 'Stats Book', '01.mp3');
    await createMp3Fixture(p, { durationSec: 2, frequency: 440, title: 'T1' });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });

    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string }>;
    };
    const bookId = listJson.items[0]!.id;
    await ctx.app.request(`/api/books/${bookId}`, { headers });

    const primaryTrack = ctx.deps.db.select().from(tracks).where(eq(tracks.bookId, bookId)).get()!;
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(chapters)
      .values({
        id: crypto.randomUUID(),
        bookId,
        trackId: primaryTrack.id,
        chapterIndex: 0,
        title: 'Primary Ch 1',
        startSec: 0,
        endSec: 2,
      })
      .run();

    // Add a non-primary alternate version with a large track and 3 extra chapters
    const altVerId = crypto.randomUUID();
    const altTrackId = crypto.randomUUID();
    ctx.deps.db
      .insert(bookVersions)
      .values({
        id: altVerId,
        bookId,
        label: 'Opus',
        format: 'opus',
        codec: 'opus',
        bitrate: 64000,
        mono: false,
        isPrimary: false,
        storageSubdir: `Stats Author/Stats Book/.versions/${altVerId}`,
        trackCount: 1,
        totalSizeBytes: 9_999_999,
        durationSec: 2,
        sourceVersionId: null,
        createdFrom: 'convert',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: altTrackId,
        bookId,
        versionId: altVerId,
        folderId: primaryTrack.folderId,
        relativePath: `Stats Author/Stats Book/.versions/${altVerId}/alt.opus`,
        filename: 'alt.opus',
        title: 'Alt',
        trackIndex: 0,
        durationSec: 2,
        sizeBytes: 9_999_999,
        mtimeMs: Date.now(),
        fingerprint: 'alt-stats-fp',
        mimeType: 'audio/opus',
        codec: 'opus',
        bitrate: 64000,
        sampleRate: 48000,
        channels: 1,
        missingAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(chapters)
      .values([
        {
          id: crypto.randomUUID(),
          bookId,
          trackId: altTrackId,
          chapterIndex: 0,
          title: 'Alt Ch 1',
          startSec: 0,
          endSec: 1,
        },
        {
          id: crypto.randomUUID(),
          bookId,
          trackId: altTrackId,
          chapterIndex: 1,
          title: 'Alt Ch 2',
          startSec: 1,
          endSec: 2,
        },
      ])
      .run();

    const relMap = loadBookRelationsMap(ctx.deps.db, [bookId]);
    expect(relMap.get(bookId)?.chapterCount).toBe(1);

    const stats = buildLibraryStats(
      ctx.deps.db,
      {
        userId: admin.body.user.id,
        sessionId: admin.body.sessionId,
        username: 'admin',
        role: 'admin',
        permissions: {
          canAccessAllLibraries: true,
          canDownload: true,
          canAccessExplicit: true,
          allowedLibraryIds: null,
        },
      },
      {}
    );
    expect(stats.serverHealth?.totalTracks).toBe(1);
    expect(stats.serverHealth?.totalSizeBytes).toBe(primaryTrack.sizeBytes);
  });

  it('SSE /api/events cleans up connection slots on rapid aborts without hitting 429 lockout (Finding #9)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

    // Open and immediately abort 25 streams (> MAX_SSE_CONNECTIONS_PER_USER = 20)
    for (let i = 0; i < 25; i++) {
      const ac = new AbortController();
      const res = await ctx.app.request('/api/events', { headers, signal: ac.signal });
      expect(res.status).toBe(200);
      ac.abort();
      await res.body?.cancel().catch(() => {});
    }
    // Give microtasks a tick to finish cleanup
    await new Promise((r) => setTimeout(r, 30));

    const ac = new AbortController();
    const finalRes = await ctx.app.request('/api/events', { headers, signal: ac.signal });
    expect(finalRes.status).toBe(200);
    ac.abort();
    await finalRes.body?.cancel().catch(() => {});
  });
});
