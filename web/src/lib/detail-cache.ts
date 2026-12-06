import { clearApiRouteCache } from './api/route-cache';

export interface DetailCache {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T): void;
  invalidate(keyOrPrefix: string, options?: { prefix?: boolean }): void;
  clear(): void;
  size(): number;
}

const DEFAULT_MAX_ENTRIES = 100;

export function createDetailCache(maxEntries = DEFAULT_MAX_ENTRIES): DetailCache {
  const entries = new Map<string, unknown>();

  return {
    get<T>(key: string): T | undefined {
      if (!entries.has(key)) return undefined;
      const value = entries.get(key) as T;
      // Refresh recency for LRU eviction
      entries.delete(key);
      entries.set(key, value);
      return value;
    },

    set<T>(key: string, value: T): void {
      if (entries.has(key)) {
        entries.delete(key);
      }
      entries.set(key, value);
      while (entries.size > maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        entries.delete(oldestKey);
      }
    },

    invalidate(keyOrPrefix: string, options?: { prefix?: boolean }): void {
      if (options?.prefix) {
        for (const key of entries.keys()) {
          if (key.startsWith(keyOrPrefix)) {
            entries.delete(key);
          }
        }
        return;
      }
      entries.delete(keyOrPrefix);
    },

    clear(): void {
      entries.clear();
    },

    size(): number {
      return entries.size;
    },
  };
}

const defaultCache = createDetailCache(DEFAULT_MAX_ENTRIES);

export function getCachedDetail<T>(key: string): T | undefined {
  return defaultCache.get<T>(key);
}

export function setCachedDetail<T>(key: string, value: T): void {
  defaultCache.set(key, value);
}

export function invalidateDetailCache(
  keyOrPrefix: string,
  options?: { prefix?: boolean }
): void {
  defaultCache.invalidate(keyOrPrefix, options);
}

export function clearDetailCache(): void {
  defaultCache.clear();
  clearApiRouteCache();
}
