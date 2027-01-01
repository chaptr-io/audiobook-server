import { rm, stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import {
  bookEbooks,
  books,
  bookmarks,
  bookVersions,
  chapters,
  playbackPositionHistory,
  progress,
  tracks,
} from '../db/schema';
import { ensurePrimaryEbook } from '../lib/ebook-files';
import { parseCachedFileMetadataSnapshot } from '../lib/file-metadata-sync';
import {
  type BookLibraryFileScopeOptions,
  listBookLibraryFiles,
  listBookParentDirectories,
  listBookScopedDirectory,
  resolveBookOwnedFile,
} from '../lib/library-files';
import { canAccessBook, canUserDownload } from '../lib/permissions';
import { buildAttachmentDisposition } from '../lib/range';
import { isStandaloneAudioRelativePath } from '../lib/series-folder';
import { getWriteSidecarMetadata } from '../lib/app-settings';
import { resolveSidecarMetadataPath, writeSidecarChaptersAsync } from '../lib/sidecar';
import { requireAdmin } from '../middleware/auth';
import {
  type BookHistoryChange,
  chaptersSnapshotsEqual,
  recordBookDiff,
  snapshotBookChapters,
} from '../services/book-history';
import { getBookRootDir } from '../services/libraries';
import type { AppDependencies, HonoEnv } from '../types';
import { BookLibraryFilesSchema, ErrorSchema, LibraryParentDirectorySchema } from './schemas';

const getBookFilesRoute = createRoute({
  method: 'get',
  path: '/{id}/files',
  tags: ['Books'],
  summary: 'List library files and parent directories for a book from disk',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Library files and parent directories for the book',
      content: {
        'application/json': {
          schema: BookLibraryFilesSchema,
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const downloadBookFileRoute = createRoute({
  method: 'get',
  path: '/{id}/files/download',
  tags: ['Books'],
  summary: 'Download a library file belonging to a book',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      path: z.string().min(1),
    }),
  },
  responses: {
    200: {
      description: 'File download stream',
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Download permission required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book or file not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookDirectoryRoute = createRoute({
  method: 'get',
  path: '/{id}/files/directory',
  tags: ['Books'],
  summary:
    'List immediate contents of a directory within a book’s top-level library folder (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      path: z.string().min(1),
    }),
  },
  responses: {
    200: {
      description: 'Immediate directory contents',
      content: {
        'application/json': {
          schema: LibraryParentDirectorySchema,
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book or directory not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteBookFileRoute = createRoute({
  method: 'delete',
  path: '/{id}/files',
  tags: ['Books'],
  summary: 'Delete a library file belonging to a book from disk (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      path: z.string().min(1),
    }),
  },
  responses: {
    200: {
      description: 'File deleted',
      content: {
        'application/json': {
          schema: z.object({
            deleted: z.boolean(),
            relativePath: z.string(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book or file not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

function loadBookFileScopeOptions(
  db: AppDependencies['db'],
  book: { id: string; folderId: string | null; libraryId: string | null; relativePath: string }
): BookLibraryFileScopeOptions {
  const siblingConds = [ne(books.id, book.id), isNull(books.trashedAt)];
  if (book.folderId) {
    siblingConds.push(eq(books.folderId, book.folderId));
  } else if (book.libraryId) {
    siblingConds.push(eq(books.libraryId, book.libraryId));
  }
  const siblingBookRelativePaths = db
    .select({ relativePath: books.relativePath })
    .from(books)
    .where(and(...siblingConds))
    .all()
    .map((row) => row.relativePath);

  const normalizedBookRel = book.relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const ownedTrackRelativePaths =
    normalizedBookRel === ''
      ? db
          .select({ relativePath: tracks.relativePath })
          .from(tracks)
          .where(eq(tracks.bookId, book.id))
          .all()
          .map((row) => row.relativePath)
      : undefined;

  return { siblingBookRelativePaths, ownedTrackRelativePaths };
}

export function registerBookFileRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies): void {
  router.openapi(downloadBookFileRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { path: reqPath } = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }
    if (!canUserDownload(auth)) {
      return c.json({ error: 'Download permission required' }, 403);
    }

    const bookRootDir = getBookRootDir(deps.db, deps.config, book);
    const scopeOptions = loadBookFileScopeOptions(deps.db, book);
    const resolved = await resolveBookOwnedFile(
      bookRootDir,
      book.id,
      book.relativePath,
      reqPath,
      scopeOptions
    );
    if (!resolved) {
      return c.json({ error: 'File not found' }, 404);
    }

    const file = Bun.file(resolved.absPath);

    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'Content-Length': String(resolved.item.sizeBytes),
        'Content-Disposition': buildAttachmentDisposition(basename(resolved.absPath)),
      },
    });
  });

  router.use('/:id/files/directory', requireAdmin);

  router.openapi(getBookDirectoryRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { path: reqPath } = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const bookRootDir = getBookRootDir(deps.db, deps.config, book);
    const directory = await listBookScopedDirectory(bookRootDir, book.relativePath, reqPath);
    if (!directory) {
      return c.json({ error: 'Directory not found' }, 404);
    }

    return c.json(directory, 200);
  });

  router.use('/:id/files', async (c, next) => {
    if (c.req.method === 'DELETE') {
      return requireAdmin(c, next);
    }
    return next();
  });

  router.openapi(getBookFilesRoute, async (c) => {
    const auth = c.get('auth');
    const isAdmin = auth.role === 'admin';
    const { id } = c.req.valid('param');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const bookRootDir = getBookRootDir(deps.db, deps.config, book);
    const scopeOptions = loadBookFileScopeOptions(deps.db, book);
    const absBookPath = resolve(bookRootDir, book.relativePath);
    const fallbackKind: 'folder' | 'file' = isStandaloneAudioRelativePath(book.relativePath)
      ? 'file'
      : 'folder';

    const [pathKind, libraryFiles, libraryParentDirectories] = await Promise.all([
      stat(absBookPath)
        .then((st): 'folder' | 'file' => (st.isFile() ? 'file' : 'folder'))
        .catch(() => fallbackKind),
      listBookLibraryFiles(bookRootDir, book.id, book.relativePath, scopeOptions),
      isAdmin ? listBookParentDirectories(bookRootDir, book.relativePath) : Promise.resolve([]),
    ]);

    return c.json(
      {
        pathKind,
        libraryFiles: isAdmin
          ? libraryFiles
          : libraryFiles.map(({ fullPath: _omitted, ...rest }) => rest),
        libraryParentDirectories,
      },
      200
    );
  });

  router.openapi(deleteBookFileRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { path: reqPath } = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const lock = deps.batchJobs.tryAcquireSyncMutation({
      kind: 'file_delete',
      bookId: book.id,
      libraryId: book.libraryId,
    });
    if (!lock.ok) {
      return c.json({ error: lock.reason } as never, 409 as never);
    }

    try {
      const bookRootDir = getBookRootDir(deps.db, deps.config, book);
      const scopeOptions = loadBookFileScopeOptions(deps.db, book);
      const resolved = await resolveBookOwnedFile(
        bookRootDir,
        book.id,
        book.relativePath,
        reqPath,
        scopeOptions
      );
      if (!resolved) {
        return c.json({ error: 'File not found' }, 404);
      }

      await rm(resolved.absPath, { force: true });

      // If a tracked audio file was deleted, clean up its DB track + chapters and update duration
      const matchingTrack = deps.db
        .select()
        .from(tracks)
        .where(and(eq(tracks.bookId, book.id), eq(tracks.relativePath, resolved.item.relativePath)))
        .get();

      const extraChanges: BookHistoryChange[] = [
        {
          field: 'deletedFile',
          before: resolved.item.relativePath,
          after: null,
          revertible: false,
        },
      ];

      let chaptersChanged = false;
      let afterChaptersForSidecar: ReturnType<typeof snapshotBookChapters> = [];

      if (matchingTrack) {
        const beforePrimaryVersion = deps.db
          .select({ id: bookVersions.id })
          .from(bookVersions)
          .where(
            and(
              eq(bookVersions.bookId, book.id),
              eq(bookVersions.isPrimary, true),
              isNull(bookVersions.trashedAt)
            )
          )
          .get();
        const beforeTracks = deps.db
          .select({ id: tracks.id, durationSec: tracks.durationSec })
          .from(tracks)
          .where(
            beforePrimaryVersion
              ? and(
                  eq(tracks.bookId, book.id),
                  eq(tracks.versionId, beforePrimaryVersion.id),
                  isNull(tracks.missingAt)
                )
              : and(eq(tracks.bookId, book.id), isNull(tracks.missingAt))
          )
          .orderBy(asc(tracks.trackIndex))
          .all();
        const beforeTrackIds = beforeTracks.map((t) => t.id);
        const beforeChaptersRows =
          beforeTrackIds.length > 0
            ? deps.db
                .select({
                  trackId: chapters.trackId,
                  chapterIndex: chapters.chapterIndex,
                  title: chapters.title,
                  startSec: chapters.startSec,
                  endSec: chapters.endSec,
                })
                .from(chapters)
                .where(and(eq(chapters.bookId, book.id), inArray(chapters.trackId, beforeTrackIds)))
                .all()
            : [];
        const beforeChapters = snapshotBookChapters(beforeTracks, beforeChaptersRows);

        const now = new Date().toISOString();
        const remainingTracks = deps.db.transaction((tx) => {
          // Determine replacement fallback track for any progress/bookmarks pointing at the deleted track
          const candidateFallbackTracks = tx
            .select({
              id: tracks.id,
              versionId: tracks.versionId,
              trackIndex: tracks.trackIndex,
              durationSec: tracks.durationSec,
            })
            .from(tracks)
            .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
            .orderBy(asc(tracks.trackIndex))
            .all()
            .filter((t) => t.id !== matchingTrack.id);
          const sameVersionFallback =
            candidateFallbackTracks.find(
              (t) =>
                t.versionId === matchingTrack.versionId && t.trackIndex > matchingTrack.trackIndex
            ) ??
            candidateFallbackTracks.find((t) => t.versionId === matchingTrack.versionId) ??
            candidateFallbackTracks[0] ??
            null;

          if (sameVersionFallback) {
            const fallbackOffsetSec = candidateFallbackTracks
              .filter(
                (t) =>
                  t.versionId === sameVersionFallback.versionId &&
                  t.trackIndex < sameVersionFallback.trackIndex
              )
              .reduce((sum, t) => sum + Math.max(0, t.durationSec), 0);
            tx.update(progress)
              .set({ trackId: sameVersionFallback.id, positionSec: 0, serverUpdatedAt: now })
              .where(and(eq(progress.bookId, book.id), eq(progress.trackId, matchingTrack.id)))
              .run();
            tx.update(bookmarks)
              .set({ trackId: sameVersionFallback.id, positionSec: 0, timeSec: fallbackOffsetSec })
              .where(and(eq(bookmarks.bookId, book.id), eq(bookmarks.trackId, matchingTrack.id)))
              .run();
            tx.update(playbackPositionHistory)
              .set({ trackId: sameVersionFallback.id, positionSec: 0 })
              .where(
                and(
                  eq(playbackPositionHistory.bookId, book.id),
                  eq(playbackPositionHistory.trackId, matchingTrack.id)
                )
              )
              .run();
          } else {
            tx.update(progress)
              .set({ trackId: null, positionSec: 0, serverUpdatedAt: now })
              .where(and(eq(progress.bookId, book.id), eq(progress.trackId, matchingTrack.id)))
              .run();
            tx.update(playbackPositionHistory)
              .set({ trackId: null })
              .where(
                and(
                  eq(playbackPositionHistory.bookId, book.id),
                  eq(playbackPositionHistory.trackId, matchingTrack.id)
                )
              )
              .run();
          }

          tx.delete(chapters).where(eq(chapters.trackId, matchingTrack.id)).run();
          tx.delete(tracks).where(eq(tracks.id, matchingTrack.id)).run();

          if (matchingTrack.versionId) {
            const remainingVersionTracks = tx
              .select({ durationSec: tracks.durationSec, sizeBytes: tracks.sizeBytes })
              .from(tracks)
              .where(and(eq(tracks.versionId, matchingTrack.versionId), isNull(tracks.missingAt)))
              .all();
            tx.update(bookVersions)
              .set({
                trackCount: remainingVersionTracks.length,
                durationSec: remainingVersionTracks.reduce((sum, t) => sum + t.durationSec, 0),
                totalSizeBytes: remainingVersionTracks.reduce(
                  (sum, t) => sum + (t.sizeBytes ?? 0),
                  0
                ),
                updatedAt: now,
              })
              .where(eq(bookVersions.id, matchingTrack.versionId))
              .run();
          }

          const primaryVersion = tx
            .select({ id: bookVersions.id })
            .from(bookVersions)
            .where(
              and(
                eq(bookVersions.bookId, book.id),
                eq(bookVersions.isPrimary, true),
                isNull(bookVersions.trashedAt)
              )
            )
            .get();

          const nextTracks = tx
            .select()
            .from(tracks)
            .where(
              primaryVersion
                ? and(
                    eq(tracks.bookId, book.id),
                    eq(tracks.versionId, primaryVersion.id),
                    isNull(tracks.missingAt)
                  )
                : and(eq(tracks.bookId, book.id), isNull(tracks.missingAt))
            )
            .orderBy(asc(tracks.trackIndex))
            .all();
          const totalDuration = nextTracks.reduce((sum, t) => sum + t.durationSec, 0);

          // Only mark the book missing if NO active non-trashed version still has tracks
          const anyActiveTrackRemaining =
            nextTracks.length > 0 ||
            tx
              .select({ id: tracks.id })
              .from(tracks)
              .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
              .where(
                and(
                  eq(tracks.bookId, book.id),
                  isNull(tracks.missingAt),
                  isNull(bookVersions.trashedAt)
                )
              )
              .get() !== undefined;

          const hasEbook =
            tx
              .select({ bookId: bookEbooks.bookId })
              .from(bookEbooks)
              .where(eq(bookEbooks.bookId, book.id))
              .get() !== undefined;

          const cachedMeta = parseCachedFileMetadataSnapshot(book.fileMetadataJson);
          const shouldClearFileMeta =
            cachedMeta !== null &&
            (cachedMeta.trackId === matchingTrack.id || nextTracks.length === 0);

          tx.update(books)
            .set({
              durationSec: totalDuration,
              isSingleFile: nextTracks.length <= 1,
              missingAt: !anyActiveTrackRemaining && !hasEbook ? now : book.missingAt,
              ...(shouldClearFileMeta ? { fileMetadataJson: null } : {}),
              updatedAt: now,
            })
            .where(eq(books.id, book.id))
            .run();

          return nextTracks;
        });

        const remainingTrackIds = remainingTracks.map((t) => t.id);
        const afterChaptersRows =
          remainingTrackIds.length > 0
            ? deps.db
                .select({
                  trackId: chapters.trackId,
                  chapterIndex: chapters.chapterIndex,
                  title: chapters.title,
                  startSec: chapters.startSec,
                  endSec: chapters.endSec,
                })
                .from(chapters)
                .where(
                  and(eq(chapters.bookId, book.id), inArray(chapters.trackId, remainingTrackIds))
                )
                .all()
            : [];
        const afterChapters = snapshotBookChapters(remainingTracks, afterChaptersRows);
        if (!chaptersSnapshotsEqual(beforeChapters, afterChapters)) {
          chaptersChanged = true;
          afterChaptersForSidecar = afterChapters;
          deps.db
            .update(books)
            .set({ chaptersUpdatedAt: now, updatedAt: now })
            .where(eq(books.id, book.id))
            .run();
          extraChanges.push({
            field: 'chapters',
            before: beforeChapters,
            after: afterChapters,
            revertible: true,
          });
        }
      }

      if (chaptersChanged && getWriteSidecarMetadata(deps.db)) {
        const sidecarPath = resolveSidecarMetadataPath(bookRootDir, book.relativePath);
        if (sidecarPath) {
          await writeSidecarChaptersAsync(
            sidecarPath,
            afterChaptersForSidecar.map((ch) => ({
              title: ch.title,
              startSec: ch.startSec,
              endSec: ch.endSec,
            }))
          );
        }
      }

      const now = new Date().toISOString();
      if (!matchingTrack) {
        // If the deleted file was one of the book's library-stored ebooks, clean up that row
        // and mark the book missing only if it has no remaining active tracks or ebooks.
        const libraryEbooks = deps.db
          .select()
          .from(bookEbooks)
          .where(and(eq(bookEbooks.bookId, book.id), eq(bookEbooks.storageKind, 'library')))
          .all();
        const matchedEbook = libraryEbooks.find(
          (eb) => eb.relativePath.toLowerCase() === resolved.item.relativePath.toLowerCase()
        );
        if (matchedEbook) {
          deps.db.transaction((tx) => {
            tx.delete(bookEbooks).where(eq(bookEbooks.id, matchedEbook.id)).run();
            const remainingEbook = tx
              .select({ id: bookEbooks.id })
              .from(bookEbooks)
              .where(eq(bookEbooks.bookId, book.id))
              .get();
            const hasAnyTrack =
              tx
                .select({ id: tracks.id })
                .from(tracks)
                .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
                .get() !== undefined;
            if (!hasAnyTrack && !remainingEbook) {
              tx.update(books)
                .set({ missingAt: now, updatedAt: now })
                .where(eq(books.id, book.id))
                .run();
            }
          });
          ensurePrimaryEbook(deps.db, book.id, book.title, book.relativePath);
        }
      }

      const afterBook = deps.db.select().from(books).where(eq(books.id, book.id)).get() ?? book;
      const auth = c.get('auth');
      recordBookDiff(deps.db, {
        before: book,
        after: afterBook,
        action: 'file_delete',
        source: 'manual',
        actor: auth ? { userId: auth.userId, username: auth.username } : null,
        extraChanges,
        recordIfEmpty: true,
      });

      deps.events.emitLibraryUpdated('book_updated', book.id);
      return c.json({ deleted: true, relativePath: resolved.item.relativePath }, 200);
    } finally {
      lock.release();
    }
  });
}
