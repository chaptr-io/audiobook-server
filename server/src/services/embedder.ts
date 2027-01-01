import * as childProcess from 'node:child_process';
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
import { readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  type Book,
  type BookEbookRow,
  bookEbookAlignments,
  bookEbooks,
  books,
  chapters,
  type Track,
  tracks,
} from '../db/schema';
import { generateFfmetadataChapters } from '../lib/chapters';
import { createConcurrencyLimiter } from '../lib/concurrency';
import { computeFileFingerprint, generateId } from '../lib/crypto';
import { assertSufficientDiskSpace } from '../lib/disk-space';
import { resolveBookEbookAbsPath } from '../lib/ebook-files';
import { isEpubFormat } from '../lib/ebook-formats';
import { embedEpubMetadataFileAsync } from '../lib/epub-embed';
import { createAbortError, isAbortError, type ProbeResult, probeAudioFile } from '../lib/ffprobe';
import {
  buildCachedCoverInfoFromBytes,
  buildCachedFileMetadataSnapshotFromProbe,
  buildDatabaseMetadataSnapshot,
  buildFileMetadataSnapshotFromProbe,
  compareDatabaseToFileMetadata,
  probeTrackFileMetadataSnapshot,
  serializeCachedFileMetadataSnapshot,
} from '../lib/file-metadata-sync';
import { copyFileWithProgress, flushFileData } from '../lib/file-transfer';
import {
  extractEmbeddedCoverBytes,
  findExistingSidecarCoverPath,
  inspectImageFile,
} from '../lib/image-info';
import { parseStringListJson } from '../lib/metadata-utils';
import { resolveCoverPath, resolvePathInsideRoot } from '../lib/path-safety';
import { EMBED_TMP_PREFIX } from '../lib/temp-names';
import { recordBookHistory } from './book-history';
import { getNonPrimaryVersionIds } from './book-versions';
import type { EmbedJobState, EventBus } from './events';
import { getBookRootDir, getTrackRootDir } from './libraries';
import { loadBookRelationsMap, type SeriesEntryInput } from './relations';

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

const MUTAGEN_SCRIPT_PATH = resolve(import.meta.dir, '../../scripts/mutagen_tag.py');

// Flush dirty page-cache pages periodically when writing back to network shares (SMB/NFS)
// so progress tracks real wire transfer instead of racing through RAM and stalling in close().
const REMOTE_WRITE_FLUSH_BYTES = 32 * 1024 * 1024; // 32 MB (~4 chunks per fdatasync)
const RETRYABLE_REMOVE_ERROR_CODES = new Set(['EBUSY', 'EACCES', 'EPERM', 'ETXTBSY', 'EAGAIN']);

export { copyFileWithProgress, flushFileData };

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

function resolveSafeAudioPath(audiobooksDir: string, relativePath: string): string | null {
  return resolvePathInsideRoot(audiobooksDir, relativePath);
}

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

const MIN_TAG_REPORTED_BYTES = 64 * 1024;
const IDLE_SPEED_CLEAR_MS = 1_500;
const DEFAULT_TAG_STALL_TIMEOUT_MS = 25_000;
const DEFAULT_TAG_MAX_TIMEOUT_MS = 180_000;
const DEFAULT_FFMPEG_EMBED_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_SUBPROCESS_OUTPUT_BYTES = 64 * 1024;
const SIGKILL_ESCALATION_MS = 3_000;

async function readBoundedText(
  stream: ReadableStream<Uint8Array> | null | undefined,
  maxBytes = MAX_SUBPROCESS_OUTPUT_BYTES
): Promise<string> {
  if (!stream) return '';
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let collected = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (collected < maxBytes) {
        const remaining = maxBytes - collected;
        chunks.push(value.byteLength <= remaining ? value : value.subarray(0, remaining));
        collected += Math.min(value.byteLength, remaining);
      }
    }
  } catch {
    // ignore stream read errors on abort/kill
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(collected);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function terminateWithEscalation(proc: ReturnType<typeof Bun.spawn>): () => void {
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
    [stdout, stderr, exitCode] = await Promise.all([
      readBoundedText(proc.stdout),
      readBoundedText(proc.stderr),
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

export type CancelEmbedOutcome =
  | { outcome: 'not_found' }
  | { outcome: 'not_running'; job: EmbedJobState }
  | { outcome: 'cancelling'; job: EmbedJobState }
  | { outcome: 'cancelled'; job: EmbedJobState };

const MAX_RETAINED_EMBED_JOBS = 50;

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
      remoteTempPath = null;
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
                '-i',
                localStagePath,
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
              const chapterTimeout = setTimeout(() => {
                chapterTimedOut = true;
                chapterEscalation.clear = terminateWithEscalation(proc);
              }, DEFAULT_FFMPEG_EMBED_TIMEOUT_MS);
              chapterTimeout.unref?.();
              try {
                const [stderr, exitCode] = await Promise.all([
                  readBoundedText(proc.stderr),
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
