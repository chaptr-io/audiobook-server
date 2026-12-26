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

  test('ignores chapterIndex origin differences (0-based or book-wide 1-based) when chapter content matches', async () => {
    const conn = createDatabase(':memory:');
    try {
      seedBookWithTrack(conn, 1000);
      conn.db
        .insert(chapters)
        .values([
          {
            id: 'ch-0',
            bookId: 'book-1',
            trackId: 'track-1',
            chapterIndex: 0,
            title: 'Ch 1',
            startSec: 0,
            endSec: 500,
          },
          {
            id: 'ch-1',
            bookId: 'book-1',
            trackId: 'track-1',
            chapterIndex: 1,
            title: 'Ch 2',
            startSec: 500,
            endSec: 1000,
          },
        ])
        .run();

      const resZeroBased = await resolveEffectiveChaptersForBook({
        db: conn.db,
        group: makeBookGroup(),
        trackPayloads: [
          {
            id: 'track-1',
            durationSec: 1000,
            prep: makePrep('book.m4b', null),
          },
        ],
        probeTrack: async () => makeProbeResult(1000, []),
        preloadedSidecar: {
          skippedUnchanged: false,
          sidecar: {
            chapters: [
              { title: 'Ch 1', startSec: 0, endSec: 500 },
              { title: 'Ch 2', startSec: 500, endSec: 1000 },
            ],
          },
        },
      });
      expect(resZeroBased.chaptersChangedFromSidecar).toBe(false);
      expect(resZeroBased.chaptersToWriteByTrackId.size).toBe(0);

      // Multi-track: track-2 has book-wide chapterIndex 3, 4 vs track-local 1, 2
      conn.db
        .insert(tracks)
        .values({
          id: 'track-2',
          bookId: 'book-1',
          trackIndex: 1,
          filename: 'part2.m4b',
          relativePath: 'Author/Series/Book 1/part2.m4b',
          durationSec: 1000,
          sizeBytes: 1000,
          mtimeMs: 1000,
          fingerprint: 'fp-2',
          mimeType: 'audio/mp4',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        })
        .run();
      conn.db
        .insert(chapters)
        .values([
          {
            id: 'ch-3',
            bookId: 'book-1',
            trackId: 'track-2',
            chapterIndex: 3,
            title: 'Ch 3',
            startSec: 0,
            endSec: 500,
          },
          {
            id: 'ch-4',
            bookId: 'book-1',
            trackId: 'track-2',
            chapterIndex: 4,
            title: 'Ch 4',
            startSec: 500,
            endSec: 1000,
          },
        ])
        .run();

      const resBookWide = await resolveEffectiveChaptersForBook({
        db: conn.db,
        group: makeBookGroup(),
        trackPayloads: [
          { id: 'track-1', durationSec: 1000, prep: makePrep('book.m4b', null) },
          { id: 'track-2', durationSec: 1000, prep: makePrep('part2.m4b', null) },
        ],
        probeTrack: async () => makeProbeResult(1000, []),
        preloadedSidecar: {
          skippedUnchanged: false,
          sidecar: {
            chapters: [
              { title: 'Ch 1', startSec: 0, endSec: 500 },
              { title: 'Ch 2', startSec: 500, endSec: 1000 },
              { title: 'Ch 3', startSec: 1000, endSec: 1500 },
              { title: 'Ch 4', startSec: 1500, endSec: 2000 },
            ],
          },
        },
      });
      expect(resBookWide.chaptersChangedFromSidecar).toBe(false);
      expect(resBookWide.chaptersToWriteByTrackId.size).toBe(0);
    } finally {
      conn.close();
    }
  });

  test('resolves case-variant Metadata.json chapters via sidecarPathByLower', async () => {
    const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join, resolve } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'meta-resolver-case-'));
    const conn = createDatabase(':memory:');
    try {
      seedBookWithTrack(conn, 1000);
      const bookDir = join(dir, 'Author/Series/Book 1');
      mkdirSync(bookDir, { recursive: true });
      const actualSidecar = join(bookDir, 'Metadata.json');
      writeFileSync(
        actualSidecar,
        JSON.stringify({
          chapters: [{ title: 'Case Variant Ch 1', startSec: 0, endSec: 1000 }],
        }),
        'utf8'
      );

      const group = makeBookGroup();
      group.folderFullPath = dir;
      group.sidecarPathByLower = new Map([
        [resolve(bookDir, 'metadata.json').toLowerCase(), actualSidecar],
      ]);

      const res = await resolveEffectiveChaptersForBook({
        db: conn.db,
        group,
        trackPayloads: [
          {
            id: 'track-1',
            durationSec: 1000,
            prep: makePrep('book.m4b', null),
          },
        ],
        probeTrack: async () => makeProbeResult(1000, []),
      });
      expect(res.chaptersChangedFromSidecar).toBe(true);
      expect(res.chaptersToWriteByTrackId.get('track-1')).toEqual([
        { index: 1, title: 'Case Variant Ch 1', startSec: 0, endSec: 1000 },
      ]);
    } finally {
      conn.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
