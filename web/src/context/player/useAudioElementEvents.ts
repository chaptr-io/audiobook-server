import { type MutableRefObject, useEffect, useRef } from 'react';
import type { PlaybackActivityPauseReason } from '../../lib/api/activity';
import { refreshAuthCookieDetailed } from '../../lib/api/client';
import { type BookTimeline, findActiveTimelineChapter } from '../../lib/chapters';
import { findActiveChapter } from '../../lib/format';
import { isNativeAndroid } from '../../lib/native-bridge';
import { classifyPlaybackError } from '../../lib/playback-error';
import { type BufferingDelayController, hasLoadedAudioSource } from '../../lib/player-buffering';
import type { SleepTimerMode, TimeUpdateGate } from '../../lib/player-time-gate';
import {
  isOfflineBlobAudioSource,
  isRecoverableWebStreamError,
  type WebStreamRecoveryManager,
} from '../../lib/stream-recovery';
import {
  computeSleepTimerFadeMultiplier,
  playToneLazy,
  resolveToneLoudness,
  setAudioFadeMultiplier,
  shouldTriggerSleepWarning,
} from '../../lib/tones-config';
import type { BookDetail, PlaybackPositionHistoryReason } from '../../types/api';
import type { StoredPlayerPreferences } from './preferences';

export interface UseAudioElementEventsOptions {
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  volumeRef: MutableRefObject<number>;
  mutedRef: MutableRefObject<boolean>;
  bookRef: MutableRefObject<BookDetail | null>;
  trackIndexRef: MutableRefObject<number>;
  currentTimeRef: MutableRefObject<number>;
  pendingSeekRef: MutableRefObject<number | null>;
  timeGateRef: MutableRefObject<TimeUpdateGate | null>;
  bufferingControllerRef: MutableRefObject<BufferingDelayController | null>;
  hasUnsyncedLocalChangeRef: MutableRefObject<boolean>;
  lastLocalProgressMsRef: MutableRefObject<number | null>;
  sleepTimerRef: MutableRefObject<SleepTimerMode>;
  lastChapterIdRef: MutableRefObject<string | null>;
  timelineRef: MutableRefObject<BookTimeline | null>;
  prefsRef: MutableRefObject<StoredPlayerPreferences>;
  playbackRateRef: MutableRefObject<number>;
  sleepWarningFiredKeyRef: MutableRefObject<string | null>;
  audioUnlockedRef: MutableRefObject<boolean>;
  suppressNextPlayHistoryRef: MutableRefObject<boolean>;
  suppressNextPauseHistoryRef: MutableRefObject<boolean>;
  suppressInternalPauseRef: MutableRefObject<boolean>;
  finishedBookIdRef: MutableRefObject<string | null>;
  pendingPlayReasonRef: MutableRefObject<PlaybackPositionHistoryReason | null>;
  pendingPauseReasonRef: MutableRefObject<PlaybackActivityPauseReason | null>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  recordPositionHistoryRef: MutableRefObject<(reason: PlaybackPositionHistoryReason) => void>;
  sleepTimerExpiredJustNowRef: MutableRefObject<boolean>;
  streamRecoveryRef: MutableRefObject<WebStreamRecoveryManager>;
  activeObjectUrlRef: MutableRefObject<string | null>;
  audioLoadGenRef: MutableRefObject<number>;
  scheduleRecoverableFailureRef: MutableRefObject<(mediaErrorCode: number | null) => void>;
  playbackRate: number;
  duration: number;
  setDuration: (d: number) => void;
  setCurrentTime: (t: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setIsBuffering: (buffering: boolean) => void;
  setPlaybackError: (err: string | null) => void;
  setSleepTimer: (mode: SleepTimerMode) => void;
  resumeAudioContextIfCreated: () => void;
  emitPlaybackActivity: (
    event: 'play_started' | 'play_paused' | 'sleep_timer_warning',
    extra?: { pauseReason?: PlaybackActivityPauseReason | null }
  ) => void;
  armStallWatchdog: () => void;
  clearStallTimer: () => void;
  cancelStreamRecovery: () => void;
  commitListeningDelta: (pauseAfter?: boolean) => void;
  ensureListeningSessionRunning: () => void;
  flushListeningSession: (opts?: {
    force?: boolean;
    keepalive?: boolean;
    clearAfter?: boolean;
  }) => Promise<void>;
  loadTrackIntoAudio: (
    targetBook: BookDetail,
    idx: number,
    seekTo: number,
    autoPlay: boolean,
    opts?: { forceStream?: boolean; suppressPlayPauseHistory?: boolean }
  ) => Promise<void>;
  syncProgressNow: (opts?: {
    isFinished?: boolean;
    creditDuration?: boolean;
    overrideTrackId?: string;
    overridePosition?: number;
    requireActiveOrDirty?: boolean;
  }) => Promise<void>;
  onBookFinished?: (finishedBook: BookDetail) => void;
}

export function useAudioElementEvents(opts: UseAudioElementEventsOptions): void {
  const {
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
    onBookFinished,
  } = opts;

  const durationRef = useRef(duration);
  durationRef.current = duration;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
      audio.playbackRate = playbackRateRef.current;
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
          sleepTimerExpiredJustNowRef.current = true;
          emitPlaybackActivity('play_paused', { pauseReason: 'pause_sleep_timer' });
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
              const overallSec = (tl.trackOffsets[trackIndexRef.current] ?? 0) + t;
              remAudioSec = Math.max(0, chapter.bookEndSec - overallSec);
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
            const exactRealRemSec = remAudioSec / Math.max(0.5, playbackRateRef.current);
            const realRemSec = Math.ceil(exactRealRemSec);
            const fadeMult = computeSleepTimerFadeMultiplier({
              enabled: currentPrefs.sleepTimerFadeOutEnabled,
              isPlaying: true,
              remainingSec: exactRealRemSec,
              fadeDurationSec: currentPrefs.sleepTimerFadeOutSec,
            });
            setAudioFadeMultiplier(audio, fadeMult, mutedRef.current ? 0 : volumeRef.current);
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
              playToneLazy(
                'sleep_timer_warning',
                currentPrefs.sleepTimerWarningTonePreset,
                loudness,
                duckPercent,
                audio
              );
              emitPlaybackActivity('sleep_timer_warning');
            }
          }
        }
      }
    };

    const onPlay = () => {
      if (!hasLoadedAudioSource(audio)) return;
      suppressInternalPauseRef.current = false;
      finishedBookIdRef.current = null;
      audioUnlockedRef.current = true;
      resumeAudioContextIfCreated();
      clearStallTimer();
      setIsPlaying(true);
      const pendingPlayReason = pendingPlayReasonRef.current;
      pendingPlayReasonRef.current = null;
      pendingPauseReasonRef.current = null;
      if (suppressNextPlayHistoryRef.current) {
        suppressNextPlayHistoryRef.current = false;
      } else if (!isPreviewOnlyRef.current) {
        recordPositionHistoryRef.current(pendingPlayReason ?? 'resume');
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
      if (suppressInternalPauseRef.current) {
        suppressInternalPauseRef.current = false;
        suppressNextPauseHistoryRef.current = false;
        pendingPauseReasonRef.current = null;
        return;
      }
      if (!hasLoadedAudioSource(audio)) return;
      bufferingControllerRef.current!.clear();
      setIsPlaying(false);
      const pendingPauseReason = pendingPauseReasonRef.current;
      pendingPauseReasonRef.current = null;
      pendingPlayReasonRef.current = null;
      const isSleepTimerPause = sleepTimerExpiredJustNowRef.current;
      const pauseReason: PlaybackActivityPauseReason = isSleepTimerPause
        ? 'pause_sleep_timer'
        : (pendingPauseReason ?? 'pause');
      if (suppressNextPauseHistoryRef.current) {
        suppressNextPauseHistoryRef.current = false;
      } else if (!audio.ended && !isPreviewOnlyRef.current) {
        recordPositionHistoryRef.current(pauseReason);
      }
      if (isSleepTimerPause) {
        sleepTimerExpiredJustNowRef.current = false;
      } else if (!audio.ended) {
        emitPlaybackActivity('play_paused', { pauseReason });
      }
      sleepWarningFiredKeyRef.current = null;
      setAudioFadeMultiplier(audio, 1, mutedRef.current ? 0 : volumeRef.current);
      commitListeningDelta(true);
      void flushListeningSession({ force: true });
      if (!audio.ended) {
        // Reset sleep timer back to full duration (paused) whenever playback pauses manually
        const st = sleepTimerRef.current;
        if (st.kind === 'minutes' && st.endsAtMs !== null) {
          setSleepTimer({
            kind: 'minutes',
            durationSec: st.durationSec,
            endsAtMs: null,
          });
        }
        void syncProgressNow({ requireActiveOrDirty: true });
      }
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
        emitPlaybackActivity('play_paused', { pauseReason: 'pause' });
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

      const nextIdx = trackIndexRef.current + 1;
      if (sleepTimerRef.current.kind === 'end_of_chapter') {
        lastChapterIdRef.current = null;
        sleepTimerExpiredJustNowRef.current = true;
        emitPlaybackActivity('play_paused', { pauseReason: 'pause_sleep_timer' });
        if (nextIdx < activeBook.tracks.length) {
          setIsPlaying(false);
          commitListeningDelta(true);
          void flushListeningSession({ force: true });
          void loadTrackIntoAudio(activeBook, nextIdx, 0, false, {
            suppressPlayPauseHistory: true,
          });
          const nextTrackItem = activeBook.tracks[nextIdx];
          if (nextTrackItem) {
            void syncProgressNow({ overrideTrackId: nextTrackItem.id, overridePosition: 0 });
          } else {
            void syncProgressNow();
          }
        } else {
          sleepTimerExpiredJustNowRef.current = false;
          finishedBookIdRef.current = activeBook.id;
          setIsPlaying(false);
          void flushListeningSession({ force: true, clearAfter: true });
          void syncProgressNow({
            isFinished: true,
            creditDuration: false,
            overridePosition:
              Number.isFinite(audio.duration) && audio.duration > 0
                ? audio.duration
                : durationRef.current,
          });
        }
        return;
      }

      if (nextIdx < activeBook.tracks.length) {
        void loadTrackIntoAudio(activeBook, nextIdx, 0, true, {
          suppressPlayPauseHistory: true,
        });
        const nextTrackItem = activeBook.tracks[nextIdx];
        if (nextTrackItem) {
          void syncProgressNow({ overrideTrackId: nextTrackItem.id, overridePosition: 0 });
        }
      } else {
        finishedBookIdRef.current = activeBook.id;
        setIsPlaying(false);
        void flushListeningSession({ force: true, clearAfter: true });
        void syncProgressNow({
          isFinished: true,
          creditDuration: false,
          overridePosition:
            Number.isFinite(audio.duration) && audio.duration > 0
              ? audio.duration
              : durationRef.current,
        });
        onBookFinished?.(activeBook);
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
    activeObjectUrlRef,
    armStallWatchdog,
    audioLoadGenRef,
    audioRef,
    audioUnlockedRef,
    bookRef,
    bufferingControllerRef,
    cancelStreamRecovery,
    clearStallTimer,
    commitListeningDelta,
    currentTimeRef,
    emitPlaybackActivity,
    ensureListeningSessionRunning,
    flushListeningSession,
    hasUnsyncedLocalChangeRef,
    isPreviewOnlyRef,
    lastChapterIdRef,
    lastLocalProgressMsRef,
    loadTrackIntoAudio,
    mutedRef,
    pendingPauseReasonRef,
    pendingPlayReasonRef,
    pendingSeekRef,
    playbackRateRef,
    prefsRef,
    recordPositionHistoryRef,
    resumeAudioContextIfCreated,
    scheduleRecoverableFailureRef,
    setCurrentTime,
    setDuration,
    setIsBuffering,
    setIsPlaying,
    setPlaybackError,
    setSleepTimer,
    sleepTimerExpiredJustNowRef,
    sleepTimerRef,
    sleepWarningFiredKeyRef,
    streamRecoveryRef,
    suppressNextPauseHistoryRef,
    suppressNextPlayHistoryRef,
    suppressInternalPauseRef,
    finishedBookIdRef,
    syncProgressNow,
    onBookFinished,
    volumeRef,
    timeGateRef,
    timelineRef,
    trackIndexRef,
  ]);
}
