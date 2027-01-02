import { posix } from 'node:path';
import { runTarWithGunzipLimit } from './tar';
import {
  type BackupManifest,
  MAX_RESTORE_ARCHIVE_ENTRIES,
  MAX_RESTORE_UNCOMPRESSED_BYTES,
} from './types';

// Allow overhead for 512-byte tar headers & block padding on top of file payload bytes
const TAR_HEADER_OVERHEAD_BYTES = 128 * 1024 * 1024; // 128 MiB

function normalizeArchiveEntry(raw: string): string {
  return raw.trim().replace(/^\.\//, '');
}

function parseTarVerboseLine(
  rawLine: string,
  requireNumericOwner = false
): { typeChar: string; size: number; rawPath: string } | null {
  const line = rawLine.trim();
  if (!line) return null;
  const typeChar = line[0] ?? '';
  const parts = line.split(/\s+/);
  if (parts.length < 6) return null;
  const isGnuFormat = parts[1]?.includes('/') ?? false;
  if (!isGnuFormat && parts.length < 9) return null;
  if (requireNumericOwner) {
    if (isGnuFormat) {
      if (!/^\d+\/\d+$/.test(parts[1] ?? '')) return null;
    } else {
      if (!/^\d+$/.test(parts[2] ?? '') || !/^\d+$/.test(parts[3] ?? '')) return null;
    }
  }
  const size = Number(isGnuFormat ? parts[2] : parts[4]);
  const rawPath = (isGnuFormat ? parts.slice(5) : parts.slice(8)).join(' ');
  if (!Number.isFinite(size) || size < 0 || !rawPath) return null;
  return { typeChar, size, rawPath };
}

async function tryExtractManifest(
  archivePath: string,
  memberName: string
): Promise<BackupManifest | null> {
  const maxBytes = MAX_RESTORE_UNCOMPRESSED_BYTES + TAR_HEADER_OVERHEAD_BYTES;
  try {
    const { stdout } = await runTarWithGunzipLimit(
      archivePath,
      ['--occurrence=1', '-xOf', '-', memberName],
      { maxDecompressedBytes: maxBytes }
    );
    const parsed = JSON.parse(stdout) as BackupManifest;
    return parsed && parsed.version === 1 ? parsed : null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/unrecognized option|unknown option|illegal option/i.test(msg)) {
      const { stdout } = await runTarWithGunzipLimit(archivePath, ['-xOf', '-', memberName], {
        maxDecompressedBytes: maxBytes,
      });
      const parsed = JSON.parse(stdout) as BackupManifest;
      return parsed && parsed.version === 1 ? parsed : null;
    }
    throw err;
  }
}

export async function readManifestFromArchive(archivePath: string): Promise<BackupManifest | null> {
  // New archives pack manifest.json as the very first member without a leading ./
  try {
    const manifest = await tryExtractManifest(archivePath, 'manifest.json');
    if (manifest) return manifest;
  } catch {
    // Fallback for legacy archives created with `tar -czf ... -C stageDir .`
    try {
      const manifest = await tryExtractManifest(archivePath, './manifest.json');
      if (manifest) return manifest;
    } catch {
      return null;
    }
  }
  return null;
}

export async function inspectArchiveSizes(archivePath: string): Promise<{
  dbSizeBytes: number;
  coversSizeBytes: number;
  coverCount: number;
  manifestSizeBytes: number;
}> {
  let dbSizeBytes = 0;
  let coversSizeBytes = 0;
  let coverCount = 0;
  let manifestSizeBytes = 0;
  try {
    const { stdout } = await runTarWithGunzipLimit(archivePath, ['-tvf', '-'], {
      maxDecompressedBytes: MAX_RESTORE_UNCOMPRESSED_BYTES + TAR_HEADER_OVERHEAD_BYTES,
    });
    for (const rawLine of stdout.split('\n')) {
      const parsed = parseTarVerboseLine(rawLine);
      if (parsed?.typeChar !== '-') continue;
      const normalized = normalizeArchiveEntry(parsed.rawPath);
      if (normalized === 'audiobooks.sqlite') {
        dbSizeBytes += parsed.size;
      } else if (normalized === 'manifest.json') {
        manifestSizeBytes += parsed.size;
      } else if (normalized.startsWith('covers/') && !normalized.endsWith('/')) {
        coversSizeBytes += parsed.size;
        coverCount += 1;
      }
    }
  } catch {
    // Best-effort inspection for legacy/partial archives
  }
  return { dbSizeBytes, coversSizeBytes, coverCount, manifestSizeBytes };
}

export async function validateBackupArchiveEntries(
  archivePath: string,
  options?: {
    signal?: AbortSignal;
    maxEntries?: number;
    maxUncompressedBytes?: number;
  }
): Promise<{ totalUncompressedBytes: number; entryCount: number }> {
  const maxEntries = options?.maxEntries ?? MAX_RESTORE_ARCHIVE_ENTRIES;
  const maxUncompressedBytes = options?.maxUncompressedBytes ?? MAX_RESTORE_UNCOMPRESSED_BYTES;
  const maxDecompressedBytes = maxUncompressedBytes + TAR_HEADER_OVERHEAD_BYTES;
  // Pipe through a byte-capped gunzip stream into `tar --numeric-owner -tvf -` so crafted
  // gzip decompression bombs abort immediately and PAX uname/gname cannot spoof columns.
  let stdout: string;
  let usedNumericOwner = true;
  try {
    ({ stdout } = await runTarWithGunzipLimit(archivePath, ['--numeric-owner', '-tvf', '-'], {
      signal: options?.signal,
      maxDecompressedBytes,
    }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/unrecognized option|unknown option|illegal option/i.test(msg)) {
      usedNumericOwner = false;
      ({ stdout } = await runTarWithGunzipLimit(archivePath, ['-tvf', '-'], {
        signal: options?.signal,
        maxDecompressedBytes,
      }));
    } else {
      throw err;
    }
  }
  const lines = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error('Backup archive is empty');
  }

  let hasDatabase = false;
  let entryCount = 0;
  let totalUncompressedBytes = 0;
  for (const line of lines) {
    entryCount += 1;
    if (entryCount > maxEntries) {
      throw new Error(`Backup archive exceeds maximum allowed entry count (${maxEntries})`);
    }
    const typeChar = line[0];
    if (typeChar !== '-' && typeChar !== 'd') {
      throw new Error(
        'Backup archive contains unsupported entry type (symlinks/special files are not allowed)'
      );
    }
    const parsed = parseTarVerboseLine(line, usedNumericOwner);
    if (!parsed) {
      throw new Error('Unable to parse backup archive listing');
    }
    const { rawPath, size } = parsed;
    if (typeChar === '-') {
      totalUncompressedBytes += size;
      if (totalUncompressedBytes > maxUncompressedBytes) {
        throw new Error(
          `Backup archive exceeds maximum allowed uncompressed size (${maxUncompressedBytes} bytes)`
        );
      }
    }
    if (rawPath.startsWith('/') || rawPath.includes('\\')) {
      throw new Error(`Unsafe path in backup archive: ${rawPath}`);
    }
    const normalized = normalizeArchiveEntry(rawPath).replace(/\/+$/, '');
    if (!normalized || normalized === '.') continue;
    const segments = normalized.split('/');
    if (segments.some((seg) => seg === '..' || seg === '')) {
      throw new Error(`Unsafe path traversal in backup archive: ${rawPath}`);
    }
    if (normalized === 'audiobooks.sqlite') {
      if (typeChar !== '-') throw new Error('audiobooks.sqlite must be a regular file');
      hasDatabase = true;
      continue;
    }
    if (normalized === 'manifest.json') {
      if (typeChar !== '-') throw new Error('manifest.json must be a regular file');
      continue;
    }
    if (
      normalized === 'covers' ||
      normalized === 'covers/authors' ||
      normalized === 'covers/history' ||
      normalized === 'ebooks'
    ) {
      continue;
    }
    if (normalized.startsWith('ebooks/')) {
      const relEbook = posix.relative('ebooks', normalized);
      const ebookParts = relEbook.split('/').filter(Boolean);
      if (
        ebookParts.length < 1 ||
        ebookParts.length > 2 ||
        ebookParts.some((p) => p.startsWith('.'))
      ) {
        throw new Error(`Unexpected nested ebook path in backup archive: ${rawPath}`);
      }
      if (ebookParts.length === 1 && typeChar !== 'd') {
        throw new Error(`Unexpected file directly under ebooks: ${rawPath}`);
      }
      continue;
    }
    if (normalized.startsWith('covers/authors/')) {
      const relAuthorCover = posix.relative('covers/authors', normalized);
      if (!relAuthorCover || relAuthorCover.includes('/') || relAuthorCover.startsWith('.')) {
        throw new Error(`Unexpected nested author cover path in backup archive: ${rawPath}`);
      }
      continue;
    }
    if (normalized.startsWith('covers/history/')) {
      const relHistory = posix.relative('covers/history', normalized);
      const historyParts = relHistory.split('/').filter(Boolean);
      if (
        historyParts.length < 1 ||
        historyParts.length > 2 ||
        historyParts.some((p) => p.startsWith('.'))
      ) {
        throw new Error(`Unexpected nested cover history path in backup archive: ${rawPath}`);
      }
      if (historyParts.length === 1 && typeChar !== 'd') {
        throw new Error(`Unexpected file directly under covers/history: ${rawPath}`);
      }
      continue;
    }
    if (normalized.startsWith('covers/')) {
      const relCover = posix.relative('covers', normalized);
      if (relCover.includes('/') || relCover.startsWith('.')) {
        throw new Error(`Unexpected nested cover path in backup archive: ${rawPath}`);
      }
      continue;
    }
    throw new Error(`Unexpected file in backup archive: ${rawPath}`);
  }

  if (!hasDatabase) {
    throw new Error('Backup archive is missing audiobooks.sqlite');
  }
  return { totalUncompressedBytes, entryCount };
}
