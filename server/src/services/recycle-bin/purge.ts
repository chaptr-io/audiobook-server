import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { and, eq, inArray, isNotNull, lte } from 'drizzle-orm';
import {
  type Book,
  books,
  bookVersions,
  type RecycledInboxItemRow,
  recycledInboxItems,
} from '../../db/schema';
import { getRecycleBinRetentionDays } from '../../lib/app-settings';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { removeManagedEbookDir } from '../../lib/ebook-files';
import {
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  resolveCoverPath,
} from '../../lib/path-safety';
import { chunkArray } from '../../lib/sql-chunks';
import type { AppDependencies } from '../../types';
import { purgeBookVersion } from '../book-versions';
import { loadLibraryFolderRootMap, resolveBookRootDirFromMap } from '../libraries';
import { archiveBooksUserData } from '../progress-archive';
import { cleanupOrphanedEntities } from '../relations';
import {
  cleanupEmptyParentDirs,
  deleteBookVersionDirsOnDisk,
  normalizeRecycleBinFilter,
} from './helpers';
import { RECYCLE_BIN_DIR_NAME, type RecycleBinFilter, type RecyclePurgeResult } from './types';

export interface PurgeRecycledBooksOptions {
  skipEmitEvent?: boolean;
  skipOrphanCleanup?: boolean;
  folderRootMap?: ReadonlyMap<string, string>;
}

async function purgeBookRowsAndFiles(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  targetBooks: Book[],
  options?: PurgeRecycledBooksOptions
): Promise<RecyclePurgeResult> {
  if (targetBooks.length === 0) {
    return { deletedCount: 0, filesDeletedCount: 0, deletedBookIds: [], warnings: [] };
  }

  const folderRootMap = options?.folderRootMap ?? loadLibraryFolderRootMap(deps.db);
  const warnings: string[] = [];
  let filesDeletedCount = 0;
  const failedBookIds = new Set<string>();

  for (const book of targetBooks) {
    const rootDir = resolve(resolveBookRootDirFromMap(folderRootMap, deps.config, book));
    const binBookAbsDir = resolve(rootDir, RECYCLE_BIN_DIR_NAME, book.id);
    if (
      isStrictlyInsideRoot(rootDir, binBookAbsDir) &&
      isRealPathInsideAnyRoot([rootDir], binBookAbsDir) &&
      existsSync(binBookAbsDir)
    ) {
      try {
        await rm(binBookAbsDir, { recursive: true, force: true });
        filesDeletedCount++;
        await cleanupEmptyParentDirs(resolve(rootDir, RECYCLE_BIN_DIR_NAME), rootDir);
      } catch (err) {
        failedBookIds.add(book.id);
        warnings.push(
          `Failed to delete recycled files for "${book.title}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  for (const parentBook of targetBooks) {
    if (failedBookIds.has(parentBook.id)) continue;
    const rootDir = resolve(resolveBookRootDirFromMap(folderRootMap, deps.config, parentBook));
    const verCleanup = await deleteBookVersionDirsOnDisk(
      deps.db,
      rootDir,
      parentBook.id,
      parentBook.title
    );
    filesDeletedCount += verCleanup.deletedCount;
    if (verCleanup.warnings.length > 0) {
      failedBookIds.add(parentBook.id);
      warnings.push(...verCleanup.warnings);
    }
  }

  const purgeableBooks = targetBooks.filter((b) => !failedBookIds.has(b.id));
  const targetIds = purgeableBooks.map((b) => b.id);
  if (targetIds.length === 0) {
    return { deletedCount: 0, filesDeletedCount, deletedBookIds: [], warnings };
  }

  const tx = deps.sqlite.transaction(() => {
    archiveBooksUserData(deps.db, targetIds);
    for (const chunk of chunkArray(targetIds)) {
      deps.db.delete(books).where(inArray(books.id, chunk)).run();
    }
    if (!options?.skipOrphanCleanup) {
      cleanupOrphanedEntities(deps.db);
    }
  });
  tx();

  for (const b of purgeableBooks) {
    const coverAbs = resolveCoverPath(deps.config.coversDir, b.coverPath);
    if (coverAbs) {
      try {
        await rm(coverAbs, { force: true });
      } catch {
        // ignore
      }
    }
    invalidateCoverThumbnail(deps.config.coversDir, b.id);
    removeManagedEbookDir(deps.config, b.id);
  }

  if (!options?.skipEmitEvent) {
    deps.events.emitLibraryUpdated('prune');
  }

  return {
    deletedCount: targetIds.length,
    filesDeletedCount,
    deletedBookIds: targetIds,
    warnings,
  };
}

async function purgeInboxRowsAndFiles(
  deps: Pick<AppDependencies, 'db'>,
  targetItems: RecycledInboxItemRow[]
): Promise<RecyclePurgeResult> {
  if (targetItems.length === 0) {
    return { deletedCount: 0, filesDeletedCount: 0, deletedBookIds: [], warnings: [] };
  }

  const warnings: string[] = [];
  let filesDeletedCount = 0;
  const failedItemIds = new Set<string>();

  for (const item of targetItems) {
    const storedInboxRoot = resolve(item.inboxRootPath);
    const binItemAbsDir = resolve(storedInboxRoot, RECYCLE_BIN_DIR_NAME, item.id);
    if (
      isStrictlyInsideRoot(storedInboxRoot, binItemAbsDir) &&
      isRealPathInsideAnyRoot([storedInboxRoot], binItemAbsDir) &&
      existsSync(binItemAbsDir)
    ) {
      try {
        await rm(binItemAbsDir, { recursive: true, force: true });
        filesDeletedCount++;
        await cleanupEmptyParentDirs(
          resolve(storedInboxRoot, RECYCLE_BIN_DIR_NAME),
          storedInboxRoot
        );
      } catch (err) {
        failedItemIds.add(item.id);
        warnings.push(
          `Failed to delete recycled inbox files for "${item.title}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  const targetIds = targetItems.filter((i) => !failedItemIds.has(i.id)).map((i) => i.id);
  if (targetIds.length > 0) {
    deps.db.delete(recycledInboxItems).where(inArray(recycledInboxItems.id, targetIds)).run();
  }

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

export async function permanentlyDeleteRecycledBooks(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  bookIds: string[],
  options?: PurgeRecycledBooksOptions
): Promise<RecyclePurgeResult> {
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

  const bookRes = await purgeBookRowsAndFiles(deps, targetBooks, options);
  const inboxRes = await purgeInboxRowsAndFiles(deps, targetInboxItems);
  const versionRes = purgeVersionIds(
    deps,
    targetVersionRows.map((v) => v.id),
    { emitEvent: !options?.skipEmitEvent && bookRes.deletedCount === 0 }
  );
  return mergePurgeResults(bookRes, inboxRes, versionRes);
}

export async function emptyRecycleBin(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  filter?: string | RecycleBinFilter
): Promise<RecyclePurgeResult> {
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
    bookRes = await purgeBookRowsAndFiles(deps, targetBooks);
  }

  let inboxRes: RecyclePurgeResult = {
    deletedCount: 0,
    filesDeletedCount: 0,
    deletedBookIds: [],
    warnings: [],
  };
  if (includeInbox) {
    const targetInboxItems = deps.db.select().from(recycledInboxItems).all();
    inboxRes = await purgeInboxRowsAndFiles(deps, targetInboxItems);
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

export async function purgeExpiredRecycledBooks(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  nowMs = Date.now()
): Promise<RecyclePurgeResult> {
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

  const bookRes = await purgeBookRowsAndFiles(deps, expiredBooks);
  const inboxRes = await purgeInboxRowsAndFiles(deps, expiredInboxItems);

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
