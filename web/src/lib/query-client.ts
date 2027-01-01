import {
  type DefaultError,
  type InfiniteData,
  QueryClient,
  QueryClientContext,
  type QueryKey,
  type UndefinedInitialDataInfiniteOptions,
  type UseInfiniteQueryOptions,
  type UseInfiniteQueryResult,
  type UseMutationOptions,
  type UseMutationResult,
  type UseQueryOptions,
  type UseQueryResult,
  useInfiniteQuery,
  useMutation,
  useQuery,
} from '@tanstack/react-query';
import { useContext } from 'react';
import { clearSessionDetailCache, removeSessionDetail } from './detail-session-cache';
import { queryKeys } from './query-keys';

export const DEFAULT_QUERY_STALE_TIME_MS = 30_000;
export const DEFAULT_QUERY_GC_TIME_MS = 10 * 60_000;

/**
 * Creates a QueryClient configured for audiobook-server's network, SSE, and offline architecture:
 * - `retry: false`: `apiRequest` in `lib/api/client.ts` already retries idempotent GETs on
 *   502/503/504/network failures and handles 401 token refresh + retry.
 * - `networkMode: 'always'`: avoids silently pausing queries on flaky LAN/WebView `navigator.onLine`
 *   reporting and allows query functions with local `offline-db` fallbacks to run immediately.
 * - `refetchOnWindowFocus: false` / `refetchOnReconnect: false`: visibility-aware SSE in
 *   `lib/events.ts` (including `briefSameBoot` protection) coordinates cache invalidation without
 *   causing full-catalog reload storms; individual queries opt in where appropriate.
 */
export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        networkMode: 'always',
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        staleTime: DEFAULT_QUERY_STALE_TIME_MS,
        gcTime: DEFAULT_QUERY_GC_TIME_MS,
      },
      mutations: {
        retry: false,
        networkMode: 'always',
      },
    },
  });
}

export const appQueryClient = createAppQueryClient();

/**
 * Returns the nearest provided QueryClient from `<QueryClientProvider>`, falling back to
 * `appQueryClient` when components or hooks are rendered standalone (e.g. isolated unit tests).
 */
export function useAppQueryClient(): QueryClient {
  return useContext(QueryClientContext) ?? appQueryClient;
}

export function useAppQuery<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>): UseQueryResult<TData, TError> {
  return useQuery(options, useAppQueryClient());
}

export function useAppInfiniteQuery<
  TQueryFnData,
  TError = DefaultError,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
>(
  options:
    | UndefinedInitialDataInfiniteOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>
    | UseInfiniteQueryOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>
): UseInfiniteQueryResult<TData, TError> {
  return useInfiniteQuery(options, useAppQueryClient());
}

export function useAppMutation<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TOnMutateResult = unknown,
>(
  options: UseMutationOptions<TData, TError, TVariables, TOnMutateResult>
): UseMutationResult<TData, TError, TVariables, TOnMutateResult> {
  return useMutation(options, useAppQueryClient());
}

/**
 * Clears all cached server queries and mutations (called on logout, account switch,
 * server switch, and cross-user cache isolation).
 */
export function clearAppQueryCache(): void {
  appQueryClient.clear();
  clearSessionDetailCache();
}

/**
 * Invalidates entity detail, search, home, stats, and browse caches when library catalog
 * data changes (SSE `library_updated`, scan/embed/batch completions, pull-to-refresh).
 */
export function invalidateCatalogQueries(options?: {
  bookId?: string | null;
  includeLibraries?: boolean;
  refetchType?: 'active' | 'inactive' | 'all' | 'none';
}): void {
  const refetchType = options?.refetchType ?? 'active';
  if (options?.bookId) {
    removeSessionDetail(`book:${options.bookId}`);
  } else {
    clearSessionDetailCache();
  }
  const keys: QueryKey[] = [
    queryKeys.books.all,
    queryKeys.series.all,
    queryKeys.authors.all,
    queryKeys.narrators.all,
    queryKeys.missing.all,
    queryKeys.search.all,
    queryKeys.home.all,
    queryKeys.collections.all,
    queryKeys.stats.all,
    queryKeys.organize.all,
  ];
  if (options?.includeLibraries) {
    keys.push(queryKeys.libraries.all);
  }
  for (const queryKey of keys) {
    void appQueryClient.invalidateQueries({ queryKey, refetchType });
  }
  if (options?.bookId) {
    void appQueryClient.invalidateQueries({
      queryKey: queryKeys.books.detailPrefix(options.bookId),
      refetchType,
    });
  }
}

/**
 * Invalidates progress-sensitive queries (Home shelves, stats, series/narrator/collection views,
 * and optional specific books) after batch, single, or remote progress mutations.
 *
 * Pass `{ refetchType: 'none', clearSessionCache: false }` on high-frequency playback
 * heartbeats so cached queries are marked stale for future navigation without triggering
 * a live refetch storm across mounted pages every 10 seconds.
 */
export function invalidateProgressQueries(
  bookIds?: string[],
  options?: {
    refetchType?: 'active' | 'inactive' | 'all' | 'none';
    clearSessionCache?: boolean;
  }
): void {
  const refetchType = options?.refetchType ?? 'active';
  if (options?.clearSessionCache !== false) {
    clearSessionDetailCache();
  }
  void appQueryClient.invalidateQueries({ queryKey: queryKeys.home.all, refetchType });
  void appQueryClient.invalidateQueries({ queryKey: queryKeys.stats.all, refetchType });
  void appQueryClient.invalidateQueries({ queryKey: queryKeys.series.all, refetchType });
  void appQueryClient.invalidateQueries({ queryKey: queryKeys.authors.all, refetchType });
  void appQueryClient.invalidateQueries({ queryKey: queryKeys.narrators.all, refetchType });
  void appQueryClient.invalidateQueries({ queryKey: queryKeys.collections.all, refetchType });
  void appQueryClient.invalidateQueries({ queryKey: ['books', 'list'], refetchType });
  if (bookIds) {
    for (const bookId of bookIds) {
      void appQueryClient.invalidateQueries({
        queryKey: queryKeys.books.detailPrefix(bookId),
        refetchType,
      });
    }
  }
}
