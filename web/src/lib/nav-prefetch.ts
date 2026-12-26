import { browseApi } from './api/browse';
import type { NavPageKey } from './library-routes';
import { appQueryClient } from './query-client';
import { queryKeys } from './query-keys';

/**
 * Speculatively prefetches list API data for a nav tab into the TanStack Query cache
 * on hover, focus, or touchstart so tab switches resolve immediately.
 */
export function prefetchNavData(key: NavPageKey, libraryId?: string | null): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  const libId = libraryId ?? null;
  switch (key) {
    case 'library':
      void appQueryClient
        .prefetchQuery({
          queryKey: queryKeys.series.list(libId),
          queryFn: ({ signal }) => browseApi.listSeries(undefined, libId ?? undefined, signal),
        })
        .catch(() => {});
      return;
    case 'authors':
      void appQueryClient
        .prefetchQuery({
          queryKey: queryKeys.authors.list(libId),
          queryFn: ({ signal }) => browseApi.listAuthors(undefined, libId ?? undefined, signal),
        })
        .catch(() => {});
      return;
    case 'narrators':
      void appQueryClient
        .prefetchQuery({
          queryKey: queryKeys.narrators.list(libId),
          queryFn: ({ signal }) => browseApi.listNarrators(undefined, libId ?? undefined, signal),
        })
        .catch(() => {});
      return;
    default:
      return;
  }
}
