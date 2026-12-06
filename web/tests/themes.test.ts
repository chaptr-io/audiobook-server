import { describe, expect, it } from 'bun:test';
import {
  applyVisualTheme,
  DEFAULT_VISUAL_THEME,
  getVisualThemeDefinition,
  isValidVisualTheme,
  normalizeVisualTheme,
  readStoredVisualTheme,
  VISUAL_THEME_STORAGE_KEY,
  VISUAL_THEMES,
  writeStoredVisualTheme,
} from '../src/lib/themes';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    map,
  };
}

describe('themes', () => {
  it('validates and normalizes visual theme IDs', () => {
    expect(VISUAL_THEMES.length).toBe(15);
    expect(DEFAULT_VISUAL_THEME).toBe('oled-black');
    expect(isValidVisualTheme('oled-black')).toBe(true);
    expect(isValidVisualTheme('warm-stone')).toBe(true);
    expect(isValidVisualTheme('graphite')).toBe(true);
    expect(isValidVisualTheme('gunmetal')).toBe(true);
    expect(isValidVisualTheme('ash-amber')).toBe(true);
    expect(isValidVisualTheme('nordic-frost')).toBe(true);
    expect(isValidVisualTheme('velvet-plum')).toBe(true);
    expect(isValidVisualTheme('crimson-study')).toBe(true);
    expect(isValidVisualTheme('sunset-copper')).toBe(true);
    expect(isValidVisualTheme('warm-paper')).toBe(true);
    expect(isValidVisualTheme('clean-light')).toBe(true);
    expect(isValidVisualTheme('sage-mist')).toBe(true);
    expect(isValidVisualTheme('rose-quartz')).toBe(true);
    expect(isValidVisualTheme('unknown-theme')).toBe(false);
    expect(isValidVisualTheme(null)).toBe(false);

    expect(normalizeVisualTheme('deep-forest')).toBe('deep-forest');
    expect(normalizeVisualTheme('invalid')).toBe(DEFAULT_VISUAL_THEME);
    expect(normalizeVisualTheme('invalid', 'midnight-blue')).toBe('midnight-blue');
  });

  it('reads and writes stored visual theme with fallback', () => {
    const storage = createMemoryStorage();
    expect(readStoredVisualTheme(storage)).toBe(DEFAULT_VISUAL_THEME);

    writeStoredVisualTheme('warm-paper', storage);
    expect(storage.map.get(VISUAL_THEME_STORAGE_KEY)).toBe('warm-paper');
    expect(readStoredVisualTheme(storage)).toBe('warm-paper');

    storage.map.set(VISUAL_THEME_STORAGE_KEY, 'not-a-theme');
    expect(readStoredVisualTheme(storage)).toBe(DEFAULT_VISUAL_THEME);
  });

  it('returns theme definitions and caches on applyVisualTheme', () => {
    const storage = createMemoryStorage();
    const def = applyVisualTheme('clean-light', null, storage);
    expect(def.id).toBe('clean-light');
    expect(def.mode).toBe('light');
    expect(storage.map.get(VISUAL_THEME_STORAGE_KEY)).toBe('clean-light');
    expect(getVisualThemeDefinition('oled-black').themeColor).toBe('#000000');
  });
});
