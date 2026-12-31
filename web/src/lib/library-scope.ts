export type DetailLibraryScope = 'current' | 'all';

export function readStoredDetailLibraryScope(storageKey: string): DetailLibraryScope {
  try {
    return localStorage.getItem(storageKey) === 'current' ? 'current' : 'all';
  } catch {
    return 'all';
  }
}

export function writeStoredDetailLibraryScope(storageKey: string, scope: DetailLibraryScope): void {
  try {
    localStorage.setItem(storageKey, scope);
  } catch {
    // Ignore storage errors
  }
}
