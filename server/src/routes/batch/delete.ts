import { existsSync, rmSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { eq, inArray } from 'drizzle-orm';
import { books, tracks } from '../../db/schema';
import { AUDIO_EXTENSIONS } from '../../lib/audio-formats';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import {
  isInsideRoot,
  isStrictlyInsideRoot,
  resolveCoverPath,
  resolvePathInsideRoot,
} from '../../lib/path-safety';
import { isStandaloneFileBook } from '../../lib/series-folder';
import { resolveSidecarCoverPath, resolveSidecarMetadataPath } from '../../lib/sidecar';
import { getBookRootDir, getTrackRootDir } from '../../services/libraries';
import { archiveBooksUserData } from '../../services/progress-archive';
import { moveBooksToRecycleBin } from '../../services/recycle-bin';
import { cleanupOrphanedEntities } from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import { batchDeleteRoute, batchDeleteStartRoute } from './schemas';

export function registerBatchDeleteRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  // 3. Batch Delete (Admin only)
  router.openapi(batchDeleteRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const uniqueIds = Array.from(new Set(body.bookIds));
    const effectiveMode = body.mode ?? (body.deleteFiles ? 'permanent' : 'db_only');

    if (effectiveMode === 'recycle_bin') {
      const res = moveBooksToRecycleBin(deps, uniqueIds, auth.userId, auth.username);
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
    const shouldDeleteFiles = effectiveMode === 'permanent';

    const targetBooks = deps.db.select().from(books).where(inArray(books.id, uniqueIds)).all();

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

    if (shouldDeleteFiles) {
      const allBooksInDb = deps.db.select().from(books).all();
      const nonSelectedBooks = allBooksInDb.filter((b) => !selectedSet.has(b.id));

      for (const book of targetBooks) {
        const rootDir = resolve(getBookRootDir(deps.db, deps.config, book));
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
            if (existsSync(absBookPath)) {
              rmSync(absBookPath, { force: true });
              filesDeletedCount++;
            }
            const sidecarMeta = resolveSidecarMetadataPath(rootDir, book.relativePath);
            if (sidecarMeta && existsSync(sidecarMeta)) {
              rmSync(sidecarMeta, { force: true });
            }
            for (const ext of ['.jpg', '.png', '.webp'] as const) {
              const sidecarCover = resolveSidecarCoverPath(rootDir, book.relativePath, ext);
              if (sidecarCover && existsSync(sidecarCover)) {
                rmSync(sidecarCover, { force: true });
              }
            }
          } else {
            // Safety guard: check if any non-selected book lives inside this directory
            const hasNestedOtherBook = nonSelectedBooks.some((other) => {
              const otherRoot = resolve(getBookRootDir(deps.db, deps.config, other));
              const otherAbs = resolve(otherRoot, other.relativePath);
              return isInsideRoot(absBookPath, otherAbs);
            });

            if (hasNestedOtherBook) {
              const bookTracks = deps.db
                .select()
                .from(tracks)
                .where(eq(tracks.bookId, book.id))
                .all();
              let deletedAny = false;
              for (const t of bookTracks) {
                const trackRoot = resolve(getTrackRootDir(deps.db, deps.config, t));
                const trackAbs = resolve(trackRoot, t.relativePath);
                if (
                  isStrictlyInsideRoot(trackRoot, trackAbs) &&
                  existsSync(trackAbs) &&
                  statSync(trackAbs).isFile()
                ) {
                  rmSync(trackAbs, { force: true });
                  deletedAny = true;
                }
              }
              if (deletedAny) filesDeletedCount++;
              warnings.push(
                `Kept shared folder for "${book.title}" because another book exists inside it (deleted audio files only).`
              );
            } else if (existsSync(absBookPath)) {
              rmSync(absBookPath, { recursive: true, force: true });
              filesDeletedCount++;
            }
          }
        } catch (err) {
          warnings.push(
            `Failed to delete files for "${book.title}": ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    }

    const targetIds = targetBooks.map((b) => b.id);
    const tx = deps.sqlite.transaction(() => {
      archiveBooksUserData(deps.db, targetIds);
      deps.db.delete(books).where(inArray(books.id, targetIds)).run();
      cleanupOrphanedEntities(deps.db);
    });
    tx();

    // Clean up cached cover images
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
  });

  // 3b. Async Batch Delete / Trash (Admin only, 202 Accepted)
  router.openapi(batchDeleteStartRoute, (c) => {
    const body = c.req.valid('json');
    const auth = c.get('auth');
    const mode = body.mode ?? (body.deleteFiles ? 'delete_files' : 'recycle_bin');
    const job = deps.batchJobs.startBatchDeleteJob(body.bookIds, {
      mode,
      actorUserId: auth?.userId ?? null,
      actorUsername: auth?.username ?? null,
    });
    return c.json(job, 202);
  });
}
