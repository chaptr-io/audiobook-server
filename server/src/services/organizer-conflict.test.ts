import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import {
  books,
  bookSeries,
  bookVersions,
  libraries,
  libraryFolders,
  series,
  tracks,
} from '../db/schema';
import type { MetadataEmbedder } from './embedder';
import {
  describeBookPathConflict,
  ensureAncestorDirCasing,
  evaluateBooksOrganizationStatus,
  evictStaleCifsDentry,
  executeOrganizePlan,
  planOrganization,
} from './organizer';
import { ancestorContainsOnlyDescendantChain } from './organizer/fs-ops';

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
    expect(folderItem.seriesId).toBeNull();

    // When a book has a normalized series relation, planOrganization exposes its seriesId
    const SERIES_ID = '66666666-6666-4666-8666-666666666666';
    conn.db
      .insert(series)
      .values({
        id: SERIES_ID,
        name: 'Draconic Core',
        nameLower: 'draconic core',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    conn.db
      .insert(bookSeries)
      .values({
        bookId: 'book-folder-converted',
        seriesId: SERIES_ID,
        sequence: '1',
        position: 0,
      })
      .run();

    const planWithSeries = await planOrganization(
      { db: conn.db, config: fakeConfig, embedder: fakeEmbedder },
      { scope: 'books', bookIds: ['book-folder-converted', 'book-single-converted'] }
    );
    const seriesItem = planWithSeries.plan.items.find((i) => i.bookId === 'book-folder-converted')!;
    const standaloneItem = planWithSeries.plan.items.find(
      (i) => i.bookId === 'book-single-converted'
    )!;
    expect(seriesItem.seriesId).toBe(SERIES_ID);
    expect(standaloneItem.seriesId).toBeNull();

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

  test('merges destination folder when it only contains leftover non-audio companion files', async () => {
    const now = new Date().toISOString();
    const srcDirRel = "Glynn Stewart/Peacekeepers of Sol 01 - Raven's Peace";
    const srcTrackRel = `${srcDirRel}/Peacekeepers of Sol 01 - Raven's Peace.m4b`;
    const dstDirRel = "Glynn Stewart/Peacekeepers of Sol/Peacekeepers of Sol 01 - Raven's Peace";
    const dstTrackRel = `${dstDirRel}/Peacekeepers of Sol 01 - Raven's Peace.m4b`;

    mkdirSync(join(folderRoot, srcDirRel), { recursive: true });
    writeFileSync(join(folderRoot, srcTrackRel), 'primary-audio-payload');
    writeFileSync(join(folderRoot, srcDirRel, 'cover.jpg'), 'source-cover');

    // Leftover companion-only destination folder
    mkdirSync(join(folderRoot, dstDirRel), { recursive: true });
    writeFileSync(join(folderRoot, dstDirRel, 'cover.jpg'), 'stale-dest-cover');
    writeFileSync(join(folderRoot, dstDirRel, 'metadata.json'), '{"stale":true}');
    writeFileSync(join(folderRoot, dstDirRel, "Raven's Peace.nfo"), '<nfo/>');
    writeFileSync(join(folderRoot, dstDirRel, "Raven's Peace.cue"), 'TITLE "Raven"');

    conn.db
      .insert(books)
      .values({
        id: 'book-companion-dst',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        relativePath: srcDirRel,
        title: "Raven's Peace",
        author: 'Glynn Stewart',
        series: 'Peacekeepers of Sol',
        seriesIndex: '1',
        isSingleFile: false,
        durationSec: 120,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(tracks)
      .values({
        id: 'track-companion-dst',
        bookId: 'book-companion-dst',
        folderId: 'folder-1',
        relativePath: srcTrackRel,
        filename: "Peacekeepers of Sol 01 - Raven's Peace.m4b",
        trackIndex: 0,
        durationSec: 120,
        sizeBytes: 21,
        mtimeMs: Date.now(),
        fingerprint: 'fp-companion-dst',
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
      { scope: 'book', bookId: 'book-companion-dst' }
    );

    expect(internalPlan.plan.items).toHaveLength(1);
    const planItem = internalPlan.plan.items[0]!;
    expect(planItem.status).toBe('move');
    expect(planItem.targetRelativePath).toBe(dstDirRel);
    expect(planItem.warnings.some((w) => w.includes('leftover non-audio files'))).toBe(true);

    const execResult = await executeOrganizePlan({
      db: conn.db,
      sqlite: conn.sqlite,
      embedder: fakeEmbedder,
      internalPlan,
      onStartBook: () => {},
      onFinishBook: () => {},
    });

    expect(execResult.succeededCount).toBe(1);
    expect(existsSync(join(folderRoot, srcDirRel))).toBe(false);
    expect(readFileSync(join(folderRoot, dstTrackRel), 'utf8')).toBe('primary-audio-payload');
    // Source file wins on collision
    expect(readFileSync(join(folderRoot, dstDirRel, 'cover.jpg'), 'utf8')).toBe('source-cover');
    // Non-colliding companion files from destination are preserved
    expect(readFileSync(join(folderRoot, dstDirRel, "Raven's Peace.nfo"), 'utf8')).toBe('<nfo/>');
    expect(readFileSync(join(folderRoot, dstDirRel, 'metadata.json'), 'utf8')).toBe(
      '{"stale":true}'
    );
  });

  test('still conflicts when destination folder contains an audio file or unrecognized file', async () => {
    const now = new Date().toISOString();
    const srcDirRel = 'Glynn Stewart/Unorganized Book';
    const srcTrackRel = `${srcDirRel}/Unorganized Book.m4b`;
    const dstDirRel = 'Glynn Stewart/Some Series/Some Series 01 - Unorganized Book';

    mkdirSync(join(folderRoot, srcDirRel), { recursive: true });
    writeFileSync(join(folderRoot, srcTrackRel), 'primary-audio-payload');

    mkdirSync(join(folderRoot, dstDirRel), { recursive: true });
    writeFileSync(join(folderRoot, dstDirRel, 'other-audio.m4b'), 'existing-audio');

    conn.db
      .insert(books)
      .values({
        id: 'book-conflict-audio-dst',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        relativePath: srcDirRel,
        title: 'Unorganized Book',
        author: 'Glynn Stewart',
        series: 'Some Series',
        seriesIndex: '1',
        isSingleFile: false,
        durationSec: 120,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(tracks)
      .values({
        id: 'track-conflict-audio-dst',
        bookId: 'book-conflict-audio-dst',
        folderId: 'folder-1',
        relativePath: srcTrackRel,
        filename: 'Unorganized Book.m4b',
        trackIndex: 0,
        durationSec: 120,
        sizeBytes: 21,
        mtimeMs: Date.now(),
        fingerprint: 'fp-conflict-audio-dst',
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

    const audioPlan = await planOrganization(
      { db: conn.db, config: fakeConfig, embedder: fakeEmbedder },
      { scope: 'book', bookId: 'book-conflict-audio-dst' }
    );
    expect(audioPlan.plan.items[0]!.status).toBe('conflict');
    expect(audioPlan.plan.items[0]!.reason).toContain('untracked files');
    expect(audioPlan.plan.items[0]!.reason).toContain(dstDirRel);

    // Replace audio file with an unrecognized user file (.epub) -> still conflict
    rmSync(join(folderRoot, dstDirRel, 'other-audio.m4b'));
    writeFileSync(join(folderRoot, dstDirRel, 'book.epub'), 'ebook-bytes');

    const epubPlan = await planOrganization(
      { db: conn.db, config: fakeConfig, embedder: fakeEmbedder },
      { scope: 'book', bookId: 'book-conflict-audio-dst' }
    );
    expect(epubPlan.plan.items[0]!.status).toBe('conflict');
    expect(epubPlan.plan.items[0]!.reason).toContain('untracked files');
    expect(epubPlan.plan.items[0]!.reason).toContain(dstDirRel);
  });

  test('explains intra-batch organizer conflicts with overlap relation and conflicting path', async () => {
    const now = new Date().toISOString();
    const srcA = 'Unsorted/Book A';
    const srcB = 'Unsorted/Book B';
    mkdirSync(join(folderRoot, srcA), { recursive: true });
    mkdirSync(join(folderRoot, srcB), { recursive: true });
    writeFileSync(join(folderRoot, srcA, 'track.m4b'), 'audio-a');
    writeFileSync(join(folderRoot, srcB, 'track.m4b'), 'audio-b');

    conn.db
      .insert(books)
      .values([
        {
          id: 'book-batch-parent',
          libraryId: 'lib-1',
          folderId: 'folder-1',
          relativePath: srcA,
          title: "The Android's Dream",
          author: 'John Scalzi',
          series: null,
          seriesIndex: null,
          durationSec: 120,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'book-batch-child',
          libraryId: 'lib-1',
          folderId: 'folder-1',
          relativePath: srcB,
          title: 'Judge Sn Goes Golfing',
          author: 'John Scalzi',
          series: "The Android's Dream",
          seriesIndex: '1.5',
          durationSec: 60,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(tracks)
      .values([
        {
          id: 'track-batch-parent',
          bookId: 'book-batch-parent',
          trackIndex: 0,
          relativePath: `${srcA}/track.m4b`,
          filename: 'track.m4b',
          mimeType: 'audio/mp4',
          durationSec: 120,
          sizeBytes: 7,
          mtimeMs: 1,
          fingerprint: 'fp-batch-parent',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'track-batch-child',
          bookId: 'book-batch-child',
          trackIndex: 0,
          relativePath: `${srcB}/track.m4b`,
          filename: 'track.m4b',
          mimeType: 'audio/mp4',
          durationSec: 60,
          sizeBytes: 7,
          mtimeMs: 1,
          fingerprint: 'fp-batch-child',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const fakeConfig = { AUDIOBOOKS_DIR: folderRoot, DATA_DIR: tempDir } as AppConfig;
    const fakeEmbedder = {
      isBookActive: () => false,
      getJob: () => null,
    } as unknown as MetadataEmbedder;

    const batchPlan = await planOrganization(
      { db: conn.db, config: fakeConfig, embedder: fakeEmbedder },
      { scope: 'books', bookIds: ['book-batch-parent', 'book-batch-child'] }
    );

    const parentItem = batchPlan.plan.items.find((it) => it.bookId === 'book-batch-parent');
    const childItem = batchPlan.plan.items.find((it) => it.bookId === 'book-batch-child');
    expect(parentItem?.status).toBe('conflict');
    expect(parentItem?.reason).toContain('would contain "Judge Sn Goes Golfing"\'s target folder');
    expect(childItem?.status).toBe('conflict');
    expect(childItem?.reason).toContain(
      "is nested inside \"The Android's Dream\"'s target folder (John Scalzi/The Android's Dream)"
    );
  });

  test('rewrites non-primary .versions track relativePath in SQLite when organizing a folder book', async () => {
    const now = new Date().toISOString();
    const srcDirRel = "Glynn Stewart/Peacekeepers of Sol 01 - Raven's Peace";
    const srcPrimaryRel = `${srcDirRel}/Peacekeepers of Sol 01 - Raven's Peace.m4b`;
    const srcAltRel = `${srcDirRel}/.versions/ver-alt-1/Peacekeepers of Sol 01 - Raven's Peace.m4b`;
    const dstDirRel = "Glynn Stewart/Peacekeepers of Sol/Peacekeepers of Sol 01 - Raven's Peace";
    const dstAltRel = `${dstDirRel}/.versions/ver-alt-1/Peacekeepers of Sol 01 - Raven's Peace.m4b`;

    mkdirSync(join(folderRoot, srcDirRel, '.versions', 'ver-alt-1'), { recursive: true });
    writeFileSync(join(folderRoot, srcPrimaryRel), 'primary-opus-payload');
    writeFileSync(join(folderRoot, srcAltRel), 'original-aac-payload');

    conn.db
      .insert(books)
      .values({
        id: 'book-multiver-move',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        relativePath: srcDirRel,
        title: "Raven's Peace",
        author: 'Glynn Stewart',
        series: 'Peacekeepers of Sol',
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
          id: 'ver-prim-move',
          bookId: 'book-multiver-move',
          label: 'OPUS 48k',
          format: 'm4b',
          isPrimary: true,
          trackCount: 1,
          totalSizeBytes: 20,
          durationSec: 120,
          createdFrom: 'convert',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'ver-alt-1',
          bookId: 'book-multiver-move',
          label: 'Original',
          format: 'm4b',
          isPrimary: false,
          trackCount: 1,
          totalSizeBytes: 20,
          durationSec: 120,
          createdFrom: 'scan',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(tracks)
      .values([
        {
          id: 'track-prim-move',
          bookId: 'book-multiver-move',
          versionId: 'ver-prim-move',
          folderId: 'folder-1',
          relativePath: srcPrimaryRel,
          filename: "Peacekeepers of Sol 01 - Raven's Peace.m4b",
          trackIndex: 0,
          durationSec: 120,
          sizeBytes: 20,
          mtimeMs: Date.now(),
          fingerprint: 'fp-prim-move',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'track-alt-move',
          bookId: 'book-multiver-move',
          versionId: 'ver-alt-1',
          folderId: 'folder-1',
          relativePath: srcAltRel,
          filename: "Peacekeepers of Sol 01 - Raven's Peace.m4b",
          trackIndex: 0,
          durationSec: 120,
          sizeBytes: 20,
          mtimeMs: Date.now(),
          fingerprint: 'fp-alt-move',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const fakeConfig = { AUDIOBOOKS_DIR: folderRoot, DATA_DIR: tempDir } as AppConfig;
    const fakeEmbedder = {
      isBookActive: () => false,
      getJob: () => null,
    } as unknown as MetadataEmbedder;

    const internalPlan = await planOrganization(
      { db: conn.db, config: fakeConfig, embedder: fakeEmbedder },
      { scope: 'book', bookId: 'book-multiver-move' }
    );
    expect(internalPlan.plan.items[0]!.status).toBe('move');

    const execResult = await executeOrganizePlan({
      db: conn.db,
      sqlite: conn.sqlite,
      embedder: fakeEmbedder,
      internalPlan,
      onStartBook: () => {},
      onFinishBook: () => {},
    });
    expect(execResult.succeededCount).toBe(1);

    const altTrackAfter = conn.db
      .select()
      .from(tracks)
      .where(eq(tracks.id, 'track-alt-move'))
      .get()!;
    expect(altTrackAfter.relativePath).toBe(dstAltRel);
    expect(readFileSync(join(folderRoot, dstAltRel), 'utf8')).toBe('original-aac-payload');
  });
});

describe('ancestorContainsOnlyDescendantChain', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'audiobook-ancestor-chain-test-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test('returns true for exact-case single-child descendant chain', () => {
    const ancestor = join(tempDir, 'Lisa Jewell', 'None of This Is True');
    const descendant = join(ancestor, 'None of This Is True Book 01');
    mkdirSync(descendant, { recursive: true });

    expect(ancestorContainsOnlyDescendantChain(ancestor, descendant)).toBe(true);
  });

  test('returns true when ancestor path differs only in case but resolves to the same directory', () => {
    const actualAncestor = join(tempDir, 'Lisa Jewell', 'None of This is True');
    const descendant = join(actualAncestor, 'None of This Is True Book 01');
    mkdirSync(descendant, { recursive: true });

    // Simulate case-insensitive filesystem where the target-cased path resolves to the same inode
    const targetCasedAncestor = join(tempDir, 'Lisa Jewell', 'None of This Is True');
    symlinkSync(actualAncestor, targetCasedAncestor);

    expect(ancestorContainsOnlyDescendantChain(targetCasedAncestor, descendant)).toBe(true);
  });

  test('returns true when ancestor also contains only leftover companion files alongside the descendant', () => {
    const ancestor = join(tempDir, 'Lisa Jewell', 'None of This Is True');
    const descendant = join(ancestor, 'None of This Is True Book 01');
    mkdirSync(descendant, { recursive: true });
    writeFileSync(join(ancestor, 'cover.jpg'), 'img');
    writeFileSync(join(ancestor, '.DS_Store'), 'junk');

    expect(ancestorContainsOnlyDescendantChain(ancestor, descendant)).toBe(true);
  });

  test('returns false when ancestor contains unrelated audio or sibling folders', () => {
    const ancestor = join(tempDir, 'Lisa Jewell', 'None of This Is True');
    const descendant = join(ancestor, 'None of This Is True Book 01');
    mkdirSync(descendant, { recursive: true });
    writeFileSync(join(ancestor, 'other.mp3'), 'audio');

    expect(ancestorContainsOnlyDescendantChain(ancestor, descendant)).toBe(false);
  });

  test('returns false on case-sensitive filesystem when case-differing ancestor is a separate directory', () => {
    const actualAncestor = join(tempDir, 'Lisa Jewell', 'None of This is True');
    const descendant = join(actualAncestor, 'None of This Is True Book 01');
    mkdirSync(descendant, { recursive: true });

    const separateAncestor = join(tempDir, 'Lisa Jewell', 'None of This Is True');
    mkdirSync(join(separateAncestor, 'None of This Is True Book 01'), { recursive: true });

    expect(ancestorContainsOnlyDescendantChain(separateAncestor, descendant)).toBe(false);
  });
});
