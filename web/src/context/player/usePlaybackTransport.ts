import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import { notifySkipFeedback } from '../../components/player/skip-feedback';
import { booksApi } from '../../lib/api/books';
import { ensureFreshSession } from '../../lib/api/client';
import {
  type BookTimeline,
  findActiveTimelineChapter,
  getNextChapterTarget,
  getPrevChapterTarget,
  remapProgressToTracks,
  resolveBookPosition,
  resolveProgressForTracks,
  type TimelineChapter,
} from '../../lib/chapters';
import { compareTracksForUpdate } from '../../lib/download-sync';
import { findActiveChapter } from '../../lib/format';
import { getNativeBridge, isNativeAndroid } from '../../lib/native-bridge';
import { classifyPlaybackError, isBenignPlayRejection } from '../../lib/playback-error';
import type { TimeUpdateGate } from '../../lib/player-time-gate';
import { resolveResumeProgressDecision } from '../../lib/progress';
import { computeSmartRewind } from '../../lib/smart-rewind';
import type {
  BookDetail,
  Bookmark,
  Chapter,
  PlaybackPositionHistoryReason,
  Progress,
} from '../../types/api';
import { getEffectiveTrackPositionSec, type StoredPlayerPreferences } from './preferences';
import type { PlayBookOptions } from './types';

export interface UsePlaybackTransportParams {
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  bookRef: MutableRefObject<BookDetail | null>;
  trackIndexRef: MutableRefObject<number>;
  currentTimeRef: MutableRefObject<number>;
  duration: number;
  timelineRef: MutableRefObject<BookTimeline>;
  prefsRef: MutableRefObject<StoredPlayerPreferences>;
  timeGateRef: MutableRefObject<TimeUpdateGate | null>;
  activeObjectUrlRef: MutableRefObject<string | null>;
  audioLoadGenRef: MutableRefObject<number>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  isStandbyBookRef: MutableRefObject<boolean>;
  lastChapterIdRef: MutableRefObject<string | null>;
  lastPausedAtMsRef: MutableRefObject<number | null>;
  manualSeekSincePauseRef: MutableRefObject<boolean>;
  pendingSeekRef: MutableRefObject<number | null>;
  hasUnsyncedLocalChangeRef: MutableRefObject<boolean>;
  lastLocalProgressMsRef: MutableRefObject<number | null>;
  finishedBookIdRef: MutableRefObject<string | null>;
  recordPositionHistoryRef: MutableRefObject<(reason: PlaybackPositionHistoryReason) => void>;
  bookmarkActionsRef: MutableRefObject<{
    getCurrentOverallPos: () => number;
    selectTrack: (trackIndex: number, startSec?: number, autoplay?: boolean) => Promise<void>;
    syncProgressNow: (opts?: { requireActiveOrDirty?: boolean }) => Promise<void>;
  }>;
  setCurrentTime: Dispatch<SetStateAction<number>>;
  setCurrentTrackIndex: Dispatch<SetStateAction<number>>;
  setDuration: Dispatch<SetStateAction<number>>;
  setIsBuffering: Dispatch<SetStateAction<boolean>>;
  setIsPlaying: Dispatch<SetStateAction<boolean>>;
  setPlaybackError: Dispatch<SetStateAction<string | null>>;
  loadOfflineDb: () => Promise<typeof import('../../lib/offline-db')>;
  playBook: (bookId: string, opts?: PlayBookOptions) => Promise<void>;
  activateStandbyBook: (trackIndex: number, startSec: number, autoplay: boolean) => Promise<void>;
  cancelStreamRecovery: () => void;
  getCurrentOverallPos: () => number;
  loadTrackIntoAudio: (
    targetBook: BookDetail,
    trackIndex: number,
    startSec: number,
    autoplay: boolean,
    opts?: { forceStream?: boolean; suppressPlayPauseHistory?: boolean }
  ) => Promise<void>;
  notifyProgressListeners: (p: Progress) => void;
  syncBookmarksForBook: (bookId: string, items: Bookmark[]) => void;
  syncProgressNow: (opts?: {
    overrideTrackId?: string;
    overridePosition?: number;
    overrideDuration?: number;
    requireActiveOrDirty?: boolean;
  }) => Promise<void>;
  unlockAudioForGesture: () => void;
}

const REMOTE_RECONCILE_TIMEOUT_MS = 3_000;
const SEEK_SYNC_DEBOUNCE_MS = 450;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      reject(new Error('Remote progress reconciliation timed out'));
    }, timeoutMs);
    promise.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        globalThis.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function usePlaybackTransport({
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
}: UsePlaybackTransportParams) {
  const resumeGenRef = useRef(0);
  const resumeInFlightRef = useRef(false);
  const seekSyncTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const pendingSeekSyncRef = useRef<{
    bookId: string | null;
    trackId: string | null;
    positionSec: number;
  } | null>(null);
  const durationRef = useRef(duration);
  durationRef.current = duration;

  const flushPendingSeekSync = useCallback(() => {
    if (seekSyncTimerRef.current !== null) {
      globalThis.clearTimeout(seekSyncTimerRef.current);
      seekSyncTimerRef.current = null;
    }
    const pending = pendingSeekSyncRef.current;
    if (pending !== null) {
      pendingSeekSyncRef.current = null;
      const matchesBook = !pending.bookId || bookRef.current?.id === pending.bookId;
      const matchesTrack =
        !pending.trackId || bookRef.current?.tracks[trackIndexRef.current]?.id === pending.trackId;
      if (matchesBook && matchesTrack) {
        void syncProgressNow({ overridePosition: pending.positionSec });
      }
    }
  }, [syncProgressNow]);

  useEffect(() => {
    return () => {
      flushPendingSeekSync();
    };
  }, [flushPendingSeekSync]);

  const togglePlay = useCallback(async () => {
    if (isStandbyBookRef.current && bookRef.current) {
      await playBook(bookRef.current.id, {
        autoplay: true,
        versionId: bookRef.current.activeVersionId ?? undefined,
      });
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
      if (resumeInFlightRef.current) return;
      resumeInFlightRef.current = true;
      const resumeGen = ++resumeGenRef.current;
      const activeBook = bookRef.current;
      const preResumeTrackId = activeBook.tracks[trackIndexRef.current]?.id ?? null;
      const preResumePos = getEffectiveTrackPositionSec({
        audio,
        pendingSeekSec: pendingSeekRef.current,
        fallbackCurrentTime: currentTimeRef.current,
      });
      const preResumeHasUnsynced = hasUnsyncedLocalChangeRef.current;
      const preResumeLocalMs = lastLocalProgressMsRef.current;

      unlockAudioForGesture();
      cancelStreamRecovery();
      setPlaybackError(null);

      // Kick off bounded remote progress reconciliation in parallel so local audio.play()
      // executes immediately within the user gesture and works offline without blocking.
      if (!isPreviewOnlyRef.current) {
        void withTimeout(
          (async () => {
            await ensureFreshSession();
            const { getPendingProgress, reconcileBookProgress } = await loadOfflineDb();
            const [fresh, pendingProg] = await Promise.all([
              booksApi.getBook(activeBook.id),
              getPendingProgress(activeBook.id),
            ]);
            return { fresh, pendingProg, reconcileBookProgress };
          })(),
          REMOTE_RECONCILE_TIMEOUT_MS
        )
          .then(async ({ fresh, pendingProg, reconcileBookProgress }) => {
            if (resumeGenRef.current !== resumeGen || bookRef.current?.id !== activeBook.id) {
              return;
            }
            syncBookmarksForBook(activeBook.id, fresh.bookmarks);
            const rawEffective = reconcileBookProgress(fresh.progress, pendingProg);
            const tracksDiffer =
              compareTracksForUpdate(activeBook.tracks, fresh.tracks) === 'update_available';
            const playbackBook = tracksDiffer ? { ...activeBook, progress: rawEffective } : fresh;
            const effective = remapProgressToTracks(
              playbackBook.tracks,
              rawEffective,
              playbackBook.durationSec
            );
            const decision = resolveResumeProgressDecision({
              localTrackId: preResumeTrackId,
              localPositionSec: preResumePos,
              hasUnsyncedLocalChange: preResumeHasUnsynced,
              localUpdatedAtMs: preResumeLocalMs,
              serverProgress: effective,
            });
            if (
              decision.action === 'adopt_server' &&
              resumeGenRef.current === resumeGen &&
              bookRef.current?.id === activeBook.id
            ) {
              if (effective) {
                notifyProgressListeners(effective);
                const effMs = Date.parse(effective.clientUpdatedAt || effective.serverUpdatedAt);
                if (Number.isFinite(effMs)) {
                  lastLocalProgressMsRef.current = effMs;
                }
              }
              const isRestartToStart = decision.trackId === null && decision.positionSec === 0;
              const resolved = resolveProgressForTracks(
                playbackBook.tracks,
                {
                  trackId: decision.trackId,
                  positionSec: decision.positionSec,
                  ...(isRestartToStart
                    ? {}
                    : { overallPositionSec: effective?.overallPositionSec }),
                },
                playbackBook.durationSec
              );
              hasUnsyncedLocalChangeRef.current = false;
              await loadTrackIntoAudio(
                playbackBook,
                resolved.trackIndex,
                resolved.positionSec,
                true
              );
            }
          })
          .catch(() => {
            // Offline, timed out, or transient network error: keep local playback running
          });
      }

      try {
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
      } finally {
        if (resumeGenRef.current === resumeGen) {
          resumeInFlightRef.current = false;
        }
      }
    } else {
      resumeGenRef.current += 1;
      resumeInFlightRef.current = false;
      cancelStreamRecovery();
      flushPendingSeekSync();
      lastPausedAtMsRef.current = Date.now();
      manualSeekSincePauseRef.current = false;
      audio.pause();
    }
  }, [
    cancelStreamRecovery,
    flushPendingSeekSync,
    loadTrackIntoAudio,
    notifyProgressListeners,
    playBook,
    syncBookmarksForBook,
  ]);

  const seek = useCallback(
    (seconds: number, options?: { skipHistory?: boolean }) => {
      resumeGenRef.current += 1;
      resumeInFlightRef.current = false;
      if (!options?.skipHistory) {
        recordPositionHistoryRef.current('seek');
      }
      if (audioRef.current?.paused) {
        manualSeekSincePauseRef.current = true;
      }
      if (isStandbyBookRef.current && bookRef.current) {
        const track = bookRef.current.tracks[trackIndexRef.current];
        const maxDur = track?.durationSec ?? durationRef.current;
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
      finishedBookIdRef.current = null;
      const maxDur = Number.isFinite(audio.duration) ? audio.duration : durationRef.current;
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
      const seekBookId = activeBook?.id ?? null;
      const seekTrackId = track?.id ?? null;
      pendingSeekSyncRef.current = {
        bookId: seekBookId,
        trackId: seekTrackId,
        positionSec: clamped,
      };
      if (seekSyncTimerRef.current !== null) {
        globalThis.clearTimeout(seekSyncTimerRef.current);
      }
      seekSyncTimerRef.current = globalThis.setTimeout(() => {
        seekSyncTimerRef.current = null;
        const pending = pendingSeekSyncRef.current;
        pendingSeekSyncRef.current = null;
        if (
          pending !== null &&
          (!pending.bookId || bookRef.current?.id === pending.bookId) &&
          (!pending.trackId ||
            bookRef.current?.tracks[trackIndexRef.current]?.id === pending.trackId)
        ) {
          void syncProgressNow({ overridePosition: pending.positionSec });
        }
      }, SEEK_SYNC_DEBOUNCE_MS);
    },
    [activateStandbyBook, syncProgressNow]
  );

  const selectTrack = useCallback(
    async (trackIndex: number, startSec = 0, autoplay = true) => {
      resumeGenRef.current += 1;
      resumeInFlightRef.current = false;
      flushPendingSeekSync();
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
      finishedBookIdRef.current = null;
      cancelStreamRecovery();
      const loadGenBefore = audioLoadGenRef.current;
      await loadTrackIntoAudio(activeBook, trackIndex, startSec, autoplay, {
        suppressPlayPauseHistory: true,
      });
      if (bookRef.current?.id !== activeBook.id || audioLoadGenRef.current !== loadGenBefore + 1) {
        return;
      }
      const track = activeBook.tracks[trackIndex];
      if (track) {
        hasUnsyncedLocalChangeRef.current = true;
        lastLocalProgressMsRef.current = Date.now();
        void syncProgressNow({ overrideTrackId: track.id, overridePosition: startSec });
      }
    },
    [activateStandbyBook, flushPendingSeekSync, loadTrackIntoAudio, syncProgressNow]
  );

  const seekOverall = useCallback(
    (overallSeconds: number, options?: { skipHistory?: boolean }) => {
      if (!options?.skipHistory) {
        recordPositionHistoryRef.current('seek');
      }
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
        seek(resolved.trackPositionSec, { skipHistory: true });
      } else {
        const wasPlaying = !audio.paused;
        void selectTrack(resolved.trackIndex, resolved.trackPositionSec, wasPlaying);
      }
    },
    [activateStandbyBook, seek, selectTrack]
  );

  const skip = useCallback(
    (deltaSeconds: number) => {
      if (bookRef.current && deltaSeconds !== 0) {
        notifySkipFeedback(deltaSeconds);
      }
      recordPositionHistoryRef.current('skip');
      if (isStandbyBookRef.current && bookRef.current) {
        seekOverall(Math.max(0, getCurrentOverallPos() + deltaSeconds), { skipHistory: true });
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
        seekOverall(getCurrentOverallPos() + deltaSeconds, { skipHistory: true });
      } else {
        const posSec = getEffectiveTrackPositionSec({
          audio,
          pendingSeekSec: pendingSeekRef.current,
          fallbackCurrentTime: currentTimeRef.current,
        });
        seek(posSec + deltaSeconds, { skipHistory: true });
      }
    },
    [getCurrentOverallPos, seek, seekOverall]
  );

  const selectChapter = useCallback(
    async (chapter: Chapter) => {
      const activeBook = bookRef.current;
      if (!activeBook) return;
      finishedBookIdRef.current = null;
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
    const posSec = getEffectiveTrackPositionSec({
      audio,
      pendingSeekSec: pendingSeekRef.current,
      fallbackCurrentTime: currentTimeRef.current,
    });
    if (posSec > 5 || trackIndexRef.current === 0) {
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
    const posSec = getEffectiveTrackPositionSec({
      audio,
      pendingSeekSec: pendingSeekRef.current,
      fallbackCurrentTime: currentTimeRef.current,
    });
    const { index: activeIdx } = findActiveTimelineChapter(tl, track?.id, posSec);
    const target = getNextChapterTarget(tl, activeIdx);
    if (!target) return;

    if (target.trackIndex === trackIndexRef.current) {
      seek(target.trackStartSec, { skipHistory: true });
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
    if (nativeBridge && !isPreviewOnlyRef.current) {
      nativeBridge.prevChapter();
      return;
    }
    const activeBook = bookRef.current;
    const audio = audioRef.current;
    if (!activeBook || !audio) return;
    const tl = timelineRef.current;
    if (tl.chapters.length === 0) {
      seek(0, { skipHistory: true });
      return;
    }
    const track = activeBook.tracks[trackIndexRef.current];
    const posSec = getEffectiveTrackPositionSec({
      audio,
      pendingSeekSec: pendingSeekRef.current,
      fallbackCurrentTime: currentTimeRef.current,
    });
    const { index: activeIdx } = findActiveTimelineChapter(tl, track?.id, posSec);
    const target = getPrevChapterTarget(tl, activeIdx, getCurrentOverallPos());
    if (!target) return;

    if (target.chapter.trackIndex === trackIndexRef.current) {
      seek(target.chapter.trackStartSec, { skipHistory: true });
    } else {
      const wasPlaying = !audio.paused;
      await selectTrack(target.chapter.trackIndex, target.chapter.trackStartSec, wasPlaying);
    }
  }, [activateStandbyBook, getCurrentOverallPos, seek, selectTrack]);

  bookmarkActionsRef.current = {
    getCurrentOverallPos,
    selectTrack,
    syncProgressNow,
  };

  return {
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
  };
}
