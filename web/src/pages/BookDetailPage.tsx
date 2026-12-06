import {
  AlertTriangle,
  ArrowLeft,
  BookCheck,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  History,
  ImagePlus,
  LibraryBig,
  Link2,
  ListPlus,
  Loader2,
  Maximize2,
  Monitor,
  Pause,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  type ChangeEvent,
  type FormEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ProgressActionConfirmModal,
  type ProgressConfirmAction,
} from '../components/batch/ProgressActionConfirmModal';
import { BookAudioTracksAccordion } from '../components/book-detail/BookAudioTracksAccordion';
import { BookBookmarksAccordion } from '../components/book-detail/BookBookmarksAccordion';
import { BookChaptersAccordion } from '../components/book-detail/BookChaptersAccordion';
import { BookLibraryFilesAccordion } from '../components/book-detail/BookLibraryFilesAccordion';
import { HardcoverBookRow } from '../components/books/HardcoverBookRow';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { AddToCollectionModal } from '../components/library/AddToCollectionModal';
import { getBookSeriesSequence, SeriesSequenceBadge } from '../components/library/BookCard';
import { BookCover, buildCoverUrl } from '../components/library/BookCover';
import { BookExternalLinksMenu } from '../components/library/BookExternalLinksMenu';
import { BookManageMenu } from '../components/library/BookManageMenu';
import { ClearableInput } from '../components/ui/ClearableInput';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { LazyRichTextEditor } from '../components/ui/LazyRichTextEditor';
import { ExpandableRichText } from '../components/ui/RichText';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadsContext';
import { usePlayerState, usePlayerTime } from '../context/PlayerContext';
import { ApiError, api } from '../lib/api';
import { getOrFetchBookDetail } from '../lib/book-prefetch';
import { buildBookTimeline, resolveBookPosition } from '../lib/chapters';
import {
  copyTextToClipboard,
  resolveClientTarget,
  triggerOpenClientFolder,
  useClientFolderPreferences,
} from '../lib/client-paths';
import { preloadCoverUrls } from '../lib/cover-preload';
import { getCachedDetail, setCachedDetail } from '../lib/detail-cache';
import {
  AUDIBLE_REGION_TLD,
  buildAudibleAsinUrl,
  readStoredAudibleRegion,
  writeStoredAudibleRegion,
} from '../lib/external-links';
import {
  formatBytes,
  formatClock,
  formatDelimitedList,
  formatDurationLong,
  formatPublishedDate,
  formatRelativeTime,
  parseDelimitedList,
  splitFilePath,
} from '../lib/format';
import { buildAudioTracksTreeRows, buildLibraryFilesTreeRows } from '../lib/library-files-tree';
import { LibraryIcon } from '../lib/library-icons';
import { libraryPaths } from '../lib/library-routes';
import {
  formatMatchDateTime,
  formatMatchMethodLabel,
  formatMatchSourceLabel,
} from '../lib/match-sources';
import { getOfflineBook } from '../lib/offline-db';
import { canUserDownload } from '../lib/permissions';
import { getBookOverallPositionSec, isBookInProgress } from '../lib/progress';
import { useAdaptiveRowLabel } from '../lib/useAdaptiveRowLabel';
import { usePopoverPosition } from '../lib/usePopoverPosition';
import type {
  AudibleRegion,
  BatchJob,
  BookDetail,
  BookLibraryFiles,
  Bookmark,
  BookSummary,
  EmbedJob,
  LibraryDirectoryEntry,
  LibraryFile,
  LibrarySummary,
  Progress,
} from '../types/api';

interface BookDetailPageProps {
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
  onDeleteBook?: (book: BookSummary) => void;
  onOpenClientFolderSetup?: () => void;
  onBookLoaded?: (book: BookDetail) => void;
  onBookUpdated: (book: BookSummary, coverChanged?: boolean) => void;
  onBookPurged?: (title: string) => void;
  onProgressChanged: (progress: Progress) => void;
}

const LazyAudibleMatchPanel = lazy(() =>
  import('../components/library/AudibleMatchPanel').then((m) => ({ default: m.AudibleMatchPanel }))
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
const LazyBookHistoryModal = lazy(() =>
  import('../components/library/BookHistoryModal').then((m) => ({ default: m.BookHistoryModal }))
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
const LazyCoverLightbox = lazy(() =>
  import('../components/ui/CoverLightbox').then((m) => ({ default: m.CoverLightbox }))
);

function CurrentPlaybackClock() {
  const { overallTime } = usePlayerTime();
  return <>{formatClock(overallTime)}</>;
}

export function BookDetailPage({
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
  onDeleteBook,
  onOpenClientFolderSetup,
  onBookLoaded,
  onBookUpdated,
  onBookPurged,
  onProgressChanged,
}: BookDetailPageProps) {
  const { id: bookId } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const player = usePlayerState();
  const downloads = useDownloads();
  const [confirmDeleteDownload, setConfirmDeleteDownload] = useState(false);
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [queuedFeedback, setQueuedFeedback] = useState(false);
  const isAdmin = user?.role === 'admin';
  const canDownload = canUserDownload(user);

  const initialCachedDetail = bookId
    ? (getCachedDetail<BookDetail>(`book:${bookId}`) ?? null)
    : null;
  const [detail, setDetail] = useState<BookDetail | null>(initialCachedDetail);
  const [loading, setLoading] = useState(!initialCachedDetail);
  const [error, setError] = useState<string | null>(null);
  const [startingLoudness, setStartingLoudness] = useState(false);
  const locationStateSummary =
    (location.state as { bookSummary?: BookSummary } | null)?.bookSummary ?? null;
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
  const [tracksOpen, setTracksOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [metadataInspectorMounted, setMetadataInspectorMounted] = useState(false);
  const [historyAccordionMounted, setHistoryAccordionMounted] = useState(false);
  const [bookFiles, setBookFiles] = useState<BookLibraryFiles | null>(null);
  const [bookFilesLoading, setBookFilesLoading] = useState(false);
  const [bookFilesError, setBookFilesError] = useState<string | null>(null);
  const bookFilesReqIdRef = useRef(0);
  const filesRefreshInitRef = useRef(false);
  const loadBookFiles = useCallback(async (targetBookId: string) => {
    const reqId = ++bookFilesReqIdRef.current;
    setBookFilesLoading(true);
    setBookFilesError(null);
    try {
      const files = await api.getBookFiles(targetBookId);
      if (bookFilesReqIdRef.current !== reqId) return;
      setBookFiles(files);
    } catch (err) {
      if (bookFilesReqIdRef.current !== reqId) return;
      setBookFilesError(err instanceof ApiError ? err.message : 'Failed to load library files');
    } finally {
      if (bookFilesReqIdRef.current === reqId) {
        setBookFilesLoading(false);
      }
    }
  }, []);
  const [newBookmarkTitle, setNewBookmarkTitle] = useState('');
  const [creatingBookmark, setCreatingBookmark] = useState(false);
  const [editingBookmarkId, setEditingBookmarkId] = useState<string | null>(null);
  const [editingBookmarkTitle, setEditingBookmarkTitle] = useState('');
  const [savingBookmarkId, setSavingBookmarkId] = useState<string | null>(null);
  const [deletingBookmarkId, setDeletingBookmarkId] = useState<string | null>(null);
  const [bookmarkError, setBookmarkError] = useState<string | null>(null);
  const [collapsedTrackDirs, setCollapsedTrackDirs] = useState<Set<string>>(() => new Set());
  const [collapsedLibraryDirs, setCollapsedLibraryDirs] = useState<Set<string>>(() => new Set());
  const [expandedSiblingDirs, setExpandedSiblingDirs] = useState<Set<string>>(() => new Set());
  const [loadedLibraryDirs, setLoadedLibraryDirs] = useState<
    Record<string, LibraryDirectoryEntry[]>
  >({});
  const [loadingLibraryDirs, setLoadingLibraryDirs] = useState<Set<string>>(() => new Set());
  const toggleTrackDir = useCallback((relativePath: string) => {
    setCollapsedTrackDirs((prev) => {
      const next = new Set(prev);
      if (next.has(relativePath)) {
        next.delete(relativePath);
      } else {
        next.add(relativePath);
      }
      return next;
    });
  }, []);
  const toggleLibraryDir = useCallback((relativePath: string) => {
    setCollapsedLibraryDirs((prev) => {
      const next = new Set(prev);
      if (next.has(relativePath)) {
        next.delete(relativePath);
      } else {
        next.add(relativePath);
      }
      return next;
    });
  }, []);
  const handleToggleSiblingDir = useCallback(
    async (relativePath: string) => {
      if (!detail) return;
      if (expandedSiblingDirs.has(relativePath)) {
        setExpandedSiblingDirs((prev) => {
          const next = new Set(prev);
          next.delete(relativePath);
          return next;
        });
        return;
      }

      setExpandedSiblingDirs((prev) => {
        const next = new Set(prev);
        next.add(relativePath);
        return next;
      });

      if (loadedLibraryDirs[relativePath] !== undefined || loadingLibraryDirs.has(relativePath)) {
        return;
      }

      setLoadingLibraryDirs((prev) => {
        const next = new Set(prev);
        next.add(relativePath);
        return next;
      });

      try {
        const dir = await api.getBookDirectory(detail.id, relativePath);
        setLoadedLibraryDirs((prev) => ({
          ...prev,
          [relativePath]: dir.entries,
        }));
      } catch (err) {
        setExpandedSiblingDirs((prev) => {
          const next = new Set(prev);
          next.delete(relativePath);
          return next;
        });
        setStatusMsg(err instanceof ApiError ? err.message : 'Failed to load folder contents');
      } finally {
        setLoadingLibraryDirs((prev) => {
          const next = new Set(prev);
          next.delete(relativePath);
          return next;
        });
      }
    },
    [detail, expandedSiblingDirs, loadedLibraryDirs, loadingLibraryDirs]
  );
  const audioTrackRows = useMemo(() => {
    if (!detail || !tracksOpen) return [];
    return buildAudioTracksTreeRows({
      tracks: detail.tracks,
      bookRelativePath: detail.relativePath,
      collapsedDirs: collapsedTrackDirs,
    });
  }, [detail, tracksOpen, collapsedTrackDirs]);
  const libraryFileRows = useMemo(() => {
    if (!detail || !bookFiles) return [];
    return buildLibraryFilesTreeRows({
      libraryParentDirectories: bookFiles.libraryParentDirectories ?? [],
      libraryFiles: bookFiles.libraryFiles,
      bookRelativePath: detail.relativePath,
      bookFullPath: detail.fullPath,
      pathKind: bookFiles.pathKind ?? detail.pathKind,
      collapsedDirs: collapsedLibraryDirs,
      expandedSiblingDirs,
      loadedDirs: loadedLibraryDirs,
      loadingDirs: loadingLibraryDirs,
    });
  }, [
    detail,
    bookFiles,
    collapsedLibraryDirs,
    expandedSiblingDirs,
    loadedLibraryDirs,
    loadingLibraryDirs,
  ]);
  const [showFilePath, setShowFilePath] = useState(false);
  const [revealedStatusDates, setRevealedStatusDates] = useState<{
    matched: boolean;
    organized: boolean;
    loudness: boolean;
  }>({ matched: false, organized: false, loudness: false });
  const toggleStatusDate = useCallback((field: 'matched' | 'organized' | 'loudness') => {
    setRevealedStatusDates((prev) => ({ ...prev, [field]: !prev[field] }));
  }, []);
  const [copiedPathKind, setCopiedPathKind] = useState<'client' | 'server' | null>(null);
  const copyFilePathTimeoutRef = useRef<number | null>(null);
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
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const adminPanelRef = useRef<HTMLElement | null>(null);
  const stickyHeaderRef = useRef<HTMLDivElement | null>(null);
  const [stickyHeaderHeight, setStickyHeaderHeight] = useState(0);

  useEffect(() => {
    const el = stickyHeaderRef.current;
    if (!el) return;
    const updateHeight = () => {
      const next = Math.ceil(el.getBoundingClientRect().height);
      setStickyHeaderHeight((prev) => (prev === next ? prev : next));
    };
    updateHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [displayBook?.id]);
  const [deletingFilePath, setDeletingFilePath] = useState<string | null>(null);
  const [metaInspectorTick, setMetaInspectorTick] = useState(0);
  const [failedCoverSrc, setFailedCoverSrc] = useState<string | null>(null);
  const [audibleRegion, setAudibleRegion] = useState<AudibleRegion>(() =>
    readStoredAudibleRegion()
  );
  const handleAudibleRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setAudibleRegion(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);
  const [coverLightboxOpen, setCoverLightboxOpen] = useState(false);

  // Admin metadata editing state
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const [matchingAudible, setMatchingAudible] = useState(false);
  const [showEmbedModal, setShowEmbedModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showPathHistoryModal, setShowPathHistoryModal] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverMenuOpen, setCoverMenuOpen] = useState(false);
  const [coverUrlOpen, setCoverUrlOpen] = useState(false);
  const [coverUrlInput, setCoverUrlInput] = useState('');
  const coverMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!coverMenuOpen && !coverUrlOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (coverMenuRef.current && !coverMenuRef.current.contains(e.target as Node)) {
        setCoverMenuOpen(false);
        setCoverUrlOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCoverMenuOpen(false);
        setCoverUrlOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [coverMenuOpen, coverUrlOpen]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formSubtitle, setFormSubtitle] = useState('');
  const [formAuthor, setFormAuthor] = useState('');
  const [formNarrator, setFormNarrator] = useState('');
  const [formPublisher, setFormPublisher] = useState('');
  const [formSeriesRows, setFormSeriesRows] = useState<Array<{ name: string; sequence: string }>>(
    []
  );
  const [formYear, setFormYear] = useState('');
  const [formPublishedDate, setFormPublishedDate] = useState('');
  const [formGenres, setFormGenres] = useState('');
  const [formTags, setFormTags] = useState('');
  const [formLanguage, setFormLanguage] = useState('');
  const [formAsin, setFormAsin] = useState('');
  const [formIsbn, setFormIsbn] = useState('');
  const [formExplicit, setFormExplicit] = useState(false);
  const [formAbridged, setFormAbridged] = useState(false);
  const [formDescription, setFormDescription] = useState('');
  const [writeSidecar, setWriteSidecar] = useState(true);
  const [purgingBook, setPurgingBook] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prevBookIdRef = useRef<string | undefined>(undefined);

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

  const populateFormFromBook = (data: BookSummary) => {
    setFormTitle(data.title);
    setFormSubtitle(data.subtitle ?? '');
    setFormAuthor(data.author ?? '');
    setFormNarrator(data.narrator ?? '');
    setFormPublisher(data.publisher ?? '');
    setFormSeriesRows(
      data.seriesList.length > 0
        ? data.seriesList.map((s) => ({ name: s.name, sequence: s.sequence ?? '' }))
        : data.series
          ? [{ name: data.series, sequence: data.seriesIndex ?? '' }]
          : []
    );
    setFormYear(data.publishedYear ? String(data.publishedYear) : '');
    setFormPublishedDate(data.publishedDate ?? '');
    setFormGenres(formatDelimitedList(data.genres));
    setFormTags(formatDelimitedList(data.tags));
    setFormLanguage(data.language ?? '');
    setFormAsin(data.asin ?? '');
    setFormIsbn(data.isbn ?? '');
    setFormExplicit(data.explicit);
    setFormAbridged(data.abridged);
    setFormDescription(data.description ?? '');
  };

  useEffect(() => {
    if (!bookId) return;
    let active = true;
    const isNewBook = prevBookIdRef.current !== bookId;
    prevBookIdRef.current = bookId;
    const cached = getCachedDetail<BookDetail>(`book:${bookId}`);

    if (isNewBook) {
      if (cached) {
        setDetail(cached);
        populateFormFromBook(cached);
        setLoading(false);
      } else {
        setDetail(null);
        setLoading(true);
      }
      setEditing(false);
      setMatchingAudible(false);
      setShowEmbedModal(false);
      setStatusMsg(null);
      setChaptersOpen(false);
      setBookmarksOpen(false);
      setTracksOpen(false);
      setFilesOpen(false);
      setMetadataInspectorMounted(false);
      setHistoryAccordionMounted(false);
      bookFilesReqIdRef.current += 1;
      setBookFiles(null);
      setBookFilesLoading(false);
      setBookFilesError(null);
      setCollapsedTrackDirs(new Set());
      setCollapsedLibraryDirs(new Set());
      setExpandedSiblingDirs(new Set());
      setLoadedLibraryDirs({});
      setLoadingLibraryDirs(new Set());
      setNewBookmarkTitle('');
      setEditingBookmarkId(null);
      setBookmarkError(null);
      setShowFilePath(false);
      setRevealedStatusDates({ matched: false, organized: false, loudness: false });
      setCopiedPathKind(null);
      if (copyFilePathTimeoutRef.current !== null) {
        window.clearTimeout(copyFilePathTimeoutRef.current);
        copyFilePathTimeoutRef.current = null;
      }
      setOpenMenuKey(null);
      setFailedCoverSrc(null);
    }
    setError(null);

    if (!cached) {
      void getOfflineBook(bookId).then((offline) => {
        if (!active || !offline) return;
        setCachedDetail(`book:${bookId}`, offline.detail);
        setDetail((prev) => prev ?? offline.detail);
        if (!editingRef.current || isNewBook) {
          populateFormFromBook(offline.detail);
        }
        setLoading(false);
        onBookLoaded?.(offline.detail);
      });
    }

    getOrFetchBookDetail(bookId, { force: !isNewBook })
      .then((data) => {
        if (!active) return;
        setCachedDetail(`book:${bookId}`, data);
        setDetail(data);
        downloads.reconcileWithBookDetail(data);
        if (!editingRef.current || isNewBook) {
          populateFormFromBook(data);
        }
        onBookLoaded?.(data);
      })
      .catch(async (err) => {
        if (!active) return;
        const offline = await getOfflineBook(bookId);
        if (!active) return;
        if (offline) {
          setCachedDetail(`book:${bookId}`, offline.detail);
          setDetail(offline.detail);
          if (!editingRef.current || isNewBook) {
            populateFormFromBook(offline.detail);
          }
          onBookLoaded?.(offline.detail);
          return;
        }
        if (cached) {
          return;
        }
        setError(err instanceof ApiError ? err.message : 'Failed to load audiobook');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [bookId, refreshKey]);

  useEffect(() => {
    if (!filesRefreshInitRef.current) {
      filesRefreshInitRef.current = true;
      return;
    }
    if (!bookId) return;
    if (filesOpen) {
      void loadBookFiles(bookId);
    } else {
      bookFilesReqIdRef.current += 1;
      setBookFiles(null);
      setBookFilesLoading(false);
      setBookFilesError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  useEffect(() => {
    if (filesOpen && detail && bookFiles === null && !bookFilesLoading && !bookFilesError) {
      void loadBookFiles(detail.id);
    }
  }, [filesOpen, detail, bookFiles, bookFilesLoading, bookFilesError, loadBookFiles]);

  useEffect(() => {
    return () => {
      if (copyFilePathTimeoutRef.current !== null) {
        window.clearTimeout(copyFilePathTimeoutRef.current);
      }
    };
  }, []);

  // Keep local book progress live-updated as PlayerContext or SSE updates progress
  useEffect(() => {
    if (!bookId) return;
    return player.subscribeProgress((updated) => {
      if (updated.bookId === bookId) {
        setDetail((prev) => (prev ? { ...prev, progress: updated } : prev));
      }
    });
  }, [bookId, player]);

  // Keep local book bookmarks live-updated as PlayerBar or SSE modifies bookmarks
  useEffect(() => {
    if (!bookId) return;
    return player.subscribeBookmarks((updatedBookId, items) => {
      if (updatedBookId === bookId) {
        setDetail((prev) => (prev ? { ...prev, bookmarks: items } : prev));
      }
    });
  }, [bookId, player]);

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

  // Close open row action menu on outside click or Escape
  const openMenuAnchorRef = useRef<HTMLDivElement | null>(null);
  const openMenuPanelRef = useRef<HTMLDivElement | null>(null);
  const rowMenuPopoverStyle = usePopoverPosition({
    open: openMenuKey !== null,
    anchorRef: openMenuAnchorRef,
    panelRef: openMenuPanelRef,
    align: 'right',
    side: 'bottom',
    offset: 4,
    recomputeKey: openMenuKey,
  });

  useEffect(() => {
    if (!openMenuKey) return;
    const handleClick = () => setOpenMenuKey(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuKey(null);
    };
    window.addEventListener('click', handleClick);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('click', handleClick);
      window.removeEventListener('keydown', handleKey);
    };
  }, [openMenuKey]);

  const isCurrentBook = player.book?.id === displayBook?.id;
  const isFinished = displayBook?.progress?.isFinished ?? false;
  const isInProgress = displayBook ? isBookInProgress(displayBook) : false;
  const bookLibrary = useMemo(() => {
    const targetId = displayBook?.libraryId ?? activeLibraryId;
    if (!targetId) return null;
    return libraries.find((l) => l.id === targetId) ?? null;
  }, [displayBook?.libraryId, activeLibraryId, libraries]);
  const assignedLibrary = useMemo(() => {
    if (!displayBook?.libraryId) return null;
    return libraries.find((l) => l.id === displayBook.libraryId) ?? null;
  }, [displayBook?.libraryId, libraries]);
  const showSubtitleUnderTitle = bookLibrary?.showSubtitleUnderTitle === true;

  useEffect(() => {
    if (!editing && !matchingAudible) return;
    const raf = window.requestAnimationFrame(() => {
      const el = adminPanelRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.top < 0 || rect.top > window.innerHeight * 0.72) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [editing, matchingAudible]);
  const coverVersion = displayBook ? (coverVersions[displayBook.id] ?? 0) : 0;
  const heroCoverSrc = displayBook?.hasCover
    ? buildCoverUrl(displayBook.coverUrl, { version: coverVersion, size: 'thumb' })
    : null;
  const fullCoverSrc = displayBook?.hasCover
    ? buildCoverUrl(displayBook.coverUrl, { version: coverVersion, size: 'full' })
    : null;
  const canPreviewCover = Boolean(heroCoverSrc && failedCoverSrc !== heroCoverSrc);

  useEffect(() => {
    setCoverLightboxOpen(false);
  }, [bookId]);

  const openCoverLightbox = useCallback(() => {
    if (!canPreviewCover) return;
    setCoverLightboxOpen(true);
  }, [canPreviewCover]);

  const closeCoverLightbox = useCallback(() => {
    setCoverLightboxOpen(false);
  }, []);

  const [editingFinishedDate, setEditingFinishedDate] = useState(false);
  const [finishedDateInput, setFinishedDateInput] = useState('');
  const [savingFinishedDate, setSavingFinishedDate] = useState(false);
  const [progressBusy, setProgressBusy] = useState<'toggle-finished' | 'reset' | null>(null);
  const [pendingProgressAction, setPendingProgressAction] = useState<ProgressConfirmAction | null>(
    null
  );

  const toLocalDateInputValue = (iso: string | null | undefined): string => {
    const dt = iso ? new Date(iso) : new Date();
    if (Number.isNaN(dt.getTime())) return '';
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  const handleSetProgress = async (nextFinished: boolean, action: 'toggle-finished' | 'reset') => {
    if (!detail || progressBusy !== null) return;
    const lastTrack = detail.tracks[detail.tracks.length - 1];
    setProgressBusy(action);
    try {
      const nowIso = new Date().toISOString();
      const res = await api.putProgress(detail.id, {
        trackId: nextFinished ? (lastTrack?.id ?? detail.progress?.trackId ?? null) : null,
        positionSec: nextFinished ? (lastTrack?.durationSec ?? 0) : 0,
        isFinished: nextFinished,
        finishedAt: nextFinished ? nowIso : null,
        creditDuration: nextFinished,
        updatedAt: nowIso,
      });
      player.dismissBooksWithoutSync([detail.id]);
      setDetail((prev) => (prev ? { ...prev, progress: res.progress } : prev));
      setEditingFinishedDate(false);
      onProgressChanged(res.progress);
    } catch {
      // ignore
    } finally {
      setProgressBusy(null);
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

  const handleSaveFinishedDate = async () => {
    if (!detail || !finishedDateInput) return;
    const match = finishedDateInput.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return;
    const localMidday = new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      12,
      0,
      0
    );
    const lastTrack = detail.tracks[detail.tracks.length - 1];
    setSavingFinishedDate(true);
    try {
      const res = await api.putProgress(detail.id, {
        trackId: detail.progress?.trackId ?? lastTrack?.id ?? null,
        positionSec: detail.progress?.positionSec ?? lastTrack?.durationSec ?? 0,
        isFinished: true,
        finishedAt: localMidday.toISOString(),
        updatedAt: new Date().toISOString(),
      });
      setDetail((prev) => (prev ? { ...prev, progress: res.progress } : prev));
      setEditingFinishedDate(false);
      onProgressChanged(res.progress);
    } catch {
      // ignore
    } finally {
      setSavingFinishedDate(false);
    }
  };

  const handleSaveMetadata = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSavingMeta(true);
    setStatusMsg(null);
    try {
      const parsedYear = formYear.trim() ? Number.parseInt(formYear.trim(), 10) : null;
      const cleanedSeriesList = formSeriesRows
        .map((row) => ({
          name: row.name.trim(),
          sequence: row.sequence.trim() || null,
        }))
        .filter((row) => row.name.length > 0);

      const cleanedGenres = parseDelimitedList(formGenres);
      const cleanedTags = parseDelimitedList(formTags);

      const res = await api.updateBook(detail.id, {
        title: formTitle.trim() || detail.title,
        subtitle: formSubtitle.trim() || null,
        author: formAuthor.trim() || null,
        narrator: formNarrator.trim() || null,
        publisher: formPublisher.trim() || null,
        seriesList: cleanedSeriesList,
        publishedYear: parsedYear && Number.isFinite(parsedYear) ? parsedYear : null,
        publishedDate: formPublishedDate.trim() || null,
        genres: cleanedGenres,
        tags: cleanedTags,
        language: formLanguage.trim() || null,
        asin: formAsin.trim() || null,
        isbn: formIsbn.trim() || null,
        explicit: formExplicit,
        abridged: formAbridged,
        description: formDescription.trim() || null,
        writeSidecar,
      });
      setDetail((prev) => (prev ? { ...prev, ...res.book } : prev));
      onBookUpdated(res.book, false);
      player.updateActiveBookMetadata(res.book, false);
      setMetaInspectorTick((n) => n + 1);
      if (res.sidecarWritten) {
        if (filesOpen) {
          void loadBookFiles(detail.id);
        } else {
          setBookFiles(null);
        }
      }
      setEditing(false);
      setStatusMsg(
        res.sidecarWritten
          ? 'Saved metadata to database and metadata.json.'
          : 'Saved metadata to database.'
      );
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : 'Failed to save metadata');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !detail) return;
    setUploadingCover(true);
    setStatusMsg(null);
    try {
      const res = await api.uploadCover(detail.id, file, true);
      const updatedSummary: BookSummary = {
        ...detail,
        hasCover: true,
        coverUrl: res.coverUrl,
      };
      setDetail((prev) => (prev ? { ...prev, hasCover: true, coverUrl: res.coverUrl } : prev));
      onBookUpdated(updatedSummary, true);
      player.updateActiveBookMetadata(updatedSummary, true);
      if (res.sidecarWritten) {
        if (filesOpen) {
          void loadBookFiles(detail.id);
        } else {
          setBookFiles(null);
        }
      }
      setStatusMsg(
        res.sidecarWritten
          ? 'Cover updated and saved alongside audiobook.'
          : 'Cover updated in cache.'
      );
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : 'Cover upload failed');
    } finally {
      setUploadingCover(false);
      e.target.value = '';
    }
  };

  const handleCoverFromUrl = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = coverUrlInput.trim();
    if (!trimmed || !detail) return;
    setUploadingCover(true);
    setStatusMsg(null);
    try {
      const res = await api.importBookCoverFromUrl(detail.id, trimmed, true);
      const updatedSummary: BookSummary = {
        ...detail,
        hasCover: true,
        coverUrl: res.coverUrl,
      };
      setDetail((prev) => (prev ? { ...prev, hasCover: true, coverUrl: res.coverUrl } : prev));
      onBookUpdated(updatedSummary, true);
      player.updateActiveBookMetadata(updatedSummary, true);
      if (res.sidecarWritten) {
        if (filesOpen) {
          void loadBookFiles(detail.id);
        } else {
          setBookFiles(null);
        }
      }
      setCoverUrlInput('');
      setCoverUrlOpen(false);
      setStatusMsg(
        res.sidecarWritten
          ? 'Cover imported from URL and saved alongside audiobook.'
          : 'Cover imported from URL into cache.'
      );
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : 'Failed to import cover from URL');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleCreateDetailBookmark = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !isCurrentBook || creatingBookmark) return;
    setCreatingBookmark(true);
    setBookmarkError(null);
    try {
      await player.createBookmark(newBookmarkTitle);
      setNewBookmarkTitle('');
    } catch (err) {
      setBookmarkError(err instanceof ApiError ? err.message : 'Failed to create bookmark');
    } finally {
      setCreatingBookmark(false);
    }
  };

  const handleSaveDetailBookmark = async (e: FormEvent, bookmarkId: string) => {
    e.preventDefault();
    if (!detail || savingBookmarkId) return;
    const trimmed = editingBookmarkTitle.trim();
    if (!trimmed) return;
    setSavingBookmarkId(bookmarkId);
    setBookmarkError(null);
    try {
      const updated = await player.updateBookmark(bookmarkId, trimmed);
      if (updated) {
        const next = detail.bookmarks.map((bm) => (bm.id === bookmarkId ? updated : bm));
        setDetail((prev) => (prev ? { ...prev, bookmarks: next } : prev));
        setEditingBookmarkId(null);
      }
    } catch (err) {
      setBookmarkError(err instanceof ApiError ? err.message : 'Failed to update bookmark');
    } finally {
      setSavingBookmarkId(null);
    }
  };

  const handleDeleteDetailBookmark = async (bookmarkId: string) => {
    if (!detail || deletingBookmarkId) return;
    setDeletingBookmarkId(bookmarkId);
    setBookmarkError(null);
    try {
      await player.deleteBookmark(bookmarkId);
      const next = detail.bookmarks.filter((bm) => bm.id !== bookmarkId);
      setDetail((prev) => (prev ? { ...prev, bookmarks: next } : prev));
      if (editingBookmarkId === bookmarkId) {
        setEditingBookmarkId(null);
      }
    } catch (err) {
      setBookmarkError(err instanceof ApiError ? err.message : 'Failed to delete bookmark');
    } finally {
      setDeletingBookmarkId(null);
    }
  };

  const handleJumpToDetailBookmark = (bm: Bookmark) => {
    if (!detail) return;
    if (isCurrentBook) {
      void player.jumpToBookmark(bm, true);
      return;
    }
    const matchingTrack = bm.trackId ? detail.tracks.find((t) => t.id === bm.trackId) : undefined;
    if (matchingTrack) {
      void player.playBook(detail.id, {
        trackId: matchingTrack.id,
        positionSec: bm.positionSec,
        autoplay: true,
      });
      return;
    }
    const resolved = resolveBookPosition(detail.tracks, bm.timeSec, detail.durationSec);
    if (resolved) {
      void player.playBook(detail.id, {
        trackId: resolved.trackId,
        positionSec: resolved.trackPositionSec,
        autoplay: true,
      });
    }
  };

  const [pendingDeleteFile, setPendingDeleteFile] = useState<LibraryFile | null>(null);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = useState(false);

  const handleDeleteLibraryFile = (file: LibraryFile) => {
    if (!detail || !isAdmin) return;
    setOpenMenuKey(null);
    setPendingDeleteFile(file);
  };

  const confirmDeleteLibraryFile = async () => {
    if (!detail || !isAdmin || !pendingDeleteFile) return;
    const file = pendingDeleteFile;
    setDeletingFilePath(file.relativePath);
    setStatusMsg(null);
    try {
      await api.deleteBookFile(detail.id, file.relativePath);
      const updated = await api.getBook(detail.id);
      setDetail(updated);
      void loadBookFiles(detail.id);
      onBookUpdated(updated, false);
      setMetaInspectorTick((n) => n + 1);
      setStatusMsg(`Deleted ${file.filename}.`);
      setPendingDeleteFile(null);
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : `Failed to delete ${file.filename}`);
      setPendingDeleteFile(null);
    } finally {
      setDeletingFilePath(null);
    }
  };

  // Keep detail cache in sync across local mutations (metadata, cover, progress, bookmarks)
  useEffect(() => {
    if (detail) {
      setCachedDetail(`book:${detail.id}`, detail);
    }
  }, [detail]);

  const headerLeftRef = useRef<HTMLDivElement | null>(null);
  const headerTitleRef = useRef<HTMLHeadingElement | null>(null);
  const headerControlsRef = useRef<HTMLDivElement | null>(null);
  const isAnalyzingLoudness =
    startingLoudness || Boolean(detail && analyzingLoudnessBookIds?.has(detail.id));
  const bookManageLabel = isQuickMatching
    ? 'Matching…'
    : isEmbedding
      ? 'Embedding…'
      : isAnalyzingLoudness
        ? 'Analyzing…'
        : 'Manage';
  const collapseManageLabel = useAdaptiveRowLabel({
    rowRef: stickyHeaderRef,
    leftRef: headerLeftRef,
    titleRef: headerTitleRef,
    controlsRef: headerControlsRef,
    title: displayBook?.title ?? '',
    label: bookManageLabel,
    enabled: Boolean(isAdmin && hasFullDetail),
  });

  if (loading && !displayBook) {
    return <PageLoadingPlaceholder active={true} />;
  }

  const paths = libraryPaths(displayBook?.libraryId ?? activeLibraryId);

  if (error || !displayBook) {
    return (
      <div className="space-y-4">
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
  const totalSizeBytes = detail
    ? detail.tracks.reduce((sum, t) => sum + (t.sizeBytes ?? 0), 0)
    : displayBook.sizeBytes;
  const publishedDisplay = formatPublishedDate(
    displayBook.publishedDate,
    displayBook.publishedYear
  );
  const matchedDateLabel = formatMatchDateTime(displayBook.matchedAt);
  const organizedDateLabel = formatMatchDateTime(displayBook.organizedAt);
  const loudnessDateLabel = formatMatchDateTime(displayBook.loudness?.analyzedAt);
  const audibleAsinUrl = displayBook.asin
    ? buildAudibleAsinUrl(displayBook.asin, audibleRegion)
    : null;
  const primaryFilePath = detail ? (detail.tracks[0]?.fullPath ?? detail.fullPath ?? null) : null;
  const extraTrackCount = detail && detail.tracks.length > 1 ? detail.tracks.length - 1 : 0;
  const splitPath = primaryFilePath ? splitFilePath(primaryFilePath) : null;
  const splitClientPath = resolvedClientTarget
    ? splitFilePath(resolvedClientTarget.clientPath)
    : null;

  const handleCopyPath = async (text: string | null, kind: 'client' | 'server') => {
    if (!text) return;
    const copied = await copyTextToClipboard(text);
    if (copied) {
      setCopiedPathKind(kind);
      if (copyFilePathTimeoutRef.current !== null) {
        window.clearTimeout(copyFilePathTimeoutRef.current);
      }
      copyFilePathTimeoutRef.current = window.setTimeout(() => {
        setCopiedPathKind(null);
        copyFilePathTimeoutRef.current = null;
      }, 1500);
    }
  };

  const handlePurgeMissingBook = () => {
    if (!detail?.missingAt) return;
    setConfirmPurgeOpen(true);
  };

  const confirmPurgeMissingBook = async () => {
    if (!detail?.missingAt) return;
    setPurgingBook(true);
    setStatusMsg(null);
    try {
      await api.pruneMissingBook(detail.id);
      setConfirmPurgeOpen(false);
      onBookPurged?.(detail.title);
      navigate(paths.issues, { replace: true });
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : 'Failed to purge audiobook');
      setConfirmPurgeOpen(false);
    } finally {
      setPurgingBook(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Sticky Book Detail Header */}
      <div
        ref={stickyHeaderRef}
        className="sticky z-[25] -mx-4 -mt-6 flex items-center justify-between gap-2 border-b border-stone-800/60 bg-stone-950/90 px-4 py-2 backdrop-blur-md sm:-mx-6 sm:px-6 sm:py-2.5 lg:-mx-8 lg:px-8"
        style={{ top: 'var(--app-sticky-top, 65px)' }}
      >
        {/* Left: Back + Title + progress + badges */}
        <div ref={headerLeftRef} className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            title="Back"
            aria-label="Back"
            onClick={() => {
              const historyIdx = (window.history.state as { idx?: number } | null)?.idx;
              if (typeof historyIdx === 'number' ? historyIdx > 0 : window.history.length > 1) {
                navigate(-1);
              } else {
                navigate(displayBook.missingAt ? paths.issues : paths.books);
              }
            }}
            className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-amber-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h1
                ref={headerTitleRef}
                className="line-clamp-2 text-base font-bold leading-snug text-stone-100 sm:text-lg lg:line-clamp-1"
              >
                {displayBook.title}
              </h1>
              {(isFinished || progressPct > 0) && (
                <span className="shrink-0 whitespace-nowrap text-xs font-medium text-stone-400">
                  {isFinished ? 'Finished' : `${progressPct}%`}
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
            </div>
          </div>
        </div>

        {/* Right: Manage & External Links */}
        <div ref={headerControlsRef} className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {isAdmin && hasFullDetail && (
            <BookManageMenu
              book={detail}
              editing={editing}
              onToggleEdit={() => {
                setEditing((v) => !v);
                setMatchingAudible(false);
              }}
              onDelete={onDeleteBook ? () => onDeleteBook(detail) : undefined}
              matchingAudible={matchingAudible}
              isQuickMatching={isQuickMatching}
              canCancelQuickMatch={canCancelQuickMatch}
              isCancellingQuickMatch={isCancellingQuickMatch}
              align="right"
              size="sm"
              iconOnlyOnMobile={collapseManageLabel}
              onQuickMatch={
                onQuickMatchBook
                  ? () => {
                      setEditing(false);
                      setMatchingAudible(false);
                      onQuickMatchBook(detail);
                    }
                  : undefined
              }
              onCancelQuickMatch={
                onCancelQuickMatchBook ? () => onCancelQuickMatchBook(detail.id) : undefined
              }
              onToggleAudibleMatch={() => {
                setMatchingAudible((v) => !v);
                setEditing(false);
              }}
              isEmbedding={isEmbedding}
              embedPercent={embedJob?.percent ?? 0}
              trackCount={detail.tracks.length}
              onEmbedMetadata={() => setShowEmbedModal(true)}
              isAnalyzingLoudness={
                startingLoudness || Boolean(analyzingLoudnessBookIds?.has(detail.id))
              }
              onAnalyzeLoudness={async () => {
                if (startingLoudness || analyzingLoudnessBookIds?.has(detail.id)) return;
                setStartingLoudness(true);
                setError(null);
                try {
                  await api.batchAnalyzeLoudness({ bookIds: [detail.id], force: true });
                } catch (err) {
                  setError(
                    err instanceof Error ? err.message : 'Failed to start loudness analysis'
                  );
                } finally {
                  setStartingLoudness(false);
                }
              }}
              onOrganize={
                onOrganizeBook && !detail.missingAt ? () => onOrganizeBook(detail) : undefined
              }
              onViewHistory={() => setShowHistoryModal(true)}
              clientTarget={
                resolvedClientTarget && clientFolderPrefs.protocolHandlerEnabled
                  ? resolvedClientTarget
                  : null
              }
              onOpenClientFolder={triggerOpenClientFolder}
            />
          )}

          <BookExternalLinksMenu
            book={displayBook}
            region={audibleRegion}
            onRegionChange={handleAudibleRegionChange}
            customSearchLinks={player.customSearchLinks}
            onCustomSearchLinksChange={(links) =>
              player.updatePreferences({ customSearchLinks: links })
            }
            align="right"
            size="sm"
            iconOnlyOnMobile
          />
        </div>
      </div>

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
              onClick={() => void handlePurgeMissingBook()}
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

      {/* Hero Section */}
      <div className="grid grid-cols-1 gap-y-5 md:grid-cols-[auto_minmax(0,1fr)] md:grid-rows-[auto_1fr] md:gap-x-7 md:gap-y-0">
        <div className="relative order-1 mx-auto mb-2 aspect-square w-56 shrink-0 overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl sm:w-64 md:order-none md:row-span-2 md:mx-0 md:mb-0 md:self-start">
          {canPreviewCover ? (
            <button
              type="button"
              onClick={openCoverLightbox}
              onMouseEnter={() => preloadCoverUrls([fullCoverSrc])}
              onFocus={() => preloadCoverUrls([fullCoverSrc])}
              aria-label={`View larger cover for ${displayBook.title}`}
              title="Click to view larger cover"
              className="group/cover relative block h-full w-full cursor-zoom-in overflow-hidden rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
            >
              <BookCover
                bookId={displayBook.id}
                title={displayBook.title}
                author={displayBook.author}
                coverUrl={displayBook.coverUrl}
                coverVersion={coverVersion}
                size="thumb"
                priority
                decoding="sync"
                onImageError={() => setFailedCoverSrc(heroCoverSrc)}
                className="transition-transform duration-200 group-hover/cover:scale-[1.03]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-stone-950/75 text-stone-100 opacity-0 shadow-lg ring-1 ring-white/15 backdrop-blur-sm transition-opacity duration-150 group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100"
              >
                <Maximize2 className="h-4 w-4" />
              </span>
            </button>
          ) : (
            <BookCover
              bookId={displayBook.id}
              title={displayBook.title}
              author={displayBook.author}
              coverUrl={null}
              coverVersion={coverVersion}
              size="thumb"
              priority
            />
          )}
          <SeriesSequenceBadge
            sequence={getBookSeriesSequence(displayBook)}
            className="right-3 top-3 z-10 px-2.5 py-0.5 text-xs"
          />
          {isAdmin && hasFullDetail && (
            <>
              <input
                ref={fileInputRef}
                id="book-cover-upload"
                name="cover"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleCoverUpload}
                className="hidden"
              />
              <div ref={coverMenuRef}>
                <button
                  type="button"
                  disabled={uploadingCover}
                  onClick={() => {
                    if (coverUrlOpen) {
                      setCoverUrlOpen(false);
                    } else {
                      setCoverMenuOpen((prev) => !prev);
                    }
                  }}
                  title="Change cover"
                  aria-label="Change cover"
                  aria-haspopup="menu"
                  aria-expanded={coverMenuOpen || coverUrlOpen}
                  className="absolute bottom-3 right-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-stone-950/80 text-stone-100 shadow-lg ring-1 ring-white/15 backdrop-blur-sm transition hover:bg-amber-500 hover:text-stone-950 disabled:opacity-50"
                >
                  {uploadingCover ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ImagePlus className="h-4 w-4" />
                  )}
                </button>
                {coverMenuOpen && !coverUrlOpen && (
                  <div
                    role="menu"
                    aria-label="Change cover options"
                    className="absolute bottom-12 right-3 z-20 min-w-[10.5rem] rounded-xl border border-stone-700 bg-stone-950/95 p-1 shadow-xl backdrop-blur"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={uploadingCover}
                      onClick={() => {
                        setCoverMenuOpen(false);
                        fileInputRef.current?.click();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-stone-100 transition hover:bg-amber-500 hover:text-stone-950"
                    >
                      <ImagePlus className="h-3.5 w-3.5 shrink-0" />
                      Upload image
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={uploadingCover}
                      onClick={() => {
                        setCoverMenuOpen(false);
                        setCoverUrlOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-stone-100 transition hover:bg-amber-500 hover:text-stone-950"
                    >
                      <Link2 className="h-3.5 w-3.5 shrink-0" />
                      Import from URL
                    </button>
                  </div>
                )}
                {coverUrlOpen && (
                  <form
                    onSubmit={(e) => void handleCoverFromUrl(e)}
                    className="absolute inset-x-2 bottom-12 z-20 flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-950/95 p-2 shadow-xl backdrop-blur"
                  >
                    <ClearableInput
                      id="book-cover-url"
                      name="coverUrl"
                      type="url"
                      clearSize="sm"
                      value={coverUrlInput}
                      onChange={(e) => setCoverUrlInput(e.target.value)}
                      onClear={() => setCoverUrlInput('')}
                      clearLabel="Clear cover URL"
                      placeholder="https://... (JPEG/PNG/WebP)"
                      required
                      className="min-w-0 flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs text-stone-100 outline-none focus:border-amber-500"
                    />
                    <button
                      type="submit"
                      disabled={uploadingCover || !coverUrlInput.trim()}
                      className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
                    >
                      {uploadingCover ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Fetch'}
                    </button>
                  </form>
                )}
              </div>
            </>
          )}
        </div>

        {/* Subtitle & Playback, Progress & Download Actions (title lives in sticky header) */}
        <div className="order-2 min-w-0 space-y-3 md:order-none md:col-start-2 md:row-start-1">
          {showSubtitleUnderTitle && displayBook.subtitle && (
            <p className="text-xl font-normal text-stone-200">{displayBook.subtitle}</p>
          )}

          {/* Playback, Progress & Download Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {(() => {
              const isBookDownloaded = downloads.isDownloaded(displayBook.id);
              const playDisabled =
                !isBookDownloaded &&
                (Boolean(displayBook.missingAt) || (hasFullDetail && detail.tracks.length === 0));
              return (
                <button
                  type="button"
                  disabled={playDisabled}
                  title={
                    playDisabled
                      ? displayBook.missingAt
                        ? 'Audio files are missing on disk'
                        : 'No playable audio tracks'
                      : undefined
                  }
                  onClick={() => {
                    if (isCurrentBook) {
                      void player.togglePlay();
                    } else {
                      void player.playBook(displayBook.id);
                    }
                  }}
                  className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-amber-500 px-3.5 text-sm font-semibold text-stone-950 shadow-md shadow-amber-500/15 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isCurrentBook && player.isPlaying ? (
                    <>
                      <Pause className="h-4 w-4 shrink-0 fill-current" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 shrink-0 fill-current" />
                      <span>{isInProgress ? 'Resume' : 'Play'}</span>
                    </>
                  )}
                </button>
              );
            })()}

            {isInProgress ? (
              <div className="inline-flex h-9 shrink-0 items-center divide-x divide-stone-800/80 overflow-hidden rounded-xl border border-stone-800 bg-stone-900/80">
                <button
                  type="button"
                  disabled={progressBusy !== null}
                  onClick={handleToggleFinished}
                  aria-label={isFinished ? 'Finished — mark as not finished' : 'Mark as finished'}
                  aria-pressed={isFinished}
                  title={
                    isFinished ? 'Mark as not finished and reset progress' : 'Mark as finished'
                  }
                  className={`inline-flex h-full w-9 items-center justify-center transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    isFinished
                      ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                      : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                  }`}
                >
                  {progressBusy === 'toggle-finished' ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : (
                    <BookCheck className="h-4 w-4 shrink-0" />
                  )}
                </button>

                <button
                  type="button"
                  disabled={progressBusy !== null}
                  onClick={handleResetProgress}
                  aria-label="Reset listening progress"
                  title="Reset listening progress to unlistened (0:00)"
                  className="inline-flex h-full w-9 items-center justify-center text-stone-300 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {progressBusy === 'reset' ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : (
                    <RotateCcw className="h-4 w-4 shrink-0" />
                  )}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={progressBusy !== null}
                onClick={handleToggleFinished}
                aria-label={isFinished ? 'Finished — mark as not finished' : 'Mark as finished'}
                aria-pressed={isFinished}
                title={isFinished ? 'Mark as not finished and reset progress' : 'Mark as finished'}
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  isFinished
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                    : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100'
                }`}
              >
                {progressBusy === 'toggle-finished' ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                ) : (
                  <BookCheck className="h-4 w-4 shrink-0" />
                )}
              </button>
            )}

            {(() => {
              const dl = downloads.getDownload(displayBook.id);
              if (
                dl?.status === 'downloading' ||
                dl?.status === 'queued' ||
                dl?.status === 'saving'
              ) {
                const pct =
                  dl.totalBytes > 0
                    ? Math.min(100, Math.round((dl.bytesDownloaded / dl.totalBytes) * 100))
                    : 0;
                return (
                  <button
                    type="button"
                    onClick={() => void downloads.cancelDownload(displayBook.id)}
                    title={
                      dl.status === 'saving'
                        ? 'Saving to device — click to cancel'
                        : 'Cancel download'
                    }
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20"
                  >
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>
                      {dl.status === 'queued'
                        ? 'Queued'
                        : dl.status === 'saving'
                          ? 'Saving...'
                          : `${pct}%`}
                    </span>
                    <X className="h-3.5 w-3.5 text-stone-400" />
                  </button>
                );
              }
              if (dl?.status === 'downloaded') {
                return confirmDeleteDownload ? (
                  <div className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-950/50 px-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteDownload(false);
                        void downloads.deleteDownload(displayBook.id);
                      }}
                      className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500"
                    >
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDownload(false)}
                      className="rounded-lg px-2 py-1 text-xs text-stone-300 hover:text-stone-100"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5">
                    {canDownload && dl.syncStatus === 'update_available' && (
                      <button
                        type="button"
                        disabled={!downloads.isOnline}
                        onClick={() => void downloads.redownloadBook(displayBook.id)}
                        title={
                          downloads.isOnline
                            ? 'Server audio files changed — click to re-download updated files'
                            : 'Connect to the server to update'
                        }
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                        <span>Update</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDownload(true)}
                      title="Downloaded on this device — click to delete and switch back to streaming"
                      aria-label="Downloaded on this device — click to delete and switch back to streaming"
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-200"
                    >
                      <Download className="h-4 w-4 shrink-0" />
                    </button>
                  </div>
                );
              }
              if (!canDownload) {
                return null;
              }
              return (
                <button
                  type="button"
                  disabled={
                    Boolean(displayBook.missingAt) || (hasFullDetail && detail.tracks.length === 0)
                  }
                  onClick={() => void downloads.downloadBook(displayBook.id)}
                  title="Download for offline playback"
                  aria-label="Download for offline playback"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Download className="h-4 w-4 shrink-0" />
                </button>
              );
            })()}

            <button
              type="button"
              onClick={() => setCollectionModalOpen(true)}
              title="Add to Collection / Shelf"
              aria-label="Add to Collection"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
            >
              <LibraryBig className="h-4 w-4 shrink-0" />
            </button>

            <button
              type="button"
              disabled={Boolean(displayBook.missingAt)}
              onClick={() => {
                void player.addToQueue([displayBook.id], 'end').then(() => {
                  setQueuedFeedback(true);
                  setTimeout(() => setQueuedFeedback(false), 2000);
                });
              }}
              title={queuedFeedback ? 'Added to Up-Next Queue' : 'Add to Up-Next Queue'}
              aria-label="Add to Up-Next Queue"
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition disabled:cursor-not-allowed disabled:opacity-40 ${
                queuedFeedback || player.queue.some((q) => q.id === displayBook.id)
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/20'
                  : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100'
              }`}
            >
              <ListPlus className="h-4 w-4 shrink-0" />
            </button>

            <AddToCollectionModal
              isOpen={collectionModalOpen}
              bookIds={[displayBook.id]}
              bookLabel={displayBook.title}
              isAdmin={isAdmin}
              onClose={() => setCollectionModalOpen(false)}
            />
          </div>
        </div>

        {/* Two-column structured metadata grid */}
        <dl className="order-3 grid min-w-0 grid-cols-[8rem_1fr] items-baseline gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[9rem_1fr] md:order-none md:col-start-2 md:row-start-2 md:mt-5 md:self-start">
          {displayBook.title && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Title</dt>
              <dd className="min-w-0 text-stone-200">{displayBook.title}</dd>
            </>
          )}

          {displayBook.subtitle && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Subtitle
              </dt>
              <dd className="min-w-0 text-stone-200">{displayBook.subtitle}</dd>
            </>
          )}

          {(displayBook.authors.length > 0 || displayBook.author) && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                {displayBook.authors.length > 1 ? 'Authors' : 'Author'}
              </dt>
              <dd className="min-w-0 text-stone-200">
                {displayBook.authors.length > 0
                  ? displayBook.authors.map((a, idx) => (
                      <span key={a.id}>
                        <Link
                          to={paths.authorDetail(a.id)}
                          className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                        >
                          {a.name}
                        </Link>
                        {idx < displayBook.authors.length - 1 && (
                          <span className="text-stone-500">, </span>
                        )}
                      </span>
                    ))
                  : displayBook.author}
              </dd>
            </>
          )}

          {(displayBook.narrators.length > 0 || displayBook.narrator) && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                {displayBook.narrators.length > 1 ? 'Narrators' : 'Narrator'}
              </dt>
              <dd className="min-w-0 text-stone-200">
                {displayBook.narrators.length > 0
                  ? displayBook.narrators.map((n, idx) => (
                      <span key={n.id}>
                        <Link
                          to={paths.narratorDetail(n.id)}
                          className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                        >
                          {n.name}
                        </Link>
                        {idx < displayBook.narrators.length - 1 && (
                          <span className="text-stone-500">, </span>
                        )}
                      </span>
                    ))
                  : displayBook.narrator}
              </dd>
            </>
          )}

          {(displayBook.seriesList.length > 0 || displayBook.series) && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Series
              </dt>
              <dd className="min-w-0 text-stone-200">
                {displayBook.seriesList.length > 0
                  ? displayBook.seriesList.map((s, idx) => (
                      <span key={s.id}>
                        <Link
                          to={paths.seriesDetail(s.id)}
                          className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                        >
                          {s.name}
                          {s.sequence ? ` #${s.sequence}` : ''}
                        </Link>
                        {idx < displayBook.seriesList.length - 1 && (
                          <span className="text-stone-500">, </span>
                        )}
                      </span>
                    ))
                  : `${displayBook.series}${displayBook.seriesIndex ? ` #${displayBook.seriesIndex}` : ''}`}
              </dd>
            </>
          )}

          {publishedDisplay && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                {displayBook.publishedDate ? 'Published' : 'Publish Year'}
              </dt>
              <dd className="min-w-0 text-stone-200">{publishedDisplay}</dd>
            </>
          )}

          {displayBook.publisher && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Publisher
              </dt>
              <dd className="min-w-0 text-stone-200">{displayBook.publisher}</dd>
            </>
          )}

          {displayBook.genres.length > 0 && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Genres
              </dt>
              <dd className="min-w-0 text-stone-200">
                {displayBook.genres.map((genre, idx) => (
                  <span key={genre}>
                    <Link
                      to={`${paths.books}?genre=${encodeURIComponent(genre)}`}
                      className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                    >
                      {genre}
                    </Link>
                    {idx < displayBook.genres.length - 1 && (
                      <span className="text-stone-500">, </span>
                    )}
                  </span>
                ))}
              </dd>
            </>
          )}

          {displayBook.tags.length > 0 && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Tags</dt>
              <dd className="min-w-0 text-stone-200">
                {displayBook.tags.map((tag, idx) => (
                  <span key={tag}>
                    <Link
                      to={`${paths.books}?tag=${encodeURIComponent(tag)}`}
                      className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                    >
                      {tag}
                    </Link>
                    {idx < displayBook.tags.length - 1 && (
                      <span className="text-stone-500">, </span>
                    )}
                  </span>
                ))}
              </dd>
            </>
          )}

          {displayBook.language && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Language
              </dt>
              <dd className="min-w-0 text-stone-200">{displayBook.language}</dd>
            </>
          )}

          {displayBook.asin && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">ASIN</dt>
              <dd className="min-w-0 text-stone-200">
                {audibleAsinUrl ? (
                  <a
                    href={audibleAsinUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Open on audible.${AUDIBLE_REGION_TLD[audibleRegion]} in a new tab`}
                    className="group/asin inline-flex items-center gap-1.5 text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                  >
                    <span>{displayBook.asin}</span>
                    <ExternalLink
                      aria-hidden="true"
                      className="h-3 w-3 text-amber-400/70 transition group-hover/asin:text-amber-200"
                    />
                  </a>
                ) : (
                  displayBook.asin
                )}
              </dd>
            </>
          )}

          {displayBook.isbn && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">ISBN</dt>
              <dd className="min-w-0 text-stone-200">{displayBook.isbn}</dd>
            </>
          )}

          <HardcoverBookRow
            bookId={displayBook.id}
            bookTitle={displayBook.title}
            bookAuthor={displayBook.author ?? null}
          />

          {displayBook.explicit && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Explicit
              </dt>
              <dd className="min-w-0 text-stone-200">Yes</dd>
            </>
          )}

          {displayBook.abridged && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Abridged
              </dt>
              <dd className="min-w-0 text-stone-200">Yes</dd>
            </>
          )}

          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Duration</dt>
          <dd className="min-w-0 text-stone-200">
            <span>{formatDurationLong(displayBook.durationSec)}</span>
            {progressPct > 0 && (
              <span
                className={`ml-2.5 text-xs font-medium ${
                  isFinished ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                • {isFinished ? 'Completed' : `${progressPct}% listened`}
              </span>
            )}
          </dd>

          {totalSizeBytes > 0 && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Size</dt>
              <dd className="min-w-0 text-stone-200">{formatBytes(totalSizeBytes)}</dd>
            </>
          )}

          {assignedLibrary && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Library
              </dt>
              <dd className="min-w-0 text-stone-200">
                <Link
                  to={libraryPaths(assignedLibrary.id).books}
                  className="inline-flex items-center gap-1.5 text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                >
                  <LibraryIcon
                    name={assignedLibrary.icon}
                    className="h-3.5 w-3.5 shrink-0 text-amber-400/80"
                  />
                  <span>{assignedLibrary.name}</span>
                </Link>
              </dd>
            </>
          )}

          {isAdmin && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Matched
              </dt>
              <dd className="min-w-0 text-stone-200">
                {displayBook.isMatched ? (
                  matchedDateLabel ? (
                    <button
                      type="button"
                      onClick={() => toggleStatusDate('matched')}
                      aria-expanded={revealedStatusDates.matched}
                      title={
                        displayBook.matchedAt
                          ? `${revealedStatusDates.matched ? 'Hide' : 'Show'} match date • ${new Date(displayBook.matchedAt).toLocaleString()}`
                          : undefined
                      }
                      className="group inline-flex flex-wrap items-center gap-1.5 rounded-md text-left text-emerald-300 transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>{formatMatchSourceLabel(displayBook.matchedSource)}</span>
                      {formatMatchMethodLabel(displayBook.matchedMethod) && (
                        <span className="text-xs text-stone-400">
                          ({formatMatchMethodLabel(displayBook.matchedMethod)})
                        </span>
                      )}
                      {revealedStatusDates.matched ? (
                        <span className="text-xs text-stone-400">• {matchedDateLabel}</span>
                      ) : (
                        <Clock
                          aria-hidden="true"
                          className="h-3 w-3 shrink-0 text-stone-500 transition group-hover:text-stone-300"
                        />
                      )}
                    </button>
                  ) : (
                    <span className="inline-flex flex-wrap items-center gap-1.5 text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>{formatMatchSourceLabel(displayBook.matchedSource)}</span>
                      {formatMatchMethodLabel(displayBook.matchedMethod) && (
                        <span className="text-xs text-stone-400">
                          ({formatMatchMethodLabel(displayBook.matchedMethod)})
                        </span>
                      )}
                    </span>
                  )
                ) : (
                  <span className="text-stone-500">Not matched</span>
                )}
              </dd>

              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Organized
              </dt>
              <dd className="min-w-0 text-stone-200">
                <div className="inline-flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowPathHistoryModal(true)}
                    title={
                      displayBook.organizedAt
                        ? `View path & filename history • ${new Date(displayBook.organizedAt).toLocaleString()}`
                        : 'View path & filename history'
                    }
                    className="group inline-flex flex-wrap items-center gap-1.5 rounded-md text-left transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
                  >
                    {displayBook.isOrganized === true ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span className="text-emerald-300 underline decoration-emerald-400/40 underline-offset-2 group-hover:decoration-emerald-300">
                          {displayBook.organizePathPinned ? 'Pinned' : 'Organized'}
                        </span>
                      </>
                    ) : displayBook.isOrganized === false ? (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span className="text-amber-300 underline decoration-amber-400/40 underline-offset-2 group-hover:decoration-amber-300">
                          Needs organization
                        </span>
                      </>
                    ) : (
                      <span className="text-stone-400 underline decoration-stone-600 underline-offset-2 group-hover:text-stone-300">
                        Not configured
                      </span>
                    )}
                    <History className="h-3 w-3 shrink-0 text-stone-500 transition group-hover:text-stone-300" />
                  </button>
                  {typeof displayBook.isOrganized === 'boolean' && organizedDateLabel && (
                    <button
                      type="button"
                      onClick={() => toggleStatusDate('organized')}
                      aria-expanded={revealedStatusDates.organized}
                      aria-label={
                        revealedStatusDates.organized
                          ? 'Hide organized date'
                          : 'Show organized date'
                      }
                      title={
                        displayBook.organizedAt
                          ? `${revealedStatusDates.organized ? 'Hide' : 'Show'} organized date • ${new Date(displayBook.organizedAt).toLocaleString()}`
                          : undefined
                      }
                      className="inline-flex items-center gap-1 rounded-md text-xs text-stone-400 transition hover:text-stone-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
                    >
                      {revealedStatusDates.organized ? (
                        <span>• {organizedDateLabel}</span>
                      ) : (
                        <Clock aria-hidden="true" className="h-3 w-3 shrink-0 text-stone-500" />
                      )}
                    </button>
                  )}
                </div>
              </dd>

              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Loudness
              </dt>
              <dd className="min-w-0 text-stone-200">
                {displayBook.loudness ? (
                  loudnessDateLabel ? (
                    <button
                      type="button"
                      onClick={() => toggleStatusDate('loudness')}
                      aria-expanded={revealedStatusDates.loudness}
                      title={[
                        `True peak: ${displayBook.loudness.truePeakDb.toFixed(1)} dBTP`,
                        displayBook.loudness.analyzedAt
                          ? `${revealedStatusDates.loudness ? 'Hide' : 'Show'} analyzed date • ${new Date(displayBook.loudness.analyzedAt).toLocaleString()}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                      className="group inline-flex flex-wrap items-center gap-1.5 rounded-md text-left text-emerald-300 transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>Analyzed</span>
                      <span className="text-xs text-stone-400">
                        ({displayBook.loudness.integratedLufs.toFixed(1)} LUFS)
                      </span>
                      {revealedStatusDates.loudness ? (
                        <span className="text-xs text-stone-400">• {loudnessDateLabel}</span>
                      ) : (
                        <Clock
                          aria-hidden="true"
                          className="h-3 w-3 shrink-0 text-stone-500 transition group-hover:text-stone-300"
                        />
                      )}
                    </button>
                  ) : (
                    <span
                      title={`True peak: ${displayBook.loudness.truePeakDb.toFixed(1)} dBTP`}
                      className="inline-flex flex-wrap items-center gap-1.5 text-emerald-300"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>Analyzed</span>
                      <span className="text-xs text-stone-400">
                        ({displayBook.loudness.integratedLufs.toFixed(1)} LUFS)
                      </span>
                    </span>
                  )
                ) : (
                  <span className="text-stone-500">Not analyzed</span>
                )}
              </dd>

              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                File Metadata
              </dt>
              <dd className="min-w-0 text-stone-200">
                {displayBook.fileMetadataSynced === true ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span>Synced</span>
                  </span>
                ) : displayBook.fileMetadataSynced === false ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>Out of sync</span>
                    {typeof displayBook.fileMetadataDiffCount === 'number' &&
                      displayBook.fileMetadataDiffCount > 0 && (
                        <span className="text-xs text-stone-400">
                          ({displayBook.fileMetadataDiffCount}{' '}
                          {displayBook.fileMetadataDiffCount === 1 ? 'field' : 'fields'})
                        </span>
                      )}
                  </span>
                ) : (
                  <span className="text-stone-500">Not checked</span>
                )}
              </dd>
            </>
          )}

          {isAdmin && primaryFilePath && splitPath && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                File Path
              </dt>
              <dd className="min-w-0 text-stone-200">
                {showFilePath ? (
                  <div className="space-y-1.5">
                    {resolvedClientTarget && splitClientPath ? (
                      <>
                        <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-stone-950/75 px-2.5 py-1.5">
                          <Monitor
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/90"
                            aria-hidden="true"
                          />
                          <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed">
                            <span className="text-stone-400">{splitClientPath.dir}</span>
                            <span className="font-semibold text-stone-100">
                              {splitClientPath.file}
                            </span>
                          </code>
                          {extraTrackCount > 0 && (
                            <span className="mt-0.5 shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                              +{extraTrackCount} more {extraTrackCount === 1 ? 'file' : 'files'}
                            </span>
                          )}
                        </div>
                        <div className="flex items-start gap-2 rounded-lg border border-stone-800/70 bg-stone-950/40 px-2.5 py-1">
                          <FolderOpen
                            className="mt-0.5 h-3 w-3 shrink-0 text-stone-500"
                            aria-hidden="true"
                          />
                          <code className="min-w-0 flex-1 break-all font-mono text-[11px] leading-relaxed text-stone-400">
                            <span className="text-stone-500">{splitPath.dir}</span>
                            <span>{splitPath.file}</span>
                          </code>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-start gap-2 rounded-lg border border-stone-800/90 bg-stone-950/70 px-2.5 py-1.5">
                        <FolderOpen
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/80"
                          aria-hidden="true"
                        />
                        <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed">
                          <span className="text-stone-400">{splitPath.dir}</span>
                          <span className="font-semibold text-stone-100">{splitPath.file}</span>
                        </code>
                        {extraTrackCount > 0 && (
                          <span className="mt-0.5 shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                            +{extraTrackCount} more {extraTrackCount === 1 ? 'file' : 'files'}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5">
                      {resolvedClientTarget && clientFolderPrefs.protocolHandlerEnabled && (
                        <button
                          type="button"
                          onClick={() => triggerOpenClientFolder(resolvedClientTarget.protocolUri)}
                          title={
                            resolvedClientTarget.pathKind === 'file'
                              ? `Reveal file in Explorer: ${resolvedClientTarget.clientPath}`
                              : `Open in Explorer: ${resolvedClientTarget.clientPath}`
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/25"
                        >
                          <FolderOpen className="h-3 w-3" />
                          {resolvedClientTarget.pathKind === 'file' ? 'Reveal File' : 'Open Folder'}
                        </button>
                      )}

                      {resolvedClientTarget ? (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyPath(resolvedClientTarget.clientPath, 'client')
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-300 transition hover:border-stone-700 hover:text-stone-100"
                          >
                            {copiedPathKind === 'client' ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
                                <span className="text-emerald-300">Copied Client Path</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Client Path
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyPath(primaryFilePath, 'server')}
                            className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-200"
                          >
                            {copiedPathKind === 'server' ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
                                <span className="text-emerald-300">Copied Server Path</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Server Path
                              </>
                            )}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleCopyPath(primaryFilePath, 'server')}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-200"
                        >
                          {copiedPathKind === 'server' ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              <span className="text-emerald-300">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              Copy
                            </>
                          )}
                        </button>
                      )}

                      {onOpenClientFolderSetup && (
                        <button
                          type="button"
                          onClick={onOpenClientFolderSetup}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-400 transition hover:border-amber-500/40 hover:text-amber-300"
                        >
                          <Monitor className="h-3 w-3" />
                          {resolvedClientTarget ? 'Configure' : 'Set up client folder'}
                        </button>
                      )}

                      {displayBook.organizePathPinned && (
                        <span
                          title="Custom path pinned — excluded from automatic library schema organization"
                          className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-300"
                        >
                          <Pin className="h-3 w-3" />
                          <span>Pinned</span>
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setShowFilePath(false);
                          setCopiedPathKind(null);
                        }}
                        aria-expanded={true}
                        className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-200"
                      >
                        <EyeOff className="h-3 w-3" />
                        Hide
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowFilePath(true)}
                      aria-expanded={false}
                      className="inline-flex items-center gap-1.5 rounded-md border border-stone-800 bg-stone-900/70 px-2.5 py-0.5 text-xs font-medium text-stone-300 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-200"
                    >
                      <Eye className="h-3.5 w-3.5 text-stone-400" />
                      Show file path
                    </button>
                    {displayBook.organizePathPinned && (
                      <span
                        title="Custom path pinned — excluded from automatic library schema organization"
                        className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-300"
                      >
                        <Pin className="h-3 w-3" />
                        Pinned path
                      </span>
                    )}
                  </div>
                )}
              </dd>
            </>
          )}

          {isFinished && (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Finished
              </dt>
              <dd className="min-w-0 text-stone-200">
                {editingFinishedDate ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="book-finished-date"
                      name="finishedDate"
                      type="date"
                      value={finishedDateInput}
                      onChange={(e) => setFinishedDateInput(e.target.value)}
                      className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={savingFinishedDate || !finishedDateInput}
                      onClick={() => void handleSaveFinishedDate()}
                      className="rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-40"
                    >
                      {savingFinishedDate ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingFinishedDate(false)}
                      className="rounded-lg border border-stone-800 px-2 py-1 text-xs text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-emerald-300">
                      <Calendar className="h-3.5 w-3.5 text-emerald-400" />
                      {displayBook.progress?.finishedAt
                        ? new Date(displayBook.progress.finishedAt).toLocaleDateString(undefined, {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })
                        : 'Date not set'}
                    </span>
                    {hasFullDetail && (
                      <button
                        type="button"
                        onClick={() => {
                          setFinishedDateInput(
                            toLocalDateInputValue(displayBook.progress?.finishedAt)
                          );
                          setEditingFinishedDate(true);
                        }}
                        className="rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-200"
                      >
                        Edit date
                      </button>
                    )}
                  </div>
                )}
              </dd>
            </>
          )}
        </dl>
      </div>

      {/* Admin Audible Match Panel */}
      {isAdmin && hasFullDetail && matchingAudible && (
        <div
          ref={(el) => {
            adminPanelRef.current = el;
          }}
          style={{
            scrollMarginTop: `calc(var(--app-sticky-top, 65px) + ${stickyHeaderHeight}px + 1rem)`,
          }}
        >
          <Suspense
            fallback={
              <div className="flex items-center gap-2 rounded-2xl border border-stone-800 bg-stone-900/70 p-6 text-sm text-stone-400">
                <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                <span>Loading Audible matcher…</span>
              </div>
            }
          >
            <LazyAudibleMatchPanel
              detail={detail}
              coverVersion={coverVersion}
              initialRegion={audibleRegion}
              stickyTopOffset={stickyHeaderHeight}
              onRegionChange={handleAudibleRegionChange}
              onClose={() => setMatchingAudible(false)}
              onApplied={(res) => {
                setDetail((prev) => (prev ? { ...prev, ...res.book } : prev));
                populateFormFromBook(res.book);
                onBookUpdated(res.book, res.coverUpdated);
                player.updateActiveBookMetadata(res.book, res.coverUpdated);
                if (res.embedJob) {
                  onEmbedJobUpdate(res.embedJob);
                }
                setMatchingAudible(false);
                setMetaInspectorTick((n) => n + 1);
                // Refresh full detail & library files so edit form & files stay completely in sync
                void api.getBook(detail.id).then((fresh) => {
                  setDetail(fresh);
                });
                if (filesOpen) {
                  void loadBookFiles(detail.id);
                } else {
                  setBookFiles(null);
                }
                const parts = ['Applied Audible metadata'];
                if (res.coverUpdated) parts.push('updated cover');
                if (res.sidecarWritten) parts.push('wrote metadata.json');
                if (res.embedJob) parts.push('started metadata embed');
                if (res.coverError) parts.push(`cover warning: ${res.coverError}`);
                setStatusMsg(`${parts.join(' • ')}.`);
              }}
            />
          </Suspense>
        </div>
      )}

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

      {/* Admin Inline Metadata Editor */}
      {isAdmin && hasFullDetail && editing && (
        <form
          ref={(el) => {
            adminPanelRef.current = el;
          }}
          style={{
            scrollMarginTop: `calc(var(--app-sticky-top, 65px) + ${stickyHeaderHeight}px + 1rem)`,
          }}
          onSubmit={handleSaveMetadata}
          className="space-y-4 rounded-2xl border border-stone-800 bg-stone-900/60 p-5"
        >
          <div
            className="sticky z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-stone-950/95 px-3 py-2 shadow-lg shadow-black/40 backdrop-blur-md sm:px-4 sm:py-2.5"
            style={{
              top: `calc(var(--app-sticky-top, 65px) + ${stickyHeaderHeight}px + 0.5rem)`,
            }}
          >
            <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-300">
              <input
                id="book-edit-write-sidecar"
                name="writeSidecar"
                type="checkbox"
                checked={writeSidecar}
                onChange={(e) => setWriteSidecar(e.target.checked)}
                className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
              />
              Also save sidecar <code className="text-amber-300">metadata.json</code>
            </label>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-lg border border-stone-700 px-3.5 py-2 text-xs text-stone-300 hover:bg-stone-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingMeta}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-60"
              >
                {savingMeta ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Save Metadata
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-stone-400">Title</label>
              <ClearableInput
                type="text"
                required
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                onClear={() => setFormTitle('')}
                clearLabel="Clear title"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-stone-400">Subtitle</label>
              <ClearableInput
                type="text"
                value={formSubtitle}
                onChange={(e) => setFormSubtitle(e.target.value)}
                onClear={() => setFormSubtitle('')}
                clearLabel="Clear subtitle"
                placeholder="Optional subtitle"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-stone-400">
                Author(s) <span className="text-stone-600">(comma-separated)</span>
              </label>
              <ClearableInput
                type="text"
                value={formAuthor}
                onChange={(e) => setFormAuthor(e.target.value)}
                onClear={() => setFormAuthor('')}
                clearLabel="Clear authors"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-stone-400">
                Narrator(s) <span className="text-stone-600">(comma-separated)</span>
              </label>
              <ClearableInput
                type="text"
                value={formNarrator}
                onChange={(e) => setFormNarrator(e.target.value)}
                onClear={() => setFormNarrator('')}
                clearLabel="Clear narrators"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-stone-400">Publisher</label>
              <ClearableInput
                type="text"
                value={formPublisher}
                onChange={(e) => setFormPublisher(e.target.value)}
                onClear={() => setFormPublisher('')}
                clearLabel="Clear publisher"
                placeholder="e.g. Podium Audio"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-stone-400">Language</label>
              <ClearableInput
                type="text"
                value={formLanguage}
                onChange={(e) => setFormLanguage(e.target.value)}
                onClear={() => setFormLanguage('')}
                clearLabel="Clear language"
                placeholder="e.g. English"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-published-date" className="mb-1 block text-xs text-stone-400">
                Published Date <span className="text-stone-600">(YYYY-MM-DD)</span>
              </label>
              <input
                id="book-published-date"
                name="publishedDate"
                type="date"
                value={formPublishedDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setFormPublishedDate(val);
                  const yr = val.match(/^(\d{4})/)?.[1];
                  if (yr) setFormYear(yr);
                }}
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-stone-400">Published Year</label>
              <ClearableInput
                type="number"
                min={1000}
                max={2999}
                value={formYear}
                onChange={(e) => setFormYear(e.target.value)}
                onClear={() => setFormYear('')}
                clearLabel="Clear published year"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-stone-400">
                Genres <span className="text-stone-600">(; or , separated)</span>
              </label>
              <ClearableInput
                type="text"
                value={formGenres}
                onChange={(e) => setFormGenres(e.target.value)}
                onClear={() => setFormGenres('')}
                clearLabel="Clear genres"
                placeholder="e.g. Fantasy, LitRPG"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-stone-400">
                Tags <span className="text-stone-600">(; or , separated)</span>
              </label>
              <ClearableInput
                type="text"
                value={formTags}
                onChange={(e) => setFormTags(e.target.value)}
                onClear={() => setFormTags('')}
                clearLabel="Clear tags"
                placeholder="e.g. Favorites, Progression"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-stone-400">ASIN</label>
              <ClearableInput
                type="text"
                value={formAsin}
                onChange={(e) => setFormAsin(e.target.value)}
                onClear={() => setFormAsin('')}
                clearLabel="Clear ASIN"
                placeholder="e.g. B0C1234567"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-stone-400">ISBN</label>
              <ClearableInput
                type="text"
                value={formIsbn}
                onChange={(e) => setFormIsbn(e.target.value)}
                onClear={() => setFormIsbn('')}
                clearLabel="Clear ISBN"
                placeholder="e.g. 9781234567890"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-200">
              <input
                id="book-explicit"
                name="explicit"
                type="checkbox"
                checked={formExplicit}
                onChange={(e) => setFormExplicit(e.target.checked)}
                className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
              />
              Explicit
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-200">
              <input
                id="book-abridged"
                name="abridged"
                type="checkbox"
                checked={formAbridged}
                onChange={(e) => setFormAbridged(e.target.checked)}
                className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
              />
              Abridged
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-stone-400">Series</label>
              <button
                type="button"
                onClick={() => setFormSeriesRows((prev) => [...prev, { name: '', sequence: '' }])}
                className="inline-flex items-center gap-1 rounded-md bg-stone-800 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-stone-700"
              >
                <Plus className="h-3 w-3" />
                Add Series
              </button>
            </div>
            {formSeriesRows.length === 0 ? (
              <p className="text-xs text-stone-600">Standalone book (no series assigned).</p>
            ) : (
              <div className="space-y-2">
                {formSeriesRows.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <ClearableInput
                      type="text"
                      clearSize="sm"
                      wrapperClassName="flex-1"
                      placeholder="Series name"
                      value={row.name}
                      onChange={(e) =>
                        setFormSeriesRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                        )
                      }
                      onClear={() =>
                        setFormSeriesRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, name: '' } : r))
                        )
                      }
                      clearLabel="Clear series name"
                      className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100 outline-none focus:border-amber-500"
                    />
                    <ClearableInput
                      type="text"
                      clearSize="sm"
                      wrapperClassName="w-24"
                      placeholder="#"
                      value={row.sequence}
                      onChange={(e) =>
                        setFormSeriesRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, sequence: e.target.value } : r))
                        )
                      }
                      onClear={() =>
                        setFormSeriesRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, sequence: '' } : r))
                        )
                      }
                      clearLabel="Clear series number"
                      className="w-full rounded-lg border border-stone-700 bg-stone-950 py-1.5 pl-2.5 text-sm text-stone-100 outline-none focus:border-amber-500"
                    />
                    <button
                      type="button"
                      onClick={() => setFormSeriesRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-800 hover:text-rose-300"
                      aria-label="Remove series"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-stone-400">Description</label>
            <LazyRichTextEditor
              value={formDescription}
              onChange={setFormDescription}
              rows={5}
              disabled={savingMeta}
              placeholder="Optional book description..."
              ariaLabel="Book description"
            />
          </div>
        </form>
      )}

      {/* Full Description with smooth collapse for long blurbs */}
      {displayBook.description && (
        <section className="border-t border-stone-800/80 pt-5">
          <div className="max-w-4xl">
            <ExpandableRichText
              content={displayBook.description}
              collapsedLines={5}
              resetKey={displayBook.id}
            />
          </div>
        </section>
      )}

      {/* Collapsible Accordions: Metadata (admin), Chapters, Audio Tracks, Library Files (all collapsed by default) */}
      <section className="space-y-3">
        {/* 0. Admin Metadata Sources Inspector Accordion */}
        {isAdmin &&
          detail &&
          (metadataInspectorMounted ? (
            <Suspense
              fallback={
                <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-800/90 bg-stone-900/70 px-4 py-3.5 text-sm text-stone-300">
                  <div className="flex items-center gap-2.5">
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
                  setDetail((prev) => (prev ? { ...prev, ...updatedBook } : prev));
                  populateFormFromBook(updatedBook);
                  onBookUpdated(updatedBook, coverUpdated);
                  player.updateActiveBookMetadata(updatedBook, coverUpdated);
                  if (meta?.sidecarWritten) {
                    if (filesOpen) {
                      void loadBookFiles(detail.id);
                    } else {
                      setBookFiles(null);
                    }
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
            <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
              <button
                type="button"
                aria-expanded={false}
                onClick={() => setMetadataInspectorMounted(true)}
                className="flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3.5 text-left transition hover:bg-stone-800/40"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-sm font-semibold text-stone-100">Metadata</span>
                  <span className="rounded-full bg-stone-800 px-2.5 py-0.5 text-xs font-medium text-stone-300">
                    3 sources
                  </span>
                </div>
                <ChevronDown className="h-4 w-4 text-stone-400" />
              </button>
            </div>
          ))}

        <BookChaptersAccordion
          detail={detail}
          open={chaptersOpen}
          onToggle={() => setChaptersOpen((v) => !v)}
          isCurrentBook={isCurrentBook}
          chapterBookStartById={chapterBookStartById}
          canEdit={isAdmin}
          onEditChapters={() => setChapterEditorOpen(true)}
          onPlayChapter={(bookId, trackId, startSec) => {
            void player.playBook(bookId, {
              trackId: trackId ?? undefined,
              positionSec: startSec,
              autoplay: true,
            });
          }}
        />

        {isAdmin && detail && chapterEditorOpen && (
          <Suspense fallback={null}>
            <LazyChapterEditorModal
              isOpen={chapterEditorOpen}
              detail={detail}
              chapterBookStartById={chapterBookStartById}
              onClose={() => setChapterEditorOpen(false)}
              onBatchJobStarted={onBatchJobStarted}
              onSaved={async (embedAfterSave) => {
                const fresh = await api.getBook(detail.id);
                setDetail(fresh);
                setChaptersOpen(true);
                if (embedAfterSave) {
                  if (player.book?.id === detail.id) {
                    player.closePlayer();
                    await new Promise((r) => setTimeout(r, 150));
                  }
                  const job = await api.startEmbed(detail.id, true, true);
                  onEmbedJobUpdate(job);
                  setStatusMsg('Chapters saved and started embedding into audio file.');
                } else {
                  player.updateActiveBookMetadata(fresh, false, { includeChapters: true });
                  setStatusMsg('Chapters saved to database and metadata.json.');
                }
              }}
            />
          </Suspense>
        )}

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

        <BookAudioTracksAccordion
          detail={detail}
          open={tracksOpen}
          onToggle={() => setTracksOpen((v) => !v)}
          audioTrackRows={audioTrackRows}
          isCurrentBook={isCurrentBook}
          activeTrackId={player.currentTrack?.id ?? null}
          canDownload={canDownload}
          openMenuKey={openMenuKey}
          openMenuAnchorRef={openMenuAnchorRef}
          openMenuPanelRef={openMenuPanelRef}
          rowMenuPopoverStyle={rowMenuPopoverStyle}
          onSetOpenMenuKey={setOpenMenuKey}
          onToggleTrackDir={toggleTrackDir}
          onPlayTrackFromStart={(trackId, idx) => {
            if (!detail) return;
            if (isCurrentBook) {
              void player.selectTrack(idx, 0, true);
            } else {
              void player.playBook(detail.id, {
                trackId,
                positionSec: 0,
                autoplay: true,
              });
            }
          }}
        />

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
          openMenuAnchorRef={openMenuAnchorRef}
          openMenuPanelRef={openMenuPanelRef}
          rowMenuPopoverStyle={rowMenuPopoverStyle}
          onSetOpenMenuKey={setOpenMenuKey}
          onRetryLoadFiles={() => void loadBookFiles(displayBook.id)}
          onToggleLibraryDir={toggleLibraryDir}
          onToggleSiblingDir={(path) => void handleToggleSiblingDir(path)}
          onDeleteLibraryFile={(file) => void handleDeleteLibraryFile(file)}
        />

        {/* 4. Change History Accordion */}
        {isAdmin &&
          detail &&
          (historyAccordionMounted ? (
            <Suspense
              fallback={
                <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-800/90 bg-stone-900/70 px-4 py-3.5 text-sm text-stone-300">
                  <div className="flex items-center gap-2.5">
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
                  void api.getBook(detail.id).then((fresh) => {
                    setDetail(fresh);
                  });
                }}
              />
            </Suspense>
          ) : (
            <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
              <button
                type="button"
                aria-expanded={false}
                onClick={() => setHistoryAccordionMounted(true)}
                className="flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3.5 text-left transition hover:bg-stone-800/40"
              >
                <span className="text-sm font-semibold text-stone-100">Change History</span>
                <ChevronDown className="h-4 w-4 text-stone-400" />
              </button>
            </div>
          ))}
      </section>

      {coverLightboxOpen && canPreviewCover && fullCoverSrc && (
        <Suspense fallback={null}>
          <LazyCoverLightbox
            src={fullCoverSrc}
            title={displayBook.title}
            subtitle={
              displayBook.authors.length > 0
                ? displayBook.authors.map((a) => a.name).join(', ')
                : displayBook.author
            }
            onClose={closeCoverLightbox}
          />
        </Suspense>
      )}

      {isAdmin && detail && showHistoryModal && (
        <Suspense fallback={null}>
          <LazyBookHistoryModal
            bookId={detail.id}
            bookTitle={detail.title}
            isOpen={showHistoryModal}
            onClose={() => setShowHistoryModal(false)}
            onReverted={() => {
              void api.getBook(detail.id).then((fresh) => {
                setDetail(fresh);
              });
            }}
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
    </div>
  );
}
