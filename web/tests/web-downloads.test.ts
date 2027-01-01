import { describe, expect, test } from 'bun:test';
import { deleteBookAudio, saveTrackAudioStream } from '../src/lib/offline-db';
import {
  createProgressTrackingStream,
  flushWebOfflineSyncQueueWithDeps,
} from '../src/lib/web-downloads';

describe('createProgressTrackingStream', () => {
  test('forwards all chunks unchanged and reports cumulative bytes', async () => {
    const chunkA = new Uint8Array([1, 2, 3]);
    const chunkB = new Uint8Array([4, 5, 6, 7, 8]);
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunkA);
        controller.enqueue(chunkB);
        controller.close();
      },
    });

    const reported: number[] = [];
    let endCount = 0;
    const tracked = createProgressTrackingStream(
      source,
      (len) => {
        reported.push(len);
      },
      () => {
        endCount += 1;
      }
    );

    const collected = new Uint8Array(await new Response(tracked).arrayBuffer());
    expect(Array.from(collected)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(reported).toEqual([3, 5]);
    expect(endCount).toBe(1);
  });

  test('cancels underlying reader on stream cancel and propagates stream errors', async () => {
    let cancelReason: unknown = null;
    const cancellable = new ReadableStream<Uint8Array>({
      cancel(reason) {
        cancelReason = reason;
      },
    });

    const trackedCancel = createProgressTrackingStream(cancellable, () => {});
    await trackedCancel.cancel('aborted');
    expect(cancelReason).toBe('aborted');

    let endCalledOnError = false;
    const failing = new ReadableStream<Uint8Array>({
      pull() {
        throw new Error('network dropped');
      },
    });
    const trackedError = createProgressTrackingStream(
      failing,
      () => {},
      () => {
        endCalledOnError = true;
      }
    );
    await expect(new Response(trackedError).arrayBuffer()).rejects.toThrow('network dropped');
    expect(endCalledOnError).toBe(false);
  });
});

describe('saveTrackAudioStream', () => {
  test('returns false when Cache API is unavailable', async () => {
    const originalWindow = (globalThis as { window?: unknown }).window;
    try {
      (globalThis as { window?: unknown }).window = {};
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.close();
        },
      });
      const ok = await saveTrackAudioStream('book-1', 'track-1', stream, 'audio/mp4', 128);
      expect(ok).toBe(false);
    } finally {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  test('streams response into Cache API when available', async () => {
    const originalWindow = (globalThis as { window?: unknown }).window;
    const putCalls: Array<{ url: string; res: Response }> = [];
    let openedCacheName: string | null = null;

    try {
      (globalThis as { window?: unknown }).window = {
        caches: {
          async open(name: string) {
            openedCacheName = name;
            return {
              async put(url: string, res: Response) {
                putCalls.push({ url, res });
              },
            };
          },
        },
      };

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([10, 20, 30, 40]));
          controller.close();
        },
      });

      const ok = await saveTrackAudioStream('book-1', 'track-1', stream, 'audio/mp4', 4);
      expect(ok).toBe(true);
      expect(openedCacheName as string | null).toBe('audiobook-offline-audio-v1');
      expect(putCalls).toHaveLength(1);
      expect(putCalls[0]!.url).toBe('/__offline_audio__/book-1/track-1');
      expect(putCalls[0]!.res.headers.get('Content-Type')).toBe('audio/mp4');
      expect(putCalls[0]!.res.headers.get('Content-Length')).toBe('4');
      const stored = new Uint8Array(await putCalls[0]!.res.arrayBuffer());
      expect(Array.from(stored)).toEqual([10, 20, 30, 40]);
    } finally {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });
});

describe('flushWebOfflineSyncQueueWithDeps', () => {
  test('short-circuits remaining queue items on network error', async () => {
    const putProgressCalls: string[] = [];
    let sessionsListed = false;
    let bookmarksListed = false;

    const result = await flushWebOfflineSyncQueueWithDeps({
      listPendingProgress: async () => [
        {
          bookId: 'book-1',
          trackId: 'track-1',
          positionSec: 100,
          isFinished: false,
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          bookId: 'book-2',
          trackId: 'track-2',
          positionSec: 200,
          isFinished: false,
          updatedAt: '2026-01-01T00:01:00Z',
        },
      ],
      putProgress: async (bookId) => {
        putProgressCalls.push(bookId);
        throw new TypeError('Failed to fetch');
      },
      deletePendingProgressIfUnchanged: async () => true,
      updateOfflineBookProgress: async () => {},
      listPendingSessions: async () => {
        sessionsListed = true;
        return [];
      },
      upsertListeningSession: async () => ({ session: {} as never }),
      deletePendingSession: async () => {},
      listPendingBookmarkOps: async () => {
        bookmarksListed = true;
        return [];
      },
      createBookmark: async () => ({ bookmark: { id: 'bm-1' } as never }),
      updateBookmark: async () => ({ bookmark: { id: 'bm-1' } as never }),
      deleteBookmark: async (_bookId, bookmarkId) => ({ deleted: true, id: bookmarkId }),
      deletePendingBookmarkOp: async () => {},
      countPendingSyncItems: async () => 2,
    });

    expect(putProgressCalls).toEqual(['book-1']);
    expect(sessionsListed).toBe(false);
    expect(bookmarksListed).toBe(false);
    expect(result).toEqual({ syncedProgress: [], remainingCount: 2 });
  });

  test('persists local-to-server bookmark ID remap so follow-up ops survive a network hiccup', async () => {
    const queue = [
      {
        id: 'op-1',
        bookId: 'book-1',
        bookmarkId: 'local-bm-1',
        op: 'create' as const,
        timeSec: 42,
        title: 'Initial',
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'op-2',
        bookId: 'book-1',
        bookmarkId: 'local-bm-1',
        op: 'update' as const,
        title: 'Renamed',
        createdAt: '2026-01-01T00:01:00Z',
      },
    ];
    let updateAttempts = 0;
    const updatedTargets: Array<{ id: string; title: string }> = [];

    const makeDeps = () => ({
      listPendingProgress: async () => [],
      putProgress: async () => ({ applied: true, progress: {} as never }),
      deletePendingProgressIfUnchanged: async () => true,
      updateOfflineBookProgress: async () => {},
      listPendingSessions: async () => [],
      upsertListeningSession: async () => ({ session: {} as never }),
      deletePendingSession: async () => {},
      listPendingBookmarkOps: async () => queue.map((q) => ({ ...q })),
      createBookmark: async () => ({ bookmark: { id: 'server-bm-99' } as never }),
      updateBookmark: async (_bookId: string, id: string, body: { title?: string }) => {
        updateAttempts += 1;
        if (updateAttempts === 1) {
          throw new TypeError('Failed to fetch');
        }
        updatedTargets.push({ id, title: body.title ?? '' });
        return { bookmark: { id } as never };
      },
      deleteBookmark: async (_bookId: string, bookmarkId: string) => ({
        deleted: true,
        id: bookmarkId,
      }),
      deletePendingBookmarkOp: async (id: string) => {
        const idx = queue.findIndex((q) => q.id === id);
        if (idx >= 0) queue.splice(idx, 1);
      },
      remapPendingBookmarkOpIds: async (localId: string, serverId: string) => {
        for (const item of queue) {
          if (item.bookmarkId === localId) {
            item.bookmarkId = serverId;
          }
        }
      },
      countPendingSyncItems: async () => queue.length,
    });

    // First flush: create succeeds & remaps op-2, then update hits a transient network error
    const first = await flushWebOfflineSyncQueueWithDeps(makeDeps());
    expect(first.remainingCount).toBe(1);
    expect(queue[0]?.bookmarkId).toBe('server-bm-99');

    // Second flush: op-2 replays cleanly against server-bm-99 instead of being dropped as orphaned
    const second = await flushWebOfflineSyncQueueWithDeps(makeDeps());
    expect(second.remainingCount).toBe(0);
    expect(updatedTargets).toEqual([{ id: 'server-bm-99', title: 'Renamed' }]);
  });
});

describe('deleteBookAudio (IndexedDB)', () => {
  test('deletes only the specified trackIds when trackIds is non-empty', async () => {
    const deletedKeys: string[] = [];
    let getAllKeysCalled = false;
    const fakeStore = {
      delete(key: string) {
        deletedKeys.push(key);
      },
      index() {
        return {
          getAllKeys() {
            getAllKeysCalled = true;
            const req = {
              result: ['book-1:t1', 'book-1:t2'],
              onsuccess: null as (() => void) | null,
            };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
        };
      },
    };
    const fakeDb = {
      transaction() {
        const tx = {
          objectStore: () => fakeStore,
          oncomplete: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onabort: null as (() => void) | null,
        };
        queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
      onclose: null as (() => void) | null,
      onversionchange: null as (() => void) | null,
    };
    const origIdb = (globalThis as { indexedDB?: unknown }).indexedDB;
    const origWindow = (globalThis as { window?: unknown }).window;
    try {
      (globalThis as { window?: unknown }).window = {};
      (globalThis as { indexedDB?: unknown }).indexedDB = {
        open() {
          const req = {
            result: fakeDb,
            onsuccess: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onupgradeneeded: null as (() => void) | null,
            onblocked: null as (() => void) | null,
          };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      };

      await deleteBookAudio('book-1', ['t1']);
      expect(deletedKeys).toEqual(['book-1:t1']);
      expect(getAllKeysCalled).toBe(false);
    } finally {
      fakeDb.onclose?.();
      (globalThis as { indexedDB?: unknown }).indexedDB = origIdb;
      (globalThis as { window?: unknown }).window = origWindow;
    }
  });

  test('flushes pendingPreferences and user-scoped pendingNotes with concurrent-edit guard', async () => {
    let pendingPrefs: {
      id: 'current';
      patch: { rewindSec?: number };
      updatedAt: string;
      version: number;
    } | null = {
      id: 'current',
      patch: { rewindSec: 45 },
      updatedAt: '2026-01-01T00:00:00.000Z',
      version: 2,
    };
    const pendingNotes = new Map<string, { userId: string; content: string; updatedAt: string }>([
      [
        'user-a',
        { userId: 'user-a', content: 'Offline note A', updatedAt: '2026-01-01T00:00:00.000Z' },
      ],
      [
        'user-b',
        { userId: 'user-b', content: 'Offline note B', updatedAt: '2026-01-01T00:00:00.000Z' },
      ],
    ]);
    const syncedPatches: unknown[] = [];
    const syncedNotes: string[] = [];
    const noteEvents: unknown[] = [];

    const result = await flushWebOfflineSyncQueueWithDeps({
      listPendingProgress: async () => [],
      putProgress: async () => {
        throw new Error('unused');
      },
      deletePendingProgressIfUnchanged: async () => true,
      updateOfflineBookProgress: async () => {},
      listPendingSessions: async () => [],
      upsertListeningSession: async () => ({ ok: true }) as never,
      deletePendingSession: async () => {},
      getPendingPreferencesPatch: async () => pendingPrefs,
      updatePreferences: async (patch) => {
        syncedPatches.push(patch);
        return { rewindSec: 45 } as never;
      },
      deletePendingPreferencesPatchIfUnchanged: async (expectedVersion) => {
        if (pendingPrefs && pendingPrefs.version <= expectedVersion) {
          pendingPrefs = null;
          return true;
        }
        return false;
      },
      listPendingNotes: async () => Array.from(pendingNotes.values()),
      getCurrentUserId: () => 'user-a',
      saveUserNote: async (content) => {
        syncedNotes.push(content);
        return { content, updatedAt: '2026-01-01T00:01:00.000Z' };
      },
      deletePendingNoteIfUnchanged: async (userId, expectedContent) => {
        const current = pendingNotes.get(userId);
        if (current && current.content === expectedContent) {
          pendingNotes.delete(userId);
          return true;
        }
        return false;
      },
      onNoteSynced: (detail) => {
        noteEvents.push(detail);
      },
      countPendingSyncItems: async () => (pendingPrefs ? 1 : 0) + pendingNotes.size,
    });

    expect(syncedPatches).toEqual([{ rewindSec: 45 }]);
    expect(pendingPrefs).toBeNull();
    // Only user-a's note is flushed; user-b's pending note is untouched
    expect(syncedNotes).toEqual(['Offline note A']);
    expect(pendingNotes.has('user-a')).toBe(false);
    expect(pendingNotes.has('user-b')).toBe(true);
    expect(noteEvents).toEqual([
      { userId: 'user-a', content: 'Offline note A', updatedAt: '2026-01-01T00:01:00.000Z' },
    ]);
    expect(result.remainingCount).toBe(1);
  });

  test('deleteBookAudio(bookId, []) sweeps matching Cache Storage entries by bookId prefix (M1)', async () => {
    const deletedUrls: string[] = [];
    const origWindow = (globalThis as { window?: unknown }).window;
    try {
      (globalThis as { window?: unknown }).window = {
        caches: {
          async open() {
            return {
              async keys() {
                return [
                  { url: 'https://example.com/__offline_audio__/book-orphan/t1' },
                  { url: 'https://example.com/__offline_audio__/book-orphan/t2' },
                  { url: 'https://example.com/__offline_audio__/book-other/t1' },
                ];
              },
              async delete(req: { url: string }) {
                deletedUrls.push(req.url);
                return true;
              },
            };
          },
        },
      };
      await deleteBookAudio('book-orphan', []);
      expect(deletedUrls).toEqual([
        'https://example.com/__offline_audio__/book-orphan/t1',
        'https://example.com/__offline_audio__/book-orphan/t2',
      ]);
    } finally {
      (globalThis as { window?: unknown }).window = origWindow;
    }
  });

  test('flushWebOfflineSyncQueueWithDeps aborts on epoch bump (H1) and stops on HTTP 401 (L3.1)', async () => {
    const { bumpOfflineDataEpoch } = await import('../src/lib/offline-db');
    const { ApiError } = await import('../src/lib/api/client');

    // 1. Epoch bump mid-flight aborts remaining items without calling updateOfflineBookProgress
    const epochPutIds: string[] = [];
    const epochUpdatedIds: string[] = [];
    await flushWebOfflineSyncQueueWithDeps({
      listPendingProgress: async () => [
        {
          bookId: 'b1',
          trackId: 't1',
          positionSec: 10,
          isFinished: false,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          bookId: 'b2',
          trackId: 't2',
          positionSec: 20,
          isFinished: false,
          updatedAt: '2026-01-01T00:01:00.000Z',
        },
      ],
      putProgress: async (bookId) => {
        epochPutIds.push(bookId);
        bumpOfflineDataEpoch();
        return { applied: true, progress: { bookId } as never };
      },
      deletePendingProgressIfUnchanged: async () => true,
      updateOfflineBookProgress: async (bookId) => {
        epochUpdatedIds.push(bookId);
      },
      listPendingSessions: async () => [],
      upsertListeningSession: async () => ({ ok: true }) as never,
      deletePendingSession: async () => {},
      countPendingSyncItems: async () => 1,
    });
    expect(epochPutIds).toEqual(['b1']);
    expect(epochUpdatedIds).toEqual([]);

    // 2. HTTP 401 stops immediately across all phases without storming subsequent items
    const authPutIds: string[] = [];
    let sessionsListed = false;
    await flushWebOfflineSyncQueueWithDeps({
      listPendingProgress: async () => [
        {
          bookId: 'b1',
          trackId: 't1',
          positionSec: 10,
          isFinished: false,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          bookId: 'b2',
          trackId: 't2',
          positionSec: 20,
          isFinished: false,
          updatedAt: '2026-01-01T00:01:00.000Z',
        },
      ],
      putProgress: async (bookId) => {
        authPutIds.push(bookId);
        throw new ApiError(401, 'Unauthorized');
      },
      deletePendingProgressIfUnchanged: async () => true,
      updateOfflineBookProgress: async () => {},
      listPendingSessions: async () => {
        sessionsListed = true;
        return [];
      },
      upsertListeningSession: async () => ({ ok: true }) as never,
      deletePendingSession: async () => {},
      countPendingSyncItems: async () => 2,
    });
    expect(authPutIds).toEqual(['b1']);
    expect(sessionsListed).toBe(false);
  });
});
