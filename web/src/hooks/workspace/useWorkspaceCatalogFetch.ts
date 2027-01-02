import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PlayerStateContextValue } from '../../context/PlayerContext';
import { booksApi } from '../../lib/api/books';
import { browseApi } from '../../lib/api/browse';
import { ApiError } from '../../lib/api/client';
import { scansApi } from '../../lib/api/scans';
import { scheduleCoverPreload } from '../../lib/cover-preload';
import { buildCoverUrl, buildSeriesCollageUrl } from '../../lib/cover-url';
import {
  readCachedBrowseLists,
  readCachedHomeSnapshot,
  writeCachedBrowseLists,
  writeCachedHomeSnapshot,
} from '../../lib/home-cache';
import {
  extractLibrarySection,
  isBooksBrowsePathname,
  readStoredLibraryAllLibraries,
} from '../../lib/library-routes';
import {
  readCachedFullLibrarySnapshot,
  writeCachedFullLibrarySnapshot,
} from '../../lib/library-snapshot-idb';
import { DEFAULT_QUERY_STALE_TIME_MS, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { schedulePrimaryRoutePreload } from '../../lib/route-preload';
import type {
  AuthorSummary,
  BookSummary,
  BookWithMissingTracks,
  LibrarySummary,
  MissingBookSummary,
  NarratorSummary,
  Progress,
  SeriesSummary,
  TrackedBookSummary,
} from '../../types/api';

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

function hydratePendingProgressOverrides(
  setProgressOverrides: Dispatch<SetStateAction<Record<string, Progress>>>,
  shouldApply: () => boolean,
  fetchedProgressById?: Map<string, Progress | null | undefined>
): void {
  void import('../../lib/offline-db')
    .then(({ listPendingProgress }) => listPendingProgress())
    .then((pending) => {
      if (pending.length === 0 || !shouldApply()) {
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
}

interface ActivePlayerMetadataRef {
  activePlayerBookId: string | null;
  updateActiveBookMetadata: PlayerStateContextValue['updateActiveBookMetadata'];
}

interface UseWorkspaceCatalogFetchOptions {
  isAdmin: boolean;
  pathname: string;
  pathnameRef: MutableRefObject<string>;
  librariesRef: MutableRefObject<LibrarySummary[]>;
  librariesVerifiedRef: MutableRefObject<boolean>;
  activeLibraryId: string | null;
  initialTargetLibraryId: string | null;
  shouldWaitForLibraries: boolean;
  coverVersions: Record<string, number>;
  setError: Dispatch<SetStateAction<string | null>>;
  lastSyncRef: MutableRefObject<string>;
  hasServerSyncTimeRef: MutableRefObject<boolean>;
  activePlayerMetadataRef: MutableRefObject<ActivePlayerMetadataRef>;
}

export function useWorkspaceCatalogFetch({
  isAdmin,
  pathname,
  pathnameRef,
  librariesRef,
  librariesVerifiedRef,
  activeLibraryId,
  initialTargetLibraryId,
  shouldWaitForLibraries,
  coverVersions,
  setError,
  lastSyncRef,
  hasServerSyncTimeRef,
  activePlayerMetadataRef,
}: UseWorkspaceCatalogFetchOptions) {
  const queryClient = useAppQueryClient();
  const fullLibraryLoadErrorRef = useRef<string | null>(null);
  const inFlightLibraryIdRef = useRef<string | null>(null);
  const trackedBooksRef = useRef<TrackedBookSummary[]>([]);

  const [initialHomeSnapshot] = useState(() => readCachedHomeSnapshot(initialTargetLibraryId));
  const [initialBrowseLists] = useState(() => {
    const isBrowseRoute = pathname.includes('/authors') || pathname.includes('/narrators');
    return isBrowseRoute ? readCachedBrowseLists(initialTargetLibraryId) : null;
  });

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
  const [booksLoadRevision, setBooksLoadRevision] = useState(0);

  const loadedLibraryIdRef = useRef<string | null>(
    initialHomeSnapshot?.libraryId ??
      (initialBrowseHasActiveSection ? initialTargetLibraryId : null)
  );
  const hasFullLibraryDataRef = useRef<boolean>(initialHomeSnapshot?.isFullLibrary ?? false);
  const loadAllRequestIdRef = useRef(0);
  const loadAllAbortRef = useRef<AbortController | null>(null);
  const hasOrgStatusRef = useRef(false);
  const orgStatusForceRefreshRef = useRef(false);
  const loadAllRef = useRef<() => Promise<void>>(async () => {});

  const isHomeRoute = extractLibrarySection(pathname) === 'home' || pathname === '/';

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
    if (startupReady) return;
    const timer = window.setTimeout(() => setStartupReady(true), 2000);
    return () => window.clearTimeout(timer);
  }, [startupReady]);

  useEffect(() => {
    if (!startupReady) return;
    return schedulePrimaryRoutePreload();
  }, [startupReady]);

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
    const isCurrentRequest = () =>
      requestId === loadAllRequestIdRef.current && !controller.signal.aborted;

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
      if (!isCurrentRequest()) {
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
      hydratePendingProgressOverrides(setProgressOverrides, isCurrentRequest, fetchedProgressById);
      setBooksLoadRevision((r) => r + 1);
      const activeBookId = activePlayerMetadataRef.current.activePlayerBookId;
      if (activeBookId) {
        const activeSummary = booksRes.items.find((b) => b.id === activeBookId);
        if (activeSummary) {
          activePlayerMetadataRef.current.updateActiveBookMetadata(activeSummary, false);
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
        if (!isCurrentRequest()) return;
        void writeCachedFullLibrarySnapshot(
          targetLibraryId,
          booksRes.items,
          seriesRes.items,
          latestTrackedBooks
        );
      };
      const scheduleSnapshot = () => {
        if (!isCurrentRequest()) return;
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
          if (!isCurrentRequest()) return;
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
            if (!isCurrentRequest()) return;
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
      if (!isCurrentRequest() || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      if (idbSnapshotPromise) {
        await idbSnapshotPromise;
        if (!isCurrentRequest()) {
          return;
        }
      }
      // Also hydrate queued offline playback progress on offline fallback
      hydratePendingProgressOverrides(setProgressOverrides, isCurrentRequest);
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
  }, [
    activeLibraryId,
    activePlayerMetadataRef,
    hasServerSyncTimeRef,
    isAdmin,
    lastSyncRef,
    librariesRef,
    librariesVerifiedRef,
    pathnameRef,
    queryClient,
    setError,
    shouldWaitForLibraries,
  ]);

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
  }, [activeLibraryId, hasFullLibraryData, loading, pathname, setError]);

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
    librariesRef,
    loadedLibraryId,
    pathname,
    queryClient,
    startupReady,
  ]);

  return {
    books,
    catalogBooks,
    catalogBooksRef,
    setCatalogBooks,
    progressOverrides,
    progressOverridesRef,
    setProgressOverrides,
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
    loadAll,
    loadAllRef,
  };
}
