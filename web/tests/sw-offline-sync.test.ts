import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface FakeStore {
  keyPath: string;
  indexes: Map<string, { keyPath: string; options?: IDBIndexParameters }>;
  rows: Map<string, Record<string, unknown>>;
}

function createFakeIndexedDb(initialStores?: Record<string, Record<string, unknown>[]>) {
  const stores = new Map<string, FakeStore>();
  let version = 0;

  if (initialStores) {
    version = 2;
    const keyPaths: Record<string, string> = {
      books: 'bookId',
      trackBlobs: 'key',
      pendingProgress: 'bookId',
      pendingSessions: 'id',
      pendingBookmarks: 'id',
    };
    for (const [name, keyPath] of Object.entries(keyPaths)) {
      const rows = new Map<string, Record<string, unknown>>();
      for (const row of initialStores[name] ?? []) {
        rows.set(String(row[keyPath]), { ...row });
      }
      stores.set(name, { keyPath, indexes: new Map(), rows });
    }
  }

  let closedCount = 0;

  const makeDb = () => ({
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore: (name: string, opts: { keyPath: string }) => {
      const store: FakeStore = {
        keyPath: opts.keyPath,
        indexes: new Map(),
        rows: new Map(),
      };
      stores.set(name, store);
      return {
        createIndex: (idxName: string, keyPath: string, options?: IDBIndexParameters) => {
          store.indexes.set(idxName, { keyPath, options });
        },
      };
    },
    transaction: (storeName: string) => {
      const store = stores.get(storeName);
      if (!store) throw new Error(`Missing store: ${storeName}`);
      let completed = false;
      const scheduleComplete = () => {
        if (completed) return;
        completed = true;
        queueMicrotask(() => tx.oncomplete?.());
      };
      const tx: {
        oncomplete: (() => void) | null;
        onerror: (() => void) | null;
        onabort: (() => void) | null;
        error: Error | null;
        objectStore: (name: string) => {
          getAll: () => Record<string, unknown>;
          get: (key: string) => Record<string, unknown>;
          delete: (key: string) => void;
          put: (val: Record<string, unknown>) => void;
        };
      } = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        error: null,
        objectStore: () => ({
          getAll: () => {
            const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
            queueMicrotask(() => {
              req.result = Array.from(store.rows.values()).map((r) => ({ ...r }));
              req.onsuccess?.();
              scheduleComplete();
            });
            return req;
          },
          get: (key: string) => {
            const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
            queueMicrotask(() => {
              const row = store.rows.get(String(key));
              req.result = row ? { ...row } : undefined;
              req.onsuccess?.();
              scheduleComplete();
            });
            return req;
          },
          delete: (key: string) => {
            store.rows.delete(String(key));
            scheduleComplete();
          },
          put: (val: Record<string, unknown>) => {
            store.rows.set(String(val[store.keyPath]), { ...val });
            scheduleComplete();
          },
        }),
      };
      return tx;
    },
    close: () => {
      closedCount += 1;
    },
  });

  const indexedDB = {
    open: (_name: string, targetVersion: number) => {
      const db = makeDb();
      const req: {
        result: ReturnType<typeof makeDb>;
        error: Error | null;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
      } = {
        result: db,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        if (version < targetVersion) {
          version = targetVersion;
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
  };

  return {
    indexedDB,
    stores,
    getClosedCount: () => closedCount,
  };
}

function loadServiceWorkerHarness(opts: {
  initialStores?: Record<string, Record<string, unknown>[]>;
  fetchHandler: (url: string, init?: RequestInit) => Promise<Response>;
}) {
  const swSource = readFileSync(resolve(import.meta.dir, '../public/sw.js'), 'utf8');
  const idb = createFakeIndexedDb(opts.initialStores);
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const postedMessages: unknown[] = [];

  const selfMock = {
    location: { origin: 'https://books.example.com' },
    skipWaiting: () => Promise.resolve(),
    clients: {
      claim: () => Promise.resolve(),
      matchAll: async () => [
        {
          postMessage: (msg: unknown) => postedMessages.push(msg),
        },
      ],
    },
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
  };

  const cachesMock = {
    open: async () => ({ addAll: async () => {}, put: async () => {} }),
    keys: async () => [],
    delete: async () => true,
    match: async () => undefined,
  };

  const runner = new Function('self', 'caches', 'indexedDB', 'fetch', swSource);
  runner(selfMock, cachesMock, idb.indexedDB, opts.fetchHandler);

  async function triggerOfflineSync() {
    const syncHandlers = listeners.get('sync') ?? [];
    expect(syncHandlers.length).toBeGreaterThan(0);
    let waitPromise: Promise<unknown> | null = null;
    for (const handler of syncHandlers) {
      handler({
        tag: 'audiobook-offline-sync',
        waitUntil: (p: Promise<unknown>) => {
          waitPromise = p;
        },
      });
    }
    expect(waitPromise).not.toBeNull();
    await waitPromise;
  }

  return {
    idb,
    postedMessages,
    triggerOfflineSync,
  };
}

describe('Service Worker offline background sync (web/public/sw.js)', () => {
  test('creates all offline IndexedDB object stores and indexes during onupgradeneeded on a fresh DB', async () => {
    const harness = loadServiceWorkerHarness({
      fetchHandler: async () => new Response('{}', { status: 200 }),
    });

    await harness.triggerOfflineSync();

    expect(harness.idb.stores.has('books')).toBe(true);
    expect(harness.idb.stores.has('trackBlobs')).toBe(true);
    expect(harness.idb.stores.get('trackBlobs')?.indexes.has('byBookId')).toBe(true);
    expect(harness.idb.stores.has('pendingProgress')).toBe(true);
    expect(harness.idb.stores.has('pendingSessions')).toBe(true);
    expect(harness.idb.stores.has('pendingBookmarks')).toBe(true);
    expect(harness.idb.getClosedCount()).toBe(1);
  });

  test('syncs pending listening sessions to PUT /api/stats/sessions/:id and preserves them on transient errors', async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    const harness = loadServiceWorkerHarness({
      initialStores: {
        pendingSessions: [
          {
            id: 'sess-1',
            bookId: 'book-1',
            startedAt: '2026-01-01T10:00:00.000Z',
            endedAt: '2026-01-01T10:15:00.000Z',
            timeListeningSec: 900,
            startPositionSec: 0,
            endPositionSec: 900,
            playbackRate: 1.25,
          },
          {
            id: 'sess-2',
            bookId: 'book-2',
            startedAt: '2026-01-01T11:00:00.000Z',
            endedAt: '2026-01-01T11:10:00.000Z',
            timeListeningSec: 600,
            startPositionSec: 100,
            endPositionSec: 700,
            playbackRate: 1.0,
          },
        ],
      },
      fetchHandler: async (url, init) => {
        calls.push({ url, method: init?.method });
        if (url === '/api/stats/sessions/sess-1') {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: 'Unavailable' }), { status: 503 });
      },
    });

    await expect(harness.triggerOfflineSync()).rejects.toThrow('Transient error');

    expect(calls).toEqual([
      { url: '/api/stats/sessions/sess-1', method: 'PUT' },
      { url: '/api/stats/sessions/sess-2', method: 'PUT' },
    ]);
    expect(harness.idb.stores.get('pendingSessions')?.rows.has('sess-1')).toBe(false);
    expect(harness.idb.stores.get('pendingSessions')?.rows.has('sess-2')).toBe(true);
    expect(harness.idb.getClosedCount()).toBe(1);
  });

  test('does not delete a newer pendingProgress entry written while an older PUT is in flight', async () => {
    const harness = loadServiceWorkerHarness({
      initialStores: {
        pendingProgress: [
          {
            bookId: 'book-race',
            trackId: 't1',
            positionSec: 120,
            isFinished: false,
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
      },
      fetchHandler: async () => {
        // Simulate active tab writing newer progress (123ms later — also tests ISO fractional-second vs Z ordering)
        harness.idb.stores.get('pendingProgress')?.rows.set('book-race', {
          bookId: 'book-race',
          trackId: 't1',
          positionSec: 360,
          isFinished: false,
          updatedAt: '2026-01-01T00:00:00.123Z',
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    await harness.triggerOfflineSync();

    const remaining = harness.idb.stores.get('pendingProgress')?.rows.get('book-race');
    expect(remaining).toBeDefined();
    expect(remaining?.positionSec).toBe(360);
    expect(remaining?.updatedAt).toBe('2026-01-01T00:00:00.123Z');
  });

  test('retries pendingProgress with trackId: null when server rejects a stale trackId with HTTP 400', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const harness = loadServiceWorkerHarness({
      initialStores: {
        pendingProgress: [
          {
            bookId: 'book-stale',
            trackId: 'deleted-track',
            positionSec: 450,
            isFinished: false,
            updatedAt: '2026-01-01T00:05:00.000Z',
          },
        ],
      },
      fetchHandler: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        bodies.push(parsed);
        if (parsed.trackId !== null) {
          return new Response(JSON.stringify({ error: 'Track not found' }), { status: 400 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    await harness.triggerOfflineSync();

    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.trackId).toBe('deleted-track');
    expect(bodies[1]?.trackId).toBeNull();
    expect(bodies[1]?.positionSec).toBe(450);
    expect(harness.idb.stores.get('pendingProgress')?.rows.has('book-stale')).toBe(false);
  });

  test('precaches /theme-init.js and serves it from cache when offline (M11)', async () => {
    const swSource = readFileSync(resolve(import.meta.dir, '../public/sw.js'), 'utf8');
    const listeners = new Map<string, Array<(event: unknown) => void>>();
    const cachedMap = new Map<string, Response>();
    const precachedUrls: string[] = [];

    const selfMock = {
      location: { origin: 'https://books.example.com' },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve(), matchAll: async () => [] },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
    };
    const fakeCache = {
      addAll: async (urls: string[]) => {
        precachedUrls.push(...urls);
        for (const u of urls) {
          cachedMap.set(u, new Response(`/* cached ${u} */`, { status: 200 }));
        }
      },
      add: async () => {},
      keys: async () => [],
      delete: async () => true,
      match: async (req: Request | string) => {
        const path = typeof req === 'string' ? req : new URL(req.url).pathname;
        return cachedMap.get(path);
      },
      put: async (req: Request | string, res: Response) => {
        const path = typeof req === 'string' ? req : new URL(req.url).pathname;
        cachedMap.set(path, res);
      },
    };
    const cachesMock = {
      open: async () => fakeCache,
      keys: async () => [],
      delete: async () => true,
    };

    const runner = new Function('self', 'caches', 'indexedDB', 'fetch', swSource);
    runner(selfMock, cachesMock, createFakeIndexedDb().indexedDB, async () => {
      throw new TypeError('Offline');
    });

    // Trigger install -> verify /theme-init.js is precached
    let installWait: Promise<unknown> | null = null;
    for (const fn of listeners.get('install') ?? []) {
      fn({ waitUntil: (p: Promise<unknown>) => (installWait = p) });
    }
    await installWait;
    expect(precachedUrls).toContain('/theme-init.js');

    // Trigger fetch for /theme-init.js while offline -> served from cache
    let responsePromise: Promise<Response> | null = null;
    const req = new Request('https://books.example.com/theme-init.js', { method: 'GET' });
    for (const fn of listeners.get('fetch') ?? []) {
      fn({
        request: req,
        respondWith: (p: Promise<Response>) => {
          responsePromise = p;
        },
      });
    }
    expect(responsePromise).not.toBeNull();
    const res = await responsePromise!;
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('cached /theme-init.js');
  });

  test('serves /manifest.webmanifest network-first and falls back to cache when offline', async () => {
    const swSource = readFileSync(resolve(import.meta.dir, '../public/sw.js'), 'utf8');
    const listeners = new Map<string, Array<(event: unknown) => void>>();
    const cachedMap = new Map<string, Response>([
      [
        '/manifest.webmanifest',
        new Response(JSON.stringify({ name: 'Powerful Audiobook Server' }), { status: 200 }),
      ],
    ]);

    const selfMock = {
      location: { origin: 'https://books.example.com' },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve(), matchAll: async () => [] },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
    };
    const fakeCache = {
      addAll: async () => {},
      add: async () => {},
      keys: async () => [],
      delete: async () => true,
      match: async (req: Request | string) => {
        const path = typeof req === 'string' ? req : new URL(req.url).pathname;
        return cachedMap.get(path)?.clone();
      },
      put: async (req: Request | string, res: Response) => {
        const path = typeof req === 'string' ? req : new URL(req.url).pathname;
        cachedMap.set(path, res);
      },
    };
    const cachesMock = {
      open: async () => fakeCache,
      keys: async () => [],
      delete: async () => true,
    };

    let offline = false;
    const runner = new Function('self', 'caches', 'indexedDB', 'fetch', swSource);
    runner(selfMock, cachesMock, createFakeIndexedDb().indexedDB, async () => {
      if (offline) throw new TypeError('Offline');
      return new Response(JSON.stringify({ name: 'Advanced Audiobook Server' }), { status: 200 });
    });

    const fetchManifest = async () => {
      let responsePromise: Promise<Response> | null = null;
      const req = new Request('https://books.example.com/manifest.webmanifest', { method: 'GET' });
      for (const fn of listeners.get('fetch') ?? []) {
        fn({
          request: req,
          respondWith: (p: Promise<Response>) => {
            responsePromise = p;
          },
        });
      }
      expect(responsePromise).not.toBeNull();
      return responsePromise!;
    };

    // Online: returns fresh network manifest instead of stale cached copy and updates cache
    const onlineRes = await fetchManifest();
    expect(onlineRes.status).toBe(200);
    expect(await onlineRes.json()).toEqual({ name: 'Advanced Audiobook Server' });

    // Offline: falls back to the updated cached manifest
    offline = true;
    const offlineRes = await fetchManifest();
    expect(offlineRes.status).toBe(200);
    expect(await offlineRes.json()).toEqual({ name: 'Advanced Audiobook Server' });
  });

  test('persists local-bm-* to server ID remap in pendingBookmarks so a retried update succeeds', async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    let failPatchOnce = true;

    const harness = loadServiceWorkerHarness({
      initialStores: {
        pendingBookmarks: [
          {
            id: 'op-create-1',
            bookId: 'book-1',
            op: 'create',
            bookmarkId: 'local-bm-42',
            timeSec: 120,
            title: 'Initial',
            createdAt: '2026-01-01T10:00:00.000Z',
          },
          {
            id: 'op-update-1',
            bookId: 'book-1',
            op: 'update',
            bookmarkId: 'local-bm-42',
            title: 'Renamed',
            createdAt: '2026-01-01T10:01:00.000Z',
          },
        ],
      },
      fetchHandler: async (url, init) => {
        calls.push({ url, method: init?.method });
        if (init?.method === 'POST') {
          return new Response(JSON.stringify({ bookmark: { id: 'server-bm-99' } }), {
            status: 201,
          });
        }
        if (init?.method === 'PATCH' && failPatchOnce) {
          failPatchOnce = false;
          return new Response(JSON.stringify({ error: 'Unavailable' }), { status: 503 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    // First sync: create succeeds, update hits 503; update op must be remapped to server-bm-99
    await expect(harness.triggerOfflineSync()).rejects.toThrow('Transient error');
    const remaining = harness.idb.stores.get('pendingBookmarks')?.rows.get('op-update-1');
    expect(remaining?.bookmarkId).toBe('server-bm-99');

    // Second sync: remapped update succeeds against server-bm-99 instead of being dropped as orphaned
    await harness.triggerOfflineSync();
    expect(calls).toEqual([
      { url: '/api/books/book-1/bookmarks', method: 'POST' },
      { url: '/api/books/book-1/bookmarks/server-bm-99', method: 'PATCH' },
      { url: '/api/books/book-1/bookmarks/server-bm-99', method: 'PATCH' },
    ]);
    expect(harness.idb.stores.get('pendingBookmarks')?.rows.size).toBe(0);
  });

  test('retains queued delete for local-bm-* when its create fails transiently instead of resurrecting it', async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    let failCreateOnce = true;

    const harness = loadServiceWorkerHarness({
      initialStores: {
        pendingBookmarks: [
          {
            id: 'op-create-2',
            bookId: 'book-1',
            op: 'create',
            bookmarkId: 'local-bm-77',
            timeSec: 300,
            title: 'Temp',
            createdAt: '2026-01-01T10:00:00.000Z',
          },
          {
            id: 'op-delete-2',
            bookId: 'book-1',
            op: 'delete',
            bookmarkId: 'local-bm-77',
            createdAt: '2026-01-01T10:01:00.000Z',
          },
        ],
      },
      fetchHandler: async (url, init) => {
        calls.push({ url, method: init?.method });
        if (init?.method === 'POST') {
          if (failCreateOnce) {
            failCreateOnce = false;
            return new Response(JSON.stringify({ error: 'Unavailable' }), { status: 503 });
          }
          return new Response(JSON.stringify({ bookmark: { id: 'server-bm-77' } }), {
            status: 201,
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    // First sync: create fails transiently; delete op MUST stay queued
    await expect(harness.triggerOfflineSync()).rejects.toThrow('Transient error');
    expect(harness.idb.stores.get('pendingBookmarks')?.rows.has('op-create-2')).toBe(true);
    expect(harness.idb.stores.get('pendingBookmarks')?.rows.has('op-delete-2')).toBe(true);

    // Second sync: create succeeds -> remaps -> delete executes against server-bm-77
    await harness.triggerOfflineSync();
    expect(calls).toEqual([
      { url: '/api/books/book-1/bookmarks', method: 'POST' },
      { url: '/api/books/book-1/bookmarks', method: 'POST' },
      { url: '/api/books/book-1/bookmarks/server-bm-77', method: 'DELETE' },
    ]);
    expect(harness.idb.stores.get('pendingBookmarks')?.rows.size).toBe(0);
  });
});
