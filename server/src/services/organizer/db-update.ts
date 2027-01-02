import type { Database } from 'bun:sqlite';
import { statSync } from 'node:fs';
import { basename } from 'node:path';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  bookEbooks,
  bookPathHistory,
  books,
  bookVersions,
  listeningSessions,
  tracks,
} from '../../db/schema';
import { generateId } from '../../lib/crypto';
import { syncLibraryEbookFilename } from '../../lib/ebook-files';
import { isStandaloneEbookRelativePath } from '../../lib/series-folder';
import { recordBookDiff } from '../book-history';

export function updateBookAndTracksInDb(
  db: AppDatabase,
  sqlite: Database,
  bookId: string,
  targetBookRelPath: string,
  trackUpdates: Array<{
    trackId: string;
    oldRelPath: string;
    newRelPath: string;
    newFilename: string;
    absPath: string;
  }>,
  targetLocation?: {
    libraryId: string;
    folderId: string | null;
    libraryChanged: boolean;
    folderChanged: boolean;
  },
  options?: {
    rewriteNonPrimaryVersions?: boolean;
    explicitAlternateVersionMoves?: ReadonlyArray<{
      versionId: string;
      oldSubdir: string;
      newSubdir: string;
    }>;
    syncEbookFilenameRootDir?: string;
  }
): void {
  const nowIso = new Date().toISOString();

  // Stat moved tracks outside the SQLite transaction to keep lock time minimal
  const mtimeByTrackId = new Map<string, number>();
  for (const u of trackUpdates) {
    try {
      const st = statSync(u.absPath);
      mtimeByTrackId.set(u.trackId, Math.trunc(st.mtimeMs));
    } catch {
      // ignore if stat fails
    }
  }

  const oldRelSet = new Set(trackUpdates.map((u) => u.oldRelPath));
  const needsTwoPassTrackUpdate =
    !targetLocation?.folderChanged &&
    trackUpdates.some((u) => u.newRelPath !== u.oldRelPath && oldRelSet.has(u.newRelPath));

  const beforeBook = db.select().from(books).where(eq(books.id, bookId)).get();

  const action = targetLocation?.libraryChanged ? 'move_library' : 'organize';
  const changedTracks = trackUpdates
    .filter((u) => u.oldRelPath !== u.newRelPath)
    .map((u) => ({ before: u.oldRelPath, after: u.newRelPath }));

  const tx = sqlite.transaction(() => {
    db.update(books)
      .set({
        relativePath: targetBookRelPath,
        ...(targetLocation?.libraryChanged ? { libraryId: targetLocation.libraryId } : {}),
        ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
        ...(!targetLocation?.libraryChanged ? { organizedAt: nowIso } : {}),
        updatedAt: nowIso,
      })
      .where(eq(books.id, bookId))
      .run();

    if (needsTwoPassTrackUpdate) {
      for (const u of trackUpdates) {
        if (u.newRelPath !== u.oldRelPath) {
          db.update(tracks)
            .set({ relativePath: `__org_tmp__/${u.trackId}` })
            .where(eq(tracks.id, u.trackId))
            .run();
        }
      }
    }

    for (const u of trackUpdates) {
      const mtimeMs = mtimeByTrackId.get(u.trackId);
      db.update(tracks)
        .set({
          relativePath: u.newRelPath,
          filename: u.newFilename,
          ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
          ...(mtimeMs !== undefined ? { mtimeMs } : {}),
          updatedAt: nowIso,
        })
        .where(eq(tracks.id, u.trackId))
        .run();
    }

    // Rewrite relativePath (and folderId) for all library-stored ebooks moved with the book
    if (
      beforeBook &&
      (beforeBook.relativePath !== targetBookRelPath || targetLocation?.folderChanged)
    ) {
      const existingEbooks = db
        .select()
        .from(bookEbooks)
        .where(and(eq(bookEbooks.bookId, bookId), eq(bookEbooks.storageKind, 'library')))
        .all();
      for (const existingEbook of existingEbooks) {
        const nextEbookRelPath =
          isStandaloneEbookRelativePath(targetBookRelPath) &&
          existingEbook.relativePath.toLowerCase() === beforeBook.relativePath.toLowerCase()
            ? targetBookRelPath
            : `${targetBookRelPath}/${
                existingEbook.relativePath.startsWith(`${beforeBook.relativePath}/`)
                  ? existingEbook.relativePath.slice(`${beforeBook.relativePath}/`.length)
                  : existingEbook.filename
              }`;
        db.update(bookEbooks)
          .set({
            relativePath: nextEbookRelPath,
            ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
            updatedAt: nowIso,
          })
          .where(eq(bookEbooks.id, existingEbook.id))
          .run();
      }
    }

    // Rewrite relativePath (and folderId) for any non-primary tracks (e.g. `.versions/<versionId>/...`)
    // that moved on disk along with the book folder or via explicit alternate-version moves.
    const explicitAltMoves = options?.explicitAlternateVersionMoves ?? [];
    if (explicitAltMoves.length > 0) {
      const updatedTrackIds = new Set(trackUpdates.map((u) => u.trackId));
      const altByVersionId = new Map(explicitAltMoves.map((m) => [m.versionId, m]));
      const otherBookTracks = db
        .select({
          id: tracks.id,
          versionId: tracks.versionId,
          relativePath: tracks.relativePath,
        })
        .from(tracks)
        .where(eq(tracks.bookId, bookId))
        .all();
      for (const t of otherBookTracks) {
        if (updatedTrackIds.has(t.id) || !t.versionId) continue;
        const move = altByVersionId.get(t.versionId);
        if (!move) continue;
        const oldAltPrefix = `${move.oldSubdir}/`;
        const relInside = t.relativePath.startsWith(oldAltPrefix)
          ? t.relativePath.slice(oldAltPrefix.length)
          : basename(t.relativePath);
        const rewrittenRel = `${move.newSubdir}/${relInside}`;
        db.update(tracks)
          .set({
            relativePath: rewrittenRel,
            ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
            updatedAt: nowIso,
          })
          .where(eq(tracks.id, t.id))
          .run();
      }
      for (const move of explicitAltMoves) {
        db.update(bookVersions)
          .set({ storageSubdir: move.newSubdir, updatedAt: nowIso })
          .where(eq(bookVersions.id, move.versionId))
          .run();
      }
    } else if (
      options?.rewriteNonPrimaryVersions !== false &&
      beforeBook &&
      (beforeBook.relativePath !== targetBookRelPath || targetLocation?.folderChanged)
    ) {
      const updatedTrackIds = new Set(trackUpdates.map((u) => u.trackId));
      const oldPrefix = `${beforeBook.relativePath}/`;
      const otherBookTracks = db
        .select({ id: tracks.id, relativePath: tracks.relativePath })
        .from(tracks)
        .where(eq(tracks.bookId, bookId))
        .all();
      for (const t of otherBookTracks) {
        if (updatedTrackIds.has(t.id)) continue;
        if (!t.relativePath.startsWith(oldPrefix)) continue;
        const rewrittenRel = `${targetBookRelPath}/${t.relativePath.slice(oldPrefix.length)}`;
        db.update(tracks)
          .set({
            relativePath: rewrittenRel,
            ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
            updatedAt: nowIso,
          })
          .where(eq(tracks.id, t.id))
          .run();
      }
      const otherBookVersions = db
        .select({ id: bookVersions.id, storageSubdir: bookVersions.storageSubdir })
        .from(bookVersions)
        .where(eq(bookVersions.bookId, bookId))
        .all();
      if (targetLocation?.folderChanged) {
        const trashedVersionIds = db
          .select({ id: bookVersions.id })
          .from(bookVersions)
          .where(and(eq(bookVersions.bookId, bookId), isNotNull(bookVersions.trashedAt)))
          .all()
          .map((v) => v.id);
        for (const vid of trashedVersionIds) {
          db.update(tracks)
            .set({ folderId: targetLocation.folderId, updatedAt: nowIso })
            .where(and(eq(tracks.bookId, bookId), eq(tracks.versionId, vid)))
            .run();
        }
      }
      for (const v of otherBookVersions) {
        if (!v.storageSubdir || !v.storageSubdir.startsWith(oldPrefix)) continue;
        const rewrittenSubdir = `${targetBookRelPath}/${v.storageSubdir.slice(oldPrefix.length)}`;
        db.update(bookVersions)
          .set({ storageSubdir: rewrittenSubdir })
          .where(eq(bookVersions.id, v.id))
          .run();
      }
    }

    if (targetLocation?.libraryChanged) {
      db.update(listeningSessions)
        .set({
          libraryId: targetLocation.libraryId,
          updatedAt: nowIso,
        })
        .where(eq(listeningSessions.bookId, bookId))
        .run();
    }

    if (beforeBook) {
      db.insert(bookPathHistory)
        .values({
          id: generateId(),
          bookId,
          action,
          previousRelativePath: beforeBook.relativePath,
          newRelativePath: targetBookRelPath,
          trackChangesJson: JSON.stringify(changedTracks),
          actorUserId: null,
          actorUsername: null,
          createdAt: nowIso,
        })
        .run();
    }
  });
  tx();

  if (options?.syncEbookFilenameRootDir) {
    const updatedBook = db.select().from(books).where(eq(books.id, bookId)).get();
    if (updatedBook) {
      syncLibraryEbookFilename(db, updatedBook, options.syncEbookFilenameRootDir);
    }
  }

  if (beforeBook) {
    const afterBook = db.select().from(books).where(eq(books.id, bookId)).get();
    if (afterBook) {
      const extraChanges =
        changedTracks.length > 0
          ? [
              {
                field: 'renamedTracks',
                before: null,
                after:
                  changedTracks.length === 1
                    ? '1 audio file renamed'
                    : `${changedTracks.length} audio files renamed`,
                revertible: false,
              },
            ]
          : undefined;
      recordBookDiff(db, {
        before: beforeBook,
        after: afterBook,
        action,
        source: 'organizer',
        extraChanges,
        recordIfEmpty: true,
      });
    }
  }
}
