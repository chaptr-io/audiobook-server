import type { SingleTonePreset, TonePreset } from '../types/api';

export type ToneEvent = 'sleep_timer_reset' | 'sleep_timer_warning' | 'headset_rewind';
export type AnyTonePreset = TonePreset | SingleTonePreset;

export const TONE_PRESET_OPTIONS: ReadonlyArray<{
  value: TonePreset;
  label: string;
  description: string;
}> = [
  {
    value: 'soft_chime',
    label: 'Soft Chime',
    description: 'Clean, gentle two-note sine chime',
  },
  {
    value: 'warm_bell',
    label: 'Warm Bell',
    description: 'Soft harmonic bell with smooth decay',
  },
  {
    value: 'gentle_pulse',
    label: 'Gentle Pulse',
    description: 'Mellow low-register bedtime pulse',
  },
  {
    value: 'crystal_harp',
    label: 'Crystal Harp',
    description: 'Airy three-note arpeggio with shimmer',
  },
  {
    value: 'wood_marimba',
    label: 'Wood Marimba',
    description: 'Warm percussive wooden knock',
  },
  {
    value: 'music_box',
    label: 'Music Box',
    description: 'Delicate high-register plucked chime',
  },
  {
    value: 'deep_gong',
    label: 'Deep Gong',
    description: 'Low resonant meditative bowl tone',
  },
  {
    value: 'soft_triple',
    label: 'Soft Triple',
    description: 'Gentle three-step lullaby cadence',
  },
];

const VALID_TONE_PRESETS = new Set<string>(TONE_PRESET_OPTIONS.map((opt) => opt.value));

export const SINGLE_TONE_PRESET_OPTIONS: ReadonlyArray<{
  value: SingleTonePreset;
  label: string;
  description: string;
}> = [
  {
    value: 'soft_ping',
    label: 'Soft Ping',
    description: 'Clean, gentle single sine ping',
  },
  {
    value: 'warm_bell',
    label: 'Warm Bell',
    description: 'Soft harmonic bell with smooth decay',
  },
  {
    value: 'wood_tap',
    label: 'Wood Tap',
    description: 'Short percussive wooden knock',
  },
  {
    value: 'crisp_blip',
    label: 'Crisp Blip',
    description: 'Quick, bright high confirmation blip',
  },
  {
    value: 'gentle_pulse',
    label: 'Gentle Pulse',
    description: 'Mellow low-register soft pulse',
  },
  {
    value: 'crystal_tick',
    label: 'Crystal Tick',
    description: 'Airy high-shimmer bell tick',
  },
  {
    value: 'music_box',
    label: 'Music Box',
    description: 'Delicate plucked chime note',
  },
  {
    value: 'deep_bowl',
    label: 'Deep Bowl',
    description: 'Low resonant meditative tone',
  },
];

const VALID_SINGLE_TONE_PRESETS = new Set<string>(
  SINGLE_TONE_PRESET_OPTIONS.map((opt) => opt.value)
);

export function normalizeTonePreset(value: unknown): TonePreset {
  if (typeof value === 'string' && VALID_TONE_PRESETS.has(value)) {
    return value as TonePreset;
  }
  return 'soft_chime';
}

export function normalizeSingleTonePreset(value: unknown): SingleTonePreset {
  if (typeof value === 'string' && VALID_SINGLE_TONE_PRESETS.has(value)) {
    return value as SingleTonePreset;
  }
  return 'soft_ping';
}

export function clampToneLoudness(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function clampOptionalToneLoudness(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function clampShakeWindowSec(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num);
  if (rounded <= 0) return 0;
  return Math.max(5, Math.min(3600, rounded));
}

export function clampWarningLeadSec(value: unknown, fallback = 30): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(5, Math.min(3600, Math.round(num)));
}

export function splitDurationMinutesSeconds(totalSeconds: number): {
  minutes: number;
  seconds: number;
} {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.round(totalSeconds)) : 0;
  return {
    minutes: Math.floor(safe / 60),
    seconds: safe % 60,
  };
}

export function parseShakeWindowMinutesSeconds(
  minutesRaw: string,
  secondsRaw: string
): { ok: true; seconds: number } | { ok: false; error: string } {
  const error = 'Enter 0 (anytime) or between 5s and 60m.';
  const mTrim = minutesRaw.trim();
  const sTrim = secondsRaw.trim();
  if (mTrim === '' && sTrim === '') {
    return { ok: false, error };
  }
  if ((mTrim !== '' && !/^\d+$/.test(mTrim)) || (sTrim !== '' && !/^\d+$/.test(sTrim))) {
    return { ok: false, error };
  }
  const minutes = mTrim === '' ? 0 : Number.parseInt(mTrim, 10);
  const seconds = sTrim === '' ? 0 : Number.parseInt(sTrim, 10);
  const total = minutes * 60 + seconds;
  if (!Number.isFinite(total) || (total !== 0 && (total < 5 || total > 3600))) {
    return { ok: false, error };
  }
  return { ok: true, seconds: total };
}

export function parseWarningLeadMinutesSeconds(
  minutesRaw: string,
  secondsRaw: string
): { ok: true; seconds: number } | { ok: false; error: string } {
  const error = 'Enter a duration between 5s and 60m.';
  const mTrim = minutesRaw.trim();
  const sTrim = secondsRaw.trim();
  if (mTrim === '' && sTrim === '') {
    return { ok: false, error };
  }
  if ((mTrim !== '' && !/^\d+$/.test(mTrim)) || (sTrim !== '' && !/^\d+$/.test(sTrim))) {
    return { ok: false, error };
  }
  const minutes = mTrim === '' ? 0 : Number.parseInt(mTrim, 10);
  const seconds = sTrim === '' ? 0 : Number.parseInt(sTrim, 10);
  const total = minutes * 60 + seconds;
  if (!Number.isFinite(total) || total < 5 || total > 3600) {
    return { ok: false, error };
  }
  return { ok: true, seconds: total };
}

export function formatToneDuration(seconds: number, zeroLabel?: string): string {
  if (seconds <= 0 && zeroLabel) return zeroLabel;
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return secs === 0 ? `${mins}m` : `${mins}m ${secs}s`;
}

export const DEFAULT_TONE_LOUDNESS = 80;
export const DEFAULT_TONE_DUCK_PERCENT = 0;

export function clampToneDuckPercent(value: unknown, fallback = DEFAULT_TONE_DUCK_PERCENT): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

/**
 * Converts a 0-100 ducking reduction percentage into a playback volume multiplier (0..1).
 * 0% reduction -> 1.0 (no ducking), 75% reduction -> 0.25, 100% reduction -> 0.0 (mute).
 */
export function duckPercentToVolumeRatio(duckPercent: number): number {
  const clamped = clampToneDuckPercent(duckPercent);
  return Math.max(0, Math.min(1, (100 - clamped) / 100));
}

/**
 * Resolves the effective 0-100 loudness percentage for a tone, defaulting to 80% when unset.
 */
export function resolveToneLoudness(
  overrideLoudness: number | null | undefined,
  fallback = DEFAULT_TONE_LOUDNESS
): number {
  const raw =
    overrideLoudness !== null && overrideLoudness !== undefined ? overrideLoudness : fallback;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/**
 * Maps a 0-100 loudness percentage to linear audio gain using a perceptual curve so low values
 * remain softly audible at bedtime.
 */
export function loudnessPercentToGain(loudnessPercent: number): number {
  const clamped = Math.max(0, Math.min(100, loudnessPercent));
  if (clamped <= 0) return 0;
  return (clamped / 100) ** 1.8 * 0.9;
}

export interface SleepWarningTriggerParams {
  enabled: boolean;
  isPlaying: boolean;
  remainingSec: number | null;
  leadSec: number;
  sessionKey: string | null;
  lastFiredKey: string | null;
}

/**
 * Determines whether the "about to sleep" warning tone should fire for the current countdown/chapter.
 */
export function shouldTriggerSleepWarning({
  enabled,
  isPlaying,
  remainingSec,
  leadSec,
  sessionKey,
  lastFiredKey,
}: SleepWarningTriggerParams): boolean {
  if (!enabled || !isPlaying || sessionKey === null) return false;
  if (remainingSec === null || !Number.isFinite(remainingSec)) return false;
  if (remainingSec <= 0 || remainingSec > leadSec) return false;
  return lastFiredKey !== sessionKey;
}

export interface DuckableAudio {
  volume: number;
  paused: boolean;
}

interface DuckState {
  baseVolume: number;
  duckRatio: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const activeDuckStates = new WeakMap<DuckableAudio, DuckState>();
const activeFadeMultipliers = new WeakMap<DuckableAudio, number>();

export function computeSleepTimerFadeMultiplier({
  enabled,
  isPlaying,
  remainingSec,
  fadeDurationSec,
}: {
  enabled: boolean;
  isPlaying: boolean;
  remainingSec: number | null;
  fadeDurationSec: number;
}): number {
  if (!enabled || !isPlaying || remainingSec === null || fadeDurationSec <= 0) {
    return 1;
  }
  if (remainingSec <= 0) return 0;
  if (remainingSec >= fadeDurationSec) return 1;
  return Math.max(0, Math.min(1, remainingSec / fadeDurationSec));
}

/**
 * Applies a sleep-timer fade multiplier (0..1) relative to the user's base volume,
 * composing cleanly with any active tone ducking.
 */
export function setAudioFadeMultiplier(
  audio: DuckableAudio | null | undefined,
  multiplier: number,
  baseVolume: number
): void {
  if (!audio) return;
  const clampedMult = Math.max(0, Math.min(1, multiplier));
  const clampedBase = Math.max(0, Math.min(1, baseVolume));
  const prevMult = activeFadeMultipliers.get(audio);

  if (clampedMult >= 1) {
    if (prevMult === undefined) return;
    activeFadeMultipliers.delete(audio);
  } else {
    activeFadeMultipliers.set(audio, clampedMult);
  }

  const duck = activeDuckStates.get(audio);
  if (duck) {
    duck.baseVolume = clampedBase;
  }
  const targetVolume = Math.max(
    0,
    Math.min(1, clampedBase * clampedMult * (duck ? duck.duckRatio : 1))
  );
  try {
    audio.volume = targetVolume;
  } catch {
    // Ignore read-only volume errors on mobile browsers (e.g. iOS Safari)
  }
}

/**
 * Temporarily lowers an HTMLAudioElement's volume while a sleep-timer tone plays,
 * then restores it once the tone finishes. Safe for overlapping tones.
 */
export function duckAudioElement(
  audio: DuckableAudio | null | undefined,
  durationMs: number,
  options?: { duckRatio?: number; getRestoreVolume?: () => number }
): void {
  if (!audio || audio.paused || durationMs <= 0) return;

  const duckRatio = options?.duckRatio ?? 0.25;
  if (duckRatio >= 1) return;
  const existing = activeDuckStates.get(audio);
  const fadeMult = activeFadeMultipliers.get(audio) ?? 1;
  const baseVolume = existing
    ? existing.baseVolume
    : fadeMult > 0
      ? Math.min(1, audio.volume / fadeMult)
      : audio.volume;
  if (baseVolume <= 0) return;

  if (existing?.timer) {
    clearTimeout(existing.timer);
  }

  const duckedVolume = Math.max(0, Math.min(1, baseVolume * fadeMult * duckRatio));
  try {
    audio.volume = duckedVolume;
  } catch {
    // Some mobile browsers (e.g. iOS Safari) treat HTMLAudioElement.volume as read-only.
    return;
  }

  const timer = setTimeout(() => {
    const state = activeDuckStates.get(audio);
    if (!state || state.timer !== timer) return;
    activeDuckStates.delete(audio);
    const currentFade = activeFadeMultipliers.get(audio) ?? 1;
    const target =
      (options?.getRestoreVolume ? options.getRestoreVolume() : state.baseVolume) * currentFade;
    try {
      audio.volume = Math.max(0, Math.min(1, target));
    } catch {
      // Ignore read-only volume errors
    }
  }, durationMs + 80);

  activeDuckStates.set(audio, { baseVolume, duckRatio, timer });
}

let tonesSynthPromise: Promise<typeof import('./tones')> | null = null;

/**
 * Dynamically loads Web Audio oscillator synthesis tables on demand so cold boot
 * does not pull tone synthesis code into the entry bundle.
 */
export function playToneLazy(
  event: ToneEvent,
  preset: AnyTonePreset,
  loudnessPercent: number,
  duckPercent = DEFAULT_TONE_DUCK_PERCENT,
  duckAudio?: DuckableAudio | null
): void {
  const clampedLoudness = Math.max(0, Math.min(100, Math.round(loudnessPercent)));
  if (clampedLoudness <= 0) return;
  const clampedDuck = clampToneDuckPercent(duckPercent);
  tonesSynthPromise ??= import('./tones');
  void tonesSynthPromise
    .then(({ getToneDurationMs, playTone }) => {
      if (duckAudio && clampedDuck > 0) {
        duckAudioElement(duckAudio, getToneDurationMs(event, preset), {
          duckRatio: duckPercentToVolumeRatio(clampedDuck),
        });
      }
      playTone(event, preset, clampedLoudness, clampedDuck);
    })
    .catch(() => {
      // Ignore transient chunk load errors for optional notification tones
    });
}
