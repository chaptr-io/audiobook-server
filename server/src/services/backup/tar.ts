import { createReadStream, createWriteStream, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { createAbortError, isAbortError } from '../../lib/ffprobe';
import { isInsideRoot } from '../../lib/path-safety';
import { BodyTooLargeError, readStreamWithLimit } from '../../lib/read-body';
import { BACKUP_FILENAME_RE, type BackupProgressUpdate, type BackupTrigger } from './types';

export function formatBackupTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

export function inferTriggerFromFilename(filename: string): BackupTrigger {
  if (filename.includes('-pre-restore')) return 'pre-restore';
  if (filename.includes('-scheduled')) return 'scheduled';
  return 'manual';
}

export function uniqueTempDir(backupsDir: string, prefix: string): string {
  mkdirSync(backupsDir, { recursive: true });
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const dir = join(backupsDir, `.${prefix}-${suffix}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function resolveBackupFilePath(backupsDir: string, filename: string): string {
  const trimmed = filename.trim();
  if (!trimmed || !BACKUP_FILENAME_RE.test(trimmed) || trimmed.startsWith('.')) {
    throw new Error('Invalid backup filename');
  }
  const fullPath = join(backupsDir, trimmed);
  if (!isInsideRoot(backupsDir, fullPath)) {
    throw new Error('Invalid backup filename');
  }
  return fullPath;
}

const DEFAULT_TAR_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_TAR_STDOUT_BYTES = 32 * 1024 * 1024; // 32 MiB
const MAX_TAR_STDERR_BYTES = 256 * 1024; // 256 KiB

export interface RunTarOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
}

async function readBoundedTextStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  signal: AbortSignal
): Promise<string> {
  const bytes = await readStreamWithLimit(stream, maxBytes, signal);
  return new TextDecoder().decode(bytes);
}

export async function runTar(
  args: string[],
  signalOrOptions?: AbortSignal | RunTarOptions
): Promise<{ stdout: string; stderr: string }> {
  const opts: RunTarOptions =
    signalOrOptions && 'aborted' in signalOrOptions
      ? { signal: signalOrOptions }
      : (signalOrOptions ?? {});
  const externalSignal = opts.signal;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TAR_TIMEOUT_MS;
  const maxStdoutBytes = opts.maxStdoutBytes ?? MAX_TAR_STDOUT_BYTES;
  const maxStderrBytes = opts.maxStderrBytes ?? MAX_TAR_STDERR_BYTES;

  if (externalSignal?.aborted) {
    throw createAbortError('Backup cancelled');
  }
  const proc = Bun.spawn(['tar', ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const controller = new AbortController();
  let killTimer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  const terminateProc = () => {
    controller.abort();
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore if already exited
    }
    if (!killTimer) {
      killTimer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore if already exited
        }
      }, 3000);
      killTimer.unref?.();
    }
  };

  const onExternalAbort = () => terminateProc();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeoutTimer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          terminateProc();
        }, timeoutMs)
      : null;
  timeoutTimer?.unref?.();

  let stdoutOverflow = false;
  try {
    const [stdoutRes, stderrRes, exitRes] = await Promise.allSettled([
      readBoundedTextStream(proc.stdout, maxStdoutBytes, controller.signal).catch((err) => {
        if (err instanceof BodyTooLargeError) {
          stdoutOverflow = true;
          terminateProc();
          throw new Error(`tar ${args[0] ?? ''} output exceeded ${maxStdoutBytes} bytes`);
        }
        if (controller.signal.aborted) return '';
        throw err;
      }),
      readBoundedTextStream(proc.stderr, maxStderrBytes, controller.signal).catch((err) => {
        if (err instanceof BodyTooLargeError) {
          return '[stderr truncated]';
        }
        if (controller.signal.aborted) return '';
        throw err;
      }),
      proc.exited,
    ]);
    if (stdoutOverflow) {
      throw new Error(`tar ${args[0] ?? ''} output exceeded ${maxStdoutBytes} bytes`);
    }
    if (stdoutRes.status === 'rejected') {
      throw stdoutRes.reason;
    }
    if (stderrRes.status === 'rejected') {
      throw stderrRes.reason;
    }
    const stdout = stdoutRes.value;
    const stderr = stderrRes.value;
    const exitCode = exitRes.status === 'fulfilled' ? exitRes.value : -1;
    if (externalSignal?.aborted) {
      throw createAbortError('Backup cancelled');
    }
    if (timedOut) {
      throw new Error(`tar ${args[0] ?? ''} timed out after ${timeoutMs}ms`);
    }
    if (exitCode !== 0) {
      throw new Error(
        `tar ${args[0] ?? ''} failed (exit ${exitCode}): ${stderr.trim() || stdout.trim()}`
      );
    }
    return { stdout, stderr };
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (killTimer) clearTimeout(killTimer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export interface RunTarGunzipOptions extends RunTarOptions {
  maxDecompressedBytes: number;
}

/**
 * Decompresses a `.tar.gz` archive through a byte-capped gunzip stream piped into `tar ... -f -`
 * so gzip decompression bombs abort immediately instead of burning CPU for up to 10 minutes.
 */
export async function runTarWithGunzipLimit(
  archivePath: string,
  tarArgs: string[],
  opts: RunTarGunzipOptions
): Promise<{ stdout: string; stderr: string }> {
  const externalSignal = opts.signal;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TAR_TIMEOUT_MS;
  const maxStdoutBytes = opts.maxStdoutBytes ?? MAX_TAR_STDOUT_BYTES;
  const maxStderrBytes = opts.maxStderrBytes ?? MAX_TAR_STDERR_BYTES;
  const maxDecompressedBytes = opts.maxDecompressedBytes;

  if (externalSignal?.aborted) {
    throw createAbortError('Backup cancelled');
  }

  const proc = Bun.spawn(['tar', ...tarArgs], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const controller = new AbortController();
  let killTimer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;
  let decompressedLimitExceeded = false;
  let stdoutOverflow = false;

  const terminateProc = () => {
    controller.abort();
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore if already exited
    }
    if (!killTimer) {
      killTimer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore if already exited
        }
      }, 3000);
      killTimer.unref?.();
    }
  };

  const onExternalAbort = () => terminateProc();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeoutTimer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          terminateProc();
        }, timeoutMs)
      : null;
  timeoutTimer?.unref?.();

  const readStream = createReadStream(archivePath);
  const gunzip = createGunzip();
  let decompressedBytes = 0;

  const feedPromise = (async () => {
    let stdinPipeClosed = false;
    const isBrokenPipeError = (err: unknown): boolean => {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      const msg = err instanceof Error ? err.message : String(err);
      return (
        code === 'EPIPE' ||
        code === 'ECONNRESET' ||
        code === 'ERR_STREAM_DESTROYED' ||
        /EPIPE|broken pipe|closed/i.test(msg)
      );
    };
    const limiter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        if (controller.signal.aborted) {
          cb(createAbortError('Backup cancelled'));
          return;
        }
        decompressedBytes += chunk.byteLength;
        if (decompressedBytes > maxDecompressedBytes) {
          decompressedLimitExceeded = true;
          terminateProc();
          cb(
            new Error(
              `Backup archive decompressed stream exceeds maximum allowed size (${maxDecompressedBytes} bytes)`
            )
          );
          return;
        }
        cb(null, chunk);
      },
    });
    const sink = proc.stdin;
    const tarStdinWriter = new Writable({
      write(chunk: Buffer, _enc, cb) {
        if (controller.signal.aborted) {
          cb(createAbortError('Backup cancelled'));
          return;
        }
        Promise.resolve(sink.write(chunk))
          .then(() => cb())
          .catch((err) => {
            if (isBrokenPipeError(err)) {
              stdinPipeClosed = true;
            }
            cb(err instanceof Error ? err : new Error(String(err)));
          });
      },
      final(cb) {
        Promise.resolve(sink.end())
          .then(() => cb())
          .catch(() => cb());
      },
    });
    try {
      await pipeline(readStream, gunzip, limiter, tarStdinWriter);
    } catch (err) {
      try {
        await sink.end();
      } catch {
        // ignore sink close errors after abort
      }
      if (decompressedLimitExceeded || controller.signal.aborted || stdinPipeClosed) {
        return;
      }
      terminateProc();
      throw err;
    }
  })();

  try {
    const [feedRes, stdoutRes, stderrRes, exitRes] = await Promise.allSettled([
      feedPromise,
      readBoundedTextStream(proc.stdout, maxStdoutBytes, controller.signal).catch((err) => {
        if (err instanceof BodyTooLargeError) {
          stdoutOverflow = true;
          terminateProc();
          throw new Error(`tar ${tarArgs[0] ?? ''} output exceeded ${maxStdoutBytes} bytes`);
        }
        if (controller.signal.aborted) return '';
        throw err;
      }),
      readBoundedTextStream(proc.stderr, maxStderrBytes, controller.signal).catch((err) => {
        if (err instanceof BodyTooLargeError) {
          return '[stderr truncated]';
        }
        if (controller.signal.aborted) return '';
        throw err;
      }),
      proc.exited,
    ]);

    if (decompressedLimitExceeded) {
      throw new Error(
        `Backup archive exceeds maximum allowed uncompressed size (${maxDecompressedBytes} bytes)`
      );
    }
    if (stdoutOverflow) {
      throw new Error(`tar ${tarArgs[0] ?? ''} output exceeded ${maxStdoutBytes} bytes`);
    }
    if (externalSignal?.aborted) {
      throw createAbortError('Backup cancelled');
    }
    if (timedOut) {
      throw new Error(`tar ${tarArgs[0] ?? ''} timed out after ${timeoutMs}ms`);
    }
    if (feedRes.status === 'rejected') throw feedRes.reason;
    if (stdoutRes.status === 'rejected') throw stdoutRes.reason;
    if (stderrRes.status === 'rejected') throw stderrRes.reason;
    const stdout = stdoutRes.value;
    const stderr = stderrRes.value;
    const exitCode = exitRes.status === 'fulfilled' ? exitRes.value : -1;
    if (exitCode !== 0) {
      throw new Error(
        `tar ${tarArgs[0] ?? ''} failed (exit ${exitCode}): ${stderr.trim() || stdout.trim()}`
      );
    }
    return { stdout, stderr };
  } finally {
    readStream.destroy();
    gunzip.destroy();
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (killTimer) clearTimeout(killTimer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

const TAR_BLOCK_BYTES = 512;
const TAR_EOF_BYTES = TAR_BLOCK_BYTES * 2;

export function estimateTarStreamBytes(fileSizes: readonly number[], dirCount = 0): number {
  let total = Math.max(0, dirCount) * TAR_BLOCK_BYTES + TAR_EOF_BYTES;
  for (const rawSize of fileSizes) {
    const size = Math.max(0, Number.isFinite(rawSize) ? rawSize : 0);
    const paddedPayload = Math.ceil(size / TAR_BLOCK_BYTES) * TAR_BLOCK_BYTES;
    total += TAR_BLOCK_BYTES + paddedPayload;
  }
  return total;
}

function formatCompactArchiveBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export async function createTarGzArchiveWithProgress(params: {
  stageDir: string;
  entries: string[];
  outputPath: string;
  expectedUncompressedBytes: number;
  percentStart: number;
  percentEnd: number;
  signal?: AbortSignal;
  onProgress?: (update: BackupProgressUpdate) => void;
}): Promise<void> {
  const {
    stageDir,
    entries,
    outputPath,
    expectedUncompressedBytes,
    percentStart,
    percentEnd,
    signal,
    onProgress,
  } = params;

  if (signal?.aborted) {
    throw createAbortError('Backup cancelled');
  }

  const proc = Bun.spawn(['tar', '-cf', '-', '-C', stageDir, ...entries], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const stderrController = new AbortController();
  const stderrPromise = readBoundedTextStream(
    proc.stderr,
    MAX_TAR_STDERR_BYTES,
    stderrController.signal
  ).catch((err) => (err instanceof BodyTooLargeError ? '[stderr truncated]' : ''));

  const TAR_STREAM_TIMEOUT_MS = 60 * 60 * 1000;
  let killEscalationTimer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;
  const terminateProc = () => {
    try {
      proc.kill();
    } catch {
      // ignore if already exited
    }
    if (killEscalationTimer === null) {
      killEscalationTimer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore if already exited
        }
      }, 3_000);
      killEscalationTimer.unref?.();
    }
  };
  const onAbort = () => terminateProc();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    terminateProc();
  }, TAR_STREAM_TIMEOUT_MS);
  timeoutTimer.unref?.();

  const startedAtMs = Date.now();
  let uncompressedBytes = 0;
  let compressedBytes = 0;
  let lastEmitMs = 0;

  const emitProgress = (force = false) => {
    if (!onProgress) return;
    const nowMs = Date.now();
    if (!force && nowMs - lastEmitMs < 150) return;
    lastEmitMs = nowMs;

    const totalBytes = Math.max(expectedUncompressedBytes, uncompressedBytes, 1);
    const ratio = Math.min(1, uncompressedBytes / totalBytes);
    const percent = Math.min(
      percentEnd,
      Math.max(percentStart, Math.round(percentStart + ratio * (percentEnd - percentStart)))
    );
    const elapsedMs = nowMs - startedAtMs;
    const transferBytesPerSec =
      elapsedMs >= 150 && uncompressedBytes > 0
        ? Math.round((uncompressedBytes * 1000) / elapsedMs)
        : null;

    onProgress({
      stage: 'Compressing archive…',
      percent,
      transferredBytes: uncompressedBytes,
      totalBytes,
      transferBytesPerSec,
      currentFile:
        compressedBytes > 0 ? `${formatCompactArchiveBytes(compressedBytes)} archive` : null,
    });
  };

  emitProgress(true);

  const inputCounter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      uncompressedBytes += chunk.length;
      emitProgress(false);
      callback(null, chunk);
    },
  });

  const outputCounter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      compressedBytes += chunk.length;
      callback(null, chunk);
    },
  });

  try {
    const sourceStream = Readable.from(proc.stdout);
    await pipeline(
      sourceStream,
      inputCounter,
      createGzip(),
      outputCounter,
      createWriteStream(outputPath),
      ...(signal ? [{ signal }] : [])
    );

    const [stderr, exitCode] = await Promise.all([stderrPromise, proc.exited]);
    if (timedOut) {
      throw new Error('tar -cf timed out while compressing backup archive');
    }
    if (signal?.aborted) {
      throw createAbortError('Backup cancelled');
    }
    if (exitCode !== 0) {
      throw new Error(`tar -cf failed (exit ${exitCode}): ${stderr.trim()}`);
    }
    emitProgress(true);
  } catch (err) {
    onAbort();
    await Promise.allSettled([stderrPromise, proc.exited]);
    if (timedOut) {
      throw new Error('tar -cf timed out while compressing backup archive');
    }
    if (signal?.aborted || isAbortError(err)) {
      throw createAbortError('Backup cancelled');
    }
    throw err;
  } finally {
    clearTimeout(timeoutTimer);
    if (killEscalationTimer !== null) clearTimeout(killEscalationTimer);
    signal?.removeEventListener('abort', onAbort);
  }
}
