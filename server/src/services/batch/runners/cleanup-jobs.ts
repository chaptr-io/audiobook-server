import { randomUUID } from 'node:crypto';
import { existsSync, rmSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { bookEbooks, books, tracks } from '../../../db/schema';
import { AUDIO_EXTENSIONS } from '../../../lib/audio-formats';
import { invalidateCoverThumbnail } from '../../../lib/cover-thumbs';
import { removeManagedEbookDir } from '../../../lib/ebook-files';
import {
  hasAnyPathInsideRoot,
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  resolveCoverPath,
  resolveRealPathInsideRoot,
  sortResolvedPaths,
} from '../../../lib/path-safety';
import { isStandaloneBookFileRelativePath, isStandaloneFileBook } from '../../../lib/series-folder';
import { resolveSidecarCoverPath, resolveSidecarMetadataPath } from '../../../lib/sidecar';
import { queryInChunks } from '../../../lib/sql-chunks';
import type { BatchJobItemResult, BatchJobState } from '../../events';
import { deleteInboxItemsAsync, type InboxDeleteItemInput } from '../../inbox';
import {
  loadLibraryFolderRootMap,
  resolveBookRootDirFromMap,
  resolveTrackRootDirFromMap,
} from '../../libraries';
import { archiveBooksUserData } from '../../progress-archive';
import { buildItemDetails, formatBatchBytes } from '../result-details';
import {
  emptyRecycleBin,
  listRecycledBooks,
  moveBooksToRecycleBin,
  permanentlyDeleteRecycledBooks,
  type RecycleBinSource,
  restoreRecycledBooks,
} from '../../recycle-bin';
import { deleteBookVersionDirsOnDisk } from '../../recycle-bin/helpers';
import { cleanupOrphanedEntities } from '../../relations';
import type { BatchJobHost } from './host';

export interface BatchDeleteJobOptions {
  mode: 'recycle_bin' | 'db_only' | 'delete_files';
  actorUserId?: string | null;
  actorUsername?: string | null;
  batchLabel?: string | null;
}

export function startBatchDeleteJob(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchDeleteJobOptions
): BatchJobState {
  const uniqueIds = Array.from(new Set(bookIds));
  const affectedLibs =
    uniqueIds.length > 0
      ? Array.from(
          new Set(
            queryInChunks(uniqueIds, (chunk) =>
              host.db
                .select({ libraryId: books.libraryId })
                .from(books)
                .where(inArray(books.id, chunk))
                .all()
            )
              .map((row) => row.libraryId)
              .filter((id): id is string => Boolean(id))
          )
        )
      : [];
  const mode = options.mode;
  const recycleBatchId = mode === 'recycle_bin' ? randomUUID() : null;
  const recycleBatchLabel =
    mode === 'recycle_bin' ? options.batchLabel?.trim().slice(0, 120) || null : null;

  return host.launchJob(
    'batch_delete',
    uniqueIds.length,
    async (jobId, signal) => {
      try {
        const targetBooks =
          uniqueIds.length > 0
            ? queryInChunks(uniqueIds, (chunk) =>
                host.db.select().from(books).where(inArray(books.id, chunk)).all()
              )
            : [];

        const job = host.getJobRef(jobId)!;
        job.totalBooks = targetBooks.length;
        if (recycleBatchId) {
          job.recycleBatchId = recycleBatchId;
          job.recycleBatchLabel = recycleBatchLabel;
        }
        host.events.emitBatchProgress(job);

        if (targetBooks.length === 0) {
          job.status = 'completed';
          job.percent = 100;
          job.finishedAt = new Date().toISOString();
          host.events.emitBatchProgress(job);
          return host.cloneJob(job);
        }

        const selectedSet = new Set(targetBooks.map((b) => b.id));
        const folderRootMap =
          mode === 'delete_files' || mode === 'recycle_bin'
            ? loadLibraryFolderRootMap(host.db)
            : new Map<string, string>();
        const bookFolderIdByBookId = new Map<string, string | null>(
          targetBooks.map((b) => [b.id, b.folderId])
        );
        const sortedNonSelectedPaths =
          mode === 'delete_files' || mode === 'recycle_bin'
            ? sortResolvedPaths(
                (mode === 'recycle_bin'
                  ? host.db
                      .select({
                        id: books.id,
                        folderId: books.folderId,
                        relativePath: books.relativePath,
                      })
                      .from(books)
                      .where(isNull(books.trashedAt))
                      .all()
                  : host.db
                      .select({
                        id: books.id,
                        folderId: books.folderId,
                        relativePath: books.relativePath,
                      })
                      .from(books)
                      .all()
                )
                  .filter((b) => !selectedSet.has(b.id))
                  .map((other) => {
                    const otherRoot = resolve(
                      resolveBookRootDirFromMap(folderRootMap, host.config, other)
                    );
                    return resolve(otherRoot, other.relativePath);
                  })
              )
            : [];

        let cancelled = false;
        for (let i = 0; i < targetBooks.length; i++) {
          if (signal.aborted) {
            cancelled = true;
            break;
          }
          const book = targetBooks[i]!;
          const current = host.getJobRef(jobId)!;
          current.currentBookId = book.id;
          current.currentBookTitle = book.title;
          host.applyBookTelemetry(current, {
            stage:
              mode === 'recycle_bin'
                ? 'Moving to Recycle Bin'
                : mode === 'delete_files'
                  ? 'Deleting files from disk'
                  : 'Removing from database',
            bookFraction: 0.25,
          });

          let itemResult: BatchJobItemResult;
          try {
            if (mode === 'recycle_bin') {
              const res = await moveBooksToRecycleBin(
                {
                  db: host.db,
                  sqlite: host.sqlite,
                  config: host.config,
                  events: host.events,
                },
                [book.id],
                options.actorUserId ?? null,
                options.actorUsername ?? null,
                {
                  folderRootMap,
                  sortedOtherActiveBookPaths: sortedNonSelectedPaths,
                  skipEmitEvent: true,
                  trashedBatchId: recycleBatchId,
                  trashedBatchLabel: recycleBatchLabel,
                }
              );
              const deleteDetails = buildItemDetails([
                { label: 'Mode', value: 'Recycle Bin' },
                res.filesMovedCount > 0 && {
                  label: 'Files moved',
                  value: String(res.filesMovedCount),
                },
                book.relativePath && {
                  label: 'Path',
                  value: book.relativePath,
                  mono: true,
                  fullWidth: true,
                },
                res.warnings.length > 0 && {
                  label: 'Warnings',
                  value: res.warnings.join('; '),
                  tone: 'warning',
                  fullWidth: true,
                },
              ]);
              itemResult = {
                bookId: book.id,
                title: book.title,
                status: res.trashedCount > 0 ? 'succeeded' : 'skipped',
                message: res.warnings[0] ?? 'Moved to Recycle Bin',
                ...(deleteDetails ? { details: deleteDetails } : {}),
              };
            } else {
              const warnings: string[] = [];
              if (mode === 'delete_files') {
                const rootDir = resolve(
                  resolveBookRootDirFromMap(folderRootMap, host.config, book)
                );
                const absBookPath = resolveRealPathInsideRoot(rootDir, book.relativePath, {
                  strict: true,
                });
                if (!absBookPath) {
                  warnings.push('Skipped deleting files: unsafe path');
                } else {
                  const isStandaloneFile =
                    (AUDIO_EXTENSIONS.has(extname(book.relativePath).toLowerCase()) ||
                      isStandaloneBookFileRelativePath(book.relativePath)) &&
                    isStandaloneFileBook(book.relativePath, { absBookPath });
                  if (isStandaloneFile) {
                    if (existsSync(absBookPath)) rmSync(absBookPath, { force: true });
                    const libraryEbooks = host.db
                      .select()
                      .from(bookEbooks)
                      .where(
                        and(eq(bookEbooks.bookId, book.id), eq(bookEbooks.storageKind, 'library'))
                      )
                      .all();
                    for (const eb of libraryEbooks) {
                      const ebAbs = resolveRealPathInsideRoot(rootDir, eb.relativePath, {
                        strict: true,
                      });
                      if (ebAbs && existsSync(ebAbs)) rmSync(ebAbs, { force: true });
                    }
                    const sidecarMeta = resolveSidecarMetadataPath(rootDir, book.relativePath);
                    if (
                      sidecarMeta &&
                      isRealPathInsideAnyRoot([rootDir], sidecarMeta) &&
                      existsSync(sidecarMeta)
                    )
                      rmSync(sidecarMeta, { force: true });
                    for (const ext of ['.jpg', '.png', '.webp'] as const) {
                      const sidecarCover = resolveSidecarCoverPath(rootDir, book.relativePath, ext);
                      if (
                        sidecarCover &&
                        isRealPathInsideAnyRoot([rootDir], sidecarCover) &&
                        existsSync(sidecarCover)
                      ) {
                        rmSync(sidecarCover, { force: true });
                      }
                    }
                  } else {
                    const hasNestedOtherBook = hasAnyPathInsideRoot(
                      sortedNonSelectedPaths,
                      absBookPath
                    );
                    if (hasNestedOtherBook) {
                      const bookTracks = host.db
                        .select()
                        .from(tracks)
                        .where(eq(tracks.bookId, book.id))
                        .all();
                      for (const t of bookTracks) {
                        const trackRoot = resolve(
                          resolveTrackRootDirFromMap(
                            folderRootMap,
                            bookFolderIdByBookId,
                            host.config,
                            t
                          )
                        );
                        const trackAbs = resolve(trackRoot, t.relativePath);
                        if (
                          isStrictlyInsideRoot(trackRoot, trackAbs) &&
                          isRealPathInsideAnyRoot([trackRoot], trackAbs) &&
                          existsSync(trackAbs) &&
                          statSync(trackAbs).isFile()
                        ) {
                          rmSync(trackAbs, { force: true });
                        }
                      }
                      const libraryEbooks = host.db
                        .select()
                        .from(bookEbooks)
                        .where(
                          and(eq(bookEbooks.bookId, book.id), eq(bookEbooks.storageKind, 'library'))
                        )
                        .all();
                      for (const eb of libraryEbooks) {
                        const ebAbs = resolveRealPathInsideRoot(rootDir, eb.relativePath, {
                          strict: true,
                        });
                        if (ebAbs && existsSync(ebAbs) && statSync(ebAbs).isFile()) {
                          rmSync(ebAbs, { force: true });
                        }
                      }
                      warnings.push('Kept shared folder (deleted book files only)');
                    } else if (
                      existsSync(absBookPath) &&
                      isRealPathInsideAnyRoot([rootDir], absBookPath)
                    ) {
                      rmSync(absBookPath, { recursive: true, force: true });
                    }
                  }
                  const verCleanup = await deleteBookVersionDirsOnDisk(
                    host.db,
                    rootDir,
                    book.id,
                    book.title
                  );
                  warnings.push(...verCleanup.warnings);
                }
              }

              const tx = host.sqlite.transaction(() => {
                archiveBooksUserData(host.db, [book.id]);
                host.db.delete(books).where(eq(books.id, book.id)).run();
              });
              tx();

              const bookCoverAbs = resolveCoverPath(host.config.coversDir, book.coverPath);
              if (bookCoverAbs) {
                try {
                  rmSync(bookCoverAbs, { force: true });
                } catch {
                  // ignore
                }
              }
              invalidateCoverThumbnail(host.config.coversDir, book.id);
              removeManagedEbookDir(host.config, book.id);

              const deleteDetails = buildItemDetails([
                {
                  label: 'Mode',
                  value: mode === 'delete_files' ? 'Delete files & DB' : 'Database only',
                },
                book.relativePath && {
                  label: 'Path',
                  value: book.relativePath,
                  mono: true,
                  fullWidth: true,
                },
                warnings.length > 0 && {
                  label: 'Warnings',
                  value: warnings.join('; '),
                  tone: 'warning',
                  fullWidth: true,
                },
              ]);
              itemResult = {
                bookId: book.id,
                title: book.title,
                status: 'succeeded',
                message:
                  warnings[0] ??
                  (mode === 'delete_files'
                    ? 'Deleted from disk & database'
                    : 'Removed from library'),
                ...(deleteDetails ? { details: deleteDetails } : {}),
              };
            }
          } catch (err) {
            itemResult = {
              bookId: book.id,
              title: book.title,
              status: 'failed',
              message: err instanceof Error ? err.message : String(err),
            };
          }

          const next = host.getJobRef(jobId)!;
          host.clearJobTelemetry(next);
          next.results.push(itemResult);
          next.completedBooks++;
          if (itemResult.status === 'succeeded') next.succeededCount++;
          else if (itemResult.status === 'skipped') next.skippedCount++;
          else next.failedCount++;
          next.percent = Math.round((next.completedBooks / Math.max(1, targetBooks.length)) * 100);
          host.events.emitBatchProgress(next);

          await Promise.resolve();
        }

        const done = host.getJobRef(jobId)!;
        if (done.succeededCount > 0) {
          if (mode !== 'recycle_bin') {
            cleanupOrphanedEntities(host.db);
          }
          host.events.emitLibraryUpdated('prune');
        }
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.finishedAt = new Date().toISOString();
        done.status = cancelled ? 'cancelled' : 'completed';
        if (!cancelled) done.percent = 100;
        host.events.emitBatchProgress(done);

        if (done.succeededCount > 0) {
          host.events.emitLibraryUpdated('prune');
        }
        return host.cloneJob(done);
      } catch (err) {
        const failed = host.getJobRef(jobId)!;
        failed.status = 'failed';
        failed.currentBookId = null;
        failed.currentBookTitle = null;
        host.clearJobTelemetry(failed);
        failed.error = err instanceof Error ? err.message : String(err);
        failed.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(failed);
        return host.cloneJob(failed);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    undefined,
    undefined,
    {
      conflictingKinds: [
        'batch_delete',
        'organize',
        'move_library',
        'convert',
        'import',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
        'embed',
        'rescan',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      libraryIds: affectedLibs,
      lockOrganizingLibraryIds: affectedLibs,
    }
  );
}

export function startRecycleRestoreJob(
  host: BatchJobHost,
  bookIds: string[],
  actor?: { userId?: string | null; username?: string | null } | null
): BatchJobState {
  const uniqueIds = Array.from(new Set(bookIds));

  return host.launchJob(
    'recycle_restore',
    uniqueIds.length,
    async (jobId, signal) => {
      try {
        const listed = await listRecycledBooks({ db: host.db });
        const itemById = new Map(listed.items.map((item) => [item.id, item]));
        let cancelled = false;

        const folderRootMap = loadLibraryFolderRootMap(host.db);
        for (const id of uniqueIds) {
          if (signal.aborted) {
            cancelled = true;
            break;
          }
          const recycledItem = itemById.get(id);
          const title = recycledItem
            ? recycledItem.versionLabel
              ? `${recycledItem.title} (${recycledItem.versionLabel})`
              : recycledItem.title
            : id;
          const resolvedBookId =
            recycledItem?.source === 'version' && recycledItem.bookId ? recycledItem.bookId : id;
          const current = host.getJobRef(jobId)!;
          current.currentBookId = resolvedBookId;
          current.currentBookTitle = title;
          host.applyBookTelemetry(current, {
            stage: 'Restoring from Recycle Bin',
            bookFraction: 0.35,
          });

          let itemResult: BatchJobItemResult;
          try {
            const res = await restoreRecycledBooks(
              { db: host.db, sqlite: host.sqlite, config: host.config, events: host.events },
              [id],
              actor,
              { skipEmitEvent: true, folderRootMap }
            );
            const restoreDetails = buildItemDetails([
              recycledItem?.source && { label: 'Source', value: recycledItem.source },
              recycledItem?.libraryName && { label: 'Library', value: recycledItem.libraryName },
              recycledItem?.versionLabel && { label: 'Version', value: recycledItem.versionLabel },
              recycledItem?.sizeBytes != null &&
                recycledItem.sizeBytes > 0 && {
                  label: 'Size',
                  value: formatBatchBytes(recycledItem.sizeBytes),
                  mono: true,
                },
              recycledItem?.originalRelativePath && {
                label: 'Original path',
                value: recycledItem.originalRelativePath,
                mono: true,
                fullWidth: true,
              },
              res.warnings.length > 0 && {
                label: 'Warnings',
                value: res.warnings.join('; '),
                tone: 'warning',
                fullWidth: true,
              },
            ]);
            if (res.restoredCount > 0) {
              const restoredLibraryBookId =
                recycledItem?.source !== 'inbox'
                  ? (res.restoredBookIds[0] ?? resolvedBookId)
                  : undefined;
              itemResult = {
                bookId: resolvedBookId,
                ...(restoredLibraryBookId ? { importedBookId: restoredLibraryBookId } : {}),
                title,
                status: 'succeeded',
                message: 'Restored',
                ...(restoreDetails ? { details: restoreDetails } : {}),
              };
            } else if (res.conflicts.length > 0) {
              itemResult = {
                bookId: id,
                title,
                status: 'failed',
                message: res.conflicts[0]!.reason,
                ...(restoreDetails ? { details: restoreDetails } : {}),
              };
            } else {
              itemResult = {
                bookId: id,
                title,
                status: 'skipped',
                message: res.warnings[0] ?? 'Not found in Recycle Bin',
                ...(restoreDetails ? { details: restoreDetails } : {}),
              };
            }
          } catch (err) {
            itemResult = {
              bookId: id,
              title,
              status: 'failed',
              message: err instanceof Error ? err.message : String(err),
            };
          }

          const next = host.getJobRef(jobId)!;
          host.clearJobTelemetry(next);
          next.results.push(itemResult);
          next.completedBooks++;
          if (itemResult.status === 'succeeded') next.succeededCount++;
          else if (itemResult.status === 'skipped') next.skippedCount++;
          else next.failedCount++;
          next.percent = Math.round((next.completedBooks / Math.max(1, uniqueIds.length)) * 100);
          host.events.emitBatchProgress(next);
          await Promise.resolve();
        }

        const done = host.getJobRef(jobId)!;
        if (done.succeededCount > 0) {
          host.events.emitLibraryUpdated('scan');
        }
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.finishedAt = new Date().toISOString();
        done.status = cancelled ? 'cancelled' : 'completed';
        if (!cancelled) done.percent = 100;
        host.events.emitBatchProgress(done);
        return host.cloneJob(done);
      } catch (err) {
        const failed = host.getJobRef(jobId)!;
        failed.status = 'failed';
        failed.currentBookId = null;
        failed.currentBookTitle = null;
        host.clearJobTelemetry(failed);
        failed.error = err instanceof Error ? err.message : String(err);
        failed.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(failed);
        return host.cloneJob(failed);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    undefined,
    undefined,
    {
      conflictingKinds: [
        'recycle_restore',
        'recycle_delete',
        'batch_delete',
        'organize',
        'move_library',
        'convert',
        'import',
        'inbox_delete',
        'prune_missing',
        'embed',
        'rescan',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
      requiresNoAnyOrganize: true,
    }
  );
}

export function startRecycleDeleteJob(
  host: BatchJobHost,
  options: { bookIds?: string[]; libraryId?: string; source?: RecycleBinSource }
): BatchJobState {
  const initialCount =
    options.bookIds && options.bookIds.length > 0 ? new Set(options.bookIds).size : 0;

  return host.launchJob(
    'recycle_delete',
    initialCount,
    async (jobId, signal) => {
      try {
        const listed = await listRecycledBooks(
          { db: host.db },
          { libraryId: options.libraryId, source: options.source }
        );
        const itemById = new Map(listed.items.map((item) => [item.id, item]));
        const titleById = new Map(
          listed.items.map((item) => [
            item.id,
            item.versionLabel ? `${item.title} (${item.versionLabel})` : item.title,
          ])
        );
        const targetIds =
          options.bookIds && options.bookIds.length > 0
            ? Array.from(new Set(options.bookIds))
            : listed.items.map((item) => item.id);
        const jobRef = host.getJobRef(jobId)!;
        jobRef.totalBooks = targetIds.length;
        host.events.emitBatchProgress(jobRef);

        if (targetIds.length === 0) {
          await emptyRecycleBin(
            { db: host.db, sqlite: host.sqlite, config: host.config, events: host.events },
            { libraryId: options.libraryId, source: options.source }
          );
          const done = host.getJobRef(jobId)!;
          done.status = 'completed';
          done.percent = 100;
          done.finishedAt = new Date().toISOString();
          host.events.emitBatchProgress(done);
          return host.cloneJob(done);
        }

        const purgeFolderRootMap = loadLibraryFolderRootMap(host.db);
        let cancelled = false;
        for (const id of targetIds) {
          if (signal.aborted) {
            cancelled = true;
            break;
          }
          const title = titleById.get(id) ?? id;
          const current = host.getJobRef(jobId)!;
          current.currentBookId = id;
          current.currentBookTitle = title;
          host.applyBookTelemetry(current, {
            stage: 'Permanently deleting from Recycle Bin',
            bookFraction: 0.35,
          });

          let itemResult: BatchJobItemResult;
          try {
            const res = await permanentlyDeleteRecycledBooks(
              { db: host.db, sqlite: host.sqlite, config: host.config, events: host.events },
              [id],
              { skipEmitEvent: true, skipOrphanCleanup: true, folderRootMap: purgeFolderRootMap }
            );
            const recycled = itemById.get(id);
            const purgeDetails = buildItemDetails([
              recycled?.source && { label: 'Source', value: recycled.source },
              recycled?.libraryName && { label: 'Library', value: recycled.libraryName },
              recycled?.sizeBytes != null &&
                recycled.sizeBytes > 0 && {
                  label: 'Size freed',
                  value: formatBatchBytes(recycled.sizeBytes),
                  mono: true,
                  tone: 'positive',
                },
              res.filesDeletedCount > 0 && {
                label: 'Files deleted',
                value: String(res.filesDeletedCount),
              },
              recycled?.originalRelativePath && {
                label: 'Original path',
                value: recycled.originalRelativePath,
                mono: true,
                fullWidth: true,
              },
              res.warnings.length > 0 && {
                label: 'Warnings',
                value: res.warnings.join('; '),
                tone: 'warning',
                fullWidth: true,
              },
            ]);
            itemResult = {
              bookId: id,
              title,
              status: res.deletedCount > 0 ? 'succeeded' : 'skipped',
              message: res.warnings[0] ?? 'Permanently deleted',
              ...(purgeDetails ? { details: purgeDetails } : {}),
            };
          } catch (err) {
            itemResult = {
              bookId: id,
              title,
              status: 'failed',
              message: err instanceof Error ? err.message : String(err),
            };
          }

          const next = host.getJobRef(jobId)!;
          host.clearJobTelemetry(next);
          next.results.push(itemResult);
          next.completedBooks++;
          if (itemResult.status === 'succeeded') next.succeededCount++;
          else if (itemResult.status === 'skipped') next.skippedCount++;
          else next.failedCount++;
          next.percent = Math.round((next.completedBooks / Math.max(1, targetIds.length)) * 100);
          host.events.emitBatchProgress(next);
          await Promise.resolve();
        }

        const done = host.getJobRef(jobId)!;
        if (done.succeededCount > 0) {
          cleanupOrphanedEntities(host.db);
          host.events.emitLibraryUpdated('prune');
        }
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.finishedAt = new Date().toISOString();
        done.status = cancelled ? 'cancelled' : 'completed';
        if (!cancelled) done.percent = 100;
        host.events.emitBatchProgress(done);
        return host.cloneJob(done);
      } catch (err) {
        const failed = host.getJobRef(jobId)!;
        failed.status = 'failed';
        failed.currentBookId = null;
        failed.currentBookTitle = null;
        host.clearJobTelemetry(failed);
        failed.error = err instanceof Error ? err.message : String(err);
        failed.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(failed);
        return host.cloneJob(failed);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    undefined,
    undefined,
    {
      conflictingKinds: [
        'recycle_restore',
        'recycle_delete',
        'batch_delete',
        'organize',
        'move_library',
        'convert',
        'import',
        'inbox_delete',
        'prune_missing',
        'embed',
        'rescan',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
      requiresNoAnyOrganize: true,
    }
  );
}

export function startInboxDeleteJob(
  host: BatchJobHost,
  items: InboxDeleteItemInput[],
  options: {
    mode: 'recycle_bin' | 'permanent';
    actorUserId?: string | null;
    batchLabel?: string | null;
    onDeletedPaths?: (paths: string[]) => void;
  }
): BatchJobState {
  const seen = new Set<string>();
  const uniqueItems: InboxDeleteItemInput[] = [];
  for (const item of items) {
    if (seen.has(item.sourceRelativePath)) continue;
    seen.add(item.sourceRelativePath);
    uniqueItems.push(item);
  }
  const recycleBatchId = options.mode === 'recycle_bin' ? randomUUID() : null;
  const recycleBatchLabel =
    options.mode === 'recycle_bin' ? options.batchLabel?.trim().slice(0, 120) || null : null;

  return host.launchJob(
    'inbox_delete',
    uniqueItems.length,
    async (jobId, signal) => {
      try {
        const job = host.getJobRef(jobId)!;
        if (recycleBatchId) {
          job.recycleBatchId = recycleBatchId;
          job.recycleBatchLabel = recycleBatchLabel;
          host.events.emitBatchProgress(job);
        }
        const deletedPaths: string[] = [];
        let cancelled = false;
        let preValidatedContext: { inboxRoot: string; libraryNormNames: Set<string> } | undefined;
        try {
          const { libraries } = await import('../../../db/schema');
          const { getInboxConfig } = await import('../../../lib/app-settings');
          const { normalizeForMatch } = await import('../../../lib/path-metadata');
          const { validateInboxPathAsync } = await import('../../inbox');
          const { resolve } = await import('node:path');
          const inboxConfig = getInboxConfig(host.db, host.config);
          const validation = await validateInboxPathAsync(
            host.db,
            inboxConfig.inboxPath,
            [host.config.DATA_DIR, host.config.coversDir, host.config.backupsDir],
            { signal }
          );
          if (validation.valid && validation.normalizedPath) {
            preValidatedContext = {
              inboxRoot: resolve(validation.normalizedPath),
              libraryNormNames: new Set(
                host.db
                  .select({ name: libraries.name })
                  .from(libraries)
                  .all()
                  .map((l) => normalizeForMatch(l.name))
                  .filter(Boolean)
              ),
            };
          }
        } catch {
          // Fall back to per-item validation inside deleteInboxItems
        }

        for (const item of uniqueItems) {
          if (signal.aborted) {
            cancelled = true;
            break;
          }
          const relPath = item.sourceRelativePath;
          const label = item.title || relPath;
          const current = host.getJobRef(jobId)!;
          current.currentBookId = relPath;
          current.currentBookTitle = label;
          host.applyBookTelemetry(current, {
            stage:
              options.mode === 'recycle_bin'
                ? 'Moving inbox item to Recycle Bin'
                : 'Deleting inbox item from disk',
            currentFile: relPath,
            bookFraction: 0.35,
          });

          let itemResult: BatchJobItemResult;
          try {
            const res = await deleteInboxItemsAsync({ config: host.config, db: host.db }, [item], {
              mode: options.mode,
              actorUserId: options.actorUserId ?? null,
              trashedBatchId: recycleBatchId,
              trashedBatchLabel: recycleBatchLabel,
              preValidatedContext,
              signal,
            });
            const inboxDeleteDetails = buildItemDetails([
              {
                label: 'Mode',
                value: options.mode === 'recycle_bin' ? 'Recycle Bin' : 'Permanent delete',
              },
              {
                label: 'Kind',
                value: item.sourceKind === 'folder' ? 'Folder' : 'File',
              },
              item.author && { label: 'Author', value: item.author },
              relPath && {
                label: 'Path',
                value: relPath,
                mono: true,
                fullWidth: true,
              },
            ]);
            if (res.deletedPaths.length > 0) {
              deletedPaths.push(...res.deletedPaths);
              itemResult = {
                bookId: relPath,
                title: label,
                status: 'succeeded',
                message:
                  options.mode === 'recycle_bin' ? 'Moved to Recycle Bin' : 'Deleted from inbox',
                ...(inboxDeleteDetails ? { details: inboxDeleteDetails } : {}),
              };
            } else {
              itemResult = {
                bookId: relPath,
                title: label,
                status: 'skipped',
                message: 'Item not found in inbox',
                ...(inboxDeleteDetails ? { details: inboxDeleteDetails } : {}),
              };
            }
          } catch (err) {
            itemResult = {
              bookId: relPath,
              title: label,
              status: 'failed',
              message: err instanceof Error ? err.message : String(err),
            };
          }

          const next = host.getJobRef(jobId)!;
          host.clearJobTelemetry(next);
          next.results.push(itemResult);
          next.completedBooks++;
          if (itemResult.status === 'succeeded') next.succeededCount++;
          else if (itemResult.status === 'skipped') next.skippedCount++;
          else next.failedCount++;
          next.percent = Math.round((next.completedBooks / Math.max(1, uniqueItems.length)) * 100);
          host.events.emitBatchProgress(next);
          await Promise.resolve();
        }

        if (deletedPaths.length > 0) {
          options.onDeletedPaths?.(deletedPaths);
        }

        const done = host.getJobRef(jobId)!;
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.finishedAt = new Date().toISOString();
        done.status = cancelled ? 'cancelled' : 'completed';
        if (!cancelled) done.percent = 100;
        host.events.emitBatchProgress(done);
        return host.cloneJob(done);
      } catch (err) {
        const failed = host.getJobRef(jobId)!;
        failed.status = 'failed';
        failed.currentBookId = null;
        failed.currentBookTitle = null;
        host.clearJobTelemetry(failed);
        failed.error = err instanceof Error ? err.message : String(err);
        failed.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(failed);
        return host.cloneJob(failed);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    undefined,
    undefined,
    {
      conflictingKinds: [
        'inbox_delete',
        'inbox_scan',
        'import',
        'recycle_restore',
        'recycle_delete',
        'backup',
        'backup_restore',
      ],
    }
  );
}

export function startPruneMissingJob(host: BatchJobHost, libraryId?: string): BatchJobState {
  const initialMissingCount = host.db
    .select({ id: books.id })
    .from(books)
    .where(
      libraryId
        ? and(eq(books.libraryId, libraryId), isNotNull(books.missingAt), isNull(books.trashedAt))
        : and(isNotNull(books.missingAt), isNull(books.trashedAt))
    )
    .all().length;

  return host.launchJob(
    'prune_missing',
    Math.max(1, initialMissingCount),
    async (jobId) => {
      try {
        const current = host.getJobRef(jobId)!;
        current.stage = 'Purging missing books and orphaned tracks';
        current.percent = 25;
        host.events.emitBatchProgress(current);

        const res = host.scanner.pruneMissing(libraryId);
        const totalRemoved = res.booksPruned + res.tracksPruned;
        if (totalRemoved > 0) {
          host.events.emitLibraryUpdated('prune', undefined, libraryId);
        }

        const done = host.getJobRef(jobId)!;
        done.status = 'completed';
        done.totalBooks = Math.max(1, res.booksPruned);
        done.completedBooks = res.booksPruned;
        done.succeededCount = res.booksPruned;
        done.skippedCount = 0;
        done.failedCount = 0;
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.percent = 100;
        const pruneDetails = buildItemDetails([
          { label: 'Books purged', value: String(res.booksPruned) },
          { label: 'Orphaned tracks', value: String(res.tracksPruned) },
          { label: 'Scope', value: libraryId ?? 'All libraries' },
        ]);
        done.results = [
          {
            bookId: libraryId ?? 'all',
            title:
              res.booksPruned > 0 || res.tracksPruned > 0
                ? `Purged ${res.booksPruned} missing ${res.booksPruned === 1 ? 'book' : 'books'}${res.tracksPruned > 0 ? ` and ${res.tracksPruned} orphaned ${res.tracksPruned === 1 ? 'track' : 'tracks'}` : ''}`
                : 'No missing items to purge',
            status: 'succeeded',
            ...(pruneDetails ? { details: pruneDetails } : {}),
          },
        ];
        done.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(done);
        return host.cloneJob(done);
      } catch (err) {
        const failed = host.getJobRef(jobId)!;
        failed.status = 'failed';
        failed.currentBookId = null;
        failed.currentBookTitle = null;
        host.clearJobTelemetry(failed);
        failed.failedCount = 1;
        failed.error = err instanceof Error ? err.message : String(err);
        failed.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(failed);
        return host.cloneJob(failed);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    undefined,
    undefined,
    {
      conflictingKinds: [
        'prune_missing',
        'organize',
        'move_library',
        'convert',
        'batch_delete',
        'recycle_restore',
        'recycle_delete',
        'import',
        'embed',
        'rescan',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      ...(libraryId
        ? { libraryIds: [libraryId] }
        : { requiresNoAnyScan: true, requiresNoAnyOrganize: true }),
    }
  );
}
