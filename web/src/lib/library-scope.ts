export type DetailLibraryScope = 'current' | 'all';

export function readStoredDetailLibraryScope(storageKey: string): DetailLibraryScope {
  try {
    return localStorage.getItem(storageKey) === 'all' ? 'all' : 'current';
  } catch {
    return 'current';
  }
}

export function writeStoredDetailLibraryScope(storageKey: string, scope: DetailLibraryScope): void {
  try {
    localStorage.setItem(storageKey, scope);
  } catch {
    // Ignore storage errors
  }
}
