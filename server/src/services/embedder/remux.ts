import { existsSync, statSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { readBoundedStreamText } from '../../lib/concurrency';
import { FFMPEG_FILE_PROTOCOL_ARGS } from '../../lib/ffmpeg-safety';
import { createAbortError } from '../../lib/ffprobe';
import { EMBED_TMP_PREFIX } from '../../lib/temp-names';
import { SIGKILL_ESCALATION_MS } from './mutagen';

const RETRYABLE_REMOVE_ERROR_CODES = new Set(['EBUSY', 'EACCES', 'EPERM', 'ETXTBSY', 'EAGAIN']);
export const DEFAULT_FFMPEG_EMBED_TIMEOUT_MS = 30 * 60 * 1000;
export const MAX_SUBPROCESS_OUTPUT_BYTES = 64 * 1024;

/**
 * Removes a temporary file with exponential backoff on transient SMB/CIFS lock errors
 * (`EBUSY`, `EACCES`, `EPERM`, `ETXTBSY`, `EAGAIN`).
 */
export async function removeFileWithRetry(
  filePath: string,
  options?: {
    maxAttempts?: number;
    baseDelayMs?: number;
    /** @internal Test hook to inject custom removal behavior. */
    removeFn?: (path: string) => Promise<void>;
  }
): Promise<boolean> {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 5);
  const baseDelayMs = Math.max(0, options?.baseDelayMs ?? 100);
  const removeFn = options?.removeFn ?? ((p: string) => rm(p, { force: true }));

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await removeFn(filePath);
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') {
        return true;
      }
      const isLast = attempt === maxAttempts - 1;
      if (!code || !RETRYABLE_REMOVE_ERROR_CODES.has(code) || isLast) {
        console.warn(`[embedder] Failed to remove temp file ${filePath}:`, err);
        return false;
      }
      const delayMs = baseDelayMs * 2 ** attempt;
      if (delayMs > 0) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
      }
    }
  }
  return false;
}

/**
 * Removes orphaned embed temp files left in a track's folder
 * from previously interrupted or crashed embeds, skipping any actively in-use paths.
 */
export async function cleanupOrphanedTrackEmbedTemps(
  absTrackPath: string,
  excludePaths?: ReadonlySet<string>
): Promise<number> {
  const dir = dirname(absTrackPath);
  const base = basename(absTrackPath);
  const ext = extname(absTrackPath).toLowerCase();
  const prefix = `${EMBED_TMP_PREFIX}${base}.`;
  const suffix = `.tmp${ext}`;
  let removed = 0;

  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return 0;
  }

  for (const name of entries) {
    if (!name.startsWith(prefix) || !name.toLowerCase().endsWith(suffix)) {
      continue;
    }
    const candidate = join(dir, name);
    if (excludePaths?.has(candidate)) {
      continue;
    }
    if (await removeFileWithRetry(candidate)) {
      removed++;
    }
  }

  return removed;
}

export function terminateWithEscalation(proc: ReturnType<typeof Bun.spawn>): () => void {
  let killTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    proc.kill();
  } catch {
    // ignore if already exited
  }
  killTimer = setTimeout(() => {
    try {
      proc.kill('SIGKILL');
    } catch {
      // ignore if already exited
    }
  }, SIGKILL_ESCALATION_MS);
  killTimer.unref?.();
  return () => {
    if (killTimer !== null) {
      clearTimeout(killTimer);
      killTimer = null;
    }
  };
}

/**
 * Losslessly remuxes an MP4/M4B/M4A container via FFmpeg stream copy (`-c copy`),
 * preserving audio streams, attached cover art, and chapters while stripping non-standard
 * container atoms (e.g., Windows Media `Xtra` atoms) that can cause `tone` / ATL.NET to
 * silently fail to save changes.
 */
export async function remuxMp4Container(
  srcPath: string,
  dstPath: string,
  options?: {
    signal?: AbortSignal;
    totalBytes?: number;
    onProgress?: (fraction: number, writtenBytes: number) => void;
  }
): Promise<void> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw createAbortError('MP4 container remux cancelled');
  }

  const proc = Bun.spawn(
    [
      'ffmpeg',
      '-y',
      '-v',
      'error',
      ...FFMPEG_FILE_PROTOCOL_ARGS,
      '-i',
      srcPath,
      '-map',
      '0:a',
      '-map',
      '0:v?',
      '-map_chapters',
      '0',
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      dstPath,
    ],
    {
      stdout: 'pipe',
      stderr: 'pipe',
    }
  );

  const remuxEscalation: { clear: (() => void) | null } = { clear: null };
  let timedOut = false;
  const onAbort = () => {
    remuxEscalation.clear = terminateWithEscalation(proc);
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();

  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    remuxEscalation.clear = terminateWithEscalation(proc);
  }, DEFAULT_FFMPEG_EMBED_TIMEOUT_MS);
  timeoutTimer.unref?.();

  let pollTimer: ReturnType<typeof setInterval> | null = null;
  const totalBytes = options?.totalBytes ?? 0;
  const onProgress = options?.onProgress;
  if (totalBytes > 0 && onProgress) {
    let lastReportedBytes = 0;
    pollTimer = setInterval(() => {
      if (signal?.aborted) return;
      try {
        const size = statSync(dstPath).size;
        const clamped = Math.min(totalBytes, size);
        if (clamped > lastReportedBytes) {
          lastReportedBytes = clamped;
          onProgress(Math.min(0.95, clamped / totalBytes), clamped);
        }
      } catch {
        // dstPath may not exist yet
      }
    }, 250);
  }

  let stdout: string;
  let stderr: string;
  let exitCode: number;
  try {
    // Ignore stream read errors on abort/kill so timeout/abort/exitCode handling runs cleanly
    [stdout, stderr, exitCode] = await Promise.all([
      readBoundedStreamText(proc.stdout, MAX_SUBPROCESS_OUTPUT_BYTES).catch(() => ''),
      readBoundedStreamText(proc.stderr, MAX_SUBPROCESS_OUTPUT_BYTES).catch(() => ''),
      proc.exited,
    ]);
  } finally {
    clearTimeout(timeoutTimer);
    remuxEscalation.clear?.();
    if (pollTimer !== null) clearInterval(pollTimer);
    signal?.removeEventListener('abort', onAbort);
  }

  if (timedOut) {
    throw new Error('ffmpeg MP4 container remux timed out');
  }
  if (signal?.aborted) {
    throw createAbortError('MP4 container remux cancelled');
  }

  if (exitCode !== 0) {
    const detail = stderr.trim() || stdout.trim() || `exit ${exitCode}`;
    throw new Error(`ffmpeg MP4 container remux failed: ${detail}`);
  }

  if (!existsSync(dstPath) || statSync(dstPath).size <= 0) {
    throw new Error('ffmpeg MP4 container remux produced an empty file');
  }
}
