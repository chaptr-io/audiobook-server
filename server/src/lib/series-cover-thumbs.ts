import { createHash } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { createConcurrencyLimiter } from './concurrency';
import { FFMPEG_FILE_PROTOCOL_ARGS } from './ffmpeg-safety';
import { MEDIA_PRIORITY_INTERACTIVE, mediaSubprocessLimiter } from './media-concurrency';
import type { CoverThumbResult } from './cover-thumbs';
import { FFMPEG_SINGLE_THREAD_ARGS, killSubprocessWithEscalation } from './spawn-utils';

export type SeriesCollageVariant = 'thumb' | 'medium' | 'small';

export interface SeriesCollageSource {
  bookId: string;
  sourceAbsPath: string;
  versionToken: string;
}

const COLLAGE_THUMB_DIMENSION = 500;
const COLLAGE_MEDIUM_DIMENSION = 256;
const COLLAGE_SMALL_DIMENSION = 160;
const MAX_CONCURRENT_COLLAGE_ENCODES = Math.min(6, Math.max(2, availableParallelism()));

const inFlightCollages = new Map<string, Promise<CoverThumbResult | null>>();
const collageEncodeLimiter = createConcurrencyLimiter(MAX_CONCURRENT_COLLAGE_ENCODES);

export function getSeriesCollageThumbsDir(coversDir: string): string {
  return join(coversDir, 'thumbs', 'collages');
}

export function computeSeriesCollageCacheKey(
  sources: SeriesCollageSource[],
  variant: SeriesCollageVariant
): string {
  const hash = createHash('sha256');
  hash.update(`v3:${variant}:`);
  for (const s of sources) {
    hash.update(`${s.bookId}:${s.versionToken}|`);
  }
  return hash.digest('hex').slice(0, 32);
}

async function findCachedCollage(
  collagesDir: string,
  cacheKey: string
): Promise<CoverThumbResult | null> {
  const candidates: Array<{ ext: string; mimeType: string }> = [
    { ext: '.webp', mimeType: 'image/webp' },
    { ext: '.jpg', mimeType: 'image/jpeg' },
  ];

  for (const candidate of candidates) {
    const candidatePath = join(collagesDir, `${cacheKey}${candidate.ext}`);
    try {
      const st = await stat(candidatePath);
      if (st.isFile() && st.size > 0) {
        return { path: candidatePath, mimeType: candidate.mimeType };
      }
    } catch {
      // file does not exist or unreadable
    }
  }

  return null;
}

export function buildCollageFilterComplex(count: number, size: number): string {
  const gap = size >= 300 ? 2 : 1;
  const half = Math.floor((size - gap) / 2);
  const rightX = half + gap;
  const bottomY = half + gap;
  const rightW = size - rightX;
  const bottomH = size - bottomY;

  const tile = (idx: number, w: number, h: number) =>
    `[${idx}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,setpts=0,format=rgb24[t${idx}]`;

  if (count === 2) {
    return [
      tile(0, half, size),
      tile(1, rightW, size),
      `[t0][t1]xstack=inputs=2:layout=0_0|${rightX}_0:fill=0x0c0a09[out]`,
    ].join(';');
  }

  if (count === 3) {
    return [
      tile(0, half, size),
      tile(1, rightW, half),
      tile(2, rightW, bottomH),
      `[t0][t1][t2]xstack=inputs=3:layout=0_0|${rightX}_0|${rightX}_${bottomY}:fill=0x0c0a09[out]`,
    ].join(';');
  }

  // count === 4
  return [
    tile(0, half, half),
    tile(1, rightW, half),
    tile(2, half, bottomH),
    tile(3, rightW, bottomH),
    `[t0][t1][t2][t3]xstack=inputs=4:layout=0_0|${rightX}_0|0_${bottomY}|${rightX}_${bottomY}:fill=0x0c0a09[out]`,
  ].join(';');
}

async function runFfmpegCollage(
  sourcePaths: string[],
  tempOutPath: string,
  format: 'webp' | 'jpeg',
  dimension: number,
  signal?: AbortSignal
): Promise<boolean> {
  if (signal?.aborted) return false;
  const inputArgs: string[] = [];
  for (const p of sourcePaths) {
    inputArgs.push(...FFMPEG_FILE_PROTOCOL_ARGS, '-i', p);
  }

  const filterComplex = buildCollageFilterComplex(sourcePaths.length, dimension);
  const codecArgs =
    format === 'webp'
      ? ['-c:v', 'libwebp', '-quality', '75', '-compression_level', '4']
      : ['-c:v', 'mjpeg', '-q:v', '4'];

  const proc = Bun.spawn(
    [
      'ffmpeg',
      '-nostdin',
      '-y',
      '-v',
      'error',
      ...FFMPEG_SINGLE_THREAD_ARGS,
      ...inputArgs,
      '-filter_complex',
      filterComplex,
      '-map',
      '[out]',
      '-an',
      '-frames:v',
      '1',
      ...codecArgs,
      tempOutPath,
    ],
    {
      stdout: 'ignore',
      stderr: 'ignore',
    }
  );

  let clearKillEscalation: () => void = () => {};
  let terminated = false;
  const terminate = () => {
    if (!terminated) {
      terminated = true;
      clearKillEscalation = killSubprocessWithEscalation(proc);
    }
  };
  const onAbort = () => terminate();
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) terminate();

  const timeout = setTimeout(terminate, 30_000);
  timeout.unref?.();

  let exitCode: number;
  try {
    exitCode = await proc.exited;
  } finally {
    clearTimeout(timeout);
    clearKillEscalation();
    signal?.removeEventListener('abort', onAbort);
  }
  if (signal?.aborted || exitCode !== 0) return false;

  try {
    const st = await stat(tempOutPath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

async function generateCollage(
  collagesDir: string,
  cacheKey: string,
  sources: SeriesCollageSource[],
  variant: SeriesCollageVariant,
  signal?: AbortSignal
): Promise<CoverThumbResult | null> {
  if (signal?.aborted) return null;
  await mkdir(collagesDir, { recursive: true });
  const dimension =
    variant === 'small'
      ? COLLAGE_SMALL_DIMENSION
      : variant === 'medium'
        ? COLLAGE_MEDIUM_DIMENSION
        : COLLAGE_THUMB_DIMENSION;
  const uniqueSuffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const sourcePaths = sources.map((s) => s.sourceAbsPath);

  const attempts: Array<{ format: 'webp' | 'jpeg'; ext: '.webp' | '.jpg'; mimeType: string }> = [
    { format: 'webp', ext: '.webp', mimeType: 'image/webp' },
    { format: 'jpeg', ext: '.jpg', mimeType: 'image/jpeg' },
  ];

  for (const attempt of attempts) {
    if (signal?.aborted) return null;
    const tempPath = join(collagesDir, `.${cacheKey}-${uniqueSuffix}.tmp${attempt.ext}`);
    const finalPath = join(collagesDir, `${cacheKey}${attempt.ext}`);
    const ok = await mediaSubprocessLimiter.run(
      () => runFfmpegCollage(sourcePaths, tempPath, attempt.format, dimension, signal),
      signal,
      MEDIA_PRIORITY_INTERACTIVE
    );
    if (!ok) {
      await rm(tempPath, { force: true }).catch(() => {});
      continue;
    }

    try {
      await rename(tempPath, finalPath);
      return { path: finalPath, mimeType: attempt.mimeType };
    } catch {
      await rm(tempPath, { force: true }).catch(() => {});
    }
  }

  return null;
}

/**
 * Removes stale or excess series collage thumbnails from disk.
 */
export async function pruneStaleSeriesCollageThumbnails(
  coversDir: string,
  options?: { maxAgeMs?: number; maxFiles?: number }
): Promise<number> {
  const collagesDir = getSeriesCollageThumbsDir(coversDir);
  const maxAgeMs = options?.maxAgeMs ?? 30 * 24 * 60 * 60 * 1000;
  const maxFiles = options?.maxFiles ?? 1000;
  let names: string[];
  try {
    names = await readdir(collagesDir);
  } catch {
    return 0;
  }

  const now = Date.now();
  const retained: Array<{ path: string; lastTouchedMs: number }> = [];
  let removed = 0;

  for (const name of names) {
    if (!name.endsWith('.webp') && !name.endsWith('.jpg') && !name.includes('.tmp.')) continue;
    const fullPath = join(collagesDir, name);
    try {
      const st = await stat(fullPath);
      if (!st.isFile()) continue;
      const lastTouchedMs = Math.max(st.mtimeMs, st.atimeMs || 0);
      if (now - lastTouchedMs > maxAgeMs) {
        await rm(fullPath, { force: true }).catch(() => {});
        removed++;
      } else {
        retained.push({ path: fullPath, lastTouchedMs });
      }
    } catch {
      // ignore missing/unreadable files
    }
  }

  if (retained.length > maxFiles) {
    retained.sort((a, b) => a.lastTouchedMs - b.lastTouchedMs);
    const excess = retained.length - maxFiles;
    for (let i = 0; i < excess; i++) {
      const target = retained[i];
      if (!target) continue;
      await rm(target.path, { force: true }).catch(() => {});
      removed++;
    }
  }

  return removed;
}

/**
 * Returns a cached composite series collage thumbnail (2-4 covers), generating it via FFmpeg if needed.
 */
export async function getOrCreateSeriesCollageThumbnail(
  coversDir: string,
  sources: SeriesCollageSource[],
  variant: SeriesCollageVariant = 'thumb',
  signal?: AbortSignal
): Promise<CoverThumbResult | null> {
  if (signal?.aborted || sources.length < 2 || sources.length > 4) return null;

  const collagesDir = getSeriesCollageThumbsDir(coversDir);
  const cacheKey = computeSeriesCollageCacheKey(sources, variant);

  const cached = await findCachedCollage(collagesDir, cacheKey);
  if (cached) return cached;

  const existing = inFlightCollages.get(cacheKey);
  if (existing) return existing;

  const pending = collageEncodeLimiter
    .run(async () => {
      const rechecked = await findCachedCollage(collagesDir, cacheKey);
      if (rechecked) return rechecked;
      return generateCollage(collagesDir, cacheKey, sources, variant, signal);
    })
    .finally(() => {
      inFlightCollages.delete(cacheKey);
    });

  inFlightCollages.set(cacheKey, pending);
  return pending;
}
