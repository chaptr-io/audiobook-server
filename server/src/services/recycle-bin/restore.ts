import { existsSync, mkdirSync, readdirSync, rmdirSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { bookEbooks, books, bookVersions, recycledInboxItems, tracks } from '../../db/schema';
import { getInboxConfig } from '../../lib/app-settings';
import {
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  resolveRealPathInsideRoot,
} from '../../lib/path-safety';
import { isStandaloneBookFileRelativePath, isStandaloneFileBook } from '../../lib/series-folder';
import type { AppDependencies } from '../../types';
import { type BookHistoryActor, recordBookDiff } from '../book-history';
import { getAlternateVersionDir, restoreBookVersion } from '../book-versions';
import { validateInboxPath } from '../inbox';
import { loadLibraryFolderRootMap, resolveBookRootDirFromMap } from '../libraries';
import {
  cleanupEmptyParentDirs,
  getActiveVersionTracksForBook,
  movePathAsync,
  toPosixRelative,
} from './helpers';
import { RECYCLE_BIN_DIR_NAME, type RecycleRestoreResult } from './types';

function removeDirTreeIfEmpty(dirAbs: string): boolean {
  if (!existsSync(dirAbs)) return true;
  let entries: import('node:fs').Dirent[];
  try {
    entries = readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return false;
  }
  let allEmpty = true;
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const childRemoved = removeDirTreeIfEmpty(join(dirAbs, entry.name));
      if (!childRemoved) allEmpty = false;
    } else {
      allEmpty = false;
    }
  }
  if (!allEmpty) return false;
  try {
    rmdirSync(dirAbs);
    return true;
  } catch {
    return false;
  }
}

export async function restoreRecycledBooks(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  bookIds: string[],
  actor: BookHistoryActor | null = null,
  options?: { skipEmitEvent?: boolean; folderRootMap?: ReadonlyMap<string, string> }
): Promise<RecycleRestoreResult> {
  const uniqueIds = Array.from(new Set(bookIds));
  if (uniqueIds.length === 0) {
    return { restoredCount: 0, restoredBookIds: [], conflicts: [], warnings: [] };
  }

  const targetBooks = deps.db
    .select()
    .from(books)
    .where(and(inArray(books.id, uniqueIds), isNotNull(books.trashedAt)))
    .all();

  const targetInboxItems = deps.db
    .select()
    .from(recycledInboxItems)
    .where(inArray(recycledInboxItems.id, uniqueIds))
    .all();

  const restoredBookIds: string[] = [];
  const restoredLibraryBookIds: string[] = [];
  const conflicts: Array<{ bookId: string; title: string; reason: string }> = [];
  const warnings: string[] = [];
  const nowIso = new Date().toISOString();
  const folderRootMap =
    targetBooks.length > 0
      ? (options?.folderRootMap ?? loadLibraryFolderRootMap(deps.db))
      : new Map<string, string>();

  for (const book of targetBooks) {
    const originalRel = book.trashedOriginalRelativePath;
    if (!originalRel) {
      conflicts.push({
        bookId: book.id,
        title: book.title,
        reason: 'Missing original path metadata',
      });
      continue;
    }

    // Check DB conflict at original path
    const existingAtPath = deps.db
      .select({ id: books.id })
      .from(books)
      .where(
        and(
          book.folderId ? eq(books.folderId, book.folderId) : isNull(books.folderId),
          eq(books.relativePath, originalRel)
        )
      )
      .get();

    if (existingAtPath && existingAtPath.id !== book.id) {
      conflicts.push({
        bookId: book.id,
        title: book.title,
        reason: `Another book already exists at "${originalRel}"`,
      });
      continue;
    }

    const rootDir = resolve(resolveBookRootDirFromMap(folderRootMap, deps.config, book));
    const destAbs = resolve(rootDir, originalRel);
    const binBookAbsDir = resolve(rootDir, RECYCLE_BIN_DIR_NAME, book.id);
    const currentAbs = resolve(rootDir, book.relativePath);

    if (!isStrictlyInsideRoot(rootDir, destAbs) || !isRealPathInsideAnyRoot([rootDir], destAbs)) {
      conflicts.push({
        bookId: book.id,
        title: book.title,
        reason: 'Original path is outside library folder',
      });
      continue;
    }

    const bookTracks = getActiveVersionTracksForBook(deps.db, book.id);
    const activeAltVersions = deps.db
      .select()
      .from(bookVersions)
      .where(and(eq(bookVersions.bookId, book.id), isNull(bookVersions.trashedAt)))
      .all()
      .filter((v) => Boolean(v.storageSubdir));
    const primaryTrackPaths = bookTracks
      .filter(
        (t) => !t.relativePath.startsWith('.versions/') && !t.relativePath.includes('/.versions/')
      )
      .map((t) => t.relativePath);

    const libraryEbooks = deps.db
      .select()
      .from(bookEbooks)
      .where(and(eq(bookEbooks.bookId, book.id), eq(bookEbooks.storageKind, 'library')))
      .all();

    const isStandaloneFile =
      isStandaloneBookFileRelativePath(originalRel) &&
      isStandaloneFileBook(book.relativePath, {
        trackRelativePaths:
          primaryTrackPaths.length > 0 ? primaryTrackPaths : bookTracks.map((t) => t.relativePath),
        absBookPath: currentAbs,
      });
    const isSharedFolderAudioOnly =
      !isStandaloneFile &&
      toPosixRelative(book.relativePath) === posix.join(RECYCLE_BIN_DIR_NAME, book.id);

    const movedPaths: Array<{ from: string; to: string }> = [];
    const rollbackMovedFiles = async () => {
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
    };
    const versionSubdirUpdates: Array<{ id: string; storageSubdir: string }> = [];
    const restoredAltSubdirByVersionId = new Map<
      string,
      { oldPrefix: string; newRelDir: string }
    >();

    if (book.trashedFilesMoved) {
      if (!isSharedFolderAudioOnly && existsSync(destAbs)) {
        conflicts.push({
          bookId: book.id,
          title: book.title,
          reason: `Destination already exists on disk at "${originalRel}"`,
        });
        continue;
      }

      if (isStandaloneFile && activeAltVersions.length > 0) {
        let altConflict: string | null = null;
        for (const v of activeAltVersions) {
          const origVer = getAlternateVersionDir(
            rootDir,
            { id: book.id, relativePath: originalRel, isSingleFile: true },
            v.id
          );
          if (existsSync(origVer.absDir)) {
            altConflict = `Alternate version destination already exists on disk at "${origVer.relDir}"`;
            break;
          }
        }
        if (altConflict) {
          conflicts.push({
            bookId: book.id,
            title: book.title,
            reason: altConflict,
          });
          continue;
        }
      }

      const sharedTrackMoves: Array<{ srcTrack: string; destTrack: string }> = [];
      if (isSharedFolderAudioOnly) {
        const binPrefixPosix = toPosixRelative(book.relativePath).replace(/\/+$/, '');
        let sharedConflict: string | null = null;
        for (const t of bookTracks) {
          const srcTrack = resolve(rootDir, t.relativePath);
          const trackRelPosix = toPosixRelative(t.relativePath);
          const rawSubRel = binPrefixPosix
            ? posix.relative(binPrefixPosix, trackRelPosix)
            : basename(trackRelPosix);
          const safeSubRel =
            !rawSubRel || rawSubRel === '.' || rawSubRel.startsWith('..')
              ? basename(trackRelPosix)
              : rawSubRel;
          const destTrack = resolve(destAbs, safeSubRel);
          if (
            !isStrictlyInsideRoot(rootDir, destTrack) ||
            !isRealPathInsideAnyRoot([rootDir], destTrack)
          ) {
            sharedConflict = `Restore track destination escapes library root: "${safeSubRel}"`;
            break;
          }
          if (existsSync(srcTrack) && existsSync(destTrack)) {
            sharedConflict = `Destination track already exists on disk at "${posix.join(originalRel, safeSubRel)}"`;
            break;
          }
          sharedTrackMoves.push({ srcTrack, destTrack });
        }
        if (!sharedConflict) {
          for (const bookEbook of libraryEbooks) {
            const epubRelPosix = toPosixRelative(bookEbook.relativePath);
            const rawSubRel = binPrefixPosix
              ? posix.relative(binPrefixPosix, epubRelPosix)
              : basename(epubRelPosix);
            const safeSubRel =
              !rawSubRel || rawSubRel === '.' || rawSubRel.startsWith('..')
                ? basename(epubRelPosix)
                : rawSubRel;
            const srcEpub = resolve(rootDir, bookEbook.relativePath);
            const destEpub = resolve(destAbs, safeSubRel);
            if (
              !isStrictlyInsideRoot(rootDir, destEpub) ||
              !isRealPathInsideAnyRoot([rootDir], destEpub)
            ) {
              sharedConflict = `Restore ebook destination escapes library root: "${safeSubRel}"`;
              break;
            }
            if (existsSync(srcEpub) && existsSync(destEpub)) {
              sharedConflict = `Destination ebook already exists on disk at "${posix.join(originalRel, safeSubRel)}"`;
              break;
            }
            sharedTrackMoves.push({ srcTrack: srcEpub, destTrack: destEpub });
          }
        }
        if (sharedConflict) {
          conflicts.push({
            bookId: book.id,
            title: book.title,
            reason: sharedConflict,
          });
          continue;
        }
      }

      const moveTracked = async (src: string, dest: string) => {
        await movePathAsync(src, dest);
        movedPaths.push({ from: src, to: dest });
      };
      try {
        if (isStandaloneFile) {
          if (existsSync(currentAbs)) {
            await moveTracked(currentAbs, destAbs);
          }
          // Restore any alternate versions moved into .recycle-bin/<bookId>/.versions/<versionId>
          for (const v of activeAltVersions) {
            const curRelDir = toPosixRelative(v.storageSubdir!).replace(/\/+$/, '');
            const srcVerAbs = resolveRealPathInsideRoot(rootDir, curRelDir, { strict: true });
            const origVer = getAlternateVersionDir(
              rootDir,
              { id: book.id, relativePath: originalRel, isSingleFile: true },
              v.id
            );
            if (srcVerAbs && existsSync(srcVerAbs) && !existsSync(origVer.absDir)) {
              await moveTracked(srcVerAbs, origVer.absDir);
            }
            versionSubdirUpdates.push({ id: v.id, storageSubdir: origVer.relDir });
            restoredAltSubdirByVersionId.set(v.id, {
              oldPrefix: `${curRelDir}/`,
              newRelDir: origVer.relDir,
            });
          }
          // Move back any sidecar files stored alongside in binBookAbsDir (skipping .versions)
          if (existsSync(binBookAbsDir)) {
            const destDir = dirname(destAbs);
            for (const entry of await readdir(binBookAbsDir, { withFileTypes: true })) {
              if (entry.name === '.versions') continue;
              const srcEntry = join(binBookAbsDir, entry.name);
              const targetEntry = join(destDir, entry.name);
              if (!existsSync(targetEntry)) {
                await moveTracked(srcEntry, targetEntry);
              }
            }
          }
        } else if (isSharedFolderAudioOnly) {
          mkdirSync(destAbs, { recursive: true });
          for (const { srcTrack, destTrack } of sharedTrackMoves) {
            if (existsSync(srcTrack)) {
              await moveTracked(srcTrack, destTrack);
            }
          }
        } else if (existsSync(currentAbs)) {
          await moveTracked(currentAbs, destAbs);
        }

        // Remove .recycle-bin/<bookId> only if empty so any skipped files are never destroyed
        removeDirTreeIfEmpty(binBookAbsDir);
        await cleanupEmptyParentDirs(resolve(rootDir, RECYCLE_BIN_DIR_NAME), rootDir);
      } catch (err) {
        await rollbackMovedFiles();
        warnings.push(
          `Failed to restore files for "${book.title}": ${err instanceof Error ? err.message : String(err)}`
        );
        continue;
      }
    }

    const curPrefix = `${toPosixRelative(book.relativePath).replace(/\/+$/, '')}/`;
    const origPosix = toPosixRelative(originalRel).replace(/\/+$/, '');
    if (!isStandaloneFile) {
      for (const v of activeAltVersions) {
        const vPosix = toPosixRelative(v.storageSubdir!).replace(/\/+$/, '');
        if (vPosix.startsWith(curPrefix)) {
          versionSubdirUpdates.push({
            id: v.id,
            storageSubdir: posix.join(origPosix, vPosix.slice(curPrefix.length)),
          });
        }
      }
    }

    const tx = deps.sqlite.transaction(() => {
      deps.db
        .update(books)
        .set({
          relativePath: originalRel,
          trashedAt: null,
          missingAt: null,
          trashedOriginalRelativePath: null,
          trashedByUserId: null,
          trashedFilesMoved: false,
          trashedSizeBytes: null,
          trashedBatchId: null,
          trashedBatchLabel: null,
          updatedAt: nowIso,
        })
        .where(eq(books.id, book.id))
        .run();

      for (const t of bookTracks) {
        let restoredTrackRel: string;
        if (isStandaloneFile) {
          const altMapping = t.versionId
            ? restoredAltSubdirByVersionId.get(t.versionId)
            : undefined;
          if (altMapping) {
            const tPosix = toPosixRelative(t.relativePath);
            const subRel = tPosix.startsWith(altMapping.oldPrefix)
              ? tPosix.slice(altMapping.oldPrefix.length)
              : basename(t.relativePath);
            restoredTrackRel = posix.join(altMapping.newRelDir, subRel);
          } else {
            restoredTrackRel = originalRel;
          }
        } else {
          const tPosix = toPosixRelative(t.relativePath);
          const subRel = tPosix.startsWith(curPrefix)
            ? tPosix.slice(curPrefix.length)
            : basename(t.relativePath);
          restoredTrackRel = posix.join(origPosix, subRel);
        }
        deps.db
          .update(tracks)
          .set({
            relativePath: restoredTrackRel,
            missingAt: null,
            updatedAt: nowIso,
          })
          .where(eq(tracks.id, t.id))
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

      for (const bookEbook of libraryEbooks) {
        let restoredEbookRel: string;
        if (isStandaloneFile) {
          if (
            toPosixRelative(bookEbook.relativePath).toLowerCase() ===
            toPosixRelative(book.relativePath).toLowerCase()
          ) {
            restoredEbookRel = originalRel;
          } else {
            const origDir = posix.dirname(origPosix);
            restoredEbookRel =
              origDir && origDir !== '.'
                ? posix.join(origDir, basename(bookEbook.relativePath))
                : basename(bookEbook.relativePath);
          }
        } else {
          const ePosix = toPosixRelative(bookEbook.relativePath);
          const subRel = ePosix.startsWith(curPrefix)
            ? ePosix.slice(curPrefix.length)
            : basename(bookEbook.relativePath);
          restoredEbookRel = posix.join(origPosix, subRel);
        }
        deps.db
          .update(bookEbooks)
          .set({
            relativePath: restoredEbookRel,
            updatedAt: nowIso,
          })
          .where(eq(bookEbooks.id, bookEbook.id))
          .run();
      }
    });
    try {
      tx();
    } catch (dbErr) {
      await rollbackMovedFiles();
      warnings.push(
        `Failed to update database while restoring "${book.title}": ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`
      );
      continue;
    }

    const afterBook = deps.db.select().from(books).where(eq(books.id, book.id)).get();
    if (afterBook) {
      recordBookDiff(deps.db, {
        before: book,
        after: afterBook,
        action: 'restore',
        source: 'recycle_bin',
        actor,
        recordIfEmpty: true,
      });
    }

    restoredBookIds.push(book.id);
    restoredLibraryBookIds.push(book.id);
  }

  if (targetInboxItems.length > 0) {
    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const inboxValidation = validateInboxPath(deps.db, inboxConfig.inboxPath, [
      deps.config.DATA_DIR,
      deps.config.coversDir,
      deps.config.backupsDir,
    ]);
    const activeInboxRoot =
      inboxValidation.valid && inboxValidation.normalizedPath
        ? resolve(inboxValidation.normalizedPath)
        : null;

    for (const item of targetInboxItems) {
      if (!activeInboxRoot) {
        conflicts.push({
          bookId: item.id,
          title: item.title,
          reason: inboxValidation.error ?? 'Inbox folder is not configured or invalid',
        });
        continue;
      }

      const destAbs = resolve(activeInboxRoot, item.originalRelativePath);
      if (
        !isStrictlyInsideRoot(activeInboxRoot, destAbs) ||
        !isRealPathInsideAnyRoot([activeInboxRoot], destAbs)
      ) {
        conflicts.push({
          bookId: item.id,
          title: item.title,
          reason: 'Original path is outside inbox folder',
        });
        continue;
      }

      if (existsSync(destAbs)) {
        conflicts.push({
          bookId: item.id,
          title: item.title,
          reason: `Destination already exists in inbox at "${item.originalRelativePath}"`,
        });
        continue;
      }

      const storedInboxRoot = resolve(item.inboxRootPath);
      const binItemAbsDir = resolve(storedInboxRoot, RECYCLE_BIN_DIR_NAME, item.id);
      const currentAbs = resolve(storedInboxRoot, item.binRelativePath);

      if (
        !isStrictlyInsideRoot(storedInboxRoot, currentAbs) ||
        !isRealPathInsideAnyRoot([storedInboxRoot], currentAbs) ||
        !existsSync(currentAbs)
      ) {
        conflicts.push({
          bookId: item.id,
          title: item.title,
          reason: 'Recycled files are missing from disk',
        });
        continue;
      }

      const movedInboxPaths: Array<{ from: string; to: string }> = [];
      const rollbackInboxMoved = async () => {
        for (let i = movedInboxPaths.length - 1; i >= 0; i--) {
          const m = movedInboxPaths[i]!;
          try {
            if (existsSync(m.to) && !existsSync(m.from)) {
              await movePathAsync(m.to, m.from);
            }
          } catch {
            // Best-effort rollback
          }
        }
      };

      try {
        await movePathAsync(currentAbs, destAbs);
        movedInboxPaths.push({ from: currentAbs, to: destAbs });
        if (item.sourceKind === 'file' && existsSync(binItemAbsDir)) {
          const destDir = dirname(destAbs);
          for (const entry of await readdir(binItemAbsDir, { withFileTypes: true })) {
            const srcEntry = join(binItemAbsDir, entry.name);
            const targetEntry = join(destDir, entry.name);
            if (!existsSync(targetEntry)) {
              await movePathAsync(srcEntry, targetEntry);
              movedInboxPaths.push({ from: srcEntry, to: targetEntry });
            }
          }
        }
        deps.db.delete(recycledInboxItems).where(eq(recycledInboxItems.id, item.id)).run();
        // Remove .recycle-bin/<itemId> only if empty so any skipped sidecars are preserved
        removeDirTreeIfEmpty(binItemAbsDir);
        await cleanupEmptyParentDirs(
          resolve(storedInboxRoot, RECYCLE_BIN_DIR_NAME),
          storedInboxRoot
        );
      } catch (err) {
        await rollbackInboxMoved();
        warnings.push(
          `Failed to restore files for "${item.title}": ${err instanceof Error ? err.message : String(err)}`
        );
        continue;
      }

      restoredBookIds.push(item.id);
    }
  }

  let restoredVersionCount = 0;
  const targetVersions = deps.db
    .select({
      version: bookVersions,
      bookTitle: books.title,
    })
    .from(bookVersions)
    .innerJoin(books, eq(bookVersions.bookId, books.id))
    .where(and(inArray(bookVersions.id, uniqueIds), isNotNull(bookVersions.trashedAt)))
    .all();

  for (const { version, bookTitle } of targetVersions) {
    try {
      await restoreBookVersion(deps.db, version.bookId, version.id, actor ?? undefined);
      restoredBookIds.push(version.id);
      restoredVersionCount++;
    } catch (err) {
      conflicts.push({
        bookId: version.id,
        title: `${bookTitle} (${version.label})`,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!options?.skipEmitEvent) {
    if (restoredLibraryBookIds.length > 0) {
      deps.events.emitLibraryUpdated('scan');
    } else if (restoredVersionCount > 0) {
      deps.events.emitLibraryUpdated('book_updated');
    }
  }

  return {
    restoredCount: restoredBookIds.length,
    restoredBookIds,
    conflicts,
    warnings,
  };
}
