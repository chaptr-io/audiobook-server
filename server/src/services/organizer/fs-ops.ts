import type { Database } from 'bun:sqlite';
import {
  type Dirent,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join, posix, resolve, sep } from 'node:path';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { bookEbooks, books, bookVersions, tracks } from '../../db/schema';
import { generateId } from '../../lib/crypto';
import { rewriteCueFileReferences } from '../../lib/cue';
import { copyPathRecursiveWithProgress, type FileTransferProgress } from '../../lib/file-transfer';
import { normalizeRelPosix } from '../../lib/path-safety';
import { MOVE_TMP_PREFIX, ORG_DIR_TMP_PREFIX } from '../../lib/temp-names';

export type { FileTransferProgress };

export interface MovePathSafeOptions {
  signal?: AbortSignal;
  retryDelaysMs?: readonly number[];
  renameFn?: (src: string, dst: string) => void;
  onTransferProgress?: (progress: FileTransferProgress) => void;
  flushIntervalBytes?: number;
}

const TRANSIENT_MOVE_ERROR_CODES = new Set(['EACCES', 'EBUSY', 'EPERM', 'ETXTBSY']);
const DEFAULT_MOVE_RETRY_DELAYS_MS = [200, 500, 1000, 1500] as const;

export function toPosix(p: string): string {
  return sep === '/' ? p : p.split(sep).join(posix.sep);
}

export function isSameInode(pathA: string, pathB: string): boolean {
  try {
    const a = statSync(pathA);
    const b = statSync(pathB);
    return a.dev === b.dev && a.ino === b.ino && a.ino !== 0;
  } catch {
    return false;
  }
}

/**
 * Checks whether an ancestor directory (`ancestorAbs`) contains ONLY the single
 * directory chain leading down to `descendantAbs` (so moving `descendantAbs` up
 * into `ancestorAbs` won't collide with unrelated files in `ancestorAbs`).
 */
export function ancestorContainsOnlyDescendantChain(
  ancestorAbs: string,
  descendantAbs: string
): boolean {
  const anc = resolve(ancestorAbs);
  const desc = resolve(descendantAbs);
  const ancPrefix = anc.endsWith(sep) ? anc : anc + sep;
  if (!desc.toLowerCase().startsWith(ancPrefix.toLowerCase())) return false;

  const relParts = desc.slice(ancPrefix.length).split(sep).filter(Boolean);
  if (relParts.length === 0) return false;

  let cur = anc;
  for (let i = 0; i < relParts.length; i++) {
    let entries: Dirent[];
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      return false;
    }
    const expected = relParts[i]!.toLowerCase();
    const match = entries.find((e) => e.name.toLowerCase() === expected);
    if (!match) return false;

    for (const entry of entries) {
      if (entry === match) continue;
      // Only allow leftover companion/OS-junk files directly inside ancestorAbs (i === 0),
      // which the executor stages and merges after moving the descendant out.
      if (i !== 0 || !entry.isFile() || !isCompanionOnlyFileName(entry.name.toLowerCase())) {
        return false;
      }
    }
    cur = join(cur, match.name);
  }
  if (isSameInode(cur, desc)) return true;

  // On CIFS/SMB mounts with `noserverino`, the kernel synthesizes distinct inodes for
  // case-differing dentries that point to the exact same directory on the server.
  // Verify that every case-differing segment between `anc` and `desc` has only a single
  // case-insensitive match on disk (so we never conflate two separate directories on a
  // case-sensitive filesystem).
  const descAnc = desc.slice(0, anc.length);
  if (anc === descAnc) return false;
  const ancParts = anc.split(sep);
  const descAncParts = descAnc.split(sep);
  if (ancParts.length !== descAncParts.length) return false;
  for (let i = 1; i < ancParts.length; i++) {
    if (ancParts[i] === descAncParts[i]) continue;
    const parentDir = ancParts.slice(0, i).join(sep) || sep;
    const segLower = ancParts[i]!.toLowerCase();
    try {
      const matches = readdirSync(parentDir).filter((name) => name.toLowerCase() === segLower);
      if (matches.length !== 1) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function createMoveAbortError(): Error {
  const err = new Error('Operation cancelled');
  err.name = 'AbortError';
  return err;
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createMoveAbortError());
  }
  return new Promise<void>((resolveSleep, rejectSleep) => {
    const onAbort = () => {
      clearTimeout(timer);
      rejectSleep(createMoveAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolveSleep();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Moves a file or directory across the filesystem, retrying transient SMB/CIFS
 * lock and deferred-close errors (`EACCES`, `EBUSY`, `EPERM`, `ETXTBSY`) with
 * abort-aware backoff and falling back to recursive copy+delete on `EXDEV`.
 */
export async function movePathSafe(
  srcAbs: string,
  dstAbs: string,
  options?: MovePathSafeOptions
): Promise<void> {
  const renameOp = options?.renameFn ?? renameSync;
  const retryDelays = options?.retryDelaysMs ?? DEFAULT_MOVE_RETRY_DELAYS_MS;

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    if (options?.signal?.aborted) {
      throw createMoveAbortError();
    }
    try {
      renameOp(srcAbs, dstAbs);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'EXDEV') {
        // Stage cross-device copies into a non-dot sibling temp path first so a crash
        // or abort mid-copy never leaves half-copied files at `dstAbs`.
        const tmpDstAbs = join(dirname(dstAbs), `${MOVE_TMP_PREFIX}${generateId()}`);
        try {
          await copyPathRecursiveWithProgress(srcAbs, tmpDstAbs, {
            signal: options?.signal,
            flushIntervalBytes: options?.flushIntervalBytes,
            onProgress: options?.onTransferProgress,
          });
          if (!existsSync(tmpDstAbs)) {
            throw new Error(`Cross-device copy verification failed for ${dstAbs}`);
          }
          const srcStat = statSync(srcAbs);
          if (srcStat.isFile()) {
            const tmpStat = statSync(tmpDstAbs);
            if (tmpStat.size !== srcStat.size) {
              throw new Error(
                `Cross-device copy size mismatch for ${dstAbs} (${tmpStat.size} !== ${srcStat.size})`
              );
            }
          }
          // tmpDstAbs is already in dirname(dstAbs) on the destination filesystem,
          // so the final swap is always a same-FS atomic rename.
          renameSync(tmpDstAbs, dstAbs);
        } catch (copyErr) {
          try {
            if (existsSync(tmpDstAbs)) {
              rmSync(tmpDstAbs, { recursive: true, force: true });
            }
          } catch {
            // Best-effort temp cleanup
          }
          throw copyErr;
        }
        // Source removal runs outside copy cleanup: if rmSync fails partway through a multi-file
        // folder, dstAbs is the only intact copy and must NOT be deleted.
        rmSync(srcAbs, { recursive: true, force: true });
        return;
      }
      if (code && TRANSIENT_MOVE_ERROR_CODES.has(code)) {
        if (attempt < retryDelays.length) {
          await sleepWithSignal(retryDelays[attempt]!, options?.signal);
          continue;
        }
        const wrapped = new Error(
          `Permission denied or file in use (${code}) moving '${srcAbs}' -> '${dstAbs}' after ${attempt + 1} attempts. If this library is on an SMB/network share, stop playback or close apps accessing this book and verify NAS folder permissions.`
        ) as NodeJS.ErrnoException;
        wrapped.code = code;
        wrapped.cause = err;
        throw wrapped;
      }
      throw err;
    }
  }
}

export function cleanupEmptyAncestorDirs(startDirAbs: string, rootDirAbs: string): void {
  const root = resolve(rootDirAbs);
  let current = resolve(startDirAbs);

  while (current !== root && current.startsWith(root + sep)) {
    let entries: string[];
    try {
      entries = readdirSync(current);
    } catch {
      break;
    }
    if (entries.length > 0) {
      break;
    }
    try {
      rmdirSync(current);
    } catch {
      break;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

/**
 * On Linux CIFS/SMB mounts with `cache=strict` / `actimeo>0`, probing a case-variant
 * path (e.g. `existsSync('/share/XKarnation')` while `/share/Xkarnation` exists)
 * populates a positive kernel dentry for the target casing. After the source entry is
 * renamed to a temporary name, that stale positive dentry can remain in dcache and cause
 * the subsequent `rename(temp, desired)` to preserve the old casing on the SMB server
 * (or cause `existsSync(desired)` / `mkdirSync(desired)` to report a false collision).
 *
 * When `readdirSync(parentDir)` confirms no case-insensitive match for `name` currently
 * exists on disk, issuing an `rmdirSync` (for dirs) or `unlinkSync` (for files) forces
 * the kernel CIFS client to revalidate against the server, receive `ENOENT`, and evict
 * the stale positive dentry before the second rename.
 */
export function evictStaleCifsDentry(
  targetAbs: string,
  kind: 'dir' | 'file',
  ops?: {
    readdirFn?: (dir: string) => string[];
    rmdirFn?: (path: string) => void;
    unlinkFn?: (path: string) => void;
  }
): void {
  const parentDir = dirname(targetAbs);
  const name = basename(targetAbs);
  const nameLower = name.toLowerCase();
  const readDir = ops?.readdirFn ?? ((dir: string) => readdirSync(dir));

  let entries: string[];
  try {
    entries = readDir(parentDir);
  } catch {
    return;
  }

  // Only attempt eviction when the directory listing confirms nothing with this name
  // (in any casing) currently exists on the server.
  if (entries.some((e) => e.toLowerCase() === nameLower)) {
    return;
  }

  try {
    if (kind === 'dir') {
      (ops?.rmdirFn ?? rmdirSync)(targetAbs);
    } else {
      (ops?.unlinkFn ?? unlinkSync)(targetAbs);
    }
  } catch {
    // Expected ENOENT on CIFS/SMB — this is what forces the kernel to drop the stale dentry.
  }
}

export function hasExactOnDiskPath(rootDir: string, relPath: string): boolean {
  const segments = normalizeRelPosix(relPath).split('/').filter(Boolean);
  let cur = resolve(rootDir);
  for (const seg of segments) {
    let entries: string[];
    try {
      entries = readdirSync(cur);
    } catch {
      return false;
    }
    if (!entries.includes(seg)) return false;
    cur = join(cur, seg);
  }
  return true;
}

/**
 * On case-insensitive filesystems (e.g. SMB/Windows/NTFS/macOS), `mkdirSync` will not
 * update the capitalization of an already-existing ancestor directory (e.g. `Xkarnation`
 * vs `XKarnation`). This helper walks the ancestor segments of `targetRelPath`, performs
 * a safe two-step temp rename whenever an existing ancestor differs only in case on a
 * case-insensitive filesystem, and updates any sibling books/tracks in SQLite under the
 * renamed prefix so subsequent library scans stay in sync with disk.
 */
export async function ensureAncestorDirCasing(opts: {
  db: AppDatabase;
  sqlite: Database;
  folderRoot: string;
  targetFolderId: string | null;
  targetRelPath: string;
  moveOptions?: MovePathSafeOptions;
  /** Test hook: force treating a case-only match as colliding even on a case-sensitive FS. */
  assumeCaseInsensitive?: boolean;
}): Promise<Array<{ oldPrefix: string; newPrefix: string }>> {
  const {
    db,
    sqlite,
    folderRoot,
    targetFolderId,
    targetRelPath,
    moveOptions,
    assumeCaseInsensitive = false,
  } = opts;

  const normalized = normalizeRelPosix(targetRelPath);
  const segments = normalized.split('/').filter(Boolean);
  const ancestorSegments = segments.slice(0, -1);
  if (ancestorSegments.length === 0) return [];

  let curDir = resolve(folderRoot);
  let curPrefix = '';
  const renamedPrefixes: Array<{ oldPrefix: string; newPrefix: string }> = [];
  const appliedDiskRenames: Array<{ parentDir: string; oldName: string; newName: string }> = [];
  const unabortableMoveOptions: MovePathSafeOptions | undefined = moveOptions
    ? { ...moveOptions, signal: undefined }
    : undefined;

  const rollbackAppliedDiskRenames = async () => {
    for (let i = appliedDiskRenames.length - 1; i >= 0; i--) {
      const r = appliedDiskRenames[i]!;
      const curAbs = join(r.parentDir, r.newName);
      const origAbs = join(r.parentDir, r.oldName);
      const tmpAbs = join(r.parentDir, `${ORG_DIR_TMP_PREFIX}${generateId()}`);
      try {
        if (!existsSync(curAbs)) continue;
        await movePathSafe(curAbs, tmpAbs, unabortableMoveOptions);
        evictStaleCifsDentry(origAbs, 'dir');
        await movePathSafe(tmpAbs, origAbs, unabortableMoveOptions);
      } catch {
        // Best-effort ancestor casing rollback
      }
    }
  };

  try {
    for (const seg of ancestorSegments) {
      if (moveOptions?.signal?.aborted) {
        throw createMoveAbortError();
      }
      if (!existsSync(curDir)) break;
      let entries: string[];
      try {
        entries = readdirSync(curDir);
      } catch {
        break;
      }

      if (entries.includes(seg)) {
        curDir = join(curDir, seg);
        curPrefix = curPrefix ? `${curPrefix}/${seg}` : seg;
        continue;
      }

      const existing = entries.find((e) => e.toLowerCase() === seg.toLowerCase());
      if (!existing) {
        // Directory does not exist under any casing; mkdirSync will create it with exact casing.
        break;
      }

      const desiredAbs = join(curDir, seg);
      const existingAbs = join(curDir, existing);
      const isCaseInsensitiveCollision = assumeCaseInsensitive ? true : existsSync(desiredAbs);
      if (!isCaseInsensitiveCollision) {
        // Case-sensitive filesystem: desired casing does not collide with `existing`.
        break;
      }

      let isDir = false;
      try {
        isDir = statSync(existingAbs).isDirectory();
      } catch {
        isDir = false;
      }
      if (!isDir) break;

      // Do not pass abort signal mid-two-step-rename so a single ancestor rename stays atomic.
      const tempAbs = join(curDir, `${ORG_DIR_TMP_PREFIX}${generateId()}`);
      await movePathSafe(existingAbs, tempAbs, unabortableMoveOptions);
      try {
        evictStaleCifsDentry(desiredAbs, 'dir');
        await movePathSafe(tempAbs, desiredAbs, unabortableMoveOptions);
      } catch (err) {
        try {
          if (existsSync(tempAbs) && !existsSync(existingAbs)) {
            await movePathSafe(tempAbs, existingAbs, unabortableMoveOptions);
          }
        } catch {
          // best-effort rollback
        }
        throw err;
      }

      let postRenameEntries: string[] = [];
      try {
        postRenameEntries = readdirSync(curDir);
      } catch {
        // ignore; verified below
      }
      if (!postRenameEntries.includes(seg)) {
        throw new Error(
          `Filesystem did not apply case-only directory rename '${existing}' -> '${seg}' in '${curDir}'`
        );
      }

      appliedDiskRenames.push({ parentDir: curDir, oldName: existing, newName: seg });
      const oldPrefix = curPrefix ? `${curPrefix}/${existing}` : existing;
      const newPrefix = curPrefix ? `${curPrefix}/${seg}` : seg;
      renamedPrefixes.push({ oldPrefix, newPrefix });

      curDir = desiredAbs;
      curPrefix = newPrefix;
    }

    if (renamedPrefixes.length > 0) {
      const nowIso = new Date().toISOString();
      const bookFolderCond =
        targetFolderId !== null ? eq(books.folderId, targetFolderId) : isNull(books.folderId);
      const trackFolderCond =
        targetFolderId !== null ? eq(tracks.folderId, targetFolderId) : isNull(tracks.folderId);

      const tx = sqlite.transaction(() => {
        for (const { oldPrefix, newPrefix } of renamedPrefixes) {
          const prefixSlash = `${oldPrefix}/`;
          const folderBooks = db
            .select({ id: books.id, relativePath: books.relativePath })
            .from(books)
            .where(bookFolderCond)
            .all();
          for (const b of folderBooks) {
            if (b.relativePath === oldPrefix || b.relativePath.startsWith(prefixSlash)) {
              const updatedRel = newPrefix + b.relativePath.slice(oldPrefix.length);
              db.update(books)
                .set({ relativePath: updatedRel, updatedAt: nowIso })
                .where(eq(books.id, b.id))
                .run();
            }
          }

          const folderTracks = db
            .select({ id: tracks.id, relativePath: tracks.relativePath })
            .from(tracks)
            .where(trackFolderCond)
            .all();
          for (const t of folderTracks) {
            if (t.relativePath.startsWith(prefixSlash)) {
              const updatedRel = newPrefix + t.relativePath.slice(oldPrefix.length);
              db.update(tracks)
                .set({ relativePath: updatedRel, updatedAt: nowIso })
                .where(eq(tracks.id, t.id))
                .run();
            }
          }

          const folderBookIds = folderBooks.map((b) => b.id);
          if (folderBookIds.length > 0) {
            const folderVersions = db
              .select({ id: bookVersions.id, storageSubdir: bookVersions.storageSubdir })
              .from(bookVersions)
              .where(inArray(bookVersions.bookId, folderBookIds))
              .all();
            for (const v of folderVersions) {
              if (
                v.storageSubdir &&
                (v.storageSubdir === oldPrefix || v.storageSubdir.startsWith(prefixSlash))
              ) {
                const updatedSubdir = newPrefix + v.storageSubdir.slice(oldPrefix.length);
                db.update(bookVersions)
                  .set({ storageSubdir: updatedSubdir, updatedAt: nowIso })
                  .where(eq(bookVersions.id, v.id))
                  .run();
              }
            }

            const folderEbooks = db
              .select({ bookId: bookEbooks.bookId, relativePath: bookEbooks.relativePath })
              .from(bookEbooks)
              .where(
                and(
                  inArray(bookEbooks.bookId, folderBookIds),
                  eq(bookEbooks.storageKind, 'library')
                )
              )
              .all();
            for (const eb of folderEbooks) {
              if (eb.relativePath.startsWith(prefixSlash)) {
                const updatedEbookRel = newPrefix + eb.relativePath.slice(oldPrefix.length);
                db.update(bookEbooks)
                  .set({ relativePath: updatedEbookRel, updatedAt: nowIso })
                  .where(eq(bookEbooks.bookId, eb.bookId))
                  .run();
              }
            }
          }
        }
      });
      tx();
    }
  } catch (err) {
    await rollbackAppliedDiskRenames();
    throw err;
  }

  return renamedPrefixes;
}

export function rewriteCueFilesInDirs(
  renamesByDir: ReadonlyMap<string, Map<string, string>>
): Array<{ absPath: string; originalContent: Buffer }> {
  const snapshots: Array<{ absPath: string; originalContent: Buffer }> = [];
  for (const [dirAbs, renameMap] of renamesByDir.entries()) {
    if (renameMap.size === 0 || !existsSync(dirAbs)) continue;
    let entries;
    try {
      entries = readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || extname(entry.name).toLowerCase() !== '.cue') continue;
      const cueAbs = join(dirAbs, entry.name);
      let originalContent: Buffer | null = null;
      try {
        originalContent = readFileSync(cueAbs);
      } catch {
        // Best-effort snapshot
      }
      const changed = rewriteCueFileReferences(cueAbs, renameMap);
      if (changed && originalContent !== null) {
        snapshots.push({ absPath: cueAbs, originalContent });
      }
    }
  }
  return snapshots;
}

export function restoreCueFileSnapshots(
  snapshots: ReadonlyArray<{ absPath: string; originalContent: Buffer }>
): void {
  for (const snap of snapshots) {
    try {
      if (existsSync(snap.absPath)) {
        writeFileSync(snap.absPath, snap.originalContent);
      }
    } catch {
      // Best-effort CUE rollback
    }
  }
}

const COMPANION_ONLY_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.json',
  '.nfo',
  '.cue',
  '.xml',
  '.opf',
  '.desc',
  '.sfv',
  '.md5',
]);

const COMPANION_ONLY_FILENAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

function isCompanionOnlyFileName(lowerName: string): boolean {
  if (COMPANION_ONLY_FILENAMES.has(lowerName)) return true;
  const ext = extname(lowerName);
  return Boolean(ext && COMPANION_ONLY_EXTENSIONS.has(ext));
}

/**
 * Returns true when `dirAbs` is a non-empty directory that contains ONLY known
 * non-audio companion/metadata/OS-junk files (and optionally empty subdirectories),
 * with no audio files, `.versions`/`.recycle-bin` folders, or unrecognized user files.
 */
export function isCompanionOnlyDir(dirAbs: string): boolean {
  try {
    if (!statSync(dirAbs).isDirectory()) return false;
    const entries = readdirSync(dirAbs, { withFileTypes: true });
    if (entries.length === 0) return false;
    for (const entry of entries) {
      const lowerName = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (lowerName === '.versions' || lowerName === '.recycle-bin') return false;
        const childEntries = readdirSync(join(dirAbs, entry.name));
        if (childEntries.length > 0) return false;
        continue;
      }
      if (!entry.isFile()) return false;
      if (!isCompanionOnlyFileName(lowerName)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Merges any non-colliding companion files from a staged leftover destination directory
 * into `dstAbs` (source files in `dstAbs` take precedence on case-insensitive name match),
 * then removes `stagedDirAbs`.
 */
export async function mergeCompanionFilesFromStagedDir(
  stagedDirAbs: string,
  dstAbs: string,
  options?: MovePathSafeOptions
): Promise<void> {
  const existingLower = new Set(readdirSync(dstAbs).map((name) => name.toLowerCase()));
  const stagedEntries = readdirSync(stagedDirAbs, { withFileTypes: true });
  for (const entry of stagedEntries) {
    if (!entry.isFile()) continue;
    if (existingLower.has(entry.name.toLowerCase())) continue;
    await movePathSafe(join(stagedDirAbs, entry.name), join(dstAbs, entry.name), options);
    existingLower.add(entry.name.toLowerCase());
  }
  rmSync(stagedDirAbs, { recursive: true, force: true });
}
