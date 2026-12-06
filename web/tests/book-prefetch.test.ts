import { describe, expect, it } from 'bun:test';
import { createBookPrefetcher } from '../src/lib/book-prefetch';
import type { BookDetail } from '../src/types/api';

function makeBookDetail(id: string): BookDetail {
  return { id, title: `Book ${id}` } as unknown as BookDetail;
}

describe('createBookPrefetcher', () => {
  it('deduplicates in-flight prefetch and getOrFetchBookDetail calls', async () => {
    let fetchCount = 0;
    let preloadCount = 0;
    let resolveFetch: ((value: BookDetail) => void) | null = null;
    const cache = new Map<string, BookDetail>();

    const prefetcher = createBookPrefetcher({
      fetchBook: () => {
        fetchCount += 1;
        return new Promise<BookDetail>((resolve) => {
          resolveFetch = resolve;
        });
      },
      preloadRoute: async () => {
        preloadCount += 1;
      },
      getCached: (key) => cache.get(key),
      setCached: (key, value) => cache.set(key, value),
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
    expect(cache.get('book:book-1')).toEqual(expected);
  });

  it('skips redundant speculative prefetch within freshness TTL and refetches after TTL', async () => {
    let fetchCount = 0;
    let clock = 1_000;
    const cache = new Map<string, BookDetail>();

    const prefetcher = createBookPrefetcher({
      fetchBook: async (id) => {
        fetchCount += 1;
        return makeBookDetail(id);
      },
      preloadRoute: async () => {},
      getCached: (key) => cache.get(key),
      setCached: (key, value) => cache.set(key, value),
      shouldSkip: () => false,
      now: () => clock,
      freshTtlMs: 10_000,
    });

    await prefetcher.getOrFetchBookDetail('book-2');
    expect(fetchCount).toBe(1);

    clock += 5_000;
    prefetcher.prefetchBookDetail('book-2');
    expect(fetchCount).toBe(1);

    clock += 10_000;
    prefetcher.prefetchBookDetail('book-2');
    await Promise.resolve();
    expect(fetchCount).toBe(2);
  });

  it('respects shouldSkip guard and supports cancelling scheduled hover prefetches', async () => {
    let fetchCount = 0;
    const cache = new Map<string, BookDetail>();

    const skippedPrefetcher = createBookPrefetcher({
      fetchBook: async (id) => {
        fetchCount += 1;
        return makeBookDetail(id);
      },
      preloadRoute: async () => {},
      getCached: (key) => cache.get(key),
      setCached: (key, value) => cache.set(key, value),
      shouldSkip: () => true,
    });

    skippedPrefetcher.prefetchBookDetail('book-3');
    expect(fetchCount).toBe(0);

    const activePrefetcher = createBookPrefetcher({
      fetchBook: async (id) => {
        fetchCount += 1;
        return makeBookDetail(id);
      },
      preloadRoute: async () => {},
      getCached: (key) => cache.get(key),
      setCached: (key, value) => cache.set(key, value),
      shouldSkip: () => false,
    });

    const cancel = activePrefetcher.scheduleBookDetailPrefetch('book-4', 30);
    cancel();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchCount).toBe(0);
  });
});
