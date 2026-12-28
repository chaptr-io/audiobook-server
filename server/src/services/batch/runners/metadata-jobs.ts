import { basename } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { books, tracks } from '../../../db/schema';
import type { AudioIdentifyResolvedConfig } from '../../../lib/app-settings';
import {
  AudioIdentifyError,
  type AudioIdentifyStats,
  identifyAudiobookFromAudio,
  MAX_AUDIO_TRANSCRIPT_CHARS,
} from '../../../lib/audio-identify';
import { detectSilenceChapters, type SilenceDetectOptions } from '../../../lib/chapters';
import { createConcurrencyLimiter } from '../../../lib/concurrency';
import { createAbortError, isAbortError } from '../../../lib/ffprobe';
import {
  evaluateBookFileMetadataStatus,
  isCachedFileMetadataFresh,
  parseCachedFileMetadataSnapshot,
  probeTrackFileMetadataSnapshot,
  serializeCachedFileMetadataSnapshot,
} from '../../../lib/file-metadata-sync';
import { inspectImageFile } from '../../../lib/image-info';
import { analyzeBookLoudness } from '../../../lib/loudness';
import {
  formatMatchSourceLabel,
  isBookMatched,
  normalizeMatchMethod,
  normalizeMatchSource,
  normalizeMatchSourceUrl,
  normalizeMatchTimestamp,
} from '../../../lib/match-status';
import { parseStringListJson } from '../../../lib/metadata-utils';
import { resolveCoverPath, resolvePathInsideRoot } from '../../../lib/path-safety';
import { toCoverHashToken } from '../../../lib/serializers';
import {
  readSidecarMetadataAsync,
  resolveSidecarMetadataPath,
  type SidecarLoudness,
  writeSidecarLoudness,
  writeSidecarMetadata,
} from '../../../lib/sidecar';
import { getNonPrimaryVersionIds } from '../../book-versions';
import type { BatchJobItemResult, BatchJobState, EmbedJobState } from '../../events';
import { importFileMetadataForBook } from '../../file-metadata-import';
import { getBookRootDir, getTrackRootDir } from '../../libraries';
import { loadBookSidecarChapters } from '../../../routes/browse/shared';
import { loadBookRelationsMap } from '../../relations';
import {
  type BatchCheckFileMetadataOptions,
  type BatchEmbedOptions,
  type BatchImportFileMetadataOptions,
  type BatchRescanOptions,
  type BatchSyncSidecarsOptions,
  type SyncSidecarsScope,
} from '../types';
import { buildItemDetails, formatBatchBytes, formatBatchDuration } from '../result-details';
import { createThrottledLibraryNotifier } from '../throttled-library-notify';
import type { BatchJobHost } from './host';

const EMBED_STAGE_LABELS: Record<EmbedJobState['stage'], string> = {
  preparing: 'Preparing audio metadata',
  remuxing: 'Writing audio tags',
  verifying: 'Verifying audio file',
  completed: 'Completed',
  cancelled: 'Cancelled',
  failed: 'Failed',
};

export function startBatchEmbed(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchEmbedOptions = {}
): BatchJobState {
  const embedCover = options.embedCover ?? true;

  return host.launchQueueableJob(
    'embed',
    bookIds,
    { embedCover },
    (jobId, queue, signal) =>
      host.runSequentialJob(
        jobId,
        queue,
        async (bookId, book, jobSignal, itemOptions) => {
          if (!book || book.missingAt !== null) {
            return { status: 'failed', message: 'Book not found or missing' };
          }
          if (book.trashedAt !== null) {
            return { status: 'failed', message: 'Book is in the recycle bin' };
          }

          const unsubscribe = host.events.subscribe((event) => {
            if (event.type !== 'embed_progress') return;
            const ej = event.job;
            if (ej.bookId !== bookId) return;
            if (ej.batchJobId && ej.batchJobId !== jobId) return;
            const current = host.getJobRef(jobId);
            if (!current || current.currentBookId !== bookId) return;
            host.applyBookTelemetry(current, {
              stage: EMBED_STAGE_LABELS[ej.stage] ?? ej.stage,
              currentFile: ej.trackFilename,
              transferredBytes: ej.transferredBytes,
              totalBytes: ej.totalBytes,
              transferBytesPerSec: ej.transferBytesPerSec,
              bookFraction: Math.max(0, Math.min(1, ej.percent / 100)),
            });
          });

          try {
            const start = host.embedder.startEmbed(bookId, {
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

            const finalEmbed = await host.embedder.waitForJob(bookId);
            if (jobSignal.aborted || finalEmbed?.status === 'cancelled') {
              throw createAbortError('Batch embed cancelled');
            }
            if (!finalEmbed || finalEmbed.status === 'failed') {
              return {
                status: 'failed',
                message: finalEmbed?.error ?? 'Metadata embed failed',
                details: buildItemDetails([
                  book.relativePath && {
                    label: 'Path',
                    value: book.relativePath,
                    mono: true,
                    fullWidth: true,
                  },
                ]),
              };
            }

            const embedStartMs = Date.parse(finalEmbed.startedAt);
            const embedEndMs = finalEmbed.finishedAt ? Date.parse(finalEmbed.finishedAt) : NaN;
            const embedElapsedSec =
              Number.isFinite(embedStartMs) && Number.isFinite(embedEndMs)
                ? Math.max(0, (embedEndMs - embedStartMs) / 1000)
                : 0;
            return {
              status: 'succeeded',
              message: 'Metadata embedded',
              details: buildItemDetails([
                finalEmbed.totalTracks > 0 && {
                  label: 'Tracks',
                  value: String(finalEmbed.totalTracks),
                },
                {
                  label: 'Cover',
                  value: itemOptions.embedCover
                    ? book.coverPath
                      ? 'Embedded'
                      : 'No cover'
                    : 'Skipped',
                },
                finalEmbed.totalBytes != null &&
                  finalEmbed.totalBytes > 0 && {
                    label: 'Size',
                    value: formatBatchBytes(finalEmbed.totalBytes),
                    mono: true,
                  },
                embedElapsedSec >= 1 && {
                  label: 'Duration',
                  value: formatBatchDuration(embedElapsedSec),
                },
                book.relativePath && {
                  label: 'Path',
                  value: book.relativePath,
                  mono: true,
                  fullWidth: true,
                },
              ]),
            };
          } finally {
            unsubscribe();
          }
        },
        'book_updated',
        signal
      ),
    {
      conflictingKinds: [
        'organize',
        'move_library',
        'batch_delete',
        'convert',
        'rescan',
        'embed',
        'import',
        'recycle_delete',
        'recycle_restore',
        'prune_missing',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
    }
  );
}

export function startBatchRescan(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchRescanOptions = {}
): BatchJobState {
  const rescanMetadata = options.rescanMetadata ?? true;

  return host.launchQueueableJob(
    'rescan',
    bookIds,
    { rescanMetadata },
    (jobId, queue, signal) =>
      host.runSequentialJob(
        jobId,
        queue,
        async (bookId, book, jobSignal, itemOptions) => {
          if (!book) {
            return { status: 'failed', message: 'Book not found' };
          }
          const res = await host.scanner.rescanBook(bookId, {
            rescanMetadata: itemOptions.rescanMetadata,
            signal: jobSignal,
            onProgress: (update) => {
              const current = host.getJobRef(jobId);
              if (!current || current.currentBookId !== bookId) return;
              host.applyBookTelemetry(current, update);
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
            details: buildItemDetails([
              {
                label: 'Result',
                value: res.status === 'updated' ? 'Updated' : 'Unchanged',
                tone: res.status === 'updated' ? 'positive' : 'default',
              },
              { label: 'Tracks scanned', value: String(res.tracksScanned) },
              {
                label: 'Cover',
                value: res.coverRefreshed ? 'Refreshed' : 'Unchanged',
                tone: res.coverRefreshed ? 'positive' : 'default',
              },
              {
                label: 'Metadata re-read',
                value: itemOptions.rescanMetadata ? 'Yes' : 'No',
              },
              book.relativePath && {
                label: 'Path',
                value: book.relativePath,
                mono: true,
                fullWidth: true,
              },
            ]),
          };
        },
        'scan',
        signal,
        { notifyPerItem: true }
      ),
    {
      conflictingKinds: [
        'organize',
        'move_library',
        'batch_delete',
        'convert',
        'rescan',
        'embed',
        'import',
        'recycle_delete',
        'recycle_restore',
        'prune_missing',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
    }
  );
}

export function startBatchImportFileMetadata(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchImportFileMetadataOptions = {}
): BatchJobState {
  const writeSidecar = options.writeSidecar ?? true;
  const importCover = options.importCover ?? false;

  return host.launchQueueableJob(
    'import_file_metadata',
    bookIds,
    { writeSidecar, importCover },
    (jobId, queue, signal) =>
      host.runSequentialJob(
        jobId,
        queue,
        async (_bookId, book, jobSignal, itemOptions) => {
          if (!book || book.missingAt !== null) {
            return { status: 'failed', message: 'Book not found or missing' };
          }
          if (book.trashedAt !== null) {
            return { status: 'failed', message: 'Book is in the recycle bin' };
          }

          const res = await importFileMetadataForBook({
            db: host.db,
            sqlite: host.sqlite,
            config: host.config,
            book,
            options: {
              writeSidecar: itemOptions.writeSidecar,
              importCover: itemOptions.importCover,
              signal: jobSignal,
              onProgress: (update) => {
                const current = host.getJobRef(jobId);
                if (!current || current.currentBookId !== book.id) return;
                host.applyBookTelemetry(current, update);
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
            details: buildItemDetails([
              res.fieldsUpdated.length > 0 && {
                label: 'Fields updated',
                value: res.fieldsUpdated.join(', '),
                fullWidth: true,
              },
              {
                label: 'Cover',
                value: res.coverUpdated ? 'Updated' : 'Unchanged',
                tone: res.coverUpdated ? 'positive' : 'default',
              },
              res.sidecarWritten && {
                label: 'Sidecar',
                value: 'Wrote metadata.json',
              },
              book.relativePath && {
                label: 'Path',
                value: book.relativePath,
                mono: true,
                fullWidth: true,
              },
            ]),
          };
        },
        'book_updated',
        signal,
        { notifyPerItem: true }
      ),
    {
      conflictingKinds: [
        'organize',
        'move_library',
        'batch_delete',
        'convert',
        'rescan',
        'embed',
        'import',
        'recycle_delete',
        'recycle_restore',
        'prune_missing',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
    }
  );
}

function getBookSidecarLoudness(book: {
  loudnessI: number | null;
  loudnessTp: number | null;
  loudnessLra: number | null;
  loudnessAnalyzedAt: string | null;
}): SidecarLoudness | null {
  if (
    typeof book.loudnessI !== 'number' ||
    !Number.isFinite(book.loudnessI) ||
    typeof book.loudnessTp !== 'number' ||
    !Number.isFinite(book.loudnessTp)
  ) {
    return null;
  }
  return {
    integratedLufs: Math.round(book.loudnessI * 100) / 100,
    truePeakDb: Math.round(book.loudnessTp * 100) / 100,
    lra:
      typeof book.loudnessLra === 'number' && Number.isFinite(book.loudnessLra)
        ? Math.round(book.loudnessLra * 100) / 100
        : null,
    analyzedAt: normalizeMatchTimestamp(book.loudnessAnalyzedAt),
  };
}

function areSidecarLoudnessEqual(
  a: SidecarLoudness | null | undefined,
  b: SidecarLoudness | null | undefined
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.integratedLufs - b.integratedLufs) < 0.01 &&
    Math.abs(a.truePeakDb - b.truePeakDb) < 0.01 &&
    (a.lra === null && b.lra === null
      ? true
      : a.lra !== null && b.lra !== null && Math.abs(a.lra - b.lra) < 0.01) &&
    normalizeMatchTimestamp(a.analyzedAt) === normalizeMatchTimestamp(b.analyzedAt)
  );
}

export function startBatchSyncSidecars(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchSyncSidecarsOptions = {}
): BatchJobState {
  const scope: SyncSidecarsScope =
    options.scope ?? (options.onlyMatched === false ? 'all' : 'matched');
  const skipUpToDate = options.skipUpToDate ?? true;

  return host.launchQueueableJob(
    'sync_sidecars',
    bookIds,
    { scope, skipUpToDate },
    (jobId, queue, signal) =>
      host.runSequentialJob(
        jobId,
        queue,
        async (_bookId, book, _jobSignal, itemOptions) => {
          if (!book || book.missingAt !== null || book.trashedAt !== null) {
            return { status: 'failed', message: 'Book not found or missing' };
          }
          const bookMatched = isBookMatched(book);
          const bookLoudness = getBookSidecarLoudness(book);
          const bookCurated =
            book.metadataUpdatedAt !== null ||
            book.chaptersUpdatedAt !== null ||
            book.audioTranscript !== null;
          if (itemOptions.scope === 'matched' && !bookMatched) {
            return { status: 'skipped', message: 'Book is not matched' };
          }
          if (
            itemOptions.scope === 'matched_or_analyzed' &&
            !bookMatched &&
            !bookLoudness &&
            !bookCurated
          ) {
            return {
              status: 'skipped',
              message: 'Book has no match status, loudness, or curated metadata',
            };
          }

          const bookRootDir = getBookRootDir(host.db, host.config, book);
          const sidecarPath = resolveSidecarMetadataPath(bookRootDir, book.relativePath);
          if (!sidecarPath) {
            return { status: 'failed', message: 'Unable to resolve metadata.json path' };
          }

          const currentForCheck = host.getJobRef(jobId);
          if (currentForCheck && currentForCheck.currentBookId === book.id) {
            host.applyBookTelemetry(currentForCheck, {
              stage: 'Checking metadata.json',
              currentFile: basename(sidecarPath),
              bookFraction: 0.25,
            });
          }

          const rel = loadBookRelationsMap(host.db, [book.id]).get(book.id);
          const dbChapters =
            book.chaptersUpdatedAt !== null ? loadBookSidecarChapters(host.db, book.id) : null;
          const bookRating =
            book.rating !== null || book.ratingCheckedAt !== null
              ? {
                  rating: book.rating,
                  ratingCount: book.ratingCount,
                  ratingSource: book.ratingSource,
                  ratingCheckedAt: book.ratingCheckedAt,
                }
              : null;

          if (itemOptions.skipUpToDate) {
            const existing = await readSidecarMetadataAsync(sidecarPath);
            if (existing !== null) {
              const existingSource = normalizeMatchSource(existing.matchedSource);
              const existingSourceUrl = normalizeMatchSourceUrl(existing.matchedSourceUrl);
              const existingMethod = normalizeMatchMethod(existing.matchedMethod);
              const existingAt = normalizeMatchTimestamp(existing.matchedAt);
              const bookSource = normalizeMatchSource(book.matchedSource);
              const bookSourceUrl = normalizeMatchSourceUrl(book.matchedSourceUrl);
              const bookMethod = normalizeMatchMethod(book.matchedMethod);
              const bookAt = normalizeMatchTimestamp(book.matchedAt);

              const matchInSync =
                existingSource === bookSource &&
                existingSourceUrl === bookSourceUrl &&
                existingMethod === bookMethod &&
                existingAt === bookAt;
              const loudnessInSync = areSidecarLoudnessEqual(existing.loudness, bookLoudness);
              const titleInSync = existing.title === undefined || existing.title === book.title;
              const authorInSync = existing.author === undefined || existing.author === book.author;
              const narratorInSync =
                existing.narrator === undefined || existing.narrator === book.narrator;
              const subtitleInSync =
                existing.subtitle === undefined || existing.subtitle === book.subtitle;
              const descriptionInSync =
                existing.description === undefined || existing.description === book.description;
              const transcriptInSync =
                book.audioTranscript === null
                  ? existing.audioTranscript === undefined || existing.audioTranscript === null
                  : existing.audioTranscript === book.audioTranscript;
              const ratingInSync =
                bookRating === null
                  ? existing.rating === undefined
                  : existing.rating !== undefined &&
                    existing.rating.rating === bookRating.rating &&
                    existing.rating.ratingCount === bookRating.ratingCount &&
                    existing.rating.ratingSource === bookRating.ratingSource;
              const chaptersInSync =
                dbChapters === null ||
                (existing.chapters !== undefined &&
                  existing.chapters.length === dbChapters.length &&
                  existing.chapters.every(
                    (ch, idx) =>
                      ch.title === dbChapters[idx]!.title &&
                      Math.abs(ch.startSec - dbChapters[idx]!.startSec) < 0.01 &&
                      Math.abs(ch.endSec - dbChapters[idx]!.endSec) < 0.01
                  ));

              if (
                matchInSync &&
                loudnessInSync &&
                titleInSync &&
                authorInSync &&
                narratorInSync &&
                subtitleInSync &&
                descriptionInSync &&
                transcriptInSync &&
                ratingInSync &&
                chaptersInSync
              ) {
                return {
                  status: 'skipped',
                  message: 'metadata.json already up to date',
                  details: buildItemDetails([
                    { label: 'Scope', value: itemOptions.scope },
                    {
                      label: 'Match',
                      value: bookMatched ? formatMatchSourceLabel(book.matchedSource) : 'Unmatched',
                    },
                    bookLoudness && {
                      label: 'Loudness',
                      value: `${bookLoudness.integratedLufs.toFixed(1)} LUFS`,
                      mono: true,
                    },
                    book.relativePath && {
                      label: 'Path',
                      value: book.relativePath,
                      mono: true,
                      fullWidth: true,
                    },
                  ]),
                };
              }
            }
          }

          const currentForWrite = host.getJobRef(jobId);
          if (currentForWrite && currentForWrite.currentBookId === book.id) {
            host.applyBookTelemetry(currentForWrite, {
              stage: 'Writing metadata.json',
              currentFile: basename(sidecarPath),
              bookFraction: 0.7,
            });
          }

          const written = writeSidecarMetadata(sidecarPath, {
            title: book.title,
            subtitle: book.subtitle,
            author: book.author,
            authors: rel ? rel.authors.map((a) => a.name) : undefined,
            narrator: book.narrator,
            narrators: rel ? rel.narrators.map((n) => n.name) : undefined,
            series: book.series,
            seriesIndex: book.seriesIndex,
            seriesList: (rel?.seriesList ?? []).map((s) => ({
              name: s.name,
              sequence: s.sequence,
            })),
            publisher: book.publisher,
            description: book.description,
            publishedYear: book.publishedYear,
            publishedDate: book.publishedDate,
            genres: parseStringListJson(book.genresJson),
            tags: parseStringListJson(book.tagsJson),
            language: book.language,
            asin: book.asin,
            isbn: book.isbn,
            explicit: book.explicit,
            abridged: book.abridged,
            dramatized: book.dramatized,
            matchedSource: book.matchedSource,
            matchedSourceUrl: book.matchedSourceUrl,
            matchedMethod: book.matchedMethod,
            matchedAt: book.matchedAt,
            audioTranscript: book.audioTranscript,
            rating: bookRating,
            loudness: bookLoudness,
            ...(dbChapters !== null ? { chapters: dbChapters } : {}),
          });

          if (!written) {
            return { status: 'failed', message: 'Failed to write metadata.json' };
          }

          const details: string[] = [];
          if (bookMatched) details.push(formatMatchSourceLabel(book.matchedSource));
          if (bookLoudness) details.push(`${bookLoudness.integratedLufs.toFixed(1)} LUFS`);

          return {
            status: 'succeeded',
            message:
              details.length > 0
                ? `Wrote metadata.json (${details.join(' • ')})`
                : 'Wrote metadata.json',
            details: buildItemDetails([
              { label: 'Scope', value: itemOptions.scope },
              {
                label: 'Match',
                value: bookMatched ? formatMatchSourceLabel(book.matchedSource) : 'Unmatched',
              },
              bookLoudness && {
                label: 'Loudness',
                value: `${bookLoudness.integratedLufs.toFixed(1)} LUFS`,
                mono: true,
              },
              book.relativePath && {
                label: 'Path',
                value: book.relativePath,
                mono: true,
                fullWidth: true,
              },
            ]),
          };
        },
        'book_updated',
        signal
      ),
    {
      conflictingKinds: [
        'organize',
        'move_library',
        'batch_delete',
        'convert',
        'rescan',
        'embed',
        'import',
        'recycle_delete',
        'recycle_restore',
        'prune_missing',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
    }
  );
}

export function startBatchAnalyzeLoudness(
  host: BatchJobHost,
  bookIds: string[],
  options: { force?: boolean } = {}
): BatchJobState {
  const force = options.force ?? false;

  return host.launchQueueableJob(
    'analyze_loudness',
    bookIds,
    { force },
    async (jobId, queue, signal) => {
      try {
        if (queue.length === 0) {
          const done = host.getJobRef(jobId)!;
          done.status = 'completed';
          done.percent = 100;
          done.finishedAt = new Date().toISOString();
          host.events.emitBatchProgress(done);
          return host.cloneJob(done);
        }

        // Yield once so the HTTP 202 response and initial toast SSE event flush immediately
        await new Promise<void>((r) => setTimeout(r, 0));

        const concurrency = Math.max(1, Math.min(2, host.config.SCAN_CONCURRENCY));
        const limiter = createConcurrencyLimiter(concurrency);
        const activeBookFractions = new Map<string, number>();
        let lastEmitAt = 0;
        let lastSkipEmitAt = 0;
        let consecutiveSkips = 0;
        let nextIdx = 0;
        let cancelled = false;

        const runWorker = async () => {
          while (!signal.aborted && !host.isPauseRequested(jobId)) {
            const idx = nextIdx++;
            if (idx >= queue.length) break;

            const queueItem = queue[idx]!;
            const bookId = queueItem.id;
            const itemForce = queueItem.options.force;
            const book = host.db.select().from(books).where(eq(books.id, bookId)).get();
            const title = book?.title ?? bookId;

            const current = host.getJobRef(jobId)!;
            current.currentBookId = bookId;
            current.currentBookTitle = title;
            current.percent = Math.round(
              (current.completedBooks / Math.max(1, current.totalBooks)) * 100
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
                  details: buildItemDetails([
                    {
                      label: 'Integrated',
                      value: `${book.loudnessI.toFixed(1)} LUFS`,
                      mono: true,
                    },
                    book.loudnessTp != null && {
                      label: 'True peak',
                      value: `${book.loudnessTp.toFixed(1)} dBTP`,
                      mono: true,
                    },
                    book.loudnessLra != null && {
                      label: 'Range (LRA)',
                      value: `${book.loudnessLra.toFixed(1)} LU`,
                      mono: true,
                    },
                  ]),
                };
              } else {
                host.events.emitBatchProgress(current);
                const nonPrimaryVersionIds = getNonPrimaryVersionIds(host.db, book.id);
                const activeTracks = host.db
                  .select()
                  .from(tracks)
                  .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
                  .orderBy(asc(tracks.trackIndex))
                  .all()
                  .filter((t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId));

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
                    const absTrackPath = resolvePathInsideRoot(
                      getTrackRootDir(host.db, host.config, t),
                      t.relativePath
                    );
                    if (absTrackPath) {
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
                    host.applyBookTelemetry(current, {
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
                        const effectiveTotal = Math.max(1, current.totalBooks || queue.length);
                        const livePercent = Math.min(
                          99,
                          Math.round(
                            ((current.completedBooks + inFlightSum) / effectiveTotal) * 100
                          )
                        );
                        current.currentBookId = bookId;
                        current.currentBookTitle = title;
                        current.percent = Math.max(current.percent, livePercent);
                        host.applyBookTelemetry(current, {
                          stage:
                            progress.totalWindows > 1
                              ? `Analyzing sample ${progress.windowIndex + 1}/${progress.totalWindows}`
                              : 'Analyzing loudness',
                          currentFile: basename(progress.filePath),
                        });
                        host.events.emitBatchProgress(current);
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
                      host.db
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

                      const bookRootDir = getBookRootDir(host.db, host.config, book);
                      const sidecarPath = resolveSidecarMetadataPath(
                        bookRootDir,
                        book.relativePath
                      );
                      const sidecarUpdated = sidecarPath
                        ? writeSidecarLoudness(sidecarPath, {
                            integratedLufs: measurement.integratedLufs,
                            truePeakDb: measurement.truePeakDb,
                            lra: measurement.lra,
                            analyzedAt: nowIso,
                          })
                        : false;

                      host.events.emitLibraryUpdated(
                        'book_updated',
                        book.id,
                        book.libraryId ?? undefined
                      );
                      const loudnessDetails = buildItemDetails([
                        {
                          label: 'Integrated',
                          value: `${measurement.integratedLufs.toFixed(1)} LUFS`,
                          mono: true,
                        },
                        {
                          label: 'True peak',
                          value: `${measurement.truePeakDb.toFixed(1)} dBTP`,
                          mono: true,
                        },
                        measurement.lra != null && {
                          label: 'Range (LRA)',
                          value: `${measurement.lra.toFixed(1)} LU`,
                          mono: true,
                        },
                        { label: 'Tracks', value: String(activeTracks.length) },
                        book.loudnessI != null && {
                          label: 'Previous',
                          value: `${book.loudnessI.toFixed(1)} LUFS`,
                          mono: true,
                        },
                        sidecarUpdated && { label: 'Sidecar', value: 'Updated' },
                      ]);
                      itemResult = {
                        bookId,
                        title,
                        status: 'succeeded',
                        message: `${measurement.integratedLufs.toFixed(1)} LUFS (peak ${measurement.truePeakDb.toFixed(1)} dB)`,
                        ...(loudnessDetails ? { details: loudnessDetails } : {}),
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

            const next = host.getJobRef(jobId)!;
            next.results.push(itemResult);
            next.completedBooks++;
            if (itemResult.status === 'succeeded') next.succeededCount++;
            else if (itemResult.status === 'skipped') next.skippedCount++;
            else next.failedCount++;
            next.percent = Math.round((next.completedBooks / Math.max(1, next.totalBooks)) * 100);
            if (itemResult.status === 'skipped') {
              consecutiveSkips++;
              const now = Date.now();
              if (now - lastSkipEmitAt >= 150) {
                lastSkipEmitAt = now;
                host.events.emitBatchProgress(next);
              }
              if (consecutiveSkips >= 25) {
                consecutiveSkips = 0;
                await new Promise<void>((r) => setTimeout(r, 0));
              }
            } else {
              consecutiveSkips = 0;
              host.events.emitBatchProgress(next);
            }
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(concurrency, queue.length) }, () => runWorker())
        );

        if (host.isPauseRequested(jobId) && !signal.aborted && nextIdx < queue.length) {
          return host.pauseJobAtBoundary(jobId, {
            kind: 'analyze_loudness',
            queue: queue.slice(nextIdx),
          });
        }

        const done = host.getJobRef(jobId)!;
        const effectiveTotal = Math.max(1, done.totalBooks || queue.length);
        if (signal.aborted && done.completedBooks < effectiveTotal) {
          cancelled = true;
        }
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.finishedAt = new Date().toISOString();
        if (cancelled) {
          done.status = 'cancelled';
          done.percent = Math.min(100, Math.round((done.completedBooks / effectiveTotal) * 100));
        } else {
          done.status = 'completed';
          done.percent = 100;
        }
        host.events.emitBatchProgress(done);

        return host.cloneJob(done);
      } catch (err) {
        const failed = host.getJobRef(jobId)!;
        failed.status = 'failed';
        failed.error = err instanceof Error ? err.message : String(err);
        failed.currentBookId = null;
        failed.currentBookTitle = null;
        host.clearJobTelemetry(failed);
        failed.finishedAt = new Date().toISOString();
        host.events.emitBatchProgress(failed);
        return host.cloneJob(failed);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    {
      conflictingKinds: [
        'organize',
        'move_library',
        'batch_delete',
        'convert',
        'rescan',
        'embed',
        'import',
        'recycle_delete',
        'recycle_restore',
        'prune_missing',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
    }
  );
}

export function startBatchCheckFileMetadata(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchCheckFileMetadataOptions = {}
): BatchJobState {
  const onlyUnchecked = options.onlyUnchecked ?? false;

  return host.launchQueueableJob(
    'check_file_metadata',
    bookIds,
    { onlyUnchecked },
    async (jobId, queue, signal) => {
      try {
        if (queue.length === 0) {
          const done = host.getJobRef(jobId)!;
          done.status = 'completed';
          done.percent = 100;
          done.finishedAt = new Date().toISOString();
          host.events.emitBatchProgress(done);
          return host.cloneJob(done);
        }

        const concurrency = Math.max(1, Math.min(4, host.config.SCAN_CONCURRENCY));
        const limiter = createConcurrencyLimiter(concurrency);
        const libraryNotifier = createThrottledLibraryNotifier((reason, bId, lId) =>
          host.events.emitLibraryUpdated(reason, bId, lId)
        );
        let nextIdx = 0;
        let cancelled = false;

        const runWorker = async () => {
          while (!signal.aborted && !host.isPauseRequested(jobId)) {
            const idx = nextIdx++;
            if (idx >= queue.length) break;

            const queueItem = queue[idx]!;
            const bookId = queueItem.id;
            const itemOnlyUnchecked = queueItem.options.onlyUnchecked;
            const book = host.db.select().from(books).where(eq(books.id, bookId)).get();
            const title = book?.title ?? bookId;

            const current = host.getJobRef(jobId)!;
            current.currentBookId = bookId;
            current.currentBookTitle = title;
            current.percent = Math.round(
              (current.completedBooks / Math.max(1, current.totalBooks)) * 100
            );
            host.events.emitBatchProgress(current);

            let itemResult: BatchJobItemResult;
            try {
              if (!book || book.missingAt !== null) {
                itemResult = {
                  bookId,
                  title,
                  status: 'failed',
                  message: 'Book not found or missing',
                };
              } else if (book.trashedAt !== null) {
                itemResult = {
                  bookId,
                  title,
                  status: 'failed',
                  message: 'Book is in the recycle bin',
                };
              } else {
                const nonPrimaryVersionIds = getNonPrimaryVersionIds(host.db, book.id);
                const primaryTrack = host.db
                  .select()
                  .from(tracks)
                  .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
                  .orderBy(asc(tracks.trackIndex))
                  .all()
                  .find((t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId));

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
                    const absTrackPath = resolvePathInsideRoot(
                      getTrackRootDir(host.db, host.config, primaryTrack),
                      primaryTrack.relativePath
                    );
                    if (!absTrackPath) {
                      itemResult = {
                        bookId,
                        title,
                        status: 'failed',
                        message: 'Audio file path escapes library root',
                      };
                    } else {
                      host.applyBookTelemetry(current, {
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
                      const safeCoverAbs = resolveCoverPath(host.config.coversDir, book.coverPath);
                      if (needsCoverHashBackfill && safeCoverAbs) {
                        const cachedCoverMeta = inspectImageFile(safeCoverAbs);
                        if (cachedCoverMeta?.sha256) {
                          nextCoverHash = toCoverHashToken(cachedCoverMeta.sha256);
                        }
                      }

                      const serialized = serializeCachedFileMetadataSnapshot(snapshot);
                      host.db
                        .update(books)
                        .set({
                          fileMetadataJson: serialized,
                          ...(nextCoverHash !== book.coverHash ? { coverHash: nextCoverHash } : {}),
                          updatedAt: new Date().toISOString(),
                        })
                        .where(eq(books.id, book.id))
                        .run();

                      const rel = loadBookRelationsMap(host.db, [book.id]).get(book.id);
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

                      const coverDesc = snapshot.cover?.exists
                        ? snapshot.cover.width && snapshot.cover.height
                          ? `Present (${snapshot.cover.width}×${snapshot.cover.height})`
                          : 'Present'
                        : 'None';
                      const checkDetails = buildItemDetails([
                        {
                          label: 'Sync state',
                          value: status.synced
                            ? 'In sync'
                            : `${status.diffCount ?? status.diffFields.length} diff(s)`,
                          tone: status.synced ? 'positive' : 'warning',
                        },
                        status.diffFields.length > 0 && {
                          label: 'Differing fields',
                          value: status.diffFields.join(', '),
                          fullWidth: true,
                        },
                        { label: 'Embedded cover', value: coverDesc },
                        {
                          label: 'File',
                          value: primaryTrack.filename,
                          mono: true,
                          fullWidth: true,
                        },
                      ]);
                      itemResult = {
                        bookId,
                        title,
                        status: 'succeeded',
                        message: diffMsg,
                        ...(checkDetails ? { details: checkDetails } : {}),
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

            const next = host.getJobRef(jobId)!;
            next.results.push(itemResult);
            next.completedBooks++;
            if (itemResult.status === 'succeeded') {
              next.succeededCount++;
              libraryNotifier.notify('book_updated', bookId, book?.libraryId ?? undefined);
            } else if (itemResult.status === 'skipped') {
              next.skippedCount++;
            } else {
              next.failedCount++;
            }
            next.percent = Math.round((next.completedBooks / Math.max(1, next.totalBooks)) * 100);
            host.events.emitBatchProgress(next);
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(concurrency, queue.length) }, () => runWorker())
        );

        if (host.isPauseRequested(jobId) && !signal.aborted && nextIdx < queue.length) {
          libraryNotifier.flush();
          return host.pauseJobAtBoundary(jobId, {
            kind: 'check_file_metadata',
            queue: queue.slice(nextIdx),
          });
        }

        const done = host.getJobRef(jobId)!;
        const effectiveTotal = Math.max(1, done.totalBooks || queue.length);
        if (signal.aborted && done.completedBooks < effectiveTotal) {
          cancelled = true;
        }

        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.finishedAt = new Date().toISOString();
        if (cancelled) {
          done.status = 'cancelled';
          done.percent = Math.min(100, Math.round((done.completedBooks / effectiveTotal) * 100));
        } else {
          done.status = 'completed';
          done.percent = 100;
        }
        host.events.emitBatchProgress(done);

        libraryNotifier.flush();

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
        host.cleanupActiveJob(jobId);
      }
    },
    {
      conflictingKinds: [
        'detect_silence',
        'analyze_loudness',
        'check_file_metadata',
        'organize',
        'move_library',
        'batch_delete',
        'convert',
        'embed',
        'rescan',
        'import',
        'recycle_delete',
        'recycle_restore',
        'prune_missing',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
    }
  );
}

export function startDetectSilenceJob(
  host: BatchJobHost,
  bookId: string,
  bookTitle: string,
  trackInputs: Array<{ absPath: string; durationSec: number }>,
  options: SilenceDetectOptions = {}
): BatchJobState {
  for (const activeJob of host.getActiveJobs()) {
    if (activeJob.kind === 'detect_silence' && activeJob.currentBookId === bookId) {
      return activeJob;
    }
  }

  return host.launchJob(
    'detect_silence',
    1,
    async (jobId, signal) => {
      const initial = host.getJobRef(jobId)!;
      initial.currentBookId = bookId;
      initial.currentBookTitle = bookTitle;
      initial.stage = 'Starting silence detection…';
      host.events.emitBatchProgress(initial);

      try {
        const result = await detectSilenceChapters(
          trackInputs,
          {
            noiseDb: options.noiseDb,
            minSilenceSec: options.minSilenceSec,
            minChapterSec: options.minChapterSec,
            timeoutMs: options.timeoutMs,
            onProgress: (update) => {
              const current = host.getJobRef(jobId);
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
              const lastEmit = host.lastTelemetryEmitMs.get(jobId) ?? 0;
              if (stageChanged || now - lastEmit >= 200) {
                host.lastTelemetryEmitMs.set(jobId, now);
                host.events.emitBatchProgress(current);
              }
            },
          },
          signal
        );

        host.silenceDetectResults.set(jobId, { bookId, result });
        while (host.silenceDetectResults.size > 20) {
          const oldestKey = host.silenceDetectResults.keys().next().value;
          if (!oldestKey || oldestKey === jobId) break;
          host.silenceDetectResults.delete(oldestKey);
        }

        const done = host.getJobRef(jobId)!;
        done.status = 'completed';
        done.completedBooks = 1;
        done.succeededCount = 1;
        done.skippedCount = 0;
        done.failedCount = 0;
        done.currentBookId = null;
        done.currentBookTitle = null;
        host.clearJobTelemetry(done);
        done.percent = 100;
        const thresholdParts: string[] = [];
        if (options.noiseDb !== undefined) thresholdParts.push(`${options.noiseDb} dB`);
        if (options.minSilenceSec !== undefined)
          thresholdParts.push(`≥${options.minSilenceSec}s gap`);
        if (options.minChapterSec !== undefined)
          thresholdParts.push(`≥${options.minChapterSec}s chapter`);
        const silenceDetails = buildItemDetails([
          { label: 'Chapters detected', value: String(result.chapters.length) },
          { label: 'Silence gaps', value: String(result.silenceCount) },
          result.durationSec > 0 && {
            label: 'Duration',
            value: formatBatchDuration(result.durationSec),
          },
          { label: 'Tracks', value: String(trackInputs.length) },
          thresholdParts.length > 0 && {
            label: 'Thresholds',
            value: thresholdParts.join(' · '),
            mono: true,
            fullWidth: true,
          },
        ]);
        done.results = [
          {
            bookId,
            title: bookTitle,
            status: 'succeeded',
            message: `Detected ${result.chapters.length} chapter${result.chapters.length === 1 ? '' : 's'} from ${result.silenceCount} silence gap${result.silenceCount === 1 ? '' : 's'}`,
            ...(silenceDetails ? { details: silenceDetails } : {}),
          },
        ];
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
      conflictingKinds: [
        'detect_silence',
        'analyze_loudness',
        'check_file_metadata',
        'organize',
        'move_library',
        'batch_delete',
        'convert',
        'embed',
        'rescan',
        'import',
        'recycle_delete',
        'recycle_restore',
        'prune_missing',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
    }
  );
}

export interface StartIdentifyAudioJobInput {
  targetId: string;
  bookId: string | null;
  title: string;
  trackPaths: string[];
  totalDurationSec?: number | null;
  settings: AudioIdentifyResolvedConfig;
  onTranscriptSaved?: () => void;
}

function formatAudioSampleSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function startIdentifyAudioJob(
  host: BatchJobHost,
  input: StartIdentifyAudioJobInput
): BatchJobState {
  for (const activeJob of host.getActiveJobs()) {
    if (activeJob.kind === 'identify_audio' && activeJob.currentBookId === input.targetId) {
      return activeJob;
    }
  }

  const providerName = input.settings.provider === 'gemini' ? 'Gemini' : 'Whisper';
  const configuredModel =
    input.settings.provider === 'gemini'
      ? input.settings.geminiModel || 'gemini-3.5-flash-lite'
      : input.settings.openaiModel || 'whisper-1';

  return host.launchJob('identify_audio', 1, async (jobId, signal) => {
    const initial = host.getJobRef(jobId)!;
    initial.currentBookId = input.targetId;
    initial.currentBookTitle = input.title;
    initial.stage = `Preparing audio identification (${providerName})…`;
    initial.percent = 2;
    host.events.emitBatchProgress(initial);

    let latestStats: AudioIdentifyStats | null = null;
    const startedMs = Date.now();

    try {
      const result = await identifyAudiobookFromAudio({
        trackPaths: input.trackPaths,
        totalDurationSec: input.totalDurationSec ?? null,
        settings: input.settings,
        fetchFn: host.getFetchFn(),
        signal,
        onStats: (stats) => {
          latestStats = stats;
        },
        onProgress: (update) => {
          const current = host.getJobRef(jobId);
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
          current.percent = Math.max(current.percent, Math.min(95, update.percent));

          const now = Date.now();
          const lastEmit = host.lastTelemetryEmitMs.get(jobId) ?? 0;
          if (stageChanged || now - lastEmit >= 150) {
            host.lastTelemetryEmitMs.set(jobId, now);
            host.events.emitBatchProgress(current);
          }
        },
      });

      if (input.bookId && result.transcript.trim().length > 0) {
        const saving = host.getJobRef(jobId);
        if (saving) {
          saving.stage = 'Saving transcript & syncing sidecar…';
          saving.percent = Math.max(saving.percent, 96);
          host.events.emitBatchProgress(saving);
        }
        const nowIso = new Date().toISOString();
        host.db
          .update(books)
          .set({
            audioTranscript: result.transcript.trim().slice(0, MAX_AUDIO_TRANSCRIPT_CHARS),
            metadataUpdatedAt: nowIso,
            updatedAt: nowIso,
          })
          .where(eq(books.id, input.bookId))
          .run();
        input.onTranscriptSaved?.();
      }

      host.audioIdentifyResults.set(jobId, { targetId: input.targetId, result });
      while (host.audioIdentifyResults.size > 20) {
        const oldestKey = host.audioIdentifyResults.keys().next().value;
        if (!oldestKey || oldestKey === jobId) break;
        host.audioIdentifyResults.delete(oldestKey);
      }

      const totalElapsedMs = Math.max(result.elapsedMs, Date.now() - startedMs);
      const clipSummaryParts: string[] = [];
      if (latestStats) {
        const stats: AudioIdentifyStats = latestStats;
        const roles = stats.clipRoles
          .map((role) =>
            role === 'intro' ? `Intro (${stats.introSeconds}s)` : `Outro (${stats.outroSeconds}s)`
          )
          .join(' + ');
        clipSummaryParts.push(`${roles} · ${formatAudioSampleSize(stats.totalSampleBytes)}`);
      }

      const editionFlags: string[] = [];
      if (result.dramatized) editionFlags.push('Dramatized / GraphicAudio');
      if (result.abridged === true) editionFlags.push('Abridged');
      else if (result.abridged === false) editionFlags.push('Unabridged');

      const detectedSummaryParts: string[] = [];
      if (result.title) detectedSummaryParts.push(`"${result.title}"`);
      if (result.authors.length > 0) detectedSummaryParts.push(result.authors.join(', '));
      if (result.narrators.length > 0) {
        detectedSummaryParts.push(`Narrated by ${result.narrators.join(', ')}`);
      }
      const hasDetected =
        detectedSummaryParts.length > 0 ||
        Boolean(result.series) ||
        Boolean(result.publisher) ||
        Boolean(result.dramatized);

      const trimmedTranscript = result.transcript.trim();
      const transcriptPreview =
        trimmedTranscript.length > 280 ? `${trimmedTranscript.slice(0, 277)}…` : trimmedTranscript;

      const itemDetails = buildItemDetails([
        {
          label: 'Provider',
          value: `${providerName} · ${result.model}${latestStats && (latestStats as AudioIdentifyStats).modelDownloaded ? ' (downloaded)' : ''}`,
          mono: true,
        },
        {
          label: 'Elapsed',
          value: `${(totalElapsedMs / 1000).toFixed(1)}s`,
        },
        clipSummaryParts.length > 0 && {
          label: 'Audio clips',
          value: clipSummaryParts.join(' '),
          fullWidth: true,
        },
        result.title && {
          label: 'Detected title',
          value: result.subtitle ? `${result.title}: ${result.subtitle}` : result.title,
          tone: 'positive',
          fullWidth: true,
        },
        result.authors.length > 0 && {
          label: 'Author',
          value: result.authors.join(', '),
          tone: 'positive',
        },
        result.narrators.length > 0 && {
          label: 'Narrator',
          value: result.narrators.join(', '),
          tone: 'positive',
        },
        result.series && {
          label: 'Series',
          value: result.seriesIndex ? `${result.series} #${result.seriesIndex}` : result.series,
        },
        (result.publisher || result.publishedYear) && {
          label: 'Publisher',
          value: [result.publisher, result.publishedYear ? String(result.publishedYear) : null]
            .filter(Boolean)
            .join(' · '),
        },
        editionFlags.length > 0 && {
          label: 'Edition',
          value: editionFlags.join(' · '),
        },
        transcriptPreview && {
          label: 'Transcript',
          value: transcriptPreview,
          fullWidth: true,
        },
      ]);

      const done = host.getJobRef(jobId)!;
      done.status = 'completed';
      done.completedBooks = 1;
      done.succeededCount = 1;
      done.skippedCount = 0;
      done.failedCount = 0;
      done.currentBookId = null;
      done.currentBookTitle = null;
      host.clearJobTelemetry(done);
      done.percent = 100;
      done.results = [
        {
          bookId: input.targetId,
          title: input.title,
          status: 'succeeded',
          message: hasDetected
            ? `Detected ${detectedSummaryParts.join(' · ') || result.series || result.publisher || 'credits'}`
            : 'No spoken credits detected in intro/outro clips',
          ...(itemDetails ? { details: itemDetails } : {}),
        },
      ];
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
        const msg =
          err instanceof AudioIdentifyError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Audio intro identification failed';
        current.error = msg;
        current.failedCount = 1;
        current.completedBooks = 1;
        const failDetails = buildItemDetails([
          { label: 'Provider', value: `${providerName} · ${configuredModel}`, mono: true },
          { label: 'Elapsed', value: `${((Date.now() - startedMs) / 1000).toFixed(1)}s` },
        ]);
        current.results = [
          {
            bookId: input.targetId,
            title: input.title,
            status: 'failed',
            message: msg,
            ...(failDetails ? { details: failDetails } : {}),
          },
        ];
      }
      host.events.emitBatchProgress(current);
      return host.cloneJob(current);
    } finally {
      host.cleanupActiveJob(jobId);
    }
  });
}
