import { describe, expect, it } from 'bun:test';
import {
  applyLibraryFiltersToSearchParams,
  extractLibraryFiltersFromSearchParams,
  formatLibraryCodecFilterParam,
  getLibraryFiltersStorageKey,
  hasExplicitLibraryFilterParams,
  loadPersistedLibraryFilters,
  matchesBookCodecFilter,
  matchesBookRatingFilter,
  parseLibraryCodecFilterParam,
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

  it('matches books against rating filter buckets and persists rating filter', () => {
    expect(matchesBookRatingFilter({ rating: 4.8 }, '4.5_plus')).toBe(true);
    expect(matchesBookRatingFilter({ rating: 4.4 }, '4.5_plus')).toBe(false);
    expect(matchesBookRatingFilter({ rating: 4.2 }, '4_plus')).toBe(true);
    expect(matchesBookRatingFilter({ rating: 3.5 }, '3.5_plus')).toBe(true);
    expect(matchesBookRatingFilter({ rating: 3.0 }, '3_plus')).toBe(true);
    expect(matchesBookRatingFilter({ rating: 2.9 }, 'below_3')).toBe(true);
    expect(matchesBookRatingFilter({ rating: null }, 'below_3')).toBe(false);
    expect(matchesBookRatingFilter({ rating: null }, 'unrated')).toBe(true);
    expect(matchesBookRatingFilter({ rating: 0 }, 'unrated')).toBe(true);
    expect(matchesBookRatingFilter({ rating: 4.1 }, 'unrated')).toBe(false);

    const params = new URLSearchParams('rating=4.5_plus');
    expect(hasExplicitLibraryFilterParams(params)).toBe(true);
    expect(extractLibraryFiltersFromSearchParams(params, false)).toEqual({ rating: '4.5_plus' });

    const applied = applyLibraryFiltersToSearchParams(
      new URLSearchParams('sort=rating'),
      { rating: '4_plus' },
      false
    );
    expect(applied.get('sort')).toBe('rating');
    expect(applied.get('rating')).toBe('4_plus');
  });

  it('parses, matches, persists, and admin-gates multi-select audio codec filters', () => {
    expect(parseLibraryCodecFilterParam('AAC, mp3, aac, , unknown')).toEqual([
      'aac',
      'mp3',
      'unknown',
    ]);
    expect(formatLibraryCodecFilterParam(['AAC', 'mp3', 'aac'])).toBe('aac,mp3');
    expect(formatLibraryCodecFilterParam([])).toBeNull();

    expect(matchesBookCodecFilter({ audioCodec: 'opus' }, [])).toBe(true);
    expect(matchesBookCodecFilter({ audioCodec: 'AAC' }, ['aac', 'mp3'])).toBe(true);
    expect(matchesBookCodecFilter({ audioCodec: 'opus' }, ['aac', 'mp3'])).toBe(false);
    expect(matchesBookCodecFilter({ audioCodec: null }, ['unknown'])).toBe(true);
    expect(matchesBookCodecFilter({ audioCodec: '   ' }, ['unknown'])).toBe(true);
    expect(matchesBookCodecFilter({ audioCodec: 'flac' }, ['unknown'])).toBe(false);

    const params = new URLSearchParams('codec=AAC,mp3,aac&filter=unread');
    expect(hasExplicitLibraryFilterParams(params)).toBe(true);
    expect(extractLibraryFiltersFromSearchParams(params, true)).toEqual({
      codec: ['aac', 'mp3'],
      filter: 'unread',
    });
    // Non-admins have codec filter stripped
    expect(extractLibraryFiltersFromSearchParams(params, false)).toEqual({
      filter: 'unread',
    });

    const appliedAdmin = applyLibraryFiltersToSearchParams(
      new URLSearchParams('sort=title'),
      { codec: ['aac', 'mp3'] },
      true
    );
    expect(appliedAdmin.get('sort')).toBe('title');
    expect(appliedAdmin.get('codec')).toBe('aac,mp3');

    const appliedNonAdmin = applyLibraryFiltersToSearchParams(
      new URLSearchParams('codec=aac'),
      { codec: ['aac', 'mp3'] },
      false
    );
    expect(appliedNonAdmin.has('codec')).toBe(false);

    const storage = createMemoryStorage();
    savePersistedLibraryFilters('lib-codec', { codec: ['aac', 'mp3'] }, storage);
    expect(loadPersistedLibraryFilters('lib-codec', true, storage)).toEqual({
      codec: ['aac', 'mp3'],
    });
    expect(loadPersistedLibraryFilters('lib-codec', false, storage)).toEqual({});
  });

  it('persists and restores myRating library filter across navigation', () => {
    const params = new URLSearchParams('myRating=5&filter=unread');
    expect(extractLibraryFiltersFromSearchParams(params, false)).toEqual({
      myRating: '5',
      filter: 'unread',
    });

    const applied = applyLibraryFiltersToSearchParams(
      new URLSearchParams('sort=title'),
      { myRating: 'has_review' },
      false
    );
    expect(applied.get('myRating')).toBe('has_review');

    const storage = createMemoryStorage();
    savePersistedLibraryFilters('lib-rating', { myRating: 'rated' }, storage);
    expect(loadPersistedLibraryFilters('lib-rating', false, storage)).toEqual({
      myRating: 'rated',
    });
  });
});
