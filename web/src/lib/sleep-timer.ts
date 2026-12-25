import type { SleepTimerMode } from './player-time-gate';

export const SLEEP_TIMER_PRESETS = [5, 10, 15, 30, 45, 60] as const;
export const SLEEP_TIMER_MIN_MINUTES = 1;
export const SLEEP_TIMER_MAX_MINUTES = 720;
export const SLEEP_TIMER_MIN_SECONDS = 1;
export const SLEEP_TIMER_MAX_SECONDS = SLEEP_TIMER_MAX_MINUTES * 60;

export type ParseCustomSleepDurationResult =
  | { seconds: number; error: null }
  | { seconds: null; error: string };

export function parseCustomSleepDuration(
  minutesRaw: string,
  secondsRaw: string
): ParseCustomSleepDurationResult {
  const mTrim = minutesRaw.trim();
  const sTrim = secondsRaw.trim();
  const errorMsg = 'Enter between 1s and 720m.';
  if (!mTrim && !sTrim) {
    return { seconds: null, error: errorMsg };
  }
  if ((mTrim && !/^\d+$/.test(mTrim)) || (sTrim && !/^\d+$/.test(sTrim))) {
    return { seconds: null, error: errorMsg };
  }
  const mins = mTrim ? Number.parseInt(mTrim, 10) : 0;
  const secs = sTrim ? Number.parseInt(sTrim, 10) : 0;
  const total = mins * 60 + secs;
  if (total < SLEEP_TIMER_MIN_SECONDS || total > SLEEP_TIMER_MAX_SECONDS) {
    return { seconds: null, error: errorMsg };
  }
  return { seconds: total, error: null };
}

/**
 * Formats a sleep timer duration in seconds for activity labels (e.g. "30s", "1m 30s", "15 min").
 */
export function formatSleepTimerLabel(durationSec: number): string {
  const safe = Math.max(0, Math.round(durationSec));
  if (safe < 60) return `${safe} sec`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return secs === 0 ? `${mins} min` : `${mins}m ${secs}s`;
}

/**
 * Returns the active sleep timer duration in seconds if it is a non-preset custom value.
 */
export function getActiveCustomSleepDurationSec(sleepTimer: SleepTimerMode): number | null {
  if (sleepTimer.kind !== 'minutes') return null;
  const sec = Math.round(sleepTimer.durationSec);
  if (sec < SLEEP_TIMER_MIN_SECONDS) return null;
  const isPreset = sec % 60 === 0 && (SLEEP_TIMER_PRESETS as readonly number[]).includes(sec / 60);
  return isPreset ? null : sec;
}
