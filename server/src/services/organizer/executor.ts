import type { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  bookEbooks,
  bookPathHistory,
  books,
  bookVersions,
  listeningSessions,
  tracks,
} from '../../db/schema';
import { generateId } from '../../lib/crypto';
import { cueReferencesAnyFilename, rewriteCueFileReferences } from '../../lib/cue';
import { syncLibraryEbookFilename } from '../../lib/ebook-files';
import { isAbortError } from '../../lib/ffprobe';
import { findExistingSidecarCoverPath } from '../../lib/image-info';
import {
  isEmptyDir,
  isRealPathInsideAnyRoot,
  isStrictlyDescendantCaseInsensitive,
  isStrictlyInsideRoot,
  normalizeRelPosix,
  pathsOverlapCaseInsensitive,
  resolveCoverPath,
} from '../../lib/path-safety';
import {
  isStandaloneAudioRelativePath,
  isStandaloneEbookRelativePath,
} from '../../lib/series-folder';

async function moveTrashedBookVersionsAcrossFolders(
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
    const srcAbs = resolve(srcFolderRoot, tv.trashedRecycleDir);
    const dstAbs = resolve(dstFolderRoot, tv.trashedRecycleDir);
    if (srcAbs === dstAbs || !existsSync(srcAbs) || existsSync(dstAbs)) continue;
    mkdirSync(dirname(dstAbs), { recursive: true });
    await movePathSafe(srcAbs, dstAbs, moveOptions);
    movedList.push({ from: srcAbs, to: dstAbs });
  }
}
import { getWriteSidecarCover } from '../../lib/app-settings';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
  writeSidecarCoverFromBytesOrCacheAsync,
} from '../../lib/sidecar';
import { ORG_DIR_TMP_PREFIX, ORG_TRACK_TMP_PREFIX } from '../../lib/temp-names';
import { recordBookDiff } from '../book-history';
import { buildItemDetails } from '../batch/result-details';
import type { MetadataEmbedder } from '../embedder';
import type { BatchJobItemResult } from '../events';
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
  toPosix,
} from './fs-ops';
import type {
  InternalOrganizePlan,
  OrganizeBookPlanItem,
  OrganizeBookProgressUpdate,
} from './types';

async function renameBookTracksTwoPhase(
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

function updateBookAndTracksInDb(
  db: AppDatabase,
  sqlite: Database,
  bookId: string,
  targetBookRelPath: string,
  trackUpdates: Array<{
    trackId: string;
    oldRelPath: string;
    newRelPath: string;
    newFilename: string;
    absPath: string;
  }>,
  targetLocation?: {
    libraryId: string;
    folderId: string | null;
    libraryChanged: boolean;
    folderChanged: boolean;
  },
  options?: {
    rewriteNonPrimaryVersions?: boolean;
    explicitAlternateVersionMoves?: ReadonlyArray<{
      versionId: string;
      oldSubdir: string;
      newSubdir: string;
    }>;
    syncEbookFilenameRootDir?: string;
  }
): void {
  const nowIso = new Date().toISOString();

  // Stat moved tracks outside the SQLite transaction to keep lock time minimal
  const mtimeByTrackId = new Map<string, number>();
  for (const u of trackUpdates) {
    try {
      const st = statSync(u.absPath);
      mtimeByTrackId.set(u.trackId, Math.trunc(st.mtimeMs));
    } catch {
      // ignore if stat fails
    }
  }

  const oldRelSet = new Set(trackUpdates.map((u) => u.oldRelPath));
  const needsTwoPassTrackUpdate =
    !targetLocation?.folderChanged &&
    trackUpdates.some((u) => u.newRelPath !== u.oldRelPath && oldRelSet.has(u.newRelPath));

  const beforeBook = db.select().from(books).where(eq(books.id, bookId)).get();

  const action = targetLocation?.libraryChanged ? 'move_library' : 'organize';
  const changedTracks = trackUpdates
    .filter((u) => u.oldRelPath !== u.newRelPath)
    .map((u) => ({ before: u.oldRelPath, after: u.newRelPath }));

  const tx = sqlite.transaction(() => {
    db.update(books)
      .set({
        relativePath: targetBookRelPath,
        ...(targetLocation?.libraryChanged ? { libraryId: targetLocation.libraryId } : {}),
        ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
        ...(!targetLocation?.libraryChanged ? { organizedAt: nowIso } : {}),
        updatedAt: nowIso,
      })
      .where(eq(books.id, bookId))
      .run();

    if (needsTwoPassTrackUpdate) {
      for (const u of trackUpdates) {
        if (u.newRelPath !== u.oldRelPath) {
          db.update(tracks)
            .set({ relativePath: `__org_tmp__/${u.trackId}` })
            .where(eq(tracks.id, u.trackId))
            .run();
        }
      }
    }

    for (const u of trackUpdates) {
      const mtimeMs = mtimeByTrackId.get(u.trackId);
      db.update(tracks)
        .set({
          relativePath: u.newRelPath,
          filename: u.newFilename,
          ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
          ...(mtimeMs !== undefined ? { mtimeMs } : {}),
          updatedAt: nowIso,
        })
        .where(eq(tracks.id, u.trackId))
        .run();
    }

    // Rewrite relativePath (and folderId) for all library-stored ebooks moved with the book
    if (
      beforeBook &&
      (beforeBook.relativePath !== targetBookRelPath || targetLocation?.folderChanged)
    ) {
      const existingEbooks = db
        .select()
        .from(bookEbooks)
        .where(and(eq(bookEbooks.bookId, bookId), eq(bookEbooks.storageKind, 'library')))
        .all();
      for (const existingEbook of existingEbooks) {
        const nextEbookRelPath =
          isStandaloneEbookRelativePath(targetBookRelPath) &&
          existingEbook.relativePath.toLowerCase() === beforeBook.relativePath.toLowerCase()
            ? targetBookRelPath
            : `${targetBookRelPath}/${
                existingEbook.relativePath.startsWith(`${beforeBook.relativePath}/`)
                  ? existingEbook.relativePath.slice(`${beforeBook.relativePath}/`.length)
                  : existingEbook.filename
              }`;
        db.update(bookEbooks)
          .set({
            relativePath: nextEbookRelPath,
            ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
            updatedAt: nowIso,
          })
          .where(eq(bookEbooks.id, existingEbook.id))
          .run();
      }
    }

    // Rewrite relativePath (and folderId) for any non-primary tracks (e.g. `.versions/<versionId>/...`)
    // that moved on disk along with the book folder or via explicit alternate-version moves.
    const explicitAltMoves = options?.explicitAlternateVersionMoves ?? [];
    if (explicitAltMoves.length > 0) {
      const updatedTrackIds = new Set(trackUpdates.map((u) => u.trackId));
      const altByVersionId = new Map(explicitAltMoves.map((m) => [m.versionId, m]));
      const otherBookTracks = db
        .select({
          id: tracks.id,
          versionId: tracks.versionId,
          relativePath: tracks.relativePath,
        })
        .from(tracks)
        .where(eq(tracks.bookId, bookId))
        .all();
      for (const t of otherBookTracks) {
        if (updatedTrackIds.has(t.id) || !t.versionId) continue;
        const move = altByVersionId.get(t.versionId);
        if (!move) continue;
        const oldAltPrefix = `${move.oldSubdir}/`;
        const relInside = t.relativePath.startsWith(oldAltPrefix)
          ? t.relativePath.slice(oldAltPrefix.length)
          : basename(t.relativePath);
        const rewrittenRel = `${move.newSubdir}/${relInside}`;
        db.update(tracks)
          .set({
            relativePath: rewrittenRel,
            ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
            updatedAt: nowIso,
          })
          .where(eq(tracks.id, t.id))
          .run();
      }
      for (const move of explicitAltMoves) {
        db.update(bookVersions)
          .set({ storageSubdir: move.newSubdir, updatedAt: nowIso })
          .where(eq(bookVersions.id, move.versionId))
          .run();
      }
    } else if (
      options?.rewriteNonPrimaryVersions !== false &&
      beforeBook &&
      (beforeBook.relativePath !== targetBookRelPath || targetLocation?.folderChanged)
    ) {
      const updatedTrackIds = new Set(trackUpdates.map((u) => u.trackId));
      const oldPrefix = `${beforeBook.relativePath}/`;
      const otherBookTracks = db
        .select({ id: tracks.id, relativePath: tracks.relativePath })
        .from(tracks)
        .where(eq(tracks.bookId, bookId))
        .all();
      for (const t of otherBookTracks) {
        if (updatedTrackIds.has(t.id)) continue;
        if (!t.relativePath.startsWith(oldPrefix)) continue;
        const rewrittenRel = `${targetBookRelPath}/${t.relativePath.slice(oldPrefix.length)}`;
        db.update(tracks)
          .set({
            relativePath: rewrittenRel,
            ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
            updatedAt: nowIso,
          })
          .where(eq(tracks.id, t.id))
          .run();
      }
      const otherBookVersions = db
        .select({ id: bookVersions.id, storageSubdir: bookVersions.storageSubdir })
        .from(bookVersions)
        .where(eq(bookVersions.bookId, bookId))
        .all();
      if (targetLocation?.folderChanged) {
        const trashedVersionIds = db
          .select({ id: bookVersions.id })
          .from(bookVersions)
          .where(and(eq(bookVersions.bookId, bookId), isNotNull(bookVersions.trashedAt)))
          .all()
          .map((v) => v.id);
        for (const vid of trashedVersionIds) {
          db.update(tracks)
            .set({ folderId: targetLocation.folderId, updatedAt: nowIso })
            .where(and(eq(tracks.bookId, bookId), eq(tracks.versionId, vid)))
            .run();
        }
      }
      for (const v of otherBookVersions) {
        if (!v.storageSubdir || !v.storageSubdir.startsWith(oldPrefix)) continue;
        const rewrittenSubdir = `${targetBookRelPath}/${v.storageSubdir.slice(oldPrefix.length)}`;
        db.update(bookVersions)
          .set({ storageSubdir: rewrittenSubdir })
          .where(eq(bookVersions.id, v.id))
          .run();
      }
    }

    if (targetLocation?.libraryChanged) {
      db.update(listeningSessions)
        .set({
          libraryId: targetLocation.libraryId,
          updatedAt: nowIso,
        })
        .where(eq(listeningSessions.bookId, bookId))
        .run();
    }

    if (beforeBook) {
      db.insert(bookPathHistory)
        .values({
          id: generateId(),
          bookId,
          action,
          previousRelativePath: beforeBook.relativePath,
          newRelativePath: targetBookRelPath,
          trackChangesJson: JSON.stringify(changedTracks),
          actorUserId: null,
          actorUsername: null,
          createdAt: nowIso,
        })
        .run();
    }
  });
  tx();

  if (options?.syncEbookFilenameRootDir) {
    const updatedBook = db.select().from(books).where(eq(books.id, bookId)).get();
    if (updatedBook) {
      syncLibraryEbookFilename(db, updatedBook, options.syncEbookFilenameRootDir);
    }
  }

  if (beforeBook) {
    const afterBook = db.select().from(books).where(eq(books.id, bookId)).get();
    if (afterBook) {
      const extraChanges =
        changedTracks.length > 0
          ? [
              {
                field: 'renamedTracks',
                before: null,
                after:
                  changedTracks.length === 1
                    ? '1 audio file renamed'
                    : `${changedTracks.length} audio files renamed`,
                revertible: false,
              },
            ]
          : undefined;
      recordBookDiff(db, {
        before: beforeBook,
        after: afterBook,
        action,
        source: 'organizer',
        extraChanges,
        recordIfEmpty: true,
      });
    }
  }
}

async function stageBookFolderToTemp(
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
          const ebSrcAbs = resolve(folderRoot, eb.relativePath);
          if (!existsSync(ebSrcAbs)) continue;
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
          const altSrcAbs = resolve(folderRoot, alt.storageSubdir);
          if (!existsSync(altSrcAbs)) continue;
          const altNewSubdir = `${tempRel}/.versions/${alt.id}`;
          const altDstAbs = resolve(folderRoot, altNewSubdir);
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

export async function executeSingleBookMove(deps: {
  db: AppDatabase;
  sqlite: Database;
  embedder: MetadataEmbedder;
  item: OrganizeBookPlanItem;
  cleanEmptyFolders: boolean;
  srcHasNestedOtherBooks: boolean;
  signal?: AbortSignal;
  moveOptions?: MovePathSafeOptions;
  overrideSource?: {
    currentRelativePath: string;
    currentPathKind: 'folder' | 'file';
    tracks: Array<{ trackId: string; currentRelativePath: string; currentFilename: string }>;
    originalSourceDirForCleanup?: string;
    movedToTemp?: Array<{ from: string; to: string }>;
    explicitAltMoves?: Array<{ versionId: string; oldSubdir: string; newSubdir: string }>;
  };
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

/**
 * Executes an approved organize plan using topological dependency ordering and
 * temporary staging to break path-swap cycles, reporting per-book progress and
 * honoring AbortSignal cancellation between units of work.
 */
function buildOrganizeItemDetails(item: OrganizeBookPlanItem) {
  return buildItemDetails([
    item.currentRelativePath && {
      label: 'From',
      value: item.currentRelativePath,
      mono: true,
      fullWidth: true,
    },
    item.targetRelativePath && {
      label: 'To',
      value: item.targetRelativePath,
      mono: true,
      fullWidth: true,
    },
    item.libraryChanged && { label: 'Library move', value: 'Yes' },
    item.trackRenameCount > 0 && {
      label: 'Tracks renamed',
      value: String(item.trackRenameCount),
    },
    item.warnings.length > 0 && {
      label: 'Warnings',
      value: item.warnings.join('; '),
      tone: 'warning',
      fullWidth: true,
    },
  ]);
}

export async function executeOrganizePlan(params: {
  db: AppDatabase;
  sqlite: Database;
  embedder: MetadataEmbedder;
  coversDir?: string;
  internalPlan: InternalOrganizePlan;
  selectedBookIds?: ReadonlySet<string>;
  signal?: AbortSignal;
  onStartBook: (bookId: string, title: string) => void;
  onBookProgress?: (bookId: string, update: OrganizeBookProgressUpdate) => void;
  onFinishBook: (result: BatchJobItemResult) => void;
}): Promise<{ cancelled: boolean; succeededCount: number; modifiedLibraryIds: Set<string> }> {
  const {
    db,
    sqlite,
    embedder,
    coversDir,
    internalPlan,
    selectedBookIds,
    signal,
    onStartBook,
    onBookProgress,
    onFinishBook,
  } = params;

  const movableItems: OrganizeBookPlanItem[] = [];
  const deselectedIds = new Set<string>();

  for (const item of internalPlan.plan.items) {
    if (item.status !== 'move') continue;
    if (selectedBookIds && !selectedBookIds.has(item.bookId)) {
      deselectedIds.add(item.bookId);
      continue;
    }
    movableItems.push(item);
  }

  // If the admin deselected some books from the preview, ensure remaining books
  // don't try to move into a path occupied by a deselected stationary book.
  if (deselectedIds.size > 0) {
    const deselectedItems = internalPlan.plan.items.filter((it) => deselectedIds.has(it.bookId));
    const filtered: OrganizeBookPlanItem[] = [];
    for (const item of movableItems) {
      const blockedByDeselected = deselectedItems.find(
        (d) =>
          d.folderId === item.targetFolderId &&
          d.folderFullPath === item.targetFolderFullPath &&
          pathsOverlapCaseInsensitive(item.targetRelativePath, d.currentRelativePath)
      );
      if (blockedByDeselected) {
        const orgDetails = buildOrganizeItemDetails(item);
        onStartBook(item.bookId, item.title);
        onFinishBook({
          bookId: item.bookId,
          title: item.title,
          status: 'skipped',
          message: `Skipped: destination occupied by deselected book "${blockedByDeselected.title}"`,
          ...(orgDetails ? { details: orgDetails } : {}),
        });
      } else {
        filtered.push(item);
      }
    }
    movableItems.length = 0;
    movableItems.push(...filtered);
  }

  // Build dependency graph: A depends on B if A's target path overlaps B's source path in the same folder root
  const byId = new Map(movableItems.map((it) => [it.bookId, it]));
  const dependents = new Map<string, Set<string>>(); // B -> set of A that wait on B
  const inDegree = new Map<string, number>();

  for (const item of movableItems) {
    dependents.set(item.bookId, new Set());
    inDegree.set(item.bookId, 0);
  }

  interface IndexedSourceItem {
    item: OrganizeBookPlanItem;
    currentLower: string;
  }
  const sourceByFolderKey = new Map<string, IndexedSourceItem[]>();
  const sourceByFolderAndLower = new Map<string, Map<string, IndexedSourceItem[]>>();
  for (const b of movableItems) {
    const key = `${b.folderId ?? ''}::${b.folderFullPath}`;
    const currentLower = normalizeRelPosix(b.currentRelativePath).toLowerCase();
    const entry: IndexedSourceItem = { item: b, currentLower };
    const list = sourceByFolderKey.get(key) ?? [];
    list.push(entry);
    sourceByFolderKey.set(key, list);

    let lowerMap = sourceByFolderAndLower.get(key);
    if (!lowerMap) {
      lowerMap = new Map();
      sourceByFolderAndLower.set(key, lowerMap);
    }
    const bucket = lowerMap.get(currentLower) ?? [];
    bucket.push(entry);
    lowerMap.set(currentLower, bucket);
  }
  for (const list of sourceByFolderKey.values()) {
    list.sort((x, y) =>
      x.currentLower < y.currentLower ? -1 : x.currentLower > y.currentLower ? 1 : 0
    );
  }

  const lowerBoundSource = (list: readonly IndexedSourceItem[], target: string): number => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid]!.currentLower < target) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  };

  for (const a of movableItems) {
    const dstKey = `${a.targetFolderId ?? ''}::${a.targetFolderFullPath}`;
    const srcList = sourceByFolderKey.get(dstKey);
    const lowerMap = sourceByFolderAndLower.get(dstKey);
    if (!srcList || !lowerMap) continue;

    const targetLower = normalizeRelPosix(a.targetRelativePath).toLowerCase();
    const matchedIds = new Set<string>();
    const addMatch = (b: OrganizeBookPlanItem) => {
      if (b.bookId === a.bookId || matchedIds.has(b.bookId)) return;
      matchedIds.add(b.bookId);
      dependents.get(b.bookId)!.add(a.bookId);
      inDegree.set(a.bookId, (inDegree.get(a.bookId) ?? 0) + 1);
    };

    // Exact match
    for (const entry of lowerMap.get(targetLower) ?? []) {
      addMatch(entry.item);
    }
    // Ancestors of targetLower
    if (targetLower !== '') {
      for (const entry of lowerMap.get('') ?? []) {
        addMatch(entry.item);
      }
      let slashIdx = targetLower.indexOf('/');
      while (slashIdx !== -1) {
        for (const entry of lowerMap.get(targetLower.slice(0, slashIdx)) ?? []) {
          addMatch(entry.item);
        }
        slashIdx = targetLower.indexOf('/', slashIdx + 1);
      }
    }
    // Descendants of targetLower
    const descPrefix = targetLower ? `${targetLower}/` : '';
    const startIdx = descPrefix ? lowerBoundSource(srcList, descPrefix) : 0;
    for (let idx = startIdx; idx < srcList.length; idx++) {
      const entry = srcList[idx]!;
      if (descPrefix && !entry.currentLower.startsWith(descPrefix)) break;
      addMatch(entry.item);
    }
  }

  // Kahn's topological queue
  const queue: string[] = [];
  for (const item of movableItems) {
    if ((inDegree.get(item.bookId) ?? 0) === 0) {
      queue.push(item.bookId);
    }
  }

  const processed = new Set<string>();
  const modifiedLibraryIds = new Set<string>();
  let succeededCount = 0;
  let cancelled = false;

  const runBook = async (
    item: OrganizeBookPlanItem,
    overrideSource?: Parameters<typeof executeSingleBookMove>[0]['overrideSource'],
    ignoreAbort = false
  ) => {
    onStartBook(item.bookId, item.title);
    onBookProgress?.(item.bookId, {
      stage: item.libraryChanged ? 'Moving to library' : 'Moving files',
      currentFile: null,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      bookFraction: 0,
    });
    try {
      const outcome = await executeSingleBookMove({
        db,
        sqlite,
        embedder,
        item,
        cleanEmptyFolders: internalPlan.cleanEmptyFoldersByBookId.get(item.bookId) ?? true,
        srcHasNestedOtherBooks:
          internalPlan.srcHasNestedOtherBooksByBookId.get(item.bookId) ?? false,
        signal: ignoreAbort ? undefined : signal,
        moveOptions: onBookProgress
          ? {
              onTransferProgress: (p) => {
                onBookProgress(item.bookId, {
                  stage: 'Copying files',
                  currentFile: p.currentFile,
                  transferredBytes: p.transferredBytes,
                  totalBytes: p.totalBytes,
                  transferBytesPerSec: p.bytesPerSec,
                  bookFraction:
                    p.totalBytes > 0 ? Math.min(0.99, p.transferredBytes / p.totalBytes) : 0,
                });
              },
            }
          : undefined,
        overrideSource,
      });
      if (outcome.status === 'succeeded') {
        succeededCount++;
        if (coversDir && getWriteSidecarCover(db)) {
          const movedBook = db
            .select({ coverPath: books.coverPath, relativePath: books.relativePath })
            .from(books)
            .where(eq(books.id, item.bookId))
            .get();
          if (
            movedBook?.coverPath &&
            !findExistingSidecarCoverPath(item.targetFolderFullPath, movedBook.relativePath)
          ) {
            const safeCachedCoverPath = resolveCoverPath(coversDir, movedBook.coverPath);
            if (safeCachedCoverPath) {
              await writeSidecarCoverFromBytesOrCacheAsync({
                audiobooksDir: item.targetFolderFullPath,
                bookRelativePath: movedBook.relativePath,
                cachedCoverPath: safeCachedCoverPath,
              });
            }
          }
        }
        if (item.libraryId) modifiedLibraryIds.add(item.libraryId);
        if (item.targetLibraryId) modifiedLibraryIds.add(item.targetLibraryId);
      }
      const orgDetails = buildOrganizeItemDetails(item);
      onFinishBook({
        bookId: item.bookId,
        title: item.title,
        status: outcome.status,
        message: outcome.message,
        ...(orgDetails ? { details: orgDetails } : {}),
      });
      return outcome.status === 'succeeded';
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        cancelled = true;
        return false;
      }
      const orgDetails = buildOrganizeItemDetails(item);
      onFinishBook({
        bookId: item.bookId,
        title: item.title,
        status: 'failed',
        message: err instanceof Error ? err.message : String(err),
        ...(orgDetails ? { details: orgDetails } : {}),
      });
      return false;
    }
  };

  // Drain acyclic ready nodes, breaking any remaining swap cycles via temp staging
  const stagedOverrides = new Map<
    string,
    NonNullable<Parameters<typeof executeSingleBookMove>[0]['overrideSource']>
  >();

  while (processed.size < movableItems.length) {
    // Yield to the event loop between books so streaming, SSE, and cancel requests stay responsive
    await new Promise<void>((resolveTick) => setTimeout(resolveTick, 0));

    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    if (queue.length > 0) {
      const bookId = queue.shift()!;
      if (processed.has(bookId)) continue;
      processed.add(bookId);

      const item = byId.get(bookId)!;
      await runBook(item, stagedOverrides.get(bookId));
      stagedOverrides.delete(bookId);
      if (cancelled) {
        break;
      }

      for (const depId of dependents.get(bookId) ?? []) {
        const nextDeg = (inDegree.get(depId) ?? 1) - 1;
        inDegree.set(depId, nextDeg);
        if (nextDeg === 0 && !processed.has(depId)) {
          queue.push(depId);
        }
      }
      continue;
    }

    // Remaining unprocessed nodes contain at least one dependency cycle (e.g. Book 1 <-> Book 2 swap).
    // Pick an unstaged node that actually blocks at least one other unprocessed node.
    const cycleBreaker = movableItems.find(
      (it) =>
        !processed.has(it.bookId) &&
        !stagedOverrides.has(it.bookId) &&
        Array.from(dependents.get(it.bookId) ?? []).some((depId) => !processed.has(depId))
    );
    if (!cycleBreaker) {
      // Fallback safety: break out for any remaining unprocessed node to guarantee termination
      const fallback = movableItems.find((it) => !processed.has(it.bookId));
      if (!fallback) break;
      processed.add(fallback.bookId);
      await runBook(fallback, stagedOverrides.get(fallback.bookId));
      stagedOverrides.delete(fallback.bookId);
      continue;
    }

    try {
      const staged = await stageBookFolderToTemp(
        db,
        sqlite,
        cycleBreaker,
        internalPlan.srcHasNestedOtherBooksByBookId.get(cycleBreaker.bookId) ?? false,
        signal ? { signal } : undefined
      );
      stagedOverrides.set(cycleBreaker.bookId, {
        currentRelativePath: staged.stagedBookRel,
        currentPathKind: staged.stagedPathKind,
        tracks: staged.stagedTracks,
        originalSourceDirForCleanup: dirname(
          resolve(cycleBreaker.folderFullPath, cycleBreaker.currentRelativePath)
        ),
        movedToTemp: staged.movedToTemp,
        explicitAltMoves: staged.explicitAltMoves,
      });

      // Its original path is now vacated — release all dependents waiting on cycleBreaker!
      for (const depId of dependents.get(cycleBreaker.bookId) ?? []) {
        const nextDeg = (inDegree.get(depId) ?? 1) - 1;
        inDegree.set(depId, nextDeg);
        if (nextDeg === 0 && !processed.has(depId)) {
          queue.push(depId);
        }
      }

      // If cycleBreaker itself now has 0 inDegree, enqueue it too
      if ((inDegree.get(cycleBreaker.bookId) ?? 0) === 0) {
        queue.push(cycleBreaker.bookId);
      }
    } catch (err) {
      // Failed to stage cycle breaker — mark it failed and skip cycle release
      processed.add(cycleBreaker.bookId);
      const cycleDetails = buildOrganizeItemDetails(cycleBreaker);
      onStartBook(cycleBreaker.bookId, cycleBreaker.title);
      onFinishBook({
        bookId: cycleBreaker.bookId,
        title: cycleBreaker.title,
        status: 'failed',
        message: err instanceof Error ? err.message : String(err),
        ...(cycleDetails ? { details: cycleDetails } : {}),
      });
      for (const depId of dependents.get(cycleBreaker.bookId) ?? []) {
        const nextDeg = (inDegree.get(depId) ?? 1) - 1;
        inDegree.set(depId, nextDeg);
        if (nextDeg === 0 && !processed.has(depId)) {
          queue.push(depId);
        }
      }
    }
  }

  // If cancellation happened while a cycle-breaker book was staged in a temp directory,
  // try moving it to its target first; if the target is still occupied (e.g. another cycle
  // member wasn't moved due to cancellation), roll it back to its original source path
  // so nothing stays stranded in `__org-tmp-*`.
  for (const [bookId, override] of stagedOverrides.entries()) {
    if (!processed.has(bookId)) {
      const item = byId.get(bookId);
      if (item) {
        processed.add(bookId);
        const origFolderRoot = resolve(item.folderFullPath);
        const origAbs = resolve(origFolderRoot, item.currentRelativePath);
        const targetAbs = resolve(item.targetFolderFullPath, item.targetRelativePath);
        const targetOccupied = existsSync(targetAbs) && !isEmptyDir(targetAbs);
        if (targetOccupied) {
          try {
            const stagedAbs = resolve(origFolderRoot, override.currentRelativePath);
            if (override.movedToTemp && override.movedToTemp.length > 0) {
              // Standalone single-file or nested-siblings book: reverse individual file/version moves
              for (let i = override.movedToTemp.length - 1; i >= 0; i--) {
                const m = override.movedToTemp[i]!;
                if (existsSync(m.to) && !existsSync(m.from)) {
                  mkdirSync(dirname(m.from), { recursive: true });
                  await movePathSafe(m.to, m.from);
                }
              }
              cleanupEmptyAncestorDirs(stagedAbs, origFolderRoot);
              const reverseAltMoves = override.explicitAltMoves?.map((a) => ({
                versionId: a.versionId,
                oldSubdir: a.newSubdir,
                newSubdir: a.oldSubdir,
              }));
              updateBookAndTracksInDb(
                db,
                sqlite,
                item.bookId,
                item.currentRelativePath,
                item.tracks.map((t) => ({
                  trackId: t.trackId,
                  oldRelPath:
                    override.tracks.find((s) => s.trackId === t.trackId)?.currentRelativePath ??
                    t.currentRelativePath,
                  newRelPath: t.currentRelativePath,
                  newFilename: t.currentFilename,
                  absPath: resolve(origFolderRoot, t.currentRelativePath),
                })),
                undefined,
                reverseAltMoves && reverseAltMoves.length > 0
                  ? { explicitAlternateVersionMoves: reverseAltMoves }
                  : { rewriteNonPrimaryVersions: false }
              );
              continue;
            } else if (!existsSync(origAbs)) {
              mkdirSync(dirname(origAbs), { recursive: true });
              await movePathSafe(stagedAbs, origAbs);
              updateBookAndTracksInDb(
                db,
                sqlite,
                item.bookId,
                item.currentRelativePath,
                item.tracks.map((t) => ({
                  trackId: t.trackId,
                  oldRelPath:
                    override.tracks.find((s) => s.trackId === t.trackId)?.currentRelativePath ??
                    t.currentRelativePath,
                  newRelPath: t.currentRelativePath,
                  newFilename: t.currentFilename,
                  absPath: resolve(origFolderRoot, t.currentRelativePath),
                }))
              );
              continue;
            }
          } catch {
            // Fall through to runBook attempt
          }
        }
        await runBook(item, override, true);
      }
    }
  }

  return { cancelled, succeededCount, modifiedLibraryIds };
}
