import { describe, expect, it } from 'bun:test';
import {
  AUDIO_HANDLE_RELEASE_DELAY_MS,
  releasePlayerIfTargetingBooks,
} from '../src/context/player/release-audio-handle';

describe('releasePlayerIfTargetingBooks', () => {
  it('returns false and does not close player when no book is loaded', async () => {
    let closed = false;
    const released = await releasePlayerIfTargetingBooks(
      {
        book: null,
        closePlayer: () => {
          closed = true;
        },
      },
      ['book-1'],
      0
    );
    expect(released).toBe(false);
    expect(closed).toBe(false);
  });

  it('returns false and does not close player when active book is not targeted', async () => {
    let closed = false;
    const released = await releasePlayerIfTargetingBooks(
      {
        book: { id: 'book-2' },
        closePlayer: () => {
          closed = true;
        },
      },
      ['book-1', 'book-3'],
      0
    );
    expect(released).toBe(false);
    expect(closed).toBe(false);
  });

  it('closes player and waits when active book is targeted', async () => {
    let closed = false;
    const start = Date.now();
    const released = await releasePlayerIfTargetingBooks(
      {
        book: { id: 'book-2' },
        closePlayer: () => {
          closed = true;
        },
      },
      new Set(['book-1', 'book-2']),
      20
    );
    const elapsed = Date.now() - start;
    expect(released).toBe(true);
    expect(closed).toBe(true);
    expect(elapsed).toBeGreaterThanOrEqual(15);
    expect(AUDIO_HANDLE_RELEASE_DELAY_MS).toBe(150);
  });
});
