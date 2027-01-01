import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
} from 'react';
import { ensureFreshSession } from '../../lib/api/client';
import type { BookmarkReturnPosition } from '../../lib/bookmark-return';
import { SERVER_RECONNECTED_EVENT } from '../../lib/events';
import { findActiveChapter } from '../../lib/format';
import { isNativeAndroid } from '../../lib/native-bridge';
import { classifyPlaybackError, isBenignPlayRejection } from '../../lib/playback-error';
import type { BufferingDelayController } from '../../lib/player-buffering';
import type { TimeUpdateGate } from '../../lib/player-time-gate';
import {
  buildStreamLoadUrl,
  isOfflineBlobAudioSource,
  type WebStreamRecoveryManager,
  type WebStreamRecoveryTarget,
} from '../../lib/stream-recovery';
import type { BookDetail } from '../../types/api';
import { DOWNLOAD_COMPLETED_EVENT, DOWNLOAD_DELETED_EVENT } from '../DownloadsContext';
import type { PlaybackSource } from './types';

export interface UseAudioTrackLoaderParams {
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  bookRef: MutableRefObject<BookDetail | null>;
  trackIndexRef: MutableRefObject<number>;
  currentTimeRef: MutableRefObject<number>;
  playbackRateRef: MutableRefObject<number>;
  volumeRef: MutableRefObject<number>;
  mutedRef: MutableRefObject<boolean>;
  activeObjectUrlRef: MutableRefObject<string | null>;
  loadedStreamUrlRef: MutableRefObject<string | null>;
  audioLoadGenRef: MutableRefObject<number>;
  pendingSeekRef: MutableRefObject<number | null>;
  hasUnsyncedLocalChangeRef: MutableRefObject<boolean>;
  finishedBookIdRef: MutableRefObject<string | null>;
  suppressInternalPauseRef: MutableRefObject<boolean>;
  suppressNextPlayHistoryRef: MutableRefObject<boolean>;
  suppressNextPauseHistoryRef: MutableRefObject<boolean>;
  lastChapterIdRef: MutableRefObject<string | null>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  previewNativePausePendingRef: MutableRefObject<{ untilMs: number } | null>;
  bookmarkReturnPositionRef: MutableRefObject<BookmarkReturnPosition | null>;
  streamRecoveryRef: MutableRefObject<WebStreamRecoveryManager>;
  recoveryTimerRef: MutableRefObject<number | null>;
  stallTimerRef: MutableRefObject<number | null>;
  scheduleRecoverableFailureRef: MutableRefObject<(mediaErrorCode: number | null) => boolean>;
  timeGateRef: MutableRefObject<TimeUpdateGate | null>;
  bufferingControllerRef: MutableRefObject<BufferingDelayController | null>;
  setBook: Dispatch<SetStateAction<BookDetail | null>>;
  setCurrentTrackIndex: Dispatch<SetStateAction<number>>;
  setCurrentTime: Dispatch<SetStateAction<number>>;
  setDuration: Dispatch<SetStateAction<number>>;
  setIsPlaying: Dispatch<SetStateAction<boolean>>;
  setIsBuffering: Dispatch<SetStateAction<boolean>>;
  setIsPreviewOnly: Dispatch<SetStateAction<boolean>>;
  setPlaybackSource: Dispatch<SetStateAction<PlaybackSource>>;
  setPlaybackError: Dispatch<SetStateAction<string | null>>;
  setBookmarkReturnPosition: (next: BookmarkReturnPosition | null) => void;
  loadOfflineDb: () => Promise<typeof import('../../lib/offline-db')>;
}

export function useAudioTrackLoader({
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
}: UseAudioTrackLoaderParams) {
  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, [stallTimerRef]);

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
  }, [activeObjectUrlRef, audioRef, bookRef, scheduleRecoverableFailureRef, stallTimerRef]);

  const cancelStreamRecovery = useCallback(() => {
    if (recoveryTimerRef.current !== null) {
      window.clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
    clearStallTimer();
    streamRecoveryRef.current.reset();
  }, [clearStallTimer, recoveryTimerRef, streamRecoveryRef]);

  const revokeActiveObjectUrl = useCallback(() => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, [activeObjectUrlRef]);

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
    [
      activeObjectUrlRef,
      armStallWatchdog,
      audioLoadGenRef,
      audioRef,
      bookRef,
      bookmarkReturnPositionRef,
      bufferingControllerRef,
      clearStallTimer,
      currentTimeRef,
      finishedBookIdRef,
      hasUnsyncedLocalChangeRef,
      lastChapterIdRef,
      loadOfflineDb,
      loadedStreamUrlRef,
      mutedRef,
      pendingSeekRef,
      playbackRateRef,
      setBook,
      setBookmarkReturnPosition,
      setCurrentTime,
      setCurrentTrackIndex,
      setDuration,
      setIsBuffering,
      setIsPlaying,
      setPlaybackError,
      setPlaybackSource,
      suppressInternalPauseRef,
      suppressNextPauseHistoryRef,
      suppressNextPlayHistoryRef,
      timeGateRef,
      trackIndexRef,
      volumeRef,
    ]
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
    [bookRef, loadTrackIntoAudio]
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
    [
      activeObjectUrlRef,
      audioRef,
      bookRef,
      bufferingControllerRef,
      currentTimeRef,
      recoveryTimerRef,
      setPlaybackError,
      streamRecoveryRef,
      trackIndexRef,
      triggerStreamRecovery,
    ]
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
  }, [recoveryTimerRef, streamRecoveryRef, triggerStreamRecovery]);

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
  }, [
    audioLoadGenRef,
    audioRef,
    bufferingControllerRef,
    cancelStreamRecovery,
    clearStallTimer,
    isPreviewOnlyRef,
    loadedStreamUrlRef,
    pendingSeekRef,
    previewNativePausePendingRef,
    revokeActiveObjectUrl,
    setIsPreviewOnly,
    suppressNextPauseHistoryRef,
  ]);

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
  }, [activeObjectUrlRef, audioRef, bookRef, currentTimeRef, loadTrackIntoAudio, trackIndexRef]);

  return {
    clearStallTimer,
    armStallWatchdog,
    cancelStreamRecovery,
    revokeActiveObjectUrl,
    loadTrackIntoAudio,
    stopPreviewAudio,
  };
}
