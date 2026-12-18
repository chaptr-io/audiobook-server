import { describe, expect, it } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ChromeStyleControls,
  getChromeStyleSummary,
} from '../src/components/settings/ChromeStyleControls';
import {
  SETTINGS_PANEL_STATE_STORAGE_KEY,
  saveSettingsPanelOpen,
} from '../src/components/settings/SettingsPanel';
import {
  buildThemeStyleCssVars,
  DEFAULT_THEME_STYLE,
  getThemeStyleSummaryParts,
  isDefaultThemeStyle,
  normalizeThemeStyle,
  normalizeThemeStyleOverride,
} from '../src/lib/theme-style';
import { applyVisualTheme, DEFAULT_VISUAL_THEME } from '../src/lib/themes';

describe('floating mobile chrome & bottom glass theme style', () => {
  it('defaults to disabled with pill shape and default bottom glass slider values', () => {
    expect(DEFAULT_THEME_STYLE.floatingMobileChrome).toBe(false);
    expect(DEFAULT_THEME_STYLE.floatingMobileChromeShape).toBe('pill');
    expect(DEFAULT_THEME_STYLE.floatingMobileChromeCompact).toBe(false);
    expect(DEFAULT_THEME_STYLE.bottomGlassOpacity).toBe(18);
    expect(DEFAULT_THEME_STYLE.bottomGlassBlur).toBe(16);
    expect(DEFAULT_THEME_STYLE.bottomGlassBorder).toBe(26);
    expect(DEFAULT_THEME_STYLE.bottomGlassSheen).toBe(100);
    expect(DEFAULT_THEME_STYLE.bottomGlassSaturation).toBe(180);
    expect(DEFAULT_THEME_STYLE.playerGlassOpacity).toBe(18);
    expect(DEFAULT_THEME_STYLE.playerGlassBlur).toBe(16);
    expect(DEFAULT_THEME_STYLE.playerGlassBorder).toBe(26);
    expect(DEFAULT_THEME_STYLE.playerGlassSheen).toBe(100);
    expect(DEFAULT_THEME_STYLE.playerGlassSaturation).toBe(180);
    expect(isDefaultThemeStyle(DEFAULT_THEME_STYLE)).toBe(true);
  });

  it('normalizes floatingMobileChrome, shape, and menu/player glass sliders with clamping and legacy seeding', () => {
    expect(
      normalizeThemeStyleOverride({
        floatingMobileChrome: true,
        floatingMobileChromeShape: 'squircle',
        floatingMobileChromeCompact: true,
        bottomGlassOpacity: -10,
        bottomGlassBlur: 99,
        bottomGlassBorder: 120,
        bottomGlassSheen: 200,
        bottomGlassSaturation: 50,
      })
    ).toEqual({
      floatingMobileChrome: true,
      floatingMobileChromeShape: 'squircle',
      floatingMobileChromeCompact: true,
      bottomGlassOpacity: 0,
      bottomGlassBlur: 56,
      bottomGlassBorder: 100,
      bottomGlassSheen: 150,
      bottomGlassSaturation: 50,
      playerGlassOpacity: 0,
      playerGlassBlur: 56,
      playerGlassBorder: 100,
      playerGlassSheen: 150,
      playerGlassSaturation: 50,
    });

    expect(
      normalizeThemeStyleOverride({
        bottomGlassOpacity: 10,
        bottomGlassBlur: 14,
        playerGlassOpacity: 80,
        playerGlassBlur: 28,
        playerGlassBorder: -5,
        playerGlassSheen: 180,
        playerGlassSaturation: 300,
      })
    ).toEqual({
      bottomGlassOpacity: 10,
      bottomGlassBlur: 14,
      playerGlassOpacity: 80,
      playerGlassBlur: 28,
      playerGlassBorder: 0,
      playerGlassSheen: 150,
      playerGlassSaturation: 240,
    });

    expect(
      normalizeThemeStyleOverride({
        floatingMobileChrome: 'yes',
        floatingMobileChromeShape: 'hexagon',
      })
    ).toBeUndefined();

    // Legacy 'lens' and 'orb' shapes fall back to the default 'pill' shape
    const normalizedLens = normalizeThemeStyle({
      floatingMobileChrome: true,
      floatingMobileChromeShape: 'lens',
    });
    expect(normalizedLens.floatingMobileChrome).toBe(true);
    expect(normalizedLens.floatingMobileChromeShape).toBe('pill');

    const normalizedOrb = normalizeThemeStyle({
      floatingMobileChrome: true,
      floatingMobileChromeShape: 'orb',
    });
    expect(normalizedOrb.floatingMobileChrome).toBe(true);
    expect(normalizedOrb.floatingMobileChromeShape).toBe('pill');

    const normalized = normalizeThemeStyle({
      floatingMobileChrome: true,
      floatingMobileChromeShape: 'squircle',
    });
    expect(normalized.floatingMobileChrome).toBe(true);
    expect(normalized.floatingMobileChromeShape).toBe('squircle');
    expect(isDefaultThemeStyle(normalized)).toBe(false);
  });

  it('emits --bottom-glass-* and --player-glass-* CSS vars only when sliders differ from default', () => {
    const defaultVars = buildThemeStyleCssVars(DEFAULT_THEME_STYLE, 'dark', '#f59e0b');
    expect(defaultVars['--bottom-glass-opacity']).toBeUndefined();
    expect(defaultVars['--bottom-glass-blur']).toBeUndefined();
    expect(defaultVars['--player-glass-opacity']).toBeUndefined();
    expect(defaultVars['--player-glass-blur']).toBeUndefined();

    const customVars = buildThemeStyleCssVars(
      {
        ...DEFAULT_THEME_STYLE,
        bottomGlassOpacity: 0,
        bottomGlassBlur: 28,
        bottomGlassBorder: 40,
        bottomGlassSheen: 125,
        bottomGlassSaturation: 210,
        playerGlassOpacity: 70,
        playerGlassBlur: 12,
        playerGlassBorder: 18,
        playerGlassSheen: 60,
        playerGlassSaturation: 140,
      },
      'dark',
      '#f59e0b'
    );
    expect(customVars['--bottom-glass-opacity']).toBe('0%');
    expect(customVars['--bottom-glass-blur']).toBe('28px');
    expect(customVars['--bottom-glass-border']).toBe('40%');
    expect(customVars['--bottom-glass-sheen']).toBe('1.25');
    expect(customVars['--bottom-glass-saturation']).toBe('210%');
    expect(customVars['--player-glass-opacity']).toBe('70%');
    expect(customVars['--player-glass-blur']).toBe('12px');
    expect(customVars['--player-glass-border']).toBe('18%');
    expect(customVars['--player-glass-sheen']).toBe('0.6');
    expect(customVars['--player-glass-saturation']).toBe('140%');
  });

  it('includes floating bar summary when enabled in glass chrome mode', () => {
    expect(
      getThemeStyleSummaryParts({
        ...DEFAULT_THEME_STYLE,
        floatingMobileChrome: true,
        floatingMobileChromeShape: 'pill',
      })
    ).toContain('Floating bar (pill)');

    expect(
      getThemeStyleSummaryParts({
        ...DEFAULT_THEME_STYLE,
        floatingMobileChrome: true,
        floatingMobileChromeShape: 'squircle',
      })
    ).toContain('Floating bar (squircle)');

    expect(
      getChromeStyleSummary({
        ...DEFAULT_THEME_STYLE,
        floatingMobileChrome: true,
        floatingMobileChromeShape: 'squircle',
      })
    ).toBe('Glass · Floating (squircle)');

    expect(
      getThemeStyleSummaryParts({
        ...DEFAULT_THEME_STYLE,
        chromeStyle: 'classic',
        floatingMobileChrome: true,
        floatingMobileChromeShape: 'pill',
      })
    ).toEqual(['Classic chrome']);
  });

  it('renders separate remembered-state collapsible panels for header, player, and navigation menu with slider-only Reset buttons', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    };

    try {
      // Collapsed by default when no saved state exists
      const collapsedHtml = renderToStaticMarkup(
        createElement(ChromeStyleControls, {
          idPrefix: 'test-collapsed',
          value: DEFAULT_THEME_STYLE,
          onChange: () => {},
        })
      );
      expect(collapsedHtml).toContain('Header');
      expect(collapsedHtml).toContain('Player');
      expect(collapsedHtml).toContain('Navigation menu');
      expect(collapsedHtml.indexOf('Player')).toBeLessThan(
        collapsedHtml.indexOf('Navigation menu')
      );
      expect(collapsedHtml).toContain('aria-expanded="false"');
      expect(collapsedHtml).not.toContain('Fill opacity');

      // Open all three panels via remembered localStorage keys
      saveSettingsPanelOpen('test-off-header-controls', true);
      saveSettingsPanelOpen('test-off-bottom-menu', true);
      saveSettingsPanelOpen('test-off-player-glass', true);
      expect(store.has(SETTINGS_PANEL_STATE_STORAGE_KEY)).toBe(true);

      const offHtml = renderToStaticMarkup(
        createElement(ChromeStyleControls, {
          idPrefix: 'test-off',
          value: {
            ...DEFAULT_THEME_STYLE,
            headerGlassPill: false,
            floatingMobileChrome: true,
            floatingMobileChromeShape: 'squircle',
          },
          onChange: () => {},
        })
      );
      expect(offHtml).toContain('Header');
      expect(offHtml).toContain('Player');
      expect(offHtml).toContain('Navigation menu');
      expect(offHtml).toContain('Floating mobile bar');
      expect(offHtml).toContain('Floating mobile bar shape');
      expect(offHtml).toContain('Pill');
      expect(offHtml).toContain('Squircle');
      expect(offHtml).not.toContain('Lens');
      expect(offHtml).not.toContain('Orb');
      expect(offHtml).toContain('Icon-only nav');
      // Toggles alone should NOT trigger slider reset buttons
      expect(offHtml).not.toContain('Reset header glass sliders');
      expect(offHtml).not.toContain('Reset navigation menu glass sliders');
      expect(offHtml).not.toContain('Reset player glass sliders');

      saveSettingsPanelOpen('test-modified-header-controls', true);
      saveSettingsPanelOpen('test-modified-bottom-menu', true);
      saveSettingsPanelOpen('test-modified-player-glass', true);

      const modifiedHtml = renderToStaticMarkup(
        createElement(ChromeStyleControls, {
          idPrefix: 'test-modified',
          value: {
            ...DEFAULT_THEME_STYLE,
            headerGlassOpacity: 30,
            bottomGlassBlur: 12,
            playerGlassBorder: 60,
          },
          onChange: () => {},
        })
      );
      expect(modifiedHtml).toContain('Reset header glass sliders');
      expect(modifiedHtml).toContain('Reset navigation menu glass sliders');
      expect(modifiedHtml).toContain('Reset player glass sliders');
      expect(modifiedHtml).not.toContain('Floating mobile bar shape');
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  it('sets and clears data-floating-mobile-chrome on documentElement', () => {
    const dataset: Record<string, string | undefined> = {};
    const styleProps = new Map<string, string>();
    const classes = new Set<string>();
    const fakeDoc = {
      documentElement: {
        dataset,
        classList: {
          contains: (name: string) => classes.has(name),
          add: (name: string) => classes.add(name),
          remove: (name: string) => classes.delete(name),
          toggle: (name: string, force?: boolean) => {
            if (force === undefined) {
              if (classes.has(name)) {
                classes.delete(name);
                return false;
              }
              classes.add(name);
              return true;
            }
            if (force) classes.add(name);
            else classes.delete(name);
            return force;
          },
        },
        style: {
          setProperty: (k: string, v: string) => styleProps.set(k, v),
          removeProperty: (k: string) => styleProps.delete(k),
        },
      },
      defaultView: null,
      querySelector: () => null,
    } as unknown as Document;

    applyVisualTheme(DEFAULT_VISUAL_THEME, fakeDoc, null, null, {
      ...DEFAULT_THEME_STYLE,
      floatingMobileChrome: false,
    });
    expect(dataset.floatingMobileChrome).toBeUndefined();

    applyVisualTheme(DEFAULT_VISUAL_THEME, fakeDoc, null, null, {
      ...DEFAULT_THEME_STYLE,
      floatingMobileChrome: true,
      floatingMobileChromeShape: 'pill',
    });
    expect(dataset.floatingMobileChrome).toBe('pill');

    applyVisualTheme(DEFAULT_VISUAL_THEME, fakeDoc, null, null, {
      ...DEFAULT_THEME_STYLE,
      floatingMobileChrome: true,
      floatingMobileChromeShape: 'squircle',
      floatingMobileChromeCompact: true,
    });
    expect(dataset.floatingMobileChrome).toBe('squircle');
    expect(dataset.floatingMobileChromeCompact).toBe('on');

    applyVisualTheme(DEFAULT_VISUAL_THEME, fakeDoc, null, null, {
      ...DEFAULT_THEME_STYLE,
      chromeStyle: 'classic',
      bottomChromeStyle: 'classic',
      playerChromeStyle: 'classic',
      floatingMobileChrome: true,
      floatingMobileChromeShape: 'pill',
      floatingMobileChromeCompact: true,
    });
    expect(dataset.floatingMobileChrome).toBeUndefined();
    expect(dataset.floatingMobileChromeCompact).toBeUndefined();
    expect(dataset.playerGlassSplit).toBeUndefined();

    applyVisualTheme(DEFAULT_VISUAL_THEME, fakeDoc, null, null, {
      ...DEFAULT_THEME_STYLE,
      bottomGlassOpacity: 20,
      playerGlassOpacity: 70,
    });
    expect(dataset.playerGlassSplit).toBe('true');

    applyVisualTheme(DEFAULT_VISUAL_THEME, fakeDoc, null, null, {
      ...DEFAULT_THEME_STYLE,
      bottomGlassOpacity: 20,
      playerGlassOpacity: 20,
    });
    expect(dataset.playerGlassSplit).toBeUndefined();
  });
});
