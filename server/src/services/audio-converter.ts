import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { rename, unlink } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, extname, join, posix, relative, resolve, sep } from 'node:path';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { escapeFfmetadataValue } from '../lib/chapters';
import { moveFileSafe } from '../lib/file-transfer';
import type { AppDatabase } from '../db';
import {
  bookmarks,
  books,
  bookVersions,
  chapters,
  libraryFolders,
  progress,
  tracks,
} from '../db/schema';
import { getMimeTypeForExt } from '../lib/audio-formats';
import { createConcurrencyLimiter } from '../lib/concurrency';
import { assertSufficientDiskSpace } from '../lib/disk-space';
import {
  MEDIA_PRIORITY_BACKGROUND,
  MEDIA_PRIORITY_INTERACTIVE,
  mediaSubprocessLimiter,
} from '../lib/media-concurrency';
import { computeFileFingerprint, generateId } from '../lib/crypto';
import { createAbortError, isAbortError, probeAudioFile } from '../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshotFromProbe,
  serializeCachedFileMetadataSnapshot,
} from '../lib/file-metadata-sync';
import { copyFileWithProgress } from '../lib/file-transfer';
import { extractEmbeddedCoverBytes } from '../lib/image-info';
import { isInsideRoot, resolvePathInsideRoot } from '../lib/path-safety';
import { FFMPEG_SINGLE_THREAD_ARGS } from '../lib/spawn-utils';
import { getWriteSidecarMetadata } from '../lib/app-settings';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
  writeSidecarChaptersAsync,
} from '../lib/sidecar';
import { CONVERT_TMP_PREFIX } from '../lib/temp-names';
import { type BookHistoryActor, recordBookHistory } from './book-history';
import {
  computeOverallPositionForTrack,
  ensurePrimaryVersionForBook,
  formatVersionLabel,
  getAlternateVersionDir,
  getPrimaryBookDir,
  inferVersionFormat,
  resolveBookVersion,
  toPosixRel,
} from './book-versions';
import { buildMutagenTagPayload, resolveEmbedCoverPath, runMutagenTag } from './embedder';
import type { BatchConvertTelemetry } from './events';
import { resolveOrganizedSingleTrackFilename } from './organizer';
import { RECYCLE_BIN_DIR_NAME } from './recycle-bin';
import { loadBookRelationsMap } from './relations';

export type ConvertTargetFormat = 'm4b' | 'opus';
export type M4bBitratePreset = 'auto' | '64k' | '96k' | '128k';
export type OpusBitratePreset = '32k' | '48k' | '64k';
export type ConvertBitratePreset = M4bBitratePreset | OpusBitratePreset;

export interface ConvertBookProgress {
  stage: 'preparing' | 'converting' | 'copying' | 'finalizing';
  fraction: number; // 0..1
  currentFile?: string | null;
  transferredBytes?: number;
  totalBytes?: number;
  transferBytesPerSec?: number | null;
  telemetry?: BatchConvertTelemetry;
}

export type ConvertOriginalHandling = 'keep' | 'recycle';

export interface ConvertBookOptions {
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono?: boolean;
  sourceVersionId?: string;
  originalHandling?: ConvertOriginalHandling;
  makePrimary?: boolean;
  coversDir?: string;
  opusEncodeWorkers?: number;
  actor?: BookHistoryActor;
  signal?: AbortSignal;
  onProgress?: (progress: ConvertBookProgress) => void;
}

export interface ConvertBookResult {
  bookId: string;
  title: string;
  versionId: string;
  sourceVersionId: string;
  originalHandling: ConvertOriginalHandling;
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono: boolean;
  isStreamCopy: boolean;
  originalBytes: number;
  convertedBytes: number;
  savedBytes: number;
  originalTrackCount: number;
  chapterCount: number;
  totalDurationSec: number;
  outputRelativePath: string;
  recycleBinPath: string | null;
}

export interface ConvertSourceInfo {
  fileCount: number;
  totalBytes: number;
  totalDurationSec: number;
  extensions: string[];
  codecs: string[];
  effectiveBitrateKbps: number | null;
  minBitrateKbps: number | null;
  maxBitrateKbps: number | null;
  channels: number | null;
  channelLayout: string | null;
  sampleRate: number | null;
}

export interface ConvertPreviewResult {
  audioBuffer: Buffer;
  mimeType: string;
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono: boolean;
  startOffsetSec: number;
  trackId: string;
  trackOffsetSec: number;
  previewDurationSec: number;
  previewBytes: number;
  originalTotalBytes: number;
  estimatedTotalBytes: number;
  estimatedSavingsBytes: number;
}

export interface ChapterInput {
  title: string;
  startSec: number;
  endSec: number;
}

/**
 * Generates an FFmpeg `;FFMETADATA1` document containing book metadata and chapters.
 */
export function buildFfmetadata(
  meta: { title?: string | null; author?: string | null; album?: string | null },
  chapterList: ChapterInput[]
): string {
  const lines: string[] = [';FFMETADATA1'];
  if (meta.title) lines.push(`title=${escapeFfmetadataValue(meta.title)}`);
  if (meta.author) lines.push(`artist=${escapeFfmetadataValue(meta.author)}`);
  if (meta.album) lines.push(`album=${escapeFfmetadataValue(meta.album)}`);

  const ordered = chapterList
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  for (const ch of ordered) {
    const startMs = Math.max(0, Math.round(ch.startSec * 1000));
    const endMs = Math.max(startMs + 1, Math.round(ch.endSec * 1000));
    lines.push('');
    lines.push('[CHAPTER]');
    lines.push('TIMEBASE=1/1000');
    lines.push(`START=${startMs}`);
    lines.push(`END=${endMs}`);
    lines.push(`title=${escapeFfmetadataValue(ch.title || 'Chapter')}`);
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * Generates an FFmpeg concat demuxer file list.
 */
export function buildConcatList(absPaths: string[]): string {
  return `${absPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n')}\n`;
}

export interface FfmpegProgressSample {
  fraction: number;
  outTimeSec: number;
  speedX: number | null;
  totalSizeBytes: number | null;
  isEnd: boolean;
}

/**
 * Stateful parser for FFmpeg `-progress pipe:1` key=value blocks.
 * Accumulates `out_time_us`, `total_size`, and `speed` and returns a structured
 * sample whenever a `progress=continue` or `progress=end` terminator line arrives.
 */
export function createFfmpegProgressParser(totalDurationSec: number): {
  pushLine: (line: string) => FfmpegProgressSample | null;
} {
  let outTimeSec: number | null = null;
  let speedX: number | null = null;
  let totalSizeBytes: number | null = null;

  return {
    pushLine(line: string): FfmpegProgressSample | null {
      const trimmed = line.trim();
      if (!trimmed) return null;

      if (trimmed.startsWith('out_time_us=')) {
        const us = Number(trimmed.slice('out_time_us='.length));
        if (Number.isFinite(us) && us >= 0) {
          outTimeSec = us / 1_000_000;
        }
        return null;
      }

      if (trimmed.startsWith('out_time_ms=')) {
        const us = Number(trimmed.slice('out_time_ms='.length));
        if (Number.isFinite(us) && us >= 0) {
          outTimeSec = us / 1_000_000;
        }
        return null;
      }

      if (trimmed.startsWith('total_size=')) {
        const raw = trimmed.slice('total_size='.length).trim();
        const bytes = Number(raw);
        if (raw !== 'N/A' && Number.isFinite(bytes) && bytes >= 0) {
          totalSizeBytes = Math.round(bytes);
        }
        return null;
      }

      if (trimmed.startsWith('speed=')) {
        const raw = trimmed.slice('speed='.length).trim();
        if (raw !== 'N/A') {
          const parsed = Number(raw.replace(/x$/i, '').trim());
          if (Number.isFinite(parsed) && parsed > 0) {
            speedX = Math.round(parsed * 10) / 10;
          }
        }
        return null;
      }

      if (trimmed.startsWith('progress=')) {
        const state = trimmed.slice('progress='.length).trim();
        const isEnd = state === 'end';
        const sec = outTimeSec ?? 0;
        const fraction =
          totalDurationSec > 0 ? Math.min(0.99, Math.max(0, sec / totalDurationSec)) : 0;
        return {
          fraction,
          outTimeSec: sec,
          speedX,
          totalSizeBytes,
          isEnd,
        };
      }

      return null;
    },
  };
}

export function canStreamCopyToM4b(
  sourceTracks: Array<{ codec?: string | null; filename: string }>
): boolean {
  if (sourceTracks.length === 0) return false;
  return sourceTracks.every((t) => {
    const codec = (t.codec ?? '').toLowerCase();
    const ext = extname(t.filename).toLowerCase();
    return (
      codec === 'aac' || (codec === '' && (ext === '.m4b' || ext === '.m4a' || ext === '.mp4'))
    );
  });
}

export function canStreamCopyToOpusM4b(
  sourceTracks: Array<{ codec?: string | null; filename: string }>
): boolean {
  if (sourceTracks.length === 0) return false;
  return sourceTracks.every((t) => {
    const codec = (t.codec ?? '').toLowerCase();
    const ext = extname(t.filename).toLowerCase();
    return codec === 'opus' || (codec === '' && ext === '.opus');
  });
}

export function buildAudioCodecArgs(opts: {
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono?: boolean;
  allowStreamCopy?: boolean;
  omitFaststart?: boolean;
}): string[] {
  const containerArgs = opts.omitFaststart
    ? ['-f', 'mp4']
    : ['-movflags', '+faststart', '-f', 'mp4'];
  if (opts.format === 'm4b') {
    if (opts.bitrate === 'auto' && opts.allowStreamCopy) {
      return ['-c:a', 'copy', ...containerArgs];
    }
    const targetBitrate = opts.bitrate === 'auto' ? '64k' : opts.bitrate;
    return ['-c:a', 'aac', '-b:a', targetBitrate, ...containerArgs];
  }

  // Opus in .m4b (MP4 container)
  if (opts.bitrate === 'auto' && !opts.mono && opts.allowStreamCopy) {
    return ['-c:a', 'copy', ...containerArgs];
  }
  const targetBitrate = opts.bitrate === 'auto' ? '48k' : opts.bitrate;
  const args = [
    '-c:a',
    'libopus',
    '-b:a',
    targetBitrate,
    '-vbr',
    'on',
    '-compression_level',
    '6',
    '-application',
    'audio',
  ];
  if (opts.mono) {
    // Use gain-normalized pan (0.5*L + 0.5*R on stereo, 1.0*c0 on mono) instead of `-ac 1`,
    // which otherwise boosts correlated dual-mono speech by +3 dB and can clip peaks.
    args.push('-af', 'pan=mono|c0<c0+c1', '-ac', '1');
  }
  args.push(...containerArgs);
  return args;
}

const MIN_PARALLEL_OPUS_DURATION_SEC = 600;
const MIN_OPUS_CHUNK_DURATION_SEC = 300;
const MAX_AUTO_OPUS_WORKERS = 16;

export interface OpusEncodeChunk {
  index: number;
  inputPath: string;
  startSec?: number;
  durationSec?: number;
  estimatedDurationSec: number;
}

export function resolveOpusEncodeConcurrency(
  envValue: string | number | undefined = process.env.OPUS_ENCODE_WORKERS,
  cpuCount: number = availableParallelism()
): number {
  if (typeof envValue === 'number' && Number.isFinite(envValue) && envValue >= 1) {
    return Math.min(32, Math.floor(envValue));
  }
  if (typeof envValue === 'string' && envValue.trim() !== '') {
    const parsed = Number.parseInt(envValue.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.min(32, parsed);
    }
  }
  if (cpuCount <= 1) return 1;
  if (cpuCount === 2) return 2;
  return Math.min(MAX_AUTO_OPUS_WORKERS, Math.max(2, cpuCount - 1));
}

/**
 * Plans parallel encoding chunks for Opus conversion.
 * Returns null when single-pass encoding should be used (e.g. short audio or workers <= 1).
 */
export function planOpusEncodingChunks(
  sourceTracks: Array<{ absPath: string; durationSec?: number | null }>,
  totalDurationSec: number,
  workers: number,
  opts: { minTotalDurationSec?: number; minChunkDurationSec?: number } = {}
): OpusEncodeChunk[] | null {
  if (workers <= 1 || sourceTracks.length === 0) return null;
  const minTotal = opts.minTotalDurationSec ?? MIN_PARALLEL_OPUS_DURATION_SEC;
  if (totalDurationSec < minTotal) return null;

  const minChunk = Math.max(1, opts.minChunkDurationSec ?? MIN_OPUS_CHUNK_DURATION_SEC);

  if (sourceTracks.length > 1) {
    if (sourceTracks.length >= workers) {
      return sourceTracks.map((t, index) => ({
        index,
        inputPath: t.absPath,
        estimatedDurationSec: Math.max(1, t.durationSec || totalDurationSec / sourceTracks.length),
      }));
    }

    // Fewer tracks than workers: split long tracks into time sub-chunks so all workers stay busy
    const targetChunkDur = Math.max(minChunk, totalDurationSec / workers);
    const chunks: OpusEncodeChunk[] = [];
    let nextIndex = 0;
    for (const t of sourceTracks) {
      const dur = t.durationSec ?? 0;
      const subCount = dur >= minChunk * 2 ? Math.max(1, Math.round(dur / targetChunkDur)) : 1;
      const cappedSubCount = Math.min(subCount, Math.max(1, Math.floor(dur / minChunk)));
      if (cappedSubCount <= 1) {
        chunks.push({
          index: nextIndex++,
          inputPath: t.absPath,
          estimatedDurationSec: Math.max(1, dur || totalDurationSec / sourceTracks.length),
        });
      } else {
        const subDur = dur / cappedSubCount;
        for (let s = 0; s < cappedSubCount; s++) {
          const startSec = s * subDur;
          const isLast = s === cappedSubCount - 1;
          chunks.push({
            index: nextIndex++,
            inputPath: t.absPath,
            startSec,
            durationSec: isLast ? undefined : subDur,
            estimatedDurationSec: isLast ? Math.max(1, dur - startSec) : subDur,
          });
        }
      }
    }
    return chunks;
  }

  const chunkCount = Math.min(workers, Math.floor(totalDurationSec / minChunk));
  if (chunkCount <= 1) return null;

  const chunkDur = totalDurationSec / chunkCount;
  const inputPath = sourceTracks[0]!.absPath;
  const chunks: OpusEncodeChunk[] = [];
  for (let i = 0; i < chunkCount; i++) {
    const startSec = i * chunkDur;
    const isLast = i === chunkCount - 1;
    chunks.push({
      index: i,
      inputPath,
      startSec,
      durationSec: isLast ? undefined : chunkDur,
      estimatedDurationSec: isLast ? Math.max(1, totalDurationSec - startSec) : chunkDur,
    });
  }
  return chunks;
}

export interface ParallelOpusProgressUpdate {
  fraction: number;
  phase: 'encoding' | 'muxing';
  encodedDurationSec: number;
  encodingSpeedX: number | null;
  outputBytes: number | null;
  parallelWorkers: number;
  totalChunks: number;
  completedChunks: number;
  activeWorkers: number;
}

/**
 * Encodes Opus chunks in parallel across a bounded worker pool, then stream-copies
 * them into a single Opus-in-M4B file with book metadata and chapters attached.
 */
export async function runParallelOpusEncode(opts: {
  chunks: OpusEncodeChunk[];
  workers: number;
  codecArgs: string[];
  metaPath: string;
  workDir: string;
  tempOutPath: string;
  totalDurationSec: number;
  omitFaststart?: boolean;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  onTelemetry?: (update: ParallelOpusProgressUpdate) => void;
}): Promise<void> {
  const { chunks, workers, codecArgs, metaPath, workDir, tempOutPath, totalDurationSec } = opts;
  const controller = new AbortController();

  const onParentAbort = () => controller.abort();
  if (opts.signal?.aborted) {
    throw createAbortError('Conversion cancelled');
  }
  opts.signal?.addEventListener('abort', onParentAbort, { once: true });

  // Strip -movflags +faststart on intermediate chunks to avoid unnecessary rewrites
  const chunkCodecArgs: string[] = [];
  for (let i = 0; i < codecArgs.length; i++) {
    if (codecArgs[i] === '-movflags' && codecArgs[i + 1] === '+faststart') {
      i++;
      continue;
    }
    chunkCodecArgs.push(codecArgs[i]!);
  }

  const chunkPaths = chunks.map((c) =>
    join(workDir, `chunk-${String(c.index).padStart(4, '0')}.m4b`)
  );
  const chunkFractions = new Array<number>(chunks.length).fill(0);
  const chunkEncodedSec = new Array<number>(chunks.length).fill(0);
  const chunkSpeedX = new Array<number>(chunks.length).fill(0);
  const chunkOutputBytes = new Array<number>(chunks.length).fill(0);
  const chunkActive = new Array<boolean>(chunks.length).fill(false);
  let completedChunks = 0;
  const poolSize = Math.min(workers, chunks.length);
  const totalEst = chunks.reduce((sum, c) => sum + c.estimatedDurationSec, 0) || totalDurationSec;
  const encodeStartedMs = Date.now();
  let lastEmitMs = 0;

  const emitProgress = (force = false) => {
    if ((!opts.onProgress && !opts.onTelemetry) || totalEst <= 0) return;
    const now = Date.now();
    if (!force && now - lastEmitMs < 150) return;
    lastEmitMs = now;
    let weighted = 0;
    let encodedSec = 0;
    let activeSpeedSum = 0;
    let activeWorkers = 0;
    let outputBytesSum = 0;
    for (let i = 0; i < chunks.length; i++) {
      weighted += chunkFractions[i]! * chunks[i]!.estimatedDurationSec;
      encodedSec += chunkEncodedSec[i]!;
      outputBytesSum += chunkOutputBytes[i]!;
      if (chunkActive[i]) {
        activeWorkers++;
        if (chunkSpeedX[i]! > 0) {
          activeSpeedSum += chunkSpeedX[i]!;
        }
      }
    }
    const overall = Math.min(1, weighted / totalEst);
    // Map encoding phase to 0.05..0.77
    const mappedFraction = 0.05 + overall * 0.72;
    const clampedEncodedSec =
      totalDurationSec > 0 ? Math.min(totalDurationSec, encodedSec) : encodedSec;
    const elapsedSec = (now - encodeStartedMs) / 1000;
    const fallbackSpeed =
      elapsedSec >= 1 && clampedEncodedSec > 0 ? clampedEncodedSec / elapsedSec : null;
    const encodingSpeedX =
      activeSpeedSum > 0
        ? Math.round(activeSpeedSum * 10) / 10
        : fallbackSpeed !== null
          ? Math.round(fallbackSpeed * 10) / 10
          : null;

    opts.onProgress?.(mappedFraction);
    opts.onTelemetry?.({
      fraction: mappedFraction,
      phase: 'encoding',
      encodedDurationSec: clampedEncodedSec,
      encodingSpeedX,
      outputBytes: outputBytesSum > 0 ? outputBytesSum : null,
      parallelWorkers: poolSize,
      totalChunks: chunks.length,
      completedChunks,
      activeWorkers,
    });
  };

  try {
    // Dispatch longest chunks first (LPT) to avoid tail stragglers while keeping
    // chunkPaths / chunk-concat.txt in original playback order.
    const dispatchOrder = chunks
      .map((c, idx) => ({ idx, dur: c.estimatedDurationSec }))
      .sort((a, b) => b.dur - a.dur || a.idx - b.idx)
      .map((entry) => entry.idx);
    let nextDispatchPos = 0;

    const runWorker = async (): Promise<void> => {
      while (true) {
        if (controller.signal.aborted) {
          throw createAbortError('Conversion cancelled');
        }
        const pos = nextDispatchPos++;
        if (pos >= dispatchOrder.length) return;
        const current = dispatchOrder[pos]!;

        const chunk = chunks[current]!;
        const outPath = chunkPaths[current]!;
        const args = [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          ...FFMPEG_SINGLE_THREAD_ARGS,
          '-progress',
          'pipe:1',
          '-nostats',
        ];
        if (chunk.startSec !== undefined && chunk.startSec > 0) {
          args.push('-ss', chunk.startSec.toFixed(6));
        }
        if (chunk.durationSec !== undefined) {
          args.push('-t', chunk.durationSec.toFixed(6));
        }
        args.push('-i', chunk.inputPath, '-vn', '-map', '0:a:0', ...chunkCodecArgs, outPath);

        chunkActive[current] = true;
        emitProgress(true);

        await runFfmpeg(args, {
          totalDurationSec: chunk.estimatedDurationSec,
          signal: controller.signal,
          onProgress: (sample) => {
            chunkFractions[current] = sample.fraction;
            chunkEncodedSec[current] = Math.min(chunk.estimatedDurationSec, sample.outTimeSec);
            if (sample.speedX !== null) chunkSpeedX[current] = sample.speedX;
            if (sample.totalSizeBytes !== null) chunkOutputBytes[current] = sample.totalSizeBytes;
            emitProgress();
          },
        });
        chunkActive[current] = false;
        chunkFractions[current] = 1;
        chunkEncodedSec[current] = chunk.estimatedDurationSec;
        chunkSpeedX[current] = 0;
        try {
          chunkOutputBytes[current] = statSync(outPath).size;
        } catch {
          // ignore if chunk stat unavailable
        }
        completedChunks++;
        emitProgress(true);
      }
    };

    const workerPromises = Array.from({ length: poolSize }, () => runWorker());
    try {
      await Promise.all(workerPromises);
    } catch (err) {
      controller.abort();
      await Promise.allSettled(workerPromises);
      throw err;
    }

    if (opts.signal?.aborted) {
      throw createAbortError('Conversion cancelled');
    }

    const totalEncodedBytes = chunkOutputBytes.reduce((sum, b) => sum + b, 0);
    opts.onProgress?.(0.77);
    opts.onTelemetry?.({
      fraction: 0.77,
      phase: 'muxing',
      encodedDurationSec: totalDurationSec,
      encodingSpeedX: null,
      outputBytes: totalEncodedBytes > 0 ? totalEncodedBytes : null,
      parallelWorkers: poolSize,
      totalChunks: chunks.length,
      completedChunks: chunks.length,
      activeWorkers: 1,
    });

    const chunkConcatPath = join(workDir, 'chunk-concat.txt');
    writeFileSync(chunkConcatPath, buildConcatList(chunkPaths), 'utf8');

    const concatArgs = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-progress',
      'pipe:1',
      '-nostats',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      chunkConcatPath,
      '-i',
      metaPath,
      '-vn',
      '-map',
      '0:a:0',
      '-map_metadata',
      '1',
      '-map_chapters',
      '1',
      '-c:a',
      'copy',
      ...(opts.omitFaststart ? [] : ['-movflags', '+faststart']),
      '-f',
      'mp4',
      tempOutPath,
    ];

    await runFfmpeg(concatArgs, {
      totalDurationSec,
      signal: opts.signal,
      onProgress: (sample) => {
        const mapped = 0.77 + sample.fraction * 0.03;
        opts.onProgress?.(mapped);
        opts.onTelemetry?.({
          fraction: mapped,
          phase: 'muxing',
          encodedDurationSec: totalDurationSec,
          encodingSpeedX: sample.speedX,
          outputBytes: sample.totalSizeBytes ?? (totalEncodedBytes > 0 ? totalEncodedBytes : null),
          parallelWorkers: poolSize,
          totalChunks: chunks.length,
          completedChunks: chunks.length,
          activeWorkers: 1,
        });
      },
    });

    // Free encoded chunk files immediately after concat muxing succeeds to avoid holding 2x /tmp during SMB copy.
    for (const chunkPath of chunkPaths) {
      rmSync(chunkPath, { force: true });
    }
    rmSync(chunkConcatPath, { force: true });
  } finally {
    opts.signal?.removeEventListener('abort', onParentAbort);
  }
}

function sanitizeOutputStem(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'audiobook';
}

function toPosixRelative(rootDir: string, absPath: string): string {
  const rel = relative(rootDir, absPath);
  return sep === '/' ? rel : rel.split(sep).join(posix.sep);
}

const DEFAULT_FFMPEG_CONVERT_TIMEOUT_MS = 4 * 60 * 60 * 1000; // 4 hours
const FFMPEG_KILL_ESCALATION_MS = 3_000;

export async function runFfmpeg(
  args: string[],
  options: {
    totalDurationSec?: number;
    signal?: AbortSignal;
    timeoutMs?: number;
    priority?: number;
    onFraction?: (fraction: number) => void;
    onProgress?: (sample: FfmpegProgressSample) => void;
  } = {}
): Promise<void> {
  if (options.signal?.aborted) {
    throw createAbortError('Conversion cancelled');
  }

  return mediaSubprocessLimiter.run(
    () =>
      new Promise<void>((resolvePromise, rejectPromise) => {
        if (options.signal?.aborted) {
          rejectPromise(createAbortError('Conversion cancelled'));
          return;
        }
        const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        let stdoutBuf = '';
        let lastEmitMs = 0;
        let settled = false;
        let aborted = false;
        let timedOut = false;
        let escalationTimer: ReturnType<typeof setTimeout> | null = null;
        let hardSettleTimer: ReturnType<typeof setTimeout> | null = null;
        const parser = createFfmpegProgressParser(options.totalDurationSec ?? 0);

        const cleanup = () => {
          options.signal?.removeEventListener('abort', onAbort);
          if (timeoutTimer) clearTimeout(timeoutTimer);
          if (escalationTimer) {
            clearTimeout(escalationTimer);
            escalationTimer = null;
          }
          if (hardSettleTimer) {
            clearTimeout(hardSettleTimer);
            hardSettleTimer = null;
          }
        };

        const settleResolve = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolvePromise();
        };

        const settleReject = (err: unknown) => {
          if (settled) return;
          settled = true;
          cleanup();
          rejectPromise(err);
        };

        const terminateChild = () => {
          try {
            child.kill('SIGTERM');
          } catch {
            // ignore
          }
          if (!escalationTimer) {
            escalationTimer = setTimeout(() => {
              try {
                child.kill('SIGKILL');
              } catch {
                // ignore
              }
            }, FFMPEG_KILL_ESCALATION_MS);
            escalationTimer.unref?.();
          }
          if (!hardSettleTimer) {
            hardSettleTimer = setTimeout(() => {
              settleReject(
                timedOut
                  ? new Error(`ffmpeg timed out after ${timeoutMs}ms`)
                  : createAbortError('Conversion cancelled')
              );
            }, FFMPEG_KILL_ESCALATION_MS + 2_000);
            hardSettleTimer.unref?.();
          }
        };

        const onAbort = () => {
          aborted = true;
          terminateChild();
        };

        const timeoutMs = options.timeoutMs ?? DEFAULT_FFMPEG_CONVERT_TIMEOUT_MS;
        const timeoutTimer =
          timeoutMs > 0
            ? setTimeout(() => {
                timedOut = true;
                terminateChild();
              }, timeoutMs)
            : null;
        timeoutTimer?.unref?.();

        options.signal?.addEventListener('abort', onAbort, { once: true });

        child.stdout?.on('data', (chunk: Buffer) => {
          stdoutBuf += chunk.toString('utf8');
          const lines = stdoutBuf.split('\n');
          stdoutBuf = lines.pop() ?? '';
          if (options.onProgress || (options.onFraction && options.totalDurationSec)) {
            for (const line of lines) {
              const sample = parser.pushLine(line);
              if (sample !== null) {
                const now = Date.now();
                if (sample.isEnd || now - lastEmitMs >= 150) {
                  lastEmitMs = now;
                  options.onProgress?.(sample);
                  options.onFraction?.(sample.fraction);
                }
              }
            }
          }
        });

        child.stderr?.on('data', (chunk: Buffer) => {
          if (stderr.length < 8192) {
            stderr += chunk.toString('utf8');
          }
        });

        child.on('error', (err) => {
          if (aborted) {
            settleReject(createAbortError('Conversion cancelled'));
          } else if (timedOut) {
            settleReject(new Error(`ffmpeg timed out after ${timeoutMs}ms`));
          } else {
            settleReject(err);
          }
        });

        child.on('close', (code) => {
          if (aborted || options.signal?.aborted) {
            settleReject(createAbortError('Conversion cancelled'));
            return;
          }
          if (timedOut) {
            settleReject(new Error(`ffmpeg timed out after ${timeoutMs}ms`));
            return;
          }
          if (code === 0) {
            settleResolve();
          } else {
            settleReject(
              new Error(`ffmpeg exited with code ${code}: ${stderr.trim().slice(-400)}`)
            );
          }
        });
      }),
    options.signal,
    options.priority ?? MEDIA_PRIORITY_BACKGROUND
  );
}

function resolveBookContext(db: AppDatabase, bookId: string, sourceVersionId?: string) {
  const book = db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book) {
    throw new Error(`Book not found: ${bookId}`);
  }
  if (book.trashedAt !== null) {
    throw new Error(`Cannot convert a book in the Recycle Bin: ${book.title}`);
  }
  if (book.missingAt !== null) {
    throw new Error(`Cannot convert a missing book: ${book.title}`);
  }
  const folder = book.folderId
    ? db.select().from(libraryFolders).where(eq(libraryFolders.id, book.folderId)).get()
    : null;
  if (!folder) {
    throw new Error(`Library folder not found for book: ${book.title}`);
  }

  ensurePrimaryVersionForBook(db, bookId);
  const sourceVersion = resolveBookVersion(db, bookId, { requestedVersionId: sourceVersionId });
  if (!sourceVersion) {
    throw new Error(`Book has no audio versions: ${book.title}`);
  }
  if (sourceVersionId && sourceVersion.id !== sourceVersionId) {
    throw new Error(`Source version not found or is in Recycle Bin: ${sourceVersionId}`);
  }

  const bookTracks = db
    .select()
    .from(tracks)
    .where(
      and(
        eq(tracks.bookId, bookId),
        eq(tracks.versionId, sourceVersion.id),
        isNull(tracks.missingAt)
      )
    )
    .orderBy(asc(tracks.trackIndex))
    .all();
  if (bookTracks.length === 0) {
    throw new Error(`Book version has no audio tracks: ${book.title}`);
  }

  const trackOrderById = new Map(bookTracks.map((t, idx) => [t.id, idx]));
  const trackIds = bookTracks.map((t) => t.id);
  const bookChapters = db
    .select()
    .from(chapters)
    .where(inArray(chapters.trackId, trackIds))
    .orderBy(asc(chapters.chapterIndex))
    .all()
    .sort((a, b) => {
      const trackDiff =
        (trackOrderById.get(a.trackId) ?? Number.MAX_SAFE_INTEGER) -
        (trackOrderById.get(b.trackId) ?? Number.MAX_SAFE_INTEGER);
      return trackDiff !== 0 ? trackDiff : a.chapterIndex - b.chapterIndex;
    });

  const resolvedTracks = bookTracks.map((t) => {
    const absPath = resolvePathInsideRoot(folder.fullPath, t.relativePath);
    if (!absPath || !existsSync(absPath)) {
      throw new Error(`Track file missing on disk: ${t.relativePath}`);
    }
    return { ...t, absPath };
  });

  return { book, folder, sourceVersion, tracks: resolvedTracks, chapters: bookChapters };
}

/**
 * Returns technical audio metadata about a book's original file(s) (codec, bitrate,
 * channels/layout, sample rate, file count, and total size) for display in the Convert modal.
 */
export async function getConvertSourceInfo(
  db: AppDatabase,
  bookId: string,
  signal?: AbortSignal,
  sourceVersionId?: string
): Promise<ConvertSourceInfo> {
  const { tracks: bookTracks, book } = resolveBookContext(db, bookId, sourceVersionId);
  const fileCount = bookTracks.length;
  const totalBytes = bookTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
  const totalDurationSec =
    book.durationSec > 0
      ? book.durationSec
      : bookTracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);

  const extSet = new Set<string>();
  const codecSet = new Set<string>();
  const bitratesKbps: number[] = [];

  for (const t of bookTracks) {
    const ext = extname(t.filename || t.relativePath).toLowerCase();
    if (ext) extSet.add(ext);
    if (t.codec) codecSet.add(t.codec.toLowerCase());
    if (typeof t.bitrate === 'number' && t.bitrate > 0) {
      bitratesKbps.push(Math.round(t.bitrate > 1000 ? t.bitrate / 1000 : t.bitrate));
    }
  }

  let channels: number | null = null;
  let channelLayout: string | null = null;
  let sampleRate: number | null = null;
  let probedBitrateKbps: number | null = null;

  const primaryTrack = bookTracks[0];
  if (primaryTrack) {
    try {
      const probed = await probeAudioFile(primaryTrack.absPath, signal);
      if (probed.codec) codecSet.add(probed.codec.toLowerCase());
      if (typeof probed.channels === 'number' && probed.channels > 0) {
        channels = probed.channels;
      }
      if (probed.channelLayout) {
        channelLayout = probed.channelLayout;
      }
      if (typeof probed.sampleRate === 'number' && probed.sampleRate > 0) {
        sampleRate = probed.sampleRate;
      }
      if (typeof probed.bitrate === 'number' && probed.bitrate > 0) {
        probedBitrateKbps = Math.round(
          probed.bitrate > 1000 ? probed.bitrate / 1000 : probed.bitrate
        );
        if (bitratesKbps.length === 0) {
          bitratesKbps.push(probedBitrateKbps);
        }
      }
    } catch {
      // Fall back to DB-only metadata if probing fails
    }
  }

  const minBitrateKbps = bitratesKbps.length > 0 ? Math.min(...bitratesKbps) : null;
  const maxBitrateKbps = bitratesKbps.length > 0 ? Math.max(...bitratesKbps) : null;
  const effectiveBitrateKbps =
    totalDurationSec > 0 && totalBytes > 0
      ? Math.round((totalBytes * 8) / totalDurationSec / 1000)
      : (probedBitrateKbps ?? minBitrateKbps);

  return {
    fileCount,
    totalBytes,
    totalDurationSec,
    extensions: [...extSet],
    codecs: [...codecSet],
    effectiveBitrateKbps,
    minBitrateKbps,
    maxBitrateKbps,
    channels,
    channelLayout,
    sampleRate,
  };
}

/**
 * Fast DB-only batch summary of convert source info for multiple books (no ffprobe).
 * Uses each book's primary non-trashed version when available.
 */
export function getBatchConvertSourceInfo(
  db: AppDatabase,
  bookIds: string[]
): Record<string, ConvertSourceInfo> {
  const uniqueIds = Array.from(
    new Set(bookIds.filter((id) => typeof id === 'string' && id.length > 0))
  );
  if (uniqueIds.length === 0) return {};

  const bookRows = db
    .select({ id: books.id, durationSec: books.durationSec })
    .from(books)
    .where(inArray(books.id, uniqueIds))
    .all();
  if (bookRows.length === 0) return {};

  const foundIds = bookRows.map((b) => b.id);
  const versionRows = db
    .select({
      id: bookVersions.id,
      bookId: bookVersions.bookId,
      isPrimary: bookVersions.isPrimary,
    })
    .from(bookVersions)
    .where(and(inArray(bookVersions.bookId, foundIds), isNull(bookVersions.trashedAt)))
    .all();

  const primaryVersionByBook = new Map<string, string>();
  for (const v of versionRows) {
    if (v.isPrimary || !primaryVersionByBook.has(v.bookId)) {
      primaryVersionByBook.set(v.bookId, v.id);
    }
  }

  const trackRows = db
    .select({
      bookId: tracks.bookId,
      versionId: tracks.versionId,
      filename: tracks.filename,
      relativePath: tracks.relativePath,
      sizeBytes: tracks.sizeBytes,
      durationSec: tracks.durationSec,
      codec: tracks.codec,
      bitrate: tracks.bitrate,
    })
    .from(tracks)
    .where(and(inArray(tracks.bookId, foundIds), isNull(tracks.missingAt)))
    .all();

  const tracksByBook = new Map<string, typeof trackRows>();
  for (const t of trackRows) {
    const primaryVersionId = primaryVersionByBook.get(t.bookId);
    if (primaryVersionId && t.versionId !== null && t.versionId !== primaryVersionId) continue;
    const list = tracksByBook.get(t.bookId);
    if (list) list.push(t);
    else tracksByBook.set(t.bookId, [t]);
  }

  const result: Record<string, ConvertSourceInfo> = {};
  for (const book of bookRows) {
    const bookTracks = tracksByBook.get(book.id) ?? [];
    const fileCount = bookTracks.length;
    const totalBytes = bookTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
    const totalDurationSec =
      book.durationSec > 0
        ? book.durationSec
        : bookTracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);

    const extSet = new Set<string>();
    const codecSet = new Set<string>();
    const bitratesKbps: number[] = [];

    for (const t of bookTracks) {
      const ext = extname(t.filename || t.relativePath).toLowerCase();
      if (ext) extSet.add(ext);
      if (t.codec) codecSet.add(t.codec.toLowerCase());
      if (typeof t.bitrate === 'number' && t.bitrate > 0) {
        bitratesKbps.push(Math.round(t.bitrate > 1000 ? t.bitrate / 1000 : t.bitrate));
      }
    }

    const minBitrateKbps = bitratesKbps.length > 0 ? Math.min(...bitratesKbps) : null;
    const maxBitrateKbps = bitratesKbps.length > 0 ? Math.max(...bitratesKbps) : null;
    const effectiveBitrateKbps =
      totalDurationSec > 0 && totalBytes > 0
        ? Math.round((totalBytes * 8) / totalDurationSec / 1000)
        : minBitrateKbps;

    result[book.id] = {
      fileCount,
      totalBytes,
      totalDurationSec,
      extensions: [...extSet],
      codecs: [...codecSet],
      effectiveBitrateKbps,
      minBitrateKbps,
      maxBitrateKbps,
      channels: null,
      channelLayout: null,
      sampleRate: null,
    };
  }

  return result;
}

/**
 * Encodes a 30-second preview clip from the book using the requested format/bitrate
 * so the user can A/B compare Original vs. Converted quality before running a full job.
 */
const previewFfmpegLimiter = createConcurrencyLimiter(2);

export async function generateConvertPreview(
  db: AppDatabase,
  bookId: string,
  opts: {
    format: ConvertTargetFormat;
    bitrate: ConvertBitratePreset;
    mono?: boolean;
    sourceVersionId?: string;
    signal?: AbortSignal;
  }
): Promise<ConvertPreviewResult> {
  const { tracks: bookTracks, book } = resolveBookContext(db, bookId, opts.sourceVersionId);
  const totalDurationSec =
    book.durationSec > 0
      ? book.durationSec
      : bookTracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);
  const originalTotalBytes = bookTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);

  // Pick a representative 30s window (~2 min in to skip intro silence, or 1/3 in for short books)
  const desiredStart = totalDurationSec > 150 ? 120 : Math.floor(Math.max(0, totalDurationSec / 3));
  let cumulative = 0;
  let targetTrack = bookTracks[0]!;
  let localOffsetSec = 0;
  for (const t of bookTracks) {
    const dur = Math.max(0, t.durationSec || 0);
    if (desiredStart < cumulative + dur || t === bookTracks[bookTracks.length - 1]) {
      targetTrack = t;
      localOffsetSec = Math.max(0, Math.min(desiredStart - cumulative, Math.max(0, dur - 5)));
      break;
    }
    cumulative += dur;
  }

  const startOffsetSec = Math.round(cumulative + localOffsetSec);
  const availableDur = Math.max(1, (targetTrack.durationSec || 30) - localOffsetSec);
  const previewDurationSec = Math.min(30, availableDur);

  const workDir = join(tmpdir(), `audiobook-preview-${generateId()}`);
  mkdirSync(workDir, { recursive: true });
  const outExt = '.m4b';
  const outPath = join(workDir, `preview${outExt}`);

  try {
    const allowCopy =
      opts.format === 'm4b'
        ? canStreamCopyToM4b([targetTrack])
        : !opts.mono && canStreamCopyToOpusM4b([targetTrack]);
    const codecArgs = buildAudioCodecArgs({
      format: opts.format,
      bitrate: opts.bitrate,
      mono: opts.mono,
      allowStreamCopy: allowCopy,
    });

    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(localOffsetSec),
      '-t',
      String(previewDurationSec),
      '-i',
      targetTrack.absPath,
      '-vn',
      '-map',
      '0:a:0',
      ...codecArgs,
      outPath,
    ];

    await previewFfmpegLimiter.run(
      () =>
        runFfmpeg(args, {
          signal: opts.signal,
          priority: MEDIA_PRIORITY_INTERACTIVE,
        }),
      opts.signal
    );
    const audioBuffer = Buffer.from(await Bun.file(outPath).arrayBuffer());
    const previewBytes = audioBuffer.byteLength;
    const isStreamCopy = opts.bitrate === 'auto' && allowCopy;
    const estimatedTotalBytes = isStreamCopy
      ? originalTotalBytes
      : previewDurationSec > 0 && totalDurationSec > 0
        ? Math.round((previewBytes / previewDurationSec) * totalDurationSec)
        : previewBytes;

    return {
      audioBuffer,
      mimeType: 'audio/mp4',
      format: opts.format,
      bitrate: opts.bitrate,
      mono: Boolean(opts.mono && opts.format === 'opus'),
      startOffsetSec,
      trackId: targetTrack.id,
      trackOffsetSec: Math.round(localOffsetSec),
      previewDurationSec,
      previewBytes,
      originalTotalBytes,
      estimatedTotalBytes,
      estimatedSavingsBytes: Math.max(0, originalTotalBytes - estimatedTotalBytes),
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * Merges and/or converts a book's audio tracks into a single `.m4b` or `.opus` file,
 * preserves/generates chapters, moves original tracks safely to the Recycle Bin,
 * and updates the database while keeping user progress and bookmarks intact.
 */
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
      writeFileSync(concatPath, buildConcatList(bookTracks.map((t) => t.absPath)), 'utf8');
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
          ? ['-f', 'concat', '-safe', '0', '-i', concatPath]
          : ['-i', bookTracks[0]!.absPath]),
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
