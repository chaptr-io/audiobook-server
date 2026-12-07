import { afterEach, describe, expect, it } from 'bun:test';
import {
  clearHomeCaches,
  readCachedHomeCollections,
  writeCachedHomeCollections,
} from '../src/lib/home-cache';
import type { CollectionSummary } from '../src/types/api';

function installMockLocalStorage(): Storage {
  const data = new Map<string, string>();
  const storage: Storage = {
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
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  return storage;
}

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

afterEach(() => {
  if (originalLocalStorage) {
    Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
  } else {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  }
});

describe('home collections cache', () => {
  it('returns empty array when uncached or corrupted', () => {
    const storage = installMockLocalStorage();
    expect(readCachedHomeCollections()).toEqual([]);

    storage.setItem('audiobook_home_collections_v1', '{invalid json');
    expect(readCachedHomeCollections()).toEqual([]);
  });

  it('persists, reads, and clears cached collections', () => {
    installMockLocalStorage();
    const sample: CollectionSummary[] = [
      {
        id: 'col-1',
        name: 'Favorites',
        description: null,
        isSystem: false,
        systemKey: null,
        bookCount: 2,
        bookIds: ['b1', 'b2'],
        previewBooks: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    writeCachedHomeCollections(sample);
    expect(readCachedHomeCollections()).toEqual(sample);

    clearHomeCaches();
    expect(readCachedHomeCollections()).toEqual([]);
  });
});
