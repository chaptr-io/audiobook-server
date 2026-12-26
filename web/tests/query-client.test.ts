import { afterEach, describe, expect, it } from 'bun:test';
import { readSessionDetail, writeSessionDetail } from '../src/lib/detail-session-cache';
import {
  appQueryClient,
  clearAppQueryCache,
  createAppQueryClient,
  DEFAULT_QUERY_GC_TIME_MS,
  DEFAULT_QUERY_STALE_TIME_MS,
  invalidateCatalogQueries,
  invalidateProgressQueries,
} from '../src/lib/query-client';
import { queryKeys } from '../src/lib/query-keys';

describe('query-client & query-keys', () => {
  afterEach(() => {
    clearAppQueryCache();
  });

  it('configures offline-safe and SSE-safe defaults on createAppQueryClient()', () => {
    const client = createAppQueryClient();
    const defaults = client.getDefaultOptions();

    expect(defaults.queries?.retry).toBe(false);
    expect(defaults.queries?.networkMode).toBe('always');
    expect(defaults.queries?.refetchOnWindowFocus).toBe(false);
    expect(defaults.queries?.refetchOnReconnect).toBe(false);
    expect(defaults.queries?.staleTime).toBe(DEFAULT_QUERY_STALE_TIME_MS);
    expect(defaults.queries?.gcTime).toBe(DEFAULT_QUERY_GC_TIME_MS);
    expect(defaults.mutations?.retry).toBe(false);
    expect(defaults.mutations?.networkMode).toBe('always');
    client.clear();
  });

  it('clearAppQueryCache() removes all cached queries from the singleton client', () => {
    appQueryClient.setQueryData(queryKeys.books.detail('book-1'), { id: 'book-1' });
    appQueryClient.setQueryData(queryKeys.inbox.count(), 4);
    expect(appQueryClient.getQueryData(queryKeys.books.detail('book-1'))).toEqual({ id: 'book-1' });
    expect(appQueryClient.getQueryData(queryKeys.inbox.count())).toBe(4);

    clearAppQueryCache();

    expect(appQueryClient.getQueryData(queryKeys.books.detail('book-1'))).toBeUndefined();
    expect(appQueryClient.getQueryData(queryKeys.inbox.count())).toBeUndefined();
  });

  it('produces distinct hierarchical keys across domains and versions', () => {
    expect(queryKeys.books.detail('b1')).toEqual(['books', 'detail', 'b1', null]);
    expect(queryKeys.books.detail('b1', 'v2')).toEqual(['books', 'detail', 'b1', 'v2']);
    expect(queryKeys.books.detailPrefix('b1')).toEqual(['books', 'detail', 'b1']);
    expect(queryKeys.series.detail('s1', 'lib-1')).not.toEqual(
      queryKeys.series.detail('s1', 'lib-2')
    );
    expect(queryKeys.home.releaseWindow('lib-1', 30, 30)).not.toEqual(
      queryKeys.home.releaseWindow(null, 30, 'all')
    );
    expect(queryKeys.stats.preferences()).toEqual(['stats', 'preferences']);
    expect(queryKeys.organize.preview('k1')).toEqual(['organize', 'preview', 'k1']);
  });

  it('invalidateProgressQueries invalidates home, stats, series, narrators, collections, book details, and session cache', () => {
    appQueryClient.setQueryData(queryKeys.home.allInProgress(), []);
    appQueryClient.setQueryData(queryKeys.stats.mine('lib-1', 'UTC'), { ok: true });
    appQueryClient.setQueryData(queryKeys.series.detail('s1', 'lib-1'), { id: 's1' });
    appQueryClient.setQueryData(queryKeys.narrators.detail('n1', 'lib-1'), { id: 'n1' });
    appQueryClient.setQueryData(queryKeys.collections.detail('c1'), { id: 'c1' });
    appQueryClient.setQueryData(queryKeys.books.detail('b1'), { id: 'b1' });
    writeSessionDetail('series:s1:lib-1', { id: 's1' });

    invalidateProgressQueries(['b1']);

    expect(appQueryClient.getQueryState(queryKeys.home.allInProgress())?.isInvalidated).toBe(true);
    expect(appQueryClient.getQueryState(queryKeys.stats.mine('lib-1', 'UTC'))?.isInvalidated).toBe(
      true
    );
    expect(
      appQueryClient.getQueryState(queryKeys.series.detail('s1', 'lib-1'))?.isInvalidated
    ).toBe(true);
    expect(
      appQueryClient.getQueryState(queryKeys.narrators.detail('n1', 'lib-1'))?.isInvalidated
    ).toBe(true);
    expect(appQueryClient.getQueryState(queryKeys.collections.detail('c1'))?.isInvalidated).toBe(
      true
    );
    expect(appQueryClient.getQueryState(queryKeys.books.detail('b1'))?.isInvalidated).toBe(true);
    expect(readSessionDetail('series:s1:lib-1')).toBeUndefined();
  });

  it('invalidateCatalogQueries invalidates cached organize previews', () => {
    appQueryClient.setQueryData(queryKeys.organize.preview('payload-key'), { totalBooks: 1 });
    invalidateCatalogQueries();
    expect(
      appQueryClient.getQueryState(queryKeys.organize.preview('payload-key'))?.isInvalidated
    ).toBe(true);
  });
});
