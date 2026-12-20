import { type FileHandle, open } from 'node:fs/promises';

const MAX_MP4_META_BYTES = 32 * 1024 * 1024; // 32 MB safety limit
const MAX_BOX_ITERATIONS = 4096;

export type Mp4CoverExtractionResult =
  | { status: 'found'; bytes: Uint8Array }
  | { status: 'fallback' };

interface Mp4Box {
  type: string;
  offset: number;
  payloadStart: number;
  end: number;
  size: number;
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset]! << 24) >>> 0) +
    (buf[offset + 1]! << 16) +
    (buf[offset + 2]! << 8) +
    buf[offset + 3]!
  );
}

function readUint64BE(buf: Uint8Array, offset: number): number {
  const hi = readUint32BE(buf, offset);
  const lo = readUint32BE(buf, offset + 4);
  return hi * 4294967296 + lo;
}

function readFourCC(buf: Uint8Array, offset: number): string {
  return String.fromCharCode(buf[offset]!, buf[offset + 1]!, buf[offset + 2]!, buf[offset + 3]!);
}

function isPrintableFourCC(buf: Uint8Array, offset: number): boolean {
  if (offset + 4 > buf.length) return false;
  for (let i = 0; i < 4; i++) {
    const b = buf[offset + i]!;
    // Allow printable ASCII and Apple/iTunes copyright-symbol box types (0xA9, e.g. ©nam)
    const isAscii = b >= 0x20 && b <= 0x7e;
    const isCopyrightPrefix = i === 0 && b === 0xa9;
    if (!isAscii && !isCopyrightPrefix) return false;
  }
  return true;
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

function parseBoxHeader(
  headerBuf: Uint8Array,
  headerAvailable: number,
  offset: number,
  parentEnd: number
): Mp4Box | null {
  if (headerAvailable < 8 || offset + 8 > parentEnd) return null;

  const size32 = readUint32BE(headerBuf, 0);
  const type = readFourCC(headerBuf, 4);

  let headerSize = 8;
  let boxSize = size32;

  if (size32 === 0) {
    boxSize = parentEnd - offset;
  } else if (size32 === 1) {
    if (headerAvailable < 16 || offset + 16 > parentEnd) return null;
    headerSize = 16;
    boxSize = readUint64BE(headerBuf, 8);
    if (!Number.isSafeInteger(boxSize)) return null;
  }

  if (boxSize < headerSize) return null;
  const end = offset + boxSize;
  if (!Number.isSafeInteger(end) || end > parentEnd) return null;

  let payloadStart = offset + headerSize;
  if (type === 'uuid') {
    if (payloadStart + 16 > end) return null;
    payloadStart += 16;
  }

  return { type, offset, payloadStart, end, size: boxSize };
}

async function readBoxHeaderFromFile(
  fh: FileHandle,
  offset: number,
  parentEnd: number,
  headerBuf: Uint8Array
): Promise<Mp4Box | null> {
  const toRead = Math.min(16, parentEnd - offset);
  if (toRead < 8) return null;
  const got = await readExactAt(fh, headerBuf, toRead, offset);
  return parseBoxHeader(headerBuf, got, offset, parentEnd);
}

function readBoxHeaderFromBuffer(
  buf: Uint8Array,
  offset: number,
  parentEnd: number
): Mp4Box | null {
  const avail = Math.min(16, parentEnd - offset);
  if (avail < 8) return null;
  return parseBoxHeader(buf.subarray(offset, offset + avail), avail, offset, parentEnd);
}

async function findChildBoxInFile(
  fh: FileHandle,
  start: number,
  end: number,
  targetTypes: readonly string[],
  signal?: AbortSignal
): Promise<Mp4Box | null> {
  const headerBuf = new Uint8Array(16);
  let offset = start;

  for (let i = 0; i < MAX_BOX_ITERATIONS && offset + 8 <= end; i++) {
    if (signal?.aborted) return null;
    const box = await readBoxHeaderFromFile(fh, offset, end, headerBuf);
    if (!box) break;
    if (targetTypes.includes(box.type)) {
      return box;
    }
    if (box.end <= offset) break;
    offset = box.end;
  }

  return null;
}

function isPlausibleChildBoxInBuffer(buf: Uint8Array, offset: number, end: number): boolean {
  const hdr = readBoxHeaderFromBuffer(buf, offset, end);
  if (!hdr) return false;
  if (!isPrintableFourCC(buf, offset + 4)) return false;
  if (hdr.end === end) return true;
  if (hdr.end + 8 > end) {
    // Allow 1-7 bytes of trailing zero padding after the final child box
    for (let i = hdr.end; i < end; i++) {
      if (buf[i] !== 0x00) return false;
    }
    return true;
  }
  return isPrintableFourCC(buf, hdr.end + 4);
}

function looksLikeImageBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }
  // GIF: GIF8
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return true;
  }
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return true;
  return false;
}

/**
 * Parses an already-loaded `meta` box payload buffer to extract raw cover art bytes
 * from `meta -> ilst -> covr -> data`.
 */
export function extractCoverFromMetaPayload(metaPayload: Uint8Array): Uint8Array | null {
  const end = metaPayload.byteLength;
  if (end < 8) return null;

  // Standard ISO BMFF `meta` is a FullBox (4-byte version + flags prefix before child boxes).
  // Legacy QuickTime files omit those 4 bytes and begin directly with child boxes.
  let childStart = -1;
  if (end >= 12 && isPlausibleChildBoxInBuffer(metaPayload, 4, end)) {
    childStart = 4;
  } else if (isPlausibleChildBoxInBuffer(metaPayload, 0, end)) {
    childStart = 0;
  } else {
    return null;
  }

  // Find `ilst` child inside `meta`
  let ilst: Mp4Box | null = null;
  let offset = childStart;
  for (let i = 0; i < MAX_BOX_ITERATIONS && offset + 8 <= end; i++) {
    const box = readBoxHeaderFromBuffer(metaPayload, offset, end);
    if (!box) break;
    if (box.type === 'ilst') {
      ilst = box;
      break;
    }
    if (box.end <= offset) break;
    offset = box.end;
  }
  if (!ilst) return null;

  // Find `covr` child inside `ilst`
  let covr: Mp4Box | null = null;
  offset = ilst.payloadStart;
  for (let i = 0; i < MAX_BOX_ITERATIONS && offset + 8 <= ilst.end; i++) {
    const box = readBoxHeaderFromBuffer(metaPayload, offset, ilst.end);
    if (!box) break;
    if (box.type === 'covr') {
      covr = box;
      break;
    }
    if (box.end <= offset) break;
    offset = box.end;
  }
  if (!covr) return null;

  // Extract raw image bytes from `data` atom(s) inside `covr`
  let fallbackCandidate: Uint8Array | null = null;
  offset = covr.payloadStart;
  for (let i = 0; i < MAX_BOX_ITERATIONS && offset + 8 <= covr.end; i++) {
    const box = readBoxHeaderFromBuffer(metaPayload, offset, covr.end);
    if (!box) break;
    if (box.type === 'data') {
      // iTunes `data` atom payload: 4-byte type indicator + 4-byte locale + raw bytes
      const dataStart = box.payloadStart + 8;
      if (dataStart < box.end) {
        const imgView = metaPayload.subarray(dataStart, box.end);
        // Require recognizable image magic bytes so corrupt data atoms fall through to next atom or ffmpeg
        if (!looksLikeImageBytes(imgView)) {
          if (box.end <= offset) break;
          offset = box.end;
          continue;
        }
        const dataType = readUint32BE(metaPayload, box.payloadStart) & 0x00ffffff;
        if (dataType === 13 || dataType === 14) {
          return imgView.slice();
        }
        if (!fallbackCandidate) {
          fallbackCandidate = imgView.slice();
        }
      }
    }
    if (box.end <= offset) break;
    offset = box.end;
  }

  return fallbackCandidate;
}

/**
 * Extracts raw untouched embedded cover art bytes directly from an MP4/M4B/M4A container's
 * `moov -> udta -> meta -> ilst -> covr -> data` atom without spawning ffmpeg or reading
 * the `mdat` audio payload.
 *
 * Returns `{ status: 'found', bytes }` on success, or `{ status: 'fallback' }` so callers
 * can safely fall back to ffmpeg for unusual containers (e.g., video-track attached pictures).
 */
export async function readMp4CoverBytes(
  filePath: string,
  signal?: AbortSignal
): Promise<Mp4CoverExtractionResult> {
  if (signal?.aborted) {
    return { status: 'fallback' };
  }

  let fh: FileHandle | null = null;
  try {
    fh = await open(filePath, 'r');
    const st = await fh.stat();
    const fileSize = st.size;
    if (fileSize < 16) {
      return { status: 'fallback' };
    }

    // 1. Walk top-level boxes, seeking directly over `mdat` to locate `moov`
    const moov = await findChildBoxInFile(fh, 0, fileSize, ['moov'], signal);
    if (!moov || signal?.aborted) {
      return { status: 'fallback' };
    }

    // 2. Walk `moov` children (seeking past large `trak` sample tables) to find `udta` or `meta`
    let metaBox: Mp4Box | null = null;
    const moovHeaderBuf = new Uint8Array(16);
    let offset = moov.payloadStart;
    for (let i = 0; i < MAX_BOX_ITERATIONS && offset + 8 <= moov.end; i++) {
      if (signal?.aborted) return { status: 'fallback' };
      const child = await readBoxHeaderFromFile(fh, offset, moov.end, moovHeaderBuf);
      if (!child) break;
      if (child.type === 'udta') {
        const udtaMeta = await findChildBoxInFile(
          fh,
          child.payloadStart,
          child.end,
          ['meta'],
          signal
        );
        if (udtaMeta) {
          metaBox = udtaMeta;
          break;
        }
      } else if (child.type === 'meta' && !metaBox) {
        metaBox = child;
      }
      if (child.end <= offset) break;
      offset = child.end;
    }

    if (!metaBox || signal?.aborted) {
      return { status: 'fallback' };
    }

    const metaPayloadSize = metaBox.end - metaBox.payloadStart;
    if (metaPayloadSize <= 8 || metaPayloadSize > MAX_MP4_META_BYTES) {
      return { status: 'fallback' };
    }

    // 3. Read the entire `meta` payload in a single contiguous read and parse in memory
    const metaPayload = new Uint8Array(metaPayloadSize);
    const bytesRead = await readExactAt(fh, metaPayload, metaPayloadSize, metaBox.payloadStart);
    if (bytesRead < metaPayloadSize || signal?.aborted) {
      return { status: 'fallback' };
    }

    const coverBytes = extractCoverFromMetaPayload(metaPayload);
    if (coverBytes && coverBytes.byteLength > 0) {
      return { status: 'found', bytes: coverBytes };
    }

    return { status: 'fallback' };
  } catch {
    return { status: 'fallback' };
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
