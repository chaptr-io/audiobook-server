import { describe, expect, test } from 'bun:test';
import {
  createBufferingDelayController,
  hasLoadedAudioSource,
  type TimerFns,
} from '../src/lib/player-buffering';

function createFakeTimers() {
  let nextId = 1;
  const pending = new Map<number, { fn: () => void; ms: number }>();

  const timers: TimerFns = {
    setTimeout(fn, ms) {
      const id = nextId++;
      pending.set(id, { fn, ms });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout(id) {
      pending.delete(id as unknown as number);
    },
  };

  return {
    timers,
    pendingCount: () => pending.size,
    flushAll: () => {
      const entries = [...pending.entries()];
      pending.clear();
      for (const [, entry] of entries) {
        entry.fn();
      }
    },
  };
}

describe('hasLoadedAudioSource', () => {
  test('returns false for null, undefined, or sourceless audio elements', () => {
    expect(hasLoadedAudioSource(null)).toBe(false);
    expect(hasLoadedAudioSource(undefined)).toBe(false);
    expect(
      hasLoadedAudioSource({
        currentSrc: '',
        getAttribute: () => null,
      })
    ).toBe(false);
    expect(
      hasLoadedAudioSource({
        currentSrc: '',
        getAttribute: () => '',
      })
    ).toBe(false);
  });

  test('returns true when currentSrc or src attribute is present', () => {
    expect(
      hasLoadedAudioSource({
        currentSrc: 'https://example.com/api/stream/1',
        getAttribute: () => null,
      })
    ).toBe(true);
    expect(
      hasLoadedAudioSource({
        currentSrc: '',
        getAttribute: (name) => (name === 'src' ? '/api/stream/1' : null),
      })
    ).toBe(true);
  });
});

describe('createBufferingDelayController', () => {
  test('does not flip buffering to true when cleared before the delay elapses', () => {
    const fake = createFakeTimers();
    const changes: boolean[] = [];
    const ctrl = createBufferingDelayController((b) => changes.push(b), 250, fake.timers);

    ctrl.schedule();
    expect(fake.pendingCount()).toBe(1);
    expect(changes).toEqual([]);

    ctrl.clear();
    expect(fake.pendingCount()).toBe(0);
    expect(changes).toEqual([false]);

    fake.flushAll();
    expect(changes).toEqual([false]);
  });

  test('flips buffering to true once delay elapses and clears immediately afterward', () => {
    const fake = createFakeTimers();
    const changes: boolean[] = [];
    const ctrl = createBufferingDelayController((b) => changes.push(b), 250, fake.timers);

    ctrl.schedule();
    // Repeated schedules while pending are coalesced
    ctrl.schedule();
    expect(fake.pendingCount()).toBe(1);

    fake.flushAll();
    expect(changes).toEqual([true]);

    ctrl.clear();
    expect(changes).toEqual([true, false]);
  });

  test('setImmediate sets buffering true immediately and cancels pending timers', () => {
    const fake = createFakeTimers();
    const changes: boolean[] = [];
    const ctrl = createBufferingDelayController((b) => changes.push(b), 250, fake.timers);

    ctrl.schedule();
    expect(fake.pendingCount()).toBe(1);

    ctrl.setImmediate();
    expect(fake.pendingCount()).toBe(0);
    expect(changes).toEqual([true]);
  });

  test('dispose cancels pending timers without invoking onChange', () => {
    const fake = createFakeTimers();
    const changes: boolean[] = [];
    const ctrl = createBufferingDelayController((b) => changes.push(b), 250, fake.timers);

    ctrl.schedule();
    ctrl.dispose();
    expect(fake.pendingCount()).toBe(0);

    fake.flushAll();
    expect(changes).toEqual([]);
  });
});
