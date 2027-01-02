import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { rename, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, posix, resolve } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { bookmarks, books, bookVersions, chapters, progress, tracks } from '../../db/schema';
import { getWriteSidecarMetadata } from '../../lib/app-settings';
import { getMimeTypeForExt } from '../../lib/audio-formats';
import { computeFileFingerprint, generateId } from '../../lib/crypto';
import { assertSufficientDiskSpace } from '../../lib/disk-space';
import { FFMPEG_FILE_PROTOCOL_ARGS } from '../../lib/ffmpeg-safety';
import { isAbortError, probeAudioFile } from '../../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshotFromProbe,
  serializeCachedFileMetadataSnapshot,
} from '../../lib/file-metadata-sync';
import { copyFileWithProgress, moveFileSafe } from '../../lib/file-transfer';
import { extractEmbeddedCoverBytes } from '../../lib/image-info';
import { isInsideRoot, resolvePathInsideRoot, toPosixRelative } from '../../lib/path-safety';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
  writeSidecarChaptersAsync,
} from '../../lib/sidecar';
import { CONVERT_TMP_PREFIX } from '../../lib/temp-names';
import { recordBookHistory } from '../book-history';
import {
  computeOverallPositionForTrack,
  formatVersionLabel,
  getAlternateVersionDir,
  getPrimaryBookDir,
  inferVersionFormat,
  toPosixRel,
} from '../book-versions';
import { buildMutagenTagPayload, resolveEmbedCoverPath, runMutagenTag } from '../embedder';
import type { BatchConvertTelemetry } from '../events';
import { resolveOrganizedSingleTrackFilename } from '../organizer';
import { RECYCLE_BIN_DIR_NAME } from '../recycle-bin';
import { loadBookRelationsMap } from '../relations';
import {
  buildAudioCodecArgs,
  buildConcatList,
  buildFfmetadata,
  canStreamCopyToM4b,
  canStreamCopyToOpusM4b,
  runFfmpeg,
} from './ffmpeg';
import {
  planOpusEncodingChunks,
  resolveOpusEncodeConcurrency,
  runParallelOpusEncode,
} from './opus-parallel';
import { resolveBookContext } from './source-info';
import type {
  ChapterInput,
  ConvertBookOptions,
  ConvertBookResult,
  ConvertOriginalHandling,
} from './types';

function sanitizeOutputStem(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'audiobook';
}

export interface PreparedBookConversion {
  bookId: string;
  book: ReturnType<typeof resolveBookContext>['book'];
  folder: ReturnType<typeof resolveBookContext>['folder'];
  sourceVersion: ReturnType<typeof resolveBookContext>['sourceVersion'];
  bookTracks: ReturnType<typeof resolveBookContext>['tracks'];
  opts: ConvertBookOptions;
  originalHandling: ConvertOriginalHandling;
  makePrimary: boolean;
  originalBytes: number;
  totalDurationSec: number;
  isStreamCopy: boolean;
  mergedChapters: ChapterInput[];
  workDir: string;
  outExt: string;
  tempOutPath: string;
  convertedBytes: number;
  postEncodeTelemetryBase: Omit<BatchConvertTelemetry, 'phase'>;
}

export function cleanupPreparedBookConversion(prepared: PreparedBookConversion): void {
  try {
    rmSync(prepared.workDir, { recursive: true, force: true });
  } catch {
    // non-fatal cleanup
  }
}

/**
 * Phase 1 of audio conversion: encodes tracks in local `/tmp`, embeds full metadata &
 * cover art via mutagen, and relocates the MP4 `moov` atom to the front (`faststart`).
 * Caller must either pass the result to `copyAndFinalizeBookAudio` or call
 * `cleanupPreparedBookConversion` on abort/error.
 */
export async function prepareAndEncodeBookAudio(
  db: AppDatabase,
  bookId: string,
  opts: ConvertBookOptions
): Promise<PreparedBookConversion> {
  const {
    book,
    folder,
    sourceVersion,
    tracks: bookTracks,
    chapters: bookChapters,
  } = resolveBookContext(db, bookId, opts.sourceVersionId);
  const originalHandling: ConvertOriginalHandling = opts.originalHandling ?? 'keep';
  const makePrimary = opts.makePrimary ?? sourceVersion.isPrimary;
  if (!makePrimary && originalHandling === 'recycle' && sourceVersion.isPrimary) {
    const otherActivePrimaryOrAlt = db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .where(and(eq(bookVersions.bookId, bookId), isNull(bookVersions.trashedAt)))
      .all()
      .filter((v) => v.id !== sourceVersion.id);
    if (otherActivePrimaryOrAlt.length === 0) {
      throw new Error(
        'Cannot recycle the sole primary version without making the converted version primary.'
      );
    }
  }
  const originalBytes = bookTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
  const totalDurationSec =
    sourceVersion.durationSec > 0
      ? sourceVersion.durationSec
      : book.durationSec > 0
        ? book.durationSec
        : bookTracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);

  const allowCopy =
    opts.format === 'm4b'
      ? canStreamCopyToM4b(bookTracks)
      : !opts.mono && canStreamCopyToOpusM4b(bookTracks);
  const isStreamCopy = opts.bitrate === 'auto' && allowCopy;
  const effectiveMono = Boolean(opts.mono && opts.format === 'opus' && !isStreamCopy);

  opts.onProgress?.({
    stage: 'preparing',
    fraction: 0.02,
    currentFile: null,
    telemetry: {
      format: opts.format,
      bitrate: opts.bitrate,
      mono: effectiveMono,
      isStreamCopy,
      originalHandling,
      sourceTrackCount: bookTracks.length,
      chapterCount: bookChapters.length,
      sourceBytes: originalBytes,
      totalDurationSec,
      encodedDurationSec: 0,
      encodingSpeedX: null,
      outputBytes: null,
      phase: 'preparing',
    },
  });

  // Build unified book-wide chapters
  const trackOffsetById = new Map<string, number>();
  let runningOffset = 0;
  for (const t of bookTracks) {
    trackOffsetById.set(t.id, runningOffset);
    runningOffset += Math.max(0, t.durationSec || 0);
  }

  const mergedChapters: ChapterInput[] = [];
  if (bookChapters.length > 0) {
    const rawMerged = bookChapters
      .map((ch) => {
        const offset = trackOffsetById.get(ch.trackId) ?? 0;
        return {
          title: ch.title,
          startSec: Math.max(0, offset + ch.startSec),
          endSec: Math.max(0, offset + ch.endSec),
        };
      })
      .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

    const filteredMerged =
      totalDurationSec > 0
        ? rawMerged.filter((ch, idx) => idx === 0 || ch.startSec < totalDurationSec - 0.005)
        : rawMerged;

    for (let idx = 0; idx < filteredMerged.length; idx++) {
      const ch = filteredMerged[idx]!;
      const clampedStart =
        totalDurationSec > 0 ? Math.max(0, Math.min(totalDurationSec, ch.startSec)) : ch.startSec;
      const rawNextStart =
        idx + 1 < filteredMerged.length
          ? filteredMerged[idx + 1]!.startSec
          : totalDurationSec > 0
            ? totalDurationSec
            : Math.max(clampedStart, ch.endSec);
      const clampedEnd =
        totalDurationSec > 0 ? Math.min(totalDurationSec, rawNextStart) : rawNextStart;
      mergedChapters.push({
        title: ch.title,
        startSec: clampedStart,
        endSec: Math.max(clampedStart, clampedEnd),
      });
    }
  } else if (bookTracks.length > 1) {
    let cursor = 0;
    for (let i = 0; i < bookTracks.length; i++) {
      const t = bookTracks[i]!;
      const dur = Math.max(1, t.durationSec || 0);
      const rawTitle = basename(t.filename, extname(t.filename)).trim();
      mergedChapters.push({
        title: rawTitle || `Part ${i + 1}`,
        startSec: cursor,
        endSec: cursor + dur,
      });
      cursor += dur;
    }
  }

  const estimatedWorkBytes = Math.max(
    128 * 1024 * 1024,
    bookTracks.reduce((sum, t) => sum + Math.max(0, t.sizeBytes ?? 0), 0)
  );
  await assertSufficientDiskSpace(tmpdir(), estimatedWorkBytes, 'temporary staging (/tmp)');

  const workDir = join(tmpdir(), `audiobook-convert-${generateId()}`);
  mkdirSync(workDir, { recursive: true });
  const outExt = '.m4b';
  const tempOutPath = join(workDir, `output${outExt}`);
  const metaPath = join(workDir, 'ffmetadata.txt');
  const concatPath = join(workDir, 'concat.txt');

  try {
    writeFileSync(
      metaPath,
      buildFfmetadata(
        { title: book.title, author: book.author, album: book.series || book.title },
        mergedChapters
      ),
      'utf8'
    );

    const isMultiFile = bookTracks.length > 1;
    if (isMultiFile) {
      writeFileSync(
        concatPath,
        buildConcatList(
          bookTracks.map((t) => t.absPath),
          [folder.fullPath]
        ),
        'utf8'
      );
    }

    // Omit -movflags +faststart during FFmpeg so moov stays at the end; mutagen then updates
    // moov in-place in milliseconds and performs a single streaming faststart pass.
    const codecArgs = buildAudioCodecArgs({
      format: opts.format,
      bitrate: opts.bitrate,
      mono: opts.mono,
      allowStreamCopy: allowCopy,
      omitFaststart: true,
    });

    const encodeWorkers = !isStreamCopy ? resolveOpusEncodeConcurrency(opts.opusEncodeWorkers) : 1;
    const encodeChunks = !isStreamCopy
      ? planOpusEncodingChunks(bookTracks, totalDurationSec, encodeWorkers)
      : null;

    const baseTelemetry: Omit<
      BatchConvertTelemetry,
      'phase' | 'encodedDurationSec' | 'encodingSpeedX' | 'outputBytes'
    > = {
      format: opts.format,
      bitrate: opts.bitrate,
      mono: effectiveMono,
      isStreamCopy,
      originalHandling,
      sourceTrackCount: bookTracks.length,
      chapterCount: mergedChapters.length,
      sourceBytes: originalBytes,
      totalDurationSec,
      ...(encodeChunks
        ? {
            parallelWorkers: Math.min(encodeWorkers, encodeChunks.length),
            totalChunks: encodeChunks.length,
            completedChunks: 0,
            activeWorkers: 0,
          }
        : {}),
    };

    opts.onProgress?.({
      stage: 'converting',
      fraction: 0.05,
      currentFile: null,
      telemetry: {
        ...baseTelemetry,
        phase: 'encoding',
        encodedDurationSec: 0,
        encodingSpeedX: null,
        outputBytes: null,
      },
    });

    if (encodeChunks) {
      await runParallelOpusEncode({
        chunks: encodeChunks,
        workers: encodeWorkers,
        codecArgs,
        metaPath,
        workDir,
        tempOutPath,
        totalDurationSec,
        omitFaststart: true,
        signal: opts.signal,
        onTelemetry: (update) => {
          opts.onProgress?.({
            stage: 'converting',
            fraction: update.fraction,
            currentFile: null,
            telemetry: {
              ...baseTelemetry,
              phase: update.phase,
              encodedDurationSec: update.encodedDurationSec,
              encodingSpeedX: update.encodingSpeedX,
              outputBytes: update.outputBytes,
              parallelWorkers: update.parallelWorkers,
              totalChunks: update.totalChunks,
              completedChunks: update.completedChunks,
              activeWorkers: update.activeWorkers,
            },
          });
        },
      });
    } else {
      const encodeStartedMs = Date.now();
      const ffmpegArgs = [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-progress',
        'pipe:1',
        '-nostats',
        ...(isMultiFile
          ? [...FFMPEG_FILE_PROTOCOL_ARGS, '-f', 'concat', '-safe', '0', '-i', concatPath]
          : [...FFMPEG_FILE_PROTOCOL_ARGS, '-i', bookTracks[0]!.absPath]),
        ...FFMPEG_FILE_PROTOCOL_ARGS,
        '-i',
        metaPath,
        '-vn',
        '-map',
        '0:a:0',
        '-map_metadata',
        '1',
        '-map_chapters',
        '1',
        ...codecArgs,
        tempOutPath,
      ];

      await runFfmpeg(ffmpegArgs, {
        totalDurationSec,
        signal: opts.signal,
        onProgress: (sample) => {
          const elapsedSec = (Date.now() - encodeStartedMs) / 1000;
          const clampedSec =
            totalDurationSec > 0
              ? Math.min(totalDurationSec, sample.outTimeSec)
              : sample.outTimeSec;
          const fallbackSpeed =
            elapsedSec >= 1 && clampedSec > 0
              ? Math.round((clampedSec / elapsedSec) * 10) / 10
              : null;
          opts.onProgress?.({
            stage: 'converting',
            fraction: 0.05 + sample.fraction * 0.75,
            currentFile: null,
            telemetry: {
              ...baseTelemetry,
              phase: 'encoding',
              encodedDurationSec: clampedSec,
              encodingSpeedX: sample.speedX ?? fallbackSpeed,
              outputBytes: sample.totalSizeBytes,
            },
          });
        },
      });
    }

    // Embed full database metadata & cover art into the converted M4B while still in local /tmp,
    // then relocate moov before mdat in a single streaming faststart pass.
    if (!opts.signal?.aborted) {
      try {
        const relMap = loadBookRelationsMap(db, [book.id], { includeMediaStats: false });
        const bookRel = relMap.get(book.id);
        const seriesList =
          bookRel && bookRel.seriesList.length > 0
            ? bookRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence ?? null }))
            : book.series
              ? [{ name: book.series, sequence: book.seriesIndex ?? null }]
              : [];

        const coverAbsPath = resolveEmbedCoverPath({
          coversDir: opts.coversDir,
          bookCoverPath: book.coverPath,
          bookRootDir: folder.fullPath,
          bookRelativePath: book.relativePath,
        });

        const tagPayload = buildMutagenTagPayload({
          filePath: tempOutPath,
          ext: outExt,
          book,
          seriesList,
          track: null,
          isMultiTrack: false,
          coverAbsPath,
          faststart: true,
        });
        const tagResult = await runMutagenTag(tagPayload, { signal: opts.signal });
        if (tagResult.exitCode !== 0 && !tagResult.unchanged) {
          throw new Error(
            `Metadata tagging failed for converted file (exit ${tagResult.exitCode}): ${tagResult.stderr.trim() || 'unknown mutagen error'}`
          );
        }
      } catch (err) {
        if (isAbortError(err)) throw err;
        throw err instanceof Error
          ? err
          : new Error(`Failed to embed full metadata into converted file: ${String(err)}`);
      }
    }

    const outStat = statSync(tempOutPath);
    const convertedBytes = outStat.size;
    if (convertedBytes <= 0) {
      throw new Error('Converted audio output is empty (0 bytes)');
    }

    const postEncodeTelemetryBase: Omit<BatchConvertTelemetry, 'phase'> = {
      ...baseTelemetry,
      encodedDurationSec: totalDurationSec,
      encodingSpeedX: null,
      outputBytes: convertedBytes,
      ...(encodeChunks
        ? {
            completedChunks: encodeChunks.length,
            activeWorkers: 0,
          }
        : {}),
    };

    return {
      bookId,
      book,
      folder,
      sourceVersion,
      bookTracks,
      opts,
      originalHandling,
      makePrimary,
      originalBytes,
      totalDurationSec,
      isStreamCopy,
      mergedChapters,
      workDir,
      outExt,
      tempOutPath,
      convertedBytes,
      postEncodeTelemetryBase,
    };
  } catch (err) {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      // non-fatal cleanup
    }
    throw err;
  }
}

/**
 * Phase 2 of audio conversion: copies the encoded file from `/tmp` to the library,
 * probes & fingerprints in parallel, moves/recycles originals, and commits SQLite updates.
 * Always cleans up `prepared.workDir` and any unfinalized staging file.
 */
export async function copyAndFinalizeBookAudio(
  db: AppDatabase,
  prepared: PreparedBookConversion
): Promise<ConvertBookResult> {
  const {
    bookId,
    book,
    folder,
    sourceVersion,
    bookTracks,
    opts,
    originalHandling,
    makePrimary,
    originalBytes,
    totalDurationSec,
    isStreamCopy,
    mergedChapters,
    workDir,
    outExt,
    tempOutPath,
    convertedBytes,
    postEncodeTelemetryBase,
  } = prepared;

  let stagedDestAbs: string | null = null;
  let stagedFinalized = false;

  try {
    const newVersionId = generateId();
    const primaryDir = getPrimaryBookDir(folder.fullPath, book);
    const altNewDir = makePrimary
      ? null
      : getAlternateVersionDir(folder.fullPath, book, newVersionId);
    const targetDir = makePrimary ? primaryDir.absDir : altNewDir!.absDir;
    mkdirSync(targetDir, { recursive: true });

    const firstTrackAbs = bookTracks[0]!.absPath;
    const organizedFilename = resolveOrganizedSingleTrackFilename(db, book, outExt);
    const fallbackStem = sanitizeOutputStem(
      bookTracks.length === 1 ? basename(firstTrackAbs, extname(firstTrackAbs)) : book.title
    );
    let destFilename = organizedFilename ?? `${fallbackStem}${outExt}`;
    const baseStem = basename(destFilename, extname(destFilename)) || fallbackStem;
    let destAbsPath = resolve(targetDir, destFilename);

    // Avoid overwriting an unrelated file (if same path as source, write to temp sibling first)
    const sourceAbsSet = new Set(bookTracks.map((t) => t.absPath));
    const collidingWithSource = sourceAbsSet.has(destAbsPath);
    if (!collidingWithSource && existsSync(destAbsPath)) {
      let suffixIndex = 1;
      do {
        const suffix = suffixIndex === 1 ? `(${opts.format})` : `(${opts.format} ${suffixIndex})`;
        destFilename = `${baseStem} ${suffix}${outExt}`;
        destAbsPath = resolve(targetDir, destFilename);
        suffixIndex++;
      } while (existsSync(destAbsPath) && !sourceAbsSet.has(destAbsPath));
    }

    if (!isInsideRoot(folder.fullPath, destAbsPath)) {
      throw new Error('Converted output path escapes library root');
    }

    // Always stage into a scanner-ignored non-dot temp file in targetDir so
    // aborted/failed copies never leave partial `.m4b`/`.opus` files or SMB Hidden attributes.
    stagedDestAbs = resolve(targetDir, `${CONVERT_TMP_PREFIX}${generateId()}${outExt}`);

    opts.onProgress?.({
      stage: 'copying',
      fraction: 0.82,
      currentFile: destFilename,
      transferredBytes: 0,
      totalBytes: convertedBytes,
      telemetry: {
        ...postEncodeTelemetryBase,
        phase: 'copying',
      },
    });

    await copyFileWithProgress(
      tempOutPath,
      stagedDestAbs,
      convertedBytes,
      (frac, bytesPerSec, copiedBytes) => {
        opts.onProgress?.({
          stage: 'copying',
          fraction: 0.82 + frac * 0.14,
          currentFile: destFilename,
          transferredBytes: copiedBytes,
          totalBytes: convertedBytes,
          transferBytesPerSec: bytesPerSec ?? null,
          telemetry: {
            ...postEncodeTelemetryBase,
            phase: 'copying',
          },
        });
      },
      { flushIntervalBytes: 32 * 1024 * 1024, signal: opts.signal }
    );

    opts.onProgress?.({
      stage: 'finalizing',
      fraction: 0.97,
      currentFile: destFilename,
      telemetry: {
        ...postEncodeTelemetryBase,
        phase: 'finalizing',
      },
    });

    // Handle source version files: either keep as an alternate version in .versions/ or move to Recycle Bin
    let recycleRelDir: string | null = null;
    let sourceNewStorageSubdir: string | null = sourceVersion.storageSubdir;
    const sourceTrackPathUpdates: Array<{ trackId: string; newRelPath: string }> = [];

    // Probe, fingerprint, and snapshot local tempOutPath BEFORE moving any originals
    // so cancellation or probe failure never leaves the book directory half-mutated.
    const finalStat = statSync(stagedDestAbs);
    if (finalStat.size <= 0 || finalStat.size !== convertedBytes) {
      throw new Error(
        `Staged converted file size mismatch (expected ${convertedBytes}, got ${finalStat.size})`
      );
    }
    const localInspectPath = existsSync(tempOutPath) ? tempOutPath : stagedDestAbs;
    const [probed, finalFingerprint, embeddedCoverBytes] = await Promise.all([
      probeAudioFile(localInspectPath, opts.signal),
      computeFileFingerprint(localInspectPath, finalStat.size),
      makePrimary
        ? extractEmbeddedCoverBytes(localInspectPath, opts.signal).catch((err) => {
            if (isAbortError(err) || opts.signal?.aborted) throw err;
            return null;
          })
        : Promise.resolve(null),
    ]);
    if (!probed || probed.hasAudioStream === false || probed.durationSec <= 0) {
      throw new Error(
        'Converted audio output failed verification (missing audio stream or zero duration)'
      );
    }
    const finalMtimeMs = Math.trunc(finalStat.mtimeMs);
    const finalDurationSec = probed.durationSec;
    const outputRelativePath = toPosixRelative(folder.fullPath, destAbsPath);
    const finalMime = getMimeTypeForExt(outExt);
    const newTrackId = generateId();
    const nowIso = new Date().toISOString();
    const isMono = Boolean(opts.mono && opts.format === 'opus');
    const newLabel = formatVersionLabel({
      format: opts.format,
      bitrate: opts.bitrate,
      mono: isMono,
    });

    const finalChapters: ChapterInput[] =
      probed && probed.chapters.length > 0
        ? probed.chapters.map((c) => ({ title: c.title, startSec: c.startSec, endSec: c.endSec }))
        : mergedChapters;

    const nextFileMetadataJson = makePrimary
      ? serializeCachedFileMetadataSnapshot(
          buildCachedFileMetadataSnapshotFromProbe({
            probed,
            embeddedCoverBytes,
            track: {
              id: newTrackId,
              sizeBytes: finalStat.size,
              mtimeMs: finalMtimeMs,
            },
            isSingleFile: true,
          })
        )
      : null;

    const movedOriginals: Array<{ from: string; to: string }> = [];
    const createdDirsForRollback: string[] = [];
    let renamedStagedToDest = false;
    try {
      if (originalHandling === 'recycle') {
        recycleRelDir = posix.join(
          RECYCLE_BIN_DIR_NAME,
          `version-${Date.now()}-${sourceVersion.id.slice(0, 8)}`
        );
        const recycleAbsDir = resolvePathInsideRoot(folder.fullPath, recycleRelDir);
        if (!recycleAbsDir) throw new Error('Invalid recycle bin path');
        if (!existsSync(recycleAbsDir)) createdDirsForRollback.push(recycleAbsDir);
        mkdirSync(recycleAbsDir, { recursive: true });

        const sourceBaseRel = sourceVersion.storageSubdir ?? primaryDir.relDir;
        for (const t of bookTracks) {
          if (existsSync(t.absPath)) {
            const subRel = sourceBaseRel
              ? posix.relative(sourceBaseRel, t.relativePath)
              : basename(t.relativePath);
            const safeSubRel = subRel.startsWith('..') ? basename(t.relativePath) : subRel;
            const destRecycle = resolvePathInsideRoot(recycleAbsDir, safeSubRel);
            if (!destRecycle) throw new Error(`Unsafe recycle destination: ${safeSubRel}`);
            await moveFileSafe(t.absPath, destRecycle);
            movedOriginals.push({ from: t.absPath, to: destRecycle });
            sourceTrackPathUpdates.push({
              trackId: t.id,
              newRelPath: toPosixRel(folder.fullPath, destRecycle),
            });
          }
        }
        sourceNewStorageSubdir = null;
      } else if (makePrimary && sourceVersion.isPrimary) {
        // Keep original as an alternate version in `.versions/<sourceVersion.id>/`
        const altOrigDir = getAlternateVersionDir(folder.fullPath, book, sourceVersion.id);
        if (!existsSync(altOrigDir.absDir)) createdDirsForRollback.push(altOrigDir.absDir);
        mkdirSync(altOrigDir.absDir, { recursive: true });
        sourceNewStorageSubdir = altOrigDir.relDir;

        for (const t of bookTracks) {
          if (existsSync(t.absPath)) {
            const subRel = primaryDir.relDir
              ? posix.relative(primaryDir.relDir, t.relativePath)
              : basename(t.relativePath);
            const safeSubRel = subRel.startsWith('..') ? basename(t.relativePath) : subRel;
            const destAlt = resolvePathInsideRoot(altOrigDir.absDir, safeSubRel);
            if (!destAlt) throw new Error(`Unsafe alternate destination: ${safeSubRel}`);
            await moveFileSafe(t.absPath, destAlt);
            movedOriginals.push({ from: t.absPath, to: destAlt });
            sourceTrackPathUpdates.push({
              trackId: t.id,
              newRelPath: toPosixRel(folder.fullPath, destAlt),
            });
          }
        }
      }

      let demotedExistingPrimary: {
        id: string;
        storageSubdir: string;
        trackUpdates: Array<{ trackId: string; newRelPath: string }>;
      } | null = null;

      if (makePrimary && !sourceVersion.isPrimary) {
        // Converting an alternate version into the new primary: demote the current primary version
        // into `.versions/<existingPrimary.id>/` so two primary rows never coexist.
        const existingPrimary = db
          .select()
          .from(bookVersions)
          .where(
            and(
              eq(bookVersions.bookId, bookId),
              eq(bookVersions.isPrimary, true),
              isNull(bookVersions.trashedAt)
            )
          )
          .get();
        if (existingPrimary && existingPrimary.id !== sourceVersion.id) {
          const existingPrimaryTracks = db
            .select()
            .from(tracks)
            .where(
              and(
                eq(tracks.bookId, bookId),
                eq(tracks.versionId, existingPrimary.id),
                isNull(tracks.missingAt)
              )
            )
            .orderBy(asc(tracks.trackIndex))
            .all();
          const altExistingDir = getAlternateVersionDir(folder.fullPath, book, existingPrimary.id);
          if (!existsSync(altExistingDir.absDir))
            createdDirsForRollback.push(altExistingDir.absDir);
          mkdirSync(altExistingDir.absDir, { recursive: true });
          const existingUpdates: Array<{ trackId: string; newRelPath: string }> = [];
          for (const t of existingPrimaryTracks) {
            const srcAbs = resolvePathInsideRoot(folder.fullPath, t.relativePath);
            if (!srcAbs || !existsSync(srcAbs)) continue;
            const subRel = primaryDir.relDir
              ? posix.relative(primaryDir.relDir, t.relativePath)
              : basename(t.relativePath);
            const safeSubRel = subRel.startsWith('..') ? basename(t.relativePath) : subRel;
            const destAlt = resolvePathInsideRoot(altExistingDir.absDir, safeSubRel);
            if (!destAlt) throw new Error(`Unsafe alternate destination: ${safeSubRel}`);
            await moveFileSafe(srcAbs, destAlt);
            movedOriginals.push({ from: srcAbs, to: destAlt });
            existingUpdates.push({
              trackId: t.id,
              newRelPath: toPosixRel(folder.fullPath, destAlt),
            });
          }
          demotedExistingPrimary = {
            id: existingPrimary.id,
            storageSubdir: altExistingDir.relDir,
            trackUpdates: existingUpdates,
          };
        }
      }

      await rename(stagedDestAbs, destAbsPath);
      renamedStagedToDest = true;

      // Rename standalone single-file sidecars (<oldStem>.{metadata.json,cue,jpg,png,webp})
      // when converting a standalone file changes its stem so sidecars stay linked to the book.
      if (makePrimary && primaryDir.isStandalone && outputRelativePath !== book.relativePath) {
        const oldMeta = resolveSidecarMetadataPath(folder.fullPath, book.relativePath);
        const newMeta = resolveSidecarMetadataPath(folder.fullPath, outputRelativePath);
        if (
          oldMeta &&
          newMeta &&
          oldMeta !== newMeta &&
          existsSync(oldMeta) &&
          !existsSync(newMeta)
        ) {
          await moveFileSafe(oldMeta, newMeta);
          movedOriginals.push({ from: oldMeta, to: newMeta });
        }
        const oldCue = resolveSidecarCuePath(folder.fullPath, book.relativePath);
        const newCue = resolveSidecarCuePath(folder.fullPath, outputRelativePath);
        if (oldCue && newCue && oldCue !== newCue && existsSync(oldCue) && !existsSync(newCue)) {
          await moveFileSafe(oldCue, newCue);
          movedOriginals.push({ from: oldCue, to: newCue });
        }
        for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
          const oldCov = resolveSidecarCoverPath(folder.fullPath, book.relativePath, imgExt);
          const newCov = resolveSidecarCoverPath(folder.fullPath, outputRelativePath, imgExt);
          if (oldCov && newCov && oldCov !== newCov && existsSync(oldCov) && !existsSync(newCov)) {
            await moveFileSafe(oldCov, newCov);
            movedOriginals.push({ from: oldCov, to: newCov });
          }
        }
      }

      // Update DB atomically while preserving source version metadata & user progress
      db.transaction((tx) => {
        if (demotedExistingPrimary) {
          tx.update(bookVersions)
            .set({
              isPrimary: false,
              storageSubdir: demotedExistingPrimary.storageSubdir,
              updatedAt: nowIso,
            })
            .where(eq(bookVersions.id, demotedExistingPrimary.id))
            .run();
          for (const u of demotedExistingPrimary.trackUpdates) {
            tx.update(tracks)
              .set({ relativePath: u.newRelPath, updatedAt: nowIso })
              .where(eq(tracks.id, u.trackId))
              .run();
          }
        }

        // Update source version row (either demoted to alternate or soft-deleted to Recycle Bin)
        if (originalHandling === 'recycle') {
          tx.update(bookVersions)
            .set({
              isPrimary: false,
              storageSubdir: null,
              trashedAt: nowIso,
              trashedRecycleDir: recycleRelDir,
              trashedByUserId: opts.actor?.userId ?? null,
              updatedAt: nowIso,
            })
            .where(eq(bookVersions.id, sourceVersion.id))
            .run();
        } else if (makePrimary && sourceVersion.isPrimary) {
          tx.update(bookVersions)
            .set({
              isPrimary: false,
              storageSubdir: sourceNewStorageSubdir,
              updatedAt: nowIso,
            })
            .where(eq(bookVersions.id, sourceVersion.id))
            .run();
        }

        for (const u of sourceTrackPathUpdates) {
          tx.update(tracks)
            .set({ relativePath: u.newRelPath, updatedAt: nowIso })
            .where(eq(tracks.id, u.trackId))
            .run();
        }

        // Insert new converted version
        const outputContainerFormat = inferVersionFormat([destFilename]);
        tx.insert(bookVersions)
          .values({
            id: newVersionId,
            bookId,
            label: newLabel,
            format: outputContainerFormat,
            codec: probed?.codec ?? (opts.format === 'm4b' ? 'aac' : 'opus'),
            bitrate: probed?.bitrate ?? null,
            mono: isMono,
            isPrimary: makePrimary,
            storageSubdir: makePrimary ? null : altNewDir!.relDir,
            trackCount: 1,
            totalSizeBytes: finalStat.size,
            durationSec: finalDurationSec,
            sourceVersionId: sourceVersion.id,
            createdFrom: 'convert',
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run();

        tx.insert(tracks)
          .values({
            id: newTrackId,
            bookId,
            versionId: newVersionId,
            folderId: folder.id,
            trackIndex: 0,
            relativePath: outputRelativePath,
            filename: destFilename,
            title: book.title,
            sizeBytes: finalStat.size,
            mtimeMs: finalMtimeMs,
            durationSec: finalDurationSec,
            fingerprint: finalFingerprint,
            mimeType: finalMime,
            codec: probed?.codec ?? (opts.format === 'm4b' ? 'aac' : 'opus'),
            bitrate: probed?.bitrate ?? null,
            sampleRate: probed?.sampleRate ?? null,
            channels: probed?.channels ?? null,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run();

        for (let i = 0; i < finalChapters.length; i++) {
          const ch = finalChapters[i]!;
          tx.insert(chapters)
            .values({
              id: generateId(),
              bookId,
              trackId: newTrackId,
              chapterIndex: i,
              title: ch.title,
              startSec: ch.startSec,
              endSec: ch.endSec,
            })
            .run();
        }

        if (makePrimary) {
          tx.update(books)
            .set({
              durationSec: finalDurationSec,
              isSingleFile: true,
              fileMetadataJson: nextFileMetadataJson,
              ...(finalChapters.length > 0 ? { chaptersUpdatedAt: nowIso } : {}),
              ...(primaryDir.isStandalone ? { relativePath: outputRelativePath } : {}),
              updatedAt: nowIso,
            })
            .where(eq(books.id, bookId))
            .run();
        }

        // Map user progress if their track belonged to a recycled version or if makePrimary with no preferred version
        const sourceTrackIdSet = new Set(bookTracks.map((t) => t.id));
        const existingProgress = tx
          .select()
          .from(progress)
          .where(eq(progress.bookId, bookId))
          .all();
        for (const p of existingProgress) {
          const wasOnRecycledSource =
            originalHandling === 'recycle' &&
            (p.preferredVersionId === sourceVersion.id ||
              (p.trackId !== null && sourceTrackIdSet.has(p.trackId)));
          const isUnstartedReset = !p.isFinished && p.positionSec <= 0 && p.trackId === null;
          const shouldMoveToNewPrimary =
            makePrimary &&
            !p.preferredVersionId &&
            !isUnstartedReset &&
            (p.trackId === null || sourceTrackIdSet.has(p.trackId));

          if (wasOnRecycledSource || shouldMoveToNewPrimary) {
            const overallSec = computeOverallPositionForTrack(tx, p.trackId, p.positionSec);
            const nextPos =
              overallSec > finalDurationSec && finalDurationSec > 0
                ? Math.max(0, finalDurationSec - 1)
                : overallSec;
            const nextTrackId = !p.isFinished && nextPos <= 0 ? null : newTrackId;
            tx.update(progress)
              .set({
                trackId: nextTrackId,
                positionSec: nextPos,
                serverUpdatedAt: nowIso,
                ...(wasOnRecycledSource
                  ? { preferredVersionId: makePrimary ? null : newVersionId }
                  : {}),
              })
              .where(and(eq(progress.userId, p.userId), eq(progress.bookId, p.bookId)))
              .run();
          }
        }

        // Remap bookmarks referencing recycled source tracks (or when replacing primary)
        // onto the newly created single-file track using their overall offset.
        if ((originalHandling === 'recycle' || makePrimary) && sourceTrackIdSet.size > 0) {
          const existingBookmarks = tx
            .select()
            .from(bookmarks)
            .where(eq(bookmarks.bookId, bookId))
            .all();
          for (const bm of existingBookmarks) {
            if (bm.trackId !== null && sourceTrackIdSet.has(bm.trackId)) {
              const overallSec = computeOverallPositionForTrack(tx, bm.trackId, bm.positionSec);
              const nextPos =
                overallSec > finalDurationSec && finalDurationSec > 0
                  ? Math.max(0, finalDurationSec - 1)
                  : overallSec;
              tx.update(bookmarks)
                .set({
                  trackId: newTrackId,
                  positionSec: nextPos,
                })
                .where(eq(bookmarks.id, bm.id))
                .run();
            }
          }
        }
      });
      stagedFinalized = true;

      if (makePrimary && finalChapters.length > 0 && getWriteSidecarMetadata(db)) {
        const finalBookRel = primaryDir.isStandalone ? outputRelativePath : book.relativePath;
        const sidecarPath = resolveSidecarMetadataPath(folder.fullPath, finalBookRel);
        if (sidecarPath) {
          await writeSidecarChaptersAsync(sidecarPath, finalChapters);
        }
      }

      // Remove old alternate storage subdir only after DB commit succeeds
      if (originalHandling === 'recycle' && sourceVersion.storageSubdir) {
        const oldAltAbs = resolvePathInsideRoot(folder.fullPath, sourceVersion.storageSubdir);
        if (oldAltAbs && isInsideRoot(folder.fullPath, oldAltAbs) && existsSync(oldAltAbs)) {
          rmSync(oldAltAbs, { recursive: true, force: true });
        }
      }
    } catch (finalizeErr) {
      // Roll back renamed output and moved originals so disk stays consistent with SQLite
      if (renamedStagedToDest && existsSync(destAbsPath)) {
        await unlink(destAbsPath).catch(() => {});
      }
      for (let i = movedOriginals.length - 1; i >= 0; i--) {
        const moved = movedOriginals[i]!;
        if (existsSync(moved.to) && !existsSync(moved.from)) {
          await moveFileSafe(moved.to, moved.from).catch(() => {});
        }
      }
      for (let i = createdDirsForRollback.length - 1; i >= 0; i--) {
        const dir = createdDirsForRollback[i]!;
        try {
          if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        } catch {
          // best-effort cleanup of newly created staging dirs
        }
      }
      throw finalizeErr;
    }

    recordBookHistory(db, {
      bookId,
      action: 'convert',
      source: 'converter',
      actor: opts.actor,
      changes: [
        {
          field: 'audioFormat',
          before: `${sourceVersion.label} (${bookTracks.length} track(s), ${Math.round(originalBytes / (1024 * 1024))} MB)`,
          after: `${newLabel} (${Math.round(convertedBytes / (1024 * 1024))} MB, original ${originalHandling === 'keep' ? 'kept' : 'recycled'})`,
          revertible: false,
        },
      ],
    });

    opts.onProgress?.({
      stage: 'finalizing',
      fraction: 1,
      currentFile: destFilename,
      telemetry: {
        ...postEncodeTelemetryBase,
        phase: 'finalizing',
      },
    });

    return {
      bookId,
      title: book.title,
      versionId: newVersionId,
      sourceVersionId: sourceVersion.id,
      originalHandling,
      format: opts.format,
      bitrate: opts.bitrate,
      mono: isMono,
      isStreamCopy,
      originalBytes,
      convertedBytes,
      savedBytes: originalBytes - convertedBytes,
      originalTrackCount: bookTracks.length,
      chapterCount: mergedChapters.length,
      totalDurationSec,
      outputRelativePath,
      recycleBinPath: recycleRelDir,
    };
  } finally {
    if (!stagedFinalized && stagedDestAbs && existsSync(stagedDestAbs)) {
      try {
        rmSync(stagedDestAbs, { force: true });
      } catch {
        // non-fatal cleanup; must not mask original error or skip workDir cleanup
      }
    }
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      // non-fatal cleanup
    }
  }
}

/**
 * Merges and/or converts a book's audio tracks into a single `.m4b` (AAC or Opus) file,
 * preserves/generates chapters, moves original tracks safely to the Recycle Bin or
 * `.versions/`, and updates the database while keeping user progress and bookmarks intact.
 */
export async function convertBookAudio(
  db: AppDatabase,
  bookId: string,
  opts: ConvertBookOptions
): Promise<ConvertBookResult> {
  const prepared = await prepareAndEncodeBookAudio(db, bookId, opts);
  return copyAndFinalizeBookAudio(db, prepared);
}
