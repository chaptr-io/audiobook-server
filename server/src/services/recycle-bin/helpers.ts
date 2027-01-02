import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { and, eq, isNotNull } from 'drizzle-orm';
import { bookVersions, tracks } from '../../db/schema';
import { generateId } from '../../lib/crypto';
import { copyPathRecursiveWithProgress } from '../../lib/file-transfer';
import {
  isStrictlyInsideRoot,
  resolvePathInsideRoot,
  toPosix as toPosixRelative,
} from '../../lib/path-safety';
import { MOVE_TMP_PREFIX } from '../../lib/temp-names';
import type { AppDependencies } from '../../types';
import { RECYCLE_BIN_DIR_NAME, type RecycleBinFilter } from './types';

export { toPosixRelative };

/**
 * Non-blocking async move used by async recycle-bin trash/restore/cleanup paths so multi-GB
 * cross-device moves never stall Bun's single-threaded event loop or Docker healthchecks.
 */
export async function movePathAsync(src: string, dest: string): Promise<void> {
  await mkdir(dirname(dest), { recursive: true });
  try {
    await rename(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV' || code === 'EBUSY') {
      // Guard against deleting the source if src and dest resolve to the same inode
      // (e.g. case-only rename on CIFS/SMB where rename returned EBUSY).
      const srcStat = await stat(src);
      try {
        const destStat = await stat(dest);
        if (srcStat.dev === destStat.dev && srcStat.ino === destStat.ino) {
          throw err;
        }
      } catch (statErr) {
        if ((statErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          throw statErr;
        }
      }

      const destExistedBefore = existsSync(dest);
      const tmpDest = join(dirname(dest), `${MOVE_TMP_PREFIX}${generateId()}`);
      try {
        await copyPathRecursiveWithProgress(src, tmpDest);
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

export async function computePathSizeBytes(targetPath: string): Promise<number> {
  let st;
  try {
    st = await stat(targetPath);
  } catch {
    return 0;
  }
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;
  let total = 0;
  let entries;
  try {
    entries = await readdir(targetPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const child = join(targetPath, entry.name);
    if (entry.isDirectory()) {
      total += await computePathSizeBytes(child);
    } else if (entry.isFile()) {
      try {
        total += (await stat(child)).size;
      } catch {
        // ignore unreadable entries
      }
    }
  }
  return total;
}

export async function cleanupEmptyParentDirs(startDir: string, stopAtDir: string): Promise<void> {
  const resolvedStop = resolve(stopAtDir);
  let current = resolve(startDir);
  while (isStrictlyInsideRoot(resolvedStop, current)) {
    try {
      const entries = await readdir(current);
      if (entries.length > 0) break;
      await rm(current, { recursive: true, force: true });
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
export async function deleteBookVersionDirsOnDisk(
  db: AppDependencies['db'],
  rootDir: string,
  bookId: string,
  bookTitle: string
): Promise<{ deletedCount: number; warnings: string[] }> {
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
          await rm(altAbsDir, { recursive: true, force: true });
          deletedCount++;
          await cleanupEmptyParentDirs(dirname(altAbsDir), resolvedRoot);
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
          await rm(versionBinAbsDir, { recursive: true, force: true });
          deletedCount++;
          await cleanupEmptyParentDirs(recycleRootDir, resolvedRoot);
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
