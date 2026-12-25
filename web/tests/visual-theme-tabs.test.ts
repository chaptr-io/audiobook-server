import { describe, expect, it } from 'bun:test';
import {
  DARK_VISUAL_THEMES,
  getGroupedThemesForTab,
  getThemesForTab,
  getThemeTabForSelection,
  LIGHT_VISUAL_THEMES,
  parseVisualThemeTab,
} from '../src/components/settings/visual-theme-tabs';
import { VISUAL_THEMES } from '../src/lib/theme-presets';
import type { SavedCustomVisualTheme } from '../src/lib/themes';

describe('visual-theme-tabs', () => {
  it('partitions all built-in presets into dark and light lists without overlap', () => {
    expect(DARK_VISUAL_THEMES.length).toBeGreaterThan(0);
    expect(LIGHT_VISUAL_THEMES.length).toBeGreaterThan(0);
    expect(DARK_VISUAL_THEMES.length + LIGHT_VISUAL_THEMES.length).toBe(VISUAL_THEMES.length);
    expect(DARK_VISUAL_THEMES.every((t) => t.mode === 'dark')).toBe(true);
    expect(LIGHT_VISUAL_THEMES.every((t) => t.mode === 'light')).toBe(true);
  });

  it('returns the expected presets for dark and light tabs', () => {
    expect(getThemesForTab('dark')).toBe(DARK_VISUAL_THEMES);
    expect(getThemesForTab('light')).toBe(LIGHT_VISUAL_THEMES);
  });

  it('groups dark and light presets into Classic, Hardware & Analog, Tactile & Editorial, Retro & Neon, Atmospheric, and Terminal & IDE sections without loss', () => {
    const darkSections = getGroupedThemesForTab('dark');
    expect(darkSections.map((s) => s.id)).toEqual([
      'classic',
      'hardware',
      'editorial',
      'retro',
      'atmospheric',
      'developer',
    ]);
    expect(darkSections.flatMap((s) => s.themes).length).toBe(DARK_VISUAL_THEMES.length);

    const lightSections = getGroupedThemesForTab('light');
    expect(lightSections.map((s) => s.id)).toEqual([
      'classic',
      'hardware',
      'editorial',
      'retro',
      'atmospheric',
      'developer',
    ]);
    expect(lightSections.flatMap((s) => s.themes).length).toBe(LIGHT_VISUAL_THEMES.length);
  });

  it('resolves the active tab for built-in dark, built-in light, and custom themes', () => {
    const customThemes: SavedCustomVisualTheme[] = [
      {
        id: 'my-light',
        name: 'My Light',
        mode: 'light',
        bg: '#ffffff',
        surface: '#f5f5f5',
        border: '#e5e5e5',
        text: '#111111',
        muted: '#666666',
        accent: '#2563eb',
      },
    ];

    expect(getThemeTabForSelection('oled-black', customThemes)).toBe('dark');
    expect(getThemeTabForSelection('sandstone', customThemes)).toBe('light');
    expect(getThemeTabForSelection('custom:my-light', customThemes)).toBe('custom');
    expect(getThemeTabForSelection('custom', customThemes)).toBe('custom');
  });

  it('parses valid URL theme tab query values and rejects invalid ones', () => {
    expect(parseVisualThemeTab('dark')).toBe('dark');
    expect(parseVisualThemeTab('light')).toBe('light');
    expect(parseVisualThemeTab('custom')).toBe('custom');
    expect(parseVisualThemeTab(null)).toBeNull();
    expect(parseVisualThemeTab('')).toBeNull();
    expect(parseVisualThemeTab('system')).toBeNull();
  });
});
