import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { GlobalSearchBar } from '../src/components/layout/GlobalSearchBar';
import { LibraryFormPage } from '../src/pages/LibraryFormPage';
import { BookChaptersAccordion } from '../src/components/book-detail/BookChaptersAccordion';
import { useAudioElementEvents } from '../src/context/player/useAudioElementEvents';
import { usePlayerTimeStore } from '../src/stores/player-store';
import { applyVisualTheme } from '../src/lib/themes';
import { runCrossUserOfflineCacheCleanup } from '../src/lib/cross-user-cache-cleanup';
import type { BookDetail, LibrarySummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('cross-user cleanup, search portal, chapters, and Chameleon theme', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('clears ab_pending_playback_events on cross-user offline cache cleanup', async () => {
    window.localStorage.setItem(
      'ab_pending_playback_events',
      JSON.stringify([{ event: 'play_started', bookId: 'b1' }])
    );
    await runCrossUserOfflineCacheCleanup();
    expect(window.localStorage.getItem('ab_pending_playback_events')).toBeNull();
  });

  it('portals GlobalSearchBar dropdown to document.body at z-[64] and preserves clicks inside dropdown', () => {
    const view = render(
      <MemoryRouter>
        <GlobalSearchBar
          activeLibraryId="lib-1"
          libraries={[
            { id: 'lib-1', name: 'Main' } as LibrarySummary,
            { id: 'lib-2', name: 'Alt' } as LibrarySummary,
          ]}
          onToggleSearchAllLibraries={() => {}}
          books={[]}
          seriesList={[]}
          authorsList={[]}
          narratorsList={[]}
          coverVersions={{}}
        />
      </MemoryRouter>
    );

    const input = view.getByRole('combobox', { name: 'Global search' });
    fireEvent.focus(input);
    const listbox = document.body.querySelector('#global-search-results');
    expect(listbox).not.toBeNull();
    expect(listbox?.parentElement).toBe(document.body);
    expect(listbox?.className).toContain('z-[64]');

    fireEvent.mouseDown(listbox!);
    expect(document.body.querySelector('#global-search-results')).not.toBeNull();

    fireEvent.mouseDown(document.body);
    expect(document.body.querySelector('#global-search-results')).toBeNull();
  });

  it('shows loading state on LibraryFormPage edit route while librariesLoaded is false', () => {
    const view = render(
      <MemoryRouter initialEntries={['/libraries/lib-1/edit']}>
        <Routes>
          <Route
            path="/libraries/:libraryId/edit"
            element={<LibraryFormPage libraries={[]} librariesLoaded={false} onSaved={() => {}} />}
          />
        </Routes>
      </MemoryRouter>
    );
    expect(view.queryByText('Library not found.')).toBeNull();
    expect(view.getByText('Loading library…')).toBeTruthy();
  });

  it('highlights activeTimelineChapter across tracks in BookChaptersAccordion', () => {
    const detail: BookDetail = {
      id: 'b-multi',
      libraryId: 'lib-1',
      title: 'Multi-track',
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
      durationSec: 200,
      hasCover: false,
      coverUrl: null,
      chapterCount: 2,
      sizeBytes: 2000,
      isSingleFile: false,
      rating: null,
      ratingCount: null,
      ratingSource: null,
      isMatched: false,
      matchedSource: null,
      matchedMethod: null,
      matchedAt: null,
      isOrganized: null,
      organizedAt: null,
      fileMetadataSynced: null,
      fileMetadataDiffCount: null,
      folderId: 'folder-1',
      folderFullPath: '/books',
      relativePath: 'multi-track',
      fullPath: '/books/multi-track',
      pathKind: 'folder',
      loudness: null,
      missingAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      progress: null,
      bookmarks: [],
      ebooks: [],
      tracks: [
        {
          id: 't1',
          bookId: 'b-multi',
          trackIndex: 0,
          filename: '01.mp3',
          durationSec: 100,
          sizeBytes: 1000,
          mimeType: 'audio/mpeg',
          streamUrl: '/api/tracks/t1/stream',
          downloadUrl: '/api/tracks/t1/download',
        },
        {
          id: 't2',
          bookId: 'b-multi',
          trackIndex: 1,
          filename: '02.mp3',
          durationSec: 100,
          sizeBytes: 1000,
          mimeType: 'audio/mpeg',
          streamUrl: '/api/tracks/t2/stream',
          downloadUrl: '/api/tracks/t2/download',
        },
      ] as BookDetail['tracks'],
      chapters: [
        {
          id: 'ch-1',
          bookId: 'b-multi',
          trackId: 't1',
          chapterIndex: 1,
          title: 'Chapter One',
          startSec: 0,
          endSec: 100,
        },
        {
          id: 'ch-2',
          bookId: 'b-multi',
          trackId: 't2',
          chapterIndex: 2,
          title: 'Chapter Two',
          startSec: 50,
          endSec: 100,
        },
      ],
    };

    // Simulate playing Track 2 at 10s (still inside Chapter One on book timeline,
    // even though track-local activeChapter would erroneously point to ch-2).
    usePlayerTimeStore.setState({
      activeChapter: detail.chapters[1]!,
      activeTimelineChapter: {
        id: 'ch-1',
        index: 0,
        source: 'chapter',
        title: 'Chapter One',
        trackId: 't1',
        trackIndex: 0,
        trackStartSec: 0,
        trackEndSec: 100,
        bookStartSec: 0,
        bookEndSec: 150,
        durationSec: 150,
      },
    });

    const view = render(
      <BookChaptersAccordion
        detail={detail}
        chapterCount={2}
        open
        onToggle={() => {}}
        isCurrentBook
        chapterBookStartById={
          new Map([
            ['ch-1', 0],
            ['ch-2', 150],
          ])
        }
        canEdit={false}
        onEditChapters={() => {}}
        onPlayChapter={() => {}}
      />
    );
    const ch1Row = view.getByText('Chapter One').closest('tr');
    const ch2Row = view.getByText('Chapter Two').closest('tr');
    expect(ch1Row?.className).toContain('bg-amber-500/15');
    expect(ch2Row?.className).not.toContain('bg-amber-500/15');
  });

  it('keeps built-in theme id when syncing Chameleon mode to native Android bridge', async () => {
    const setVisualTheme = spyOn({ fn: (_id: string) => {} }, 'fn');
    const setCustomVisualTheme = spyOn({ fn: (_json: string) => {} }, 'fn');
    (window as unknown as Record<string, unknown>).AudiobookNative = {
      isAndroid: () => true,
      setVisualTheme,
      setCustomVisualTheme,
      setVisualThemeStyle: () => {},
    };
    try {
      applyVisualTheme(
        'warm-stone',
        document,
        window.localStorage,
        undefined,
        {
          chameleonMode: 'full',
        } as never,
        {
          primary: [16, 32, 48],
          secondary: [22, 40, 60],
          accent: [56, 189, 248],
          glow: [2, 132, 199],
        }
      );
      await waitFor(() => {
        expect(setVisualTheme).toHaveBeenCalledWith('warm-stone');
        expect(setCustomVisualTheme).not.toHaveBeenCalled();
      });
    } finally {
      delete (window as unknown as Record<string, unknown>).AudiobookNative;
    }
  });

  it('sets finishedBookIdRef on book end and suppresses internal pause activity/sync on track switch', () => {
    const audio = document.createElement('audio');
    audio.src = 'http://localhost/stream/t1.mp3';
    Object.defineProperty(audio, 'duration', { value: 120, configurable: true });
    Object.defineProperty(audio, 'currentTime', { value: 120, writable: true, configurable: true });

    const book: BookDetail = {
      id: 'b-end',
      libraryId: 'lib-1',
      title: 'Ending Book',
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
      durationSec: 120,
      hasCover: false,
      coverUrl: null,
      chapterCount: 0,
      sizeBytes: 1000,
      isSingleFile: true,
      rating: null,
      ratingCount: null,
      ratingSource: null,
      isMatched: false,
      matchedSource: null,
      matchedMethod: null,
      matchedAt: null,
      isOrganized: null,
      organizedAt: null,
      fileMetadataSynced: null,
      fileMetadataDiffCount: null,
      folderId: 'folder-1',
      folderFullPath: '/books',
      relativePath: 'ending-book',
      fullPath: '/books/ending-book',
      pathKind: 'file',
      loudness: null,
      missingAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      progress: null,
      bookmarks: [],
      ebooks: [],
      tracks: [
        {
          id: 't1',
          bookId: 'b-end',
          trackIndex: 0,
          filename: 'book.mp3',
          durationSec: 120,
          sizeBytes: 1000,
          mimeType: 'audio/mpeg',
          streamUrl: '/api/tracks/t1/stream',
          downloadUrl: '/api/tracks/t1/download',
        },
      ] as BookDetail['tracks'],
      chapters: [],
    };

    const finishedBookIdRef = { current: null as string | null };
    const suppressInternalPauseRef = { current: true };
    const suppressNextPauseHistoryRef = { current: true };
    const pendingPauseReasonRef = { current: 'pause' as const };
    const emitted: string[] = [];
    const syncCalls: Array<Record<string, unknown>> = [];
    let sleepTimerResetCount = 0;

    function EventsHarness() {
      useAudioElementEvents({
        audioRef: { current: audio },
        volumeRef: { current: 1 },
        mutedRef: { current: false },
        bookRef: { current: book },
        trackIndexRef: { current: 0 },
        currentTimeRef: { current: 120 },
        pendingSeekRef: { current: null },
        timeGateRef: { current: null },
        bufferingControllerRef: {
          current: {
            schedule: () => {},
            setImmediate: () => {},
            clear: () => {},
            dispose: () => {},
          },
        },
        hasUnsyncedLocalChangeRef: { current: true },
        lastLocalProgressMsRef: { current: null },
        sleepTimerRef: {
          current: { kind: 'minutes', durationSec: 900, endsAtMs: Date.now() + 900_000 },
        },
        lastChapterIdRef: { current: null },
        timelineRef: { current: null },
        prefsRef: { current: {} as never },
        playbackRateRef: { current: 1 },
        sleepWarningFiredKeyRef: { current: null },
        audioUnlockedRef: { current: true },
        suppressNextPlayHistoryRef: { current: false },
        suppressNextPauseHistoryRef,
        suppressInternalPauseRef,
        finishedBookIdRef,
        pendingPlayReasonRef: { current: null },
        pendingPauseReasonRef,
        isPreviewOnlyRef: { current: false },
        recordPositionHistoryRef: { current: () => {} },
        sleepTimerExpiredJustNowRef: { current: false },
        streamRecoveryRef: { current: { waitingForReconnect: false } as never },
        activeObjectUrlRef: { current: null },
        audioLoadGenRef: { current: 0 },
        scheduleRecoverableFailureRef: { current: () => {} },
        playbackRate: 1,
        duration: 120,
        setDuration: () => {},
        setCurrentTime: () => {},
        setIsPlaying: () => {},
        setIsBuffering: () => {},
        setPlaybackError: () => {},
        setSleepTimer: () => {
          sleepTimerResetCount += 1;
        },
        resumeAudioContextIfCreated: () => {},
        emitPlaybackActivity: (ev) => {
          emitted.push(ev);
        },
        armStallWatchdog: () => {},
        clearStallTimer: () => {},
        cancelStreamRecovery: () => {},
        commitListeningDelta: () => {},
        ensureListeningSessionRunning: () => {},
        flushListeningSession: async () => {},
        loadTrackIntoAudio: async () => {},
        syncProgressNow: async (opts) => {
          syncCalls.push((opts ?? {}) as Record<string, unknown>);
        },
      });
      return null;
    }

    render(<EventsHarness />);

    // Internal pause while switching books must NOT emit activity, reset sleep timer, or sync
    audio.dispatchEvent(new window.Event('pause'));
    expect(suppressInternalPauseRef.current).toBe(false);
    expect(suppressNextPauseHistoryRef.current).toBe(false);
    expect(pendingPauseReasonRef.current).toBeNull();
    expect(emitted).toEqual([]);
    expect(sleepTimerResetCount).toBe(0);
    expect(syncCalls).toEqual([]);

    // Ending final track sets finishedBookIdRef before calling syncProgressNow({ isFinished: true })
    audio.dispatchEvent(new window.Event('ended'));
    expect(finishedBookIdRef.current).toBe('b-end');
    expect(syncCalls).toHaveLength(1);
    expect(syncCalls[0]?.isFinished).toBe(true);
  });
});
