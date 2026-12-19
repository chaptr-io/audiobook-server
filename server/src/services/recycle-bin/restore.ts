import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, dirname, extname, join, posix, resolve } from 'node:path';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { books, bookVersions, recycledInboxItems, tracks } from '../../db/schema';
import { getInboxConfig } from '../../lib/app-settings';
import { AUDIO_EXTENSIONS } from '../../lib/audio-formats';
import { isStrictlyInsideRoot } from '../../lib/path-safety';
import { isStandaloneFileBook } from '../../lib/series-folder';
import type { AppDependencies } from '../../types';
import { type BookHistoryActor, recordBookDiff } from '../book-history';
import { restoreBookVersion } from '../book-versions';
import { validateInboxPath } from '../inbox';
import { getBookRootDir } from '../libraries';
import {
  cleanupEmptyParentDirs,
  getActiveVersionTracksForBook,
  movePath,
  toPosixRelative,
} from './helpers';
import { RECYCLE_BIN_DIR_NAME, type RecycleRestoreResult } from './types';

export async function restoreRecycledBooks(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  bookIds: string[],
  actor: BookHistoryActor | null = null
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

    const rootDir = resolve(getBookRootDir(deps.db, deps.config, book));
    const destAbs = resolve(rootDir, originalRel);
    const binBookAbsDir = resolve(rootDir, RECYCLE_BIN_DIR_NAME, book.id);
    const currentAbs = resolve(rootDir, book.relativePath);

    if (!isStrictlyInsideRoot(rootDir, destAbs)) {
      conflicts.push({
        bookId: book.id,
        title: book.title,
        reason: 'Original path is outside library folder',
      });
      continue;
    }

    const bookTracks = getActiveVersionTracksForBook(deps.db, book.id);

    const isStandaloneFile =
      AUDIO_EXTENSIONS.has(extname(originalRel).toLowerCase()) &&
      isStandaloneFileBook(book.relativePath, {
        trackRelativePaths: bookTracks.map((t) => t.relativePath),
        absBookPath: currentAbs,
      });
    const isSharedFolderAudioOnly =
      !isStandaloneFile &&
      toPosixRelative(book.relativePath) === posix.join(RECYCLE_BIN_DIR_NAME, book.id);

    if (book.trashedFilesMoved) {
      if (!isSharedFolderAudioOnly && existsSync(destAbs)) {
        conflicts.push({
          bookId: book.id,
          title: book.title,
          reason: `Destination already exists on disk at "${originalRel}"`,
        });
        continue;
      }

      try {
        if (isStandaloneFile) {
          if (existsSync(currentAbs)) {
            movePath(currentAbs, destAbs);
          }
          // Move back any sidecar files stored alongside in binBookAbsDir
          if (existsSync(binBookAbsDir)) {
            const destDir = dirname(destAbs);
            for (const entry of readdirSync(binBookAbsDir, { withFileTypes: true })) {
              const srcEntry = join(binBookAbsDir, entry.name);
              const targetEntry = join(destDir, entry.name);
              if (!existsSync(targetEntry)) {
                movePath(srcEntry, targetEntry);
              }
            }
          }
        } else if (isSharedFolderAudioOnly) {
          mkdirSync(destAbs, { recursive: true });
          for (const t of bookTracks) {
            const srcTrack = resolve(rootDir, t.relativePath);
            const destTrack = join(destAbs, basename(t.relativePath));
            if (existsSync(srcTrack) && !existsSync(destTrack)) {
              movePath(srcTrack, destTrack);
            }
          }
        } else if (existsSync(currentAbs)) {
          movePath(currentAbs, destAbs);
        }

        // Remove empty .recycle-bin/<bookId> directory
        if (existsSync(binBookAbsDir)) {
          rmSync(binBookAbsDir, { recursive: true, force: true });
        }
        cleanupEmptyParentDirs(resolve(rootDir, RECYCLE_BIN_DIR_NAME), rootDir);
      } catch (err) {
        warnings.push(
          `Failed to restore files for "${book.title}": ${err instanceof Error ? err.message : String(err)}`
        );
        continue;
      }
    }

    const curPrefix = `${toPosixRelative(book.relativePath).replace(/\/+$/, '')}/`;
    const origPosix = toPosixRelative(originalRel).replace(/\/+$/, '');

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
          updatedAt: nowIso,
        })
        .where(eq(books.id, book.id))
        .run();

      for (const t of bookTracks) {
        let restoredTrackRel: string;
        if (isStandaloneFile) {
          restoredTrackRel = originalRel;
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
    });
    tx();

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
    const inboxValidation = validateInboxPath(deps.db, inboxConfig.inboxPath);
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
      if (!isStrictlyInsideRoot(activeInboxRoot, destAbs)) {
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

      if (!isStrictlyInsideRoot(storedInboxRoot, currentAbs) || !existsSync(currentAbs)) {
        conflicts.push({
          bookId: item.id,
          title: item.title,
          reason: 'Recycled files are missing from disk',
        });
        continue;
      }

      try {
        movePath(currentAbs, destAbs);
        if (item.sourceKind === 'file' && existsSync(binItemAbsDir)) {
          const destDir = dirname(destAbs);
          for (const entry of readdirSync(binItemAbsDir, { withFileTypes: true })) {
            const srcEntry = join(binItemAbsDir, entry.name);
            const targetEntry = join(destDir, entry.name);
            if (!existsSync(targetEntry)) {
              movePath(srcEntry, targetEntry);
            }
          }
        }
        if (existsSync(binItemAbsDir)) {
          rmSync(binItemAbsDir, { recursive: true, force: true });
        }
        cleanupEmptyParentDirs(resolve(storedInboxRoot, RECYCLE_BIN_DIR_NAME), storedInboxRoot);
      } catch (err) {
        warnings.push(
          `Failed to restore files for "${item.title}": ${err instanceof Error ? err.message : String(err)}`
        );
        continue;
      }

      deps.db.delete(recycledInboxItems).where(eq(recycledInboxItems.id, item.id)).run();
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

  if (restoredLibraryBookIds.length > 0) {
    deps.events.emitLibraryUpdated('scan');
  } else if (restoredVersionCount > 0) {
    deps.events.emitLibraryUpdated('book_updated');
  }

  return {
    restoredCount: restoredBookIds.length,
    restoredBookIds,
    conflicts,
    warnings,
  };
}
