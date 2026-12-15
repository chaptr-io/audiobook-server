import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  archiveBookCover,
  cleanupAllCoverHistory,
  cleanupBookCoverHistory,
  hasArchivedBookCover,
  isValidCoverHash,
  resolveArchivedBookCoverPath,
} from './cover-history';

const tempDirs: string[] = [];

function createTempCoversDir(): string {
  const dir = join(
    tmpdir(),
    `cover-history-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  mkdirSync(dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('cover-history', () => {
  const bookId = '11111111-1111-4111-8111-111111111111';
  const hashA = 'abcdef0123456789';
  const hashB = '9876543210fedcba';

  test('validates cover hashes and rejects path traversal', () => {
    expect(isValidCoverHash(hashA)).toBe(true);
    expect(isValidCoverHash('short')).toBe(false);
    expect(isValidCoverHash('../escape1234')).toBe(false);
    expect(isValidCoverHash(null)).toBe(false);

    const coversDir = createTempCoversDir();
    expect(resolveArchivedBookCoverPath(coversDir, '../bad', hashA)).toBeNull();
    expect(resolveArchivedBookCoverPath(coversDir, bookId, '../bad')).toBeNull();
    expect(resolveArchivedBookCoverPath(coversDir, bookId, hashA)).toBe(
      join(coversDir, 'history', bookId, `${hashA}.jpg`)
    );
  });

  test('archives cover snapshots, deduplicates, and cleans up', () => {
    const coversDir = createTempCoversDir();
    const coverFilename = `${bookId}.jpg`;
    const coverPath = join(coversDir, coverFilename);
    writeFileSync(coverPath, Buffer.from('cover-bytes-a'));

    expect(hasArchivedBookCover(coversDir, bookId, hashA)).toBe(false);
    expect(archiveBookCover(coversDir, bookId, coverFilename, hashA)).toBe(true);
    expect(hasArchivedBookCover(coversDir, bookId, hashA)).toBe(true);

    const archivedA = resolveArchivedBookCoverPath(coversDir, bookId, hashA)!;
    expect(readFileSync(archivedA, 'utf8')).toBe('cover-bytes-a');

    // Overwriting current cover and archiving new hash preserves both snapshots
    writeFileSync(coverPath, Buffer.from('cover-bytes-b'));
    expect(archiveBookCover(coversDir, bookId, coverFilename, hashB)).toBe(true);
    expect(readFileSync(archivedA, 'utf8')).toBe('cover-bytes-a');
    expect(readFileSync(resolveArchivedBookCoverPath(coversDir, bookId, hashB)!, 'utf8')).toBe(
      'cover-bytes-b'
    );

    // Cleanup per-book history
    cleanupBookCoverHistory(coversDir, bookId);
    expect(hasArchivedBookCover(coversDir, bookId, hashA)).toBe(false);
    expect(hasArchivedBookCover(coversDir, bookId, hashB)).toBe(false);

    // Re-archive and test cleanupAllCoverHistory
    expect(archiveBookCover(coversDir, bookId, coverFilename, hashB)).toBe(true);
    cleanupAllCoverHistory(coversDir);
    expect(existsSync(join(coversDir, 'history'))).toBe(false);
  });
});
