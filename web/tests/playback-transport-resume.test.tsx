import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { usePlaybackTransport } from '../src/context/player/usePlaybackTransport';
import { booksApi } from '../src/lib/api/books';
import * as apiClientModule from '../src/lib/api/client';
import type { BookDetail } from '../src/types/api';

function createFakeBook(): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Test Book',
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
        id: 'track-1',
        index: 0,
        title: 'Track 1',
        filename: 'track1.mp3',
        relativePath: 'track1.mp3',
        durationSec: 600,
        sizeBytes: 1000,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 128000,
        sampleRate: 44100,
        channels: 2,
      },
    ],
    chapters: [],
    bookmarks: [],
  } as unknown as BookDetail;
}

function TransportHarness({
  fakeAudio,
  book,
  onTransport,
  syncProgressNow = async () => {},
  loadTrackIntoAudio = async () => {},
  loadOfflineDb = async () => ({}) as never,
}: {
  fakeAudio: HTMLAudioElement;
  book: ReturnType<typeof createFakeBook>;
  onTransport: (value: ReturnType<typeof usePlaybackTransport>) => void;
  syncProgressNow?: (opts?: {
    overrideTrackId?: string;
    overridePosition?: number;
    overrideDuration?: number;
    requireActiveOrDirty?: boolean;
  }) => Promise<void>;
  loadTrackIntoAudio?: (
    targetBook: BookDetail,
    trackIndex: number,
    startSec: number,
    autoplay: boolean
  ) => Promise<void>;
  loadOfflineDb?: () => Promise<typeof import('../src/lib/offline-db')>;
}) {
  const transport = usePlaybackTransport({
    audioRef: { current: fakeAudio },
    bookRef: { current: book },
    trackIndexRef: { current: 0 },
    currentTimeRef: { current: 42 },
    duration: 600,
    timelineRef: {
      current: {
        tracks: book.tracks,
        chapters: [],
        totalDurationSec: 600,
        trackOffsets: [0],
        hasSelectableChapters: false,
        chapterSource: 'none',
      },
    },
    prefsRef: {
      current: {
        smartRewindEnabled: false,
        smartRewindMaxSec: 10,
      } as never,
    },
    timeGateRef: { current: { clearPendingTime: () => {} } as never },
    activeObjectUrlRef: { current: null },
    audioLoadGenRef: { current: 1 },
    isPreviewOnlyRef: { current: false },
    isStandbyBookRef: { current: false },
    lastChapterIdRef: { current: null },
    lastPausedAtMsRef: { current: null },
    manualSeekSincePauseRef: { current: false },
    pendingSeekRef: { current: null },
    hasUnsyncedLocalChangeRef: { current: false },
    lastLocalProgressMsRef: { current: null },
    finishedBookIdRef: { current: null },
    recordPositionHistoryRef: { current: () => {} },
    bookmarkActionsRef: {
      current: {
        getCurrentOverallPos: () => 42,
        selectTrack: async () => {},
        syncProgressNow: async () => {},
      },
    },
    setCurrentTime: () => {},
    setCurrentTrackIndex: () => {},
    setDuration: () => {},
    setIsBuffering: () => {},
    setIsPlaying: () => {},
    setPlaybackError: () => {},
    loadOfflineDb,
    playBook: async () => {},
    activateStandbyBook: async () => {},
    cancelStreamRecovery: () => {},
    getCurrentOverallPos: () => 42,
    loadTrackIntoAudio,
    notifyProgressListeners: () => {},
    syncBookmarksForBook: () => {},
    syncProgressNow,
    unlockAudioForGesture: () => {},
  });
  onTransport(transport);
  return null;
}

describe('usePlaybackTransport togglePlay', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
  });

  it('starts local audio.play() immediately without blocking on remote reconciliation and guards rapid double-taps', async () => {
    const ensureSpy = spyOn(apiClientModule, 'ensureFreshSession').mockImplementation(
      () => new Promise<boolean>(() => {})
    );
    spies.push(ensureSpy);

    let resolvePlay!: () => void;
    let playCalls = 0;
    const fakeAudioState = {
      paused: true,
      readyState: 4,
      error: null,
      currentTime: 42,
      duration: 600,
      play: mock(() => {
        playCalls += 1;
        return new Promise<void>((resolve) => {
          resolvePlay = () => {
            fakeAudioState.paused = false;
            resolve();
          };
        });
      }),
      pause: mock(() => {
        fakeAudioState.paused = true;
      }),
    };
    const fakeAudio = fakeAudioState as unknown as HTMLAudioElement;

    let transport: ReturnType<typeof usePlaybackTransport> | null = null;
    const book = createFakeBook();

    renderToStaticMarkup(
      <TransportHarness
        fakeAudio={fakeAudio}
        book={book}
        onTransport={(value) => {
          transport = value;
        }}
      />
    );
    expect(transport).not.toBeNull();

    // Rapid double-tap while audio.play() is still pending and remote session check is stalled
    const p1 = transport!.togglePlay();
    const p2 = transport!.togglePlay();

    expect(playCalls).toBe(1);
    expect(ensureSpy).toHaveBeenCalledTimes(1);

    resolvePlay();
    await Promise.all([p1, p2]);
    expect(fakeAudio.paused).toBe(false);

    // Pausing works cleanly
    await transport!.togglePlay();
    expect(fakeAudio.paused).toBe(true);
  });

  it('debounces rapid seek() progress syncs and flushes immediately on pause', async () => {
    const syncCalls: Array<{ overridePosition?: number }> = [];
    const fakeAudioState = {
      paused: false,
      readyState: 4,
      error: null,
      currentTime: 42,
      duration: 600,
      play: mock(() => Promise.resolve()),
      pause: mock(() => {
        fakeAudioState.paused = true;
      }),
    };
    const fakeAudio = fakeAudioState as unknown as HTMLAudioElement;

    let transport: ReturnType<typeof usePlaybackTransport> | null = null;
    const book = createFakeBook();

    renderToStaticMarkup(
      <TransportHarness
        fakeAudio={fakeAudio}
        book={book}
        syncProgressNow={async (opts) => {
          syncCalls.push({ overridePosition: opts?.overridePosition });
        }}
        onTransport={(value) => {
          transport = value;
        }}
      />
    );

    transport!.seek(100);
    transport!.seek(150);
    transport!.seek(200);
    // Not called synchronously during rapid seeks
    expect(syncCalls).toEqual([]);

    // Pausing immediately flushes the pending seek position
    await transport!.togglePlay();
    expect(syncCalls).toEqual([{ overridePosition: 200 }]);

    // Subsequent seek without pause flushes after debounce window
    transport!.seek(250);
    expect(syncCalls).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 500));
    expect(syncCalls).toEqual([{ overridePosition: 200 }, { overridePosition: 250 }]);
  });

  it('passes autoplay=true when adopt_server resolves while audio.play() is still pending', async () => {
    const book = createFakeBook();
    const serverBook: BookDetail = {
      ...book,
      progress: {
        bookId: book.id,
        trackId: 'track-1',
        positionSec: 180,
        overallPositionSec: 180,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-01-02T00:00:00.000Z',
        serverUpdatedAt: '2026-01-02T00:00:00.000Z',
      },
    };

    spies.push(spyOn(apiClientModule, 'ensureFreshSession').mockResolvedValue(true));
    spies.push(spyOn(booksApi, 'getBook').mockResolvedValue(serverBook));

    const loadTrackCalls: Array<{ trackIndex: number; startSec: number; autoplay: boolean }> = [];
    let resolvePlay!: () => void;
    const fakeAudioState = {
      paused: true,
      readyState: 4,
      error: null,
      currentTime: 42,
      duration: 600,
      play: mock(
        () =>
          new Promise<void>((resolve) => {
            resolvePlay = () => {
              fakeAudioState.paused = false;
              resolve();
            };
          })
      ),
      pause: mock(() => {
        fakeAudioState.paused = true;
      }),
    };
    const fakeAudio = fakeAudioState as unknown as HTMLAudioElement;

    let transport: ReturnType<typeof usePlaybackTransport> | null = null;
    renderToStaticMarkup(
      <TransportHarness
        fakeAudio={fakeAudio}
        book={book}
        loadOfflineDb={async () =>
          ({
            getPendingProgress: async () => null,
            reconcileBookProgress: (server: unknown) => server,
          }) as never
        }
        loadTrackIntoAudio={async (_targetBook, trackIndex, startSec, autoplay) => {
          loadTrackCalls.push({ trackIndex, startSec, autoplay });
        }}
        onTransport={(value) => {
          transport = value;
        }}
      />
    );

    // Start play: audio.play() stays pending so audio.paused is still true when adopt_server resolves
    const playPromise = transport!.togglePlay();
    await new Promise((r) => setTimeout(r, 20));

    expect(fakeAudio.paused).toBe(true);
    expect(loadTrackCalls).toEqual([{ trackIndex: 0, startSec: 180, autoplay: true }]);

    resolvePlay();
    await playPromise;
  });
});
