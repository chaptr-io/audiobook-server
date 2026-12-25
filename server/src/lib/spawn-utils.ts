export const FFMPEG_SINGLE_THREAD_ARGS = [
  '-threads',
  '1',
  '-filter_threads',
  '1',
  '-filter_complex_threads',
  '1',
] as const;

const DEFAULT_KILL_ESCALATION_MS = 3_000;

/**
 * Sends SIGTERM immediately and escalates to SIGKILL after `escalationMs` if the
 * child process has not exited. Returned cleanup function clears the escalation timer.
 */
export function killSubprocessWithEscalation(
  proc: { kill(signal?: number | NodeJS.Signals): void },
  escalationMs = DEFAULT_KILL_ESCALATION_MS
): () => void {
  let escalatedTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    proc.kill('SIGTERM');
  } catch {
    // ignore if already exited
  }
  escalatedTimer = setTimeout(() => {
    try {
      proc.kill('SIGKILL');
    } catch {
      // ignore if already exited
    }
  }, escalationMs);
  escalatedTimer.unref?.();
  return () => {
    if (escalatedTimer) {
      clearTimeout(escalatedTimer);
      escalatedTimer = null;
    }
  };
}

/**
 * Links one or more optional AbortSignals into a single composite AbortSignal.
 * Call `cleanup()` in a `finally` block so long-lived signals (e.g., server shutdown)
 * do not accumulate listeners across requests.
 */
export function combineAbortSignals(...signals: Array<AbortSignal | undefined>): {
  signal: AbortSignal | undefined;
  cleanup: () => void;
} {
  const active = signals.filter((s): s is AbortSignal => s !== undefined);
  if (active.length === 0) {
    return { signal: undefined, cleanup: () => {} };
  }
  if (active.length === 1) {
    return { signal: active[0], cleanup: () => {} };
  }

  const controller = new AbortController();
  const listeners: Array<{ target: AbortSignal; fn: () => void }> = [];

  for (const target of active) {
    if (target.aborted) {
      controller.abort(target.reason);
      return { signal: controller.signal, cleanup: () => {} };
    }
    const fn = () => controller.abort(target.reason);
    target.addEventListener('abort', fn, { once: true });
    listeners.push({ target, fn });
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      for (const { target, fn } of listeners) {
        target.removeEventListener('abort', fn);
      }
    },
  };
}
