import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Database,
  Download,
  History,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ProgressActionConfirmModal,
  type ProgressConfirmAction,
} from '../components/batch/ProgressActionConfirmModal';
import { BookAudioTracksAccordion } from '../components/book-detail/BookAudioTracksAccordion';
import { BookBookmarksAccordion } from '../components/book-detail/BookBookmarksAccordion';
import { BookChaptersAccordion } from '../components/book-detail/BookChaptersAccordion';
import { BookEbookModals, useBookEbookActions } from '../components/book-detail/BookEbookModals';
import { BookExternalAiSection } from '../components/book-detail/BookExternalAiSection';
import { BookFileInfoAccordion } from '../components/book-detail/BookFileInfoAccordion';
import { BookHeroSection } from '../components/book-detail/BookHeroSection';
import { BookLibraryFilesAccordion } from '../components/book-detail/BookLibraryFilesAccordion';
import { BookMetadataGrid } from '../components/book-detail/BookMetadataGrid';
import { BookUserReviewSection } from '../components/book-detail/BookUserReviewSection';
import { BookVersionsSection } from '../components/book-detail/BookVersionsSection';
import { useBookDetailFiles } from '../components/book-detail/useBookDetailFiles';
import { DownloadUpdateModal } from '../components/downloads/DownloadUpdateModal';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { AddToCollectionModal } from '../components/library/AddToCollectionModal';
import { BookExternalLinksMenu } from '../components/library/BookExternalLinksMenu';
import { BookManageMenu } from '../components/library/BookManageMenu';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { BookDescriptionAccordion } from '../components/book-detail/BookDescriptionAccordion';
import { isEpubEbook } from '../lib/ebook-formats';
import { useAuth } from '../context/AuthContext';
import {
  useDownloadEntry,
  useDownloadProgress,
  useDownloadsStore,
  useIsOnline,
} from '../context/DownloadsContext';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { usePageAmbientCover } from '../context/PageAmbientContext';
import { usePlayerShallow, usePlayerTime } from '../context/PlayerContext';
import { releaseActivePlayerIfTargetingBooks } from '../context/player/release-audio-handle';
import { ApiError, api } from '../lib/api';
import { useAppRefresh } from '../lib/app-refresh';
import { buildBookTimeline, resolveBookPosition } from '../lib/chapters';
import {
  resolveClientTarget,
  triggerOpenClientFolder,
  useClientFolderPreferences,
} from '../lib/client-paths';
import { buildCoverUrl } from '../lib/cover-url';
import { syncStickyHeaderScrollProgress } from '../lib/sticky-header-scroll';
import {
  clearSessionDetailCache,
  readSessionDetail,
  removeSessionDetail,
  writeSessionDetail,
} from '../lib/detail-session-cache';
import { readStoredAudibleRegion, writeStoredAudibleRegion } from '../lib/external-links';
import { formatClock, formatRelativeTime } from '../lib/format';
import { libraryPaths } from '../lib/library-routes';
import { getNativeOfflineBookDetail, isNativeAndroid } from '../lib/native-bridge';
import { getOfflineBook } from '../lib/offline-db';
import { canUserDownload } from '../lib/permissions';
import { getBookOverallPositionSec, isBookInProgress } from '../lib/progress';
import {
  BOOK_DETAIL_PREFETCH_STALE_MS,
  bookSessionKey,
  trackedBookDetailQueryOptions,
} from '../lib/queries/detail-queries';
import { invalidateProgressQueries, useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type {
  AudibleRegion,
  BatchJob,
  BookDetail,
  Bookmark,
  BookSummary,
  EmbedJob,
  LibrarySummary,
  Progress,
  TrackedBookSummary,
} from '../types/api';

interface BookDetailPageProps {
  trackedBookMode?: boolean;
  activeLibraryId: string | null;
  libraries: LibrarySummary[];
  coverVersions: Record<string, number>;
  refreshKey: number;
  lookupBookSummary?: (bookId: string) => BookSummary | null;
  embedJobs: Record<string, EmbedJob>;
  runningQuickMatchBookIds?: Set<string>;
  cancellableQuickMatchBookIds?: Set<string>;
  cancellingQuickMatchBookIds?: Set<string>;
  analyzingLoudnessBookIds?: Set<string>;
  onEmbedJobUpdate: (job: EmbedJob) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
  onQuickMatchBook?: (book: BookSummary) => void;
  onCancelQuickMatchBook?: (bookId: string) => void;
  onOrganizeBook?: (book: BookSummary) => void;
  onConvertBook?: (book: BookSummary, sourceVersionId?: string | null) => void;
  onDeleteBook?: (book: BookSummary) => void;
  onOpenClientFolderSetup?: () => void;
  onBookLoaded?: (book: BookDetail) => void;
  onBookUpdated: (book: BookSummary, coverChanged?: boolean) => void;
  onBookPurged?: (title: string) => void;
  onProgressChanged: (progress: Progress) => void;
  onEntityUpdated?: () => void;
}

const LazyBookMetadataEditor = lazy(() =>
  import('../components/book-detail/BookMetadataEditor').then((m) => ({
    default: m.BookMetadataEditor,
  }))
);
const LazyTrackedBookDetailView = lazy(() =>
  import('../components/book-detail/TrackedBookDetailView').then((m) => ({
    default: m.TrackedBookDetailView,
  }))
);
const LazyChapterEditorModal = lazy(() =>
  import('../components/book-detail/ChapterEditorModal').then((m) => ({
    default: m.ChapterEditorModal,
  }))
);
const LazyMetadataInspectorAccordion = lazy(() =>
  import('../components/library/MetadataInspectorAccordion').then((m) => ({
    default: m.MetadataInspectorAccordion,
  }))
);
const LazyBookHistoryAccordion = lazy(() =>
  import('../components/library/BookHistoryModal').then((m) => ({
    default: m.BookHistoryAccordion,
  }))
);
const LazyBookPathHistoryModal = lazy(() =>
  import('../components/library/BookPathHistoryModal').then((m) => ({
    default: m.BookPathHistoryModal,
  }))
);
const LazyEmbedMetadataModal = lazy(() =>
  import('../components/library/EmbedMetadataModal').then((m) => ({
    default: m.EmbedMetadataModal,
  }))
);

function CurrentPlaybackClock() {
  const { overallTime } = usePlayerTime();
  return <>{formatClock(overallTime)}</>;
}

export function BookDetailPage({
  trackedBookMode = false,
  activeLibraryId,
  libraries,
  coverVersions,
  refreshKey,
  lookupBookSummary,
  embedJobs,
  runningQuickMatchBookIds,
  cancellableQuickMatchBookIds,
  cancellingQuickMatchBookIds,
  analyzingLoudnessBookIds,
  onEmbedJobUpdate,
  onBatchJobStarted,
  onQuickMatchBook,
  onCancelQuickMatchBook,
  onOrganizeBook,
  onConvertBook,
  onDeleteBook,
  onOpenClientFolderSetup,
  onBookLoaded,
  onBookUpdated,
  onBookPurged,
  onProgressChanged,
  onEntityUpdated,
}: BookDetailPageProps) {
  const { id: bookId } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useAppQueryClient();
  const player = usePlayerShallow((s) => ({
    bookId: s.book?.id ?? null,
    activeVersionId: s.book?.activeVersionId ?? null,
    currentTrack: s.currentTrack,
    customSearchLinks: s.customSearchLinks,
    searchLinksLayout: s.searchLinksLayout,
    updatePreferences: s.updatePreferences,
    subscribeProgress: s.subscribeProgress,
    subscribeBookmarks: s.subscribeBookmarks,
    dismissBooksWithoutSync: s.dismissBooksWithoutSync,
    createBookmark: s.createBookmark,
    updateBookmark: s.updateBookmark,
    deleteBookmark: s.deleteBookmark,
    jumpToBookmark: s.jumpToBookmark,
    playBook: s.playBook,
    selectTrack: s.selectTrack,
    updateActiveBookMetadata: s.updateActiveBookMetadata,
    closePlayer: s.closePlayer,
  }));
  const isAdmin = user?.role === 'admin';
  const canDownload = canUserDownload(user);

  const [trackedFallbackState, setTrackedFallbackState] = useState<TrackedBookSummary | null>(null);
  const [selectedVersionState, setSelectedVersionState] = useState<{
    bookId: string;
    versionId: string;
  } | null>(null);
  const selectedVersionId =
    bookId && selectedVersionState?.bookId === bookId ? selectedVersionState.versionId : null;
  const setSelectedVersionId = useCallback(
    (versionId: string | null) => {
      setSelectedVersionState(bookId && versionId ? { bookId, versionId } : null);
    },
    [bookId]
  );
  const pendingRemovedBookIdRef = useRef<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const setError = setActionError;
  const [startingLoudness, setStartingLoudness] = useState(false);
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [downloadUpdateModalOpen, setDownloadUpdateModalOpen] = useState(false);
  const [confirmRemoveDownloadOpen, setConfirmRemoveDownloadOpen] = useState(false);
  const dl = useDownloadEntry(bookId ?? '');
  const dlProgress = useDownloadProgress(bookId ?? '');
  const isOnline = useIsOnline();

  const bookQuery = useAppQuery<BookDetail>({
    queryKey: queryKeys.books.detail(bookId ?? '', selectedVersionId),
    queryFn: async ({ signal }) => {
      const targetId = bookId!;
      const versionId = selectedVersionId;
      try {
        const data = await api.getBook(targetId, versionId ?? undefined, { signal });
        if (!versionId && !signal.aborted) {
          writeSessionDetail(bookSessionKey(targetId), data);
        }
        setTrackedFallbackState(null);
        return data;
      } catch (err) {
        if (signal.aborted) throw err;
        if (!versionId) {
          const offlineDetail = isNativeAndroid()
            ? getNativeOfflineBookDetail(targetId)
            : ((await getOfflineBook(targetId))?.detail ?? null);
          if (offlineDetail) {
            if (!signal.aborted) {
              writeSessionDetail(bookSessionKey(targetId), offlineDetail);
            }
            return offlineDetail;
          }
        }
        if (err instanceof ApiError && err.status === 404) {
          try {
            const tb = await api.getTrackedBook(targetId, signal);
            if (!signal.aborted) {
              setTrackedFallbackState(tb);
            }
          } catch {
            // Fall through to standard not-found error
          }
        }
        throw err;
      }
    },
    enabled: Boolean(bookId) && !trackedBookMode,
    staleTime: BOOK_DETAIL_PREFETCH_STALE_MS,
    initialData: () =>
      bookId && !selectedVersionId
        ? readSessionDetail<BookDetail>(bookSessionKey(bookId))
        : undefined,
    initialDataUpdatedAt: 0,
  });

  const trackedQuery = useAppQuery({
    ...trackedBookDetailQueryOptions(bookId ?? ''),
    enabled: Boolean(bookId) && trackedBookMode,
  });

  const detail: BookDetail | null =
    !trackedBookMode && bookQuery.data && bookQuery.data.id === bookId ? bookQuery.data : null;
  const trackedDetail: TrackedBookSummary | null = trackedBookMode
    ? trackedQuery.data && trackedQuery.data.id === bookId
      ? trackedQuery.data
      : null
    : trackedFallbackState && trackedFallbackState.id === bookId
      ? trackedFallbackState
      : null;

  const setTrackedDetail = useCallback(
    (updated: TrackedBookSummary) => {
      if (trackedBookMode && bookId) {
        queryClient.setQueryData(queryKeys.books.trackedDetail(bookId), updated);
      } else {
        setTrackedFallbackState(updated);
      }
    },
    [bookId, queryClient, trackedBookMode]
  );

  const setDetail = useCallback(
    (updater: BookDetail | null | ((prev: BookDetail | null) => BookDetail | null)) => {
      if (!bookId) return;
      const key = queryKeys.books.detail(bookId, selectedVersionId);
      const next = queryClient.setQueryData<BookDetail | undefined>(key, (prev) => {
        const current = prev ?? null;
        const resolved = typeof updater === 'function' ? updater(current) : updater;
        return resolved ?? undefined;
      });
      if (next && next.id === bookId && !selectedVersionId) {
        writeSessionDetail(bookSessionKey(bookId), next);
      }
    },
    [bookId, queryClient, selectedVersionId]
  );

  const loading = trackedBookMode
    ? Boolean(bookId) && trackedQuery.isLoading && !trackedDetail
    : Boolean(bookId) && bookQuery.isLoading && !detail && !trackedDetail;

  const error =
    actionError ??
    (trackedBookMode
      ? trackedQuery.isError && !trackedDetail
        ? trackedQuery.error instanceof ApiError
          ? trackedQuery.error.message
          : 'Tracked book not found'
        : null
      : bookQuery.isError && !detail && !trackedDetail
        ? bookQuery.error instanceof ApiError
          ? bookQuery.error.message
          : 'Failed to load audiobook'
        : null);

  const routeState = location.state as {
    bookSummary?: BookSummary;
    openEditMetadata?: boolean;
  } | null;
  const locationStateSummary = routeState?.bookSummary ?? null;
  const shouldOpenEditMetadata = Boolean(routeState?.openEditMetadata);
  const routeStateSummary =
    locationStateSummary && locationStateSummary.id === bookId ? locationStateSummary : null;
  const summaryFallback =
    !detail && bookId ? (lookupBookSummary?.(bookId) ?? routeStateSummary) : null;
  const summaryPreview = useMemo<BookDetail | null>(() => {
    if (!summaryFallback) return null;
    return {
      ...summaryFallback,
      folderId: null,
      folderFullPath: '',
      relativePath: '',
      fullPath: '',
      pathKind: summaryFallback.isSingleFile ? 'file' : 'folder',
      tracks: [],
      chapters: [],
      bookmarks: [],
    };
  }, [summaryFallback]);
  const displayBook = detail ?? summaryPreview;
  const hasFullDetail = detail !== null;

  const [chaptersOpen, setChaptersOpen] = useState(false);
  const [chapterEditorOpen, setChapterEditorOpen] = useState(false);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [fileInfoOpen, setFileInfoOpen] = useState(false);
  const [metadataInspectorMounted, setMetadataInspectorMounted] = useState(false);
  const [historyAccordionMounted, setHistoryAccordionMounted] = useState(false);

  const [newBookmarkTitle, setNewBookmarkTitle] = useState('');
  const [creatingBookmark, setCreatingBookmark] = useState(false);
  const [editingBookmarkId, setEditingBookmarkId] = useState<string | null>(null);
  const [editingBookmarkTitle, setEditingBookmarkTitle] = useState('');
  const [savingBookmarkId, setSavingBookmarkId] = useState<string | null>(null);
  const [deletingBookmarkId, setDeletingBookmarkId] = useState<string | null>(null);
  const [bookmarkError, setBookmarkError] = useState<string | null>(null);

  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const closeMenu = useCallback(() => setOpenMenuKey(null), []);
  const [metaInspectorTick, setMetaInspectorTick] = useState(0);
  const bumpMetaInspector = useCallback(() => setMetaInspectorTick((n) => n + 1), []);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const {
    tracksOpen,
    setTracksOpen,
    filesOpen,
    setFilesOpen,
    bookFiles,
    bookFilesLoading,
    bookFilesError,
    loadBookFiles,
    refreshOrInvalidateBookFiles,
    resetFilesState,
    audioTrackRows,
    libraryFileRows,
    toggleTrackDir,
    toggleLibraryDir,
    handleToggleSiblingDir,
    deletingFilePath,
    pendingDeleteFile,
    setPendingDeleteFile,
    handleDeleteLibraryFile,
    confirmDeleteLibraryFile,
  } = useBookDetailFiles({
    bookId,
    detail,
    isAdmin,
    refreshKey,
    onDetailUpdated: setDetail,
    onBookUpdated,
    onMetaInspectorBump: bumpMetaInspector,
    onStatusMsg: setStatusMsg,
    onCloseMenu: closeMenu,
  });

  const { prefs: clientFolderPrefs } = useClientFolderPreferences();
  const resolvedClientTarget = useMemo(() => {
    if (!isAdmin || !detail) return null;
    return resolveClientTarget(
      {
        folderId: detail.folderId,
        folderFullPath: detail.folderFullPath,
        relativePath: detail.relativePath,
        pathKind: detail.pathKind,
      },
      libraries
    );
  }, [isAdmin, detail, libraries]);

  const [audibleRegion, setAudibleRegion] = useState<AudibleRegion>(() =>
    readStoredAudibleRegion()
  );
  const handleAudibleRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setAudibleRegion(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);

  // Admin panel & modal state
  const [editing, setEditing] = useState(() => isAdmin && shouldOpenEditMetadata);
  const [showEmbedModal, setShowEmbedModal] = useState(false);
  const [showPathHistoryModal, setShowPathHistoryModal] = useState(false);
  const [purgingBook, setPurgingBook] = useState(false);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = useState(false);
  const prevBookIdRef = useRef<string | undefined>(undefined);
  const activeBookIdRef = useRef<string | undefined>(bookId);
  activeBookIdRef.current = bookId;

  const [progressBusy, setProgressBusy] = useState<'toggle-finished' | 'reset' | null>(null);
  const [pendingProgressAction, setPendingProgressAction] = useState<ProgressConfirmAction | null>(
    null
  );

  const embedJob = bookId ? (embedJobs[bookId] ?? null) : null;
  const isEmbedding = embedJob?.status === 'running';
  const isQuickMatching = Boolean(bookId && runningQuickMatchBookIds?.has(bookId));
  const canCancelQuickMatch = Boolean(bookId && cancellableQuickMatchBookIds?.has(bookId));
  const isCancellingQuickMatch = Boolean(bookId && cancellingQuickMatchBookIds?.has(bookId));

  // Fetch any currently running embed job as a fallback once detail is loaded and SSE hasn't populated it
  useEffect(() => {
    if (!bookId || !isAdmin || !hasFullDetail || embedJob) return;
    let active = true;
    api
      .getEmbedStatus(bookId)
      .then((res) => {
        if (active && res.job && res.job.status === 'running') {
          onEmbedJobUpdate(res.job);
        }
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, [bookId, isAdmin, hasFullDetail, embedJob, onEmbedJobUpdate]);

  useEffect(
    () => () => {
      const pendingRemoved = pendingRemovedBookIdRef.current;
      if (!pendingRemoved) return;
      pendingRemovedBookIdRef.current = null;
      queryClient.removeQueries({ queryKey: queryKeys.books.detailPrefix(pendingRemoved) });
    },
    [queryClient]
  );

  // Reset per-book UI state on bookId switch and eagerly seed from offline-db when uncached
  useEffect(() => {
    if (!bookId) return;
    const isNewBook = prevBookIdRef.current !== bookId;
    prevBookIdRef.current = bookId;

    if (isNewBook) {
      const pendingRemoved = pendingRemovedBookIdRef.current;
      if (pendingRemoved && pendingRemoved !== bookId) {
        pendingRemovedBookIdRef.current = null;
        queryClient.removeQueries({ queryKey: queryKeys.books.detailPrefix(pendingRemoved) });
      }
      setTrackedFallbackState(null);
      setSelectedVersionState(null);
      setActionError(null);
      setEditing(isAdmin && shouldOpenEditMetadata);
      setShowEmbedModal(false);
      setShowPathHistoryModal(false);
      setConfirmPurgeOpen(false);
      setCollectionModalOpen(false);
      setDownloadUpdateModalOpen(false);
      setConfirmRemoveDownloadOpen(false);
      setPendingProgressAction(null);
      setProgressBusy(null);
      setStatusMsg(null);
      setChaptersOpen(false);
      setChapterEditorOpen(false);
      setBookmarksOpen(false);
      setMetadataInspectorMounted(false);
      setHistoryAccordionMounted(false);
      resetFilesState();
      setNewBookmarkTitle('');
      setEditingBookmarkId(null);
      setBookmarkError(null);
      setOpenMenuKey(null);
    }

    if (trackedBookMode) return;
    const existing = queryClient.getQueryData<BookDetail>(queryKeys.books.detail(bookId));
    if (existing) return;

    let active = true;
    const offlinePromise = isNativeAndroid()
      ? Promise.resolve(getNativeOfflineBookDetail(bookId))
      : getOfflineBook(bookId).then((offline) => offline?.detail ?? null);
    void offlinePromise.then((offlineDetail) => {
      if (!active || !offlineDetail) return;
      queryClient.setQueryData<BookDetail>(queryKeys.books.detail(bookId), (prev) => {
        if (prev) return prev;
        writeSessionDetail(bookSessionKey(bookId), offlineDetail);
        return offlineDetail;
      });
      onBookLoaded?.(offlineDetail);
    });
    return () => {
      active = false;
    };
  }, [
    bookId,
    isAdmin,
    onBookLoaded,
    queryClient,
    resetFilesState,
    shouldOpenEditMetadata,
    trackedBookMode,
  ]);

  // Reconcile downloads & notify parent whenever fresh book detail arrives from the query
  const lastReconciledDetailRef = useRef<BookDetail | null>(null);
  useEffect(() => {
    if (!detail || trackedBookMode || lastReconciledDetailRef.current === detail) return;
    lastReconciledDetailRef.current = detail;
    if (!selectedVersionId) {
      useDownloadsStore.getState().reconcileWithBookDetail(detail);
    }
    onBookLoaded?.(detail);
  }, [detail, onBookLoaded, selectedVersionId, trackedBookMode]);

  useAppRefresh(
    async () => {
      if (!bookId || trackedBookMode) return;
      const targetId = bookId;
      try {
        const result = await bookQuery.refetch();
        if (activeBookIdRef.current !== targetId || !result.data) return;
        if (!selectedVersionId) {
          useDownloadsStore.getState().reconcileWithBookDetail(result.data);
        }
        onBookLoaded?.(result.data);
      } catch {
        // Keep existing detail visible on transient refresh error
      }
    },
    Boolean(bookId) && !trackedBookMode
  );

  const { subscribeProgress, subscribeBookmarks } = player;

  // Keep local book progress live-updated as PlayerContext or SSE updates progress
  useEffect(() => {
    if (!bookId) return;
    return subscribeProgress((updated) => {
      if (updated.bookId === bookId) {
        setDetail((prev) => (prev ? { ...prev, progress: updated } : prev));
      }
    });
  }, [bookId, setDetail, subscribeProgress]);

  // Keep local book bookmarks live-updated as PlayerBar or SSE modifies bookmarks
  useEffect(() => {
    if (!bookId) return;
    return subscribeBookmarks((updatedBookId, items) => {
      if (updatedBookId === bookId) {
        setDetail((prev) => (prev ? { ...prev, bookmarks: items } : prev));
      }
    });
  }, [bookId, setDetail, subscribeBookmarks]);

  const detailTimeline = useMemo(() => buildBookTimeline(detail), [detail]);
  const chapterBookStartById = useMemo(() => {
    const map = new Map<string, number>();
    for (const ch of detailTimeline.chapters) {
      if (ch.source === 'chapter') {
        map.set(ch.id, ch.bookStartSec);
      }
    }
    return map;
  }, [detailTimeline]);

  const isCurrentBook = player.bookId === displayBook?.id;
  const isViewingLoadedVersion =
    isCurrentBook &&
    (!selectedVersionId || !player.activeVersionId || player.activeVersionId === selectedVersionId);
  const isFinished = displayBook?.progress?.isFinished ?? false;
  const isInProgress = displayBook
    ? isBookInProgress(displayBook) || (isCurrentBook && !isFinished)
    : false;
  const assignedLibrary = useMemo(() => {
    if (!displayBook?.libraryId) return null;
    return libraries.find((l) => l.id === displayBook.libraryId) ?? null;
  }, [displayBook?.libraryId, libraries]);

  const coverVersion = displayBook ? (coverVersions[displayBook.id] ?? 0) : 0;
  const ebookActions = useBookEbookActions({
    bookId: displayBook?.id,
    initialEbook: detail?.ebook ?? null,
    selectedVersionId,
  });
  const downloadPercent = (() => {
    if (!dl) return 0;
    const done = dlProgress?.bytesDownloaded ?? dl.bytesDownloaded;
    const total = dlProgress?.totalBytes ?? dl.totalBytes;
    return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  })();

  const handleSetProgress = async (nextFinished: boolean, action: 'toggle-finished' | 'reset') => {
    if (!detail || progressBusy !== null) return;
    const targetId = detail.id;
    const lastTrack = detail.tracks[detail.tracks.length - 1];
    setProgressBusy(action);
    try {
      const nowIso = new Date().toISOString();
      const res = await api.putProgress(targetId, {
        trackId: nextFinished ? (lastTrack?.id ?? detail.progress?.trackId ?? null) : null,
        positionSec: nextFinished ? (lastTrack?.durationSec ?? 0) : 0,
        isFinished: nextFinished,
        finishedAt: nextFinished ? nowIso : null,
        creditDuration: nextFinished,
        updatedAt: nowIso,
      });
      const clearReading = !nextFinished && Boolean(detail.readingProgress);
      if (clearReading) {
        await api.deleteReadingProgress(targetId).catch(() => {});
      }
      player.dismissBooksWithoutSync([targetId]);
      if (activeBookIdRef.current === targetId) {
        setDetail((prev) =>
          prev?.id === targetId
            ? {
                ...prev,
                progress: res.progress,
                ...(clearReading ? { readingProgress: null } : {}),
              }
            : prev
        );
      }
      invalidateProgressQueries([targetId]);
      onProgressChanged(res.progress);
    } catch {
      // ignore
    } finally {
      if (activeBookIdRef.current === targetId) {
        setProgressBusy(null);
      }
    }
  };

  const handleToggleFinished = () => {
    if (!detail || progressBusy !== null) return;
    setPendingProgressAction(isFinished ? 'mark-unread' : 'mark-finished');
  };

  const handleResetProgress = () => {
    if (!detail || progressBusy !== null) return;
    setPendingProgressAction('reset-progress');
  };

  const handleCreateDetailBookmark = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !isCurrentBook || creatingBookmark) return;
    const targetId = detail.id;
    setCreatingBookmark(true);
    setBookmarkError(null);
    try {
      await player.createBookmark(newBookmarkTitle);
      if (activeBookIdRef.current === targetId) {
        setNewBookmarkTitle('');
      }
    } catch (err) {
      if (activeBookIdRef.current === targetId) {
        setBookmarkError(err instanceof ApiError ? err.message : 'Failed to create bookmark');
      }
    } finally {
      if (activeBookIdRef.current === targetId) {
        setCreatingBookmark(false);
      }
    }
  };

  const handleSaveDetailBookmark = async (e: FormEvent, bookmarkId: string) => {
    e.preventDefault();
    if (!detail || savingBookmarkId) return;
    const trimmed = editingBookmarkTitle.trim();
    if (!trimmed) return;
    const targetId = detail.id;
    setSavingBookmarkId(bookmarkId);
    setBookmarkError(null);
    try {
      const updated = await player.updateBookmark(bookmarkId, trimmed, {
        bookId: targetId,
        bookmarks: detail.bookmarks,
      });
      if (updated && activeBookIdRef.current === targetId) {
        setDetail((prev) =>
          prev?.id === targetId
            ? {
                ...prev,
                bookmarks: prev.bookmarks.map((bm) => (bm.id === bookmarkId ? updated : bm)),
              }
            : prev
        );
        setEditingBookmarkId(null);
      }
    } catch (err) {
      if (activeBookIdRef.current === targetId) {
        setBookmarkError(err instanceof ApiError ? err.message : 'Failed to update bookmark');
      }
    } finally {
      if (activeBookIdRef.current === targetId) {
        setSavingBookmarkId(null);
      }
    }
  };

  const handleDeleteDetailBookmark = async (bookmarkId: string) => {
    if (!detail || deletingBookmarkId) return;
    const targetId = detail.id;
    setDeletingBookmarkId(bookmarkId);
    setBookmarkError(null);
    try {
      await player.deleteBookmark(bookmarkId, {
        bookId: targetId,
        bookmarks: detail.bookmarks,
      });
      if (activeBookIdRef.current === targetId) {
        setDetail((prev) =>
          prev?.id === targetId
            ? { ...prev, bookmarks: prev.bookmarks.filter((bm) => bm.id !== bookmarkId) }
            : prev
        );
        if (editingBookmarkId === bookmarkId) {
          setEditingBookmarkId(null);
        }
      }
    } catch (err) {
      if (activeBookIdRef.current === targetId) {
        setBookmarkError(err instanceof ApiError ? err.message : 'Failed to delete bookmark');
      }
    } finally {
      if (activeBookIdRef.current === targetId) {
        setDeletingBookmarkId(null);
      }
    }
  };

  const handleJumpToDetailBookmark = (bm: Bookmark) => {
    if (!detail) return;
    if (isViewingLoadedVersion) {
      void player.jumpToBookmark(bm, true);
      return;
    }
    const targetVersionId = selectedVersionId ?? detail.activeVersionId ?? undefined;
    const matchingTrack = bm.trackId ? detail.tracks.find((t) => t.id === bm.trackId) : undefined;
    if (matchingTrack) {
      void player.playBook(detail.id, {
        trackId: matchingTrack.id,
        positionSec: bm.positionSec,
        autoplay: true,
        versionId: targetVersionId,
      });
      return;
    }
    const resolved = resolveBookPosition(detail.tracks, bm.timeSec, detail.durationSec);
    if (resolved) {
      void player.playBook(detail.id, {
        trackId: resolved.trackId,
        positionSec: resolved.trackPositionSec,
        autoplay: true,
        versionId: targetVersionId,
      });
    }
  };

  const ambientCoverSrc = useMemo(() => {
    if (!displayBook?.hasCover || !displayBook.coverUrl) return null;
    return buildCoverUrl(displayBook.coverUrl, {
      version: coverVersions[displayBook.id] ?? 0,
      size: 'thumb',
    });
  }, [displayBook?.id, displayBook?.hasCover, displayBook?.coverUrl, coverVersions]);
  usePageAmbientCover(ambientCoverSrc, displayBook?.coverPalette ?? null);

  const paths = libraryPaths(displayBook?.libraryId ?? activeLibraryId);
  useHeaderBackAction({
    label: 'Back',
    onClick: () => {
      const historyIdx = (window.history.state as { idx?: number } | null)?.idx;
      if (typeof historyIdx === 'number' ? historyIdx > 0 : window.history.length > 1) {
        void navigate(-1);
      } else {
        void navigate(displayBook?.missingAt ? paths.issues : paths.books);
      }
    },
  });

  if (loading && !displayBook && !trackedDetail) {
    return <PageLoadingPlaceholder active={true} variant="detail" />;
  }

  if (trackedDetail) {
    return (
      <Suspense fallback={<PageLoadingPlaceholder active={true} variant="detail" />}>
        <LazyTrackedBookDetailView
          book={trackedDetail}
          activeLibraryId={activeLibraryId}
          libraries={libraries}
          isAdmin={isAdmin}
          onUpdated={(updated) => {
            setTrackedDetail(updated);
            onEntityUpdated?.();
          }}
          onDeleted={() => {
            onEntityUpdated?.();
          }}
        />
      </Suspense>
    );
  }

  if (error || !displayBook) {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <button
          type="button"
          onClick={() => navigate(paths.books)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400 hover:text-amber-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Library
        </button>
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-300">
          {error ?? 'Audiobook not found'}
        </div>
      </div>
    );
  }

  const progressPct = isFinished
    ? 100
    : displayBook.durationSec > 0 && displayBook.progress
      ? Math.min(
          100,
          Math.round(
            (getBookOverallPositionSec(detail ?? displayBook) / displayBook.durationSec) * 100
          )
        )
      : 0;

  const confirmPurgeMissingBook = async () => {
    if (!detail?.missingAt) return;
    const targetId = detail.id;
    const targetTitle = detail.title;
    setPurgingBook(true);
    setStatusMsg(null);
    try {
      await api.pruneMissingBook(targetId);
      pendingRemovedBookIdRef.current = targetId;
      removeSessionDetail(bookSessionKey(targetId));
      onBookPurged?.(targetTitle);
      if (activeBookIdRef.current !== targetId) return;
      setConfirmPurgeOpen(false);
      void navigate(paths.issues, { replace: true });
    } catch (err) {
      if (activeBookIdRef.current !== targetId) return;
      setStatusMsg(err instanceof ApiError ? err.message : 'Failed to purge audiobook');
      setConfirmPurgeOpen(false);
    } finally {
      if (activeBookIdRef.current === targetId) {
        setPurgingBook(false);
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* Book Detail Page Header */}
      <div
        ref={syncStickyHeaderScrollProgress}
        data-ambient-chrome="true"
        data-sticky-page-header="true"
        className="sticky z-[25] -mx-4 -mt-6 bg-transparent px-4 py-2 sm:-mx-6 sm:px-6 sm:py-2.5 lg:-mx-8 lg:px-8"
        style={{ top: 'var(--app-sticky-top, 65px)' }}
      >
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2">
          {/* Left: Title + progress + badges */}
          <div data-sticky-header-left="true" className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <h1 className="line-clamp-2 text-base font-bold leading-snug text-stone-100 sm:text-lg lg:line-clamp-1">
                  {displayBook.title}
                </h1>
                {(isFinished || progressPct > 0) && (
                  <span className="shrink-0 whitespace-nowrap text-xs font-medium text-stone-400">
                    {isFinished ? 'Finished' : `${progressPct}%`}
                  </span>
                )}
                {dl?.status === 'downloaded' && (
                  <span
                    title="Downloaded on this device"
                    aria-label="Downloaded on this device"
                    className="theme-accent-2-pill inline-flex h-5 w-5 shrink-0 items-center justify-center self-center rounded-md"
                  >
                    <Download className="h-3 w-3" />
                  </span>
                )}
                {displayBook.explicit && (
                  <span
                    title="Explicit content"
                    className="self-center rounded-md bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-300 ring-1 ring-rose-500/35"
                  >
                    Explicit
                  </span>
                )}
                {displayBook.abridged && (
                  <span className="self-center rounded-md bg-stone-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-300 ring-1 ring-stone-700">
                    Abridged
                  </span>
                )}
                {displayBook.dramatized && (
                  <span
                    title="Dramatized / full-cast adaptation"
                    className="self-center rounded-md bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-300 ring-1 ring-violet-500/35"
                  >
                    Dramatized
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right: External Links & Manage */}
          <div
            data-sticky-header-controls="true"
            className="flex shrink-0 items-center gap-1.5 sm:gap-2"
          >
            <BookExternalLinksMenu
              book={displayBook}
              region={audibleRegion}
              onRegionChange={handleAudibleRegionChange}
              customSearchLinks={player.customSearchLinks}
              searchLinksLayout={player.searchLinksLayout}
              onCustomSearchLinksChange={(links) =>
                player.updatePreferences({ customSearchLinks: links })
              }
              align="right"
              size="sm"
              iconOnlyOnMobile
            />

            <BookManageMenu
              book={detail ?? displayBook}
              isAdmin={isAdmin}
              disabled={!hasFullDetail}
              editing={editing}
              onToggleEdit={() => {
                if (!detail) return;
                setEditing((v) => !v);
              }}
              onDelete={onDeleteBook && detail ? () => onDeleteBook(detail) : undefined}
              isQuickMatching={isQuickMatching}
              canCancelQuickMatch={canCancelQuickMatch}
              isCancellingQuickMatch={isCancellingQuickMatch}
              align="right"
              size="sm"
              iconOnlyOnMobile
              canDownload={canDownload}
              downloadStatus={dl?.status ?? null}
              downloadPercent={downloadPercent}
              downloadUpdateAvailable={dl?.syncStatus === 'update_available'}
              isOnline={isOnline}
              onDownloadBook={() => {
                void useDownloadsStore.getState().downloadBook(displayBook.id);
              }}
              onCancelDownload={() => {
                void useDownloadsStore.getState().cancelDownload(displayBook.id);
              }}
              onRemoveDownload={() => setConfirmRemoveDownloadOpen(true)}
              onUpdateDownload={() => setDownloadUpdateModalOpen(true)}
              onAddToCollection={() => setCollectionModalOpen(true)}
              ebook={ebookActions.ebook}
              ebookBusy={ebookActions.ebookBusy}
              onUploadEbook={isAdmin ? ebookActions.triggerUploadEbook : undefined}
              onAlignEbook={isAdmin ? () => ebookActions.setAlignModalOpen(true) : undefined}
              onRemoveEbook={isAdmin ? () => ebookActions.setConfirmRemoveOpen(true) : undefined}
              onQuickMatch={
                onQuickMatchBook && detail
                  ? () => {
                      setEditing(false);
                      onQuickMatchBook(detail);
                    }
                  : undefined
              }
              onCancelQuickMatch={
                onCancelQuickMatchBook && detail
                  ? () => onCancelQuickMatchBook(detail.id)
                  : undefined
              }
              onOpenMatchMetadata={() => {
                if (!detail) return;
                setEditing(false);
                void navigate(`/books/${detail.id}/match`);
              }}
              isEmbedding={isEmbedding}
              embedPercent={embedJob?.percent ?? 0}
              trackCount={detail?.tracks.length ?? 0}
              onEmbedMetadata={
                detail && ((detail.tracks.length ?? 0) > 0 || isEpubEbook(ebookActions.ebook))
                  ? () => setShowEmbedModal(true)
                  : undefined
              }
              onConvert={
                onConvertBook && detail && !detail.missingAt
                  ? () => onConvertBook(detail)
                  : undefined
              }
              isAnalyzingLoudness={
                startingLoudness || Boolean(analyzingLoudnessBookIds?.has(displayBook.id))
              }
              onRefreshRating={async () => {
                if (!detail) return;
                setError(null);
                try {
                  const job = await api.batchRefreshRatings({
                    bookIds: [detail.id],
                    region: audibleRegion,
                  });
                  onBatchJobStarted?.(job);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to start rating refresh');
                }
              }}
              onAnalyzeLoudness={async () => {
                if (!detail || startingLoudness || analyzingLoudnessBookIds?.has(detail.id)) return;
                setStartingLoudness(true);
                setError(null);
                try {
                  const job = await api.batchAnalyzeLoudness({
                    bookIds: [detail.id],
                    force: true,
                  });
                  onBatchJobStarted?.(job);
                } catch (err) {
                  setError(
                    err instanceof Error ? err.message : 'Failed to start loudness analysis'
                  );
                } finally {
                  setStartingLoudness(false);
                }
              }}
              onOrganize={
                onOrganizeBook && detail && !detail.missingAt
                  ? () => onOrganizeBook(detail)
                  : undefined
              }
              clientTarget={
                resolvedClientTarget && clientFolderPrefs.protocolHandlerEnabled
                  ? resolvedClientTarget
                  : null
              }
              onOpenClientFolder={triggerOpenClientFolder}
            />
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-6xl space-y-6">
        {/* Missing / soft-deleted banner */}
        {displayBook.missingAt && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-950/40 px-4 py-3.5">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
              <div>
                <p className="text-sm font-semibold text-rose-200">
                  Missing from disk ({formatRelativeTime(displayBook.missingAt)})
                </p>
                <p className="mt-0.5 text-xs text-rose-200/75">
                  This audiobook was soft-deleted because its audio files were not found during the
                  last scan. Restore the files and re-scan to recover it, or purge it permanently.
                </p>
              </div>
            </div>
            {isAdmin && hasFullDetail && (
              <button
                type="button"
                disabled={purgingBook}
                onClick={() => setConfirmPurgeOpen(true)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                {purgingBook ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {purgingBook ? 'Purging…' : 'Purge Permanently'}
              </button>
            )}
          </div>
        )}

        {/* Hero Section + Metadata Grid */}
        <BookHeroSection
          displayBook={displayBook}
          detail={detail}
          hasFullDetail={hasFullDetail}
          isAdmin={isAdmin}
          canDownload={canDownload}
          isCurrentBook={isViewingLoadedVersion}
          selectedVersionId={selectedVersionId}
          isFinished={isFinished}
          isInProgress={isInProgress}
          coverVersion={coverVersion}
          progressBusy={progressBusy}
          ebook={ebookActions.ebook}
          onToggleFinished={handleToggleFinished}
          onResetProgress={handleResetProgress}
          onOpenDownloadUpdate={() => setDownloadUpdateModalOpen(true)}
          onCoverUpdated={(updatedSummary, sidecarWritten, statusText) => {
            const targetId = updatedSummary.id;
            if (activeBookIdRef.current === targetId) {
              setDetail((prev) =>
                prev?.id === targetId
                  ? { ...prev, hasCover: true, coverUrl: updatedSummary.coverUrl }
                  : prev
              );
            }
            onBookUpdated(updatedSummary, true);
            player.updateActiveBookMetadata(updatedSummary, true);
            if (sidecarWritten && activeBookIdRef.current === targetId) {
              refreshOrInvalidateBookFiles(targetId);
            }
            if (activeBookIdRef.current === targetId) {
              setStatusMsg(statusText);
            }
          }}
          onStatusMsg={setStatusMsg}
          metadataGrid={
            <BookMetadataGrid
              displayBook={displayBook}
              detail={detail}
              hasFullDetail={hasFullDetail}
              isAdmin={isAdmin}
              userId={user?.id ?? null}
              isFinished={isFinished}
              progressPct={progressPct}
              assignedLibrary={assignedLibrary}
              paths={paths}
              audibleRegion={audibleRegion}
              resolvedClientTarget={resolvedClientTarget}
              protocolHandlerEnabled={clientFolderPrefs.protocolHandlerEnabled}
              onOpenPathHistory={() => setShowPathHistoryModal(true)}
              onOpenClientFolderSetup={onOpenClientFolderSetup}
              onCheckFileMetadata={async () => {
                const targetId = displayBook.id;
                await api.refreshMetadataSources(targetId);
                const fresh = await api.getBook(targetId);
                if (activeBookIdRef.current === targetId) {
                  setDetail(fresh);
                  bumpMetaInspector();
                }
                onBookUpdated(fresh, false);
              }}
              onFinishedDateSaved={(progress) => {
                const targetId = progress.bookId;
                if (activeBookIdRef.current === targetId) {
                  setDetail((prev) => (prev?.id === targetId ? { ...prev, progress } : prev));
                }
                invalidateProgressQueries([targetId]);
                onProgressChanged(progress);
              }}
              onHardcoverMappingChanged={(mapping) => {
                const targetId = displayBook.id;
                if (activeBookIdRef.current === targetId) {
                  setDetail((prev) =>
                    prev?.id === targetId
                      ? {
                          ...prev,
                          hardcover: {
                            enabled: true,
                            minProgressPercent: prev.hardcover?.minProgressPercent,
                            mapping,
                          },
                        }
                      : prev
                  );
                }
              }}
            />
          }
        />

        {statusMsg && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            <span>{statusMsg}</span>
            <button
              type="button"
              onClick={() => setStatusMsg(null)}
              aria-label="Dismiss message"
              className="rounded-md p-0.5 text-amber-300/70 transition hover:bg-amber-500/20 hover:text-amber-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Collapsible Accordions: Description, My Rating & Review, Spoiler-Free AI Info, Metadata (admin), Chapters, Audio Tracks, Library Files */}
        <section className="space-y-3">
          <BookDescriptionAccordion
            description={displayBook.description}
            hasDescription={displayBook.hasDescription}
            hasFullDetail={hasFullDetail}
          />

          <BookUserReviewSection
            bookId={displayBook.id}
            initialRating={displayBook.userRating ?? null}
            initialReview={displayBook.userReview ?? null}
            updatedAt={displayBook.userRatingUpdatedAt ?? null}
            hardcoverLinked={Boolean(detail?.hardcover?.enabled && detail?.hardcover?.mapping)}
            hardcoverSyncReviews={Boolean(
              detail?.hardcover?.enabled &&
              detail?.hardcover?.syncReviews &&
              detail?.hardcover?.mapping
            )}
            onUpdated={({ rating, review, updatedAt }) => {
              const targetId = displayBook.id;
              if (activeBookIdRef.current === targetId) {
                setDetail((prev) =>
                  prev?.id === targetId
                    ? {
                        ...prev,
                        userRating: rating,
                        userReview: review,
                        userRatingUpdatedAt: updatedAt,
                      }
                    : prev
                );
              }
              onBookUpdated({
                ...displayBook,
                userRating: rating,
                userReview: review,
                userRatingUpdatedAt: updatedAt,
              });
              clearSessionDetailCache();
              void queryClient.invalidateQueries({
                queryKey: queryKeys.books.detailPrefix(targetId),
                predicate: (q) => q.queryKey[3] !== (selectedVersionId ?? null),
              });
              void queryClient.invalidateQueries({ queryKey: queryKeys.series.all });
              void queryClient.invalidateQueries({ queryKey: queryKeys.authors.all });
              void queryClient.invalidateQueries({ queryKey: queryKeys.narrators.all });
              void queryClient.invalidateQueries({ queryKey: queryKeys.collections.all });
              void queryClient.invalidateQueries({ queryKey: queryKeys.home.all });
            }}
          />

          <BookExternalAiSection
            bookId={displayBook.id}
            bookTitle={displayBook.title}
            bookAuthor={displayBook.author}
            seriesName={displayBook.series}
            seriesIndex={displayBook.seriesIndex}
            hasSeries={Boolean(displayBook.series)}
          />

          {isAdmin &&
            (metadataInspectorMounted ? (
              detail ? (
                <Suspense
                  fallback={
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-800/90 bg-stone-900/70 px-4 py-3.5 text-sm text-stone-300">
                      <div className="flex items-center gap-2.5">
                        <Database className="h-4 w-4 shrink-0 text-amber-400" />
                        <span className="font-semibold text-stone-100">Metadata</span>
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                      </div>
                    </div>
                  }
                >
                  <LazyMetadataInspectorAccordion
                    bookId={detail.id}
                    tracks={detail.tracks}
                    defaultOpen
                    refreshTrigger={
                      refreshKey + metaInspectorTick + (embedJob?.status === 'completed' ? 1000 : 0)
                    }
                    onImported={(updatedBook, coverUpdated, meta) => {
                      const targetId = updatedBook.id;
                      if (activeBookIdRef.current === targetId) {
                        setDetail((prev) =>
                          prev?.id === targetId ? { ...prev, ...updatedBook } : prev
                        );
                      }
                      onBookUpdated(updatedBook, coverUpdated);
                      player.updateActiveBookMetadata(updatedBook, coverUpdated);
                      if (activeBookIdRef.current !== targetId) return;
                      if (meta?.sidecarWritten) {
                        refreshOrInvalidateBookFiles(targetId);
                      }
                      const sourceLabel =
                        meta?.source === 'file' ? 'embedded file metadata' : 'metadata.json';
                      const parts: string[] = [
                        coverUpdated
                          ? `Imported metadata & cover from ${sourceLabel}`
                          : `Imported metadata from ${sourceLabel}`,
                      ];
                      if (meta?.sidecarWritten) {
                        parts.push('updated metadata.json');
                      }
                      setStatusMsg(`${parts.join(' and ')}.`);
                    }}
                  />
                </Suspense>
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-800/90 bg-stone-900/70 px-4 py-3.5 text-sm text-stone-300">
                  <div className="flex items-center gap-2.5">
                    <Database className="h-4 w-4 shrink-0 text-amber-400" />
                    <span className="font-semibold text-stone-100">Metadata</span>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                  </div>
                </div>
              )
            ) : (
              <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
                <button
                  type="button"
                  aria-expanded={false}
                  onClick={() => setMetadataInspectorMounted(true)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3.5 text-left transition hover:bg-stone-800/40"
                >
                  <div className="flex items-center gap-2.5">
                    <Database className="h-4 w-4 shrink-0 text-amber-400" />
                    <span className="text-sm font-semibold text-stone-100">Metadata</span>
                    <span className="rounded-full bg-stone-800 px-2.5 py-0.5 text-xs font-medium text-stone-300">
                      3 sources
                    </span>
                  </div>
                  <ChevronDown className="h-4 w-4 text-stone-400" />
                </button>
              </div>
            ))}

          {(!detail || detail.tracks.length > 0) && (
            <BookChaptersAccordion
              detail={detail}
              chapterCount={displayBook.chapterCount}
              open={chaptersOpen}
              onToggle={() => setChaptersOpen((v) => !v)}
              isCurrentBook={isViewingLoadedVersion}
              chapterBookStartById={chapterBookStartById}
              canEdit={isAdmin}
              onEditChapters={() => setChapterEditorOpen(true)}
              onPlayChapter={(targetBookId, trackId, startSec) => {
                void player.playBook(targetBookId, {
                  ...(selectedVersionId ? { versionId: selectedVersionId } : {}),
                  trackId: trackId ?? undefined,
                  positionSec: startSec,
                  autoplay: true,
                });
              }}
            />
          )}

          {isAdmin && detail && chapterEditorOpen && (
            <Suspense fallback={null}>
              <LazyChapterEditorModal
                isOpen={chapterEditorOpen}
                detail={detail}
                chapterBookStartById={chapterBookStartById}
                onClose={() => setChapterEditorOpen(false)}
                onBatchJobStarted={onBatchJobStarted}
                onSaved={async (embedAfterSave) => {
                  const targetId = detail.id;
                  const fresh = await api.getBook(targetId);
                  if (activeBookIdRef.current === targetId) {
                    setDetail(fresh);
                    setChaptersOpen(true);
                  }
                  if (embedAfterSave) {
                    await releaseActivePlayerIfTargetingBooks([targetId]);
                    const job = await api.startEmbed(targetId, true, true);
                    onEmbedJobUpdate(job);
                    if (activeBookIdRef.current === targetId) {
                      setStatusMsg('Chapters saved and started embedding into audio file.');
                    }
                  } else {
                    player.updateActiveBookMetadata(fresh, false, { includeChapters: true });
                    if (activeBookIdRef.current === targetId) {
                      setStatusMsg('Chapters saved to database and metadata.json.');
                    }
                  }
                }}
              />
            </Suspense>
          )}

          {(!detail || detail.tracks.length > 0 || detail.bookmarks.length > 0) && (
            <BookBookmarksAccordion
              detail={detail}
              open={bookmarksOpen}
              onToggle={() => setBookmarksOpen((v) => !v)}
              isCurrentBook={isCurrentBook}
              currentPlaybackClock={<CurrentPlaybackClock />}
              detailTimeline={detailTimeline}
              newBookmarkTitle={newBookmarkTitle}
              onNewBookmarkTitleChange={setNewBookmarkTitle}
              creatingBookmark={creatingBookmark}
              bookmarkError={bookmarkError}
              editingBookmarkId={editingBookmarkId}
              editingBookmarkTitle={editingBookmarkTitle}
              savingBookmarkId={savingBookmarkId}
              deletingBookmarkId={deletingBookmarkId}
              onCreateBookmark={(e) => void handleCreateDetailBookmark(e)}
              onStartEditBookmark={(bm) => {
                setEditingBookmarkId(bm.id);
                setEditingBookmarkTitle(bm.title);
                setBookmarkError(null);
              }}
              onEditingBookmarkTitleChange={setEditingBookmarkTitle}
              onCancelEditBookmark={() => setEditingBookmarkId(null)}
              onSaveBookmark={(e, bookmarkId) => void handleSaveDetailBookmark(e, bookmarkId)}
              onDeleteBookmark={(bookmarkId) => void handleDeleteDetailBookmark(bookmarkId)}
              onJumpToBookmark={handleJumpToDetailBookmark}
            />
          )}

          {detail?.versions && detail.versions.length > 0 && (
            <BookVersionsSection
              bookId={detail.id}
              versions={detail.versions}
              activeVersionId={detail.activeVersionId ?? null}
              isAdmin={isAdmin}
              onSelectVersion={async (versionId) => {
                const targetId = detail.id;
                const fresh = await api.getBook(targetId, versionId);
                if (activeBookIdRef.current !== targetId) return;
                queryClient.setQueryData<BookDetail>(
                  queryKeys.books.detail(targetId, versionId),
                  fresh
                );
                setSelectedVersionId(versionId);
              }}
              onPlayVersion={async (versionId) => {
                const targetId = detail.id;
                const fresh = await api.getBook(targetId, versionId);
                if (activeBookIdRef.current !== targetId) return;
                queryClient.setQueryData<BookDetail>(
                  queryKeys.books.detail(targetId, versionId),
                  fresh
                );
                setSelectedVersionId(versionId);
                await player.playBook(fresh.id, {
                  versionId,
                });
              }}
              onConvertFromVersion={(versionId) => {
                onConvertBook?.(detail, versionId);
              }}
              onChanged={async () => {
                const targetId = detail.id;
                const fresh = await api.getBook(targetId);
                if (activeBookIdRef.current !== targetId) return;
                void queryClient.invalidateQueries({
                  queryKey: queryKeys.books.detailPrefix(targetId),
                });
                queryClient.setQueryData<BookDetail>(queryKeys.books.detail(targetId), fresh);
                writeSessionDetail(bookSessionKey(targetId), fresh);
                setSelectedVersionId(null);
              }}
            />
          )}

          <BookFileInfoAccordion
            detail={detail}
            open={fileInfoOpen}
            onToggle={() => setFileInfoOpen((v) => !v)}
            currentTrack={isViewingLoadedVersion ? player.currentTrack : null}
          />

          {(!detail || detail.tracks.length > 0) && (
            <BookAudioTracksAccordion
              detail={detail}
              open={tracksOpen}
              onToggle={() => setTracksOpen((v) => !v)}
              audioTrackRows={audioTrackRows}
              isCurrentBook={isViewingLoadedVersion}
              activeTrackId={player.currentTrack?.id ?? null}
              canDownload={canDownload}
              openMenuKey={openMenuKey}
              onSetOpenMenuKey={setOpenMenuKey}
              onToggleTrackDir={toggleTrackDir}
              onPlayTrackFromStart={(trackId, idx) => {
                if (!detail) return;
                if (isViewingLoadedVersion) {
                  void player.selectTrack(idx, 0, true);
                } else {
                  void player.playBook(detail.id, {
                    ...(selectedVersionId ? { versionId: selectedVersionId } : {}),
                    trackId,
                    positionSec: 0,
                    autoplay: true,
                  });
                }
              }}
            />
          )}

          <BookLibraryFilesAccordion
            detail={detail}
            open={filesOpen}
            onToggle={() => setFilesOpen((v) => !v)}
            bookFiles={bookFiles}
            bookFilesLoading={bookFilesLoading}
            bookFilesError={bookFilesError}
            libraryFileRows={libraryFileRows}
            canDownload={canDownload}
            isAdmin={isAdmin}
            deletingFilePath={deletingFilePath}
            openMenuKey={openMenuKey}
            onSetOpenMenuKey={setOpenMenuKey}
            onRetryLoadFiles={() => void loadBookFiles(displayBook.id)}
            onToggleLibraryDir={toggleLibraryDir}
            onToggleSiblingDir={(path) => void handleToggleSiblingDir(path)}
            onDeleteLibraryFile={(file) => handleDeleteLibraryFile(file)}
          />

          {isAdmin &&
            (historyAccordionMounted ? (
              detail ? (
                <Suspense
                  fallback={
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-800/90 bg-stone-900/70 px-4 py-3.5 text-sm text-stone-300">
                      <div className="flex items-center gap-2.5">
                        <History className="h-4 w-4 shrink-0 text-amber-400" />
                        <span className="font-semibold text-stone-100">Change History</span>
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                      </div>
                    </div>
                  }
                >
                  <LazyBookHistoryAccordion
                    bookId={detail.id}
                    bookTitle={detail.title}
                    refreshKey={detail.updatedAt}
                    defaultOpen
                    onReverted={() => {
                      const targetId = detail.id;
                      void api.getBook(targetId).then((fresh) => {
                        if (activeBookIdRef.current === targetId) {
                          setDetail(fresh);
                        }
                        onBookUpdated(fresh);
                        void queryClient.invalidateQueries({
                          queryKey: queryKeys.books.detailPrefix(targetId),
                        });
                        void queryClient.invalidateQueries({
                          queryKey: queryKeys.books.convertInfo(targetId),
                        });
                      });
                    }}
                  />
                </Suspense>
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-800/90 bg-stone-900/70 px-4 py-3.5 text-sm text-stone-300">
                  <div className="flex items-center gap-2.5">
                    <History className="h-4 w-4 shrink-0 text-amber-400" />
                    <span className="font-semibold text-stone-100">Change History</span>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                  </div>
                </div>
              )
            ) : (
              <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
                <button
                  type="button"
                  aria-expanded={false}
                  onClick={() => setHistoryAccordionMounted(true)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3.5 text-left transition hover:bg-stone-800/40"
                >
                  <div className="flex items-center gap-2.5">
                    <History className="h-4 w-4 shrink-0 text-amber-400" />
                    <span className="text-sm font-semibold text-stone-100">Change History</span>
                  </div>
                  <ChevronDown className="h-4 w-4 text-stone-400" />
                </button>
              </div>
            ))}
        </section>
      </div>

      {isAdmin && detail && editing && (
        <Suspense fallback={null}>
          <LazyBookMetadataEditor
            detail={detail}
            onCancel={() => setEditing(false)}
            onSaved={(savedBook, sidecarWritten) => {
              const targetId = savedBook.id;
              if (activeBookIdRef.current === targetId) {
                setDetail((prev) => (prev?.id === targetId ? { ...prev, ...savedBook } : prev));
              }
              onBookUpdated(savedBook, false);
              player.updateActiveBookMetadata(savedBook, false);
              if (activeBookIdRef.current !== targetId) return;
              bumpMetaInspector();
              if (sidecarWritten) {
                refreshOrInvalidateBookFiles(targetId);
              }
              setEditing(false);
              setStatusMsg(
                sidecarWritten
                  ? 'Saved metadata to database and metadata.json.'
                  : 'Saved metadata to database.'
              );
            }}
            onStatusMsg={setStatusMsg}
          />
        </Suspense>
      )}

      {isAdmin && detail && showPathHistoryModal && (
        <Suspense fallback={null}>
          <LazyBookPathHistoryModal
            bookId={detail.id}
            bookTitle={detail.title}
            isOpen={showPathHistoryModal}
            onClose={() => setShowPathHistoryModal(false)}
          />
        </Suspense>
      )}

      {isAdmin && detail && showEmbedModal && (
        <Suspense fallback={null}>
          <LazyEmbedMetadataModal
            open={showEmbedModal}
            bookId={detail.id}
            trackCount={detail.tracks.length}
            hasEbook={isEpubEbook(ebookActions.ebook ?? detail.ebook)}
            hasCover={detail.hasCover}
            isEmbedding={isEmbedding}
            fileMetadataSynced={detail.fileMetadataSynced}
            fileMetadataDiffCount={detail.fileMetadataDiffCount}
            onClose={() => setShowEmbedModal(false)}
            onEmbedStarted={onEmbedJobUpdate}
          />
        </Suspense>
      )}

      {pendingProgressAction && detail && (
        <ProgressActionConfirmModal
          action={pendingProgressAction}
          bookTitle={detail.title}
          onClose={() => setPendingProgressAction(null)}
          onConfirm={() =>
            handleSetProgress(
              pendingProgressAction === 'mark-finished',
              pendingProgressAction === 'reset-progress' ? 'reset' : 'toggle-finished'
            )
          }
        />
      )}

      {pendingDeleteFile && (
        <ConfirmModal
          title="Delete File from Disk?"
          message={
            <>
              Permanently delete{' '}
              <span className="break-all font-semibold text-stone-100">
                {pendingDeleteFile.filename}
              </span>{' '}
              from disk? This cannot be undone.
            </>
          }
          confirmLabel="Delete"
          confirmingLabel="Deleting…"
          tone="danger"
          busy={deletingFilePath === pendingDeleteFile.relativePath}
          onConfirm={confirmDeleteLibraryFile}
          onClose={() => setPendingDeleteFile(null)}
        />
      )}

      {confirmPurgeOpen && detail && (
        <ConfirmModal
          title="Purge Missing Audiobook?"
          message={
            <>
              Permanently purge <span className="font-semibold text-stone-100">{detail.title}</span>{' '}
              from the database? Cached cover and listening progress will be removed. No files on
              disk are affected.
            </>
          }
          confirmLabel="Purge"
          confirmingLabel="Purging…"
          tone="danger"
          busy={purgingBook}
          onConfirm={confirmPurgeMissingBook}
          onClose={() => setConfirmPurgeOpen(false)}
        />
      )}

      <AddToCollectionModal
        isOpen={collectionModalOpen}
        bookIds={[displayBook.id]}
        bookLabel={displayBook.title}
        isAdmin={isAdmin}
        onClose={() => setCollectionModalOpen(false)}
      />

      {downloadUpdateModalOpen && dl?.status === 'downloaded' && (
        <DownloadUpdateModal
          entry={dl}
          serverDetail={detail}
          onConfirm={() => useDownloadsStore.getState().redownloadBook(displayBook.id)}
          onClose={() => setDownloadUpdateModalOpen(false)}
        />
      )}

      {confirmRemoveDownloadOpen && (
        <ConfirmModal
          title="Remove Offline Download?"
          message={
            <>
              Remove downloaded audio for{' '}
              <span className="font-semibold text-stone-100">{displayBook.title}</span> from this
              device and switch back to streaming?
            </>
          }
          confirmLabel="Remove"
          tone="danger"
          onConfirm={() => {
            setConfirmRemoveDownloadOpen(false);
            void useDownloadsStore.getState().deleteDownload(displayBook.id);
          }}
          onClose={() => setConfirmRemoveDownloadOpen(false)}
        />
      )}

      {isAdmin && (
        <BookEbookModals
          bookId={displayBook.id}
          epubInputRef={ebookActions.epubInputRef}
          ebook={ebookActions.ebook}
          ebookBusy={ebookActions.ebookBusy}
          alignModalOpen={ebookActions.alignModalOpen}
          onCloseAlignModal={() => ebookActions.setAlignModalOpen(false)}
          alignModel={ebookActions.alignModel}
          onChangeAlignModel={ebookActions.setAlignModel}
          alignEstimates={ebookActions.alignEstimates}
          onAlign={ebookActions.handleAlignEbook}
          confirmRemoveOpen={ebookActions.confirmRemoveOpen}
          onCloseConfirmRemove={() => ebookActions.setConfirmRemoveOpen(false)}
          onConfirmRemove={ebookActions.handleConfirmRemoveEbook}
          onUploadFile={ebookActions.handleUploadEbook}
        />
      )}
    </div>
  );
}
