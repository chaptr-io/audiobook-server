import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';

const WEB_SRC = path.resolve(__dirname, '../src');

function walkFiles(dir: string, exts: string[]): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  return results;
}

function rel(filePath: string): string {
  return path.relative(WEB_SRC, filePath).replaceAll(path.sep, '/');
}

describe('UI conventions', () => {
  const tsxFiles = walkFiles(WEB_SRC, ['.tsx']);

  it('uses <LockableSlider> instead of raw <input type="range"> (.agents/rules/sliders.md)', () => {
    const allowedRangeInputFiles = new Set([
      'components/settings/LockableSlider.tsx',
      // Documented playback scrubber / volume bar exceptions:
      'components/player/PlayerBar.tsx',
      'components/player/DesktopPlayerScrubber.tsx',
      'components/player/MobileSheetTransport.tsx',
    ]);

    const violations: string[] = [];
    for (const file of tsxFiles) {
      const r = rel(file);
      if (allowedRangeInputFiles.has(r)) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (/\btype\s*=\s*["']range["']/.test(content)) {
        violations.push(r);
      }
    }

    expect(
      violations,
      'Use <LockableSlider> instead of raw <input type="range"> (see .agents/rules/sliders.md)'
    ).toEqual([]);
  });

  it('never uses viewport-relative heights (vh/dvh) in modal/dialog/sheet components (.agents/rules/modals.md)', () => {
    const modalFilePattern = /(?:Modal|Dialog|Sheet)\.tsx$/;
    const vhHeightPattern = /\b(?:max-h|h)-\[\d+d?vh\]/g;

    const violations: string[] = [];
    for (const file of tsxFiles) {
      const r = rel(file);
      if (r === 'components/ui/Modal.tsx') continue;
      if (!modalFilePattern.test(r)) continue;

      const content = fs.readFileSync(file, 'utf8');
      const matches = content.match(vhHeightPattern);
      if (matches) {
        violations.push(`${r}: ${matches.join(', ')}`);
      }
    }

    expect(
      violations,
      'Do not use vh/dvh height classes inside modals — rely on <Modal> max-h-full so Android safe-area insets are respected (see .agents/rules/modals.md)'
    ).toEqual([]);
  });

  it('never overrides .modal-backdrop-safe padding via backdropClassName (.agents/rules/modals.md)', () => {
    const backdropPropPattern = /backdropClassName\s*=\s*["'`]([^"'`]+)["'`]/g;
    const paddingOverridePattern = /(?:^|\s)(?:[a-z0-9-]+:)*p[tby]?-\S+/;

    const violations: string[] = [];
    for (const file of tsxFiles) {
      const r = rel(file);
      const content = fs.readFileSync(file, 'utf8');
      for (const match of content.matchAll(backdropPropPattern)) {
        const classes = match[1];
        if (classes && paddingOverridePattern.test(classes)) {
          violations.push(`${r}: backdropClassName="${classes}"`);
        }
      }
    }

    expect(
      violations,
      'Do not pass p-*/pt-*/pb-*/py-* in backdropClassName — it overrides .modal-backdrop-safe insets (see .agents/rules/modals.md)'
    ).toEqual([]);
  });

  it('uses <PageHeader> on web pages (.agents/rules/page-headers.md)', () => {
    const pagesDir = path.join(WEB_SRC, 'pages');
    const pageFiles = walkFiles(pagesDir, ['.tsx']).filter((f) => f.endsWith('Page.tsx'));

    // Pages that delegate their header to a dedicated shell/subcomponent or custom layout.
    const allowedWithoutDirectPageHeader = new Set([
      'pages/AuthorDetailPage.tsx',
      'pages/BookDetailPage.tsx',
      'pages/EbookReaderPage.tsx',
      'pages/LibraryPage.tsx',
      'pages/MissingBookDetailPage.tsx',
      'pages/NarratorDetailPage.tsx',
    ]);

    const violations: string[] = [];
    for (const file of pageFiles) {
      const r = rel(file);
      if (allowedWithoutDirectPageHeader.has(r)) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (!/PageHeader|data-sticky-page-header/.test(content)) {
        violations.push(r);
      }
    }

    expect(
      violations,
      'Every page in web/src/pages/ should use <PageHeader> or data-sticky-page-header (see .agents/rules/page-headers.md)'
    ).toEqual([]);
  });
});
