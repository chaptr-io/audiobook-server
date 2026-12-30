import { posix } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

export interface EpubExtractedSentence {
  spineIndex: number;
  href: string;
  charStart: number;
  charEnd: number;
  text: string;
}

export interface EpubExtractedBook {
  spineCount: number;
  sentences: EpubExtractedSentence[];
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/**
 * Extracts normalized plain text from an EPUB XHTML document body in a way that
 * mirrors walking `doc.body` text nodes and collapsing runs of whitespace.
 */
export function extractPlainTextFromXhtml(xhtml: string): string {
  const bodyMatch = xhtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  let content = bodyMatch?.[1] ?? xhtml;
  content = content
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(
      /<\/?(?:p|div|br|h[1-6]|li|tr|blockquote|section|article|header|footer|hr)\b[^>]*>/gi,
      '\n'
    )
    .replace(/<[^>]+>/g, '');
  content = decodeHtmlEntities(content);
  return content.replace(/\s+/g, ' ').trim();
}

export function splitNormalizedTextIntoSentences(
  text: string
): Array<{ charStart: number; charEnd: number; text: string }> {
  if (!text) return [];
  const results: Array<{ charStart: number; charEnd: number; text: string }> = [];

  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
    for (const seg of segmenter.segment(text)) {
      const raw = seg.segment;
      const leadSpaces = raw.length - raw.trimStart().length;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const charStart = seg.index + leadSpaces;
      const charEnd = charStart + trimmed.length;
      results.push({ charStart, charEnd, text: trimmed });
    }
    if (results.length > 0) return results;
  }

  // Fallback sentence splitter
  const regex = /[^.!?]+(?:[.!?]+["'”’)\]]*|$)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const raw = match[0];
    const leadSpaces = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const charStart = match.index + leadSpaces;
    const charEnd = charStart + trimmed.length;
    results.push({ charStart, charEnd, text: trimmed });
  }
  return results;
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

function resolveZipEntry(files: Record<string, Uint8Array>, targetPath: string): Uint8Array | null {
  const normalized = targetPath.replace(/^\/+/, '');
  if (files[normalized]) return files[normalized]!;
  let decoded = normalized;
  try {
    decoded = decodeURIComponent(normalized);
  } catch {
    // Keep raw path when percent-encoding is malformed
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

const MAX_OPF_INFLATED_BYTES = 4 * 1024 * 1024; // 4 MiB
const MAX_SPINE_ENTRY_BYTES = 10 * 1024 * 1024; // 10 MiB per XHTML chapter
const MAX_TOTAL_SPINE_BYTES = 50 * 1024 * 1024; // 50 MiB total extracted text
const MAX_ZIP_ENTRIES_EXTRACTED = 2000;

/**
 * Unzips an EPUB buffer (2-pass filtered + bounded) and extracts all linear spine
 * sentences with their spine index, OPF-relative href, and normalized character offsets.
 */
export function extractEpubSentences(epubBytes: Uint8Array): EpubExtractedBook {
  let metaTotal = 0;
  let metaCount = 0;
  const metaFiles = unzipSync(epubBytes, {
    filter: (file) => {
      const lower = file.name.toLowerCase();
      if (lower !== 'meta-inf/container.xml' && !lower.endsWith('.opf')) return false;
      if (metaCount >= 20) return false;
      const orig = file.originalSize ?? 0;
      if (orig > MAX_OPF_INFLATED_BYTES || metaTotal + orig > MAX_OPF_INFLATED_BYTES * 2) {
        throw new Error('EPUB metadata entry exceeds safe decompression limit');
      }
      metaTotal += orig;
      metaCount++;
      return true;
    },
  });

  const containerBytes = resolveZipEntry(metaFiles, 'META-INF/container.xml');
  if (!containerBytes) {
    throw new Error('EPUB is missing META-INF/container.xml');
  }
  const containerXml = strFromU8(containerBytes);
  const rootfileMatch = containerXml.match(/<(?:[a-zA-Z0-9_-]+:)?rootfile\b[^>]*>/i);
  if (!rootfileMatch) {
    throw new Error('EPUB container.xml has no rootfile entry');
  }
  const rootAttrs = parseXmlAttributes(rootfileMatch[0]);
  const opfPath = rootAttrs['full-path'];
  if (!opfPath) {
    throw new Error('EPUB rootfile is missing full-path attribute');
  }

  const opfBytes = resolveZipEntry(metaFiles, opfPath);
  if (!opfBytes) {
    throw new Error(`EPUB OPF package not found: ${opfPath}`);
  }
  const opfXml = strFromU8(opfBytes);
  const opfDir = posix.dirname(opfPath) === '.' ? '' : posix.dirname(opfPath);

  // Build manifest id -> href map
  const manifestById = new Map<string, { href: string; mediaType: string }>();
  const itemRe = /<(?:[a-zA-Z0-9_-]+:)?item\b[^>]*>/gi;
  let itemMatch: RegExpExecArray | null;
  while ((itemMatch = itemRe.exec(opfXml)) !== null) {
    const attrs = parseXmlAttributes(itemMatch[0]);
    if (attrs.id && attrs.href) {
      manifestById.set(attrs.id, {
        href: attrs.href,
        mediaType: attrs['media-type'] ?? '',
      });
    }
  }

  // Walk spine itemrefs in reading order
  const spineMatch = opfXml.match(
    /<(?:[a-zA-Z0-9_-]+:)?spine\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?spine>/i
  );
  const spineXml = spineMatch?.[1] ?? '';
  const itemrefRe = /<(?:[a-zA-Z0-9_-]+:)?itemref\b[^>]*>/gi;
  const spineItems: Array<{ spineIndex: number; href: string; zipPath: string }> = [];
  const neededPathsLower = new Set<string>();
  let spineIdx = 0;
  let refMatch: RegExpExecArray | null;
  while ((refMatch = itemrefRe.exec(spineXml)) !== null) {
    const attrs = parseXmlAttributes(refMatch[0]);
    const idref = attrs.idref;
    const isLinear = (attrs.linear ?? 'yes').toLowerCase() !== 'no';
    if (idref && isLinear) {
      const entry = manifestById.get(idref);
      if (entry) {
        const cleanHref = entry.href.split('#')[0]!.split('?')[0]!;
        const zipPath = opfDir
          ? posix.normalize(posix.join(opfDir, cleanHref))
          : posix.normalize(cleanHref);
        spineItems.push({ spineIndex: spineIdx, href: cleanHref, zipPath });
        const normLower = zipPath.replace(/^\/+/, '').toLowerCase();
        neededPathsLower.add(normLower);
        try {
          neededPathsLower.add(decodeURIComponent(normLower));
        } catch {
          // ignore malformed percent encoding
        }
      }
    }
    spineIdx++;
  }

  // Pass 2: inflate only the linear spine XHTML documents with strict byte/entry caps
  let spineTotal = 0;
  let spineCount = 0;
  const files =
    neededPathsLower.size > 0
      ? unzipSync(epubBytes, {
          filter: (file) => {
            const lower = file.name.replace(/^\/+/, '').toLowerCase();
            if (!neededPathsLower.has(lower)) return false;
            if (spineCount >= MAX_ZIP_ENTRIES_EXTRACTED) {
              throw new Error('EPUB exceeds maximum extractable spine entry count');
            }
            const orig = file.originalSize ?? 0;
            if (orig > MAX_SPINE_ENTRY_BYTES || spineTotal + orig > MAX_TOTAL_SPINE_BYTES) {
              throw new Error('EPUB spine content exceeds safe decompression limit');
            }
            spineTotal += orig;
            spineCount++;
            return true;
          },
        })
      : {};

  const sentences: EpubExtractedSentence[] = [];
  for (const item of spineItems) {
    const docBytes = resolveZipEntry(files, item.zipPath);
    if (!docBytes) continue;
    const xhtml = strFromU8(docBytes);
    const plain = extractPlainTextFromXhtml(xhtml);
    if (!plain) continue;

    const parts = splitNormalizedTextIntoSentences(plain);
    for (const part of parts) {
      // Skip tiny punctuation-only fragments
      if (!/[a-zA-Z0-9\p{L}\p{N}]/u.test(part.text)) continue;
      sentences.push({
        spineIndex: item.spineIndex,
        href: item.href,
        charStart: part.charStart,
        charEnd: part.charEnd,
        text: part.text,
      });
    }
  }

  return {
    spineCount: spineIdx,
    sentences,
  };
}
