import { useMemo } from 'react';
import { getHomeSurpriseMePool, resolveHomeHero } from '../../lib/home-hero';
import { parseCollectionSectionId, resolveHomeLayout } from '../../lib/home-layout';
import { selectRandomHomeSeries } from '../../lib/home-series';
import {
  getBookOverallPositionSec,
  isBookFinished,
  isBookInProgress,
  isBookUnread,
} from '../../lib/progress';
import { getBookLastPlayedKey } from '../../lib/sort';
import { computeUpNextInSeries, type UpNextSeriesBook } from '../../lib/up-next';
import type {
  BookSummary,
  CollectionSummary,
  HomeSectionItem,
  SeriesSummary,
} from '../../types/api';

const SHORT_LISTEN_MAX_SEC = 8 * 3600;

export interface EnrichedHomeSeries {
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

export interface UseHomeShelfDataParams {
  books: BookSummary[];
  seriesList: SeriesSummary[];
  collections: CollectionSummary[];
  homeLayout: HomeSectionItem[] | null | undefined;
  activeBook: BookSummary | null;
  isPlaying: boolean;
  seriesShuffleSeed: number;
  allLibrariesInProgressBooks?: BookSummary[];
  allLibrariesUpNext?: UpNextSeriesBook[];
  allLibrariesRecentlyAdded?: BookSummary[];
}

export interface HomeShelfData {
  resolvedLayout: HomeSectionItem[];
  heroVisible: boolean;
  moreInProgressAllLibraries: boolean;
  upNextAllLibraries: boolean;
  recentlyAddedAllLibraries: boolean;
  recentlyReleasedVisible: boolean;
  recentlyReleasedAllLibraries: boolean;
  upcomingReleasesVisible: boolean;
  upcomingReleasesAllLibraries: boolean;
  collectionsById: Map<string, CollectionSummary>;
  pinnedCollectionBooksMap: Map<string, BookSummary[]>;
  inProgressBooks: BookSummary[];
  heroBook: BookSummary | null;
  otherContinueListening: BookSummary[];
  inProgressCount: number;
  unreadBooks: BookSummary[];
  finishedCount: number;
  totalLibraryDurationSec: number;
  enrichedHomeSeries: EnrichedHomeSeries[];
  upNextInSeries: UpNextSeriesBook[];
  upNextTotalCount: number;
  recentlyAdded: BookSummary[];
  shortListens: BookSummary[];
  recentlyFinished: BookSummary[];
  homeVisibleBooks: BookSummary[];
  surpriseMePool: BookSummary[];
}

export function useHomeShelfData({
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
}: UseHomeShelfDataParams): HomeShelfData {
  const resolvedLayout = useMemo(
    () => resolveHomeLayout(homeLayout, collections),
    [homeLayout, collections]
  );

  const heroVisible = useMemo(
    () => resolvedLayout.some((item) => item.id === 'hero' && item.visible),
    [resolvedLayout]
  );

  const moreInProgressAllLibraries = useMemo(
    () =>
      resolvedLayout.some((item) => item.id === 'more_in_progress' && item.allLibraries === true),
    [resolvedLayout]
  );

  const upNextAllLibraries = useMemo(
    () => resolvedLayout.some((item) => item.id === 'up_next_series' && item.allLibraries === true),
    [resolvedLayout]
  );

  const recentlyAddedAllLibraries = useMemo(
    () => resolvedLayout.some((item) => item.id === 'recently_added' && item.allLibraries === true),
    [resolvedLayout]
  );

  const recentlyReleasedVisible = useMemo(
    () => resolvedLayout.some((item) => item.id === 'recently_released' && item.visible),
    [resolvedLayout]
  );

  const recentlyReleasedAllLibraries = useMemo(
    () =>
      resolvedLayout.some((item) => item.id === 'recently_released' && item.allLibraries === true),
    [resolvedLayout]
  );

  const upcomingReleasesVisible = useMemo(
    () => resolvedLayout.some((item) => item.id === 'upcoming_releases' && item.visible),
    [resolvedLayout]
  );

  const upcomingReleasesAllLibraries = useMemo(
    () =>
      resolvedLayout.some((item) => item.id === 'upcoming_releases' && item.allLibraries === true),
    [resolvedLayout]
  );

  const seriesVisible = useMemo(
    () => resolvedLayout.some((item) => item.id === 'series' && item.visible),
    [resolvedLayout]
  );

  const upNextVisible = useMemo(
    () => resolvedLayout.some((item) => item.id === 'up_next_series' && item.visible),
    [resolvedLayout]
  );

  const shortListensVisible = useMemo(
    () => resolvedLayout.some((item) => item.id === 'short_listens' && item.visible),
    [resolvedLayout]
  );

  const recentlyFinishedVisible = useMemo(
    () => resolvedLayout.some((item) => item.id === 'recently_finished' && item.visible),
    [resolvedLayout]
  );

  const bookById = useMemo(() => {
    const map = new Map<string, BookSummary>();
    for (const b of books) map.set(b.id, b);
    return map;
  }, [books]);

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
        const b = bookById.get(bookId);
        if (b) matched.push(b);
      }
      if (matched.length > 0) {
        map.set(colId, matched);
      }
    }
    return map;
  }, [resolvedLayout, collectionsById, bookById]);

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

  const {
    heroBook,
    otherContinueListening: localOtherContinueListening,
    inProgressCount: localInProgressCount,
  } = useMemo(
    () =>
      resolveHomeHero({
        activeBook,
        isPlaying,
        bookById,
        inProgressBooks,
        heroVisible,
      }),
    [activeBook, bookById, heroVisible, inProgressBooks, isPlaying]
  );

  const { otherContinueListening, inProgressCount } = useMemo(() => {
    if (!moreInProgressAllLibraries || !allLibrariesInProgressBooks) {
      return {
        otherContinueListening: localOtherContinueListening,
        inProgressCount: localInProgressCount,
      };
    }

    const mergedById = new Map<string, BookSummary>();
    for (const b of allLibrariesInProgressBooks) {
      const candidate = bookById.get(b.id) ?? b;
      if (isBookInProgress(candidate)) {
        mergedById.set(candidate.id, candidate);
      }
    }
    for (const b of inProgressBooks) {
      mergedById.set(b.id, b);
    }

    const sortedAll = Array.from(mergedById.values()).sort((a, b) =>
      (b.progress?.serverUpdatedAt ?? '').localeCompare(a.progress?.serverUpdatedAt ?? '')
    );

    let shelfItems: BookSummary[];
    if (heroVisible) {
      const excludeId = heroBook?.id ?? null;
      shelfItems = excludeId ? sortedAll.filter((b) => b.id !== excludeId) : sortedAll;
    } else if (activeBook && heroBook && heroBook.id === activeBook.id) {
      shelfItems = [heroBook, ...sortedAll.filter((b) => b.id !== heroBook.id)];
    } else {
      shelfItems = sortedAll;
    }

    return {
      otherContinueListening: shelfItems.slice(0, 12),
      inProgressCount: sortedAll.length,
    };
  }, [
    activeBook,
    allLibrariesInProgressBooks,
    bookById,
    heroBook,
    heroVisible,
    inProgressBooks,
    localInProgressCount,
    localOtherContinueListening,
    moreInProgressAllLibraries,
  ]);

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
  const {
    enrichedHomeSeries,
    upNextInSeries: localUpNextInSeries,
    upNextTotalCount: localUpNextTotalCount,
  } = useMemo(() => {
    const needLocalUpNext = (upNextVisible && !upNextAllLibraries) || shortListensVisible;
    const inProgressIds = needLocalUpNext ? new Set(inProgressBooks.map((b) => b.id)) : undefined;
    const upNext = needLocalUpNext
      ? computeUpNextInSeries(seriesList, bookById, inProgressIds)
      : [];

    if (!seriesVisible) {
      return {
        enrichedHomeSeries: [] as EnrichedHomeSeries[],
        upNextInSeries: upNext.slice(0, 12),
        upNextTotalCount: upNext.length,
      };
    }

    const ownedSeriesList = seriesList.filter((s) => s.bookCount > 0);
    const enriched: EnrichedHomeSeries[] = ownedSeriesList.map((s) => {
      const fullBooks: BookSummary[] = [];
      let completedCount = 0;
      let inProgressCount = 0;
      let totalDurationSec = 0;
      let listenedSec = 0;
      let lastPlayedAt: string | null = null;
      let maxCreatedAt = s.createdAt;
      let hasBookCreatedAt = false;

      const authorCounts = new Map<string, { name: string; count: number; firstIndex: number }>();
      let authorOrder = 0;
      let mostRecentInProgressBook: { book: BookSummary; ts: string } | null = null;
      let firstUnfinishedBook: BookSummary | null = null;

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
        } else {
          if (!firstUnfinishedBook) firstUnfinishedBook = full;
          if (isStarted) {
            inProgressCount++;
            listenedSec += Math.min(dur, getBookOverallPositionSec(full));
            const ts = full.progress?.serverUpdatedAt ?? '';
            if (!mostRecentInProgressBook || ts > mostRecentInProgressBook.ts) {
              mostRecentInProgressBook = { book: full, ts };
            }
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

    return {
      enrichedHomeSeries: selectRandomHomeSeries(enriched, seriesShuffleSeed, 20),
      upNextInSeries: upNext.slice(0, 12),
      upNextTotalCount: upNext.length,
    };
  }, [
    bookById,
    inProgressBooks,
    seriesList,
    seriesShuffleSeed,
    seriesVisible,
    shortListensVisible,
    upNextAllLibraries,
    upNextVisible,
  ]);

  const { upNextInSeries, upNextTotalCount } = useMemo(() => {
    if (!upNextAllLibraries || !allLibrariesUpNext) {
      return {
        upNextInSeries: localUpNextInSeries,
        upNextTotalCount: localUpNextTotalCount,
      };
    }
    return {
      upNextInSeries: allLibrariesUpNext.slice(0, 12),
      upNextTotalCount: allLibrariesUpNext.length,
    };
  }, [allLibrariesUpNext, localUpNextInSeries, localUpNextTotalCount, upNextAllLibraries]);

  const recentlyAdded = useMemo(() => {
    if (recentlyAddedAllLibraries && allLibrariesRecentlyAdded) {
      return allLibrariesRecentlyAdded.slice(0, 24);
    }
    return [...books].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 24);
  }, [books, recentlyAddedAllLibraries, allLibrariesRecentlyAdded]);

  const shortListens = useMemo(() => {
    if (!shortListensVisible) return [];
    const upNextIds = new Set(upNextInSeries.map((u) => u.book.id));
    return unreadBooks
      .filter(
        (b) => b.durationSec > 0 && b.durationSec <= SHORT_LISTEN_MAX_SEC && !upNextIds.has(b.id)
      )
      .sort((a, b) => a.durationSec - b.durationSec)
      .slice(0, 16);
  }, [shortListensVisible, unreadBooks, upNextInSeries]);

  const recentlyFinished = useMemo(() => {
    if (!recentlyFinishedVisible) return [];
    return books
      .filter((b) => b.progress?.isFinished)
      .sort((a, b) => {
        const keyA = a.progress?.finishedAt ?? a.progress?.serverUpdatedAt ?? '';
        const keyB = b.progress?.finishedAt ?? b.progress?.serverUpdatedAt ?? '';
        return keyB.localeCompare(keyA);
      })
      .slice(0, 12);
  }, [books, recentlyFinishedVisible]);

  // Deduplicated ordered list of all books visible on Home (for Shift+Click and Select All)
  const homeVisibleBooks = useMemo(() => {
    const seen = new Set<string>();
    const combined: BookSummary[] = [];
    const pushUnique = (b: BookSummary | null | undefined) => {
      if (!b || seen.has(b.id)) return;
      seen.add(b.id);
      combined.push(b);
    };
    if (heroVisible) pushUnique(heroBook);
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
    heroVisible,
    otherContinueListening,
    pinnedCollectionBooksMap,
    recentlyAdded,
    recentlyFinished,
    shortListens,
    upNextInSeries,
  ]);

  const surpriseMePool = useMemo(() => getHomeSurpriseMePool(books), [books]);

  return {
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
    inProgressBooks,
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
  };
}
