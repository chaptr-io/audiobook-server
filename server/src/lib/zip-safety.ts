import { inflateRaw, inflateRawSync } from 'node:zlib';
import type { Unzipped } from 'fflate';

export const MAX_ZIP_ENTRIES = 10_000;
export const DEFAULT_MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024; // 64 MiB
export const DEFAULT_MAX_ZIP_TOTAL_BYTES = 250 * 1024 * 1024; // 250 MiB

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LFH_SIGNATURE = 0x04034b50;
const MAX_EOCD_SEARCH_BYTES = 65_557;
const textDecoder = new TextDecoder('utf-8', { fatal: false });

export interface ZipEntryInfo {
  name: string;
  size: number;
  originalSize: number;
  compression: number;
}

export interface SafeUnzipOptions {
  filter?: (file: ZipEntryInfo) => boolean;
  maxEntries?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
}

interface ParsedZipEntry extends ZipEntryInfo {
  localHeaderOffset: number;
  flags: number;
}

function findEocdOffset(data: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, data.byteLength - MAX_EOCD_SEARCH_BYTES);
  for (let i = data.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen <= data.byteLength) {
        return i;
      }
    }
  }
  return -1;
}

function parseCentralDirectory(data: Uint8Array, maxEntries: number): ParsedZipEntry[] {
  if (data.byteLength < 22) {
    throw new Error('Invalid ZIP archive: truncated header');
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const eocdOffset = findEocdOffset(data, view);
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: end of central directory not found');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('Unsupported or oversized ZIP64 archive');
  }
  if (totalEntries > maxEntries) {
    throw new Error(`ZIP archive exceeds maximum entry count (${maxEntries})`);
  }
  if (cdOffset + cdSize > data.byteLength) {
    throw new Error('Invalid ZIP archive: central directory exceeds buffer bounds');
  }

  const entries: ParsedZipEntry[] = [];
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new Error('Invalid ZIP archive: truncated central directory entry');
    }
    if (view.getUint32(cursor, true) !== CD_SIGNATURE) {
      throw new Error('Invalid ZIP archive: corrupt central directory signature');
    }
    const flags = view.getUint16(cursor + 8, true);
    const compression = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const fileNameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const entryEnd = cursor + 46 + fileNameLen + extraLen + commentLen;
    if (entryEnd > data.byteLength) {
      throw new Error('Invalid ZIP archive: central directory entry exceeds buffer bounds');
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      throw new Error('Unsupported ZIP64 entry header');
    }
    if (compressedSize > data.byteLength) {
      throw new Error('Invalid ZIP archive: entry compressed size exceeds archive size');
    }
    if (uncompressedSize === 0 && compression === 8 && compressedSize > 16) {
      throw new Error('Rejected suspicious ZIP entry (spoofed zero uncompressed size)');
    }

    const name = textDecoder.decode(data.subarray(cursor + 46, cursor + 46 + fileNameLen));
    entries.push({
      name,
      size: compressedSize,
      originalSize: uncompressedSize,
      compression,
      localHeaderOffset,
      flags,
    });
    cursor = entryEnd;
  }
  return entries;
}

function locateCompressedPayload(
  data: Uint8Array,
  view: DataView,
  entry: ParsedZipEntry
): Uint8Array {
  const offset = entry.localHeaderOffset;
  if (offset + 30 > data.byteLength || view.getUint32(offset, true) !== LFH_SIGNATURE) {
    throw new Error(`Invalid ZIP local header for entry "${entry.name}"`);
  }
  const nameLen = view.getUint16(offset + 26, true);
  const extraLen = view.getUint16(offset + 28, true);
  const start = offset + 30 + nameLen + extraLen;
  const end = start + entry.size;
  if (end > data.byteLength) {
    throw new Error(`ZIP entry payload out of bounds for "${entry.name}"`);
  }
  return data.subarray(start, end);
}

function checkEntryAndSelect(
  entries: ParsedZipEntry[],
  opts: SafeUnzipOptions | undefined,
  maxEntryBytes: number
): ParsedZipEntry[] {
  const selected: ParsedZipEntry[] = [];
  for (const entry of entries) {
    if (opts?.filter && !opts.filter(entry)) {
      continue;
    }
    if ((entry.flags & 0x1) !== 0) {
      throw new Error(`Encrypted ZIP entries are not supported: "${entry.name}"`);
    }
    if (entry.compression === 8 && entry.size > maxEntryBytes) {
      throw new Error('ZIP entry compressed size exceeds safe limit');
    }
    selected.push(entry);
  }
  return selected;
}

function inflateRawAsync(payload: Uint8Array, maxOutputLength: number): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    inflateRaw(payload, { maxOutputLength }, (err, result) => {
      if (err) reject(err);
      else resolve(result);
    });
  });
}

/**
 * Synchronous, bounded ZIP reader that enforces entry-count limits and uses native
 * `node:zlib` `maxOutputLength` so spoofed `originalSize` headers cannot spin the event loop (`F-15`).
 */
export function safeUnzipSync(data: Uint8Array, opts?: SafeUnzipOptions): Unzipped {
  const maxEntries = opts?.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxEntryBytes = opts?.maxEntryBytes ?? DEFAULT_MAX_ZIP_ENTRY_BYTES;
  const maxTotalBytes = opts?.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  const entries = parseCentralDirectory(data, maxEntries);
  const selected = checkEntryAndSelect(entries, opts, maxEntryBytes);
  const out = Object.create(null) as Unzipped;
  let totalBytes = 0;

  for (const entry of selected) {
    const remaining = maxTotalBytes - totalBytes;
    const limit = Math.min(maxEntryBytes, remaining);
    if (limit < 0) {
      throw new Error('ZIP archive exceeds safe total decompression limit');
    }
    const payload = locateCompressedPayload(data, view, entry);
    let inflated: Uint8Array<ArrayBuffer>;
    if (entry.compression === 0) {
      if (payload.byteLength > limit) {
        throw new Error(`ZIP entry "${entry.name}" exceeds safe size limit`);
      }
      inflated = new Uint8Array(payload);
    } else if (entry.compression === 8) {
      const buf = inflateRawSync(payload, { maxOutputLength: limit });
      inflated = new Uint8Array(buf);
    } else {
      throw new Error(
        `Unsupported ZIP compression method ${entry.compression} for "${entry.name}"`
      );
    }
    totalBytes += inflated.byteLength;
    if (totalBytes > maxTotalBytes) {
      throw new Error('ZIP archive exceeds safe total decompression limit');
    }
    out[entry.name] = inflated;
  }

  return out;
}

/**
 * Asynchronous, bounded ZIP reader backed by libuv `zlib.inflateRaw` with `maxOutputLength` (`F-15`).
 */
export async function safeUnzipAsync(data: Uint8Array, opts?: SafeUnzipOptions): Promise<Unzipped> {
  const maxEntries = opts?.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxEntryBytes = opts?.maxEntryBytes ?? DEFAULT_MAX_ZIP_ENTRY_BYTES;
  const maxTotalBytes = opts?.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  const entries = parseCentralDirectory(data, maxEntries);
  const selected = checkEntryAndSelect(entries, opts, maxEntryBytes);
  const out = Object.create(null) as Unzipped;
  let totalBytes = 0;

  for (const entry of selected) {
    const remaining = maxTotalBytes - totalBytes;
    const limit = Math.min(maxEntryBytes, remaining);
    if (limit < 0) {
      throw new Error('ZIP archive exceeds safe total decompression limit');
    }
    const payload = locateCompressedPayload(data, view, entry);
    let inflated: Uint8Array<ArrayBuffer>;
    if (entry.compression === 0) {
      if (payload.byteLength > limit) {
        throw new Error(`ZIP entry "${entry.name}" exceeds safe size limit`);
      }
      inflated = new Uint8Array(payload);
    } else if (entry.compression === 8) {
      const buf = await inflateRawAsync(payload, limit);
      inflated = new Uint8Array(buf);
    } else {
      throw new Error(
        `Unsupported ZIP compression method ${entry.compression} for "${entry.name}"`
      );
    }
    totalBytes += inflated.byteLength;
    if (totalBytes > maxTotalBytes) {
      throw new Error('ZIP archive exceeds safe total decompression limit');
    }
    out[entry.name] = inflated;
  }

  return out;
}
