export type BorderStylePreset = 'default' | 'subtle' | 'minimal' | 'none';
export type ShadowStylePreset = 'none' | 'subtle' | 'default' | 'dramatic';
export type RadiusStylePreset = 'sharp' | 'default' | 'rounded';
export type ShadowTintMode = 'default' | 'accent' | `#${string}`;
export type SurfaceEffectPreset =
  | 'auto'
  | 'none'
  | 'scanlines'
  | 'paper-grain'
  | 'neon-glow'
  | 'dot-matrix'
  | 'blueprint-grid'
  | 'film-grain';
export type ResolvedSurfaceEffect = Exclude<SurfaceEffectPreset, 'auto'>;
export type ChameleonMode = 'off' | 'accent' | 'full';
export type ChromeStylePreset = 'glass' | 'classic';

export interface ThemeStyleSettings {
  borders: BorderStylePreset;
  borderStrength: number;
  shadows: ShadowStylePreset;
  shadowStrength: number;
  shadowTint: ShadowTintMode;
  radius: RadiusStylePreset;
  ambientGlow: number;
  pageAmbientBackdrop: boolean;
  pageAmbientIntensity: number;
  pageAmbientSize: number;
  pageAmbientPosition: number;
  chromeStyle: ChromeStylePreset;
  headerGlassOpacity: number;
  headerGlassBlur: number;
  headerGlassBorder: number;
  headerGlassSheen: number;
  headerGlassSaturation: number;
  headerGlassPill: boolean;
  surfaceEffect: SurfaceEffectPreset;
  surfaceEffectStrength: number;
  chameleonMode: ChameleonMode;
  circadianEnabled: boolean;
  circadianDayTheme: string;
  circadianNightTheme: string;
  circadianDayStartHour: number;
  circadianNightStartHour: number;
}

export type ThemeStyleOverride = Partial<ThemeStyleSettings>;

export const THEME_STYLE_STORAGE_KEY = 'audiobook_visual_theme_style';

export const DEFAULT_THEME_STYLE: ThemeStyleSettings = {
  borders: 'default',
  borderStrength: 100,
  shadows: 'default',
  shadowStrength: 100,
  shadowTint: 'default',
  radius: 'default',
  ambientGlow: 100,
  pageAmbientBackdrop: true,
  pageAmbientIntensity: 100,
  pageAmbientSize: 100,
  pageAmbientPosition: 0,
  chromeStyle: 'glass',
  headerGlassOpacity: 18,
  headerGlassBlur: 16,
  headerGlassBorder: 26,
  headerGlassSheen: 100,
  headerGlassSaturation: 180,
  headerGlassPill: true,
  surfaceEffect: 'auto',
  surfaceEffectStrength: 100,
  chameleonMode: 'off',
  circadianEnabled: false,
  circadianDayTheme: 'matcha',
  circadianNightTheme: 'espresso',
  circadianDayStartHour: 7,
  circadianNightStartHour: 19,
};

export const BORDER_PRESET_STRENGTH: Record<BorderStylePreset, number> = {
  none: 0,
  minimal: 100,
  subtle: 50,
  default: 100,
};

export const SHADOW_PRESET_STRENGTH: Record<ShadowStylePreset, number> = {
  none: 0,
  subtle: 45,
  default: 100,
  dramatic: 165,
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidBorderPreset(value: unknown): value is BorderStylePreset {
  return value === 'default' || value === 'subtle' || value === 'minimal' || value === 'none';
}

export function isValidShadowPreset(value: unknown): value is ShadowStylePreset {
  return value === 'none' || value === 'subtle' || value === 'default' || value === 'dramatic';
}

export function isValidRadiusPreset(value: unknown): value is RadiusStylePreset {
  return value === 'sharp' || value === 'default' || value === 'rounded';
}

export function isValidSurfaceEffectPreset(value: unknown): value is SurfaceEffectPreset {
  return (
    value === 'auto' ||
    value === 'none' ||
    value === 'scanlines' ||
    value === 'paper-grain' ||
    value === 'neon-glow' ||
    value === 'dot-matrix' ||
    value === 'blueprint-grid' ||
    value === 'film-grain'
  );
}

export function isValidChameleonMode(value: unknown): value is ChameleonMode {
  return value === 'off' || value === 'accent' || value === 'full';
}

export function isValidChromeStylePreset(value: unknown): value is ChromeStylePreset {
  return value === 'glass' || value === 'classic';
}

export function normalizeShadowTint(value: unknown): ShadowTintMode | undefined {
  if (value === 'default' || value === 'accent') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (HEX_COLOR_RE.test(trimmed)) return trimmed as `#${string}`;
  }
  return undefined;
}

export function normalizeThemeStyleOverride(raw: unknown): ThemeStyleOverride | undefined {
  let parsed: unknown = raw;
  if (typeof parsed === 'string') {
    const trimmed = parsed.trim();
    if (!trimmed || trimmed === 'null') return undefined;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return undefined;
    }
  }
  if (!parsed || typeof parsed !== 'object') return undefined;
  const obj = parsed as Record<string, unknown>;
  const out: ThemeStyleOverride = {};

  if (isValidBorderPreset(obj.borders)) {
    out.borders = obj.borders;
  }
  if (typeof obj.borderStrength === 'number' && Number.isFinite(obj.borderStrength)) {
    out.borderStrength = Math.max(0, Math.min(150, Math.round(obj.borderStrength)));
  }
  if (isValidShadowPreset(obj.shadows)) {
    out.shadows = obj.shadows;
  }
  if (typeof obj.shadowStrength === 'number' && Number.isFinite(obj.shadowStrength)) {
    out.shadowStrength = Math.max(0, Math.min(200, Math.round(obj.shadowStrength)));
  }
  const shadowTint = normalizeShadowTint(obj.shadowTint);
  if (shadowTint !== undefined) {
    out.shadowTint = shadowTint;
  }
  if (isValidRadiusPreset(obj.radius)) {
    out.radius = obj.radius;
  }
  if (typeof obj.ambientGlow === 'number' && Number.isFinite(obj.ambientGlow)) {
    out.ambientGlow = Math.max(0, Math.min(150, Math.round(obj.ambientGlow)));
  }
  if (typeof obj.pageAmbientBackdrop === 'boolean') {
    out.pageAmbientBackdrop = obj.pageAmbientBackdrop;
  }
  if (typeof obj.pageAmbientIntensity === 'number' && Number.isFinite(obj.pageAmbientIntensity)) {
    out.pageAmbientIntensity = Math.max(0, Math.min(200, Math.round(obj.pageAmbientIntensity)));
  }
  if (typeof obj.pageAmbientSize === 'number' && Number.isFinite(obj.pageAmbientSize)) {
    out.pageAmbientSize = Math.max(50, Math.min(180, Math.round(obj.pageAmbientSize)));
  }
  if (typeof obj.pageAmbientPosition === 'number' && Number.isFinite(obj.pageAmbientPosition)) {
    out.pageAmbientPosition = Math.max(-100, Math.min(100, Math.round(obj.pageAmbientPosition)));
  }
  if (isValidChromeStylePreset(obj.chromeStyle)) {
    out.chromeStyle = obj.chromeStyle;
  }
  if (typeof obj.headerGlassOpacity === 'number' && Number.isFinite(obj.headerGlassOpacity)) {
    out.headerGlassOpacity = Math.max(0, Math.min(100, Math.round(obj.headerGlassOpacity)));
  }
  if (typeof obj.headerGlassBlur === 'number' && Number.isFinite(obj.headerGlassBlur)) {
    out.headerGlassBlur = Math.max(0, Math.min(32, Math.round(obj.headerGlassBlur)));
  }
  if (typeof obj.headerGlassBorder === 'number' && Number.isFinite(obj.headerGlassBorder)) {
    out.headerGlassBorder = Math.max(0, Math.min(100, Math.round(obj.headerGlassBorder)));
  }
  if (typeof obj.headerGlassSheen === 'number' && Number.isFinite(obj.headerGlassSheen)) {
    out.headerGlassSheen = Math.max(0, Math.min(150, Math.round(obj.headerGlassSheen)));
  }
  if (typeof obj.headerGlassSaturation === 'number' && Number.isFinite(obj.headerGlassSaturation)) {
    out.headerGlassSaturation = Math.max(100, Math.min(240, Math.round(obj.headerGlassSaturation)));
  }
  if (typeof obj.headerGlassPill === 'boolean') {
    out.headerGlassPill = obj.headerGlassPill;
  }
  if (isValidSurfaceEffectPreset(obj.surfaceEffect)) {
    out.surfaceEffect = obj.surfaceEffect;
  }
  if (typeof obj.surfaceEffectStrength === 'number' && Number.isFinite(obj.surfaceEffectStrength)) {
    out.surfaceEffectStrength = Math.max(0, Math.min(150, Math.round(obj.surfaceEffectStrength)));
  }
  if (isValidChameleonMode(obj.chameleonMode)) {
    out.chameleonMode = obj.chameleonMode;
  }
  if (typeof obj.circadianEnabled === 'boolean') {
    out.circadianEnabled = obj.circadianEnabled;
  }
  if (typeof obj.circadianDayTheme === 'string' && obj.circadianDayTheme.trim().length > 0) {
    out.circadianDayTheme = obj.circadianDayTheme.trim();
  }
  if (typeof obj.circadianNightTheme === 'string' && obj.circadianNightTheme.trim().length > 0) {
    out.circadianNightTheme = obj.circadianNightTheme.trim();
  }
  if (typeof obj.circadianDayStartHour === 'number' && Number.isFinite(obj.circadianDayStartHour)) {
    out.circadianDayStartHour = Math.max(0, Math.min(23, Math.round(obj.circadianDayStartHour)));
  }
  if (
    typeof obj.circadianNightStartHour === 'number' &&
    Number.isFinite(obj.circadianNightStartHour)
  ) {
    out.circadianNightStartHour = Math.max(
      0,
      Math.min(23, Math.round(obj.circadianNightStartHour))
    );
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeThemeStyle(
  raw: unknown,
  fallback: ThemeStyleSettings = DEFAULT_THEME_STYLE
): ThemeStyleSettings {
  const override = normalizeThemeStyleOverride(raw);
  return {
    ...fallback,
    ...(override ?? {}),
  };
}

export function resolveEffectiveThemeStyle(
  globalStyle?: ThemeStyleSettings | null,
  customOverride?: ThemeStyleOverride | null
): ThemeStyleSettings {
  const base = globalStyle ? normalizeThemeStyle(globalStyle) : DEFAULT_THEME_STYLE;
  if (!customOverride) return base;
  const normalizedOverride = normalizeThemeStyleOverride(customOverride);
  if (!normalizedOverride) return base;
  return {
    ...base,
    ...normalizedOverride,
  };
}

export function isDefaultThemeStyle(style: ThemeStyleSettings): boolean {
  return (
    style.borders === DEFAULT_THEME_STYLE.borders &&
    style.borderStrength === DEFAULT_THEME_STYLE.borderStrength &&
    style.shadows === DEFAULT_THEME_STYLE.shadows &&
    style.shadowStrength === DEFAULT_THEME_STYLE.shadowStrength &&
    style.shadowTint === DEFAULT_THEME_STYLE.shadowTint &&
    style.radius === DEFAULT_THEME_STYLE.radius &&
    style.ambientGlow === DEFAULT_THEME_STYLE.ambientGlow &&
    style.pageAmbientBackdrop === DEFAULT_THEME_STYLE.pageAmbientBackdrop &&
    style.pageAmbientIntensity === DEFAULT_THEME_STYLE.pageAmbientIntensity &&
    style.pageAmbientSize === DEFAULT_THEME_STYLE.pageAmbientSize &&
    style.pageAmbientPosition === DEFAULT_THEME_STYLE.pageAmbientPosition &&
    style.chromeStyle === DEFAULT_THEME_STYLE.chromeStyle &&
    style.headerGlassOpacity === DEFAULT_THEME_STYLE.headerGlassOpacity &&
    style.headerGlassBlur === DEFAULT_THEME_STYLE.headerGlassBlur &&
    style.headerGlassBorder === DEFAULT_THEME_STYLE.headerGlassBorder &&
    style.headerGlassSheen === DEFAULT_THEME_STYLE.headerGlassSheen &&
    style.headerGlassSaturation === DEFAULT_THEME_STYLE.headerGlassSaturation &&
    style.headerGlassPill === DEFAULT_THEME_STYLE.headerGlassPill &&
    style.surfaceEffect === DEFAULT_THEME_STYLE.surfaceEffect &&
    style.surfaceEffectStrength === DEFAULT_THEME_STYLE.surfaceEffectStrength &&
    style.chameleonMode === DEFAULT_THEME_STYLE.chameleonMode &&
    style.circadianEnabled === DEFAULT_THEME_STYLE.circadianEnabled &&
    style.circadianDayTheme === DEFAULT_THEME_STYLE.circadianDayTheme &&
    style.circadianNightTheme === DEFAULT_THEME_STYLE.circadianNightTheme &&
    style.circadianDayStartHour === DEFAULT_THEME_STYLE.circadianDayStartHour &&
    style.circadianNightStartHour === DEFAULT_THEME_STYLE.circadianNightStartHour
  );
}

export function readStoredThemeStyle(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): ThemeStyleSettings {
  if (!storage) return { ...DEFAULT_THEME_STYLE };
  try {
    return normalizeThemeStyle(storage.getItem(THEME_STYLE_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_THEME_STYLE };
  }
}

export function writeStoredThemeStyle(
  style: ThemeStyleSettings,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  if (!storage) return;
  try {
    const normalized = normalizeThemeStyle(style);
    if (isDefaultThemeStyle(normalized)) {
      storage.removeItem(THEME_STYLE_STORAGE_KEY);
    } else {
      storage.setItem(THEME_STYLE_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // ignore storage errors
  }
}

function parseRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0, 0, 0];
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return [0, 0, 0];
  return [r, g, b];
}

function fmtAlpha(alpha: number): string {
  return Math.max(0, Math.min(0.96, alpha)).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function fmtPx(px: number): string {
  const rounded = Math.round(px * 10) / 10;
  return `${rounded}px`;
}

export const THEME_STYLE_CSS_VAR_KEYS = [
  '--theme-card-shadow',
  '--theme-card-shadow-hover',
  '--theme-card-rim',
  '--theme-card-rim-hover',
  '--theme-sheet-shadow',
  '--theme-cover-shadow',
  '--theme-modal-shadow',
  '--theme-popover-shadow',
  '--theme-toolbar-shadow',
  '--ambient-orb-opacity',
  '--theme-border-override',
  '--theme-border-override-strong',
  '--theme-surface-effect-strength',
  '--header-glass-opacity',
  '--header-glass-blur',
  '--header-glass-border',
  '--header-glass-sheen',
  '--header-glass-saturation',
] as const;

export function buildThemeStyleCssVars(
  style: ThemeStyleSettings,
  mode: 'dark' | 'light',
  accentHex: string
): Record<string, string> {
  const vars: Record<string, string> = {};
  const isLight = mode === 'light';

  // 1. Card rims & border strength
  const effectiveBorderMode = style.borderStrength <= 0 ? 'none' : style.borders;
  const rimRgb = isLight ? '15, 23, 42' : '255, 255, 255';
  const rimDisabled = effectiveBorderMode === 'none' || effectiveBorderMode === 'minimal';

  if (rimDisabled) {
    vars['--theme-card-rim'] = 'none';
    vars['--theme-card-rim-hover'] = 'none';
  } else if (effectiveBorderMode === 'subtle' || style.borderStrength !== 100) {
    const strengthFactor = Math.max(0, Math.min(1.5, style.borderStrength / 100));
    const baseRim = 0.08 * strengthFactor;
    const hoverRim = 0.14 * strengthFactor;
    vars['--theme-card-rim'] = `inset 0 0 0 1px rgba(${rimRgb}, ${fmtAlpha(baseRim)})`;
    vars['--theme-card-rim-hover'] = `inset 0 0 0 1px rgba(${rimRgb}, ${fmtAlpha(hoverRim)})`;
  }

  if (effectiveBorderMode === 'default' || effectiveBorderMode === 'subtle') {
    if (style.borderStrength < 100) {
      const pct = Math.max(8, Math.min(99, Math.round(style.borderStrength)));
      const strongPct = Math.min(100, Math.round(pct * 1.15));
      vars['--theme-border-override'] =
        `color-mix(in oklab, var(--color-stone-800) ${pct}%, transparent)`;
      vars['--theme-border-override-strong'] =
        `color-mix(in oklab, var(--color-stone-700) ${strongPct}%, transparent)`;
    } else if (style.borderStrength > 100) {
      const boostPct = Math.min(60, Math.round((style.borderStrength - 100) * 1.1));
      vars['--theme-border-override'] =
        `color-mix(in oklab, var(--color-stone-800), var(--color-stone-500) ${boostPct}%)`;
      vars['--theme-border-override-strong'] =
        `color-mix(in oklab, var(--color-stone-700), var(--color-stone-400) ${boostPct}%)`;
    }
  }

  // 2. Shadows
  const shadowsCustomized =
    style.shadows !== 'default' || style.shadowStrength !== 100 || style.shadowTint !== 'default';

  if (shadowsCustomized) {
    const strength =
      style.shadows === 'none' ? 0 : Math.max(0, Math.min(2, style.shadowStrength / 100));
    if (strength <= 0) {
      vars['--theme-card-shadow'] = 'none';
      vars['--theme-card-shadow-hover'] = 'none';
      vars['--theme-sheet-shadow'] = 'none';
      vars['--theme-cover-shadow'] = 'none';
      vars['--theme-modal-shadow'] = 'none';
      vars['--theme-popover-shadow'] = 'none';
      vars['--theme-toolbar-shadow'] = 'none';
    } else {
      const isTinted = style.shadowTint !== 'default';
      const [r, g, b] = isTinted
        ? parseRgb(style.shadowTint === 'accent' ? accentHex : style.shadowTint)
        : isLight
          ? [15, 23, 42]
          : [0, 0, 0];
      const rgb = `${r}, ${g}, ${b}`;
      const sizeScale = 0.65 + 0.35 * strength;
      const tintAlphaMultiplier = isTinted ? (isLight ? 1.45 : 0.58) : 1;
      const alphaScale = strength * tintAlphaMultiplier;
      const edgeRing = rimDisabled
        ? ''
        : `, 0 0 0 1px rgba(${rimRgb}, ${fmtAlpha((isLight ? 0.06 : 0.08) * Math.min(1.2, style.borderStrength / 100))})`;
      const sheetEdge = rimDisabled
        ? ''
        : `, inset 0 1px 0 rgba(${isLight ? '255, 255, 255' : '255, 255, 255'}, ${fmtAlpha(isLight ? 0.7 : 0.07)})`;

      const cardA1 = (isLight ? 0.14 : 0.72) * alphaScale;
      const cardA2 = (isLight ? 0.08 : 0.52) * alphaScale;
      const cardHoverA1 = (isLight ? 0.2 : 0.82) * alphaScale;
      const cardHoverA2 = (isLight ? 0.1 : 0.58) * alphaScale;
      const sheetA1 = (isLight ? 0.1 : 0.78) * alphaScale;
      const coverA1 = (isLight ? 0.22 : 0.82) * alphaScale;
      const coverA2 = (isLight ? 0.12 : 0.6) * alphaScale;
      const modalA1 = (isLight ? 0.24 : 0.85) * alphaScale;
      const modalA2 = (isLight ? 0.12 : 0.65) * alphaScale;
      const popoverA1 = (isLight ? 0.18 : 0.82) * alphaScale;
      const popoverA2 = (isLight ? 0.1 : 0.6) * alphaScale;
      const toolbarA1 = (isLight ? 0.1 : 0.65) * alphaScale;

      vars['--theme-card-shadow'] =
        `0 ${fmtPx(10 * sizeScale)} ${fmtPx(24 * sizeScale)} ${fmtPx(-6 * sizeScale)} rgba(${rgb}, ${fmtAlpha(cardA1)}), 0 ${fmtPx(4 * sizeScale)} ${fmtPx(10 * sizeScale)} ${fmtPx(-2 * sizeScale)} rgba(${rgb}, ${fmtAlpha(cardA2)})`;
      vars['--theme-card-shadow-hover'] =
        `0 ${fmtPx(16 * sizeScale)} ${fmtPx(32 * sizeScale)} ${fmtPx(-6 * sizeScale)} rgba(${rgb}, ${fmtAlpha(cardHoverA1)}), 0 ${fmtPx(6 * sizeScale)} ${fmtPx(14 * sizeScale)} ${fmtPx(-2 * sizeScale)} rgba(${rgb}, ${fmtAlpha(cardHoverA2)})`;
      vars['--theme-sheet-shadow'] =
        `0 ${fmtPx(-14 * sizeScale)} ${fmtPx(36 * sizeScale)} ${fmtPx(-4 * sizeScale)} rgba(${rgb}, ${fmtAlpha(sheetA1)})${sheetEdge}`;
      vars['--theme-cover-shadow'] =
        `0 ${fmtPx(24 * sizeScale)} ${fmtPx(54 * sizeScale)} ${fmtPx(-8 * sizeScale)} rgba(${rgb}, ${fmtAlpha(coverA1)}), 0 ${fmtPx(10 * sizeScale)} ${fmtPx(24 * sizeScale)} ${fmtPx(-4 * sizeScale)} rgba(${rgb}, ${fmtAlpha(coverA2)})${edgeRing}`;
      vars['--theme-modal-shadow'] =
        `0 ${fmtPx(28 * sizeScale)} ${fmtPx(62 * sizeScale)} ${fmtPx(-12 * sizeScale)} rgba(${rgb}, ${fmtAlpha(modalA1)}), 0 ${fmtPx(12 * sizeScale)} ${fmtPx(28 * sizeScale)} ${fmtPx(-8 * sizeScale)} rgba(${rgb}, ${fmtAlpha(modalA2)})${edgeRing}`;
      vars['--theme-popover-shadow'] =
        `0 ${fmtPx(20 * sizeScale)} ${fmtPx(44 * sizeScale)} ${fmtPx(-8 * sizeScale)} rgba(${rgb}, ${fmtAlpha(popoverA1)}), 0 ${fmtPx(8 * sizeScale)} ${fmtPx(18 * sizeScale)} ${fmtPx(-4 * sizeScale)} rgba(${rgb}, ${fmtAlpha(popoverA2)})${edgeRing}`;
      vars['--theme-toolbar-shadow'] =
        `0 ${fmtPx(10 * sizeScale)} ${fmtPx(24 * sizeScale)} ${fmtPx(-8 * sizeScale)} rgba(${rgb}, ${fmtAlpha(toolbarA1)})`;
    }
  }

  // 3. Ambient orb glow
  if (style.ambientGlow !== 100) {
    const baseOrb = isLight ? 0.58 : 1;
    const scaled = Math.max(0, Math.min(1.5, baseOrb * (style.ambientGlow / 100)));
    vars['--ambient-orb-opacity'] = scaled.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }

  // 4. Surface effect strength
  if (style.surfaceEffectStrength !== 100) {
    const scaled = Math.max(0, Math.min(1.5, style.surfaceEffectStrength / 100));
    vars['--theme-surface-effect-strength'] = scaled
      .toFixed(3)
      .replace(/0+$/, '')
      .replace(/\.$/, '');
  }

  // 5. Header glass button styling
  if (style.headerGlassOpacity !== DEFAULT_THEME_STYLE.headerGlassOpacity) {
    vars['--header-glass-opacity'] =
      `${Math.max(0, Math.min(100, Math.round(style.headerGlassOpacity)))}%`;
  }
  if (style.headerGlassBlur !== DEFAULT_THEME_STYLE.headerGlassBlur) {
    vars['--header-glass-blur'] =
      `${Math.max(0, Math.min(32, Math.round(style.headerGlassBlur)))}px`;
  }
  if (style.headerGlassBorder !== DEFAULT_THEME_STYLE.headerGlassBorder) {
    vars['--header-glass-border'] =
      `${Math.max(0, Math.min(100, Math.round(style.headerGlassBorder)))}%`;
  }
  if (style.headerGlassSheen !== DEFAULT_THEME_STYLE.headerGlassSheen) {
    const scaled = Math.max(0, Math.min(1.5, style.headerGlassSheen / 100));
    vars['--header-glass-sheen'] = scaled.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }
  if (style.headerGlassSaturation !== DEFAULT_THEME_STYLE.headerGlassSaturation) {
    vars['--header-glass-saturation'] =
      `${Math.max(100, Math.min(240, Math.round(style.headerGlassSaturation)))}%`;
  }

  return vars;
}

export function getThemeStyleSummaryParts(style: ThemeStyleSettings): string[] {
  const parts: string[] = [];
  if (style.borders !== 'default') {
    parts.push(
      style.borders === 'none'
        ? 'No borders'
        : style.borders === 'minimal'
          ? 'Minimal borders'
          : 'Subtle borders'
    );
  } else if (style.borderStrength !== 100) {
    parts.push(`Borders ${style.borderStrength}%`);
  }

  if (style.shadows !== 'default') {
    parts.push(
      style.shadows === 'none'
        ? 'No shadows'
        : style.shadows === 'subtle'
          ? 'Subtle shadows'
          : 'Dramatic shadows'
    );
  } else if (style.shadowStrength !== 100) {
    parts.push(`Shadows ${style.shadowStrength}%`);
  }

  if (style.shadowTint !== 'default' && style.shadows !== 'none' && style.shadowStrength > 0) {
    parts.push(style.shadowTint === 'accent' ? 'Accent glow' : 'Tinted shadow');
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
  } else if (
    style.headerGlassOpacity !== DEFAULT_THEME_STYLE.headerGlassOpacity ||
    style.headerGlassBlur !== DEFAULT_THEME_STYLE.headerGlassBlur ||
    style.headerGlassBorder !== DEFAULT_THEME_STYLE.headerGlassBorder ||
    style.headerGlassSheen !== DEFAULT_THEME_STYLE.headerGlassSheen ||
    style.headerGlassSaturation !== DEFAULT_THEME_STYLE.headerGlassSaturation ||
    style.headerGlassPill !== DEFAULT_THEME_STYLE.headerGlassPill
  ) {
    parts.push('Custom glass');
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
