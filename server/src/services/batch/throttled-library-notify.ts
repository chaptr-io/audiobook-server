import type { LibraryUpdateReason } from '../events';

export const DEFAULT_BATCH_LIBRARY_NOTIFY_INTERVAL_MS = 1_500;

export interface ThrottledLibraryNotifier {
  /** Record a completed item mutation; emits immediately if the throttle window has elapsed. */
  notify(reason: LibraryUpdateReason, bookId?: string, libraryId?: string): void;
  /** Emit any coalesced pending update (e.g. on pause, cancel, or job completion). */
  flush(): void;
}

/**
 * Emits `library_updated` progressively during multi-item batch jobs so UI counters
 * (e.g. File Metadata sync, Matched, Ratings, Audible Check) update live as items finish,
 * while coalescing fast bursts to at most one broadcast per `intervalMs`.
 */
export function createThrottledLibraryNotifier(
  emit: (reason: LibraryUpdateReason, bookId?: string, libraryId?: string) => void,
  options?: { intervalMs?: number; now?: () => number }
): ThrottledLibraryNotifier {
  const intervalMs = options?.intervalMs ?? DEFAULT_BATCH_LIBRARY_NOTIFY_INTERVAL_MS;
  const now = options?.now ?? Date.now;

  let lastEmitMs = -Infinity;
  let pendingCount = 0;
  let pendingReason: LibraryUpdateReason | null = null;
  let pendingBookId: string | undefined;
  let pendingLibraryId: string | undefined;
  let mixedLibraries = false;
  let trailingTimer: ReturnType<typeof setTimeout> | null = null;
  const useTrailingTimer = options?.now === undefined;

  const clearTrailingTimer = () => {
    if (trailingTimer !== null) {
      clearTimeout(trailingTimer);
      trailingTimer = null;
    }
  };

  const emitPending = (timestampMs: number) => {
    clearTrailingTimer();
    if (pendingCount === 0 || pendingReason === null) return;
    const reason = pendingReason;
    const bookId = pendingCount === 1 ? pendingBookId : undefined;
    const libraryId = mixedLibraries ? undefined : pendingLibraryId;
    pendingCount = 0;
    pendingReason = null;
    pendingBookId = undefined;
    pendingLibraryId = undefined;
    mixedLibraries = false;
    lastEmitMs = timestampMs;
    emit(reason, bookId, libraryId);
  };

  return {
    notify(reason: LibraryUpdateReason, bookId?: string, libraryId?: string) {
      if (pendingCount === 0) {
        pendingReason = reason;
        pendingBookId = bookId;
        pendingLibraryId = libraryId;
        mixedLibraries = false;
      } else {
        if (pendingReason !== reason && reason === 'scan') {
          pendingReason = 'scan';
        }
        if (libraryId !== pendingLibraryId) {
          mixedLibraries = true;
        }
      }
      pendingCount++;

      const currentMs = now();
      const elapsed = currentMs - lastEmitMs;
      if (elapsed >= intervalMs) {
        emitPending(currentMs);
      } else if (useTrailingTimer && trailingTimer === null) {
        const delayMs = Math.max(0, intervalMs - elapsed);
        trailingTimer = setTimeout(() => {
          trailingTimer = null;
          if (pendingCount > 0) {
            emitPending(now());
          }
        }, delayMs);
        if (typeof trailingTimer === 'object' && typeof trailingTimer.unref === 'function') {
          trailingTimer.unref();
        }
      }
    },

    flush() {
      clearTrailingTimer();
      if (pendingCount > 0) {
        emitPending(now());
      }
    },
  };
}
