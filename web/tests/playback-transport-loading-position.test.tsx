import { describe, expect, it, mock } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { usePlaybackTransport } from '../src/context/player/usePlaybackTransport';
import { buildBookTimeline } from '../src/lib/chapters';
import type { BookDetail } from '../src/types/api';

function makeMultiChapterBook(multiTrack = false): BookDetail {
  const tracks = multiTrack
    ? [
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
        {
          id: 'track-2',
          index: 1,
          title: 'Track 2',
          filename: 'track2.mp3',
          relativePath: 'track2.mp3',
          durationSec: 600,
          sizeBytes: 1000,
          mimeType: 'audio/mpeg',
          codec: 'mp3',
          bitrate: 128000,
          sampleRate: 44100,
          channels: 2,
        },
      ]
    : [
        {
          id: 'track-1',
          index: 0,
          title: 'Track 1',
          filename: 'track1.m4b',
          relativePath: 'track1.m4b',
          durationSec: 900,
          sizeBytes: 1000,
          mimeType: 'audio/mp4',
          codec: 'aac',
          bitrate: 128000,
          sampleRate: 44100,
          channels: 2,
        },
      ];

  const chapters = multiTrack
    ? [
        {
          id: 'ch-1',
          bookId: 'book-1',
          trackId: 'track-1',
          index: 0,
          title: 'Chapter 1',
          startSec: 0,
          endSec: 600,
        },
        {
          id: 'ch-2',
          bookId: 'book-1',
          trackId: 'track-2',
          index: 1,
          title: 'Chapter 2',
          startSec: 0,
          endSec: 300,
        },
        {
          id: 'ch-3',
          bookId: 'book-1',
          trackId: 'track-2',
          index: 2,
          title: 'Chapter 3',
          startSec: 300,
          endSec: 600,
        },
      ]
    : [
        {
          id: 'ch-1',
          bookId: 'book-1',
          trackId: 'track-1',
          index: 0,
          title: 'Chapter 1',
          startSec: 0,
          endSec: 300,
        },
        {
          id: 'ch-2',
          bookId: 'book-1',
          trackId: 'track-1',
          index: 1,
          title: 'Chapter 2',
          startSec: 300,
          endSec: 600,
        },
        {
          id: 'ch-3',
          bookId: 'book-1',
          trackId: 'track-1',
          index: 2,
          title: 'Chapter 3',
          startSec: 600,
          endSec: 900,
        },
      ];

  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Loading Position Test Book',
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
    durationSec: multiTrack ? 1200 : 900,
    sizeBytes: 2000,
    trackCount: tracks.length,
    chapterCount: chapters.length,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    relativePath: 'test',
    fullPath: '/test',
    pathKind: 'directory',
    progress: null,
    tracks,
    chapters,
    bookmarks: [],
  } as unknown as BookDetail;
}

interface HarnessOptions {
  book: BookDetail;
  trackIndex?: number;
  readyState?: number;
  audioError?: MediaError | null;
  audioCurrentTime?: number;
  pendingSeekSec?: number | null;
  fallbackCurrentTime?: number;
  loadTrackIntoAudio?: (
    targetBook: BookDetail,
    trackIndex: number,
    startSec: number,
    autoplay: boolean
  ) => Promise<void>;
}

function createHarness(opts: HarnessOptions) {
  const trackIndexRef = { current: opts.trackIndex ?? 0 };
  const pendingSeekRef = { current: opts.pendingSeekSec ?? null };
  const currentTimeRef = { current: opts.fallbackCurrentTime ?? 0 };
  const timeline = buildBookTimeline(opts.book);
  const trackDur = opts.book.tracks[trackIndexRef.current]?.durationSec ?? opts.book.durationSec;

  const fakeAudio = {
    paused: true,
    readyState: opts.readyState ?? 0,
    error: opts.audioError ?? null,
    currentTime: opts.audioCurrentTime ?? 0,
    duration: Number.NaN,
    play: mock(() => Promise.resolve()),
    pause: mock(() => {}),
  } as unknown as HTMLAudioElement;

  const setCurrentTimeCalls: number[] = [];
  const loadTrackCalls: Array<{ trackIndex: number; startSec: number; autoplay: boolean }> = [];

  const getCurrentOverallPos = () => {
    const offset = opts.book.tracks
      .slice(0, trackIndexRef.current)
      .reduce((acc, t) => acc + (t.durationSec || 0), 0);
    const localPos =
      pendingSeekRef.current ??
      (fakeAudio.readyState >= 1 && !fakeAudio.error
        ? fakeAudio.currentTime
        : currentTimeRef.current);
    return offset + localPos;
  };

  let transport!: ReturnType<typeof usePlaybackTransport>;

  function Probe() {
    transport = usePlaybackTransport({
      audioRef: { current: fakeAudio },
      bookRef: { current: opts.book },
      trackIndexRef,
      currentTimeRef,
      duration: trackDur,
      timelineRef: { current: timeline },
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
      pendingSeekRef,
      hasUnsyncedLocalChangeRef: { current: false },
      lastLocalProgressMsRef: { current: null },
      finishedBookIdRef: { current: null },
      recordPositionHistoryRef: { current: () => {} },
      bookmarkActionsRef: {
        current: {
          getCurrentOverallPos,
          selectTrack: async () => {},
          syncProgressNow: async () => {},
        },
      },
      setCurrentTime: (next) => {
        const val = typeof next === 'function' ? next(currentTimeRef.current) : next;
        setCurrentTimeCalls.push(val);
      },
      setCurrentTrackIndex: () => {},
      setDuration: () => {},
      setIsBuffering: () => {},
      setIsPlaying: () => {},
      setPlaybackError: () => {},
      loadOfflineDb: async () => ({}) as never,
      playBook: async () => {},
      activateStandbyBook: async () => {},
      cancelStreamRecovery: () => {},
      getCurrentOverallPos,
      loadTrackIntoAudio: async (targetBook, idx, startSec, autoplay) => {
        loadTrackCalls.push({ trackIndex: idx, startSec, autoplay });
        await opts.loadTrackIntoAudio?.(targetBook, idx, startSec, autoplay);
      },
      notifyProgressListeners: () => {},
      syncBookmarksForBook: () => {},
      syncProgressNow: async () => {},
      unlockAudioForGesture: () => {},
    });
    return null;
  }

  renderToStaticMarkup(<Probe />);

  return {
    transport,
    pendingSeekRef,
    currentTimeRef,
    setCurrentTimeCalls,
    loadTrackCalls,
  };
}

describe('usePlaybackTransport while audio is loading/recovering (Finding #4)', () => {
  it('skip(+15) and skip(-15) advance from pendingSeekRef instead of resetting to 0:15 when readyState === 0', () => {
    const book = makeMultiChapterBook(false);
    const harness = createHarness({
      book,
      readyState: 0,
      audioCurrentTime: 0,
      pendingSeekSec: 420,
      fallbackCurrentTime: 420,
    });

    harness.transport.skip(15);
    expect(harness.pendingSeekRef.current).toBe(435);
    expect(harness.currentTimeRef.current).toBe(435);

    harness.transport.skip(-30);
    expect(harness.pendingSeekRef.current).toBe(405);
    expect(harness.currentTimeRef.current).toBe(405);
  });

  it('skip(+15) uses fallback currentTimeRef when readyState === 0 and pendingSeekRef is null', () => {
    const book = makeMultiChapterBook(false);
    const harness = createHarness({
      book,
      readyState: 0,
      audioCurrentTime: 0,
      pendingSeekSec: null,
      fallbackCurrentTime: 240,
    });

    harness.transport.skip(15);
    expect(harness.pendingSeekRef.current).toBe(255);
    expect(harness.currentTimeRef.current).toBe(255);
  });

  it('skip(+15) ignores raw audio.currentTime when audio.error is set even if readyState >= 1', () => {
    const book = makeMultiChapterBook(false);
    const harness = createHarness({
      book,
      readyState: 4,
      audioError: { code: 2, message: 'MEDIA_ERR_NETWORK' } as MediaError,
      audioCurrentTime: 0,
      pendingSeekSec: 180,
      fallbackCurrentTime: 180,
    });

    harness.transport.skip(15);
    expect(harness.pendingSeekRef.current).toBe(195);
    expect(harness.currentTimeRef.current).toBe(195);
  });

  it('nextChapter and prevChapter resolve active chapter from pendingSeekRef when readyState === 0', async () => {
    const book = makeMultiChapterBook(false);

    // Position 350s is inside Chapter 2 (300..600). Raw audio.currentTime is 0 (Chapter 1).
    const nextHarness = createHarness({
      book,
      readyState: 0,
      audioCurrentTime: 0,
      pendingSeekSec: 350,
      fallbackCurrentTime: 350,
    });
    await nextHarness.transport.nextChapter();
    // Should advance to Chapter 3 (600s), NOT Chapter 2 (300s)
    expect(nextHarness.pendingSeekRef.current).toBe(600);
    expect(nextHarness.currentTimeRef.current).toBe(600);

    // prevChapter from 350s (>3s into Chapter 2) should restart Chapter 2 (300s), NOT go to 0s
    const prevHarness = createHarness({
      book,
      readyState: 0,
      audioCurrentTime: 0,
      pendingSeekSec: 350,
      fallbackCurrentTime: 350,
    });
    await prevHarness.transport.prevChapter();
    expect(prevHarness.pendingSeekRef.current).toBe(300);
    expect(prevHarness.currentTimeRef.current).toBe(300);
  });

  it('prevTrack restarts current track instead of jumping to previous track when pendingSeekRef > 5s during loading', async () => {
    const book = makeMultiChapterBook(true);
    const harness = createHarness({
      book,
      trackIndex: 1,
      readyState: 0,
      audioCurrentTime: 0,
      pendingSeekSec: 45,
      fallbackCurrentTime: 45,
    });

    await harness.transport.prevTrack();
    // Must restart track 2 (seek(0)), NOT switch to track 1 via loadTrackIntoAudio
    expect(harness.loadTrackCalls).toEqual([]);
    expect(harness.pendingSeekRef.current).toBe(0);
    expect(harness.currentTimeRef.current).toBe(0);
  });
});
