import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { basename, dirname, extname, join, posix, resolve, sep } from 'node:path';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import {
  type Book,
  books,
  bookVersions,
  chapters,
  libraries,
  libraryFolders,
  type RecycledInboxItemRow,
  recycledInboxItems,
  tracks,
  users,
} from '../db/schema';
import { getInboxConfig, getRecycleBinRetentionDays } from '../lib/app-settings';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { probeAudioFile } from '../lib/ffprobe';
import {
  extractEmbeddedCoverBytes,
  findExistingSidecarCoverPath,
  inspectImageBytes,
} from '../lib/image-info';
import { naturalCompare } from '../lib/natural-sort';
import {
  isInsideRoot,
  isStrictlyInsideRoot,
  resolveCoverPath,
  resolvePathInsideRoot,
} from '../lib/path-safety';
import { isStandaloneFileBook } from '../lib/series-folder';
import { resolveSidecarCoverPath, resolveSidecarMetadataPath } from '../lib/sidecar';
import type { AppDependencies } from '../types';
import { type BookHistoryActor, recordBookDiff } from './book-history';
import { purgeBookVersion, restoreBookVersion } from './book-versions';
import { validateInboxPath } from './inbox';
import { getBookRootDir, getTrackRootDir } from './libraries';
import { archiveBooksUserData } from './progress-archive';
import { cleanupOrphanedEntities } from './relations';

export const RECYCLE_BIN_DIR_NAME = '.recycle-bin';

import { AUDIO_EXTENSIONS } from '../lib/audio-formats';

const SIDECAR_COVER_EXTS = ['.jpg', '.png', '.webp'] as const;
const RECYCLED_INBOX_AUDIO_MIME_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4b': 'audio/mp4',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.wma': 'audio/x-ms-wma',
};

export type RecycleBinSource = 'library' | 'inbox' | 'version';

export interface RecycleBinFilter {
  libraryId?: string;
  source?: RecycleBinSource;
}

export interface RecycleMoveResult {
  trashedCount: number;
  filesMovedCount: number;
  trashedBookIds: string[];
  warnings: string[];
}

export interface RecycleRestoreResult {
  restoredCount: number;
  restoredBookIds: string[];
  conflicts: Array<{ bookId: string; title: string; reason: string }>;
  warnings: string[];
}

export interface RecyclePurgeResult {
  deletedCount: number;
  filesDeletedCount: number;
  deletedBookIds: string[];
  warnings: string[];
}

export interface RecycledBookItem {
  id: string;
  source: RecycleBinSource;
  sourceKind: 'folder' | 'file' | null;
  libraryId: string | null;
  libraryName: string | null;
  bookId?: string | null;
  bookTrashed?: boolean;
  versionLabel?: string | null;
  versionFormat?: string | null;
  versionTrackCount?: number | null;
  title: string;
  author: string | null;
  series: string | null;
  seriesIndex: string | null;
  durationSec: number;
  hasCover: boolean;
  coverHash: string | null;
  originalRelativePath: string;
  trashedAt: string;
  trashedByUserId: string | null;
  trashedByUsername: string | null;
  filesMoved: boolean;
  sizeBytes: number | null;
  expiresAt: string | null;
}

function toPosixRelative(rel: string): string {
  return rel.split(sep).join('/');
}

function movePath(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  try {
    renameSync(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV' || code === 'EACCES' || code === 'EBUSY') {
      cpSync(src, dest, { recursive: true, force: true });
      rmSync(src, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
}

function computePathSizeBytes(targetPath: string): number {
  if (!existsSync(targetPath)) return 0;
  const st = statSync(targetPath);
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;
  let total = 0;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    const child = join(targetPath, entry.name);
    if (entry.isDirectory()) {
      total += computePathSizeBytes(child);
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

function cleanupEmptyParentDirs(startDir: string, stopAtDir: string): void {
  const resolvedStop = resolve(stopAtDir);
  let current = resolve(startDir);
  while (isStrictlyInsideRoot(resolvedStop, current)) {
    try {
      const entries = readdirSync(current);
      if (entries.length > 0) break;
      rmSync(current, { recursive: true, force: true });
      current = dirname(current);
    } catch {
      break;
    }
  }
}

function getActiveVersionTracksForBook(db: AppDependencies['db'], bookId: string) {
  const trashedVersionIds = new Set(
    db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .where(and(eq(bookVersions.bookId, bookId), isNotNull(bookVersions.trashedAt)))
      .all()
      .map((v) => v.id)
  );
  return db
    .select()
    .from(tracks)
    .where(eq(tracks.bookId, bookId))
    .all()
    .filter((t) => !t.versionId || !trashedVersionIds.has(t.versionId));
}

export function moveBooksToRecycleBin(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  bookIds: string[],
  actorUserId: string | null,
  actorUsername: string | null = null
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

  const selectedSet = new Set(targetBooks.map((b) => b.id));
  const otherActiveBooks = deps.db
    .select()
    .from(books)
    .where(isNull(books.trashedAt))
    .all()
    .filter((b) => !selectedSet.has(b.id));

  const nowIso = new Date().toISOString();
  const warnings: string[] = [];
  let filesMovedCount = 0;
  const trashedBookIds: string[] = [];

  for (const book of targetBooks) {
    const rootDir = resolve(getBookRootDir(deps.db, deps.config, book));
    const absBookPath = resolve(rootDir, book.relativePath);
    const binBookRelDir = posix.join(RECYCLE_BIN_DIR_NAME, book.id);
    const binBookAbsDir = resolve(rootDir, RECYCLE_BIN_DIR_NAME, book.id);

    const bookTracks = getActiveVersionTracksForBook(deps.db, book.id);

    let filesMoved = false;
    let newBookRelPath = binBookRelDir;
    const trackPathUpdates: Array<{ id: string; relativePath: string }> = [];

    const isSafePath = isStrictlyInsideRoot(rootDir, absBookPath);
    if (!isSafePath) {
      warnings.push(`Skipped moving files for "${book.title}": unsafe path`);
    } else {
      const isStandaloneFile =
        AUDIO_EXTENSIONS.has(extname(book.relativePath).toLowerCase()) &&
        isStandaloneFileBook(book.relativePath, {
          trackRelativePaths: bookTracks.map((t) => t.relativePath),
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
          const hasNestedOtherBook = otherActiveBooks.some((other) => {
            const otherRoot = resolve(getBookRootDir(deps.db, deps.config, other));
            const otherAbs = resolve(otherRoot, other.relativePath);
            return isInsideRoot(absBookPath, otherAbs);
          });

          if (hasNestedOtherBook) {
            let movedAny = false;
            for (const t of bookTracks) {
              const trackRoot = resolve(getTrackRootDir(deps.db, deps.config, t));
              const trackAbs = resolve(trackRoot, t.relativePath);
              const fileName = basename(t.relativePath);
              if (
                isStrictlyInsideRoot(trackRoot, trackAbs) &&
                existsSync(trackAbs) &&
                statSync(trackAbs).isFile()
              ) {
                movePath(trackAbs, join(binBookAbsDir, fileName));
                movedAny = true;
              }
              trackPathUpdates.push({
                id: t.id,
                relativePath: posix.join(binBookRelDir, fileName),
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
        warnings.push(
          `Failed to move files for "${book.title}" to Recycle Bin: ${err instanceof Error ? err.message : String(err)}`
        );
      }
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

export function restoreRecycledBooks(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  bookIds: string[],
  actor: BookHistoryActor | null = null
): RecycleRestoreResult {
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
      restoreBookVersion(deps.db, version.bookId, version.id, actor ?? undefined);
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

function purgeBookRowsAndFiles(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  targetBooks: Book[]
): RecyclePurgeResult {
  if (targetBooks.length === 0) {
    return { deletedCount: 0, filesDeletedCount: 0, deletedBookIds: [], warnings: [] };
  }

  const warnings: string[] = [];
  let filesDeletedCount = 0;

  for (const book of targetBooks) {
    const rootDir = resolve(getBookRootDir(deps.db, deps.config, book));
    const binBookAbsDir = resolve(rootDir, RECYCLE_BIN_DIR_NAME, book.id);
    if (isStrictlyInsideRoot(rootDir, binBookAbsDir) && existsSync(binBookAbsDir)) {
      try {
        rmSync(binBookAbsDir, { recursive: true, force: true });
        filesDeletedCount++;
        cleanupEmptyParentDirs(resolve(rootDir, RECYCLE_BIN_DIR_NAME), rootDir);
      } catch (err) {
        warnings.push(
          `Failed to delete recycled files for "${book.title}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  const targetIds = targetBooks.map((b) => b.id);
  const trashedVersionsForBooks = deps.db
    .select()
    .from(bookVersions)
    .where(and(inArray(bookVersions.bookId, targetIds), isNotNull(bookVersions.trashedAt)))
    .all();
  const bookById = new Map(targetBooks.map((b) => [b.id, b]));

  for (const v of trashedVersionsForBooks) {
    if (!v.trashedRecycleDir) continue;
    const parentBook = bookById.get(v.bookId);
    if (!parentBook) continue;
    const rootDir = resolve(getBookRootDir(deps.db, deps.config, parentBook));
    const versionBinAbsDir = resolvePathInsideRoot(rootDir, v.trashedRecycleDir);
    if (
      versionBinAbsDir &&
      isStrictlyInsideRoot(rootDir, versionBinAbsDir) &&
      existsSync(versionBinAbsDir)
    ) {
      try {
        rmSync(versionBinAbsDir, { recursive: true, force: true });
        filesDeletedCount++;
        cleanupEmptyParentDirs(resolve(rootDir, RECYCLE_BIN_DIR_NAME), rootDir);
      } catch (err) {
        warnings.push(
          `Failed to delete recycled version files for "${parentBook.title}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  const tx = deps.sqlite.transaction(() => {
    archiveBooksUserData(deps.db, targetIds);
    deps.db.delete(books).where(inArray(books.id, targetIds)).run();
    cleanupOrphanedEntities(deps.db);
  });
  tx();

  for (const b of targetBooks) {
    const coverAbs = resolveCoverPath(deps.config.coversDir, b.coverPath);
    if (coverAbs) {
      try {
        rmSync(coverAbs, { force: true });
      } catch {
        // ignore
      }
    }
    invalidateCoverThumbnail(deps.config.coversDir, b.id);
  }

  deps.events.emitLibraryUpdated('prune');

  return {
    deletedCount: targetIds.length,
    filesDeletedCount,
    deletedBookIds: targetIds,
    warnings,
  };
}

function purgeInboxRowsAndFiles(
  deps: Pick<AppDependencies, 'db'>,
  targetItems: RecycledInboxItemRow[]
): RecyclePurgeResult {
  if (targetItems.length === 0) {
    return { deletedCount: 0, filesDeletedCount: 0, deletedBookIds: [], warnings: [] };
  }

  const warnings: string[] = [];
  let filesDeletedCount = 0;

  for (const item of targetItems) {
    const storedInboxRoot = resolve(item.inboxRootPath);
    const binItemAbsDir = resolve(storedInboxRoot, RECYCLE_BIN_DIR_NAME, item.id);
    if (isStrictlyInsideRoot(storedInboxRoot, binItemAbsDir) && existsSync(binItemAbsDir)) {
      try {
        rmSync(binItemAbsDir, { recursive: true, force: true });
        filesDeletedCount++;
        cleanupEmptyParentDirs(resolve(storedInboxRoot, RECYCLE_BIN_DIR_NAME), storedInboxRoot);
      } catch (err) {
        warnings.push(
          `Failed to delete recycled inbox files for "${item.title}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  const targetIds = targetItems.map((i) => i.id);
  deps.db.delete(recycledInboxItems).where(inArray(recycledInboxItems.id, targetIds)).run();

  return {
    deletedCount: targetIds.length,
    filesDeletedCount,
    deletedBookIds: targetIds,
    warnings,
  };
}

function purgeVersionIds(
  deps: Pick<AppDependencies, 'db' | 'events'>,
  versionIds: string[],
  options?: { emitEvent?: boolean }
): RecyclePurgeResult {
  if (versionIds.length === 0) {
    return { deletedCount: 0, filesDeletedCount: 0, deletedBookIds: [], warnings: [] };
  }

  let deletedCount = 0;
  let filesDeletedCount = 0;
  const deletedBookIds: string[] = [];
  const warnings: string[] = [];

  for (const versionId of versionIds) {
    try {
      const res = purgeBookVersion(deps.db, versionId);
      deletedCount++;
      deletedBookIds.push(versionId);
      if (res.deletedFiles) filesDeletedCount++;
    } catch (err) {
      warnings.push(
        `Failed to permanently delete audio version: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  if (options?.emitEvent !== false && deletedCount > 0) {
    deps.events.emitLibraryUpdated('book_updated');
  }

  return {
    deletedCount,
    filesDeletedCount,
    deletedBookIds,
    warnings,
  };
}

function mergePurgeResults(...results: RecyclePurgeResult[]): RecyclePurgeResult {
  return results.reduce<RecyclePurgeResult>(
    (acc, cur) => ({
      deletedCount: acc.deletedCount + cur.deletedCount,
      filesDeletedCount: acc.filesDeletedCount + cur.filesDeletedCount,
      deletedBookIds: [...acc.deletedBookIds, ...cur.deletedBookIds],
      warnings: [...acc.warnings, ...cur.warnings],
    }),
    { deletedCount: 0, filesDeletedCount: 0, deletedBookIds: [], warnings: [] }
  );
}

function normalizeRecycleBinFilter(filter?: string | RecycleBinFilter): RecycleBinFilter {
  if (typeof filter === 'string') {
    return { libraryId: filter };
  }
  return filter ?? {};
}

export function permanentlyDeleteRecycledBooks(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  bookIds: string[]
): RecyclePurgeResult {
  const uniqueIds = Array.from(new Set(bookIds));
  if (uniqueIds.length === 0) {
    return { deletedCount: 0, filesDeletedCount: 0, deletedBookIds: [], warnings: [] };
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

  const targetBookIdSet = new Set(targetBooks.map((b) => b.id));
  const targetVersionRows = deps.db
    .select({ id: bookVersions.id, bookId: bookVersions.bookId })
    .from(bookVersions)
    .where(and(inArray(bookVersions.id, uniqueIds), isNotNull(bookVersions.trashedAt)))
    .all()
    .filter((v) => !targetBookIdSet.has(v.bookId));

  const bookRes = purgeBookRowsAndFiles(deps, targetBooks);
  const inboxRes = purgeInboxRowsAndFiles(deps, targetInboxItems);
  const versionRes = purgeVersionIds(
    deps,
    targetVersionRows.map((v) => v.id),
    { emitEvent: bookRes.deletedCount === 0 }
  );
  return mergePurgeResults(bookRes, inboxRes, versionRes);
}

export function emptyRecycleBin(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  filter?: string | RecycleBinFilter
): RecyclePurgeResult {
  const { libraryId, source } = normalizeRecycleBinFilter(filter);
  const includeLibrary = !source || source === 'library';
  const includeInbox = !libraryId && (!source || source === 'inbox');
  const includeVersions = !source || source === 'version';

  let bookRes: RecyclePurgeResult = {
    deletedCount: 0,
    filesDeletedCount: 0,
    deletedBookIds: [],
    warnings: [],
  };
  if (includeLibrary) {
    const condition = libraryId
      ? and(isNotNull(books.trashedAt), eq(books.libraryId, libraryId))
      : isNotNull(books.trashedAt);
    const targetBooks = deps.db.select().from(books).where(condition).all();
    bookRes = purgeBookRowsAndFiles(deps, targetBooks);
  }

  let inboxRes: RecyclePurgeResult = {
    deletedCount: 0,
    filesDeletedCount: 0,
    deletedBookIds: [],
    warnings: [],
  };
  if (includeInbox) {
    const targetInboxItems = deps.db.select().from(recycledInboxItems).all();
    inboxRes = purgeInboxRowsAndFiles(deps, targetInboxItems);
  }

  let versionRes: RecyclePurgeResult = {
    deletedCount: 0,
    filesDeletedCount: 0,
    deletedBookIds: [],
    warnings: [],
  };
  if (includeVersions) {
    const versionCondition = libraryId
      ? and(isNotNull(bookVersions.trashedAt), eq(books.libraryId, libraryId))
      : isNotNull(bookVersions.trashedAt);
    const targetVersionIds = deps.db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .innerJoin(books, eq(bookVersions.bookId, books.id))
      .where(versionCondition)
      .all()
      .map((v) => v.id);
    versionRes = purgeVersionIds(deps, targetVersionIds, {
      emitEvent: bookRes.deletedCount === 0,
    });
  }

  return mergePurgeResults(bookRes, inboxRes, versionRes);
}

export function purgeExpiredRecycledBooks(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  nowMs = Date.now()
): RecyclePurgeResult {
  const retentionDays = getRecycleBinRetentionDays(deps.db);
  if (retentionDays <= 0) {
    return { deletedCount: 0, filesDeletedCount: 0, deletedBookIds: [], warnings: [] };
  }

  const cutoffIso = new Date(nowMs - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const expiredBooks = deps.db
    .select()
    .from(books)
    .where(and(isNotNull(books.trashedAt), lte(books.trashedAt, cutoffIso)))
    .all();

  const expiredInboxItems = deps.db
    .select()
    .from(recycledInboxItems)
    .where(lte(recycledInboxItems.trashedAt, cutoffIso))
    .all();

  const bookRes = purgeBookRowsAndFiles(deps, expiredBooks);
  const inboxRes = purgeInboxRowsAndFiles(deps, expiredInboxItems);

  const expiredVersions = deps.db
    .select({ id: bookVersions.id })
    .from(bookVersions)
    .where(and(isNotNull(bookVersions.trashedAt), lte(bookVersions.trashedAt, cutoffIso)))
    .all();
  const versionRes = purgeVersionIds(
    deps,
    expiredVersions.map((v) => v.id),
    { emitEvent: bookRes.deletedCount === 0 }
  );

  return mergePurgeResults(bookRes, inboxRes, versionRes);
}

function computeExpiresAt(trashedAt: string | null, retentionDays: number): string | null {
  if (retentionDays <= 0 || !trashedAt) return null;
  const trashedMs = Date.parse(trashedAt);
  if (!Number.isFinite(trashedMs)) return null;
  return new Date(trashedMs + retentionDays * 24 * 60 * 60 * 1000).toISOString();
}

export function listRecycledBooks(
  deps: Pick<AppDependencies, 'db'>,
  filter?: string | RecycleBinFilter
): {
  total: number;
  totalSizeBytes: number;
  retentionDays: number;
  items: RecycledBookItem[];
} {
  const { libraryId, source } = normalizeRecycleBinFilter(filter);
  const includeLibrary = !source || source === 'library';
  const includeInbox = !libraryId && (!source || source === 'inbox');
  const includeVersions = !source || source === 'version';
  const retentionDays = getRecycleBinRetentionDays(deps.db);

  let totalSizeBytes = 0;
  const items: RecycledBookItem[] = [];

  if (includeLibrary) {
    const condition = libraryId
      ? and(isNotNull(books.trashedAt), eq(books.libraryId, libraryId))
      : isNotNull(books.trashedAt);

    const rows = deps.db
      .select({
        book: books,
        libraryName: libraries.name,
        trashedByUsername: users.username,
      })
      .from(books)
      .leftJoin(libraries, eq(books.libraryId, libraries.id))
      .leftJoin(users, eq(books.trashedByUserId, users.id))
      .where(condition)
      .orderBy(desc(books.trashedAt))
      .all();

    for (const { book, libraryName, trashedByUsername } of rows) {
      const sizeBytes = book.trashedSizeBytes ?? null;
      if (sizeBytes !== null) totalSizeBytes += sizeBytes;

      items.push({
        id: book.id,
        source: 'library',
        sourceKind: null,
        libraryId: book.libraryId,
        libraryName: libraryName ?? null,
        title: book.title,
        author: book.author,
        series: book.series,
        seriesIndex: book.seriesIndex,
        durationSec: book.durationSec,
        hasCover: Boolean(book.coverPath),
        coverHash: book.coverHash,
        originalRelativePath: book.trashedOriginalRelativePath ?? book.relativePath,
        trashedAt: book.trashedAt!,
        trashedByUserId: book.trashedByUserId,
        trashedByUsername: trashedByUsername ?? null,
        filesMoved: book.trashedFilesMoved,
        sizeBytes,
        expiresAt: computeExpiresAt(book.trashedAt, retentionDays),
      });
    }
  }

  if (includeInbox) {
    const inboxRows = deps.db
      .select({
        item: recycledInboxItems,
        trashedByUsername: users.username,
      })
      .from(recycledInboxItems)
      .leftJoin(users, eq(recycledInboxItems.trashedByUserId, users.id))
      .orderBy(desc(recycledInboxItems.trashedAt))
      .all();

    for (const { item, trashedByUsername } of inboxRows) {
      const sizeBytes = item.sizeBytes ?? null;
      if (sizeBytes !== null) totalSizeBytes += sizeBytes;

      items.push({
        id: item.id,
        source: 'inbox',
        sourceKind: item.sourceKind === 'file' ? 'file' : 'folder',
        libraryId: null,
        libraryName: 'Inbox',
        title: item.title,
        author: item.author,
        series: null,
        seriesIndex: null,
        durationSec: item.durationSec,
        hasCover: false,
        coverHash: null,
        originalRelativePath: item.originalRelativePath,
        trashedAt: item.trashedAt,
        trashedByUserId: item.trashedByUserId,
        trashedByUsername: trashedByUsername ?? null,
        filesMoved: item.filesMoved,
        sizeBytes,
        expiresAt: computeExpiresAt(item.trashedAt, retentionDays),
      });
    }
  }

  if (includeVersions) {
    const versionCondition = libraryId
      ? and(isNotNull(bookVersions.trashedAt), eq(books.libraryId, libraryId))
      : isNotNull(bookVersions.trashedAt);

    const versionRows = deps.db
      .select({
        version: bookVersions,
        book: books,
        libraryName: libraries.name,
        folderPath: libraryFolders.fullPath,
        trashedByUsername: users.username,
      })
      .from(bookVersions)
      .innerJoin(books, eq(bookVersions.bookId, books.id))
      .leftJoin(libraries, eq(books.libraryId, libraries.id))
      .leftJoin(libraryFolders, eq(books.folderId, libraryFolders.id))
      .leftJoin(users, eq(bookVersions.trashedByUserId, users.id))
      .where(versionCondition)
      .orderBy(desc(bookVersions.trashedAt))
      .all();

    for (const { version, book, libraryName, folderPath, trashedByUsername } of versionRows) {
      const sizeBytes = version.totalSizeBytes ?? null;
      if (sizeBytes !== null) totalSizeBytes += sizeBytes;
      const filesMoved = Boolean(
        version.trashedRecycleDir &&
          folderPath &&
          (() => {
            const abs = resolvePathInsideRoot(folderPath, version.trashedRecycleDir);
            return Boolean(abs && existsSync(abs));
          })()
      );

      items.push({
        id: version.id,
        source: 'version',
        sourceKind: null,
        libraryId: book.libraryId,
        libraryName: libraryName ?? null,
        bookId: book.id,
        bookTrashed: book.trashedAt !== null,
        versionLabel: version.label,
        versionFormat: version.format,
        versionTrackCount: version.trackCount,
        title: book.title,
        author: book.author,
        series: book.series,
        seriesIndex: book.seriesIndex,
        durationSec: version.durationSec || book.durationSec,
        hasCover: Boolean(book.coverPath),
        coverHash: book.coverHash,
        originalRelativePath: version.trashedRecycleDir ?? book.relativePath,
        trashedAt: version.trashedAt!,
        trashedByUserId: version.trashedByUserId,
        trashedByUsername: trashedByUsername ?? null,
        filesMoved,
        sizeBytes,
        expiresAt: computeExpiresAt(version.trashedAt, retentionDays),
      });
    }
  }

  items.sort((a, b) => b.trashedAt.localeCompare(a.trashedAt));

  return {
    total: items.length,
    totalSizeBytes,
    retentionDays,
    items,
  };
}

export interface RecycledInboxAudioFile {
  filePath: string;
  mimeType: string;
  filename: string;
  sizeBytes: number;
}

function collectAudioFilesRecursive(dirPath: string, out: RecycledInboxAudioFile[]): void {
  let entries;
  try {
    entries = readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return;
  }

  entries.sort((a, b) => naturalCompare(a.name, b.name));

  const subdirs: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const child = join(dirPath, entry.name);
    if (entry.isFile()) {
      const mimeType = RECYCLED_INBOX_AUDIO_MIME_TYPES[extname(entry.name).toLowerCase()];
      if (mimeType) {
        let sizeBytes = 0;
        try {
          sizeBytes = statSync(child).size;
        } catch {
          // ignore
        }
        out.push({ filePath: child, mimeType, filename: entry.name, sizeBytes });
      }
    } else if (entry.isDirectory()) {
      subdirs.push(child);
    }
  }

  for (const subdir of subdirs) {
    collectAudioFilesRecursive(subdir, out);
  }
}

export function listRecycledInboxAudioFiles(
  deps: Pick<AppDependencies, 'db'>,
  itemId: string
): RecycledInboxAudioFile[] {
  const item = deps.db
    .select()
    .from(recycledInboxItems)
    .where(eq(recycledInboxItems.id, itemId))
    .get();

  if (!item?.filesMoved) return [];

  const storedInboxRoot = resolve(item.inboxRootPath);
  const currentAbs = resolve(storedInboxRoot, item.binRelativePath);
  if (!isStrictlyInsideRoot(storedInboxRoot, currentAbs)) {
    return [];
  }
  if (!existsSync(currentAbs)) return [];

  try {
    const st = statSync(currentAbs);
    if (st.isFile()) {
      const mimeType = RECYCLED_INBOX_AUDIO_MIME_TYPES[extname(currentAbs).toLowerCase()];
      if (!mimeType) return [];
      return [
        {
          filePath: currentAbs,
          mimeType,
          filename: basename(currentAbs),
          sizeBytes: st.size,
        },
      ];
    }
    if (st.isDirectory()) {
      const files: RecycledInboxAudioFile[] = [];
      collectAudioFilesRecursive(currentAbs, files);
      return files;
    }
  } catch {
    return [];
  }
  return [];
}

export function resolveRecycledInboxPreviewFile(
  deps: Pick<AppDependencies, 'db'>,
  itemId: string,
  trackIndex = 0
): { filePath: string; mimeType: string } | null {
  if (!Number.isInteger(trackIndex) || trackIndex < 0) return null;
  const files = listRecycledInboxAudioFiles(deps, itemId);
  const target = files[trackIndex];
  if (!target) return null;
  return { filePath: target.filePath, mimeType: target.mimeType };
}

export async function getRecycledInboxPlaybackDetail(
  deps: Pick<AppDependencies, 'db'>,
  itemId: string
): Promise<Record<string, unknown> | null> {
  const item = deps.db
    .select()
    .from(recycledInboxItems)
    .where(eq(recycledInboxItems.id, itemId))
    .get();

  if (!item?.filesMoved) return null;

  const audioFiles = listRecycledInboxAudioFiles(deps, itemId);
  if (audioFiles.length === 0) return null;

  const encodedId = encodeURIComponent(item.id);
  const coverUrl = `/api/admin/recycle-bin/inbox/${encodedId}/cover`;

  const tracksOut: Array<Record<string, unknown>> = [];
  const chaptersOut: Array<Record<string, unknown>> = [];
  let totalDurationSec = 0;
  let totalSizeBytes = 0;
  let chapterIdx = 0;

  for (let i = 0; i < audioFiles.length; i++) {
    const file = audioFiles[i]!;
    const trackId = `${item.id}:track:${i}`;
    let durationSec = 0;
    let codec: string | null = null;
    let bitrate: number | null = null;
    let trackTitle: string | null = basename(file.filename, extname(file.filename));

    try {
      const probed = await probeAudioFile(file.filePath);
      durationSec =
        Number.isFinite(probed.durationSec) && probed.durationSec > 0 ? probed.durationSec : 0;
      codec = probed.codec ?? null;
      bitrate = probed.bitrate ?? null;
      if (probed.title?.trim()) {
        trackTitle = probed.title.trim();
      }
      if (probed.chapters && probed.chapters.length > 0) {
        for (const ch of probed.chapters) {
          chaptersOut.push({
            id: `${item.id}:ch:${chapterIdx}`,
            bookId: item.id,
            trackId,
            chapterIndex: chapterIdx,
            title: ch.title || `Chapter ${chapterIdx + 1}`,
            startSec: ch.startSec,
            endSec: ch.endSec,
          });
          chapterIdx++;
        }
      }
    } catch {
      if (audioFiles.length === 1 && item.durationSec > 0) {
        durationSec = item.durationSec;
      }
    }

    if (durationSec <= 0 && audioFiles.length === 1 && item.durationSec > 0) {
      durationSec = item.durationSec;
    }

    totalDurationSec += durationSec;
    totalSizeBytes += file.sizeBytes;
    const streamUrl = `/api/admin/recycle-bin/inbox/${encodedId}/stream?track=${i}`;

    tracksOut.push({
      id: trackId,
      bookId: item.id,
      filename: file.filename,
      relativePath: file.filename,
      fullPath: file.filePath,
      title: trackTitle,
      trackIndex: i,
      discNumber: null,
      trackNumber: i + 1,
      durationSec,
      sizeBytes: file.sizeBytes,
      mimeType: file.mimeType,
      codec,
      bitrate,
      streamUrl,
      downloadUrl: streamUrl,
    });
  }

  return {
    id: item.id,
    libraryId: null,
    title: item.title,
    subtitle: null,
    author: item.author,
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [],
    narrators: [],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: totalDurationSec > 0 ? totalDurationSec : item.durationSec,
    sizeBytes: totalSizeBytes > 0 ? totalSizeBytes : (item.sizeBytes ?? 0),
    chapterCount: chaptersOut.length,
    isSingleFile: audioFiles.length === 1,
    organizePathPinned: false,
    isOrganized: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    hasCover: true,
    coverUrl,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: item.trashedAt,
    updatedAt: item.trashedAt,
    progress: null,
    folderId: null,
    folderFullPath: item.inboxRootPath,
    relativePath: item.originalRelativePath,
    fullPath: resolve(item.inboxRootPath, item.binRelativePath),
    pathKind: item.sourceKind === 'file' ? 'file' : 'folder',
    tracks: tracksOut,
    chapters: chaptersOut,
    bookmarks: [],
  };
}

const COVER_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

function findFirstCoverImageInDir(dirPath: string): string | null {
  let entries;
  try {
    entries = readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return null;
  }
  entries.sort((a, b) => naturalCompare(a.name, b.name));
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    if (COVER_IMAGE_EXTS.has(extname(entry.name).toLowerCase())) {
      return join(dirPath, entry.name);
    }
  }
  return null;
}

export async function resolveRecycledInboxCover(
  deps: Pick<AppDependencies, 'db'>,
  itemId: string
): Promise<{ bytes: Uint8Array; mimeType: string; etag: string } | null> {
  const item = deps.db
    .select()
    .from(recycledInboxItems)
    .where(eq(recycledInboxItems.id, itemId))
    .get();

  if (!item?.filesMoved) return null;

  const storedInboxRoot = resolve(item.inboxRootPath);
  const currentAbs = resolve(storedInboxRoot, item.binRelativePath);
  if (!isStrictlyInsideRoot(storedInboxRoot, currentAbs)) {
    return null;
  }
  if (!existsSync(currentAbs)) return null;

  // 1. Check sidecar cover image alongside the recycled file or inside the recycled folder
  let coverFilePath = findExistingSidecarCoverPath(storedInboxRoot, item.binRelativePath);
  if (!coverFilePath && item.sourceKind === 'folder') {
    coverFilePath = findFirstCoverImageInDir(currentAbs);
  }

  let bytes: Uint8Array | null = null;
  if (coverFilePath && existsSync(coverFilePath)) {
    try {
      bytes = new Uint8Array(readFileSync(coverFilePath));
    } catch {
      bytes = null;
    }
  }

  // 2. Fall back to embedded cover art in the first playable audio file
  if (!bytes || bytes.byteLength === 0) {
    const previewAudio = resolveRecycledInboxPreviewFile(deps, itemId);
    if (previewAudio) {
      try {
        bytes = await extractEmbeddedCoverBytes(previewAudio.filePath);
      } catch {
        bytes = null;
      }
    }
  }

  if (!bytes || bytes.byteLength === 0) return null;

  const meta = inspectImageBytes(bytes);
  const mimeType = meta.mimeType ?? 'image/jpeg';
  const etag = `"recycled-inbox-cover-${meta.sha256.slice(0, 16)}"`;
  return { bytes, mimeType, etag };
}

function resolveRecycledVersionContext(
  deps: Pick<AppDependencies, 'db' | 'config'>,
  versionId: string
) {
  const row = deps.db
    .select({
      version: bookVersions,
      book: books,
      folderPath: libraryFolders.fullPath,
    })
    .from(bookVersions)
    .innerJoin(books, eq(bookVersions.bookId, books.id))
    .leftJoin(libraryFolders, eq(books.folderId, libraryFolders.id))
    .where(and(eq(bookVersions.id, versionId), isNotNull(bookVersions.trashedAt)))
    .get();

  if (!row?.version.trashedRecycleDir) return null;

  const rootDir = resolve(row.folderPath ?? getBookRootDir(deps.db, deps.config, row.book));
  const recycleAbsDir = resolvePathInsideRoot(rootDir, row.version.trashedRecycleDir);
  if (!recycleAbsDir || !isStrictlyInsideRoot(rootDir, recycleAbsDir)) {
    return null;
  }

  return {
    version: row.version,
    book: row.book,
    rootDir,
    recycleAbsDir,
  };
}

export function resolveRecycledVersionPreviewFile(
  deps: Pick<AppDependencies, 'db' | 'config'>,
  versionId: string,
  trackIndex = 0
): { filePath: string; mimeType: string } | null {
  if (!Number.isInteger(trackIndex) || trackIndex < 0) return null;
  const ctx = resolveRecycledVersionContext(deps, versionId);
  if (!ctx) return null;

  const versionTracks = deps.db
    .select()
    .from(tracks)
    .where(eq(tracks.versionId, versionId))
    .orderBy(asc(tracks.trackIndex))
    .all();

  const target = versionTracks[trackIndex];
  if (!target) return null;

  const filePath = resolvePathInsideRoot(ctx.rootDir, target.relativePath);
  if (!filePath || !isStrictlyInsideRoot(ctx.recycleAbsDir, filePath) || !existsSync(filePath)) {
    return null;
  }

  const mimeType =
    target.mimeType ||
    RECYCLED_INBOX_AUDIO_MIME_TYPES[extname(filePath).toLowerCase()] ||
    'audio/mpeg';
  return { filePath, mimeType };
}

export function getRecycledVersionPlaybackDetail(
  deps: Pick<AppDependencies, 'db' | 'config'>,
  versionId: string
): Record<string, unknown> | null {
  const ctx = resolveRecycledVersionContext(deps, versionId);
  if (!ctx || !existsSync(ctx.recycleAbsDir)) return null;

  const { version, book, rootDir, recycleAbsDir } = ctx;
  const versionTracks = deps.db
    .select()
    .from(tracks)
    .where(eq(tracks.versionId, versionId))
    .orderBy(asc(tracks.trackIndex))
    .all();

  const existingEntries: Array<{
    track: (typeof versionTracks)[number];
    origIdx: number;
    filePath: string;
  }> = [];
  for (let i = 0; i < versionTracks.length; i++) {
    const t = versionTracks[i]!;
    const filePath = resolvePathInsideRoot(rootDir, t.relativePath);
    if (filePath && isStrictlyInsideRoot(recycleAbsDir, filePath) && existsSync(filePath)) {
      existingEntries.push({ track: t, origIdx: i, filePath });
    }
  }
  if (existingEntries.length === 0) return null;

  const versionChapters = deps.db
    .select()
    .from(chapters)
    .where(
      inArray(
        chapters.trackId,
        existingEntries.map((e) => e.track.id)
      )
    )
    .orderBy(asc(chapters.chapterIndex))
    .all();

  const encodedId = encodeURIComponent(version.id);
  const coverUrl = book.coverPath
    ? `/api/books/${encodeURIComponent(book.id)}/cover${
        book.coverHash ? `?v=${encodeURIComponent(book.coverHash)}` : ''
      }`
    : null;

  let totalDurationSec = 0;
  let totalSizeBytes = 0;
  const tracksOut = existingEntries.map(({ track: t, origIdx, filePath }, i) => {
    totalDurationSec += t.durationSec;
    totalSizeBytes += t.sizeBytes;
    const streamUrl = `/api/admin/recycle-bin/versions/${encodedId}/stream?track=${origIdx}`;
    const mimeType =
      t.mimeType ||
      RECYCLED_INBOX_AUDIO_MIME_TYPES[extname(filePath).toLowerCase()] ||
      'audio/mpeg';
    return {
      id: t.id,
      bookId: version.id,
      filename: t.filename,
      relativePath: t.relativePath,
      fullPath: filePath,
      title: t.title || basename(t.filename, extname(t.filename)),
      trackIndex: i,
      discNumber: t.discNumber,
      trackNumber: t.trackNumber ?? i + 1,
      durationSec: t.durationSec,
      sizeBytes: t.sizeBytes,
      mimeType,
      codec: t.codec,
      bitrate: t.bitrate,
      streamUrl,
      downloadUrl: streamUrl,
    };
  });

  const chaptersOut = versionChapters.map((ch) => ({
    id: ch.id,
    bookId: version.id,
    trackId: ch.trackId,
    chapterIndex: ch.chapterIndex,
    title: ch.title,
    startSec: ch.startSec,
    endSec: ch.endSec,
  }));

  return {
    id: version.id,
    libraryId: book.libraryId,
    title: `${book.title} (${version.label})`,
    subtitle: book.subtitle,
    author: book.author,
    narrator: book.narrator,
    series: book.series,
    seriesIndex: book.seriesIndex,
    authors: [],
    narrators: [],
    seriesList: [],
    publisher: book.publisher,
    description: null,
    publishedYear: book.publishedYear,
    publishedDate: book.publishedDate,
    genres: [],
    tags: [],
    language: book.language,
    asin: book.asin,
    isbn: book.isbn,
    explicit: book.explicit,
    abridged: book.abridged,
    durationSec: totalDurationSec > 0 ? totalDurationSec : version.durationSec || book.durationSec,
    sizeBytes: totalSizeBytes > 0 ? totalSizeBytes : version.totalSizeBytes,
    chapterCount: chaptersOut.length,
    isSingleFile: existingEntries.length === 1,
    organizePathPinned: false,
    isOrganized: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    hasCover: Boolean(book.coverPath),
    coverUrl,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: version.createdAt,
    updatedAt: version.updatedAt,
    progress: null,
    folderId: book.folderId,
    folderFullPath: rootDir,
    relativePath: version.trashedRecycleDir,
    fullPath: recycleAbsDir,
    pathKind: 'folder',
    tracks: tracksOut,
    chapters: chaptersOut,
    bookmarks: [],
  };
}
