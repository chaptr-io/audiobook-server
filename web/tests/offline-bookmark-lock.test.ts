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
        upsertListeningSession: async () => {},
        deletePendingSession: async () => {},
        listPendingBookmarkOps: async () => [
          {
            id: 'op-1',
            bookId: 'book-1',
            bookmarkId: 'local-bm-1',
            op: 'create',
            timeSec: 42,
            title: 'Offline note',
            updatedAt: '2026-01-01T00:00:00.000Z',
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
          },
        }),
        deleteBookmark: async () => {},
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
});
