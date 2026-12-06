import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { createConcurrencyLimiter } from './concurrency';
import type { CoverThumbResult } from './cover-thumbs';

export type SeriesCollageVariant = 'thumb' | 'small';

export interface SeriesCollageSource {
  bookId: string;
  sourceAbsPath: string;
  versionToken: string;
}

const COLLAGE_THUMB_DIMENSION = 500;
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
  hash.update(`v1:${variant}:`);
  for (const s of sources) {
    hash.update(`${s.bookId}:${s.versionToken}|`);
  }
  return hash.digest('hex').slice(0, 32);
}

function findCachedCollage(collagesDir: string, cacheKey: string): CoverThumbResult | null {
  const candidates: Array<{ ext: string; mimeType: string }> = [
    { ext: '.webp', mimeType: 'image/webp' },
    { ext: '.jpg', mimeType: 'image/jpeg' },
  ];

  for (const candidate of candidates) {
    const candidatePath = join(collagesDir, `${cacheKey}${candidate.ext}`);
    try {
      const st = statSync(candidatePath);
      if (st.isFile() && st.size > 0) {
        return { path: candidatePath, mimeType: candidate.mimeType };
      }
    } catch {
      // file does not exist or unreadable
    }
  }

  return null;
}

function buildCollageFilterComplex(count: number, size: number): string {
  const gap = size >= 300 ? 2 : 1;
  const half = Math.floor((size - gap) / 2);
  const rightX = half + gap;
  const bottomY = half + gap;
  const rightW = size - rightX;
  const bottomH = size - bottomY;

  const tile = (idx: number, w: number, h: number) =>
    `[${idx}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1[t${idx}]`;

  if (count === 2) {
    return [
      `color=c=0x0c0a09:s=${size}x${size}[bg]`,
      tile(0, half, size),
      tile(1, rightW, size),
      `[bg][t0]overlay=0:0[o0]`,
      `[o0][t1]overlay=${rightX}:0[out]`,
    ].join(';');
  }

  if (count === 3) {
    return [
      `color=c=0x0c0a09:s=${size}x${size}[bg]`,
      tile(0, half, size),
      tile(1, rightW, half),
      tile(2, rightW, bottomH),
      `[bg][t0]overlay=0:0[o0]`,
      `[o0][t1]overlay=${rightX}:0[o1]`,
      `[o1][t2]overlay=${rightX}:${bottomY}[out]`,
    ].join(';');
  }

  // count === 4
  return [
    `color=c=0x0c0a09:s=${size}x${size}[bg]`,
    tile(0, half, half),
    tile(1, rightW, half),
    tile(2, half, bottomH),
    tile(3, rightW, bottomH),
    `[bg][t0]overlay=0:0[o0]`,
    `[o0][t1]overlay=${rightX}:0[o1]`,
    `[o1][t2]overlay=0:${bottomY}[o2]`,
    `[o2][t3]overlay=${rightX}:${bottomY}[out]`,
  ].join(';');
}

async function runFfmpegCollage(
  sourcePaths: string[],
  tempOutPath: string,
  format: 'webp' | 'jpeg',
  dimension: number
): Promise<boolean> {
  const inputArgs: string[] = [];
  for (const p of sourcePaths) {
    inputArgs.push('-i', p);
  }

  const filterComplex = buildCollageFilterComplex(sourcePaths.length, dimension);
  const codecArgs =
    format === 'webp'
      ? ['-c:v', 'libwebp', '-quality', '82', '-compression_level', '2']
      : ['-c:v', 'mjpeg', '-q:v', '4'];

  const proc = Bun.spawn(
    [
      'ffmpeg',
      '-y',
      '-v',
      'error',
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

  const timeout = setTimeout(() => {
    try {
      proc.kill();
    } catch {
      // ignore if already exited
    }
  }, 30_000);

  const exitCode = await proc.exited.finally(() => clearTimeout(timeout));
  if (exitCode !== 0) return false;

  try {
    const st = statSync(tempOutPath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

async function generateCollage(
  collagesDir: string,
  cacheKey: string,
  sources: SeriesCollageSource[],
  variant: SeriesCollageVariant
): Promise<CoverThumbResult | null> {
  mkdirSync(collagesDir, { recursive: true });
  const dimension = variant === 'small' ? COLLAGE_SMALL_DIMENSION : COLLAGE_THUMB_DIMENSION;
  const uniqueSuffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const sourcePaths = sources.map((s) => s.sourceAbsPath);

  const attempts: Array<{ format: 'webp' | 'jpeg'; ext: '.webp' | '.jpg'; mimeType: string }> = [
    { format: 'webp', ext: '.webp', mimeType: 'image/webp' },
    { format: 'jpeg', ext: '.jpg', mimeType: 'image/jpeg' },
  ];

  for (const attempt of attempts) {
    const tempPath = join(collagesDir, `.${cacheKey}-${uniqueSuffix}.tmp${attempt.ext}`);
    const finalPath = join(collagesDir, `${cacheKey}${attempt.ext}`);
    const ok = await runFfmpegCollage(sourcePaths, tempPath, attempt.format, dimension);
    if (!ok) {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // ignore
      }
      continue;
    }

    try {
      renameSync(tempPath, finalPath);
      return { path: finalPath, mimeType: attempt.mimeType };
    } catch {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // ignore
      }
    }
  }

  return null;
}

/**
 * Returns a cached composite series collage thumbnail (2-4 covers), generating it via FFmpeg if needed.
 */
export async function getOrCreateSeriesCollageThumbnail(
  coversDir: string,
  sources: SeriesCollageSource[],
  variant: SeriesCollageVariant = 'thumb'
): Promise<CoverThumbResult | null> {
  if (sources.length < 2 || sources.length > 4) return null;

  const collagesDir = getSeriesCollageThumbsDir(coversDir);
  const cacheKey = computeSeriesCollageCacheKey(sources, variant);

  const cached = findCachedCollage(collagesDir, cacheKey);
  if (cached) return cached;

  const existing = inFlightCollages.get(cacheKey);
  if (existing) return existing;

  const pending = collageEncodeLimiter
    .run(async () => {
      const rechecked = findCachedCollage(collagesDir, cacheKey);
      if (rechecked) return rechecked;
      return generateCollage(collagesDir, cacheKey, sources, variant);
    })
    .finally(() => {
      inFlightCollages.delete(cacheKey);
    });

  inFlightCollages.set(cacheKey, pending);
  return pending;
}
