import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { and, eq, gt, isNull, ne, or } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import {
  type Book,
  bookEbooks,
  type BookEbookRow,
  books,
  progress,
  readingProgress,
  type Track,
  tracks,
} from '../../db/schema';
import type { createConcurrencyLimiter } from '../../lib/concurrency';
import { computeFileFingerprint } from '../../lib/crypto';
import { probeAudioFileFast as probeAudioFile } from '../../lib/fast-probe';
import { createAbortError } from '../../lib/ffprobe';
import { getBookRootDir, getTrackRootDir } from '../libraries';
import { type BookRelationsDTO, loadBookRelationsMap } from '../relations';
import { type ActiveScanEntry, ALL_LIBRARIES_LOCK } from './types';
import { isPathUnderSkippedInaccessibleDir } from './validate-folders';
import {
  type BookGroup,
  type DiscoveredFile,
  type PreparedTrack,
  pathKey,
  runWithConcurrency,
} from './walk-and-group';

export interface TrackMatcher {
  existingBooksByPath: Map<string, Book>;
  existingBooksById: Map<string, Book>;
  activePrimaryTrackCountByBookId: Map<string, number>;
  discoveredBookPaths: Set<string>;
  unmatchedEbooksBySha256: Map<string, Book[]>;
  claimedBookIds: Set<string>;
  matchAndPrepareTracks: (params: {
    group: BookGroup;
    bookIdx: number;
    probeLimiter: ReturnType<typeof createConcurrencyLimiter>;
    workerSignal: AbortSignal;
    onTrackPrepared: () => void;
  }) => Promise<PreparedTrack[]>;
}

export function createTrackMatcher(params: {
  db: AppDatabase;
  config: AppConfig;
  libraryId: string;
  activeScans: Map<string, ActiveScanEntry>;
  existingBooks: Book[];
  existingTracks: Track[];
  existingEbooks: BookEbookRow[];
  existingEbooksByBookId: Map<string, BookEbookRow[]>;
  existingRelationsMap: Map<string, BookRelationsDTO>;
  booksWithProgress: Set<string>;
  allAudioFiles: DiscoveredFile[];
  bookGroups: BookGroup[];
  nonPrimaryVersionIds: Set<string>;
  skippedInaccessibleDirsByFolder: ReadonlyMap<string, string[]>;
  crossLibraryBookSourceLib: Map<string, string>;
}): TrackMatcher {
  const {
    db,
    config,
    libraryId,
    activeScans,
    existingBooks,
    existingTracks,
    existingEbooks,
    existingEbooksByBookId,
    existingRelationsMap,
    booksWithProgress,
    allAudioFiles,
    bookGroups,
    nonPrimaryVersionIds,
    skippedInaccessibleDirsByFolder,
    crossLibraryBookSourceLib,
  } = params;

  const existingBooksByPath = new Map<string, Book>();
  const existingBooksById = new Map<string, Book>();
  for (const b of existingBooks) {
    existingBooksByPath.set(pathKey(b.folderId, b.relativePath), b);
    existingBooksById.set(b.id, b);
  }

  const existingTracksByPath = new Map<string, Track>();
  const existingTrackIds = new Set<string>();
  for (const t of existingTracks) {
    existingTracksByPath.set(pathKey(t.folderId, t.relativePath), t);
    existingTrackIds.add(t.id);
  }

  const discoveredPathSet = new Set(allAudioFiles.map((f) => pathKey(f.folderId, f.relPath)));

  // Candidate pool for moved/renamed track recovery: existing primary tracks NOT present at their old path.
  // Never include alternate or recycled version tracks (they live in .versions/ or .recycle-bin/).
  const activePrimaryTrackCountByBookId = new Map<string, number>();
  const addTrackToActivePrimaryCount = (t: Track) => {
    if (t.missingAt !== null) return;
    if (t.versionId && nonPrimaryVersionIds.has(t.versionId)) return;
    if (
      isPathUnderSkippedInaccessibleDir(skippedInaccessibleDirsByFolder, t.folderId, t.relativePath)
    ) {
      return;
    }
    activePrimaryTrackCountByBookId.set(
      t.bookId,
      (activePrimaryTrackCountByBookId.get(t.bookId) ?? 0) + 1
    );
  };
  const unmatchedByFingerprint = new Map<string, Track[]>();
  for (const t of existingTracks) {
    addTrackToActivePrimaryCount(t);
    if (t.versionId && nonPrimaryVersionIds.has(t.versionId)) continue;
    if (!discoveredPathSet.has(pathKey(t.folderId, t.relativePath))) {
      const list = unmatchedByFingerprint.get(t.fingerprint) ?? [];
      list.push(t);
      unmatchedByFingerprint.set(t.fingerprint, list);
    }
  }

  const discoveredBookPaths = new Set(bookGroups.map((g) => pathKey(g.folderId, g.bookRelPath)));

  // Candidate pool for moved/renamed ebook-only books via book_ebooks.sha256
  const unmatchedEbooksBySha256 = new Map<string, Book[]>();
  for (const eb of existingEbooks) {
    if (eb.storageKind !== 'library' || !eb.sha256) continue;
    const b = existingBooksById.get(eb.bookId);
    if (!b || discoveredBookPaths.has(pathKey(b.folderId, b.relativePath))) continue;
    const list = unmatchedEbooksBySha256.get(eb.sha256) ?? [];
    list.push(b);
    unmatchedEbooksBySha256.set(eb.sha256, list);
  }

  const otherLibraryFingerprints = new Set<string>(
    db
      .selectDistinct({ fingerprint: tracks.fingerprint })
      .from(tracks)
      .innerJoin(books, eq(tracks.bookId, books.id))
      .where(and(ne(books.libraryId, libraryId), isNull(books.trashedAt)))
      .all()
      .map((row) => row.fingerprint)
  );

  const claimedTrackIds = new Set<string>();
  const claimedBookIds = new Set<string>();
  const hydratedCrossLibraryBookIds = new Set<string>();

  const findCrossLibraryMovedTrack = (fingerprint: string): { track: Track; book: Book } | null => {
    if (!otherLibraryFingerprints.has(fingerprint)) return null;
    const rows = db
      .select({ track: tracks, book: books })
      .from(tracks)
      .innerJoin(books, eq(tracks.bookId, books.id))
      .where(
        and(
          eq(tracks.fingerprint, fingerprint),
          ne(books.libraryId, libraryId),
          isNull(books.trashedAt)
        )
      )
      .all();

    for (const row of rows) {
      if (claimedTrackIds.has(row.track.id)) continue;
      const sourceLibId = row.book.libraryId;
      if (sourceLibId && !activeScans.has(ALL_LIBRARIES_LOCK) && activeScans.has(sourceLibId)) {
        continue;
      }
      const trackGoneFromSource =
        row.track.missingAt !== null ||
        (() => {
          const oldRootDir = getTrackRootDir(db, config, row.track);
          const oldAbsPath = resolve(oldRootDir, row.track.relativePath);
          return existsSync(oldRootDir) && !existsSync(oldAbsPath);
        })();
      if (!trackGoneFromSource) continue;

      // Avoid stealing a book across libraries when other tracks or a library ebook
      // still exist on disk in the source library (prevents cross-library scan ping-pong).
      const siblingTracks = db
        .select()
        .from(tracks)
        .where(and(eq(tracks.bookId, row.book.id), ne(tracks.id, row.track.id)))
        .all();
      const hasRemainingSourceTrack = siblingTracks.some((st) => {
        if (st.missingAt !== null) return false;
        const root = getTrackRootDir(db, config, st);
        return existsSync(root) && existsSync(resolve(root, st.relativePath));
      });
      if (hasRemainingSourceTrack) continue;

      const sourceEbooks = db
        .select()
        .from(bookEbooks)
        .where(eq(bookEbooks.bookId, row.book.id))
        .all();
      const hasRemainingSourceEbook = sourceEbooks.some((eb) => {
        if (eb.storageKind !== 'library') return false;
        const ebookRoot = getBookRootDir(db, config, row.book);
        return existsSync(ebookRoot) && existsSync(resolve(ebookRoot, eb.relativePath));
      });
      if (hasRemainingSourceEbook) continue;

      return { track: row.track, book: row.book };
    }
    return null;
  };

  const claimCrossLibraryMovedTrack = (fingerprint: string): Track | undefined => {
    const crossMatch = findCrossLibraryMovedTrack(fingerprint);
    if (!crossMatch) return undefined;
    claimedTrackIds.add(crossMatch.track.id);
    existingBooksById.set(crossMatch.book.id, crossMatch.book);
    if (crossMatch.book.libraryId) {
      crossLibraryBookSourceLib.set(crossMatch.book.id, crossMatch.book.libraryId);
    }
    if (!hydratedCrossLibraryBookIds.has(crossMatch.book.id)) {
      hydratedCrossLibraryBookIds.add(crossMatch.book.id);

      // Hydrate all tracks for this cross-library book so unmoved/deleted tracks
      // are properly reconciled by reconcileUnseenTracks at the end of the scan.
      const crossBookTracks = db
        .select()
        .from(tracks)
        .where(eq(tracks.bookId, crossMatch.book.id))
        .all();
      for (const t of crossBookTracks) {
        if (!existingTrackIds.has(t.id)) {
          existingTrackIds.add(t.id);
          existingTracks.push(t);
          addTrackToActivePrimaryCount(t);
        }
      }

      // Hydrate companion ebook rows so removed library ebooks are cleaned up.
      if (!existingEbooksByBookId.has(crossMatch.book.id)) {
        const crossEbooks = db
          .select()
          .from(bookEbooks)
          .where(eq(bookEbooks.bookId, crossMatch.book.id))
          .all();
        if (crossEbooks.length > 0) {
          existingEbooksByBookId.set(crossMatch.book.id, crossEbooks);
        }
      }

      if (!existingRelationsMap.has(crossMatch.book.id)) {
        const crossRel = loadBookRelationsMap(db, [crossMatch.book.id], {
          includeMediaStats: false,
        }).get(crossMatch.book.id);
        if (crossRel) {
          existingRelationsMap.set(crossMatch.book.id, crossRel);
        }
      }

      const hasProg =
        db
          .select({ bookId: progress.bookId })
          .from(progress)
          .where(
            and(
              eq(progress.bookId, crossMatch.book.id),
              or(eq(progress.isFinished, true), gt(progress.positionSec, 0))
            )
          )
          .limit(1)
          .get() ??
        db
          .select({ bookId: readingProgress.bookId })
          .from(readingProgress)
          .where(
            and(eq(readingProgress.bookId, crossMatch.book.id), gt(readingProgress.fraction, 0))
          )
          .limit(1)
          .get();
      if (hasProg) {
        booksWithProgress.add(crossMatch.book.id);
      }
    }
    return crossMatch.track;
  };

  const matchAndPrepareTracks: TrackMatcher['matchAndPrepareTracks'] = async ({
    group,
    bookIdx,
    probeLimiter,
    workerSignal,
    onTrackPrepared,
  }) => {
    return runWithConcurrency(
      group.files,
      config.SCAN_CONCURRENCY,
      async (file): Promise<PreparedTrack> => {
        if (workerSignal.aborted) {
          throw createAbortError('Library scan cancelled');
        }
        let result: PreparedTrack;
        const byPath = existingTracksByPath.get(pathKey(file.folderId, file.relPath));
        if (byPath) {
          // Step 1: exact (folderId, relative_path) match
          if (byPath.sizeBytes === file.sizeBytes && byPath.mtimeMs === file.mtimeMs) {
            result = {
              existingTrack: byPath,
              wasMoved: false,
              wasSkipped: true,
              file,
              fingerprint: byPath.fingerprint,
              probe: null,
            };
          } else {
            // File modified in place -> re-probe while keeping same track.id
            result = await probeLimiter.run(
              async () => {
                const [fingerprint, probe] = await Promise.all([
                  computeFileFingerprint(file.absPath, file.sizeBytes, workerSignal),
                  probeAudioFile(file.absPath, workerSignal),
                ]);
                return {
                  existingTrack: byPath,
                  wasMoved: false,
                  wasSkipped: false,
                  file,
                  fingerprint,
                  probe,
                };
              },
              workerSignal,
              bookIdx
            );
          }
        } else if (unmatchedByFingerprint.size === 0) {
          // Fast path: when no missing/unmatched tracks exist in this library (e.g. initial
          // library scan), overlap fingerprint and probe concurrently under a single limiter slot,
          // then check the preloaded cross-library fingerprint set in O(1) to preserve move recovery.
          result = await probeLimiter.run(
            async () => {
              const [fingerprint, probe] = await Promise.all([
                computeFileFingerprint(file.absPath, file.sizeBytes, workerSignal),
                probeAudioFile(file.absPath, workerSignal),
              ]);
              const movedMatch = claimCrossLibraryMovedTrack(fingerprint);
              if (movedMatch) {
                const needsProbe =
                  movedMatch.sizeBytes !== file.sizeBytes || movedMatch.durationSec <= 0;
                return {
                  existingTrack: movedMatch,
                  wasMoved: true,
                  wasSkipped: !needsProbe,
                  file,
                  fingerprint,
                  probe: needsProbe ? probe : null,
                };
              }
              return {
                existingTrack: null,
                wasMoved: false,
                wasSkipped: false,
                file,
                fingerprint,
                probe,
              };
            },
            workerSignal,
            bookIdx
          );
        } else {
          // Step 2: moved/renamed recovery via partial content fingerprint (same or other library)
          result = await probeLimiter.run(
            async () => {
              const fingerprint = await computeFileFingerprint(
                file.absPath,
                file.sizeBytes,
                workerSignal
              );
              if (workerSignal.aborted) {
                throw createAbortError('Library scan cancelled');
              }
              const candidates = unmatchedByFingerprint.get(fingerprint) ?? [];
              let movedMatch: Track | undefined = candidates.find(
                (c) => !claimedTrackIds.has(c.id)
              );

              if (movedMatch) {
                claimedTrackIds.add(movedMatch.id);
              } else {
                movedMatch = claimCrossLibraryMovedTrack(fingerprint);
              }

              if (movedMatch) {
                const needsProbe =
                  movedMatch.sizeBytes !== file.sizeBytes || movedMatch.durationSec <= 0;
                const probe = needsProbe ? await probeAudioFile(file.absPath, workerSignal) : null;
                return {
                  existingTrack: movedMatch,
                  wasMoved: true,
                  wasSkipped: !needsProbe,
                  file,
                  fingerprint,
                  probe,
                };
              }

              // Step 3: genuinely new file
              const probe = await probeAudioFile(file.absPath, workerSignal);
              return {
                existingTrack: null,
                wasMoved: false,
                wasSkipped: false,
                file,
                fingerprint,
                probe,
              };
            },
            workerSignal,
            bookIdx
          );
        }
        onTrackPrepared();
        return result;
      },
      workerSignal
    );
  };

  return {
    existingBooksByPath,
    existingBooksById,
    activePrimaryTrackCountByBookId,
    discoveredBookPaths,
    unmatchedEbooksBySha256,
    claimedBookIds,
    matchAndPrepareTracks,
  };
}
