import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NavigateFunction } from 'react-router-dom';
import type { PlayerStateContextValue } from '../context/PlayerContext';
import { booksApi } from '../lib/api/books';
import { browseApi } from '../lib/api/browse';
import { OFFLINE_PROGRESS_SYNCED_EVENT } from '../context/DownloadsContext';
import { ApiError } from '../lib/api/client';
import { librariesApi } from '../lib/api/libraries';
import { playerApi } from '../lib/api/player';
import { scansApi } from '../lib/api/scans';
import { useAppRefresh } from '../lib/app-refresh';
import { scheduleCoverPreload } from '../lib/cover-preload';
import { buildCoverUrl, buildSeriesCollageUrl } from '../lib/cover-url';
import { SCHEDULED_TASK_UPDATED_EVENT, subscribeServerEvents } from '../lib/events';
import {
  readCachedBrowseLists,
  readCachedHomeSnapshot,
  writeCachedBrowseLists,
  writeCachedHomeSnapshot,
} from '../lib/home-cache';
import { readCachedLibraries, writeCachedLibraries } from '../lib/library-cache';
import {
  readCachedFullLibrarySnapshot,
  writeCachedFullLibrarySnapshot,
} from '../lib/library-snapshot-idb';
import {
  extractLibraryIdFromPath,
  extractLibrarySection,
  isBooksBrowsePathname,
  libraryPaths,
  readStoredLibraryAllLibraries,
} from '../lib/library-routes';
import { isNativeAndroid, nativeNotifyBookMetadataUpdated } from '../lib/native-bridge';
import {
  DEFAULT_QUERY_STALE_TIME_MS,
  invalidateCatalogQueries,
  invalidateProgressQueries,
  useAppQueryClient,
} from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import { removeSessionDetail } from '../lib/detail-session-cache';
import { schedulePrimaryRoutePreload } from '../lib/route-preload';
import type {
  AndroidApkInfo,
  AuthorSummary,
  BatchJob,
  BookSummary,
  BookWithMissingTracks,
  EmbedJob,
  LibrarySummary,
  MissingBookSummary,
  NarratorSummary,
  Progress,
  ScanProgress,
  SeriesSummary,
  TrackedBookSummary,
} from '../types/api';

const ACTIVE_LIBRARY_STORAGE_KEY = 'audiobook_active_library_id';

export function clearStoredActiveLibraryId(): void {
  try {
    localStorage.removeItem(ACTIVE_LIBRARY_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export interface WorkspaceExternalBridge {
  hasScanningLibraries: () => boolean;
  upsertEmbedJob: (job: EmbedJob) => void;
  refreshRunningEmbedJobs: () => void;
  syncServerBatchJobs: () => void;
  refreshRunningScans: () => void;
  handleScanProgressEvent: (progress: ScanProgress) => void;
  handleBatchProgressEvent: (job: BatchJob) => void;
  handleBatchJobsDismissedEvent: (jobIds: string[]) => void;
  refreshAndroidApk: (options?: { force?: boolean }) => void;
  applyAndroidApkUpdate: (info: AndroidApkInfo) => void;
  refreshWebVersion: (options?: { force?: boolean }) => void;
  refreshInboxCount: (options?: { force?: boolean }) => void;
}

interface UseLibraryWorkspaceDataOptions {
  isAdmin: boolean;
  sessionId: string | null;
  pathname: string;
  locationState: unknown;
  navigate: NavigateFunction;
  player: Pick<
    PlayerStateContextValue,
    | 'book'
    | 'subscribeProgress'
    | 'applyRemoteProgress'
    | 'applyRemotePreferences'
    | 'handleRemoteBookmarksUpdated'
    | 'updateActiveBookMetadata'
    | 'refreshActiveBookMetadata'
  >;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  bridgeRef: MutableRefObject<WorkspaceExternalBridge>;
}

export function preserveBookOrgStatus(prev: BookSummary[], next: BookSummary[]): BookSummary[] {
  if (prev.length === 0 || next.length === 0) return next;
  const prevOrgStatus = new Map<string, boolean>();
  for (const book of prev) {
    if (typeof book.isOrganized === 'boolean') {
      prevOrgStatus.set(book.id, book.isOrganized);
    }
  }
  if (prevOrgStatus.size === 0) return next;
  let changed = false;
  const merged = next.map((book) => {
    if (book.isOrganized !== null) return book;
    const prevStatus = prevOrgStatus.get(book.id);
    if (prevStatus === undefined) return book;
    changed = true;
    return { ...book, isOrganized: prevStatus };
  });
  return changed ? merged : next;
}

export function useLibraryWorkspaceData({
  isAdmin,
  sessionId,
  pathname,
  locationState,
  navigate,
  player,
  logout,
  refreshUser,
  bridgeRef,
}: UseLibraryWorkspaceDataOptions) {
  const queryClient = useAppQueryClient();
  // Libraries state (URL /library/:libraryId takes precedence over localStorage for bookmarkability)
  const [libraries, setLibraries] = useState<LibrarySummary[]>(() => readCachedLibraries());
  const [librariesLoaded, setLibrariesLoaded] = useState(false);
  const [librariesVerified, setLibrariesVerified] = useState(false);
  const librariesVerifiedRef = useRef(false);
  librariesVerifiedRef.current = librariesVerified;
  const fullLibraryLoadErrorRef = useRef<string | null>(null);
  const inFlightLibraryIdRef = useRef<string | null>(null);
  const trackedBooksRef = useRef<TrackedBookSummary[]>([]);
  const [storedLibraryId, setStoredLibraryId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_LIBRARY_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  const urlLibraryId = extractLibraryIdFromPath(pathname);

  const [initialHomeSnapshot] = useState(() =>
    readCachedHomeSnapshot(urlLibraryId ?? storedLibraryId ?? libraries[0]?.id ?? null)
  );
  const [initialBrowseLists] = useState(() => {
    const isBrowseRoute = pathname.includes('/authors') || pathname.includes('/narrators');
    return isBrowseRoute
      ? readCachedBrowseLists(urlLibraryId ?? storedLibraryId ?? libraries[0]?.id ?? null)
      : null;
  });

  const activeLibraryId = useMemo(() => {
    if (!librariesVerified) {
      return urlLibraryId ?? storedLibraryId ?? libraries[0]?.id ?? null;
    }
    if (urlLibraryId && libraries.some((l) => l.id === urlLibraryId)) {
      return urlLibraryId;
    }
    if (storedLibraryId && libraries.some((l) => l.id === storedLibraryId)) {
      return storedLibraryId;
    }
    return libraries[0]?.id ?? null;
  }, [libraries, librariesVerified, storedLibraryId, urlLibraryId]);

  const activeLibrary = useMemo(
    () => libraries.find((l) => l.id === activeLibraryId) ?? null,
    [libraries, activeLibraryId]
  );

  const paths = useMemo(() => libraryPaths(activeLibraryId), [activeLibraryId]);

  // Library data (scoped to activeLibraryId)
  // Keep catalog metadata (catalogBooks) separate from high-frequency playback progress
  // overlays (progressOverrides) so 30s progress ticks do not invalidate non-progress library memos.
  const [catalogBooks, setCatalogBooks] = useState<BookSummary[]>(
    () => initialHomeSnapshot?.books ?? []
  );
  const [progressOverrides, setProgressOverrides] = useState<Record<string, Progress>>({});
  const progressOverridesRef = useRef<Record<string, Progress>>(progressOverrides);
  progressOverridesRef.current = progressOverrides;
  const books = useMemo(() => {
    if (Object.keys(progressOverrides).length === 0) return catalogBooks;
    let changed = false;
    const next = catalogBooks.map((book) => {
      const override = progressOverrides[book.id];
      if (!override) return book;
      changed = true;
      return { ...book, progress: override };
    });
    return changed ? next : catalogBooks;
  }, [catalogBooks, progressOverrides]);
  const [seriesList, setSeriesList] = useState<SeriesSummary[]>(
    () => initialHomeSnapshot?.seriesList ?? []
  );
  const [authorsList, setAuthorsList] = useState<AuthorSummary[]>(
    () => initialBrowseLists?.authors ?? []
  );
  const [narratorsList, setNarratorsList] = useState<NarratorSummary[]>(
    () => initialBrowseLists?.narrators ?? []
  );
  const [trackedBooks, setTrackedBooks] = useState<TrackedBookSummary[]>([]);
  trackedBooksRef.current = trackedBooks;
  const [missingBooks, setMissingBooks] = useState<MissingBookSummary[]>([]);
  const [orphanedMissingTracks, setOrphanedMissingTracks] = useState(0);
  const [booksWithMissingTracks, setBooksWithMissingTracks] = useState<BookWithMissingTracks[]>([]);
  const initialBrowseHasActiveSection = useMemo(() => {
    if (!initialBrowseLists) return false;
    const section = extractLibrarySection(pathname);
    return (
      (section === 'authors' && initialBrowseLists.authors.length > 0) ||
      (section === 'narrators' && initialBrowseLists.narrators.length > 0)
    );
  }, [initialBrowseLists, pathname]);
  const initialTargetLibraryId = urlLibraryId ?? storedLibraryId ?? libraries[0]?.id ?? null;
  const [loadedLibraryId, setLoadedLibraryId] = useState<string | null>(
    () =>
      initialHomeSnapshot?.libraryId ??
      (initialBrowseHasActiveSection ? initialTargetLibraryId : null)
  );
  const [hasFullLibraryData, setHasFullLibraryData] = useState<boolean>(
    () => initialHomeSnapshot?.isFullLibrary ?? false
  );
  const [startupReady, setStartupReady] = useState(false);
  const [loading, setLoading] = useState<boolean>(
    () => initialHomeSnapshot === null && !initialBrowseHasActiveSection
  );
  const [error, setError] = useState<string | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [booksLoadRevision, setBooksLoadRevision] = useState(0);
  const [coverVersions, setCoverVersions] = useState<Record<string, number>>({});

  const loadedLibraryIdRef = useRef<string | null>(
    initialHomeSnapshot?.libraryId ??
      (initialBrowseHasActiveSection ? initialTargetLibraryId : null)
  );
  const hasFullLibraryDataRef = useRef<boolean>(initialHomeSnapshot?.isFullLibrary ?? false);
  const loadLibrariesRequestIdRef = useRef(0);
  const loadAllRequestIdRef = useRef(0);
  const loadAllAbortRef = useRef<AbortController | null>(null);
  const hasOrgStatusRef = useRef(false);
  const orgStatusForceRefreshRef = useRef(false);
  const lastSyncRef = useRef<string>(new Date(Date.now() - 60_000).toISOString());
  const hasServerSyncTimeRef = useRef(false);
  const liveConnectedRef = useRef(false);
  const loadAllRef = useRef<() => Promise<void>>(async () => {});
  const loadLibrariesRef = useRef<() => Promise<void>>(async () => {});

  const isHomeRoute = extractLibrarySection(pathname) === 'home' || pathname === '/';
  const isHomeRouteRef = useRef(isHomeRoute);
  isHomeRouteRef.current = isHomeRoute;
  const librariesRef = useRef(libraries);
  librariesRef.current = libraries;
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  liveConnectedRef.current = liveConnected;

  const bumpRefreshKey = useCallback(() => {
    invalidateCatalogQueries();
    setRefreshKey((k) => k + 1);
  }, []);

  const invalidatePendingLibrariesLoad = useCallback(() => {
    loadLibrariesRequestIdRef.current += 1;
  }, []);

  useEffect(() => {
    if (startupReady) return;
    const timer = window.setTimeout(() => setStartupReady(true), 2000);
    return () => window.clearTimeout(timer);
  }, [startupReady]);

  useEffect(() => {
    if (!startupReady) return;
    return schedulePrimaryRoutePreload();
  }, [startupReady]);

  const catalogBooksRef = useRef(catalogBooks);
  catalogBooksRef.current = catalogBooks;
  const booksRef = useRef(books);
  booksRef.current = books;
  const seriesListRef = useRef(seriesList);
  seriesListRef.current = seriesList;
  const authorsListRef = useRef(authorsList);
  authorsListRef.current = authorsList;
  const narratorsListRef = useRef(narratorsList);
  narratorsListRef.current = narratorsList;

  useEffect(() => {
    const currentBooks = booksRef.current;
    const currentSeries = seriesListRef.current;
    if (!startupReady || (currentBooks.length === 0 && currentSeries.length === 0)) return;
    const useHigherResPreload =
      typeof window !== 'undefined' && (window.devicePixelRatio > 1 || window.innerWidth >= 640);
    const bookPreloadSize = useHigherResPreload ? 'small' : 'thumb';
    const collagePreloadSize = useHigherResPreload ? 'medium' : 'thumb';
    const urls: Array<string | null> = [];
    for (const book of currentBooks.slice(0, 16)) {
      if (book.coverUrl) {
        urls.push(
          buildCoverUrl(book.coverUrl, {
            version: coverVersions[book.id] ?? 0,
            size: bookPreloadSize,
          })
        );
      }
    }
    for (const entry of currentSeries.slice(0, 12)) {
      if (entry.books.length >= 2) {
        urls.push(buildSeriesCollageUrl(entry.books, coverVersions, collagePreloadSize));
      } else if (entry.books[0]?.coverUrl) {
        const only = entry.books[0];
        urls.push(
          buildCoverUrl(only.coverUrl, {
            version: coverVersions[only.id] ?? 0,
            size: bookPreloadSize,
          })
        );
      }
    }
    return scheduleCoverPreload(urls);
  }, [startupReady, booksLoadRevision, coverVersions]);

  const persistActiveLibraryId = useCallback((id: string | null) => {
    setStoredLibraryId(id);
    try {
      if (id) {
        localStorage.setItem(ACTIVE_LIBRARY_STORAGE_KEY, id);
      } else {
        localStorage.removeItem(ACTIVE_LIBRARY_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Keep localStorage synced whenever activeLibraryId changes (only after server verifies libraries)
  useEffect(() => {
    if (!librariesVerified) return;
    if (activeLibraryId !== storedLibraryId) {
      persistActiveLibraryId(activeLibraryId);
    }
  }, [activeLibraryId, librariesVerified, persistActiveLibraryId, storedLibraryId]);

  // Canonicalize invalid /library/:libraryId URLs (e.g. bookmark to a deleted library)
  useEffect(() => {
    if (!librariesVerified) return;
    if (!activeLibraryId) {
      if (pathname.startsWith('/library/')) {
        void navigate('/', { replace: true });
      }
      return;
    }
    if (urlLibraryId && !libraries.some((l) => l.id === urlLibraryId)) {
      void navigate(libraryPaths(activeLibraryId).home, { replace: true, state: locationState });
    }
  }, [
    activeLibraryId,
    libraries,
    librariesVerified,
    pathname,
    locationState,
    navigate,
    urlLibraryId,
  ]);

  const loadLibraries = useCallback(async () => {
    const requestId = ++loadLibrariesRequestIdRef.current;
    try {
      const res = await queryClient.fetchQuery({
        queryKey: queryKeys.libraries.list(),
        queryFn: ({ signal }) => librariesApi.listLibraries(signal),
        staleTime: 0,
      });
      if (requestId !== loadLibrariesRequestIdRef.current) return;
      setLibraries(res.items);
      setLibrariesVerified(true);
      writeCachedLibraries(res.items);
    } catch (err) {
      if (requestId !== loadLibrariesRequestIdRef.current) return;
      // Preserve offline browsing when cached libraries are already available
      if (librariesRef.current.length === 0) {
        setError(err instanceof ApiError ? err.message : 'Failed to load libraries');
      }
    } finally {
      if (requestId === loadLibrariesRequestIdRef.current) {
        setLibrariesLoaded(true);
      }
    }
  }, [queryClient]);

  loadLibrariesRef.current = loadLibraries;

  useEffect(() => {
    void loadLibraries();
    return () => {
      loadLibrariesRequestIdRef.current += 1;
    };
  }, [loadLibraries]);

  // Defer loadAll until librariesLoaded resolves when no activeLibraryId is known yet,
  // or when we only have an unverified storedLibraryId and no cached libraries list (prevents
  // probing unauthorized/deleted libraries on fresh login before GET /api/libraries validates access).
  const shouldWaitForLibraries =
    !librariesLoaded && (!activeLibraryId || (!urlLibraryId && libraries.length === 0));

  const loadAll = useCallback(async () => {
    if (shouldWaitForLibraries) return;

    loadAllAbortRef.current?.abort();
    const requestId = ++loadAllRequestIdRef.current;

    if (!activeLibraryId) {
      loadAllAbortRef.current = null;
      inFlightLibraryIdRef.current = null;
      loadedLibraryIdRef.current = null;
      setLoadedLibraryId(null);
      hasFullLibraryDataRef.current = false;
      setHasFullLibraryData(false);
      fullLibraryLoadErrorRef.current = null;
      if (librariesVerifiedRef.current) {
        setCatalogBooks([]);
        setProgressOverrides({});
        setSeriesList([]);
        setAuthorsList([]);
        setNarratorsList([]);
        setTrackedBooks([]);
        setMissingBooks([]);
        setOrphanedMissingTracks(0);
        setBooksWithMissingTracks([]);
        setError(null);
      }
      setLoading(false);
      setStartupReady(true);
      return;
    }

    const targetLibraryId = activeLibraryId;
    const prevLibraryId = inFlightLibraryIdRef.current ?? loadedLibraryIdRef.current;
    const isSameLibrarySwitch = loadedLibraryIdRef.current === targetLibraryId;
    inFlightLibraryIdRef.current = targetLibraryId;
    fullLibraryLoadErrorRef.current = null;
    const catalogStaleTime = isSameLibrarySwitch ? 0 : DEFAULT_QUERY_STALE_TIME_MS;
    const controller = new AbortController();
    loadAllAbortRef.current = controller;

    const cancelLibraryQueries = (libId: string, includeAllLibraries = false) =>
      Promise.all([
        queryClient.cancelQueries({ queryKey: queryKeys.books.list(libId, !isAdmin) }),
        queryClient.cancelQueries({ queryKey: queryKeys.books.orgStatus(libId) }),
        queryClient.cancelQueries({ queryKey: queryKeys.series.list(libId) }),
        queryClient.cancelQueries({ queryKey: queryKeys.authors.list(libId) }),
        queryClient.cancelQueries({ queryKey: queryKeys.narrators.list(libId) }),
        queryClient.cancelQueries({ queryKey: queryKeys.books.tracked(libId) }),
        queryClient.cancelQueries({ queryKey: queryKeys.books.missing(libId) }),
        ...(includeAllLibraries
          ? [
              queryClient.cancelQueries({ queryKey: queryKeys.books.list(null, !isAdmin) }),
              queryClient.cancelQueries({ queryKey: queryKeys.books.orgStatus(null) }),
              queryClient.cancelQueries({ queryKey: queryKeys.series.list(null) }),
              queryClient.cancelQueries({ queryKey: queryKeys.books.tracked(null) }),
            ]
          : []),
      ]);

    const reuseAllLibrariesBooks =
      isBooksBrowsePathname(pathnameRef.current) &&
      librariesRef.current.length > 1 &&
      readStoredLibraryAllLibraries();

    if (prevLibraryId && prevLibraryId !== targetLibraryId) {
      void cancelLibraryQueries(prevLibraryId);
    } else if (isSameLibrarySwitch) {
      // Cancel in-flight fetches for this library so forced reloads never join a stale pre-mutation promise.
      await cancelLibraryQueries(targetLibraryId, reuseAllLibrariesBooks);
      if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) {
        return;
      }
    }

    // Seed from cached snapshot when switching libraries, or clear stale data if uncached.
    // When reloading the already-loaded library, bypass the in-memory route cache so
    // post-mutation/scan reloads always revalidate against the server (ETag 304 when unchanged).
    let seededBrowseAuthors = authorsListRef.current.length > 0;
    let seededBrowseNarrators = narratorsListRef.current.length > 0;
    if (!isSameLibrarySwitch) {
      const cached = readCachedHomeSnapshot(targetLibraryId);
      setProgressOverrides({});
      if (cached) {
        setCatalogBooks(cached.books);
        setSeriesList(cached.seriesList);
        loadedLibraryIdRef.current = cached.libraryId;
        setLoadedLibraryId(cached.libraryId);
        hasFullLibraryDataRef.current = cached.isFullLibrary;
        setHasFullLibraryData(cached.isFullLibrary);
      } else {
        setCatalogBooks([]);
        setSeriesList([]);
        hasFullLibraryDataRef.current = false;
        setHasFullLibraryData(false);
      }
      const cachedBrowse = readCachedBrowseLists(targetLibraryId);
      const nextAuthors = cachedBrowse?.authors ?? [];
      const nextNarrators = cachedBrowse?.narrators ?? [];
      seededBrowseAuthors = nextAuthors.length > 0;
      seededBrowseNarrators = nextNarrators.length > 0;
      setAuthorsList(nextAuthors);
      setNarratorsList(nextNarrators);
      const currentSectionOnSwitch = extractLibrarySection(pathnameRef.current);
      const hasCachedActiveBrowseSection =
        (currentSectionOnSwitch === 'authors' && seededBrowseAuthors) ||
        (currentSectionOnSwitch === 'narrators' && seededBrowseNarrators);
      if (!cached && hasCachedActiveBrowseSection) {
        loadedLibraryIdRef.current = targetLibraryId;
        setLoadedLibraryId(targetLibraryId);
        setLoading(false);
      }
      setTrackedBooks([]);
      setMissingBooks([]);
      setOrphanedMissingTracks(0);
      setBooksWithMissingTracks([]);
    }

    let networkCompleted = false;
    let idbSnapshotPromise: Promise<void> | null = null;
    if (!hasFullLibraryDataRef.current) {
      idbSnapshotPromise = readCachedFullLibrarySnapshot(targetLibraryId)
        .then((idbSnapshot) => {
          if (
            !idbSnapshot ||
            networkCompleted ||
            requestId !== loadAllRequestIdRef.current ||
            controller.signal.aborted
          ) {
            return;
          }
          setCatalogBooks(idbSnapshot.books);
          setSeriesList(idbSnapshot.seriesList);
          if (Array.isArray(idbSnapshot.trackedBooks)) {
            setTrackedBooks(idbSnapshot.trackedBooks);
          }
          loadedLibraryIdRef.current = idbSnapshot.libraryId;
          setLoadedLibraryId(idbSnapshot.libraryId);
          hasFullLibraryDataRef.current = true;
          setHasFullLibraryData(true);
          setLoading(false);
        })
        .catch(() => {});
    }

    setError(null);
    const currentPath = typeof window !== 'undefined' ? window.location.pathname : '';
    const prioritizeAuthors = /\/authors(?:\/|$)/.test(currentPath);
    const prioritizeNarrators = /\/narrators(?:\/|$)/.test(currentPath);

    let latestAuthors: AuthorSummary[] | null = null;
    let latestNarrators: NarratorSummary[] | null = null;
    const persistBrowseLists = () => {
      if (!latestAuthors || !latestNarrators) return;
      const authorsToSave = latestAuthors;
      const narratorsToSave = latestNarrators;
      const save = () => {
        if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) return;
        writeCachedBrowseLists(targetLibraryId, authorsToSave, narratorsToSave);
      };
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        window.requestIdleCallback(save, { timeout: 1500 });
      } else {
        setTimeout(save, 0);
      }
    };

    const startAuthorsFetch = () => {
      queryClient
        .fetchQuery({
          queryKey: queryKeys.authors.list(targetLibraryId),
          queryFn: ({ signal }) => browseApi.listAuthors(undefined, targetLibraryId, signal),
          staleTime: catalogStaleTime,
        })
        .then((authorsRes) => {
          if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) return;
          latestAuthors = authorsRes.items;
          setAuthorsList(authorsRes.items);
          persistBrowseLists();
        })
        .catch(() => {});
    };

    const startNarratorsFetch = () => {
      queryClient
        .fetchQuery({
          queryKey: queryKeys.narrators.list(targetLibraryId),
          queryFn: ({ signal }) => browseApi.listNarrators(undefined, targetLibraryId, signal),
          staleTime: catalogStaleTime,
        })
        .then((narratorsRes) => {
          if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) return;
          latestNarrators = narratorsRes.items;
          setNarratorsList(narratorsRes.items);
          persistBrowseLists();
        })
        .catch(() => {});
    };

    if (prioritizeAuthors) startAuthorsFetch();
    if (prioritizeNarrators) startNarratorsFetch();

    const allLibrariesBooksStaleTime = hasFullLibraryDataRef.current
      ? catalogStaleTime
      : DEFAULT_QUERY_STALE_TIME_MS;

    try {
      const [booksRes, seriesRes] = reuseAllLibrariesBooks
        ? await (async () => {
            const [allBooksRes, allSeriesRes] = await Promise.all([
              queryClient.fetchQuery({
                queryKey: queryKeys.books.list(null, !isAdmin),
                queryFn: ({ signal }) =>
                  booksApi.listAllBooks(isAdmin ? { includeOrgStatus: false } : undefined, signal),
                staleTime: allLibrariesBooksStaleTime,
              }),
              queryClient.fetchQuery({
                queryKey: queryKeys.series.list(null),
                queryFn: ({ signal }) => browseApi.listSeries(undefined, undefined, signal),
                staleTime: allLibrariesBooksStaleTime,
              }),
            ]);
            const scopedBookItems = allBooksRes.items.filter(
              (b) => b.libraryId === targetLibraryId
            );
            const scopedBookIds = new Set(scopedBookItems.map((b) => b.id));
            const scopedBooks = { total: scopedBookItems.length, items: scopedBookItems };
            queryClient.setQueryData(queryKeys.books.list(targetLibraryId, !isAdmin), scopedBooks);

            const scopedSeriesItems = allSeriesRes.items
              .filter(
                (s) =>
                  s.trackedLibraryId === targetLibraryId ||
                  s.books.some((b) => scopedBookIds.has(b.id))
              )
              .map((s) => {
                const filteredBooks = s.books.filter((b) => scopedBookIds.has(b.id));
                if (filteredBooks.length === s.books.length) return s;
                let completedCount = 0;
                let totalDurationSec = 0;
                for (const b of filteredBooks) {
                  if (b.isFinished) completedCount++;
                  totalDurationSec += b.durationSec ?? 0;
                }
                return {
                  ...s,
                  books: filteredBooks,
                  bookCount: filteredBooks.length,
                  completedCount,
                  totalDurationSec,
                };
              });
            const scopedSeries = { items: scopedSeriesItems };
            queryClient.setQueryData(queryKeys.series.list(targetLibraryId), scopedSeries);
            return [scopedBooks, scopedSeries] as const;
          })()
        : await Promise.all([
            queryClient.fetchQuery({
              queryKey: queryKeys.books.list(targetLibraryId, !isAdmin),
              queryFn: ({ signal }) =>
                booksApi.listAllBooks(
                  {
                    libraryId: targetLibraryId,
                    ...(isAdmin ? { includeOrgStatus: false } : {}),
                  },
                  signal,
                  (firstPage) => {
                    if (
                      requestId !== loadAllRequestIdRef.current ||
                      controller.signal.aborted ||
                      hasFullLibraryDataRef.current
                    ) {
                      return;
                    }
                    setCatalogBooks((prev) =>
                      loadedLibraryIdRef.current === targetLibraryId
                        ? preserveBookOrgStatus(prev, firstPage.items)
                        : firstPage.items
                    );
                    loadedLibraryIdRef.current = targetLibraryId;
                    setLoadedLibraryId(targetLibraryId);
                    setLoading(false);
                    setStartupReady(true);
                  }
                ),
              staleTime: catalogStaleTime,
            }),
            queryClient.fetchQuery({
              queryKey: queryKeys.series.list(targetLibraryId),
              queryFn: ({ signal }) => browseApi.listSeries(undefined, targetLibraryId, signal),
              staleTime: catalogStaleTime,
            }),
          ]);
      if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) {
        return;
      }
      networkCompleted = true;
      hasOrgStatusRef.current = !isAdmin;
      orgStatusForceRefreshRef.current = isSameLibrarySwitch;
      const isSameLibraryReload = loadedLibraryIdRef.current === targetLibraryId;
      setCatalogBooks((prev) =>
        isSameLibraryReload ? preserveBookOrgStatus(prev, booksRes.items) : booksRes.items
      );
      // Reconcile progressOverrides rather than wiping unconditionally so in-flight playback
      // ticks or unsynced offline progress newer than the fetched snapshot are preserved.
      const fetchedProgressById = new Map(booksRes.items.map((b) => [b.id, b.progress]));
      setProgressOverrides((prev) => {
        if (Object.keys(prev).length === 0) return prev;
        let keptAny = false;
        const next: Record<string, Progress> = {};
        for (const [bookId, override] of Object.entries(prev)) {
          const fetched = fetchedProgressById.get(bookId);
          const overrideMs = Date.parse(override.clientUpdatedAt || override.serverUpdatedAt);
          const fetchedMs = fetched
            ? Date.parse(fetched.clientUpdatedAt || fetched.serverUpdatedAt)
            : Number.NaN;
          if (
            Number.isFinite(overrideMs) &&
            (!Number.isFinite(fetchedMs) || overrideMs > fetchedMs)
          ) {
            next[bookId] = override;
            keptAny = true;
          }
        }
        return keptAny ? next : {};
      });
      const hydratePendingProgress = (fetchedProgressById?: Map<string, Progress | null>) => {
        void import('../lib/offline-db')
          .then(({ listPendingProgress }) => listPendingProgress())
          .then((pending) => {
            if (
              pending.length === 0 ||
              requestId !== loadAllRequestIdRef.current ||
              controller.signal.aborted
            ) {
              return;
            }
            setProgressOverrides((prev) => {
              let changed = false;
              const next = { ...prev };
              for (const item of pending) {
                const fetched = fetchedProgressById?.get(item.bookId) ?? null;
                const pendingMs = Date.parse(item.updatedAt);
                const existing = prev[item.bookId] ?? fetched;
                const existingMs = existing
                  ? Date.parse(existing.clientUpdatedAt || existing.serverUpdatedAt)
                  : Number.NaN;
                if (
                  Number.isFinite(pendingMs) &&
                  (!Number.isFinite(existingMs) || pendingMs > existingMs)
                ) {
                  const computedOverall =
                    typeof item.overallPositionSec === 'number' &&
                    Number.isFinite(item.overallPositionSec)
                      ? item.overallPositionSec
                      : existing &&
                          existing.trackId === item.trackId &&
                          typeof existing.overallPositionSec === 'number' &&
                          Number.isFinite(existing.overallPositionSec)
                        ? Math.max(
                            0,
                            existing.overallPositionSec - existing.positionSec + item.positionSec
                          )
                        : item.positionSec;
                  next[item.bookId] = {
                    bookId: item.bookId,
                    trackId: item.trackId,
                    positionSec: item.positionSec,
                    overallPositionSec: computedOverall,
                    isFinished: item.isFinished,
                    finishedAt: item.isFinished ? item.updatedAt : null,
                    playbackRate: item.playbackRate,
                    clientUpdatedAt: item.updatedAt,
                    serverUpdatedAt: item.updatedAt,
                  };
                  changed = true;
                }
              }
              return changed ? next : prev;
            });
          })
          .catch(() => {});
      };
      hydratePendingProgress(fetchedProgressById);
      setBooksLoadRevision((r) => r + 1);
      const activeBookId = sseCallbacksRef.current.activePlayerBookId;
      if (activeBookId) {
        const activeSummary = booksRes.items.find((b) => b.id === activeBookId);
        if (activeSummary) {
          sseCallbacksRef.current.updateActiveBookMetadata(activeSummary, false);
        }
      }
      setSeriesList(seriesRes.items);
      loadedLibraryIdRef.current = targetLibraryId;
      setLoadedLibraryId(targetLibraryId);
      hasFullLibraryDataRef.current = true;
      setHasFullLibraryData(true);
      setLoading(false);
      setStartupReady(true);
      let latestTrackedBooks: TrackedBookSummary[] | undefined;
      const scheduleFullSnapshot = () => {
        if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) return;
        void writeCachedFullLibrarySnapshot(
          targetLibraryId,
          booksRes.items,
          seriesRes.items,
          latestTrackedBooks
        );
      };
      const scheduleSnapshot = () => {
        if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) return;
        writeCachedHomeSnapshot(targetLibraryId, booksRes.items, seriesRes.items);
        scheduleFullSnapshot();
      };
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        window.requestIdleCallback(scheduleSnapshot, { timeout: 1500 });
      } else {
        setTimeout(scheduleSnapshot, 0);
      }
      if (!hasServerSyncTimeRef.current) {
        lastSyncRef.current = new Date(Date.now() - 60_000).toISOString();
      }

      // Fetch secondary lists after critical books + series render to avoid HTTP/1.1 contention
      // (unless already started in parallel for an active /authors or /narrators route).
      if (!prioritizeAuthors) startAuthorsFetch();
      if (!prioritizeNarrators) startNarratorsFetch();

      (reuseAllLibrariesBooks
        ? queryClient
            .fetchQuery({
              queryKey: queryKeys.books.tracked(null),
              queryFn: ({ signal }) => browseApi.listTrackedBooks(undefined, signal),
              staleTime: allLibrariesBooksStaleTime,
            })
            .then((allTrackedRes) => {
              const items = allTrackedRes.items.filter(
                (t) => t.libraryId === targetLibraryId || t.libraryId === null
              );
              const scoped = { items };
              queryClient.setQueryData(queryKeys.books.tracked(targetLibraryId), scoped);
              return scoped;
            })
        : queryClient.fetchQuery({
            queryKey: queryKeys.books.tracked(targetLibraryId),
            queryFn: ({ signal }) => browseApi.listTrackedBooks(targetLibraryId, signal),
            staleTime: catalogStaleTime,
          })
      )
        .then((trackedRes) => {
          if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) return;
          latestTrackedBooks = trackedRes.items;
          setTrackedBooks(trackedRes.items);
          if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
            window.requestIdleCallback(scheduleFullSnapshot, { timeout: 1500 });
          } else {
            setTimeout(scheduleFullSnapshot, 0);
          }
        })
        .catch(() => {});

      if (isAdmin) {
        queryClient
          .fetchQuery({
            queryKey: queryKeys.books.missing(targetLibraryId),
            queryFn: ({ signal }) => scansApi.listMissingBooks(targetLibraryId, signal),
            staleTime: catalogStaleTime,
          })
          .then((missingRes) => {
            if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) return;
            setMissingBooks(missingRes.items);
            setOrphanedMissingTracks(missingRes.orphanedTracksCount);
            setBooksWithMissingTracks(missingRes.booksWithMissingTracks ?? []);
          })
          .catch(() => {});
      } else {
        setMissingBooks([]);
        setOrphanedMissingTracks(0);
        setBooksWithMissingTracks([]);
      }
    } catch (err) {
      if (
        requestId !== loadAllRequestIdRef.current ||
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      if (idbSnapshotPromise) {
        await idbSnapshotPromise;
        if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) {
          return;
        }
      }
      // Also hydrate queued offline playback progress on offline fallback
      void import('../lib/offline-db')
        .then(({ listPendingProgress }) => listPendingProgress())
        .then((pending) => {
          if (
            pending.length === 0 ||
            requestId !== loadAllRequestIdRef.current ||
            controller.signal.aborted
          ) {
            return;
          }
          setProgressOverrides((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const item of pending) {
              const pendingMs = Date.parse(item.updatedAt);
              const existing = prev[item.bookId];
              const existingMs = existing
                ? Date.parse(existing.clientUpdatedAt || existing.serverUpdatedAt)
                : Number.NaN;
              if (
                Number.isFinite(pendingMs) &&
                (!Number.isFinite(existingMs) || pendingMs > existingMs)
              ) {
                const computedOverall =
                  typeof item.overallPositionSec === 'number' &&
                  Number.isFinite(item.overallPositionSec)
                    ? item.overallPositionSec
                    : existing &&
                        existing.trackId === item.trackId &&
                        typeof existing.overallPositionSec === 'number' &&
                        Number.isFinite(existing.overallPositionSec)
                      ? Math.max(
                          0,
                          existing.overallPositionSec - existing.positionSec + item.positionSec
                        )
                      : item.positionSec;
                next[item.bookId] = {
                  bookId: item.bookId,
                  trackId: item.trackId,
                  positionSec: item.positionSec,
                  overallPositionSec: computedOverall,
                  isFinished: item.isFinished,
                  finishedAt: item.isFinished ? item.updatedAt : null,
                  playbackRate: item.playbackRate,
                  clientUpdatedAt: item.updatedAt,
                  serverUpdatedAt: item.updatedAt,
                };
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        })
        .catch(() => {});
      const errMessage = err instanceof ApiError ? err.message : 'Failed to load library';
      if (!hasFullLibraryDataRef.current) {
        fullLibraryLoadErrorRef.current = errMessage;
      }
      const currentSection = extractLibrarySection(pathnameRef.current);
      const isHomeView = currentSection === 'home' || pathnameRef.current === '/';
      const hasSectionCache =
        (currentSection === 'authors' && seededBrowseAuthors) ||
        (currentSection === 'narrators' && seededBrowseNarrators);
      const needsFullLibraryData = !isHomeView && !hasSectionCache;
      if (
        loadedLibraryIdRef.current !== targetLibraryId ||
        (needsFullLibraryData && !hasFullLibraryDataRef.current)
      ) {
        setError(errMessage);
      }
    } finally {
      if (requestId === loadAllRequestIdRef.current) {
        if (loadAllAbortRef.current === controller) {
          loadAllAbortRef.current = null;
        }
        if (inFlightLibraryIdRef.current === targetLibraryId) {
          inFlightLibraryIdRef.current = null;
        }
        setLoading(false);
        setStartupReady(true);
      }
    }
  }, [activeLibraryId, isAdmin, queryClient, shouldWaitForLibraries]);

  loadAllRef.current = loadAll;

  useEffect(() => {
    void loadAll();
    return () => {
      loadAllAbortRef.current?.abort();
    };
  }, [loadAll]);

  // If offline loadAll succeeded partially (cached Home/Authors/Narrators) and the user
  // later navigates to a route requiring full library data, surface the deferred error
  // instead of hanging on computeIsWorkspaceLoading forever.
  useEffect(() => {
    if (loading || hasFullLibraryData || !activeLibraryId || !fullLibraryLoadErrorRef.current) {
      return;
    }
    const section = extractLibrarySection(pathname);
    const isHomeView = section === 'home' || pathname === '/';
    if (isHomeView) return;
    if (section === 'authors' && authorsListRef.current.length > 0) return;
    if (section === 'narrators' && narratorsListRef.current.length > 0) return;
    if (section !== null) {
      setError(fullLibraryLoadErrorRef.current);
    }
  }, [activeLibraryId, hasFullLibraryData, loading, pathname]);

  useAppRefresh(async () => {
    invalidateCatalogQueries({ includeLibraries: true });
    bridgeRef.current.refreshInboxCount({ force: true });
    await Promise.allSettled([loadLibrariesRef.current(), loadAllRef.current()]);
  });

  useEffect(() => {
    if (
      isHomeRoute ||
      !isAdmin ||
      !startupReady ||
      !activeLibraryId ||
      loadedLibraryId !== activeLibraryId ||
      hasOrgStatusRef.current
    ) {
      return;
    }
    const controller = new AbortController();
    const targetLibId = activeLibraryId;
    const orgStatusStaleTime = orgStatusForceRefreshRef.current ? 0 : DEFAULT_QUERY_STALE_TIME_MS;
    const reuseAllLibrariesOrgStatus =
      isBooksBrowsePathname(pathname) &&
      librariesRef.current.length > 1 &&
      readStoredLibraryAllLibraries();
    const orgStatusQueryKey = queryKeys.books.orgStatus(
      reuseAllLibrariesOrgStatus ? null : targetLibId
    );
    queryClient
      .fetchQuery({
        queryKey: orgStatusQueryKey,
        queryFn: ({ signal }) =>
          booksApi.getBooksOrgStatus(
            reuseAllLibrariesOrgStatus ? undefined : { libraryId: targetLibId },
            signal
          ),
        staleTime: orgStatusStaleTime,
      })
      .then(({ statuses }) => {
        if (controller.signal.aborted || loadedLibraryIdRef.current !== targetLibId) return;
        hasOrgStatusRef.current = true;
        orgStatusForceRefreshRef.current = false;
        let snapshotBooksToPersist: BookSummary[] | null = null;
        setCatalogBooks((prev) => {
          let changed = false;
          const next = prev.map((b) => {
            const nextStatus = statuses[b.id] ?? null;
            if (b.isOrganized === nextStatus) return b;
            changed = true;
            return { ...b, isOrganized: nextStatus };
          });
          if (changed) {
            snapshotBooksToPersist = next;
          }
          return changed ? next : prev;
        });
        if (snapshotBooksToPersist) {
          void writeCachedFullLibrarySnapshot(
            targetLibId,
            snapshotBooksToPersist,
            seriesListRef.current,
            trackedBooksRef.current
          );
        }
      })
      .catch(() => {});
    return () => {
      controller.abort();
      void queryClient.cancelQueries({ queryKey: orgStatusQueryKey });
    };
  }, [
    activeLibraryId,
    booksLoadRevision,
    isAdmin,
    isHomeRoute,
    loadedLibraryId,
    pathname,
    queryClient,
    startupReady,
  ]);

  const applyProgressUpdate = useCallback(
    (updated: Progress) => {
      const existingBook =
        catalogBooksRef.current.find((b) => b.id === updated.bookId) ??
        queryClient
          .getQueryData<{ items: BookSummary[] }>(queryKeys.books.list(null, !isAdmin))
          ?.items.find((b) => b.id === updated.bookId);
      setProgressOverrides((prev) => {
        const cur = prev[updated.bookId] ?? existingBook?.progress;
        if (
          cur &&
          cur.isFinished === updated.isFinished &&
          cur.finishedAt === updated.finishedAt &&
          cur.trackId === updated.trackId
        ) {
          const curPos = cur.overallPositionSec ?? cur.positionSec;
          const nextPos = updated.overallPositionSec ?? updated.positionSec;
          const crossedZero = curPos > 0 !== nextPos > 0;
          if (!crossedZero) {
            const dur = existingBook?.durationSec || 0;
            const samePct =
              dur <= 0 || Math.round((curPos / dur) * 100) === Math.round((nextPos / dur) * 100);
            if (samePct && Math.abs(nextPos - curPos) < 30) {
              return prev;
            }
          }
        }
        return { ...prev, [updated.bookId]: updated };
      });
    },
    [isAdmin, queryClient]
  );

  const { subscribeProgress, applyRemoteProgress } = player;

  useEffect(() => {
    return subscribeProgress(applyProgressUpdate);
  }, [applyProgressUpdate, subscribeProgress]);

  useEffect(() => {
    const onOfflineProgressSynced = (ev: Event) => {
      const items = (ev as CustomEvent<Progress[]>).detail;
      if (!Array.isArray(items)) return;
      for (const item of items) {
        applyProgressUpdate(item);
      }
    };
    window.addEventListener(OFFLINE_PROGRESS_SYNCED_EVENT, onOfflineProgressSynced);
    return () => {
      window.removeEventListener(OFFLINE_PROGRESS_SYNCED_EVENT, onOfflineProgressSynced);
    };
  }, [applyProgressUpdate]);

  const pullProgressDelta = useCallback(async () => {
    try {
      const res = await playerApi.getProgressDelta(lastSyncRef.current);
      hasServerSyncTimeRef.current = true;
      lastSyncRef.current = res.serverTime;
      if (res.items.length > 0) {
        let pendingByBookId = new Map<string, number>();
        try {
          const { listPendingProgress } = await import('../lib/offline-db');
          const pending = await listPendingProgress();
          pendingByBookId = new Map(
            pending.map((p) => [p.bookId, Date.parse(p.updatedAt)] as const)
          );
        } catch {
          // IndexedDB unavailable
        }
        const freshItems = res.items.filter((item) => {
          const pendingMs = pendingByBookId.get(item.bookId);
          if (pendingMs === undefined || !Number.isFinite(pendingMs)) return true;
          const remoteMs = Date.parse(item.clientUpdatedAt || item.serverUpdatedAt);
          return Number.isFinite(remoteMs) && remoteMs > pendingMs;
        });
        if (freshItems.length > 0) {
          setProgressOverrides((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const item of freshItems) {
              const prevOverride = prev[item.bookId];
              if (prevOverride) {
                const prevMs = Date.parse(
                  prevOverride.clientUpdatedAt || prevOverride.serverUpdatedAt
                );
                const nextMs = Date.parse(item.clientUpdatedAt || item.serverUpdatedAt);
                if (Number.isFinite(prevMs) && Number.isFinite(nextMs) && nextMs < prevMs) {
                  continue;
                }
              }
              next[item.bookId] = item;
              changed = true;
            }
            return changed ? next : prev;
          });
          for (const item of freshItems) {
            applyRemoteProgress(item);
          }
          invalidateProgressQueries(freshItems.map((item) => item.bookId));
        }
      }
    } catch {
      // ignore transient sync error
    }
  }, [applyRemoteProgress]);

  // Keep latest handlers in a ref so the SSE EventSource is opened ONCE and never
  // torn down when PlayerContext state (e.g. currentTime) ticks during playback.
  const sseCallbacksRef = useRef({
    sessionId,
    isAdmin,
    activeLibraryId,
    activePlayerBookId: player.book?.id ?? null,
    applyProgressUpdate,
    applyRemoteProgress: player.applyRemoteProgress,
    applyRemotePreferences: player.applyRemotePreferences,
    handleRemoteBookmarksUpdated: player.handleRemoteBookmarksUpdated,
    updateActiveBookMetadata: player.updateActiveBookMetadata,
    refreshActiveBookMetadata: player.refreshActiveBookMetadata,
    loadLibraries,
    loadAll,
    logout,
    refreshUser,
    pullProgressDelta,
  });
  sseCallbacksRef.current = {
    sessionId,
    isAdmin,
    activeLibraryId,
    activePlayerBookId: player.book?.id ?? null,
    applyProgressUpdate,
    applyRemoteProgress: player.applyRemoteProgress,
    applyRemotePreferences: player.applyRemotePreferences,
    handleRemoteBookmarksUpdated: player.handleRemoteBookmarksUpdated,
    updateActiveBookMetadata: player.updateActiveBookMetadata,
    refreshActiveBookMetadata: player.refreshActiveBookMetadata,
    loadLibraries,
    loadAll,
    logout,
    refreshUser,
    pullProgressDelta,
  };

  // Visibility-aware SSE live push subscription (connects after initial load to avoid cold-start contention)
  useEffect(() => {
    if (!startupReady) return;
    let libraryUpdateTimer: number | null = null;
    let pendingLibraryReloadAll = false;
    let pendingInvalidateBookId: string | null | undefined = undefined;
    let pendingInvalidateIncludeLibraries = false;

    const scheduleCoalescedLibraryReload = (
      reloadActiveLibrary: boolean,
      invalidateOpts?: { bookId?: string | null; includeLibraries?: boolean }
    ) => {
      if (reloadActiveLibrary) {
        pendingLibraryReloadAll = true;
      }
      if (invalidateOpts?.includeLibraries) {
        pendingInvalidateIncludeLibraries = true;
      }
      if (invalidateOpts?.bookId && pendingInvalidateBookId === undefined) {
        pendingInvalidateBookId = invalidateOpts.bookId;
      } else if (invalidateOpts?.bookId !== pendingInvalidateBookId) {
        pendingInvalidateBookId = null;
      }
      if (libraryUpdateTimer !== null) return;
      libraryUpdateTimer = window.setTimeout(() => {
        libraryUpdateTimer = null;
        const shouldReloadActive = pendingLibraryReloadAll;
        const bookIdToInvalidate = pendingInvalidateBookId ?? undefined;
        const includeLibs = pendingInvalidateIncludeLibraries;
        pendingLibraryReloadAll = false;
        pendingInvalidateBookId = undefined;
        pendingInvalidateIncludeLibraries = false;
        invalidateCatalogQueries({
          bookId: bookIdToInvalidate,
          includeLibraries: includeLibs,
        });
        void sseCallbacksRef.current.loadLibraries();
        if (shouldReloadActive) {
          void sseCallbacksRef.current.loadAll();
          setRefreshKey((k) => k + 1);
        }
      }, 350);
    };

    const unsubscribe = subscribeServerEvents({
      onConnectionChange: setLiveConnected,
      onReconnect: (info) => {
        // Lightweight catch-up always runs (delta progress + active jobs)
        void sseCallbacksRef.current.pullProgressDelta();
        bridgeRef.current.refreshRunningEmbedJobs();
        bridgeRef.current.syncServerBatchJobs();
        bridgeRef.current.refreshRunningScans();
        if (info?.briefSameBoot) {
          // Reverse-proxy idle timeout (< 30s) against the same server boot: avoid wiping
          // caches and triggering a 10+ request full-catalog reload storm every 60-100s.
          return;
        }
        invalidateCatalogQueries({ includeLibraries: true });
        if (bridgeRef.current.hasScanningLibraries()) {
          void sseCallbacksRef.current.loadLibraries();
        }
        void sseCallbacksRef.current.loadAll();
        setRefreshKey((k) => k + 1);
        bridgeRef.current.refreshAndroidApk();
        bridgeRef.current.refreshWebVersion();
        bridgeRef.current.refreshInboxCount({ force: true });
        window.dispatchEvent(new CustomEvent(SCHEDULED_TASK_UPDATED_EVENT, { detail: {} }));
      },
      onProgress: (ev) => {
        const cb = sseCallbacksRef.current;
        if (cb.sessionId && ev.originSessionId === cb.sessionId) return;
        const incoming = ev.progress;
        const prevBook = catalogBooksRef.current.find((b) => b.id === incoming.bookId);
        const existingProgress =
          progressOverridesRef.current[incoming.bookId] ?? prevBook?.progress;
        const existingMs = existingProgress
          ? Date.parse(existingProgress.clientUpdatedAt || existingProgress.serverUpdatedAt)
          : Number.NaN;
        const incomingMs = Date.parse(incoming.clientUpdatedAt || incoming.serverUpdatedAt);
        if (Number.isFinite(existingMs) && Number.isFinite(incomingMs) && incomingMs < existingMs) {
          return;
        }
        const applyIncoming = () => {
          const prevFinished = Boolean(existingProgress?.isFinished);
          cb.applyProgressUpdate(incoming);
          cb.applyRemoteProgress(incoming);
          const finishedChanged = Boolean(incoming.isFinished) !== prevFinished;
          invalidateProgressQueries([incoming.bookId], {
            refetchType: finishedChanged ? 'active' : 'none',
            clearSessionCache: finishedChanged,
          });
          hasServerSyncTimeRef.current = true;
          lastSyncRef.current = incoming.serverUpdatedAt;
        };
        void import('../lib/offline-db')
          .then(({ listPendingProgress }) => listPendingProgress())
          .then((pending) => {
            const match = pending.find((p) => p.bookId === incoming.bookId);
            if (match) {
              const pendingMs = Date.parse(match.updatedAt);
              if (
                Number.isFinite(pendingMs) &&
                (!Number.isFinite(incomingMs) || incomingMs <= pendingMs)
              ) {
                return;
              }
            }
            applyIncoming();
          })
          .catch(() => {
            applyIncoming();
          });
      },
      onBookmarksUpdated: (ev) => {
        const cb = sseCallbacksRef.current;
        if (cb.sessionId && ev.originSessionId === cb.sessionId) return;
        removeSessionDetail(`book:${ev.bookId}`);
        void queryClient.invalidateQueries({
          queryKey: queryKeys.books.detailPrefix(ev.bookId),
        });
        void cb.handleRemoteBookmarksUpdated(ev.bookId);
      },
      onPreferencesUpdated: (ev) => {
        const cb = sseCallbacksRef.current;
        if (!isNativeAndroid() && cb.sessionId && ev.originSessionId === cb.sessionId) return;
        cb.applyRemotePreferences(ev.preferences);
        void queryClient.invalidateQueries({ queryKey: queryKeys.stats.preferences() });
      },
      onLibraryUpdated: (ev) => {
        if (ev.reason === 'cover_updated' && ev.bookId) {
          const updatedId = ev.bookId;
          setCoverVersions((prev) => ({
            ...prev,
            [updatedId]: (prev[updatedId] ?? 0) + 1,
          }));
          nativeNotifyBookMetadataUpdated(updatedId, true);
          void sseCallbacksRef.current.refreshActiveBookMetadata(updatedId, true);
        } else if (ev.reason === 'book_updated' || ev.reason === 'scan') {
          void sseCallbacksRef.current.refreshActiveBookMetadata(ev.bookId, false);
        }
        const affectsActiveLibrary = !(
          ev.libraryId &&
          sseCallbacksRef.current.activeLibraryId &&
          ev.libraryId !== sseCallbacksRef.current.activeLibraryId
        );
        scheduleCoalescedLibraryReload(affectsActiveLibrary, {
          bookId: ev.bookId,
          includeLibraries: ev.reason === 'libraries_changed' || ev.reason === 'scan',
        });
      },
      onScanProgress: (progress) => {
        bridgeRef.current.handleScanProgressEvent(progress);
      },
      onScanBooks: (ev) => {
        if (ev.books.length === 0) return;
        // Mark catalog queries stale without triggering active full-catalog refetch storms
        // on every incremental scan batch; patch mounted list caches in place instead.
        invalidateCatalogQueries({ refetchType: 'none' });
        const mergeBooksList = (prev: BookSummary[]): BookSummary[] => {
          const indexById = new Map<string, number>();
          for (let i = 0; i < prev.length; i++) {
            indexById.set(prev[i]!.id, i);
          }
          const next = [...prev];
          for (const incoming of ev.books) {
            const existingIdx = indexById.get(incoming.id);
            if (existingIdx !== undefined) {
              const existing = next[existingIdx]!;
              next[existingIdx] = {
                ...incoming,
                progress: existing.progress,
                isOrganized: incoming.isOrganized ?? existing.isOrganized,
              };
            } else {
              indexById.set(incoming.id, next.length);
              next.push(incoming);
            }
          }
          return next;
        };
        const currentIsAdmin = sseCallbacksRef.current.isAdmin;
        for (const libKey of [null, ev.libraryId] as const) {
          queryClient.setQueryData<{ total: number; items: BookSummary[] }>(
            queryKeys.books.list(libKey, !currentIsAdmin),
            (old) => {
              if (!old) return old;
              const merged = mergeBooksList(old.items);
              return { total: merged.length, items: merged };
            }
          );
        }

        if (ev.libraryId === sseCallbacksRef.current.activeLibraryId) {
          setCatalogBooks(mergeBooksList);
        }

        if (ev.coverRefreshedIds.length > 0) {
          setCoverVersions((prev) => {
            const next = { ...prev };
            for (const id of ev.coverRefreshedIds) {
              next[id] = (next[id] ?? 0) + 1;
            }
            return next;
          });
        }

        if (ev.booksAddedDelta > 0) {
          setLibraries((prev) =>
            prev.map((lib) =>
              lib.id === ev.libraryId
                ? { ...lib, bookCount: lib.bookCount + ev.booksAddedDelta }
                : lib
            )
          );
        }
      },
      onEmbedProgress: (job) => {
        bridgeRef.current.upsertEmbedJob(job);
      },
      onBatchProgress: (job) => {
        bridgeRef.current.handleBatchProgressEvent(job);
      },
      onBatchJobsDismissed: (ev) => {
        bridgeRef.current.handleBatchJobsDismissedEvent(ev.jobIds);
      },
      onAndroidApkUpdated: (info) => {
        bridgeRef.current.applyAndroidApkUpdate(info);
      },
      onUserUpdated: (ev) => {
        const cb = sseCallbacksRef.current;
        if (!ev.isActive) {
          void cb.logout();
          return;
        }
        invalidateCatalogQueries({ includeLibraries: true });
        void queryClient.invalidateQueries({ queryKey: queryKeys.admin.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.inbox.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.history.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.settings.all });
        void cb.refreshUser();
        void cb.loadLibraries();
        void cb.loadAll();
        setRefreshKey((k) => k + 1);
      },
    });
    return () => {
      if (libraryUpdateTimer !== null) {
        window.clearTimeout(libraryUpdateTimer);
        libraryUpdateTimer = null;
      }
      unsubscribe();
    };
  }, [bridgeRef, startupReady]);

  const getActiveLibraryId = useCallback(() => sseCallbacksRef.current.activeLibraryId, []);
  const reloadActiveLibrary = useCallback(() => sseCallbacksRef.current.loadAll(), []);

  return {
    libraries,
    setLibraries,
    invalidatePendingLibrariesLoad,
    librariesLoaded,
    storedLibraryId,
    activeLibraryId,
    activeLibrary,
    paths,
    persistActiveLibraryId,
    books,
    catalogBooks,
    progressOverrides,
    setBooks: setCatalogBooks,
    seriesList,
    authorsList,
    setAuthorsList,
    narratorsList,
    setNarratorsList,
    trackedBooks,
    setTrackedBooks,
    missingBooks,
    orphanedMissingTracks,
    booksWithMissingTracks,
    loadedLibraryId,
    hasFullLibraryData,
    startupReady,
    loading,
    error,
    liveConnected,
    liveConnectedRef,
    refreshKey,
    bumpRefreshKey,
    coverVersions,
    setCoverVersions,
    loadLibraries,
    loadLibrariesRef,
    loadAll,
    loadAllRef,
    applyProgressUpdate,
    pullProgressDelta,
    getActiveLibraryId,
    reloadActiveLibrary,
  };
}
