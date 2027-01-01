import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Database,
  History,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { BookAudioTracksAccordion } from '../components/book-detail/BookAudioTracksAccordion';
import { BookBookmarksAccordion } from '../components/book-detail/BookBookmarksAccordion';
import { BookChaptersAccordion } from '../components/book-detail/BookChaptersAccordion';
import { BookDescriptionAccordion } from '../components/book-detail/BookDescriptionAccordion';
import { BookDetailConfirmModals } from '../components/book-detail/BookDetailConfirmModals';
import { BookDetailHeader } from '../components/book-detail/BookDetailHeader';
import { useBookEbookActions } from '../components/book-detail/BookEbookModals';
import { BookEbooksSection } from '../components/book-detail/BookEbooksSection';
import { BookExternalAiSection } from '../components/book-detail/BookExternalAiSection';
import { BookFileInfoAccordion } from '../components/book-detail/BookFileInfoAccordion';
import { BookHeroSection } from '../components/book-detail/BookHeroSection';
import { BookLibraryFilesAccordion } from '../components/book-detail/BookLibraryFilesAccordion';
import { BookMetadataGrid } from '../components/book-detail/BookMetadataGrid';
import { BookUserReviewSection } from '../components/book-detail/BookUserReviewSection';
import { BookVersionsSection } from '../components/book-detail/BookVersionsSection';
import { useBookDetailActions } from '../components/book-detail/useBookDetailActions';
import { useBookDetailBookmarks } from '../components/book-detail/useBookDetailBookmarks';
import { useBookDetailData } from '../components/book-detail/useBookDetailData';
import { useBookDetailFiles } from '../components/book-detail/useBookDetailFiles';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { useAuth } from '../context/AuthContext';
import { useDownloadEntry, useDownloadProgress, useIsOnline } from '../context/DownloadsContext';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { usePageAmbientCover } from '../context/PageAmbientContext';
import { usePlayerShallow, usePlayerTime } from '../context/PlayerContext';
import { releaseActivePlayerIfTargetingBooks } from '../context/player/release-audio-handle';
import { api } from '../lib/api';
import { resolveClientTarget, useClientFolderPreferences } from '../lib/client-paths';
import { buildCoverUrl } from '../lib/cover-url';
import { clearSessionDetailCache, writeSessionDetail } from '../lib/detail-session-cache';
import { isEpubEbook } from '../lib/ebook-formats';
import { formatClock, formatRelativeTime } from '../lib/format';
import { libraryPaths } from '../lib/library-routes';
import { getNativeOfflineBookDetail, isNativeAndroid } from '../lib/native-bridge';
import { getOfflineBook } from '../lib/offline-db';
import { canUserDownload } from '../lib/permissions';
import { getBookOverallPositionSec, isBookInProgress } from '../lib/progress';
import { bookSessionKey } from '../lib/queries/detail-queries';
import { invalidateProgressQueries, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type {
  BatchJob,
  BookDetail,
  BookSummary,
  EmbedJob,
  LibrarySummary,
  Progress,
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

const EMPTY_EBOOKS: BookDetail['ebooks'] = [];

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

  const pendingRemovedBookIdRef = useRef<string | null>(null);
  const prevBookIdRef = useRef<string | undefined>(undefined);
  const activeBookIdRef = useRef<string | undefined>(bookId);
  activeBookIdRef.current = bookId;

  const routeState = location.state as {
    bookSummary?: BookSummary;
    openEditMetadata?: boolean;
  } | null;
  const locationStateSummary = routeState?.bookSummary ?? null;
  const shouldOpenEditMetadata = Boolean(routeState?.openEditMetadata);
  const routeStateSummary =
    locationStateSummary && locationStateSummary.id === bookId ? locationStateSummary : null;

  const {
    detail,
    trackedDetail,
    displayBook,
    hasFullDetail,
    loading,
    error,
    selectedVersionId,
    setSelectedVersionId,
    setDetail,
    setTrackedDetail,
    setActionError,
    detailTimeline,
    chapterBookStartById,
    resetDataStateForBookSwitch,
  } = useBookDetailData({
    bookId,
    trackedBookMode,
    lookupBookSummary,
    routeStateSummary,
    onBookLoaded,
    subscribeProgress: player.subscribeProgress,
    subscribeBookmarks: player.subscribeBookmarks,
    activeBookIdRef,
  });

  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [downloadUpdateModalOpen, setDownloadUpdateModalOpen] = useState(false);
  const [confirmRemoveDownloadOpen, setConfirmRemoveDownloadOpen] = useState(false);
  const dl = useDownloadEntry(bookId ?? '');
  const dlProgress = useDownloadProgress(bookId ?? '');
  const isOnline = useIsOnline();

  const [chaptersOpen, setChaptersOpen] = useState(false);
  const [chapterEditorOpen, setChapterEditorOpen] = useState(false);
  const [fileInfoOpen, setFileInfoOpen] = useState(false);
  const [metadataInspectorMounted, setMetadataInspectorMounted] = useState(false);
  const [historyAccordionMounted, setHistoryAccordionMounted] = useState(false);

  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const closeMenu = useCallback(() => setOpenMenuKey(null), []);
  const [metaInspectorTick, setMetaInspectorTick] = useState(0);
  const bumpMetaInspector = useCallback(() => setMetaInspectorTick((n) => n + 1), []);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [editing, setEditing] = useState(() => isAdmin && shouldOpenEditMetadata);
  const [showEmbedModal, setShowEmbedModal] = useState(false);
  const [showPathHistoryModal, setShowPathHistoryModal] = useState(false);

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

  const paths = libraryPaths(displayBook?.libraryId ?? activeLibraryId);

  const actions = useBookDetailActions({
    detail,
    isFinished,
    issuesPath: paths.issues,
    activeBookIdRef,
    pendingRemovedBookIdRef,
    analyzingLoudnessBookIds,
    setDetail,
    setActionError,
    setStatusMsg,
    dismissBooksWithoutSync: player.dismissBooksWithoutSync,
    onProgressChanged,
    onBatchJobStarted,
    onBookPurged,
    navigateToIssues: () => void navigate(paths.issues, { replace: true }),
  });

  const bookmarkState = useBookDetailBookmarks({
    detail,
    isCurrentBook,
    isViewingLoadedVersion,
    selectedVersionId,
    activeBookIdRef,
    setDetail,
    createBookmark: player.createBookmark,
    updateBookmark: player.updateBookmark,
    deleteBookmark: player.deleteBookmark,
    jumpToBookmark: player.jumpToBookmark,
    playBook: player.playBook,
  });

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
      resetDataStateForBookSwitch();
      setEditing(isAdmin && shouldOpenEditMetadata);
      setShowEmbedModal(false);
      setShowPathHistoryModal(false);
      actions.resetActionsUi();
      setCollectionModalOpen(false);
      setDownloadUpdateModalOpen(false);
      setConfirmRemoveDownloadOpen(false);
      setStatusMsg(null);
      setChaptersOpen(false);
      setChapterEditorOpen(false);
      bookmarkState.resetBookmarksUi();
      setMetadataInspectorMounted(false);
      setHistoryAccordionMounted(false);
      resetFilesState();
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
    actions.resetActionsUi,
    bookId,
    bookmarkState.resetBookmarksUi,
    isAdmin,
    onBookLoaded,
    queryClient,
    resetDataStateForBookSwitch,
    resetFilesState,
    shouldOpenEditMetadata,
    trackedBookMode,
  ]);

  const handleEbooksChanged = useCallback(
    (nextEbooks: BookDetail['ebooks']) => {
      const targetId = displayBook?.id;
      if (!targetId) return;
      const nextFormats = Array.from(new Set(nextEbooks.map((e) => e.format)));
      setDetail((prev) => {
        if (prev?.id !== targetId) return prev;
        const updated: BookDetail = {
          ...prev,
          ebooks: nextEbooks,
          hasEbook: nextEbooks.length > 0,
          ebookCount: nextEbooks.length,
          ebookFormats: nextFormats,
        };
        writeSessionDetail(bookSessionKey(targetId), updated);
        return updated;
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.books.detailPrefix(targetId) });
    },
    [displayBook?.id, queryClient, setDetail]
  );

  const coverVersion = displayBook ? (coverVersions[displayBook.id] ?? 0) : 0;
  const ebookActions = useBookEbookActions({
    bookId: displayBook?.id,
    initialEbooks: detail?.ebooks ?? EMPTY_EBOOKS,
    selectedVersionId,
    onEbooksChanged: handleEbooksChanged,
  });
  const downloadPercent = (() => {
    if (!dl) return 0;
    const done = dlProgress?.bytesDownloaded ?? dl.bytesDownloaded;
    const total = dlProgress?.totalBytes ?? dl.totalBytes;
    return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  })();

  const ambientCoverSrc = useMemo(() => {
    if (!displayBook?.hasCover || !displayBook.coverUrl) return null;
    return buildCoverUrl(displayBook.coverUrl, {
      version: coverVersions[displayBook.id] ?? 0,
      size: 'thumb',
    });
  }, [displayBook?.id, displayBook?.hasCover, displayBook?.coverUrl, coverVersions]);
  usePageAmbientCover(ambientCoverSrc, displayBook?.coverPalette ?? null);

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

  return (
    <div className="space-y-6">
      <BookDetailHeader
        displayBook={displayBook}
        detail={detail}
        hasFullDetail={hasFullDetail}
        isAdmin={isAdmin}
        canDownload={canDownload}
        isFinished={isFinished}
        progressPct={progressPct}
        dl={dl}
        downloadPercent={downloadPercent}
        isOnline={isOnline}
        audibleRegion={actions.audibleRegion}
        onAudibleRegionChange={actions.handleAudibleRegionChange}
        customSearchLinks={player.customSearchLinks}
        searchLinksLayout={player.searchLinksLayout}
        onCustomSearchLinksChange={(links) =>
          player.updatePreferences({ customSearchLinks: links })
        }
        editing={editing}
        onToggleEdit={() => {
          if (!detail) return;
          setEditing((v) => !v);
        }}
        onDeleteBook={onDeleteBook}
        isQuickMatching={isQuickMatching}
        canCancelQuickMatch={canCancelQuickMatch}
        isCancellingQuickMatch={isCancellingQuickMatch}
        onQuickMatchBook={
          onQuickMatchBook
            ? (book) => {
                setEditing(false);
                onQuickMatchBook(book);
              }
            : undefined
        }
        onCancelQuickMatchBook={onCancelQuickMatchBook}
        onOpenMatchMetadata={() => {
          if (!detail) return;
          setEditing(false);
          void navigate(`/books/${detail.id}/match`);
        }}
        onRemoveDownload={() => setConfirmRemoveDownloadOpen(true)}
        onUpdateDownload={() => setDownloadUpdateModalOpen(true)}
        onAddToCollection={() => setCollectionModalOpen(true)}
        ebooks={ebookActions.ebooks}
        ebookBusy={ebookActions.ebookBusy}
        onUploadEbook={ebookActions.triggerUploadEbook}
        onAlignEbook={(eb) => ebookActions.setAlignTargetEbook(eb)}
        onRemoveEbook={(eb) => ebookActions.setRemoveTargetEbook(eb)}
        isEmbedding={isEmbedding}
        embedPercent={embedJob?.percent ?? 0}
        onOpenEmbedModal={() => setShowEmbedModal(true)}
        onConvertBook={onConvertBook}
        isAnalyzingLoudness={
          actions.startingLoudness || Boolean(analyzingLoudnessBookIds?.has(displayBook.id))
        }
        onRefreshRating={actions.handleRefreshRating}
        onAnalyzeLoudness={actions.handleAnalyzeLoudness}
        onOrganizeBook={onOrganizeBook}
        clientTarget={
          resolvedClientTarget && clientFolderPrefs.protocolHandlerEnabled
            ? resolvedClientTarget
            : null
        }
      />

      <div className="mx-auto max-w-6xl space-y-6">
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
                disabled={actions.purgingBook}
                onClick={() => actions.setConfirmPurgeOpen(true)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                {actions.purgingBook ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {actions.purgingBook ? 'Purging…' : 'Purge Permanently'}
              </button>
            )}
          </div>
        )}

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
          progressBusy={actions.progressBusy}
          ebooks={ebookActions.ebooks}
          onToggleFinished={actions.handleToggleFinished}
          onResetProgress={actions.handleResetProgress}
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
              audibleRegion={actions.audibleRegion}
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
              open={bookmarkState.bookmarksOpen}
              onToggle={() => bookmarkState.setBookmarksOpen((v) => !v)}
              isCurrentBook={isCurrentBook}
              currentPlaybackClock={<CurrentPlaybackClock />}
              detailTimeline={detailTimeline}
              newBookmarkTitle={bookmarkState.newBookmarkTitle}
              onNewBookmarkTitleChange={bookmarkState.setNewBookmarkTitle}
              creatingBookmark={bookmarkState.creatingBookmark}
              bookmarkError={bookmarkState.bookmarkError}
              editingBookmarkId={bookmarkState.editingBookmarkId}
              editingBookmarkTitle={bookmarkState.editingBookmarkTitle}
              savingBookmarkId={bookmarkState.savingBookmarkId}
              deletingBookmarkId={bookmarkState.deletingBookmarkId}
              onCreateBookmark={(e) => void bookmarkState.handleCreateDetailBookmark(e)}
              onStartEditBookmark={(bm) => {
                bookmarkState.setEditingBookmarkId(bm.id);
                bookmarkState.setEditingBookmarkTitle(bm.title);
                bookmarkState.setBookmarkError(null);
              }}
              onEditingBookmarkTitleChange={bookmarkState.setEditingBookmarkTitle}
              onCancelEditBookmark={() => bookmarkState.setEditingBookmarkId(null)}
              onSaveBookmark={(e, bookmarkId) =>
                void bookmarkState.handleSaveDetailBookmark(e, bookmarkId)
              }
              onDeleteBookmark={(bookmarkId) =>
                void bookmarkState.handleDeleteDetailBookmark(bookmarkId)
              }
              onJumpToBookmark={bookmarkState.handleJumpToDetailBookmark}
            />
          )}

          {detail && ebookActions.ebooks.length > 0 && (
            <BookEbooksSection
              bookId={detail.id}
              ebooks={ebookActions.ebooks}
              hasAudio={detail.tracks.length > 0}
              isAdmin={isAdmin}
              canDownload={canDownload}
              busy={ebookActions.ebookBusy}
              onAddEbook={ebookActions.triggerUploadEbook}
              onSetPrimary={ebookActions.handleSetPrimaryEbook}
              onUpdateLabel={ebookActions.handleUpdateEbookLabel}
              onAlignEbook={(eb) => ebookActions.setAlignTargetEbook(eb)}
              onRequestRemoveEbook={(eb) => ebookActions.setRemoveTargetEbook(eb)}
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
            hasEbook={ebookActions.ebooks.some((eb) => isEpubEbook(eb))}
            epubCount={ebookActions.ebooks.filter((eb) => isEpubEbook(eb)).length}
            hasCover={detail.hasCover}
            isEmbedding={isEmbedding}
            fileMetadataSynced={detail.fileMetadataSynced}
            fileMetadataDiffCount={detail.fileMetadataDiffCount}
            onClose={() => setShowEmbedModal(false)}
            onEmbedStarted={onEmbedJobUpdate}
          />
        </Suspense>
      )}

      <BookDetailConfirmModals
        displayBook={displayBook}
        detail={detail}
        isAdmin={isAdmin}
        pendingProgressAction={actions.pendingProgressAction}
        onCloseProgressAction={() => actions.setPendingProgressAction(null)}
        onConfirmProgressAction={actions.handleSetProgress}
        pendingDeleteFile={pendingDeleteFile}
        deletingFilePath={deletingFilePath}
        onConfirmDeleteFile={confirmDeleteLibraryFile}
        onCloseDeleteFile={() => setPendingDeleteFile(null)}
        confirmPurgeOpen={actions.confirmPurgeOpen}
        purgingBook={actions.purgingBook}
        onConfirmPurge={actions.confirmPurgeMissingBook}
        onClosePurge={() => actions.setConfirmPurgeOpen(false)}
        collectionModalOpen={collectionModalOpen}
        onCloseCollectionModal={() => setCollectionModalOpen(false)}
        downloadUpdateModalOpen={downloadUpdateModalOpen}
        dl={dl}
        onCloseDownloadUpdateModal={() => setDownloadUpdateModalOpen(false)}
        confirmRemoveDownloadOpen={confirmRemoveDownloadOpen}
        onCloseRemoveDownload={() => setConfirmRemoveDownloadOpen(false)}
        ebookActions={ebookActions}
      />
    </div>
  );
}
