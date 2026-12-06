import { CloudOff } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ScanModeModal } from './components/admin/ScanModeModal';
import type { OrganizeTarget } from './components/batch/OrganizeFilesModal';
import { AppHeader } from './components/layout/AppHeader';
import { NativePullToRefresh } from './components/layout/NativePullToRefresh';
import { PageLoadingPlaceholder, TopLoadingBar } from './components/layout/PageLoadingBar';
import { PageTransition } from './components/layout/PageTransition';
import { ScrollToTop } from './components/layout/ScrollToTop';
import { Sidebar } from './components/layout/Sidebar';
import {
  type AddAccountState,
  type EmbedSeriesTarget,
  type ImportFileMetadataTarget,
  type LibraryFormState,
  type PendingRemoveAccount,
  type QuickMatchTarget,
  WorkspaceModals,
} from './components/layout/WorkspaceModals';
import { WorkspaceRoutes } from './components/layout/WorkspaceRoutes';
import { SeriesDownloadModal } from './components/library/SeriesDownloadModal';
import { PlayerBar } from './components/player/PlayerBar';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DownloadsProvider, useDownloads } from './context/DownloadsContext';
import { PlayerProvider, usePlayerState } from './context/PlayerContext';
import { ApiError, api } from './lib/api';
import { clearApiRouteCache } from './lib/api/route-cache';
import { compareAppVersions, WEB_APP_VERSION } from './lib/app-version';
import { scheduleCoverPreload } from './lib/cover-preload';
import { buildCoverUrl, buildSeriesCollageUrl } from './lib/cover-url';
import { clearDetailCache } from './lib/detail-cache';
import { buildDownloadToastSummary, syncTrackedDownloadIds } from './lib/download-toast';
import {
  requestServerEventsReconnect,
  SCHEDULED_TASK_UPDATED_EVENT,
  subscribeServerEvents,
} from './lib/events';
import {
  clearHomeCaches,
  readCachedBrowseLists,
  readCachedHomeSnapshot,
  writeCachedBrowseLists,
  writeCachedHomeSnapshot,
} from './lib/home-cache';
import {
  clearCachedLibraries,
  readCachedLibraries,
  writeCachedLibraries,
} from './lib/library-cache';
import {
  extractLibraryIdFromPath,
  extractLibrarySection,
  libraryPaths,
} from './lib/library-routes';
import {
  addNativeAccountForCurrentServer,
  getNativeAppVersion,
  getNativeCurrentServerAccounts,
  isNativeAndroid,
  nativeNotifyBookMetadataUpdated,
  openNativeServerSettings,
  removeNativeServerProfile,
  switchNativeServerProfile,
} from './lib/native-bridge';
import { canUserDownload } from './lib/permissions';
import { clearCachedPlayerStandby } from './lib/player-standby-cache';
import { createMemoizedLoader, schedulePrimaryRoutePreload } from './lib/route-preload';
import { summarizeSeriesDownloads } from './lib/series-downloads';
import {
  isBatchJobRunning,
  isEmbedRunning,
  isScanRunning,
  isServerBackedBatchJob,
  mergeBatchJobUpdate,
} from './lib/toast-stack';
import { useBatchActions } from './lib/useBatchActions';
import { useBookSelection } from './lib/useBookSelection';
import { useElementHeightVar } from './lib/useElementHeightVar';
import { useInboxUpload } from './lib/useInboxUpload';
import { useScanActions } from './lib/useScanActions';
import { HomePage } from './pages/HomePage';

const loadAuthScreen = createMemoizedLoader(() => import('./components/auth/AuthScreen'));
const loadBatchJobToast = createMemoizedLoader(() => import('./components/batch/BatchJobToast'));

const AuthScreen = lazy(() => loadAuthScreen().then((m) => ({ default: m.AuthScreen })));
const BatchJobToast = lazy(() => loadBatchJobToast().then((m) => ({ default: m.BatchJobToast })));

import type { SelectionBatchActions } from './components/batch/SelectionManageMenu';
import type {
  AndroidApkInfo,
  AuthorSummary,
  BatchJob,
  BookSummary,
  EmbedJob,
  LibrarySummary,
  MissingBookSummary,
  NarratorSummary,
  Progress,
  ScanChangedBook,
  ScanProgress,
  SeriesSummary,
} from './types/api';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'audiobook_sidebar_collapsed';
const ACTIVE_LIBRARY_STORAGE_KEY = 'audiobook_active_library_id';

function LibraryWorkspace() {
  const { user, sessionId, logout, refreshUser, savedAccounts, switchAccount, removeSavedAccount } =
    useAuth();
  const player = usePlayerState();
  const downloads = useDownloads();
  const isAdmin = user?.role === 'admin';
  const canDownload = canUserDownload(user);
  const location = useLocation();
  const navigate = useNavigate();
  const topBarRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  useElementHeightVar(topBarRef, '--app-header-height', undefined, '65px');

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(sidebarCollapsed));
    } catch {
      // ignore storage errors
    }
  }, [sidebarCollapsed]);

  // Libraries state (URL /library/:libraryId takes precedence over localStorage for bookmarkability)
  const [libraries, setLibraries] = useState<LibrarySummary[]>(() => readCachedLibraries());
  const [librariesLoaded, setLibrariesLoaded] = useState(false);
  const [storedLibraryId, setStoredLibraryId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_LIBRARY_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [scanningLibraryIds, setScanningLibraryIds] = useState<Set<string>>(() => new Set());
  const [libraryFormState, setLibraryFormState] = useState<LibraryFormState>({
    open: false,
    library: null,
  });

  const urlLibraryId = extractLibraryIdFromPath(location.pathname);

  const [initialHomeSnapshot] = useState(() =>
    readCachedHomeSnapshot(urlLibraryId ?? storedLibraryId ?? libraries[0]?.id ?? null)
  );
  const [initialBrowseLists] = useState(() =>
    readCachedBrowseLists(urlLibraryId ?? storedLibraryId ?? libraries[0]?.id ?? null)
  );

  const activeLibraryId = useMemo(() => {
    if (!librariesLoaded) {
      return urlLibraryId ?? storedLibraryId ?? libraries[0]?.id ?? null;
    }
    if (urlLibraryId && libraries.some((l) => l.id === urlLibraryId)) {
      return urlLibraryId;
    }
    if (storedLibraryId && libraries.some((l) => l.id === storedLibraryId)) {
      return storedLibraryId;
    }
    return libraries[0]?.id ?? null;
  }, [libraries, librariesLoaded, storedLibraryId, urlLibraryId]);

  const activeLibrary = useMemo(
    () => libraries.find((l) => l.id === activeLibraryId) ?? null,
    [libraries, activeLibraryId]
  );

  const paths = useMemo(() => libraryPaths(activeLibraryId), [activeLibraryId]);

  // Library data (scoped to activeLibraryId)
  const [books, setBooks] = useState<BookSummary[]>(() => initialHomeSnapshot?.books ?? []);
  const [seriesList, setSeriesList] = useState<SeriesSummary[]>(
    () => initialHomeSnapshot?.seriesList ?? []
  );
  const [authorsList, setAuthorsList] = useState<AuthorSummary[]>(
    () => initialBrowseLists?.authors ?? []
  );
  const [narratorsList, setNarratorsList] = useState<NarratorSummary[]>(
    () => initialBrowseLists?.narrators ?? []
  );
  const [missingBooks, setMissingBooks] = useState<MissingBookSummary[]>([]);
  const [orphanedMissingTracks, setOrphanedMissingTracks] = useState(0);
  const [loadedLibraryId, setLoadedLibraryId] = useState<string | null>(
    () => initialHomeSnapshot?.libraryId ?? null
  );
  const [hasFullLibraryData, setHasFullLibraryData] = useState<boolean>(
    () => initialHomeSnapshot?.isFullLibrary ?? false
  );
  const [startupReady, setStartupReady] = useState(false);
  const [loading, setLoading] = useState<boolean>(() => initialHomeSnapshot === null);
  const [error, setError] = useState<string | null>(null);
  const loadedLibraryIdRef = useRef<string | null>(initialHomeSnapshot?.libraryId ?? null);
  const loadLibrariesRequestIdRef = useRef(0);
  const loadAllRequestIdRef = useRef(0);
  const loadAllAbortRef = useRef<AbortController | null>(null);
  const hasOrgStatusRef = useRef(false);
  const isHomeRoute = extractLibrarySection(location.pathname) === 'home';
  const isHomeRouteRef = useRef(isHomeRoute);
  isHomeRouteRef.current = isHomeRoute;

  // Live sync & modals
  const [liveConnected, setLiveConnected] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [embedJobs, setEmbedJobs] = useState<Record<string, EmbedJob>>({});
  const [cancellingEmbedBookIds, setCancellingEmbedBookIds] = useState<Set<string>>(
    () => new Set()
  );
  const [dismissedEmbedJobIds, setDismissedEmbedJobIds] = useState<Set<string>>(() => new Set());
  const [batchJobs, setBatchJobs] = useState<BatchJob[]>([]);
  const [cancellingBatchJobIds, setCancellingBatchJobIds] = useState<Set<string>>(() => new Set());
  const [scanProgressList, setScanProgressList] = useState<ScanProgress[]>([]);
  const [scanModalLibrary, setScanModalLibrary] = useState<LibrarySummary | null>(null);
  const [cancellingScanRunIds, setCancellingScanRunIds] = useState<Set<string>>(() => new Set());
  const [directCancellingLibraryIds, setDirectCancellingLibraryIds] = useState<Set<string>>(
    () => new Set()
  );
  const [mobilePlayerDockSlot, setMobilePlayerDockSlot] = useState<HTMLDivElement | null>(null);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [pendingBatchProgressAction, setPendingBatchProgressAction] = useState<
    'mark-finished' | 'reset-progress' | null
  >(null);
  const [addAccountState, setAddAccountState] = useState<AddAccountState>({ open: false });
  const [removedNativeProfileIds, setRemovedNativeProfileIds] = useState<Set<string>>(
    () => new Set()
  );
  const [pendingRemoveAccount, setPendingRemoveAccount] = useState<PendingRemoveAccount | null>(
    null
  );
  const [androidApk, setAndroidApk] = useState<AndroidApkInfo | null>(null);
  const androidApkRequestIdRef = useRef(0);
  const lastAndroidApkFetchAtRef = useRef(0);
  const [latestWebVersion, setLatestWebVersion] = useState<string | null>(null);
  const webVersionRequestIdRef = useRef(0);
  const lastWebVersionFetchAtRef = useRef(0);
  const [inboxCount, setInboxCount] = useState(0);
  const inboxCountRequestIdRef = useRef(0);
  const inboxCountAbortRef = useRef<AbortController | null>(null);
  const inboxCountLastFetchAtRef = useRef(0);
  const refreshInboxCountRef = useRef<(options?: { force?: boolean }) => void>(() => {});
  const nativeAppVersion = getNativeAppVersion();
  const hasAndroidUpdate = Boolean(
    nativeAppVersion &&
      androidApk?.available &&
      androidApk.version &&
      compareAppVersions(androidApk.version, nativeAppVersion) > 0
  );
  const hasWebUpdate = Boolean(
    latestWebVersion && compareAppVersions(latestWebVersion, WEB_APP_VERSION) > 0
  );
  const hasAnyAppUpdate = hasAndroidUpdate || hasWebUpdate;

  const refreshWebVersion = useCallback((options?: { force?: boolean }) => {
    const now = Date.now();
    if (!options?.force && now - lastWebVersionFetchAtRef.current < 15_000) {
      return;
    }
    lastWebVersionFetchAtRef.current = now;
    const requestId = ++webVersionRequestIdRef.current;
    fetch('/changelog.json', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { web?: Array<{ version?: unknown }> } | null) => {
        if (webVersionRequestIdRef.current !== requestId) return;
        const latest = data?.web?.[0]?.version;
        if (typeof latest === 'string' && latest.trim()) {
          setLatestWebVersion(latest.trim());
        }
      })
      .catch(() => {
        if (webVersionRequestIdRef.current === requestId) {
          lastWebVersionFetchAtRef.current = 0;
        }
      });
  }, []);

  const refreshAndroidApk = useCallback(
    (options?: { force?: boolean }) => {
      if (!user) {
        androidApkRequestIdRef.current += 1;
        lastAndroidApkFetchAtRef.current = 0;
        setAndroidApk(null);
        return;
      }
      const now = Date.now();
      if (!options?.force && now - lastAndroidApkFetchAtRef.current < 5000) {
        return;
      }
      lastAndroidApkFetchAtRef.current = now;
      const requestId = ++androidApkRequestIdRef.current;
      api
        .androidApkInfo()
        .then((info) => {
          if (androidApkRequestIdRef.current === requestId) {
            setAndroidApk(info);
          }
        })
        .catch(() => {
          // Keep the previous known APK metadata on transient failures and allow retry.
          if (androidApkRequestIdRef.current === requestId) {
            lastAndroidApkFetchAtRef.current = 0;
          }
        });
    },
    [user]
  );

  const forceRefreshAndroidApk = useCallback(() => {
    refreshAndroidApk({ force: true });
  }, [refreshAndroidApk]);

  const refreshInboxCount = useCallback(
    (options?: { force?: boolean }) => {
      if (!isAdmin) {
        inboxCountRequestIdRef.current += 1;
        inboxCountAbortRef.current?.abort();
        inboxCountAbortRef.current = null;
        inboxCountLastFetchAtRef.current = 0;
        setInboxCount(0);
        return;
      }
      const now = Date.now();
      if (!options?.force && now - inboxCountLastFetchAtRef.current < 10_000) {
        return;
      }
      inboxCountLastFetchAtRef.current = now;
      inboxCountAbortRef.current?.abort();
      const controller = new AbortController();
      inboxCountAbortRef.current = controller;
      const requestId = ++inboxCountRequestIdRef.current;

      api
        .getInboxCount(controller.signal)
        .then((res) => {
          if (inboxCountRequestIdRef.current === requestId && !controller.signal.aborted) {
            setInboxCount(Math.max(0, res.count));
          }
        })
        .catch(() => {
          // Preserve last known inbox count when offline or on transient errors, and allow retry.
          if (inboxCountRequestIdRef.current === requestId && !controller.signal.aborted) {
            inboxCountLastFetchAtRef.current = 0;
          }
        })
        .finally(() => {
          if (inboxCountAbortRef.current === controller) {
            inboxCountAbortRef.current = null;
          }
        });
    },
    [isAdmin]
  );

  refreshInboxCountRef.current = refreshInboxCount;

  const handleInboxCountChanged = useCallback(
    (nextCount?: number) => {
      if (!isAdmin) return;
      if (typeof nextCount === 'number' && Number.isFinite(nextCount)) {
        inboxCountRequestIdRef.current += 1;
        inboxCountAbortRef.current?.abort();
        inboxCountAbortRef.current = null;
        inboxCountLastFetchAtRef.current = Date.now();
        setInboxCount(Math.max(0, Math.trunc(nextCount)));
        return;
      }
      refreshInboxCount({ force: true });
    },
    [isAdmin, refreshInboxCount]
  );

  useEffect(() => {
    if (!isAdmin) {
      refreshInboxCount({ force: true });
      return;
    }
    if (startupReady) {
      refreshInboxCount();
    }
    return () => {
      inboxCountAbortRef.current?.abort();
    };
  }, [isAdmin, refreshInboxCount, startupReady]);

  useEffect(() => {
    if (!isAdmin || !startupReady) return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshInboxCount();
      }
    };
    const handleOnline = () => {
      refreshInboxCount();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [isAdmin, refreshInboxCount, startupReady]);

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
    if (startupReady) {
      refreshWebVersion();
    }
  }, [refreshWebVersion, startupReady]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshWebVersion();
      }
    };
    const handleOnline = () => {
      refreshWebVersion();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [refreshWebVersion]);

  useEffect(() => {
    if (!user) {
      refreshAndroidApk({ force: true });
      return;
    }
    if (startupReady) {
      refreshAndroidApk();
    }
  }, [refreshAndroidApk, startupReady, user]);

  useEffect(() => {
    if (!user) return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshAndroidApk();
      }
    };
    const handleOnline = () => {
      refreshAndroidApk();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [refreshAndroidApk, user]);
  const [coverVersions, setCoverVersions] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!startupReady || (books.length === 0 && seriesList.length === 0)) return;
    const urls: Array<string | null> = [];
    for (const book of books.slice(0, 16)) {
      if (book.coverUrl) {
        urls.push(
          buildCoverUrl(book.coverUrl, { version: coverVersions[book.id] ?? 0, size: 'thumb' })
        );
      }
    }
    for (const entry of seriesList.slice(0, 12)) {
      if (entry.books.length >= 2) {
        urls.push(buildSeriesCollageUrl(entry.books, coverVersions, 'thumb'));
      } else if (entry.books[0]?.coverUrl) {
        const only = entry.books[0];
        urls.push(
          buildCoverUrl(only.coverUrl, { version: coverVersions[only.id] ?? 0, size: 'thumb' })
        );
      }
    }
    return scheduleCoverPreload(urls);
  }, [startupReady, books, seriesList, coverVersions]);
  const lastSyncRef = useRef<string>(new Date(Date.now() - 60_000).toISOString());
  const hasServerSyncTimeRef = useRef(false);
  const liveConnectedRef = useRef(false);
  const batchJobsRef = useRef<BatchJob[]>(batchJobs);
  const scanningLibraryIdsRef = useRef<Set<string>>(scanningLibraryIds);
  const scanProgressListRef = useRef<ScanProgress[]>(scanProgressList);
  const loadAllRef = useRef<() => Promise<void>>(async () => {});
  const loadLibrariesRef = useRef<() => Promise<void>>(async () => {});
  const lastBatchProgressSseAtRef = useRef(0);
  const lastScanProgressSseAtRef = useRef(0);
  const batchPollInFlightRef = useRef(false);
  const scanPollInFlightRef = useRef(false);
  const missingServerBatchJobPollsRef = useRef<Map<string, number>>(new Map());
  liveConnectedRef.current = liveConnected;
  batchJobsRef.current = batchJobs;
  scanningLibraryIdsRef.current = scanningLibraryIds;
  scanProgressListRef.current = scanProgressList;

  const hasMountedPageRef = useRef(false);

  // Multi-select & batch action modals
  const [showBatchEdit, setShowBatchEdit] = useState(false);
  const [showBatchDelete, setShowBatchDelete] = useState(false);
  const [singleDeleteBook, setSingleDeleteBook] = useState<BookSummary | null>(null);
  const [quickMatchTarget, setQuickMatchTarget] = useState<QuickMatchTarget | null>(null);
  const [seriesQuickMatchJobs, setSeriesQuickMatchJobs] = useState<Record<string, string>>({});
  const [bookQuickMatchJobs, setBookQuickMatchJobs] = useState<Record<string, string>>({});
  const [importFileMetadataTarget, setImportFileMetadataTarget] =
    useState<ImportFileMetadataTarget | null>(null);
  const [embedSeriesTarget, setEmbedSeriesTarget] = useState<EmbedSeriesTarget | null>(null);
  const [organizeTarget, setOrganizeTarget] = useState<OrganizeTarget | null>(null);

  const upsertBatchJob = useCallback((incoming: BatchJob) => {
    const isActive = (status: BatchJob['status']) =>
      status === 'running' || status === 'cancelling';
    const prevJob = batchJobsRef.current.find((j) => j.jobId === incoming.jobId);
    const transitionedToDone =
      prevJob !== undefined &&
      isActive(prevJob.status) &&
      !isActive(incoming.status) &&
      incoming.succeededCount > 0;
    const inboxJobFinished =
      (incoming.kind === 'import' || incoming.kind === 'inbox_scan') &&
      prevJob !== undefined &&
      isActive(prevJob.status) &&
      !isActive(incoming.status);

    setBatchJobs((prev) => {
      const existing = prev.find((j) => j.jobId === incoming.jobId);
      if (!existing) {
        return [incoming, ...prev];
      }
      const merged = mergeBatchJobUpdate(existing, incoming);
      if (merged === existing) {
        return prev;
      }
      return prev.map((j) => (j.jobId === incoming.jobId ? merged : j));
    });

    if (isActive(incoming.status)) {
      if (isServerBackedBatchJob(incoming.kind) && !liveConnectedRef.current) {
        requestServerEventsReconnect();
      }
    } else {
      missingServerBatchJobPollsRef.current.delete(incoming.jobId);
      setCancellingBatchJobIds((prev) => {
        if (!prev.has(incoming.jobId)) return prev;
        const next = new Set(prev);
        next.delete(incoming.jobId);
        return next;
      });
    }

    if (transitionedToDone && incoming.kind !== 'backup') {
      void loadAllRef.current();
      setRefreshKey((k) => k + 1);
    }
    if (inboxJobFinished) {
      refreshInboxCountRef.current({ force: true });
    }
  }, []);

  const refreshRunningBatchJobs = useCallback(() => {
    const activeTracked = batchJobsRef.current.filter(
      (j) => isBatchJobRunning(j.status) && isServerBackedBatchJob(j.kind)
    );
    if (activeTracked.length === 0) return;
    if (batchPollInFlightRef.current) return;
    batchPollInFlightRef.current = true;

    const trackedIds = new Set(batchJobsRef.current.map((j) => j.jobId));
    void api
      .listBatchJobs()
      .then((res) => {
        const returnedIds = new Set<string>();
        for (const job of res.items) {
          returnedIds.add(job.jobId);
          missingServerBatchJobPollsRef.current.delete(job.jobId);
          if (
            trackedIds.has(job.jobId) ||
            job.status === 'running' ||
            job.status === 'cancelling'
          ) {
            upsertBatchJob(job);
          }
        }
        const now = Date.now();
        for (const tracked of activeTracked) {
          if (returnedIds.has(tracked.jobId)) continue;
          const startedMs = Date.parse(tracked.startedAt);
          if (!Number.isFinite(startedMs) || now - startedMs < 5_000) continue;
          const misses = (missingServerBatchJobPollsRef.current.get(tracked.jobId) ?? 0) + 1;
          if (misses < 2) {
            missingServerBatchJobPollsRef.current.set(tracked.jobId, misses);
            continue;
          }
          missingServerBatchJobPollsRef.current.delete(tracked.jobId);
          upsertBatchJob({
            ...tracked,
            status: 'failed',
            currentBookId: null,
            currentBookTitle: null,
            finishedAt: new Date().toISOString(),
            error: 'Server restarted or lost track of this job before it finished',
          });
        }
      })
      .catch(() => {
        // ignore
      })
      .finally(() => {
        batchPollInFlightRef.current = false;
      });
  }, [upsertBatchJob]);

  const refreshRunningScans = useCallback(() => {
    if (!isAdmin) return;
    const activeScans = scanProgressListRef.current.filter((s) => isScanRunning(s.phase));
    if (activeScans.length === 0 && scanningLibraryIdsRef.current.size === 0) return;
    if (scanPollInFlightRef.current) return;
    scanPollInFlightRef.current = true;

    void api
      .getScanStatus()
      .then(async (status) => {
        const runningSet = new Set(status.runningLibraryIds);
        setScanningLibraryIds(runningSet);
        setDirectCancellingLibraryIds((prev) => {
          if (prev.size === 0) return prev;
          const next = new Set(Array.from(prev).filter((id) => runningSet.has(id)));
          return next.size === prev.size ? prev : next;
        });

        const staleScans = activeScans.filter((s) =>
          s.libraryId ? !runningSet.has(s.libraryId) : !status.isRunning
        );
        if (staleScans.length === 0) return;

        const updates = await Promise.all(
          staleScans.map(async (scan) => {
            try {
              const libStatus = await api.getScanStatus(scan.libraryId ?? undefined);
              const latest = libStatus.latestRun;
              if (latest && latest.id === scan.runId) {
                const phase: ScanProgress['phase'] =
                  latest.status === 'failed'
                    ? 'failed'
                    : latest.status === 'cancelled'
                      ? 'cancelled'
                      : 'completed';
                return {
                  runId: scan.runId,
                  patch: {
                    phase,
                    percent: phase === 'completed' ? 100 : scan.percent,
                    booksAdded: latest.booksAdded,
                    booksUpdated: latest.booksUpdated,
                    booksMissing: latest.booksMissing,
                    error: latest.error ?? undefined,
                  } as Partial<ScanProgress>,
                };
              }
            } catch {
              // ignore per-library fetch failure and fall back to completed
            }
            return {
              runId: scan.runId,
              patch: { phase: 'completed', percent: 100 } as Partial<ScanProgress>,
            };
          })
        );

        const patchByRunId = new Map(updates.map((u) => [u.runId, u.patch]));
        setScanProgressList((prev) =>
          prev.map((s) => {
            const patch = patchByRunId.get(s.runId);
            return patch && isScanRunning(s.phase) ? { ...s, ...patch } : s;
          })
        );
        setCancellingScanRunIds((prev) => {
          if (prev.size === 0) return prev;
          const next = new Set(prev);
          for (const runId of patchByRunId.keys()) {
            next.delete(runId);
          }
          return next.size === prev.size ? prev : next;
        });

        if (updates.some((u) => u.patch.phase === 'completed')) {
          void loadLibrariesRef.current();
          void loadAllRef.current();
          setRefreshKey((k) => k + 1);
        }
      })
      .catch(() => {
        // ignore
      })
      .finally(() => {
        scanPollInFlightRef.current = false;
      });
  }, [isAdmin]);

  const upsertEmbedJob = useCallback((incoming: EmbedJob) => {
    setEmbedJobs((prev) => {
      const existing = prev[incoming.bookId];
      if (existing && existing.jobId === incoming.jobId) {
        if (existing.status !== 'running' && incoming.status === 'running') {
          return prev;
        }
        if (
          existing.status === 'running' &&
          incoming.status === 'running' &&
          incoming.percent < existing.percent
        ) {
          return prev;
        }
      }
      return { ...prev, [incoming.bookId]: incoming };
    });
    if (incoming.status !== 'running') {
      setCancellingEmbedBookIds((prev) => {
        if (!prev.has(incoming.bookId)) return prev;
        const next = new Set(prev);
        next.delete(incoming.bookId);
        return next;
      });
    }
  }, []);

  const dismissEmbedJob = useCallback((jobId: string) => {
    setDismissedEmbedJobIds((prev) => {
      if (prev.has(jobId)) return prev;
      const next = new Set(prev);
      next.add(jobId);
      return next;
    });
  }, []);

  const runningEmbedBookIds = useMemo(
    () =>
      Object.values(embedJobs)
        .filter((job) => job.status === 'running')
        .map((job) => job.bookId)
        .sort(),
    [embedJobs]
  );
  const runningEmbedBookIdsKey = runningEmbedBookIds.join(',');
  const runningEmbedBookIdsRef = useRef<string[]>(runningEmbedBookIds);
  runningEmbedBookIdsRef.current = runningEmbedBookIds;

  const refreshRunningEmbedJobs = useCallback(() => {
    if (!isAdmin) return;
    const ids = runningEmbedBookIdsRef.current;
    if (ids.length === 0) return;
    for (const id of ids) {
      void api
        .getEmbedStatus(id)
        .then((res) => {
          if (res.job) upsertEmbedJob(res.job);
        })
        .catch(() => {
          // ignore
        });
    }
  }, [isAdmin, upsertEmbedJob]);

  const visibleStandaloneEmbeds = useMemo(
    () =>
      Object.values(embedJobs)
        .filter((job) => !job.batchJobId && !dismissedEmbedJobIds.has(job.jobId))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    [dismissedEmbedJobIds, embedJobs]
  );

  const [trackedDownloadIds, setTrackedDownloadIds] = useState<string[]>([]);

  useEffect(() => {
    setTrackedDownloadIds((prev) => syncTrackedDownloadIds(prev, downloads.items));
  }, [downloads.items]);

  const downloadToastSummary = useMemo(() => {
    if (trackedDownloadIds.length === 0) return null;
    const byId: Record<string, (typeof downloads.items)[number]> = {};
    for (const item of downloads.items) {
      byId[item.bookId] = item;
    }
    return buildDownloadToastSummary(trackedDownloadIds, byId);
  }, [trackedDownloadIds, downloads.items]);

  const {
    uploadToastSummary,
    handleStartInboxUpload,
    handleCancelInboxUpload,
    handleDismissInboxUpload,
  } = useInboxUpload({
    onInboxCountChanged: handleInboxCountChanged,
    onBatchJobStarted: upsertBatchJob,
  });

  // Report completed/failed/cancelled client-side download & upload toast outcomes to server history
  const prevDownloadRunningRef = useRef(false);
  useEffect(() => {
    const wasRunning = prevDownloadRunningRef.current;
    const isRunning = Boolean(downloadToastSummary?.isRunning);
    prevDownloadRunningRef.current = isRunning;
    if (wasRunning && !isRunning && downloadToastSummary && downloadToastSummary.totalCount > 0) {
      const firstItem = downloadToastSummary.items[0];
      const title =
        downloadToastSummary.totalCount === 1
          ? (firstItem?.title ?? 'Audiobook')
          : `${downloadToastSummary.totalCount} audiobooks`;
      const status = downloadToastSummary.hasFailures ? 'failed' : 'completed';
      api.reportClientActivity({
        kind: 'download',
        status,
        title,
        bookId: downloadToastSummary.totalCount === 1 ? (firstItem?.bookId ?? null) : null,
        transferredBytes: downloadToastSummary.bytesDownloaded,
        totalBytes: downloadToastSummary.totalBytes,
        itemCount: downloadToastSummary.totalCount,
        error: downloadToastSummary.failedItems[0]?.error ?? null,
      });
    }
  }, [downloadToastSummary]);

  const prevUploadRunningRef = useRef(false);
  useEffect(() => {
    const wasRunning = prevUploadRunningRef.current;
    const isRunning = Boolean(uploadToastSummary?.isRunning);
    prevUploadRunningRef.current = isRunning;
    if (
      wasRunning &&
      !isRunning &&
      uploadToastSummary &&
      (uploadToastSummary.hasFailures || uploadToastSummary.isCancelled)
    ) {
      const title =
        uploadToastSummary.totalCount === 1
          ? (uploadToastSummary.items[0]?.filename ?? 'Inbox upload')
          : `${uploadToastSummary.totalCount} files`;
      api.reportClientActivity({
        kind: 'upload',
        status: uploadToastSummary.isCancelled ? 'cancelled' : 'failed',
        title,
        transferredBytes: uploadToastSummary.bytesUploaded,
        totalBytes: uploadToastSummary.totalBytes,
        durationMs: Math.max(0, Date.now() - uploadToastSummary.startedAtMs),
        itemCount: uploadToastSummary.totalCount,
        error: uploadToastSummary.failedItems[0]?.error ?? null,
      });
    }
  }, [uploadToastSummary]);

  const handleDismissAllToasts = useCallback(() => {
    setBatchJobs((prev) => prev.filter((j) => isBatchJobRunning(j.status)));
    setScanProgressList((prev) => prev.filter((s) => isScanRunning(s.phase)));
    if (!downloadToastSummary?.isRunning) {
      setTrackedDownloadIds([]);
    }
    handleDismissInboxUpload();
    const finishedEmbedIds = visibleStandaloneEmbeds
      .filter((job) => !isEmbedRunning(job.status))
      .map((job) => job.jobId);
    if (finishedEmbedIds.length > 0) {
      setDismissedEmbedJobIds((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const id of finishedEmbedIds) {
          if (!next.has(id)) {
            next.add(id);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [downloadToastSummary?.isRunning, handleDismissInboxUpload, visibleStandaloneEmbeds]);

  const activeScanProgress = useMemo(() => {
    if (scanProgressList.length === 0) return null;
    if (!activeLibraryId) return scanProgressList[0] ?? null;
    return (
      scanProgressList.find((s) => s.libraryId === activeLibraryId || s.libraryId === null) ?? null
    );
  }, [activeLibraryId, scanProgressList]);

  const activeScanRunning =
    activeScanProgress !== null &&
    (activeScanProgress.phase === 'discovering' ||
      activeScanProgress.phase === 'scanning' ||
      activeScanProgress.phase === 'finalizing' ||
      activeScanProgress.phase === 'cancelling');

  const quickScanning =
    activeLibrary !== null &&
    (activeLibrary.isScanning || scanningLibraryIds.has(activeLibrary.id) || activeScanRunning);

  const cancellingLibraryIds = useMemo(() => {
    const next = new Set<string>(directCancellingLibraryIds);
    for (const scan of scanProgressList) {
      const isScanCancelling = scan.phase === 'cancelling' || cancellingScanRunIds.has(scan.runId);
      if (!isScanCancelling) continue;
      if (scan.libraryId) {
        next.add(scan.libraryId);
      } else {
        for (const lib of libraries) {
          next.add(lib.id);
        }
      }
    }
    return next;
  }, [cancellingScanRunIds, directCancellingLibraryIds, libraries, scanProgressList]);

  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [mobileSearchDismissed, setMobileSearchDismissed] = useState(false);
  const isSearchRoute =
    location.pathname === paths.search ||
    location.pathname === '/search' ||
    /^\/library\/[^/]+\/search$/.test(location.pathname);

  useEffect(() => {
    if (!isSearchRoute) {
      setMobileSearchDismissed(false);
    }
  }, [isSearchRoute]);

  const showMobileSearch = mobileSearchOpen || (isSearchRoute && !mobileSearchDismissed);

  useEffect(() => {
    if (player.playbackError && (!player.book || !player.currentTrack)) {
      player.clearPlaybackError();
    }
  }, [player.book, player.clearPlaybackError, player.currentTrack, player.playbackError]);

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

  // Keep localStorage synced whenever activeLibraryId changes (e.g. from bookmarked URL or back/forward)
  useEffect(() => {
    if (!librariesLoaded) return;
    if (activeLibraryId !== storedLibraryId) {
      persistActiveLibraryId(activeLibraryId);
    }
  }, [activeLibraryId, librariesLoaded, persistActiveLibraryId, storedLibraryId]);

  // Canonicalize invalid /library/:libraryId URLs (e.g. bookmark to a deleted library)
  useEffect(() => {
    if (!librariesLoaded) return;
    if (!activeLibraryId) {
      if (location.pathname.startsWith('/library/')) {
        navigate('/', { replace: true });
      }
      return;
    }
    if (urlLibraryId && !libraries.some((l) => l.id === urlLibraryId)) {
      navigate(libraryPaths(activeLibraryId).home, { replace: true, state: location.state });
    }
  }, [
    activeLibraryId,
    libraries,
    librariesLoaded,
    location.pathname,
    location.state,
    navigate,
    urlLibraryId,
  ]);

  const loadLibraries = useCallback(async () => {
    const requestId = ++loadLibrariesRequestIdRef.current;
    try {
      const res = await api.listLibraries();
      if (requestId !== loadLibrariesRequestIdRef.current) return;
      setLibraries(res.items);
      writeCachedLibraries(res.items);
    } catch (err) {
      if (requestId !== loadLibrariesRequestIdRef.current) return;
      setError(err instanceof ApiError ? err.message : 'Failed to load libraries');
    } finally {
      if (requestId === loadLibrariesRequestIdRef.current) {
        setLibrariesLoaded(true);
      }
    }
  }, []);

  loadLibrariesRef.current = loadLibraries;

  useEffect(() => {
    void loadLibraries();
  }, [loadLibraries]);

  const loadAll = useCallback(async () => {
    if (!librariesLoaded && !activeLibraryId) return;

    loadAllAbortRef.current?.abort();
    const requestId = ++loadAllRequestIdRef.current;

    if (!activeLibraryId) {
      loadAllAbortRef.current = null;
      loadedLibraryIdRef.current = null;
      setLoadedLibraryId(null);
      setHasFullLibraryData(false);
      setBooks([]);
      setSeriesList([]);
      setAuthorsList([]);
      setNarratorsList([]);
      setMissingBooks([]);
      setOrphanedMissingTracks(0);
      setError(null);
      setLoading(false);
      setStartupReady(true);
      return;
    }

    const targetLibraryId = activeLibraryId;
    const controller = new AbortController();
    loadAllAbortRef.current = controller;

    // Seed from cached snapshot when switching libraries, or clear stale data if uncached.
    // When reloading the already-loaded library, bypass the in-memory route cache so
    // post-mutation/scan reloads always revalidate against the server (ETag 304 when unchanged).
    if (loadedLibraryIdRef.current !== targetLibraryId) {
      const cached = readCachedHomeSnapshot(targetLibraryId);
      if (cached) {
        setBooks(cached.books);
        setSeriesList(cached.seriesList);
        loadedLibraryIdRef.current = cached.libraryId;
        setLoadedLibraryId(cached.libraryId);
        setHasFullLibraryData(cached.isFullLibrary);
      } else {
        setBooks([]);
        setSeriesList([]);
        setHasFullLibraryData(false);
      }
      const cachedBrowse = readCachedBrowseLists(targetLibraryId);
      setAuthorsList(cachedBrowse?.authors ?? []);
      setNarratorsList(cachedBrowse?.narrators ?? []);
      setMissingBooks([]);
      setOrphanedMissingTracks(0);
    } else {
      clearApiRouteCache();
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
      api
        .listAuthors(undefined, targetLibraryId, controller.signal)
        .then((authorsRes) => {
          if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) return;
          latestAuthors = authorsRes.items;
          setAuthorsList(authorsRes.items);
          persistBrowseLists();
        })
        .catch(() => {});
    };

    const startNarratorsFetch = () => {
      api
        .listNarrators(undefined, targetLibraryId, controller.signal)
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

    try {
      const [booksRes, seriesRes] = await Promise.all([
        api.listAllBooks(
          {
            libraryId: targetLibraryId,
            ...(isAdmin ? { includeOrgStatus: false } : {}),
          },
          controller.signal,
          (firstPage) => {
            if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) {
              return;
            }
            setBooks(firstPage.items);
            setLoading(false);
            setStartupReady(true);
          }
        ),
        api.listSeries(undefined, targetLibraryId, controller.signal),
      ]);
      if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) {
        return;
      }
      hasOrgStatusRef.current = !isAdmin;
      setBooks(booksRes.items);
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
      setHasFullLibraryData(true);
      setLoading(false);
      setStartupReady(true);
      const scheduleSnapshot = () => {
        if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) return;
        writeCachedHomeSnapshot(targetLibraryId, booksRes.items, seriesRes.items);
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

      if (isAdmin) {
        api
          .listMissingBooks(targetLibraryId, controller.signal)
          .then((missingRes) => {
            if (requestId !== loadAllRequestIdRef.current || controller.signal.aborted) return;
            setMissingBooks(missingRes.items);
            setOrphanedMissingTracks(missingRes.orphanedTracksCount);
          })
          .catch(() => {});
      } else {
        setMissingBooks([]);
        setOrphanedMissingTracks(0);
      }
    } catch (err) {
      if (
        requestId !== loadAllRequestIdRef.current ||
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      if (loadedLibraryIdRef.current !== targetLibraryId) {
        setError(err instanceof ApiError ? err.message : 'Failed to load library');
      }
    } finally {
      if (requestId === loadAllRequestIdRef.current) {
        if (loadAllAbortRef.current === controller) {
          loadAllAbortRef.current = null;
        }
        setLoading(false);
        setStartupReady(true);
      }
    }
  }, [activeLibraryId, isAdmin, librariesLoaded]);

  loadAllRef.current = loadAll;

  useEffect(() => {
    void loadAll();
    return () => {
      loadAllAbortRef.current?.abort();
    };
  }, [loadAll]);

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
    api
      .getBooksOrgStatus({ libraryId: targetLibId }, controller.signal)
      .then(({ statuses }) => {
        if (controller.signal.aborted || loadedLibraryIdRef.current !== targetLibId) return;
        hasOrgStatusRef.current = true;
        setBooks((prev) => {
          let changed = false;
          const next = prev.map((b) => {
            const nextStatus = statuses[b.id] ?? null;
            if (b.isOrganized === nextStatus) return b;
            changed = true;
            return { ...b, isOrganized: nextStatus };
          });
          return changed ? next : prev;
        });
      })
      .catch(() => {});
    return () => {
      controller.abort();
    };
  }, [activeLibraryId, isAdmin, isHomeRoute, loadedLibraryId, startupReady]);

  const applyProgressUpdate = useCallback((updated: Progress) => {
    setBooks((prev) =>
      prev.map((b) => (b.id === updated.bookId ? { ...b, progress: updated } : b))
    );
  }, []);

  useEffect(() => {
    return player.subscribeProgress(applyProgressUpdate);
  }, [applyProgressUpdate, player]);

  const pullProgressDelta = useCallback(async () => {
    try {
      const res = await api.getProgressDelta(lastSyncRef.current);
      hasServerSyncTimeRef.current = true;
      lastSyncRef.current = res.serverTime;
      if (res.items.length > 0) {
        const map = new Map(res.items.map((p) => [p.bookId, p]));
        setBooks((prev) =>
          prev.map((b) => {
            const newer = map.get(b.id);
            return newer ? { ...b, progress: newer } : b;
          })
        );
        for (const item of res.items) {
          player.applyRemoteProgress(item);
        }
      }
    } catch {
      // ignore transient sync error
    }
  }, [player]);

  // Keep latest handlers in a ref so the SSE EventSource is opened ONCE and never
  // torn down when PlayerContext state (e.g. currentTime) ticks during playback.
  const sseCallbacksRef = useRef({
    sessionId,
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
    upsertEmbedJob,
    refreshRunningEmbedJobs,
    upsertBatchJob,
    refreshRunningBatchJobs,
    refreshRunningScans,
    refreshAndroidApk,
    refreshWebVersion,
    refreshInboxCount,
  });
  sseCallbacksRef.current = {
    sessionId,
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
    upsertEmbedJob,
    refreshRunningEmbedJobs,
    upsertBatchJob,
    refreshRunningBatchJobs,
    refreshRunningScans,
    refreshAndroidApk,
    refreshWebVersion,
    refreshInboxCount,
  };

  // Visibility-aware SSE live push subscription (connects after initial load to avoid cold-start contention)
  useEffect(() => {
    if (!startupReady) return;
    return subscribeServerEvents({
      onConnectionChange: setLiveConnected,
      onReconnect: () => {
        clearDetailCache();
        void sseCallbacksRef.current.pullProgressDelta();
        sseCallbacksRef.current.refreshRunningEmbedJobs();
        sseCallbacksRef.current.refreshRunningBatchJobs();
        sseCallbacksRef.current.refreshRunningScans();
        if (scanningLibraryIdsRef.current.size > 0) {
          void sseCallbacksRef.current.loadLibraries();
        }
        void sseCallbacksRef.current.loadAll();
        sseCallbacksRef.current.refreshAndroidApk();
        sseCallbacksRef.current.refreshWebVersion();
        sseCallbacksRef.current.refreshInboxCount({ force: true });
        window.dispatchEvent(new CustomEvent(SCHEDULED_TASK_UPDATED_EVENT, { detail: {} }));
      },
      onProgress: (ev) => {
        const cb = sseCallbacksRef.current;
        if (cb.sessionId && ev.originSessionId === cb.sessionId) return;
        cb.applyProgressUpdate(ev.progress);
        cb.applyRemoteProgress(ev.progress);
        hasServerSyncTimeRef.current = true;
        lastSyncRef.current = ev.progress.serverUpdatedAt;
      },
      onBookmarksUpdated: (ev) => {
        const cb = sseCallbacksRef.current;
        if (cb.sessionId && ev.originSessionId === cb.sessionId) return;
        void cb.handleRemoteBookmarksUpdated(ev.bookId);
      },
      onPreferencesUpdated: (ev) => {
        const cb = sseCallbacksRef.current;
        if (!isNativeAndroid() && cb.sessionId && ev.originSessionId === cb.sessionId) return;
        cb.applyRemotePreferences(ev.preferences);
      },
      onLibraryUpdated: (ev) => {
        clearDetailCache();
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
        void sseCallbacksRef.current.loadLibraries();
        if (
          ev.libraryId &&
          sseCallbacksRef.current.activeLibraryId &&
          ev.libraryId !== sseCallbacksRef.current.activeLibraryId
        ) {
          return;
        }
        void sseCallbacksRef.current.loadAll();
        setRefreshKey((k) => k + 1);
      },
      onScanProgress: (progress) => {
        lastScanProgressSseAtRef.current = Date.now();
        const isRunningPhase =
          progress.phase === 'discovering' ||
          progress.phase === 'scanning' ||
          progress.phase === 'finalizing' ||
          progress.phase === 'cancelling';

        setScanProgressList((prev) => {
          const exists = prev.some((s) => s.runId === progress.runId);
          const next = exists
            ? prev.map((s) =>
                s.runId === progress.runId
                  ? {
                      ...progress,
                      changedBooks: progress.changedBooks ?? s.changedBooks,
                      changedBooksTruncated:
                        progress.changedBooks !== undefined
                          ? progress.changedBooksTruncated
                          : s.changedBooksTruncated,
                    }
                  : s
              )
            : [progress, ...prev];
          return next.slice(0, 5);
        });

        if (isRunningPhase) {
          if (progress.libraryId) {
            const libId = progress.libraryId;
            setScanningLibraryIds((prev) => {
              if (prev.has(libId)) return prev;
              const next = new Set(prev);
              next.add(libId);
              return next;
            });
          }
        } else {
          setCancellingScanRunIds((prev) => {
            if (!prev.has(progress.runId)) return prev;
            const next = new Set(prev);
            next.delete(progress.runId);
            return next;
          });
          setScanningLibraryIds((prev) => {
            if (prev.size === 0) return prev;
            if (!progress.libraryId) return new Set();
            if (!prev.has(progress.libraryId)) return prev;
            const next = new Set(prev);
            next.delete(progress.libraryId);
            return next;
          });
          void sseCallbacksRef.current.loadLibraries();
        }
      },
      onScanBooks: (ev) => {
        if (ev.books.length === 0) return;
        clearDetailCache();

        if (ev.libraryId === sseCallbacksRef.current.activeLibraryId) {
          setBooks((prev) => {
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
                };
              } else {
                indexById.set(incoming.id, next.length);
                next.push(incoming);
              }
            }
            return next;
          });

          if (ev.coverRefreshedIds.length > 0) {
            setCoverVersions((prev) => {
              const next = { ...prev };
              for (const id of ev.coverRefreshedIds) {
                next[id] = (next[id] ?? 0) + 1;
              }
              return next;
            });
          }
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
        sseCallbacksRef.current.upsertEmbedJob(job);
      },
      onBatchProgress: (job) => {
        lastBatchProgressSseAtRef.current = Date.now();
        sseCallbacksRef.current.upsertBatchJob(job);
      },
      onAndroidApkUpdated: (info) => {
        androidApkRequestIdRef.current += 1;
        lastAndroidApkFetchAtRef.current = Date.now();
        setAndroidApk(info);
      },
      onUserUpdated: (ev) => {
        const cb = sseCallbacksRef.current;
        if (!ev.isActive) {
          void cb.logout();
          return;
        }
        clearDetailCache();
        void cb.refreshUser();
        void cb.loadLibraries();
        void cb.loadAll();
        setRefreshKey((k) => k + 1);
      },
    });
  }, [startupReady]);

  // Lightweight fallback poll ONLY while one or more embed jobs are actively running
  // (keeps global progress smooth even if a proxy or network blip interrupts SSE)
  useEffect(() => {
    if (!isAdmin || !runningEmbedBookIdsKey) return;
    const id = window.setInterval(() => {
      refreshRunningEmbedJobs();
    }, 1500);
    return () => window.clearInterval(id);
  }, [isAdmin, refreshRunningEmbedJobs, runningEmbedBookIdsKey]);

  const runningServerBatchJobIdsKey = useMemo(
    () =>
      batchJobs
        .filter((job) => isBatchJobRunning(job.status) && isServerBackedBatchJob(job.kind))
        .map((job) => job.jobId)
        .sort()
        .join(','),
    [batchJobs]
  );

  // Lightweight fallback poll while server-backed batch jobs (imports, scans, etc.) are active
  // and SSE is either disconnected or has not delivered batch_progress recently.
  useEffect(() => {
    if (!runningServerBatchJobIdsKey) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (liveConnectedRef.current && Date.now() - lastBatchProgressSseAtRef.current < 1500) {
        return;
      }
      refreshRunningBatchJobs();
    }, 1500);
    return () => window.clearInterval(id);
  }, [refreshRunningBatchJobs, runningServerBatchJobIdsKey]);

  const runningScanRunIdsKey = useMemo(() => {
    const activeRunIds = scanProgressList
      .filter((s) => isScanRunning(s.phase))
      .map((s) => s.runId)
      .sort();
    const activeLibIds = Array.from(scanningLibraryIds).sort();
    return [...activeRunIds, ...activeLibIds].join(',');
  }, [scanProgressList, scanningLibraryIds]);

  // Lightweight fallback poll while library scans are active and SSE is disconnected or quiet.
  useEffect(() => {
    if (!isAdmin || !runningScanRunIdsKey) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (liveConnectedRef.current && Date.now() - lastScanProgressSseAtRef.current < 2500) {
        return;
      }
      refreshRunningScans();
    }, 2500);
    return () => window.clearInterval(id);
  }, [isAdmin, refreshRunningScans, runningScanRunIdsKey]);

  // Hydrate any in-progress batch jobs for admins on load
  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    api
      .listBatchJobs()
      .then((res) => {
        if (!active) return;
        const running = res.items.filter(
          (j) => j.status === 'running' || j.status === 'cancelling'
        );
        if (running.length > 0) {
          setBatchJobs((prev) => {
            const existingIds = new Set(prev.map((j) => j.jobId));
            return [...running.filter((j) => !existingIds.has(j.jobId)), ...prev];
          });
        }
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const hasBlockingSelectionModal =
    showBatchEdit ||
    showBatchDelete ||
    singleDeleteBook !== null ||
    quickMatchTarget !== null ||
    importFileMetadataTarget !== null ||
    embedSeriesTarget !== null ||
    organizeTarget !== null ||
    showSignOutConfirm ||
    pendingBatchProgressAction !== null;

  const {
    selectedIds,
    selectionMode,
    currentVisibleBooks,
    clearSelection,
    handleToggleSelectionMode,
    handleToggleSelectBooks,
    handleToggleSelect,
    handleSelectAllVisible,
    handleVisibleBooksChange,
    lookupBookSummary,
    selectedBooks,
    allVisibleSelected,
    selectionProgress,
    bookSelection,
  } = useBookSelection({
    books,
    pathname: location.pathname,
    activeLibraryId,
    hasBlockingModalOpen: hasBlockingSelectionModal,
  });

  // Close scoped modals when navigating across views or switching libraries
  useEffect(() => {
    setQuickMatchTarget(null);
    setEmbedSeriesTarget(null);
    setOrganizeTarget(null);
  }, [location.pathname, activeLibraryId]);

  const handleSelectLibrary = useCallback(
    (libraryId: string) => {
      persistActiveLibraryId(libraryId);
      const nextPaths = libraryPaths(libraryId);
      const section = extractLibrarySection(location.pathname);

      if (section === 'books') {
        navigate(nextPaths.books);
      } else if (section === 'series') {
        navigate(nextPaths.series);
      } else if (section === 'authors') {
        navigate(nextPaths.authors);
      } else if (section === 'narrators') {
        navigate(nextPaths.narrators);
      } else if (section === 'issues') {
        navigate(nextPaths.issues);
      } else if (section === 'search') {
        navigate(`${nextPaths.search}${location.search}`);
      } else {
        navigate(nextPaths.home);
      }
    },
    [location.pathname, location.search, navigate, persistActiveLibraryId]
  );

  const handleLoadScanItems = useCallback(async (runId: string): Promise<ScanChangedBook[]> => {
    const res = await api.getScanRunItems(runId);
    setScanProgressList((prev) =>
      prev.map((s) =>
        s.runId === runId ? { ...s, changedBooks: res.items, changedBooksTruncated: false } : s
      )
    );
    return res.items;
  }, []);

  const bumpRefreshKey = useCallback(() => {
    setRefreshKey((k) => k + 1);
  }, []);

  const getActiveLibraryId = useCallback(() => sseCallbacksRef.current.activeLibraryId, []);
  const reloadActiveLibrary = useCallback(() => sseCallbacksRef.current.loadAll(), []);

  const { handleScanLibrary, handleCancelScan, handleCancelLibraryScan } = useScanActions({
    activeLibrary,
    liveConnectedRef,
    scanProgressListRef,
    getActiveLibraryId,
    reloadActiveLibrary,
    loadLibraries,
    bumpRefreshKey,
    setScanProgressList,
    setScanningLibraryIds,
    setCancellingScanRunIds,
    setDirectCancellingLibraryIds,
  });

  const handleQuickPlay = useCallback(
    (book: BookSummary) => {
      if (player.book?.id === book.id) {
        void player.togglePlay();
      } else {
        void player.playBook(book.id);
      }
    },
    [player.book?.id, player.playBook, player.togglePlay]
  );

  const currentSection = extractLibrarySection(location.pathname);
  const isHomeView = currentSection === 'home' || location.pathname === '/';
  const libraryDataLoading =
    activeLibraryId !== null &&
    (loadedLibraryId !== activeLibraryId || (!isHomeView && !hasFullLibraryData));
  const isLibraryScopedRoute = currentSection !== null || location.pathname === '/';
  const isWorkspaceLoading =
    loading ||
    ((libraryDataLoading || (!activeLibrary && !librariesLoaded)) &&
      isLibraryScopedRoute &&
      !error);

  const isPendingHomeRedirect = location.pathname === '/' && activeLibraryId !== null;
  const isWorkspaceContentReady = !isWorkspaceLoading && !isPendingHomeRedirect;

  useEffect(() => {
    if (!isWorkspaceContentReady) return;
    hasMountedPageRef.current = true;
  }, [isWorkspaceContentReady]);

  const handleCancelEmbed = useCallback(
    async (bookId: string) => {
      setCancellingEmbedBookIds((prev) => {
        if (prev.has(bookId)) return prev;
        const next = new Set(prev);
        next.add(bookId);
        return next;
      });
      try {
        const res = await api.cancelEmbed(bookId);
        upsertEmbedJob(res.job);
      } catch {
        setCancellingEmbedBookIds((prev) => {
          if (!prev.has(bookId)) return prev;
          const next = new Set(prev);
          next.delete(bookId);
          return next;
        });
      }
    },
    [upsertEmbedJob]
  );

  const handleCancelBatchJob = useCallback(
    async (jobId: string) => {
      setCancellingBatchJobIds((prev) => {
        if (prev.has(jobId)) return prev;
        const next = new Set(prev);
        next.add(jobId);
        return next;
      });
      try {
        const job = await api.cancelBatchJob(jobId);
        upsertBatchJob(job);
        if (job.status === 'cancelled') {
          if (job.succeededCount > 0 || (job.kind === 'rescan' && job.completedBooks > 0)) {
            void sseCallbacksRef.current.loadAll();
            setRefreshKey((k) => k + 1);
          }
        }
      } catch (err) {
        setCancellingBatchJobIds((prev) => {
          if (!prev.has(jobId)) return prev;
          const next = new Set(prev);
          next.delete(jobId);
          return next;
        });
        if (err instanceof ApiError && err.status === 409) {
          void api
            .getBatchJob(jobId)
            .then((latest) => upsertBatchJob(latest))
            .catch(() => {});
          return;
        }
      }
    },
    [upsertBatchJob]
  );

  const {
    batchBusyAction,
    isCheckingFileMetadata,
    runningQuickMatchSeriesIds,
    cancellingQuickMatchSeriesIds,
    runningQuickMatchBookIds,
    cancellableQuickMatchBookIds,
    cancellingQuickMatchBookIds,
    handleCancelQuickMatchSeries,
    handleCancelQuickMatchBook,
    handleBatchProgress,
    handleBatchQuickEmbed,
    handleCheckLibraryFileMetadata,
    handleBatchRescan,
    handleBatchDownload,
  } = useBatchActions({
    selectedBooks,
    selectionProgress,
    batchJobs,
    cancellingBatchJobIds,
    seriesQuickMatchJobs,
    bookQuickMatchJobs,
    upsertBatchJob,
    handleCancelBatchJob,
    dismissBooksWithoutSync: player.dismissBooksWithoutSync,
    applyProgressUpdate,
    bumpRefreshKey,
    clearSelection,
  });

  const issuesCount = missingBooks.length > 0 ? missingBooks.length : orphanedMissingTracks;

  const [showSelectionDownloadModal, setShowSelectionDownloadModal] = useState(false);

  useEffect(() => {
    if (selectedIds.size === 0) {
      setShowSelectionDownloadModal(false);
    }
  }, [selectedIds.size]);

  const selectionDownloadSummary = useMemo(
    () =>
      selectedBooks.length > 0
        ? summarizeSeriesDownloads(selectedBooks, downloads.getDownload, false)
        : null,
    [selectedBooks, downloads]
  );

  const selectionBatchActions: SelectionBatchActions = {
    selectedCount: selectedIds.size,
    visibleCount: currentVisibleBooks.length,
    allVisibleSelected,
    allSelectedFinished: selectionProgress.allFinished,
    anySelectedHasProgress: selectionProgress.anyHasProgress,
    isAdmin,
    canDownload,
    isOnline: downloads.isOnline,
    offlineDownloadSummary: selectionDownloadSummary,
    busyAction: batchBusyAction,
    onSelectAllVisible: handleSelectAllVisible,
    onClearSelection: clearSelection,
    onMarkFinished: () => {
      if (selectionProgress.unfinishedIds.length > 0) {
        setPendingBatchProgressAction('mark-finished');
      }
    },
    onResetProgress: () => {
      if (selectionProgress.resettableIds.length > 0) {
        setPendingBatchProgressAction('reset-progress');
      }
    },
    onOpenBatchEdit: () => setShowBatchEdit(true),
    onOpenBatchDelete: () => setShowBatchDelete(true),
    onOpenQuickMatch: () => setQuickMatchTarget({ mode: 'selection' }),
    onOpenOrganize: () => setOrganizeTarget({ mode: 'selection', books: selectedBooks }),
    onQuickEmbed: () => void handleBatchQuickEmbed(),
    onRescan: () => void handleBatchRescan(),
    onDownload: () => void handleBatchDownload(),
    onOpenOfflineDownload: () => setShowSelectionDownloadModal(true),
    onCancelOfflineDownloads: () => {
      if (selectionDownloadSummary) {
        void downloads.cancelDownloads(selectionDownloadSummary.activeBooks.map((b) => b.id));
      }
    },
  };

  const homeElement = (
    <HomePage
      activeLibrary={activeLibrary}
      activeLibraryId={activeLibraryId}
      books={books}
      seriesList={seriesList}
      missingCount={issuesCount}
      isAdmin={isAdmin}
      quickScanning={quickScanning}
      activeScanProgress={activeScanProgress}
      coverVersions={coverVersions}
      activeBook={player.book}
      activeBookId={player.book?.id ?? null}
      isPlaying={player.isPlaying}
      onQuickPlay={handleQuickPlay}
      onQuickScan={() => {
        if (activeLibrary) setScanModalLibrary(activeLibrary);
      }}
      onOpenAddLibrary={() => setLibraryFormState({ open: true, library: null })}
      selectedIds={selectedIds}
      selectionMode={selectionMode}
      selectionBatchActions={selectionBatchActions}
      onToggleSelect={handleToggleSelect}
      onToggleSelectBooks={handleToggleSelectBooks}
      onVisibleBooksChange={handleVisibleBooksChange}
      refreshKey={refreshKey}
      startupReady={startupReady}
    />
  );

  return (
    <div className="min-h-screen bg-stone-950 text-stone-100">
      {/* Top Navbar */}
      <div ref={topBarRef} className="sticky top-0 z-30">
        <AppHeader
          homePath={paths.home}
          pathname={location.pathname}
          liveConnected={liveConnected}
          libraryDataLoading={libraryDataLoading}
          hasError={Boolean(error)}
          bookCount={books.length}
          seriesCount={seriesList.length}
          libraries={libraries}
          activeLibrary={activeLibrary}
          books={books}
          seriesList={seriesList}
          authorsList={authorsList}
          narratorsList={narratorsList}
          coverVersions={coverVersions}
          refreshKey={refreshKey}
          searchAllLibraries={player.searchAllLibraries}
          onToggleSearchAllLibraries={(enabled) =>
            player.updatePreferences({ searchAllLibraries: enabled })
          }
          isAdmin={isAdmin}
          scanningLibraryIds={scanningLibraryIds}
          onSelectLibrary={handleSelectLibrary}
          onManageLibraries={() => navigate('/admin?tab=libraries')}
          onAddLibrary={() => setLibraryFormState({ open: true, library: null })}
          showMobileSearch={showMobileSearch}
          autoFocusMobileSearch={mobileSearchOpen}
          onOpenMobileSearch={() => {
            setMobileSearchDismissed(false);
            setMobileSearchOpen(true);
          }}
          onCloseMobileSearch={() => {
            setMobileSearchOpen(false);
            if (isSearchRoute) {
              setMobileSearchDismissed(true);
            }
          }}
          nativeAppVersion={nativeAppVersion}
          hasWebUpdate={hasWebUpdate}
          hasAndroidUpdate={hasAndroidUpdate}
          hasAnyAppUpdate={hasAnyAppUpdate}
          androidApkVersion={androidApk?.version ?? null}
          latestWebVersion={latestWebVersion}
          quickScanning={quickScanning}
          onQuickScan={() => {
            if (activeLibrary) setScanModalLibrary(activeLibrary);
          }}
          user={user}
          switchableAccounts={
            isNativeAndroid()
              ? getNativeCurrentServerAccounts()
                  .filter((acc) => !acc.isActive && !removedNativeProfileIds.has(acc.id))
                  .map((acc) => ({
                    id: acc.id,
                    username: acc.username,
                    role: acc.role ?? null,
                  }))
              : savedAccounts
                  .filter((acc) => acc.user.id !== user?.id)
                  .map((acc) => ({
                    id: acc.user.id,
                    username: acc.user.username,
                    role: acc.user.role,
                  }))
          }
          onSwitchAccount={
            isNativeAndroid()
              ? (profileId) => {
                  clearDetailCache();
                  clearCachedLibraries();
                  clearHomeCaches();
                  clearCachedPlayerStandby();
                  switchNativeServerProfile(profileId);
                }
              : async (targetUserId) => {
                  const target = savedAccounts.find((a) => a.user.id === targetUserId);
                  clearDetailCache();
                  clearCachedLibraries();
                  clearHomeCaches();
                  clearCachedPlayerStandby();
                  if (player.book) {
                    player.closePlayer();
                  }
                  try {
                    await switchAccount(targetUserId);
                  } catch (err) {
                    if (err instanceof ApiError && err.status === 401 && target) {
                      setAddAccountState({
                        open: true,
                        initialUsername: target.user.username,
                        initialMessage: `Session for ${target.user.username} expired. Please sign in again.`,
                      });
                    }
                  }
                }
          }
          onAddAccount={
            isNativeAndroid()
              ? () => {
                  clearDetailCache();
                  clearCachedLibraries();
                  clearHomeCaches();
                  clearCachedPlayerStandby();
                  if (!addNativeAccountForCurrentServer()) {
                    openNativeServerSettings();
                  }
                }
              : () => setAddAccountState({ open: true })
          }
          onRemoveSavedAccount={
            isNativeAndroid()
              ? (profileId) => {
                  const target = getNativeCurrentServerAccounts().find((a) => a.id === profileId);
                  setPendingRemoveAccount({
                    id: profileId,
                    username: target?.username ?? 'this account',
                  });
                }
              : (targetUserId) => {
                  const target = savedAccounts.find((a) => a.user.id === targetUserId);
                  setPendingRemoveAccount({
                    id: targetUserId,
                    username: target?.user.username ?? 'this account',
                  });
                }
          }
          onOpenAdmin={() => navigate('/admin')}
          onOpenChangelog={() => navigate('/changelog')}
          onOpenSettings={() => navigate('/settings')}
          onChangeServer={isNativeAndroid() ? openNativeServerSettings : undefined}
          onLogout={() => setShowSignOutConfirm(true)}
        />
      </div>

      {/* Body: Collapsible left sidebar + Routed pages */}
      <div className="flex flex-col md:flex-row">
        <Sidebar
          activeLibraryId={activeLibraryId}
          collapsed={sidebarCollapsed}
          isAdmin={isAdmin}
          showDownloads={canDownload || downloads.downloadedCount > 0}
          counts={{
            books: books.length,
            series: seriesList.length,
            authors: authorsList.length,
            narrators: narratorsList.length,
            downloads: downloads.downloadedCount,
            inbox: inboxCount,
            issues: issuesCount,
          }}
          onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
          onMobilePlayerSlotChange={setMobilePlayerDockSlot}
        />

        <main
          ref={mainRef}
          className="relative min-w-0 flex-1 px-4 pt-6 sm:px-6 lg:px-8"
          style={{
            paddingBottom: player.book
              ? 'calc(var(--app-bottom-nav-height, 0px) + var(--app-player-height, 132px) + 1.5rem)'
              : 'calc(var(--app-bottom-nav-height, 0px) + 2.5rem)',
          }}
        >
          {!downloads.isOnline && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
              <div className="flex items-center gap-2">
                <CloudOff className="h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  You are offline. Downloaded books are still playable
                  {downloads.pendingSyncCount > 0
                    ? ` (${downloads.pendingSyncCount} pending ${downloads.pendingSyncCount === 1 ? 'sync' : 'syncs'}).`
                    : '.'}
                </span>
              </div>
              <Link
                to="/downloads"
                className="font-semibold text-amber-300 underline decoration-amber-500/50 underline-offset-2 hover:text-amber-200"
              >
                Open Downloads
              </Link>
            </div>
          )}
          {error && (
            <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
              {error}
            </div>
          )}
          {isWorkspaceLoading ? (
            <PageLoadingPlaceholder active={true} />
          ) : (
            <PageTransition
              key={
                player.pageTransitionMs <= 0
                  ? 'instant'
                  : isPendingHomeRedirect
                    ? paths.home
                    : location.pathname
              }
              skipEnter={!hasMountedPageRef.current}
              durationMs={player.pageTransitionMs}
            >
              <Suspense fallback={<PageLoadingPlaceholder active={true} />}>
                <WorkspaceRoutes
                  homeElement={homeElement}
                  activeLibraryId={activeLibraryId}
                  activeLibrary={activeLibrary}
                  libraries={libraries}
                  books={books}
                  seriesList={seriesList}
                  authorsList={authorsList}
                  narratorsList={narratorsList}
                  missingBooks={missingBooks}
                  orphanedMissingTracks={orphanedMissingTracks}
                  isAdmin={isAdmin}
                  user={user}
                  coverVersions={coverVersions}
                  refreshKey={refreshKey}
                  player={player}
                  selectedIds={selectedIds}
                  selectionMode={selectionMode}
                  bookSelection={bookSelection}
                  selectionBatchActions={selectionBatchActions}
                  isCheckingFileMetadata={isCheckingFileMetadata}
                  embedJobs={embedJobs}
                  batchJobs={batchJobs}
                  runningQuickMatchBookIds={runningQuickMatchBookIds}
                  cancellableQuickMatchBookIds={cancellableQuickMatchBookIds}
                  cancellingQuickMatchBookIds={cancellingQuickMatchBookIds}
                  runningQuickMatchSeriesIds={runningQuickMatchSeriesIds}
                  cancellingQuickMatchSeriesIds={cancellingQuickMatchSeriesIds}
                  inboxCount={inboxCount}
                  isUploadingInbox={Boolean(uploadToastSummary?.isRunning)}
                  quickScanning={quickScanning}
                  scanningLibraryIds={scanningLibraryIds}
                  cancellingLibraryIds={cancellingLibraryIds}
                  activeScanProgress={activeScanProgress}
                  cancellingScanRunIds={cancellingScanRunIds}
                  liveConnected={liveConnected}
                  nativeAppVersion={nativeAppVersion}
                  androidApk={androidApk}
                  lookupBookSummary={lookupBookSummary}
                  onQuickPlay={handleQuickPlay}
                  onToggleSelect={handleToggleSelect}
                  onToggleSelectBooks={handleToggleSelectBooks}
                  onToggleSelectionMode={handleToggleSelectionMode}
                  onVisibleBooksChange={handleVisibleBooksChange}
                  onCheckLibraryFileMetadata={(libId, onlyUnchecked) =>
                    void handleCheckLibraryFileMetadata(libId, onlyUnchecked)
                  }
                  onEmbedJobUpdate={upsertEmbedJob}
                  onSetQuickMatchTarget={setQuickMatchTarget}
                  onCancelQuickMatchBook={isAdmin ? handleCancelQuickMatchBook : undefined}
                  onCancelQuickMatchSeries={isAdmin ? handleCancelQuickMatchSeries : undefined}
                  onSetEmbedSeriesTarget={setEmbedSeriesTarget}
                  onSetOrganizeTarget={setOrganizeTarget}
                  onSetSingleDeleteBook={setSingleDeleteBook}
                  onOpenClientFolderSetup={
                    isAdmin ? () => navigate('/admin?tab=helpers') : undefined
                  }
                  onBookLoaded={(loaded) => {
                    if (loaded.libraryId && loaded.libraryId !== storedLibraryId) {
                      persistActiveLibraryId(loaded.libraryId);
                    }
                    player.updateActiveBookMetadata(loaded, false);
                  }}
                  onBookUpdated={(updated, coverChanged) => {
                    setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
                    if (coverChanged) {
                      setCoverVersions((prev) => ({
                        ...prev,
                        [updated.id]: (prev[updated.id] ?? 0) + 1,
                      }));
                    }
                    player.updateActiveBookMetadata(updated, Boolean(coverChanged));
                    void loadAll();
                  }}
                  onBookPurged={() => {
                    void loadAll();
                    setRefreshKey((k) => k + 1);
                  }}
                  onProgressChanged={applyProgressUpdate}
                  onEntityUpdated={() => void loadAll()}
                  onBatchJobStarted={upsertBatchJob}
                  onAuthorsChanged={() => {
                    void loadAll();
                    setRefreshKey((k) => k + 1);
                  }}
                  onAuthorsMerged={(mergedIds) => {
                    if (mergedIds.length > 0) {
                      const removed = new Set(mergedIds);
                      setAuthorsList((prev) => prev.filter((a) => !removed.has(a.id)));
                    }
                    void loadAll();
                    setRefreshKey((k) => k + 1);
                  }}
                  onNarratorsMerged={(mergedIds) => {
                    if (mergedIds.length > 0) {
                      const removed = new Set(mergedIds);
                      setNarratorsList((prev) => prev.filter((n) => !removed.has(n.id)));
                    }
                    void loadAll();
                    setRefreshKey((k) => k + 1);
                  }}
                  onQuickScan={() => {
                    if (activeLibrary) setScanModalLibrary(activeLibrary);
                  }}
                  onLibraryChanged={() => {
                    void loadLibraries();
                    void loadAll();
                    setRefreshKey((k) => k + 1);
                  }}
                  onStartInboxUpload={(files, options) =>
                    void handleStartInboxUpload(files, options)
                  }
                  onInboxCountChanged={handleInboxCountChanged}
                  onForceRefreshAndroidApk={forceRefreshAndroidApk}
                  onSelectLibrary={handleSelectLibrary}
                  onSetLibraryFormState={setLibraryFormState}
                  onLibrariesUpdated={(updatedLibs) => {
                    const byId = new Map(updatedLibs.map((l) => [l.id, l]));
                    loadLibrariesRequestIdRef.current += 1;
                    setLibraries((prev) => prev.map((l) => byId.get(l.id) ?? l));
                    void loadLibraries();
                  }}
                  onScanLibrary={(lib) => setScanModalLibrary(lib)}
                  onCancelScanLibrary={(lib) => void handleCancelLibraryScan(lib)}
                  onCancelScan={(runId) => void handleCancelScan(runId)}
                  onScanCompleted={(completedProgress) => {
                    setScanProgressList((prev) => {
                      const exists = prev.some((s) => s.runId === completedProgress.runId);
                      const next = exists
                        ? prev.map((s) =>
                            s.runId === completedProgress.runId ? completedProgress : s
                          )
                        : [completedProgress, ...prev];
                      return next.slice(0, 5);
                    });
                  }}
                  onSetImportFileMetadataTarget={setImportFileMetadataTarget}
                  onLibrariesReordered={(ordered) => {
                    loadLibrariesRequestIdRef.current += 1;
                    setLibraries(ordered);
                  }}
                  onLibraryDeleted={(deletedId) => {
                    const remaining = libraries.filter((l) => l.id !== deletedId);
                    loadLibrariesRequestIdRef.current += 1;
                    setLibraries(remaining);
                    if (activeLibraryId === deletedId) {
                      persistActiveLibraryId(remaining[0]?.id ?? null);
                    }
                    void loadLibraries();
                  }}
                />
              </Suspense>
            </PageTransition>
          )}
        </main>
      </div>

      {/* Persistent Audio Player Bar */}
      <PlayerBar mobileDockSlot={mobilePlayerDockSlot} />

      {/* Live Scan, Embed & Batch Job Progress Stack */}
      {(batchJobs.length > 0 ||
        scanProgressList.length > 0 ||
        visibleStandaloneEmbeds.length > 0 ||
        Boolean(downloadToastSummary) ||
        Boolean(uploadToastSummary)) && (
        <Suspense fallback={null}>
          <BatchJobToast
            jobs={batchJobs}
            scans={scanProgressList}
            embeds={visibleStandaloneEmbeds}
            embedsByBookId={embedJobs}
            hasPlayerBar={Boolean(player.book)}
            isAdmin={isAdmin}
            cancellingScanRunIds={cancellingScanRunIds}
            cancellingBatchJobIds={cancellingBatchJobIds}
            cancellingEmbedBookIds={cancellingEmbedBookIds}
            onDismiss={(jobId) => setBatchJobs((prev) => prev.filter((j) => j.jobId !== jobId))}
            onCancelJob={isAdmin ? (jobId) => void handleCancelBatchJob(jobId) : undefined}
            onDismissScan={(runId) =>
              setScanProgressList((prev) => prev.filter((s) => s.runId !== runId))
            }
            onCancelScan={isAdmin ? (runId) => void handleCancelScan(runId) : undefined}
            onDismissEmbed={dismissEmbedJob}
            onCancelEmbed={isAdmin ? (bookId) => void handleCancelEmbed(bookId) : undefined}
            downloadSummary={downloadToastSummary}
            onCancelAllDownloads={() => {
              if (!downloadToastSummary) return;
              void downloads.cancelDownloads(downloadToastSummary.activeItems.map((i) => i.bookId));
            }}
            onCancelDownload={(bookId) => void downloads.cancelDownload(bookId)}
            onRetryDownload={(bookId) => void downloads.downloadBook(bookId)}
            onDismissDownloads={() => setTrackedDownloadIds([])}
            uploadSummary={uploadToastSummary}
            onCancelUpload={handleCancelInboxUpload}
            onDismissUpload={handleDismissInboxUpload}
            onDismissAll={handleDismissAllToasts}
            onLoadScanItems={isAdmin ? handleLoadScanItems : undefined}
          />
        </Suspense>
      )}

      {showSelectionDownloadModal && selectedBooks.length > 0 && (
        <SeriesDownloadModal
          entityLabel="Selection"
          seriesName={
            selectedBooks.length === 1
              ? selectedBooks[0]!.title
              : `${selectedBooks.length} Selected Books`
          }
          books={selectedBooks}
          onClose={() => setShowSelectionDownloadModal(false)}
        />
      )}

      <WorkspaceModals
        isAdmin={isAdmin}
        isNative={isNativeAndroid()}
        user={user}
        activeLibraryId={activeLibraryId}
        libraries={libraries}
        selectedBooks={selectedBooks}
        batchJobs={batchJobs}
        showBatchEdit={showBatchEdit}
        onCloseBatchEdit={() => setShowBatchEdit(false)}
        onBatchEditSaved={(updatedItems) => {
          setShowBatchEdit(false);
          clearSelection();
          const map = new Map(updatedItems.map((b) => [b.id, b]));
          setBooks((prev) => prev.map((b) => map.get(b.id) ?? b));
          const updatedActive = player.book ? map.get(player.book.id) : undefined;
          if (updatedActive) {
            player.updateActiveBookMetadata(updatedActive);
          }
          void loadAll();
          setRefreshKey((k) => k + 1);
        }}
        showBatchDelete={showBatchDelete}
        singleDeleteBook={singleDeleteBook}
        onCloseBatchDelete={() => {
          setShowBatchDelete(false);
          setSingleDeleteBook(null);
        }}
        onBatchDeleted={(result) => {
          const wasSingle = singleDeleteBook !== null;
          setShowBatchDelete(false);
          setSingleDeleteBook(null);
          if (!wasSingle) {
            clearSelection();
          }
          if (player.book && result.deletedBookIds.includes(player.book.id)) {
            player.closePlayer();
          }
          const deletedSet = new Set(result.deletedBookIds);
          setBooks((prev) => prev.filter((b) => !deletedSet.has(b.id)));
          void loadLibraries();
          void loadAll();
          setRefreshKey((k) => k + 1);
          const activeDetailMatch = location.pathname.match(/^\/books\/([^/]+)/);
          if (activeDetailMatch?.[1] && deletedSet.has(activeDetailMatch[1])) {
            navigate('/library', { replace: true });
          }
        }}
        quickMatchTarget={quickMatchTarget}
        onCloseQuickMatch={() => setQuickMatchTarget(null)}
        onQuickMatchStarted={(job) => {
          const target = quickMatchTarget;
          setQuickMatchTarget(null);
          if (target?.mode === 'selection') {
            clearSelection();
          } else if (target?.mode === 'series') {
            setSeriesQuickMatchJobs((prev) => ({
              ...prev,
              [target.seriesId]: job.jobId,
            }));
          } else if (target?.mode === 'book') {
            setBookQuickMatchJobs((prev) => ({
              ...prev,
              [target.book.id]: job.jobId,
            }));
          }
          upsertBatchJob(job);
        }}
        importFileMetadataTarget={importFileMetadataTarget}
        onCloseImportFileMetadata={() => setImportFileMetadataTarget(null)}
        onImportFileMetadataStarted={(job) => {
          const wasSelection = importFileMetadataTarget?.mode === 'selection';
          setImportFileMetadataTarget(null);
          if (wasSelection) {
            clearSelection();
          }
          upsertBatchJob(job);
        }}
        embedSeriesTarget={embedSeriesTarget}
        onCloseEmbedSeries={() => setEmbedSeriesTarget(null)}
        onEmbedSeriesStarted={(job) => {
          setEmbedSeriesTarget(null);
          upsertBatchJob(job);
        }}
        onEmbedCheckStarted={upsertBatchJob}
        organizeTarget={organizeTarget}
        onCloseOrganize={() => setOrganizeTarget(null)}
        onEditLibrarySchema={(lib) =>
          setLibraryFormState({ open: true, library: lib, expandOrganization: true })
        }
        onOrganizeLibraryUpdated={(saved) => {
          loadLibrariesRequestIdRef.current += 1;
          setLibraries((prev) => {
            const exists = prev.some((l) => l.id === saved.id);
            return exists ? prev.map((l) => (l.id === saved.id ? saved : l)) : [...prev, saved];
          });
          if (saved.id === activeLibraryId) {
            void loadAll();
          }
          void loadLibraries();
          setRefreshKey((k) => k + 1);
        }}
        onOrganizeBooksChanged={() => {
          void loadAll();
          setRefreshKey((k) => k + 1);
        }}
        onOrganizeStarted={(job) => {
          const wasSelection = organizeTarget?.mode === 'selection';
          setOrganizeTarget(null);
          if (wasSelection) {
            clearSelection();
          }
          upsertBatchJob(job);
        }}
        showSignOutConfirm={showSignOutConfirm}
        onCloseSignOutConfirm={() => setShowSignOutConfirm(false)}
        onConfirmSignOut={async () => {
          clearDetailCache();
          clearCachedLibraries();
          clearHomeCaches();
          clearCachedPlayerStandby();
          await logout();
        }}
        pendingBatchProgressAction={pendingBatchProgressAction}
        batchProgressBookCount={
          pendingBatchProgressAction === 'mark-finished'
            ? selectionProgress.unfinishedIds.length
            : selectionProgress.resettableIds.length
        }
        onCloseBatchProgressAction={() => setPendingBatchProgressAction(null)}
        onConfirmBatchProgressAction={() =>
          handleBatchProgress(pendingBatchProgressAction === 'mark-finished')
        }
        addAccountState={addAccountState}
        onBeforeAddAccountSwitch={() => {
          clearDetailCache();
          clearCachedLibraries();
          clearHomeCaches();
          clearCachedPlayerStandby();
          if (player.book) {
            player.closePlayer();
          }
        }}
        onCloseAddAccount={() => setAddAccountState({ open: false })}
        pendingRemoveAccount={pendingRemoveAccount}
        onCloseRemoveAccount={() => setPendingRemoveAccount(null)}
        onConfirmRemoveAccount={() => {
          if (!pendingRemoveAccount) return;
          const target = pendingRemoveAccount;
          setPendingRemoveAccount(null);
          if (isNativeAndroid()) {
            setRemovedNativeProfileIds((prev) => new Set(prev).add(target.id));
            removeNativeServerProfile(target.id);
          } else {
            removeSavedAccount(target.id);
          }
        }}
        libraryFormState={libraryFormState}
        onCloseLibraryForm={() => setLibraryFormState({ open: false, library: null })}
        onLibraryFormSaved={(saved, isNew) => {
          setLibraryFormState({ open: false, library: null });
          loadLibrariesRequestIdRef.current += 1;
          setLibraries((prev) => {
            const exists = prev.some((l) => l.id === saved.id);
            return exists ? prev.map((l) => (l.id === saved.id ? saved : l)) : [...prev, saved];
          });
          if (isNew) {
            persistActiveLibraryId(saved.id);
            if (
              !location.pathname.startsWith('/admin') &&
              !location.pathname.startsWith('/settings/libraries')
            ) {
              navigate(libraryPaths(saved.id).home);
            }
          } else {
            if (saved.id === activeLibraryId) {
              void loadAll();
            }
          }
          void loadLibraries();
          setRefreshKey((k) => k + 1);
        }}
      />

      <ScanModeModal
        isOpen={scanModalLibrary !== null}
        scopeLabel={scanModalLibrary ? `"${scanModalLibrary.name}"` : 'Library'}
        isBusy={
          scanModalLibrary !== null &&
          (scanningLibraryIds.has(scanModalLibrary.id) ||
            (scanModalLibrary.id === activeLibrary?.id && quickScanning))
        }
        onClose={() => setScanModalLibrary(null)}
        onConfirm={() => {
          const target = scanModalLibrary;
          setScanModalLibrary(null);
          if (target) {
            void handleScanLibrary(target);
          }
        }}
      />
    </div>
  );
}

function RootRouter() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-stone-950">
        <TopLoadingBar active={true} />
      </div>
    );
  }

  // Keeps the current URL intact (e.g. /books/:id) so deep links land directly after login
  if (!user) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-stone-950" />}>
        <AuthScreen />
      </Suspense>
    );
  }

  return (
    <DownloadsProvider>
      <PlayerProvider>
        <LibraryWorkspace />
      </PlayerProvider>
    </DownloadsProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ScrollToTop />
      <NativePullToRefresh />
      <RootRouter />
    </AuthProvider>
  );
}
