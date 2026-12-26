import { type Dispatch, type MutableRefObject, type SetStateAction, useEffect } from 'react';
import { booksApi } from '../../lib/api/books';
import {
  DEFAULT_EQ_BANDS,
  type EqBands,
  type EqPresetId,
  getPresetBands,
  normalizeEqBands,
  normalizeEqPreset,
} from '../../lib/audio-eq';
import { setBookPlaybackOverride } from '../../lib/book-playback-overrides';
import type { BookmarkReturnPosition } from '../../lib/bookmark-return';
import { resolvePlaybackBookDetail } from '../../lib/download-sync';
import {
  getNativeBridge,
  getNativeOfflineBookDetail,
  isNativeAndroid,
  NATIVE_STATE_EVENT,
  type NativePlayerStateSnapshot,
} from '../../lib/native-bridge';
import { clearCachedPlayerStandby } from '../../lib/player-standby-cache';
import {
  reconcileNativeSleepTimer,
  type SleepTimerMode,
  type TimeUpdateGate,
} from '../../lib/player-time-gate';
import { clampVolumeBoostDb } from '../../lib/volume-boost';
import type { BookDetail, Bookmark, Progress } from '../../types/api';
import { type StoredPlayerPreferences, sleepTimerModeFromPrefs } from './preferences';
import type { PlaybackSource } from './types';

export interface NativeAudioSnapshotRef {
  bookId: string;
  playbackRate: number;
  volumeBoostDb: number;
  autoNormalizeEnabled: boolean;
  drcEnabled: boolean;
}

export interface NativeEqSnapshotRef {
  bookId: string;
  eqPreset: EqPresetId;
  eqBands: EqBands;
}

export interface UseNativeAndroidSyncParams {
  bookRef: MutableRefObject<BookDetail | null>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  previewNativePausePendingRef: MutableRefObject<{ untilMs: number } | null>;
  isStandbyBookRef: MutableRefObject<boolean>;
  isCachedStandbyRef: MutableRefObject<boolean>;
  nativeHadActiveBookRef: MutableRefObject<boolean>;
  pendingNativeBookRef: MutableRefObject<{ bookId: string; untilMs: number } | null>;
  prefsRef: MutableRefObject<StoredPlayerPreferences>;
  timeGateRef: MutableRefObject<TimeUpdateGate | null>;
  trackIndexRef: MutableRefObject<number>;
  currentTimeRef: MutableRefObject<number>;
  defaultPlaybackRateRef: MutableRefObject<number>;
  defaultVolumeBoostDbRef: MutableRefObject<number>;
  lastNativeAudioRef: MutableRefObject<NativeAudioSnapshotRef | null>;
  lastNativeEqRef: MutableRefObject<NativeEqSnapshotRef | null>;
  eqDiffersFromDefaultRef: MutableRefObject<(preset: EqPresetId, bands: EqBands) => boolean>;
  bookmarkReturnPositionRef: MutableRefObject<BookmarkReturnPosition | null>;
  setBook: Dispatch<SetStateAction<BookDetail | null>>;
  setPrefsState: Dispatch<SetStateAction<StoredPlayerPreferences>>;
  setIsPlaying: Dispatch<SetStateAction<boolean>>;
  setIsBuffering: Dispatch<SetStateAction<boolean>>;
  setPlaybackSource: Dispatch<SetStateAction<PlaybackSource>>;
  setPlaybackError: Dispatch<SetStateAction<string | null>>;
  setCurrentTime: Dispatch<SetStateAction<number>>;
  setDuration: Dispatch<SetStateAction<number>>;
  setSleepTimer: Dispatch<SetStateAction<SleepTimerMode>>;
  setSleepRemainingSec: Dispatch<SetStateAction<number | null>>;
  setUserClosed: (closed: boolean) => void;
  setCurrentTrackIndex: Dispatch<SetStateAction<number>>;
  setDefaultPlaybackRateState: Dispatch<SetStateAction<number>>;
  setPlaybackRateState: Dispatch<SetStateAction<number>>;
  setHasBookRateOverride: Dispatch<SetStateAction<boolean>>;
  setDefaultVolumeBoostDbState: Dispatch<SetStateAction<number>>;
  setVolumeBoostDbState: Dispatch<SetStateAction<number>>;
  setHasBookBoostOverride: Dispatch<SetStateAction<boolean>>;
  setAutoNormalizeEnabledState: Dispatch<SetStateAction<boolean>>;
  setHasBookAutoNormalizeOverride: Dispatch<SetStateAction<boolean>>;
  setDrcEnabledState: Dispatch<SetStateAction<boolean>>;
  setHasBookDrcOverride: Dispatch<SetStateAction<boolean>>;
  setDefaultEqPresetState: Dispatch<SetStateAction<EqPresetId>>;
  setDefaultEqBandsState: Dispatch<SetStateAction<EqBands>>;
  setEqPresetState: Dispatch<SetStateAction<EqPresetId>>;
  setEqBandsState: Dispatch<SetStateAction<EqBands>>;
  setHasBookEqOverride: Dispatch<SetStateAction<boolean>>;
  setBookmarkReturnPosition: (next: BookmarkReturnPosition | null) => void;
  stopPreviewAudio: () => void;
  notifyProgressListeners: (progress: Progress) => void;
  syncBookmarksForBook: (bookId: string, items: Bookmark[]) => void;
}

export function useNativeAndroidSync(params: UseNativeAndroidSyncParams): void {
  const {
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
  } = params;

  useEffect(() => {
    if (!isNativeAndroid()) return;

    let fetchingBookId: string | null = null;
    const onNativeState = (ev: Event) => {
      const snap = (ev as CustomEvent<NativePlayerStateSnapshot>).detail;
      if (!snap) return;

      // Preview-only items (recycled audio versions, recycled inbox items) play in the WebView
      // HTML5 <audio> element rather than native ExoPlayer. Do not let paused/idle native state
      // snapshots (including the pause echo right after playPreviewBook pauses native) overwrite
      // the active preview book or isPlaying state.
      if (isPreviewOnlyRef.current) {
        if (!snap.bookId || !snap.isPlaying) {
          previewNativePausePendingRef.current = null;
          return;
        }
        // Ignore in-flight playing ticks while native finishes pausing after playPreviewBook.
        if (
          previewNativePausePendingRef.current &&
          Date.now() < previewNativePausePendingRef.current.untilMs
        ) {
          return;
        }
        // Native playback was explicitly resumed externally (native mini-player, notification,
        // Bluetooth, or Android Auto): stop the HTML5 preview and hand control back to native.
        stopPreviewAudio();
      }

      if (!snap.bookId) {
        if (
          isStandbyBookRef.current ||
          !nativeHadActiveBookRef.current ||
          (pendingNativeBookRef.current !== null &&
            Date.now() < pendingNativeBookRef.current.untilMs)
        ) {
          return;
        }
        fetchingBookId = null;
        nativeHadActiveBookRef.current = false;
        isCachedStandbyRef.current = false;
        clearCachedPlayerStandby();
        const armed = sleepTimerModeFromPrefs(prefsRef.current, false);
        timeGateRef.current!.clearPending();
        setBook(null);
        setIsPlaying(false);
        setIsBuffering(false);
        setPlaybackSource(null);
        setPlaybackError(null);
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

      // COMPAT(android < 1.16.16): older APKs omit activeVersionId from NativePlayerStateSnapshot.
      const snapVersionId =
        typeof snap.activeVersionId === 'string' && snap.activeVersionId.trim().length > 0
          ? snap.activeVersionId.trim()
          : null;
      const loadedVersionMismatch = Boolean(
        snapVersionId &&
        bookRef.current?.id === snap.bookId &&
        bookRef.current?.activeVersionId &&
        bookRef.current.activeVersionId !== snapVersionId
      );
      const needsBookFetch =
        bookRef.current?.id !== snap.bookId || isCachedStandbyRef.current || loadedVersionMismatch;
      const fetchKey = `${snap.bookId}:${snapVersionId ?? ''}`;
      if (needsBookFetch && fetchingBookId !== fetchKey) {
        const canUseOffline = (candidate: BookDetail | null) =>
          Boolean(
            candidate &&
            snap.isPlayingLocal !== false &&
            (!snapVersionId || candidate.activeVersionId === snapVersionId)
          );
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const offlineBook = getNativeOfflineBookDetail(snap.bookId);
          if (offlineBook && canUseOffline(offlineBook)) {
            isCachedStandbyRef.current = false;
            bookRef.current = offlineBook;
            setBook(offlineBook);
            syncBookmarksForBook(offlineBook.id, offlineBook.bookmarks);
          }
        } else {
          fetchingBookId = fetchKey;
          void booksApi
            .getBook(snap.bookId, snapVersionId ?? undefined)
            .then((fresh) => {
              if (fetchingBookId === fetchKey) {
                const offlineBook = getNativeOfflineBookDetail(snap.bookId!);
                const resolvedBook =
                  offlineBook && canUseOffline(offlineBook)
                    ? (resolvePlaybackBookDetail(fresh, offlineBook).detail ?? fresh)
                    : fresh;
                isCachedStandbyRef.current = false;
                bookRef.current = resolvedBook;
                setBook(resolvedBook);
                syncBookmarksForBook(resolvedBook.id, resolvedBook.bookmarks);
              }
            })
            .catch(() => {
              const offlineBook = getNativeOfflineBookDetail(snap.bookId!);
              if (offlineBook && canUseOffline(offlineBook) && fetchingBookId === fetchKey) {
                isCachedStandbyRef.current = false;
                bookRef.current = offlineBook;
                setBook(offlineBook);
                syncBookmarksForBook(offlineBook.id, offlineBook.bookmarks);
              }
            })
            .finally(() => {
              if (fetchingBookId === fetchKey) fetchingBookId = null;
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
      if (typeof snap.isPlayingLocal === 'boolean') {
        setPlaybackSource(snap.isPlayingLocal ? 'local' : 'stream');
      }
      if ('playbackError' in snap) {
        setPlaybackError(snap.playbackError ?? null);
      }

      // Sync global defaults from native snapshots before evaluating per-book overrides so
      // changing a global default from Native Player Settings never pins a bogus override.
      const nextDefaultRate =
        typeof snap.defaultPlaybackRate === 'number' &&
        Number.isFinite(snap.defaultPlaybackRate) &&
        snap.defaultPlaybackRate > 0
          ? Math.max(0.5, Math.min(3, Math.round(snap.defaultPlaybackRate * 40) / 40))
          : null;
      if (nextDefaultRate !== null) {
        defaultPlaybackRateRef.current = nextDefaultRate;
        setDefaultPlaybackRateState(nextDefaultRate);
      }
      const nextDefaultBoost =
        typeof snap.defaultVolumeBoostDb === 'number' && Number.isFinite(snap.defaultVolumeBoostDb)
          ? clampVolumeBoostDb(snap.defaultVolumeBoostDb)
          : null;
      if (nextDefaultBoost !== null) {
        defaultVolumeBoostDbRef.current = nextDefaultBoost;
        setDefaultVolumeBoostDbState(nextDefaultBoost);
      }
      const nextDefaultAutoNorm =
        typeof snap.defaultAutoNormalizeEnabled === 'boolean'
          ? snap.defaultAutoNormalizeEnabled
          : null;
      const nextDefaultDrc =
        typeof snap.defaultDrcEnabled === 'boolean' ? snap.defaultDrcEnabled : null;
      if (nextDefaultAutoNorm !== null || nextDefaultDrc !== null) {
        const autoNormChanged =
          nextDefaultAutoNorm !== null &&
          prefsRef.current.autoNormalizeEnabled !== nextDefaultAutoNorm;
        const drcChanged =
          nextDefaultDrc !== null && prefsRef.current.drcEnabled !== nextDefaultDrc;
        if (autoNormChanged || drcChanged) {
          const nextPrefs: StoredPlayerPreferences = {
            ...prefsRef.current,
            ...(nextDefaultAutoNorm !== null ? { autoNormalizeEnabled: nextDefaultAutoNorm } : {}),
            ...(nextDefaultDrc !== null ? { drcEnabled: nextDefaultDrc } : {}),
          };
          prefsRef.current = nextPrefs;
          setPrefsState(nextPrefs);
        }
      }
      const effectiveDefaultRate = nextDefaultRate ?? defaultPlaybackRateRef.current;
      const effectiveDefaultBoost = nextDefaultBoost ?? defaultVolumeBoostDbRef.current;
      const effectiveDefaultAutoNorm = nextDefaultAutoNorm ?? prefsRef.current.autoNormalizeEnabled;
      const effectiveDefaultDrc = nextDefaultDrc ?? prefsRef.current.drcEnabled;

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
        if (activeAudioBookId && snap.bookId === activeAudioBookId) {
          const differs = Math.abs(nextNativeRate - effectiveDefaultRate) > 0.001;
          setHasBookRateOverride(differs);
          if (
            isSameNativeAudioBook &&
            Math.abs(prevNativeAudio!.playbackRate - nextNativeRate) > 0.001
          ) {
            setBookPlaybackOverride(activeAudioBookId, {
              playbackRate: differs ? nextNativeRate : null,
            });
          }
        }
      }
      const nextNativeBoost =
        typeof snap.volumeBoostDb === 'number' && Number.isFinite(snap.volumeBoostDb)
          ? clampVolumeBoostDb(snap.volumeBoostDb)
          : null;
      if (nextNativeBoost !== null) {
        setVolumeBoostDbState(nextNativeBoost);
        if (activeAudioBookId && snap.bookId === activeAudioBookId) {
          const differs = nextNativeBoost !== effectiveDefaultBoost;
          setHasBookBoostOverride(differs);
          if (isSameNativeAudioBook && prevNativeAudio!.volumeBoostDb !== nextNativeBoost) {
            setBookPlaybackOverride(activeAudioBookId, {
              volumeBoostDb: differs ? nextNativeBoost : null,
            });
          }
        }
      }
      const nextNativeAutoNorm =
        typeof snap.autoNormalizeEnabled === 'boolean' ? snap.autoNormalizeEnabled : null;
      if (nextNativeAutoNorm !== null) {
        setAutoNormalizeEnabledState(nextNativeAutoNorm);
        if (activeAudioBookId && snap.bookId === activeAudioBookId) {
          const differs = nextNativeAutoNorm !== effectiveDefaultAutoNorm;
          setHasBookAutoNormalizeOverride(differs);
          if (
            isSameNativeAudioBook &&
            prevNativeAudio!.autoNormalizeEnabled !== nextNativeAutoNorm
          ) {
            setBookPlaybackOverride(activeAudioBookId, {
              autoNormalizeEnabled: differs ? nextNativeAutoNorm : null,
            });
          }
        }
      }
      const nextNativeDrc = typeof snap.drcEnabled === 'boolean' ? snap.drcEnabled : null;
      if (nextNativeDrc !== null) {
        setDrcEnabledState(nextNativeDrc);
        if (activeAudioBookId && snap.bookId === activeAudioBookId) {
          const differs = nextNativeDrc !== effectiveDefaultDrc;
          setHasBookDrcOverride(differs);
          if (isSameNativeAudioBook && prevNativeAudio!.drcEnabled !== nextNativeDrc) {
            setBookPlaybackOverride(activeAudioBookId, {
              drcEnabled: differs ? nextNativeDrc : null,
            });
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
      if (typeof snap.defaultEqPreset === 'string' || Array.isArray(snap.defaultEqBands)) {
        const nextDefPreset =
          typeof snap.defaultEqPreset === 'string' ? normalizeEqPreset(snap.defaultEqPreset) : null;
        if (nextDefPreset !== null) {
          setDefaultEqPresetState(nextDefPreset);
        }
        if (Array.isArray(snap.defaultEqBands)) {
          const nextDefBands = normalizeEqBands(snap.defaultEqBands);
          setDefaultEqBandsState((prev) =>
            prev.length === nextDefBands.length && prev.every((v, i) => v === nextDefBands[i])
              ? prev
              : nextDefBands
          );
        }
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

          const hasDefaultEqInSnap =
            typeof snap.defaultEqPreset === 'string' || Array.isArray(snap.defaultEqBands);
          const differsFromDefault = hasDefaultEqInSnap
            ? (() => {
                const defPreset =
                  typeof snap.defaultEqPreset === 'string'
                    ? normalizeEqPreset(snap.defaultEqPreset)
                    : 'off';
                const defBands = Array.isArray(snap.defaultEqBands)
                  ? getPresetBands(defPreset, normalizeEqBands(snap.defaultEqBands))
                  : getPresetBands(defPreset, DEFAULT_EQ_BANDS);
                return (
                  nextPreset !== defPreset ||
                  effectiveBands.some((v, i) => Math.abs(v - (defBands[i] ?? 0)) > 0.01)
                );
              })()
            : eqDiffersFromDefaultRef.current(nextPreset, effectiveBands);

          setHasBookEqOverride(differsFromDefault);
          if (changedFromPrevious) {
            setBookPlaybackOverride(
              activeBookId,
              differsFromDefault
                ? { eqPreset: nextPreset, eqBands: effectiveBands }
                : { eqPreset: null, eqBands: null }
            );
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
  }, [
    bookRef,
    isPreviewOnlyRef,
    previewNativePausePendingRef,
    bookmarkReturnPositionRef,
    currentTimeRef,
    defaultPlaybackRateRef,
    defaultVolumeBoostDbRef,
    eqDiffersFromDefaultRef,
    isCachedStandbyRef,
    isStandbyBookRef,
    lastNativeAudioRef,
    lastNativeEqRef,
    nativeHadActiveBookRef,
    notifyProgressListeners,
    pendingNativeBookRef,
    prefsRef,
    setAutoNormalizeEnabledState,
    setBook,
    setPrefsState,
    setBookmarkReturnPosition,
    setCurrentTime,
    setCurrentTrackIndex,
    setDrcEnabledState,
    setDuration,
    setEqBandsState,
    setEqPresetState,
    setHasBookAutoNormalizeOverride,
    setHasBookBoostOverride,
    setHasBookDrcOverride,
    setHasBookEqOverride,
    setHasBookRateOverride,
    setIsBuffering,
    setIsPlaying,
    setPlaybackError,
    setPlaybackSource,
    setDefaultPlaybackRateState,
    setDefaultVolumeBoostDbState,
    setDefaultEqPresetState,
    setDefaultEqBandsState,
    setPlaybackRateState,
    setSleepRemainingSec,
    setSleepTimer,
    setUserClosed,
    setVolumeBoostDbState,
    stopPreviewAudio,
    syncBookmarksForBook,
    timeGateRef,
    trackIndexRef,
  ]);
}
