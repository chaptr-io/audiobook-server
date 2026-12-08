import type { Database } from 'bun:sqlite';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, notInArray } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  type Book,
  bookmarks,
  books,
  chapters,
  type Library,
  libraries,
  libraryFolders,
  progress,
  type ScanRun,
  scanRunItems,
  scanRuns,
  type Track,
  tracks,
  users,
} from '../db/schema';
import { createConcurrencyLimiter } from '../lib/concurrency';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { computeFileFingerprint, generateId } from '../lib/crypto';
import { probeAudioFileFast as probeAudioFile } from '../lib/fast-probe';
import {
  createAbortError,
  extractAndResizeCover,
  isAbortError,
  type ProbeResult,
} from '../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshotFromProbe,
  isCachedFileMetadataFresh,
  parseCachedFileMetadataSnapshot,
  serializeCachedFileMetadataSnapshot,
} from '../lib/file-metadata-sync';
import { extractEmbeddedCoverBytes, inspectImageFile } from '../lib/image-info';
import { parseStringListJson, serializeStringListJson } from '../lib/metadata-utils';
import { compareTracks, naturalCompare } from '../lib/natural-sort';
import { isInsideRoot, isStrictlyInsideRoot } from '../lib/path-safety';
import {
  type SerializedBookSummary,
  serializeBookSummary,
  toCoverHashToken,
} from '../lib/serializers';
import { isStandaloneFileBook } from '../lib/series-folder';
import {
  readSidecarMetadataAsync,
  resolveSidecarMetadataPath,
  type SidecarMetadata,
  syncCachedCoverMtime,
  writeSidecarCoverFromBytesOrCache,
} from '../lib/sidecar';
import { isInternalTempName } from '../lib/temp-names';
import {
  type BookChapterSnapshot,
  type BookHistoryChange,
  chaptersSnapshotsEqual,
  recordBookDiff,
  recordBookHistory,
  snapshotBookChapters,
} from './book-history';
import type {
  EventBus,
  ScanActiveBookStage,
  ScanActiveBookState,
  ScanBookAction,
  ScanChangedBook,
  ScanLibrarySummary,
  ScanProgressState,
  ScanRecentBookState,
} from './events';
import { getBookRootDir, getTrackRootDir } from './libraries';
import { evaluateBooksOrganizationStatus } from './organizer';
import { archiveBooksUserData, restoreArchivedUserDataForBook } from './progress-archive';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  resolveCanonicalBookEntities,
  syncBookRelations,
} from './relations';
import {
  findExternalCover,
  resolveBookMetadata,
  resolveEffectiveChaptersForBook,
} from './scanner/metadata-resolver';
import {
  AUDIO_EXTENSIONS,
  areSequentialBookPartFiles,
  type BookGroup,
  COVER_EXTENSIONS,
  type DiscoveredFile,
  getMimeTypeForExt,
  groupFilesIntoBooks,
  type PreparedTrack,
  pathKey,
  runWithConcurrency,
  toPosixRelative,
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

export interface ScanOptions {
  libraryId?: string;
  triggeredBy?: string | null;
  triggerSource?: 'manual' | 'scheduled';
  force?: boolean;
}

interface BookScanCache {
  dirMtimeMs?: number | null;
  sidecarPath?: string | null;
  sidecarMtimeMs?: number | null;
}

function parseBookScanCache(raw: string | null | undefined): BookScanCache | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as BookScanCache) : null;
  } catch {
    return null;
  }
}

export interface ScanOutcome {
  alreadyRunning: boolean;
  run: ScanRun;
}

export interface StartScanResult {
  alreadyRunning: boolean;
  run: ScanRun;
  promise: Promise<ScanRun>;
}

export interface RescanBookProgressUpdate {
  stage: string;
  currentFile?: string | null;
  bookFraction?: number;
}

export interface RescanBookResult {
  ok: boolean;
  status: 'updated' | 'unchanged' | 'missing' | 'not_found' | 'error';
  tracksScanned: number;
  coverRefreshed: boolean;
  error?: string;
}

export interface IndexBookFolderResult {
  ok: boolean;
  bookId: string | null;
  tracksScanned: number;
  error?: string;
}

interface LibraryScanCounts {
  booksAdded: number;
  booksUpdated: number;
  booksMissing: number;
  tracksScanned: number;
  tracksSkipped: number;
  tracksMoved: number;
}

export type CancelScanOutcome =
  | { outcome: 'cancelled'; run: ScanRun }
  | { outcome: 'cancelling'; run: ScanRun }
  | { outcome: 'not_running'; run: ScanRun }
  | { outcome: 'not_found' };

type LibraryScanResult =
  | {
      ok: true;
      counts: LibraryScanCounts;
      movedFromLibraryIds: string[];
      summary: ScanLibrarySummary;
    }
  | {
      ok: false;
      status: 'cancelled';
      counts: LibraryScanCounts;
      movedFromLibraryIds: string[];
      summary: ScanLibrarySummary;
    }
  | { ok: false; status: 'aborted' | 'failed'; error: string };

interface ActiveScanEntry {
  runId: string;
  libraryId: string | null;
  promise: Promise<ScanRun>;
  progress: ScanProgressState;
  abortController: AbortController;
  cancelRequested: boolean;
}

const ALL_LIBRARIES_LOCK = '__all__';
const SCAN_BOOKS_BATCH_SIZE = 6;
const SCAN_BOOKS_FLUSH_INTERVAL_MS = 350;
const SCAN_PROGRESS_THROTTLE_MS = 250;
const SCAN_RECENT_BOOKS_LIMIT = 8;
export const MAX_INLINE_SCAN_ITEMS = 200;
export const MAX_RETAINED_SCAN_ITEM_RUNS = 25;

const SCAN_ACTION_SORT_ORDER: Record<ScanBookAction, number> = {
  updated: 0,
  missing: 1,
  added: 2,
};

function formatMetadataChangeReason(fields: string[]): string {
  if (fields.length <= 3) {
    return `Metadata (${fields.join(', ')})`;
  }
  return `Metadata (${fields.slice(0, 3).join(', ')} +${fields.length - 3})`;
}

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
    const rows = (
      libraryId
        ? this.db.select().from(scanRuns).where(eq(scanRuns.libraryId, libraryId)).all()
        : this.db.select().from(scanRuns).all()
    ).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return rows[0] ?? null;
  }

  getScanHistory(
    options: { libraryId?: string; status?: string; limit?: number; offset?: number } = {}
  ): {
    runs: Array<ScanRun & { libraryName: string | null; triggeredByUsername: string | null }>;
    total: number;
  } {
    const limit = Math.min(Math.max(1, options.limit ?? 30), 200);
    const offset = Math.max(0, options.offset ?? 0);

    let allRuns = this.db.select().from(scanRuns).all();
    if (options.libraryId) {
      allRuns = allRuns.filter((r) => r.libraryId === options.libraryId);
    }
    if (options.status) {
      allRuns = allRuns.filter((r) => r.status === options.status);
    }
    allRuns.sort((a, b) => b.startedAt.localeCompare(a.startedAt));

    const total = allRuns.length;
    const page = allRuns.slice(offset, offset + limit);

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
        this.executeScan(runId, targetLibraries, options, progress, abortController.signal)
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
    signal: AbortSignal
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
      this.events?.emitScanBooks({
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
        const cleanupTx = this.sqlite.transaction(() => {
          cleanupOrphanedEntities(this.db);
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
    const folders = this.db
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
      const existingBooks = this.db
        .select()
        .from(books)
        .where(eq(books.libraryId, library.id))
        .all();
      const existingBookIds = existingBooks.map((b) => b.id);
      const existingTracks =
        existingBookIds.length > 0
          ? this.db.select().from(tracks).where(inArray(tracks.bookId, existingBookIds)).all()
          : [];
      const activeExistingBooks = existingBooks.filter((b) => b.missingAt === null);
      const booksWithProgress = new Set(
        existingBookIds.length > 0
          ? this.db
              .select({ bookId: progress.bookId })
              .from(progress)
              .where(inArray(progress.bookId, existingBookIds))
              .all()
              .map((r) => r.bookId)
          : []
      );

      const allAudioFiles: DiscoveredFile[] = [];
      const bookGroups: BookGroup[] = [];
      const dirMtimeByPathKey = new Map<string, number>();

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
          metadataDirs,
          sidecarPathByLower,
          dirMtimeByRelPath,
        } = await walkAudioFiles(
          folder.fullPath,
          folder.id,
          folder.fullPath,
          signal,
          this.config.SCAN_WALK_CONCURRENCY,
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
        if (signal.aborted) {
          return finishCancelled();
        }

        for (const [relDir, mtimeMs] of dirMtimeByRelPath) {
          dirMtimeByPathKey.set(pathKey(folder.id, relDir), mtimeMs);
        }

        // 2a. Per-folder empty-mount guardrail
        if (audioFiles.length === 0 && activeInFolder.length > 0 && !options.force) {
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
            cueFilesByDir
          )
        );
      }

      if (signal.aborted) {
        return finishCancelled();
      }

      // 2b. Whole-library empty-mount guardrail
      if (allAudioFiles.length === 0 && activeExistingBooks.length > 0 && !options.force) {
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
      for (const t of existingTracks) {
        existingTracksByPath.set(pathKey(t.folderId, t.relativePath), t);
      }

      const discoveredPathSet = new Set(allAudioFiles.map((f) => pathKey(f.folderId, f.relPath)));

      // Candidate pool for moved/renamed track recovery: existing tracks NOT present at their old path
      const unmatchedByFingerprint = new Map<string, Track[]>();
      for (const t of existingTracks) {
        if (!discoveredPathSet.has(pathKey(t.folderId, t.relativePath))) {
          const list = unmatchedByFingerprint.get(t.fingerprint) ?? [];
          list.push(t);
          unmatchedByFingerprint.set(t.fingerprint, list);
        }
      }

      const discoveredBookPaths = new Set(
        bookGroups.map((g) => pathKey(g.folderId, g.bookRelPath))
      );

      const otherLibraryFingerprints = new Set<string>(
        this.db
          .selectDistinct({ fingerprint: tracks.fingerprint })
          .from(tracks)
          .innerJoin(books, eq(tracks.bookId, books.id))
          .where(ne(books.libraryId, library.id))
          .all()
          .map((row) => row.fingerprint)
      );

      const findCrossLibraryMovedTrack = (
        fingerprint: string
      ): { track: Track; book: Book } | null => {
        if (!otherLibraryFingerprints.has(fingerprint)) return null;
        const rows = this.db
          .select({ track: tracks, book: books })
          .from(tracks)
          .innerJoin(books, eq(tracks.bookId, books.id))
          .where(and(eq(tracks.fingerprint, fingerprint), ne(books.libraryId, library.id)))
          .all();

        for (const row of rows) {
          if (claimedTrackIds.has(row.track.id)) continue;
          const sourceLibId = row.book.libraryId;
          if (
            sourceLibId &&
            !this.activeScans.has(ALL_LIBRARIES_LOCK) &&
            this.activeScans.has(sourceLibId)
          ) {
            continue;
          }
          if (row.track.missingAt !== null) {
            return { track: row.track, book: row.book };
          }
          const oldRootDir = getTrackRootDir(this.db, this.config, row.track);
          const oldAbsPath = resolve(oldRootDir, row.track.relativePath);
          if (existsSync(oldRootDir) && !existsSync(oldAbsPath)) {
            return { track: row.track, book: row.book };
          }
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
        const hasProg = this.db
          .select({ bookId: progress.bookId })
          .from(progress)
          .where(eq(progress.bookId, crossMatch.book.id))
          .limit(1)
          .get();
        if (hasProg) {
          booksWithProgress.add(crossMatch.book.id);
        }
        return crossMatch.track;
      };

      const seenBookIds = new Set<string>();
      const seenTrackIds = new Set<string>();
      const claimedTrackIds = new Set<string>();
      const existingRelationsMap = loadBookRelationsMap(this.db);

      const totalBooks = bookGroups.length;
      const totalTracks = allAudioFiles.length;
      summaryTotalBooks = totalBooks;
      summaryDiscoveredDirs = discoveredDirsBase;
      summaryDiscoveredFiles = totalTracks;
      discoveryEndMs = Date.now();
      const bookWorkerCount = Math.min(
        this.config.SCAN_CONCURRENCY,
        Math.max(1, bookGroups.length)
      );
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
      const probeLimiter = createConcurrencyLimiter(this.config.SCAN_CONCURRENCY);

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
          this.config.SCAN_CONCURRENCY,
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
        let targetBook =
          existingBooksByPath.get(pathKey(group.folderId, group.bookRelPath)) ?? null;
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
          // Prefer preserving a book that already has listening progress
          const withProg = candidateBooks.find((c) => booksWithProgress.has(c.id));
          targetBook = withProg ?? candidateBooks[0]!;
          bookWasRenamed = true;
        }

        if (targetBook) {
          claimedBookIds.add(targetBook.id);
        }

        const isNewBook = targetBook === null;
        const bookId = targetBook?.id ?? generateId();

        const groupIsFolderBook = !AUDIO_EXTENSIONS.has(extname(group.bookRelPath).toLowerCase());
        const targetWasFileBook =
          targetBook !== null &&
          AUDIO_EXTENSIONS.has(extname(targetBook.relativePath).toLowerCase());
        const mergedIntoFolderBook = targetWasFileBook && groupIsFolderBook;
        const mergedStandaloneCandidates = groupIsFolderBook
          ? candidateBooks.filter(
              (c) =>
                c.id !== bookId &&
                AUDIO_EXTENSIONS.has(extname(c.relativePath).toLowerCase()) &&
                !booksWithProgress.has(c.id)
            )
          : [];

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
          firstTrack.title =
            probed.title ?? basename(firstTrack.filename, firstTrack.prep.file.ext);
          firstTrack.discNumber = probed.discNumber;
          firstTrack.trackNumber = probed.trackNumber;
          firstTrack.durationSec = probed.durationSec;
          firstTrack.codec = probed.codec;
          firstTrack.bitrate = probed.bitrate;
          anyProbed = true;
        }

        if (workerSignal.aborted) return;

        const totalDurationSec = trackPayloads.reduce((sum, t) => sum + t.durationSec, 0);

        setBookStage('chapters');
        const { chaptersToWriteByTrackId, chaptersChangedFromCue } =
          await resolveEffectiveChaptersForBook({
            db: this.db,
            group,
            trackPayloads,
            probeTrack: (absPath) =>
              probeLimiter.run(() => probeAudioFile(absPath, workerSignal), workerSignal, bookIdx),
          });

        if (workerSignal.aborted) return;

        // Stage 3: Cover art extraction/caching + optional sidecar read (concurrently, skipping absent sidecars)
        let coverPath = targetBook?.coverPath ?? null;
        let coverMime = targetBook?.coverMime ?? null;
        let coverHash = targetBook?.coverHash ?? null;
        let coverRefreshed = false;

        const cleanupNewCoverIfAborted = () => {
          if (isNewBook && coverRefreshed && coverPath) {
            try {
              rmSync(join(this.config.coversDir, coverPath), { force: true });
            } catch {
              // ignore cleanup failure
            }
            invalidateCoverThumbnail(this.config.coversDir, bookId);
          }
        };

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
              return null;
            }
          } catch {
            // Fall through to readSidecarMetadataAsync (handles missing/unreadable)
          }
          return readSidecarMetadataAsync(actualSidecarPath);
        })();

        const primaryTrackPayload = trackPayloads[0] ?? null;
        let sharedPrimaryEmbeddedCoverPromise: Promise<Uint8Array | null> | null = null;
        const getPrimaryEmbeddedCoverBytes = (): Promise<Uint8Array | null> => {
          if (!primaryTrackPayload?.prep.probe?.hasEmbeddedCover) {
            return Promise.resolve(null);
          }
          if (!sharedPrimaryEmbeddedCoverPromise) {
            sharedPrimaryEmbeddedCoverPromise = probeLimiter
              .run(
                () =>
                  extractEmbeddedCoverBytes(primaryTrackPayload.prep.file.absPath, workerSignal),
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

        const coverTask = async (): Promise<void> => {
          const cachedCoverAbsPath = coverPath ? join(this.config.coversDir, coverPath) : null;
          const cachedCoverFile = cachedCoverAbsPath ? Bun.file(cachedCoverAbsPath) : null;
          const coverFileOnDisk = cachedCoverFile ? await cachedCoverFile.exists() : false;

          const externalCover = findExternalCover(group, group.imagesByDir);
          let externalCoverIsNewer = false;
          let externalCoverMtimeMs: number | undefined;
          if (externalCover) {
            if (!coverFileOnDisk || !cachedCoverAbsPath) {
              externalCoverIsNewer = true;
            } else {
              try {
                externalCoverMtimeMs = (await stat(externalCover)).mtimeMs;
                const cachedMtime = statSync(cachedCoverAbsPath).mtimeMs;
                if (externalCoverMtimeMs > cachedMtime) {
                  externalCoverIsNewer = true;
                }
              } catch {
                // ignore stat error
              }
            }
          }

          const shouldRefreshCover =
            !coverFileOnDisk || anyProbed || mergedIntoFolderBook || externalCoverIsNewer;

          if (shouldRefreshCover) {
            const embeddedTrack = trackPayloads.find((t) => t.prep.probe?.hasEmbeddedCover);
            const coverSource = externalCover ?? embeddedTrack?.prep.file.absPath ?? null;

            if (coverSource) {
              if (workerSignal.aborted) {
                throw createAbortError('Library scan cancelled');
              }
              const coverFilename = `${bookId}.jpg`;
              const destPath = join(this.config.coversDir, coverFilename);
              const preExtractedBytes =
                primaryTrackPayload && coverSource === primaryTrackPayload.prep.file.absPath
                  ? await getPrimaryEmbeddedCoverBytes()
                  : null;
              const ok = await probeLimiter.run(
                () => extractAndResizeCover(coverSource, destPath, workerSignal, preExtractedBytes),
                workerSignal,
                bookIdx
              );
              if (ok) {
                if (externalCover && coverSource === externalCover) {
                  if (externalCoverMtimeMs === undefined) {
                    externalCoverMtimeMs = (await stat(externalCover).catch(() => null))?.mtimeMs;
                  }
                  syncCachedCoverMtime(destPath, externalCover, externalCoverMtimeMs);
                } else {
                  const writtenSidecar = writeSidecarCoverFromBytesOrCache({
                    audiobooksDir: group.folderFullPath,
                    bookRelativePath: group.bookRelPath,
                    rawBytes: preExtractedBytes,
                    cachedCoverPath: destPath,
                  });
                  if (writtenSidecar && !group.isSingleFile) {
                    try {
                      dirMtimeByPathKey.set(
                        pathKey(group.folderId, group.bookRelPath),
                        statSync(dirname(writtenSidecar)).mtimeMs
                      );
                    } catch {
                      // ignore stat error
                    }
                  }
                }
                invalidateCoverThumbnail(this.config.coversDir, bookId);
                const cachedMeta = inspectImageFile(destPath);
                coverPath = coverFilename;
                coverMime = cachedMeta?.mimeType ?? 'image/jpeg';
                coverHash = toCoverHashToken(cachedMeta?.sha256);
                coverRefreshed = true;
              }
            }
          } else if (!externalCover && coverFileOnDisk && cachedCoverAbsPath) {
            const writtenSidecar = writeSidecarCoverFromBytesOrCache({
              audiobooksDir: group.folderFullPath,
              bookRelativePath: group.bookRelPath,
              cachedCoverPath: cachedCoverAbsPath,
            });
            if (writtenSidecar && !group.isSingleFile) {
              try {
                dirMtimeByPathKey.set(
                  pathKey(group.folderId, group.bookRelPath),
                  statSync(dirname(writtenSidecar)).mtimeMs
                );
              } catch {
                // ignore stat error
              }
            }
          }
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
        const usePathFallback = library.usePathFallback ?? true;
        const probesInOrder = trackPayloads
          .map((t) => t.prep.probe)
          .filter((p): p is ProbeResult => p !== null);

        const existingRel = targetBook ? existingRelationsMap.get(targetBook.id) : undefined;

        const resolvedMeta = resolveBookMetadata({
          group,
          probes: probesInOrder,
          sidecar,
          targetBook,
          existingRel,
          isNewBook,
          usePathFallback,
        });
        const canonicalEntities = resolveCanonicalBookEntities(this.db, {
          authors: resolvedMeta.finalAuthors,
          narrators: resolvedMeta.finalNarrators,
          series: resolvedMeta.finalSeriesList,
        });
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
          finalMatchedSource,
          finalMatchedMethod,
          finalMatchedAt,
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
          if (
            finalMatchedSource !== targetBook.matchedSource ||
            finalMatchedMethod !== targetBook.matchedMethod ||
            finalMatchedAt !== targetBook.matchedAt
          ) {
            changedMetadataFields.push('match status');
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

        const anyChanged =
          isNewBook ||
          bookWasRenamed ||
          movedFromOtherLibrary ||
          anyProbed ||
          coverRefreshed ||
          metadataChanged ||
          anyTrackMoved ||
          wasRestored ||
          chaptersChangedFromCue;

        const updateReasons: string[] = [];
        let metadataReason: string | null = null;
        if (!isNewBook && anyChanged) {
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
          if (chaptersChangedFromCue) {
            updateReasons.push('Chapters updated from .cue');
          }
        }

        // Per-book atomic SQLite transaction
        if (workerSignal.aborted) {
          cleanupNewCoverIfAborted();
          return;
        }
        const bookNowIso = new Date().toISOString();
        const writeBookTx = this.sqlite.transaction(() => {
          if (isNewBook) {
            this.db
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
                durationSec: totalDurationSec,
                relativePath: group.bookRelPath,
                isSingleFile: group.isSingleFile,
                coverPath,
                coverMime,
                coverHash,
                fileMetadataJson,
                scanCacheJson: JSON.stringify({
                  dirMtimeMs: group.isSingleFile
                    ? null
                    : (dirMtimeByPathKey.get(pathKey(group.folderId, group.bookRelPath)) ?? null),
                  sidecarPath: actualSidecarPath,
                  sidecarMtimeMs: currentSidecarMtimeMs,
                } satisfies BookScanCache),
                matchedSource: finalMatchedSource,
                matchedMethod: finalMatchedMethod,
                matchedAt: finalMatchedAt,
                loudnessI: finalLoudnessI,
                loudnessTp: finalLoudnessTp,
                loudnessLra: finalLoudnessLra,
                loudnessAnalyzedAt: finalLoudnessAnalyzedAt,
                missingAt: null,
                createdAt: bookNowIso,
                updatedAt: bookNowIso,
              })
              .run();
          } else {
            this.db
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
                durationSec: totalDurationSec,
                relativePath: group.bookRelPath,
                isSingleFile: group.isSingleFile,
                coverPath,
                coverMime,
                coverHash,
                fileMetadataJson,
                scanCacheJson: JSON.stringify({
                  dirMtimeMs: group.isSingleFile
                    ? null
                    : (dirMtimeByPathKey.get(pathKey(group.folderId, group.bookRelPath)) ?? null),
                  sidecarPath: actualSidecarPath,
                  sidecarMtimeMs: currentSidecarMtimeMs,
                } satisfies BookScanCache),
                matchedSource: finalMatchedSource,
                matchedMethod: finalMatchedMethod,
                matchedAt: finalMatchedAt,
                loudnessI: finalLoudnessI,
                loudnessTp: finalLoudnessTp,
                loudnessLra: finalLoudnessLra,
                loudnessAnalyzedAt: finalLoudnessAnalyzedAt,
                missingAt: null,
                updatedAt: anyChanged ? bookNowIso : targetBook!.updatedAt,
              })
              .where(eq(books.id, bookId))
              .run();
          }

          if (isNewBook || anyProbed || metadataChanged || relationsMissing) {
            syncBookRelations(
              this.db,
              bookId,
              {
                authors: finalAuthors,
                narrators: finalNarrators,
                series: finalSeriesList,
              },
              bookNowIso
            );
          }

          for (let idx = 0; idx < trackPayloads.length; idx++) {
            const tp = trackPayloads[idx]!;
            const trackBookChanged =
              tp.prep.existingTrack !== null && tp.prep.existingTrack.bookId !== bookId;
            if (tp.prep.existingTrack) {
              this.db
                .update(tracks)
                .set({
                  bookId,
                  folderId: group.folderId,
                  relativePath: tp.relativePath,
                  filename: tp.filename,
                  title: tp.title,
                  trackIndex: idx,
                  discNumber: tp.discNumber,
                  trackNumber: tp.trackNumber,
                  durationSec: tp.durationSec,
                  sizeBytes: tp.sizeBytes,
                  mtimeMs: tp.mtimeMs,
                  fingerprint: tp.fingerprint,
                  mimeType: tp.mimeType,
                  codec: tp.codec,
                  bitrate: tp.bitrate,
                  missingAt: null,
                  updatedAt:
                    tp.prep.wasSkipped &&
                    !tp.prep.wasMoved &&
                    !trackBookChanged &&
                    tp.prep.existingTrack.trackIndex === idx &&
                    tp.prep.existingTrack.missingAt === null
                      ? tp.prep.existingTrack.updatedAt
                      : bookNowIso,
                })
                .where(eq(tracks.id, tp.id))
                .run();
            } else {
              this.db
                .insert(tracks)
                .values({
                  id: tp.id,
                  bookId,
                  folderId: group.folderId,
                  relativePath: tp.relativePath,
                  filename: tp.filename,
                  title: tp.title,
                  trackIndex: idx,
                  discNumber: tp.discNumber,
                  trackNumber: tp.trackNumber,
                  durationSec: tp.durationSec,
                  sizeBytes: tp.sizeBytes,
                  mtimeMs: tp.mtimeMs,
                  fingerprint: tp.fingerprint,
                  mimeType: tp.mimeType,
                  codec: tp.codec,
                  bitrate: tp.bitrate,
                  missingAt: null,
                  createdAt: bookNowIso,
                  updatedAt: bookNowIso,
                })
                .run();
            }

            // Replace chapters whenever a track was probed or updated from .cue, or re-parent them if the track moved books
            const nextChapters = chaptersToWriteByTrackId.get(tp.id);
            if (nextChapters !== undefined) {
              this.db.delete(chapters).where(eq(chapters.trackId, tp.id)).run();
              if (nextChapters.length > 0) {
                this.db
                  .insert(chapters)
                  .values(
                    nextChapters.map((ch) => ({
                      id: generateId(),
                      bookId,
                      trackId: tp.id,
                      chapterIndex: ch.index,
                      title: ch.title,
                      startSec: ch.startSec,
                      endSec: ch.endSec,
                    }))
                  )
                  .run();
              }
            } else if (trackBookChanged) {
              this.db.update(chapters).set({ bookId }).where(eq(chapters.trackId, tp.id)).run();
            }
          }

          if (isNewBook) {
            restoreArchivedUserDataForBook(
              this.db,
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

          // Clean up empty standalone book records whose tracks were absorbed into this folder book
          for (const absorbed of mergedStandaloneCandidates) {
            const remainingTrack = this.db
              .select({ id: tracks.id })
              .from(tracks)
              .where(eq(tracks.bookId, absorbed.id))
              .get();
            if (!remainingTrack) {
              this.db
                .update(bookmarks)
                .set({ bookId })
                .where(eq(bookmarks.bookId, absorbed.id))
                .run();
              this.db.delete(books).where(eq(books.id, absorbed.id)).run();
              absorbedBookIds.add(absorbed.id);
            }
          }

          if (isNewBook || anyChanged) {
            this.db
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

        const beforeBook = !isNewBook
          ? this.db.select().from(books).where(eq(books.id, bookId)).get()
          : undefined;
        const beforeChapters = beforeBook && anyChanged ? this.loadChapterSnapshot(bookId) : null;
        const beforeTrackCount = beforeBook && anyChanged ? this.countActiveTracks(bookId) : null;
        writeBookTx();
        if (isNewBook) {
          const addedBook = this.db.select().from(books).where(eq(books.id, bookId)).get();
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
          recordBookHistory(this.db, {
            bookId,
            action: 'scan_add',
            source: 'scanner',
            changes: addChanges,
            scanRunId: runId,
            recordIfEmpty: true,
          });
        } else if (beforeBook && anyChanged) {
          const afterBook = this.db.select().from(books).where(eq(books.id, bookId)).get();
          if (afterBook) {
            const extraChanges: BookHistoryChange[] = [];
            if (beforeTrackCount !== null) {
              const afterTrackCount = this.countActiveTracks(bookId);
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
              const afterChapters = this.loadChapterSnapshot(bookId);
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
            recordBookDiff(this.db, {
              before: beforeBook,
              after: afterBook,
              action: beforeBook.missingAt ? 'scan_restore' : 'scan_update',
              source: 'scanner',
              scanRunId: runId,
              recordIfEmpty: true,
              extraChanges,
            });
          }
        }
        if (movedFromOtherLibrary && sourceLibraryId) {
          movedFromLibraryIds.add(sourceLibraryId);
        }

        // Remove cached cover files of any absorbed standalone book rows
        for (const absorbed of mergedStandaloneCandidates) {
          if (
            absorbedBookIds.has(absorbed.id) &&
            absorbed.coverPath &&
            absorbed.coverPath !== coverPath
          ) {
            try {
              rmSync(join(this.config.coversDir, absorbed.coverPath), { force: true });
            } catch {
              // ignore cleanup failure
            }
            invalidateCoverThumbnail(this.config.coversDir, absorbed.id);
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
        if (chaptersChangedFromCue) chaptersUpdated++;
        if (sidecar !== null) sidecarsRead++;

        let flushedBooksThisStep = false;
        if (this.events && (isNewBook || anyChanged)) {
          const savedBook = this.db.select().from(books).where(eq(books.id, bookId)).get();
          if (savedBook) {
            const savedRelMap = loadBookRelationsMap(this.db, [bookId]);
            const savedRel = savedRelMap.get(bookId);
            const orgStatusMap = evaluateBooksOrganizationStatus(this.db, [savedBook], savedRelMap);
            pendingBooks.push(
              serializeBookSummary(savedBook, null, savedRel, orgStatusMap.get(bookId) ?? null)
            );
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
      let booksMissing = 0;
      const markedMissingBooks: Book[] = [];
      const markMissingTx = this.sqlite.transaction(() => {
        for (const t of existingTracks) {
          if (!seenTrackIds.has(t.id) && t.missingAt === null) {
            this.db
              .update(tracks)
              .set({ missingAt: nowIso, updatedAt: nowIso })
              .where(eq(tracks.id, t.id))
              .run();
            tracksMissing++;
          }
        }
        for (const b of existingBooks) {
          if (!seenBookIds.has(b.id) && !absorbedBookIds.has(b.id) && b.missingAt === null) {
            this.db
              .update(books)
              .set({ missingAt: nowIso, updatedAt: nowIso })
              .where(eq(books.id, b.id))
              .run();
            this.db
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
            booksMissing++;
          }
        }
        if (absorbedBookIds.size > 0 || booksUpdated > 0) {
          cleanupOrphanedEntities(this.db);
        }
      });
      markMissingTx();
      for (const b of markedMissingBooks) {
        const afterMissing = this.db.select().from(books).where(eq(books.id, b.id)).get();
        if (afterMissing) {
          recordBookDiff(this.db, {
            before: b,
            after: afterMissing,
            action: 'scan_missing',
            source: 'scanner',
            scanRunId: runId,
            recordIfEmpty: true,
          });
        }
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

  /**
   * Explicitly purges soft-deleted (missing_at IS NOT NULL) books & tracks.
   * When libraryId is provided, restricts pruning to that library.
   */
  pruneMissing(libraryId?: string): { booksPruned: number; tracksPruned: number } {
    const missingBooks = this.db
      .select()
      .from(books)
      .where(
        libraryId
          ? and(eq(books.libraryId, libraryId), isNotNull(books.missingAt), isNull(books.trashedAt))
          : and(isNotNull(books.missingAt), isNull(books.trashedAt))
      )
      .all();

    const nonTrashedBookIds = this.db
      .select({ id: books.id })
      .from(books)
      .where(
        libraryId
          ? and(eq(books.libraryId, libraryId), isNull(books.trashedAt))
          : isNull(books.trashedAt)
      )
      .all()
      .map((b) => b.id);

    const missingTracks =
      nonTrashedBookIds.length > 0
        ? this.db
            .select()
            .from(tracks)
            .where(and(inArray(tracks.bookId, nonTrashedBookIds), isNotNull(tracks.missingAt)))
            .all()
        : [];

    const missingBookIds = missingBooks.map((b) => b.id);
    const missingTrackIds = missingTracks.map((t) => t.id);

    const tx = this.sqlite.transaction(() => {
      if (missingTrackIds.length > 0) {
        this.db.delete(tracks).where(inArray(tracks.id, missingTrackIds)).run();
      }
      if (missingBookIds.length > 0) {
        archiveBooksUserData(this.db, missingBookIds);
        this.db.delete(books).where(inArray(books.id, missingBookIds)).run();
      }
      cleanupOrphanedEntities(this.db);
    });
    tx();

    // Clean up cached cover files for pruned books
    for (const b of missingBooks) {
      if (b.coverPath) {
        try {
          rmSync(join(this.config.coversDir, b.coverPath), { force: true });
        } catch {
          // ignore cleanup failure
        }
      }
      invalidateCoverThumbnail(this.config.coversDir, b.id);
    }

    // Recompute duration for any active book that had missing tracks pruned
    const activeBooks = this.db
      .select()
      .from(books)
      .where(
        libraryId
          ? and(eq(books.libraryId, libraryId), isNull(books.missingAt))
          : isNull(books.missingAt)
      )
      .all();
    for (const b of activeBooks) {
      const activeTracks = this.db.select().from(tracks).where(eq(tracks.bookId, b.id)).all();
      const total = activeTracks.reduce((sum, t) => sum + t.durationSec, 0);
      if (Math.abs(total - b.durationSec) > 0.01) {
        this.db
          .update(books)
          .set({ durationSec: total, updatedAt: new Date().toISOString() })
          .where(eq(books.id, b.id))
          .run();
      }
    }

    return {
      booksPruned: missingBooks.length,
      tracksPruned: missingTracks.length,
    };
  }

  /**
   * Explicitly purges a single soft-deleted (missing_at IS NOT NULL) book and its tracks.
   * Returns null if the book does not exist or is not marked missing.
   */
  pruneMissingBook(bookId: string): { booksPruned: number; tracksPruned: number } | null {
    const book = this.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNotNull(books.missingAt), isNull(books.trashedAt)))
      .get();

    if (!book) {
      return null;
    }

    const bookTracks = this.db
      .select({ id: tracks.id })
      .from(tracks)
      .where(eq(tracks.bookId, bookId))
      .all();

    const tx = this.sqlite.transaction(() => {
      archiveBooksUserData(this.db, [bookId]);
      this.db.delete(books).where(eq(books.id, bookId)).run();
      cleanupOrphanedEntities(this.db);
    });
    tx();

    if (book.coverPath) {
      try {
        rmSync(join(this.config.coversDir, book.coverPath), { force: true });
      } catch {
        // ignore cleanup failure
      }
    }
    invalidateCoverThumbnail(this.config.coversDir, book.id);

    return {
      booksPruned: 1,
      tracksPruned: bookTracks.length,
    };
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
    const rescanMetadata = options.rescanMetadata ?? true;
    const signal = options.signal;
    const onProgress = options.onProgress;
    if (signal?.aborted) {
      throw createAbortError('Re-scan cancelled');
    }
    const book = this.db.select().from(books).where(eq(books.id, bookId)).get();
    if (!book) {
      return {
        ok: false,
        status: 'not_found',
        tracksScanned: 0,
        coverRefreshed: false,
        error: 'Book not found',
      };
    }

    const rootDir = resolve(getBookRootDir(this.db, this.config, book));
    try {
      const rootStat = statSync(rootDir);
      if (!rootStat.isDirectory()) {
        return {
          ok: false,
          status: 'error',
          tracksScanned: 0,
          coverRefreshed: false,
          error: `Library folder is not a directory: ${rootDir}`,
        };
      }
    } catch {
      return {
        ok: false,
        status: 'error',
        tracksScanned: 0,
        coverRefreshed: false,
        error: `Library folder is missing or unreadable: ${rootDir}`,
      };
    }

    const absBookPath = resolve(rootDir, book.relativePath);
    if (!isInsideRoot(rootDir, absBookPath)) {
      return {
        ok: false,
        status: 'error',
        tracksScanned: 0,
        coverRefreshed: false,
        error: 'Book path escapes library root',
      };
    }

    const nowIso = new Date().toISOString();
    const folderId = book.folderId ?? '';
    const existingTracks = this.db.select().from(tracks).where(eq(tracks.bookId, book.id)).all();

    const isStandaloneFile =
      AUDIO_EXTENSIONS.has(extname(book.relativePath).toLowerCase()) &&
      isStandaloneFileBook(book.relativePath, {
        trackRelativePaths: existingTracks.map((t) => t.relativePath),
        absBookPath,
      });

    const markBookMissing = (): RescanBookResult => {
      const tx = this.sqlite.transaction(() => {
        this.db
          .update(books)
          .set({ missingAt: nowIso, updatedAt: nowIso })
          .where(eq(books.id, book.id))
          .run();
        this.db
          .update(tracks)
          .set({ missingAt: nowIso, updatedAt: nowIso })
          .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
          .run();
      });
      tx();
      const afterMissing = this.db.select().from(books).where(eq(books.id, book.id)).get();
      if (afterMissing) {
        recordBookDiff(this.db, {
          before: book,
          after: afterMissing,
          action: 'scan_missing',
          source: 'scanner',
          summary: 'Marked book as missing during rescan (files not found on disk)',
          recordIfEmpty: true,
        });
      }
      return {
        ok: true,
        status: 'missing',
        tracksScanned: 0,
        coverRefreshed: false,
      };
    };

    let group: BookGroup;
    try {
      onProgress?.({
        stage: 'Discovering book files',
        currentFile: null,
        bookFraction: 0.1,
      });
      if (isStandaloneFile) {
        if (!existsSync(absBookPath) || !statSync(absBookPath).isFile()) {
          return markBookMissing();
        }
        const stat = statSync(absBookPath);
        const relPath = toPosixRelative(rootDir, absBookPath);
        const dirRelPath = dirname(relPath) === '.' ? '' : dirname(relPath);
        const filename = basename(absBookPath);
        const ext = extname(filename).toLowerCase();

        const imagesByDir = new Map<string, string[]>();
        const cueFilesByDir = new Map<string, string[]>();
        const parentAbsDir = dirname(absBookPath);
        const expectedCueNameLower = `${basename(filename, ext).toLowerCase()}.cue`;
        try {
          const entries = readdirSync(parentAbsDir, { withFileTypes: true });
          const imgs: string[] = [];
          const cues: string[] = [];
          for (const entry of entries) {
            if (!entry.isFile() || entry.name.startsWith('.') || isInternalTempName(entry.name))
              continue;
            const entryExt = extname(entry.name).toLowerCase();
            if (COVER_EXTENSIONS.has(entryExt)) {
              imgs.push(join(parentAbsDir, entry.name));
            } else if (entry.name.toLowerCase() === expectedCueNameLower) {
              cues.push(join(parentAbsDir, entry.name));
            }
          }
          if (imgs.length > 0) {
            imagesByDir.set(dirRelPath, imgs);
          }
          if (cues.length > 0) {
            cueFilesByDir.set(dirRelPath, cues);
          }
        } catch {
          // ignore parent dir image scan error
        }

        group = {
          folderId,
          folderFullPath: rootDir,
          bookRelPath: relPath,
          isSingleFile: true,
          coverSearchDirs: [],
          files: [
            {
              folderId,
              folderFullPath: rootDir,
              absPath: absBookPath,
              relPath,
              dirRelPath,
              filename,
              ext,
              sizeBytes: stat.size,
              mtimeMs: Math.trunc(stat.mtimeMs),
            },
          ],
          imagesByDir,
          cueFilesByDir,
        };
      } else {
        if (!existsSync(absBookPath) || !statSync(absBookPath).isDirectory()) {
          return markBookMissing();
        }
        const { audioFiles, imagesByDir, cueFilesByDir, sidecarPathByLower } = await walkAudioFiles(
          rootDir,
          folderId,
          absBookPath,
          signal,
          this.config.SCAN_CONCURRENCY
        );
        if (audioFiles.length === 0) {
          return markBookMissing();
        }
        const searchDirs = new Set<string>([book.relativePath]);
        for (const f of audioFiles) {
          searchDirs.add(f.dirRelPath);
        }
        group = {
          folderId,
          folderFullPath: rootDir,
          bookRelPath: book.relativePath,
          isSingleFile: audioFiles.length === 1,
          coverSearchDirs: Array.from(searchDirs),
          files: audioFiles,
          imagesByDir,
          cueFilesByDir,
          sidecarPathByLower,
        };
      }
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        throw err;
      }
      return {
        ok: false,
        status: 'error',
        tracksScanned: 0,
        coverRefreshed: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const existingTracksByPath = new Map<string, Track>();
    const discoveredPathSet = new Set(group.files.map((f) => pathKey(f.folderId, f.relPath)));
    const unmatchedByFingerprint = new Map<string, Track[]>();
    for (const t of existingTracks) {
      existingTracksByPath.set(pathKey(t.folderId, t.relativePath), t);
      if (!discoveredPathSet.has(pathKey(t.folderId, t.relativePath))) {
        const list = unmatchedByFingerprint.get(t.fingerprint) ?? [];
        list.push(t);
        unmatchedByFingerprint.set(t.fingerprint, list);
      }
    }
    const claimedTrackIds = new Set<string>();

    const totalFiles = Math.max(1, group.files.length);
    let processedFiles = 0;

    const preparedTracks = await runWithConcurrency(
      group.files,
      this.config.SCAN_CONCURRENCY,
      async (file): Promise<PreparedTrack> => {
        if (signal?.aborted) {
          throw createAbortError('Re-scan cancelled');
        }
        onProgress?.({
          stage: 'Probing audio files',
          currentFile: file.filename,
          bookFraction: 0.15 + (processedFiles / totalFiles) * 0.7,
        });

        const finishFile = <T>(res: T): T => {
          processedFiles += 1;
          onProgress?.({
            stage: 'Probing audio files',
            currentFile: file.filename,
            bookFraction: 0.15 + (processedFiles / totalFiles) * 0.7,
          });
          return res;
        };

        const byPath = existingTracksByPath.get(pathKey(file.folderId, file.relPath));
        if (byPath) {
          if (
            !rescanMetadata &&
            byPath.sizeBytes === file.sizeBytes &&
            byPath.mtimeMs === file.mtimeMs
          ) {
            return finishFile({
              existingTrack: byPath,
              wasMoved: false,
              wasSkipped: true,
              file,
              fingerprint: byPath.fingerprint,
              probe: null,
            });
          }
          const [fingerprint, probe] = await Promise.all([
            computeFileFingerprint(file.absPath, file.sizeBytes),
            probeAudioFile(file.absPath, signal),
          ]);
          return finishFile({
            existingTrack: byPath,
            wasMoved: false,
            wasSkipped: false,
            file,
            fingerprint,
            probe,
          });
        }

        if (unmatchedByFingerprint.size === 0) {
          const [fingerprint, probe] = await Promise.all([
            computeFileFingerprint(file.absPath, file.sizeBytes),
            probeAudioFile(file.absPath, signal),
          ]);
          return finishFile({
            existingTrack: null,
            wasMoved: false,
            wasSkipped: false,
            file,
            fingerprint,
            probe,
          });
        }

        const fingerprint = await computeFileFingerprint(file.absPath, file.sizeBytes);
        const candidates = unmatchedByFingerprint.get(fingerprint) ?? [];
        const movedMatch = candidates.find((c) => !claimedTrackIds.has(c.id));
        if (movedMatch) {
          claimedTrackIds.add(movedMatch.id);
          const probe =
            rescanMetadata || movedMatch.sizeBytes !== file.sizeBytes || movedMatch.durationSec <= 0
              ? await probeAudioFile(file.absPath, signal)
              : null;
          return finishFile({
            existingTrack: movedMatch,
            wasMoved: true,
            wasSkipped: probe === null,
            file,
            fingerprint,
            probe,
          });
        }

        const probe = await probeAudioFile(file.absPath, signal);
        return finishFile({
          existingTrack: null,
          wasMoved: false,
          wasSkipped: false,
          file,
          fingerprint,
          probe,
        });
      }
    );

    onProgress?.({
      stage: 'Updating library metadata',
      currentFile: null,
      bookFraction: 0.9,
    });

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
      };
    });

    trackPayloads.sort(compareTracks);

    const totalDurationSec = trackPayloads.reduce((sum, t) => sum + t.durationSec, 0);
    const anyProbed = preparedTracks.some((p) => p.probe !== null);

    const { chaptersToWriteByTrackId, chaptersChangedFromCue } =
      await resolveEffectiveChaptersForBook({
        db: this.db,
        group,
        trackPayloads,
        probeTrack: (absPath) => probeAudioFile(absPath),
      });

    // Look up library path fallback setting
    const parentLibrary = book.libraryId
      ? this.db
          .select({
            usePathFallback: libraries.usePathFallback,
          })
          .from(libraries)
          .where(eq(libraries.id, book.libraryId))
          .get()
      : undefined;
    const usePathFallback = parentLibrary?.usePathFallback ?? true;

    // Refresh cover art
    let coverPath = book.coverPath;
    let coverMime = book.coverMime;
    let coverHash = book.coverHash;
    let coverRefreshed = false;

    const cachedCoverAbsPath = coverPath ? join(this.config.coversDir, coverPath) : null;
    const cachedCoverFile = cachedCoverAbsPath ? Bun.file(cachedCoverAbsPath) : null;
    const coverFileOnDisk = cachedCoverFile ? await cachedCoverFile.exists() : false;
    const externalCover = findExternalCover(group, group.imagesByDir);
    const embeddedTrack = trackPayloads.find((t) => t.prep.probe?.hasEmbeddedCover);
    const coverSource = externalCover ?? embeddedTrack?.prep.file.absPath ?? null;

    if (coverSource && (!coverFileOnDisk || anyProbed || rescanMetadata)) {
      const coverFilename = `${book.id}.jpg`;
      const destPath = join(this.config.coversDir, coverFilename);
      const ok = await extractAndResizeCover(coverSource, destPath);
      if (ok) {
        if (externalCover && coverSource === externalCover) {
          syncCachedCoverMtime(destPath, externalCover);
        } else {
          writeSidecarCoverFromBytesOrCache({
            audiobooksDir: group.folderFullPath,
            bookRelativePath: group.bookRelPath,
            cachedCoverPath: destPath,
          });
        }
        invalidateCoverThumbnail(this.config.coversDir, book.id);
        const cachedMeta = inspectImageFile(destPath);
        coverPath = coverFilename;
        coverMime = cachedMeta?.mimeType ?? 'image/jpeg';
        coverHash = toCoverHashToken(cachedMeta?.sha256);
        coverRefreshed = true;
      }
    } else if (!externalCover && coverFileOnDisk && cachedCoverAbsPath) {
      writeSidecarCoverFromBytesOrCache({
        audiobooksDir: group.folderFullPath,
        bookRelativePath: group.bookRelPath,
        cachedCoverPath: cachedCoverAbsPath,
      });
    }

    let fileMetadataJson: string | null = null;
    const primaryTrackPayload = trackPayloads[0] ?? null;
    if (primaryTrackPayload) {
      if (primaryTrackPayload.prep.probe) {
        let embeddedCoverBytes: Uint8Array | null = null;
        if (primaryTrackPayload.prep.probe.hasEmbeddedCover) {
          try {
            embeddedCoverBytes = await extractEmbeddedCoverBytes(
              primaryTrackPayload.prep.file.absPath
            );
          } catch {
            embeddedCoverBytes = null;
          }
        }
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
        fileMetadataJson = serializeCachedFileMetadataSnapshot(snapshot);
      } else {
        const existingCached = parseCachedFileMetadataSnapshot(book.fileMetadataJson);
        if (
          isCachedFileMetadataFresh(existingCached, {
            id: primaryTrackPayload.id,
            sizeBytes: primaryTrackPayload.sizeBytes,
            mtimeMs: primaryTrackPayload.mtimeMs,
          })
        ) {
          fileMetadataJson = book.fileMetadataJson;
        }
      }
    }

    const probesInOrder = trackPayloads
      .map((t) => t.prep.probe)
      .filter((p): p is ProbeResult => p !== null);

    const sidecarPath = resolveSidecarMetadataPath(group.folderFullPath, group.bookRelPath);
    let sidecar: SidecarMetadata | null = null;
    if (sidecarPath) {
      if (group.sidecarPathByLower) {
        const actualSidecarPath = group.sidecarPathByLower.get(resolve(sidecarPath).toLowerCase());
        if (actualSidecarPath) {
          sidecar = await readSidecarMetadataAsync(actualSidecarPath);
        }
      } else {
        sidecar = await readSidecarMetadataAsync(sidecarPath);
      }
    }
    const existingRel = loadBookRelationsMap(this.db, [book.id]).get(book.id);

    const resolvedMeta = resolveBookMetadata({
      group,
      probes: probesInOrder,
      sidecar,
      targetBook: book,
      existingRel,
      isNewBook: false,
      usePathFallback,
    });
    const canonicalEntities = resolveCanonicalBookEntities(this.db, {
      authors: resolvedMeta.finalAuthors,
      narrators: resolvedMeta.finalNarrators,
      series: resolvedMeta.finalSeriesList,
    });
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
      finalMatchedSource,
      finalMatchedMethod,
      finalMatchedAt,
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

    const seenTrackIds = new Set(trackPayloads.map((tp) => tp.id));

    const writeTx = this.sqlite.transaction(() => {
      this.db
        .update(books)
        .set({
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
          durationSec: totalDurationSec,
          isSingleFile: group.isSingleFile,
          coverPath,
          coverMime,
          coverHash,
          fileMetadataJson,
          matchedSource: finalMatchedSource,
          matchedMethod: finalMatchedMethod,
          matchedAt: finalMatchedAt,
          loudnessI: finalLoudnessI,
          loudnessTp: finalLoudnessTp,
          loudnessLra: finalLoudnessLra,
          loudnessAnalyzedAt: finalLoudnessAnalyzedAt,
          missingAt: null,
          updatedAt: nowIso,
        })
        .where(eq(books.id, book.id))
        .run();

      syncBookRelations(
        this.db,
        book.id,
        {
          authors: finalAuthors,
          narrators: finalNarrators,
          series: finalSeriesList,
        },
        nowIso
      );

      for (let idx = 0; idx < trackPayloads.length; idx++) {
        const tp = trackPayloads[idx]!;
        if (tp.prep.existingTrack) {
          this.db
            .update(tracks)
            .set({
              bookId: book.id,
              folderId: book.folderId,
              relativePath: tp.relativePath,
              filename: tp.filename,
              title: tp.title,
              trackIndex: idx,
              discNumber: tp.discNumber,
              trackNumber: tp.trackNumber,
              durationSec: tp.durationSec,
              sizeBytes: tp.sizeBytes,
              mtimeMs: tp.mtimeMs,
              fingerprint: tp.fingerprint,
              mimeType: tp.mimeType,
              codec: tp.codec,
              bitrate: tp.bitrate,
              missingAt: null,
              updatedAt: nowIso,
            })
            .where(eq(tracks.id, tp.id))
            .run();
        } else {
          this.db
            .insert(tracks)
            .values({
              id: tp.id,
              bookId: book.id,
              folderId: book.folderId,
              relativePath: tp.relativePath,
              filename: tp.filename,
              title: tp.title,
              trackIndex: idx,
              discNumber: tp.discNumber,
              trackNumber: tp.trackNumber,
              durationSec: tp.durationSec,
              sizeBytes: tp.sizeBytes,
              mtimeMs: tp.mtimeMs,
              fingerprint: tp.fingerprint,
              mimeType: tp.mimeType,
              codec: tp.codec,
              bitrate: tp.bitrate,
              missingAt: null,
              createdAt: nowIso,
              updatedAt: nowIso,
            })
            .run();
        }

        const nextChapters = chaptersToWriteByTrackId.get(tp.id);
        if (nextChapters !== undefined) {
          this.db.delete(chapters).where(eq(chapters.trackId, tp.id)).run();
          if (nextChapters.length > 0) {
            this.db
              .insert(chapters)
              .values(
                nextChapters.map((ch) => ({
                  id: generateId(),
                  bookId: book.id,
                  trackId: tp.id,
                  chapterIndex: ch.index,
                  title: ch.title,
                  startSec: ch.startSec,
                  endSec: ch.endSec,
                }))
              )
              .run();
          }
        }
      }

      for (const oldTrack of existingTracks) {
        if (!seenTrackIds.has(oldTrack.id) && oldTrack.missingAt === null) {
          this.db
            .update(tracks)
            .set({ missingAt: nowIso, updatedAt: nowIso })
            .where(eq(tracks.id, oldTrack.id))
            .run();
        }
      }

      cleanupOrphanedEntities(this.db);
    });
    const beforeChapters = this.loadChapterSnapshot(book.id);
    const beforeTrackCount = this.countActiveTracks(book.id);
    writeTx();

    const afterBook = this.db.select().from(books).where(eq(books.id, book.id)).get();
    if (afterBook) {
      const afterChapters = this.loadChapterSnapshot(book.id);
      const afterTrackCount = this.countActiveTracks(book.id);
      const extraChanges: BookHistoryChange[] = [];
      if (beforeTrackCount !== afterTrackCount) {
        extraChanges.push({
          field: 'trackCount',
          before: beforeTrackCount,
          after: afterTrackCount,
          revertible: false,
        });
      }
      if (!chaptersSnapshotsEqual(beforeChapters, afterChapters)) {
        extraChanges.push({
          field: 'chapters',
          before: beforeChapters,
          after: afterChapters,
          revertible: true,
        });
      }
      const rescanReasons: string[] = [];
      if (book.missingAt) {
        rescanReasons.push('Restored');
      }
      const newTracksCount = preparedTracks.filter((p) => p.existingTrack === null).length;
      const reprobedExistingCount = preparedTracks.filter(
        (p) => p.existingTrack !== null && !p.wasSkipped
      ).length;
      const movedTracksCount = preparedTracks.filter((p) => p.wasMoved).length;
      if (movedTracksCount > 0) {
        rescanReasons.push(
          movedTracksCount === 1 ? 'Track file moved' : `${movedTracksCount} track files moved`
        );
      }
      if (newTracksCount > 0) {
        rescanReasons.push(newTracksCount === 1 ? '1 new track' : `${newTracksCount} new tracks`);
      }
      if (reprobedExistingCount > 0) {
        rescanReasons.push(
          reprobedExistingCount === 1
            ? 'Audio file re-probed'
            : `${reprobedExistingCount} audio files re-probed`
        );
      }
      if (coverRefreshed) {
        rescanReasons.push('Cover refreshed');
      }
      if (chaptersChangedFromCue) {
        rescanReasons.push('Chapters updated from .cue');
      }
      if (rescanReasons.length > 0) {
        extraChanges.push({
          field: 'scanReasons',
          before: null,
          after: rescanReasons,
          revertible: false,
        });
      }
      recordBookDiff(this.db, {
        before: book,
        after: afterBook,
        action: book.missingAt ? 'scan_restore' : 'scan_update',
        source: 'scanner',
        extraChanges,
        recordIfEmpty: anyProbed || coverRefreshed || chaptersChangedFromCue,
      });
    }

    const tracksScanned = preparedTracks.filter((p) => !p.wasSkipped).length;
    return {
      ok: true,
      status:
        anyProbed || coverRefreshed || sidecar !== null || chaptersChangedFromCue
          ? 'updated'
          : 'unchanged',
      tracksScanned,
      coverRefreshed,
    };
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
    const library = this.db
      .select()
      .from(libraries)
      .where(eq(libraries.id, params.libraryId))
      .get();
    if (!library) {
      return { ok: false, bookId: null, tracksScanned: 0, error: 'Library not found' };
    }

    const folder = this.db
      .select()
      .from(libraryFolders)
      .where(
        and(eq(libraryFolders.id, params.folderId), eq(libraryFolders.libraryId, params.libraryId))
      )
      .get();
    if (!folder) {
      return { ok: false, bookId: null, tracksScanned: 0, error: 'Library folder not found' };
    }

    const rootDir = resolve(folder.fullPath);
    const absBookPath = resolve(rootDir, params.relativePath);
    if (!isStrictlyInsideRoot(rootDir, absBookPath)) {
      return { ok: false, bookId: null, tracksScanned: 0, error: 'Book path escapes library root' };
    }

    try {
      if (!statSync(absBookPath).isDirectory()) {
        return {
          ok: false,
          bookId: null,
          tracksScanned: 0,
          error: `Imported path is not a directory: ${absBookPath}`,
        };
      }
    } catch {
      return {
        ok: false,
        bookId: null,
        tracksScanned: 0,
        error: `Imported folder not found: ${absBookPath}`,
      };
    }

    const bookRelPath = toPosixRelative(rootDir, absBookPath);
    const existing = this.db
      .select({ id: books.id })
      .from(books)
      .where(and(eq(books.folderId, folder.id), eq(books.relativePath, bookRelPath)))
      .get();
    if (existing) {
      const res = await this.rescanBook(existing.id, { rescanMetadata: true });
      return {
        ok: res.ok,
        bookId: existing.id,
        tracksScanned: res.tracksScanned,
        error: res.error,
      };
    }

    const { audioFiles, imagesByDir, cueFilesByDir, sidecarPathByLower } = await walkAudioFiles(
      rootDir,
      folder.id,
      absBookPath,
      params.signal,
      this.config.SCAN_CONCURRENCY
    );
    if (audioFiles.length === 0) {
      return {
        ok: false,
        bookId: null,
        tracksScanned: 0,
        error: 'No audio files found in imported folder',
      };
    }

    const group: BookGroup = {
      folderId: folder.id,
      folderFullPath: rootDir,
      bookRelPath,
      isSingleFile: audioFiles.length === 1,
      coverSearchDirs: Array.from(new Set([bookRelPath, ...audioFiles.map((f) => f.dirRelPath)])),
      files: audioFiles,
      imagesByDir,
      cueFilesByDir,
      sidecarPathByLower,
    };

    const preparedTracks = await runWithConcurrency(
      group.files,
      this.config.SCAN_CONCURRENCY,
      async (file): Promise<PreparedTrack> => {
        const [fingerprint, probe] = await Promise.all([
          computeFileFingerprint(file.absPath, file.sizeBytes, params.signal),
          probeAudioFile(file.absPath, params.signal),
        ]);
        return {
          existingTrack: null,
          wasMoved: false,
          wasSkipped: false,
          file,
          fingerprint,
          probe,
        };
      },
      params.signal
    );

    const trackPayloads = preparedTracks.map((prep) => {
      const probe = prep.probe;
      return {
        prep,
        id: generateId(),
        relativePath: prep.file.relPath,
        filename: prep.file.filename,
        title: probe?.title ?? basename(prep.file.filename, prep.file.ext),
        discNumber: probe?.discNumber ?? null,
        trackNumber: probe?.trackNumber ?? null,
        durationSec: probe?.durationSec ?? 0,
        sizeBytes: prep.file.sizeBytes,
        mtimeMs: prep.file.mtimeMs,
        fingerprint: prep.fingerprint,
        mimeType: getMimeTypeForExt(prep.file.ext),
        codec: probe?.codec ?? null,
        bitrate: probe?.bitrate ?? null,
      };
    });

    trackPayloads.sort(compareTracks);

    const totalDurationSec = trackPayloads.reduce((sum, t) => sum + t.durationSec, 0);

    const { chaptersToWriteByTrackId } = await resolveEffectiveChaptersForBook({
      db: this.db,
      group,
      trackPayloads,
      probeTrack: (absPath) => probeAudioFile(absPath, params.signal),
    });

    const bookId = generateId();
    const usePathFallback = library.usePathFallback ?? true;

    let coverPath: string | null = null;
    let coverMime: string | null = null;
    let coverHash: string | null = null;
    const externalCover = findExternalCover(group, group.imagesByDir);
    const embeddedTrack = trackPayloads.find((t) => t.prep.probe?.hasEmbeddedCover);
    const coverSource = externalCover ?? embeddedTrack?.prep.file.absPath ?? null;

    if (coverSource) {
      const coverFilename = `${bookId}.jpg`;
      const destPath = join(this.config.coversDir, coverFilename);
      const ok = await extractAndResizeCover(coverSource, destPath, params.signal);
      if (ok) {
        if (externalCover && coverSource === externalCover) {
          syncCachedCoverMtime(destPath, externalCover);
        } else {
          writeSidecarCoverFromBytesOrCache({
            audiobooksDir: group.folderFullPath,
            bookRelativePath: group.bookRelPath,
            cachedCoverPath: destPath,
          });
        }
        invalidateCoverThumbnail(this.config.coversDir, bookId);
        const cachedMeta = inspectImageFile(destPath);
        coverPath = coverFilename;
        coverMime = cachedMeta?.mimeType ?? 'image/jpeg';
        coverHash = toCoverHashToken(cachedMeta?.sha256);
      }
    }

    let fileMetadataJson: string | null = null;
    const primaryTrackPayload = trackPayloads[0] ?? null;
    if (primaryTrackPayload?.prep.probe) {
      let embeddedCoverBytes: Uint8Array | null = null;
      if (primaryTrackPayload.prep.probe.hasEmbeddedCover) {
        try {
          embeddedCoverBytes = await extractEmbeddedCoverBytes(
            primaryTrackPayload.prep.file.absPath,
            params.signal
          );
        } catch (err) {
          if (isAbortError(err) || params.signal?.aborted) throw err;
          embeddedCoverBytes = null;
        }
      }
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
      fileMetadataJson = serializeCachedFileMetadataSnapshot(snapshot);
    }

    const probesInOrder = trackPayloads
      .map((t) => t.prep.probe)
      .filter((p): p is ProbeResult => p !== null);

    const sidecarPath = resolveSidecarMetadataPath(group.folderFullPath, group.bookRelPath);
    let sidecar: SidecarMetadata | null = null;
    if (sidecarPath) {
      const actualSidecarPath = group.sidecarPathByLower?.get(resolve(sidecarPath).toLowerCase());
      if (actualSidecarPath) {
        sidecar = await readSidecarMetadataAsync(actualSidecarPath);
      } else {
        sidecar = await readSidecarMetadataAsync(sidecarPath);
      }
    }

    const resolvedMeta = resolveBookMetadata({
      group,
      probes: probesInOrder,
      sidecar,
      targetBook: null,
      existingRel: undefined,
      isNewBook: true,
      usePathFallback,
    });
    const canonicalEntities = resolveCanonicalBookEntities(this.db, {
      authors: resolvedMeta.finalAuthors,
      narrators: resolvedMeta.finalNarrators,
      series: resolvedMeta.finalSeriesList,
    });

    const nowIso = new Date().toISOString();
    const writeTx = this.sqlite.transaction(() => {
      this.db
        .insert(books)
        .values({
          id: bookId,
          libraryId: library.id,
          folderId: group.folderId,
          title: resolvedMeta.finalTitle,
          subtitle: resolvedMeta.finalSubtitle,
          author: canonicalEntities.authorSummary,
          narrator: canonicalEntities.narratorSummary,
          series: canonicalEntities.seriesSummary,
          seriesIndex: canonicalEntities.seriesIndexSummary,
          publisher: resolvedMeta.finalPublisher,
          description: resolvedMeta.finalDescription,
          publishedYear: resolvedMeta.finalPublishedYear,
          publishedDate: resolvedMeta.finalPublishedDate,
          genresJson: resolvedMeta.finalGenresJson,
          tagsJson: resolvedMeta.finalTagsJson,
          language: resolvedMeta.finalLanguage,
          asin: resolvedMeta.finalAsin,
          isbn: resolvedMeta.finalIsbn,
          explicit: resolvedMeta.finalExplicit,
          abridged: resolvedMeta.finalAbridged,
          durationSec: totalDurationSec,
          relativePath: group.bookRelPath,
          isSingleFile: group.isSingleFile,
          coverPath,
          coverMime,
          coverHash,
          fileMetadataJson,
          matchedSource: resolvedMeta.finalMatchedSource,
          matchedMethod: resolvedMeta.finalMatchedMethod,
          matchedAt: resolvedMeta.finalMatchedAt,
          loudnessI: resolvedMeta.finalLoudnessI,
          loudnessTp: resolvedMeta.finalLoudnessTp,
          loudnessLra: resolvedMeta.finalLoudnessLra,
          loudnessAnalyzedAt: resolvedMeta.finalLoudnessAnalyzedAt,
          missingAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      syncBookRelations(
        this.db,
        bookId,
        {
          authors: canonicalEntities.authors,
          narrators: canonicalEntities.narrators,
          series: canonicalEntities.series,
        },
        nowIso
      );

      for (let idx = 0; idx < trackPayloads.length; idx++) {
        const tp = trackPayloads[idx]!;
        this.db
          .insert(tracks)
          .values({
            id: tp.id,
            bookId,
            folderId: group.folderId,
            relativePath: tp.relativePath,
            filename: tp.filename,
            title: tp.title,
            trackIndex: idx,
            discNumber: tp.discNumber,
            trackNumber: tp.trackNumber,
            durationSec: tp.durationSec,
            sizeBytes: tp.sizeBytes,
            mtimeMs: tp.mtimeMs,
            fingerprint: tp.fingerprint,
            mimeType: tp.mimeType,
            codec: tp.codec,
            bitrate: tp.bitrate,
            missingAt: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run();

        const nextChapters = chaptersToWriteByTrackId.get(tp.id);
        if (nextChapters && nextChapters.length > 0) {
          this.db
            .insert(chapters)
            .values(
              nextChapters.map((ch) => ({
                id: generateId(),
                bookId,
                trackId: tp.id,
                chapterIndex: ch.index,
                title: ch.title,
                startSec: ch.startSec,
                endSec: ch.endSec,
              }))
            )
            .run();
        }
      }

      restoreArchivedUserDataForBook(
        this.db,
        {
          id: bookId,
          asin: resolvedMeta.finalAsin,
          isbn: resolvedMeta.finalIsbn,
          title: resolvedMeta.finalTitle,
          author: canonicalEntities.authorSummary,
          relativePath: group.bookRelPath,
          durationSec: totalDurationSec,
        },
        trackPayloads.map((tp, idx) => ({ id: tp.id, trackIndex: idx }))
      );
    });
    writeTx();

    return {
      ok: true,
      bookId,
      tracksScanned: trackPayloads.length,
    };
  }
}
