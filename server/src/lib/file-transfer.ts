import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { type FileHandle, open, utimes } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createAbortError } from './ffprobe';
import { isInsideRoot, isRealPathInsideAnyRoot } from './path-safety';
import { MOVE_TMP_PREFIX } from './temp-names';

export const COPY_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB double-buffered sequential chunks (saturates SMB/NFS)
export const INITIAL_COPY_CHUNK_BYTES = 1024 * 1024; // 1 MB warmup chunk for faster first progress feedback
const DEFAULT_MULTI_FILE_FLUSH_BYTES = 4 * 1024 * 1024; // 4 MB periodic flush for accurate network-share progress
const IGNORABLE_SYNC_ERROR_CODES = new Set(['EINVAL', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP']);

export interface CopyFileOptions {
  flushIntervalBytes?: number;
  chunkBytes?: number;
  signal?: AbortSignal;
  /** @internal Test hook to observe or override per-window data flushes. */
  flushHandle?: (handle: FileHandle) => Promise<void>;
}

export interface FileTransferProgress {
  transferredBytes: number;
  totalBytes: number;
  bytesPerSec: number | null;
  currentFile: string | null;
  currentFileIndex: number;
  totalFiles: number;
}

export interface CopyPathRecursiveOptions {
  signal?: AbortSignal;
  chunkBytes?: number;
  flushIntervalBytes?: number;
  onProgress?: (progress: FileTransferProgress) => void;
}

async function writeAll(handle: FileHandle, buf: Buffer, length: number): Promise<void> {
  let offset = 0;
  while (offset < length) {
    const { bytesWritten } = await handle.write(buf, offset, length - offset);
    offset += bytesWritten;
  }
}

export async function flushFileData(handle: FileHandle): Promise<void> {
  try {
    await handle.datasync();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code && IGNORABLE_SYNC_ERROR_CODES.has(code)) {
      return;
    }
    throw err;
  }
}

/**
 * Copies a file sequentially using double-buffered chunks (overlapping each read with the
 * previous write) while emitting 0..1 progress callbacks. When `flushIntervalBytes` is set,
 * periodically calls `datasync()` so buffered network-share writes (SMB/NFS) report actual
 * flushed progress instead of local OS page-cache speed, and never reports `1` until the
 * destination handle has been flushed and closed.
 */
export async function copyFileWithProgress(
  srcPath: string,
  dstPath: string,
  totalBytes: number,
  onFraction: (fraction: number, bytesPerSec?: number, copiedBytes?: number) => void,
  options?: CopyFileOptions
): Promise<void> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw createAbortError('File copy cancelled');
  }

  const chunkBytes = Math.max(1, options?.chunkBytes ?? COPY_CHUNK_BYTES);
  const flushIntervalBytes = Math.max(0, options?.flushIntervalBytes ?? 0);
  const flushFn = options?.flushHandle ?? flushFileData;

  const srcHandle = await open(srcPath, 'r');
  let dstHandle: FileHandle | undefined;
  let completed = false;
  let finalSpeed: number | undefined;
  try {
    if (signal?.aborted) {
      throw createAbortError('File copy cancelled');
    }
    dstHandle = await open(dstPath, 'w');
    let writeBuf = Buffer.allocUnsafe(chunkBytes);
    let readBuf = Buffer.allocUnsafe(chunkBytes);
    let copied = 0;
    let bytesSinceFlush = 0;
    let lastEmitMs = 0;
    const startedMs = performance.now();
    let lastSampleMs = startedMs;
    let lastSampleBytes = 0;
    let emaBytesPerSec: number | null = null;
    const denom = Math.max(1, totalBytes);

    const sampleSpeed = (): number | undefined => {
      const nowMs = performance.now();
      const dtSec = (nowMs - lastSampleMs) / 1000;
      const dBytes = copied - lastSampleBytes;
      if (dtSec >= 0.05 && dBytes > 0) {
        const instant = dBytes / dtSec;
        emaBytesPerSec = emaBytesPerSec === null ? instant : emaBytesPerSec * 0.4 + instant * 0.6;
        lastSampleMs = nowMs;
        lastSampleBytes = copied;
      }
      if (emaBytesPerSec !== null && Number.isFinite(emaBytesPerSec) && emaBytesPerSec > 0) {
        return Math.round(emaBytesPerSec);
      }
      const totalSec = (nowMs - startedMs) / 1000;
      if (totalSec > 0 && copied > 0) {
        return Math.round(copied / totalSec);
      }
      return undefined;
    };

    if (flushIntervalBytes === 0) {
      const warmupChunkBytes = Math.min(chunkBytes, INITIAL_COPY_CHUNK_BYTES);
      const first = await srcHandle.read(writeBuf, 0, warmupChunkBytes, null);
      if (first.bytesRead > 0) {
        if (signal?.aborted) {
          throw createAbortError('File copy cancelled');
        }
        await writeAll(dstHandle, writeBuf, first.bytesRead);
        copied += first.bytesRead;
        if (signal?.aborted) {
          throw createAbortError('File copy cancelled');
        }
        if (copied < denom) {
          lastEmitMs = Date.now();
          onFraction(Math.min(0.99, copied / denom), sampleSpeed(), copied);
        }
      }
    }

    let current = await srcHandle.read(writeBuf, 0, chunkBytes, null);
    while (current.bytesRead > 0) {
      if (signal?.aborted) {
        throw createAbortError('File copy cancelled');
      }
      const bytesToWrite = current.bytesRead;
      const [, next] = await Promise.all([
        writeAll(dstHandle, writeBuf, bytesToWrite),
        srcHandle.read(readBuf, 0, chunkBytes, null),
      ]);

      copied += bytesToWrite;
      bytesSinceFlush += bytesToWrite;

      if (signal?.aborted) {
        throw createAbortError('File copy cancelled');
      }

      if (flushIntervalBytes > 0) {
        if (bytesSinceFlush >= flushIntervalBytes) {
          await flushFn(dstHandle);
          bytesSinceFlush = 0;
          if (signal?.aborted) {
            throw createAbortError('File copy cancelled');
          }
          if (copied < denom) {
            onFraction(Math.min(0.99, copied / denom), sampleSpeed(), copied);
          }
        }
      } else {
        const now = Date.now();
        if (now - lastEmitMs >= 200 && copied < denom) {
          lastEmitMs = now;
          onFraction(Math.min(0.99, copied / denom), sampleSpeed(), copied);
        }
      }

      const swap = writeBuf;
      writeBuf = readBuf;
      readBuf = swap;
      current = next;
    }

    if (signal?.aborted) {
      throw createAbortError('File copy cancelled');
    }

    if (flushIntervalBytes > 0 && bytesSinceFlush > 0) {
      await flushFn(dstHandle);
      bytesSinceFlush = 0;
    }

    if (signal?.aborted) {
      throw createAbortError('File copy cancelled');
    }

    // Close destination before emitting 1.0 so any final SMB/NFS close-to-open flush finishes first
    const handleToClose = dstHandle;
    dstHandle = undefined;
    await handleToClose.close();
    finalSpeed = sampleSpeed();
    completed = true;
  } finally {
    await dstHandle?.close();
    await srcHandle.close();
  }

  if (completed && !signal?.aborted) {
    onFraction(1, finalSpeed, totalBytes);
  }
}

interface CollectedCopyFile {
  srcAbs: string;
  dstAbs: string;
  relPath: string;
  size: number;
  atime: Date;
  mtime: Date;
}

interface CollectedCopySymlink {
  dstAbs: string;
  linkTarget: string;
}

function collectDirectoryEntries(
  srcRoot: string,
  dstRoot: string,
  currentDir: string,
  dirsOut: Array<{ dstAbs: string; atime: Date; mtime: Date }>,
  filesOut: CollectedCopyFile[],
  symlinksOut: CollectedCopySymlink[]
): void {
  const entries = readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcEntry = join(currentDir, entry.name);
    const rel = relative(srcRoot, srcEntry);
    const dstEntry = join(dstRoot, rel);
    const st = lstatSync(srcEntry);

    if (st.isDirectory()) {
      dirsOut.push({ dstAbs: dstEntry, atime: st.atime, mtime: st.mtime });
      collectDirectoryEntries(srcRoot, dstRoot, srcEntry, dirsOut, filesOut, symlinksOut);
    } else if (st.isFile()) {
      filesOut.push({
        srcAbs: srcEntry,
        dstAbs: dstEntry,
        relPath: sep === '/' ? rel : rel.split(sep).join('/'),
        size: st.size,
        atime: st.atime,
        mtime: st.mtime,
      });
    } else if (st.isSymbolicLink()) {
      const linkTarget = readlinkSync(srcEntry);
      const resolvedTarget = isAbsolute(linkTarget)
        ? resolve(linkTarget)
        : resolve(dirname(srcEntry), linkTarget);
      const lexicalSafe = isInsideRoot(srcRoot, resolvedTarget);
      const realSafe = existsSync(resolvedTarget)
        ? isRealPathInsideAnyRoot([srcRoot], resolvedTarget)
        : !existsSync(dirname(resolvedTarget)) ||
          isRealPathInsideAnyRoot([srcRoot], dirname(resolvedTarget));
      if (!lexicalSafe || !realSafe) {
        throw new Error(`Refusing to copy escaping symlink "${rel}" -> "${linkTarget}"`);
      }
      // Preserve relative in-root symlinks; rewrite absolute in-root symlinks to destination root
      const nextTarget = isAbsolute(linkTarget)
        ? join(dstRoot, relative(srcRoot, resolvedTarget))
        : linkTarget;
      symlinksOut.push({ dstAbs: dstEntry, linkTarget: nextTarget });
    }
  }
}

/**
 * Asynchronously copies a single file or directory tree with chunked progress,
 * speed estimation, timestamp preservation, and AbortSignal cleanup.
 */
export async function copyPathRecursiveWithProgress(
  srcAbs: string,
  dstAbs: string,
  options?: CopyPathRecursiveOptions
): Promise<void> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw createAbortError('File copy cancelled');
  }

  const flushIntervalBytes = options?.flushIntervalBytes ?? DEFAULT_MULTI_FILE_FLUSH_BYTES;
  const chunkBytes = options?.chunkBytes;
  const onProgress = options?.onProgress;

  const rootStat = lstatSync(srcAbs);

  if (!rootStat.isDirectory()) {
    mkdirSync(dirname(dstAbs), { recursive: true });
    const fileSize = rootStat.size;
    const filename = basename(srcAbs);
    onProgress?.({
      transferredBytes: 0,
      totalBytes: fileSize,
      bytesPerSec: null,
      currentFile: filename,
      currentFileIndex: 1,
      totalFiles: 1,
    });

    try {
      await copyFileWithProgress(
        srcAbs,
        dstAbs,
        fileSize,
        (fraction, bytesPerSec, copiedBytes) => {
          const doneBytes =
            typeof copiedBytes === 'number'
              ? Math.min(fileSize, Math.max(0, copiedBytes))
              : Math.round(fraction * fileSize);
          onProgress?.({
            transferredBytes: doneBytes,
            totalBytes: fileSize,
            bytesPerSec: bytesPerSec ?? null,
            currentFile: filename,
            currentFileIndex: 1,
            totalFiles: 1,
          });
        },
        {
          signal,
          chunkBytes,
          flushIntervalBytes,
        }
      );
      await utimes(dstAbs, rootStat.atime, rootStat.mtime).catch(() => {});
    } catch (err) {
      rmSync(dstAbs, { force: true });
      throw err;
    }
    return;
  }

  const dirs: Array<{ dstAbs: string; atime: Date; mtime: Date }> = [];
  const files: CollectedCopyFile[] = [];
  const symlinks: CollectedCopySymlink[] = [];
  collectDirectoryEntries(srcAbs, dstAbs, srcAbs, dirs, files, symlinks);

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  const totalFiles = files.length;

  mkdirSync(dstAbs, { recursive: true });
  for (const dir of dirs) {
    mkdirSync(dir.dstAbs, { recursive: true });
  }
  for (const link of symlinks) {
    mkdirSync(dirname(link.dstAbs), { recursive: true });
    symlinkSync(link.linkTarget, link.dstAbs);
  }

  let completedBytes = 0;

  try {
    for (let i = 0; i < files.length; i++) {
      if (signal?.aborted) {
        throw createAbortError('File copy cancelled');
      }

      const file = files[i]!;
      mkdirSync(dirname(file.dstAbs), { recursive: true });
      onProgress?.({
        transferredBytes: completedBytes,
        totalBytes,
        bytesPerSec: null,
        currentFile: file.relPath,
        currentFileIndex: i + 1,
        totalFiles,
      });

      await copyFileWithProgress(
        file.srcAbs,
        file.dstAbs,
        file.size,
        (fraction, bytesPerSec, copiedBytes) => {
          const inFileBytes =
            typeof copiedBytes === 'number'
              ? Math.min(file.size, Math.max(0, copiedBytes))
              : Math.round(fraction * file.size);
          onProgress?.({
            transferredBytes: completedBytes + inFileBytes,
            totalBytes,
            bytesPerSec: bytesPerSec ?? null,
            currentFile: file.relPath,
            currentFileIndex: i + 1,
            totalFiles,
          });
        },
        {
          signal,
          chunkBytes,
          flushIntervalBytes,
        }
      );

      await utimes(file.dstAbs, file.atime, file.mtime).catch(() => {});
      completedBytes += file.size;
    }

    for (let i = dirs.length - 1; i >= 0; i--) {
      const dir = dirs[i]!;
      await utimes(dir.dstAbs, dir.atime, dir.mtime).catch(() => {});
    }
    await utimes(dstAbs, rootStat.atime, rootStat.mtime).catch(() => {});
  } catch (err) {
    rmSync(dstAbs, { recursive: true, force: true });
    throw err;
  }
}

/**
 * Moves a file safely across filesystems (rename with temp-staged copy + fsync + size verify + atomic rename + unlink fallback).
 */
export async function moveFileSafe(src: string, dest: string): Promise<void> {
  const {
    copyFile,
    mkdir,
    open: openAsync,
    rename,
    stat,
    unlink,
  } = await import('node:fs/promises');
  await mkdir(dirname(dest), { recursive: true });
  try {
    await rename(src, dest);
    return;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'EXDEV' && code !== 'EACCES' && code !== 'EBUSY') {
      throw err;
    }

    // Guard against truncating/deleting the source if src and dest resolve to the same inode
    // (e.g. case-only rename on a case-insensitive SMB/Windows share where rename returned EBUSY/EACCES).
    const srcStat = await stat(src);
    try {
      const destStat = await stat(dest);
      if (srcStat.dev === destStat.dev && srcStat.ino === destStat.ino) {
        throw err;
      }
    } catch (statErr) {
      if ((statErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw statErr;
      }
    }

    const destExistedBefore = await stat(dest)
      .then(() => true)
      .catch(() => false);
    const tmpDest = join(
      dirname(dest),
      `${MOVE_TMP_PREFIX}${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`
    );
    try {
      await copyFile(src, tmpDest);
      const fh = await openAsync(tmpDest, 'r+');
      try {
        await fh.datasync().catch((syncErr: unknown) => {
          const syncCode = (syncErr as NodeJS.ErrnoException)?.code;
          if (!syncCode || !IGNORABLE_SYNC_ERROR_CODES.has(syncCode)) throw syncErr;
        });
      } finally {
        await fh.close();
      }
      const tmpStat = await stat(tmpDest);
      if (tmpStat.size !== srcStat.size) {
        throw new Error(
          `Cross-device copy size mismatch for ${basename(dest)} (expected ${srcStat.size}, got ${tmpStat.size})`
        );
      }
      await rename(tmpDest, dest);
    } catch (copyErr) {
      await unlink(tmpDest).catch(() => {});
      throw copyErr;
    }
    try {
      await unlink(src);
    } catch (unlinkErr) {
      if (!destExistedBefore) {
        await unlink(dest).catch(() => {});
      }
      throw unlinkErr;
    }
  }
}
