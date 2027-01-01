import { runSpeculativePreload } from './chunk-recovery';
import type { NavPageKey } from './library-routes';

const DEFAULT_CHUNK_LOAD_TIMEOUT_MS = 12_000;

export function createMemoizedLoader<T>(
  loader: () => Promise<T>,
  timeoutMs = DEFAULT_CHUNK_LOAD_TIMEOUT_MS
): () => Promise<T> {
  let cached: Promise<T> | null = null;
  return () => {
    if (!cached) {
      let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
      const loadPromise = loader();
      const guarded =
        timeoutMs > 0
          ? Promise.race([
              loadPromise,
              new Promise<never>((_, reject) => {
                timer = globalThis.setTimeout(() => {
                  const err = new Error('Timed out loading route chunk');
                  err.name = 'ChunkLoadError';
                  reject(err);
                }, timeoutMs);
              }),
            ])
          : loadPromise;

      cached = guarded
        .then((mod) => {
          if (timer !== null) globalThis.clearTimeout(timer);
          return mod;
        })
        .catch((err) => {
          if (timer !== null) globalThis.clearTimeout(timer);
          cached = null;
          throw err;
        });
    }
    return cached;
  };
}

export const loadHomePage = createMemoizedLoader(() => import('../pages/HomePage'));
export const loadBrowseViews = createMemoizedLoader(
  () => import('../components/library/BrowseViews')
);
export const loadAuthorDetailPage = createMemoizedLoader(() => import('../pages/AuthorDetailPage'));
export const loadAuthorsPage = createMemoizedLoader(() => import('../pages/AuthorsPage'));
export const loadNarratorDetailPage = createMemoizedLoader(
  () => import('../pages/NarratorDetailPage')
);
export const loadNarratorsPage = createMemoizedLoader(() => import('../pages/NarratorsPage'));
export const loadBookDetailPage = createMemoizedLoader(() => import('../pages/BookDetailPage'));
export const loadChangelogPage = createMemoizedLoader(() => import('../pages/ChangelogPage'));
export const loadNotesPage = createMemoizedLoader(() => import('../pages/NotesPage'));
export const loadDownloadsPage = createMemoizedLoader(() => import('../pages/DownloadsPage'));
export const loadIssuesPage = createMemoizedLoader(() => import('../pages/IssuesPage'));
export const loadInboxPage = createMemoizedLoader(() => import('../pages/InboxPage'));
export const loadHistoryPage = createMemoizedLoader(() => import('../pages/HistoryPage'));
export const loadAdminPage = createMemoizedLoader(() => import('../pages/AdminPage'));
export const loadSettingsPage = createMemoizedLoader(() => import('../pages/SettingsPage'));
export const loadThemesPage = createMemoizedLoader(() => import('../pages/ThemesPage'));
export const loadLibraryPage = createMemoizedLoader(() => import('../pages/LibraryPage'));
export const loadSearchResultsPage = createMemoizedLoader(
  () => import('../pages/SearchResultsPage')
);
export const loadAddSeriesPage = createMemoizedLoader(() => import('../pages/AddSeriesPage'));
export const loadStatsPage = createMemoizedLoader(() => import('../pages/StatsPage'));

export interface RoutePreloadTargets {
  home?: () => Promise<unknown>;
  library: () => Promise<unknown>;
  authors: () => Promise<unknown>;
  browseViews: () => Promise<unknown>;
  bookDetail: () => Promise<unknown>;
  authorDetail: () => Promise<unknown>;
  searchResults: () => Promise<unknown>;
  downloads: () => Promise<unknown>;
  stats: () => Promise<unknown>;
  issues: () => Promise<unknown>;
  inbox: () => Promise<unknown>;
}

const DEFAULT_PRELOAD_TARGETS: RoutePreloadTargets = {
  home: loadHomePage,
  library: loadLibraryPage,
  authors: loadAuthorsPage,
  browseViews: loadBrowseViews,
  bookDetail: loadBookDetailPage,
  authorDetail: loadAuthorDetailPage,
  searchResults: loadSearchResultsPage,
  downloads: loadDownloadsPage,
  stats: loadStatsPage,
  issues: loadIssuesPage,
  inbox: loadInboxPage,
};

export interface SchedulePreloadOptions {
  delayMs?: number;
  isDev?: boolean;
  requestIdleCallback?: (cb: () => void, options?: { timeout?: number }) => number;
  cancelIdleCallback?: (id: number) => void;
  setTimeoutFn?: (cb: () => void, ms: number) => number;
  clearTimeoutFn?: (id: number) => void;
}

export function createRoutePreloader(targets: RoutePreloadTargets = DEFAULT_PRELOAD_TARGETS) {
  const safeCall = (loader: () => Promise<unknown>) => {
    void runSpeculativePreload(loader);
  };

  const preloadNavRoute = (key: NavPageKey): void => {
    switch (key) {
      case 'home':
        if (targets.home) safeCall(targets.home);
        return;
      case 'library':
        safeCall(targets.library);
        return;
      case 'authors':
        safeCall(targets.authors);
        safeCall(targets.browseViews);
        return;
      case 'narrators':
        safeCall(targets.browseViews);
        return;
      case 'stats':
        safeCall(targets.stats);
        return;
      case 'downloads':
        safeCall(targets.downloads);
        return;
      case 'inbox':
        safeCall(targets.inbox);
        return;
      case 'issues':
        safeCall(targets.issues);
        return;
    }
  };

  const schedulePrimaryRoutePreload = (options?: SchedulePreloadOptions): (() => void) => {
    // In Vite dev mode, every TS/TSX file is an unbundled HTTP request; skip speculative
    // background route preloading so it doesn't flood the dev server during initial load.
    const isDev = options?.isDev ?? Boolean(import.meta.env?.DEV);
    if (isDev) {
      return () => {};
    }

    const conn =
      typeof navigator !== 'undefined'
        ? (
            navigator as Navigator & {
              connection?: { saveData?: boolean; effectiveType?: string };
            }
          ).connection
        : undefined;
    if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') {
      return () => {};
    }

    const run = () => {
      safeCall(targets.library);
      safeCall(targets.bookDetail);
    };

    const reqIdle =
      options?.requestIdleCallback ??
      (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function'
        ? window.requestIdleCallback.bind(window)
        : undefined);
    const cancelIdle =
      options?.cancelIdleCallback ??
      (typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function'
        ? window.cancelIdleCallback.bind(window)
        : undefined);

    if (reqIdle) {
      const id = reqIdle(run, { timeout: 2000 });
      return () => {
        cancelIdle?.(id);
      };
    }

    const setTimeoutFn = options?.setTimeoutFn ?? globalThis.setTimeout;
    const clearTimeoutFn = options?.clearTimeoutFn ?? globalThis.clearTimeout;
    const id = setTimeoutFn(run, options?.delayMs ?? 150);
    return () => {
      clearTimeoutFn(id);
    };
  };

  return {
    preloadNavRoute,
    schedulePrimaryRoutePreload,
  };
}

const defaultPreloader = createRoutePreloader();

export const preloadNavRoute = defaultPreloader.preloadNavRoute;
export const schedulePrimaryRoutePreload = defaultPreloader.schedulePrimaryRoutePreload;
