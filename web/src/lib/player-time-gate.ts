export type SleepTimerMode =
  | { kind: 'off' }
  | { kind: 'minutes'; durationSec: number; endsAtMs: number | null }
  | { kind: 'end_of_chapter' };

export interface NativeSleepTimerSnapshot {
  sleepTimerKind: 'off' | 'minutes' | 'end_of_chapter';
  sleepRemainingSec: number | null;
  sleepDurationSec?: number | null;
  isPlaying: boolean;
}

/**
 * Keeps the SleepTimerMode object reference stable across repeated native
 * player snapshots whenever kind, configured duration, and armed/running
 * state have not changed.
 */
export function reconcileNativeSleepTimer(
  prev: SleepTimerMode,
  snap: NativeSleepTimerSnapshot,
  nowMs = Date.now()
): SleepTimerMode {
  if (snap.sleepTimerKind === 'minutes') {
    const durationSec = snap.sleepDurationSec ?? snap.sleepRemainingSec ?? 0;
    const isRunning = Boolean(snap.isPlaying);
    if (
      prev.kind === 'minutes' &&
      prev.durationSec === durationSec &&
      (prev.endsAtMs !== null) === isRunning
    ) {
      return prev;
    }
    return {
      kind: 'minutes',
      durationSec,
      endsAtMs: isRunning ? nowMs + (snap.sleepRemainingSec ?? 0) * 1000 : null,
    };
  }
  if (snap.sleepTimerKind === 'end_of_chapter') {
    return prev.kind === 'end_of_chapter' ? prev : { kind: 'end_of_chapter' };
  }
  return prev.kind === 'off' ? prev : { kind: 'off' };
}

export interface TimeUpdateGate {
  isPaused: () => boolean;
  getPendingTime: () => number | null;
  pushTime: (timeSec: number) => void;
  pushSleepRemaining: (remainingSec: number | null) => void;
  clearPendingTime: () => void;
  clearPendingSleepRemaining: () => void;
  clearPending: () => void;
  acquire: () => () => void;
}

/**
 * Ref-counted gate that buffers high-frequency playback time and sleep-timer
 * UI state commits while animations or touch gestures are active, flushing the
 * latest values once all acquired pause tokens are released.
 */
export function createTimeUpdateGate(opts: {
  onCommitTime: (timeSec: number) => void;
  onCommitSleepRemaining: (remainingSec: number | null) => void;
}): TimeUpdateGate {
  let pauseCount = 0;
  let hasPendingTime = false;
  let pendingTime = 0;
  let hasPendingSleep = false;
  let pendingSleep: number | null = null;

  return {
    isPaused: () => pauseCount > 0,
    getPendingTime: () => (hasPendingTime ? pendingTime : null),
    pushTime(timeSec: number) {
      if (pauseCount > 0) {
        hasPendingTime = true;
        pendingTime = timeSec;
        return;
      }
      opts.onCommitTime(timeSec);
    },
    pushSleepRemaining(remainingSec: number | null) {
      if (pauseCount > 0) {
        hasPendingSleep = true;
        pendingSleep = remainingSec;
        return;
      }
      opts.onCommitSleepRemaining(remainingSec);
    },
    clearPendingTime() {
      hasPendingTime = false;
      pendingTime = 0;
    },
    clearPendingSleepRemaining() {
      hasPendingSleep = false;
      pendingSleep = null;
    },
    clearPending() {
      hasPendingTime = false;
      pendingTime = 0;
      hasPendingSleep = false;
      pendingSleep = null;
    },
    acquire() {
      pauseCount += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        pauseCount = Math.max(0, pauseCount - 1);
        if (pauseCount === 0) {
          const flushTime = hasPendingTime;
          const nextTime = pendingTime;
          hasPendingTime = false;
          pendingTime = 0;

          const flushSleep = hasPendingSleep;
          const nextSleep = pendingSleep;
          hasPendingSleep = false;
          pendingSleep = null;

          if (flushTime) {
            opts.onCommitTime(nextTime);
          }
          if (flushSleep) {
            opts.onCommitSleepRemaining(nextSleep);
          }
        }
      };
    },
  };
}
