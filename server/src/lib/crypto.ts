import { randomBytes, randomUUID } from 'node:crypto';
import { open, type FileHandle } from 'node:fs/promises';

const CHUNK_SIZE = 64 * 1024; // 64 KB

function createFingerprintAbortError(): Error {
  const err = new Error('Fingerprint aborted');
  err.name = 'AbortError';
  return err;
}

async function readExactAt(
  fh: FileHandle,
  buf: Uint8Array,
  length: number,
  position: number
): Promise<number> {
  let total = 0;
  while (total < length) {
    const { bytesRead } = await fh.read(buf, total, length - total, position + total);
    if (bytesRead <= 0) break;
    total += bytesRead;
  }
  return total;
}

export function generateId(): string {
  return randomUUID();
}

export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256Hex(input: string | Uint8Array): string {
  const hasher = new Bun.CryptoHasher('sha256');
  hasher.update(input);
  return hasher.digest('hex');
}

/**
 * Fast partial content fingerprint: SHA-256 of (size + first 64KB + middle 64KB + last 64KB).
 * Uses a single open file handle with concurrent positional reads (minimizing SMB open/close
 * round-trips) while producing byte-identical hashes to uniquely identify moved/renamed tracks.
 */
export async function computeFileFingerprint(
  filePath: string,
  sizeBytes?: number,
  signal?: AbortSignal
): Promise<string> {
  if (signal?.aborted) {
    throw createFingerprintAbortError();
  }

  let fh: FileHandle | null = null;
  try {
    fh = await open(filePath, 'r');
    if (signal?.aborted) {
      throw createFingerprintAbortError();
    }

    const size = sizeBytes ?? (await fh.stat()).size;
    const hasher = new Bun.CryptoHasher('sha256');
    hasher.update(`v1:${size}:`);

    if (size <= 0) {
      return hasher.digest('hex');
    }

    if (size <= CHUNK_SIZE * 3) {
      const buf = new Uint8Array(size);
      const got = await readExactAt(fh, buf, size, 0);
      if (signal?.aborted) {
        throw createFingerprintAbortError();
      }
      hasher.update(got === size ? buf : buf.subarray(0, got));
    } else {
      const midStart = Math.floor((size - CHUNK_SIZE) / 2);
      const first = new Uint8Array(CHUNK_SIZE);
      const middle = new Uint8Array(CHUNK_SIZE);
      const last = new Uint8Array(CHUNK_SIZE);

      const [gotFirst, gotMiddle, gotLast] = await Promise.all([
        readExactAt(fh, first, CHUNK_SIZE, 0),
        readExactAt(fh, middle, CHUNK_SIZE, midStart),
        readExactAt(fh, last, CHUNK_SIZE, size - CHUNK_SIZE),
      ]);

      if (signal?.aborted) {
        throw createFingerprintAbortError();
      }

      hasher.update(gotFirst === CHUNK_SIZE ? first : first.subarray(0, gotFirst));
      hasher.update(gotMiddle === CHUNK_SIZE ? middle : middle.subarray(0, gotMiddle));
      hasher.update(gotLast === CHUNK_SIZE ? last : last.subarray(0, gotLast));
    }

    return hasher.digest('hex');
  } finally {
    if (fh !== null) {
      try {
        await fh.close();
      } catch {
        // ignore close error
      }
    }
  }
}
