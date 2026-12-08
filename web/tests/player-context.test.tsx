import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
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
});
