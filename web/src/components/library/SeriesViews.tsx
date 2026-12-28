import { AlertTriangle, ArrowLeft, Check, Layers, Loader2, Search, Trash2, X } from 'lucide-react';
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
import { usePageAmbientCover } from '../../context/PageAmbientContext';
import { usePlayerShallow } from '../../context/PlayerContext';
import { ApiError, api } from '../../lib/api';
import {
  CARD_SIZE_STEPS,
  readStoredCardSize,
  stepCardSize,
  writeStoredCardSize,
} from '../../lib/card-size';
import { buildCoverUrl } from '../../lib/cover-url';
import { removeSessionDetail, writeSessionDetail } from '../../lib/detail-session-cache';
import { readStoredAudibleRegion, writeStoredAudibleRegion } from '../../lib/external-links';
import { libraryPaths } from '../../lib/library-routes';
import { runAfterModalHistoryPop } from '../../lib/modal-history';
import { canUserDownload } from '../../lib/permissions';
import { isBookInProgress } from '../../lib/progress';
import { seriesDetailQueryOptions, seriesSessionKey } from '../../lib/queries/detail-queries';
import { invalidateCatalogQueries, useAppQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { summarizeSeriesDownloads } from '../../lib/series-downloads';
import { summarizeSeriesBookStatus } from '../../lib/series-metadata';
import {
  countSeriesGridItems,
  filterSeriesGridItems,
  mergeSeriesBooksWithMissing,
  type SeriesBookFilter,
} from '../../lib/series-missing';
import { detectSeriesSequenceGaps } from '../../lib/sort';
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
  BatchJob,
  BookSummary,
  CustomSearchLink,
  LibrarySummary,
  SeriesDetail,
  SeriesSummary,
} from '../../types/api';
import { BatchDeleteModal } from '../batch/BatchDeleteModal';
import type { SelectionBatchActions } from '../batch/SelectionManageMenu';
import { PageLoadingPlaceholder } from '../layout/PageLoadingBar';
import { Modal } from '../ui/Modal';
import { CheckSeriesProvidersModal } from './CheckSeriesProvidersModal';
import { SeriesBooksSection } from './SeriesBooksSection';
import { SeriesCard } from './SeriesCard';
import { SeriesDownloadModal } from './SeriesDownloadModal';
import { SeriesMetadataHeader } from './SeriesMetadataHeader';
import type { BookSelectionProps } from './selection-types';

export type { BookSelectionProps } from './selection-types';

const SERIES_DETAIL_VIEW_MODE_KEY = 'abs_series_detail_view_mode';
const SERIES_DETAIL_CARD_SIZE_KEY = 'abs_series_detail_card_size';

export function SeriesGridView({
  items,
  libraryId,
  coverVersions,
}: {
  items: SeriesSummary[];
  libraryId?: string | null;
  coverVersions: Record<string, number>;
}) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [selectedSeriesIds, setSelectedSeriesIds] = useState<Set<string>>(() => new Set());
  const [checkingSelected, setCheckingSelected] = useState(false);

  const toggleSeriesSelection = useCallback((seriesId: string) => {
    setSelectedSeriesIds((prev) => {
      const next = new Set(prev);
      if (next.has(seriesId)) next.delete(seriesId);
      else next.add(seriesId);
      return next;
    });
  }, []);

  const handleCheckSelectedAudible = useCallback(async () => {
    if (selectedSeriesIds.size === 0 || checkingSelected) return;
    setCheckingSelected(true);
    try {
      await api.startCheckSeriesAudible({
        seriesIds: Array.from(selectedSeriesIds),
        region: readStoredAudibleRegion(),
      });
      setSelectedSeriesIds(new Set());
    } catch {
      // Batch job toast / error banner handles failure feedback
    } finally {
      setCheckingSelected(false);
    }
  }, [selectedSeriesIds, checkingSelected]);

  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const gapPx = 16;
  const minCardWidth = 192;
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, minCardWidth, gapPx, 640, windowWidth),
    [gridWidth, windowWidth]
  );
  const colWidth =
    gridWidth > 0 ? (gridWidth - (columnCount - 1) * gapPx) / columnCount : minCardWidth;
  const rowHeight = Math.round(colWidth + 72 + gapPx);
  const rowCount = Math.ceil(items.length / columnCount);

  const virtual = useWindowVirtualizer({
    count: items.length > 0 ? rowCount : 0,
    rowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
    resetKey: `${columnCount}:${items.length}:${items[0]?.id ?? ''}:${items[items.length - 1]?.id ?? ''}`,
  });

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

  const hasSelection = selectedSeriesIds.size > 0;

  return (
    <div>
      {isAdmin && hasSelection && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-stone-900/90 px-3.5 py-2 text-xs text-stone-200">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-amber-300">
              {selectedSeriesIds.size} series selected
            </span>
            {selectedSeriesIds.size < items.length && (
              <button
                type="button"
                onClick={() => setSelectedSeriesIds(new Set(items.map((s) => s.id)))}
                className="text-stone-400 underline-offset-2 hover:text-stone-200 hover:underline"
              >
                Select all ({items.length})
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={checkingSelected}
              onClick={() => void handleCheckSelectedAudible()}
              title="Check selected series on Audible (and Hardcover audiobooks) for missing books, upcoming releases, and ratings"
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {checkingSelected ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>{checkingSelected ? 'Checking Providers…' : 'Check Providers'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedSeriesIds(new Set())}
              aria-label="Clear series selection"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1.5 text-xs text-stone-300 transition hover:bg-stone-700 hover:text-stone-100"
            >
              <X className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>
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
            const rowItems = items.slice(rowIdx * columnCount, (rowIdx + 1) * columnCount);
            const rowKey = rowItems[0]?.id ?? `row-${rowIdx}`;
            return (
              <div
                key={rowKey}
                style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
                className={rowIdx < rowCount - 1 ? 'mb-4 grid gap-4' : 'grid gap-4'}
              >
                {rowItems.map((s) => {
                  const isSelected = selectedSeriesIds.has(s.id);
                  return (
                    <div
                      key={s.id}
                      className={`group/series-select relative rounded-2xl ${
                        isSelected ? 'ring-2 ring-amber-400' : ''
                      }`}
                    >
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            toggleSeriesSelection(s.id);
                          }}
                          aria-label={isSelected ? `Deselect ${s.name}` : `Select ${s.name}`}
                          aria-pressed={isSelected}
                          className={`absolute top-2 left-2 z-20 flex h-6 w-6 items-center justify-center rounded-md border transition ${
                            isSelected
                              ? 'border-amber-400 bg-amber-500 text-stone-950 opacity-100'
                              : hasSelection
                                ? 'border-stone-500 bg-stone-950/80 text-transparent opacity-100 hover:border-amber-400'
                                : 'border-stone-500 bg-stone-950/80 text-transparent opacity-0 group-hover/series-select:opacity-100 focus:opacity-100 hover:border-amber-400'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <SeriesCard
                        series={s}
                        libraryId={libraryId}
                        coverVersions={coverVersions}
                        priority={rowIdx < 3}
                      />
                    </div>
                  );
                })}
              </div>
            );
          }
        )}
      </div>
    </div>
  );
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

export function SeriesDetailView({
  libraryId,
  libraries = [],
  coverVersions,
  refreshKey: _refreshKey,
  onEntityUpdated,
  onRemoveTrackedBook,
  selection,
  selectionBatchActions,
  runningQuickMatchSeriesIds,
  cancellingQuickMatchSeriesIds,
  onQuickMatchSeries,
  onCancelQuickMatchSeries,
  onManualMatchSeries,
  onEmbedSeries,
  onOrganizeSeries,
  onConvertSeries,
  onOpenClientFolderSetup,
  onBatchJobStarted,
}: {
  libraryId?: string;
  libraries?: LibrarySummary[];
  coverVersions: Record<string, number>;
  refreshKey: number;
  onEntityUpdated: () => void;
  onRemoveTrackedBook?: (id: string) => Promise<void> | void;
  selection?: BookSelectionProps;
  selectionBatchActions?: SelectionBatchActions;
  runningQuickMatchSeriesIds?: Set<string>;
  cancellingQuickMatchSeriesIds?: Set<string>;
  onQuickMatchSeries?: (seriesId: string, seriesName: string, books: BookSummary[]) => void;
  onCancelQuickMatchSeries?: (seriesId: string) => void;
  onManualMatchSeries?: (seriesId: string, seriesName: string, books: BookSummary[]) => void;
  onEmbedSeries?: (seriesId: string, seriesName: string, books: BookSummary[]) => void;
  onOrganizeSeries?: (seriesId: string, seriesName: string) => void;
  onConvertSeries?: (seriesId: string, seriesName: string) => void;
  onOpenClientFolderSetup?: () => void;
  onBatchJobStarted?: (job: BatchJob) => void;
}) {
  const { id: seriesId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const downloads = useDownloads();
  const queryClient = useAppQueryClient();
  const isAdmin = user?.role === 'admin';
  const canDownload = canUserDownload(user);
  const seriesQuery = useAppQuery({
    ...seriesDetailQueryOptions(seriesId ?? '', libraryId),
    enabled: Boolean(seriesId),
  });
  const [seriesMoved, setSeriesMoved] = useState(false);
  const detail =
    !seriesMoved && seriesId && seriesQuery.data?.id === seriesId ? seriesQuery.data : null;

  const setDetail = useCallback(
    (updater: SeriesDetail | null | ((prev: SeriesDetail | null) => SeriesDetail | null)) => {
      if (!seriesId) return;
      const key = queryKeys.series.detail(seriesId, libraryId);
      const next = queryClient.setQueryData<SeriesDetail | undefined>(key, (prev) => {
        const current = prev ?? null;
        const resolved = typeof updater === 'function' ? updater(current) : updater;
        return resolved ?? undefined;
      });
      if (!next) {
        removeSessionDetail(seriesSessionKey(seriesId, libraryId));
        return;
      }
      const belongsToOtherTrackedLibrary = Boolean(
        next.bookCount === 0 &&
        next.trackedLibraryId &&
        libraryId &&
        next.trackedLibraryId !== libraryId
      );
      if (next.id === seriesId && !belongsToOtherTrackedLibrary) {
        writeSessionDetail(seriesSessionKey(seriesId, libraryId), next);
      }
    },
    [libraryId, queryClient, seriesId]
  );

  const ambientCover = useMemo(() => {
    const books = detail?.books ?? [];
    const inProgressWithCover = books.find((b) => Boolean(b.coverUrl) && isBookInProgress(b));
    const chosen = inProgressWithCover ?? books.find((b) => Boolean(b.coverUrl)) ?? null;
    if (chosen?.coverUrl) {
      return {
        src: buildCoverUrl(chosen.coverUrl, {
          version: coverVersions[chosen.id] ?? 0,
          size: 'thumb',
        }),
        palette: chosen.coverPalette ?? null,
      };
    }
    const missingCover =
      detail?.audibleMissingBooks?.find((b) => Boolean(b.coverUrl))?.coverUrl ??
      detail?.trackedBooks?.find((b) => Boolean(b.coverUrl))?.coverUrl ??
      null;
    return { src: missingCover, palette: null };
  }, [detail?.books, detail?.audibleMissingBooks, detail?.trackedBooks, coverVersions]);
  usePageAmbientCover(ambientCover.src, ambientCover.palette);
  const resolveTrackedLibraryId = useCallback(
    (trackedLibId?: string | null) => trackedLibId ?? libraryId ?? libraries[0]?.id ?? '',
    [libraryId, libraries]
  );
  const loading = Boolean(seriesId) && seriesQuery.isLoading && !detail && !seriesMoved;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(detail?.name ?? '');
  const [trackedAuthorHint, setTrackedAuthorHint] = useState(detail?.trackedAuthorHint ?? '');
  const [trackedLibraryId, setTrackedLibraryId] = useState(() =>
    resolveTrackedLibraryId(detail?.trackedLibraryId)
  );
  const [saving, setSaving] = useState(false);
  const [bookFilter, setBookFilter] = useState<SeriesBookFilter>('all');
  const [actionError, setActionError] = useState<string | null>(null);
  const setError = setActionError;
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const loadedSeriesIdRef = useRef<string | null>(detail?.id ?? null);
  const pendingRemovedSeriesKeyRef = useRef<ReturnType<typeof queryKeys.series.detail> | null>(
    null
  );
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const [audibleRegion, setAudibleRegion] = useState<AudibleRegion>(() =>
    readStoredAudibleRegion()
  );
  const { customSearchLinks, searchLinksLayout, updatePreferences } = usePlayerShallow((s) => ({
    customSearchLinks: s.customSearchLinks,
    searchLinksLayout: s.searchLinksLayout,
    updatePreferences: s.updatePreferences,
  }));
  const handleCustomSearchLinksChange = useCallback(
    (links: CustomSearchLink[]) => {
      updatePreferences({ customSearchLinks: links });
    },
    [updatePreferences]
  );
  const [checkingAudible, setCheckingAudible] = useState(false);
  const [showCheckProvidersModal, setShowCheckProvidersModal] = useState(false);
  const [audibleCheckError, setAudibleCheckError] = useState<string | null>(null);
  const [editionFilter, setEditionFilter] = useState<'all' | 'standard' | 'dramatized'>('all');
  const [togglingIgnoreMissing, setTogglingIgnoreMissing] = useState(false);
  const [showUnmonitored, setShowUnmonitored] = useState(false);
  const { unmonitoredKeys, togglingKey, toggleUnmonitor } = useUnmonitoredMissingBooks();
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem(SERIES_DETAIL_VIEW_MODE_KEY) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [cardSizePx, setCardSizePx] = useState<number>(() =>
    readStoredCardSize(SERIES_DETAIL_CARD_SIZE_KEY)
  );
  const canShrinkCardSize = cardSizePx > CARD_SIZE_STEPS[0]!;
  const canGrowCardSize = cardSizePx < CARD_SIZE_STEPS[CARD_SIZE_STEPS.length - 1]!;

  const handleViewModeChange = useCallback((mode: 'grid' | 'list') => {
    setViewMode(mode);
    try {
      localStorage.setItem(SERIES_DETAIL_VIEW_MODE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleCardSizeChange = useCallback((nextSize: number) => {
    setCardSizePx(nextSize);
    writeStoredCardSize(SERIES_DETAIL_CARD_SIZE_KEY, nextSize);
  }, []);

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
  }, [seriesId, audibleRegion]);

  const standardBookCount = useMemo(
    () => (detail ? detail.books.filter((b) => !b.dramatized).length : 0),
    [detail]
  );
  const dramatizedBookCount = useMemo(
    () => (detail ? detail.books.filter((b) => Boolean(b.dramatized)).length : 0),
    [detail]
  );
  const effectiveMissingEdition: 'standard' | 'dramatized' =
    editionFilter !== 'all'
      ? editionFilter
      : dramatizedBookCount > 0 && standardBookCount === 0
        ? 'dramatized'
        : 'standard';

  const handleCheckAudibleMissing = useCallback(async () => {
    if (!seriesId || !downloads.isOnline || checkingAudible) return;
    setCheckingAudible(true);
    setAudibleCheckError(null);
    try {
      await api.refreshSeriesAudibleMissing(seriesId, {
        region: audibleRegion,
        libraryId,
        edition: effectiveMissingEdition,
      });
      await seriesQuery.refetch();
      onEntityUpdated();
    } catch (err) {
      setAudibleCheckError(
        err instanceof ApiError ? err.message : 'Failed to check providers for missing books'
      );
    } finally {
      setCheckingAudible(false);
      setShowCheckProvidersModal(false);
    }
  }, [
    seriesId,
    audibleRegion,
    libraryId,
    effectiveMissingEdition,
    downloads.isOnline,
    checkingAudible,
    seriesQuery,
    onEntityUpdated,
  ]);

  useEffect(() => {
    setShowDownloadModal(false);
    setShowCheckProvidersModal(false);
  }, [seriesId]);

  const downloadSummary = useMemo(
    () => (detail ? summarizeSeriesDownloads(detail.books, downloads.getDownload, false) : null),
    [detail, downloads]
  );

  const error =
    actionError ??
    (seriesQuery.isError
      ? seriesQuery.error instanceof ApiError && seriesQuery.error.status === 404
        ? seriesMoved
          ? 'This series no longer exists. Its books may have been moved to another series after updating metadata.'
          : 'Series not found'
        : seriesQuery.error instanceof ApiError
          ? seriesQuery.error.message
          : 'Failed to load series'
      : null);

  useEffect(() => {
    const oldKey = pendingRemovedSeriesKeyRef.current;
    if (!oldKey) return;
    if (oldKey[2] === seriesId && oldKey[3] === (libraryId ?? 'all')) return;
    pendingRemovedSeriesKeyRef.current = null;
    queryClient.removeQueries({ queryKey: oldKey });
    invalidateCatalogQueries();
  }, [libraryId, queryClient, seriesId]);

  useEffect(
    () => () => {
      const oldKey = pendingRemovedSeriesKeyRef.current;
      if (!oldKey) return;
      pendingRemovedSeriesKeyRef.current = null;
      queryClient.removeQueries({ queryKey: oldKey });
      invalidateCatalogQueries();
    },
    [queryClient]
  );

  useEffect(() => {
    if (!seriesId) return;
    if (loadedSeriesIdRef.current !== seriesId) {
      setEditing(false);
      setSeriesMoved(false);
      setActionError(null);
    }
  }, [seriesId]);

  useEffect(() => {
    if (!seriesQuery.data || seriesQuery.data.id !== seriesId) return;
    const isSeriesSwitch = loadedSeriesIdRef.current !== seriesId;
    loadedSeriesIdRef.current = seriesId ?? null;
    setSeriesMoved(false);
    if (!editingRef.current || isSeriesSwitch) {
      setName(seriesQuery.data.name);
      setTrackedAuthorHint(seriesQuery.data.trackedAuthorHint ?? '');
      setTrackedLibraryId(resolveTrackedLibraryId(seriesQuery.data.trackedLibraryId));
    }
  }, [resolveTrackedLibraryId, seriesId, seriesQuery.data]);

  useEffect(() => {
    if (
      seriesQuery.isError &&
      seriesQuery.error instanceof ApiError &&
      seriesQuery.error.status === 404
    ) {
      const wasLoaded = loadedSeriesIdRef.current === seriesId;
      setEditing(false);
      setSeriesMoved(wasLoaded);
      if (seriesId) {
        removeSessionDetail(seriesSessionKey(seriesId, libraryId));
      }
    }
  }, [libraryId, seriesId, seriesQuery.error, seriesQuery.isError]);

  const seriesAuthors = useMemo(() => (detail ? extractSeriesAuthors(detail.books) : []), [detail]);
  const seriesBookStatus = useMemo(
    () => summarizeSeriesBookStatus(detail?.books ?? []),
    [detail?.books]
  );
  const ownedBooksForGrid = useMemo(() => {
    if (!detail) return [];
    if (editionFilter === 'all') return detail.books;
    return detail.books.filter((b) => Boolean(b.dramatized) === (editionFilter === 'dramatized'));
  }, [detail, editionFilter]);

  const audibleMissingForGrid = useMemo(() => {
    if (!audibleMissing) return null;
    if (dramatizedBookCount === 0 && editionFilter === 'all') return audibleMissing;
    return audibleMissing.filter(
      (m) => Boolean(m.dramatized) === (effectiveMissingEdition === 'dramatized')
    );
  }, [audibleMissing, dramatizedBookCount, editionFilter, effectiveMissingEdition]);

  const missingSequences = useMemo(
    () => (detail ? detectSeriesSequenceGaps(ownedBooksForGrid.map((b) => b.sequence)) : []),
    [detail, ownedBooksForGrid]
  );
  const mergedGrid = useMemo(() => {
    if (!detail) return { items: [], missingCount: 0, upcomingCount: 0, unmonitoredCount: 0 };
    return detail.ignoreMissingReleased
      ? mergeSeriesBooksWithMissing(
          ownedBooksForGrid,
          [],
          null,
          { name: detail.name, authors: seriesAuthors },
          audibleRegion,
          customSearchLinks,
          {
            trackedBooks: detail.trackedBooks,
          }
        )
      : mergeSeriesBooksWithMissing(
          ownedBooksForGrid,
          missingSequences,
          audibleMissingForGrid,
          { name: detail.name, authors: seriesAuthors },
          detail.audibleCheckedRegion ?? audibleRegion,
          customSearchLinks,
          {
            seriesId: detail.id,
            unmonitoredKeys,
            includeUnmonitored: showUnmonitored,
            trackedBooks: detail.trackedBooks,
          }
        );
  }, [
    detail,
    ownedBooksForGrid,
    missingSequences,
    audibleMissingForGrid,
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

  const filterCounts = useMemo(() => countSeriesGridItems(mergedGrid.items), [mergedGrid.items]);

  useEffect(() => {
    setBookFilter('all');
    setEditionFilter('all');
  }, [seriesId]);

  const effectiveFilter: SeriesBookFilter =
    bookFilter !== 'all' && filterCounts[bookFilter] === 0 ? 'all' : bookFilter;

  const filteredGridItems = useMemo(
    () => filterSeriesGridItems(mergedGrid.items, effectiveFilter),
    [mergedGrid.items, effectiveFilter]
  );

  const visibleOwnedBooks = useMemo(
    () => filteredGridItems.flatMap((item) => (item.kind === 'owned' ? [item.book] : [])),
    [filteredGridItems]
  );

  const onVisibleBooksChange = selection?.onVisibleBooksChange;
  useEffect(() => {
    if (!onVisibleBooksChange) return;
    onVisibleBooksChange(visibleOwnedBooks);
    return () => onVisibleBooksChange([]);
  }, [visibleOwnedBooks, onVisibleBooksChange]);

  const detailBooksRef = useRef<BookSummary[]>([]);
  detailBooksRef.current = visibleOwnedBooks;
  const onToggleSelectBook = selection?.onToggleSelect;
  const handleBookToggleSelect = useCallback(
    (e: MouseEvent, book: BookSummary) => {
      onToggleSelectBook?.(book, detailBooksRef.current, e.shiftKey);
    },
    [onToggleSelectBook]
  );

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      const payload: {
        name?: string;
        trackedAuthorHint?: string | null;
        trackedLibraryId?: string | null;
      } = {
        name: name.trim() || detail.name,
      };
      if (detail.tracked || detail.bookCount === 0) {
        payload.trackedAuthorHint = trackedAuthorHint.trim() || null;
        if (libraries.length > 1 && trackedLibraryId) {
          payload.trackedLibraryId = trackedLibraryId;
        }
      }
      const updated = await api.updateSeries(detail.id, payload);
      const nextTrackedLibraryId = updated.trackedLibraryId;
      const shouldNavigateToTrackedLibrary = Boolean(
        detail.bookCount === 0 &&
        nextTrackedLibraryId &&
        nextTrackedLibraryId !== libraryId &&
        libraries.some((lib) => lib.id === nextTrackedLibraryId)
      );
      if (shouldNavigateToTrackedLibrary && nextTrackedLibraryId) {
        pendingRemovedSeriesKeyRef.current = queryKeys.series.detail(detail.id, libraryId);
        removeSessionDetail(seriesSessionKey(detail.id, libraryId));
      } else {
        invalidateCatalogQueries();
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                name: updated.name,
                tracked: updated.tracked,
                trackedAuthorHint: updated.trackedAuthorHint,
                trackedLibraryId: updated.trackedLibraryId,
              }
            : prev
        );
      }
      setName(updated.name);
      setTrackedAuthorHint(updated.trackedAuthorHint ?? '');
      setTrackedLibraryId(resolveTrackedLibraryId(updated.trackedLibraryId));
      setEditing(false);
      if (shouldNavigateToTrackedLibrary && nextTrackedLibraryId) {
        void navigate(libraryPaths(nextTrackedLibraryId).seriesDetail(detail.id), {
          replace: true,
        });
      } else {
        onEntityUpdated();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update series');
    } finally {
      setSaving(false);
    }
  };

  const paths = libraryPaths(libraryId);
  const cancelPostDeleteNavRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cancelPostDeleteNavRef.current?.();
      cancelPostDeleteNavRef.current = null;
    };
  }, []);

  const navigateAfterDelete = useCallback(() => {
    cancelPostDeleteNavRef.current?.();
    const historyIdx = (window.history.state as { idx?: number } | null)?.idx;
    const canGoBack = typeof historyIdx === 'number' ? historyIdx > 0 : window.history.length > 1;
    cancelPostDeleteNavRef.current = runAfterModalHistoryPop(() => {
      cancelPostDeleteNavRef.current = null;
      if (canGoBack) {
        void navigate(-1);
      } else {
        void navigate(paths.series, { replace: true });
      }
    });
  }, [navigate, paths.series]);

  const handleConfirmDelete = async () => {
    if (!detail || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteSeries(detail.id);
      pendingRemovedSeriesKeyRef.current = queryKeys.series.detail(detail.id, libraryId);
      removeSessionDetail(seriesSessionKey(detail.id, libraryId));
      setShowDeleteConfirm(false);
      onEntityUpdated();
      navigateAfterDelete();
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Failed to delete series');
    } finally {
      setDeleting(false);
    }
  };

  const isQuickMatching = Boolean(detail && runningQuickMatchSeriesIds?.has(detail.id));
  const isCancellingQuickMatch = Boolean(detail && cancellingQuickMatchSeriesIds?.has(detail.id));

  if (loading && !detail) {
    return <PageLoadingPlaceholder active={true} variant="detail" />;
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
      <SeriesMetadataHeader
        detail={detail}
        libraryId={libraryId}
        libraries={libraries}
        isAdmin={isAdmin}
        canDownload={canDownload}
        isOnline={downloads.isOnline}
        seriesAuthors={seriesAuthors}
        seriesBookStatus={seriesBookStatus}
        downloadSummary={downloadSummary}
        missingSequences={missingSequences}
        missingBooks={missingBooks}
        missingCount={mergedGrid.missingCount}
        upcomingCount={mergedGrid.upcomingCount}
        unmonitoredCount={mergedGrid.unmonitoredCount}
        showUnmonitored={showUnmonitored}
        onToggleShowUnmonitored={() => setShowUnmonitored((prev) => !prev)}
        activeFilter={effectiveFilter}
        onFilterChange={setBookFilter}
        filterCounts={filterCounts}
        editionFilter={editionFilter}
        onEditionFilterChange={setEditionFilter}
        standardBookCount={standardBookCount}
        dramatizedBookCount={dramatizedBookCount}
        audibleRegion={audibleRegion}
        onAudibleRegionChange={handleAudibleRegionChange}
        customSearchLinks={customSearchLinks}
        searchLinksLayout={searchLinksLayout}
        onCustomSearchLinksChange={handleCustomSearchLinksChange}
        audibleChecked={audibleChecked}
        checkingAudible={checkingAudible}
        audibleCheckError={audibleCheckError}
        onDismissAudibleCheckError={() => setAudibleCheckError(null)}
        onCheckAudible={() => setShowCheckProvidersModal(true)}
        togglingIgnoreMissing={togglingIgnoreMissing}
        onToggleIgnoreMissing={() => void handleToggleIgnoreMissing()}
        selectionBatchActions={selectionBatchActions}
        isQuickMatching={isQuickMatching}
        isCancellingQuickMatch={isCancellingQuickMatch}
        onQuickMatchSeries={onQuickMatchSeries}
        onCancelQuickMatchSeries={onCancelQuickMatchSeries}
        onManualMatchSeries={onManualMatchSeries}
        onEmbedSeries={onEmbedSeries}
        onOrganizeSeries={onOrganizeSeries}
        onConvertSeries={onConvertSeries}
        onOpenClientFolderSetup={onOpenClientFolderSetup}
        onOpenDownloadModal={() => setShowDownloadModal(true)}
        onCancelDownloads={() => {
          if (downloadSummary) {
            void downloads.cancelDownloads(downloadSummary.activeBooks.map((b) => b.id));
          }
        }}
        onRequestDelete={() => {
          setDeleteError(null);
          setShowDeleteConfirm(true);
        }}
        editing={editing}
        onToggleEdit={() => {
          setName(detail.name);
          setTrackedAuthorHint(detail.trackedAuthorHint ?? '');
          setTrackedLibraryId(resolveTrackedLibraryId(detail.trackedLibraryId));
          setError(null);
          setEditing((v) => !v);
        }}
        name={name}
        onNameChange={setName}
        trackedAuthorHint={trackedAuthorHint}
        onTrackedAuthorHintChange={setTrackedAuthorHint}
        trackedLibraryId={trackedLibraryId}
        onTrackedLibraryIdChange={setTrackedLibraryId}
        saving={saving}
        error={error}
        onSave={handleSave}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        cardSizePx={cardSizePx}
        canShrinkCardSize={canShrinkCardSize}
        canGrowCardSize={canGrowCardSize}
        onShrinkCardSize={() => handleCardSizeChange(stepCardSize(cardSizePx, -1))}
        onGrowCardSize={() => handleCardSizeChange(stepCardSize(cardSizePx, 1))}
      />

      <SeriesBooksSection
        seriesId={detail.id}
        seriesName={detail.name}
        items={filteredGridItems}
        viewMode={viewMode}
        cardSizePx={cardSizePx}
        coverVersions={coverVersions}
        selection={selection}
        onBookToggleSelect={handleBookToggleSelect}
        isAdmin={isAdmin}
        isOnline={downloads.isOnline}
        togglingKey={togglingKey}
        onToggleUnmonitor={toggleUnmonitor}
        onRemoveTrackedBook={
          isAdmin && onRemoveTrackedBook
            ? async (trackedBookId) => {
                await onRemoveTrackedBook(trackedBookId);
                setDetail((prev) =>
                  prev
                    ? {
                        ...prev,
                        trackedBooks: (prev.trackedBooks ?? []).filter(
                          (tb) => tb.id !== trackedBookId
                        ),
                      }
                    : prev
                );
              }
            : undefined
        }
      />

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
          batchLabel={`Series: ${detail.name}`}
          onClose={() => setShowDeleteConfirm(false)}
          onJobStarted={(job) => {
            setShowDeleteConfirm(false);
            onBatchJobStarted?.(job);
            navigateAfterDelete();
          }}
        />
      )}

      {showDeleteConfirm && detail.books.length === 0 && (
        <Modal
          onClose={() => {
            setShowDeleteConfirm(false);
            setDeleteError(null);
          }}
          disableClose={deleting}
          ariaLabelledBy="delete-series-title"
          panelClassName="max-w-md rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
              <h3 id="delete-series-title" className="text-sm font-semibold text-stone-100">
                {detail.tracked ? 'Remove Tracked Series?' : 'Delete Series?'}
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

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm text-stone-300">
            <p>
              Are you sure you want to delete{' '}
              <span className="font-semibold text-stone-100">"{detail.name}"</span>?
            </p>
            <p className="text-xs text-stone-400">
              {detail.tracked
                ? 'This will stop tracking this series and remove it from your Missing and Upcoming views.'
                : 'This will permanently remove this empty series from the database.'}
            </p>
            {deleteError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                {deleteError}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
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
              {deleting
                ? detail.tracked
                  ? 'Removing…'
                  : 'Deleting…'
                : detail.tracked
                  ? 'Remove Tracked Series'
                  : 'Delete Series'}
            </button>
          </div>
        </Modal>
      )}

      <CheckSeriesProvidersModal
        open={showCheckProvidersModal}
        seriesName={detail.name}
        bookCount={detail.books.length}
        tracked={Boolean(detail.tracked)}
        audibleRegion={audibleRegion}
        audibleCheckedAt={detail.audibleCheckedAt}
        submitting={checkingAudible}
        onClose={() => setShowCheckProvidersModal(false)}
        onConfirm={() => void handleCheckAudibleMissing()}
      />
    </div>
  );
}
