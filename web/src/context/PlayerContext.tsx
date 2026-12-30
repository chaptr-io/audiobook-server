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
import { activityApi, type PlaybackActivityPauseReason } from '../lib/api/activity';
import { booksApi } from '../lib/api/books';
import { ApiError, ensureFreshSession } from '../lib/api/client';
import { playerApi } from '../lib/api/player';
import { invalidateProgressQueries } from '../lib/query-client';
import { createMemoizedLoader } from '../lib/route-preload';
import {
  DEFAULT_EQ_BANDS,
  type EqBands,
  type EqPresetId,
  normalizeEqBands,
  normalizeEqPreset,
} from '../lib/audio-eq';
import { isProgressSyncPausedForBookmark } from '../lib/bookmark-return';
import {
  type BookTimeline,
  buildBookTimeline,
  findActiveTimelineChapter,
  resolveProgressForTracks,
} from '../lib/chapters';
import { resolvePlaybackBookDetail } from '../lib/download-sync';
import { SERVER_RECONNECTED_EVENT } from '../lib/events';
import { computeOverallPosition, findActiveChapter } from '../lib/format';
import {
  getNativeBridge,
  getNativeOfflineBookDetail,
  isNativeAndroid,
  nativeSyncRemoteProgress,
} from '../lib/native-bridge';
import { findNextConsecutiveSeriesBook } from '../lib/series-next';
import { getBookPrimarySeries } from '../lib/sort';
import { classifyPlaybackError, isBenignPlayRejection } from '../lib/playback-error';
import {
  type BufferingDelayController,
  createBufferingDelayController,
} from '../lib/player-buffering';
import { readPlayerClosed, writePlayerClosed } from '../lib/player-closed';
import {
  type CachedPlayerStandby,
  clearCachedPlayerStandby,
  readCachedPlayerStandby,
  writeCachedPlayerStandby,
} from '../lib/player-standby-cache';
import {
  createTimeUpdateGate,
  type SleepTimerMode,
  type TimeUpdateGate,
} from '../lib/player-time-gate';
import {
  enrichProgressWithOverallPosition,
  resolveSyncableProgressPosition,
} from '../lib/progress';
import {
  buildStreamLoadUrl,
  isOfflineBlobAudioSource,
  WebStreamRecoveryManager,
  type WebStreamRecoveryTarget,
} from '../lib/stream-recovery';
import { type AnyTonePreset, playToneLazy, type ToneEvent } from '../lib/tones-config';
import { clampVolumeBoostDb, MAX_VOLUME_BOOST_DB, MIN_VOLUME_BOOST_DB } from '../lib/volume-boost';
import {
  DOWNLOAD_COMPLETED_EVENT,
  DOWNLOAD_DELETED_EVENT,
  PENDING_SYNC_CHANGED_EVENT,
} from './DownloadsContext';
import { useAudioElementEvents } from './player/useAudioElementEvents';
import { useAudioSettings } from './player/useAudioSettings';
import { useBookLifecycle } from './player/useBookLifecycle';
import { useBookmarks } from './player/useBookmarks';
import { useListeningSession } from './player/useListeningSession';
import { useMediaSessionAndHotkeys } from './player/useMediaSessionAndHotkeys';
import { useNativeAndroidSync } from './player/useNativeAndroidSync';
import { usePlaybackHistory } from './player/usePlaybackHistory';
import { usePlaybackTransport } from './player/usePlaybackTransport';
import { usePlayerPreferences as usePlayerPreferencesState } from './player/usePlayerPreferences';
import { useSleepTimer } from './player/useSleepTimer';

const loadOfflineDb = createMemoizedLoader(() => import('../lib/offline-db'), 0);
const loadWebDownloads = createMemoizedLoader(() => import('../lib/web-downloads'), 0);

import type { ActiveListeningSession, PlayerPreferencesPatch } from '../lib/player-preferences';
import type {
  BookDetail,
  Bookmark,
  PlaybackPositionHistoryEntry,
  PlaybackPositionHistoryReason,
  Progress,
} from '../types/api';

export type { PlayerPreferencesPatch, SleepTimerMode };

import {
  buildPageHideProgressPayload,
  getEffectiveTrackPositionSec,
  pickMostRecentProgress,
  RATE_STORAGE_KEY,
  readStoredNumber,
  resolveActivePositionSec,
  resolvePlaybackActivityPosition,
  resolveServerPreferencesForClient,
  type StoredPlayerPreferences,
  toNativeBridgePreferencesPayload,
  VOL_STORAGE_KEY,
  VOLUME_BOOST_STORAGE_KEY,
  writeStoredPreferences,
} from './player/preferences';
import type {
  PlaybackSource,
  PlayerPreferencesContextValue,
  PlayerStateContextValue,
  PlayerTimeContextValue,
} from './player/types';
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

export {
  buildPageHideProgressPayload,
  getEffectiveTrackPositionSec,
  type PlaybackSource,
  type PlayerPreferencesContextValue,
  type PlayerStateContextValue,
  type PlayerTimeContextValue,
  resolveActivePositionSec,
  resolvePlaybackActivityPosition,
  usePlayerStore,
  usePlayerTimeStore,
};

const EMPTY_BOOKMARKS: Bookmark[] = [];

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
  const [defaultEqPreset, setDefaultEqPresetState] = useState<EqPresetId>(() => {
    try {
      return normalizeEqPreset(localStorage.getItem('audiobook_eq_preset'));
    } catch {
      return 'off';
    }
  });
  const [defaultEqBands, setDefaultEqBandsState] = useState<EqBands>(() => {
    try {
      const raw = localStorage.getItem('audiobook_eq_bands');
      return raw ? normalizeEqBands(JSON.parse(raw)) : [...DEFAULT_EQ_BANDS];
    } catch {
      return [...DEFAULT_EQ_BANDS];
    }
  });
  const [eqPreset, setEqPresetState] = useState<EqPresetId>(() => {
    try {
      return normalizeEqPreset(localStorage.getItem('audiobook_eq_preset'));
    } catch {
      return 'off';
    }
  });
  const [eqBands, setEqBandsState] = useState<EqBands>(() => {
    try {
      const raw = localStorage.getItem('audiobook_eq_bands');
      return raw ? normalizeEqBands(JSON.parse(raw)) : [...DEFAULT_EQ_BANDS];
    } catch {
      return [...DEFAULT_EQ_BANDS];
    }
  });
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
  const setUserClosed = useCallback((closed: boolean) => {
    userClosedRef.current = closed;
    writePlayerClosed(closed);
  }, []);
  const persistStandbySnapshot = useCallback(() => {
    if (userClosedRef.current || isPreviewOnlyRef.current) return;
    const activeBook = bookRef.current;
    if (!activeBook || activeBook.tracks.length === 0) return;
    const idx = Math.max(0, Math.min(trackIndexRef.current, activeBook.tracks.length - 1));
    const trackDuration = activeBook.tracks[idx]?.durationSec || 0;
    writeCachedPlayerStandby({
      book: activeBook,
      trackIndex: idx,
      currentTime: currentTimeRef.current,
      duration: trackDuration,
    });
  }, []);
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

  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const armStallWatchdog = useCallback(() => {
    const audio = audioRef.current;
    if (
      !audio ||
      isOfflineBlobAudioSource(activeObjectUrlRef.current, audio.getAttribute('src')) ||
      !bookRef.current ||
      audio.paused ||
      stallTimerRef.current !== null
    ) {
      return;
    }
    stallTimerRef.current = window.setTimeout(() => {
      stallTimerRef.current = null;
      const currentAudio = audioRef.current;
      if (
        currentAudio &&
        !currentAudio.paused &&
        !isOfflineBlobAudioSource(activeObjectUrlRef.current, currentAudio.getAttribute('src')) &&
        bookRef.current
      ) {
        scheduleRecoverableFailureRef.current(null);
      }
    }, 12_000);
  }, []);

  const cancelStreamRecovery = useCallback(() => {
    if (recoveryTimerRef.current !== null) {
      window.clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
    clearStallTimer();
    streamRecoveryRef.current.reset();
  }, [clearStallTimer]);

  const revokeActiveObjectUrl = useCallback(() => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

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

  const notifyProgressListeners = useCallback((p: Progress) => {
    const activeBook = bookRef.current;
    const enriched = enrichProgressWithOverallPosition(
      p,
      activeBook?.id === p.bookId ? activeBook.tracks : null
    );
    if (activeBook && activeBook.id === enriched.bookId) {
      bookRef.current = { ...activeBook, progress: enriched };
    }
    setBook((prev) => {
      if (!prev || prev.id !== enriched.bookId) return prev;
      // Only clone book state when completion state changes; routine 10s position heartbeats
      // are delivered via subscribeProgress and PlayerTimeContext without re-rendering PlayerStateContext.
      if (
        prev.progress?.isFinished === enriched.isFinished &&
        prev.progress?.finishedAt === enriched.finishedAt
      ) {
        return prev;
      }
      return { ...prev, progress: enriched };
    });
    for (const fn of listenersRef.current) {
      fn(enriched);
    }
  }, []);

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

  const subscribeProgress = useCallback((listener: (p: Progress) => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const syncProgressNow = useCallback(
    async (opts?: {
      isFinished?: boolean;
      creditDuration?: boolean;
      overridePosition?: number;
      overrideTrackId?: string;
      requireActiveOrDirty?: boolean;
      isHeartbeat?: boolean;
    }) => {
      const activeBook = bookRef.current;
      const audio = audioRef.current;
      if (isPreviewOnlyRef.current) return;
      if (isProgressSyncPausedForBookmark(bookmarkReturnPositionRef.current, activeBook?.id)) {
        return;
      }
      const pos = resolveSyncableProgressPosition({
        isNativeAndroid: isNativeAndroid(),
        isStandby: isStandbyBookRef.current,
        hasAudioSrc: Boolean(audio?.getAttribute('src')),
        audioCurrentTime: audio?.currentTime ?? 0,
        pendingSeekSec: pendingSeekRef.current,
        overridePosition: opts?.overridePosition,
        audioReadyState: audio?.readyState,
        hasAudioError: Boolean(audio?.error),
        isAudioPaused: audio?.paused ?? true,
        hasUnsyncedLocalChange: hasUnsyncedLocalChangeRef.current,
        requireActiveOrDirty: opts?.requireActiveOrDirty,
      });
      if (pos === null || !activeBook || !audio) return;
      if (opts?.isFinished === undefined && finishedBookIdRef.current === activeBook.id) {
        return;
      }

      const track = activeBook.tracks[trackIndexRef.current];
      const trackId = opts?.overrideTrackId ?? track?.id ?? null;
      const isFinished = opts?.isFinished ?? false;
      const updatedAt = new Date().toISOString();
      const roundedPos = Number(pos.toFixed(2));
      let overallPositionSec: number | undefined;
      if (trackId) {
        const idx = activeBook.tracks.findIndex((t) => t.id === trackId);
        if (idx >= 0) {
          let priorDur = 0;
          for (let i = 0; i < idx; i++) {
            priorDur += Math.max(0, activeBook.tracks[i]?.durationSec ?? 0);
          }
          overallPositionSec = Number((priorDur + roundedPos).toFixed(2));
        }
      }

      const wasPaused = audio.paused;
      const updatedAtMs = Date.parse(updatedAt);
      if (Number.isFinite(updatedAtMs)) {
        lastLocalProgressMsRef.current = updatedAtMs;
      }

      void loadOfflineDb()
        .then(({ updateOfflineBookProgress }) =>
          updateOfflineBookProgress(activeBook.id, {
            bookId: activeBook.id,
            trackId,
            positionSec: roundedPos,
            ...(overallPositionSec !== undefined ? { overallPositionSec } : {}),
            isFinished,
            finishedAt: isFinished ? updatedAt : null,
            clientUpdatedAt: updatedAt,
            serverUpdatedAt: updatedAt,
          })
        )
        .catch(() => {});

      try {
        const prevFinished = Boolean(activeBook.progress?.isFinished);
        const res = await playerApi.putProgress(activeBook.id, {
          trackId,
          positionSec: roundedPos,
          ...(overallPositionSec !== undefined ? { overallPositionSec } : {}),
          isFinished,
          ...(opts?.creditDuration !== undefined ? { creditDuration: opts.creditDuration } : {}),
          updatedAt,
        });
        notifyProgressListeners(res.progress);
        const finishedChanged = Boolean(res.progress.isFinished) !== prevFinished;
        if (opts?.isHeartbeat && !finishedChanged) {
          invalidateProgressQueries([activeBook.id], {
            refetchType: 'none',
            clearSessionCache: false,
          });
        } else {
          invalidateProgressQueries([activeBook.id]);
        }

        const isSameActiveBook = bookRef.current?.id === activeBook.id;
        const noNewerLocalChange =
          !Number.isFinite(updatedAtMs) ||
          lastLocalProgressMsRef.current === null ||
          lastLocalProgressMsRef.current <= updatedAtMs;

        if (isSameActiveBook && noNewerLocalChange) {
          if (wasPaused && audio.paused) {
            hasUnsyncedLocalChangeRef.current = false;
          }

          const serverMs = Date.parse(res.progress.clientUpdatedAt || res.progress.serverUpdatedAt);
          if (Number.isFinite(serverMs)) {
            lastLocalProgressMsRef.current = serverMs;
          }
        }

        // If another device (e.g., phone) had newer progress, adopt it when paused
        if (isSameActiveBook && !res.applied && audio.paused) {
          applyRemoteProgressRef.current(res.progress);
        }
      } catch (err) {
        if (
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403) &&
          !err.authRefreshTransient
        ) {
          return;
        }
        if (bookRef.current?.id === activeBook.id) {
          hasUnsyncedLocalChangeRef.current = true;
        }
        const { savePendingProgress } = await loadOfflineDb();
        await savePendingProgress({
          bookId: activeBook.id,
          trackId,
          positionSec: roundedPos,
          ...(overallPositionSec !== undefined ? { overallPositionSec } : {}),
          isFinished,
          creditDuration: opts?.creditDuration,
          updatedAt,
        });
        notifyProgressListeners({
          bookId: activeBook.id,
          trackId,
          positionSec: roundedPos,
          ...(overallPositionSec !== undefined ? { overallPositionSec } : {}),
          isFinished,
          finishedAt: isFinished ? (activeBook.progress?.finishedAt ?? updatedAt) : null,
          clientUpdatedAt: updatedAt,
          serverUpdatedAt: updatedAt,
        });
        invalidateProgressQueries([activeBook.id], {
          refetchType: 'none',
          clearSessionCache: false,
        });
        window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
      }
    },
    [notifyProgressListeners]
  );

  const loadTrackIntoAudio = useCallback(
    async (
      targetBook: BookDetail,
      trackIndex: number,
      startSec: number,
      autoplay: boolean,
      opts?: { forceStream?: boolean; suppressPlayPauseHistory?: boolean }
    ) => {
      const audio = audioRef.current;
      const track = targetBook.tracks[trackIndex];
      if (!audio || !track) return;

      const loadGen = ++audioLoadGenRef.current;
      clearStallTimer();
      setPlaybackError(null);
      bufferingControllerRef.current!.clear();

      const localBlob =
        !opts?.forceStream && !isNativeAndroid()
          ? await loadOfflineDb().then(({ getTrackAudioBlob }) =>
              getTrackAudioBlob(targetBook.id, track.id)
            )
          : null;

      if (!localBlob) {
        await ensureFreshSession();
      }
      if (loadGen !== audioLoadGenRef.current) return;

      if (
        bookmarkReturnPositionRef.current &&
        bookmarkReturnPositionRef.current.bookId !== targetBook.id
      ) {
        setBookmarkReturnPosition(null);
      }

      const sameStreamSource =
        !localBlob &&
        loadedStreamUrlRef.current === track.streamUrl &&
        activeObjectUrlRef.current === null &&
        audio.readyState >= 1 &&
        !audio.error;

      // Pause the previous <audio> source BEFORE updating bookRef/trackIndexRef/currentTimeRef
      // so any synchronous or queued pause event cannot be attributed to the new book.
      if ((localBlob || !sameStreamSource) && !audio.paused) {
        suppressInternalPauseRef.current = true;
        suppressNextPauseHistoryRef.current = true;
        audio.pause();
      }

      finishedBookIdRef.current = null;
      setBook(targetBook);
      bookRef.current = targetBook;
      setCurrentTrackIndex(trackIndex);
      trackIndexRef.current = trackIndex;
      setDuration(track.durationSec);
      timeGateRef.current!.clearPendingTime();
      setCurrentTime(startSec);
      currentTimeRef.current = startSec;

      if (!autoplay) {
        hasUnsyncedLocalChangeRef.current = false;
      }

      if (localBlob) {
        const objectUrl = URL.createObjectURL(localBlob);
        const prevObjectUrl = activeObjectUrlRef.current;
        loadedStreamUrlRef.current = null;
        activeObjectUrlRef.current = objectUrl;
        setPlaybackSource('local');
        pendingSeekRef.current = startSec;
        audio.src = objectUrl;
        audio.playbackRate = playbackRateRef.current;
        audio.volume = mutedRef.current ? 0 : volumeRef.current;
        audio.load();
        if (prevObjectUrl) {
          URL.revokeObjectURL(prevObjectUrl);
        }
      } else {
        setPlaybackSource('stream');
        if (!sameStreamSource) {
          const prevObjectUrl = activeObjectUrlRef.current;
          activeObjectUrlRef.current = null;
          loadedStreamUrlRef.current = track.streamUrl;
          pendingSeekRef.current = startSec;
          audio.src = buildStreamLoadUrl(track.streamUrl, loadGen);
          audio.playbackRate = playbackRateRef.current;
          audio.volume = mutedRef.current ? 0 : volumeRef.current;
          audio.load();
          if (prevObjectUrl) {
            URL.revokeObjectURL(prevObjectUrl);
          }
        } else {
          pendingSeekRef.current = null;
          audio.currentTime = startSec;
        }
      }

      const ch = findActiveChapter(targetBook, track.id, startSec);
      lastChapterIdRef.current = ch?.id ?? null;

      if (autoplay) {
        if (opts?.suppressPlayPauseHistory) {
          suppressNextPlayHistoryRef.current = true;
        }
        try {
          const playPromise = audio.play();
          if (!localBlob && audio.readyState < 3) {
            bufferingControllerRef.current!.schedule();
            armStallWatchdog();
          }
          await playPromise;
        } catch (err) {
          suppressNextPlayHistoryRef.current = false;
          if (loadGen !== audioLoadGenRef.current) return;
          clearStallTimer();
          setIsPlaying(false);
          setIsBuffering(false);
          if (!audio.error && !isBenignPlayRejection(err)) {
            setPlaybackError(
              classifyPlaybackError({ mediaErrorCode: null, isOfflineBlob: Boolean(localBlob) })
            );
          }
        }
      }
    },
    [armStallWatchdog, clearStallTimer]
  );

  const triggerStreamRecovery = useCallback(
    (target: WebStreamRecoveryTarget) => {
      if (isNativeAndroid()) return;
      const active = bookRef.current;
      if (!active || active.id !== target.bookId) return;
      void loadTrackIntoAudio(active, target.trackIndex, target.positionSec, target.shouldPlay, {
        suppressPlayPauseHistory: true,
      });
    },
    [loadTrackIntoAudio]
  );

  const scheduleRecoverableFailure = useCallback(
    (_mediaErrorCode: number | null): boolean => {
      if (isNativeAndroid()) return false;
      const activeBook = bookRef.current;
      const audio = audioRef.current;
      if (
        !activeBook ||
        isOfflineBlobAudioSource(activeObjectUrlRef.current, audio?.getAttribute('src'))
      ) {
        return false;
      }
      const reportedPos =
        audio &&
        audio.readyState >= 1 &&
        Number.isFinite(audio.currentTime) &&
        audio.currentTime > 0
          ? audio.currentTime
          : currentTimeRef.current;

      const delayMs = streamRecoveryRef.current.onRecoverableError({
        bookId: activeBook.id,
        trackIndex: trackIndexRef.current,
        positionSec: reportedPos,
        shouldPlay: true,
      });

      bufferingControllerRef.current!.setImmediate();
      setPlaybackError('Connection lost — waiting to reconnect...');

      if (recoveryTimerRef.current !== null) {
        window.clearTimeout(recoveryTimerRef.current);
        recoveryTimerRef.current = null;
      }
      if (delayMs !== null) {
        recoveryTimerRef.current = window.setTimeout(() => {
          recoveryTimerRef.current = null;
          const saved = streamRecoveryRef.current.savedTarget;
          if (saved && bookRef.current?.id === saved.bookId) {
            triggerStreamRecovery(saved);
          }
        }, delayMs);
      }
      return true;
    },
    [triggerStreamRecovery]
  );

  scheduleRecoverableFailureRef.current = scheduleRecoverableFailure;

  useEffect(() => {
    if (isNativeAndroid()) return;
    const handleReconnect = () => {
      const target = streamRecoveryRef.current.consumeReconnectTarget();
      if (!target) return;
      if (recoveryTimerRef.current !== null) {
        window.clearTimeout(recoveryTimerRef.current);
        recoveryTimerRef.current = null;
      }
      triggerStreamRecovery(target);
    };
    window.addEventListener('online', handleReconnect);
    window.addEventListener(SERVER_RECONNECTED_EVENT, handleReconnect);
    return () => {
      window.removeEventListener('online', handleReconnect);
      window.removeEventListener(SERVER_RECONNECTED_EVENT, handleReconnect);
    };
  }, [triggerStreamRecovery]);

  useEffect(() => {
    return () => {
      cancelStreamRecovery();
    };
  }, [cancelStreamRecovery]);

  const stopPreviewAudio = useCallback(() => {
    previewNativePausePendingRef.current = null;
    isPreviewOnlyRef.current = false;
    setIsPreviewOnly(false);
    audioLoadGenRef.current += 1;
    clearStallTimer();
    cancelStreamRecovery();
    bufferingControllerRef.current?.clear();
    const audio = audioRef.current;
    if (audio) {
      if (!audio.paused) {
        suppressNextPauseHistoryRef.current = true;
        audio.pause();
      }
      loadedStreamUrlRef.current = null;
      pendingSeekRef.current = null;
      audio.removeAttribute('src');
      audio.load();
    }
    revokeActiveObjectUrl();
  }, [cancelStreamRecovery, clearStallTimer, revokeActiveObjectUrl]);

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

  const emitPlaybackActivity = useCallback(
    (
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
    ) => {
      if (isNativeAndroid()) return;
      const b = bookRef.current;
      if (!b) return;
      if (event === 'sleep_timer_warning' && !isPreviewOnlyRef.current) {
        recordPositionHistoryRef.current('sleep_timer_warning');
      }
      const { trackId, positionSec, overallPositionSec, chapterTitle } =
        resolvePlaybackActivityPosition({
          book: b,
          trackIndex: trackIndexRef.current,
          audio: audioRef.current,
          pendingSeekSec: pendingSeekRef.current,
          fallbackCurrentTime: currentTimeRef.current ?? 0,
        });
      activityApi.reportPlaybackEvent({
        event,
        bookId: b.id,
        bookTitle: b.title,
        trackId,
        positionSec,
        overallPositionSec,
        chapterTitle,
        sleepTimerLabel: extra?.sleepTimerLabel ?? null,
        remainingSecBeforeReset: extra?.remainingSecBeforeReset ?? null,
        pauseReason: extra?.pauseReason ?? null,
        device: 'web',
      });
    },
    []
  );

  sleepTimerActionsRef.current = {
    updatePreferences,
    emitPlaybackActivity,
  };

  const handleBookFinished = useCallback(
    (finishedBook: BookDetail) => {
      if (isNativeAndroid() || isPreviewOnlyRef.current) return;
      if (!prefsRef.current.autoPlayNextInSeries) return;

      const includeDecimals = prefsRef.current.autoPlayNextIncludeDecimals;
      void (async () => {
        let nextBook: { id: string; isFinished: boolean } | null = null;
        try {
          const res = await playerApi.getNextInSeries(finishedBook.id, includeDecimals);
          if (res.book) {
            nextBook = { id: res.book.id, isFinished: res.book.isFinished };
          }
        } catch {
          // Offline or unreachable: fall back to locally downloaded books in the same series.
          try {
            const primary = getBookPrimarySeries(finishedBook);
            if (primary) {
              const { listOfflineBooks } = await loadOfflineDb();
              const offlineBooks = await listOfflineBooks();
              const targetSeriesName = primary.name?.trim().toLowerCase() ?? null;
              const candidates = offlineBooks
                .filter((rec) => Boolean(rec.detail) && rec.detail.tracks.length > 0)
                .map((rec) => {
                  const b = rec.detail;
                  const bPrimary = getBookPrimarySeries(b);
                  const bSeriesName = bPrimary?.name?.trim().toLowerCase() ?? null;
                  const matchesSeries =
                    (primary.id && bPrimary?.id && primary.id === bPrimary.id) ||
                    (targetSeriesName !== null && bSeriesName === targetSeriesName);
                  return matchesSeries
                    ? {
                        id: b.id,
                        title: b.title,
                        sequence: bPrimary?.sequence ?? b.seriesIndex ?? null,
                        dramatized: Boolean(b.dramatized),
                        isFinished: Boolean(b.progress?.isFinished),
                      }
                    : null;
                })
                .filter((item): item is NonNullable<typeof item> => item !== null);

              const found = findNextConsecutiveSeriesBook(
                finishedBook.id,
                primary.sequence,
                candidates,
                {
                  includeDecimals,
                  preferredDramatized: Boolean(finishedBook.dramatized),
                }
              );
              if (found) {
                nextBook = { id: found.id, isFinished: found.isFinished };
              }
            }
          } catch {
            // Ignore offline fallback errors
          }
        }

        if (!nextBook) return;
        // Guard: only auto-advance if the user hasn't manually switched books in the meantime.
        if (bookRef.current?.id !== finishedBook.id) return;

        void playBook(nextBook.id, {
          autoplay: true,
          ...(nextBook.isFinished ? { positionSec: 0 } : {}),
        });
      })();
    },
    [playBook]
  );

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
  // 10-second heartbeat sync while actively playing (progress + listening session)
  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      commitListeningDelta(false);
      void flushListeningSession({ force: false });
      void syncProgressNow({ isHeartbeat: true });
    }, 10_000);
    return () => window.clearInterval(id);
  }, [commitListeningDelta, flushListeningSession, isPlaying, syncProgressNow]);

  // Flush progress on tab hide / page unload + catch up from phone on tab focus
  useEffect(() => {
    let lastVisibilityRefreshMs = 0;
    const VISIBILITY_REFRESH_COOLDOWN_MS = 30_000;

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistStandbySnapshot();
        if (!isNativeAndroid() && !isStandbyBookRef.current) {
          void flushListeningSession({ force: true });
          void syncProgressNow({ requireActiveOrDirty: true });
        }
      } else if (document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - lastVisibilityRefreshMs < VISIBILITY_REFRESH_COOLDOWN_MS) {
          return;
        }
        lastVisibilityRefreshMs = now;
        const versionAtStart = prefsVersionRef.current;
        void playerApi
          .getPreferences()
          .then((serverPrefs) => {
            setRemotePreferencesSnapshot(serverPrefs);
            if (prefsVersionRef.current !== versionAtStart) return;
            const normalized = resolveServerPreferencesForClient(
              serverPrefs,
              prefsRef.current,
              isNativeAndroid(),
              appearanceSyncModeRef.current
            );
            prefsRef.current = normalized;
            setPrefsState(normalized);
            writeStoredPreferences(normalized);
            getNativeBridge()?.updatePreferences(
              JSON.stringify(toNativeBridgePreferencesPayload(normalized))
            );
            hydrateDefaultEqFromServerPrefs(serverPrefs);
            onServerPrefsHydratedRef.current(normalized);
          })
          .catch(() => {
            // ignore
          });

        const activeBook = bookRef.current;
        if (isNativeAndroid()) {
          if (activeBook && isStandbyBookRef.current) {
            void (async () => {
              try {
                await ensureFreshSession();
                const fresh = await booksApi.getBook(activeBook.id);
                if (bookRef.current?.id !== activeBook.id || !isStandbyBookRef.current) return;
                syncBookmarksForBook(activeBook.id, fresh.bookmarks);
                if (fresh.progress) {
                  notifyProgressListeners(fresh.progress);
                  applyRemoteProgress(fresh.progress);
                }
              } catch {
                // ignore
              }
            })();
          } else if (activeBook && !isPlayingRef.current) {
            nativeSyncRemoteProgress();
            void playerApi
              .listBookmarks(activeBook.id)
              .then((res) => {
                if (bookRef.current?.id === activeBook.id) {
                  syncBookmarksForBook(activeBook.id, res.items);
                }
              })
              .catch(() => {
                // ignore
              });
          }
          return;
        }

        const audio = audioRef.current;
        if (activeBook && !isPreviewOnlyRef.current && audio?.paused) {
          void (async () => {
            try {
              await ensureFreshSession();
              const { getPendingProgress, reconcileBookProgress } = await loadOfflineDb();
              const [fresh, pendingProg] = await Promise.all([
                booksApi.getBook(activeBook.id),
                getPendingProgress(activeBook.id),
              ]);
              if (bookRef.current?.id !== activeBook.id || !audio.paused) return;
              syncBookmarksForBook(activeBook.id, fresh.bookmarks);
              const effectiveProgress = reconcileBookProgress(fresh.progress, pendingProg);
              if (effectiveProgress) {
                notifyProgressListeners(effectiveProgress);
                applyRemoteProgress(effectiveProgress);
              }
            } catch {
              // ignore
            }
          })();
        }
      }
    };

    const onPageHide = () => {
      persistStandbySnapshot();
      if (isNativeAndroid() || isStandbyBookRef.current || isPreviewOnlyRef.current) return;
      void flushListeningSession({ force: true, keepalive: true });
      const activeBook = bookRef.current;
      const audio = audioRef.current;
      if (!activeBook || !audio) return;
      if (isProgressSyncPausedForBookmark(bookmarkReturnPositionRef.current, activeBook.id)) {
        return;
      }
      const pos = resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: isStandbyBookRef.current,
        hasAudioSrc: Boolean(audio.getAttribute('src')),
        audioCurrentTime: audio.currentTime || 0,
        pendingSeekSec: pendingSeekRef.current,
        audioReadyState: audio.readyState,
        hasAudioError: Boolean(audio.error),
        isAudioPaused: audio.paused,
        hasUnsyncedLocalChange: hasUnsyncedLocalChangeRef.current,
        requireActiveOrDirty: true,
      });
      if (pos === null) return;
      if (audio.paused) {
        hasUnsyncedLocalChangeRef.current = false;
      }
      const payload = buildPageHideProgressPayload({
        book: activeBook,
        trackIndex: trackIndexRef.current,
        positionSec: pos,
      });
      const queueOfflineFallback = () => {
        void loadOfflineDb()
          .then(({ savePendingProgress }) =>
            savePendingProgress({
              bookId: activeBook.id,
              ...payload,
            })
          )
          .then(() => {
            window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
          })
          .catch(() => {});
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        queueOfflineFallback();
        return;
      }
      void fetch(`/api/books/${activeBook.id}/progress`, {
        method: 'PUT',
        credentials: 'include',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then((res) => {
          if (!res.ok) {
            queueOfflineFallback();
          }
        })
        .catch(() => {
          queueOfflineFallback();
        });
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [
    applyRemoteProgress,
    flushListeningSession,
    notifyProgressListeners,
    persistStandbySnapshot,
    syncBookmarksForBook,
    syncProgressNow,
  ]);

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

  const applyStandbyBookDetail = useCallback(
    (freshBook: BookDetail) => {
      let targetTrackIndex = 0;
      let startSec = 0;
      if (freshBook.progress && !freshBook.progress.isFinished) {
        const resolved = resolveProgressForTracks(
          freshBook.tracks,
          freshBook.progress,
          freshBook.durationSec
        );
        targetTrackIndex = resolved.trackIndex;
        startSec = resolved.positionSec;
      }
      const targetTrack = freshBook.tracks[targetTrackIndex] ?? freshBook.tracks[0]!;
      isStandbyBookRef.current = true;
      isCachedStandbyRef.current = false;
      hasUnsyncedLocalChangeRef.current = false;
      const effMs = freshBook.progress
        ? Date.parse(freshBook.progress.clientUpdatedAt || freshBook.progress.serverUpdatedAt)
        : Number.NaN;
      lastLocalProgressMsRef.current = Number.isFinite(effMs) ? effMs : null;
      bookRef.current = freshBook;
      setBook(freshBook);
      syncBookmarksForBook(freshBook.id, freshBook.bookmarks);
      trackIndexRef.current = targetTrackIndex;
      setCurrentTrackIndex(targetTrackIndex);
      currentTimeRef.current = startSec;
      timeGateRef.current!.clearPendingTime();
      setCurrentTime(startSec);
      setDuration(targetTrack.durationSec || 0);
      writeCachedPlayerStandby({
        book: freshBook,
        trackIndex: targetTrackIndex,
        currentTime: startSec,
        duration: targetTrack.durationSec || 0,
      });
    },
    [syncBookmarksForBook]
  );

  const resolveStandbyBookDetail = useCallback(
    async (freshBook: BookDetail): Promise<BookDetail> => {
      try {
        let offlineBook: BookDetail | null = null;
        if (isNativeAndroid()) {
          offlineBook = getNativeOfflineBookDetail(freshBook.id);
          const { detail: resolved } = resolvePlaybackBookDetail(freshBook, offlineBook);
          return resolved ?? freshBook;
        }
        const { getOfflineBook, getPendingProgress, reconcileBookProgress } = await loadOfflineDb();
        const [offline, pendingProg] = await Promise.all([
          getOfflineBook(freshBook.id),
          getPendingProgress(freshBook.id),
        ]);
        offlineBook = offline?.detail ?? null;
        const { detail: resolved } = resolvePlaybackBookDetail(freshBook, offlineBook);
        const base = resolved ?? freshBook;
        if (!pendingProg) return base;
        const reconciled = reconcileBookProgress(base.progress, pendingProg);
        return reconciled && reconciled !== base.progress
          ? { ...base, progress: reconciled }
          : base;
      } catch {
        return freshBook;
      }
    },
    []
  );

  const loadStandbyBook = useCallback(
    async (bookId: string) => {
      if (!bookId || (bookRef.current && !isCachedStandbyRef.current)) return;
      setUserClosed(false);
      try {
        const freshBook = await booksApi.getBook(bookId);
        if ((bookRef.current && !isCachedStandbyRef.current) || freshBook.tracks.length === 0)
          return;
        const resolvedBook = await resolveStandbyBookDetail(freshBook);
        if (bookRef.current && !isCachedStandbyRef.current) return;
        applyStandbyBookDetail(resolvedBook);
      } catch {
        // Ignore transient network errors when hydrating standby book
      }
    },
    [applyStandbyBookDetail, resolveStandbyBookDetail, setUserClosed]
  );

  // Pre-populate mini-player in standby mode with the most recently played book
  useEffect(() => {
    if (userClosedRef.current) {
      setInitialBookHydrated(true);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || userClosedRef.current || (bookRef.current && !isCachedStandbyRef.current)) {
        if (!cancelled) setInitialBookHydrated(true);
        return;
      }
      void playerApi
        .getProgressDelta()
        .then(async (res) => {
          if (
            cancelled ||
            userClosedRef.current ||
            (bookRef.current && !isCachedStandbyRef.current)
          ) {
            return;
          }
          const latest = pickMostRecentProgress(res.items);
          if (!latest) {
            if (isCachedStandbyRef.current && isStandbyBookRef.current) {
              isStandbyBookRef.current = false;
              isCachedStandbyRef.current = false;
              bookRef.current = null;
              setBook(null);
              setCurrentTrackIndex(0);
              trackIndexRef.current = 0;
              currentTimeRef.current = 0;
              setCurrentTime(0);
              setDuration(0);
              clearCachedPlayerStandby();
            }
            return;
          }
          const freshBook = await booksApi.getBook(latest.bookId);
          if (
            cancelled ||
            userClosedRef.current ||
            (bookRef.current && !isCachedStandbyRef.current) ||
            freshBook.tracks.length === 0
          ) {
            return;
          }
          const resolvedBook = await resolveStandbyBookDetail(freshBook);
          if (
            cancelled ||
            userClosedRef.current ||
            (bookRef.current && !isCachedStandbyRef.current)
          ) {
            return;
          }
          applyStandbyBookDetail(resolvedBook);
        })
        .catch(() => {
          // Ignore transient network errors on initial standby load
        })
        .finally(() => {
          if (!cancelled) {
            setInitialBookHydrated(true);
          }
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [applyStandbyBookDetail, resolveStandbyBookDetail]);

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

  const bookIdForStandby = book?.id ?? null;
  const bookUpdatedAtForStandby = book?.updatedAt ?? null;
  useEffect(() => {
    if (bookIdForStandby && !userClosedRef.current) {
      persistStandbySnapshot();
    }
  }, [
    bookIdForStandby,
    bookUpdatedAtForStandby,
    currentTrackIndex,
    isPlaying,
    persistStandbySnapshot,
  ]);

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

  const stateValue = useMemo<PlayerStateContextValue>(
    () => ({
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
      setUseChapterTrack,
      setRewindSec,
      setForwardSec,
      updatePreferences,
      setAppearanceSyncMode,
      previewTone,
      applyRemotePreferences,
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
      applyRemotePreferences,
      applyRemoteProgress,
      book,
      bookmarks,
      bookmarkReturnPosition,
      closePlayer,
      coverVersion,
      createBookmark,
      currentTrack,
      currentTrackIndex,
      deleteBookmark,
      dismissBooksWithoutSync,
      handleRemoteBookmarksUpdated,
      initialBookHydrated,
      isBuffering,
      isPlaying,
      isPreviewOnly,
      jumpToBookmark,
      returnFromBookmark,
      stayAtBookmarkPosition,
      loadStandbyBook,
      muted,
      nextChapter,
      nextTrack,
      playBook,
      playPreviewBook,
      playbackSource,
      playbackError,
      clearPlaybackError,
      playbackRate,
      prefs.forwardSec,
      prefs.longForwardSec,
      prefs.longRewindSec,
      prefs.pageTransitionMs,
      prefs.theme,
      prefs.customThemes,
      prefs.favoriteThemes,
      prefs.themeStyle,
      appearanceSyncMode,
      remotePreferencesSnapshot,
      prefs.customSearchLinks,
      prefs.searchLinksLayout,
      prefs.searchAllLibraries,
      prefs.homeLayout,
      prefs.uiLocale,
      prefs.readerSettings,
      prefs.rewindSec,
      prefs.smartRewindEnabled,
      prefs.smartRewindMaxSec,
      prefs.autoPlayNextInSeries,
      prefs.autoPlayNextIncludeDecimals,
      prefs.autoNormalizeEnabled,
      prefs.drcEnabled,
      autoNormalizeEnabled,
      hasBookAutoNormalizeOverride,
      drcEnabled,
      hasBookDrcOverride,
      autoNormalizeGainDb,
      prefs.shakeToResetIntensity,
      prefs.shakeToResetSleepTimer,
      prefs.shakeToResetWindowSec,
      prefs.showChapterSkipButtons,
      prefs.sleepTimerResetToneEnabled,
      prefs.sleepTimerResetToneLoudness,
      prefs.sleepTimerResetToneDuckPercent,
      prefs.sleepTimerResetTonePreset,
      prefs.sleepTimerWarningLeadSec,
      prefs.sleepTimerWarningToneEnabled,
      prefs.sleepTimerWarningToneLoudness,
      prefs.sleepTimerWarningToneDuckPercent,
      prefs.sleepTimerWarningTonePreset,
      prefs.sleepTimerFadeOutEnabled,
      prefs.sleepTimerFadeOutSec,
      prefs.headsetRewindToneEnabled,
      prefs.headsetRewindTonePreset,
      prefs.headsetRewindToneLoudness,
      prefs.headsetRewindToneDuckPercent,
      prefs.useChapterTrack,
      prevChapter,
      prevTrack,
      previewTone,
      refreshActiveBookMetadata,
      seek,
      seekOverall,
      selectChapter,
      selectTimelineChapter,
      selectTrack,
      setForwardSec,
      setPlaybackRate,
      setDefaultPlaybackRate,
      setRewindSec,
      setSleepEndOfChapter,
      setSleepMinutes,
      setSleepDurationSec,
      setUseChapterTrack,
      setVolume,
      setVolumeBoostDb,
      setAutoNormalizeEnabled,
      setDefaultAutoNormalizeEnabled,
      resetBookAutoNormalizeToDefault,
      setDrcEnabled,
      setDefaultDrcEnabled,
      resetBookDrcToDefault,
      skip,
      sleepTimer,
      subscribeBookmarks,
      subscribeProgress,
      syncBookmarksForBook,
      timeline,
      toggleMute,
      togglePlay,
      updateActiveBookMetadata,
      updateBookmark,
      updatePreferences,
      setAppearanceSyncMode,
      volume,
      volumeBoostDb,
      defaultPlaybackRate,
      hasBookRateOverride,
      defaultVolumeBoostDb,
      hasBookBoostOverride,
      eqPreset,
      eqBands,
      defaultEqPreset,
      defaultEqBands,
      hasBookEqOverride,
      playbackHistory,
      resetBookRateToDefault,
      resetBookBoostToDefault,
      setEqPreset,
      setEqBand,
      setDefaultVolumeBoostDb,
      setDefaultEqPreset,
      setDefaultEqBand,
      resetBookEqToDefault,
      recordPositionHistory,
      refreshPlaybackHistory,
      jumpToHistoryEntry,
      clearPlaybackHistoryForBook,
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

  // Seamlessly switch between streaming and local cache when downloads are completed or deleted
  useEffect(() => {
    const handleDownloadDeleted = (e: Event) => {
      if (isNativeAndroid()) return;
      const bookId = (e as CustomEvent<{ bookId: string }>).detail?.bookId;
      const activeBook = bookRef.current;
      const audio = audioRef.current;
      if (!bookId || !activeBook || activeBook.id !== bookId || !audio) return;
      if (activeObjectUrlRef.current === null) return;
      const posSec = Number.isFinite(audio.currentTime)
        ? audio.currentTime
        : currentTimeRef.current;
      const wasPlaying = !audio.paused;
      void loadTrackIntoAudio(activeBook, trackIndexRef.current, posSec, wasPlaying, {
        forceStream: true,
        suppressPlayPauseHistory: true,
      });
    };
    const handleDownloadCompleted = (e: Event) => {
      if (isNativeAndroid()) return;
      const bookId = (e as CustomEvent<{ bookId: string }>).detail?.bookId;
      const activeBook = bookRef.current;
      const audio = audioRef.current;
      if (!bookId || !activeBook || activeBook.id !== bookId || !audio) return;
      if (activeObjectUrlRef.current !== null) return;
      const posSec = Number.isFinite(audio.currentTime)
        ? audio.currentTime
        : currentTimeRef.current;
      const wasPlaying = !audio.paused;
      void loadTrackIntoAudio(activeBook, trackIndexRef.current, posSec, wasPlaying, {
        suppressPlayPauseHistory: true,
      });
    };
    window.addEventListener(DOWNLOAD_DELETED_EVENT, handleDownloadDeleted);
    window.addEventListener(DOWNLOAD_COMPLETED_EVENT, handleDownloadCompleted);
    return () => {
      window.removeEventListener(DOWNLOAD_DELETED_EVENT, handleDownloadDeleted);
      window.removeEventListener(DOWNLOAD_COMPLETED_EVENT, handleDownloadCompleted);
    };
  }, [loadTrackIntoAudio]);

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
