import { inArray } from 'drizzle-orm';
import { books } from '../../../db/schema';
import { isAbortError } from '../../../lib/ffprobe';
import { recordActivity } from '../../activity-log';
import {
  type ConvertBitratePreset,
  type ConvertBookProgress,
  type ConvertOriginalHandling,
  type ConvertTargetFormat,
  convertBookAudio,
} from '../../audio-converter';
import type { BookHistoryActor } from '../../book-history';
import type { BatchConvertTelemetry, BatchJobState } from '../../events';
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

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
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
          return `Encoding Opus chunks (${t.completedChunks ?? 0}/${t.totalChunks})`;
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
      ? `${formatByteSize(result.originalBytes)} → ${formatByteSize(result.convertedBytes)}`
      : formatByteSize(result.convertedBytes);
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

        for (let i = 0; i < targetBooks.length; i++) {
          if (signal.aborted) break;
          const book = targetBooks[i]!;
          host.clearJobTelemetry(job);
          job.currentBookId = book.id;
          job.currentBookTitle = book.title;
          job.stage = 'Preparing tracks & chapters';
          job.currentFile = null;
          host.events.emitBatchProgress(job);

          try {
            const bookOverride = options.perBookOptions?.[book.id];
            const result = await convertBookAudio(host.db, book.id, {
              format: options.format,
              bitrate: bookOverride?.bitrate ?? options.bitrate,
              mono: bookOverride?.mono ?? options.mono,
              sourceVersionId: options.sourceVersionId,
              originalHandling: options.originalHandling,
              coversDir: host.config.coversDir,
              actor: options.actor,
              signal,
              onProgress: (p) => {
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

            totalOriginalBytes += result.originalBytes;
            totalConvertedBytes += result.convertedBytes;
            totalSourceTracks += result.originalTrackCount;
            totalChapters += result.chapterCount;
            totalDurationSec += result.totalDurationSec;
            if (!result.isStreamCopy) allStreamCopy = false;
            job.succeededCount++;
            job.completedBooks++;
            job.results.push({
              bookId: book.id,
              title: book.title,
              status: 'succeeded',
              message: formatConvertResultMessage(result),
            });
            itemSummaries.push({
              bookId: book.id,
              title: book.title,
              status: 'succeeded',
              originalBytes: result.originalBytes,
              convertedBytes: result.convertedBytes,
              savedBytes: result.savedBytes,
            });
          } catch (err) {
            if (isAbortError(err) || signal.aborted) {
              break;
            }
            const message = err instanceof Error ? err.message : String(err);
            job.failedCount++;
            job.completedBooks++;
            job.results.push({
              bookId: book.id,
              title: book.title,
              status: 'failed',
              message,
            });
            itemSummaries.push({
              bookId: book.id,
              title: book.title,
              status: 'failed',
              error: message,
            });
          }

          host.clearJobTelemetry(job);
          job.percent = Math.round((job.completedBooks / Math.max(1, job.totalBooks)) * 100);
          host.events.emitBatchProgress(job);

          if (host.isPauseRequested(jobId) && !signal.aborted && i < targetBooks.length - 1) {
            return host.pauseJobAtBoundary(jobId, {
              kind: 'convert',
              bookIds: targetBooks.slice(i + 1).map((b) => b.id),
              options,
            });
          }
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
        const summary =
          job.status === 'cancelled'
            ? `Cancelled audio conversion to ${fmtLabel} (${job.succeededCount}/${targetBooks.length} converted)`
            : `Converted ${job.succeededCount}/${targetBooks.length} book(s) to ${fmtLabel}${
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
        if (job.succeededCount > 0) {
          host.events.emitLibraryUpdated('book_updated');
        }
        return host.cloneJob(job);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    undefined,
    undefined,
    {
      conflictingKinds: ['convert', 'organize', 'move_library', 'batch_delete'],
      libraryIds: affectedLibs,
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
