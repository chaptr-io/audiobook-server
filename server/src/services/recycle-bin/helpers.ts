import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { and, eq, isNotNull } from 'drizzle-orm';
import { bookVersions, tracks } from '../../db/schema';
import { isStrictlyInsideRoot } from '../../lib/path-safety';
import type { AppDependencies } from '../../types';
import type { RecycleBinFilter } from './types';

export function toPosixRelative(rel: string): string {
  return rel.split(sep).join('/');
}

export function movePath(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  try {
    renameSync(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV' || code === 'EACCES' || code === 'EBUSY') {
      try {
        cpSync(src, dest, { recursive: true, force: true });
        rmSync(src, { recursive: true, force: true });
      } catch (copyOrRmErr) {
        try {
          rmSync(dest, { recursive: true, force: true });
        } catch {
          // best-effort cleanup of partial/orphaned destination
        }
        throw copyOrRmErr;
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
