import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import {
  archivedBookBookmarks,
  archivedBookProgress,
  bookmarks,
  books,
  bookVersions,
  libraries,
  libraryFolders,
  progress,
  tracks,
  users,
} from '../db/schema';
import { promoteVersionToPrimary } from './book-versions';
import { moveBooksToRecycleBin, restoreRecycledBooks } from './recycle-bin';
import { pruneMissingEntries } from './scanner/prune-missing';
import { reconcileUnseenTracks } from './scanner/reconcile-unseen-tracks';

describe('media pipeline — prune, reconcile, recycle restore, and version promotion', () => {
  let conn: DatabaseConnection;
  let rootDir: string;
  let libDir: string;
  let coversDir: string;
  let config: AppConfig;
  const now = '2026-06-01T12:00:00.000Z';

  beforeEach(() => {
    conn = createDatabase(':memory:');
    runMigrations(conn.db);
    rootDir = mkdtempSync(join(tmpdir(), 'abs-wave1-media-'));
    libDir = join(rootDir, 'library');
    coversDir = join(rootDir, 'covers');
    mkdirSync(libDir, { recursive: true });
    mkdirSync(coversDir, { recursive: true });

    config = {
      audiobooksDir: libDir,
      coversDir,
      dataDir: rootDir,
      databasePath: ':memory:',
      backupsDir: join(rootDir, 'backups'),
    } as unknown as AppConfig;

    conn.db
      .insert(users)
      .values({
        id: 'user-1',
        username: 'alice',
        usernameLower: 'alice',
        passwordHash: 'hash-1',
        role: 'admin',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(libraries)
      .values({
        id: 'lib-1',
        name: 'Main',
        icon: 'headphones',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(libraryFolders)
      .values({
        id: 'folder-1',
        libraryId: 'lib-1',
        fullPath: libDir,
        createdAt: now,
      })
      .run();
  });

  afterEach(() => {
    conn.sqlite.close();
    rmSync(rootDir, { recursive: true, force: true });
  });

  test('pruneMissingEntries archives trackIndex for progress and bookmarks before deleting missing tracks', () => {
    conn.db
      .insert(books)
      .values({
        id: 'book-1',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        title: 'Multi-Track Missing Book',
        author: 'Author A',
        relativePath: 'Author A/Missing',
        isSingleFile: false,
        durationSec: 7200,
        missingAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(tracks)
      .values([
        {
          id: 'tr-0',
          bookId: 'book-1',
          folderId: 'folder-1',
          trackIndex: 0,
          title: 'Part 1',
          filename: '01.mp3',
          relativePath: 'Author A/Missing/01.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 3600,
          sizeBytes: 1000,
          mtimeMs: 1000,
          fingerprint: 'fp-1',
          missingAt: now,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'tr-1',
          bookId: 'book-1',
          folderId: 'folder-1',
          trackIndex: 1,
          title: 'Part 2',
          filename: '02.mp3',
          relativePath: 'Author A/Missing/02.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 3600,
          sizeBytes: 1000,
          mtimeMs: 1000,
          fingerprint: 'fp-1',
          missingAt: now,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(progress)
      .values({
        userId: 'user-1',
        bookId: 'book-1',
        trackId: 'tr-1',
        positionSec: 450,
        isFinished: false,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    conn.db
      .insert(bookmarks)
      .values({
        id: 'bm-1',
        userId: 'user-1',
        bookId: 'book-1',
        trackId: 'tr-1',
        positionSec: 300,
        title: 'Key scene',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const result = pruneMissingEntries({ config, db: conn.db, sqlite: conn.sqlite }, 'lib-1');
    expect(result.booksPruned).toBe(1);

    const archivedProg = conn.db.select().from(archivedBookProgress).all();
    expect(archivedProg).toHaveLength(1);
    expect(archivedProg[0]!.trackIndex).toBe(1);
    expect(archivedProg[0]!.positionSec).toBe(450);

    const archivedBms = conn.db.select().from(archivedBookBookmarks).all();
    expect(archivedBms).toHaveLength(1);
    expect(archivedBms[0]!.trackIndex).toBe(1);
    expect(archivedBms[0]!.positionSec).toBe(300);
  });

  test('reconcileUnseenTracks remaps user progress and bookmarks when multi-track MP3s are replaced by a single M4B', () => {
    conn.db
      .insert(books)
      .values({
        id: 'book-1',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        title: 'Merged Book',
        relativePath: 'Author/Merged Book',
        isSingleFile: false,
        durationSec: 10800,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const oldTracks = [
      {
        id: 'old-0',
        bookId: 'book-1',
        folderId: 'folder-1',
        trackIndex: 0,
        title: '01',
        filename: '01.mp3',
        relativePath: 'Author/Merged Book/01.mp3',
        mimeType: 'audio/mpeg',
        durationSec: 3600,
        sizeBytes: 1000,
        mtimeMs: 1000,
        fingerprint: 'fp-1',
        missingAt: null,
        versionId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'old-1',
        bookId: 'book-1',
        folderId: 'folder-1',
        trackIndex: 1,
        title: '02',
        filename: '02.mp3',
        relativePath: 'Author/Merged Book/02.mp3',
        mimeType: 'audio/mpeg',
        durationSec: 3600,
        sizeBytes: 1000,
        mtimeMs: 1000,
        fingerprint: 'fp-1',
        missingAt: null,
        versionId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'old-2',
        bookId: 'book-1',
        folderId: 'folder-1',
        trackIndex: 2,
        title: '03',
        filename: '03.mp3',
        relativePath: 'Author/Merged Book/03.mp3',
        mimeType: 'audio/mpeg',
        durationSec: 3600,
        sizeBytes: 1000,
        mtimeMs: 1000,
        fingerprint: 'fp-1',
        missingAt: null,
        versionId: null,
        createdAt: now,
        updatedAt: now,
      },
    ];
    conn.db.insert(tracks).values(oldTracks).run();

    // User is on Track 2 (index 2), 600s in => 7800s overall
    conn.db
      .insert(progress)
      .values({
        userId: 'user-1',
        bookId: 'book-1',
        trackId: 'old-2',
        positionSec: 600,
        isFinished: false,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    // Bookmark on Track 1 (index 1), 120s in => 3720s overall
    conn.db
      .insert(bookmarks)
      .values({
        id: 'bm-1',
        userId: 'user-1',
        bookId: 'book-1',
        trackId: 'old-1',
        positionSec: 120,
        title: 'Midpoint',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // New single M4B track discovered by scan
    conn.db
      .insert(tracks)
      .values({
        id: 'new-m4b',
        bookId: 'book-1',
        folderId: 'folder-1',
        trackIndex: 0,
        title: 'Merged Book',
        filename: 'Merged Book.m4b',
        relativePath: 'Author/Merged Book/Merged Book.m4b',
        mimeType: 'audio/mp4',
        durationSec: 10800,
        sizeBytes: 3000,
        mtimeMs: 2000,
        fingerprint: 'fp-new',
        missingAt: null,
        versionId: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const existingTrackRows = conn.db
      .select()
      .from(tracks)
      .all()
      .filter((t) => t.id.startsWith('old-'));

    const res = reconcileUnseenTracks({
      db: conn.db,
      existingTracks: existingTrackRows,
      seenTrackIds: new Set(['new-m4b']),
      seenBookIds: new Set(['book-1']),
      nonPrimaryVersionIds: new Set(),
      nowIso: now,
    });

    expect(res.tracksReplacedPruned).toBe(3);

    const updatedProgress = conn.db.select().from(progress).get()!;
    expect(updatedProgress.trackId).toBe('new-m4b');
    expect(updatedProgress.positionSec).toBe(7800);

    const updatedBm = conn.db.select().from(bookmarks).get()!;
    expect(updatedBm.trackId).toBe('new-m4b');
    expect(updatedBm.positionSec).toBe(3720);
  });

  test('recycle bin preserves multi-disc subpaths in shared folders and never deletes colliding tracks on restore', async () => {
    // Shared folder with Book A (CD1/01.mp3, CD2/01.mp3) and nested sibling Book B
    mkdirSync(join(libDir, 'Author/CD1'), { recursive: true });
    mkdirSync(join(libDir, 'Author/CD2'), { recursive: true });
    mkdirSync(join(libDir, 'Author/OtherBook'), { recursive: true });
    writeFileSync(join(libDir, 'Author/CD1/01.mp3'), 'DISC-1-AUDIO');
    writeFileSync(join(libDir, 'Author/CD2/01.mp3'), 'DISC-2-AUDIO');
    writeFileSync(join(libDir, 'Author/OtherBook/other.mp3'), 'OTHER-BOOK');

    conn.db
      .insert(books)
      .values([
        {
          id: 'book-a',
          libraryId: 'lib-1',
          folderId: 'folder-1',
          title: 'Multi-Disc Shared',
          relativePath: 'Author',
          isSingleFile: false,
          durationSec: 200,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'book-b',
          libraryId: 'lib-1',
          folderId: 'folder-1',
          title: 'Nested Sibling',
          relativePath: 'Author/OtherBook',
          isSingleFile: false,
          durationSec: 100,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(tracks)
      .values([
        {
          id: 'a-1',
          bookId: 'book-a',
          folderId: 'folder-1',
          trackIndex: 0,
          title: 'CD1 01',
          filename: '01.mp3',
          relativePath: 'Author/CD1/01.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 100,
          sizeBytes: 12,
          mtimeMs: 1000,
          fingerprint: 'fp-1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'a-2',
          bookId: 'book-a',
          folderId: 'folder-1',
          trackIndex: 1,
          title: 'CD2 01',
          filename: '01.mp3',
          relativePath: 'Author/CD2/01.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 100,
          sizeBytes: 12,
          mtimeMs: 1000,
          fingerprint: 'fp-1',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const mockEvents = { emitLibraryUpdated: () => {} };
    const trashRes = await moveBooksToRecycleBin(
      { db: conn.db, sqlite: conn.sqlite, config, events: mockEvents as never },
      ['book-a'],
      'user-1'
    );
    expect(trashRes.trashedCount).toBe(1);
    expect(readFileSync(join(libDir, '.recycle-bin/book-a/CD1/01.mp3'), 'utf8')).toBe(
      'DISC-1-AUDIO'
    );
    expect(readFileSync(join(libDir, '.recycle-bin/book-a/CD2/01.mp3'), 'utf8')).toBe(
      'DISC-2-AUDIO'
    );

    // Create a colliding file at Author/CD2/01.mp3 before attempting restore
    mkdirSync(join(libDir, 'Author/CD2'), { recursive: true });
    writeFileSync(join(libDir, 'Author/CD2/01.mp3'), 'NEW-COLLIDING-FILE');

    const conflictRes = await restoreRecycledBooks(
      { db: conn.db, sqlite: conn.sqlite, config, events: mockEvents as never },
      ['book-a']
    );
    expect(conflictRes.restoredCount).toBe(0);
    expect(conflictRes.conflicts).toHaveLength(1);
    // Both recycled files must still be intact in .recycle-bin
    expect(readFileSync(join(libDir, '.recycle-bin/book-a/CD1/01.mp3'), 'utf8')).toBe(
      'DISC-1-AUDIO'
    );
    expect(readFileSync(join(libDir, '.recycle-bin/book-a/CD2/01.mp3'), 'utf8')).toBe(
      'DISC-2-AUDIO'
    );
    // Colliding file must not be overwritten
    expect(readFileSync(join(libDir, 'Author/CD2/01.mp3'), 'utf8')).toBe('NEW-COLLIDING-FILE');

    // Remove the collision and restore cleanly
    rmSync(join(libDir, 'Author/CD2/01.mp3'));
    const okRes = await restoreRecycledBooks(
      { db: conn.db, sqlite: conn.sqlite, config, events: mockEvents as never },
      ['book-a']
    );
    expect(okRes.restoredCount).toBe(1);
    expect(readFileSync(join(libDir, 'Author/CD1/01.mp3'), 'utf8')).toBe('DISC-1-AUDIO');
    expect(readFileSync(join(libDir, 'Author/CD2/01.mp3'), 'utf8')).toBe('DISC-2-AUDIO');
  });

  test('promoteVersionToPrimary rejects colliding files in shared folder and rejects multi-track over standalone single-file', async () => {
    mkdirSync(join(libDir, 'Author/.versions/alt-single'), { recursive: true });
    mkdirSync(join(libDir, 'Author/.versions/alt-multi'), { recursive: true });
    writeFileSync(join(libDir, 'Author/Dune.mp3'), 'PRIMARY-MP3');
    writeFileSync(join(libDir, 'Author/Dune.m4b'), 'OTHER-BOOK-M4B');
    writeFileSync(join(libDir, 'Author/.versions/alt-single/Dune.m4b'), 'ALT-M4B');
    writeFileSync(join(libDir, 'Author/.versions/alt-multi/01.mp3'), 'PART-1');
    writeFileSync(join(libDir, 'Author/.versions/alt-multi/02.mp3'), 'PART-2');

    conn.db
      .insert(books)
      .values({
        id: 'book-dune',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        title: 'Dune',
        relativePath: 'Author/Dune.mp3',
        isSingleFile: true,
        durationSec: 100,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(bookVersions)
      .values([
        {
          id: 'ver-primary',
          bookId: 'book-dune',
          label: 'Original',
          format: 'mp3',
          isPrimary: true,
          storageSubdir: null,
          trackCount: 1,
          durationSec: 100,
          totalSizeBytes: 11,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'alt-single',
          bookId: 'book-dune',
          label: 'M4B',
          format: 'm4b',
          isPrimary: false,
          storageSubdir: 'Author/.versions/alt-single',
          trackCount: 1,
          durationSec: 100,
          totalSizeBytes: 7,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'alt-multi',
          bookId: 'book-dune',
          label: 'Multi',
          format: 'mp3',
          isPrimary: false,
          storageSubdir: 'Author/.versions/alt-multi',
          trackCount: 2,
          durationSec: 100,
          totalSizeBytes: 12,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(tracks)
      .values([
        {
          id: 't-prim',
          bookId: 'book-dune',
          folderId: 'folder-1',
          versionId: 'ver-primary',
          trackIndex: 0,
          title: 'Dune',
          filename: 'Dune.mp3',
          relativePath: 'Author/Dune.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 100,
          sizeBytes: 11,
          mtimeMs: 1000,
          fingerprint: 'fp-1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 't-alt-single',
          bookId: 'book-dune',
          folderId: 'folder-1',
          versionId: 'alt-single',
          trackIndex: 0,
          title: 'Dune',
          filename: 'Dune.m4b',
          relativePath: 'Author/.versions/alt-single/Dune.m4b',
          mimeType: 'audio/mp4',
          durationSec: 100,
          sizeBytes: 7,
          mtimeMs: 1000,
          fingerprint: 'fp-1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 't-alt-m1',
          bookId: 'book-dune',
          folderId: 'folder-1',
          versionId: 'alt-multi',
          trackIndex: 0,
          title: 'Part 1',
          filename: '01.mp3',
          relativePath: 'Author/.versions/alt-multi/01.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 50,
          sizeBytes: 6,
          mtimeMs: 1000,
          fingerprint: 'fp-1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 't-alt-m2',
          bookId: 'book-dune',
          folderId: 'folder-1',
          versionId: 'alt-multi',
          trackIndex: 1,
          title: 'Part 2',
          filename: '02.mp3',
          relativePath: 'Author/.versions/alt-multi/02.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 50,
          sizeBytes: 6,
          mtimeMs: 1000,
          fingerprint: 'fp-1',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // 1. Colliding Author/Dune.m4b must be rejected without touching any files
    await expect(promoteVersionToPrimary(conn.db, 'book-dune', 'alt-single')).rejects.toThrow(
      /already exists on disk/i
    );
    expect(readFileSync(join(libDir, 'Author/Dune.m4b'), 'utf8')).toBe('OTHER-BOOK-M4B');
    expect(readFileSync(join(libDir, 'Author/Dune.mp3'), 'utf8')).toBe('PRIMARY-MP3');
    expect(existsSync(join(libDir, 'Author/.versions/alt-single/Dune.m4b'))).toBe(true);

    // 2. Multi-track version over standalone single-file book must be rejected
    await expect(promoteVersionToPrimary(conn.db, 'book-dune', 'alt-multi')).rejects.toThrow(
      /standalone single-file/i
    );
    const primRow = conn.db
      .select()
      .from(bookVersions)
      .where(eq(bookVersions.id, 'ver-primary'))
      .get()!;
    expect(primRow.isPrimary).toBe(true);
  });
});
