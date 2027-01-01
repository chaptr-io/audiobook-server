import { api } from './api';

const LIBRARY_NAMES_CACHE_TTL_MS = 60_000;

export interface CachedLibraryNames {
  fetchedAt: number;
  narrators: string[];
  authors: string[];
}

let cachedLibraryNames: CachedLibraryNames | null = null;
let inflightLibraryNamesPromise: Promise<CachedLibraryNames | null> | null = null;

export function loadCachedLibraryNames(): Promise<CachedLibraryNames | null> {
  if (
    cachedLibraryNames &&
    Date.now() - cachedLibraryNames.fetchedAt < LIBRARY_NAMES_CACHE_TTL_MS
  ) {
    return Promise.resolve(cachedLibraryNames);
  }
  if (inflightLibraryNamesPromise) {
    return inflightLibraryNamesPromise;
  }
  inflightLibraryNamesPromise = Promise.all([api.listNarrators(), api.listAuthors()])
    .then(([narratorsRes, authorsRes]) => {
      const next: CachedLibraryNames = {
        fetchedAt: Date.now(),
        narrators: (narratorsRes.items ?? []).map((n) => n.name),
        authors: (authorsRes.items ?? []).map((a) => a.name),
      };
      cachedLibraryNames = next;
      return next;
    })
    .catch(() => cachedLibraryNames)
    .finally(() => {
      inflightLibraryNamesPromise = null;
    });
  return inflightLibraryNamesPromise;
}

export function getCachedLibraryNamesSnapshot(): CachedLibraryNames | null {
  return cachedLibraryNames;
}

export function isLibraryNamesCacheFresh(now = Date.now()): boolean {
  return Boolean(
    cachedLibraryNames && now - cachedLibraryNames.fetchedAt < LIBRARY_NAMES_CACHE_TTL_MS
  );
}

export function clearAudioIdentifyLibraryNamesCache(): void {
  cachedLibraryNames = null;
  inflightLibraryNamesPromise = null;
}
