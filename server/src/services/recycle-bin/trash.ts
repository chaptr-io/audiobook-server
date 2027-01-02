import { existsSync, statSync } from 'node:fs';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { bookEbooks, books, bookVersions, tracks } from '../../db/schema';
import {
  hasAnyPathInsideRoot,
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  resolveRealPathInsideRoot,
  sortResolvedPaths,
} from '../../lib/path-safety';
import { isStandaloneBookFileRelativePath, isStandaloneFileBook } from '../../lib/series-folder';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
} from '../../lib/sidecar';
import type { AppDependencies } from '../../types';
import { recordBookDiff } from '../book-history';
import {
  loadLibraryFolderRootMap,
  resolveBookRootDirFromMap,
  resolveTrackRootDirFromMap,
} from '../libraries';
import {
  cleanupEmptyParentDirs,
  computePathSizeBytes,
  getActiveVersionTracksForBook,
  movePathAsync,
  toPosixRelative,
} from './helpers';
import { RECYCLE_BIN_DIR_NAME, type RecycleMoveResult, SIDECAR_COVER_EXTS } from './types';

export interface MoveBooksToRecycleBinPreloaded {
  folderRootMap?: ReadonlyMap<string, string>;
  sortedOtherActiveBookPaths?: readonly string[];
  skipEmitEvent?: boolean;
  trashedBatchId?: string | null;
  trashedBatchLabel?: string | null;
}

export async function moveBooksToRecycleBin(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  bookIds: string[],
  actorUserId: string | null,
  actorUsername: string | null = null,
  preloaded?: MoveBooksToRecycleBinPreloaded
): Promise<RecycleMoveResult> {
  const uniqueIds = Array.from(new Set(bookIds));
  if (uniqueIds.length === 0) {
    return { trashedCount: 0, filesMovedCount: 0, trashedBookIds: [], warnings: [] };
  }

  const targetBooks = deps.db
    .select()
    .from(books)
    .where(and(inArray(books.id, uniqueIds), isNull(books.trashedAt)))
    .all();

  if (targetBooks.length === 0) {
    return { trashedCount: 0, filesMovedCount: 0, trashedBookIds: [], warnings: [] };
  }

  const folderRootMap = preloaded?.folderRootMap ?? loadLibraryFolderRootMap(deps.db);
  const bookFolderIdByBookId = new Map<string, string | null>(
    targetBooks.map((b) => [b.id, b.folderId])
  );

  let sortedOtherActiveBookPaths = preloaded?.sortedOtherActiveBookPaths;
  if (!sortedOtherActiveBookPaths) {
    const selectedSet = new Set(targetBooks.map((b) => b.id));
    const otherPaths: string[] = [];
    const activePathRows = deps.db
      .select({ id: books.id, folderId: books.folderId, relativePath: books.relativePath })
      .from(books)
      .where(isNull(books.trashedAt))
      .all();
    for (const other of activePathRows) {
      if (selectedSet.has(other.id)) continue;
      const otherRoot = resolve(resolveBookRootDirFromMap(folderRootMap, deps.config, other));
      otherPaths.push(resolve(otherRoot, other.relativePath));
    }
    sortedOtherActiveBookPaths = sortResolvedPaths(otherPaths);
  }

  const nowIso = new Date().toISOString();
  const warnings: string[] = [];
  let filesMovedCount = 0;
  const trashedBookIds: string[] = [];

  for (const book of targetBooks) {
    const rootDir = resolve(resolveBookRootDirFromMap(folderRootMap, deps.config, book));
    const absBookPath = resolve(rootDir, book.relativePath);
    const binBookRelDir = posix.join(RECYCLE_BIN_DIR_NAME, book.id);
    const binBookAbsDir = resolve(rootDir, RECYCLE_BIN_DIR_NAME, book.id);

    const bookTracks = getActiveVersionTracksForBook(deps.db, book.id);
    const activeAltVersions = deps.db
      .select()
      .from(bookVersions)
      .where(and(eq(bookVersions.bookId, book.id), isNull(bookVersions.trashedAt)))
      .all()
      .filter((v) => Boolean(v.storageSubdir));

    let filesMoved = false;
    let newBookRelPath = binBookRelDir;
    const trackPathUpdates: Array<{ id: string; relativePath: string }> = [];
    const versionSubdirUpdates: Array<{ id: string; storageSubdir: string }> = [];
    const movedPaths: Array<{ from: string; to: string }> = [];
    const rollbackMovedFiles = async () => {
      if (filesMoved) {
        filesMoved = false;
        filesMovedCount = Math.max(0, filesMovedCount - 1);
      }
      for (let i = movedPaths.length - 1; i >= 0; i--) {
        const moved = movedPaths[i]!;
        try {
          if (existsSync(moved.to) && !existsSync(moved.from)) {
            await movePathAsync(moved.to, moved.from);
          }
        } catch {
          // Best-effort rollback of already-moved files
        }
      }
      await cleanupEmptyParentDirs(binBookAbsDir, rootDir);
    };

    const libraryEbooks = deps.db
      .select()
      .from(bookEbooks)
      .where(and(eq(bookEbooks.bookId, book.id), eq(bookEbooks.storageKind, 'library')))
      .all();
    const ebookPathUpdates: Array<{ id: string; relativePath: string }> = [];

    let moveFailed = false;
    const isSafePath =
      isStrictlyInsideRoot(rootDir, absBookPath) && isRealPathInsideAnyRoot([rootDir], absBookPath);
    if (!isSafePath) {
      warnings.push(`Skipped moving files for "${book.title}": unsafe path`);
    } else {
      const primaryTrackPaths = bookTracks
        .filter(
          (t) => !t.relativePath.startsWith('.versions/') && !t.relativePath.includes('/.versions/')
        )
        .map((t) => t.relativePath);
      const isStandaloneFile =
        isStandaloneBookFileRelativePath(book.relativePath) &&
        isStandaloneFileBook(book.relativePath, {
          trackRelativePaths:
            primaryTrackPaths.length > 0
              ? primaryTrackPaths
              : bookTracks.map((t) => t.relativePath),
          absBookPath,
        });
      const moveTracked = async (src: string, dest: string) => {
        await movePathAsync(src, dest);
        movedPaths.push({ from: src, to: dest });
      };
      try {
        if (isStandaloneFile) {
          const fileName = basename(book.relativePath);
          const destFileAbs = join(binBookAbsDir, fileName);
          if (existsSync(absBookPath)) {
            await moveTracked(absBookPath, destFileAbs);
            filesMoved = true;
            filesMovedCount++;
          }
          const sidecarMeta = resolveSidecarMetadataPath(rootDir, book.relativePath);
          if (sidecarMeta && existsSync(sidecarMeta)) {
            await moveTracked(sidecarMeta, join(binBookAbsDir, basename(sidecarMeta)));
          }
          const sidecarCue = resolveSidecarCuePath(rootDir, book.relativePath);
          if (sidecarCue && existsSync(sidecarCue)) {
            await moveTracked(sidecarCue, join(binBookAbsDir, basename(sidecarCue)));
          }
          for (const ext of SIDECAR_COVER_EXTS) {
            const sidecarCover = resolveSidecarCoverPath(rootDir, book.relativePath, ext);
            if (sidecarCover && existsSync(sidecarCover)) {
              await moveTracked(sidecarCover, join(binBookAbsDir, basename(sidecarCover)));
            }
          }
          const movedAltSubdirByVersionId = new Map<
            string,
            { oldPrefix: string; newRelDir: string }
          >();
          for (const v of activeAltVersions) {
            const oldRelDir = toPosixRelative(v.storageSubdir!).replace(/\/+$/, '');
            const srcVerAbs = resolveRealPathInsideRoot(rootDir, oldRelDir, { strict: true });
            const destVerRel = posix.join(binBookRelDir, '.versions', v.id);
            const destVerAbs = resolve(rootDir, destVerRel);
            if (srcVerAbs && existsSync(srcVerAbs)) {
              await moveTracked(srcVerAbs, destVerAbs);
              await cleanupEmptyParentDirs(dirname(srcVerAbs), rootDir);
            }
            versionSubdirUpdates.push({ id: v.id, storageSubdir: destVerRel });
            movedAltSubdirByVersionId.set(v.id, {
              oldPrefix: `${oldRelDir}/`,
              newRelDir: destVerRel,
            });
          }
          newBookRelPath = posix.join(binBookRelDir, fileName);
          for (const bookEbook of libraryEbooks) {
            if (
              toPosixRelative(bookEbook.relativePath).toLowerCase() ===
              toPosixRelative(book.relativePath).toLowerCase()
            ) {
              ebookPathUpdates.push({ id: bookEbook.id, relativePath: newBookRelPath });
            } else {
              const epubAbs = resolveRealPathInsideRoot(rootDir, bookEbook.relativePath, {
                strict: true,
              });
              if (epubAbs && existsSync(epubAbs)) {
                await moveTracked(epubAbs, join(binBookAbsDir, basename(bookEbook.relativePath)));
              }
              ebookPathUpdates.push({
                id: bookEbook.id,
                relativePath: posix.join(binBookRelDir, basename(bookEbook.relativePath)),
              });
            }
          }
          for (const t of bookTracks) {
            const altMapping = t.versionId ? movedAltSubdirByVersionId.get(t.versionId) : undefined;
            if (altMapping) {
              const tPosix = toPosixRelative(t.relativePath);
              const subRel = tPosix.startsWith(altMapping.oldPrefix)
                ? tPosix.slice(altMapping.oldPrefix.length)
                : basename(t.relativePath);
              trackPathUpdates.push({
                id: t.id,
                relativePath: posix.join(altMapping.newRelDir, subRel),
              });
            } else {
              trackPathUpdates.push({
                id: t.id,
                relativePath: posix.join(binBookRelDir, basename(t.relativePath)),
              });
            }
          }
        } else {
          const hasNestedOtherBook = hasAnyPathInsideRoot(sortedOtherActiveBookPaths, absBookPath);

          if (hasNestedOtherBook) {
            let movedAny = false;
            const bookRelPosix = toPosixRelative(book.relativePath).replace(/\/+$/, '');
            const seenBinDest = new Set<string>();
            for (const t of bookTracks) {
              const trackRoot = resolve(
                resolveTrackRootDirFromMap(folderRootMap, bookFolderIdByBookId, deps.config, t)
              );
              const trackAbs = resolve(trackRoot, t.relativePath);
              const trackRelPosix = toPosixRelative(t.relativePath);
              const rawSubRel = bookRelPosix
                ? posix.relative(bookRelPosix, trackRelPosix)
                : basename(trackRelPosix);
              const safeSubRel =
                !rawSubRel || rawSubRel === '.' || rawSubRel.startsWith('..')
                  ? basename(trackRelPosix)
                  : rawSubRel;
              const destTrackAbs = resolve(binBookAbsDir, safeSubRel);
              const destKey = destTrackAbs.toLowerCase();
              if (!isStrictlyInsideRoot(binBookAbsDir, destTrackAbs)) {
                throw new Error(`Unsafe recycle bin track destination: ${safeSubRel}`);
              }
              if (seenBinDest.has(destKey) || existsSync(destTrackAbs)) {
                throw new Error(`Duplicate track destination in recycle bin: ${safeSubRel}`);
              }
              seenBinDest.add(destKey);
              if (
                isStrictlyInsideRoot(trackRoot, trackAbs) &&
                isRealPathInsideAnyRoot([trackRoot], trackAbs) &&
                existsSync(trackAbs) &&
                statSync(trackAbs).isFile()
              ) {
                await moveTracked(trackAbs, destTrackAbs);
                movedAny = true;
              }
              trackPathUpdates.push({
                id: t.id,
                relativePath: posix.join(binBookRelDir, safeSubRel),
              });
            }
            for (const bookEbook of libraryEbooks) {
              const epubRelPosix = toPosixRelative(bookEbook.relativePath);
              const rawSubRel = bookRelPosix
                ? posix.relative(bookRelPosix, epubRelPosix)
                : basename(epubRelPosix);
              const safeSubRel =
                !rawSubRel || rawSubRel === '.' || rawSubRel.startsWith('..')
                  ? basename(epubRelPosix)
                  : rawSubRel;
              const srcEpubAbs = resolve(rootDir, bookEbook.relativePath);
              const destEpubAbs = resolve(binBookAbsDir, safeSubRel);
              if (
                isStrictlyInsideRoot(rootDir, srcEpubAbs) &&
                isRealPathInsideAnyRoot([rootDir], srcEpubAbs) &&
                isStrictlyInsideRoot(binBookAbsDir, destEpubAbs) &&
                isRealPathInsideAnyRoot([binBookAbsDir], destEpubAbs) &&
                existsSync(srcEpubAbs) &&
                statSync(srcEpubAbs).isFile()
              ) {
                await moveTracked(srcEpubAbs, destEpubAbs);
                movedAny = true;
              }
              ebookPathUpdates.push({
                id: bookEbook.id,
                relativePath: posix.join(binBookRelDir, safeSubRel),
              });
            }
            if (movedAny) {
              filesMoved = true;
              filesMovedCount++;
            }
            newBookRelPath = binBookRelDir;
            const sharedOrigPrefix = `${bookRelPosix}/`;
            for (const v of activeAltVersions) {
              const vPosix = toPosixRelative(v.storageSubdir!).replace(/\/+$/, '');
              if (vPosix.startsWith(sharedOrigPrefix)) {
                versionSubdirUpdates.push({
                  id: v.id,
                  storageSubdir: posix.join(binBookRelDir, vPosix.slice(sharedOrigPrefix.length)),
                });
              }
            }
            warnings.push(
              `Kept shared folder for "${book.title}" because another book exists inside it (moved audio files only).`
            );
          } else {
            const folderName = basename(book.relativePath);
            const destFolderAbs = join(binBookAbsDir, folderName);
            if (existsSync(absBookPath)) {
              await moveTracked(absBookPath, destFolderAbs);
              filesMoved = true;
              filesMovedCount++;
              await cleanupEmptyParentDirs(dirname(absBookPath), rootDir);
            }
            newBookRelPath = posix.join(binBookRelDir, folderName);
            const origPrefix = `${toPosixRelative(book.relativePath).replace(/\/+$/, '')}/`;
            for (const v of activeAltVersions) {
              const vPosix = toPosixRelative(v.storageSubdir!).replace(/\/+$/, '');
              if (vPosix.startsWith(origPrefix)) {
                versionSubdirUpdates.push({
                  id: v.id,
                  storageSubdir: posix.join(newBookRelPath, vPosix.slice(origPrefix.length)),
                });
              }
            }
            for (const t of bookTracks) {
              const tPosix = toPosixRelative(t.relativePath);
              const subRel = tPosix.startsWith(origPrefix)
                ? tPosix.slice(origPrefix.length)
                : basename(t.relativePath);
              trackPathUpdates.push({
                id: t.id,
                relativePath: posix.join(newBookRelPath, subRel),
              });
            }
            for (const bookEbook of libraryEbooks) {
              const ePosix = toPosixRelative(bookEbook.relativePath);
              const subRel = ePosix.startsWith(origPrefix)
                ? ePosix.slice(origPrefix.length)
                : basename(bookEbook.relativePath);
              ebookPathUpdates.push({
                id: bookEbook.id,
                relativePath: posix.join(newBookRelPath, subRel),
              });
            }
          }
        }
      } catch (err) {
        moveFailed = true;
        await rollbackMovedFiles();
        warnings.push(
          `Failed to move files for "${book.title}" to Recycle Bin: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    if (moveFailed) {
      continue;
    }

    const sizeBytes = filesMoved
      ? await computePathSizeBytes(binBookAbsDir)
      : bookTracks.reduce((sum, t) => sum + (t.sizeBytes ?? 0), 0) +
        libraryEbooks.reduce((sum, e) => sum + (e.sizeBytes ?? 0), 0);

    const tx = deps.sqlite.transaction(() => {
      deps.db
        .update(books)
        .set({
          trashedAt: nowIso,
          missingAt: nowIso,
          trashedOriginalRelativePath: book.relativePath,
          trashedByUserId: actorUserId,
          trashedFilesMoved: filesMoved,
          trashedSizeBytes: sizeBytes,
          trashedBatchId: preloaded?.trashedBatchId ?? null,
          trashedBatchLabel: preloaded?.trashedBatchLabel ?? null,
          relativePath: newBookRelPath,
          updatedAt: nowIso,
        })
        .where(eq(books.id, book.id))
        .run();

      for (const upd of trackPathUpdates) {
        deps.db
          .update(tracks)
          .set({
            relativePath: upd.relativePath,
            missingAt: nowIso,
            updatedAt: nowIso,
          })
          .where(eq(tracks.id, upd.id))
          .run();
      }

      for (const vUpd of versionSubdirUpdates) {
        deps.db
          .update(bookVersions)
          .set({
            storageSubdir: vUpd.storageSubdir,
          })
          .where(eq(bookVersions.id, vUpd.id))
          .run();
      }

      for (const eUpd of ebookPathUpdates) {
        deps.db
          .update(bookEbooks)
          .set({
            relativePath: eUpd.relativePath,
            updatedAt: nowIso,
          })
          .where(eq(bookEbooks.id, eUpd.id))
          .run();
      }
    });
    try {
      tx();
    } catch (dbErr) {
      await rollbackMovedFiles();
      warnings.push(
        `Failed to update database while moving "${book.title}" to Recycle Bin: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`
      );
      continue;
    }

    const afterBook = deps.db.select().from(books).where(eq(books.id, book.id)).get();
    if (afterBook) {
      recordBookDiff(deps.db, {
        before: book,
        after: afterBook,
        action: 'trash',
        source: 'recycle_bin',
        actor:
          actorUserId || actorUsername ? { userId: actorUserId, username: actorUsername } : null,
        recordIfEmpty: true,
      });
    }

    trashedBookIds.push(book.id);
  }

  if (!preloaded?.skipEmitEvent) {
    deps.events.emitLibraryUpdated('prune');
  }

  return {
    trashedCount: trashedBookIds.length,
    filesMovedCount,
    trashedBookIds,
    warnings,
  };
}
