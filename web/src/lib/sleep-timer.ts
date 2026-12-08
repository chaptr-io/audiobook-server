import type { SleepTimerMode } from './player-time-gate';

export const SLEEP_TIMER_PRESETS = [5, 10, 15, 30, 45, 60] as const;
export const SLEEP_TIMER_MIN_MINUTES = 1;
export const SLEEP_TIMER_MAX_MINUTES = 720;
export const SLEEP_TIMER_MIN_SECONDS = 1;
export const SLEEP_TIMER_MAX_SECONDS = SLEEP_TIMER_MAX_MINUTES * 60;

export type ParseCustomSleepMinutesResult =
  | { minutes: number; error: null }
  | { minutes: null; error: string };

export type ParseCustomSleepDurationResult =
  | { seconds: number; error: null }
  | { seconds: null; error: string };

/**
 * Parses and validates user-entered custom sleep timer duration in whole minutes (1–720).
 */
export function parseCustomSleepMinutes(raw: string): ParseCustomSleepMinutesResult {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { minutes: null, error: 'Enter 1–720 minutes.' };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (parsed < SLEEP_TIMER_MIN_MINUTES || parsed > SLEEP_TIMER_MAX_MINUTES) {
    return { minutes: null, error: 'Enter 1–720 minutes.' };
  }
  return { minutes: parsed, error: null };
}

/**
 * Parses and validates user-entered custom sleep timer duration in minutes and seconds (1s–720m).
 */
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
 * Returns the active sleep timer duration in minutes if it is a non-preset custom value.
 */
export function getActiveCustomSleepMinutes(sleepTimer: SleepTimerMode): number | null {
  if (sleepTimer.kind !== 'minutes') return null;
  if (sleepTimer.durationSec % 60 !== 0) return null;
  const mins = Math.round(sleepTimer.durationSec / 60);
  if (mins < SLEEP_TIMER_MIN_MINUTES || (SLEEP_TIMER_PRESETS as readonly number[]).includes(mins)) {
    return null;
  }
  return mins;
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
