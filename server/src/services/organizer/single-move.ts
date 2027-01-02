import type { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { bookEbooks, books, bookVersions } from '../../db/schema';
import { generateId } from '../../lib/crypto';
import { cueReferencesAnyFilename, rewriteCueFileReferences } from '../../lib/cue';
import {
  isEmptyDir,
  isRealPathInsideAnyRoot,
  isStrictlyDescendantCaseInsensitive,
  isStrictlyInsideRoot,
  normalizeRelPosix,
} from '../../lib/path-safety';
import { isStandaloneAudioRelativePath } from '../../lib/series-folder';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
} from '../../lib/sidecar';
import { ORG_DIR_TMP_PREFIX, ORG_TRACK_TMP_PREFIX } from '../../lib/temp-names';
import type { MetadataEmbedder } from '../embedder';
import { updateBookAndTracksInDb } from './db-update';
import {
  cleanupEmptyAncestorDirs,
  ensureAncestorDirCasing,
  evictStaleCifsDentry,
  hasExactOnDiskPath,
  isCompanionOnlyDir,
  isSameInode,
  type MovePathSafeOptions,
  mergeCompanionFilesFromStagedDir,
  movePathSafe,
  restoreCueFileSnapshots,
  rewriteCueFilesInDirs,
} from './fs-ops';
import { moveTrashedBookVersionsAcrossFolders, renameBookTracksTwoPhase } from './staging';
import type { OrganizeBookPlanItem } from './types';

export interface OrganizeMoveOverrideSource {
  currentRelativePath: string;
  currentPathKind: 'folder' | 'file';
  tracks: Array<{ trackId: string; currentRelativePath: string; currentFilename: string }>;
  originalSourceDirForCleanup?: string;
  movedToTemp?: Array<{ from: string; to: string }>;
  explicitAltMoves?: Array<{ versionId: string; oldSubdir: string; newSubdir: string }>;
}

export async function executeSingleBookMove(deps: {
  db: AppDatabase;
  sqlite: Database;
  embedder: MetadataEmbedder;
  item: OrganizeBookPlanItem;
  cleanEmptyFolders: boolean;
  srcHasNestedOtherBooks: boolean;
  signal?: AbortSignal;
  moveOptions?: MovePathSafeOptions;
  overrideSource?: OrganizeMoveOverrideSource;
}): Promise<{ status: 'succeeded' | 'skipped' | 'failed'; message: string }> {
  const {
    db,
    sqlite,
    embedder,
    item,
    cleanEmptyFolders,
    srcHasNestedOtherBooks,
    signal,
    moveOptions,
    overrideSource,
  } = deps;
  const effectiveMoveOptions: MovePathSafeOptions | undefined = moveOptions
    ? { signal, ...moveOptions, onTransferProgress: undefined }
    : signal
      ? { signal }
      : undefined;
  const audioMoveOptions: MovePathSafeOptions | undefined = moveOptions?.onTransferProgress
    ? { ...effectiveMoveOptions, onTransferProgress: moveOptions.onTransferProgress }
    : effectiveMoveOptions;
  const rollbackMoveOptions: MovePathSafeOptions | undefined = effectiveMoveOptions
    ? { ...effectiveMoveOptions, signal: undefined }
    : undefined;

  if (embedder.getJob(item.bookId)?.status === 'running') {
    return { status: 'skipped', message: 'Skipped: metadata embedding started for this book' };
  }

  // Re-validate book DB state at execution time in case the organize job waited in queue
  // while another operation moved, trashed, or deleted this book.
  if (!overrideSource) {
    const liveBook = db
      .select({
        id: books.id,
        relativePath: books.relativePath,
        trashedAt: books.trashedAt,
        missingAt: books.missingAt,
      })
      .from(books)
      .where(eq(books.id, item.bookId))
      .get();
    if (!liveBook || liveBook.trashedAt !== null || liveBook.missingAt !== null) {
      return {
        status: 'skipped',
        message: 'Skipped: book was removed, trashed, or marked missing before organize started',
      };
    }
    if (normalizeRelPosix(liveBook.relativePath) !== normalizeRelPosix(item.currentRelativePath)) {
      return {
        status: 'skipped',
        message: 'Skipped: book path changed after the organize plan was generated',
      };
    }
  }

  const srcFolderRoot = resolve(item.folderFullPath);
  const dstFolderRoot = resolve(item.targetFolderFullPath);
  const isSameRoot = srcFolderRoot === dstFolderRoot;
  const currentRel = overrideSource ? overrideSource.currentRelativePath : item.currentRelativePath;
  const currentPathKind = overrideSource ? overrideSource.currentPathKind : item.currentPathKind;
  const targetRel = item.targetRelativePath;

  const srcAbs = resolve(srcFolderRoot, currentRel);
  const dstAbs = resolve(dstFolderRoot, targetRel);

  if (
    !isStrictlyInsideRoot(srcFolderRoot, srcAbs) ||
    !isStrictlyInsideRoot(dstFolderRoot, dstAbs) ||
    !isRealPathInsideAnyRoot([srcFolderRoot], srcAbs) ||
    !isRealPathInsideAnyRoot([dstFolderRoot], dstAbs)
  ) {
    return { status: 'failed', message: 'Unsafe path outside library root' };
  }

  if (!existsSync(srcAbs)) {
    return { status: 'failed', message: 'Source path no longer exists on disk' };
  }

  const targetLocation = {
    libraryId: item.targetLibraryId,
    folderId: item.targetFolderId,
    libraryChanged: item.libraryChanged,
    folderChanged: item.targetFolderId !== item.folderId,
  };

  const curTracksById = new Map((overrideSource?.tracks ?? item.tracks).map((t) => [t.trackId, t]));

  // Case 1: Standalone single-file book promoted into a dedicated folder
  if (currentPathKind === 'file') {
    let srcIsDir = false;
    try {
      srcIsDir = statSync(srcAbs).isDirectory();
    } catch {
      srcIsDir = false;
    }
    if (srcIsDir) {
      return {
        status: 'failed',
        message: 'Source path is a directory, not a standalone audio file; refresh plan and retry',
      };
    }
    const oldParentDir = dirname(srcAbs);
    const isAlreadyInTargetDir =
      srcFolderRoot === dstFolderRoot &&
      (oldParentDir.toLowerCase() === dstAbs.toLowerCase() || isSameInode(oldParentDir, dstAbs));
    if (!isAlreadyInTargetDir && existsSync(dstAbs) && !isEmptyDir(dstAbs)) {
      return { status: 'failed', message: 'Destination folder already exists and is not empty' };
    }
    await ensureAncestorDirCasing({
      db,
      sqlite,
      folderRoot: dstFolderRoot,
      targetFolderId: item.targetFolderId,
      targetRelPath: targetRel,
      moveOptions: effectiveMoveOptions,
    });
    mkdirSync(dstAbs, { recursive: true });

    const onlyTrack = item.tracks[0] ?? null;
    const curTrack = onlyTrack ? (curTracksById.get(onlyTrack.trackId) ?? onlyTrack) : null;
    const standaloneLibraryEbooks = db
      .select()
      .from(bookEbooks)
      .where(and(eq(bookEbooks.bookId, item.bookId), eq(bookEbooks.storageKind, 'library')))
      .all();

    if (!onlyTrack && standaloneLibraryEbooks.length === 0) {
      return {
        status: 'failed',
        message: 'Standalone book has no audio track or library ebook to move',
      };
    }

    const dstTrackAbs = onlyTrack
      ? resolve(dstFolderRoot, onlyTrack.targetRelativePath)
      : join(dstAbs, basename(srcAbs));
    if (srcAbs !== dstTrackAbs && existsSync(dstTrackAbs) && !isSameInode(srcAbs, dstTrackAbs)) {
      return {
        status: 'failed',
        message: `Destination file already exists on disk: ${basename(dstTrackAbs)}`,
      };
    }

    const case1Moved: Array<{ from: string; to: string }> = [];
    const case1RollbackOpts = effectiveMoveOptions
      ? { ...effectiveMoveOptions, signal: undefined }
      : undefined;
    try {
      if (srcAbs !== dstTrackAbs) {
        if (srcAbs.toLowerCase() === dstTrackAbs.toLowerCase()) {
          const tmpTrackAbs = join(
            dirname(dstTrackAbs),
            `${ORG_TRACK_TMP_PREFIX}${onlyTrack?.trackId ?? item.bookId}${extname(srcAbs)}`
          );
          await movePathSafe(srcAbs, tmpTrackAbs, audioMoveOptions);
          case1Moved.push({ from: srcAbs, to: tmpTrackAbs });
          evictStaleCifsDentry(dstTrackAbs, 'file');
          await movePathSafe(tmpTrackAbs, dstTrackAbs, audioMoveOptions);
          case1Moved[case1Moved.length - 1] = { from: srcAbs, to: dstTrackAbs };
        } else {
          await movePathSafe(srcAbs, dstTrackAbs, audioMoveOptions);
          case1Moved.push({ from: srcAbs, to: dstTrackAbs });
        }
      }

      // Move and normalize sidecar metadata.json, .cue & cover.*
      const sidecarMeta = resolveSidecarMetadataPath(srcFolderRoot, currentRel);
      if (sidecarMeta && existsSync(sidecarMeta)) {
        const dstMeta = join(dstAbs, 'metadata.json');
        if (!existsSync(dstMeta)) {
          await movePathSafe(sidecarMeta, dstMeta, effectiveMoveOptions);
          case1Moved.push({ from: sidecarMeta, to: dstMeta });
        }
      }
      const sidecarCue = resolveSidecarCuePath(srcFolderRoot, currentRel);
      if (onlyTrack && curTrack && sidecarCue && existsSync(sidecarCue)) {
        const targetCueName = `${basename(onlyTrack.targetFilename, extname(onlyTrack.targetFilename))}.cue`;
        const dstCue = join(dstAbs, targetCueName);
        if (!existsSync(dstCue)) {
          await movePathSafe(sidecarCue, dstCue, effectiveMoveOptions);
          case1Moved.push({ from: sidecarCue, to: dstCue });
        }
        if (curTrack.currentFilename !== onlyTrack.targetFilename && existsSync(dstCue)) {
          rewriteCueFileReferences(
            dstCue,
            new Map([[curTrack.currentFilename.toLowerCase(), onlyTrack.targetFilename]])
          );
        }
      }
      for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
        const sidecarCover = resolveSidecarCoverPath(srcFolderRoot, currentRel, imgExt);
        if (sidecarCover && existsSync(sidecarCover)) {
          const dstCover = join(dstAbs, `cover${imgExt}`);
          if (!existsSync(dstCover)) {
            await movePathSafe(sidecarCover, dstCover, effectiveMoveOptions);
            case1Moved.push({ from: sidecarCover, to: dstCover });
          }
        }
      }

      // Move any library ebooks belonging to this standalone book that were not already moved as `srcAbs`
      for (const eb of standaloneLibraryEbooks) {
        const ebSrcAbs = resolve(srcFolderRoot, eb.relativePath);
        if (ebSrcAbs.toLowerCase() === srcAbs.toLowerCase()) continue;
        if (!existsSync(ebSrcAbs)) continue;
        const ebDstAbs = join(dstAbs, eb.filename);
        if (ebSrcAbs !== ebDstAbs && !existsSync(ebDstAbs)) {
          await movePathSafe(ebSrcAbs, ebDstAbs, effectiveMoveOptions);
          case1Moved.push({ from: ebSrcAbs, to: ebDstAbs });
        }
      }

      // Move any active non-primary alternate versions stored alongside the standalone book
      const case1AltMoves: Array<{ versionId: string; oldSubdir: string; newSubdir: string }> = [];
      const activeAltVersions = db
        .select({ id: bookVersions.id, storageSubdir: bookVersions.storageSubdir })
        .from(bookVersions)
        .where(
          and(
            eq(bookVersions.bookId, item.bookId),
            eq(bookVersions.isPrimary, false),
            isNull(bookVersions.trashedAt)
          )
        )
        .all();
      for (const alt of activeAltVersions) {
        if (!alt.storageSubdir) continue;
        const altSrcAbs = resolve(srcFolderRoot, alt.storageSubdir);
        if (!existsSync(altSrcAbs)) continue;
        const altNewSubdir = `${targetRel}/.versions/${alt.id}`;
        const altDstAbs = resolve(dstFolderRoot, altNewSubdir);
        if (altSrcAbs !== altDstAbs && !existsSync(altDstAbs)) {
          mkdirSync(dirname(altDstAbs), { recursive: true });
          await movePathSafe(altSrcAbs, altDstAbs, effectiveMoveOptions);
          case1Moved.push({ from: altSrcAbs, to: altDstAbs });
        }
        case1AltMoves.push({
          versionId: alt.id,
          oldSubdir: alt.storageSubdir,
          newSubdir: altNewSubdir,
        });
      }

      if (targetLocation?.folderChanged) {
        await moveTrashedBookVersionsAcrossFolders(
          db,
          item.bookId,
          srcFolderRoot,
          dstFolderRoot,
          effectiveMoveOptions,
          case1Moved
        );
      }

      updateBookAndTracksInDb(
        db,
        sqlite,
        item.bookId,
        targetRel,
        onlyTrack && curTrack
          ? [
              {
                trackId: onlyTrack.trackId,
                oldRelPath: curTrack.currentRelativePath,
                newRelPath: onlyTrack.targetRelativePath,
                newFilename: onlyTrack.targetFilename,
                absPath: dstTrackAbs,
              },
            ]
          : [],
        targetLocation,
        {
          ...(case1AltMoves.length > 0 ? { explicitAlternateVersionMoves: case1AltMoves } : {}),
          syncEbookFilenameRootDir: dstFolderRoot,
        }
      );
    } catch (err) {
      for (let i = case1Moved.length - 1; i >= 0; i--) {
        const m = case1Moved[i]!;
        try {
          if (existsSync(m.to) && !existsSync(m.from)) {
            mkdirSync(dirname(m.from), { recursive: true });
            await movePathSafe(m.to, m.from, case1RollbackOpts);
          }
        } catch {
          // best-effort rollback
        }
      }
      cleanupEmptyAncestorDirs(dstAbs, dstFolderRoot);
      throw err;
    }

    if (cleanEmptyFolders) {
      cleanupEmptyAncestorDirs(oldParentDir, srcFolderRoot);
    }

    return { status: 'succeeded', message: `Moved to ${targetRel}` };
  }

  // Case 2: Folder-based book with nested sibling books inside source directory
  if (srcHasNestedOtherBooks && !overrideSource) {
    if (existsSync(dstAbs) && !isEmptyDir(dstAbs)) {
      return { status: 'failed', message: 'Destination folder already exists and is not empty' };
    }
    await ensureAncestorDirCasing({
      db,
      sqlite,
      folderRoot: dstFolderRoot,
      targetFolderId: item.targetFolderId,
      targetRelPath: targetRel,
      moveOptions: effectiveMoveOptions,
    });
    mkdirSync(dstAbs, { recursive: true });

    const trackMoves = item.tracks.map((t) => {
      const cur = curTracksById.get(t.trackId) ?? t;
      return {
        trackId: t.trackId,
        srcAbs: resolve(srcFolderRoot, cur.currentRelativePath),
        dstAbs: resolve(dstFolderRoot, t.targetRelativePath),
      };
    });

    let case2TracksMoved = false;
    const case2MovedCompanions: Array<{ from: string; to: string }> = [];
    const case2CueSnapshots: Array<{ absPath: string; originalContent: Buffer }> = [];
    const case2AltMoves: Array<{ versionId: string; oldSubdir: string; newSubdir: string }> = [];
    const case2RollbackOpts = { ...moveOptions, signal: undefined };
    try {
      await renameBookTracksTwoPhase(dstAbs, trackMoves, audioMoveOptions);
      case2TracksMoved = true;

      // Move any library ebooks belonging to this book out of the shared source directory
      const case2LibraryEbooks = db
        .select()
        .from(bookEbooks)
        .where(and(eq(bookEbooks.bookId, item.bookId), eq(bookEbooks.storageKind, 'library')))
        .all();
      for (const eb of case2LibraryEbooks) {
        const ebSrcAbs = resolve(srcFolderRoot, eb.relativePath);
        if (!existsSync(ebSrcAbs)) continue;
        const ebDstAbs = join(dstAbs, eb.filename);
        if (ebSrcAbs !== ebDstAbs && !existsSync(ebDstAbs)) {
          await movePathSafe(ebSrcAbs, ebDstAbs, effectiveMoveOptions);
          case2MovedCompanions.push({ from: ebSrcAbs, to: ebDstAbs });
        }
      }

      // Move direct metadata.json / cover.* only if no audio files remain directly in srcAbs
      const remainingDirectEntries = readdirSync(srcAbs, { withFileTypes: true });
      const remainingDirectAudio = remainingDirectEntries.some(
        (e) => e.isFile() && isStandaloneAudioRelativePath(e.name)
      );
      const movedOldFilenamesLower = new Set(
        item.tracks.map((t) => (curTracksById.get(t.trackId) ?? t).currentFilename.toLowerCase())
      );
      const case2RenameMap = new Map<string, string>();
      for (const t of item.tracks) {
        const cur = curTracksById.get(t.trackId) ?? t;
        if (cur.currentFilename !== t.targetFilename) {
          case2RenameMap.set(cur.currentFilename.toLowerCase(), t.targetFilename);
        }
      }
      for (const entry of remainingDirectEntries) {
        if (!entry.isFile() || extname(entry.name).toLowerCase() !== '.cue') continue;
        const srcCue = join(srcAbs, entry.name);
        if (!remainingDirectAudio || cueReferencesAnyFilename(srcCue, movedOldFilenamesLower)) {
          const dstCue = join(dstAbs, entry.name);
          if (!existsSync(dstCue)) {
            await movePathSafe(srcCue, dstCue, effectiveMoveOptions);
            case2MovedCompanions.push({ from: srcCue, to: dstCue });
          }
          if (case2RenameMap.size > 0 && existsSync(dstCue)) {
            let origCue: Buffer | null = null;
            try {
              origCue = readFileSync(dstCue);
            } catch {
              // ignore
            }
            if (rewriteCueFileReferences(dstCue, case2RenameMap) && origCue !== null) {
              case2CueSnapshots.push({ absPath: dstCue, originalContent: origCue });
            }
          }
        }
      }
      if (!remainingDirectAudio) {
        const srcMeta = join(srcAbs, 'metadata.json');
        const dstMeta = join(dstAbs, 'metadata.json');
        if (existsSync(srcMeta) && !existsSync(dstMeta)) {
          await movePathSafe(srcMeta, dstMeta, effectiveMoveOptions);
          case2MovedCompanions.push({ from: srcMeta, to: dstMeta });
        }
        for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
          const srcCover = join(srcAbs, `cover${imgExt}`);
          const dstCover = join(dstAbs, `cover${imgExt}`);
          if (existsSync(srcCover) && !existsSync(dstCover)) {
            await movePathSafe(srcCover, dstCover, effectiveMoveOptions);
            case2MovedCompanions.push({ from: srcCover, to: dstCover });
          }
        }
      }

      // Relocate alternate active .versions/<versionId> directories belonging to this book
      const activeAltVersions = db
        .select({ id: bookVersions.id, storageSubdir: bookVersions.storageSubdir })
        .from(bookVersions)
        .where(
          and(
            eq(bookVersions.bookId, item.bookId),
            eq(bookVersions.isPrimary, false),
            isNull(bookVersions.trashedAt)
          )
        )
        .all();
      for (const alt of activeAltVersions) {
        if (!alt.storageSubdir) continue;
        const altSrcAbs = resolve(srcFolderRoot, alt.storageSubdir);
        if (!existsSync(altSrcAbs)) continue;
        const altNewSubdir = `${targetRel}/.versions/${alt.id}`;
        const altDstAbs = resolve(dstFolderRoot, altNewSubdir);
        if (altSrcAbs !== altDstAbs && !existsSync(altDstAbs)) {
          mkdirSync(dirname(altDstAbs), { recursive: true });
          await movePathSafe(altSrcAbs, altDstAbs, effectiveMoveOptions);
          case2MovedCompanions.push({ from: altSrcAbs, to: altDstAbs });
        }
        case2AltMoves.push({
          versionId: alt.id,
          oldSubdir: alt.storageSubdir,
          newSubdir: altNewSubdir,
        });
      }

      if (targetLocation?.folderChanged) {
        await moveTrashedBookVersionsAcrossFolders(
          db,
          item.bookId,
          srcFolderRoot,
          dstFolderRoot,
          effectiveMoveOptions,
          case2MovedCompanions
        );
      }

      updateBookAndTracksInDb(
        db,
        sqlite,
        item.bookId,
        targetRel,
        item.tracks.map((t) => {
          const cur = curTracksById.get(t.trackId) ?? t;
          return {
            trackId: t.trackId,
            oldRelPath: cur.currentRelativePath,
            newRelPath: t.targetRelativePath,
            newFilename: t.targetFilename,
            absPath: resolve(dstFolderRoot, t.targetRelativePath),
          };
        }),
        targetLocation,
        case2AltMoves.length > 0
          ? {
              rewriteNonPrimaryVersions: false,
              explicitAlternateVersionMoves: case2AltMoves,
              syncEbookFilenameRootDir: dstFolderRoot,
            }
          : { rewriteNonPrimaryVersions: false, syncEbookFilenameRootDir: dstFolderRoot }
      );
    } catch (err) {
      restoreCueFileSnapshots(case2CueSnapshots);
      for (let i = case2MovedCompanions.length - 1; i >= 0; i--) {
        const m = case2MovedCompanions[i]!;
        try {
          if (existsSync(m.to) && !existsSync(m.from)) {
            mkdirSync(dirname(m.from), { recursive: true });
            await movePathSafe(m.to, m.from, case2RollbackOpts);
          }
        } catch {
          // Best-effort rollback of companion/version file
        }
      }
      if (case2TracksMoved) {
        try {
          const reverseMoves = trackMoves
            .filter((m) => existsSync(m.dstAbs) && !existsSync(m.srcAbs))
            .map((m) => ({
              trackId: m.trackId,
              srcAbs: m.dstAbs,
              dstAbs: m.srcAbs,
            }));
          if (reverseMoves.length > 0) {
            await renameBookTracksTwoPhase(srcAbs, reverseMoves, case2RollbackOpts);
          }
        } catch {
          // Best-effort rollback of moved tracks
        }
      }
      cleanupEmptyAncestorDirs(dstAbs, dstFolderRoot);
      throw err;
    }

    if (cleanEmptyFolders) {
      cleanupEmptyAncestorDirs(srcAbs, srcFolderRoot);
    }

    return { status: 'succeeded', message: `Moved to ${targetRel}` };
  }

  // Case 3: Standard folder-based book move + optional track renames
  const folderMovedOnDisk = !isSameRoot || currentRel !== targetRel;
  const oldParentDir = overrideSource?.originalSourceDirForCleanup ?? dirname(srcAbs);
  let case3IsCaseOnlyRename = false;
  let case3StagedCompanionDirAbs: string | null = null;

  if (folderMovedOnDisk) {
    await ensureAncestorDirCasing({
      db,
      sqlite,
      folderRoot: dstFolderRoot,
      targetFolderId: item.targetFolderId,
      targetRelPath: targetRel,
      moveOptions: effectiveMoveOptions,
    });

    const isCaseOnlyRename =
      isSameRoot &&
      ((srcAbs.toLowerCase() === dstAbs.toLowerCase() &&
        (!existsSync(dstAbs) || isSameInode(srcAbs, dstAbs))) ||
        (existsSync(dstAbs) && isSameInode(srcAbs, dstAbs)));
    case3IsCaseOnlyRename = isCaseOnlyRename;
    const isDstInsideSrc = isSameRoot && isStrictlyDescendantCaseInsensitive(targetRel, currentRel);
    const isSrcInsideDst = isSameRoot && isStrictlyDescendantCaseInsensitive(currentRel, targetRel);

    if (
      isCaseOnlyRename &&
      hasExactOnDiskPath(dstFolderRoot, targetRel) &&
      (!existsSync(srcAbs) || isSameInode(srcAbs, dstAbs))
    ) {
      // Ancestor casing rename already placed this folder at the exact target path on disk.
    } else if (isCaseOnlyRename || isDstInsideSrc || isSrcInsideDst) {
      const tempDirAbs = resolve(srcFolderRoot, `${ORG_DIR_TMP_PREFIX}${generateId()}`);
      await movePathSafe(srcAbs, tempDirAbs, audioMoveOptions);
      try {
        if (isSrcInsideDst) {
          cleanupEmptyAncestorDirs(dirname(srcAbs), srcFolderRoot);
        }
        if (isCaseOnlyRename || isSrcInsideDst) {
          evictStaleCifsDentry(dstAbs, 'dir');
        }
        if (existsSync(dstAbs)) {
          if (isEmptyDir(dstAbs)) {
            rmdirSync(dstAbs);
          } else if (isCompanionOnlyDir(dstAbs)) {
            case3StagedCompanionDirAbs = resolve(
              dstFolderRoot,
              `${ORG_DIR_TMP_PREFIX}${generateId()}`
            );
            await movePathSafe(dstAbs, case3StagedCompanionDirAbs, effectiveMoveOptions);
          } else {
            throw new Error('Destination folder already exists and is not empty');
          }
        }
        mkdirSync(dirname(dstAbs), { recursive: true });
        await movePathSafe(tempDirAbs, dstAbs, audioMoveOptions);
      } catch (err) {
        // Attempt rollback of folder move
        try {
          if (existsSync(tempDirAbs) && !existsSync(srcAbs)) {
            mkdirSync(dirname(srcAbs), { recursive: true });
            await movePathSafe(tempDirAbs, srcAbs, rollbackMoveOptions);
          }
          if (
            case3StagedCompanionDirAbs &&
            existsSync(case3StagedCompanionDirAbs) &&
            !existsSync(dstAbs)
          ) {
            mkdirSync(dirname(dstAbs), { recursive: true });
            await movePathSafe(case3StagedCompanionDirAbs, dstAbs, rollbackMoveOptions);
            case3StagedCompanionDirAbs = null;
          }
        } catch {
          // best-effort rollback
        }
        cleanupEmptyAncestorDirs(dirname(dstAbs), dstFolderRoot);
        throw err;
      }
    } else {
      if (existsSync(dstAbs)) {
        if (isEmptyDir(dstAbs)) {
          rmdirSync(dstAbs);
        } else if (isCompanionOnlyDir(dstAbs)) {
          case3StagedCompanionDirAbs = resolve(
            dstFolderRoot,
            `${ORG_DIR_TMP_PREFIX}${generateId()}`
          );
          await movePathSafe(dstAbs, case3StagedCompanionDirAbs, effectiveMoveOptions);
        } else {
          return {
            status: 'failed',
            message: 'Destination folder already exists and is not empty',
          };
        }
      }
      try {
        mkdirSync(dirname(dstAbs), { recursive: true });
        await movePathSafe(srcAbs, dstAbs, audioMoveOptions);
      } catch (err) {
        if (
          case3StagedCompanionDirAbs &&
          existsSync(case3StagedCompanionDirAbs) &&
          !existsSync(dstAbs)
        ) {
          try {
            mkdirSync(dirname(dstAbs), { recursive: true });
            await movePathSafe(case3StagedCompanionDirAbs, dstAbs, rollbackMoveOptions);
            case3StagedCompanionDirAbs = null;
          } catch {
            // best-effort rollback
          }
        }
        cleanupEmptyAncestorDirs(dirname(dstAbs), dstFolderRoot);
        throw err;
      }
    }
  }

  // Rename tracks inside dstAbs (two-phase staging with rollback)
  const trackMovesInDst = item.tracks.map((t) => {
    const cur = curTracksById.get(t.trackId) ?? t;
    const curRelInFolder = cur.currentRelativePath.startsWith(`${currentRel}/`)
      ? cur.currentRelativePath.slice(currentRel.length + 1)
      : cur.currentFilename;
    return {
      trackId: t.trackId,
      srcAbs: resolve(dstAbs, curRelInFolder),
      dstAbs: resolve(dstFolderRoot, t.targetRelativePath),
    };
  });

  let case3TracksRenamed = false;
  let case3MovedCue: { from: string; to: string } | null = null;
  let case3CueSnapshots: Array<{ absPath: string; originalContent: Buffer }> = [];
  const case3MovedRecycledVersions: Array<{ from: string; to: string }> = [];
  try {
    await renameBookTracksTwoPhase(dstAbs, trackMovesInDst, effectiveMoveOptions);
    case3TracksRenamed = true;

    if (targetLocation?.folderChanged) {
      await moveTrashedBookVersionsAcrossFolders(
        db,
        item.bookId,
        srcFolderRoot,
        dstFolderRoot,
        effectiveMoveOptions,
        case3MovedRecycledVersions
      );
    }

    // Update .cue FILE references (and standalone .cue stem if staged from a single-file book)
    const renamesByDir = new Map<string, Map<string, string>>();
    for (const tm of trackMovesInDst) {
      const oldName = basename(tm.srcAbs);
      const newName = basename(tm.dstAbs);
      if (oldName !== newName) {
        const dirAbs = dirname(tm.dstAbs);
        const dirMap = renamesByDir.get(dirAbs) ?? new Map<string, string>();
        dirMap.set(oldName.toLowerCase(), newName);
        renamesByDir.set(dirAbs, dirMap);
      }
    }
    if (overrideSource && trackMovesInDst.length === 1) {
      const onlyMove = trackMovesInDst[0]!;
      const oldStem = basename(onlyMove.srcAbs, extname(onlyMove.srcAbs));
      const newStem = basename(onlyMove.dstAbs, extname(onlyMove.dstAbs));
      if (oldStem !== newStem) {
        const oldCue = join(dirname(onlyMove.dstAbs), `${oldStem}.cue`);
        const newCue = join(dirname(onlyMove.dstAbs), `${newStem}.cue`);
        if (existsSync(oldCue) && !existsSync(newCue)) {
          await movePathSafe(oldCue, newCue, effectiveMoveOptions);
          case3MovedCue = { from: oldCue, to: newCue };
        }
      }
    }
    case3CueSnapshots = rewriteCueFilesInDirs(renamesByDir);

    // Sync SQLite paths & mtime atomically
    updateBookAndTracksInDb(
      db,
      sqlite,
      item.bookId,
      targetRel,
      item.tracks.map((t) => {
        const cur = curTracksById.get(t.trackId) ?? t;
        return {
          trackId: t.trackId,
          oldRelPath: cur.currentRelativePath,
          newRelPath: t.targetRelativePath,
          newFilename: t.targetFilename,
          absPath: resolve(dstFolderRoot, t.targetRelativePath),
        };
      }),
      targetLocation,
      { syncEbookFilenameRootDir: dstFolderRoot }
    );
  } catch (err) {
    const rollbackOpts = { ...moveOptions, signal: undefined };
    for (let i = case3MovedRecycledVersions.length - 1; i >= 0; i--) {
      const m = case3MovedRecycledVersions[i]!;
      try {
        if (existsSync(m.to) && !existsSync(m.from)) {
          mkdirSync(dirname(m.from), { recursive: true });
          await movePathSafe(m.to, m.from, rollbackOpts);
        }
      } catch {
        // Best-effort rollback of recycled version dir
      }
    }
    restoreCueFileSnapshots(case3CueSnapshots);
    if (case3MovedCue && existsSync(case3MovedCue.to) && !existsSync(case3MovedCue.from)) {
      try {
        await movePathSafe(case3MovedCue.to, case3MovedCue.from, rollbackOpts);
      } catch {
        // Best-effort rollback of cue rename
      }
    }
    if (case3TracksRenamed) {
      try {
        const reverseTrackMoves = trackMovesInDst
          .filter((m) => m.srcAbs !== m.dstAbs && existsSync(m.dstAbs))
          .map((m) => ({
            trackId: m.trackId,
            srcAbs: m.dstAbs,
            dstAbs: m.srcAbs,
          }));
        if (reverseTrackMoves.length > 0) {
          await renameBookTracksTwoPhase(dstAbs, reverseTrackMoves, rollbackOpts);
        }
      } catch {
        // Best-effort rollback of track renames
      }
    }
    if (folderMovedOnDisk && existsSync(dstAbs) && (!existsSync(srcAbs) || case3IsCaseOnlyRename)) {
      try {
        const isAncestorDescendant =
          isSameRoot &&
          (isStrictlyDescendantCaseInsensitive(targetRel, currentRel) ||
            isStrictlyDescendantCaseInsensitive(currentRel, targetRel));
        if (isAncestorDescendant || case3IsCaseOnlyRename) {
          const rollbackTmp = resolve(srcFolderRoot, `${ORG_DIR_TMP_PREFIX}${generateId()}`);
          await movePathSafe(dstAbs, rollbackTmp, rollbackOpts);
          if (case3IsCaseOnlyRename) {
            evictStaleCifsDentry(srcAbs, 'dir');
          }
          mkdirSync(dirname(srcAbs), { recursive: true });
          await movePathSafe(rollbackTmp, srcAbs, rollbackOpts);
        } else {
          mkdirSync(dirname(srcAbs), { recursive: true });
          await movePathSafe(dstAbs, srcAbs, rollbackOpts);
        }
      } catch {
        // Best-effort rollback of folder move
      }
    }
    if (
      case3StagedCompanionDirAbs &&
      existsSync(case3StagedCompanionDirAbs) &&
      !existsSync(dstAbs)
    ) {
      try {
        mkdirSync(dirname(dstAbs), { recursive: true });
        await movePathSafe(case3StagedCompanionDirAbs, dstAbs, rollbackOpts);
      } catch {
        // Best-effort rollback of staged companion dir
      }
    }
    throw err;
  }

  // Merge any staged leftover companion files AFTER DB commit so a DB failure never
  // leaves companions merged into a rolled-back folder.
  if (case3StagedCompanionDirAbs && existsSync(case3StagedCompanionDirAbs)) {
    try {
      await mergeCompanionFilesFromStagedDir(
        case3StagedCompanionDirAbs,
        dstAbs,
        rollbackMoveOptions
      );
    } catch {
      // Non-fatal: book move & DB update already succeeded
    }
  }

  if (cleanEmptyFolders && folderMovedOnDisk) {
    cleanupEmptyAncestorDirs(oldParentDir, srcFolderRoot);
  }

  const parts: string[] = [];
  if (item.folderChanged) parts.push(`Moved to ${targetRel}`);
  if (item.trackRenameCount > 0) {
    parts.push(
      `renamed ${item.trackRenameCount} ${item.trackRenameCount === 1 ? 'file' : 'files'}`
    );
  }
  return {
    status: 'succeeded',
    message: parts.length > 0 ? parts.join(' • ') : `Organized to ${targetRel}`,
  };
}
