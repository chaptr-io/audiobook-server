import type { UiLocalePreference } from '../i18n';
import type {
  CustomSearchLink,
  HomeSectionItem,
  SearchLinkLayoutItem,
  ShakeIntensity,
  SingleTonePreset,
  SleepTimerKind,
  TonePreset,
} from '../types/api';
import type { ReaderSettingsValue } from './reader-settings';
import type { ThemeStyleOverride } from './theme-style';
import type { SavedCustomVisualTheme, VisualThemeId } from './themes';

export interface ActiveListeningSession {
  id: string;
  bookId: string;
  startedAtIso: string;
  startPositionSec: number;
  accumulatedSec: number;
  playingSinceMs: number | null;
  lastActivityMs: number;
  lastFlushedSec: number;
}

export const SESSION_COALESCE_MS = 5 * 60 * 1000; // Coalesce pauses < 5 min on same book
export const MIN_SESSION_PERSIST_SEC = 5; // Ignore < 5s accidental clicks
export const MAX_SINGLE_DELTA_SEC = 60; // Guard against OS sleep jumps

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface PlayerPreferencesPatch {
  useChapterTrack?: boolean;
  showChapterSkipButtons?: boolean;
  rewindSec?: number;
  forwardSec?: number;
  longRewindSec?: number;
  longForwardSec?: number;
  smartRewindEnabled?: boolean;
  smartRewindMaxSec?: number;
  autoPlayNextInSeries?: boolean;
  autoPlayNextIncludeDecimals?: boolean;
  defaultPlaybackRate?: number;
  defaultVolumeBoostDb?: number;
  autoNormalizeEnabled?: boolean;
  drcEnabled?: boolean;
  sleepTimerKind?: SleepTimerKind;
  sleepTimerMinutes?: number | null;
  shakeToResetSleepTimer?: boolean;
  shakeToResetIntensity?: ShakeIntensity;
  shakeToResetWindowSec?: number;
  sleepTimerResetToneEnabled?: boolean;
  sleepTimerResetTonePreset?: TonePreset;
  sleepTimerResetToneLoudness?: number | null;
  sleepTimerResetToneDuckPercent?: number;
  sleepTimerWarningToneEnabled?: boolean;
  sleepTimerWarningLeadSec?: number;
  sleepTimerWarningTonePreset?: TonePreset;
  sleepTimerWarningToneLoudness?: number | null;
  sleepTimerWarningToneDuckPercent?: number;
  sleepTimerFadeOutEnabled?: boolean;
  sleepTimerFadeOutSec?: number;
  headsetRewindToneEnabled?: boolean;
  headsetRewindTonePreset?: SingleTonePreset;
  headsetRewindToneLoudness?: number | null;
  headsetRewindToneDuckPercent?: number;
  pageTransitionMs?: number;
  theme?: VisualThemeId;
  customThemes?: SavedCustomVisualTheme[];
  favoriteThemes?: VisualThemeId[];
  themeStyle?: ThemeStyleOverride;
  customSearchLinks?: CustomSearchLink[];
  searchLinksLayout?: SearchLinkLayoutItem[] | null;
  searchAllLibraries?: boolean;
  narratorDiscoveryIncludeHardcover?: boolean;
  homeLayout?: HomeSectionItem[] | null;
  uiLocale?: UiLocalePreference;
  readerSettings?: ReaderSettingsValue | null;
}
