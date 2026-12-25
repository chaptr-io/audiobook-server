import { useEffect, useState } from 'react';
import type {
  AuthorSummary,
  BookSummary,
  LibrarySummary,
  NarratorSummary,
  SeriesSummary,
} from '../types/api';
import { booksApi } from './api/books';
import { browseApi } from './api/browse';

export interface AllLibrariesSearchCatalog {
  books: BookSummary[];
  seriesList: SeriesSummary[];
  authorsList: AuthorSummary[];
  narratorsList: NarratorSummary[];
}

export interface EntityLibraryResolvers {
  getSeriesLibraryId: (seriesId: string) => string | null;
  getAuthorLibraryId: (authorId: string) => string | null;
  getNarratorLibraryId: (narratorId: string) => string | null;
}

interface CacheEntry {
  key: string;
  data: AllLibrariesSearchCatalog;
}

let cachedCatalog: CacheEntry | null = null;
let inFlightKey: string | null = null;
let inFlightPromise: Promise<AllLibrariesSearchCatalog> | null = null;

export function clearAllLibrariesSearchCache(): void {
  cachedCatalog = null;
  inFlightKey = null;
  inFlightPromise = null;
}

async function fetchAllLibrariesCatalog(cacheKey: string): Promise<AllLibrariesSearchCatalog> {
  if (cachedCatalog?.key === cacheKey) {
    return cachedCatalog.data;
  }
  if (inFlightKey === cacheKey && inFlightPromise) {
    return inFlightPromise;
  }

  const promise = Promise.all([
    booksApi.listAllBooks({}),
    browseApi.listSeries(),
    browseApi.listAuthors(),
    browseApi.listNarrators(),
  ])
    .then(([booksRes, seriesRes, authorsRes, narratorsRes]): AllLibrariesSearchCatalog => {
      const data: AllLibrariesSearchCatalog = {
        books: booksRes.items,
        seriesList: seriesRes.items,
        authorsList: authorsRes.items,
        narratorsList: narratorsRes.items,
      };
      cachedCatalog = { key: cacheKey, data };
      return data;
    })
    .finally(() => {
      if (inFlightKey === cacheKey) {
        inFlightKey = null;
        inFlightPromise = null;
      }
    });

  inFlightKey = cacheKey;
  inFlightPromise = promise;
  return promise;
}

/**
 * Resolves the best target libraryId for a series, author, or narrator when
 * searching across multiple libraries. Prefers `activeLibraryId` when the
 * entity exists there; otherwise returns the first library containing a book
 * for that entity.
 */
export function buildEntityLibraryResolvers(
  allBooks: BookSummary[],
  activeLibraryId: string | null
): EntityLibraryResolvers {
  const seriesLibs = new Map<string, Set<string>>();
  const authorLibs = new Map<string, Set<string>>();
  const narratorLibs = new Map<string, Set<string>>();

  const addLib = (map: Map<string, Set<string>>, entityId: string, libId: string) => {
    let set = map.get(entityId);
    if (!set) {
      set = new Set<string>();
      map.set(entityId, set);
    }
    set.add(libId);
  };

  for (const book of allBooks) {
    if (!book.libraryId) continue;
    for (const s of book.seriesList) {
      addLib(seriesLibs, s.id, book.libraryId);
    }
    for (const a of book.authors) {
      addLib(authorLibs, a.id, book.libraryId);
    }
    for (const n of book.narrators) {
      addLib(narratorLibs, n.id, book.libraryId);
    }
  }

  const resolve = (map: Map<string, Set<string>>, id: string): string | null => {
    const libs = map.get(id);
    if (!libs || libs.size === 0) return activeLibraryId;
    if (activeLibraryId && libs.has(activeLibraryId)) return activeLibraryId;
    return libs.values().next().value ?? activeLibraryId;
  };

  return {
    getSeriesLibraryId: (id) => resolve(seriesLibs, id),
    getAuthorLibraryId: (id) => resolve(authorLibs, id),
    getNarratorLibraryId: (id) => resolve(narratorLibs, id),
  };
}

export function buildLibraryNameMap(libraries: LibrarySummary[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const lib of libraries) {
    map.set(lib.id, lib.name);
  }
  return map;
}

export interface UseAllLibrariesSearchDataResult {
  catalog: AllLibrariesSearchCatalog | null;
  loading: boolean;
}

/**
 * Lazily fetches and caches books, series, authors, and narrators across all
 * accessible libraries when cross-library search is enabled.
 */
export function useAllLibrariesSearchData(params: {
  enabled: boolean;
  refreshKey: number;
  libraries: LibrarySummary[];
}): UseAllLibrariesSearchDataResult {
  const { enabled, refreshKey, libraries } = params;
  const libraryIdsKey = libraries.map((l) => l.id).join(',');
  const cacheKey = `${refreshKey}:${libraryIdsKey}`;

  const [catalog, setCatalog] = useState<AllLibrariesSearchCatalog | null>(() =>
    cachedCatalog?.key === cacheKey ? cachedCatalog.data : null
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled || libraries.length <= 1) {
      setLoading(false);
      return;
    }

    if (cachedCatalog?.key === cacheKey) {
      setCatalog(cachedCatalog.data);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    void fetchAllLibrariesCatalog(cacheKey)
      .then((data) => {
        if (!cancelled) {
          setCatalog(data);
        }
      })
      .catch(() => {
        // Offline or transient error: keep existing catalog/fallback
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, enabled, libraries.length]);

  return { catalog, loading };
}
