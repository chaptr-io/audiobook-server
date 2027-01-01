import { X } from 'lucide-react';
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import type { SelectionBatchActions } from './components/batch/SelectionManageMenu';
import { AppHeader } from './components/layout/AppHeader';
import { PageAmbientBackdrop } from './components/layout/PageAmbientBackdrop';
import {
  inferLoadingSkeletonVariant,
  PageLoadingPlaceholder,
} from './components/layout/PageLoadingBar';
import { PageTransition } from './components/layout/PageTransition';
import { Sidebar } from './components/layout/Sidebar';
import {
  ConnectedBatchJobToast,
  ConnectedHeaderTasksButton,
  ConnectedReloadDiagnosticToast,
  loadBatchJobToast,
  OfflineBanner,
  TaskSonnerBridge,
  TasksTrayActionsContext,
  TasksTrayProvider,
} from './components/layout/TasksTrayContext';
import {
  clearWorkspaceSessionCaches,
  useWorkspaceAccounts,
} from './components/layout/useWorkspaceAccounts';
import { useWorkspaceJobActions } from './components/layout/useWorkspaceJobActions';
import {
  type EmbedSeriesTarget,
  type ImportFileMetadataTarget,
  type ManualMatchTarget,
  type QuickMatchTarget,
  WorkspaceModals,
} from './components/layout/WorkspaceModals';
import { WorkspaceRoutes } from './components/layout/WorkspaceRoutes';
import { PlayerBar } from './components/player/PlayerBar';
import { useAuth } from './context/AuthContext';
import { DownloadsProvider, useDownloads } from './context/DownloadsContext';
import { HeaderBackProvider } from './context/HeaderBackContext';
import { PageAmbientProvider } from './context/PageAmbientContext';
import { PlayerProvider, usePlayerActions, usePlayerShallow } from './context/PlayerContext';
import { releasePlayerIfTargetingBooks } from './context/player/release-audio-handle';
import { useAppVersionAndInbox } from './hooks/useAppVersionAndInbox';
import { useJobToastTracker } from './hooks/useJobToastTracker';
import {
  useLibraryWorkspaceData,
  type WorkspaceExternalBridge,
} from './hooks/useLibraryWorkspaceData';
import { batchApi } from './lib/api/batch';
import { buildConvertUrl, type ConvertTarget } from './lib/convert-route';
import { readStoredAudibleRegion } from './lib/external-links';
import { installFloatingPopupScrollContainment } from './lib/floating-scroll-containment';
import {
  computeIsWorkspaceLoading,
  extractLibrarySection,
  libraryPaths,
  readStoredLibraryAllLibraries,
} from './lib/library-routes';
import {
  clearCachedFullLibrarySnapshots,
  setMemoryAllLibrariesSnapshot,
} from './lib/library-snapshot-idb';
import { invalidateCatalogQueries } from './lib/query-client';
import { isNativeAndroid, openNativeServerSettings } from './lib/native-bridge';
import { buildOrganizeUrl, type OrganizeTarget } from './lib/organize-route';
import { canUserDownload } from './lib/permissions';
import { createMemoizedLoader, loadHomePage } from './lib/route-preload';
import { summarizeSeriesDownloads } from './lib/series-downloads';
import { resolveEffectiveThemeStyle } from './lib/theme-style';
import { isCustomThemeId, resolveCustomVisualTheme } from './lib/themes';
import { getToastTraySummary } from './lib/toast-stack';
import { useBatchActions } from './lib/useBatchActions';
import { useBookSelection } from './lib/useBookSelection';
import { useElementHeightVar } from './lib/useElementHeightVar';
import { useScanActions } from './lib/useScanActions';
import type { BookSummary, LibrarySummary } from './types/api';

const HomePage = lazy(() => loadHomePage().then((m) => ({ default: m.HomePage })));

const loadSeriesDownloadModal = createMemoizedLoader(
  () => import('./components/library/SeriesDownloadModal')
);
const loadScanModeModal = createMemoizedLoader(() => import('./components/admin/ScanModeModal'));
const loadScanLibrariesModal = createMemoizedLoader(
  () => import('./components/admin/ScanLibrariesModal')
);

const SeriesDownloadModal = lazy(() =>
  loadSeriesDownloadModal().then((m) => ({ default: m.SeriesDownloadModal }))
);
const ScanModeModal = lazy(() => loadScanModeModal().then((m) => ({ default: m.ScanModeModal })));
const ScanLibrariesModal = lazy(() =>
  loadScanLibrariesModal().then((m) => ({ default: m.ScanLibrariesModal }))
);

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'audiobook_sidebar_collapsed';

const NOOP_WORKSPACE_BRIDGE: WorkspaceExternalBridge = {
  hasScanningLibraries: () => false,
  upsertEmbedJob: () => {},
  refreshRunningEmbedJobs: () => {},
  syncServerBatchJobs: () => {},
  refreshRunningScans: () => {},
  handleScanProgressEvent: () => {},
  handleBatchProgressEvent: () => {},
  handleBatchJobsDismissedEvent: () => {},
  refreshAndroidApk: () => {},
  applyAndroidApkUpdate: () => {},
  refreshWebVersion: () => {},
  refreshInboxCount: () => {},
};

function LibraryWorkspace() {
  const { user, sessionId, logout, refreshUser, savedAccounts, switchAccount, removeSavedAccount } =
    useAuth();
  const player = usePlayerShallow((s) => ({
    book: s.book,
    currentTrack: s.currentTrack,
    isPlaying: s.isPlaying,
    playbackError: s.playbackError,
    clearPlaybackError: s.clearPlaybackError,
    playBook: s.playBook,
    togglePlay: s.togglePlay,
    closePlayer: s.closePlayer,
    dismissBooksWithoutSync: s.dismissBooksWithoutSync,
    subscribeProgress: s.subscribeProgress,
    applyRemoteProgress: s.applyRemoteProgress,
    applyRemotePreferences: s.applyRemotePreferences,
    handleRemoteBookmarksUpdated: s.handleRemoteBookmarksUpdated,
    updateActiveBookMetadata: s.updateActiveBookMetadata,
    refreshActiveBookMetadata: s.refreshActiveBookMetadata,
    pageTransitionMs: s.pageTransitionMs,
    uiLocale: s.uiLocale,
    theme: s.theme,
    customThemes: s.customThemes,
    favoriteThemes: s.favoriteThemes,
    themeStyle: s.themeStyle,
    appearanceSyncMode: s.appearanceSyncMode,
    remotePreferencesSnapshot: s.remotePreferencesSnapshot,
    customSearchLinks: s.customSearchLinks,
    searchLinksLayout: s.searchLinksLayout,
    searchAllLibraries: s.searchAllLibraries,
    updatePreferences: s.updatePreferences,
    setAppearanceSyncMode: s.setAppearanceSyncMode,
  }));
  const { closePlayer } = usePlayerActions();
  const playerBookIdRef = useRef<string | null>(player.book?.id ?? null);
  playerBookIdRef.current = player.book?.id ?? null;
  const handleReleasePlayerForBookIds = useCallback(
    async (bookIds: string[]) => {
      const activeId = playerBookIdRef.current;
      await releasePlayerIfTargetingBooks(
        { book: activeId ? { id: activeId } : null, closePlayer },
        bookIds
      );
    },
    [closePlayer]
  );
  const downloads = useDownloads();
  const isAdmin = user?.role === 'admin';
  const canDownload = canUserDownload(user);
  const location = useLocation();
  const navigate = useNavigate();
  const topBarRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  useElementHeightVar(topBarRef, '--app-header-height', undefined, '65px');

  const [showScanLibrariesModal, setShowScanLibrariesModal] = useState(false);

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

  const workspaceBridgeRef = useRef<WorkspaceExternalBridge>(NOOP_WORKSPACE_BRIDGE);

  const {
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
    setBooks,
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
    getActiveLibraryId,
    reloadActiveLibrary,
  } = useLibraryWorkspaceData({
    isAdmin,
    sessionId,
    pathname: location.pathname,
    locationState: location.state,
    navigate,
    player,
    logout,
    refreshUser,
    bridgeRef: workspaceBridgeRef,
  });

  const {
    androidApk,
    latestWebVersion,
    nativeAppVersion,
    hasAndroidUpdate,
    hasWebUpdate,
    hasAnyAppUpdate,
    inboxCount,
    refreshWebVersion,
    refreshAndroidApk,
    applyAndroidApkUpdate,
    forceRefreshAndroidApk,
    refreshInboxCount,
    refreshInboxCountRef,
    handleInboxCountChanged,
  } = useAppVersionAndInbox({
    user,
    isAdmin,
    startupReady,
  });

  const {
    scanningLibraryIds,
    scanningLibraryIdsRef,
    setScanningLibraryIds,
    embedJobs,
    cancellingEmbedBookIds,
    batchJobs,
    cancellingBatchJobIds,
    pausingBatchJobIds,
    resumingBatchJobIds,
    retryingBatchJobIds,
    scanProgressList,
    scanProgressListRef,
    setScanProgressList,
    cancellingScanRunIds,
    retryingScanRunIds,
    retryingEmbedJobIds,
    setCancellingScanRunIds,
    setDirectCancellingLibraryIds,
    visibleStandaloneEmbeds,
    downloadToastSummary,
    uploadToastSummary,
    activeScanProgress,
    quickScanning,
    cancellingLibraryIds,
    initialServerJobsHydrated,
    upsertBatchJob,
    syncServerBatchJobs,
    refreshRunningScans,
    upsertEmbedJob,
    dismissEmbedJob,
    refreshRunningEmbedJobs,
    handleStartInboxUpload,
    handleCancelInboxUpload,
    handleDismissInboxUpload,
    handleDismissAllToasts,
    handleLoadScanItems,
    handleCancelEmbed,
    handleCancelBatchJob,
    handlePauseBatchJob,
    handleResumeBatchJob,
    handleRetryBatchJob,
    handleDismissBatchJob,
    handleRetryScan,
    handleRetryEmbed,
    handleDismissScan,
    handleDismissDownloads,
    handleScanProgressEvent,
    handleBatchProgressEvent,
    handleBatchJobsDismissedEvent,
  } = useJobToastTracker({
    userId: user?.id ?? null,
    isAdmin,
    activeLibraryId,
    activeLibrary,
    libraries,
    downloadItems: downloads.items,
    liveConnectedRef,
    loadAllRef,
    loadLibrariesRef,
    refreshInboxCountRef,
    bumpRefreshKey,
    onInboxCountChanged: handleInboxCountChanged,
    onReleasePlayerForBookIds: handleReleasePlayerForBookIds,
  });

  workspaceBridgeRef.current = {
    hasScanningLibraries: () => scanningLibraryIdsRef.current.size > 0,
    upsertEmbedJob,
    refreshRunningEmbedJobs,
    syncServerBatchJobs,
    refreshRunningScans,
    handleScanProgressEvent,
    handleBatchProgressEvent,
    handleBatchJobsDismissedEvent,
    refreshAndroidApk,
    applyAndroidApkUpdate,
    refreshWebVersion,
    refreshInboxCount,
  };

  // UI & modal states
  const [scanModalLibrary, setScanModalLibrary] = useState<LibrarySummary | null>(null);
  const [mobilePlayerDockSlot, setMobilePlayerDockSlot] = useState<HTMLDivElement | null>(null);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [pendingBatchProgressAction, setPendingBatchProgressAction] = useState<
    'mark-finished' | 'reset-progress' | null
  >(null);
  const [showSelectionDownloadModal, setShowSelectionDownloadModal] = useState(false);
  const hasMountedPageRef = useRef(false);

  const closePlayerSilently = useCallback(() => {
    player.closePlayer({ silent: true, persistClosed: false });
  }, [player.closePlayer]);

  const accounts = useWorkspaceAccounts({
    user,
    savedAccounts,
    switchAccount,
    removeSavedAccount,
    hasActivePlayerBook: Boolean(player.book),
    closePlayerSilently,
  });

  // Multi-select & batch action modals
  const [showBatchEdit, setShowBatchEdit] = useState(false);
  const [showBatchDelete, setShowBatchDelete] = useState(false);
  const [singleDeleteBook, setSingleDeleteBook] = useState<BookSummary | null>(null);
  const [quickMatchTarget, setQuickMatchTarget] = useState<QuickMatchTarget | null>(null);
  const [manualMatchTarget, setManualMatchTarget] = useState<ManualMatchTarget | null>(null);
  const [seriesQuickMatchJobs, setSeriesQuickMatchJobs] = useState<Record<string, string>>({});
  const [bookQuickMatchJobs, setBookQuickMatchJobs] = useState<Record<string, string>>({});
  const [importFileMetadataTarget, setImportFileMetadataTarget] =
    useState<ImportFileMetadataTarget | null>(null);
  const [embedSeriesTarget, setEmbedSeriesTarget] = useState<EmbedSeriesTarget | null>(null);
  const openOrganize = useCallback(
    (target: OrganizeTarget) => {
      void navigate(buildOrganizeUrl(target));
    },
    [navigate]
  );
  const openConvert = useCallback(
    (target: ConvertTarget) => {
      void navigate(buildConvertUrl(target));
    },
    [navigate]
  );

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

  const hasBlockingSelectionModal =
    showBatchEdit ||
    showBatchDelete ||
    singleDeleteBook !== null ||
    quickMatchTarget !== null ||
    manualMatchTarget !== null ||
    importFileMetadataTarget !== null ||
    embedSeriesTarget !== null ||
    showSignOutConfirm ||
    pendingBatchProgressAction !== null ||
    showSelectionDownloadModal ||
    scanModalLibrary !== null ||
    showScanLibrariesModal ||
    accounts.addAccountState.open ||
    accounts.pendingRemoveAccount !== null;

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
    setShowBatchEdit(false);
    setShowBatchDelete(false);
    setQuickMatchTarget(null);
    setManualMatchTarget((prev) => (prev?.mode === 'selection' ? null : prev));
    setImportFileMetadataTarget((prev) => (prev?.mode === 'selection' ? null : prev));
    setPendingBatchProgressAction(null);
    setShowSelectionDownloadModal(false);
    setEmbedSeriesTarget(null);
    accounts.setAccountSwitchError(null);
  }, [location.pathname, activeLibraryId, accounts.setAccountSwitchError]);

  const handleSelectLibrary = useCallback(
    (libraryId: string) => {
      persistActiveLibraryId(libraryId);
      const nextPaths = libraryPaths(libraryId);
      const section = extractLibrarySection(location.pathname);

      if (location.pathname === '/organize') {
        void navigate(`/organize?scope=library&libraryId=${encodeURIComponent(libraryId)}`);
      } else if (section === 'books') {
        void navigate(`${nextPaths.books}${location.search}`);
      } else if (section === 'series') {
        void navigate(nextPaths.series);
      } else if (section === 'authors') {
        void navigate(nextPaths.authors);
      } else if (section === 'narrators') {
        void navigate(nextPaths.narrators);
      } else if (section === 'issues') {
        void navigate(nextPaths.issues);
      } else if (section === 'search') {
        void navigate(`${nextPaths.search}${location.search}`);
      } else {
        void navigate(nextPaths.home);
      }
    },
    [location.pathname, location.search, navigate, persistActiveLibraryId]
  );

  const {
    handleScanLibrary,
    handleScanAllLibraries,
    handleScanLibraries,
    handleCancelScan,
    handleCancelLibraryScan,
  } = useScanActions({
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

  const isWorkspaceLoading = computeIsWorkspaceLoading({
    pathname: location.pathname,
    loading,
    activeLibraryId,
    loadedLibraryId,
    hasFullLibraryData,
    hasActiveLibrary: Boolean(activeLibrary),
    librariesLoaded,
    hasCachedAuthors: authorsList.length > 0,
    hasCachedNarrators: narratorsList.length > 0,
    hasError: Boolean(error),
    isAllLibrariesBooksRoute: libraries.length > 1 && readStoredLibraryAllLibraries(),
  });

  const isPendingHomeRedirect = location.pathname === '/' && activeLibraryId !== null;
  const isWorkspaceContentReady = !isWorkspaceLoading && !isPendingHomeRedirect;

  useEffect(() => {
    if (!isWorkspaceContentReady) return;
    hasMountedPageRef.current = true;
  }, [isWorkspaceContentReady]);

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

  useEffect(() => {
    if (selectedIds.size === 0) {
      setShowSelectionDownloadModal(false);
      setShowBatchEdit(false);
      setShowBatchDelete(false);
      setQuickMatchTarget((prev) => (prev?.mode === 'selection' ? null : prev));
      setManualMatchTarget((prev) => (prev?.mode === 'selection' ? null : prev));
      setImportFileMetadataTarget((prev) => (prev?.mode === 'selection' ? null : prev));
      setPendingBatchProgressAction(null);
    }
  }, [selectedIds.size]);

  const selectionDownloadSummary = useMemo(
    () =>
      selectedBooks.length > 0
        ? summarizeSeriesDownloads(selectedBooks, downloads.getDownload, false)
        : null,
    [selectedBooks, downloads]
  );

  const selectionBatchActions: SelectionBatchActions = useMemo(
    () => ({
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
      onOpenBatchEdit: () => {
        if (selectedBooks.length === 1) {
          const book = selectedBooks[0]!;
          clearSelection();
          void navigate(`/books/${book.id}`, {
            state: { bookSummary: book, openEditMetadata: true },
          });
          return;
        }
        setShowBatchEdit(true);
      },
      onOpenBatchDelete: () => setShowBatchDelete(true),
      onOpenQuickMatch: () => setQuickMatchTarget({ mode: 'selection' }),
      onOpenManualMatch: () => setManualMatchTarget({ mode: 'selection' }),
      onRefreshRatings: () => {
        if (selectedIds.size === 0) return;
        void batchApi
          .batchRefreshRatings({
            bookIds: Array.from(selectedIds),
            region: readStoredAudibleRegion(),
          })
          .then((job) => upsertBatchJob(job))
          .catch(() => {});
      },
      onOpenOrganize: () => openOrganize({ mode: 'selection', books: selectedBooks }),
      onOpenConvert: selectedBooks.some((b) => b.hasAudio !== false)
        ? () =>
            openConvert({
              mode: 'selection',
              books: selectedBooks.filter((b) => b.hasAudio !== false),
            })
        : undefined,
      onQuickEmbed: selectedBooks.some((b) => b.hasAudio !== false)
        ? () => void handleBatchQuickEmbed()
        : undefined,
      onRescan: () => void handleBatchRescan(),
      onDownload: () => void handleBatchDownload(),
      onOpenOfflineDownload: () => setShowSelectionDownloadModal(true),
      onCancelOfflineDownloads: () => {
        if (selectionDownloadSummary) {
          void downloads.cancelDownloads(selectionDownloadSummary.activeBooks.map((b) => b.id));
        }
      },
    }),
    [
      allVisibleSelected,
      batchBusyAction,
      canDownload,
      clearSelection,
      currentVisibleBooks.length,
      downloads,
      handleBatchDownload,
      handleBatchQuickEmbed,
      handleBatchRescan,
      handleSelectAllVisible,
      isAdmin,
      navigate,
      openConvert,
      openOrganize,
      selectedBooks,
      selectedIds,
      selectionDownloadSummary,
      selectionProgress,
      upsertBatchJob,
    ]
  );

  const { close: closeTasksTray } = useContext(TasksTrayActionsContext);
  const tasksUserIdRef = useRef<string | null>(user?.id ?? null);

  useEffect(() => {
    const nextUserId = user?.id ?? null;
    if (tasksUserIdRef.current !== nextUserId) {
      tasksUserIdRef.current = nextUserId;
      closeTasksTray();
    }
  }, [user?.id, closeTasksTray]);

  const toastTraySummaryParams = useMemo(
    () => ({
      jobs: batchJobs,
      scans: scanProgressList,
      embeds: visibleStandaloneEmbeds,
      downloadSummary: downloadToastSummary,
      uploadSummary: uploadToastSummary,
    }),
    [batchJobs, scanProgressList, visibleStandaloneEmbeds, downloadToastSummary, uploadToastSummary]
  );

  const toastTraySummary = useMemo(
    () => getToastTraySummary(toastTraySummaryParams),
    [toastTraySummaryParams]
  );

  useEffect(() => {
    if (toastTraySummary.hasAny) {
      void loadBatchJobToast();
    } else {
      closeTasksTray();
    }
  }, [toastTraySummary.hasAny, closeTasksTray]);

  const prevTasksPathnameRef = useRef(location.pathname);
  useEffect(() => {
    if (prevTasksPathnameRef.current !== location.pathname) {
      prevTasksPathnameRef.current = location.pathname;
      closeTasksTray();
    }
  }, [location.pathname, closeTasksTray]);

  const jobActions = useWorkspaceJobActions({
    isAdmin,
    activeLibraryId,
    downloadToastSummary,
    upsertBatchJob,
    handleCancelBatchJob,
    handleCancelScan,
    handleCancelEmbed,
    handleRetryBatchJob,
    handleRetryScan,
    handleRetryEmbed,
    cancelDownloads: downloads.cancelDownloads,
    cancelDownload: downloads.cancelDownload,
    downloadBook: downloads.downloadBook,
    setTrackedBooks,
    bumpRefreshKey,
  });

  const sharedBatchJobToastProps = {
    jobs: batchJobs,
    scans: scanProgressList,
    embeds: visibleStandaloneEmbeds,
    embedsByBookId: embedJobs,
    isAdmin,
    cancellingScanRunIds,
    cancellingBatchJobIds,
    cancellingEmbedBookIds,
    pausingBatchJobIds,
    resumingBatchJobIds,
    retryingBatchJobIds,
    retryingScanRunIds,
    retryingEmbedJobIds,
    onDismiss: handleDismissBatchJob,
    onCancelJob: isAdmin ? jobActions.handleCancelJobCallback : undefined,
    onPauseJob: handlePauseBatchJob,
    onResumeJob: handleResumeBatchJob,
    onRetryJob: jobActions.handleRetryJobCallback,
    undoBatchStatusById: jobActions.undoBatchStatusById,
    onUndoRecycleBatch: isAdmin ? jobActions.handleUndoRecycleBatchCallback : undefined,
    onDismissScan: handleDismissScan,
    onCancelScan: isAdmin ? jobActions.handleCancelScanCallback : undefined,
    onRetryScan: isAdmin ? jobActions.handleRetryScanCallback : undefined,
    onDismissEmbed: dismissEmbedJob,
    onCancelEmbed: isAdmin ? jobActions.handleCancelEmbedCallback : undefined,
    onRetryEmbed: isAdmin ? jobActions.handleRetryEmbedCallback : undefined,
    downloadSummary: downloadToastSummary,
    onCancelAllDownloads: jobActions.handleCancelAllDownloadsCallback,
    onCancelDownload: jobActions.handleCancelDownloadCallback,
    onRetryDownload: jobActions.handleRetryDownloadCallback,
    onDismissDownloads: handleDismissDownloads,
    uploadSummary: uploadToastSummary,
    onCancelUpload: handleCancelInboxUpload,
    onDismissUpload: handleDismissInboxUpload,
    onDismissAll: handleDismissAllToasts,
    onLoadScanItems: isAdmin ? handleLoadScanItems : undefined,
  };

  const homeElement = (
    <HomePage
      libraries={libraries}
      activeLibrary={activeLibrary}
      activeLibraryId={activeLibraryId}
      books={books}
      seriesList={seriesList}
      trackedBooks={trackedBooks}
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
      onOpenAddLibrary={() => navigate('/libraries/new')}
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

  const handleToggleSidebarCollapse = useCallback(() => {
    setSidebarCollapsed((v) => !v);
  }, []);

  const sidebarCounts = useMemo(
    () => ({
      books: books.length,
      series: seriesList.filter((s) => s.bookCount > 0).length,
      authors: authorsList.length,
      downloads: downloads.downloadedCount,
      inbox: inboxCount,
      issues: issuesCount,
    }),
    [
      books.length,
      seriesList,
      authorsList.length,
      downloads.downloadedCount,
      inboxCount,
      issuesCount,
    ]
  );

  const effectiveThemeStyle = useMemo(() => {
    const matchedCustom = isCustomThemeId(player.theme)
      ? resolveCustomVisualTheme(player.theme, player.customThemes)
      : null;
    return resolveEffectiveThemeStyle(player.themeStyle, matchedCustom?.style);
  }, [player.theme, player.customThemes, player.themeStyle]);

  return (
    <HeaderBackProvider>
      <PageAmbientProvider
        enabled={effectiveThemeStyle.pageAmbientBackdrop}
        intensity={effectiveThemeStyle.pageAmbientIntensity}
        size={effectiveThemeStyle.pageAmbientSize}
        position={effectiveThemeStyle.pageAmbientPosition}
      >
        <div className="relative isolate min-h-screen bg-stone-950 text-stone-100">
          <PageAmbientBackdrop />
          {/* Top Navbar */}
          <div ref={topBarRef} className="sticky top-0 z-30">
            <AppHeader
              homePath={paths.home}
              pathname={location.pathname}
              sidebarCollapsed={sidebarCollapsed}
              liveConnected={liveConnected}
              libraries={libraries}
              activeLibrary={activeLibrary}
              books={books}
              seriesList={seriesList}
              authorsList={authorsList}
              narratorsList={narratorsList}
              trackedBooks={trackedBooks}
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
              onAddLibrary={() => navigate('/libraries/new')}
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
              onQuickScan={() => setShowScanLibrariesModal(true)}
              user={user}
              switchableAccounts={accounts.switchableAccounts}
              onSwitchAccount={accounts.handleSwitchAccount}
              onAddAccount={accounts.handleAddAccount}
              onRemoveSavedAccount={accounts.handleRemoveSavedAccount}
              onOpenAdmin={() => navigate('/admin')}
              onOpenChangelog={() => navigate('/changelog')}
              onOpenSettings={() => navigate('/settings')}
              onOpenThemes={() => navigate('/themes')}
              onOpenNotes={() => navigate('/notes')}
              onChangeServer={isNativeAndroid() ? openNativeServerSettings : undefined}
              onLogout={() => setShowSignOutConfirm(true)}
              tasksSlot={
                toastTraySummary.hasAny ? (
                  <ConnectedHeaderTasksButton
                    userId={user?.id ?? null}
                    summaryParams={toastTraySummaryParams}
                  >
                    <AppErrorBoundary
                      resetKey="tasks-tray"
                      suppressReload
                      fallback={
                        <div className="p-3 text-xs text-stone-400">
                          Tasks panel unavailable offline.
                        </div>
                      }
                    >
                      <Suspense
                        fallback={
                          <div className="flex flex-col">
                            <div className="flex items-center justify-between border-b border-stone-800/80 px-3 py-1.5">
                              <h2 className="text-xs font-semibold text-stone-100">Tasks</h2>
                            </div>
                            <div className="space-y-2 p-3">
                              <div className="h-14 animate-pulse rounded-xl bg-stone-900/80" />
                            </div>
                          </div>
                        }
                      >
                        <ConnectedBatchJobToast
                          {...sharedBatchJobToastProps}
                          onCloseTray={closeTasksTray}
                        />
                      </Suspense>
                    </AppErrorBoundary>
                  </ConnectedHeaderTasksButton>
                ) : undefined
              }
            />
          </div>

          {/* Body: Collapsible left sidebar + Routed pages */}
          <div className="flex flex-col md:flex-row">
            <Sidebar
              activeLibraryId={activeLibraryId}
              collapsed={sidebarCollapsed}
              isAdmin={isAdmin}
              showDownloads={canDownload || downloads.downloadedCount > 0}
              counts={sidebarCounts}
              onToggleCollapse={handleToggleSidebarCollapse}
              onMobilePlayerSlotChange={setMobilePlayerDockSlot}
            />

            <main
              ref={mainRef}
              className="relative min-w-0 flex-1 overflow-x-clip px-4 pt-6 sm:px-6 lg:px-8"
              style={{
                paddingBottom: player.book
                  ? 'calc(var(--app-bottom-nav-height, 0px) + var(--app-player-height, 132px) + 1.5rem)'
                  : 'calc(var(--app-bottom-nav-height, 0px) + 2.5rem)',
              }}
            >
              <OfflineBanner />
              {accounts.accountSwitchError && (
                <div
                  role="alert"
                  className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
                >
                  <span>{accounts.accountSwitchError}</span>
                  <button
                    type="button"
                    onClick={() => accounts.setAccountSwitchError(null)}
                    className="rounded-lg p-1 text-rose-300/80 transition hover:bg-rose-500/20 hover:text-rose-200"
                    aria-label="Dismiss account switch error"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
              {error && (
                <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
                  {error}
                </div>
              )}
              {isWorkspaceLoading ? (
                <PageLoadingPlaceholder
                  active={true}
                  variant={inferLoadingSkeletonVariant(location.pathname)}
                />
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
                  <AppErrorBoundary resetKey={location.pathname}>
                    <Suspense
                      fallback={
                        <PageLoadingPlaceholder
                          active={true}
                          variant={inferLoadingSkeletonVariant(location.pathname)}
                        />
                      }
                    >
                      <WorkspaceRoutes
                        homeElement={homeElement}
                        activeLibraryId={activeLibraryId}
                        activeLibrary={activeLibrary}
                        libraries={libraries}
                        librariesLoaded={librariesLoaded}
                        books={books}
                        catalogBooks={catalogBooks}
                        progressOverrides={progressOverrides}
                        seriesList={seriesList}
                        authorsList={authorsList}
                        narratorsList={narratorsList}
                        trackedBooks={trackedBooks}
                        onRemoveTrackedBook={
                          isAdmin ? jobActions.handleRemoveTrackedBook : undefined
                        }
                        missingBooks={missingBooks}
                        orphanedMissingTracks={orphanedMissingTracks}
                        booksWithMissingTracks={booksWithMissingTracks}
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
                        scanningLibraryIds={scanningLibraryIds}
                        cancellingLibraryIds={cancellingLibraryIds}
                        nativeAppVersion={nativeAppVersion}
                        latestWebVersion={latestWebVersion}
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
                        onSetManualMatchTarget={setManualMatchTarget}
                        onCancelQuickMatchBook={isAdmin ? handleCancelQuickMatchBook : undefined}
                        onCancelQuickMatchSeries={
                          isAdmin ? handleCancelQuickMatchSeries : undefined
                        }
                        onSetEmbedSeriesTarget={setEmbedSeriesTarget}
                        onOpenOrganize={openOrganize}
                        onOpenConvert={openConvert}
                        onOrganizeLibraryUpdated={(saved) => {
                          invalidatePendingLibrariesLoad();
                          setLibraries((prev) => {
                            const exists = prev.some((l) => l.id === saved.id);
                            return exists
                              ? prev.map((l) => (l.id === saved.id ? saved : l))
                              : [...prev, saved];
                          });
                          if (saved.id === activeLibraryId) {
                            void loadAll();
                          }
                          void loadLibraries();
                          bumpRefreshKey();
                        }}
                        onOrganizeBooksChanged={() => {
                          void loadAll();
                          bumpRefreshKey();
                        }}
                        onOrganizeStarted={(job, wasSelection) => {
                          if (wasSelection) {
                            clearSelection();
                          }
                          upsertBatchJob(job);
                        }}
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
                          bumpRefreshKey();
                        }}
                        onProgressChanged={applyProgressUpdate}
                        onEntityUpdated={() => void loadAll()}
                        onBatchJobStarted={upsertBatchJob}
                        onAuthorsChanged={() => {
                          void loadAll();
                          bumpRefreshKey();
                        }}
                        onAuthorsMerged={(mergedIds) => {
                          if (mergedIds.length > 0) {
                            const removed = new Set(mergedIds);
                            setAuthorsList((prev) => prev.filter((a) => !removed.has(a.id)));
                          }
                        }}
                        onNarratorsMerged={(mergedIds) => {
                          if (mergedIds.length > 0) {
                            const removed = new Set(mergedIds);
                            setNarratorsList((prev) => prev.filter((n) => !removed.has(n.id)));
                          }
                        }}
                        onLibraryChanged={() => {
                          void loadLibraries();
                          void loadAll();
                          bumpRefreshKey();
                        }}
                        onStartInboxUpload={(files, options) =>
                          void handleStartInboxUpload(files, options)
                        }
                        onInboxCountChanged={handleInboxCountChanged}
                        onForceRefreshAndroidApk={forceRefreshAndroidApk}
                        onSelectLibrary={handleSelectLibrary}
                        onAddLibrary={() => navigate('/libraries/new')}
                        onEditLibrary={(lib) =>
                          navigate(`/libraries/${encodeURIComponent(lib.id)}/edit`)
                        }
                        onLibrarySaved={(saved, isNew) => {
                          invalidatePendingLibrariesLoad();
                          setLibraries((prev) => {
                            const exists = prev.some((l) => l.id === saved.id);
                            return exists
                              ? prev.map((l) => (l.id === saved.id ? saved : l))
                              : [...prev, saved];
                          });
                          if (isNew) {
                            persistActiveLibraryId(saved.id);
                            void navigate(libraryPaths(saved.id).home, { replace: true });
                          } else {
                            if (saved.id === activeLibraryId) {
                              void loadAll();
                            }
                            if (window.history.length > 1) {
                              void navigate(-1);
                            } else {
                              void navigate('/admin', { replace: true });
                            }
                          }
                          void loadLibraries();
                          bumpRefreshKey();
                        }}
                        onLibrariesUpdated={(updatedLibs) => {
                          const byId = new Map(updatedLibs.map((l) => [l.id, l]));
                          invalidatePendingLibrariesLoad();
                          setLibraries((prev) => prev.map((l) => byId.get(l.id) ?? l));
                          void loadLibraries();
                        }}
                        onScanLibrary={(lib) => setScanModalLibrary(lib)}
                        onCancelScanLibrary={(lib) => void handleCancelLibraryScan(lib)}
                        onLibrariesReordered={(ordered) => {
                          invalidatePendingLibrariesLoad();
                          setLibraries(ordered);
                        }}
                        onLibraryDeleted={(deletedId) => {
                          if (player.book?.libraryId === deletedId) {
                            void releasePlayerIfTargetingBooks(player, [player.book.id]);
                          }
                          const remaining = libraries.filter((l) => l.id !== deletedId);
                          invalidatePendingLibrariesLoad();
                          setLibraries(remaining);
                          setMemoryAllLibrariesSnapshot(null);
                          void clearCachedFullLibrarySnapshots();
                          invalidateCatalogQueries({ includeLibraries: true });
                          if (activeLibraryId === deletedId) {
                            persistActiveLibraryId(remaining[0]?.id ?? null);
                          }
                          void loadLibraries();
                        }}
                      />
                    </Suspense>
                  </AppErrorBoundary>
                </PageTransition>
              )}
            </main>
          </div>

          {/* Persistent Audio Player Bar */}
          <PlayerBar mobileDockSlot={mobilePlayerDockSlot} />

          {/* Transient Sonner notifications for background tasks */}
          <TaskSonnerBridge
            userId={user?.id ?? null}
            summaryParams={toastTraySummaryParams}
            hasAnyTasks={toastTraySummary.hasAny}
            initialServerJobsHydrated={initialServerJobsHydrated}
            onUndoRecycleBatch={isAdmin ? jobActions.handleUndoRecycleBatchCallback : undefined}
          />

          {/* Optional Reload / Blink Diagnostics Toast */}
          <ConnectedReloadDiagnosticToast />

          {showSelectionDownloadModal && selectedBooks.length > 0 && (
            <AppErrorBoundary resetKey="selection-download-modal" fallback={null} suppressReload>
              <Suspense fallback={null}>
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
              </Suspense>
            </AppErrorBoundary>
          )}

          <AppErrorBoundary resetKey={location.pathname} fallback={null} suppressReload>
            <WorkspaceModals
              isAdmin={isAdmin}
              isNative={isNativeAndroid()}
              user={user}
              activeLibraryId={activeLibraryId}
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
                bumpRefreshKey();
              }}
              showBatchDelete={showBatchDelete}
              singleDeleteBook={singleDeleteBook}
              onCloseBatchDelete={() => {
                setShowBatchDelete(false);
                setSingleDeleteBook(null);
              }}
              onBatchDeleteStarted={(job) => {
                const targetIds = new Set(
                  singleDeleteBook ? [singleDeleteBook.id] : selectedBooks.map((b) => b.id)
                );
                const wasSingle = singleDeleteBook !== null;
                setShowBatchDelete(false);
                setSingleDeleteBook(null);
                if (!wasSingle) {
                  clearSelection();
                }
                upsertBatchJob(job);
                const activeDetailMatch = location.pathname.match(/^\/books\/([^/]+)/);
                if (activeDetailMatch?.[1] && targetIds.has(activeDetailMatch[1])) {
                  void navigate(paths.books, { replace: true });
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
              manualMatchTarget={manualMatchTarget}
              onCloseManualMatch={() => setManualMatchTarget(null)}
              onManualMatchSaved={(result) => {
                const wasSelection = manualMatchTarget?.mode === 'selection';
                setManualMatchTarget(null);
                if (wasSelection) {
                  clearSelection();
                }
                if (result.items.length > 0) {
                  const map = new Map(result.items.map((b) => [b.id, b]));
                  setBooks((prev) => prev.map((b) => map.get(b.id) ?? b));
                  const updatedActive = player.book ? map.get(player.book.id) : undefined;
                  if (updatedActive) {
                    player.updateActiveBookMetadata(updatedActive);
                  }
                }
                void loadAll();
                bumpRefreshKey();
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
              showSignOutConfirm={showSignOutConfirm}
              onCloseSignOutConfirm={() => setShowSignOutConfirm(false)}
              onConfirmSignOut={async () => {
                if (player.book) {
                  closePlayerSilently();
                }
                clearWorkspaceSessionCaches();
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
              addAccountState={accounts.addAccountState}
              onBeforeAddAccountSwitch={() => {
                clearWorkspaceSessionCaches();
                if (player.book) {
                  closePlayerSilently();
                }
              }}
              onCloseAddAccount={() => accounts.setAddAccountState({ open: false })}
              pendingRemoveAccount={accounts.pendingRemoveAccount}
              onCloseRemoveAccount={() => accounts.setPendingRemoveAccount(null)}
              onConfirmRemoveAccount={accounts.handleConfirmRemoveAccount}
            />

            {scanModalLibrary !== null && (
              <Suspense fallback={null}>
                <ScanModeModal
                  isOpen={true}
                  scopeLabel={`"${scanModalLibrary.name}"`}
                  isBusy={
                    scanningLibraryIds.has(scanModalLibrary.id) ||
                    (scanModalLibrary.id === activeLibrary?.id && quickScanning)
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
              </Suspense>
            )}

            {showScanLibrariesModal && (
              <Suspense fallback={null}>
                <ScanLibrariesModal
                  isOpen={true}
                  libraries={libraries}
                  activeLibraryId={activeLibraryId}
                  scanningLibraryIds={scanningLibraryIds}
                  isAllScanning={scanProgressList.some(
                    (s) =>
                      s.libraryId === null &&
                      (s.phase === 'discovering' ||
                        s.phase === 'scanning' ||
                        s.phase === 'finalizing')
                  )}
                  onClose={() => setShowScanLibrariesModal(false)}
                  onConfirm={({ all, libraries: selected }) => {
                    setShowScanLibrariesModal(false);
                    if (all) {
                      void handleScanAllLibraries(libraries.map((lib) => lib.id));
                    } else {
                      const toScan = selected.filter((lib) => !scanningLibraryIds.has(lib.id));
                      if (toScan.length > 0) {
                        void handleScanLibraries(toScan);
                      }
                    }
                  }}
                />
              </Suspense>
            )}
          </AppErrorBoundary>
        </div>
      </PageAmbientProvider>
    </HeaderBackProvider>
  );
}

export default function AuthenticatedAppShell() {
  useEffect(() => installFloatingPopupScrollContainment(), []);

  return (
    <DownloadsProvider>
      <PlayerProvider>
        <TasksTrayProvider>
          <LibraryWorkspace />
        </TasksTrayProvider>
      </PlayerProvider>
    </DownloadsProvider>
  );
}
