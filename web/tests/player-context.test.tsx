import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import {
  PlayerProvider,
  usePlayerActions,
  usePlayerState,
  usePlayerTime,
} from '../src/context/PlayerContext';
import {
  type ListeningSessionState,
  useListeningSession,
} from '../src/context/player/useListeningSession';
import { playerApi } from '../src/lib/api/player';
import type { BookDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function PlayerProbe() {
  const state = usePlayerState();
  const actions = usePlayerActions();
  const time = usePlayerTime();

  return (
    <div>
      <span data-testid="playing">{String(state.isPlaying)}</span>
      <span data-testid="rate">{String(state.playbackRate)}</span>
      <span data-testid="rewind">{String(state.rewindSec)}</span>
      <span data-testid="narrator-hardcover">
        {String(state.narratorDiscoveryIncludeHardcover)}
      </span>
      <span data-testid="current-time">{String(time.currentTime)}</span>
      <span data-testid="has-actions">{String(typeof actions.playBook === 'function')}</span>
      <button type="button" onClick={() => state.updatePreferences({ rewindSec: 45 })}>
        set-rewind
      </button>
      <button
        type="button"
        onClick={() =>
          state.updatePreferences({
            narratorDiscoveryIncludeHardcover: !state.narratorDiscoveryIncludeHardcover,
          })
        }
      >
        toggle-narrator-hardcover
      </button>
    </div>
  );
}

function StateSubscriber({ onRender }: { onRender: () => number }) {
  usePlayerState();
  const count = onRender();
  return <span data-testid="state-renders">{count}</span>;
}

function TimeLeaf({ onRender }: { onRender: () => number }) {
  const time = usePlayerTime();
  onRender();
  return <span data-testid="time-duration">{time.duration}</span>;
}

function ListeningSessionProbe({
  onReady,
}: {
  onReady: (api: ReturnType<typeof useListeningSession>) => void;
}) {
  const bookRef = useRef(null);
  const isPreviewOnlyRef = useRef(false);
  const playbackRateRef = useRef(1);
  const listeningSessionRef = useRef<ListeningSessionState | null>(null);
  const hook = useListeningSession({
    bookRef,
    isPreviewOnlyRef,
    playbackRateRef,
    listeningSessionRef,
    getCurrentOverallPos: () => 12,
    loadOfflineDb: async () => {
      throw new Error('not expected');
    },
  });
  onReady(hook);
  return <div data-testid="session-probe">ok</div>;
}

describe('PlayerProvider & player hooks (DOM behavioral tests)', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('mounts PlayerProvider, exposes state/actions/time contexts, and updates preferences', () => {
    const updatePrefsSpy = spyOn(playerApi, 'updatePreferences').mockRejectedValue(
      new Error('offline')
    );
    try {
      const { getByTestId, getByRole } = render(
        <PlayerProvider>
          <PlayerProbe />
        </PlayerProvider>
      );

      expect(getByTestId('playing').textContent).toBe('false');
      expect(getByTestId('has-actions').textContent).toBe('true');
      expect(getByTestId('current-time').textContent).toBe('0');

      act(() => {
        getByRole('button', { name: 'set-rewind' }).click();
      });

      expect(getByTestId('rewind').textContent).toBe('45');

      const initialHardcover = getByTestId('narrator-hardcover').textContent;
      act(() => {
        getByRole('button', { name: 'toggle-narrator-hardcover' }).click();
      });
      expect(getByTestId('narrator-hardcover').textContent).toBe(
        initialHardcover === 'true' ? 'false' : 'true'
      );
    } finally {
      updatePrefsSpy.mockRestore();
    }
  });

  it('useListeningSession safely no-ops when no book is active', async () => {
    let apiRef: ReturnType<typeof useListeningSession> | null = null;
    const { getByTestId } = render(
      <ListeningSessionProbe
        onReady={(api) => {
          apiRef = api;
        }}
      />
    );
    expect(getByTestId('session-probe').textContent).toBe('ok');
    expect(apiRef).not.toBeNull();
    apiRef!.ensureListeningSessionRunning();
    apiRef!.commitListeningDelta(true);
    await apiRef!.flushListeningSession({ force: true, clearAfter: true });
  });

  it('isolates usePlayerState subscribers from high-frequency PlayerTimeContext updates (H15)', () => {
    const originalAudio = globalThis.Audio;
    const listeners = new Map<string, Set<() => void>>();
    let fakeDuration = 0;

    const fakeAudio = {
      preload: 'metadata',
      currentTime: 0,
      playbackRate: 1,
      volume: 1,
      paused: true,
      readyState: 0,
      error: null,
      src: '',
      get duration() {
        return fakeDuration;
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
      load() {},
      pause() {},
      removeAttribute() {},
    };

    globalThis.Audio = function fakeAudioCtor() {
      return fakeAudio;
    } as unknown as typeof Audio;

    let stateRenderCount = 0;
    let timeRenderCount = 0;

    try {
      const { getByTestId } = render(
        <PlayerProvider>
          <StateSubscriber onRender={() => ++stateRenderCount} />
          <TimeLeaf onRender={() => ++timeRenderCount} />
        </PlayerProvider>
      );

      const initialStateRenders = stateRenderCount;
      const initialTimeRenders = timeRenderCount;
      expect(getByTestId('time-duration').textContent).toBe('0');

      act(() => {
        fakeDuration = 123;
        fakeAudio.dispatch('loadedmetadata');
      });

      expect(getByTestId('time-duration').textContent).toBe('123');
      expect(timeRenderCount).toBeGreaterThan(initialTimeRenders);
      expect(stateRenderCount).toBe(initialStateRenders);

      const rendersAfterFirstTick = timeRenderCount;
      act(() => {
        fakeDuration = 246;
        fakeAudio.dispatch('loadedmetadata');
      });

      expect(getByTestId('time-duration').textContent).toBe('246');
      expect(timeRenderCount).toBeGreaterThan(rendersAfterFirstTick);
      expect(stateRenderCount).toBe(initialStateRenders);

      const playerBarSrc = readFileSync(
        join(import.meta.dir, '../src/components/player/PlayerBar.tsx'),
        'utf8'
      );
      expect(playerBarSrc).not.toMatch(/\busePlayer\s*\(/);
    } finally {
      globalThis.Audio = originalAudio;
    }
  });

  it('does not clear hasUnsyncedLocalChange or apply stale remote progress when an older putProgress resolves out of order', async () => {
    const originalAudio = globalThis.Audio;
    const originalFetch = globalThis.fetch;
    const originalCustomEvent = globalThis.CustomEvent;
    globalThis.CustomEvent = dom.window.CustomEvent as unknown as typeof CustomEvent;
    const listeners = new Map<string, Set<() => void>>();

    const fakeAudio = {
      preload: 'metadata',
      currentTime: 0,
      playbackRate: 1,
      volume: 1,
      paused: true,
      readyState: 4,
      error: null,
      src: '',
      duration: 600,
      getAttribute(name: string) {
        return name === 'src' ? this.src : null;
      },
      setAttribute(name: string, val: string) {
        if (name === 'src') this.src = val;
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
      load() {},
      pause() {
        this.paused = true;
      },
      play() {
        this.paused = false;
        return Promise.resolve();
      },
      removeAttribute(name: string) {
        if (name === 'src') this.src = '';
      },
    };

    globalThis.Audio = function fakeAudioCtor() {
      return fakeAudio;
    } as unknown as typeof Audio;

    const makeBook = (id: string): BookDetail => ({
      id,
      libraryId: 'lib-1',
      title: `Book ${id}`,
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
      durationSec: 600,
      sizeBytes: 1000,
      chapterCount: 0,
      audioCodec: 'aac',
      isSingleFile: true,
      hasCover: false,
      coverUrl: null,
      loudness: null,
      isMatched: false,
      matchedSource: null,
      matchedMethod: null,
      matchedAt: null,
      missingAt: null,
      isOrganized: null,
      organizedAt: null,
      fileMetadataSynced: null,
      fileMetadataDiffCount: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      progress: null,
      folderId: 'folder-1',
      folderFullPath: '/audiobooks',
      relativePath: `Author/Book ${id}`,
      fullPath: `/audiobooks/Author/Book ${id}`,
      pathKind: 'folder',
      tracks: [
        {
          id: `track-${id}`,
          bookId: id,
          trackIndex: 0,
          discNumber: null,
          trackNumber: 1,
          title: 'Track 1',
          relativePath: `Author/Book ${id}/track1.m4b`,
          fullPath: `/audiobooks/Author/Book ${id}/track1.m4b`,
          durationSec: 600,
          sizeBytes: 1000,
          mimeType: 'audio/mp4',
          codec: 'aac',
          bitrate: 128000,
          sampleRate: 44100,
          channels: 2,
          fingerprint: `fp-track-${id}`,
          filename: 'track1.m4b',
          streamUrl: `/api/books/${id}/tracks/track-${id}/stream`,
          downloadUrl: `/api/books/${id}/tracks/track-${id}/download`,
        },
      ],
      chapters: [],
      bookmarks: [],
      ebooks: [],
    });

    const bookA = makeBook('book-a');
    const bookB = makeBook('book-b');

    const putBodies: Array<{ bookId: string; positionSec: number; updatedAt: string }> = [];
    let resolveFirstPut: ((res: Response) => void) | null = null;
    let firstPutBody: { positionSec: number; updatedAt: string } | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/books/book-a/progress') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          positionSec: number;
          updatedAt: string;
        };
        putBodies.push({ bookId: 'book-a', ...body });
        if (putBodies.length === 1) {
          firstPutBody = body;
          return await new Promise<Response>((resolve) => {
            resolveFirstPut = resolve;
          });
        }
        if (putBodies.length === 2) {
          // Newer local seek fails transiently so hasUnsyncedLocalChangeRef stays true
          return new Response(JSON.stringify({ error: 'Unavailable' }), { status: 503 });
        }
        return new Response(
          JSON.stringify({
            applied: true,
            progress: {
              bookId: 'book-a',
              trackId: 'track-book-a',
              positionSec: body.positionSec,
              overallPositionSec: body.positionSec,
              isFinished: false,
              finishedAt: null,
              clientUpdatedAt: body.updatedAt,
              serverUpdatedAt: body.updatedAt,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/books/book-a')) {
        return new Response(JSON.stringify(bookA), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/books/book-b')) {
        return new Response(JSON.stringify(bookB), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    let actionsRef: ReturnType<typeof usePlayerActions> | null = null;
    function ActionsProbe({
      onReady,
    }: {
      onReady: (actions: ReturnType<typeof usePlayerActions>) => void;
    }) {
      const actions = usePlayerActions();
      onReady(actions);
      const time = usePlayerTime();
      return <span data-testid="probe-time">{time.currentTime}</span>;
    }

    try {
      const { getByTestId } = render(
        <PlayerProvider>
          <ActionsProbe
            onReady={(actions) => {
              actionsRef = actions;
            }}
          />
        </PlayerProvider>
      );

      await act(async () => {
        await actionsRef!.playBook(bookA.id, { autoplay: false });
      });

      // 1. First seek starts PUT #1 (held in flight)
      act(() => {
        actionsRef!.seek(100);
      });
      await waitFor(() => {
        expect(putBodies.length).toBe(1);
      });
      expect(putBodies[0]?.positionSec).toBe(100);

      // 2. Newer seek happens while PUT #1 is still in flight; PUT #2 fails transiently (503)
      await new Promise((r) => setTimeout(r, 10));
      act(() => {
        actionsRef!.seek(250);
      });
      await waitFor(() => {
        expect(putBodies.length).toBe(2);
      });
      expect(putBodies[1]?.positionSec).toBe(250);

      // 3. Stale PUT #1 now resolves -> must NOT clear hasUnsyncedLocalChangeRef
      await act(async () => {
        resolveFirstPut!(
          new Response(
            JSON.stringify({
              applied: true,
              progress: {
                bookId: 'book-a',
                trackId: 'track-book-a',
                positionSec: 100,
                overallPositionSec: 100,
                isFinished: false,
                finishedAt: null,
                clientUpdatedAt: firstPutBody!.updatedAt,
                serverUpdatedAt: firstPutBody!.updatedAt,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
        await Promise.resolve();
      });

      // 4. Dispatching pause triggers syncProgressNow({ requireActiveOrDirty: true });
      // because hasUnsyncedLocalChangeRef remained true, it MUST send the newer position (250).
      act(() => {
        fakeAudio.dispatch('pause');
      });
      await waitFor(() => {
        expect(putBodies.length).toBe(3);
      });
      expect(putBodies[2]?.positionSec).toBe(250);
      expect(getByTestId('probe-time').textContent).toBe('250');
    } finally {
      globalThis.Audio = originalAudio;
      globalThis.fetch = originalFetch;
      globalThis.CustomEvent = originalCustomEvent;
    }
  });
});
