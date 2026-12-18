import { createReadStream, type ReadStream, statSync } from 'node:fs';
import { crc32 as nativeCrc32 } from 'node:zlib';

export interface ZipStreamEntry {
  /** Archive-internal POSIX path (e.g. "My Book/01.mp3"). */
  archivePath: string;
  /** Absolute path to the source file on disk. */
  absPath: string;
  /** File size in bytes (pre-checked). */
  sizeBytes?: number;
  /** File modification time in ms. */
  mtimeMs?: number;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function updateCrc32(crc: number, chunk: Uint8Array): number {
  if (typeof nativeCrc32 === 'function') {
    return nativeCrc32(chunk, crc) >>> 0;
  }
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < chunk.length; i++) {
    c = CRC32_TABLE[(c ^ chunk[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(mtimeMs: number): { dosTime: number; dosDate: number } {
  const d = new Date(mtimeMs);
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

const MAX_UINT32 = 0xffffffff;
const MAX_UINT16 = 0xffff;
const TEXT_ENCODER = new TextEncoder();

interface WrittenEntryMeta {
  nameBytes: Uint8Array;
  dosTime: number;
  dosDate: number;
  crc32: number;
  size: bigint;
  localHeaderOffset: bigint;
}

/**
 * Sanitizes a segment (e.g. a book title or filename) for safe use inside a ZIP archive path.
 */
export function sanitizeZipSegment(raw: string, fallback = 'audiobook'): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\.+$/, '');
  return cleaned.length > 0 ? cleaned.slice(0, 120) : fallback;
}

/**
 * Streams a valid store-mode (uncompressed, method 0) ZIP archive from disk files without
 * buffering entire files into memory. Uses pull-based backpressure and destroys open file
 * streams immediately upon cancellation or abort. Supports UTF-8 filenames, data descriptors,
 * and ZIP64 for archives/files exceeding 4 GiB.
 */
export function createStoreZipStream(
  entries: ZipStreamEntry[],
  options?: { signal?: AbortSignal }
): ReadableStream<Uint8Array> {
  const prepared = entries.map((e) => {
    const stat = e.sizeBytes !== undefined && e.mtimeMs !== undefined ? null : statSync(e.absPath);
    const size = BigInt(e.sizeBytes ?? stat!.size);
    const mtimeMs = e.mtimeMs ?? stat!.mtimeMs;
    const normalizedPath = e.archivePath.replace(/\\/g, '/').replace(/^\/+/, '');
    return {
      absPath: e.absPath,
      nameBytes: TEXT_ENCODER.encode(normalizedPath),
      size,
      mtimeMs,
    };
  });

  const externalSignal = options?.signal;
  let activeFileStream: ReadStream | null = null;
  let cancelled = Boolean(externalSignal?.aborted);

  const destroyActiveFileStream = () => {
    if (activeFileStream) {
      activeFileStream.destroy();
      activeFileStream = null;
    }
  };

  const onAbort = () => {
    cancelled = true;
    destroyActiveFileStream();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onAbort();
    } else {
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
  }

  async function* generateZipChunks(): AsyncGenerator<Uint8Array, void, unknown> {
    let offset = 0n;
    const written: WrittenEntryMeta[] = [];

    try {
      for (const item of prepared) {
        if (cancelled) return;
        const { dosTime, dosDate } = toDosTimeDate(item.mtimeMs);
        const useZip64Size = item.size >= BigInt(MAX_UINT32);
        const localHeaderOffset = offset;

        // Local file header (30 bytes + filename + optional 20-byte ZIP64 extra)
        const extraLen = useZip64Size ? 20 : 0;
        const localHeader = new Uint8Array(30 + item.nameBytes.length + extraLen);
        const lv = new DataView(localHeader.buffer);
        lv.setUint32(0, 0x04034b50, true); // signature
        lv.setUint16(4, useZip64Size ? 45 : 20, true); // version needed
        lv.setUint16(6, 0x0808, true); // bit 3 (data descriptor) + bit 11 (UTF-8)
        lv.setUint16(8, 0, true); // compression method: 0 (store)
        lv.setUint16(10, dosTime, true);
        lv.setUint16(12, dosDate, true);
        lv.setUint32(14, 0, true); // crc32 in data descriptor
        lv.setUint32(18, useZip64Size ? MAX_UINT32 : 0, true); // compressed size
        lv.setUint32(22, useZip64Size ? MAX_UINT32 : 0, true); // uncompressed size
        lv.setUint16(26, item.nameBytes.length, true);
        lv.setUint16(28, extraLen, true);
        localHeader.set(item.nameBytes, 30);

        if (useZip64Size) {
          const exOffset = 30 + item.nameBytes.length;
          lv.setUint16(exOffset, 0x0001, true); // ZIP64 extra ID
          lv.setUint16(exOffset + 2, 16, true); // size of extra payload
          lv.setBigUint64(exOffset + 4, 0n, true);
          lv.setBigUint64(exOffset + 12, 0n, true);
        }

        offset += BigInt(localHeader.byteLength);
        yield localHeader;

        // Stream file contents & compute CRC-32 + exact byte count
        let crc = 0;
        let bytesWritten = 0n;
        const fileStream = createReadStream(item.absPath, { highWaterMark: 256 * 1024 });
        activeFileStream = fileStream;
        try {
          for await (const rawChunk of fileStream) {
            if (cancelled) return;
            const chunk =
              rawChunk instanceof Uint8Array
                ? rawChunk
                : new Uint8Array(Buffer.from(rawChunk as string));
            crc = updateCrc32(crc, chunk);
            bytesWritten += BigInt(chunk.byteLength);
            offset += BigInt(chunk.byteLength);
            yield chunk;
          }
        } finally {
          if (activeFileStream === fileStream) {
            activeFileStream = null;
          }
          fileStream.destroy();
        }

        if (cancelled) return;

        // Data descriptor
        if (useZip64Size) {
          const dd = new Uint8Array(24);
          const dv = new DataView(dd.buffer);
          dv.setUint32(0, 0x08074b50, true);
          dv.setUint32(4, crc, true);
          dv.setBigUint64(8, bytesWritten, true);
          dv.setBigUint64(16, bytesWritten, true);
          offset += BigInt(dd.byteLength);
          yield dd;
        } else {
          const dd = new Uint8Array(16);
          const dv = new DataView(dd.buffer);
          dv.setUint32(0, 0x08074b50, true);
          dv.setUint32(4, crc, true);
          dv.setUint32(8, Number(bytesWritten), true);
          dv.setUint32(12, Number(bytesWritten), true);
          offset += BigInt(dd.byteLength);
          yield dd;
        }

        written.push({
          nameBytes: item.nameBytes,
          dosTime,
          dosDate,
          crc32: crc,
          size: bytesWritten,
          localHeaderOffset,
        });
      }

      if (cancelled) return;

      // Central directory
      const cdStartOffset = offset;
      for (const meta of written) {
        if (cancelled) return;
        const needSize64 = meta.size >= BigInt(MAX_UINT32);
        const needOffset64 = meta.localHeaderOffset >= BigInt(MAX_UINT32);
        const zip64Fields: bigint[] = [];
        if (needSize64) {
          zip64Fields.push(meta.size, meta.size);
        }
        if (needOffset64) {
          zip64Fields.push(meta.localHeaderOffset);
        }
        const extraLen = zip64Fields.length > 0 ? 4 + zip64Fields.length * 8 : 0;
        const cd = new Uint8Array(46 + meta.nameBytes.length + extraLen);
        const cv = new DataView(cd.buffer);
        cv.setUint32(0, 0x02014b50, true); // central dir signature
        cv.setUint16(4, needSize64 || needOffset64 ? 45 : 20, true); // version made by
        cv.setUint16(6, needSize64 || needOffset64 ? 45 : 20, true); // version needed
        cv.setUint16(8, 0x0808, true); // flags
        cv.setUint16(10, 0, true); // method: store
        cv.setUint16(12, meta.dosTime, true);
        cv.setUint16(14, meta.dosDate, true);
        cv.setUint32(16, meta.crc32, true);
        cv.setUint32(20, needSize64 ? MAX_UINT32 : Number(meta.size), true);
        cv.setUint32(24, needSize64 ? MAX_UINT32 : Number(meta.size), true);
        cv.setUint16(28, meta.nameBytes.length, true);
        cv.setUint16(30, extraLen, true);
        cv.setUint16(32, 0, true); // comment length
        cv.setUint16(34, 0, true); // disk number start
        cv.setUint16(36, 0, true); // internal attrs
        cv.setUint32(38, 0, true); // external attrs
        cv.setUint32(42, needOffset64 ? MAX_UINT32 : Number(meta.localHeaderOffset), true);
        cd.set(meta.nameBytes, 46);

        if (zip64Fields.length > 0) {
          let exPos = 46 + meta.nameBytes.length;
          cv.setUint16(exPos, 0x0001, true);
          cv.setUint16(exPos + 2, zip64Fields.length * 8, true);
          exPos += 4;
          for (const val of zip64Fields) {
            cv.setBigUint64(exPos, val, true);
            exPos += 8;
          }
        }

        offset += BigInt(cd.byteLength);
        yield cd;
      }

      const cdSize = offset - cdStartOffset;
      const entryCount = BigInt(written.length);
      const needZip64Eocd =
        entryCount >= BigInt(MAX_UINT16) ||
        cdSize >= BigInt(MAX_UINT32) ||
        cdStartOffset >= BigInt(MAX_UINT32);

      if (needZip64Eocd) {
        const zip64EocdOffset = offset;
        // ZIP64 End of Central Directory Record (56 bytes)
        const z64Eocd = new Uint8Array(56);
        const zv = new DataView(z64Eocd.buffer);
        zv.setUint32(0, 0x06064b50, true);
        zv.setBigUint64(4, 44n, true); // size of remaining record
        zv.setUint16(12, 45, true); // version made by
        zv.setUint16(14, 45, true); // version needed
        zv.setUint32(16, 0, true); // disk number
        zv.setUint32(20, 0, true); // disk with start of cd
        zv.setBigUint64(24, entryCount, true);
        zv.setBigUint64(32, entryCount, true);
        zv.setBigUint64(40, cdSize, true);
        zv.setBigUint64(48, cdStartOffset, true);
        offset += BigInt(z64Eocd.byteLength);
        yield z64Eocd;

        // ZIP64 End of Central Directory Locator (20 bytes)
        const z64Loc = new Uint8Array(20);
        const lv = new DataView(z64Loc.buffer);
        lv.setUint32(0, 0x07064b50, true);
        lv.setUint32(4, 0, true);
        lv.setBigUint64(8, zip64EocdOffset, true);
        lv.setUint32(16, 1, true);
        offset += BigInt(z64Loc.byteLength);
        yield z64Loc;
      }

      // End of Central Directory Record (22 bytes)
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, entryCount >= BigInt(MAX_UINT16) ? MAX_UINT16 : Number(entryCount), true);
      ev.setUint16(10, entryCount >= BigInt(MAX_UINT16) ? MAX_UINT16 : Number(entryCount), true);
      ev.setUint32(12, cdSize >= BigInt(MAX_UINT32) ? MAX_UINT32 : Number(cdSize), true);
      ev.setUint32(
        16,
        cdStartOffset >= BigInt(MAX_UINT32) ? MAX_UINT32 : Number(cdStartOffset),
        true
      );
      ev.setUint16(20, 0, true);
      yield eocd;
    } finally {
      destroyActiveFileStream();
      externalSignal?.removeEventListener('abort', onAbort);
    }
  }

  const iterator = generateZipChunks();

  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (cancelled) {
          controller.close();
          return;
        }
        try {
          const { value, done } = await iterator.next();
          if (done || cancelled) {
            controller.close();
          } else {
            controller.enqueue(value);
          }
        } catch (err) {
          destroyActiveFileStream();
          externalSignal?.removeEventListener('abort', onAbort);
          controller.error(err);
        }
      },
      async cancel() {
        cancelled = true;
        destroyActiveFileStream();
        externalSignal?.removeEventListener('abort', onAbort);
        await iterator.return().catch(() => {});
      },
    },
    new CountQueuingStrategy({ highWaterMark: 4 })
  );
}
