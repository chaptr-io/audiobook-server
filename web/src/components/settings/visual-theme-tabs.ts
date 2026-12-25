import { VISUAL_THEMES } from '../../lib/theme-presets';
import {
  getVisualThemeDefinition,
  isCustomThemeId,
  registerVisualThemePresets,
  type SavedCustomVisualTheme,
  type VisualThemeDefinition,
  type VisualThemeId,
} from '../../lib/themes';

registerVisualThemePresets(VISUAL_THEMES);

export type VisualThemeTab = 'dark' | 'light' | 'custom';

export interface VisualThemeSection {
  id: 'classic' | 'hardware' | 'editorial' | 'retro' | 'atmospheric' | 'developer';
  label: string;
  themes: readonly VisualThemeDefinition[];
}

export const DARK_VISUAL_THEMES: readonly VisualThemeDefinition[] = VISUAL_THEMES.filter(
  (preset) => preset.mode === 'dark'
);

export const LIGHT_VISUAL_THEMES: readonly VisualThemeDefinition[] = VISUAL_THEMES.filter(
  (preset) => preset.mode === 'light'
);

function buildSections(presets: readonly VisualThemeDefinition[]): readonly VisualThemeSection[] {
  const classic = presets.filter((preset) => !preset.group || preset.group === 'classic');
  const hardware = presets.filter((preset) => preset.group === 'hardware');
  const editorial = presets.filter((preset) => preset.group === 'editorial');
  const retro = presets.filter((preset) => preset.group === 'retro');
  const atmospheric = presets.filter((preset) => preset.group === 'atmospheric');
  const developer = presets.filter((preset) => preset.group === 'developer');
  const sections: VisualThemeSection[] = [];
  if (classic.length > 0) {
    sections.push({ id: 'classic', label: 'Classic', themes: classic });
  }
  if (hardware.length > 0) {
    sections.push({ id: 'hardware', label: 'Hardware & Analog', themes: hardware });
  }
  if (editorial.length > 0) {
    sections.push({ id: 'editorial', label: 'Tactile & Editorial', themes: editorial });
  }
  if (retro.length > 0) {
    sections.push({ id: 'retro', label: 'Retro & Neon', themes: retro });
  }
  if (atmospheric.length > 0) {
    sections.push({ id: 'atmospheric', label: 'Atmospheric', themes: atmospheric });
  }
  if (developer.length > 0) {
    sections.push({ id: 'developer', label: 'Terminal & IDE', themes: developer });
  }
  return sections;
}

export const DARK_VISUAL_THEME_SECTIONS: readonly VisualThemeSection[] =
  buildSections(DARK_VISUAL_THEMES);

export const LIGHT_VISUAL_THEME_SECTIONS: readonly VisualThemeSection[] =
  buildSections(LIGHT_VISUAL_THEMES);

export function parseVisualThemeTab(raw: string | null): VisualThemeTab | null {
  if (raw === 'dark' || raw === 'light' || raw === 'custom') {
    return raw;
  }
  return null;
}

export function getThemeTabForSelection(
  theme: VisualThemeId,
  customThemes: readonly SavedCustomVisualTheme[] = []
): VisualThemeTab {
  if (isCustomThemeId(theme)) {
    return 'custom';
  }
  const definition = getVisualThemeDefinition(theme, customThemes);
  return definition.mode === 'light' ? 'light' : 'dark';
}

export function getThemesForTab(tab: 'dark' | 'light'): readonly VisualThemeDefinition[] {
  return tab === 'light' ? LIGHT_VISUAL_THEMES : DARK_VISUAL_THEMES;
}

export function getGroupedThemesForTab(tab: 'dark' | 'light'): readonly VisualThemeSection[] {
  return tab === 'light' ? LIGHT_VISUAL_THEME_SECTIONS : DARK_VISUAL_THEME_SECTIONS;
}
