import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../config';
import { moveFileSafe } from '../lib/file-transfer';
import { applyPendingRestoreIfPresent } from './backup/restore';

describe('media pipeline — atomic file moves & backup restore staging', () => {
  let rootDir: string;

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'abs-wave3-media-'));
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  test('moveFileSafe moves file cleanly and leaves no temp files behind', async () => {
    const src = join(rootDir, 'src.m4b');
    const destDir = join(rootDir, 'dest');
    const dest = join(destDir, 'dst.m4b');
    writeFileSync(src, 'AUDIO-PAYLOAD-123');

    await moveFileSafe(src, dest);
    expect(existsSync(src)).toBe(false);
    expect(readFileSync(dest, 'utf8')).toBe('AUDIO-PAYLOAD-123');
  });

  test('applyPendingRestoreIfPresent stages DB and covers safely and cleans up pending dir', () => {
    const dataDir = join(rootDir, 'data');
    const backupsDir = join(rootDir, 'backups');
    const coversDir = join(dataDir, 'covers');
    const coverThumbsDir = join(coversDir, 'thumbs');
    const dbPath = join(dataDir, 'audiobooks.sqlite');
    const pendingDir = join(backupsDir, '.pending-restore');

    mkdirSync(coverThumbsDir, { recursive: true });
    mkdirSync(join(pendingDir, 'covers/authors'), { recursive: true });

    // Existing live DB + WAL + SHM + cover
    writeFileSync(dbPath, 'OLD-DB');
    writeFileSync(`${dbPath}-wal`, 'OLD-WAL');
    writeFileSync(`${dbPath}-shm`, 'OLD-SHM');
    writeFileSync(join(coversDir, 'old.jpg'), 'OLD-COVER');

    // Pending restore DB + covers
    writeFileSync(join(pendingDir, 'audiobooks.sqlite'), 'NEW-DB');
    writeFileSync(join(pendingDir, 'covers/book-1.jpg'), 'NEW-COVER');
    writeFileSync(join(pendingDir, 'covers/authors/auth-1.jpg'), 'NEW-AUTHOR');

    const config = {
      dataDir,
      backupsDir,
      coversDir,
      coverThumbsDir,
      databasePath: dbPath,
    } as unknown as AppConfig;

    const applied = applyPendingRestoreIfPresent(config);
    expect(applied).toBe(true);
    expect(readFileSync(dbPath, 'utf8')).toBe('NEW-DB');
    expect(existsSync(`${dbPath}-wal`)).toBe(false);
    expect(existsSync(`${dbPath}-shm`)).toBe(false);
    expect(existsSync(join(coversDir, 'old.jpg'))).toBe(false);
    expect(readFileSync(join(coversDir, 'book-1.jpg'), 'utf8')).toBe('NEW-COVER');
    expect(readFileSync(join(coversDir, 'authors/auth-1.jpg'), 'utf8')).toBe('NEW-AUTHOR');
    expect(existsSync(pendingDir)).toBe(false);
    expect(existsSync(`${coversDir}.restore-tmp`)).toBe(false);
  });
});
