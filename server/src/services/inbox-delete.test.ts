import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../config';
import { createDatabase, runMigrations } from '../db';
import { libraries, recycledInboxItems } from '../db/schema';
import { setInboxConfig } from '../lib/app-settings';
import { deleteInboxItemsAsync, InboxValidationError, listInboxBookRelativePaths } from './inbox';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-delete-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function createTestEnv() {
  const root = makeTempDir();
  const inboxDir = join(root, 'inbox');
  const dataDir = join(root, 'data');
  mkdirSync(inboxDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });

  const dbPath = join(dataDir, 'test.sqlite');
  const { db, sqlite } = createDatabase(dbPath);
  runMigrations(db);
  const config = {
    INBOX_DIR: inboxDir,
  } as unknown as AppConfig;

  setInboxConfig(db, config, { inboxPath: inboxDir });

  return { root, inboxDir, db, sqlite, config };
}

describe('deleteInboxItemsAsync', () => {
  test('deletes a folder-based audiobook and cleans up empty ancestor dirs while preserving library-named subfolder', async () => {
    const { inboxDir, db, sqlite, config } = createTestEnv();
    try {
      db.insert(libraries)
        .values({
          id: 'lib-scifi',
          name: 'Sci-Fi',
          icon: 'book',
          displayOrder: 0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .run();

      const libSubfolder = join(inboxDir, 'Sci-Fi');
      const authorDir = join(libSubfolder, 'Frank Herbert');
      const bookDir = join(authorDir, 'Dune');
      mkdirSync(bookDir, { recursive: true });
      writeFileSync(join(bookDir, '01.m4b'), 'audio');
      writeFileSync(join(bookDir, 'cover.jpg'), 'img');

      const result = await deleteInboxItemsAsync({ config, db }, [
        { sourceRelativePath: 'Sci-Fi/Frank Herbert/Dune', sourceKind: 'folder' },
      ]);

      expect(result.mode).toBe('recycle_bin');
      expect(result.deletedCount).toBe(1);
      expect(result.deletedPaths).toEqual(['Sci-Fi/Frank Herbert/Dune']);
      expect(result.recycledIds.length).toBe(1);
      expect(existsSync(bookDir)).toBe(false);
      expect(existsSync(authorDir)).toBe(false);
      // Library-named routing subfolder should be preserved
      expect(existsSync(libSubfolder)).toBe(true);
      // Files should be in hidden .recycle-bin/<id>/Dune and ignored by inbox listing
      const binFolder = join(inboxDir, '.recycle-bin', result.recycledIds[0]!, 'Dune');
      expect(existsSync(join(binFolder, '01.m4b'))).toBe(true);
      expect(existsSync(join(binFolder, 'cover.jpg'))).toBe(true);
      expect((await listInboxBookRelativePaths({ config, db })).bookPaths).toEqual([]);
      const rows = db.select().from(recycledInboxItems).all();
      expect(rows.length).toBe(1);
      expect(rows[0]?.originalRelativePath).toBe('Sci-Fi/Frank Herbert/Dune');
    } finally {
      sqlite.close();
    }
  });

  test('deletes a single-file audiobook and its matching sidecar files without touching siblings', async () => {
    const { inboxDir, db, sqlite, config } = createTestEnv();
    try {
      const bookFile = join(inboxDir, 'Standalone.m4b');
      const metaFile = join(inboxDir, 'Standalone.metadata.json');
      const cueFile = join(inboxDir, 'Standalone.cue');
      const coverFile = join(inboxDir, 'Standalone.jpg');
      const siblingFile = join(inboxDir, 'KeepMe.m4b');

      writeFileSync(bookFile, 'audio');
      writeFileSync(metaFile, '{}');
      writeFileSync(cueFile, 'cue');
      writeFileSync(coverFile, 'img');
      writeFileSync(siblingFile, 'keep');

      const result = await deleteInboxItemsAsync({ config, db }, [
        {
          sourceRelativePath: 'Standalone.m4b',
          sourceKind: 'file',
          title: 'Standalone Book',
          author: 'Jane Doe',
          durationSec: 1200,
        },
      ]);

      expect(result.mode).toBe('recycle_bin');
      expect(result.deletedCount).toBe(1);
      expect(result.recycledIds.length).toBe(1);
      expect(existsSync(bookFile)).toBe(false);
      expect(existsSync(metaFile)).toBe(false);
      expect(existsSync(cueFile)).toBe(false);
      expect(existsSync(coverFile)).toBe(false);
      expect(existsSync(siblingFile)).toBe(true);

      const binDir = join(inboxDir, '.recycle-bin', result.recycledIds[0]!);
      expect(existsSync(join(binDir, 'Standalone.m4b'))).toBe(true);
      expect(existsSync(join(binDir, 'Standalone.metadata.json'))).toBe(true);
      expect(existsSync(join(binDir, 'Standalone.cue'))).toBe(true);
      expect(existsSync(join(binDir, 'Standalone.jpg'))).toBe(true);
    } finally {
      sqlite.close();
    }
  });

  test('permanently deletes files without creating Recycle Bin entries when mode is permanent', async () => {
    const { inboxDir, db, sqlite, config } = createTestEnv();
    try {
      const bookDir = join(inboxDir, 'Temp Book');
      mkdirSync(bookDir, { recursive: true });
      writeFileSync(join(bookDir, '01.mp3'), 'audio');

      const result = await deleteInboxItemsAsync(
        { config, db },
        [{ sourceRelativePath: 'Temp Book', sourceKind: 'folder' }],
        { mode: 'permanent' }
      );

      expect(result.mode).toBe('permanent');
      expect(result.deletedCount).toBe(1);
      expect(result.recycledIds).toEqual([]);
      expect(existsSync(bookDir)).toBe(false);
      expect(existsSync(join(inboxDir, '.recycle-bin'))).toBe(false);
      expect(db.select().from(recycledInboxItems).all().length).toBe(0);
    } finally {
      sqlite.close();
    }
  });

  test('rejects path traversal attempts', async () => {
    const { db, sqlite, config } = createTestEnv();
    try {
      await expect(
        deleteInboxItemsAsync({ config, db }, [
          { sourceRelativePath: '../outside', sourceKind: 'folder' },
        ])
      ).rejects.toThrow(InboxValidationError);
    } finally {
      sqlite.close();
    }
  });

  test('deleteInboxItemsAsync moves folders to recycle bin using preValidatedContext without blocking', async () => {
    const { db, sqlite, config, inboxDir } = createTestEnv();
    try {
      const bookDir = join(inboxDir, 'AsyncBook');
      mkdirSync(bookDir, { recursive: true });
      writeFileSync(join(bookDir, '01.mp3'), 'audio');

      const result = await deleteInboxItemsAsync(
        { config, db },
        [{ sourceRelativePath: 'AsyncBook', sourceKind: 'folder', title: 'AsyncBook' }],
        {
          mode: 'recycle_bin',
          preValidatedContext: {
            inboxRoot: inboxDir,
            libraryNormNames: new Set(),
          },
        }
      );

      expect(result.deletedCount).toBe(1);
      expect(result.recycledIds).toHaveLength(1);
      expect(existsSync(bookDir)).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  test('preserves sibling ebook files when recycling or permanently deleting an audiobook folder', async () => {
    const { db, sqlite, config, inboxDir } = createTestEnv();
    try {
      // 1. Async recycle_bin mode
      const sharedRecycleDir = join(inboxDir, 'Shared Recycle Book');
      mkdirSync(join(sharedRecycleDir, 'CD1'), { recursive: true });
      writeFileSync(join(sharedRecycleDir, 'CD1', '01.mp3'), 'audio');
      writeFileSync(join(sharedRecycleDir, 'cover.jpg'), 'img');
      writeFileSync(join(sharedRecycleDir, 'Book.epub'), 'epub');

      const recycleRes = await deleteInboxItemsAsync({ config, db }, [
        { sourceRelativePath: 'Shared Recycle Book', sourceKind: 'folder' },
      ]);
      expect(recycleRes.deletedCount).toBe(1);
      expect(recycleRes.recycledIds).toHaveLength(1);
      expect(existsSync(join(sharedRecycleDir, 'CD1', '01.mp3'))).toBe(false);
      expect(existsSync(join(sharedRecycleDir, 'CD1'))).toBe(false);
      expect(existsSync(join(sharedRecycleDir, 'cover.jpg'))).toBe(false);
      expect(existsSync(join(sharedRecycleDir, 'Book.epub'))).toBe(true);
      const binFolder = join(
        inboxDir,
        '.recycle-bin',
        recycleRes.recycledIds[0]!,
        'Shared Recycle Book'
      );
      expect(existsSync(join(binFolder, 'CD1', '01.mp3'))).toBe(true);
      expect(existsSync(join(binFolder, 'Book.epub'))).toBe(false);

      // 2. Async permanent mode
      const sharedPermDir = join(inboxDir, 'Shared Perm Book');
      mkdirSync(sharedPermDir, { recursive: true });
      writeFileSync(join(sharedPermDir, '01.m4b'), 'audio');
      writeFileSync(join(sharedPermDir, 'Book.epub'), 'epub');

      const permRes = await deleteInboxItemsAsync(
        { config, db },
        [{ sourceRelativePath: 'Shared Perm Book', sourceKind: 'folder' }],
        {
          mode: 'permanent',
          preValidatedContext: {
            inboxRoot: inboxDir,
            libraryNormNames: new Set(),
          },
        }
      );
      expect(permRes.deletedCount).toBe(1);
      expect(existsSync(join(sharedPermDir, '01.m4b'))).toBe(false);
      expect(existsSync(join(sharedPermDir, 'Book.epub'))).toBe(true);
    } finally {
      sqlite.close();
    }
  });

  test('deleteInboxItemsAsync records binRelativePath including item basename matching sync delete', async () => {
    const { db, sqlite, config, inboxDir } = createTestEnv();
    try {
      const singleFile = join(inboxDir, 'Solo Book.m4b');
      writeFileSync(singleFile, 'audio-bytes');

      const res = await deleteInboxItemsAsync(
        { config, db },
        [{ sourceRelativePath: 'Solo Book.m4b', sourceKind: 'file', title: 'Solo Book' }],
        {
          mode: 'recycle_bin',
          preValidatedContext: {
            inboxRoot: inboxDir,
            libraryNormNames: new Set(),
          },
        }
      );

      expect(res.deletedCount).toBe(1);
      expect(res.recycledIds.length).toBe(1);
      const row = db
        .select()
        .from(recycledInboxItems)
        .all()
        .find((r) => r.id === res.recycledIds[0]);
      expect(row).toBeTruthy();
      expect(row!.binRelativePath).toBe(`.recycle-bin/${res.recycledIds[0]!}/Solo Book.m4b`);
      expect(existsSync(join(inboxDir, row!.binRelativePath))).toBe(true);
    } finally {
      sqlite.close();
    }
  });
});
