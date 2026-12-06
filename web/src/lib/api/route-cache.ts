const DEFAULT_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 60;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const responseCache = new Map<string, CacheEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export function getCachedApiRequest<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: { ttlMs?: number; signal?: AbortSignal } = {}
): Promise<T> {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const now = Date.now();
  const cached = responseCache.get(key);
  if (cached && cached.expiresAt > now) {
    return Promise.resolve(cached.value as T);
  }
  if (cached) {
    responseCache.delete(key);
  }

  // Only deduplicate in-flight requests when no caller-specific AbortSignal is attached
  // so one caller aborting does not cancel another caller's request.
  if (!options.signal) {
    const existing = inFlightRequests.get(key);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const promise = fetcher()
    .then((value) => {
      if (ttlMs > 0) {
        if (responseCache.size >= MAX_CACHE_ENTRIES && !responseCache.has(key)) {
          const oldestKey = responseCache.keys().next().value;
          if (oldestKey !== undefined) {
            responseCache.delete(oldestKey);
          }
        }
        responseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
      }
      return value;
    })
    .finally(() => {
      if (!options.signal && inFlightRequests.get(key) === promise) {
        inFlightRequests.delete(key);
      }
    });

  if (!options.signal) {
    inFlightRequests.set(key, promise);
  }

  return promise;
}

export function clearApiRouteCache(): void {
  responseCache.clear();
  inFlightRequests.clear();
}
