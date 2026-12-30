/**
 * Pure page-number extraction and formatting helpers for foliate-js EPUB reading.
 */

export interface ReaderPageInfo {
  /** 1-based virtual page in the whole book (from foliate-js location.current + 1). */
  bookPage: number | null;
  /** Total virtual pages in the whole book (from foliate-js location.total). */
  bookTotalPages: number | null;
  /** 1-based screen page within the current chapter (paginated mode only). */
  chapterPage: number | null;
  /** Total screen pages within the current chapter (paginated mode only). */
  chapterTotalPages: number | null;
  /** Publisher print page label if the EPUB includes a page-list. */
  printPageLabel: string | null;
  /** Whole-book completion percentage (0..100). */
  percent: number;
}

export type ReaderFooterMode = 'full' | 'chapter-left' | 'percent' | 'hidden';

const FOOTER_MODE_ORDER: readonly ReaderFooterMode[] = [
  'full',
  'chapter-left',
  'percent',
  'hidden',
];

export const READER_FOOTER_MODE_STORAGE_KEY = 'ebook-reader-footer-mode';

export function isReaderFooterMode(value: unknown): value is ReaderFooterMode {
  return value === 'full' || value === 'chapter-left' || value === 'percent' || value === 'hidden';
}

export function loadReaderFooterMode(): ReaderFooterMode {
  try {
    const raw = window.localStorage.getItem(READER_FOOTER_MODE_STORAGE_KEY);
    return isReaderFooterMode(raw) ? raw : 'full';
  } catch {
    return 'full';
  }
}

export function saveReaderFooterMode(mode: ReaderFooterMode): void {
  try {
    window.localStorage.setItem(READER_FOOTER_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function nextReaderFooterMode(current: ReaderFooterMode): ReaderFooterMode {
  const idx = FOOTER_MODE_ORDER.indexOf(current);
  return FOOTER_MODE_ORDER[(idx + 1) % FOOTER_MODE_ORDER.length] ?? 'full';
}

export interface ExtractReaderPageInfoInput {
  fraction: number;
  location?: { current?: number; next?: number; total?: number } | null;
  pageItem?: { label?: string } | null;
  /** Whether foliate-js is in scrolled mode (chapter screen pages are omitted when true). */
  scrolled: boolean;
  /** foliate-js paginator `renderer.page` (1..pages-2 for content pages). */
  rendererPage?: number;
  /** foliate-js paginator `renderer.pages` (includes 2 blank boundary pages). */
  rendererPages?: number;
}

export function extractReaderPageInfo({
  fraction,
  location,
  pageItem,
  scrolled,
  rendererPage,
  rendererPages,
}: ExtractReaderPageInfoInput): ReaderPageInfo {
  const safeFraction = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  const percent = Math.round(safeFraction * 100);

  let bookPage: number | null = null;
  let bookTotalPages: number | null = null;
  if (
    location &&
    typeof location.total === 'number' &&
    Number.isFinite(location.total) &&
    location.total >= 1 &&
    typeof location.current === 'number' &&
    Number.isFinite(location.current)
  ) {
    bookTotalPages = Math.max(1, Math.round(location.total));
    // foliate-js SectionProgress location.current is 0-indexed.
    bookPage = Math.min(bookTotalPages, Math.max(1, Math.floor(location.current) + 1));
  }

  let chapterPage: number | null = null;
  let chapterTotalPages: number | null = null;
  if (
    !scrolled &&
    typeof rendererPages === 'number' &&
    Number.isFinite(rendererPages) &&
    rendererPages >= 3 &&
    typeof rendererPage === 'number' &&
    Number.isFinite(rendererPage)
  ) {
    // foliate-js paginator adds 1 blank buffer page at start and end of each section.
    chapterTotalPages = Math.max(1, Math.round(rendererPages) - 2);
    chapterPage = Math.min(chapterTotalPages, Math.max(1, Math.round(rendererPage)));
  }

  const rawPrintLabel = pageItem?.label?.trim();
  const printPageLabel = rawPrintLabel ? rawPrintLabel : null;

  return {
    bookPage,
    bookTotalPages,
    chapterPage,
    chapterTotalPages,
    printPageLabel,
    percent,
  };
}

export interface FormattedReaderFooter {
  left: string;
  right: string;
}

function formatBookPagePart(info: ReaderPageInfo): string | null {
  if (info.printPageLabel) {
    return info.bookTotalPages
      ? `p. ${info.printPageLabel} · ${info.percent}%`
      : `p. ${info.printPageLabel}`;
  }
  if (info.bookPage !== null && info.bookTotalPages !== null) {
    return `p. ${info.bookPage} / ${info.bookTotalPages} · ${info.percent}%`;
  }
  return `${info.percent}%`;
}

/**
 * Formats the subtle bottom status bar shown while reading.
 * Returns null when mode is 'hidden'.
 */
export function formatReaderFooter(
  info: ReaderPageInfo,
  chapterTitle: string | null,
  mode: ReaderFooterMode
): FormattedReaderFooter | null {
  if (mode === 'hidden') return null;

  if (mode === 'percent') {
    return {
      left: chapterTitle ?? '',
      right: `${info.percent}%`,
    };
  }

  if (mode === 'chapter-left') {
    if (info.chapterPage !== null && info.chapterTotalPages !== null) {
      const remaining = Math.max(0, info.chapterTotalPages - info.chapterPage);
      const left =
        remaining === 0
          ? 'Last page of chapter'
          : remaining === 1
            ? '1 page left in chapter'
            : `${remaining} pages left in chapter`;
      return { left, right: `${info.percent}%` };
    }
    return {
      left: chapterTitle ?? '',
      right: formatBookPagePart(info) ?? `${info.percent}%`,
    };
  }

  // 'full' mode
  const left =
    info.chapterPage !== null && info.chapterTotalPages !== null
      ? `Page ${info.chapterPage} of ${info.chapterTotalPages}`
      : (chapterTitle ?? '');
  const right = formatBookPagePart(info) ?? `${info.percent}%`;
  return { left, right };
}

/**
 * Compact page summary for the chrome bottom control strip (between < and >).
 */
export function formatChromePageSummary(info: ReaderPageInfo): string {
  if (info.printPageLabel) {
    return `p. ${info.printPageLabel} · ${info.percent}%`;
  }
  if (info.bookPage !== null && info.bookTotalPages !== null) {
    return `${info.bookPage} / ${info.bookTotalPages} · ${info.percent}%`;
  }
  return `${info.percent}%`;
}
