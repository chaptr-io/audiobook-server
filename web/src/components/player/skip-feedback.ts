import { useCallback, useEffect, useRef, useState } from 'react';

export const SKIP_FEEDBACK_DURATION_MS = 1400;

type SkipFeedbackListener = (deltaSec: number) => void;

const listeners = new Set<SkipFeedbackListener>();

export function accumulateSkipDelta(
  previousDeltaSec: number | null,
  nextDeltaSec: number
): number | null {
  const validPrev =
    previousDeltaSec !== null && Number.isFinite(previousDeltaSec) && previousDeltaSec !== 0
      ? previousDeltaSec
      : null;
  if (!Number.isFinite(nextDeltaSec) || nextDeltaSec === 0) {
    return validPrev;
  }
  const sum = Math.round((validPrev ?? 0) + nextDeltaSec);
  return sum === 0 ? null : sum;
}

export function formatSkipPillLabel(deltaSec: number | null): string | null {
  if (deltaSec === null || !Number.isFinite(deltaSec)) return null;
  const rounded = Math.round(deltaSec);
  if (rounded === 0) return null;
  const sign = rounded > 0 ? '+' : '-';
  const absSec = Math.abs(rounded);
  if (absSec < 60) {
    return `${sign}${absSec}`;
  }
  const mins = Math.floor(absSec / 60);
  const secs = absSec % 60;
  return secs === 0 ? `${sign}${mins}m` : `${sign}${mins}m${secs}s`;
}

export function notifySkipFeedback(deltaSec: number): void {
  if (!Number.isFinite(deltaSec) || deltaSec === 0) return;
  for (const listener of listeners) {
    listener(deltaSec);
  }
}

export function useSkipFeedback(
  bookId: string | undefined,
  durationMs = SKIP_FEEDBACK_DURATION_MS
) {
  const [deltaSec, setDeltaSec] = useState<number | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearSkipFeedback = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setDeltaSec(null);
  }, []);

  useEffect(() => {
    clearSkipFeedback();
  }, [bookId, clearSkipFeedback]);

  useEffect(() => {
    const handleSkip: SkipFeedbackListener = (incomingDeltaSec) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setDeltaSec((prev) => {
        const next = accumulateSkipDelta(prev, incomingDeltaSec);
        if (next !== null) {
          timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            setDeltaSec(null);
          }, durationMs);
        }
        return next;
      });
    };

    listeners.add(handleSkip);
    return () => {
      listeners.delete(handleSkip);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [durationMs]);

  return {
    skipBadgeLabel: formatSkipPillLabel(deltaSec),
    clearSkipFeedback,
  };
}
