import { describe, expect, it } from 'bun:test';
import { mergeActiveBookMetadata } from '../src/lib/player-metadata';
import type { BookDetail, BookSummary } from '../src/types/api';

function makeBookDetail(overrides: Partial<BookDetail> = {}): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Original Title',
    subtitle: null,
    author: 'Original Author',
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [{ id: 'a1', name: 'Original Author' }],
    narrators: [],
    seriesList: [],
    publisher: null,
    description: 'Old description',
    publishedYear: 2020,
    publishedDate: null,
    genres: ['Sci-Fi'],
    tags: [],
    language: 'en',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 1024,
    chapterCount: 0,
    isSingleFile: true,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: true,
    coverUrl: '/api/books/book-1/cover?v=oldhash111',
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    progress: {
      bookId: 'book-1',
      trackId: 'track-1',
      positionSec: 123.4,
      isFinished: false,
      finishedAt: null,
      clientUpdatedAt: '2026-01-01T00:01:00Z',
      serverUpdatedAt: '2026-01-01T00:01:00Z',
    },
    folderId: 'folder-1',
    folderFullPath: '/audiobooks',
    relativePath: 'Author/Book',
    fullPath: '/audiobooks/Author/Book',
    pathKind: 'folder',
    tracks: [
      {
        id: 'track-1',
        bookId: 'book-1',
        trackIndex: 0,
        discNumber: null,
        trackNumber: 1,
        title: 'Part 1',
        filename: '01.mp3',
        relativePath: 'Author/Book/01.mp3',
        fullPath: '/audiobooks/Author/Book/01.mp3',
        durationSec: 3600,
        sizeBytes: 1024,
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        bitrate: 128000,
        sampleRate: 44100,
        channels: 2,
        fingerprint: 'fp-track-1',
        streamUrl: '/api/tracks/track-1/stream',
        downloadUrl: '/api/tracks/track-1/download',
      },
    ],
    chapters: [
      {
        id: 'ch-1',
        bookId: 'book-1',
        trackId: 'track-1',
        chapterIndex: 0,
        title: 'Ch 1',
        startSec: 0,
        endSec: 3600,
      },
    ],
    bookmarks: [
      {
        id: 'bm-1',
        bookId: 'book-1',
        trackId: 'track-1',
        positionSec: 50,
        timeSec: 50,
        title: 'Note',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    ebooks: [],
    ...overrides,
  };
}

describe('mergeActiveBookMetadata', () => {
  it('updates coverUrl and metadata fields and flags coverChanged when cover hash changes', () => {
    const prev = makeBookDetail();
    const updated: Partial<BookSummary> = {
      id: 'book-1',
      title: 'Matched Title',
      author: 'Matched Author',
      coverUrl: '/api/books/book-1/cover?v=newhash999',
      hasCover: true,
      isMatched: true,
    };

    const result = mergeActiveBookMetadata(prev, updated);

    expect(result.changed).toBe(true);
    expect(result.coverChanged).toBe(true);
    expect(result.nextBook.title).toBe('Matched Title');
    expect(result.nextBook.author).toBe('Matched Author');
    expect(result.nextBook.coverUrl).toBe('/api/books/book-1/cover?v=newhash999');
    expect(result.nextBook.isMatched).toBe(true);
  });

  it('preserves live progress, tracks, chapters, and bookmarks when merging', () => {
    const prev = makeBookDetail();
    const incoming = makeBookDetail({
      coverUrl: '/api/books/book-1/cover?v=newhash999',
      progress: null,
      tracks: [],
      chapters: [],
      bookmarks: [],
    });

    const result = mergeActiveBookMetadata(prev, incoming);

    expect(result.changed).toBe(true);
    expect(result.coverChanged).toBe(true);
    expect(result.nextBook.progress).toBe(prev.progress);
    expect(result.nextBook.tracks).toBe(prev.tracks);
    expect(result.nextBook.chapters).toBe(prev.chapters);
    expect(result.nextBook.bookmarks).toBe(prev.bookmarks);
  });

  it('returns the original reference when no metadata fields changed', () => {
    const prev = makeBookDetail();
    const result = mergeActiveBookMetadata(prev, {
      id: 'book-1',
      title: 'Original Title',
      coverUrl: '/api/books/book-1/cover?v=oldhash111',
      genres: ['Sci-Fi'],
    });

    expect(result.changed).toBe(false);
    expect(result.coverChanged).toBe(false);
    expect(result.nextBook).toBe(prev);
  });

  it('ignores updates for a different book ID', () => {
    const prev = makeBookDetail();
    const result = mergeActiveBookMetadata(prev, {
      id: 'book-2',
      title: 'Other Book',
      coverUrl: '/api/books/book-2/cover?v=abc',
    });

    expect(result.changed).toBe(false);
    expect(result.coverChanged).toBe(false);
    expect(result.nextBook).toBe(prev);
  });

  it('merges updated chapters when includeChapters is true', () => {
    const prev = makeBookDetail();
    const shiftedChapters = prev.chapters.map((ch) => ({
      ...ch,
      startSec: ch.startSec + 5,
      endSec: ch.endSec + 5,
    }));

    const result = mergeActiveBookMetadata(
      prev,
      { id: 'book-1', chapters: shiftedChapters },
      { includeChapters: true }
    );

    expect(result.changed).toBe(true);
    expect(result.coverChanged).toBe(false);
    expect(result.nextBook.chapters).toEqual(shiftedChapters);
    expect(result.nextBook.progress).toBe(prev.progress);
    expect(result.nextBook.tracks).toBe(prev.tracks);
    expect(result.nextBook.bookmarks).toBe(prev.bookmarks);
  });

  it('returns the original reference when includeChapters is true but chapters are unchanged', () => {
    const prev = makeBookDetail();
    const clonedChapters = prev.chapters.map((ch) => ({ ...ch }));

    const result = mergeActiveBookMetadata(
      prev,
      { id: 'book-1', chapters: clonedChapters },
      { includeChapters: true }
    );

    expect(result.changed).toBe(false);
    expect(result.coverChanged).toBe(false);
    expect(result.nextBook).toBe(prev);
  });

  it('ignores cross-version audio structure changes from BookSummary and BookDetail so offline playback is not disturbed', () => {
    const prev = makeBookDetail({
      isSingleFile: false,
      durationSec: 46496.55,
      sizeBytes: 397011395,
      activeVersionId: 'ver-mp3',
      tracks: [
        {
          id: 'mp3-1',
          bookId: 'book-1',
          trackIndex: 0,
          discNumber: null,
          trackNumber: 1,
          title: 'Part 1',
          filename: '01.mp3',
          relativePath: 'Author/Book/01.mp3',
          fullPath: '/audiobooks/Author/Book/01.mp3',
          durationSec: 653.58,
          sizeBytes: 5710188,
          mimeType: 'audio/mpeg',
          codec: 'mp3',
          bitrate: 128000,
          sampleRate: 44100,
          channels: 2,
          fingerprint: 'fp-mp3-1',
          streamUrl: '/api/books/book-1/stream/mp3-1',
          downloadUrl: '/api/books/book-1/download/mp3-1',
        },
        {
          id: 'mp3-2',
          bookId: 'book-1',
          trackIndex: 1,
          discNumber: null,
          trackNumber: 2,
          title: 'Part 2',
          filename: '02.mp3',
          relativePath: 'Author/Book/02.mp3',
          fullPath: '/audiobooks/Author/Book/02.mp3',
          durationSec: 1214.56,
          sizeBytes: 10198025,
          mimeType: 'audio/mpeg',
          codec: 'mp3',
          bitrate: 128000,
          sampleRate: 44100,
          channels: 2,
          fingerprint: 'fp-mp3-2',
          streamUrl: '/api/books/book-1/stream/mp3-2',
          downloadUrl: '/api/books/book-1/download/mp3-2',
        },
      ],
      chapters: [
        {
          id: 'ch-mp3-1',
          bookId: 'book-1',
          trackId: 'mp3-1',
          chapterIndex: 0,
          title: 'Opening Credits',
          startSec: 0,
          endSec: 653.58,
        },
      ],
    });

    // Library refresh returns a BookSummary for the newly converted M4B (no tracks array)
    const summaryResult = mergeActiveBookMetadata(prev, {
      id: 'book-1',
      title: prev.title,
      durationSec: 46493.25,
      sizeBytes: 351134355,
      isSingleFile: true,
    });
    expect(summaryResult.changed).toBe(false);
    expect(summaryResult.nextBook).toBe(prev);

    // Full BookDetail refresh for the converted M4B with includeChapters: true
    const detailResult = mergeActiveBookMetadata(
      prev,
      {
        id: 'book-1',
        title: 'Updated Title',
        durationSec: 46493.25,
        sizeBytes: 351134355,
        isSingleFile: true,
        activeVersionId: 'ver-m4b',
        tracks: [
          {
            id: 'm4b-1',
            bookId: 'book-1',
            trackIndex: 0,
            discNumber: null,
            trackNumber: 1,
            title: 'Death World',
            filename: 'Death World.m4b',
            relativePath: 'Author/Book/Death World.m4b',
            fullPath: '/audiobooks/Author/Book/Death World.m4b',
            durationSec: 46493.25,
            sizeBytes: 351134355,
            mimeType: 'audio/mp4',
            codec: 'aac',
            bitrate: 128000,
            sampleRate: 44100,
            channels: 2,
            fingerprint: 'fp-m4b-1',
            streamUrl: '/api/books/book-1/stream/m4b-1',
            downloadUrl: '/api/books/book-1/download/m4b-1',
          },
        ],
        chapters: [
          {
            id: 'ch-m4b-1',
            bookId: 'book-1',
            trackId: 'm4b-1',
            chapterIndex: 0,
            title: 'Opening Credits',
            startSec: 0,
            endSec: 663,
          },
        ],
      },
      { includeChapters: true }
    );
    expect(detailResult.changed).toBe(true);
    expect(detailResult.nextBook.title).toBe('Updated Title');
    expect(detailResult.nextBook.tracks).toBe(prev.tracks);
    expect(detailResult.nextBook.chapters).toBe(prev.chapters);
    expect(detailResult.nextBook.durationSec).toBe(prev.durationSec);
    expect(detailResult.nextBook.sizeBytes).toBe(prev.sizeBytes);
    expect(detailResult.nextBook.isSingleFile).toBe(false);
    expect(detailResult.nextBook.activeVersionId).toBe('ver-mp3');
  });
});
