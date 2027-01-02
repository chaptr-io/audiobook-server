import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { OFFLINE_PROGRESS_SYNCED_EVENT } from '../../context/DownloadsContext';
import type { PlayerStateContextValue } from '../../context/PlayerContext';
import { playerApi } from '../../lib/api/player';
import { removeSessionDetail } from '../../lib/detail-session-cache';
import { SCHEDULED_TASK_UPDATED_EVENT, subscribeServerEvents } from '../../lib/events';
import { isNativeAndroid, nativeNotifyBookMetadataUpdated } from '../../lib/native-bridge';
import {
  invalidateCatalogQueries,
  invalidateProgressQueries,
  useAppQueryClient,
} from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type {
  AndroidApkInfo,
  BatchJob,
  BookSummary,
  EmbedJob,
  LibrarySummary,
  Progress,
  ScanProgress,
} from '../../types/api';

export interface WorkspaceExternalBridge {
  hasScanningLibraries: () => boolean;
  upsertEmbedJob: (job: EmbedJob) => void;
  refreshRunningEmbedJobs: () => void;
  syncServerBatchJobs: () => void;
  refreshRunningScans: () => void;
  handleScanProgressEvent: (progress: ScanProgress) => void;
  handleBatchProgressEvent: (job: BatchJob) => void;
  handleBatchJobsDismissedEvent: (jobIds: string[]) => void;
  refreshAndroidApk: (options?: { force?: boolean }) => void;
  applyAndroidApkUpdate: (info: AndroidApkInfo) => void;
  refreshWebVersion: (options?: { force?: boolean }) => void;
  refreshInboxCount: (options?: { force?: boolean }) => void;
}

type WorkspaceSsePlayer = Pick<
  PlayerStateContextValue,
  | 'subscribeProgress'
  | 'applyRemoteProgress'
  | 'applyRemotePreferences'
  | 'handleRemoteBookmarksUpdated'
  | 'refreshActiveBookMetadata'
>;

interface UseWorkspaceSseSyncOptions {
  isAdmin: boolean;
  sessionId: string | null;
  activeLibraryId: string | null;
  startupReady: boolean;
  player: WorkspaceSsePlayer;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  bridgeRef: MutableRefObject<WorkspaceExternalBridge>;
  catalogBooksRef: MutableRefObject<BookSummary[]>;
  progressOverridesRef: MutableRefObject<Record<string, Progress>>;
  setCatalogBooks: Dispatch<SetStateAction<BookSummary[]>>;
  setProgressOverrides: Dispatch<SetStateAction<Record<string, Progress>>>;
  setLibraries: Dispatch<SetStateAction<LibrarySummary[]>>;
  setCoverVersions: Dispatch<SetStateAction<Record<string, number>>>;
  setRefreshKey: Dispatch<SetStateAction<number>>;
  loadLibraries: () => Promise<void>;
  loadAll: () => Promise<void>;
  lastSyncRef: MutableRefObject<string>;
  hasServerSyncTimeRef: MutableRefObject<boolean>;
}

export function useWorkspaceSseSync({
  isAdmin,
  sessionId,
  activeLibraryId,
  startupReady,
  player,
  logout,
  refreshUser,
  bridgeRef,
  catalogBooksRef,
  progressOverridesRef,
  setCatalogBooks,
  setProgressOverrides,
  setLibraries,
  setCoverVersions,
  setRefreshKey,
  loadLibraries,
  loadAll,
  lastSyncRef,
  hasServerSyncTimeRef,
}: UseWorkspaceSseSyncOptions) {
  const queryClient = useAppQueryClient();
  const [liveConnected, setLiveConnected] = useState(false);
  const liveConnectedRef = useRef(false);
  liveConnectedRef.current = liveConnected;

  const applyProgressUpdate = useCallback(
    (updated: Progress) => {
      const existingBook =
        catalogBooksRef.current.find((b) => b.id === updated.bookId) ??
        queryClient
          .getQueryData<{ items: BookSummary[] }>(queryKeys.books.list(null, !isAdmin))
          ?.items.find((b) => b.id === updated.bookId);
      setProgressOverrides((prev) => {
        const cur = prev[updated.bookId] ?? existingBook?.progress;
        if (
          cur &&
          cur.isFinished === updated.isFinished &&
          cur.finishedAt === updated.finishedAt &&
          cur.trackId === updated.trackId
        ) {
          const curPos = cur.overallPositionSec ?? cur.positionSec;
          const nextPos = updated.overallPositionSec ?? updated.positionSec;
          const crossedZero = curPos > 0 !== nextPos > 0;
          if (!crossedZero) {
            const dur = existingBook?.durationSec || 0;
            const samePct =
              dur <= 0 || Math.round((curPos / dur) * 100) === Math.round((nextPos / dur) * 100);
            if (samePct && Math.abs(nextPos - curPos) < 30) {
              return prev;
            }
          }
        }
        return { ...prev, [updated.bookId]: updated };
      });
    },
    [catalogBooksRef, isAdmin, queryClient, setProgressOverrides]
  );

  const { subscribeProgress, applyRemoteProgress } = player;

  useEffect(() => {
    return subscribeProgress(applyProgressUpdate);
  }, [applyProgressUpdate, subscribeProgress]);

  useEffect(() => {
    const onOfflineProgressSynced = (ev: Event) => {
      const items = (ev as CustomEvent<Progress[]>).detail;
      if (!Array.isArray(items)) return;
      for (const item of items) {
        applyProgressUpdate(item);
      }
    };
    window.addEventListener(OFFLINE_PROGRESS_SYNCED_EVENT, onOfflineProgressSynced);
    return () => {
      window.removeEventListener(OFFLINE_PROGRESS_SYNCED_EVENT, onOfflineProgressSynced);
    };
  }, [applyProgressUpdate]);

  const pullProgressDelta = useCallback(async () => {
    try {
      const res = await playerApi.getProgressDelta(lastSyncRef.current);
      hasServerSyncTimeRef.current = true;
      lastSyncRef.current = res.serverTime;
      if (res.items.length > 0) {
        let pendingByBookId = new Map<string, number>();
        try {
          const { listPendingProgress } = await import('../../lib/offline-db');
          const pending = await listPendingProgress();
          pendingByBookId = new Map(
            pending.map((p) => [p.bookId, Date.parse(p.updatedAt)] as const)
          );
        } catch {
          // IndexedDB unavailable
        }
        const freshItems = res.items.filter((item) => {
          const pendingMs = pendingByBookId.get(item.bookId);
          if (pendingMs === undefined || !Number.isFinite(pendingMs)) return true;
          const remoteMs = Date.parse(item.clientUpdatedAt || item.serverUpdatedAt);
          return Number.isFinite(remoteMs) && remoteMs > pendingMs;
        });
        if (freshItems.length > 0) {
          setProgressOverrides((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const item of freshItems) {
              const prevOverride = prev[item.bookId];
              if (prevOverride) {
                const prevMs = Date.parse(
                  prevOverride.clientUpdatedAt || prevOverride.serverUpdatedAt
                );
                const nextMs = Date.parse(item.clientUpdatedAt || item.serverUpdatedAt);
                if (Number.isFinite(prevMs) && Number.isFinite(nextMs) && nextMs < prevMs) {
                  continue;
                }
              }
              next[item.bookId] = item;
              changed = true;
            }
            return changed ? next : prev;
          });
          for (const item of freshItems) {
            applyRemoteProgress(item);
          }
          invalidateProgressQueries(freshItems.map((item) => item.bookId));
        }
      }
    } catch {
      // ignore transient sync error
    }
  }, [applyRemoteProgress, hasServerSyncTimeRef, lastSyncRef, setProgressOverrides]);

  // Keep latest handlers in a ref so the SSE EventSource is opened ONCE and never
  // torn down when PlayerContext state (e.g. currentTime) ticks during playback.
  const sseCallbacksRef = useRef({
    sessionId,
    isAdmin,
    activeLibraryId,
    applyProgressUpdate,
    applyRemoteProgress: player.applyRemoteProgress,
    applyRemotePreferences: player.applyRemotePreferences,
    handleRemoteBookmarksUpdated: player.handleRemoteBookmarksUpdated,
    refreshActiveBookMetadata: player.refreshActiveBookMetadata,
    loadLibraries,
    loadAll,
    logout,
    refreshUser,
    pullProgressDelta,
  });
  sseCallbacksRef.current = {
    sessionId,
    isAdmin,
    activeLibraryId,
    applyProgressUpdate,
    applyRemoteProgress: player.applyRemoteProgress,
    applyRemotePreferences: player.applyRemotePreferences,
    handleRemoteBookmarksUpdated: player.handleRemoteBookmarksUpdated,
    refreshActiveBookMetadata: player.refreshActiveBookMetadata,
    loadLibraries,
    loadAll,
    logout,
    refreshUser,
    pullProgressDelta,
  };

  // Visibility-aware SSE live push subscription (connects after initial load to avoid cold-start contention)
  useEffect(() => {
    if (!startupReady) return;
    let libraryUpdateTimer: number | null = null;
    let pendingLibraryReloadAll = false;
    let pendingInvalidateBookId: string | null | undefined = undefined;
    let pendingInvalidateIncludeLibraries = false;

    const scheduleCoalescedLibraryReload = (
      reloadActiveLibrary: boolean,
      invalidateOpts?: { bookId?: string | null; includeLibraries?: boolean }
    ) => {
      if (reloadActiveLibrary) {
        pendingLibraryReloadAll = true;
      }
      if (invalidateOpts?.includeLibraries) {
        pendingInvalidateIncludeLibraries = true;
      }
      if (invalidateOpts?.bookId && pendingInvalidateBookId === undefined) {
        pendingInvalidateBookId = invalidateOpts.bookId;
      } else if (invalidateOpts?.bookId !== pendingInvalidateBookId) {
        pendingInvalidateBookId = null;
      }
      if (libraryUpdateTimer !== null) return;
      libraryUpdateTimer = window.setTimeout(() => {
        libraryUpdateTimer = null;
        const shouldReloadActive = pendingLibraryReloadAll;
        const bookIdToInvalidate = pendingInvalidateBookId ?? undefined;
        const includeLibs = pendingInvalidateIncludeLibraries;
        pendingLibraryReloadAll = false;
        pendingInvalidateBookId = undefined;
        pendingInvalidateIncludeLibraries = false;
        invalidateCatalogQueries({
          bookId: bookIdToInvalidate,
          includeLibraries: includeLibs,
        });
        void sseCallbacksRef.current.loadLibraries();
        if (shouldReloadActive) {
          void sseCallbacksRef.current.loadAll();
          setRefreshKey((k) => k + 1);
        }
      }, 350);
    };

    const unsubscribe = subscribeServerEvents({
      onConnectionChange: setLiveConnected,
      onReconnect: (info) => {
        // Lightweight catch-up always runs (delta progress + active jobs)
        void sseCallbacksRef.current.pullProgressDelta();
        bridgeRef.current.refreshRunningEmbedJobs();
        bridgeRef.current.syncServerBatchJobs();
        bridgeRef.current.refreshRunningScans();
        if (info?.briefSameBoot) {
          // Reverse-proxy idle timeout (< 30s) against the same server boot: avoid wiping
          // caches and triggering a 10+ request full-catalog reload storm every 60-100s.
          return;
        }
        invalidateCatalogQueries({ includeLibraries: true });
        if (bridgeRef.current.hasScanningLibraries()) {
          void sseCallbacksRef.current.loadLibraries();
        }
        void sseCallbacksRef.current.loadAll();
        setRefreshKey((k) => k + 1);
        bridgeRef.current.refreshAndroidApk();
        bridgeRef.current.refreshWebVersion();
        bridgeRef.current.refreshInboxCount({ force: true });
        window.dispatchEvent(new CustomEvent(SCHEDULED_TASK_UPDATED_EVENT, { detail: {} }));
      },
      onProgress: (ev) => {
        const cb = sseCallbacksRef.current;
        if (cb.sessionId && ev.originSessionId === cb.sessionId) return;
        const incoming = ev.progress;
        const prevBook = catalogBooksRef.current.find((b) => b.id === incoming.bookId);
        const existingProgress =
          progressOverridesRef.current[incoming.bookId] ?? prevBook?.progress;
        const existingMs = existingProgress
          ? Date.parse(existingProgress.clientUpdatedAt || existingProgress.serverUpdatedAt)
          : Number.NaN;
        const incomingMs = Date.parse(incoming.clientUpdatedAt || incoming.serverUpdatedAt);
        if (Number.isFinite(existingMs) && Number.isFinite(incomingMs) && incomingMs < existingMs) {
          return;
        }
        const applyIncoming = () => {
          const prevFinished = Boolean(existingProgress?.isFinished);
          cb.applyProgressUpdate(incoming);
          cb.applyRemoteProgress(incoming);
          const finishedChanged = Boolean(incoming.isFinished) !== prevFinished;
          invalidateProgressQueries([incoming.bookId], {
            refetchType: finishedChanged ? 'active' : 'none',
            clearSessionCache: finishedChanged,
          });
          hasServerSyncTimeRef.current = true;
          lastSyncRef.current = incoming.serverUpdatedAt;
        };
        void import('../../lib/offline-db')
          .then(({ listPendingProgress }) => listPendingProgress())
          .then((pending) => {
            const match = pending.find((p) => p.bookId === incoming.bookId);
            if (match) {
              const pendingMs = Date.parse(match.updatedAt);
              if (
                Number.isFinite(pendingMs) &&
                (!Number.isFinite(incomingMs) || incomingMs <= pendingMs)
              ) {
                return;
              }
            }
            applyIncoming();
          })
          .catch(() => {
            applyIncoming();
          });
      },
      onBookmarksUpdated: (ev) => {
        const cb = sseCallbacksRef.current;
        if (cb.sessionId && ev.originSessionId === cb.sessionId) return;
        removeSessionDetail(`book:${ev.bookId}`);
        void queryClient.invalidateQueries({
          queryKey: queryKeys.books.detailPrefix(ev.bookId),
        });
        void cb.handleRemoteBookmarksUpdated(ev.bookId);
      },
      onPreferencesUpdated: (ev) => {
        const cb = sseCallbacksRef.current;
        if (!isNativeAndroid() && cb.sessionId && ev.originSessionId === cb.sessionId) return;
        cb.applyRemotePreferences(ev.preferences);
        void queryClient.invalidateQueries({ queryKey: queryKeys.stats.preferences() });
      },
      onLibraryUpdated: (ev) => {
        if (ev.reason === 'cover_updated' && ev.bookId) {
          const updatedId = ev.bookId;
          setCoverVersions((prev) => ({
            ...prev,
            [updatedId]: (prev[updatedId] ?? 0) + 1,
          }));
          nativeNotifyBookMetadataUpdated(updatedId, true);
          void sseCallbacksRef.current.refreshActiveBookMetadata(updatedId, true);
        } else if (ev.reason === 'book_updated' || ev.reason === 'scan') {
          void sseCallbacksRef.current.refreshActiveBookMetadata(ev.bookId, false);
        }
        const affectsActiveLibrary = !(
          ev.libraryId &&
          sseCallbacksRef.current.activeLibraryId &&
          ev.libraryId !== sseCallbacksRef.current.activeLibraryId
        );
        scheduleCoalescedLibraryReload(affectsActiveLibrary, {
          bookId: ev.bookId,
          includeLibraries: ev.reason === 'libraries_changed' || ev.reason === 'scan',
        });
      },
      onScanProgress: (progress) => {
        bridgeRef.current.handleScanProgressEvent(progress);
      },
      onScanBooks: (ev) => {
        if (ev.books.length === 0) return;
        // Mark catalog queries stale without triggering active full-catalog refetch storms
        // on every incremental scan batch; patch mounted list caches in place instead.
        invalidateCatalogQueries({ refetchType: 'none' });
        const mergeBooksList = (prev: BookSummary[]): BookSummary[] => {
          const indexById = new Map<string, number>();
          for (let i = 0; i < prev.length; i++) {
            indexById.set(prev[i]!.id, i);
          }
          const next = [...prev];
          for (const incoming of ev.books) {
            const existingIdx = indexById.get(incoming.id);
            if (existingIdx !== undefined) {
              const existing = next[existingIdx]!;
              next[existingIdx] = {
                ...incoming,
                progress: existing.progress,
                isOrganized: incoming.isOrganized ?? existing.isOrganized,
              };
            } else {
              indexById.set(incoming.id, next.length);
              next.push(incoming);
            }
          }
          return next;
        };
        const currentIsAdmin = sseCallbacksRef.current.isAdmin;
        for (const libKey of [null, ev.libraryId] as const) {
          queryClient.setQueryData<{ total: number; items: BookSummary[] }>(
            queryKeys.books.list(libKey, !currentIsAdmin),
            (old) => {
              if (!old) return old;
              const merged = mergeBooksList(old.items);
              return { total: merged.length, items: merged };
            }
          );
        }

        if (ev.libraryId === sseCallbacksRef.current.activeLibraryId) {
          setCatalogBooks(mergeBooksList);
        }

        if (ev.coverRefreshedIds.length > 0) {
          setCoverVersions((prev) => {
            const next = { ...prev };
            for (const id of ev.coverRefreshedIds) {
              next[id] = (next[id] ?? 0) + 1;
            }
            return next;
          });
        }

        if (ev.booksAddedDelta > 0) {
          setLibraries((prev) =>
            prev.map((lib) =>
              lib.id === ev.libraryId
                ? { ...lib, bookCount: lib.bookCount + ev.booksAddedDelta }
                : lib
            )
          );
        }
      },
      onEmbedProgress: (job) => {
        bridgeRef.current.upsertEmbedJob(job);
      },
      onBatchProgress: (job) => {
        bridgeRef.current.handleBatchProgressEvent(job);
      },
      onBatchJobsDismissed: (ev) => {
        bridgeRef.current.handleBatchJobsDismissedEvent(ev.jobIds);
      },
      onAndroidApkUpdated: (info) => {
        bridgeRef.current.applyAndroidApkUpdate(info);
      },
      onUserUpdated: (ev) => {
        const cb = sseCallbacksRef.current;
        if (!ev.isActive) {
          void cb.logout();
          return;
        }
        invalidateCatalogQueries({ includeLibraries: true });
        void queryClient.invalidateQueries({ queryKey: queryKeys.admin.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.inbox.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.history.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.settings.all });
        void cb.refreshUser();
        void cb.loadLibraries();
        void cb.loadAll();
        setRefreshKey((k) => k + 1);
      },
    });
    return () => {
      if (libraryUpdateTimer !== null) {
        window.clearTimeout(libraryUpdateTimer);
        libraryUpdateTimer = null;
      }
      unsubscribe();
    };
  }, [
    bridgeRef,
    catalogBooksRef,
    hasServerSyncTimeRef,
    lastSyncRef,
    progressOverridesRef,
    queryClient,
    setCatalogBooks,
    setCoverVersions,
    setLibraries,
    setRefreshKey,
    startupReady,
  ]);

  return {
    liveConnected,
    liveConnectedRef,
    applyProgressUpdate,
    pullProgressDelta,
  };
}
