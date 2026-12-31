import { describe, expect, it } from 'bun:test';
import {
  computeIsWorkspaceLoading,
  isLibraryDetailRoute,
  type WorkspaceLoadingParams,
} from '../src/lib/library-routes';

function baseParams(overrides: Partial<WorkspaceLoadingParams> = {}): WorkspaceLoadingParams {
  return {
    pathname: '/library/litrpg/series/series-1',
    loading: false,
    activeLibraryId: 'litrpg',
    loadedLibraryId: 'litrpg',
    hasFullLibraryData: false,
    hasActiveLibrary: true,
    librariesLoaded: true,
    hasCachedAuthors: false,
    hasCachedNarrators: false,
    hasError: false,
    ...overrides,
  };
}

describe('isLibraryDetailRoute', () => {
  it('matches library-scoped series, author, and narrator detail routes', () => {
    expect(isLibraryDetailRoute('/library/litrpg/series/abc')).toBe(true);
    expect(isLibraryDetailRoute('/library/litrpg/series/abc/')).toBe(true);
    expect(isLibraryDetailRoute('/library/litrpg/authors/a1')).toBe(true);
    expect(isLibraryDetailRoute('/library/litrpg/narrators/n1')).toBe(true);
  });

  it('does not match list, home, or non-library routes', () => {
    expect(isLibraryDetailRoute('/')).toBe(false);
    expect(isLibraryDetailRoute('/library/litrpg')).toBe(false);
    expect(isLibraryDetailRoute('/library/litrpg/books')).toBe(false);
    expect(isLibraryDetailRoute('/library/litrpg/authors')).toBe(false);
    expect(isLibraryDetailRoute('/library/litrpg/narrators')).toBe(false);
    expect(isLibraryDetailRoute('/library/litrpg/search')).toBe(false);
    expect(isLibraryDetailRoute('/books/b1')).toBe(false);
  });
});

describe('computeIsWorkspaceLoading', () => {
  it('does not block series, author, or narrator detail routes on full-library loading', () => {
    for (const pathname of [
      '/library/litrpg/series/s1',
      '/library/litrpg/authors/a1',
      '/library/litrpg/narrators/n1',
    ]) {
      expect(
        computeIsWorkspaceLoading(
          baseParams({
            pathname,
            loading: true,
            loadedLibraryId: null,
            hasFullLibraryData: false,
            hasActiveLibrary: false,
            librariesLoaded: false,
          })
        )
      ).toBe(false);
    }
  });

  it('does not block non-library routes even when library books are loading', () => {
    for (const pathname of ['/books/b1', '/collections/c1', '/stats', '/settings']) {
      expect(
        computeIsWorkspaceLoading(
          baseParams({
            pathname,
            loading: true,
            loadedLibraryId: null,
            hasFullLibraryData: false,
          })
        )
      ).toBe(false);
    }
  });

  it('blocks books and search routes until full library data is loaded', () => {
    expect(
      computeIsWorkspaceLoading(
        baseParams({ pathname: '/library/litrpg/books', hasFullLibraryData: false })
      )
    ).toBe(true);
    expect(
      computeIsWorkspaceLoading(
        baseParams({ pathname: '/library/litrpg/books', hasFullLibraryData: true })
      )
    ).toBe(false);
    expect(
      computeIsWorkspaceLoading(
        baseParams({ pathname: '/library/litrpg/search', hasFullLibraryData: false })
      )
    ).toBe(true);
  });

  it('allows authors and narrators list routes to render immediately when cached for the active library', () => {
    expect(
      computeIsWorkspaceLoading(
        baseParams({
          pathname: '/library/litrpg/authors',
          hasFullLibraryData: false,
          hasCachedAuthors: true,
        })
      )
    ).toBe(false);
    expect(
      computeIsWorkspaceLoading(
        baseParams({
          pathname: '/library/litrpg/authors',
          hasFullLibraryData: false,
          hasCachedAuthors: false,
        })
      )
    ).toBe(true);
    expect(
      computeIsWorkspaceLoading(
        baseParams({
          pathname: '/library/litrpg/narrators',
          hasFullLibraryData: false,
          hasCachedNarrators: true,
        })
      )
    ).toBe(false);
  });

  it('allows home route to render from partial home snapshot without full library data', () => {
    expect(
      computeIsWorkspaceLoading(
        baseParams({ pathname: '/library/litrpg', hasFullLibraryData: false })
      )
    ).toBe(false);
    expect(
      computeIsWorkspaceLoading(
        baseParams({ pathname: '/library/litrpg', loadedLibraryId: 'other-lib' })
      )
    ).toBe(true);
  });

  it('does not block /library/:id/books when All Libraries mode is enabled and libraries are known', () => {
    expect(
      computeIsWorkspaceLoading(
        baseParams({
          pathname: '/library/litrpg/books',
          loading: true,
          loadedLibraryId: null,
          hasFullLibraryData: false,
          hasActiveLibrary: true,
          librariesLoaded: false,
          isAllLibrariesBooksRoute: true,
        })
      )
    ).toBe(false);
    expect(
      computeIsWorkspaceLoading(
        baseParams({
          pathname: '/library/litrpg/books',
          loading: true,
          loadedLibraryId: null,
          hasFullLibraryData: false,
          hasActiveLibrary: false,
          librariesLoaded: false,
          isAllLibrariesBooksRoute: true,
        })
      )
    ).toBe(true);
    expect(
      computeIsWorkspaceLoading(
        baseParams({
          pathname: '/library/litrpg/search',
          loading: true,
          loadedLibraryId: null,
          hasFullLibraryData: false,
          hasActiveLibrary: true,
          librariesLoaded: true,
          isAllLibrariesBooksRoute: true,
        })
      )
    ).toBe(true);
  });

  it('never blocks when an error is present', () => {
    expect(
      computeIsWorkspaceLoading(
        baseParams({
          pathname: '/library/litrpg/books',
          loading: true,
          hasFullLibraryData: false,
          hasError: true,
        })
      )
    ).toBe(false);
  });
});
