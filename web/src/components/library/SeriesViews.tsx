import { AlertTriangle, ArrowLeft, Loader2, Trash2, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useDownloadsShallow } from '../../context/DownloadsContext';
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
import type {
  AudibleMissingBook,
  AudibleRegion,
  AuthorRef,
  BatchJob,
  BookSummary,
  CustomSearchLink,
  LibrarySummary,
  SeriesDetail,
} from '../../types/api';
import { BatchDeleteModal } from '../batch/BatchDeleteModal';
import type { SelectionBatchActions } from '../batch/SelectionManageMenu';
import { PageLoadingPlaceholder } from '../layout/PageLoadingBar';
import { Modal } from '../ui/Modal';
import { CheckSeriesProvidersModal } from './CheckSeriesProvidersModal';
import { SeriesBooksSection } from './SeriesBooksSection';
import { SeriesDownloadModal } from './SeriesDownloadModal';
import { SeriesMetadataHeader } from './SeriesMetadataHeader';
import type { BookSelectionProps } from './selection-types';

export type { BookSelectionProps } from './selection-types';

const SERIES_DETAIL_VIEW_MODE_KEY = 'abs_series_detail_view_mode';
const SERIES_DETAIL_CARD_SIZE_KEY = 'abs_series_detail_card_size';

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
  const downloads = useDownloadsShallow((s) => ({
    isOnline: s.isOnline,
    getDownload: s.getDownload,
    cancelDownloads: s.cancelDownloads,
  }));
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
  const { unmonitoredKeys } = useUnmonitoredMissingBooks();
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
    setActionError(null);
    try {
      const updated = await api.updateSeries(detail.id, { ignoreMissingReleased: nextValue });
      setDetail((prev) =>
        prev ? { ...prev, ignoreMissingReleased: updated.ignoreMissingReleased } : prev
      );
      onEntityUpdated();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Failed to update series setting');
    } finally {
      setTogglingIgnoreMissing(false);
    }
  }, [detail, togglingIgnoreMissing, downloads.isOnline, onEntityUpdated, setDetail]);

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
    setShowDeleteConfirm(false);
    setDeleteError(null);
    setShowUnmonitored(false);
  }, [seriesId]);

  const seriesDownloadVersion = useDownloadsShallow((s) => {
    const books = detail?.books;
    if (!books || books.length === 0) return '';
    return books
      .map((b) => {
        const item = s.getDownload(b.id);
        return item ? `${b.id}:${item.status}:${item.bytesDownloaded ?? 0}` : '';
      })
      .join('|');
  });

  const downloadSummary = useMemo(
    () => (detail ? summarizeSeriesDownloads(detail.books, downloads.getDownload, false) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seriesDownloadVersion tracks only this series' download changes
    [detail, downloads.getDownload, seriesDownloadVersion]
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
  const missingSequences = useMemo(() => {
    if (!detail) return [];
    const booksForGaps =
      editionFilter === 'dramatized'
        ? detail.books.filter((b) => Boolean(b.dramatized))
        : detail.books.filter((b) => !b.dramatized);
    return detectSeriesSequenceGaps(booksForGaps.map((b) => b.sequence));
  }, [detail, editionFilter]);
  const mergedGrid = useMemo(() => {
    if (!detail) return { items: [], missingCount: 0, upcomingCount: 0, unmonitoredCount: 0 };
    return detail.ignoreMissingReleased
      ? mergeSeriesBooksWithMissing(
          detail.books,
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
            trackedBooks: detail.trackedBooks,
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

  const { standardGridItems, dramatizedGridItems } = useMemo(() => {
    const standard: typeof filteredGridItems = [];
    const dramatized: typeof filteredGridItems = [];
    for (const item of filteredGridItems) {
      const isDramatized =
        item.kind === 'owned' ? Boolean(item.book.dramatized) : Boolean(item.missing.dramatized);
      if (isDramatized) {
        if (editionFilter !== 'standard') dramatized.push(item);
      } else {
        if (editionFilter !== 'dramatized') standard.push(item);
      }
    }
    return { standardGridItems: standard, dramatizedGridItems: dramatized };
  }, [filteredGridItems, editionFilter]);

  const { standardMissingCount, dramatizedMissingCount, standardItemCount, dramatizedItemCount } =
    useMemo(() => {
      let stdMissing = 0;
      let dramMissing = 0;
      let stdItems = 0;
      let dramItems = 0;
      for (const item of mergedGrid.items) {
        const isDramatized =
          item.kind === 'owned' ? Boolean(item.book.dramatized) : Boolean(item.missing.dramatized);
        if (isDramatized) {
          dramItems += 1;
        } else {
          stdItems += 1;
        }
        if (item.kind === 'missing' && !item.missing.isUpcoming && !item.missing.isUnmonitored) {
          if (isDramatized) {
            dramMissing += 1;
          } else {
            stdMissing += 1;
          }
        }
      }
      return {
        standardMissingCount: stdMissing,
        dramatizedMissingCount: dramMissing,
        standardItemCount: stdItems,
        dramatizedItemCount: dramItems,
      };
    }, [mergedGrid.items]);

  const visibleOwnedBooks = useMemo(
    () => [
      ...standardGridItems.flatMap((item) => (item.kind === 'owned' ? [item.book] : [])),
      ...dramatizedGridItems.flatMap((item) => (item.kind === 'owned' ? [item.book] : [])),
    ],
    [standardGridItems, dramatizedGridItems]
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
    (e: { shiftKey: boolean }, book: BookSummary) => {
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
        libraryId &&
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
        standardMissingCount={standardMissingCount}
        standardItemCount={standardItemCount}
        dramatizedItemCount={dramatizedItemCount}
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

      {(standardGridItems.length > 0 || dramatizedGridItems.length === 0) && (
        <SeriesBooksSection
          seriesId={detail.id}
          seriesName={detail.name}
          libraryId={libraryId}
          items={standardGridItems}
          viewMode={viewMode}
          cardSizePx={cardSizePx}
          coverVersions={coverVersions}
          selection={selection}
          onBookToggleSelect={handleBookToggleSelect}
        />
      )}

      {dramatizedGridItems.length > 0 && (
        <section
          aria-label="Dramatized Adaptations"
          className={standardGridItems.length > 0 ? 'space-y-3 pt-2' : 'space-y-3'}
        >
          <div className="flex flex-wrap items-center gap-2 border-t border-stone-800/80 pt-4">
            <h2 className="text-sm font-semibold text-stone-100">Dramatized Adaptations</h2>
            <span className="rounded-full bg-violet-950/80 px-2 py-0.5 text-[11px] font-semibold text-violet-200 ring-1 ring-violet-400/30">
              {dramatizedGridItems.length}
            </span>
            {!detail.ignoreMissingReleased && dramatizedMissingCount > 0 && (
              <span
                title={`${dramatizedMissingCount} missing dramatized ${dramatizedMissingCount === 1 ? 'adaptation' : 'adaptations'}`}
                className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300"
              >
                <AlertTriangle className="h-3 w-3 shrink-0" />
                <span>{dramatizedMissingCount} missing</span>
              </span>
            )}
          </div>
          <SeriesBooksSection
            seriesId={detail.id}
            seriesName={detail.name}
            libraryId={libraryId}
            items={dramatizedGridItems}
            viewMode={viewMode}
            cardSizePx={cardSizePx}
            coverVersions={coverVersions}
            selection={selection}
            onBookToggleSelect={handleBookToggleSelect}
          />
        </section>
      )}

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
