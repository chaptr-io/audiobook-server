import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { useWebAudioPipeline } from '../src/context/player/useWebAudioPipeline';
import { DEFAULT_EQ_BANDS } from '../src/lib/audio-eq';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

interface FakeNode {
  connect: ReturnType<typeof mock>;
  disconnect: ReturnType<typeof mock>;
}

function createFakeAudioNode(): FakeNode {
  return {
    connect: mock(() => {}),
    disconnect: mock(() => {}),
  };
}

class FakeAudioContext {
  state: AudioContextState = 'suspended';
  destination = createFakeAudioNode();
  createMediaElementSourceCalls = 0;
  resumeCalls = 0;
  closeCalls = 0;
  lastGainNode: (FakeNode & { gain: { value: number } }) | null = null;
  resumeResolvers: Array<() => void> = [];
  autoResolveResume = false;

  resume = mock(() => {
    this.resumeCalls += 1;
    if (this.autoResolveResume) {
      this.state = 'running';
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.resumeResolvers.push(() => {
        this.state = 'running';
        resolve();
      });
    });
  });

  close = mock(() => {
    this.closeCalls += 1;
    this.state = 'closed';
    return Promise.resolve();
  });

  createMediaElementSource = mock((_el: HTMLMediaElement) => {
    this.createMediaElementSourceCalls += 1;
    return createFakeAudioNode();
  });

  createBiquadFilter = mock(() => ({
    ...createFakeAudioNode(),
    type: 'peaking',
    frequency: { value: 0 },
    Q: { value: 0 },
    gain: { value: 0 },
  }));

  createDynamicsCompressor = mock(() => ({
    ...createFakeAudioNode(),
    threshold: { value: 0 },
    knee: { value: 0 },
    ratio: { value: 0 },
    attack: { value: 0 },
    release: { value: 0 },
  }));

  createGain = mock(() => {
    const node = {
      ...createFakeAudioNode(),
      gain: { value: 1 },
    };
    this.lastGainNode = node;
    return node;
  });
}

describe('useWebAudioPipeline', () => {
  let dom: DomTestEnvironment;
  let lastCtx: FakeAudioContext | null = null;

  beforeEach(() => {
    dom = setupDomEnvironment();
    lastCtx = null;
    function MockAudioContext() {
      const ctx = new FakeAudioContext();
      lastCtx = ctx;
      return ctx;
    }
    (window as unknown as { AudioContext: unknown }).AudioContext = MockAudioContext;
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('guards against calling createMediaElementSource while AudioContext is suspended, retries on resume, and closes on unmount', async () => {
    const fakeAudio = {
      currentSrc: 'http://localhost:5173/api/books/1/stream/t1',
      getAttribute: (name: string) =>
        name === 'src' ? 'http://localhost:5173/api/books/1/stream/t1' : null,
    } as unknown as HTMLAudioElement;

    let pipeline!: ReturnType<typeof useWebAudioPipeline>;

    function Probe() {
      pipeline = useWebAudioPipeline({
        audioRef: { current: fakeAudio },
        book: null,
        bookRef: { current: null },
        autoNormalizeEnabled: false,
        autoNormalizeEnabledRef: { current: false },
        drcEnabled: false,
        drcEnabledRef: { current: false },
        isPlaying: false,
        volumeBoostDb: 0,
        eqPreset: 'off',
        eqBands: DEFAULT_EQ_BANDS,
      });
      return null;
    }

    const { unmount } = render(<Probe />);

    // Apply +6 dB boost while AudioContext is still 'suspended'
    act(() => {
      pipeline.applyWebAudioEffects(6, 'off', DEFAULT_EQ_BANDS, false, undefined, false, false);
    });

    expect(lastCtx).not.toBeNull();
    expect(lastCtx!.state).toBe('suspended');
    // Must NOT attach MediaElementAudioSourceNode while suspended (prevents Mobile Chrome deadlock)
    expect(lastCtx!.createMediaElementSourceCalls).toBe(0);
    expect(lastCtx!.resumeCalls).toBeGreaterThanOrEqual(1);

    // Resolving ctx.resume() transitions state to 'running' and retries graph attachment
    await act(async () => {
      for (const resolve of lastCtx!.resumeResolvers.splice(0)) {
        resolve();
      }
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(lastCtx!.createMediaElementSourceCalls).toBe(1);
    expect(lastCtx!.lastGainNode).not.toBeNull();
    expect(lastCtx!.lastGainNode!.gain.value).toBeGreaterThan(1.9);

    // Unmounting must close the AudioContext cleanly
    unmount();
    expect(lastCtx!.closeCalls).toBe(1);
  });

  it('does not attach MediaElementAudioSourceNode when audio has no src', () => {
    const fakeAudioWithoutSrc = {
      currentSrc: '',
      getAttribute: () => null,
    } as unknown as HTMLAudioElement;

    let pipeline!: ReturnType<typeof useWebAudioPipeline>;

    function Probe() {
      pipeline = useWebAudioPipeline({
        audioRef: { current: fakeAudioWithoutSrc },
        book: null,
        bookRef: { current: null },
        autoNormalizeEnabled: false,
        autoNormalizeEnabledRef: { current: false },
        drcEnabled: false,
        drcEnabledRef: { current: false },
        isPlaying: false,
        volumeBoostDb: 0,
        eqPreset: 'off',
        eqBands: DEFAULT_EQ_BANDS,
      });
      return null;
    }

    const { unmount } = render(<Probe />);

    act(() => {
      pipeline.applyWebAudioEffects(6, 'off', DEFAULT_EQ_BANDS, false, undefined, false, false);
    });

    expect(lastCtx).not.toBeNull();
    expect(lastCtx!.createMediaElementSourceCalls).toBe(0);

    unmount();
    expect(lastCtx!.closeCalls).toBe(1);
  });
});
