import type { Context } from 'hono';

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
}

export interface RateLimiter {
  check(key: string, nowMs?: number): RateLimitResult;
  reset(): void;
}

export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  maxKeys?: number;
}): RateLimiter {
  const { windowMs, max, maxKeys = 10_000 } = options;
  const buckets = new Map<string, number[]>();
  let lastPruneMs = 0;

  function prune(nowMs: number): void {
    if (nowMs - lastPruneMs < windowMs && buckets.size < maxKeys) return;
    lastPruneMs = nowMs;
    const cutoff = nowMs - windowMs;
    for (const [k, timestamps] of buckets) {
      const kept = timestamps.filter((t) => t > cutoff);
      if (kept.length === 0) {
        buckets.delete(k);
      } else {
        buckets.set(k, kept);
      }
    }
  }

  return {
    check(key: string, nowMs = Date.now()): RateLimitResult {
      prune(nowMs);
      const cutoff = nowMs - windowMs;
      const existing = buckets.get(key);
      const recent = existing ? existing.filter((t) => t > cutoff) : [];

      if (recent.length >= max) {
        const oldest = recent[0] ?? nowMs;
        const retryAfterMs = Math.max(1000, oldest + windowMs - nowMs);
        buckets.set(key, recent);
        return {
          allowed: false,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
          remaining: 0,
        };
      }

      recent.push(nowMs);
      buckets.set(key, recent);
      return {
        allowed: true,
        retryAfterSec: 0,
        remaining: Math.max(0, max - recent.length),
      };
    },
    reset(): void {
      buckets.clear();
    },
  };
}

export function getClientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const realIp = c.req.header('x-real-ip')?.trim();
    if (realIp) return realIp;
    const xff = c.req.header('x-forwarded-for');
    if (xff) {
      const parts = xff
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      const rightmost = parts[parts.length - 1];
      if (rightmost) return rightmost;
    }
  }
  const env = c.env as { remoteAddress?: unknown } | undefined;
  if (typeof env?.remoteAddress === 'string' && env.remoteAddress.trim()) {
    return env.remoteAddress.trim();
  }
  return 'direct';
}

export interface AccountLockoutResult {
  locked: boolean;
  retryAfterSec: number;
  failures: number;
}

export interface AccountLockoutTracker {
  check(username: string, nowMs?: number): AccountLockoutResult;
  recordFailure(username: string, nowMs?: number): AccountLockoutResult;
  recordSuccess(username: string): void;
  reset(): void;
}

/**
 * Tracks consecutive failed login attempts per username with exponential backoff lockout.
 */
export function createAccountLockoutTracker(options?: {
  maxFailures?: number;
  baseLockoutMs?: number;
  maxLockoutMs?: number;
  windowMs?: number;
  maxKeys?: number;
}): AccountLockoutTracker {
  const maxFailures = Math.max(1, options?.maxFailures ?? 20);
  const baseLockoutMs = Math.max(1000, options?.baseLockoutMs ?? 60_000);
  const maxLockoutMs = Math.max(baseLockoutMs, options?.maxLockoutMs ?? 15 * 60_000);
  const windowMs = Math.max(baseLockoutMs, options?.windowMs ?? 15 * 60_000);
  const maxKeys = options?.maxKeys ?? 10_000;

  interface Entry {
    failures: number;
    lastFailureMs: number;
    lockedUntilMs: number;
  }

  const entries = new Map<string, Entry>();

  function normalizeKey(username: string): string {
    return username.trim().toLowerCase();
  }

  function prune(nowMs: number): void {
    if (entries.size < maxKeys) return;
    for (const [k, entry] of entries) {
      if (nowMs > entry.lockedUntilMs && nowMs - entry.lastFailureMs > windowMs) {
        entries.delete(k);
      }
    }
  }

  return {
    check(username: string, nowMs = Date.now()): AccountLockoutResult {
      const key = normalizeKey(username);
      if (!key) return { locked: false, retryAfterSec: 0, failures: 0 };
      const entry = entries.get(key);
      if (!entry) return { locked: false, retryAfterSec: 0, failures: 0 };

      if (entry.lockedUntilMs > nowMs) {
        return {
          locked: true,
          retryAfterSec: Math.ceil((entry.lockedUntilMs - nowMs) / 1000),
          failures: entry.failures,
        };
      }

      if (nowMs - entry.lastFailureMs > windowMs) {
        entries.delete(key);
        return { locked: false, retryAfterSec: 0, failures: 0 };
      }

      return { locked: false, retryAfterSec: 0, failures: entry.failures };
    },

    recordFailure(username: string, nowMs = Date.now()): AccountLockoutResult {
      const key = normalizeKey(username);
      if (!key) return { locked: false, retryAfterSec: 0, failures: 0 };
      prune(nowMs);

      const prev = entries.get(key);
      const isStale = prev && nowMs > prev.lockedUntilMs && nowMs - prev.lastFailureMs > windowMs;
      const failures = !prev || isStale ? 1 : prev.failures + 1;

      let lockedUntilMs = 0;
      if (failures >= maxFailures) {
        const exponent = Math.min(10, failures - maxFailures);
        const durationMs = Math.min(maxLockoutMs, baseLockoutMs * 2 ** exponent);
        lockedUntilMs = nowMs + durationMs;
      }

      entries.set(key, { failures, lastFailureMs: nowMs, lockedUntilMs });
      return {
        locked: lockedUntilMs > nowMs,
        retryAfterSec: lockedUntilMs > nowMs ? Math.ceil((lockedUntilMs - nowMs) / 1000) : 0,
        failures,
      };
    },

    recordSuccess(username: string): void {
      const key = normalizeKey(username);
      if (key) entries.delete(key);
    },

    reset(): void {
      entries.clear();
    },
  };
}
