import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app';
import { createConfig } from '../src/config';
import { createDatabase, runMigrations } from '../src/db';
import { BatchJobManager } from '../src/services/batch-jobs';
import { MetadataEmbedder } from '../src/services/embedder';
import { EventBus } from '../src/services/events';
import { ensureDefaultLibrary } from '../src/services/libraries';
import { LibraryScanner } from '../src/services/scanner';
import type { AppDependencies } from '../src/types';

describe('Inbox upload API', () => {
  let rootDir: string;
  let dataDir: string;
  let audiobooksDir: string;
  let inboxDir: string;
  let app: ReturnType<typeof createApp>;
  let closeDb: () => void;
  let adminCookie: string;

  beforeEach(async () => {
    rootDir = mkdtempSync(join(tmpdir(), 'ab-inbox-upload-'));
    dataDir = join(rootDir, 'data');
    audiobooksDir = join(rootDir, 'audiobooks');
    inboxDir = join(rootDir, 'inbox');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(audiobooksDir, { recursive: true });
    mkdirSync(inboxDir, { recursive: true });

    const config = createConfig({
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
      AUDIOBOOKS_DIR: audiobooksDir,
      JWT_SECRET: 'test-secret-key-that-is-long-enough-123456',
    });

    const conn = createDatabase(config.databasePath);
    closeDb = conn.close;
    runMigrations(conn.db);
    ensureDefaultLibrary(conn.db, conn.sqlite, config.AUDIOBOOKS_DIR);

    const events = new EventBus();
    const scanner = new LibraryScanner(config, conn.db, conn.sqlite, events);
    const embedder = new MetadataEmbedder(config, conn.db, events);
    const deps: AppDependencies = {
      config,
      db: conn.db,
      sqlite: conn.sqlite,
      scanner,
      events,
      embedder,
      batchJobs: null as unknown as BatchJobManager,
      refreshGraceCache: new Map(),
    };
    deps.batchJobs = new BatchJobManager(
      config,
      conn.db,
      conn.sqlite,
      scanner,
      embedder,
      events,
      () => fetch
    );
    app = createApp(deps);

    const regRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'password123',
        displayName: 'Admin',
      }),
    });
    expect(regRes.status).toBe(201);
    const setCookie = regRes.headers.get('set-cookie') ?? '';
    adminCookie = setCookie.split(';')[0] ?? '';

    const cfgRes = await app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookie,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({ inboxPath: inboxDir }),
    });
    expect(cfgRes.status).toBe(200);
  });

  afterEach(() => {
    closeDb();
    rmSync(rootDir, { recursive: true, force: true });
  });

  it('streams a single audiobook file into the inbox folder and rejects duplicates with 409', async () => {
    const payload = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05]);
    const res = await app.request('/api/inbox/upload?relativePath=Project%20Hail%20Mary.m4b', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Cookie: adminCookie,
        Origin: 'http://localhost',
      },
      body: payload,
    });
    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      relativePath: string;
      filename: string;
      sizeBytes: number;
    };
    expect(json.relativePath).toBe('Project Hail Mary.m4b');
    expect(json.filename).toBe('Project Hail Mary.m4b');
    expect(json.sizeBytes).toBe(payload.byteLength);

    const savedPath = join(inboxDir, 'Project Hail Mary.m4b');
    expect(existsSync(savedPath)).toBe(true);
    expect(new Uint8Array(readFileSync(savedPath))).toEqual(payload);

    // Duplicate upload returns 409 Conflict
    const dupRes = await app.request('/api/inbox/upload?relativePath=Project%20Hail%20Mary.m4b', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Cookie: adminCookie,
        Origin: 'http://localhost',
      },
      body: payload,
    });
    expect(dupRes.status).toBe(409);
  });

  it('creates nested subfolders for multi-track uploads and rejects traversal or unsupported extensions', async () => {
    const payload = new Uint8Array([10, 20, 30, 40]);
    const okRes = await app.request(
      '/api/inbox/upload?relativePath=Dune%2F01%20-%20Chapter%201.mp3',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/mpeg',
          Cookie: adminCookie,
          Origin: 'http://localhost',
        },
        body: payload,
      }
    );
    expect(okRes.status).toBe(201);
    expect(existsSync(join(inboxDir, 'Dune', '01 - Chapter 1.mp3'))).toBe(true);

    const traversalRes = await app.request('/api/inbox/upload?relativePath=..%2Fescape.m4b', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Cookie: adminCookie,
        Origin: 'http://localhost',
      },
      body: payload,
    });
    expect(traversalRes.status).toBe(400);

    const badExtRes = await app.request('/api/inbox/upload?relativePath=malware.exe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Cookie: adminCookie,
        Origin: 'http://localhost',
      },
      body: payload,
    });
    expect(badExtRes.status).toBe(400);
  });

  it('rejects case-insensitive duplicate filenames and concurrent uploads to the same path with 409', async () => {
    const payloadA = new Uint8Array([1, 2, 3, 4]);
    const payloadB = new Uint8Array([5, 6, 7, 8]);

    const first = await app.request('/api/inbox/upload?relativePath=Book.m4b', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Cookie: adminCookie,
        Origin: 'http://localhost',
      },
      body: payloadA,
    });
    expect(first.status).toBe(201);

    // Case-only variant should be rejected with 409
    const caseDup = await app.request('/api/inbox/upload?relativePath=book.m4b', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Cookie: adminCookie,
        Origin: 'http://localhost',
      },
      body: payloadB,
    });
    expect(caseDup.status).toBe(409);
    expect(new Uint8Array(readFileSync(join(inboxDir, 'Book.m4b')))).toEqual(payloadA);

    // Concurrent uploads to the exact same path: one succeeds (201), one fails (409)
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    const slowStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(payloadA);
        await gate;
        controller.close();
      },
    });

    const p1 = app.request('/api/inbox/upload?relativePath=RaceBook.m4b', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Cookie: adminCookie,
        Origin: 'http://localhost',
      },
      body: slowStream,
    });

    // Give p1 a tick to acquire the reservation
    await new Promise((r) => setTimeout(r, 20));

    const p2 = app.request('/api/inbox/upload?relativePath=RaceBook.m4b', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Cookie: adminCookie,
        Origin: 'http://localhost',
      },
      body: payloadB,
    });

    const res2 = await p2;
    expect(res2.status).toBe(409);

    releaseFirst();
    const res1 = await p1;
    expect(res1.status).toBe(201);
    expect(new Uint8Array(readFileSync(join(inboxDir, 'RaceBook.m4b')))).toEqual(payloadA);
  });

  it('canonicalizes existing parent folder casing on upload to prevent duplicate case-variant folders', async () => {
    const payload1 = new Uint8Array([11, 22, 33, 44]);
    const payload2 = new Uint8Array([55, 66, 77, 88]);

    const res1 = await app.request('/api/inbox/upload?relativePath=Dune%2F01.mp3', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/mpeg', Cookie: adminCookie, Origin: 'http://localhost' },
      body: payload1,
    });
    expect(res1.status).toBe(201);

    // Same file under lowercase parent folder should return 409 Conflict
    const dupCaseFolder = await app.request('/api/inbox/upload?relativePath=dune%2F01.mp3', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/mpeg', Cookie: adminCookie, Origin: 'http://localhost' },
      body: payload2,
    });
    expect(dupCaseFolder.status).toBe(409);

    // Different file under lowercase parent folder should reuse "Dune/" instead of creating "dune/"
    const res2 = await app.request('/api/inbox/upload?relativePath=dune%2F02.mp3', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/mpeg', Cookie: adminCookie, Origin: 'http://localhost' },
      body: payload2,
    });
    expect(res2.status).toBe(201);
    const json2 = (await res2.json()) as { relativePath: string };
    expect(json2.relativePath).toBe('Dune/02.mp3');
    expect(existsSync(join(inboxDir, 'Dune', '02.mp3'))).toBe(true);
    expect(existsSync(join(inboxDir, 'dune'))).toBe(false);
  });
});
