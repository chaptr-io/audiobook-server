import { describe, expect, it } from 'bun:test';
import {
  applyLibraryFiltersToSearchParams,
  extractLibraryFiltersFromSearchParams,
  getLibraryFiltersStorageKey,
  hasExplicitLibraryFilterParams,
  loadPersistedLibraryFilters,
  savePersistedLibraryFilters,
} from '../src/lib/library-filters';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('library-filters persistence', () => {
  it('detects explicit filter query params while ignoring sort-only params', () => {
    expect(hasExplicitLibraryFilterParams(new URLSearchParams())).toBe(false);
    expect(hasExplicitLibraryFilterParams(new URLSearchParams('sort=recent&dir=desc'))).toBe(false);
    expect(hasExplicitLibraryFilterParams(new URLSearchParams('type=series'))).toBe(true);
    expect(hasExplicitLibraryFilterParams(new URLSearchParams('organized=unorganized'))).toBe(true);
    expect(hasExplicitLibraryFilterParams(new URLSearchParams('file_meta=out_of_sync'))).toBe(true);
    expect(hasExplicitLibraryFilterParams(new URLSearchParams('filter=in_progress'))).toBe(true);
    expect(hasExplicitLibraryFilterParams(new URLSearchParams('genre=Fantasy'))).toBe(true);
  });

  it('extracts and validates filters, stripping admin-only filters for non-admins', () => {
    const params = new URLSearchParams(
      'type=series&author=Brandon+Sanderson&organized=unorganized&matched=unmatched&file_meta=out_of_sync&issue=sequence_gaps&filter=unread'
    );

    expect(extractLibraryFiltersFromSearchParams(params, true)).toEqual({
      type: 'series',
      author: 'Brandon Sanderson',
      organized: 'unorganized',
      matched: 'unmatched',
      file_meta: 'out_of_sync',
      issue: 'sequence_gaps',
      filter: 'unread',
    });

    expect(extractLibraryFiltersFromSearchParams(params, false)).toEqual({
      type: 'series',
      author: 'Brandon Sanderson',
      filter: 'unread',
    });

    const invalid = new URLSearchParams(
      'type=all&organized=bogus&matched=nope&file_meta=synced&issue=bad&filter=all'
    );
    expect(extractLibraryFiltersFromSearchParams(invalid, true)).toEqual({});
  });

  it('applies persisted filters onto URLSearchParams while preserving sort params', () => {
    const current = new URLSearchParams('sort=recent&dir=desc');
    const next = applyLibraryFiltersToSearchParams(
      current,
      { organized: 'unorganized', file_meta: 'out_of_sync', filter: 'unread', genre: 'Sci-Fi' },
      true
    );

    expect(next.get('sort')).toBe('recent');
    expect(next.get('dir')).toBe('desc');
    expect(next.get('organized')).toBe('unorganized');
    expect(next.get('file_meta')).toBe('out_of_sync');
    expect(next.get('filter')).toBe('unread');
    expect(next.get('genre')).toBe('Sci-Fi');
  });

  it('saves, loads, scopes per library, and removes storage key when cleared', () => {
    const storage = createMemoryStorage();

    savePersistedLibraryFilters(
      'lib-a',
      { organized: 'unorganized', author: 'Andy Weir' },
      storage
    );
    savePersistedLibraryFilters('lib-b', { matched: 'matched' }, storage);

    expect(loadPersistedLibraryFilters('lib-a', true, storage)).toEqual({
      organized: 'unorganized',
      author: 'Andy Weir',
    });
    expect(loadPersistedLibraryFilters('lib-a', false, storage)).toEqual({
      author: 'Andy Weir',
    });
    expect(loadPersistedLibraryFilters('lib-b', true, storage)).toEqual({
      matched: 'matched',
    });

    // Clearing all filters removes the storage entry cleanly
    savePersistedLibraryFilters('lib-a', {}, storage);
    expect(storage.map.has(getLibraryFiltersStorageKey('lib-a'))).toBe(false);
    expect(loadPersistedLibraryFilters('lib-a', true, storage)).toEqual({});
  });
});
