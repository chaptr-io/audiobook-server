import { randomUUID } from 'node:crypto';
import { rm, stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { eq, inArray } from 'drizzle-orm';
import { books, tracks } from '../../db/schema';
import { AUDIO_EXTENSIONS } from '../../lib/audio-formats';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { removeManagedEbookDir } from '../../lib/ebook-files';
import {
  hasAnyPathInsideRoot,
  isStrictlyInsideRoot,
  resolveCoverPath,
  resolvePathInsideRoot,
  sortResolvedPaths,
} from '../../lib/path-safety';
import { isStandaloneFileBook } from '../../lib/series-folder';
import { resolveSidecarCoverPath, resolveSidecarMetadataPath } from '../../lib/sidecar';
import { chunkArray, queryInChunks } from '../../lib/sql-chunks';
import {
  loadLibraryFolderRootMap,
  resolveBookRootDirFromMap,
  resolveTrackRootDirFromMap,
} from '../../services/libraries';
import { archiveBooksUserData } from '../../services/progress-archive';
import { moveBooksToRecycleBin } from '../../services/recycle-bin';
import { deleteBookVersionDirsOnDisk } from '../../services/recycle-bin/helpers';
import { cleanupOrphanedEntities } from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import { batchDeleteRoute, batchDeleteStartRoute } from './schemas';

export function registerBatchDeleteRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  // 3. Batch Delete (Admin only)
  router.openapi(batchDeleteRoute, async (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const uniqueIds = Array.from(new Set(body.bookIds));
    const effectiveMode = body.mode ?? (body.deleteFiles ? 'permanent' : 'db_only');

    const lock = deps.batchJobs.tryAcquireSyncMutation({ kind: 'batch_delete' });
    if (!lock.ok) {
      return c.json({ error: lock.reason } as never, 409 as never);
    }
    try {
      if (effectiveMode === 'recycle_bin') {
        const trashedBatchId = uniqueIds.length > 0 ? randomUUID() : null;
        const trashedBatchLabel = body.batchLabel?.trim().slice(0, 120) || null;
        const res = await moveBooksToRecycleBin(deps, uniqueIds, auth.userId, auth.username, {
          trashedBatchId,
          trashedBatchLabel,
        });
        return c.json(
          {
            deletedCount: res.trashedCount,
            trashedCount: res.trashedCount,
            filesDeletedCount: res.filesMovedCount,
            deletedBookIds: res.trashedBookIds,
            warnings: res.warnings,
          },
          200
        );
      }

      const selectedSet = new Set(uniqueIds);
      const shouldDeleteFiles = effectiveMode === 'permanent' || effectiveMode === 'delete_files';

      const targetBooks = queryInChunks(uniqueIds, (chunk) =>
        deps.db.select().from(books).where(inArray(books.id, chunk)).all()
      );

      if (targetBooks.length === 0) {
        return c.json(
          {
            deletedCount: 0,
            trashedCount: 0,
            filesDeletedCount: 0,
            deletedBookIds: [],
            warnings: [],
          },
          200
        );
      }

      const warnings: string[] = [];
      let filesDeletedCount = 0;
      const failedFileBookIds = new Set<string>();

      if (shouldDeleteFiles) {
        const folderRootMap = loadLibraryFolderRootMap(deps.db);
        const bookFolderIdByBookId = new Map<string, string | null>(
          targetBooks.map((b) => [b.id, b.folderId])
        );
        const nonSelectedPaths: string[] = [];
        const allBookPathRows = deps.db
          .select({ id: books.id, folderId: books.folderId, relativePath: books.relativePath })
          .from(books)
          .all();
        for (const other of allBookPathRows) {
          if (selectedSet.has(other.id)) continue;
          const otherRoot = resolve(resolveBookRootDirFromMap(folderRootMap, deps.config, other));
          nonSelectedPaths.push(resolve(otherRoot, other.relativePath));
        }
        const sortedNonSelectedPaths = sortResolvedPaths(nonSelectedPaths);

        const pathExists = async (p: string): Promise<boolean> => {
          try {
            await stat(p);
            return true;
          } catch {
            return false;
          }
        };

        for (const book of targetBooks) {
          const rootDir = resolve(resolveBookRootDirFromMap(folderRootMap, deps.config, book));
          const absBookPath = resolvePathInsideRoot(rootDir, book.relativePath, { strict: true });

          if (!absBookPath) {
            warnings.push(`Skipped deleting files for "${book.title}": unsafe path`);
            continue;
          }

          const isStandaloneFile =
            AUDIO_EXTENSIONS.has(extname(book.relativePath).toLowerCase()) &&
            isStandaloneFileBook(book.relativePath, { absBookPath });
          try {
            if (isStandaloneFile) {
              if (await pathExists(absBookPath)) {
                await rm(absBookPath, { force: true });
                filesDeletedCount++;
              }
              const sidecarMeta = resolveSidecarMetadataPath(rootDir, book.relativePath);
              if (sidecarMeta && (await pathExists(sidecarMeta))) {
                await rm(sidecarMeta, { force: true });
              }
              for (const ext of ['.jpg', '.png', '.webp'] as const) {
                const sidecarCover = resolveSidecarCoverPath(rootDir, book.relativePath, ext);
                if (sidecarCover && (await pathExists(sidecarCover))) {
                  await rm(sidecarCover, { force: true });
                }
              }
            } else {
              // Safety guard: check if any non-selected book lives inside this directory
              const hasNestedOtherBook = hasAnyPathInsideRoot(sortedNonSelectedPaths, absBookPath);

              if (hasNestedOtherBook) {
                const bookTracks = deps.db
                  .select()
                  .from(tracks)
                  .where(eq(tracks.bookId, book.id))
                  .all();
                let deletedAny = false;
                for (const t of bookTracks) {
                  const trackRoot = resolve(
                    resolveTrackRootDirFromMap(folderRootMap, bookFolderIdByBookId, deps.config, t)
                  );
                  const trackAbs = resolve(trackRoot, t.relativePath);
                  if (isStrictlyInsideRoot(trackRoot, trackAbs)) {
                    try {
                      const st = await stat(trackAbs);
                      if (st.isFile()) {
                        await rm(trackAbs, { force: true });
                        deletedAny = true;
                      }
                    } catch {
                      // Track file already absent
                    }
                  }
                }
                if (deletedAny) filesDeletedCount++;
                warnings.push(
                  `Kept shared folder for "${book.title}" because another book exists inside it (deleted audio files only).`
                );
              } else if (await pathExists(absBookPath)) {
                await rm(absBookPath, { recursive: true, force: true });
                filesDeletedCount++;
              }
            }
            const verCleanup = deleteBookVersionDirsOnDisk(deps.db, rootDir, book.id, book.title);
            filesDeletedCount += verCleanup.deletedCount;
            if (verCleanup.warnings.length > 0) {
              failedFileBookIds.add(book.id);
              warnings.push(...verCleanup.warnings);
            }
          } catch (err) {
            failedFileBookIds.add(book.id);
            warnings.push(
              `Failed to delete files for "${book.title}": ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      }

      const deletableBooks = targetBooks.filter((b) => !failedFileBookIds.has(b.id));
      const targetIds = deletableBooks.map((b) => b.id);
      if (targetIds.length > 0) {
        const tx = deps.sqlite.transaction(() => {
          archiveBooksUserData(deps.db, targetIds);
          for (const chunk of chunkArray(targetIds)) {
            deps.db.delete(books).where(inArray(books.id, chunk)).run();
          }
          cleanupOrphanedEntities(deps.db);
        });
        tx();

        // Clean up cached cover images
        for (const b of deletableBooks) {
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

        deps.events.emitLibraryUpdated('prune');
      }

      return c.json(
        {
          deletedCount: targetIds.length,
          trashedCount: 0,
          filesDeletedCount,
          deletedBookIds: targetIds,
          warnings,
        },
        200
      );
    } finally {
      lock.release();
    }
  });

  // 3b. Async Batch Delete / Trash (Admin only, 202 Accepted)
  router.openapi(batchDeleteStartRoute, (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const rawMode = body.mode ?? (body.deleteFiles ? 'delete_files' : 'recycle_bin');
    const mode = rawMode === 'permanent' ? 'delete_files' : rawMode;
    const job = deps.batchJobs.startBatchDeleteJob(body.bookIds, {
      mode,
      actorUserId: auth?.userId ?? null,
      actorUsername: auth?.username ?? null,
      batchLabel: body.batchLabel ?? null,
    });
    return c.json(job, 202);
  });
}
