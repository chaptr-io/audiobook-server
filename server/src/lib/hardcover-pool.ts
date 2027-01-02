import { createHash } from 'node:crypto';
import type { FetchLike } from './audible';
import { HardcoverClient, normalizeHardcoverToken } from './hardcover';

interface PooledEntry {
  client: HardcoverClient;
  lastUsedAtMs: number;
}

const MAX_POOL_SIZE = 50;
const POOL_TTL_MS = 30 * 60_000;
const pool = new Map<string, PooledEntry>();

function hashTokenKey(token: string): string {
  const normalized = normalizeHardcoverToken(token);
  return createHash('sha256').update(normalized).digest('hex');
}

function pruneExpired(nowMs: number): void {
  for (const [key, entry] of pool) {
    if (nowMs - entry.lastUsedAtMs > POOL_TTL_MS) {
      pool.delete(key);
    }
  }
}

/**
 * Returns a shared, rate-limited `HardcoverClient` pooled by SHA-256 hash of the normalized
 * API token so concurrent metadata searches, reviews, author discovery, and sync share a single
 * 1050ms rate-limit queue and 429 cooldown window without storing plaintext tokens as Map keys.
 */
export function getSharedHardcoverClient(
  token: string,
  fetchFn?: FetchLike,
  opts?: { isTest?: boolean }
): HardcoverClient {
  if ((fetchFn && fetchFn !== fetch) || opts?.isTest) {
    return new HardcoverClient({
      token,
      fetchFn: fetchFn ?? fetch,
      minRequestIntervalMs: 0,
      retryBaseDelayMs: opts?.isTest ? 0 : 1500,
    });
  }
  const nowMs = Date.now();
  pruneExpired(nowMs);
  const key = hashTokenKey(token);
  const existing = pool.get(key);
  if (existing) {
    existing.lastUsedAtMs = nowMs;
    // Refresh LRU order
    pool.delete(key);
    pool.set(key, existing);
    return existing.client;
  }
  if (pool.size >= MAX_POOL_SIZE) {
    const oldestKey = pool.keys().next().value;
    if (oldestKey !== undefined) pool.delete(oldestKey);
  }
  const client = new HardcoverClient({ token, minRequestIntervalMs: 1050 });
  pool.set(key, { client, lastUsedAtMs: nowMs });
  return client;
}

/**
 * Evicts a pooled client when a user updates or disconnects their Hardcover token.
 */
export function invalidateSharedHardcoverClient(token: string): void {
  if (!token) return;
  pool.delete(hashTokenKey(token));
}
