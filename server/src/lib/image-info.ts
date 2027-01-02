import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { createConcurrencyLimiter } from './concurrency';
import { FFMPEG_FILE_PROTOCOL_ARGS } from './ffmpeg-safety';
import { MEDIA_PRIORITY_BACKGROUND, mediaSubprocessLimiter } from './media-concurrency';
import { readId3v2CoverBytesAsync } from './id3v2';
import { readMp4CoverBytes } from './mp4';
import { BodyTooLargeError, readStreamWithLimit } from './read-body';
import { FFMPEG_SINGLE_THREAD_ARGS, killSubprocessWithEscalation } from './spawn-utils';

const MAX_EMBEDDED_COVER_EXTRACT_BYTES = 25 * 1024 * 1024; // 25 MiB
const embeddedCoverExtractLimiter = createConcurrencyLimiter(4);

export interface CoverImageInfo {
  exists: boolean;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  format: string | null;
  mimeType: string | null;
  sha256: string | null;
  filename: string | null;
  url: string | null;
}

export interface ParsedImageMeta {
  width: number | null;
  height: number | null;
  sizeBytes: number;
  format: string | null;
  mimeType: string | null;
  sha256: string;
}

export function imageExtFromMime(
  mimeType: string | null | undefined
): '.jpg' | '.png' | '.webp' | null {
  const normalized = mimeType?.split(';')[0]?.trim().toLowerCase();
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return '.jpg';
  if (normalized === 'image/png') return '.png';
  if (normalized === 'image/webp') return '.webp';
  return null;
}

import { AUDIO_EXTENSIONS } from './audio-formats';
import { isStandaloneFileBook } from './series-folder';

const COVER_CANDIDATE_NAMES = [
  'cover.jpg',
  'cover.jpeg',
  'cover.png',
  'cover.webp',
  'folder.jpg',
  'folder.jpeg',
  'folder.png',
  'folder.webp',
] as const;
const STANDALONE_COVER_EXTS = ['.jpg', '.jpeg', '.png', '.webp'] as const;

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;

  while (offset + 4 <= bytes.length) {
    // Skip any 0xFF padding bytes
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) break;
    const marker = bytes[offset]!;
    offset++;

    // Standalone markers without length
    if (
      marker === 0xd8 ||
      marker === 0xd9 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue;
    }

    if (offset + 2 > bytes.length) break;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2 || offset + segLen > bytes.length) break;

    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof && offset + 7 <= bytes.length) {
      const height = view.getUint16(offset + 3, false);
      const width = view.getUint16(offset + 5, false);
      if (width > 0 && height > 0) {
        return { width, height };
      }
      return null;
    }

    offset += segLen;
  }

  return null;
}

function parseWebpDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  const riff = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  const webp = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
  if (riff !== 'RIFF' || webp !== 'WEBP') return null;

  const chunk = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (chunk === 'VP8X' && bytes.length >= 30) {
    const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
    const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
    return { width, height };
  }
  if (chunk === 'VP8 ' && bytes.length >= 30) {
    const width = view.getUint16(26, true) & 0x3fff;
    const height = view.getUint16(28, true) & 0x3fff;
    return { width, height };
  }
  if (chunk === 'VP8L' && bytes.length >= 25) {
    const bits = view.getUint32(21, true);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { width, height };
  }
  return null;
}

function parseGifDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 10) return null;
  const header = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!);
  if (header !== 'GIF') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint16(6, true),
    height: view.getUint16(8, true),
  };
}

export function inspectImageBytes(bytes: Uint8Array): ParsedImageMeta {
  const hasher = new Bun.CryptoHasher('sha256');
  hasher.update(bytes);
  const sha256 = hasher.digest('hex');

  const png = parsePngDimensions(bytes);
  if (png) {
    return {
      width: png.width,
      height: png.height,
      sizeBytes: bytes.byteLength,
      format: 'PNG',
      mimeType: 'image/png',
      sha256,
    };
  }

  const jpeg = parseJpegDimensions(bytes);
  if (jpeg) {
    return {
      width: jpeg.width,
      height: jpeg.height,
      sizeBytes: bytes.byteLength,
      format: 'JPEG',
      mimeType: 'image/jpeg',
      sha256,
    };
  }

  const webp = parseWebpDimensions(bytes);
  if (webp) {
    return {
      width: webp.width,
      height: webp.height,
      sizeBytes: bytes.byteLength,
      format: 'WebP',
      mimeType: 'image/webp',
      sha256,
    };
  }

  const gif = parseGifDimensions(bytes);
  if (gif) {
    return {
      width: gif.width,
      height: gif.height,
      sizeBytes: bytes.byteLength,
      format: 'GIF',
      mimeType: 'image/gif',
      sha256,
    };
  }

  return {
    width: null,
    height: null,
    sizeBytes: bytes.byteLength,
    format: null,
    mimeType: null,
    sha256,
  };
}

export function inspectImageFile(filePath: string): ParsedImageMeta | null {
  if (!existsSync(filePath)) return null;
  try {
    const bytes = new Uint8Array(readFileSync(filePath));
    if (bytes.byteLength === 0) return null;
    return inspectImageBytes(bytes);
  } catch {
    return null;
  }
}

export async function inspectImageFileAsync(filePath: string): Promise<ParsedImageMeta | null> {
  try {
    const file = Bun.file(filePath);
    if (!(await file.exists())) return null;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength === 0) return null;
    return inspectImageBytes(bytes);
  } catch {
    return null;
  }
}

import { isInsideRoot } from './path-safety';

/**
 * Finds an existing sidecar cover image alongside a book (folder cover.jpg/png/webp
 * or standalone <stem>.jpg/png/webp).
 */
export function findExistingSidecarCoverPath(
  audiobooksDir: string,
  bookRelativePath: string
): string | null {
  const absBookPath = resolve(audiobooksDir, bookRelativePath);
  if (!isInsideRoot(audiobooksDir, absBookPath)) return null;
  const ext = extname(bookRelativePath).toLowerCase();
  const isFileBook =
    AUDIO_EXTENSIONS.has(ext) && isStandaloneFileBook(bookRelativePath, { absBookPath });

  if (isFileBook) {
    const dir = dirname(absBookPath);
    const stem = basename(absBookPath, extname(absBookPath));
    for (const imgExt of STANDALONE_COVER_EXTS) {
      const candidate = join(dir, `${stem}${imgExt}`);
      if (isInsideRoot(audiobooksDir, candidate) && existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  for (const name of COVER_CANDIDATE_NAMES) {
    const candidate = join(absBookPath, name);
    if (isInsideRoot(audiobooksDir, candidate) && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Extracts raw untouched embedded cover bytes from an audio file.
 * - For MP3 files, reads the ID3v2 APIC frame directly from the header without spawning ffmpeg.
 * - For M4B/M4A files, walks MP4 container boxes directly (seeking past `mdat`) to extract the
 *   `moov -> udta -> meta -> ilst -> covr -> data` atom without spawning ffmpeg.
 * - Falls back to ffmpeg stream copy for other formats or uncommon container layouts.
 */
export async function extractEmbeddedCoverBytes(
  audioAbsPath: string,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  if (signal?.aborted) return null;

  const ext = extname(audioAbsPath).toLowerCase();
  if (ext === '.mp3') {
    const direct = await readId3v2CoverBytesAsync(audioAbsPath);
    if (direct.status === 'found') {
      return direct.bytes;
    }
    if (direct.status === 'none') {
      return null;
    }
  } else if (ext === '.m4b' || ext === '.m4a' || ext === '.mp4') {
    const mp4Direct = await readMp4CoverBytes(audioAbsPath, signal);
    if (mp4Direct.status === 'found') {
      return mp4Direct.bytes;
    }
  }

  if (signal?.aborted) return null;

  return embeddedCoverExtractLimiter.run(
    () =>
      mediaSubprocessLimiter.run(
        async () => {
          if (signal?.aborted) return null;
          const proc = Bun.spawn(
            [
              'ffmpeg',
              '-nostdin',
              '-v',
              'error',
              ...FFMPEG_SINGLE_THREAD_ARGS,
              ...FFMPEG_FILE_PROTOCOL_ARGS,
              '-i',
              audioAbsPath,
              '-map',
              '0:v:0',
              '-an',
              '-frames:v',
              '1',
              '-c:v',
              'copy',
              '-f',
              'image2pipe',
              'pipe:1',
            ],
            {
              stdout: 'pipe',
              stderr: 'ignore',
            }
          );

          let timedOut = false;
          let oversized = false;
          let clearKillEscalation: () => void = () => {};
          let terminated = false;
          const terminateProc = () => {
            if (!terminated) {
              terminated = true;
              clearKillEscalation = killSubprocessWithEscalation(proc, 2_000);
            }
          };
          const onAbort = () => {
            terminateProc();
          };
          const timeout = setTimeout(() => {
            timedOut = true;
            terminateProc();
          }, 30_000);
          timeout.unref?.();

          signal?.addEventListener('abort', onAbort, { once: true });
          if (signal?.aborted) onAbort();

          let bytes: Uint8Array | null = null;
          let exitCode = -1;
          try {
            const [outRes, exitRes] = await Promise.allSettled([
              readStreamWithLimit(proc.stdout, MAX_EMBEDDED_COVER_EXTRACT_BYTES, signal).catch(
                (err) => {
                  if (err instanceof BodyTooLargeError) {
                    oversized = true;
                    terminateProc();
                    return null;
                  }
                  return null;
                }
              ),
              proc.exited,
            ]);
            bytes = outRes.status === 'fulfilled' ? outRes.value : null;
            exitCode = exitRes.status === 'fulfilled' ? exitRes.value : -1;
          } finally {
            clearTimeout(timeout);
            clearKillEscalation();
            signal?.removeEventListener('abort', onAbort);
          }

          if (
            signal?.aborted ||
            timedOut ||
            oversized ||
            exitCode !== 0 ||
            !bytes ||
            bytes.byteLength === 0
          ) {
            return null;
          }
          return bytes;
        },
        signal,
        MEDIA_PRIORITY_BACKGROUND
      ),
    signal
  );
}
