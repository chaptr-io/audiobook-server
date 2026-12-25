import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { eq } from 'drizzle-orm';
import {
  activityLog,
  authors,
  books,
  libraries,
  libraryFolders,
  progress,
  tracks,
  userRemoteSyncSettings,
} from '../src/db/schema';
import { fetchWithPinnedDns } from '../src/lib/url-safety';
import { exportUserData } from '../src/services/user-data-sync';
import {
  SYNC_MAX_IMAGE_BYTES,
  writeSyncAuthorImageBytes,
  writeSyncBookCoverBytes,
} from '../src/services/user-data-sync-assets';
import {
  executeRemoteSyncWithToken,
  RemoteSyncAlreadyRunningError,
  RemoteSyncError,
  type SerializedUserRemoteSyncSettings,
} from '../src/services/user-remote-sync';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.byteLength, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const payload = Buffer.concat([typeBuf, Buffer.from(data)]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(payload), 0);
  return Buffer.concat([len, payload, crcBuf]);
}

/** Builds a minimal valid 1x1 RGB PNG with distinct pixel values so every fixture has a unique SHA-256. */
function createSolidPng(r: number, g: number, b: number): Buffer<ArrayBuffer> {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); // width = 1
  ihdr.writeUInt32BE(1, 4); // height = 1
  ihdr[8] = 8; // bit depth = 8
  ihdr[9] = 2; // color type = truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const rawScanline = Buffer.from([0, r, g, b]);
  const idat = deflateSync(rawScanline);
  const combined = Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
  const copy = Buffer.alloc(combined.byteLength);
  combined.copy(copy);
  return copy;
}

const PNG_RED = createSolidPng(220, 40, 40);
const PNG_BLUE = createSolidPng(40, 80, 220);
const PNG_GREEN = createSolidPng(40, 200, 90);
const PNG_GOLD = createSolidPng(235, 185, 30);

function seedBook(
  ctx: TestContext,
  opts: {
    id: string;
    trackId: string;
    title: string;
    author?: string;
    relativePath: string;
    fingerprint: string;
    asin?: string;
    updatedAt?: string;
  }
) {
  const lib = ctx.deps.db.select().from(libraries).limit(1).get()!;
  const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
  const now = opts.updatedAt ?? '2026-03-01T10:00:00.000Z';

  mkdirSync(join(folder.fullPath, opts.relativePath), { recursive: true });

  ctx.deps.db
    .insert(books)
    .values({
      id: opts.id,
      libraryId: lib.id,
      folderId: folder.id,
      title: opts.title,
      author: opts.author ?? 'Test Author',
      relativePath: opts.relativePath,
      asin: opts.asin ?? null,
      durationSec: 3600,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  ctx.deps.db
    .insert(tracks)
    .values({
      id: opts.trackId,
      bookId: opts.id,
      folderId: folder.id,
      relativePath: `${opts.relativePath}/book.m4b`,
      filename: 'book.m4b',
      title: 'Part 1',
      trackIndex: 0,
      durationSec: 3600,
      sizeBytes: 1024,
      mtimeMs: Date.now(),
      fingerprint: opts.fingerprint,
      mimeType: 'audio/mp4',
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function seedAuthor(
  ctx: TestContext,
  opts: { id: string; name: string; bio?: string | null; updatedAt?: string }
) {
  const ts = opts.updatedAt ?? '2026-03-01T10:00:00.000Z';
  ctx.deps.db
    .insert(authors)
    .values({
      id: opts.id,
      name: opts.name,
      nameLower: opts.name.trim().toLowerCase(),
      bio: opts.bio ?? null,
      createdAt: ts,
      updatedAt: ts,
    })
    .run();
}

/**
 * Mirrors `createPinnedRemoteSyncFetch` by routing outbound requests through real
 * `fetchWithPinnedDns` pinned to `127.0.0.1` over real TCP sockets to a live `Bun.serve` peer.
 */
function createLoopbackPinnedFetch(): NonNullable<TestContext['deps']['fetchFn']> {
  return (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }
    const body =
      typeof init?.body === 'string' || init?.body instanceof Uint8Array ? init.body : undefined;
    return fetchWithPinnedDns(url, ['127.0.0.1'], {
      method: init?.method,
      headers,
      body,
      signal: init?.signal ?? undefined,
    });
  };
}

function wireInProcessRemote(localCtx: TestContext, remoteCtx: TestContext) {
  localCtx.deps.fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    );
    return remoteCtx.app.request(`${url.pathname}${url.search}`, {
      method: init?.method ?? 'GET',
      headers: init?.headers,
      body: init?.body,
      signal: init?.signal ?? undefined,
    });
  }) as typeof fetch;
}

describe('S2S Real HTTP Transport, Binary Assets, Gzip Limits & Auto-Sync Boundaries', () => {
  const contexts: TestContext[] = [];

  function makeCtx(envOverrides: Record<string, string> = {}): TestContext {
    const ctx = createTestContext(envOverrides);
    contexts.push(ctx);
    return ctx;
  }

  afterEach(() => {
    while (contexts.length > 0) {
      contexts.pop()?.cleanup();
    }
  });

  it('executes bi-directional S2S sync over two real Bun.serve HTTP instances with gzipped POST and binary cover/author transfers', async () => {
    const ctxA = makeCtx();
    const ctxB = makeCtx();

    const adminA = await registerUser(ctxA.app, 'alice', 'PassAlpha123!');
    await registerUser(ctxB.app, 'alice', 'PassBravo456!');

    // Seed two matched books across Server A and Server B with distinct local IDs
    seedBook(ctxA, {
      id: 'a-book-push',
      trackId: 'a-track-push',
      title: 'Push Cover Book',
      relativePath: 'Author Push/Push Cover Book',
      fingerprint: 'fp-real-http-push',
      asin: 'B00REALPUSH',
    });
    seedBook(ctxB, {
      id: 'b-book-push',
      trackId: 'b-track-push',
      title: 'Push Cover Book',
      relativePath: 'Lib/Push Cover Book',
      fingerprint: 'fp-real-http-push',
      asin: 'B00REALPUSH',
    });

    seedBook(ctxA, {
      id: 'a-book-pull',
      trackId: 'a-track-pull',
      title: 'Pull Cover Book',
      relativePath: 'Author Pull/Pull Cover Book',
      fingerprint: 'fp-real-http-pull',
      asin: 'B00REALPULL',
    });
    seedBook(ctxB, {
      id: 'b-book-pull',
      trackId: 'b-track-pull',
      title: 'Pull Cover Book',
      relativePath: 'Lib/Pull Cover Book',
      fingerprint: 'fp-real-http-pull',
      asin: 'B00REALPULL',
    });

    // Seed covers on opposite servers so bidirectional sync both pulls and pushes over TCP
    const coverA = await writeSyncBookCoverBytes(ctxA.deps, 'a-book-push', PNG_RED, {
      mime: 'image/png',
      coverUpdatedAt: '2026-03-10T12:00:00.000Z',
    });
    const coverB = await writeSyncBookCoverBytes(ctxB.deps, 'b-book-pull', PNG_BLUE, {
      mime: 'image/png',
      coverUpdatedAt: '2026-03-10T13:00:00.000Z',
    });
    expect(coverA).not.toBeNull();
    expect(coverB).not.toBeNull();

    // Seed matched authors with long bios (>1024 bytes total JSON so gzipped POST /import triggers)
    const longBioA = `Long biography pushed from Server A. ${'Alpha chapter notes. '.repeat(80)}`;
    const longBioB = `Long biography pulled from Server B. ${'Bravo chapter notes. '.repeat(80)}`;
    seedAuthor(ctxA, {
      id: 'a-author-push',
      name: 'Author Push',
      bio: longBioA,
      updatedAt: '2026-03-11T10:00:00.000Z',
    });
    seedAuthor(ctxB, {
      id: 'b-author-push',
      name: 'Author Push',
      bio: null,
      updatedAt: '2026-03-01T10:00:00.000Z',
    });
    seedAuthor(ctxA, {
      id: 'a-author-pull',
      name: 'Author Pull',
      bio: null,
      updatedAt: '2026-03-01T10:00:00.000Z',
    });
    seedAuthor(ctxB, {
      id: 'b-author-pull',
      name: 'Author Pull',
      bio: longBioB,
      updatedAt: '2026-03-11T11:00:00.000Z',
    });

    const portraitA = writeSyncAuthorImageBytes(ctxA.deps, 'a-author-push', PNG_GREEN, {
      mtimeMs: Date.parse('2026-03-11T10:00:00.000Z'),
    });
    const portraitB = writeSyncAuthorImageBytes(ctxB.deps, 'b-author-pull', PNG_GOLD, {
      mtimeMs: Date.parse('2026-03-11T11:00:00.000Z'),
    });
    expect(portraitA).not.toBeNull();
    expect(portraitB).not.toBeNull();

    // Record raw HTTP requests arriving on Server B over real TCP sockets
    const serverBRequests: Array<{
      method: string;
      pathname: string;
      host: string | null;
      contentEncoding: string | null;
      acceptEncoding: string | null;
    }> = [];

    const serverA = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (req) => ctxA.app.fetch(req),
    });
    const serverB = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (req) => {
        const parsed = new URL(req.url);
        serverBRequests.push({
          method: req.method,
          pathname: parsed.pathname,
          host: req.headers.get('host'),
          contentEncoding: req.headers.get('content-encoding'),
          acceptEncoding: req.headers.get('accept-encoding'),
        });
        return ctxB.app.fetch(req);
      },
    });

    try {
      // Pin Server A's outbound sync client through real fetchWithPinnedDns -> 127.0.0.1
      ctxA.deps.fetchFn = createLoopbackPinnedFetch();

      // SSRF invariant: targeting loopback 127.0.0.1 directly must still be rejected with 400
      const loopbackRejected = await fetch(
        `http://127.0.0.1:${serverA.port}/api/user-data/remote-sync`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${adminA.body.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            remoteUrl: `http://127.0.0.1:${serverB.port}`,
            username: 'alice',
            password: 'PassBravo456!',
            direction: 'bidirectional',
            categories: ['bookCovers', 'authorSeriesProfiles'],
          }),
        }
      );
      expect(loopbackRejected.status).toBe(400);

      // Run real TCP/HTTP bi-directional sync targeting peer-b.internal (pinned to 127.0.0.1)
      const remoteHost = `peer-b.internal:${serverB.port}`;
      const syncRes = await fetch(`http://127.0.0.1:${serverA.port}/api/user-data/remote-sync`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminA.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          remoteUrl: `http://${remoteHost}`,
          username: 'alice',
          password: 'PassBravo456!',
          direction: 'bidirectional',
          categories: ['progress', 'bookCovers', 'authorSeriesProfiles'],
        }),
      });
      expect(syncRes.status).toBe(200);
      const syncBody = (await syncRes.json()) as {
        pullResult: {
          stats: {
            bookCovers: { created: number; updated: number; skipped: number };
            authorSeriesProfiles: { created: number; updated: number; skipped: number };
          };
        };
        pushResult: {
          stats: {
            bookCovers: { created: number; updated: number; skipped: number };
            authorSeriesProfiles: { created: number; updated: number; skipped: number };
          };
        };
      };

      expect(syncBody.pullResult.stats.bookCovers.created).toBe(1);
      expect(syncBody.pushResult.stats.bookCovers.created).toBe(1);

      // Verify wire-level HTTP traffic on Server B
      expect(serverBRequests.every((r) => r.host === remoteHost)).toBe(true);
      const exportReq = serverBRequests.find(
        (r) => r.method === 'GET' && r.pathname === '/api/user-data/export'
      );
      expect(exportReq?.acceptEncoding).toContain('gzip');

      const importReq = serverBRequests.find(
        (r) => r.method === 'POST' && r.pathname === '/api/user-data/import'
      );
      expect(importReq).toBeDefined();
      expect(importReq?.contentEncoding).toBe('gzip');

      expect(
        serverBRequests.some(
          (r) => r.method === 'GET' && r.pathname === '/api/user-data/assets/book-cover/b-book-pull'
        )
      ).toBe(true);
      expect(
        serverBRequests.some(
          (r) =>
            r.method === 'POST' && r.pathname === '/api/user-data/assets/book-cover/b-book-push'
        )
      ).toBe(true);
      expect(
        serverBRequests.some(
          (r) =>
            r.method === 'GET' && r.pathname === '/api/user-data/assets/author-image/b-author-pull'
        )
      ).toBe(true);
      expect(
        serverBRequests.some(
          (r) =>
            r.method === 'POST' && r.pathname === '/api/user-data/assets/author-image/b-author-push'
        )
      ).toBe(true);
      expect(
        serverBRequests.some((r) => r.method === 'POST' && r.pathname === '/api/auth/logout')
      ).toBe(true);

      // Verify actual binary cover & portrait bytes on disk and DB metadata on BOTH servers
      const pulledBookA = ctxA.deps.db
        .select()
        .from(books)
        .where(eq(books.id, 'a-book-pull'))
        .get()!;
      expect(pulledBookA.coverHash).toBe(coverB!.coverHash);
      expect(pulledBookA.coverUpdatedAt).toBe('2026-03-10T13:00:00.000Z');
      expect(
        readFileSync(join(ctxA.config.coversDir, pulledBookA.coverPath!)).equals(PNG_BLUE)
      ).toBe(true);

      const pushedBookB = ctxB.deps.db
        .select()
        .from(books)
        .where(eq(books.id, 'b-book-push'))
        .get()!;
      expect(pushedBookB.coverHash).toBe(coverA!.coverHash);
      expect(pushedBookB.coverUpdatedAt).toBe('2026-03-10T12:00:00.000Z');
      expect(
        readFileSync(join(ctxB.config.coversDir, pushedBookB.coverPath!)).equals(PNG_RED)
      ).toBe(true);

      const pulledAuthorA = ctxA.deps.db
        .select()
        .from(authors)
        .where(eq(authors.id, 'a-author-pull'))
        .get()!;
      expect(pulledAuthorA.bio).toBe(longBioB);
      expect(pulledAuthorA.imageHash).toBe(portraitB!.imageHash);
      expect(
        readFileSync(join(ctxA.config.coversDir, pulledAuthorA.imagePath!)).equals(PNG_GOLD)
      ).toBe(true);

      const pushedAuthorB = ctxB.deps.db
        .select()
        .from(authors)
        .where(eq(authors.id, 'b-author-push'))
        .get()!;
      expect(pushedAuthorB.bio).toBe(longBioA);
      expect(pushedAuthorB.imageHash).toBe(portraitA!.imageHash);
      expect(
        readFileSync(join(ctxB.config.coversDir, pushedAuthorB.imagePath!)).equals(PNG_GREEN)
      ).toBe(true);

      // Second sync over real HTTP must be idempotent with zero binary asset transfers
      serverBRequests.length = 0;
      const secondRes = await fetch(`http://127.0.0.1:${serverA.port}/api/user-data/remote-sync`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminA.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          remoteUrl: `http://${remoteHost}`,
          username: 'alice',
          password: 'PassBravo456!',
          direction: 'bidirectional',
          categories: ['progress', 'bookCovers', 'authorSeriesProfiles'],
        }),
      });
      expect(secondRes.status).toBe(200);
      expect(serverBRequests.some((r) => r.pathname.startsWith('/api/user-data/assets/'))).toBe(
        false
      );
    } finally {
      await serverA.stop(true);
      await serverB.stop(true);
    }
  });

  it('enforces binary asset endpoint RBAC, size bounds, missing-resource 404s, and round-trip headers', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'admin', 'AdminPass123!');
    const listener = await registerUser(ctx.app, 'listener', 'UserPass123!');

    seedBook(ctx, {
      id: 'asset-book-1',
      trackId: 'asset-track-1',
      title: 'Asset Book',
      relativePath: 'Author/Asset Book',
      fingerprint: 'fp-asset-1',
    });
    seedAuthor(ctx, { id: 'asset-author-1', name: 'Asset Author' });

    const adminAuth = { Authorization: `Bearer ${admin.body.accessToken}` };
    const userAuth = { Authorization: `Bearer ${listener.body.accessToken}` };

    // Unauthenticated -> 401
    expect((await ctx.app.request('/api/user-data/assets/book-cover/asset-book-1')).status).toBe(
      401
    );

    // Non-admin -> 403 on all four binary asset endpoints
    for (const [method, path] of [
      ['GET', '/api/user-data/assets/book-cover/asset-book-1'],
      ['POST', '/api/user-data/assets/book-cover/asset-book-1'],
      ['GET', '/api/user-data/assets/author-image/asset-author-1'],
      ['POST', '/api/user-data/assets/author-image/asset-author-1'],
    ] as const) {
      const res = await ctx.app.request(path, {
        method,
        headers: userAuth,
        ...(method === 'POST' ? { body: PNG_RED } : {}),
      });
      expect(res.status).toBe(403);
    }

    // Missing book / author / cover / portrait -> 404
    expect(
      (
        await ctx.app.request('/api/user-data/assets/book-cover/nonexistent', {
          headers: adminAuth,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request('/api/user-data/assets/book-cover/asset-book-1', {
          headers: adminAuth,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request('/api/user-data/assets/book-cover/nonexistent', {
          method: 'POST',
          headers: { ...adminAuth, 'Content-Type': 'image/png' },
          body: PNG_RED,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request('/api/user-data/assets/book-cover/asset-book-1', {
          method: 'POST',
          headers: { ...adminAuth, 'Content-Type': 'image/png' },
          body: Buffer.from('not-a-valid-image'),
        })
      ).status
    ).toBe(404);

    expect(
      (
        await ctx.app.request('/api/user-data/assets/author-image/nonexistent', {
          headers: adminAuth,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request('/api/user-data/assets/author-image/asset-author-1', {
          headers: adminAuth,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request('/api/user-data/assets/author-image/nonexistent', {
          method: 'POST',
          headers: { ...adminAuth, 'Content-Type': 'image/png' },
          body: PNG_GREEN,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request('/api/user-data/assets/author-image/asset-author-1', {
          method: 'POST',
          headers: { ...adminAuth, 'Content-Type': 'image/png' },
          body: Buffer.from('not-a-valid-portrait'),
        })
      ).status
    ).toBe(404);

    // 0-byte upload -> 400
    for (const path of [
      '/api/user-data/assets/book-cover/asset-book-1',
      '/api/user-data/assets/author-image/asset-author-1',
    ]) {
      const zeroRes = await ctx.app.request(path, {
        method: 'POST',
        headers: { ...adminAuth, 'Content-Type': 'image/png' },
        body: new Uint8Array(0),
      });
      expect(zeroRes.status).toBe(400);
    }

    // >15 MiB (within 20 MiB body limit) -> 400 from route size guard
    const over15MiB = new Uint8Array(SYNC_MAX_IMAGE_BYTES + 1);
    for (const path of [
      '/api/user-data/assets/book-cover/asset-book-1',
      '/api/user-data/assets/author-image/asset-author-1',
    ]) {
      const tooBigRes = await ctx.app.request(path, {
        method: 'POST',
        headers: { ...adminAuth, 'Content-Type': 'image/png' },
        body: over15MiB,
      });
      expect(tooBigRes.status).toBe(400);
    }

    // >20 MiB Content-Length -> 413 from body-limit middleware
    for (const path of [
      '/api/user-data/assets/book-cover/asset-book-1',
      '/api/user-data/assets/author-image/asset-author-1',
    ]) {
      const over20Res = await ctx.app.request(path, {
        method: 'POST',
        headers: {
          ...adminAuth,
          'Content-Type': 'image/png',
          'Content-Length': String(20 * 1024 * 1024 + 1),
        },
        body: PNG_RED,
      });
      expect(over20Res.status).toBe(413);
    }

    // Happy-path POST + GET round-trip for book cover and author image
    const coverUpdatedAt = '2026-04-01T12:34:56.000Z';
    const mtimeMs = Date.parse(coverUpdatedAt);
    const putCover = await ctx.app.request('/api/user-data/assets/book-cover/asset-book-1', {
      method: 'POST',
      headers: {
        ...adminAuth,
        'Content-Type': 'image/png',
        'X-Asset-Mtime-Ms': String(mtimeMs),
        'X-Asset-Cover-Updated-At': coverUpdatedAt,
      },
      body: PNG_RED,
    });
    expect(putCover.status).toBe(200);
    const putCoverJson = (await putCover.json()) as { ok: boolean; coverHash: string };
    expect(putCoverJson.ok).toBe(true);

    const getCover = await ctx.app.request('/api/user-data/assets/book-cover/asset-book-1', {
      headers: adminAuth,
    });
    expect(getCover.status).toBe(200);
    expect(getCover.headers.get('x-asset-hash')).toBe(putCoverJson.coverHash);
    expect(getCover.headers.get('x-asset-cover-updated-at')).toBe(coverUpdatedAt);
    expect(getCover.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await getCover.arrayBuffer()).equals(PNG_RED)).toBe(true);

    const putAuthor = await ctx.app.request('/api/user-data/assets/author-image/asset-author-1', {
      method: 'POST',
      headers: {
        ...adminAuth,
        'Content-Type': 'image/png',
        'X-Asset-Mtime-Ms': String(mtimeMs),
      },
      body: PNG_GREEN,
    });
    expect(putAuthor.status).toBe(200);
    const putAuthorJson = (await putAuthor.json()) as { ok: boolean; imageHash: string };

    const getAuthor = await ctx.app.request('/api/user-data/assets/author-image/asset-author-1', {
      headers: adminAuth,
    });
    expect(getAuthor.status).toBe(200);
    expect(getAuthor.headers.get('x-asset-hash')).toBe(putAuthorJson.imageHash);
    expect(getAuthor.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await getAuthor.arrayBuffer()).equals(PNG_GREEN)).toBe(true);
  });

  it('reconciles book cover and author image stats when some asset transfers return 500 or corrupt bytes', async () => {
    const localCtx = makeCtx();
    const remoteCtx = makeCtx();

    const localAdmin = await registerUser(localCtx.app, 'alice', 'LocalPass123!');
    const remoteAdmin = await registerUser(remoteCtx.app, 'alice', 'RemotePass123!');

    // 3 books on remote with covers; local already has an older cover on b1 (update path) and none on b2/b3 (create path)
    for (const n of [1, 2, 3]) {
      seedBook(localCtx, {
        id: `local-b${n}`,
        trackId: `local-t${n}`,
        title: `Partial Book ${n}`,
        relativePath: `Author/Partial Book ${n}`,
        fingerprint: `fp-partial-${n}`,
      });
      seedBook(remoteCtx, {
        id: `remote-b${n}`,
        trackId: `remote-t${n}`,
        title: `Partial Book ${n}`,
        relativePath: `Author/Partial Book ${n}`,
        fingerprint: `fp-partial-${n}`,
      });
    }

    await writeSyncBookCoverBytes(localCtx.deps, 'local-b1', PNG_GOLD, {
      mime: 'image/png',
      coverUpdatedAt: '2026-03-01T00:00:00.000Z',
    });
    await writeSyncBookCoverBytes(remoteCtx.deps, 'remote-b1', PNG_RED, {
      mime: 'image/png',
      coverUpdatedAt: '2026-03-10T00:00:00.000Z',
    });
    await writeSyncBookCoverBytes(remoteCtx.deps, 'remote-b2', PNG_BLUE, {
      mime: 'image/png',
      coverUpdatedAt: '2026-03-10T00:00:00.000Z',
    });
    const expectedB3 = await writeSyncBookCoverBytes(remoteCtx.deps, 'remote-b3', PNG_GREEN, {
      mime: 'image/png',
      coverUpdatedAt: '2026-03-10T00:00:00.000Z',
    });

    // 2 matched authors on remote with portraits; 1 will fail with 500 on pull, 1 will succeed
    seedAuthor(localCtx, { id: 'local-a1', name: 'Author Fail' });
    seedAuthor(remoteCtx, { id: 'remote-a1', name: 'Author Fail' });
    seedAuthor(localCtx, { id: 'local-a2', name: 'Author Ok' });
    seedAuthor(remoteCtx, { id: 'remote-a2', name: 'Author Ok' });
    writeSyncAuthorImageBytes(remoteCtx.deps, 'remote-a1', PNG_RED, { mtimeMs: 1_700_000_001_000 });
    const expectedAuthor2 = writeSyncAuthorImageBytes(remoteCtx.deps, 'remote-a2', PNG_BLUE, {
      mtimeMs: 1_700_000_002_000,
    });

    // Intercept remote responses: b1 -> HTTP 500, b2 -> corrupt bytes, b3 -> ok; a1 -> HTTP 500, a2 -> ok
    localCtx.deps.fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === '/api/user-data/assets/book-cover/remote-b1') {
        return new Response(JSON.stringify({ error: 'Simulated disk error' }), { status: 500 });
      }
      if (url.pathname === '/api/user-data/assets/book-cover/remote-b2') {
        return new Response(Buffer.from('corrupt-non-image-payload'), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url.pathname === '/api/user-data/assets/author-image/remote-a1') {
        return new Response(JSON.stringify({ error: 'Simulated portrait error' }), { status: 500 });
      }
      return remoteCtx.app.request(`${url.pathname}${url.search}`, {
        method: init?.method ?? 'GET',
        headers: init?.headers,
        body: init?.body,
      });
    }) as typeof fetch;

    const pullOut = await executeRemoteSyncWithToken(localCtx.deps, localAdmin.body.user.id, {
      baseUrl: 'https://peer.example.com',
      accessToken: remoteAdmin.body.accessToken,
      remoteUsername: 'alice',
      direction: 'pull',
      mode: 'merge',
      categories: ['bookCovers', 'authorSeriesProfiles'],
      dryRun: false,
    });

    // Initially: b1 was updated (1), b2+b3 were created (2).
    // 2 book cover transfers failed -> updated decremented 1 -> 0, created decremented 2 -> 1, skipped += 2.
    expect(pullOut.pullResult?.stats.bookCovers).toMatchObject({
      created: 1,
      updated: 0,
      skipped: 2,
    });

    // Author portraits: initially 2 created; 1 failed -> created 1, skipped 1.
    expect(pullOut.pullResult?.stats.authorSeriesProfiles).toMatchObject({
      created: 1,
      updated: 0,
      skipped: 1,
    });

    // Verify disk/DB reflects only the succeeding assets
    const b1Row = localCtx.deps.db.select().from(books).where(eq(books.id, 'local-b1')).get()!;
    const b2Row = localCtx.deps.db.select().from(books).where(eq(books.id, 'local-b2')).get()!;
    const b3Row = localCtx.deps.db.select().from(books).where(eq(books.id, 'local-b3')).get()!;
    expect(readFileSync(join(localCtx.config.coversDir, b1Row.coverPath!)).equals(PNG_GOLD)).toBe(
      true
    );
    expect(b2Row.coverPath).toBeNull();
    expect(b3Row.coverHash).toBe(expectedB3!.coverHash);

    const a1Row = localCtx.deps.db.select().from(authors).where(eq(authors.id, 'local-a1')).get()!;
    const a2Row = localCtx.deps.db.select().from(authors).where(eq(authors.id, 'local-a2')).get()!;
    expect(a1Row.imagePath).toBeNull();
    expect(a2Row.imageHash).toBe(expectedAuthor2!.imageHash);

    // Also test PUSH partial failure (2 local covers pushed where 1 returns 500 and 1 succeeds)
    seedBook(localCtx, {
      id: 'local-push-1',
      trackId: 'local-pt-1',
      title: 'Push Fail Book',
      relativePath: 'Author/Push Fail Book',
      fingerprint: 'fp-push-partial-1',
    });
    seedBook(remoteCtx, {
      id: 'remote-push-1',
      trackId: 'remote-pt-1',
      title: 'Push Fail Book',
      relativePath: 'Author/Push Fail Book',
      fingerprint: 'fp-push-partial-1',
    });
    seedBook(localCtx, {
      id: 'local-push-2',
      trackId: 'local-pt-2',
      title: 'Push Ok Book',
      relativePath: 'Author/Push Ok Book',
      fingerprint: 'fp-push-partial-2',
    });
    seedBook(remoteCtx, {
      id: 'remote-push-2',
      trackId: 'remote-pt-2',
      title: 'Push Ok Book',
      relativePath: 'Author/Push Ok Book',
      fingerprint: 'fp-push-partial-2',
    });
    await writeSyncBookCoverBytes(localCtx.deps, 'local-push-1', PNG_RED, {
      mime: 'image/png',
      coverUpdatedAt: '2026-03-12T00:00:00.000Z',
    });
    const pushOkCover = await writeSyncBookCoverBytes(localCtx.deps, 'local-push-2', PNG_GREEN, {
      mime: 'image/png',
      coverUpdatedAt: '2026-03-12T00:00:00.000Z',
    });

    localCtx.deps.fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      );
      if (
        init?.method === 'POST' &&
        url.pathname === '/api/user-data/assets/book-cover/remote-push-1'
      ) {
        return new Response(JSON.stringify({ error: 'Disk full' }), { status: 500 });
      }
      return remoteCtx.app.request(`${url.pathname}${url.search}`, {
        method: init?.method ?? 'GET',
        headers: init?.headers,
        body: init?.body,
      });
    }) as typeof fetch;

    const pushOut = await executeRemoteSyncWithToken(localCtx.deps, localAdmin.body.user.id, {
      baseUrl: 'https://peer.example.com',
      accessToken: remoteAdmin.body.accessToken,
      remoteUsername: 'alice',
      direction: 'push',
      mode: 'merge',
      categories: ['bookCovers'],
      dryRun: false,
    });

    expect(pushOut.pushResult?.stats.bookCovers.created).toBe(1);
    expect(pushOut.pushResult?.stats.bookCovers.skipped).toBeGreaterThanOrEqual(1);
    const remotePush1 = remoteCtx.deps.db
      .select()
      .from(books)
      .where(eq(books.id, 'remote-push-1'))
      .get()!;
    const remotePush2 = remoteCtx.deps.db
      .select()
      .from(books)
      .where(eq(books.id, 'remote-push-2'))
      .get()!;
    expect(remotePush1.coverPath).toBeNull();
    expect(remotePush2.coverHash).toBe(pushOkCover!.coverHash);
  });

  it('rejects gzip bombs (>50 MiB decompressed -> 413) and corrupt gzip (-> 400) while accepting valid gzipped imports', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'admin', 'AdminPass123!');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
      'Content-Encoding': 'gzip',
    };

    // 1. Gzip bomb: 51 MiB of zeros compresses to ~51 KiB on the wire, then trips the 50 MiB decompressed cap
    const fiftyOneMiB = new Uint8Array(51 * 1024 * 1024);
    const gzipBomb = Bun.gzipSync(fiftyOneMiB);
    expect(gzipBomb.byteLength).toBeLessThan(1 * 1024 * 1024);

    const bombRes = await ctx.app.request('/api/user-data/import', {
      method: 'POST',
      headers,
      body: Buffer.from(gzipBomb),
    });
    expect(bombRes.status).toBe(413);
    const bombBody = (await bombRes.json()) as { error: string };
    expect(bombBody.error).toContain('50 MiB');

    // 2. Corrupt gzip payload -> 400
    const corruptRes = await ctx.app.request('/api/user-data/import', {
      method: 'POST',
      headers,
      body: Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef]),
    });
    expect(corruptRes.status).toBe(400);
    const corruptBody = (await corruptRes.json()) as { error: string };
    expect(corruptBody.error).toMatch(/invalid gzip/i);

    // 3. Valid gzip-encoded JSON import snapshot -> 200
    const snapshot = await exportUserData(ctx.deps, admin.body.user.id, {
      categories: ['progress'],
    });
    const compressedValid = Bun.gzipSync(
      new TextEncoder().encode(
        JSON.stringify({
          snapshot,
          mode: 'merge',
          categories: ['progress'],
          dryRun: true,
        })
      )
    );
    const okRes = await ctx.app.request('/api/user-data/import', {
      method: 'POST',
      headers,
      body: Buffer.from(compressedValid),
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { dryRun: boolean };
    expect(okBody.dryRun).toBe(true);
  });

  it('handles PATCH /api/user-data/auto-sync, 409 concurrent run, AbortSignal mid-sync cancellation, and JWT_SECRET rotation decrypt failure', async () => {
    const devCtx = makeCtx();
    const prodCtx = makeCtx();
    wireInProcessRemote(devCtx, prodCtx);

    const devAdmin = await registerUser(devCtx.app, 'alice', 'DevPass123!');
    await registerUser(prodCtx.app, 'alice', 'ProdPass456!');
    const devHeaders = {
      Authorization: `Bearer ${devAdmin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // 1. PATCH /api/user-data/auto-sync before connecting -> 404
    const patchBefore = await devCtx.app.request('/api/user-data/auto-sync', {
      method: 'PATCH',
      headers: devHeaders,
      body: JSON.stringify({ intervalMinutes: 30 }),
    });
    expect(patchBefore.status).toBe(404);

    // Connect auto-sync
    const connectRes = await devCtx.app.request('/api/user-data/auto-sync/connect', {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        remoteUrl: 'https://prod.example.com',
        username: 'alice',
        password: 'ProdPass456!',
        direction: 'bidirectional',
        autoSyncEnabled: true,
        intervalMinutes: 60,
      }),
    });
    expect(connectRes.status).toBe(200);

    // 2. PATCH /api/user-data/auto-sync updates direction, categories, interval, and toggles schedule
    const patchRes = await devCtx.app.request('/api/user-data/auto-sync', {
      method: 'PATCH',
      headers: devHeaders,
      body: JSON.stringify({
        direction: 'pull',
        categories: ['progress', 'bookmarks'],
        intervalMinutes: 15,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as SerializedUserRemoteSyncSettings;
    expect(patched.direction).toBe('pull');
    expect(patched.categories).toEqual(['progress', 'bookmarks']);
    expect(patched.intervalMinutes).toBe(15);
    expect(patched.autoSyncEnabled).toBe(true);
    expect(patched.nextSyncAt).not.toBeNull();

    const disableRes = await devCtx.app.request('/api/user-data/auto-sync', {
      method: 'PATCH',
      headers: devHeaders,
      body: JSON.stringify({ autoSyncEnabled: false }),
    });
    expect(disableRes.status).toBe(200);
    const disabled = (await disableRes.json()) as SerializedUserRemoteSyncSettings;
    expect(disabled.autoSyncEnabled).toBe(false);
    expect(disabled.nextSyncAt).toBeNull();

    const reenableRes = await devCtx.app.request('/api/user-data/auto-sync', {
      method: 'PATCH',
      headers: devHeaders,
      body: JSON.stringify({ autoSyncEnabled: true, intervalMinutes: 30 }),
    });
    expect(reenableRes.status).toBe(200);
    const reenabled = (await reenableRes.json()) as SerializedUserRemoteSyncSettings;
    expect(reenabled.autoSyncEnabled).toBe(true);
    expect(reenabled.intervalMinutes).toBe(30);
    expect(reenabled.nextSyncAt).not.toBeNull();

    // 3. Concurrent trigger -> 409 RemoteSyncAlreadyRunningError while first run is in flight
    let enteredExport!: () => void;
    const exportEnteredPromise = new Promise<void>((resolve) => {
      enteredExport = resolve;
    });
    let releaseExport!: () => void;
    const exportGatePromise = new Promise<void>((resolve) => {
      releaseExport = resolve;
    });

    const baseFetch = devCtx.deps.fetchFn!;
    devCtx.deps.fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === '/api/user-data/export') {
        enteredExport();
        await exportGatePromise;
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const firstRunPromise = devCtx.app.request('/api/user-data/auto-sync/run', {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({ dryRun: false }),
    });
    await exportEnteredPromise;

    // Settings report isRunning === true while active
    const statusDuringRun = (await (
      await devCtx.app.request('/api/user-data/auto-sync', { headers: devHeaders })
    ).json()) as SerializedUserRemoteSyncSettings;
    expect(statusDuringRun.isRunning).toBe(true);

    // Second HTTP trigger returns 409
    const concurrentHttpRes = await devCtx.app.request('/api/user-data/auto-sync/run', {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({ dryRun: false }),
    });
    expect(concurrentHttpRes.status).toBe(409);

    // Direct service call also rejects with RemoteSyncAlreadyRunningError
    await expect(
      devCtx.deps.userRemoteSync!.runSavedSync(devAdmin.body.user.id)
    ).rejects.toBeInstanceOf(RemoteSyncAlreadyRunningError);

    releaseExport();
    const firstRunRes = await firstRunPromise;
    expect(firstRunRes.status).toBe(200);
    expect(devCtx.deps.userRemoteSync!.getSettings(devAdmin.body.user.id).isRunning).toBe(false);

    // 4. AbortSignal mid-sync cancellation aborts cleanly without leaving lock stuck or marking failed
    let abortEntered!: () => void;
    const abortEnteredPromise = new Promise<void>((resolve) => {
      abortEntered = resolve;
    });
    devCtx.deps.fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === '/api/user-data/export') {
        abortEntered();
        await new Promise<never>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          );
        });
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const ac = new AbortController();
    const abortedRunPromise = devCtx.deps.userRemoteSync!.runSavedSync(devAdmin.body.user.id, {
      signal: ac.signal,
    });
    await abortEnteredPromise;
    ac.abort();

    let abortErr: unknown = null;
    try {
      await abortedRunPromise;
    } catch (err) {
      abortErr = err;
    }
    expect(abortErr).toBeInstanceOf(RemoteSyncError);
    expect((abortErr as RemoteSyncError).status).toBe(499);
    expect((abortErr as RemoteSyncError).message).toMatch(/cancelled/i);

    // Lock must be released and lastStatus must NOT have been overwritten to 'failed'
    const afterAbortSettings = devCtx.deps.userRemoteSync!.getSettings(devAdmin.body.user.id);
    expect(afterAbortSettings.isRunning).toBe(false);
    expect(afterAbortSettings.lastStatus).toBe('up_to_date');

    // Restore normal fetch and verify a subsequent sync still succeeds (token rotated cleanly)
    devCtx.deps.fetchFn = baseFetch;
    const afterAbortRecovery = await devCtx.deps.userRemoteSync!.runSavedSync(
      devAdmin.body.user.id
    );
    expect(afterAbortRecovery.settings.lastStatus).toBe('up_to_date');

    // 5. decryptSecret failure after JWT_SECRET rotation pauses auto-sync and returns 401
    devCtx.deps.config.JWT_SECRET = 'rotated-secret-after-key-change-at-least-32-bytes!!';
    // Re-login so the user's Bearer JWT is valid under the rotated secret, exercising decryptSecret
    const reLoginRes = await devCtx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        password: 'DevPass123!',
        deviceName: 'Post-Rotation Client',
        setCookies: false,
      }),
    });
    expect(reLoginRes.status).toBe(200);
    const reLoginBody = (await reLoginRes.json()) as { accessToken: string };

    const rotatedRunRes = await devCtx.app.request('/api/user-data/auto-sync/run', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${reLoginBody.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ dryRun: false }),
    });
    expect(rotatedRunRes.status).toBe(401);
    const rotatedRunBody = (await rotatedRunRes.json()) as { error: string };
    expect(rotatedRunBody.error).toMatch(/decrypt/i);

    const pausedSettings = devCtx.deps.userRemoteSync!.getSettings(devAdmin.body.user.id);
    expect(pausedSettings.autoSyncEnabled).toBe(false);
    expect(pausedSettings.nextSyncAt).toBeNull();
    expect(pausedSettings.lastStatus).toBe('failed');
    expect(pausedSettings.lastError).toMatch(/decrypt/i);

    const failedSyncLogs = devCtx.deps.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.category, 'sync'))
      .all()
      .filter((r) => r.status === 'failed');
    expect(failedSyncLogs.length).toBeGreaterThanOrEqual(1);
    expect(failedSyncLogs[failedSyncLogs.length - 1]?.summary).toMatch(/decrypt/i);

    // Disconnect still works cleanly even though the stored refresh token cannot be decrypted
    const discRes = await devCtx.app.request('/api/user-data/auto-sync', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${reLoginBody.accessToken}` },
    });
    expect(discRes.status).toBe(200);
    expect(
      devCtx.deps.db
        .select()
        .from(userRemoteSyncSettings)
        .where(eq(userRemoteSyncSettings.userId, devAdmin.body.user.id))
        .get()
    ).toBeUndefined();
  });

  it('aborts cleanly during pullRemoteAssets when AbortSignal fires mid-download', async () => {
    const localCtx = makeCtx();
    const remoteCtx = makeCtx();

    const localAdmin = await registerUser(localCtx.app, 'alice', 'LocalPass123!');
    const remoteAdmin = await registerUser(remoteCtx.app, 'alice', 'RemotePass123!');

    seedBook(localCtx, {
      id: 'local-abort-b1',
      trackId: 'local-abort-t1',
      title: 'Abort Asset Book',
      relativePath: 'Author/Abort Asset Book',
      fingerprint: 'fp-abort-asset-1',
    });
    seedBook(remoteCtx, {
      id: 'remote-abort-b1',
      trackId: 'remote-abort-t1',
      title: 'Abort Asset Book',
      relativePath: 'Author/Abort Asset Book',
      fingerprint: 'fp-abort-asset-1',
    });
    await writeSyncBookCoverBytes(remoteCtx.deps, 'remote-abort-b1', PNG_RED, {
      mime: 'image/png',
      coverUpdatedAt: '2026-03-10T00:00:00.000Z',
    });

    // Also include a progress entry so export/import does real work before asset download
    remoteCtx.deps.db
      .insert(progress)
      .values({
        userId: remoteAdmin.body.user.id,
        bookId: 'remote-abort-b1',
        trackId: 'remote-abort-t1',
        positionSec: 321,
        isFinished: false,
        creditDuration: true,
        clientUpdatedAt: '2026-03-10T00:00:00.000Z',
        serverUpdatedAt: '2026-03-10T00:00:00.000Z',
      })
      .run();

    const ac = new AbortController();
    localCtx.deps.fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname.startsWith('/api/user-data/assets/book-cover/')) {
        ac.abort();
        throw new DOMException('Aborted', 'AbortError');
      }
      return remoteCtx.app.request(`${url.pathname}${url.search}`, {
        method: init?.method ?? 'GET',
        headers: init?.headers,
        body: init?.body,
      });
    }) as typeof fetch;

    const out = await executeRemoteSyncWithToken(localCtx.deps, localAdmin.body.user.id, {
      baseUrl: 'https://peer.example.com',
      accessToken: remoteAdmin.body.accessToken,
      remoteUsername: 'alice',
      direction: 'pull',
      mode: 'merge',
      categories: ['progress', 'bookCovers'],
      dryRun: false,
      signal: ac.signal,
    });

    // Failed cover download is reconciled to skipped and no partial file is written
    expect(out.pullResult?.stats.bookCovers).toMatchObject({
      created: 0,
      updated: 0,
      skipped: 1,
    });
    expect(existsSync(join(localCtx.config.coversDir, 'local-abort-b1.jpg'))).toBe(false);
  });
});
