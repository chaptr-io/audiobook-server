import { describe, expect, it } from 'bun:test';
import {
  DEFAULT_PREFS,
  resolveServerPreferencesForClient,
  toNetworkPreferencesPatch,
} from '../src/context/player/preferences';
import { DEFAULT_THEME_STYLE } from '../src/lib/theme-style';
import type { PlayerPreferences } from '../src/types/api';

function makeServerPrefs(overrides: Partial<PlayerPreferences> = {}): PlayerPreferences {
  return {
    useChapterTrack: true,
    showChapterSkipButtons: false,
    rewindSec: 15,
    forwardSec: 15,
    smartRewindEnabled: false,
    smartRewindMaxSec: 10,
    shakeToResetSleepTimer: false,
    shakeToResetIntensity: 50,
    shakeToResetWindowSec: 0,
    sleepTimerResetToneEnabled: true,
    sleepTimerResetTonePreset: 'soft_chime',
    sleepTimerResetToneLoudness: null,
    sleepTimerWarningToneEnabled: false,
    sleepTimerWarningLeadSec: 30,
    sleepTimerWarningTonePreset: 'soft_chime',
    sleepTimerWarningToneLoudness: null,
    headsetRewindToneEnabled: false,
    headsetRewindTonePreset: 'soft_ping',
    headsetRewindToneLoudness: null,
    pageTransitionMs: 0,
    theme: 'warm-stone',
    customThemes: [],
    themeStyle: { ...DEFAULT_THEME_STYLE, radius: 'sharp' },
    androidTheme: null,
    androidThemeStyle: null,
    updatedAt: null,
    ...overrides,
  };
}

describe('resolveServerPreferencesForClient', () => {
  it('uses web theme and themeStyle on web clients even when androidTheme is set', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'warm-stone',
      themeStyle: { ...DEFAULT_THEME_STYLE, radius: 'sharp' },
      androidTheme: 'oled-black',
      androidThemeStyle: { ...DEFAULT_THEME_STYLE, radius: 'rounded' },
    });

    const resolved = resolveServerPreferencesForClient(
      serverPrefs,
      { sleepTimerKind: 'minutes', sleepTimerMinutes: 20 },
      false
    );

    expect(resolved.theme).toBe('warm-stone');
    expect(resolved.themeStyle.radius).toBe('sharp');
    expect(resolved.sleepTimerKind).toBe('minutes');
    expect(resolved.sleepTimerMinutes).toBe(20);
  });

  it('uses androidTheme and androidThemeStyle on Android clients when set', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'warm-stone',
      themeStyle: { ...DEFAULT_THEME_STYLE, radius: 'sharp' },
      androidTheme: 'oled-black',
      androidThemeStyle: { ...DEFAULT_THEME_STYLE, radius: 'rounded' },
    });

    const resolved = resolveServerPreferencesForClient(
      serverPrefs,
      { sleepTimerKind: 'off', sleepTimerMinutes: null },
      true
    );

    expect(resolved.theme).toBe('oled-black');
    expect(resolved.themeStyle.radius).toBe('rounded');
  });

  it('falls back to web theme and themeStyle on Android when android fields are null', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'warm-stone',
      themeStyle: { ...DEFAULT_THEME_STYLE, radius: 'sharp' },
      androidTheme: null,
      androidThemeStyle: null,
    });

    const resolved = resolveServerPreferencesForClient(serverPrefs, DEFAULT_PREFS, true);

    expect(resolved.theme).toBe('warm-stone');
    expect(resolved.themeStyle.radius).toBe('sharp');
  });
});

describe('toNetworkPreferencesPatch', () => {
  it('keeps theme and themeStyle on web clients and strips local sleep timer fields', () => {
    const patch = toNetworkPreferencesPatch(
      {
        theme: 'warm-stone',
        themeStyle: { radius: 'sharp' },
        sleepTimerKind: 'minutes',
        sleepTimerMinutes: 15,
        rewindSec: 30,
      },
      false
    );

    expect(patch).toEqual({
      theme: 'warm-stone',
      themeStyle: { radius: 'sharp' },
      rewindSec: 30,
    });
  });

  it('remaps theme and themeStyle to androidTheme and androidThemeStyle on Android clients', () => {
    const patch = toNetworkPreferencesPatch(
      {
        theme: 'oled-black',
        themeStyle: { radius: 'rounded' },
        sleepTimerKind: 'end_of_chapter',
        sleepTimerMinutes: null,
        forwardSec: 45,
      },
      true
    );

    expect(patch).toEqual({
      androidTheme: 'oled-black',
      androidThemeStyle: { radius: 'rounded' },
      forwardSec: 45,
    });
  });
});
