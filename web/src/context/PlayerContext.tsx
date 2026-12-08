import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api, ensureFreshSession, refreshAuthCookieDetailed } from '../lib/api';
import {
  clampEqDb,
  DEFAULT_EQ_BANDS,
  type EqBands,
  type EqPresetId,
  getPresetBands,
  normalizeEqBands,
  normalizeEqPreset,
} from '../lib/audio-eq';
import { getBookPlaybackOverride, setBookPlaybackOverride } from '../lib/book-playback-overrides';
import { isProgressSyncPausedForBookmark } from '../lib/bookmark-return';
import {
  type BookTimeline,
  buildBookTimeline,
  findActiveTimelineChapter,
  getNextChapterTarget,
  getPrevChapterTarget,
  resolveBookPosition,
  type TimelineChapter,
} from '../lib/chapters';
import { fetchServerBookWithTimeout, resolvePlaybackBookDetail } from '../lib/download-sync';
import { SERVER_RECONNECTED_EVENT } from '../lib/events';
import { normalizeCustomSearchLinks, writeStoredCustomSearchLinks } from '../lib/external-links';
import { computeOverallPosition, findActiveChapter } from '../lib/format';
import {
  getNativeBridge,
  getNativeDownloadsSnapshot,
  getNativeOfflineBookDetail,
  isNativeAndroid,
  NATIVE_STATE_EVENT,
  type NativePlayerStateSnapshot,
  nativeApplyRemoteProgress,
  nativeDismissBooksWithoutSync,
  nativeNotifyBookMetadataUpdated,
  nativeSyncRemoteProgress,
} from '../lib/native-bridge';
import { classifyPlaybackError, isBenignPlayRejection } from '../lib/playback-error';
import {
  type BufferingDelayController,
  createBufferingDelayController,
  hasLoadedAudioSource,
} from '../lib/player-buffering';
import { readPlayerClosed, writePlayerClosed } from '../lib/player-closed';
import { mergeActiveBookMetadata } from '../lib/player-metadata';
import {
  type CachedPlayerStandby,
  clearCachedPlayerStandby,
  readCachedPlayerStandby,
  writeCachedPlayerStandby,
} from '../lib/player-standby-cache';
import {
  createTimeUpdateGate,
  reconcileNativeSleepTimer,
  type SleepTimerMode,
  type TimeUpdateGate,
} from '../lib/player-time-gate';
import {
  enrichProgressWithOverallPosition,
  resolveResumeProgressDecision,
  resolveSyncableProgressPosition,
} from '../lib/progress';
import { clampSmartRewindMaxSec, computeSmartRewind } from '../lib/smart-rewind';
import {
  awaitWithTimeoutBound,
  buildStreamLoadUrl,
  isOfflineBlobAudioSource,
  isRecoverableWebStreamError,
  WebStreamRecoveryManager,
  type WebStreamRecoveryTarget,
} from '../lib/stream-recovery';
import { normalizeThemeStyle } from '../lib/theme-style';
import {
  applyVisualTheme,
  normalizeSavedCustomVisualThemes,
  normalizeVisualTheme,
} from '../lib/themes';
import {
  type AnyTonePreset,
  clampOptionalToneLoudness,
  clampShakeWindowSec,
  clampToneDuckPercent,
  clampWarningLeadSec,
  duckAudioElement,
  duckPercentToVolumeRatio,
  getToneDurationMs,
  normalizeSingleTonePreset,
  normalizeTonePreset,
  playTone,
  resolveToneLoudness,
  shouldTriggerSleepWarning,
  type ToneEvent,
} from '../lib/tones';
import { clampVolumeBoostDb, MAX_VOLUME_BOOST_DB, MIN_VOLUME_BOOST_DB } from '../lib/volume-boost';
import {
  DOWNLOAD_COMPLETED_EVENT,
  DOWNLOAD_DELETED_EVENT,
  PENDING_SYNC_CHANGED_EVENT,
} from './DownloadsContext';
import { useBookmarks } from './player/useBookmarks';
import { useMediaSessionAndHotkeys } from './player/useMediaSessionAndHotkeys';
import { usePlaybackHistory } from './player/usePlaybackHistory';
import { useSleepTimer } from './player/useSleepTimer';
import { useWebAudioPipeline } from './player/useWebAudioPipeline';

let offlineDbPromise: Promise<typeof import('../lib/offline-db')> | null = null;
const loadOfflineDb = () => (offlineDbPromise ??= import('../lib/offline-db'));
let webDownloadsPromise: Promise<typeof import('../lib/web-downloads')> | null = null;
const loadWebDownloads = () => (webDownloadsPromise ??= import('../lib/web-downloads'));

import {
  type ActiveListeningSession,
  generateUuid,
  MAX_SINGLE_DELTA_SEC,
  MIN_SESSION_PERSIST_SEC,
  type PlayerPreferencesPatch,
  SESSION_COALESCE_MS,
} from '../lib/player-preferences';
import type {
  BookDetail,
  Bookmark,
  Chapter,
  PlaybackPositionHistoryEntry,
  PlaybackPositionHistoryReason,
  PlayerPreferences,
  Progress,
} from '../types/api';

export type { PlayerPreferencesPatch, SleepTimerMode };

import {
  clampPageTransitionMs,
  clampSkipSeconds,
  clampSleepMinutes,
  normalizePreferences,
  normalizeShakeIntensity,
  normalizeSleepTimerKind,
  pickMostRecentProgress,
  RATE_STORAGE_KEY,
  readStoredNumber,
  readStoredPreferences,
  resolveActivePositionSec,
  resolveServerPreferencesForClient,
  sleepTimerModeFromPrefs,
  toNativeBridgePreferencesPayload,
  toNetworkPreferencesPatch,
  VOL_STORAGE_KEY,
  VOLUME_BOOST_STORAGE_KEY,
  writeStoredPreferences,
} from './player/preferences';
import type {
  PlayBookOptions,
  PlaybackSource,
  PlayerContextValue,
  PlayerStateContextValue,
  PlayerTimeContextValue,
} from './player/types';

export {
  clampPageTransitionMs,
  type PlaybackSource,
  type PlayerStateContextValue,
  type PlayerTimeContextValue,
  resolveActivePositionSec,
};

const PlayerStateContext = createContext<PlayerStateContextValue | null>(null);
const PlayerTimeContext = createContext<PlayerTimeContextValue | null>(null);
const EMPTY_BOOKMARKS: Bookmark[] = [];

export function PlayerProvider({ children }: { children: ReactNode }) {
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
  const [prefs, setPrefsState] = useState(() => readStoredPreferences());
  const [autoNormalizeEnabled, setAutoNormalizeEnabledState] = useState(
    () => prefs.autoNormalizeEnabled
  );
  const [hasBookAutoNormalizeOverride, setHasBookAutoNormalizeOverride] = useState(false);
  const autoNormalizeEnabledRef = useRef(autoNormalizeEnabled);
  autoNormalizeEnabledRef.current = autoNormalizeEnabled;
  const [drcEnabled, setDrcEnabledState] = useState(() => prefs.drcEnabled);
  const [hasBookDrcOverride, setHasBookDrcOverride] = useState(false);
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
  const initialProgressMs = initialStandby?.book.progress
    ? Date.parse(
        initialStandby.book.progress.clientUpdatedAt || initialStandby.book.progress.serverUpdatedAt
      )
    : Number.NaN;
  const lastLocalProgressMsRef = useRef<number | null>(
    Number.isFinite(initialProgressMs) ? initialProgressMs : null
  );
  const applyRemoteProgressRef = useRef<(remote: Progress) => void>(() => {});
  const sleepWarningFiredKeyRef = useRef<string | null>(null);
  const sleepTimerExpiredJustNowRef = useRef(false);
  const lastChapterIdRef = useRef<string | null>(null);
  const listenersRef = useRef<Set<(p: Progress) => void>>(new Set());
  const listeningSessionRef = useRef<ActiveListeningSession | null>(null);
  const playbackRateRef = useRef(playbackRate);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const prefsRef = useRef(prefs);
  const prefsVersionRef = useRef(0);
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
  prefsRef.current = prefs;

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
    trackIndexRef,
    currentTimeRef,
    isPlayingRef,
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
        | 'sleep_timer_shake_reset',
      extra?: { sleepTimerLabel?: string | null; remainingSecBeforeReset?: number | null }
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
    setSleepMinutes,
    setSleepDurationSec,
    setSleepEndOfChapter,
  } = useSleepTimer({
    initialPrefs: prefs,
    prefsRef,
    audioRef,
    isPlayingRef,
    timeGateRef,
    sleepWarningFiredKeyRef,
    sleepTimerExpiredJustNowRef,
    actionsRef: sleepTimerActionsRef,
  });

  const hydrateDefaultEqFromServerPrefs = useCallback(
    (serverPrefs: {
      eqPreset?: string | null;
      eqBands?: unknown;
      defaultPlaybackRate?: number | null;
      defaultVolumeBoostDb?: number | null;
    }) => {
      if (
        typeof serverPrefs.defaultPlaybackRate === 'number' &&
        Number.isFinite(serverPrefs.defaultPlaybackRate)
      ) {
        const clampedRate = Math.max(0.5, Math.min(3, serverPrefs.defaultPlaybackRate));
        const snappedRate = Math.round(clampedRate * 40) / 40;
        setDefaultPlaybackRateState(snappedRate);
        try {
          localStorage.setItem(RATE_STORAGE_KEY, String(snappedRate));
        } catch {
          // ignore
        }
        if (!hasBookRateOverrideRef.current) {
          setPlaybackRateState(snappedRate);
          const nativeBridge = getNativeBridge();
          if (nativeBridge) {
            nativeBridge.setPlaybackRate(snappedRate);
          } else if (audioRef.current) {
            audioRef.current.playbackRate = snappedRate;
          }
        }
      }
      if (
        typeof serverPrefs.defaultVolumeBoostDb === 'number' &&
        Number.isFinite(serverPrefs.defaultVolumeBoostDb)
      ) {
        const clampedBoost = clampVolumeBoostDb(serverPrefs.defaultVolumeBoostDb);
        setDefaultVolumeBoostDbState(clampedBoost);
        try {
          localStorage.setItem(VOLUME_BOOST_STORAGE_KEY, String(clampedBoost));
        } catch {
          // ignore
        }
        if (!hasBookBoostOverrideRef.current) {
          setVolumeBoostDbState(clampedBoost);
          const nativeBridge = getNativeBridge();
          if (nativeBridge) {
            nativeBridge.setVolumeBoost?.(clampedBoost);
          }
        }
      }
      if (typeof serverPrefs.eqPreset !== 'string') return;
      const nextPreset = normalizeEqPreset(serverPrefs.eqPreset);
      const rawBands = Array.isArray(serverPrefs.eqBands)
        ? normalizeEqBands(serverPrefs.eqBands)
        : getPresetBands(nextPreset, [...DEFAULT_EQ_BANDS]);
      const nextBands = nextPreset === 'custom' ? rawBands : getPresetBands(nextPreset, rawBands);
      setDefaultEqPresetState(nextPreset);
      setDefaultEqBandsState(nextBands);
      try {
        localStorage.setItem('audiobook_eq_preset', nextPreset);
        localStorage.setItem('audiobook_eq_bands', JSON.stringify(nextBands));
      } catch {
        // ignore
      }
      getNativeBridge()?.updatePreferences(
        JSON.stringify({ eqPreset: nextPreset, eqBands: nextBands })
      );
      if (!hasBookEqOverrideRef.current) {
        setEqPresetState(nextPreset);
        setEqBandsState(nextBands);
        applyActiveEqRef.current(nextPreset, nextBands);
      }
    },
    []
  );

  // Hydrate per-user player preferences from server on mount (deferred slightly so library books load first)
  useEffect(() => {
    let active = true;
    const versionAtStart = prefsVersionRef.current;
    const timer = window.setTimeout(() => {
      if (!active) return;
      api
        .getPreferences()
        .then((serverPrefs) => {
          if (!active || prefsVersionRef.current !== versionAtStart) return;
          const normalized = resolveServerPreferencesForClient(
            serverPrefs,
            prefsRef.current,
            isNativeAndroid()
          );
          prefsRef.current = normalized;
          setPrefsState(normalized);
          writeStoredPreferences(normalized);
          getNativeBridge()?.updatePreferences(
            JSON.stringify(toNativeBridgePreferencesPayload(normalized))
          );
          hydrateDefaultEqFromServerPrefs(serverPrefs);
        })
        .catch(() => {
          // Keep cached localStorage preferences if offline or transient error
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [hydrateDefaultEqFromServerPrefs]);

  const getCurrentOverallPos = useCallback((): number => {
    const activeBook = bookRef.current;
    if (!activeBook) return 0;
    const posSec = resolveActivePositionSec({
      useNativeBridge: Boolean(getNativeBridge()),
      isStandbyBook: isStandbyBookRef.current,
      audioCurrentTime: audioRef.current?.currentTime,
      fallbackCurrentTime: currentTimeRef.current,
    });
    return computeOverallPosition(activeBook.tracks, trackIndexRef.current, posSec);
  }, []);

  const commitListeningDelta = useCallback((pauseAfter = false) => {
    const s = listeningSessionRef.current;
    if (!s) return;
    const now = Date.now();
    if (s.playingSinceMs !== null) {
      const elapsedSec = Math.max(0, (now - s.playingSinceMs) / 1000);
      const safeDelta = Math.min(elapsedSec, MAX_SINGLE_DELTA_SEC);
      s.accumulatedSec += safeDelta;
      s.lastActivityMs = now;
      s.playingSinceMs = pauseAfter ? null : now;
    } else if (pauseAfter) {
      s.playingSinceMs = null;
    }
  }, []);

  const flushListeningSession = useCallback(
    async (opts?: { force?: boolean; keepalive?: boolean; clearAfter?: boolean }) => {
      if (isPreviewOnlyRef.current) return;
      const s = listeningSessionRef.current;
      if (!s) return;
      commitListeningDelta(Boolean(opts?.clearAfter));

      const totalSec = Math.round(s.accumulatedSec * 100) / 100;
      const shouldSend =
        totalSec >= MIN_SESSION_PERSIST_SEC && (opts?.force || totalSec - s.lastFlushedSec >= 10);

      if (shouldSend) {
        const payload = {
          bookId: s.bookId,
          startedAt: s.startedAtIso,
          endedAt: new Date().toISOString(),
          timeListeningSec: totalSec,
          startPositionSec: Number(s.startPositionSec.toFixed(2)),
          endPositionSec: Number(getCurrentOverallPos().toFixed(2)),
          playbackRate: playbackRateRef.current,
        };
        s.lastFlushedSec = totalSec;

        if (opts?.keepalive) {
          try {
            void fetch(`/api/stats/sessions/${s.id}`, {
              method: 'PUT',
              credentials: 'include',
              keepalive: true,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            });
          } catch {
            // ignore
          }
        } else {
          try {
            await api.upsertListeningSession(s.id, payload);
          } catch {
            const { savePendingSession } = await loadOfflineDb();
            await savePendingSession({ id: s.id, ...payload });
            window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
          }
        }
      }

      if (opts?.clearAfter) {
        listeningSessionRef.current = null;
      }
    },
    [commitListeningDelta, getCurrentOverallPos]
  );

  const ensureListeningSessionRunning = useCallback(() => {
    const activeBook = bookRef.current;
    if (!activeBook || isPreviewOnlyRef.current) return;
    const now = Date.now();
    const existing = listeningSessionRef.current;

    if (
      existing &&
      existing.bookId === activeBook.id &&
      now - existing.lastActivityMs <= SESSION_COALESCE_MS
    ) {
      if (existing.playingSinceMs === null) {
        existing.playingSinceMs = now;
      }
      existing.lastActivityMs = now;
      return;
    }

    // Flush any previous session from another book or expired idle gap
    if (existing) {
      void flushListeningSession({ force: true, clearAfter: true });
    }

    listeningSessionRef.current = {
      id: generateUuid(),
      bookId: activeBook.id,
      startedAtIso: new Date(now).toISOString(),
      startPositionSec: getCurrentOverallPos(),
      accumulatedSec: 0,
      playingSinceMs: now,
      lastActivityMs: now,
      lastFlushedSec: 0,
    };
  }, [flushListeningSession, getCurrentOverallPos]);

  const currentTrack = book?.tracks[currentTrackIndex] ?? book?.tracks[0] ?? null;
  const activeChapter =
    book && currentTrack ? findActiveChapter(book, currentTrack.id, currentTime) : null;
  const timeline = useMemo(() => buildBookTimeline(book), [book]);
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
    setBook((prev) =>
      prev && prev.id === enriched.bookId ? { ...prev, progress: enriched } : prev
    );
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
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {});
        }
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

      const track = activeBook.tracks[trackIndexRef.current];
      const trackId = opts?.overrideTrackId ?? track?.id ?? null;
      const isFinished = opts?.isFinished ?? false;
      const updatedAt = new Date().toISOString();
      const roundedPos = Number(pos.toFixed(2));

      if (audio.paused) {
        hasUnsyncedLocalChangeRef.current = false;
      }
      const updatedAtMs = Date.parse(updatedAt);
      if (Number.isFinite(updatedAtMs)) {
        lastLocalProgressMsRef.current = updatedAtMs;
      }

      void loadOfflineDb().then(({ updateOfflineBookProgress }) =>
        updateOfflineBookProgress(activeBook.id, {
          bookId: activeBook.id,
          trackId,
          positionSec: roundedPos,
          isFinished,
          finishedAt: isFinished ? updatedAt : null,
          clientUpdatedAt: updatedAt,
          serverUpdatedAt: updatedAt,
        })
      );

      try {
        const res = await api.putProgress(activeBook.id, {
          trackId,
          positionSec: roundedPos,
          isFinished,
          ...(opts?.creditDuration !== undefined ? { creditDuration: opts.creditDuration } : {}),
          updatedAt,
        });
        notifyProgressListeners(res.progress);

        const serverMs = Date.parse(res.progress.clientUpdatedAt || res.progress.serverUpdatedAt);
        if (Number.isFinite(serverMs)) {
          lastLocalProgressMsRef.current = serverMs;
        }

        // If another device (e.g., phone) had newer progress, adopt it when paused
        if (!res.applied && audio.paused) {
          applyRemoteProgressRef.current(res.progress);
        }
      } catch {
        const { savePendingProgress } = await loadOfflineDb();
        await savePendingProgress({
          bookId: activeBook.id,
          trackId,
          positionSec: roundedPos,
          isFinished,
          creditDuration: opts?.creditDuration,
          updatedAt,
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
        if (!audio.paused) {
          suppressNextPauseHistoryRef.current = true;
          audio.pause();
        }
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
        const sameSource =
          loadedStreamUrlRef.current === track.streamUrl &&
          activeObjectUrlRef.current === null &&
          audio.readyState >= 1 &&
          !audio.error;

        setPlaybackSource('stream');
        if (!sameSource) {
          if (!audio.paused) {
            suppressNextPauseHistoryRef.current = true;
            audio.pause();
          }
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

  const playBook = useCallback(
    async (bookId: string, options: PlayBookOptions = {}) => {
      const playGen = ++playBookGenRef.current;
      cancelStreamRecovery();
      const wasStandby = isStandbyBookRef.current;
      isStandbyBookRef.current = false;
      isPreviewOnlyRef.current = false;
      setIsPreviewOnly(false);
      isCachedStandbyRef.current = false;
      setUserClosed(false);
      setPlaybackError(null);
      const nativeBridge = getNativeBridge();
      if (nativeBridge) {
        let freshBook: BookDetail | null = null;
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          try {
            freshBook = await api.getBook(bookId);
          } catch {
            freshBook = null;
          }
        }
        if (!freshBook) {
          // Offline fallback: hydrate from native DownloadStore so mini-player & Play/Pause update immediately
          const offlineBook = getNativeOfflineBookDetail(bookId);
          if (offlineBook) {
            bookRef.current = offlineBook;
            setBook(offlineBook);
            syncBookmarksForBook(offlineBook.id, offlineBook.bookmarks);
            let targetTrackIndex = 0;
            let startSec = 0;
            if (options.trackId) {
              const idx = offlineBook.tracks.findIndex((t) => t.id === options.trackId);
              if (idx !== -1) targetTrackIndex = idx;
              startSec = options.positionSec ?? 0;
            } else if (options.positionSec !== undefined) {
              startSec = options.positionSec;
            } else if (offlineBook.progress && !offlineBook.progress.isFinished) {
              if (offlineBook.progress.trackId) {
                const idx = offlineBook.tracks.findIndex(
                  (t) => t.id === offlineBook.progress!.trackId
                );
                if (idx !== -1) targetTrackIndex = idx;
              }
              startSec = offlineBook.progress.positionSec ?? 0;
            }
            const targetTrack = offlineBook.tracks[targetTrackIndex] ?? offlineBook.tracks[0];
            trackIndexRef.current = targetTrackIndex;
            setCurrentTrackIndex(targetTrackIndex);
            currentTimeRef.current = startSec;
            timeGateRef.current!.clearPendingTime();
            setCurrentTime(startSec);
            setDuration(targetTrack?.durationSec || offlineBook.durationSec || 0);
          }
          pendingNativeBookRef.current = { bookId, untilMs: Date.now() + 8000 };
          nativeBridge.playBook(
            bookId,
            options.trackId ?? '',
            options.positionSec ?? 0,
            options.autoplay ?? true
          );
          return;
        }
        if (freshBook.tracks.length === 0) {
          const isLocallyDownloaded = Boolean(
            getNativeDownloadsSnapshot()?.items.some(
              (item) => item.bookId === bookId && item.status === 'downloaded'
            )
          );
          if (isLocallyDownloaded) {
            const offlineBook = getNativeOfflineBookDetail(bookId);
            if (offlineBook) {
              bookRef.current = offlineBook;
              setBook(offlineBook);
              syncBookmarksForBook(offlineBook.id, offlineBook.bookmarks);
            }
            pendingNativeBookRef.current = { bookId, untilMs: Date.now() + 8000 };
            nativeBridge.playBook(
              bookId,
              options.trackId ?? '',
              options.positionSec ?? 0,
              options.autoplay ?? true
            );
            return;
          }
          setPlaybackError('No playable audio files found for this book.');
          return;
        }
        bookRef.current = freshBook;
        setBook(freshBook);
        syncBookmarksForBook(freshBook.id, freshBook.bookmarks);

        const hasExplicitTarget = Boolean(options.trackId) || options.positionSec !== undefined;
        let targetTrackIndex = 0;
        let startSec = 0;
        if (options.trackId) {
          const idx = freshBook.tracks.findIndex((t) => t.id === options.trackId);
          if (idx !== -1) targetTrackIndex = idx;
          startSec = options.positionSec ?? 0;
        } else if (options.positionSec !== undefined) {
          startSec = options.positionSec;
        } else if (freshBook.progress && !freshBook.progress.isFinished) {
          if (freshBook.progress.trackId) {
            const idx = freshBook.tracks.findIndex((t) => t.id === freshBook.progress!.trackId);
            if (idx !== -1) targetTrackIndex = idx;
          }
          startSec = freshBook.progress.positionSec ?? 0;
        }
        const targetTrack = freshBook.tracks[targetTrackIndex] ?? freshBook.tracks[0]!;
        trackIndexRef.current = targetTrackIndex;
        setCurrentTrackIndex(targetTrackIndex);
        currentTimeRef.current = startSec;
        timeGateRef.current!.clearPendingTime();
        setCurrentTime(startSec);
        setDuration(targetTrack.durationSec || 0);
        pendingNativeBookRef.current = { bookId, untilMs: Date.now() + 8000 };
        // When no explicit position was requested, let native service reconcile server + offline progress
        nativeBridge.playBook(
          bookId,
          hasExplicitTarget ? targetTrack.id : '',
          hasExplicitTarget ? startSec : 0,
          options.autoplay ?? true
        );
        return;
      }

      if (!nativeBridge && (options.autoplay ?? true)) {
        unlockAudioForGesture();
      }

      // Flush current book progress & listening session before switching books,
      // bounding the wait so a slow or flaky network never stalls switching books.
      if (!wasStandby && bookRef.current && bookRef.current.id !== bookId) {
        if (audioRef.current && !audioRef.current.paused && !isPreviewOnlyRef.current) {
          recordPositionHistoryRef.current('pause');
        }
        await awaitWithTimeoutBound(
          Promise.all([
            flushListeningSession({ force: true, clearAfter: true }),
            syncProgressNow({ requireActiveOrDirty: true }),
          ]),
          1500
        );
        if (playGen !== playBookGenRef.current) return;
      }

      // Fetch fresh book detail online, or start immediately from locally downloaded metadata
      // (avoiding multi-second stalls on lie-fi / flaky connections).
      const { getOfflineBook, getPendingProgress, reconcileBookProgress } = await loadOfflineDb();
      if (playGen !== playBookGenRef.current) return;
      const offline = await getOfflineBook(bookId);
      if (playGen !== playBookGenRef.current) return;
      let serverBook: BookDetail | null = null;
      if (offline && offline.detail.tracks.length > 0) {
        // When online, briefly check the server for fresher cross-device progress before starting
        // playback, while bounding wait time so offline/lie-fi playback never stalls.
        serverBook = await fetchServerBookWithTimeout({
          isOnline: typeof navigator === 'undefined' || navigator.onLine !== false,
          timeoutMs: 1500,
          fetchBook: () => api.getBook(bookId),
          onLateSuccess: (fresh) => {
            const { usingOfflineTimeline: freshOfflineTimeline } = resolvePlaybackBookDetail(
              fresh,
              offline.detail
            );
            if (!freshOfflineTimeline) {
              void loadWebDownloads().then(({ refreshOfflineBookMetadata }) =>
                refreshOfflineBookMetadata(bookId, fresh)
              );
            }
          },
        });
      } else {
        try {
          serverBook = await api.getBook(bookId);
        } catch (err) {
          if (!offline) throw err;
        }
      }
      if (playGen !== playBookGenRef.current) return;

      const { detail: resolvedBook, usingOfflineTimeline } = resolvePlaybackBookDetail(
        serverBook,
        offline?.detail ?? null
      );
      if (!resolvedBook || resolvedBook.tracks.length === 0) {
        setPlaybackError('No playable audio files found for this book.');
        return;
      }

      if (serverBook && offline && !usingOfflineTimeline) {
        void loadWebDownloads().then(({ refreshOfflineBookMetadata }) =>
          refreshOfflineBookMetadata(bookId, serverBook)
        );
      }

      let freshBook = resolvedBook;

      const pendingProg = await getPendingProgress(bookId);
      if (playGen !== playBookGenRef.current) return;
      const effectiveProgress = reconcileBookProgress(freshBook.progress, pendingProg);
      if (effectiveProgress !== freshBook.progress) {
        freshBook = { ...freshBook, progress: effectiveProgress };
      }

      let targetTrackIndex = 0;
      let startSec = 0;

      if (options.trackId) {
        const idx = freshBook.tracks.findIndex((t) => t.id === options.trackId);
        if (idx !== -1) targetTrackIndex = idx;
        startSec = options.positionSec ?? 0;
        hasUnsyncedLocalChangeRef.current = true;
        lastLocalProgressMsRef.current = Date.now();
      } else if (options.positionSec !== undefined) {
        startSec = options.positionSec;
        hasUnsyncedLocalChangeRef.current = true;
        lastLocalProgressMsRef.current = Date.now();
      } else if (freshBook.progress && !freshBook.progress.isFinished) {
        if (freshBook.progress.trackId) {
          const idx = freshBook.tracks.findIndex((t) => t.id === freshBook.progress!.trackId);
          if (idx !== -1) targetTrackIndex = idx;
        }
        startSec = freshBook.progress.positionSec ?? 0;
        hasUnsyncedLocalChangeRef.current = false;
        const effMs = Date.parse(
          freshBook.progress.clientUpdatedAt || freshBook.progress.serverUpdatedAt
        );
        lastLocalProgressMsRef.current = Number.isFinite(effMs) ? effMs : null;
        if (
          (options.autoplay ?? true) &&
          prefsRef.current.smartRewindEnabled &&
          Number.isFinite(effMs) &&
          startSec > 0
        ) {
          const activeTrack = freshBook.tracks[targetTrackIndex];
          const activeCh = activeTrack
            ? findActiveChapter(freshBook, activeTrack.id, startSec)
            : null;
          const rewound = computeSmartRewind({
            elapsedMs: Date.now() - effMs,
            maxRewindSec: prefsRef.current.smartRewindMaxSec,
            currentPositionSec: startSec,
            chapterStartSec: activeCh?.startSec ?? null,
          });
          if (rewound.rewindSec > 0) {
            startSec = rewound.targetPositionSec;
          }
        }
        lastPausedAtMsRef.current = null;
        manualSeekSincePauseRef.current = false;
      } else {
        hasUnsyncedLocalChangeRef.current = false;
        const effMs = freshBook.progress
          ? Date.parse(freshBook.progress.clientUpdatedAt || freshBook.progress.serverUpdatedAt)
          : Number.NaN;
        lastLocalProgressMsRef.current = Number.isFinite(effMs) ? effMs : null;
      }

      await loadTrackIntoAudio(freshBook, targetTrackIndex, startSec, options.autoplay ?? true);
    },
    [
      flushListeningSession,
      loadTrackIntoAudio,
      setUserClosed,
      syncBookmarksForBook,
      syncProgressNow,
    ]
  );

  const playPreviewBook = useCallback(
    async (previewBook: BookDetail, options: { autoplay?: boolean } = {}) => {
      if (previewBook.tracks.length === 0) return;
      playBookGenRef.current += 1;

      const wasStandby = isStandbyBookRef.current;
      isStandbyBookRef.current = false;
      isCachedStandbyRef.current = false;
      setUserClosed(false);
      setBookmarkReturnPosition(null);

      // Flush any previous library book's progress & listening session before switching to preview
      if (bookRef.current && !isPreviewOnlyRef.current && !wasStandby) {
        await flushListeningSession({ force: true, clearAfter: true });
        await syncProgressNow({ requireActiveOrDirty: true });
      }

      // Pause native Android player if it was playing a library book
      const nativeBridge = getNativeBridge();
      if (nativeBridge && isPlayingRef.current) {
        try {
          nativeBridge.togglePlay();
        } catch {
          // ignore
        }
      }

      isPreviewOnlyRef.current = true;
      setIsPreviewOnly(true);
      hasUnsyncedLocalChangeRef.current = false;
      lastLocalProgressMsRef.current = null;
      lastPausedAtMsRef.current = null;
      manualSeekSincePauseRef.current = false;

      await loadTrackIntoAudio(previewBook, 0, 0, options.autoplay ?? true);
    },
    [flushListeningSession, loadTrackIntoAudio, setUserClosed, syncProgressNow]
  );

  const activateStandbyBook = useCallback(
    async (trackIndex: number, startSec: number, autoplay: boolean) => {
      const activeBook = bookRef.current;
      if (!activeBook) return;
      const clampedIdx = Math.max(0, Math.min(trackIndex, activeBook.tracks.length - 1));
      const track = activeBook.tracks[clampedIdx] ?? activeBook.tracks[0];
      if (!track) return;
      isStandbyBookRef.current = false;
      isCachedStandbyRef.current = false;
      await playBook(activeBook.id, {
        trackId: track.id,
        positionSec: startSec,
        autoplay,
      });
    },
    [playBook]
  );

  const togglePlay = useCallback(async () => {
    if (isStandbyBookRef.current && bookRef.current) {
      await playBook(bookRef.current.id, { autoplay: true });
      return;
    }
    const nativeBridge = getNativeBridge();
    if (nativeBridge && !isPreviewOnlyRef.current) {
      nativeBridge.togglePlay();
      return;
    }
    const audio = audioRef.current;
    if (!audio || !bookRef.current) return;

    if (audio.paused) {
      unlockAudioForGesture();
      cancelStreamRecovery();
      setPlaybackError(null);
      await ensureFreshSession();
      const activeBook = bookRef.current;
      if (!activeBook || !audio.paused) return;

      // Reconcile fresher remote progress (e.g. from phone) before resuming paused playback
      if (!isPreviewOnlyRef.current) {
        try {
          const { getPendingProgress, reconcileBookProgress } = await loadOfflineDb();
          const [fresh, pendingProg] = await Promise.all([
            api.getBook(activeBook.id),
            getPendingProgress(activeBook.id),
          ]);
          if (bookRef.current?.id === activeBook.id && audio.paused) {
            syncBookmarksForBook(activeBook.id, fresh.bookmarks);
            const effective = reconcileBookProgress(fresh.progress, pendingProg);
            const localTrack = activeBook.tracks[trackIndexRef.current];
            const localPos =
              pendingSeekRef.current ??
              (audio.readyState >= 1 && !audio.error ? audio.currentTime : currentTimeRef.current);
            const decision = resolveResumeProgressDecision({
              localTrackId: localTrack?.id ?? null,
              localPositionSec: localPos,
              hasUnsyncedLocalChange: hasUnsyncedLocalChangeRef.current,
              localUpdatedAtMs: lastLocalProgressMsRef.current,
              serverProgress: effective,
            });
            if (decision.action === 'adopt_server') {
              if (effective) {
                notifyProgressListeners(effective);
                const effMs = Date.parse(effective.clientUpdatedAt || effective.serverUpdatedAt);
                if (Number.isFinite(effMs)) {
                  lastLocalProgressMsRef.current = effMs;
                }
              }
              let targetIdx = 0;
              if (decision.trackId) {
                const idx = fresh.tracks.findIndex((t) => t.id === decision.trackId);
                if (idx !== -1) targetIdx = idx;
              }
              hasUnsyncedLocalChangeRef.current = false;
              await loadTrackIntoAudio(fresh, targetIdx, decision.positionSec, true);
              return;
            }
          }
        } catch {
          // Offline or transient network error: proceed with local playback
        }
      }

      // Guard against unloaded/evicted <audio> restarting at 0:00
      const smartRewindRefMs = lastPausedAtMsRef.current ?? lastLocalProgressMsRef.current;
      const shouldApplySmartRewind =
        prefsRef.current.smartRewindEnabled &&
        !manualSeekSincePauseRef.current &&
        smartRewindRefMs !== null;
      lastPausedAtMsRef.current = null;
      manualSeekSincePauseRef.current = false;

      if (audio.readyState < 1 || audio.error) {
        let resumePos = pendingSeekRef.current ?? currentTimeRef.current;
        if (shouldApplySmartRewind && resumePos > 0) {
          const activeTrack = activeBook.tracks[trackIndexRef.current];
          const activeCh = activeTrack
            ? findActiveChapter(activeBook, activeTrack.id, resumePos)
            : null;
          const rewound = computeSmartRewind({
            elapsedMs: Date.now() - smartRewindRefMs,
            maxRewindSec: prefsRef.current.smartRewindMaxSec,
            currentPositionSec: resumePos,
            chapterStartSec: activeCh?.startSec ?? null,
          });
          if (rewound.rewindSec > 0) {
            resumePos = rewound.targetPositionSec;
          }
        }
        await loadTrackIntoAudio(activeBook, trackIndexRef.current, resumePos, true);
        return;
      }

      if (shouldApplySmartRewind) {
        const currentPos = pendingSeekRef.current ?? audio.currentTime;
        if (currentPos > 0) {
          const activeTrack = activeBook.tracks[trackIndexRef.current];
          const activeCh = activeTrack
            ? findActiveChapter(activeBook, activeTrack.id, currentPos)
            : null;
          const rewound = computeSmartRewind({
            elapsedMs: Date.now() - smartRewindRefMs,
            maxRewindSec: prefsRef.current.smartRewindMaxSec,
            currentPositionSec: currentPos,
            chapterStartSec: activeCh?.startSec ?? null,
          });
          if (rewound.rewindSec > 0) {
            audio.currentTime = rewound.targetPositionSec;
            currentTimeRef.current = rewound.targetPositionSec;
            setCurrentTime(rewound.targetPositionSec);
          }
        }
      }

      const loadGen = audioLoadGenRef.current;
      try {
        await audio.play();
      } catch (err) {
        if (loadGen !== audioLoadGenRef.current) return;
        setIsPlaying(false);
        setIsBuffering(false);
        if (!audio.error && !isBenignPlayRejection(err)) {
          setPlaybackError(
            classifyPlaybackError({
              mediaErrorCode: null,
              isOfflineBlob: activeObjectUrlRef.current !== null,
            })
          );
        }
      }
    } else {
      cancelStreamRecovery();
      lastPausedAtMsRef.current = Date.now();
      manualSeekSincePauseRef.current = false;
      audio.pause();
    }
  }, [
    cancelStreamRecovery,
    loadTrackIntoAudio,
    notifyProgressListeners,
    playBook,
    syncBookmarksForBook,
  ]);

  const seek = useCallback(
    (seconds: number) => {
      recordPositionHistoryRef.current('seek');
      if (audioRef.current?.paused) {
        manualSeekSincePauseRef.current = true;
      }
      if (isStandbyBookRef.current && bookRef.current) {
        const track = bookRef.current.tracks[trackIndexRef.current];
        const maxDur = track?.durationSec ?? duration;
        const clamped = Math.max(0, Math.min(seconds, maxDur || seconds));
        currentTimeRef.current = clamped;
        timeGateRef.current!.clearPendingTime();
        setCurrentTime(clamped);
        void activateStandbyBook(trackIndexRef.current, clamped, false);
        return;
      }
      const nativeBridge = getNativeBridge();
      if (nativeBridge && !isPreviewOnlyRef.current) {
        nativeBridge.seek(Math.max(0, seconds));
        return;
      }
      const audio = audioRef.current;
      const activeBook = bookRef.current;
      if (!audio) return;
      const maxDur = Number.isFinite(audio.duration) ? audio.duration : duration;
      const clamped = Math.max(0, Math.min(seconds, maxDur || seconds));
      if (audio.readyState < 1 || audio.error) {
        pendingSeekRef.current = clamped;
      } else {
        if (pendingSeekRef.current !== null) {
          pendingSeekRef.current = clamped;
        }
        audio.currentTime = clamped;
      }
      currentTimeRef.current = clamped;
      timeGateRef.current!.clearPendingTime();
      setCurrentTime(clamped);
      const track = activeBook?.tracks[trackIndexRef.current];
      if (activeBook && track) {
        const ch = findActiveChapter(activeBook, track.id, clamped);
        lastChapterIdRef.current = ch?.id ?? null;
      }
      hasUnsyncedLocalChangeRef.current = true;
      lastLocalProgressMsRef.current = Date.now();
      void syncProgressNow({ overridePosition: clamped });
    },
    [activateStandbyBook, duration, syncProgressNow]
  );

  const selectTrack = useCallback(
    async (trackIndex: number, startSec = 0, autoplay = true) => {
      if (isStandbyBookRef.current && bookRef.current) {
        await activateStandbyBook(trackIndex, startSec, autoplay);
        return;
      }
      const nativeBridge = getNativeBridge();
      if (nativeBridge && !isPreviewOnlyRef.current) {
        nativeBridge.selectTrack(trackIndex, startSec, autoplay);
        return;
      }
      const activeBook = bookRef.current;
      if (!activeBook || trackIndex < 0 || trackIndex >= activeBook.tracks.length) return;
      cancelStreamRecovery();
      await loadTrackIntoAudio(activeBook, trackIndex, startSec, autoplay, {
        suppressPlayPauseHistory: true,
      });
      const track = activeBook.tracks[trackIndex];
      if (track) {
        hasUnsyncedLocalChangeRef.current = true;
        lastLocalProgressMsRef.current = Date.now();
        void syncProgressNow({ overrideTrackId: track.id, overridePosition: startSec });
      }
    },
    [activateStandbyBook, loadTrackIntoAudio, syncProgressNow]
  );

  const seekOverall = useCallback(
    (overallSeconds: number) => {
      recordPositionHistoryRef.current('seek');
      if (isStandbyBookRef.current && bookRef.current) {
        const activeBook = bookRef.current;
        const resolved = resolveBookPosition(
          activeBook.tracks,
          Math.max(0, overallSeconds),
          activeBook.durationSec
        );
        if (!resolved) return;
        trackIndexRef.current = resolved.trackIndex;
        setCurrentTrackIndex(resolved.trackIndex);
        currentTimeRef.current = resolved.trackPositionSec;
        timeGateRef.current!.clearPendingTime();
        setCurrentTime(resolved.trackPositionSec);
        const targetTrack = activeBook.tracks[resolved.trackIndex];
        if (targetTrack) setDuration(targetTrack.durationSec || 0);
        void activateStandbyBook(resolved.trackIndex, resolved.trackPositionSec, false);
        return;
      }
      const nativeBridge = getNativeBridge();
      if (nativeBridge && !isPreviewOnlyRef.current) {
        nativeBridge.seekOverall(Math.max(0, overallSeconds));
        return;
      }
      if ((isNativeAndroid() && !isPreviewOnlyRef.current) || isStandbyBookRef.current) return;
      const activeBook = bookRef.current;
      const audio = audioRef.current;
      if (!activeBook || !audio) return;

      const resolved = resolveBookPosition(
        activeBook.tracks,
        overallSeconds,
        activeBook.durationSec
      );
      if (!resolved) return;

      if (resolved.trackIndex === trackIndexRef.current) {
        seek(resolved.trackPositionSec);
      } else {
        const wasPlaying = !audio.paused;
        void selectTrack(resolved.trackIndex, resolved.trackPositionSec, wasPlaying);
      }
    },
    [activateStandbyBook, seek, selectTrack]
  );

  const skip = useCallback(
    (deltaSeconds: number) => {
      recordPositionHistoryRef.current('skip');
      if (isStandbyBookRef.current && bookRef.current) {
        seekOverall(Math.max(0, getCurrentOverallPos() + deltaSeconds));
        return;
      }
      const nativeBridge = getNativeBridge();
      if (nativeBridge && !isPreviewOnlyRef.current) {
        nativeBridge.skip(deltaSeconds);
        return;
      }
      const audio = audioRef.current;
      const activeBook = bookRef.current;
      if (!audio || !activeBook) return;
      if (activeBook.tracks.length > 1) {
        seekOverall(getCurrentOverallPos() + deltaSeconds);
      } else {
        seek(audio.currentTime + deltaSeconds);
      }
    },
    [getCurrentOverallPos, seek, seekOverall]
  );

  const selectChapter = useCallback(
    async (chapter: Chapter) => {
      const activeBook = bookRef.current;
      if (!activeBook) return;
      if (isStandbyBookRef.current) {
        const idx = activeBook.tracks.findIndex((t) => t.id === chapter.trackId);
        if (idx === -1) return;
        await activateStandbyBook(idx, chapter.startSec, true);
        return;
      }
      const nativeBridge = getNativeBridge();
      if (nativeBridge && !isPreviewOnlyRef.current) {
        nativeBridge.selectChapter(chapter.id, true);
        return;
      }
      const idx = activeBook.tracks.findIndex((t) => t.id === chapter.trackId);
      if (idx === -1) return;
      await selectTrack(idx, chapter.startSec, true);
    },
    [activateStandbyBook, selectTrack]
  );

  const selectTimelineChapter = useCallback(
    async (chapter: TimelineChapter, autoplay = true) => {
      if (isStandbyBookRef.current && bookRef.current) {
        await activateStandbyBook(chapter.trackIndex, chapter.trackStartSec, autoplay);
        return;
      }
      const nativeBridge = getNativeBridge();
      if (nativeBridge && !isPreviewOnlyRef.current) {
        nativeBridge.selectTrack(chapter.trackIndex, chapter.trackStartSec, autoplay);
        return;
      }
      await selectTrack(chapter.trackIndex, chapter.trackStartSec, autoplay);
    },
    [activateStandbyBook, selectTrack]
  );

  const nextTrack = useCallback(async () => {
    const nativeBridge = getNativeBridge();
    if (nativeBridge && !isPreviewOnlyRef.current) {
      nativeBridge.nextTrack();
      return;
    }
    const activeBook = bookRef.current;
    if (!activeBook) return;
    if (trackIndexRef.current + 1 < activeBook.tracks.length) {
      await selectTrack(trackIndexRef.current + 1, 0, true);
    }
  }, [selectTrack]);

  const prevTrack = useCallback(async () => {
    const nativeBridge = getNativeBridge();
    if (nativeBridge && !isPreviewOnlyRef.current) {
      nativeBridge.prevTrack();
      return;
    }
    const audio = audioRef.current;
    if (!audio || !bookRef.current) return;
    if (audio.currentTime > 5 || trackIndexRef.current === 0) {
      seek(0);
    } else {
      await selectTrack(trackIndexRef.current - 1, 0, true);
    }
  }, [seek, selectTrack]);

  const nextChapter = useCallback(async () => {
    recordPositionHistoryRef.current('chapter');
    if (isStandbyBookRef.current && bookRef.current) {
      const activeBook = bookRef.current;
      const tl = timelineRef.current;
      const track = activeBook.tracks[trackIndexRef.current];
      const { index: activeIdx } = findActiveTimelineChapter(tl, track?.id, currentTimeRef.current);
      const target = getNextChapterTarget(tl, activeIdx);
      if (!target) return;
      await activateStandbyBook(target.trackIndex, target.trackStartSec, false);
      return;
    }
    const nativeBridge = getNativeBridge();
    if (nativeBridge && !isPreviewOnlyRef.current) {
      nativeBridge.nextChapter();
      return;
    }
    const activeBook = bookRef.current;
    const audio = audioRef.current;
    if (!activeBook || !audio) return;
    const tl = timelineRef.current;
    const track = activeBook.tracks[trackIndexRef.current];
    const { index: activeIdx } = findActiveTimelineChapter(tl, track?.id, audio.currentTime || 0);
    const target = getNextChapterTarget(tl, activeIdx);
    if (!target) return;

    if (target.trackIndex === trackIndexRef.current) {
      seek(target.trackStartSec);
    } else {
      const wasPlaying = !audio.paused;
      await selectTrack(target.trackIndex, target.trackStartSec, wasPlaying);
    }
  }, [activateStandbyBook, seek, selectTrack]);

  const prevChapter = useCallback(async () => {
    recordPositionHistoryRef.current('chapter');
    if (isStandbyBookRef.current && bookRef.current) {
      const activeBook = bookRef.current;
      const tl = timelineRef.current;
      if (tl.chapters.length === 0) {
        await activateStandbyBook(trackIndexRef.current, 0, false);
        return;
      }
      const track = activeBook.tracks[trackIndexRef.current];
      const { index: activeIdx } = findActiveTimelineChapter(tl, track?.id, currentTimeRef.current);
      const target = getPrevChapterTarget(tl, activeIdx, getCurrentOverallPos());
      if (!target) return;
      await activateStandbyBook(target.chapter.trackIndex, target.chapter.trackStartSec, false);
      return;
    }
    const nativeBridge = getNativeBridge();
    if (nativeBridge) {
      nativeBridge.prevChapter();
      return;
    }
    const activeBook = bookRef.current;
    const audio = audioRef.current;
    if (!activeBook || !audio) return;
    const tl = timelineRef.current;
    if (tl.chapters.length === 0) {
      seek(0);
      return;
    }
    const track = activeBook.tracks[trackIndexRef.current];
    const { index: activeIdx } = findActiveTimelineChapter(tl, track?.id, audio.currentTime || 0);
    const target = getPrevChapterTarget(tl, activeIdx, getCurrentOverallPos());
    if (!target) return;

    if (target.chapter.trackIndex === trackIndexRef.current) {
      seek(target.chapter.trackStartSec);
    } else {
      const wasPlaying = !audio.paused;
      await selectTrack(target.chapter.trackIndex, target.chapter.trackStartSec, wasPlaying);
    }
  }, [activateStandbyBook, getCurrentOverallPos, seek, selectTrack]);

  const updatePreferences = useCallback((patch: PlayerPreferencesPatch) => {
    const sanitizedPatch: PlayerPreferencesPatch = {};
    if (patch.useChapterTrack !== undefined) {
      sanitizedPatch.useChapterTrack = Boolean(patch.useChapterTrack);
    }
    if (patch.showChapterSkipButtons !== undefined) {
      sanitizedPatch.showChapterSkipButtons = Boolean(patch.showChapterSkipButtons);
    }
    if (patch.rewindSec !== undefined) {
      sanitizedPatch.rewindSec = clampSkipSeconds(patch.rewindSec, prefsRef.current.rewindSec);
    }
    if (patch.forwardSec !== undefined) {
      sanitizedPatch.forwardSec = clampSkipSeconds(patch.forwardSec, prefsRef.current.forwardSec);
    }
    if (patch.smartRewindEnabled !== undefined) {
      sanitizedPatch.smartRewindEnabled = Boolean(patch.smartRewindEnabled);
    }
    if (patch.defaultPlaybackRate !== undefined) {
      const rate = Number(patch.defaultPlaybackRate);
      if (Number.isFinite(rate)) {
        sanitizedPatch.defaultPlaybackRate = Math.max(0.5, Math.min(3, Math.round(rate * 40) / 40));
      }
    }
    if (patch.defaultVolumeBoostDb !== undefined) {
      sanitizedPatch.defaultVolumeBoostDb = clampVolumeBoostDb(patch.defaultVolumeBoostDb);
    }
    if (patch.autoNormalizeEnabled !== undefined) {
      sanitizedPatch.autoNormalizeEnabled = Boolean(patch.autoNormalizeEnabled);
    }
    if (patch.drcEnabled !== undefined) {
      sanitizedPatch.drcEnabled = Boolean(patch.drcEnabled);
    }
    if (patch.smartRewindMaxSec !== undefined) {
      sanitizedPatch.smartRewindMaxSec = clampSmartRewindMaxSec(
        patch.smartRewindMaxSec,
        prefsRef.current.smartRewindMaxSec
      );
    }
    if (patch.sleepTimerKind !== undefined) {
      sanitizedPatch.sleepTimerKind = normalizeSleepTimerKind(patch.sleepTimerKind);
      if (sanitizedPatch.sleepTimerKind !== 'minutes') {
        sanitizedPatch.sleepTimerMinutes = null;
      }
    }
    if (patch.sleepTimerMinutes !== undefined) {
      sanitizedPatch.sleepTimerMinutes = clampSleepMinutes(patch.sleepTimerMinutes);
    }
    if (patch.shakeToResetSleepTimer !== undefined) {
      sanitizedPatch.shakeToResetSleepTimer = Boolean(patch.shakeToResetSleepTimer);
    }
    if (patch.shakeToResetIntensity !== undefined) {
      sanitizedPatch.shakeToResetIntensity = normalizeShakeIntensity(patch.shakeToResetIntensity);
    }
    if (patch.shakeToResetWindowSec !== undefined) {
      sanitizedPatch.shakeToResetWindowSec = clampShakeWindowSec(
        patch.shakeToResetWindowSec,
        prefsRef.current.shakeToResetWindowSec
      );
    }
    if (patch.sleepTimerResetToneEnabled !== undefined) {
      sanitizedPatch.sleepTimerResetToneEnabled = Boolean(patch.sleepTimerResetToneEnabled);
    }
    if (patch.sleepTimerResetTonePreset !== undefined) {
      sanitizedPatch.sleepTimerResetTonePreset = normalizeTonePreset(
        patch.sleepTimerResetTonePreset
      );
    }
    if (patch.sleepTimerResetToneLoudness !== undefined) {
      sanitizedPatch.sleepTimerResetToneLoudness = clampOptionalToneLoudness(
        patch.sleepTimerResetToneLoudness
      );
    }
    if (patch.sleepTimerResetToneDuckPercent !== undefined) {
      sanitizedPatch.sleepTimerResetToneDuckPercent = clampToneDuckPercent(
        patch.sleepTimerResetToneDuckPercent,
        prefsRef.current.sleepTimerResetToneDuckPercent
      );
    }
    if (patch.sleepTimerWarningToneEnabled !== undefined) {
      sanitizedPatch.sleepTimerWarningToneEnabled = Boolean(patch.sleepTimerWarningToneEnabled);
      sleepWarningFiredKeyRef.current = null;
    }
    if (patch.sleepTimerWarningLeadSec !== undefined) {
      sanitizedPatch.sleepTimerWarningLeadSec = clampWarningLeadSec(
        patch.sleepTimerWarningLeadSec,
        prefsRef.current.sleepTimerWarningLeadSec
      );
      sleepWarningFiredKeyRef.current = null;
    }
    if (patch.sleepTimerWarningTonePreset !== undefined) {
      sanitizedPatch.sleepTimerWarningTonePreset = normalizeTonePreset(
        patch.sleepTimerWarningTonePreset
      );
    }
    if (patch.sleepTimerWarningToneLoudness !== undefined) {
      sanitizedPatch.sleepTimerWarningToneLoudness = clampOptionalToneLoudness(
        patch.sleepTimerWarningToneLoudness
      );
    }
    if (patch.sleepTimerWarningToneDuckPercent !== undefined) {
      sanitizedPatch.sleepTimerWarningToneDuckPercent = clampToneDuckPercent(
        patch.sleepTimerWarningToneDuckPercent,
        prefsRef.current.sleepTimerWarningToneDuckPercent
      );
    }
    if (patch.headsetRewindToneEnabled !== undefined) {
      sanitizedPatch.headsetRewindToneEnabled = Boolean(patch.headsetRewindToneEnabled);
    }
    if (patch.headsetRewindTonePreset !== undefined) {
      sanitizedPatch.headsetRewindTonePreset = normalizeSingleTonePreset(
        patch.headsetRewindTonePreset
      );
    }
    if (patch.headsetRewindToneLoudness !== undefined) {
      sanitizedPatch.headsetRewindToneLoudness = clampOptionalToneLoudness(
        patch.headsetRewindToneLoudness
      );
    }
    if (patch.headsetRewindToneDuckPercent !== undefined) {
      sanitizedPatch.headsetRewindToneDuckPercent = clampToneDuckPercent(
        patch.headsetRewindToneDuckPercent,
        prefsRef.current.headsetRewindToneDuckPercent
      );
    }
    if (patch.pageTransitionMs !== undefined) {
      sanitizedPatch.pageTransitionMs = clampPageTransitionMs(
        patch.pageTransitionMs,
        prefsRef.current.pageTransitionMs
      );
    }
    if (patch.theme !== undefined) {
      sanitizedPatch.theme = normalizeVisualTheme(patch.theme, prefsRef.current.theme);
    }
    if (patch.customThemes !== undefined) {
      sanitizedPatch.customThemes = normalizeSavedCustomVisualThemes(patch.customThemes);
    }
    if (patch.themeStyle !== undefined) {
      sanitizedPatch.themeStyle = normalizeThemeStyle({
        ...prefsRef.current.themeStyle,
        ...patch.themeStyle,
      });
    }
    if (patch.customSearchLinks !== undefined) {
      sanitizedPatch.customSearchLinks = normalizeCustomSearchLinks(patch.customSearchLinks);
    }
    if (patch.searchAllLibraries !== undefined) {
      sanitizedPatch.searchAllLibraries = Boolean(patch.searchAllLibraries);
    }
    if (patch.homeLayout !== undefined) {
      sanitizedPatch.homeLayout = patch.homeLayout;
    }
    if (Object.keys(sanitizedPatch).length === 0) return;

    const next = normalizePreferences({
      ...prefsRef.current,
      ...sanitizedPatch,
    });
    const nextVersion = ++prefsVersionRef.current;
    prefsRef.current = next;
    setPrefsState(next);
    writeStoredPreferences(next);
    const networkPatch = toNetworkPreferencesPatch(sanitizedPatch, isNativeAndroid());
    if (Object.keys(networkPatch).length === 0) return;
    getNativeBridge()?.updatePreferences(JSON.stringify(toNativeBridgePreferencesPayload(next)));

    void api
      .updatePreferences(networkPatch)
      .then((saved) => {
        if (prefsVersionRef.current !== nextVersion) return;
        const normalized = resolveServerPreferencesForClient(
          saved,
          prefsRef.current,
          isNativeAndroid()
        );
        prefsRef.current = normalized;
        setPrefsState(normalized);
        writeStoredPreferences(normalized);
      })
      .catch(() => {
        // Optimistic value remains stored locally even if offline
      });
  }, []);

  useLayoutEffect(() => {
    applyVisualTheme(prefs.theme, undefined, undefined, prefs.customThemes, prefs.themeStyle);
  }, [prefs.theme, prefs.customThemes, prefs.themeStyle]);

  useEffect(() => {
    writeStoredCustomSearchLinks(prefs.customSearchLinks);
  }, [prefs.customSearchLinks]);

  const setUseChapterTrack = useCallback(
    (enabled: boolean) => {
      updatePreferences({ useChapterTrack: enabled });
    },
    [updatePreferences]
  );

  const setRewindSec = useCallback(
    (seconds: number) => {
      updatePreferences({ rewindSec: seconds });
    },
    [updatePreferences]
  );

  const setForwardSec = useCallback(
    (seconds: number) => {
      updatePreferences({ forwardSec: seconds });
    },
    [updatePreferences]
  );

  const applyRemotePreferences = useCallback(
    (remote: PlayerPreferences) => {
      const normalized = resolveServerPreferencesForClient(
        remote,
        prefsRef.current,
        isNativeAndroid()
      );
      prefsVersionRef.current += 1;
      prefsRef.current = normalized;
      setPrefsState(normalized);
      writeStoredPreferences(normalized);
      getNativeBridge()?.updatePreferences(
        JSON.stringify(toNativeBridgePreferencesPayload(normalized))
      );
      hydrateDefaultEqFromServerPrefs(remote);
    },
    [hydrateDefaultEqFromServerPrefs]
  );

  bookmarkActionsRef.current = {
    getCurrentOverallPos,
    selectTrack,
    syncProgressNow,
  };

  const setPlaybackRate = useCallback(
    (rate: number) => {
      const clamped = Math.max(0.5, Math.min(3, rate));
      const snapped = Math.round(clamped * 40) / 40;
      setPlaybackRateState(snapped);
      const nativeBridge = getNativeBridge();
      if (nativeBridge) {
        nativeBridge.setPlaybackRate(snapped);
      } else if (audioRef.current) {
        audioRef.current.playbackRate = snapped;
      }
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { playbackRate: snapped });
        setHasBookRateOverride(snapped !== defaultPlaybackRate);
      } else {
        setDefaultPlaybackRateState(snapped);
        try {
          localStorage.setItem(RATE_STORAGE_KEY, String(snapped));
        } catch {
          // ignore
        }
      }
    },
    [defaultPlaybackRate]
  );

  const setDefaultPlaybackRate = useCallback(
    (rate: number) => {
      const clamped = Math.max(0.5, Math.min(3, rate));
      const snapped = Math.round(clamped * 40) / 40;
      setDefaultPlaybackRateState(snapped);
      try {
        localStorage.setItem(RATE_STORAGE_KEY, String(snapped));
      } catch {
        // ignore
      }
      getNativeBridge()?.updatePreferences(JSON.stringify({ defaultPlaybackRate: snapped }));
      updatePreferences({ defaultPlaybackRate: snapped });
      if (!hasBookRateOverride) {
        setPlaybackRateState(snapped);
        const nativeBridge = getNativeBridge();
        if (nativeBridge) {
          nativeBridge.setPlaybackRate(snapped);
        } else if (audioRef.current) {
          audioRef.current.playbackRate = snapped;
        }
      }
    },
    [hasBookRateOverride, updatePreferences]
  );

  const applyCurrentRateAsDefault = useCallback(() => {
    const rate = playbackRateRef.current;
    setDefaultPlaybackRateState(rate);
    try {
      localStorage.setItem(RATE_STORAGE_KEY, String(rate));
    } catch {
      // ignore
    }
    updatePreferences({ defaultPlaybackRate: rate });
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { playbackRate: null });
      setHasBookRateOverride(false);
    }
  }, [updatePreferences]);

  const resetBookRateToDefault = useCallback(() => {
    const rate = defaultPlaybackRate;
    setPlaybackRateState(rate);
    const nativeBridge = getNativeBridge();
    if (nativeBridge) {
      nativeBridge.setPlaybackRate(rate);
    } else if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { playbackRate: null });
      setHasBookRateOverride(false);
    }
  }, [defaultPlaybackRate]);

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setVolumeState(clamped);
    setMuted(clamped === 0);
    if (audioRef.current) {
      audioRef.current.volume = clamped;
    }
    try {
      localStorage.setItem(VOL_STORAGE_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const {
    autoNormalizeGainDb,
    ensureAudioContext,
    applyWebAudioEffects,
    resumeAudioContextIfCreated,
  } = useWebAudioPipeline({
    audioRef,
    book,
    bookRef,
    autoNormalizeEnabled,
    autoNormalizeEnabledRef,
    drcEnabled,
    drcEnabledRef,
    isPlaying,
    volumeBoostDb,
    eqPreset,
    eqBands,
  });

  ensureWebAudioReadyForGestureRef.current = () => {
    if (getNativeBridge()) return;
    // Only unlock/resume AudioContext during the user gesture; do NOT attach
    // createMediaElementSource(audio) until audio.src is set and ctx is running.
    ensureAudioContext();
  };

  const setAutoNormalizeEnabled = useCallback(
    (enabled: boolean) => {
      const next = Boolean(enabled);
      setAutoNormalizeEnabledState(next);
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { autoNormalizeEnabled: next });
        setHasBookAutoNormalizeOverride(next !== prefsRef.current.autoNormalizeEnabled);
      } else {
        updatePreferences({ autoNormalizeEnabled: next });
      }
    },
    [updatePreferences]
  );

  const setDefaultAutoNormalizeEnabled = useCallback(
    (enabled: boolean) => {
      const next = Boolean(enabled);
      updatePreferences({ autoNormalizeEnabled: next });
      if (!hasBookAutoNormalizeOverride) {
        setAutoNormalizeEnabledState(next);
      }
    },
    [hasBookAutoNormalizeOverride, updatePreferences]
  );

  const resetBookAutoNormalizeToDefault = useCallback(() => {
    const def = prefsRef.current.autoNormalizeEnabled;
    setAutoNormalizeEnabledState(def);
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { autoNormalizeEnabled: null });
      setHasBookAutoNormalizeOverride(false);
    }
  }, []);

  const setDrcEnabled = useCallback(
    (enabled: boolean) => {
      const next = Boolean(enabled);
      setDrcEnabledState(next);
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { drcEnabled: next });
        setHasBookDrcOverride(next !== prefsRef.current.drcEnabled);
      } else {
        updatePreferences({ drcEnabled: next });
      }
    },
    [updatePreferences]
  );

  const setDefaultDrcEnabled = useCallback(
    (enabled: boolean) => {
      const next = Boolean(enabled);
      updatePreferences({ drcEnabled: next });
      if (!hasBookDrcOverride) {
        setDrcEnabledState(next);
      }
    },
    [hasBookDrcOverride, updatePreferences]
  );

  const resetBookDrcToDefault = useCallback(() => {
    const def = prefsRef.current.drcEnabled;
    setDrcEnabledState(def);
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { drcEnabled: null });
      setHasBookDrcOverride(false);
    }
  }, []);

  const setVolumeBoostDb = useCallback(
    (db: number) => {
      const clamped = clampVolumeBoostDb(db);
      setVolumeBoostDbState(clamped);
      const nativeBridge = getNativeBridge();
      if (nativeBridge) {
        nativeBridge.setVolumeBoost?.(clamped);
      } else {
        applyWebAudioEffects(clamped, eqPreset, eqBands);
      }
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { volumeBoostDb: clamped });
        setHasBookBoostOverride(clamped !== defaultVolumeBoostDb);
      } else {
        setDefaultVolumeBoostDbState(clamped);
        try {
          localStorage.setItem(VOLUME_BOOST_STORAGE_KEY, String(clamped));
        } catch {
          // ignore
        }
      }
    },
    [applyWebAudioEffects, defaultVolumeBoostDb, eqBands, eqPreset]
  );

  const applyCurrentBoostAsDefault = useCallback(() => {
    const db = volumeBoostDb;
    setDefaultVolumeBoostDbState(db);
    try {
      localStorage.setItem(VOLUME_BOOST_STORAGE_KEY, String(db));
    } catch {
      // ignore
    }
    updatePreferences({ defaultVolumeBoostDb: db });
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { volumeBoostDb: null });
      setHasBookBoostOverride(false);
    }
  }, [updatePreferences, volumeBoostDb]);

  const resetBookBoostToDefault = useCallback(() => {
    const db = defaultVolumeBoostDb;
    setVolumeBoostDbState(db);
    const nativeBridge = getNativeBridge();
    if (nativeBridge) {
      nativeBridge.setVolumeBoost?.(db);
    } else {
      applyWebAudioEffects(db, eqPreset, eqBands);
    }
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { volumeBoostDb: null });
      setHasBookBoostOverride(false);
    }
  }, [applyWebAudioEffects, defaultVolumeBoostDb, eqBands, eqPreset]);

  const setDefaultVolumeBoostDb = useCallback(
    (db: number) => {
      const clamped = clampVolumeBoostDb(db);
      setDefaultVolumeBoostDbState(clamped);
      try {
        localStorage.setItem(VOLUME_BOOST_STORAGE_KEY, String(clamped));
      } catch {
        // ignore
      }
      getNativeBridge()?.updatePreferences(JSON.stringify({ defaultVolumeBoostDb: clamped }));
      updatePreferences({ defaultVolumeBoostDb: clamped });
      if (!hasBookBoostOverride) {
        setVolumeBoostDbState(clamped);
        const nativeBridge = getNativeBridge();
        if (nativeBridge) {
          nativeBridge.setVolumeBoost?.(clamped);
        } else {
          applyWebAudioEffects(clamped, eqPreset, eqBands);
        }
      }
    },
    [applyWebAudioEffects, eqBands, eqPreset, hasBookBoostOverride, updatePreferences]
  );

  const syncDefaultEqToServer = useCallback((nextPreset: EqPresetId, nextBands: EqBands) => {
    try {
      localStorage.setItem('audiobook_eq_preset', nextPreset);
      localStorage.setItem('audiobook_eq_bands', JSON.stringify(nextBands));
    } catch {
      // ignore
    }
    void api.updatePreferences({ eqPreset: nextPreset, eqBands: nextBands }).catch(() => {});
    getNativeBridge()?.updatePreferences(
      JSON.stringify({ eqPreset: nextPreset, eqBands: nextBands })
    );
  }, []);

  const applyActiveEq = useCallback(
    (nextPreset: EqPresetId, nextBands: EqBands) => {
      const nativeBridge = getNativeBridge();
      if (nativeBridge) {
        const effectiveBands = getPresetBands(nextPreset, nextBands);
        const activeBookId = bookRef.current?.id;
        if (activeBookId) {
          lastNativeEqRef.current = {
            bookId: activeBookId,
            eqPreset: nextPreset,
            eqBands: effectiveBands,
          };
        }
        nativeBridge.setAudioEq?.(nextPreset, JSON.stringify(effectiveBands));
      } else {
        applyWebAudioEffects(volumeBoostDb, nextPreset, nextBands);
      }
    },
    [applyWebAudioEffects, volumeBoostDb]
  );
  applyActiveEqRef.current = applyActiveEq;

  const setDefaultEqPreset = useCallback(
    (preset: EqPresetId) => {
      const normalized = normalizeEqPreset(preset);
      const nextBands =
        normalized === 'custom' ? defaultEqBands : getPresetBands(normalized, defaultEqBands);
      setDefaultEqPresetState(normalized);
      if (normalized !== 'custom') {
        setDefaultEqBandsState(nextBands);
      }
      syncDefaultEqToServer(normalized, nextBands);
      if (!hasBookEqOverride) {
        setEqPresetState(normalized);
        setEqBandsState(nextBands);
        applyActiveEq(normalized, nextBands);
      }
    },
    [applyActiveEq, defaultEqBands, hasBookEqOverride, syncDefaultEqToServer]
  );

  const setDefaultEqBand = useCallback(
    (index: number, db: number) => {
      if (index < 0 || index > 4) return;
      const nextBands: EqBands = [...defaultEqBands] as EqBands;
      nextBands[index] = clampEqDb(db);
      setDefaultEqPresetState('custom');
      setDefaultEqBandsState(nextBands);
      syncDefaultEqToServer('custom', nextBands);
      if (!hasBookEqOverride) {
        setEqPresetState('custom');
        setEqBandsState(nextBands);
        applyActiveEq('custom', nextBands);
      }
    },
    [applyActiveEq, defaultEqBands, hasBookEqOverride, syncDefaultEqToServer]
  );

  const resetDefaultEq = useCallback(() => {
    const flat: EqBands = [...DEFAULT_EQ_BANDS];
    setDefaultEqPresetState('off');
    setDefaultEqBandsState(flat);
    syncDefaultEqToServer('off', flat);
    if (!hasBookEqOverride) {
      setEqPresetState('off');
      setEqBandsState(flat);
      applyActiveEq('off', flat);
    }
  }, [applyActiveEq, hasBookEqOverride, syncDefaultEqToServer]);

  const eqDiffersFromDefault = useCallback(
    (preset: EqPresetId, bands: EqBands) => {
      if (preset !== defaultEqPreset) return true;
      const a = getPresetBands(preset, bands);
      const b = getPresetBands(defaultEqPreset, defaultEqBands);
      return a.some((v, idx) => Math.abs(v - (b[idx] ?? 0)) > 0.01);
    },
    [defaultEqBands, defaultEqPreset]
  );
  eqDiffersFromDefaultRef.current = eqDiffersFromDefault;

  const setEqPreset = useCallback(
    (preset: EqPresetId) => {
      const normalized = normalizeEqPreset(preset);
      const nextBands = normalized === 'custom' ? eqBands : getPresetBands(normalized, eqBands);
      setEqPresetState(normalized);
      if (normalized !== 'custom') {
        setEqBandsState(nextBands);
      }
      applyActiveEq(normalized, nextBands);
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { eqPreset: normalized, eqBands: nextBands });
        setHasBookEqOverride(eqDiffersFromDefault(normalized, nextBands));
      } else {
        setDefaultEqPresetState(normalized);
        setDefaultEqBandsState(nextBands);
        syncDefaultEqToServer(normalized, nextBands);
      }
    },
    [applyActiveEq, eqBands, eqDiffersFromDefault, syncDefaultEqToServer]
  );

  const setEqBand = useCallback(
    (index: number, db: number) => {
      if (index < 0 || index > 4) return;
      const nextBands: EqBands = [...eqBands] as EqBands;
      nextBands[index] = clampEqDb(db);
      setEqPresetState('custom');
      setEqBandsState(nextBands);
      applyActiveEq('custom', nextBands);
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { eqPreset: 'custom', eqBands: nextBands });
        setHasBookEqOverride(eqDiffersFromDefault('custom', nextBands));
      } else {
        setDefaultEqPresetState('custom');
        setDefaultEqBandsState(nextBands);
        syncDefaultEqToServer('custom', nextBands);
      }
    },
    [applyActiveEq, eqBands, eqDiffersFromDefault, syncDefaultEqToServer]
  );

  const resetEq = useCallback(() => {
    const flat: EqBands = [...DEFAULT_EQ_BANDS];
    setEqPresetState('off');
    setEqBandsState(flat);
    applyActiveEq('off', flat);
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { eqPreset: 'off', eqBands: flat });
      setHasBookEqOverride(eqDiffersFromDefault('off', flat));
    } else {
      setDefaultEqPresetState('off');
      setDefaultEqBandsState(flat);
      syncDefaultEqToServer('off', flat);
    }
  }, [applyActiveEq, eqDiffersFromDefault, syncDefaultEqToServer]);

  const applyCurrentEqAsDefault = useCallback(() => {
    const nextPreset = eqPreset;
    const nextBands = getPresetBands(eqPreset, eqBands);
    setDefaultEqPresetState(nextPreset);
    setDefaultEqBandsState(nextBands);
    syncDefaultEqToServer(nextPreset, nextBands);
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { eqPreset: null, eqBands: null });
      setHasBookEqOverride(false);
    }
  }, [eqBands, eqPreset, syncDefaultEqToServer]);

  const resetBookEqToDefault = useCallback(() => {
    const nextPreset = defaultEqPreset;
    const nextBands = getPresetBands(defaultEqPreset, defaultEqBands);
    setEqPresetState(nextPreset);
    setEqBandsState(nextBands);
    applyActiveEq(nextPreset, nextBands);
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { eqPreset: null, eqBands: null });
      setHasBookEqOverride(false);
    }
  }, [applyActiveEq, defaultEqBands, defaultEqPreset]);

  // Load per-book, per-client overrides whenever the active book changes;
  // books without saved local audio settings fall back to /settings defaults.
  useEffect(() => {
    const activeBook = book;
    if (!activeBook) {
      setHasBookRateOverride(false);
      setHasBookBoostOverride(false);
      setHasBookAutoNormalizeOverride(false);
      setHasBookDrcOverride(false);
      setHasBookEqOverride(false);
      return;
    }

    const localOverride = getBookPlaybackOverride(activeBook.id);
    const resolvedRate = localOverride.playbackRate;
    const resolvedBoost = localOverride.volumeBoostDb;
    const resolvedAutoNormalize = localOverride.autoNormalizeEnabled;
    const resolvedDrc = localOverride.drcEnabled;
    const resolvedEqPreset = localOverride.eqPreset;
    const resolvedEqBands = localOverride.eqBands;

    const defaultAutoNorm = prefsRef.current.autoNormalizeEnabled;
    const defaultDrc = prefsRef.current.drcEnabled;

    const effectiveRate = resolvedRate ?? defaultPlaybackRate;
    const effectiveBoost = resolvedBoost ?? defaultVolumeBoostDb;
    const effectiveAutoNormalize = resolvedAutoNormalize ?? defaultAutoNorm;
    const effectiveDrc = resolvedDrc ?? defaultDrc;
    const effectiveEqPreset = resolvedEqPreset ?? defaultEqPreset;
    const effectiveEqBands = resolvedEqBands ?? defaultEqBands;

    setPlaybackRateState(effectiveRate);
    setHasBookRateOverride(resolvedRate !== null && resolvedRate !== defaultPlaybackRate);
    setVolumeBoostDbState(effectiveBoost);
    setHasBookBoostOverride(resolvedBoost !== null && resolvedBoost !== defaultVolumeBoostDb);
    setAutoNormalizeEnabledState(effectiveAutoNormalize);
    setHasBookAutoNormalizeOverride(
      resolvedAutoNormalize !== null && resolvedAutoNormalize !== defaultAutoNorm
    );
    setDrcEnabledState(effectiveDrc);
    setHasBookDrcOverride(resolvedDrc !== null && resolvedDrc !== defaultDrc);
    setEqPresetState(effectiveEqPreset);
    setEqBandsState(effectiveEqBands);
    setHasBookEqOverride(
      resolvedEqPreset !== null && eqDiffersFromDefault(effectiveEqPreset, effectiveEqBands)
    );

    const nativeBridge = getNativeBridge();
    if (nativeBridge) {
      lastNativeAudioRef.current = {
        bookId: activeBook.id,
        playbackRate: effectiveRate,
        volumeBoostDb: effectiveBoost,
        autoNormalizeEnabled: effectiveAutoNormalize,
        drcEnabled: effectiveDrc,
      };
      nativeBridge.setPlaybackRate(effectiveRate);
      nativeBridge.setVolumeBoost?.(effectiveBoost);
      nativeBridge.setAudioLeveling?.(
        effectiveAutoNormalize,
        activeBook.loudness?.integratedLufs ?? null,
        activeBook.loudness?.truePeakDb ?? null
      );
      nativeBridge.setDrcEnabled?.(effectiveDrc);
      const effectiveNativeBands = getPresetBands(effectiveEqPreset, effectiveEqBands);
      lastNativeEqRef.current = {
        bookId: activeBook.id,
        eqPreset: effectiveEqPreset,
        eqBands: effectiveNativeBands,
      };
      nativeBridge.setAudioEq?.(effectiveEqPreset, JSON.stringify(effectiveNativeBands));
    } else {
      if (audioRef.current) {
        audioRef.current.playbackRate = effectiveRate;
      }
      applyWebAudioEffects(
        effectiveBoost,
        effectiveEqPreset,
        effectiveEqBands,
        effectiveAutoNormalize,
        activeBook.loudness,
        false,
        effectiveDrc
      );
    }
  }, [book?.id]);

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

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (audioRef.current) {
        audioRef.current.volume = next ? 0 : volume;
      }
      return next;
    });
  }, [volume]);

  const emitPlaybackActivity = useCallback(
    (
      event:
        | 'play_started'
        | 'play_paused'
        | 'sleep_timer_set'
        | 'sleep_timer_cancelled'
        | 'sleep_timer_expired'
        | 'sleep_timer_shake_reset',
      extra?: { sleepTimerLabel?: string | null; remainingSecBeforeReset?: number | null }
    ) => {
      if (isNativeAndroid()) return;
      const b = bookRef.current;
      if (!b) return;
      const tracks = b.tracks ?? [];
      const tIdx = trackIndexRef.current;
      const track = tracks[tIdx] ?? null;
      const rawAudioTime = audioRef.current?.currentTime ?? 0;
      const posSec = Math.max(
        0,
        pendingSeekRef.current ?? (rawAudioTime > 0 ? rawAudioTime : (currentTimeRef.current ?? 0))
      );
      let trackOffset = 0;
      for (let i = 0; i < tIdx && i < tracks.length; i++) {
        trackOffset += Math.max(0, tracks[i]?.durationSec ?? 0);
      }
      const overallSec = trackOffset + posSec;
      const chapter = (b.chapters ?? []).find(
        (ch) => overallSec >= ch.startSec && overallSec < ch.endSec
      );
      api.reportPlaybackEvent({
        event,
        bookId: b.id,
        bookTitle: b.title,
        trackId: track?.id ?? null,
        positionSec: Math.round(posSec),
        overallPositionSec: Math.round(overallSec),
        chapterTitle: chapter?.title ?? null,
        sleepTimerLabel: extra?.sleepTimerLabel ?? null,
        remainingSecBeforeReset: extra?.remainingSecBeforeReset ?? null,
        device: 'web',
      });
    },
    []
  );

  sleepTimerActionsRef.current = {
    updatePreferences,
    emitPlaybackActivity,
  };

  const closePlayer = useCallback(() => {
    sleepWarningFiredKeyRef.current = null;
    setBookmarkReturnPosition(null);
    cancelStreamRecovery();
    const wasStandby = isStandbyBookRef.current;
    const wasPreview = isPreviewOnlyRef.current;
    isStandbyBookRef.current = false;
    isCachedStandbyRef.current = false;
    isPreviewOnlyRef.current = false;
    setIsPreviewOnly(false);
    setUserClosed(true);
    clearCachedPlayerStandby();
    nativeHadActiveBookRef.current = false;
    pendingNativeBookRef.current = null;
    playBookGenRef.current += 1;
    audioLoadGenRef.current += 1;
    const armed = sleepTimerModeFromPrefs(prefsRef.current, false);
    const armedRem = armed.kind === 'minutes' ? armed.durationSec : null;
    const nativeBridge = getNativeBridge();
    if (nativeBridge && !wasPreview) {
      nativeBridge.closePlayer();
      timeGateRef.current!.clearPending();
      setBook(null);
      setIsPlaying(false);
      setIsBuffering(false);
      setPlaybackError(null);
      setCurrentTime(0);
      setDuration(0);
      setSleepTimer(armed);
      setSleepRemainingSec(armedRem);
      return;
    }
    const audio = audioRef.current;
    if (audio) {
      const wasPlaying = !audio.paused;
      if (wasPlaying) {
        hasUnsyncedLocalChangeRef.current = true;
        audio.pause();
      }
      if (!wasStandby) {
        void flushListeningSession({ force: true, clearAfter: true });
        void syncProgressNow({ requireActiveOrDirty: true });
      }
      bookRef.current = null;
      pendingSeekRef.current = null;
      hasUnsyncedLocalChangeRef.current = false;
      lastLocalProgressMsRef.current = null;
      loadedStreamUrlRef.current = null;
      audio.removeAttribute('src');
      audio.load();
      revokeActiveObjectUrl();
    }
    timeGateRef.current!.clearPending();
    setBook(null);
    setIsPlaying(false);
    setIsBuffering(false);
    setPlaybackSource(null);
    setPlaybackError(null);
    setCurrentTime(0);
    setDuration(0);
    setSleepTimer(armed);
    setSleepRemainingSec(armedRem);
  }, [flushListeningSession, revokeActiveObjectUrl, setUserClosed, syncProgressNow]);

  const clearPlayerWithoutSync = useCallback(
    (options?: { skipNative?: boolean }) => {
      const activeBook = bookRef.current;
      const wasPreview = isPreviewOnlyRef.current;
      sleepWarningFiredKeyRef.current = null;
      setBookmarkReturnPosition(null);
      cancelStreamRecovery();
      isStandbyBookRef.current = false;
      isCachedStandbyRef.current = false;
      isPreviewOnlyRef.current = false;
      setIsPreviewOnly(false);
      setUserClosed(true);
      clearCachedPlayerStandby();
      nativeHadActiveBookRef.current = false;
      pendingNativeBookRef.current = null;
      playBookGenRef.current += 1;
      audioLoadGenRef.current += 1;
      const armed = sleepTimerModeFromPrefs(prefsRef.current, false);
      const armedRem = armed.kind === 'minutes' ? armed.durationSec : null;
      if (!options?.skipNative && !wasPreview && activeBook) {
        nativeDismissBooksWithoutSync([activeBook.id], true);
      }
      const audio = audioRef.current;
      // Flush any accumulated listening time while bookRef/audio still hold the session position,
      // then null bookRef before pausing so the async `pause` listener cannot re-sync stale progress.
      void flushListeningSession({ force: true, clearAfter: true });
      bookRef.current = null;
      hasUnsyncedLocalChangeRef.current = false;
      lastLocalProgressMsRef.current = null;
      if (audio) {
        if (!audio.paused) {
          audio.pause();
        }
        pendingSeekRef.current = null;
        loadedStreamUrlRef.current = null;
        audio.removeAttribute('src');
        audio.load();
        revokeActiveObjectUrl();
      }
      timeGateRef.current!.clearPending();
      setBook(null);
      setCurrentTrackIndex(0);
      trackIndexRef.current = 0;
      setIsPlaying(false);
      setIsBuffering(false);
      setPlaybackSource(null);
      setPlaybackError(null);
      setCurrentTime(0);
      setDuration(0);
      setSleepTimer(armed);
      setSleepRemainingSec(armedRem);
    },
    [cancelStreamRecovery, flushListeningSession, revokeActiveObjectUrl, setUserClosed]
  );

  const dismissBooksWithoutSync = useCallback(
    (bookIds: Iterable<string>) => {
      const ids = Array.from(new Set(bookIds));
      if (ids.length === 0) return;
      const activeBook = bookRef.current;
      const matchesActive = Boolean(activeBook && ids.includes(activeBook.id));
      const wasPreview = isPreviewOnlyRef.current;
      if (!wasPreview) {
        nativeDismissBooksWithoutSync(ids, matchesActive);
      }
      if (matchesActive) {
        clearPlayerWithoutSync({ skipNative: true });
      }
    },
    [clearPlayerWithoutSync]
  );

  const updateActiveBookMetadata = useCallback(
    (updated: Partial<BookDetail>, bumpCover = false, options?: { includeChapters?: boolean }) => {
      const current = bookRef.current;
      const matchesActive = Boolean(current && (!updated.id || current.id === updated.id));
      let coverChanged = false;
      let metadataChanged = false;
      if (current && matchesActive) {
        const merged = mergeActiveBookMetadata(current, updated, options);
        coverChanged = merged.coverChanged;
        metadataChanged = merged.changed;
        if (merged.changed) {
          bookRef.current = merged.nextBook;
          setBook((prev) =>
            prev && prev.id === current.id
              ? mergeActiveBookMetadata(prev, updated, options).nextBook
              : prev
          );
        }
      }
      const shouldBumpCover = matchesActive && (bumpCover || coverChanged);
      if (shouldBumpCover) {
        setCoverVersion((v) => v + 1);
      }
      const notifyId = matchesActive ? current!.id : bumpCover && updated.id ? updated.id : null;
      if (notifyId && (bumpCover || coverChanged || metadataChanged)) {
        nativeNotifyBookMetadataUpdated(notifyId, bumpCover || coverChanged);
      }
    },
    []
  );

  const refreshActiveBookMetadata = useCallback(
    async (targetBookId?: string | null, forceCoverBump = false) => {
      if (isPreviewOnlyRef.current) return;
      const active = bookRef.current;
      if (!active) {
        if (forceCoverBump && targetBookId) {
          nativeNotifyBookMetadataUpdated(targetBookId, true);
        }
        return;
      }
      if (targetBookId && targetBookId !== active.id) {
        if (forceCoverBump) {
          nativeNotifyBookMetadataUpdated(targetBookId, true);
        }
        return;
      }
      const reqId = ++metadataRefreshReqIdRef.current;
      try {
        const fresh = await api.getBook(active.id);
        if (reqId !== metadataRefreshReqIdRef.current) return;
        if (bookRef.current?.id !== fresh.id) return;
        updateActiveBookMetadata(fresh, forceCoverBump, { includeChapters: true });
      } catch {
        if (forceCoverBump) {
          setCoverVersion((v) => v + 1);
          nativeNotifyBookMetadataUpdated(active.id, true);
        }
      }
    },
    [updateActiveBookMetadata]
  );

  const applyRemoteProgress = useCallback(
    (remote: Progress) => {
      const activeBook = bookRef.current;
      if (!activeBook || activeBook.id !== remote.bookId) return;

      // Update stored progress metadata on active book
      setBook((prev) => (prev && prev.id === remote.bookId ? { ...prev, progress: remote } : prev));
      if (bookRef.current?.id === remote.bookId) {
        bookRef.current = { ...bookRef.current, progress: remote };
      }

      const remoteMs = Date.parse(remote.clientUpdatedAt || remote.serverUpdatedAt);
      if (Number.isFinite(remoteMs)) {
        lastLocalProgressMsRef.current = remoteMs;
      }

      if (isStandbyBookRef.current) {
        hasUnsyncedLocalChangeRef.current = false;
        const isResetToUnread =
          !remote.isFinished && remote.positionSec === 0 && remote.trackId === null;
        const shouldIgnoreFinishClear = remote.isFinished && activeBook.progress?.isFinished;
        if (isResetToUnread || (remote.isFinished && !shouldIgnoreFinishClear)) {
          clearPlayerWithoutSync();
          return;
        }
        let nextIdx = trackIndexRef.current;
        if (remote.trackId) {
          const idx = activeBook.tracks.findIndex((t) => t.id === remote.trackId);
          if (idx !== -1) nextIdx = idx;
        }
        const nextPos = Math.max(0, remote.positionSec);
        trackIndexRef.current = nextIdx;
        setCurrentTrackIndex(nextIdx);
        currentTimeRef.current = nextPos;
        timeGateRef.current!.clearPendingTime();
        setCurrentTime(nextPos);
        const nextTrack = activeBook.tracks[nextIdx];
        if (nextTrack) setDuration(nextTrack.durationSec || 0);
        return;
      }

      if (isNativeAndroid()) {
        nativeApplyRemoteProgress(remote);
        return;
      }

      const audio = audioRef.current;
      if (!audio) return;

      // Only move/clear the playhead automatically if paused (don't fight active local playback)
      if (!audio.paused) return;

      hasUnsyncedLocalChangeRef.current = false;

      // Remote reset to unread (0:00, trackId cleared) or remote finish clears the paused player
      // so stale playback state isn't flushed later and Continue Listening clears cleanly.
      const isResetToUnread =
        !remote.isFinished && remote.positionSec === 0 && remote.trackId === null;
      const shouldIgnoreFinishClear = remote.isFinished && activeBook.progress?.isFinished;
      if (isResetToUnread || (remote.isFinished && !shouldIgnoreFinishClear)) {
        clearPlayerWithoutSync();
        return;
      }

      if (remote.trackId) {
        const idx = activeBook.tracks.findIndex((t) => t.id === remote.trackId);
        if (idx !== -1 && idx !== trackIndexRef.current) {
          void loadTrackIntoAudio(activeBook, idx, remote.positionSec, false);
          return;
        }
      }

      const effectivePos =
        pendingSeekRef.current ??
        (audio.readyState >= 1 && !audio.error ? audio.currentTime : currentTimeRef.current);
      if (Math.abs(effectivePos - remote.positionSec) > 2 || audio.readyState < 1 || audio.error) {
        if (audio.readyState < 1 || audio.error) {
          pendingSeekRef.current = remote.positionSec;
        } else {
          if (pendingSeekRef.current !== null) {
            pendingSeekRef.current = remote.positionSec;
          }
          audio.currentTime = remote.positionSec;
        }
        currentTimeRef.current = remote.positionSec;
        timeGateRef.current!.clearPendingTime();
        setCurrentTime(remote.positionSec);
      }
    },
    [clearPlayerWithoutSync, loadTrackIntoAudio]
  );
  applyRemoteProgressRef.current = applyRemoteProgress;

  // Wire up HTMLAudioElement events
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
      audio.playbackRate = playbackRate;
      if (pendingSeekRef.current !== null) {
        const target = Math.min(pendingSeekRef.current, audio.duration || pendingSeekRef.current);
        audio.currentTime = target;
        currentTimeRef.current = target;
        timeGateRef.current!.clearPendingTime();
        setCurrentTime(target);
        pendingSeekRef.current = null;
      }
    };

    const onTimeUpdate = () => {
      const t = audio.currentTime;
      currentTimeRef.current = t;
      timeGateRef.current!.pushTime(t);
      if (!audio.paused) {
        hasUnsyncedLocalChangeRef.current = true;
        lastLocalProgressMsRef.current = Date.now();
      }

      // End-of-chapter sleep timer check (for .m4b embedded chapters)
      const activeBook = bookRef.current;
      const track = activeBook?.tracks[trackIndexRef.current];
      if (activeBook && track && activeBook.chapters.length > 0) {
        const ch = findActiveChapter(activeBook, track.id, t);
        const chId = ch?.id ?? null;
        if (
          sleepTimerRef.current.kind === 'end_of_chapter' &&
          lastChapterIdRef.current !== null &&
          chId !== null &&
          chId !== lastChapterIdRef.current
        ) {
          audio.pause();
        }
        lastChapterIdRef.current = chId;
      }

      // About-to-sleep warning tone for End of Chapter sleep timer (web playback)
      if (!isNativeAndroid() && !audio.paused && sleepTimerRef.current.kind === 'end_of_chapter') {
        const tl = timelineRef.current;
        if (activeBook && track && tl) {
          let remAudioSec: number | null = null;
          let chapterKey: string | null = null;
          if (tl.chapters.length > 0) {
            const { chapter } = findActiveTimelineChapter(tl, track.id, t);
            if (chapter) {
              remAudioSec = Math.max(0, chapter.trackEndSec - t);
              chapterKey = `eoc:${activeBook.id}:${chapter.id}`;
            }
          } else {
            const trackDur =
              Number.isFinite(audio.duration) && audio.duration > 0
                ? audio.duration
                : track.durationSec;
            if (trackDur > 0) {
              remAudioSec = Math.max(0, trackDur - t);
              chapterKey = `eoc:${activeBook.id}:${track.id}`;
            }
          }
          const currentPrefs = prefsRef.current;
          if (remAudioSec !== null && chapterKey !== null) {
            const realRemSec = Math.ceil(remAudioSec / Math.max(0.5, playbackRateRef.current));
            if (
              realRemSec > currentPrefs.sleepTimerWarningLeadSec &&
              sleepWarningFiredKeyRef.current === chapterKey
            ) {
              sleepWarningFiredKeyRef.current = null;
            }
            if (
              shouldTriggerSleepWarning({
                enabled: currentPrefs.sleepTimerWarningToneEnabled,
                isPlaying: true,
                remainingSec: realRemSec,
                leadSec: currentPrefs.sleepTimerWarningLeadSec,
                sessionKey: chapterKey,
                lastFiredKey: sleepWarningFiredKeyRef.current,
              })
            ) {
              sleepWarningFiredKeyRef.current = chapterKey;
              const loudness = resolveToneLoudness(currentPrefs.sleepTimerWarningToneLoudness);
              const duckPercent = currentPrefs.sleepTimerWarningToneDuckPercent;
              if (loudness > 0 && duckPercent > 0) {
                duckAudioElement(
                  audio,
                  getToneDurationMs(
                    'sleep_timer_warning',
                    currentPrefs.sleepTimerWarningTonePreset
                  ),
                  { duckRatio: duckPercentToVolumeRatio(duckPercent) }
                );
              }
              playTone(
                'sleep_timer_warning',
                currentPrefs.sleepTimerWarningTonePreset,
                loudness,
                duckPercent
              );
            }
          }
        }
      }
    };

    const onPlay = () => {
      if (!hasLoadedAudioSource(audio)) return;
      audioUnlockedRef.current = true;
      resumeAudioContextIfCreated();
      clearStallTimer();
      setIsPlaying(true);
      if (suppressNextPlayHistoryRef.current) {
        suppressNextPlayHistoryRef.current = false;
      } else if (!isPreviewOnlyRef.current) {
        recordPositionHistoryRef.current('resume');
      }
      emitPlaybackActivity('play_started');
      bufferingControllerRef.current!.clear();
      setPlaybackError(null);
      hasUnsyncedLocalChangeRef.current = true;
      lastLocalProgressMsRef.current = Date.now();
      ensureListeningSessionRunning();
      // Restart sleep timer countdown from its full duration when playback resumes
      const st = sleepTimerRef.current;
      if (st.kind === 'minutes' && st.endsAtMs === null) {
        setSleepTimer({
          kind: 'minutes',
          durationSec: st.durationSec,
          endsAtMs: Date.now() + st.durationSec * 1000,
        });
      }
    };

    const onPause = () => {
      if (!hasLoadedAudioSource(audio)) return;
      bufferingControllerRef.current!.clear();
      setIsPlaying(false);
      if (suppressNextPauseHistoryRef.current) {
        suppressNextPauseHistoryRef.current = false;
      } else if (!audio.ended && !isPreviewOnlyRef.current) {
        recordPositionHistoryRef.current('pause');
      }
      if (sleepTimerExpiredJustNowRef.current) {
        sleepTimerExpiredJustNowRef.current = false;
      } else {
        emitPlaybackActivity('play_paused');
      }
      sleepWarningFiredKeyRef.current = null;
      commitListeningDelta(true);
      void flushListeningSession({ force: true });
      // Reset sleep timer back to full duration (paused) whenever playback pauses
      const st = sleepTimerRef.current;
      if (st.kind === 'minutes' && st.endsAtMs !== null) {
        setSleepTimer({
          kind: 'minutes',
          durationSec: st.durationSec,
          endsAtMs: null,
        });
      }
      void syncProgressNow({ requireActiveOrDirty: true });
    };

    const onWaiting = () => {
      if (!hasLoadedAudioSource(audio)) return;
      bufferingControllerRef.current!.schedule();
      commitListeningDelta(true);
      armStallWatchdog();
    };
    const onStalled = () => {
      armStallWatchdog();
    };
    const onCanPlay = () => {
      clearStallTimer();
      if (streamRecoveryRef.current.waitingForReconnect) {
        cancelStreamRecovery();
      }
      bufferingControllerRef.current!.clear();
      setPlaybackError(null);
      if (!audio.paused) {
        ensureListeningSessionRunning();
      }
    };
    const onPlaying = () => {
      clearStallTimer();
      bufferingControllerRef.current!.clear();
    };

    const onError = () => {
      const activeBook = bookRef.current;
      const srcAttr = audio.getAttribute('src');
      if (!activeBook || !srcAttr) return;

      clearStallTimer();
      bufferingControllerRef.current!.clear();
      setIsPlaying(false);
      if (sleepTimerExpiredJustNowRef.current) {
        sleepTimerExpiredJustNowRef.current = false;
      } else {
        emitPlaybackActivity('play_paused');
      }
      commitListeningDelta(true);

      const mediaErrorCode = audio.error?.code ?? null;
      if (mediaErrorCode === 1) return; // MEDIA_ERR_ABORTED

      const isOfflineBlob = isOfflineBlobAudioSource(activeObjectUrlRef.current, srcAttr);
      const track = activeBook.tracks[trackIndexRef.current];
      const loadGen = audioLoadGenRef.current;

      const initiallyRecoverable =
        !isOfflineBlob && isRecoverableWebStreamError({ mediaErrorCode, isOfflineBlob: false });

      if (initiallyRecoverable) {
        scheduleRecoverableFailureRef.current(mediaErrorCode);
      } else {
        setPlaybackError(classifyPlaybackError({ mediaErrorCode, isOfflineBlob }));
      }

      if (!isOfflineBlob && track?.streamUrl) {
        const probeController = new AbortController();
        const probeTimer = window.setTimeout(() => probeController.abort(), 5000);
        void fetch(track.streamUrl, {
          method: 'HEAD',
          credentials: 'include',
          signal: probeController.signal,
        })
          .then(async (res) => {
            window.clearTimeout(probeTimer);
            if (loadGen !== audioLoadGenRef.current) return;
            if (res.status === 401) {
              const refreshResult = await refreshAuthCookieDetailed();
              if (loadGen !== audioLoadGenRef.current) return;
              if (refreshResult === 'ok') {
                if (!streamRecoveryRef.current.waitingForReconnect) {
                  scheduleRecoverableFailureRef.current(mediaErrorCode);
                }
                return;
              }
            }
            if (!res.ok) {
              if (
                isRecoverableWebStreamError({
                  mediaErrorCode,
                  httpStatus: res.status,
                  isOfflineBlob: false,
                })
              ) {
                if (!streamRecoveryRef.current.waitingForReconnect) {
                  scheduleRecoverableFailureRef.current(mediaErrorCode);
                }
              } else {
                cancelStreamRecovery();
                setIsBuffering(false);
                setPlaybackError(
                  classifyPlaybackError({
                    mediaErrorCode,
                    httpStatus: res.status,
                    isOfflineBlob: false,
                  })
                );
              }
            } else if (!streamRecoveryRef.current.waitingForReconnect) {
              scheduleRecoverableFailureRef.current(mediaErrorCode);
            }
          })
          .catch(() => {
            window.clearTimeout(probeTimer);
            if (loadGen !== audioLoadGenRef.current) return;
            if (!streamRecoveryRef.current.waitingForReconnect) {
              scheduleRecoverableFailureRef.current(mediaErrorCode);
            }
          });
      }
    };

    const onEnded = () => {
      const activeBook = bookRef.current;
      if (!activeBook) return;

      if (sleepTimerRef.current.kind === 'end_of_chapter') {
        lastChapterIdRef.current = null;
        setIsPlaying(false);
        commitListeningDelta(true);
        void flushListeningSession({ force: true });
        void syncProgressNow();
        return;
      }

      const nextIdx = trackIndexRef.current + 1;
      if (nextIdx < activeBook.tracks.length) {
        void loadTrackIntoAudio(activeBook, nextIdx, 0, true, {
          suppressPlayPauseHistory: true,
        });
        const nextTrackItem = activeBook.tracks[nextIdx];
        if (nextTrackItem) {
          void syncProgressNow({ overrideTrackId: nextTrackItem.id, overridePosition: 0 });
        }
      } else {
        setIsPlaying(false);
        void flushListeningSession({ force: true, clearAfter: true });
        void syncProgressNow({
          isFinished: true,
          creditDuration: false,
          overridePosition: audio.duration || duration,
        });
      }
    };

    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('stalled', onStalled);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      bufferingControllerRef.current?.dispose();
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('stalled', onStalled);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [
    armStallWatchdog,
    cancelStreamRecovery,
    clearStallTimer,
    commitListeningDelta,
    duration,
    ensureListeningSessionRunning,
    flushListeningSession,
    loadTrackIntoAudio,
    playbackRate,
    syncProgressNow,
  ]);

  // 10-second heartbeat sync while actively playing (progress + listening session)
  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      commitListeningDelta(false);
      void flushListeningSession({ force: false });
      void syncProgressNow();
    }, 10_000);
    return () => window.clearInterval(id);
  }, [commitListeningDelta, flushListeningSession, isPlaying, syncProgressNow]);

  // Flush progress on tab hide / page unload + catch up from phone on tab focus
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistStandbySnapshot();
        if (!isNativeAndroid() && !isStandbyBookRef.current) {
          void flushListeningSession({ force: true });
          void syncProgressNow({ requireActiveOrDirty: true });
        }
      } else if (document.visibilityState === 'visible') {
        const versionAtStart = prefsVersionRef.current;
        void api
          .getPreferences()
          .then((serverPrefs) => {
            if (prefsVersionRef.current !== versionAtStart) return;
            const normalized = resolveServerPreferencesForClient(
              serverPrefs,
              prefsRef.current,
              isNativeAndroid()
            );
            prefsRef.current = normalized;
            setPrefsState(normalized);
            writeStoredPreferences(normalized);
            getNativeBridge()?.updatePreferences(
              JSON.stringify(toNativeBridgePreferencesPayload(normalized))
            );
            hydrateDefaultEqFromServerPrefs(serverPrefs);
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
                const fresh = await api.getBook(activeBook.id);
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
            void api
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
                api.getBook(activeBook.id),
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
      if (isNativeAndroid() || isStandbyBookRef.current) return;
      void flushListeningSession({ force: true, keepalive: true });
      const activeBook = bookRef.current;
      const audio = audioRef.current;
      if (!activeBook || !audio) return;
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
      const track = activeBook.tracks[trackIndexRef.current];
      void fetch(`/api/books/${activeBook.id}/progress`, {
        method: 'PUT',
        credentials: 'include',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackId: track?.id ?? null,
          positionSec: Number(pos.toFixed(2)),
          isFinished: false,
          updatedAt: new Date().toISOString(),
        }),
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
    prefs,
    prefsRef,
    skip,
    togglePlay,
  });

  const applyStandbyBookDetail = useCallback(
    (freshBook: BookDetail) => {
      let targetTrackIndex = 0;
      let startSec = 0;
      if (freshBook.progress && !freshBook.progress.isFinished) {
        if (freshBook.progress.trackId) {
          const idx = freshBook.tracks.findIndex((t) => t.id === freshBook.progress!.trackId);
          if (idx !== -1) targetTrackIndex = idx;
        }
        startSec = freshBook.progress.positionSec ?? 0;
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

  const loadStandbyBook = useCallback(
    async (bookId: string) => {
      if (!bookId || (bookRef.current && !isCachedStandbyRef.current)) return;
      setUserClosed(false);
      try {
        const freshBook = await api.getBook(bookId);
        if ((bookRef.current && !isCachedStandbyRef.current) || freshBook.tracks.length === 0)
          return;
        applyStandbyBookDetail(freshBook);
      } catch {
        // Ignore transient network errors when hydrating standby book
      }
    },
    [applyStandbyBookDetail, setUserClosed]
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
      void api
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
          const freshBook = await api.getBook(latest.bookId);
          if (
            cancelled ||
            userClosedRef.current ||
            (bookRef.current && !isCachedStandbyRef.current) ||
            freshBook.tracks.length === 0
          ) {
            return;
          }
          applyStandbyBookDetail(freshBook);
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
  }, [applyStandbyBookDetail]);

  // Sync state from native Android Media3 service when running inside the Android WebView
  useEffect(() => {
    if (!isNativeAndroid()) return;

    let fetchingBookId: string | null = null;
    const onNativeState = (ev: Event) => {
      const snap = (ev as CustomEvent<NativePlayerStateSnapshot>).detail;
      if (!snap) return;

      if (!snap.bookId) {
        if (
          isStandbyBookRef.current ||
          !nativeHadActiveBookRef.current ||
          (pendingNativeBookRef.current !== null &&
            Date.now() < pendingNativeBookRef.current.untilMs)
        ) {
          return;
        }
        nativeHadActiveBookRef.current = false;
        isCachedStandbyRef.current = false;
        clearCachedPlayerStandby();
        const armed = sleepTimerModeFromPrefs(prefsRef.current, false);
        timeGateRef.current!.clearPending();
        setBook(null);
        setIsPlaying(false);
        setIsBuffering(false);
        setCurrentTime(0);
        setDuration(0);
        setSleepTimer(armed);
        setSleepRemainingSec(armed.kind === 'minutes' ? armed.durationSec : null);
        return;
      }

      if (
        pendingNativeBookRef.current &&
        pendingNativeBookRef.current.bookId !== snap.bookId &&
        Date.now() < pendingNativeBookRef.current.untilMs
      ) {
        return;
      }
      if (pendingNativeBookRef.current?.bookId === snap.bookId) {
        pendingNativeBookRef.current = null;
      }
      nativeHadActiveBookRef.current = true;
      isStandbyBookRef.current = false;
      setUserClosed(false);

      const needsBookFetch = bookRef.current?.id !== snap.bookId || isCachedStandbyRef.current;
      if (needsBookFetch && fetchingBookId !== snap.bookId) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const offlineBook = getNativeOfflineBookDetail(snap.bookId);
          if (offlineBook) {
            isCachedStandbyRef.current = false;
            bookRef.current = offlineBook;
            setBook(offlineBook);
            syncBookmarksForBook(offlineBook.id, offlineBook.bookmarks);
          }
        } else {
          fetchingBookId = snap.bookId;
          void api
            .getBook(snap.bookId)
            .then((fresh) => {
              if (fetchingBookId === snap.bookId) {
                isCachedStandbyRef.current = false;
                bookRef.current = fresh;
                setBook(fresh);
                syncBookmarksForBook(fresh.id, fresh.bookmarks);
              }
            })
            .catch(() => {
              const offlineBook = getNativeOfflineBookDetail(snap.bookId!);
              if (offlineBook && fetchingBookId === snap.bookId) {
                isCachedStandbyRef.current = false;
                bookRef.current = offlineBook;
                setBook(offlineBook);
                syncBookmarksForBook(offlineBook.id, offlineBook.bookmarks);
              }
            })
            .finally(() => {
              if (fetchingBookId === snap.bookId) fetchingBookId = null;
            });
        }
      }

      const nextTrackIndex =
        typeof snap.trackIndex === 'number' && Number.isFinite(snap.trackIndex)
          ? Math.max(0, Math.floor(snap.trackIndex))
          : 0;
      const nextCurrentTime =
        typeof snap.currentTime === 'number' && Number.isFinite(snap.currentTime)
          ? Math.max(0, snap.currentTime)
          : 0;
      const nextDuration =
        typeof snap.duration === 'number' && Number.isFinite(snap.duration)
          ? Math.max(0, snap.duration)
          : 0;
      trackIndexRef.current = nextTrackIndex;
      setCurrentTrackIndex(nextTrackIndex);
      currentTimeRef.current = nextCurrentTime;
      timeGateRef.current!.pushTime(nextCurrentTime);
      setDuration(nextDuration);
      setIsPlaying(Boolean(snap.isPlaying));
      setIsBuffering(Boolean(snap.isBuffering));
      const activeAudioBookId = bookRef.current?.id;
      const prevNativeAudio = lastNativeAudioRef.current;
      const isSameNativeAudioBook =
        Boolean(activeAudioBookId) &&
        snap.bookId === activeAudioBookId &&
        prevNativeAudio !== null &&
        prevNativeAudio.bookId === activeAudioBookId;

      const nextNativeRate =
        Number.isFinite(snap.playbackRate) && snap.playbackRate > 0
          ? Math.max(0.5, Math.min(3, Math.round(snap.playbackRate * 40) / 40))
          : null;
      if (nextNativeRate !== null) {
        setPlaybackRateState(nextNativeRate);
        if (
          isSameNativeAudioBook &&
          Math.abs(prevNativeAudio!.playbackRate - nextNativeRate) > 0.001
        ) {
          setBookPlaybackOverride(activeAudioBookId!, { playbackRate: nextNativeRate });
          setHasBookRateOverride(Math.abs(nextNativeRate - defaultPlaybackRateRef.current) > 0.001);
        }
      }
      const nextNativeBoost =
        typeof snap.volumeBoostDb === 'number' && Number.isFinite(snap.volumeBoostDb)
          ? clampVolumeBoostDb(snap.volumeBoostDb)
          : null;
      if (nextNativeBoost !== null) {
        setVolumeBoostDbState(nextNativeBoost);
        if (isSameNativeAudioBook && prevNativeAudio!.volumeBoostDb !== nextNativeBoost) {
          setBookPlaybackOverride(activeAudioBookId!, { volumeBoostDb: nextNativeBoost });
          setHasBookBoostOverride(nextNativeBoost !== defaultVolumeBoostDbRef.current);
        }
      }
      const nextNativeAutoNorm =
        typeof snap.autoNormalizeEnabled === 'boolean' ? snap.autoNormalizeEnabled : null;
      if (nextNativeAutoNorm !== null) {
        setAutoNormalizeEnabledState(nextNativeAutoNorm);
        if (activeAudioBookId && snap.bookId === activeAudioBookId) {
          setHasBookAutoNormalizeOverride(
            nextNativeAutoNorm !== prefsRef.current.autoNormalizeEnabled
          );
          if (
            isSameNativeAudioBook &&
            prevNativeAudio!.autoNormalizeEnabled !== nextNativeAutoNorm
          ) {
            setBookPlaybackOverride(activeAudioBookId, {
              autoNormalizeEnabled: nextNativeAutoNorm,
            });
          }
        }
      }
      const nextNativeDrc = typeof snap.drcEnabled === 'boolean' ? snap.drcEnabled : null;
      if (nextNativeDrc !== null) {
        setDrcEnabledState(nextNativeDrc);
        if (activeAudioBookId && snap.bookId === activeAudioBookId) {
          setHasBookDrcOverride(nextNativeDrc !== prefsRef.current.drcEnabled);
          if (isSameNativeAudioBook && prevNativeAudio!.drcEnabled !== nextNativeDrc) {
            setBookPlaybackOverride(activeAudioBookId, { drcEnabled: nextNativeDrc });
          }
        }
      }
      if (activeAudioBookId && snap.bookId === activeAudioBookId) {
        lastNativeAudioRef.current = {
          bookId: activeAudioBookId,
          playbackRate:
            nextNativeRate ?? prevNativeAudio?.playbackRate ?? defaultPlaybackRateRef.current,
          volumeBoostDb:
            nextNativeBoost ?? prevNativeAudio?.volumeBoostDb ?? defaultVolumeBoostDbRef.current,
          autoNormalizeEnabled:
            nextNativeAutoNorm ??
            prevNativeAudio?.autoNormalizeEnabled ??
            prefsRef.current.autoNormalizeEnabled,
          drcEnabled: nextNativeDrc ?? prevNativeAudio?.drcEnabled ?? prefsRef.current.drcEnabled,
        };
      }
      if (typeof snap.eqPreset === 'string' || Array.isArray(snap.eqBands)) {
        const nextPreset =
          typeof snap.eqPreset === 'string'
            ? normalizeEqPreset(snap.eqPreset)
            : (lastNativeEqRef.current?.eqPreset ?? 'off');
        const nextBands = Array.isArray(snap.eqBands)
          ? normalizeEqBands(snap.eqBands)
          : getPresetBands(nextPreset, lastNativeEqRef.current?.eqBands ?? DEFAULT_EQ_BANDS);
        const effectiveBands = getPresetBands(nextPreset, nextBands);

        if (typeof snap.eqPreset === 'string') {
          setEqPresetState(nextPreset);
        }
        if (Array.isArray(snap.eqBands)) {
          setEqBandsState((prev) =>
            prev.length === nextBands.length && prev.every((v, i) => v === nextBands[i])
              ? prev
              : nextBands
          );
        }

        const activeBookId = bookRef.current?.id;
        if (activeBookId && snap.bookId === activeBookId) {
          const prevNative = lastNativeEqRef.current;
          const changedFromPrevious =
            prevNative !== null &&
            prevNative.bookId === activeBookId &&
            (prevNative.eqPreset !== nextPreset ||
              prevNative.eqBands.some((v, i) => Math.abs(v - (effectiveBands[i] ?? 0)) > 0.01));

          lastNativeEqRef.current = {
            bookId: activeBookId,
            eqPreset: nextPreset,
            eqBands: effectiveBands,
          };

          if (changedFromPrevious) {
            setHasBookEqOverride(eqDiffersFromDefaultRef.current(nextPreset, effectiveBands));
            setBookPlaybackOverride(activeBookId, {
              eqPreset: nextPreset,
              eqBands: effectiveBands,
            });
          }
        }
      }
      setSleepTimer((prev) => reconcileNativeSleepTimer(prev, snap));
      const nextSleepRemaining = snap.sleepTimerKind === 'minutes' ? snap.sleepRemainingSec : null;
      timeGateRef.current!.pushSleepRemaining(nextSleepRemaining);
      if (snap.progress) {
        notifyProgressListeners(snap.progress);
      }
      if (
        typeof snap.bookmarkReturnOverallSec === 'number' &&
        Number.isFinite(snap.bookmarkReturnOverallSec)
      ) {
        const existing = bookmarkReturnPositionRef.current;
        if (
          !existing ||
          existing.bookId !== snap.bookId ||
          Math.abs(existing.overallTimeSec - snap.bookmarkReturnOverallSec) > 0.5 ||
          existing.bookmarkTitle !== (snap.bookmarkReturnTitle ?? null)
        ) {
          setBookmarkReturnPosition({
            bookId: snap.bookId,
            trackIndex: 0,
            trackId: null,
            positionSec: 0,
            overallTimeSec: Math.max(0, snap.bookmarkReturnOverallSec),
            bookmarkTitle: snap.bookmarkReturnTitle ?? null,
          });
        }
      } else if (snap.bookmarkReturnOverallSec === null && bookmarkReturnPositionRef.current) {
        setBookmarkReturnPosition(null);
      }
    };

    window.addEventListener(NATIVE_STATE_EVENT, onNativeState);
    getNativeBridge()?.requestStateSync();
    return () => {
      window.removeEventListener(NATIVE_STATE_EVENT, onNativeState);
    };
  }, [notifyProgressListeners, setUserClosed, syncBookmarksForBook]);

  useEffect(() => {
    if (book && !userClosedRef.current) {
      persistStandbySnapshot();
    }
  }, [book, currentTrackIndex, isPlaying, persistStandbySnapshot]);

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
        seek(entry.positionSec);
      }
    },
    [isPlaying, recordPositionHistory, seek, selectTrack]
  );

  const previewTone = useCallback(
    (event: ToneEvent, preset: AnyTonePreset, loudnessPercent: number, duckPercent: number) => {
      const clampedLoudness = Math.max(0, Math.min(100, Math.round(loudnessPercent)));
      if (clampedLoudness <= 0) return;
      const clampedDuck = clampToneDuckPercent(duckPercent);
      if (!isNativeAndroid() && clampedDuck > 0) {
        duckAudioElement(audioRef.current, getToneDurationMs(event, preset), {
          duckRatio: duckPercentToVolumeRatio(clampedDuck),
        });
      }
      playTone(event, preset, clampedLoudness, clampedDuck);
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
      smartRewindEnabled: prefs.smartRewindEnabled,
      smartRewindMaxSec: prefs.smartRewindMaxSec,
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
      headsetRewindToneEnabled: prefs.headsetRewindToneEnabled,
      headsetRewindTonePreset: prefs.headsetRewindTonePreset,
      headsetRewindToneLoudness: prefs.headsetRewindToneLoudness,
      headsetRewindToneDuckPercent: prefs.headsetRewindToneDuckPercent,
      pageTransitionMs: prefs.pageTransitionMs,
      theme: prefs.theme,
      customThemes: prefs.customThemes,
      themeStyle: prefs.themeStyle,
      customSearchLinks: prefs.customSearchLinks,
      searchAllLibraries: prefs.searchAllLibraries,
      homeLayout: prefs.homeLayout,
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
      applyCurrentRateAsDefault,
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
      applyCurrentBoostAsDefault,
      resetBookBoostToDefault,
      setEqPreset,
      setEqBand,
      resetEq,
      setDefaultEqPreset,
      setDefaultEqBand,
      resetDefaultEq,
      applyCurrentEqAsDefault,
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
      prefs.pageTransitionMs,
      prefs.theme,
      prefs.customThemes,
      prefs.themeStyle,
      prefs.customSearchLinks,
      prefs.searchAllLibraries,
      prefs.homeLayout,
      prefs.rewindSec,
      prefs.smartRewindEnabled,
      prefs.smartRewindMaxSec,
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
      previewTone,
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
      applyCurrentRateAsDefault,
      resetBookRateToDefault,
      applyCurrentBoostAsDefault,
      resetBookBoostToDefault,
      setEqPreset,
      setEqBand,
      resetEq,
      setDefaultVolumeBoostDb,
      setDefaultEqPreset,
      setDefaultEqBand,
      resetDefaultEq,
      applyCurrentEqAsDefault,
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
      revokeActiveObjectUrl();
    };
  }, [revokeActiveObjectUrl]);

  return (
    <PlayerStateContext.Provider value={stateValue}>
      <PlayerTimeContext.Provider value={timeValue}>{children}</PlayerTimeContext.Provider>
    </PlayerStateContext.Provider>
  );
}

export function usePlayerState(): PlayerStateContextValue {
  const ctx = useContext(PlayerStateContext);
  if (!ctx) throw new Error('usePlayerState must be used within PlayerProvider');
  return ctx;
}

export function usePlayerTime(): PlayerTimeContextValue {
  const ctx = useContext(PlayerTimeContext);
  if (!ctx) throw new Error('usePlayerTime must be used within PlayerProvider');
  return ctx;
}

export function usePlayer(): PlayerContextValue {
  const state = useContext(PlayerStateContext);
  const time = useContext(PlayerTimeContext);
  if (!state || !time) throw new Error('usePlayer must be used within PlayerProvider');
  return useMemo(() => ({ ...state, ...time }), [state, time]);
}
