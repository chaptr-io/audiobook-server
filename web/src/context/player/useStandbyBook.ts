import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
} from 'react';
import { booksApi } from '../../lib/api/books';
import { playerApi } from '../../lib/api/player';
import { resolveProgressForTracks } from '../../lib/chapters';
import { resolvePlaybackBookDetail } from '../../lib/download-sync';
import { getNativeOfflineBookDetail, isNativeAndroid } from '../../lib/native-bridge';
import { writePlayerClosed } from '../../lib/player-closed';
import { clearCachedPlayerStandby, writeCachedPlayerStandby } from '../../lib/player-standby-cache';
import type { TimeUpdateGate } from '../../lib/player-time-gate';
import type { BookDetail, Bookmark } from '../../types/api';
import { pickMostRecentProgress } from './preferences';

export interface UseStandbyBookParams {
  book: BookDetail | null;
  currentTrackIndex: number;
  isPlaying: boolean;
  bookRef: MutableRefObject<BookDetail | null>;
  trackIndexRef: MutableRefObject<number>;
  currentTimeRef: MutableRefObject<number>;
  userClosedRef: MutableRefObject<boolean>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  isStandbyBookRef: MutableRefObject<boolean>;
  isCachedStandbyRef: MutableRefObject<boolean>;
  hasUnsyncedLocalChangeRef: MutableRefObject<boolean>;
  lastLocalProgressMsRef: MutableRefObject<number | null>;
  timeGateRef: MutableRefObject<TimeUpdateGate | null>;
  setBook: Dispatch<SetStateAction<BookDetail | null>>;
  setCurrentTrackIndex: Dispatch<SetStateAction<number>>;
  setCurrentTime: Dispatch<SetStateAction<number>>;
  setDuration: Dispatch<SetStateAction<number>>;
  setInitialBookHydrated: Dispatch<SetStateAction<boolean>>;
  syncBookmarksForBook: (bookId: string, items: Bookmark[]) => void;
  loadOfflineDb: () => Promise<typeof import('../../lib/offline-db')>;
}

export function useStandbyBook({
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
}: UseStandbyBookParams) {
  const setUserClosed = useCallback(
    (closed: boolean) => {
      userClosedRef.current = closed;
      writePlayerClosed(closed);
    },
    [userClosedRef]
  );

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
  }, [bookRef, currentTimeRef, isPreviewOnlyRef, trackIndexRef, userClosedRef]);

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
    [
      bookRef,
      currentTimeRef,
      hasUnsyncedLocalChangeRef,
      isCachedStandbyRef,
      isStandbyBookRef,
      lastLocalProgressMsRef,
      setBook,
      setCurrentTime,
      setCurrentTrackIndex,
      setDuration,
      syncBookmarksForBook,
      timeGateRef,
      trackIndexRef,
    ]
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
    [loadOfflineDb]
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
    [applyStandbyBookDetail, bookRef, isCachedStandbyRef, resolveStandbyBookDetail, setUserClosed]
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
  }, [
    applyStandbyBookDetail,
    bookRef,
    currentTimeRef,
    isCachedStandbyRef,
    isStandbyBookRef,
    resolveStandbyBookDetail,
    setBook,
    setCurrentTime,
    setCurrentTrackIndex,
    setDuration,
    setInitialBookHydrated,
    trackIndexRef,
    userClosedRef,
  ]);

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
    userClosedRef,
  ]);

  return {
    setUserClosed,
    persistStandbySnapshot,
    loadStandbyBook,
  };
}
