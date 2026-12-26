import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { playerApi } from '../../lib/api/player';
import {
  type BookmarkReturnPosition,
  captureBookmarkReturnPosition,
} from '../../lib/bookmark-return';
import { resolveBookPosition } from '../../lib/chapters';
import { getNativeBridge, isNativeAndroid } from '../../lib/native-bridge';
import type { BookDetail, Bookmark } from '../../types/api';
import { PENDING_SYNC_CHANGED_EVENT } from '../DownloadsContext';
import {
  getEffectiveTrackPositionSec,
  resolveActivePositionSec,
  sortBookmarksChronologically,
} from './preferences';

interface BookmarkPlayerActions {
  getCurrentOverallPos: () => number;
  selectTrack: (trackIndex: number, startSec?: number, autoplay?: boolean) => Promise<void>;
  syncProgressNow: (opts?: { requireActiveOrDirty?: boolean }) => Promise<void>;
}

interface UseBookmarksParams {
  bookRef: MutableRefObject<BookDetail | null>;
  setBook: Dispatch<SetStateAction<BookDetail | null>>;
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  pendingSeekRef?: MutableRefObject<number | null>;
  trackIndexRef: MutableRefObject<number>;
  currentTimeRef: MutableRefObject<number>;
  isPlayingRef: MutableRefObject<boolean>;
  isStandbyBookRef: MutableRefObject<boolean>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  hasUnsyncedLocalChangeRef: MutableRefObject<boolean>;
  lastLocalProgressMsRef: MutableRefObject<number | null>;
  loadOfflineDb: () => Promise<typeof import('../../lib/offline-db')>;
  actionsRef: MutableRefObject<BookmarkPlayerActions>;
}

export function useBookmarks({
  bookRef,
  setBook,
  audioRef,
  pendingSeekRef,
  trackIndexRef,
  currentTimeRef,
  isPlayingRef,
  isStandbyBookRef,
  isPreviewOnlyRef,
  hasUnsyncedLocalChangeRef,
  lastLocalProgressMsRef,
  loadOfflineDb,
  actionsRef,
}: UseBookmarksParams) {
  const [bookmarkReturnPosition, setBookmarkReturnPositionState] =
    useState<BookmarkReturnPosition | null>(null);
  const bookmarkReturnPositionRef = useRef<BookmarkReturnPosition | null>(null);
  const setBookmarkReturnPosition = useCallback((next: BookmarkReturnPosition | null) => {
    bookmarkReturnPositionRef.current = next;
    setBookmarkReturnPositionState(next);
  }, []);

  const bookmarkListenersRef = useRef<Set<(bookId: string, items: Bookmark[]) => void>>(new Set());

  const notifyBookmarkListeners = useCallback((bookId: string, items: Bookmark[]) => {
    for (const listener of bookmarkListenersRef.current) {
      try {
        listener(bookId, items);
      } catch {
        // Ignore subscriber errors
      }
    }
  }, []);

  const subscribeBookmarks = useCallback(
    (listener: (bookId: string, items: Bookmark[]) => void) => {
      bookmarkListenersRef.current.add(listener);
      return () => {
        bookmarkListenersRef.current.delete(listener);
      };
    },
    []
  );

  const syncBookmarksForBook = useCallback(
    (bookId: string, items: Bookmark[]) => {
      const sorted = sortBookmarksChronologically(items);
      if (bookRef.current && bookRef.current.id === bookId) {
        bookRef.current = { ...bookRef.current, bookmarks: sorted };
      }
      setBook((prev) => (prev && prev.id === bookId ? { ...prev, bookmarks: sorted } : prev));
      notifyBookmarkListeners(bookId, sorted);
    },
    [bookRef, notifyBookmarkListeners, setBook]
  );

  // Keep in-memory bookmarks in sync when offline queue flush remaps local-bm-* -> server ID
  useEffect(() => {
    const onBookmarkRemapped = (event: Event) => {
      const detail = (event as CustomEvent<{ bookId: string; localId: string; bookmark: Bookmark }>)
        .detail;
      if (!detail?.bookId || !detail.localId || !detail.bookmark?.id) return;
      const active = bookRef.current;
      if (!active || active.id !== detail.bookId) return;
      if (!active.bookmarks.some((bm) => bm.id === detail.localId)) return;
      const nextItems = active.bookmarks.map((bm) =>
        bm.id === detail.localId ? { ...bm, ...detail.bookmark, id: detail.bookmark.id } : bm
      );
      syncBookmarksForBook(detail.bookId, nextItems);
    };
    window.addEventListener('audiobook-offline-bookmark-remapped', onBookmarkRemapped);
    return () => {
      window.removeEventListener('audiobook-offline-bookmark-remapped', onBookmarkRemapped);
    };
  }, [bookRef, syncBookmarksForBook]);

  const createBookmark = useCallback(
    async (title?: string): Promise<Bookmark | null> => {
      const activeBook = bookRef.current;
      const audio = audioRef.current;
      if (!activeBook) return null;

      const track = activeBook.tracks[trackIndexRef.current];
      const activePosSec = resolveActivePositionSec({
        useNativeBridge: isNativeAndroid() && !isPreviewOnlyRef.current,
        isStandbyBook: isStandbyBookRef.current,
        audioCurrentTime: getEffectiveTrackPositionSec({
          audio,
          pendingSeekSec: pendingSeekRef?.current,
          fallbackCurrentTime: currentTimeRef.current,
        }),
        fallbackCurrentTime: currentTimeRef.current,
      });
      const posSec = Math.max(0, Number(activePosSec.toFixed(2)));
      const timeSec = Math.max(0, Number(actionsRef.current.getCurrentOverallPos().toFixed(2)));
      const trimmedTitle = title?.trim() || undefined;

      try {
        const res = await playerApi.createBookmark(activeBook.id, {
          trackId: track?.id ?? null,
          positionSec: posSec,
          timeSec,
          title: trimmedTitle,
        });

        const currentItems = bookRef.current?.id === activeBook.id ? bookRef.current.bookmarks : [];
        const nextItems = [...currentItems, res.bookmark];
        syncBookmarksForBook(activeBook.id, nextItems);
        void loadOfflineDb().then(({ updateOfflineBookBookmarks }) =>
          updateOfflineBookBookmarks(activeBook.id, nextItems)
        );
        return res.bookmark;
      } catch {
        const now = new Date().toISOString();
        const localId = `local-bm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const localBookmark: Bookmark = {
          id: localId,
          bookId: activeBook.id,
          trackId: track?.id ?? null,
          positionSec: posSec,
          timeSec,
          title: trimmedTitle || 'Bookmark',
          createdAt: now,
          updatedAt: now,
        };
        const currentItems = bookRef.current?.id === activeBook.id ? bookRef.current.bookmarks : [];
        const nextItems = [...currentItems, localBookmark];
        syncBookmarksForBook(activeBook.id, nextItems);
        const nativeBridge = getNativeBridge();
        if (
          isNativeAndroid() &&
          nativeBridge &&
          typeof nativeBridge.queueOfflineBookmarkCreate === 'function'
        ) {
          nativeBridge.queueOfflineBookmarkCreate(
            activeBook.id,
            localId,
            timeSec,
            localBookmark.title
          );
          return localBookmark;
        }
        // COMPAT(android < 1.16.19): older Android APKs lack queueOfflineBookmarkCreate; fall back to Web IndexedDB.
        const { savePendingBookmarkOp, updateOfflineBookBookmarks } = await loadOfflineDb();
        await savePendingBookmarkOp({
          id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          bookId: activeBook.id,
          op: 'create',
          bookmarkId: localId,
          timeSec,
          title: localBookmark.title,
          createdAt: now,
        });
        await updateOfflineBookBookmarks(activeBook.id, nextItems);
        window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
        return localBookmark;
      }
    },
    [
      actionsRef,
      audioRef,
      bookRef,
      currentTimeRef,
      isPreviewOnlyRef,
      isStandbyBookRef,
      loadOfflineDb,
      pendingSeekRef,
      syncBookmarksForBook,
      trackIndexRef,
    ]
  );

  const updateBookmark = useCallback(
    async (
      bookmarkId: string,
      title: string,
      options?: { bookId?: string; bookmarks?: Bookmark[] }
    ): Promise<Bookmark | null> => {
      const targetBookId = options?.bookId ?? bookRef.current?.id ?? null;
      if (!targetBookId) return null;
      const cleaned = title.trim();
      if (!cleaned) return null;

      const currentItems =
        bookRef.current?.id === targetBookId
          ? bookRef.current.bookmarks
          : (options?.bookmarks ?? null);
      try {
        if (bookmarkId.startsWith('local-bm-')) {
          throw new Error('offline_local_bookmark');
        }
        const res = await playerApi.updateBookmark(targetBookId, bookmarkId, { title: cleaned });
        if (currentItems) {
          const nextItems = currentItems.map((bm) => (bm.id === bookmarkId ? res.bookmark : bm));
          syncBookmarksForBook(targetBookId, nextItems);
          void loadOfflineDb()
            .then(({ updateOfflineBookBookmarks }) =>
              updateOfflineBookBookmarks(targetBookId, nextItems)
            )
            .catch(() => {});
        } else {
          void loadOfflineDb()
            .then(async ({ getOfflineBook, updateOfflineBookBookmarks }) => {
              const offline = await getOfflineBook(targetBookId);
              if (!offline) return;
              const nextItems = offline.detail.bookmarks.map((bm) =>
                bm.id === bookmarkId ? res.bookmark : bm
              );
              await updateOfflineBookBookmarks(targetBookId, nextItems);
            })
            .catch(() => {});
        }
        return res.bookmark;
      } catch {
        const now = new Date().toISOString();
        const { getOfflineBook, savePendingBookmarkOp, updateOfflineBookBookmarks } =
          await loadOfflineDb();
        const resolvedItems =
          currentItems ?? (await getOfflineBook(targetBookId))?.detail.bookmarks ?? [];
        const existing = resolvedItems.find((bm) => bm.id === bookmarkId) ?? null;
        const updated: Bookmark | null = existing
          ? { ...existing, title: cleaned, updatedAt: now }
          : null;
        const nextItems = updated
          ? resolvedItems.map((bm) => (bm.id === bookmarkId ? updated : bm))
          : resolvedItems;
        if (currentItems || resolvedItems.length > 0) {
          syncBookmarksForBook(targetBookId, nextItems);
        }
        const nativeBridge = getNativeBridge();
        if (
          isNativeAndroid() &&
          nativeBridge &&
          typeof nativeBridge.queueOfflineBookmarkUpdate === 'function'
        ) {
          nativeBridge.queueOfflineBookmarkUpdate(targetBookId, bookmarkId, cleaned);
          return updated;
        }
        // COMPAT(android < 1.16.19): older Android APKs lack queueOfflineBookmarkUpdate; fall back to Web IndexedDB.
        await savePendingBookmarkOp({
          id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          bookId: targetBookId,
          op: 'update',
          bookmarkId,
          title: cleaned,
          createdAt: now,
        });
        await updateOfflineBookBookmarks(targetBookId, nextItems);
        window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
        return updated;
      }
    },
    [bookRef, loadOfflineDb, syncBookmarksForBook]
  );

  const deleteBookmark = useCallback(
    async (
      bookmarkId: string,
      options?: { bookId?: string; bookmarks?: Bookmark[] }
    ): Promise<void> => {
      const targetBookId = options?.bookId ?? bookRef.current?.id ?? null;
      if (!targetBookId) return;
      const currentItems =
        bookRef.current?.id === targetBookId
          ? bookRef.current.bookmarks
          : (options?.bookmarks ?? null);
      const nextItems = currentItems ? currentItems.filter((bm) => bm.id !== bookmarkId) : null;
      try {
        if (bookmarkId.startsWith('local-bm-')) {
          const {
            deletePendingBookmarkOp,
            getOfflineBook,
            listPendingBookmarkOps,
            updateOfflineBookBookmarks,
          } = await loadOfflineDb();
          const offlineBookmarks = nextItems
            ? null
            : ((await getOfflineBook(targetBookId))?.detail.bookmarks ?? null);
          const resolvedNext =
            nextItems ?? (offlineBookmarks ?? []).filter((bm) => bm.id !== bookmarkId);
          if (currentItems || offlineBookmarks !== null) {
            syncBookmarksForBook(targetBookId, resolvedNext);
          }
          const nativeBridge = getNativeBridge();
          if (
            isNativeAndroid() &&
            nativeBridge &&
            typeof nativeBridge.queueOfflineBookmarkDelete === 'function'
          ) {
            nativeBridge.queueOfflineBookmarkDelete(targetBookId, bookmarkId);
          }
          const pending = await listPendingBookmarkOps();
          for (const op of pending) {
            if (op.bookmarkId === bookmarkId) {
              await deletePendingBookmarkOp(op.id);
            }
          }
          await updateOfflineBookBookmarks(targetBookId, resolvedNext);
          window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
          return;
        }
        await playerApi.deleteBookmark(targetBookId, bookmarkId);
        if (nextItems) {
          syncBookmarksForBook(targetBookId, nextItems);
          void loadOfflineDb()
            .then(({ updateOfflineBookBookmarks }) =>
              updateOfflineBookBookmarks(targetBookId, nextItems)
            )
            .catch(() => {});
        } else {
          void loadOfflineDb()
            .then(async ({ getOfflineBook, updateOfflineBookBookmarks }) => {
              const offline = await getOfflineBook(targetBookId);
              if (!offline) return;
              await updateOfflineBookBookmarks(
                targetBookId,
                offline.detail.bookmarks.filter((bm) => bm.id !== bookmarkId)
              );
            })
            .catch(() => {});
        }
      } catch {
        const now = new Date().toISOString();
        const { getOfflineBook, savePendingBookmarkOp, updateOfflineBookBookmarks } =
          await loadOfflineDb();
        const offlineBookmarks = nextItems
          ? null
          : ((await getOfflineBook(targetBookId))?.detail.bookmarks ?? null);
        const resolvedNext =
          nextItems ?? (offlineBookmarks ?? []).filter((bm) => bm.id !== bookmarkId);
        if (currentItems || offlineBookmarks !== null) {
          syncBookmarksForBook(targetBookId, resolvedNext);
        }
        const nativeBridge = getNativeBridge();
        if (
          isNativeAndroid() &&
          nativeBridge &&
          typeof nativeBridge.queueOfflineBookmarkDelete === 'function'
        ) {
          nativeBridge.queueOfflineBookmarkDelete(targetBookId, bookmarkId);
          return;
        }
        // COMPAT(android < 1.16.19): older Android APKs lack queueOfflineBookmarkDelete; fall back to Web IndexedDB.
        await savePendingBookmarkOp({
          id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          bookId: targetBookId,
          op: 'delete',
          bookmarkId,
          createdAt: now,
        });
        await updateOfflineBookBookmarks(targetBookId, resolvedNext);
        window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
      }
    },
    [bookRef, loadOfflineDb, syncBookmarksForBook]
  );

  const jumpToBookmark = useCallback(
    async (bookmark: Bookmark, autoplay = true): Promise<void> => {
      const activeBook = bookRef.current;
      if (!activeBook) return;

      let targetTrackIndex: number | null = null;
      let targetPositionSec = 0;

      if (bookmark.trackId) {
        const idx = activeBook.tracks.findIndex((t) => t.id === bookmark.trackId);
        if (idx !== -1) {
          targetTrackIndex = idx;
          targetPositionSec = bookmark.positionSec;
        }
      }

      if (targetTrackIndex === null) {
        const resolved = resolveBookPosition(
          activeBook.tracks,
          bookmark.timeSec,
          activeBook.durationSec
        );
        if (resolved) {
          targetTrackIndex = resolved.trackIndex;
          targetPositionSec = resolved.trackPositionSec;
        }
      }

      if (targetTrackIndex === null) return;

      const curTrackIndex = Math.max(
        0,
        Math.min(trackIndexRef.current, Math.max(0, activeBook.tracks.length - 1))
      );
      const curTrack = activeBook.tracks[curTrackIndex] ?? null;
      const curTrackPos = Math.max(0, currentTimeRef.current);
      const curOverallOffset = activeBook.tracks
        .slice(0, curTrackIndex)
        .reduce((acc, t) => acc + (t.durationSec || 0), 0);
      const curOverallSec = curOverallOffset + curTrackPos;

      const captured = captureBookmarkReturnPosition(
        bookmarkReturnPositionRef.current,
        {
          bookId: activeBook.id,
          trackIndex: curTrackIndex,
          trackId: curTrack?.id ?? null,
          positionSec: curTrackPos,
          overallTimeSec: curOverallSec,
        },
        bookmark.title
      );
      const nativeBridge = getNativeBridge();
      if (nativeBridge && typeof nativeBridge.jumpToBookmark === 'function') {
        if (isStandbyBookRef.current) {
          // Activate standby book at its current standby position first so native ExoPlayer
          // captures the true pre-jump return position when jumpToBookmark runs.
          await actionsRef.current.selectTrack(curTrackIndex, curTrackPos, false);
        }
        setBookmarkReturnPosition(captured);
        nativeBridge.jumpToBookmark(
          targetTrackIndex,
          targetPositionSec,
          bookmark.title ?? '',
          autoplay
        );
        return;
      }

      setBookmarkReturnPosition(captured);
      await actionsRef.current.selectTrack(targetTrackIndex, targetPositionSec, autoplay);
    },
    [
      actionsRef,
      bookRef,
      currentTimeRef,
      isStandbyBookRef,
      setBookmarkReturnPosition,
      trackIndexRef,
    ]
  );

  const returnFromBookmark = useCallback(async (): Promise<void> => {
    const saved = bookmarkReturnPositionRef.current;
    const activeBook = bookRef.current;
    setBookmarkReturnPosition(null);

    const nativeBridge = getNativeBridge();
    if (nativeBridge && typeof nativeBridge.returnFromBookmark === 'function') {
      nativeBridge.returnFromBookmark();
      return;
    }

    if (!saved || !activeBook || saved.bookId !== activeBook.id) return;
    await actionsRef.current.selectTrack(saved.trackIndex, saved.positionSec, isPlayingRef.current);
  }, [actionsRef, bookRef, isPlayingRef, setBookmarkReturnPosition]);

  const stayAtBookmarkPosition = useCallback(async (): Promise<void> => {
    setBookmarkReturnPosition(null);

    const nativeBridge = getNativeBridge();
    if (nativeBridge && typeof nativeBridge.stayAtBookmarkPosition === 'function') {
      nativeBridge.stayAtBookmarkPosition();
      return;
    }

    hasUnsyncedLocalChangeRef.current = true;
    lastLocalProgressMsRef.current = Date.now();
    await actionsRef.current.syncProgressNow();
  }, [actionsRef, hasUnsyncedLocalChangeRef, lastLocalProgressMsRef, setBookmarkReturnPosition]);

  const handleRemoteBookmarksUpdated = useCallback(
    async (bookId: string): Promise<void> => {
      if (bookRef.current?.id !== bookId && bookmarkListenersRef.current.size === 0) {
        return;
      }
      try {
        const res = await playerApi.listBookmarks(bookId);
        syncBookmarksForBook(bookId, res.items);
      } catch {
        // Ignore transient fetch errors
      }
    },
    [bookRef, syncBookmarksForBook]
  );

  return {
    bookmarkReturnPosition,
    bookmarkReturnPositionRef,
    setBookmarkReturnPosition,
    subscribeBookmarks,
    syncBookmarksForBook,
    createBookmark,
    updateBookmark,
    deleteBookmark,
    jumpToBookmark,
    returnFromBookmark,
    stayAtBookmarkPosition,
    handleRemoteBookmarksUpdated,
  };
}
