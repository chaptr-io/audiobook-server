import { readCssBundle } from './helpers/read-css-bundle';
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { VISUAL_THEMES } from '../src/lib/theme-presets';
import { DEFAULT_THEME_STYLE } from '../src/lib/theme-style';
import { VISUAL_THEME_IDS } from '../src/lib/themes';

const ANDROID_PRESETS_PATH = resolve(
  import.meta.dir,
  '../../android/app/src/main/java/com/audiobookserver/app/ui/VisualThemePresets.kt'
);
const ANDROID_THEME_MODEL_PATH = resolve(
  import.meta.dir,
  '../../android/app/src/main/java/com/audiobookserver/app/ui/VisualTheme.kt'
);
const GOLDEN_PATH = resolve(
  import.meta.dir,
  '../../server/tests/fixtures/theme-parity-golden.json'
);

interface ThemeParityGolden {
  builtinThemeIds: string[];
  defaultStyleScalars: Record<string, string | number | boolean>;
  styleNumericBounds: Record<string, [number, number]>;
}

interface ParsedAndroidTheme {
  id: string;
  mode: 'dark' | 'light';
  bg?: string;
  surface?: string;
  border?: string;
  text?: string;
  muted?: string;
  accent?: string;
  accentSecondary?: string;
}

function parseAndroidThemes(ktSource: string): Map<string, ParsedAndroidTheme> {
  const duotoneMap = new Map<string, string>();
  const duotoneBlock = ktSource.match(
    /val\s+DUOTONE_SECONDARY_ACCENTS\s*:[^=]*=\s*mapOf\(([\s\S]*?)\n\s*\)/
  );
  if (duotoneBlock?.[1]) {
    const entryRegex = /"([a-z0-9-]+)"\s+to\s+Color\(0xFF([0-9A-Fa-f]{6})\)/g;
    let m = entryRegex.exec(duotoneBlock[1]);
    while (m !== null) {
      duotoneMap.set(m[1]!, `#${m[2]!.toLowerCase()}`);
      m = entryRegex.exec(duotoneBlock[1]);
    }
  }

  const out = new Map<string, ParsedAndroidTheme>();
  const paletteRegex = /VisualTheme\(\s*\n([\s\S]*?\n\s*)\)/g;
  let pm = paletteRegex.exec(ktSource);
  while (pm !== null) {
    const body = pm[1]!;
    const idMatch = body.match(/id\s*=\s*"([a-z0-9-]+)"/);
    if (!idMatch?.[1] || idMatch[1] === 'custom') {
      pm = paletteRegex.exec(ktSource);
      continue;
    }
    const id = idMatch[1];
    const isLightMatch = body.match(/isLight\s*=\s*(true|false)/);
    const parsed: ParsedAndroidTheme = {
      id,
      mode: isLightMatch?.[1] === 'true' ? 'light' : 'dark',
    };
    for (const key of [
      'bg',
      'surface',
      'border',
      'text',
      'muted',
      'accent',
      'accentSecondary',
    ] as const) {
      const colorMatch = body.match(
        new RegExp(`\\b${key}\\s*=\\s*Color\\(0xFF([0-9A-Fa-f]{6})\\)`)
      );
      if (colorMatch?.[1]) {
        parsed[key] = `#${colorMatch[1].toLowerCase()}`;
      }
    }
    if (!parsed.accentSecondary && duotoneMap.has(id)) {
      parsed.accentSecondary = duotoneMap.get(id);
    }
    out.set(id, parsed);
    pm = paletteRegex.exec(ktSource);
  }
  return out;
}

describe('Cross-platform visual theme preset parity', () => {
  const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as ThemeParityGolden;

  test('every built-in web VISUAL_THEME_IDS entry has a VISUAL_THEMES definition matching golden', () => {
    const builtinIds: string[] = VISUAL_THEME_IDS.filter((id) => id !== 'custom');
    const defIds = new Set<string>(VISUAL_THEMES.map((t) => t.id));
    for (const id of builtinIds) {
      expect(defIds.has(id)).toBe(true);
    }
    expect(defIds.size).toBe(builtinIds.length);
    expect([...builtinIds].sort()).toEqual([...golden.builtinThemeIds].sort());
  });

  test('web VISUAL_THEMES and Android VisualThemePresets.kt match 1:1 on IDs, mode, and swatch hexes', () => {
    expect(existsSync(ANDROID_PRESETS_PATH)).toBe(true);
    const ktSource = readFileSync(ANDROID_PRESETS_PATH, 'utf8');
    const androidThemes = parseAndroidThemes(ktSource);
    const webById = new Map<string, (typeof VISUAL_THEMES)[number]>(
      VISUAL_THEMES.map((t) => [t.id, t])
    );

    const missingInAndroid = [...webById.keys()].filter((id) => !androidThemes.has(id));
    const missingInWeb = [...androidThemes.keys()].filter((id) => !webById.has(id));
    expect(missingInAndroid).toEqual([]);
    expect(missingInWeb).toEqual([]);

    for (const [id, webDef] of webById) {
      const ktDef = androidThemes.get(id)!;
      expect(ktDef.mode, `${id}.mode`).toBe(webDef.mode);
      expect(ktDef.bg, `${id}.bg`).toBe(webDef.swatch.bg.toLowerCase());
      expect(ktDef.surface, `${id}.surface`).toBe(webDef.swatch.surface.toLowerCase());
      expect(ktDef.border, `${id}.border`).toBe(webDef.swatch.border.toLowerCase());
      expect(ktDef.text, `${id}.text`).toBe(webDef.swatch.text.toLowerCase());
      expect(ktDef.muted, `${id}.muted`).toBe(webDef.swatch.muted.toLowerCase());
      expect(ktDef.accent, `${id}.accent`).toBe(webDef.swatch.accent.toLowerCase());
      expect(ktDef.accentSecondary, `${id}.accentSecondary`).toBe(
        webDef.swatch.accentSecondary?.toLowerCase()
      );
    }
  });

  test('web DEFAULT_THEME_STYLE and Android VisualThemeStyle defaults & coerceIn bounds match golden', () => {
    const webDefaults = DEFAULT_THEME_STYLE as unknown as Record<string, unknown>;
    for (const [key, expected] of Object.entries(golden.defaultStyleScalars)) {
      expect(webDefaults[key], `web DEFAULT_THEME_STYLE.${key}`).toEqual(expected);
    }

    const modelSource = readFileSync(ANDROID_THEME_MODEL_PATH, 'utf8');
    const styleClassMatch = modelSource.match(/data class VisualThemeStyle\(([\s\S]*?)\n\)/);
    expect(styleClassMatch).not.toBeNull();
    const styleClassBody = styleClassMatch![1]!;
    for (const [key, expected] of Object.entries(golden.defaultStyleScalars)) {
      const expectedLiteral = typeof expected === 'string' ? `"${expected}"` : String(expected);
      const fieldMatch = styleClassBody.match(new RegExp(`val\\s+${key}\\s*:[^=]+=\\s*([^,\\n]+)`));
      expect(fieldMatch, `Android VisualThemeStyle.${key} present`).not.toBeNull();
      expect(fieldMatch![1]!.trim(), `Android VisualThemeStyle.${key}`).toBe(expectedLiteral);
    }

    const presetsSource = readFileSync(ANDROID_PRESETS_PATH, 'utf8');
    const parseBodyMatch = presetsSource.match(/fun parseStyleJson\([\s\S]*?\n    \}/);
    expect(parseBodyMatch).not.toBeNull();
    const parseBody = parseBodyMatch![0]!;
    for (const [key, [min, max]] of Object.entries(golden.styleNumericBounds)) {
      const coerceMatch = parseBody.match(
        new RegExp(`${key}\\s*=[^\\n]*\\.coerceIn\\((\\d+),\\s*(\\d+)\\)`)
      );
      expect(coerceMatch, `Android parseStyleJson.${key}.coerceIn`).not.toBeNull();
      expect([Number(coerceMatch![1]), Number(coerceMatch![2])], `bounds.${key}`).toEqual([
        min,
        max,
      ]);
    }
  });
});

test('H8: every built-in theme block in index.css + theme-css-vars.ts defines all 10 --theme-* semantic CSS variables', async () => {
  const { BUILTIN_THEME_CSS_BLOCKS } = await import('../src/lib/theme-css-vars');
  const css = readCssBundle();
  const requiredVars = [
    '--theme-bg:',
    '--theme-bg-rgb:',
    '--theme-fg:',
    '--theme-thumb-ring:',
    '--theme-thumb-border:',
    '--theme-strong:',
    '--theme-quote-border:',
    '--theme-quote-fg:',
    '--theme-code-bg:',
    '--theme-code-fg:',
  ];
  const inlineBlocks = [...css.matchAll(/html\[data-theme="([^"]+)"\]\s*\{([^}]+)\}/g)].map(
    ([, name, body]) => [name, body] as const
  );
  const lazyBlocks = Object.entries(BUILTIN_THEME_CSS_BLOCKS);
  const allBlocks = [...inlineBlocks, ...lazyBlocks];
  expect(allBlocks.length).toBeGreaterThanOrEqual(117);
  for (const [name, body] of allBlocks) {
    for (const v of requiredVars) {
      expect(body, `Theme ${name} missing ${v}`).toContain(v);
    }
  }
});
