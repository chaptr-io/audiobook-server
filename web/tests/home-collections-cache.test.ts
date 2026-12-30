import { afterEach, describe, expect, it } from 'bun:test';
import {
  clearHomeCaches,
  readCachedHomeCollections,
  readCachedHomeStats,
  writeCachedHomeCollections,
  writeCachedHomeStats,
} from '../src/lib/home-cache';
import type { CollectionSummary, UserStatsResponse } from '../src/types/api';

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
        userId: 'user-1',
        ownerUsername: 'alice',
        name: 'Favorites',
        description: null,
        isShared: false,
        isSmart: false,
        smartRules: null,
        canEdit: true,
        bookCount: 2,
        bookIds: ['b1', 'b2'],
        previewCoverUrls: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    writeCachedHomeCollections(sample);
    expect(readCachedHomeCollections()).toEqual(sample);

    clearHomeCaches();
    expect(readCachedHomeCollections()).toEqual([]);
  });

  it('hydrates synchronously from in-memory cache even when localStorage quota is exceeded', () => {
    const storage = installMockLocalStorage();
    storage.setItem = () => {
      throw new DOMException('QuotaExceededError');
    };

    const sample: CollectionSummary[] = [
      {
        id: 'col-mem',
        userId: 'user-1',
        ownerUsername: 'alice',
        name: 'In Memory',
        description: null,
        isShared: false,
        isSmart: false,
        smartRules: null,
        canEdit: true,
        bookCount: 1,
        bookIds: ['b1'],
        previewCoverUrls: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const statsSample = {
      totalListeningSec: 3600,
      todayListeningSec: 600,
      weekListeningSec: 1800,
      daysInARow: 3,
      itemsFinished: 1,
      last7Days: [],
    } as unknown as UserStatsResponse;

    writeCachedHomeCollections(sample);
    writeCachedHomeStats('lib-1', statsSample);

    expect(readCachedHomeCollections()).toEqual(sample);
    expect(readCachedHomeStats('lib-1')).toEqual(statsSample);

    clearHomeCaches();
    expect(readCachedHomeCollections()).toEqual([]);
    expect(readCachedHomeStats('lib-1')).toBeNull();
  });
});
