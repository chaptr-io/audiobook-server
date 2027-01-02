import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { strFromU8, type Unzipped } from 'fflate';
import { safeUnzipSync as unzipSync } from './zip-safety';
import {
  detectEbookFormatFromFilename,
  type EbookFormat,
  getEbookExtension,
  MAX_EBOOK_BYTES,
} from './ebook-formats';
import {
  type EpubParsedMetadata,
  extractEpubMetadataFromBuffer,
  extractEpubMetadataFromBufferAsync,
} from './epub-metadata';
import { decodeHtmlEntities } from './epub-text-extract';
import { unzipAsync } from './fflate-async';
import { parsePublishedDateString } from './metadata-utils';

export type EbookParsedMetadata = EpubParsedMetadata;

const MAX_FB2_XML_BYTES = 32 * 1024 * 1024; // 32 MiB
const MAX_COVER_BYTES = 25 * 1024 * 1024; // 25 MiB
const MAX_COMICINFO_BYTES = 2 * 1024 * 1024; // 2 MiB
const CBZ_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp']);
const naturalCompare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

function emptyMetadata(): EbookParsedMetadata {
  return {
    title: null,
    subtitle: null,
    authors: [],
    description: null,
    publisher: null,
    publishedYear: null,
    publishedDate: null,
    language: null,
    genres: [],
    isbn: null,
    asin: null,
    series: null,
    seriesIndex: null,
    coverHref: null,
    coverZipPath: null,
    coverMimeType: null,
    cover: null,
    rawTags: {},
  };
}

function appendRawTag(
  rawTags: Record<string, string>,
  key: string,
  value: string | null | undefined
): void {
  const k = key.trim();
  const v = (value ?? '').trim();
  if (!k || !v) return;
  const existing = rawTags[k];
  if (!existing) {
    rawTags[k] = v;
    return;
  }
  const parts = existing.split(', ');
  if (!parts.includes(v)) {
    rawTags[k] = `${existing}, ${v}`;
  }
}

function cleanText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || null;
}

function imageMimeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.avif':
      return 'image/avif';
    case '.bmp':
      return 'image/bmp';
    default:
      return 'image/jpeg';
  }
}

function detectImageMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 8) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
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
    return 'image/webp';
  }
  return null;
}

function decodeXmlBuffer(bytes: Uint8Array): string {
  const buf = Buffer.isBuffer(bytes)
    ? bytes
    : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.byteLength >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.byteLength >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.alloc(buf.byteLength - 2);
    for (let i = 2; i + 1 < buf.byteLength; i += 2) {
      swapped[i - 2] = buf[i + 1]!;
      swapped[i - 1] = buf[i]!;
    }
    return swapped.toString('utf16le');
  }
  return buf.toString('utf8');
}

function parseFb2MetadataXml(
  xml: string,
  options: { includeCover?: boolean } = {}
): EbookParsedMetadata | null {
  const descMatch = xml.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);
  if (!descMatch) return null;
  const descXml = descMatch[1]!;
  const titleInfoMatch = descXml.match(/<title-info\b[^>]*>([\s\S]*?)<\/title-info>/i);
  const titleInfo = titleInfoMatch ? titleInfoMatch[1]! : descXml;
  const pubInfoMatch = descXml.match(/<publish-info\b[^>]*>([\s\S]*?)<\/publish-info>/i);
  const pubInfo = pubInfoMatch ? pubInfoMatch[1]! : '';

  const result = emptyMetadata();
  const rawTags = result.rawTags!;

  const bookTitleMatch = titleInfo.match(/<book-title\b[^>]*>([\s\S]*?)<\/book-title>/i);
  result.title = cleanText(bookTitleMatch?.[1]);
  appendRawTag(rawTags, 'fb2:book-title', result.title);

  // Authors
  const authorRe = /<author\b[^>]*>([\s\S]*?)<\/author>/gi;
  let authorMatch: RegExpExecArray | null;
  while ((authorMatch = authorRe.exec(titleInfo)) !== null) {
    const block = authorMatch[1]!;
    const first = cleanText(block.match(/<first-name\b[^>]*>([\s\S]*?)<\/first-name>/i)?.[1]);
    const middle = cleanText(block.match(/<middle-name\b[^>]*>([\s\S]*?)<\/middle-name>/i)?.[1]);
    const last = cleanText(block.match(/<last-name\b[^>]*>([\s\S]*?)<\/last-name>/i)?.[1]);
    const nick = cleanText(block.match(/<nickname\b[^>]*>([\s\S]*?)<\/nickname>/i)?.[1]);
    const full = [first, middle, last].filter(Boolean).join(' ') || nick;
    if (full && !result.authors.includes(full)) {
      result.authors.push(full);
      appendRawTag(rawTags, 'fb2:author', full);
    }
  }

  // Genres
  const genreRe = /<genre\b[^>]*>([\s\S]*?)<\/genre>/gi;
  let genreMatch: RegExpExecArray | null;
  while ((genreMatch = genreRe.exec(titleInfo)) !== null) {
    const genre = cleanText(genreMatch[1]);
    if (genre && !result.genres.includes(genre)) {
      result.genres.push(genre);
      appendRawTag(rawTags, 'fb2:genre', genre);
    }
  }

  // Annotation / description
  const annotationMatch = titleInfo.match(/<annotation\b[^>]*>([\s\S]*?)<\/annotation>/i);
  if (annotationMatch) {
    result.description = cleanText(annotationMatch[1]);
    appendRawTag(rawTags, 'fb2:annotation', result.description);
  }

  // Language
  result.language = cleanText(titleInfo.match(/<lang\b[^>]*>([\s\S]*?)<\/lang>/i)?.[1]);
  appendRawTag(rawTags, 'fb2:lang', result.language);

  // Date / year
  const dateTag = titleInfo.match(/<date\b([^>]*)>([\s\S]*?)<\/date>/i);
  const rawDate =
    dateTag?.[1]?.match(/value\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.[1] ??
    dateTag?.[1]?.match(/value\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.[2] ??
    cleanText(dateTag?.[2]) ??
    cleanText(pubInfo.match(/<year\b[^>]*>([\s\S]*?)<\/year>/i)?.[1]);
  if (rawDate) {
    appendRawTag(rawTags, 'fb2:date', rawDate);
    const parsedDate = parsePublishedDateString(rawDate);
    if (parsedDate) {
      result.publishedDate = parsedDate.publishedDate;
      result.publishedYear = parsedDate.publishedYear;
    }
  }

  // Sequence / series
  const seqMatch = titleInfo.match(/<sequence\b([^>]*)\/?>/i);
  if (seqMatch) {
    const attrs = seqMatch[1]!;
    const seqName =
      attrs.match(/\bname\s*=\s*"([^"]*)"/i)?.[1] ?? attrs.match(/\bname\s*=\s*'([^']*)'/i)?.[1];
    const seqNum =
      attrs.match(/\bnumber\s*=\s*"([^"]*)"/i)?.[1] ??
      attrs.match(/\bnumber\s*=\s*'([^']*)'/i)?.[1];
    if (seqName?.trim()) {
      result.series = decodeHtmlEntities(seqName.trim());
      appendRawTag(rawTags, 'fb2:sequence.name', result.series);
      if (seqNum?.trim()) {
        result.seriesIndex = seqNum.trim();
        appendRawTag(rawTags, 'fb2:sequence.number', result.seriesIndex);
      }
    }
  }

  // Publish info: publisher + ISBN
  if (pubInfo) {
    result.publisher = cleanText(pubInfo.match(/<publisher\b[^>]*>([\s\S]*?)<\/publisher>/i)?.[1]);
    appendRawTag(rawTags, 'fb2:publisher', result.publisher);
    const isbnRaw = cleanText(pubInfo.match(/<isbn\b[^>]*>([\s\S]*?)<\/isbn>/i)?.[1]);
    if (isbnRaw) {
      appendRawTag(rawTags, 'fb2:isbn', isbnRaw);
      const cleanedIsbn = isbnRaw.replace(/[^0-9Xx]/g, '');
      if (cleanedIsbn.length === 10 || cleanedIsbn.length === 13) {
        result.isbn = cleanedIsbn;
      }
    }
  }

  // Cover reference
  const coverMatch = titleInfo.match(/<coverpage\b[^>]*>([\s\S]*?)<\/coverpage>/i);
  const coverHrefRaw = coverMatch?.[1]?.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const coverId = (coverHrefRaw?.[1] ?? coverHrefRaw?.[2] ?? '').replace(/^#/, '').trim();
  if (coverId) {
    result.coverHref = coverId;
    if (options.includeCover) {
      const escapedId = coverId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const binRe = new RegExp(
        `<binary\\b[^>]*\\bid\\s*=\\s*(?:"${escapedId}"|'${escapedId}')[^>]*>([\\s\\S]*?)<\\/binary>`,
        'i'
      );
      const binMatch = xml.match(binRe);
      if (binMatch) {
        const tagHeader = binMatch[0].slice(0, binMatch[0].indexOf('>') + 1);
        const contentType =
          tagHeader.match(/content-type\s*=\s*"([^"]*)"/i)?.[1] ??
          tagHeader.match(/content-type\s*=\s*'([^']*)'/i)?.[1] ??
          'image/jpeg';
        const b64 = binMatch[1]!.replace(/\s+/g, '');
        if (b64.length > 0 && b64.length < MAX_COVER_BYTES * 1.4) {
          const coverBytes = Buffer.from(b64, 'base64');
          if (coverBytes.byteLength > 0 && coverBytes.byteLength <= MAX_COVER_BYTES) {
            const mimeType = detectImageMimeFromBytes(coverBytes) ?? contentType;
            result.coverMimeType = mimeType;
            result.cover = {
              bytes: new Uint8Array(
                coverBytes.buffer,
                coverBytes.byteOffset,
                coverBytes.byteLength
              ),
              mimeType,
              href: coverId,
            };
          }
        }
      }
    }
  }

  return result;
}

function extractFb2MetadataFromBuffer(
  bytes: Uint8Array,
  isZipped: boolean,
  options: { includeCover?: boolean } = {}
): EbookParsedMetadata | null {
  try {
    let xmlBytes = bytes;
    if (isZipped) {
      let picked = false;
      const unzipped = unzipSync(bytes, {
        filter: (file) => {
          if (picked) return false;
          if (!file.name.toLowerCase().endsWith('.fb2')) return false;
          if ((file.originalSize ?? 0) > MAX_FB2_XML_BYTES) {
            throw new Error('FB2 XML entry exceeds safe decompression limit');
          }
          picked = true;
          return true;
        },
      });
      const firstKey = Object.keys(unzipped)[0];
      if (!firstKey || !unzipped[firstKey]) return null;
      xmlBytes = unzipped[firstKey]!;
    }
    const xml = decodeXmlBuffer(xmlBytes);
    return parseFb2MetadataXml(xml, options);
  } catch {
    return null;
  }
}

async function extractFb2MetadataFromBufferAsync(
  bytes: Uint8Array,
  isZipped: boolean,
  options: { includeCover?: boolean } = {}
): Promise<EbookParsedMetadata | null> {
  try {
    let xmlBytes = bytes;
    if (isZipped) {
      let picked = false;
      const unzipped = await unzipAsync(bytes, {
        filter: (file) => {
          if (picked) return false;
          if (!file.name.toLowerCase().endsWith('.fb2')) return false;
          if ((file.originalSize ?? 0) > MAX_FB2_XML_BYTES) {
            throw new Error('FB2 XML entry exceeds safe decompression limit');
          }
          picked = true;
          return true;
        },
      });
      const firstKey = Object.keys(unzipped)[0];
      if (!firstKey || !unzipped[firstKey]) return null;
      xmlBytes = unzipped[firstKey]!;
    }
    const xml = decodeXmlBuffer(xmlBytes);
    return parseFb2MetadataXml(xml, options);
  } catch {
    return null;
  }
}

function populateCbzMetadataFromFiles(
  files: Unzipped,
  comicInfoName: string | null,
  firstImage: string | null,
  wantCover: boolean
): EbookParsedMetadata {
  const result = emptyMetadata();

  if (comicInfoName && files[comicInfoName]) {
    const xml = strFromU8(files[comicInfoName]!);
    const leafRe = /<([A-Za-z][A-Za-z0-9_-]*)\b[^>]*>([^<]+)<\/\1>/g;
    let leafMatch: RegExpExecArray | null;
    while ((leafMatch = leafRe.exec(xml)) !== null) {
      appendRawTag(result.rawTags!, `ComicInfo:${leafMatch[1]}`, cleanText(leafMatch[2]));
    }
    result.title = cleanText(xml.match(/<Title\b[^>]*>([\s\S]*?)<\/Title>/i)?.[1]);
    result.series = cleanText(xml.match(/<Series\b[^>]*>([\s\S]*?)<\/Series>/i)?.[1]);
    result.seriesIndex = cleanText(xml.match(/<Number\b[^>]*>([\s\S]*?)<\/Number>/i)?.[1]);
    result.description = cleanText(xml.match(/<Summary\b[^>]*>([\s\S]*?)<\/Summary>/i)?.[1]);
    result.publisher = cleanText(xml.match(/<Publisher\b[^>]*>([\s\S]*?)<\/Publisher>/i)?.[1]);
    result.language = cleanText(xml.match(/<LanguageISO\b[^>]*>([\s\S]*?)<\/LanguageISO>/i)?.[1]);
    const writerRaw = cleanText(xml.match(/<Writer\b[^>]*>([\s\S]*?)<\/Writer>/i)?.[1]);
    if (writerRaw) {
      result.authors = writerRaw
        .split(/[,;&]/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    const genreRaw = cleanText(xml.match(/<Genre\b[^>]*>([\s\S]*?)<\/Genre>/i)?.[1]);
    if (genreRaw) {
      result.genres = genreRaw
        .split(/[,;]/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    const yearRaw = cleanText(xml.match(/<Year\b[^>]*>([\s\S]*?)<\/Year>/i)?.[1]);
    if (yearRaw) {
      const parsed = parsePublishedDateString(yearRaw);
      if (parsed) {
        result.publishedYear = parsed.publishedYear;
        result.publishedDate = parsed.publishedDate;
      }
    }
  }

  if (wantCover && firstImage && files[firstImage]) {
    const coverBytes = files[firstImage]!;
    if (coverBytes.byteLength > 0) {
      const mimeType =
        detectImageMimeFromBytes(coverBytes) ?? imageMimeFromExt(extname(firstImage));
      result.coverHref = firstImage;
      result.coverZipPath = firstImage;
      result.coverMimeType = mimeType;
      result.cover = {
        bytes: coverBytes,
        mimeType,
        href: firstImage,
      };
    }
  }

  if (firstImage && !result.coverHref) {
    result.coverHref = firstImage;
    result.coverZipPath = firstImage;
    result.coverMimeType = imageMimeFromExt(extname(firstImage));
  }

  return result;
}

async function extractCbzMetadataFromBufferAsync(
  bytes: Uint8Array,
  options: { includeCover?: boolean } = {}
): Promise<EbookParsedMetadata | null> {
  try {
    let comicInfoName: string | null = null;
    const imageNames: string[] = [];

    await unzipAsync(bytes, {
      filter: (file) => {
        const normalized = file.name.replace(/\\/g, '/');
        const lower = normalized.toLowerCase();
        if (lower.endsWith('/') || lower.startsWith('__macosx/')) return false;
        const baseLower = lower.split('/').pop() ?? lower;
        if (baseLower === 'comicinfo.xml' && !comicInfoName) {
          comicInfoName = file.name;
        } else if (CBZ_IMAGE_EXTS.has(extname(baseLower))) {
          imageNames.push(file.name);
        }
        return false;
      },
    });

    imageNames.sort(naturalCompare);
    const firstImage = imageNames[0] ?? null;
    if (!comicInfoName && !firstImage) return null;

    const wantCover = Boolean(options.includeCover && firstImage);
    const targets = new Set<string>();
    if (comicInfoName) targets.add(comicInfoName);
    if (wantCover && firstImage) targets.add(firstImage);

    const files =
      targets.size > 0
        ? await unzipAsync(bytes, {
            filter: (file) => {
              if (!targets.has(file.name)) return false;
              const maxBytes = file.name === comicInfoName ? MAX_COMICINFO_BYTES : MAX_COVER_BYTES;
              if ((file.originalSize ?? 0) > maxBytes) return false;
              return true;
            },
          })
        : {};

    return populateCbzMetadataFromFiles(files, comicInfoName, firstImage, wantCover);
  } catch {
    return null;
  }
}

function extractCbzMetadataFromBuffer(
  bytes: Uint8Array,
  options: { includeCover?: boolean } = {}
): EbookParsedMetadata | null {
  try {
    let comicInfoName: string | null = null;
    const imageNames: string[] = [];

    // Pass 1: inspect entry names only
    unzipSync(bytes, {
      filter: (file) => {
        const normalized = file.name.replace(/\\/g, '/');
        const lower = normalized.toLowerCase();
        if (lower.endsWith('/') || lower.startsWith('__macosx/')) return false;
        const baseLower = lower.split('/').pop() ?? lower;
        if (baseLower === 'comicinfo.xml' && !comicInfoName) {
          comicInfoName = file.name;
        } else if (CBZ_IMAGE_EXTS.has(extname(baseLower))) {
          imageNames.push(file.name);
        }
        return false;
      },
    });

    imageNames.sort(naturalCompare);
    const firstImage = imageNames[0] ?? null;
    if (!comicInfoName && !firstImage) return null;

    const result = emptyMetadata();

    // Pass 2: inflate ComicInfo.xml and optionally first image
    const wantCover = Boolean(options.includeCover && firstImage);
    const targets = new Set<string>();
    if (comicInfoName) targets.add(comicInfoName);
    if (wantCover && firstImage) targets.add(firstImage);

    if (targets.size > 0) {
      const files = unzipSync(bytes, {
        filter: (file) => {
          if (!targets.has(file.name)) return false;
          const maxBytes = file.name === comicInfoName ? MAX_COMICINFO_BYTES : MAX_COVER_BYTES;
          if ((file.originalSize ?? 0) > maxBytes) return false;
          return true;
        },
      });

      if (comicInfoName && files[comicInfoName]) {
        const xml = strFromU8(files[comicInfoName]!);
        const leafRe = /<([A-Za-z][A-Za-z0-9_-]*)\b[^>]*>([^<]+)<\/\1>/g;
        let leafMatch: RegExpExecArray | null;
        while ((leafMatch = leafRe.exec(xml)) !== null) {
          appendRawTag(result.rawTags!, `ComicInfo:${leafMatch[1]}`, cleanText(leafMatch[2]));
        }
        result.title = cleanText(xml.match(/<Title\b[^>]*>([\s\S]*?)<\/Title>/i)?.[1]);
        result.series = cleanText(xml.match(/<Series\b[^>]*>([\s\S]*?)<\/Series>/i)?.[1]);
        result.seriesIndex = cleanText(xml.match(/<Number\b[^>]*>([\s\S]*?)<\/Number>/i)?.[1]);
        result.description = cleanText(xml.match(/<Summary\b[^>]*>([\s\S]*?)<\/Summary>/i)?.[1]);
        result.publisher = cleanText(xml.match(/<Publisher\b[^>]*>([\s\S]*?)<\/Publisher>/i)?.[1]);
        result.language = cleanText(
          xml.match(/<LanguageISO\b[^>]*>([\s\S]*?)<\/LanguageISO>/i)?.[1]
        );
        const writerRaw = cleanText(xml.match(/<Writer\b[^>]*>([\s\S]*?)<\/Writer>/i)?.[1]);
        if (writerRaw) {
          result.authors = writerRaw
            .split(/[,;&]/)
            .map((s) => s.trim())
            .filter(Boolean);
        }
        const genreRaw = cleanText(xml.match(/<Genre\b[^>]*>([\s\S]*?)<\/Genre>/i)?.[1]);
        if (genreRaw) {
          result.genres = genreRaw
            .split(/[,;]/)
            .map((s) => s.trim())
            .filter(Boolean);
        }
        const yearRaw = cleanText(xml.match(/<Year\b[^>]*>([\s\S]*?)<\/Year>/i)?.[1]);
        if (yearRaw) {
          const parsed = parsePublishedDateString(yearRaw);
          if (parsed) {
            result.publishedYear = parsed.publishedYear;
            result.publishedDate = parsed.publishedDate;
          }
        }
      }

      if (wantCover && firstImage && files[firstImage]) {
        const coverBytes = files[firstImage]!;
        if (coverBytes.byteLength > 0) {
          const mimeType =
            detectImageMimeFromBytes(coverBytes) ?? imageMimeFromExt(extname(firstImage));
          result.coverHref = firstImage;
          result.coverZipPath = firstImage;
          result.coverMimeType = mimeType;
          result.cover = {
            bytes: coverBytes,
            mimeType,
            href: firstImage,
          };
        }
      }
    }

    if (firstImage && !result.coverHref) {
      result.coverHref = firstImage;
      result.coverZipPath = firstImage;
      result.coverMimeType = imageMimeFromExt(extname(firstImage));
    }

    return result;
  } catch {
    return null;
  }
}

/**
 * Lightweight zero-dependency PalmDB + MOBI + EXTH header metadata & cover extractor.
 * Supports `.mobi`, `.azw`, and `.azw3` (KF8).
 */
function extractMobiMetadataFromBuffer(
  bytes: Uint8Array,
  options: { includeCover?: boolean } = {}
): EbookParsedMetadata | null {
  try {
    const buf = Buffer.isBuffer(bytes)
      ? bytes
      : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (buf.byteLength < 86) return null;

    const ident = buf.subarray(60, 68).toString('ascii');
    if (ident !== 'BOOKMOBI' && ident !== 'TEXtREAd') return null;

    const numRecords = buf.readUInt16BE(76);
    if (numRecords === 0 || 78 + numRecords * 8 > buf.byteLength) return null;

    const recordOffsets: number[] = [];
    for (let i = 0; i < numRecords; i++) {
      recordOffsets.push(buf.readUInt32BE(78 + i * 8));
    }
    const getRecord = (idx: number): Buffer | null => {
      if (idx < 0 || idx >= recordOffsets.length) return null;
      const start = recordOffsets[idx]!;
      const end = idx + 1 < recordOffsets.length ? recordOffsets[idx + 1]! : buf.byteLength;
      if (start >= buf.byteLength || end <= start || end > buf.byteLength) return null;
      return buf.subarray(start, end);
    };

    const rec0 = getRecord(0);
    if (!rec0 || rec0.byteLength < 32) return null;

    const result = emptyMetadata();

    // PalmDB name fallback (bytes 0..32)
    const palmName = buf
      .subarray(0, 32)
      .toString('utf8')
      .replace(/\0+$/, '')
      .replace(/_/g, ' ')
      .trim();

    // Check for MOBI header at rec0 offset 16
    if (rec0.byteLength >= 132 && rec0.subarray(16, 20).toString('ascii') === 'MOBI') {
      const mobiHeaderLen = rec0.readUInt32BE(20);
      const textEncoding = rec0.readUInt32BE(28); // 65001 = UTF-8, 1252 = Latin1/CP1252
      const encoding: BufferEncoding = textEncoding === 65001 ? 'utf8' : 'latin1';

      const fullNameOffset = rec0.readUInt32BE(84);
      const fullNameLen = rec0.readUInt32BE(88);
      if (
        fullNameOffset > 0 &&
        fullNameLen > 0 &&
        fullNameOffset + fullNameLen <= rec0.byteLength
      ) {
        const fullName = rec0
          .subarray(fullNameOffset, fullNameOffset + fullNameLen)
          .toString(encoding)
          .trim();
        if (fullName) result.title = fullName;
      }

      const firstImageIndex = rec0.byteLength >= 112 ? rec0.readUInt32BE(108) : 0xffffffff;
      const exthFlags = rec0.byteLength >= 132 ? rec0.readUInt32BE(128) : 0;
      let coverOffset: number | null = null;
      let thumbOffset: number | null = null;

      // Parse EXTH header if flag 0x40 is set
      const exthStart = 16 + mobiHeaderLen;
      if (
        (exthFlags & 0x40) !== 0 &&
        exthStart + 12 <= rec0.byteLength &&
        rec0.subarray(exthStart, exthStart + 4).toString('ascii') === 'EXTH'
      ) {
        const exthCount = rec0.readUInt32BE(exthStart + 8);
        let pos = exthStart + 12;
        for (let i = 0; i < exthCount && pos + 8 <= rec0.byteLength; i++) {
          const recType = rec0.readUInt32BE(pos);
          const recLen = rec0.readUInt32BE(pos + 4);
          if (recLen < 8 || pos + recLen > rec0.byteLength) break;
          const valBuf = rec0.subarray(pos + 8, pos + recLen);
          pos += recLen;

          const asString = () => valBuf.toString(encoding).replace(/\0+$/, '').trim();
          switch (recType) {
            case 100: {
              const author = asString();
              if (author) {
                appendRawTag(result.rawTags!, 'exth:100 (author)', author);
                if (!result.authors.includes(author)) result.authors.push(author);
              }
              break;
            }
            case 101: {
              const pub = asString() || null;
              appendRawTag(result.rawTags!, 'exth:101 (publisher)', pub);
              result.publisher = result.publisher ?? pub;
              break;
            }
            case 103: {
              const desc = cleanText(asString());
              appendRawTag(result.rawTags!, 'exth:103 (description)', desc);
              result.description = result.description ?? desc;
              break;
            }
            case 104: {
              const rawIsbn = asString();
              appendRawTag(result.rawTags!, 'exth:104 (isbn)', rawIsbn);
              const isbn = rawIsbn.replace(/[^0-9Xx]/g, '');
              if (isbn.length === 10 || isbn.length === 13) result.isbn = isbn;
              break;
            }
            case 105: {
              const subject = asString();
              if (subject) {
                appendRawTag(result.rawTags!, 'exth:105 (subject)', subject);
                if (!result.genres.includes(subject)) result.genres.push(subject);
              }
              break;
            }
            case 106: {
              const rawDate = asString();
              appendRawTag(result.rawTags!, 'exth:106 (pubdate)', rawDate);
              const parsed = parsePublishedDateString(rawDate);
              if (parsed) {
                result.publishedDate = parsed.publishedDate;
                result.publishedYear = parsed.publishedYear;
              }
              break;
            }
            case 113:
            case 504: {
              const asin = asString();
              appendRawTag(result.rawTags!, `exth:${recType} (asin)`, asin);
              if (/^[A-Z0-9]{10}$/i.test(asin)) result.asin = asin.toUpperCase();
              break;
            }
            case 201:
              if (valBuf.byteLength >= 4) coverOffset = valBuf.readUInt32BE(0);
              break;
            case 202:
              if (valBuf.byteLength >= 4) thumbOffset = valBuf.readUInt32BE(0);
              break;
            case 503: {
              const updatedTitle = asString();
              if (updatedTitle) {
                appendRawTag(result.rawTags!, 'exth:503 (updated_title)', updatedTitle);
                result.title = updatedTitle;
              }
              break;
            }
            case 524: {
              const lang = asString() || null;
              appendRawTag(result.rawTags!, 'exth:524 (language)', lang);
              result.language = result.language ?? lang;
              break;
            }
          }
        }
      }

      if (options.includeCover && firstImageIndex !== 0xffffffff) {
        const chosenOffset = coverOffset ?? thumbOffset;
        if (chosenOffset !== null && chosenOffset < 0xffffffff) {
          const coverRec = getRecord(firstImageIndex + chosenOffset);
          if (coverRec && coverRec.byteLength > 0 && coverRec.byteLength <= MAX_COVER_BYTES) {
            const mimeType = detectImageMimeFromBytes(coverRec);
            if (mimeType) {
              result.coverHref = `mobi-record-${firstImageIndex + chosenOffset}`;
              result.coverMimeType = mimeType;
              result.cover = {
                bytes: new Uint8Array(coverRec.buffer, coverRec.byteOffset, coverRec.byteLength),
                mimeType,
                href: result.coverHref,
              };
            }
          }
        }
      }
    }

    if (!result.title && palmName) {
      result.title = palmName;
    }

    return result.title || result.authors.length > 0 || result.cover ? result : null;
  } catch {
    return null;
  }
}

function decodePdfLiteralString(raw: string): string {
  // Handle basic PDF escape sequences (\n, \r, \t, \(, \), \\, octal \ddd)
  const unescaped = raw.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, seq: string) => {
    switch (seq) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      case '(':
      case ')':
      case '\\':
        return seq;
      default:
        return String.fromCharCode(parseInt(seq, 8));
    }
  });
  // Detect UTF-16BE BOM (\xFE\xFF)
  if (
    unescaped.length >= 2 &&
    unescaped.charCodeAt(0) === 0xfe &&
    unescaped.charCodeAt(1) === 0xff
  ) {
    const out: string[] = [];
    for (let i = 2; i + 1 < unescaped.length; i += 2) {
      out.push(String.fromCharCode((unescaped.charCodeAt(i) << 8) | unescaped.charCodeAt(i + 1)));
    }
    return out.join('').trim();
  }
  return unescaped.trim();
}

function decodePdfHexString(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = Buffer.from(padded, 'hex');
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const out: string[] = [];
    for (let i = 2; i + 1 < bytes.byteLength; i += 2) {
      out.push(String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!));
    }
    return out.join('').trim();
  }
  return bytes.toString('latin1').trim();
}

function extractPdfInfoField(text: string, fieldName: string): string | null {
  const literalRe = new RegExp(`\\/${fieldName}\\s*\\(((?:\\\\.|[^\\\\)])*)\\)`);
  const lit = text.match(literalRe);
  if (lit?.[1]) {
    const val = decodePdfLiteralString(lit[1]).replace(/\s+/g, ' ').trim();
    if (val) return val;
  }
  const hexRe = new RegExp(`\\/${fieldName}\\s*<([0-9A-Fa-f\\s]+)>`);
  const hex = text.match(hexRe);
  if (hex?.[1]) {
    const val = decodePdfHexString(hex[1]).replace(/\s+/g, ' ').trim();
    if (val) return val;
  }
  return null;
}

/**
 * Lightweight bounded PDF Info dictionary & XMP metadata extractor.
 * Scans the first and last 256 KiB of the PDF (where XMP/Info objects almost always live)
 * without allocating or decompressing page streams.
 */
function extractPdfMetadataFromBuffer(bytes: Uint8Array): EbookParsedMetadata | null {
  try {
    const buf = Buffer.isBuffer(bytes)
      ? bytes
      : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (buf.byteLength < 16) return null;
    if (buf.subarray(0, Math.min(1024, buf.byteLength)).indexOf('%PDF-') === -1) return null;

    const SLICE_BYTES = 256 * 1024;
    const head = buf.subarray(0, Math.min(SLICE_BYTES, buf.byteLength)).toString('latin1');
    const tail =
      buf.byteLength > SLICE_BYTES
        ? buf.subarray(Math.max(0, buf.byteLength - SLICE_BYTES)).toString('latin1')
        : '';
    const combined = `${head}\n${tail}`;

    const result = emptyMetadata();

    // Try XMP first (usually UTF-8 and cleaner), fall back to PDF Info dictionary
    const xmpMatch = combined.match(/<x:xmpmeta\b[\s\S]*?<\/x:xmpmeta>/i);
    if (xmpMatch) {
      const xmp = xmpMatch[0];
      const xmpTitle = cleanText(
        xmp.match(/<dc:title\b[^>]*>[\s\S]*?<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/i)?.[1]
      );
      if (xmpTitle) result.title = xmpTitle;

      const xmpCreatorBlock = xmp.match(/<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/i)?.[1];
      if (xmpCreatorBlock) {
        const liRe = /<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/gi;
        let m: RegExpExecArray | null;
        while ((m = liRe.exec(xmpCreatorBlock)) !== null) {
          const author = cleanText(m[1]);
          if (author && !result.authors.includes(author)) result.authors.push(author);
        }
      }

      const xmpDesc = cleanText(
        xmp.match(/<dc:description\b[^>]*>[\s\S]*?<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/i)?.[1]
      );
      if (xmpDesc) result.description = xmpDesc;
    }

    for (const field of [
      'Title',
      'Author',
      'Subject',
      'Keywords',
      'Creator',
      'Producer',
      'CreationDate',
      'ModDate',
    ]) {
      const val = extractPdfInfoField(combined, field);
      if (val) appendRawTag(result.rawTags!, `pdf:${field}`, val);
    }

    if (!result.title) {
      result.title = extractPdfInfoField(combined, 'Title');
    }
    if (result.authors.length === 0) {
      const author = extractPdfInfoField(combined, 'Author');
      if (author) {
        result.authors = author
          .split(/[,;&]/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
    }
    if (!result.description) {
      result.description = extractPdfInfoField(combined, 'Subject');
    }
    const creationDate = extractPdfInfoField(combined, 'CreationDate');
    if (creationDate) {
      // PDF date format: D:YYYYMMDDHHmmSS...
      const m = creationDate.match(/D:(\d{4})(\d{2})?(\d{2})?/);
      if (m) {
        const isoLike = m[2] && m[3] ? `${m[1]}-${m[2]}-${m[3]}` : m[1]!;
        const parsed = parsePublishedDateString(isoLike);
        if (parsed) {
          result.publishedDate = parsed.publishedDate;
          result.publishedYear = parsed.publishedYear;
        }
      }
    }

    return result.title || result.authors.length > 0 || result.description ? result : null;
  } catch {
    return null;
  }
}

export function extractEbookMetadataFromBuffer(
  bytes: Uint8Array,
  filenameOrFormat: string,
  options: { includeCover?: boolean } = {}
): EbookParsedMetadata | null {
  const lower = filenameOrFormat.toLowerCase();
  const format: EbookFormat | null =
    lower === 'epub' ||
    lower === 'azw3' ||
    lower === 'mobi' ||
    lower === 'fb2' ||
    lower === 'cbz' ||
    lower === 'pdf'
      ? (lower as EbookFormat)
      : detectEbookFormatFromFilename(filenameOrFormat);

  if (!format) return null;

  switch (format) {
    case 'epub':
      return extractEpubMetadataFromBuffer(bytes, options);
    case 'fb2': {
      const ext = getEbookExtension(filenameOrFormat);
      const isZipped =
        ext === '.fb2.zip' ||
        ext === '.fbz' ||
        (bytes.byteLength >= 4 &&
          bytes[0] === 0x50 &&
          bytes[1] === 0x4b &&
          bytes[2] === 0x03 &&
          bytes[3] === 0x04);
      return extractFb2MetadataFromBuffer(bytes, isZipped, options);
    }
    case 'cbz':
      return extractCbzMetadataFromBuffer(bytes, options);
    case 'mobi':
    case 'azw3':
      return extractMobiMetadataFromBuffer(bytes, options);
    case 'pdf':
      return extractPdfMetadataFromBuffer(bytes);
  }
}

const PDF_HEAD_TAIL_BYTES = 256 * 1024;

function readPdfHeadTailBytes(absPath: string, totalSize: number): Uint8Array {
  if (totalSize <= PDF_HEAD_TAIL_BYTES * 2) {
    return readFileSync(absPath);
  }
  const fd = openSync(absPath, 'r');
  try {
    const head = Buffer.allocUnsafe(PDF_HEAD_TAIL_BYTES);
    const tail = Buffer.allocUnsafe(PDF_HEAD_TAIL_BYTES);
    const headRead = readSync(fd, head, 0, PDF_HEAD_TAIL_BYTES, 0);
    const tailRead = readSync(fd, tail, 0, PDF_HEAD_TAIL_BYTES, totalSize - PDF_HEAD_TAIL_BYTES);
    return Buffer.concat([head.subarray(0, headRead), tail.subarray(0, tailRead)]);
  } finally {
    closeSync(fd);
  }
}

/**
 * Reads any supported ebook file from disk and extracts format-appropriate metadata
 * (and optionally an embedded cover image). Returns `null` on missing, oversized, or
 * unparseable files.
 */
export function extractEbookMetadataFromFile(
  absPath: string,
  options: { includeCover?: boolean } = {}
): EbookParsedMetadata | null {
  try {
    const st = statSync(absPath);
    if (!st.isFile() || st.size < 20 || st.size > MAX_EBOOK_BYTES) return null;
    if (detectEbookFormatFromFilename(absPath) === 'pdf') {
      return extractPdfMetadataFromBuffer(readPdfHeadTailBytes(absPath, st.size));
    }
    const bytes = readFileSync(absPath);
    return extractEbookMetadataFromBuffer(bytes, absPath, options);
  } catch {
    return null;
  }
}

async function readPdfHeadTailBytesAsync(absPath: string, totalSize: number): Promise<Uint8Array> {
  if (totalSize <= PDF_HEAD_TAIL_BYTES * 2) {
    return readFile(absPath);
  }
  const fh = await open(absPath, 'r');
  try {
    const head = Buffer.allocUnsafe(PDF_HEAD_TAIL_BYTES);
    const tail = Buffer.allocUnsafe(PDF_HEAD_TAIL_BYTES);
    const headRes = await fh.read(head, 0, PDF_HEAD_TAIL_BYTES, 0);
    const tailRes = await fh.read(tail, 0, PDF_HEAD_TAIL_BYTES, totalSize - PDF_HEAD_TAIL_BYTES);
    return Buffer.concat([
      head.subarray(0, headRes.bytesRead),
      tail.subarray(0, tailRes.bytesRead),
    ]);
  } finally {
    await fh.close();
  }
}

/**
 * Non-blocking async variant of `extractEbookMetadataFromBuffer` backed by `fflate.unzip`.
 */
export async function extractEbookMetadataFromBufferAsync(
  bytes: Uint8Array,
  filenameOrFormat: string,
  options: { includeCover?: boolean } = {}
): Promise<EbookParsedMetadata | null> {
  const lower = filenameOrFormat.toLowerCase();
  const format: EbookFormat | null =
    lower === 'epub' ||
    lower === 'azw3' ||
    lower === 'mobi' ||
    lower === 'fb2' ||
    lower === 'cbz' ||
    lower === 'pdf'
      ? (lower as EbookFormat)
      : detectEbookFormatFromFilename(filenameOrFormat);

  if (!format) return null;

  switch (format) {
    case 'epub':
      return extractEpubMetadataFromBufferAsync(bytes, options);
    case 'fb2': {
      const ext = getEbookExtension(filenameOrFormat);
      const isZipped =
        ext === '.fb2.zip' ||
        ext === '.fbz' ||
        (bytes.byteLength >= 4 &&
          bytes[0] === 0x50 &&
          bytes[1] === 0x4b &&
          bytes[2] === 0x03 &&
          bytes[3] === 0x04);
      return extractFb2MetadataFromBufferAsync(bytes, isZipped, options);
    }
    case 'cbz':
      return extractCbzMetadataFromBufferAsync(bytes, options);
    case 'mobi':
    case 'azw3':
      return extractMobiMetadataFromBuffer(bytes, options);
    case 'pdf':
      return extractPdfMetadataFromBuffer(bytes);
  }
}

/**
 * Non-blocking async variant of `extractEbookMetadataFromFile` using `fs/promises` + async `fflate`.
 */
export async function extractEbookMetadataFromFileAsync(
  absPath: string,
  options: { includeCover?: boolean } = {}
): Promise<EbookParsedMetadata | null> {
  try {
    const st = await stat(absPath);
    if (!st.isFile() || st.size < 20 || st.size > MAX_EBOOK_BYTES) return null;
    if (detectEbookFormatFromFilename(absPath) === 'pdf') {
      return extractPdfMetadataFromBuffer(await readPdfHeadTailBytesAsync(absPath, st.size));
    }
    const bytes = await readFile(absPath);
    return extractEbookMetadataFromBufferAsync(bytes, absPath, options);
  } catch {
    return null;
  }
}
