import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { DEFAULT_PREFS } from '../src/context/player/preferences';
import { useAudioElementEvents } from '../src/context/player/useAudioElementEvents';
import type { PlaybackActivityPauseReason } from '../src/lib/api/activity';
import type { BookTimeline } from '../src/lib/chapters';
import { createBufferingDelayController } from '../src/lib/player-buffering';
import type { SleepTimerMode, TimeUpdateGate } from '../src/lib/player-time-gate';
import { WebStreamRecoveryManager } from '../src/lib/stream-recovery';
import type { BookDetail, PlaybackPositionHistoryReason } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

interface FakeAudio {
  duration: number;
  currentTime: number;
  playbackRate: number;
  volume: number;
  paused: boolean;
  readyState: number;
  error: MediaError | null;
  src: string;
  getAttribute: (name: string) => string | null;
  addEventListener: (event: string, cb: () => void) => void;
  removeEventListener: (event: string, cb: () => void) => void;
  dispatch: (event: string) => void;
}

function createFakeAudio(initialDuration: number): FakeAudio {
  const listeners = new Map<string, Set<() => void>>();
  return {
    duration: initialDuration,
    currentTime: 0,
    playbackRate: 1,
    volume: 1,
    paused: false,
    readyState: 4,
    error: null,
    src: '/api/books/book-1/tracks/track-1/stream',
    getAttribute(name: string) {
      return name === 'src' ? this.src : null;
    },
    addEventListener(event: string, cb: () => void) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(cb);
    },
    removeEventListener(event: string, cb: () => void) {
      listeners.get(event)?.delete(cb);
    },
    dispatch(event: string) {
      for (const cb of listeners.get(event) ?? []) cb();
    },
  };
}

function makeBook(trackCount: number): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Test Book',
    subtitle: null,
    author: 'Author',
    authors: [],
    narrator: null,
    narrators: [],
    series: null,
    seriesIndex: null,
    seriesList: [],
    description: null,
    publisher: null,
    publishedYear: null,
    publishedDate: null,
    language: null,
    isbn: null,
    asin: null,
    genres: [],
    tags: [],
    rating: null,
    ratingCount: null,
    ratingSource: null,
    userRating: null,
    userReview: null,
    explicit: false,
    abridged: false,
    durationSec: trackCount * 600,
    sizeBytes: 1000,
    chapterCount: 0,
    audioCodec: 'aac',
    isSingleFile: trackCount === 1,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    isOrganized: null,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    folderId: 'folder-1',
    folderFullPath: '/books',
    relativePath: 'Test Book',
    fullPath: '/books/Test Book',
    pathKind: 'folder',
    tracks: Array.from({ length: trackCount }, (_, idx) => ({
      id: `track-${idx + 1}`,
      bookId: 'book-1',
      filename: `track-${idx + 1}.m4b`,
      relativePath: `track-${idx + 1}.m4b`,
      fullPath: `/books/track-${idx + 1}.m4b`,
      trackIndex: idx,
      discNumber: null,
      trackNumber: idx + 1,
      title: `Track ${idx + 1}`,
      durationSec: 600,
      sizeBytes: 1000,
      mimeType: 'audio/mp4',
      codec: 'aac',
      bitrate: 128000,
      sampleRate: 44100,
      channels: 2,
      fingerprint: `fp-track-${idx + 1}`,
      streamUrl: `/api/books/book-1/tracks/track-${idx + 1}/stream`,
      downloadUrl: `/api/books/book-1/tracks/track-${idx + 1}/download`,
    })),
    chapters: [],
    bookmarks: [],
    ebooks: [],
  };
}

interface HarnessProps {
  audio: FakeAudio;
  book: BookDetail;
  trackIndex: number;
  duration: number;
  onSync: (opts?: {
    isFinished?: boolean;
    creditDuration?: boolean;
    overrideTrackId?: string;
    overridePosition?: number;
    requireActiveOrDirty?: boolean;
  }) => void;
  onLoadTrack: (book: BookDetail, idx: number, seekTo: number, autoPlay: boolean) => void;
  onBookFinished: (book: BookDetail) => void;
}

function Harness({
  audio,
  book,
  trackIndex,
  duration,
  onSync,
  onLoadTrack,
  onBookFinished,
}: HarnessProps) {
  const audioRef = useRef<HTMLAudioElement | null>(audio as unknown as HTMLAudioElement);
  const volumeRef = useRef(1);
  const mutedRef = useRef(false);
  const bookRef = useRef<BookDetail | null>(book);
  const trackIndexRef = useRef(trackIndex);
  const currentTimeRef = useRef(0);
  const pendingSeekRef = useRef<number | null>(null);
  const timeGateRef = useRef<TimeUpdateGate | null>(null);
  const bufferingControllerRef = useRef(createBufferingDelayController(() => {}));
  const hasUnsyncedLocalChangeRef = useRef(false);
  const lastLocalProgressMsRef = useRef<number | null>(null);
  const sleepTimerRef = useRef<SleepTimerMode>({ kind: 'off' });
  const lastChapterIdRef = useRef<string | null>(null);
  const timelineRef = useRef<BookTimeline | null>(null);
  const prefsRef = useRef(DEFAULT_PREFS);
  const playbackRateRef = useRef(1);
  const sleepWarningFiredKeyRef = useRef<string | null>(null);
  const audioUnlockedRef = useRef(true);
  const suppressNextPlayHistoryRef = useRef(false);
  const suppressNextPauseHistoryRef = useRef(false);
  const suppressInternalPauseRef = useRef(false);
  const finishedBookIdRef = useRef<string | null>(null);
  const pendingPlayReasonRef = useRef<PlaybackPositionHistoryReason | null>(null);
  const pendingPauseReasonRef = useRef<PlaybackActivityPauseReason | null>(null);
  const isPreviewOnlyRef = useRef(false);
  const recordPositionHistoryRef = useRef<(reason: PlaybackPositionHistoryReason) => void>(
    () => {}
  );
  const sleepTimerExpiredJustNowRef = useRef(false);
  const streamRecoveryRef = useRef(new WebStreamRecoveryManager());
  const activeObjectUrlRef = useRef<string | null>(null);
  const audioLoadGenRef = useRef(1);
  const scheduleRecoverableFailureRef = useRef<(mediaErrorCode: number | null) => void>(() => {});

  useAudioElementEvents({
    audioRef,
    volumeRef,
    mutedRef,
    bookRef,
    trackIndexRef,
    currentTimeRef,
    pendingSeekRef,
    timeGateRef,
    bufferingControllerRef,
    hasUnsyncedLocalChangeRef,
    lastLocalProgressMsRef,
    sleepTimerRef,
    lastChapterIdRef,
    timelineRef,
    prefsRef,
    playbackRateRef,
    sleepWarningFiredKeyRef,
    audioUnlockedRef,
    suppressNextPlayHistoryRef,
    suppressNextPauseHistoryRef,
    suppressInternalPauseRef,
    finishedBookIdRef,
    pendingPlayReasonRef,
    pendingPauseReasonRef,
    isPreviewOnlyRef,
    recordPositionHistoryRef,
    sleepTimerExpiredJustNowRef,
    streamRecoveryRef,
    activeObjectUrlRef,
    audioLoadGenRef,
    scheduleRecoverableFailureRef,
    playbackRate: 1,
    duration,
    setDuration: () => {},
    setCurrentTime: () => {},
    setIsPlaying: () => {},
    setIsBuffering: () => {},
    setPlaybackError: () => {},
    setSleepTimer: () => {},
    resumeAudioContextIfCreated: () => {},
    emitPlaybackActivity: () => {},
    armStallWatchdog: () => {},
    clearStallTimer: () => {},
    cancelStreamRecovery: () => {},
    commitListeningDelta: () => {},
    ensureListeningSessionRunning: () => {},
    flushListeningSession: async () => {},
    loadTrackIntoAudio: async (b, idx, seekTo, autoPlay) => {
      onLoadTrack(b, idx, seekTo, autoPlay);
    },
    syncProgressNow: async (opts) => {
      onSync(opts);
    },
    onBookFinished,
  });

  return createElement('div', { 'data-testid': 'audio-events-harness' }, 'ok');
}

describe('useAudioElementEvents ended handling', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('falls back to finite durationRef when final-track audio.duration is Infinity', () => {
    const audio = createFakeAudio(Number.POSITIVE_INFINITY);
    const book = makeBook(1);
    const syncCalls: Array<Record<string, unknown> | undefined> = [];
    const finishedBooks: BookDetail[] = [];

    render(
      createElement(Harness, {
        audio,
        book,
        trackIndex: 0,
        duration: 598.5,
        onSync: (opts) => syncCalls.push(opts),
        onLoadTrack: () => {},
        onBookFinished: (b) => finishedBooks.push(b),
      })
    );

    act(() => {
      audio.dispatch('ended');
    });

    expect(syncCalls).toHaveLength(1);
    expect(syncCalls[0]).toEqual({
      isFinished: true,
      creditDuration: false,
      overridePosition: 598.5,
    });
    expect(finishedBooks).toEqual([book]);
  });

  it('uses finite audio.duration when final-track ends normally', () => {
    const audio = createFakeAudio(601.25);
    const book = makeBook(1);
    const syncCalls: Array<Record<string, unknown> | undefined> = [];

    render(
      createElement(Harness, {
        audio,
        book,
        trackIndex: 0,
        duration: 600,
        onSync: (opts) => syncCalls.push(opts),
        onLoadTrack: () => {},
        onBookFinished: () => {},
      })
    );

    act(() => {
      audio.dispatch('ended');
    });

    expect(syncCalls).toHaveLength(1);
    expect(syncCalls[0]).toEqual({
      isFinished: true,
      creditDuration: false,
      overridePosition: 601.25,
    });
  });

  it('advances to the next track and syncs position 0 on non-final track ended', () => {
    const audio = createFakeAudio(600);
    const book = makeBook(2);
    const syncCalls: Array<Record<string, unknown> | undefined> = [];
    const loadedTracks: Array<{ bookId: string; idx: number; seekTo: number; autoPlay: boolean }> =
      [];
    const finishedBooks: BookDetail[] = [];

    render(
      createElement(Harness, {
        audio,
        book,
        trackIndex: 0,
        duration: 600,
        onSync: (opts) => syncCalls.push(opts),
        onLoadTrack: (b, idx, seekTo, autoPlay) =>
          loadedTracks.push({ bookId: b.id, idx, seekTo, autoPlay }),
        onBookFinished: (b) => finishedBooks.push(b),
      })
    );

    act(() => {
      audio.dispatch('ended');
    });

    expect(loadedTracks).toEqual([{ bookId: 'book-1', idx: 1, seekTo: 0, autoPlay: true }]);
    expect(syncCalls).toEqual([{ overrideTrackId: 'track-2', overridePosition: 0 }]);
    expect(finishedBooks).toHaveLength(0);
  });
});
