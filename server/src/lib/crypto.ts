import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { type FileHandle, open } from 'node:fs/promises';

const CHUNK_SIZE = 64 * 1024; // 64 KB
const SECRET_ENCRYPTION_VERSION = 'v1';
const SECRET_ENCRYPTION_SALT = 'audiobook-server-secret-v1';

function deriveAes256Key(masterSecret: string, purpose: string): Buffer {
  return createHash('sha256')
    .update(`${SECRET_ENCRYPTION_SALT}:${purpose}:${masterSecret}`)
    .digest();
}

/**
 * Encrypts a secret string with AES-256-GCM using a key derived from `masterSecret`.
 * Format: `v1:<iv_b64url>:<authTag_b64url>:<ciphertext_b64url>`.
 */
export function encryptSecret(
  plaintext: string,
  masterSecret: string,
  purpose = 'default'
): string {
  const key = deriveAes256Key(masterSecret, purpose);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    SECRET_ENCRYPTION_VERSION,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join(':');
}

/**
 * Decrypts a secret produced by `encryptSecret`. Throws if tampered or wrong key.
 */
export function decryptSecret(encoded: string, masterSecret: string, purpose = 'default'): string {
  const parts = encoded.split(':');
  if (parts.length !== 4 || parts[0] !== SECRET_ENCRYPTION_VERSION) {
    throw new Error('Invalid encrypted secret format');
  }
  const iv = Buffer.from(parts[1]!, 'base64url');
  const authTag = Buffer.from(parts[2]!, 'base64url');
  const ciphertext = Buffer.from(parts[3]!, 'base64url');
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('Invalid encrypted secret parameters');
  }
  const key = deriveAes256Key(masterSecret, purpose);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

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
