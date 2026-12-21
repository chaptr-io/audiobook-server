import { afterEach, describe, expect, it, mock } from 'bun:test';
import { apiRequest } from '../src/lib/api/client';

describe('apiRequest in-flight GET deduplication', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    mock.restore();
  });

  it('deduplicates concurrent identical GET requests and clears after settlement', async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = mock(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const p1 = apiRequest<{ ok: boolean }>('/api/test-dedupe');
    const p2 = apiRequest<{ ok: boolean }>('/api/test-dedupe');

    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ ok: true });
    expect(r2).toEqual({ ok: true });

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await apiRequest<{ ok: boolean }>('/api/test-dedupe');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('bypasses deduplication for POST, no-store, and signal-bearing requests', async () => {
    const fetchMock = mock(
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const controller = new AbortController();
    await Promise.all([
      apiRequest('/api/test-bypass', { method: 'POST' }),
      apiRequest('/api/test-bypass', { method: 'POST' }),
      apiRequest('/api/test-bypass', { cache: 'no-store' }),
      apiRequest('/api/test-bypass', { cache: 'no-store' }),
      apiRequest('/api/test-bypass', { signal: controller.signal }),
      apiRequest('/api/test-bypass', { signal: controller.signal }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});
