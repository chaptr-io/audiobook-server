import * as childProcess from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Book, Track } from '../../db/schema';
import { createAbortError } from '../../lib/ffprobe';
import { findExistingSidecarCoverPath } from '../../lib/image-info';
import { parseStringListJson } from '../../lib/metadata-utils';
import { resolveCoverPath } from '../../lib/path-safety';
import type { SeriesEntryInput } from '../relations';

const MUTAGEN_SCRIPT_PATH = resolve(import.meta.dir, '../../../scripts/mutagen_tag.py');

const MIN_TAG_REPORTED_BYTES = 64 * 1024;
const IDLE_SPEED_CLEAR_MS = 1_500;
const DEFAULT_TAG_STALL_TIMEOUT_MS = 25_000;
const DEFAULT_TAG_MAX_TIMEOUT_MS = 180_000;
export const SIGKILL_ESCALATION_MS = 3_000;

/**
 * Normalizes book publishedDate / publishedYear into YYYY-MM-DD for consistent embedded dates.
 */
function formatEmbedDate(book: Book): string | null {
  if (book.publishedDate) {
    const raw = book.publishedDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    if (/^\d{4}-\d{2}$/.test(raw)) return `${raw}-01`;
    if (/^\d{4}$/.test(raw)) return `${raw}-01-01`;
  }
  if (book.publishedYear !== null) {
    return `${String(book.publishedYear).padStart(4, '0')}-01-01`;
  }
  return null;
}

export interface MutagenTagPayload {
  filePath: string;
  ext: string;
  title: string;
  album: string;
  subtitle: string | null;
  artist: string | null;
  albumArtist: string | null;
  narrator: string | null;
  composer: string | null;
  publisher: string | null;
  date: string | null;
  genres: string[];
  description: string | null;
  seriesList: Array<{ name: string; sequence: string | null }>;
  tags: string[];
  language: string | null;
  asin: string | null;
  isbn: string | null;
  explicit: boolean;
  abridged: boolean;
  coverPath: string | null;
  faststart?: boolean;
}

/**
 * Resolves the cover image path to embed into audio files.
 * Always prefers the authoritative database cover (`book.coverPath` in `coversDir`)
 * so embedded cover art matches `Database Metadata` even if a stale sidecar `cover.jpg`
 * exists in the book folder, falling back to the sidecar cover only when no DB cover exists.
 */
export function resolveEmbedCoverPath(params: {
  coversDir?: string | null;
  bookCoverPath?: string | null;
  bookRootDir: string;
  bookRelativePath: string;
}): string | null {
  if (params.bookCoverPath && params.coversDir) {
    const candidate = resolveCoverPath(params.coversDir, params.bookCoverPath);
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  const sidecarCover = findExistingSidecarCoverPath(params.bookRootDir, params.bookRelativePath);
  if (sidecarCover && existsSync(sidecarCover)) {
    return sidecarCover;
  }
  return null;
}

export function buildMutagenTagPayload(params: {
  filePath: string;
  ext: string;
  book: Book;
  seriesList: SeriesEntryInput[];
  track?: Pick<Track, 'title'> | null;
  isMultiTrack: boolean;
  coverAbsPath: string | null;
  faststart?: boolean;
}): MutagenTagPayload {
  const { filePath, ext, book, seriesList, track, isMultiTrack, coverAbsPath, faststart } = params;
  const trackTitle = isMultiTrack ? track?.title || book.title : book.title;

  return {
    filePath,
    ext: ext.toLowerCase(),
    title: trackTitle,
    album: book.title,
    subtitle: book.subtitle ?? null,
    artist: book.author ?? null,
    albumArtist: book.author ?? null,
    narrator: book.narrator ?? null,
    composer: book.narrator ?? null,
    publisher: book.publisher ?? null,
    date: formatEmbedDate(book),
    genres: parseStringListJson(book.genresJson),
    description: book.description ?? null,
    seriesList: seriesList.map((s) => ({ name: s.name, sequence: s.sequence ?? null })),
    tags: parseStringListJson(book.tagsJson),
    language: book.language ?? null,
    asin: book.asin ?? null,
    isbn: book.isbn ?? null,
    explicit: Boolean(book.explicit),
    abridged: Boolean(book.abridged),
    coverPath: coverAbsPath,
    ...(faststart ? { faststart: true } : {}),
  };
}

export interface MutagenRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  unchanged: boolean;
  timedOut?: boolean;
}

/**
 * Parses `rchar:` and `wchar:` byte counts from Linux `/proc/<pid>/io` content.
 */
export function parseProcIoCounters(content: string): { rchar: number; wchar: number } | null {
  const rMatch = content.match(/^rchar:\s*(\d+)\s*$/m);
  const wMatch = content.match(/^wchar:\s*(\d+)\s*$/m);
  if (!rMatch?.[1] && !wMatch?.[1]) return null;
  const rchar = rMatch?.[1] ? Number.parseInt(rMatch[1], 10) : 0;
  const wchar = wMatch?.[1] ? Number.parseInt(wMatch[1], 10) : 0;
  if (!Number.isFinite(rchar) || rchar < 0 || !Number.isFinite(wchar) || wchar < 0) {
    return null;
  }
  return { rchar, wchar };
}

/**
 * Combines `/proc/<pid>/io` read (`rchar`) and write (`wchar`) counters into a
 * monotonic progress estimate for tagging: reading advances 0% -> 50%
 * and writing advances 50% -> 95% (while still advancing smoothly if the tagger
 * skips reading the full media payload and jumps straight to writing).
 */
export function computeTagIoProgress(
  rchar: number,
  wchar: number,
  fileSizeBytes: number
): { fraction: number; processedBytes: number } {
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
    return { fraction: 0, processedBytes: 0 };
  }
  const clampedRead = Math.min(fileSizeBytes, Math.max(0, rchar));
  const clampedWrite = Math.min(fileSizeBytes, Math.max(0, wchar));
  const processedBytes = Math.min(
    fileSizeBytes,
    Math.max(clampedWrite, Math.round((clampedRead + clampedWrite) / 2))
  );
  const fraction = Math.min(0.95, processedBytes / fileSizeBytes);
  return { fraction, processedBytes };
}

function readProcIoCounters(pid: number): { rchar: number; wchar: number } | null {
  if (!Number.isFinite(pid) || pid <= 0) return null;
  try {
    return parseProcIoCounters(readFileSync(`/proc/${pid}/io`, 'utf8'));
  } catch {
    return null;
  }
}

export async function runMutagenTag(
  payload: MutagenTagPayload | null,
  options?: {
    command?: string[];
    signal?: AbortSignal;
    fileSizeBytes?: number;
    stallTimeoutMs?: number;
    maxTimeoutMs?: number;
    idleSpeedClearMs?: number;
    onProgress?: (fraction: number, processedBytes: number, bytesPerSec: number | null) => void;
  }
): Promise<MutagenRunResult> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw createAbortError('Embed cancelled');
  }

  const cmd = options?.command ?? ['python3', MUTAGEN_SCRIPT_PATH];
  const useProcessGroup = process.platform !== 'win32';
  const child = childProcess.spawn(cmd[0]!, cmd.slice(1), {
    detached: useProcessGroup,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (payload && child.stdin) {
    child.stdin.end(JSON.stringify(payload));
  } else {
    child.stdin?.end();
  }

  const pid = child.pid ?? 0;
  const killProc = (force = false) => {
    const sig: NodeJS.Signals = force ? 'SIGKILL' : 'SIGTERM';
    if (useProcessGroup && pid > 0) {
      try {
        process.kill(-pid, sig);
        return;
      } catch {
        // fallback to direct child signal
      }
    }
    try {
      child.kill(sig);
    } catch {
      // ignore if already exited
    }
  };

  let escalationTimer: ReturnType<typeof setTimeout> | null = null;
  const onAbort = () => {
    killProc(false);
    if (escalationTimer === null) {
      escalationTimer = setTimeout(() => killProc(true), SIGKILL_ESCALATION_MS);
      escalationTimer.unref?.();
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();

  let pollTimer: ReturnType<typeof setInterval> | null = null;
  const fileSizeBytes = options?.fileSizeBytes ?? 0;
  const onProgress = options?.onProgress;
  const stallTimeoutMs = options?.stallTimeoutMs ?? DEFAULT_TAG_STALL_TIMEOUT_MS;
  const maxTimeoutMs = options?.maxTimeoutMs ?? DEFAULT_TAG_MAX_TIMEOUT_MS;
  const idleSpeedClearMs = options?.idleSpeedClearMs ?? IDLE_SPEED_CLEAR_MS;
  const startedAtMs = Date.now();
  let timedOutReason: string | null = null;

  if (pid > 0) {
    let lastReportedBytes = 0;
    let lastReportedFraction = 0;
    let lastEmittedSpeed: number | null = null;
    let lastTotalIo = 0;
    let lastSampleMs = startedAtMs;
    let lastIoActivityMs = startedAtMs;
    let hasReadIoCounters = false;
    let smoothedBytesPerSec: number | null = null;
    pollTimer = setInterval(() => {
      if (signal?.aborted || timedOutReason !== null) return;
      const now = Date.now();
      const counters = readProcIoCounters(pid);
      if (counters) {
        hasReadIoCounters = true;
        const totalIo = counters.rchar + counters.wchar;
        const elapsedSec = (now - lastSampleMs) / 1000;
        if (totalIo > lastTotalIo) {
          if (elapsedSec > 0) {
            const instantRate = (totalIo - lastTotalIo) / elapsedSec;
            smoothedBytesPerSec =
              smoothedBytesPerSec === null
                ? instantRate
                : smoothedBytesPerSec * 0.65 + instantRate * 0.35;
          }
          lastTotalIo = totalIo;
          lastSampleMs = now;
          lastIoActivityMs = now;
        }
        if (fileSizeBytes > 0 && onProgress) {
          const { fraction, processedBytes } = computeTagIoProgress(
            counters.rchar,
            counters.wchar,
            fileSizeBytes
          );
          if (processedBytes >= MIN_TAG_REPORTED_BYTES && processedBytes > lastReportedBytes) {
            lastReportedBytes = processedBytes;
            lastReportedFraction = fraction;
            lastEmittedSpeed = smoothedBytesPerSec;
            onProgress(fraction, processedBytes, smoothedBytesPerSec);
          } else if (
            idleSpeedClearMs > 0 &&
            lastEmittedSpeed !== null &&
            now - lastIoActivityMs >= idleSpeedClearMs
          ) {
            smoothedBytesPerSec = null;
            lastEmittedSpeed = null;
            onProgress(lastReportedFraction, lastReportedBytes, null);
          }
        }
      }

      if (hasReadIoCounters && stallTimeoutMs > 0 && now - lastIoActivityMs >= stallTimeoutMs) {
        timedOutReason = `mutagen stalled with no I/O for ${Math.round(stallTimeoutMs / 1000)}s`;
        killProc(true);
      } else if (maxTimeoutMs > 0 && now - startedAtMs >= maxTimeoutMs) {
        timedOutReason = `mutagen timed out after ${Math.round(maxTimeoutMs / 1000)}s`;
        killProc(true);
      }
    }, 250);
  }

  const MAX_MUTAGEN_STDIO_BYTES = 1024 * 1024;
  let stdout = '';
  let stderr = '';
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let exitCode = -1;
  try {
    exitCode = await new Promise<number>((resolveExit) => {
      let settled = false;
      const done = (code: number) => {
        if (settled) return;
        settled = true;
        resolveExit(code);
      };
      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdoutBytes < MAX_MUTAGEN_STDIO_BYTES) {
          const slice =
            stdoutBytes + chunk.byteLength <= MAX_MUTAGEN_STDIO_BYTES
              ? chunk
              : chunk.subarray(0, MAX_MUTAGEN_STDIO_BYTES - stdoutBytes);
          stdout += slice.toString('utf8');
          stdoutBytes += slice.byteLength;
        }
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrBytes < MAX_MUTAGEN_STDIO_BYTES) {
          const slice =
            stderrBytes + chunk.byteLength <= MAX_MUTAGEN_STDIO_BYTES
              ? chunk
              : chunk.subarray(0, MAX_MUTAGEN_STDIO_BYTES - stderrBytes);
          stderr += slice.toString('utf8');
          stderrBytes += slice.byteLength;
        }
      });
      child.on('error', (err) => {
        if (stderrBytes < MAX_MUTAGEN_STDIO_BYTES) {
          stderr += (stderr ? '\n' : '') + err.message;
        }
        done(1);
      });
      child.on('close', (code) => {
        done(code ?? 1);
      });
    });
  } finally {
    if (escalationTimer !== null) clearTimeout(escalationTimer);
    if (pollTimer !== null) clearInterval(pollTimer);
    signal?.removeEventListener('abort', onAbort);
  }

  if (signal?.aborted) {
    throw createAbortError('Embed cancelled');
  }

  const finalTimedOutReason = timedOutReason as string | null;
  if (finalTimedOutReason !== null) {
    const combinedStderr = stderr.trim()
      ? `${stderr.trim()}\n${finalTimedOutReason}`
      : finalTimedOutReason;
    return {
      stdout,
      stderr: combinedStderr,
      exitCode: exitCode === 0 ? 124 : exitCode,
      unchanged: false,
      timedOut: true,
    };
  }

  let unchanged = false;
  if (exitCode === 0) {
    try {
      const parsed = JSON.parse(stdout.trim()) as { status?: string };
      unchanged = parsed.status === 'unchanged';
    } catch {
      unchanged = false;
    }
  }

  return {
    stdout,
    stderr,
    exitCode,
    unchanged,
  };
}
