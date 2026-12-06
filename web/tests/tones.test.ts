import { describe, expect, it } from 'bun:test';
import {
  clampOptionalToneLoudness,
  clampShakeWindowSec,
  clampToneLoudness,
  clampWarningLeadSec,
  duckAudioElement,
  formatToneDuration,
  getToneDurationMs,
  loudnessPercentToGain,
  normalizeSingleTonePreset,
  normalizeTonePreset,
  parseShakeWindowMinutesSeconds,
  parseWarningLeadMinutesSeconds,
  resolveToneLoudness,
  SINGLE_TONE_PRESET_OPTIONS,
  shouldTriggerSleepWarning,
  splitDurationMinutesSeconds,
} from '../src/lib/tones';

describe('tones utilities', () => {
  it('resolves per-tone loudness with default fallback and clamps bounds', () => {
    expect(resolveToneLoudness(null)).toBe(80);
    expect(resolveToneLoudness(undefined)).toBe(80);
    expect(resolveToneLoudness(25)).toBe(25);
    expect(resolveToneLoudness(0)).toBe(0);
    expect(resolveToneLoudness(null, 150)).toBe(100);
    expect(resolveToneLoudness(-10)).toBe(0);

    expect(clampToneLoudness(undefined, 80)).toBe(80);
    expect(clampToneLoudness(140, 80)).toBe(100);
    expect(clampOptionalToneLoudness(null)).toBeNull();
    expect(clampOptionalToneLoudness(42.6)).toBe(43);
  });

  it('normalizes preset and clamps shake window / warning lead seconds', () => {
    expect(normalizeTonePreset('warm_bell')).toBe('warm_bell');
    expect(normalizeTonePreset('gentle_pulse')).toBe('gentle_pulse');
    expect(normalizeTonePreset('unknown')).toBe('soft_chime');

    expect(clampShakeWindowSec(0)).toBe(0);
    expect(clampShakeWindowSec(-5)).toBe(0);
    expect(clampShakeWindowSec(2)).toBe(5);
    expect(clampShakeWindowSec(60)).toBe(60);
    expect(clampShakeWindowSec(9999)).toBe(3600);

    expect(clampWarningLeadSec(2)).toBe(5);
    expect(clampWarningLeadSec(45)).toBe(45);
    expect(clampWarningLeadSec(5000)).toBe(3600);
  });

  it('maps loudness percent monotonically with silence at 0%', () => {
    expect(loudnessPercentToGain(0)).toBe(0);
    expect(loudnessPercentToGain(-5)).toBe(0);
    const g20 = loudnessPercentToGain(20);
    const g50 = loudnessPercentToGain(50);
    const g80 = loudnessPercentToGain(80);
    const g100 = loudnessPercentToGain(100);
    expect(g20).toBeGreaterThan(0);
    expect(g20).toBeLessThan(g50);
    expect(g50).toBeLessThan(g80);
    expect(g80).toBeLessThan(g100);
    expect(g100).toBeCloseTo(0.9, 5);
  });

  it('triggers sleep warning once per session and re-arms on new sessionKey', () => {
    // Disabled -> never fires
    expect(
      shouldTriggerSleepWarning({
        enabled: false,
        isPlaying: true,
        remainingSec: 20,
        leadSec: 30,
        sessionKey: 'minutes:1000',
        lastFiredKey: null,
      })
    ).toBe(false);

    // Outside lead window -> does not fire
    expect(
      shouldTriggerSleepWarning({
        enabled: true,
        isPlaying: true,
        remainingSec: 31,
        leadSec: 30,
        sessionKey: 'minutes:1000',
        lastFiredKey: null,
      })
    ).toBe(false);

    // At 0s (expired) -> does not fire
    expect(
      shouldTriggerSleepWarning({
        enabled: true,
        isPlaying: true,
        remainingSec: 0,
        leadSec: 30,
        sessionKey: 'minutes:1000',
        lastFiredKey: null,
      })
    ).toBe(false);

    // Inside lead window while playing -> fires
    expect(
      shouldTriggerSleepWarning({
        enabled: true,
        isPlaying: true,
        remainingSec: 30,
        leadSec: 30,
        sessionKey: 'minutes:1000',
        lastFiredKey: null,
      })
    ).toBe(true);

    // Already fired for same session -> does not repeat
    expect(
      shouldTriggerSleepWarning({
        enabled: true,
        isPlaying: true,
        remainingSec: 15,
        leadSec: 30,
        sessionKey: 'minutes:1000',
        lastFiredKey: 'minutes:1000',
      })
    ).toBe(false);

    // New sessionKey after shake-to-reset or chapter change -> re-arms and fires
    expect(
      shouldTriggerSleepWarning({
        enabled: true,
        isPlaying: true,
        remainingSec: 29,
        leadSec: 30,
        sessionKey: 'minutes:2000',
        lastFiredKey: 'minutes:1000',
      })
    ).toBe(true);

    // End of chapter key
    expect(
      shouldTriggerSleepWarning({
        enabled: true,
        isPlaying: true,
        remainingSec: 12,
        leadSec: 30,
        sessionKey: 'eoc:book-1:chap-2',
        lastFiredKey: 'eoc:book-1:chap-1',
      })
    ).toBe(true);
  });

  it('splits, parses, and formats minutes and seconds durations', () => {
    expect(splitDurationMinutesSeconds(0)).toEqual({ minutes: 0, seconds: 0 });
    expect(splitDurationMinutesSeconds(45)).toEqual({ minutes: 0, seconds: 45 });
    expect(splitDurationMinutesSeconds(90)).toEqual({ minutes: 1, seconds: 30 });
    expect(splitDurationMinutesSeconds(3600)).toEqual({ minutes: 60, seconds: 0 });

    expect(parseShakeWindowMinutesSeconds('1', '30')).toEqual({ ok: true, seconds: 90 });
    expect(parseShakeWindowMinutesSeconds('2', '')).toEqual({ ok: true, seconds: 120 });
    expect(parseShakeWindowMinutesSeconds('', '45')).toEqual({ ok: true, seconds: 45 });
    expect(parseShakeWindowMinutesSeconds('0', '0')).toEqual({ ok: true, seconds: 0 });
    expect(parseShakeWindowMinutesSeconds('0', '90')).toEqual({ ok: true, seconds: 90 });
    expect(parseShakeWindowMinutesSeconds('60', '0')).toEqual({ ok: true, seconds: 3600 });

    expect(parseShakeWindowMinutesSeconds('0', '4').ok).toBe(false);
    expect(parseShakeWindowMinutesSeconds('60', '1').ok).toBe(false);
    expect(parseShakeWindowMinutesSeconds('', '').ok).toBe(false);
    expect(parseShakeWindowMinutesSeconds('-1', '10').ok).toBe(false);
    expect(parseShakeWindowMinutesSeconds('1.5', '0').ok).toBe(false);

    expect(parseWarningLeadMinutesSeconds('1', '30')).toEqual({ ok: true, seconds: 90 });
    expect(parseWarningLeadMinutesSeconds('2', '')).toEqual({ ok: true, seconds: 120 });
    expect(parseWarningLeadMinutesSeconds('', '45')).toEqual({ ok: true, seconds: 45 });
    expect(parseWarningLeadMinutesSeconds('0', '5')).toEqual({ ok: true, seconds: 5 });
    expect(parseWarningLeadMinutesSeconds('0', '90')).toEqual({ ok: true, seconds: 90 });
    expect(parseWarningLeadMinutesSeconds('60', '0')).toEqual({ ok: true, seconds: 3600 });

    expect(parseWarningLeadMinutesSeconds('0', '0').ok).toBe(false);
    expect(parseWarningLeadMinutesSeconds('0', '4').ok).toBe(false);
    expect(parseWarningLeadMinutesSeconds('60', '1').ok).toBe(false);
    expect(parseWarningLeadMinutesSeconds('', '').ok).toBe(false);
    expect(parseWarningLeadMinutesSeconds('-1', '10').ok).toBe(false);
    expect(parseWarningLeadMinutesSeconds('1.5', '0').ok).toBe(false);

    expect(formatToneDuration(0, 'Anytime')).toBe('Anytime');
    expect(formatToneDuration(30)).toBe('30s');
    expect(formatToneDuration(60)).toBe('1m');
    expect(formatToneDuration(90)).toBe('1m 30s');
    expect(formatToneDuration(3600)).toBe('60m');
  });

  it('computes positive tone duration for warning and reset presets', () => {
    expect(getToneDurationMs('sleep_timer_warning', 'soft_chime')).toBeGreaterThan(200);
    expect(getToneDurationMs('sleep_timer_reset', 'deep_gong')).toBeGreaterThan(500);
  });

  it('normalizes and computes positive durations for all single-tone headset rewind presets', () => {
    expect(normalizeSingleTonePreset('wood_tap')).toBe('wood_tap');
    expect(normalizeSingleTonePreset('deep_bowl')).toBe('deep_bowl');
    expect(normalizeSingleTonePreset('unknown')).toBe('soft_ping');

    expect(SINGLE_TONE_PRESET_OPTIONS.length).toBe(8);
    for (const option of SINGLE_TONE_PRESET_OPTIONS) {
      expect(normalizeSingleTonePreset(option.value)).toBe(option.value);
      const durationMs = getToneDurationMs('headset_rewind', option.value);
      expect(durationMs).toBeGreaterThanOrEqual(70);
      expect(durationMs).toBeLessThanOrEqual(300);
    }
  });

  it('ducks audio element volume during tone and restores cleanly', async () => {
    const audio = { volume: 0.8, paused: false };
    duckAudioElement(audio, 20, { duckRatio: 0.25 });
    expect(audio.volume).toBeCloseTo(0.2, 5);

    // Overlapping call preserves original baseline (0.8), not ducked volume (0.2)
    duckAudioElement(audio, 30, { duckRatio: 0.25 });
    expect(audio.volume).toBeCloseTo(0.2, 5);

    await new Promise((resolve) => setTimeout(resolve, 140));
    expect(audio.volume).toBeCloseTo(0.8, 5);
  });

  it('does not duck paused or muted audio elements', () => {
    const pausedAudio = { volume: 0.9, paused: true };
    duckAudioElement(pausedAudio, 50);
    expect(pausedAudio.volume).toBe(0.9);

    const mutedAudio = { volume: 0, paused: false };
    duckAudioElement(mutedAudio, 50);
    expect(mutedAudio.volume).toBe(0);
  });
});
