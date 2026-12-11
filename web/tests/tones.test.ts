import { describe, expect, it } from 'bun:test';
import {
  clampToneDuckPercent,
  computeSleepTimerFadeMultiplier,
  DEFAULT_TONE_DUCK_PERCENT,
  duckAudioElement,
  duckPercentToVolumeRatio,
  setAudioFadeMultiplier,
} from '../src/lib/tones';

describe('tone ducking helpers', () => {
  it('clamps duck percent to 0..100 with default fallback 0', () => {
    expect(clampToneDuckPercent(undefined)).toBe(DEFAULT_TONE_DUCK_PERCENT);
    expect(clampToneDuckPercent(null)).toBe(0);
    expect(clampToneDuckPercent('')).toBe(0);
    expect(clampToneDuckPercent(Number.NaN)).toBe(0);
    expect(clampToneDuckPercent(-10)).toBe(0);
    expect(clampToneDuckPercent(0)).toBe(0);
    expect(clampToneDuckPercent(42.6)).toBe(43);
    expect(clampToneDuckPercent(150)).toBe(100);
  });

  it('maps duck percent to playback volume ratio', () => {
    expect(duckPercentToVolumeRatio(0)).toBe(1);
    expect(duckPercentToVolumeRatio(75)).toBe(0.25);
    expect(duckPercentToVolumeRatio(100)).toBe(0);
  });

  it('skips ducking when duckRatio >= 1 and restores volume after duration when ducking', async () => {
    const audio = { volume: 0.8, paused: false };

    duckAudioElement(audio, 20, { duckRatio: 1 });
    expect(audio.volume).toBe(0.8);

    duckAudioElement(audio, 20, { duckRatio: 0.25 });
    expect(audio.volume).toBeCloseTo(0.2, 5);

    await new Promise((resolve) => setTimeout(resolve, 130));
    expect(audio.volume).toBeCloseTo(0.8, 5);

    duckAudioElement(audio, 20, { duckRatio: 0 });
    expect(audio.volume).toBe(0);

    await new Promise((resolve) => setTimeout(resolve, 130));
    expect(audio.volume).toBeCloseTo(0.8, 5);
  });

  it('computes sleep timer fade multiplier linearly inside the fade window', () => {
    expect(
      computeSleepTimerFadeMultiplier({
        enabled: false,
        isPlaying: true,
        remainingSec: 10,
        fadeDurationSec: 30,
      })
    ).toBe(1);
    expect(
      computeSleepTimerFadeMultiplier({
        enabled: true,
        isPlaying: true,
        remainingSec: 45,
        fadeDurationSec: 30,
      })
    ).toBe(1);
    expect(
      computeSleepTimerFadeMultiplier({
        enabled: true,
        isPlaying: true,
        remainingSec: 15,
        fadeDurationSec: 30,
      })
    ).toBeCloseTo(0.5, 5);
    expect(
      computeSleepTimerFadeMultiplier({
        enabled: true,
        isPlaying: true,
        remainingSec: 0,
        fadeDurationSec: 30,
      })
    ).toBe(0);
  });

  it('composes fade multiplier with tone ducking and restores to faded volume', async () => {
    const audio = { volume: 0.8, paused: false };

    setAudioFadeMultiplier(audio, 0.5, 0.8);
    expect(audio.volume).toBeCloseTo(0.4, 5);

    duckAudioElement(audio, 20, { duckRatio: 0.25 });
    expect(audio.volume).toBeCloseTo(0.1, 5);

    await new Promise((resolve) => setTimeout(resolve, 130));
    expect(audio.volume).toBeCloseTo(0.4, 5);

    setAudioFadeMultiplier(audio, 1, 0.8);
    expect(audio.volume).toBeCloseTo(0.8, 5);
  });
});
