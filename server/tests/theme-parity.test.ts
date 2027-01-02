import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_THEME_STYLE } from '../src/lib/preferences-normalizers';
import { BuiltinVisualThemeSchema } from '../src/lib/schemas/player-and-preferences';

interface ThemeParityGolden {
  builtinThemeIds: string[];
  defaultStyleScalars: Record<string, string | number | boolean>;
  styleNumericBounds: Record<string, [number, number]>;
}

const GOLDEN_PATH = resolve(import.meta.dir, 'fixtures/theme-parity-golden.json');

describe('Server visual theme parity against theme-parity-golden.json', () => {
  const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as ThemeParityGolden;

  it('BuiltinVisualThemeSchema options match canonical golden IDs 1:1', () => {
    const serverIds: string[] = BuiltinVisualThemeSchema.options
      .filter((id) => id !== 'custom')
      .slice()
      .sort();
    const expectedIds = [...golden.builtinThemeIds].sort();
    expect(serverIds).toEqual(expectedIds);
  });

  it('server DEFAULT_THEME_STYLE scalar defaults match theme-parity-golden.json', () => {
    const actual = DEFAULT_THEME_STYLE as unknown as Record<string, unknown>;
    for (const [key, expected] of Object.entries(golden.defaultStyleScalars)) {
      expect(actual[key], `DEFAULT_THEME_STYLE.${key}`).toEqual(expected);
    }
  });
});
