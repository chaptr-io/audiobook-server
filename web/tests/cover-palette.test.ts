import { describe, expect, test } from 'bun:test';
import { shouldFocusGlobalSearchFromKeyEvent } from '../src/components/layout/GlobalSearchBar';
import {
  clearCoverPaletteCache,
  type CoverAmbientPalette,
  DEFAULT_FALLBACK_COVER_PALETTE,
  extractCoverPaletteFromRgba,
  getCachedCoverPalette,
  primeCoverPaletteCache,
  toRgbaCss,
} from '../src/lib/cover-palette';

function fillSolidRgba(r: number, g: number, b: number, a = 255, count = 16): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = a;
  }
  return buf;
}

describe('extractCoverPaletteFromRgba', () => {
  test('falls back cleanly for empty or fully transparent pixel buffers', () => {
    expect(extractCoverPaletteFromRgba(new Uint8ClampedArray(0))).toEqual(
      DEFAULT_FALLBACK_COVER_PALETTE
    );
    expect(extractCoverPaletteFromRgba(fillSolidRgba(200, 100, 50, 0, 16))).toEqual(
      DEFAULT_FALLBACK_COVER_PALETTE
    );
  });

  test('extracts balanced moody colors from multi-color cover pixels', () => {
    const pixels = new Uint8ClampedArray(24 * 4);
    for (let i = 0; i < 10; i++) {
      const idx = i * 4;
      pixels[idx] = 220;
      pixels[idx + 1] = 85;
      pixels[idx + 2] = 45;
      pixels[idx + 3] = 255;
    }
    for (let i = 10; i < 18; i++) {
      const idx = i * 4;
      pixels[idx] = 35;
      pixels[idx + 1] = 140;
      pixels[idx + 2] = 215;
      pixels[idx + 3] = 255;
    }
    for (let i = 18; i < 24; i++) {
      const idx = i * 4;
      pixels[idx] = 145;
      pixels[idx + 1] = 65;
      pixels[idx + 2] = 210;
      pixels[idx + 3] = 255;
    }

    const palette = extractCoverPaletteFromRgba(pixels);
    expect(palette.primary).not.toEqual(palette.secondary);
    expect(palette.secondary).not.toEqual(palette.accent);
    for (const rgb of [palette.primary, palette.secondary, palette.accent, palette.glow]) {
      for (const channel of rgb) {
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }
    expect(toRgbaCss(palette.primary, 0.5)).toBe(
      `rgba(${palette.primary[0]}, ${palette.primary[1]}, ${palette.primary[2]}, 0.5)`
    );
  });

  test('produces a non-zero warm/neutral palette for monochrome covers', () => {
    const palette = extractCoverPaletteFromRgba(fillSolidRgba(128, 128, 128, 255, 24));
    expect(palette.primary[0]).toBeGreaterThan(0);
    expect(palette.glow[0]).toBeGreaterThanOrEqual(palette.primary[0]);
  });

  test('primeCoverPaletteCache seeds synchronous lookups and clears cleanly', () => {
    clearCoverPaletteCache();
    const sample: CoverAmbientPalette = {
      primary: [40, 120, 160],
      secondary: [30, 80, 110],
      accent: [60, 140, 180],
      glow: [80, 165, 205],
    };
    const key = '/api/books/abc/cover?size=thumb&v=123';
    expect(getCachedCoverPalette(key)).toBeNull();
    primeCoverPaletteCache(key, sample);
    expect(getCachedCoverPalette(key)).toEqual(sample);
    clearCoverPaletteCache();
    expect(getCachedCoverPalette(key)).toBeNull();
  });
});

describe('shouldFocusGlobalSearchFromKeyEvent', () => {
  test('activates on "/" outside editable fields and on Ctrl/Cmd+K anywhere', () => {
    expect(
      shouldFocusGlobalSearchFromKeyEvent({
        key: '/',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        targetTagName: 'DIV',
      })
    ).toBe(true);

    expect(
      shouldFocusGlobalSearchFromKeyEvent({
        key: 'k',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        targetTagName: 'INPUT',
      })
    ).toBe(true);

    expect(
      shouldFocusGlobalSearchFromKeyEvent({
        key: 'K',
        ctrlKey: false,
        metaKey: true,
        altKey: false,
        targetTagName: 'TEXTAREA',
      })
    ).toBe(true);
  });

  test('ignores "/" inside inputs/textareas/selects/contentEditable and ignores Alt or defaultPrevented', () => {
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(
        shouldFocusGlobalSearchFromKeyEvent({
          key: '/',
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          targetTagName: tag,
        })
      ).toBe(false);
    }

    expect(
      shouldFocusGlobalSearchFromKeyEvent({
        key: '/',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        targetTagName: 'DIV',
        isContentEditable: true,
      })
    ).toBe(false);

    expect(
      shouldFocusGlobalSearchFromKeyEvent({
        key: 'k',
        ctrlKey: true,
        metaKey: false,
        altKey: true,
        targetTagName: 'BODY',
      })
    ).toBe(false);

    expect(
      shouldFocusGlobalSearchFromKeyEvent({
        key: '/',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        defaultPrevented: true,
        targetTagName: 'BODY',
      })
    ).toBe(false);
  });
});
