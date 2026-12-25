import { beforeEach, describe, expect, it } from 'bun:test';
import {
  appendLocalPlaybackHistory,
  clearAllLocalPlaybackHistory,
  clearLocalPlaybackHistory,
  MAX_LOCAL_HISTORY_BOOKS,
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

  it('enforces a 75-book LRU cap and promotes recently written books', () => {
    // Seed a legacy unindexed key as well to verify upgrade pruning
    localStorage.setItem(
      'audiobook_playback_history_v1:legacy-book',
      JSON.stringify([
        {
          id: 'legacy-1',
          bookId: 'legacy-book',
          trackId: 't1',
          positionSec: 10,
          chapterTitle: null,
          reason: 'pause',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ])
    );

    const totalBooks = MAX_LOCAL_HISTORY_BOOKS + 5;
    for (let i = 0; i < totalBooks; i++) {
      appendLocalPlaybackHistory(`book-${i}`, {
        trackId: 'track-1',
        positionSec: i * 10,
        chapterTitle: null,
        reason: 'pause',
        createdAt: `2026-01-01T10:00:${String(i % 60).padStart(2, '0')}.000Z`,
      });
    }

    // Legacy key + oldest 5 books (book-0..book-4) must be evicted; newest 75 survive
    expect(readLocalPlaybackHistory('legacy-book')).toEqual([]);
    for (let i = 0; i < 5; i++) {
      expect(readLocalPlaybackHistory(`book-${i}`)).toEqual([]);
    }
    expect(readLocalPlaybackHistory('book-5')).toHaveLength(1);
    expect(readLocalPlaybackHistory(`book-${totalBooks - 1}`)).toHaveLength(1);

    // Touching book-5 promotes it to MRU so adding a new book evicts book-6 instead
    appendLocalPlaybackHistory('book-5', {
      trackId: 'track-1',
      positionSec: 999,
      chapterTitle: null,
      reason: 'seek',
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    appendLocalPlaybackHistory('book-extra', {
      trackId: 'track-1',
      positionSec: 12,
      chapterTitle: null,
      reason: 'pause',
      createdAt: '2026-01-02T00:01:00.000Z',
    });

    expect(readLocalPlaybackHistory('book-5').length).toBeGreaterThanOrEqual(1);
    expect(readLocalPlaybackHistory('book-6')).toEqual([]);
    expect(readLocalPlaybackHistory('book-extra')).toHaveLength(1);
  });

  it('clearAllLocalPlaybackHistory removes all history entries and index without touching unrelated keys', () => {
    localStorage.setItem('unrelated_key', 'keep-me');
    appendLocalPlaybackHistory('book-a', {
      trackId: 't1',
      positionSec: 50,
      chapterTitle: null,
      reason: 'pause',
    });
    appendLocalPlaybackHistory('book-b', {
      trackId: 't1',
      positionSec: 75,
      chapterTitle: null,
      reason: 'pause',
    });

    clearAllLocalPlaybackHistory();

    expect(readLocalPlaybackHistory('book-a')).toEqual([]);
    expect(readLocalPlaybackHistory('book-b')).toEqual([]);
    expect(localStorage.getItem('audiobook_playback_history_index_v1')).toBeNull();
    expect(localStorage.getItem('unrelated_key')).toBe('keep-me');
  });
});
