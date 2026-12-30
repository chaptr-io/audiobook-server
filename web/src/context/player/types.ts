import type { UiLocalePreference } from '../../i18n';
import type { EqBands, EqPresetId } from '../../lib/audio-eq';
import type { BookmarkReturnPosition } from '../../lib/bookmark-return';
import type { BookTimeline, TimelineChapter } from '../../lib/chapters';
import type { PlayerPreferencesPatch } from '../../lib/player-preferences';
import type { ReaderSettingsValue } from '../../lib/reader-settings';
import type { SleepTimerMode } from '../../lib/player-time-gate';
import type { ThemeStyleSettings } from '../../lib/theme-style';
import type { SavedCustomVisualTheme, VisualThemeId } from '../../lib/themes';
import type { AnyTonePreset, ToneEvent } from '../../lib/tones-config';
import type {
  BookDetail,
  Bookmark,
  Chapter,
  CustomSearchLink,
  HomeSectionItem,
  PlaybackPositionHistoryEntry,
  PlaybackPositionHistoryReason,
  PlayerPreferences,
  Progress,
  SearchLinkLayoutItem,
  ShakeIntensity,
  SingleTonePreset,
  TonePreset,
  Track,
} from '../../types/api';
import type { AppearanceSyncMode } from './preferences';

export interface PlayBookOptions {
  trackId?: string;
  positionSec?: number;
  autoplay?: boolean;
  versionId?: string;
}

export type PlaybackSource = 'local' | 'stream' | null;

export interface PlayerStateContextValue {
  book: BookDetail | null;
  isPreviewOnly: boolean;
  initialBookHydrated: boolean;
  currentTrack: Track | null;
  currentTrackIndex: number;
  timeline: BookTimeline;
  isPlaying: boolean;
  isBuffering: boolean;
  playbackSource: PlaybackSource;
  playbackError: string | null;
  clearPlaybackError: () => void;
  playbackRate: number;
  defaultPlaybackRate: number;
  hasBookRateOverride: boolean;
  volume: number;
  volumeBoostDb: number;
  defaultVolumeBoostDb: number;
  hasBookBoostOverride: boolean;
  autoNormalizeEnabled: boolean;
  defaultAutoNormalizeEnabled: boolean;
  hasBookAutoNormalizeOverride: boolean;
  drcEnabled: boolean;
  defaultDrcEnabled: boolean;
  hasBookDrcOverride: boolean;
  autoNormalizeGainDb: number;
  eqPreset: EqPresetId;
  eqBands: EqBands;
  defaultEqPreset: EqPresetId;
  defaultEqBands: EqBands;
  hasBookEqOverride: boolean;
  playbackHistory: PlaybackPositionHistoryEntry[];
  muted: boolean;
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
  appearanceSyncMode: AppearanceSyncMode;
  remotePreferencesSnapshot: PlayerPreferences | null;
  customSearchLinks: CustomSearchLink[];
  searchLinksLayout: SearchLinkLayoutItem[] | null;
  searchAllLibraries: boolean;
  narratorDiscoveryIncludeHardcover: boolean;
  homeLayout: HomeSectionItem[] | null;
  uiLocale: UiLocalePreference;
  readerSettings: ReaderSettingsValue | null;
  bookmarks: Bookmark[];
  bookmarkReturnPosition: BookmarkReturnPosition | null;
  sleepTimer: SleepTimerMode;
  coverVersion: number;
  acquireTimeUpdatePause: () => () => void;
  playBook: (bookId: string, options?: PlayBookOptions) => Promise<void>;
  playPreviewBook: (book: BookDetail, options?: { autoplay?: boolean }) => Promise<void>;
  togglePlay: () => Promise<void>;
  seek: (seconds: number) => void;
  seekOverall: (overallSeconds: number) => void;
  skip: (deltaSeconds: number) => void;
  selectTrack: (trackIndex: number, startSec?: number, autoplay?: boolean) => Promise<void>;
  selectChapter: (chapter: Chapter) => Promise<void>;
  selectTimelineChapter: (chapter: TimelineChapter, autoplay?: boolean) => Promise<void>;
  nextTrack: () => Promise<void>;
  prevTrack: () => Promise<void>;
  nextChapter: () => Promise<void>;
  prevChapter: () => Promise<void>;
  setPlaybackRate: (rate: number) => void;
  setDefaultPlaybackRate: (rate: number) => void;
  resetBookRateToDefault: () => void;
  setVolume: (vol: number) => void;
  setVolumeBoostDb: (db: number) => void;
  setAutoNormalizeEnabled: (enabled: boolean) => void;
  setDefaultAutoNormalizeEnabled: (enabled: boolean) => void;
  resetBookAutoNormalizeToDefault: () => void;
  setDrcEnabled: (enabled: boolean) => void;
  setDefaultDrcEnabled: (enabled: boolean) => void;
  resetBookDrcToDefault: () => void;
  setDefaultVolumeBoostDb: (db: number) => void;
  resetBookBoostToDefault: () => void;
  setEqPreset: (preset: EqPresetId) => void;
  setEqBand: (index: number, db: number) => void;
  setDefaultEqPreset: (preset: EqPresetId) => void;
  setDefaultEqBand: (index: number, db: number) => void;
  resetBookEqToDefault: () => void;
  recordPositionHistory: (reason: PlaybackPositionHistoryReason) => void;
  refreshPlaybackHistory: () => void;
  jumpToHistoryEntry: (entry: PlaybackPositionHistoryEntry) => Promise<void>;
  clearPlaybackHistoryForBook: () => Promise<void>;
  toggleMute: () => void;
  setUseChapterTrack: (enabled: boolean) => void;
  setRewindSec: (seconds: number) => void;
  setForwardSec: (seconds: number) => void;
  updatePreferences: (patch: PlayerPreferencesPatch) => void;
  setAppearanceSyncMode: (mode: AppearanceSyncMode, strategy?: 'pull' | 'push') => void;
  previewTone: (
    event: ToneEvent,
    preset: AnyTonePreset,
    loudnessPercent: number,
    duckPercent: number
  ) => void;
  applyRemotePreferences: (remote: PlayerPreferences) => void;
  createBookmark: (title?: string) => Promise<Bookmark | null>;
  updateBookmark: (
    bookmarkId: string,
    title: string,
    options?: { bookId?: string; bookmarks?: Bookmark[] }
  ) => Promise<Bookmark | null>;
  deleteBookmark: (
    bookmarkId: string,
    options?: { bookId?: string; bookmarks?: Bookmark[] }
  ) => Promise<void>;
  jumpToBookmark: (bookmark: Bookmark, autoplay?: boolean) => Promise<void>;
  returnFromBookmark: () => Promise<void>;
  stayAtBookmarkPosition: () => Promise<void>;
  syncBookmarksForBook: (bookId: string, items: Bookmark[]) => void;
  handleRemoteBookmarksUpdated: (bookId: string) => Promise<void>;
  subscribeBookmarks: (listener: (bookId: string, items: Bookmark[]) => void) => () => void;
  setSleepMinutes: (minutes: number | null) => void;
  setSleepDurationSec: (seconds: number | null) => void;
  setSleepEndOfChapter: () => void;
  loadStandbyBook: (bookId: string) => Promise<void>;
  closePlayer: (options?: { silent?: boolean; persistClosed?: boolean }) => void;
  dismissBooksWithoutSync: (bookIds: Iterable<string>) => void;
  updateActiveBookMetadata: (
    updated: Partial<BookDetail>,
    bumpCover?: boolean,
    options?: { includeChapters?: boolean }
  ) => void;
  refreshActiveBookMetadata: (
    targetBookId?: string | null,
    forceCoverBump?: boolean
  ) => Promise<void>;
  applyRemoteProgress: (remote: Progress) => void;
  subscribeProgress: (listener: (progress: Progress) => void) => () => void;
}

export interface PlayerTimeContextValue {
  activeChapter: Chapter | null;
  activeTimelineChapter: TimelineChapter | null;
  activeTimelineChapterIndex: number;
  currentTime: number;
  duration: number;
  overallTime: number;
  overallDuration: number;
  sleepRemainingSec: number | null;
}

export type PlayerPreferencesContextValue = Pick<
  PlayerStateContextValue,
  | 'useChapterTrack'
  | 'showChapterSkipButtons'
  | 'rewindSec'
  | 'forwardSec'
  | 'longRewindSec'
  | 'longForwardSec'
  | 'smartRewindEnabled'
  | 'smartRewindMaxSec'
  | 'autoPlayNextInSeries'
  | 'autoPlayNextIncludeDecimals'
  | 'shakeToResetSleepTimer'
  | 'shakeToResetIntensity'
  | 'shakeToResetWindowSec'
  | 'sleepTimerResetToneEnabled'
  | 'sleepTimerResetTonePreset'
  | 'sleepTimerResetToneLoudness'
  | 'sleepTimerResetToneDuckPercent'
  | 'sleepTimerWarningToneEnabled'
  | 'sleepTimerWarningLeadSec'
  | 'sleepTimerWarningTonePreset'
  | 'sleepTimerWarningToneLoudness'
  | 'sleepTimerWarningToneDuckPercent'
  | 'sleepTimerFadeOutEnabled'
  | 'sleepTimerFadeOutSec'
  | 'headsetRewindToneEnabled'
  | 'headsetRewindTonePreset'
  | 'headsetRewindToneLoudness'
  | 'headsetRewindToneDuckPercent'
  | 'pageTransitionMs'
  | 'theme'
  | 'customThemes'
  | 'favoriteThemes'
  | 'themeStyle'
  | 'appearanceSyncMode'
  | 'remotePreferencesSnapshot'
  | 'customSearchLinks'
  | 'searchLinksLayout'
  | 'searchAllLibraries'
  | 'narratorDiscoveryIncludeHardcover'
  | 'homeLayout'
  | 'uiLocale'
  | 'readerSettings'
  | 'setUseChapterTrack'
  | 'setRewindSec'
  | 'setForwardSec'
  | 'updatePreferences'
  | 'setAppearanceSyncMode'
  | 'applyRemotePreferences'
>;
