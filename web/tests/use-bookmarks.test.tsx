import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { PENDING_SYNC_CHANGED_EVENT } from '../src/context/DownloadsContext';
import { useBookmarks } from '../src/context/player/useBookmarks';
import { playerApi } from '../src/lib/api/player';
import type { BookDetail, Bookmark } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(bookmarks: Bookmark[] = []): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Bookmarks Test Book',
    subtitle: null,
    author: 'Author',
    narrator: null,
    series: null,
    seriesIndex: null,
    seriesList: [],
    description: null,
    genres: [],
    tags: [],
    publishedYear: null,
    publisher: null,
    isbn: null,
    asin: null,
    language: null,
    explicit: false,
    abridged: false,
    coverUrl: null,
    durationSec: 1200,
    sizeBytes: 2000,
    trackCount: 1,
    chapterCount: 0,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    relativePath: 'test',
    fullPath: '/test',
    pathKind: 'directory',
    progress: null,
    tracks: [
      {
        id: 'track-1',
        index: 0,
        title: 'Track 1',
        filename: 'track1.mp3',
        relativePath: 'track1.mp3',
        durationSec: 1200,
        sizeBytes: 2000,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 128000,
        sampleRate: 44100,
        channels: 2,
      },
    ],
    chapters: [],
    bookmarks,
  } as unknown as BookDetail;
}

interface PendingOp {
  id: string;
  bookId: string;
  op: 'create' | 'update' | 'delete';
  bookmarkId: string;
  timeSec?: number;
  title?: string;
  createdAt: string;
}

describe('useBookmarks', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];
  const originalCustomEvent = globalThis.CustomEvent;

  beforeEach(() => {
    dom = setupDomEnvironment();
    globalThis.CustomEvent = dom.window.CustomEvent as unknown as typeof CustomEvent;
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
    cleanup();
    dom.cleanup();
    globalThis.CustomEvent = originalCustomEvent;
  });

  it('uses effective track position when creating a bookmark while audio is loading (readyState === 0)', async () => {
    const book = makeBook();
    const bookRef = { current: book as BookDetail | null };
    const pendingSeekRef = { current: 321.5 as number | null };
    const currentTimeRef = { current: 321.5 };
    const fakeAudio = {
      readyState: 0,
      error: null,
      currentTime: 0,
    } as unknown as HTMLAudioElement;

    const createCalls: Array<{
      bookId: string;
      payload: { trackId?: string | null; positionSec?: number; timeSec?: number; title?: string };
    }> = [];
    spies.push(
      spyOn(playerApi, 'createBookmark').mockImplementation(async (bookId, payload) => {
        createCalls.push({ bookId, payload });
        return {
          bookmark: {
            id: 'srv-bm-1',
            bookId,
            trackId: payload.trackId ?? null,
            positionSec: payload.positionSec ?? 0,
            timeSec: payload.timeSec ?? payload.positionSec ?? 0,
            title: payload.title ?? 'Bookmark',
            createdAt: '2026-01-02T00:00:00.000Z',
            updatedAt: '2026-01-02T00:00:00.000Z',
          },
        };
      })
    );

    const updateOfflineBookBookmarks = mock(async () => {});
    let apiHook!: ReturnType<typeof useBookmarks>;

    function Probe() {
      apiHook = useBookmarks({
        bookRef,
        setBook: (next) => {
          bookRef.current = typeof next === 'function' ? next(bookRef.current) : next;
        },
        audioRef: { current: fakeAudio },
        pendingSeekRef,
        trackIndexRef: { current: 0 },
        currentTimeRef,
        isPlayingRef: { current: false },
        isStandbyBookRef: { current: false },
        isPreviewOnlyRef: { current: false },
        hasUnsyncedLocalChangeRef: { current: false },
        lastLocalProgressMsRef: { current: null },
        loadOfflineDb: async () => ({ updateOfflineBookBookmarks }) as never,
        actionsRef: {
          current: {
            getCurrentOverallPos: () => pendingSeekRef.current ?? currentTimeRef.current,
            selectTrack: async () => {},
            syncProgressNow: async () => {},
          },
        },
      });
      return null;
    }

    render(<Probe />);

    await act(async () => {
      await apiHook.createBookmark('During load');
    });
    expect(createCalls[0]?.payload.positionSec).toBe(321.5);
    expect(createCalls[0]?.payload.timeSec).toBe(321.5);

    // Also falls back to currentTimeRef when pendingSeekRef is null while readyState === 0
    pendingSeekRef.current = null;
    currentTimeRef.current = 210;
    await act(async () => {
      await apiHook.createBookmark('Fallback');
    });
    expect(createCalls[1]?.payload.positionSec).toBe(210);
    expect(createCalls[1]?.payload.timeSec).toBe(210);
  });

  it('handles offline create -> remap event -> server delete and local-only delete cleanly', async () => {
    const book = makeBook();
    const bookRef = { current: book as BookDetail | null };
    const fakeAudio = {
      readyState: 4,
      error: null,
      currentTime: 95,
    } as unknown as HTMLAudioElement;

    const pendingOps: PendingOp[] = [];
    const savedOfflineBookmarks: Bookmark[][] = [];
    const loadOfflineDb = async () =>
      ({
        savePendingBookmarkOp: async (op: PendingOp) => {
          pendingOps.push(op);
        },
        listPendingBookmarkOps: async () => [...pendingOps],
        deletePendingBookmarkOp: async (opId: string) => {
          const idx = pendingOps.findIndex((o) => o.id === opId);
          if (idx !== -1) pendingOps.splice(idx, 1);
        },
        updateOfflineBookBookmarks: async (_bookId: string, items: Bookmark[]) => {
          savedOfflineBookmarks.push(items);
        },
      }) as never;

    spies.push(spyOn(playerApi, 'createBookmark').mockRejectedValue(new Error('offline')));
    const deleteSpy = spyOn(playerApi, 'deleteBookmark').mockResolvedValue({
      deleted: true,
      id: 'server-bm-99',
    });
    spies.push(deleteSpy);

    let pendingSyncEvents = 0;
    const onPendingChanged = () => {
      pendingSyncEvents += 1;
    };
    window.addEventListener(PENDING_SYNC_CHANGED_EVENT, onPendingChanged);

    let apiHook!: ReturnType<typeof useBookmarks>;

    function Probe() {
      apiHook = useBookmarks({
        bookRef,
        setBook: (next) => {
          bookRef.current = typeof next === 'function' ? next(bookRef.current) : next;
        },
        audioRef: { current: fakeAudio },
        pendingSeekRef: { current: null },
        trackIndexRef: { current: 0 },
        currentTimeRef: { current: 95 },
        isPlayingRef: { current: false },
        isStandbyBookRef: { current: false },
        isPreviewOnlyRef: { current: false },
        hasUnsyncedLocalChangeRef: { current: false },
        lastLocalProgressMsRef: { current: null },
        loadOfflineDb,
        actionsRef: {
          current: {
            getCurrentOverallPos: () => 95,
            selectTrack: async () => {},
            syncProgressNow: async () => {},
          },
        },
      });
      return null;
    }

    render(<Probe />);

    const observedUpdates: Bookmark[][] = [];
    const unsubscribe = apiHook.subscribeBookmarks((_bookId, items) => {
      observedUpdates.push(items);
    });

    // 1. Offline create produces a local-bm-* entry and queues a create op
    let created1: Bookmark | null = null;
    await act(async () => {
      created1 = await apiHook.createBookmark('Offline note 1');
    });
    expect(created1).not.toBeNull();
    expect(created1!.id.startsWith('local-bm-')).toBe(true);
    expect(pendingOps).toHaveLength(1);
    expect(pendingOps[0]?.op).toBe('create');
    expect(pendingSyncEvents).toBe(1);
    expect(bookRef.current?.bookmarks.map((b) => b.id)).toEqual([created1!.id]);

    // 2. Offline remap event replaces local-bm-* ID with the server-assigned ID
    const remappedBookmark: Bookmark = {
      ...created1!,
      id: 'server-bm-99',
      title: 'Offline note 1',
    };
    act(() => {
      window.dispatchEvent(
        new window.CustomEvent('audiobook-offline-bookmark-remapped', {
          detail: {
            bookId: 'book-1',
            localId: created1!.id,
            bookmark: remappedBookmark,
          },
        })
      );
    });
    expect(bookRef.current?.bookmarks.map((b) => b.id)).toEqual(['server-bm-99']);
    expect(observedUpdates[observedUpdates.length - 1]?.[0]?.id).toBe('server-bm-99');

    // 3. Deleting the remapped bookmark calls the server delete endpoint
    await act(async () => {
      await apiHook.deleteBookmark('server-bm-99');
    });
    expect(deleteSpy).toHaveBeenCalledWith('book-1', 'server-bm-99');
    expect(bookRef.current?.bookmarks).toEqual([]);

    // 4. Creating and deleting a local-only bookmark removes its pending op without calling API
    pendingOps.length = 0;
    let created2: Bookmark | null = null;
    await act(async () => {
      created2 = await apiHook.createBookmark('Temporary offline note');
    });
    expect(pendingOps).toHaveLength(1);

    await act(async () => {
      await apiHook.deleteBookmark(created2!.id);
    });
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(pendingOps).toHaveLength(0);
    expect(bookRef.current?.bookmarks).toEqual([]);
    expect(savedOfflineBookmarks.length).toBeGreaterThanOrEqual(3);

    unsubscribe();
    window.removeEventListener(PENDING_SYNC_CHANGED_EVENT, onPendingChanged);
  });

  it('edits and deletes bookmarks for a non-playing book via options.bookId without touching the active player book', async () => {
    const activeBook = makeBook();
    const bookRef = { current: null as BookDetail | null };
    const otherBookmark: Bookmark = {
      id: 'bm-other-1',
      bookId: 'book-2',
      trackId: 't-other',
      positionSec: 40,
      timeSec: 40,
      title: 'Original title',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    const updateSpy = spyOn(playerApi, 'updateBookmark').mockResolvedValue({
      bookmark: { ...otherBookmark, title: 'Renamed title' },
    });
    const deleteSpy = spyOn(playerApi, 'deleteBookmark').mockResolvedValue({
      deleted: true,
      id: 'bm-other-1',
    });
    spies.push(updateSpy, deleteSpy);

    const loadOfflineDb = async () =>
      ({
        getOfflineBook: async () => null,
        savePendingBookmarkOp: async () => {},
        listPendingBookmarkOps: async () => [],
        deletePendingBookmarkOp: async () => {},
        updateOfflineBookBookmarks: async () => {},
      }) as never;

    let apiHook!: ReturnType<typeof useBookmarks>;
    function Probe() {
      apiHook = useBookmarks({
        bookRef,
        setBook: (next) => {
          bookRef.current = typeof next === 'function' ? next(bookRef.current) : next;
        },
        audioRef: { current: null },
        pendingSeekRef: { current: null },
        trackIndexRef: { current: 0 },
        currentTimeRef: { current: 0 },
        isPlayingRef: { current: false },
        isStandbyBookRef: { current: false },
        isPreviewOnlyRef: { current: false },
        hasUnsyncedLocalChangeRef: { current: false },
        lastLocalProgressMsRef: { current: null },
        loadOfflineDb,
        actionsRef: {
          current: {
            getCurrentOverallPos: () => 0,
            selectTrack: async () => {},
            syncProgressNow: async () => {},
          },
        },
      });
      return null;
    }

    render(<Probe />);

    // 1. With no book loaded in player, updating/deleting targets book-2 cleanly
    const updated = await act(async () =>
      apiHook.updateBookmark('bm-other-1', 'Renamed title', {
        bookId: 'book-2',
        bookmarks: [otherBookmark],
      })
    );
    expect(updated?.title).toBe('Renamed title');
    expect(updateSpy).toHaveBeenCalledWith('book-2', 'bm-other-1', { title: 'Renamed title' });

    // 2. With a different book (book-1) loaded in player, deleting targets book-2 (not book-1)
    bookRef.current = activeBook;
    await act(async () => {
      await apiHook.deleteBookmark('bm-other-1', {
        bookId: 'book-2',
        bookmarks: [otherBookmark],
      });
    });
    expect(deleteSpy).toHaveBeenCalledWith('book-2', 'bm-other-1');
    expect(bookRef.current?.id).toBe('book-1');
  });

  it('does not broadcast an empty list when deleting a bookmark for an uncached non-playing book without options.bookmarks', async () => {
    const bookRef = { current: makeBook() as BookDetail | null };
    spies.push(spyOn(playerApi, 'deleteBookmark').mockRejectedValue(new Error('offline')));

    const loadOfflineDb = async () =>
      ({
        getOfflineBook: async () => null,
        savePendingBookmarkOp: async () => {},
        listPendingBookmarkOps: async () => [],
        deletePendingBookmarkOp: async () => {},
        updateOfflineBookBookmarks: async () => {},
      }) as never;

    let apiHook!: ReturnType<typeof useBookmarks>;
    function Probe() {
      apiHook = useBookmarks({
        bookRef,
        setBook: (next) => {
          bookRef.current = typeof next === 'function' ? next(bookRef.current) : next;
        },
        audioRef: { current: null },
        pendingSeekRef: { current: null },
        trackIndexRef: { current: 0 },
        currentTimeRef: { current: 0 },
        isPlayingRef: { current: false },
        isStandbyBookRef: { current: false },
        isPreviewOnlyRef: { current: false },
        hasUnsyncedLocalChangeRef: { current: false },
        lastLocalProgressMsRef: { current: null },
        loadOfflineDb,
        actionsRef: {
          current: {
            getCurrentOverallPos: () => 0,
            selectTrack: async () => {},
            syncProgressNow: async () => {},
          },
        },
      });
      return null;
    }

    render(<Probe />);

    const emitted: Array<{ bookId: string; items: Bookmark[] }> = [];
    const unsub = apiHook.subscribeBookmarks((bookId, items) => {
      emitted.push({ bookId, items });
    });

    await act(async () => {
      await apiHook.deleteBookmark('srv-bm-uncached', { bookId: 'book-uncached' });
      await apiHook.deleteBookmark('local-bm-uncached', { bookId: 'book-uncached' });
    });

    expect(emitted).toEqual([]);
    unsub();
  });
});
