import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Headphones,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  type SelectionBatchActions,
  SelectionManageMenu,
} from '../components/batch/SelectionManageMenu';
import { CustomizeHomeModal } from '../components/home/CustomizeHomeModal';
import {
  BookCard,
  getBookSeriesSequence,
  SeriesSequenceBadge,
} from '../components/library/BookCard';
import { BookCover, buildCoverUrl } from '../components/library/BookCover';
import { MissingSeriesBookCard } from '../components/library/MissingSeriesBookCard';
import { SeriesCard } from '../components/library/SeriesCard';
import { CardSizeStepper } from '../components/ui/CardSizeStepper';
import { HorizontalShelf } from '../components/ui/HorizontalShelf';
import { StickyToolbar } from '../components/ui/StickyToolbar';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadsContext';
import { usePlayer } from '../context/PlayerContext';
import { api } from '../lib/api';
import { prefetchBookDetail } from '../lib/book-prefetch';
import { formatDuration, formatRelativeTime } from '../lib/format';
import { readCachedHomeStats, writeCachedHomeStats } from '../lib/home-cache';
import {
  HOME_CARD_SIZE_STEPS,
  HOME_COMPACT_CARD_THRESHOLD,
  readStoredHomeCardSize,
  stepHomeCardSize,
  writeStoredHomeCardSize,
} from '../lib/home-card-size';
import { getHomeSurpriseMePool, resolveHomeHero } from '../lib/home-hero';
import { parseCollectionSectionId, resolveHomeLayout } from '../lib/home-layout';
import { createRandomSeed, selectRandomHomeSeries } from '../lib/home-series';
import { LibraryIcon } from '../lib/library-icons';
import { libraryPaths } from '../lib/library-routes';
import { canUserDownload } from '../lib/permissions';
import {
  getBookOverallPositionSec,
  getBookProgressMetrics,
  isBookFinished,
  isBookInProgress,
  isBookUnread,
} from '../lib/progress';
import { collectUpcomingSeriesReleases, getMissingBookUnmonitorKey } from '../lib/series-missing';
import { getBookLastPlayedKey } from '../lib/sort';
import { useAdaptiveRowLabel } from '../lib/useAdaptiveRowLabel';
import { useLongPress } from '../lib/useLongPress';
import { useUnmonitoredMissingBooks } from '../lib/useUnmonitoredMissingBooks';
import type {
  BookSummary,
  CollectionSummary,
  LibrarySummary,
  ScanProgress,
  SeriesSummary,
  UserStatsResponse,
} from '../types/api';

const SHORT_LISTEN_MAX_SEC = 8 * 3600;

interface HomePageProps {
  activeLibrary: LibrarySummary | null;
  activeLibraryId: string | null;
  books: BookSummary[];
  seriesList: SeriesSummary[];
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

interface EnrichedHomeSeries {
  series: SeriesSummary;
  fullBooks: BookSummary[];
  completedCount: number;
  inProgressCount: number;
  progressPct: number;
  totalDurationSec: number;
  authorLabel: string | null;
  nextPlayBook: BookSummary | null;
  lastPlayedAt: string | null;
  maxCreatedAt: string;
  isComplete: boolean;
  isInProgress: boolean;
}

interface UpNextSeriesBook {
  book: BookSummary;
  seriesId: string;
  seriesName: string;
  sequence: string | null;
  sortKey: string;
}

function formatInProgressMeta(book: BookSummary): string {
  const { durationSec, posSec, pct, remainingSec } = getBookProgressMetrics(book);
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

function getShortDayLetter(dateStr: string, fallbackLabel: string): string {
  const parsed = Date.parse(`${dateStr}T12:00:00Z`);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toLocaleDateString(undefined, { weekday: 'narrow', timeZone: 'UTC' });
  }
  return fallbackLabel.slice(0, 1);
}

function HeroBackdrop({
  title,
  coverUrl,
  coverVersion,
  isSelected,
}: {
  title: string;
  coverUrl: string | null;
  coverVersion: number;
  isSelected: boolean;
}) {
  const src = buildCoverUrl(coverUrl, { version: coverVersion, size: 'thumb' });
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!src) return;
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) {
      setLoadedSrc(src);
    }
  }, [src]);

  const imgFailed = Boolean(src && failedSrc === src);
  const isReady = Boolean(src && loadedSrc === src);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 isolate overflow-hidden select-none"
    >
      {src && !imgFailed ? (
        <img
          ref={imgRef}
          src={src}
          alt=""
          aria-hidden="true"
          loading="eager"
          decoding="async"
          fetchPriority="low"
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
          className={`absolute inset-0 z-0 h-full w-full scale-125 object-fill blur-2xl saturate-125 transition-opacity duration-300 motion-reduce:transition-none ${
            isReady ? 'opacity-30' : 'opacity-0'
          }`}
        />
      ) : (
        <BookCover
          title={title}
          coverUrl={null}
          decorative
          className="absolute inset-0 z-0 scale-125 opacity-30 blur-2xl saturate-125"
        />
      )}
      <div className="absolute inset-0 z-10 transform-gpu bg-gradient-to-r from-stone-950/90 via-stone-950/80 to-stone-950/92" />
      {isSelected && <div className="absolute inset-0 z-10 bg-amber-500/[0.06]" />}
    </div>
  );
}

export function HomePage({
  activeLibrary,
  activeLibraryId,
  books,
  seriesList,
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
  refreshKey = 0,
  startupReady = true,
}: HomePageProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { homeLayout, updatePreferences } = usePlayer();
  const canDownload = canUserDownload(user);
  const downloads = useDownloads();
  const paths = useMemo(() => libraryPaths(activeLibraryId), [activeLibraryId]);
  const {
    unmonitoredKeys,
    togglingKey: togglingUnmonitorKey,
    toggleUnmonitor,
  } = useUnmonitoredMissingBooks(startupReady);

  const upcomingReleases = useMemo(
    () =>
      collectUpcomingSeriesReleases(seriesList, undefined, {
        unmonitoredKeys,
      }),
    [seriesList, unmonitoredKeys]
  );

  const timeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);

  const [stats, setStats] = useState<UserStatsResponse | null>(() =>
    readCachedHomeStats(activeLibraryId)
  );
  const [statsLoading, setStatsLoading] = useState(false);
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const headerRowRef = useRef<HTMLDivElement | null>(null);
  const headerLeftRef = useRef<HTMLDivElement | null>(null);
  const headerTitleRef = useRef<HTMLHeadingElement | null>(null);
  const headerControlsRef = useRef<HTMLDivElement | null>(null);
  const selectedCount = selectionBatchActions?.selectedCount ?? 0;
  const collapseManageLabel = useAdaptiveRowLabel({
    rowRef: headerRowRef,
    leftRef: headerLeftRef,
    titleRef: headerTitleRef,
    controlsRef: headerControlsRef,
    title: 'Home',
    label: `Manage (${selectedCount})`,
    enabled: selectedCount > 0,
  });
  const [seriesShuffleSeed, setSeriesShuffleSeed] = useState<number>(() => createRandomSeed());
  const [confirmDeleteHeroDownload, setConfirmDeleteHeroDownload] = useState(false);
  const [cardSizePx, setCardSizePx] = useState<number>(() => readStoredHomeCardSize());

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

  useEffect(() => {
    if (!activeLibraryId) {
      setStats(null);
      return;
    }
    setStats(readCachedHomeStats(activeLibraryId));
    if (!startupReady) return;
    let active = true;
    setStatsLoading(true);
    api
      .getMyStats({ tz: timeZone, libraryId: activeLibraryId })
      .then((res) => {
        if (active) {
          setStats(res);
          writeCachedHomeStats(activeLibraryId, res);
        }
      })
      .catch(() => {
        if (active) {
          setStats((prev) => prev ?? readCachedHomeStats(activeLibraryId));
        }
      })
      .finally(() => {
        if (active) setStatsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeLibraryId, timeZone, refreshKey, startupReady]);

  useEffect(() => {
    if (!startupReady) return;
    let active = true;
    api
      .getCollections()
      .then((res) => {
        if (active) setCollections(res.items);
      })
      .catch(() => {
        // Keep previous collections on transient network errors
      });
    return () => {
      active = false;
    };
  }, [refreshKey, startupReady]);

  const resolvedLayout = useMemo(
    () => resolveHomeLayout(homeLayout, collections),
    [homeLayout, collections]
  );

  const booksById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);

  const collectionsById = useMemo(() => new Map(collections.map((c) => [c.id, c])), [collections]);

  const pinnedCollectionBooksMap = useMemo(() => {
    const map = new Map<string, BookSummary[]>();
    for (const item of resolvedLayout) {
      if (!item.visible) continue;
      const colId = parseCollectionSectionId(item.id);
      if (!colId) continue;
      const col = collectionsById.get(colId);
      if (!col) continue;
      const matched: BookSummary[] = [];
      for (const bookId of col.bookIds) {
        const b = booksById.get(bookId);
        if (b) matched.push(b);
      }
      if (matched.length > 0) {
        map.set(colId, matched);
      }
    }
    return map;
  }, [resolvedLayout, collectionsById, booksById]);

  const bookById = useMemo(() => {
    const map = new Map<string, BookSummary>();
    for (const b of books) map.set(b.id, b);
    return map;
  }, [books]);

  // All in-progress books sorted by last played descending, with currently loaded book prioritized first
  const inProgressBooks = useMemo(
    () =>
      books
        .filter((b) => isBookInProgress(b))
        .sort((a, b) =>
          (b.progress?.serverUpdatedAt ?? '').localeCompare(a.progress?.serverUpdatedAt ?? '')
        ),
    [books]
  );

  const { heroBook, otherContinueListening, inProgressCount } = useMemo(
    () =>
      resolveHomeHero({
        activeBook,
        isPlaying,
        bookById,
        inProgressBooks,
      }),
    [activeBook, bookById, inProgressBooks, isPlaying]
  );

  // Unread pool & library summary stats
  const { unreadBooks, finishedCount, totalLibraryDurationSec } = useMemo(() => {
    const unread: BookSummary[] = [];
    let finished = 0;
    let totalDur = 0;
    for (const b of books) {
      totalDur += b.durationSec || 0;
      if (isBookFinished(b)) {
        finished++;
      } else if (isBookUnread(b)) {
        unread.push(b);
      }
    }
    return { unreadBooks: unread, finishedCount: finished, totalLibraryDurationSec: totalDur };
  }, [books]);

  // Enrich series for smart Home ordering & full SeriesCard progress/quick-play support
  const { enrichedHomeSeries, upNextInSeries } = useMemo(() => {
    const inProgressIds = new Set(inProgressBooks.map((b) => b.id));
    const upNext: UpNextSeriesBook[] = [];
    const seenUpNextBookIds = new Set<string>();

    const enriched: EnrichedHomeSeries[] = seriesList.map((s) => {
      const fullBooks: BookSummary[] = [];
      let completedCount = 0;
      let inProgressCount = 0;
      let totalDurationSec = 0;
      let listenedSec = 0;
      let lastPlayedAt: string | null = null;
      let lastFinishedAt: string | null = null;
      let maxCreatedAt = s.createdAt;
      let hasBookCreatedAt = false;

      const authorCounts = new Map<string, { name: string; count: number; firstIndex: number }>();
      let authorOrder = 0;
      let mostRecentInProgressBook: { book: BookSummary; ts: string } | null = null;
      let firstUnfinishedBook: BookSummary | null = null;
      let firstUnstartedBook: { book: BookSummary; sequence: string | null } | null = null;

      for (const preview of s.books) {
        const full = bookById.get(preview.id);
        if (!full) continue;

        fullBooks.push(full);
        const dur = full.durationSec || 0;
        totalDurationSec += dur;

        if (!hasBookCreatedAt) {
          maxCreatedAt = full.createdAt;
          hasBookCreatedAt = true;
        } else if (full.createdAt > maxCreatedAt) {
          maxCreatedAt = full.createdAt;
        }

        const played = getBookLastPlayedKey(full);
        if (played && (!lastPlayedAt || played > lastPlayedAt)) {
          lastPlayedAt = played;
        }

        const isFinished = isBookFinished(full);
        const isStarted = isBookInProgress(full);

        if (isFinished) {
          completedCount++;
          listenedSec += dur;
          const finTs = full.progress?.finishedAt ?? full.progress?.serverUpdatedAt ?? '';
          if (finTs && (!lastFinishedAt || finTs > lastFinishedAt)) {
            lastFinishedAt = finTs;
          }
        } else {
          if (!firstUnfinishedBook) firstUnfinishedBook = full;
          if (isStarted) {
            inProgressCount++;
            listenedSec += Math.min(dur, getBookOverallPositionSec(full));
            const ts = full.progress?.serverUpdatedAt ?? '';
            if (!mostRecentInProgressBook || ts > mostRecentInProgressBook.ts) {
              mostRecentInProgressBook = { book: full, ts };
            }
          } else if (!firstUnstartedBook && !inProgressIds.has(full.id)) {
            firstUnstartedBook = { book: full, sequence: preview.sequence ?? null };
          }
        }

        const bookAuthors =
          full.authors.length > 0
            ? full.authors.map((a) => a.name)
            : full.author
              ? [full.author]
              : [];
        for (const rawName of bookAuthors) {
          const name = rawName.trim();
          if (!name) continue;
          const key = name.toLowerCase();
          const existing = authorCounts.get(key);
          if (existing) {
            existing.count++;
          } else {
            authorCounts.set(key, { name, count: 1, firstIndex: authorOrder++ });
          }
        }
      }

      const bookCount = fullBooks.length || s.bookCount;
      const isComplete = bookCount > 0 && completedCount >= bookCount;
      const progressPct = isComplete
        ? 100
        : totalDurationSec > 0
          ? Math.min(99, Math.round((listenedSec / totalDurationSec) * 100))
          : bookCount > 0
            ? Math.round((completedCount / bookCount) * 100)
            : 0;
      const isInProgress = !isComplete && (completedCount > 0 || inProgressCount > 0);

      const sortedAuthors = Array.from(authorCounts.values()).sort(
        (a, b) => b.count - a.count || a.firstIndex - b.firstIndex
      );
      const authorLabel =
        sortedAuthors.length === 0
          ? null
          : sortedAuthors.length === 1
            ? sortedAuthors[0]!.name
            : `${sortedAuthors[0]!.name} +${sortedAuthors.length - 1}`;

      const nextPlayBook =
        mostRecentInProgressBook?.book ?? firstUnfinishedBook ?? fullBooks[0] ?? null;

      // Surface next unstarted book if the user has already finished at least one book in this series
      if (
        completedCount > 0 &&
        !isComplete &&
        firstUnstartedBook &&
        !seenUpNextBookIds.has(firstUnstartedBook.book.id)
      ) {
        seenUpNextBookIds.add(firstUnstartedBook.book.id);
        upNext.push({
          book: firstUnstartedBook.book,
          seriesId: s.id,
          seriesName: s.name,
          sequence: firstUnstartedBook.sequence,
          sortKey: lastFinishedAt ?? lastPlayedAt ?? s.updatedAt,
        });
      }

      return {
        series: s,
        fullBooks,
        completedCount,
        inProgressCount,
        progressPct,
        totalDurationSec: totalDurationSec || s.totalDurationSec,
        authorLabel,
        nextPlayBook,
        lastPlayedAt,
        maxCreatedAt,
        isComplete,
        isInProgress,
      };
    });

    upNext.sort((a, b) => b.sortKey.localeCompare(a.sortKey));

    return {
      enrichedHomeSeries: selectRandomHomeSeries(enriched, seriesShuffleSeed, 20),
      upNextInSeries: upNext.slice(0, 12),
    };
  }, [bookById, inProgressBooks, seriesList, seriesShuffleSeed]);

  const recentlyAdded = useMemo(() => {
    return [...books].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 24);
  }, [books]);

  const shortListens = useMemo(() => {
    const upNextIds = new Set(upNextInSeries.map((u) => u.book.id));
    return unreadBooks
      .filter(
        (b) => b.durationSec > 0 && b.durationSec <= SHORT_LISTEN_MAX_SEC && !upNextIds.has(b.id)
      )
      .sort((a, b) => a.durationSec - b.durationSec)
      .slice(0, 16);
  }, [unreadBooks, upNextInSeries]);

  const recentlyFinished = useMemo(() => {
    return books
      .filter((b) => b.progress?.isFinished)
      .sort((a, b) => {
        const keyA = a.progress?.finishedAt ?? a.progress?.serverUpdatedAt ?? '';
        const keyB = b.progress?.finishedAt ?? b.progress?.serverUpdatedAt ?? '';
        return keyB.localeCompare(keyA);
      })
      .slice(0, 12);
  }, [books]);

  // Deduplicated ordered list of all books visible on Home (for Shift+Click and Select All)
  const homeVisibleBooks = useMemo(() => {
    const seen = new Set<string>();
    const combined: BookSummary[] = [];
    const pushUnique = (b: BookSummary | null | undefined) => {
      if (!b || seen.has(b.id)) return;
      seen.add(b.id);
      combined.push(b);
    };
    pushUnique(heroBook);
    for (const b of otherContinueListening) pushUnique(b);
    for (const item of upNextInSeries) pushUnique(item.book);
    for (const b of recentlyAdded) pushUnique(b);
    for (const b of shortListens) pushUnique(b);
    for (const b of recentlyFinished) pushUnique(b);
    for (const colBooks of pinnedCollectionBooksMap.values()) {
      for (const b of colBooks) pushUnique(b);
    }
    return combined;
  }, [
    heroBook,
    otherContinueListening,
    pinnedCollectionBooksMap,
    recentlyAdded,
    recentlyFinished,
    shortListens,
    upNextInSeries,
  ]);

  useEffect(() => {
    onVisibleBooksChange(homeVisibleBooks);
  }, [homeVisibleBooks, onVisibleBooksChange]);

  useEffect(() => {
    return () => onVisibleBooksChange([]);
  }, [onVisibleBooksChange]);

  const homeVisibleBooksRef = useRef(homeVisibleBooks);
  homeVisibleBooksRef.current = homeVisibleBooks;

  const handleBookCardToggleSelect = useCallback(
    (e: MouseEvent, book: BookSummary) => {
      onToggleSelect(book, homeVisibleBooksRef.current, e.shiftKey);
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

  const surpriseMePool = useMemo(() => getHomeSurpriseMePool(books), [books]);

  const handleSurpriseMe = () => {
    if (surpriseMePool.length === 0) return;
    const picked = surpriseMePool[Math.floor(Math.random() * surpriseMePool.length)]!;
    navigate(`/books/${picked.id}`);
  };

  useEffect(() => {
    setConfirmDeleteHeroDownload(false);
  }, [heroBook?.id]);

  const selectionMode = selectionModeProp ?? selectedIds.size > 0;
  const heroCanSelect = Boolean(heroBook);
  const heroSelectionLocked = selectionMode && heroCanSelect;
  const heroIsSelected = heroCanSelect && heroBook ? selectedIds.has(heroBook.id) : false;

  const heroLongPressHandlers = useLongPress({
    enabled: heroCanSelect && !selectionMode,
    onLongPress: () => {
      if (heroCanSelect && heroBook) {
        onToggleSelect(heroBook, homeVisibleBooks, false);
      }
    },
  });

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

  const heroMetrics = heroBook ? getBookProgressMetrics(heroBook) : null;
  const heroIsActive = heroBook ? activeBookId === heroBook.id : false;
  const heroIsPlaying = heroIsActive && isPlaying;
  const heroSequence = heroBook ? getBookSeriesSequence(heroBook) : null;
  const heroPrimarySeries = heroBook?.seriesList[0] ?? null;
  const heroPrimaryAuthor = heroBook?.authors[0] ?? null;
  const heroLastPlayed = heroBook ? getBookLastPlayedKey(heroBook) : null;
  const heroDownload = heroBook ? downloads.getDownload(heroBook.id) : null;

  const handleHeroLinkClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (heroCanSelect && heroBook && (selectionMode || e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      onToggleSelect(heroBook, homeVisibleBooks, e.shiftKey);
    }
  };

  const handleHeroSectionClick = (e: MouseEvent<HTMLElement>) => {
    if (heroCanSelect && heroBook && selectionMode) {
      onToggleSelect(heroBook, homeVisibleBooks, e.shiftKey);
    }
  };

  const maxWeekDaySec = stats ? Math.max(1, ...stats.last7Days.map((d) => d.seconds)) : 1;

  const heroSectionNode =
    heroBook && heroMetrics ? (
      <section
        onClick={handleHeroSectionClick}
        {...heroLongPressHandlers}
        className={`group/hero relative isolate overflow-hidden rounded-2xl border bg-stone-900/60 shadow-xl shadow-black/30 transition ${
          heroIsSelected
            ? 'cursor-pointer select-none border-amber-400/80 ring-1 ring-amber-400/40'
            : heroSelectionLocked
              ? 'cursor-pointer select-none border-stone-800/80 hover:border-amber-500/45'
              : 'border-stone-800/80'
        }`}
      >
        {/* Ambient blurred cover backdrop */}
        <HeroBackdrop
          title={heroBook.title}
          coverUrl={heroBook.coverUrl}
          coverVersion={coverVersions[heroBook.id] ?? 0}
          isSelected={heroIsSelected}
        />

        <div className="relative z-10 flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:p-6">
          {/* Cover */}
          <div
            className={`group/cover relative isolate h-36 w-36 shrink-0 self-center overflow-hidden rounded-xl bg-stone-950 shadow-2xl shadow-black/70 transition [-webkit-touch-callout:none] select-none sm:h-44 sm:w-44 sm:self-auto ${
              heroIsSelected
                ? 'ring-2 ring-amber-400'
                : 'ring-1 ring-white/10 hover:ring-amber-400/50'
            }`}
          >
            <Link
              to={`/books/${heroBook.id}`}
              state={{ bookSummary: heroBook }}
              onPointerDown={() => {
                if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
              }}
              onFocus={() => {
                if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
              }}
              onClick={handleHeroLinkClick}
              className="block h-full w-full"
            >
              <BookCover
                title={heroBook.title}
                author={heroBook.author}
                coverUrl={heroBook.coverUrl}
                coverVersion={coverVersions[heroBook.id] ?? 0}
                priority
              />
            </Link>

            <div
              className={`pointer-events-none absolute inset-0 transition-opacity duration-200 ${
                heroIsSelected
                  ? 'bg-amber-950/25 opacity-100'
                  : 'bg-black/35 opacity-0 group-hover/cover:opacity-100'
              }`}
            />

            {heroCanSelect && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleSelect(heroBook, homeVisibleBooks, e.shiftKey);
                }}
                aria-label={
                  heroIsSelected ? `Deselect ${heroBook.title}` : `Select ${heroBook.title}`
                }
                aria-pressed={heroIsSelected}
                title={
                  heroIsSelected
                    ? 'Deselect (Shift+Click for range)'
                    : 'Select (Shift+Click for range)'
                }
                className={`absolute left-2 top-2 z-20 flex h-6 w-6 items-center justify-center rounded-full border transition ${
                  heroIsSelected
                    ? 'border-amber-300 bg-amber-400 text-stone-950 opacity-100 shadow-md shadow-black/60'
                    : selectionMode
                      ? 'border-stone-300/80 bg-stone-950/75 text-transparent opacity-100 hover:border-amber-400 hover:bg-stone-900/90'
                      : 'border-stone-300/80 bg-stone-950/75 text-transparent opacity-0 hover:border-amber-400 hover:bg-stone-900/90 focus-visible:opacity-100 group-hover/hero:opacity-100 [@media(hover:none)]:pointer-events-none'
                }`}
              >
                <Check className="h-3.5 w-3.5 stroke-[3]" />
              </button>
            )}

            <SeriesSequenceBadge sequence={heroSequence} />
          </div>

          {/* Details & Controls */}
          <div className="flex min-w-0 flex-1 flex-col justify-between gap-3.5">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${
                    heroIsPlaying
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                      : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      heroIsPlaying ? 'animate-pulse bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                  {heroIsPlaying ? 'Now Playing' : 'Continue Listening'}
                </span>

                {heroLastPlayed && (
                  <span className="text-stone-400">
                    Last played {formatRelativeTime(heroLastPlayed)}
                  </span>
                )}
              </div>

              <Link
                to={`/books/${heroBook.id}`}
                state={{ bookSummary: heroBook }}
                onPointerDown={() => {
                  if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
                }}
                onFocus={() => {
                  if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
                }}
                onClick={handleHeroLinkClick}
                className="block"
              >
                <h2 className="line-clamp-2 text-xl font-bold tracking-tight text-stone-50 transition hover:text-amber-300 sm:text-2xl">
                  {heroBook.title}
                </h2>
              </Link>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-stone-300">
                {heroPrimaryAuthor ? (
                  <Link
                    to={paths.authorDetail(heroPrimaryAuthor.id)}
                    onClick={handleHeroLinkClick}
                    tabIndex={heroSelectionLocked ? -1 : undefined}
                    aria-disabled={heroSelectionLocked || undefined}
                    className={`truncate transition ${
                      heroSelectionLocked
                        ? 'pointer-events-none opacity-60'
                        : 'hover:text-amber-300'
                    }`}
                  >
                    {heroBook.author ?? heroPrimaryAuthor.name}
                  </Link>
                ) : heroBook.author ? (
                  <span className="truncate">{heroBook.author}</span>
                ) : null}

                {heroPrimarySeries && (
                  <>
                    {heroBook.author && <span className="text-stone-600">•</span>}
                    <Link
                      to={paths.seriesDetail(heroPrimarySeries.id)}
                      onClick={handleHeroLinkClick}
                      tabIndex={heroSelectionLocked ? -1 : undefined}
                      aria-disabled={heroSelectionLocked || undefined}
                      className={`inline-flex max-w-full items-center gap-1 truncate rounded-md bg-stone-800/80 px-2 py-0.5 text-xs font-medium text-stone-300 ring-1 ring-stone-700/70 transition ${
                        heroSelectionLocked
                          ? 'pointer-events-none opacity-60'
                          : 'hover:border-amber-500/40 hover:text-amber-300'
                      }`}
                    >
                      <span className="truncate">{heroPrimarySeries.name}</span>
                      {heroPrimarySeries.sequence && (
                        <span className="shrink-0 text-amber-400/90">
                          #{heroPrimarySeries.sequence.replace(/^#/, '')}
                        </span>
                      )}
                    </Link>
                  </>
                )}
              </div>
            </div>

            {/* Progress bar + remaining time */}
            <div className="space-y-1.5">
              <div className="h-2 w-full overflow-hidden rounded-full bg-stone-800/90">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-300"
                  style={{ width: `${heroMetrics.pct}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="tabular-nums text-stone-400">
                  {heroMetrics.pct}% complete
                  {heroMetrics.durationSec > 0 && (
                    <>
                      {' '}
                      · {formatDuration(heroMetrics.posSec)} /{' '}
                      {formatDuration(heroMetrics.durationSec)}
                    </>
                  )}
                </span>
                {heroMetrics.remainingSec > 0 && (
                  <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-amber-300">
                    <Clock className="h-3.5 w-3.5" />
                    {formatDuration(heroMetrics.remainingSec)} left
                  </span>
                )}
              </div>
            </div>

            {/* Primary CTA row */}
            <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
              <button
                type="button"
                disabled={heroSelectionLocked}
                onClick={() => onQuickPlay(heroBook)}
                className={`inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-stone-950 shadow-lg shadow-amber-500/15 transition ${
                  heroSelectionLocked
                    ? 'pointer-events-none opacity-45'
                    : 'hover:bg-amber-400 active:scale-[0.98]'
                }`}
              >
                {heroIsPlaying ? (
                  <>
                    <Pause className="h-4 w-4 fill-current" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 fill-current" />
                    Resume
                  </>
                )}
              </button>

              <Link
                to={`/books/${heroBook.id}`}
                state={{ bookSummary: heroBook }}
                onPointerDown={() => {
                  if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
                }}
                onFocus={() => {
                  if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
                }}
                onClick={handleHeroLinkClick}
                tabIndex={heroSelectionLocked ? -1 : undefined}
                aria-disabled={heroSelectionLocked || undefined}
                title="Details"
                aria-label="Details"
                className={`inline-flex h-[42px] w-[42px] items-center justify-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-900/80 text-sm font-medium text-stone-200 transition sm:w-auto sm:px-4 ${
                  heroSelectionLocked
                    ? 'pointer-events-none opacity-45'
                    : 'hover:border-stone-600 hover:bg-stone-800 hover:text-stone-50'
                }`}
              >
                <BookOpen className="h-4 w-4 text-stone-400" />
                <span className="hidden sm:inline">Details</span>
              </Link>

              {(() => {
                if (
                  heroDownload?.status === 'downloading' ||
                  heroDownload?.status === 'queued' ||
                  heroDownload?.status === 'saving'
                ) {
                  const pct =
                    heroDownload.totalBytes > 0
                      ? Math.min(
                          100,
                          Math.round((heroDownload.bytesDownloaded / heroDownload.totalBytes) * 100)
                        )
                      : 0;
                  return (
                    <button
                      type="button"
                      disabled={heroSelectionLocked}
                      onClick={() => void downloads.cancelDownload(heroBook.id)}
                      title={
                        heroDownload.status === 'saving'
                          ? 'Saving to device — click to cancel'
                          : 'Cancel download'
                      }
                      className={`inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-sm font-medium text-amber-200 transition ${
                        heroSelectionLocked
                          ? 'pointer-events-none opacity-45'
                          : 'hover:bg-amber-500/20'
                      }`}
                    >
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span className="tabular-nums">
                        {heroDownload.status === 'queued'
                          ? 'Queued'
                          : heroDownload.status === 'saving'
                            ? 'Saving...'
                            : `${pct}%`}
                      </span>
                      <X className="h-3.5 w-3.5 text-stone-400" />
                    </button>
                  );
                }
                if (heroDownload?.status === 'downloaded') {
                  if (confirmDeleteHeroDownload && !heroSelectionLocked) {
                    return (
                      <div className="inline-flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-950/50 px-2 py-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteHeroDownload(false);
                            void downloads.deleteDownload(heroBook.id);
                          }}
                          className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500"
                        >
                          Remove
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteHeroDownload(false)}
                          className="rounded-lg px-2 py-1 text-xs text-stone-300 hover:text-stone-100"
                        >
                          Cancel
                        </button>
                      </div>
                    );
                  }
                  return (
                    <div className="inline-flex items-center gap-2">
                      {canDownload && heroDownload.syncStatus === 'update_available' && (
                        <button
                          type="button"
                          disabled={heroSelectionLocked || !downloads.isOnline}
                          onClick={() => void downloads.redownloadBook(heroBook.id)}
                          title={
                            downloads.isOnline
                              ? 'Server audio files changed — click to re-download updated files'
                              : 'Connect to the server to update'
                          }
                          className={`inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2.5 text-sm font-semibold text-amber-200 transition disabled:cursor-not-allowed disabled:opacity-45 ${
                            heroSelectionLocked
                              ? 'pointer-events-none opacity-45'
                              : 'hover:bg-amber-500/25'
                          }`}
                        >
                          <RefreshCw className="h-4 w-4 shrink-0" />
                          <span>Update</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={heroSelectionLocked}
                        onClick={() => setConfirmDeleteHeroDownload(true)}
                        title="Downloaded on this device — click to remove and switch back to streaming"
                        aria-label="Downloaded on this device — click to remove"
                        className={`inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 transition ${
                          heroSelectionLocked
                            ? 'pointer-events-none opacity-45'
                            : 'hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-200'
                        }`}
                      >
                        <Download className="h-4 w-4 shrink-0" />
                      </button>
                    </div>
                  );
                }
                if (heroDownload?.status === 'failed') {
                  return (
                    <button
                      type="button"
                      disabled={heroSelectionLocked || !downloads.isOnline}
                      onClick={() => void downloads.retryDownload(heroBook.id)}
                      title={
                        downloads.isOnline
                          ? 'Retry failed download'
                          : 'Connect to the server to retry'
                      }
                      className={`inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-sm font-medium text-amber-200 transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        heroSelectionLocked
                          ? 'pointer-events-none opacity-45'
                          : 'hover:bg-amber-500/25'
                      }`}
                    >
                      <RefreshCw className="h-4 w-4 shrink-0" />
                      <span>Retry</span>
                    </button>
                  );
                }
                if (!canDownload) {
                  return null;
                }
                return (
                  <button
                    type="button"
                    disabled={
                      heroSelectionLocked || Boolean(heroBook.missingAt) || !downloads.isOnline
                    }
                    onClick={() => void downloads.downloadBook(heroBook.id)}
                    title={
                      !downloads.isOnline
                        ? 'Connect to the server to download'
                        : 'Download for offline playback'
                    }
                    aria-label="Download for offline playback"
                    className={`inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-stone-700/80 bg-stone-900/80 text-stone-200 transition disabled:cursor-not-allowed disabled:opacity-45 ${
                      heroSelectionLocked
                        ? 'pointer-events-none opacity-45'
                        : 'hover:border-stone-600 hover:bg-stone-800 hover:text-stone-50'
                    }`}
                  >
                    <Download className="h-4 w-4 text-stone-400" />
                  </button>
                );
              })()}

              {unreadBooks.length > 0 && (
                <button
                  type="button"
                  disabled={heroSelectionLocked}
                  onClick={handleSurpriseMe}
                  title="Open a random unread audiobook"
                  className={`ml-auto inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/70 px-3 py-2 text-xs font-medium text-stone-300 transition ${
                    heroSelectionLocked
                      ? 'pointer-events-none opacity-45'
                      : 'hover:border-amber-500/40 hover:text-amber-300'
                  }`}
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Surprise Me</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    ) : (
      /* Ready to Listen Library Spotlight when nothing is in progress */
      <section className="relative flex flex-col justify-between gap-5 overflow-hidden rounded-2xl border border-stone-800/80 bg-gradient-to-br from-stone-900/90 via-stone-900/60 to-amber-950/20 p-6 shadow-xl shadow-black/25">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <LibraryIcon name={activeLibrary.icon} className="h-6 w-6" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400/90">
                Ready for your next listen
              </p>
              <h2 className="mt-0.5 text-2xl font-bold tracking-tight text-stone-50">
                {activeLibrary.name}
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-stone-400">
            <span className="rounded-lg bg-stone-950/70 px-2.5 py-1 ring-1 ring-stone-800">
              <strong className="font-semibold text-stone-200">{books.length}</strong>{' '}
              {books.length === 1 ? 'book' : 'books'}
            </span>
            {totalLibraryDurationSec > 0 && (
              <span className="rounded-lg bg-stone-950/70 px-2.5 py-1 ring-1 ring-stone-800">
                <strong className="font-semibold text-stone-200">
                  {formatDuration(totalLibraryDurationSec)}
                </strong>{' '}
                total
              </span>
            )}
            {finishedCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/10 px-2.5 py-1 text-emerald-300 ring-1 ring-emerald-500/25">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {finishedCount} finished
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleSurpriseMe}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-stone-950 shadow-lg shadow-amber-500/15 transition hover:bg-amber-400 active:scale-[0.98]"
          >
            <Shuffle className="h-4 w-4" />
            {unreadBooks.length > 0 ? 'Surprise Me (Random Unread)' : 'Pick a Random Book'}
          </button>
          <Link
            to={paths.books}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-900/80 px-4 py-2.5 text-sm font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800"
          >
            Browse Full Library
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>
    );

  const listeningPulseSectionNode = (
    <Link
      to="/stats"
      className="group flex flex-col justify-between gap-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-5 transition hover:border-amber-500/40 hover:bg-stone-900/80"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-amber-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-300">
            Listening Pulse
          </h3>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-stone-400 transition group-hover:text-amber-300">
          Stats
          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>

      {statsLoading && !stats ? (
        <div className="space-y-3 py-2">
          <div className="grid grid-cols-3 gap-2">
            <div className="h-12 animate-pulse rounded-xl bg-stone-800/70" />
            <div className="h-12 animate-pulse rounded-xl bg-stone-800/70" />
            <div className="h-12 animate-pulse rounded-xl bg-stone-800/70" />
          </div>
          <div className="h-14 animate-pulse rounded-xl bg-stone-800/50" />
        </div>
      ) : stats ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                7 Days
              </p>
              <p className="mt-0.5 truncate text-sm font-bold tabular-nums text-stone-100">
                {formatDuration(stats.weekListeningSec)}
              </p>
            </div>

            <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                Streak
              </p>
              <p className="mt-0.5 inline-flex items-center gap-1 text-sm font-bold tabular-nums text-stone-100">
                <Flame
                  className={`h-3.5 w-3.5 shrink-0 ${
                    stats.daysInARow > 0 ? 'text-amber-400' : 'text-stone-600'
                  }`}
                />
                {stats.daysInARow}d
              </p>
            </div>

            <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                Finished
              </p>
              <p className="mt-0.5 text-sm font-bold tabular-nums text-stone-100">
                {stats.itemsFinished}
              </p>
            </div>
          </div>

          {/* Mini 7-day sparkline */}
          <div>
            <div className="flex h-12 items-end gap-1.5">
              {stats.last7Days.map((day, idx) => {
                const ratio = day.seconds > 0 ? day.seconds / maxWeekDaySec : 0;
                const barHeightPct = day.seconds > 0 ? Math.max(14, Math.round(ratio * 100)) : 6;
                const isToday = idx === stats.last7Days.length - 1;
                return (
                  <div
                    key={day.date}
                    title={`${day.label}: ${formatDuration(day.seconds)}`}
                    className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                  >
                    <div className="flex w-full flex-1 items-end">
                      <div
                        style={{ height: `${barHeightPct}%` }}
                        className={`w-full rounded-t-sm transition-all ${
                          day.seconds > 0
                            ? isToday
                              ? 'bg-amber-400'
                              : 'bg-amber-500/65 group-hover:bg-amber-400/80'
                            : 'bg-stone-800/80'
                        }`}
                      />
                    </div>
                    <span
                      className={`text-[10px] leading-none ${
                        isToday ? 'font-semibold text-amber-300' : 'text-stone-500'
                      }`}
                    >
                      {getShortDayLetter(day.date, day.label)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-stone-800 bg-stone-950/40 px-3 py-5 text-center">
          <p className="text-xs font-medium text-stone-300">Track your listening habits</p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            Streaks, weekly charts & Year in Review
          </p>
        </div>
      )}
    </Link>
  );

  const sectionRenderers: Record<string, ReactNode> = {
    hero: heroSectionNode,
    listening_pulse: listeningPulseSectionNode,
    more_in_progress:
      otherContinueListening.length > 0 ? (
        <HorizontalShelf
          title="More In Progress"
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
                compact={compactCards}
                selectionMode={selectionMode}
                isSelected={selectedIds.has(book.id)}
                onToggleSelect={handleBookCardToggleSelect}
                priority={index < 4}
              />
            </div>
          ))}
        </HorizontalShelf>
      ) : null,

    up_next_series:
      upNextInSeries.length > 0 ? (
        <HorizontalShelf
          title="Up Next in Your Series"
          heading={
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-amber-400" />
              <h2 className="truncate text-sm font-semibold uppercase tracking-wider text-stone-300">
                <span className="sm:hidden">Up Next</span>
                <span className="hidden sm:inline">Up Next in Your Series</span>
              </h2>
            </div>
          }
          itemCount={upNextInSeries.length}
          layoutKey={cardSizePx}
          action={
            <Link
              to={paths.seriesWithParams({ filter: 'in_progress' })}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-amber-400 hover:text-amber-300"
            >
              Active series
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
                metaLine={`Next in ${item.seriesName}`}
                compact={compactCards}
                selectionMode={selectionMode}
                isSelected={selectedIds.has(item.book.id)}
                onToggleSelect={handleBookCardToggleSelect}
                priority={otherContinueListening.length === 0 && index < 4}
              />
            </div>
          ))}
        </HorizontalShelf>
      ) : null,

    recently_added: (
      <HorizontalShelf
        title="Recently Added"
        itemCount={recentlyAdded.length}
        layoutKey={cardSizePx}
        action={
          <Link
            to={`${paths.books}?mode=books&sort=recent`}
            className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
          >
            Full library ({books.length})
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
              compact={compactCards}
              selectionMode={selectionMode}
              isSelected={selectedIds.has(book.id)}
              onToggleSelect={handleBookCardToggleSelect}
              priority={
                otherContinueListening.length === 0 && upNextInSeries.length === 0 && index < 4
              }
            />
          </div>
        ))}
      </HorizontalShelf>
    ),

    upcoming_releases:
      upcomingReleases.length > 0 ? (
        <HorizontalShelf
          title="Upcoming Releases"
          heading={
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                Upcoming Releases
              </h2>
            </div>
          }
          itemCount={upcomingReleases.length}
          layoutKey={cardSizePx}
          action={
            <Link
              to={paths.seriesWithParams({
                issue: 'upcoming_releases',
                sort: 'upcoming_releases',
              })}
              className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
            >
              View all ({upcomingReleases.length})
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          {upcomingReleases.map((entry) => {
            const unmonitorKey = getMissingBookUnmonitorKey(entry.item, entry.seriesId);
            return (
              <div key={entry.item.key} data-shelf-item className="shrink-0" style={shelfCardStyle}>
                <MissingSeriesBookCard
                  item={entry.item}
                  seriesName={entry.seriesName}
                  seriesHref={paths.seriesDetail(entry.seriesId)}
                  onToggleUnmonitor={() =>
                    void toggleUnmonitor(entry.item, {
                      seriesId: entry.seriesId,
                      seriesName: entry.seriesName,
                    })
                  }
                  togglingUnmonitor={togglingUnmonitorKey === unmonitorKey}
                />
              </div>
            );
          })}
        </HorizontalShelf>
      ) : null,

    series:
      enrichedHomeSeries.length > 0 ? (
        <HorizontalShelf
          title="Series"
          itemCount={enrichedHomeSeries.length}
          layoutKey={cardSizePx}
          action={
            <div className="flex items-center gap-3">
              {seriesList.length > 1 && (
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
                to={paths.series}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
              >
                View all ({seriesList.length})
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

    short_listens:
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

    recently_finished:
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
          className={`grid grid-cols-1 gap-5 ${
            firstIsHero
              ? 'xl:grid-cols-[minmax(0,1fr)_316px]'
              : 'xl:grid-cols-[316px_minmax(0,1fr)]'
          }`}
        >
          {sectionRenderers[current.id]}
          {sectionRenderers[next.id]}
        </div>
      );
      i += 1;
      continue;
    }

    const colId = parseCollectionSectionId(current.id);
    const node = colId ? renderPinnedCollectionShelf(colId) : sectionRenderers[current.id];
    if (node) {
      renderedBlocks.push(<div key={current.id}>{node}</div>);
    }
  }

  return (
    <div className="space-y-8">
      <StickyToolbar
        singleRow
        rowRef={headerRowRef}
        leftRef={headerLeftRef}
        controlsRef={headerControlsRef}
        controlsClassName="flex shrink-0 items-center gap-1.5 sm:gap-2"
        left={
          <h1 ref={headerTitleRef} className="text-lg font-bold text-stone-100">
            Home
          </h1>
        }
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
            <button
              type="button"
              onClick={() => setCustomizeOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700/80 bg-stone-900/80 px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:border-amber-500/50 hover:bg-stone-800 hover:text-amber-300"
              title="Customize Home sections and pinned collections"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Customize</span>
            </button>
            {selectionBatchActions && selectionBatchActions.selectedCount > 0 && (
              <SelectionManageMenu
                actions={selectionBatchActions}
                size="sm"
                iconOnlyOnMobile={collapseManageLabel}
              />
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
          <button
            type="button"
            onClick={() => setCustomizeOpen(true)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Customize Home
          </button>
        </div>
      )}

      <CustomizeHomeModal
        isOpen={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        savedLayout={homeLayout}
        collections={collections}
        onSaveLayout={(nextLayout) => updatePreferences({ homeLayout: nextLayout })}
      />
    </div>
  );
}
