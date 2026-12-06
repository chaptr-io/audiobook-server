const MAX_PRELOADED_URLS = 250;
const preloadedCoverUrls = new Set<string>();

function shouldSkipPreload(): boolean {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return true;
  if (typeof navigator !== 'undefined') {
    if (navigator.onLine === false) return true;
    const conn = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    if (conn?.saveData) return true;
    if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') return true;
  }
  return false;
}

/**
 * Warms the browser's HTTP and decoded-image cache for the given cover URLs.
 * Already-warmed URLs are skipped.
 */
export function preloadCoverUrls(urls: ReadonlyArray<string | null | undefined>): void {
  if (shouldSkipPreload()) return;

  for (const url of urls) {
    if (!url || preloadedCoverUrls.has(url)) continue;
    if (preloadedCoverUrls.size >= MAX_PRELOADED_URLS) {
      const oldest = preloadedCoverUrls.values().next().value;
      if (oldest) preloadedCoverUrls.delete(oldest);
    }
    preloadedCoverUrls.add(url);

    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    if (typeof img.decode === 'function') {
      void img.decode().catch(() => {
        // Ignore decode/network failures during speculative preloading
      });
    }
  }
}

/**
 * Schedules cover preloading during browser idle time (with a setTimeout fallback).
 * Returns a cancel function suitable for React useEffect cleanup.
 */
export function scheduleCoverPreload(
  urls: ReadonlyArray<string | null | undefined>,
  delayMs = 350
): () => void {
  const unique = urls.filter(
    (u): u is string => typeof u === 'string' && u.length > 0 && !preloadedCoverUrls.has(u)
  );
  if (unique.length === 0 || shouldSkipPreload()) {
    return () => {};
  }

  let cancelled = false;
  const run = () => {
    if (cancelled) return;
    preloadCoverUrls(unique);
  };

  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: Math.max(1500, delayMs) });
    return () => {
      cancelled = true;
      if (typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(id);
      }
    };
  }

  const timer = globalThis.setTimeout(run, delayMs);
  return () => {
    cancelled = true;
    globalThis.clearTimeout(timer);
  };
}
