import { beforeEach, describe, expect, it } from 'bun:test';
import {
  appendLocalPlaybackHistory,
  clearLocalPlaybackHistory,
  mergePlaybackHistory,
  readLocalPlaybackHistory,
} from '../src/lib/playback-history';

const storage = new Map<string, string>();
const mockLocalStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storage.set(key, value);
  },
  removeItem: (key: string) => {
    storage.delete(key);
  },
  clear: () => {
    storage.clear();
  },
  key: (index: number) => Array.from(storage.keys())[index] ?? null,
  get length() {
    return storage.size;
  },
};

Object.defineProperty(globalThis, 'localStorage', {
  value: mockLocalStorage,
  configurable: true,
});

describe('playback-history local store', () => {
  beforeEach(() => {
    storage.clear();
  });

  it('records play and pause flips within the 3s/10s window without deduplicating them', () => {
    const first = appendLocalPlaybackHistory('book-1', {
      trackId: 'track-1',
      positionSec: 120,
      chapterTitle: 'Chapter 1',
      reason: 'resume',
      createdAt: '2026-01-01T10:00:00.000Z',
    });
    expect(first.deduplicated).toBe(false);

    const paused = appendLocalPlaybackHistory('book-1', {
      trackId: 'track-1',
      positionSec: 121.5,
      chapterTitle: 'Chapter 1',
      reason: 'pause',
      createdAt: '2026-01-01T10:00:02.000Z',
    });
    expect(paused.deduplicated).toBe(false);

    const resumed = appendLocalPlaybackHistory('book-1', {
      trackId: 'track-1',
      positionSec: 121.5,
      chapterTitle: 'Chapter 1',
      reason: 'resume',
      createdAt: '2026-01-01T10:00:04.000Z',
    });
    expect(resumed.deduplicated).toBe(false);

    // Same-reason duplicate within 3s/10s still deduplicates
    const duplicateResume = appendLocalPlaybackHistory('book-1', {
      trackId: 'track-1',
      positionSec: 122,
      chapterTitle: 'Chapter 1',
      reason: 'resume',
      createdAt: '2026-01-01T10:00:05.000Z',
    });
    expect(duplicateResume.deduplicated).toBe(true);

    const stored = readLocalPlaybackHistory('book-1');
    expect(stored.map((e) => e.reason)).toEqual(['resume', 'pause', 'resume']);

    clearLocalPlaybackHistory('book-1');
    expect(readLocalPlaybackHistory('book-1')).toEqual([]);
  });

  it('preserves distinct play and pause entries in the same 5s bucket when merging', () => {
    const server = [
      {
        id: 'srv-play',
        bookId: 'book-1',
        trackId: 'track-1',
        positionSec: 100,
        chapterTitle: 'Ch 1',
        reason: 'resume' as const,
        createdAt: '2026-01-01T10:00:01.000Z',
      },
    ];
    const local = [
      {
        id: 'loc-play-dup',
        bookId: 'book-1',
        trackId: 'track-1',
        positionSec: 100,
        chapterTitle: 'Ch 1',
        reason: 'resume' as const,
        createdAt: '2026-01-01T10:00:02.000Z',
      },
      {
        id: 'loc-pause',
        bookId: 'book-1',
        trackId: 'track-1',
        positionSec: 100,
        chapterTitle: 'Ch 1',
        reason: 'pause' as const,
        createdAt: '2026-01-01T10:00:03.000Z',
      },
    ];

    const merged = mergePlaybackHistory(server, local);
    expect(merged.map((e) => e.id)).toEqual(['loc-pause', 'srv-play']);
  });
});
