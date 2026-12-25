import { describe, expect, test } from 'bun:test';
import {
  type AudioNodeLike,
  configureBoostLeveler,
  configureHighPassFilter,
  configurePeakLimiter,
  createSoftLimiterCurve,
  HPF_CUTOFF_HZ,
  LEVELER_KNEE_DB,
  LEVELER_RATIO,
  LEVELER_THRESHOLD_DB,
  LIMITER_KNEE_DB,
  LIMITER_RATIO,
  LIMITER_THRESHOLD_DB,
  reconnectAudioGraph,
  routingFlagsEqual,
  SOFT_LIMITER_THRESHOLD,
} from '../src/lib/web-audio-graph';

class MockAudioNode implements AudioNodeLike {
  readonly name: string;
  targets: MockAudioNode[] = [];

  constructor(name: string) {
    this.name = name;
  }

  connect(destination: AudioNodeLike): unknown {
    this.targets.push(destination as MockAudioNode);
    return destination;
  }

  disconnect(): void {
    this.targets = [];
  }
}

function createMockNodes() {
  return {
    source: new MockAudioNode('source'),
    eqFilters: [new MockAudioNode('eq0'), new MockAudioNode('eq1')],
    compressor: new MockAudioNode('compressor'),
    gainNode: new MockAudioNode('gainNode'),
    limiter: new MockAudioNode('limiter'),
    destination: new MockAudioNode('destination'),
  };
}

function traceChain(start: MockAudioNode): string[] {
  const path: string[] = [start.name];
  let curr: MockAudioNode = start;
  while (curr.targets.length > 0) {
    expect(curr.targets.length).toBe(1);
    const next: MockAudioNode | undefined = curr.targets[0];
    if (!next) break;
    curr = next;
    path.push(curr.name);
  }
  return path;
}

describe('createSoftLimiterCurve', () => {
  test('is strictly linear below -1 dBFS, odd-symmetric, monotonic, and bounded in [-1, 1]', () => {
    const curve = createSoftLimiterCurve(4097);
    expect(curve.length).toBe(4097);
    const mid = (curve.length - 1) / 2;

    // Exact zero at center
    expect(curve[mid]).toBe(0);

    for (let i = 0; i < curve.length; i++) {
      const x = (i - mid) / mid;
      const y = curve[i]!;

      // Bounded within [-1, 1]
      expect(y).toBeGreaterThanOrEqual(-1);
      expect(y).toBeLessThanOrEqual(1);

      // Odd symmetry
      const mirrored = curve[curve.length - 1 - i]!;
      expect(Math.abs(y + mirrored)).toBeLessThan(1e-6);

      // Strictly linear below threshold
      if (Math.abs(x) <= SOFT_LIMITER_THRESHOLD) {
        expect(Math.abs(y - x)).toBeLessThan(1e-6);
      } else {
        // Soft-clipped above threshold (compressed toward ±1, never exceeding |x|)
        expect(Math.abs(y)).toBeLessThanOrEqual(Math.abs(x));
        expect(Math.abs(y)).toBeGreaterThan(SOFT_LIMITER_THRESHOLD);
      }

      // Monotonically non-decreasing
      if (i > 0) {
        expect(y).toBeGreaterThanOrEqual(curve[i - 1]!);
      }
    }
  });
});

describe('reconnectAudioGraph', () => {
  test('bypasses EQ, compressor, and limiter when all are inactive', () => {
    const nodes = createMockNodes();
    reconnectAudioGraph(nodes, {
      eqEnabled: false,
      drcEnabled: false,
      needsLimiter: false,
    });

    expect(traceChain(nodes.source)).toEqual(['source', 'gainNode', 'destination']);
    expect(nodes.eqFilters[0]!.targets).toEqual([]);
    expect(nodes.compressor.targets).toEqual([]);
    expect(nodes.limiter.targets).toEqual([]);
  });

  test('wires only limiter when gain boost is active without EQ or DRC', () => {
    const nodes = createMockNodes();
    reconnectAudioGraph(nodes, {
      eqEnabled: false,
      drcEnabled: false,
      needsLimiter: true,
    });

    expect(traceChain(nodes.source)).toEqual(['source', 'gainNode', 'limiter', 'destination']);
  });

  test('wires compressor before gainNode when DRC is active', () => {
    const nodes = createMockNodes();
    reconnectAudioGraph(nodes, {
      eqEnabled: false,
      drcEnabled: true,
      needsLimiter: true,
    });

    expect(traceChain(nodes.source)).toEqual([
      'source',
      'compressor',
      'gainNode',
      'limiter',
      'destination',
    ]);
  });

  test('wires full chain when EQ, DRC, and limiter are active', () => {
    const nodes = createMockNodes();
    reconnectAudioGraph(nodes, {
      eqEnabled: true,
      drcEnabled: true,
      needsLimiter: true,
    });

    expect(traceChain(nodes.source)).toEqual([
      'source',
      'eq0',
      'eq1',
      'compressor',
      'gainNode',
      'limiter',
      'destination',
    ]);
  });

  test('cleanly rewires when toggling flags off', () => {
    const nodes = createMockNodes();
    reconnectAudioGraph(nodes, {
      eqEnabled: true,
      drcEnabled: true,
      needsLimiter: true,
    });
    reconnectAudioGraph(nodes, {
      eqEnabled: false,
      drcEnabled: false,
      needsLimiter: false,
    });

    expect(traceChain(nodes.source)).toEqual(['source', 'gainNode', 'destination']);
    expect(nodes.compressor.targets).toEqual([]);
    expect(nodes.limiter.targets).toEqual([]);
  });
});

describe('routingFlagsEqual', () => {
  test('compares flags accurately', () => {
    const a = { eqEnabled: true, drcEnabled: false, needsLimiter: true };
    expect(routingFlagsEqual(null, a)).toBe(false);
    expect(routingFlagsEqual({ ...a }, a)).toBe(true);
    expect(routingFlagsEqual({ ...a, drcEnabled: true }, a)).toBe(false);
    expect(routingFlagsEqual({ ...a, needsLimiter: false }, a)).toBe(false);
    expect(routingFlagsEqual({ ...a, highPassEnabled: true }, a)).toBe(false);
    expect(routingFlagsEqual({ ...a, levelerEnabled: true }, a)).toBe(false);
  });
});

describe('clean loudness boost helpers', () => {
  test('configureHighPassFilter sets 80 Hz Butterworth highpass', () => {
    const filter = {
      type: 'peaking',
      frequency: { value: 0 },
      Q: { value: 0 },
    } as unknown as BiquadFilterNode;

    configureHighPassFilter(filter);
    expect(filter.type).toBe('highpass');
    expect(filter.frequency.value).toBe(HPF_CUTOFF_HZ);
    expect(filter.Q.value).toBeCloseTo(Math.SQRT1_2, 6);
  });

  test('configureBoostLeveler and configurePeakLimiter set expected parameters', () => {
    const makeComp = () =>
      ({
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 0 },
        attack: { value: 0 },
        release: { value: 0 },
      }) as unknown as DynamicsCompressorNode;

    const leveler = makeComp();
    configureBoostLeveler(leveler);
    expect(leveler.threshold.value).toBe(LEVELER_THRESHOLD_DB);
    expect(leveler.knee.value).toBe(LEVELER_KNEE_DB);
    expect(leveler.ratio.value).toBe(LEVELER_RATIO);

    const limiter = makeComp();
    configurePeakLimiter(limiter);
    expect(limiter.threshold.value).toBe(LIMITER_THRESHOLD_DB);
    expect(limiter.knee.value).toBe(LIMITER_KNEE_DB);
    expect(limiter.ratio.value).toBe(LIMITER_RATIO);
  });

  test('reconnectAudioGraph wires highPassFilter and leveler when boosting with DRC off', () => {
    const nodes = {
      ...createMockNodes(),
      highPassFilter: new MockAudioNode('highPass'),
    };
    reconnectAudioGraph(nodes, {
      highPassEnabled: true,
      eqEnabled: false,
      drcEnabled: false,
      levelerEnabled: true,
      needsLimiter: true,
    });

    expect(traceChain(nodes.source)).toEqual([
      'source',
      'highPass',
      'compressor',
      'gainNode',
      'limiter',
      'destination',
    ]);
  });
});
