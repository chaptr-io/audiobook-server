import { describe, expect, test } from 'bun:test';
import {
  applyChromeStyleDefaults,
  buildThemeStyleCssVars,
  DEFAULT_CLASSIC_CHROME_STYLE,
  DEFAULT_GLASS_CHROME_STYLE,
  DEFAULT_THEME_STYLE,
  getMasterDefaultComponentBorder,
  getThemeStyleSummary,
  getThemeStyleSummaryParts,
  isDefaultThemeStyle,
  matchesChromeStyleDefaults,
  normalizeThemeStyle,
  normalizeThemeStyleOverride,
  pruneBorderOverrides,
  resolveComponentBorder,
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
      borderOverrides: {},
      shadows: 'dramatic',
      shadowStrength: 0,
      shadowTint: '#aabbcc',
      shadowOverrides: {},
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
      navMenuBorder: true,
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
      bottomGlassOpacity: 18,
      bottomGlassBlur: 16,
      bottomGlassBorder: 26,
      bottomGlassSheen: 100,
      bottomGlassSaturation: 180,
      bottomGlassFrost: 0,
      bottomGlassNoise: 0,
      bottomGlassBrightness: 100,
      bottomGlassContrast: 100,
      playerGlassOpacity: 18,
      playerGlassBlur: 16,
      playerGlassBorder: 26,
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

  test('derives preset strengths for partial borders and shadows overrides', () => {
    expect(normalizeThemeStyleOverride({ borders: 'default' })).toEqual({
      borders: 'default',
      borderStrength: 100,
    });
    expect(normalizeThemeStyleOverride({ shadows: 'dramatic' })).toEqual({
      shadows: 'dramatic',
      shadowStrength: 165,
    });
    expect(
      normalizeThemeStyle({
        shadows: 'dramatic',
        shadowOverrides: {
          cards: { shadows: 'dramatic', shadowStrength: 165 },
          modals: { shadows: 'none' },
        },
      }).shadowOverrides
    ).toEqual({
      modals: { shadows: 'none', shadowStrength: 0 },
    });
    expect(normalizeThemeStyleOverride({ borders: 'subtle', borderStrength: 70 })).toEqual({
      borders: 'subtle',
      borderStrength: 70,
    });
    expect(
      normalizeThemeStyleOverride({
        borderOverrides: { cards: 'none', inputs: 'invalid' as never, headers: 'subtle' },
      })
    ).toEqual({
      borderOverrides: { cards: 'none', headers: 'subtle' },
    });
    expect(normalizeThemeStyleOverride({ borderOverrides: null })).toEqual({
      borderOverrides: {},
    });
    expect(
      normalizeThemeStyle({
        borders: 'subtle',
        borderOverrides: { cards: 'subtle', headers: 'none', sidebar: 'subtle', modals: 'default' },
      }).borderOverrides
    ).toEqual({
      sidebar: 'subtle',
      modals: 'default',
    });
  });

  test('resolves and prunes per-component borders across all four master presets', () => {
    // none -> all none
    for (const key of [
      'cards',
      'panels',
      'inputs',
      'modals',
      'popovers',
      'headers',
      'sidebar',
    ] as const) {
      expect(getMasterDefaultComponentBorder('none', key)).toBe('none');
      expect(getMasterDefaultComponentBorder('default', key)).toBe('default');
    }
    // minimal -> inputs/modals/popovers default, others none
    expect(getMasterDefaultComponentBorder('minimal', 'inputs')).toBe('default');
    expect(getMasterDefaultComponentBorder('minimal', 'modals')).toBe('default');
    expect(getMasterDefaultComponentBorder('minimal', 'popovers')).toBe('default');
    expect(getMasterDefaultComponentBorder('minimal', 'cards')).toBe('none');
    expect(getMasterDefaultComponentBorder('minimal', 'panels')).toBe('none');
    expect(getMasterDefaultComponentBorder('minimal', 'headers')).toBe('none');
    expect(getMasterDefaultComponentBorder('minimal', 'sidebar')).toBe('none');
    // subtle -> headers/sidebar none, others subtle
    expect(getMasterDefaultComponentBorder('subtle', 'headers')).toBe('none');
    expect(getMasterDefaultComponentBorder('subtle', 'sidebar')).toBe('none');
    expect(getMasterDefaultComponentBorder('subtle', 'cards')).toBe('subtle');
    expect(getMasterDefaultComponentBorder('subtle', 'panels')).toBe('subtle');
    expect(getMasterDefaultComponentBorder('subtle', 'inputs')).toBe('subtle');
    expect(getMasterDefaultComponentBorder('subtle', 'modals')).toBe('subtle');
    expect(getMasterDefaultComponentBorder('subtle', 'popovers')).toBe('subtle');

    expect(
      resolveComponentBorder(
        { borders: 'subtle', borderStrength: 50, borderOverrides: { headers: 'subtle' } },
        'headers'
      )
    ).toBe('subtle');
    expect(
      resolveComponentBorder({ borders: 'subtle', borderStrength: 0, borderOverrides: {} }, 'cards')
    ).toBe('none');
    expect(
      pruneBorderOverrides(
        { cards: 'subtle', headers: 'none', sidebar: 'default' },
        { borders: 'subtle', borderStrength: 50 }
      )
    ).toEqual({ sidebar: 'default' });
    expect(
      isDefaultThemeStyle({
        ...DEFAULT_THEME_STYLE,
        borderOverrides: { headers: 'subtle' },
      })
    ).toBe(false);
  });

  test('buildThemeStyleCssVars emits subtle vars for default style and empty map for Standard', () => {
    expect(DEFAULT_THEME_STYLE.borders).toBe('subtle');
    expect(DEFAULT_THEME_STYLE.borderStrength).toBe(50);
    expect(DEFAULT_THEME_STYLE.borderOverrides).toEqual({});
    expect(DEFAULT_THEME_STYLE.shadows).toBe('subtle');
    expect(DEFAULT_THEME_STYLE.shadowStrength).toBe(45);
    expect(DEFAULT_THEME_STYLE.shadowOverrides).toEqual({});
    expect(isDefaultThemeStyle(DEFAULT_THEME_STYLE)).toBe(true);

    const subtleDarkVars = buildThemeStyleCssVars(DEFAULT_THEME_STYLE, 'dark', '#fbbf24');
    expect(subtleDarkVars['--theme-border-override']).toContain('50%');
    expect(subtleDarkVars['--theme-card-shadow']).toBeDefined();
    expect(subtleDarkVars['--theme-modal-shadow']).toBeDefined();

    const subtleLightVars = buildThemeStyleCssVars(DEFAULT_THEME_STYLE, 'light', '#2563eb');
    expect(subtleLightVars['--theme-border-override']).toContain('50%');
    expect(subtleLightVars['--theme-card-shadow']).toBeDefined();
    expect(subtleLightVars['--theme-modal-shadow']).toBeDefined();

    const standardStyle = {
      ...DEFAULT_THEME_STYLE,
      borders: 'default' as const,
      borderStrength: 100,
      shadows: 'default' as const,
      shadowStrength: 100,
      shadowOverrides: {},
    };
    expect(buildThemeStyleCssVars(standardStyle, 'dark', '#fbbf24')).toEqual({});
    expect(buildThemeStyleCssVars(standardStyle, 'light', '#2563eb')).toEqual({});
  });

  test('buildThemeStyleCssVars resolves all 6 shadow components independently', () => {
    const vars = buildThemeStyleCssVars(
      {
        ...DEFAULT_THEME_STYLE,
        shadows: 'none',
        shadowStrength: 0,
        shadowOverrides: {
          cards: { shadows: 'dramatic', shadowStrength: 165, shadowTint: 'accent' },
          covers: { shadows: 'subtle', shadowStrength: 45 },
          modals: { shadows: 'dramatic', shadowStrength: 165, shadowTint: '#ff0088' },
          popovers: { shadows: 'subtle', shadowStrength: 45, shadowTint: '#22d3ee' },
          sheets: { shadows: 'default', shadowStrength: 100 },
          toolbars: { shadows: 'none', shadowStrength: 0 },
        },
      },
      'dark',
      '#10b981'
    );
    expect(vars['--theme-card-shadow']).toContain('rgba(16, 185, 129,');
    expect(vars['--theme-card-shadow-hover']).toContain('rgba(16, 185, 129,');
    expect(vars['--theme-cover-shadow']).toContain('rgba(0, 0, 0,');
    expect(vars['--theme-modal-shadow']).toContain('rgba(255, 0, 136,');
    expect(vars['--theme-popover-shadow']).toContain('rgba(34, 211, 238,');
    expect(vars['--theme-sheet-shadow']).toBeUndefined();
    expect(vars['--theme-toolbar-shadow']).toBe('none');

    const coverOnlyVars = buildThemeStyleCssVars(
      {
        ...DEFAULT_THEME_STYLE,
        shadows: 'none',
        shadowStrength: 0,
        shadowOverrides: {
          covers: { shadows: 'dramatic', shadowStrength: 165, shadowTint: '#aa55ff' },
        },
      },
      'dark',
      '#10b981'
    );
    expect(coverOnlyVars['--theme-cover-shadow']).toContain('rgba(170, 85, 255,');
    expect(coverOnlyVars['--theme-card-shadow']).toBe('none');
    expect(coverOnlyVars['--theme-modal-shadow']).toBe('none');
    expect(coverOnlyVars['--theme-popover-shadow']).toBe('none');
    expect(coverOnlyVars['--theme-sheet-shadow']).toBe('none');
    expect(coverOnlyVars['--theme-toolbar-shadow']).toBe('none');
  });

  test('buildThemeStyleCssVars disables rims for minimal/none borders and shadows for none', () => {
    const vars = buildThemeStyleCssVars(
      {
        ...DEFAULT_THEME_STYLE,
        borders: 'minimal',
        shadows: 'none',
        shadowStrength: 0,
        shadowOverrides: {},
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

    // Overriding cards border back to subtle restores rim even when master is minimal
    const cardRimVars = buildThemeStyleCssVars(
      {
        ...DEFAULT_THEME_STYLE,
        borders: 'minimal',
        borderStrength: 100,
        borderOverrides: { cards: 'subtle' },
      },
      'dark',
      '#fbbf24'
    );
    expect(cardRimVars['--theme-card-rim']).toContain('inset 0 0 0 1px rgba(255, 255, 255,');
    expect(cardRimVars['--theme-card-rim-hover']).toContain('inset 0 0 0 1px rgba(255, 255, 255,');
    expect(cardRimVars['--theme-card-rim']).toContain('0.04');

    // Overriding cards border to default on subtle master leaves rim vars unset (full theme rim)
    const standardCardVars = buildThemeStyleCssVars(
      {
        ...DEFAULT_THEME_STYLE,
        borders: 'subtle',
        borderStrength: 50,
        borderOverrides: { cards: 'default' },
      },
      'dark',
      '#fbbf24'
    );
    expect(standardCardVars['--theme-card-rim']).toBeUndefined();
    expect(standardCardVars['--theme-card-rim-hover']).toBeUndefined();
  });

  test('buildThemeStyleCssVars supports accent-tinted and custom-hex shadows plus border strength', () => {
    const accentVars = buildThemeStyleCssVars(
      {
        ...DEFAULT_THEME_STYLE,
        borderStrength: 60,
        shadows: 'dramatic',
        shadowStrength: 165,
        shadowTint: 'accent',
        shadowOverrides: {},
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
        shadowOverrides: {},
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
    expect(
      getThemeStyleSummaryParts({
        ...DEFAULT_THEME_STYLE,
        borders: 'default',
        borderStrength: 100,
        shadows: 'default',
        shadowStrength: 100,
      })
    ).toEqual(['Standard borders', 'Standard shadows']);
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
    expect(
      getThemeStyleSummaryParts({
        ...DEFAULT_THEME_STYLE,
        shadowOverrides: {
          cards: { shadows: 'dramatic', shadowStrength: 165 },
          modals: { shadowTint: 'accent' },
        },
      })
    ).toEqual(['Custom shadows (2)']);
    expect(
      getThemeStyleSummaryParts({
        ...DEFAULT_THEME_STYLE,
        borderOverrides: {
          headers: 'subtle',
          cards: 'none',
        },
      })
    ).toEqual(['Custom borders (2)']);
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
        classicTopHeaderBackdrop: 'hidden',
        classicStickyHeaderBackdrop: 'hidden',
        classicPlayerBackdrop: 'solid',
        classicBottomBackdrop: 'hidden',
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
      classicBottomBackdrop: 'hidden',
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
    expect(mixed.classicBottomBackdrop).toBe('hidden');

    expect(normalizeThemeStyleOverride({ playerChromeStyle: 'neon' })).toBeUndefined();
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, classicBottomBackdrop: 'solid' })).toBe(
      false
    );
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, classicBottomBackdrop: 'hidden' })).toBe(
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
  });

  test('applies and matches built-in Glass and Classic Chrome Style defaults while preserving non-chrome settings', () => {
    const customized = {
      ...DEFAULT_THEME_STYLE,
      borders: 'minimal' as const,
      shadows: 'dramatic' as const,
      radius: 'rounded' as const,
      chameleonMode: 'accent' as const,
      circadianEnabled: true,
      headerChromeStyle: 'classic' as const,
      playerChromeStyle: 'glass' as const,
      bottomChromeStyle: 'classic' as const,
      classicTopHeaderBackdrop: 'hidden' as const,
      classicPlayerBackdrop: 'solid' as const,
      headerGlassOpacity: 44,
      playerGlassBlur: 32,
      bottomGlassNoise: 25,
      floatingMobileChrome: true,
      floatingMobileChromeShape: 'squircle' as const,
    };

    expect(matchesChromeStyleDefaults(customized, 'glass')).toBe(false);
    expect(matchesChromeStyleDefaults(customized, 'classic')).toBe(false);

    const glassApplied = applyChromeStyleDefaults(customized, 'glass');
    expect(glassApplied.chromeStyle).toBe('glass');
    expect(glassApplied.headerChromeStyle).toBe('glass');
    expect(glassApplied.playerChromeStyle).toBe('glass');
    expect(glassApplied.bottomChromeStyle).toBe('glass');
    expect(glassApplied.headerGlassOpacity).toBe(DEFAULT_GLASS_CHROME_STYLE.headerGlassOpacity);
    expect(glassApplied.playerGlassBlur).toBe(DEFAULT_GLASS_CHROME_STYLE.playerGlassBlur);
    expect(glassApplied.bottomGlassNoise).toBe(DEFAULT_GLASS_CHROME_STYLE.bottomGlassNoise);
    expect(glassApplied.floatingMobileChrome).toBe(false);
    expect(glassApplied.pageAmbientBackdrop).toBe(true);
    expect(glassApplied.borders).toBe('minimal');
    expect(glassApplied.shadows).toBe('dramatic');
    expect(glassApplied.radius).toBe('rounded');
    expect(glassApplied.chameleonMode).toBe('accent');
    expect(glassApplied.circadianEnabled).toBe(true);
    expect(matchesChromeStyleDefaults(glassApplied, 'glass')).toBe(true);
    expect(matchesChromeStyleDefaults(glassApplied, 'classic')).toBe(false);

    const classicApplied = applyChromeStyleDefaults(customized, 'classic');
    expect(classicApplied.chromeStyle).toBe('classic');
    expect(classicApplied.headerChromeStyle).toBe('classic');
    expect(classicApplied.playerChromeStyle).toBe('classic');
    expect(classicApplied.bottomChromeStyle).toBe('classic');
    expect(classicApplied.classicTopHeaderBackdrop).toBe(
      DEFAULT_CLASSIC_CHROME_STYLE.classicTopHeaderBackdrop
    );
    expect(classicApplied.classicPlayerBackdrop).toBe(
      DEFAULT_CLASSIC_CHROME_STYLE.classicPlayerBackdrop
    );
    expect(classicApplied.floatingMobileChrome).toBe(false);
    expect(classicApplied.pageAmbientBackdrop).toBe(false);
    expect(classicApplied.borders).toBe('minimal');
    expect(classicApplied.shadows).toBe('dramatic');
    expect(classicApplied.radius).toBe('rounded');
    expect(classicApplied.chameleonMode).toBe('accent');
    expect(classicApplied.circadianEnabled).toBe(true);
    expect(matchesChromeStyleDefaults(classicApplied, 'classic')).toBe(true);
    expect(matchesChromeStyleDefaults(classicApplied, 'classic-solid')).toBe(false);
    expect(matchesChromeStyleDefaults(classicApplied, 'glass')).toBe(false);

    const classicSolidApplied = applyChromeStyleDefaults(customized, 'classic-solid');
    expect(classicSolidApplied.chromeStyle).toBe('classic');
    expect(classicSolidApplied.headerChromeStyle).toBe('classic');
    expect(classicSolidApplied.playerChromeStyle).toBe('classic');
    expect(classicSolidApplied.bottomChromeStyle).toBe('classic');
    expect(classicSolidApplied.classicTopHeaderBackdrop).toBe('solid');
    expect(classicSolidApplied.classicStickyHeaderBackdrop).toBe('solid');
    expect(classicSolidApplied.classicPlayerBackdrop).toBe('solid');
    expect(classicSolidApplied.classicBottomBackdrop).toBe('solid');
    expect(classicSolidApplied.floatingMobileChrome).toBe(false);
    expect(classicSolidApplied.pageAmbientBackdrop).toBe(false);
    expect(classicSolidApplied.borders).toBe('minimal');
    expect(classicSolidApplied.shadows).toBe('dramatic');
    expect(classicSolidApplied.radius).toBe('rounded');
    expect(classicSolidApplied.chameleonMode).toBe('accent');
    expect(classicSolidApplied.circadianEnabled).toBe(true);
    expect(matchesChromeStyleDefaults(classicSolidApplied, 'classic-solid')).toBe(true);
    expect(matchesChromeStyleDefaults(classicSolidApplied, 'classic-hidden')).toBe(false);
    expect(matchesChromeStyleDefaults(classicSolidApplied, 'classic')).toBe(false);
    expect(matchesChromeStyleDefaults(classicSolidApplied, 'glass')).toBe(false);

    const classicHiddenApplied = applyChromeStyleDefaults(customized, 'classic-hidden');
    expect(classicHiddenApplied.chromeStyle).toBe('classic');
    expect(classicHiddenApplied.headerChromeStyle).toBe('classic');
    expect(classicHiddenApplied.playerChromeStyle).toBe('classic');
    expect(classicHiddenApplied.bottomChromeStyle).toBe('classic');
    expect(classicHiddenApplied.classicTopHeaderBackdrop).toBe('hidden');
    expect(classicHiddenApplied.classicStickyHeaderBackdrop).toBe('hidden');
    expect(classicHiddenApplied.classicPlayerBackdrop).toBe('translucent');
    expect(classicHiddenApplied.classicBottomBackdrop).toBe('hidden');
    expect(classicHiddenApplied.floatingMobileChrome).toBe(false);
    expect(classicHiddenApplied.pageAmbientBackdrop).toBe(true);
    expect(classicHiddenApplied.borders).toBe('minimal');
    expect(classicHiddenApplied.shadows).toBe('dramatic');
    expect(classicHiddenApplied.radius).toBe('rounded');
    expect(classicHiddenApplied.chameleonMode).toBe('accent');
    expect(classicHiddenApplied.circadianEnabled).toBe(true);
    expect(matchesChromeStyleDefaults(classicHiddenApplied, 'classic-hidden')).toBe(true);
    expect(matchesChromeStyleDefaults(classicHiddenApplied, 'classic-solid')).toBe(false);
    expect(matchesChromeStyleDefaults(classicHiddenApplied, 'classic')).toBe(false);
    expect(matchesChromeStyleDefaults(classicHiddenApplied, 'glass')).toBe(false);
  });
});
