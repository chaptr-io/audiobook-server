import { isIP } from 'node:net';
import type { Context, MiddlewareHandler } from 'hono';
import {
  extractPeerAddress,
  isPeerTrustedProxy,
  normalizeTrustProxyPolicy,
  type TrustProxyPolicy,
} from './request-security';

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
  limit: number;
  resetAtSec: number;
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
  const effectiveMaxKeys = Math.max(1, maxKeys);
  const buckets = new Map<string, number[]>();
  let lastPruneMs = 0;

  function prune(nowMs: number): void {
    const sweepIntervalMs = buckets.size >= effectiveMaxKeys ? Math.min(windowMs, 1_000) : windowMs;
    if (nowMs - lastPruneMs < sweepIntervalMs) return;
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

  function evictIfNeeded(key: string): void {
    if (buckets.has(key)) return;
    while (buckets.size >= effectiveMaxKeys) {
      const oldest = buckets.keys().next().value;
      if (oldest === undefined) break;
      buckets.delete(oldest);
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
        buckets.delete(key);
        buckets.set(key, recent);
        return {
          allowed: false,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
          remaining: 0,
          limit: max,
          resetAtSec: Math.ceil((oldest + windowMs) / 1000),
        };
      }

      evictIfNeeded(key);
      recent.push(nowMs);
      buckets.delete(key);
      buckets.set(key, recent);
      const oldest = recent[0] ?? nowMs;
      return {
        allowed: true,
        retryAfterSec: 0,
        remaining: Math.max(0, max - recent.length),
        limit: max,
        resetAtSec: Math.ceil((oldest + windowMs) / 1000),
      };
    },
    reset(): void {
      buckets.clear();
      lastPruneMs = 0;
    },
  };
}

function canonicalizeRateLimitIp(rawIp: string): string {
  const trimmed = rawIp.trim();
  const mapped = trimmed.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1]!;
  const noZone = trimmed.split('%')[0] ?? trimmed;
  if (isIP(noZone) !== 6) return trimmed;

  // Normalize IPv6 addresses to a canonical lowercase /64 prefix so alternate encodings
  // and IID rotations within one subscriber allocation share a rate-limit bucket.
  let addr = noZone.toLowerCase();
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.includes('.')) {
    const octets = addr
      .slice(lastColon + 1)
      .split('.')
      .map((n) => Number.parseInt(n, 10));
    if (octets.length === 4 && octets.every((n) => Number.isFinite(n) && n >= 0 && n <= 255)) {
      const hi = (((octets[0]! << 8) | octets[1]!) >>> 0).toString(16);
      const lo = (((octets[2]! << 8) | octets[3]!) >>> 0).toString(16);
      addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
    }
  }
  const halves = addr.split('::');
  if (halves.length > 2) return noZone.toLowerCase();
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  const groups = [...left, ...Array.from({ length: Math.max(0, missing) }, () => '0'), ...right];
  if (groups.length !== 8) return noZone.toLowerCase();
  const nums = groups.map((g) => Number.parseInt(g, 16));
  if (nums.some((n) => !Number.isFinite(n))) return noZone.toLowerCase();
  // Handle ::ffff:0:0/96 hex form (IPv4-mapped IPv6)
  if (
    nums[0] === 0 &&
    nums[1] === 0 &&
    nums[2] === 0 &&
    nums[3] === 0 &&
    nums[4] === 0 &&
    nums[5] === 0xffff
  ) {
    return `${(nums[6]! >> 8) & 0xff}.${nums[6]! & 0xff}.${(nums[7]! >> 8) & 0xff}.${nums[7]! & 0xff}`;
  }
  return `${nums[0]!.toString(16)}:${nums[1]!.toString(16)}:${nums[2]!.toString(16)}:${nums[3]!.toString(16)}::/64`;
}

export function getClientIp(c: Context, trustProxy: boolean | TrustProxyPolicy): string {
  const peerIp = extractPeerAddress(c);
  const policy = normalizeTrustProxyPolicy(trustProxy);
  if (policy.enabled && isPeerTrustedProxy(peerIp, policy)) {
    if (policy.trustCfHeader) {
      const cfIp = c.req.header('cf-connecting-ip')?.trim();
      if (cfIp) return canonicalizeRateLimitIp(cfIp);
    }
    const xff = c.req.header('x-forwarded-for');
    if (xff) {
      const parts = xff
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      const selected = parts[Math.max(0, parts.length - policy.hops)];
      if (selected) return canonicalizeRateLimitIp(selected);
    }
    const realIp = c.req.header('x-real-ip')?.trim();
    if (realIp) return canonicalizeRateLimitIp(realIp);
  }
  return peerIp ? canonicalizeRateLimitIp(peerIp) : 'direct';
}

export function setRateLimitHeaders(c: Context, result: RateLimitResult): void {
  c.header('X-RateLimit-Limit', String(result.limit));
  c.header('X-RateLimit-Remaining', String(result.remaining));
  c.header('X-RateLimit-Reset', String(result.resetAtSec));
  if (!result.allowed && result.retryAfterSec > 0) {
    c.header('Retry-After', String(result.retryAfterSec));
  }
}

export function createRateLimitMiddleware(options: {
  limiter: RateLimiter;
  scope: string;
  trustProxy: boolean | TrustProxyPolicy;
  methods?: readonly string[];
}): MiddlewareHandler {
  const allowedMethods = options.methods
    ? new Set(options.methods.map((m) => m.toUpperCase()))
    : null;
  return async (c, next) => {
    if (allowedMethods && !allowedMethods.has(c.req.method.toUpperCase())) {
      await next();
      return;
    }
    const ip = getClientIp(c, options.trustProxy);
    const result = options.limiter.check(`${options.scope}:${ip}`);
    setRateLimitHeaders(c, result);
    if (!result.allowed) {
      return c.json({ error: 'Too many requests. Please try again later.' }, 429);
    }
    await next();
  };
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
  const effectiveMaxKeys = Math.max(1, maxKeys);
  let lastPruneMs = 0;

  function normalizeKey(username: string): string {
    return username.trim().toLowerCase();
  }

  function prune(nowMs: number, key: string): void {
    if (entries.size >= effectiveMaxKeys && nowMs - lastPruneMs >= 1_000) {
      lastPruneMs = nowMs;
      for (const [k, entry] of entries) {
        if (nowMs > entry.lockedUntilMs && nowMs - entry.lastFailureMs > windowMs) {
          entries.delete(k);
        }
      }
    }
    if (!entries.has(key)) {
      while (entries.size >= effectiveMaxKeys) {
        // Prefer evicting an unlocked entry with the fewest failures so a flood of
        // nonexistent usernames cannot evict an actively locked-out account.
        let victimKey: string | undefined;
        let victimFailures = Number.POSITIVE_INFINITY;
        for (const [candidateKey, candidate] of entries) {
          if (candidate.lockedUntilMs <= nowMs) {
            if (candidate.failures < victimFailures) {
              victimKey = candidateKey;
              victimFailures = candidate.failures;
              if (victimFailures <= 1) break;
            }
          }
        }
        if (victimKey === undefined) {
          victimKey = entries.keys().next().value;
        }
        if (victimKey === undefined) break;
        entries.delete(victimKey);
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
        // Refresh LRU position so active locked entries are never oldest
        entries.delete(key);
        entries.set(key, entry);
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
      prune(nowMs, key);

      const prev = entries.get(key);
      const isStale = prev && nowMs > prev.lockedUntilMs && nowMs - prev.lastFailureMs > windowMs;
      const failures = !prev || isStale ? 1 : prev.failures + 1;

      let lockedUntilMs = 0;
      if (failures >= maxFailures) {
        const exponent = Math.min(10, failures - maxFailures);
        const durationMs = Math.min(maxLockoutMs, baseLockoutMs * 2 ** exponent);
        lockedUntilMs = nowMs + durationMs;
      }

      entries.delete(key);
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
      lastPruneMs = 0;
    },
  };
}
