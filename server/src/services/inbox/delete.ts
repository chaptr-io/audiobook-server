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
import {
  mkdir as mkdirAsync,
  readdir as readdirAsync,
  rm as rmAsync,
  stat as statAsync,
} from 'node:fs/promises';
import { basename, dirname, extname, join, posix, resolve } from 'node:path';
import { libraries, recycledInboxItems } from '../../db/schema';
import { getInboxConfig } from '../../lib/app-settings';
import { generateId } from '../../lib/crypto';
import { isEbookFilename } from '../../lib/ebook-formats';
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
import { cleanupEmptyAncestorDirs, movePathSafe } from '../organizer/fs-ops';
import { validateInboxPath } from './scan';
import {
  AUDIO_EXTENSIONS,
  type InboxDeleteItemInput,
  type InboxDeleteMode,
  type InboxDeleteOptions,
  type InboxDeleteResult,
  type InboxDeps,
  InboxValidationError,
} from './types';

function inspectFolderMediaMix(dirAbs: string): { hasAudio: boolean; hasEbook: boolean } {
  let hasAudio = false;
  let hasEbook = false;
  const walk = (cur: string): void => {
    if (hasAudio && hasEbook) return;
    let entries;
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === '@eaDir') continue;
      const abs = join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase();
        if (AUDIO_EXTENSIONS.has(ext)) hasAudio = true;
        else if (isEbookFilename(entry.name)) hasEbook = true;
      }
      if (hasAudio && hasEbook) return;
    }
  };
  walk(dirAbs);
  return { hasAudio, hasEbook };
}

function collectNonEbookFilesRecursive(
  rootAbs: string,
  curAbs: string,
  out: Array<{ srcAbs: string; relFromRoot: string }>
): void {
  let entries;
  try {
    entries = readdirSync(curAbs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === '@eaDir') continue;
    const abs = join(curAbs, entry.name);
    if (entry.isDirectory()) {
      collectNonEbookFilesRecursive(rootAbs, abs, out);
    } else if (entry.isFile()) {
      if (isEbookFilename(entry.name)) continue;
      const rel = abs.slice(rootAbs.length + 1);
      out.push({ srcAbs: abs, relFromRoot: rel });
    }
  }
}

function pruneEmptySubdirsRecursive(rootAbs: string): void {
  let entries;
  try {
    entries = readdirSync(rootAbs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const childAbs = join(rootAbs, entry.name);
    pruneEmptySubdirsRecursive(childAbs);
    try {
      if (readdirSync(childAbs).length === 0) {
        rmSync(childAbs, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }
  }
}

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
  let inboxRoot: string;
  let libraryNormNames: Set<string>;
  if (options.preValidatedContext) {
    inboxRoot = options.preValidatedContext.inboxRoot;
    libraryNormNames = options.preValidatedContext.libraryNormNames;
  } else {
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
    inboxRoot = resolve(validation.normalizedPath);
    libraryNormNames = new Set(
      deps.db
        .select({ name: libraries.name })
        .from(libraries)
        .all()
        .map((l) => normalizeForMatch(l.name))
        .filter(Boolean)
    );
  }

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
        const isSharedAudioEbookFolder =
          entry.sourceKind === 'folder' &&
          (() => {
            const mix = inspectFolderMediaMix(entry.targetAbs);
            return mix.hasAudio && mix.hasEbook;
          })();

        if (isSharedAudioEbookFolder) {
          const nonEbookFiles: Array<{ srcAbs: string; relFromRoot: string }> = [];
          collectNonEbookFilesRecursive(entry.targetAbs, entry.targetAbs, nonEbookFiles);
          mkdirSync(destAbs, { recursive: true });
          for (const f of nonEbookFiles) {
            const dstFileAbs = join(destAbs, f.relFromRoot);
            moveInboxPath(f.srcAbs, dstFileAbs);
            movedEntries.push({ src: f.srcAbs, dest: dstFileAbs });
          }
          pruneEmptySubdirsRecursive(entry.targetAbs);
        } else {
          moveInboxPath(entry.targetAbs, destAbs);
          movedEntries.push({ src: entry.targetAbs, dest: destAbs });
        }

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
      const mix = inspectFolderMediaMix(entry.targetAbs);
      if (mix.hasAudio && mix.hasEbook) {
        const nonEbookFiles: Array<{ srcAbs: string; relFromRoot: string }> = [];
        collectNonEbookFilesRecursive(entry.targetAbs, entry.targetAbs, nonEbookFiles);
        for (const f of nonEbookFiles) {
          rmSync(f.srcAbs, { force: true });
        }
        pruneEmptySubdirsRecursive(entry.targetAbs);
      } else {
        rmSync(entry.targetAbs, { recursive: true, force: true });
      }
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

async function computeInboxPathSizeBytesAsync(targetPath: string): Promise<number> {
  try {
    const st = await statAsync(targetPath);
    if (st.isFile()) return st.size;
    if (!st.isDirectory()) return 0;
    let total = 0;
    const entries = await readdirAsync(targetPath, { withFileTypes: true });
    for (const entry of entries) {
      const child = join(targetPath, entry.name);
      if (entry.isDirectory()) {
        total += await computeInboxPathSizeBytesAsync(child);
      } else if (entry.isFile()) {
        try {
          total += (await statAsync(child)).size;
        } catch {
          // ignore unreadable entries
        }
      }
    }
    return total;
  } catch {
    return 0;
  }
}

/**
 * Non-blocking async variant of `deleteInboxItems` that uses streaming `movePathSafe`
 * on cross-filesystem moves and async `fs/promises` for permanent deletion and sizing,
 * preventing Bun event-loop stalls during multi-GB deletes.
 */
export async function deleteInboxItemsAsync(
  deps: InboxDeps,
  items: InboxDeleteItemInput[],
  options: InboxDeleteOptions & { signal?: AbortSignal } = {}
): Promise<InboxDeleteResult> {
  const mode: InboxDeleteMode = options.mode ?? 'recycle_bin';
  let inboxRoot: string;
  let libraryNormNames: Set<string>;
  if (options.preValidatedContext) {
    inboxRoot = options.preValidatedContext.inboxRoot;
    libraryNormNames = options.preValidatedContext.libraryNormNames;
  } else {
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
    inboxRoot = resolve(validation.normalizedPath);
    libraryNormNames = new Set(
      deps.db
        .select({ name: libraries.name })
        .from(libraries)
        .all()
        .map((l) => normalizeForMatch(l.name))
        .filter(Boolean)
    );
  }

  const validated: Array<{
    relPath: string;
    targetAbs: string;
    sourceKind: 'folder' | 'file';
    title?: string;
    author?: string | null;
    durationSec?: number;
  }> = [];
  const seen = new Set<string>();

  for (const item of items) {
    const relPath = normalizeRelPosix(item.sourceRelativePath);
    if (!relPath || relPath === '.' || relPath === '..' || relPath.includes('\0')) {
      throw new InboxValidationError(
        `Invalid inbox relative path: ${item.sourceRelativePath}`,
        400
      );
    }
    if (relPath.split('/')[0]?.toLowerCase() === '.recycle-bin') {
      throw new InboxValidationError(
        `Cannot delete internal recycle bin path: ${item.sourceRelativePath}`,
        400
      );
    }
    const targetAbs = resolve(inboxRoot, relPath);
    if (!isStrictlyInsideRoot(inboxRoot, targetAbs)) {
      throw new InboxValidationError(
        `Inbox item path escapes inbox root: ${item.sourceRelativePath}`,
        400
      );
    }
    if (seen.has(targetAbs.toLowerCase())) continue;
    seen.add(targetAbs.toLowerCase());

    if (!existsSync(targetAbs)) continue;

    if (!isRealPathInsideAnyRoot([inboxRoot], targetAbs)) {
      throw new InboxValidationError(
        `Inbox item symlink resolves outside inbox root: ${item.sourceRelativePath}`,
        400
      );
    }

    const lstat = lstatSync(targetAbs);
    if (lstat.isSymbolicLink()) {
      throw new InboxValidationError(
        `Refusing to delete symbolic link in inbox: ${item.sourceRelativePath}`,
        400
      );
    }

    const actualKind: 'folder' | 'file' = lstat.isDirectory() ? 'folder' : 'file';
    validated.push({
      relPath,
      targetAbs,
      sourceKind: actualKind,
      title: item.title,
      author: item.author,
      durationSec: item.durationSec,
    });
  }

  const deletedPaths: string[] = [];
  const recycledIds: string[] = [];
  const recycleBinAbsRoot = join(inboxRoot, '.recycle-bin');

  for (const entry of validated) {
    if (!existsSync(entry.targetAbs)) continue;

    if (mode === 'recycle_bin') {
      const recycledId = generateId();
      const nowIso = new Date().toISOString();
      const binRelativePath = posix.join('.recycle-bin', recycledId);
      const binItemAbsDir = join(recycleBinAbsRoot, recycledId);
      const movedEntries: Array<{ src: string; dest: string }> = [];

      try {
        await mkdirAsync(binItemAbsDir, { recursive: true });
        if (entry.sourceKind === 'folder') {
          const destFolderAbs = join(binItemAbsDir, basename(entry.targetAbs));
          const mix = inspectFolderMediaMix(entry.targetAbs);
          if (mix.hasAudio && mix.hasEbook) {
            const nonEbookFiles: Array<{ srcAbs: string; relFromRoot: string }> = [];
            collectNonEbookFilesRecursive(entry.targetAbs, entry.targetAbs, nonEbookFiles);
            await mkdirAsync(destFolderAbs, { recursive: true });
            for (const f of nonEbookFiles) {
              const dstFileAbs = join(destFolderAbs, f.relFromRoot);
              await mkdirAsync(dirname(dstFileAbs), { recursive: true });
              await movePathSafe(f.srcAbs, dstFileAbs, { signal: options.signal });
              movedEntries.push({ src: f.srcAbs, dest: dstFileAbs });
            }
            pruneEmptySubdirsRecursive(entry.targetAbs);
          } else {
            await movePathSafe(entry.targetAbs, destFolderAbs, { signal: options.signal });
            movedEntries.push({ src: entry.targetAbs, dest: destFolderAbs });
          }
        } else {
          const destFileAbs = join(binItemAbsDir, basename(entry.targetAbs));
          await movePathSafe(entry.targetAbs, destFileAbs, { signal: options.signal });
          movedEntries.push({ src: entry.targetAbs, dest: destFileAbs });

          const srcMeta = resolveSidecarMetadataPath(inboxRoot, entry.relPath);
          if (srcMeta && existsSync(srcMeta) && isRealPathInsideAnyRoot([inboxRoot], srcMeta)) {
            const dstMeta = join(binItemAbsDir, basename(srcMeta));
            await movePathSafe(srcMeta, dstMeta, { signal: options.signal });
            movedEntries.push({ src: srcMeta, dest: dstMeta });
          }
          const srcCue = resolveSidecarCuePath(inboxRoot, entry.relPath);
          if (srcCue && existsSync(srcCue) && isRealPathInsideAnyRoot([inboxRoot], srcCue)) {
            const dstCue = join(binItemAbsDir, basename(srcCue));
            await movePathSafe(srcCue, dstCue, { signal: options.signal });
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
              await movePathSafe(srcCover, dstCover, { signal: options.signal });
              movedEntries.push({ src: srcCover, dest: dstCover });
            }
          }
        }

        const sizeBytes = await computeInboxPathSizeBytesAsync(binItemAbsDir);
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
              await movePathSafe(m.dest, m.src);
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
      const mix = inspectFolderMediaMix(entry.targetAbs);
      if (mix.hasAudio && mix.hasEbook) {
        const nonEbookFiles: Array<{ srcAbs: string; relFromRoot: string }> = [];
        collectNonEbookFilesRecursive(entry.targetAbs, entry.targetAbs, nonEbookFiles);
        for (const f of nonEbookFiles) {
          await rmAsync(f.srcAbs, { force: true });
        }
        pruneEmptySubdirsRecursive(entry.targetAbs);
      } else {
        await rmAsync(entry.targetAbs, { recursive: true, force: true });
      }
    } else {
      await rmAsync(entry.targetAbs, { force: true });

      const srcMeta = resolveSidecarMetadataPath(inboxRoot, entry.relPath);
      if (srcMeta && existsSync(srcMeta) && isRealPathInsideAnyRoot([inboxRoot], srcMeta)) {
        await rmAsync(srcMeta, { force: true });
      }
      const srcCue = resolveSidecarCuePath(inboxRoot, entry.relPath);
      if (srcCue && existsSync(srcCue) && isRealPathInsideAnyRoot([inboxRoot], srcCue)) {
        await rmAsync(srcCue, { force: true });
      }
      for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
        const srcCover = resolveSidecarCoverPath(inboxRoot, entry.relPath, imgExt);
        if (srcCover && existsSync(srcCover) && isRealPathInsideAnyRoot([inboxRoot], srcCover)) {
          await rmAsync(srcCover, { force: true });
        }
      }
    }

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
