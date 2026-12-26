import type { BookSummary, LibrarySummary } from '../types/api';

export interface EntityLibraryResolvers {
  getSeriesLibraryId: (seriesId: string) => string | null;
  getAuthorLibraryId: (authorId: string) => string | null;
  getNarratorLibraryId: (narratorId: string) => string | null;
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
