import { useEffect, useState } from 'react';
import type { BookSummary } from '../types/api';
import { api } from './api';
import type { GlobalSearchResults } from './global-search';

export interface FtsBookSearchResponse {
  query: string;
  items: BookSummary[];
  total: number;
}

/**
 * Merges server FTS5 + BM25 book results into client-computed GlobalSearchResults,
 * preserving series/authors/narrators/upcoming/missing matches while upgrading books
 * to BM25 relevance order (including description matches).
 */
export function mergeFtsBookResults(
  localResults: GlobalSearchResults,
  fts: FtsBookSearchResponse | null,
  currentQuery: string,
  limitPerGroup?: number
): GlobalSearchResults {
  const normalizedCurrent = currentQuery.trim();
  if (!fts || !normalizedCurrent || fts.query !== normalizedCurrent) {
    return localResults;
  }

  const books = limitPerGroup && limitPerGroup > 0 ? fts.items.slice(0, limitPerGroup) : fts.items;
  const totalBooks = Math.max(fts.total, fts.items.length);
  const totalCount =
    totalBooks +
    localResults.totalUpcomingBooks +
    localResults.totalMissingBooks +
    localResults.totalSeries +
    localResults.totalAuthors +
    localResults.totalNarrators;

  return {
    ...localResults,
    books,
    totalBooks,
    totalCount,
  };
}

export interface UseFtsBookSearchOptions {
  limit?: number;
  debounceMs?: number;
  enabled?: boolean;
}

/**
 * Queries `/api/books?search=...&sort=relevance` (SQLite FTS5 + BM25) with debouncing
 * and AbortController cancellation. Returns null when offline, disabled, or on error
 * so callers seamlessly fall back to instant local search.
 */
export function useFtsBookSearch(
  libraryId: string | null,
  rawQuery: string,
  options: UseFtsBookSearchOptions = {}
): FtsBookSearchResponse | null {
  const { limit = 50, debounceMs = 150, enabled = true } = options;
  const trimmed = rawQuery.trim();
  const [result, setResult] = useState<FtsBookSearchResponse | null>(null);

  useEffect(() => {
    if (!enabled || !trimmed) {
      setResult(null);
      return;
    }

    const controller = new AbortController();
    const run = async () => {
      try {
        const res = await api.listBooks(
          {
            libraryId: libraryId ?? undefined,
            search: trimmed,
            sort: 'relevance',
            compact: true,
            includeOrgStatus: false,
            limit,
          },
          controller.signal
        );
        if (!controller.signal.aborted) {
          setResult({
            query: trimmed,
            items: res.items,
            total: res.total,
          });
        }
      } catch {
        // Offline or aborted: keep null so local client-side search remains active
        if (!controller.signal.aborted) {
          setResult(null);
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
  }, [debounceMs, enabled, libraryId, limit, trimmed]);

  return result;
}
