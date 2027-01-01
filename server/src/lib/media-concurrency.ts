import { availableParallelism } from 'node:os';
import { createConcurrencyLimiter } from './concurrency';

/** Interactive UI-facing media work (cover thumbnails, series collages, audio previews). */
export const MEDIA_PRIORITY_INTERACTIVE = 0;

/** Background or batch media work (cover palettes, embedded cover extraction, audio identification). */
export const MEDIA_PRIORITY_BACKGROUND = 10;

/**
 * Shared process-wide concurrency budget for short/medium FFmpeg subprocesses so concurrent
 * browse requests (thumbnails + collages + palettes) and background jobs cannot oversubscribe CPU.
 *
 * Always acquire any per-subsystem limiter FIRST, then acquire `mediaSubprocessLimiter` only
 * around the actual `ffmpeg` spawn (never around callers that may re-enter this limiter).
 */
export const mediaSubprocessLimiter = createConcurrencyLimiter(
  Math.min(8, Math.max(4, availableParallelism()))
);
