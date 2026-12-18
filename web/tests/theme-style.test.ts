import { describe, expect, test } from 'bun:test';
import {
  buildThemeStyleCssVars,
  DEFAULT_THEME_STYLE,
  getThemeStyleSummary,
  getThemeStyleSummaryParts,
  isDefaultThemeStyle,
  normalizeThemeStyle,
  normalizeThemeStyleOverride,
  resolveEffectiveThemeStyle,
} from '../src/lib/theme-style';
import { normalizeCustomVisualTheme } from '../src/lib/themes';

describe('theme surface & elevation style helpers', () => {
  test('normalizes valid and invalid theme style payloads with clamping', () => {
    expect(normalizeThemeStyle(null)).toEqual(DEFAULT_THEME_STYLE);
    expect(normalizeThemeStyle('not-json')).toEqual(DEFAULT_THEME_STYLE);

    const normalized = normalizeThemeStyle({
      borders: 'minimal',
      borderStrength: 220,
      shadows: 'dramatic',
      shadowStrength: -15,
      shadowTint: '#AABBCC',
      radius: 'rounded',
      ambientGlow: 180,
      surfaceEffect: 'blueprint-grid',
      surfaceEffectStrength: 200,
      chameleonMode: 'accent',
      circadianEnabled: true,
      circadianDayTheme: 'eink-paper',
      circadianNightTheme: 'oled-pitch',
      circadianDayStartHour: 6,
      circadianNightStartHour: 25,
    });
    expect(normalized).toEqual({
      borders: 'minimal',
      borderStrength: 150,
      shadows: 'dramatic',
      shadowStrength: 0,
      shadowTint: '#aabbcc',
      radius: 'rounded',
      ambientGlow: 150,
      pageAmbientBackdrop: true,
      pageAmbientIntensity: 100,
      pageAmbientSize: 100,
      pageAmbientPosition: 0,
      chromeStyle: 'glass',
      headerChromeStyle: 'glass',
      playerChromeStyle: 'glass',
      bottomChromeStyle: 'glass',
      classicTopHeaderBackdrop: 'translucent',
      classicTopHeaderBorder: true,
      classicStickyHeaderBackdrop: 'translucent',
      classicStickyHeaderBorder: true,
      classicStickyHeaderShadow: true,
      classicPlayerBackdrop: 'translucent',
      playerShadow: true,
      classicBottomBackdrop: 'translucent',
      classicDesktopNavBackdrop: 'hidden',
      classicDesktopNavBorder: true,
      classicDesktopNavShadow: false,
      headerGlassOpacity: 18,
      headerGlassBlur: 16,
      headerGlassBorder: 26,
      headerGlassSheen: 100,
      headerGlassSaturation: 180,
      headerGlassFrost: 0,
      headerGlassNoise: 0,
      headerGlassBrightness: 100,
      headerGlassContrast: 100,
      headerGlassPill: true,
      bottomGlassOpacity: 52,
      bottomGlassBlur: 22,
      bottomGlassBorder: 32,
      bottomGlassSheen: 100,
      bottomGlassSaturation: 180,
      bottomGlassFrost: 0,
      bottomGlassNoise: 0,
      bottomGlassBrightness: 100,
      bottomGlassContrast: 100,
      playerGlassOpacity: 52,
      playerGlassBlur: 22,
      playerGlassBorder: 32,
      playerGlassSheen: 100,
      playerGlassSaturation: 180,
      playerGlassFrost: 0,
      playerGlassNoise: 0,
      playerGlassBrightness: 100,
      playerGlassContrast: 100,
      floatingMobileChrome: false,
      floatingMobileChromeShape: 'pill',
      floatingMobileChromeCompact: false,
      surfaceEffect: 'blueprint-grid',
      surfaceEffectStrength: 150,
      chameleonMode: 'accent',
      circadianEnabled: true,
      circadianDayTheme: 'eink-paper',
      circadianNightTheme: 'oled-pitch',
      circadianDayStartHour: 6,
      circadianNightStartHour: 23,
    });

    expect(normalizeThemeStyleOverride({ borders: 'invalid', shadowTint: 'bad' })).toBeUndefined();
  });

  test('resolves effective style by merging global style with per-custom-theme override', () => {
    const globalStyle = normalizeThemeStyle({
      borders: 'subtle',
      borderStrength: 50,
      shadows: 'dramatic',
      shadowStrength: 165,
      radius: 'sharp',
    });
    const merged = resolveEffectiveThemeStyle(globalStyle, {
      borders: 'none',
      borderStrength: 0,
      shadowTint: 'accent',
    });

    expect(merged.borders).toBe('none');
    expect(merged.borderStrength).toBe(0);
    expect(merged.shadows).toBe('dramatic');
    expect(merged.shadowStrength).toBe(165);
    expect(merged.shadowTint).toBe('accent');
    expect(merged.radius).toBe('sharp');
  });

  test('buildThemeStyleCssVars returns empty map for default style', () => {
    expect(isDefaultThemeStyle(DEFAULT_THEME_STYLE)).toBe(true);
    expect(buildThemeStyleCssVars(DEFAULT_THEME_STYLE, 'dark', '#fbbf24')).toEqual({});
    expect(buildThemeStyleCssVars(DEFAULT_THEME_STYLE, 'light', '#2563eb')).toEqual({});
  });

  test('buildThemeStyleCssVars disables rims for minimal/none borders and shadows for none', () => {
    const vars = buildThemeStyleCssVars(
      {
        ...DEFAULT_THEME_STYLE,
        borders: 'minimal',
        shadows: 'none',
        shadowStrength: 0,
        ambientGlow: 0,
      },
      'dark',
      '#fbbf24'
    );

    expect(vars['--theme-card-rim']).toBe('none');
    expect(vars['--theme-card-rim-hover']).toBe('none');
    expect(vars['--theme-card-shadow']).toBe('none');
    expect(vars['--theme-modal-shadow']).toBe('none');
    expect(vars['--theme-popover-shadow']).toBe('none');
    expect(vars['--ambient-orb-opacity']).toBe('0');
  });

  test('buildThemeStyleCssVars supports accent-tinted and custom-hex shadows plus border strength', () => {
    const accentVars = buildThemeStyleCssVars(
      {
        ...DEFAULT_THEME_STYLE,
        borderStrength: 60,
        shadows: 'dramatic',
        shadowStrength: 165,
        shadowTint: 'accent',
      },
      'dark',
      '#22d3ee'
    );

    expect(accentVars['--theme-border-override']).toContain('60%');
    expect(accentVars['--theme-card-shadow']).toContain('rgba(34, 211, 238,');
    expect(accentVars['--theme-modal-shadow']).toContain('rgba(34, 211, 238,');

    const boostedVars = buildThemeStyleCssVars(
      {
        ...DEFAULT_THEME_STYLE,
        borderStrength: 135,
        shadowTint: '#ff0088',
      },
      'light',
      '#2563eb'
    );
    expect(boostedVars['--theme-border-override']).toContain('var(--color-stone-500)');
    expect(boostedVars['--theme-card-shadow']).toContain('rgba(255, 0, 136,');
  });

  test('normalizeCustomVisualTheme preserves optional per-theme style overrides', () => {
    const normalized = normalizeCustomVisualTheme({
      mode: 'dark',
      bg: '#101218',
      surface: '#1b1f2a',
      border: '#2d3345',
      text: '#f3f6ff',
      muted: '#94a0bd',
      accent: '#22d3ee',
      style: {
        borders: 'none',
        borderStrength: 0,
        shadowTint: 'accent',
      },
    });

    expect(normalized?.style).toEqual({
      borders: 'none',
      borderStrength: 0,
      shadowTint: 'accent',
    });
  });

  test('getThemeStyleSummary and getThemeStyleSummaryParts format readable badge labels', () => {
    expect(getThemeStyleSummaryParts(DEFAULT_THEME_STYLE)).toEqual([]);
    expect(getThemeStyleSummary(DEFAULT_THEME_STYLE)).toBe('Default');
    const customStyle = {
      ...DEFAULT_THEME_STYLE,
      borders: 'none' as const,
      borderStrength: 0,
      shadows: 'dramatic' as const,
      shadowStrength: 165,
      shadowTint: 'accent' as const,
      radius: 'sharp' as const,
    };
    expect(getThemeStyleSummaryParts(customStyle)).toEqual([
      'No borders',
      'Dramatic shadows',
      'Accent glow',
      'Sharp corners',
    ]);
    expect(getThemeStyleSummary(customStyle)).toBe(
      'No borders · Dramatic shadows · Accent glow · Sharp corners'
    );
  });

  test('normalizes and summarizes chromeStyle presets', () => {
    expect(normalizeThemeStyle({ chromeStyle: 'classic' }).chromeStyle).toBe('classic');
    expect(normalizeThemeStyle({ chromeStyle: 'glass' }).chromeStyle).toBe('glass');
    expect(normalizeThemeStyleOverride({ chromeStyle: 'invalid' })).toBeUndefined();
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, chromeStyle: 'classic' })).toBe(false);
    expect(
      getThemeStyleSummaryParts({
        ...DEFAULT_THEME_STYLE,
        chromeStyle: 'classic',
        headerGlassOpacity: 40,
      })
    ).toEqual(['Classic chrome']);
    expect(
      getThemeStyleSummaryParts({
        ...DEFAULT_THEME_STYLE,
        chromeStyle: 'glass',
        classicHeaderTransparent: true,
        classicPlayerTransparent: true,
        classicBottomTransparent: true,
        headerGlassOpacity: 40,
      })
    ).toEqual(['Custom glass']);
  });

  test('normalizes per-section chrome styles and falls back from legacy chromeStyle', () => {
    expect(DEFAULT_THEME_STYLE.headerChromeStyle).toBe('glass');
    expect(DEFAULT_THEME_STYLE.playerChromeStyle).toBe('glass');
    expect(DEFAULT_THEME_STYLE.bottomChromeStyle).toBe('glass');

    const legacyClassic = normalizeThemeStyle({ chromeStyle: 'classic' });
    expect(legacyClassic.headerChromeStyle).toBe('classic');
    expect(legacyClassic.playerChromeStyle).toBe('classic');
    expect(legacyClassic.bottomChromeStyle).toBe('classic');

    const mixed = normalizeThemeStyle({
      headerChromeStyle: 'classic',
      classicTopHeaderBackdrop: 'hidden',
      classicTopHeaderBorder: false,
      classicStickyHeaderBackdrop: 'solid',
      classicStickyHeaderBorder: false,
      classicStickyHeaderShadow: false,
      playerChromeStyle: 'solid',
      playerShadow: false,
      bottomChromeStyle: 'classic',
      classicDesktopNavBackdrop: 'solid',
      classicDesktopNavBorder: false,
      classicDesktopNavShadow: true,
    });
    expect(mixed.headerChromeStyle).toBe('classic');
    expect(mixed.classicTopHeaderBackdrop).toBe('hidden');
    expect(mixed.classicTopHeaderBorder).toBe(false);
    expect(mixed.classicStickyHeaderBackdrop).toBe('solid');
    expect(mixed.classicStickyHeaderBorder).toBe(false);
    expect(mixed.classicStickyHeaderShadow).toBe(false);
    expect(mixed.playerChromeStyle).toBe('classic');
    expect(mixed.classicPlayerBackdrop).toBe('solid');
    expect(mixed.playerShadow).toBe(false);
    expect(mixed.bottomChromeStyle).toBe('classic');
    expect(mixed.classicDesktopNavBackdrop).toBe('solid');
    expect(mixed.classicDesktopNavBorder).toBe(false);
    expect(mixed.classicDesktopNavShadow).toBe(true);

    expect(normalizeThemeStyleOverride({ playerChromeStyle: 'neon' })).toBeUndefined();
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, classicBottomBackdrop: 'solid' })).toBe(
      false
    );
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, classicTopHeaderBorder: false })).toBe(
      false
    );
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, classicStickyHeaderBorder: false })).toBe(
      false
    );
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, classicStickyHeaderShadow: false })).toBe(
      false
    );
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, playerShadow: false })).toBe(false);
    expect(
      isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, classicDesktopNavBackdrop: 'solid' })
    ).toBe(false);
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, classicDesktopNavBorder: false })).toBe(
      false
    );
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, classicDesktopNavShadow: true })).toBe(
      false
    );
  });
});
