import {
  DEFAULT_THEME_STYLE,
  type SurfaceEffectPreset,
  type ThemeStyleSettings,
} from './theme-style';

export function getThemeStyleSummaryParts(style: ThemeStyleSettings): string[] {
  const parts: string[] = [];
  if (style.borders !== DEFAULT_THEME_STYLE.borders) {
    parts.push(
      style.borders === 'none'
        ? 'No borders'
        : style.borders === 'minimal'
          ? 'Minimal borders'
          : 'Standard borders'
    );
  } else if (style.borderStrength !== DEFAULT_THEME_STYLE.borderStrength) {
    parts.push(`Borders ${style.borderStrength}%`);
  }

  const borderOverrideCount = Object.keys(style.borderOverrides).length;
  if (borderOverrideCount > 0) {
    parts.push(`Custom borders (${borderOverrideCount})`);
  }

  if (style.shadows !== DEFAULT_THEME_STYLE.shadows) {
    parts.push(
      style.shadows === 'none'
        ? 'No shadows'
        : style.shadows === 'default'
          ? 'Standard shadows'
          : 'Dramatic shadows'
    );
  } else if (style.shadowStrength !== DEFAULT_THEME_STYLE.shadowStrength) {
    parts.push(`Shadows ${style.shadowStrength}%`);
  }

  if (style.shadowTint !== 'default' && style.shadows !== 'none' && style.shadowStrength > 0) {
    parts.push(style.shadowTint === 'accent' ? 'Accent glow' : 'Tinted shadow');
  }

  const shadowOverrideCount = Object.keys(style.shadowOverrides).length;
  if (shadowOverrideCount > 0) {
    parts.push(`Custom shadows (${shadowOverrideCount})`);
  }

  if (style.radius !== 'default') {
    parts.push(style.radius === 'sharp' ? 'Sharp corners' : 'Rounded corners');
  }

  if (style.ambientGlow !== 100) {
    parts.push(`Glow ${style.ambientGlow}%`);
  }
  if (!style.pageAmbientBackdrop) {
    parts.push('No page glow');
  } else {
    if (style.pageAmbientIntensity !== 100) {
      parts.push(`Page glow ${style.pageAmbientIntensity}%`);
    }
    if (style.pageAmbientSize !== 100) {
      parts.push(`Glow size ${style.pageAmbientSize}%`);
    }
    if (style.pageAmbientPosition !== 0) {
      parts.push(
        `Glow pos ${style.pageAmbientPosition > 0 ? `+${style.pageAmbientPosition}` : style.pageAmbientPosition}%`
      );
    }
  }
  if (style.chromeStyle === 'classic') {
    parts.push('Classic chrome');
  } else {
    if (
      style.headerGlassOpacity !== DEFAULT_THEME_STYLE.headerGlassOpacity ||
      style.headerGlassBlur !== DEFAULT_THEME_STYLE.headerGlassBlur ||
      style.headerGlassBorder !== DEFAULT_THEME_STYLE.headerGlassBorder ||
      style.headerGlassSheen !== DEFAULT_THEME_STYLE.headerGlassSheen ||
      style.headerGlassSaturation !== DEFAULT_THEME_STYLE.headerGlassSaturation ||
      style.headerGlassFrost !== DEFAULT_THEME_STYLE.headerGlassFrost ||
      style.headerGlassNoise !== DEFAULT_THEME_STYLE.headerGlassNoise ||
      style.headerGlassBrightness !== DEFAULT_THEME_STYLE.headerGlassBrightness ||
      style.headerGlassContrast !== DEFAULT_THEME_STYLE.headerGlassContrast ||
      style.headerGlassPill !== DEFAULT_THEME_STYLE.headerGlassPill ||
      style.bottomGlassOpacity !== DEFAULT_THEME_STYLE.bottomGlassOpacity ||
      style.bottomGlassBlur !== DEFAULT_THEME_STYLE.bottomGlassBlur ||
      style.bottomGlassBorder !== DEFAULT_THEME_STYLE.bottomGlassBorder ||
      style.bottomGlassSheen !== DEFAULT_THEME_STYLE.bottomGlassSheen ||
      style.bottomGlassSaturation !== DEFAULT_THEME_STYLE.bottomGlassSaturation ||
      style.bottomGlassFrost !== DEFAULT_THEME_STYLE.bottomGlassFrost ||
      style.bottomGlassNoise !== DEFAULT_THEME_STYLE.bottomGlassNoise ||
      style.bottomGlassBrightness !== DEFAULT_THEME_STYLE.bottomGlassBrightness ||
      style.bottomGlassContrast !== DEFAULT_THEME_STYLE.bottomGlassContrast ||
      style.playerGlassOpacity !== DEFAULT_THEME_STYLE.playerGlassOpacity ||
      style.playerGlassBlur !== DEFAULT_THEME_STYLE.playerGlassBlur ||
      style.playerGlassBorder !== DEFAULT_THEME_STYLE.playerGlassBorder ||
      style.playerGlassSheen !== DEFAULT_THEME_STYLE.playerGlassSheen ||
      style.playerGlassSaturation !== DEFAULT_THEME_STYLE.playerGlassSaturation ||
      style.playerGlassFrost !== DEFAULT_THEME_STYLE.playerGlassFrost ||
      style.playerGlassNoise !== DEFAULT_THEME_STYLE.playerGlassNoise ||
      style.playerGlassBrightness !== DEFAULT_THEME_STYLE.playerGlassBrightness ||
      style.playerGlassContrast !== DEFAULT_THEME_STYLE.playerGlassContrast
    ) {
      parts.push('Custom glass');
    }
    if (style.floatingMobileChrome) {
      parts.push(
        style.floatingMobileChromeShape === 'squircle'
          ? 'Floating bar (squircle)'
          : 'Floating bar (pill)'
      );
    }
  }

  if (style.surfaceEffect !== 'auto') {
    const effectLabels: Record<Exclude<SurfaceEffectPreset, 'auto'>, string> = {
      none: 'No effect',
      scanlines: 'Scanlines',
      'paper-grain': 'Paper grain',
      'neon-glow': 'Neon glow',
      'dot-matrix': 'Dot matrix',
      'blueprint-grid': 'Blueprint grid',
      'film-grain': 'Film grain',
    };
    parts.push(effectLabels[style.surfaceEffect]);
  }
  if (style.surfaceEffectStrength !== 100 && style.surfaceEffect !== 'none') {
    parts.push(`Effect ${style.surfaceEffectStrength}%`);
  }
  if (style.chameleonMode !== 'off') {
    parts.push(style.chameleonMode === 'full' ? 'Chameleon full' : 'Chameleon accent');
  }
  if (style.circadianEnabled) {
    parts.push('Circadian');
  }

  return parts;
}

export function getThemeStyleSummary(style: ThemeStyleSettings): string {
  const parts = getThemeStyleSummaryParts(style);
  return parts.length > 0 ? parts.join(' · ') : 'Default';
}
