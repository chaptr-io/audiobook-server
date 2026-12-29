import { afterEach, describe, expect, it } from 'bun:test';
import { resolveRefreshUserSession } from '../src/context/AuthContext';
import {
  ApiError,
  api,
  ensureFreshSessionDetailed,
  refreshAuthCookieDetailed,
  setAuthExpiredHandler,
  waitForInFlightAuthRefresh,
} from '../src/lib/api';
import { SHARED_AUTH_REFRESH_KEY } from '../src/lib/api/client';
import type { User } from '../src/types/api';

describe('Token refresh resilience on network/transient errors', () => {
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

  it('returns transient_error on network failure or 5xx without triggering onAuthExpired', async () => {
    (globalThis as { window?: unknown }).window = new EventTarget();
    let expiredCalls = 0;
    setAuthExpiredHandler(() => {
      expiredCalls += 1;
    });

    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    expect(await refreshAuthCookieDetailed()).toBe('transient_error');
    expect(await ensureFreshSessionDetailed(0)).toBe('transient_error');
    expect(expiredCalls).toBe(0);

    globalThis.fetch = (async () =>
      new Response('Bad Gateway', { status: 502 })) as unknown as typeof fetch;
    expect(await refreshAuthCookieDetailed()).toBe('transient_error');
    expect(await ensureFreshSessionDetailed(0)).toBe('transient_error');
    expect(expiredCalls).toBe(0);
  });

  it('returns unauthorized and fires onAuthExpired on explicit 401/403', async () => {
    (globalThis as { window?: unknown }).window = new EventTarget();
    let expiredCalls = 0;
    setAuthExpiredHandler(() => {
      expiredCalls += 1;
    });

    globalThis.fetch = (async () =>
      new Response('Unauthorized', { status: 401 })) as unknown as typeof fetch;
    expect(await refreshAuthCookieDetailed()).toBe('unauthorized');
    expect(await ensureFreshSessionDetailed(0)).toBe('unauthorized');
    expect(expiredCalls).toBe(1);
  });

  it('waitForInFlightAuthRefresh resolves immediately when idle and waits for active refresh', async () => {
    await waitForInFlightAuthRefresh();

    let resolveFetch!: (res: Response) => void;
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      })) as unknown as typeof fetch;

    let waited = false;
    const refreshPromise = refreshAuthCookieDetailed();
    const waitPromise = waitForInFlightAuthRefresh().then(() => {
      waited = true;
    });

    await Promise.resolve();
    expect(waited).toBe(false);

    resolveFetch(new Response('{}', { status: 200 }));
    await Promise.all([refreshPromise, waitPromise]);
    expect(waited).toBe(true);
  });

  it('refreshes and retries authenticated /api/auth/* endpoints like /api/auth/sessions on 401', async () => {
    const calls: string[] = [];
    let sessionAttempts = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);
      if (url === '/api/auth/sessions') {
        sessionAttempts += 1;
        if (sessionAttempts === 1) {
          return new Response(JSON.stringify({ error: 'Authentication required' }), {
            status: 401,
          });
        }
        return new Response(JSON.stringify({ sessions: [{ id: 'sess-1' }] }), { status: 200 });
      }
      if (url === '/api/auth/refresh') {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    const result = await api.listSessions();
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]?.id).toBe('sess-1');
    expect(calls).toEqual(['/api/auth/sessions', '/api/auth/refresh', '/api/auth/sessions']);
  });

  it('does not auto-refresh inside apiRequest for non-retryable auth endpoints like /api/auth/me and /api/auth/login', async () => {
    const calls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);
      return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401 });
    }) as unknown as typeof fetch;

    await expect(api.me()).rejects.toThrow('Authentication required');
    await expect(api.login('admin', 'wrong')).rejects.toThrow('Authentication required');
    expect(calls).toEqual(['/api/auth/me', '/api/auth/login']);
  });

  it('marks ApiError.authRefreshTransient when 401 retry refresh fails transiently', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/sessions') {
        return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401 });
      }
      if (url === '/api/auth/refresh') {
        return new Response('Bad Gateway', { status: 502 });
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await api.listSessions();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(401);
    expect((caught as ApiError).authRefreshTransient).toBe(true);
  });
});

describe('AuthContext offline resilience helpers', () => {
  const sampleUser: User = {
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
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  it('resolveRefreshUserSession preserves auth on transient refresh/retry failures and clears only on confirmed 401/403', async () => {
    // Initial 401 -> refresh transient_error -> transient_error (no sign-out)
    const transientRefresh = await resolveRefreshUserSession(
      async () => {
        throw new ApiError(401, 'Expired');
      },
      async () => 'transient_error'
    );
    expect(transientRefresh).toEqual({ status: 'transient_error' });

    // Initial 401 -> refresh ok -> retry 503 -> transient_error (no sign-out)
    let attempts = 0;
    const transientRetry = await resolveRefreshUserSession(
      async () => {
        attempts += 1;
        if (attempts === 1) throw new ApiError(401, 'Expired');
        throw new ApiError(503, 'Down');
      },
      async () => 'ok'
    );
    expect(transientRetry).toEqual({ status: 'transient_error' });

    // Initial 401 -> refresh ok -> retry succeeds -> ok
    attempts = 0;
    const recovered = await resolveRefreshUserSession(
      async () => {
        attempts += 1;
        if (attempts === 1) throw new ApiError(401, 'Expired');
        return { user: sampleUser, sessionId: 's1' };
      },
      async () => 'ok'
    );
    expect(recovered).toEqual({ status: 'ok', user: sampleUser, sessionId: 's1' });

    // Initial 401 -> refresh unauthorized -> unauthorized
    const revoked = await resolveRefreshUserSession(
      async () => {
        throw new ApiError(401, 'Expired');
      },
      async () => 'unauthorized'
    );
    expect(revoked).toEqual({ status: 'unauthorized' });

    // Initial 401 with authRefreshTransient -> transient_error without calling refresh again
    let refreshCalls = 0;
    const alreadyTransient = await resolveRefreshUserSession(
      async () => {
        throw new ApiError(401, 'Expired', { authRefreshTransient: true });
      },
      async () => {
        refreshCalls += 1;
        return 'unauthorized';
      }
    );
    expect(alreadyTransient).toEqual({ status: 'transient_error' });
    expect(refreshCalls).toBe(0);
  });

  it('switchAccount routes through apiRequest with an AbortSignal timeout and does not loop refresh (M10)', async () => {
    const originalFetch = globalThis.fetch;
    let capturedSignal: AbortSignal | null | undefined;
    let calls = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      capturedSignal = init?.signal;
      return new Response(JSON.stringify({ error: 'Account revoked' }), { status: 401 });
    }) as unknown as typeof fetch;
    try {
      await expect(api.switchAccount('u-other')).rejects.toThrow('Account revoked');
      expect(calls).toBe(1);
      expect(capturedSignal).toBeDefined();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('skips duplicate /api/auth/refresh when a sibling tab refreshes while waiting on the cross-tab Web Lock', async () => {
    const originalFetch = globalThis.fetch;
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        locks: {
          request: async <T>(_name: string, cb: () => Promise<T>): Promise<T> => {
            // Simulate a sibling tab finishing its refresh right before releasing the lock
            store.set(SHARED_AUTH_REFRESH_KEY, String(Date.now() + 50));
            return await cb();
          },
        },
      },
    });

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ error: 'Should not be called' }), { status: 500 });
    }) as unknown as typeof fetch;

    try {
      expect(await refreshAuthCookieDetailed()).toBe('ok');
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalNavigator) {
        Object.defineProperty(globalThis, 'navigator', originalNavigator);
      } else {
        delete (globalThis as { navigator?: unknown }).navigator;
      }
      if (originalLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }
  });

  it('retries a 401 API request without posting /api/auth/refresh when a sibling tab refreshed while it was in flight', async () => {
    const originalFetch = globalThis.fetch;
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    });

    const calls: string[] = [];
    let sessionAttempts = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);
      if (url === '/api/auth/sessions') {
        sessionAttempts += 1;
        if (sessionAttempts === 1) {
          // Sibling tab finishes refreshing while this request was in flight
          store.set(SHARED_AUTH_REFRESH_KEY, String(Date.now() + 10));
          return new Response(JSON.stringify({ error: 'Authentication required' }), {
            status: 401,
          });
        }
        return new Response(JSON.stringify({ sessions: [{ id: 'sess-sibling' }] }), {
          status: 200,
        });
      }
      return new Response('Unexpected', { status: 500 });
    }) as unknown as typeof fetch;

    try {
      const result = await api.listSessions();
      expect(result.sessions).toHaveLength(1);
      expect(result.sessions[0]?.id).toBe('sess-sibling');
      expect(calls).toEqual(['/api/auth/sessions', '/api/auth/sessions']);

      // Subsequent refresh calls must not stay pinned to the prior fast-path result
      globalThis.fetch = (async () =>
        new Response('Unauthorized', { status: 401 })) as unknown as typeof fetch;
      expect(await refreshAuthCookieDetailed()).toBe('unauthorized');
    } finally {
      globalThis.fetch = originalFetch;
      if (originalLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }
  });
});
