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
    favoriteThemes: [],
    themeStyle: { ...DEFAULT_THEME_STYLE, radius: 'sharp' },
    androidTheme: null,
    androidThemeStyle: null,
    updatedAt: null,
    ...overrides,
  };
}

describe('resolveServerPreferencesForClient', () => {
  it('preserves client-local theme while syncing favoriteThemes and web themeStyle', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'warm-stone',
      favoriteThemes: ['oled-black', 'nord'],
      themeStyle: { ...DEFAULT_THEME_STYLE, radius: 'sharp' },
      androidTheme: 'oled-black',
      androidThemeStyle: { ...DEFAULT_THEME_STYLE, radius: 'rounded' },
    });

    const resolved = resolveServerPreferencesForClient(
      serverPrefs,
      { sleepTimerKind: 'minutes', sleepTimerMinutes: 20, theme: 'dracula' },
      false
    );

    expect(resolved.theme).toBe('dracula');
    expect(resolved.favoriteThemes).toEqual(['oled-black', 'nord']);
    expect(resolved.themeStyle.radius).toBe('sharp');
    expect(resolved.sleepTimerKind).toBe('minutes');
    expect(resolved.sleepTimerMinutes).toBe(20);
  });

  it('preserves client-local theme on Android while using androidThemeStyle and account favoriteThemes', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'warm-stone',
      favoriteThemes: ['tokyo-night', 'matcha'],
      themeStyle: { ...DEFAULT_THEME_STYLE, radius: 'sharp' },
      androidTheme: 'oled-black',
      androidThemeStyle: { ...DEFAULT_THEME_STYLE, radius: 'rounded' },
    });

    const resolved = resolveServerPreferencesForClient(
      serverPrefs,
      { sleepTimerKind: 'off', sleepTimerMinutes: null, theme: 'catppuccin-mocha' },
      true
    );

    expect(resolved.theme).toBe('catppuccin-mocha');
    expect(resolved.favoriteThemes).toEqual(['tokyo-night', 'matcha']);
    expect(resolved.themeStyle.radius).toBe('rounded');
  });

  it('falls back to web themeStyle on Android when androidThemeStyle is null and preserves local theme', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'oled-black',
      themeStyle: { ...DEFAULT_THEME_STYLE, radius: 'sharp' },
      androidTheme: null,
      androidThemeStyle: null,
    });

    const resolved = resolveServerPreferencesForClient(
      serverPrefs,
      { ...DEFAULT_PREFS, theme: 'nord' },
      true
    );

    expect(resolved.theme).toBe('nord');
    expect(resolved.themeStyle.radius).toBe('sharp');
  });
});

describe('toNetworkPreferencesPatch', () => {
  it('strips local theme and sleep timer fields while syncing favoriteThemes and themeStyle on web', () => {
    const patch = toNetworkPreferencesPatch(
      {
        theme: 'warm-stone',
        favoriteThemes: ['oled-black', 'nord'],
        themeStyle: { radius: 'sharp' },
        sleepTimerKind: 'minutes',
        sleepTimerMinutes: 15,
        rewindSec: 30,
      },
      false
    );

    expect(patch).toEqual({
      favoriteThemes: ['oled-black', 'nord'],
      themeStyle: { radius: 'sharp' },
      rewindSec: 30,
    });
  });

  it('strips local theme and remaps themeStyle to androidThemeStyle while syncing favoriteThemes on Android', () => {
    const patch = toNetworkPreferencesPatch(
      {
        theme: 'oled-black',
        favoriteThemes: ['dracula'],
        themeStyle: { radius: 'rounded' },
        sleepTimerKind: 'end_of_chapter',
        sleepTimerMinutes: null,
        forwardSec: 45,
      },
      true
    );

    expect(patch).toEqual({
      favoriteThemes: ['dracula'],
      androidThemeStyle: { radius: 'rounded' },
      forwardSec: 45,
    });
  });

  it('returns an empty patch when only the selected theme changes', () => {
    expect(toNetworkPreferencesPatch({ theme: 'nord' }, false)).toEqual({});
    expect(toNetworkPreferencesPatch({ theme: 'nord' }, true)).toEqual({});
  });
});
