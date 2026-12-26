import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from 'react';
import { booksApi } from '../../lib/api/books';
import type { BookmarkReturnPosition } from '../../lib/bookmark-return';
import { remapProgressToTracks, resolveProgressForTracks } from '../../lib/chapters';
import { fetchServerBookWithTimeout, resolvePlaybackBookDetail } from '../../lib/download-sync';
import { findActiveChapter } from '../../lib/format';
import {
  getNativeBridge,
  getNativeDownloadsSnapshot,
  getNativeOfflineBookDetail,
  isNativeAndroid,
  nativeApplyRemoteProgress,
  nativeDismissBooksWithoutSync,
  nativeNotifyBookMetadataUpdated,
  nativePlayBook,
} from '../../lib/native-bridge';
import { mergeActiveBookMetadata } from '../../lib/player-metadata';
import { clearCachedPlayerStandby } from '../../lib/player-standby-cache';
import type { SleepTimerMode, TimeUpdateGate } from '../../lib/player-time-gate';
import { computeSmartRewind } from '../../lib/smart-rewind';
import { awaitWithTimeoutBound } from '../../lib/stream-recovery';
import type {
  BookDetail,
  Bookmark,
  PlaybackPositionHistoryReason,
  Progress,
} from '../../types/api';
import { type StoredPlayerPreferences, sleepTimerModeFromPrefs } from './preferences';
import type { PlayBookOptions, PlaybackSource } from './types';

function resolveNativePlaybackTarget(
  targetBook: BookDetail,
  options: PlayBookOptions
): {
  trackIndex: number;
  trackId: string;
  startSec: number;
  durationSec: number;
  hasExplicitTarget: boolean;
} {
  const hasExplicitTarget = Boolean(options.trackId) || options.positionSec !== undefined;
  let trackIndex = 0;
  let startSec = 0;
  if (options.trackId) {
    const resolved = resolveProgressForTracks(
      targetBook.tracks,
      { trackId: options.trackId, positionSec: options.positionSec ?? 0 },
      targetBook.durationSec
    );
    trackIndex = resolved.trackIndex;
    startSec = resolved.positionSec;
  } else if (options.positionSec !== undefined) {
    startSec = options.positionSec;
  } else if (targetBook.progress && !targetBook.progress.isFinished) {
    const resolved = resolveProgressForTracks(
      targetBook.tracks,
      targetBook.progress,
      targetBook.durationSec
    );
    trackIndex = resolved.trackIndex;
    startSec = resolved.positionSec;
  }
  const targetTrack = targetBook.tracks[trackIndex] ?? targetBook.tracks[0];
  return {
    trackIndex,
    trackId: targetTrack?.id ?? options.trackId ?? '',
    startSec,
    durationSec: targetTrack?.durationSec || targetBook.durationSec || 0,
    hasExplicitTarget,
  };
}

export interface UseBookLifecycleParams {
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  bookRef: MutableRefObject<BookDetail | null>;
  trackIndexRef: MutableRefObject<number>;
  currentTimeRef: MutableRefObject<number>;
  isPlayingRef: MutableRefObject<boolean>;
  prefsRef: MutableRefObject<StoredPlayerPreferences>;
  timeGateRef: MutableRefObject<TimeUpdateGate | null>;
  audioLoadGenRef: MutableRefObject<number>;
  playBookGenRef: MutableRefObject<number>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  previewNativePausePendingRef: MutableRefObject<{ untilMs: number } | null>;
  isStandbyBookRef: MutableRefObject<boolean>;
  isCachedStandbyRef: MutableRefObject<boolean>;
  lastPausedAtMsRef: MutableRefObject<number | null>;
  manualSeekSincePauseRef: MutableRefObject<boolean>;
  pendingSeekRef: MutableRefObject<number | null>;
  hasUnsyncedLocalChangeRef: MutableRefObject<boolean>;
  lastLocalProgressMsRef: MutableRefObject<number | null>;
  finishedBookIdRef: MutableRefObject<string | null>;
  loadedStreamUrlRef: MutableRefObject<string | null>;
  metadataRefreshReqIdRef: MutableRefObject<number>;
  nativeHadActiveBookRef: MutableRefObject<boolean>;
  pendingNativeBookRef: MutableRefObject<{ bookId: string; untilMs: number } | null>;
  sleepWarningFiredKeyRef: MutableRefObject<string | null>;
  applyRemoteProgressRef: MutableRefObject<(remote: Progress) => void>;
  recordPositionHistoryRef: MutableRefObject<(reason: PlaybackPositionHistoryReason) => void>;
  setBook: Dispatch<SetStateAction<BookDetail | null>>;
  setCurrentTrackIndex: Dispatch<SetStateAction<number>>;
  setCurrentTime: Dispatch<SetStateAction<number>>;
  setDuration: Dispatch<SetStateAction<number>>;
  setIsPlaying: Dispatch<SetStateAction<boolean>>;
  setIsBuffering: Dispatch<SetStateAction<boolean>>;
  setIsPreviewOnly: Dispatch<SetStateAction<boolean>>;
  setPlaybackError: Dispatch<SetStateAction<string | null>>;
  setPlaybackSource: Dispatch<SetStateAction<PlaybackSource>>;
  setCoverVersion: Dispatch<SetStateAction<number>>;
  setSleepTimer: Dispatch<SetStateAction<SleepTimerMode>>;
  setSleepRemainingSec: Dispatch<SetStateAction<number | null>>;
  setBookmarkReturnPosition: (next: BookmarkReturnPosition | null) => void;
  setUserClosed: (closed: boolean) => void;
  loadOfflineDb: () => Promise<typeof import('../../lib/offline-db')>;
  loadWebDownloads: () => Promise<typeof import('../../lib/web-downloads')>;
  cancelStreamRecovery: () => void;
  flushListeningSession: (opts?: { force?: boolean; clearAfter?: boolean }) => Promise<void>;
  loadTrackIntoAudio: (
    targetBook: BookDetail,
    trackIndex: number,
    startSec: number,
    autoplay: boolean,
    opts?: { forceStream?: boolean; suppressPlayPauseHistory?: boolean }
  ) => Promise<void>;
  revokeActiveObjectUrl: () => void;
  stopPreviewAudio: () => void;
  syncBookmarksForBook: (bookId: string, items: Bookmark[]) => void;
  syncProgressNow: (opts?: { requireActiveOrDirty?: boolean }) => Promise<void>;
  unlockAudioForGesture: () => void;
}

export function useBookLifecycle({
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
}: UseBookLifecycleParams) {
  const playBook = useCallback(
    async (bookId: string, options: PlayBookOptions = {}) => {
      const playGen = ++playBookGenRef.current;
      cancelStreamRecovery();
      const wasStandby = isStandbyBookRef.current;
      const wasPreview = isPreviewOnlyRef.current;
      isStandbyBookRef.current = false;
      const nativeBridge = getNativeBridge();
      if (wasPreview && nativeBridge) {
        stopPreviewAudio();
      } else {
        previewNativePausePendingRef.current = null;
        isPreviewOnlyRef.current = false;
        setIsPreviewOnly(false);
      }
      isCachedStandbyRef.current = false;
      setUserClosed(false);
      setPlaybackError(null);
      if (nativeBridge) {
        const applyNativeBookSelection = (
          targetBook: BookDetail,
          source: PlaybackSource | null
        ) => {
          const target = resolveNativePlaybackTarget(targetBook, options);
          bookRef.current = targetBook;
          setBook(targetBook);
          if (source) {
            setPlaybackSource(source);
          }
          syncBookmarksForBook(targetBook.id, targetBook.bookmarks);
          trackIndexRef.current = target.trackIndex;
          setCurrentTrackIndex(target.trackIndex);
          currentTimeRef.current = target.startSec;
          timeGateRef.current!.clearPendingTime();
          setCurrentTime(target.startSec);
          setDuration(target.durationSec);
          return target;
        };

        const offlineBook = getNativeOfflineBookDetail(bookId);
        const canUseOfflineBook = Boolean(
          offlineBook &&
          offlineBook.tracks.length > 0 &&
          (!options.versionId || offlineBook.activeVersionId === options.versionId)
        );
        if (canUseOfflineBook && offlineBook) {
          const target = applyNativeBookSelection(offlineBook, 'local');
          pendingNativeBookRef.current = { bookId, untilMs: Date.now() + 8000 };
          // Let native service reconcile server + offline progress unless caller specified an explicit target
          nativePlayBook(
            bookId,
            target.hasExplicitTarget ? target.trackId : '',
            target.hasExplicitTarget ? target.startSec : 0,
            options.autoplay ?? true,
            options.versionId
          );

          if (typeof navigator === 'undefined' || navigator.onLine !== false) {
            void booksApi
              .getBook(bookId, options.versionId)
              .then((freshBook) => {
                if (playGen !== playBookGenRef.current || bookRef.current?.id !== bookId) {
                  return;
                }
                const { detail: resolved } = resolvePlaybackBookDetail(freshBook, offlineBook);
                if (!resolved || resolved.tracks.length === 0) return;
                bookRef.current = resolved;
                setBook(resolved);
                syncBookmarksForBook(resolved.id, resolved.bookmarks);
              })
              .catch(() => {
                // Offline/flaky network: downloaded book is already playing from local metadata
              });
          }
          return;
        }

        let freshBook: BookDetail | null = null;
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          try {
            freshBook = await booksApi.getBook(bookId, options.versionId);
          } catch {
            freshBook = null;
          }
        }
        if (playGen !== playBookGenRef.current) return;

        if (!freshBook || freshBook.tracks.length === 0) {
          if (canUseOfflineBook && offlineBook) {
            applyNativeBookSelection(offlineBook, 'local');
            pendingNativeBookRef.current = { bookId, untilMs: Date.now() + 8000 };
            nativePlayBook(
              bookId,
              options.trackId ?? '',
              options.positionSec ?? 0,
              options.autoplay ?? true,
              options.versionId
            );
            return;
          }
          const isLocallyDownloaded =
            !options.versionId &&
            Boolean(
              getNativeDownloadsSnapshot()?.items.some(
                (item) => item.bookId === bookId && item.status === 'downloaded'
              )
            );
          if (!freshBook && isLocallyDownloaded) {
            pendingNativeBookRef.current = { bookId, untilMs: Date.now() + 8000 };
            nativePlayBook(
              bookId,
              options.trackId ?? '',
              options.positionSec ?? 0,
              options.autoplay ?? true,
              options.versionId
            );
            return;
          }
          if (options.versionId && !freshBook) {
            setPlaybackError('This audio version is not downloaded for offline playback.');
            return;
          }
          setPlaybackError('No playable audio files found for this book.');
          return;
        }

        const target = applyNativeBookSelection(freshBook, null);
        pendingNativeBookRef.current = { bookId, untilMs: Date.now() + 8000 };
        // When no explicit position was requested, let native service reconcile server + offline progress
        nativePlayBook(
          bookId,
          target.hasExplicitTarget ? target.trackId : '',
          target.hasExplicitTarget ? target.startSec : 0,
          options.autoplay ?? true,
          options.versionId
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
      const offlineMatchesVersion = Boolean(
        offline &&
        offline.detail.tracks.length > 0 &&
        (!options.versionId || offline.detail.activeVersionId === options.versionId)
      );
      let serverBook: BookDetail | null = null;
      if (offlineMatchesVersion && offline) {
        // When online, briefly check the server for fresher cross-device progress before starting
        // playback, while bounding wait time so offline/lie-fi playback never stalls.
        serverBook = await fetchServerBookWithTimeout({
          isOnline: typeof navigator === 'undefined' || navigator.onLine !== false,
          timeoutMs: 1500,
          fetchBook: () => booksApi.getBook(bookId, options.versionId),
          onLateSuccess: (fresh) => {
            const { usingOfflineTimeline: freshOfflineTimeline } = resolvePlaybackBookDetail(
              fresh,
              offline.detail
            );
            if (!freshOfflineTimeline && !options.versionId) {
              void loadWebDownloads()
                .then(({ refreshOfflineBookMetadata }) => refreshOfflineBookMetadata(bookId, fresh))
                .catch(() => {});
            }
          },
        });
      } else {
        try {
          serverBook = await booksApi.getBook(bookId, options.versionId);
        } catch (err) {
          if (!offlineMatchesVersion) throw err;
        }
      }
      if (playGen !== playBookGenRef.current) return;

      const { detail: resolvedBook, usingOfflineTimeline } = resolvePlaybackBookDetail(
        serverBook,
        offlineMatchesVersion ? (offline?.detail ?? null) : null
      );
      if (!resolvedBook || resolvedBook.tracks.length === 0) {
        setPlaybackError('No playable audio files found for this book.');
        return;
      }

      if (serverBook && offlineMatchesVersion && !usingOfflineTimeline && !options.versionId) {
        void loadWebDownloads()
          .then(({ refreshOfflineBookMetadata }) => refreshOfflineBookMetadata(bookId, serverBook))
          .catch(() => {});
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
        const resolved = resolveProgressForTracks(
          freshBook.tracks,
          { trackId: options.trackId, positionSec: options.positionSec ?? 0 },
          freshBook.durationSec
        );
        targetTrackIndex = resolved.trackIndex;
        startSec = resolved.positionSec;
        hasUnsyncedLocalChangeRef.current = true;
        lastLocalProgressMsRef.current = Date.now();
      } else if (options.positionSec !== undefined) {
        startSec = options.positionSec;
        hasUnsyncedLocalChangeRef.current = true;
        lastLocalProgressMsRef.current = Date.now();
      } else if (freshBook.progress && !freshBook.progress.isFinished) {
        const resolved = resolveProgressForTracks(
          freshBook.tracks,
          freshBook.progress,
          freshBook.durationSec
        );
        targetTrackIndex = resolved.trackIndex;
        startSec = resolved.positionSec;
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
      previewNativePausePendingRef,
      setUserClosed,
      stopPreviewAudio,
      syncBookmarksForBook,
      syncProgressNow,
    ]
  );

  const playPreviewBook = useCallback(
    async (previewBook: BookDetail, options: { autoplay?: boolean } = {}) => {
      if (previewBook.tracks.length === 0) return;
      playBookGenRef.current += 1;
      const playGen = playBookGenRef.current;
      cancelStreamRecovery();

      const wasStandby = isStandbyBookRef.current;
      const wasPreview = isPreviewOnlyRef.current;
      isStandbyBookRef.current = false;
      isCachedStandbyRef.current = false;
      setUserClosed(false);
      setBookmarkReturnPosition(null);

      // Flush any previous library book's progress & listening session before switching to preview
      if (bookRef.current && !wasPreview && !wasStandby) {
        await Promise.race([
          (async () => {
            await flushListeningSession({ force: true, clearAfter: true });
            await syncProgressNow({ requireActiveOrDirty: true });
          })(),
          new Promise<void>((r) => globalThis.setTimeout(r, 1500)),
        ]);
      }

      if (playBookGenRef.current !== playGen) return;

      // Pause native Android player if it was playing a library book (do not toggle native when
      // switching from one HTML5 preview item to another, which would unpause native playback).
      const nativeBridge = getNativeBridge();
      const shouldPauseNative = Boolean(nativeBridge && !wasPreview && isPlayingRef.current);
      if (shouldPauseNative) {
        try {
          nativeBridge!.togglePlay();
        } catch {
          // ignore
        }
      }
      previewNativePausePendingRef.current = shouldPauseNative
        ? { untilMs: Date.now() + 2000 }
        : null;

      isPreviewOnlyRef.current = true;
      setIsPreviewOnly(true);
      hasUnsyncedLocalChangeRef.current = false;
      lastLocalProgressMsRef.current = null;
      lastPausedAtMsRef.current = null;
      manualSeekSincePauseRef.current = false;

      await loadTrackIntoAudio(previewBook, 0, 0, options.autoplay ?? true);
    },
    [
      flushListeningSession,
      loadTrackIntoAudio,
      previewNativePausePendingRef,
      setUserClosed,
      syncProgressNow,
    ]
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
        versionId: activeBook.activeVersionId ?? undefined,
      });
    },
    [playBook]
  );

  const closePlayer = useCallback(
    (options?: { silent?: boolean; persistClosed?: boolean }) => {
      const silent = options?.silent === true;
      const persistClosed = options?.persistClosed !== false;
      sleepWarningFiredKeyRef.current = null;
      setBookmarkReturnPosition(null);
      cancelStreamRecovery();
      const wasStandby = isStandbyBookRef.current;
      const wasPreview = isPreviewOnlyRef.current;
      isStandbyBookRef.current = false;
      isCachedStandbyRef.current = false;
      previewNativePausePendingRef.current = null;
      setIsPreviewOnly(false);
      if (persistClosed) {
        setUserClosed(true);
      }
      clearCachedPlayerStandby();
      nativeHadActiveBookRef.current = false;
      pendingNativeBookRef.current = null;
      playBookGenRef.current += 1;
      audioLoadGenRef.current += 1;
      const armed = sleepTimerModeFromPrefs(prefsRef.current, false);
      const armedRem = armed.kind === 'minutes' ? armed.durationSec : null;
      const nativeBridge = getNativeBridge();
      if (nativeBridge && !wasPreview) {
        isPreviewOnlyRef.current = false;
        nativeBridge.closePlayer();
        bookRef.current = null;
        trackIndexRef.current = 0;
        currentTimeRef.current = 0;
        timeGateRef.current!.clearPending();
        setBook(null);
        setCurrentTrackIndex(0);
        setIsPlaying(false);
        setIsBuffering(false);
        setPlaybackSource(null);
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
          if (!wasPreview && !silent) {
            hasUnsyncedLocalChangeRef.current = true;
          }
          audio.pause();
        }
        isPreviewOnlyRef.current = false;
        if (!silent) {
          if (!wasStandby && !wasPreview) {
            void flushListeningSession({ force: true, clearAfter: true });
            void syncProgressNow({ requireActiveOrDirty: true });
          }
        }
        finishedBookIdRef.current = null;
        bookRef.current = null;
        pendingSeekRef.current = null;
        hasUnsyncedLocalChangeRef.current = false;
        lastLocalProgressMsRef.current = null;
        loadedStreamUrlRef.current = null;
        audio.removeAttribute('src');
        audio.load();
        revokeActiveObjectUrl();
      } else {
        isPreviewOnlyRef.current = false;
      }
      bookRef.current = null;
      trackIndexRef.current = 0;
      currentTimeRef.current = 0;
      timeGateRef.current!.clearPending();
      setBook(null);
      setCurrentTrackIndex(0);
      setIsPlaying(false);
      setIsBuffering(false);
      setPlaybackSource(null);
      setPlaybackError(null);
      setCurrentTime(0);
      setDuration(0);
      setSleepTimer(armed);
      setSleepRemainingSec(armedRem);
    },
    [flushListeningSession, revokeActiveObjectUrl, setUserClosed, syncProgressNow]
  );

  const clearPlayerWithoutSync = useCallback(
    (options?: { skipNative?: boolean }) => {
      const activeBook = bookRef.current;
      const wasPreview = isPreviewOnlyRef.current;
      sleepWarningFiredKeyRef.current = null;
      setBookmarkReturnPosition(null);
      cancelStreamRecovery();
      isStandbyBookRef.current = false;
      isCachedStandbyRef.current = false;
      previewNativePausePendingRef.current = null;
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
        const fresh = await booksApi.getBook(active.id, active.activeVersionId ?? undefined);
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

      const remoteMs = Date.parse(remote.clientUpdatedAt || remote.serverUpdatedAt);
      const localMs = lastLocalProgressMsRef.current;
      if (Number.isFinite(remoteMs) && localMs !== null && localMs > 0) {
        if (localMs > remoteMs) return;
        if (hasUnsyncedLocalChangeRef.current && localMs >= remoteMs) return;
      }

      // Update stored progress metadata on active book (remapped to activeBook.tracks if cross-version)
      const mappedRemote =
        remapProgressToTracks(activeBook.tracks, remote, activeBook.durationSec) ?? remote;
      setBook((prev) =>
        prev && prev.id === remote.bookId ? { ...prev, progress: mappedRemote } : prev
      );
      if (bookRef.current?.id === remote.bookId) {
        bookRef.current = { ...bookRef.current, progress: mappedRemote };
      }

      if (Number.isFinite(remoteMs) && !hasUnsyncedLocalChangeRef.current) {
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
        const resolved = resolveProgressForTracks(
          activeBook.tracks,
          mappedRemote,
          activeBook.durationSec
        );
        const nextIdx = resolved.trackIndex;
        const nextPos = Math.max(0, resolved.positionSec);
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

      const resolved = resolveProgressForTracks(
        activeBook.tracks,
        mappedRemote,
        activeBook.durationSec
      );
      if (resolved.trackIndex !== trackIndexRef.current) {
        void loadTrackIntoAudio(activeBook, resolved.trackIndex, resolved.positionSec, false);
        return;
      }

      const targetPos = resolved.positionSec;
      const effectivePos =
        pendingSeekRef.current ??
        (audio.readyState >= 1 && !audio.error ? audio.currentTime : currentTimeRef.current);
      if (Math.abs(effectivePos - targetPos) > 2 || audio.readyState < 1 || audio.error) {
        if (audio.readyState < 1 || audio.error) {
          pendingSeekRef.current = targetPos;
        } else {
          if (pendingSeekRef.current !== null) {
            pendingSeekRef.current = targetPos;
          }
          audio.currentTime = targetPos;
        }
        currentTimeRef.current = targetPos;
        timeGateRef.current!.clearPendingTime();
        setCurrentTime(targetPos);
      }
    },
    [clearPlayerWithoutSync, loadTrackIntoAudio]
  );
  applyRemoteProgressRef.current = applyRemoteProgress;

  return {
    playBook,
    playPreviewBook,
    activateStandbyBook,
    closePlayer,
    clearPlayerWithoutSync,
    dismissBooksWithoutSync,
    updateActiveBookMetadata,
    refreshActiveBookMetadata,
    applyRemoteProgress,
  };
}
