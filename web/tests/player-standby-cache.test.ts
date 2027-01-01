import { describe, expect, test } from 'bun:test';
import {
  clearCachedPlayerStandby,
  PLAYER_STANDBY_CACHE_KEY,
  readCachedPlayerStandby,
  writeCachedPlayerStandby,
} from '../src/lib/player-standby-cache';
import type { BookDetail } from '../src/types/api';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

function makeBookDetail(overrides: Partial<BookDetail> = {}): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Sample Audiobook',
    subtitle: null,
    author: 'Author Name',
    authors: [],
    series: null,
    seriesIndex: null,
    seriesList: [],
    narrator: null,
    narrators: [],
    description: 'Long book description that should not bloat localStorage.',
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    isbn: null,
    asin: null,
    language: null,
    publisher: null,
    explicit: false,
    abridged: false,
    hasCover: true,
    coverUrl: '/api/books/book-1/cover',
    durationSec: 3600,
    sizeBytes: 1024,
    chapterCount: 0,
    isSingleFile: false,
    isOrganized: null,
    organizedAt: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    folderId: null,
    folderFullPath: '/audiobooks',
    relativePath: 'Author/Sample',
    fullPath: '/audiobooks/Author/Sample',
    pathKind: 'folder',
    tracks: [
      {
        id: 't-1',
        bookId: 'book-1',
        trackIndex: 0,
        discNumber: null,
        trackNumber: 1,
        title: 'Part 1',
        filename: '01.mp3',
        relativePath: 'Author/Sample/01.mp3',
        fullPath: '/audiobooks/Author/Sample/01.mp3',
        durationSec: 1800,
        sizeBytes: 512,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 128000,
        sampleRate: 44100,
        channels: 2,
        fingerprint: 'fp-t-1',
        streamUrl: '/api/books/book-1/tracks/t-1/stream',
        downloadUrl: '/api/books/book-1/tracks/t-1/download',
      },
      {
        id: 't-2',
        bookId: 'book-1',
        trackIndex: 1,
        discNumber: null,
        trackNumber: 2,
        title: 'Part 2',
        filename: '02.mp3',
        relativePath: 'Author/Sample/02.mp3',
        fullPath: '/audiobooks/Author/Sample/02.mp3',
        durationSec: 1800,
        sizeBytes: 512,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 128000,
        sampleRate: 44100,
        channels: 2,
        fingerprint: 'fp-t-2',
        streamUrl: '/api/books/book-1/tracks/t-2/stream',
        downloadUrl: '/api/books/book-1/tracks/t-2/download',
      },
    ],
    chapters: [],
    bookmarks: [],
    ebooks: [],
    progress: null,
    ...overrides,
  };
}

describe('player-standby-cache', () => {
  test('round-trips standby state and strips book description', () => {
    const storage = createMemoryStorage();
    const book = makeBookDetail();

    writeCachedPlayerStandby(
      {
        book,
        trackIndex: 1,
        currentTime: 245.5,
        duration: 1800,
      },
      storage
    );

    const loaded = readCachedPlayerStandby(storage);
    expect(loaded).not.toBeNull();
    expect(loaded!.book.id).toBe('book-1');
    expect(loaded!.book.description).toBeNull();
    expect(loaded!.trackIndex).toBe(1);
    expect(loaded!.currentTime).toBe(245.5);
    expect(loaded!.duration).toBe(1800);
    expect(loaded!.savedAt).toBeGreaterThan(0);

    clearCachedPlayerStandby(storage);
    expect(readCachedPlayerStandby(storage)).toBeNull();
  });

  test('clamps out-of-range trackIndex and negative currentTime with track duration fallback', () => {
    const storage = createMemoryStorage();
    const book = makeBookDetail();

    storage.setItem(
      PLAYER_STANDBY_CACHE_KEY,
      JSON.stringify({
        book,
        trackIndex: 99,
        currentTime: -12,
        duration: -5,
        savedAt: 123,
      })
    );

    const loaded = readCachedPlayerStandby(storage);
    expect(loaded).not.toBeNull();
    expect(loaded!.trackIndex).toBe(1);
    expect(loaded!.currentTime).toBe(0);
    expect(loaded!.duration).toBe(1800);
  });

  test('rejects malformed JSON, empty tracks, or missing chapters/bookmarks arrays', () => {
    const storage = createMemoryStorage();
    const book = makeBookDetail();

    storage.setItem(PLAYER_STANDBY_CACHE_KEY, '{bad json');
    expect(readCachedPlayerStandby(storage)).toBeNull();

    storage.setItem(
      PLAYER_STANDBY_CACHE_KEY,
      JSON.stringify({
        book: makeBookDetail({ tracks: [] }),
        trackIndex: 0,
        currentTime: 0,
        duration: 0,
      })
    );
    expect(readCachedPlayerStandby(storage)).toBeNull();

    const missingBookmarks = { ...book } as Record<string, unknown>;
    delete missingBookmarks.bookmarks;
    storage.setItem(
      PLAYER_STANDBY_CACHE_KEY,
      JSON.stringify({ book: missingBookmarks, trackIndex: 0, currentTime: 0, duration: 0 })
    );
    expect(readCachedPlayerStandby(storage)).toBeNull();

    // writeCachedPlayerStandby ignores books without tracks
    clearCachedPlayerStandby(storage);
    writeCachedPlayerStandby(
      { book: makeBookDetail({ tracks: [] }), trackIndex: 0, currentTime: 0, duration: 0 },
      storage
    );
    expect(storage.getItem(PLAYER_STANDBY_CACHE_KEY)).toBeNull();
  });
});
