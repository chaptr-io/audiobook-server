export interface ThemesPanelState {
  surfaceOpen: boolean;
  themePickerOpen: boolean;
}

export const THEMES_PANEL_STATE_STORAGE_KEY = 'audiobook_themes_panel_state';

export function readStoredThemesPanelState(
  defaults: ThemesPanelState,
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): ThemesPanelState {
  if (!storage) return { ...defaults };
  try {
    const raw = storage.getItem(THEMES_PANEL_STATE_STORAGE_KEY);
    if (!raw) return { ...defaults };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...defaults };
    const record = parsed as Record<string, unknown>;
    return {
      surfaceOpen:
        typeof record.surfaceOpen === 'boolean' ? record.surfaceOpen : defaults.surfaceOpen,
      themePickerOpen:
        typeof record.themePickerOpen === 'boolean'
          ? record.themePickerOpen
          : defaults.themePickerOpen,
    };
  } catch {
    return { ...defaults };
  }
}

export function writeStoredThemesPanelState(
  state: ThemesPanelState,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  if (!storage) return;
  try {
    storage.setItem(
      THEMES_PANEL_STATE_STORAGE_KEY,
      JSON.stringify({
        surfaceOpen: Boolean(state.surfaceOpen),
        themePickerOpen: Boolean(state.themePickerOpen),
      })
    );
  } catch {
    // ignore storage errors
  }
}
