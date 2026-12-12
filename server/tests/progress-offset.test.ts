import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import * as schema from '../src/db/schema';
import {
  computeProgressTrackOffsets,
  computeSingleProgressTrackOffset,
} from '../src/lib/progress-offset';

describe('computeProgressTrackOffsets', () => {
  let sqlite: Database;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  const now = '2026-12-11T12:00:00.000Z';

  beforeEach(() => {
    sqlite = new Database(':memory:');
    sqlite.exec('PRAGMA foreign_keys = ON;');
    db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: join(import.meta.dir, '../drizzle') });

    db.insert(schema.libraries)
      .values({
        id: 'lib-1',
        name: 'Test Library',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(schema.libraryFolders)
      .values({
        id: 'folder-1',
        libraryId: 'lib-1',
        fullPath: '/tmp/audiobooks',
        createdAt: now,
      })
      .run();

    db.insert(schema.books)
      .values({
        id: 'book-1',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        relativePath: 'Author/Book',
        title: "Raven's Peace",
        durationSec: 34477,
        isSingleFile: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });

  afterEach(() => {
    sqlite.close();
  });

  it('scopes track offset to the target track version for multi-version single-file books', () => {
    db.insert(schema.bookVersions)
      .values([
        {
          id: 'ver-m4b',
          bookId: 'book-1',
          label: 'M4B',
          format: 'm4b',
          isPrimary: false,
          durationSec: 34477,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'ver-opus',
          bookId: 'book-1',
          label: 'Opus',
          format: 'opus',
          isPrimary: true,
          durationSec: 34477,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    db.insert(schema.tracks)
      .values([
        {
          id: 'track-m4b',
          bookId: 'book-1',
          folderId: 'folder-1',
          versionId: 'ver-m4b',
          relativePath: 'Author/Book/.versions/ver-m4b/book.m4b',
          filename: 'book.m4b',
          trackIndex: 0,
          durationSec: 34477,
          sizeBytes: 500_000_000,
          mtimeMs: 1000,
          fingerprint: 'fp-m4b',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'track-opus',
          bookId: 'book-1',
          folderId: 'folder-1',
          versionId: 'ver-opus',
          relativePath: 'Author/Book/book.opus',
          filename: 'book.opus',
          trackIndex: 0,
          durationSec: 34477,
          sizeBytes: 190_000_000,
          mtimeMs: 2000,
          fingerprint: 'fp-opus',
          mimeType: 'audio/opus',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    expect(computeSingleProgressTrackOffset(db, { bookId: 'book-1', trackId: 'track-m4b' })).toBe(
      0
    );
    expect(computeSingleProgressTrackOffset(db, { bookId: 'book-1', trackId: 'track-opus' })).toBe(
      0
    );
  });

  it('sums only preceding tracks within the same version for multi-version multi-track books', () => {
    db.insert(schema.bookVersions)
      .values([
        {
          id: 'ver-1',
          bookId: 'book-1',
          label: 'MP3',
          format: 'mp3',
          isPrimary: false,
          durationSec: 1500,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'ver-2',
          bookId: 'book-1',
          label: 'Opus',
          format: 'opus',
          isPrimary: true,
          durationSec: 1500,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    db.insert(schema.tracks)
      .values([
        {
          id: 'v1-t0',
          bookId: 'book-1',
          folderId: 'folder-1',
          versionId: 'ver-1',
          relativePath: 'Author/Book/v1/01.mp3',
          filename: '01.mp3',
          trackIndex: 0,
          durationSec: 500,
          sizeBytes: 1000,
          mtimeMs: 1000,
          fingerprint: 'fp-v1-0',
          mimeType: 'audio/mpeg',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'v1-t1',
          bookId: 'book-1',
          folderId: 'folder-1',
          versionId: 'ver-1',
          relativePath: 'Author/Book/v1/02.mp3',
          filename: '02.mp3',
          trackIndex: 1,
          durationSec: 1000,
          sizeBytes: 1000,
          mtimeMs: 1000,
          fingerprint: 'fp-v1-1',
          mimeType: 'audio/mpeg',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'v2-t0',
          bookId: 'book-1',
          folderId: 'folder-1',
          versionId: 'ver-2',
          relativePath: 'Author/Book/v2/01.opus',
          filename: '01.opus',
          trackIndex: 0,
          durationSec: 600,
          sizeBytes: 1000,
          mtimeMs: 2000,
          fingerprint: 'fp-v2-0',
          mimeType: 'audio/opus',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'v2-t1',
          bookId: 'book-1',
          folderId: 'folder-1',
          versionId: 'ver-2',
          relativePath: 'Author/Book/v2/02.opus',
          filename: '02.opus',
          trackIndex: 1,
          durationSec: 900,
          sizeBytes: 1000,
          mtimeMs: 2000,
          fingerprint: 'fp-v2-1',
          mimeType: 'audio/opus',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const offsets = computeProgressTrackOffsets(db, [{ bookId: 'book-1', trackId: 'v2-t1' }]);
    expect(offsets.get('book-1')).toBe(600);
  });
});
