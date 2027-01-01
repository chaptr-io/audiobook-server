import { type FormEvent, type MutableRefObject, useCallback, useState } from 'react';
import { ApiError } from '../../lib/api';
import { resolveBookPosition } from '../../lib/chapters';
import type { BookDetail, Bookmark } from '../../types/api';

interface UseBookDetailBookmarksOptions {
  detail: BookDetail | null;
  isCurrentBook: boolean;
  isViewingLoadedVersion: boolean;
  selectedVersionId: string | null;
  activeBookIdRef: MutableRefObject<string | undefined>;
  setDetail: (
    updater: BookDetail | null | ((prev: BookDetail | null) => BookDetail | null)
  ) => void;
  createBookmark: (title: string) => Promise<unknown>;
  updateBookmark: (
    bookmarkId: string,
    title: string,
    ctx: { bookId: string; bookmarks: Bookmark[] }
  ) => Promise<Bookmark | null | undefined>;
  deleteBookmark: (
    bookmarkId: string,
    ctx: { bookId: string; bookmarks: Bookmark[] }
  ) => Promise<unknown>;
  jumpToBookmark: (bm: Bookmark, autoplay?: boolean) => Promise<void> | void;
  playBook: (
    bookId: string,
    opts?: { trackId?: string; positionSec?: number; autoplay?: boolean; versionId?: string }
  ) => Promise<void> | void;
}

export function useBookDetailBookmarks({
  detail,
  isCurrentBook,
  isViewingLoadedVersion,
  selectedVersionId,
  activeBookIdRef,
  setDetail,
  createBookmark,
  updateBookmark,
  deleteBookmark,
  jumpToBookmark,
  playBook,
}: UseBookDetailBookmarksOptions) {
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [newBookmarkTitle, setNewBookmarkTitle] = useState('');
  const [creatingBookmark, setCreatingBookmark] = useState(false);
  const [editingBookmarkId, setEditingBookmarkId] = useState<string | null>(null);
  const [editingBookmarkTitle, setEditingBookmarkTitle] = useState('');
  const [savingBookmarkId, setSavingBookmarkId] = useState<string | null>(null);
  const [deletingBookmarkId, setDeletingBookmarkId] = useState<string | null>(null);
  const [bookmarkError, setBookmarkError] = useState<string | null>(null);

  const resetBookmarksUi = useCallback(() => {
    setBookmarksOpen(false);
    setNewBookmarkTitle('');
    setEditingBookmarkId(null);
    setBookmarkError(null);
  }, []);

  const handleCreateDetailBookmark = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !isCurrentBook || creatingBookmark) return;
    const targetId = detail.id;
    setCreatingBookmark(true);
    setBookmarkError(null);
    try {
      await createBookmark(newBookmarkTitle);
      if (activeBookIdRef.current === targetId) {
        setNewBookmarkTitle('');
      }
    } catch (err) {
      if (activeBookIdRef.current === targetId) {
        setBookmarkError(err instanceof ApiError ? err.message : 'Failed to create bookmark');
      }
    } finally {
      if (activeBookIdRef.current === targetId) {
        setCreatingBookmark(false);
      }
    }
  };

  const handleSaveDetailBookmark = async (e: FormEvent, bookmarkId: string) => {
    e.preventDefault();
    if (!detail || savingBookmarkId) return;
    const trimmed = editingBookmarkTitle.trim();
    if (!trimmed) return;
    const targetId = detail.id;
    setSavingBookmarkId(bookmarkId);
    setBookmarkError(null);
    try {
      const updated = await updateBookmark(bookmarkId, trimmed, {
        bookId: targetId,
        bookmarks: detail.bookmarks,
      });
      if (updated && activeBookIdRef.current === targetId) {
        setDetail((prev) =>
          prev?.id === targetId
            ? {
                ...prev,
                bookmarks: prev.bookmarks.map((bm) => (bm.id === bookmarkId ? updated : bm)),
              }
            : prev
        );
        setEditingBookmarkId(null);
      }
    } catch (err) {
      if (activeBookIdRef.current === targetId) {
        setBookmarkError(err instanceof ApiError ? err.message : 'Failed to update bookmark');
      }
    } finally {
      if (activeBookIdRef.current === targetId) {
        setSavingBookmarkId(null);
      }
    }
  };

  const handleDeleteDetailBookmark = async (bookmarkId: string) => {
    if (!detail || deletingBookmarkId) return;
    const targetId = detail.id;
    setDeletingBookmarkId(bookmarkId);
    setBookmarkError(null);
    try {
      await deleteBookmark(bookmarkId, {
        bookId: targetId,
        bookmarks: detail.bookmarks,
      });
      if (activeBookIdRef.current === targetId) {
        setDetail((prev) =>
          prev?.id === targetId
            ? { ...prev, bookmarks: prev.bookmarks.filter((bm) => bm.id !== bookmarkId) }
            : prev
        );
        if (editingBookmarkId === bookmarkId) {
          setEditingBookmarkId(null);
        }
      }
    } catch (err) {
      if (activeBookIdRef.current === targetId) {
        setBookmarkError(err instanceof ApiError ? err.message : 'Failed to delete bookmark');
      }
    } finally {
      if (activeBookIdRef.current === targetId) {
        setDeletingBookmarkId(null);
      }
    }
  };

  const handleJumpToDetailBookmark = (bm: Bookmark) => {
    if (!detail) return;
    if (isViewingLoadedVersion) {
      void jumpToBookmark(bm, true);
      return;
    }
    const targetVersionId = selectedVersionId ?? detail.activeVersionId ?? undefined;
    const matchingTrack = bm.trackId ? detail.tracks.find((t) => t.id === bm.trackId) : undefined;
    if (matchingTrack) {
      void playBook(detail.id, {
        trackId: matchingTrack.id,
        positionSec: bm.positionSec,
        autoplay: true,
        versionId: targetVersionId,
      });
      return;
    }
    const resolved = resolveBookPosition(detail.tracks, bm.timeSec, detail.durationSec);
    if (resolved) {
      void playBook(detail.id, {
        trackId: resolved.trackId,
        positionSec: resolved.trackPositionSec,
        autoplay: true,
        versionId: targetVersionId,
      });
    }
  };

  return {
    bookmarksOpen,
    setBookmarksOpen,
    newBookmarkTitle,
    setNewBookmarkTitle,
    creatingBookmark,
    editingBookmarkId,
    setEditingBookmarkId,
    editingBookmarkTitle,
    setEditingBookmarkTitle,
    savingBookmarkId,
    deletingBookmarkId,
    bookmarkError,
    setBookmarkError,
    resetBookmarksUi,
    handleCreateDetailBookmark,
    handleSaveDetailBookmark,
    handleDeleteDetailBookmark,
    handleJumpToDetailBookmark,
  };
}
