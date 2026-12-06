export interface BookmarkReturnPosition {
  bookId: string;
  trackIndex: number;
  trackId: string | null;
  positionSec: number;
  overallTimeSec: number;
  bookmarkTitle?: string | null;
}

/**
 * Captures the user's pre-jump playback position before jumping to a bookmark.
 * If the user is already peeking at a bookmark in the same book, preserves the
 * original return position so jumping between multiple bookmarks never loses
 * their real place in the book.
 */
export function captureBookmarkReturnPosition(
  existing: BookmarkReturnPosition | null,
  current: {
    bookId: string;
    trackIndex: number;
    trackId: string | null;
    positionSec: number;
    overallTimeSec: number;
  },
  bookmarkTitle?: string | null
): BookmarkReturnPosition {
  if (existing && existing.bookId === current.bookId) {
    return {
      ...existing,
      bookmarkTitle: bookmarkTitle ?? existing.bookmarkTitle ?? null,
    };
  }
  return {
    bookId: current.bookId,
    trackIndex: Math.max(0, current.trackIndex),
    trackId: current.trackId,
    positionSec: Math.max(0, current.positionSec),
    overallTimeSec: Math.max(0, current.overallTimeSec),
    bookmarkTitle: bookmarkTitle ?? null,
  };
}

/**
 * Returns true when progress persistence/syncing should be paused because the
 * user is temporarily listening to a bookmark in the given book.
 */
export function isProgressSyncPausedForBookmark(
  returnPos: BookmarkReturnPosition | null,
  bookId: string | null | undefined
): boolean {
  return Boolean(returnPos && bookId && returnPos.bookId === bookId);
}
