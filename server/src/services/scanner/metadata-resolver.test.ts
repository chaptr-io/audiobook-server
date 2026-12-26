import { describe, expect, test } from 'bun:test';
import { createDatabase, runMigrations } from '../../db';
import { books, chapters, libraries, libraryFolders, tracks } from '../../db/schema';
import type { ProbedChapter, ProbeResult } from '../../lib/ffprobe';
import { resolveEffectiveChaptersForBook } from './metadata-resolver';
import type { BookGroup, PreparedTrack } from './walk-and-group';

function makeProbeResult(durationSec: number, probedChapters: ProbedChapter[]): ProbeResult {
  return {
    durationSec,
    codec: 'opus',
    bitrate: 48000,
    title: 'Test Book',
    subtitle: null,
    album: null,
    artist: null,
    albumArtist: null,
    narrator: null,
    series: null,
    seriesIndex: null,
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    trackNumber: null,
    discNumber: null,
    hasEmbeddedCover: false,
    chapters: probedChapters,
    rawTags: {},
  };
}

function makeBookGroup(filename = 'book.m4b'): BookGroup {
  return {
    folderId: 'folder-1',
    folderFullPath: '/audiobooks',
    bookRelPath: 'Author/Series/Book 1',
    isSingleFile: true,
    coverSearchDirs: [],
    files: [
      {
        folderId: 'folder-1',
        folderFullPath: '/audiobooks',
        absPath: `/audiobooks/Author/Series/Book 1/${filename}`,
        relPath: `Author/Series/Book 1/${filename}`,
        dirRelPath: 'Author/Series/Book 1',
        filename,
        ext: '.m4b',
        sizeBytes: 1000,
        mtimeMs: 1000,
      },
    ],
    imagesByDir: new Map(),
  };
}

function makePrep(filename = 'book.m4b', probe: ProbeResult | null = null): PreparedTrack {
  return {
    existingTrack: null,
    wasMoved: false,
    wasSkipped: probe === null,
    file: {
      folderId: 'folder-1',
      folderFullPath: '/audiobooks',
      absPath: `/audiobooks/Author/Series/Book 1/${filename}`,
      relPath: `Author/Series/Book 1/${filename}`,
      dirRelPath: 'Author/Series/Book 1',
      filename,
      ext: '.m4b',
      sizeBytes: 1000,
      mtimeMs: 1000,
    },
    fingerprint: 'fp-1',
    probe,
  };
}

function seedBookWithTrack(conn: ReturnType<typeof createDatabase>, durationSec: number) {
  runMigrations(conn.db);
  const now = new Date().toISOString();
  conn.db
    .insert(libraries)
    .values({ id: 'lib-1', name: 'SciFi', createdAt: now, updatedAt: now })
    .run();
  conn.db
    .insert(libraryFolders)
    .values({ id: 'folder-1', libraryId: 'lib-1', fullPath: '/audiobooks', createdAt: now })
    .run();
  conn.db
    .insert(books)
    .values({
      id: 'book-1',
      libraryId: 'lib-1',
      folderId: 'folder-1',
      relativePath: 'Author/Series/Book 1',
      title: 'Book 1',
      durationSec,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  conn.db
    .insert(tracks)
    .values({
      id: 'track-1',
      bookId: 'book-1',
      folderId: 'folder-1',
      relativePath: 'Author/Series/Book 1/book.m4b',
      filename: 'book.m4b',
      title: 'Book 1',
      trackIndex: 0,
      durationSec,
      sizeBytes: 1000,
      mtimeMs: 1000,
      fingerprint: 'fp-1',
      mimeType: 'audio/mp4',
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

describe('resolveEffectiveChaptersForBook', () => {
  test('prefers clean embedded chapters when sidecar chapters wildly exceed book duration', async () => {
    const conn = createDatabase(':memory:');
    try {
      seedBookWithTrack(conn, 1000);
      conn.db
        .insert(chapters)
        .values([
          {
            id: 'c1',
            bookId: 'book-1',
            trackId: 'track-1',
            chapterIndex: 1,
            title: 'Stale Clamped',
            startSec: 1000,
            endSec: 1000,
          },
        ])
        .run();

      const embeddedChapters: ProbedChapter[] = [
        { index: 0, title: 'Opening', startSec: 0, endSec: 500 },
        { index: 1, title: 'Finale', startSec: 500, endSec: 1000 },
      ];

      const res = await resolveEffectiveChaptersForBook({
        db: conn.db,
        group: makeBookGroup(),
        trackPayloads: [{ id: 'track-1', durationSec: 1000, prep: makePrep('book.m4b', null) }],
        probeTrack: async () => makeProbeResult(1000, embeddedChapters),
        preloadedSidecar: {
          skippedUnchanged: false,
          sidecar: {
            chapters: [
              { title: 'Book 1 Ch 1', startSec: 0, endSec: 1000 },
              { title: 'Book 2 Ch 1', startSec: 1000, endSec: 2500 },
              { title: 'Book 3 Ch 1', startSec: 2500, endSec: 4000 },
            ],
          },
        },
      });

      expect(res.chaptersToWriteByTrackId.get('track-1')).toEqual(embeddedChapters);
      expect(res.chaptersChangedFromSidecar).toBe(true);
    } finally {
      conn.close();
    }
  });

  test('respects explicitly empty sidecar chapters array', async () => {
    const conn = createDatabase(':memory:');
    try {
      seedBookWithTrack(conn, 1000);
      const res = await resolveEffectiveChaptersForBook({
        db: conn.db,
        group: makeBookGroup(),
        trackPayloads: [
          {
            id: 'track-1',
            durationSec: 1000,
            prep: makePrep(
              'book.m4b',
              makeProbeResult(1000, [{ index: 0, title: 'Embedded', startSec: 0, endSec: 1000 }])
            ),
          },
        ],
        probeTrack: async () => makeProbeResult(1000, []),
        preloadedSidecar: {
          skippedUnchanged: false,
          sidecar: { chapters: [] },
        },
      });

      expect(res.chaptersToWriteByTrackId.get('track-1')).toEqual([]);
    } finally {
      conn.close();
    }
  });

  test('falls back to filtered sidecar chapters when embedded chapters are also corrupted', async () => {
    const conn = createDatabase(':memory:');
    try {
      seedBookWithTrack(conn, 1000);
      const corruptedEmbedded: ProbedChapter[] = [
        { index: 0, title: 'Real Ch 1', startSec: 0, endSec: 1000 },
        { index: 1, title: 'Ghost 1', startSec: 1000, endSec: 1000 },
        { index: 2, title: 'Ghost 2', startSec: 1000, endSec: 1000 },
        { index: 3, title: 'Ghost 3', startSec: 1000, endSec: 1000 },
      ];

      const res = await resolveEffectiveChaptersForBook({
        db: conn.db,
        group: makeBookGroup(),
        trackPayloads: [
          {
            id: 'track-1',
            durationSec: 1000,
            prep: makePrep('book.m4b', makeProbeResult(1000, corruptedEmbedded)),
          },
        ],
        probeTrack: async () => makeProbeResult(1000, corruptedEmbedded),
        preloadedSidecar: {
          skippedUnchanged: false,
          sidecar: {
            chapters: [
              { title: 'Ch 1', startSec: 0, endSec: 500 },
              { title: 'Ch 2', startSec: 500, endSec: 1000 },
              { title: 'Book 2 Ch 1', startSec: 1200, endSec: 2500 },
              { title: 'Book 3 Ch 1', startSec: 2500, endSec: 4000 },
            ],
          },
        },
      });

      expect(res.chaptersToWriteByTrackId.get('track-1')).toEqual([
        { index: 1, title: 'Ch 1', startSec: 0, endSec: 500 },
        { index: 2, title: 'Ch 2', startSec: 500, endSec: 1000 },
      ]);
    } finally {
      conn.close();
    }
  });
});
