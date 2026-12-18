import { api } from './api';
import { clearApiRouteCache } from './api/route-cache';
import { loadBrowseViews } from './route-preload';
import { clearAllLibrariesSearchCache } from './useAllLibrariesSearchData';

export interface DetailCache {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T): void;
  invalidate(keyOrPrefix: string, options?: { prefix?: boolean }): void;
  clear(): void;
  size(): number;
}

const DEFAULT_MAX_ENTRIES = 100;
const SESSION_DETAIL_CACHE_KEY = 'audiobook:book-detail-cache:v1';
const MAX_SESSION_DETAIL_ENTRIES = 12;
const MAX_SESSION_ENTRY_BYTES = 256 * 1024;
const SESSION_PERSISTED_PREFIXES = ['book:', 'series:', 'author:', 'narrator:'] as const;

function isSessionPersistedKey(key: string): boolean {
  return SESSION_PERSISTED_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function readSessionDetails(): Map<string, unknown> {
  const map = new Map<string, unknown>();
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return map;
    const raw = window.sessionStorage.getItem(SESSION_DETAIL_CACHE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const item of parsed) {
      if (Array.isArray(item) && typeof item[0] === 'string' && item.length === 2) {
        map.set(item[0], item[1]);
      }
    }
  } catch {
    // ignore storage/parse errors
  }
  return map;
}

function writeSessionDetails(map: Map<string, unknown>): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (map.size === 0) {
      window.sessionStorage.removeItem(SESSION_DETAIL_CACHE_KEY);
      return;
    }
    const entries = Array.from(map.entries()).slice(-MAX_SESSION_DETAIL_ENTRIES);
    window.sessionStorage.setItem(SESSION_DETAIL_CACHE_KEY, JSON.stringify(entries));
  } catch {
    // ignore quota or storage errors
  }
}

export function createDetailCache(
  maxEntries = DEFAULT_MAX_ENTRIES,
  options?: { persistBookDetailsInSession?: boolean }
): DetailCache {
  const entries = new Map<string, unknown>();
  const persistSession = options?.persistBookDetailsInSession === true;

  return {
    get<T>(key: string): T | undefined {
      if (!entries.has(key)) {
        if (persistSession && isSessionPersistedKey(key)) {
          const sessionMap = readSessionDetails();
          if (sessionMap.has(key)) {
            const restored = sessionMap.get(key) as T;
            entries.set(key, restored);
            return restored;
          }
        }
        return undefined;
      }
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
      if (persistSession && isSessionPersistedKey(key)) {
        try {
          const serializedSize = JSON.stringify(value).length;
          if (serializedSize > MAX_SESSION_ENTRY_BYTES) {
            return;
          }
        } catch {
          return;
        }
        const sessionMap = readSessionDetails();
        if (sessionMap.has(key)) sessionMap.delete(key);
        sessionMap.set(key, value);
        while (sessionMap.size > MAX_SESSION_DETAIL_ENTRIES) {
          const oldest = sessionMap.keys().next().value;
          if (oldest === undefined) break;
          sessionMap.delete(oldest);
        }
        writeSessionDetails(sessionMap);
      }
    },

    invalidate(keyOrPrefix: string, options?: { prefix?: boolean }): void {
      if (options?.prefix) {
        for (const key of entries.keys()) {
          if (key.startsWith(keyOrPrefix)) {
            entries.delete(key);
          }
        }
        if (persistSession) {
          const sessionMap = readSessionDetails();
          let changed = false;
          for (const key of sessionMap.keys()) {
            if (key.startsWith(keyOrPrefix)) {
              sessionMap.delete(key);
              changed = true;
            }
          }
          if (changed) writeSessionDetails(sessionMap);
        }
        return;
      }
      entries.delete(keyOrPrefix);
      if (persistSession && isSessionPersistedKey(keyOrPrefix)) {
        const sessionMap = readSessionDetails();
        if (sessionMap.delete(keyOrPrefix)) {
          writeSessionDetails(sessionMap);
        }
      }
    },

    clear(): void {
      entries.clear();
      if (persistSession) {
        writeSessionDetails(new Map());
      }
    },

    size(): number {
      return entries.size;
    },
  };
}

const defaultCache = createDetailCache(DEFAULT_MAX_ENTRIES, {
  persistBookDetailsInSession: true,
});

export function getCachedDetail<T>(key: string): T | undefined {
  return defaultCache.get<T>(key);
}

export function setCachedDetail<T>(key: string, value: T): void {
  defaultCache.set(key, value);
}

export function invalidateDetailCache(keyOrPrefix: string, options?: { prefix?: boolean }): void {
  defaultCache.invalidate(keyOrPrefix, options);
}

const inFlightPrefetches = new Set<string>();

export function prefetchSeriesDetail(seriesId: string, libraryId?: string | null): void {
  if (!seriesId) return;
  void loadBrowseViews();
  const cacheKey = `series:${libraryId ?? 'all'}:${seriesId}`;
  if (defaultCache.get(cacheKey) !== undefined || inFlightPrefetches.has(cacheKey)) {
    return;
  }
  inFlightPrefetches.add(cacheKey);
  api
    .getSeries(seriesId, libraryId ?? undefined)
    .then((res) => {
      defaultCache.set(cacheKey, res);
    })
    .catch(() => {
      // Ignore transient prefetch errors; SeriesDetailView will fetch normally on navigation
    })
    .finally(() => {
      inFlightPrefetches.delete(cacheKey);
    });
}

export function clearDetailCache(): void {
  defaultCache.clear();
  inFlightPrefetches.clear();
  clearApiRouteCache();
  clearAllLibrariesSearchCache();
}
