import { afterEach, describe, expect, it } from 'bun:test';
import {
  appQueryClient,
  clearAppQueryCache,
  createAppQueryClient,
  DEFAULT_QUERY_GC_TIME_MS,
  DEFAULT_QUERY_STALE_TIME_MS,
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
  });
});
