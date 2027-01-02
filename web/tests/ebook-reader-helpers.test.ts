import { afterEach, describe, expect, it } from 'bun:test';
import { buildReaderCss, getReaderThemePalette } from '../src/components/reader/reader-theme-css';
import {
  resolveFallbackAudioJumpTarget,
  shouldAutoSyncOnOpen,
} from '../src/components/reader/useEbookAudioSync';
import {
  applyReadingProgressToBook,
  buildReadingProgressUpdate,
} from '../src/components/reader/useEbookProgressSync';
import { DEFAULT_READER_SETTINGS } from '../src/lib/reader-settings';
import type { BookDetail } from '../src/types/api';

describe('reader-theme-css', () => {
  const originalDocument = globalThis.document;
  const originalGetComputedStyle = globalThis.getComputedStyle;

  afterEach(() => {
    Object.defineProperty(globalThis, 'document', {
      value: originalDocument,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'getComputedStyle', {
      value: originalGetComputedStyle,
      configurable: true,
      writable: true,
    });
  });

  it('returns fixed palettes for sepia, light, and dark modes', () => {
    expect(getReaderThemePalette('sepia')).toEqual({
      bg: '#f4ecd8',
      fg: '#3b2f22',
      link: '#9a5b13',
    });
    expect(getReaderThemePalette('light')).toEqual({
      bg: '#fafaf9',
      fg: '#1c1917',
      link: '#b45309',
    });
    expect(getReaderThemePalette('dark')).toEqual({
      bg: '#0c0a09',
      fg: '#e7e5e4',
      link: '#fbbf24',
    });
  });

  it('reads CSS variables for app theme mode with fallbacks', () => {
    Object.defineProperty(globalThis, 'document', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    expect(getReaderThemePalette('app')).toEqual({
      bg: '#0c0a09',
      fg: '#f5f5f4',
      link: '#fbbf24',
    });

    Object.defineProperty(globalThis, 'document', {
      value: { documentElement: {} },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'getComputedStyle', {
      value: () => ({
        getPropertyValue: (prop: string) =>
          ({
            '--theme-bg': ' #123456 ',
            '--theme-fg': ' #abcdef ',
            '--theme-accent': ' ',
          })[prop] ?? '',
      }),
      configurable: true,
      writable: true,
    });
    expect(getReaderThemePalette('app')).toEqual({
      bg: '#123456',
      fg: '#abcdef',
      link: '#fbbf24',
    });
  });

  it('builds CSS matching font family, margin size, size, line height, and read-along highlight', () => {
    const css = buildReaderCss({
      ...DEFAULT_READER_SETTINGS,
      themeMode: 'sepia',
      fontFamily: 'mono',
      fontSize: 130,
      lineHeight: 1.8,
      marginSize: 'wide',
    });
    expect(css).toContain('background: #f4ecd8 !important;');
    expect(css).toContain('color: #3b2f22 !important;');
    expect(css).toContain('ui-monospace');
    expect(css).toContain('font-size: 130% !important;');
    expect(css).toContain('line-height: 1.8 !important;');
    expect(css).toContain('padding-left: 14% !important;');
    expect(css).toContain('padding-right: 14% !important;');
    expect(css).toContain('color: #9a5b13 !important;');
    expect(css).toContain('::highlight(audiobook-read-along)');

    const publisherCss = buildReaderCss({
      ...DEFAULT_READER_SETTINGS,
      themeMode: 'light',
      fontFamily: 'publisher',
      marginSize: 'narrow',
    });
    expect(publisherCss).not.toContain('font-family:');
    expect(publisherCss).toContain('padding-left: 4% !important;');

    const sansCss = buildReaderCss({
      ...DEFAULT_READER_SETTINGS,
      fontFamily: 'sans',
      marginSize: 'medium',
    });
    expect(sansCss).toContain('system-ui');
    expect(sansCss).toContain('padding-left: 8% !important;');
  });
});

describe('useEbookProgressSync helpers', () => {
  it('builds consistent payload, readingProgress entry, and summary', () => {
    const snap = {
      cfi: 'epubcfi(/6/4!/4/2)',
      fraction: 0.42,
      chapterIndex: 3,
      chapterTitle: 'Chapter 4',
      chapterFraction: 0.25,
    };
    const updatedAt = '2026-01-02T03:04:05.000Z';
    const result = buildReadingProgressUpdate('book-1', 'eb-2', snap, 'abc123', updatedAt);

    expect(result.payload).toEqual({
      cfi: 'epubcfi(/6/4!/4/2)',
      fraction: 0.42,
      chapterIndex: 3,
      chapterTitle: 'Chapter 4',
      chapterFraction: 0.25,
      ebookSha256: 'abc123',
      updatedAt,
    });
    expect(result.nextReadingProgress).toEqual({
      bookId: 'book-1',
      ebookId: 'eb-2',
      cfi: 'epubcfi(/6/4!/4/2)',
      fraction: 0.42,
      chapterIndex: 3,
      chapterTitle: 'Chapter 4',
      chapterFraction: 0.25,
      ebookSha256: 'abc123',
      clientUpdatedAt: updatedAt,
      serverUpdatedAt: updatedAt,
    });
    expect(result.nextSummary).toEqual({
      ebookId: 'eb-2',
      fraction: 0.42,
      chapterIndex: 3,
      chapterTitle: 'Chapter 4',
      serverUpdatedAt: updatedAt,
    });
  });

  it('updates only the matching ebook readingProgress and summary without mutating others', () => {
    const existingBook = {
      id: 'book-1',
      readingProgressSummary: null,
      ebooks: [
        { id: 'eb-1', readingProgress: { fraction: 0.1 } },
        { id: 'eb-2', readingProgress: null },
      ],
    } as unknown as BookDetail;

    const { nextReadingProgress, nextSummary } = buildReadingProgressUpdate(
      'book-1',
      'eb-2',
      {
        cfi: null,
        fraction: 0.65,
        chapterIndex: 5,
        chapterTitle: 'Chapter 6',
        chapterFraction: 0.5,
      },
      null,
      '2026-01-02T00:00:00.000Z'
    );

    const updated = applyReadingProgressToBook(
      existingBook,
      'eb-2',
      nextReadingProgress,
      nextSummary
    );
    expect(updated.readingProgressSummary).toEqual(nextSummary);
    expect(updated.ebooks[0]?.readingProgress).toEqual({ fraction: 0.1 } as never);
    expect(updated.ebooks[1]?.readingProgress).toEqual(nextReadingProgress);
    expect(existingBook.ebooks[1]?.readingProgress).toBeNull();
  });
});

describe('useEbookAudioSync helpers', () => {
  const basePos = {
    cfi: null,
    fraction: 0.3,
    chapterIndex: 1,
    chapterTitle: 'Chapter 2',
    chapterFraction: 0.2,
  };

  it('decides auto-sync behavior for off, forward, and bidirectional modes', () => {
    const base = {
      autoSync: 'forward' as const,
      loading: false,
      hasAudioTracks: true,
      readingPos: basePos,
      audioTargetFraction: 0.5,
      alreadyAttempted: false,
      showSyncBanner: true,
    };

    expect(shouldAutoSyncOnOpen({ ...base, autoSync: 'off' })).toBe('skip');
    expect(shouldAutoSyncOnOpen({ ...base, loading: true })).toBe('skip');
    expect(shouldAutoSyncOnOpen({ ...base, hasAudioTracks: false })).toBe('skip');
    expect(shouldAutoSyncOnOpen({ ...base, readingPos: null })).toBe('skip');
    expect(shouldAutoSyncOnOpen({ ...base, audioTargetFraction: null })).toBe('skip');
    expect(shouldAutoSyncOnOpen({ ...base, alreadyAttempted: true })).toBe('skip');
    expect(shouldAutoSyncOnOpen({ ...base, showSyncBanner: false })).toBe('skip');

    // Forward mode jumps only when audio is meaningfully ahead (> +0.005)
    expect(shouldAutoSyncOnOpen(base)).toBe('jump');
    expect(shouldAutoSyncOnOpen({ ...base, audioTargetFraction: 0.304 })).toBe('mark-attempted');
    expect(shouldAutoSyncOnOpen({ ...base, audioTargetFraction: 0.1 })).toBe('mark-attempted');

    // Bidirectional jumps in either direction
    expect(
      shouldAutoSyncOnOpen({ ...base, autoSync: 'bidirectional', audioTargetFraction: 0.1 })
    ).toBe('jump');
  });

  it('chooses chapter href jump only near the start of a matched chapter', () => {
    expect(
      resolveFallbackAudioJumpTarget({
        method: 'chapter',
        epubHref: 'ch03.xhtml',
        chapterFraction: 0.03,
        overallFraction: 0.41,
      })
    ).toEqual({ kind: 'href', href: 'ch03.xhtml' });

    expect(
      resolveFallbackAudioJumpTarget({
        method: 'chapter',
        epubHref: 'ch03.xhtml',
        chapterFraction: 0.05,
        overallFraction: 0.41,
      })
    ).toEqual({ kind: 'href', href: 'ch03.xhtml' });

    expect(
      resolveFallbackAudioJumpTarget({
        method: 'chapter',
        epubHref: 'ch03.xhtml',
        chapterFraction: 0.2,
        overallFraction: 0.45,
      })
    ).toEqual({ kind: 'fraction', fraction: 0.45 });

    expect(
      resolveFallbackAudioJumpTarget({
        method: 'percentage',
        epubHref: 'ch03.xhtml',
        chapterFraction: 0.01,
        overallFraction: 0.45,
      })
    ).toEqual({ kind: 'fraction', fraction: 0.45 });

    expect(
      resolveFallbackAudioJumpTarget({
        method: 'chapter',
        epubHref: null,
        chapterFraction: 0,
        overallFraction: 0.45,
      })
    ).toEqual({ kind: 'fraction', fraction: 0.45 });
  });
});
