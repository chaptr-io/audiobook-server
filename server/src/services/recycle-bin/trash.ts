import { existsSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, posix, resolve } from 'node:path';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { books, tracks } from '../../db/schema';
import { AUDIO_EXTENSIONS } from '../../lib/audio-formats';
import {
  hasAnyPathInsideRoot,
  isStrictlyInsideRoot,
  sortResolvedPaths,
} from '../../lib/path-safety';
import { isStandaloneFileBook } from '../../lib/series-folder';
import { resolveSidecarCoverPath, resolveSidecarMetadataPath } from '../../lib/sidecar';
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
  movePath,
  toPosixRelative,
} from './helpers';
import { RECYCLE_BIN_DIR_NAME, type RecycleMoveResult, SIDECAR_COVER_EXTS } from './types';

export interface MoveBooksToRecycleBinPreloaded {
  folderRootMap?: ReadonlyMap<string, string>;
  sortedOtherActiveBookPaths?: readonly string[];
}

export function moveBooksToRecycleBin(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  bookIds: string[],
  actorUserId: string | null,
  actorUsername: string | null = null,
  preloaded?: MoveBooksToRecycleBinPreloaded
): RecycleMoveResult {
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

    let filesMoved = false;
    let newBookRelPath = binBookRelDir;
    const trackPathUpdates: Array<{ id: string; relativePath: string }> = [];

    let moveFailed = false;
    const isSafePath = isStrictlyInsideRoot(rootDir, absBookPath);
    if (!isSafePath) {
      warnings.push(`Skipped moving files for "${book.title}": unsafe path`);
    } else {
      const primaryTrackPaths = bookTracks
        .filter((t) => !t.relativePath.includes('/.versions/'))
        .map((t) => t.relativePath);
      const isStandaloneFile =
        AUDIO_EXTENSIONS.has(extname(book.relativePath).toLowerCase()) &&
        isStandaloneFileBook(book.relativePath, {
          trackRelativePaths:
            primaryTrackPaths.length > 0
              ? primaryTrackPaths
              : bookTracks.map((t) => t.relativePath),
          absBookPath,
        });
      try {
        if (isStandaloneFile) {
          const fileName = basename(book.relativePath);
          const destFileAbs = join(binBookAbsDir, fileName);
          if (existsSync(absBookPath)) {
            movePath(absBookPath, destFileAbs);
            filesMoved = true;
            filesMovedCount++;
          }
          const sidecarMeta = resolveSidecarMetadataPath(rootDir, book.relativePath);
          if (sidecarMeta && existsSync(sidecarMeta)) {
            movePath(sidecarMeta, join(binBookAbsDir, basename(sidecarMeta)));
          }
          for (const ext of SIDECAR_COVER_EXTS) {
            const sidecarCover = resolveSidecarCoverPath(rootDir, book.relativePath, ext);
            if (sidecarCover && existsSync(sidecarCover)) {
              movePath(sidecarCover, join(binBookAbsDir, basename(sidecarCover)));
            }
          }
          newBookRelPath = posix.join(binBookRelDir, fileName);
          for (const t of bookTracks) {
            trackPathUpdates.push({
              id: t.id,
              relativePath: posix.join(binBookRelDir, basename(t.relativePath)),
            });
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
                existsSync(trackAbs) &&
                statSync(trackAbs).isFile()
              ) {
                movePath(trackAbs, destTrackAbs);
                movedAny = true;
              }
              trackPathUpdates.push({
                id: t.id,
                relativePath: posix.join(binBookRelDir, safeSubRel),
              });
            }
            if (movedAny) {
              filesMoved = true;
              filesMovedCount++;
            }
            newBookRelPath = binBookRelDir;
            warnings.push(
              `Kept shared folder for "${book.title}" because another book exists inside it (moved audio files only).`
            );
          } else {
            const folderName = basename(book.relativePath);
            const destFolderAbs = join(binBookAbsDir, folderName);
            if (existsSync(absBookPath)) {
              movePath(absBookPath, destFolderAbs);
              filesMoved = true;
              filesMovedCount++;
              cleanupEmptyParentDirs(dirname(absBookPath), rootDir);
            }
            newBookRelPath = posix.join(binBookRelDir, folderName);
            const origPrefix = `${toPosixRelative(book.relativePath).replace(/\/+$/, '')}/`;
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
          }
        }
      } catch (err) {
        moveFailed = true;
        warnings.push(
          `Failed to move files for "${book.title}" to Recycle Bin: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    if (moveFailed) {
      continue;
    }

    const sizeBytes = filesMoved
      ? computePathSizeBytes(binBookAbsDir)
      : bookTracks.reduce((sum, t) => sum + (t.sizeBytes ?? 0), 0);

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
    });
    tx();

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

  deps.events.emitLibraryUpdated('prune');

  return {
    trashedCount: trashedBookIds.length,
    filesMovedCount,
    trashedBookIds,
    warnings,
  };
}
