import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { basename, dirname, extname, join, posix, resolve } from 'node:path';
import { libraries, recycledInboxItems } from '../../db/schema';
import { getInboxConfig } from '../../lib/app-settings';
import { generateId } from '../../lib/crypto';
import { normalizeForMatch } from '../../lib/path-metadata';
import {
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  normalizeRelPosix,
} from '../../lib/path-safety';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
} from '../../lib/sidecar';
import { MOVE_TMP_PREFIX } from '../../lib/temp-names';
import { cleanupEmptyAncestorDirs } from '../organizer/fs-ops';
import { validateInboxPath } from './scan';
import {
  type InboxDeleteItemInput,
  type InboxDeleteMode,
  type InboxDeleteOptions,
  type InboxDeleteResult,
  type InboxDeps,
  InboxValidationError,
} from './types';

function moveInboxPath(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  try {
    renameSync(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // Never fall back to a multi-GB copy on EACCES; roll back destination if source unlink fails.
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

function computeInboxPathSizeBytes(targetPath: string): number {
  if (!existsSync(targetPath)) return 0;
  const st = statSync(targetPath);
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;
  let total = 0;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    const child = join(targetPath, entry.name);
    if (entry.isDirectory()) {
      total += computeInboxPathSizeBytes(child);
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

export function deleteInboxItems(
  deps: InboxDeps,
  items: InboxDeleteItemInput[],
  options: InboxDeleteOptions = {}
): InboxDeleteResult {
  const mode: InboxDeleteMode = options.mode ?? 'recycle_bin';
  const inboxConfig = getInboxConfig(deps.db, deps.config);
  const validation = validateInboxPath(deps.db, inboxConfig.inboxPath, [
    deps.config.DATA_DIR,
    deps.config.coversDir,
    deps.config.backupsDir,
  ]);
  if (!validation.valid || !validation.normalizedPath) {
    throw new InboxValidationError(
      validation.error ?? 'Inbox folder is not configured or invalid',
      400
    );
  }

  const inboxRoot = resolve(validation.normalizedPath);
  const libraryNormNames = new Set(
    deps.db
      .select({ name: libraries.name })
      .from(libraries)
      .all()
      .map((l) => normalizeForMatch(l.name))
      .filter(Boolean)
  );

  // Pre-validate all paths before mutating anything on disk
  const validated: Array<{
    relPath: string;
    targetAbs: string;
    sourceKind: 'folder' | 'file';
    title?: string;
    author?: string | null;
    durationSec?: number;
  }> = [];
  const seenPaths = new Set<string>();

  for (const item of items) {
    const relPath = normalizeRelPosix(item.sourceRelativePath);
    if (!relPath) {
      throw new InboxValidationError('Invalid inbox item path', 400);
    }
    const segments = relPath.split('/');
    if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
      throw new InboxValidationError(`Invalid inbox item path: ${item.sourceRelativePath}`, 400);
    }
    if (segments[0]?.toLowerCase() === '.recycle-bin') {
      throw new InboxValidationError(
        `Cannot delete inbox recycle bin path: ${item.sourceRelativePath}`,
        400
      );
    }

    const targetAbs = resolve(inboxRoot, relPath);
    if (
      !isStrictlyInsideRoot(inboxRoot, targetAbs) ||
      !isRealPathInsideAnyRoot([inboxRoot], targetAbs)
    ) {
      throw new InboxValidationError(`Path escapes inbox root: ${item.sourceRelativePath}`, 400);
    }

    const dedupeKey = relPath.toLowerCase();
    if (seenPaths.has(dedupeKey)) continue;
    seenPaths.add(dedupeKey);

    if (existsSync(targetAbs)) {
      const st = lstatSync(targetAbs);
      if (st.isSymbolicLink()) {
        throw new InboxValidationError(`Refusing to follow symlink at inbox path: ${relPath}`, 400);
      }
      if (item.sourceKind === 'folder' && !st.isDirectory()) {
        throw new InboxValidationError(`Expected folder at inbox path: ${relPath}`, 400);
      }
      if (item.sourceKind === 'file' && !st.isFile()) {
        throw new InboxValidationError(`Expected file at inbox path: ${relPath}`, 400);
      }
    }

    validated.push({
      relPath,
      targetAbs,
      sourceKind: item.sourceKind,
      title: item.title,
      author: item.author,
      durationSec: item.durationSec,
    });
  }

  const deletedPaths: string[] = [];
  const recycledIds: string[] = [];
  const nowIso = new Date().toISOString();

  for (const entry of validated) {
    if (!existsSync(entry.targetAbs)) {
      continue;
    }

    if (mode === 'recycle_bin') {
      const recycledId = generateId();
      const itemName = basename(entry.relPath);
      const binItemRelDir = posix.join('.recycle-bin', recycledId);
      const binItemAbsDir = resolve(inboxRoot, '.recycle-bin', recycledId);
      const destAbs = join(binItemAbsDir, itemName);
      const binRelativePath = posix.join(binItemRelDir, itemName);

      const movedEntries: Array<{ src: string; dest: string }> = [];
      try {
        moveInboxPath(entry.targetAbs, destAbs);
        movedEntries.push({ src: entry.targetAbs, dest: destAbs });

        if (entry.sourceKind === 'file') {
          const srcMeta = resolveSidecarMetadataPath(inboxRoot, entry.relPath);
          if (srcMeta && existsSync(srcMeta) && isRealPathInsideAnyRoot([inboxRoot], srcMeta)) {
            const dstMeta = join(binItemAbsDir, basename(srcMeta));
            moveInboxPath(srcMeta, dstMeta);
            movedEntries.push({ src: srcMeta, dest: dstMeta });
          }
          const srcCue = resolveSidecarCuePath(inboxRoot, entry.relPath);
          if (srcCue && existsSync(srcCue) && isRealPathInsideAnyRoot([inboxRoot], srcCue)) {
            const dstCue = join(binItemAbsDir, basename(srcCue));
            moveInboxPath(srcCue, dstCue);
            movedEntries.push({ src: srcCue, dest: dstCue });
          }
          for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
            const srcCover = resolveSidecarCoverPath(inboxRoot, entry.relPath, imgExt);
            if (
              srcCover &&
              existsSync(srcCover) &&
              isRealPathInsideAnyRoot([inboxRoot], srcCover)
            ) {
              const dstCover = join(binItemAbsDir, basename(srcCover));
              moveInboxPath(srcCover, dstCover);
              movedEntries.push({ src: srcCover, dest: dstCover });
            }
          }
        }

        const sizeBytes = computeInboxPathSizeBytes(binItemAbsDir);
        const fallbackTitle =
          entry.sourceKind === 'file'
            ? basename(entry.relPath, extname(entry.relPath))
            : basename(entry.relPath);
        const title = entry.title?.trim() || fallbackTitle;
        const author = entry.author?.trim() || null;
        const durationSec =
          typeof entry.durationSec === 'number' &&
          Number.isFinite(entry.durationSec) &&
          entry.durationSec >= 0
            ? entry.durationSec
            : 0;

        deps.db
          .insert(recycledInboxItems)
          .values({
            id: recycledId,
            title,
            author,
            sourceKind: entry.sourceKind,
            originalRelativePath: entry.relPath,
            binRelativePath,
            inboxRootPath: inboxRoot,
            durationSec,
            sizeBytes,
            filesMoved: true,
            trashedAt: nowIso,
            trashedByUserId: options.actorUserId ?? null,
            trashedBatchId: options.trashedBatchId ?? null,
            trashedBatchLabel: options.trashedBatchLabel ?? null,
          })
          .run();
      } catch (err) {
        for (let i = movedEntries.length - 1; i >= 0; i--) {
          const m = movedEntries[i]!;
          try {
            if (existsSync(m.dest) && !existsSync(m.src)) {
              moveInboxPath(m.dest, m.src);
            }
          } catch {
            // best-effort rollback
          }
        }
        try {
          cleanupEmptyAncestorDirs(binItemAbsDir, inboxRoot);
        } catch {
          // ignore
        }
        throw err;
      }

      recycledIds.push(recycledId);
    } else if (entry.sourceKind === 'folder') {
      rmSync(entry.targetAbs, { recursive: true, force: true });
    } else {
      rmSync(entry.targetAbs, { force: true });

      const srcMeta = resolveSidecarMetadataPath(inboxRoot, entry.relPath);
      if (srcMeta && existsSync(srcMeta) && isRealPathInsideAnyRoot([inboxRoot], srcMeta)) {
        rmSync(srcMeta, { force: true });
      }
      const srcCue = resolveSidecarCuePath(inboxRoot, entry.relPath);
      if (srcCue && existsSync(srcCue) && isRealPathInsideAnyRoot([inboxRoot], srcCue)) {
        rmSync(srcCue, { force: true });
      }
      for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
        const srcCover = resolveSidecarCoverPath(inboxRoot, entry.relPath, imgExt);
        if (srcCover && existsSync(srcCover) && isRealPathInsideAnyRoot([inboxRoot], srcCover)) {
          rmSync(srcCover, { force: true });
        }
      }
    }

    // Clean up empty ancestor dirs while preserving top-level library-named routing subfolders
    let cleanupRootAbs = inboxRoot;
    const topSubfolder = entry.relPath.split('/')[0];
    if (topSubfolder) {
      const normTop = normalizeForMatch(topSubfolder);
      if (normTop && libraryNormNames.has(normTop)) {
        const candidateRoot = resolve(inboxRoot, topSubfolder);
        if (isStrictlyInsideRoot(inboxRoot, candidateRoot)) {
          cleanupRootAbs = candidateRoot;
        }
      }
    }

    const parentDir = dirname(entry.targetAbs);
    if (isStrictlyInsideRoot(cleanupRootAbs, parentDir)) {
      cleanupEmptyAncestorDirs(parentDir, cleanupRootAbs);
    }

    deletedPaths.push(entry.relPath);
  }

  return {
    mode,
    deletedCount: deletedPaths.length,
    deletedPaths,
    recycledIds,
  };
}
