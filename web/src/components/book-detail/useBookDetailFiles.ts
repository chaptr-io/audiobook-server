import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { releaseActivePlayerIfTargetingBooks } from '../../context/player/release-audio-handle';
import { ApiError, api } from '../../lib/api';
import { buildAudioTracksTreeRows, buildLibraryFilesTreeRows } from '../../lib/library-files-tree';
import { useAppQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type { BookDetail, BookSummary, LibraryDirectoryEntry, LibraryFile } from '../../types/api';

interface UseBookDetailFilesOptions {
  bookId: string | undefined;
  detail: BookDetail | null;
  isAdmin: boolean;
  refreshKey: number;
  onDetailUpdated: (updated: BookDetail) => void;
  onBookUpdated: (book: BookSummary, coverChanged?: boolean) => void;
  onMetaInspectorBump: () => void;
  onStatusMsg: (msg: string | null) => void;
  onCloseMenu: () => void;
}

export function useBookDetailFiles({
  bookId,
  detail,
  isAdmin,
  refreshKey,
  onDetailUpdated,
  onBookUpdated,
  onMetaInspectorBump,
  onStatusMsg,
  onCloseMenu,
}: UseBookDetailFilesOptions) {
  const queryClient = useAppQueryClient();
  const [tracksOpen, setTracksOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const filesRefreshInitRef = useRef(false);
  const activeBookIdRef = useRef<string | undefined>(bookId);
  activeBookIdRef.current = bookId;

  const [collapsedTrackDirs, setCollapsedTrackDirs] = useState<Set<string>>(() => new Set());
  const [collapsedLibraryDirs, setCollapsedLibraryDirs] = useState<Set<string>>(() => new Set());
  const [expandedSiblingDirs, setExpandedSiblingDirs] = useState<Set<string>>(() => new Set());
  const [loadedLibraryDirs, setLoadedLibraryDirs] = useState<
    Record<string, LibraryDirectoryEntry[]>
  >({});
  const [loadingLibraryDirs, setLoadingLibraryDirs] = useState<Set<string>>(() => new Set());

  const [deletingFilePath, setDeletingFilePath] = useState<string | null>(null);
  const [pendingDeleteFile, setPendingDeleteFile] = useState<LibraryFile | null>(null);

  const filesTargetBookId = detail?.id ?? bookId ?? '';
  const bookFilesQuery = useAppQuery({
    queryKey: queryKeys.books.files(filesTargetBookId),
    enabled: filesOpen && Boolean(detail) && Boolean(filesTargetBookId),
    queryFn: () => api.getBookFiles(filesTargetBookId),
  });

  const bookFiles = bookFilesQuery.data ?? null;
  const bookFilesLoading = filesOpen && bookFilesQuery.isPending;
  const bookFilesError = bookFilesQuery.isError
    ? bookFilesQuery.error instanceof ApiError
      ? bookFilesQuery.error.message
      : 'Failed to load library files'
    : null;

  const loadBookFiles = useCallback(
    async (targetBookId: string) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.books.files(targetBookId) });
    },
    [queryClient]
  );

  const refreshOrInvalidateBookFiles = useCallback(
    (targetBookId: string) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.books.files(targetBookId) });
    },
    [queryClient]
  );

  const resetFilesState = useCallback(() => {
    setTracksOpen(false);
    setFilesOpen(false);
    setCollapsedTrackDirs(new Set());
    setCollapsedLibraryDirs(new Set());
    setExpandedSiblingDirs(new Set());
    setLoadedLibraryDirs({});
    setLoadingLibraryDirs(new Set());
    setPendingDeleteFile(null);
  }, []);

  useEffect(() => {
    if (!filesRefreshInitRef.current) {
      filesRefreshInitRef.current = true;
      return;
    }
    if (!bookId) return;
    void queryClient.invalidateQueries({ queryKey: queryKeys.books.files(bookId) });
  }, [refreshKey, bookId, queryClient]);

  const toggleTrackDir = useCallback((relativePath: string) => {
    setCollapsedTrackDirs((prev) => {
      const next = new Set(prev);
      if (next.has(relativePath)) {
        next.delete(relativePath);
      } else {
        next.add(relativePath);
      }
      return next;
    });
  }, []);

  const toggleLibraryDir = useCallback((relativePath: string) => {
    setCollapsedLibraryDirs((prev) => {
      const next = new Set(prev);
      if (next.has(relativePath)) {
        next.delete(relativePath);
      } else {
        next.add(relativePath);
      }
      return next;
    });
  }, []);

  const handleToggleSiblingDir = useCallback(
    async (relativePath: string) => {
      if (!detail) return;
      if (expandedSiblingDirs.has(relativePath)) {
        setExpandedSiblingDirs((prev) => {
          const next = new Set(prev);
          next.delete(relativePath);
          return next;
        });
        return;
      }

      setExpandedSiblingDirs((prev) => {
        const next = new Set(prev);
        next.add(relativePath);
        return next;
      });

      if (loadedLibraryDirs[relativePath] !== undefined || loadingLibraryDirs.has(relativePath)) {
        return;
      }

      const targetBookId = detail.id;
      setLoadingLibraryDirs((prev) => {
        const next = new Set(prev);
        next.add(relativePath);
        return next;
      });

      try {
        const dir = await api.getBookDirectory(targetBookId, relativePath);
        if (activeBookIdRef.current !== targetBookId) return;
        setLoadedLibraryDirs((prev) => ({
          ...prev,
          [relativePath]: dir.entries,
        }));
      } catch (err) {
        if (activeBookIdRef.current !== targetBookId) return;
        setExpandedSiblingDirs((prev) => {
          const next = new Set(prev);
          next.delete(relativePath);
          return next;
        });
        onStatusMsg(err instanceof ApiError ? err.message : 'Failed to load folder contents');
      } finally {
        if (activeBookIdRef.current === targetBookId) {
          setLoadingLibraryDirs((prev) => {
            const next = new Set(prev);
            next.delete(relativePath);
            return next;
          });
        }
      }
    },
    [detail, expandedSiblingDirs, loadedLibraryDirs, loadingLibraryDirs, onStatusMsg]
  );

  const audioTrackRows = useMemo(() => {
    if (!detail || !tracksOpen) return [];
    return buildAudioTracksTreeRows({
      tracks: detail.tracks,
      bookRelativePath: detail.relativePath,
      collapsedDirs: collapsedTrackDirs,
    });
  }, [detail, tracksOpen, collapsedTrackDirs]);

  const libraryFileRows = useMemo(() => {
    if (!detail || !bookFiles) return [];
    return buildLibraryFilesTreeRows({
      libraryParentDirectories: bookFiles.libraryParentDirectories ?? [],
      libraryFiles: bookFiles.libraryFiles,
      bookRelativePath: detail.relativePath,
      bookFullPath: detail.fullPath,
      pathKind: bookFiles.pathKind ?? detail.pathKind,
      collapsedDirs: collapsedLibraryDirs,
      expandedSiblingDirs,
      loadedDirs: loadedLibraryDirs,
      loadingDirs: loadingLibraryDirs,
    });
  }, [
    detail,
    bookFiles,
    collapsedLibraryDirs,
    expandedSiblingDirs,
    loadedLibraryDirs,
    loadingLibraryDirs,
  ]);

  const handleDeleteLibraryFile = useCallback(
    (file: LibraryFile) => {
      if (!detail || !isAdmin) return;
      onCloseMenu();
      setPendingDeleteFile(file);
    },
    [detail, isAdmin, onCloseMenu]
  );

  const confirmDeleteLibraryFile = useCallback(async () => {
    if (!detail || !isAdmin || !pendingDeleteFile) return;
    const targetBookId = detail.id;
    const file = pendingDeleteFile;
    setDeletingFilePath(file.relativePath);
    onStatusMsg(null);
    try {
      await releaseActivePlayerIfTargetingBooks([targetBookId]);
      await api.deleteBookFile(targetBookId, file.relativePath);
      const updated = await api.getBook(targetBookId);
      onBookUpdated(updated, false);
      if (activeBookIdRef.current !== targetBookId) return;
      onDetailUpdated(updated);
      void loadBookFiles(targetBookId);
      onMetaInspectorBump();
      onStatusMsg(`Deleted ${file.filename}.`);
      setPendingDeleteFile(null);
    } catch (err) {
      if (activeBookIdRef.current !== targetBookId) return;
      onStatusMsg(err instanceof ApiError ? err.message : `Failed to delete ${file.filename}`);
      setPendingDeleteFile(null);
    } finally {
      if (activeBookIdRef.current === targetBookId) {
        setDeletingFilePath(null);
      }
    }
  }, [
    detail,
    isAdmin,
    loadBookFiles,
    onBookUpdated,
    onDetailUpdated,
    onMetaInspectorBump,
    onStatusMsg,
    pendingDeleteFile,
  ]);

  return {
    tracksOpen,
    setTracksOpen,
    filesOpen,
    setFilesOpen,
    bookFiles,
    bookFilesLoading,
    bookFilesError,
    loadBookFiles,
    refreshOrInvalidateBookFiles,
    resetFilesState,
    audioTrackRows,
    libraryFileRows,
    toggleTrackDir,
    toggleLibraryDir,
    handleToggleSiblingDir,
    deletingFilePath,
    pendingDeleteFile,
    setPendingDeleteFile,
    handleDeleteLibraryFile,
    confirmDeleteLibraryFile,
  };
}
