import { createHash } from 'node:crypto';
import {
  closeSync,
  createWriteStream,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { open as openAsync } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { generateId } from '../../lib/crypto';
import { assertSufficientDiskSpace } from '../../lib/disk-space';
import { isEbookFilename } from '../../lib/ebook-formats';
import { isRealPathInsideAnyRoot, isStrictlyInsideRoot } from '../../lib/path-safety';
import { INBOX_UPLOAD_TMP_PREFIX } from '../../lib/temp-names';
import { cleanupEmptyAncestorDirs } from '../organizer/fs-ops';
import {
  ALLOWED_INBOX_UPLOAD_EXTENSIONS,
  type InboxUploadResult,
  type InboxUploadTarget,
  InboxValidationError,
} from './types';

const activeInboxUploads = new Set<string>();
const QUICK_FINGERPRINT_CHUNK_BYTES = 64 * 1024;
const MAX_QUICK_FINGERPRINT_CACHE_ENTRIES = 2000;
const quickFingerprintCache = new Map<
  string,
  { mtimeMs: number; size: number; fingerprint: string }
>();

export function computeQuickFileFingerprint(absPath: string): string | null {
  try {
    if (!existsSync(absPath)) {
      quickFingerprintCache.delete(absPath);
      return null;
    }
    const st = statSync(absPath);
    if (!st.isFile() || st.size === 0) {
      quickFingerprintCache.delete(absPath);
      return null;
    }

    const cached = quickFingerprintCache.get(absPath);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached.fingerprint;
    }

    const hash = createHash('sha256');
    const fd = openSync(absPath, 'r');
    try {
      const headLen = Math.min(QUICK_FINGERPRINT_CHUNK_BYTES, st.size);
      const headBuf = Buffer.allocUnsafe(headLen);
      const headRead = readSync(fd, headBuf, 0, headLen, 0);
      hash.update(headBuf.subarray(0, headRead));

      if (st.size > QUICK_FINGERPRINT_CHUNK_BYTES) {
        const tailLen = Math.min(QUICK_FINGERPRINT_CHUNK_BYTES, st.size - headLen);
        const tailPos = st.size - tailLen;
        const tailBuf = Buffer.allocUnsafe(tailLen);
        const tailRead = readSync(fd, tailBuf, 0, tailLen, tailPos);
        hash.update(tailBuf.subarray(0, tailRead));
      }
    } finally {
      closeSync(fd);
    }

    const fingerprint = `${st.size}:${hash.digest('hex')}`;
    if (quickFingerprintCache.size >= MAX_QUICK_FINGERPRINT_CACHE_ENTRIES) {
      const oldestKey = quickFingerprintCache.keys().next().value;
      if (oldestKey !== undefined) {
        quickFingerprintCache.delete(oldestKey);
      }
    }
    quickFingerprintCache.set(absPath, {
      mtimeMs: st.mtimeMs,
      size: st.size,
      fingerprint,
    });
    return fingerprint;
  } catch {
    return null;
  }
}

function findCaseInsensitiveEntry(dirPath: string, name: string): string | null {
  if (!existsSync(dirPath)) return null;
  const targetLower = name.toLowerCase();
  try {
    const entries = readdirSync(dirPath);
    return entries.find((entry) => entry.toLowerCase() === targetLower) ?? null;
  } catch {
    return null;
  }
}

function hasCaseInsensitiveSibling(dirPath: string, filename: string): boolean {
  return findCaseInsensitiveEntry(dirPath, filename) !== null;
}

function commitTempFileExclusively(tmpPath: string, targetAbsPath: string): void {
  try {
    linkSync(tmpPath, targetAbsPath);
    unlinkSync(tmpPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EEXIST') {
      throw new InboxValidationError(
        `File already exists in inbox: ${basename(targetAbsPath)}`,
        409
      );
    }
    if (code === 'EXDEV' || code === 'EPERM' || code === 'ENOTSUP') {
      if (existsSync(targetAbsPath)) {
        throw new InboxValidationError(
          `File already exists in inbox: ${basename(targetAbsPath)}`,
          409
        );
      }
      renameSync(tmpPath, targetAbsPath);
      return;
    }
    throw err;
  }
}

export function resolveInboxUploadTarget(
  inboxPath: string,
  rawRelativePath: string
): InboxUploadTarget {
  const inboxRoot = resolve(inboxPath);
  const trimmed = rawRelativePath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    throw new InboxValidationError('Upload path is required and cannot contain null bytes', 400);
  }
  if (/^[a-zA-Z]:/.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    throw new InboxValidationError('Upload path must be relative to the inbox folder', 400);
  }

  const rawSegments = trimmed.replace(/\\/g, '/').split('/').filter(Boolean);
  if (rawSegments.length === 0) {
    throw new InboxValidationError('Upload path is empty', 400);
  }

  for (const segment of rawSegments) {
    if (segment === '.' || segment === '..') {
      throw new InboxValidationError('Upload path cannot contain "." or ".." segments', 400);
    }
    if (/[\x00-\x1f\x7f]/.test(segment)) {
      throw new InboxValidationError('Upload path contains invalid control characters', 400);
    }
  }

  // Canonicalize existing parent directory segments case-insensitively so Linux
  // doesn't create duplicate "Dune/" and "dune/" folders.
  const canonicalSegments: string[] = [];
  let walkDir = inboxRoot;
  let parentStillExists = existsSync(walkDir);
  for (let i = 0; i < rawSegments.length - 1; i++) {
    const seg = rawSegments[i]!;
    if (parentStillExists) {
      const existing = findCaseInsensitiveEntry(walkDir, seg);
      if (existing) {
        canonicalSegments.push(existing);
        walkDir = join(walkDir, existing);
        continue;
      }
      parentStillExists = false;
    }
    canonicalSegments.push(seg);
    walkDir = join(walkDir, seg);
  }

  const filename = rawSegments[rawSegments.length - 1]!;
  canonicalSegments.push(filename);

  const normalizedRelativePath = canonicalSegments.join('/');
  const ext = extname(filename).toLowerCase();
  if (!ALLOWED_INBOX_UPLOAD_EXTENSIONS.has(ext) && !isEbookFilename(filename)) {
    throw new InboxValidationError(
      `Unsupported file type "${ext || filename}". Allowed: audio files (.m4b, .mp3, .m4a, .mp4, .ogg, .opus), ebooks (.epub, .pdf, .azw3, .mobi, .azw, .fb2, .fb2.zip, .cbz), cover images, and sidecar files.`,
      400
    );
  }

  const targetAbsPath = resolve(inboxRoot, ...canonicalSegments);
  if (canonicalSegments[0]?.toLowerCase() === '.recycle-bin') {
    throw new InboxValidationError('Cannot upload files into the inbox recycle bin', 400);
  }
  if (
    !isStrictlyInsideRoot(inboxRoot, targetAbsPath) ||
    !isRealPathInsideAnyRoot([inboxRoot], targetAbsPath)
  ) {
    throw new InboxValidationError('Upload path escapes the configured inbox folder', 400);
  }

  if (existsSync(targetAbsPath) || hasCaseInsensitiveSibling(dirname(targetAbsPath), filename)) {
    throw new InboxValidationError(`File already exists in inbox: ${normalizedRelativePath}`, 409);
  }

  return { normalizedRelativePath, targetAbsPath, filename };
}

export async function saveInboxUploadStream(
  inboxPath: string,
  rawRelativePath: string,
  body: ReadableStream<Uint8Array> | null
): Promise<InboxUploadResult> {
  if (!body) {
    throw new InboxValidationError('Upload request body is empty', 400);
  }

  const inboxRoot = resolve(inboxPath);
  const { normalizedRelativePath, targetAbsPath, filename } = resolveInboxUploadTarget(
    inboxRoot,
    rawRelativePath
  );

  const reservationKey = `${inboxRoot.toLowerCase()}::${normalizedRelativePath.toLowerCase()}`;
  if (activeInboxUploads.has(reservationKey)) {
    throw new InboxValidationError(`File already exists in inbox: ${normalizedRelativePath}`, 409);
  }
  activeInboxUploads.add(reservationKey);

  const parentDir = dirname(targetAbsPath);
  mkdirSync(parentDir, { recursive: true });
  if (!isRealPathInsideAnyRoot([inboxRoot], parentDir)) {
    activeInboxUploads.delete(reservationKey);
    throw new InboxValidationError(
      `Upload path escapes inbox root: ${normalizedRelativePath}`,
      400
    );
  }
  try {
    await assertSufficientDiskSpace(parentDir, 64 * 1024 * 1024, 'inbox upload');
  } catch (err) {
    activeInboxUploads.delete(reservationKey);
    throw new InboxValidationError(
      err instanceof Error ? err.message : 'Insufficient free disk space for inbox upload',
      507
    );
  }

  const tmpPath = join(parentDir, `${INBOX_UPLOAD_TMP_PREFIX}${generateId()}.tmp`);
  const ws = createWriteStream(tmpPath);
  let sizeBytes = 0;

  let streamErr: unknown = null;
  const streamError = new Promise<never>((_, reject) => {
    ws.once('error', (err) => {
      streamErr = err;
      reject(err);
    });
  });
  // Prevent unhandledRejection if ws emits an error before Promise.race awaits streamError
  streamError.catch(() => {});

  try {
    const reader = body.getReader();
    while (true) {
      if (streamErr) throw streamErr;
      const { done, value } = await reader.read();
      if (done) break;
      if (streamErr) throw streamErr;
      if (value && value.byteLength > 0) {
        sizeBytes += value.byteLength;
        if (!ws.write(value)) {
          await Promise.race([
            new Promise<void>((resolveDrain) => ws.once('drain', resolveDrain)),
            streamError,
          ]);
        }
      }
    }

    await Promise.race([new Promise<void>((resolveEnd) => ws.end(resolveEnd)), streamError]);

    if (sizeBytes === 0) {
      throw new InboxValidationError('Uploaded file is empty (0 bytes)', 400);
    }

    // Flush uploaded temp file to storage asynchronously before linking/renaming into place
    try {
      const fh = await openAsync(tmpPath, 'r');
      try {
        await fh.sync();
      } finally {
        await fh.close();
      }
    } catch {
      // Best-effort fsync (some virtual/network filesystems reject fsync on read-only fd)
    }

    if (existsSync(targetAbsPath) || hasCaseInsensitiveSibling(parentDir, filename)) {
      throw new InboxValidationError(
        `File already exists in inbox: ${normalizedRelativePath}`,
        409
      );
    }

    commitTempFileExclusively(tmpPath, targetAbsPath);
    return {
      relativePath: normalizedRelativePath,
      filename,
      sizeBytes,
    };
  } catch (err) {
    try {
      ws.destroy();
    } catch {
      // ignore
    }
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // ignore
    }
    try {
      cleanupEmptyAncestorDirs(parentDir, inboxRoot);
    } catch {
      // ignore
    }
    throw err;
  } finally {
    activeInboxUploads.delete(reservationKey);
  }
}
