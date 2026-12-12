import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import { books, bookVersions, libraries, libraryFolders, tracks } from '../db/schema';
import type { MetadataEmbedder } from './embedder';
import {
  describeBookPathConflict,
  ensureAncestorDirCasing,
  evaluateBooksOrganizationStatus,
  evictStaleCifsDentry,
  executeOrganizePlan,
  planOrganization,
} from './organizer';

describe('describeBookPathConflict', () => {
  test('explains ancestor folder conflict with actionable guidance', () => {
    const result = describeBookPathConflict(
      'Ryk Brown/Frontiers Saga/Frontiers Saga 01 - Aurora CV-01',
      {
        id: 'book-evo',
        title: 'Evolution',
        relativePath: 'Ryk Brown',
      }
    );

    expect(result.conflictBook).toEqual({
      id: 'book-evo',
      title: 'Evolution',
      relativePath: 'Ryk Brown',
      relation: 'ancestor',
    });
    expect(result.reason).toContain('inside existing book "Evolution"\'s folder (Ryk Brown)');
    expect(result.reason).toContain('into its own subfolder first');
  });

  test('explains descendant folder conflict', () => {
    const result = describeBookPathConflict('Ryk Brown/Frontiers Saga', {
      id: 'book-1',
      title: 'Aurora: CV-01',
      relativePath: 'Ryk Brown/Frontiers Saga/01 Aurora',
    });

    expect(result.conflictBook).toEqual({
      id: 'book-1',
      title: 'Aurora: CV-01',
      relativePath: 'Ryk Brown/Frontiers Saga/01 Aurora',
      relation: 'descendant',
    });
    expect(result.reason).toContain('would contain existing book "Aurora: CV-01"');
  });

  test('explains exact same folder conflict', () => {
    const result = describeBookPathConflict('Ryk Brown/Aurora', {
      id: 'book-2',
      title: 'Aurora',
      relativePath: 'ryk brown/aurora',
    });

    expect(result.conflictBook.relation).toBe('same');
    expect(result.reason).toBe('Target folder matches existing book "Aurora" (ryk brown/aurora)');
  });

  test('marks missing book conflicts and advises pruning', () => {
    const result = describeBookPathConflict('Ryk Brown/Frontiers Saga/01 Aurora', {
      id: 'book-missing',
      title: 'Evolution',
      relativePath: 'Ryk Brown',
      missingAt: '2026-11-28T00:00:00.000Z',
    });

    expect(result.conflictBook.missing).toBe(true);
    expect(result.conflictBook.relation).toBe('ancestor');
    expect(result.reason).toContain('prune missing books first');
  });
});

describe('evictStaleCifsDentry', () => {
  test('invokes rmdir for directories when parent listing has no case-insensitive match', () => {
    const rmdirCalls: string[] = [];
    const unlinkCalls: string[] = [];

    evictStaleCifsDentry('/mnt/lib/XKarnation', 'dir', {
      readdirFn: () => ['__org-tmp-123', 'Other Author'],
      rmdirFn: (p) => {
        rmdirCalls.push(p);
        const err = new Error('ENOENT') as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        throw err;
      },
      unlinkFn: (p) => {
        unlinkCalls.push(p);
      },
    });

    expect(rmdirCalls).toEqual(['/mnt/lib/XKarnation']);
    expect(unlinkCalls).toEqual([]);
  });

  test('invokes unlink for files when parent listing has no case-insensitive match', () => {
    const rmdirCalls: string[] = [];
    const unlinkCalls: string[] = [];

    evictStaleCifsDentry('/mnt/lib/Book/Track 01.m4b', 'file', {
      readdirFn: () => ['__org-track-tmp-1.m4b'],
      rmdirFn: (p) => {
        rmdirCalls.push(p);
      },
      unlinkFn: (p) => {
        unlinkCalls.push(p);
      },
    });

    expect(rmdirCalls).toEqual([]);
    expect(unlinkCalls).toEqual(['/mnt/lib/Book/Track 01.m4b']);
  });

  test('does not invoke rmdir or unlink when a case-insensitive match still exists in parent listing', () => {
    const rmdirCalls: string[] = [];
    const unlinkCalls: string[] = [];

    evictStaleCifsDentry('/mnt/lib/XKarnation', 'dir', {
      readdirFn: () => ['Xkarnation'],
      rmdirFn: (p) => rmdirCalls.push(p),
      unlinkFn: (p) => unlinkCalls.push(p),
    });

    evictStaleCifsDentry('/mnt/lib/Book/Track 01.m4b', 'file', {
      readdirFn: () => ['track 01.m4b'],
      rmdirFn: (p) => rmdirCalls.push(p),
      unlinkFn: (p) => unlinkCalls.push(p),
    });

    expect(rmdirCalls).toEqual([]);
    expect(unlinkCalls).toEqual([]);
  });
});

describe('ensureAncestorDirCasing', () => {
  let tempDir: string;
  let folderRoot: string;
  let conn: DatabaseConnection;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'audiobook-organizer-casing-test-'));
    folderRoot = join(tempDir, 'litrpg');
    mkdirSync(folderRoot, { recursive: true });
    conn = createDatabase(join(tempDir, 'test.db'));
    runMigrations(conn.db);

    const now = new Date().toISOString();
    conn.db
      .insert(libraries)
      .values({
        id: 'lib-1',
        name: 'litrpg',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    conn.db
      .insert(libraryFolders)
      .values({
        id: 'folder-1',
        libraryId: 'lib-1',
        fullPath: folderRoot,
        createdAt: now,
      })
      .run();
  });

  afterEach(() => {
    conn.sqlite.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test('renames case-mismatched ancestor via two-step temp rename and updates sibling DB paths', async () => {
    const bookRel = 'Xkarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 01';
    const trackRel = `${bookRel}/book01.m4b`;
    mkdirSync(join(folderRoot, bookRel), { recursive: true });
    writeFileSync(join(folderRoot, trackRel), 'audio');

    const now = new Date().toISOString();
    conn.db
      .insert(books)
      .values({
        id: 'book-1',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        relativePath: bookRel,
        title: 'Reborn as a Demonic Tree',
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
        relativePath: trackRel,
        filename: 'book01.m4b',
        trackIndex: 0,
        durationSec: 100,
        sizeBytes: 5,
        mtimeMs: 1000,
        mimeType: 'audio/mp4',
        fingerprint: 'fp-1',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const renamed = await ensureAncestorDirCasing({
      db: conn.db,
      sqlite: conn.sqlite,
      folderRoot,
      targetFolderId: 'folder-1',
      targetRelPath: 'XKarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 01',
      assumeCaseInsensitive: true,
    });

    expect(renamed).toEqual([{ oldPrefix: 'Xkarnation', newPrefix: 'XKarnation' }]);
    expect(readdirSync(folderRoot)).toContain('XKarnation');
    expect(readdirSync(folderRoot)).not.toContain('Xkarnation');

    const updatedBook = conn.db.select().from(books).where(eq(books.id, 'book-1')).get();
    const updatedTrack = conn.db.select().from(tracks).where(eq(tracks.id, 'track-1')).get();
    expect(updatedBook?.relativePath).toBe(
      'XKarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 01'
    );
    expect(updatedTrack?.relativePath).toBe(
      'XKarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 01/book01.m4b'
    );
  });

  test('throws without updating SQLite if filesystem leaves old casing after two-step rename', async () => {
    const bookRel = 'Xkarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 01';
    mkdirSync(join(folderRoot, bookRel), { recursive: true });

    const now = new Date().toISOString();
    conn.db
      .insert(books)
      .values({
        id: 'book-2',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        relativePath: bookRel,
        title: 'Reborn as a Demonic Tree',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    await expect(
      ensureAncestorDirCasing({
        db: conn.db,
        sqlite: conn.sqlite,
        folderRoot,
        targetFolderId: 'folder-1',
        targetRelPath: 'XKarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 01',
        assumeCaseInsensitive: true,
        moveOptions: {
          renameFn: (src, dst) => {
            // Simulate buggy CIFS dentry reuse reverting step 2 back to old casing
            if (basename(dst) === 'XKarnation') {
              renameSync(src, join(dirname(dst), 'Xkarnation'));
            } else {
              renameSync(src, dst);
            }
          },
        },
      })
    ).rejects.toThrow(
      "Filesystem did not apply case-only directory rename 'Xkarnation' -> 'XKarnation'"
    );

    const unchangedBook = conn.db.select().from(books).where(eq(books.id, 'book-2')).get();
    expect(unchangedBook?.relativePath).toBe(bookRel);
  });

  test('organizes a folder whose name ends in .M4B as a folder book rather than a standalone file', async () => {
    const srcBookRel = "Starship Bandits/Jonathan Yanez - Eon's Edge.M4B";
    const srcTrackRel = `${srcBookRel}/Eon's Edge.m4b`;
    const srcBookAbs = join(folderRoot, srcBookRel);
    mkdirSync(srcBookAbs, { recursive: true });
    writeFileSync(join(folderRoot, srcTrackRel), 'fake-m4b-audio-payload');
    writeFileSync(join(srcBookAbs, 'metadata.json'), JSON.stringify({ title: "Eon's Edge" }));

    const now = new Date().toISOString();
    conn.db
      .insert(books)
      .values({
        id: 'book-m4b-dir',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        relativePath: srcBookRel,
        title: "Eon's Edge",
        author: 'Jonathan Yanez',
        series: 'Starship Bandits',
        seriesIndex: '7',
        isSingleFile: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(tracks)
      .values({
        id: 'track-m4b-dir',
        bookId: 'book-m4b-dir',
        folderId: 'folder-1',
        relativePath: srcTrackRel,
        filename: "Eon's Edge.m4b",
        trackIndex: 0,
        durationSec: 120,
        sizeBytes: 22,
        mtimeMs: Date.now(),
        fingerprint: 'fp-m4b-dir',
        mimeType: 'audio/mp4',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const fakeConfig = { AUDIOBOOKS_DIR: folderRoot, DATA_DIR: tempDir } as AppConfig;
    const fakeEmbedder = {
      isBookActive: () => false,
      getJob: () => null,
    } as unknown as MetadataEmbedder;

    const internalPlan = await planOrganization(
      { db: conn.db, config: fakeConfig, embedder: fakeEmbedder },
      { scope: 'books', bookIds: ['book-m4b-dir'] }
    );

    expect(internalPlan.plan.items).toHaveLength(1);
    const planItem = internalPlan.plan.items[0]!;
    expect(planItem.currentPathKind).toBe('folder');
    expect(planItem.status).toBe('move');

    const finished: Array<{ status: string; message?: string }> = [];
    const execResult = await executeOrganizePlan({
      db: conn.db,
      sqlite: conn.sqlite,
      embedder: fakeEmbedder,
      internalPlan,
      onStartBook: () => {},
      onFinishBook: (res) => finished.push({ status: res.status, message: res.message }),
    });

    expect(execResult.succeededCount).toBe(1);
    expect(finished[0]?.status).toBe('succeeded');

    const updatedBook = conn.db.select().from(books).where(eq(books.id, 'book-m4b-dir')).get();
    const updatedTrack = conn.db.select().from(tracks).where(eq(tracks.id, 'track-m4b-dir')).get();

    expect(updatedBook).toBeDefined();
    expect(updatedTrack).toBeDefined();

    const finalBookAbs = join(folderRoot, updatedBook!.relativePath);
    const finalTrackAbs = join(folderRoot, updatedTrack!.relativePath);
    expect(statSync(finalBookAbs).isDirectory()).toBe(true);
    expect(statSync(finalTrackAbs).isFile()).toBe(true);
    expect(readFileSync(finalTrackAbs, 'utf8')).toBe('fake-m4b-audio-payload');
  });

  test('ignores non-primary (recycled/alternate) version tracks in status evaluation and organize planning', async () => {
    const now = new Date().toISOString();
    const orgFolderRel = 'Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings';
    const primaryTrackRel = `${orgFolderRel}/Draconic Core 01 - Beginnings.m4b`;
    const recycledTrackRel = `.recycle-bin/version-123/Draconic Core 01 - Beginnings.m4b`;

    mkdirSync(join(folderRoot, orgFolderRel), { recursive: true });
    writeFileSync(join(folderRoot, primaryTrackRel), 'opus-m4b-payload');

    // Case 1: Organized folder book with a recycled non-primary version track
    conn.db
      .insert(books)
      .values({
        id: 'book-folder-converted',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        relativePath: orgFolderRel,
        title: 'Beginnings',
        author: 'Sean Oswald',
        series: 'Draconic Core',
        seriesIndex: '1',
        isSingleFile: false,
        durationSec: 120,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(bookVersions)
      .values([
        {
          id: 'ver-primary-1',
          bookId: 'book-folder-converted',
          label: 'Opus 48k',
          format: 'm4b',
          isPrimary: true,
          trackCount: 1,
          totalSizeBytes: 16,
          durationSec: 120,
          createdFrom: 'convert',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'ver-trashed-1',
          bookId: 'book-folder-converted',
          label: 'Original M4B',
          format: 'm4b',
          isPrimary: false,
          trackCount: 1,
          totalSizeBytes: 32,
          durationSec: 120,
          createdFrom: 'scan',
          trashedAt: now,
          trashedRecycleDir: '.recycle-bin/version-123',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(tracks)
      .values([
        {
          id: 'track-primary-1',
          bookId: 'book-folder-converted',
          versionId: 'ver-primary-1',
          folderId: 'folder-1',
          relativePath: primaryTrackRel,
          filename: 'Draconic Core 01 - Beginnings.m4b',
          trackIndex: 0,
          durationSec: 120,
          sizeBytes: 16,
          mtimeMs: Date.now(),
          fingerprint: 'fp-primary-1',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'track-trashed-1',
          bookId: 'book-folder-converted',
          versionId: 'ver-trashed-1',
          folderId: 'folder-1',
          relativePath: recycledTrackRel,
          filename: 'Draconic Core 01 - Beginnings.m4b',
          trackIndex: 0,
          durationSec: 120,
          sizeBytes: 32,
          mtimeMs: Date.now(),
          fingerprint: 'fp-trashed-1',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // Case 2: Standalone single-file book with a recycled non-primary version track
    const singleFileRel = 'Standalone Book.m4b';
    writeFileSync(join(folderRoot, singleFileRel), 'standalone-opus-payload');

    conn.db
      .insert(books)
      .values({
        id: 'book-single-converted',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        relativePath: singleFileRel,
        title: 'Standalone Book',
        author: 'Jane Doe',
        isSingleFile: true,
        durationSec: 120,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(bookVersions)
      .values([
        {
          id: 'ver-primary-2',
          bookId: 'book-single-converted',
          label: 'Opus 48k',
          format: 'm4b',
          isPrimary: true,
          trackCount: 1,
          totalSizeBytes: 23,
          durationSec: 120,
          createdFrom: 'convert',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'ver-trashed-2',
          bookId: 'book-single-converted',
          label: 'Original M4B',
          format: 'm4b',
          isPrimary: false,
          trackCount: 1,
          totalSizeBytes: 40,
          durationSec: 120,
          createdFrom: 'scan',
          trashedAt: now,
          trashedRecycleDir: '.recycle-bin/version-456',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(tracks)
      .values([
        {
          id: 'track-primary-2',
          bookId: 'book-single-converted',
          versionId: 'ver-primary-2',
          folderId: 'folder-1',
          relativePath: singleFileRel,
          filename: 'Standalone Book.m4b',
          trackIndex: 0,
          durationSec: 120,
          sizeBytes: 23,
          mtimeMs: Date.now(),
          fingerprint: 'fp-primary-2',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'track-trashed-2',
          bookId: 'book-single-converted',
          versionId: 'ver-trashed-2',
          folderId: 'folder-1',
          relativePath: '.recycle-bin/version-456/Standalone Book.m4b',
          filename: 'Standalone Book.m4b',
          trackIndex: 0,
          durationSec: 120,
          sizeBytes: 40,
          mtimeMs: Date.now(),
          fingerprint: 'fp-trashed-2',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const folderBookRow = conn.db
      .select()
      .from(books)
      .where(eq(books.id, 'book-folder-converted'))
      .get()!;
    const statusMap = evaluateBooksOrganizationStatus(conn.db, [folderBookRow]);
    expect(statusMap.get('book-folder-converted')).toBe(true);

    const fakeConfig = { AUDIOBOOKS_DIR: folderRoot, DATA_DIR: tempDir } as AppConfig;
    const fakeEmbedder = {
      isBookActive: () => false,
      getJob: () => null,
    } as unknown as MetadataEmbedder;

    const internalPlan = await planOrganization(
      { db: conn.db, config: fakeConfig, embedder: fakeEmbedder },
      { scope: 'books', bookIds: ['book-folder-converted', 'book-single-converted'] }
    );

    const folderItem = internalPlan.plan.items.find((i) => i.bookId === 'book-folder-converted')!;
    expect(folderItem.status).toBe('unchanged');
    expect(folderItem.tracks).toHaveLength(1);
    expect(folderItem.tracks[0]!.trackId).toBe('track-primary-1');

    const singleItem = internalPlan.plan.items.find((i) => i.bookId === 'book-single-converted')!;
    expect(singleItem.currentPathKind).toBe('file');
    expect(singleItem.status).toBe('move');
    expect(singleItem.tracks).toHaveLength(1);
    expect(singleItem.tracks[0]!.trackId).toBe('track-primary-2');
  });

  test('promotes a standalone file book already living inside its target folder without false conflict', async () => {
    const now = new Date().toISOString();
    const targetDirRel = 'Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings';
    const fileRel = `${targetDirRel}/Draconic Core 01 - Beginnings.m4b`;

    mkdirSync(join(folderRoot, targetDirRel), { recursive: true });
    writeFileSync(join(folderRoot, fileRel), 'opus-m4b-payload');
    writeFileSync(join(folderRoot, targetDirRel, 'cover.jpg'), 'fake-cover');
    writeFileSync(
      join(folderRoot, targetDirRel, 'metadata.json'),
      JSON.stringify({ title: 'Beginnings' })
    );

    conn.db
      .insert(books)
      .values({
        id: 'book-standalone-in-target',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        relativePath: fileRel,
        title: 'Beginnings',
        author: 'Sean Oswald',
        series: 'Draconic Core',
        seriesIndex: '1',
        isSingleFile: true,
        durationSec: 120,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(tracks)
      .values({
        id: 'track-standalone-in-target',
        bookId: 'book-standalone-in-target',
        folderId: 'folder-1',
        relativePath: fileRel,
        filename: 'Draconic Core 01 - Beginnings.m4b',
        trackIndex: 0,
        durationSec: 120,
        sizeBytes: 16,
        mtimeMs: Date.now(),
        fingerprint: 'fp-standalone-in-target',
        mimeType: 'audio/mp4',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const fakeConfig = { AUDIOBOOKS_DIR: folderRoot, DATA_DIR: tempDir } as AppConfig;
    const fakeEmbedder = {
      isBookActive: () => false,
      getJob: () => null,
    } as unknown as MetadataEmbedder;

    const internalPlan = await planOrganization(
      { db: conn.db, config: fakeConfig, embedder: fakeEmbedder },
      { scope: 'book', bookId: 'book-standalone-in-target' }
    );

    expect(internalPlan.plan.items).toHaveLength(1);
    const planItem = internalPlan.plan.items[0]!;
    expect(planItem.currentPathKind).toBe('file');
    expect(planItem.status).toBe('move');
    expect(planItem.targetRelativePath).toBe(targetDirRel);

    const execResult = await executeOrganizePlan({
      db: conn.db,
      sqlite: conn.sqlite,
      embedder: fakeEmbedder,
      internalPlan,
      onStartBook: () => {},
      onFinishBook: () => {},
    });

    expect(execResult.succeededCount).toBe(1);
    const updatedBook = conn.db
      .select()
      .from(books)
      .where(eq(books.id, 'book-standalone-in-target'))
      .get()!;
    expect(updatedBook.relativePath).toBe(targetDirRel);
    expect(readFileSync(join(folderRoot, fileRel), 'utf8')).toBe('opus-m4b-payload');

    const statusMap = evaluateBooksOrganizationStatus(conn.db, [updatedBook]);
    expect(statusMap.get('book-standalone-in-target')).toBe(true);
  });
});
