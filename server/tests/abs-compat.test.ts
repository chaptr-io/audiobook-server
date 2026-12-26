import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  ABS_PLAYBACK_SESSION_IDLE_TTL_MS,
  ABS_PLAYBACK_SESSION_MAX_TTL_MS,
  type ActiveAbsPlaybackSession,
  isAbsPlaybackSessionExpired,
  pruneAbsPlaybackSessions,
} from '../src/compat/abs/routes';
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

  it('re-verifies active session, user, book, and explicit access on /abs/public/session/:id/track/:index', async () => {
    await registerUser(ctx.app, 'admin', 'Password123!');
    await registerUser(ctx.app, 'listener', 'Password123!');
    const clean = seedBook({ title: 'Clean Book', explicit: false });
    const explicit = seedBook({ title: 'Explicit Book', explicit: true });

    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'listener', password: 'Password123!' }),
    });
    const { user } = (await loginRes.json()) as { user: { id: string; token: string } };
    const headers = { Authorization: `Bearer ${user.token}` };

    const playExplicitRes = await ctx.app.request(`/abs/api/items/${explicit.bookId}/play`, {
      method: 'POST',
      headers,
    });
    expect(playExplicitRes.status).toBe(200);
    const explicitSession = (await playExplicitRes.json()) as { id: string };

    // Valid unauthenticated stream works initially
    const streamOk = await ctx.app.request(`/abs/public/session/${explicitSession.id}/track/1`, {
      headers: { Range: 'bytes=0-127' },
    });
    expect(streamOk.status).toBe(206);

    // Revoking explicit permission immediately blocks unauthenticated stream
    ctx.deps.db.update(users).set({ canAccessExplicit: false }).where(eq(users.id, user.id)).run();
    const streamDeniedExplicit = await ctx.app.request(
      `/abs/public/session/${explicitSession.id}/track/1`
    );
    expect(streamDeniedExplicit.status).toBe(404);

    // Start session on clean book, then trash book -> immediately returns 404
    const playCleanRes = await ctx.app.request(`/abs/api/items/${clean.bookId}/play`, {
      method: 'POST',
      headers,
    });
    const cleanSession = (await playCleanRes.json()) as { id: string };
    ctx.deps.db
      .update(books)
      .set({ trashedAt: new Date().toISOString() })
      .where(eq(books.id, clean.bookId))
      .run();
    const streamTrashed = await ctx.app.request(`/abs/public/session/${cleanSession.id}/track/1`);
    expect(streamTrashed.status).toBe(404);

    // Un-trash book and create session, then disable user -> 404
    ctx.deps.db.update(books).set({ trashedAt: null }).where(eq(books.id, clean.bookId)).run();
    const playRes2 = await ctx.app.request(`/abs/api/items/${clean.bookId}/play`, {
      method: 'POST',
      headers,
    });
    const cleanSession2 = (await playRes2.json()) as { id: string };
    ctx.deps.db.update(users).set({ isActive: false }).where(eq(users.id, user.id)).run();
    const streamDisabled = await ctx.app.request(`/abs/public/session/${cleanSession2.id}/track/1`);
    expect(streamDisabled.status).toBe(404);

    // Re-enable user, create session, then /abs/logout -> revokes stream immediately
    ctx.deps.db.update(users).set({ isActive: true }).where(eq(users.id, user.id)).run();
    const loginRes2 = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'listener', password: 'Password123!' }),
    });
    const token2 = ((await loginRes2.json()) as { user: { token: string } }).user.token;
    const playRes3 = await ctx.app.request(`/abs/api/items/${clean.bookId}/play`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token2}` },
    });
    const session3 = (await playRes3.json()) as { id: string };
    const logoutRes = await ctx.app.request('/abs/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token2}` },
    });
    expect(logoutRes.status).toBe(200);
    const streamAfterLogout = await ctx.app.request(`/abs/public/session/${session3.id}/track/1`);
    expect(streamAfterLogout.status).toBe(404);
  });

  it('expires idle/max-age ABS playback sessions and bounds map capacity', () => {
    const t0 = 1_000_000_000;
    const base: ActiveAbsPlaybackSession = {
      id: 's1',
      userId: 'u1',
      authSessionId: 'auth-1',
      bookId: 'b1',
      startedAtMs: t0,
      lastUpdatedAtMs: t0,
    };

    expect(isAbsPlaybackSessionExpired(base, t0 + ABS_PLAYBACK_SESSION_IDLE_TTL_MS)).toBe(false);
    expect(isAbsPlaybackSessionExpired(base, t0 + ABS_PLAYBACK_SESSION_IDLE_TTL_MS + 1)).toBe(true);
    expect(
      isAbsPlaybackSessionExpired(
        { ...base, lastUpdatedAtMs: t0 + ABS_PLAYBACK_SESSION_MAX_TTL_MS },
        t0 + ABS_PLAYBACK_SESSION_MAX_TTL_MS + 1
      )
    ).toBe(true);

    const map = new Map<string, ActiveAbsPlaybackSession>();
    map.set('old-expired', { ...base, id: 'old-expired', lastUpdatedAtMs: t0 });
    map.set('fresh-1', {
      ...base,
      id: 'fresh-1',
      startedAtMs: t0 + ABS_PLAYBACK_SESSION_IDLE_TTL_MS + 5,
      lastUpdatedAtMs: t0 + ABS_PLAYBACK_SESSION_IDLE_TTL_MS + 5,
    });
    map.set('fresh-2', {
      ...base,
      id: 'fresh-2',
      startedAtMs: t0 + ABS_PLAYBACK_SESSION_IDLE_TTL_MS + 6,
      lastUpdatedAtMs: t0 + ABS_PLAYBACK_SESSION_IDLE_TTL_MS + 6,
    });
    pruneAbsPlaybackSessions(map, t0 + ABS_PLAYBACK_SESSION_IDLE_TTL_MS + 10, 2);
    expect(map.has('old-expired')).toBe(false);
    expect(map.size).toBe(1);
    expect(map.has('fresh-2')).toBe(true);
  });

  it('restricts ?token= query auth to file/download routes and enforces atomic refresh rotation + reuse revocation (M4)', async () => {
    const { body } = await registerUser(ctx.app, 'admin', 'Password123!');

    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-return-tokens': 'true',
      },
      body: JSON.stringify({ username: 'admin', password: 'Password123!' }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as {
      user: { accessToken: string; refreshToken: string };
    };
    const accessToken = loginBody.user.accessToken;
    const refresh1 = loginBody.user.refreshToken;
    expect(accessToken).toBeTruthy();
    expect(refresh1).toBeTruthy();

    // ?token= is rejected on normal API routes
    const rejectedQuery = await ctx.app.request(
      `/abs/api/libraries?token=${encodeURIComponent(accessToken)}`
    );
    expect(rejectedQuery.status).toBe(401);

    // Bearer header works on normal API routes
    const okHeader = await ctx.app.request('/abs/api/libraries', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(okHeader.status).toBe(200);

    // Refresh rotation returns a new token pair
    const r1Res = await ctx.app.request('/abs/auth/refresh', {
      method: 'POST',
      headers: { 'x-refresh-token': refresh1 },
    });
    expect(r1Res.status).toBe(200);
    const r1Body = (await r1Res.json()) as {
      user: { accessToken: string; refreshToken: string };
    };
    const refresh2 = r1Body.user.refreshToken;
    expect(refresh2).toBeTruthy();
    expect(refresh2).not.toBe(refresh1);

    // Rotating again with refresh2 advances prevRefreshTokenHash to refresh2
    const r2Res = await ctx.app.request('/abs/auth/refresh', {
      method: 'POST',
      headers: { 'x-refresh-token': refresh2 },
    });
    expect(r2Res.status).toBe(200);
    const r2Body = (await r2Res.json()) as {
      user: { accessToken: string; refreshToken: string };
    };
    const refresh3 = r2Body.user.refreshToken;
    expect(refresh3).not.toBe(refresh2);

    // Expire grace window for refresh2, then replay refresh2 -> revokes the session!
    const { sessions } = await import('../src/db/schema');
    ctx.deps.db
      .update(sessions)
      .set({ prevTokenGraceUntil: new Date(Date.now() - 60_000).toISOString() })
      .run();

    const replayRes = await ctx.app.request('/abs/auth/refresh', {
      method: 'POST',
      headers: { 'x-refresh-token': refresh2 },
    });
    expect(replayRes.status).toBe(401);

    // Now even the latest refresh3 must fail because the session was revoked
    const afterRevokeRes = await ctx.app.request('/abs/auth/refresh', {
      method: 'POST',
      headers: { 'x-refresh-token': refresh3 },
    });
    expect(afterRevokeRes.status).toBe(401);

    // Unknown user login still rejects cleanly (timing-equalized)
    const badLogin = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'nobody-here', password: 'Password123!' }),
    });
    expect(badLogin.status).toBe(401);
    expect(body.accessToken).toBeTruthy();
  });

  it('caps pagination, validates local-all batches/clamping, and hides restricted-only series/authors (M8)', async () => {
    await registerUser(ctx.app, 'admin', 'Password123!');
    const { body: listenerBody } = await registerUser(ctx.app, 'restricted_user', 'Password123!');
    ctx.deps.db
      .update(users)
      .set({ canAccessExplicit: false })
      .where(eq(users.id, listenerBody.user.id))
      .run();

    const { authors, bookAuthors, bookSeries, listeningSessions, series } =
      await import('../src/db/schema');
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const clean = seedBook({ title: 'Clean Book', explicit: false });
    const explicitBook = seedBook({ title: 'Explicit Only Book', explicit: true });

    const seriesId = randomUUID();
    const authorId = randomUUID();
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Restricted Series',
        nameLower: 'restricted series',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(bookSeries)
      .values({ bookId: explicitBook.bookId, seriesId, sequence: '1', position: 0 })
      .run();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Restricted Author',
        nameLower: 'restricted author',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(bookAuthors)
      .values({ bookId: explicitBook.bookId, authorId, position: 0 })
      .run();

    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'restricted_user', password: 'Password123!' }),
    });
    const token = ((await loginRes.json()) as { user: { token: string } }).user.token;
    const headers = { Authorization: `Bearer ${token}` };

    // NaN / negative pagination params are handled safely and limit is capped
    const itemsRes = await ctx.app.request(`/abs/api/libraries/${lib.id}/items?limit=NaN&page=-5`, {
      headers,
    });
    expect(itemsRes.status).toBe(200);
    const itemsBody = (await itemsRes.json()) as {
      results: unknown[];
      limit: number;
      page: number;
    };
    expect(itemsBody.page).toBe(0);
    expect(itemsBody.limit).toBe(1000);
    expect(itemsBody.results.length).toBe(1);

    // Restricted-only series and author detail return 404
    const seriesRes = await ctx.app.request(`/abs/api/series/${seriesId}`, { headers });
    expect(seriesRes.status).toBe(404);
    const authorRes = await ctx.app.request(`/abs/api/authors/${authorId}`, { headers });
    expect(authorRes.status).toBe(404);

    // local-all rejects null body and oversized batches (>200)
    const nullRes = await ctx.app.request('/abs/api/session/local-all', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: 'null',
    });
    expect(nullRes.status).toBe(400);

    const hugeSessions = Array.from({ length: 201 }, (_, i) => ({
      id: `s-${i}`,
      libraryItemId: clean.bookId,
      currentTime: 10,
      timeListening: 10,
    }));
    const oversizedRes = await ctx.app.request('/abs/api/session/local-all', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessions: hugeSessions }),
    });
    expect(oversizedRes.status).toBe(400);

    // local-all clamps timeListening to 86400s
    const clampRes = await ctx.app.request('/abs/api/session/local-all', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessions: [
          {
            id: 'clamp-1',
            libraryItemId: clean.bookId,
            currentTime: 120,
            timeListening: 9_999_999,
          },
        ],
      }),
    });
    expect(clampRes.status).toBe(200);
    const storedSessions = ctx.deps.db.select().from(listeningSessions).all();
    expect(storedSessions.length).toBe(1);
    expect(storedSessions[0]?.timeListeningSec).toBe(86_400);
  });

  it('includes addedAt, updatedAt, lastFirst, and asin on library authors for strict ABS clients', async () => {
    await registerUser(ctx.app, 'admin', 'Password123!');
    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Password123!' }),
    });
    const loginBody = (await loginRes.json()) as { user: { token: string } };
    const headers = { Authorization: `Bearer ${loginBody.user.token}` };
    const { authors, bookAuthors } = await import('../src/db/schema');
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const seeded = seedBook({ title: 'Author Field Test' });
    const now = new Date().toISOString();
    const authorId = 'auth-prologue-1';
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Terry Goodkind',
        nameLower: 'terry goodkind',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db.insert(bookAuthors).values({ bookId: seeded.bookId, authorId }).run();

    const res = await ctx.app.request(`/abs/api/libraries/${lib.id}/authors`, {
      headers,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      authors: Array<{
        id: string;
        asin: string | null;
        name: string;
        lastFirst: string;
        addedAt: number;
        updatedAt: number;
        numBooks: number;
      }>;
    };
    const found = body.authors.find((a) => a.id === authorId);
    expect(found).toBeDefined();
    expect(found?.asin).toBeNull();
    expect(found?.lastFirst).toBe('Goodkind, Terry');
    expect(found?.addedAt).toBeGreaterThan(0);
    expect(found?.updatedAt).toBeGreaterThan(0);
    expect(found?.numBooks).toBe(1);
  });

  it('supports ?token= on /file/:ino/download and guards non-numeric ?limit on /personalized', async () => {
    await registerUser(ctx.app, 'admin', 'Password123!');
    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Password123!' }),
    });
    const loginBody = (await loginRes.json()) as { user: { token: string } };
    const accessToken = loginBody.user.token;
    const seeded = seedBook({ title: 'Token Download Book' });

    const dlRes = await ctx.app.request(
      `/abs/api/items/${seeded.bookId}/file/${seeded.trackId}/download?token=${encodeURIComponent(accessToken)}`
    );
    expect(dlRes.status).toBe(200);

    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const persRes = await ctx.app.request(`/abs/api/libraries/${lib.id}/personalized?limit=abc`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(persRes.status).toBe(200);
  });

  it('returns book-overall currentTime across ABS read routes for multi-track books and includes track 2+ at 0:00 in progress', async () => {
    await registerUser(ctx.app, 'admin', 'Password123!');
    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Password123!' }),
    });
    const loginBody = (await loginRes.json()) as { user: { token: string } };
    const headers = { Authorization: `Bearer ${loginBody.user.token}` };

    const { books, tracks } = await import('../src/db/schema');
    const lib = ctx.deps.db.select().from(libraries).all()[0]!;
    const nowIso = new Date().toISOString();
    const bookId = randomUUID();
    const t1Id = randomUUID();
    const t2Id = randomUUID();
    const t3Id = randomUUID();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        title: 'Multi-Track Saga',
        relativePath: 'Multi-Track Saga',
        isSingleFile: false,
        durationSec: 10_800,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    ctx.deps.db
      .insert(tracks)
      .values([
        {
          id: t1Id,
          bookId,
          trackIndex: 0,
          filename: '01.mp3',
          relativePath: 'Multi-Track Saga/01.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 3600,
          sizeBytes: 1000,
          mtimeMs: Date.now(),
          fingerprint: 'fp-t1',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: t2Id,
          bookId,
          trackIndex: 1,
          filename: '02.mp3',
          relativePath: 'Multi-Track Saga/02.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 3600,
          sizeBytes: 1000,
          mtimeMs: Date.now(),
          fingerprint: 'fp-t2',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: t3Id,
          bookId,
          trackIndex: 2,
          filename: '03.mp3',
          relativePath: 'Multi-Track Saga/03.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 3600,
          sizeBytes: 1000,
          mtimeMs: Date.now(),
          fingerprint: 'fp-t3',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .run();

    // Sync overall currentTime = 4500s (1h 15m -> track 2 at 900s)
    const patchRes = await ctx.app.request(`/abs/api/me/progress/${bookId}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentTime: 4500, isFinished: false }),
    });
    expect(patchRes.status).toBe(200);

    // GET /abs/api/me/progress/:id must return overall 4500s (not 900s)
    const getProgRes = await ctx.app.request(`/abs/api/me/progress/${bookId}`, { headers });
    expect(getProgRes.status).toBe(200);
    const progJson = (await getProgRes.json()) as { currentTime: number; progress: number };
    expect(progJson.currentTime).toBe(4500);
    expect(progJson.progress).toBeCloseTo(4500 / 10_800, 4);

    // GET /abs/api/me must also return overall 4500s
    const meRes = await ctx.app.request('/abs/api/me', { headers });
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as {
      mediaProgress: Array<{ libraryItemId: string; currentTime: number }>;
    };
    expect(meJson.mediaProgress.find((p) => p.libraryItemId === bookId)?.currentTime).toBe(4500);

    // POST /abs/api/items/:id/play must return overall 4500s
    const playRes = await ctx.app.request(`/abs/api/items/${bookId}/play`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(playRes.status).toBe(200);
    const playJson = (await playRes.json()) as { currentTime: number };
    expect(playJson.currentTime).toBe(4500);

    // Pausing at exactly 0:00 of Track 2 (overall 3600s) must remain in items-in-progress
    const patchTrack2Start = await ctx.app.request(`/abs/api/me/progress/${bookId}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentTime: 3600, isFinished: false }),
    });
    expect(patchTrack2Start.status).toBe(200);

    const inProgRes = await ctx.app.request('/abs/api/me/items-in-progress', { headers });
    expect(inProgRes.status).toBe(200);
    const inProgJson = (await inProgRes.json()) as {
      libraryItems: Array<{ id: string; userMediaProgress?: { currentTime: number } }>;
    };
    const found = inProgJson.libraryItems.find((i) => i.id === bookId);
    expect(found).toBeDefined();
    expect(found?.userMediaProgress?.currentTime).toBe(3600);

    // PATCH omitting currentTime on Track 2 must preserve overall 3600s (not rewind to Track 1)
    const patchNoTimeRes = await ctx.app.request(`/abs/api/me/progress/${bookId}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isFinished: false }),
    });
    expect(patchNoTimeRes.status).toBe(200);
    const afterNoTimeRes = await ctx.app.request(`/abs/api/me/progress/${bookId}`, { headers });
    const afterNoTimeJson = (await afterNoTimeRes.json()) as { currentTime: number };
    expect(afterNoTimeJson.currentTime).toBe(3600);

    // filter=progress.in-progress must include Track 2 at 0s (overall 3600s)
    const inProgFilter = Buffer.from('in-progress', 'utf8').toString('base64');
    const filteredRes = await ctx.app.request(
      `/abs/api/libraries/${lib.id}/items?filter=progress.${inProgFilter}`,
      { headers }
    );
    expect(filteredRes.status).toBe(200);
    const filteredJson = (await filteredRes.json()) as { results: Array<{ id: string }> };
    expect(filteredJson.results.some((b) => b.id === bookId)).toBe(true);

    // Resetting to 0s must exclude the book from /personalized Continue Listening
    await ctx.app.request(`/abs/api/me/progress/${bookId}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentTime: 0, isFinished: false }),
    });
    const persRes = await ctx.app.request(`/abs/api/libraries/${lib.id}/personalized`, { headers });
    expect(persRes.status).toBe(200);
    const persJson = (await persRes.json()) as Array<{
      id: string;
      entities: Array<{ id: string }>;
    }>;
    const continueShelf = persJson.find((s) => s.id === 'continue-listening');
    expect(continueShelf?.entities.some((e) => e.id === bookId)).toBeFalsy();
  });

  it('isolates ABS and native refresh tokens across surfaces and sanitizes listening-sessions pagination', async () => {
    await registerUser(ctx.app, 'admin', 'Password123!');

    // 1. ABS refresh token must be rejected by native /api/auth/refresh
    const absLogin = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-return-tokens': 'true' },
      body: JSON.stringify({ username: 'admin', password: 'Password123!' }),
    });
    expect(absLogin.status).toBe(200);
    const absLoginJson = (await absLogin.json()) as {
      user: { accessToken: string; refreshToken: string };
    };
    expect(absLoginJson.user.refreshToken).toBeTruthy();

    const escalateRes = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: absLoginJson.user.refreshToken, setCookies: false }),
    });
    expect(escalateRes.status).toBe(401);

    // 2. Native refresh token must be rejected by /abs/auth/refresh
    const nativeLogin = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Password123!', setCookies: false }),
    });
    expect(nativeLogin.status).toBe(200);
    const nativeLoginJson = (await nativeLogin.json()) as { refreshToken: string };

    const crossAbsRes = await ctx.app.request('/abs/auth/refresh', {
      method: 'POST',
      headers: { 'x-refresh-token': nativeLoginJson.refreshToken },
    });
    expect(crossAbsRes.status).toBe(401);

    // 3. Non-numeric pagination params on /abs/api/me/listening-sessions must not return null
    const sessionsRes = await ctx.app.request(
      '/abs/api/me/listening-sessions?itemsPerPage=abc&page=xyz',
      { headers: { Authorization: `Bearer ${absLoginJson.user.accessToken}` } }
    );
    expect(sessionsRes.status).toBe(200);
    const sessionsJson = (await sessionsRes.json()) as {
      page: number;
      itemsPerPage: number;
      numPages: number;
    };
    expect(sessionsJson.page).toBe(0);
    expect(sessionsJson.itemsPerPage).toBe(10);
    expect(typeof sessionsJson.numPages).toBe('number');

    // 4. Legacy pre-migration ABS JWT (omitting aud claim, backed by sessions.audience = 'abs')
    // must be rejected on native /api/* routes.
    const { signAccessToken } = await import('../src/lib/jwt');
    const { sessions: sessionsTable, users: usersTable } = await import('../src/db/schema');
    const adminRow = ctx.deps.db.select().from(usersTable).all()[0]!;
    const absSession = ctx.deps.db
      .select()
      .from(sessionsTable)
      .all()
      .find((s) => s.audience === 'abs')!;
    expect(absSession).toBeDefined();
    const legacyAbsJwt = await signAccessToken(
      {
        userId: adminRow.id,
        sessionId: absSession.id,
        username: adminRow.username,
        role: adminRow.role,
      },
      ctx.config.JWT_SECRET,
      3600
    );
    const nativeMeRes = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${legacyAbsJwt}` },
    });
    expect(nativeMeRes.status).toBe(401);
  });

  it('returns 400 (not 500) when JSON null body is sent to ABS session sync or local session routes', async () => {
    await registerUser(ctx.app, 'admin', 'Password123!');
    const loginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Password123!' }),
    });
    const token = ((await loginRes.json()) as { user: { token: string } }).user.token;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const seeded = seedBook({ title: 'Null Body Sync Test' });

    const playRes = await ctx.app.request(`/abs/api/items/${seeded.bookId}/play`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    expect(playRes.status).toBe(200);
    const { id: sessionId } = (await playRes.json()) as { id: string };

    const syncNullRes = await ctx.app.request(`/abs/api/session/${sessionId}/sync`, {
      method: 'POST',
      headers,
      body: 'null',
    });
    expect(syncNullRes.status).toBe(400);

    const localNullRes = await ctx.app.request('/abs/api/session/local', {
      method: 'POST',
      headers,
      body: 'null',
    });
    expect(localNullRes.status).toBe(400);

    const closeNullRes = await ctx.app.request(`/abs/api/session/${sessionId}/close`, {
      method: 'POST',
      headers,
      body: 'null',
    });
    expect(closeNullRes.status).toBe(200);

    for (const invalidBody of ['null', '[]']) {
      const loginNullRes = await ctx.app.request('/abs/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: invalidBody,
      });
      expect(loginNullRes.status).toBe(400);

      const progressNullRes = await ctx.app.request(`/abs/api/me/progress/${seeded.bookId}`, {
        method: 'PATCH',
        headers,
        body: invalidBody,
      });
      expect(progressNullRes.status).toBe(400);

      const createBmNullRes = await ctx.app.request(`/abs/api/me/item/${seeded.bookId}/bookmark`, {
        method: 'POST',
        headers,
        body: invalidBody,
      });
      expect(createBmNullRes.status).toBe(400);

      const patchBmNullRes = await ctx.app.request(`/abs/api/me/item/${seeded.bookId}/bookmark`, {
        method: 'PATCH',
        headers,
        body: invalidBody,
      });
      expect(patchBmNullRes.status).toBe(400);
    }
  });
});
