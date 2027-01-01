import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { DownloadsProvider, useDownloads } from '../src/context/DownloadsContext';
import { DEFAULT_PREFS } from '../src/context/player/preferences';
import { useBookmarks } from '../src/context/player/useBookmarks';
import { useSleepTimer } from '../src/context/player/useSleepTimer';
import {
  activityApi,
  flushPendingPlaybackEvents,
  type PlaybackEventPayload,
} from '../src/lib/api/activity';
import type { BookDetail, Bookmark } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const PENDING_PLAYBACK_EVENTS_KEY = 'ab_pending_playback_events';

function makeEvent(overrides: Partial<PlaybackEventPayload> = {}): PlaybackEventPayload {
  return {
    event: 'play_paused',
    bookId: 'book-1',
    bookTitle: 'Dune',
    trackId: 'track-1',
    positionSec: 120,
    overallPositionSec: 120,
    chapterTitle: 'Chapter 1',
    pauseReason: 'pause_keyboard',
    device: 'web',
    occurredAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeBook(): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Compat Fallback Book',
    subtitle: null,
    author: 'Author',
    authors: [],
    narrator: null,
    narrators: [],
    series: null,
    seriesIndex: null,
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 1200,
    sizeBytes: 5000,
    chapterCount: 0,
    isSingleFile: false,
    isOrganized: false,
    organizedAt: null,
    fileMetadataSynced: false,
    fileMetadataDiffCount: 0,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    progress: null,
    folderId: 'folder-1',
    folderFullPath: '/books',
    relativePath: 'book-1',
    fullPath: '/books/book-1',
    pathKind: 'folder',
    tracks: [
      {
        id: 'track-1',
        bookId: 'book-1',
        filename: '01.mp3',
        relativePath: '01.mp3',
        fullPath: '/books/book-1/01.mp3',
        title: 'Part 1',
        trackIndex: 0,
        discNumber: null,
        trackNumber: 1,
        durationSec: 600,
        sizeBytes: 2500,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 64000,
        sampleRate: 44100,
        channels: 2,
        fingerprint: 'fp-track-1',
        streamUrl: '/api/tracks/track-1/stream',
        downloadUrl: '/api/tracks/track-1/download',
      },
      {
        id: 'track-2',
        bookId: 'book-1',
        filename: '02.mp3',
        relativePath: '02.mp3',
        fullPath: '/books/book-1/02.mp3',
        title: 'Part 2',
        trackIndex: 1,
        discNumber: null,
        trackNumber: 2,
        durationSec: 600,
        sizeBytes: 2500,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 64000,
        sampleRate: 44100,
        channels: 2,
        fingerprint: 'fp-track-2',
        streamUrl: '/api/tracks/track-2/stream',
        downloadUrl: '/api/tracks/track-2/download',
      },
    ],
    chapters: [],
    bookmarks: [],
    ebooks: [],
  };
}

async function flushMicrotasks(ticks = 5) {
  for (let i = 0; i < ticks; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe('activityApi playback event offline queue (BUG-1 regression)', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
  });

  afterEach(async () => {
    await flushMicrotasks();
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
    localStorage.clear();
    await act(async () => {
      cleanup();
    });
    dom.cleanup();
  });

  function setOnline(onLine: boolean) {
    Object.defineProperty(globalThis.navigator, 'onLine', {
      configurable: true,
      get: () => onLine,
    });
  }

  it('sends pause_keyboard playback event successfully and leaves queue empty', async () => {
    const receivedBodies: PlaybackEventPayload[] = [];
    spies.push(
      spyOn(globalThis, 'fetch').mockImplementation((async (
        _input: RequestInfo | URL,
        init?: RequestInit
      ) => {
        receivedBodies.push(JSON.parse(String(init?.body)) as PlaybackEventPayload);
        return new Response(JSON.stringify({ recorded: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch)
    );

    activityApi.reportPlaybackEvent({
      event: 'play_paused',
      bookId: 'book-1',
      bookTitle: 'Dune',
      trackId: 'track-1',
      positionSec: 45,
      overallPositionSec: 45,
      pauseReason: 'pause_keyboard',
    });

    await waitFor(() => {
      expect(receivedBodies).toHaveLength(1);
    });
    await flushMicrotasks();
    expect(receivedBodies[0]?.pauseReason).toBe('pause_keyboard');
    expect(receivedBodies[0]?.device).toBe('web');
    expect(typeof receivedBodies[0]?.occurredAt).toBe('string');
    expect(localStorage.getItem(PENDING_PLAYBACK_EVENTS_KEY)).toBeNull();
  });

  it('queues transient 503 and network failures and drains them cleanly on flushPendingPlaybackEvents', async () => {
    let fetchMode: '503' | 'network' | 'ok' = '503';
    const deliveredTitles: string[] = [];
    spies.push(
      spyOn(globalThis, 'fetch').mockImplementation((async (
        _input: RequestInfo | URL,
        init?: RequestInit
      ) => {
        const body = JSON.parse(String(init?.body)) as PlaybackEventPayload;
        if (fetchMode === '503') {
          return new Response(JSON.stringify({ error: 'Service Unavailable' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (fetchMode === 'network') {
          throw new TypeError('Failed to fetch');
        }
        deliveredTitles.push(body.bookTitle);
        return new Response(JSON.stringify({ recorded: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch)
    );

    // 1. Transient 503 -> queued
    activityApi.reportPlaybackEvent(makeEvent({ bookTitle: 'Queued 503 Book' }));
    await waitFor(() => {
      const queued = JSON.parse(localStorage.getItem(PENDING_PLAYBACK_EVENTS_KEY) ?? '[]');
      expect(queued).toHaveLength(1);
    });

    // 2. Network error -> queued behind first event
    fetchMode = 'network';
    activityApi.reportPlaybackEvent(makeEvent({ bookTitle: 'Queued Network Book' }));
    await waitFor(() => {
      const queued = JSON.parse(localStorage.getItem(PENDING_PLAYBACK_EVENTS_KEY) ?? '[]');
      expect(queued).toHaveLength(2);
    });

    // 3. Flush succeeds for both in FIFO order and clears queue
    fetchMode = 'ok';
    await flushPendingPlaybackEvents();
    expect(deliveredTitles).toEqual(['Queued 503 Book', 'Queued Network Book']);
    expect(localStorage.getItem(PENDING_PLAYBACK_EVENTS_KEY)).toBeNull();
  });

  it('drops permanent 400 and 422 events during flush instead of poisoning subsequent queued events', async () => {
    localStorage.setItem(
      PENDING_PLAYBACK_EVENTS_KEY,
      JSON.stringify([
        makeEvent({ bookId: 'bad-400', bookTitle: 'Bad 400 Event' }),
        makeEvent({ bookId: 'good-1', bookTitle: 'Good Event 1' }),
        makeEvent({ bookId: 'bad-422', bookTitle: 'Bad 422 Event' }),
        makeEvent({ bookId: 'good-2', bookTitle: 'Good Event 2' }),
      ])
    );

    const seenBookIds: string[] = [];
    const deliveredBookIds: string[] = [];
    spies.push(
      spyOn(globalThis, 'fetch').mockImplementation((async (
        _input: RequestInfo | URL,
        init?: RequestInit
      ) => {
        const body = JSON.parse(String(init?.body)) as PlaybackEventPayload;
        seenBookIds.push(body.bookId);
        if (body.bookId === 'bad-400') {
          return new Response(JSON.stringify({ error: 'Invalid pauseReason' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (body.bookId === 'bad-422') {
          return new Response(JSON.stringify({ error: 'Unprocessable event' }), {
            status: 422,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        deliveredBookIds.push(body.bookId);
        return new Response(JSON.stringify({ recorded: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch)
    );

    await flushPendingPlaybackEvents();

    expect(seenBookIds).toEqual(['bad-400', 'good-1', 'bad-422', 'good-2']);
    expect(deliveredBookIds).toEqual(['good-1', 'good-2']);
    expect(localStorage.getItem(PENDING_PLAYBACK_EVENTS_KEY)).toBeNull();
  });

  it('drops permanent 400/422 directly on reportPlaybackEvent and preserves ordering when a later event hits 503', async () => {
    const fetchMock = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as PlaybackEventPayload;
      if (body.bookId === 'direct-400') {
        return new Response(JSON.stringify({ error: 'Bad request' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (body.bookId === 'poison-422') {
        return new Response(JSON.stringify({ error: 'Validation failed' }), {
          status: 422,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (body.bookId === 'retry-503') {
        return new Response(JSON.stringify({ error: 'Temporarily unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ recorded: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    spies.push(spyOn(globalThis, 'fetch').mockImplementation(fetchMock as unknown as typeof fetch));

    // Permanent 400 directly on reportPlaybackEvent must NOT be enqueued
    activityApi.reportPlaybackEvent(makeEvent({ bookId: 'direct-400' }));
    await flushMicrotasks();
    expect(localStorage.getItem(PENDING_PLAYBACK_EVENTS_KEY)).toBeNull();

    // Queue [poison-422, retry-503, after-503]: flush drops poison-422, pauses at retry-503
    localStorage.setItem(
      PENDING_PLAYBACK_EVENTS_KEY,
      JSON.stringify([
        makeEvent({ bookId: 'poison-422' }),
        makeEvent({ bookId: 'retry-503' }),
        makeEvent({ bookId: 'after-503' }),
      ])
    );

    await flushPendingPlaybackEvents();
    const remaining = JSON.parse(
      localStorage.getItem(PENDING_PLAYBACK_EVENTS_KEY) ?? '[]'
    ) as PlaybackEventPayload[];
    expect(remaining.map((item) => item.bookId)).toEqual(['retry-503', 'after-503']);
  });

  it('queues offline events without calling fetch and flushes when online', async () => {
    const fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ recorded: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    spies.push(fetchSpy);

    setOnline(false);
    activityApi.reportPlaybackEvent(makeEvent({ bookId: 'offline-1' }));
    await flushMicrotasks();
    expect(fetchSpy).not.toHaveBeenCalled();

    const queued = JSON.parse(
      localStorage.getItem(PENDING_PLAYBACK_EVENTS_KEY) ?? '[]'
    ) as PlaybackEventPayload[];
    expect(queued.map((e) => e.bookId)).toEqual(['offline-1']);

    // Flush while offline is a no-op
    await flushPendingPlaybackEvents();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Returning online allows flush to succeed
    setOnline(true);
    await flushPendingPlaybackEvents();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(PENDING_PLAYBACK_EVENTS_KEY)).toBeNull();
  });
});

describe('untagged Android compat fallbacks in DownloadsContext, useSleepTimer, and useBookmarks', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
  });

  afterEach(async () => {
    delete (window as unknown as { AudiobookNative?: unknown }).AudiobookNative;
    await act(async () => {
      cleanup();
    });
    dom.cleanup();
  });

  it('DownloadsContext.redownloadBook falls back to deleteDownload + downloadBook when native redownloadBook is absent', async () => {
    const callOrder: string[] = [];
    const redownloadBook = mock((bookId: string) => callOrder.push(`redownload:${bookId}`));
    const deleteDownload = mock((bookId: string) => callOrder.push(`delete:${bookId}`));
    const downloadBook = mock((bookId: string) => callOrder.push(`download:${bookId}`));

    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(DownloadsProvider, null, children);

    // 1. Modern APK with redownloadBook
    (window as unknown as { AudiobookNative?: unknown }).AudiobookNative = {
      isAndroid: () => true,
      getDownloadsJson: () =>
        JSON.stringify({ items: [], totalBytes: 0, availableBytes: 1000, pendingSyncCount: 0 }),
      redownloadBook,
      deleteDownload,
      downloadBook,
    };

    const { result, unmount } = renderHook(() => useDownloads(), { wrapper });
    await act(async () => {
      await result.current.redownloadBook('book-modern');
    });
    expect(callOrder).toEqual(['redownload:book-modern']);
    expect(deleteDownload).not.toHaveBeenCalled();
    expect(downloadBook).not.toHaveBeenCalled();
    unmount();

    // 2. Older APK without redownloadBook -> falls back to deleteDownload then downloadBook
    callOrder.length = 0;
    (window as unknown as { AudiobookNative?: unknown }).AudiobookNative = {
      isAndroid: () => true,
      getDownloadsJson: () =>
        JSON.stringify({ items: [], totalBytes: 0, availableBytes: 1000, pendingSyncCount: 0 }),
      deleteDownload,
      downloadBook,
    };

    const legacy = renderHook(() => useDownloads(), { wrapper });
    await act(async () => {
      await legacy.result.current.redownloadBook('book-legacy');
    });
    expect(callOrder).toEqual(['delete:book-legacy', 'download:book-legacy']);
  });

  it('useSleepTimer uses setSleepSeconds when present and falls back to setSleepMinutes on older APKs', () => {
    const setSleepSeconds = mock();
    const setSleepMinutes = mock();
    const updatePreferences = mock();

    const makeSleepHook = () =>
      renderHook(() =>
        useSleepTimer({
          initialPrefs: { ...DEFAULT_PREFS },
          prefsRef: { current: { ...DEFAULT_PREFS } },
          audioRef: { current: null },
          volumeRef: { current: 1 },
          mutedRef: { current: false },
          isPlayingRef: { current: false },
          timeGateRef: {
            current: {
              clearPendingSleepRemaining: () => {},
              pushSleepRemaining: () => {},
            } as never,
          },
          sleepWarningFiredKeyRef: { current: null },
          sleepTimerExpiredJustNowRef: { current: false },
          actionsRef: {
            current: {
              updatePreferences,
              emitPlaybackActivity: () => {},
            },
          },
        })
      );

    // 1. Modern APK with setSleepSeconds
    (window as unknown as { AudiobookNative?: unknown }).AudiobookNative = {
      isAndroid: () => true,
      setSleepSeconds,
      setSleepMinutes,
    };
    const modern = makeSleepHook();
    act(() => {
      modern.result.current.setSleepDurationSec(90);
      modern.result.current.setSleepDurationSec(null);
    });
    expect(setSleepSeconds.mock.calls).toEqual([[90], [0]]);
    expect(setSleepMinutes).not.toHaveBeenCalled();
    modern.unmount();

    // 2. Older APK without setSleepSeconds -> falls back to setSleepMinutes
    (window as unknown as { AudiobookNative?: unknown }).AudiobookNative = {
      isAndroid: () => true,
      setSleepMinutes,
    };
    const legacy = makeSleepHook();
    act(() => {
      legacy.result.current.setSleepDurationSec(90); // rounds to 2 min
      legacy.result.current.setSleepDurationSec(30); // clamps to min 1 min
      legacy.result.current.setSleepDurationSec(null); // cancels with 0
    });
    expect(setSleepMinutes.mock.calls).toEqual([[2], [1], [0]]);
  });

  it('useBookmarks uses native bookmark methods when present and falls back to selectTrack / syncProgressNow on older APKs', async () => {
    const bookmark: Bookmark = {
      id: 'bm-1',
      bookId: 'book-1',
      trackId: 'track-2',
      positionSec: 123,
      timeSec: 723,
      title: 'Chapter Reveal',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const selectTrack = mock(async () => {});
    const syncProgressNow = mock(async () => {});

    const mountBookmarks = () => {
      const book = makeBook();
      const bookRef = { current: book as BookDetail | null };
      const hasUnsyncedLocalChangeRef = { current: false };
      const lastLocalProgressMsRef = { current: null as number | null };
      const hook = renderHook(() =>
        useBookmarks({
          bookRef,
          setBook: (next) => {
            bookRef.current = typeof next === 'function' ? next(bookRef.current) : next;
          },
          audioRef: { current: null },
          pendingSeekRef: { current: null },
          trackIndexRef: { current: 0 },
          currentTimeRef: { current: 45 },
          isPlayingRef: { current: true },
          isStandbyBookRef: { current: false },
          isPreviewOnlyRef: { current: false },
          hasUnsyncedLocalChangeRef,
          lastLocalProgressMsRef,
          loadOfflineDb: async () => ({}) as never,
          actionsRef: {
            current: {
              getCurrentOverallPos: () => 45,
              selectTrack,
              syncProgressNow,
            },
          },
        })
      );
      return { hook, hasUnsyncedLocalChangeRef, lastLocalProgressMsRef };
    };

    // 1. Modern APK with jumpToBookmark / returnFromBookmark / stayAtBookmarkPosition
    const jumpToBookmark = mock();
    const returnFromBookmark = mock();
    const stayAtBookmarkPosition = mock();
    (window as unknown as { AudiobookNative?: unknown }).AudiobookNative = {
      isAndroid: () => true,
      jumpToBookmark,
      returnFromBookmark,
      stayAtBookmarkPosition,
    };

    const modern = mountBookmarks();
    await act(async () => {
      await modern.hook.result.current.jumpToBookmark(bookmark, true);
    });
    expect(jumpToBookmark).toHaveBeenCalledWith(1, 123, 'Chapter Reveal', true);
    expect(selectTrack).not.toHaveBeenCalled();
    expect(modern.hook.result.current.bookmarkReturnPosition?.positionSec).toBe(45);

    await act(async () => {
      await modern.hook.result.current.returnFromBookmark();
    });
    expect(returnFromBookmark).toHaveBeenCalledTimes(1);
    expect(selectTrack).not.toHaveBeenCalled();
    expect(modern.hook.result.current.bookmarkReturnPosition).toBeNull();

    await act(async () => {
      await modern.hook.result.current.jumpToBookmark(bookmark, false);
      await modern.hook.result.current.stayAtBookmarkPosition();
    });
    expect(stayAtBookmarkPosition).toHaveBeenCalledTimes(1);
    expect(syncProgressNow).not.toHaveBeenCalled();
    expect(modern.hasUnsyncedLocalChangeRef.current).toBe(false);
    modern.hook.unmount();

    // 2. Older APK without native bookmark methods -> falls back cleanly
    (window as unknown as { AudiobookNative?: unknown }).AudiobookNative = {
      isAndroid: () => true,
    };

    const legacy = mountBookmarks();
    await act(async () => {
      await legacy.hook.result.current.jumpToBookmark(bookmark, true);
    });
    expect(selectTrack).toHaveBeenCalledTimes(1);
    expect(selectTrack).toHaveBeenLastCalledWith(1, 123, true);
    expect(legacy.hook.result.current.bookmarkReturnPosition).toEqual({
      bookId: 'book-1',
      trackIndex: 0,
      trackId: 'track-1',
      positionSec: 45,
      overallTimeSec: 45,
      bookmarkTitle: 'Chapter Reveal',
    });

    await act(async () => {
      await legacy.hook.result.current.returnFromBookmark();
    });
    expect(selectTrack).toHaveBeenCalledTimes(2);
    expect(selectTrack).toHaveBeenLastCalledWith(0, 45, true);
    expect(legacy.hook.result.current.bookmarkReturnPosition).toBeNull();

    await act(async () => {
      await legacy.hook.result.current.jumpToBookmark(bookmark, false);
      await legacy.hook.result.current.stayAtBookmarkPosition();
    });
    expect(legacy.hasUnsyncedLocalChangeRef.current).toBe(true);
    expect(legacy.lastLocalProgressMsRef.current).not.toBeNull();
    expect(syncProgressNow).toHaveBeenCalledTimes(1);
    expect(legacy.hook.result.current.bookmarkReturnPosition).toBeNull();
  });
});
