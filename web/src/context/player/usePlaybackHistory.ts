import { type MutableRefObject, useCallback, useEffect, useState } from 'react';
import { playerApi } from '../../lib/api/player';
import { getNativeBridge } from '../../lib/native-bridge';
import {
  appendLocalPlaybackHistory,
  clearLocalPlaybackHistory,
  mergePlaybackHistory,
  readLocalPlaybackHistory,
  writeLocalPlaybackHistory,
} from '../../lib/playback-history';
import type {
  BookDetail,
  PlaybackPositionHistoryEntry,
  PlaybackPositionHistoryReason,
} from '../../types/api';
import { resolveActivePositionSec } from './preferences';

interface UsePlaybackHistoryParams {
  bookId: string | null;
  bookRef: MutableRefObject<BookDetail | null>;
  trackIndexRef: MutableRefObject<number>;
  isStandbyBookRef: MutableRefObject<boolean>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  pendingSeekRef: MutableRefObject<number | null>;
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  currentTimeRef: MutableRefObject<number>;
}

export function usePlaybackHistory({
  bookId,
  bookRef,
  trackIndexRef,
  isStandbyBookRef,
  isPreviewOnlyRef,
  pendingSeekRef,
  audioRef,
  currentTimeRef,
}: UsePlaybackHistoryParams) {
  const [playbackHistory, setPlaybackHistory] = useState<PlaybackPositionHistoryEntry[]>([]);

  const refreshPlaybackHistory = useCallback(() => {
    const activeBookId = bookRef.current?.id ?? null;
    if (!activeBookId || isPreviewOnlyRef.current) return;
    const localHistory = readLocalPlaybackHistory(activeBookId);
    setPlaybackHistory(localHistory);
    void playerApi
      .listPlaybackHistory(activeBookId)
      .then((res) => {
        if (bookRef.current?.id !== activeBookId) return;
        const merged = mergePlaybackHistory(res.items, readLocalPlaybackHistory(activeBookId));
        writeLocalPlaybackHistory(activeBookId, merged);
        setPlaybackHistory(merged);
      })
      .catch(() => {
        // Offline: keep local history
      });
  }, [bookRef, isPreviewOnlyRef]);

  useEffect(() => {
    if (!bookId || isPreviewOnlyRef.current) {
      setPlaybackHistory([]);
      return;
    }

    const localHistory = readLocalPlaybackHistory(bookId);
    setPlaybackHistory(localHistory);
    let cancelled = false;
    void playerApi
      .listPlaybackHistory(bookId)
      .then((res) => {
        if (cancelled) return;
        const merged = mergePlaybackHistory(res.items, readLocalPlaybackHistory(bookId));
        writeLocalPlaybackHistory(bookId, merged);
        setPlaybackHistory(merged);
      })
      .catch(() => {
        // Offline: keep local history
      });

    return () => {
      cancelled = true;
    };
  }, [bookId, isPreviewOnlyRef]);

  const recordPositionHistory = useCallback(
    (reason: PlaybackPositionHistoryReason) => {
      const activeBook = bookRef.current;
      if (!activeBook || isPreviewOnlyRef.current) return;
      const track = activeBook.tracks[trackIndexRef.current] ?? null;
      const audio = audioRef.current;
      const resolvedAudioTime =
        pendingSeekRef.current ?? (audio && audio.readyState >= 1 ? audio.currentTime : undefined);
      const posSec = resolveActivePositionSec({
        useNativeBridge: Boolean(getNativeBridge()),
        isStandbyBook: isStandbyBookRef.current,
        audioCurrentTime: resolvedAudioTime,
        fallbackCurrentTime: currentTimeRef.current,
      });
      const activeChapter =
        activeBook.chapters.find(
          (ch) =>
            (!track || ch.trackId === track.id) &&
            posSec >= ch.startSec - 0.25 &&
            posSec < ch.endSec
        ) ?? null;

      const { entry, deduplicated, list } = appendLocalPlaybackHistory(activeBook.id, {
        trackId: track?.id ?? null,
        positionSec: posSec,
        chapterTitle: activeChapter?.title ?? track?.title ?? null,
        reason,
      });
      setPlaybackHistory(list);
      if (!deduplicated) {
        void playerApi
          .recordPlaybackHistory(activeBook.id, {
            trackId: entry.trackId,
            positionSec: entry.positionSec,
            chapterTitle: entry.chapterTitle,
            reason: entry.reason,
            createdAt: entry.createdAt,
          })
          .catch(() => {
            // Offline: kept in localStorage
          });
      }
    },
    [
      audioRef,
      bookRef,
      currentTimeRef,
      isPreviewOnlyRef,
      isStandbyBookRef,
      pendingSeekRef,
      trackIndexRef,
    ]
  );

  const clearPlaybackHistoryForBook = useCallback(async () => {
    const activeBook = bookRef.current;
    if (!activeBook) return;
    clearLocalPlaybackHistory(activeBook.id);
    setPlaybackHistory([]);
    try {
      await playerApi.clearPlaybackHistory(activeBook.id);
    } catch {
      // Offline: local already cleared
    }
  }, [bookRef]);

  return {
    playbackHistory,
    recordPositionHistory,
    refreshPlaybackHistory,
    clearPlaybackHistoryForBook,
  };
}
