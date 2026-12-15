import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveCoverPath, resolvePathInsideRoot } from './path-safety';

const BOOK_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COVER_HASH_RE = /^[a-f0-9]{8,64}$/i;

export function isValidCoverHash(hash: unknown): hash is string {
  return typeof hash === 'string' && COVER_HASH_RE.test(hash);
}

export function resolveArchivedBookCoverPath(
  coversDir: string,
  bookId: string,
  coverHash: string
): string | null {
  if (!BOOK_ID_RE.test(bookId) || !isValidCoverHash(coverHash)) {
    return null;
  }
  return resolvePathInsideRoot(coversDir, join('history', bookId, `${coverHash}.jpg`), {
    strict: true,
  });
}

export function hasArchivedBookCover(
  coversDir: string,
  bookId: string,
  coverHash: unknown
): boolean {
  if (!isValidCoverHash(coverHash)) return false;
  const target = resolveArchivedBookCoverPath(coversDir, bookId, coverHash);
  return target !== null && existsSync(target);
}

/**
 * Snapshot a book's cached cover file into `${coversDir}/history/${bookId}/${coverHash}.jpg`
 * so future Change History views can display thumbnails and revert cover changes.
 */
export function archiveBookCover(
  coversDir: string,
  bookId: string,
  coverPath: string | null | undefined,
  coverHash: string | null | undefined
): boolean {
  if (!coverPath || !isValidCoverHash(coverHash)) return false;
  const sourcePath = resolveCoverPath(coversDir, coverPath);
  const destPath = resolveArchivedBookCoverPath(coversDir, bookId, coverHash);
  if (!sourcePath || !destPath || !existsSync(sourcePath)) return false;
  if (existsSync(destPath)) return true;

  try {
    mkdirSync(dirname(destPath), { recursive: true });
    copyFileSync(sourcePath, destPath);
    return true;
  } catch {
    return false;
  }
}

export function cleanupBookCoverHistory(coversDir: string, bookId: string): void {
  if (!BOOK_ID_RE.test(bookId)) return;
  const dir = resolvePathInsideRoot(coversDir, join('history', bookId), { strict: true });
  if (!dir) return;
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup
  }
}

export function cleanupAllCoverHistory(coversDir: string): void {
  const dir = resolvePathInsideRoot(coversDir, 'history', { strict: true });
  if (!dir) return;
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup
  }
}
