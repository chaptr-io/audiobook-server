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
    version = 7;
    const keyPaths: Record<string, string> = {
      books: 'bookId',
      trackBlobs: 'key',
      ebooks: 'key',
      ebookAlignments: 'key',
      pendingProgress: 'bookId',
      pendingReadingProgress: 'key',
      pendingSessions: 'id',
      pendingBookmarks: 'id',
      pendingPreferences: 'id',
      pendingNotes: 'userId',
      meta: 'key',
    };
    const effectiveInitialStores: Record<string, Record<string, unknown>[]> = {
      meta: [
        { key: 'ownerUserId', value: 'user-1' },
        { key: 'offlineEpoch', value: '0' },
      ],
      ...initialStores,
    };
    for (const [name, keyPath] of Object.entries(keyPaths)) {
      const rows = new Map<string, Record<string, unknown>>();
      for (const row of effectiveInitialStores[name] ?? []) {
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
    deleteObjectStore: (name: string) => {
      stores.delete(name);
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
        onupgradeneeded: ((event: { oldVersion: number }) => void) | null;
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
          const prevVersion = version;
          version = targetVersion;
          req.onupgradeneeded?.({ oldVersion: prevVersion });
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

function createFakeCaches(initialCaches?: Record<string, Map<string, Response>>) {
  const store = new Map<string, Map<string, Response>>();
  if (initialCaches) {
    for (const [name, entries] of Object.entries(initialCaches)) {
      store.set(name, new Map(entries));
    }
  }
  const deletedCacheNames: string[] = [];
  const addedAllUrls: Array<{ cacheName: string; urls: string[] }> = [];
  const addedSingleUrls: Array<{ cacheName: string; url: string }> = [];
  const deletedRequestPaths: Array<{ cacheName: string; path: string }> = [];

  const getPathKey = (req: Request | string): string => {
    if (typeof req === 'string') return req;
    const u = new URL(req.url);
    return `${u.pathname}${u.search}`;
  };

  const makeCacheHandle = (cacheName: string) => {
    let entries = store.get(cacheName);
    if (!entries) {
      entries = new Map();
      store.set(cacheName, entries);
    }
    return {
      addAll: async (urls: string[]) => {
        addedAllUrls.push({ cacheName, urls: [...urls] });
        for (const u of urls) {
          entries!.set(u, new Response(`/* precached ${u} */`, { status: 200 }));
        }
      },
      add: async (url: string) => {
        addedSingleUrls.push({ cacheName, url });
        entries!.set(url, new Response(`/* asset ${url} */`, { status: 200 }));
      },
      keys: async () =>
        Array.from(entries!.keys()).map((k) => new Request(`https://books.example.com${k}`)),
      delete: async (req: Request | string) => {
        const key = getPathKey(req);
        deletedRequestPaths.push({ cacheName, path: key });
        return entries!.delete(key);
      },
      match: async (req: Request | string) => {
        const key = getPathKey(req);
        const found = entries!.get(key);
        return found ? found.clone() : undefined;
      },
      put: async (req: Request | string, res: Response) => {
        const key = getPathKey(req);
        entries!.set(key, res.clone());
      },
    };
  };

  const cachesMock = {
    open: async (name: string) => makeCacheHandle(name),
    keys: async () => Array.from(store.keys()),
    delete: async (name: string) => {
      deletedCacheNames.push(name);
      return store.delete(name);
    },
    match: async (req: Request | string) => {
      const key = getPathKey(req);
      for (const entries of store.values()) {
        const found = entries.get(key);
        if (found) return found.clone();
      }
      return undefined;
    },
  };

  return {
    cachesMock,
    store,
    deletedCacheNames,
    addedAllUrls,
    addedSingleUrls,
    deletedRequestPaths,
  };
}

function loadServiceWorkerHarness(opts: {
  initialStores?: Record<string, Record<string, unknown>[]>;
  initialCaches?: Record<string, Map<string, Response>>;
  navigatorMock?: unknown;
  passAuthMeToHandler?: boolean;
  fetchHandler: (url: string, init?: RequestInit) => Promise<Response>;
}) {
  const swSource = readFileSync(resolve(import.meta.dir, '../public/sw.js'), 'utf8');
  const idb = createFakeIndexedDb(opts.initialStores);
  const fakeCaches = createFakeCaches(opts.initialCaches);
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const postedMessages: unknown[] = [];
  let skipWaitingCalls = 0;
  let claimCalls = 0;

  const selfMock = {
    location: { origin: 'https://books.example.com' },
    skipWaiting: () => {
      skipWaitingCalls += 1;
      return Promise.resolve();
    },
    clients: {
      claim: () => {
        claimCalls += 1;
        return Promise.resolve();
      },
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

  const normalizedFetch = (input: string | { url: string }, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === '/api/auth/me' && !opts.passAuthMeToHandler) {
      return Promise.resolve(Response.json({ user: { id: 'user-1' } }));
    }
    return opts.fetchHandler(url, init);
  };

  const runner = new Function('self', 'caches', 'indexedDB', 'fetch', 'navigator', swSource);
  runner(selfMock, fakeCaches.cachesMock, idb.indexedDB, normalizedFetch, opts.navigatorMock ?? {});

  async function triggerInstall() {
    const handlers = listeners.get('install') ?? [];
    expect(handlers.length).toBeGreaterThan(0);
    const waits: Promise<unknown>[] = [];
    for (const handler of handlers) {
      handler({
        waitUntil: (p: Promise<unknown>) => {
          waits.push(p);
        },
      });
    }
    await Promise.all(waits);
  }

  async function triggerActivate() {
    const handlers = listeners.get('activate') ?? [];
    expect(handlers.length).toBeGreaterThan(0);
    const waits: Promise<unknown>[] = [];
    for (const handler of handlers) {
      handler({
        waitUntil: (p: Promise<unknown>) => {
          waits.push(p);
        },
      });
    }
    await Promise.all(waits);
  }

  async function triggerFetch(
    request: Request | { url: string; method: string; mode?: string }
  ): Promise<{ intercepted: boolean; response: Response | null }> {
    const handlers = listeners.get('fetch') ?? [];
    expect(handlers.length).toBeGreaterThan(0);
    let responsePromise: Promise<Response> | null = null;
    const waits: Promise<unknown>[] = [];
    for (const handler of handlers) {
      handler({
        request,
        respondWith: (p: Promise<Response>) => {
          responsePromise = p;
        },
        waitUntil: (p: Promise<unknown>) => {
          waits.push(p);
        },
      });
    }
    const pending = responsePromise as Promise<Response> | null;
    if (!pending) {
      return { intercepted: false, response: null };
    }
    const response = await pending;
    if (waits.length > 0) {
      await Promise.all(waits);
    }
    return { intercepted: true, response };
  }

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
    caches: fakeCaches,
    postedMessages,
    getSkipWaitingCalls: () => skipWaitingCalls,
    getClaimCalls: () => claimCalls,
    triggerInstall,
    triggerActivate,
    triggerFetch,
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
    expect(harness.idb.stores.has('ebooks')).toBe(true);
    expect(harness.idb.stores.has('ebookAlignments')).toBe(true);
    expect(harness.idb.stores.has('pendingProgress')).toBe(true);
    expect(harness.idb.stores.has('pendingReadingProgress')).toBe(true);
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

  test('does not delete a newer pendingProgress entry or overwrite newer offline book progress while an older PUT is in flight', async () => {
    const harness = loadServiceWorkerHarness({
      initialStores: {
        books: [
          {
            bookId: 'book-race',
            detail: {
              id: 'book-race',
              progress: { positionSec: 360, updatedAt: '2026-01-01T00:00:00.123Z' },
            },
          },
        ],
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
        return new Response(
          JSON.stringify({
            ok: true,
            progress: { positionSec: 120, updatedAt: '2026-01-01T00:00:00Z' },
          }),
          { status: 200 }
        );
      },
    });

    await harness.triggerOfflineSync();

    const remaining = harness.idb.stores.get('pendingProgress')?.rows.get('book-race');
    expect(remaining).toBeDefined();
    expect(remaining?.positionSec).toBe(360);
    expect(remaining?.updatedAt).toBe('2026-01-01T00:00:00.123Z');
    const cachedBook = harness.idb.stores.get('books')?.rows.get('book-race') as
      | { detail?: { progress?: { positionSec?: number } } }
      | undefined;
    expect(cachedBook?.detail?.progress?.positionSec).toBe(360);
    expect(harness.postedMessages).toEqual([{ type: 'OFFLINE_SYNC_COMPLETE', bookIds: [] }]);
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

    let offline = false;
    const runner = new Function('self', 'caches', 'indexedDB', 'fetch', swSource);
    runner(
      selfMock,
      cachesMock,
      createFakeIndexedDb().indexedDB,
      async (input: Request | string) => {
        if (offline) throw new TypeError('Offline');
        const url = typeof input === 'string' ? input : input.url;
        const pathname = new URL(url, 'https://books.example.com').pathname;
        if (pathname === '/theme-init.js') {
          precachedUrls.push('/theme-init.js');
          return new Response('/* cached /theme-init.js */', {
            status: 200,
            headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
          });
        }
        if (pathname === '/' || pathname === '/index.html') {
          return new Response('<html></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        return new Response('', { status: 404 });
      }
    );

    // Trigger install while online -> verify /theme-init.js is precached via fetch + cache.put
    let installWait: Promise<unknown> | null = null;
    for (const fn of listeners.get('install') ?? []) {
      fn({ waitUntil: (p: Promise<unknown>) => (installWait = p) });
    }
    await installWait;
    expect(precachedUrls).toContain('/theme-init.js');
    expect(cachedMap.has('/theme-init.js')).toBe(true);

    // Trigger fetch for /theme-init.js while offline -> served from cache
    offline = true;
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
      return new Response(JSON.stringify({ name: 'Advanced Audiobook Server' }), {
        status: 200,
        headers: { 'Content-Type': 'application/manifest+json' },
      });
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

  test('install fetches precache-manifest.json, caches valid /assets/* entries, prunes stale assets, and calls skipWaiting', async () => {
    const activeShellCache = 'audiobook-app-shell-__APP_SHELL_REVISION__';
    const initialAppShell = new Map<string, Response>([
      [
        '/index.html',
        new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
      ],
      [
        '/assets/old-chunk-111.js',
        new Response('old', { status: 200, headers: { 'Content-Type': 'text/javascript' } }),
      ],
      [
        '/assets/keep-chunk-222.js',
        new Response('keep', { status: 200, headers: { 'Content-Type': 'text/javascript' } }),
      ],
    ]);

    const harness = loadServiceWorkerHarness({
      initialCaches: {
        [activeShellCache]: initialAppShell,
      },
      fetchHandler: async (url) => {
        const pathname = new URL(url, 'https://books.example.com').pathname;
        if (pathname === '/precache-manifest.json') {
          return new Response(
            JSON.stringify([
              '/assets/keep-chunk-222.js',
              '/assets/new-chunk-333.js',
              '/ignored-outside-assets.js',
              42,
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (pathname === '/' || pathname === '/index.html') {
          return new Response('<html></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        }
        if (pathname === '/theme-init.js' || pathname.startsWith('/assets/')) {
          return new Response(`/* ${pathname} */`, {
            status: 200,
            headers: { 'Content-Type': 'text/javascript' },
          });
        }
        if (pathname === '/manifest.webmanifest') {
          return new Response('{}', {
            status: 200,
            headers: { 'Content-Type': 'application/manifest+json' },
          });
        }
        return new Response('', { status: 404 });
      },
    });

    await harness.triggerInstall();

    expect(harness.getSkipWaitingCalls()).toBe(1);
    expect(harness.caches.deletedRequestPaths).toEqual([
      { cacheName: activeShellCache, path: '/assets/old-chunk-111.js' },
    ]);

    const shellEntries = harness.caches.store.get(activeShellCache)!;
    expect(shellEntries.has('/assets/old-chunk-111.js')).toBe(false);
    expect(shellEntries.has('/assets/keep-chunk-222.js')).toBe(true);
    expect(shellEntries.has('/assets/new-chunk-333.js')).toBe(true);
    expect(shellEntries.has('/index.html')).toBe(true);
    expect(shellEntries.has('/theme-init.js')).toBe(true);
  });

  test('activate deletes obsolete caches while preserving APP_SHELL_CACHE, OFFLINE_AUDIO_CACHE, and COVER_THUMB_CACHE', async () => {
    const activeShellCache = 'audiobook-app-shell-__APP_SHELL_REVISION__';
    const harness = loadServiceWorkerHarness({
      initialCaches: {
        [activeShellCache]: new Map(),
        'audiobook-offline-audio-v1': new Map(),
        'audiobook-cover-thumbs-v1': new Map(),
        'audiobook-app-shell-v1': new Map(),
        'audiobook-app-shell-v0': new Map(),
        'stale-legacy-cache': new Map(),
      },
      fetchHandler: async () => new Response('', { status: 200 }),
    });

    await harness.triggerActivate();

    expect(harness.getClaimCalls()).toBe(1);
    expect(harness.caches.deletedCacheNames.sort()).toEqual([
      'audiobook-app-shell-v0',
      'audiobook-app-shell-v1',
      'stale-legacy-cache',
    ]);
    expect(harness.caches.store.has(activeShellCache)).toBe(true);
    expect(harness.caches.store.has('audiobook-offline-audio-v1')).toBe(true);
    expect(harness.caches.store.has('audiobook-cover-thumbs-v1')).toBe(true);
  });

  test('fetch bypasses /api/*, /health, /__offline_audio__/*, non-GET, and cross-origin requests', async () => {
    let fetchCalls = 0;
    const harness = loadServiceWorkerHarness({
      fetchHandler: async () => {
        fetchCalls += 1;
        return new Response('ok', { status: 200 });
      },
    });

    const bypassRequests = [
      new Request('https://books.example.com/api/books', { method: 'GET' }),
      new Request('https://books.example.com/api', { method: 'GET' }),
      new Request('https://books.example.com/api/books/b1/cover?size=thumb', { method: 'GET' }), // missing ?v=
      new Request('https://books.example.com/health', { method: 'GET' }),
      new Request('https://books.example.com/__offline_audio__/b1/t1', { method: 'GET' }),
      new Request('https://books.example.com/assets/app.js', { method: 'POST' }),
      new Request('https://other-origin.example.com/assets/app.js', { method: 'GET' }),
    ];

    for (const req of bypassRequests) {
      const res = await harness.triggerFetch(req);
      expect(res.intercepted).toBe(false);
    }
    expect(fetchCalls).toBe(0);
  });

  test('fetch serves /assets/* Cache-First and returns 503 offline on uncached miss', async () => {
    let networkCalls = 0;
    let offline = false;
    const harness = loadServiceWorkerHarness({
      fetchHandler: async (url) => {
        networkCalls += 1;
        if (offline) throw new TypeError('Network offline');
        return new Response(`bundle:${url}`, {
          status: 200,
          headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
        });
      },
    });

    const assetReq = new Request('https://books.example.com/assets/main-abc123.js', {
      method: 'GET',
    });

    // 1. Cache miss -> network fetch & populate APP_SHELL_CACHE
    const first = await harness.triggerFetch(assetReq);
    expect(first.intercepted).toBe(true);
    expect(first.response!.status).toBe(200);
    expect(await first.response!.text()).toBe(
      'bundle:https://books.example.com/assets/main-abc123.js'
    );
    expect(networkCalls).toBe(1);

    // 2. Cache hit -> served from cache without touching network
    const second = await harness.triggerFetch(assetReq);
    expect(second.intercepted).toBe(true);
    expect(await second.response!.text()).toBe(
      'bundle:https://books.example.com/assets/main-abc123.js'
    );
    expect(networkCalls).toBe(1);

    // 3. Uncached asset while offline -> 503 Offline
    offline = true;
    const miss = await harness.triggerFetch(
      new Request('https://books.example.com/assets/missing-xyz.js', { method: 'GET' })
    );
    expect(miss.intercepted).toBe(true);
    expect(miss.response!.status).toBe(503);
  });

  test('fetch serves versioned cover thumbnails Cache-First and evicts oldest entries past 500 cap', async () => {
    const initialCovers = new Map<string, Response>();
    for (let i = 0; i < 500; i++) {
      initialCovers.set(
        `/api/books/book-${i}/cover?size=thumb&v=1`,
        new Response(`img-${i}`, { status: 200, headers: { 'Content-Type': 'image/webp' } })
      );
    }

    let networkCalls = 0;
    const harness = loadServiceWorkerHarness({
      initialCaches: {
        'audiobook-cover-thumbs-v1': initialCovers,
      },
      fetchHandler: async (url) => {
        networkCalls += 1;
        return new Response(`fresh:${url}`, {
          status: 200,
          headers: { 'Content-Type': 'image/webp' },
        });
      },
    });

    // Cached hit returns immediately without calling fetch
    const hit = await harness.triggerFetch(
      new Request('https://books.example.com/api/books/book-10/cover?size=thumb&v=1', {
        method: 'GET',
      })
    );
    expect(hit.intercepted).toBe(true);
    expect(await hit.response!.text()).toBe('img-10');
    expect(networkCalls).toBe(0);

    // Cache miss on 501st cover fetches, caches, and evicts oldest entry (book-0)
    const miss = await harness.triggerFetch(
      new Request('https://books.example.com/api/books/book-500/cover?size=small&v=2', {
        method: 'GET',
      })
    );
    expect(miss.intercepted).toBe(true);
    expect(miss.response!.status).toBe(200);
    expect(networkCalls).toBe(1);

    // Let async cache.put(...).then(...) eviction settle
    await new Promise((r) => setTimeout(r, 10));
    const coverEntries = harness.caches.store.get('audiobook-cover-thumbs-v1')!;
    expect(coverEntries.size).toBe(500);
    expect(coverEntries.has('/api/books/book-0/cover?size=thumb&v=1')).toBe(false);
    expect(coverEntries.has('/api/books/book-500/cover?size=small&v=2')).toBe(true);
  });

  test('fetch handles SPA navigation Network-First, updates /index.html cache, and falls back offline', async () => {
    let offline = false;
    const harness = loadServiceWorkerHarness({
      initialCaches: {
        'audiobook-app-shell-v1': new Map([
          ['/index.html', new Response('<html>cached-old</html>', { status: 200 })],
        ]),
      },
      fetchHandler: async () => {
        if (offline) throw new TypeError('Offline');
        return new Response('<html>fresh-shell</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
    });

    const navReq = {
      url: 'https://books.example.com/library/lib-1/books',
      method: 'GET',
      mode: 'navigate',
    };

    // Online: returns fresh HTML and updates /index.html in APP_SHELL_CACHE
    const onlineRes = await harness.triggerFetch(navReq);
    expect(onlineRes.intercepted).toBe(true);
    expect(await onlineRes.response!.text()).toBe('<html>fresh-shell</html>');

    // Offline: serves the updated /index.html from cache
    offline = true;
    const offlineRes = await harness.triggerFetch(navReq);
    expect(offlineRes.intercepted).toBe(true);
    expect(offlineRes.response!.status).toBe(200);
    expect(await offlineRes.response!.text()).toBe('<html>fresh-shell</html>');
  });

  test('swFetchWithAuthRefresh handles 401 by calling POST /api/auth/refresh and retrying the sync request', async () => {
    const calls: Array<{ url: string; method?: string; body?: string; credentials?: string }> = [];
    let putAttempts = 0;

    const harness = loadServiceWorkerHarness({
      initialStores: {
        pendingProgress: [
          {
            bookId: 'book-auth',
            trackId: 't1',
            positionSec: 120,
            isFinished: false,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
      fetchHandler: async (url, init) => {
        calls.push({
          url,
          method: init?.method,
          body: init?.body ? String(init.body) : undefined,
          credentials: init?.credentials,
        });
        if (url === '/api/books/book-auth/progress') {
          putAttempts += 1;
          if (putAttempts === 1) {
            return new Response(JSON.stringify({ error: 'Token expired' }), { status: 401 });
          }
          return new Response(JSON.stringify({ applied: true, progress: { positionSec: 120 } }), {
            status: 200,
          });
        }
        if (url === '/api/auth/refresh') {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response('', { status: 404 });
      },
    });

    await harness.triggerOfflineSync();

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'PUT /api/books/book-auth/progress',
      'POST /api/auth/refresh',
      'PUT /api/books/book-auth/progress',
    ]);
    expect(calls[1]?.credentials).toBe('include');
    expect(JSON.parse(calls[1]?.body ?? '{}')).toEqual({ setCookies: true });
    expect(harness.idb.stores.get('pendingProgress')?.rows.size).toBe(0);
    expect(harness.postedMessages).toEqual([
      {
        type: 'OFFLINE_SYNC_COMPLETE',
        bookIds: ['book-auth'],
        syncedProgress: [{ positionSec: 120 }],
      },
    ]);

    // When /api/auth/refresh itself fails (401), do NOT retry PUT, stop storming, and keep pending item queued
    const failCalls: string[] = [];
    const failHarness = loadServiceWorkerHarness({
      initialStores: {
        pendingProgress: [
          {
            bookId: 'book-auth-fail',
            trackId: 't1',
            positionSec: 120,
            isFinished: false,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          {
            bookId: 'book-auth-fail-2',
            trackId: 't2',
            positionSec: 240,
            isFinished: false,
            updatedAt: '2026-01-01T00:01:00.000Z',
          },
        ],
      },
      fetchHandler: async (url, init) => {
        failCalls.push(`${init?.method ?? 'GET'} ${url}`);
        return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
      },
    });
    await failHarness.triggerOfflineSync();
    expect(failCalls).toEqual(['PUT /api/books/book-auth-fail/progress', 'POST /api/auth/refresh']);
    expect(failHarness.idb.stores.get('pendingProgress')?.rows.has('book-auth-fail')).toBe(true);
    expect(failHarness.idb.stores.get('pendingProgress')?.rows.has('book-auth-fail-2')).toBe(true);
  });

  test('BUG-6 regression: PUT /progress returning { applied: false, progress: <newer> } writes newer server progress back into IDB books store', async () => {
    const newerServerProgress = {
      bookId: 'book-bug6',
      trackId: 't2',
      positionSec: 950,
      isFinished: false,
      finishedAt: null,
      clientUpdatedAt: '2026-01-01T00:10:00.000Z',
      serverUpdatedAt: '2026-01-01T00:10:01.000Z',
    };

    const harness = loadServiceWorkerHarness({
      initialStores: {
        books: [
          {
            bookId: 'book-bug6',
            detail: {
              id: 'book-bug6',
              title: 'Bug 6 Book',
              progress: {
                bookId: 'book-bug6',
                trackId: 't1',
                positionSec: 100,
                isFinished: false,
                finishedAt: null,
                clientUpdatedAt: '2026-01-01T00:00:00.000Z',
                serverUpdatedAt: '2026-01-01T00:00:00.000Z',
              },
              bookmarks: [],
            },
          },
        ],
        pendingProgress: [
          {
            bookId: 'book-bug6',
            trackId: 't1',
            positionSec: 180,
            isFinished: false,
            updatedAt: '2026-01-01T00:02:00.000Z',
          },
        ],
      },
      fetchHandler: async () =>
        new Response(JSON.stringify({ applied: false, progress: newerServerProgress }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    await harness.triggerOfflineSync();

    const storedBook = harness.idb.stores.get('books')?.rows.get('book-bug6') as
      | { detail?: { progress?: Record<string, unknown> } }
      | undefined;
    expect(storedBook?.detail?.progress).toEqual(newerServerProgress);
    expect(harness.idb.stores.get('pendingProgress')?.rows.has('book-bug6')).toBe(false);
    expect(harness.postedMessages).toEqual([
      {
        type: 'OFFLINE_SYNC_COMPLETE',
        bookIds: ['book-bug6'],
        syncedProgress: [newerServerProgress],
      },
    ]);
  });

  test('remaps local-bm-* inside IDB books[bookId].detail.bookmarks and posts OFFLINE_SYNC_COMPLETE to window clients', async () => {
    const serverBookmark = {
      id: 'server-bm-500',
      bookId: 'book-bm',
      trackId: 't1',
      positionSec: 240,
      timeSec: 240,
      title: 'Great quote',
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:05:00.000Z',
    };

    const harness = loadServiceWorkerHarness({
      initialStores: {
        books: [
          {
            bookId: 'book-bm',
            detail: {
              id: 'book-bm',
              title: 'Bookmark Book',
              bookmarks: [
                {
                  id: 'local-bm-500',
                  bookId: 'book-bm',
                  trackId: 't1',
                  positionSec: 240,
                  timeSec: 240,
                  title: 'Great quote',
                },
                {
                  id: 'existing-server-bm',
                  bookId: 'book-bm',
                  trackId: 't1',
                  positionSec: 600,
                  timeSec: 600,
                  title: 'Keep untouched',
                },
              ],
            },
          },
        ],
        pendingBookmarks: [
          {
            id: 'op-bm-create',
            bookId: 'book-bm',
            op: 'create',
            bookmarkId: 'local-bm-500',
            timeSec: 240,
            title: 'Great quote',
            createdAt: '2026-01-01T10:00:00.000Z',
          },
        ],
      },
      fetchHandler: async () =>
        new Response(JSON.stringify({ bookmark: serverBookmark }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    await harness.triggerOfflineSync();

    const storedBook = harness.idb.stores.get('books')?.rows.get('book-bm') as
      | { detail?: { bookmarks?: Array<{ id: string; title: string }> } }
      | undefined;
    expect(storedBook?.detail?.bookmarks?.map((b) => b.id)).toEqual([
      'server-bm-500',
      'existing-server-bm',
    ]);
    expect(harness.idb.stores.get('pendingBookmarks')?.rows.size).toBe(0);
    expect(harness.postedMessages).toEqual([
      {
        type: 'OFFLINE_SYNC_COMPLETE',
        bookIds: ['book-bm'],
        bookmarkRemaps: [
          {
            bookId: 'book-bm',
            localId: 'local-bm-500',
            bookmark: expect.objectContaining({ id: 'server-bm-500' }),
          },
        ],
      },
    ]);
  });

  test('coordinates concurrent offline sync flushes via navigator.locks mutual exclusion', async () => {
    const lockNames: string[] = [];
    let lockChain: Promise<unknown> = Promise.resolve();
    const locksMock = {
      request: (name: string, cb: () => Promise<unknown>) => {
        lockNames.push(name);
        const run = lockChain.then(() => cb());
        lockChain = run.catch(() => {});
        return run;
      },
    };

    let putCalls = 0;
    const harness = loadServiceWorkerHarness({
      navigatorMock: { locks: locksMock },
      initialStores: {
        pendingProgress: [
          {
            bookId: 'book-lock',
            trackId: 't1',
            positionSec: 300,
            isFinished: false,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
      fetchHandler: async () => {
        putCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(JSON.stringify({ applied: true, progress: { positionSec: 300 } }), {
          status: 200,
        });
      },
    });

    // Fire two sync events concurrently: navigator.locks serializes them so the second sees an empty queue
    await Promise.all([harness.triggerOfflineSync(), harness.triggerOfflineSync()]);

    expect(lockNames).toEqual(['audiobook-offline-sync', 'audiobook-offline-sync']);
    expect(putCalls).toBe(1);
    expect(harness.idb.stores.get('pendingProgress')?.rows.size).toBe(0);
  });

  test('forwards autoNormalizeEnabled, drcEnabled, and preferredVersionId and picks newest bookmark rename', async () => {
    const sentBodies: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const harness = loadServiceWorkerHarness({
      initialStores: {
        books: [
          {
            bookId: 'book-bm2',
            detail: {
              id: 'book-bm2',
              title: 'BM Book',
              bookmarks: [
                {
                  id: 'local-bm-1',
                  bookId: 'book-bm2',
                  trackId: 't1',
                  positionSec: 10,
                  timeSec: 10,
                  title: 'Final Title',
                },
              ],
            },
          },
        ],
        pendingProgress: [
          {
            bookId: 'book-ov',
            trackId: 't1',
            preferredVersionId: 'ver-2',
            positionSec: 100,
            isFinished: false,
            autoNormalizeEnabled: true,
            drcEnabled: false,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        pendingBookmarks: [
          {
            id: 'op-1',
            op: 'create',
            bookId: 'book-bm2',
            bookmarkId: 'local-bm-1',
            timeSec: 10,
            title: 'Initial',
            createdAt: '2026-01-01T00:00:01.000Z',
          },
          {
            id: 'op-2',
            op: 'update',
            bookId: 'book-bm2',
            bookmarkId: 'local-bm-1',
            title: 'First Rename',
            createdAt: '2026-01-01T00:00:02.000Z',
          },
          {
            id: 'op-3',
            op: 'update',
            bookId: 'book-bm2',
            bookmarkId: 'local-bm-1',
            title: 'Final Title',
            createdAt: '2026-01-01T00:00:03.000Z',
          },
        ],
      },
      fetchHandler: async (url, init) => {
        const method = init?.method ?? 'GET';
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        sentBodies.push({ url, method, body });
        if (url.endsWith('/progress')) {
          return new Response(JSON.stringify({ applied: true, progress: { bookId: 'book-ov' } }), {
            status: 200,
          });
        }
        if (method === 'POST' && url.endsWith('/bookmarks')) {
          return new Response(
            JSON.stringify({
              bookmark: { id: 'srv-bm-9', bookId: 'book-bm2', timeSec: 10, title: 'Initial' },
            }),
            { status: 201 }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    await harness.triggerOfflineSync();

    const progCall = sentBodies.find((c) => c.url.endsWith('/progress'));
    expect(progCall?.body.preferredVersionId).toBe('ver-2');
    expect(progCall?.body.autoNormalizeEnabled).toBe(true);
    expect(progCall?.body.drcEnabled).toBe(false);

    const msg = harness.postedMessages[0] as {
      bookmarkRemaps?: Array<{ bookmark: { title: string } }>;
    };
    expect(msg.bookmarkRemaps?.[0]?.bookmark.title).toBe('Final Title');
  });

  test('flushes per-ebook pendingReadingProgress to PUT /api/books/:bookId/ebooks/:ebookId/reading-progress and updates matching ebook in IDB', async () => {
    const calls: Array<{ url: string; method?: string; body?: Record<string, unknown> }> = [];
    const harness = loadServiceWorkerHarness({
      initialStores: {
        books: [
          {
            bookId: 'book-rp',
            detail: {
              id: 'book-rp',
              title: 'Multi Ebook Book',
              ebooks: [
                { id: 'ebk-1', filename: 'Book.epub', readingProgress: null },
                { id: 'ebk-2', filename: 'Maps.pdf', readingProgress: null },
              ],
            },
          },
        ],
        pendingReadingProgress: [
          {
            key: 'book-rp:ebk-2',
            bookId: 'book-rp',
            ebookId: 'ebk-2',
            cfi: 'page:9',
            fraction: 0.45,
            chapterIndex: null,
            chapterTitle: 'Page 9',
            chapterFraction: null,
            ebookSha256: 'sha-2',
            updatedAt: '2026-01-02T12:00:00.000Z',
          },
        ],
      },
      fetchHandler: async (url, init) => {
        calls.push({
          url,
          method: init?.method,
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined,
        });
        return new Response(
          JSON.stringify({
            applied: true,
            readingProgress: {
              bookId: 'book-rp',
              ebookId: 'ebk-2',
              cfi: 'page:9',
              fraction: 0.45,
              chapterIndex: null,
              chapterTitle: 'Page 9',
              chapterFraction: null,
              ebookSha256: 'sha-2',
              clientUpdatedAt: '2026-01-02T12:00:00.000Z',
              serverUpdatedAt: '2026-01-02T12:00:01.000Z',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    await harness.triggerOfflineSync();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('PUT');
    expect(calls[0]?.url).toBe('/api/books/book-rp/ebooks/ebk-2/reading-progress');
    expect(calls[0]?.body?.fraction).toBe(0.45);
    expect(harness.idb.stores.get('pendingReadingProgress')?.rows.size).toBe(0);

    const cachedBook = harness.idb.stores.get('books')?.rows.get('book-rp') as {
      detail?: {
        ebooks?: Array<{ id: string; readingProgress?: { fraction?: number } | null }>;
        readingProgressSummary?: { ebookId?: string; fraction?: number };
      };
    };
    expect(cachedBook?.detail?.ebooks?.[0]?.readingProgress).toBeNull();
    expect(cachedBook?.detail?.ebooks?.[1]?.readingProgress?.fraction).toBe(0.45);
    expect(cachedBook?.detail?.readingProgressSummary?.ebookId).toBe('ebk-2');
  });

  test('refuses to flush queues on owner mismatch and flushes pendingPreferences + owner-matched pendingNotes (F-07, F-25)', async () => {
    const mismatchCalls: string[] = [];
    const mismatchHarness = loadServiceWorkerHarness({
      passAuthMeToHandler: true,
      initialStores: {
        pendingProgress: [
          {
            bookId: 'book-a',
            trackId: 't1',
            positionSec: 50,
            isFinished: false,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
      fetchHandler: async (url) => {
        mismatchCalls.push(url);
        if (url === '/api/auth/me') {
          return Response.json({ user: { id: 'user-2' } });
        }
        return new Response('', { status: 200 });
      },
    });
    await mismatchHarness.triggerOfflineSync();
    expect(mismatchCalls).toEqual(['/api/auth/me']);
    expect(mismatchHarness.idb.stores.get('pendingProgress')?.rows.has('book-a')).toBe(true);

    // Flushes pendingPreferences and only owner-matched pendingNotes with X-Sync-Expected-User-Id
    const syncCalls: Array<{ url: string; method?: string; expectedUser: string | null }> = [];
    const okHarness = loadServiceWorkerHarness({
      initialStores: {
        pendingPreferences: [{ id: 'current', version: 1, patch: { rewindSec: 15 } }],
        pendingNotes: [
          { userId: 'user-1', content: 'my note' },
          { userId: 'user-2', content: 'other user note' },
        ],
      },
      fetchHandler: async (url, init) => {
        const headers = new Headers(init?.headers);
        syncCalls.push({
          url,
          method: init?.method,
          expectedUser: headers.get('X-Sync-Expected-User-Id'),
        });
        return Response.json({ ok: true });
      },
    });
    await okHarness.triggerOfflineSync();
    expect(syncCalls).toEqual([
      { url: '/api/preferences', method: 'PATCH', expectedUser: 'user-1' },
      { url: '/api/notes', method: 'PUT', expectedUser: 'user-1' },
    ]);
    expect(okHarness.idb.stores.get('pendingPreferences')?.rows.size).toBe(0);
    expect(okHarness.idb.stores.get('pendingNotes')?.rows.has('user-1')).toBe(false);
    expect(okHarness.idb.stores.get('pendingNotes')?.rows.has('user-2')).toBe(true);
  });
});
