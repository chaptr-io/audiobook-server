import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { useBookLifecycle } from '../src/context/player/useBookLifecycle';
import { api } from '../src/lib/api';
import type { TimeUpdateGate } from '../src/lib/player-time-gate';
import type { BookDetail, PlaybackSource } from '../src/types/api';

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
  playBook: (bookId: string, options?: { trackId?: string; positionSec?: number }) => Promise<void>;
  getBookState: () => BookDetail | null;
  getSourceState: () => PlaybackSource;
}

function LifecycleHarness({ onReady }: { onReady: (controls: HarnessControls) => void }) {
  const bookRef = { current: null as BookDetail | null };
  let sourceState: PlaybackSource = 'stream';

  const lifecycle = useBookLifecycle({
    audioRef: { current: null },
    bookRef,
    trackIndexRef: { current: 0 },
    currentTimeRef: { current: 0 },
    isPlayingRef: { current: false },
    prefsRef: { current: {} as never },
    timeGateRef: { current: { clearPendingTime: () => {} } as unknown as TimeUpdateGate },
    audioLoadGenRef: { current: 0 },
    playBookGenRef: { current: 0 },
    isPreviewOnlyRef: { current: false },
    isStandbyBookRef: { current: false },
    isCachedStandbyRef: { current: false },
    lastPausedAtMsRef: { current: null },
    manualSeekSincePauseRef: { current: false },
    pendingSeekRef: { current: null },
    hasUnsyncedLocalChangeRef: { current: false },
    lastLocalProgressMsRef: { current: null },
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
    setIsPlaying: () => {},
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
    loadOfflineDb: async () => ({}) as never,
    loadWebDownloads: async () => ({}) as never,
    cancelStreamRecovery: () => {},
    flushListeningSession: async () => {},
    loadTrackIntoAudio: async () => {},
    revokeActiveObjectUrl: () => {},
    syncBookmarksForBook: () => {},
    syncProgressNow: async () => {},
    unlockAudioForGesture: () => {},
  });

  onReady({
    playBook: lifecycle.playBook,
    getBookState: () => bookRef.current,
    getSourceState: () => sourceState,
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
    const getBookSpy = spyOn(api, 'getBook').mockImplementation(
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
    const getBookSpy = spyOn(api, 'getBook').mockImplementation((id: string) => {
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
});
