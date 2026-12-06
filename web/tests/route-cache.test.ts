import { afterEach, describe, expect, it } from 'bun:test';
import { clearApiRouteCache, getCachedApiRequest } from '../src/lib/api/route-cache';

afterEach(() => {
  clearApiRouteCache();
});

describe('api route cache', () => {
  it('returns cached results within TTL and refetches after clearApiRouteCache', async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return { count: calls };
    };

    const first = await getCachedApiRequest('/api/books', fetcher, { ttlMs: 10_000 });
    const second = await getCachedApiRequest('/api/books', fetcher, { ttlMs: 10_000 });
    expect(first).toEqual({ count: 1 });
    expect(second).toEqual({ count: 1 });
    expect(calls).toBe(1);

    clearApiRouteCache();
    const third = await getCachedApiRequest('/api/books', fetcher, { ttlMs: 10_000 });
    expect(third).toEqual({ count: 2 });
    expect(calls).toBe(2);
  });

  it('deduplicates concurrent in-flight requests without AbortSignal', async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return { ok: true, calls };
    };

    const [a, b] = await Promise.all([
      getCachedApiRequest('/api/series', fetcher),
      getCachedApiRequest('/api/series', fetcher),
    ]);
    expect(a).toEqual({ ok: true, calls: 1 });
    expect(b).toEqual({ ok: true, calls: 1 });
    expect(calls).toBe(1);
  });

  it('expires entries after ttlMs', async () => {
    let calls = 0;
    const fetcher = async () => ({ calls: ++calls });

    const first = await getCachedApiRequest('/api/authors', fetcher, { ttlMs: 20 });
    expect(first).toEqual({ calls: 1 });
    await new Promise((r) => setTimeout(r, 30));
    const second = await getCachedApiRequest('/api/authors', fetcher, { ttlMs: 20 });
    expect(second).toEqual({ calls: 2 });
  });
});
