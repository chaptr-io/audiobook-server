import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import {
  type Book,
  type BookEbookRow,
  bookEbookAlignments,
  bookEbooks,
  books,
  chapters,
  type Track,
  tracks,
} from '../../db/schema';
import { generateFfmetadataChapters } from '../../lib/chapters';
import { createConcurrencyLimiter, readBoundedStreamText } from '../../lib/concurrency';
import { computeFileFingerprint, generateId } from '../../lib/crypto';
import { assertSufficientDiskSpace } from '../../lib/disk-space';
import { FFMPEG_FILE_PROTOCOL_ARGS } from '../../lib/ffmpeg-safety';
import { resolveBookEbookAbsPath } from '../../lib/ebook-files';
import { isEpubFormat } from '../../lib/ebook-formats';
import { embedEpubMetadataFileAsync } from '../../lib/epub-embed';
import {
  createAbortError,
  isAbortError,
  type ProbeResult,
  probeAudioFile,
} from '../../lib/ffprobe';
import {
  buildCachedCoverInfoFromBytes,
  buildCachedFileMetadataSnapshotFromProbe,
  buildDatabaseMetadataSnapshot,
  buildFileMetadataSnapshotFromProbe,
  compareDatabaseToFileMetadata,
  probeTrackFileMetadataSnapshot,
  serializeCachedFileMetadataSnapshot,
} from '../../lib/file-metadata-sync';
import { copyFileWithProgress } from '../../lib/file-transfer';
import { extractEmbeddedCoverBytes, inspectImageFile } from '../../lib/image-info';
import { parseStringListJson } from '../../lib/metadata-utils';
import { resolvePathInsideRoot } from '../../lib/path-safety';
import { EMBED_TMP_PREFIX } from '../../lib/temp-names';
import { recordBookHistory } from '../book-history';
import { getNonPrimaryVersionIds } from '../book-versions';
import type { EmbedJobState, EventBus } from '../events';
import { getBookRootDir, getTrackRootDir } from '../libraries';
import { loadBookRelationsMap, type SeriesEntryInput } from '../relations';
import { buildMutagenTagPayload, resolveEmbedCoverPath, runMutagenTag } from './mutagen';
import {
  cleanupOrphanedTrackEmbedTemps,
  DEFAULT_FFMPEG_EMBED_TIMEOUT_MS,
  MAX_SUBPROCESS_OUTPUT_BYTES,
  removeFileWithRetry,
  remuxMp4Container,
  terminateWithEscalation,
} from './remux';

const SUPPORTED_EMBED_EXTENSIONS = new Set([
  '.m4b',
  '.m4a',
  '.mp4',
  '.mp3',
  '.flac',
  '.ogg',
  '.opus',
  '.wma',
]);

// Flush dirty page-cache pages periodically when writing back to network shares (SMB/NFS)
// so progress tracks real wire transfer instead of racing through RAM and stalling in close().
const REMOTE_WRITE_FLUSH_BYTES = 32 * 1024 * 1024; // 32 MB (~4 chunks per fdatasync)
const MAX_RETAINED_EMBED_JOBS = 50;

function resolveSafeAudioPath(audiobooksDir: string, relativePath: string): string | null {
  return resolvePathInsideRoot(audiobooksDir, relativePath);
}

export type CancelEmbedOutcome =
  | { outcome: 'not_found' }
  | { outcome: 'not_running'; job: EmbedJobState }
  | { outcome: 'cancelling'; job: EmbedJobState }
  | { outcome: 'cancelled'; job: EmbedJobState };

export class MetadataEmbedder {
  private readonly jobs = new Map<string, EmbedJobState>();
  private readonly activePromises = new Map<string, Promise<EmbedJobState>>();
  private readonly activeControllers = new Map<string, AbortController>();
  // Serialize embeds to 1 concurrent job so 2x multi-GB staging never exhausts /tmp + mem_limit
  private readonly embedLimiter = createConcurrencyLimiter(1);

  constructor(
    private readonly config: AppConfig,
    private readonly db: AppDatabase,
    private readonly events: EventBus
  ) {}

  getJob(bookId: string): EmbedJobState | null {
    const job = this.jobs.get(bookId);
    return job ? { ...job } : null;
  }

  getActiveJobs(): EmbedJobState[] {
    return Array.from(this.jobs.values())
      .filter((job) => job.status === 'running')
      .map((job) => ({ ...job }))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  waitForJob(bookId: string): Promise<EmbedJobState | null> {
    const promise = this.activePromises.get(bookId);
    if (promise) return promise;
    return Promise.resolve(this.getJob(bookId));
  }

  async cancelEmbed(bookId: string, waitTimeoutMs = 5000): Promise<CancelEmbedOutcome> {
    const controller = this.activeControllers.get(bookId);
    const activePromise = this.activePromises.get(bookId);
    if (!controller || !activePromise) {
      const existing = this.getJob(bookId);
      if (existing) {
        return { outcome: 'not_running', job: existing };
      }
      return { outcome: 'not_found' };
    }

    if (!controller.signal.aborted) {
      controller.abort();
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const settled = await Promise.race([
      activePromise.then(
        (job) => ({ finished: true as const, job }),
        (err) => {
          const current = this.getJob(bookId);
          if (current && current.status !== 'running') {
            return { finished: true as const, job: current };
          }
          const isAbort = err instanceof Error && err.name === 'AbortError';
          const fallbackJob: EmbedJobState = {
            ...(current ?? {
              jobId: generateId(),
              bookId,
              bookTitle: bookId,
              batchJobId: null,
              stage: 'preparing',
              currentTrack: 1,
              totalTracks: 0,
              trackFilename: null,
              percent: 0,
              transferBytesPerSec: null,
              transferredBytes: null,
              totalBytes: null,
              startedAt: new Date().toISOString(),
            }),
            status: isAbort ? 'cancelled' : 'failed',
            finishedAt: new Date().toISOString(),
            error: isAbort
              ? 'Embedding cancelled'
              : err instanceof Error
                ? err.message
                : String(err),
          };
          return { finished: true as const, job: fallbackJob };
        }
      ),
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

    const current = this.getJob(bookId);
    if (!current) {
      return { outcome: 'not_found' };
    }
    return { outcome: 'cancelling', job: current };
  }

  startEmbed(
    bookId: string,
    options: {
      embedCover?: boolean;
      embedChapters?: boolean;
      batchJobId?: string | null;
      signal?: AbortSignal;
    } = {}
  ):
    | { status: 'not_found' }
    | { status: 'no_tracks' }
    | { status: 'already_running'; job: EmbedJobState }
    | { status: 'started'; job: EmbedJobState } {
    const existing = this.jobs.get(bookId);
    if (existing && existing.status === 'running') {
      return { status: 'already_running', job: { ...existing } };
    }

    const book = this.db.select().from(books).where(eq(books.id, bookId)).get();
    if (!book || book.missingAt !== null) {
      return { status: 'not_found' };
    }

    const nonPrimaryVersionIds = getNonPrimaryVersionIds(this.db, bookId);
    const bookTracks = this.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all()
      .filter((t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId));

    const epubEbooks = this.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, bookId))
      .all()
      .filter((eb) => isEpubFormat({ filename: eb.filename, mimeType: eb.mimeType }))
      .sort(
        (a, b) =>
          Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt.localeCompare(b.createdAt)
      );

    if (bookTracks.length === 0 && epubEbooks.length === 0) {
      return { status: 'no_tracks' };
    }

    const totalItems = bookTracks.length + epubEbooks.length;
    const initialJob: EmbedJobState = {
      jobId: generateId(),
      bookId,
      bookTitle: book.title,
      batchJobId: options.batchJobId ?? null,
      status: 'running',
      stage: 'preparing',
      currentTrack: 1,
      totalTracks: totalItems,
      trackFilename: bookTracks[0]?.filename ?? epubEbooks[0]?.filename ?? null,
      percent: 0,
      transferBytesPerSec: null,
      transferredBytes: null,
      totalBytes: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
    };

    this.jobs.set(bookId, initialJob);
    this.trimOldJobs();
    this.events.emitEmbedProgress(initialJob);

    const controller = new AbortController();
    const externalSignal = options.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    this.activeControllers.set(bookId, controller);

    const promise = this.embedLimiter
      .run(
        () =>
          this.executeEmbed(
            book,
            bookTracks,
            epubEbooks,
            initialJob,
            options.embedCover ?? true,
            options.embedChapters ?? false,
            controller.signal
          ),
        controller.signal
      )
      .catch((err): EmbedJobState => {
        const isAbort =
          controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
        const message = isAbort
          ? 'Embedding cancelled'
          : err instanceof Error
            ? err.message
            : String(err);
        const current = this.jobs.get(bookId);
        if (current && current.status !== 'running') {
          return current;
        }
        return this.updateJob(bookId, {
          status: isAbort ? 'cancelled' : 'failed',
          finishedAt: new Date().toISOString(),
          error: message,
        });
      })
      .finally(() => {
        externalSignal?.removeEventListener('abort', onExternalAbort);
        if (this.activeControllers.get(bookId) === controller) {
          this.activeControllers.delete(bookId);
        }
        if (this.activePromises.get(bookId) === promise) {
          this.activePromises.delete(bookId);
        }
        this.trimOldJobs();
      });

    this.activePromises.set(bookId, promise);
    return { status: 'started', job: { ...initialJob } };
  }

  private trimOldJobs(): void {
    if (this.jobs.size <= MAX_RETAINED_EMBED_JOBS) return;
    const finished = Array.from(this.jobs.values())
      .filter((job) => job.status !== 'running')
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    while (this.jobs.size > MAX_RETAINED_EMBED_JOBS && finished.length > 0) {
      const oldest = finished.shift();
      if (oldest) {
        this.jobs.delete(oldest.bookId);
      }
    }
  }

  private updateJob(bookId: string, patch: Partial<EmbedJobState>, emit = true): EmbedJobState {
    const current = this.jobs.get(bookId)!;
    const next: EmbedJobState = { ...current, ...patch };
    this.jobs.set(bookId, next);
    if (emit) {
      this.events.emitEmbedProgress(next);
    }
    return next;
  }

  private async executeEmbed(
    book: Book,
    bookTracks: Track[],
    epubEbooks: BookEbookRow[],
    initialJob: EmbedJobState,
    embedCover: boolean,
    embedChapters: boolean,
    signal: AbortSignal
  ): Promise<EmbedJobState> {
    let localStagePath: string | null = null;
    let localRemuxPath: string | null = null;
    let remoteTempPath: string | null = null;
    let preservedCoverPath: string | null = null;

    const cleanupTemps = async () => {
      const targets = [localStagePath, localRemuxPath, remoteTempPath, preservedCoverPath].filter(
        (p): p is string => Boolean(p)
      );
      localStagePath = null;
      localRemuxPath = null;
      remoteTempPath = null;
      preservedCoverPath = null;
      for (const p of targets) {
        await removeFileWithRetry(p);
      }
    };

    const totalTracks = bookTracks.length;
    const isMultiTrack = totalTracks > 1;
    let tracksUpdatedCount = 0;

    try {
      const rel = loadBookRelationsMap(this.db, [book.id], { includeMediaStats: false }).get(
        book.id
      );
      const seriesList: SeriesEntryInput[] =
        rel && rel.seriesList.length > 0
          ? rel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
          : book.series
            ? [{ name: book.series, sequence: book.seriesIndex }]
            : [];

      const bookRootDir = getBookRootDir(this.db, this.config, book);
      const coverAbsPath = embedCover
        ? resolveEmbedCoverPath({
            coversDir: this.config.coversDir,
            bookCoverPath: book.coverPath,
            bookRootDir,
            bookRelativePath: book.relativePath,
          })
        : null;

      const expectedDbSnapshot = buildDatabaseMetadataSnapshot(
        book,
        rel,
        Boolean(embedCover && coverAbsPath)
      );
      let expectedDbCover: { exists: boolean; hashToken: string | null } = {
        exists: false,
        hashToken: null,
      };
      if (embedCover && coverAbsPath) {
        const coverMeta = inspectImageFile(coverAbsPath);
        expectedDbCover = {
          exists: true,
          hashToken: coverMeta?.sha256 ? coverMeta.sha256.slice(0, 16) : null,
        };
      }

      const checkPostTagDiffs = async (
        probed: ProbeResult,
        filePath: string
      ): Promise<{
        diffCount: number;
        diffFields: string[];
        embeddedCoverBytes: Uint8Array | null;
      }> => {
        let embeddedCoverBytes: Uint8Array | null = null;
        if (probed.hasEmbeddedCover) {
          try {
            embeddedCoverBytes = await extractEmbeddedCoverBytes(filePath, signal);
          } catch (err) {
            if (isAbortError(err) || signal.aborted) throw err;
            embeddedCoverBytes = null;
          }
        }
        const fileSnapshot = buildFileMetadataSnapshotFromProbe({
          probed,
          isSingleFile: book.isSingleFile,
        });
        const fileCover = buildCachedCoverInfoFromBytes(embeddedCoverBytes);
        const cmp = compareDatabaseToFileMetadata({
          db: expectedDbSnapshot,
          dbCover: expectedDbCover,
          file: fileSnapshot,
          fileCover,
        });
        const relevantDiffs =
          embedCover && coverAbsPath ? cmp.diffFields : cmp.diffFields.filter((f) => f !== 'cover');
        return {
          diffCount: relevantDiffs.length,
          diffFields: relevantDiffs,
          embeddedCoverBytes,
        };
      };

      let totalChaptersEmbedded = 0;
      let pendingBookFileMetadataSnapshot: ReturnType<
        typeof buildCachedFileMetadataSnapshotFromProbe
      > | null = null;

      for (let idx = 0; idx < totalTracks; idx++) {
        const track = bookTracks[idx]!;
        const trackRootDir = getTrackRootDir(this.db, this.config, track);
        const absPath = resolveSafeAudioPath(trackRootDir, track.relativePath);
        if (!absPath || !existsSync(absPath)) {
          throw new Error(`Audio file not found on disk: ${track.filename}`);
        }

        const ext = extname(absPath).toLowerCase();
        if (!SUPPORTED_EMBED_EXTENSIONS.has(ext)) {
          throw new Error(
            `Embedding metadata is not supported for ${ext || 'unknown'} files (${track.filename})`
          );
        }

        const origStat = statSync(absPath);
        const tag = `${initialJob.jobId.slice(0, 8)}-${idx}`;
        // Stage to fast local /tmp so tone's in-place MP4 atom shifting runs on local disk
        // instead of issuing millions of tiny 4 KB random seeks over SMB/NFS!
        localStagePath = join(tmpdir(), `embed-${tag}${ext}`);
        remoteTempPath = join(
          dirname(absPath),
          `${EMBED_TMP_PREFIX}${basename(absPath)}.${tag}.tmp${ext}`
        );

        const trackPct = (withinTrackFrac: number) =>
          Math.min(99, Math.max(1, Math.round(((idx + withinTrackFrac) / totalTracks) * 100)));

        let lastTransferEmitMs = 0;
        const updateTrackPercent = (
          withinTrackFrac: number,
          progress?: {
            bytesPerSec?: number | null;
            transferredBytes?: number | null;
            totalBytes?: number | null;
          }
        ) => {
          const current = this.jobs.get(book.id);
          const nextPct = Math.max(current?.percent ?? 0, trackPct(withinTrackFrac));
          const normalizedSpeed =
            progress?.bytesPerSec !== undefined &&
            progress.bytesPerSec !== null &&
            Number.isFinite(progress.bytesPerSec) &&
            progress.bytesPerSec > 0
              ? Math.round(progress.bytesPerSec)
              : null;
          const normalizedTransferred =
            progress?.transferredBytes !== undefined &&
            progress.transferredBytes !== null &&
            Number.isFinite(progress.transferredBytes) &&
            progress.transferredBytes >= 0
              ? Math.round(progress.transferredBytes)
              : null;
          const normalizedTotal =
            progress?.totalBytes !== undefined &&
            progress.totalBytes !== null &&
            Number.isFinite(progress.totalBytes) &&
            progress.totalBytes > 0
              ? Math.round(progress.totalBytes)
              : null;

          const pctChanged = current?.percent !== nextPct;
          const now = Date.now();
          const speedCleared =
            progress !== undefined &&
            'bytesPerSec' in progress &&
            normalizedSpeed === null &&
            current?.transferBytesPerSec !== null &&
            current?.transferBytesPerSec !== undefined;
          const metricsChanged =
            speedCleared ||
            (((normalizedSpeed !== null && normalizedSpeed !== current?.transferBytesPerSec) ||
              (normalizedTransferred !== null &&
                normalizedTransferred !== current?.transferredBytes)) &&
              now - lastTransferEmitMs >= 500);

          if (pctChanged || metricsChanged) {
            lastTransferEmitMs = now;
            const patch: Partial<EmbedJobState> = { percent: nextPct };
            if (progress && 'bytesPerSec' in progress) {
              patch.transferBytesPerSec = normalizedSpeed;
            }
            if (progress && 'transferredBytes' in progress) {
              patch.transferredBytes = normalizedTransferred;
            }
            if (progress && 'totalBytes' in progress) {
              patch.totalBytes = normalizedTotal;
            }
            this.updateJob(book.id, patch);
          }
        };

        if (signal.aborted) {
          throw createAbortError('Embed cancelled');
        }

        // Guard /tmp staging space (peak ~2x track size when remuxing/updating chapters)
        await assertSufficientDiskSpace(tmpdir(), origStat.size * 2, 'temporary staging (/tmp)');

        // Step 1 (0% -> 40%): Double-buffered 8 MB copy from library -> local /tmp
        this.updateJob(book.id, {
          stage: 'preparing',
          currentTrack: idx + 1,
          trackFilename: track.filename,
          percent: Math.round((idx / totalTracks) * 100),
          transferBytesPerSec: null,
          transferredBytes: 0,
          totalBytes: origStat.size,
        });

        await copyFileWithProgress(
          absPath,
          localStagePath,
          origStat.size,
          (frac, bytesPerSec, copiedBytes) => {
            updateTrackPercent(frac * 0.4, {
              bytesPerSec,
              transferredBytes: copiedBytes ?? Math.round(frac * origStat.size),
              totalBytes: origStat.size,
            });
          },
          { signal }
        );

        // Step 2 (40% -> 50%): Embed chapters (if requested) then tag on fast local /tmp with mutagen.
        // FFmpeg chapter remuxing MUST run before mutagen because FFmpeg's MP4 muxer strips custom
        // `----:com.apple.iTunes:*` freeform atoms (subtitle, publisher, tags, language, ASIN, etc.).
        const isMp4 = ext === '.m4b' || ext === '.m4a' || ext === '.mp4';
        this.updateJob(book.id, {
          stage: 'remuxing',
          percent: Math.max(this.jobs.get(book.id)?.percent ?? 0, trackPct(0.4)),
          transferBytesPerSec: null,
          transferredBytes: null,
          totalBytes: null,
        });

        let chaptersEmbedded = false;
        let effectiveCoverAbsPath = coverAbsPath;
        if (embedChapters) {
          const trackChapters = this.db
            .select({
              title: chapters.title,
              startSec: chapters.startSec,
              endSec: chapters.endSec,
            })
            .from(chapters)
            .where(eq(chapters.trackId, track.id))
            .orderBy(asc(chapters.chapterIndex))
            .all();

          if (trackChapters.length > 0) {
            // Preserve existing embedded cover art when stripping `0:v` during MP4 chapter remux.
            if (isMp4 && !effectiveCoverAbsPath) {
              try {
                const existingCover = await extractEmbeddedCoverBytes(localStagePath, signal);
                if (existingCover && existingCover.byteLength > 0) {
                  const coverTmp = `${localStagePath}.preserved-cover`;
                  writeFileSync(coverTmp, existingCover);
                  preservedCoverPath = coverTmp;
                  effectiveCoverAbsPath = coverTmp;
                }
              } catch (err) {
                if (isAbortError(err) || signal.aborted) throw err;
              }
            }
            const ffmetaPath = `${localStagePath}.ffmetadata`;
            const chapterOutPath = `${localStagePath}.chapters${ext}`;
            try {
              writeFileSync(ffmetaPath, generateFfmetadataChapters(trackChapters), 'utf8');
              // On MP4/M4B, drop video and stale data streams (`-vn -map 0:a`) so FFmpeg does not
              // preserve old `gpmd`/`text` tracks or derive chapter timescale `lcm(48000, 90000) = 720000`
              // (which overflows signed 32-bit durations past ~49m42s). Mutagen writes the cover atom next.
              const ffmpegArgs = [
                'ffmpeg',
                '-y',
                '-v',
                'error',
                ...FFMPEG_FILE_PROTOCOL_ARGS,
                '-i',
                localStagePath,
                ...FFMPEG_FILE_PROTOCOL_ARGS,
                '-i',
                ffmetaPath,
                ...(isMp4 ? ['-vn', '-map', '0:a'] : ['-map', '0']),
                '-map_metadata',
                '0',
                '-map_chapters',
                '1',
                '-c',
                'copy',
                ...(isMp4 ? ['-f', 'mp4', '-movflags', '+faststart'] : []),
                chapterOutPath,
              ];
              const proc = Bun.spawn(ffmpegArgs, { stdout: 'ignore', stderr: 'pipe' });
              const chapterEscalation: { clear: (() => void) | null } = { clear: null };
              let chapterTimedOut = false;
              const onAbort = () => {
                chapterEscalation.clear = terminateWithEscalation(proc);
              };
              signal.addEventListener('abort', onAbort, { once: true });
              if (signal.aborted) {
                onAbort();
              }
              const chapterTimeout = setTimeout(() => {
                chapterTimedOut = true;
                chapterEscalation.clear = terminateWithEscalation(proc);
              }, DEFAULT_FFMPEG_EMBED_TIMEOUT_MS);
              chapterTimeout.unref?.();
              try {
                // Ignore stream read errors on abort/kill so timeout/abort/exitCode handling runs cleanly
                const [stderr, exitCode] = await Promise.all([
                  readBoundedStreamText(proc.stderr, MAX_SUBPROCESS_OUTPUT_BYTES).catch(() => ''),
                  proc.exited,
                ]);
                if (chapterTimedOut) {
                  throw new Error(`FFmpeg chapter embed timed out for ${track.filename}`);
                }
                if (signal.aborted) {
                  throw createAbortError('Chapter embed cancelled');
                }
                if (exitCode !== 0) {
                  throw new Error(
                    `FFmpeg chapter embed failed for ${track.filename}: ${stderr.trim() || `exit ${exitCode}`}`
                  );
                }
              } finally {
                clearTimeout(chapterTimeout);
                chapterEscalation.clear?.();
                signal.removeEventListener('abort', onAbort);
              }
              renameSync(chapterOutPath, localStagePath);
              chaptersEmbedded = true;
              totalChaptersEmbedded += trackChapters.length;
            } finally {
              rmSync(ffmetaPath, { force: true });
              rmSync(chapterOutPath, { force: true });
            }
          }
        }

        let beforeTagStat = statSync(localStagePath);
        let beforeTagFingerprint = await computeFileFingerprint(
          localStagePath,
          beforeTagStat.size,
          signal
        );
        const tagPayload = buildMutagenTagPayload({
          filePath: localStagePath,
          ext,
          book,
          seriesList,
          track,
          isMultiTrack,
          coverAbsPath: effectiveCoverAbsPath,
        });

        let tagResult = await runMutagenTag(tagPayload, {
          signal,
          fileSizeBytes: beforeTagStat.size,
          onProgress: (frac, processedBytes, bytesPerSec) => {
            updateTrackPercent(0.4 + frac * 0.1, {
              bytesPerSec,
              transferredBytes: processedBytes,
              totalBytes: beforeTagStat.size,
            });
          },
        });

        // If mutagen reported no changes and file size/mtime are identical, skip copying back over NAS!
        const firstStagedStat = statSync(localStagePath);
        const tagUnchanged =
          !chaptersEmbedded &&
          tagResult.exitCode === 0 &&
          firstStagedStat.size === beforeTagStat.size &&
          firstStagedStat.mtimeMs === beforeTagStat.mtimeMs &&
          tagResult.unchanged;

        if (tagUnchanged) {
          this.updateJob(book.id, {
            stage: 'verifying',
            percent: Math.max(this.jobs.get(book.id)?.percent ?? 0, trackPct(0.54)),
            transferBytesPerSec: null,
            transferredBytes: null,
            totalBytes: null,
          });
          if (idx === 0) {
            try {
              const snapshot = await probeTrackFileMetadataSnapshot({
                absTrackPath: localStagePath,
                track: {
                  ...track,
                  sizeBytes: origStat.size,
                  mtimeMs: Math.trunc(origStat.mtimeMs),
                },
                isSingleFile: book.isSingleFile,
                signal,
              });
              this.db
                .update(books)
                .set({
                  fileMetadataJson: serializeCachedFileMetadataSnapshot(snapshot),
                  updatedAt: new Date().toISOString(),
                })
                .where(eq(books.id, book.id))
                .run();
            } catch (err) {
              if (isAbortError(err) || signal.aborted) throw err;
              // non-fatal: keep existing cached snapshot
            }
          }
          rmSync(localStagePath, { force: true });
          localStagePath = null;
          remoteTempPath = null;
          updateTrackPercent(1);
          continue;
        }

        // Detect silent MP4 write failure (exits 0 without modifying bytes)
        let verifiedProbe: ProbeResult | null = null;
        let primaryEmbeddedCoverBytes: Uint8Array | null = null;
        let silentWriteDiffs: string[] = [];

        if (tagResult.exitCode === 0) {
          if (firstStagedStat.size <= 0) {
            throw new Error(`Embedded file was empty for ${track.filename}`);
          }
          if (firstStagedStat.size === beforeTagStat.size) {
            const afterFingerprint = await computeFileFingerprint(
              localStagePath,
              firstStagedStat.size,
              signal
            );
            if (afterFingerprint === beforeTagFingerprint) {
              verifiedProbe = await probeAudioFile(localStagePath, signal);
              const postCheck = await checkPostTagDiffs(verifiedProbe, localStagePath);
              if (idx === 0) {
                primaryEmbeddedCoverBytes = postCheck.embeddedCoverBytes;
              }
              if (postCheck.diffCount > 0) {
                silentWriteDiffs = postCheck.diffFields;
              }
            }
          }
        }

        // Step 2b (50% -> 54%): If mutagen failed (non-zero exit or silent no-op write) on MP4/M4B/M4A,
        // losslessly remux the container via FFmpeg (preserving audio, cover, & chapters) and retry.
        const needsMp4Remux = isMp4 && (tagResult.exitCode !== 0 || silentWriteDiffs.length > 0);
        if (needsMp4Remux) {
          let origChapterCount = verifiedProbe?.chapters.length ?? 0;
          if (!verifiedProbe) {
            try {
              origChapterCount = (await probeAudioFile(localStagePath, signal)).chapters.length;
            } catch (err) {
              if (isAbortError(err) || signal.aborted) throw err;
              origChapterCount = 0;
            }
          }

          const remuxSrcSize = statSync(localStagePath).size;
          localRemuxPath = join(tmpdir(), `embed-${tag}.remux${ext}`);
          await remuxMp4Container(localStagePath, localRemuxPath, {
            signal,
            totalBytes: remuxSrcSize,
            onProgress: (frac, writtenBytes) => {
              updateTrackPercent(0.5 + frac * 0.02, {
                bytesPerSec: null,
                transferredBytes: writtenBytes,
                totalBytes: remuxSrcSize,
              });
            },
          });

          const remuxedProbe = await probeAudioFile(localRemuxPath, signal);
          if (remuxedProbe.durationSec <= 0) {
            throw new Error(`MP4 container remux failed audio verification for ${track.filename}`);
          }
          if (origChapterCount > 0 && remuxedProbe.chapters.length !== origChapterCount) {
            throw new Error(
              `MP4 container remux altered chapter count for ${track.filename} (${remuxedProbe.chapters.length} vs ${origChapterCount})`
            );
          }

          if (signal.aborted) {
            throw createAbortError('Embed cancelled');
          }
          renameSync(localRemuxPath, localStagePath);
          localRemuxPath = null;

          beforeTagStat = statSync(localStagePath);
          beforeTagFingerprint = await computeFileFingerprint(
            localStagePath,
            beforeTagStat.size,
            signal
          );
          verifiedProbe = null;
          primaryEmbeddedCoverBytes = null;
          silentWriteDiffs = [];

          tagResult = await runMutagenTag(tagPayload, {
            signal,
            fileSizeBytes: beforeTagStat.size,
            onProgress: (frac, processedBytes, bytesPerSec) => {
              updateTrackPercent(0.52 + frac * 0.02, {
                bytesPerSec,
                transferredBytes: processedBytes,
                totalBytes: beforeTagStat.size,
              });
            },
          });
        }

        // Step 3 (54% -> 56%): Verify tagged file locally with ffprobe before writing back
        if (preservedCoverPath) {
          rmSync(preservedCoverPath, { force: true });
          preservedCoverPath = null;
        }
        this.updateJob(book.id, {
          stage: 'verifying',
          percent: Math.max(this.jobs.get(book.id)?.percent ?? 0, trackPct(0.54)),
          transferBytesPerSec: null,
          transferredBytes: null,
          totalBytes: null,
        });

        if (tagResult.exitCode !== 0) {
          const detail =
            tagResult.stderr.trim() || tagResult.stdout.trim() || `exit ${tagResult.exitCode}`;
          throw new Error(`mutagen failed on ${track.filename}: ${detail}`);
        }

        const stagedStat = statSync(localStagePath);
        if (stagedStat.size <= 0) {
          throw new Error(`Embedded file was empty for ${track.filename}`);
        }

        if (!verifiedProbe) {
          verifiedProbe = await probeAudioFile(localStagePath, signal);
        }
        if (verifiedProbe.durationSec <= 0) {
          throw new Error(`Embedded file failed audio verification for ${track.filename}`);
        }

        // Fail explicitly if mutagen still exited 0 without modifying the file when diffs remain
        if (!tagResult.unchanged && stagedStat.size === beforeTagStat.size) {
          const afterFingerprint = await computeFileFingerprint(
            localStagePath,
            stagedStat.size,
            signal
          );
          if (afterFingerprint === beforeTagFingerprint) {
            const postCheck = await checkPostTagDiffs(verifiedProbe, localStagePath);
            if (postCheck.diffCount > 0) {
              throw new Error(
                `mutagen exited without applying metadata changes to ${track.filename} (remaining diffs: ${postCheck.diffFields.join(', ')})`
              );
            }
            if (idx === 0) {
              primaryEmbeddedCoverBytes = postCheck.embeddedCoverBytes;
            }
          }
        }

        // Compute final fingerprint from fast local /tmp before cleaning up so we avoid
        // a redundant NAS read and guarantee fingerprint matches the exact bytes uploaded.
        const stagedFingerprint = await computeFileFingerprint(
          localStagePath,
          stagedStat.size,
          signal
        );

        // Extract embedded cover bytes from fast local /tmp before cleaning up so we can
        // immediately cache the primary track's post-embed metadata snapshot with zero NAS I/O.
        if (idx === 0 && verifiedProbe.hasEmbeddedCover && !primaryEmbeddedCoverBytes) {
          try {
            primaryEmbeddedCoverBytes = await extractEmbeddedCoverBytes(localStagePath, signal);
          } catch (err) {
            if (isAbortError(err) || signal.aborted) throw err;
            primaryEmbeddedCoverBytes = null;
          }
        }

        // Step 4 (56% -> 97%): Copy local /tmp -> temp file next to original with periodic fdatasync
        // so SMB/NFS progress reflects real flushed bytes rather than RAM page-cache writes.
        await cleanupOrphanedTrackEmbedTemps(absPath, new Set([remoteTempPath]));
        this.updateJob(book.id, {
          percent: Math.max(this.jobs.get(book.id)?.percent ?? 0, trackPct(0.56)),
          transferBytesPerSec: null,
          transferredBytes: 0,
          totalBytes: stagedStat.size,
        });
        await copyFileWithProgress(
          localStagePath,
          remoteTempPath,
          stagedStat.size,
          (frac, bytesPerSec, copiedBytes) => {
            updateTrackPercent(0.56 + frac * 0.41, {
              bytesPerSec,
              transferredBytes: copiedBytes ?? Math.round(frac * stagedStat.size),
              totalBytes: stagedStat.size,
            });
          },
          { flushIntervalBytes: REMOTE_WRITE_FLUSH_BYTES, signal }
        );

        if (signal.aborted) {
          throw createAbortError('Embed cancelled');
        }

        // Step 5 (97% -> 99%): Verify source file was not concurrently modified/deleted
        // before atomic rename over original, clean /tmp, and refresh DB fingerprint
        let currentOrigStat: ReturnType<typeof statSync>;
        try {
          currentOrigStat = statSync(absPath);
        } catch {
          throw new Error(
            `Source file disappeared during embed for ${track.filename}; aborting overwrite`
          );
        }
        if (
          currentOrigStat.size !== origStat.size ||
          Math.trunc(currentOrigStat.mtimeMs) !== Math.trunc(origStat.mtimeMs)
        ) {
          throw new Error(
            `Source file changed on disk during embed for ${track.filename}; aborting overwrite`
          );
        }

        // Retry transient SMB/CIFS lock errors on final atomic swap
        const renameRetryDelays = [150, 400, 900];
        for (let attempt = 0; attempt <= renameRetryDelays.length; attempt++) {
          try {
            renameSync(remoteTempPath, absPath);
            break;
          } catch (renameErr) {
            const code = (renameErr as NodeJS.ErrnoException | null)?.code;
            if (
              code &&
              (code === 'EACCES' || code === 'EBUSY' || code === 'EPERM' || code === 'ETXTBSY') &&
              attempt < renameRetryDelays.length
            ) {
              await new Promise((r) => setTimeout(r, renameRetryDelays[attempt]!));
              continue;
            }
            throw renameErr;
          }
        }
        remoteTempPath = null;

        // Clean local staged copy immediately so multi-track books don't accumulate temp files
        rmSync(localStagePath, { force: true });
        localStagePath = null;
        this.updateJob(book.id, {
          percent: Math.max(this.jobs.get(book.id)?.percent ?? 0, trackPct(0.98)),
          transferBytesPerSec: null,
          transferredBytes: null,
          totalBytes: null,
        });

        const finalStat = statSync(absPath);
        const finalMtimeMs = Math.trunc(finalStat.mtimeMs);
        const nextFingerprint =
          finalStat.size === stagedStat.size
            ? stagedFingerprint
            : await computeFileFingerprint(absPath, finalStat.size);
        if (idx === 0) {
          pendingBookFileMetadataSnapshot = buildCachedFileMetadataSnapshotFromProbe({
            probed: verifiedProbe,
            embeddedCoverBytes: primaryEmbeddedCoverBytes,
            track: {
              id: track.id,
              sizeBytes: finalStat.size,
              mtimeMs: finalMtimeMs,
            },
            isSingleFile: book.isSingleFile,
          });
        }
        this.db
          .update(tracks)
          .set({
            sizeBytes: finalStat.size,
            mtimeMs: finalMtimeMs,
            fingerprint: nextFingerprint,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(tracks.id, track.id))
          .run();
        tracksUpdatedCount++;
        updateTrackPercent(1);
      }

      // Only update book-level fileMetadataJson after ALL tracks succeed
      if (pendingBookFileMetadataSnapshot) {
        this.db
          .update(books)
          .set({
            fileMetadataJson: serializeCachedFileMetadataSnapshot(pendingBookFileMetadataSnapshot),
            updatedAt: new Date().toISOString(),
          })
          .where(eq(books.id, book.id))
          .run();
      }

      let epubsUpdatedCount = 0;
      const updatedEpubFilenames: string[] = [];
      let epubCoverEmbedded = false;
      if (epubEbooks.length > 0) {
        let epubCoverInput: { bytes: Uint8Array; mimeType: string } | null = null;
        if (embedCover && coverAbsPath && existsSync(coverAbsPath)) {
          const coverMeta = inspectImageFile(coverAbsPath);
          if (coverMeta?.mimeType) {
            epubCoverInput = {
              bytes: new Uint8Array(readFileSync(coverAbsPath)),
              mimeType: coverMeta.mimeType,
            };
          }
        }

        const epubAuthors =
          rel && rel.authors.length > 0
            ? rel.authors.map((a) => a.name)
            : book.author
              ? [book.author]
              : [];

        const totalWorkItems = totalTracks + epubEbooks.length;
        for (let ebIdx = 0; ebIdx < epubEbooks.length; ebIdx++) {
          const bookEbook = epubEbooks[ebIdx]!;
          if (signal.aborted) {
            throw createAbortError('Embed cancelled');
          }
          const absEpubPath = resolveBookEbookAbsPath(this.db, this.config, book, bookEbook);
          if (!absEpubPath || !existsSync(absEpubPath)) {
            throw new Error(`EPUB file not found on disk: ${bookEbook.filename}`);
          }
          const epubStep = totalTracks + ebIdx + 1;
          const basePct = totalTracks > 0 ? 95 : Math.round((ebIdx / epubEbooks.length) * 90);
          this.updateJob(book.id, {
            stage: 'remuxing',
            currentTrack: epubStep,
            totalTracks: totalWorkItems,
            trackFilename: bookEbook.filename,
            percent: Math.min(99, basePct + 4),
            transferBytesPerSec: null,
            transferredBytes: null,
            totalBytes: null,
          });

          const epubResult = await embedEpubMetadataFileAsync(absEpubPath, {
            title: book.title,
            subtitle: book.subtitle,
            authors: epubAuthors,
            description: book.description,
            publisher: book.publisher,
            publishedYear: book.publishedYear,
            publishedDate: book.publishedDate,
            language: book.language,
            genres: parseStringListJson(book.genresJson),
            tags: parseStringListJson(book.tagsJson),
            isbn: book.isbn,
            asin: book.asin,
            series: seriesList[0]?.name ?? null,
            seriesIndex: seriesList[0]?.sequence ?? null,
            cover: epubCoverInput,
          });

          const nextSha256 = await new Promise<string>((resolveHash, rejectHash) => {
            const hash = createHash('sha256');
            const stream = createReadStream(absEpubPath);
            stream.on('data', (chunk) => hash.update(chunk));
            stream.on('error', rejectHash);
            stream.on('end', () => resolveHash(hash.digest('hex')));
          });
          const nowIso = new Date().toISOString();
          this.db.transaction((tx) => {
            tx.update(bookEbooks)
              .set({
                sizeBytes: epubResult.sizeBytes,
                mtimeMs: epubResult.mtimeMs,
                sha256: nextSha256,
                updatedAt: nowIso,
              })
              .where(eq(bookEbooks.id, bookEbook.id))
              .run();

            if (nextSha256 !== bookEbook.sha256) {
              tx.update(bookEbookAlignments)
                .set({
                  ebookSha256: nextSha256,
                  updatedAt: nowIso,
                })
                .where(
                  and(
                    eq(bookEbookAlignments.ebookId, bookEbook.id),
                    eq(bookEbookAlignments.ebookSha256, bookEbook.sha256)
                  )
                )
                .run();
            }

            if (totalTracks === 0) {
              tx.update(books).set({ updatedAt: nowIso }).where(eq(books.id, book.id)).run();
            }
          });

          epubsUpdatedCount++;
          updatedEpubFilenames.push(bookEbook.filename);
          if (epubResult.coverEmbedded) epubCoverEmbedded = true;
        }
      }

      const completed = this.updateJob(book.id, {
        status: 'completed',
        stage: 'completed',
        percent: 100,
        transferBytesPerSec: null,
        transferredBytes: null,
        totalBytes: null,
        finishedAt: new Date().toISOString(),
        error: null,
      });

      const embeddedParts: string[] = ['Metadata tags'];
      if ((embedCover && coverAbsPath) || epubCoverEmbedded) {
        embeddedParts.push('Cover art');
      }
      if (totalChaptersEmbedded > 0) {
        embeddedParts.push(`Chapters (${totalChaptersEmbedded})`);
      }
      const audioFilesLabel =
        totalTracks === 1 && bookTracks[0]
          ? bookTracks[0].filename
          : totalTracks > 1
            ? `${totalTracks} audio files`
            : null;
      const epubFilesLabel =
        updatedEpubFilenames.length === 1
          ? updatedEpubFilenames[0]!
          : updatedEpubFilenames.length > 1
            ? `${updatedEpubFilenames.length} EPUB files`
            : null;
      const filesLabel =
        audioFilesLabel && epubFilesLabel
          ? `${audioFilesLabel}, ${epubFilesLabel}`
          : (epubFilesLabel ?? audioFilesLabel ?? '0 files');
      const audioFilesSummary =
        totalTracks === 1 ? '1 audio file' : totalTracks > 1 ? `${totalTracks} audio files` : null;
      const epubFilesSummary =
        epubsUpdatedCount === 1
          ? '1 EPUB'
          : epubsUpdatedCount > 1
            ? `${epubsUpdatedCount} EPUBs`
            : null;
      const filesSummary =
        audioFilesSummary && epubFilesSummary
          ? `${audioFilesSummary} and ${epubFilesSummary}`
          : epubFilesSummary
            ? `${epubFilesSummary} ${epubsUpdatedCount === 1 ? 'file' : 'files'}`
            : (audioFilesSummary ?? '0 files');

      recordBookHistory(this.db, {
        bookId: book.id,
        action: 'embed_metadata',
        source: 'embedder',
        summary: `Embedded ${embeddedParts.map((p) => p.toLowerCase()).join(', ')} into ${filesSummary}`,
        changes: [
          {
            field: 'embeddedItems',
            before: null,
            after: embeddedParts.join(', '),
            revertible: false,
          },
          {
            field: 'embeddedFiles',
            before: null,
            after: filesLabel,
            revertible: false,
          },
        ],
        recordIfEmpty: true,
      });

      this.events.emitLibraryUpdated('book_updated', book.id);
      return completed;
    } catch (err) {
      await cleanupTemps();
      const wasAborted = isAbortError(err) || signal.aborted;
      const message = err instanceof Error ? err.message : String(err);
      if (tracksUpdatedCount > 0) {
        recordBookHistory(this.db, {
          bookId: book.id,
          action: 'embed_metadata',
          source: 'embedder',
          summary: wasAborted
            ? `Partially embedded metadata into ${tracksUpdatedCount}/${totalTracks} audio files before cancellation`
            : `Partially embedded metadata into ${tracksUpdatedCount}/${totalTracks} audio files before failing: ${message}`,
          recordIfEmpty: true,
        });
      }
      if (wasAborted) {
        return this.updateJob(book.id, {
          status: 'cancelled',
          stage: 'cancelled',
          transferBytesPerSec: null,
          transferredBytes: null,
          totalBytes: null,
          finishedAt: new Date().toISOString(),
          error: null,
        });
      }
      return this.updateJob(book.id, {
        status: 'failed',
        stage: 'failed',
        transferBytesPerSec: null,
        transferredBytes: null,
        totalBytes: null,
        finishedAt: new Date().toISOString(),
        error: message,
      });
    }
  }
}
