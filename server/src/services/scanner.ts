import type { Database } from 'bun:sqlite';
import { and, asc, desc, eq, inArray, isNull, ne, notInArray, type SQL, sql } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  books,
  chapters,
  type Library,
  libraries,
  type ScanRun,
  scanRunItems,
  scanRuns,
  tracks,
  users,
} from '../db/schema';
import { generateId } from '../lib/crypto';
import { parseStringListJson } from '../lib/metadata-utils';
import { naturalCompare } from '../lib/natural-sort';
import { type BookChapterSnapshot, snapshotBookChapters } from './book-history';
import type {
  EventBus,
  ScanBookAction,
  ScanChangedBook,
  ScanLibrarySummary,
  ScanProgressState,
} from './events';
import { indexBookFolderEntry } from './scanner/index-book-folder';
import { pruneMissingEntries, pruneMissingSingleBook } from './scanner/prune-missing';
import { rescanSingleBook } from './scanner/rescan-book';
import { runScanSingleLibrary } from './scanner/scan-single-library';
import {
  areSequentialBookPartFiles,
  type BookGroup,
  type DiscoveredFile,
  groupFilesIntoBooks,
  type PreparedTrack,
  type WalkDirentLike,
  type WalkFsOps,
  type WalkStatLike,
  walkAudioFiles,
} from './scanner/walk-and-group';

export {
  areSequentialBookPartFiles,
  type BookGroup,
  type DiscoveredFile,
  groupFilesIntoBooks,
  type PreparedTrack,
  type WalkDirentLike,
  type WalkFsOps,
  type WalkStatLike,
  walkAudioFiles,
};

import {
  type ActiveScanEntry,
  ALL_LIBRARIES_LOCK,
  type CancelScanOutcome,
  type IndexBookFolderResult,
  type LibraryScanCounts,
  type LibraryScanResult,
  MAX_INLINE_SCAN_ITEMS,
  MAX_RETAINED_SCAN_ITEM_RUNS,
  type RescanBookProgressUpdate,
  type RescanBookResult,
  SCAN_ACTION_SORT_ORDER,
  type ScanOptions,
  type ScanOutcome,
  type StartScanResult,
} from './scanner/types';

export {
  type CancelScanOutcome,
  type IndexBookFolderResult,
  MAX_INLINE_SCAN_ITEMS,
  MAX_RETAINED_SCAN_ITEM_RUNS,
  type RescanBookProgressUpdate,
  type RescanBookResult,
  type ScanOptions,
  type ScanOutcome,
  type StartScanResult,
};

export class LibraryScanner {
  private readonly activeScans = new Map<string, ActiveScanEntry>();
  private onNewBooksScanned: ((bookIds: string[]) => void) | null = null;

  setOnNewBooksScanned(cb: (bookIds: string[]) => void): void {
    this.onNewBooksScanned = cb;
  }

  constructor(
    private readonly config: AppConfig,
    private readonly db: AppDatabase,
    private readonly sqlite: Database,
    private readonly events?: EventBus
  ) {}

  isRunning(libraryId?: string): boolean {
    if (libraryId) {
      return this.activeScans.has(libraryId) || this.activeScans.has(ALL_LIBRARIES_LOCK);
    }
    return this.activeScans.size > 0;
  }

  recoverStaleScanRuns(): number {
    const stale = this.db
      .select({ id: scanRuns.id })
      .from(scanRuns)
      .where(eq(scanRuns.status, 'running'))
      .all();
    if (stale.length === 0) return 0;

    const finishedAt = new Date().toISOString();
    this.db
      .update(scanRuns)
      .set({
        status: 'aborted',
        error: 'Interrupted by server restart',
        finishedAt,
      })
      .where(eq(scanRuns.status, 'running'))
      .run();
    return stale.length;
  }

  getActiveScanProgress(): ScanProgressState[] {
    return Array.from(this.activeScans.values()).map((entry) => ({ ...entry.progress }));
  }

  getRunningLibraryIds(): Set<string> {
    const ids = new Set<string>();
    if (this.activeScans.has(ALL_LIBRARIES_LOCK)) {
      const allLibs = this.db.select({ id: libraries.id }).from(libraries).all();
      for (const l of allLibs) ids.add(l.id);
      return ids;
    }
    for (const key of this.activeScans.keys()) {
      if (key !== ALL_LIBRARIES_LOCK) ids.add(key);
    }
    return ids;
  }

  getLatestRun(libraryId?: string): ScanRun | null {
    const query = this.db.select().from(scanRuns);
    const row = libraryId
      ? query
          .where(eq(scanRuns.libraryId, libraryId))
          .orderBy(desc(scanRuns.startedAt))
          .limit(1)
          .get()
      : query.orderBy(desc(scanRuns.startedAt)).limit(1).get();
    return row ?? null;
  }

  getScanHistory(
    options: { libraryId?: string; status?: string; limit?: number; offset?: number } = {}
  ): {
    runs: Array<ScanRun & { libraryName: string | null; triggeredByUsername: string | null }>;
    total: number;
  } {
    const limit = Math.min(Math.max(1, options.limit ?? 30), 200);
    const offset = Math.max(0, options.offset ?? 0);

    const conditions: SQL[] = [];
    if (options.libraryId) {
      conditions.push(eq(scanRuns.libraryId, options.libraryId));
    }
    if (options.status) {
      conditions.push(
        eq(
          scanRuns.status,
          options.status as 'running' | 'completed' | 'failed' | 'aborted' | 'cancelled'
        )
      );
    }
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const total =
      this.db
        .select({ count: sql<number>`count(*)` })
        .from(scanRuns)
        .where(whereClause)
        .get()?.count ?? 0;

    const page =
      total === 0 || offset >= total
        ? []
        : this.db
            .select()
            .from(scanRuns)
            .where(whereClause)
            .orderBy(desc(scanRuns.startedAt))
            .limit(limit)
            .offset(offset)
            .all();

    const allLibs = this.db
      .select({ id: libraries.id, name: libraries.name })
      .from(libraries)
      .all();
    const libNameById = new Map(allLibs.map((l) => [l.id, l.name]));

    const userIds = Array.from(
      new Set(page.map((r) => r.triggeredBy).filter((id): id is string => Boolean(id)))
    );
    const usernameById = new Map<string, string>();
    if (userIds.length > 0) {
      const userRows = this.db
        .select({ id: users.id, username: users.username })
        .from(users)
        .where(inArray(users.id, userIds))
        .all();
      for (const u of userRows) {
        usernameById.set(u.id, u.username);
      }
    }

    return {
      runs: page.map((r) => ({
        ...r,
        libraryName: r.libraryId ? (libNameById.get(r.libraryId) ?? null) : null,
        triggeredByUsername: r.triggeredBy ? (usernameById.get(r.triggeredBy) ?? null) : null,
      })),
      total,
    };
  }

  clearScanHistory(): number {
    const deletable = this.db
      .select({ id: scanRuns.id })
      .from(scanRuns)
      .where(ne(scanRuns.status, 'running'))
      .all();
    if (deletable.length === 0) return 0;
    this.db.delete(scanRuns).where(ne(scanRuns.status, 'running')).run();
    return deletable.length;
  }

  getScanRunItems(runId: string, action?: ScanBookAction): ScanChangedBook[] | null {
    const run = this.db
      .select({ id: scanRuns.id })
      .from(scanRuns)
      .where(eq(scanRuns.id, runId))
      .get();
    if (!run) return null;

    const rows = this.db
      .select()
      .from(scanRunItems)
      .where(
        action
          ? and(eq(scanRunItems.scanRunId, runId), eq(scanRunItems.action, action))
          : eq(scanRunItems.scanRunId, runId)
      )
      .all();

    return rows
      .sort((a, b) => {
        const actionDiff = SCAN_ACTION_SORT_ORDER[a.action] - SCAN_ACTION_SORT_ORDER[b.action];
        if (actionDiff !== 0) return actionDiff;
        return naturalCompare(a.title, b.title);
      })
      .map((row) => ({
        bookId: row.bookId,
        libraryId: row.libraryId,
        title: row.title,
        author: row.author,
        action: row.action,
        reasons: parseStringListJson(row.reasonsJson),
      }));
  }

  pruneOldScanRunItems(currentRunId: string, keepRuns = MAX_RETAINED_SCAN_ITEM_RUNS): void {
    const recentRuns = this.db
      .select({ id: scanRuns.id })
      .from(scanRuns)
      .orderBy(desc(scanRuns.startedAt))
      .limit(Math.max(1, keepRuns))
      .all();
    const keepSet = new Set(recentRuns.map((r) => r.id));
    keepSet.add(currentRunId);
    const keepIds = Array.from(keepSet);
    if (keepIds.length === 0) return;
    this.db.delete(scanRunItems).where(notInArray(scanRunItems.scanRunId, keepIds)).run();
  }

  startScan(options: ScanOptions = {}): StartScanResult {
    const targetLibraries: Library[] = options.libraryId
      ? this.db.select().from(libraries).where(eq(libraries.id, options.libraryId)).all()
      : this.db
          .select()
          .from(libraries)
          .orderBy(asc(libraries.displayOrder), asc(libraries.createdAt))
          .all();

    const singleTargetLib = targetLibraries.length === 1 ? targetLibraries[0]! : null;
    const runLibraryId = options.libraryId ?? singleTargetLib?.id ?? null;
    const lockKey = runLibraryId ?? ALL_LIBRARIES_LOCK;

    // Single-flight lock check: reject if the same library or a full scan is active
    const conflictingEntry =
      this.activeScans.get(lockKey) ??
      this.activeScans.get(ALL_LIBRARIES_LOCK) ??
      (lockKey === ALL_LIBRARIES_LOCK ? this.activeScans.values().next().value : undefined);

    if (conflictingEntry) {
      const current = this.db
        .select()
        .from(scanRuns)
        .where(eq(scanRuns.id, conflictingEntry.runId))
        .get();
      if (current) {
        return { alreadyRunning: true, run: current, promise: conflictingEntry.promise };
      }
    }

    const runId = generateId();
    const startedAt = new Date().toISOString();
    const initialRun: ScanRun = {
      id: runId,
      libraryId: runLibraryId,
      status: 'running',
      triggeredBy: options.triggeredBy ?? null,
      startedAt,
      finishedAt: null,
      booksAdded: 0,
      booksUpdated: 0,
      booksMissing: 0,
      tracksScanned: 0,
      tracksSkipped: 0,
      tracksMoved: 0,
      error: null,
    };

    this.db.insert(scanRuns).values(initialRun).run();

    const progress: ScanProgressState = {
      runId,
      libraryId: runLibraryId,
      libraryName: singleTargetLib?.name ?? (targetLibraries.length > 1 ? 'All Libraries' : null),
      phase: 'discovering',
      triggerSource: options.triggerSource ?? 'manual',
      triggeredBy: options.triggeredBy ?? null,
      force: Boolean(options.force),
      processedBooks: 0,
      totalBooks: 0,
      booksAdded: 0,
      booksUpdated: 0,
      booksUnchanged: 0,
      booksMissing: 0,
      booksRestored: 0,
      tracksScanned: 0,
      tracksSkipped: 0,
      tracksMoved: 0,
      tracksMissing: 0,
      coversRefreshed: 0,
      chaptersUpdated: 0,
      sidecarsRead: 0,
      currentBookTitle: null,
      percent: 0,
      startedAt,
      scanningStartedAt: null,
      finishedAt: null,
      error: null,
    };

    const abortController = new AbortController();

    this.events?.emitScanProgress(progress);

    const promise = Promise.resolve()
      .then(() =>
        this.executeScan(runId, targetLibraries, options, progress, abortController.signal, lockKey)
      )
      .finally(() => {
        this.activeScans.delete(lockKey);
      });

    this.activeScans.set(lockKey, {
      runId,
      libraryId: runLibraryId,
      promise,
      progress,
      abortController,
      cancelRequested: false,
    });

    return { alreadyRunning: false, run: initialRun, promise };
  }

  async cancelScan(
    target: { runId?: string; libraryId?: string } = {},
    waitTimeoutMs = 5000
  ): Promise<CancelScanOutcome> {
    let entry: ActiveScanEntry | undefined;
    if (target.runId) {
      for (const candidate of this.activeScans.values()) {
        if (candidate.runId === target.runId) {
          entry = candidate;
          break;
        }
      }
    } else if (target.libraryId) {
      entry = this.activeScans.get(target.libraryId) ?? this.activeScans.get(ALL_LIBRARIES_LOCK);
    } else {
      entry = this.activeScans.values().next().value;
    }

    if (!entry) {
      if (target.runId) {
        const existing = this.db.select().from(scanRuns).where(eq(scanRuns.id, target.runId)).get();
        if (existing) {
          return { outcome: 'not_running', run: existing };
        }
      }
      return { outcome: 'not_found' };
    }

    if (!entry.cancelRequested) {
      entry.cancelRequested = true;
      entry.progress.phase = 'cancelling';
      this.events?.emitScanProgress(entry.progress);
      entry.abortController.abort();
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const settled = await Promise.race([
      entry.promise.then((run) => ({ finished: true as const, run })),
      new Promise<{ finished: false }>((resolveTimeout) => {
        timer = setTimeout(() => resolveTimeout({ finished: false }), waitTimeoutMs);
      }),
    ]).finally(() => {
      if (timer !== null) clearTimeout(timer);
    });

    if (settled.finished) {
      return {
        outcome: settled.run.status === 'cancelled' ? 'cancelled' : 'not_running',
        run: settled.run,
      };
    }

    const currentRun = this.db.select().from(scanRuns).where(eq(scanRuns.id, entry.runId)).get();

    if (!currentRun) {
      return { outcome: 'not_found' };
    }

    return { outcome: 'cancelling', run: currentRun };
  }

  async scan(options: ScanOptions = {}): Promise<ScanOutcome> {
    const started = this.startScan(options);
    if (started.alreadyRunning) {
      return { alreadyRunning: true, run: started.run };
    }
    const completed = await started.promise;
    return { alreadyRunning: false, run: completed };
  }

  private async executeScan(
    runId: string,
    targetLibraries: Library[],
    options: ScanOptions,
    progress: ScanProgressState,
    signal: AbortSignal,
    lockKey: string
  ): Promise<ScanRun> {
    const updateProgress = (patch: Partial<ScanProgressState>, emit = true) => {
      if (
        signal.aborted &&
        patch.phase !== undefined &&
        patch.phase !== 'cancelling' &&
        patch.phase !== 'cancelled' &&
        patch.phase !== 'completed' &&
        patch.phase !== 'failed' &&
        patch.phase !== 'aborted'
      ) {
        return;
      }
      Object.assign(progress, patch);
      if (emit) {
        this.events?.emitScanProgress(progress);
      }
    };

    const librariesScanned: ScanLibrarySummary[] = [];

    const finishRun = (patch: Partial<ScanRun>): ScanRun => {
      const finishedAt = new Date().toISOString();
      const updated = {
        ...patch,
        finishedAt,
      };
      this.db.update(scanRuns).set(updated).where(eq(scanRuns.id, runId)).run();
      this.pruneOldScanRunItems(runId);
      const finalRun = this.db.select().from(scanRuns).where(eq(scanRuns.id, runId)).get()!;
      const allChangedBooks = this.getScanRunItems(runId) ?? [];
      const inlineChangedBooks = allChangedBooks.slice(0, MAX_INLINE_SCAN_ITEMS);
      const changedBooksTruncated = allChangedBooks.length > MAX_INLINE_SCAN_ITEMS;

      const reasonCounts: Record<string, number> = {};
      for (const item of allChangedBooks) {
        for (const reason of item.reasons) {
          reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
        }
      }

      const hasLibSummaries = librariesScanned.length > 0;
      const sumMetric = (pick: (lib: ScanLibrarySummary) => number): number =>
        librariesScanned.reduce((acc, lib) => acc + pick(lib), 0);

      updateProgress({
        libraryId: finalRun.libraryId,
        libraryName:
          finalRun.libraryId === null && targetLibraries.length > 1
            ? 'All Libraries'
            : (targetLibraries.find((l) => l.id === finalRun.libraryId)?.name ??
              progress.libraryName),
        phase:
          finalRun.status === 'completed'
            ? 'completed'
            : finalRun.status === 'cancelled'
              ? 'cancelled'
              : finalRun.status === 'aborted'
                ? 'aborted'
                : 'failed',
        triggerSource: options.triggerSource ?? 'manual',
        triggeredBy: options.triggeredBy ?? null,
        force: Boolean(options.force),
        processedBooks: hasLibSummaries
          ? sumMetric((l) => l.processedBooks)
          : progress.processedBooks,
        totalBooks: hasLibSummaries ? sumMetric((l) => l.totalBooks) : progress.totalBooks,
        booksAdded: finalRun.booksAdded,
        booksUpdated: finalRun.booksUpdated,
        booksUnchanged: hasLibSummaries ? sumMetric((l) => l.booksUnchanged) : 0,
        booksMissing: finalRun.booksMissing,
        booksRestored: hasLibSummaries ? sumMetric((l) => l.booksRestored) : 0,
        tracksScanned: finalRun.tracksScanned,
        tracksSkipped: finalRun.tracksSkipped,
        tracksMoved: finalRun.tracksMoved,
        tracksMissing: hasLibSummaries ? sumMetric((l) => l.tracksMissing) : 0,
        coversRefreshed: hasLibSummaries ? sumMetric((l) => l.coversRefreshed) : 0,
        chaptersUpdated: hasLibSummaries ? sumMetric((l) => l.chaptersUpdated) : 0,
        sidecarsRead: hasLibSummaries ? sumMetric((l) => l.sidecarsRead) : 0,
        totalTracks: hasLibSummaries ? sumMetric((l) => l.discoveredFiles) : progress.totalTracks,
        discoveredDirs: hasLibSummaries
          ? sumMetric((l) => l.discoveredDirs)
          : progress.discoveredDirs,
        discoveredFiles: hasLibSummaries
          ? sumMetric((l) => l.discoveredFiles)
          : progress.discoveredFiles,
        discoveryMs: hasLibSummaries ? sumMetric((l) => l.discoveryMs) : undefined,
        scanningMs: hasLibSummaries ? sumMetric((l) => l.scanningMs) : undefined,
        currentBookTitle: null,
        currentDir: null,
        activeBooks: [],
        percent: finalRun.status === 'cancelled' ? progress.percent : 100,
        finishedAt: finalRun.finishedAt,
        error: finalRun.error,
        changedBooks: inlineChangedBooks,
        totalChangedBooks: allChangedBooks.length,
        changedBooksTruncated,
        reasonCounts: Object.keys(reasonCounts).length > 0 ? reasonCounts : undefined,
        librariesScanned: hasLibSummaries ? librariesScanned : undefined,
      });

      // Release activeScans lock BEFORE emitting scan_status or firing onNewBooksScanned
      // so queued jobs (and post-scan analyze_loudness) never deadlock waiting for this scan.
      this.activeScans.delete(lockKey);

      this.events?.emitScanStatus(finalRun);
      if (
        (finalRun.status === 'completed' || finalRun.status === 'cancelled') &&
        (finalRun.booksAdded > 0 ||
          finalRun.booksUpdated > 0 ||
          finalRun.booksMissing > 0 ||
          finalRun.tracksMoved > 0)
      ) {
        this.events?.emitLibraryUpdated('scan', undefined, finalRun.libraryId ?? undefined);
        if (finalRun.libraryId !== null) {
          for (const sourceLibId of movedFromLibraryIds) {
            if (sourceLibId !== finalRun.libraryId) {
              this.events?.emitLibraryUpdated('scan', undefined, sourceLibId);
            }
          }
        }
        if (finalRun.status === 'completed' && finalRun.booksAdded > 0 && this.onNewBooksScanned) {
          const unanalyzed = this.db
            .select({ id: books.id })
            .from(books)
            .where(
              finalRun.libraryId
                ? and(
                    eq(books.libraryId, finalRun.libraryId),
                    isNull(books.missingAt),
                    isNull(books.trashedAt),
                    isNull(books.loudnessAnalyzedAt)
                  )
                : and(
                    isNull(books.missingAt),
                    isNull(books.trashedAt),
                    isNull(books.loudnessAnalyzedAt)
                  )
            )
            .all()
            .map((b) => b.id);
          if (unanalyzed.length > 0) {
            this.onNewBooksScanned(unanalyzed);
          }
        }
      }

      return finalRun;
    };

    const movedFromLibraryIds = new Set<string>();

    if (signal.aborted) {
      return finishRun({
        status: 'cancelled',
      });
    }

    if (targetLibraries.length === 0) {
      return finishRun({
        status: 'aborted',
        error: options.libraryId
          ? `Library not found: ${options.libraryId}`
          : 'No libraries configured.',
      });
    }

    const totals: LibraryScanCounts = {
      booksAdded: 0,
      booksUpdated: 0,
      booksMissing: 0,
      tracksScanned: 0,
      tracksSkipped: 0,
      tracksMoved: 0,
    };

    for (let libIdx = 0; libIdx < targetLibraries.length; libIdx++) {
      if (signal.aborted) {
        return finishRun({
          status: 'cancelled',
          ...totals,
        });
      }

      const lib = targetLibraries[libIdx]!;
      if (targetLibraries.length > 1) {
        updateProgress({
          libraryId: lib.id,
          libraryName: lib.name,
          phase: 'discovering',
          processedBooks: 0,
          totalBooks: 0,
          currentBookTitle: null,
          scanningStartedAt: null,
        });
      }

      const res = await this.scanSingleLibrary(runId, lib, options, totals, updateProgress, signal);
      if (!res.ok) {
        if (res.status === 'cancelled') {
          librariesScanned.push(res.summary);
          for (const srcId of res.movedFromLibraryIds) movedFromLibraryIds.add(srcId);
          totals.booksAdded += res.counts.booksAdded;
          totals.booksUpdated += res.counts.booksUpdated;
          totals.booksMissing += res.counts.booksMissing;
          totals.tracksScanned += res.counts.tracksScanned;
          totals.tracksSkipped += res.counts.tracksSkipped;
          totals.tracksMoved += res.counts.tracksMoved;
          return finishRun({
            status: 'cancelled',
            ...totals,
          });
        }
        return finishRun({
          status: res.status,
          error: res.error,
          ...totals,
        });
      }
      librariesScanned.push(res.summary);
      for (const srcId of res.movedFromLibraryIds) movedFromLibraryIds.add(srcId);
      totals.booksAdded += res.counts.booksAdded;
      totals.booksUpdated += res.counts.booksUpdated;
      totals.booksMissing += res.counts.booksMissing;
      totals.tracksScanned += res.counts.tracksScanned;
      totals.tracksSkipped += res.counts.tracksSkipped;
      totals.tracksMoved += res.counts.tracksMoved;
    }

    return finishRun({
      status: 'completed',
      ...totals,
    });
  }

  private async scanSingleLibrary(
    runId: string,
    library: Library,
    options: ScanOptions,
    priorTotals: LibraryScanCounts,
    updateProgress: (patch: Partial<ScanProgressState>, emit?: boolean) => void,
    signal: AbortSignal
  ): Promise<LibraryScanResult> {
    return runScanSingleLibrary(
      {
        db: this.db,
        sqlite: this.sqlite,
        config: this.config,
        events: this.events,
        activeScans: this.activeScans,
        countActiveTracks: (bookId) => this.countActiveTracks(bookId),
        loadChapterSnapshot: (bookId) => this.loadChapterSnapshot(bookId),
      },
      runId,
      library,
      options,
      priorTotals,
      updateProgress,
      signal
    );
  }

  /**
   * Explicitly purges soft-deleted (missing_at IS NOT NULL) books & tracks.
   * When libraryId is provided, restricts pruning to that library.
   */
  pruneMissing(libraryId?: string): { booksPruned: number; tracksPruned: number } {
    return pruneMissingEntries(
      { config: this.config, db: this.db, sqlite: this.sqlite },
      libraryId
    );
  }

  /**
   * Explicitly purges a single soft-deleted (missing_at IS NOT NULL) book and its tracks.
   * Returns null if the book does not exist or is not marked missing.
   */
  pruneMissingBook(bookId: string): { booksPruned: number; tracksPruned: number } | null {
    return pruneMissingSingleBook(
      { config: this.config, db: this.db, sqlite: this.sqlite },
      bookId
    );
  }

  /**
   * Targeted re-scan of a single book on disk without walking the entire library.
   * Re-probes tracks (when rescanMetadata is true or file size/mtime changed),
   * refreshes cover art and sidecar metadata.json, and marks the book missing if absent.
   */
  async rescanBook(
    bookId: string,
    options: {
      rescanMetadata?: boolean;
      signal?: AbortSignal;
      onProgress?: (update: RescanBookProgressUpdate) => void;
    } = {}
  ): Promise<RescanBookResult> {
    return rescanSingleBook(
      {
        config: this.config,
        db: this.db,
        sqlite: this.sqlite,
        countActiveTracks: (id) => this.countActiveTracks(id),
        loadChapterSnapshot: (id) => this.loadChapterSnapshot(id),
      },
      bookId,
      options
    );
  }

  private countActiveTracks(bookId: string): number {
    return this.db
      .select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
      .all().length;
  }

  private loadChapterSnapshot(bookId: string): BookChapterSnapshot[] {
    const bookTracks = this.db
      .select({ id: tracks.id, durationSec: tracks.durationSec })
      .from(tracks)
      .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();
    const bookChapters = this.db
      .select({
        trackId: chapters.trackId,
        chapterIndex: chapters.chapterIndex,
        title: chapters.title,
        startSec: chapters.startSec,
        endSec: chapters.endSec,
      })
      .from(chapters)
      .where(eq(chapters.bookId, bookId))
      .all();
    return snapshotBookChapters(bookTracks, bookChapters);
  }

  /**
   * Targeted indexing of a single newly imported book folder without walking or
   * statting the rest of the library. If a book already exists at that path,
   * delegates to `rescanBook`.
   */
  async indexBookFolder(params: {
    libraryId: string;
    folderId: string;
    relativePath: string;
    signal?: AbortSignal;
  }): Promise<IndexBookFolderResult> {
    return indexBookFolderEntry(
      {
        config: this.config,
        db: this.db,
        sqlite: this.sqlite,
        rescanBook: (bookId, options) => this.rescanBook(bookId, options),
      },
      params
    );
  }
}
