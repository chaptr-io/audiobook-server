import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  books,
  chapters,
  libraries,
  libraryFolders,
  progress,
  tracks,
  users,
} from '../src/db/schema';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Audiobookshelf (/abs) compatibility layer', () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    ctx.cleanup();
  });

  function seedBook(opts?: {
    title?: string;
    author?: string;
    explicit?: boolean;
    libraryId?: string;
  }) {
    const lib = ctx.deps.db.select().from(libraries).all()[0];
    if (!lib) throw new Error('Default library missing');
    const folder = ctx.deps.db
      .select()
      .from(libraryFolders)
      .where(eq(libraryFolders.libraryId, opts?.libraryId ?? lib.id))
      .get();

    const bookId = randomUUID();
    const trackId = randomUUID();
    const relDir = `book-${bookId.slice(0, 8)}`;
    const absDir = join(ctx.audiobooksDir, relDir);
    mkdirSync(absDir, { recursive: true });
    const audioContent = Buffer.alloc(4096, 0x41);
    writeFileSync(join(absDir, 'chapter1.mp3'), audioContent);

    const coverFile = `${bookId}.jpg`;
    writeFileSync(join(ctx.config.coversDir, coverFile), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: opts?.libraryId ?? lib.id,
        folderId: folder?.id ?? null,
        title: opts?.title ?? 'Dune',
        author: opts?.author ?? 'Frank Herbert',
        durationSec: 3600,
        relativePath: relDir,
        isSingleFile: false,
        explicit: opts?.explicit ?? false,
        coverPath: coverFile,
        coverMime: 'image/jpeg',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    ctx.deps.db
      .insert(tracks)
      .values({
        id: trackId,
        bookId,
        folderId: folder?.id ?? null,
        relativePath: `${relDir}/chapter1.mp3`,
        filename: 'chapter1.mp3',
        title: 'Chapter 1',
        trackIndex: 0,
        durationSec: 3600,
        sizeBytes: audioContent.length,
        mtimeMs: Date.now(),
        fingerprint: `fp-${trackId}`,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 128000,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    ctx.deps.db
      .insert(chapters)
      .values({
        id: randomUUID(),
        bookId,
        trackId,
        chapterIndex: 0,
        title: 'Chapter 1',
        startSec: 0,
        endSec: 3600,
      })
      .run();

    return { libraryId: opts?.libraryId ?? lib.id, bookId, trackId };
  }

  it('supports ping, status, web redirect, login, authorize, and logout', async () => {
    await registerUser(ctx.app, 'alice', 'Password123!');

    const redirectRes = await ctx.app.request('/abs');
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get('location')).toBe('/');

    const pingRes = await ctx.app.request('/abs/ping');
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toEqual({ success: true });

    const statusRes = await ctx.app.request('/abs/status');
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as { app: string; isInit: boolean };
    expect(statusBody.app).toBe('audiobookshelf');
    expect(statusBody.isInit).toBe(true);

    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'Password123!' }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as {
      user: { username: string; token: string };
      userDefaultLibraryId: string | null;
      serverSettings: { version: string };
    };
    expect(loginBody.user.username).toBe('alice');
    expect(loginBody.user.token).toBeTruthy();
    expect(loginBody.userDefaultLibraryId).toBeTruthy();
    expect(loginBody.serverSettings.version).toBeTruthy();

    const authRes = await ctx.app.request('/abs/api/authorize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${loginBody.user.token}` },
    });
    expect(authRes.status).toBe(200);

    const logoutRes = await ctx.app.request('/abs/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${loginBody.user.token}` },
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await ctx.app.request('/abs/api/me', {
      headers: { Authorization: `Bearer ${loginBody.user.token}` },
    });
    expect(afterLogout.status).toBe(401);
  });

  it('browses libraries, items, search, personalized shelves, cover, and range-streams audio', async () => {
    await registerUser(ctx.app, 'admin', 'Password123!');
    const { libraryId, bookId, trackId } = seedBook({
      title: 'Project Hail Mary',
      author: 'Andy Weir',
    });

    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Password123!' }),
    });
    const { user } = (await loginRes.json()) as { user: { token: string } };
    const headers = { Authorization: `Bearer ${user.token}` };

    const libsRes = await ctx.app.request('/abs/api/libraries', { headers });
    expect(libsRes.status).toBe(200);
    const libsBody = (await libsRes.json()) as { libraries: Array<{ id: string }> };
    expect(libsBody.libraries.some((l) => l.id === libraryId)).toBe(true);

    const itemsRes = await ctx.app.request(
      `/abs/api/libraries/${libraryId}/items?limit=10&page=0`,
      {
        headers,
      }
    );
    expect(itemsRes.status).toBe(200);
    const itemsBody = (await itemsRes.json()) as { total: number; results: Array<{ id: string }> };
    expect(itemsBody.total).toBe(1);
    expect(itemsBody.results[0]?.id).toBe(bookId);

    const searchRes = await ctx.app.request(`/abs/api/libraries/${libraryId}/search?q=hail`, {
      headers,
    });
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as { book: Array<{ libraryItem: { id: string } }> };
    expect(searchBody.book).toHaveLength(1);
    expect(searchBody.book[0]?.libraryItem.id).toBe(bookId);

    const personalizedRes = await ctx.app.request(`/abs/api/libraries/${libraryId}/personalized`, {
      headers,
    });
    expect(personalizedRes.status).toBe(200);
    const shelves = (await personalizedRes.json()) as Array<{ id: string }>;
    expect(shelves.some((s) => s.id === 'recently-added')).toBe(true);

    // Cover via ?token= query param (used by ABS clients)
    const coverRes = await ctx.app.request(`/abs/api/items/${bookId}/cover?token=${user.token}`);
    expect(coverRes.status).toBe(200);
    expect(coverRes.headers.get('content-type')).toBe('image/jpeg');

    // Range audio streaming
    const streamRes = await ctx.app.request(
      `/abs/api/items/${bookId}/file/${trackId}?token=${user.token}`,
      { headers: { Range: 'bytes=0-1023' } }
    );
    expect(streamRes.status).toBe(206);
    expect(streamRes.headers.get('content-range')).toBe('bytes 0-1023/4096');
  });

  it('syncs playback sessions, offline local sessions, bookmarks, and listening stats', async () => {
    await registerUser(ctx.app, 'listener', 'Password123!');
    const { bookId } = seedBook({ title: 'Hyperion', author: 'Dan Simmons' });

    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'listener', password: 'Password123!' }),
    });
    const { user } = (await loginRes.json()) as { user: { id: string; token: string } };
    const headers = {
      Authorization: `Bearer ${user.token}`,
      'Content-Type': 'application/json',
    };

    // Start playback session
    const playRes = await ctx.app.request(`/abs/api/items/${bookId}/play`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ deviceInfo: { clientName: 'Plappa' } }),
    });
    expect(playRes.status).toBe(200);
    const playBody = (await playRes.json()) as {
      id: string;
      audioTracks: Array<{ contentUrl: string }>;
    };
    expect(playBody.audioTracks).toHaveLength(1);
    expect(playBody.audioTracks[0]?.contentUrl).toContain(`/abs/api/items/${bookId}/file/`);

    // Sync session progress
    const syncRes = await ctx.app.request(`/abs/api/sessions/${playBody.id}/sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ currentTime: 420, timeListened: 120 }),
    });
    expect(syncRes.status).toBe(200);

    // Close session
    const closeRes = await ctx.app.request(`/abs/api/sessions/${playBody.id}/close`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ currentTime: 500, timeListened: 80 }),
    });
    expect(closeRes.status).toBe(200);

    // Verify native progress table was updated (two-way sync)
    const dbProg = ctx.deps.db.select().from(progress).where(eq(progress.bookId, bookId)).get();
    expect(dbProg?.positionSec).toBe(500);

    // Offline local session sync
    const localRes = await ctx.app.request('/abs/api/session/local', {
      method: 'POST',
      headers,
      body: JSON.stringify({ libraryItemId: bookId, currentTime: 650, timeListening: 150 }),
    });
    expect(localRes.status).toBe(200);

    // Listening stats
    const statsRes = await ctx.app.request('/abs/api/me/listening-stats', { headers });
    expect(statsRes.status).toBe(200);
    const statsBody = (await statsRes.json()) as { totalTime: number; recentSessions: unknown[] };
    expect(statsBody.totalTime).toBe(350);
    expect(statsBody.recentSessions.length).toBeGreaterThan(0);

    // Bookmark CRUD
    const createBm = await ctx.app.request(`/abs/api/me/item/${bookId}/bookmark`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ time: 300, title: 'Great quote' }),
    });
    expect(createBm.status).toBe(200);

    const delBm = await ctx.app.request(`/abs/api/me/item/${bookId}/bookmark/300`, {
      method: 'DELETE',
      headers,
    });
    expect(delBm.status).toBe(200);
  });

  it('enforces download and explicit content permissions', async () => {
    await registerUser(ctx.app, 'admin', 'Password123!');
    await registerUser(ctx.app, 'restricted', 'Password123!');

    // Restrict the second user
    ctx.deps.db
      .update(users)
      .set({ canDownload: false, canAccessExplicit: false })
      .where(eq(users.usernameLower, 'restricted'))
      .run();

    const normal = seedBook({ title: 'Clean Book', explicit: false });
    const explicit = seedBook({ title: 'Explicit Book', explicit: true });

    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'restricted', password: 'Password123!' }),
    });
    const { user } = (await loginRes.json()) as { user: { token: string } };
    const headers = { Authorization: `Bearer ${user.token}` };

    const explicitRes = await ctx.app.request(`/abs/api/items/${explicit.bookId}`, { headers });
    expect(explicitRes.status).toBe(404);

    const downloadRes = await ctx.app.request(
      `/abs/api/items/${normal.bookId}/file/${normal.trackId}/download`,
      { headers }
    );
    expect(downloadRes.status).toBe(403);
  });

  it('can be disabled via ENABLE_ABS_COMPAT=false', async () => {
    const disabledCtx = createTestContext({ ENABLE_ABS_COMPAT: 'false' });
    try {
      const res = await disabledCtx.app.request('/abs/ping');
      expect(res.status).toBe(404);
    } finally {
      disabledCtx.cleanup();
    }
  });
});
