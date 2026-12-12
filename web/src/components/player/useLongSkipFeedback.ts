import { useCallback, useEffect, useRef, useState } from 'react';
import { formatSkipDurationShort } from '../../context/player/preferences';

export function useLongSkipFeedback(skip: (deltaSec: number) => void, durationMs = 1200) {
  const [longSkipFeedback, setLongSkipFeedback] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    []
  );

  const triggerLongSkip = useCallback(
    (deltaSec: number) => {
      skip(deltaSec);
      setLongSkipFeedback(
        `${deltaSec < 0 ? '-' : '+'}${formatSkipDurationShort(Math.abs(deltaSec))}`
      );
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setLongSkipFeedback(null);
      }, durationMs);
    },
    [durationMs, skip]
  );

  return { longSkipFeedback, triggerLongSkip };
}
