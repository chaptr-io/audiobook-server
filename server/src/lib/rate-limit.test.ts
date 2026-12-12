import { describe, expect, test } from 'bun:test';
import type { Context } from 'hono';
import { createAccountLockoutTracker, getClientIp } from './rate-limit';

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

    const withRealIp = makeCtx({
      'cf-connecting-ip': '203.0.113.9',
      'x-forwarded-for': '198.51.100.1, 10.0.0.1',
      'x-real-ip': '192.0.2.5',
    });
    expect(getClientIp(withRealIp, true)).toBe('192.0.2.5');
  });
});
