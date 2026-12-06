import { useCallback, useEffect, useRef, useState } from 'react';

export const UNDO_SEEK_MIN_DELTA_SEC = 15;
export const UNDO_SEEK_TIMEOUT_MS = 7000;
const SCRUBBER_LOCK_STORAGE_KEY = 'audiobook_scrubber_locked';
const SCRUBBER_LOCK_EVENT = 'audiobook:scrubber-lock-changed';

export function shouldOfferUndoSeek(
  previousOverallSec: number,
  targetOverallSec: number,
  minDeltaSec = UNDO_SEEK_MIN_DELTA_SEC
): boolean {
  if (!Number.isFinite(previousOverallSec) || !Number.isFinite(targetOverallSec)) return false;
  return Math.abs(targetOverallSec - previousOverallSec) > minDeltaSec;
}

export interface UndoSeekState {
  previousOverallSec: number;
}

export function useUndoSeek(bookId: string | null | undefined) {
  const [undoState, setUndoState] = useState<UndoSeekState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const dismiss = useCallback(() => {
    clearTimer();
    setUndoState(null);
  }, [clearTimer]);

  // Clear undo state when switching books or unmounting
  useEffect(() => {
    dismiss();
  }, [bookId, dismiss]);

  useEffect(() => {
    return () => clearTimer();
  }, [clearTimer]);

  const recordSeek = useCallback(
    (previousOverallSec: number, targetOverallSec: number) => {
      if (!shouldOfferUndoSeek(previousOverallSec, targetOverallSec)) return;
      clearTimer();
      setUndoState({ previousOverallSec: Math.max(0, previousOverallSec) });
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setUndoState(null);
      }, UNDO_SEEK_TIMEOUT_MS);
    },
    [clearTimer]
  );

  const undo = useCallback(
    (seekOverall: (sec: number) => void) => {
      if (!undoState) return;
      const target = undoState.previousOverallSec;
      dismiss();
      seekOverall(target);
    },
    [undoState, dismiss]
  );

  return { undoState, recordSeek, undo, dismiss };
}

function readStoredScrubberLock(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      window.localStorage.getItem(SCRUBBER_LOCK_STORAGE_KEY) === '1'
    );
  } catch {
    return false;
  }
}

export function useScrubberLock() {
  const [locked, setLockedState] = useState<boolean>(readStoredScrubberLock);

  useEffect(() => {
    const onSync = () => {
      setLockedState(readStoredScrubberLock());
    };
    window.addEventListener(SCRUBBER_LOCK_EVENT, onSync);
    window.addEventListener('storage', onSync);
    return () => {
      window.removeEventListener(SCRUBBER_LOCK_EVENT, onSync);
      window.removeEventListener('storage', onSync);
    };
  }, []);

  const setLocked = useCallback((next: boolean) => {
    setLockedState(next);
    try {
      window.localStorage.setItem(SCRUBBER_LOCK_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage errors (e.g. private browsing)
    }
    window.dispatchEvent(new Event(SCRUBBER_LOCK_EVENT));
  }, []);

  const toggleLocked = useCallback(() => {
    setLocked(!readStoredScrubberLock());
  }, [setLocked]);

  return { locked, setLocked, toggleLocked };
}
