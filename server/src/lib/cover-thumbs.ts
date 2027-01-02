import { existsSync, mkdirSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { createConcurrencyLimiter } from './concurrency';
import { FFMPEG_FILE_PROTOCOL_ARGS } from './ffmpeg-safety';
import { MEDIA_PRIORITY_INTERACTIVE, mediaSubprocessLimiter } from './media-concurrency';
import { inspectImageFileAsync } from './image-info';
import { resolveCoverPath } from './path-safety';
import { FFMPEG_SINGLE_THREAD_ARGS, killSubprocessWithEscalation } from './spawn-utils';

export const COVER_THUMB_MAX_DIMENSION = 500;
export const COVER_SMALL_MAX_DIMENSION = 250;
export type CoverThumbVariant = 'thumb' | 'small';
const COVER_THUMB_PASSTHROUGH_MAX_BYTES = 60 * 1024; // 60 KB
const COVER_SMALL_PASSTHROUGH_MAX_BYTES = 24 * 1024; // 24 KB
const MAX_CONCURRENT_THUMB_ENCODES = Math.min(8, Math.max(4, availableParallelism()));

function getThumbBaseName(bookId: string, variant: CoverThumbVariant): string {
  return variant === 'small' ? `${bookId}-sm` : bookId;
}

function getVariantMaxDimension(variant: CoverThumbVariant): number {
  return variant === 'small' ? COVER_SMALL_MAX_DIMENSION : COVER_THUMB_MAX_DIMENSION;
}

function getVariantPassthroughMaxBytes(variant: CoverThumbVariant): number {
  return variant === 'small'
    ? COVER_SMALL_PASSTHROUGH_MAX_BYTES
    : COVER_THUMB_PASSTHROUGH_MAX_BYTES;
}

export interface CoverThumbResult {
  path: string;
  mimeType: string;
}

const inFlightThumbs = new Map<string, Promise<CoverThumbResult | null>>();
const thumbEncodeLimiter = createConcurrencyLimiter(MAX_CONCURRENT_THUMB_ENCODES);
const PASSTHROUGH_CACHE_MAX = 2000;
const passthroughCache = new Map<string, string | null>();

function getCachedPassthroughMime(key: string): string | null | undefined {
  return passthroughCache.get(key);
}

function setCachedPassthroughMime(key: string, mimeType: string | null): void {
  if (passthroughCache.size >= PASSTHROUGH_CACHE_MAX) {
    const oldest = passthroughCache.keys().next().value;
    if (oldest !== undefined) passthroughCache.delete(oldest);
  }
  passthroughCache.set(key, mimeType);
}

export function getCoverThumbsDir(coversDir: string): string {
  return join(coversDir, 'thumbs');
}

/**
 * Deletes any cached thumbnail files for a book so they regenerate on next request.
 */
export function invalidateCoverThumbnail(coversDir: string, bookId: string): void {
  const thumbsDir = getCoverThumbsDir(coversDir);
  for (const variant of ['thumb', 'small'] as const) {
    const baseName = getThumbBaseName(bookId, variant);
    for (const ext of ['.webp', '.jpg'] as const) {
      try {
        rmSync(join(thumbsDir, `${baseName}${ext}`), { force: true });
      } catch {
        // ignore cleanup failure
      }
    }
  }
}

async function findFreshCachedThumbAsync(
  thumbsDir: string,
  bookId: string,
  sourceMtimeMs: number,
  variant: CoverThumbVariant = 'thumb'
): Promise<CoverThumbResult | null> {
  const baseName = getThumbBaseName(bookId, variant);
  const candidates: Array<{ ext: string; mimeType: string }> = [
    { ext: '.webp', mimeType: 'image/webp' },
    { ext: '.jpg', mimeType: 'image/jpeg' },
  ];

  for (const candidate of candidates) {
    const candidatePath = join(thumbsDir, `${baseName}${candidate.ext}`);
    try {
      const st = await stat(candidatePath);
      if (st.isFile() && st.size > 0 && st.mtimeMs >= sourceMtimeMs) {
        return { path: candidatePath, mimeType: candidate.mimeType };
      }
    } catch {
      // file does not exist or unreadable
    }
  }

  return null;
}

function findFreshCachedThumb(
  thumbsDir: string,
  bookId: string,
  sourceMtimeMs: number,
  variant: CoverThumbVariant = 'thumb'
): CoverThumbResult | null {
  const baseName = getThumbBaseName(bookId, variant);
  const candidates: Array<{ ext: string; mimeType: string }> = [
    { ext: '.webp', mimeType: 'image/webp' },
    { ext: '.jpg', mimeType: 'image/jpeg' },
  ];

  for (const candidate of candidates) {
    const candidatePath = join(thumbsDir, `${baseName}${candidate.ext}`);
    try {
      const st = statSync(candidatePath);
      if (st.isFile() && st.size > 0 && st.mtimeMs >= sourceMtimeMs) {
        return { path: candidatePath, mimeType: candidate.mimeType };
      }
    } catch {
      // file does not exist or unreadable
    }
  }

  return null;
}

async function runFfmpegThumb(
  sourceAbsPath: string,
  tempOutPath: string,
  format: 'webp' | 'jpeg',
  maxDimension: number,
  signal?: AbortSignal
): Promise<boolean> {
  if (signal?.aborted) return false;
  const scaleFilter = `scale='min(${maxDimension},iw)':'min(${maxDimension},ih)':force_original_aspect_ratio=decrease`;
  const codecArgs =
    format === 'webp'
      ? ['-c:v', 'libwebp', '-quality', '82', '-compression_level', '2']
      : ['-c:v', 'mjpeg', '-q:v', '4'];

  const proc = Bun.spawn(
    [
      'ffmpeg',
      '-nostdin',
      '-y',
      '-v',
      'error',
      ...FFMPEG_SINGLE_THREAD_ARGS,
      ...FFMPEG_FILE_PROTOCOL_ARGS,
      '-i',
      sourceAbsPath,
      '-map',
      '0:v:0',
      '-an',
      '-frames:v',
      '1',
      '-vf',
      scaleFilter,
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
    const st = statSync(tempOutPath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

async function generateThumbnail(
  thumbsDir: string,
  bookId: string,
  sourceAbsPath: string,
  sourceMtimeMs: number,
  variant: CoverThumbVariant = 'thumb',
  signal?: AbortSignal
): Promise<CoverThumbResult | null> {
  if (signal?.aborted) return null;
  mkdirSync(thumbsDir, { recursive: true });
  const baseName = getThumbBaseName(bookId, variant);
  const maxDimension = getVariantMaxDimension(variant);
  const uniqueSuffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const attempts: Array<{ format: 'webp' | 'jpeg'; ext: '.webp' | '.jpg'; mimeType: string }> = [
    { format: 'webp', ext: '.webp', mimeType: 'image/webp' },
    { format: 'jpeg', ext: '.jpg', mimeType: 'image/jpeg' },
  ];

  for (const attempt of attempts) {
    if (signal?.aborted) return null;
    const tempPath = join(thumbsDir, `.${baseName}.${uniqueSuffix}${attempt.ext}`);
    const finalPath = join(thumbsDir, `${baseName}${attempt.ext}`);
    const otherExt = attempt.ext === '.webp' ? '.jpg' : '.webp';
    const otherFinalPath = join(thumbsDir, `${baseName}${otherExt}`);

    try {
      const ok = await mediaSubprocessLimiter.run(
        () => runFfmpegThumb(sourceAbsPath, tempPath, attempt.format, maxDimension, signal),
        signal,
        MEDIA_PRIORITY_INTERACTIVE
      );
      if (!ok) continue;

      // Ensure thumb mtime is never older than source mtime (e.g. if source has a future mtime)
      try {
        const tempStat = statSync(tempPath);
        if (tempStat.mtimeMs < sourceMtimeMs) {
          const targetDate = new Date(Math.ceil(sourceMtimeMs));
          utimesSync(tempPath, targetDate, targetDate);
        }
      } catch {
        // non-fatal
      }

      renameSync(tempPath, finalPath);
      try {
        if (existsSync(otherFinalPath)) rmSync(otherFinalPath, { force: true });
      } catch {
        // ignore stale alternate format removal failure
      }

      return { path: finalPath, mimeType: attempt.mimeType };
    } catch {
      // try next format
    } finally {
      try {
        if (existsSync(tempPath)) rmSync(tempPath, { force: true });
      } catch {
        // ignore temp cleanup failure
      }
    }
  }

  return null;
}

/**
 * Returns a cached <= 500x500 WebP thumbnail for a book cover, generating it lazily on first
 * request (or whenever the source cover is newer). Uses single-flight deduplication so concurrent
 * requests for the same book share one ffmpeg invocation.
 */
export async function getOrCreateCoverThumbnail(
  coversDir: string,
  bookId: string,
  sourceAbsPath: string,
  variant: CoverThumbVariant = 'thumb',
  signal?: AbortSignal
): Promise<CoverThumbResult | null> {
  let sourceStat: Awaited<ReturnType<typeof stat>>;
  try {
    sourceStat = await stat(sourceAbsPath);
    if (!sourceStat.isFile() || sourceStat.size === 0) return null;
  } catch {
    return null;
  }

  const thumbsDir = getCoverThumbsDir(coversDir);
  const maxDimension = getVariantMaxDimension(variant);
  const passthroughMaxBytes = getVariantPassthroughMaxBytes(variant);

  // 1. Check fresh cached thumbnail on disk
  const cached = await findFreshCachedThumbAsync(thumbsDir, bookId, sourceStat.mtimeMs, variant);
  if (cached) return cached;

  // 2. Fast-path: already small web-safe cover does not need re-encoding
  if (sourceStat.size <= passthroughMaxBytes) {
    const cacheKey = `${variant}:${sourceAbsPath}:${Math.trunc(sourceStat.mtimeMs)}:${sourceStat.size}`;
    const cachedMime = getCachedPassthroughMime(cacheKey);
    if (cachedMime !== undefined) {
      if (cachedMime !== null) {
        return { path: sourceAbsPath, mimeType: cachedMime };
      }
    } else {
      const meta = await inspectImageFileAsync(sourceAbsPath);
      const isWebSafe =
        meta?.mimeType === 'image/webp' ||
        meta?.mimeType === 'image/jpeg' ||
        meta?.mimeType === 'image/png';
      if (
        meta &&
        isWebSafe &&
        meta.mimeType &&
        meta.width !== null &&
        meta.height !== null &&
        meta.width <= maxDimension &&
        meta.height <= maxDimension
      ) {
        setCachedPassthroughMime(cacheKey, meta.mimeType);
        return { path: sourceAbsPath, mimeType: meta.mimeType };
      }
      setCachedPassthroughMime(cacheKey, null);
    }
  }

  // 3. Single-flight generation with bounded concurrent ffmpeg encodes
  const key = `${resolve(coversDir)}:${bookId}:${variant}`;
  const existing = inFlightThumbs.get(key);
  if (existing) {
    return existing;
  }

  const promise = thumbEncodeLimiter
    .run(() =>
      generateThumbnail(thumbsDir, bookId, sourceAbsPath, sourceStat.mtimeMs, variant, signal)
    )
    .finally(() => {
      inFlightThumbs.delete(key);
    });
  inFlightThumbs.set(key, promise);
  return promise;
}

export interface WarmCoverThumbEntry {
  bookId: string;
  coverPath: string;
}

export interface WarmCoverThumbsOptions {
  concurrency?: number;
  signal?: AbortSignal;
}

export interface WarmCoverThumbsResult {
  checked: number;
  generated: number;
  skipped: number;
}

/**
 * Pre-generates missing or stale cover thumbnails in the background using bounded
 * concurrency so foreground requests stay responsive. Shares single-flight deduplication
 * with on-demand cover requests.
 */
export async function warmCoverThumbnails(
  coversDir: string,
  entries: WarmCoverThumbEntry[],
  options: WarmCoverThumbsOptions = {}
): Promise<WarmCoverThumbsResult> {
  const concurrency = Math.max(1, Math.min(4, options.concurrency ?? 2));
  const signal = options.signal;
  const thumbsDir = getCoverThumbsDir(coversDir);

  let checked = 0;
  let generated = 0;
  let skipped = 0;

  let index = 0;
  const worker = async () => {
    while (index < entries.length) {
      if (signal?.aborted) return;
      const entry = entries[index++]!;
      checked++;

      const sourceAbsPath = resolveCoverPath(coversDir, entry.coverPath);
      if (!sourceAbsPath) {
        skipped++;
        continue;
      }
      let sourceStat: ReturnType<typeof statSync>;
      try {
        sourceStat = statSync(sourceAbsPath);
        if (!sourceStat.isFile() || sourceStat.size === 0) {
          skipped++;
          continue;
        }
      } catch {
        skipped++;
        continue;
      }

      if (findFreshCachedThumb(thumbsDir, entry.bookId, sourceStat.mtimeMs)) {
        skipped++;
        continue;
      }

      if (signal?.aborted) return;
      const result = await getOrCreateCoverThumbnail(
        coversDir,
        entry.bookId,
        sourceAbsPath,
        'thumb',
        signal
      );
      if (result) {
        generated++;
      } else {
        skipped++;
      }
    }
  };

  const workerCount = Math.min(concurrency, entries.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return { checked, generated, skipped };
}
