import type { Database } from 'bun:sqlite';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  type Author,
  authors,
  type Book,
  bookAuthors,
  bookSeries,
  books,
  type Series,
  series,
  tracks,
} from '../db/schema';
import { getInboxConfig } from '../lib/app-settings';
import {
  type AudibleBookMatch,
  type AudibleRegion,
  countReleasedMissingBooks,
  enrichAudibleCandidate,
  type FetchLike,
  fetchAudibleCoverImage,
  fetchRemoteImage,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
  inferPreferredLanguage,
  searchAudibleAuthorBooks,
  searchAudibleCatalog,
  searchAudibleSeriesBooks,
  searchAudnexusAuthors,
} from '../lib/audible';
import {
  buildQuickMatchSearchQueries,
  pickBestAudibleMatch,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
} from '../lib/audible-match';
import {
  detectSilenceChapters,
  type SilenceDetectOptions,
  type SilenceDetectResult,
} from '../lib/chapters';
import { createConcurrencyLimiter } from '../lib/concurrency';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { generateId } from '../lib/crypto';
import { createAbortError, extractAndResizeCover, isAbortError } from '../lib/ffprobe';
import {
  evaluateBookFileMetadataStatus,
  isCachedFileMetadataFresh,
  parseCachedFileMetadataSnapshot,
  probeTrackFileMetadataSnapshot,
  serializeCachedFileMetadataSnapshot,
} from '../lib/file-metadata-sync';
import { inspectImageFile } from '../lib/image-info';
import { analyzeBookLoudness } from '../lib/loudness';
import { formatMatchSourceLabel, isBookMatched } from '../lib/match-status';
import { searchExternalMetadataProvider } from '../lib/metadata-providers';
import {
  filterTranslatorAuthors,
  normalizeStringList,
  parseStringListJson,
  serializeStringListJson,
} from '../lib/metadata-utils';
import { toCoverHashToken } from '../lib/serializers';
import {
  resolveSidecarMetadataPath,
  writeSidecarCover,
  writeSidecarMetadata,
} from '../lib/sidecar';
import {
  BackupAlreadyRunningError,
  type CreateBackupOptions,
  type CreateBackupResult,
  createBackup,
} from './backup';
import { pickBestAudnexusAuthorMatch } from './batch/author-match';
import {
  type BatchCheckFileMetadataOptions,
  type BatchEmbedOptions,
  type BatchImportFileMetadataOptions,
  type BatchMatchAuthorsOptions,
  type BatchQuickMatchOptions,
  type BatchRescanOptions,
  type CancelBatchJobOutcome,
  isBatchJobActive,
  QUICK_MATCH_OVERWRITE_FIELDS,
  type QuickMatchOverwriteField,
  sleepAbortable,
} from './batch/types';
import { recordBookDiff, recordBookHistory } from './book-history';
import type { MetadataEmbedder } from './embedder';
import type { BatchJobItemResult, BatchJobKind, BatchJobState, EventBus } from './events';
import { importFileMetadataForBook } from './file-metadata-import';
import type { HardcoverSyncService } from './hardcover-sync';
import {
  executeInboxImportItem,
  type InboxStagedItem,
  InboxValidationError,
  scanInbox,
  validateInboxPath,
} from './inbox';
import { recordInboxHistory } from './inbox-history';
import { getBookRootDir, getTrackRootDir } from './libraries';
import {
  executeOrganizePlan,
  type InternalOrganizePlan,
  OrganizeValidationError,
} from './organizer';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from './relations';
import type { LibraryScanner } from './scanner';

export {
  type BatchCheckFileMetadataOptions,
  type BatchEmbedOptions,
  type BatchImportFileMetadataOptions,
  type BatchMatchAuthorsOptions,
  type BatchQuickMatchOptions,
  type BatchRescanOptions,
  type CancelBatchJobOutcome,
  QUICK_MATCH_OVERWRITE_FIELDS,
  type QuickMatchOverwriteField,
};

export type InboxScanResult = Awaited<ReturnType<typeof scanInbox>>;

const MAX_RETAINED_JOBS = 20;
const MAX_RETAINED_INBOX_SCANS = 5;
const TELEMETRY_EMIT_INTERVAL_MS = 200;

interface BatchQueueItem<TOptions> {
  id: string;
  options: TOptions;
}

interface ActiveBatchJobEntry {
  kind: BatchJobKind;
  promise: Promise<BatchJobState>;
  abortController: AbortController;
  cancelRequested: boolean;
  enqueue?: (ids: string[], options: unknown) => number;
}

export class BatchJobManager {
  private readonly jobs = new Map<string, BatchJobState>();
  private readonly activeJobs = new Map<string, ActiveBatchJobEntry>();
  private readonly organizingLibraryIds = new Set<string>();
  private readonly lastTelemetryEmitMs = new Map<string, number>();
  private readonly inboxScanResults = new Map<string, InboxScanResult>();
  private latestInboxScanJobId: string | null = null;
  private readonly silenceDetectResults = new Map<
    string,
    { bookId: string; result: SilenceDetectResult }
  >();
  private readonly backupResults = new Map<string, CreateBackupResult>();

  constructor(
    private readonly config: AppConfig,
    private readonly db: AppDatabase,
    private readonly sqlite: Database,
    private readonly scanner: LibraryScanner,
    private readonly embedder: MetadataEmbedder,
    private readonly events: EventBus,
    private readonly getFetchFn: () => FetchLike
  ) {}

  isOrganizingLibrary(libraryId?: string): boolean {
    if (!libraryId) {
      return this.organizingLibraryIds.size > 0;
    }
    return this.organizingLibraryIds.has(libraryId);
  }

  getOrganizingLibraryIds(): ReadonlySet<string> {
    return new Set(this.organizingLibraryIds);
  }

  listJobs(): BatchJobState[] {
    return Array.from(this.jobs.values())
      .map((j) => this.cloneJob(j))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  getActiveJobs(): BatchJobState[] {
    return Array.from(this.jobs.values())
      .filter((j) => isBatchJobActive(j.status))
      .map((j) => this.cloneJob(j))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  getJob(jobId: string): BatchJobState | null {
    const job = this.jobs.get(jobId);
    return job ? this.cloneJob(job) : null;
  }

  getSilenceDetectResult(jobId: string): { bookId: string; result: SilenceDetectResult } | null {
    return this.silenceDetectResults.get(jobId) ?? null;
  }

  getBackupResult(jobId: string): CreateBackupResult | null {
    return this.backupResults.get(jobId) ?? null;
  }

  getLatestSilenceDetectForBook(
    bookId: string
  ):
    | { status: 'running'; job: BatchJobState }
    | { status: 'completed'; jobId: string; result: SilenceDetectResult }
    | null {
    // Check for an active running/cancelling detect_silence job for this book first
    for (const job of this.jobs.values()) {
      if (
        job.kind === 'detect_silence' &&
        (job.status === 'running' || job.status === 'cancelling') &&
        job.currentBookId === bookId
      ) {
        return { status: 'running', job: this.cloneJob(job) };
      }
    }

    // Otherwise find the most recent completed result in insertion order
    let latest: { jobId: string; result: SilenceDetectResult } | null = null;
    for (const [jobId, entry] of this.silenceDetectResults.entries()) {
      if (entry.bookId === bookId) {
        latest = { jobId, result: entry.result };
      }
    }
    return latest ? { status: 'completed', jobId: latest.jobId, result: latest.result } : null;
  }

  clearSilenceDetectResultsForBook(bookId: string): void {
    for (const [jobId, entry] of this.silenceDetectResults.entries()) {
      if (entry.bookId === bookId) {
        this.silenceDetectResults.delete(jobId);
      }
    }
  }

  waitForJob(jobId: string): Promise<BatchJobState | null> {
    const active = this.activeJobs.get(jobId);
    if (active) return active.promise;
    return Promise.resolve(this.getJob(jobId));
  }

  async cancelJob(jobId: string, waitTimeoutMs = 5000): Promise<CancelBatchJobOutcome> {
    const entry = this.activeJobs.get(jobId);
    if (!entry) {
      const existing = this.jobs.get(jobId);
      if (existing) {
        return { outcome: 'not_running', job: this.cloneJob(existing) };
      }
      return { outcome: 'not_found' };
    }

    if (!entry.cancelRequested) {
      entry.cancelRequested = true;
      const job = this.jobs.get(jobId);
      if (job && job.status === 'running') {
        job.status = 'cancelling';
        this.events.emitBatchProgress(job);
      }
      entry.abortController.abort();
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const settled = await Promise.race([
      entry.promise.then((job) => ({ finished: true as const, job })),
      new Promise<{ finished: false }>((resolveTimeout) => {
        timer = setTimeout(() => resolveTimeout({ finished: false }), waitTimeoutMs);
      }),
    ]).finally(() => {
      if (timer !== null) clearTimeout(timer);
    });

    if (settled.finished) {
      return {
        outcome: settled.job.status === 'cancelled' ? 'cancelled' : 'not_running',
        job: settled.job,
      };
    }

    const current = this.getJob(jobId);
    if (!current) {
      return { outcome: 'not_found' };
    }
    return { outcome: 'cancelling', job: current };
  }

  startBatchEmbed(bookIds: string[], options: BatchEmbedOptions = {}): BatchJobState {
    const embedCover = options.embedCover ?? true;

    return this.launchQueueableJob('embed', bookIds, { embedCover }, (jobId, queue, signal) =>
      this.runSequentialJob(
        jobId,
        queue,
        async (bookId, book, jobSignal, itemOptions) => {
          if (!book || book.missingAt !== null) {
            return { status: 'failed', message: 'Book not found or missing' };
          }

          const start = this.embedder.startEmbed(bookId, {
            embedCover: itemOptions.embedCover,
            batchJobId: jobId,
            signal: jobSignal,
          });
          if (start.status === 'not_found') {
            return { status: 'failed', message: 'Book not found' };
          }
          if (start.status === 'no_tracks') {
            return { status: 'skipped', message: 'No active audio tracks' };
          }

          const finalEmbed = await this.embedder.waitForJob(bookId);
          if (jobSignal.aborted || finalEmbed?.status === 'cancelled') {
            throw createAbortError('Batch embed cancelled');
          }
          if (!finalEmbed || finalEmbed.status === 'failed') {
            return {
              status: 'failed',
              message: finalEmbed?.error ?? 'Metadata embed failed',
            };
          }

          return { status: 'succeeded', message: 'Metadata embedded' };
        },
        'book_updated',
        signal
      )
    );
  }

  startBatchRescan(bookIds: string[], options: BatchRescanOptions = {}): BatchJobState {
    const rescanMetadata = options.rescanMetadata ?? true;

    return this.launchQueueableJob('rescan', bookIds, { rescanMetadata }, (jobId, queue, signal) =>
      this.runSequentialJob(
        jobId,
        queue,
        async (bookId, book, jobSignal, itemOptions) => {
          if (!book) {
            return { status: 'failed', message: 'Book not found' };
          }
          const res = await this.scanner.rescanBook(bookId, {
            rescanMetadata: itemOptions.rescanMetadata,
            signal: jobSignal,
            onProgress: (update) => {
              const current = this.jobs.get(jobId);
              if (!current || current.currentBookId !== bookId) return;
              this.applyBookTelemetry(current, update);
            },
          });
          if (!res.ok) {
            return { status: 'failed', message: res.error ?? 'Re-scan failed' };
          }
          if (res.status === 'missing') {
            return { status: 'skipped', message: 'Files missing on disk (marked missing)' };
          }
          return {
            status: 'succeeded',
            message:
              res.tracksScanned > 0
                ? `Re-scanned ${res.tracksScanned} track${res.tracksScanned === 1 ? '' : 's'}`
                : 'Checked (no changes)',
          };
        },
        'scan',
        signal
      )
    );
  }

  startBatchImportFileMetadata(
    bookIds: string[],
    options: BatchImportFileMetadataOptions = {}
  ): BatchJobState {
    const writeSidecar = options.writeSidecar ?? true;
    const importCover = options.importCover ?? false;

    return this.launchQueueableJob(
      'import_file_metadata',
      bookIds,
      { writeSidecar, importCover },
      (jobId, queue, signal) =>
        this.runSequentialJob(
          jobId,
          queue,
          async (_bookId, book, jobSignal, itemOptions) => {
            if (!book || book.missingAt !== null) {
              return { status: 'failed', message: 'Book not found or missing' };
            }

            const res = await importFileMetadataForBook({
              db: this.db,
              sqlite: this.sqlite,
              config: this.config,
              book,
              options: {
                writeSidecar: itemOptions.writeSidecar,
                importCover: itemOptions.importCover,
                signal: jobSignal,
                onProgress: (update) => {
                  const current = this.jobs.get(jobId);
                  if (!current || current.currentBookId !== book.id) return;
                  this.applyBookTelemetry(current, update);
                },
              },
            });

            if (!res.ok) {
              return {
                status: 'failed',
                message: res.error ?? 'Failed to read audio file metadata',
              };
            }
            if (res.skippedReason) {
              return { status: 'skipped', message: res.skippedReason };
            }

            const parts: string[] = [];
            if (res.fieldsUpdated.length > 0) {
              parts.push(
                `imported ${res.fieldsUpdated.length} tag${res.fieldsUpdated.length === 1 ? '' : 's'}`
              );
            }
            if (res.coverUpdated) parts.push('updated cover');
            if (res.sidecarWritten) parts.push('wrote metadata.json');
            return {
              status: 'succeeded',
              message: parts.length > 0 ? parts.join(', ') : 'Metadata imported',
            };
          },
          'book_updated',
          signal
        )
    );
  }

  startBatchAnalyzeLoudness(bookIds: string[], options: { force?: boolean } = {}): BatchJobState {
    const force = options.force ?? false;

    return this.launchQueueableJob(
      'analyze_loudness',
      bookIds,
      { force },
      async (jobId, queue, signal) => {
        try {
          if (queue.length === 0) {
            const done = this.jobs.get(jobId)!;
            done.status = 'completed';
            done.percent = 100;
            done.finishedAt = new Date().toISOString();
            this.events.emitBatchProgress(done);
            return this.cloneJob(done);
          }

          // Yield once so the HTTP 202 response and initial toast SSE event flush immediately
          await new Promise<void>((r) => setTimeout(r, 0));

          const concurrency = Math.max(1, Math.min(2, this.config.SCAN_CONCURRENCY));
          const limiter = createConcurrencyLimiter(concurrency);
          const activeBookFractions = new Map<string, number>();
          let lastEmitAt = 0;
          let lastSkipEmitAt = 0;
          let consecutiveSkips = 0;
          let nextIdx = 0;
          let cancelled = false;

          const runWorker = async () => {
            while (!signal.aborted) {
              const idx = nextIdx++;
              if (idx >= queue.length) break;

              const queueItem = queue[idx]!;
              const bookId = queueItem.id;
              const itemForce = queueItem.options.force;
              const book = this.db.select().from(books).where(eq(books.id, bookId)).get();
              const title = book?.title ?? bookId;

              const current = this.jobs.get(jobId)!;
              current.currentBookId = bookId;
              current.currentBookTitle = title;
              current.percent = Math.round(
                (current.completedBooks / Math.max(1, queue.length)) * 100
              );

              let itemResult: BatchJobItemResult;
              try {
                if (!book || book.missingAt !== null || book.trashedAt !== null) {
                  itemResult = {
                    bookId,
                    title,
                    status: 'failed',
                    message: 'Book not found or missing',
                  };
                } else if (!itemForce && book.loudnessAnalyzedAt && book.loudnessI !== null) {
                  itemResult = {
                    bookId,
                    title,
                    status: 'skipped',
                    message: `${book.loudnessI.toFixed(1)} LUFS (already analyzed)`,
                  };
                } else {
                  this.events.emitBatchProgress(current);
                  const activeTracks = this.db
                    .select()
                    .from(tracks)
                    .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
                    .orderBy(asc(tracks.trackIndex))
                    .all();

                  if (activeTracks.length === 0) {
                    itemResult = {
                      bookId,
                      title,
                      status: 'skipped',
                      message: 'No active audio tracks',
                    };
                  } else {
                    const trackInputs: Array<{ path: string; durationSec: number }> = [];
                    for (const t of activeTracks) {
                      const trackRoot = resolve(getTrackRootDir(this.db, this.config, t));
                      const absTrackPath = resolve(trackRoot, t.relativePath);
                      if (absTrackPath === trackRoot || absTrackPath.startsWith(trackRoot + sep)) {
                        trackInputs.push({ path: absTrackPath, durationSec: t.durationSec });
                      }
                    }

                    if (trackInputs.length === 0) {
                      itemResult = {
                        bookId,
                        title,
                        status: 'failed',
                        message: 'Audio file path escapes library root',
                      };
                    } else {
                      this.applyBookTelemetry(current, {
                        stage: 'Analyzing loudness',
                        currentFile: activeTracks[0]?.filename ?? null,
                      });
                      let lastWindowIndex = -1;
                      const { measurement, error: loudnessError } = await limiter.run(() =>
                        analyzeBookLoudness(trackInputs, signal, (progress) => {
                          activeBookFractions.set(book.id, progress.overallFraction);
                          const now = Date.now();
                          const windowChanged = progress.windowIndex !== lastWindowIndex;
                          if (!windowChanged && now - lastEmitAt < 150) return;
                          lastEmitAt = now;
                          lastWindowIndex = progress.windowIndex;

                          let inFlightSum = 0;
                          for (const frac of activeBookFractions.values()) {
                            inFlightSum += frac;
                          }
                          const livePercent = Math.min(
                            99,
                            Math.round(
                              ((current.completedBooks + inFlightSum) / Math.max(1, queue.length)) *
                                100
                            )
                          );
                          current.currentBookId = bookId;
                          current.currentBookTitle = title;
                          current.percent = Math.max(current.percent, livePercent);
                          this.applyBookTelemetry(current, {
                            stage:
                              progress.totalWindows > 1
                                ? `Analyzing sample ${progress.windowIndex + 1}/${progress.totalWindows}`
                                : 'Analyzing loudness',
                            currentFile: basename(progress.filePath),
                          });
                          this.events.emitBatchProgress(current);
                        })
                      );
                      activeBookFractions.delete(book.id);
                      if (!measurement) {
                        itemResult = {
                          bookId,
                          title,
                          status: 'failed',
                          message: loudnessError || 'Could not measure loudness',
                        };
                      } else {
                        const nowIso = new Date().toISOString();
                        this.db
                          .update(books)
                          .set({
                            loudnessI: measurement.integratedLufs,
                            loudnessTp: measurement.truePeakDb,
                            loudnessLra: measurement.lra,
                            loudnessAnalyzedAt: nowIso,
                            updatedAt: nowIso,
                          })
                          .where(eq(books.id, book.id))
                          .run();

                        this.events.emitLibraryUpdated(
                          'book_updated',
                          book.id,
                          book.libraryId ?? undefined
                        );
                        itemResult = {
                          bookId,
                          title,
                          status: 'succeeded',
                          message: `${measurement.integratedLufs.toFixed(1)} LUFS (peak ${measurement.truePeakDb.toFixed(1)} dB)`,
                        };
                      }
                    }
                  }
                }
              } catch (err) {
                if (isAbortError(err) || signal.aborted) {
                  cancelled = true;
                  break;
                }
                itemResult = {
                  bookId,
                  title,
                  status: 'failed',
                  message: err instanceof Error ? err.message : String(err),
                };
              }

              const next = this.jobs.get(jobId)!;
              next.results.push(itemResult);
              next.completedBooks = next.results.length;
              if (itemResult.status === 'succeeded') next.succeededCount++;
              else if (itemResult.status === 'skipped') next.skippedCount++;
              else next.failedCount++;
              next.percent = Math.round((next.completedBooks / Math.max(1, queue.length)) * 100);
              if (itemResult.status === 'skipped') {
                consecutiveSkips++;
                const now = Date.now();
                if (now - lastSkipEmitAt >= 150) {
                  lastSkipEmitAt = now;
                  this.events.emitBatchProgress(next);
                }
                if (consecutiveSkips >= 25) {
                  consecutiveSkips = 0;
                  await new Promise<void>((r) => setTimeout(r, 0));
                }
              } else {
                consecutiveSkips = 0;
                this.events.emitBatchProgress(next);
              }
            }
          };

          await Promise.all(
            Array.from({ length: Math.min(concurrency, queue.length) }, () => runWorker())
          );

          if (signal.aborted && (this.jobs.get(jobId)?.completedBooks ?? 0) < queue.length) {
            cancelled = true;
          }

          const done = this.jobs.get(jobId)!;
          done.currentBookId = null;
          done.currentBookTitle = null;
          this.clearJobTelemetry(done);
          done.finishedAt = new Date().toISOString();
          if (cancelled) {
            done.status = 'cancelled';
            done.percent = Math.round((done.completedBooks / Math.max(1, queue.length)) * 100);
          } else {
            done.status = 'completed';
            done.percent = 100;
          }
          this.events.emitBatchProgress(done);

          return this.cloneJob(done);
        } catch (err) {
          const failed = this.jobs.get(jobId)!;
          failed.status = 'failed';
          failed.error = err instanceof Error ? err.message : String(err);
          failed.currentBookId = null;
          failed.currentBookTitle = null;
          this.clearJobTelemetry(failed);
          failed.finishedAt = new Date().toISOString();
          this.events.emitBatchProgress(failed);
          return this.cloneJob(failed);
        }
      }
    );
  }

  startBatchCheckFileMetadata(
    bookIds: string[],
    options: BatchCheckFileMetadataOptions = {}
  ): BatchJobState {
    const onlyUnchecked = options.onlyUnchecked ?? false;

    return this.launchQueueableJob(
      'check_file_metadata',
      bookIds,
      { onlyUnchecked },
      async (jobId, queue, signal) => {
        try {
          if (queue.length === 0) {
            const done = this.jobs.get(jobId)!;
            done.status = 'completed';
            done.percent = 100;
            done.finishedAt = new Date().toISOString();
            this.events.emitBatchProgress(done);
            return this.cloneJob(done);
          }

          const concurrency = Math.max(1, Math.min(4, this.config.SCAN_CONCURRENCY));
          const limiter = createConcurrencyLimiter(concurrency);
          let nextIdx = 0;
          let cancelled = false;

          const runWorker = async () => {
            while (!signal.aborted) {
              const idx = nextIdx++;
              if (idx >= queue.length) break;

              const queueItem = queue[idx]!;
              const bookId = queueItem.id;
              const itemOnlyUnchecked = queueItem.options.onlyUnchecked;
              const book = this.db.select().from(books).where(eq(books.id, bookId)).get();
              const title = book?.title ?? bookId;

              const current = this.jobs.get(jobId)!;
              current.currentBookId = bookId;
              current.currentBookTitle = title;
              current.percent = Math.round(
                (current.completedBooks / Math.max(1, queue.length)) * 100
              );
              this.events.emitBatchProgress(current);

              let itemResult: BatchJobItemResult;
              try {
                if (!book || book.missingAt !== null) {
                  itemResult = {
                    bookId,
                    title,
                    status: 'failed',
                    message: 'Book not found or missing',
                  };
                } else {
                  const primaryTrack = this.db
                    .select()
                    .from(tracks)
                    .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
                    .orderBy(asc(tracks.trackIndex))
                    .limit(1)
                    .get();

                  if (!primaryTrack) {
                    itemResult = {
                      bookId,
                      title,
                      status: 'skipped',
                      message: 'No active audio tracks',
                    };
                  } else {
                    const cached = parseCachedFileMetadataSnapshot(book.fileMetadataJson);
                    const needsCoverHashBackfill = book.coverPath !== null && !book.coverHash;
                    if (
                      itemOnlyUnchecked &&
                      !needsCoverHashBackfill &&
                      isCachedFileMetadataFresh(cached, primaryTrack)
                    ) {
                      itemResult = {
                        bookId,
                        title,
                        status: 'skipped',
                        message: 'Already checked',
                      };
                    } else {
                      const trackRoot = resolve(
                        getTrackRootDir(this.db, this.config, primaryTrack)
                      );
                      const absTrackPath = resolve(trackRoot, primaryTrack.relativePath);
                      if (absTrackPath !== trackRoot && !absTrackPath.startsWith(trackRoot + sep)) {
                        itemResult = {
                          bookId,
                          title,
                          status: 'failed',
                          message: 'Audio file path escapes library root',
                        };
                      } else {
                        this.applyBookTelemetry(current, {
                          stage: 'Checking audio tags',
                          currentFile: primaryTrack.filename,
                        });
                        const snapshot = await limiter.run(
                          () =>
                            probeTrackFileMetadataSnapshot({
                              absTrackPath,
                              track: primaryTrack,
                              isSingleFile: book.isSingleFile,
                              signal,
                            }),
                          signal
                        );

                        let nextCoverHash = book.coverHash;
                        if (needsCoverHashBackfill && book.coverPath) {
                          const cachedCoverMeta = inspectImageFile(
                            join(this.config.coversDir, book.coverPath)
                          );
                          if (cachedCoverMeta?.sha256) {
                            nextCoverHash = toCoverHashToken(cachedCoverMeta.sha256);
                          }
                        }

                        const serialized = serializeCachedFileMetadataSnapshot(snapshot);
                        this.db
                          .update(books)
                          .set({
                            fileMetadataJson: serialized,
                            ...(nextCoverHash !== book.coverHash
                              ? { coverHash: nextCoverHash }
                              : {}),
                          })
                          .where(eq(books.id, book.id))
                          .run();

                        const rel = loadBookRelationsMap(this.db, [book.id]).get(book.id);
                        const status = evaluateBookFileMetadataStatus(
                          {
                            ...book,
                            coverHash: nextCoverHash,
                            fileMetadataJson: serialized,
                          },
                          rel
                        );

                        const diffMsg = status.synced
                          ? 'In sync'
                          : `${status.diffCount} ${status.diffCount === 1 ? 'diff' : 'diffs'}: ${status.diffFields.slice(0, 4).join(', ')}${status.diffFields.length > 4 ? '…' : ''}`;

                        itemResult = {
                          bookId,
                          title,
                          status: 'succeeded',
                          message: diffMsg,
                        };
                      }
                    }
                  }
                }
              } catch (err) {
                if (isAbortError(err) || signal.aborted) {
                  cancelled = true;
                  break;
                }
                itemResult = {
                  bookId,
                  title,
                  status: 'failed',
                  message: err instanceof Error ? err.message : String(err),
                };
              }

              const next = this.jobs.get(jobId)!;
              next.results.push(itemResult);
              next.completedBooks = next.results.length;
              if (itemResult.status === 'succeeded') next.succeededCount++;
              else if (itemResult.status === 'skipped') next.skippedCount++;
              else next.failedCount++;
              next.percent = Math.round((next.completedBooks / Math.max(1, queue.length)) * 100);
              this.events.emitBatchProgress(next);
            }
          };

          await Promise.all(
            Array.from({ length: Math.min(concurrency, queue.length) }, () => runWorker())
          );

          if (signal.aborted && (this.jobs.get(jobId)?.completedBooks ?? 0) < queue.length) {
            cancelled = true;
          }

          const done = this.jobs.get(jobId)!;
          done.currentBookId = null;
          done.currentBookTitle = null;
          this.clearJobTelemetry(done);
          done.finishedAt = new Date().toISOString();
          if (cancelled) {
            done.status = 'cancelled';
            done.percent = Math.round((done.completedBooks / Math.max(1, queue.length)) * 100);
          } else {
            done.status = 'completed';
            done.percent = 100;
          }
          this.events.emitBatchProgress(done);

          if (done.succeededCount > 0) {
            this.events.emitLibraryUpdated('book_updated');
          }

          return this.cloneJob(done);
        } catch (err) {
          const failed = this.jobs.get(jobId)!;
          failed.status = 'failed';
          failed.currentBookId = null;
          failed.currentBookTitle = null;
          this.clearJobTelemetry(failed);
          failed.error = err instanceof Error ? err.message : String(err);
          failed.finishedAt = new Date().toISOString();
          this.events.emitBatchProgress(failed);
          return this.cloneJob(failed);
        } finally {
          this.lastTelemetryEmitMs.delete(jobId);
          this.activeJobs.delete(jobId);
        }
      }
    );
  }

  startBatchQuickMatch(bookIds: string[], options: BatchQuickMatchOptions = {}): BatchJobState {
    const resolvedOptions = {
      region: (options.region ?? 'us') as AudibleRegion,
      provider: options.provider ?? 'auto',
      overwriteFieldSet: new Set<QuickMatchOverwriteField>(
        (options.overwriteFields ?? false)
          ? (options.overwriteFieldList ?? QUICK_MATCH_OVERWRITE_FIELDS)
          : []
      ),
      overwriteCover: options.overwriteCover ?? false,
      skipMatched: options.skipMatched ?? true,
      skipIfAsin: options.skipIfAsin ?? false,
      writeSidecar: options.writeSidecar ?? true,
      excludeTranslators: options.excludeTranslators ?? true,
    };

    return this.launchQueueableJob(
      'quick_match',
      bookIds,
      resolvedOptions,
      (jobId, queue, signal) =>
        this.runSequentialJob(
          jobId,
          queue,
          async (bookId, book, jobSignal, itemOptions) => {
            const {
              region,
              provider,
              overwriteFieldSet,
              overwriteCover,
              skipMatched,
              skipIfAsin,
              writeSidecar,
              excludeTranslators,
            } = itemOptions;
            const canOverwrite = (field: QuickMatchOverwriteField): boolean =>
              overwriteFieldSet.has(field);

            if (jobSignal.aborted) {
              throw createAbortError('Quick match cancelled');
            }

            if (!book || book.missingAt !== null) {
              return { status: 'failed', message: 'Book not found or missing' };
            }

            if (skipMatched && isBookMatched(book)) {
              const sourceLabel = book.matchedSource
                ? formatMatchSourceLabel(book.matchedSource)
                : null;
              const methodLabel =
                book.matchedMethod === 'quick'
                  ? 'Quick Match'
                  : book.matchedMethod === 'manual'
                    ? 'Manual Match'
                    : null;
              const detail = [sourceLabel, methodLabel].filter(Boolean).join(' · ');
              return {
                status: 'skipped',
                message: detail ? `Already matched (${detail})` : 'Already matched',
              };
            }

            if (skipIfAsin && book.asin && book.asin.trim().length > 0) {
              return { status: 'skipped', message: `Already has ASIN (${book.asin})` };
            }

            const existingRel = loadBookRelationsMap(this.db, [bookId]).get(bookId);
            const existingAuthors =
              existingRel && existingRel.authors.length > 0
                ? existingRel.authors.map((a) => a.name)
                : splitNames(book.author);
            const existingNarrators =
              existingRel && existingRel.narrators.length > 0
                ? existingRel.narrators.map((n) => n.name)
                : splitNames(book.narrator);
            const existingSeries: SeriesEntryInput[] =
              existingRel && existingRel.seriesList.length > 0
                ? existingRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
                : book.series
                  ? [{ name: book.series, sequence: book.seriesIndex }]
                  : [];
            const existingGenres = parseStringListJson(book.genresJson);
            const existingTags = parseStringListJson(book.tagsJson);

            const bookTracks = this.db
              .select({ filename: tracks.filename })
              .from(tracks)
              .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
              .orderBy(asc(tracks.trackIndex))
              .all();
            const trackFilenames = bookTracks.map((t) => t.filename);

            const matchInput: QuickMatchBookInput = {
              title: book.title,
              subtitle: book.subtitle,
              author: book.author,
              authors: existingAuthors,
              narrator: book.narrator,
              narrators: existingNarrators,
              series: book.series,
              seriesIndex: book.seriesIndex,
              seriesList: existingSeries,
              publishedYear: book.publishedYear,
              durationSec: book.durationSec,
              asin: book.asin,
              relativePath: book.relativePath,
              primaryTrackFilename: trackFilenames[0] ?? null,
              trackFilenames,
            };

            const fetchFn = this.getFetchFn();
            let match: AudibleBookMatch | null = null;

            if (provider === 'auto' || provider === 'audible') {
              if (book.asin && book.asin.trim().length > 0) {
                const asinRes = await searchAudibleCatalog(
                  { asin: book.asin.trim(), region },
                  fetchFn,
                  jobSignal
                );
                match = pickBestAudibleMatch(matchInput, asinRes.items);
              }

              if (!match) {
                const queries = buildQuickMatchSearchQueries(matchInput);
                const seenAsins = new Set<string>();
                const pooledCandidates: AudibleBookMatch[] = [];

                for (let passIdx = 0; passIdx < queries.length; passIdx++) {
                  const q = queries[passIdx]!;
                  if (jobSignal.aborted) {
                    throw createAbortError('Quick match cancelled');
                  }
                  const batchRes = await searchAudibleCatalog(
                    {
                      title: q.title,
                      author: q.author,
                      asin: q.asin,
                      region,
                      numResults: 12,
                      preferKeywords: q.preferKeywords,
                    },
                    fetchFn,
                    jobSignal
                  );
                  for (const item of batchRes.items) {
                    const key = item.asin.toUpperCase();
                    if (!seenAsins.has(key)) {
                      seenAsins.add(key);
                      pooledCandidates.push(item);
                    }
                  }
                  const bestSoFar = pickBestAudibleMatch(matchInput, pooledCandidates);
                  if (bestSoFar) {
                    const bestScored = scoreAudibleCandidate(matchInput, bestSoFar);
                    const confirmsSeriesOrSeq =
                      bestScored.sequenceStatus === 'match' ||
                      (bestScored.seriesScore !== null && bestScored.seriesScore >= 0.7);
                    const hasSeriesQueryRemaining = queries
                      .slice(passIdx + 1)
                      .some((nq) => nq.preferKeywords);
                    if (confirmsSeriesOrSeq || !hasSeriesQueryRemaining) {
                      match = bestSoFar;
                      break;
                    }
                  }
                }

                if (!match && pooledCandidates.length > 0) {
                  match = pickBestAudibleMatch(matchInput, pooledCandidates);
                }
              }
            }

            if (!match && provider !== 'audible') {
              const fallbackProviders: Array<'itunes' | 'google_books' | 'open_library'> =
                provider === 'auto' ? ['itunes', 'google_books', 'open_library'] : [provider];
              const queries = buildQuickMatchSearchQueries(matchInput);
              const primaryQuery = queries[0];
              const searchTitle = primaryQuery?.title ?? book.title;
              const searchAuthor =
                primaryQuery?.author ?? existingAuthors[0] ?? book.author ?? undefined;

              for (const extProvider of fallbackProviders) {
                if (jobSignal.aborted) {
                  throw createAbortError('Quick match cancelled');
                }
                try {
                  const extItems = await searchExternalMetadataProvider(extProvider, {
                    title: searchTitle,
                    author: searchAuthor,
                    isbn: book.isbn ?? undefined,
                    region,
                    limit: 10,
                    fetchFn,
                    signal: jobSignal,
                  });
                  const picked = pickBestAudibleMatch(matchInput, extItems);
                  if (picked) {
                    match = picked;
                    break;
                  }
                } catch (err) {
                  if (jobSignal.aborted) throw err;
                  // Continue to next fallback provider on transient upstream errors (e.g. 429)
                }
              }
            }

            if (jobSignal.aborted) {
              throw createAbortError('Quick match cancelled');
            }

            if (!match) {
              return {
                status: 'skipped',
                message:
                  provider === 'audible'
                    ? 'No confident Audible match found'
                    : 'No confident match found across providers',
              };
            }

            // Enrich the single winning Audible candidate via Audnexus once before applying
            if (match.source === 'audible' || match.source === 'audnexus') {
              match = await enrichAudibleCandidate(match, region, fetchFn, jobSignal);
            }

            if (jobSignal.aborted) {
              throw createAbortError('Quick match cancelled');
            }

            // Fetch remote cover image BEFORE mutating the DB so cancelling mid-download
            // leaves the in-flight book completely untouched.
            let remoteCover: { bytes: Uint8Array; ext: '.jpg' | '.png' | '.webp' } | null = null;
            if (match.coverUrl && (overwriteCover || !book.coverPath)) {
              try {
                remoteCover =
                  match.source === 'audible' || match.source === 'audnexus'
                    ? await fetchAudibleCoverImage(match.coverUrl, fetchFn, jobSignal)
                    : await fetchRemoteImage(match.coverUrl, fetchFn, jobSignal);
              } catch (err) {
                if (jobSignal.aborted) throw err;
                // Don't fail the metadata match if only cover download fails
              }
            }

            if (jobSignal.aborted) {
              throw createAbortError('Quick match cancelled');
            }

            const pickText = (
              current: string | null,
              incoming: string | null,
              shouldOverwrite: boolean
            ): string | null => {
              if (shouldOverwrite) {
                return incoming;
              }
              return current && current.trim().length > 0 ? current : incoming;
            };

            const nextTitle = canOverwrite('title') ? match.title || book.title : book.title;
            const nextSubtitle = pickText(book.subtitle, match.subtitle, canOverwrite('subtitle'));
            const incomingAuthors = excludeTranslators
              ? filterTranslatorAuthors(match.authors)
              : match.authors;
            const nextAuthors = canOverwrite('authors')
              ? incomingAuthors
              : existingAuthors.length > 0
                ? existingAuthors
                : incomingAuthors;
            const nextNarrators = canOverwrite('narrators')
              ? match.narrators
              : existingNarrators.length > 0
                ? existingNarrators
                : match.narrators;
            const incomingSeries: SeriesEntryInput[] = match.seriesList.map((s) => ({
              name: s.name,
              sequence: s.sequence ?? null,
            }));
            const nextSeries: SeriesEntryInput[] = canOverwrite('series')
              ? incomingSeries
              : existingSeries.length > 0
                ? existingSeries
                : incomingSeries;
            const nextPublisher = pickText(
              book.publisher,
              match.publisher,
              canOverwrite('publisher')
            );
            const nextDescription = pickText(
              book.description,
              match.description,
              canOverwrite('description')
            );
            const nextPublishedYear = canOverwrite('published')
              ? match.publishedYear
              : (book.publishedYear ?? match.publishedYear);
            const nextPublishedDate = pickText(
              book.publishedDate,
              match.publishedDate,
              canOverwrite('published')
            );
            const incomingGenres = normalizeStringList(match.genres);
            const nextGenres = canOverwrite('genres')
              ? incomingGenres
              : existingGenres.length > 0
                ? existingGenres
                : incomingGenres;
            const incomingTags = normalizeStringList(match.tags);
            const nextTags = canOverwrite('tags')
              ? incomingTags
              : existingTags.length > 0
                ? existingTags
                : incomingTags;
            const nextLanguage = pickText(book.language, match.language, canOverwrite('language'));
            const nextAsin = pickText(book.asin, match.asin, canOverwrite('asin'));
            const nextIsbn = pickText(book.isbn, match.isbn, canOverwrite('isbn'));
            const nextExplicit = canOverwrite('explicit')
              ? match.explicit
              : book.explicit || match.explicit;
            const nextAbridged = canOverwrite('abridged')
              ? match.abridged
              : book.abridged || match.abridged;

            const nowIso = new Date().toISOString();
            const tx = this.sqlite.transaction(() => {
              const summaries = syncBookRelations(
                this.db,
                bookId,
                {
                  authors: nextAuthors,
                  narrators: nextNarrators,
                  series: nextSeries,
                },
                nowIso,
                {
                  updateEntityCasing: {
                    authors: canOverwrite('authors'),
                    narrators: canOverwrite('narrators'),
                    series: canOverwrite('series'),
                  },
                }
              );

              this.db
                .update(books)
                .set({
                  title: nextTitle,
                  subtitle: nextSubtitle,
                  author: summaries.authorSummary,
                  narrator: summaries.narratorSummary,
                  series: summaries.seriesSummary,
                  seriesIndex: summaries.seriesIndexSummary,
                  publisher: nextPublisher,
                  description: nextDescription,
                  publishedYear: nextPublishedYear,
                  publishedDate: nextPublishedDate,
                  genresJson: serializeStringListJson(nextGenres),
                  tagsJson: serializeStringListJson(nextTags),
                  language: nextLanguage,
                  asin: nextAsin,
                  isbn: nextIsbn,
                  explicit: nextExplicit,
                  abridged: nextAbridged,
                  matchedSource: match.source === 'audnexus' ? 'audible' : match.source,
                  matchedMethod: 'quick',
                  matchedAt: nowIso,
                  updatedAt: nowIso,
                })
                .where(eq(books.id, bookId))
                .run();

              cleanupOrphanedEntities(this.db);
            });
            tx();

            const updatedBook = this.db.select().from(books).where(eq(books.id, bookId)).get()!;
            const updatedRel = loadBookRelationsMap(this.db, [bookId]).get(bookId);
            const bookRootDir = getBookRootDir(this.db, this.config, updatedBook);

            if (writeSidecar) {
              const sidecarPath = resolveSidecarMetadataPath(bookRootDir, updatedBook.relativePath);
              if (sidecarPath) {
                writeSidecarMetadata(sidecarPath, {
                  title: updatedBook.title,
                  subtitle: updatedBook.subtitle,
                  author: updatedBook.author,
                  narrator: updatedBook.narrator,
                  series: updatedBook.series,
                  seriesIndex: updatedBook.seriesIndex,
                  seriesList: (updatedRel?.seriesList ?? []).map((s) => ({
                    name: s.name,
                    sequence: s.sequence,
                  })),
                  publisher: updatedBook.publisher,
                  description: updatedBook.description,
                  publishedYear: updatedBook.publishedYear,
                  publishedDate: updatedBook.publishedDate,
                  genres: parseStringListJson(updatedBook.genresJson),
                  tags: parseStringListJson(updatedBook.tagsJson),
                  language: updatedBook.language,
                  asin: updatedBook.asin,
                  isbn: updatedBook.isbn,
                  explicit: updatedBook.explicit,
                  abridged: updatedBook.abridged,
                  matchedSource: updatedBook.matchedSource,
                  matchedMethod: updatedBook.matchedMethod,
                  matchedAt: updatedBook.matchedAt,
                });
              }
            }

            if (remoteCover) {
              const ext = remoteCover.ext;
              const tempPath = join(tmpdir(), `batch-match-cover-${bookId}-${Date.now()}${ext}`);
              try {
                writeFileSync(tempPath, remoteCover.bytes);
                const coverFilename = `${bookId}.jpg`;
                const cachedDest = join(this.config.coversDir, coverFilename);
                const resized = await extractAndResizeCover(tempPath, cachedDest);
                if (resized) {
                  writeSidecarCover(
                    bookRootDir,
                    updatedBook.relativePath,
                    ext,
                    remoteCover.bytes,
                    cachedDest
                  );
                  invalidateCoverThumbnail(this.config.coversDir, bookId);

                  const meta = inspectImageFile(cachedDest);
                  this.db
                    .update(books)
                    .set({
                      coverPath: coverFilename,
                      coverMime: meta?.mimeType ?? 'image/jpeg',
                      coverHash: toCoverHashToken(meta?.sha256),
                      updatedAt: new Date().toISOString(),
                    })
                    .where(eq(books.id, bookId))
                    .run();
                  this.events.emitLibraryUpdated('cover_updated', bookId);
                }
              } finally {
                rmSync(tempPath, { force: true });
              }
            }

            const finalMatchedBook = this.db.select().from(books).where(eq(books.id, bookId)).get();
            if (finalMatchedBook) {
              recordBookDiff(this.db, {
                before: book,
                after: finalMatchedBook,
                action: 'match',
                source: match.source === 'audnexus' ? 'audible' : match.source,
              });
            }

            if (this.config.NODE_ENV !== 'test') {
              await sleepAbortable(150, jobSignal);
            }

            return {
              status: 'succeeded',
              message: `Matched "${match.title}" (${match.asin})`,
            };
          },
          'book_updated',
          signal
        )
    );
  }

  startBatchCheckSeriesAudible(
    seriesIds: string[],
    options: { region?: AudibleRegion; onlyUnchecked?: boolean } = {}
  ): BatchJobState {
    const resolvedOptions = {
      region: (options.region ?? 'us') as AudibleRegion,
      onlyUnchecked: options.onlyUnchecked ?? false,
    };

    return this.launchQueueableJob(
      'check_series_audible',
      seriesIds,
      resolvedOptions,
      (jobId, queue, signal) =>
        this.runSequentialSeriesJob(
          jobId,
          queue,
          async (seriesId, seriesRow, jobSignal, itemOptions) => {
            if (jobSignal.aborted) {
              throw createAbortError('Series Audible check cancelled');
            }
            if (!seriesRow) {
              return { status: 'failed', message: 'Series not found' };
            }
            if (
              itemOptions.onlyUnchecked &&
              seriesRow.audibleCheckedAt &&
              seriesRow.audibleCheckedRegion === itemOptions.region
            ) {
              return { status: 'skipped', message: 'Already checked' };
            }

            const ownedRows = this.db
              .select({
                sequence: bookSeries.sequence,
                book: {
                  title: books.title,
                  asin: books.asin,
                  author: books.author,
                  language: books.language,
                },
              })
              .from(bookSeries)
              .innerJoin(books, and(eq(bookSeries.bookId, books.id), isNull(books.missingAt)))
              .where(eq(bookSeries.seriesId, seriesId))
              .all();

            if (ownedRows.length === 0) {
              return { status: 'skipped', message: 'No books in series' };
            }

            const authorCounts = new Map<string, number>();
            for (const row of ownedRows) {
              const a = row.book.author?.split(',')[0]?.trim();
              if (a) authorCounts.set(a, (authorCounts.get(a) ?? 0) + 1);
            }
            let primaryAuthor: string | null = null;
            let bestCount = 0;
            for (const [name, count] of authorCounts) {
              if (count > bestCount) {
                bestCount = count;
                primaryAuthor = name;
              }
            }

            const preferredLanguage = inferPreferredLanguage(
              ownedRows.map((r) => r.book.language),
              itemOptions.region
            );

            const fetchFn = this.getFetchFn();
            const audibleBooks = await searchAudibleSeriesBooks({
              seriesName: seriesRow.name,
              author: primaryAuthor,
              region: itemOptions.region,
              language: preferredLanguage,
              fetchFn,
              signal: jobSignal,
            });
            if (jobSignal.aborted) {
              throw createAbortError('Series Audible check cancelled');
            }

            const missing = filterMissingAudibleSeriesBooks(
              audibleBooks,
              ownedRows.map((r) => ({
                asin: r.book.asin,
                sequence: r.sequence,
                title: r.book.title,
              }))
            );
            const releasedCount = countReleasedMissingBooks(missing);
            const now = new Date().toISOString();

            this.db
              .update(series)
              .set({
                audibleMissingCount: releasedCount,
                audibleMissingJson: JSON.stringify(missing),
                audibleCheckedAt: now,
                audibleCheckedRegion: itemOptions.region,
                updatedAt: now,
              })
              .where(eq(series.id, seriesId))
              .run();

            return {
              status: 'succeeded',
              message:
                releasedCount > 0
                  ? `${releasedCount} missing released ${releasedCount === 1 ? 'book' : 'books'}`
                  : 'Up to date',
            };
          },
          signal
        )
    );
  }

  startBatchCheckAuthorsAudible(
    authorIds: string[],
    options: { region?: AudibleRegion; onlyUnchecked?: boolean } = {}
  ): BatchJobState {
    const resolvedOptions = {
      region: (options.region ?? 'us') as AudibleRegion,
      onlyUnchecked: options.onlyUnchecked ?? false,
    };

    return this.launchQueueableJob(
      'check_authors_audible',
      authorIds,
      resolvedOptions,
      (jobId, queue, signal) =>
        this.runSequentialAuthorJob(
          jobId,
          queue,
          async (authorId, authorRow, jobSignal, itemOptions) => {
            if (jobSignal.aborted) {
              throw createAbortError('Author Audible check cancelled');
            }
            if (!authorRow) {
              return { status: 'failed', message: 'Author not found' };
            }
            if (
              itemOptions.onlyUnchecked &&
              authorRow.audibleCheckedAt &&
              authorRow.audibleCheckedRegion === itemOptions.region
            ) {
              return { status: 'skipped', message: 'Already checked' };
            }

            const ownedRows = this.db
              .select({
                bookId: books.id,
                title: books.title,
                asin: books.asin,
                language: books.language,
              })
              .from(bookAuthors)
              .innerJoin(books, and(eq(bookAuthors.bookId, books.id), isNull(books.missingAt)))
              .where(eq(bookAuthors.authorId, authorId))
              .all();

            if (ownedRows.length === 0) {
              return { status: 'skipped', message: 'No books for author' };
            }

            const relMap = loadBookRelationsMap(
              this.db,
              ownedRows.map((b) => b.bookId)
            );

            const preferredLanguage = inferPreferredLanguage(
              ownedRows.map((b) => b.language),
              itemOptions.region
            );

            const fetchFn = this.getFetchFn();
            const audibleBooks = await searchAudibleAuthorBooks({
              authorName: authorRow.name,
              region: itemOptions.region,
              language: preferredLanguage,
              fetchFn,
              signal: jobSignal,
            });
            if (jobSignal.aborted) {
              throw createAbortError('Author Audible check cancelled');
            }

            const ownedForFilter = ownedRows.map((b) => ({
              asin: b.asin,
              title: b.title,
              series: (relMap.get(b.bookId)?.seriesList ?? []).map((s) => ({
                name: s.name,
                sequence: s.sequence,
              })),
            }));

            const missing = filterMissingAudibleAuthorBooks(audibleBooks, ownedForFilter);
            const releasedCount = countReleasedMissingBooks(missing);
            const now = new Date().toISOString();

            this.db
              .update(authors)
              .set({
                audibleMissingCount: releasedCount,
                audibleMissingJson: JSON.stringify(missing),
                audibleCheckedAt: now,
                audibleCheckedRegion: itemOptions.region,
                updatedAt: now,
              })
              .where(eq(authors.id, authorId))
              .run();

            return {
              status: 'succeeded',
              message:
                releasedCount > 0
                  ? `${releasedCount} missing released ${releasedCount === 1 ? 'book' : 'books'}`
                  : 'Up to date',
            };
          },
          signal
        )
    );
  }

  startBatchMatchAuthors(
    authorIds: string[],
    options: BatchMatchAuthorsOptions = {}
  ): BatchJobState {
    const resolvedOptions = {
      region: (options.region ?? 'us') as AudibleRegion,
      overwriteImage: options.overwriteImage ?? false,
      overwriteBio: options.overwriteBio ?? false,
    };

    return this.launchQueueableJob(
      'match_authors',
      authorIds,
      resolvedOptions,
      (jobId, queue, signal) =>
        this.runSequentialAuthorJob(
          jobId,
          queue,
          async (authorId, author, jobSignal, itemOptions) => {
            const { region, overwriteImage, overwriteBio } = itemOptions;
            if (jobSignal.aborted) {
              throw createAbortError('Author match cancelled');
            }

            if (!author) {
              return { status: 'failed', message: 'Author not found' };
            }

            const needImage = overwriteImage || !author.imagePath;
            const needBio = overwriteBio || !author.bio?.trim();

            if (!needImage && !needBio) {
              return { status: 'skipped', message: 'Already has photo and bio' };
            }

            const fetchFn = this.getFetchFn();
            const candidates = await searchAudnexusAuthors(
              { name: author.name, region },
              fetchFn,
              jobSignal
            );
            if (jobSignal.aborted) {
              throw createAbortError('Author match cancelled');
            }
            const match = pickBestAudnexusAuthorMatch(author.name, candidates, needImage, needBio);

            if (!match) {
              return { status: 'skipped', message: 'No confident Audnexus match found' };
            }

            let nextImagePath = author.imagePath;
            let imageUpdated = false;
            let imageError: string | null = null;

            if (needImage && match.imageUrl) {
              try {
                const remote = await fetchRemoteImage(match.imageUrl, fetchFn, jobSignal);
                if (jobSignal.aborted) {
                  throw createAbortError('Author match cancelled');
                }
                const tempPath = join(
                  tmpdir(),
                  `batch-author-${authorId}-${Date.now()}${remote.ext}`
                );
                try {
                  writeFileSync(tempPath, remote.bytes);
                  const relImagePath = `authors/${authorId}.jpg`;
                  const destPath = join(this.config.coversDir, relImagePath);
                  const resized = await extractAndResizeCover(tempPath, destPath, jobSignal);
                  if (resized) {
                    nextImagePath = relImagePath;
                    imageUpdated = true;
                  } else {
                    imageError = 'Portrait image could not be processed';
                  }
                } finally {
                  rmSync(tempPath, { force: true });
                }
              } catch (err) {
                if (isAbortError(err) || jobSignal.aborted) {
                  throw createAbortError('Author match cancelled');
                }
                imageError = err instanceof Error ? err.message : 'Failed to download portrait';
              }
            }

            if (jobSignal.aborted) {
              throw createAbortError('Author match cancelled');
            }

            let nextBio = author.bio;
            let bioUpdated = false;
            if (needBio && match.description) {
              nextBio = match.description;
              bioUpdated = true;
            }

            if (!imageUpdated && !bioUpdated) {
              if (imageError) {
                return { status: 'failed', message: imageError };
              }
              return { status: 'skipped', message: 'Match had no new photo or bio' };
            }

            const nowIso = new Date().toISOString();
            this.db
              .update(authors)
              .set({
                bio: nextBio,
                imagePath: nextImagePath,
                updatedAt: nowIso,
              })
              .where(eq(authors.id, authorId))
              .run();

            if (this.config.NODE_ENV !== 'test') {
              await sleepAbortable(150, jobSignal);
            }

            const parts: string[] = [];
            if (imageUpdated) parts.push('photo');
            if (bioUpdated) parts.push('bio');
            return {
              status: 'succeeded',
              message: `Updated ${parts.join(' & ')} (${match.asin})`,
            };
          },
          signal
        )
    );
  }

  startBatchOrganize(
    internalPlan: InternalOrganizePlan,
    options: { selectedBookIds?: string[] } = {}
  ): BatchJobState {
    const selectedSet = options.selectedBookIds ? new Set(options.selectedBookIds) : undefined;
    const targetMovable = internalPlan.plan.items.filter(
      (item) => item.status === 'move' && (!selectedSet || selectedSet.has(item.bookId))
    );

    const libraryIdsToLock = Array.from(
      new Set(
        targetMovable
          .flatMap((it) => [it.libraryId, it.targetLibraryId])
          .filter((id): id is string => Boolean(id))
      )
    );
    const lockIds =
      libraryIdsToLock.length > 0 ? libraryIdsToLock : internalPlan.affectedLibraryIds;

    for (const libId of lockIds) {
      if (this.scanner.isRunning(libId)) {
        throw new OrganizeValidationError(
          'Cannot organize files while a scan is running for this library',
          409
        );
      }
      if (this.organizingLibraryIds.has(libId)) {
        throw new OrganizeValidationError(
          'A file organization job is already running for this library',
          409
        );
      }
    }

    for (const libId of lockIds) {
      this.organizingLibraryIds.add(libId);
    }

    const total = targetMovable.length;
    const jobKind: BatchJobKind = targetMovable.some((it) => it.libraryChanged)
      ? 'move_library'
      : 'organize';

    return this.launchJob(jobKind, total, async (jobId, signal) => {
      try {
        if (total === 0) {
          const done = this.jobs.get(jobId)!;
          done.status = 'completed';
          done.percent = 100;
          done.finishedAt = new Date().toISOString();
          this.events.emitBatchProgress(done);
          return this.cloneJob(done);
        }

        const outcome = await executeOrganizePlan({
          db: this.db,
          sqlite: this.sqlite,
          embedder: this.embedder,
          coversDir: this.config.coversDir,
          internalPlan,
          selectedBookIds: selectedSet,
          signal,
          onStartBook: (bookId, title) => {
            const current = this.jobs.get(jobId)!;
            current.currentBookId = bookId;
            current.currentBookTitle = title;
            current.percent = Math.round((current.completedBooks / Math.max(1, total)) * 100);
            this.events.emitBatchProgress(current);
          },
          onBookProgress: (bookId, update) => {
            const current = this.jobs.get(jobId);
            if (!current || current.currentBookId !== bookId) return;
            this.applyBookTelemetry(current, update);
          },
          onFinishBook: (itemResult) => {
            const next = this.jobs.get(jobId)!;
            this.clearJobTelemetry(next);
            next.results.push(itemResult);
            next.completedBooks = next.results.length;
            if (itemResult.status === 'succeeded') next.succeededCount++;
            else if (itemResult.status === 'skipped') next.skippedCount++;
            else next.failedCount++;
            next.percent = Math.round((next.completedBooks / Math.max(1, total)) * 100);
            this.events.emitBatchProgress(next);
          },
        });

        const done = this.jobs.get(jobId)!;
        done.currentBookId = null;
        done.currentBookTitle = null;
        this.clearJobTelemetry(done);
        done.finishedAt = new Date().toISOString();
        if (outcome.cancelled) {
          done.status = 'cancelled';
          done.percent = Math.round((done.completedBooks / Math.max(1, total)) * 100);
        } else {
          done.status = 'completed';
          done.percent = 100;
        }
        this.events.emitBatchProgress(done);

        if (outcome.succeededCount > 0) {
          const singleBookId =
            done.results.length === 1 && done.results[0]?.status === 'succeeded'
              ? done.results[0].bookId
              : undefined;
          const singleLibraryId =
            outcome.modifiedLibraryIds.size === 1
              ? Array.from(outcome.modifiedLibraryIds)[0]
              : undefined;
          this.events.emitLibraryUpdated('book_updated', singleBookId, singleLibraryId);
        }

        return this.cloneJob(done);
      } catch (err) {
        const failed = this.jobs.get(jobId)!;
        failed.status = 'failed';
        failed.currentBookId = null;
        failed.currentBookTitle = null;
        this.clearJobTelemetry(failed);
        failed.error = err instanceof Error ? err.message : String(err);
        failed.finishedAt = new Date().toISOString();
        this.events.emitBatchProgress(failed);
        return this.cloneJob(failed);
      } finally {
        for (const libId of lockIds) {
          this.organizingLibraryIds.delete(libId);
        }
        this.lastTelemetryEmitMs.delete(jobId);
        this.activeJobs.delete(jobId);
      }
    });
  }

  startInboxImportJob(
    items: InboxStagedItem[],
    options: {
      inboxPath: string;
      writeSidecar: boolean;
      analyzeLoudness?: boolean;
      triggeredByUserId?: string | null;
      triggeredByUsername?: string | null;
    }
  ): BatchJobState {
    const lockIds = Array.from(
      new Set(items.map((it) => it.targetLibraryId).filter((id): id is string => Boolean(id)))
    );

    for (const libId of lockIds) {
      if (this.scanner.isRunning(libId)) {
        throw new InboxValidationError(
          'Cannot import into a library while a scan is running for that library',
          409
        );
      }
      if (this.organizingLibraryIds.has(libId)) {
        throw new InboxValidationError(
          'Cannot import into a library while file organization is running for that library',
          409
        );
      }
    }

    for (const libId of lockIds) {
      this.organizingLibraryIds.add(libId);
    }

    const total = items.length;
    const firstItem = items[0];

    return this.launchJob(
      'import',
      total,
      async (jobId, signal) => {
        let locksReleased = false;
        const releaseLocks = () => {
          if (locksReleased) return;
          locksReleased = true;
          for (const libId of lockIds) {
            this.organizingLibraryIds.delete(libId);
          }
        };

        try {
          if (total === 0) {
            releaseLocks();
            const done = this.jobs.get(jobId)!;
            done.status = 'completed';
            done.percent = 100;
            done.finishedAt = new Date().toISOString();
            this.events.emitBatchProgress(done);
            return this.cloneJob(done);
          }

          const affectedLibraryIds = new Set<string>();
          let cancelled = false;

          for (let i = 0; i < items.length; i++) {
            if (signal.aborted) {
              cancelled = true;
              break;
            }

            const item = items[i]!;
            const current = this.jobs.get(jobId)!;
            current.currentBookId = item.id;
            current.currentBookTitle = item.title;
            current.percent = Math.round((current.completedBooks / Math.max(1, total)) * 100);
            this.events.emitBatchProgress(current);

            let itemResult: BatchJobItemResult;
            try {
              const outcome = await executeInboxImportItem(
                { config: this.config, db: this.db, fetchFn: this.getFetchFn() },
                {
                  inboxPath: options.inboxPath,
                  item,
                  writeSidecar: options.writeSidecar,
                  signal,
                  onProgress: (update) => {
                    const active = this.jobs.get(jobId);
                    if (!active || active.currentBookId !== item.id) return;
                    this.applyBookTelemetry(active, update);
                  },
                }
              );
              let importedBookId: string | undefined;
              if (outcome.status === 'succeeded') {
                const active = this.jobs.get(jobId);
                if (active && active.currentBookId === item.id) {
                  this.applyBookTelemetry(active, {
                    stage: 'Indexing into library',
                    currentFile: null,
                    transferBytesPerSec: null,
                    bookFraction: 0.96,
                  });
                }
                const indexResult = await this.scanner.indexBookFolder({
                  libraryId: outcome.libraryId,
                  folderId: item.targetFolderId,
                  relativePath: outcome.targetRelativePath,
                  signal,
                });
                if (indexResult.ok && indexResult.bookId) {
                  importedBookId = indexResult.bookId;
                  recordBookHistory(this.db, {
                    bookId: importedBookId,
                    action: 'inbox_import',
                    source: 'inbox',
                    changes: [
                      ...(outcome.libraryId
                        ? [
                            {
                              field: 'libraryId',
                              before: null,
                              after: outcome.libraryId,
                              revertible: false,
                            },
                          ]
                        : []),
                      {
                        field: 'relativePath',
                        before: null,
                        after: outcome.targetRelativePath,
                        revertible: false,
                      },
                    ],
                    actor: {
                      userId: options.triggeredByUserId ?? null,
                      username: options.triggeredByUsername ?? null,
                    },
                    recordIfEmpty: true,
                  });

                  if (options.analyzeLoudness !== false && !signal.aborted) {
                    try {
                      const activeTracks = this.db
                        .select()
                        .from(tracks)
                        .where(and(eq(tracks.bookId, importedBookId), isNull(tracks.missingAt)))
                        .orderBy(asc(tracks.trackIndex))
                        .all();

                      const trackInputs: Array<{ path: string; durationSec: number }> = [];
                      for (const t of activeTracks) {
                        const trackRoot = resolve(getTrackRootDir(this.db, this.config, t));
                        const absTrackPath = resolve(trackRoot, t.relativePath);
                        if (
                          absTrackPath === trackRoot ||
                          absTrackPath.startsWith(trackRoot + sep)
                        ) {
                          trackInputs.push({ path: absTrackPath, durationSec: t.durationSec });
                        }
                      }

                      if (trackInputs.length > 0) {
                        const activeForLoudness = this.jobs.get(jobId);
                        if (activeForLoudness && activeForLoudness.currentBookId === item.id) {
                          this.applyBookTelemetry(activeForLoudness, {
                            stage: 'Analyzing loudness',
                            currentFile: activeTracks[0]?.filename ?? null,
                            transferBytesPerSec: null,
                            bookFraction: 0.96,
                          });
                          this.events.emitBatchProgress(activeForLoudness);
                        }

                        let lastWindowIndex = -1;
                        let lastEmitAt = 0;
                        const { measurement } = await analyzeBookLoudness(
                          trackInputs,
                          signal,
                          (progress) => {
                            const active = this.jobs.get(jobId);
                            if (!active || active.currentBookId !== item.id) return;
                            const now = Date.now();
                            const windowChanged = progress.windowIndex !== lastWindowIndex;
                            if (!windowChanged && now - lastEmitAt < 150) return;
                            lastEmitAt = now;
                            lastWindowIndex = progress.windowIndex;

                            this.applyBookTelemetry(active, {
                              stage:
                                progress.totalWindows > 1
                                  ? `Analyzing sample ${progress.windowIndex + 1}/${progress.totalWindows}`
                                  : 'Analyzing loudness',
                              currentFile: basename(progress.filePath),
                              transferBytesPerSec: null,
                              bookFraction: 0.96 + progress.overallFraction * 0.04,
                            });
                            this.events.emitBatchProgress(active);
                          }
                        );

                        if (measurement) {
                          const nowIso = new Date().toISOString();
                          this.db
                            .update(books)
                            .set({
                              loudnessI: measurement.integratedLufs,
                              loudnessTp: measurement.truePeakDb,
                              loudnessLra: measurement.lra,
                              loudnessAnalyzedAt: nowIso,
                              updatedAt: nowIso,
                            })
                            .where(eq(books.id, importedBookId))
                            .run();
                        }
                      }
                    } catch (loudnessErr) {
                      if (isAbortError(loudnessErr) || signal.aborted) {
                        throw loudnessErr;
                      }
                      // Non-fatal: the book is already imported and indexed
                    }
                  }
                }
                recordInboxHistory(this.db, {
                  action: 'imported',
                  sourcePath: item.sourceRelativePath,
                  title: item.title,
                  author: item.authors.length > 0 ? item.authors.join(', ') : null,
                  bookId: importedBookId ?? null,
                  libraryId: outcome.libraryId,
                  audibleMatched: Boolean(item.asin),
                  actorUserId: options.triggeredByUserId ?? null,
                  actorUsername: options.triggeredByUsername ?? null,
                });
                affectedLibraryIds.add(outcome.libraryId);
              } else {
                recordInboxHistory(this.db, {
                  action: 'failed',
                  sourcePath: item.sourceRelativePath,
                  title: item.title,
                  author: item.authors.length > 0 ? item.authors.join(', ') : null,
                  libraryId: item.targetLibraryId ?? null,
                  actorUserId: options.triggeredByUserId ?? null,
                  actorUsername: options.triggeredByUsername ?? null,
                  error: outcome.message ?? 'Import failed',
                });
              }
              itemResult = {
                bookId: item.id,
                ...(importedBookId ? { importedBookId } : {}),
                title: item.title,
                status: outcome.status,
                message: outcome.message,
              };
            } catch (err) {
              if (isAbortError(err) || signal.aborted) {
                cancelled = true;
                break;
              }
              const errMsg = err instanceof Error ? err.message : String(err);
              recordInboxHistory(this.db, {
                action: 'failed',
                sourcePath: item.sourceRelativePath,
                title: item.title,
                author: item.authors.length > 0 ? item.authors.join(', ') : null,
                libraryId: item.targetLibraryId ?? null,
                actorUserId: options.triggeredByUserId ?? null,
                actorUsername: options.triggeredByUsername ?? null,
                error: errMsg,
              });
              itemResult = {
                bookId: item.id,
                title: item.title,
                status: 'failed',
                message: errMsg,
              };
            }

            const next = this.jobs.get(jobId)!;
            this.clearJobTelemetry(next);
            next.results.push(itemResult);
            next.completedBooks = next.results.length;
            if (itemResult.status === 'succeeded') next.succeededCount++;
            else next.failedCount++;
            next.percent = Math.round((next.completedBooks / Math.max(1, total)) * 100);
            this.events.emitBatchProgress(next);

            if (signal.aborted && next.completedBooks < items.length) {
              cancelled = true;
              break;
            }
          }

          releaseLocks();

          const succeededIds = new Set<string>();
          const succeededSourcePaths = new Set<string>();
          const completedJob = this.jobs.get(jobId);
          if (completedJob) {
            for (const res of completedJob.results) {
              if (res.status === 'succeeded') {
                succeededIds.add(res.bookId);
              }
            }
            for (const it of items) {
              if (succeededIds.has(it.id)) {
                succeededSourcePaths.add(
                  it.sourceRelativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
                );
              }
            }
          }
          if (succeededIds.size > 0) {
            for (const [scanJobId, cached] of this.inboxScanResults.entries()) {
              const filtered = cached.items.filter((it) => {
                const normPath = it.sourceRelativePath
                  .replace(/\\/g, '/')
                  .replace(/^\/+|\/+$/g, '');
                return !succeededIds.has(it.id) && !succeededSourcePaths.has(normPath);
              });
              if (filtered.length !== cached.items.length) {
                this.inboxScanResults.set(scanJobId, { ...cached, items: filtered });
              }
            }
          }

          // Notify clients for affected libraries without walking unrelated library folders
          for (const libId of affectedLibraryIds) {
            this.events.emitLibraryUpdated('scan', undefined, libId);
          }

          const done = this.jobs.get(jobId)!;
          done.currentBookId = null;
          done.currentBookTitle = null;
          this.clearJobTelemetry(done);
          done.finishedAt = new Date().toISOString();
          if (cancelled) {
            done.status = 'cancelled';
            done.percent = Math.round((done.completedBooks / Math.max(1, total)) * 100);
          } else {
            done.status = 'completed';
            done.percent = 100;
          }
          this.events.emitBatchProgress(done);

          return this.cloneJob(done);
        } catch (err) {
          const failed = this.jobs.get(jobId)!;
          failed.status = 'failed';
          failed.currentBookId = null;
          failed.currentBookTitle = null;
          this.clearJobTelemetry(failed);
          failed.error = err instanceof Error ? err.message : String(err);
          failed.finishedAt = new Date().toISOString();
          this.events.emitBatchProgress(failed);
          return this.cloneJob(failed);
        } finally {
          releaseLocks();
          this.lastTelemetryEmitMs.delete(jobId);
          this.activeJobs.delete(jobId);
        }
      },
      undefined,
      null,
      firstItem ? { bookId: firstItem.id, bookTitle: firstItem.title } : undefined
    );
  }

  getInboxScanResult(jobId?: string): InboxScanResult | null {
    const targetId = jobId ?? this.latestInboxScanJobId;
    if (!targetId) return null;
    return this.inboxScanResults.get(targetId) ?? null;
  }

  pruneInboxScanResults(sourceRelativePaths: string[]): void {
    if (sourceRelativePaths.length === 0) return;
    const removedSet = new Set(
      sourceRelativePaths.map((p) =>
        p
          .replace(/\\/g, '/')
          .replace(/^\/+|\/+$/g, '')
          .toLowerCase()
      )
    );
    for (const [scanJobId, cached] of this.inboxScanResults.entries()) {
      const filtered = cached.items.filter((it) => {
        const normPath = it.sourceRelativePath
          .replace(/\\/g, '/')
          .replace(/^\/+|\/+$/g, '')
          .toLowerCase();
        return !removedSet.has(normPath);
      });
      if (filtered.length !== cached.items.length) {
        this.inboxScanResults.set(scanJobId, { ...cached, items: filtered });
      }
    }
  }

  startInboxScanJob(
    options: { region?: AudibleRegion; autoQuickMatch?: boolean } = {}
  ): BatchJobState {
    for (const activeJob of this.getActiveJobs()) {
      if (activeJob.kind === 'inbox_scan') {
        throw new InboxValidationError('An inbox scan is already running', 409);
      }
    }

    const inboxConfig = getInboxConfig(this.db, this.config);
    const validation = validateInboxPath(this.db, inboxConfig.inboxPath);
    if (!validation.valid || !validation.normalizedPath) {
      throw new InboxValidationError(validation.error ?? 'Inbox path is not configured', 400);
    }

    return this.launchJob('inbox_scan', 0, async (jobId, signal) => {
      try {
        const result = await scanInbox(
          { config: this.config, db: this.db, fetchFn: this.getFetchFn() },
          {
            region: options.region,
            autoQuickMatch: options.autoQuickMatch,
            signal,
            onProgress: (update) => {
              const current = this.jobs.get(jobId);
              if (!current) return;
              const stageChanged = current.stage !== update.stage;
              current.stage = update.stage;
              current.totalBooks = update.totalBooks;
              current.completedBooks = update.completedBooks;
              if (update.currentTitle !== undefined) {
                current.currentBookTitle = update.currentTitle;
              }
              current.percent = Math.max(current.percent, Math.min(99, update.percent));

              const now = Date.now();
              const lastEmit = this.lastTelemetryEmitMs.get(jobId) ?? 0;
              const phaseFinished =
                update.totalBooks > 0 && update.completedBooks >= update.totalBooks;
              if (stageChanged || phaseFinished || now - lastEmit >= 150) {
                this.lastTelemetryEmitMs.set(jobId, now);
                this.events.emitBatchProgress(current);
              }
            },
          }
        );

        this.inboxScanResults.set(jobId, result);
        this.latestInboxScanJobId = jobId;
        while (this.inboxScanResults.size > MAX_RETAINED_INBOX_SCANS) {
          const oldestKey = this.inboxScanResults.keys().next().value;
          if (!oldestKey || oldestKey === jobId) break;
          this.inboxScanResults.delete(oldestKey);
        }

        const done = this.jobs.get(jobId)!;
        done.status = 'completed';
        done.totalBooks = result.items.length;
        done.completedBooks = result.items.length;
        done.succeededCount = result.items.length;
        done.skippedCount = 0;
        done.failedCount = 0;
        done.currentBookId = null;
        done.currentBookTitle = null;
        this.clearJobTelemetry(done);
        done.percent = 100;
        done.results = result.items.map((item) => ({
          bookId: item.id,
          title: item.title,
          status: 'succeeded',
          message: item.authors.length > 0 ? item.authors.join(', ') : undefined,
        }));
        done.finishedAt = new Date().toISOString();
        this.events.emitBatchProgress(done);
        return this.cloneJob(done);
      } catch (err) {
        const current = this.jobs.get(jobId)!;
        current.currentBookId = null;
        current.currentBookTitle = null;
        this.clearJobTelemetry(current);
        current.finishedAt = new Date().toISOString();
        if (isAbortError(err) || signal.aborted) {
          current.status = 'cancelled';
        } else {
          current.status = 'failed';
          current.error = err instanceof Error ? err.message : String(err);
        }
        this.events.emitBatchProgress(current);
        return this.cloneJob(current);
      } finally {
        this.lastTelemetryEmitMs.delete(jobId);
        this.activeJobs.delete(jobId);
      }
    });
  }

  startHardcoverSync(
    userId: string,
    hardcoverSync: HardcoverSyncService,
    options?: { force?: boolean }
  ): BatchJobState {
    for (const activeJob of this.getActiveJobs()) {
      if (activeJob.kind === 'hardcover_sync' && activeJob.ownerUserId === userId) {
        return activeJob;
      }
    }

    return this.launchJob(
      'hardcover_sync',
      0,
      async (jobId, signal) => {
        try {
          const summary = await hardcoverSync.syncAllBooksForUser(userId, {
            force: options?.force,
            signal,
            onProgress: (update) => {
              const current = this.jobs.get(jobId);
              if (!current) return;
              current.totalBooks = update.totalBooks;
              current.completedBooks = update.completedBooks;
              current.succeededCount = update.succeededCount;
              current.skippedCount = update.skippedCount;
              current.failedCount = update.failedCount;
              current.currentBookId = update.currentBookId;
              current.currentBookTitle = update.currentBookTitle;
              current.stage = update.stage;
              current.percent =
                update.totalBooks > 0
                  ? Math.min(99, Math.round((update.completedBooks / update.totalBooks) * 100))
                  : 0;
              if (update.itemResult) {
                current.results.push(update.itemResult);
              }
              this.events.emitBatchProgress(current);
            },
          });

          const done = this.jobs.get(jobId)!;
          done.status = summary.cancelled ? 'cancelled' : 'completed';
          done.totalBooks = summary.totalBooks;
          done.completedBooks = summary.succeededCount + summary.skippedCount + summary.failedCount;
          done.succeededCount = summary.succeededCount;
          done.skippedCount = summary.skippedCount;
          done.failedCount = summary.failedCount;
          done.currentBookId = null;
          done.currentBookTitle = null;
          this.clearJobTelemetry(done);
          done.percent = summary.cancelled ? done.percent : 100;
          done.finishedAt = new Date().toISOString();
          this.events.emitBatchProgress(done);
          return this.cloneJob(done);
        } catch (err) {
          const done = this.jobs.get(jobId)!;
          const isAbort = err instanceof DOMException && err.name === 'AbortError';
          done.status = isAbort ? 'cancelled' : 'failed';
          done.currentBookId = null;
          done.currentBookTitle = null;
          this.clearJobTelemetry(done);
          if (!isAbort) {
            done.error = err instanceof Error ? err.message : 'Hardcover sync failed';
          }
          done.finishedAt = new Date().toISOString();
          this.events.emitBatchProgress(done);
          return this.cloneJob(done);
        } finally {
          this.activeJobs.delete(jobId);
          this.lastTelemetryEmitMs.delete(jobId);
        }
      },
      undefined,
      userId
    );
  }

  startBackupJob(options: Omit<CreateBackupOptions, 'signal' | 'onProgress'>): BatchJobState {
    for (const activeJob of this.getActiveJobs()) {
      if (activeJob.kind === 'backup') {
        throw new BackupAlreadyRunningError('A backup is already running');
      }
    }

    return this.launchJob('backup', 1, async (jobId, signal) => {
      try {
        const result = await createBackup(
          { config: this.config, sqlite: this.sqlite, db: this.db },
          {
            ...options,
            signal,
            onProgress: (update) => {
              const current = this.jobs.get(jobId);
              if (!current) return;
              const stageChanged = current.stage !== update.stage;
              current.stage = update.stage;
              if (update.currentFile !== undefined) {
                current.currentFile = update.currentFile;
              }
              if (update.transferredBytes !== undefined) {
                current.transferredBytes = update.transferredBytes;
              }
              if (update.totalBytes !== undefined) {
                current.totalBytes = update.totalBytes;
              }
              if (update.transferBytesPerSec !== undefined) {
                current.transferBytesPerSec = update.transferBytesPerSec;
              }
              current.percent = Math.max(current.percent, Math.min(99, update.percent));

              const now = Date.now();
              const lastEmit = this.lastTelemetryEmitMs.get(jobId) ?? 0;
              if (stageChanged || now - lastEmit >= 150) {
                this.lastTelemetryEmitMs.set(jobId, now);
                this.events.emitBatchProgress(current);
              }
            },
          }
        );

        this.backupResults.set(jobId, result);
        while (this.backupResults.size > MAX_RETAINED_INBOX_SCANS) {
          const oldestKey = this.backupResults.keys().next().value;
          if (!oldestKey || oldestKey === jobId) break;
          this.backupResults.delete(oldestKey);
        }

        const sizeMb = (result.backup.sizeBytes / (1024 * 1024)).toFixed(2);
        const detailParts = [`${sizeMb} MB`];
        if (result.backup.includeCovers && result.backup.manifest) {
          const count = result.backup.manifest.coverCount;
          detailParts.push(`${count} ${count === 1 ? 'cover' : 'covers'}`);
        } else if (result.backup.includeCovers === false) {
          detailParts.push('DB only');
        }
        if (result.prunedCount > 0) {
          detailParts.push(`pruned ${result.prunedCount} old`);
        }

        const done = this.jobs.get(jobId)!;
        done.status = 'completed';
        done.totalBooks = 1;
        done.completedBooks = 1;
        done.succeededCount = 1;
        done.skippedCount = 0;
        done.failedCount = 0;
        done.currentBookId = null;
        done.currentBookTitle = null;
        this.clearJobTelemetry(done);
        done.percent = 100;
        done.results = [
          {
            bookId: result.backup.filename,
            title: result.backup.filename,
            status: 'succeeded',
            message: detailParts.join(' • '),
          },
        ];
        done.finishedAt = new Date().toISOString();
        this.events.emitBatchProgress(done);
        return this.cloneJob(done);
      } catch (err) {
        const current = this.jobs.get(jobId)!;
        current.currentBookId = null;
        current.currentBookTitle = null;
        this.clearJobTelemetry(current);
        current.finishedAt = new Date().toISOString();
        if (isAbortError(err) || signal.aborted) {
          current.status = 'cancelled';
        } else {
          current.status = 'failed';
          current.failedCount = 1;
          current.error = err instanceof Error ? err.message : String(err);
        }
        this.events.emitBatchProgress(current);
        return this.cloneJob(current);
      } finally {
        this.lastTelemetryEmitMs.delete(jobId);
        this.activeJobs.delete(jobId);
      }
    });
  }

  startDetectSilenceJob(
    bookId: string,
    bookTitle: string,
    trackInputs: Array<{ absPath: string; durationSec: number }>,
    options: SilenceDetectOptions = {}
  ): BatchJobState {
    return this.launchJob('detect_silence', 1, async (jobId, signal) => {
      const initial = this.jobs.get(jobId)!;
      initial.currentBookId = bookId;
      initial.currentBookTitle = bookTitle;
      initial.stage = 'Starting silence detection…';
      this.events.emitBatchProgress(initial);

      try {
        const result = await detectSilenceChapters(
          trackInputs,
          {
            noiseDb: options.noiseDb,
            minSilenceSec: options.minSilenceSec,
            minChapterSec: options.minChapterSec,
            timeoutMs: options.timeoutMs,
            onProgress: (update) => {
              const current = this.jobs.get(jobId);
              if (!current) return;
              const gapLabel =
                update.silenceCount === 1
                  ? '1 silence gap found'
                  : `${update.silenceCount} silence gaps found`;
              const nextStage =
                update.trackCount > 1
                  ? `Analyzing track ${update.trackIndex + 1}/${update.trackCount} (${gapLabel})`
                  : `Analyzing audio (${gapLabel})`;
              const stageChanged = current.stage !== nextStage;
              current.stage = nextStage;
              current.currentFile = update.trackName;
              current.percent = Math.max(current.percent, Math.min(99, update.percent));

              const now = Date.now();
              const lastEmit = this.lastTelemetryEmitMs.get(jobId) ?? 0;
              if (stageChanged || now - lastEmit >= 200) {
                this.lastTelemetryEmitMs.set(jobId, now);
                this.events.emitBatchProgress(current);
              }
            },
          },
          signal
        );

        this.silenceDetectResults.set(jobId, { bookId, result });
        while (this.silenceDetectResults.size > 20) {
          const oldestKey = this.silenceDetectResults.keys().next().value;
          if (!oldestKey || oldestKey === jobId) break;
          this.silenceDetectResults.delete(oldestKey);
        }

        const done = this.jobs.get(jobId)!;
        done.status = 'completed';
        done.completedBooks = 1;
        done.succeededCount = 1;
        done.skippedCount = 0;
        done.failedCount = 0;
        done.currentBookId = null;
        done.currentBookTitle = null;
        this.clearJobTelemetry(done);
        done.percent = 100;
        done.results = [
          {
            bookId,
            title: bookTitle,
            status: 'succeeded',
            message: `Detected ${result.chapters.length} chapter${result.chapters.length === 1 ? '' : 's'} from ${result.silenceCount} silence gap${result.silenceCount === 1 ? '' : 's'}`,
          },
        ];
        done.finishedAt = new Date().toISOString();
        this.events.emitBatchProgress(done);
        return this.cloneJob(done);
      } catch (err) {
        const current = this.jobs.get(jobId)!;
        current.currentBookId = null;
        current.currentBookTitle = null;
        this.clearJobTelemetry(current);
        current.finishedAt = new Date().toISOString();
        if (isAbortError(err) || signal.aborted) {
          current.status = 'cancelled';
        } else {
          current.status = 'failed';
          const msg = err instanceof Error ? err.message : String(err);
          current.error = msg;
          current.failedCount = 1;
          current.completedBooks = 1;
          current.results = [
            {
              bookId,
              title: bookTitle,
              status: 'failed',
              message: msg,
            },
          ];
        }
        this.events.emitBatchProgress(current);
        return this.cloneJob(current);
      } finally {
        this.lastTelemetryEmitMs.delete(jobId);
        this.activeJobs.delete(jobId);
      }
    });
  }

  private enqueueIntoRunningJob<TOptions>(
    kind: BatchJobKind,
    ids: string[],
    options: TOptions
  ): BatchJobState | null {
    for (const [jobId, entry] of this.activeJobs.entries()) {
      if (entry.kind !== kind || entry.cancelRequested || !entry.enqueue) continue;
      const job = this.jobs.get(jobId);
      if (job?.status !== 'running') continue;

      const added = entry.enqueue(ids, options);
      if (added > 0) {
        job.totalBooks += added;
        job.percent = Math.round((job.completedBooks / Math.max(1, job.totalBooks)) * 100);
        this.events.emitBatchProgress(job);
      }
      return this.cloneJob(job);
    }
    return null;
  }

  private launchQueueableJob<TOptions>(
    kind: BatchJobKind,
    ids: string[],
    options: TOptions,
    runner: (
      jobId: string,
      queue: BatchQueueItem<TOptions>[],
      signal: AbortSignal
    ) => Promise<BatchJobState>
  ): BatchJobState {
    const uniqueIds = Array.from(new Set(ids));
    const existing = this.enqueueIntoRunningJob(kind, uniqueIds, options);
    if (existing) {
      return existing;
    }

    const seenIds = new Set<string>(uniqueIds);
    const queue: BatchQueueItem<TOptions>[] = uniqueIds.map((id) => ({ id, options }));
    const enqueue = (newIds: string[], newOptions: unknown): number => {
      let added = 0;
      for (const id of newIds) {
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        queue.push({ id, options: newOptions as TOptions });
        added++;
      }
      return added;
    };

    return this.launchJob(
      kind,
      queue.length,
      (jobId, signal) => runner(jobId, queue, signal),
      enqueue
    );
  }

  private launchJob(
    kind: BatchJobKind,
    totalBooks: number,
    runner: (jobId: string, signal: AbortSignal) => Promise<BatchJobState>,
    enqueue?: (ids: string[], options: unknown) => number,
    ownerUserId?: string | null,
    initialCurrent?: { bookId: string | null; bookTitle: string | null }
  ): BatchJobState {
    const job = this.createJob(kind, totalBooks, ownerUserId);
    if (initialCurrent) {
      job.currentBookId = initialCurrent.bookId;
      job.currentBookTitle = initialCurrent.bookTitle;
    }
    const abortController = new AbortController();
    const promise = Promise.resolve().then(() => runner(job.jobId, abortController.signal));
    this.activeJobs.set(job.jobId, {
      kind,
      promise,
      abortController,
      cancelRequested: false,
      enqueue,
    });
    this.events.emitBatchProgress(job);
    return this.cloneJob(job);
  }

  private async runSequentialSeriesJob<TOptions>(
    jobId: string,
    queue: BatchQueueItem<TOptions>[],
    worker: (
      seriesId: string,
      seriesRow: Series | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<{ status: 'succeeded' | 'skipped' | 'failed'; message?: string }>,
    signal: AbortSignal
  ): Promise<BatchJobState> {
    try {
      let cancelled = false;
      for (let i = 0; i < queue.length; i++) {
        if (signal.aborted) {
          cancelled = true;
          break;
        }

        const item = queue[i]!;
        const seriesId = item.id;
        const seriesRow = this.db.select().from(series).where(eq(series.id, seriesId)).get();
        const title = seriesRow?.name ?? seriesId;

        const current = this.jobs.get(jobId)!;
        current.currentBookId = seriesId;
        current.currentBookTitle = title;
        current.percent = Math.round((current.completedBooks / Math.max(1, queue.length)) * 100);
        this.events.emitBatchProgress(current);

        let itemResult: BatchJobItemResult;
        try {
          const outcome = await worker(seriesId, seriesRow, signal, item.options);
          itemResult = {
            bookId: seriesId,
            title,
            status: outcome.status,
            message: outcome.message,
          };
        } catch (err) {
          if (isAbortError(err) || signal.aborted) {
            cancelled = true;
            break;
          }
          itemResult = {
            bookId: seriesId,
            title,
            status: 'failed',
            message: err instanceof Error ? err.message : String(err),
          };
        }

        const next = this.jobs.get(jobId)!;
        next.results.push(itemResult);
        next.completedBooks = next.results.length;
        if (itemResult.status === 'succeeded') next.succeededCount++;
        else if (itemResult.status === 'skipped') next.skippedCount++;
        else next.failedCount++;
        next.percent = Math.round((next.completedBooks / Math.max(1, queue.length)) * 100);
        this.events.emitBatchProgress(next);

        if (signal.aborted) {
          if (next.completedBooks < queue.length) {
            cancelled = true;
          }
          break;
        }
      }

      const done = this.jobs.get(jobId)!;
      done.currentBookId = null;
      done.currentBookTitle = null;
      done.finishedAt = new Date().toISOString();
      if (cancelled) {
        done.status = 'cancelled';
        done.percent = Math.round((done.completedBooks / Math.max(1, queue.length)) * 100);
      } else {
        done.status = 'completed';
        done.percent = 100;
      }
      this.events.emitBatchProgress(done);

      if (done.succeededCount > 0) {
        this.events.emitLibraryUpdated('entity_updated');
      }

      return this.cloneJob(done);
    } catch (err) {
      const failed = this.jobs.get(jobId)!;
      failed.status = 'failed';
      failed.currentBookId = null;
      failed.currentBookTitle = null;
      failed.error = err instanceof Error ? err.message : String(err);
      failed.finishedAt = new Date().toISOString();
      this.events.emitBatchProgress(failed);
      return this.cloneJob(failed);
    } finally {
      this.activeJobs.delete(jobId);
    }
  }

  private async runSequentialAuthorJob<TOptions>(
    jobId: string,
    queue: BatchQueueItem<TOptions>[],
    worker: (
      authorId: string,
      author: Author | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<{ status: 'succeeded' | 'skipped' | 'failed'; message?: string }>,
    signal: AbortSignal
  ): Promise<BatchJobState> {
    try {
      let cancelled = false;
      for (let i = 0; i < queue.length; i++) {
        if (signal.aborted) {
          cancelled = true;
          break;
        }

        const item = queue[i]!;
        const authorId = item.id;
        const author = this.db.select().from(authors).where(eq(authors.id, authorId)).get();
        const title = author?.name ?? authorId;

        const current = this.jobs.get(jobId)!;
        current.currentBookId = authorId;
        current.currentBookTitle = title;
        current.percent = Math.round((current.completedBooks / Math.max(1, queue.length)) * 100);
        this.events.emitBatchProgress(current);

        let itemResult: BatchJobItemResult;
        try {
          const outcome = await worker(authorId, author, signal, item.options);
          itemResult = {
            bookId: authorId,
            title,
            status: outcome.status,
            message: outcome.message,
          };
        } catch (err) {
          if (isAbortError(err) || signal.aborted) {
            cancelled = true;
            break;
          }
          itemResult = {
            bookId: authorId,
            title,
            status: 'failed',
            message: err instanceof Error ? err.message : String(err),
          };
        }

        const next = this.jobs.get(jobId)!;
        next.results.push(itemResult);
        next.completedBooks = next.results.length;
        if (itemResult.status === 'succeeded') next.succeededCount++;
        else if (itemResult.status === 'skipped') next.skippedCount++;
        else next.failedCount++;
        next.percent = Math.round((next.completedBooks / Math.max(1, queue.length)) * 100);
        this.events.emitBatchProgress(next);

        if (signal.aborted) {
          if (next.completedBooks < queue.length) {
            cancelled = true;
          }
          break;
        }
      }

      const done = this.jobs.get(jobId)!;
      done.currentBookId = null;
      done.currentBookTitle = null;
      done.finishedAt = new Date().toISOString();
      if (cancelled) {
        done.status = 'cancelled';
        done.percent = Math.round((done.completedBooks / Math.max(1, queue.length)) * 100);
      } else {
        done.status = 'completed';
        done.percent = 100;
      }
      this.events.emitBatchProgress(done);

      if (done.succeededCount > 0) {
        this.events.emitLibraryUpdated('entity_updated');
      }

      return this.cloneJob(done);
    } catch (err) {
      const failed = this.jobs.get(jobId)!;
      failed.status = 'failed';
      failed.currentBookId = null;
      failed.currentBookTitle = null;
      failed.error = err instanceof Error ? err.message : String(err);
      failed.finishedAt = new Date().toISOString();
      this.events.emitBatchProgress(failed);
      return this.cloneJob(failed);
    } finally {
      this.activeJobs.delete(jobId);
    }
  }

  private applyBookTelemetry(
    job: BatchJobState,
    update: {
      stage?: string | null;
      currentFile?: string | null;
      transferredBytes?: number | null;
      totalBytes?: number | null;
      transferBytesPerSec?: number | null;
      bookFraction?: number;
    }
  ): void {
    const prevStage = job.stage ?? null;
    const prevFile = job.currentFile ?? null;

    if (update.stage !== undefined) job.stage = update.stage;
    if (update.currentFile !== undefined) job.currentFile = update.currentFile;
    if (update.transferredBytes !== undefined) job.transferredBytes = update.transferredBytes;
    if (update.totalBytes !== undefined) job.totalBytes = update.totalBytes;
    if (update.transferBytesPerSec !== undefined) {
      job.transferBytesPerSec = update.transferBytesPerSec;
    }

    if (typeof update.bookFraction === 'number' && Number.isFinite(update.bookFraction)) {
      const clampedFrac = Math.max(0, Math.min(0.99, update.bookFraction));
      const computed = Math.min(
        99,
        Math.round(((job.completedBooks + clampedFrac) / Math.max(1, job.totalBooks)) * 100)
      );
      job.percent = Math.max(job.percent, computed);
    }

    const stageOrFileChanged =
      (job.stage ?? null) !== prevStage || (job.currentFile ?? null) !== prevFile;
    const now = Date.now();
    const lastEmit = this.lastTelemetryEmitMs.get(job.jobId) ?? 0;
    if (stageOrFileChanged || now - lastEmit >= TELEMETRY_EMIT_INTERVAL_MS) {
      this.lastTelemetryEmitMs.set(job.jobId, now);
      this.events.emitBatchProgress(job);
    }
  }

  private clearJobTelemetry(job: BatchJobState): void {
    job.stage = null;
    job.currentFile = null;
    job.transferredBytes = null;
    job.totalBytes = null;
    job.transferBytesPerSec = null;
  }

  private createJob(
    kind: BatchJobKind,
    totalBooks: number,
    ownerUserId?: string | null
  ): BatchJobState {
    const job: BatchJobState = {
      jobId: generateId(),
      kind,
      ownerUserId: ownerUserId ?? null,
      status: 'running',
      totalBooks,
      completedBooks: 0,
      succeededCount: 0,
      skippedCount: 0,
      failedCount: 0,
      currentBookId: null,
      currentBookTitle: null,
      percent: 0,
      stage: null,
      currentFile: null,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      results: [],
      error: null,
    };

    this.jobs.set(job.jobId, job);
    this.trimOldJobs();
    return job;
  }

  private trimOldJobs(): void {
    if (this.jobs.size <= MAX_RETAINED_JOBS) return;
    const finished = Array.from(this.jobs.values())
      .filter((j) => !isBatchJobActive(j.status))
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    while (this.jobs.size > MAX_RETAINED_JOBS && finished.length > 0) {
      const oldest = finished.shift();
      if (oldest) this.jobs.delete(oldest.jobId);
    }
  }

  private cloneJob(job: BatchJobState): BatchJobState {
    return {
      ...job,
      results: job.results.map((r) => ({ ...r })),
    };
  }

  private async runSequentialJob<TOptions>(
    jobId: string,
    queue: BatchQueueItem<TOptions>[],
    worker: (
      bookId: string,
      book: Book | undefined,
      signal: AbortSignal,
      options: TOptions
    ) => Promise<{ status: 'succeeded' | 'skipped' | 'failed'; message?: string }>,
    completionReason: 'book_updated' | 'scan',
    signal: AbortSignal
  ): Promise<BatchJobState> {
    try {
      let cancelled = false;
      for (let i = 0; i < queue.length; i++) {
        if (signal.aborted) {
          cancelled = true;
          break;
        }

        const item = queue[i]!;
        const bookId = item.id;
        const book = this.db.select().from(books).where(eq(books.id, bookId)).get();
        const title = book?.title ?? bookId;

        const current = this.jobs.get(jobId)!;
        current.currentBookId = bookId;
        current.currentBookTitle = title;
        current.percent = Math.round((current.completedBooks / Math.max(1, queue.length)) * 100);
        this.events.emitBatchProgress(current);

        let itemResult: BatchJobItemResult;
        try {
          const outcome = await worker(bookId, book, signal, item.options);
          itemResult = {
            bookId,
            title,
            status: outcome.status,
            message: outcome.message,
          };
        } catch (err) {
          if (isAbortError(err) || signal.aborted) {
            cancelled = true;
            break;
          }
          itemResult = {
            bookId,
            title,
            status: 'failed',
            message: err instanceof Error ? err.message : String(err),
          };
        }

        const next = this.jobs.get(jobId)!;
        this.clearJobTelemetry(next);
        next.results.push(itemResult);
        next.completedBooks = next.results.length;
        if (itemResult.status === 'succeeded') next.succeededCount++;
        else if (itemResult.status === 'skipped') next.skippedCount++;
        else next.failedCount++;
        next.percent = Math.round((next.completedBooks / Math.max(1, queue.length)) * 100);
        this.events.emitBatchProgress(next);

        if (signal.aborted) {
          if (next.completedBooks < queue.length) {
            cancelled = true;
          }
          break;
        }
      }

      const done = this.jobs.get(jobId)!;
      done.currentBookId = null;
      done.currentBookTitle = null;
      this.clearJobTelemetry(done);
      done.finishedAt = new Date().toISOString();
      if (cancelled) {
        done.status = 'cancelled';
        done.percent = Math.round((done.completedBooks / Math.max(1, queue.length)) * 100);
      } else {
        done.status = 'completed';
        done.percent = 100;
      }
      this.events.emitBatchProgress(done);

      if (done.succeededCount > 0 || (completionReason === 'scan' && done.completedBooks > 0)) {
        this.events.emitLibraryUpdated(completionReason);
      }

      return this.cloneJob(done);
    } catch (err) {
      const failed = this.jobs.get(jobId)!;
      failed.status = 'failed';
      failed.currentBookId = null;
      failed.currentBookTitle = null;
      this.clearJobTelemetry(failed);
      failed.error = err instanceof Error ? err.message : String(err);
      failed.finishedAt = new Date().toISOString();
      this.events.emitBatchProgress(failed);
      return this.cloneJob(failed);
    } finally {
      this.lastTelemetryEmitMs.delete(jobId);
      this.activeJobs.delete(jobId);
    }
  }
}
