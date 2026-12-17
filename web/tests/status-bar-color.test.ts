import { afterEach, describe, expect, it } from 'bun:test';
import type { CoverAmbientPalette } from '../src/lib/cover-palette';
import {
  computeAmbientStatusBarColor,
  parseCssColorToRgb,
  resetStatusBarColorStateForTests,
  setBaseStatusBarThemeColor,
  setPageAmbientStatusBarPalette,
  setPlayerSheetStatusBarPalette,
} from '../src/lib/status-bar-color';

const WARM_PALETTE: CoverAmbientPalette = {
  primary: [200, 100, 40],
  secondary: [160, 80, 120],
  accent: [220, 140, 60],
  glow: [240, 160, 80],
};

const COOL_PALETTE: CoverAmbientPalette = {
  primary: [30, 120, 210],
  secondary: [50, 90, 180],
  accent: [80, 160, 230],
  glow: [100, 180, 250],
};

function createMockDoc(initialContent = '#0c0a09', opacityVars: Record<string, string> = {}) {
  let content = initialContent;
  const meta = {
    getAttribute: (name: string) => (name === 'content' ? content : null),
    setAttribute: (name: string, value: string) => {
      if (name === 'content') content = value;
    },
  };
  const doc = {
    documentElement: {},
    defaultView: {
      getComputedStyle: () => ({
        getPropertyValue: (prop: string) => opacityVars[prop] ?? '',
      }),
    },
    querySelector: (sel: string) => (sel === 'meta[name="theme-color"]' ? meta : null),
  } as unknown as Document;

  return {
    doc,
    getContent: () => content,
  };
}

afterEach(() => {
  resetStatusBarColorStateForTests();
});

describe('status-bar-color', () => {
  it('parses hex and rgb-triple CSS colors', () => {
    expect(parseCssColorToRgb('#0c0a09')).toEqual([12, 10, 9]);
    expect(parseCssColorToRgb('#fff')).toEqual([255, 255, 255]);
    expect(parseCssColorToRgb('247 242 232')).toEqual([247, 242, 232]);
    expect(parseCssColorToRgb('invalid')).toBeNull();
  });

  it('blends ambient cover palette over base theme background', () => {
    const tinted = computeAmbientStatusBarColor('#0c0a09', WARM_PALETTE, 0.34);
    expect(tinted).not.toBe('#0c0a09');
    expect(tinted).toMatch(/^#[0-9a-f]{6}$/);

    // Zero strength preserves base theme color exactly
    expect(computeAmbientStatusBarColor('#f7f2e8', WARM_PALETTE, 0)).toBe('#f7f2e8');
  });

  it('prioritizes player sheet palette over page ambient palette over base theme color', () => {
    const { doc, getContent } = createMockDoc('#000000');

    setBaseStatusBarThemeColor('#f7f2e8', doc);
    expect(getContent()).toBe('#f7f2e8');

    setPageAmbientStatusBarPalette(WARM_PALETTE, 1, doc);
    const pageColor = getContent();
    expect(pageColor).toBe(computeAmbientStatusBarColor('#f7f2e8', WARM_PALETTE, 0.34));

    setPlayerSheetStatusBarPalette(COOL_PALETTE, doc);
    const sheetColor = getContent();
    expect(sheetColor).toBe(computeAmbientStatusBarColor('#f7f2e8', COOL_PALETTE, 0.34));
    expect(sheetColor).not.toBe(pageColor);

    // Closing player sheet restores page ambient color
    setPlayerSheetStatusBarPalette(null, doc);
    expect(getContent()).toBe(pageColor);

    // Scrolling past page ambient restores base theme color
    setPageAmbientStatusBarPalette(null, 1, doc);
    expect(getContent()).toBe('#f7f2e8');
  });

  it('respects zero CSS ambient opacity variables by falling back to base theme color', () => {
    const { doc, getContent } = createMockDoc('#0c0a09', {
      '--page-ambient-opacity': '0',
    });

    setBaseStatusBarThemeColor('#0c0a09', doc);
    setPageAmbientStatusBarPalette(WARM_PALETTE, 1, doc);
    expect(getContent()).toBe('#0c0a09');
  });
});
