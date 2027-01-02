import type { Database } from 'bun:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { bookEbooks, bookVersions } from '../../db/schema';
import { generateId } from '../../lib/crypto';
import { resolveRealPathInsideRoot } from '../../lib/path-safety';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
} from '../../lib/sidecar';
import { ORG_DIR_TMP_PREFIX, ORG_TRACK_TMP_PREFIX } from '../../lib/temp-names';
import { updateBookAndTracksInDb } from './db-update';
import {
  cleanupEmptyAncestorDirs,
  evictStaleCifsDentry,
  type MovePathSafeOptions,
  movePathSafe,
  toPosix,
} from './fs-ops';
import type { OrganizeBookPlanItem } from './types';

export async function moveTrashedBookVersionsAcrossFolders(
  db: AppDatabase,
  bookId: string,
  srcFolderRoot: string,
  dstFolderRoot: string,
  moveOptions: MovePathSafeOptions | undefined,
  movedList: Array<{ from: string; to: string }>
): Promise<void> {
  if (srcFolderRoot === dstFolderRoot) return;
  const trashedVersions = db
    .select({ id: bookVersions.id, trashedRecycleDir: bookVersions.trashedRecycleDir })
    .from(bookVersions)
    .where(and(eq(bookVersions.bookId, bookId), isNotNull(bookVersions.trashedAt)))
    .all();
  for (const tv of trashedVersions) {
    if (!tv.trashedRecycleDir) continue;
    const srcAbs = resolveRealPathInsideRoot(srcFolderRoot, tv.trashedRecycleDir, { strict: true });
    const dstAbs = resolveRealPathInsideRoot(dstFolderRoot, tv.trashedRecycleDir, { strict: true });
    if (!srcAbs || !dstAbs || srcAbs === dstAbs || !existsSync(srcAbs) || existsSync(dstAbs)) {
      continue;
    }
    mkdirSync(dirname(dstAbs), { recursive: true });
    await movePathSafe(srcAbs, dstAbs, moveOptions);
    movedList.push({ from: srcAbs, to: dstAbs });
  }
}

export async function renameBookTracksTwoPhase(
  bookAbsDir: string,
  trackMoves: Array<{
    trackId: string;
    srcAbs: string;
    dstAbs: string;
  }>,
  moveOptions?: MovePathSafeOptions
): Promise<void> {
  const changing = trackMoves.filter((m) => m.srcAbs !== m.dstAbs);
  if (changing.length === 0) return;

  const staged: Array<{ trackId: string; origSrc: string; tempAbs: string; dstAbs: string }> = [];
  const finalized: Array<{ origSrc: string; tempAbs: string; dstAbs: string }> = [];
  const rollbackOptions = moveOptions ? { ...moveOptions, signal: undefined } : undefined;

  try {
    // Phase 1: move all changing tracks to unique temporary siblings inside bookAbsDir
    for (const move of changing) {
      const ext = extname(move.srcAbs);
      const tempAbs = join(bookAbsDir, `${ORG_TRACK_TMP_PREFIX}${move.trackId}${ext}`);
      await movePathSafe(move.srcAbs, tempAbs, moveOptions);
      staged.push({
        trackId: move.trackId,
        origSrc: move.srcAbs,
        tempAbs,
        dstAbs: move.dstAbs,
      });
    }

    // Phase 2: move all temp files to their final filenames
    for (const s of staged) {
      mkdirSync(dirname(s.dstAbs), { recursive: true });
      if (s.origSrc.toLowerCase() === s.dstAbs.toLowerCase()) {
        evictStaleCifsDentry(s.dstAbs, 'file');
      }
      if (existsSync(s.dstAbs)) {
        throw new Error(`Destination audio file already exists: ${basename(s.dstAbs)}`);
      }
      await movePathSafe(s.tempAbs, s.dstAbs, moveOptions);
      finalized.push({ origSrc: s.origSrc, tempAbs: s.tempAbs, dstAbs: s.dstAbs });
    }
  } catch (err) {
    // Two-phase rollback: first move finalized tracks back to their unique temp paths
    // so chained/swapped renames (e.g. 01->02, 02->03) never overwrite each other,
    // then move all staged temp files back to their original source paths.
    for (let i = finalized.length - 1; i >= 0; i--) {
      const f = finalized[i]!;
      try {
        if (existsSync(f.dstAbs)) {
          mkdirSync(dirname(f.tempAbs), { recursive: true });
          await movePathSafe(f.dstAbs, f.tempAbs, rollbackOptions);
        }
      } catch {
        // best-effort rollback
      }
    }
    for (let i = staged.length - 1; i >= 0; i--) {
      const s = staged[i]!;
      try {
        if (existsSync(s.tempAbs)) {
          mkdirSync(dirname(s.origSrc), { recursive: true });
          await movePathSafe(s.tempAbs, s.origSrc, rollbackOptions);
        }
      } catch {
        // best-effort rollback
      }
    }
    throw err;
  }

  // Clean up any now-empty subdirectories inside bookAbsDir (e.g. flattened CD1/CD2)
  for (const move of changing) {
    const oldDir = dirname(move.srcAbs);
    if (oldDir !== bookAbsDir) {
      cleanupEmptyAncestorDirs(oldDir, bookAbsDir);
    }
  }
}

export async function stageBookFolderToTemp(
  db: AppDatabase,
  sqlite: Database,
  item: OrganizeBookPlanItem,
  srcHasNestedOtherBooks: boolean,
  moveOptions?: MovePathSafeOptions
): Promise<{
  stagedBookRel: string;
  stagedBookAbs: string;
  stagedPathKind: 'folder' | 'file';
  stagedTracks: Array<{ trackId: string; currentRelativePath: string; currentFilename: string }>;
  movedToTemp?: Array<{ from: string; to: string }>;
  explicitAltMoves?: Array<{ versionId: string; oldSubdir: string; newSubdir: string }>;
}> {
  const folderRoot = resolve(item.folderFullPath);
  const srcAbs = resolve(folderRoot, item.currentRelativePath);
  const tempRel = `${ORG_DIR_TMP_PREFIX}${generateId()}`;
  const tempAbs = resolve(folderRoot, tempRel);

  if (item.currentPathKind === 'file' || srcHasNestedOtherBooks) {
    // Stage into a dedicated temp directory
    mkdirSync(tempAbs, { recursive: true });
    const stagedTracks: Array<{
      trackId: string;
      currentRelativePath: string;
      currentFilename: string;
    }> = [];
    const dbUpdates: Array<{
      trackId: string;
      oldRelPath: string;
      newRelPath: string;
      newFilename: string;
      absPath: string;
    }> = [];
    const movedToTemp: Array<{ from: string; to: string }> = [];
    const explicitAltMoves: Array<{ versionId: string; oldSubdir: string; newSubdir: string }> = [];
    const rollbackOpts = moveOptions ? { ...moveOptions, signal: undefined } : undefined;

    try {
      for (const t of item.tracks) {
        const tSrcAbs = resolve(folderRoot, t.currentRelativePath);
        const stagedFilename =
          item.currentPathKind === 'folder' &&
          t.currentRelativePath.startsWith(`${item.currentRelativePath}/`)
            ? t.currentRelativePath.slice(item.currentRelativePath.length + 1)
            : t.currentFilename;
        const tDstAbs = resolve(tempAbs, stagedFilename);
        mkdirSync(dirname(tDstAbs), { recursive: true });
        await movePathSafe(tSrcAbs, tDstAbs, moveOptions);
        movedToTemp.push({ from: tSrcAbs, to: tDstAbs });
        const newRel = toPosix(relative(folderRoot, tDstAbs));
        stagedTracks.push({
          trackId: t.trackId,
          currentRelativePath: newRel,
          currentFilename: basename(tDstAbs),
        });
        dbUpdates.push({
          trackId: t.trackId,
          oldRelPath: t.currentRelativePath,
          newRelPath: newRel,
          newFilename: basename(tDstAbs),
          absPath: tDstAbs,
        });
      }

      if (item.currentPathKind === 'file') {
        const sidecarMeta = resolveSidecarMetadataPath(folderRoot, item.currentRelativePath);
        if (sidecarMeta && existsSync(sidecarMeta)) {
          const dstMeta = join(tempAbs, 'metadata.json');
          await movePathSafe(sidecarMeta, dstMeta, moveOptions);
          movedToTemp.push({ from: sidecarMeta, to: dstMeta });
        }
        const sidecarCue = resolveSidecarCuePath(folderRoot, item.currentRelativePath);
        if (sidecarCue && existsSync(sidecarCue)) {
          const dstCue = join(tempAbs, basename(sidecarCue));
          await movePathSafe(sidecarCue, dstCue, moveOptions);
          movedToTemp.push({ from: sidecarCue, to: dstCue });
        }
        for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
          const sidecarCover = resolveSidecarCoverPath(
            folderRoot,
            item.currentRelativePath,
            imgExt
          );
          if (sidecarCover && existsSync(sidecarCover)) {
            const dstCover = join(tempAbs, `cover${imgExt}`);
            await movePathSafe(sidecarCover, dstCover, moveOptions);
            movedToTemp.push({ from: sidecarCover, to: dstCover });
          }
        }
      }

      if (item.currentPathKind === 'file' || srcHasNestedOtherBooks) {
        const libraryEbooks = db
          .select()
          .from(bookEbooks)
          .where(and(eq(bookEbooks.bookId, item.bookId), eq(bookEbooks.storageKind, 'library')))
          .all();
        for (const eb of libraryEbooks) {
          const ebSrcAbs = resolveRealPathInsideRoot(folderRoot, eb.relativePath, { strict: true });
          if (!ebSrcAbs || !existsSync(ebSrcAbs)) continue;
          const ebDstAbs = join(tempAbs, eb.filename);
          if (ebSrcAbs !== ebDstAbs && !existsSync(ebDstAbs)) {
            await movePathSafe(ebSrcAbs, ebDstAbs, moveOptions);
            movedToTemp.push({ from: ebSrcAbs, to: ebDstAbs });
          }
        }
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
          const altSrcAbs = resolveRealPathInsideRoot(folderRoot, alt.storageSubdir, {
            strict: true,
          });
          if (!altSrcAbs || !existsSync(altSrcAbs)) continue;
          const altNewSubdir = `${tempRel}/.versions/${alt.id}`;
          const altDstAbs = resolveRealPathInsideRoot(folderRoot, altNewSubdir, { strict: true });
          if (!altDstAbs) continue;
          mkdirSync(dirname(altDstAbs), { recursive: true });
          await movePathSafe(altSrcAbs, altDstAbs, moveOptions);
          movedToTemp.push({ from: altSrcAbs, to: altDstAbs });
          explicitAltMoves.push({
            versionId: alt.id,
            oldSubdir: alt.storageSubdir,
            newSubdir: altNewSubdir,
          });
        }
      }

      updateBookAndTracksInDb(
        db,
        sqlite,
        item.bookId,
        tempRel,
        dbUpdates,
        undefined,
        explicitAltMoves.length > 0
          ? { explicitAlternateVersionMoves: explicitAltMoves }
          : undefined
      );
    } catch (err) {
      for (let i = movedToTemp.length - 1; i >= 0; i--) {
        const m = movedToTemp[i]!;
        try {
          if (existsSync(m.to) && !existsSync(m.from)) {
            mkdirSync(dirname(m.from), { recursive: true });
            await movePathSafe(m.to, m.from, rollbackOpts);
          }
        } catch {
          // best-effort rollback
        }
      }
      cleanupEmptyAncestorDirs(tempAbs, folderRoot);
      throw err;
    }

    return {
      stagedBookRel: tempRel,
      stagedBookAbs: tempAbs,
      stagedPathKind: 'folder' as const,
      stagedTracks,
      movedToTemp,
      explicitAltMoves,
    };
  }

  // Normal folder book: instant atomic directory rename to temp sibling in root
  const rollbackOpts = moveOptions ? { ...moveOptions, signal: undefined } : undefined;
  await movePathSafe(srcAbs, tempAbs, moveOptions);
  const stagedTracks: Array<{
    trackId: string;
    currentRelativePath: string;
    currentFilename: string;
  }> = [];
  const dbUpdates: Array<{
    trackId: string;
    oldRelPath: string;
    newRelPath: string;
    newFilename: string;
    absPath: string;
  }> = [];

  for (const t of item.tracks) {
    const inside = t.currentRelativePath.startsWith(`${item.currentRelativePath}/`)
      ? t.currentRelativePath.slice(item.currentRelativePath.length + 1)
      : t.currentFilename;
    const newRel = `${tempRel}/${inside}`;
    const absPath = resolve(folderRoot, newRel);
    stagedTracks.push({
      trackId: t.trackId,
      currentRelativePath: newRel,
      currentFilename: t.currentFilename,
    });
    dbUpdates.push({
      trackId: t.trackId,
      oldRelPath: t.currentRelativePath,
      newRelPath: newRel,
      newFilename: t.currentFilename,
      absPath,
    });
  }

  try {
    updateBookAndTracksInDb(db, sqlite, item.bookId, tempRel, dbUpdates);
  } catch (err) {
    try {
      if (existsSync(tempAbs) && !existsSync(srcAbs)) {
        mkdirSync(dirname(srcAbs), { recursive: true });
        await movePathSafe(tempAbs, srcAbs, rollbackOpts);
      }
    } catch {
      // best-effort rollback
    }
    throw err;
  }

  return {
    stagedBookRel: tempRel,
    stagedBookAbs: tempAbs,
    stagedPathKind: 'folder' as const,
    stagedTracks,
    movedToTemp: undefined as Array<{ from: string; to: string }> | undefined,
    explicitAltMoves: undefined as
      | Array<{ versionId: string; oldSubdir: string; newSubdir: string }>
      | undefined,
  };
}
