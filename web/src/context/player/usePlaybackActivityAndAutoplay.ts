import { type MutableRefObject, useCallback } from 'react';
import { activityApi, type PlaybackActivityPauseReason } from '../../lib/api/activity';
import { playerApi } from '../../lib/api/player';
import { isNativeAndroid } from '../../lib/native-bridge';
import { findNextConsecutiveSeriesBook } from '../../lib/series-next';
import { getBookPrimarySeries } from '../../lib/sort';
import type { BookDetail, PlaybackPositionHistoryReason } from '../../types/api';
import { resolvePlaybackActivityPosition, type StoredPlayerPreferences } from './preferences';
import type { PlayBookOptions } from './types';

export interface UsePlaybackActivityAndAutoplayParams {
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  bookRef: MutableRefObject<BookDetail | null>;
  trackIndexRef: MutableRefObject<number>;
  currentTimeRef: MutableRefObject<number>;
  pendingSeekRef: MutableRefObject<number | null>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  prefsRef: MutableRefObject<StoredPlayerPreferences>;
  recordPositionHistoryRef: MutableRefObject<(reason: PlaybackPositionHistoryReason) => void>;
  playBook: (bookId: string, options?: PlayBookOptions) => Promise<void>;
  loadOfflineDb: () => Promise<typeof import('../../lib/offline-db')>;
}

export function usePlaybackActivityAndAutoplay({
  audioRef,
  bookRef,
  trackIndexRef,
  currentTimeRef,
  pendingSeekRef,
  isPreviewOnlyRef,
  prefsRef,
  recordPositionHistoryRef,
  playBook,
  loadOfflineDb,
}: UsePlaybackActivityAndAutoplayParams) {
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
    [
      audioRef,
      bookRef,
      currentTimeRef,
      isPreviewOnlyRef,
      pendingSeekRef,
      recordPositionHistoryRef,
      trackIndexRef,
    ]
  );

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
    [bookRef, isPreviewOnlyRef, loadOfflineDb, playBook, prefsRef]
  );

  return {
    emitPlaybackActivity,
    handleBookFinished,
  };
}
