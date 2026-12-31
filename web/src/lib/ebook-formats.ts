export type EbookFormat = 'epub' | 'azw3' | 'mobi' | 'fb2' | 'cbz' | 'pdf';

export interface EbookFormatMeta {
  format: EbookFormat;
  label: string;
  mimeType: string;
  extensions: readonly string[];
  isReflowable: boolean;
  supportsAlignment: boolean;
  supportsMetadataEmbed: boolean;
}

export const EBOOK_FORMAT_META: Record<EbookFormat, EbookFormatMeta> = {
  epub: {
    format: 'epub',
    label: 'EPUB',
    mimeType: 'application/epub+zip',
    extensions: ['.epub'],
    isReflowable: true,
    supportsAlignment: true,
    supportsMetadataEmbed: true,
  },
  azw3: {
    format: 'azw3',
    label: 'AZW3',
    mimeType: 'application/vnd.amazon.ebook',
    extensions: ['.azw3'],
    isReflowable: true,
    supportsAlignment: false,
    supportsMetadataEmbed: false,
  },
  mobi: {
    format: 'mobi',
    label: 'MOBI',
    mimeType: 'application/x-mobipocket-ebook',
    extensions: ['.mobi', '.azw'],
    isReflowable: true,
    supportsAlignment: false,
    supportsMetadataEmbed: false,
  },
  fb2: {
    format: 'fb2',
    label: 'FB2',
    mimeType: 'application/x-fictionbook+xml',
    extensions: ['.fb2', '.fb2.zip', '.fbz'],
    isReflowable: true,
    supportsAlignment: false,
    supportsMetadataEmbed: false,
  },
  cbz: {
    format: 'cbz',
    label: 'CBZ',
    mimeType: 'application/vnd.comicbook+zip',
    extensions: ['.cbz'],
    isReflowable: false,
    supportsAlignment: false,
    supportsMetadataEmbed: false,
  },
  pdf: {
    format: 'pdf',
    label: 'PDF',
    mimeType: 'application/pdf',
    extensions: ['.pdf'],
    isReflowable: false,
    supportsAlignment: false,
    supportsMetadataEmbed: false,
  },
};

export const EBOOK_FILE_INPUT_ACCEPT = [
  '.epub',
  'application/epub+zip',
  '.pdf',
  'application/pdf',
  '.azw3',
  '.mobi',
  '.azw',
  'application/vnd.amazon.ebook',
  'application/x-mobipocket-ebook',
  '.fb2',
  '.fb2.zip',
  '.fbz',
  'application/x-fictionbook+xml',
  'application/x-zip-compressed-fb2',
  '.cbz',
  'application/vnd.comicbook+zip',
].join(',');

const SINGLE_EBOOK_EXTS = new Set([
  '.epub',
  '.pdf',
  '.azw3',
  '.mobi',
  '.azw',
  '.fb2',
  '.fbz',
  '.cbz',
]);

const EXT_TO_FORMAT: Record<string, EbookFormat> = {
  '.epub': 'epub',
  '.pdf': 'pdf',
  '.azw3': 'azw3',
  '.mobi': 'mobi',
  '.azw': 'mobi',
  '.fb2': 'fb2',
  '.fb2.zip': 'fb2',
  '.fbz': 'fb2',
  '.cbz': 'cbz',
};

const MIME_TO_FORMAT: Record<string, EbookFormat> = {
  'application/epub+zip': 'epub',
  'application/pdf': 'pdf',
  'application/vnd.amazon.ebook': 'azw3',
  'application/x-mobi8-ebook': 'azw3',
  'application/x-mobipocket-ebook': 'mobi',
  'application/x-fictionbook+xml': 'fb2',
  'application/x-zip-compressed-fb2': 'fb2',
  'application/vnd.comicbook+zip': 'cbz',
  'application/x-cbz': 'cbz',
};

export function getEbookExtension(filenameOrPath: string | null | undefined): string | null {
  const cleaned = (filenameOrPath ?? '').trim().replace(/\\/g, '/');
  if (!cleaned) return null;
  const base = (cleaned.split('/').pop() ?? cleaned).toLowerCase();
  if (base.endsWith('.fb2.zip') && base.length > '.fb2.zip'.length) {
    return '.fb2.zip';
  }
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = base.slice(dot);
  return SINGLE_EBOOK_EXTS.has(ext) ? ext : null;
}

export function isEbookFilename(filenameOrPath: string | null | undefined): boolean {
  return getEbookExtension(filenameOrPath) !== null;
}

export function detectEbookFormat(
  input?: {
    format?: string | null;
    filename?: string | null;
    mimeType?: string | null;
  } | null
): EbookFormat {
  if (input?.format && input.format in EBOOK_FORMAT_META) {
    return input.format as EbookFormat;
  }
  const ext = getEbookExtension(input?.filename);
  if (ext && EXT_TO_FORMAT[ext]) {
    return EXT_TO_FORMAT[ext]!;
  }
  const mime = input?.mimeType?.split(';')[0]?.trim().toLowerCase();
  if (mime && MIME_TO_FORMAT[mime]) {
    return MIME_TO_FORMAT[mime]!;
  }
  return 'epub';
}

export function getEbookMimeType(
  input?: {
    format?: string | null;
    filename?: string | null;
    mimeType?: string | null;
  } | null
): string {
  const lower = (input?.filename ?? '').trim().toLowerCase();
  if (lower.endsWith('.fb2.zip') || lower.endsWith('.fbz')) {
    return 'application/x-zip-compressed-fb2';
  }
  if (input?.mimeType && input.mimeType.trim()) {
    return input.mimeType.split(';')[0]!.trim();
  }
  return EBOOK_FORMAT_META[detectEbookFormat(input)].mimeType;
}

export function getEbookFormatLabel(
  input?: {
    format?: string | null;
    filename?: string | null;
    mimeType?: string | null;
  } | null
): string {
  return EBOOK_FORMAT_META[detectEbookFormat(input)].label;
}

export function isPdfEbook(
  input?: {
    format?: string | null;
    filename?: string | null;
    mimeType?: string | null;
  } | null
): boolean {
  return detectEbookFormat(input) === 'pdf';
}

export function isEpubEbook(
  input?: {
    format?: string | null;
    filename?: string | null;
    mimeType?: string | null;
  } | null
): boolean {
  if (!input) return false;
  return detectEbookFormat(input) === 'epub';
}

export function isFixedLayoutFormat(
  input?: {
    format?: string | null;
    filename?: string | null;
    mimeType?: string | null;
  } | null
): boolean {
  return !EBOOK_FORMAT_META[detectEbookFormat(input)].isReflowable;
}

/**
 * `foliate-js`'s `makeBook(file)` uses case-sensitive `name.endsWith(...)` checks
 * for `.cbz`, `.fb2`, `.fb2.zip`, and `.fbz`. Normalize the extension to lowercase
 * when creating the `File` passed to `view.open(...)`.
 */
export function normalizeFilenameForFoliate(filename: string): string {
  const ext = getEbookExtension(filename);
  if (!ext) return filename;
  const baseLen = filename.length - ext.length;
  return `${filename.slice(0, baseLen)}${ext}`;
}
