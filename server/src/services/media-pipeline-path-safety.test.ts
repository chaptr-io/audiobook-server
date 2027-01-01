import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../config';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import { setInboxConfig } from '../lib/app-settings';
import { copyPathRecursiveWithProgress } from '../lib/file-transfer';
import { deleteInboxItemsAsync } from './inbox/delete';
import { resolveInboxUploadTarget } from './inbox/upload';

describe('media pipeline — inbox and copy path & symlink safety', () => {
  let conn: DatabaseConnection;
  let rootDir: string;
  let inboxDir: string;
  let outsideDir: string;
  let config: AppConfig;

  beforeEach(() => {
    conn = createDatabase(':memory:');
    runMigrations(conn.db);
    rootDir = mkdtempSync(join(tmpdir(), 'abs-wave2-media-'));
    inboxDir = join(rootDir, 'inbox');
    outsideDir = join(rootDir, 'outside');
    mkdirSync(inboxDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    config = {
      audiobooksDir: join(rootDir, 'library'),
      coversDir: join(rootDir, 'covers'),
      dataDir: rootDir,
      databasePath: ':memory:',
      backupsDir: join(rootDir, 'backups'),
    } as unknown as AppConfig;
    setInboxConfig(conn.db, config, { inboxPath: inboxDir });
  });

  afterEach(() => {
    conn.sqlite.close();
    rmSync(rootDir, { recursive: true, force: true });
  });

  test('deleteInboxItemsAsync blocks symlink escapes and .recycle-bin targeting', async () => {
    writeFileSync(join(outsideDir, 'secret.mp3'), 'OUTSIDE-DATA');
    symlinkSync(outsideDir, join(inboxDir, 'escape-link'));
    mkdirSync(join(inboxDir, '.recycle-bin/item-1'), { recursive: true });
    writeFileSync(join(inboxDir, '.recycle-bin/item-1/a.mp3'), 'RECYCLED');

    const deps = { db: conn.db, config };

    await expect(
      deleteInboxItemsAsync(deps, [{ sourceRelativePath: 'escape-link', sourceKind: 'folder' }], {
        mode: 'permanent',
      })
    ).rejects.toThrow(/escapes inbox root|symlink/i);

    await expect(
      deleteInboxItemsAsync(
        deps,
        [{ sourceRelativePath: 'escape-link/secret.mp3', sourceKind: 'file' }],
        { mode: 'permanent' }
      )
    ).rejects.toThrow(/escapes inbox root/i);

    await expect(
      deleteInboxItemsAsync(deps, [{ sourceRelativePath: '.recycle-bin', sourceKind: 'folder' }], {
        mode: 'permanent',
      })
    ).rejects.toThrow(/recycle bin/i);

    // Neither outside file nor .recycle-bin contents were touched
    expect(readFileSync(join(outsideDir, 'secret.mp3'), 'utf8')).toBe('OUTSIDE-DATA');
    expect(existsSync(join(inboxDir, '.recycle-bin/item-1/a.mp3'))).toBe(true);
  });

  test('resolveInboxUploadTarget blocks symlink escapes and .recycle-bin uploads', () => {
    symlinkSync(outsideDir, join(inboxDir, 'escape-dir'));

    expect(() => resolveInboxUploadTarget(inboxDir, 'escape-dir/evil.m4b')).toThrow(
      /escapes the configured inbox folder/i
    );
    expect(() => resolveInboxUploadTarget(inboxDir, '.recycle-bin/evil.m4b')).toThrow(
      /recycle bin/i
    );
  });

  test('copyPathRecursiveWithProgress preserves safe in-root symlinks and rejects escaping symlinks', async () => {
    const srcBook = join(rootDir, 'src-book');
    const dstBook = join(rootDir, 'dst-book');
    mkdirSync(srcBook, { recursive: true });
    writeFileSync(join(srcBook, 'track.m4b'), 'AUDIO');
    symlinkSync('track.m4b', join(srcBook, 'alias.m4b'));

    await copyPathRecursiveWithProgress(srcBook, dstBook);
    expect(readFileSync(join(dstBook, 'track.m4b'), 'utf8')).toBe('AUDIO');
    expect(lstatSync(join(dstBook, 'alias.m4b')).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(dstBook, 'alias.m4b'))).toBe('track.m4b');

    // Escaping symlink must fail before copy completes
    const srcEvil = join(rootDir, 'src-evil');
    const dstEvil = join(rootDir, 'dst-evil');
    mkdirSync(srcEvil, { recursive: true });
    writeFileSync(join(outsideDir, 'secret.txt'), 'SECRET');
    symlinkSync(join(outsideDir, 'secret.txt'), join(srcEvil, 'leak.txt'));

    await expect(copyPathRecursiveWithProgress(srcEvil, dstEvil)).rejects.toThrow(
      /escaping symlink/i
    );
  });
});
