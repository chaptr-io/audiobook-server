import { describe, expect, test } from 'bun:test';
import {
  captureBookmarkReturnPosition,
  isProgressSyncPausedForBookmark,
} from '../src/lib/bookmark-return';

describe('bookmark-return', () => {
  test('captures initial position when jumping to a bookmark', () => {
    const pos = captureBookmarkReturnPosition(
      null,
      {
        bookId: 'book-1',
        trackIndex: 2,
        trackId: 'track-3',
        positionSec: 125.5,
        overallTimeSec: 3725.5,
      },
      'Great quote'
    );

    expect(pos).toEqual({
      bookId: 'book-1',
      trackIndex: 2,
      trackId: 'track-3',
      positionSec: 125.5,
      overallTimeSec: 3725.5,
      bookmarkTitle: 'Great quote',
    });
  });

  test('preserves original return position when jumping between multiple bookmarks in the same book', () => {
    const first = captureBookmarkReturnPosition(
      null,
      {
        bookId: 'book-1',
        trackIndex: 2,
        trackId: 'track-3',
        positionSec: 125.5,
        overallTimeSec: 3725.5,
      },
      'Bookmark A'
    );

    const second = captureBookmarkReturnPosition(
      first,
      {
        bookId: 'book-1',
        trackIndex: 0,
        trackId: 'track-1',
        positionSec: 30,
        overallTimeSec: 30,
      },
      'Bookmark B'
    );

    expect(second.trackIndex).toBe(2);
    expect(second.positionSec).toBe(125.5);
    expect(second.overallTimeSec).toBe(3725.5);
    expect(second.bookmarkTitle).toBe('Bookmark B');
  });

  test('replaces return position when jumping to a bookmark in a different book', () => {
    const first = captureBookmarkReturnPosition(
      null,
      {
        bookId: 'book-1',
        trackIndex: 2,
        trackId: 'track-3',
        positionSec: 125.5,
        overallTimeSec: 3725.5,
      },
      'Bookmark A'
    );

    const other = captureBookmarkReturnPosition(
      first,
      {
        bookId: 'book-2',
        trackIndex: 1,
        trackId: 'b2-t2',
        positionSec: 45,
        overallTimeSec: 645,
      },
      'Book 2 Note'
    );

    expect(other.bookId).toBe('book-2');
    expect(other.overallTimeSec).toBe(645);
  });

  test('pauses progress sync only for the matching book', () => {
    const pos = captureBookmarkReturnPosition(null, {
      bookId: 'book-1',
      trackIndex: 0,
      trackId: 't1',
      positionSec: 50,
      overallTimeSec: 50,
    });

    expect(isProgressSyncPausedForBookmark(pos, 'book-1')).toBe(true);
    expect(isProgressSyncPausedForBookmark(pos, 'book-2')).toBe(false);
    expect(isProgressSyncPausedForBookmark(null, 'book-1')).toBe(false);
  });
});
