import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import {
  activityLog,
  books,
  bookVersions,
  collectionBooks,
  collections,
  libraries,
  libraryFolders,
  progress,
  tracks,
} from '../src/db/schema';
import { generateId } from '../src/lib/crypto';
import { getRequestOrigin, isRequestSecure, parseTrustProxyEnv } from '../src/lib/request-security';
import { executeSingleBookMove } from '../src/services/organizer/executor';
import { buildStatsInsights } from '../src/services/stats/insights';
import { buildLibraryStats } from '../src/services/stats/library-stats';
import { createReplayFetchMock } from './helpers/match-harness';
import { createTestContext, type TestContext } from './helpers/test-app';

async function registerAdmin(app: TestContext['app']) {
  const username = 'admin';
  const password = 'admin-password-1234';
  const res = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as {
    accessToken?: string;
    user: { id: string; username: string };
  };
  const cookieToken = res.headers
    .getSetCookie()
    .find((c) => c.startsWith('access_token='))
    ?.split(';')[0]
    ?.slice('access_token='.length);
  const accessToken = body.accessToken ?? cookieToken ?? '';
  expect(accessToken).toBeTruthy();
  return { ...body, accessToken, username, password };
}

describe('Scan fix regressions (server)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('POST /api/auth/refresh with missing body userId returns 401 instead of falling back to active user cookie', async () => {
    ctx = createTestContext();
    const admin = await registerAdmin(ctx.app);

    const loginRes = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: admin.username, password: admin.password }),
    });
    expect(loginRes.status).toBe(200);
    const setCookies = loginRes.headers.getSetCookie();
    const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');

    const missingUserId = generateId();
    const switchRes = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost',
        Cookie: cookieHeader,
      },
      body: JSON.stringify({ userId: missingUserId, setCookies: true }),
    });
    expect(switchRes.status).toBe(401);
  });

  it('POST /api/auth/refresh with disabled target userId does not clear active user auth cookies', async () => {
    ctx = createTestContext();
    const admin = await registerAdmin(ctx.app);

    const createUserRes = await ctx.app.request('/api/admin/users', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: 'userb',
        password: 'password1234',
        role: 'user',
      }),
    });
    expect(createUserRes.status).toBe(201);
    const userB = ((await createUserRes.json()) as { user: { id: string } }).user;

    const loginB = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'userb', password: 'password1234' }),
    });
    expect(loginB.status).toBe(200);
    const jarCookieB = loginB.headers
      .getSetCookie()
      .find((c) => c.startsWith('ab_saved_accounts='))
      ?.split(';')[0];
    expect(jarCookieB).toBeTruthy();

    const loginA = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: jarCookieB!,
      },
      body: JSON.stringify({ username: admin.username, password: admin.password }),
    });
    expect(loginA.status).toBe(200);
    const cookiesA = loginA.headers.getSetCookie().map((c) => c.split(';')[0]);
    const cookieHeaderA = cookiesA.join('; ');

    const disableRes = await ctx.app.request(`/api/admin/users/${userB.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ isActive: false }),
    });
    expect(disableRes.status).toBe(200);

    const switchRes = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost',
        Cookie: cookieHeaderA,
      },
      body: JSON.stringify({ userId: userB.id, setCookies: true }),
    });
    expect(switchRes.status).toBe(401);
    const clearedCookies = switchRes.headers.getSetCookie();
    expect(clearedCookies.some((c) => c.startsWith('access_token=;'))).toBe(false);
    expect(clearedCookies.some((c) => c.startsWith('refresh_token=;'))).toBe(false);
  });

  it('ABS progress endpoints resolve overall position for non-primary version trackId', async () => {
    ctx = createTestContext();
    const admin = await registerAdmin(ctx.app);
    const now = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const folder = ctx.deps.db.select().from(libraryFolders).all()[0]!;

    const bookId = generateId();
    const primaryVerId = generateId();
    const altVerId = generateId();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'Multi-Version ABS Book',
        relativePath: 'mv-book',
        durationSec: 1200,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(bookVersions)
      .values([
        {
          id: primaryVerId,
          bookId,
          label: 'M4B',
          format: 'm4b',
          isPrimary: true,
          storageSubdir: null,
          durationSec: 1200,
          totalSizeBytes: 1000,
          trackCount: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: altVerId,
          bookId,
          label: 'MP3',
          format: 'mp3',
          isPrimary: false,
          storageSubdir: `mv-book/.versions/${altVerId}`,
          durationSec: 1200,
          totalSizeBytes: 2000,
          trackCount: 2,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const altTrack1Id = generateId();
    const altTrack2Id = generateId();
    ctx.deps.db
      .insert(tracks)
      .values([
        {
          id: generateId(),
          bookId,
          versionId: primaryVerId,
          trackIndex: 0,
          filename: 'book.m4b',
          relativePath: 'mv-book/book.m4b',
          durationSec: 1200,
          sizeBytes: 1000,
          mimeType: 'audio/mp4',
          mtimeMs: 1,
          fingerprint: 'fp-primary',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: altTrack1Id,
          bookId,
          versionId: altVerId,
          trackIndex: 0,
          filename: '01.mp3',
          relativePath: `mv-book/.versions/${altVerId}/01.mp3`,
          durationSec: 600,
          sizeBytes: 1000,
          mimeType: 'audio/mpeg',
          mtimeMs: 1,
          fingerprint: 'fp-alt-1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: altTrack2Id,
          bookId,
          versionId: altVerId,
          trackIndex: 1,
          filename: '02.mp3',
          relativePath: `mv-book/.versions/${altVerId}/02.mp3`,
          durationSec: 600,
          sizeBytes: 1000,
          mimeType: 'audio/mpeg',
          mtimeMs: 1,
          fingerprint: 'fp-alt-2',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(progress)
      .values({
        userId: admin.user.id,
        bookId,
        trackId: altTrack2Id,
        preferredVersionId: altVerId,
        positionSec: 45,
        isFinished: false,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    const absLogin = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: admin.username, password: admin.password }),
    });
    expect(absLogin.status).toBe(200);
    const absToken = ((await absLogin.json()) as { user: { token: string } }).user.token;

    const progRes = await ctx.app.request(`/abs/api/me/progress/${bookId}`, {
      headers: { Authorization: `Bearer ${absToken}` },
    });
    expect(progRes.status).toBe(200);
    const progJson = (await progRes.json()) as { currentTime: number };
    expect(progJson.currentTime).toBe(645);
  });

  it('GET /api/books?inProgress=true enforces inProgress filter even when >400 books match', async () => {
    ctx = createTestContext();
    const admin = await registerAdmin(ctx.app);
    const now = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const folder = ctx.deps.db.select().from(libraryFolders).all()[0]!;

    const bookRows = [];
    for (let i = 0; i < 405; i++) {
      bookRows.push({
        id: generateId(),
        libraryId: lib.id,
        folderId: folder.id,
        title: `LargeBatchTitle ${String(i).padStart(3, '0')}`,
        relativePath: `batch-${i}`,
        durationSec: 600,
        createdAt: now,
        updatedAt: now,
      });
    }
    ctx.deps.db.insert(books).values(bookRows).run();

    const inProgId = bookRows[10]!.id;
    ctx.deps.db
      .insert(progress)
      .values({
        userId: admin.user.id,
        bookId: inProgId,
        trackId: null,
        positionSec: 120,
        isFinished: false,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    const res = await ctx.app.request(
      '/api/books?inProgress=true&search=LargeBatchTitle&sort=title&limit=50',
      {
        headers: { Authorization: `Bearer ${admin.accessToken}` },
      }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { total: number; items: Array<{ id: string }> };
    expect(data.total).toBe(1);
    expect(data.items.map((b) => b.id)).toEqual([inProgId]);
  });

  it('isRequestSecure and getRequestOrigin enforce TRUST_PROXY CIDR allowlist against peer IP', async () => {
    const policy = parseTrustProxyEnv('10.0.0.0/8');
    const app = new Hono();
    app.get('/check', (c) => {
      return c.json({
        secure: isRequestSecure(c, { COOKIE_SECURE: 'auto', trustProxyPolicy: policy }),
        origin: getRequestOrigin(c, { COOKIE_SECURE: 'auto', trustProxyPolicy: policy }),
      });
    });

    const untrustedRes = await app.request(
      'http://localhost:3000/check',
      {
        headers: {
          Host: 'localhost:3000',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'evil.example.com',
        },
      },
      { remoteAddress: '203.0.113.55' }
    );
    const untrusted = (await untrustedRes.json()) as { secure: boolean; origin: string };
    expect(untrusted.secure).toBe(false);
    expect(untrusted.origin).toBe('http://localhost:3000');

    const trustedRes = await app.request(
      'http://localhost:3000/check',
      {
        headers: {
          Host: 'localhost:3000',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'books.example.com',
        },
      },
      { remoteAddress: '10.1.2.3' }
    );
    const trusted = (await trustedRes.json()) as { secure: boolean; origin: string };
    expect(trusted.secure).toBe(true);
    expect(trusted.origin).toBe('https://books.example.com');
  });

  it('Stats Insights, Library Stats, and progress_reset use overall position across multi-track books', async () => {
    ctx = createTestContext();
    const admin = await registerAdmin(ctx.app);
    const now = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const folder = ctx.deps.db.select().from(libraryFolders).all()[0]!;

    const bookId = generateId();
    const track1Id = generateId();
    const track2Id = generateId();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'Two Track Book',
        relativePath: 'two-track',
        durationSec: 1000,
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
          relativePath: 'two-track/01.mp3',
          durationSec: 600,
          sizeBytes: 1000,
          mimeType: 'audio/mpeg',
          mtimeMs: 1,
          fingerprint: 'fp-1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: track2Id,
          bookId,
          trackIndex: 1,
          filename: '02.mp3',
          relativePath: 'two-track/02.mp3',
          durationSec: 400,
          sizeBytes: 1000,
          mimeType: 'audio/mpeg',
          mtimeMs: 1,
          fingerprint: 'fp-2',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const p1 = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trackId: track1Id, positionSec: 590, isFinished: false }),
    });
    expect(p1.status).toBe(200);

    const p2 = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trackId: track2Id, positionSec: 0, isFinished: false }),
    });
    expect(p2.status).toBe(200);

    const logs = ctx.deps.db.select().from(activityLog).all();
    expect(logs.some((l) => l.action === 'progress_reset')).toBe(false);

    const authCtx = {
      userId: admin.user.id,
      sessionId: 'sess-1',
      username: admin.username,
      role: 'admin' as const,
      permissions: {
        canAccessAllLibraries: true,
        canDownload: true,
        canAccessExplicit: true,
        allowedLibraryIds: null,
      },
    };
    const libStats = buildLibraryStats(ctx.deps.db, authCtx, {});
    expect(libStats.completion.inProgressCount).toBe(1);
    expect(libStats.completion.unstartedCount).toBe(0);

    const insights = buildStatsInsights(ctx.deps.db, authCtx, { range: 'all' });
    expect(insights.pace.inProgressRemainingSec).toBe(400);
  });

  it('GET /api/collections/:id trackCount excludes non-primary and trashed book_versions', async () => {
    ctx = createTestContext();
    const admin = await registerAdmin(ctx.app);
    const now = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const folder = ctx.deps.db.select().from(libraryFolders).all()[0]!;

    const bookId = generateId();
    const primaryVerId = generateId();
    const trashedVerId = generateId();
    const colId = generateId();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'Shelf TrackCount Book',
        relativePath: 'shelf-book',
        durationSec: 600,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(bookVersions)
      .values([
        {
          id: primaryVerId,
          bookId,
          label: 'M4B',
          format: 'm4b',
          isPrimary: true,
          durationSec: 600,
          totalSizeBytes: 1000,
          trackCount: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: trashedVerId,
          bookId,
          label: 'Old MP3',
          format: 'mp3',
          isPrimary: false,
          trashedAt: now,
          trashedRecycleDir: `.recycle-bin/version-${trashedVerId}`,
          durationSec: 600,
          totalSizeBytes: 2000,
          trackCount: 2,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    ctx.deps.db
      .insert(tracks)
      .values([
        {
          id: generateId(),
          bookId,
          versionId: primaryVerId,
          trackIndex: 0,
          filename: 'book.m4b',
          relativePath: 'shelf-book/book.m4b',
          durationSec: 600,
          sizeBytes: 1000,
          mimeType: 'audio/mp4',
          mtimeMs: 1,
          fingerprint: 'fp-s0',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: generateId(),
          bookId,
          versionId: trashedVerId,
          trackIndex: 0,
          filename: '01.mp3',
          relativePath: 'shelf-book/01.mp3',
          durationSec: 300,
          sizeBytes: 1000,
          mimeType: 'audio/mpeg',
          mtimeMs: 1,
          fingerprint: 'fp-s1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: generateId(),
          bookId,
          versionId: trashedVerId,
          trackIndex: 1,
          filename: '02.mp3',
          relativePath: 'shelf-book/02.mp3',
          durationSec: 300,
          sizeBytes: 1000,
          mimeType: 'audio/mpeg',
          mtimeMs: 1,
          fingerprint: 'fp-s2',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    ctx.deps.db
      .insert(collections)
      .values({
        id: colId,
        userId: admin.user.id,
        name: 'Test Shelf',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(collectionBooks)
      .values({
        collectionId: colId,
        bookId,
        sortOrder: 0,
        addedAt: now,
      })
      .run();

    const res = await ctx.app.request(`/api/collections/${colId}`, {
      headers: { Authorization: `Bearer ${admin.accessToken}` },
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      collection: { books: Array<{ id: string; trackCount: number }> };
    };
    expect(data.collection.books[0]?.trackCount).toBe(1);
  });

  it('POST /api/admin/audio-identify-settings/gemini-models does not leak stored openai_compatible API key', async () => {
    let calledUrl: string | null = null;
    ctx = createTestContext();
    ctx.deps.fetchFn = async (input) => {
      calledUrl = String(input);
      return new Response(JSON.stringify({ models: [] }), { status: 200 });
    };
    const admin = await registerAdmin(ctx.app);

    const saveRes = await ctx.app.request('/api/admin/audio-identify-settings', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'openai_compatible',
        openaiBaseUrl: 'https://api.example.com/v1',
        openaiModel: 'gpt-4o-mini',
        apiKey: 'sk-secret-openai-key',
      }),
    });
    expect(saveRes.status).toBe(200);

    const geminiRes = await ctx.app.request('/api/admin/audio-identify-settings/gemini-models', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(geminiRes.status).toBe(400);
    expect(calledUrl).toBeNull();
  });

  it('Organizer moves trashed recycled book_versions when moving a book to another folder', async () => {
    ctx = createTestContext();
    const now = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const folderA = ctx.deps.db.select().from(libraryFolders).all()[0]!;
    const folderBPath = join(ctx.dataDir, 'folder-b');
    mkdirSync(folderBPath, { recursive: true });
    const folderBId = generateId();
    ctx.deps.db
      .insert(libraryFolders)
      .values({
        id: folderBId,
        libraryId: lib.id,
        fullPath: folderBPath,
        createdAt: now,
      })
      .run();

    const bookId = generateId();
    const trackId = generateId();
    const recycledVerId = generateId();
    const recycleRel = `.recycle-bin/version-${recycledVerId}`;

    mkdirSync(join(folderA.fullPath, 'OldBook'), { recursive: true });
    writeFileSync(join(folderA.fullPath, 'OldBook', 'book.m4b'), 'audio-data');
    mkdirSync(join(folderA.fullPath, recycleRel), { recursive: true });
    writeFileSync(join(folderA.fullPath, recycleRel, 'orig.mp3'), 'recycled-audio');

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folderA.id,
        title: 'OldBook',
        relativePath: 'OldBook',
        durationSec: 600,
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
        filename: 'book.m4b',
        relativePath: 'OldBook/book.m4b',
        durationSec: 600,
        sizeBytes: 10,
        mimeType: 'audio/mp4',
        mtimeMs: 1,
        fingerprint: 'fp-org',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(bookVersions)
      .values({
        id: recycledVerId,
        bookId,
        label: 'Original MP3',
        format: 'mp3',
        isPrimary: false,
        trashedAt: now,
        trashedRecycleDir: recycleRel,
        durationSec: 600,
        totalSizeBytes: 14,
        trackCount: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const result = await executeSingleBookMove({
      db: ctx.deps.db,
      sqlite: ctx.deps.sqlite,
      embedder: ctx.deps.embedder,
      cleanEmptyFolders: true,
      srcHasNestedOtherBooks: false,
      item: {
        bookId,
        libraryId: lib.id,
        folderId: folderA.id,
        folderFullPath: folderA.fullPath,
        targetLibraryId: lib.id,
        targetFolderId: folderBId,
        targetFolderFullPath: folderBPath,
        libraryChanged: false,
        title: 'OldBook',
        author: null,
        series: null,
        seriesIndex: null,
        status: 'move',
        reason: null,
        warnings: [],
        currentRelativePath: 'OldBook',
        targetRelativePath: 'MovedBook',
        schemaTargetRelativePath: 'MovedBook',
        currentPathKind: 'folder',
        folderChanged: true,
        trackRenameCount: 0,
        isMatched: false,
        hasManualOverride: false,
        tracks: [
          {
            trackId,
            currentFilename: 'book.m4b',
            targetFilename: 'book.m4b',
            schemaTargetFilename: 'book.m4b',
            hasManualOverride: false,
            changed: false,
            currentRelativePath: 'OldBook/book.m4b',
            targetRelativePath: 'MovedBook/book.m4b',
          },
        ],
      },
    });
    expect(result.status).toBe('succeeded');
    expect(existsSync(join(folderBPath, recycleRel, 'orig.mp3'))).toBe(true);
    expect(existsSync(join(folderA.fullPath, recycleRel, 'orig.mp3'))).toBe(false);
  });

  it('createReplayFetchMock replays librivox and internet_archive exchanges', async () => {
    const fetchMock = createReplayFetchMock([
      {
        provider: 'librivox',
        url: 'https://librivox.org/api/feed/audiobooks/?title=Test&format=json',
        status: 200,
        body: { books: [{ id: '123', title: 'LibriVox Test' }] },
      },
      {
        provider: 'internet_archive',
        url: 'https://archive.org/advancedsearch.php?q=Test&output=json',
        status: 200,
        body: { response: { numFound: 1, docs: [{ identifier: 'ia-1', title: 'IA Test' }] } },
      },
    ]);

    const lvRes = await fetchMock(
      'https://librivox.org/api/feed/audiobooks/?format=json&title=Test'
    );
    expect(lvRes.status).toBe(200);
    expect(((await lvRes.json()) as { books: Array<{ id: string }> }).books[0]?.id).toBe('123');

    const iaRes = await fetchMock('https://archive.org/advancedsearch.php?output=json&q=Test');
    expect(iaRes.status).toBe(200);
    expect(
      ((await iaRes.json()) as { response: { docs: Array<{ identifier: string }> } }).response
        .docs[0]?.identifier
    ).toBe('ia-1');
  });
});
