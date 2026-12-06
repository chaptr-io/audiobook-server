import { describe, expect, it } from 'bun:test';
import {
  createTimeUpdateGate,
  reconcileNativeSleepTimer,
  type SleepTimerMode,
} from '../src/lib/player-time-gate';

describe('reconcileNativeSleepTimer', () => {
  it('returns the exact same reference across repeated off ticks', () => {
    const prev: SleepTimerMode = { kind: 'off' };
    const next = reconcileNativeSleepTimer(prev, {
      sleepTimerKind: 'off',
      sleepRemainingSec: null,
      isPlaying: true,
    });
    expect(next).toBe(prev);
  });

  it('returns the exact same reference across repeated end_of_chapter ticks', () => {
    const prev: SleepTimerMode = { kind: 'end_of_chapter' };
    const next = reconcileNativeSleepTimer(prev, {
      sleepTimerKind: 'end_of_chapter',
      sleepRemainingSec: null,
      isPlaying: true,
    });
    expect(next).toBe(prev);
  });

  it('returns the exact same reference across repeated armed minutes ticks', () => {
    const prev: SleepTimerMode = { kind: 'minutes', durationSec: 900, endsAtMs: null };
    const next = reconcileNativeSleepTimer(prev, {
      sleepTimerKind: 'minutes',
      sleepDurationSec: 900,
      sleepRemainingSec: 900,
      isPlaying: false,
    });
    expect(next).toBe(prev);
  });

  it('returns the exact same reference across repeated running minutes ticks even as remainingSec changes', () => {
    const prev: SleepTimerMode = { kind: 'minutes', durationSec: 900, endsAtMs: 1_000_000 };
    const next = reconcileNativeSleepTimer(
      prev,
      {
        sleepTimerKind: 'minutes',
        sleepDurationSec: 900,
        sleepRemainingSec: 845,
        isPlaying: true,
      },
      2_000_000
    );
    expect(next).toBe(prev);
  });

  it('returns a new object when switching modes, duration, or armed/running state', () => {
    const off: SleepTimerMode = { kind: 'off' };
    const eoc = reconcileNativeSleepTimer(off, {
      sleepTimerKind: 'end_of_chapter',
      sleepRemainingSec: null,
      isPlaying: true,
    });
    expect(eoc).toEqual({ kind: 'end_of_chapter' });

    const armed = reconcileNativeSleepTimer(eoc, {
      sleepTimerKind: 'minutes',
      sleepDurationSec: 900,
      sleepRemainingSec: 900,
      isPlaying: false,
    });
    expect(armed).toEqual({ kind: 'minutes', durationSec: 900, endsAtMs: null });

    const running = reconcileNativeSleepTimer(
      armed,
      {
        sleepTimerKind: 'minutes',
        sleepDurationSec: 900,
        sleepRemainingSec: 899,
        isPlaying: true,
      },
      10_000
    );
    expect(running).toEqual({ kind: 'minutes', durationSec: 900, endsAtMs: 909_000 });

    const changedDuration = reconcileNativeSleepTimer(
      running,
      {
        sleepTimerKind: 'minutes',
        sleepDurationSec: 1800,
        sleepRemainingSec: 1800,
        isPlaying: true,
      },
      10_000
    );
    expect(changedDuration).toEqual({ kind: 'minutes', durationSec: 1800, endsAtMs: 1_810_000 });

    const backToOff = reconcileNativeSleepTimer(changedDuration, {
      sleepTimerKind: 'off',
      sleepRemainingSec: null,
      isPlaying: true,
    });
    expect(backToOff).toEqual({ kind: 'off' });
  });
});

describe('createTimeUpdateGate', () => {
  it('commits immediately when unpaused', () => {
    const times: number[] = [];
    const sleeps: Array<number | null> = [];
    const gate = createTimeUpdateGate({
      onCommitTime: (t) => times.push(t),
      onCommitSleepRemaining: (s) => sleeps.push(s),
    });

    gate.pushTime(12.5);
    gate.pushSleepRemaining(300);

    expect(gate.isPaused()).toBe(false);
    expect(gate.getPendingTime()).toBeNull();
    expect(times).toEqual([12.5]);
    expect(sleeps).toEqual([300]);
  });

  it('buffers multiple updates while paused and flushes only the latest values on release', () => {
    const times: number[] = [];
    const sleeps: Array<number | null> = [];
    const gate = createTimeUpdateGate({
      onCommitTime: (t) => times.push(t),
      onCommitSleepRemaining: (s) => sleeps.push(s),
    });

    const release = gate.acquire();
    expect(gate.isPaused()).toBe(true);

    gate.pushTime(10);
    gate.pushTime(11.25);
    gate.pushTime(12.75);
    gate.pushSleepRemaining(500);
    gate.pushSleepRemaining(499);

    expect(gate.getPendingTime()).toBe(12.75);
    expect(times).toEqual([]);
    expect(sleeps).toEqual([]);

    release();
    expect(gate.isPaused()).toBe(false);
    expect(gate.getPendingTime()).toBeNull();
    expect(times).toEqual([12.75]);
    expect(sleeps).toEqual([499]);
  });

  it('supports overlapping acquire tokens and idempotent release calls', () => {
    const times: number[] = [];
    const gate = createTimeUpdateGate({
      onCommitTime: (t) => times.push(t),
      onCommitSleepRemaining: () => {},
    });

    const release1 = gate.acquire();
    const release2 = gate.acquire();

    gate.pushTime(42);
    release1();
    release1(); // duplicate release must be ignored
    expect(gate.isPaused()).toBe(true);
    expect(times).toEqual([]);

    release2();
    expect(gate.isPaused()).toBe(false);
    expect(times).toEqual([42]);
  });

  it('discards buffered updates on clearPendingTime, clearPendingSleepRemaining, and clearPending', () => {
    const times: number[] = [];
    const sleeps: Array<number | null> = [];
    const gate = createTimeUpdateGate({
      onCommitTime: (t) => times.push(t),
      onCommitSleepRemaining: (s) => sleeps.push(s),
    });

    let release = gate.acquire();
    gate.pushTime(99);
    gate.pushSleepRemaining(120);
    gate.clearPendingTime();
    expect(gate.getPendingTime()).toBeNull();
    release();
    expect(times).toEqual([]);
    expect(sleeps).toEqual([120]);

    release = gate.acquire();
    gate.pushTime(105);
    gate.pushSleepRemaining(60);
    gate.clearPendingSleepRemaining();
    release();
    expect(times).toEqual([105]);
    expect(sleeps).toEqual([120]);

    release = gate.acquire();
    gate.pushTime(150);
    gate.pushSleepRemaining(30);
    gate.clearPending();
    release();
    expect(times).toEqual([105]);
    expect(sleeps).toEqual([120]);
  });
});
