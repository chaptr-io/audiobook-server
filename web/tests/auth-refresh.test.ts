import { afterEach, describe, expect, it } from 'bun:test';
import {
  api,
  ensureFreshSessionDetailed,
  refreshAuthCookieDetailed,
  setAuthExpiredHandler,
  waitForInFlightAuthRefresh,
} from '../src/lib/api';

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
});
