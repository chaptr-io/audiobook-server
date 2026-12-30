import {
  normalizeUiLocalePreference,
  readStoredUiLocale,
  type UiLocalePreference,
} from '../../i18n';
import {
  normalizeCustomSearchLinks,
  normalizeSearchLinksLayout,
  readStoredCustomSearchLinks,
  readStoredSearchLinksLayout,
} from '../../lib/external-links';
import { findActiveChapter } from '../../lib/format';
import { HOME_ALL_LIBRARIES_SECTION_IDS } from '../../lib/home-layout';
import type { PlayerPreferencesPatch } from '../../lib/player-preferences';
import type { SleepTimerMode } from '../../lib/player-time-gate';
import { normalizeReaderSettings, type ReaderSettingsValue } from '../../lib/reader-settings';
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
  normalizeFavoriteVisualThemes,
  normalizeSavedCustomVisualThemes,
  normalizeVisualTheme,
  readStoredCustomVisualThemes,
  readStoredFavoriteVisualThemes,
  readStoredVisualTheme,
  type SavedCustomVisualTheme,
  VISUAL_THEME_STORAGE_KEY,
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
} from '../../lib/tones-config';
import type {
  BookDetail,
  Bookmark,
  CustomSearchLink,
  HomeSectionItem,
  PlayerPreferences,
  Progress,
  SearchLinkLayoutItem,
  ShakeIntensity,
  SingleTonePreset,
  SleepTimerKind,
  TonePreset,
} from '../../types/api';

export const RATE_STORAGE_KEY = 'audiobook_playback_rate';
export const VOL_STORAGE_KEY = 'audiobook_volume';
export const VOLUME_BOOST_STORAGE_KEY = 'audiobook_volume_boost_db';
export const PREFS_STORAGE_KEY = 'audiobook_player_prefs';
export const APPEARANCE_SYNC_MODE_STORAGE_KEY = 'audiobook_appearance_sync_mode';

export type AppearanceSyncMode = 'all' | 'platform' | 'local';

export interface AppearanceSnapshot {
  theme: VisualThemeId;
  themeStyle: ThemeStyleSettings;
}

export function isAppearanceSyncMode(value: unknown): value is AppearanceSyncMode {
  return value === 'all' || value === 'platform' || value === 'local';
}

/**
 * Read the device-local appearance sync mode.
 * - If already stored, returns the stored value.
 * - If unset and this device already has a locally stored theme (pre-existing user),
 *   defaults to 'local' so upgrading never unexpectedly overwrites the active theme.
 * - Otherwise (fresh device/browser), defaults to 'platform'.
 */
export function readStoredAppearanceSyncMode(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): AppearanceSyncMode {
  if (!storage) return 'platform';
  try {
    const raw = storage.getItem(APPEARANCE_SYNC_MODE_STORAGE_KEY);
    if (isAppearanceSyncMode(raw)) return raw;
    if (storage.getItem(VISUAL_THEME_STORAGE_KEY)) return 'local';
    return 'platform';
  } catch {
    return 'platform';
  }
}

export function writeStoredAppearanceSyncMode(
  mode: AppearanceSyncMode,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): void {
  if (!storage || !isAppearanceSyncMode(mode)) return;
  try {
    storage.setItem(APPEARANCE_SYNC_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export function resolveRemoteAppearanceForMode(
  serverPrefs: Pick<
    PlayerPreferences,
    'theme' | 'themeStyle' | 'androidTheme' | 'androidThemeStyle'
  >,
  isAndroid: boolean,
  syncMode: Exclude<AppearanceSyncMode, 'local'>
): AppearanceSnapshot {
  const useAndroidSlot = isAndroid && syncMode === 'platform';
  const rawTheme = useAndroidSlot
    ? (serverPrefs.androidTheme ?? serverPrefs.theme)
    : serverPrefs.theme;
  const rawStyle = useAndroidSlot
    ? (serverPrefs.androidThemeStyle ?? serverPrefs.themeStyle)
    : serverPrefs.themeStyle;
  return {
    theme: normalizeVisualTheme(rawTheme),
    themeStyle: normalizeThemeStyle(rawStyle),
  };
}

export function areAppearancesEqual(a: AppearanceSnapshot, b: AppearanceSnapshot): boolean {
  return a.theme === b.theme && JSON.stringify(a.themeStyle) === JSON.stringify(b.themeStyle);
}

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
  autoPlayNextInSeries: boolean;
  autoPlayNextIncludeDecimals: boolean;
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
  favoriteThemes: VisualThemeId[];
  themeStyle: ThemeStyleSettings;
  customSearchLinks: CustomSearchLink[];
  searchLinksLayout: SearchLinkLayoutItem[] | null;
  searchAllLibraries: boolean;
  narratorDiscoveryIncludeHardcover: boolean;
  homeLayout: HomeSectionItem[] | null;
  uiLocale: UiLocalePreference;
  readerSettings: ReaderSettingsValue | null;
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
  autoPlayNextInSeries: true,
  autoPlayNextIncludeDecimals: true,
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
  favoriteThemes: [],
  themeStyle: { ...DEFAULT_THEME_STYLE },
  customSearchLinks: [],
  searchLinksLayout: null,
  searchAllLibraries: false,
  narratorDiscoveryIncludeHardcover: false,
  homeLayout: null,
  uiLocale: 'auto',
  readerSettings: null,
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
    autoPlayNextInSeries:
      raw.autoPlayNextInSeries === undefined
        ? DEFAULT_PREFS.autoPlayNextInSeries
        : Boolean(raw.autoPlayNextInSeries),
    autoPlayNextIncludeDecimals:
      raw.autoPlayNextIncludeDecimals === undefined
        ? DEFAULT_PREFS.autoPlayNextIncludeDecimals
        : Boolean(raw.autoPlayNextIncludeDecimals),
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
    favoriteThemes:
      raw.favoriteThemes !== undefined
        ? normalizeFavoriteVisualThemes(raw.favoriteThemes)
        : readStoredFavoriteVisualThemes(),
    themeStyle:
      raw.themeStyle !== undefined ? normalizeThemeStyle(raw.themeStyle) : readStoredThemeStyle(),
    customSearchLinks:
      raw.customSearchLinks !== undefined
        ? normalizeCustomSearchLinks(raw.customSearchLinks)
        : readStoredCustomSearchLinks(),
    searchLinksLayout:
      raw.searchLinksLayout !== undefined
        ? normalizeSearchLinksLayout(raw.searchLinksLayout)
        : readStoredSearchLinksLayout(),
    searchAllLibraries: Boolean(raw.searchAllLibraries),
    narratorDiscoveryIncludeHardcover: Boolean(raw.narratorDiscoveryIncludeHardcover),
    uiLocale:
      raw.uiLocale !== undefined ? normalizeUiLocalePreference(raw.uiLocale) : readStoredUiLocale(),
    readerSettings: normalizeReaderSettings(raw.readerSettings),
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
            ...(HOME_ALL_LIBRARIES_SECTION_IDS.has(item.id) && item.allLibraries === true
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
    favoriteThemes: readStoredFavoriteVisualThemes(storage),
    themeStyle: readStoredThemeStyle(storage),
    customSearchLinks: readStoredCustomSearchLinks(),
    searchLinksLayout: readStoredSearchLinksLayout(),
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
 * Merge server-synced preferences into local client state according to the
 * device-local appearance sync mode:
 * - Always preserves device-local sleep timer state.
 * - 'local': preserves local theme and themeStyle.
 * - 'all': uses shared account theme and themeStyle.
 * - 'platform': uses androidTheme/androidThemeStyle on Android (falling back to Web),
 *   and theme/themeStyle on Web.
 * - Always keeps customThemes and favoriteThemes synced across all devices.
 */
export function resolveServerPreferencesForClient(
  serverPrefs: PlayerPreferences,
  localPrefs: Pick<
    StoredPlayerPreferences,
    'sleepTimerKind' | 'sleepTimerMinutes' | 'theme' | 'themeStyle'
  >,
  isAndroid: boolean,
  syncMode: AppearanceSyncMode = 'local'
): StoredPlayerPreferences {
  const appearance: AppearanceSnapshot =
    syncMode === 'local'
      ? { theme: localPrefs.theme, themeStyle: localPrefs.themeStyle }
      : resolveRemoteAppearanceForMode(serverPrefs, isAndroid, syncMode);
  return normalizePreferences({
    ...serverPrefs,
    uiLocale: normalizeUiLocalePreference(serverPrefs.uiLocale),
    readerSettings: normalizeReaderSettings(serverPrefs.readerSettings),
    theme: appearance.theme,
    themeStyle: appearance.themeStyle,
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
 * Strip device-local sleep timer fields and route or omit theme/themeStyle
 * updates according to the device-local appearance sync mode.
 */
export function toNetworkPreferencesPatch(
  patch: PlayerPreferencesPatch,
  isAndroid: boolean,
  syncMode: AppearanceSyncMode = 'local'
): NetworkPreferencesPatch {
  const {
    sleepTimerKind: _localSleepKind,
    sleepTimerMinutes: _localSleepMin,
    theme,
    themeStyle,
    ...rest
  } = patch;
  const networkPatch: NetworkPreferencesPatch = { ...rest };
  if (syncMode !== 'local') {
    const useAndroidSlot = isAndroid && syncMode === 'platform';
    if (theme !== undefined) {
      if (useAndroidSlot) {
        networkPatch.androidTheme = theme;
      } else {
        networkPatch.theme = theme;
      }
    }
    if (themeStyle !== undefined) {
      if (useAndroidSlot) {
        networkPatch.androidThemeStyle = themeStyle;
      } else {
        networkPatch.themeStyle = themeStyle;
      }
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

export function getEffectiveTrackPositionSec(params: {
  audio: Pick<HTMLAudioElement, 'currentTime' | 'readyState' | 'error'> | null | undefined;
  pendingSeekSec: number | null | undefined;
  fallbackCurrentTime: number;
}): number {
  const raw =
    params.pendingSeekSec ??
    (params.audio && params.audio.readyState >= 1 && !params.audio.error
      ? params.audio.currentTime
      : params.fallbackCurrentTime);
  return Number.isFinite(raw) ? Math.max(0, raw) : 0;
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

export function resolvePlaybackActivityPosition(params: {
  book: BookDetail;
  trackIndex: number;
  audio: Pick<HTMLAudioElement, 'currentTime' | 'readyState' | 'error'> | null | undefined;
  pendingSeekSec: number | null | undefined;
  fallbackCurrentTime: number;
}): {
  trackId: string | null;
  positionSec: number;
  overallPositionSec: number;
  chapterTitle: string | null;
} {
  const tracks = params.book.tracks ?? [];
  const tIdx = params.trackIndex;
  const track = tracks[tIdx] ?? null;
  const posSec = getEffectiveTrackPositionSec({
    audio: params.audio,
    pendingSeekSec: params.pendingSeekSec,
    fallbackCurrentTime: params.fallbackCurrentTime,
  });
  let trackOffset = 0;
  for (let i = 0; i < tIdx && i < tracks.length; i++) {
    trackOffset += Math.max(0, tracks[i]?.durationSec ?? 0);
  }
  const overallSec = trackOffset + posSec;
  const chapter = track ? findActiveChapter(params.book, track.id, posSec) : null;
  return {
    trackId: track?.id ?? null,
    positionSec: Math.round(posSec),
    overallPositionSec: Math.round(overallSec),
    chapterTitle: chapter?.title ?? null,
  };
}

export function buildPageHideProgressPayload(params: {
  book: Pick<BookDetail, 'tracks' | 'progress'>;
  trackIndex: number;
  positionSec: number;
  updatedAt?: string;
}): {
  trackId: string | null;
  positionSec: number;
  overallPositionSec?: number;
  isFinished: boolean;
  updatedAt: string;
} {
  const track = params.book.tracks[params.trackIndex];
  const trackId = track?.id ?? null;
  const roundedPos = Number(Math.max(0, params.positionSec).toFixed(2));
  let overallPositionSec: number | undefined;
  if (trackId) {
    const idx = params.book.tracks.findIndex((t) => t.id === trackId);
    if (idx >= 0) {
      let priorDur = 0;
      for (let i = 0; i < idx; i++) {
        priorDur += Math.max(0, params.book.tracks[i]?.durationSec ?? 0);
      }
      overallPositionSec = Number((priorDur + roundedPos).toFixed(2));
    }
  }
  return {
    trackId,
    positionSec: roundedPos,
    ...(overallPositionSec !== undefined ? { overallPositionSec } : {}),
    isFinished: params.book.progress?.isFinished ?? false,
    updatedAt: params.updatedAt ?? new Date().toISOString(),
  };
}
