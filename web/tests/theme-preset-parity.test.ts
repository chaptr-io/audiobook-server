import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { VISUAL_THEME_IDS, VISUAL_THEMES } from '../src/lib/themes';

const ANDROID_PRESETS_PATH = resolve(
  import.meta.dir,
  '../../android/app/src/main/java/com/audiobookserver/app/ui/VisualThemePresets.kt'
);

describe('Cross-platform visual theme preset parity', () => {
  test('every built-in web VISUAL_THEME_IDS entry has a VISUAL_THEMES definition', () => {
    const builtinIds = VISUAL_THEME_IDS.filter((id) => id !== 'custom');
    const defIds = new Set<string>(VISUAL_THEMES.map((t) => t.id));
    for (const id of builtinIds) {
      expect(defIds.has(id)).toBe(true);
    }
    expect(defIds.size).toBe(builtinIds.length);
  });

  test('web VISUAL_THEME_IDS and Android VisualThemePresets.kt stay 1:1 in sync', () => {
    // Skip gracefully if running in a web-only container without android/ mounted
    if (!existsSync(ANDROID_PRESETS_PATH)) return;

    const ktSource = readFileSync(ANDROID_PRESETS_PATH, 'utf8');
    const androidIds = new Set<string>();
    const idRegex = /id\s*=\s*"([a-z0-9-]+)"/g;
    let match = idRegex.exec(ktSource);
    while (match !== null) {
      const id = match[1];
      if (id !== 'custom') {
        androidIds.add(id);
      }
      match = idRegex.exec(ktSource);
    }

    const webIds = new Set<string>(VISUAL_THEME_IDS.filter((id) => id !== 'custom'));
    const missingInAndroid = [...webIds].filter((id) => !androidIds.has(id));
    const missingInWeb = [...androidIds].filter((id) => !webIds.has(id));

    expect(missingInAndroid).toEqual([]);
    expect(missingInWeb).toEqual([]);
    expect(androidIds.size).toBe(webIds.size);
  });
});

test('H8: every built-in theme block in index.css + theme-css-vars.ts defines all 10 --theme-* semantic CSS variables', async () => {
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  const { resolve } = require('node:path') as typeof import('node:path');
  const { BUILTIN_THEME_CSS_BLOCKS } = await import('../src/lib/theme-css-vars');
  const css = readFileSync(resolve(import.meta.dir, '../src/index.css'), 'utf8');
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
