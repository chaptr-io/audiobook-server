import { describe, expect, test } from 'bun:test';
import {
  readStoredThemesPanelState,
  THEMES_PANEL_STATE_STORAGE_KEY,
  writeStoredThemesPanelState,
} from '../src/lib/themes-panel-state';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('themes panel collapse state persistence', () => {
  test('returns defaults when storage is unavailable, empty, or malformed', () => {
    const defaults = { surfaceOpen: false, themePickerOpen: true };

    expect(readStoredThemesPanelState(defaults, null)).toEqual(defaults);
    expect(readStoredThemesPanelState(defaults, createMemoryStorage())).toEqual(defaults);
    expect(
      readStoredThemesPanelState(
        defaults,
        createMemoryStorage({ [THEMES_PANEL_STATE_STORAGE_KEY]: 'not-valid-json' })
      )
    ).toEqual(defaults);
    expect(
      readStoredThemesPanelState(
        defaults,
        createMemoryStorage({ [THEMES_PANEL_STATE_STORAGE_KEY]: 'null' })
      )
    ).toEqual(defaults);
  });

  test('round-trips both panel collapse states', () => {
    const storage = createMemoryStorage();
    const defaults = { surfaceOpen: true, themePickerOpen: true };

    writeStoredThemesPanelState({ surfaceOpen: false, themePickerOpen: false }, storage);
    expect(readStoredThemesPanelState(defaults, storage)).toEqual({
      surfaceOpen: false,
      themePickerOpen: false,
    });

    writeStoredThemesPanelState({ surfaceOpen: true, themePickerOpen: false }, storage);
    expect(readStoredThemesPanelState(defaults, storage)).toEqual({
      surfaceOpen: true,
      themePickerOpen: false,
    });
  });

  test('falls back per-field when stored payload is partial or has invalid types', () => {
    const defaults = { surfaceOpen: true, themePickerOpen: true };

    expect(
      readStoredThemesPanelState(
        defaults,
        createMemoryStorage({
          [THEMES_PANEL_STATE_STORAGE_KEY]: JSON.stringify({ surfaceOpen: false }),
        })
      )
    ).toEqual({ surfaceOpen: false, themePickerOpen: true });

    expect(
      readStoredThemesPanelState(
        defaults,
        createMemoryStorage({
          [THEMES_PANEL_STATE_STORAGE_KEY]: JSON.stringify({
            surfaceOpen: 'yes',
            themePickerOpen: false,
          }),
        })
      )
    ).toEqual({ surfaceOpen: true, themePickerOpen: false });
  });

  test('ignores storage read/write errors gracefully', () => {
    const defaults = { surfaceOpen: false, themePickerOpen: true };
    const throwingStorage = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('quota exceeded');
      },
    };

    expect(readStoredThemesPanelState(defaults, throwingStorage)).toEqual(defaults);
    expect(() =>
      writeStoredThemesPanelState({ surfaceOpen: true, themePickerOpen: false }, throwingStorage)
    ).not.toThrow();
  });
});
