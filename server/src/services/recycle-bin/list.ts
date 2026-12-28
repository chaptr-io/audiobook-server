import { existsSync } from 'node:fs';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import {
  books,
  bookVersions,
  libraries,
  libraryFolders,
  recycledInboxItems,
  users,
} from '../../db/schema';
import { getRecycleBinRetentionDays } from '../../lib/app-settings';
import { resolvePathInsideRoot } from '../../lib/path-safety';
import type { AppDependencies } from '../../types';
import { computeExpiresAt, normalizeRecycleBinFilter } from './helpers';
import type { RecycleBinFilter, RecycledBookItem } from './types';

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
        trashedBatchId: book.trashedBatchId ?? null,
        trashedBatchLabel: book.trashedBatchLabel ?? null,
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
        trashedBatchId: item.trashedBatchId ?? null,
        trashedBatchLabel: item.trashedBatchLabel ?? null,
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
        trashedBatchId: null,
        trashedBatchLabel: null,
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

export function resolveRecycleBatchItemIds(
  deps: Pick<AppDependencies, 'db'>,
  batchId: string
): string[] {
  const bookIds = deps.db
    .select({ id: books.id })
    .from(books)
    .where(and(isNotNull(books.trashedAt), eq(books.trashedBatchId, batchId)))
    .all()
    .map((row) => row.id);

  const inboxIds = deps.db
    .select({ id: recycledInboxItems.id })
    .from(recycledInboxItems)
    .where(eq(recycledInboxItems.trashedBatchId, batchId))
    .all()
    .map((row) => row.id);

  return [...bookIds, ...inboxIds];
}
