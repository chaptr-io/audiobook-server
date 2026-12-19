import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import * as schema from '../src/db/schema';
import {
  ensurePrimaryVersionForBook,
  listBookVersions,
  mapOverallPositionToVersion,
  promoteVersionToPrimary,
  purgeBookVersion,
  restoreBookVersion,
  trashBookVersion,
} from '../src/services/book-versions';

describe('book-versions service', () => {
  let tempDir: string;
  let sqlite: Database;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  const now = '2026-12-11T12:00:00.000Z';

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'ab-versions-test-'));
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
        fullPath: tempDir,
        createdAt: now,
      })
      .run();

    const bookDir = join(tempDir, 'Author/My Book');
    mkdirSync(bookDir, { recursive: true });
    writeFileSync(join(bookDir, '01.mp3'), 'mp3-data-1');
    writeFileSync(join(bookDir, '02.mp3'), 'mp3-data-2');

    db.insert(schema.books)
      .values({
        id: 'book-1',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        title: 'My Book',
        relativePath: 'Author/My Book',
        isSingleFile: false,
        durationSec: 200,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(schema.tracks)
      .values([
        {
          id: 't-mp3-1',
          bookId: 'book-1',
          folderId: 'folder-1',
          relativePath: 'Author/My Book/01.mp3',
          filename: '01.mp3',
          trackIndex: 0,
          durationSec: 100,
          sizeBytes: 10,
          mtimeMs: 1000,
          fingerprint: 'fp1',
          mimeType: 'audio/mpeg',
          codec: 'mp3',
          bitrate: 128000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 't-mp3-2',
          bookId: 'book-1',
          folderId: 'folder-1',
          relativePath: 'Author/My Book/02.mp3',
          filename: '02.mp3',
          trackIndex: 1,
          durationSec: 100,
          sizeBytes: 10,
          mtimeMs: 1000,
          fingerprint: 'fp2',
          mimeType: 'audio/mpeg',
          codec: 'mp3',
          bitrate: 128000,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
  });

  afterEach(() => {
    sqlite.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates primary version, supports promote, trash, non-destructive restore, and purge', async () => {
    const primaryId = ensurePrimaryVersionForBook(db, 'book-1');
    expect(primaryId).toBeTruthy();

    // Add an alternate M4B version in .versions/ver-m4b/
    const altDir = join(tempDir, 'Author/My Book/.versions/ver-m4b');
    mkdirSync(altDir, { recursive: true });
    writeFileSync(join(altDir, 'My Book.m4b'), 'm4b-data');

    db.insert(schema.bookVersions)
      .values({
        id: 'ver-m4b',
        bookId: 'book-1',
        label: 'M4B · 96k',
        format: 'm4b',
        codec: 'aac',
        bitrate: 96000,
        mono: false,
        isPrimary: false,
        storageSubdir: 'Author/My Book/.versions/ver-m4b',
        trackCount: 1,
        totalSizeBytes: 8,
        durationSec: 200,
        createdFrom: 'convert',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(schema.tracks)
      .values({
        id: 't-m4b-1',
        bookId: 'book-1',
        versionId: 'ver-m4b',
        folderId: 'folder-1',
        relativePath: 'Author/My Book/.versions/ver-m4b/My Book.m4b',
        filename: 'My Book.m4b',
        trackIndex: 0,
        durationSec: 200,
        sizeBytes: 8,
        mtimeMs: 1000,
        fingerprint: 'fp-m4b',
        mimeType: 'audio/mp4',
        codec: 'aac',
        bitrate: 96000,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Map overall position 125s -> Track 2 @ 25s in MP3 version, Track 1 @ 125s in M4B version
    expect(mapOverallPositionToVersion(db, primaryId!, 125)).toEqual({
      trackId: 't-mp3-2',
      positionSec: 25,
    });
    expect(mapOverallPositionToVersion(db, 'ver-m4b', 125)).toEqual({
      trackId: 't-m4b-1',
      positionSec: 125,
    });

    // Promote M4B to Primary -> MP3s move to .versions/<primaryId>/, M4B moves to book folder
    const promoted = await promoteVersionToPrimary(db, 'book-1', 'ver-m4b');
    expect(promoted.isPrimary).toBe(true);
    expect(existsSync(join(tempDir, 'Author/My Book/My Book.m4b'))).toBe(true);
    expect(existsSync(join(tempDir, `Author/My Book/.versions/${primaryId}/01.mp3`))).toBe(true);

    // Trash MP3 version -> moves to .recycle-bin/
    const trashed = await trashBookVersion(db, 'book-1', primaryId!);
    expect(trashed.trashedAt).toBeTruthy();
    expect(trashed.trashedRecycleDir).toBeTruthy();
    expect(existsSync(join(tempDir, trashed.trashedRecycleDir!, '01.mp3'))).toBe(true);

    // Cannot trash the last remaining active version
    await expect(trashBookVersion(db, 'book-1', 'ver-m4b')).rejects.toThrow(
      'Cannot delete the only remaining version'
    );

    // Restore MP3 version non-destructively -> lands back in .versions/<primaryId>/ as alternate
    const restored = await restoreBookVersion(db, 'book-1', primaryId!);
    expect(restored.trashedAt).toBeNull();
    expect(restored.isPrimary).toBe(false);
    expect(existsSync(join(tempDir, `Author/My Book/.versions/${primaryId}/01.mp3`))).toBe(true);
    expect(existsSync(join(tempDir, 'Author/My Book/My Book.m4b'))).toBe(true);

    // Trash again and verify cross-book purge is rejected before permanently purging
    await trashBookVersion(db, 'book-1', primaryId!);
    expect(() => purgeBookVersion(db, primaryId!, undefined, 'other-book-id')).toThrow(
      'Recycled version not found'
    );
    const purged = purgeBookVersion(db, primaryId!, undefined, 'book-1');
    expect(purged.deletedFiles).toBe(true);
    const remaining = listBookVersions(db, 'book-1', { includeTrashed: true });
    expect(remaining.length).toBe(1);
    expect(remaining[0]!.id).toBe('ver-m4b');
  });
});
