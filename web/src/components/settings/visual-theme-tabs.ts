import {
  getVisualThemeDefinition,
  isCustomThemeId,
  isDuotoneTheme,
  type SavedCustomVisualTheme,
  VISUAL_THEMES,
  type VisualThemeDefinition,
  type VisualThemeId,
} from '../../lib/themes';

export type VisualThemeTab = 'all' | 'dark' | 'light' | 'duotone' | 'custom';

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

export const DUOTONE_VISUAL_THEMES: readonly VisualThemeDefinition[] = VISUAL_THEMES.filter(
  (preset) => isDuotoneTheme(preset.id)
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

export const ALL_VISUAL_THEME_SECTIONS: readonly VisualThemeSection[] =
  buildSections(VISUAL_THEMES);

export const DARK_VISUAL_THEME_SECTIONS: readonly VisualThemeSection[] =
  buildSections(DARK_VISUAL_THEMES);

export const LIGHT_VISUAL_THEME_SECTIONS: readonly VisualThemeSection[] =
  buildSections(LIGHT_VISUAL_THEMES);

export const DUOTONE_VISUAL_THEME_SECTIONS: readonly VisualThemeSection[] =
  buildSections(DUOTONE_VISUAL_THEMES);

export function parseVisualThemeTab(raw: string | null): VisualThemeTab | null {
  if (raw === 'all' || raw === 'dark' || raw === 'light' || raw === 'duotone' || raw === 'custom') {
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

export function getThemesForTab(
  tab: 'all' | 'dark' | 'light' | 'duotone'
): readonly VisualThemeDefinition[] {
  if (tab === 'all') return VISUAL_THEMES;
  if (tab === 'duotone') return DUOTONE_VISUAL_THEMES;
  return tab === 'light' ? LIGHT_VISUAL_THEMES : DARK_VISUAL_THEMES;
}

export function getGroupedThemesForTab(
  tab: 'all' | 'dark' | 'light' | 'duotone'
): readonly VisualThemeSection[] {
  if (tab === 'all') return ALL_VISUAL_THEME_SECTIONS;
  if (tab === 'duotone') return DUOTONE_VISUAL_THEME_SECTIONS;
  return tab === 'light' ? LIGHT_VISUAL_THEME_SECTIONS : DARK_VISUAL_THEME_SECTIONS;
}
