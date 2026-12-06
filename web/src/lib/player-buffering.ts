export interface AudioSourceLike {
  currentSrc?: string | null;
  getAttribute: (name: string) => string | null;
}

/**
 * Returns true when an HTMLAudioElement has a real media source loaded or assigned.
 * Used to ignore spurious play/pause events fired during sourceless gesture unlocks.
 */
export function hasLoadedAudioSource(audio: AudioSourceLike | null | undefined): boolean {
  if (!audio) return false;
  return Boolean(audio.currentSrc || audio.getAttribute('src'));
}

export interface BufferingDelayController {
  /** Schedule buffering=true after delayMs (no-op if already scheduled or active). */
  schedule: () => void;
  /** Immediately set buffering=false and cancel any pending schedule. */
  clear: () => void;
  /** Immediately set buffering=true (e.g. explicit stream recovery) and cancel any pending schedule. */
  setImmediate: () => void;
  /** Cancel any pending timer without changing state (for unmount cleanup). */
  dispose: () => void;
}

export interface TimerFns {
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
}

export const DEFAULT_BUFFERING_DELAY_MS = 250;

/**
 * Debounces showing the buffering spinner so brief initial-load and seek `waiting`
 * bursts (< delayMs) do not flicker the play/pause button, while genuine stalls still
 * surface the spinner and clear immediately on `canplay`/`playing`/`pause`/`error`.
 */
export function createBufferingDelayController(
  onChange: (buffering: boolean) => void,
  delayMs: number = DEFAULT_BUFFERING_DELAY_MS,
  timers: TimerFns = {
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id),
  }
): BufferingDelayController {
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let isBuffering = false;

  const cancelTimer = () => {
    if (timerId !== null) {
      timers.clearTimeout(timerId);
      timerId = null;
    }
  };

  return {
    schedule() {
      if (isBuffering || timerId !== null) return;
      timerId = timers.setTimeout(() => {
        timerId = null;
        isBuffering = true;
        onChange(true);
      }, delayMs);
    },
    clear() {
      cancelTimer();
      if (isBuffering) {
        isBuffering = false;
        onChange(false);
      } else {
        onChange(false);
      }
    },
    setImmediate() {
      cancelTimer();
      isBuffering = true;
      onChange(true);
    },
    dispose() {
      cancelTimer();
    },
  };
}
