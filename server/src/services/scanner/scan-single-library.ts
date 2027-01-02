import type { Database } from 'bun:sqlite';
import { basename } from 'node:path';
import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import {
  type Book,
  bookEbooks,
  type BookEbookRow,
  books,
  type Library,
  progress,
  readingProgress,
  scanRunItems,
  tracks,
} from '../../db/schema';
import { getScanUsePathFallback, getWriteSidecarCover } from '../../lib/app-settings';
import { createConcurrencyLimiter } from '../../lib/concurrency';
import { generateId } from '../../lib/crypto';
import { isAbortError } from '../../lib/ffprobe';
import type { SerializedBookSummary } from '../../lib/serializers';
import { queryInChunks } from '../../lib/sql-chunks';
import { type BookChapterSnapshot, getBookHistoryEnabled, recordBookDiff } from '../book-history';
import { getNonPrimaryVersionIds, syncPrimaryVersionForBook } from '../book-versions';
import type {
  EventBus,
  ScanActiveBookStage,
  ScanActiveBookState,
  ScanLibrarySummary,
  ScanProgressState,
  ScanRecentBookState,
} from '../events';
import {
  type BookRelationsDTO,
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  loadCanonicalEntityCache,
  reconcileDeferredBookRelations,
} from '../relations';
import { createTrackMatcher } from './match-tracks';
import { reconcileUnseenTracks } from './reconcile-unseen-tracks';
import {
  type ActiveScanEntry,
  type LibraryScanCounts,
  type LibraryScanResult,
  SCAN_BOOKS_BATCH_SIZE,
  SCAN_BOOKS_FLUSH_INTERVAL_MS,
  SCAN_PROGRESS_THROTTLE_MS,
  SCAN_RECENT_BOOKS_LIMIT,
  type ScanOptions,
} from './types';
import { upsertBookGroup, type UpsertBookGroupContext } from './upsert-book-group';
import { isPathUnderSkippedInaccessibleDir, validateAndDiscoverLibrary } from './validate-folders';
import type { BookGroup } from './walk-and-group';

interface ScanSingleLibraryDeps {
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

    const discovery = await validateAndDiscoverLibrary({
      db: deps.db,
      config: deps.config,
      library,
      activeExistingBooks,
      force: options.force,
      signal,
      updateProgress,
    });
    folderPaths = discovery.folderPaths;
    if (!discovery.ok) {
      if (discovery.status === 'cancelled') {
        return finishCancelled();
      }
      return {
        ok: false,
        status: 'aborted',
        error: discovery.error,
      };
    }

    const {
      allAudioFiles,
      bookGroups,
      dirMtimeByPathKey,
      skippedInaccessibleDirsByFolder,
      discoveredDirs,
    } = discovery;

    const nonPrimaryVersionIds = getNonPrimaryVersionIds(deps.db);
    const existingRelationsMap =
      existingBookIds.length > 0
        ? loadBookRelationsMap(deps.db, existingBookIds, { includeMediaStats: false })
        : new Map<string, BookRelationsDTO>();
    const canonicalEntityCache = loadCanonicalEntityCache(deps.db);
    const deferredReconcileAuthorIds = new Set<string>();
    const deferredReconcileSeriesIds = new Set<string>();
    const deferredReconcileBookIds = new Set<string>();

    const matcher = createTrackMatcher({
      db: deps.db,
      config: deps.config,
      libraryId: library.id,
      activeScans: deps.activeScans,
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
    });

    const seenBookIds = new Set<string>();
    const seenTrackIds = new Set<string>();

    const totalBooks = bookGroups.length;
    const totalTracks = allAudioFiles.length;
    summaryTotalBooks = totalBooks;
    summaryDiscoveredDirs = discoveredDirs;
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
      discoveredDirs,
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

    const upsertCtx: UpsertBookGroupContext = {
      db: deps.db,
      sqlite: deps.sqlite,
      config: deps.config,
      events: deps.events,
      runId,
      library,
      options,
      countActiveTracks: deps.countActiveTracks,
      loadChapterSnapshot: deps.loadChapterSnapshot,
      bookHistoryEnabled,
      usePathFallback,
      writeSidecarCover,
      dirMtimeByPathKey,
      existingEbooksByBookId,
      existingRelationsMap,
      booksWithProgress,
      canonicalEntityCache,
      deferredReconcileAuthorIds,
      deferredReconcileSeriesIds,
      deferredReconcileBookIds,
      absorbedBookIds,
      crossLibraryBookSourceLib,
      matcher,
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
      const preparedTracks = await matcher.matchAndPrepareTracks({
        group,
        bookIdx,
        probeLimiter,
        workerSignal,
        onTrackPrepared: () => {
          completedTracksInBook++;
          activeBookEntry.completedTracks = completedTracksInBook;
          if (totalTracksInBook > 1) {
            inFlightBookFractions.set(
              bookIdx,
              Math.min(0.95, (completedTracksInBook / totalTracksInBook) * 0.95)
            );
            emitScanProgressUpdate(false);
          }
        },
      });

      if (workerSignal.aborted) return;

      const result = await upsertBookGroup({
        ctx: upsertCtx,
        group,
        bookIdx,
        preparedTracks,
        probeLimiter,
        workerSignal,
        setBookStage,
        seenBookIds,
      });
      if (!result) return;

      seenBookIds.add(result.bookId);
      for (const tid of result.seenTrackIds) {
        seenTrackIds.add(tid);
      }
      for (const srcLib of result.sourceLibraryIds) {
        movedFromLibraryIds.add(srcLib);
      }
      tracksMoved += result.tracksMoved;
      tracksSkipped += result.tracksSkipped;
      tracksScanned += result.tracksScanned;

      if (result.isNewBook) booksAdded++;
      else if (result.anyChanged) {
        booksUpdated++;
        if (result.wasRestored) booksRestored++;
      } else {
        booksUnchanged++;
      }
      if (result.coverRefreshed) coversRefreshed++;
      if (result.chaptersUpdated) chaptersUpdated++;
      if (result.sidecarRead) sidecarsRead++;

      let flushedBooksThisStep = false;
      if (result.eventSummary) {
        pendingBooks.push(result.eventSummary);
        if (result.coverRefreshed) {
          pendingCoverRefreshedIds.push(result.bookId);
        }
        if (result.isNewBook) pendingAddedDelta++;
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

      inFlightBookFractions.delete(bookIdx);
      activeBooksMap.delete(bookIdx);
      recentBooks.unshift({
        title: result.finalTitle,
        path: group.bookRelPath || basename(group.folderFullPath),
        trackCount: group.files.length,
        durationMs: Math.max(0, Date.now() - bookStartMs),
        action: result.isNewBook ? 'added' : result.anyChanged ? 'updated' : 'unchanged',
      });
      if (recentBooks.length > SCAN_RECENT_BOOKS_LIMIT) {
        recentBooks.length = SCAN_RECENT_BOOKS_LIMIT;
      }
      processedBooks++;
      summaryProcessedBooks = processedBooks;
      lastBookTitle = result.finalTitle;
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
        ? existingTracks.filter(
            (t) =>
              !isPathUnderSkippedInaccessibleDir(
                skippedInaccessibleDirsByFolder,
                t.folderId,
                t.relativePath
              )
          )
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
          !isPathUnderSkippedInaccessibleDir(
            skippedInaccessibleDirsByFolder,
            b.folderId,
            b.relativePath
          )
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
