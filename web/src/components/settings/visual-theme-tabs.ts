import {
  getVisualThemeDefinition,
  isCustomThemeId,
  type SavedCustomVisualTheme,
  VISUAL_THEMES,
  type VisualThemeDefinition,
  type VisualThemeId,
} from '../../lib/themes';

export type VisualThemeTab = 'dark' | 'light' | 'custom';

export const DARK_VISUAL_THEMES: readonly VisualThemeDefinition[] = VISUAL_THEMES.filter(
  (preset) => preset.mode === 'dark'
);

export const LIGHT_VISUAL_THEMES: readonly VisualThemeDefinition[] = VISUAL_THEMES.filter(
  (preset) => preset.mode === 'light'
);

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
