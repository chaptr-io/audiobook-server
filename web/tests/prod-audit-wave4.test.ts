import { afterEach, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveRefreshUserSession } from '../src/context/AuthContext';
import { ApiError, refreshAuthCookieDetailed, setAuthExpiredHandler } from '../src/lib/api';
import { subscribeServerEvents } from '../src/lib/events';
import { triggerNativeApkDownloadAndInstall } from '../src/lib/native-bridge';
import type { User } from '../src/types/api';

function createSwHarness(fetchHandler: (req: Request | string) => Promise<Response>) {
  const swSource = readFileSync(resolve(import.meta.dir, '../public/sw.js'), 'utf8');
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const cachesStore = new Map<string, Map<string, Response>>();

  const keyFor = (req: Request | string): string => {
    if (typeof req === 'string') return req;
    const u = new URL(req.url);
    return `${u.pathname}${u.search}`;
  };

  const openCache = async (name: string) => {
    let entries = cachesStore.get(name);
    if (!entries) {
      entries = new Map();
      cachesStore.set(name, entries);
    }
    return {
      match: async (req: Request | string) => entries!.get(keyFor(req))?.clone(),
      put: async (req: Request | string, res: Response) => {
        entries!.set(keyFor(req), res.clone());
      },
      delete: async (req: Request | string) => entries!.delete(keyFor(req)),
      keys: async () =>
        Array.from(entries!.keys()).map((k) => new Request(`https://books.example.com${k}`)),
    };
  };

  const selfMock = {
    location: { origin: 'https://books.example.com' },
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve(), matchAll: async () => [] },
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
  };

  const cachesMock = {
    open: openCache,
    keys: async () => Array.from(cachesStore.keys()),
    delete: async (name: string) => cachesStore.delete(name),
  };

  const runner = new Function('self', 'caches', 'indexedDB', 'fetch', swSource);
  runner(selfMock, cachesMock, {}, fetchHandler);

  return {
    cachesStore,
    async dispatchFetch(request: Request) {
      let responsePromise: Promise<Response> | null = null;
      const waitUntils: Promise<unknown>[] = [];
      for (const fn of listeners.get('fetch') ?? []) {
        fn({
          request,
          respondWith: (p: Promise<Response>) => {
            responsePromise = p;
          },
          waitUntil: (p: Promise<unknown>) => {
            waitUntils.push(p);
          },
        });
      }
      if (!responsePromise) return { intercepted: false, response: null as Response | null };
      const response = await responsePromise;
      await Promise.allSettled(waitUntils);
      return { intercepted: true, response };
    },
  };
}

describe('Prod audit Wave 4 — Service Worker anti-poisoning & 5xx offline fallback', () => {
  it('falls back to cached /index.html on navigate 502/503/504 responses and bypasses /abs/*', async () => {
    const harness = createSwHarness(async () => new Response('Bad Gateway', { status: 502 }));
    const cacheName = 'audiobook-app-shell-__APP_SHELL_REVISION__';
    harness.cachesStore.set(
      cacheName,
      new Map([
        [
          '/index.html',
          new Response('<!doctype html><html><body>cached-shell</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          }),
        ],
      ])
    );

    const navReq = new Request('https://books.example.com/library/1', { method: 'GET' });
    Object.defineProperty(navReq, 'mode', { value: 'navigate' });
    const navRes = await harness.dispatchFetch(navReq);
    expect(navRes.intercepted).toBe(true);
    expect(navRes.response?.status).toBe(200);
    expect(await navRes.response?.text()).toContain('cached-shell');

    const absRes = await harness.dispatchFetch(
      new Request('https://books.example.com/abs/api/items/1', { method: 'GET' })
    );
    expect(absRes.intercepted).toBe(false);
  });

  it('refuses to cache HTML login pages or redirected responses for /assets/*, .webmanifest, and cover thumbs', async () => {
    const harness = createSwHarness(async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.includes('redirected')) {
        const res = new Response('console.log(1)', {
          status: 200,
          headers: { 'Content-Type': 'text/javascript' },
        });
        Object.defineProperty(res, 'redirected', { value: true });
        return res;
      }
      return new Response('<html><body>Authelia Login</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    });

    await harness.dispatchFetch(new Request('https://books.example.com/assets/app-123.js'));
    await harness.dispatchFetch(new Request('https://books.example.com/assets/redirected-123.js'));
    await harness.dispatchFetch(new Request('https://books.example.com/manifest.webmanifest'));
    await harness.dispatchFetch(
      new Request('https://books.example.com/api/books/b1/cover?size=thumb&v=2')
    );

    const shellCache = harness.cachesStore.get('audiobook-app-shell-__APP_SHELL_REVISION__');
    expect(shellCache?.has('/assets/app-123.js')).toBeFalsy();
    expect(shellCache?.has('/assets/redirected-123.js')).toBeFalsy();
    expect(shellCache?.has('/manifest.webmanifest')).toBeFalsy();
    const coverCache = harness.cachesStore.get('audiobook-cover-thumbs-v1');
    expect(coverCache?.size ?? 0).toBe(0);
  });
});

describe('Prod audit Wave 4 — Proxy/CSRF 403 vs account_disabled classification', () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setAuthExpiredHandler(null);
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('treats generic/HTML/CSRF 403 as transient_error and only code=account_disabled 403 as unauthorized', async () => {
    (globalThis as { window?: unknown }).window = new EventTarget();
    let expiredCalls = 0;
    setAuthExpiredHandler(() => {
      expiredCalls += 1;
    });

    // Reverse proxy / WAF HTML 403 -> transient_error (must NOT sign user out)
    globalThis.fetch = (async () =>
      new Response('<html><body>403 Forbidden by Nginx</body></html>', {
        status: 403,
        headers: { 'Content-Type': 'text/html' },
      })) as unknown as typeof fetch;
    expect(await refreshAuthCookieDetailed()).toBe('transient_error');
    expect(expiredCalls).toBe(0);

    // JSON 403 from CSRF mismatch without account_disabled code -> transient_error
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Cross-site request blocked' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;
    expect(await refreshAuthCookieDetailed()).toBe('transient_error');
    expect(expiredCalls).toBe(0);

    // Explicit disabled account 403 -> unauthorized
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Account is disabled', code: 'account_disabled' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;
    expect(await refreshAuthCookieDetailed()).toBe('unauthorized');

    // resolveRefreshUserSession matches the same 403 distinction
    const user: User = {
      id: 'u1',
      username: 'alice',
      role: 'user',
      isActive: true,
      permissions: {
        canAccessAllLibraries: true,
        allowedLibraryIds: [],
        canDownload: true,
        canAccessExplicit: true,
      },
      createdAt: '2026-01-01T00:00:00Z',
    };
    expect(
      await resolveRefreshUserSession(
        async () => {
          throw new ApiError(403, 'WAF blocked');
        },
        async () => 'ok'
      )
    ).toEqual({ status: 'transient_error' });

    expect(
      await resolveRefreshUserSession(
        async () => {
          throw new ApiError(403, 'Account is disabled', { code: 'account_disabled' });
        },
        async () => 'ok'
      )
    ).toEqual({ status: 'unauthorized' });

    expect(
      await resolveRefreshUserSession(
        async () => ({ user, sessionId: 's1' }),
        async () => 'ok'
      )
    ).toEqual({ status: 'ok', user, sessionId: 's1' });
  });
});

describe('Prod audit Wave 4 — SSE jitter, briefSameBoot & native APK update bridge', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalDocument = (globalThis as { document?: unknown }).document;
  const originalNavigator = (globalThis as { navigator?: unknown }).navigator;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
    if (originalNavigator === undefined) {
      delete (globalThis as { navigator?: unknown }).navigator;
    } else {
      (globalThis as { navigator?: unknown }).navigator = originalNavigator;
    }
  });

  it('applies [0.5x, 1.0x] jitter to SSE reconnect backoffs and emits briefSameBoot based on bootId', async () => {
    const winTarget = new EventTarget();
    const scheduledDelays: number[] = [];
    const fakeWin = Object.assign(winTarget, {
      setTimeout: (fn: () => void, ms?: number) => {
        const delay = ms ?? 0;
        if (delay < 1000) {
          scheduledDelays.push(delay);
          return setTimeout(fn, 2) as unknown as number;
        }
        return setTimeout(fn, delay) as unknown as number;
      },
      clearTimeout: (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
    });
    (globalThis as { window?: unknown }).window = fakeWin;
    (globalThis as { document?: unknown }).document = Object.assign(new EventTarget(), {
      visibilityState: 'visible',
    });
    (globalThis as { navigator?: unknown }).navigator = { onLine: true };

    const instances: Array<{
      listeners: Map<string, Array<(ev: unknown) => void>>;
      closed: boolean;
      onerror: ((ev: unknown) => void) | null;
      addEventListener: (t: string, fn: (ev: unknown) => void) => void;
      close: () => void;
      emit: (t: string, data: unknown) => void;
    }> = [];

    const reconnectInfos: Array<{ briefSameBoot: boolean }> = [];
    const unsubscribe = subscribeServerEvents(
      {
        onReconnect: (info) => {
          if (info) reconnectInfos.push(info);
        },
      },
      {
        initialBackoffMs: 100,
        maxBackoffMs: 400,
        connectTimeoutMs: 5000,
        heartbeatTimeoutMs: 5000,
        random: () => 0, // 0.5x lower jitter bound
        ensureFreshSession: async () => 'ok',
        eventSourceFactory: () => {
          const inst = {
            listeners: new Map<string, Array<(ev: unknown) => void>>(),
            closed: false,
            onerror: null as ((ev: unknown) => void) | null,
            addEventListener(t: string, fn: (ev: unknown) => void) {
              const list = this.listeners.get(t) ?? [];
              list.push(fn);
              this.listeners.set(t, list);
            },
            close() {
              this.closed = true;
            },
            emit(t: string, data: unknown) {
              for (const fn of this.listeners.get(t) ?? []) {
                fn({ data: JSON.stringify(data) });
              }
            },
          };
          instances.push(inst);
          return inst as unknown as EventSource;
        },
      }
    );

    try {
      await new Promise((r) => setTimeout(r, 20));
      expect(instances.length).toBe(1);
      instances[0]!.emit('connected', { sessionId: 's1', bootId: 'boot-A' });

      // Brief drop -> same bootId => briefSameBoot === true, jittered backoff === 50ms (0.5 * 100)
      instances[0]!.onerror?.({});
      await new Promise((r) => setTimeout(r, 30));
      expect(scheduledDelays[0]).toBe(50);
      expect(instances.length).toBe(2);
      instances[1]!.emit('connected', { sessionId: 's1', bootId: 'boot-A' });
      expect(reconnectInfos).toEqual([{ briefSameBoot: true }]);

      // Drop followed by new server bootId => briefSameBoot === false (triggers full reload)
      instances[1]!.onerror?.({});
      await new Promise((r) => setTimeout(r, 30));
      expect(instances.length).toBe(3);
      instances[2]!.emit('connected', { sessionId: 's1', bootId: 'boot-B' });
      expect(reconnectInfos).toEqual([{ briefSameBoot: true }, { briefSameBoot: false }]);
    } finally {
      unsubscribe();
    }
  });

  it('triggerNativeApkDownloadAndInstall feature-detects window.AudiobookNative.downloadAndInstallApk', () => {
    (globalThis as { window?: unknown }).window = {};
    expect(triggerNativeApkDownloadAndInstall()).toBe(false);

    const downloadSpy = mock(() => {});
    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        downloadAndInstallApk: downloadSpy,
      },
    };
    expect(triggerNativeApkDownloadAndInstall()).toBe(true);
    expect(downloadSpy).toHaveBeenCalledTimes(1);
  });
});
