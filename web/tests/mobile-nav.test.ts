import { describe, expect, it } from 'bun:test';
import { getExactTopLevelNavKey, getNavPages } from '../src/lib/library-routes';
import { isMoreNavActive, partitionMobileNavPages } from '../src/lib/mobile-nav';

describe('mobile-nav helpers', () => {
  it('partitions standard user nav pages into 4 primary tabs and overflow items', () => {
    const pages = getNavPages('lib-1', false, true);
    const { primary, overflow } = partitionMobileNavPages(pages);

    expect(primary.map((p) => p.key)).toEqual(['home', 'library', 'authors', 'collections']);
    expect(overflow.map((p) => p.key)).toEqual(['narrators', 'stats', 'downloads']);
  });

  it('includes inbox and issues in overflow for admins based on issue count', () => {
    const adminNoIssues = partitionMobileNavPages(getNavPages('lib-1', true, false));
    expect(adminNoIssues.primary.map((p) => p.key)).toEqual([
      'home',
      'library',
      'authors',
      'collections',
    ]);
    expect(adminNoIssues.overflow.map((p) => p.key)).toEqual([
      'narrators',
      'stats',
      'downloads',
      'inbox',
      'history',
      'recycle-bin',
    ]);

    const adminWithIssues = partitionMobileNavPages(getNavPages('lib-1', true, true));
    expect(adminWithIssues.overflow.map((p) => p.key)).toEqual([
      'narrators',
      'stats',
      'downloads',
      'inbox',
      'issues',
      'history',
      'recycle-bin',
    ]);
  });

  it('detects when the active nav key belongs to the More sheet', () => {
    const { overflow } = partitionMobileNavPages(getNavPages('lib-1', true, true));

    expect(isMoreNavActive(null, overflow)).toBe(false);
    expect(isMoreNavActive('home', overflow)).toBe(false);
    expect(isMoreNavActive('library', overflow)).toBe(false);
    expect(isMoreNavActive('authors', overflow)).toBe(false);
    expect(isMoreNavActive('collections', overflow)).toBe(false);

    expect(isMoreNavActive('narrators', overflow)).toBe(true);
    expect(isMoreNavActive('stats', overflow)).toBe(true);
    expect(isMoreNavActive('downloads', overflow)).toBe(true);
    expect(isMoreNavActive('inbox', overflow)).toBe(true);
    expect(isMoreNavActive('issues', overflow)).toBe(true);
  });

  it('matches exact top-level routes and excludes detail and settings routes', () => {
    expect(getExactTopLevelNavKey('/', false)).toBe('home');
    expect(getExactTopLevelNavKey('/library/main/', false)).toBe('home');
    expect(getExactTopLevelNavKey('/library/main/books', false)).toBe('library');
    expect(getExactTopLevelNavKey('/library/main/series/', false)).toBeNull();
    expect(getExactTopLevelNavKey('/library/main/authors', false)).toBe('authors');
    expect(getExactTopLevelNavKey('/library/main/narrators', false)).toBe('narrators');
    expect(getExactTopLevelNavKey('/stats', false)).toBe('stats');
    expect(getExactTopLevelNavKey('/collections', false)).toBe('collections');
    expect(getExactTopLevelNavKey('/downloads', false)).toBe('downloads');
    expect(getExactTopLevelNavKey('/inbox', true)).toBe('inbox');
    expect(getExactTopLevelNavKey('/inbox', false)).toBeNull();
    expect(getExactTopLevelNavKey('/library/main/issues', true)).toBe('issues');
    expect(getExactTopLevelNavKey('/library/main/issues', false)).toBeNull();
    expect(getExactTopLevelNavKey('/issues', true)).toBe('issues');
    expect(getExactTopLevelNavKey('/issues', false)).toBeNull();

    // Detail & settings pages must return null
    expect(getExactTopLevelNavKey('/books/book-1', true)).toBeNull();
    expect(getExactTopLevelNavKey('/library/main/series/s-1', true)).toBeNull();
    expect(getExactTopLevelNavKey('/library/main/authors/a-1', true)).toBeNull();
    expect(getExactTopLevelNavKey('/library/main/narrators/n-1', true)).toBeNull();
    expect(getExactTopLevelNavKey('/series/s-1', true)).toBeNull();
    expect(getExactTopLevelNavKey('/stats/2026', false)).toBeNull();
    expect(getExactTopLevelNavKey('/settings', false)).toBeNull();
    expect(getExactTopLevelNavKey('/admin', true)).toBeNull();
    expect(getExactTopLevelNavKey('/settings/libraries', true)).toBeNull();
    expect(getExactTopLevelNavKey('/changelog', true)).toBeNull();
  });
});
