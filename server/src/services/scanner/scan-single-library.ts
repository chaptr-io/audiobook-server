import type { Database } from 'bun:sqlite';
import { existsSync, rmSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, dirname, relative, resolve } from 'node:path';
import { and, asc, eq, gt, inArray, isNull, ne, or } from 'drizzle-orm';
import { queryInChunks } from '../../lib/sql-chunks';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import {
  type Book,
  bookEbooks,
  type BookEbookRow,
  bookmarks,
  books,
  collectionBooks,
  type Library,
  libraryFolders,
  listeningSessions,
  playbackPositionHistory,
  progress,
  readingProgress,
  scanRunItems,
  type Track,
  tracks,
  userBookRatings,
  userHardcoverBooks,
} from '../../db/schema';
import { createConcurrencyLimiter } from '../../lib/concurrency';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { computeFileFingerprint, generateId } from '../../lib/crypto';
import {
  computeFileSha256,
  pickPrimaryEpubFile,
  syncScannedBookEbooks,
} from '../../lib/ebook-files';
import { extractEbookMetadataFromFileAsync as extractEpubMetadataFromFileAsync } from '../../lib/ebook-metadata';
import { probeAudioFileFast as probeAudioFile } from '../../lib/fast-probe';
import { createAbortError, isAbortError, type ProbeResult } from '../../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshotFromProbe,
  isCachedFileMetadataFresh,
  parseCachedFileMetadataSnapshot,
  serializeCachedFileMetadataSnapshot,
} from '../../lib/file-metadata-sync';
import { extractEmbeddedCoverBytes } from '../../lib/image-info';
import { serializeStringListJson } from '../../lib/metadata-utils';
import { compareTracks, naturalCompare } from '../../lib/natural-sort';
import { resolveCoverPath } from '../../lib/path-safety';
import { isStandaloneBookFileRelativePath } from '../../lib/series-folder';
import { getScanUsePathFallback, getWriteSidecarCover } from '../../lib/app-settings';
import { type SerializedBookSummary, serializeBookSummary } from '../../lib/serializers';
import {
  readSidecarMetadataAsync,
  resolveSidecarMetadataPath,
  type SidecarMetadata,
} from '../../lib/sidecar';
import {
  type BookChapterSnapshot,
  type BookHistoryChange,
  chaptersSnapshotsEqual,
  getBookHistoryEnabled,
  recordBookDiff,
  recordBookHistory,
} from '../book-history';
import { getNonPrimaryVersionIds, syncPrimaryVersionForBook } from '../book-versions';
import type {
  EventBus,
  ScanActiveBookStage,
  ScanActiveBookState,
  ScanLibrarySummary,
  ScanProgressState,
  ScanRecentBookState,
} from '../events';
import { getBookRootDir, getTrackRootDir } from '../libraries';
import {
  restoreArchivedReadingProgressForBook,
  restoreArchivedUserDataForBook,
} from '../progress-archive';
import {
  type BookRelationsDTO,
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  loadCanonicalEntityCache,
  reconcileDeferredBookRelations,
  resolveCanonicalBookEntities,
  syncBookRelations,
} from '../relations';
import { refreshBookCover } from './cover-refresh';
import {
  getGroupEpubPaths,
  resolveBookMetadata,
  resolveEffectiveChaptersForBook,
} from './metadata-resolver';
import { reconcileUnseenTracks } from './reconcile-unseen-tracks';
import { upsertBookTracksAndChapters } from './track-chapter-upsert';
import {
  type ActiveScanEntry,
  ALL_LIBRARIES_LOCK,
  type BookScanCache,
  formatMetadataChangeReason,
  type LibraryScanCounts,
  type LibraryScanResult,
  parseBookScanCache,
  SCAN_BOOKS_BATCH_SIZE,
  SCAN_BOOKS_FLUSH_INTERVAL_MS,
  SCAN_PROGRESS_THROTTLE_MS,
  SCAN_RECENT_BOOKS_LIMIT,
  type ScanOptions,
} from './types';
import {
  type BookGroup,
  type DiscoveredFile,
  getMimeTypeForExt,
  groupFilesIntoBooks,
  type PreparedTrack,
  pathKey,
  runWithConcurrency,
  walkAudioFiles,
} from './walk-and-group';

export interface ScanSingleLibraryDeps {
  db: AppDatabase;
  sqlite: Database;
  config: AppConfig;
  events?: EventBus;
  activeScans: Map<string, ActiveScanEntry>;
  countActiveTracks: (bookId: string) => number;
  loadChapterSnapshot: (bookId: string) => BookChapterSnapshot[];
}

export async function runScanSingleLibrary(
  deps: ScanSingleLibraryDeps,
  runId: string,
  library: Library,
  options: ScanOptions,
  priorTotals: LibraryScanCounts,
  updateProgress: (patch: Partial<ScanProgressState>, emit?: boolean) => void,
  signal: AbortSignal
): Promise<LibraryScanResult> {
  const libraryStartMs = Date.now();
  let discoveryEndMs: number | null = null;
  let scanningEndMs: number | null = null;
  let folderPaths: string[] = [];
  let summaryDiscoveredDirs = 0;
  let summaryDiscoveredFiles = 0;
  let summaryTotalBooks = 0;
  let summaryProcessedBooks = 0;
  let booksAdded = 0;
  let booksUpdated = 0;
  let booksUnchanged = 0;
  let booksRestored = 0;
  let tracksScanned = 0;
  let tracksSkipped = 0;
  let tracksMoved = 0;
  let tracksMissing = 0;
  let coversRefreshed = 0;
  let chaptersUpdated = 0;
  let sidecarsRead = 0;
  const absorbedBookIds = new Set<string>();
  const movedFromLibraryIds = new Set<string>();
  const crossLibraryBookSourceLib = new Map<string, string>();

  let pendingBooks: SerializedBookSummary[] = [];
  let pendingCoverRefreshedIds: string[] = [];
  let pendingAddedDelta = 0;
  let pendingUpdatedDelta = 0;
  let lastBooksFlushAt = Date.now();

  const flushPendingBooks = () => {
    if (pendingBooks.length === 0) return;
    deps.events?.emitScanBooks({
      runId,
      libraryId: library.id,
      books: pendingBooks,
      coverRefreshedIds: pendingCoverRefreshedIds,
      booksAddedDelta: pendingAddedDelta,
      booksUpdatedDelta: pendingUpdatedDelta,
    });
    pendingBooks = [];
    pendingCoverRefreshedIds = [];
    pendingAddedDelta = 0;
    pendingUpdatedDelta = 0;
    lastBooksFlushAt = Date.now();
  };

  const buildLibrarySummary = (booksMissingCount: number): ScanLibrarySummary => {
    const nowMs = Date.now();
    const discoveryMs =
      discoveryEndMs !== null
        ? Math.max(0, discoveryEndMs - libraryStartMs)
        : Math.max(0, nowMs - libraryStartMs);
    const scanningMs =
      discoveryEndMs !== null ? Math.max(0, (scanningEndMs ?? nowMs) - discoveryEndMs) : 0;
    return {
      libraryId: library.id,
      libraryName: library.name,
      folderPaths,
      totalBooks: summaryTotalBooks,
      processedBooks: summaryProcessedBooks,
      booksAdded,
      booksUpdated,
      booksUnchanged,
      booksMissing: booksMissingCount,
      booksRestored,
      tracksScanned,
      tracksSkipped,
      tracksMoved,
      tracksMissing,
      coversRefreshed,
      chaptersUpdated,
      sidecarsRead,
      discoveredDirs: summaryDiscoveredDirs,
      discoveredFiles: summaryDiscoveredFiles,
      discoveryMs,
      scanningMs,
      durationMs: Math.max(0, nowMs - libraryStartMs),
    };
  };

  const finishCancelled = (): LibraryScanResult => {
    flushPendingBooks();
    if (absorbedBookIds.size > 0 || booksUpdated > 0) {
      const cleanupTx = deps.sqlite.transaction(() => {
        cleanupOrphanedEntities(deps.db);
      });
      cleanupTx();
    }
    return {
      ok: false,
      status: 'cancelled',
      counts: {
        booksAdded,
        booksUpdated,
        booksMissing: 0,
        tracksScanned,
        tracksSkipped,
        tracksMoved,
      },
      movedFromLibraryIds: Array.from(movedFromLibraryIds),
      summary: buildLibrarySummary(0),
    };
  };

  if (signal.aborted) {
    return finishCancelled();
  }

  const nowIso = new Date().toISOString();
  const folders = deps.db
    .select()
    .from(libraryFolders)
    .where(eq(libraryFolders.libraryId, library.id))
    .orderBy(asc(libraryFolders.createdAt))
    .all();
  folderPaths = folders.map((f) => f.fullPath);

  if (folders.length === 0) {
    return {
      ok: false,
      status: 'aborted',
      error: `Library "${library.name}" has no folders configured.`,
    };
  }

  // 1. Validate every configured folder in this library exists and is readable
  for (const folder of folders) {
    if (signal.aborted) {
      return finishCancelled();
    }
    try {
      const rootStat = statSync(folder.fullPath);
      if (!rootStat.isDirectory()) {
        return {
          ok: false,
          status: 'aborted',
          error: `Library folder is not a directory: ${folder.fullPath}`,
        };
      }
    } catch {
      return {
        ok: false,
        status: 'aborted',
        error: `Library folder is missing or unreadable: ${folder.fullPath}`,
      };
    }
  }

  try {
    const bookHistoryEnabled = getBookHistoryEnabled(deps.db);
    const usePathFallback = getScanUsePathFallback(deps.db, deps.config);
    const writeSidecarCover = getWriteSidecarCover(deps.db);
    const existingBooks = deps.db
      .select()
      .from(books)
      .where(and(eq(books.libraryId, library.id), isNull(books.trashedAt)))
      .all();
    const existingBookIds = existingBooks.map((b) => b.id);
    const existingTracks = queryInChunks(existingBookIds, (chunk) =>
      deps.db.select().from(tracks).where(inArray(tracks.bookId, chunk)).all()
    );
    const activeExistingBooks = existingBooks.filter((b) => b.missingAt === null);
    const booksWithProgress = new Set<string>([
      ...queryInChunks(existingBookIds, (chunk) =>
        deps.db
          .select({ bookId: progress.bookId })
          .from(progress)
          .where(
            and(
              inArray(progress.bookId, chunk),
              or(eq(progress.isFinished, true), gt(progress.positionSec, 0))
            )
          )
          .all()
          .map((r) => r.bookId)
      ),
      ...queryInChunks(existingBookIds, (chunk) =>
        deps.db
          .select({ bookId: readingProgress.bookId })
          .from(readingProgress)
          .where(and(inArray(readingProgress.bookId, chunk), gt(readingProgress.fraction, 0)))
          .all()
          .map((r) => r.bookId)
      ),
    ]);

    const existingEbooks = queryInChunks(existingBookIds, (chunk) =>
      deps.db.select().from(bookEbooks).where(inArray(bookEbooks.bookId, chunk)).all()
    );
    const existingEbooksByBookId = new Map<string, BookEbookRow[]>();
    for (const eb of existingEbooks) {
      const list = existingEbooksByBookId.get(eb.bookId);
      if (list) list.push(eb);
      else existingEbooksByBookId.set(eb.bookId, [eb]);
    }

    const allAudioFiles: DiscoveredFile[] = [];
    let totalDiscoveredEpubs = 0;
    const bookGroups: BookGroup[] = [];
    const dirMtimeByPathKey = new Map<string, number>();
    const skippedInaccessibleDirsByFolder = new Map<string, string[]>();

    let discoveredDirsBase = 0;
    let discoveredFilesBase = 0;
    let lastDiscoveryEmitAt = 0;

    for (const folder of folders) {
      if (signal.aborted) {
        return finishCancelled();
      }
      const activeInFolder = activeExistingBooks.filter((b) => b.folderId === folder.id);

      let folderDirsCount = 0;
      let folderFilesCount = 0;
      const {
        audioFiles,
        imagesByDir,
        cueFilesByDir,
        epubsByDir,
        metadataDirs,
        sidecarPathByLower,
        dirMtimeByRelPath,
        skippedInaccessibleDirs,
      } = await walkAudioFiles(
        folder.fullPath,
        folder.id,
        folder.fullPath,
        signal,
        deps.config.SCAN_WALK_CONCURRENCY,
        undefined,
        undefined,
        (info) => {
          folderDirsCount = info.dirsScanned;
          folderFilesCount = info.filesFound;
          const nowMs = Date.now();
          if (nowMs - lastDiscoveryEmitAt >= SCAN_PROGRESS_THROTTLE_MS) {
            lastDiscoveryEmitAt = nowMs;
            updateProgress({
              libraryId: library.id,
              libraryName: library.name,
              phase: 'discovering',
              discoveredDirs: discoveredDirsBase + info.dirsScanned,
              discoveredFiles: discoveredFilesBase + info.filesFound,
              currentDir: info.currentDir,
            });
          }
        }
      );
      discoveredDirsBase += folderDirsCount;
      discoveredFilesBase += Math.max(folderFilesCount, audioFiles.length);
      if (skippedInaccessibleDirs.length > 0) {
        skippedInaccessibleDirsByFolder.set(folder.id, skippedInaccessibleDirs);
      }
      if (signal.aborted) {
        return finishCancelled();
      }

      for (const [relDir, mtimeMs] of dirMtimeByRelPath) {
        dirMtimeByPathKey.set(pathKey(folder.id, relDir), mtimeMs);
      }

      let folderEpubCount = 0;
      for (const list of epubsByDir.values()) {
        folderEpubCount += list.length;
      }
      totalDiscoveredEpubs += folderEpubCount;

      // 2a. Per-folder empty-mount guardrail
      if (
        audioFiles.length === 0 &&
        folderEpubCount === 0 &&
        activeInFolder.length > 0 &&
        !options.force
      ) {
        return {
          ok: false,
          status: 'aborted',
          error:
            `Library directory "${folder.fullPath}" appears empty while ${activeInFolder.length} active book(s) exist in database. ` +
            'Aborting to prevent accidental data loss (pass force=true to override).',
        };
      }

      allAudioFiles.push(...audioFiles);
      bookGroups.push(
        ...groupFilesIntoBooks(
          audioFiles,
          folder.id,
          folder.fullPath,
          imagesByDir,
          metadataDirs,
          sidecarPathByLower,
          cueFilesByDir,
          epubsByDir
        )
      );
    }

    if (signal.aborted) {
      return finishCancelled();
    }

    // 2b. Whole-library empty-mount guardrail
    if (
      allAudioFiles.length === 0 &&
      totalDiscoveredEpubs === 0 &&
      activeExistingBooks.length > 0 &&
      !options.force
    ) {
      return {
        ok: false,
        status: 'aborted',
        error:
          `Library "${library.name}" appears empty while ${activeExistingBooks.length} active book(s) exist in database. ` +
          'Aborting to prevent accidental data loss (pass force=true to override).',
      };
    }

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

    const isUnderSkippedInaccessibleDir = (folderId: string | null, relPath: string): boolean => {
      if (!folderId) return false;
      const prefixes = skippedInaccessibleDirsByFolder.get(folderId);
      if (!prefixes || prefixes.length === 0) return false;
      const normRel = relPath.replace(/\/+$/, '');
      return prefixes.some((prefix) => normRel === prefix || normRel.startsWith(`${prefix}/`));
    };

    const discoveredPathSet = new Set(allAudioFiles.map((f) => pathKey(f.folderId, f.relPath)));

    // Candidate pool for moved/renamed track recovery: existing primary tracks NOT present at their old path.
    // Never include alternate or recycled version tracks (they live in .versions/ or .recycle-bin/).
    const nonPrimaryVersionIds = getNonPrimaryVersionIds(deps.db);
    const activePrimaryTrackCountByBookId = new Map<string, number>();
    const addTrackToActivePrimaryCount = (t: Track) => {
      if (t.missingAt !== null) return;
      if (t.versionId && nonPrimaryVersionIds.has(t.versionId)) return;
      if (isUnderSkippedInaccessibleDir(t.folderId, t.relativePath)) return;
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
      deps.db
        .selectDistinct({ fingerprint: tracks.fingerprint })
        .from(tracks)
        .innerJoin(books, eq(tracks.bookId, books.id))
        .where(and(ne(books.libraryId, library.id), isNull(books.trashedAt)))
        .all()
        .map((row) => row.fingerprint)
    );

    const findCrossLibraryMovedTrack = (
      fingerprint: string
    ): { track: Track; book: Book } | null => {
      if (!otherLibraryFingerprints.has(fingerprint)) return null;
      const rows = deps.db
        .select({ track: tracks, book: books })
        .from(tracks)
        .innerJoin(books, eq(tracks.bookId, books.id))
        .where(
          and(
            eq(tracks.fingerprint, fingerprint),
            ne(books.libraryId, library.id),
            isNull(books.trashedAt)
          )
        )
        .all();

      for (const row of rows) {
        if (claimedTrackIds.has(row.track.id)) continue;
        const sourceLibId = row.book.libraryId;
        if (
          sourceLibId &&
          !deps.activeScans.has(ALL_LIBRARIES_LOCK) &&
          deps.activeScans.has(sourceLibId)
        ) {
          continue;
        }
        const trackGoneFromSource =
          row.track.missingAt !== null ||
          (() => {
            const oldRootDir = getTrackRootDir(deps.db, deps.config, row.track);
            const oldAbsPath = resolve(oldRootDir, row.track.relativePath);
            return existsSync(oldRootDir) && !existsSync(oldAbsPath);
          })();
        if (!trackGoneFromSource) continue;

        // Avoid stealing a book across libraries when other tracks or a library ebook
        // still exist on disk in the source library (prevents cross-library scan ping-pong).
        const siblingTracks = deps.db
          .select()
          .from(tracks)
          .where(and(eq(tracks.bookId, row.book.id), ne(tracks.id, row.track.id)))
          .all();
        const hasRemainingSourceTrack = siblingTracks.some((st) => {
          if (st.missingAt !== null) return false;
          const root = getTrackRootDir(deps.db, deps.config, st);
          return existsSync(root) && existsSync(resolve(root, st.relativePath));
        });
        if (hasRemainingSourceTrack) continue;

        const sourceEbooks = deps.db
          .select()
          .from(bookEbooks)
          .where(eq(bookEbooks.bookId, row.book.id))
          .all();
        const hasRemainingSourceEbook = sourceEbooks.some((eb) => {
          if (eb.storageKind !== 'library') return false;
          const ebookRoot = getBookRootDir(deps.db, deps.config, row.book);
          return existsSync(ebookRoot) && existsSync(resolve(ebookRoot, eb.relativePath));
        });
        if (hasRemainingSourceEbook) continue;

        return { track: row.track, book: row.book };
      }
      return null;
    };

    const hydratedCrossLibraryBookIds = new Set<string>();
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
        const crossBookTracks = deps.db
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
          const crossEbooks = deps.db
            .select()
            .from(bookEbooks)
            .where(eq(bookEbooks.bookId, crossMatch.book.id))
            .all();
          if (crossEbooks.length > 0) {
            existingEbooksByBookId.set(crossMatch.book.id, crossEbooks);
          }
        }

        if (!existingRelationsMap.has(crossMatch.book.id)) {
          const crossRel = loadBookRelationsMap(deps.db, [crossMatch.book.id], {
            includeMediaStats: false,
          }).get(crossMatch.book.id);
          if (crossRel) {
            existingRelationsMap.set(crossMatch.book.id, crossRel);
          }
        }

        const hasProg =
          deps.db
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
          deps.db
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

    const seenBookIds = new Set<string>();
    const seenTrackIds = new Set<string>();
    const claimedTrackIds = new Set<string>();
    const existingRelationsMap =
      existingBookIds.length > 0
        ? loadBookRelationsMap(deps.db, existingBookIds, { includeMediaStats: false })
        : new Map<string, BookRelationsDTO>();
    const canonicalEntityCache = loadCanonicalEntityCache(deps.db);
    const deferredReconcileAuthorIds = new Set<string>();
    const deferredReconcileSeriesIds = new Set<string>();
    const deferredReconcileBookIds = new Set<string>();

    const totalBooks = bookGroups.length;
    const totalTracks = allAudioFiles.length;
    summaryTotalBooks = totalBooks;
    summaryDiscoveredDirs = discoveredDirsBase;
    summaryDiscoveredFiles = totalTracks;
    discoveryEndMs = Date.now();
    const bookWorkerCount = Math.min(deps.config.SCAN_CONCURRENCY, Math.max(1, bookGroups.length));
    const scanningStartedAt = new Date().toISOString();
    updateProgress({
      libraryId: library.id,
      libraryName: library.name,
      phase: 'scanning',
      processedBooks: 0,
      totalBooks,
      booksAdded: priorTotals.booksAdded,
      booksUpdated: priorTotals.booksUpdated,
      booksMissing: priorTotals.booksMissing,
      tracksScanned: priorTotals.tracksScanned,
      tracksSkipped: priorTotals.tracksSkipped,
      tracksMoved: priorTotals.tracksMoved,
      totalTracks,
      discoveredDirs: discoveredDirsBase,
      discoveredFiles: totalTracks,
      currentDir: null,
      concurrency: bookWorkerCount,
      activeBooks: [],
      recentBooks: [],
      currentBookTitle: null,
      percent: totalBooks === 0 ? 95 : 0,
      scanningStartedAt,
    });

    let lastProgressEmitAt = Date.now();
    let progressEmitTimer: ReturnType<typeof setTimeout> | null = null;
    let processedBooks = 0;
    let lastBookTitle: string | null = null;
    const inFlightBookFractions = new Map<number, number>();
    const activeBooksMap = new Map<number, ScanActiveBookState>();
    const recentBooks: ScanRecentBookState[] = [];
    const claimedBookIds = new Set<string>();
    const probeLimiter = createConcurrencyLimiter(deps.config.SCAN_CONCURRENCY);

    const workerAbort = new AbortController();
    const onOuterAbort = () => workerAbort.abort();
    signal.addEventListener('abort', onOuterAbort, { once: true });
    if (signal.aborted) workerAbort.abort();
    const workerSignal = workerAbort.signal;

    const clearProgressEmitTimer = () => {
      if (progressEmitTimer !== null) {
        clearTimeout(progressEmitTimer);
        progressEmitTimer = null;
      }
    };

    const computeScanPercent = (): number => {
      if (totalBooks <= 0) return 95;
      let inFlightSum = 0;
      for (const frac of inFlightBookFractions.values()) {
        inFlightSum += frac;
      }
      const effectiveBooks = Math.min(totalBooks, processedBooks + inFlightSum);
      return Math.min(95, Math.round((effectiveBooks / totalBooks) * 95 * 10) / 10);
    };

    const buildProgressPatch = (): Partial<ScanProgressState> => ({
      processedBooks,
      totalBooks,
      booksAdded: priorTotals.booksAdded + booksAdded,
      booksUpdated: priorTotals.booksUpdated + booksUpdated,
      tracksScanned: priorTotals.tracksScanned + tracksScanned,
      tracksSkipped: priorTotals.tracksSkipped + tracksSkipped,
      tracksMoved: priorTotals.tracksMoved + tracksMoved,
      totalTracks,
      concurrency: bookWorkerCount,
      activeBooks: Array.from(activeBooksMap.values()),
      recentBooks: recentBooks.slice(),
      currentBookTitle: lastBookTitle,
      percent: computeScanPercent(),
    });

    const emitScanProgressUpdate = (forceImmediate: boolean) => {
      const nowMs = Date.now();
      const elapsed = nowMs - lastProgressEmitAt;
      const shouldEmitNow = forceImmediate || elapsed >= SCAN_PROGRESS_THROTTLE_MS;
      updateProgress(buildProgressPatch(), shouldEmitNow);
      if (shouldEmitNow) {
        clearProgressEmitTimer();
        lastProgressEmitAt = nowMs;
      } else if (progressEmitTimer === null) {
        const delayMs = Math.max(10, SCAN_PROGRESS_THROTTLE_MS - elapsed);
        progressEmitTimer = setTimeout(() => {
          progressEmitTimer = null;
          if (workerSignal.aborted) return;
          lastProgressEmitAt = Date.now();
          updateProgress(buildProgressPatch(), true);
        }, delayMs);
      }
    };

    const processBookGroup = async (group: BookGroup, bookIdx: number): Promise<void> => {
      if (workerSignal.aborted) return;

      const bookStartMs = Date.now();
      const activeBookEntry: ScanActiveBookState = {
        path: group.bookRelPath || basename(group.folderFullPath),
        stage: 'probing',
        completedTracks: 0,
        totalTracks: group.files.length,
        startedAt: new Date(bookStartMs).toISOString(),
      };
      activeBooksMap.set(bookIdx, activeBookEntry);
      const setBookStage = (stage: ScanActiveBookStage) => {
        activeBookEntry.stage = stage;
        emitScanProgressUpdate(false);
      };
      emitScanProgressUpdate(false);

      let completedTracksInBook = 0;
      const totalTracksInBook = Math.max(1, group.files.length);
      const recordTrackPrepared = () => {
        completedTracksInBook++;
        activeBookEntry.completedTracks = completedTracksInBook;
        if (totalTracksInBook > 1) {
          inFlightBookFractions.set(
            bookIdx,
            Math.min(0.95, (completedTracksInBook / totalTracksInBook) * 0.95)
          );
          emitScanProgressUpdate(false);
        }
      };

      // Stage 1: Prepare each track in this book group using the shared SMB/probe concurrency budget
      const preparedTracks = await runWithConcurrency(
        group.files,
        deps.config.SCAN_CONCURRENCY,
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
                  const probe = needsProbe
                    ? await probeAudioFile(file.absPath, workerSignal)
                    : null;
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
          recordTrackPrepared();
          return result;
        },
        workerSignal
      );

      if (workerSignal.aborted) return;

      // Stage 2 (synchronous): Determine & reserve target book record (preserving book.id on renames/moves)
      let targetBook = existingBooksByPath.get(pathKey(group.folderId, group.bookRelPath)) ?? null;
      let bookWasRenamed = false;

      const orderedPreps = [...preparedTracks].sort((a, b) =>
        naturalCompare(a.file.relPath, b.file.relPath)
      );
      const candidateBooks: Book[] = [];
      const seenCandidateIds = new Set<string>();
      for (const prep of orderedPreps) {
        const cid = prep.existingTrack?.bookId;
        if (!cid || seenCandidateIds.has(cid)) continue;
        seenCandidateIds.add(cid);
        const candidate = existingBooksById.get(cid);
        if (
          candidate &&
          !seenBookIds.has(candidate.id) &&
          !claimedBookIds.has(candidate.id) &&
          !absorbedBookIds.has(candidate.id) &&
          !discoveredBookPaths.has(pathKey(candidate.folderId, candidate.relativePath))
        ) {
          candidateBooks.push(candidate);
        }
      }

      if (!targetBook && candidateBooks.length > 0) {
        // Prefer preserving a book that already has listening/reading progress
        const withProg = candidateBooks.find((c) => booksWithProgress.has(c.id));
        targetBook = withProg ?? candidateBooks[0]!;
        bookWasRenamed = true;
      }

      // Ebook-only move/rename recovery via book_ebooks.sha256
      const groupEpubs = getGroupEpubPaths(group);
      const primaryEpubPath = pickPrimaryEpubFile(
        groupEpubs,
        targetBook?.title ?? '',
        basename(group.bookRelPath)
      );
      if (
        !targetBook &&
        group.files.length === 0 &&
        primaryEpubPath &&
        unmatchedEbooksBySha256.size > 0
      ) {
        try {
          const epubSha = await computeFileSha256(primaryEpubPath);
          const shaCandidates = (unmatchedEbooksBySha256.get(epubSha) ?? []).filter(
            (c) =>
              !seenBookIds.has(c.id) &&
              !claimedBookIds.has(c.id) &&
              !absorbedBookIds.has(c.id) &&
              !discoveredBookPaths.has(pathKey(c.folderId, c.relativePath))
          );
          if (shaCandidates.length > 0) {
            targetBook =
              shaCandidates.find((c) => booksWithProgress.has(c.id)) ?? shaCandidates[0]!;
            bookWasRenamed = true;
          }
        } catch {
          // ignore sha256 failure on unreadable epub
        }
      }

      if (targetBook) {
        claimedBookIds.add(targetBook.id);
      }

      const isNewBook = targetBook === null;
      const bookId = targetBook?.id ?? generateId();

      const groupIsFolderBook = !isStandaloneBookFileRelativePath(group.bookRelPath);
      const targetWasFileBook =
        targetBook !== null && isStandaloneBookFileRelativePath(targetBook.relativePath);
      const mergedIntoFolderBook = targetWasFileBook && groupIsFolderBook;
      const mergedStandaloneCandidates = groupIsFolderBook
        ? candidateBooks.filter(
            (c) =>
              c.id !== bookId &&
              isStandaloneBookFileRelativePath(c.relativePath) &&
              !booksWithProgress.has(c.id)
          )
        : [];
      // Synchronously reserve absorbed standalone candidates before Stage 3 async I/O so
      // concurrent workers cannot claim them as targetBook while we are about to delete them.
      for (const candidate of mergedStandaloneCandidates) {
        claimedBookIds.add(candidate.id);
      }

      // Build sortable track data
      const trackPayloads = preparedTracks.map((prep) => {
        const existing = prep.existingTrack;
        const probe = prep.probe;
        return {
          prep,
          id: existing?.id ?? generateId(),
          relativePath: prep.file.relPath,
          filename: prep.file.filename,
          title: probe
            ? (probe.title ?? basename(prep.file.filename, prep.file.ext))
            : (existing?.title ?? basename(prep.file.filename, prep.file.ext)),
          discNumber: probe ? probe.discNumber : (existing?.discNumber ?? null),
          trackNumber: probe ? probe.trackNumber : (existing?.trackNumber ?? null),
          durationSec: probe ? probe.durationSec : (existing?.durationSec ?? 0),
          sizeBytes: prep.file.sizeBytes,
          mtimeMs: prep.file.mtimeMs,
          fingerprint: prep.fingerprint,
          mimeType: getMimeTypeForExt(prep.file.ext),
          codec: probe ? probe.codec : (existing?.codec ?? null),
          bitrate: probe ? probe.bitrate : (existing?.bitrate ?? null),
          sampleRate: probe ? (probe.sampleRate ?? null) : (existing?.sampleRate ?? null),
          channels: probe ? (probe.channels ?? null) : (existing?.channels ?? null),
        };
      });

      trackPayloads.sort(compareTracks);

      let anyProbed = preparedTracks.some((p) => p.probe !== null);

      // When previously split standalone .m4b file(s) merge into a folder-based book,
      // probe the first track if none were probed so folder-level metadata/series re-infers cleanly.
      if (mergedIntoFolderBook && !anyProbed && trackPayloads.length > 0) {
        const firstTrack = trackPayloads[0]!;
        const probed = await probeLimiter.run(
          () => probeAudioFile(firstTrack.prep.file.absPath, workerSignal),
          workerSignal,
          bookIdx
        );
        firstTrack.prep.probe = probed;
        firstTrack.prep.wasSkipped = false;
        firstTrack.title = probed.title ?? basename(firstTrack.filename, firstTrack.prep.file.ext);
        firstTrack.discNumber = probed.discNumber;
        firstTrack.trackNumber = probed.trackNumber;
        firstTrack.durationSec = probed.durationSec;
        firstTrack.codec = probed.codec;
        firstTrack.bitrate = probed.bitrate;
        firstTrack.sampleRate = probed.sampleRate ?? null;
        firstTrack.channels = probed.channels ?? null;
        anyProbed = true;
      }

      if (workerSignal.aborted) return;

      const totalDurationSec = trackPayloads.reduce((sum, t) => sum + t.durationSec, 0);

      const sidecarPath = resolveSidecarMetadataPath(group.folderFullPath, group.bookRelPath);
      const actualSidecarPath = (() => {
        if (!sidecarPath) return null;
        if (group.sidecarPathByLower) {
          return group.sidecarPathByLower.get(resolve(sidecarPath).toLowerCase()) ?? null;
        }
        return sidecarPath;
      })();

      const prevScanCache = parseBookScanCache(targetBook?.scanCacheJson);
      let currentSidecarMtimeMs: number | null = null;
      let sidecarSkippedUnchanged = false;
      const canSkipSidecarRead =
        !isNewBook &&
        !anyProbed &&
        !mergedIntoFolderBook &&
        Boolean(targetBook) &&
        !targetBook?.missingAt &&
        Boolean(prevScanCache);

      const sidecarPromise: Promise<SidecarMetadata | null> = (async () => {
        if (!actualSidecarPath) return null;
        try {
          const st = await stat(actualSidecarPath);
          currentSidecarMtimeMs = Math.trunc(st.mtimeMs);
          if (
            canSkipSidecarRead &&
            prevScanCache?.sidecarPath === actualSidecarPath &&
            prevScanCache?.sidecarMtimeMs === currentSidecarMtimeMs
          ) {
            sidecarSkippedUnchanged = true;
            return null;
          }
        } catch {
          // Fall through to readSidecarMetadataAsync (handles missing/unreadable)
        }
        return readSidecarMetadataAsync(actualSidecarPath);
      })();

      const resolvedPreloadedSidecar = await sidecarPromise;

      setBookStage('chapters');
      const { chaptersToWriteByTrackId, chaptersChangedFromCue, chaptersChangedFromSidecar } =
        await resolveEffectiveChaptersForBook({
          db: deps.db,
          group,
          trackPayloads,
          probeTrack: (absPath) =>
            probeLimiter.run(() => probeAudioFile(absPath, workerSignal), workerSignal, bookIdx),
          preloadedSidecar: {
            skippedUnchanged: sidecarSkippedUnchanged,
            sidecar: resolvedPreloadedSidecar,
          },
        });

      if (workerSignal.aborted) return;

      // Stage 3: Cover art extraction/caching + optional sidecar read (concurrently, skipping absent sidecars)
      let coverPath = targetBook?.coverPath ?? null;
      let coverMime = targetBook?.coverMime ?? null;
      let coverHash = targetBook?.coverHash ?? null;
      let coverPaletteJson = targetBook?.coverPaletteJson ?? null;
      let coverRefreshed = false;

      const cleanupNewCoverIfAborted = () => {
        if (isNewBook && coverRefreshed && coverPath) {
          const coverAbs = resolveCoverPath(deps.config.coversDir, coverPath);
          if (coverAbs) {
            try {
              rmSync(coverAbs, { force: true });
            } catch {
              // ignore cleanup failure
            }
          }
          invalidateCoverThumbnail(deps.config.coversDir, bookId);
        }
      };

      const primaryTrackPayload = trackPayloads[0] ?? null;
      let sharedPrimaryEmbeddedCoverPromise: Promise<Uint8Array | null> | null = null;
      const getPrimaryEmbeddedCoverBytes = (): Promise<Uint8Array | null> => {
        if (!primaryTrackPayload?.prep.probe?.hasEmbeddedCover) {
          return Promise.resolve(null);
        }
        if (!sharedPrimaryEmbeddedCoverPromise) {
          sharedPrimaryEmbeddedCoverPromise = probeLimiter
            .run(
              () => extractEmbeddedCoverBytes(primaryTrackPayload.prep.file.absPath, workerSignal),
              workerSignal,
              bookIdx
            )
            .catch((err) => {
              if (isAbortError(err) || workerSignal.aborted) throw err;
              return null;
            });
        }
        return sharedPrimaryEmbeddedCoverPromise;
      };

      // Check if any library ebook on this book changed, was added, or was removed on disk
      const existingEbookRows = targetBook ? (existingEbooksByBookId.get(targetBook.id) ?? []) : [];
      const existingLibraryEbooks = existingEbookRows.filter((eb) => eb.storageKind === 'library');
      let epubChanged = false;
      if (groupEpubs.length !== existingLibraryEbooks.length) {
        epubChanged = true;
      } else if (groupEpubs.length > 0) {
        const existingByRel = new Map(
          existingLibraryEbooks.map((eb) => [eb.relativePath.replace(/\\/g, '/'), eb])
        );
        for (const epubAbs of groupEpubs) {
          try {
            const epubSt = statSync(epubAbs);
            const rel = relative(group.folderFullPath, epubAbs).replace(/\\/g, '/');
            const match = existingByRel.get(rel);
            if (
              !match ||
              match.sizeBytes !== epubSt.size ||
              match.mtimeMs !== Math.trunc(epubSt.mtimeMs)
            ) {
              epubChanged = true;
              break;
            }
          } catch {
            // ignore stat error
          }
        }
      }

      const epubMeta =
        trackPayloads.length === 0 &&
        primaryEpubPath &&
        (isNewBook || options.force || epubChanged || !coverPath)
          ? await extractEpubMetadataFromFileAsync(primaryEpubPath, {
              includeCover: !coverPath || Boolean(options.force) || epubChanged,
            })
          : null;

      const coverTask = async (): Promise<void> => {
        const embeddedCoverTrackAbsPath =
          trackPayloads.find((t) => t.prep.probe?.hasEmbeddedCover)?.prep.file.absPath ?? null;
        const embeddedCoverEpubAbsPath = epubMeta?.cover ? primaryEpubPath : null;
        const result = await refreshBookCover({
          coversDir: deps.config.coversDir,
          bookId,
          group,
          existingCover: {
            coverPath,
            coverMime,
            coverHash,
            coverPaletteJson,
          },
          embeddedCoverTrackAbsPath,
          embeddedCoverEpubAbsPath,
          anyProbed: anyProbed || (trackPayloads.length === 0 && epubChanged),
          mergedIntoFolderBook,
          getPreExtractedBytes: (coverSource) => {
            if (embeddedCoverEpubAbsPath && coverSource === embeddedCoverEpubAbsPath) {
              return Promise.resolve(epubMeta?.cover?.bytes ?? null);
            }
            return primaryTrackPayload && coverSource === primaryTrackPayload.prep.file.absPath
              ? getPrimaryEmbeddedCoverBytes()
              : Promise.resolve(null);
          },
          runExtract: (fn) => probeLimiter.run(fn, workerSignal, bookIdx),
          signal: workerSignal,
          abortMessage: 'Library scan cancelled',
          writeSidecarCover,
          onSidecarWritten: (writtenSidecar) => {
            if (!group.isSingleFile) {
              try {
                dirMtimeByPathKey.set(
                  pathKey(group.folderId, group.bookRelPath),
                  Math.trunc(statSync(dirname(writtenSidecar)).mtimeMs)
                );
              } catch {
                // ignore stat error
              }
            }
          },
        });
        coverPath = result.coverPath;
        coverMime = result.coverMime;
        coverHash = result.coverHash;
        coverPaletteJson = result.coverPaletteJson;
        coverRefreshed = result.coverRefreshed;
      };

      const primaryTrackFileMetaTask = async (): Promise<string | null> => {
        if (!primaryTrackPayload) return null;
        if (primaryTrackPayload.prep.probe) {
          const embeddedCoverBytes = await getPrimaryEmbeddedCoverBytes();
          const snapshot = buildCachedFileMetadataSnapshotFromProbe({
            probed: primaryTrackPayload.prep.probe,
            embeddedCoverBytes,
            track: {
              id: primaryTrackPayload.id,
              sizeBytes: primaryTrackPayload.sizeBytes,
              mtimeMs: primaryTrackPayload.mtimeMs,
            },
            isSingleFile: group.isSingleFile,
          });
          return serializeCachedFileMetadataSnapshot(snapshot);
        }
        const existingCached = parseCachedFileMetadataSnapshot(targetBook?.fileMetadataJson);
        if (
          isCachedFileMetadataFresh(existingCached, {
            id: primaryTrackPayload.id,
            sizeBytes: primaryTrackPayload.sizeBytes,
            mtimeMs: primaryTrackPayload.mtimeMs,
          })
        ) {
          return targetBook?.fileMetadataJson ?? null;
        }
        return null;
      };

      setBookStage('cover');
      const [, sidecar, fileMetadataJson] = await Promise.all([
        coverTask(),
        sidecarPromise,
        primaryTrackFileMetaTask(),
      ]);

      if (workerSignal.aborted) {
        cleanupNewCoverIfAborted();
        return;
      }

      // Stage 4 (synchronous): Metadata resolution, canonicalization, atomic SQLite TX & progress emit
      setBookStage('saving');
      const probesInOrder = trackPayloads
        .map((t) => t.prep.probe)
        .filter((p): p is ProbeResult => p !== null);

      const existingRel = targetBook ? existingRelationsMap.get(targetBook.id) : undefined;

      const resolvedMeta = resolveBookMetadata({
        group,
        probes: probesInOrder,
        epubMeta,
        sidecar,
        targetBook,
        existingRel,
        isNewBook,
        usePathFallback,
      });
      const canonicalEntities = resolveCanonicalBookEntities(
        deps.db,
        {
          authors: resolvedMeta.finalAuthors,
          narrators: resolvedMeta.finalNarrators,
          series: resolvedMeta.finalSeriesList,
        },
        canonicalEntityCache
      );
      const {
        finalTitle,
        finalSubtitle,
        finalPublisher,
        finalDescription,
        finalPublishedYear,
        finalPublishedDate,
        finalGenresJson,
        finalTagsJson,
        finalLanguage,
        finalAsin,
        finalIsbn,
        finalExplicit,
        finalAbridged,
        finalDramatized,
        finalMatchedSource,
        finalMatchedSourceUrl,
        finalMatchedMethod,
        finalMatchedAt,
        finalAudioTranscript,
        finalRating,
        finalRatingCount,
        finalRatingSource,
        finalRatingCheckedAt,
        finalLoudnessI,
        finalLoudnessTp,
        finalLoudnessLra,
        finalLoudnessAnalyzedAt,
      } = resolvedMeta;
      const finalAuthors = canonicalEntities.authors;
      const finalAuthor = canonicalEntities.authorSummary;
      const finalNarrators = canonicalEntities.narrators;
      const finalNarrator = canonicalEntities.narratorSummary;
      const finalSeriesList = canonicalEntities.series;
      const finalSeries = canonicalEntities.seriesSummary;
      const finalSeriesIndex = canonicalEntities.seriesIndexSummary;

      const existingSeriesSig = (existingRel?.seriesList ?? [])
        .map((s) => `${s.name.toLowerCase()}#${s.sequence ?? ''}`)
        .join('|');
      const nextSeriesSig = finalSeriesList
        .map((s) => `${s.name.toLowerCase()}#${s.sequence ?? ''}`)
        .join('|');

      const relationsMissing =
        !isNewBook &&
        ((finalAuthors.length > 0 && (existingRel?.authors.length ?? 0) === 0) ||
          (finalNarrators.length > 0 && (existingRel?.narrators.length ?? 0) === 0) ||
          (finalSeriesList.length > 0 && (existingRel?.seriesList.length ?? 0) === 0));

      const changedMetadataFields: string[] = [];
      if (!isNewBook && targetBook !== null) {
        if (finalTitle !== targetBook.title) changedMetadataFields.push('title');
        if (finalSubtitle !== targetBook.subtitle) changedMetadataFields.push('subtitle');
        if (finalAuthor !== targetBook.author) changedMetadataFields.push('author');
        if (finalNarrator !== targetBook.narrator) changedMetadataFields.push('narrator');
        if (
          finalSeries !== targetBook.series ||
          finalSeriesIndex !== targetBook.seriesIndex ||
          existingSeriesSig !== nextSeriesSig
        ) {
          changedMetadataFields.push('series');
        }
        if (finalPublisher !== targetBook.publisher) changedMetadataFields.push('publisher');
        if (finalDescription !== targetBook.description) {
          changedMetadataFields.push('description');
        }
        if (
          finalPublishedYear !== targetBook.publishedYear ||
          finalPublishedDate !== targetBook.publishedDate
        ) {
          changedMetadataFields.push('published date');
        }
        if (finalGenresJson !== targetBook.genresJson) changedMetadataFields.push('genres');
        if (finalTagsJson !== targetBook.tagsJson) changedMetadataFields.push('tags');
        if (finalLanguage !== targetBook.language) changedMetadataFields.push('language');
        if (finalAsin !== targetBook.asin) changedMetadataFields.push('ASIN');
        if (finalIsbn !== targetBook.isbn) changedMetadataFields.push('ISBN');
        if (finalExplicit !== targetBook.explicit) changedMetadataFields.push('explicit');
        if (finalAbridged !== targetBook.abridged) changedMetadataFields.push('abridged');
        if (finalDramatized !== targetBook.dramatized) changedMetadataFields.push('dramatized');
        if (
          finalMatchedSource !== targetBook.matchedSource ||
          finalMatchedSourceUrl !== targetBook.matchedSourceUrl ||
          finalMatchedMethod !== targetBook.matchedMethod ||
          finalMatchedAt !== targetBook.matchedAt
        ) {
          changedMetadataFields.push('match status');
        }
        if (finalAudioTranscript !== targetBook.audioTranscript) {
          changedMetadataFields.push('audio transcript');
        }
        if (
          finalRating !== targetBook.rating ||
          finalRatingCount !== targetBook.ratingCount ||
          finalRatingSource !== targetBook.ratingSource
        ) {
          changedMetadataFields.push('rating');
        }
        if (
          finalLoudnessI !== targetBook.loudnessI ||
          finalLoudnessTp !== targetBook.loudnessTp ||
          finalLoudnessLra !== targetBook.loudnessLra ||
          finalLoudnessAnalyzedAt !== targetBook.loudnessAnalyzedAt
        ) {
          changedMetadataFields.push('loudness');
        }
      }

      const metadataChanged = changedMetadataFields.length > 0;
      const anyTrackMoved = preparedTracks.some((p) => p.wasMoved);
      const wasRestored = !isNewBook && targetBook !== null && targetBook.missingAt !== null;
      const sourceLibraryId = crossLibraryBookSourceLib.get(bookId) ?? null;
      const movedFromOtherLibrary =
        !isNewBook &&
        targetBook !== null &&
        sourceLibraryId !== null &&
        sourceLibraryId !== library.id;

      const previousActiveTrackCount =
        !isNewBook && targetBook !== null ? (activePrimaryTrackCountByBookId.get(bookId) ?? 0) : 0;
      const removedTracksCount =
        !isNewBook && targetBook !== null
          ? Math.max(0, previousActiveTrackCount - trackPayloads.length)
          : 0;
      const tracksRemoved = removedTracksCount > 0;
      const durationChanged =
        !isNewBook &&
        targetBook !== null &&
        Math.abs(totalDurationSec - (targetBook.durationSec ?? 0)) > 0.01;

      const anyChanged =
        isNewBook ||
        bookWasRenamed ||
        movedFromOtherLibrary ||
        anyProbed ||
        tracksRemoved ||
        durationChanged ||
        coverRefreshed ||
        metadataChanged ||
        anyTrackMoved ||
        wasRestored ||
        chaptersChangedFromCue ||
        chaptersChangedFromSidecar ||
        epubChanged;

      const updateReasons: string[] = [];
      let metadataReason: string | null = null;
      if (!isNewBook && anyChanged) {
        if (epubChanged) {
          updateReasons.push('EPUB updated');
        }
        if (wasRestored) {
          updateReasons.push('Restored');
        }
        if (movedFromOtherLibrary) {
          updateReasons.push('Moved from another library');
        } else if (mergedIntoFolderBook) {
          updateReasons.push('Merged into folder');
        } else if (bookWasRenamed) {
          updateReasons.push(groupIsFolderBook ? 'Folder renamed/moved' : 'File renamed/moved');
        } else if (anyTrackMoved) {
          updateReasons.push('Track file moved');
        }
        if (tracksRemoved) {
          updateReasons.push(
            removedTracksCount === 1 ? '1 track removed' : `${removedTracksCount} tracks removed`
          );
        }
        if (anyProbed) {
          const newTracksCount = preparedTracks.filter((p) => p.existingTrack === null).length;
          const reprobedExistingCount = preparedTracks.filter(
            (p) => p.existingTrack !== null && p.probe !== null
          ).length;
          if (newTracksCount > 0) {
            updateReasons.push(
              newTracksCount === 1 ? '1 new track' : `${newTracksCount} new tracks`
            );
          }
          if (reprobedExistingCount > 0 && !mergedIntoFolderBook) {
            updateReasons.push(
              reprobedExistingCount === 1
                ? 'Audio file modified'
                : `${reprobedExistingCount} audio files modified`
            );
          }
        }
        if (metadataChanged) {
          metadataReason = formatMetadataChangeReason(changedMetadataFields);
          updateReasons.push(metadataReason);
        }
        if (coverRefreshed) {
          updateReasons.push('Cover refreshed');
        }
        if (chaptersChangedFromSidecar) {
          updateReasons.push('Chapters updated from metadata.json');
        } else if (chaptersChangedFromCue) {
          updateReasons.push('Chapters updated from .cue');
        }
      }

      // Per-book atomic SQLite transaction
      if (workerSignal.aborted) {
        cleanupNewCoverIfAborted();
        return;
      }
      const bookNowIso = new Date().toISOString();
      const nextScanCacheJson = JSON.stringify({
        dirMtimeMs: group.isSingleFile
          ? null
          : (dirMtimeByPathKey.get(pathKey(group.folderId, group.bookRelPath)) ?? null),
        sidecarPath: actualSidecarPath,
        sidecarMtimeMs: currentSidecarMtimeMs,
      } satisfies BookScanCache);

      const canSkipUnchangedDbWrite =
        !isNewBook &&
        !anyChanged &&
        !epubChanged &&
        !relationsMissing &&
        !anyProbed &&
        !mergedIntoFolderBook &&
        mergedStandaloneCandidates.length === 0 &&
        chaptersToWriteByTrackId.size === 0 &&
        Boolean(targetBook) &&
        targetBook!.missingAt === null &&
        targetBook!.libraryId === library.id &&
        targetBook!.folderId === group.folderId &&
        targetBook!.relativePath === group.bookRelPath &&
        targetBook!.scanCacheJson === nextScanCacheJson &&
        targetBook!.fileMetadataJson === fileMetadataJson &&
        targetBook!.coverHash === coverHash &&
        targetBook!.coverPaletteJson === coverPaletteJson &&
        trackPayloads.every((tp, idx) => {
          const existing = tp.prep.existingTrack;
          return (
            existing !== null &&
            existing.bookId === bookId &&
            existing.missingAt === null &&
            existing.trackIndex === idx &&
            existing.folderId === group.folderId &&
            existing.relativePath === tp.prep.file.relPath &&
            existing.mtimeMs === tp.prep.file.mtimeMs &&
            existing.sizeBytes === tp.prep.file.sizeBytes
          );
        });

      const writeBookTx = deps.sqlite.transaction(() => {
        if (isNewBook) {
          deps.db
            .insert(books)
            .values({
              id: bookId,
              libraryId: library.id,
              folderId: group.folderId,
              title: finalTitle,
              subtitle: finalSubtitle,
              author: finalAuthor,
              narrator: finalNarrator,
              series: finalSeries,
              seriesIndex: finalSeriesIndex,
              publisher: finalPublisher,
              description: finalDescription,
              publishedYear: finalPublishedYear,
              publishedDate: finalPublishedDate,
              genresJson: finalGenresJson,
              tagsJson: finalTagsJson,
              language: finalLanguage,
              asin: finalAsin,
              isbn: finalIsbn,
              explicit: finalExplicit,
              abridged: finalAbridged,
              dramatized: finalDramatized,
              durationSec: totalDurationSec,
              relativePath: group.bookRelPath,
              isSingleFile: group.isSingleFile,
              coverPath,
              coverMime,
              coverHash,
              coverPaletteJson,
              fileMetadataJson,
              scanCacheJson: nextScanCacheJson,
              matchedSource: finalMatchedSource,
              matchedSourceUrl: finalMatchedSourceUrl,
              matchedMethod: finalMatchedMethod,
              matchedAt: finalMatchedAt,
              audioTranscript: finalAudioTranscript,
              rating: finalRating,
              ratingCount: finalRatingCount,
              ratingSource: finalRatingSource,
              ratingCheckedAt: finalRatingCheckedAt,
              loudnessI: finalLoudnessI,
              loudnessTp: finalLoudnessTp,
              loudnessLra: finalLoudnessLra,
              loudnessAnalyzedAt: finalLoudnessAnalyzedAt,
              metadataUpdatedAt: sidecar ? bookNowIso : null,
              chaptersUpdatedAt: sidecar?.chapters !== undefined ? bookNowIso : null,
              missingAt: null,
              createdAt: bookNowIso,
              updatedAt: bookNowIso,
            })
            .run();
        } else {
          deps.db
            .update(books)
            .set({
              libraryId: library.id,
              folderId: group.folderId,
              title: finalTitle,
              subtitle: finalSubtitle,
              author: finalAuthor,
              narrator: finalNarrator,
              series: finalSeries,
              seriesIndex: finalSeriesIndex,
              publisher: finalPublisher,
              description: finalDescription,
              publishedYear: finalPublishedYear,
              publishedDate: finalPublishedDate,
              genresJson: finalGenresJson,
              tagsJson: finalTagsJson,
              language: finalLanguage,
              asin: finalAsin,
              isbn: finalIsbn,
              explicit: finalExplicit,
              abridged: finalAbridged,
              dramatized: finalDramatized,
              durationSec: totalDurationSec,
              relativePath: group.bookRelPath,
              isSingleFile: group.isSingleFile,
              coverPath,
              coverMime,
              coverHash,
              coverPaletteJson,
              fileMetadataJson,
              scanCacheJson: nextScanCacheJson,
              matchedSource: finalMatchedSource,
              matchedSourceUrl: finalMatchedSourceUrl,
              matchedMethod: finalMatchedMethod,
              matchedAt: finalMatchedAt,
              audioTranscript: finalAudioTranscript,
              rating: finalRating,
              ratingCount: finalRatingCount,
              ratingSource: finalRatingSource,
              ratingCheckedAt: finalRatingCheckedAt,
              loudnessI: finalLoudnessI,
              loudnessTp: finalLoudnessTp,
              loudnessLra: finalLoudnessLra,
              loudnessAnalyzedAt: finalLoudnessAnalyzedAt,
              ...(sidecar && metadataChanged ? { metadataUpdatedAt: bookNowIso } : {}),
              ...(chaptersChangedFromSidecar ? { chaptersUpdatedAt: bookNowIso } : {}),
              missingAt: null,
              updatedAt: anyChanged ? bookNowIso : targetBook!.updatedAt,
            })
            .where(eq(books.id, bookId))
            .run();
        }

        if (isNewBook || anyProbed || metadataChanged || relationsMissing) {
          const syncedRel = syncBookRelations(
            deps.db,
            bookId,
            {
              authors: finalAuthors,
              narrators: finalNarrators,
              series: finalSeriesList,
            },
            bookNowIso,
            { deferReconcile: true }
          );
          for (const aid of syncedRel.touchedAuthorIds) deferredReconcileAuthorIds.add(aid);
          for (const sid of syncedRel.touchedSeriesIds) deferredReconcileSeriesIds.add(sid);
          deferredReconcileBookIds.add(bookId);
          for (const authorName of finalAuthors) {
            const key = authorName.toLowerCase();
            if (!canonicalEntityCache.authors.has(key)) {
              canonicalEntityCache.authors.set(key, authorName);
            }
          }
          for (const narratorName of finalNarrators) {
            const key = narratorName.toLowerCase();
            if (!canonicalEntityCache.narrators.has(key)) {
              canonicalEntityCache.narrators.set(key, narratorName);
            }
          }
          for (const seriesEntry of finalSeriesList) {
            const key = seriesEntry.name.toLowerCase();
            if (!canonicalEntityCache.series.has(key)) {
              canonicalEntityCache.series.set(key, seriesEntry.name);
            }
          }
        }

        upsertBookTracksAndChapters({
          db: deps.db,
          bookId,
          folderId: group.folderId,
          trackPayloads,
          chaptersToWriteByTrackId,
          nowIso: bookNowIso,
          preserveUnchangedUpdatedAt: true,
        });

        syncPrimaryVersionForBook(deps.db, bookId);

        if (isNewBook) {
          restoreArchivedUserDataForBook(
            deps.db,
            {
              id: bookId,
              asin: finalAsin,
              isbn: finalIsbn,
              title: finalTitle,
              author: finalAuthor,
              relativePath: group.bookRelPath,
              durationSec: totalDurationSec,
            },
            trackPayloads.map((tp, idx) => ({ id: tp.id, trackIndex: idx }))
          );
        }

        // Clean up empty standalone book records whose tracks were absorbed into this folder book.
        // Migrate all user data (bookmarks, ratings, playback history, Hardcover links, collections,
        // listening sessions) onto the surviving folder book before deleting the absorbed row.
        for (const absorbed of mergedStandaloneCandidates) {
          const remainingTrack = deps.db
            .select({ id: tracks.id })
            .from(tracks)
            .where(eq(tracks.bookId, absorbed.id))
            .get();
          if (!remainingTrack) {
            deps.db
              .update(bookmarks)
              .set({ bookId })
              .where(eq(bookmarks.bookId, absorbed.id))
              .run();

            deps.db
              .update(playbackPositionHistory)
              .set({ bookId })
              .where(eq(playbackPositionHistory.bookId, absorbed.id))
              .run();

            deps.db
              .update(listeningSessions)
              .set({ bookId })
              .where(eq(listeningSessions.bookId, absorbed.id))
              .run();

            // Migrate user_book_ratings (keep newer row on per-user conflict)
            const absorbedRatings = deps.db
              .select()
              .from(userBookRatings)
              .where(eq(userBookRatings.bookId, absorbed.id))
              .all();
            for (const ar of absorbedRatings) {
              const existingRating = deps.db
                .select()
                .from(userBookRatings)
                .where(
                  and(eq(userBookRatings.userId, ar.userId), eq(userBookRatings.bookId, bookId))
                )
                .get();
              if (!existingRating) {
                deps.db
                  .insert(userBookRatings)
                  .values({ ...ar, bookId })
                  .onConflictDoNothing()
                  .run();
              } else if (ar.updatedAt > existingRating.updatedAt) {
                deps.db
                  .update(userBookRatings)
                  .set({ rating: ar.rating, review: ar.review, updatedAt: ar.updatedAt })
                  .where(
                    and(eq(userBookRatings.userId, ar.userId), eq(userBookRatings.bookId, bookId))
                  )
                  .run();
              }
            }

            // Migrate collection_books (avoid PK conflict on (collection_id, book_id))
            const absorbedColls = deps.db
              .select()
              .from(collectionBooks)
              .where(eq(collectionBooks.bookId, absorbed.id))
              .all();
            for (const ac of absorbedColls) {
              deps.db
                .insert(collectionBooks)
                .values({ ...ac, bookId })
                .onConflictDoNothing()
                .run();
            }

            // Migrate user_hardcover_books (avoid unique conflict on (user_id, book_id))
            const absorbedHc = deps.db
              .select()
              .from(userHardcoverBooks)
              .where(eq(userHardcoverBooks.bookId, absorbed.id))
              .all();
            for (const ahc of absorbedHc) {
              const existingHc = deps.db
                .select({ id: userHardcoverBooks.id })
                .from(userHardcoverBooks)
                .where(
                  and(
                    eq(userHardcoverBooks.userId, ahc.userId),
                    eq(userHardcoverBooks.bookId, bookId)
                  )
                )
                .get();
              if (!existingHc) {
                deps.db
                  .update(userHardcoverBooks)
                  .set({ bookId })
                  .where(eq(userHardcoverBooks.id, ahc.id))
                  .run();
              }
            }

            deps.db.delete(books).where(eq(books.id, absorbed.id)).run();
            absorbedBookIds.add(absorbed.id);
          }
        }

        if (isNewBook || anyChanged) {
          deps.db
            .insert(scanRunItems)
            .values({
              id: generateId(),
              scanRunId: runId,
              bookId,
              libraryId: library.id,
              title: finalTitle,
              author: finalAuthor,
              action: isNewBook ? 'added' : 'updated',
              reasonsJson: serializeStringListJson(isNewBook ? [] : updateReasons),
              createdAt: bookNowIso,
            })
            .run();
        }
      });

      const beforeBook =
        !isNewBook && anyChanged
          ? deps.db.select().from(books).where(eq(books.id, bookId)).get()
          : undefined;
      const beforeChapters = beforeBook && anyChanged ? deps.loadChapterSnapshot(bookId) : null;
      const beforeTrackCount = beforeBook && anyChanged ? deps.countActiveTracks(bookId) : null;
      if (!canSkipUnchangedDbWrite) {
        writeBookTx();
      }
      if (isNewBook) {
        const addedBook = deps.db.select().from(books).where(eq(books.id, bookId)).get();
        const addChanges: BookHistoryChange[] = [];
        if (addedBook) {
          addChanges.push({
            field: 'relativePath',
            before: null,
            after: addedBook.relativePath,
            revertible: false,
          });
          addChanges.push({
            field: 'trackCount',
            before: null,
            after: preparedTracks.length,
            revertible: false,
          });
          const roundedDuration = Math.round(
            Number.isFinite(addedBook.durationSec) ? addedBook.durationSec : 0
          );
          if (roundedDuration > 0) {
            addChanges.push({
              field: 'durationSec',
              before: null,
              after: roundedDuration,
              revertible: false,
            });
          }
        }
        recordBookHistory(deps.db, {
          bookId,
          action: 'scan_add',
          source: 'scanner',
          changes: addChanges,
          scanRunId: runId,
          recordIfEmpty: true,
          historyEnabled: bookHistoryEnabled,
          bookMeta: addedBook
            ? { title: addedBook.title, author: addedBook.author, libraryId: addedBook.libraryId }
            : undefined,
        });
      } else if (beforeBook && anyChanged) {
        const afterBook = deps.db.select().from(books).where(eq(books.id, bookId)).get();
        if (afterBook) {
          const extraChanges: BookHistoryChange[] = [];
          if (beforeTrackCount !== null) {
            // reconcileUnseenTracks runs after the book loop, so use trackPayloads.length
            // when tracks were removed to avoid counting soon-to-be-marked-missing tracks.
            const afterTrackCount = tracksRemoved
              ? trackPayloads.length
              : deps.countActiveTracks(bookId);
            if (beforeTrackCount !== afterTrackCount) {
              extraChanges.push({
                field: 'trackCount',
                before: beforeTrackCount,
                after: afterTrackCount,
                revertible: false,
              });
            }
          }
          if (beforeChapters !== null) {
            const afterChapters = deps.loadChapterSnapshot(bookId);
            if (!chaptersSnapshotsEqual(beforeChapters, afterChapters)) {
              extraChanges.push({
                field: 'chapters',
                before: beforeChapters,
                after: afterChapters,
                revertible: true,
              });
            }
          }
          const detailReasons = updateReasons.filter((r) => r !== metadataReason);
          if (detailReasons.length > 0) {
            extraChanges.push({
              field: 'scanReasons',
              before: null,
              after: detailReasons,
              revertible: false,
            });
          }
          recordBookDiff(deps.db, {
            before: beforeBook,
            after: afterBook,
            action: beforeBook.missingAt ? 'scan_restore' : 'scan_update',
            source: 'scanner',
            scanRunId: runId,
            recordIfEmpty: true,
            extraChanges,
            historyEnabled: bookHistoryEnabled,
          });
        }
      }
      if (movedFromOtherLibrary && sourceLibraryId) {
        movedFromLibraryIds.add(sourceLibraryId);
      }
      for (const prep of preparedTracks) {
        const movedTrackBookId = prep.existingTrack?.bookId;
        if (!movedTrackBookId) continue;
        const srcLib = crossLibraryBookSourceLib.get(movedTrackBookId);
        if (srcLib && srcLib !== library.id) {
          movedFromLibraryIds.add(srcLib);
        }
      }

      // Sync all companion or standalone ebooks into book_ebooks, then restore archived reading progress
      if (groupEpubs.length > 0 || existingLibraryEbooks.length > 0) {
        await syncScannedBookEbooks(
          deps.db,
          bookId,
          group.folderId,
          group.folderFullPath,
          finalTitle,
          group.bookRelPath,
          groupEpubs,
          deps.config
        );
      }
      restoreArchivedReadingProgressForBook(deps.db, {
        id: bookId,
        asin: finalAsin,
        isbn: finalIsbn,
        title: finalTitle,
        author: canonicalEntities.authorSummary,
        relativePath: group.bookRelPath,
      });

      // Remove cached cover files of any absorbed standalone book rows
      for (const absorbed of mergedStandaloneCandidates) {
        if (
          absorbedBookIds.has(absorbed.id) &&
          absorbed.coverPath &&
          absorbed.coverPath !== coverPath
        ) {
          const absorbedCoverAbs = resolveCoverPath(deps.config.coversDir, absorbed.coverPath);
          if (absorbedCoverAbs) {
            try {
              rmSync(absorbedCoverAbs, { force: true });
            } catch {
              // ignore cleanup failure
            }
          }
          invalidateCoverThumbnail(deps.config.coversDir, absorbed.id);
        }
      }

      seenBookIds.add(bookId);
      for (const tp of trackPayloads) {
        seenTrackIds.add(tp.id);
        if (tp.prep.wasMoved) tracksMoved++;
        if (tp.prep.wasSkipped) tracksSkipped++;
        else tracksScanned++;
      }

      if (isNewBook) booksAdded++;
      else if (anyChanged) {
        booksUpdated++;
        if (wasRestored) booksRestored++;
      } else {
        booksUnchanged++;
      }
      if (coverRefreshed) coversRefreshed++;
      if (chaptersChangedFromCue || chaptersChangedFromSidecar) chaptersUpdated++;
      if (sidecar !== null) sidecarsRead++;

      let flushedBooksThisStep = false;
      if (deps.events && deps.events.subscriberCount() > 0 && (isNewBook || anyChanged)) {
        const savedBook = deps.db.select().from(books).where(eq(books.id, bookId)).get();
        if (savedBook) {
          const savedRelMap = loadBookRelationsMap(deps.db, [bookId]);
          const savedRel = savedRelMap.get(bookId);
          pendingBooks.push(serializeBookSummary(savedBook, null, savedRel, null));
          if (coverRefreshed) {
            pendingCoverRefreshedIds.push(bookId);
          }
          if (isNewBook) pendingAddedDelta++;
          else pendingUpdatedDelta++;

          const nowMs = Date.now();
          const isFirstVisibleChange = booksAdded + booksUpdated === 1;
          if (
            isFirstVisibleChange ||
            pendingBooks.length >= SCAN_BOOKS_BATCH_SIZE ||
            nowMs - lastBooksFlushAt >= SCAN_BOOKS_FLUSH_INTERVAL_MS
          ) {
            flushPendingBooks();
            flushedBooksThisStep = true;
          }
        }
      }

      inFlightBookFractions.delete(bookIdx);
      activeBooksMap.delete(bookIdx);
      recentBooks.unshift({
        title: finalTitle,
        path: group.bookRelPath || basename(group.folderFullPath),
        trackCount: group.files.length,
        durationMs: Math.max(0, Date.now() - bookStartMs),
        action: isNewBook ? 'added' : anyChanged ? 'updated' : 'unchanged',
      });
      if (recentBooks.length > SCAN_RECENT_BOOKS_LIMIT) {
        recentBooks.length = SCAN_RECENT_BOOKS_LIMIT;
      }
      processedBooks++;
      summaryProcessedBooks = processedBooks;
      lastBookTitle = finalTitle;
      emitScanProgressUpdate(
        processedBooks === 1 || processedBooks === totalBooks || flushedBooksThisStep
      );
    };

    let firstError: unknown = null;
    let nextGroupIdx = 0;

    try {
      if (bookGroups.length > 0) {
        const workers = Array.from({ length: bookWorkerCount }, async () => {
          while (!workerSignal.aborted) {
            const idx = nextGroupIdx++;
            if (idx >= bookGroups.length) break;
            try {
              await processBookGroup(bookGroups[idx]!, idx);
            } catch (err) {
              activeBooksMap.delete(idx);
              inFlightBookFractions.delete(idx);
              if (isAbortError(err) || workerSignal.aborted) {
                return;
              }
              if (firstError === null) {
                firstError = err;
                workerAbort.abort();
              }
              return;
            }
          }
        });
        await Promise.all(workers);
      }
    } finally {
      clearProgressEmitTimer();
      inFlightBookFractions.clear();
      activeBooksMap.clear();
      signal.removeEventListener('abort', onOuterAbort);
    }

    if (firstError !== null) {
      throw firstError;
    }

    if (signal.aborted) {
      return finishCancelled();
    }

    flushPendingBooks();

    if (signal.aborted) {
      return finishCancelled();
    }

    scanningEndMs = Date.now();

    updateProgress({
      phase: 'finalizing',
      processedBooks: totalBooks,
      totalBooks,
      activeBooks: [],
      currentBookTitle: null,
      percent: 96,
    });

    if (signal.aborted) {
      return finishCancelled();
    }

    // 3. Soft-delete tracks & books that were not seen on disk
    // Never mark alternate or recycled version tracks as missing (they live in .versions/ or .recycle-bin/)
    let booksMissing = 0;
    const markedMissingBooks: Book[] = [];
    const existingTracksForReconcile =
      skippedInaccessibleDirsByFolder.size > 0
        ? existingTracks.filter((t) => !isUnderSkippedInaccessibleDir(t.folderId, t.relativePath))
        : existingTracks;

    const markMissingTx = deps.sqlite.transaction(() => {
      const reconciled = reconcileUnseenTracks({
        db: deps.db,
        existingTracks: existingTracksForReconcile,
        seenTrackIds,
        seenBookIds,
        nonPrimaryVersionIds,
        nowIso,
      });
      tracksMissing += reconciled.tracksMarkedMissing;
      if (reconciled.tracksMarkedMissing > 0) {
        for (const seenId of seenBookIds) {
          syncPrimaryVersionForBook(deps.db, seenId);
        }
      }
      for (const b of existingBooks) {
        if (
          !seenBookIds.has(b.id) &&
          !absorbedBookIds.has(b.id) &&
          b.missingAt === null &&
          !isUnderSkippedInaccessibleDir(b.folderId, b.relativePath)
        ) {
          deps.db
            .update(books)
            .set({ missingAt: nowIso, updatedAt: nowIso })
            .where(eq(books.id, b.id))
            .run();
          deps.db
            .insert(scanRunItems)
            .values({
              id: generateId(),
              scanRunId: runId,
              bookId: b.id,
              libraryId: library.id,
              title: b.title,
              author: b.author,
              action: 'missing',
              reasonsJson: '[]',
              createdAt: nowIso,
            })
            .run();
          markedMissingBooks.push(b);
          if (bookHistoryEnabled) {
            recordBookDiff(deps.db, {
              before: b,
              after: { ...b, missingAt: nowIso, updatedAt: nowIso },
              action: 'scan_missing',
              source: 'scanner',
              scanRunId: runId,
              recordIfEmpty: true,
              historyEnabled: true,
              emitEvent: false,
            });
          }
          booksMissing++;
        }
      }
      if (absorbedBookIds.size > 0 || booksUpdated > 0) {
        cleanupOrphanedEntities(deps.db);
      }
      if (
        deferredReconcileAuthorIds.size > 0 ||
        deferredReconcileSeriesIds.size > 0 ||
        deferredReconcileBookIds.size > 0
      ) {
        reconcileDeferredBookRelations(deps.db, {
          authorIds: deferredReconcileAuthorIds,
          seriesIds: deferredReconcileSeriesIds,
          bookIds: deferredReconcileBookIds,
        });
      }
    });
    markMissingTx();
    if (markedMissingBooks.length > 0 && bookHistoryEnabled) {
      deps.events?.emitActivityLogged();
    }

    return {
      ok: true,
      counts: {
        booksAdded,
        booksUpdated,
        booksMissing,
        tracksScanned,
        tracksSkipped,
        tracksMoved,
      },
      movedFromLibraryIds: Array.from(movedFromLibraryIds),
      summary: buildLibrarySummary(booksMissing),
    };
  } catch (err) {
    if (isAbortError(err) || signal.aborted) {
      return finishCancelled();
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 'failed',
      error: message,
    };
  }
}
