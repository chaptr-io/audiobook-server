import { useCallback, useEffect, useState, type MutableRefObject } from 'react';
import { api } from '../../lib/api';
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
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  currentTimeRef: MutableRefObject<number>;
}

export function usePlaybackHistory({
  bookId,
  bookRef,
  trackIndexRef,
  isStandbyBookRef,
  audioRef,
  currentTimeRef,
}: UsePlaybackHistoryParams) {
  const [playbackHistory, setPlaybackHistory] = useState<PlaybackPositionHistoryEntry[]>([]);

  useEffect(() => {
    if (!bookId) {
      setPlaybackHistory([]);
      return;
    }

    const localHistory = readLocalPlaybackHistory(bookId);
    setPlaybackHistory(localHistory);
    let cancelled = false;
    void api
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
  }, [bookId]);

  const recordPositionHistory = useCallback(
    (reason: PlaybackPositionHistoryReason) => {
      const activeBook = bookRef.current;
      if (!activeBook) return;
      const track = activeBook.tracks[trackIndexRef.current] ?? null;
      const posSec = resolveActivePositionSec({
        useNativeBridge: Boolean(getNativeBridge()),
        isStandbyBook: isStandbyBookRef.current,
        audioCurrentTime: audioRef.current?.currentTime,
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
        void api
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
    [audioRef, bookRef, currentTimeRef, isStandbyBookRef, trackIndexRef]
  );

  const clearPlaybackHistoryForBook = useCallback(async () => {
    const activeBook = bookRef.current;
    if (!activeBook) return;
    clearLocalPlaybackHistory(activeBook.id);
    setPlaybackHistory([]);
    try {
      await api.clearPlaybackHistory(activeBook.id);
    } catch {
      // Offline: local already cleared
    }
  }, [bookRef]);

  return {
    playbackHistory,
    recordPositionHistory,
    clearPlaybackHistoryForBook,
  };
}
