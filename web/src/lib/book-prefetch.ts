import type { BookDetail } from '../types/api';
import { api } from './api';
import { getCachedDetail, setCachedDetail } from './detail-cache';
import { loadBookDetailPage } from './route-preload';

const PREFETCH_FRESH_TTL_MS = 15_000;
const MAX_TRACKED_TIMESTAMPS = 200;

export function shouldSkipBookPrefetch(): boolean {
  if (typeof window === 'undefined') return true;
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

export interface BookPrefetcherDeps {
  fetchBook: (bookId: string) => Promise<BookDetail>;
  preloadRoute: () => Promise<unknown>;
  getCached: (key: string) => BookDetail | undefined;
  setCached: (key: string, value: BookDetail) => void;
  shouldSkip?: () => boolean;
  now?: () => number;
  freshTtlMs?: number;
}

export function createBookPrefetcher(deps: BookPrefetcherDeps) {
  const inFlight = new Map<string, Promise<BookDetail>>();
  const lastFetchedAt = new Map<string, number>();
  const freshTtlMs = deps.freshTtlMs ?? PREFETCH_FRESH_TTL_MS;
  const now = deps.now ?? Date.now;
  const shouldSkip = deps.shouldSkip ?? shouldSkipBookPrefetch;

  const recordFetchedAt = (bookId: string, ts: number) => {
    if (lastFetchedAt.has(bookId)) {
      lastFetchedAt.delete(bookId);
    }
    lastFetchedAt.set(bookId, ts);
    while (lastFetchedAt.size > MAX_TRACKED_TIMESTAMPS) {
      const oldest = lastFetchedAt.keys().next().value;
      if (oldest === undefined) break;
      lastFetchedAt.delete(oldest);
    }
  };

  const startFetch = (bookId: string): Promise<BookDetail> => {
    const promise = deps
      .fetchBook(bookId)
      .then((data) => {
        deps.setCached(`book:${bookId}`, data);
        recordFetchedAt(bookId, now());
        return data;
      })
      .finally(() => {
        if (inFlight.get(bookId) === promise) {
          inFlight.delete(bookId);
        }
      });

    inFlight.set(bookId, promise);
    return promise;
  };

  const prefetchBookDetail = (bookId: string | null | undefined): void => {
    if (!bookId || shouldSkip()) return;

    void deps.preloadRoute().catch(() => {
      // Ignore transient chunk preload failures during speculative hover
    });

    if (inFlight.has(bookId)) return;

    const cached = deps.getCached(`book:${bookId}`);
    const fetchedAt = lastFetchedAt.get(bookId);
    if (cached && fetchedAt !== undefined && now() - fetchedAt < freshTtlMs) {
      return;
    }

    void startFetch(bookId).catch(() => {
      // Ignore network errors during speculative prefetch
    });
  };

  const getOrFetchBookDetail = (
    bookId: string,
    options?: { force?: boolean }
  ): Promise<BookDetail> => {
    if (!options?.force) {
      const existing = inFlight.get(bookId);
      if (existing) return existing;
    }
    return startFetch(bookId);
  };

  const scheduleBookDetailPrefetch = (
    bookId: string | null | undefined,
    delayMs = 90
  ): (() => void) => {
    if (!bookId || shouldSkip()) return () => {};
    const timer = globalThis.setTimeout(() => {
      prefetchBookDetail(bookId);
    }, delayMs);
    return () => {
      globalThis.clearTimeout(timer);
    };
  };

  const clear = (): void => {
    inFlight.clear();
    lastFetchedAt.clear();
  };

  return {
    prefetchBookDetail,
    getOrFetchBookDetail,
    scheduleBookDetailPrefetch,
    clear,
  };
}

const defaultPrefetcher = createBookPrefetcher({
  fetchBook: (bookId) => api.getBook(bookId),
  preloadRoute: loadBookDetailPage,
  getCached: (key) => getCachedDetail<BookDetail>(key),
  setCached: (key, value) => setCachedDetail(key, value),
});

export const prefetchBookDetail = defaultPrefetcher.prefetchBookDetail;
export const getOrFetchBookDetail = defaultPrefetcher.getOrFetchBookDetail;
export const scheduleBookDetailPrefetch = defaultPrefetcher.scheduleBookDetailPrefetch;
export const clearBookPrefetchState = defaultPrefetcher.clear;
