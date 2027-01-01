import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDownloadsStore } from '../../context/DownloadsContext';
import { ApiError, api } from '../../lib/api';
import { useAppRefresh } from '../../lib/app-refresh';
import { buildBookTimeline } from '../../lib/chapters';
import { readSessionDetail, writeSessionDetail } from '../../lib/detail-session-cache';
import { getNativeOfflineBookDetail, isNativeAndroid } from '../../lib/native-bridge';
import { getOfflineBook } from '../../lib/offline-db';
import {
  BOOK_DETAIL_PREFETCH_STALE_MS,
  bookSessionKey,
  trackedBookDetailQueryOptions,
} from '../../lib/queries/detail-queries';
import { useAppQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type {
  BookDetail,
  Bookmark,
  BookSummary,
  Progress,
  TrackedBookSummary,
} from '../../types/api';

interface UseBookDetailDataOptions {
  bookId: string | undefined;
  trackedBookMode: boolean;
  lookupBookSummary?: (bookId: string) => BookSummary | null;
  routeStateSummary: BookSummary | null;
  onBookLoaded?: (book: BookDetail) => void;
  subscribeProgress: (cb: (updated: Progress) => void) => () => void;
  subscribeBookmarks: (cb: (updatedBookId: string, items: Bookmark[]) => void) => () => void;
  activeBookIdRef: MutableRefObject<string | undefined>;
}

export function useBookDetailData({
  bookId,
  trackedBookMode,
  lookupBookSummary,
  routeStateSummary,
  onBookLoaded,
  subscribeProgress,
  subscribeBookmarks,
  activeBookIdRef,
}: UseBookDetailDataOptions) {
  const queryClient = useAppQueryClient();
  const [trackedFallbackState, setTrackedFallbackState] = useState<TrackedBookSummary | null>(null);
  const [selectedVersionState, setSelectedVersionState] = useState<{
    bookId: string;
    versionId: string;
  } | null>(null);
  const selectedVersionId =
    bookId && selectedVersionState?.bookId === bookId ? selectedVersionState.versionId : null;
  const setSelectedVersionId = useCallback(
    (versionId: string | null) => {
      setSelectedVersionState(bookId && versionId ? { bookId, versionId } : null);
    },
    [bookId]
  );
  const [actionError, setActionError] = useState<string | null>(null);

  const bookQuery = useAppQuery<BookDetail>({
    queryKey: queryKeys.books.detail(bookId ?? '', selectedVersionId),
    queryFn: async ({ signal }) => {
      const targetId = bookId!;
      const versionId = selectedVersionId;
      try {
        const data = await api.getBook(targetId, versionId ?? undefined, { signal });
        if (!versionId && !signal.aborted) {
          writeSessionDetail(bookSessionKey(targetId), data);
        }
        setTrackedFallbackState(null);
        return data;
      } catch (err) {
        if (signal.aborted) throw err;
        if (!versionId) {
          const offlineDetail = isNativeAndroid()
            ? getNativeOfflineBookDetail(targetId)
            : ((await getOfflineBook(targetId))?.detail ?? null);
          if (offlineDetail) {
            if (!signal.aborted) {
              writeSessionDetail(bookSessionKey(targetId), offlineDetail);
            }
            return offlineDetail;
          }
        }
        if (err instanceof ApiError && err.status === 404) {
          try {
            const tb = await api.getTrackedBook(targetId, signal);
            if (!signal.aborted) {
              setTrackedFallbackState(tb);
            }
          } catch {
            // Fall through to standard not-found error
          }
        }
        throw err;
      }
    },
    enabled: Boolean(bookId) && !trackedBookMode,
    staleTime: BOOK_DETAIL_PREFETCH_STALE_MS,
    initialData: () =>
      bookId && !selectedVersionId
        ? readSessionDetail<BookDetail>(bookSessionKey(bookId))
        : undefined,
    initialDataUpdatedAt: 0,
  });

  const trackedQuery = useAppQuery({
    ...trackedBookDetailQueryOptions(bookId ?? ''),
    enabled: Boolean(bookId) && trackedBookMode,
  });

  const detail: BookDetail | null =
    !trackedBookMode && bookQuery.data && bookQuery.data.id === bookId ? bookQuery.data : null;
  const trackedDetail: TrackedBookSummary | null = trackedBookMode
    ? trackedQuery.data && trackedQuery.data.id === bookId
      ? trackedQuery.data
      : null
    : trackedFallbackState && trackedFallbackState.id === bookId
      ? trackedFallbackState
      : null;

  const setTrackedDetail = useCallback(
    (updated: TrackedBookSummary) => {
      if (trackedBookMode && bookId) {
        queryClient.setQueryData(queryKeys.books.trackedDetail(bookId), updated);
      } else {
        setTrackedFallbackState(updated);
      }
    },
    [bookId, queryClient, trackedBookMode]
  );

  const setDetail = useCallback(
    (updater: BookDetail | null | ((prev: BookDetail | null) => BookDetail | null)) => {
      if (!bookId) return;
      const key = queryKeys.books.detail(bookId, selectedVersionId);
      const next = queryClient.setQueryData<BookDetail | undefined>(key, (prev) => {
        const current = prev ?? null;
        const resolved = typeof updater === 'function' ? updater(current) : updater;
        return resolved ?? undefined;
      });
      if (next && next.id === bookId && !selectedVersionId) {
        writeSessionDetail(bookSessionKey(bookId), next);
      }
    },
    [bookId, queryClient, selectedVersionId]
  );

  const loading = trackedBookMode
    ? Boolean(bookId) && trackedQuery.isLoading && !trackedDetail
    : Boolean(bookId) && bookQuery.isLoading && !detail && !trackedDetail;

  const error =
    actionError ??
    (trackedBookMode
      ? trackedQuery.isError && !trackedDetail
        ? trackedQuery.error instanceof ApiError
          ? trackedQuery.error.message
          : 'Tracked book not found'
        : null
      : bookQuery.isError && !detail && !trackedDetail
        ? bookQuery.error instanceof ApiError
          ? bookQuery.error.message
          : 'Failed to load audiobook'
        : null);

  const summaryFallback =
    !detail && bookId ? (lookupBookSummary?.(bookId) ?? routeStateSummary) : null;
  const summaryPreview = useMemo<BookDetail | null>(() => {
    if (!summaryFallback) return null;
    return {
      ...summaryFallback,
      folderId: null,
      folderFullPath: '',
      relativePath: '',
      fullPath: '',
      pathKind: summaryFallback.isSingleFile ? 'file' : 'folder',
      tracks: [],
      chapters: [],
      bookmarks: [],
      ebooks: [],
    };
  }, [summaryFallback]);
  const displayBook = detail ?? summaryPreview;
  const hasFullDetail = detail !== null;

  // Reconcile downloads & notify parent whenever fresh book detail arrives from the query
  const lastReconciledDetailRef = useRef<BookDetail | null>(null);
  useEffect(() => {
    if (!detail || trackedBookMode || lastReconciledDetailRef.current === detail) return;
    lastReconciledDetailRef.current = detail;
    if (!selectedVersionId) {
      useDownloadsStore.getState().reconcileWithBookDetail(detail);
    }
    onBookLoaded?.(detail);
  }, [detail, onBookLoaded, selectedVersionId, trackedBookMode]);

  useAppRefresh(
    async () => {
      if (!bookId || trackedBookMode) return;
      const targetId = bookId;
      try {
        const result = await bookQuery.refetch();
        if (activeBookIdRef.current !== targetId || !result.data) return;
        if (!selectedVersionId) {
          useDownloadsStore.getState().reconcileWithBookDetail(result.data);
        }
        onBookLoaded?.(result.data);
      } catch {
        // Keep existing detail visible on transient refresh error
      }
    },
    Boolean(bookId) && !trackedBookMode
  );

  // Keep local book progress live-updated as PlayerContext or SSE updates progress
  useEffect(() => {
    if (!bookId) return;
    return subscribeProgress((updated) => {
      if (updated.bookId === bookId) {
        setDetail((prev) => (prev ? { ...prev, progress: updated } : prev));
      }
    });
  }, [bookId, setDetail, subscribeProgress]);

  // Keep local book bookmarks live-updated as PlayerBar or SSE modifies bookmarks
  useEffect(() => {
    if (!bookId) return;
    return subscribeBookmarks((updatedBookId, items) => {
      if (updatedBookId === bookId) {
        setDetail((prev) => (prev ? { ...prev, bookmarks: items } : prev));
      }
    });
  }, [bookId, setDetail, subscribeBookmarks]);

  const detailTimeline = useMemo(() => buildBookTimeline(detail), [detail]);
  const chapterBookStartById = useMemo(() => {
    const map = new Map<string, number>();
    for (const ch of detailTimeline.chapters) {
      if (ch.source === 'chapter') {
        map.set(ch.id, ch.bookStartSec);
      }
    }
    return map;
  }, [detailTimeline]);

  const resetDataStateForBookSwitch = useCallback(() => {
    setTrackedFallbackState(null);
    setSelectedVersionState(null);
    setActionError(null);
  }, []);

  return {
    detail,
    trackedDetail,
    displayBook,
    hasFullDetail,
    loading,
    error,
    selectedVersionId,
    setSelectedVersionId,
    setDetail,
    setTrackedDetail,
    setActionError,
    detailTimeline,
    chapterBookStartById,
    resetDataStateForBookSwitch,
  };
}
