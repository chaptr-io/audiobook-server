import { basename, extname } from 'node:path';
import { safeUnzipSync as unzipSync } from './zip-safety';

export type EbookFormat = 'epub' | 'azw3' | 'mobi' | 'fb2' | 'cbz' | 'pdf';

export interface EbookFormatInfo {
  format: EbookFormat;
  canonicalExt: string;
  extensions: readonly string[];
  mimeType: string;
  label: string;
  /** Lower number = higher preference when multiple formats exist in a book folder. */
  priority: number;
  isReflowable: boolean;
  supportsAlignment: boolean;
  supportsMetadataEmbed: boolean;
}

export const EBOOK_FORMAT_REGISTRY: Record<EbookFormat, EbookFormatInfo> = {
  epub: {
    format: 'epub',
    canonicalExt: '.epub',
    extensions: ['.epub'],
    mimeType: 'application/epub+zip',
    label: 'EPUB',
    priority: 0,
    isReflowable: true,
    supportsAlignment: true,
    supportsMetadataEmbed: true,
  },
  azw3: {
    format: 'azw3',
    canonicalExt: '.azw3',
    extensions: ['.azw3'],
    mimeType: 'application/vnd.amazon.ebook',
    label: 'AZW3',
    priority: 1,
    isReflowable: true,
    supportsAlignment: false,
    supportsMetadataEmbed: false,
  },
  mobi: {
    format: 'mobi',
    canonicalExt: '.mobi',
    extensions: ['.mobi', '.azw'],
    mimeType: 'application/x-mobipocket-ebook',
    label: 'MOBI',
    priority: 2,
    isReflowable: true,
    supportsAlignment: false,
    supportsMetadataEmbed: false,
  },
  fb2: {
    format: 'fb2',
    canonicalExt: '.fb2',
    extensions: ['.fb2', '.fb2.zip', '.fbz'],
    mimeType: 'application/x-fictionbook+xml',
    label: 'FB2',
    priority: 3,
    isReflowable: true,
    supportsAlignment: false,
    supportsMetadataEmbed: false,
  },
  cbz: {
    format: 'cbz',
    canonicalExt: '.cbz',
    extensions: ['.cbz'],
    mimeType: 'application/vnd.comicbook+zip',
    label: 'CBZ',
    priority: 4,
    isReflowable: false,
    supportsAlignment: false,
    supportsMetadataEmbed: false,
  },
  pdf: {
    format: 'pdf',
    canonicalExt: '.pdf',
    extensions: ['.pdf'],
    mimeType: 'application/pdf',
    label: 'PDF',
    priority: 5,
    isReflowable: false,
    supportsAlignment: false,
    supportsMetadataEmbed: false,
  },
};

export const EBOOK_MIME_TYPE = EBOOK_FORMAT_REGISTRY.epub.mimeType;
export const FB2_ZIP_MIME_TYPE = 'application/x-zip-compressed-fb2';
export const MAX_EBOOK_BYTES = 150 * 1024 * 1024; // 150 MiB

/** Single-dot ebook extensions (note: compound `.fb2.zip` is handled by `getEbookExtension`). */
const SINGLE_EBOOK_EXTENSIONS = new Set<string>([
  '.epub',
  '.azw3',
  '.mobi',
  '.azw',
  '.fb2',
  '.fbz',
  '.cbz',
  '.pdf',
]);

const EXTENSION_TO_FORMAT: Record<string, EbookFormat> = {
  '.epub': 'epub',
  '.azw3': 'azw3',
  '.mobi': 'mobi',
  '.azw': 'mobi',
  '.fb2': 'fb2',
  '.fb2.zip': 'fb2',
  '.fbz': 'fb2',
  '.cbz': 'cbz',
  '.pdf': 'pdf',
};

const MIME_TO_FORMAT: Record<string, EbookFormat> = {
  'application/epub+zip': 'epub',
  'application/vnd.amazon.ebook': 'azw3',
  'application/x-mobi8-ebook': 'azw3',
  'application/x-mobipocket-ebook': 'mobi',
  'application/x-fictionbook+xml': 'fb2',
  'application/x-zip-compressed-fb2': 'fb2',
  'application/vnd.comicbook+zip': 'cbz',
  'application/x-cbz': 'cbz',
  'application/pdf': 'pdf',
};

const ZIP_LOCAL_FILE_HEADER = [0x50, 0x4b, 0x03, 0x04] as const;
const CONTAINER_XML_MARKER = Buffer.from('META-INF/container.xml', 'utf8');
const CBZ_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp']);

/**
 * Returns the lowercase ebook extension for a filename or path, handling the
 * compound `.fb2.zip` extension before falling back to `extname()`.
 * Returns `null` if the filename does not end with a supported ebook extension.
 */
export function getEbookExtension(filenameOrPath: string | null | undefined): string | null {
  const cleaned = (filenameOrPath ?? '').trim().replace(/\\/g, '/');
  if (!cleaned) return null;
  const base = basename(cleaned).toLowerCase();
  if (base.endsWith('.fb2.zip') && base.length > '.fb2.zip'.length) {
    return '.fb2.zip';
  }
  const ext = extname(base).toLowerCase();
  if (ext && SINGLE_EBOOK_EXTENSIONS.has(ext) && base.length > ext.length) {
    return ext;
  }
  return null;
}

export function isEbookFilename(filenameOrPath: string | null | undefined): boolean {
  return getEbookExtension(filenameOrPath) !== null;
}

/**
 * Strips a supported ebook extension (including compound `.fb2.zip`) from a
 * basename or path's basename, returning the stem.
 */
export function stripEbookExtension(filenameOrPath: string): string {
  const base = basename(filenameOrPath.replace(/\\/g, '/'));
  const ext = getEbookExtension(base);
  if (!ext) return basename(base, extname(base));
  return base.slice(0, base.length - ext.length);
}

/**
 * Strips either a supported ebook extension (including `.fb2.zip`) or a normal
 * single file extension from a basename.
 */
export function stripBookFileExtension(filenameOrPath: string): string {
  const base = basename(filenameOrPath.replace(/\\/g, '/'));
  const ebookExt = getEbookExtension(base);
  if (ebookExt) return base.slice(0, base.length - ebookExt.length);
  return basename(base, extname(base));
}

export function detectEbookFormatFromFilename(
  filenameOrPath: string | null | undefined
): EbookFormat | null {
  const ext = getEbookExtension(filenameOrPath);
  return ext ? (EXTENSION_TO_FORMAT[ext] ?? null) : null;
}

export function detectEbookFormatFromMimeType(
  mimeType: string | null | undefined
): EbookFormat | null {
  if (!mimeType) return null;
  const normalized = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  return MIME_TO_FORMAT[normalized] ?? null;
}

export function detectEbookFormat(options: {
  filename?: string | null;
  mimeType?: string | null;
}): EbookFormat {
  return (
    detectEbookFormatFromFilename(options.filename) ??
    detectEbookFormatFromMimeType(options.mimeType) ??
    'epub'
  );
}

export function isEpubFormat(options: {
  filename?: string | null;
  mimeType?: string | null;
}): boolean {
  return detectEbookFormat(options) === 'epub';
}

export function getEbookMimeType(filenameOrFormat: string | null | undefined): string {
  if (!filenameOrFormat) return EBOOK_MIME_TYPE;
  const lower = filenameOrFormat.trim().toLowerCase();
  if (lower.endsWith('.fb2.zip') || lower.endsWith('.fbz')) {
    return FB2_ZIP_MIME_TYPE;
  }
  const fromFile = detectEbookFormatFromFilename(filenameOrFormat);
  if (fromFile) return EBOOK_FORMAT_REGISTRY[fromFile].mimeType;
  if (lower in EBOOK_FORMAT_REGISTRY) {
    return EBOOK_FORMAT_REGISTRY[lower as EbookFormat].mimeType;
  }
  return EBOOK_MIME_TYPE;
}

export function getEbookFormatPriority(filenameOrPath: string): number {
  const format = detectEbookFormatFromFilename(filenameOrPath);
  return format ? EBOOK_FORMAT_REGISTRY[format].priority : 99;
}

function hasZipHeader(buffer: Uint8Array): boolean {
  if (buffer.byteLength < ZIP_LOCAL_FILE_HEADER.length) return false;
  for (let i = 0; i < ZIP_LOCAL_FILE_HEADER.length; i++) {
    if (buffer[i] !== ZIP_LOCAL_FILE_HEADER[i]) return false;
  }
  return true;
}

function toNodeBuffer(buffer: Uint8Array): Buffer {
  return Buffer.isBuffer(buffer)
    ? buffer
    : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

function isPalmMobiBuffer(buffer: Uint8Array): { ok: true; encrypted: boolean } | { ok: false } {
  if (buffer.byteLength < 78) return { ok: false };
  const buf = toNodeBuffer(buffer);
  // PalmDB header: type/creator at bytes 60..68 ("BOOKMOBI" or "TEXtREAd")
  const ident = buf.subarray(60, 68).toString('ascii');
  if (ident !== 'BOOKMOBI' && ident !== 'TEXtREAd') {
    return { ok: false };
  }
  // Check Record 0 PalmDOC encryption field (offset 12 within record 0, uint16 BE)
  const numRecords = buf.readUInt16BE(76);
  let encrypted = false;
  if (numRecords > 0 && buf.byteLength >= 86) {
    const rec0Offset = buf.readUInt32BE(78);
    if (rec0Offset + 14 <= buf.byteLength) {
      const encryptionType = buf.readUInt16BE(rec0Offset + 12);
      // 0 = none, 1 = Old Mobipocket encryption, 2 = Mobipocket DRM
      if (encryptionType !== 0) {
        encrypted = true;
      }
    }
  }
  return { ok: true, encrypted };
}

function isPdfBuffer(buffer: Uint8Array): boolean {
  if (buffer.byteLength < 8) return false;
  const buf = toNodeBuffer(buffer);
  const head = buf.subarray(0, Math.min(1024, buf.byteLength));
  return head.indexOf('%PDF-') !== -1;
}

function isFb2XmlBuffer(buffer: Uint8Array): boolean {
  if (buffer.byteLength < 20) return false;
  const buf = toNodeBuffer(buffer);
  // Handle UTF-8 BOM, UTF-16LE/BE BOM, or plain UTF-8
  const headLen = Math.min(4096, buf.byteLength);
  let text: string;
  if (buf[0] === 0xff && buf[1] === 0xfe) {
    text = buf.subarray(2, headLen).toString('utf16le');
  } else if (buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.alloc(Math.max(0, headLen - 2));
    for (let i = 2; i + 1 < headLen; i += 2) {
      swapped[i - 2] = buf[i + 1]!;
      swapped[i - 1] = buf[i]!;
    }
    text = swapped.toString('utf16le');
  } else {
    text = buf.subarray(0, headLen).toString('utf8');
  }
  return /<FictionBook\b/i.test(text);
}

function inspectZipEntries(buffer: Uint8Array, predicate: (lowerName: string) => boolean): boolean {
  let matched = false;
  try {
    unzipSync(buffer, {
      filter: (file) => {
        if (!matched && predicate(file.name.replace(/\\/g, '/').toLowerCase())) {
          matched = true;
        }
        return false; // Never inflate any entry during validation
      },
    });
  } catch {
    return false;
  }
  return matched;
}

export type ValidateEbookResult =
  | { ok: true; format: EbookFormat; extension: string; mimeType: string }
  | { ok: false; error: string };

/**
 * Validates that a buffer is a plausible, non-DRM ebook in one of the supported
 * formats: `.epub`, `.azw3`, `.mobi`, `.azw`, `.fb2`, `.fb2.zip`, `.fbz`,
 * `.cbz`, or `.pdf`.
 *
 * When `filename` is provided, validation enforces that the buffer matches the
 * extension's format. When omitted, it sniffs the format from magic bytes.
 */
export function validateEbookBuffer(
  buffer: Uint8Array,
  filename?: string | null
): ValidateEbookResult {
  if (buffer.byteLength < 20) {
    return { ok: false, error: 'Ebook file is empty or truncated.' };
  }
  if (buffer.byteLength > MAX_EBOOK_BYTES) {
    return {
      ok: false,
      error: `Ebook file exceeds the ${Math.round(MAX_EBOOK_BYTES / (1024 * 1024))} MB size limit.`,
    };
  }

  const ext = filename ? getEbookExtension(filename) : null;
  if (filename && !ext) {
    return {
      ok: false,
      error:
        'Unsupported ebook format. Supported formats: EPUB, PDF, AZW3, MOBI, AZW, FB2, FB2.ZIP, and CBZ.',
    };
  }

  const buf = toNodeBuffer(buffer);

  // If extension is known, validate strictly against that format
  if (ext) {
    const format = EXTENSION_TO_FORMAT[ext]!;
    if (format === 'epub') {
      if (buffer.byteLength < 30 || !hasZipHeader(buffer)) {
        return { ok: false, error: 'File is not a valid EPUB (invalid ZIP header).' };
      }
      if (buf.indexOf(CONTAINER_XML_MARKER) === -1) {
        return {
          ok: false,
          error: 'File is not a valid EPUB (missing META-INF/container.xml).',
        };
      }
      return { ok: true, format: 'epub', extension: '.epub', mimeType: EBOOK_MIME_TYPE };
    }

    if (format === 'pdf') {
      if (!isPdfBuffer(buffer)) {
        return { ok: false, error: 'File is not a valid PDF (missing %PDF- header).' };
      }
      return {
        ok: true,
        format: 'pdf',
        extension: '.pdf',
        mimeType: EBOOK_FORMAT_REGISTRY.pdf.mimeType,
      };
    }

    if (format === 'azw3' || format === 'mobi') {
      const mobi = isPalmMobiBuffer(buffer);
      if (!mobi.ok) {
        return {
          ok: false,
          error: `File is not a valid ${EBOOK_FORMAT_REGISTRY[format].label} ebook (invalid PalmDB header).`,
        };
      }
      if (mobi.encrypted) {
        return {
          ok: false,
          error:
            'This Kindle ebook appears to be DRM-protected and cannot be read. Remove DRM or convert to a DRM-free EPUB first.',
        };
      }
      return {
        ok: true,
        format,
        extension: ext,
        mimeType: EBOOK_FORMAT_REGISTRY[format].mimeType,
      };
    }

    if (format === 'fb2') {
      if (ext === '.fb2.zip' || ext === '.fbz') {
        if (!hasZipHeader(buffer)) {
          return {
            ok: false,
            error: 'File is not a valid zipped FB2 archive (invalid ZIP header).',
          };
        }
        const hasFb2 = inspectZipEntries(buffer, (name) => name.endsWith('.fb2'));
        if (!hasFb2) {
          return { ok: false, error: 'Archive does not contain an .fb2 document.' };
        }
        return {
          ok: true,
          format: 'fb2',
          extension: ext,
          mimeType: FB2_ZIP_MIME_TYPE,
        };
      }
      if (!isFb2XmlBuffer(buffer)) {
        return {
          ok: false,
          error: 'File is not a valid FictionBook (.fb2) XML document.',
        };
      }
      return {
        ok: true,
        format: 'fb2',
        extension: '.fb2',
        mimeType: EBOOK_FORMAT_REGISTRY.fb2.mimeType,
      };
    }

    if (format === 'cbz') {
      if (!hasZipHeader(buffer)) {
        return { ok: false, error: 'File is not a valid CBZ archive (invalid ZIP header).' };
      }
      const hasImage = inspectZipEntries(buffer, (name) => {
        if (name.endsWith('/') || name.startsWith('__macosx/')) return false;
        const entryExt = extname(name).toLowerCase();
        return CBZ_IMAGE_EXTS.has(entryExt);
      });
      if (!hasImage) {
        return { ok: false, error: 'CBZ archive does not contain any supported image pages.' };
      }
      return {
        ok: true,
        format: 'cbz',
        extension: '.cbz',
        mimeType: EBOOK_FORMAT_REGISTRY.cbz.mimeType,
      };
    }
  }

  // No filename provided: sniff format from magic bytes
  if (isPdfBuffer(buffer)) {
    return {
      ok: true,
      format: 'pdf',
      extension: '.pdf',
      mimeType: EBOOK_FORMAT_REGISTRY.pdf.mimeType,
    };
  }
  if (hasZipHeader(buffer)) {
    if (buf.indexOf(CONTAINER_XML_MARKER) !== -1) {
      return { ok: true, format: 'epub', extension: '.epub', mimeType: EBOOK_MIME_TYPE };
    }
    if (inspectZipEntries(buffer, (name) => name.endsWith('.fb2'))) {
      return { ok: true, format: 'fb2', extension: '.fb2.zip', mimeType: FB2_ZIP_MIME_TYPE };
    }
    if (
      inspectZipEntries(buffer, (name) => {
        if (name.endsWith('/') || name.startsWith('__macosx/')) return false;
        return CBZ_IMAGE_EXTS.has(extname(name).toLowerCase());
      })
    ) {
      return {
        ok: true,
        format: 'cbz',
        extension: '.cbz',
        mimeType: EBOOK_FORMAT_REGISTRY.cbz.mimeType,
      };
    }
    return { ok: false, error: 'ZIP archive is not a recognized EPUB, FB2.ZIP, or CBZ ebook.' };
  }
  const mobi = isPalmMobiBuffer(buffer);
  if (mobi.ok) {
    if (mobi.encrypted) {
      return {
        ok: false,
        error:
          'This Kindle ebook appears to be DRM-protected and cannot be read. Remove DRM or convert to a DRM-free EPUB first.',
      };
    }
    return {
      ok: true,
      format: 'mobi',
      extension: '.mobi',
      mimeType: EBOOK_FORMAT_REGISTRY.mobi.mimeType,
    };
  }
  if (isFb2XmlBuffer(buffer)) {
    return {
      ok: true,
      format: 'fb2',
      extension: '.fb2',
      mimeType: EBOOK_FORMAT_REGISTRY.fb2.mimeType,
    };
  }

  return {
    ok: false,
    error:
      'File is not a recognized ebook format. Supported formats: EPUB, PDF, AZW3, MOBI, AZW, FB2, FB2.ZIP, and CBZ.',
  };
}
