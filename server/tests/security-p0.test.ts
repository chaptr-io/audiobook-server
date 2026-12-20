import { describe, expect, test } from 'bun:test';
import { fetchRemoteImage } from '../src/lib/audible';
import { createRateLimiter } from '../src/lib/rate-limit';
import { BodyTooLargeError, readStreamWithLimit } from '../src/lib/read-body';

describe('createRateLimiter', () => {
  test('allows up to max requests within window and blocks excess', () => {
    const limiter = createRateLimiter({ windowMs: 10_000, max: 3 });
    expect(limiter.check('ip:1', 1000).allowed).toBe(true);
    expect(limiter.check('ip:1', 2000).allowed).toBe(true);
    expect(limiter.check('ip:1', 3000).allowed).toBe(true);

    const blocked = limiter.check('ip:1', 4000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);

    // Different key is unaffected
    expect(limiter.check('ip:2', 4000).allowed).toBe(true);

    // After window slides past first request, allowed again
    expect(limiter.check('ip:1', 11_001).allowed).toBe(true);
  });
});

describe('readStreamWithLimit', () => {
  test('reads stream within limit', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5]));
        controller.close();
      },
    });
    const bytes = await readStreamWithLimit(stream, 10);
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4, 5]);
  });

  test('throws BodyTooLargeError as soon as limit is exceeded', async () => {
    let chunksPulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(6));
      },
    });
    await expect(readStreamWithLimit(stream, 10)).rejects.toBeInstanceOf(BodyTooLargeError);
    expect(chunksPulled).toBe(2);
  });
});

describe('fetchRemoteImage security', () => {
  test('uses redirect: manual to re-validate every redirect hop', async () => {
    let capturedRedirect: RequestRedirect | undefined;
    const mockFetch = async (_input: string | URL | Request, init?: RequestInit) => {
      capturedRedirect = init?.redirect;
      // Minimal valid JPEG header
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    };
    const result = await fetchRemoteImage('https://example.com/cover.jpg', mockFetch);
    expect(capturedRedirect).toBe('manual');
    expect(result.ext).toBe('.jpg');
  });

  test('blocks hostnames whose DNS resolves to private/loopback/metadata IPs (M1)', async () => {
    let fetchCalled = false;
    const mockFetch = async () => {
      fetchCalled = true;
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    };

    await expect(
      fetchRemoteImage('https://rebind.attacker.example/cover.jpg', mockFetch, undefined, {
        dnsLookupFn: async () => ['127.0.0.1'],
      })
    ).rejects.toThrow(/private|loopback|blocked/i);
    expect(fetchCalled).toBe(false);

    await expect(
      fetchRemoteImage('https://meta.attacker.example/cover.jpg', mockFetch, undefined, {
        dnsLookupFn: async () => ['169.254.169.254'],
      })
    ).rejects.toThrow(/private|link-local|blocked/i);
    expect(fetchCalled).toBe(false);

    // Public DNS resolution succeeds
    const ok = await fetchRemoteImage('https://cdn.example.com/cover.jpg', mockFetch, undefined, {
      dnsLookupFn: async () => ['93.184.216.34'],
    });
    expect(fetchCalled).toBe(true);
    expect(ok.ext).toBe('.jpg');
  });
});
