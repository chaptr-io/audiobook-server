import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, posix } from 'node:path';
import { strFromU8, strToU8, type Unzipped, unzipSync, type Zippable, zipSync } from 'fflate';
import { MAX_EBOOK_BYTES, validateEbookBuffer } from './ebook-formats';
import { decodeHtmlEntities } from './epub-text-extract';
import { unzipAsync, zipAsync } from './fflate-async';
import { EMBED_TMP_PREFIX } from './temp-names';

export interface EpubEmbedCoverInput {
  bytes: Uint8Array;
  mimeType: string;
}

export interface EpubEmbedMetadataInput {
  title: string;
  subtitle?: string | null;
  authors: string[];
  description?: string | null;
  publisher?: string | null;
  publishedYear?: number | null;
  publishedDate?: string | null;
  language?: string | null;
  genres?: string[];
  tags?: string[];
  isbn?: string | null;
  asin?: string | null;
  series?: string | null;
  seriesIndex?: string | null;
  cover?: EpubEmbedCoverInput | null;
}

export interface EpubEmbedBufferResult {
  bytes: Uint8Array;
  coverEmbedded: boolean;
}

const MAX_TOTAL_UNZIP_BYTES = 200 * 1024 * 1024; // 200 MiB safety cap
const ALREADY_COMPRESSED_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.avif',
  '.woff',
  '.woff2',
  '.mp3',
  '.m4a',
  '.mp4',
  '.ogg',
  '.opus',
  '.zip',
]);
const ALLOWED_COVER_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function escapeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeXmlAttr(value: string): string {
  return escapeXmlText(value).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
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

function resolveOpfRelativePath(opfDir: string, href: string): string {
  const cleanHref = href.split('#')[0]!.split('?')[0]!;
  const joined = opfDir ? posix.join(opfDir, cleanHref) : cleanHref;
  return posix.normalize(joined).replace(/^\/+/, '');
}

function findZipEntryKey(files: Record<string, Uint8Array>, targetPath: string): string | null {
  if (targetPath in files) return targetPath;
  const normalized = targetPath.replace(/^\/+/, '');
  if (normalized in files) return normalized;
  const lower = normalized.toLowerCase();
  let decodedLower = lower;
  try {
    decodedLower = decodeURIComponent(normalized).toLowerCase();
  } catch {
    // ignore invalid percent-encoding
  }
  for (const key of Object.keys(files)) {
    const k = key.replace(/^\/+/, '').toLowerCase();
    if (k === lower || k === decodedLower) return key;
  }
  return null;
}

function extensionForCoverMime(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case 'image/png':
      return '.png';
    case 'image/webp':
      return '.webp';
    case 'image/gif':
      return '.gif';
    default:
      return '.jpg';
  }
}

function normalizeCoverMime(mimeType: string): string {
  const lower = mimeType.trim().toLowerCase();
  if (lower === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_COVER_MIMES.has(lower)) return lower;
  return 'image/jpeg';
}

function normalizeIdentifierCompare(value: string): string {
  return value
    .replace(/^(?:urn:isbn:|urn:asin:|isbn:|asin:)/i, '')
    .replace(/[-\s]/g, '')
    .toLowerCase();
}

interface ManifestCoverMatch {
  id: string;
  href: string;
  mediaType: string;
  fullTag: string;
  index: number;
}

function findManifestCoverItem(
  opfXml: string,
  epub2CoverId: string | null
): ManifestCoverMatch | null {
  const items: ManifestCoverMatch[] = [];
  const itemRe = /<(?:[a-zA-Z0-9_-]+:)?item\b([^>]*?)\/?\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(opfXml)) !== null) {
    const attrs = parseXmlAttributes(m[1] ?? '');
    if (!attrs.id || !attrs.href) continue;
    const mediaType = (attrs['media-type'] ?? '').toLowerCase();
    if (!ALLOWED_COVER_MIMES.has(mediaType)) continue;
    items.push({
      id: attrs.id,
      href: attrs.href,
      mediaType,
      fullTag: m[0],
      index: m.index,
    });
  }

  const byProperty = items.find((item) => {
    const attrs = parseXmlAttributes(item.fullTag);
    const props = (attrs.properties ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    return props.includes('cover-image');
  });
  if (byProperty) return byProperty;

  if (epub2CoverId) {
    const byId = items.find((item) => item.id === epub2CoverId);
    if (byId) return byId;
    const byHref = items.find(
      (item) =>
        item.href === epub2CoverId ||
        item.href.toLowerCase().endsWith(`/${epub2CoverId.toLowerCase()}`)
    );
    if (byHref) return byHref;
  }

  return (
    items.find(
      (item) => /\bcover\b/i.test(item.id) || /(?:^|\/)cover\.[a-z0-9]+$/i.test(item.href)
    ) ?? null
  );
}

/**
 * Updates OPF `<metadata>` (and optionally `<manifest>` for cover art) in-place,
 * preserving `unique-identifier`, unrelated metas, spine, guide, and all other XML.
 */
export function updateOpfXml(
  opfXml: string,
  input: EpubEmbedMetadataInput,
  options?: {
    coverHrefToInsert?: string | null;
    coverMimeType?: string | null;
    existingCoverItem?: ManifestCoverMatch | null;
  }
): { opfXml: string; coverItemId: string | null } {
  const packageMatch = opfXml.match(/<(?:[a-zA-Z0-9_-]+:)?package\b([^>]*)>/i);
  const packageAttrs = packageMatch ? parseXmlAttributes(packageMatch[1] ?? '') : {};
  const uniqueIdName = packageAttrs['unique-identifier']?.trim() || null;

  const metadataRe =
    /(<([a-zA-Z0-9_-]+:)?metadata\b([^>]*)>)([\s\S]*?)(<\/(?:[a-zA-Z0-9_-]+:)?metadata>)/i;
  const metaMatch = opfXml.match(metadataRe);
  if (!metaMatch) {
    throw new Error('EPUB OPF file is missing a <metadata> section');
  }

  let openTag = metaMatch[1]!;
  const openTagAttrs = metaMatch[3] ?? '';
  let inner = metaMatch[4]!;
  const closeTag = metaMatch[5]!;

  // Ensure dc and opf XML namespaces exist on either <package> or <metadata>
  const combinedNsScope = `${packageMatch?.[1] ?? ''} ${openTagAttrs}`;
  if (!/\bxmlns:dc\s*=/i.test(combinedNsScope)) {
    openTag = openTag.replace(/>$/, ' xmlns:dc="http://purl.org/dc/elements/1.1/">');
  }
  if (!/\bxmlns:opf\s*=/i.test(combinedNsScope)) {
    openTag = openTag.replace(/>$/, ' xmlns:opf="http://www.idpf.org/2007/opf">');
  }

  // Track IDs of removed elements so we also remove their EPUB3 <meta refines="#id"> tags
  const removedRefIds = new Set<string>();
  const collectId = (attrsStr: string) => {
    const attrs = parseXmlAttributes(attrsStr);
    if (attrs.id?.trim()) removedRefIds.add(attrs.id.trim());
  };

  // Preserve existing EPUB2 cover id if we are not replacing cover
  let preservedCoverMetaId: string | null = null;
  const selfMetaScanRe = /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*?)\/?\s*>/gi;
  let scanM: RegExpExecArray | null;
  while ((scanM = selfMetaScanRe.exec(inner)) !== null) {
    const attrs = parseXmlAttributes(scanM[1] ?? '');
    if ((attrs.name ?? '').toLowerCase() === 'cover' && attrs.content?.trim()) {
      preservedCoverMetaId = attrs.content.trim();
    }
  }

  // Remove managed Dublin Core tags we are replacing
  inner = inner.replace(/<dc:title\b([^>]*)>[\s\S]*?<\/dc:title>\s*/gi, (_m, attrs: string) => {
    collectId(attrs);
    return '';
  });

  if (input.authors.length > 0) {
    inner = inner.replace(
      /<dc:creator\b([^>]*)>[\s\S]*?<\/dc:creator>\s*/gi,
      (_m, attrs: string) => {
        collectId(attrs);
        return '';
      }
    );
  }

  inner = inner.replace(
    /<dc:description\b([^>]*)>[\s\S]*?<\/dc:description>\s*/gi,
    (_m, attrs: string) => {
      collectId(attrs);
      return '';
    }
  );
  inner = inner.replace(
    /<dc:publisher\b([^>]*)>[\s\S]*?<\/dc:publisher>\s*/gi,
    (_m, attrs: string) => {
      collectId(attrs);
      return '';
    }
  );
  inner = inner.replace(/<dc:date\b([^>]*)>[\s\S]*?<\/dc:date>\s*/gi, (_m, attrs: string) => {
    collectId(attrs);
    return '';
  });
  if (input.language?.trim()) {
    inner = inner.replace(
      /<dc:language\b([^>]*)>[\s\S]*?<\/dc:language>\s*/gi,
      (_m, attrs: string) => {
        collectId(attrs);
        return '';
      }
    );
  }
  inner = inner.replace(/<dc:subject\b([^>]*)>[\s\S]*?<\/dc:subject>\s*/gi, (_m, attrs: string) => {
    collectId(attrs);
    return '';
  });

  // Remove non-unique-identifier ISBN/ASIN identifiers so we don't duplicate them,
  // while always preserving the package's unique-identifier!
  const preservedIdentifierNorms = new Set<string>();
  inner = inner.replace(
    /<dc:identifier\b([^>]*)>([\s\S]*?)<\/dc:identifier>\s*/gi,
    (full, attrsStr: string, val: string) => {
      const attrs = parseXmlAttributes(attrsStr);
      const idAttr = attrs.id?.trim() || null;
      if (uniqueIdName && idAttr === uniqueIdName) {
        preservedIdentifierNorms.add(normalizeIdentifierCompare(val));
        return full;
      }
      const scheme = (attrs['opf:scheme'] ?? attrs.scheme ?? '').trim().toLowerCase();
      const trimmedVal = val.trim();
      const isManagedId =
        scheme.includes('isbn') ||
        scheme.includes('asin') ||
        /^urn:(?:isbn|asin):/i.test(trimmedVal) ||
        idAttr === 'as-isbn' ||
        idAttr === 'as-asin';
      if (isManagedId) {
        if (idAttr) removedRefIds.add(idAttr);
        return '';
      }
      preservedIdentifierNorms.add(normalizeIdentifierCompare(val));
      return full;
    }
  );

  // Remove existing series metas (both EPUB3 belongs-to-collection and Calibre)
  inner = inner.replace(
    /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*)>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?meta>\s*/gi,
    (full, attrsStr: string) => {
      const attrs = parseXmlAttributes(attrsStr);
      const prop = (attrs.property ?? '').trim().toLowerCase();
      if (prop === 'belongs-to-collection') {
        if (attrs.id?.trim()) removedRefIds.add(attrs.id.trim());
        return '';
      }
      if (prop === 'dcterms:modified') {
        return '';
      }
      return full;
    }
  );
  inner = inner.replace(
    /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*?)\/?\s*>\s*/gi,
    (full, attrsStr: string) => {
      const attrs = parseXmlAttributes(attrsStr);
      const name = (attrs.name ?? '').trim().toLowerCase();
      if (name === 'calibre:series' || name === 'calibre:series_index') {
        return '';
      }
      if (name === 'cover' && (options?.existingCoverItem || options?.coverHrefToInsert)) {
        return '';
      }
      return full;
    }
  );

  // Remove any orphaned EPUB3 <meta refines="#removedId"> elements
  if (removedRefIds.size > 0) {
    inner = inner.replace(
      /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*)>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?meta>\s*/gi,
      (full, attrsStr: string) => {
        const attrs = parseXmlAttributes(attrsStr);
        const refines = attrs.refines?.replace(/^#/, '').trim();
        if (refines && removedRefIds.has(refines)) {
          return '';
        }
        return full;
      }
    );
  }

  // Build new metadata XML lines
  const lines: string[] = [];
  const trimmedTitle = input.title.trim();
  const trimmedSubtitle = input.subtitle?.trim() || '';
  if (trimmedTitle) {
    lines.push(`    <dc:title id="as-title-main">${escapeXmlText(trimmedTitle)}</dc:title>`);
    if (trimmedSubtitle) {
      lines.push(`    <meta refines="#as-title-main" property="title-type">main</meta>`);
      lines.push(`    <dc:title id="as-title-sub">${escapeXmlText(trimmedSubtitle)}</dc:title>`);
      lines.push(`    <meta refines="#as-title-sub" property="title-type">subtitle</meta>`);
    }
  }

  const cleanAuthors = input.authors.map((a) => a.trim()).filter(Boolean);
  for (let i = 0; i < cleanAuthors.length; i++) {
    lines.push(
      `    <dc:creator id="as-author-${i + 1}" opf:role="aut">${escapeXmlText(cleanAuthors[i]!)}</dc:creator>`
    );
  }

  const trimmedDesc = input.description?.trim();
  if (trimmedDesc) {
    lines.push(`    <dc:description>${escapeXmlText(trimmedDesc)}</dc:description>`);
  }

  const trimmedPub = input.publisher?.trim();
  if (trimmedPub) {
    lines.push(`    <dc:publisher>${escapeXmlText(trimmedPub)}</dc:publisher>`);
  }

  const dateStr =
    input.publishedDate?.trim() || (input.publishedYear != null ? String(input.publishedYear) : '');
  if (dateStr) {
    lines.push(`    <dc:date>${escapeXmlText(dateStr)}</dc:date>`);
  }

  const trimmedLang = input.language?.trim();
  if (trimmedLang) {
    lines.push(`    <dc:language>${escapeXmlText(trimmedLang)}</dc:language>`);
  }

  const seenSubjects = new Set<string>();
  for (const subject of [...(input.genres ?? []), ...(input.tags ?? [])]) {
    const clean = subject.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seenSubjects.has(key)) continue;
    seenSubjects.add(key);
    lines.push(`    <dc:subject>${escapeXmlText(clean)}</dc:subject>`);
  }

  const trimmedIsbn = input.isbn?.trim();
  if (trimmedIsbn && !preservedIdentifierNorms.has(normalizeIdentifierCompare(trimmedIsbn))) {
    lines.push(
      `    <dc:identifier id="as-isbn" opf:scheme="ISBN">${escapeXmlText(trimmedIsbn)}</dc:identifier>`
    );
  }

  const trimmedAsin = input.asin?.trim();
  if (trimmedAsin && !preservedIdentifierNorms.has(normalizeIdentifierCompare(trimmedAsin))) {
    lines.push(
      `    <dc:identifier id="as-asin" opf:scheme="ASIN">${escapeXmlText(trimmedAsin)}</dc:identifier>`
    );
  }

  const trimmedSeries = input.series?.trim();
  const trimmedSeriesIndex = input.seriesIndex?.trim() || '';
  if (trimmedSeries) {
    lines.push(
      `    <meta property="belongs-to-collection" id="as-series-1">${escapeXmlText(trimmedSeries)}</meta>`
    );
    lines.push(`    <meta refines="#as-series-1" property="collection-type">series</meta>`);
    if (trimmedSeriesIndex) {
      lines.push(
        `    <meta refines="#as-series-1" property="group-position">${escapeXmlText(trimmedSeriesIndex)}</meta>`
      );
    }
    lines.push(`    <meta name="calibre:series" content="${escapeXmlAttr(trimmedSeries)}"/>`);
    if (trimmedSeriesIndex) {
      lines.push(
        `    <meta name="calibre:series_index" content="${escapeXmlAttr(trimmedSeriesIndex)}"/>`
      );
    }
  }

  // Cover meta reference
  let coverItemId: string | null = null;
  if (options?.existingCoverItem) {
    coverItemId = options.existingCoverItem.id;
    lines.push(`    <meta name="cover" content="${escapeXmlAttr(coverItemId)}"/>`);
  } else if (options?.coverHrefToInsert) {
    coverItemId = 'as-cover-image';
    lines.push(`    <meta name="cover" content="${escapeXmlAttr(coverItemId)}"/>`);
  } else if (preservedCoverMetaId) {
    coverItemId = preservedCoverMetaId;
  }

  // Keep EPUB3 dcterms:modified fresh if package version is 3.x
  const pkgVersion = (packageAttrs.version ?? '').trim();
  if (pkgVersion.startsWith('3')) {
    const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    lines.push(`    <meta property="dcterms:modified">${modifiedIso}</meta>`);
  }

  const cleanedExisting = inner.trim();
  const nextInner = [cleanedExisting, lines.join('\n')].filter(Boolean).join('\n');
  let updatedOpf = opfXml.replace(metadataRe, `${openTag}\n${nextInner}\n  ${closeTag}`);

  // Update or insert manifest cover item if embedding cover
  if (options?.existingCoverItem && options.coverMimeType) {
    const existing = options.existingCoverItem;
    const nextMime = normalizeCoverMime(options.coverMimeType);
    if (existing.mediaType !== nextMime) {
      const updatedItemTag = existing.fullTag.replace(
        /media-type\s*=\s*(?:"[^"]*"|'[^']*')/i,
        `media-type="${escapeXmlAttr(nextMime)}"`
      );
      updatedOpf = updatedOpf.replace(existing.fullTag, updatedItemTag);
    }
  } else if (options?.coverHrefToInsert && options.coverMimeType) {
    const nextMime = normalizeCoverMime(options.coverMimeType);
    const newItemTag = `    <item id="as-cover-image" href="${escapeXmlAttr(options.coverHrefToInsert)}" media-type="${escapeXmlAttr(nextMime)}" properties="cover-image"/>`;
    const manifestCloseRe = /(<\/(?:[a-zA-Z0-9_-]+:)?manifest>)/i;
    if (manifestCloseRe.test(updatedOpf)) {
      updatedOpf = updatedOpf.replace(manifestCloseRe, `${newItemTag}\n  $1`);
    }
  }

  return { opfXml: updatedOpf, coverItemId };
}

function buildUpdatedEpubZippable(
  entries: Unzipped,
  input: EpubEmbedMetadataInput
): { zippable: Zippable; coverEmbedded: boolean } {
  const containerKey = findZipEntryKey(entries, 'META-INF/container.xml');
  if (!containerKey) {
    throw new Error('EPUB is missing META-INF/container.xml');
  }
  const containerXml = strFromU8(entries[containerKey]!);
  const rootfileMatch = containerXml.match(/<(?:[a-zA-Z0-9_-]+:)?rootfile\b[^>]*>/i);
  if (!rootfileMatch) {
    throw new Error('EPUB container.xml is missing a <rootfile> entry');
  }
  const opfPath = parseXmlAttributes(rootfileMatch[0])['full-path'];
  if (!opfPath) {
    throw new Error('EPUB container.xml <rootfile> is missing full-path');
  }

  const opfKey = findZipEntryKey(entries, opfPath);
  if (!opfKey) {
    throw new Error(`EPUB OPF file not found in archive: ${opfPath}`);
  }
  const opfXml = strFromU8(entries[opfKey]!);
  const opfDir = posix.dirname(opfKey) === '.' ? '' : posix.dirname(opfKey);

  // Locate existing cover meta + manifest item if embedding cover
  let epub2CoverId: string | null = null;
  const selfMetaRe = /<(?:[a-zA-Z0-9_-]+:)?meta\b([^>]*?)\/?\s*>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = selfMetaRe.exec(opfXml)) !== null) {
    const attrs = parseXmlAttributes(sm[1] ?? '');
    if ((attrs.name ?? '').toLowerCase() === 'cover' && attrs.content?.trim()) {
      epub2CoverId = attrs.content.trim();
      break;
    }
  }

  let coverEmbedded = false;
  let existingCoverItem: ManifestCoverMatch | null = null;
  let coverHrefToInsert: string | null = null;
  let coverMimeType: string | null = null;

  if (input.cover && input.cover.bytes.byteLength > 0) {
    coverMimeType = normalizeCoverMime(input.cover.mimeType);
    existingCoverItem = findManifestCoverItem(opfXml, epub2CoverId);
    if (existingCoverItem) {
      const targetZipPath = resolveOpfRelativePath(opfDir, existingCoverItem.href);
      const existingZipKey = findZipEntryKey(entries, targetZipPath) ?? targetZipPath;
      entries[existingZipKey] = new Uint8Array(input.cover.bytes);
      coverEmbedded = true;
    } else {
      const ext = extensionForCoverMime(coverMimeType);
      let candidateHref = `cover${ext}`;
      let candidateZipPath = resolveOpfRelativePath(opfDir, candidateHref);
      let suffix = 1;
      while (findZipEntryKey(entries, candidateZipPath)) {
        candidateHref = `cover-${suffix}${ext}`;
        candidateZipPath = resolveOpfRelativePath(opfDir, candidateHref);
        suffix += 1;
      }
      coverHrefToInsert = candidateHref;
      entries[candidateZipPath] = new Uint8Array(input.cover.bytes);
      coverEmbedded = true;
    }
  }

  const { opfXml: updatedOpf } = updateOpfXml(opfXml, input, {
    existingCoverItem,
    coverHrefToInsert,
    coverMimeType,
  });
  entries[opfKey] = strToU8(updatedOpf);

  // Build ZIP with `mimetype` strictly first and uncompressed (EPUB OCF spec)
  const zippable: Zippable = {};
  const mimetypeKey = findZipEntryKey(entries, 'mimetype');
  const mimetypeBytes = (
    mimetypeKey ? entries[mimetypeKey]! : strToU8('application/epub+zip')
  ) as Uint8Array<ArrayBuffer>;
  zippable.mimetype = [mimetypeBytes, { level: 0 }];

  for (const [key, data] of Object.entries(entries)) {
    if (key === mimetypeKey || key.toLowerCase() === 'mimetype') continue;
    const ext = extname(key).toLowerCase();
    const level = ALREADY_COMPRESSED_EXTS.has(ext) ? 0 : 6;
    zippable[key] = [data as Uint8Array<ArrayBuffer>, { level }];
  }

  return { zippable, coverEmbedded };
}

/**
 * Rewrites OPF metadata (and optionally embedded cover image) inside an EPUB buffer,
 * preserving `mimetype` as the first uncompressed ZIP entry and keeping all chapters/assets intact.
 */
export function embedEpubMetadataBuffer(
  epubBytes: Uint8Array,
  input: EpubEmbedMetadataInput
): EpubEmbedBufferResult {
  const valid = validateEbookBuffer(epubBytes, 'book.epub');
  if (!valid.ok) {
    throw new Error(valid.error);
  }

  let totalUncompressed = 0;
  const entries = unzipSync(epubBytes, {
    filter: (file) => {
      totalUncompressed += file.originalSize ?? 0;
      if (totalUncompressed > MAX_TOTAL_UNZIP_BYTES) {
        throw new Error('EPUB archive exceeds safe decompression limit');
      }
      return true;
    },
  });

  const { zippable, coverEmbedded } = buildUpdatedEpubZippable(entries, input);
  const outBytes = zipSync(zippable);
  return { bytes: outBytes, coverEmbedded };
}

/**
 * Non-blocking async variant of `embedEpubMetadataBuffer` backed by `fflate`'s async `unzip`/`zip`.
 */
export async function embedEpubMetadataBufferAsync(
  epubBytes: Uint8Array,
  input: EpubEmbedMetadataInput
): Promise<EpubEmbedBufferResult> {
  const valid = validateEbookBuffer(epubBytes, 'book.epub');
  if (!valid.ok) {
    throw new Error(valid.error);
  }

  let totalUncompressed = 0;
  const entries = await unzipAsync(epubBytes, {
    filter: (file) => {
      totalUncompressed += file.originalSize ?? 0;
      if (totalUncompressed > MAX_TOTAL_UNZIP_BYTES) {
        throw new Error('EPUB archive exceeds safe decompression limit');
      }
      return true;
    },
  });

  const { zippable, coverEmbedded } = buildUpdatedEpubZippable(entries, input);
  const outBytes = await zipAsync(zippable);
  return { bytes: outBytes, coverEmbedded };
}

/**
 * Reads an `.epub` file from disk, rewrites its OPF metadata (and optional cover),
 * and atomically replaces the original file using a temp file in the same directory.
 */
export function embedEpubMetadataFile(
  absEpubPath: string,
  input: EpubEmbedMetadataInput
): { sizeBytes: number; mtimeMs: number; coverEmbedded: boolean } {
  const origStat = statSync(absEpubPath);
  if (!origStat.isFile() || origStat.size < 30 || origStat.size > MAX_EBOOK_BYTES) {
    throw new Error('EPUB file is invalid or exceeds size limit');
  }

  const origBytes = readFileSync(absEpubPath);
  const { bytes: nextBytes, coverEmbedded } = embedEpubMetadataBuffer(origBytes, input);

  const dir = dirname(absEpubPath);
  const base = basename(absEpubPath);
  const tempPath = join(dir, `${EMBED_TMP_PREFIX}${base}.${Date.now()}.tmp.epub`);
  try {
    writeFileSync(tempPath, nextBytes);
    const currentStat = statSync(absEpubPath);
    if (
      currentStat.size !== origStat.size ||
      Math.trunc(currentStat.mtimeMs) !== Math.trunc(origStat.mtimeMs)
    ) {
      throw new Error('EPUB file changed on disk during embed; aborting overwrite');
    }
    renameSync(tempPath, absEpubPath);
    const finalStat = statSync(absEpubPath);
    return {
      sizeBytes: finalStat.size,
      mtimeMs: Math.trunc(finalStat.mtimeMs),
      coverEmbedded,
    };
  } catch (err) {
    if (existsSync(tempPath)) {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // ignore cleanup errors
      }
    }
    throw err;
  }
}

/**
 * Non-blocking async variant of `embedEpubMetadataFile` using `fs/promises` and async `fflate`.
 */
export async function embedEpubMetadataFileAsync(
  absEpubPath: string,
  input: EpubEmbedMetadataInput
): Promise<{ sizeBytes: number; mtimeMs: number; coverEmbedded: boolean }> {
  const origStat = await stat(absEpubPath);
  if (!origStat.isFile() || origStat.size < 30 || origStat.size > MAX_EBOOK_BYTES) {
    throw new Error('EPUB file is invalid or exceeds size limit');
  }

  const origBytes = await readFile(absEpubPath);
  const { bytes: nextBytes, coverEmbedded } = await embedEpubMetadataBufferAsync(origBytes, input);

  const dir = dirname(absEpubPath);
  const base = basename(absEpubPath);
  const tempPath = join(dir, `${EMBED_TMP_PREFIX}${base}.${Date.now()}.tmp.epub`);
  try {
    await writeFile(tempPath, nextBytes);
    const currentStat = await stat(absEpubPath);
    if (
      currentStat.size !== origStat.size ||
      Math.trunc(currentStat.mtimeMs) !== Math.trunc(origStat.mtimeMs)
    ) {
      throw new Error('EPUB file changed on disk during embed; aborting overwrite');
    }
    await rename(tempPath, absEpubPath);
    const finalStat = await stat(absEpubPath);
    return {
      sizeBytes: finalStat.size,
      mtimeMs: Math.trunc(finalStat.mtimeMs),
      coverEmbedded,
    };
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw err;
  }
}
