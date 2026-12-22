import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCoverImage, createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

interface UserDto {
  id: string;
  username: string;
  role: 'admin' | 'user';
  isActive: boolean;
  permissions: {
    canAccessAllLibraries: boolean;
    canDownload: boolean;
    canAccessExplicit: boolean;
    allowedLibraryIds: string[];
  };
  createdAt: string;
}

async function readSseChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs = 2000
): Promise<string> {
  const timer = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('SSE read timed out')), timeoutMs)
  );
  const res = await Promise.race([reader.read(), timer]);
  return res.value ? new TextDecoder().decode(res.value) : '';
}

interface ParsedSseEvent {
  event: string;
  data: unknown;
}

async function collectSseEventsUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (events: ParsedSseEvent[]) => boolean,
  timeoutMs = 5000
): Promise<ParsedSseEvent[]> {
  const events: ParsedSseEvent[] = [];
  let buffer = '';
  const deadline = Date.now() + timeoutMs;

  while (!predicate(events)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(
        `Timed out waiting for SSE events. Collected: ${events.map((e) => e.event).join(', ')}`
      );
    }
    const chunk = await readSseChunk(reader, remaining);
    if (!chunk) break;
    buffer += chunk;

    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length > 0) {
        events.push({
          event: eventName,
          data: JSON.parse(dataLines.join('\n')),
        });
      }
    }
  }

  return events;
}

async function setupMultiLibraryFixture(ctx: TestContext) {
  const admin = await registerUser(ctx.app, 'admin_user', 'password1234', 'Admin Browser');
  const listener = await registerUser(ctx.app, 'listener_user', 'password1234', 'Listener App');
  const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
  const listenerHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };

  // Default library = lib1
  const libsRes = await ctx.app.request('/api/libraries', { headers: adminHeaders });
  expect(libsRes.status).toBe(200);
  const libsBody = (await libsRes.json()) as { items: Array<{ id: string; name: string }> };
  const lib1Id = libsBody.items[0]!.id;

  // Create second library = lib2
  const lib2Dir = join(ctx.rootDir, 'library-two');
  mkdirSync(lib2Dir, { recursive: true });
  const createLib2Res = await ctx.app.request('/api/libraries', {
    method: 'POST',
    headers: { ...adminHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Restricted Library',
      icon: 'shield',
      folders: [{ fullPath: lib2Dir }],
    }),
  });
  expect(createLib2Res.status).toBe(201);
  const lib2Body = (await createLib2Res.json()) as { id: string };
  const lib2Id = lib2Body.id;

  // Book 1 (clean, lib1)
  const b1Dir = join(ctx.audiobooksDir, 'Alice Author', 'Clean Adventure');
  await createMp3Fixture(join(b1Dir, '01 - Intro.mp3'), {
    title: 'Intro',
    album: 'Clean Adventure',
    artist: 'Alice Author',
    track: '1',
  });
  await createCoverImage(join(b1Dir, 'cover.jpg'), 'blue');
  writeFileSync(
    join(b1Dir, 'metadata.json'),
    JSON.stringify({ title: 'Clean Adventure', authors: ['Alice Author'] })
  );

  // Book 2 (explicit, lib1)
  const b2Dir = join(ctx.audiobooksDir, 'Eve Explicit', 'Explicit Tale');
  await createMp3Fixture(join(b2Dir, '01 - Chapter 1.mp3'), {
    title: 'Chapter 1',
    album: 'Explicit Tale',
    artist: 'Eve Explicit',
    track: '1',
  });
  await createCoverImage(join(b2Dir, 'cover.jpg'), 'red');
  writeFileSync(
    join(b2Dir, 'metadata.json'),
    JSON.stringify({ title: 'Explicit Tale', authors: ['Eve Explicit'], explicit: true })
  );

  // Book 3 (clean, lib2)
  const b3Dir = join(lib2Dir, 'Bob Secret', 'Hidden Galaxy');
  await createMp3Fixture(join(b3Dir, '01 - Launch.mp3'), {
    title: 'Launch',
    album: 'Hidden Galaxy',
    artist: 'Bob Secret',
    track: '1',
  });
  await createCoverImage(join(b3Dir, 'cover.jpg'), 'green');
  writeFileSync(
    join(b3Dir, 'metadata.json'),
    JSON.stringify({ title: 'Hidden Galaxy', authors: ['Bob Secret'] })
  );

  // Scan all libraries
  const scanRes = await ctx.app.request('/api/admin/scan', {
    method: 'POST',
    headers: adminHeaders,
  });
  expect(scanRes.status).toBe(200);

  const allBooksRes = await ctx.app.request('/api/books', { headers: adminHeaders });
  expect(allBooksRes.status).toBe(200);
  const allBooks = (
    (await allBooksRes.json()) as {
      items: Array<{ id: string; title: string; libraryId: string }>;
    }
  ).items;

  const cleanLib1 = allBooks.find((b) => b.title === 'Clean Adventure')!;
  const explicitLib1 = allBooks.find((b) => b.title === 'Explicit Tale')!;
  const cleanLib2 = allBooks.find((b) => b.title === 'Hidden Galaxy')!;

  expect(cleanLib1).toBeTruthy();
  expect(explicitLib1).toBeTruthy();
  expect(cleanLib2).toBeTruthy();

  // Set series, narrators, and explicit flag cleanly via PATCH
  const patch1 = await ctx.app.request(`/api/books/${cleanLib1.id}`, {
    method: 'PATCH',
    headers: { ...adminHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      narrator: 'Nora Clean',
      series: 'Alpha Series',
      seriesIndex: '1',
      explicit: false,
    }),
  });
  expect(patch1.status).toBe(200);

  const patch2 = await ctx.app.request(`/api/books/${explicitLib1.id}`, {
    method: 'PATCH',
    headers: { ...adminHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      narrator: 'Nate Explicit',
      series: 'Beta Explicit Series',
      seriesIndex: '1',
      explicit: true,
    }),
  });
  expect(patch2.status).toBe(200);

  const patch3 = await ctx.app.request(`/api/books/${cleanLib2.id}`, {
    method: 'PATCH',
    headers: { ...adminHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      narrator: 'Nick Secret',
      series: 'Gamma Secret Series',
      seriesIndex: '1',
      explicit: false,
    }),
  });
  expect(patch3.status).toBe(200);

  // Fetch full details to grab track IDs and relation IDs
  const detail = async (id: string) => {
    const r = await ctx.app.request(`/api/books/${id}`, { headers: adminHeaders });
    return (await r.json()) as {
      id: string;
      authors: Array<{ id: string; name: string }>;
      narrators: Array<{ id: string; name: string }>;
      seriesList: Array<{ id: string; name: string }>;
      tracks: Array<{ id: string; filename: string }>;
    };
  };

  return {
    admin,
    listener,
    adminHeaders,
    listenerHeaders,
    lib1Id,
    lib2Id,
    cleanLib1: await detail(cleanLib1.id),
    explicitLib1: await detail(explicitLib1.id),
    cleanLib2: await detail(cleanLib2.id),
  };
}

describe('Tier 1 Granular RBAC', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('gives newly registered users full default permissions', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'first_admin');
    const user = await registerUser(ctx.app, 'normal_user');

    const meRes = await ctx.app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${user.body.accessToken}` },
    });
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as { user: UserDto };
    expect(meBody.user.role).toBe('user');
    expect(meBody.user.isActive).toBe(true);
    expect(meBody.user.permissions).toEqual({
      canAccessAllLibraries: true,
      canDownload: true,
      canAccessExplicit: true,
      allowedLibraryIds: [],
    });

    const listUsersRes = await ctx.app.request('/api/admin/users', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(listUsersRes.status).toBe(200);
    const listBody = (await listUsersRes.json()) as { users: UserDto[] };
    expect(listBody.users).toHaveLength(2);
    expect(listBody.users[1]!.isActive).toBe(true);
    expect(listBody.users[1]!.permissions.canDownload).toBe(true);
  });

  it('enforces per-library scoping across list, direct-ID, browse, stats, progress, bookmarks, and ETags', async () => {
    ctx = createTestContext();
    const fx = await setupMultiLibraryFixture(ctx);

    // Record progress + listening session + bookmark on lib2 book BEFORE restricting
    const progBefore = await ctx.app.request(`/api/books/${fx.cleanLib2.id}/progress`, {
      method: 'PUT',
      headers: { ...fx.listenerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ positionSec: 1, isFinished: false }),
    });
    expect(progBefore.status).toBe(200);

    const bmBefore = await ctx.app.request(`/api/books/${fx.cleanLib2.id}/bookmarks`, {
      method: 'POST',
      headers: { ...fx.listenerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeSec: 0.5, title: 'Before restriction' }),
    });
    expect(bmBefore.status).toBe(201);
    const bmId = ((await bmBefore.json()) as { bookmark: { id: string } }).bookmark.id;

    const sessBefore = await ctx.app.request(`/api/stats/sessions/${crypto.randomUUID()}`, {
      method: 'PUT',
      headers: { ...fx.listenerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookId: fx.cleanLib2.id,
        startedAt: '2026-11-27T08:00:00.000Z',
        endedAt: '2026-11-27T08:01:00.000Z',
        timeListeningSec: 60,
      }),
    });
    expect(sessBefore.status).toBe(200);

    // Grab ETag for GET /api/books before restricting
    const booksPreRes = await ctx.app.request('/api/books', { headers: fx.listenerHeaders });
    expect(booksPreRes.status).toBe(200);
    const preEtag = booksPreRes.headers.get('etag')!;
    expect(((await booksPreRes.json()) as { total: number }).total).toBe(3);

    // Restrict listener to lib1 only
    const patchRes = await ctx.app.request(`/api/admin/users/${fx.listener.body.user.id}`, {
      method: 'PATCH',
      headers: { ...fx.adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        canAccessAllLibraries: false,
        allowedLibraryIds: [fx.lib1Id],
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchedUser = ((await patchRes.json()) as { user: UserDto }).user;
    expect(patchedUser.permissions.canAccessAllLibraries).toBe(false);
    expect(patchedUser.permissions.allowedLibraryIds).toEqual([fx.lib1Id]);

    // 1. ETag invalidates immediately (must NOT return 304 for old ETag)
    const booksPostRes = await ctx.app.request('/api/books', {
      headers: { ...fx.listenerHeaders, 'If-None-Match': preEtag },
    });
    expect(booksPostRes.status).toBe(200);
    const postBooks = (await booksPostRes.json()) as {
      total: number;
      items: Array<{ id: string }>;
    };
    expect(postBooks.total).toBe(2);
    expect(postBooks.items.map((b) => b.id)).not.toContain(fx.cleanLib2.id);

    // 2. Libraries list & direct library endpoint
    const libsRes = await ctx.app.request('/api/libraries', { headers: fx.listenerHeaders });
    expect(libsRes.status).toBe(200);
    const libsJson = (await libsRes.json()) as { items: Array<{ id: string }> };
    expect(libsJson.items.map((l) => l.id)).toEqual([fx.lib1Id]);

    const lib2Get = await ctx.app.request(`/api/libraries/${fx.lib2Id}`, {
      headers: fx.listenerHeaders,
    });
    expect(lib2Get.status).toBe(404);

    // 3. Direct book, cover, files, stream, progress, bookmarks, download-check for lib2 return 404 / missing
    expect(
      (await ctx.app.request(`/api/books/${fx.cleanLib2.id}`, { headers: fx.listenerHeaders }))
        .status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/books/${fx.cleanLib2.id}/cover`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/books/${fx.cleanLib2.id}/files`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/tracks/${fx.cleanLib2.tracks[0]!.id}/stream`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/books/${fx.cleanLib2.id}/progress`, {
          method: 'PUT',
          headers: { ...fx.listenerHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ positionSec: 1.2 }),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/books/${fx.cleanLib2.id}/bookmarks`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/books/${fx.cleanLib2.id}/bookmarks/${bmId}`, {
          method: 'DELETE',
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);

    const dlCheckRes = await ctx.app.request('/api/books/download-check', {
      method: 'POST',
      headers: { ...fx.listenerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookIds: [fx.cleanLib1.id, fx.cleanLib2.id] }),
    });
    expect(dlCheckRes.status).toBe(200);
    const dlCheck = (await dlCheckRes.json()) as {
      items: Record<string, { status: string }>;
    };
    expect(dlCheck.items[fx.cleanLib1.id]!.status).toBe('ok');
    expect(dlCheck.items[fx.cleanLib2.id]!.status).toBe('missing');

    // 4. Progress delta sync & stats exclude lib2
    const deltaRes = await ctx.app.request('/api/progress', { headers: fx.listenerHeaders });
    expect(deltaRes.status).toBe(200);
    const deltaJson = (await deltaRes.json()) as { items: Array<{ bookId: string }> };
    expect(deltaJson.items.map((p) => p.bookId)).not.toContain(fx.cleanLib2.id);

    const statsRes = await ctx.app.request('/api/stats/me', { headers: fx.listenerHeaders });
    expect(statsRes.status).toBe(200);
    const statsJson = (await statsRes.json()) as { trackedListeningSec: number };
    expect(statsJson.trackedListeningSec).toBe(0);

    // 5. Browse series, authors, narrators exclude lib2 entities
    const seriesList = (await (
      await ctx.app.request('/api/series', { headers: fx.listenerHeaders })
    ).json()) as { items: Array<{ id: string; name: string }> };
    expect(seriesList.items.map((s) => s.name)).not.toContain('Gamma Secret Series');

    expect(
      (
        await ctx.app.request(`/api/series/${fx.cleanLib2.seriesList[0]!.id}`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/authors/${fx.cleanLib2.authors[0]!.id}`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/narrators/${fx.cleanLib2.narrators[0]!.id}`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);

    // 6. Empty allowedLibraryIds returns empty results without SQL errors
    const emptyPatch = await ctx.app.request(`/api/admin/users/${fx.listener.body.user.id}`, {
      method: 'PATCH',
      headers: { ...fx.adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        canAccessAllLibraries: false,
        allowedLibraryIds: [],
      }),
    });
    expect(emptyPatch.status).toBe(200);
    expect(
      (
        (await (
          await ctx.app.request('/api/libraries', { headers: fx.listenerHeaders })
        ).json()) as { items: unknown[] }
      ).items
    ).toHaveLength(0);
    expect(
      (
        (await (await ctx.app.request('/api/books', { headers: fx.listenerHeaders })).json()) as {
          total: number;
        }
      ).total
    ).toBe(0);
    expect(
      (
        (await (await ctx.app.request('/api/series', { headers: fx.listenerHeaders })).json()) as {
          items: unknown[];
        }
      ).items
    ).toHaveLength(0);
    expect(
      (
        (await (await ctx.app.request('/api/authors', { headers: fx.listenerHeaders })).json()) as {
          items: unknown[];
        }
      ).items
    ).toHaveLength(0);
    expect(
      (
        (await (
          await ctx.app.request('/api/narrators', { headers: fx.listenerHeaders })
        ).json()) as { items: unknown[] }
      ).items
    ).toHaveLength(0);
    expect((await ctx.app.request('/api/stats/me', { headers: fx.listenerHeaders })).status).toBe(
      200
    );
  });

  it('enforces canAccessExplicit across list, search, browse, library counts, and direct access', async () => {
    ctx = createTestContext();
    const fx = await setupMultiLibraryFixture(ctx);

    const patchRes = await ctx.app.request(`/api/admin/users/${fx.listener.body.user.id}`, {
      method: 'PATCH',
      headers: { ...fx.adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ canAccessExplicit: false }),
    });
    expect(patchRes.status).toBe(200);

    // Books list & search hide explicit book
    const booksRes = await ctx.app.request('/api/books', { headers: fx.listenerHeaders });
    const booksBody = (await booksRes.json()) as { items: Array<{ id: string }> };
    expect(booksBody.items.map((b) => b.id)).toContain(fx.cleanLib1.id);
    expect(booksBody.items.map((b) => b.id)).toContain(fx.cleanLib2.id);
    expect(booksBody.items.map((b) => b.id)).not.toContain(fx.explicitLib1.id);

    const searchRes = await ctx.app.request('/api/books?search=Explicit', {
      headers: fx.listenerHeaders,
    });
    expect(((await searchRes.json()) as { total: number }).total).toBe(0);

    // Library bookCount for lib1 reflects 1 accessible book (not 2)
    const lib1Res = await ctx.app.request(`/api/libraries/${fx.lib1Id}`, {
      headers: fx.listenerHeaders,
    });
    expect(((await lib1Res.json()) as { bookCount: number }).bookCount).toBe(1);

    // Direct access to explicit book & its track/series/author/narrator returns 404
    expect(
      (await ctx.app.request(`/api/books/${fx.explicitLib1.id}`, { headers: fx.listenerHeaders }))
        .status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/tracks/${fx.explicitLib1.tracks[0]!.id}/stream`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/series/${fx.explicitLib1.seriesList[0]!.id}`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/authors/${fx.explicitLib1.authors[0]!.id}`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/narrators/${fx.explicitLib1.narrators[0]!.id}`, {
          headers: fx.listenerHeaders,
        })
      ).status
    ).toBe(404);

    // Admin still sees the explicit book
    const adminBookRes = await ctx.app.request(`/api/books/${fx.explicitLib1.id}`, {
      headers: fx.adminHeaders,
    });
    expect(adminBookRes.status).toBe(200);
  });

  it('enforces canDownload on track, book file, and batch ZIP downloads while allowing streaming', async () => {
    ctx = createTestContext();
    const fx = await setupMultiLibraryFixture(ctx);

    const patchRes = await ctx.app.request(`/api/admin/users/${fx.listener.body.user.id}`, {
      method: 'PATCH',
      headers: { ...fx.adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ canDownload: false }),
    });
    expect(patchRes.status).toBe(200);

    // Streaming remains allowed
    const streamRes = await ctx.app.request(`/api/tracks/${fx.cleanLib1.tracks[0]!.id}/stream`, {
      headers: fx.listenerHeaders,
    });
    expect(streamRes.status).toBe(200);

    // Track download is blocked with 403
    const trackDlRes = await ctx.app.request(`/api/tracks/${fx.cleanLib1.tracks[0]!.id}/download`, {
      headers: fx.listenerHeaders,
    });
    expect(trackDlRes.status).toBe(403);

    // Book file download is blocked with 403
    const filesRes = await ctx.app.request(`/api/books/${fx.cleanLib1.id}/files`, {
      headers: fx.listenerHeaders,
    });
    expect(filesRes.status).toBe(200);
    const filesBody = (await filesRes.json()) as {
      libraryFiles: Array<{ relativePath: string }>;
    };
    const fileDlRes = await ctx.app.request(
      `/api/books/${fx.cleanLib1.id}/files/download?path=${encodeURIComponent(filesBody.libraryFiles[0]!.relativePath)}`,
      { headers: fx.listenerHeaders }
    );
    expect(fileDlRes.status).toBe(403);

    // Batch ZIP download is blocked with 403
    const batchDlRes = await ctx.app.request('/api/books/batch/download', {
      method: 'POST',
      headers: { ...fx.listenerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookIds: [fx.cleanLib1.id] }),
    });
    expect(batchDlRes.status).toBe(403);

    // Admin can still download
    const adminDlRes = await ctx.app.request(`/api/tracks/${fx.cleanLib1.tracks[0]!.id}/download`, {
      headers: fx.adminHeaders,
    });
    expect(adminDlRes.status).toBe(200);
  });

  it('suspends accounts cleanly (revokes sessions, blocks login & refresh) and enforces admin guardrails', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'root_admin', 'password1234');
    const listener = await registerUser(ctx.app, 'target_user', 'password1234');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const listenerHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };

    // Guardrails: cannot self-demote or self-disable
    const selfDemote = await ctx.app.request(`/api/admin/users/${admin.body.user.id}`, {
      method: 'PATCH',
      headers: { ...adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'user' }),
    });
    expect(selfDemote.status).toBe(400);

    const selfDisable = await ctx.app.request(`/api/admin/users/${admin.body.user.id}`, {
      method: 'PATCH',
      headers: { ...adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    });
    expect(selfDisable.status).toBe(400);

    // Invalid library ID returns 400
    const badLib = await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
      method: 'PATCH',
      headers: { ...adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        canAccessAllLibraries: false,
        allowedLibraryIds: [crypto.randomUUID()],
      }),
    });
    expect(badLib.status).toBe(400);

    // Suspend listener -> revokes active session immediately
    const disableRes = await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
      method: 'PATCH',
      headers: { ...adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    });
    expect(disableRes.status).toBe(200);

    const meAfterDisable = await ctx.app.request('/api/auth/me', { headers: listenerHeaders });
    expect(meAfterDisable.status).toBe(401);

    const loginDisabled = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'target_user', password: 'password1234' }),
    });
    expect(loginDisabled.status).toBe(403);

    const refreshDisabled = await ctx.app.request('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: listener.body.refreshToken }),
    });
    expect(refreshDisabled.status).toBe(401);

    // Re-enable listener and promote to admin -> can login and access admin routes
    const enablePromote = await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
      method: 'PATCH',
      headers: { ...adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: true, role: 'admin' }),
    });
    expect(enablePromote.status).toBe(200);

    const loginEnabled = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'target_user',
        password: 'password1234',
        setCookies: false,
      }),
    });
    expect(loginEnabled.status).toBe(200);
    const promotedTokens = (await loginEnabled.json()) as { accessToken: string };
    const promotedHeaders = { Authorization: `Bearer ${promotedTokens.accessToken}` };

    const usersByPromoted = await ctx.app.request('/api/admin/users', { headers: promotedHeaders });
    expect(usersByPromoted.status).toBe(200);

    // Promoted admin can demote root_admin (since promoted admin remains active)
    const demoteOther = await ctx.app.request(`/api/admin/users/${admin.body.user.id}`, {
      method: 'PATCH',
      headers: { ...promotedHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'user' }),
    });
    expect(demoteOther.status).toBe(200);
  });

  it('filters SSE library events by user library scope and delivers user_updated events', async () => {
    ctx = createTestContext();
    const fx = await setupMultiLibraryFixture(ctx);

    await ctx.app.request(`/api/admin/users/${fx.listener.body.user.id}`, {
      method: 'PATCH',
      headers: { ...fx.adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        canAccessAllLibraries: false,
        allowedLibraryIds: [fx.lib1Id],
      }),
    });

    const abortCtrl = new AbortController();
    const sseRes = await ctx.app.request('/api/events', {
      headers: fx.listenerHeaders,
      signal: abortCtrl.signal,
    });
    expect(sseRes.status).toBe(200);
    const reader = sseRes.body!.getReader();

    try {
      const firstChunk = await readSseChunk(reader);
      expect(firstChunk).toContain('event: connected');

      // Emit library_updated for disallowed lib2 (should be filtered out) then allowed lib1
      ctx.deps.events.emitLibraryUpdated('scan', undefined, fx.lib2Id);
      ctx.deps.events.emitLibraryUpdated('scan', undefined, fx.lib1Id);

      // Update listener permissions -> emits user_updated
      await ctx.app.request(`/api/admin/users/${fx.listener.body.user.id}`, {
        method: 'PATCH',
        headers: { ...fx.adminHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ canDownload: false }),
      });

      const collected = await collectSseEventsUntil(
        reader,
        (evts) =>
          evts.some((e) => e.event === 'library_updated') &&
          evts.some((e) => e.event === 'user_updated')
      );

      const libEvents = collected
        .filter((e) => e.event === 'library_updated')
        .map((e) => e.data as { libraryId: string | null });
      expect(libEvents.some((d) => d.libraryId === fx.lib2Id)).toBe(false);
      expect(libEvents.some((d) => d.libraryId === fx.lib1Id)).toBe(true);

      const userEvent = collected.find((e) => e.event === 'user_updated');
      expect(userEvent?.data).toEqual({ isActive: true });
    } finally {
      abortCtrl.abort();
      await reader.cancel().catch(() => {});
    }
  });
});
