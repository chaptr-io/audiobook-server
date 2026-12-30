import {
  AlertTriangle,
  ArrowRight,
  CalendarCheck2,
  CalendarClock,
  Headphones,
  Loader2,
  Plus,
  RefreshCw,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import {
  type CSSProperties,
  lazy,
  type MouseEvent,
  type ReactNode,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useNavigationType } from 'react-router-dom';
import {
  type SelectionBatchActions,
  SelectionManageMenu,
} from '../components/batch/SelectionManageMenu';
const CustomizeHomeModal = lazy(() =>
  import('../components/home/CustomizeHomeModal').then((m) => ({ default: m.CustomizeHomeModal }))
);
import { HomeHeroSection } from '../components/home/HomeHeroSection';
import { ListeningPulseCard } from '../components/home/ListeningPulseCard';
import { type EnrichedHomeSeries, useHomeShelfData } from '../components/home/useHomeShelfData';
import { BookCard } from '../components/library/BookCard';
import { MissingSeriesBookCard } from '../components/library/MissingSeriesBookCard';
import { SeriesCard } from '../components/library/SeriesCard';
import { CardSizeStepper } from '../components/ui/CardSizeStepper';
import { HorizontalShelf } from '../components/ui/HorizontalShelf';
import { PageHeader } from '../components/ui/PageHeader';
import { usePageAmbientCover } from '../context/PageAmbientContext';
import { usePlayerActions, usePlayerShallow } from '../context/PlayerContext';
import { api } from '../lib/api';
import { buildCoverUrl } from '../lib/cover-url';
import { readStoredAudibleRegion } from '../lib/external-links';
import { formatDuration, formatPublishedDate, formatRelativeTime } from '../lib/format';
import {
  readCachedHomeAllInProgress,
  readCachedHomeAllRecentlyAdded,
  readCachedHomeAllReleaseWindow,
  readCachedHomeAllUpNext,
  readCachedHomeCollections,
  readCachedHomeStats,
  writeCachedHomeAllInProgress,
  writeCachedHomeAllRecentlyAdded,
  writeCachedHomeAllReleaseWindow,
  writeCachedHomeAllUpNext,
  writeCachedHomeCollections,
  writeCachedHomeStats,
} from '../lib/home-cache';
import {
  HOME_CARD_SIZE_STEPS,
  HOME_COMPACT_CARD_THRESHOLD,
  readStoredHomeCardSize,
  stepHomeCardSize,
  writeStoredHomeCardSize,
} from '../lib/home-card-size';
import { parseCollectionSectionId, resolveHomeLayout } from '../lib/home-layout';
import { createRandomSeed } from '../lib/home-series';
import { libraryPaths } from '../lib/library-routes';
import {
  getBookAudioProgressPct,
  getBookProgressMetrics,
  getBookReadingProgressPct,
} from '../lib/progress';
import {
  buildAllLibrariesReleaseInputs,
  buildReleaseWindowEntries,
  buildSeriesReleaseInputsFromSeriesList,
  loadReleaseViewSettings,
  type ReleaseEntry,
  type ReleaseWindowApiResponse,
  type ReleaseWindowDays,
  saveReleaseViewSettings,
  type UpcomingReleaseWindowDays,
} from '../lib/release-window';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import { getMissingBookUnmonitorKey } from '../lib/series-missing';
import { getBookLastPlayedKey } from '../lib/sort';
import { computeUpNextInSeries, type UpNextSeriesBook } from '../lib/up-next';
import { useUnmonitoredMissingBooks } from '../lib/useUnmonitoredMissingBooks';
import type {
  BookSummary,
  CollectionSummary,
  HomeSectionItem,
  LibrarySummary,
  ScanProgress,
  SeriesSummary,
  TrackedBookSummary,
  UserStatsResponse,
} from '../types/api';

interface CustomizeHomeButtonProps {
  savedLayout: HomeSectionItem[] | null | undefined;
  collections: CollectionSummary[];
  onSaveLayout: (nextLayout: HomeSectionItem[] | null) => void;
  variant?: 'icon' | 'button';
}

function CustomizeHomeButton({
  savedLayout,
  collections,
  onSaveLayout,
  variant = 'icon',
}: CustomizeHomeButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {variant === 'icon' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-stone-700/80 bg-stone-900/80 text-stone-300 transition hover:border-amber-500/50 hover:bg-stone-800 hover:text-amber-300"
          title="Customize Home sections and pinned collections"
          aria-label="Customize Home sections and pinned collections"
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Customize Home
        </button>
      )}

      {open && (
        <Suspense fallback={null}>
          <CustomizeHomeModal
            isOpen={open}
            onClose={() => setOpen(false)}
            savedLayout={savedLayout}
            collections={collections}
            onSaveLayout={onSaveLayout}
          />
        </Suspense>
      )}
    </>
  );
}

interface HomePageProps {
  libraries?: LibrarySummary[];
  activeLibrary: LibrarySummary | null;
  activeLibraryId: string | null;
  books: BookSummary[];
  seriesList: SeriesSummary[];
  trackedBooks?: TrackedBookSummary[];
  onRemoveTrackedBook?: (id: string) => Promise<void> | void;
  missingCount: number;
  isAdmin: boolean;
  quickScanning: boolean;
  activeScanProgress: ScanProgress | null;
  coverVersions: Record<string, number>;
  activeBook?: BookSummary | null;
  activeBookId: string | null;
  isPlaying: boolean;
  onQuickPlay: (book: BookSummary) => void;
  onQuickScan: () => void;
  onOpenAddLibrary: () => void;
  selectedIds: Set<string>;
  selectionMode?: boolean;
  selectionBatchActions?: SelectionBatchActions;
  onToggleSelect: (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => void;
  onToggleSelectBooks: (groupBooks: BookSummary[]) => void;
  onVisibleBooksChange: (books: BookSummary[]) => void;
  refreshKey?: number;
  startupReady?: boolean;
}

const MAX_RELEASE_SHELF_ITEMS = 24;
const INITIAL_VISIBLE_HOME_BLOCKS = 3;
let hasCompletedInitialHomeRender = false;

export function shouldShowDeferredHomeSections(
  completedInitialRender: boolean,
  navigationType: string
): boolean {
  return completedInitialRender || navigationType === 'POP';
}

export function resetHomeInitialRenderFlagForTest(): void {
  hasCompletedInitialHomeRender = false;
}

function formatInProgressMeta(book: BookSummary): string {
  const { durationSec, posSec, pct, remainingSec } = getBookProgressMetrics(book);
  const audioPct = getBookAudioProgressPct(book);
  const readingPct = getBookReadingProgressPct(book);
  if (audioPct > 0 && readingPct > 0) {
    return `🎧 ${audioPct}% · 📖 ${readingPct}%`;
  }
  if (audioPct === 0 && readingPct > 0) {
    return `${readingPct}% read`;
  }
  if (durationSec > 0 && posSec > 0 && remainingSec > 0) {
    return `${formatDuration(remainingSec)} left · ${pct}%`;
  }
  if (pct > 0) return `${pct}% listened`;
  const played = getBookLastPlayedKey(book);
  return played ? `Played ${formatRelativeTime(played)}` : 'In progress';
}

function formatRecentlyAddedMeta(book: BookSummary): string | null {
  const parts: string[] = [];
  const rel = formatRelativeTime(book.createdAt);
  if (rel) parts.push(`Added ${rel}`);
  if (book.durationSec > 0) parts.push(formatDuration(book.durationSec));
  else if (book.hasEbook) parts.push('EPUB');
  return parts.length > 0 ? parts.join(' · ') : null;
}

function formatFinishedMeta(book: BookSummary): string | null {
  const finishedAt = book.progress?.finishedAt ?? book.progress?.serverUpdatedAt ?? null;
  if (finishedAt) {
    const rel = formatRelativeTime(finishedAt);
    if (rel) return `Finished ${rel}`;
  }
  return book.durationSec > 0 ? formatDuration(book.durationSec) : null;
}

export function HomePage({
  libraries,
  activeLibrary,
  activeLibraryId,
  books,
  seriesList,
  trackedBooks = [],
  onRemoveTrackedBook,
  missingCount,
  isAdmin,
  quickScanning,
  activeScanProgress,
  coverVersions,
  activeBook = null,
  activeBookId,
  isPlaying,
  onQuickPlay,
  onQuickScan,
  onOpenAddLibrary,
  selectedIds,
  selectionMode: selectionModeProp,
  selectionBatchActions,
  onToggleSelect,
  onToggleSelectBooks,
  onVisibleBooksChange,
  refreshKey: _refreshKey = 0,
  startupReady = true,
}: HomePageProps) {
  const { t } = useTranslation('library');
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const queryClient = useAppQueryClient();
  const { homeLayout, customSearchLinks, updatePreferences } = usePlayerShallow((s) => ({
    homeLayout: s.homeLayout,
    customSearchLinks: s.customSearchLinks,
    updatePreferences: s.updatePreferences,
  }));
  const { subscribeProgress } = usePlayerActions();
  const audibleRegion = useMemo(() => readStoredAudibleRegion(), []);
  const paths = useMemo(() => libraryPaths(activeLibraryId), [activeLibraryId]);
  const {
    unmonitoredKeys,
    togglingKey: togglingUnmonitorKey,
    toggleUnmonitor,
  } = useUnmonitoredMissingBooks(startupReady);

  const libraryNamesById = useMemo(() => {
    const map: Record<string, string> = {};
    if (libraries) {
      for (const lib of libraries) map[lib.id] = lib.name;
    }
    return map;
  }, [libraries]);

  const timeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);

  const [releasePastDays, setReleasePastDays] = useState<ReleaseWindowDays>(
    () => loadReleaseViewSettings().pastDays
  );
  const [releaseFutureDays, setReleaseFutureDays] = useState<UpcomingReleaseWindowDays>(
    () => loadReleaseViewSettings().futureDays
  );
  const allLibrariesUpNextCatalogRef = useRef<{
    books: BookSummary[];
    series: SeriesSummary[];
  } | null>(null);
  const [seriesShuffleSeed, setSeriesShuffleSeed] = useState<number>(() => createRandomSeed());
  const [cardSizePx, setCardSizePx] = useState<number>(() => readStoredHomeCardSize());
  const [showDeferredSections, setShowDeferredSections] = useState(() =>
    shouldShowDeferredHomeSections(hasCompletedInitialHomeRender, navigationType)
  );

  useEffect(() => {
    if (showDeferredSections) {
      hasCompletedInitialHomeRender = true;
      return;
    }
    let cancelled = false;
    const reveal = () => {
      if (cancelled) return;
      hasCompletedInitialHomeRender = true;
      startTransition(() => {
        setShowDeferredSections(true);
      });
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      const rafId = window.requestAnimationFrame(reveal);
      return () => {
        cancelled = true;
        window.cancelAnimationFrame(rafId);
      };
    }
    const timerId = globalThis.setTimeout(reveal, 0);
    return () => {
      cancelled = true;
      globalThis.clearTimeout(timerId);
    };
  }, [showDeferredSections]);

  useEffect(() => {
    writeStoredHomeCardSize(cardSizePx);
  }, [cardSizePx]);

  const sizeStepIdx = HOME_CARD_SIZE_STEPS.indexOf(
    cardSizePx as (typeof HOME_CARD_SIZE_STEPS)[number]
  );
  const canShrink = sizeStepIdx > 0;
  const canGrow = sizeStepIdx !== -1 && sizeStepIdx < HOME_CARD_SIZE_STEPS.length - 1;
  const compactCards = cardSizePx <= HOME_COMPACT_CARD_THRESHOLD;
  const shelfCardStyle = useMemo(
    () => ({ width: `${cardSizePx}px` }) as CSSProperties,
    [cardSizePx]
  );

  const statsQuery = useAppQuery<UserStatsResponse>({
    queryKey: queryKeys.home.stats(activeLibraryId, timeZone),
    queryFn: async ({ signal }) => {
      const res = await api.getMyStats({ tz: timeZone, libraryId: activeLibraryId! }, signal);
      if (!signal.aborted) {
        writeCachedHomeStats(activeLibraryId!, res);
      }
      return res;
    },
    enabled: Boolean(activeLibraryId) && startupReady,
    initialData: () => readCachedHomeStats(activeLibraryId) ?? undefined,
    initialDataUpdatedAt: 0,
  });
  const stats = activeLibraryId ? (statsQuery.data ?? readCachedHomeStats(activeLibraryId)) : null;
  const statsLoading = Boolean(activeLibraryId) && statsQuery.isFetching && !stats;

  const collectionsQuery = useAppQuery<CollectionSummary[]>({
    queryKey: queryKeys.home.collections(),
    queryFn: async ({ signal }) => {
      const res = await api.getCollections(signal);
      if (!signal.aborted) {
        writeCachedHomeCollections(res.items);
      }
      return res.items;
    },
    enabled: startupReady,
    refetchOnMount: 'always',
    initialData: () => {
      const cached = readCachedHomeCollections();
      return cached.length > 0 ? cached : undefined;
    },
    initialDataUpdatedAt: 0,
  });
  const collections = collectionsQuery.data ?? readCachedHomeCollections();

  const preResolvedLayout = useMemo(
    () => resolveHomeLayout(homeLayout, collections),
    [homeLayout, collections]
  );
  const moreInProgressAllLibsEnabled = useMemo(
    () =>
      preResolvedLayout.some(
        (item) => item.id === 'more_in_progress' && item.allLibraries === true
      ),
    [preResolvedLayout]
  );
  const upNextAllLibsEnabled = useMemo(
    () =>
      preResolvedLayout.some((item) => item.id === 'up_next_series' && item.allLibraries === true),
    [preResolvedLayout]
  );
  const recentlyAddedAllLibsEnabled = useMemo(
    () =>
      preResolvedLayout.some((item) => item.id === 'recently_added' && item.allLibraries === true),
    [preResolvedLayout]
  );

  const allInProgressQuery = useAppQuery<BookSummary[]>({
    queryKey: queryKeys.home.allInProgress(),
    queryFn: async ({ signal }) => {
      const res = await api.listBooks(
        {
          inProgress: true,
          compact: true,
          includeOrgStatus: false,
          limit: 50,
          noCache: true,
        },
        signal
      );
      writeCachedHomeAllInProgress(res.items);
      return res.items;
    },
    enabled: moreInProgressAllLibsEnabled && startupReady,
    initialData: () => readCachedHomeAllInProgress(),
    initialDataUpdatedAt: 0,
  });

  const allUpNextQuery = useAppQuery<UpNextSeriesBook[]>({
    queryKey: queryKeys.home.allUpNext(),
    queryFn: async ({ signal }) => {
      const [booksRes, seriesRes] = await Promise.all([
        api.listAllBooks({ includeOrgStatus: false }, signal),
        api.listSeries(undefined, undefined, signal),
      ]);
      allLibrariesUpNextCatalogRef.current = {
        books: booksRes.items,
        series: seriesRes.items,
      };
      const byId = new Map<string, BookSummary>();
      for (const b of booksRes.items) byId.set(b.id, b);
      const computed = computeUpNextInSeries(seriesRes.items, byId);
      writeCachedHomeAllUpNext(computed);
      return computed;
    },
    enabled: upNextAllLibsEnabled && startupReady,
    initialData: () => readCachedHomeAllUpNext(),
    initialDataUpdatedAt: 0,
  });

  const allRecentlyAddedQuery = useAppQuery<BookSummary[]>({
    queryKey: queryKeys.home.allRecentlyAdded(),
    queryFn: async ({ signal }) => {
      const res = await api.listBooks(
        {
          sort: 'recent',
          compact: true,
          includeOrgStatus: false,
          limit: 24,
          noCache: true,
        },
        signal
      );
      writeCachedHomeAllRecentlyAdded(res.items);
      return res.items;
    },
    enabled: recentlyAddedAllLibsEnabled && startupReady,
    initialData: () => readCachedHomeAllRecentlyAdded(),
    initialDataUpdatedAt: 0,
  });

  const allLibrariesInProgressBooks = allInProgressQuery.data;
  const allLibrariesUpNext = allUpNextQuery.data;
  const allLibrariesRecentlyAdded = allRecentlyAddedQuery.data;

  const {
    resolvedLayout,
    heroVisible,
    moreInProgressAllLibraries,
    upNextAllLibraries,
    recentlyAddedAllLibraries,
    recentlyReleasedVisible,
    recentlyReleasedAllLibraries,
    upcomingReleasesVisible,
    upcomingReleasesAllLibraries,
    collectionsById,
    pinnedCollectionBooksMap,
    heroBook,
    otherContinueListening,
    inProgressCount,
    unreadBooks,
    finishedCount,
    totalLibraryDurationSec,
    enrichedHomeSeries,
    upNextInSeries,
    upNextTotalCount,
    recentlyAdded,
    shortListens,
    recentlyFinished,
    homeVisibleBooks,
    surpriseMePool,
  } = useHomeShelfData({
    books,
    seriesList,
    collections,
    homeLayout,
    activeBook,
    isPlaying,
    seriesShuffleSeed,
    allLibrariesInProgressBooks,
    allLibrariesUpNext,
    allLibrariesRecentlyAdded,
  });

  const ownedSeriesCount = useMemo(
    () => seriesList.filter((s) => s.bookCount > 0).length,
    [seriesList]
  );

  const ambientCover = useMemo(() => {
    const sourceBook = heroBook?.coverUrl
      ? heroBook
      : (recentlyAdded.find((b) => Boolean(b.coverUrl)) ?? null);
    if (!sourceBook?.coverUrl) return { src: null, palette: null };
    return {
      src: buildCoverUrl(sourceBook.coverUrl, {
        version: coverVersions[sourceBook.id] ?? 0,
        size: 'thumb',
      }),
      palette: sourceBook.coverPalette ?? null,
    };
  }, [heroBook, recentlyAdded, coverVersions]);
  usePageAmbientCover(ambientCover.src, ambientCover.palette);

  useEffect(() => {
    if (!moreInProgressAllLibraries) return;
    return subscribeProgress((updated) => {
      queryClient.setQueryData<BookSummary[]>(queryKeys.home.allInProgress(), (prev) =>
        prev ? prev.map((b) => (b.id === updated.bookId ? { ...b, progress: updated } : b)) : prev
      );
    });
  }, [moreInProgressAllLibraries, queryClient, subscribeProgress]);

  useEffect(() => {
    if (!upNextAllLibraries) return;
    return subscribeProgress((updated) => {
      const catalog = allLibrariesUpNextCatalogRef.current;
      if (!catalog) return;
      const nextBooks = catalog.books.map((b) =>
        b.id === updated.bookId ? { ...b, progress: updated } : b
      );
      allLibrariesUpNextCatalogRef.current = { ...catalog, books: nextBooks };
      const byId = new Map<string, BookSummary>();
      for (const b of nextBooks) byId.set(b.id, b);
      const computed = computeUpNextInSeries(catalog.series, byId);
      queryClient.setQueryData(queryKeys.home.allUpNext(), computed);
      writeCachedHomeAllUpNext(computed);
    });
  }, [queryClient, subscribeProgress, upNextAllLibraries]);

  const { refetch: refetchAllInProgress } = allInProgressQuery;
  const { refetch: refetchAllUpNext } = allUpNextQuery;

  const prevActiveBookIdRef = useRef(activeBookId);
  useEffect(() => {
    if (prevActiveBookIdRef.current === activeBookId) return;
    prevActiveBookIdRef.current = activeBookId;
    if (!startupReady) return;
    if (moreInProgressAllLibraries) void refetchAllInProgress();
    if (upNextAllLibraries) void refetchAllUpNext();
  }, [
    activeBookId,
    moreInProgressAllLibraries,
    refetchAllInProgress,
    refetchAllUpNext,
    startupReady,
    upNextAllLibraries,
  ]);

  useEffect(() => {
    const syncReleaseWindowSetting = () => {
      const settings = loadReleaseViewSettings();
      setReleasePastDays(settings.pastDays);
      setReleaseFutureDays(settings.futureDays);
    };
    window.addEventListener('focus', syncReleaseWindowSetting);
    window.addEventListener('storage', syncReleaseWindowSetting);
    return () => {
      window.removeEventListener('focus', syncReleaseWindowSetting);
      window.removeEventListener('storage', syncReleaseWindowSetting);
    };
  }, []);

  const needsCurrentLibraryReleases =
    (recentlyReleasedVisible && !recentlyReleasedAllLibraries) ||
    (upcomingReleasesVisible && !upcomingReleasesAllLibraries);
  const needsAllLibrariesReleases =
    (recentlyReleasedVisible && recentlyReleasedAllLibraries) ||
    (upcomingReleasesVisible && upcomingReleasesAllLibraries);

  const allReleaseWindowQuery = useAppQuery<ReleaseWindowApiResponse>({
    queryKey: queryKeys.home.releaseWindow(null, releasePastDays, releaseFutureDays),
    queryFn: async ({ signal }) => {
      const res = await api.getReleaseWindow(
        { pastDays: releasePastDays, futureDays: releaseFutureDays },
        signal
      );
      if (!signal.aborted) {
        writeCachedHomeAllReleaseWindow(releasePastDays, releaseFutureDays, res);
      }
      return res;
    },
    enabled: needsAllLibrariesReleases && startupReady,
    initialData: () =>
      readCachedHomeAllReleaseWindow(releasePastDays, releaseFutureDays) ?? undefined,
    initialDataUpdatedAt: 0,
  });
  const allLibrariesReleaseWindow =
    allReleaseWindowQuery.data ??
    readCachedHomeAllReleaseWindow(releasePastDays, releaseFutureDays);

  const currentLibraryReleaseEntries = useMemo(() => {
    if (!needsCurrentLibraryReleases) {
      return { recent: [] as ReleaseEntry[], upcoming: [] as ReleaseEntry[] };
    }
    const seriesMissing = buildSeriesReleaseInputsFromSeriesList(seriesList, {
      libraryId: activeLibraryId,
      audibleRegion,
      customSearchLinks,
    });
    return buildReleaseWindowEntries({
      books,
      seriesMissing,
      trackedBooks,
      customSearchLinks,
      libraryId: activeLibraryId,
      pastDays: releasePastDays,
      futureDays: releaseFutureDays,
      sourceFilter: 'all',
      includeUnmonitored: false,
      unmonitoredKeys,
    });
  }, [
    needsCurrentLibraryReleases,
    seriesList,
    trackedBooks,
    activeLibraryId,
    audibleRegion,
    customSearchLinks,
    books,
    releasePastDays,
    releaseFutureDays,
    unmonitoredKeys,
  ]);

  const allLibrariesReleaseEntries = useMemo(() => {
    if (!needsAllLibrariesReleases || !allLibrariesReleaseWindow) {
      return { recent: [] as ReleaseEntry[], upcoming: [] as ReleaseEntry[] };
    }
    const { seriesMissing } = buildAllLibrariesReleaseInputs(allLibrariesReleaseWindow, {
      libraryId: activeLibraryId,
      audibleRegion,
      customSearchLinks,
    });
    return buildReleaseWindowEntries({
      books: allLibrariesReleaseWindow.books,
      seriesMissing,
      trackedBooks: allLibrariesReleaseWindow.trackedBooks ?? [],
      customSearchLinks,
      libraryId: activeLibraryId,
      pastDays: releasePastDays,
      futureDays: releaseFutureDays,
      sourceFilter: 'all',
      includeUnmonitored: false,
      unmonitoredKeys,
      libraryNamesById: allLibrariesReleaseWindow.libraryNames,
    });
  }, [
    needsAllLibrariesReleases,
    allLibrariesReleaseWindow,
    activeLibraryId,
    audibleRegion,
    customSearchLinks,
    releasePastDays,
    releaseFutureDays,
    unmonitoredKeys,
  ]);

  const recentlyReleased = useMemo(() => {
    if (!recentlyReleasedVisible) return [];
    return recentlyReleasedAllLibraries
      ? allLibrariesReleaseEntries.recent
      : currentLibraryReleaseEntries.recent;
  }, [
    recentlyReleasedVisible,
    recentlyReleasedAllLibraries,
    allLibrariesReleaseEntries,
    currentLibraryReleaseEntries,
  ]);

  const upcomingReleases = useMemo(() => {
    if (!upcomingReleasesVisible) return [];
    return upcomingReleasesAllLibraries
      ? allLibrariesReleaseEntries.upcoming
      : currentLibraryReleaseEntries.upcoming;
  }, [
    upcomingReleasesVisible,
    upcomingReleasesAllLibraries,
    allLibrariesReleaseEntries,
    currentLibraryReleaseEntries,
  ]);

  const allHomeVisibleBooks = useMemo(() => {
    if (recentlyReleased.length === 0 && upcomingReleases.length === 0) return homeVisibleBooks;
    const seen = new Set(homeVisibleBooks.map((b) => b.id));
    const extras: BookSummary[] = [];
    for (const entry of [...recentlyReleased, ...upcomingReleases]) {
      if (entry.kind === 'owned' && !seen.has(entry.book.id)) {
        seen.add(entry.book.id);
        extras.push(entry.book);
      }
    }
    return extras.length > 0 ? [...homeVisibleBooks, ...extras] : homeVisibleBooks;
  }, [homeVisibleBooks, recentlyReleased, upcomingReleases]);

  useEffect(() => {
    onVisibleBooksChange(allHomeVisibleBooks);
  }, [allHomeVisibleBooks, onVisibleBooksChange]);

  useEffect(() => {
    return () => onVisibleBooksChange([]);
  }, [onVisibleBooksChange]);

  const homeVisibleBooksRef = useRef(allHomeVisibleBooks);
  homeVisibleBooksRef.current = allHomeVisibleBooks;

  const handleBookCardToggleSelect = useCallback(
    (e: MouseEvent, book: BookSummary) => {
      onToggleSelect(book, homeVisibleBooksRef.current, e.shiftKey);
    },
    [onToggleSelect]
  );

  const handleHeroToggleSelect = useCallback(
    (book: BookSummary, shiftKey: boolean) => {
      onToggleSelect(book, homeVisibleBooksRef.current, shiftKey);
    },
    [onToggleSelect]
  );

  const homeSeriesByIdRef = useRef<Map<string, EnrichedHomeSeries>>(new Map());
  homeSeriesByIdRef.current = useMemo(() => {
    const map = new Map<string, EnrichedHomeSeries>();
    for (const entry of enrichedHomeSeries) map.set(entry.series.id, entry);
    return map;
  }, [enrichedHomeSeries]);

  const handleSeriesToggleSelect = useCallback(
    (series: SeriesSummary) => {
      const entry = homeSeriesByIdRef.current.get(series.id);
      if (entry && entry.fullBooks.length > 0) {
        onToggleSelectBooks(entry.fullBooks);
      }
    },
    [onToggleSelectBooks]
  );

  const handleSurpriseMe = () => {
    if (surpriseMePool.length === 0) return;
    const picked = surpriseMePool[Math.floor(Math.random() * surpriseMePool.length)]!;
    void navigate(`/books/${picked.id}`);
  };

  const selectionMode = selectionModeProp ?? selectedIds.size > 0;

  if (!activeLibrary) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-20 text-center">
        <Headphones className="mb-3 h-10 w-10 text-stone-600" />
        <h2 className="text-lg font-semibold text-stone-200">No libraries configured</h2>
        <p className="mt-1 max-w-md text-sm text-stone-400">
          Create a library and point it to your audiobook folders to get started.
        </p>
        {isAdmin && (
          <button
            type="button"
            onClick={onOpenAddLibrary}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-stone-950 transition hover:bg-amber-400"
          >
            <Plus className="h-4 w-4" />
            Add Library
          </button>
        )}
      </div>
    );
  }

  if (books.length === 0) {
    if (quickScanning) {
      return (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-amber-500/30 bg-stone-900/40 px-6 py-20 text-center">
          <Loader2 className="mb-3 h-10 w-10 animate-spin text-amber-400" />
          <h2 className="text-lg font-semibold text-stone-100">Scanning "{activeLibrary.name}"…</h2>
          <p className="mt-1 max-w-md text-sm text-stone-400">
            {activeScanProgress && activeScanProgress.totalBooks > 0
              ? `Indexed ${activeScanProgress.processedBooks} of ${activeScanProgress.totalBooks} books — audiobooks will appear here as they are processed.`
              : 'Discovering audiobooks and reading metadata — books will appear here as soon as they are scanned.'}
          </p>
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-20 text-center">
        <Headphones className="mb-3 h-10 w-10 text-stone-600" />
        <h2 className="text-lg font-semibold text-stone-200">"{activeLibrary.name}" is empty</h2>
        <p className="mt-1 max-w-md text-sm text-stone-400">
          Add audiobooks to {activeLibrary.folders.map((f) => f.fullPath).join(', ')} and run a scan
          to populate this library.
        </p>
        {isAdmin && (
          <button
            type="button"
            disabled={quickScanning}
            onClick={onQuickScan}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-stone-950 transition hover:bg-amber-400"
          >
            <RefreshCw className={`h-4 w-4 ${quickScanning ? 'animate-spin' : ''}`} />
            Scan Library Now
          </button>
        )}
      </div>
    );
  }

  const getBookLibraryLabel = (book: BookSummary, showLibrary: boolean): string | undefined =>
    showLibrary && book.libraryId ? libraryNamesById[book.libraryId] : undefined;

  const renderReleaseEntryCard = (entry: ReleaseEntry, index: number, showLibrary: boolean) => {
    const libraryLabel = showLibrary
      ? entry.libraryNames.length > 0
        ? entry.libraryNames.join(', ')
        : entry.kind === 'owned'
          ? getBookLibraryLabel(entry.book, showLibrary)
          : undefined
      : undefined;
    if (entry.kind === 'owned') {
      const b = entry.book;
      return (
        <div key={entry.key} data-shelf-item className="shrink-0" style={shelfCardStyle}>
          <BookCard
            book={b}
            coverVersion={coverVersions[b.id] ?? 0}
            metaLine={formatPublishedDate(b.publishedDate, b.publishedYear)}
            libraryLabel={libraryLabel}
            compact={compactCards}
            selectionMode={selectionMode}
            isSelected={selectedIds.has(b.id)}
            onToggleSelect={handleBookCardToggleSelect}
            priority={index < 6}
          />
        </div>
      );
    }
    const unmonitorKey = getMissingBookUnmonitorKey(entry.missing, entry.seriesId);
    return (
      <div key={entry.key} data-shelf-item className="shrink-0" style={shelfCardStyle}>
        <MissingSeriesBookCard
          item={entry.missing}
          bookHref={entry.trackedBookId ? `/tracked-books/${entry.trackedBookId}` : undefined}
          seriesId={entry.seriesId}
          seriesName={entry.seriesName ?? undefined}
          seriesHref={entry.seriesHref ?? undefined}
          libraryLabel={libraryLabel}
          trackedBookId={entry.trackedBookId ?? null}
          onRemoveTrackedBook={
            isAdmin && onRemoveTrackedBook && entry.trackedBookId
              ? (id) => void onRemoveTrackedBook(id)
              : undefined
          }
          onToggleUnmonitor={
            isAdmin && !entry.trackedBookId
              ? () =>
                  void toggleUnmonitor(entry.missing, {
                    seriesId: entry.seriesId,
                    seriesName: entry.seriesName,
                  })
              : undefined
          }
          togglingUnmonitor={togglingUnmonitorKey === unmonitorKey}
        />
      </div>
    );
  };

  const sectionRenderers: Record<string, () => ReactNode> = {
    hero: () => (
      <HomeHeroSection
        activeLibrary={activeLibrary}
        heroBook={heroBook}
        booksCount={books.length}
        unreadCount={unreadBooks.length}
        finishedCount={finishedCount}
        totalLibraryDurationSec={totalLibraryDurationSec}
        coverVersion={heroBook ? (coverVersions[heroBook.id] ?? 0) : 0}
        activeBookId={activeBookId}
        isPlaying={isPlaying}
        paths={paths}
        selectionMode={selectionMode}
        isSelected={heroBook ? selectedIds.has(heroBook.id) : false}
        onToggleSelectHero={handleHeroToggleSelect}
        onQuickPlay={onQuickPlay}
        onSurpriseMe={handleSurpriseMe}
      />
    ),
    listening_pulse: () => <ListeningPulseCard stats={stats} statsLoading={statsLoading} />,
    more_in_progress: () =>
      otherContinueListening.length > 0 ? (
        <HorizontalShelf
          title={heroVisible ? 'More In Progress' : 'In Progress'}
          heading={
            moreInProgressAllLibraries ? (
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate text-sm font-semibold uppercase tracking-wider text-stone-300">
                  {heroVisible ? 'More In Progress' : 'In Progress'}
                </h2>
                <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                  All libraries
                </span>
              </div>
            ) : undefined
          }
          itemCount={otherContinueListening.length}
          layoutKey={cardSizePx}
          action={
            <Link
              to={`${paths.books}?filter=in_progress`}
              className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
            >
              View all ({inProgressCount})
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          {otherContinueListening.map((book, index) => (
            <div key={book.id} data-shelf-item className="shrink-0" style={shelfCardStyle}>
              <BookCard
                book={book}
                coverVersion={coverVersions[book.id] ?? 0}
                metaLine={formatInProgressMeta(book)}
                libraryLabel={getBookLibraryLabel(book, moreInProgressAllLibraries)}
                compact={compactCards}
                selectionMode={selectionMode}
                isSelected={selectedIds.has(book.id)}
                onToggleSelect={handleBookCardToggleSelect}
                priority={index < 6}
              />
            </div>
          ))}
        </HorizontalShelf>
      ) : null,

    up_next_series: () =>
      upNextInSeries.length > 0 ? (
        <HorizontalShelf
          title={t('home.upNextInSeries')}
          heading={
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-amber-400" />
              <h2 className="truncate text-sm font-semibold uppercase tracking-wider text-stone-300">
                <span className="sm:hidden">{t('home.upNext')}</span>
                <span className="hidden sm:inline">{t('home.upNextInSeries')}</span>
              </h2>
              {upNextAllLibraries && (
                <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                  {t('home.allLibraries')}
                </span>
              )}
            </div>
          }
          itemCount={upNextInSeries.length}
          layoutKey={cardSizePx}
          action={
            <Link
              to={`${paths.books}?filter=up_next`}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-amber-400 hover:text-amber-300"
            >
              {t('home.viewAllCount', { count: upNextTotalCount })}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          {upNextInSeries.map((item, index) => (
            <div key={item.book.id} data-shelf-item className="shrink-0" style={shelfCardStyle}>
              <BookCard
                book={item.book}
                coverVersion={coverVersions[item.book.id] ?? 0}
                sequenceBadge={item.sequence}
                metaLine={t('home.nextInSeries', { series: item.seriesName })}
                libraryLabel={getBookLibraryLabel(item.book, upNextAllLibraries)}
                compact={compactCards}
                selectionMode={selectionMode}
                isSelected={selectedIds.has(item.book.id)}
                onToggleSelect={handleBookCardToggleSelect}
                priority={index < 6}
              />
            </div>
          ))}
        </HorizontalShelf>
      ) : null,

    recently_added: () => (
      <HorizontalShelf
        title={t('home.recentlyAdded')}
        heading={
          recentlyAddedAllLibraries ? (
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-sm font-semibold uppercase tracking-wider text-stone-300">
                {t('home.recentlyAdded')}
              </h2>
              <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                {t('home.allLibraries')}
              </span>
            </div>
          ) : undefined
        }
        itemCount={recentlyAdded.length}
        layoutKey={cardSizePx}
        action={
          <Link
            to={`${paths.books}?filter=all&sort=recent`}
            className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
          >
            {recentlyAddedAllLibraries
              ? t('home.fullLibrary')
              : t('home.fullLibraryCount', { count: books.length })}
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        }
      >
        {recentlyAdded.map((book, index) => (
          <div key={book.id} data-shelf-item className="shrink-0" style={shelfCardStyle}>
            <BookCard
              book={book}
              coverVersion={coverVersions[book.id] ?? 0}
              metaLine={formatRecentlyAddedMeta(book)}
              libraryLabel={getBookLibraryLabel(book, recentlyAddedAllLibraries)}
              compact={compactCards}
              selectionMode={selectionMode}
              isSelected={selectedIds.has(book.id)}
              onToggleSelect={handleBookCardToggleSelect}
              priority={index < 6}
            />
          </div>
        ))}
      </HorizontalShelf>
    ),

    recently_released: () =>
      recentlyReleased.length > 0 ? (
        <HorizontalShelf
          title="Recently Released"
          heading={
            <div className="flex min-w-0 items-center gap-2">
              <CalendarCheck2 className="h-4 w-4 shrink-0 text-amber-400" />
              <h2 className="truncate text-sm font-semibold uppercase tracking-wider text-stone-300">
                Recently Released
              </h2>
              <span className="shrink-0 rounded-full border border-stone-700/80 bg-stone-900/70 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                Last {releasePastDays}d
              </span>
              {recentlyReleasedAllLibraries && (
                <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                  All libraries
                </span>
              )}
            </div>
          }
          itemCount={Math.min(recentlyReleased.length, MAX_RELEASE_SHELF_ITEMS)}
          layoutKey={cardSizePx}
          action={
            <Link
              to={paths.seriesWithParams({
                issue: 'recent_upcoming',
              })}
              onClick={() => saveReleaseViewSettings({ activeTab: 'recent' })}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-amber-400 hover:text-amber-300"
            >
              View all ({recentlyReleased.length})
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          {recentlyReleased
            .slice(0, MAX_RELEASE_SHELF_ITEMS)
            .map((entry, index) =>
              renderReleaseEntryCard(entry, index, recentlyReleasedAllLibraries)
            )}
        </HorizontalShelf>
      ) : null,

    upcoming_releases: () =>
      upcomingReleases.length > 0 ? (
        <HorizontalShelf
          title="Upcoming Releases"
          heading={
            <div className="flex min-w-0 items-center gap-2">
              <CalendarClock className="h-4 w-4 shrink-0 theme-accent-2-text" />
              <h2 className="truncate text-sm font-semibold uppercase tracking-wider text-stone-300">
                Upcoming Releases
              </h2>
              {releaseFutureDays !== 'all' && (
                <span className="shrink-0 rounded-full border border-stone-700/80 bg-stone-900/70 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                  Next {releaseFutureDays}d
                </span>
              )}
              {upcomingReleasesAllLibraries && (
                <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                  All libraries
                </span>
              )}
            </div>
          }
          itemCount={Math.min(upcomingReleases.length, MAX_RELEASE_SHELF_ITEMS)}
          layoutKey={cardSizePx}
          action={
            <Link
              to={paths.seriesWithParams({
                issue: 'recent_upcoming',
              })}
              onClick={() => saveReleaseViewSettings({ activeTab: 'upcoming' })}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-amber-400 hover:text-amber-300"
            >
              View all ({upcomingReleases.length})
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          {upcomingReleases
            .slice(0, MAX_RELEASE_SHELF_ITEMS)
            .map((entry, index) =>
              renderReleaseEntryCard(entry, index, upcomingReleasesAllLibraries)
            )}
        </HorizontalShelf>
      ) : null,

    series: () =>
      enrichedHomeSeries.length > 0 ? (
        <HorizontalShelf
          title="Series"
          itemCount={enrichedHomeSeries.length}
          layoutKey={cardSizePx}
          action={
            <div className="flex items-center gap-3">
              {ownedSeriesCount > 1 && (
                <button
                  type="button"
                  onClick={() => setSeriesShuffleSeed(createRandomSeed())}
                  aria-label="Shuffle series"
                  title="Shuffle series"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-stone-400 transition hover:bg-stone-800/80 hover:text-amber-300"
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Shuffle</span>
                </button>
              )}
              <Link
                to={paths.seriesWithParams({ groupSeries: 'true' })}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
              >
                View all ({ownedSeriesCount})
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          }
        >
          {enrichedHomeSeries.map((entry) => {
            const allSelected =
              entry.fullBooks.length > 0 && entry.fullBooks.every((b) => selectedIds.has(b.id));
            const someSelected = !allSelected && entry.fullBooks.some((b) => selectedIds.has(b.id));

            return (
              <div
                key={entry.series.id}
                data-shelf-item
                className="shrink-0"
                style={shelfCardStyle}
              >
                <SeriesCard
                  series={entry.series}
                  libraryId={activeLibraryId}
                  coverVersions={coverVersions}
                  compact={compactCards}
                  authorLabel={entry.authorLabel}
                  completedCount={entry.completedCount}
                  inProgressCount={entry.inProgressCount}
                  progressPct={entry.progressPct}
                  totalDurationSec={entry.totalDurationSec}
                  selectionMode={selectionMode}
                  allSelected={allSelected}
                  someSelected={someSelected}
                  onToggleSelect={entry.fullBooks.length > 0 ? handleSeriesToggleSelect : undefined}
                />
              </div>
            );
          })}
        </HorizontalShelf>
      ) : null,

    short_listens: () =>
      shortListens.length >= 2 ? (
        <HorizontalShelf
          title="Short Listens"
          itemCount={shortListens.length}
          layoutKey={cardSizePx}
          action={
            <Link
              to={`${paths.books}?filter=unread&sort=duration&dir=asc`}
              className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
            >
              Browse unread
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          {shortListens.map((book) => (
            <div key={book.id} data-shelf-item className="shrink-0" style={shelfCardStyle}>
              <BookCard
                book={book}
                coverVersion={coverVersions[book.id] ?? 0}
                metaLine={formatDuration(book.durationSec)}
                compact={compactCards}
                selectionMode={selectionMode}
                isSelected={selectedIds.has(book.id)}
                onToggleSelect={handleBookCardToggleSelect}
              />
            </div>
          ))}
        </HorizontalShelf>
      ) : null,

    recently_finished: () =>
      recentlyFinished.length > 0 ? (
        <HorizontalShelf
          title="Recently Finished"
          itemCount={recentlyFinished.length}
          layoutKey={cardSizePx}
          action={
            <Link
              to={`${paths.books}?filter=finished`}
              className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
            >
              View all ({finishedCount})
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          {recentlyFinished.map((book) => (
            <div key={book.id} data-shelf-item className="shrink-0" style={shelfCardStyle}>
              <BookCard
                book={book}
                coverVersion={coverVersions[book.id] ?? 0}
                metaLine={formatFinishedMeta(book)}
                compact={compactCards}
                selectionMode={selectionMode}
                isSelected={selectedIds.has(book.id)}
                onToggleSelect={handleBookCardToggleSelect}
              />
            </div>
          ))}
        </HorizontalShelf>
      ) : null,
  };

  const renderPinnedCollectionShelf = (colId: string): ReactNode => {
    const col = collectionsById.get(colId);
    const colBooks = pinnedCollectionBooksMap.get(colId);
    if (!col || !colBooks || colBooks.length === 0) return null;
    return (
      <HorizontalShelf
        title={col.name}
        itemCount={colBooks.length}
        layoutKey={cardSizePx}
        action={
          <Link
            to={`/collections/${col.id}`}
            className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
          >
            View all ({col.bookCount})
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        }
      >
        {colBooks.map((book) => (
          <div key={book.id} data-shelf-item className="shrink-0" style={shelfCardStyle}>
            <BookCard
              book={book}
              coverVersion={coverVersions[book.id] ?? 0}
              metaLine={book.durationSec > 0 ? formatDuration(book.durationSec) : null}
              compact={compactCards}
              selectionMode={selectionMode}
              isSelected={selectedIds.has(book.id)}
              onToggleSelect={handleBookCardToggleSelect}
            />
          </div>
        ))}
      </HorizontalShelf>
    );
  };

  const visibleSections = resolvedLayout.filter((item) => item.visible);
  const renderedBlocks: ReactNode[] = [];

  for (let i = 0; i < visibleSections.length; i += 1) {
    if (!showDeferredSections && renderedBlocks.length >= INITIAL_VISIBLE_HOME_BLOCKS) {
      break;
    }
    const current = visibleSections[i]!;
    const next = visibleSections[i + 1];

    // Pair Hero + Listening Pulse side-by-side when adjacent
    if (
      (current.id === 'hero' && next?.id === 'listening_pulse') ||
      (current.id === 'listening_pulse' && next?.id === 'hero')
    ) {
      const firstIsHero = current.id === 'hero';
      renderedBlocks.push(
        <div
          key={`${current.id}+${next.id}`}
          className={`grid max-w-5xl grid-cols-1 gap-5 ${
            firstIsHero
              ? 'xl:grid-cols-[minmax(0,1fr)_316px]'
              : 'xl:grid-cols-[316px_minmax(0,1fr)]'
          }`}
        >
          {sectionRenderers[current.id]?.()}
          {sectionRenderers[next.id]?.()}
        </div>
      );
      i += 1;
      continue;
    }

    const colId = parseCollectionSectionId(current.id);
    const node = colId ? renderPinnedCollectionShelf(colId) : sectionRenderers[current.id]?.();
    if (node) {
      renderedBlocks.push(
        <div key={current.id} className={current.id === 'hero' ? 'max-w-3xl' : undefined}>
          {node}
        </div>
      );
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader
        singleRow
        controlsClassName="flex shrink-0 items-center gap-1.5 sm:gap-2"
        left={<h1 className="truncate text-lg font-bold text-stone-100">{t('home.title')}</h1>}
        controls={
          <>
            <CardSizeStepper
              value={cardSizePx}
              canShrink={canShrink}
              canGrow={canGrow}
              onShrink={() => setCardSizePx((prev) => stepHomeCardSize(prev, -1))}
              onGrow={() => setCardSizePx((prev) => stepHomeCardSize(prev, 1))}
              itemLabel="book"
            />
            <CustomizeHomeButton
              savedLayout={homeLayout}
              collections={collections}
              onSaveLayout={(nextLayout) => updatePreferences({ homeLayout: nextLayout })}
            />
            {selectionBatchActions && selectionBatchActions.selectedCount > 0 && (
              <SelectionManageMenu actions={selectionBatchActions} size="sm" />
            )}
          </>
        }
      />

      {/* Admin Missing Files Callout */}
      {isAdmin && missingCount > 0 && (
        <Link
          to={paths.issues}
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-950/35 px-4 py-2.5 text-xs transition hover:border-rose-500/50 hover:bg-rose-950/50"
        >
          <div className="flex items-center gap-2.5 text-rose-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>
              <strong className="font-semibold text-rose-100">{missingCount}</strong> missing{' '}
              {missingCount === 1 ? 'item' : 'items'} detected in "{activeLibrary.name}".
            </span>
          </div>
          <span className="inline-flex items-center gap-1 font-semibold text-rose-300">
            Review issues
            <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </Link>
      )}

      {visibleSections.length > 0 ? (
        renderedBlocks
      ) : (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-16 text-center">
          <SlidersHorizontal className="mb-3 h-8 w-8 text-stone-600" />
          <h2 className="text-base font-semibold text-stone-200">All Home sections are hidden</h2>
          <p className="mt-1 max-w-sm text-xs text-stone-400">
            Use Customize Home to show built-in categories or pin collections.
          </p>
          <CustomizeHomeButton
            variant="button"
            savedLayout={homeLayout}
            collections={collections}
            onSaveLayout={(nextLayout) => updatePreferences({ homeLayout: nextLayout })}
          />
        </div>
      )}
    </div>
  );
}
