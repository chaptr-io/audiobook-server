import type { QueryClient } from '@tanstack/react-query';
import type { BookDetail } from '../types/api';
import { booksApi } from './api/books';
import { writeSessionDetail } from './detail-session-cache';
import {
  BOOK_DETAIL_PREFETCH_STALE_MS,
  bookSessionKey,
  seriesDetailQueryOptions,
} from './queries/detail-queries';
import { appQueryClient } from './query-client';
import { queryKeys } from './query-keys';
import { loadBookDetailPage, loadBrowseViews } from './route-preload';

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
  queryClient?: QueryClient;
  fetchBook: (bookId: string, signal?: AbortSignal) => Promise<BookDetail>;
  preloadRoute: () => Promise<unknown>;
  shouldSkip?: () => boolean;
  freshTtlMs?: number;
}

export function createBookPrefetcher(deps: BookPrefetcherDeps) {
  const queryClient = deps.queryClient ?? appQueryClient;
  const freshTtlMs = deps.freshTtlMs ?? BOOK_DETAIL_PREFETCH_STALE_MS;
  const shouldSkip = deps.shouldSkip ?? shouldSkipBookPrefetch;

  const queryFnFor =
    (bookId: string) =>
    async ({ signal }: { signal: AbortSignal }) => {
      const data = await deps.fetchBook(bookId, signal);
      if (!signal.aborted) {
        writeSessionDetail(bookSessionKey(bookId), data);
      }
      return data;
    };

  const prefetchBookDetail = (bookId: string | null | undefined): void => {
    if (!bookId || shouldSkip()) return;

    void deps.preloadRoute().catch(() => {
      // Ignore transient chunk preload failures during speculative hover
    });

    void queryClient
      .prefetchQuery({
        queryKey: queryKeys.books.detail(bookId),
        queryFn: queryFnFor(bookId),
        staleTime: freshTtlMs,
      })
      .catch(() => {
        // Ignore network errors during speculative prefetch
      });
  };

  const getOrFetchBookDetail = (
    bookId: string,
    options?: { force?: boolean }
  ): Promise<BookDetail> => {
    return queryClient.fetchQuery({
      queryKey: queryKeys.books.detail(bookId),
      queryFn: queryFnFor(bookId),
      staleTime: options?.force ? 0 : freshTtlMs,
    });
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
    queryClient.removeQueries({ queryKey: ['books', 'detail'] });
  };

  return {
    prefetchBookDetail,
    getOrFetchBookDetail,
    scheduleBookDetailPrefetch,
    clear,
  };
}

const defaultPrefetcher = createBookPrefetcher({
  queryClient: appQueryClient,
  fetchBook: (bookId, signal) =>
    booksApi.getBook(bookId, undefined, signal ? { signal } : undefined),
  preloadRoute: loadBookDetailPage,
});

export const prefetchBookDetail = defaultPrefetcher.prefetchBookDetail;
export const scheduleBookDetailPrefetch = defaultPrefetcher.scheduleBookDetailPrefetch;

export function prefetchSeriesDetail(seriesId: string, libraryId?: string | null): void {
  if (!seriesId || shouldSkipBookPrefetch()) return;
  void loadBrowseViews();
  void appQueryClient.prefetchQuery(seriesDetailQueryOptions(seriesId, libraryId)).catch(() => {
    // Ignore transient prefetch errors; SeriesDetailView will fetch normally on navigation
  });
}
