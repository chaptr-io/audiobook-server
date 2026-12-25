import { describe, expect, it } from 'bun:test';
import { flushWebOfflineSyncQueueWithDeps } from '../src/lib/web-downloads';

describe('flushWebOfflineSyncQueueWithDeps Web Lock serialization', () => {
  it('skips concurrent flush when another context holds the audiobook-offline-sync Web Lock', async () => {
    const originalLocks = (navigator as unknown as { locks?: unknown }).locks;
    let createBookmarkCalls = 0;

    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async (
          name: string,
          options: { ifAvailable?: boolean },
          cb: (lock: unknown) => Promise<unknown>
        ) => {
          expect(name).toBe('audiobook-offline-sync');
          expect(options.ifAvailable).toBe(true);
          // Simulate lock already held by Service Worker
          return cb(null);
        },
      },
    });

    try {
      const result = await flushWebOfflineSyncQueueWithDeps({
        listPendingProgress: async () => [],
        putProgress: async () => {
          throw new Error('should not run');
        },
        deletePendingProgressIfUnchanged: async () => true,
        updateOfflineBookProgress: async () => {},
        listPendingSessions: async () => [],
        upsertListeningSession: async () => {
          throw new Error('should not run');
        },
        deletePendingSession: async () => {},
        listPendingBookmarkOps: async () => [
          {
            id: 'op-1',
            bookId: 'book-1',
            bookmarkId: 'local-bm-1',
            op: 'create',
            timeSec: 42,
            title: 'Offline note',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        createBookmark: async () => {
          createBookmarkCalls += 1;
          return {
            bookmark: {
              id: 'bm-server-1',
              bookId: 'book-1',
              trackId: null,
              positionSec: 42,
              timeSec: 42,
              title: 'Offline note',
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          };
        },
        updateBookmark: async () => ({
          bookmark: {
            id: 'bm-server-1',
            bookId: 'book-1',
            trackId: null,
            positionSec: 42,
            timeSec: 42,
            title: 'Offline note',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        }),
        deleteBookmark: async (_bookId, bookmarkId) => ({ deleted: true, id: bookmarkId }),
        deletePendingBookmarkOp: async () => {},
        remapPendingBookmarkOpIds: async () => {},
        countPendingSyncItems: async () => 1,
      });

      expect(createBookmarkCalls).toBe(0);
      expect(result.syncedProgress).toEqual([]);
      expect(result.remainingCount).toBe(1);
    } finally {
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: originalLocks,
      });
    }
  });

  it('remaps IDB book bookmark IDs on create and re-registers Background Sync when items remain', async () => {
    const remappedBooks: Array<{ bookId: string; localId: string; serverId: string }> = [];
    let bgSyncRegistered = 0;

    const result = await flushWebOfflineSyncQueueWithDeps({
      listPendingProgress: async () => [],
      putProgress: async () => {
        throw new Error('not called');
      },
      deletePendingProgressIfUnchanged: async () => true,
      updateOfflineBookProgress: async () => {},
      listPendingSessions: async () => [],
      upsertListeningSession: async () => {
        throw new Error('not called');
      },
      deletePendingSession: async () => {},
      listPendingBookmarkOps: async () => [
        {
          id: 'op-1',
          bookId: 'book-1',
          bookmarkId: 'local-bm-99',
          op: 'create',
          timeSec: 42,
          title: 'Offline note',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      createBookmark: async () => ({
        bookmark: {
          id: 'bm-srv-99',
          bookId: 'book-1',
          trackId: null,
          positionSec: 42,
          timeSec: 42,
          title: 'Offline note',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      }),
      updateBookmark: async () => {
        throw new Error('not called');
      },
      deleteBookmark: async (_bookId, bookmarkId) => ({ deleted: true, id: bookmarkId }),
      deletePendingBookmarkOp: async () => {},
      remapPendingBookmarkOpIds: async () => {},
      remapOfflineBookBookmarkId: async (bookId, localId, serverBookmark) => {
        remappedBooks.push({ bookId, localId, serverId: serverBookmark.id });
      },
      registerOfflineBackgroundSync: async () => {
        bgSyncRegistered += 1;
      },
      countPendingSyncItems: async () => 1,
    });

    expect(remappedBooks).toEqual([
      { bookId: 'book-1', localId: 'local-bm-99', serverId: 'bm-srv-99' },
    ]);
    expect(bgSyncRegistered).toBe(1);
    expect(result.remainingCount).toBe(1);
  });
});
