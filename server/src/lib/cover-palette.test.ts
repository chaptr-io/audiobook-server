import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CoverAmbientPalette,
  DEFAULT_FALLBACK_COVER_PALETTE,
  extractCoverPaletteFromFile,
  extractCoverPaletteFromRgba,
  parseCoverPaletteJson,
  serializeCoverPalette,
} from './cover-palette';

function fillSolidRgba(r: number, g: number, b: number, a = 255, count = 16): Uint8Array {
  const buf = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = a;
  }
  return buf;
}

describe('server cover-palette', () => {
  test('falls back cleanly for empty or transparent pixel buffers', () => {
    expect(extractCoverPaletteFromRgba(new Uint8Array(0))).toEqual(DEFAULT_FALLBACK_COVER_PALETTE);
    expect(extractCoverPaletteFromRgba(fillSolidRgba(200, 100, 50, 0, 16))).toEqual(
      DEFAULT_FALLBACK_COVER_PALETTE
    );
  });

  test('extracts distinct moody colors from multi-color pixels', () => {
    const pixels = new Uint8Array(24 * 4);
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
      for (const ch of rgb) {
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(255);
      }
    }
  });

  test('serializes and parses valid palettes and rejects malformed JSON', () => {
    const sample: CoverAmbientPalette = {
      primary: [120, 60, 30],
      secondary: [40, 80, 110],
      accent: [150, 90, 45],
      glow: [190, 120, 60],
    };
    const json = serializeCoverPalette(sample);
    expect(parseCoverPaletteJson(json)).toEqual(sample);
    expect(parseCoverPaletteJson(null)).toBeNull();
    expect(parseCoverPaletteJson('not-json')).toBeNull();
    expect(parseCoverPaletteJson('{"primary":[300,0,0]}')).toBeNull();
    expect(
      parseCoverPaletteJson('{"primary":[1,2],"secondary":[1,2,3],"accent":[1,2,3],"glow":[1,2,3]}')
    ).toBeNull();
  });

  test('extractCoverPaletteFromFile decodes an image via ffmpeg and returns null for missing files', async () => {
    expect(await extractCoverPaletteFromFile('/nonexistent/cover.jpg')).toBeNull();

    const dir = mkdtempSync(join(tmpdir(), 'cover-palette-test-'));
    try {
      const imgPath = join(dir, 'sample.jpg');
      // Generate a 64x64 teal JPEG using ffmpeg
      const proc = Bun.spawn(
        [
          'ffmpeg',
          '-y',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=0x1e88a8:s=64x64:d=1',
          '-frames:v',
          '1',
          imgPath,
        ],
        { stdout: 'ignore', stderr: 'ignore' }
      );
      const exitCode = await proc.exited;
      expect(exitCode).toBe(0);

      const palette = await extractCoverPaletteFromFile(imgPath);
      expect(palette).not.toBeNull();
      // Teal cover should have blue/green stronger than red in primary
      expect(palette!.primary[2]).toBeGreaterThan(palette!.primary[0]);
      expect(palette!.primary[1]).toBeGreaterThan(palette!.primary[0]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
