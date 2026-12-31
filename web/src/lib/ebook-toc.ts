import type { EpubChapterEntry } from './ebook-sync';

export interface FoliateTocItem {
  label?: string;
  href?: string;
  subitems?: FoliateTocItem[] | null;
}

export interface FoliateBookSectionLike {
  id?: string;
  size?: number;
  linear?: string;
  createDocument?: () => Promise<Document | null | undefined>;
}

export interface FoliateResolvedHref {
  index: number;
  anchor?: (doc: Document) => Node | Range | number | null | undefined;
}

export interface FoliateBookLike {
  toc?: FoliateTocItem[];
  sections?: FoliateBookSectionLike[];
  resolveHref?: (href: string) => FoliateResolvedHref | null | Promise<FoliateResolvedHref | null>;
}

export interface BuiltEpubChapters {
  chapters: EpubChapterEntry[];
  synthesizedFromSpine: boolean;
}

const CHAPTER_MARKER_RE =
  /^(?:-\s*\d+\s*-|chapter\s+[\divxlcdm]+(?:\s*[:.\-–—]\s*.{0,50})?|prologue(?:\s*[:.\-–—]\s*.{0,50})?|epilogue(?:\s*[:.\-–—]\s*.{0,50})?|interlude(?:\s*[:.\-–—]\s*.{0,50})?|part\s+[\divxlcdm]+(?:\s*[:.\-–—]\s*.{0,50})?|book\s+[\divxlcdm]+(?:\s*[:.\-–—]\s*.{0,50})?|afterword|foreword|introduction|preface|dedication|acknowledg(?:e)?ments?|about\s+the\s+author|table\s+of\s+contents|contents|glossary|appendix(?:\s+[a-z0-9]+)?|\d{1,3}|[ivxlcdm]{1,6})$/i;

const GENERIC_DOC_TITLE_RE = /^(?:unknown|untitled|document|index|page|part\d*|section\d*)$/i;

function cleanText(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function flattenFoliateToc(
  items: FoliateTocItem[] | undefined
): Array<{ title: string; href: string }> {
  const out: Array<{ title: string; href: string }> = [];
  const visit = (list: FoliateTocItem[] | undefined | null) => {
    if (!list) return;
    for (const item of list) {
      const title = cleanText(item.label);
      if (item.href && title) {
        out.push({ title, href: item.href });
      }
      if (item.subitems?.length) {
        visit(item.subitems);
      }
    }
  };
  visit(items);
  return out;
}

function collectLeadingLines(doc: Document, maxLines = 8): string[] {
  const body = doc.body ?? doc.documentElement;
  if (!body) return [];

  const lines: string[] = [];
  const blocks = body.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, blockquote');
  for (const el of Array.from(blocks)) {
    const text = cleanText(el.textContent);
    if (!text) continue;
    lines.push(text);
    if (lines.length >= maxLines) break;
  }

  if (lines.length === 0) {
    const raw = (body.textContent ?? '').split(/\r?\n+/);
    for (const part of raw) {
      const text = cleanText(part);
      if (!text) continue;
      lines.push(text);
      if (lines.length >= maxLines) break;
    }
  }
  return lines;
}

export function extractChapterTitleFromDocument(
  doc: Document | null | undefined,
  fallbackTitle: string,
  sectionHref?: string
): string {
  if (doc) {
    // 1. Prefer explicit heading elements if concise
    const headings = doc.querySelectorAll('h1, h2, h3, h4');
    for (const h of Array.from(headings)) {
      const text = cleanText(h.textContent);
      if (text && text.length <= 80) {
        return text;
      }
    }

    // 2. Scan leading lines for explicit chapter markers (handles epigraph + "-1-" / "Chapter 1")
    const lines = collectLeadingLines(doc, 8);
    for (const line of lines.slice(0, 6)) {
      if (line.length <= 64 && CHAPTER_MARKER_RE.test(line)) {
        return line;
      }
    }

    // 3. Otherwise use the first concise standalone line (e.g. title page, copyright)
    const first = lines[0];
    if (first && first.length <= 60) {
      return first;
    }

    // 4. Non-generic <title>
    const docTitle = cleanText(doc.title);
    if (docTitle && docTitle.length <= 80 && !GENERIC_DOC_TITLE_RE.test(docTitle)) {
      return docTitle;
    }
  }

  if (sectionHref && /(?:^|\/)(?:cover|titlepage)\b/i.test(sectionHref)) {
    return 'Cover';
  }
  return fallbackTitle;
}

interface SectionRange {
  start: number;
  end: number;
}

function computeSectionRanges(sections: FoliateBookSectionLike[]): SectionRange[] {
  if (sections.length === 0) return [];
  const linearTotal = sections.reduce(
    (sum, s) => sum + (s.linear === 'no' ? 0 : Math.max(1, s.size ?? 1)),
    0
  );
  const useLinearOnly = linearTotal > 0;
  const totalSize = useLinearOnly
    ? linearTotal
    : sections.reduce((sum, s) => sum + Math.max(1, s.size ?? 1), 0) || 1;
  const ranges: SectionRange[] = [];
  let acc = 0;
  for (const s of sections) {
    const weight = useLinearOnly && s.linear === 'no' ? 0 : Math.max(1, s.size ?? 1);
    const start = acc / totalSize;
    acc += weight;
    const end = acc / totalSize;
    ranges.push({ start, end });
  }
  return ranges;
}

function extractHrefFragment(href: string): string | null {
  const hashIdx = href.indexOf('#');
  if (hashIdx < 0) return null;
  const raw = href.slice(hashIdx + 1).trim();
  return raw || null;
}

function findFragmentNode(doc: Document, fragment: string): Node | null {
  const byId = doc.getElementById?.(fragment);
  if (byId) return byId;
  let decoded = fragment;
  try {
    decoded = decodeURIComponent(fragment);
  } catch {
    decoded = fragment;
  }
  if (decoded !== fragment) {
    const byDecodedId = doc.getElementById?.(decoded);
    if (byDecodedId) return byDecodedId;
  }
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(decoded)
      : decoded.replace(/["\\]/g, '\\$&');
  try {
    return doc.querySelector(`[name="${escaped}"]`);
  } catch {
    return null;
  }
}

type AnchorResolution = { kind: 'start' } | { kind: 'node'; node: Node } | { kind: 'missing' };

function resolveAnchorNode(
  doc: Document,
  href: string,
  anchorFn?: FoliateResolvedHref['anchor']
): AnchorResolution {
  const fragment = extractHrefFragment(href);
  if (typeof anchorFn === 'function') {
    try {
      const result = anchorFn(doc);
      if (result === 0) return { kind: 'start' };
      if (result && typeof result === 'object') {
        if ('startContainer' in result && result.startContainer) {
          return { kind: 'node', node: result.startContainer };
        }
        if ('nodeType' in result) {
          return { kind: 'node', node: result as Node };
        }
      }
    } catch {
      // fall through to fragment lookup
    }
  }
  if (!fragment) return { kind: 'start' };
  const node = findFragmentNode(doc, fragment);
  return node ? { kind: 'node', node } : { kind: 'missing' };
}

function measureNodeTextOffsets(
  doc: Document,
  targets: ReadonlySet<Node>
): { offsets: Map<Node, number>; totalChars: number } {
  const offsets = new Map<Node, number>();
  const root = doc.body ?? doc.querySelector('body') ?? doc.documentElement;
  if (!root) return { offsets, totalChars: 0 };

  let charCount = 0;
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (targets.has(node) && !offsets.has(node)) {
      offsets.set(node, charCount);
    }
    if (node.nodeType === 3) {
      charCount += node.nodeValue?.length ?? 0;
      continue;
    }
    if (node.nodeType === 1) {
      const tag = (node as Element).tagName?.toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') {
        continue;
      }
    }
    const children = node.childNodes;
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push(children[i]!);
    }
  }
  return { offsets, totalChars: charCount };
}

interface PendingSharedEntry {
  chapter: EpubChapterEntry;
  anchorFn?: FoliateResolvedHref['anchor'];
}

function fillMissingIntraFractions(values: Array<number | null>): number[] {
  const out = new Array<number>(values.length);
  let i = 0;
  while (i < values.length) {
    if (values[i] !== null) {
      out[i] = values[i]!;
      i++;
      continue;
    }
    const runStart = i;
    while (i < values.length && values[i] === null) i++;
    const runEnd = i;
    const prevVal = runStart > 0 ? out[runStart - 1]! : 0;
    const nextVal = runEnd < values.length ? values[runEnd]! : 1;
    const count = runEnd - runStart;
    for (let j = 0; j < count; j++) {
      const step = runStart === 0 ? j / count : (j + 1) / (count + 1);
      out[runStart + j] = prevVal + step * Math.max(0, nextVal - prevVal);
    }
  }
  return out;
}

type SharedSectionResolution = 'anchors' | 'fallback' | 'unresolved';

function matchTocTitlesInDocument(
  doc: Document,
  entries: PendingSharedEntry[]
): Map<PendingSharedEntry, Node> {
  const matched = new Map<PendingSharedEntry, Node>();
  const root = doc.body ?? doc.querySelector('body') ?? doc.documentElement;
  if (!root || entries.length === 0) return matched;

  const candidates: Array<{ node: Element; normalized: string }> = [];
  const blocks = root.querySelectorAll('h1, h2, h3, h4, h5, h6, p, div');
  for (const el of Array.from(blocks)) {
    if (el.tagName?.toUpperCase() === 'DIV' && el.querySelector('h1, h2, h3, h4, h5, h6, p, div')) {
      continue;
    }
    const text = cleanText(el.textContent);
    if (!text || text.length > 120) continue;
    candidates.push({ node: el, normalized: text.toLowerCase() });
  }

  let cursor = 0;
  for (const entry of entries) {
    const target = cleanText(entry.chapter.title).toLowerCase();
    if (!target) continue;
    for (let i = cursor; i < candidates.length; i++) {
      if (candidates[i]!.normalized === target) {
        matched.set(entry, candidates[i]!.node);
        cursor = i + 1;
        break;
      }
    }
  }
  return matched;
}

/**
 * When multiple TOC entries point to #anchor fragments inside the same spine
 * section (common in single-file or large-chunk EPUBs), measure each anchor's
 * text offset within the section document so percentages reflect real chapter
 * positions instead of collapsing to the section's start (often 0%).
 *
 * When a section document is loaded and the TOC anchors are broken/missing,
 * falls back to matching TOC titles against headings in that document and
 * clears broken hrefs so navigation uses the computed fraction instead.
 */
async function resolveSharedSectionFractions(
  section: FoliateBookSectionLike | undefined,
  range: SectionRange,
  entries: PendingSharedEntry[]
): Promise<SharedSectionResolution> {
  const span = Math.max(0, range.end - range.start);
  if (entries.length <= 1 || span <= 0) return 'unresolved';

  let doc: Document | null | undefined = null;
  if (typeof section?.createDocument === 'function') {
    try {
      doc = await section.createDocument();
    } catch {
      doc = null;
    }
  }

  if (doc) {
    const resolutions = entries.map((e) => resolveAnchorNode(doc, e.chapter.href, e.anchorFn));
    const targetNodes = new Set<Node>();
    for (const r of resolutions) {
      if (r.kind === 'node') targetNodes.add(r.node);
    }

    if (targetNodes.size > 0) {
      const { offsets, totalChars } = measureNodeTextOffsets(doc, targetNodes);
      if (totalChars > 0) {
        let resolvedNodeCount = 0;
        const rawIntra = resolutions.map((r): number | null => {
          if (r.kind === 'start') return 0;
          if (r.kind === 'node') {
            const offset = offsets.get(r.node);
            if (typeof offset === 'number') {
              resolvedNodeCount++;
              return Math.max(0, Math.min(1, offset / totalChars));
            }
          }
          return null;
        });

        if (resolvedNodeCount > 0) {
          const filled = fillMissingIntraFractions(rawIntra);
          for (let i = 0; i < entries.length; i++) {
            entries[i]!.chapter.startFraction = Math.max(
              0,
              Math.min(1, range.start + filled[i]! * span)
            );
            if (resolutions[i]!.kind === 'missing') {
              entries[i]!.chapter.href = '';
              entries[i]!.chapter.spineIndex = undefined;
            }
          }
          return 'anchors';
        }
      }
    }

    // Document loaded, but no #fragment anchors resolved inside it.
    return 'unresolved';
  }

  // Fallback when the section document cannot be inspected (no createDocument):
  // distribute entries evenly across the section's span so they don't all show 0%.
  for (let i = 0; i < entries.length; i++) {
    entries[i]!.chapter.startFraction = Math.max(
      0,
      Math.min(1, range.start + (i / entries.length) * span)
    );
  }
  return 'fallback';
}

/**
 * When a broken TOC collapses all entries onto a single spine section without
 * working #fragment anchors (e.g. Calibre splitting a book into multiple chunks
 * while leaving every NCX <content src> pointing to split_000.html), scan all
 * linear spine sections in order to locate each TOC title's true position.
 */
async function relocateBrokenTocAcrossSpine(
  sections: FoliateBookSectionLike[],
  sectionRanges: SectionRange[],
  chapters: EpubChapterEntry[]
): Promise<boolean> {
  if (chapters.length === 0 || sections.length === 0) return false;

  const matchedFractions = new Array<number | null>(chapters.length).fill(null);
  const matchedSectionStarts = new Array<{ href: string; spineIndex: number } | null>(
    chapters.length
  ).fill(null);
  let matchCount = 0;
  let nextChapterIdx = 0;

  for (let secIdx = 0; secIdx < sections.length && nextChapterIdx < chapters.length; secIdx++) {
    const section = sections[secIdx]!;
    if (section.linear === 'no' || typeof section.createDocument !== 'function') continue;
    const range = sectionRanges[secIdx];
    if (!range) continue;
    const span = Math.max(0, range.end - range.start);
    if (span <= 0) continue;

    let doc: Document | null | undefined = null;
    try {
      doc = await section.createDocument();
    } catch {
      doc = null;
    }
    if (!doc) continue;

    const remainingEntries: PendingSharedEntry[] = chapters
      .slice(nextChapterIdx)
      .map((chapter) => ({ chapter }));
    const titleMatches = matchTocTitlesInDocument(doc, remainingEntries);
    if (titleMatches.size === 0) continue;

    const matchedNodes = new Set<Node>(titleMatches.values());
    const { offsets, totalChars } = measureNodeTextOffsets(doc, matchedNodes);
    if (totalChars <= 0) continue;

    let lastMatchedOffset = -1;
    for (let i = 0; i < remainingEntries.length; i++) {
      const entry = remainingEntries[i]!;
      const node = titleMatches.get(entry);
      if (!node) continue;
      const offset = offsets.get(node);
      if (typeof offset !== 'number') continue;
      const intra = Math.max(0, Math.min(1, offset / totalChars));
      matchedFractions[nextChapterIdx + i] = Math.max(0, Math.min(1, range.start + intra * span));
      if (offset === 0 && section.id) {
        matchedSectionStarts[nextChapterIdx + i] = { href: section.id, spineIndex: secIdx };
      }
      matchCount++;
      lastMatchedOffset = i;
    }
    if (lastMatchedOffset >= 0) {
      nextChapterIdx += lastMatchedOffset + 1;
    }
  }

  const minMatches = Math.min(2, chapters.length);
  if (matchCount < minMatches) return false;

  const filled = fillMissingIntraFractions(matchedFractions);
  for (let i = 0; i < chapters.length; i++) {
    chapters[i]!.startFraction = Math.max(0, Math.min(1, filled[i]!));
    const secStart = matchedSectionStarts[i];
    chapters[i]!.href = secStart ? secStart.href : '';
    chapters[i]!.spineIndex = secStart ? secStart.spineIndex : undefined;
  }
  return true;
}

function finalizeChapterRanges(chapters: EpubChapterEntry[]): EpubChapterEntry[] {
  for (let i = 0; i < chapters.length; i++) {
    chapters[i]!.endFraction =
      i + 1 < chapters.length
        ? Math.max(chapters[i]!.startFraction, chapters[i + 1]!.startFraction)
        : 1;
  }
  return chapters;
}

async function synthesizeChaptersFromSpine(
  sections: FoliateBookSectionLike[],
  sectionRanges: SectionRange[]
): Promise<BuiltEpubChapters> {
  const chapters: EpubChapterEntry[] = [];
  for (let secIdx = 0; secIdx < sections.length; secIdx++) {
    const section = sections[secIdx]!;
    if (section.linear === 'no') continue;
    const href = section.id ?? '';
    let doc: Document | null | undefined = null;
    if (typeof section.createDocument === 'function') {
      try {
        doc = await section.createDocument();
      } catch {
        doc = null;
      }
    }
    const title = extractChapterTitleFromDocument(doc, `Section ${chapters.length + 1}`, href);
    const startFraction = sectionRanges[secIdx]?.start ?? secIdx / Math.max(1, sections.length);
    chapters.push({
      index: chapters.length,
      spineIndex: secIdx,
      title,
      href,
      startFraction,
      endFraction: 1,
    });
  }

  return {
    chapters: finalizeChapterRanges(chapters),
    synthesizedFromSpine: true,
  };
}

/**
 * Builds the reader's chapter list from a foliate-js book.
 * When an EPUB has a missing, stub, or broken TOC (e.g. <= 1 entry, or all
 * entries fail to resolve / collapse onto one section with dead anchors across
 * a multi-section spine), synthesizes entries from the spine sections by
 * inspecting each section's heading or leading chapter marker.
 */
export async function buildEpubChapters(
  book: FoliateBookLike | null | undefined
): Promise<BuiltEpubChapters> {
  const sections = book?.sections ?? [];
  const sectionRanges = computeSectionRanges(sections);
  const flatToc = flattenFoliateToc(book?.toc);
  const linearSectionCount = sections.filter((s) => s.linear !== 'no').length;

  const shouldSynthesizeFromSpine = flatToc.length <= 1 && linearSectionCount > 2;
  if (shouldSynthesizeFromSpine) {
    return synthesizeChaptersFromSpine(sections, sectionRanges);
  }

  const chapters: EpubChapterEntry[] = [];
  const entriesBySection = new Map<number, PendingSharedEntry[]>();
  const distinctResolvedSections = new Set<number>();
  let resolvedCount = 0;

  for (let idx = 0; idx < flatToc.length; idx++) {
    const item = flatToc[idx]!;
    const resolved = book?.resolveHref ? await book.resolveHref(item.href) : null;
    const hasResolvedIndex = typeof resolved?.index === 'number' && resolved.index >= 0;
    if (hasResolvedIndex) {
      resolvedCount++;
      distinctResolvedSections.add(resolved.index);
    }
    const secIdx = hasResolvedIndex
      ? resolved.index
      : Math.min(idx, Math.max(0, sections.length - 1));
    const startFraction = sectionRanges[secIdx]?.start ?? idx / Math.max(1, flatToc.length);
    const chapter: EpubChapterEntry = {
      index: idx,
      spineIndex: hasResolvedIndex ? resolved.index : undefined,
      title: item.title,
      href: item.href,
      startFraction,
      endFraction: 1,
    };
    chapters.push(chapter);

    if (secIdx >= 0 && secIdx < sections.length) {
      const group = entriesBySection.get(secIdx);
      const pending: PendingSharedEntry = { chapter, anchorFn: resolved?.anchor };
      if (group) group.push(pending);
      else entriesBySection.set(secIdx, [pending]);
    }
  }

  // If the EPUB has multiple spine sections and none of the TOC hrefs resolved
  // to any spine section, the declared TOC is dead — synthesize from the spine.
  if (flatToc.length > 0 && linearSectionCount > 2 && book?.resolveHref && resolvedCount === 0) {
    return synthesizeChaptersFromSpine(sections, sectionRanges);
  }

  let hasUnresolvedSharedSection = false;
  for (const [secIdx, group] of entriesBySection) {
    if (group.length <= 1) continue;
    const range = sectionRanges[secIdx];
    if (!range) continue;
    const resolution = await resolveSharedSectionFractions(sections[secIdx], range, group);
    if (resolution === 'unresolved') {
      hasUnresolvedSharedSection = true;
    }
  }

  // If all TOC entries collapsed onto a single spine section without working
  // #fragment anchors, first scan all linear spine sections in order to locate
  // the TOC chapter titles across the full book (handles Calibre split EPUBs
  // where every NCX <content src> points to split_000.html, as well as single-
  // file EPUBs with stripped anchor IDs). If titles cannot be located and the
  // book has > 2 linear spine sections, fall back to spine synthesis.
  if (flatToc.length > 1 && distinctResolvedSections.size <= 1 && hasUnresolvedSharedSection) {
    const relocated = await relocateBrokenTocAcrossSpine(sections, sectionRanges, chapters);
    if (relocated) {
      return {
        chapters: finalizeChapterRanges(chapters),
        synthesizedFromSpine: true,
      };
    }
    if (linearSectionCount > 2) {
      return synthesizeChaptersFromSpine(sections, sectionRanges);
    }
  }

  return {
    chapters: finalizeChapterRanges(chapters),
    synthesizedFromSpine: false,
  };
}
