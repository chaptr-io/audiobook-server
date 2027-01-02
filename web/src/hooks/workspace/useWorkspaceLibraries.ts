import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { NavigateFunction } from 'react-router-dom';
import { ApiError } from '../../lib/api/client';
import { librariesApi } from '../../lib/api/libraries';
import { readCachedLibraries, writeCachedLibraries } from '../../lib/library-cache';
import { extractLibraryIdFromPath, libraryPaths } from '../../lib/library-routes';
import { useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type { LibrarySummary } from '../../types/api';

const ACTIVE_LIBRARY_STORAGE_KEY = 'audiobook_active_library_id';

export function clearStoredActiveLibraryId(): void {
  try {
    localStorage.removeItem(ACTIVE_LIBRARY_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

interface UseWorkspaceLibrariesOptions {
  pathname: string;
  locationState: unknown;
  navigate: NavigateFunction;
  setError: Dispatch<SetStateAction<string | null>>;
}

export function useWorkspaceLibraries({
  pathname,
  locationState,
  navigate,
  setError,
}: UseWorkspaceLibrariesOptions) {
  const queryClient = useAppQueryClient();
  // Libraries state (URL /library/:libraryId takes precedence over localStorage for bookmarkability)
  const [libraries, setLibraries] = useState<LibrarySummary[]>(() => readCachedLibraries());
  const [librariesLoaded, setLibrariesLoaded] = useState(false);
  const [librariesVerified, setLibrariesVerified] = useState(false);
  const librariesVerifiedRef = useRef(false);
  librariesVerifiedRef.current = librariesVerified;
  const librariesRef = useRef(libraries);
  librariesRef.current = libraries;
  const [storedLibraryId, setStoredLibraryId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_LIBRARY_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  const urlLibraryId = extractLibraryIdFromPath(pathname);
  const initialTargetLibraryId = urlLibraryId ?? storedLibraryId ?? libraries[0]?.id ?? null;

  const activeLibraryId = useMemo(() => {
    if (!librariesVerified) {
      return urlLibraryId ?? storedLibraryId ?? libraries[0]?.id ?? null;
    }
    if (urlLibraryId && libraries.some((l) => l.id === urlLibraryId)) {
      return urlLibraryId;
    }
    if (storedLibraryId && libraries.some((l) => l.id === storedLibraryId)) {
      return storedLibraryId;
    }
    return libraries[0]?.id ?? null;
  }, [libraries, librariesVerified, storedLibraryId, urlLibraryId]);

  const activeLibrary = useMemo(
    () => libraries.find((l) => l.id === activeLibraryId) ?? null,
    [libraries, activeLibraryId]
  );

  const paths = useMemo(() => libraryPaths(activeLibraryId), [activeLibraryId]);

  const loadLibrariesRequestIdRef = useRef(0);
  const loadLibrariesRef = useRef<() => Promise<void>>(async () => {});

  const invalidatePendingLibrariesLoad = useCallback(() => {
    loadLibrariesRequestIdRef.current += 1;
  }, []);

  const persistActiveLibraryId = useCallback((id: string | null) => {
    setStoredLibraryId(id);
    try {
      if (id) {
        localStorage.setItem(ACTIVE_LIBRARY_STORAGE_KEY, id);
      } else {
        localStorage.removeItem(ACTIVE_LIBRARY_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Keep localStorage synced whenever activeLibraryId changes (only after server verifies libraries)
  useEffect(() => {
    if (!librariesVerified) return;
    if (activeLibraryId !== storedLibraryId) {
      persistActiveLibraryId(activeLibraryId);
    }
  }, [activeLibraryId, librariesVerified, persistActiveLibraryId, storedLibraryId]);

  // Canonicalize invalid /library/:libraryId URLs (e.g. bookmark to a deleted library)
  useEffect(() => {
    if (!librariesVerified) return;
    if (!activeLibraryId) {
      if (pathname.startsWith('/library/')) {
        void navigate('/', { replace: true });
      }
      return;
    }
    if (urlLibraryId && !libraries.some((l) => l.id === urlLibraryId)) {
      void navigate(libraryPaths(activeLibraryId).home, { replace: true, state: locationState });
    }
  }, [
    activeLibraryId,
    libraries,
    librariesVerified,
    pathname,
    locationState,
    navigate,
    urlLibraryId,
  ]);

  const loadLibraries = useCallback(async () => {
    const requestId = ++loadLibrariesRequestIdRef.current;
    try {
      const res = await queryClient.fetchQuery({
        queryKey: queryKeys.libraries.list(),
        queryFn: ({ signal }) => librariesApi.listLibraries(signal),
        staleTime: 0,
      });
      if (requestId !== loadLibrariesRequestIdRef.current) return;
      setLibraries(res.items);
      setLibrariesVerified(true);
      writeCachedLibraries(res.items);
    } catch (err) {
      if (requestId !== loadLibrariesRequestIdRef.current) return;
      // Preserve offline browsing when cached libraries are already available
      if (librariesRef.current.length === 0) {
        setError(err instanceof ApiError ? err.message : 'Failed to load libraries');
      }
    } finally {
      if (requestId === loadLibrariesRequestIdRef.current) {
        setLibrariesLoaded(true);
      }
    }
  }, [queryClient, setError]);

  loadLibrariesRef.current = loadLibraries;

  useEffect(() => {
    void loadLibraries();
    return () => {
      loadLibrariesRequestIdRef.current += 1;
    };
  }, [loadLibraries]);

  // Defer loadAll until librariesLoaded resolves when no activeLibraryId is known yet,
  // or when we only have an unverified storedLibraryId and no cached libraries list (prevents
  // probing unauthorized/deleted libraries on fresh login before GET /api/libraries validates access).
  const shouldWaitForLibraries =
    !librariesLoaded && (!activeLibraryId || (!urlLibraryId && libraries.length === 0));

  return {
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
  };
}
