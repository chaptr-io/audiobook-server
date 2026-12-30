import { describe, expect, it } from 'bun:test';
import {
  normalizePreferences,
  resolveServerPreferencesForClient,
  toNetworkPreferencesPatch,
} from '../src/context/player/preferences';
import {
  DEFAULT_READER_SETTINGS,
  normalizeReaderSettings,
  type ReaderSettingsValue,
} from '../src/lib/reader-settings';
import type { PlayerPreferences } from '../src/types/api';

describe('reader-settings persistence & normalization', () => {
  it('returns null for null/undefined/non-object input', () => {
    expect(normalizeReaderSettings(null)).toBeNull();
    expect(normalizeReaderSettings(undefined)).toBeNull();
    expect(normalizeReaderSettings('invalid')).toBeNull();
  });

  it('clamps numeric bounds and falls back to defaults for invalid enums', () => {
    expect(
      normalizeReaderSettings({
        fontFamily: 'comic-sans',
        fontSize: 999,
        lineHeight: 0.5,
        marginSize: 'huge',
        flow: 'paginated',
        themeMode: 'sepia',
        autoSync: 'bidirectional',
      })
    ).toEqual({
      fontFamily: DEFAULT_READER_SETTINGS.fontFamily,
      fontSize: 200,
      lineHeight: 1.2,
      marginSize: DEFAULT_READER_SETTINGS.marginSize,
      flow: 'paginated',
      themeMode: 'sepia',
      autoSync: 'bidirectional',
    });
  });

  it('preserves readerSettings through normalizePreferences, toNetworkPreferencesPatch, and resolveServerPreferencesForClient', () => {
    const custom: ReaderSettingsValue = {
      fontFamily: 'sans',
      fontSize: 125,
      lineHeight: 1.8,
      marginSize: 'wide',
      flow: 'scrolled',
      themeMode: 'sepia',
      autoSync: 'forward',
    };

    const normalized = normalizePreferences({ readerSettings: custom });
    expect(normalized.readerSettings).toEqual(custom);

    const networkPatch = toNetworkPreferencesPatch({ readerSettings: custom }, false, 'local');
    expect(networkPatch.readerSettings).toEqual(custom);

    const resolved = resolveServerPreferencesForClient(
      {
        ...(normalized as unknown as PlayerPreferences),
        readerSettings: custom,
      },
      {
        sleepTimerKind: 'off',
        sleepTimerMinutes: null,
        theme: normalized.theme,
        themeStyle: normalized.themeStyle,
      },
      false,
      'local'
    );
    expect(resolved.readerSettings).toEqual(custom);
  });
});
