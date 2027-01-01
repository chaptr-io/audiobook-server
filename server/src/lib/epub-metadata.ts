import { posix } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { validateEbookBuffer } from './ebook-formats';
import { decodeHtmlEntities } from './epub-text-extract';
import { unzipAsync } from './fflate-async';
import { parsePublishedDateString } from './metadata-utils';

interface EpubCoverImage {
  bytes: Uint8Array;
  mimeType: string;
  href: string;
}

export interface EpubParsedMetadata {
  title: string | null;
  subtitle: string | null;
  authors: string[];
  description: string | null;
  publisher: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  language: string | null;
  genres: string[];
  isbn: string | null;
  asin: string | null;
  series: string | null;
  seriesIndex: string | null;
  coverHref: string | null;
  coverZipPath: string | null;
  coverMimeType: string | null;
  cover?: EpubCoverImage | null;
  rawTags?: Record<string, string>;
}

interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string[];
}

function parseXmlAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(tag)) !== null) {
    attrs[m[1]!.toLowerCase()] = decodeHtmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function stripTagsAndDecode(raw: string): string {
  const firstDecoded = decodeHtmlEntities(raw);
  const withoutComments = firstDecoded.replace(/<!--[\s\S]*?-->/g, ' ');
  const withBreaks = withoutComments.replace(
    /<\/?(?:p|div|br|li|blockquote|h[1-6]|hr)\b[^>]*>/gi,
    '\n'
  );
  const stripped = withBreaks.replace(/<[^>]+>/g, '');
  const decoded = decodeHtmlEntities(stripped);
  return decoded
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n')
    .trim();
}

function cleanInlineText(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveZipEntry(files: Record<string, Uint8Array>, targetPath: string): Uint8Array | null {
  const normalized = targetPath.replace(/^\/+/, '');
  if (files[normalized]) return files[normalized]!;
  let decoded = normalized;
  try {
    decoded = decodeURIComponent(normalized);
  } catch {
    // keep raw
  }
  if (files[decoded]) return files[decoded]!;
  const lower = decoded.toLowerCase();
  for (const key of Object.keys(files)) {
    if (key.toLowerCase() === lower) {
      return files[key]!;
    }
  }
  return null;
}

function resolveOpfRelativePath(opfDir: string, href: string): string {
  const cleanHref = href.split('#')[0]!.split('?')[0]!;
  const joined = opfDir
    ? posix.normalize(posix.join(opfDir, cleanHref))
    : posix.normalize(cleanHref);
  return joined.replace(/^\/+/, '');
}

function normalizeIsbnCandidate(raw: string): string | null {
  const cleaned = raw
    .replace(/^urn:isbn:/i, '')
    .replace(/^isbn[:\s-]*/i, '')
    .replace(/[^0-9Xx]/g, '')
    .toUpperCase();
  if (/^\d{13}$/.test(cleaned) && (cleaned.startsWith('978') || cleaned.startsWith('979'))) {
    return cleaned;
  }
  if (/^\d{9}[\dX]$/.test(cleaned)) {
    return cleaned;
  }
  return null;
}

function normalizeAsinCandidate(raw: string, explicitScheme: boolean): string | null {
  const cleaned = raw
    .replace(/^urn:asin:/i, '')
    .replace(/^asin[:\s-]*/i, '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(cleaned)) return null;
  if (explicitScheme) return cleaned;
  if (cleaned.startsWith('B0')) return cleaned;
  return null;
}

function normalizeSeriesIndex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Normalize "1.0" -> "1", "2.50" -> "2.5", keep non-numeric like "0.5" or "1-3"
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) {
      return Number.isInteger(num) ? String(num) : String(num);
    }
  }
  return trimmed;
}

const NON_AUTHOR_CREATOR_ROLES = new Set([
  'ill',
  'trl',
  'edt',
  'nrt',
  'pbl',
  'bkd',
  'cov',
  'cnd',
  'prf',
  'red',
  'adp',
]);

function appendRawTag(rawTags: Record<string, string>, key: string, value: string): void {
  const k = key.trim();
  const v = value.trim();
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

function extractOpfRawTags(metadataXml: string): Record<string, string> {
  const rawTags: Record<string, string> = {};

  // Dublin Core elements (<dc:title>, <dc:creator>, <dc:identifier>, etc.)
  const dcRe = /<(dc:[a-zA-Z0-9_-]+)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let dcMatch: RegExpExecArray | null;
  while ((dcMatch = dcRe.exec(metadataXml)) !== null) {
    const tagName = dcMatch[1]!.toLowerCase();
    const attrs = parseXmlAttributes(dcMatch[2] ?? '');
    const rawBody = dcMatch[3] ?? '';
    const value =
      tagName === 'dc:description' ? stripTagsAndDecode(rawBody) : cleanInlineText(rawBody);
    if (!value) continue;
    const qualifier =
      attrs['opf:scheme'] ??
      attrs.scheme ??
      attrs['opf:role'] ??
      attrs.role ??
      attrs['opf:event'] ??
      attrs.event ??
      '';
    const key = qualifier.trim() ? `${tagName}[${qualifier.trim()}]` : tagName;
    appendRawTag(rawTags, key, value);
  }

  // EPUB3 <meta property="..." [refines="#id"]>value</meta>
  const epub3MetaRe = /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?meta>/gi;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = epub3MetaRe.exec(metadataXml)) !== null) {
    const attrs = parseXmlAttributes(metaMatch[1] ?? '');
    const prop = (attrs.property ?? '').trim();
    const value = cleanInlineText(metaMatch[2] ?? '');
    if (!prop || !value) continue;
    const refines = attrs.refines?.replace(/^#/, '').trim();
    const key = refines ? `meta:${prop} (#${refines})` : `meta:${prop}`;
    appendRawTag(rawTags, key, value);
  }

  // EPUB2 <meta name="..." content="..."/>
  const selfMetaRe = /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*?)\/?\s*>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = selfMetaRe.exec(metadataXml)) !== null) {
    const attrs = parseXmlAttributes(sm[1] ?? '');
    const name = (attrs.name ?? '').trim();
    const content = (attrs.content ?? '').trim();
    if (!name || !content) continue;
    appendRawTag(rawTags, `meta:${name}`, content);
  }

  return rawTags;
}

/**
 * Parses OPF XML metadata and manifest cover location without decompressing
 * chapter XHTML files.
 */
export function parseOpfMetadataXml(opfXml: string, opfPath: string): EpubParsedMetadata {
  const opfDir = posix.dirname(opfPath) === '.' ? '' : posix.dirname(opfPath);
  const metadataMatch = opfXml.match(
    /<(?:[a-zA-Z0-9_-]+:)?metadata\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?metadata>/i
  );
  const metadataXml = metadataMatch?.[1] ?? opfXml;

  // Collect EPUB3 <meta refines="#id" property="...">value</meta>
  const refinements = new Map<string, Array<{ property: string; value: string }>>();
  const epub3MetaRe = /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?meta>/gi;
  const collections: Array<{ id: string | null; name: string }> = [];
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = epub3MetaRe.exec(metadataXml)) !== null) {
    const attrs = parseXmlAttributes(metaMatch[1] ?? '');
    const value = cleanInlineText(metaMatch[2] ?? '');
    if (!value) continue;
    const refines = attrs.refines?.replace(/^#/, '').trim();
    const prop = (attrs.property ?? '').toLowerCase();
    if (refines && prop) {
      const list = refinements.get(refines) ?? [];
      list.push({ property: prop, value });
      refinements.set(refines, list);
    } else if (prop === 'belongs-to-collection') {
      collections.push({ id: attrs.id?.trim() || null, name: value });
    }
  }

  // Collect EPUB2 <meta name="..." content="..."/>
  let calibreSeries: string | null = null;
  let calibreSeriesIndex: string | null = null;
  let epub2CoverId: string | null = null;
  const selfMetaRe = /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*?)\/?\s*>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = selfMetaRe.exec(metadataXml)) !== null) {
    const attrs = parseXmlAttributes(sm[1] ?? '');
    const name = (attrs.name ?? '').toLowerCase();
    const content = (attrs.content ?? '').trim();
    if (!name || !content) continue;
    if (name === 'calibre:series') calibreSeries = content;
    else if (name === 'calibre:series_index') calibreSeriesIndex = content;
    else if (name === 'cover') epub2CoverId = content;
  }

  // Titles (dc:title)
  let title: string | null = null;
  let subtitle: string | null = null;
  const titleRe = /<dc:title\b([^>]*)>([\s\S]*?)<\/dc:title>/gi;
  const rawTitles: Array<{ text: string; titleType: string | null }> = [];
  let tm: RegExpExecArray | null;
  while ((tm = titleRe.exec(metadataXml)) !== null) {
    const attrs = parseXmlAttributes(tm[1] ?? '');
    const text = cleanInlineText(tm[2] ?? '');
    if (!text) continue;
    const id = attrs.id?.trim();
    const refs = id ? (refinements.get(id) ?? []) : [];
    const titleType = refs.find((r) => r.property === 'title-type')?.value.toLowerCase() ?? null;
    rawTitles.push({ text, titleType });
  }
  const mainTitleEntry = rawTitles.find((t) => t.titleType === 'main') ?? rawTitles[0];
  if (mainTitleEntry) title = mainTitleEntry.text;
  const subtitleEntry = rawTitles.find((t) => t.titleType === 'subtitle');
  if (subtitleEntry && subtitleEntry.text !== title) {
    subtitle = subtitleEntry.text;
  }

  // Creators / Authors (dc:creator)
  const creatorRe = /<dc:creator\b([^>]*)>([\s\S]*?)<\/dc:creator>/gi;
  const authorCandidates: Array<{ name: string; role: string | null }> = [];
  let cm: RegExpExecArray | null;
  while ((cm = creatorRe.exec(metadataXml)) !== null) {
    const attrs = parseXmlAttributes(cm[1] ?? '');
    const name = cleanInlineText(cm[2] ?? '');
    if (!name) continue;
    const id = attrs.id?.trim();
    const refs = id ? (refinements.get(id) ?? []) : [];
    const role =
      (attrs['opf:role'] ?? attrs.role ?? refs.find((r) => r.property === 'role')?.value ?? '')
        .trim()
        .toLowerCase() || null;
    authorCandidates.push({ name, role });
  }
  const explicitAuthors = authorCandidates.filter(
    (c) => !c.role || c.role === 'aut' || !NON_AUTHOR_CREATOR_ROLES.has(c.role)
  );
  const chosenCreators = explicitAuthors.length > 0 ? explicitAuthors : authorCandidates;
  const seenAuthors = new Set<string>();
  const authors: string[] = [];
  for (const c of chosenCreators) {
    const key = c.name.toLowerCase();
    if (!seenAuthors.has(key)) {
      seenAuthors.add(key);
      authors.push(c.name);
    }
  }

  // Description (dc:description)
  const descMatch = metadataXml.match(/<dc:description\b[^>]*>([\s\S]*?)<\/dc:description>/i);
  const description = descMatch ? stripTagsAndDecode(descMatch[1] ?? '') || null : null;

  // Publisher (dc:publisher)
  const pubMatch = metadataXml.match(/<dc:publisher\b[^>]*>([\s\S]*?)<\/dc:publisher>/i);
  const publisher = pubMatch ? cleanInlineText(pubMatch[1] ?? '') || null : null;

  // Date (dc:date)
  let publishedYear: number | null = null;
  let publishedDate: string | null = null;
  const dateRe = /<dc:date\b([^>]*)>([\s\S]*?)<\/dc:date>/gi;
  let dm: RegExpExecArray | null;
  while ((dm = dateRe.exec(metadataXml)) !== null) {
    const attrs = parseXmlAttributes(dm[1] ?? '');
    const event = (attrs['opf:event'] ?? attrs.event ?? '').toLowerCase();
    if (event === 'modification' && publishedYear !== null) continue;
    const rawDate = cleanInlineText(dm[2] ?? '');
    const parsed = parsePublishedDateString(rawDate);
    if (parsed.publishedYear !== null) {
      publishedYear = parsed.publishedYear;
      publishedDate = parsed.publishedDate;
      if (event === 'publication' || event === 'original-publication') break;
    }
  }

  // Language (dc:language)
  const langMatch = metadataXml.match(/<dc:language\b[^>]*>([\s\S]*?)<\/dc:language>/i);
  const language = langMatch ? cleanInlineText(langMatch[1] ?? '') || null : null;

  // Subjects / Genres (dc:subject)
  const subjectRe = /<dc:subject\b[^>]*>([\s\S]*?)<\/dc:subject>/gi;
  const seenGenres = new Set<string>();
  const genres: string[] = [];
  let subm: RegExpExecArray | null;
  while ((subm = subjectRe.exec(metadataXml)) !== null) {
    const val = cleanInlineText(subm[1] ?? '');
    if (!val) continue;
    const key = val.toLowerCase();
    if (!seenGenres.has(key)) {
      seenGenres.add(key);
      genres.push(val);
    }
  }

  // Identifiers (dc:identifier) -> ISBN-13 preferred over ISBN-10, plus ASIN
  let isbn13: string | null = null;
  let isbn10: string | null = null;
  let asin: string | null = null;
  const idRe = /<dc:identifier\b([^>]*)>([\s\S]*?)<\/dc:identifier>/gi;
  let idm: RegExpExecArray | null;
  while ((idm = idRe.exec(metadataXml)) !== null) {
    const attrs = parseXmlAttributes(idm[1] ?? '');
    const rawVal = cleanInlineText(idm[2] ?? '');
    if (!rawVal) continue;
    const idAttr = attrs.id?.trim();
    const refs = idAttr ? (refinements.get(idAttr) ?? []) : [];
    const scheme = (
      attrs['opf:scheme'] ??
      attrs.scheme ??
      refs.find((r) => r.property === 'identifier-type')?.value ??
      ''
    )
      .trim()
      .toLowerCase();

    const isExplicitIsbn = scheme.includes('isbn') || /^urn:isbn:/i.test(rawVal);
    const isExplicitAsin = scheme.includes('asin') || /^urn:asin:/i.test(rawVal);

    if (isExplicitAsin || (!isExplicitIsbn && !asin)) {
      const candidateAsin = normalizeAsinCandidate(rawVal, isExplicitAsin);
      if (candidateAsin && !asin) asin = candidateAsin;
    }

    const candidateIsbn = normalizeIsbnCandidate(rawVal);
    if (candidateIsbn) {
      if (candidateIsbn.length === 13 && !isbn13) isbn13 = candidateIsbn;
      else if (candidateIsbn.length === 10 && !isbn10) isbn10 = candidateIsbn;
    }
  }
  const isbn = isbn13 ?? isbn10;

  // Series: prefer EPUB3 belongs-to-collection (series type), fallback to Calibre meta
  let series: string | null = null;
  let seriesIndex: string | null = null;
  if (collections.length > 0) {
    const seriesCol =
      collections.find((col) => {
        if (!col.id) return false;
        const refs = refinements.get(col.id) ?? [];
        const ctype = refs.find((r) => r.property === 'collection-type')?.value.toLowerCase();
        return ctype === 'series';
      }) ?? collections[0]!;
    series = seriesCol.name;
    if (seriesCol.id) {
      const refs = refinements.get(seriesCol.id) ?? [];
      const pos = refs.find((r) => r.property === 'group-position')?.value;
      seriesIndex = normalizeSeriesIndex(pos);
    }
  }
  if (!series && calibreSeries) {
    series = calibreSeries;
    seriesIndex = normalizeSeriesIndex(calibreSeriesIndex);
  } else if (series && !seriesIndex && calibreSeriesIndex) {
    seriesIndex = normalizeSeriesIndex(calibreSeriesIndex);
  }

  // Manifest items -> locate cover image
  const manifestItems: ManifestItem[] = [];
  const manifestById = new Map<string, ManifestItem>();
  const itemRe = /<(?:[a-zA-Z0-9_-]+:)?item\b([^>]*?)\/?\s*>/gi;
  let im: RegExpExecArray | null;
  while ((im = itemRe.exec(opfXml)) !== null) {
    const attrs = parseXmlAttributes(im[1] ?? '');
    if (!attrs.id || !attrs.href) continue;
    const item: ManifestItem = {
      id: attrs.id,
      href: attrs.href,
      mediaType: (attrs['media-type'] ?? '').toLowerCase(),
      properties: (attrs.properties ?? '').toLowerCase().split(/\s+/).filter(Boolean),
    };
    manifestItems.push(item);
    manifestById.set(item.id, item);
  }

  const ALLOWED_COVER_MIMES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/gif',
  ]);
  const isSafeCoverMime = (mime: string) => ALLOWED_COVER_MIMES.has(mime.toLowerCase());

  let coverItem: ManifestItem | null =
    manifestItems.find(
      (item) => item.properties.includes('cover-image') && isSafeCoverMime(item.mediaType)
    ) ?? null;

  if (!coverItem && epub2CoverId) {
    const byId = manifestById.get(epub2CoverId);
    if (byId && isSafeCoverMime(byId.mediaType)) {
      coverItem = byId;
    } else {
      // Some older EPUBs put an href directly in <meta name="cover" content="images/cover.jpg">
      const byHref = manifestItems.find(
        (item) =>
          isSafeCoverMime(item.mediaType) &&
          (item.href === epub2CoverId ||
            item.href.toLowerCase().endsWith(`/${epub2CoverId.toLowerCase()}`))
      );
      if (byHref) coverItem = byHref;
    }
  }

  if (!coverItem) {
    coverItem =
      manifestItems.find(
        (item) =>
          isSafeCoverMime(item.mediaType) &&
          (/\bcover\b/i.test(item.id) || /(?:^|\/)cover\.[a-z0-9]+$/i.test(item.href))
      ) ?? null;
  }

  const coverHref = coverItem?.href ?? null;
  const coverZipPath = coverItem ? resolveOpfRelativePath(opfDir, coverItem.href) : null;
  const coverMimeType = coverItem?.mediaType ?? null;

  return {
    title,
    subtitle,
    authors,
    description,
    publisher,
    publishedYear,
    publishedDate,
    language,
    genres,
    isbn,
    asin,
    series,
    seriesIndex,
    coverHref,
    coverZipPath,
    coverMimeType,
    rawTags: extractOpfRawTags(metadataXml),
  };
}

/**
 * Extracts OPF metadata (and optionally embedded cover bytes) from an EPUB buffer
 * using filtered unzipping so chapter XHTML/media files are never inflated.
 */
export function extractEpubMetadataFromBuffer(
  epubBytes: Uint8Array,
  options: { includeCover?: boolean } = {}
): EpubParsedMetadata | null {
  const valid = validateEbookBuffer(epubBytes, 'book.epub');
  if (!valid.ok) return null;

  const MAX_META_ENTRY_BYTES = 4 * 1024 * 1024; // 4 MiB
  const MAX_COVER_INFLATED_BYTES = 25 * 1024 * 1024; // 25 MiB

  try {
    // Pass 1: inflate only container.xml and *.opf files with size caps
    let metaTotal = 0;
    let metaCount = 0;
    const metaFiles = unzipSync(epubBytes, {
      filter: (file) => {
        const lower = file.name.toLowerCase();
        if (lower !== 'meta-inf/container.xml' && !lower.endsWith('.opf')) return false;
        if (metaCount >= 20) return false;
        const orig = file.originalSize ?? 0;
        if (orig > MAX_META_ENTRY_BYTES || metaTotal + orig > MAX_META_ENTRY_BYTES * 2) {
          throw new Error('EPUB metadata entry exceeds safe decompression limit');
        }
        metaTotal += orig;
        metaCount++;
        return true;
      },
    });

    const containerBytes = resolveZipEntry(metaFiles, 'META-INF/container.xml');
    if (!containerBytes) return null;
    const containerXml = strFromU8(containerBytes);
    const rootfileMatch = containerXml.match(/<(?:[a-zA-Z0-9_-]+:)?rootfile\b[^>]*>/i);
    if (!rootfileMatch) return null;
    const rootAttrs = parseXmlAttributes(rootfileMatch[0]);
    const opfPath = rootAttrs['full-path'];
    if (!opfPath) return null;

    let opfBytes = resolveZipEntry(metaFiles, opfPath);
    if (!opfBytes) {
      // Fallback if OPF file does not end with .opf
      const opfLower = opfPath.replace(/^\/+/, '').toLowerCase();
      const single = unzipSync(epubBytes, {
        filter: (file) => {
          if (file.name.replace(/^\/+/, '').toLowerCase() !== opfLower) return false;
          if ((file.originalSize ?? 0) > MAX_META_ENTRY_BYTES) {
            throw new Error('EPUB OPF entry exceeds safe decompression limit');
          }
          return true;
        },
      });
      opfBytes = resolveZipEntry(single, opfPath);
    }
    if (!opfBytes) return null;

    const opfXml = strFromU8(opfBytes);
    const parsed = parseOpfMetadataXml(opfXml, opfPath);

    if (options.includeCover && parsed.coverZipPath) {
      const targetLower = parsed.coverZipPath.toLowerCase();
      let decodedLower = targetLower;
      try {
        decodedLower = decodeURIComponent(parsed.coverZipPath).toLowerCase();
      } catch {
        // ignore
      }
      const coverFiles = unzipSync(epubBytes, {
        filter: (file) => {
          const n = file.name.replace(/^\/+/, '').toLowerCase();
          if (n !== targetLower && n !== decodedLower) return false;
          if ((file.originalSize ?? 0) > MAX_COVER_INFLATED_BYTES) {
            throw new Error('EPUB cover entry exceeds safe decompression limit');
          }
          return true;
        },
      });
      const coverBytes = resolveZipEntry(coverFiles, parsed.coverZipPath);
      if (coverBytes && coverBytes.byteLength > 0) {
        parsed.cover = {
          bytes: coverBytes,
          mimeType: parsed.coverMimeType || 'image/jpeg',
          href: parsed.coverHref ?? parsed.coverZipPath,
        };
      } else {
        parsed.cover = null;
      }
    }

    return parsed;
  } catch {
    return null;
  }
}

/**
 * Non-blocking async variant of `extractEpubMetadataFromBuffer` backed by `fflate.unzip`.
 */
export async function extractEpubMetadataFromBufferAsync(
  epubBytes: Uint8Array,
  options: { includeCover?: boolean } = {}
): Promise<EpubParsedMetadata | null> {
  const valid = validateEbookBuffer(epubBytes, 'book.epub');
  if (!valid.ok) return null;

  const MAX_META_ENTRY_BYTES = 4 * 1024 * 1024; // 4 MiB
  const MAX_COVER_INFLATED_BYTES = 25 * 1024 * 1024; // 25 MiB

  try {
    let metaTotal = 0;
    let metaCount = 0;
    const metaFiles = await unzipAsync(epubBytes, {
      filter: (file) => {
        const lower = file.name.toLowerCase();
        if (lower !== 'meta-inf/container.xml' && !lower.endsWith('.opf')) return false;
        if (metaCount >= 20) return false;
        const orig = file.originalSize ?? 0;
        if (orig > MAX_META_ENTRY_BYTES || metaTotal + orig > MAX_META_ENTRY_BYTES * 2) {
          throw new Error('EPUB metadata entry exceeds safe decompression limit');
        }
        metaTotal += orig;
        metaCount++;
        return true;
      },
    });

    const containerBytes = resolveZipEntry(metaFiles, 'META-INF/container.xml');
    if (!containerBytes) return null;
    const containerXml = strFromU8(containerBytes);
    const rootfileMatch = containerXml.match(/<(?:[a-zA-Z0-9_-]+:)?rootfile\b[^>]*>/i);
    if (!rootfileMatch) return null;
    const rootAttrs = parseXmlAttributes(rootfileMatch[0]);
    const opfPath = rootAttrs['full-path'];
    if (!opfPath) return null;

    let opfBytes = resolveZipEntry(metaFiles, opfPath);
    if (!opfBytes) {
      const opfLower = opfPath.replace(/^\/+/, '').toLowerCase();
      const single = await unzipAsync(epubBytes, {
        filter: (file) => {
          if (file.name.replace(/^\/+/, '').toLowerCase() !== opfLower) return false;
          if ((file.originalSize ?? 0) > MAX_META_ENTRY_BYTES) {
            throw new Error('EPUB OPF entry exceeds safe decompression limit');
          }
          return true;
        },
      });
      opfBytes = resolveZipEntry(single, opfPath);
    }
    if (!opfBytes) return null;

    const opfXml = strFromU8(opfBytes);
    const parsed = parseOpfMetadataXml(opfXml, opfPath);

    if (options.includeCover && parsed.coverZipPath) {
      const targetLower = parsed.coverZipPath.toLowerCase();
      let decodedLower = targetLower;
      try {
        decodedLower = decodeURIComponent(parsed.coverZipPath).toLowerCase();
      } catch {
        // ignore
      }
      const coverFiles = await unzipAsync(epubBytes, {
        filter: (file) => {
          const n = file.name.replace(/^\/+/, '').toLowerCase();
          if (n !== targetLower && n !== decodedLower) return false;
          if ((file.originalSize ?? 0) > MAX_COVER_INFLATED_BYTES) {
            throw new Error('EPUB cover entry exceeds safe decompression limit');
          }
          return true;
        },
      });
      const coverBytes = resolveZipEntry(coverFiles, parsed.coverZipPath);
      if (coverBytes && coverBytes.byteLength > 0) {
        parsed.cover = {
          bytes: coverBytes,
          mimeType: parsed.coverMimeType || 'image/jpeg',
          href: parsed.coverHref ?? parsed.coverZipPath,
        };
      } else {
        parsed.cover = null;
      }
    }

    return parsed;
  } catch {
    return null;
  }
}
