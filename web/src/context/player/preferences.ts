import {
  type AppIconId,
  DEFAULT_APP_ICON,
  normalizeAppIcon,
  readStoredAppIcon,
} from '../../lib/app-icons';
import { normalizeCustomSearchLinks, readStoredCustomSearchLinks } from '../../lib/external-links';
import type { PlayerPreferencesPatch } from '../../lib/player-preferences';
import type { SleepTimerMode } from '../../lib/player-time-gate';
import {
  clampSmartRewindMaxSec,
  DEFAULT_SMART_REWIND_ENABLED,
  DEFAULT_SMART_REWIND_MAX_SEC,
} from '../../lib/smart-rewind';
import {
  DEFAULT_THEME_STYLE,
  normalizeThemeStyle,
  readStoredThemeStyle,
  type ThemeStyleOverride,
  type ThemeStyleSettings,
} from '../../lib/theme-style';
import {
  DEFAULT_VISUAL_THEME,
  getSystemDefaultVisualTheme,
  normalizeSavedCustomVisualThemes,
  normalizeVisualTheme,
  readStoredCustomVisualThemes,
  readStoredVisualTheme,
  type SavedCustomVisualTheme,
  type VisualThemeId,
} from '../../lib/themes';
import {
  clampOptionalToneLoudness,
  clampShakeWindowSec,
  clampToneDuckPercent,
  clampWarningLeadSec,
  DEFAULT_TONE_DUCK_PERCENT,
  normalizeSingleTonePreset,
  normalizeTonePreset,
} from '../../lib/tones';
import type {
  Bookmark,
  CustomSearchLink,
  HomeSectionItem,
  PlayerPreferences,
  Progress,
  ShakeIntensity,
  SingleTonePreset,
  SleepTimerKind,
  TonePreset,
} from '../../types/api';

export const RATE_STORAGE_KEY = 'audiobook_playback_rate';
export const VOL_STORAGE_KEY = 'audiobook_volume';
export const VOLUME_BOOST_STORAGE_KEY = 'audiobook_volume_boost_db';
export const PREFS_STORAGE_KEY = 'audiobook_player_prefs';

export function pickMostRecentProgress(items: Progress[]): Progress | null {
  if (items.length === 0) return null;
  const sortDesc = (a: Progress, b: Progress) =>
    (b.serverUpdatedAt ?? b.clientUpdatedAt ?? '').localeCompare(
      a.serverUpdatedAt ?? a.clientUpdatedAt ?? ''
    );
  const inProgress = items
    .filter((p) => !p.isFinished && (p.positionSec > 0 || p.trackId !== null))
    .sort(sortDesc);
  if (inProgress.length > 0) return inProgress[0]!;
  const sorted = [...items].sort(sortDesc);
  return sorted[0] ?? null;
}

export interface StoredPlayerPreferences {
  useChapterTrack: boolean;
  showChapterSkipButtons: boolean;
  rewindSec: number;
  forwardSec: number;
  longRewindSec: number;
  longForwardSec: number;
  smartRewindEnabled: boolean;
  smartRewindMaxSec: number;
  defaultPlaybackRate: number;
  defaultVolumeBoostDb: number;
  autoNormalizeEnabled: boolean;
  drcEnabled: boolean;
  sleepTimerKind: SleepTimerKind;
  sleepTimerMinutes: number | null;
  shakeToResetSleepTimer: boolean;
  shakeToResetIntensity: ShakeIntensity;
  shakeToResetWindowSec: number;
  sleepTimerResetToneEnabled: boolean;
  sleepTimerResetTonePreset: TonePreset;
  sleepTimerResetToneLoudness: number | null;
  sleepTimerResetToneDuckPercent: number;
  sleepTimerWarningToneEnabled: boolean;
  sleepTimerWarningLeadSec: number;
  sleepTimerWarningTonePreset: TonePreset;
  sleepTimerWarningToneLoudness: number | null;
  sleepTimerWarningToneDuckPercent: number;
  sleepTimerFadeOutEnabled: boolean;
  sleepTimerFadeOutSec: number;
  headsetRewindToneEnabled: boolean;
  headsetRewindTonePreset: SingleTonePreset;
  headsetRewindToneLoudness: number | null;
  headsetRewindToneDuckPercent: number;
  pageTransitionMs: number;
  theme: VisualThemeId;
  customThemes: SavedCustomVisualTheme[];
  themeStyle: ThemeStyleSettings;
  appIcon: AppIconId;
  customSearchLinks: CustomSearchLink[];
  searchAllLibraries: boolean;
  homeLayout: HomeSectionItem[] | null;
}

export const DEFAULT_PREFS: StoredPlayerPreferences = {
  useChapterTrack: true,
  showChapterSkipButtons: false,
  rewindSec: 15,
  forwardSec: 15,
  longRewindSec: 300,
  longForwardSec: 300,
  smartRewindEnabled: DEFAULT_SMART_REWIND_ENABLED,
  smartRewindMaxSec: DEFAULT_SMART_REWIND_MAX_SEC,
  defaultPlaybackRate: 1,
  defaultVolumeBoostDb: 0,
  autoNormalizeEnabled: true,
  drcEnabled: false,
  sleepTimerKind: 'off',
  sleepTimerMinutes: null,
  shakeToResetSleepTimer: false,
  shakeToResetIntensity: 50,
  shakeToResetWindowSec: 0,
  sleepTimerResetToneEnabled: true,
  sleepTimerResetTonePreset: 'soft_chime',
  sleepTimerResetToneLoudness: null,
  sleepTimerResetToneDuckPercent: DEFAULT_TONE_DUCK_PERCENT,
  sleepTimerWarningToneEnabled: false,
  sleepTimerWarningLeadSec: 30,
  sleepTimerWarningTonePreset: 'soft_chime',
  sleepTimerWarningToneLoudness: null,
  sleepTimerWarningToneDuckPercent: DEFAULT_TONE_DUCK_PERCENT,
  sleepTimerFadeOutEnabled: false,
  sleepTimerFadeOutSec: 30,
  headsetRewindToneEnabled: false,
  headsetRewindTonePreset: 'soft_ping',
  headsetRewindToneLoudness: null,
  headsetRewindToneDuckPercent: DEFAULT_TONE_DUCK_PERCENT,
  pageTransitionMs: 0,
  theme: DEFAULT_VISUAL_THEME,
  customThemes: [],
  themeStyle: { ...DEFAULT_THEME_STYLE },
  appIcon: DEFAULT_APP_ICON,
  customSearchLinks: [],
  searchAllLibraries: false,
  homeLayout: null,
};

export function clampSkipSeconds(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(300, Math.round(num)));
}

export function clampLongSkipSeconds(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(3600, Math.round(num)));
}

export function formatSkipDurationShort(seconds: number): string {
  const safe = Math.max(1, Math.round(seconds));
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

export function clampPageTransitionMs(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(2000, Math.round(num)));
}

export function normalizeSleepTimerKind(value: unknown): SleepTimerKind {
  if (value === 'minutes' || value === 'end_of_chapter') return value;
  return 'off';
}

export function clampSleepMinutes(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.max(1, Math.min(720, Math.round(num)));
}

export const SLEEP_TIMER_FADE_OUT_MIN_SEC = 5;
export const SLEEP_TIMER_FADE_OUT_MAX_SEC = 300;

export function clampSleepTimerFadeOutSec(value: unknown, fallback = 30): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(
    SLEEP_TIMER_FADE_OUT_MIN_SEC,
    Math.min(SLEEP_TIMER_FADE_OUT_MAX_SEC, Math.round(num))
  );
}

export const SHAKE_INTENSITY_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 20, label: 'Light' },
  { value: 50, label: 'Medium' },
  { value: 80, label: 'Strong' },
];

export function normalizeShakeIntensity(value: unknown): ShakeIntensity {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.min(100, Math.round(value)));
  }
  return 50;
}

export function formatShakeIntensityLabel(value: number): string {
  const normalized = normalizeShakeIntensity(value);
  if (normalized <= 15) return 'Very light';
  if (normalized <= 35) return 'Light';
  if (normalized <= 65) return 'Medium';
  if (normalized <= 85) return 'Strong';
  return 'Very strong';
}

export function normalizePreferences(
  raw: Omit<Partial<StoredPlayerPreferences>, 'themeStyle'> & { themeStyle?: ThemeStyleOverride }
): StoredPlayerPreferences {
  const kind = normalizeSleepTimerKind(raw.sleepTimerKind);
  const minutes = kind === 'minutes' ? clampSleepMinutes(raw.sleepTimerMinutes) : null;
  return {
    useChapterTrack:
      raw.useChapterTrack === undefined
        ? DEFAULT_PREFS.useChapterTrack
        : Boolean(raw.useChapterTrack),
    showChapterSkipButtons: Boolean(raw.showChapterSkipButtons),
    rewindSec: clampSkipSeconds(raw.rewindSec, DEFAULT_PREFS.rewindSec),
    forwardSec: clampSkipSeconds(raw.forwardSec, DEFAULT_PREFS.forwardSec),
    longRewindSec: clampLongSkipSeconds(raw.longRewindSec, DEFAULT_PREFS.longRewindSec),
    longForwardSec: clampLongSkipSeconds(raw.longForwardSec, DEFAULT_PREFS.longForwardSec),
    smartRewindEnabled: Boolean(raw.smartRewindEnabled),
    smartRewindMaxSec: clampSmartRewindMaxSec(
      raw.smartRewindMaxSec,
      DEFAULT_PREFS.smartRewindMaxSec
    ),
    defaultPlaybackRate:
      typeof raw.defaultPlaybackRate === 'number' && Number.isFinite(raw.defaultPlaybackRate)
        ? Math.max(0.5, Math.min(3, Math.round(raw.defaultPlaybackRate * 40) / 40))
        : DEFAULT_PREFS.defaultPlaybackRate,
    defaultVolumeBoostDb:
      typeof raw.defaultVolumeBoostDb === 'number' && Number.isFinite(raw.defaultVolumeBoostDb)
        ? Math.max(0, Math.min(12, Math.round(raw.defaultVolumeBoostDb)))
        : DEFAULT_PREFS.defaultVolumeBoostDb,
    autoNormalizeEnabled:
      raw.autoNormalizeEnabled === undefined ? true : Boolean(raw.autoNormalizeEnabled),
    drcEnabled: raw.drcEnabled === undefined ? false : Boolean(raw.drcEnabled),
    sleepTimerKind: kind === 'minutes' && minutes === null ? 'off' : kind,
    sleepTimerMinutes: minutes,
    shakeToResetSleepTimer: Boolean(raw.shakeToResetSleepTimer),
    shakeToResetIntensity: normalizeShakeIntensity(raw.shakeToResetIntensity),
    shakeToResetWindowSec: clampShakeWindowSec(
      raw.shakeToResetWindowSec,
      DEFAULT_PREFS.shakeToResetWindowSec
    ),
    sleepTimerResetToneEnabled:
      raw.sleepTimerResetToneEnabled === undefined
        ? DEFAULT_PREFS.sleepTimerResetToneEnabled
        : Boolean(raw.sleepTimerResetToneEnabled),
    sleepTimerResetTonePreset: normalizeTonePreset(raw.sleepTimerResetTonePreset),
    sleepTimerResetToneLoudness: clampOptionalToneLoudness(raw.sleepTimerResetToneLoudness),
    sleepTimerResetToneDuckPercent: clampToneDuckPercent(
      raw.sleepTimerResetToneDuckPercent,
      DEFAULT_PREFS.sleepTimerResetToneDuckPercent
    ),
    sleepTimerWarningToneEnabled: Boolean(raw.sleepTimerWarningToneEnabled),
    sleepTimerWarningLeadSec: clampWarningLeadSec(
      raw.sleepTimerWarningLeadSec,
      DEFAULT_PREFS.sleepTimerWarningLeadSec
    ),
    sleepTimerWarningTonePreset: normalizeTonePreset(raw.sleepTimerWarningTonePreset),
    sleepTimerWarningToneLoudness: clampOptionalToneLoudness(raw.sleepTimerWarningToneLoudness),
    sleepTimerWarningToneDuckPercent: clampToneDuckPercent(
      raw.sleepTimerWarningToneDuckPercent,
      DEFAULT_PREFS.sleepTimerWarningToneDuckPercent
    ),
    sleepTimerFadeOutEnabled: Boolean(raw.sleepTimerFadeOutEnabled),
    sleepTimerFadeOutSec: clampSleepTimerFadeOutSec(
      raw.sleepTimerFadeOutSec,
      DEFAULT_PREFS.sleepTimerFadeOutSec
    ),
    headsetRewindToneEnabled: Boolean(raw.headsetRewindToneEnabled),
    headsetRewindTonePreset: normalizeSingleTonePreset(raw.headsetRewindTonePreset),
    headsetRewindToneLoudness: clampOptionalToneLoudness(raw.headsetRewindToneLoudness),
    headsetRewindToneDuckPercent: clampToneDuckPercent(
      raw.headsetRewindToneDuckPercent,
      DEFAULT_PREFS.headsetRewindToneDuckPercent
    ),
    pageTransitionMs: clampPageTransitionMs(raw.pageTransitionMs, DEFAULT_PREFS.pageTransitionMs),
    theme: normalizeVisualTheme(raw.theme, readStoredVisualTheme()),
    customThemes:
      raw.customThemes !== undefined
        ? normalizeSavedCustomVisualThemes(raw.customThemes)
        : readStoredCustomVisualThemes(),
    themeStyle:
      raw.themeStyle !== undefined ? normalizeThemeStyle(raw.themeStyle) : readStoredThemeStyle(),
    appIcon: normalizeAppIcon(raw.appIcon, readStoredAppIcon()),
    customSearchLinks:
      raw.customSearchLinks !== undefined
        ? normalizeCustomSearchLinks(raw.customSearchLinks)
        : readStoredCustomSearchLinks(),
    searchAllLibraries: Boolean(raw.searchAllLibraries),
    homeLayout: Array.isArray(raw.homeLayout)
      ? raw.homeLayout
          .filter(
            (item): item is HomeSectionItem =>
              Boolean(item) &&
              typeof item === 'object' &&
              typeof (item as HomeSectionItem).id === 'string' &&
              typeof (item as HomeSectionItem).visible === 'boolean'
          )
          .map((item) => ({
            id: item.id,
            visible: item.visible,
            ...((item.id === 'more_in_progress' || item.id === 'up_next_series') &&
            item.allLibraries === true
              ? { allLibraries: true }
              : {}),
          }))
      : null,
  };
}

export function sleepTimerModeFromPrefs(
  prefs: StoredPlayerPreferences,
  isCurrentlyPlaying: boolean
): SleepTimerMode {
  if (prefs.sleepTimerKind === 'minutes' && prefs.sleepTimerMinutes !== null) {
    const durationSec = prefs.sleepTimerMinutes * 60;
    return {
      kind: 'minutes',
      durationSec,
      endsAtMs: isCurrentlyPlaying ? Date.now() + durationSec * 1000 : null,
    };
  }
  if (prefs.sleepTimerKind === 'end_of_chapter') {
    return { kind: 'end_of_chapter' };
  }
  return { kind: 'off' };
}

export function readStoredPreferences(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): StoredPlayerPreferences {
  const fallback = (): StoredPlayerPreferences => ({
    ...DEFAULT_PREFS,
    theme: readStoredVisualTheme(storage),
    customThemes: readStoredCustomVisualThemes(storage),
    themeStyle: readStoredThemeStyle(storage),
    appIcon: readStoredAppIcon(storage),
    customSearchLinks: readStoredCustomSearchLinks(),
  });
  if (!storage) return fallback();
  try {
    const raw = storage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return fallback();
    const parsed = JSON.parse(raw) as Partial<StoredPlayerPreferences>;
    return normalizePreferences(parsed);
  } catch {
    return fallback();
  }
}

export function toNativeBridgePreferencesPayload(
  prefs: StoredPlayerPreferences
): Omit<StoredPlayerPreferences, 'sleepTimerKind' | 'sleepTimerMinutes'> {
  const { sleepTimerKind: _kind, sleepTimerMinutes: _mins, ...rest } = prefs;
  return rest;
}

/**
 * Merge server-synced preferences into local client state:
 * - Preserves device-local sleep timer state.
 * - Uses Android-specific theme/style on native Android (falling back to Web theme/style when unset).
 * - Uses Web theme/style on Web browsers.
 * - Keeps customThemes shared across all device types.
 */
export function resolveServerPreferencesForClient(
  serverPrefs: PlayerPreferences,
  localPrefs: Pick<StoredPlayerPreferences, 'sleepTimerKind' | 'sleepTimerMinutes'>,
  isAndroid: boolean
): StoredPlayerPreferences {
  const rawTheme = isAndroid ? (serverPrefs.androidTheme ?? serverPrefs.theme) : serverPrefs.theme;
  const effectiveTheme =
    serverPrefs.updatedAt == null && rawTheme === DEFAULT_VISUAL_THEME
      ? getSystemDefaultVisualTheme()
      : rawTheme;
  const effectiveThemeStyle = isAndroid
    ? (serverPrefs.androidThemeStyle ?? serverPrefs.themeStyle)
    : serverPrefs.themeStyle;
  return normalizePreferences({
    ...serverPrefs,
    theme: effectiveTheme,
    themeStyle: effectiveThemeStyle,
    sleepTimerKind: localPrefs.sleepTimerKind,
    sleepTimerMinutes: localPrefs.sleepTimerMinutes,
  });
}

export type NetworkPreferencesPatch = Omit<
  PlayerPreferencesPatch,
  'sleepTimerKind' | 'sleepTimerMinutes'
> & {
  androidTheme?: VisualThemeId | null;
  androidThemeStyle?: ThemeStyleOverride | null;
};

/**
 * Strip device-local sleep timer fields and route theme/themeStyle updates to
 * androidTheme/androidThemeStyle when running inside the native Android client.
 */
export function toNetworkPreferencesPatch(
  patch: PlayerPreferencesPatch,
  isAndroid: boolean
): NetworkPreferencesPatch {
  const {
    sleepTimerKind: _localSleepKind,
    sleepTimerMinutes: _localSleepMin,
    theme,
    themeStyle,
    ...rest
  } = patch;
  const networkPatch: NetworkPreferencesPatch = { ...rest };
  if (theme !== undefined) {
    if (isAndroid) {
      networkPatch.androidTheme = theme;
    } else {
      networkPatch.theme = theme;
    }
  }
  if (themeStyle !== undefined) {
    if (isAndroid) {
      networkPatch.androidThemeStyle = themeStyle;
    } else {
      networkPatch.themeStyle = themeStyle;
    }
  }
  return networkPatch;
}

export function writeStoredPreferences(prefs: StoredPlayerPreferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function sortBookmarksChronologically(items: Bookmark[]): Bookmark[] {
  return items
    .slice()
    .sort((a, b) => a.timeSec - b.timeSec || a.createdAt.localeCompare(b.createdAt));
}

export function readStoredNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const n = Number.parseFloat(raw);
    if (Number.isFinite(n) && n >= min && n <= max) return n;
  } catch {
    // ignore
  }
  return fallback;
}

export function resolveActivePositionSec(params: {
  useNativeBridge: boolean;
  isStandbyBook: boolean;
  audioCurrentTime: number | null | undefined;
  fallbackCurrentTime: number;
}): number {
  const raw =
    params.useNativeBridge || params.isStandbyBook
      ? params.fallbackCurrentTime
      : (params.audioCurrentTime ?? params.fallbackCurrentTime);
  return Number.isFinite(raw) ? Math.max(0, raw) : 0;
}
