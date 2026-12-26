import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlaybackSource } from '../src/context/player/types';
import { useBookLifecycle } from '../src/context/player/useBookLifecycle';
import { useNativeAndroidSync } from '../src/context/player/useNativeAndroidSync';
import { booksApi } from '../src/lib/api/books';
import { NATIVE_STATE_EVENT, type NativePlayerStateSnapshot } from '../src/lib/native-bridge';
import type { TimeUpdateGate } from '../src/lib/player-time-gate';
import type { BookDetail } from '../src/types/api';
import { setupDomEnvironment } from './helpers/dom-setup';

function makeBook(id: string, title: string, trackId = `track-${id}`): BookDetail {
  return {
    id,
    libraryId: 'lib-1',
    title,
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
    durationSec: 600,
    sizeBytes: 1000,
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
        id: trackId,
        bookId: id,
        trackIndex: 0,
        title: 'Track 1',
        filename: 'track1.mp3',
        relativePath: 'track1.mp3',
        fullPath: '/test/track1.mp3',
        durationSec: 600,
        sizeBytes: 1000,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 128000,
        sampleRate: 44100,
        channels: 2,
        fingerprint: `fp-${trackId}`,
      },
    ],
    chapters: [],
    bookmarks: [],
  } as unknown as BookDetail;
}

interface HarnessControls {
  playBook: (
    bookId: string,
    options?: { trackId?: string; positionSec?: number; autoplay?: boolean; versionId?: string }
  ) => Promise<void>;
  playPreviewBook: (book: BookDetail, options?: { autoplay?: boolean }) => Promise<void>;
  activateStandbyBook: (trackIndex: number, startSec: number, autoplay: boolean) => Promise<void>;
  refreshActiveBookMetadata: (
    targetBookId?: string | null,
    forceCoverBump?: boolean
  ) => Promise<void>;
  getBookState: () => BookDetail | null;
  getSourceState: () => PlaybackSource;
  getIsPreviewOnly: () => boolean;
  getPreviewPausePending: () => { untilMs: number } | null;
  getStopPreviewCalls: () => number;
  setIsPlaying: (playing: boolean) => void;
}

function LifecycleHarness({ onReady }: { onReady: (controls: HarnessControls) => void }) {
  const bookRef = { current: null as BookDetail | null };
  const isPlayingRef = { current: false };
  const isPreviewOnlyRef = { current: false };
  const previewNativePausePendingRef = { current: null as { untilMs: number } | null };
  let sourceState: PlaybackSource = 'stream';
  let stopPreviewCalls = 0;

  const lifecycle = useBookLifecycle({
    audioRef: { current: null },
    bookRef,
    trackIndexRef: { current: 0 },
    currentTimeRef: { current: 0 },
    isPlayingRef,
    prefsRef: { current: {} as never },
    timeGateRef: { current: { clearPendingTime: () => {} } as unknown as TimeUpdateGate },
    audioLoadGenRef: { current: 0 },
    playBookGenRef: { current: 0 },
    isPreviewOnlyRef,
    previewNativePausePendingRef,
    isStandbyBookRef: { current: false },
    isCachedStandbyRef: { current: false },
    lastPausedAtMsRef: { current: null },
    manualSeekSincePauseRef: { current: false },
    pendingSeekRef: { current: null },
    hasUnsyncedLocalChangeRef: { current: false },
    lastLocalProgressMsRef: { current: null },
    finishedBookIdRef: { current: null },
    loadedStreamUrlRef: { current: null },
    metadataRefreshReqIdRef: { current: 0 },
    nativeHadActiveBookRef: { current: false },
    pendingNativeBookRef: { current: null },
    sleepWarningFiredKeyRef: { current: null },
    applyRemoteProgressRef: { current: () => {} },
    recordPositionHistoryRef: { current: () => {} },
    setBook: (next) => {
      bookRef.current = typeof next === 'function' ? next(bookRef.current) : next;
    },
    setCurrentTrackIndex: () => {},
    setCurrentTime: () => {},
    setDuration: () => {},
    setIsPlaying: (next) => {
      isPlayingRef.current = typeof next === 'function' ? next(isPlayingRef.current) : next;
    },
    setIsBuffering: () => {},
    setIsPreviewOnly: () => {},
    setPlaybackError: () => {},
    setPlaybackSource: (next) => {
      sourceState = typeof next === 'function' ? next(sourceState) : next;
    },
    setCoverVersion: () => {},
    setSleepTimer: () => {},
    setSleepRemainingSec: () => {},
    setBookmarkReturnPosition: () => {},
    setUserClosed: () => {},
    loadOfflineDb: async () =>
      ({
        getOfflineBook: async () => null,
        getPendingProgress: async () => null,
        reconcileBookProgress: (b: BookDetail) => b,
      }) as never,
    loadWebDownloads: async () => ({}) as never,
    cancelStreamRecovery: () => {},
    flushListeningSession: async () => {},
    loadTrackIntoAudio: async (targetBook, _trackIndex, _startSec, autoplay) => {
      bookRef.current = targetBook;
      isPlayingRef.current = autoplay;
    },
    revokeActiveObjectUrl: () => {},
    stopPreviewAudio: () => {
      stopPreviewCalls += 1;
      previewNativePausePendingRef.current = null;
      isPreviewOnlyRef.current = false;
    },
    syncBookmarksForBook: () => {},
    syncProgressNow: async () => {},
    unlockAudioForGesture: () => {},
  });

  onReady({
    playBook: lifecycle.playBook,
    playPreviewBook: lifecycle.playPreviewBook,
    activateStandbyBook: lifecycle.activateStandbyBook,
    refreshActiveBookMetadata: lifecycle.refreshActiveBookMetadata,
    getBookState: () => bookRef.current,
    getSourceState: () => sourceState,
    getIsPreviewOnly: () => isPreviewOnlyRef.current,
    getPreviewPausePending: () => previewNativePausePendingRef.current,
    getStopPreviewCalls: () => stopPreviewCalls,
    setIsPlaying: (playing: boolean) => {
      isPlayingRef.current = playing;
    },
  });
  return null;
}

describe('useBookLifecycle native playback fast-path (H14)', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('starts native playback immediately from offline metadata without waiting on api.getBook', async () => {
    const localBook = makeBook('book-1', 'Local Cached Title');
    const serverUpdatedBook = makeBook('book-1', 'Fresh Server Title');
    const playCalls: Array<{ bookId: string; trackId: string; pos: number; autoplay: boolean }> =
      [];

    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        getDownloadedBookJson: (id: string) => (id === 'book-1' ? JSON.stringify(localBook) : null),
        playBook: mock((bookId: string, trackId: string, pos: number, autoplay: boolean) => {
          playCalls.push({ bookId, trackId, pos, autoplay });
        }),
      },
    };

    let resolveGetBook!: (book: BookDetail) => void;
    const getBookSpy = spyOn(booksApi, 'getBook').mockImplementation(
      () =>
        new Promise<BookDetail>((resolve) => {
          resolveGetBook = resolve;
        })
    );
    spies.push(getBookSpy);

    let controls: HarnessControls | null = null;
    renderToStaticMarkup(<LifecycleHarness onReady={(c) => (controls = c)} />);
    expect(controls).not.toBeNull();

    await controls!.playBook('book-1');

    expect(playCalls).toEqual([{ bookId: 'book-1', trackId: '', pos: 0, autoplay: true }]);
    expect(controls!.getBookState()?.title).toBe('Local Cached Title');
    expect(controls!.getSourceState()).toBe('local');
    expect(getBookSpy).toHaveBeenCalledTimes(1);

    // Background metadata refresh updates active book once network resolves
    resolveGetBook(serverUpdatedBook);
    await new Promise((r) => setTimeout(r, 0));
    expect(controls!.getBookState()?.title).toBe('Fresh Server Title');
    expect(playCalls).toHaveLength(1);
  });

  it('ignores stale delayed api.getBook metadata after switching to another book', async () => {
    const localBook1 = makeBook('book-1', 'Offline Book 1');
    const staleServerBook1 = makeBook('book-1', 'Stale Book 1 Update');
    const book2 = makeBook('book-2', 'Book 2');
    const playCalls: string[] = [];

    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        getDownloadedBookJson: (id: string) =>
          id === 'book-1' ? JSON.stringify(localBook1) : null,
        playBook: mock((bookId: string) => {
          playCalls.push(bookId);
        }),
      },
    };

    let resolveBook1!: (book: BookDetail) => void;
    const getBookSpy = spyOn(booksApi, 'getBook').mockImplementation((id: string) => {
      if (id === 'book-1') {
        return new Promise<BookDetail>((resolve) => {
          resolveBook1 = resolve;
        });
      }
      return Promise.resolve(book2);
    });
    spies.push(getBookSpy);

    let controls: HarnessControls | null = null;
    renderToStaticMarkup(<LifecycleHarness onReady={(c) => (controls = c)} />);

    await controls!.playBook('book-1');
    await controls!.playBook('book-2');

    expect(playCalls).toEqual(['book-1', 'book-2']);
    expect(controls!.getBookState()?.id).toBe('book-2');

    // Late resolution for book-1 must NOT overwrite active book-2
    resolveBook1(staleServerBook1);
    await new Promise((r) => setTimeout(r, 0));
    expect(controls!.getBookState()?.id).toBe('book-2');
    expect(controls!.getBookState()?.title).toBe('Book 2');
  });

  it('pauses native playback once when starting a preview, does not unpause native when switching previews, and stops preview on playBook', async () => {
    const libraryBook = makeBook('book-lib', 'A Darker Magic');
    const opus1 = makeBook('version-1', 'Beginnings (OPUS 1)');
    const opus2 = makeBook('version-2', 'Beginnings (OPUS 2)');
    let togglePlayCalls = 0;
    const playCalls: string[] = [];

    (globalThis as { window?: unknown }).window = {
      AudiobookNative: {
        isAndroid: () => true,
        getDownloadedBookJson: (id: string) =>
          id === 'book-lib' ? JSON.stringify(libraryBook) : null,
        togglePlay: mock(() => {
          togglePlayCalls += 1;
        }),
        playBook: mock((bookId: string) => {
          playCalls.push(bookId);
        }),
      },
    };

    const getBookSpy = spyOn(booksApi, 'getBook').mockResolvedValue(libraryBook);
    spies.push(getBookSpy);

    let controls: HarnessControls | null = null;
    renderToStaticMarkup(<LifecycleHarness onReady={(c) => (controls = c)} />);
    expect(controls).not.toBeNull();

    // Library book is playing in native ExoPlayer
    await controls!.playBook('book-lib');
    controls!.setIsPlaying(true);

    // Starting first preview pauses native once and arms pause grace window
    await controls!.playPreviewBook(opus1, { autoplay: true });
    expect(togglePlayCalls).toBe(1);
    expect(controls!.getIsPreviewOnly()).toBe(true);
    expect(controls!.getBookState()?.id).toBe('version-1');
    expect(controls!.getPreviewPausePending()).not.toBeNull();

    // Switching to second preview while first preview is playing must NOT toggle native again
    await controls!.playPreviewBook(opus2, { autoplay: true });
    expect(togglePlayCalls).toBe(1);
    expect(controls!.getBookState()?.id).toBe('version-2');
    expect(controls!.getPreviewPausePending()).toBeNull();

    // Switching back to a library book stops the HTML5 preview cleanly
    await controls!.playBook('book-lib');
    expect(controls!.getStopPreviewCalls()).toBe(1);
    expect(controls!.getIsPreviewOnly()).toBe(false);
    expect(playCalls).toEqual(['book-lib', 'book-lib']);
  });

  it('preserves activeVersionId on activateStandbyBook and refreshActiveBookMetadata', async () => {
    const dom = setupDomEnvironment();
    try {
      const altBook = { ...makeBook('book-ver', 'Alt Book'), activeVersionId: 'ver-2' };
      const getBookSpy = spyOn(booksApi, 'getBook').mockResolvedValue(altBook);
      spies.push(getBookSpy);

      let controls: HarnessControls | null = null;
      render(
        <LifecycleHarness
          onReady={(c) => {
            controls = c;
          }}
        />
      );

      await act(async () => {
        await controls!.playBook('book-ver', { versionId: 'ver-2', autoplay: false });
      });
      expect(getBookSpy).toHaveBeenCalledWith('book-ver', 'ver-2');

      getBookSpy.mockClear();
      await act(async () => {
        await controls!.refreshActiveBookMetadata('book-ver', false);
      });
      expect(getBookSpy).toHaveBeenCalledWith('book-ver', 'ver-2');

      getBookSpy.mockClear();
      await act(async () => {
        await controls!.activateStandbyBook(0, 12, true);
      });
      expect(getBookSpy).toHaveBeenCalledWith('book-ver', 'ver-2');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });
});

function makeNativeSnapshot(
  overrides: Partial<NativePlayerStateSnapshot> = {}
): NativePlayerStateSnapshot {
  return {
    bookId: 'book-lib',
    trackIndex: 0,
    trackId: 'track-book-lib',
    currentTime: 12,
    duration: 19,
    isPlaying: false,
    isBuffering: false,
    playbackRate: 1,
    volumeBoostDb: 0,
    sleepTimerKind: 'off',
    sleepRemainingSec: null,
    rewindSec: 15,
    forwardSec: 30,
    progress: null,
    ...overrides,
  };
}

function NativeSyncProbe({ params }: { params: Parameters<typeof useNativeAndroidSync>[0] }) {
  useNativeAndroidSync(params);
  return null;
}

describe('useNativeAndroidSync preview isolation', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
    cleanup();
  });

  it('ignores paused/idle native snapshots and in-flight playing ticks while previewing, then yields when native resumes', async () => {
    const dom = setupDomEnvironment();
    try {
      const libraryBook = makeBook('book-lib', 'A Darker Magic');
      const opusPreview = makeBook('version-opus-1', 'Beginnings (OPUS · 48k · Mono)');
      const getBookSpy = spyOn(booksApi, 'getBook').mockResolvedValue(libraryBook);
      spies.push(getBookSpy);

      (window as unknown as { AudiobookNative: Record<string, unknown> }).AudiobookNative = {
        isAndroid: () => true,
        requestStateSync: () => {},
        getDownloadedBookJson: () => null,
      };

      const bookRef = { current: opusPreview as BookDetail | null };
      const isPreviewOnlyRef = { current: true };
      const previewNativePausePendingRef = {
        current: { untilMs: Date.now() + 2000 } as { untilMs: number } | null,
      };
      let isPlayingState = true;
      let stopPreviewCalls = 0;

      render(
        <NativeSyncProbe
          params={{
            bookRef,
            isPreviewOnlyRef,
            previewNativePausePendingRef,
            isStandbyBookRef: { current: false },
            isCachedStandbyRef: { current: false },
            nativeHadActiveBookRef: { current: true },
            pendingNativeBookRef: { current: null },
            prefsRef: {
              current: {
                sleepTimerDefaultMinutes: 15,
                sleepTimerMode: 'off',
                autoNormalizeEnabled: false,
                drcEnabled: false,
              } as never,
            },
            timeGateRef: {
              current: {
                clearPending: () => {},
                pushTime: () => {},
                pushSleepRemaining: () => {},
              } as unknown as TimeUpdateGate,
            },
            trackIndexRef: { current: 0 },
            currentTimeRef: { current: 0 },
            defaultPlaybackRateRef: { current: 1 },
            defaultVolumeBoostDbRef: { current: 0 },
            lastNativeAudioRef: { current: null },
            lastNativeEqRef: { current: null },
            eqDiffersFromDefaultRef: { current: () => false },
            bookmarkReturnPositionRef: { current: null },
            setBook: (next) => {
              bookRef.current = typeof next === 'function' ? next(bookRef.current) : next;
            },
            setPrefsState: () => {},
            setIsPlaying: (next) => {
              isPlayingState = typeof next === 'function' ? next(isPlayingState) : next;
            },
            setIsBuffering: () => {},
            setPlaybackSource: () => {},
            setPlaybackError: () => {},
            setCurrentTime: () => {},
            setDuration: () => {},
            setSleepTimer: () => {},
            setSleepRemainingSec: () => {},
            setUserClosed: () => {},
            setCurrentTrackIndex: () => {},
            setDefaultPlaybackRateState: () => {},
            setPlaybackRateState: () => {},
            setHasBookRateOverride: () => {},
            setDefaultVolumeBoostDbState: () => {},
            setVolumeBoostDbState: () => {},
            setHasBookBoostOverride: () => {},
            setAutoNormalizeEnabledState: () => {},
            setHasBookAutoNormalizeOverride: () => {},
            setDrcEnabledState: () => {},
            setHasBookDrcOverride: () => {},
            setDefaultEqPresetState: () => {},
            setDefaultEqBandsState: () => {},
            setEqPresetState: () => {},
            setEqBandsState: () => {},
            setHasBookEqOverride: () => {},
            setBookmarkReturnPosition: () => {},
            stopPreviewAudio: () => {
              stopPreviewCalls += 1;
              previewNativePausePendingRef.current = null;
              isPreviewOnlyRef.current = false;
            },
            notifyProgressListeners: () => {},
            syncBookmarksForBook: () => {},
          }}
        />
      );

      // 1. In-flight playing tick from native before pause settles must be ignored
      act(() => {
        window.dispatchEvent(
          new window.CustomEvent<NativePlayerStateSnapshot>(NATIVE_STATE_EVENT, {
            detail: makeNativeSnapshot({ isPlaying: true }),
          })
        );
      });
      expect(bookRef.current?.id).toBe('version-opus-1');
      expect(isPlayingState).toBe(true);
      expect(stopPreviewCalls).toBe(0);

      // 2. Paused native snapshot (echo after pausing native) must be ignored and clear pending grace window
      act(() => {
        window.dispatchEvent(
          new window.CustomEvent<NativePlayerStateSnapshot>(NATIVE_STATE_EVENT, {
            detail: makeNativeSnapshot({ isPlaying: false }),
          })
        );
      });
      expect(bookRef.current?.id).toBe('version-opus-1');
      expect(isPlayingState).toBe(true);
      expect(previewNativePausePendingRef.current).toBeNull();
      expect(stopPreviewCalls).toBe(0);
      expect(getBookSpy).not.toHaveBeenCalled();

      // 3. Explicit external native resume stops preview and hands state back to native
      await act(async () => {
        window.dispatchEvent(
          new window.CustomEvent<NativePlayerStateSnapshot>(NATIVE_STATE_EVENT, {
            detail: makeNativeSnapshot({ isPlaying: true }),
          })
        );
        await Promise.resolve();
      });
      expect(stopPreviewCalls).toBe(1);
      expect(isPreviewOnlyRef.current).toBe(false);
      expect(bookRef.current?.id).toBe('book-lib');
      expect(isPlayingState).toBe(true);
    } finally {
      cleanup();
      dom.cleanup();
    }
  });

  it('syncs native defaults, isPlayingLocal, playbackError, and activeVersionId without writing bogus per-book overrides', async () => {
    const dom = setupDomEnvironment();
    try {
      window.localStorage.clear();
      const altBook = { ...makeBook('book-alt', 'Alt Version Book'), activeVersionId: 'ver-alt' };
      const getBookSpy = spyOn(booksApi, 'getBook').mockResolvedValue(altBook);
      spies.push(getBookSpy);

      (window as unknown as { AudiobookNative: Record<string, unknown> }).AudiobookNative = {
        isAndroid: () => true,
        requestStateSync: () => {},
        getDownloadedBookJson: () => null,
      };

      const bookRef = { current: altBook as BookDetail | null };
      let playbackSource = 'stream' as PlaybackSource;
      let playbackError: string | null = null;
      let defaultRate = 1;
      let hasRateOverride = true;
      const defaultPlaybackRateRef = { current: 1 };
      let syncedPrefs = {
        sleepTimerDefaultMinutes: 15,
        sleepTimerMode: 'off',
        autoNormalizeEnabled: true,
        drcEnabled: false,
      };
      const prefsRef = { current: syncedPrefs as never };

      render(
        <NativeSyncProbe
          params={{
            bookRef,
            isPreviewOnlyRef: { current: false },
            previewNativePausePendingRef: { current: null },
            isStandbyBookRef: { current: false },
            isCachedStandbyRef: { current: false },
            nativeHadActiveBookRef: { current: true },
            pendingNativeBookRef: { current: null },
            prefsRef,
            timeGateRef: {
              current: {
                clearPending: () => {},
                pushTime: () => {},
                pushSleepRemaining: () => {},
              } as unknown as TimeUpdateGate,
            },
            trackIndexRef: { current: 0 },
            currentTimeRef: { current: 0 },
            defaultPlaybackRateRef,
            defaultVolumeBoostDbRef: { current: 0 },
            lastNativeAudioRef: {
              current: {
                bookId: 'book-alt',
                playbackRate: 1,
                volumeBoostDb: 0,
                autoNormalizeEnabled: true,
                drcEnabled: false,
              },
            },
            lastNativeEqRef: { current: null },
            eqDiffersFromDefaultRef: { current: () => false },
            bookmarkReturnPositionRef: { current: null },
            setBook: (next) => {
              bookRef.current = typeof next === 'function' ? next(bookRef.current) : next;
            },
            setPrefsState: (next) => {
              syncedPrefs = (typeof next === 'function'
                ? next(syncedPrefs as never)
                : next) as unknown as typeof syncedPrefs;
            },
            setIsPlaying: () => {},
            setIsBuffering: () => {},
            setPlaybackSource: (next) => {
              playbackSource = typeof next === 'function' ? next(playbackSource) : next;
            },
            setPlaybackError: (next) => {
              playbackError = typeof next === 'function' ? next(playbackError) : next;
            },
            setCurrentTime: () => {},
            setDuration: () => {},
            setSleepTimer: () => {},
            setSleepRemainingSec: () => {},
            setUserClosed: () => {},
            setCurrentTrackIndex: () => {},
            setDefaultPlaybackRateState: (next) => {
              defaultRate = typeof next === 'function' ? next(defaultRate) : next;
            },
            setPlaybackRateState: () => {},
            setHasBookRateOverride: (next) => {
              hasRateOverride = typeof next === 'function' ? next(hasRateOverride) : next;
            },
            setDefaultVolumeBoostDbState: () => {},
            setVolumeBoostDbState: () => {},
            setHasBookBoostOverride: () => {},
            setAutoNormalizeEnabledState: () => {},
            setHasBookAutoNormalizeOverride: () => {},
            setDrcEnabledState: () => {},
            setHasBookDrcOverride: () => {},
            setDefaultEqPresetState: () => {},
            setDefaultEqBandsState: () => {},
            setEqPresetState: () => {},
            setEqBandsState: () => {},
            setHasBookEqOverride: () => {},
            setBookmarkReturnPosition: () => {},
            stopPreviewAudio: () => {},
            notifyProgressListeners: () => {},
            syncBookmarksForBook: () => {},
          }}
        />
      );

      await act(async () => {
        window.dispatchEvent(
          new window.CustomEvent<NativePlayerStateSnapshot>(NATIVE_STATE_EVENT, {
            detail: makeNativeSnapshot({
              bookId: 'book-alt',
              activeVersionId: 'ver-alt',
              playbackRate: 1.5,
              defaultPlaybackRate: 1.5,
              defaultAutoNormalizeEnabled: false,
              defaultDrcEnabled: true,
              autoNormalizeEnabled: false,
              drcEnabled: true,
              isPlayingLocal: true,
              playbackError: 'Stream dropped',
            }),
          })
        );
        await Promise.resolve();
      });

      expect(defaultRate).toBe(1.5);
      expect(defaultPlaybackRateRef.current).toBe(1.5);
      expect(hasRateOverride).toBe(false);
      expect(syncedPrefs.autoNormalizeEnabled).toBe(false);
      expect(syncedPrefs.drcEnabled).toBe(true);
      expect(playbackSource as PlaybackSource).toBe('local');
      expect(playbackError as string | null).toBe('Stream dropped');
      expect(
        JSON.parse(window.localStorage.getItem('audiobook_per_book_playback_overrides_v1') ?? '{}')
      ).toEqual({});
    } finally {
      cleanup();
      dom.cleanup();
    }
  });
});
