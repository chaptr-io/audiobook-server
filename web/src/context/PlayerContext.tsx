import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { PlaybackActivityPauseReason } from '../lib/api/activity';
import {
  DEFAULT_EQ_BANDS,
  type EqBands,
  type EqPresetId,
  normalizeEqBands,
  normalizeEqPreset,
} from '../lib/audio-eq';
import { type BookTimeline, buildBookTimeline, findActiveTimelineChapter } from '../lib/chapters';
import { computeOverallPosition, findActiveChapter } from '../lib/format';
import { getNativeBridge, isNativeAndroid } from '../lib/native-bridge';
import {
  type BufferingDelayController,
  createBufferingDelayController,
} from '../lib/player-buffering';
import { readPlayerClosed } from '../lib/player-closed';
import type { ActiveListeningSession, PlayerPreferencesPatch } from '../lib/player-preferences';
import { type CachedPlayerStandby, readCachedPlayerStandby } from '../lib/player-standby-cache';
import {
  createTimeUpdateGate,
  type SleepTimerMode,
  type TimeUpdateGate,
} from '../lib/player-time-gate';
import { createMemoizedLoader } from '../lib/route-preload';
import { WebStreamRecoveryManager } from '../lib/stream-recovery';
import { type AnyTonePreset, playToneLazy, type ToneEvent } from '../lib/tones-config';
import { clampVolumeBoostDb, MAX_VOLUME_BOOST_DB, MIN_VOLUME_BOOST_DB } from '../lib/volume-boost';
import {
  claimPlayerStoreOwner,
  type PlayerActionsSnapshot,
  type PlayerStoreState,
  type PlayerTimeStoreState,
  resetPlayerStores,
  syncPlayerStoreSnapshot,
  syncPlayerTimeStoreSnapshot,
  usePlayerStore,
  usePlayerTimeStore,
} from '../stores/player-store';
import type {
  BookDetail,
  Bookmark,
  PlaybackPositionHistoryEntry,
  PlaybackPositionHistoryReason,
  Progress,
} from '../types/api';
import {
  getEffectiveTrackPositionSec,
  RATE_STORAGE_KEY,
  readStoredNumber,
  resolveActivePositionSec,
  type StoredPlayerPreferences,
  VOL_STORAGE_KEY,
  VOLUME_BOOST_STORAGE_KEY,
} from './player/preferences';
import type {
  PlaybackSource,
  PlayerPreferencesContextValue,
  PlayerStateContextValue,
  PlayerTimeContextValue,
} from './player/types';
import { useAudioElementEvents } from './player/useAudioElementEvents';
import { useAudioSettings } from './player/useAudioSettings';
import { useAudioTrackLoader } from './player/useAudioTrackLoader';
import { useBookLifecycle } from './player/useBookLifecycle';
import { useBookmarks } from './player/useBookmarks';
import { useListeningSession } from './player/useListeningSession';
import { useMediaSessionAndHotkeys } from './player/useMediaSessionAndHotkeys';
import { useNativeAndroidSync } from './player/useNativeAndroidSync';
import { usePlaybackActivityAndAutoplay } from './player/usePlaybackActivityAndAutoplay';
import { usePlaybackHistory } from './player/usePlaybackHistory';
import { usePlaybackTransport } from './player/usePlaybackTransport';
import { usePlayerPreferences as usePlayerPreferencesState } from './player/usePlayerPreferences';
import { useProgressSync } from './player/useProgressSync';
import { useSleepTimer } from './player/useSleepTimer';
import { useStandbyBook } from './player/useStandbyBook';

const loadOfflineDb = createMemoizedLoader(() => import('../lib/offline-db'), 0);
const loadWebDownloads = createMemoizedLoader(() => import('../lib/web-downloads'), 0);

export type { PlayerPreferencesPatch, SleepTimerMode };

export {
  getEffectiveTrackPositionSec,
  type PlaybackSource,
  type PlayerPreferencesContextValue,
  type PlayerStateContextValue,
  type PlayerTimeContextValue,
  resolveActivePositionSec,
  usePlayerStore,
  usePlayerTimeStore,
};

const EMPTY_BOOKMARKS: Bookmark[] = [];

function readStoredEqPreset(): EqPresetId {
  try {
    return normalizeEqPreset(localStorage.getItem('audiobook_eq_preset'));
  } catch {
    return 'off';
  }
}

function readStoredEqBands(): EqBands {
  try {
    const raw = localStorage.getItem('audiobook_eq_bands');
    return raw ? normalizeEqBands(JSON.parse(raw)) : [...DEFAULT_EQ_BANDS];
  } catch {
    return [...DEFAULT_EQ_BANDS];
  }
}

interface PlayerPresenceSnapshots {
  state: PlayerStateContextValue;
  actions: PlayerActionsSnapshot;
  preferences: PlayerPreferencesContextValue;
  time: PlayerTimeContextValue;
  storeState: PlayerStoreState;
  timeStoreState: PlayerTimeStoreState;
}

const PlayerPresenceContext = createContext<RefObject<PlayerPresenceSnapshots> | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const ownerTokenRef = useRef<symbol | null>(null);
  if (!ownerTokenRef.current) {
    ownerTokenRef.current = Symbol('PlayerProvider');
  }
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUnlockedRef = useRef(false);
  if (!audioRef.current && typeof Audio !== 'undefined') {
    const el = new Audio();
    el.preload = 'metadata';
    audioRef.current = el;
  }

  const initialUserClosedRef = useRef<boolean | null>(null);
  if (initialUserClosedRef.current === null) {
    initialUserClosedRef.current = readPlayerClosed();
  }
  const initialStandbyRef = useRef<CachedPlayerStandby | null | undefined>(undefined);
  if (initialStandbyRef.current === undefined) {
    initialStandbyRef.current = initialUserClosedRef.current ? null : readCachedPlayerStandby();
  }
  const initialStandby = initialStandbyRef.current;

  const [book, setBook] = useState<BookDetail | null>(() => initialStandby?.book ?? null);
  const [initialBookHydrated, setInitialBookHydrated] = useState(false);
  const [currentTrackIndex, setCurrentTrackIndex] = useState(() => initialStandby?.trackIndex ?? 0);
  const [currentTime, setCurrentTime] = useState(() => initialStandby?.currentTime ?? 0);
  const [duration, setDuration] = useState(() => initialStandby?.duration ?? 0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playbackSource, setPlaybackSource] = useState<PlaybackSource>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const clearPlaybackError = useCallback(() => setPlaybackError(null), []);
  const [defaultPlaybackRate, setDefaultPlaybackRateState] = useState(() =>
    readStoredNumber(RATE_STORAGE_KEY, 1, 0.5, 3)
  );
  const [playbackRate, setPlaybackRateState] = useState(() =>
    readStoredNumber(RATE_STORAGE_KEY, 1, 0.5, 3)
  );
  const [hasBookRateOverride, setHasBookRateOverride] = useState(false);
  const hasBookRateOverrideRef = useRef(false);
  hasBookRateOverrideRef.current = hasBookRateOverride;
  const [volume, setVolumeState] = useState(() => readStoredNumber(VOL_STORAGE_KEY, 1, 0, 1));
  const [defaultVolumeBoostDb, setDefaultVolumeBoostDbState] = useState(() =>
    clampVolumeBoostDb(
      readStoredNumber(VOLUME_BOOST_STORAGE_KEY, 0, MIN_VOLUME_BOOST_DB, MAX_VOLUME_BOOST_DB)
    )
  );
  const [volumeBoostDb, setVolumeBoostDbState] = useState(() =>
    clampVolumeBoostDb(
      readStoredNumber(VOLUME_BOOST_STORAGE_KEY, 0, MIN_VOLUME_BOOST_DB, MAX_VOLUME_BOOST_DB)
    )
  );
  const [hasBookBoostOverride, setHasBookBoostOverride] = useState(false);
  const hasBookBoostOverrideRef = useRef(false);
  hasBookBoostOverrideRef.current = hasBookBoostOverride;
  const [defaultEqPreset, setDefaultEqPresetState] = useState<EqPresetId>(readStoredEqPreset);
  const [defaultEqBands, setDefaultEqBandsState] = useState<EqBands>(readStoredEqBands);
  const [eqPreset, setEqPresetState] = useState<EqPresetId>(readStoredEqPreset);
  const [eqBands, setEqBandsState] = useState<EqBands>(readStoredEqBands);
  const [hasBookEqOverride, setHasBookEqOverride] = useState(false);
  const hasBookEqOverrideRef = useRef(false);
  hasBookEqOverrideRef.current = hasBookEqOverride;
  const applyActiveEqRef = useRef<(preset: EqPresetId, bands: EqBands) => void>(() => {});
  const eqDiffersFromDefaultRef = useRef<(preset: EqPresetId, bands: EqBands) => boolean>(
    () => false
  );
  const lastNativeEqRef = useRef<{
    bookId: string;
    eqPreset: EqPresetId;
    eqBands: EqBands;
  } | null>(null);
  const lastNativeAudioRef = useRef<{
    bookId: string;
    playbackRate: number;
    volumeBoostDb: number;
    autoNormalizeEnabled: boolean;
    drcEnabled: boolean;
  } | null>(null);
  const defaultPlaybackRateRef = useRef(defaultPlaybackRate);
  defaultPlaybackRateRef.current = defaultPlaybackRate;
  const defaultVolumeBoostDbRef = useRef(defaultVolumeBoostDb);
  defaultVolumeBoostDbRef.current = defaultVolumeBoostDb;
  const [muted, setMuted] = useState(false);
  const ensureWebAudioReadyForGestureRef = useRef<(() => void) | null>(null);
  const recordPositionHistoryRef = useRef<(reason: PlaybackPositionHistoryReason) => void>(
    () => {}
  );
  const suppressNextPlayHistoryRef = useRef(false);
  const suppressNextPauseHistoryRef = useRef(false);
  const pendingPlayReasonRef = useRef<PlaybackPositionHistoryReason | null>(null);
  const pendingPauseReasonRef = useRef<PlaybackActivityPauseReason | null>(null);
  const sleepWarningFiredKeyRef = useRef<string | null>(null);
  const onServerPrefsHydratedRef = useRef<(normalized: StoredPlayerPreferences) => void>(() => {});

  const {
    prefs,
    setPrefsState,
    prefsRef,
    prefsVersionRef,
    appearanceSyncMode,
    appearanceSyncModeRef,
    remotePreferencesSnapshot,
    setRemotePreferencesSnapshot,
    setAppearanceSyncMode,
    hydrateDefaultEqFromServerPrefs,
    updatePreferences,
    setUseChapterTrack,
    setRewindSec,
    setForwardSec,
    applyRemotePreferences,
  } = usePlayerPreferencesState({
    audioRef,
    sleepWarningFiredKeyRef,
    hasBookRateOverrideRef,
    hasBookBoostOverrideRef,
    hasBookEqOverrideRef,
    applyActiveEqRef,
    setDefaultPlaybackRateState,
    setPlaybackRateState,
    setDefaultVolumeBoostDbState,
    setVolumeBoostDbState,
    setDefaultEqPresetState,
    setDefaultEqBandsState,
    setEqPresetState,
    setEqBandsState,
    onServerPrefsHydratedRef,
    activeCoverUrl: book?.coverUrl ?? null,
    activeCoverPalette: book?.coverPalette ?? null,
  });

  const [autoNormalizeEnabled, setAutoNormalizeEnabledState] = useState(
    () => prefs.autoNormalizeEnabled
  );
  const [hasBookAutoNormalizeOverride, setHasBookAutoNormalizeOverride] = useState(false);
  const hasBookAutoNormalizeOverrideRef = useRef(false);
  hasBookAutoNormalizeOverrideRef.current = hasBookAutoNormalizeOverride;
  const autoNormalizeEnabledRef = useRef(autoNormalizeEnabled);
  autoNormalizeEnabledRef.current = autoNormalizeEnabled;
  const [drcEnabled, setDrcEnabledState] = useState(() => prefs.drcEnabled);
  const [hasBookDrcOverride, setHasBookDrcOverride] = useState(false);
  const hasBookDrcOverrideRef = useRef(false);
  hasBookDrcOverrideRef.current = hasBookDrcOverride;
  const drcEnabledRef = useRef(drcEnabled);
  drcEnabledRef.current = drcEnabled;
  const [coverVersion, setCoverVersion] = useState(0);

  // Refs for event handlers to avoid stale closures
  const bookRef = useRef<BookDetail | null>(initialStandby?.book ?? null);
  const trackIndexRef = useRef(initialStandby?.trackIndex ?? 0);
  const currentTimeRef = useRef(initialStandby?.currentTime ?? 0);
  const isPlayingRef = useRef(false);
  const isStandbyBookRef = useRef(Boolean(initialStandby));
  const isCachedStandbyRef = useRef(Boolean(initialStandby));
  const isPreviewOnlyRef = useRef(false);
  const [isPreviewOnly, setIsPreviewOnly] = useState(false);
  const previewNativePausePendingRef = useRef<{ untilMs: number } | null>(null);
  const userClosedRef = useRef(Boolean(initialUserClosedRef.current));
  const nativeHadActiveBookRef = useRef(false);
  const pendingNativeBookRef = useRef<{ bookId: string; untilMs: number } | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const hasUnsyncedLocalChangeRef = useRef(false);
  const finishedBookIdRef = useRef<string | null>(null);
  const suppressInternalPauseRef = useRef(false);
  const initialProgressMs = initialStandby?.book.progress
    ? Date.parse(
        initialStandby.book.progress.clientUpdatedAt || initialStandby.book.progress.serverUpdatedAt
      )
    : Number.NaN;
  const lastLocalProgressMsRef = useRef<number | null>(
    Number.isFinite(initialProgressMs) ? initialProgressMs : null
  );
  const applyRemoteProgressRef = useRef<(remote: Progress) => void>(() => {});
  const sleepTimerExpiredJustNowRef = useRef(false);
  const lastChapterIdRef = useRef<string | null>(null);
  const listenersRef = useRef<Set<(p: Progress) => void>>(new Set());
  const listeningSessionRef = useRef<ActiveListeningSession | null>(null);
  const playbackRateRef = useRef(playbackRate);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const timelineRef = useRef<BookTimeline>(buildBookTimeline(null));
  const lastPausedAtMsRef = useRef<number | null>(null);
  const manualSeekSincePauseRef = useRef(false);
  const activeObjectUrlRef = useRef<string | null>(null);
  const loadedStreamUrlRef = useRef<string | null>(null);
  const audioLoadGenRef = useRef(0);
  const playBookGenRef = useRef(0);
  const metadataRefreshReqIdRef = useRef(0);
  const streamRecoveryRef = useRef(new WebStreamRecoveryManager());
  const recoveryTimerRef = useRef<number | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const scheduleRecoverableFailureRef = useRef<(mediaErrorCode: number | null) => boolean>(
    () => false
  );
  const timeGateRef = useRef<TimeUpdateGate | null>(null);
  if (!timeGateRef.current) {
    timeGateRef.current = createTimeUpdateGate({
      onCommitTime: (t) => setCurrentTime(t),
      onCommitSleepRemaining: (rem) => setSleepRemainingSec(rem),
    });
  }
  const bufferingControllerRef = useRef<BufferingDelayController | null>(null);
  if (!bufferingControllerRef.current) {
    bufferingControllerRef.current = createBufferingDelayController((next) => {
      setIsBuffering(next);
    });
  }
  const acquireTimeUpdatePause = useCallback(() => timeGateRef.current!.acquire(), []);

  bookRef.current = book;
  trackIndexRef.current = currentTrackIndex;
  currentTimeRef.current = timeGateRef.current.getPendingTime() ?? currentTime;
  isPlayingRef.current = isPlaying;
  playbackRateRef.current = playbackRate;
  volumeRef.current = volume;
  mutedRef.current = muted;

  const bookmarkActionsRef = useRef<{
    getCurrentOverallPos: () => number;
    selectTrack: (trackIndex: number, startSec?: number, autoplay?: boolean) => Promise<void>;
    syncProgressNow: (opts?: { requireActiveOrDirty?: boolean }) => Promise<void>;
  }>({
    getCurrentOverallPos: () => 0,
    selectTrack: async () => {},
    syncProgressNow: async () => {},
  });

  const {
    bookmarkReturnPosition,
    bookmarkReturnPositionRef,
    setBookmarkReturnPosition,
    subscribeBookmarks,
    syncBookmarksForBook,
    createBookmark,
    updateBookmark,
    deleteBookmark,
    jumpToBookmark,
    returnFromBookmark,
    stayAtBookmarkPosition,
    handleRemoteBookmarksUpdated,
  } = useBookmarks({
    bookRef,
    setBook,
    audioRef,
    pendingSeekRef,
    trackIndexRef,
    currentTimeRef,
    isPlayingRef,
    isStandbyBookRef,
    isPreviewOnlyRef,
    hasUnsyncedLocalChangeRef,
    lastLocalProgressMsRef,
    loadOfflineDb,
    actionsRef: bookmarkActionsRef,
  });

  const sleepTimerActionsRef = useRef<{
    updatePreferences: (patch: PlayerPreferencesPatch) => void;
    emitPlaybackActivity: (
      event:
        | 'play_started'
        | 'play_paused'
        | 'sleep_timer_set'
        | 'sleep_timer_cancelled'
        | 'sleep_timer_expired'
        | 'sleep_timer_shake_reset'
        | 'sleep_timer_warning',
      extra?: {
        sleepTimerLabel?: string | null;
        remainingSecBeforeReset?: number | null;
        pauseReason?: PlaybackActivityPauseReason | null;
      }
    ) => void;
  }>({
    updatePreferences: () => {},
    emitPlaybackActivity: () => {},
  });

  const {
    sleepTimer,
    setSleepTimer,
    sleepRemainingSec,
    setSleepRemainingSec,
    sleepTimerRef,
    syncSleepTimerFromPrefs,
    setSleepMinutes,
    setSleepDurationSec,
    setSleepEndOfChapter,
  } = useSleepTimer({
    initialPrefs: prefs,
    prefsRef,
    audioRef,
    volumeRef,
    mutedRef,
    isPlayingRef,
    timeGateRef,
    sleepWarningFiredKeyRef,
    sleepTimerExpiredJustNowRef,
    actionsRef: sleepTimerActionsRef,
  });

  onServerPrefsHydratedRef.current = (normalized) => {
    if (!hasBookAutoNormalizeOverrideRef.current) {
      setAutoNormalizeEnabledState(normalized.autoNormalizeEnabled);
    }
    if (!hasBookDrcOverrideRef.current) {
      setDrcEnabledState(normalized.drcEnabled);
    }
    syncSleepTimerFromPrefs(normalized);
  };

  const getCurrentOverallPos = useCallback((): number => {
    const activeBook = bookRef.current;
    if (!activeBook) return 0;
    const posSec = resolveActivePositionSec({
      useNativeBridge: Boolean(getNativeBridge()) && !isPreviewOnlyRef.current,
      isStandbyBook: isStandbyBookRef.current,
      audioCurrentTime: getEffectiveTrackPositionSec({
        audio: audioRef.current,
        pendingSeekSec: pendingSeekRef.current,
        fallbackCurrentTime: currentTimeRef.current,
      }),
      fallbackCurrentTime: currentTimeRef.current,
    });
    return computeOverallPosition(activeBook.tracks, trackIndexRef.current, posSec);
  }, []);

  const { commitListeningDelta, flushListeningSession, ensureListeningSessionRunning } =
    useListeningSession({
      bookRef,
      isPreviewOnlyRef,
      playbackRateRef,
      listeningSessionRef,
      getCurrentOverallPos,
      loadOfflineDb,
    });

  const currentTrack = book?.tracks[currentTrackIndex] ?? book?.tracks[0] ?? null;
  const activeChapter =
    book && currentTrack ? findActiveChapter(book, currentTrack.id, currentTime) : null;
  const timeline = useMemo(
    () => buildBookTimeline(book),
    [book?.id, book?.tracks, book?.chapters, book?.durationSec]
  );
  timelineRef.current = timeline;

  const { chapter: activeTimelineChapter, index: activeTimelineChapterIndex } = useMemo(
    () => findActiveTimelineChapter(timeline, currentTrack?.id, currentTime),
    [timeline, currentTrack?.id, currentTime]
  );

  const overallDuration =
    timeline.tracks.length === 1 && duration > 0 ? duration : timeline.totalDurationSec;
  const overallTime = book
    ? Math.min(
        overallDuration || Infinity,
        computeOverallPosition(book.tracks, currentTrackIndex, currentTime)
      )
    : 0;
  const bookmarks = useMemo(() => book?.bookmarks ?? EMPTY_BOOKMARKS, [book]);

  /**
   * Synchronously unlocks HTMLAudioElement (and any suspended AudioContext) inside a
   * user-gesture handler before async network/IndexedDB awaits expire transient user
   * activation on mobile browsers (Mobile Chrome / Mobile Safari).
   */
  const unlockAudioForGesture = useCallback(() => {
    ensureWebAudioReadyForGestureRef.current?.();
    if (audioUnlockedRef.current) return;
    const audio = audioRef.current;
    if (!audio) return;
    audioUnlockedRef.current = true;
    if (!audio.paused) return;
    try {
      const hadSrc = Boolean(audio.currentSrc || audio.getAttribute('src'));
      if (!hadSrc) {
        void Promise.resolve(audio.play()).catch(() => {});
      }
    } catch {
      // Ignore synchronous unlock errors
    }
  }, []);

  const { setUserClosed, persistStandbySnapshot, loadStandbyBook } = useStandbyBook({
    book,
    currentTrackIndex,
    isPlaying,
    bookRef,
    trackIndexRef,
    currentTimeRef,
    userClosedRef,
    isPreviewOnlyRef,
    isStandbyBookRef,
    isCachedStandbyRef,
    hasUnsyncedLocalChangeRef,
    lastLocalProgressMsRef,
    timeGateRef,
    setBook,
    setCurrentTrackIndex,
    setCurrentTime,
    setDuration,
    setInitialBookHydrated,
    syncBookmarksForBook,
    loadOfflineDb,
  });

  const { notifyProgressListeners, subscribeProgress, syncProgressNow } = useProgressSync({
    audioRef,
    bookRef,
    trackIndexRef,
    isPlaying,
    isPlayingRef,
    isStandbyBookRef,
    isPreviewOnlyRef,
    pendingSeekRef,
    hasUnsyncedLocalChangeRef,
    finishedBookIdRef,
    lastLocalProgressMsRef,
    bookmarkReturnPositionRef,
    listenersRef,
    applyRemoteProgressRef,
    prefsRef,
    prefsVersionRef,
    appearanceSyncModeRef,
    onServerPrefsHydratedRef,
    setBook,
    setPrefsState,
    setRemotePreferencesSnapshot,
    hydrateDefaultEqFromServerPrefs,
    commitListeningDelta,
    flushListeningSession,
    persistStandbySnapshot,
    syncBookmarksForBook,
    loadOfflineDb,
  });

  const {
    clearStallTimer,
    armStallWatchdog,
    cancelStreamRecovery,
    revokeActiveObjectUrl,
    loadTrackIntoAudio,
    stopPreviewAudio,
  } = useAudioTrackLoader({
    audioRef,
    bookRef,
    trackIndexRef,
    currentTimeRef,
    playbackRateRef,
    volumeRef,
    mutedRef,
    activeObjectUrlRef,
    loadedStreamUrlRef,
    audioLoadGenRef,
    pendingSeekRef,
    hasUnsyncedLocalChangeRef,
    finishedBookIdRef,
    suppressInternalPauseRef,
    suppressNextPlayHistoryRef,
    suppressNextPauseHistoryRef,
    lastChapterIdRef,
    isPreviewOnlyRef,
    previewNativePausePendingRef,
    bookmarkReturnPositionRef,
    streamRecoveryRef,
    recoveryTimerRef,
    stallTimerRef,
    scheduleRecoverableFailureRef,
    timeGateRef,
    bufferingControllerRef,
    setBook,
    setCurrentTrackIndex,
    setCurrentTime,
    setDuration,
    setIsPlaying,
    setIsBuffering,
    setIsPreviewOnly,
    setPlaybackSource,
    setPlaybackError,
    setBookmarkReturnPosition,
    loadOfflineDb,
  });

  const {
    playBook,
    playPreviewBook,
    activateStandbyBook,
    closePlayer,
    dismissBooksWithoutSync,
    updateActiveBookMetadata,
    refreshActiveBookMetadata,
    applyRemoteProgress,
  } = useBookLifecycle({
    audioRef,
    bookRef,
    trackIndexRef,
    currentTimeRef,
    isPlayingRef,
    prefsRef,
    timeGateRef,
    audioLoadGenRef,
    playBookGenRef,
    isPreviewOnlyRef,
    previewNativePausePendingRef,
    isStandbyBookRef,
    isCachedStandbyRef,
    lastPausedAtMsRef,
    manualSeekSincePauseRef,
    pendingSeekRef,
    hasUnsyncedLocalChangeRef,
    lastLocalProgressMsRef,
    finishedBookIdRef,
    loadedStreamUrlRef,
    metadataRefreshReqIdRef,
    nativeHadActiveBookRef,
    pendingNativeBookRef,
    sleepWarningFiredKeyRef,
    applyRemoteProgressRef,
    recordPositionHistoryRef,
    setBook,
    setCurrentTrackIndex,
    setCurrentTime,
    setDuration,
    setIsPlaying,
    setIsBuffering,
    setIsPreviewOnly,
    setPlaybackError,
    setPlaybackSource,
    setCoverVersion,
    setSleepTimer,
    setSleepRemainingSec,
    setBookmarkReturnPosition,
    setUserClosed,
    loadOfflineDb,
    loadWebDownloads,
    cancelStreamRecovery,
    flushListeningSession,
    loadTrackIntoAudio,
    revokeActiveObjectUrl,
    stopPreviewAudio,
    syncBookmarksForBook,
    syncProgressNow,
    unlockAudioForGesture,
  });

  const {
    togglePlay,
    seek,
    selectTrack,
    seekOverall,
    skip,
    selectChapter,
    selectTimelineChapter,
    nextTrack,
    prevTrack,
    nextChapter,
    prevChapter,
  } = usePlaybackTransport({
    audioRef,
    bookRef,
    trackIndexRef,
    currentTimeRef,
    duration,
    timelineRef,
    prefsRef,
    timeGateRef,
    activeObjectUrlRef,
    audioLoadGenRef,
    isPreviewOnlyRef,
    isStandbyBookRef,
    lastChapterIdRef,
    lastPausedAtMsRef,
    manualSeekSincePauseRef,
    pendingSeekRef,
    hasUnsyncedLocalChangeRef,
    lastLocalProgressMsRef,
    finishedBookIdRef,
    recordPositionHistoryRef,
    bookmarkActionsRef,
    setCurrentTime,
    setCurrentTrackIndex,
    setDuration,
    setIsBuffering,
    setIsPlaying,
    setPlaybackError,
    loadOfflineDb,
    playBook,
    activateStandbyBook,
    cancelStreamRecovery,
    getCurrentOverallPos,
    loadTrackIntoAudio,
    notifyProgressListeners,
    syncBookmarksForBook,
    syncProgressNow,
    unlockAudioForGesture,
  });

  const {
    autoNormalizeGainDb,
    resumeAudioContextIfCreated,
    setPlaybackRate,
    setDefaultPlaybackRate,
    resetBookRateToDefault,
    setVolume,
    toggleMute,
    setAutoNormalizeEnabled,
    setDefaultAutoNormalizeEnabled,
    resetBookAutoNormalizeToDefault,
    setDrcEnabled,
    setDefaultDrcEnabled,
    resetBookDrcToDefault,
    setVolumeBoostDb,
    resetBookBoostToDefault,
    setDefaultVolumeBoostDb,
    setDefaultEqPreset,
    setDefaultEqBand,
    setEqPreset,
    setEqBand,
    resetBookEqToDefault,
  } = useAudioSettings({
    audioRef,
    book,
    bookRef,
    isPlaying,
    prefsRef,
    updatePreferences,
    defaultPlaybackRate,
    setDefaultPlaybackRateState,
    setPlaybackRateState,
    hasBookRateOverride,
    setHasBookRateOverride,
    volume,
    setVolumeState,
    setMuted,
    defaultVolumeBoostDb,
    setDefaultVolumeBoostDbState,
    volumeBoostDb,
    setVolumeBoostDbState,
    hasBookBoostOverride,
    setHasBookBoostOverride,
    autoNormalizeEnabled,
    autoNormalizeEnabledRef,
    setAutoNormalizeEnabledState,
    hasBookAutoNormalizeOverride,
    setHasBookAutoNormalizeOverride,
    drcEnabled,
    drcEnabledRef,
    setDrcEnabledState,
    hasBookDrcOverride,
    setHasBookDrcOverride,
    defaultEqPreset,
    defaultEqBands,
    setDefaultEqPresetState,
    setDefaultEqBandsState,
    eqPreset,
    eqBands,
    setEqPresetState,
    setEqBandsState,
    hasBookEqOverride,
    setHasBookEqOverride,
    applyActiveEqRef,
    eqDiffersFromDefaultRef,
    ensureWebAudioReadyForGestureRef,
    lastNativeEqRef,
  });

  const {
    playbackHistory,
    recordPositionHistory,
    refreshPlaybackHistory,
    clearPlaybackHistoryForBook,
  } = usePlaybackHistory({
    bookId: book?.id ?? null,
    bookRef,
    trackIndexRef,
    isStandbyBookRef,
    isPreviewOnlyRef,
    pendingSeekRef,
    audioRef,
    currentTimeRef,
  });

  recordPositionHistoryRef.current = recordPositionHistory;

  const { emitPlaybackActivity, handleBookFinished } = usePlaybackActivityAndAutoplay({
    audioRef,
    bookRef,
    trackIndexRef,
    currentTimeRef,
    pendingSeekRef,
    isPreviewOnlyRef,
    prefsRef,
    recordPositionHistoryRef,
    playBook,
    loadOfflineDb,
  });

  sleepTimerActionsRef.current = {
    updatePreferences,
    emitPlaybackActivity,
  };

  useAudioElementEvents({
    audioRef,
    volumeRef,
    mutedRef,
    bookRef,
    trackIndexRef,
    currentTimeRef,
    pendingSeekRef,
    timeGateRef,
    bufferingControllerRef,
    hasUnsyncedLocalChangeRef,
    lastLocalProgressMsRef,
    sleepTimerRef,
    lastChapterIdRef,
    timelineRef,
    prefsRef,
    playbackRateRef,
    sleepWarningFiredKeyRef,
    audioUnlockedRef,
    suppressNextPlayHistoryRef,
    suppressNextPauseHistoryRef,
    suppressInternalPauseRef,
    finishedBookIdRef,
    pendingPlayReasonRef,
    pendingPauseReasonRef,
    isPreviewOnlyRef,
    recordPositionHistoryRef,
    sleepTimerExpiredJustNowRef,
    streamRecoveryRef,
    activeObjectUrlRef,
    audioLoadGenRef,
    scheduleRecoverableFailureRef,
    playbackRate,
    duration,
    setDuration,
    setCurrentTime,
    setIsPlaying,
    setIsBuffering,
    setPlaybackError,
    setSleepTimer,
    resumeAudioContextIfCreated,
    emitPlaybackActivity,
    armStallWatchdog,
    clearStallTimer,
    cancelStreamRecovery,
    commitListeningDelta,
    ensureListeningSessionRunning,
    flushListeningSession,
    loadTrackIntoAudio,
    syncProgressNow,
    onBookFinished: handleBookFinished,
  });

  useMediaSessionAndHotkeys({
    book,
    bookRef,
    coverVersion,
    currentTrack,
    activeChapter,
    activeTimelineChapter,
    isPlayingRef,
    prefs,
    prefsRef,
    skip,
    togglePlay,
    pendingPlayReasonRef,
    pendingPauseReasonRef,
  });

  // Sync state from native Android Media3 service when running inside the Android WebView
  useNativeAndroidSync({
    bookRef,
    isPreviewOnlyRef,
    previewNativePausePendingRef,
    isStandbyBookRef,
    isCachedStandbyRef,
    nativeHadActiveBookRef,
    pendingNativeBookRef,
    prefsRef,
    timeGateRef,
    trackIndexRef,
    currentTimeRef,
    defaultPlaybackRateRef,
    defaultVolumeBoostDbRef,
    lastNativeAudioRef,
    lastNativeEqRef,
    eqDiffersFromDefaultRef,
    bookmarkReturnPositionRef,
    setBook,
    setPrefsState,
    setIsPlaying,
    setIsBuffering,
    setPlaybackSource,
    setPlaybackError,
    setCurrentTime,
    setDuration,
    setSleepTimer,
    setSleepRemainingSec,
    setUserClosed,
    setCurrentTrackIndex,
    setDefaultPlaybackRateState,
    setPlaybackRateState,
    setHasBookRateOverride,
    setDefaultVolumeBoostDbState,
    setVolumeBoostDbState,
    setHasBookBoostOverride,
    setAutoNormalizeEnabledState,
    setHasBookAutoNormalizeOverride,
    setDrcEnabledState,
    setHasBookDrcOverride,
    setDefaultEqPresetState,
    setDefaultEqBandsState,
    setEqPresetState,
    setEqBandsState,
    setHasBookEqOverride,
    setBookmarkReturnPosition,
    stopPreviewAudio,
    notifyProgressListeners,
    syncBookmarksForBook,
  });

  const jumpToHistoryEntry = useCallback(
    async (entry: PlaybackPositionHistoryEntry) => {
      const activeBook = bookRef.current;
      if (!activeBook || activeBook.id !== entry.bookId) return;
      recordPositionHistory('history_jump');
      const targetTrackIndex = entry.trackId
        ? activeBook.tracks.findIndex((t) => t.id === entry.trackId)
        : trackIndexRef.current;
      const resolvedTrackIndex = Math.max(targetTrackIndex, 0);
      if (resolvedTrackIndex !== trackIndexRef.current) {
        await selectTrack(resolvedTrackIndex, entry.positionSec, isPlaying);
      } else {
        seek(entry.positionSec, { skipHistory: true });
      }
    },
    [isPlaying, recordPositionHistory, seek, selectTrack]
  );

  const previewTone = useCallback(
    (event: ToneEvent, preset: AnyTonePreset, loudnessPercent: number, duckPercent: number) => {
      playToneLazy(
        event,
        preset,
        loudnessPercent,
        duckPercent,
        isNativeAndroid() ? null : audioRef.current
      );
    },
    []
  );

  useEffect(() => {
    return () => {
      playBookGenRef.current += 1;
      audioLoadGenRef.current += 1;
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      revokeActiveObjectUrl();
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        navigator.mediaSession.metadata = null;
      }
    };
  }, [revokeActiveObjectUrl]);

  const preferencesValue = useMemo<PlayerPreferencesContextValue>(
    () => ({
      useChapterTrack: prefs.useChapterTrack,
      showChapterSkipButtons: prefs.showChapterSkipButtons,
      rewindSec: prefs.rewindSec,
      forwardSec: prefs.forwardSec,
      longRewindSec: prefs.longRewindSec,
      longForwardSec: prefs.longForwardSec,
      smartRewindEnabled: prefs.smartRewindEnabled,
      smartRewindMaxSec: prefs.smartRewindMaxSec,
      autoPlayNextInSeries: prefs.autoPlayNextInSeries,
      autoPlayNextIncludeDecimals: prefs.autoPlayNextIncludeDecimals,
      shakeToResetSleepTimer: prefs.shakeToResetSleepTimer,
      shakeToResetIntensity: prefs.shakeToResetIntensity,
      shakeToResetWindowSec: prefs.shakeToResetWindowSec,
      sleepTimerResetToneEnabled: prefs.sleepTimerResetToneEnabled,
      sleepTimerResetTonePreset: prefs.sleepTimerResetTonePreset,
      sleepTimerResetToneLoudness: prefs.sleepTimerResetToneLoudness,
      sleepTimerResetToneDuckPercent: prefs.sleepTimerResetToneDuckPercent,
      sleepTimerWarningToneEnabled: prefs.sleepTimerWarningToneEnabled,
      sleepTimerWarningLeadSec: prefs.sleepTimerWarningLeadSec,
      sleepTimerWarningTonePreset: prefs.sleepTimerWarningTonePreset,
      sleepTimerWarningToneLoudness: prefs.sleepTimerWarningToneLoudness,
      sleepTimerWarningToneDuckPercent: prefs.sleepTimerWarningToneDuckPercent,
      sleepTimerFadeOutEnabled: prefs.sleepTimerFadeOutEnabled,
      sleepTimerFadeOutSec: prefs.sleepTimerFadeOutSec,
      headsetRewindToneEnabled: prefs.headsetRewindToneEnabled,
      headsetRewindTonePreset: prefs.headsetRewindTonePreset,
      headsetRewindToneLoudness: prefs.headsetRewindToneLoudness,
      headsetRewindToneDuckPercent: prefs.headsetRewindToneDuckPercent,
      pageTransitionMs: prefs.pageTransitionMs,
      theme: prefs.theme,
      customThemes: prefs.customThemes,
      favoriteThemes: prefs.favoriteThemes,
      themeStyle: prefs.themeStyle,
      appearanceSyncMode,
      remotePreferencesSnapshot,
      customSearchLinks: prefs.customSearchLinks,
      searchLinksLayout: prefs.searchLinksLayout,
      searchAllLibraries: prefs.searchAllLibraries,
      narratorDiscoveryIncludeHardcover: prefs.narratorDiscoveryIncludeHardcover,
      homeLayout: prefs.homeLayout,
      uiLocale: prefs.uiLocale,
      readerSettings: prefs.readerSettings,
      setUseChapterTrack,
      setRewindSec,
      setForwardSec,
      updatePreferences,
      setAppearanceSyncMode,
      applyRemotePreferences,
    }),
    [
      appearanceSyncMode,
      applyRemotePreferences,
      prefs,
      remotePreferencesSnapshot,
      setAppearanceSyncMode,
      setForwardSec,
      setRewindSec,
      setUseChapterTrack,
      updatePreferences,
    ]
  );

  const stateValue = useMemo<PlayerStateContextValue>(
    () => ({
      ...preferencesValue,
      book,
      isPreviewOnly,
      initialBookHydrated,
      currentTrack,
      currentTrackIndex,
      timeline,
      isPlaying,
      isBuffering,
      playbackSource,
      playbackError,
      clearPlaybackError,
      playbackRate,
      defaultPlaybackRate,
      hasBookRateOverride,
      volume,
      volumeBoostDb,
      defaultVolumeBoostDb,
      hasBookBoostOverride,
      autoNormalizeEnabled,
      defaultAutoNormalizeEnabled: prefs.autoNormalizeEnabled,
      hasBookAutoNormalizeOverride,
      drcEnabled,
      defaultDrcEnabled: prefs.drcEnabled,
      hasBookDrcOverride,
      autoNormalizeGainDb,
      eqPreset,
      eqBands,
      defaultEqPreset,
      defaultEqBands,
      hasBookEqOverride,
      playbackHistory,
      muted,
      bookmarks,
      bookmarkReturnPosition,
      sleepTimer,
      coverVersion,
      acquireTimeUpdatePause,
      playBook,
      playPreviewBook,
      togglePlay,
      seek,
      seekOverall,
      skip,
      selectTrack,
      selectChapter,
      selectTimelineChapter,
      nextTrack,
      prevTrack,
      nextChapter,
      prevChapter,
      setPlaybackRate,
      setDefaultPlaybackRate,
      resetBookRateToDefault,
      setVolume,
      setVolumeBoostDb,
      setAutoNormalizeEnabled,
      setDefaultAutoNormalizeEnabled,
      resetBookAutoNormalizeToDefault,
      setDrcEnabled,
      setDefaultDrcEnabled,
      resetBookDrcToDefault,
      setDefaultVolumeBoostDb,
      resetBookBoostToDefault,
      setEqPreset,
      setEqBand,
      setDefaultEqPreset,
      setDefaultEqBand,
      resetBookEqToDefault,
      recordPositionHistory,
      refreshPlaybackHistory,
      jumpToHistoryEntry,
      clearPlaybackHistoryForBook,
      toggleMute,
      previewTone,
      createBookmark,
      updateBookmark,
      deleteBookmark,
      jumpToBookmark,
      returnFromBookmark,
      stayAtBookmarkPosition,
      syncBookmarksForBook,
      handleRemoteBookmarksUpdated,
      subscribeBookmarks,
      setSleepMinutes,
      setSleepDurationSec,
      setSleepEndOfChapter,
      loadStandbyBook,
      closePlayer,
      dismissBooksWithoutSync,
      updateActiveBookMetadata,
      refreshActiveBookMetadata,
      applyRemoteProgress,
      subscribeProgress,
    }),
    [
      acquireTimeUpdatePause,
      applyRemoteProgress,
      autoNormalizeEnabled,
      autoNormalizeGainDb,
      book,
      bookmarkReturnPosition,
      bookmarks,
      clearPlaybackError,
      clearPlaybackHistoryForBook,
      closePlayer,
      coverVersion,
      createBookmark,
      currentTrack,
      currentTrackIndex,
      defaultEqBands,
      defaultEqPreset,
      defaultPlaybackRate,
      defaultVolumeBoostDb,
      deleteBookmark,
      dismissBooksWithoutSync,
      drcEnabled,
      eqBands,
      eqPreset,
      handleRemoteBookmarksUpdated,
      hasBookAutoNormalizeOverride,
      hasBookBoostOverride,
      hasBookDrcOverride,
      hasBookEqOverride,
      hasBookRateOverride,
      initialBookHydrated,
      isBuffering,
      isPlaying,
      isPreviewOnly,
      jumpToBookmark,
      jumpToHistoryEntry,
      loadStandbyBook,
      muted,
      nextChapter,
      nextTrack,
      playBook,
      playPreviewBook,
      playbackError,
      playbackHistory,
      playbackRate,
      playbackSource,
      preferencesValue,
      prefs.autoNormalizeEnabled,
      prefs.drcEnabled,
      prevChapter,
      prevTrack,
      previewTone,
      recordPositionHistory,
      refreshActiveBookMetadata,
      refreshPlaybackHistory,
      resetBookAutoNormalizeToDefault,
      resetBookBoostToDefault,
      resetBookDrcToDefault,
      resetBookEqToDefault,
      resetBookRateToDefault,
      returnFromBookmark,
      seek,
      seekOverall,
      selectChapter,
      selectTimelineChapter,
      selectTrack,
      setAutoNormalizeEnabled,
      setDefaultAutoNormalizeEnabled,
      setDefaultDrcEnabled,
      setDefaultEqBand,
      setDefaultEqPreset,
      setDefaultPlaybackRate,
      setDefaultVolumeBoostDb,
      setDrcEnabled,
      setEqBand,
      setEqPreset,
      setPlaybackRate,
      setSleepDurationSec,
      setSleepEndOfChapter,
      setSleepMinutes,
      setVolume,
      setVolumeBoostDb,
      skip,
      sleepTimer,
      stayAtBookmarkPosition,
      subscribeBookmarks,
      subscribeProgress,
      syncBookmarksForBook,
      timeline,
      toggleMute,
      togglePlay,
      updateActiveBookMetadata,
      updateBookmark,
      volume,
      volumeBoostDb,
    ]
  );

  const timeValue = useMemo<PlayerTimeContextValue>(
    () => ({
      activeChapter,
      activeTimelineChapter,
      activeTimelineChapterIndex,
      currentTime,
      duration,
      overallTime,
      overallDuration,
      sleepRemainingSec,
    }),
    [
      activeChapter,
      activeTimelineChapter,
      activeTimelineChapterIndex,
      currentTime,
      duration,
      overallDuration,
      overallTime,
      sleepRemainingSec,
    ]
  );

  const actionsValue = useMemo(
    () => ({
      playBook,
      togglePlay,
      closePlayer,
      updateActiveBookMetadata,
      seek,
      seekOverall,
      nextChapter,
      prevChapter,
      selectTrack,
      subscribeProgress,
    }),
    [
      playBook,
      togglePlay,
      closePlayer,
      updateActiveBookMetadata,
      seek,
      seekOverall,
      nextChapter,
      prevChapter,
      selectTrack,
      subscribeProgress,
    ]
  );

  const storeStateValue = useMemo<PlayerStoreState>(
    () => ({
      ...stateValue,
      mounted: true,
      _snapshot: stateValue,
      _actions: actionsValue,
      _preferences: preferencesValue,
    }),
    [actionsValue, preferencesValue, stateValue]
  );

  const timeStoreStateValue = useMemo<PlayerTimeStoreState>(
    () => ({
      ...timeValue,
      mounted: true,
      _snapshot: timeValue,
    }),
    [timeValue]
  );

  const presenceRef = useRef<PlayerPresenceSnapshots>({
    state: stateValue,
    actions: actionsValue,
    preferences: preferencesValue,
    time: timeValue,
    storeState: storeStateValue,
    timeStoreState: timeStoreStateValue,
  });
  presenceRef.current = {
    state: stateValue,
    actions: actionsValue,
    preferences: preferencesValue,
    time: timeValue,
    storeState: storeStateValue,
    timeStoreState: timeStoreStateValue,
  };

  useLayoutEffect(() => {
    const token = ownerTokenRef.current!;
    claimPlayerStoreOwner(token);
    return () => {
      resetPlayerStores({ ownerToken: token });
    };
  }, []);

  useLayoutEffect(() => {
    syncPlayerStoreSnapshot(stateValue, actionsValue, preferencesValue, ownerTokenRef.current!);
  }, [actionsValue, preferencesValue, stateValue]);

  useLayoutEffect(() => {
    syncPlayerTimeStoreSnapshot(timeValue, ownerTokenRef.current!);
  }, [timeValue]);

  return (
    <PlayerPresenceContext.Provider value={presenceRef}>{children}</PlayerPresenceContext.Provider>
  );
}

export type PlayerActionsContextValue = PlayerActionsSnapshot;

export function usePlayerSelector<T>(selector: (state: PlayerStoreState) => T): T {
  const presence = useContext(PlayerPresenceContext);
  return usePlayerStore((s) => selector(!s.mounted && presence ? presence.current.storeState : s));
}

export function usePlayerShallow<T>(selector: (state: PlayerStoreState) => T): T {
  const presence = useContext(PlayerPresenceContext);
  return usePlayerStore(
    useShallow((s) => selector(!s.mounted && presence ? presence.current.storeState : s))
  );
}

export function usePlayerTimeSelector<T>(selector: (state: PlayerTimeStoreState) => T): T {
  const presence = useContext(PlayerPresenceContext);
  return usePlayerTimeStore((s) =>
    selector(!s.mounted && presence ? presence.current.timeStoreState : s)
  );
}

export function usePlayerActions(): PlayerActionsContextValue {
  const presence = useContext(PlayerPresenceContext);
  const actions = usePlayerStore((s) => s._actions) ?? presence?.current.actions ?? null;
  if (!actions) throw new Error('usePlayerActions must be used within PlayerProvider');
  return actions;
}

export function usePlayerPreferences(): PlayerPreferencesContextValue {
  const presence = useContext(PlayerPresenceContext);
  const prefs = usePlayerStore((s) => s._preferences) ?? presence?.current.preferences ?? null;
  if (!prefs) throw new Error('usePlayerPreferences must be used within PlayerProvider');
  return prefs;
}

export function useOptionalPlayerPreferences(): PlayerPreferencesContextValue | null {
  const presence = useContext(PlayerPresenceContext);
  return usePlayerStore((s) => s._preferences) ?? presence?.current.preferences ?? null;
}

export function usePlayerState(): PlayerStateContextValue {
  const presence = useContext(PlayerPresenceContext);
  const snapshot = usePlayerStore((s) => s._snapshot) ?? presence?.current.state ?? null;
  if (!snapshot) throw new Error('usePlayerState must be used within PlayerProvider');
  return snapshot;
}

export function useOptionalPlayerState(): PlayerStateContextValue | null {
  const presence = useContext(PlayerPresenceContext);
  return usePlayerStore((s) => s._snapshot) ?? presence?.current.state ?? null;
}

export function usePlayerTime(): PlayerTimeContextValue {
  const presence = useContext(PlayerPresenceContext);
  const snapshot = usePlayerTimeStore((s) => s._snapshot) ?? presence?.current.time ?? null;
  if (!snapshot) throw new Error('usePlayerTime must be used within PlayerProvider');
  return snapshot;
}
