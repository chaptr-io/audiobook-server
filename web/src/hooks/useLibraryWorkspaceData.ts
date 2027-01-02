import { type MutableRefObject, useCallback, useRef, useState } from 'react';
import type { NavigateFunction } from 'react-router-dom';
import type { PlayerStateContextValue } from '../context/PlayerContext';
import { invalidateCatalogQueries } from '../lib/query-client';
import {
  preserveBookOrgStatus,
  useWorkspaceCatalogFetch,
} from './workspace/useWorkspaceCatalogFetch';
import {
  clearStoredActiveLibraryId,
  useWorkspaceLibraries,
} from './workspace/useWorkspaceLibraries';
import { useWorkspaceSseSync, type WorkspaceExternalBridge } from './workspace/useWorkspaceSseSync';

export { clearStoredActiveLibraryId, preserveBookOrgStatus, type WorkspaceExternalBridge };

interface UseLibraryWorkspaceDataOptions {
  isAdmin: boolean;
  sessionId: string | null;
  pathname: string;
  locationState: unknown;
  navigate: NavigateFunction;
  player: Pick<
    PlayerStateContextValue,
    | 'book'
    | 'subscribeProgress'
    | 'applyRemoteProgress'
    | 'applyRemotePreferences'
    | 'handleRemoteBookmarksUpdated'
    | 'updateActiveBookMetadata'
    | 'refreshActiveBookMetadata'
  >;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  bridgeRef: MutableRefObject<WorkspaceExternalBridge>;
}

export function useLibraryWorkspaceData({
  isAdmin,
  sessionId,
  pathname,
  locationState,
  navigate,
  player,
  logout,
  refreshUser,
  bridgeRef,
}: UseLibraryWorkspaceDataOptions) {
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [coverVersions, setCoverVersions] = useState<Record<string, number>>({});

  const lastSyncRef = useRef<string>(new Date(Date.now() - 60_000).toISOString());
  const hasServerSyncTimeRef = useRef(false);
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  const activePlayerMetadataRef = useRef({
    activePlayerBookId: player.book?.id ?? null,
    updateActiveBookMetadata: player.updateActiveBookMetadata,
  });
  activePlayerMetadataRef.current = {
    activePlayerBookId: player.book?.id ?? null,
    updateActiveBookMetadata: player.updateActiveBookMetadata,
  };

  const bumpRefreshKey = useCallback(() => {
    invalidateCatalogQueries();
    setRefreshKey((k) => k + 1);
  }, []);

  const {
    libraries,
    librariesRef,
    setLibraries,
    librariesLoaded,
    librariesVerifiedRef,
    storedLibraryId,
    initialTargetLibraryId,
    activeLibraryId,
    activeLibrary,
    paths,
    shouldWaitForLibraries,
    invalidatePendingLibrariesLoad,
    persistActiveLibraryId,
    loadLibraries,
    loadLibrariesRef,
  } = useWorkspaceLibraries({
    pathname,
    locationState,
    navigate,
    setError,
  });

  const activeLibraryIdRef = useRef(activeLibraryId);
  activeLibraryIdRef.current = activeLibraryId;

  const {
    books,
    catalogBooks,
    catalogBooksRef,
    setCatalogBooks,
    progressOverrides,
    progressOverridesRef,
    setProgressOverrides,
    seriesList,
    authorsList,
    setAuthorsList,
    narratorsList,
    setNarratorsList,
    trackedBooks,
    setTrackedBooks,
    missingBooks,
    orphanedMissingTracks,
    booksWithMissingTracks,
    loadedLibraryId,
    hasFullLibraryData,
    startupReady,
    loading,
    loadAll,
    loadAllRef,
  } = useWorkspaceCatalogFetch({
    isAdmin,
    pathname,
    pathnameRef,
    librariesRef,
    librariesVerifiedRef,
    activeLibraryId,
    initialTargetLibraryId,
    shouldWaitForLibraries,
    coverVersions,
    setError,
    lastSyncRef,
    hasServerSyncTimeRef,
    activePlayerMetadataRef,
  });

  const { liveConnected, liveConnectedRef, applyProgressUpdate, pullProgressDelta } =
    useWorkspaceSseSync({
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
    });

  const getActiveLibraryId = useCallback(() => activeLibraryIdRef.current, []);
  const reloadActiveLibrary = useCallback(() => loadAllRef.current(), [loadAllRef]);

  return {
    libraries,
    setLibraries,
    invalidatePendingLibrariesLoad,
    librariesLoaded,
    storedLibraryId,
    activeLibraryId,
    activeLibrary,
    paths,
    persistActiveLibraryId,
    books,
    catalogBooks,
    progressOverrides,
    setBooks: setCatalogBooks,
    seriesList,
    authorsList,
    setAuthorsList,
    narratorsList,
    setNarratorsList,
    trackedBooks,
    setTrackedBooks,
    missingBooks,
    orphanedMissingTracks,
    booksWithMissingTracks,
    loadedLibraryId,
    hasFullLibraryData,
    startupReady,
    loading,
    error,
    liveConnected,
    liveConnectedRef,
    refreshKey,
    bumpRefreshKey,
    coverVersions,
    setCoverVersions,
    loadLibraries,
    loadLibrariesRef,
    loadAll,
    loadAllRef,
    applyProgressUpdate,
    pullProgressDelta,
    getActiveLibraryId,
    reloadActiveLibrary,
  };
}
