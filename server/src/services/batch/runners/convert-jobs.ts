import { inArray } from 'drizzle-orm';
import { books } from '../../../db/schema';
import { isAbortError } from '../../../lib/ffprobe';
import { recordActivity } from '../../activity-log';
import {
  type ConvertBitratePreset,
  type ConvertBookProgress,
  type ConvertBookResult,
  type ConvertOriginalHandling,
  type ConvertTargetFormat,
  copyAndFinalizeBookAudio,
  prepareAndEncodeBookAudio,
} from '../../audio-converter';
import type { BookHistoryActor } from '../../book-history';
import type { BatchConvertTelemetry, BatchJobState } from '../../events';
import {
  buildItemDetails,
  formatBatchBytes,
  formatBatchDuration,
  formatBatchSizeDelta,
} from '../result-details';
import type { BatchJobHost } from './host';

export interface BatchConvertPerBookOverride {
  bitrate?: ConvertBitratePreset;
  mono?: boolean;
}

export interface BatchConvertJobOptions {
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono?: boolean;
  perBookOptions?: Record<string, BatchConvertPerBookOverride>;
  sourceVersionId?: string;
  originalHandling?: ConvertOriginalHandling;
  actor?: BookHistoryActor;
}

function formatConvertStageLabel(progress: ConvertBookProgress): string {
  const t = progress.telemetry;
  if (t) {
    switch (t.phase) {
      case 'preparing':
        return 'Preparing tracks & chapters';
      case 'encoding':
        if (t.isStreamCopy) return 'Stream copying audio';
        if ((t.totalChunks ?? 0) > 1) {
          const codecName = t.format === 'opus' ? 'Opus' : 'AAC';
          return `Encoding ${codecName} chunks (${t.completedChunks ?? 0}/${t.totalChunks})`;
        }
        return t.format === 'opus' ? 'Encoding Opus audio' : 'Encoding AAC audio';
      case 'muxing':
        return (t.totalChunks ?? 0) > 1
          ? `Muxing ${t.totalChunks} chunks & chapters`
          : 'Muxing chapters & metadata';
      case 'copying':
        return 'Copying to library';
      case 'finalizing':
        return 'Probing & updating library';
    }
  }
  switch (progress.stage) {
    case 'preparing':
      return 'Preparing tracks & chapters';
    case 'converting':
      return 'Encoding audio';
    case 'copying':
      return 'Copying to library';
    case 'finalizing':
      return 'Probing & updating library';
  }
}

function formatConvertResultMessage(result: {
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono: boolean;
  isStreamCopy: boolean;
  originalBytes: number;
  convertedBytes: number;
  savedBytes: number;
}): string {
  const codec = result.isStreamCopy
    ? 'Stream copy'
    : result.format === 'opus'
      ? `Opus ${result.bitrate}${result.mono ? ' mono' : ''}`
      : `AAC ${result.bitrate}`;
  const sizePart =
    result.originalBytes > 0
      ? `${formatBatchBytes(result.originalBytes)} → ${formatBatchBytes(result.convertedBytes)}`
      : formatBatchBytes(result.convertedBytes);
  if (result.originalBytes > 0) {
    const deltaPct = Math.round(
      ((result.convertedBytes - result.originalBytes) / result.originalBytes) * 100
    );
    const pctStr = deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`;
    return `M4B (${codec}) · ${sizePart} (${pctStr})`;
  }
  return `M4B (${codec}) · ${sizePart}`;
}

export function startBatchConvertJob(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchConvertJobOptions,
  existingJobId?: string
): BatchJobState {
  const uniqueIds = Array.from(new Set(bookIds));
  const affectedLibs =
    uniqueIds.length > 0
      ? Array.from(
          new Set(
            host.db
              .select({ libraryId: books.libraryId })
              .from(books)
              .where(inArray(books.id, uniqueIds))
              .all()
              .map((row) => row.libraryId)
              .filter((id): id is string => Boolean(id))
          )
        )
      : [];

  return host.launchJob(
    'convert',
    uniqueIds.length,
    async (jobId, signal) => {
      try {
        const startedAtMs = Date.now();
        const targetBooks =
          uniqueIds.length > 0
            ? host.db.select().from(books).where(inArray(books.id, uniqueIds)).all()
            : [];
        const job = host.getJobRef(jobId)!;
        if (!existingJobId) {
          job.totalBooks = targetBooks.length;
        }
        host.events.emitBatchProgress(job);

        if (targetBooks.length === 0) {
          job.status = 'completed';
          job.percent = 100;
          job.finishedAt = new Date().toISOString();
          host.events.emitBatchProgress(job);
          return host.cloneJob(job);
        }

        let totalOriginalBytes = 0;
        let totalConvertedBytes = 0;
        let totalSourceTracks = 0;
        let totalChapters = 0;
        let totalDurationSec = 0;
        let allStreamCopy = true;
        const itemSummaries: Array<{
          bookId: string;
          title: string;
          status: 'succeeded' | 'failed';
          originalBytes?: number;
          convertedBytes?: number;
          savedBytes?: number;
          error?: string;
        }> = [];

        const recordSucceededBook = (
          book: (typeof targetBooks)[number],
          result: ConvertBookResult
        ) => {
          totalOriginalBytes += result.originalBytes;
          totalConvertedBytes += result.convertedBytes;
          totalSourceTracks += result.originalTrackCount;
          totalChapters += result.chapterCount;
          totalDurationSec += result.totalDurationSec;
          if (!result.isStreamCopy) allStreamCopy = false;
          job.succeededCount++;
          job.completedBooks++;
          const profileLabel = result.isStreamCopy
            ? 'M4B · Stream copy'
            : result.format === 'opus'
              ? `M4B · Opus ${result.bitrate}${result.mono ? ' mono' : ''}`
              : `M4B · AAC ${result.bitrate}`;
          const sizeDelta =
            result.originalBytes > 0
              ? formatBatchSizeDelta(result.originalBytes, result.convertedBytes)
              : null;
          const convertDetails = buildItemDetails([
            { label: 'Profile', value: profileLabel },
            {
              label: 'Size',
              value:
                result.originalBytes > 0
                  ? `${formatBatchBytes(result.originalBytes)} → ${formatBatchBytes(result.convertedBytes)}`
                  : formatBatchBytes(result.convertedBytes),
              mono: true,
            },
            sizeDelta && {
              label: 'Size change',
              value: sizeDelta.deltaText,
              mono: true,
              tone: sizeDelta.tone,
            },
            result.originalTrackCount > 0 && {
              label: 'Source',
              value:
                result.originalTrackCount > 1
                  ? `${result.originalTrackCount} tracks → 1 file`
                  : '1 track',
            },
            result.chapterCount > 0 && {
              label: 'Chapters',
              value: String(result.chapterCount),
            },
            result.totalDurationSec > 0 && {
              label: 'Duration',
              value: formatBatchDuration(result.totalDurationSec),
            },
            {
              label: 'Original',
              value: result.originalHandling === 'recycle' ? 'Moved to Recycle Bin' : 'Kept',
            },
            result.outputRelativePath && {
              label: 'Output',
              value: result.outputRelativePath,
              mono: true,
              fullWidth: true,
            },
          ]);
          job.results.push({
            bookId: book.id,
            title: book.title,
            status: 'succeeded',
            message: formatConvertResultMessage(result),
            ...(convertDetails ? { details: convertDetails } : {}),
          });
          itemSummaries.push({
            bookId: book.id,
            title: book.title,
            status: 'succeeded',
            originalBytes: result.originalBytes,
            convertedBytes: result.convertedBytes,
            savedBytes: result.savedBytes,
          });
          host.events.emitLibraryUpdated('book_updated', book.id, book.libraryId ?? undefined);
          job.percent = Math.round((job.completedBooks / Math.max(1, job.totalBooks)) * 100);
          host.events.emitBatchProgress(job);
        };

        const recordFailedBook = (book: (typeof targetBooks)[number], err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          job.failedCount++;
          job.completedBooks++;
          const bookOverride = options.perBookOptions?.[book.id];
          const targetBitrate = bookOverride?.bitrate ?? options.bitrate;
          const targetMono = bookOverride?.mono ?? options.mono;
          const targetProfile =
            options.format === 'opus'
              ? `M4B · Opus ${targetBitrate}${targetMono ? ' mono' : ''}`
              : `M4B · AAC ${targetBitrate}`;
          const failDetails = buildItemDetails([
            { label: 'Target', value: targetProfile },
            {
              label: 'Original',
              value: options.originalHandling === 'recycle' ? 'Recycle original' : 'Keep original',
            },
          ]);
          job.results.push({
            bookId: book.id,
            title: book.title,
            status: 'failed',
            message,
            ...(failDetails ? { details: failDetails } : {}),
          });
          itemSummaries.push({
            bookId: book.id,
            title: book.title,
            status: 'failed',
            error: message,
          });
          job.percent = Math.round((job.completedBooks / Math.max(1, job.totalBooks)) * 100);
          host.events.emitBatchProgress(job);
        };

        // 2-stage pipeline: overlap copying/finalizing book N (SMB I/O + SQLite) with
        // encoding book N+1 (CPU-bound in /tmp) so CPU cores don't sit idle during copies.
        let inFlightFinalize: Promise<void> | null = null;

        for (let i = 0; i < targetBooks.length; i++) {
          if (signal.aborted) break;
          const book = targetBooks[i]!;
          host.clearJobTelemetry(job);
          job.currentBookId = book.id;
          job.currentBookTitle = book.title;
          job.stage = 'Preparing tracks & chapters';
          job.currentFile = null;
          host.events.emitBatchProgress(job);

          let prepared: Awaited<ReturnType<typeof prepareAndEncodeBookAudio>> | null = null;
          try {
            const bookOverride = options.perBookOptions?.[book.id];
            prepared = await prepareAndEncodeBookAudio(host.db, book.id, {
              format: options.format,
              bitrate: bookOverride?.bitrate ?? options.bitrate,
              mono: bookOverride?.mono ?? options.mono,
              sourceVersionId: options.sourceVersionId,
              originalHandling: options.originalHandling,
              coversDir: host.config.coversDir,
              opusEncodeWorkers: host.config.OPUS_ENCODE_WORKERS,
              actor: options.actor,
              signal,
              onProgress: (p) => {
                if (job.currentBookId !== book.id) return;
                const stageLabel = formatConvertStageLabel(p);
                const isCopyStage = p.stage === 'copying';
                host.applyBookTelemetry(job, {
                  stage: stageLabel,
                  currentFile: p.currentFile ?? null,
                  transferredBytes: isCopyStage ? (p.transferredBytes ?? null) : null,
                  totalBytes: isCopyStage ? (p.totalBytes ?? null) : null,
                  transferBytesPerSec: isCopyStage ? (p.transferBytesPerSec ?? null) : null,
                  convertTelemetry: p.telemetry ?? job.convertTelemetry ?? null,
                  bookFraction: p.fraction,
                });
              },
            });
          } catch (err) {
            if (isAbortError(err) || signal.aborted) {
              break;
            }
            recordFailedBook(book, err);
            host.clearJobTelemetry(job);
            if (host.isPauseRequested(jobId) && !signal.aborted && i < targetBooks.length - 1) {
              if (inFlightFinalize) {
                await inFlightFinalize;
                inFlightFinalize = null;
              }
              return host.pauseJobAtBoundary(jobId, {
                kind: 'convert',
                bookIds: targetBooks.slice(i + 1).map((b) => b.id),
                options,
              });
            }
            continue;
          }

          // Wait for any previous book's copy/finalize to finish before starting this book's copy
          if (inFlightFinalize) {
            await inFlightFinalize;
            inFlightFinalize = null;
          }

          if (signal.aborted) {
            const { cleanupPreparedBookConversion } = await import('../../audio-converter');
            cleanupPreparedBookConversion(prepared);
            break;
          }

          const preparedToFinalize = prepared;
          const finalizeTask = (async () => {
            try {
              const result = await copyAndFinalizeBookAudio(host.db, preparedToFinalize);
              recordSucceededBook(book, result);
            } catch (err) {
              if (isAbortError(err) || signal.aborted) {
                return;
              }
              recordFailedBook(book, err);
            }
          })();

          const shouldPauseAfterThisBook =
            host.isPauseRequested(jobId) && !signal.aborted && i < targetBooks.length - 1;
          const isLastBook = i === targetBooks.length - 1;

          if (isLastBook || shouldPauseAfterThisBook) {
            await finalizeTask;
            host.clearJobTelemetry(job);
            if (shouldPauseAfterThisBook) {
              return host.pauseJobAtBoundary(jobId, {
                kind: 'convert',
                bookIds: targetBooks.slice(i + 1).map((b) => b.id),
                options,
              });
            }
          } else {
            inFlightFinalize = finalizeTask;
          }
        }

        if (inFlightFinalize) {
          await inFlightFinalize;
          inFlightFinalize = null;
        }

        const finalConvertTelemetry: BatchConvertTelemetry | null =
          job.succeededCount > 0
            ? {
                format: options.format,
                bitrate: options.bitrate,
                mono: Boolean(options.mono && options.format === 'opus' && !allStreamCopy),
                isStreamCopy: allStreamCopy,
                originalHandling: options.originalHandling ?? 'keep',
                sourceTrackCount: totalSourceTracks,
                chapterCount: totalChapters,
                sourceBytes: totalOriginalBytes,
                totalDurationSec,
                encodedDurationSec: totalDurationSec,
                encodingSpeedX: null,
                outputBytes: totalConvertedBytes,
                phase: 'finalizing',
              }
            : null;

        host.clearJobTelemetry(job);
        job.convertTelemetry = finalConvertTelemetry;
        job.currentBookId = null;
        job.currentBookTitle = null;
        job.finishedAt = new Date().toISOString();

        if (signal.aborted) {
          job.status = 'cancelled';
        } else if (job.failedCount > 0 && job.succeededCount === 0) {
          job.status = 'failed';
          job.error =
            job.results.find((it) => it.status === 'failed')?.message ?? 'Conversion failed';
        } else {
          job.status = 'completed';
          job.percent = 100;
        }

        const totalSavedBytes = totalOriginalBytes - totalConvertedBytes;
        const savedMbStr = (Math.abs(totalSavedBytes) / (1024 * 1024)).toFixed(1);
        const codecLabel = options.format === 'opus' ? 'Opus' : 'AAC';
        const fmtLabel = `.m4b (${codecLabel} ${options.bitrate}${options.mono && options.format === 'opus' ? ' mono' : ''})`;
        const effectiveTotalBooks = Math.max(job.totalBooks, targetBooks.length);
        const summary =
          job.status === 'cancelled'
            ? `Cancelled audio conversion to ${fmtLabel} (${job.succeededCount}/${effectiveTotalBooks} converted)`
            : `Converted ${job.succeededCount}/${effectiveTotalBooks} book(s) to ${fmtLabel}${
                totalSavedBytes > 0 ? ` — saved ${savedMbStr} MB` : ''
              }`;

        recordActivity(host.db, {
          category: 'convert',
          action: 'convert_audio',
          status:
            job.status === 'cancelled'
              ? 'cancelled'
              : job.status === 'failed'
                ? 'failed'
                : 'completed',
          summary,
          actorUserId: options.actor?.userId ?? null,
          actorUsername: options.actor?.username ?? null,
          targetType: targetBooks.length === 1 ? 'book' : 'batch',
          targetId: targetBooks.length === 1 ? targetBooks[0]!.id : jobId,
          targetLabel:
            targetBooks.length === 1 ? targetBooks[0]!.title : `${targetBooks.length} books`,
          details: {
            jobId,
            format: options.format,
            bitrate: options.bitrate,
            mono: Boolean(options.mono && options.format === 'opus'),
            durationMs: Date.now() - startedAtMs,
            totalBooks: targetBooks.length,
            succeeded: job.succeededCount,
            failed: job.failedCount,
            originalBytes: totalOriginalBytes,
            convertedBytes: totalConvertedBytes,
            savedBytes: totalSavedBytes,
            items: itemSummaries.slice(0, 50),
          },
        });

        host.events.emitBatchProgress(job);
        return host.cloneJob(job);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    undefined,
    undefined,
    {
      conflictingKinds: [
        'convert',
        'embed',
        'organize',
        'move_library',
        'batch_delete',
        'import',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
        'rescan',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      libraryIds: affectedLibs,
      lockOrganizingLibraryIds: affectedLibs,
    },
    {
      existingJobId,
      getPauseState: () => ({
        kind: 'convert',
        bookIds: uniqueIds.slice(),
        options,
      }),
    }
  );
}
