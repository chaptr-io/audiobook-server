import { describe, expect, it } from 'bun:test';
import {
  APPEARANCE_SYNC_MODE_STORAGE_KEY,
  areAppearancesEqual,
  DEFAULT_PREFS,
  normalizePreferences,
  readStoredAppearanceSyncMode,
  resolveRemoteAppearanceForMode,
  resolveServerPreferencesForClient,
  toNetworkPreferencesPatch,
  writeStoredAppearanceSyncMode,
} from '../src/context/player/preferences';
import { DEFAULT_THEME_STYLE } from '../src/lib/theme-style';
import { VISUAL_THEME_STORAGE_KEY } from '../src/lib/themes';
import {
  applyPendingPatchToServerPreferences,
  mergePreferencePatches,
} from '../src/lib/pending-preferences-cache';
import type { PlayerPreferences } from '../src/types/api';

function makeMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

type ServerThemeStyle = NonNullable<PlayerPreferences['themeStyle']>;

function makeServerThemeStyle(overrides: Partial<ServerThemeStyle> = {}): ServerThemeStyle {
  return {
    ...DEFAULT_THEME_STYLE,
    circadianDayTheme: 'matcha',
    circadianNightTheme: 'espresso',
    ...overrides,
  };
}

function makeServerPrefs(overrides: Partial<PlayerPreferences> = {}): PlayerPreferences {
  return {
    annualBooksGoal: 12,
    autoNormalizeEnabled: false,
    autoPlayNextIncludeDecimals: false,
    autoPlayNextInSeries: false,
    customSearchLinks: [],
    dailyGoalMinutes: 30,
    defaultPlaybackRate: 1,
    defaultVolumeBoostDb: 0,
    drcEnabled: false,
    eqBands: [0, 0, 0, 0, 0],
    eqPreset: 'off',
    homeLayout: null,
    longForwardSec: 60,
    longRewindSec: 60,
    narratorDiscoveryIncludeHardcover: false,
    searchAllLibraries: false,
    searchLinksLayout: null,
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
    sleepTimerResetToneDuckPercent: 0,
    sleepTimerWarningToneEnabled: false,
    sleepTimerWarningLeadSec: 30,
    sleepTimerWarningTonePreset: 'soft_chime',
    sleepTimerWarningToneLoudness: null,
    sleepTimerWarningToneDuckPercent: 0,
    sleepTimerFadeOutEnabled: false,
    sleepTimerFadeOutSec: 10,
    headsetRewindToneEnabled: false,
    headsetRewindTonePreset: 'soft_ping',
    headsetRewindToneLoudness: null,
    headsetRewindToneDuckPercent: 0,
    pageTransitionMs: 0,
    theme: 'warm-stone',
    customThemes: [],
    favoriteThemes: [],
    themeStyle: makeServerThemeStyle({ radius: 'sharp' }),
    androidTheme: null,
    androidThemeStyle: null,
    uiLocale: 'auto',
    updatedAt: null,
    ...overrides,
  };
}

describe('appearance sync mode storage', () => {
  it('defaults fresh devices to platform and existing devices with a local theme to local', () => {
    const freshStorage = makeMemoryStorage();
    expect(readStoredAppearanceSyncMode(freshStorage)).toBe('platform');

    const existingDeviceStorage = makeMemoryStorage({
      [VISUAL_THEME_STORAGE_KEY]: 'oled-black',
    });
    expect(readStoredAppearanceSyncMode(existingDeviceStorage)).toBe('local');
  });

  it('persists and reads explicit appearance sync modes', () => {
    const storage = makeMemoryStorage({
      [VISUAL_THEME_STORAGE_KEY]: 'oled-black',
    });
    writeStoredAppearanceSyncMode('all', storage);
    expect(storage.getItem(APPEARANCE_SYNC_MODE_STORAGE_KEY)).toBe('all');
    expect(readStoredAppearanceSyncMode(storage)).toBe('all');

    writeStoredAppearanceSyncMode('platform', storage);
    expect(readStoredAppearanceSyncMode(storage)).toBe('platform');
  });
});

describe('resolveRemoteAppearanceForMode & areAppearancesEqual', () => {
  it('resolves shared vs platform-specific remote appearance', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'warm-stone',
      themeStyle: makeServerThemeStyle({ radius: 'sharp' }),
      androidTheme: 'oled-black',
      androidThemeStyle: makeServerThemeStyle({ radius: 'rounded' }),
    });

    const allOnAndroid = resolveRemoteAppearanceForMode(serverPrefs, true, 'all');
    expect(allOnAndroid.theme).toBe('warm-stone');
    expect(allOnAndroid.themeStyle.radius).toBe('sharp');

    const platformOnAndroid = resolveRemoteAppearanceForMode(serverPrefs, true, 'platform');
    expect(platformOnAndroid.theme).toBe('oled-black');
    expect(platformOnAndroid.themeStyle.radius).toBe('rounded');

    expect(areAppearancesEqual(allOnAndroid, platformOnAndroid)).toBe(false);
    expect(
      areAppearancesEqual(platformOnAndroid, {
        theme: 'oled-black',
        themeStyle: { ...DEFAULT_THEME_STYLE, radius: 'rounded' },
      })
    ).toBe(true);
  });
});

describe('resolveServerPreferencesForClient', () => {
  it('preserves local theme and themeStyle in local mode while syncing favoriteThemes', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'warm-stone',
      favoriteThemes: ['oled-black', 'nord'],
      themeStyle: makeServerThemeStyle({ radius: 'sharp' }),
      androidTheme: 'oled-black',
      androidThemeStyle: makeServerThemeStyle({ radius: 'rounded' }),
    });

    const resolved = resolveServerPreferencesForClient(
      serverPrefs,
      {
        sleepTimerKind: 'minutes',
        sleepTimerMinutes: 20,
        theme: 'dracula',
        themeStyle: { ...DEFAULT_THEME_STYLE, radius: 'default' },
      },
      false,
      'local'
    );

    expect(resolved.theme).toBe('dracula');
    expect(resolved.themeStyle.radius).toBe('default');
    expect(resolved.favoriteThemes).toEqual(['oled-black', 'nord']);
    expect(resolved.sleepTimerKind).toBe('minutes');
    expect(resolved.sleepTimerMinutes).toBe(20);
  });

  it('syncs shared theme and themeStyle in all mode on both web and Android', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'tokyo-night',
      favoriteThemes: ['matcha'],
      themeStyle: makeServerThemeStyle({ radius: 'sharp' }),
      androidTheme: 'oled-black',
      androidThemeStyle: makeServerThemeStyle({ radius: 'rounded' }),
    });

    const webResolved = resolveServerPreferencesForClient(
      serverPrefs,
      { ...DEFAULT_PREFS, theme: 'dracula' },
      false,
      'all'
    );
    expect(webResolved.theme).toBe('tokyo-night');
    expect(webResolved.themeStyle.radius).toBe('sharp');

    const androidResolved = resolveServerPreferencesForClient(
      serverPrefs,
      { ...DEFAULT_PREFS, theme: 'catppuccin-mocha' },
      true,
      'all'
    );
    expect(androidResolved.theme).toBe('tokyo-night');
    expect(androidResolved.themeStyle.radius).toBe('sharp');
  });

  it('uses platform-specific theme and themeStyle on Android in platform mode', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'warm-stone',
      favoriteThemes: ['tokyo-night', 'matcha'],
      themeStyle: makeServerThemeStyle({ radius: 'sharp' }),
      androidTheme: 'oled-black',
      androidThemeStyle: makeServerThemeStyle({ radius: 'rounded' }),
    });

    const resolved = resolveServerPreferencesForClient(
      serverPrefs,
      {
        sleepTimerKind: 'off',
        sleepTimerMinutes: null,
        theme: 'catppuccin-mocha',
        themeStyle: { ...DEFAULT_THEME_STYLE },
      },
      true,
      'platform'
    );

    expect(resolved.theme).toBe('oled-black');
    expect(resolved.favoriteThemes).toEqual(['tokyo-night', 'matcha']);
    expect(resolved.themeStyle.radius).toBe('rounded');
  });

  it('falls back to web theme and themeStyle on Android in platform mode when android fields are null', () => {
    const serverPrefs = makeServerPrefs({
      theme: 'oled-black',
      themeStyle: makeServerThemeStyle({ radius: 'sharp' }),
      androidTheme: null,
      androidThemeStyle: null,
    });

    const resolved = resolveServerPreferencesForClient(
      serverPrefs,
      { ...DEFAULT_PREFS, theme: 'nord' },
      true,
      'platform'
    );

    expect(resolved.theme).toBe('oled-black');
    expect(resolved.themeStyle.radius).toBe('sharp');
  });
});

describe('toNetworkPreferencesPatch', () => {
  it('strips theme, themeStyle, and sleep timer in local mode while syncing favoriteThemes', () => {
    const patch = toNetworkPreferencesPatch(
      {
        theme: 'warm-stone',
        favoriteThemes: ['oled-black', 'nord'],
        themeStyle: { radius: 'sharp' },
        sleepTimerKind: 'minutes',
        sleepTimerMinutes: 15,
        rewindSec: 30,
      },
      false,
      'local'
    );

    expect(patch).toEqual({
      favoriteThemes: ['oled-black', 'nord'],
      rewindSec: 30,
    });
    expect(toNetworkPreferencesPatch({ theme: 'nord' }, false, 'local')).toEqual({});
    expect(toNetworkPreferencesPatch({ theme: 'nord' }, true, 'local')).toEqual({});
  });

  it('sends theme and themeStyle to shared fields in all mode on both web and Android', () => {
    const patch = toNetworkPreferencesPatch(
      {
        theme: 'oled-black',
        favoriteThemes: ['dracula'],
        themeStyle: { radius: 'rounded' },
        sleepTimerKind: 'end_of_chapter',
        sleepTimerMinutes: null,
        forwardSec: 45,
      },
      true,
      'all'
    );

    expect(patch).toEqual({
      theme: 'oled-black',
      favoriteThemes: ['dracula'],
      themeStyle: { radius: 'rounded' },
      forwardSec: 45,
    });
  });

  it('routes theme and themeStyle to androidTheme and androidThemeStyle on Android in platform mode', () => {
    const patch = toNetworkPreferencesPatch(
      {
        theme: 'oled-black',
        favoriteThemes: ['dracula'],
        themeStyle: { radius: 'rounded' },
        sleepTimerKind: 'end_of_chapter',
        sleepTimerMinutes: null,
        forwardSec: 45,
      },
      true,
      'platform'
    );

    expect(patch).toEqual({
      favoriteThemes: ['dracula'],
      androidTheme: 'oled-black',
      androidThemeStyle: { radius: 'rounded' },
      forwardSec: 45,
    });
  });

  it('sends theme and themeStyle to web fields on web in platform mode', () => {
    const patch = toNetworkPreferencesPatch(
      {
        theme: 'nord',
        themeStyle: { radius: 'sharp' },
      },
      false,
      'platform'
    );

    expect(patch).toEqual({
      theme: 'nord',
      themeStyle: { radius: 'sharp' },
    });
  });
});

describe('normalizePreferences', () => {
  it('preserves allLibraries for supported home sections and strips it from others', () => {
    const normalized = normalizePreferences({
      homeLayout: [
        { id: 'more_in_progress', visible: true, allLibraries: true },
        { id: 'up_next_series', visible: true, allLibraries: true },
        { id: 'recently_added', visible: true, allLibraries: true },
        { id: 'recently_released', visible: true, allLibraries: true },
        { id: 'upcoming_releases', visible: true, allLibraries: true },
        { id: 'series', visible: true, allLibraries: true },
      ],
    });

    expect(normalized.homeLayout).toEqual([
      { id: 'more_in_progress', visible: true, allLibraries: true },
      { id: 'up_next_series', visible: true, allLibraries: true },
      { id: 'recently_added', visible: true, allLibraries: true },
      { id: 'recently_released', visible: true, allLibraries: true },
      { id: 'upcoming_releases', visible: true, allLibraries: true },
      { id: 'series', visible: true },
    ]);
  });
});

describe('pending preferences patch merging & hydration overlay', () => {
  it('deep-merges nested themeStyle and readerSettings across sequential offline edits', () => {
    const first = mergePreferencePatches(null, {
      rewindSec: 30,
      themeStyle: { radius: 'sharp' },
    });
    const second = mergePreferencePatches(first, {
      forwardSec: 45,
      themeStyle: { borders: 'subtle' },
    });

    expect(second).toEqual({
      rewindSec: 30,
      forwardSec: 45,
      themeStyle: { radius: 'sharp', borders: 'subtle' },
    });
  });

  it('overlays unsynced local patch onto stale server snapshot during hydration', () => {
    const baseServer = makeServerPrefs();
    const staleServer = makeServerPrefs({
      rewindSec: 15,
      theme: 'warm-stone',
      themeStyle: {
        ...baseServer.themeStyle,
        radius: 'rounded',
        borders: 'default',
      },
    });
    const overlaid = applyPendingPatchToServerPreferences(staleServer, {
      rewindSec: 45,
      themeStyle: { radius: 'sharp' },
    });

    expect(overlaid.rewindSec).toBe(45);
    expect(overlaid.theme).toBe('warm-stone');
    expect(overlaid.themeStyle.radius).toBe('sharp');
    expect(overlaid.themeStyle.borders).toBe('default');
  });
});
