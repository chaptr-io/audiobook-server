import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  Loader2,
  Monitor,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useDownloads } from '../../context/DownloadsContext';
import { usePlayerState } from '../../context/PlayerContext';
import { ApiError, api } from '../../lib/api';
import {
  copyTextToClipboard,
  type ResolvedClientTarget,
  resolveClientTarget,
  triggerOpenClientFolder,
  useClientFolderPreferences,
} from '../../lib/client-paths';
import { getCachedDetail, setCachedDetail } from '../../lib/detail-cache';
import { readStoredAudibleRegion, writeStoredAudibleRegion } from '../../lib/external-links';
import { formatBytes, formatDurationLong } from '../../lib/format';
import { libraryPaths } from '../../lib/library-routes';
import { canUserDownload } from '../../lib/permissions';
import { summarizeSeriesDownloads } from '../../lib/series-downloads';
import { formatSeriesBookRef, summarizeSeriesBookStatus } from '../../lib/series-metadata';
import { getMissingBookUnmonitorKey, mergeSeriesBooksWithMissing } from '../../lib/series-missing';
import { detectSeriesSequenceGaps } from '../../lib/sort';
import { useAdaptiveRowLabel } from '../../lib/useAdaptiveRowLabel';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import { useUnmonitoredMissingBooks } from '../../lib/useUnmonitoredMissingBooks';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../../lib/useWindowVirtualizer';
import type {
  AudibleMissingBook,
  AudibleRegion,
  AuthorRef,
  BookSummary,
  LibrarySummary,
  SeriesDetail,
  SeriesSummary,
} from '../../types/api';
import { BatchDeleteModal } from '../batch/BatchDeleteModal';
import { type SelectionBatchActions, SelectionManageMenu } from '../batch/SelectionManageMenu';
import { PageLoadingPlaceholder } from '../layout/PageLoadingBar';
import { ClearableInput } from '../ui/ClearableInput';
import { LazyRichTextEditor } from '../ui/LazyRichTextEditor';
import { StickyToolbar } from '../ui/StickyToolbar';
import { BookCard } from './BookCard';
import { SeriesExternalLinksMenu } from './BookExternalLinksMenu';
import { MissingSeriesBookCard } from './MissingSeriesBookCard';
import { hasOfflineDownloadAction } from './OfflineDownloadMenuItem';
import { SeriesCard } from './SeriesCard';
import { SeriesDownloadModal } from './SeriesDownloadModal';
import { SeriesManageMenu } from './SeriesManageMenu';

export function SeriesGridView({
  items,
  libraryId,
  coverVersions,
}: {
  items: SeriesSummary[];
  libraryId?: string | null;
  coverVersions: Record<string, number>;
}) {
  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-16 text-center">
        <Layers className="mb-3 h-9 w-9 text-stone-600" />
        <h3 className="text-base font-semibold text-stone-200">No series found</h3>
        <p className="mt-1 max-w-md text-xs text-stone-400">
          Series are detected from embedded audio tags,{' '}
          <code className="text-amber-300">Author/Series/Book</code> folders,{' '}
          <code className="text-amber-300">metadata.json</code>, or manual edits.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(192px,1fr))]">
      {items.map((s, idx) => (
        <SeriesCard
          key={s.id}
          series={s}
          libraryId={libraryId}
          coverVersions={coverVersions}
          priority={idx < 12}
        />
      ))}
    </div>
  );
}

export interface BookSelectionProps {
  selectedIds: Set<string>;
  selectionMode: boolean;
  onToggleSelect: (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => void;
  onToggleSelectionMode?: () => void;
  onVisibleBooksChange: (books: BookSummary[]) => void;
}

function extractSeriesAuthors(books: SeriesDetail['books']): AuthorRef[] {
  const counts = new Map<string, { author: AuthorRef; count: number; firstIndex: number }>();
  let order = 0;
  for (const book of books) {
    for (const author of book.authors) {
      const existing = counts.get(author.id);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(author.id, { author, count: 1, firstIndex: order++ });
      }
    }
  }
  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count || a.firstIndex - b.firstIndex)
    .map((entry) => entry.author);
}

function CollapsibleStatusBookList({
  label,
  books,
}: {
  label: string;
  books: Array<{ id: string; title: string; sequence?: string | null }>;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="group inline-flex items-center gap-1.5 rounded-md text-left text-amber-300 transition hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span className="underline decoration-amber-400/40 underline-offset-4 group-hover:decoration-amber-300">
          {label}
        </span>
        {expanded ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
        )}
      </button>
      {expanded && (
        <div className="mt-1 text-xs leading-relaxed text-stone-300">
          {books.map((book, idx) => (
            <span key={book.id}>
              <Link
                to={`/books/${book.id}`}
                className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
              >
                {formatSeriesBookRef(book)}
              </Link>
              {idx < books.length - 1 && <span className="text-stone-500">, </span>}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function SeriesDetailView({
  libraryId,
  libraries = [],
  coverVersions,
  refreshKey,
  activeBookId,
  isPlaying,
  onQuickPlay,
  onEntityUpdated,
  selection,
  selectionBatchActions,
  runningQuickMatchSeriesIds,
  cancellingQuickMatchSeriesIds,
  onQuickMatchSeries,
  onCancelQuickMatchSeries,
  onEmbedSeries,
  onOrganizeSeries,
  onOpenClientFolderSetup,
}: {
  libraryId?: string;
  libraries?: LibrarySummary[];
  coverVersions: Record<string, number>;
  refreshKey: number;
  activeBookId: string | null;
  isPlaying: boolean;
  onQuickPlay: (book: BookSummary) => void;
  onEntityUpdated: () => void;
  selection?: BookSelectionProps;
  selectionBatchActions?: SelectionBatchActions;
  runningQuickMatchSeriesIds?: Set<string>;
  cancellingQuickMatchSeriesIds?: Set<string>;
  onQuickMatchSeries?: (seriesId: string, seriesName: string, books: BookSummary[]) => void;
  onCancelQuickMatchSeries?: (seriesId: string) => void;
  onEmbedSeries?: (seriesId: string, seriesName: string, books: BookSummary[]) => void;
  onOrganizeSeries?: (seriesId: string, seriesName: string) => void;
  onOpenClientFolderSetup?: () => void;
}) {
  const { id: seriesId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const downloads = useDownloads();
  const isAdmin = user?.role === 'admin';
  const canDownload = canUserDownload(user);
  const seriesCacheKey = seriesId ? `series:${libraryId ?? 'all'}:${seriesId}` : null;
  const initialCachedSeries = seriesCacheKey
    ? (getCachedDetail<SeriesDetail>(seriesCacheKey) ?? null)
    : null;
  const [detail, setDetail] = useState<SeriesDetail | null>(initialCachedSeries);
  const [loading, setLoading] = useState(!initialCachedSeries);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(initialCachedSeries?.name ?? '');
  const [description, setDescription] = useState(initialCachedSeries?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seriesMoved, setSeriesMoved] = useState(false);
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [copiedFolderPath, setCopiedFolderPath] = useState<string | null>(null);
  const [showSeriesPath, setShowSeriesPath] = useState(false);
  const copyFolderTimerRef = useRef<number | null>(null);
  const loadedSeriesIdRef = useRef<string | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const { prefs: clientFolderPrefs } = useClientFolderPreferences();
  const [audibleRegion, setAudibleRegion] = useState<AudibleRegion>(() =>
    readStoredAudibleRegion()
  );
  const { customSearchLinks, updatePreferences } = usePlayerState();
  const handleCustomSearchLinksChange = useCallback(
    (links: import('../../types/api').CustomSearchLink[]) => {
      updatePreferences({ customSearchLinks: links });
    },
    [updatePreferences]
  );
  const [checkingAudible, setCheckingAudible] = useState(false);
  const [audibleCheckError, setAudibleCheckError] = useState<string | null>(null);
  const [togglingIgnoreMissing, setTogglingIgnoreMissing] = useState(false);
  const [showUnmonitored, setShowUnmonitored] = useState(false);
  const { unmonitoredKeys, togglingKey, toggleUnmonitor } = useUnmonitoredMissingBooks();

  const audibleMissing = useMemo<AudibleMissingBook[] | null>(() => {
    if (!detail || detail.id !== seriesId) return null;
    return Array.isArray(detail.audibleMissingBooks) ? detail.audibleMissingBooks : null;
  }, [detail, seriesId]);

  const audibleChecked = Boolean(detail && detail.id === seriesId && detail.audibleCheckedAt);

  const handleToggleIgnoreMissing = useCallback(async () => {
    if (!detail || togglingIgnoreMissing || !downloads.isOnline) return;
    const nextValue = !detail.ignoreMissingReleased;
    setTogglingIgnoreMissing(true);
    try {
      const updated = await api.updateSeries(detail.id, { ignoreMissingReleased: nextValue });
      setDetail((prev) =>
        prev ? { ...prev, ignoreMissingReleased: updated.ignoreMissingReleased } : prev
      );
      onEntityUpdated();
    } catch {
      // ignore error; user can retry
    } finally {
      setTogglingIgnoreMissing(false);
    }
  }, [detail, togglingIgnoreMissing, downloads.isOnline, onEntityUpdated]);

  const handleAudibleRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setAudibleRegion(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);

  useEffect(() => {
    setCheckingAudible(false);
    setAudibleCheckError(null);
    setShowSeriesPath(false);
  }, [seriesId, audibleRegion]);

  const handleCheckAudibleMissing = useCallback(async () => {
    if (!seriesId || !downloads.isOnline || checkingAudible) return;
    setCheckingAudible(true);
    setAudibleCheckError(null);
    try {
      await api.startCheckSeriesAudible({
        seriesIds: [seriesId],
        region: audibleRegion,
        libraryId,
      });
    } catch (err) {
      setAudibleCheckError(
        err instanceof ApiError ? err.message : 'Failed to check Audible for missing books'
      );
    } finally {
      setCheckingAudible(false);
    }
  }, [seriesId, audibleRegion, libraryId, downloads.isOnline, checkingAudible]);

  const resolvedCommonFolder = useMemo(() => {
    if (!isAdmin || !detail?.commonFolder) return null;
    return resolveClientTarget(
      {
        folderId: detail.commonFolder.folderId,
        folderFullPath: detail.commonFolder.folderFullPath,
        relativePath: detail.commonFolder.relativePath,
        pathKind: 'folder',
      },
      libraries
    );
  }, [isAdmin, detail?.commonFolder, libraries]);

  const resolvedDistinctFolders = useMemo(() => {
    if (!isAdmin || !detail?.distinctFolders?.length) return [];
    const items: Array<{ target: ResolvedClientTarget; bookCount: number }> = [];
    for (const loc of detail.distinctFolders) {
      const target = resolveClientTarget(
        {
          folderId: loc.folderId,
          folderFullPath: loc.folderFullPath,
          relativePath: loc.relativePath,
          pathKind: 'folder',
        },
        libraries
      );
      if (target) {
        items.push({ target, bookCount: loc.bookCount });
      }
    }
    return items;
  }, [isAdmin, detail?.distinctFolders, libraries]);

  const bookById = useMemo(() => {
    const map = new Map<string, SeriesDetail['books'][number]>();
    if (!detail?.books) return map;
    for (const book of detail.books) {
      map.set(book.id, book);
    }
    return map;
  }, [detail?.books]);

  useEffect(() => {
    setCopiedFolderPath(null);
    setShowDownloadModal(false);
    setShowSeriesPath(false);
  }, [seriesId]);

  const downloadSummary = useMemo(
    () => (detail ? summarizeSeriesDownloads(detail.books, downloads.getDownload, false) : null),
    [detail, downloads]
  );

  useEffect(() => {
    return () => {
      if (copyFolderTimerRef.current !== null) {
        window.clearTimeout(copyFolderTimerRef.current);
      }
    };
  }, []);

  const handleCopySeriesFolder = async (clientPath: string) => {
    const ok = await copyTextToClipboard(clientPath);
    if (ok) {
      setCopiedFolderPath(clientPath);
      if (copyFolderTimerRef.current !== null) {
        window.clearTimeout(copyFolderTimerRef.current);
      }
      copyFolderTimerRef.current = window.setTimeout(() => {
        setCopiedFolderPath(null);
        copyFolderTimerRef.current = null;
      }, 1500);
    }
  };

  useEffect(() => {
    if (!seriesId) return;
    let active = true;
    const isSeriesSwitch = loadedSeriesIdRef.current !== seriesId;
    const cached = seriesCacheKey ? getCachedDetail<SeriesDetail>(seriesCacheKey) : undefined;
    if (isSeriesSwitch) {
      if (cached) {
        loadedSeriesIdRef.current = seriesId;
        setDetail(cached);
        setName(cached.name);
        setDescription(cached.description ?? '');
        setLoading(false);
      } else {
        setLoading(true);
        setDetail(null);
      }
      setEditing(false);
      setSeriesMoved(false);
    }
    setError(null);
    api
      .getSeries(seriesId, libraryId)
      .then((res) => {
        if (!active) return;
        loadedSeriesIdRef.current = seriesId;
        if (seriesCacheKey) setCachedDetail(seriesCacheKey, res);
        setSeriesMoved(false);
        setDetail(res);
        if (!editingRef.current || isSeriesSwitch) {
          setName(res.name);
          setDescription(res.description ?? '');
        }
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 404) {
          const wasLoaded = loadedSeriesIdRef.current === seriesId;
          setDetail(null);
          setEditing(false);
          setSeriesMoved(wasLoaded);
          setError(
            wasLoaded
              ? 'This series no longer exists. Its books may have been moved to another series after updating metadata.'
              : 'Series not found'
          );
        } else {
          setError(err instanceof ApiError ? err.message : 'Failed to load series');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [libraryId, seriesId, refreshKey]);

  const onVisibleBooksChange = selection?.onVisibleBooksChange;
  useEffect(() => {
    if (!onVisibleBooksChange) return;
    onVisibleBooksChange(detail?.books ?? []);
    return () => onVisibleBooksChange([]);
  }, [detail?.books, onVisibleBooksChange]);

  const detailBooksRef = useRef(detail?.books ?? []);
  detailBooksRef.current = detail?.books ?? [];
  const onToggleSelectBook = selection?.onToggleSelect;
  const handleBookToggleSelect = useCallback(
    (e: MouseEvent, book: BookSummary) => {
      onToggleSelectBook?.(book, detailBooksRef.current, e.shiftKey);
    },
    [onToggleSelectBook]
  );

  const seriesAuthors = useMemo(() => (detail ? extractSeriesAuthors(detail.books) : []), [detail]);
  const seriesBookStatus = useMemo(
    () => summarizeSeriesBookStatus(detail?.books ?? []),
    [detail?.books]
  );
  const missingSequences = useMemo(
    () => (detail ? detectSeriesSequenceGaps(detail.books.map((b) => b.sequence)) : []),
    [detail]
  );
  const mergedGrid = useMemo(() => {
    if (!detail) return { items: [], missingCount: 0, upcomingCount: 0, unmonitoredCount: 0 };
    if (detail.ignoreMissingReleased) {
      return mergeSeriesBooksWithMissing(
        detail.books,
        [],
        null,
        { name: detail.name, authors: seriesAuthors },
        audibleRegion,
        customSearchLinks
      );
    }
    return mergeSeriesBooksWithMissing(
      detail.books,
      missingSequences,
      audibleMissing,
      { name: detail.name, authors: seriesAuthors },
      detail.audibleCheckedRegion ?? audibleRegion,
      customSearchLinks,
      {
        seriesId: detail.id,
        unmonitoredKeys,
        includeUnmonitored: showUnmonitored,
      }
    );
  }, [
    detail,
    missingSequences,
    audibleMissing,
    seriesAuthors,
    audibleRegion,
    customSearchLinks,
    unmonitoredKeys,
    showUnmonitored,
  ]);

  const missingBooks = useMemo(
    () => mergedGrid.items.flatMap((item) => (item.kind === 'missing' ? [item.missing] : [])),
    [mergedGrid.items]
  );

  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, 192, 16, 640, windowWidth),
    [gridWidth, windowWidth]
  );
  const colWidth = gridWidth > 0 ? (gridWidth - (columnCount - 1) * 16) / columnCount : 192;
  const rowHeight = Math.round(colWidth + 72 + 16);
  const gridItemCount = mergedGrid.items.length;
  const rowCount = Math.ceil(gridItemCount / columnCount);
  const virtual = useWindowVirtualizer({
    count: gridItemCount > 0 ? rowCount : 0,
    rowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
  });

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateSeries(detail.id, {
        name: name.trim() || detail.name,
        description: description.trim() || null,
      });
      setDetail((prev) =>
        prev ? { ...prev, name: updated.name, description: updated.description } : prev
      );
      setEditing(false);
      onEntityUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update series');
    } finally {
      setSaving(false);
    }
  };

  const paths = libraryPaths(libraryId);

  useModalBackHandler(
    () => {
      setShowDeleteConfirm(false);
      setDeleteError(null);
    },
    {
      enabled: showDeleteConfirm && (!detail || detail.books.length === 0),
      canClose: () => !deleting,
    }
  );

  const handleConfirmDelete = async () => {
    if (!detail || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteSeries(detail.id);
      setShowDeleteConfirm(false);
      onEntityUpdated();
      navigate(paths.series, { replace: true });
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Failed to delete series');
    } finally {
      setDeleting(false);
    }
  };

  useEffect(() => {
    if (seriesCacheKey && detail && detail.id === seriesId) {
      setCachedDetail(seriesCacheKey, detail);
    }
  }, [seriesCacheKey, detail, seriesId]);

  const headerRowRef = useRef<HTMLDivElement | null>(null);
  const headerLeftRef = useRef<HTMLDivElement | null>(null);
  const headerTitleRef = useRef<HTMLHeadingElement | null>(null);
  const headerControlsRef = useRef<HTMLDivElement | null>(null);

  const isQuickMatching = Boolean(detail && runningQuickMatchSeriesIds?.has(detail.id));
  const isCancellingQuickMatch = Boolean(detail && cancellingQuickMatchSeriesIds?.has(detail.id));
  const hasSelectionManage = Boolean(
    selectionBatchActions && selectionBatchActions.selectedCount > 0
  );
  const showSeriesManageMenu = Boolean(
    detail &&
      !hasSelectionManage &&
      (isAdmin || hasOfflineDownloadAction(downloadSummary, detail.books.length, canDownload))
  );
  const seriesManageLabel = isQuickMatching
    ? 'Matching…'
    : checkingAudible
      ? 'Checking…'
      : downloadSummary?.isDownloading
        ? `Downloading ${downloadSummary.activePercent}%`
        : 'Manage';
  const collapseManageLabel = useAdaptiveRowLabel({
    rowRef: headerRowRef,
    leftRef: headerLeftRef,
    titleRef: headerTitleRef,
    controlsRef: headerControlsRef,
    title: detail?.name ?? '',
    label: seriesManageLabel,
    enabled: showSeriesManageMenu,
  });

  if (loading && !detail) {
    return <PageLoadingPlaceholder active={true} />;
  }
  if (!detail) {
    return (
      <div className="space-y-4">
        <Link
          to={paths.series}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400 hover:text-amber-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Series
        </Link>
        <div
          className={`rounded-2xl border p-5 text-sm ${
            seriesMoved
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          {error ?? 'Series not found'}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <StickyToolbar
        singleRow
        rowRef={headerRowRef}
        leftRef={headerLeftRef}
        controlsRef={headerControlsRef}
        left={
          <>
            <Link
              to={paths.series}
              title="Back to Series"
              aria-label="Back to Series"
              className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-amber-300"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </Link>
            <h1
              ref={headerTitleRef}
              className="line-clamp-2 min-w-0 text-base font-bold leading-snug text-stone-100 sm:text-lg lg:line-clamp-1"
            >
              {detail.name}
            </h1>
          </>
        }
        controlsClassName="flex shrink-0 items-center gap-1.5 sm:gap-2"
        controls={
          <>
            {selectionBatchActions && selectionBatchActions.selectedCount > 0 ? (
              <SelectionManageMenu actions={selectionBatchActions} size="sm" />
            ) : isAdmin ||
              hasOfflineDownloadAction(downloadSummary, detail.books.length, canDownload) ? (
              <SeriesManageMenu
                seriesId={detail.id}
                seriesName={detail.name}
                bookCount={detail.books.length}
                editing={editing}
                downloadSummary={downloadSummary}
                canDownload={canDownload}
                onOpenDownloadModal={() => setShowDownloadModal(true)}
                onCancelDownloads={() => {
                  if (downloadSummary) {
                    void downloads.cancelDownloads(downloadSummary.activeBooks.map((b) => b.id));
                  }
                }}
                onToggleEdit={
                  isAdmin
                    ? () => {
                        if (editing) {
                          setName(detail.name);
                          setDescription(detail.description ?? '');
                        }
                        setEditing((v) => !v);
                      }
                    : undefined
                }
                onDelete={
                  isAdmin
                    ? () => {
                        setDeleteError(null);
                        setShowDeleteConfirm(true);
                      }
                    : undefined
                }
                isQuickMatching={isAdmin ? isQuickMatching : false}
                isCancellingQuickMatch={isAdmin ? isCancellingQuickMatch : false}
                onQuickMatch={
                  isAdmin && onQuickMatchSeries
                    ? () => onQuickMatchSeries(detail.id, detail.name, detail.books)
                    : undefined
                }
                onCancelQuickMatch={
                  isAdmin && onCancelQuickMatchSeries
                    ? () => onCancelQuickMatchSeries(detail.id)
                    : undefined
                }
                checkingAudible={isAdmin ? checkingAudible : false}
                audibleChecked={isAdmin ? audibleChecked : false}
                isOnline={downloads.isOnline}
                onCheckAudible={isAdmin ? () => void handleCheckAudibleMissing() : undefined}
                ignoreMissingReleased={isAdmin ? Boolean(detail.ignoreMissingReleased) : false}
                togglingIgnoreMissing={isAdmin ? togglingIgnoreMissing : false}
                onToggleIgnoreMissing={isAdmin ? () => void handleToggleIgnoreMissing() : undefined}
                onEmbedMetadata={
                  isAdmin && onEmbedSeries
                    ? () => onEmbedSeries(detail.id, detail.name, detail.books)
                    : undefined
                }
                onOrganize={
                  isAdmin && onOrganizeSeries
                    ? () => onOrganizeSeries(detail.id, detail.name)
                    : undefined
                }
                protocolHandlerEnabled={isAdmin ? clientFolderPrefs.protocolHandlerEnabled : false}
                commonFolder={isAdmin ? resolvedCommonFolder : null}
                distinctFolders={isAdmin ? resolvedDistinctFolders : []}
                copiedFolderPath={copiedFolderPath}
                onOpenFolder={triggerOpenClientFolder}
                onCopyFolderPath={(clientPath) => void handleCopySeriesFolder(clientPath)}
                onOpenClientFolderSetup={isAdmin ? onOpenClientFolderSetup : undefined}
                iconOnlyOnMobile={collapseManageLabel}
              />
            ) : null}
            <SeriesExternalLinksMenu
              series={{ id: detail.id, name: detail.name, authors: seriesAuthors }}
              missingSequences={missingSequences}
              missingBooks={missingBooks}
              region={audibleRegion}
              onRegionChange={handleAudibleRegionChange}
              customSearchLinks={customSearchLinks}
              onCustomSearchLinksChange={handleCustomSearchLinksChange}
              align="right"
              size="sm"
              iconOnlyOnMobile
            />
          </>
        }
      />

      {/* Structured series metadata grid (matching BookDetailPage) */}
      <dl className="grid min-w-0 grid-cols-[8rem_1fr] items-baseline gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[9rem_1fr]">
        {seriesAuthors.length > 0 && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              {seriesAuthors.length > 1 ? 'Authors' : 'Author'}
            </dt>
            <dd className="min-w-0 text-stone-200">
              {seriesAuthors.map((author, idx) => (
                <span key={author.id}>
                  <Link
                    to={paths.authorDetail(author.id)}
                    className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                  >
                    {author.name}
                  </Link>
                  {idx < seriesAuthors.length - 1 && <span className="text-stone-500">, </span>}
                </span>
              ))}
            </dd>
          </>
        )}

        {seriesBookStatus.narrators.length > 0 && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              {seriesBookStatus.narrators.length > 1 ? 'Narrators' : 'Narrator'}
            </dt>
            <dd className="min-w-0 text-stone-200">
              {seriesBookStatus.narrators.map((narrator, idx) => (
                <span key={narrator.id}>
                  <Link
                    to={paths.narratorDetail(narrator.id)}
                    className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                  >
                    {narrator.name}
                  </Link>
                  {idx < seriesBookStatus.narrators.length - 1 && (
                    <span className="text-stone-500">, </span>
                  )}
                </span>
              ))}
            </dd>
          </>
        )}

        {seriesBookStatus.publishedRange && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              Published
            </dt>
            <dd className="min-w-0 text-stone-200">{seriesBookStatus.publishedRange}</dd>
          </>
        )}

        {seriesBookStatus.genres.length > 0 && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Genres</dt>
            <dd className="min-w-0 text-stone-200">
              {seriesBookStatus.genres.map((genre, idx) => (
                <span key={genre}>
                  <Link
                    to={`${paths.books}?genre=${encodeURIComponent(genre)}`}
                    className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                  >
                    {genre}
                  </Link>
                  {idx < seriesBookStatus.genres.length - 1 && (
                    <span className="text-stone-500">, </span>
                  )}
                </span>
              ))}
            </dd>
          </>
        )}

        <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Books</dt>
        <dd className="min-w-0 text-stone-200">
          <span>
            {detail.bookCount} {detail.bookCount === 1 ? 'Book' : 'Books'}
          </span>
          {detail.completedCount > 0 && (
            <span
              className={`ml-2.5 text-xs font-medium ${
                detail.bookCount > 0 && detail.completedCount >= detail.bookCount
                  ? 'text-emerald-400'
                  : 'text-amber-300'
              }`}
            >
              •{' '}
              {detail.bookCount > 0 && detail.completedCount >= detail.bookCount
                ? 'Completed'
                : `${detail.completedCount} finished`}
            </span>
          )}
        </dd>

        <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
          Total Duration
        </dt>
        <dd className="min-w-0 text-stone-200">{formatDurationLong(detail.totalDurationSec)}</dd>

        {seriesBookStatus.totalSizeBytes > 0 && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              Total Size
            </dt>
            <dd className="min-w-0 text-stone-200">
              {formatBytes(seriesBookStatus.totalSizeBytes)}
            </dd>
          </>
        )}

        {isAdmin && detail.books.length > 0 && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Matched</dt>
            <dd className="min-w-0 text-stone-200">
              {seriesBookStatus.unmatchedBooks.length === 0 ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>All matched</span>
                </span>
              ) : (
                <CollapsibleStatusBookList
                  key={`matched-${detail.id}`}
                  label={`${seriesBookStatus.unmatchedBooks.length} unmatched`}
                  books={seriesBookStatus.unmatchedBooks}
                />
              )}
            </dd>

            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              Organized
            </dt>
            <dd className="min-w-0 text-stone-200">
              {!seriesBookStatus.organizationConfigured ? (
                <span className="text-stone-400">Not configured</span>
              ) : seriesBookStatus.unorganizedBooks.length === 0 ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>All organized</span>
                </span>
              ) : (
                <CollapsibleStatusBookList
                  key={`organized-${detail.id}`}
                  label={`${seriesBookStatus.unorganizedBooks.length} unorganized`}
                  books={seriesBookStatus.unorganizedBooks}
                />
              )}
            </dd>

            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              Loudness
            </dt>
            <dd className="min-w-0 text-stone-200">
              {seriesBookStatus.unanalyzedLoudnessBooks.length === 0 ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>All analyzed</span>
                </span>
              ) : (
                <CollapsibleStatusBookList
                  key={`loudness-${detail.id}`}
                  label={`${seriesBookStatus.unanalyzedLoudnessBooks.length} not analyzed`}
                  books={seriesBookStatus.unanalyzedLoudnessBooks}
                />
              )}
            </dd>

            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              File Metadata
            </dt>
            <dd className="min-w-0 text-stone-200">
              {seriesBookStatus.unsyncedFileMetadataBooks.length === 0 ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>All synced</span>
                </span>
              ) : (
                <CollapsibleStatusBookList
                  key={`file-metadata-${detail.id}`}
                  label={`${seriesBookStatus.unsyncedFileMetadataBooks.length} out of sync`}
                  books={seriesBookStatus.unsyncedFileMetadataBooks}
                />
              )}
            </dd>

            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              Audible Check
            </dt>
            <dd className="min-w-0 text-stone-200">
              {detail.audibleCheckedAt ? (
                <span
                  title={new Date(detail.audibleCheckedAt).toLocaleString()}
                  className="inline-flex flex-wrap items-center gap-1.5 text-emerald-300"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Checked</span>
                  <span className="text-xs text-stone-400">
                    •{' '}
                    {new Date(detail.audibleCheckedAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                    {detail.audibleCheckedRegion
                      ? ` (${detail.audibleCheckedRegion.toUpperCase()})`
                      : ''}
                  </span>
                </span>
              ) : (
                <span className="text-stone-500">Not checked</span>
              )}
            </dd>

            {(detail.commonFolder ||
              (detail.distinctFolders && detail.distinctFolders.length > 0)) && (
              <>
                <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                  Path
                </dt>
                <dd className="min-w-0 text-stone-200">
                  {detail.commonFolder ? (
                    !showSeriesPath ? (
                      <button
                        type="button"
                        onClick={() => setShowSeriesPath(true)}
                        aria-expanded={false}
                        className="inline-flex items-center gap-1.5 rounded-md border border-stone-800 bg-stone-900/70 px-2.5 py-0.5 text-xs font-medium text-stone-300 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-200"
                      >
                        <Eye className="h-3.5 w-3.5 text-stone-400" />
                        <span>Show path</span>
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="flex min-w-0 max-w-full items-start gap-1.5 rounded-lg border border-stone-800/90 bg-stone-950/70 px-2 py-1">
                          {resolvedCommonFolder ? (
                            <Monitor
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/90"
                              aria-hidden="true"
                            />
                          ) : (
                            <FolderOpen
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/80"
                              aria-hidden="true"
                            />
                          )}
                          <code className="min-w-0 break-all font-mono text-xs leading-relaxed text-stone-200">
                            {resolvedCommonFolder?.clientPath ??
                              (detail.commonFolder.relativePath
                                ? `${detail.commonFolder.folderFullPath}/${detail.commonFolder.relativePath}`
                                : detail.commonFolder.folderFullPath)}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopySeriesFolder(
                              resolvedCommonFolder?.clientPath ??
                                (detail.commonFolder!.relativePath
                                  ? `${detail.commonFolder!.folderFullPath}/${detail.commonFolder!.relativePath}`
                                  : detail.commonFolder!.folderFullPath)
                            )
                          }
                          title="Copy folder path"
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-xs text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                        >
                          {copiedFolderPath ===
                          (resolvedCommonFolder?.clientPath ??
                            (detail.commonFolder.relativePath
                              ? `${detail.commonFolder.folderFullPath}/${detail.commonFolder.relativePath}`
                              : detail.commonFolder.folderFullPath)) ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              <span className="text-emerald-300">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                        {resolvedCommonFolder && clientFolderPrefs.protocolHandlerEnabled && (
                          <button
                            type="button"
                            onClick={() =>
                              triggerOpenClientFolder(resolvedCommonFolder.protocolUri)
                            }
                            title="Open folder on this computer"
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-xs text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                          >
                            <FolderOpen className="h-3 w-3" />
                            <span>Open</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowSeriesPath(false)}
                          aria-expanded={true}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-1 text-xs font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-200"
                        >
                          <EyeOff className="h-3 w-3" />
                          <span>Hide</span>
                        </button>
                      </div>
                    )
                  ) : (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowSeriesPath((prev) => !prev)}
                        aria-expanded={showSeriesPath}
                        className="group inline-flex items-center gap-1.5 rounded-md text-left text-amber-300 transition hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                      >
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span className="underline decoration-amber-400/40 underline-offset-4 group-hover:decoration-amber-300">
                          Split across {detail.distinctFolders!.length} folders
                        </span>
                        {showSeriesPath ? (
                          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                        )}
                      </button>
                      {showSeriesPath && (
                        <div className="mt-2 space-y-2.5">
                          {detail.distinctFolders!.map((loc) => {
                            const resolved = resolveClientTarget(
                              {
                                folderId: loc.folderId,
                                folderFullPath: loc.folderFullPath,
                                relativePath: loc.relativePath,
                                pathKind: 'folder',
                              },
                              libraries
                            );
                            const displayPath =
                              resolved?.clientPath ??
                              (loc.relativePath
                                ? `${loc.folderFullPath}/${loc.relativePath}`
                                : loc.folderFullPath);
                            const folderBooks = (loc.bookIds ?? [])
                              .map((bookId) => bookById.get(bookId))
                              .filter((b): b is SeriesDetail['books'][number] => Boolean(b));
                            return (
                              <div
                                key={`${loc.folderId ?? 'default'}:${loc.relativePath}`}
                                className="space-y-1"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <div className="flex min-w-0 max-w-full items-start gap-1.5 rounded-lg border border-stone-800/90 bg-stone-950/70 px-2 py-1">
                                    {resolved ? (
                                      <Monitor
                                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/90"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <FolderOpen
                                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/80"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <code className="min-w-0 break-all font-mono text-xs leading-relaxed text-stone-200">
                                      {displayPath}
                                    </code>
                                  </div>
                                  <span className="text-xs text-stone-500">
                                    ({loc.bookCount} {loc.bookCount === 1 ? 'book' : 'books'})
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleCopySeriesFolder(displayPath)}
                                    title="Copy folder path"
                                    className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-xs text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                                  >
                                    {copiedFolderPath === displayPath ? (
                                      <>
                                        <Check className="h-3 w-3 text-emerald-400" />
                                        <span className="text-emerald-300">Copied</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-3 w-3" />
                                        <span>Copy</span>
                                      </>
                                    )}
                                  </button>
                                  {resolved && clientFolderPrefs.protocolHandlerEnabled && (
                                    <button
                                      type="button"
                                      onClick={() => triggerOpenClientFolder(resolved.protocolUri)}
                                      title="Open folder on this computer"
                                      className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-xs text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                                    >
                                      <FolderOpen className="h-3 w-3" />
                                      <span>Open</span>
                                    </button>
                                  )}
                                </div>
                                {folderBooks.length > 0 && (
                                  <div className="pl-2 text-xs leading-relaxed text-stone-300">
                                    {folderBooks.map((book, bIdx) => (
                                      <span key={book.id}>
                                        <Link
                                          to={`/books/${book.id}`}
                                          className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
                                        >
                                          {formatSeriesBookRef(book)}
                                        </Link>
                                        {bIdx < folderBooks.length - 1 && (
                                          <span className="text-stone-500">, </span>
                                        )}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </dd>
              </>
            )}
          </>
        )}
      </dl>

      {(detail.ignoreMissingReleased ||
        mergedGrid.missingCount > 0 ||
        mergedGrid.upcomingCount > 0 ||
        mergedGrid.unmonitoredCount > 0 ||
        (detail.audibleMissingCount ?? 0) > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {detail.ignoreMissingReleased ? (
            <span
              title="This series is excluded from missing released books lists and filters"
              className="inline-flex items-center gap-1 rounded-full border border-stone-700/80 bg-stone-800/80 px-2.5 py-0.5 text-xs font-medium text-stone-400"
            >
              <EyeOff className="h-3 w-3 shrink-0" />
              <span>Ignoring missing</span>
            </span>
          ) : (
            (() => {
              const displayedMissingCount = Math.max(
                mergedGrid.missingCount,
                detail.audibleMissingCount ?? 0
              );
              const missingBookDetailsUnavailable =
                mergedGrid.missingCount === 0 && (detail.audibleMissingCount ?? 0) > 0;
              return (
                <>
                  {displayedMissingCount > 0 && (
                    <span
                      title={
                        missingBookDetailsUnavailable
                          ? `${displayedMissingCount} missing ${displayedMissingCount === 1 ? 'book' : 'books'} (re-check Audible to load book details)`
                          : audibleChecked
                            ? `${displayedMissingCount} missing ${displayedMissingCount === 1 ? 'book' : 'books'} (including Audible lookup)`
                            : `${displayedMissingCount} missing ${displayedMissingCount === 1 ? 'book' : 'books'} detected from sequence gaps`
                      }
                      className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300"
                    >
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      <span>{displayedMissingCount} missing</span>
                    </span>
                  )}
                  {mergedGrid.upcomingCount > 0 && (
                    <span
                      title={`${mergedGrid.upcomingCount} upcoming ${mergedGrid.upcomingCount === 1 ? 'release' : 'releases'} on Audible`}
                      className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold text-sky-300"
                    >
                      <CalendarClock className="h-3 w-3 shrink-0" />
                      <span>{mergedGrid.upcomingCount} upcoming</span>
                    </span>
                  )}
                  {mergedGrid.unmonitoredCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowUnmonitored((prev) => !prev)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                        showUnmonitored
                          ? 'border-stone-500 bg-stone-800 text-stone-100'
                          : 'border-stone-700/80 bg-stone-900/80 text-stone-400 hover:border-stone-600 hover:text-stone-200'
                      }`}
                    >
                      <EyeOff className="h-3 w-3 shrink-0" />
                      <span>
                        {showUnmonitored ? 'Hide' : 'Show'} unmonitored (
                        {mergedGrid.unmonitoredCount})
                      </span>
                    </button>
                  )}
                </>
              );
            })()
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {audibleCheckError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <span>{audibleCheckError}</span>
          <button
            type="button"
            onClick={() => setAudibleCheckError(null)}
            aria-label="Dismiss Audible lookup error"
            className="rounded p-0.5 text-amber-300/80 hover:text-amber-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {isAdmin && editing && (
        <form
          onSubmit={handleSave}
          className="space-y-3 rounded-2xl border border-stone-800 bg-stone-900/60 p-4"
        >
          <div>
            <label className="mb-1 block text-xs text-stone-400">
              Series Name (renames globally)
            </label>
            <ClearableInput
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              onClear={() => setName('')}
              clearLabel="Clear series name"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="block text-xs text-stone-400">Description</label>
              {detail.fallbackDescription && (
                <button
                  type="button"
                  onClick={() => setDescription(detail.fallbackDescription ?? '')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-amber-400/90 transition hover:text-amber-300"
                >
                  <Copy className="h-3 w-3" />
                  Copy from Book 1
                </button>
              )}
            </div>
            <LazyRichTextEditor
              rows={4}
              value={description}
              onChange={setDescription}
              disabled={saving}
              ariaLabel="Series description"
              placeholder={
                detail.fallbackDescription
                  ? 'Using Book 1 description by default — enter custom text to override'
                  : 'Optional series description...'
              }
            />
            {detail.fallbackDescription && detail.description && (
              <p className="mt-1 text-[11px] text-stone-500">
                Clear the description and save to revert to Book 1&apos;s description.
              </p>
            )}
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save Series
            </button>
          </div>
        </form>
      )}

      <div
        ref={gridContainerRef}
        style={{
          paddingTop: virtual.topPadding,
          paddingBottom: virtual.bottomPadding,
        }}
      >
        {Array.from(
          { length: Math.max(0, virtual.endIndex - virtual.startIndex + 1) },
          (_, offset) => {
            const rowIdx = virtual.startIndex + offset;
            const rowItems = mergedGrid.items.slice(
              rowIdx * columnCount,
              (rowIdx + 1) * columnCount
            );
            const rowKey = rowItems[0]?.key ?? `row-${rowIdx}`;
            return (
              <div
                key={rowKey}
                style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
                className={
                  rowIdx < rowCount - 1
                    ? 'mb-4 grid gap-4 overflow-visible'
                    : 'grid gap-4 overflow-visible'
                }
              >
                {rowItems.map((item) => {
                  if (item.kind === 'missing') {
                    const unmonitorKey = getMissingBookUnmonitorKey(item.missing, detail.id);
                    return (
                      <MissingSeriesBookCard
                        key={item.key}
                        item={item.missing}
                        isUnmonitored={Boolean(item.missing.isUnmonitored)}
                        togglingUnmonitor={togglingKey === unmonitorKey}
                        onToggleUnmonitor={
                          isAdmin && downloads.isOnline
                            ? () =>
                                void toggleUnmonitor(item.missing, {
                                  seriesId: detail.id,
                                  seriesName: detail.name,
                                })
                            : undefined
                        }
                      />
                    );
                  }
                  const book = item.book;
                  const isActiveBook = activeBookId === book.id;
                  return (
                    <BookCard
                      key={book.id}
                      book={book}
                      coverVersion={coverVersions[book.id] ?? 0}
                      isActiveBook={isActiveBook}
                      isPlaying={isActiveBook && isPlaying}
                      onQuickPlay={onQuickPlay}
                      sequenceBadge={book.sequence}
                      selectionMode={selection?.selectionMode}
                      isSelected={selection?.selectedIds.has(book.id)}
                      onToggleSelect={selection ? handleBookToggleSelect : undefined}
                    />
                  );
                })}
              </div>
            );
          }
        )}
      </div>

      {canDownload && showDownloadModal && (
        <SeriesDownloadModal
          seriesName={detail.name}
          books={detail.books}
          onClose={() => setShowDownloadModal(false)}
        />
      )}

      {showDeleteConfirm && detail.books.length > 0 && (
        <BatchDeleteModal
          books={detail.books}
          title={`Delete Series "${detail.name}"?`}
          onClose={() => setShowDeleteConfirm(false)}
          onDeleted={() => {
            setShowDeleteConfirm(false);
            onEntityUpdated();
            navigate(paths.series, { replace: true });
          }}
        />
      )}

      {showDeleteConfirm && detail.books.length === 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!deleting) {
              setShowDeleteConfirm(false);
              setDeleteError(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-series-title"
            className="w-full max-w-md overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                <h3 id="delete-series-title" className="text-sm font-semibold text-stone-100">
                  Delete Series?
                </h3>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setShowDeleteConfirm(false);
                  setDeleteError(null);
                }}
                aria-label="Close delete series dialog"
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 px-5 py-4 text-sm text-stone-300">
              <p>
                Are you sure you want to delete{' '}
                <span className="font-semibold text-stone-100">"{detail.name}"</span>?
              </p>
              <p className="text-xs text-stone-400">
                This will permanently remove this empty series from the database.
              </p>
              {deleteError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                  {deleteError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setShowDeleteConfirm(false);
                  setDeleteError(null);
                }}
                className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                {deleting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {deleting ? 'Deleting…' : 'Delete Series'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Authors Grid & Detail ────────────────────────────────────────────────────
