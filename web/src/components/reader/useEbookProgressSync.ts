import type { QueryClient } from '@tanstack/react-query';
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef } from 'react';
import { api } from '../../lib/api';
import type { ReadingPositionSnapshot } from '../../lib/ebook-sync';
import { getNativeBridge } from '../../lib/native-bridge';
import { queuePendingReadingProgress } from '../../lib/offline-db';
import { queryKeys } from '../../lib/query-keys';
import type { BookDetail } from '../../types/api';

interface PendingReadingProgressSave {
  ebookId: string;
  snap: ReadingPositionSnapshot;
  sha256: string | null;
}

type ReadingProgressEntry = NonNullable<BookDetail['ebooks'][number]['readingProgress']>;
type ReadingProgressSummary = NonNullable<BookDetail['readingProgressSummary']>;

export function buildReadingProgressUpdate(
  bookId: string,
  ebookId: string,
  snap: ReadingPositionSnapshot,
  sha256: string | null,
  updatedAt: string
): {
  payload: {
    cfi: string | null;
    fraction: number;
    chapterIndex: number | null;
    chapterTitle: string | null;
    chapterFraction: number | null;
    ebookSha256: string | null;
    updatedAt: string;
  };
  nextReadingProgress: ReadingProgressEntry;
  nextSummary: ReadingProgressSummary;
} {
  const payload = {
    cfi: snap.cfi,
    fraction: snap.fraction,
    chapterIndex: snap.chapterIndex,
    chapterTitle: snap.chapterTitle,
    chapterFraction: snap.chapterFraction,
    ebookSha256: sha256,
    updatedAt,
  };
  const nextReadingProgress: ReadingProgressEntry = {
    bookId,
    ebookId,
    cfi: snap.cfi,
    fraction: snap.fraction,
    chapterIndex: snap.chapterIndex,
    chapterTitle: snap.chapterTitle,
    chapterFraction: snap.chapterFraction,
    ebookSha256: sha256,
    clientUpdatedAt: updatedAt,
    serverUpdatedAt: updatedAt,
  };
  const nextSummary: ReadingProgressSummary = {
    ebookId,
    fraction: snap.fraction,
    chapterIndex: snap.chapterIndex,
    chapterTitle: snap.chapterTitle,
    serverUpdatedAt: updatedAt,
  };
  return { payload, nextReadingProgress, nextSummary };
}

export function applyReadingProgressToBook(
  prev: BookDetail,
  ebookId: string,
  nextReadingProgress: ReadingProgressEntry,
  nextSummary: ReadingProgressSummary
): BookDetail {
  return {
    ...prev,
    readingProgressSummary: nextSummary,
    ebooks: (prev.ebooks ?? []).map((eb) =>
      eb.id === ebookId ? { ...eb, readingProgress: nextReadingProgress } : eb
    ),
  };
}

export function useEbookProgressSync({
  bookId,
  setBook,
  queryClient,
}: {
  bookId: string | undefined;
  setBook: Dispatch<SetStateAction<BookDetail | null>>;
  queryClient: QueryClient;
}) {
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<PendingReadingProgressSave | null>(null);

  const flushReadingProgress = useCallback(() => {
    if (!bookId || !pendingSaveRef.current) return;
    const { ebookId: saveEbookId, snap, sha256 } = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const updatedAt = new Date().toISOString();
    const { payload, nextReadingProgress, nextSummary } = buildReadingProgressUpdate(
      bookId,
      saveEbookId,
      snap,
      sha256,
      updatedAt
    );
    // Update local component state so switching back to this ebook reflects latest position
    setBook((prev) =>
      prev && prev.id === bookId
        ? applyReadingProgressToBook(prev, saveEbookId, nextReadingProgress, nextSummary)
        : prev
    );
    // Optimistically update cached BookDetail so BookDetailPage shows the new % immediately on Back
    queryClient.setQueriesData<BookDetail>(
      { queryKey: queryKeys.books.detailPrefix(bookId) },
      (prev) =>
        prev
          ? applyReadingProgressToBook(prev, saveEbookId, nextReadingProgress, nextSummary)
          : prev
    );
    void api
      .upsertReadingProgress(bookId, saveEbookId, payload)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.books.detailPrefix(bookId) });
      })
      .catch(() => {
        const bridge = getNativeBridge();
        if (bridge && typeof bridge.saveOfflineReadingProgress === 'function') {
          try {
            bridge.saveOfflineReadingProgress(bookId, saveEbookId, JSON.stringify(payload));
            return;
          } catch {
            // fall through to IndexedDB queue
          }
        }
        void queuePendingReadingProgress({
          bookId,
          ebookId: saveEbookId,
          ...payload,
        });
      });
  }, [bookId, queryClient, setBook]);

  const persistReadingProgress = useCallback(
    (ebookId: string, snap: ReadingPositionSnapshot, sha256: string | null) => {
      if (!bookId || !ebookId) return;
      pendingSaveRef.current = { ebookId, snap, sha256 };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        flushReadingProgress();
      }, 900);
    },
    [bookId, flushReadingProgress]
  );

  // Flush any pending debounced progress when hiding the tab, unloading, or unmounting
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushReadingProgress();
      }
    };
    const handlePageHide = () => {
      flushReadingProgress();
    };
    const handleBeforeUnload = () => {
      flushReadingProgress();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      flushReadingProgress();
    };
  }, [flushReadingProgress]);

  return {
    flushReadingProgress,
    persistReadingProgress,
  };
}
