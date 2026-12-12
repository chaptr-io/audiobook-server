import { inArray } from 'drizzle-orm';
import { books } from '../../../db/schema';
import { isAbortError } from '../../../lib/ffprobe';
import { recordActivity } from '../../activity-log';
import {
  type ConvertBitratePreset,
  type ConvertOriginalHandling,
  type ConvertTargetFormat,
  convertBookAudio,
} from '../../audio-converter';
import type { BookHistoryActor } from '../../book-history';
import type { BatchJobState } from '../../events';
import { BatchJobConflictError } from '../types';
import type { BatchJobHost } from './host';

export interface BatchConvertJobOptions {
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono?: boolean;
  sourceVersionId?: string;
  originalHandling?: ConvertOriginalHandling;
  actor?: BookHistoryActor;
}

export function startBatchConvertJob(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchConvertJobOptions
): BatchJobState {
  const conflicting = host.hasActiveJobKind([
    'convert',
    'organize',
    'move_library',
    'batch_delete',
  ]);
  if (conflicting) {
    throw new BatchJobConflictError(
      conflicting.kind === 'convert'
        ? 'An audio conversion job is already running'
        : 'Cannot convert audio while file organization or deletion is running'
    );
  }

  const uniqueIds = Array.from(new Set(bookIds));
  if (uniqueIds.length > 0) {
    const affectedLibs = Array.from(
      new Set(
        host.db
          .select({ libraryId: books.libraryId })
          .from(books)
          .where(inArray(books.id, uniqueIds))
          .all()
          .map((row) => row.libraryId)
          .filter((id): id is string => Boolean(id))
      )
    );
    for (const libId of affectedLibs) {
      if (host.scanner.isRunning(libId)) {
        throw new BatchJobConflictError(
          'Cannot convert audio while a scan is running for this library'
        );
      }
      if (host.organizingLibraryIds.has(libId)) {
        throw new BatchJobConflictError(
          'Cannot convert audio while file organization is running for this library'
        );
      }
    }
  }

  return host.launchJob('convert', uniqueIds.length, async (jobId, signal) => {
    const startedAtMs = Date.now();
    const targetBooks =
      uniqueIds.length > 0
        ? host.db.select().from(books).where(inArray(books.id, uniqueIds)).all()
        : [];
    const job = host.getJobRef(jobId)!;
    job.totalBooks = targetBooks.length;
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
      job.currentBookId = book.id;
      job.currentBookTitle = book.title;
      job.stage = 'preparing';
      job.currentFile = book.title;
      host.events.emitBatchProgress(job);

      try {
        const result = await convertBookAudio(host.db, book.id, {
          format: options.format,
          bitrate: options.bitrate,
          mono: options.mono,
          sourceVersionId: options.sourceVersionId,
          originalHandling: options.originalHandling,
          actor: options.actor,
          signal,
          onProgress: (p) => {
            job.stage = p.stage;
            job.currentFile = p.currentFile ?? book.title;
            if (p.transferredBytes !== undefined) job.transferredBytes = p.transferredBytes;
            if (p.totalBytes !== undefined) job.totalBytes = p.totalBytes;
            if (p.transferBytesPerSec !== undefined) {
              job.transferBytesPerSec = p.transferBytesPerSec;
            }
            const overall = (i + Math.min(0.99, Math.max(0, p.fraction))) / targetBooks.length;
            job.percent = Math.min(99, Math.round(overall * 100));
            host.events.emitBatchProgress(job);
          },
        });

        totalOriginalBytes += result.originalBytes;
        totalConvertedBytes += result.convertedBytes;
        job.succeededCount++;
        job.completedBooks++;
        const savedMb = (result.savedBytes / (1024 * 1024)).toFixed(1);
        job.results.push({
          bookId: book.id,
          title: book.title,
          status: 'succeeded',
          message:
            result.savedBytes >= 0
              ? `Converted to .${options.format} (saved ${savedMb} MB)`
              : `Converted to .${options.format}`,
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

      job.percent = Math.round((job.completedBooks / targetBooks.length) * 100);
      host.events.emitBatchProgress(job);
    }

    job.currentBookId = null;
    job.currentBookTitle = null;
    job.currentFile = null;
    job.finishedAt = new Date().toISOString();

    if (signal.aborted) {
      job.status = 'cancelled';
    } else if (job.failedCount > 0 && job.succeededCount === 0) {
      job.status = 'failed';
      job.error = job.results.find((it) => it.status === 'failed')?.message ?? 'Conversion failed';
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
      category: 'job',
      action: 'convert_audio',
      status:
        job.status === 'cancelled' ? 'cancelled' : job.status === 'failed' ? 'failed' : 'completed',
      summary,
      actorUserId: options.actor?.userId ?? null,
      actorUsername: options.actor?.username ?? null,
      targetType: targetBooks.length === 1 ? 'book' : 'batch',
      targetId: targetBooks.length === 1 ? targetBooks[0]!.id : jobId,
      targetLabel: targetBooks.length === 1 ? targetBooks[0]!.title : `${targetBooks.length} books`,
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
  });
}
