import { describe, expect, test } from 'bun:test';
import { saveTrackAudioStream } from '../src/lib/offline-db';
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
      expect(openedCacheName).toBe('audiobook-offline-audio-v1');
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
      deleteBookmark: async () => {},
      deletePendingBookmarkOp: async () => {},
      countPendingSyncItems: async () => 2,
    });

    expect(putProgressCalls).toEqual(['book-1']);
    expect(sessionsListed).toBe(false);
    expect(bookmarksListed).toBe(false);
    expect(result).toEqual({ syncedProgress: [], remainingCount: 2 });
  });
});
