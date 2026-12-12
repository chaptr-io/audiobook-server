import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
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
      <span data-testid="current-time">{String(time.currentTime)}</span>
      <span data-testid="has-actions">{String(typeof actions.playBook === 'function')}</span>
      <button type="button" onClick={() => state.updatePreferences({ rewindSec: 45 })}>
        set-rewind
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
});
