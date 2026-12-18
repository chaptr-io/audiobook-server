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

  it('persists and restores book, series, author, and narrator details in sessionStorage', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };

    try {
      const writer = createDetailCache(20, { persistBookDetailsInSession: true });
      writer.set('book:b1', { id: 'b1', title: 'Book One' });
      writer.set('series:lib1:s1', { id: 's1', name: 'Dungeon Crawler Carl' });
      writer.set('author:lib1:a1', { id: 'a1', name: 'Matt Dinniman' });
      writer.set('narrator:lib1:n1', { id: 'n1', name: 'Jeff Hays' });
      writer.set('stats:overview', { totalSeconds: 123 });

      // Simulate a full page reload with a fresh in-memory cache
      const reader = createDetailCache(20, { persistBookDetailsInSession: true });
      expect(reader.get('book:b1')).toEqual({ id: 'b1', title: 'Book One' });
      expect(reader.get('series:lib1:s1')).toEqual({ id: 's1', name: 'Dungeon Crawler Carl' });
      expect(reader.get('author:lib1:a1')).toEqual({ id: 'a1', name: 'Matt Dinniman' });
      expect(reader.get('narrator:lib1:n1')).toEqual({ id: 'n1', name: 'Jeff Hays' });
      // Non-detail keys are not persisted
      expect(reader.get('stats:overview')).toBeUndefined();

      // Exact invalidation removes persisted series key
      reader.invalidate('series:lib1:s1');
      const afterExact = createDetailCache(20, { persistBookDetailsInSession: true });
      expect(afterExact.get('series:lib1:s1')).toBeUndefined();
      expect(afterExact.get('author:lib1:a1')).toEqual({ id: 'a1', name: 'Matt Dinniman' });

      // Prefix invalidation removes persisted author keys
      afterExact.invalidate('author:', { prefix: true });
      const afterPrefix = createDetailCache(20, { persistBookDetailsInSession: true });
      expect(afterPrefix.get('author:lib1:a1')).toBeUndefined();
      expect(afterPrefix.get('narrator:lib1:n1')).toEqual({ id: 'n1', name: 'Jeff Hays' });

      // Clear wipes sessionStorage
      afterPrefix.clear();
      const afterClear = createDetailCache(20, { persistBookDetailsInSession: true });
      expect(afterClear.get('book:b1')).toBeUndefined();
      expect(afterClear.get('narrator:lib1:n1')).toBeUndefined();
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});
