import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { cp, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { and, eq, isNotNull } from 'drizzle-orm';
import { bookVersions, tracks } from '../../db/schema';
import { generateId } from '../../lib/crypto';
import { isStrictlyInsideRoot, resolvePathInsideRoot } from '../../lib/path-safety';
import { MOVE_TMP_PREFIX } from '../../lib/temp-names';
import type { AppDependencies } from '../../types';
import { RECYCLE_BIN_DIR_NAME, type RecycleBinFilter } from './types';

export function toPosixRelative(rel: string): string {
  return rel.split(sep).join('/');
}

export function movePath(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  try {
    renameSync(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // Never fall back to a full multi-GB copy on EACCES (permission denied) — fail fast so
    // unreadable/unremovable source dirs cannot leave untracked duplicate copies in .recycle-bin.
    if (code === 'EXDEV' || code === 'EBUSY') {
      const destExistedBefore = existsSync(dest);
      const tmpDest = join(dirname(dest), `${MOVE_TMP_PREFIX}${generateId()}`);
      try {
        cpSync(src, tmpDest, { recursive: true, force: true });
        renameSync(tmpDest, dest);
      } catch (copyErr) {
        try {
          rmSync(tmpDest, { recursive: true, force: true });
        } catch {
          // best-effort cleanup of partial destination
        }
        throw copyErr;
      }
      try {
        rmSync(src, { recursive: true, force: true });
      } catch (rmErr) {
        if (!destExistedBefore) {
          try {
            rmSync(dest, { recursive: true, force: true });
          } catch {
            // best-effort rollback of orphan destination copy
          }
        }
        throw rmErr;
      }
    } else {
      throw err;
    }
  }
}

/**
 * Non-blocking async move used by async recycle-bin restore/cleanup paths so multi-GB
 * cross-device moves never stall Bun's single-threaded event loop or Docker healthchecks.
 */
export async function movePathAsync(src: string, dest: string): Promise<void> {
  await mkdir(dirname(dest), { recursive: true });
  try {
    await rename(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV' || code === 'EBUSY') {
      const destExistedBefore = existsSync(dest);
      const tmpDest = join(dirname(dest), `${MOVE_TMP_PREFIX}${generateId()}`);
      try {
        await cp(src, tmpDest, { recursive: true, force: true });
        await rename(tmpDest, dest);
      } catch (copyErr) {
        await rm(tmpDest, { recursive: true, force: true }).catch(() => {});
        throw copyErr;
      }
      try {
        await rm(src, { recursive: true, force: true });
      } catch (rmErr) {
        if (!destExistedBefore) {
          await rm(dest, { recursive: true, force: true }).catch(() => {});
        }
        throw rmErr;
      }
    } else {
      throw err;
    }
  }
}

export function computePathSizeBytes(targetPath: string): number {
  if (!existsSync(targetPath)) return 0;
  const st = statSync(targetPath);
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;
  let total = 0;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    const child = join(targetPath, entry.name);
    if (entry.isDirectory()) {
      total += computePathSizeBytes(child);
    } else if (entry.isFile()) {
      try {
        total += statSync(child).size;
      } catch {
        // ignore unreadable entries
      }
    }
  }
  return total;
}

export function cleanupEmptyParentDirs(startDir: string, stopAtDir: string): void {
  const resolvedStop = resolve(stopAtDir);
  let current = resolve(startDir);
  while (isStrictlyInsideRoot(resolvedStop, current)) {
    try {
      const entries = readdirSync(current);
      if (entries.length > 0) break;
      rmSync(current, { recursive: true, force: true });
      current = dirname(current);
    } catch {
      break;
    }
  }
}

export function getActiveVersionTracksForBook(db: AppDependencies['db'], bookId: string) {
  const trashedVersionIds = new Set(
    db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .where(and(eq(bookVersions.bookId, bookId), isNotNull(bookVersions.trashedAt)))
      .all()
      .map((v) => v.id)
  );
  return db
    .select()
    .from(tracks)
    .where(eq(tracks.bookId, bookId))
    .all()
    .filter((t) => !t.versionId || !trashedVersionIds.has(t.versionId));
}

export function normalizeRecycleBinFilter(filter?: string | RecycleBinFilter): RecycleBinFilter {
  if (typeof filter === 'string') {
    return { libraryId: filter };
  }
  return filter ?? {};
}

export function computeExpiresAt(trashedAt: string | null, retentionDays: number): string | null {
  if (retentionDays <= 0 || !trashedAt) return null;
  const trashedMs = Date.parse(trashedAt);
  if (!Number.isFinite(trashedMs)) return null;
  return new Date(trashedMs + retentionDays * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Deletes any active `.versions/` directories and `.recycle-bin/version-*` directories on disk
 * for a book being permanently deleted or purged, returning the count of removed directories
 * and any best-effort warnings.
 */
export function deleteBookVersionDirsOnDisk(
  db: AppDependencies['db'],
  rootDir: string,
  bookId: string,
  bookTitle: string
): { deletedCount: number; warnings: string[] } {
  const resolvedRoot = resolve(rootDir);
  const recycleRootDir = resolve(resolvedRoot, RECYCLE_BIN_DIR_NAME);
  const versions = db.select().from(bookVersions).where(eq(bookVersions.bookId, bookId)).all();
  let deletedCount = 0;
  const warnings: string[] = [];

  for (const v of versions) {
    if (v.storageSubdir) {
      const altAbsDir = resolvePathInsideRoot(resolvedRoot, v.storageSubdir, { strict: true });
      if (altAbsDir && existsSync(altAbsDir)) {
        try {
          rmSync(altAbsDir, { recursive: true, force: true });
          deletedCount++;
          cleanupEmptyParentDirs(dirname(altAbsDir), resolvedRoot);
        } catch (err) {
          warnings.push(
            `Failed to delete alternate version files for "${bookTitle}": ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    }
    if (v.trashedRecycleDir) {
      const versionBinAbsDir = resolvePathInsideRoot(resolvedRoot, v.trashedRecycleDir);
      if (
        versionBinAbsDir &&
        isStrictlyInsideRoot(recycleRootDir, versionBinAbsDir) &&
        existsSync(versionBinAbsDir)
      ) {
        try {
          rmSync(versionBinAbsDir, { recursive: true, force: true });
          deletedCount++;
          cleanupEmptyParentDirs(recycleRootDir, resolvedRoot);
        } catch (err) {
          warnings.push(
            `Failed to delete recycled version files for "${bookTitle}": ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    }
  }

  return { deletedCount, warnings };
}
