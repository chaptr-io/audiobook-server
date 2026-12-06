export const DEFAULT_SMART_REWIND_ENABLED = false;
export const DEFAULT_SMART_REWIND_MAX_SEC = 30;
export const MIN_SMART_REWIND_MAX_SEC = 5;
export const MAX_SMART_REWIND_MAX_SEC = 120;

export function clampSmartRewindMaxSec(
  raw: unknown,
  fallback = DEFAULT_SMART_REWIND_MAX_SEC
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(MIN_SMART_REWIND_MAX_SEC, Math.min(MAX_SMART_REWIND_MAX_SEC, Math.round(raw)));
}

export interface SmartRewindInput {
  /** Milliseconds elapsed since playback was last paused or saved. */
  elapsedMs: number;
  /** User-configured maximum rewind seconds (5–120). */
  maxRewindSec: number;
  /** Current track position in seconds before applying smart rewind. */
  currentPositionSec: number;
  /** Optional start of the current chapter in seconds (within the same track). */
  chapterStartSec?: number | null;
}

export interface SmartRewindResult {
  /** Number of seconds actually rewound (0 if no rewind applied). */
  rewindSec: number;
  /** New clamped track position in seconds. */
  targetPositionSec: number;
}

/**
 * Computes a scaled smart-rewind offset based on time elapsed since last played:
 * - < 10s       -> 0s
 * - 10s .. <1m  -> ~15% of max (min 2s)
 * - 1m .. <10m  -> ~35% of max
 * - 10m .. <60m -> ~65% of max
 * - >= 60m      -> 100% of max
 *
 * Clamps at 0:00 and avoids crossing backward past the current chapter start
 * unless the listener is within 3 seconds of the chapter boundary.
 */
export function computeSmartRewind(input: SmartRewindInput): SmartRewindResult {
  const safePos = Number.isFinite(input.currentPositionSec)
    ? Math.max(0, input.currentPositionSec)
    : 0;

  if (!Number.isFinite(input.elapsedMs) || input.elapsedMs < 10_000 || safePos <= 0) {
    return { rewindSec: 0, targetPositionSec: safePos };
  }

  const maxSec = clampSmartRewindMaxSec(input.maxRewindSec);
  const elapsedSec = input.elapsedMs / 1000;

  let rawRewindSec: number;
  if (elapsedSec < 60) {
    rawRewindSec = Math.max(2, Math.round(maxSec * 0.15));
  } else if (elapsedSec < 600) {
    rawRewindSec = Math.round(maxSec * 0.35);
  } else if (elapsedSec < 3600) {
    rawRewindSec = Math.round(maxSec * 0.65);
  } else {
    rawRewindSec = maxSec;
  }

  rawRewindSec = Math.min(maxSec, Math.max(0, rawRewindSec));

  let floorSec = 0;
  if (
    typeof input.chapterStartSec === 'number' &&
    Number.isFinite(input.chapterStartSec) &&
    input.chapterStartSec > 0 &&
    safePos > input.chapterStartSec + 3
  ) {
    floorSec = input.chapterStartSec;
  }

  const targetPositionSec = Math.max(floorSec, safePos - rawRewindSec);
  const actualRewindSec = Math.max(0, safePos - targetPositionSec);

  return {
    rewindSec: actualRewindSec,
    targetPositionSec,
  };
}
