import { afterEach, describe, expect, it } from 'bun:test';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import {
  clearCachedFullLibrarySnapshots,
  computeFullLibrarySnapshotFingerprint,
  readCachedFullLibrarySnapshot,
  writeCachedFullLibrarySnapshot,
} from '../src/lib/library-snapshot-idb';
import type { BookSummary, SeriesSummary, TrackedBookSummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Dune',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isOrganized: true,
    fileMetadataSynced: true,
    progress: null,
    ...overrides,
  } as unknown as BookSummary;
}

function makeSeries(overrides: Partial<SeriesSummary> = {}): SeriesSummary {
  return {
    id: 'series-1',
    name: 'Dune Chronicles',
    updatedAt: '2026-01-01T00:00:00.000Z',
    tracked: false,
    books: [],
    audibleMissingBooks: [],
    ...overrides,
  } as unknown as SeriesSummary;
}

function makeTracked(overrides: Partial<TrackedBookSummary> = {}): TrackedBookSummary {
  return {
    id: 'tracked-1',
    title: 'Upcoming Sequel',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as unknown as TrackedBookSummary;
}

describe('library-snapshot-idb fingerprinting', () => {
  afterEach(async () => {
    await clearCachedFullLibrarySnapshots();
  });

  it('produces stable fingerprints for identical data and changes when books, series, progress, org status, or tracked books change', () => {
    const baseBooks = [makeBook()];
    const baseSeries = [makeSeries()];
    const baseTracked = [makeTracked()];

    const fp1 = computeFullLibrarySnapshotFingerprint(baseBooks, baseSeries, baseTracked);
    const fp2 = computeFullLibrarySnapshotFingerprint(
      [makeBook()],
      [makeSeries()],
      [makeTracked()]
    );
    expect(fp1).toBe(fp2);

    expect(
      computeFullLibrarySnapshotFingerprint(
        [makeBook({ updatedAt: '2026-01-02T00:00:00.000Z' })],
        baseSeries,
        baseTracked
      )
    ).not.toBe(fp1);

    expect(
      computeFullLibrarySnapshotFingerprint(
        [makeBook({ isOrganized: false })],
        baseSeries,
        baseTracked
      )
    ).not.toBe(fp1);

    expect(
      computeFullLibrarySnapshotFingerprint(
        [
          makeBook({
            progress: {
              bookId: 'book-1',
              positionSec: 120,
              isFinished: false,
              serverUpdatedAt: '2026-01-02T00:00:00.000Z',
            } as BookSummary['progress'],
          }),
        ],
        baseSeries,
        baseTracked
      )
    ).not.toBe(fp1);

    expect(
      computeFullLibrarySnapshotFingerprint(
        baseBooks,
        [makeSeries({ updatedAt: '2026-01-02T00:00:00.000Z' })],
        baseTracked
      )
    ).not.toBe(fp1);

    expect(
      computeFullLibrarySnapshotFingerprint(baseBooks, baseSeries, [
        makeTracked({ updatedAt: '2026-01-02T00:00:00.000Z' }),
      ])
    ).not.toBe(fp1);
  });

  it('skips redundant IndexedDB writes when the snapshot fingerprint has not changed', async () => {
    const originalIndexedDbDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    let putCalls = 0;

    const fakeDb = {
      objectStoreNames: { contains: () => true },
      transaction: () => {
        const tx: Record<string, unknown> = {
          objectStore: () => ({
            put: () => {
              putCalls++;
              queueMicrotask(() => {
                (tx.oncomplete as (() => void) | undefined)?.();
              });
            },
            clear: () => {
              queueMicrotask(() => {
                (tx.oncomplete as (() => void) | undefined)?.();
              });
            },
          }),
        };
        return tx;
      },
      onclose: null as (() => void) | null,
      onversionchange: null as (() => void) | null,
      close: () => {},
    };

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: {
        open: () => {
          const req: Record<string, unknown> = { result: fakeDb };
          queueMicrotask(() => {
            (req.onsuccess as (() => void) | undefined)?.();
          });
          return req;
        },
      },
    });

    try {
      const books = [makeBook()];
      const series = [makeSeries()];

      const firstWrite = await writeCachedFullLibrarySnapshot('__all__', books, series);
      expect(firstWrite).toBe(true);
      expect(putCalls).toBe(1);

      // Identical snapshot skips the IndexedDB write transaction
      const secondWrite = await writeCachedFullLibrarySnapshot(
        '__all__',
        [makeBook()],
        [makeSeries()]
      );
      expect(secondWrite).toBe(false);
      expect(putCalls).toBe(1);

      // Mutated snapshot writes again
      const thirdWrite = await writeCachedFullLibrarySnapshot(
        '__all__',
        [makeBook({ updatedAt: '2026-01-03T00:00:00.000Z' })],
        series
      );
      expect(thirdWrite).toBe(true);
      expect(putCalls).toBe(2);
    } finally {
      await clearCachedFullLibrarySnapshots();
      fakeDb.onclose?.();
      if (originalIndexedDbDescriptor) {
        Object.defineProperty(globalThis, 'indexedDB', originalIndexedDbDescriptor);
      } else {
        delete (globalThis as { indexedDB?: unknown }).indexedDB;
      }
    }
  });

  it('releases the cached IndexedDB handle after cleanup so subsequent real IDB reads succeed', async () => {
    const originalIndexedDbDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const originalKeyRangeDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'IDBKeyRange');
    const factory = new IDBFactory();

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: factory,
    });
    Object.defineProperty(globalThis, 'IDBKeyRange', {
      configurable: true,
      writable: true,
      value: IDBKeyRange,
    });

    try {
      const wrote = await writeCachedFullLibrarySnapshot('lib-roundtrip', [makeBook()], []);
      expect(wrote).toBe(true);

      const snapshot = await readCachedFullLibrarySnapshot('lib-roundtrip');
      expect(snapshot).not.toBeNull();
      expect(snapshot?.libraryId).toBe('lib-roundtrip');
      expect(snapshot?.books).toHaveLength(1);
    } finally {
      await clearCachedFullLibrarySnapshots();
      await new Promise<void>((resolve) => {
        const req = factory.deleteDatabase('audiobook_library_cache_v1');
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
      if (originalIndexedDbDescriptor) {
        Object.defineProperty(globalThis, 'indexedDB', originalIndexedDbDescriptor);
      } else {
        delete (globalThis as { indexedDB?: unknown }).indexedDB;
      }
      if (originalKeyRangeDescriptor) {
        Object.defineProperty(globalThis, 'IDBKeyRange', originalKeyRangeDescriptor);
      } else {
        delete (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange;
      }
    }
  });
});
