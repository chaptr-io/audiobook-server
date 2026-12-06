import type { LibrarySummary } from '../types/api';

const CACHED_LIBRARIES_STORAGE_KEY = 'audiobook_cached_libraries_v1';

export function readCachedLibraries(): LibrarySummary[] {
  try {
    const raw = localStorage.getItem(CACHED_LIBRARIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as LibrarySummary[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedLibraries(items: LibrarySummary[]): void {
  try {
    localStorage.setItem(CACHED_LIBRARIES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage errors
  }
}

export function clearCachedLibraries(): void {
  try {
    localStorage.removeItem(CACHED_LIBRARIES_STORAGE_KEY);
  } catch {
    // ignore
  }
}
