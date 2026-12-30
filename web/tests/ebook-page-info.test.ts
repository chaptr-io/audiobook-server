import { describe, expect, test } from 'bun:test';
import {
  extractReaderPageInfo,
  formatChromePageSummary,
  formatReaderFooter,
  nextReaderFooterMode,
} from '../src/lib/ebook-page-info';

describe('extractReaderPageInfo', () => {
  test('converts 0-indexed foliate location and subtracts 2 blank pages from renderer.pages', () => {
    const info = extractReaderPageInfo({
      fraction: 0.374,
      location: { current: 141, next: 142, total: 380 },
      scrolled: false,
      rendererPage: 4,
      rendererPages: 20,
    });

    expect(info).toEqual({
      bookPage: 142,
      bookTotalPages: 380,
      chapterPage: 4,
      chapterTotalPages: 18,
      printPageLabel: null,
      percent: 37,
    });
  });

  test('clamps out-of-range page numbers and handles missing inputs gracefully', () => {
    const clamped = extractReaderPageInfo({
      fraction: 1.5,
      location: { current: 999, total: 100 },
      scrolled: false,
      rendererPage: 50,
      rendererPages: 5,
    });
    expect(clamped.bookPage).toBe(100);
    expect(clamped.bookTotalPages).toBe(100);
    expect(clamped.chapterPage).toBe(3);
    expect(clamped.chapterTotalPages).toBe(3);
    expect(clamped.percent).toBe(100);

    const empty = extractReaderPageInfo({
      fraction: Number.NaN,
      scrolled: false,
    });
    expect(empty.bookPage).toBeNull();
    expect(empty.chapterPage).toBeNull();
    expect(empty.percent).toBe(0);
  });

  test('omits chapter screen pages in scrolled mode and preserves print page label', () => {
    const info = extractReaderPageInfo({
      fraction: 0.5,
      location: { current: 49, total: 100 },
      pageItem: { label: '  xiv  ' },
      scrolled: true,
      rendererPage: 2,
      rendererPages: 10,
    });

    expect(info.chapterPage).toBeNull();
    expect(info.chapterTotalPages).toBeNull();
    expect(info.printPageLabel).toBe('xiv');
    expect(info.bookPage).toBe(50);
  });
});

describe('formatReaderFooter', () => {
  const sample = extractReaderPageInfo({
    fraction: 0.37,
    location: { current: 141, total: 380 },
    scrolled: false,
    rendererPage: 4,
    rendererPages: 20,
  });

  test('formats full mode with chapter page and book page + percent', () => {
    expect(formatReaderFooter(sample, 'Chapter 3', 'full')).toEqual({
      left: 'Page 4 of 18',
      right: 'p. 142 / 380 · 37%',
    });
  });

  test('formats chapter-left mode with plural, singular, and last-page labels', () => {
    expect(formatReaderFooter(sample, 'Chapter 3', 'chapter-left')).toEqual({
      left: '14 pages left in chapter',
      right: '37%',
    });

    const oneLeft = { ...sample, chapterPage: 17, chapterTotalPages: 18 };
    expect(formatReaderFooter(oneLeft, 'Chapter 3', 'chapter-left')?.left).toBe(
      '1 page left in chapter'
    );

    const lastPage = { ...sample, chapterPage: 18, chapterTotalPages: 18 };
    expect(formatReaderFooter(lastPage, 'Chapter 3', 'chapter-left')?.left).toBe(
      'Last page of chapter'
    );
  });

  test('formats percent and hidden modes', () => {
    expect(formatReaderFooter(sample, 'Chapter 3', 'percent')).toEqual({
      left: 'Chapter 3',
      right: '37%',
    });
    expect(formatReaderFooter(sample, 'Chapter 3', 'hidden')).toBeNull();
  });

  test('cycles modes in expected order', () => {
    expect(nextReaderFooterMode('full')).toBe('chapter-left');
    expect(nextReaderFooterMode('chapter-left')).toBe('percent');
    expect(nextReaderFooterMode('percent')).toBe('hidden');
    expect(nextReaderFooterMode('hidden')).toBe('full');
  });
});

describe('formatChromePageSummary', () => {
  test('prefers print label, then virtual book pages, then percent fallback', () => {
    expect(
      formatChromePageSummary({
        bookPage: 142,
        bookTotalPages: 380,
        chapterPage: 4,
        chapterTotalPages: 18,
        printPageLabel: '138',
        percent: 37,
      })
    ).toBe('p. 138 · 37%');

    expect(
      formatChromePageSummary({
        bookPage: 142,
        bookTotalPages: 380,
        chapterPage: 4,
        chapterTotalPages: 18,
        printPageLabel: null,
        percent: 37,
      })
    ).toBe('142 / 380 · 37%');

    expect(
      formatChromePageSummary({
        bookPage: null,
        bookTotalPages: null,
        chapterPage: null,
        chapterTotalPages: null,
        printPageLabel: null,
        percent: 37,
      })
    ).toBe('37%');
  });
});
