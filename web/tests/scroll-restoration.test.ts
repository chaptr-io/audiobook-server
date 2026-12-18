import { describe, expect, it } from 'bun:test';
import {
  decodeHashTargetId,
  pathnameScrollKey,
  resolveScrollAction,
  ScrollPositionStore,
  shouldRememberPathnameScroll,
} from '../src/lib/scroll-restoration';

function createMockStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe('decodeHashTargetId', () => {
  it('returns null for empty or bare hash', () => {
    expect(decodeHashTargetId('')).toBeNull();
    expect(decodeHashTargetId('#')).toBeNull();
  });

  it('decodes standard and percent-encoded hash targets', () => {
    expect(decodeHashTargetId('#chapters')).toBe('chapters');
    expect(decodeHashTargetId('#my%20section')).toBe('my section');
  });

  it('falls back to raw slice on malformed percent-encoding', () => {
    expect(decodeHashTargetId('#%E0%A4%A')).toBe('%E0%A4%A');
  });
});

describe('resolveScrollAction', () => {
  it('returns noop on initial mount regardless of navigation type', () => {
    expect(
      resolveScrollAction({
        prevPathname: null,
        nextPathname: '/library/lib-1/books',
        navigationType: 'POP',
        savedY: 500,
        hash: '',
      })
    ).toEqual({ type: 'noop' });

    expect(
      resolveScrollAction({
        prevPathname: null,
        nextPathname: '/library/lib-1/books',
        navigationType: 'PUSH',
        savedY: undefined,
        hash: '#section',
      })
    ).toEqual({ type: 'noop' });
  });

  it('returns noop when pathname is unchanged (query params or state updates)', () => {
    for (const navigationType of ['PUSH', 'REPLACE', 'POP'] as const) {
      expect(
        resolveScrollAction({
          prevPathname: '/books/book-1',
          nextPathname: '/books/book-1',
          navigationType,
          savedY: 420,
          hash: '',
        })
      ).toEqual({ type: 'noop' });
    }
  });

  it('scrolls to top on PUSH or REPLACE pathname changes without hash', () => {
    expect(
      resolveScrollAction({
        prevPathname: '/library/lib-1/books',
        nextPathname: '/books/book-1',
        navigationType: 'PUSH',
        savedY: 900,
        hash: '',
      })
    ).toEqual({ type: 'top' });

    expect(
      resolveScrollAction({
        prevPathname: '/library/lib-1/books',
        nextPathname: '/library/lib-1/series',
        navigationType: 'REPLACE',
        savedY: undefined,
        hash: '#',
      })
    ).toEqual({ type: 'top' });
  });

  it('scrolls to hash target on PUSH or REPLACE when hash is present', () => {
    expect(
      resolveScrollAction({
        prevPathname: '/library/lib-1/books',
        nextPathname: '/books/book-1',
        navigationType: 'PUSH',
        savedY: undefined,
        hash: '#chapters',
      })
    ).toEqual({ type: 'hash', id: 'chapters' });
  });

  it('restores saved scroll position on POP navigation, defaulting to 0 when missing or invalid', () => {
    expect(
      resolveScrollAction({
        prevPathname: '/books/book-1',
        nextPathname: '/library/lib-1/books',
        navigationType: 'POP',
        savedY: 840,
        hash: '',
      })
    ).toEqual({ type: 'restore', top: 840 });

    expect(
      resolveScrollAction({
        prevPathname: '/books/book-1',
        nextPathname: '/library/lib-1/books',
        navigationType: 'POP',
        savedY: undefined,
        hash: '',
      })
    ).toEqual({ type: 'restore', top: 0 });

    expect(
      resolveScrollAction({
        prevPathname: '/books/book-1',
        nextPathname: '/library/lib-1/books',
        navigationType: 'POP',
        savedY: -50,
        hash: '',
      })
    ).toEqual({ type: 'restore', top: 0 });
  });
  it('restores saved pathname scroll position when returning to /themes via PUSH or REPLACE', () => {
    expect(shouldRememberPathnameScroll('/themes')).toBe(true);
    expect(shouldRememberPathnameScroll('/settings')).toBe(false);
    expect(pathnameScrollKey('/themes')).toBe('path:/themes');

    expect(
      resolveScrollAction({
        prevPathname: '/library/lib-1/books',
        nextPathname: '/themes',
        navigationType: 'PUSH',
        savedY: undefined,
        savedPathnameY: 640,
        hash: '',
      })
    ).toEqual({ type: 'restore', top: 640 });

    expect(
      resolveScrollAction({
        prevPathname: '/library/lib-1/books',
        nextPathname: '/themes',
        navigationType: 'PUSH',
        savedY: undefined,
        savedPathnameY: 0,
        hash: '',
      })
    ).toEqual({ type: 'top' });

    expect(
      resolveScrollAction({
        prevPathname: '/library/lib-1/books',
        nextPathname: '/themes',
        navigationType: 'PUSH',
        savedY: undefined,
        savedPathnameY: 640,
        hash: '#presets',
      })
    ).toEqual({ type: 'hash', id: 'presets' });
  });
});

describe('ScrollPositionStore', () => {
  it('rounds and clamps scroll positions and ignores non-finite values', () => {
    const store = new ScrollPositionStore();
    store.set('k1', 123.6);
    store.set('k2', -25);
    store.set('k3', Number.NaN);

    expect(store.get('k1')).toBe(124);
    expect(store.get('k2')).toBe(0);
    expect(store.get('k3')).toBeUndefined();
  });

  it('evicts oldest entries in LRU order when exceeding maxEntries', () => {
    const store = new ScrollPositionStore(null, 'test_key', 2);
    store.set('a', 100);
    store.set('b', 200);
    // Touch 'a' so 'b' becomes oldest
    store.set('a', 150);
    store.set('c', 300);

    expect(store.get('b')).toBeUndefined();
    expect(store.get('a')).toBe(150);
    expect(store.get('c')).toBe(300);
  });

  it('persists and rehydrates valid entries from Storage', () => {
    const storage = createMockStorage();
    const store = new ScrollPositionStore(storage, 'scroll_test', 10);
    store.set('entry-1', 512);
    store.set('entry-2', 1024);
    store.persist();

    const rehydrated = new ScrollPositionStore(storage, 'scroll_test', 10);
    expect(rehydrated.get('entry-1')).toBe(512);
    expect(rehydrated.get('entry-2')).toBe(1024);
  });

  it('handles corrupted JSON and throwing storage gracefully', () => {
    const corruptedStorage = createMockStorage({
      scroll_test: '{not valid json',
    });
    const store1 = new ScrollPositionStore(corruptedStorage, 'scroll_test', 10);
    expect(store1.get('anything')).toBeUndefined();

    const throwingStorage: Storage = {
      length: 0,
      clear() {},
      getItem() {
        throw new Error('blocked');
      },
      key() {
        return null;
      },
      removeItem() {},
      setItem() {
        throw new Error('quota exceeded');
      },
    };
    const store2 = new ScrollPositionStore(throwingStorage, 'scroll_test', 10);
    store2.set('k', 42);
    expect(() => store2.persist()).not.toThrow();
    expect(store2.get('k')).toBe(42);
  });
});
