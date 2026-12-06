import { describe, expect, test } from 'bun:test';
import {
  buildCustomThemeCssVars,
  CUSTOM_THEME_CSS_VAR_KEYS,
  type CustomVisualTheme,
  DEFAULT_CUSTOM_VISUAL_THEME,
  getVisualThemeDefinition,
  isValidCustomVisualTheme,
  isValidVisualTheme,
  normalizeCustomVisualTheme,
} from '../src/lib/themes';

describe('custom visual theme helpers', () => {
  const sampleDark: CustomVisualTheme = {
    mode: 'dark',
    bg: '#101218',
    surface: '#1b1f2a',
    border: '#2d3345',
    text: '#f3f6ff',
    muted: '#94a0bd',
    accent: '#22d3ee',
  };

  const sampleLight: CustomVisualTheme = {
    mode: 'light',
    bg: '#f7f4ef',
    surface: '#ffffff',
    border: '#dcd5c9',
    text: '#1f1b16',
    muted: '#6e655a',
    accent: '#c2410c',
  };

  test('accepts custom as a valid visual theme id', () => {
    expect(isValidVisualTheme('custom')).toBe(true);
  });

  test('validates and normalizes custom visual theme payloads', () => {
    expect(isValidCustomVisualTheme(sampleDark)).toBe(true);
    expect(
      normalizeCustomVisualTheme({
        ...sampleDark,
        bg: '#AABBCC',
      })?.bg
    ).toBe('#aabbcc');
    expect(normalizeCustomVisualTheme({ ...sampleDark, bg: 'not-a-hex' })).toBeNull();
    expect(normalizeCustomVisualTheme('invalid json')).toBeNull();
  });

  test('getVisualThemeDefinition returns custom theme swatch and falls back to default', () => {
    const def = getVisualThemeDefinition('custom:light-1', [
      { id: 'light-1', name: 'Light 1', ...sampleLight },
    ]);
    expect(def.id).toBe('custom:light-1');
    expect(def.name).toBe('Light 1');
    expect(def.mode).toBe('light');
    expect(def.themeColor).toBe(sampleLight.bg);
    expect(def.swatch.accent).toBe(sampleLight.accent);

    const fallbackDef = getVisualThemeDefinition('custom', null);
    expect(fallbackDef.swatch.bg).toBe(DEFAULT_CUSTOM_VISUAL_THEME.bg);
  });

  test('buildCustomThemeCssVars produces all required CSS variables for dark and light modes', () => {
    const darkVars = buildCustomThemeCssVars(sampleDark);
    const lightVars = buildCustomThemeCssVars(sampleLight);

    for (const key of CUSTOM_THEME_CSS_VAR_KEYS) {
      expect(darkVars[key]).toBeDefined();
      expect(lightVars[key]).toBeDefined();
    }

    expect(darkVars['--theme-bg']).toBe(sampleDark.bg);
    expect(darkVars['--color-stone-950']).toBe(sampleDark.bg);
    expect(darkVars['--color-stone-900']).toBe(sampleDark.surface);
    expect(darkVars['--color-stone-800']).toBe(sampleDark.border);
    expect(darkVars['--color-stone-100']).toBe(sampleDark.text);
    expect(darkVars['--color-amber-400']).toBe(sampleDark.accent);

    expect(lightVars['--theme-bg']).toBe(sampleLight.bg);
    expect(lightVars['--color-amber-400']).toBe(sampleLight.accent);
  });
});
