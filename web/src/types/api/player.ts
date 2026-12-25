export interface Progress {
  bookId: string;
  trackId: string | null;
  positionSec: number;
  overallPositionSec?: number;
  isFinished: boolean;
  finishedAt: string | null;
  playbackRate?: number | null;
  volumeBoostDb?: number | null;
  autoNormalizeEnabled?: boolean | null;
  drcEnabled?: boolean | null;
  eqPreset?: EqPreset | null;
  eqBands?: number[] | null;
  clientUpdatedAt: string;
  serverUpdatedAt: string;
}

export type PlaybackPositionHistoryReason =
  | 'seek'
  | 'chapter'
  | 'skip'
  | 'pause'
  | 'pause_noisy'
  | 'pause_audio_focus'
  | 'pause_media_button'
  | 'pause_sleep_timer'
  | 'pause_remote'
  | 'pause_keyboard'
  | 'resume'
  | 'resume_media_button'
  | 'resume_audio_focus'
  | 'resume_remote'
  | 'resume_keyboard'
  | 'sleep_timer_shake_reset'
  | 'sleep_timer_warning'
  | 'history_jump'
  | 'remote_sync';

export interface PlaybackPositionHistoryEntry {
  id: string;
  bookId: string;
  trackId: string | null;
  positionSec: number;
  chapterTitle: string | null;
  reason: PlaybackPositionHistoryReason;
  createdAt: string;
}

export type EqPreset = 'off' | 'vocal_clarity' | 'reduce_bass' | 'treble_boost' | 'warm' | 'custom';

export interface Track {
  id: string;
  bookId: string;
  filename: string;
  relativePath: string;
  fullPath: string;
  title: string | null;
  trackIndex: number;
  discNumber: number | null;
  trackNumber: number | null;
  durationSec: number;
  sizeBytes: number;
  mimeType: string;
  codec: string | null;
  bitrate: number | null;
  sampleRate?: number | null;
  channels?: number | null;
  fingerprint?: string;
  streamUrl: string;
  downloadUrl: string;
}

export interface DownloadCheckTrack {
  id: string;
  fingerprint: string;
  sizeBytes: number;
  durationSec: number;
}

export interface DownloadCheckItem {
  status: 'ok' | 'missing';
  updatedAt: string | null;
  coverUrl: string | null;
  title: string | null;
  author: string | null;
  durationSec: number;
  tracks: DownloadCheckTrack[];
}

export interface DownloadCheckResponse {
  items: Record<string, DownloadCheckItem>;
}

export type LibraryFileType = 'audio' | 'image' | 'metadata' | 'document' | 'unknown';

export interface LibraryFile {
  filename: string;
  relativePath: string;
  fullPath?: string;
  sizeBytes: number;
  fileType: LibraryFileType;
  downloadUrl: string;
}

export interface LibraryDirectoryEntry {
  name: string;
  relativePath: string;
  fullPath: string;
  kind: 'directory' | 'file';
  sizeBytes: number | null;
  fileType: LibraryFileType | null;
}

export interface LibraryParentDirectory {
  name: string;
  relativePath: string;
  fullPath: string;
  entries: LibraryDirectoryEntry[];
}

export interface Chapter {
  id: string;
  bookId: string;
  trackId: string;
  chapterIndex: number;
  title: string;
  startSec: number;
  endSec: number;
}

export interface Bookmark {
  id: string;
  bookId: string;
  trackId: string | null;
  positionSec: number;
  timeSec: number;
  title: string;
  createdAt: string;
  updatedAt: string;
}

import type { ThemeStyleOverride, ThemeStyleSettings } from '../../lib/theme-style';
import type { CustomVisualTheme, SavedCustomVisualTheme, VisualThemeId } from '../../lib/themes';

export type {
  CustomVisualTheme,
  SavedCustomVisualTheme,
  ThemeStyleOverride,
  ThemeStyleSettings,
  VisualThemeId,
};
export type SleepTimerKind = 'off' | 'minutes' | 'end_of_chapter';
export type ShakeIntensity = number;
export type TonePreset =
  | 'soft_chime'
  | 'warm_bell'
  | 'gentle_pulse'
  | 'crystal_harp'
  | 'wood_marimba'
  | 'music_box'
  | 'deep_gong'
  | 'soft_triple';
export type SingleTonePreset =
  | 'soft_ping'
  | 'warm_bell'
  | 'wood_tap'
  | 'crisp_blip'
  | 'gentle_pulse'
  | 'crystal_tick'
  | 'music_box'
  | 'deep_bowl';

export interface CustomSearchLink {
  id: string;
  label: string;
  urlTemplate: string;
}

export interface SearchLinkLayoutItem {
  id: string;
  enabled: boolean;
}

export interface HomeSectionItem {
  id: string;
  visible: boolean;
  allLibraries?: boolean;
}

export interface PlayerPreferences {
  useChapterTrack: boolean;
  showChapterSkipButtons: boolean;
  rewindSec: number;
  forwardSec: number;
  longRewindSec?: number;
  longForwardSec?: number;
  smartRewindEnabled: boolean;
  smartRewindMaxSec: number;
  autoPlayNextInSeries?: boolean;
  autoPlayNextIncludeDecimals?: boolean;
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
  customThemes?: SavedCustomVisualTheme[];
  favoriteThemes?: VisualThemeId[];
  themeStyle?: ThemeStyleSettings;
  androidTheme?: VisualThemeId | null;
  androidThemeStyle?: ThemeStyleSettings | null;
  eqPreset?: EqPreset;
  eqBands?: number[];
  defaultPlaybackRate?: number;
  defaultVolumeBoostDb?: number;
  autoNormalizeEnabled?: boolean;
  drcEnabled?: boolean;
  customSearchLinks?: CustomSearchLink[];
  searchLinksLayout?: SearchLinkLayoutItem[] | null;
  searchAllLibraries?: boolean;
  dailyGoalMinutes?: number;
  annualBooksGoal?: number;
  homeLayout?: HomeSectionItem[] | null;
  updatedAt: string | null;
}
