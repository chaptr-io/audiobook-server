import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  mkdtempSync,
  mkdirSync,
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
import { createDatabase, runMigrations, type DatabaseConnection } from '../db';
import { books, libraries, libraryFolders, tracks } from '../db/schema';
import {
  describeBookPathConflict,
  ensureAncestorDirCasing,
  evictStaleCifsDentry,
  executeOrganizePlan,
  planOrganization,
} from './organizer';
import type { AppConfig } from '../config';
import type { MetadataEmbedder } from './embedder';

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
    ).rejects.toThrow("Filesystem did not apply case-only directory rename 'Xkarnation' -> 'XKarnation'");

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

    const internalPlan = planOrganization(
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
    const updatedTrack = conn.db
      .select()
      .from(tracks)
      .where(eq(tracks.id, 'track-m4b-dir'))
      .get();

    expect(updatedBook).toBeDefined();
    expect(updatedTrack).toBeDefined();

    const finalBookAbs = join(folderRoot, updatedBook!.relativePath);
    const finalTrackAbs = join(folderRoot, updatedTrack!.relativePath);
    expect(statSync(finalBookAbs).isDirectory()).toBe(true);
    expect(statSync(finalTrackAbs).isFile()).toBe(true);
    expect(readFileSync(finalTrackAbs, 'utf8')).toBe('fake-m4b-audio-payload');
  });
});
