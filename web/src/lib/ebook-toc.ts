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

export interface FoliateBookLike {
  toc?: FoliateTocItem[];
  sections?: FoliateBookSectionLike[];
  resolveHref?: (href: string) => { index: number } | null;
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

function computeSectionStarts(sections: FoliateBookSectionLike[]): number[] {
  const totalSize = sections.reduce((sum, s) => sum + Math.max(1, s.size ?? 1), 0) || 1;
  const starts: number[] = [];
  let acc = 0;
  for (const s of sections) {
    starts.push(acc / totalSize);
    acc += Math.max(1, s.size ?? 1);
  }
  return starts;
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

/**
 * Builds the reader's chapter list from a foliate-js book.
 * When an EPUB has a missing or stub TOC (<= 1 entry across > 2 spine sections,
 * common in Calibre-converted Kindle/AZW3 books), synthesizes entries from the
 * spine sections by inspecting each section's heading or leading chapter marker.
 */
export async function buildEpubChapters(
  book: FoliateBookLike | null | undefined
): Promise<BuiltEpubChapters> {
  const sections = book?.sections ?? [];
  const sectionStarts = computeSectionStarts(sections);
  const flatToc = flattenFoliateToc(book?.toc);

  const shouldSynthesizeFromSpine = flatToc.length <= 1 && sections.length > 2;
  if (!shouldSynthesizeFromSpine) {
    const chapters: EpubChapterEntry[] = flatToc.map((item, idx) => {
      const resolved = book?.resolveHref?.(item.href);
      const secIdx =
        typeof resolved?.index === 'number' && resolved.index >= 0
          ? resolved.index
          : Math.min(idx, Math.max(0, sections.length - 1));
      const startFraction = sectionStarts[secIdx] ?? idx / Math.max(1, flatToc.length);
      return {
        index: idx,
        spineIndex:
          typeof resolved?.index === 'number' && resolved.index >= 0 ? resolved.index : undefined,
        title: item.title,
        href: item.href,
        startFraction,
        endFraction: 1,
      };
    });
    return {
      chapters: finalizeChapterRanges(chapters),
      synthesizedFromSpine: false,
    };
  }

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
    const startFraction = sectionStarts[secIdx] ?? secIdx / Math.max(1, sections.length);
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
