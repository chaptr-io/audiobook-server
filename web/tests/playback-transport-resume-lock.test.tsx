import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createRef } from 'react';
import { DEFAULT_PREFS } from '../src/context/player/preferences';
import { usePlaybackTransport } from '../src/context/player/usePlaybackTransport';
import type { BookDetail, Progress } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    folderId: 'folder-1',
    title: 'Deadlock Test Book',
    subtitle: null,
    author: 'Author',
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [],
    narrators: [],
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
    durationSec: 600,
    sizeBytes: 1000,
    trackCount: 2,
    chapterCount: 0,
    isSingleFile: false,
    coverUrl: null,
    coverPalette: null,
    relativePath: 'Author/Deadlock Test Book',
    organizationStatus: null,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    tracks: [
      {
        id: 't-1',
        bookId: 'book-1',
        trackIndex: 0,
        discNumber: null,
        trackNumber: 1,
        title: 'Track 1',
        filename: '01.mp3',
        relativePath: 'Author/Deadlock Test Book/01.mp3',
        durationSec: 300,
        sizeBytes: 500,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 128000,
        sampleRate: 44100,
        channels: 2,
        loudnessLufs: null,
        loudnessTruePeakDb: null,
        loudnessGainDb: null,
        missingAt: null,
      },
      {
        id: 't-2',
        bookId: 'book-1',
        trackIndex: 1,
        discNumber: null,
        trackNumber: 2,
        title: 'Track 2',
        filename: '02.mp3',
        relativePath: 'Author/Deadlock Test Book/02.mp3',
        durationSec: 300,
        sizeBytes: 500,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 128000,
        sampleRate: 44100,
        channels: 2,
        loudnessLufs: null,
        loudnessTruePeakDb: null,
        loudnessGainDb: null,
        missingAt: null,
      },
    ],
    chapters: [],
    bookmarks: [],
    progress: null,
    versions: [],
    collections: [],
    notes: null,
    userRating: null,
  } as unknown as BookDetail;
}

describe('usePlaybackTransport resumeInFlightRef deadlock regression', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('does not permanently lock togglePlay when seek or selectTrack runs while resume is in flight', async () => {
    const book = makeBook();
    let resolveLoad!: () => void;
    let loadCalls = 0;

    const fakeAudio = {
      paused: true,
      readyState: 0,
      error: null,
      currentTime: 0,
      duration: 300,
      play: async () => {},
      pause: () => {},
    } as unknown as HTMLAudioElement;

    const audioRef = createRef<HTMLAudioElement | null>() as { current: HTMLAudioElement | null };
    audioRef.current = fakeAudio;

    const { result } = renderHook(() =>
      usePlaybackTransport({
        audioRef,
        bookRef: { current: book },
        isStandbyBookRef: { current: false },
        isPreviewOnlyRef: { current: true },
        trackIndexRef: { current: 0 },
        currentTimeRef: { current: 10 },
        duration: 300,
        timelineRef: {
          current: {
            tracks: book.tracks,
            trackOffsets: [0, 300],
            totalDurationSec: 600,
            chapters: [],
            hasSelectableChapters: false,
            chapterSource: 'none',
          },
        },
        pendingSeekRef: { current: null },
        hasUnsyncedLocalChangeRef: { current: false },
        lastLocalProgressMsRef: { current: 0 },
        lastPausedAtMsRef: { current: null },
        finishedBookIdRef: { current: null },
        manualSeekSincePauseRef: { current: false },
        audioLoadGenRef: { current: 1 },
        activeObjectUrlRef: { current: null },
        lastChapterIdRef: { current: null },
        prefsRef: {
          current: { ...DEFAULT_PREFS, smartRewindEnabled: false, smartRewindMaxSec: 15 },
        },
        timeGateRef: { current: { clearPendingTime: () => {} } as never },
        recordPositionHistoryRef: { current: () => {} },
        bookmarkActionsRef: {
          current: {
            getCurrentOverallPos: () => 10,
            selectTrack: async () => {},
            syncProgressNow: async () => {},
          },
        },
        setIsPlaying: () => {},
        setIsBuffering: () => {},
        setPlaybackError: () => {},
        setCurrentTime: () => {},
        setCurrentTrackIndex: () => {},
        setDuration: () => {},
        loadOfflineDb: async () => ({}) as never,
        getCurrentOverallPos: () => 10,
        unlockAudioForGesture: () => {},
        cancelStreamRecovery: () => {},
        syncProgressNow: async () => {},
        syncBookmarksForBook: () => {},
        notifyProgressListeners: (_p: Progress) => {},
        loadTrackIntoAudio: async () => {
          loadCalls += 1;
          if (loadCalls === 1) {
            await new Promise<void>((resolve) => {
              resolveLoad = resolve;
            });
          }
        },
        activateStandbyBook: async () => {},
        playBook: async () => {},
      })
    );

    // Start togglePlay (awaits slow loadTrackIntoAudio)
    let firstResumePromise!: Promise<void>;
    act(() => {
      firstResumePromise = result.current.togglePlay();
    });
    expect(loadCalls).toBe(1);

    // User seeks while resume is still in flight
    act(() => {
      result.current.seek(45);
    });

    // First resume settles after resumeGenRef was incremented by seek()
    await act(async () => {
      resolveLoad();
      await firstResumePromise;
    });

    // Clicking Play again must NOT be deadlocked
    await act(async () => {
      await result.current.togglePlay();
    });
    expect(loadCalls).toBe(2);
  });
});
