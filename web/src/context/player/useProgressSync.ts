import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
} from 'react';
import { booksApi } from '../../lib/api/books';
import { ApiError, ensureFreshSession } from '../../lib/api/client';
import { playerApi } from '../../lib/api/player';
import type { BookmarkReturnPosition } from '../../lib/bookmark-return';
import { isProgressSyncPausedForBookmark } from '../../lib/bookmark-return';
import {
  getNativeBridge,
  isNativeAndroid,
  nativeSyncRemoteProgress,
} from '../../lib/native-bridge';
import {
  enrichProgressWithOverallPosition,
  resolveSyncableProgressPosition,
} from '../../lib/progress';
import { invalidateProgressQueries } from '../../lib/query-client';
import type { BookDetail, Bookmark, PlayerPreferences, Progress } from '../../types/api';
import { PENDING_SYNC_CHANGED_EVENT } from '../DownloadsContext';
import {
  type AppearanceSyncMode,
  buildPageHideProgressPayload,
  resolveServerPreferencesForClient,
  type StoredPlayerPreferences,
  toNativeBridgePreferencesPayload,
  writeStoredPreferences,
} from './preferences';

export interface UseProgressSyncParams {
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  bookRef: MutableRefObject<BookDetail | null>;
  trackIndexRef: MutableRefObject<number>;
  isPlaying: boolean;
  isPlayingRef: MutableRefObject<boolean>;
  isStandbyBookRef: MutableRefObject<boolean>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  pendingSeekRef: MutableRefObject<number | null>;
  hasUnsyncedLocalChangeRef: MutableRefObject<boolean>;
  finishedBookIdRef: MutableRefObject<string | null>;
  lastLocalProgressMsRef: MutableRefObject<number | null>;
  bookmarkReturnPositionRef: MutableRefObject<BookmarkReturnPosition | null>;
  listenersRef: MutableRefObject<Set<(p: Progress) => void>>;
  applyRemoteProgressRef: MutableRefObject<(remote: Progress) => void>;
  prefsRef: MutableRefObject<StoredPlayerPreferences>;
  prefsVersionRef: MutableRefObject<number>;
  appearanceSyncModeRef: MutableRefObject<AppearanceSyncMode>;
  onServerPrefsHydratedRef: MutableRefObject<(normalized: StoredPlayerPreferences) => void>;
  setBook: Dispatch<SetStateAction<BookDetail | null>>;
  setPrefsState: Dispatch<SetStateAction<StoredPlayerPreferences>>;
  setRemotePreferencesSnapshot: Dispatch<SetStateAction<PlayerPreferences | null>>;
  hydrateDefaultEqFromServerPrefs: (serverPrefs: PlayerPreferences) => void;
  commitListeningDelta: (force?: boolean) => void;
  flushListeningSession: (opts?: {
    force?: boolean;
    clearAfter?: boolean;
    keepalive?: boolean;
  }) => Promise<void>;
  persistStandbySnapshot: () => void;
  syncBookmarksForBook: (bookId: string, items: Bookmark[]) => void;
  loadOfflineDb: () => Promise<typeof import('../../lib/offline-db')>;
}

export function useProgressSync({
  audioRef,
  bookRef,
  trackIndexRef,
  isPlaying,
  isPlayingRef,
  isStandbyBookRef,
  isPreviewOnlyRef,
  pendingSeekRef,
  hasUnsyncedLocalChangeRef,
  finishedBookIdRef,
  lastLocalProgressMsRef,
  bookmarkReturnPositionRef,
  listenersRef,
  applyRemoteProgressRef,
  prefsRef,
  prefsVersionRef,
  appearanceSyncModeRef,
  onServerPrefsHydratedRef,
  setBook,
  setPrefsState,
  setRemotePreferencesSnapshot,
  hydrateDefaultEqFromServerPrefs,
  commitListeningDelta,
  flushListeningSession,
  persistStandbySnapshot,
  syncBookmarksForBook,
  loadOfflineDb,
}: UseProgressSyncParams) {
  const notifyProgressListeners = useCallback(
    (p: Progress) => {
      const activeBook = bookRef.current;
      const enriched = enrichProgressWithOverallPosition(
        p,
        activeBook?.id === p.bookId ? activeBook.tracks : null
      );
      if (activeBook && activeBook.id === enriched.bookId) {
        bookRef.current = { ...activeBook, progress: enriched };
      }
      setBook((prev) => {
        if (!prev || prev.id !== enriched.bookId) return prev;
        // Only clone book state when completion state changes; routine 10s position heartbeats
        // are delivered via subscribeProgress and PlayerTimeContext without re-rendering PlayerStateContext.
        if (
          prev.progress?.isFinished === enriched.isFinished &&
          prev.progress?.finishedAt === enriched.finishedAt
        ) {
          return prev;
        }
        return { ...prev, progress: enriched };
      });
      for (const fn of listenersRef.current) {
        fn(enriched);
      }
    },
    [bookRef, listenersRef, setBook]
  );

  const subscribeProgress = useCallback(
    (listener: (p: Progress) => void) => {
      listenersRef.current.add(listener);
      return () => {
        listenersRef.current.delete(listener);
      };
    },
    [listenersRef]
  );

  const syncProgressNow = useCallback(
    async (opts?: {
      isFinished?: boolean;
      creditDuration?: boolean;
      overridePosition?: number;
      overrideTrackId?: string;
      requireActiveOrDirty?: boolean;
      isHeartbeat?: boolean;
    }) => {
      const activeBook = bookRef.current;
      const audio = audioRef.current;
      if (isPreviewOnlyRef.current) return;
      if (isProgressSyncPausedForBookmark(bookmarkReturnPositionRef.current, activeBook?.id)) {
        return;
      }
      const pos = resolveSyncableProgressPosition({
        isNativeAndroid: isNativeAndroid(),
        isStandby: isStandbyBookRef.current,
        hasAudioSrc: Boolean(audio?.getAttribute('src')),
        audioCurrentTime: audio?.currentTime ?? 0,
        pendingSeekSec: pendingSeekRef.current,
        overridePosition: opts?.overridePosition,
        audioReadyState: audio?.readyState,
        hasAudioError: Boolean(audio?.error),
        isAudioPaused: audio?.paused ?? true,
        hasUnsyncedLocalChange: hasUnsyncedLocalChangeRef.current,
        requireActiveOrDirty: opts?.requireActiveOrDirty,
      });
      if (pos === null || !activeBook || !audio) return;
      if (opts?.isFinished === undefined && finishedBookIdRef.current === activeBook.id) {
        return;
      }

      const track = activeBook.tracks[trackIndexRef.current];
      const trackId = opts?.overrideTrackId ?? track?.id ?? null;
      const isFinished = opts?.isFinished ?? false;
      const updatedAt = new Date().toISOString();
      const roundedPos = Number(pos.toFixed(2));
      let overallPositionSec: number | undefined;
      if (trackId) {
        const idx = activeBook.tracks.findIndex((t) => t.id === trackId);
        if (idx >= 0) {
          let priorDur = 0;
          for (let i = 0; i < idx; i++) {
            priorDur += Math.max(0, activeBook.tracks[i]?.durationSec ?? 0);
          }
          overallPositionSec = Number((priorDur + roundedPos).toFixed(2));
        }
      }

      const wasPaused = audio.paused;
      const updatedAtMs = Date.parse(updatedAt);
      if (Number.isFinite(updatedAtMs)) {
        lastLocalProgressMsRef.current = updatedAtMs;
      }

      void loadOfflineDb()
        .then(({ updateOfflineBookProgress }) =>
          updateOfflineBookProgress(activeBook.id, {
            bookId: activeBook.id,
            trackId,
            positionSec: roundedPos,
            ...(overallPositionSec !== undefined ? { overallPositionSec } : {}),
            isFinished,
            finishedAt: isFinished ? updatedAt : null,
            clientUpdatedAt: updatedAt,
            serverUpdatedAt: updatedAt,
          })
        )
        .catch(() => {});

      try {
        const prevFinished = Boolean(activeBook.progress?.isFinished);
        const res = await playerApi.putProgress(activeBook.id, {
          trackId,
          positionSec: roundedPos,
          ...(overallPositionSec !== undefined ? { overallPositionSec } : {}),
          isFinished,
          ...(opts?.creditDuration !== undefined ? { creditDuration: opts.creditDuration } : {}),
          updatedAt,
        });
        notifyProgressListeners(res.progress);
        const finishedChanged = Boolean(res.progress.isFinished) !== prevFinished;
        if (opts?.isHeartbeat && !finishedChanged) {
          invalidateProgressQueries([activeBook.id], {
            refetchType: 'none',
            clearSessionCache: false,
          });
        } else {
          invalidateProgressQueries([activeBook.id]);
        }

        const isSameActiveBook = bookRef.current?.id === activeBook.id;
        const noNewerLocalChange =
          !Number.isFinite(updatedAtMs) ||
          lastLocalProgressMsRef.current === null ||
          lastLocalProgressMsRef.current <= updatedAtMs;

        if (isSameActiveBook && noNewerLocalChange) {
          if (wasPaused && audio.paused) {
            hasUnsyncedLocalChangeRef.current = false;
          }

          const serverMs = Date.parse(res.progress.clientUpdatedAt || res.progress.serverUpdatedAt);
          if (Number.isFinite(serverMs)) {
            lastLocalProgressMsRef.current = serverMs;
          }
        }

        // If another device (e.g., phone) had newer progress, adopt it when paused
        if (isSameActiveBook && !res.applied && audio.paused) {
          applyRemoteProgressRef.current(res.progress);
        }
      } catch (err) {
        if (
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403) &&
          !err.authRefreshTransient
        ) {
          return;
        }
        if (bookRef.current?.id === activeBook.id) {
          hasUnsyncedLocalChangeRef.current = true;
        }
        const { savePendingProgress } = await loadOfflineDb();
        await savePendingProgress({
          bookId: activeBook.id,
          trackId,
          positionSec: roundedPos,
          ...(overallPositionSec !== undefined ? { overallPositionSec } : {}),
          isFinished,
          creditDuration: opts?.creditDuration,
          updatedAt,
        });
        notifyProgressListeners({
          bookId: activeBook.id,
          trackId,
          positionSec: roundedPos,
          ...(overallPositionSec !== undefined ? { overallPositionSec } : {}),
          isFinished,
          finishedAt: isFinished ? (activeBook.progress?.finishedAt ?? updatedAt) : null,
          clientUpdatedAt: updatedAt,
          serverUpdatedAt: updatedAt,
        });
        invalidateProgressQueries([activeBook.id], {
          refetchType: 'none',
          clearSessionCache: false,
        });
        window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
      }
    },
    [
      applyRemoteProgressRef,
      audioRef,
      bookRef,
      bookmarkReturnPositionRef,
      finishedBookIdRef,
      hasUnsyncedLocalChangeRef,
      isPreviewOnlyRef,
      isStandbyBookRef,
      lastLocalProgressMsRef,
      loadOfflineDb,
      notifyProgressListeners,
      pendingSeekRef,
      trackIndexRef,
    ]
  );

  // 10-second heartbeat sync while actively playing (progress + listening session)
  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      commitListeningDelta(false);
      void flushListeningSession({ force: false });
      void syncProgressNow({ isHeartbeat: true });
    }, 10_000);
    return () => window.clearInterval(id);
  }, [commitListeningDelta, flushListeningSession, isPlaying, syncProgressNow]);

  // Flush progress on tab hide / page unload + catch up from phone on tab focus
  useEffect(() => {
    let lastVisibilityRefreshMs = 0;
    const VISIBILITY_REFRESH_COOLDOWN_MS = 30_000;

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistStandbySnapshot();
        if (!isNativeAndroid() && !isStandbyBookRef.current) {
          void flushListeningSession({ force: true });
          void syncProgressNow({ requireActiveOrDirty: true });
        }
      } else if (document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - lastVisibilityRefreshMs < VISIBILITY_REFRESH_COOLDOWN_MS) {
          return;
        }
        lastVisibilityRefreshMs = now;
        const versionAtStart = prefsVersionRef.current;
        void playerApi
          .getPreferences()
          .then((serverPrefs) => {
            setRemotePreferencesSnapshot(serverPrefs);
            if (prefsVersionRef.current !== versionAtStart) return;
            const normalized = resolveServerPreferencesForClient(
              serverPrefs,
              prefsRef.current,
              isNativeAndroid(),
              appearanceSyncModeRef.current
            );
            prefsRef.current = normalized;
            setPrefsState(normalized);
            writeStoredPreferences(normalized);
            getNativeBridge()?.updatePreferences(
              JSON.stringify(toNativeBridgePreferencesPayload(normalized))
            );
            hydrateDefaultEqFromServerPrefs(serverPrefs);
            onServerPrefsHydratedRef.current(normalized);
          })
          .catch(() => {
            // ignore
          });

        const activeBook = bookRef.current;
        if (isNativeAndroid()) {
          if (activeBook && isStandbyBookRef.current) {
            void (async () => {
              try {
                await ensureFreshSession();
                const fresh = await booksApi.getBook(activeBook.id);
                if (bookRef.current?.id !== activeBook.id || !isStandbyBookRef.current) return;
                syncBookmarksForBook(activeBook.id, fresh.bookmarks);
                if (fresh.progress) {
                  notifyProgressListeners(fresh.progress);
                  applyRemoteProgressRef.current(fresh.progress);
                }
              } catch {
                // ignore
              }
            })();
          } else if (activeBook && !isPlayingRef.current) {
            nativeSyncRemoteProgress();
            void playerApi
              .listBookmarks(activeBook.id)
              .then((res) => {
                if (bookRef.current?.id === activeBook.id) {
                  syncBookmarksForBook(activeBook.id, res.items);
                }
              })
              .catch(() => {
                // ignore
              });
          }
          return;
        }

        const audio = audioRef.current;
        if (activeBook && !isPreviewOnlyRef.current && audio?.paused) {
          void (async () => {
            try {
              await ensureFreshSession();
              const { getPendingProgress, reconcileBookProgress } = await loadOfflineDb();
              const [fresh, pendingProg] = await Promise.all([
                booksApi.getBook(activeBook.id),
                getPendingProgress(activeBook.id),
              ]);
              if (bookRef.current?.id !== activeBook.id || !audio.paused) return;
              syncBookmarksForBook(activeBook.id, fresh.bookmarks);
              const effectiveProgress = reconcileBookProgress(fresh.progress, pendingProg);
              if (effectiveProgress) {
                notifyProgressListeners(effectiveProgress);
                applyRemoteProgressRef.current(effectiveProgress);
              }
            } catch {
              // ignore
            }
          })();
        }
      }
    };

    const onPageHide = () => {
      persistStandbySnapshot();
      if (isNativeAndroid() || isStandbyBookRef.current || isPreviewOnlyRef.current) return;
      void flushListeningSession({ force: true, keepalive: true });
      const activeBook = bookRef.current;
      const audio = audioRef.current;
      if (!activeBook || !audio) return;
      if (isProgressSyncPausedForBookmark(bookmarkReturnPositionRef.current, activeBook.id)) {
        return;
      }
      const pos = resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: isStandbyBookRef.current,
        hasAudioSrc: Boolean(audio.getAttribute('src')),
        audioCurrentTime: audio.currentTime || 0,
        pendingSeekSec: pendingSeekRef.current,
        audioReadyState: audio.readyState,
        hasAudioError: Boolean(audio.error),
        isAudioPaused: audio.paused,
        hasUnsyncedLocalChange: hasUnsyncedLocalChangeRef.current,
        requireActiveOrDirty: true,
      });
      if (pos === null) return;
      if (audio.paused) {
        hasUnsyncedLocalChangeRef.current = false;
      }
      const payload = buildPageHideProgressPayload({
        book: activeBook,
        trackIndex: trackIndexRef.current,
        positionSec: pos,
      });
      const queueOfflineFallback = () => {
        void loadOfflineDb()
          .then(({ savePendingProgress }) =>
            savePendingProgress({
              bookId: activeBook.id,
              ...payload,
            })
          )
          .then(() => {
            window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
          })
          .catch(() => {});
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        queueOfflineFallback();
        return;
      }
      void fetch(`/api/books/${activeBook.id}/progress`, {
        method: 'PUT',
        credentials: 'include',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then((res) => {
          if (!res.ok) {
            queueOfflineFallback();
          }
        })
        .catch(() => {
          queueOfflineFallback();
        });
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [
    appearanceSyncModeRef,
    applyRemoteProgressRef,
    audioRef,
    bookRef,
    bookmarkReturnPositionRef,
    flushListeningSession,
    hasUnsyncedLocalChangeRef,
    hydrateDefaultEqFromServerPrefs,
    isPlayingRef,
    isPreviewOnlyRef,
    isStandbyBookRef,
    loadOfflineDb,
    notifyProgressListeners,
    onServerPrefsHydratedRef,
    pendingSeekRef,
    persistStandbySnapshot,
    prefsRef,
    prefsVersionRef,
    setPrefsState,
    setRemotePreferencesSnapshot,
    syncBookmarksForBook,
    syncProgressNow,
    trackIndexRef,
  ]);

  return {
    notifyProgressListeners,
    subscribeProgress,
    syncProgressNow,
  };
}
