import { describe, expect, it } from 'bun:test';
import { createDetailCache } from '../src/lib/detail-cache';

describe('detail-cache', () => {
  it('stores and retrieves cached detail entries', () => {
    const cache = createDetailCache(5);
    expect(cache.get('book:1')).toBeUndefined();

    cache.set('book:1', { id: '1', title: 'Dune' });
    expect(cache.get<{ id: string; title: string }>('book:1')).toEqual({
      id: '1',
      title: 'Dune',
    });
    expect(cache.size()).toBe(1);
  });

  it('evicts the least recently used entry when exceeding maxEntries', () => {
    const cache = createDetailCache(3);
    cache.set('k1', 1);
    cache.set('k2', 2);
    cache.set('k3', 3);

    // Accessing k1 refreshes its recency, so k2 becomes the oldest
    expect(cache.get<number>('k1')).toBe(1);

    cache.set('k4', 4);
    expect(cache.size()).toBe(3);
    expect(cache.get('k2')).toBeUndefined();
    expect(cache.get<number>('k1')).toBe(1);
    expect(cache.get<number>('k3')).toBe(3);
    expect(cache.get<number>('k4')).toBe(4);
  });

  it('supports exact and prefix invalidation and full clear', () => {
    const cache = createDetailCache(10);
    cache.set('book:1', 'b1');
    cache.set('book:2', 'b2');
    cache.set('author:lib1:a1', 'a1');
    cache.set('author:lib1:a2', 'a2');

    cache.invalidate('book:1');
    expect(cache.get('book:1')).toBeUndefined();
    expect(cache.get('book:2')).toBe('b2');

    cache.invalidate('author:lib1:', { prefix: true });
    expect(cache.get('author:lib1:a1')).toBeUndefined();
    expect(cache.get('author:lib1:a2')).toBeUndefined();
    expect(cache.size()).toBe(1);

    cache.clear();
    expect(cache.size()).toBe(0);
  });
});
