import { rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { FFMPEG_FILE_PROTOCOL_ARGS } from '../../lib/ffmpeg-safety';
import { createAbortError } from '../../lib/ffprobe';
import { FFMPEG_SINGLE_THREAD_ARGS } from '../../lib/spawn-utils';
import { buildConcatList, runFfmpeg } from './ffmpeg';
import type { OpusEncodeChunk, ParallelOpusProgressUpdate } from './types';

const MIN_PARALLEL_OPUS_DURATION_SEC = 600;
const MIN_OPUS_CHUNK_DURATION_SEC = 300;
const MAX_AUTO_OPUS_WORKERS = 16;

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
    writeFileSync(chunkConcatPath, buildConcatList(chunkPaths, [workDir]), 'utf8');

    const concatArgs = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-progress',
      'pipe:1',
      '-nostats',
      ...FFMPEG_FILE_PROTOCOL_ARGS,
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      chunkConcatPath,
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
