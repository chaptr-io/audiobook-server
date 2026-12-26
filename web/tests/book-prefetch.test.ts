import { describe, expect, it } from 'bun:test';
import { createBookPrefetcher } from '../src/lib/book-prefetch';
import { queryKeys } from '../src/lib/query-keys';
import type { BookDetail } from '../src/types/api';
import { createTestQueryClient } from './helpers/query-test-utils';

function makeBookDetail(id: string): BookDetail {
  return { id, title: `Book ${id}` } as unknown as BookDetail;
}

describe('createBookPrefetcher', () => {
  it('deduplicates in-flight prefetch and getOrFetchBookDetail calls via QueryClient', async () => {
    let fetchCount = 0;
    let preloadCount = 0;
    let resolveFetch: ((value: BookDetail) => void) | null = null;
    const queryClient = createTestQueryClient();

    const prefetcher = createBookPrefetcher({
      queryClient,
      fetchBook: () => {
        fetchCount += 1;
        return new Promise<BookDetail>((resolve) => {
          resolveFetch = resolve;
        });
      },
      preloadRoute: async () => {
        preloadCount += 1;
      },
      shouldSkip: () => false,
    });

    prefetcher.prefetchBookDetail('book-1');
    const detailPromise = prefetcher.getOrFetchBookDetail('book-1');

    expect(fetchCount).toBe(1);
    expect(preloadCount).toBe(1);

    const expected = makeBookDetail('book-1');
    resolveFetch!(expected);
    const result = await detailPromise;

    expect(result).toEqual(expected);
    expect(queryClient.getQueryData(queryKeys.books.detail('book-1'))).toEqual(expected);
    queryClient.clear();
  });

  it('skips redundant speculative prefetch within freshness TTL and refetches after TTL', async () => {
    let fetchCount = 0;
    const queryClient = createTestQueryClient();

    const prefetcher = createBookPrefetcher({
      queryClient,
      fetchBook: async (id) => {
        fetchCount += 1;
        return makeBookDetail(id);
      },
      preloadRoute: async () => {},
      shouldSkip: () => false,
      freshTtlMs: 50,
    });

    await prefetcher.getOrFetchBookDetail('book-2');
    expect(fetchCount).toBe(1);

    // Within TTL: skipped
    prefetcher.prefetchBookDetail('book-2');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetchCount).toBe(1);

    // After TTL: refetches
    await new Promise((resolve) => setTimeout(resolve, 60));
    prefetcher.prefetchBookDetail('book-2');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetchCount).toBe(2);
    queryClient.clear();
  });

  it('respects shouldSkip guard and supports cancelling scheduled hover prefetches', async () => {
    let fetchCount = 0;
    const queryClient = createTestQueryClient();

    const skippedPrefetcher = createBookPrefetcher({
      queryClient,
      fetchBook: async (id) => {
        fetchCount += 1;
        return makeBookDetail(id);
      },
      preloadRoute: async () => {},
      shouldSkip: () => true,
    });

    skippedPrefetcher.prefetchBookDetail('book-3');
    expect(fetchCount).toBe(0);

    const activePrefetcher = createBookPrefetcher({
      queryClient,
      fetchBook: async (id) => {
        fetchCount += 1;
        return makeBookDetail(id);
      },
      preloadRoute: async () => {},
      shouldSkip: () => false,
    });

    const cancel = activePrefetcher.scheduleBookDetailPrefetch('book-4', 30);
    cancel();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchCount).toBe(0);
    queryClient.clear();
  });
});
