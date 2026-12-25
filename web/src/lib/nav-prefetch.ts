import { browseApi } from './api/browse';
import type { NavPageKey } from './library-routes';

/**
 * Speculatively prefetches list API data for a nav tab into the in-memory route cache
 * on hover, focus, or touchstart so tab switches resolve immediately.
 */
export function prefetchNavData(key: NavPageKey, libraryId?: string | null): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  const libId = libraryId ?? undefined;
  switch (key) {
    case 'library':
      void browseApi.listSeries(undefined, libId).catch(() => {});
      return;
    case 'authors':
      void browseApi.listAuthors(undefined, libId).catch(() => {});
      return;
    case 'narrators':
      void browseApi.listNarrators(undefined, libId).catch(() => {});
      return;
    default:
      return;
  }
}
