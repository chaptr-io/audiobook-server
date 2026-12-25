import { useEffect, useState } from 'react';
import type {
  CustomSearchLink,
  ServerSearchMissingBookItem,
  ServerSearchResponse,
} from '../types/api';
import { searchApi } from './api/search';
import { readStoredCustomSearchLinks } from './external-links';
import {
  buildMissingSearchItem,
  type GlobalSearchMissingBook,
  type GlobalSearchResults,
} from './global-search';

export interface ServerSearchEntityLibraryIds {
  series: Map<string, string | null>;
  authors: Map<string, string | null>;
  narrators: Map<string, string | null>;
}

export interface MappedServerSearch {
  results: GlobalSearchResults;
  entityLibraryIds: ServerSearchEntityLibraryIds;
}

function hydrateMissingBook(
  entry: ServerSearchMissingBookItem,
  customSearchLinks: CustomSearchLink[]
): GlobalSearchMissingBook {
  const item = buildMissingSearchItem(entry.book, entry.key, entry.seriesName, customSearchLinks);
  return {
    key: entry.key,
    item: {
      ...item,
      isUpcoming: entry.isUpcoming,
    },
    seriesId: entry.seriesId,
    seriesName: entry.seriesName,
    authorId: entry.authorId,
    authorName: entry.authorName,
    trackedBookId: entry.trackedBookId ?? null,
    subtitle: entry.book.subtitle ?? null,
    narrators: entry.book.narrators ?? [],
  };
}

export function mapServerSearchToGlobalResults(
  response: ServerSearchResponse,
  options?: {
    limitPerGroup?: number;
    unmonitoredKeys?: ReadonlySet<string>;
    customSearchLinks?: CustomSearchLink[];
  }
): MappedServerSearch {
  const limit = options?.limitPerGroup;
  const unmonitoredKeys = options?.unmonitoredKeys;
  const customSearchLinks =
    options?.customSearchLinks ??
    (response.upcomingBooks.length > 0 || response.missingBooks.length > 0
      ? readStoredCustomSearchLinks()
      : []);

  const isMonitored = (entry: ServerSearchMissingBookItem) => {
    if (!unmonitoredKeys || unmonitoredKeys.size === 0) return true;
    const asin = entry.book.asin?.trim();
    if (asin && unmonitoredKeys.has(`asin:${asin}`)) return false;
    return true;
  };

  const filteredUpcoming = response.upcomingBooks.filter(isMonitored);
  const filteredMissing = response.missingBooks.filter(isMonitored);
  const removedUpcoming = response.upcomingBooks.length - filteredUpcoming.length;
  const removedMissing = response.missingBooks.length - filteredMissing.length;

  const upcomingSlice = limit ? filteredUpcoming.slice(0, limit) : filteredUpcoming;
  const missingSlice = limit ? filteredMissing.slice(0, limit) : filteredMissing;

  const books = limit ? response.books.slice(0, limit) : response.books;
  const series = limit ? response.series.slice(0, limit) : response.series;
  const authors = limit ? response.authors.slice(0, limit) : response.authors;
  const narrators = limit ? response.narrators.slice(0, limit) : response.narrators;

  const totalUpcomingBooks = Math.max(0, response.totalUpcomingBooks - removedUpcoming);
  const totalMissingBooks = Math.max(0, response.totalMissingBooks - removedMissing);
  const totalBooks = Math.max(response.totalBooks, response.books.length);
  const totalSeries = Math.max(response.totalSeries, response.series.length);
  const totalAuthors = Math.max(response.totalAuthors, response.authors.length);
  const totalNarrators = Math.max(response.totalNarrators, response.narrators.length);

  const entityLibraryIds: ServerSearchEntityLibraryIds = {
    series: new Map(response.series.map((s) => [s.id, s.libraryId])),
    authors: new Map(response.authors.map((a) => [a.id, a.libraryId])),
    narrators: new Map(response.narrators.map((n) => [n.id, n.libraryId])),
  };
  for (const m of [...upcomingSlice, ...missingSlice]) {
    if (m.seriesId && !entityLibraryIds.series.has(m.seriesId)) {
      entityLibraryIds.series.set(m.seriesId, m.libraryId);
    }
  }

  return {
    results: {
      books,
      totalBooks,
      upcomingBooks: upcomingSlice.map((e) => hydrateMissingBook(e, customSearchLinks)),
      totalUpcomingBooks,
      missingBooks: missingSlice.map((e) => hydrateMissingBook(e, customSearchLinks)),
      totalMissingBooks,
      series,
      totalSeries,
      authors,
      totalAuthors,
      narrators,
      totalNarrators,
      totalCount:
        totalBooks +
        totalUpcomingBooks +
        totalMissingBooks +
        totalSeries +
        totalAuthors +
        totalNarrators,
    },
    entityLibraryIds,
  };
}

export interface UseServerSearchOptions {
  bookLimit?: number;
  entityLimit?: number;
  debounceMs?: number;
  enabled?: boolean;
  refreshKey?: number;
}

export interface UseServerSearchResult {
  data: ServerSearchResponse | null;
  loading: boolean;
}

/**
 * Queries `/api/search` (server-side FTS5 + BM25 books + series/authors/narrators/missing)
 * with debouncing and AbortController cancellation. Returns `data: null` when offline,
 * disabled, or on error so callers seamlessly fall back to instant local search.
 */
export function useServerSearch(
  libraryId: string | null,
  rawQuery: string,
  options: UseServerSearchOptions = {}
): UseServerSearchResult {
  const {
    bookLimit = 200,
    entityLimit = 100,
    debounceMs = 150,
    enabled = true,
    refreshKey = 0,
  } = options;
  const trimmed = rawQuery.trim();
  const [data, setData] = useState<ServerSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled || !trimmed) {
      setData(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);

    const run = async () => {
      try {
        const res = await searchApi.search(
          {
            q: trimmed,
            libraryId: libraryId ?? undefined,
            bookLimit,
            entityLimit,
          },
          controller.signal
        );
        if (!controller.signal.aborted) {
          setData(res);
          setLoading(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          setLoading(false);
        }
      }
    };

    if (debounceMs <= 0) {
      void run();
      return () => {
        controller.abort();
      };
    }

    const timer = window.setTimeout(() => {
      void run();
    }, debounceMs);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [bookLimit, debounceMs, enabled, entityLimit, libraryId, refreshKey, trimmed]);

  return { data, loading };
}
