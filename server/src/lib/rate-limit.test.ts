import { describe, expect, test } from 'bun:test';
import type { Context } from 'hono';
import { createAccountLockoutTracker, createRateLimiter, getClientIp } from './rate-limit';

describe('account lockout & client IP', () => {
  test('createAccountLockoutTracker locks after maxFailures with exponential backoff and resets on success', () => {
    const tracker = createAccountLockoutTracker({
      maxFailures: 3,
      baseLockoutMs: 60_000,
      maxLockoutMs: 300_000,
      windowMs: 600_000,
    });

    const t0 = 1_000_000;
    expect(tracker.recordFailure('Alice', t0).locked).toBe(false);
    expect(tracker.recordFailure('alice', t0 + 1000).locked).toBe(false);

    // 3rd failure triggers 60s lockout
    const lock1 = tracker.recordFailure('ALICE', t0 + 2000);
    expect(lock1.locked).toBe(true);
    expect(lock1.retryAfterSec).toBe(60);

    expect(tracker.check('alice', t0 + 30_000).locked).toBe(true);
    expect(tracker.check('alice', t0 + 63_000).locked).toBe(false);

    // 4th failure doubles lockout to 120s
    const lock2 = tracker.recordFailure('alice', t0 + 63_000);
    expect(lock2.locked).toBe(true);
    expect(lock2.retryAfterSec).toBe(120);

    // Successful login clears failures
    tracker.recordSuccess('alice');
    expect(tracker.check('alice', t0 + 64_000)).toEqual({
      locked: false,
      retryAfterSec: 0,
      failures: 0,
    });
  });

  test('getClientIp respects trustProxy and ignores spoofed CF-Connecting-IP', () => {
    const makeCtx = (headers: Record<string, string>) =>
      ({
        req: {
          header: (name: string) => headers[name.toLowerCase()],
        },
      }) as unknown as Context;

    const ctx = makeCtx({
      'cf-connecting-ip': '203.0.113.9',
      'x-forwarded-for': '198.51.100.1, 10.0.0.1',
    });

    expect(getClientIp(ctx, false)).toBe('direct');
    expect(getClientIp(ctx, true)).toBe('10.0.0.1');

    const withRealIpAndXff = makeCtx({
      'cf-connecting-ip': '203.0.113.9',
      'x-forwarded-for': '198.51.100.1, 10.0.0.1',
      'x-real-ip': '192.0.2.5',
    });
    // Rightmost X-Forwarded-For takes precedence over X-Real-IP to prevent X-Real-IP spoofing behind XFF-only proxies
    expect(getClientIp(withRealIpAndXff, true)).toBe('10.0.0.1');

    const withRealIpOnly = makeCtx({
      'x-real-ip': '192.0.2.5',
    });
    expect(getClientIp(withRealIpOnly, true)).toBe('192.0.2.5');

    const withRemoteAddress = {
      req: {
        header: () => undefined,
        raw: new Request('http://localhost/'),
      },
      env: { remoteAddress: '203.0.113.42' },
    } as unknown as Context;
    expect(getClientIp(withRemoteAddress, false)).toBe('203.0.113.42');

    const withRequestIp = {
      req: {
        header: () => undefined,
        raw: new Request('http://localhost/'),
      },
      env: {
        requestIP: () => ({ address: '198.51.100.77' }),
      },
    } as unknown as Context;
    expect(getClientIp(withRequestIp, false)).toBe('198.51.100.77');
  });

  test('createRateLimiter and createAccountLockoutTracker enforce maxKeys eviction without unbounded growth', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2, maxKeys: 3 });
    const t0 = 5_000_000;

    expect(limiter.check('ip-1', t0).allowed).toBe(true);
    expect(limiter.check('ip-1', t0 + 1).allowed).toBe(true);
    expect(limiter.check('ip-1', t0 + 2).allowed).toBe(false);
    expect(limiter.check('ip-2', t0 + 3).allowed).toBe(true);
    expect(limiter.check('ip-3', t0 + 4).allowed).toBe(true);
    // Adding ip-4 evicts oldest key (ip-1) rather than growing past maxKeys=3
    expect(limiter.check('ip-4', t0 + 5).allowed).toBe(true);
    // ip-1 was evicted so it starts fresh
    expect(limiter.check('ip-1', t0 + 6).allowed).toBe(true);

    const tracker = createAccountLockoutTracker({
      maxFailures: 2,
      baseLockoutMs: 60_000,
      windowMs: 600_000,
      maxKeys: 3,
    });
    tracker.recordFailure('user1', t0);
    expect(tracker.recordFailure('user1', t0 + 1).locked).toBe(true);
    tracker.recordFailure('user2', t0 + 2);
    tracker.recordFailure('user3', t0 + 3);
    tracker.recordFailure('user4', t0 + 4);
    // Actively locked user1 is protected from eviction by unlocked decoy usernames;
    // instead the oldest unlocked entry (user2) is evicted to stay within maxKeys=3.
    expect(tracker.check('user1', t0 + 5).locked).toBe(true);
    expect(tracker.recordFailure('user2', t0 + 6).locked).toBe(false);
  });

  test('createRateLimiter computes exact remaining, retryAfterSec, resetAtSec, and window expiry boundary', () => {
    const limiter = createRateLimiter({ windowMs: 10_000, max: 2, maxKeys: 0 });
    const t0 = 100_000;

    // maxKeys: 0 clamps to 1 rather than 0, so a single key is tracked across calls
    const first = limiter.check('client-a', t0);
    expect(first).toEqual({
      allowed: true,
      retryAfterSec: 0,
      remaining: 1,
      limit: 2,
      resetAtSec: Math.ceil((t0 + 10_000) / 1000),
    });

    const second = limiter.check('client-a', t0 + 4_000);
    expect(second).toEqual({
      allowed: true,
      retryAfterSec: 0,
      remaining: 0,
      limit: 2,
      resetAtSec: Math.ceil((t0 + 10_000) / 1000),
    });

    const blocked = limiter.check('client-a', t0 + 5_000);
    expect(blocked).toEqual({
      allowed: false,
      retryAfterSec: 5,
      remaining: 0,
      limit: 2,
      resetAtSec: Math.ceil((t0 + 10_000) / 1000),
    });

    // At exact expiry boundary (t0 + windowMs), the oldest entry (t0) has expired (t > cutoff)
    const afterExpiry = limiter.check('client-a', t0 + 10_000);
    expect(afterExpiry).toEqual({
      allowed: true,
      retryAfterSec: 0,
      remaining: 0,
      limit: 2,
      resetAtSec: Math.ceil((t0 + 14_000) / 1000),
    });
  });
});
