import { create } from 'zustand';
import { DEFAULT_PREFS } from '../context/player/preferences';
import type {
  PlayerPreferencesContextValue,
  PlayerStateContextValue,
  PlayerTimeContextValue,
} from '../context/player/types';
import { DEFAULT_EQ_BANDS } from '../lib/audio-eq';
import { buildBookTimeline } from '../lib/chapters';

export type PlayerActionsSnapshot = Pick<
  PlayerStateContextValue,
  | 'playBook'
  | 'togglePlay'
  | 'closePlayer'
  | 'updateActiveBookMetadata'
  | 'seek'
  | 'seekOverall'
  | 'nextChapter'
  | 'prevChapter'
  | 'selectTrack'
  | 'subscribeProgress'
>;

export interface PlayerStoreState extends PlayerStateContextValue {
  mounted: boolean;
  _snapshot: PlayerStateContextValue | null;
  _actions: PlayerActionsSnapshot | null;
  _preferences: PlayerPreferencesContextValue | null;
}

export interface PlayerTimeStoreState extends PlayerTimeContextValue {
  mounted: boolean;
  _snapshot: PlayerTimeContextValue | null;
}

const EMPTY_TIMELINE = buildBookTimeline(null);
const noop = () => {};
const noopAsync = async () => {};
const noopUnsub = () => noop;
const noopBookmarkAsync = async () => null;

function createDefaultPlayerSnapshot(): PlayerStateContextValue {
  return {
    book: null,
    isPreviewOnly: false,
    initialBookHydrated: false,
    currentTrack: null,
    currentTrackIndex: 0,
    timeline: EMPTY_TIMELINE,
    isPlaying: false,
    isBuffering: false,
    playbackSource: null,
    playbackError: null,
    clearPlaybackError: noop,
    playbackRate: 1,
    defaultPlaybackRate: 1,
    hasBookRateOverride: false,
    volume: 1,
    volumeBoostDb: 0,
    defaultVolumeBoostDb: 0,
    hasBookBoostOverride: false,
    autoNormalizeEnabled: DEFAULT_PREFS.autoNormalizeEnabled,
    defaultAutoNormalizeEnabled: DEFAULT_PREFS.autoNormalizeEnabled,
    hasBookAutoNormalizeOverride: false,
    drcEnabled: DEFAULT_PREFS.drcEnabled,
    defaultDrcEnabled: DEFAULT_PREFS.drcEnabled,
    hasBookDrcOverride: false,
    autoNormalizeGainDb: 0,
    eqPreset: 'off',
    eqBands: DEFAULT_EQ_BANDS,
    defaultEqPreset: 'off',
    defaultEqBands: DEFAULT_EQ_BANDS,
    hasBookEqOverride: false,
    playbackHistory: [],
    muted: false,
    useChapterTrack: DEFAULT_PREFS.useChapterTrack,
    showChapterSkipButtons: DEFAULT_PREFS.showChapterSkipButtons,
    rewindSec: DEFAULT_PREFS.rewindSec,
    forwardSec: DEFAULT_PREFS.forwardSec,
    longRewindSec: DEFAULT_PREFS.longRewindSec,
    longForwardSec: DEFAULT_PREFS.longForwardSec,
    smartRewindEnabled: DEFAULT_PREFS.smartRewindEnabled,
    smartRewindMaxSec: DEFAULT_PREFS.smartRewindMaxSec,
    autoPlayNextInSeries: DEFAULT_PREFS.autoPlayNextInSeries,
    autoPlayNextIncludeDecimals: DEFAULT_PREFS.autoPlayNextIncludeDecimals,
    shakeToResetSleepTimer: DEFAULT_PREFS.shakeToResetSleepTimer,
    shakeToResetIntensity: DEFAULT_PREFS.shakeToResetIntensity,
    shakeToResetWindowSec: DEFAULT_PREFS.shakeToResetWindowSec,
    sleepTimerResetToneEnabled: DEFAULT_PREFS.sleepTimerResetToneEnabled,
    sleepTimerResetTonePreset: DEFAULT_PREFS.sleepTimerResetTonePreset,
    sleepTimerResetToneLoudness: DEFAULT_PREFS.sleepTimerResetToneLoudness,
    sleepTimerResetToneDuckPercent: DEFAULT_PREFS.sleepTimerResetToneDuckPercent,
    sleepTimerWarningToneEnabled: DEFAULT_PREFS.sleepTimerWarningToneEnabled,
    sleepTimerWarningLeadSec: DEFAULT_PREFS.sleepTimerWarningLeadSec,
    sleepTimerWarningTonePreset: DEFAULT_PREFS.sleepTimerWarningTonePreset,
    sleepTimerWarningToneLoudness: DEFAULT_PREFS.sleepTimerWarningToneLoudness,
    sleepTimerWarningToneDuckPercent: DEFAULT_PREFS.sleepTimerWarningToneDuckPercent,
    sleepTimerFadeOutEnabled: DEFAULT_PREFS.sleepTimerFadeOutEnabled,
    sleepTimerFadeOutSec: DEFAULT_PREFS.sleepTimerFadeOutSec,
    headsetRewindToneEnabled: DEFAULT_PREFS.headsetRewindToneEnabled,
    headsetRewindTonePreset: DEFAULT_PREFS.headsetRewindTonePreset,
    headsetRewindToneLoudness: DEFAULT_PREFS.headsetRewindToneLoudness,
    headsetRewindToneDuckPercent: DEFAULT_PREFS.headsetRewindToneDuckPercent,
    pageTransitionMs: DEFAULT_PREFS.pageTransitionMs,
    theme: DEFAULT_PREFS.theme,
    customThemes: DEFAULT_PREFS.customThemes,
    favoriteThemes: DEFAULT_PREFS.favoriteThemes,
    themeStyle: DEFAULT_PREFS.themeStyle,
    appearanceSyncMode: 'platform',
    remotePreferencesSnapshot: null,
    customSearchLinks: DEFAULT_PREFS.customSearchLinks,
    searchLinksLayout: DEFAULT_PREFS.searchLinksLayout,
    searchAllLibraries: DEFAULT_PREFS.searchAllLibraries,
    narratorDiscoveryIncludeHardcover: DEFAULT_PREFS.narratorDiscoveryIncludeHardcover,
    homeLayout: DEFAULT_PREFS.homeLayout,
    uiLocale: DEFAULT_PREFS.uiLocale,
    readerSettings: DEFAULT_PREFS.readerSettings,
    bookmarks: [],
    bookmarkReturnPosition: null,
    sleepTimer: { kind: 'off' },
    coverVersion: 0,
    acquireTimeUpdatePause: noopUnsub,
    playBook: noopAsync,
    playPreviewBook: noopAsync,
    togglePlay: noopAsync,
    seek: noop,
    seekOverall: noop,
    skip: noop,
    selectTrack: noopAsync,
    selectChapter: noopAsync,
    selectTimelineChapter: noopAsync,
    nextTrack: noopAsync,
    prevTrack: noopAsync,
    nextChapter: noopAsync,
    prevChapter: noopAsync,
    setPlaybackRate: noop,
    setDefaultPlaybackRate: noop,
    resetBookRateToDefault: noop,
    setVolume: noop,
    setVolumeBoostDb: noop,
    setAutoNormalizeEnabled: noop,
    setDefaultAutoNormalizeEnabled: noop,
    resetBookAutoNormalizeToDefault: noop,
    setDrcEnabled: noop,
    setDefaultDrcEnabled: noop,
    resetBookDrcToDefault: noop,
    setDefaultVolumeBoostDb: noop,
    resetBookBoostToDefault: noop,
    setEqPreset: noop,
    setEqBand: noop,
    setDefaultEqPreset: noop,
    setDefaultEqBand: noop,
    resetBookEqToDefault: noop,
    recordPositionHistory: noop,
    refreshPlaybackHistory: noop,
    jumpToHistoryEntry: noopAsync,
    clearPlaybackHistoryForBook: noopAsync,
    toggleMute: noop,
    setUseChapterTrack: noop,
    setRewindSec: noop,
    setForwardSec: noop,
    updatePreferences: noop,
    setAppearanceSyncMode: noop,
    previewTone: noop,
    applyRemotePreferences: noop,
    createBookmark: noopBookmarkAsync,
    updateBookmark: noopBookmarkAsync,
    deleteBookmark: noopAsync,
    jumpToBookmark: noopAsync,
    returnFromBookmark: noopAsync,
    stayAtBookmarkPosition: noopAsync,
    syncBookmarksForBook: noop,
    handleRemoteBookmarksUpdated: noopAsync,
    subscribeBookmarks: noopUnsub,
    setSleepMinutes: noop,
    setSleepDurationSec: noop,
    setSleepEndOfChapter: noop,
    loadStandbyBook: noopAsync,
    closePlayer: noop,
    dismissBooksWithoutSync: noop,
    updateActiveBookMetadata: noop,
    refreshActiveBookMetadata: noopAsync,
    applyRemoteProgress: noop,
    subscribeProgress: noopUnsub,
  };
}

function createInitialPlayerState(): PlayerStoreState {
  return {
    mounted: false,
    _snapshot: null,
    _actions: null,
    _preferences: null,
    ...createDefaultPlayerSnapshot(),
  };
}

function createDefaultPlayerTimeSnapshot(): PlayerTimeContextValue {
  return {
    activeChapter: null,
    activeTimelineChapter: null,
    activeTimelineChapterIndex: -1,
    currentTime: 0,
    duration: 0,
    overallTime: 0,
    overallDuration: 0,
    sleepRemainingSec: null,
  };
}

function createInitialPlayerTimeState(): PlayerTimeStoreState {
  return {
    mounted: false,
    _snapshot: null,
    ...createDefaultPlayerTimeSnapshot(),
  };
}

function extractLiveCallbacks(source: PlayerStateContextValue): Partial<PlayerStateContextValue> {
  const callbacks: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'function') {
      callbacks[key] = value;
    }
  }
  return callbacks as Partial<PlayerStateContextValue>;
}

function createDefaultPreferencesSnapshot(
  prev: PlayerPreferencesContextValue | null
): PlayerPreferencesContextValue | null {
  if (!prev) return null;
  return {
    useChapterTrack: DEFAULT_PREFS.useChapterTrack,
    showChapterSkipButtons: DEFAULT_PREFS.showChapterSkipButtons,
    rewindSec: DEFAULT_PREFS.rewindSec,
    forwardSec: DEFAULT_PREFS.forwardSec,
    longRewindSec: DEFAULT_PREFS.longRewindSec,
    longForwardSec: DEFAULT_PREFS.longForwardSec,
    smartRewindEnabled: DEFAULT_PREFS.smartRewindEnabled,
    smartRewindMaxSec: DEFAULT_PREFS.smartRewindMaxSec,
    autoPlayNextInSeries: DEFAULT_PREFS.autoPlayNextInSeries,
    autoPlayNextIncludeDecimals: DEFAULT_PREFS.autoPlayNextIncludeDecimals,
    shakeToResetSleepTimer: DEFAULT_PREFS.shakeToResetSleepTimer,
    shakeToResetIntensity: DEFAULT_PREFS.shakeToResetIntensity,
    shakeToResetWindowSec: DEFAULT_PREFS.shakeToResetWindowSec,
    sleepTimerResetToneEnabled: DEFAULT_PREFS.sleepTimerResetToneEnabled,
    sleepTimerResetTonePreset: DEFAULT_PREFS.sleepTimerResetTonePreset,
    sleepTimerResetToneLoudness: DEFAULT_PREFS.sleepTimerResetToneLoudness,
    sleepTimerResetToneDuckPercent: DEFAULT_PREFS.sleepTimerResetToneDuckPercent,
    sleepTimerWarningToneEnabled: DEFAULT_PREFS.sleepTimerWarningToneEnabled,
    sleepTimerWarningLeadSec: DEFAULT_PREFS.sleepTimerWarningLeadSec,
    sleepTimerWarningTonePreset: DEFAULT_PREFS.sleepTimerWarningTonePreset,
    sleepTimerWarningToneLoudness: DEFAULT_PREFS.sleepTimerWarningToneLoudness,
    sleepTimerWarningToneDuckPercent: DEFAULT_PREFS.sleepTimerWarningToneDuckPercent,
    sleepTimerFadeOutEnabled: DEFAULT_PREFS.sleepTimerFadeOutEnabled,
    sleepTimerFadeOutSec: DEFAULT_PREFS.sleepTimerFadeOutSec,
    headsetRewindToneEnabled: DEFAULT_PREFS.headsetRewindToneEnabled,
    headsetRewindTonePreset: DEFAULT_PREFS.headsetRewindTonePreset,
    headsetRewindToneLoudness: DEFAULT_PREFS.headsetRewindToneLoudness,
    headsetRewindToneDuckPercent: DEFAULT_PREFS.headsetRewindToneDuckPercent,
    pageTransitionMs: DEFAULT_PREFS.pageTransitionMs,
    theme: DEFAULT_PREFS.theme,
    customThemes: DEFAULT_PREFS.customThemes,
    favoriteThemes: DEFAULT_PREFS.favoriteThemes,
    themeStyle: DEFAULT_PREFS.themeStyle,
    appearanceSyncMode: 'platform',
    remotePreferencesSnapshot: null,
    customSearchLinks: DEFAULT_PREFS.customSearchLinks,
    searchLinksLayout: DEFAULT_PREFS.searchLinksLayout,
    searchAllLibraries: DEFAULT_PREFS.searchAllLibraries,
    narratorDiscoveryIncludeHardcover: DEFAULT_PREFS.narratorDiscoveryIncludeHardcover,
    homeLayout: DEFAULT_PREFS.homeLayout,
    uiLocale: DEFAULT_PREFS.uiLocale,
    readerSettings: DEFAULT_PREFS.readerSettings,
    setUseChapterTrack: prev.setUseChapterTrack,
    setRewindSec: prev.setRewindSec,
    setForwardSec: prev.setForwardSec,
    updatePreferences: prev.updatePreferences,
    setAppearanceSyncMode: prev.setAppearanceSyncMode,
    applyRemotePreferences: prev.applyRemotePreferences,
  };
}

export const usePlayerStore = create<PlayerStoreState>()(() => createInitialPlayerState());
export const usePlayerTimeStore = create<PlayerTimeStoreState>()(() =>
  createInitialPlayerTimeState()
);

let activePlayerOwner: symbol | null = null;

export function claimPlayerStoreOwner(ownerToken: symbol): void {
  activePlayerOwner = ownerToken;
}

export function syncPlayerStoreSnapshot(
  stateValue: PlayerStateContextValue,
  actionsValue: PlayerActionsSnapshot,
  preferencesValue: PlayerPreferencesContextValue,
  ownerToken?: symbol
): void {
  if (ownerToken) {
    if (activePlayerOwner !== null && activePlayerOwner !== ownerToken) {
      return;
    }
    activePlayerOwner = ownerToken;
  }
  usePlayerStore.setState({
    ...stateValue,
    mounted: true,
    _snapshot: stateValue,
    _actions: actionsValue,
    _preferences: preferencesValue,
  });
}

export function syncPlayerTimeStoreSnapshot(
  timeValue: PlayerTimeContextValue,
  ownerToken?: symbol
): void {
  if (ownerToken) {
    if (activePlayerOwner !== null && activePlayerOwner !== ownerToken) {
      return;
    }
    activePlayerOwner = ownerToken;
  }
  usePlayerTimeStore.setState({
    ...timeValue,
    mounted: true,
    _snapshot: timeValue,
  });
}

export function resetPlayerStores(options?: {
  preserveMounted?: boolean;
  ownerToken?: symbol;
}): void {
  if (
    options?.ownerToken &&
    activePlayerOwner !== null &&
    activePlayerOwner !== options.ownerToken
  ) {
    return;
  }
  if (options?.preserveMounted && usePlayerStore.getState().mounted) {
    usePlayerStore.setState((state) => {
      const defaultSnapshot = createDefaultPlayerSnapshot();
      const liveCallbacks = extractLiveCallbacks(state._snapshot ?? state);
      const nextSnapshot: PlayerStateContextValue = {
        ...defaultSnapshot,
        ...liveCallbacks,
      };
      const nextPreferences = createDefaultPreferencesSnapshot(state._preferences);
      return {
        ...nextSnapshot,
        mounted: true,
        _snapshot: state._snapshot ? nextSnapshot : null,
        _actions: state._actions,
        _preferences: nextPreferences,
      };
    });
    usePlayerTimeStore.setState((state) => {
      const defaultTime = createDefaultPlayerTimeSnapshot();
      return {
        ...defaultTime,
        mounted: state.mounted,
        _snapshot: state._snapshot ? defaultTime : null,
      };
    });
    return;
  }
  activePlayerOwner = null;
  usePlayerStore.setState(createInitialPlayerState(), true);
  usePlayerTimeStore.setState(createInitialPlayerTimeState(), true);
}
