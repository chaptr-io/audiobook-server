import { basename } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { books, tracks } from '../../../db/schema';
import { getInboxConfig, getWriteSidecarMetadata } from '../../../lib/app-settings';
import type { AudibleRegion } from '../../../lib/audible';
import { isAbortError } from '../../../lib/ffprobe';
import { analyzeBookLoudness, type LoudnessMeasurement } from '../../../lib/loudness';
import { resolvePathInsideRoot } from '../../../lib/path-safety';
import { resolveSidecarMetadataPath, writeSidecarLoudness } from '../../../lib/sidecar';
import { recordBookHistory } from '../../book-history';
import type { BatchJobItemResult, BatchJobKind, BatchJobState } from '../../events';
import {
  executeInboxImportItem,
  type InboxStagedItem,
  InboxValidationError,
  invalidateInboxListingCache,
  scanInbox,
  validateInboxPath,
} from '../../inbox';
import { recordInboxHistory } from '../../inbox-history';
import { getBookRootDir, getTrackRootDir } from '../../libraries';
import { executeOrganizePlan, type InternalOrganizePlan } from '../../organizer';
import { buildItemDetails, formatBatchBytes, formatBatchDuration } from '../result-details';
import { type BatchJobHost, type InboxScanResult, MAX_RETAINED_INBOX_SCANS } from './host';

export function pruneInboxScanResultsFromCache(
  inboxScanResults: Map<string, InboxScanResult>,
  sourceRelativePaths: string[]
): void {
  if (sourceRelativePaths.length === 0) return;
  invalidateInboxListingCache();
  const removedSet = new Set(
    sourceRelativePaths.map((p) =>
      p
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '')
        .toLowerCase()
    )
  );
  for (const [scanJobId, cached] of inboxScanResults.entries()) {
    const filtered = cached.items.filter((it) => {
      const normPath = it.sourceRelativePath
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '')
        .toLowerCase();
      return !removedSet.has(normPath);
    });
    if (filtered.length !== cached.items.length) {
      inboxScanResults.set(scanJobId, { ...cached, items: filtered });
    }
  }
}

export function startBatchOrganize(
  host: BatchJobHost,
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
  const lockIds = libraryIdsToLock.length > 0 ? libraryIdsToLock : internalPlan.affectedLibraryIds;

  const total = targetMovable.length;
  const jobKind: BatchJobKind = targetMovable.some((it) => it.libraryChanged)
    ? 'move_library'
    : 'organize';

  return host.launchJob(
    jobKind,
    total,
    async (jobId, signal) => {
      try {
        if (total === 0) {
          const done = host.getJobRef(jobId)!;
          done.status = 'completed';
          done.percent = 100;
          done.finishedAt = new Date().toISOString();
          host.events.emitBatchProgress(done);
          return host.cloneJob(done);
        }

        const outcome = await executeOrganizePlan({
          db: host.db,
          sqlite: host.sqlite,
          embedder: host.embedder,
          coversDir: host.config.coversDir,
          internalPlan,
          selectedBookIds: selectedSet,
          signal,
          onStartBook: (bookId, title) => {
            const current = host.getJobRef(jobId)!;
            current.currentBookId = bookId;
            current.currentBookTitle = title;
            current.percent = Math.round((current.completedBooks / Math.max(1, total)) * 100);
            host.events.emitBatchProgress(current);
          },
          onBookProgress: (bookId, update) => {
            const current = host.getJobRef(jobId);
            if (!current || current.currentBookId !== bookId) return;
            host.applyBookTelemetry(current, update);
          },
          onFinishBook: (itemResult) => {
            const next = host.getJobRef(jobId)!;
            host.clearJobTelemetry(next);
            next.results.push(itemResult);
            next.completedBooks++;
            if (itemResult.status === 'succeeded') next.succeededCount++;
            else if (itemResult.status === 'skipped') next.skippedCount++;
            else next.failedCount++;
            next.percent = Math.round((next.completedBooks / Math.max(1, total)) * 100);
            host.events.emitBatchProgress(next);
          },
        });

        const done = host.getJobRef(jobId)!;
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.finishedAt = new Date().toISOString();
        if (outcome.cancelled) {
          done.status = 'cancelled';
          done.percent = Math.round((done.completedBooks / Math.max(1, total)) * 100);
        } else {
          done.status = 'completed';
          done.percent = 100;
        }
        host.events.emitBatchProgress(done);

        if (outcome.succeededCount > 0) {
          const singleBookId =
            done.results.length === 1 && done.results[0]?.status === 'succeeded'
              ? done.results[0].bookId
              : undefined;
          const singleLibraryId =
            outcome.modifiedLibraryIds.size === 1
              ? Array.from(outcome.modifiedLibraryIds)[0]
              : undefined;
          host.events.emitLibraryUpdated('book_updated', singleBookId, singleLibraryId);
        }

        return host.cloneJob(done);
      } catch (err) {
        const failed = host.getJobRef(jobId)!;
        failed.status = 'failed';
        failed.currentBookId = null;
        failed.currentBookTitle = null;
        host.clearJobTelemetry(failed);
        failed.error = err instanceof Error ? err.message : String(err);
        failed.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(failed);
        return host.cloneJob(failed);
      } finally {
        for (const libId of lockIds) {
          host.organizingLibraryIds.delete(libId);
        }
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    undefined,
    undefined,
    {
      conflictingKinds: [
        'organize',
        'move_library',
        'convert',
        'batch_delete',
        'import',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
        'embed',
        'rescan',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      libraryIds: lockIds,
      lockOrganizingLibraryIds: lockIds,
    }
  );
}

export function startInboxImportJob(
  host: BatchJobHost,
  items: InboxStagedItem[],
  options: {
    inboxPath: string;
    analyzeLoudness?: boolean;
    triggeredByUserId?: string | null;
    triggeredByUsername?: string | null;
  }
): BatchJobState {
  const lockIds = Array.from(
    new Set(items.map((it) => it.targetLibraryId).filter((id): id is string => Boolean(id)))
  );

  const total = items.length;
  const firstItem = items[0];

  return host.launchJob(
    'import',
    total,
    async (jobId, signal) => {
      let locksReleased = false;
      const releaseLocks = () => {
        if (locksReleased) return;
        locksReleased = true;
        for (const libId of lockIds) {
          host.organizingLibraryIds.delete(libId);
        }
      };

      try {
        if (total === 0) {
          releaseLocks();
          const done = host.getJobRef(jobId)!;
          done.status = 'completed';
          done.percent = 100;
          done.finishedAt = new Date().toISOString();
          host.events.emitBatchProgress(done);
          return host.cloneJob(done);
        }

        const affectedLibraryIds = new Set<string>();
        let cancelled = false;

        for (let i = 0; i < items.length; i++) {
          if (signal.aborted) {
            cancelled = true;
            break;
          }

          const item = items[i]!;
          const current = host.getJobRef(jobId)!;
          current.currentBookId = item.id;
          current.currentBookTitle = item.title;
          current.percent = Math.round((current.completedBooks / Math.max(1, total)) * 100);
          host.events.emitBatchProgress(current);

          let itemResult: BatchJobItemResult;
          let cancelledAfterImport = false;
          try {
            let importedBookId: string | undefined;
            const outcome = await executeInboxImportItem(
              { config: host.config, db: host.db, fetchFn: host.getFetchFn() },
              {
                inboxPath: options.inboxPath,
                item,
                signal,
                onProgress: (update) => {
                  const active = host.getJobRef(jobId);
                  if (!active || active.currentBookId !== item.id) return;
                  host.applyBookTelemetry(active, update);
                },
                onAfterMove: async (movedInfo) => {
                  if (movedInfo.existingBookId) {
                    importedBookId = movedInfo.existingBookId;
                    return;
                  }
                  const active = host.getJobRef(jobId);
                  if (active && active.currentBookId === item.id) {
                    host.applyBookTelemetry(active, {
                      stage: 'Indexing into library',
                      currentFile: null,
                      transferBytesPerSec: null,
                      bookFraction: 0.96,
                    });
                  }
                  const indexResult = await host.scanner.indexBookFolder({
                    libraryId: movedInfo.libraryId,
                    folderId: item.targetFolderId,
                    relativePath: movedInfo.targetRelativePath,
                    signal,
                  });
                  if (!indexResult.ok || !indexResult.bookId) {
                    throw new Error(
                      `Indexing failed (files rolled back to inbox): ${indexResult.error ?? 'unknown error'}`
                    );
                  }
                  importedBookId = indexResult.bookId;
                },
              }
            );
            let analyzedLoudness: LoudnessMeasurement | null = null;
            const finalOutcomeStatus = outcome.status;
            const finalOutcomeMessage = outcome.message;
            if (outcome.status === 'succeeded' && importedBookId) {
              affectedLibraryIds.add(outcome.libraryId);
              recordBookHistory(host.db, {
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

              const itemHasImportedAudio =
                item.mediaKind !== 'ebook' && item.importAction !== 'attach_ebook';
              if (options.analyzeLoudness !== false && itemHasImportedAudio && !signal.aborted) {
                try {
                  const activeTracks = host.db
                    .select()
                    .from(tracks)
                    .where(and(eq(tracks.bookId, importedBookId), isNull(tracks.missingAt)))
                    .orderBy(asc(tracks.trackIndex))
                    .all();

                  const trackInputs: Array<{ path: string; durationSec: number }> = [];
                  for (const t of activeTracks) {
                    const absTrackPath = resolvePathInsideRoot(
                      getTrackRootDir(host.db, host.config, t),
                      t.relativePath
                    );
                    if (absTrackPath) {
                      trackInputs.push({ path: absTrackPath, durationSec: t.durationSec });
                    }
                  }

                  if (trackInputs.length > 0) {
                    const activeForLoudness = host.getJobRef(jobId);
                    if (activeForLoudness && activeForLoudness.currentBookId === item.id) {
                      host.applyBookTelemetry(activeForLoudness, {
                        stage: 'Analyzing loudness',
                        currentFile: activeTracks[0]?.filename ?? null,
                        transferBytesPerSec: null,
                        bookFraction: 0.96,
                      });
                      host.events.emitBatchProgress(activeForLoudness);
                    }

                    let lastWindowIndex = -1;
                    let lastEmitAt = 0;
                    const { measurement } = await analyzeBookLoudness(
                      trackInputs,
                      signal,
                      (progress) => {
                        const active = host.getJobRef(jobId);
                        if (!active || active.currentBookId !== item.id) return;
                        const now = Date.now();
                        const windowChanged = progress.windowIndex !== lastWindowIndex;
                        if (!windowChanged && now - lastEmitAt < 150) return;
                        lastEmitAt = now;
                        lastWindowIndex = progress.windowIndex;

                        host.applyBookTelemetry(active, {
                          stage:
                            progress.totalWindows > 1
                              ? `Analyzing sample ${progress.windowIndex + 1}/${progress.totalWindows}`
                              : 'Analyzing loudness',
                          currentFile: basename(progress.filePath),
                          transferBytesPerSec: null,
                          bookFraction: 0.96 + progress.overallFraction * 0.04,
                        });
                        host.events.emitBatchProgress(active);
                      }
                    );

                    if (measurement) {
                      analyzedLoudness = measurement;
                      const nowIso = new Date().toISOString();
                      host.db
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

                      const importedBook = host.db
                        .select()
                        .from(books)
                        .where(eq(books.id, importedBookId))
                        .get();
                      if (importedBook && getWriteSidecarMetadata(host.db)) {
                        const bookRootDir = getBookRootDir(host.db, host.config, importedBook);
                        const sidecarPath = resolveSidecarMetadataPath(
                          bookRootDir,
                          importedBook.relativePath
                        );
                        if (sidecarPath) {
                          writeSidecarLoudness(sidecarPath, {
                            integratedLufs: measurement.integratedLufs,
                            truePeakDb: measurement.truePeakDb,
                            lra: measurement.lra,
                            analyzedAt: nowIso,
                          });
                        }
                      }
                    }
                  }
                } catch (loudnessErr) {
                  if (isAbortError(loudnessErr) || signal.aborted) {
                    // Book is already imported and indexed; record it as succeeded before cancelling.
                    cancelledAfterImport = true;
                  }
                  // Non-fatal: the book is already imported and indexed
                }
              }
              recordInboxHistory(host.db, {
                action: 'imported',
                sourcePath: item.sourceRelativePath,
                title: item.title,
                author: item.authors.length > 0 ? item.authors.join(', ') : null,
                bookId: importedBookId,
                libraryId: outcome.libraryId,
                audibleMatched: Boolean(item.asin),
                actorUserId: options.triggeredByUserId ?? null,
                actorUsername: options.triggeredByUsername ?? null,
              });
            } else {
              recordInboxHistory(host.db, {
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
            const importDetails = buildItemDetails([
              item.authors.length > 0 && { label: 'Author', value: item.authors.join(', ') },
              item.series && {
                label: 'Series',
                value: item.seriesIndex ? `${item.series} #${item.seriesIndex}` : item.series,
              },
              item.trackCount > 0 && { label: 'Tracks', value: String(item.trackCount) },
              item.sizeBytes > 0 && {
                label: 'Size',
                value: formatBatchBytes(item.sizeBytes),
                mono: true,
              },
              item.durationSec > 0 && {
                label: 'Duration',
                value: formatBatchDuration(item.durationSec),
              },
              item.matchStatus && {
                label: 'Match',
                value: item.matchedSource
                  ? `${item.matchStatus} (${item.matchedSource})`
                  : item.matchStatus,
              },
              analyzedLoudness && {
                label: 'Loudness',
                value: `${analyzedLoudness.integratedLufs.toFixed(1)} LUFS`,
                mono: true,
              },
              item.sourceRelativePath && {
                label: 'Source',
                value: item.sourceRelativePath,
                mono: true,
                fullWidth: true,
              },
              outcome.targetRelativePath && {
                label: 'Destination',
                value: outcome.targetRelativePath,
                mono: true,
                fullWidth: true,
              },
              item.warnings.length > 0 && {
                label: 'Warnings',
                value: item.warnings.join('; '),
                tone: 'warning',
                fullWidth: true,
              },
            ]);
            itemResult = {
              bookId: item.id,
              ...(importedBookId ? { importedBookId } : {}),
              title: item.title,
              status: finalOutcomeStatus,
              message: finalOutcomeMessage,
              ...(importDetails ? { details: importDetails } : {}),
            };
          } catch (err) {
            if (isAbortError(err) || signal.aborted) {
              cancelled = true;
              break;
            }
            const errMsg = err instanceof Error ? err.message : String(err);
            recordInboxHistory(host.db, {
              action: 'failed',
              sourcePath: item.sourceRelativePath,
              title: item.title,
              author: item.authors.length > 0 ? item.authors.join(', ') : null,
              libraryId: item.targetLibraryId ?? null,
              actorUserId: options.triggeredByUserId ?? null,
              actorUsername: options.triggeredByUsername ?? null,
              error: errMsg,
            });
            const failImportDetails = buildItemDetails([
              item.authors.length > 0 && { label: 'Author', value: item.authors.join(', ') },
              item.sourceRelativePath && {
                label: 'Source',
                value: item.sourceRelativePath,
                mono: true,
                fullWidth: true,
              },
            ]);
            itemResult = {
              bookId: item.id,
              title: item.title,
              status: 'failed',
              message: errMsg,
              ...(failImportDetails ? { details: failImportDetails } : {}),
            };
          }

          const next = host.getJobRef(jobId)!;
          host.clearJobTelemetry(next);
          next.results.push(itemResult);
          next.completedBooks++;
          if (itemResult.status === 'succeeded') next.succeededCount++;
          else next.failedCount++;
          next.percent = Math.round((next.completedBooks / Math.max(1, total)) * 100);
          host.events.emitBatchProgress(next);

          if (cancelledAfterImport || (signal.aborted && next.completedBooks < items.length)) {
            cancelled = true;
            break;
          }
        }

        releaseLocks();

        const succeededIds = new Set<string>();
        const succeededSourcePaths = new Set<string>();
        const completedJob = host.getJobRef(jobId);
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
          invalidateInboxListingCache();
          for (const [scanJobId, cached] of host.inboxScanResults.entries()) {
            const filtered = cached.items.filter((it) => {
              const normPath = it.sourceRelativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
              return !succeededIds.has(it.id) && !succeededSourcePaths.has(normPath);
            });
            if (filtered.length !== cached.items.length) {
              host.inboxScanResults.set(scanJobId, { ...cached, items: filtered });
            }
          }
        }

        // Notify clients for affected libraries without walking unrelated library folders
        for (const libId of affectedLibraryIds) {
          host.events.emitLibraryUpdated('scan', undefined, libId);
        }

        const done = host.getJobRef(jobId)!;
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.finishedAt = new Date().toISOString();
        if (cancelled) {
          done.status = 'cancelled';
          done.percent = Math.round((done.completedBooks / Math.max(1, total)) * 100);
        } else {
          done.status = 'completed';
          done.percent = 100;
        }
        host.events.emitBatchProgress(done);

        return host.cloneJob(done);
      } catch (err) {
        const failed = host.getJobRef(jobId)!;
        failed.status = 'failed';
        failed.currentBookId = null;
        failed.currentBookTitle = null;
        host.clearJobTelemetry(failed);
        failed.error = err instanceof Error ? err.message : String(err);
        failed.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(failed);
        return host.cloneJob(failed);
      } finally {
        releaseLocks();
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    null,
    firstItem ? { bookId: firstItem.id, bookTitle: firstItem.title } : undefined,
    {
      conflictingKinds: [
        'import',
        'inbox_scan',
        'inbox_delete',
        'organize',
        'move_library',
        'convert',
        'batch_delete',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
        'embed',
        'rescan',
        'backup',
        'backup_restore',
      ],
      libraryIds: lockIds,
      lockOrganizingLibraryIds: lockIds,
    }
  );
}

function buildInboxScanJobResult(item: InboxStagedItem): BatchJobItemResult {
  const scanDetails = buildItemDetails([
    item.authors.length > 0 && { label: 'Author', value: item.authors.join(', ') },
    {
      label: 'Status',
      value: item.status === 'conflict' ? 'Conflict' : 'Ready',
      tone: item.status === 'conflict' ? 'warning' : 'positive',
    },
    item.matchStatus && {
      label: 'Match',
      value: item.matchedSource ? `${item.matchStatus} (${item.matchedSource})` : item.matchStatus,
    },
    item.trackCount > 0 && { label: 'Tracks', value: String(item.trackCount) },
    item.sizeBytes > 0 && {
      label: 'Size',
      value: formatBatchBytes(item.sizeBytes),
      mono: true,
    },
    item.durationSec > 0 && {
      label: 'Duration',
      value: formatBatchDuration(item.durationSec),
    },
    item.sourceRelativePath && {
      label: 'Source',
      value: item.sourceRelativePath,
      mono: true,
      fullWidth: true,
    },
    item.conflictReason && {
      label: 'Conflict',
      value: item.conflictReason,
      tone: 'warning',
      fullWidth: true,
    },
    item.warnings.length > 0 && {
      label: 'Warnings',
      value: item.warnings.join('; '),
      tone: 'warning',
      fullWidth: true,
    },
  ]);
  return {
    bookId: item.id,
    title: item.title,
    status: 'succeeded',
    message: item.authors.length > 0 ? item.authors.join(', ') : undefined,
    ...(scanDetails ? { details: scanDetails } : {}),
  };
}

export function startInboxScanJob(
  host: BatchJobHost,
  options: {
    region?: AudibleRegion;
    autoQuickMatch?: boolean;
    force?: boolean;
    skipMatched?: boolean;
    hardcoverToken?: string;
  } = {}
): BatchJobState {
  const existingScan = host.hasActiveJobKind(['inbox_scan']);
  if (existingScan) {
    return existingScan;
  }

  const inboxConfig = getInboxConfig(host.db, host.config);
  const validation = validateInboxPath(host.db, inboxConfig.inboxPath, [
    host.config.DATA_DIR,
    host.config.coversDir,
    host.config.backupsDir,
  ]);
  if (!validation.valid || !validation.normalizedPath) {
    throw new InboxValidationError(validation.error ?? 'Inbox path is not configured', 400);
  }

  return host.launchJob(
    'inbox_scan',
    0,
    async (jobId, signal) => {
      try {
        const result = await scanInbox(
          { config: host.config, db: host.db, fetchFn: host.getFetchFn() },
          {
            region: options.region,
            autoQuickMatch: options.autoQuickMatch,
            force: options.force,
            skipMatched: options.skipMatched,
            hardcoverToken: options.hardcoverToken,
            signal,
            onPartialResult: (partial) => {
              host.inboxScanResults.set(jobId, partial);
              const current = host.getJobRef(jobId);
              if (!current) return;
              current.results = partial.items.map(buildInboxScanJobResult);
              current.succeededCount = partial.items.length;
              host.lastTelemetryEmitMs.set(jobId, Date.now());
              host.events.emitBatchProgress(current);
            },
            onProgress: (update) => {
              const current = host.getJobRef(jobId);
              if (!current) return;
              const stageChanged = current.stage !== update.stage;
              const detailChanged =
                update.detail !== undefined && current.currentFile !== update.detail;
              current.stage = update.stage;
              current.totalBooks = update.totalBooks;
              current.completedBooks = update.completedBooks;
              if (update.currentTitle !== undefined) {
                current.currentBookTitle = update.currentTitle;
              }
              if (update.detail !== undefined) {
                current.currentFile = update.detail;
              }
              current.percent = Math.max(current.percent, Math.min(99, update.percent));

              const now = Date.now();
              const lastEmit = host.lastTelemetryEmitMs.get(jobId) ?? 0;
              const phaseFinished =
                update.totalBooks > 0 && update.completedBooks >= update.totalBooks;
              if (stageChanged || detailChanged || phaseFinished || now - lastEmit >= 150) {
                host.lastTelemetryEmitMs.set(jobId, now);
                host.events.emitBatchProgress(current);
              }
            },
          }
        );

        host.inboxScanResults.set(jobId, result);
        host.setLatestInboxScanJobId(jobId);
        while (host.inboxScanResults.size > MAX_RETAINED_INBOX_SCANS) {
          const oldestKey = host.inboxScanResults.keys().next().value;
          if (!oldestKey || oldestKey === jobId) break;
          host.inboxScanResults.delete(oldestKey);
        }

        const done = host.getJobRef(jobId)!;
        done.status = 'completed';
        done.totalBooks = result.items.length;
        done.completedBooks = result.items.length;
        done.succeededCount = result.items.length;
        done.skippedCount = 0;
        done.failedCount = 0;
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.percent = 100;
        done.results = result.items.map(buildInboxScanJobResult);
        done.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(done);
        return host.cloneJob(done);
      } catch (err) {
        const current = host.getJobRef(jobId)!;
        current.currentBookId = null;
        current.currentBookTitle = null;
        host.clearJobTelemetry(current);
        current.finishedAt = new Date().toISOString();
        if (isAbortError(err) || signal.aborted) {
          current.status = 'cancelled';
        } else {
          current.status = 'failed';
          current.error = err instanceof Error ? err.message : String(err);
        }
        host.events.emitBatchProgress(current);
        return host.cloneJob(current);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    undefined,
    undefined,
    {
      conflictingKinds: ['inbox_scan', 'import', 'inbox_delete'],
    }
  );
}
