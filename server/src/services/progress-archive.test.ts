import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import {
  archivedBookBookmarks,
  archivedBookCollections,
  archivedBookProgress,
  archivedReadingProgress,
  archivedUserHardcoverBooks,
  bookmarks,
  books,
  collectionBooks,
  collections,
  libraries,
  libraryFolders,
  progress,
  readingProgress,
  tracks,
  userHardcoverBooks,
  users,
} from '../db/schema';
import { deleteLibraryFolderInTx, deleteLibraryWithCleanup } from './libraries';
import { archiveBooksUserData, restoreArchivedUserDataForBook } from './progress-archive';
import { cleanupOrphanedEntities } from './relations';

describe('progress-archive', () => {
  let conn: DatabaseConnection;
  let coversDir: string;
  const now = '2026-06-01T12:00:00.000Z';

  beforeEach(() => {
    conn = createDatabase(':memory:');
    runMigrations(conn.db);
    coversDir = mkdtempSync(join(tmpdir(), 'abs-archive-test-'));

    conn.db
      .insert(users)
      .values([
        {
          id: 'user-1',
          username: 'alice',
          usernameLower: 'alice',
          passwordHash: 'hash-1',
          role: 'admin',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'user-2',
          username: 'bob',
          usernameLower: 'bob',
          passwordHash: 'hash-2',
          role: 'user',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(libraries)
      .values({
        id: 'lib-1',
        name: 'Main Library',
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
        fullPath: '/audiobooks/main',
        createdAt: now,
      })
      .run();
  });

  afterEach(() => {
    conn.sqlite.close();
    rmSync(coversDir, { recursive: true, force: true });
  });

  function seedBookWithTracks(opts: {
    id: string;
    libraryId?: string;
    folderId?: string;
    title: string;
    author?: string | null;
    asin?: string | null;
    isbn?: string | null;
    relativePath: string;
    durationSec?: number;
    trackIds?: string[];
  }) {
    const libraryId = opts.libraryId ?? 'lib-1';
    const folderId = opts.folderId ?? 'folder-1';
    const durationSec = opts.durationSec ?? 3600;
    const trackIds = opts.trackIds ?? [`${opts.id}-t0`, `${opts.id}-t1`];

    conn.db
      .insert(books)
      .values({
        id: opts.id,
        libraryId,
        folderId,
        title: opts.title,
        author: opts.author ?? null,
        asin: opts.asin ?? null,
        isbn: opts.isbn ?? null,
        relativePath: opts.relativePath,
        durationSec,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    trackIds.forEach((tid, idx) => {
      conn.db
        .insert(tracks)
        .values({
          id: tid,
          bookId: opts.id,
          folderId,
          relativePath: `${opts.relativePath}/track-${idx}.m4b`,
          filename: `track-${idx}.m4b`,
          trackIndex: idx,
          durationSec: durationSec / trackIds.length,
          sizeBytes: 1024,
          mtimeMs: 1000,
          fingerprint: `fp-${tid}`,
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });
  }

  test('deleting a library archives progress and bookmarks and restores them by ASIN with remapped trackId', () => {
    seedBookWithTracks({
      id: 'book-1',
      title: 'Dune',
      author: 'Frank Herbert',
      asin: 'B000R0UBT8',
      relativePath: 'Frank Herbert/Dune',
      durationSec: 7200,
    });

    conn.db
      .insert(progress)
      .values({
        userId: 'user-1',
        bookId: 'book-1',
        trackId: 'book-1-t1',
        positionSec: 1234.5,
        isFinished: true,
        finishedAt: '2026-06-02T00:00:00.000Z',
        creditDuration: true,
        playbackRate: 1.25,
        volumeBoostDb: 3,
        autoNormalizeEnabled: true,
        drcEnabled: false,
        eqPreset: 'voice',
        eqBands: '[0,1,2]',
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
        trackId: 'book-1-t1',
        positionSec: 500,
        timeSec: 4100,
        title: 'Fear is the mind-killer',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const deleted = deleteLibraryWithCleanup(conn.db, conn.sqlite, coversDir, 'lib-1');
    expect(deleted).toBe(true);

    // Book & live progress/bookmarks were cascaded
    expect(conn.db.select().from(books).all()).toHaveLength(0);
    expect(conn.db.select().from(progress).all()).toHaveLength(0);
    expect(conn.db.select().from(bookmarks).all()).toHaveLength(0);

    // Archive tables captured everything
    const archivedP = conn.db.select().from(archivedBookProgress).all();
    const archivedB = conn.db.select().from(archivedBookBookmarks).all();
    expect(archivedP).toHaveLength(1);
    expect(archivedP[0]?.trackIndex).toBe(1);
    expect(archivedP[0]?.isFinished).toBe(true);
    expect(archivedB).toHaveLength(1);
    expect(archivedB[0]?.title).toBe('Fear is the mind-killer');

    // Re-create a new library and scan the book at a completely different path, matching by ASIN
    conn.db
      .insert(libraries)
      .values({
        id: 'lib-2',
        name: 'Sci-Fi',
        icon: 'headphones',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    conn.db
      .insert(libraryFolders)
      .values({
        id: 'folder-2',
        libraryId: 'lib-2',
        fullPath: '/audiobooks/scifi',
        createdAt: now,
      })
      .run();

    seedBookWithTracks({
      id: 'book-new',
      libraryId: 'lib-2',
      folderId: 'folder-2',
      title: 'Dune (Unabridged)',
      author: 'Frank Herbert',
      asin: 'B000R0UBT8',
      relativePath: 'SciFi/Dune',
      durationSec: 7200,
      trackIds: ['new-t0', 'new-t1'],
    });

    const restored = restoreArchivedUserDataForBook(
      conn.db,
      {
        id: 'book-new',
        asin: 'B000R0UBT8',
        isbn: null,
        title: 'Dune (Unabridged)',
        author: 'Frank Herbert',
        relativePath: 'SciFi/Dune',
        durationSec: 7200,
      },
      [
        { id: 'new-t0', trackIndex: 0 },
        { id: 'new-t1', trackIndex: 1 },
      ]
    );

    expect(restored).toEqual({
      restoredProgress: 1,
      restoredBookmarks: 1,
      restoredRatings: 0,
      restoredCollections: 0,
      restoredHardcoverBooks: 0,
    });

    const liveProgress = conn.db
      .select()
      .from(progress)
      .where(eq(progress.bookId, 'book-new'))
      .all();
    expect(liveProgress).toHaveLength(1);
    expect(liveProgress[0]?.trackId).toBe('new-t1');
    expect(liveProgress[0]?.positionSec).toBe(1234.5);
    expect(liveProgress[0]?.isFinished).toBe(true);
    expect(liveProgress[0]?.playbackRate).toBe(1.25);
    expect(liveProgress[0]?.eqPreset).toBe('voice');

    const liveBookmarks = conn.db
      .select()
      .from(bookmarks)
      .where(eq(bookmarks.bookId, 'book-new'))
      .all();
    expect(liveBookmarks).toHaveLength(1);
    expect(liveBookmarks[0]?.trackId).toBe('new-t1');
    expect(liveBookmarks[0]?.title).toBe('Fear is the mind-killer');

    // Consumed archive rows were cleaned up
    expect(conn.db.select().from(archivedBookProgress).all()).toHaveLength(0);
    expect(conn.db.select().from(archivedBookBookmarks).all()).toHaveLength(0);
  });

  test('deleting a library folder archives multi-user progress and restores by title+author+duration', () => {
    seedBookWithTracks({
      id: 'book-1',
      title: 'The Hobbit',
      author: 'J.R.R. Tolkien',
      relativePath: 'Tolkien/Hobbit',
      durationSec: 10000,
    });

    conn.db
      .insert(progress)
      .values([
        {
          userId: 'user-1',
          bookId: 'book-1',
          trackId: 'book-1-t0',
          positionSec: 100,
          isFinished: false,
          clientUpdatedAt: now,
          serverUpdatedAt: now,
        },
        {
          userId: 'user-2',
          bookId: 'book-1',
          trackId: 'book-1-t1',
          positionSec: 4500,
          isFinished: true,
          finishedAt: now,
          clientUpdatedAt: now,
          serverUpdatedAt: now,
        },
      ])
      .run();

    conn.sqlite.transaction(() => {
      deleteLibraryFolderInTx(conn.db, 'folder-1');
      cleanupOrphanedEntities(conn.db);
    })();

    expect(conn.db.select().from(progress).all()).toHaveLength(0);
    expect(conn.db.select().from(archivedBookProgress).all()).toHaveLength(2);

    // Re-add folder and book with slightly different casing/whitespace and duration within 1%
    conn.db
      .insert(libraryFolders)
      .values({
        id: 'folder-2',
        libraryId: 'lib-1',
        fullPath: '/audiobooks/fantasy',
        createdAt: now,
      })
      .run();
    seedBookWithTracks({
      id: 'book-2',
      folderId: 'folder-2',
      title: '  the   hobbit ',
      author: 'j.r.r. tolkien',
      relativePath: 'Fantasy/The Hobbit',
      durationSec: 10050,
      trackIds: ['b2-t0', 'b2-t1'],
    });

    const restored = restoreArchivedUserDataForBook(
      conn.db,
      {
        id: 'book-2',
        asin: null,
        isbn: null,
        title: '  the   hobbit ',
        author: 'j.r.r. tolkien',
        relativePath: 'Fantasy/The Hobbit',
        durationSec: 10050,
      },
      [
        { id: 'b2-t0', trackIndex: 0 },
        { id: 'b2-t1', trackIndex: 1 },
      ]
    );

    expect(restored.restoredProgress).toBe(2);
    const live = conn.db.select().from(progress).where(eq(progress.bookId, 'book-2')).all();
    expect(live).toHaveLength(2);
    const alice = live.find((p) => p.userId === 'user-1');
    const bob = live.find((p) => p.userId === 'user-2');
    expect(alice?.positionSec).toBe(100);
    expect(bob?.isFinished).toBe(true);
  });

  test('does not falsely restore when title+author match but duration differs significantly', () => {
    seedBookWithTracks({
      id: 'book-1',
      title: 'Project Hail Mary',
      author: 'Andy Weir',
      relativePath: 'Weir/PHM',
      durationSec: 50000,
    });
    conn.db
      .insert(progress)
      .values({
        userId: 'user-1',
        bookId: 'book-1',
        trackId: 'book-1-t0',
        positionSec: 1200,
        isFinished: false,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    archiveBooksUserData(conn.db, ['book-1']);
    conn.db.delete(books).where(eq(books.id, 'book-1')).run();

    seedBookWithTracks({
      id: 'book-2',
      title: 'Project Hail Mary',
      author: 'Andy Weir',
      relativePath: 'Other/PHM-Abridged',
      durationSec: 20000,
    });

    const restored = restoreArchivedUserDataForBook(
      conn.db,
      {
        id: 'book-2',
        asin: null,
        isbn: null,
        title: 'Project Hail Mary',
        author: 'Andy Weir',
        relativePath: 'Other/PHM-Abridged',
        durationSec: 20000,
      },
      [{ id: 'book-2-t0', trackIndex: 0 }]
    );

    expect(restored).toEqual({
      restoredProgress: 0,
      restoredBookmarks: 0,
      restoredRatings: 0,
      restoredCollections: 0,
      restoredHardcoverBooks: 0,
    });
    expect(conn.db.select().from(archivedBookProgress).all()).toHaveLength(1);
  });

  test('M5: remaps overallPositionSec on MP3 -> M4B replacement and restores collections & Hardcover mappings', () => {
    seedBookWithTracks({
      id: 'book-mp3',
      title: 'Dune',
      author: 'Frank Herbert',
      asin: 'B000R34YKC',
      relativePath: 'Herbert/Dune-MP3',
      durationSec: 7200,
      trackIds: ['mp3-t0', 'mp3-t1'],
    });
    // Track 0 = 3600s, Track 1 = 3600s; user is at 500s into Track 1 -> overall 4100s
    conn.db
      .insert(progress)
      .values({
        userId: 'user-1',
        bookId: 'book-mp3',
        trackId: 'mp3-t1',
        positionSec: 500,
        isFinished: false,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    // Collection membership
    conn.db
      .insert(collections)
      .values({
        id: 'col-favorites',
        userId: 'user-1',
        name: 'Favorites',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    conn.db
      .insert(collectionBooks)
      .values({
        collectionId: 'col-favorites',
        bookId: 'book-mp3',
        sortOrder: 3,
        addedAt: now,
      })
      .run();

    // Hardcover book mapping
    conn.db
      .insert(userHardcoverBooks)
      .values({
        id: 'uhb-1',
        userId: 'user-1',
        bookId: 'book-mp3',
        hardcoverBookId: 4242,
        hardcoverEditionId: 9001,
        hardcoverUserBookId: 777,
        matchMethod: 'asin',
        lastSyncedPositionSec: 4100,
        lastSyncedFinished: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const archived = archiveBooksUserData(conn.db, ['book-mp3']);
    expect(archived.archivedProgress).toBe(1);
    expect(archived.archivedCollections).toBe(1);
    expect(archived.archivedHardcoverBooks).toBe(1);
    expect(conn.db.select().from(archivedBookProgress).get()?.overallPositionSec).toBe(4100);
    expect(conn.db.select().from(archivedBookCollections).all()).toHaveLength(1);
    expect(conn.db.select().from(archivedUserHardcoverBooks).all()).toHaveLength(1);

    conn.db.delete(books).where(eq(books.id, 'book-mp3')).run();

    // Re-scan as single-file M4B (1 track of 7200s)
    seedBookWithTracks({
      id: 'book-m4b',
      title: 'Dune',
      author: 'Frank Herbert',
      asin: 'B000R34YKC',
      relativePath: 'Herbert/Dune-M4B',
      durationSec: 7200,
      trackIds: ['m4b-t0'],
    });

    const restored = restoreArchivedUserDataForBook(
      conn.db,
      {
        id: 'book-m4b',
        asin: 'B000R34YKC',
        isbn: null,
        title: 'Dune',
        author: 'Frank Herbert',
        relativePath: 'Herbert/Dune-M4B',
        durationSec: 7200,
      },
      [{ id: 'm4b-t0', trackIndex: 0, durationSec: 7200 }]
    );

    expect(restored.restoredProgress).toBe(1);
    expect(restored.restoredCollections).toBe(1);
    expect(restored.restoredHardcoverBooks).toBe(1);

    const restoredProg = conn.db
      .select()
      .from(progress)
      .where(eq(progress.bookId, 'book-m4b'))
      .get();
    expect(restoredProg?.trackId).toBe('m4b-t0');
    expect(restoredProg?.positionSec).toBe(4100);

    const restoredCol = conn.db
      .select()
      .from(collectionBooks)
      .where(eq(collectionBooks.bookId, 'book-m4b'))
      .get();
    expect(restoredCol?.collectionId).toBe('col-favorites');
    expect(restoredCol?.sortOrder).toBe(3);

    const restoredHc = conn.db
      .select()
      .from(userHardcoverBooks)
      .where(eq(userHardcoverBooks.bookId, 'book-m4b'))
      .get();
    expect(restoredHc?.hardcoverBookId).toBe(4242);
    expect(restoredHc?.hardcoverEditionId).toBe(9001);
    expect(restoredHc?.matchMethod).toBe('asin');

    // Archived rows consumed after restore
    expect(conn.db.select().from(archivedBookCollections).all()).toHaveLength(0);
    expect(conn.db.select().from(archivedUserHardcoverBooks).all()).toHaveLength(0);
  });

  test('does not steal or delete archivedReadingProgress on title-only collision when target author is null', () => {
    conn.db
      .insert(archivedReadingProgress)
      .values({
        id: 'arp-asimov',
        userId: 'user-1',
        asin: 'B000FFP74W',
        isbn: null,
        titleNorm: 'foundation',
        authorNorm: 'isaac asimov',
        relativePathNorm: 'asimov/foundation',
        cfi: 'epubcfi(/6/8!/4/2/1:0)',
        fraction: 0.42,
        chapterIndex: 3,
        chapterTitle: 'Part II',
        chapterFraction: 0.5,
        ebookSha256: 'sha-asimov',
        clientUpdatedAt: now,
        serverUpdatedAt: now,
        archivedAt: now,
      })
      .run();

    seedBookWithTracks({
      id: 'book-untagged',
      title: 'Foundation',
      author: null,
      relativePath: 'Unsorted/Foundation',
      durationSec: 3600,
    });

    restoreArchivedUserDataForBook(
      conn.db,
      {
        id: 'book-untagged',
        asin: null,
        isbn: null,
        title: 'Foundation',
        author: null,
        relativePath: 'Unsorted/Foundation',
        durationSec: 3600,
      },
      [{ id: 'book-untagged-t0', trackIndex: 0 }]
    );

    // Must NOT restore Asimov's reading progress onto an untagged book with a different author
    expect(
      conn.db
        .select()
        .from(readingProgress)
        .where(eq(readingProgress.bookId, 'book-untagged'))
        .all()
    ).toHaveLength(0);
    // Must NOT delete Asimov's archived row
    expect(conn.db.select().from(archivedReadingProgress).all()).toHaveLength(1);
  });
});
