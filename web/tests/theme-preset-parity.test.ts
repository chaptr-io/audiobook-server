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
