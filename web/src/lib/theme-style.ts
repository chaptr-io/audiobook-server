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
export type FloatingMobileChromeShape = 'pill' | 'squircle';
export type GlassFinishPresetId = 'liquid' | 'frosted' | 'smoked' | 'clear';

export interface GlassSlidersConfig {
  opacity: number;
  blur: number;
  border: number;
  sheen: number;
  saturation: number;
  frost: number;
  noise: number;
  brightness: number;
  contrast: number;
}

export interface GlassFinishPreset {
  id: GlassFinishPresetId;
  label: string;
  hint: string;
  values: GlassSlidersConfig;
}

export const GLASS_FINISH_PRESETS: ReadonlyArray<GlassFinishPreset> = [
  {
    id: 'liquid',
    label: 'Liquid',
    hint: 'Glossy, vivid Apple Liquid Glass with crisp specular sheen',
    values: {
      opacity: 18,
      blur: 16,
      border: 26,
      sheen: 100,
      saturation: 180,
      frost: 0,
      noise: 0,
      brightness: 100,
      contrast: 100,
    },
  },
  {
    id: 'frosted',
    label: 'Frosted',
    hint: 'Milky etched glass with heavy blur, micro-grain, and soft contrast',
    values: {
      opacity: 36,
      blur: 36,
      border: 34,
      sheen: 45,
      saturation: 80,
      frost: 28,
      noise: 45,
      brightness: 110,
      contrast: 85,
    },
  },
  {
    id: 'smoked',
    label: 'Smoked',
    hint: 'Darkened tinted glass with subdued highlights and soft grain',
    values: {
      opacity: 56,
      blur: 28,
      border: 22,
      sheen: 35,
      saturation: 90,
      frost: 0,
      noise: 20,
      brightness: 80,
      contrast: 95,
    },
  },
  {
    id: 'clear',
    label: 'Clear',
    hint: 'Minimal ultra-transparent glass with crisp edges',
    values: {
      opacity: 8,
      blur: 10,
      border: 36,
      sheen: 120,
      saturation: 140,
      frost: 0,
      noise: 0,
      brightness: 100,
      contrast: 100,
    },
  },
];

export function matchGlassFinishPreset(values: GlassSlidersConfig): GlassFinishPresetId | null {
  for (const preset of GLASS_FINISH_PRESETS) {
    const target = preset.values;
    if (
      values.opacity === target.opacity &&
      values.blur === target.blur &&
      values.border === target.border &&
      values.sheen === target.sheen &&
      values.saturation === target.saturation &&
      values.frost === target.frost &&
      values.noise === target.noise &&
      values.brightness === target.brightness &&
      values.contrast === target.contrast
    ) {
      return preset.id;
    }
  }
  return null;
}

export type SectionChromeStyle = 'glass' | 'classic';
export type HeaderBackdropMode = 'translucent' | 'solid' | 'hidden';
export type BarBackdropMode = 'translucent' | 'solid';

function isValidSectionChromeStyle(value: unknown): value is SectionChromeStyle {
  return value === 'glass' || value === 'classic';
}

function isValidHeaderBackdropMode(value: unknown): value is HeaderBackdropMode {
  return value === 'translucent' || value === 'solid' || value === 'hidden';
}

function isValidBarBackdropMode(value: unknown): value is BarBackdropMode {
  return value === 'translucent' || value === 'solid';
}

export type BorderComponentKey =
  | 'cards'
  | 'panels'
  | 'inputs'
  | 'modals'
  | 'popovers'
  | 'headers'
  | 'sidebar';

export const BORDER_COMPONENT_KEYS: ReadonlyArray<BorderComponentKey> = [
  'cards',
  'panels',
  'inputs',
  'modals',
  'popovers',
  'headers',
  'sidebar',
];

export type ComponentBorderPreset = 'none' | 'subtle' | 'default';

export type BorderComponentOverrides = Partial<Record<BorderComponentKey, ComponentBorderPreset>>;

export type ShadowComponentKey = 'cards' | 'covers' | 'modals' | 'popovers' | 'sheets' | 'toolbars';

export const SHADOW_COMPONENT_KEYS: ReadonlyArray<ShadowComponentKey> = [
  'cards',
  'covers',
  'modals',
  'popovers',
  'sheets',
  'toolbars',
];

export interface ComponentShadowOverride {
  shadows?: ShadowStylePreset;
  shadowStrength?: number;
  shadowTint?: ShadowTintMode;
}

export type ShadowComponentOverrides = Partial<Record<ShadowComponentKey, ComponentShadowOverride>>;

export interface ResolvedComponentShadow {
  shadows: ShadowStylePreset;
  shadowStrength: number;
  shadowTint: ShadowTintMode;
}

export interface ThemeStyleSettings {
  borders: BorderStylePreset;
  borderStrength: number;
  borderOverrides: BorderComponentOverrides;
  shadows: ShadowStylePreset;
  shadowStrength: number;
  shadowTint: ShadowTintMode;
  shadowOverrides: ShadowComponentOverrides;
  radius: RadiusStylePreset;
  ambientGlow: number;
  pageAmbientBackdrop: boolean;
  pageAmbientIntensity: number;
  pageAmbientSize: number;
  pageAmbientPosition: number;
  chromeStyle: ChromeStylePreset;
  headerChromeStyle: SectionChromeStyle;
  playerChromeStyle: SectionChromeStyle;
  bottomChromeStyle: SectionChromeStyle;
  classicTopHeaderBackdrop: HeaderBackdropMode;
  classicTopHeaderBorder: boolean;
  classicStickyHeaderBackdrop: HeaderBackdropMode;
  classicStickyHeaderBorder: boolean;
  classicStickyHeaderShadow: boolean;
  classicPlayerBackdrop: BarBackdropMode;
  playerShadow: boolean;
  classicBottomBackdrop: HeaderBackdropMode;
  navMenuBorder: boolean;
  headerGlassOpacity: number;
  headerGlassBlur: number;
  headerGlassBorder: number;
  headerGlassSheen: number;
  headerGlassSaturation: number;
  headerGlassFrost: number;
  headerGlassNoise: number;
  headerGlassBrightness: number;
  headerGlassContrast: number;
  headerGlassPill: boolean;
  bottomGlassOpacity: number;
  bottomGlassBlur: number;
  bottomGlassBorder: number;
  bottomGlassSheen: number;
  bottomGlassSaturation: number;
  bottomGlassFrost: number;
  bottomGlassNoise: number;
  bottomGlassBrightness: number;
  bottomGlassContrast: number;
  playerGlassOpacity: number;
  playerGlassBlur: number;
  playerGlassBorder: number;
  playerGlassSheen: number;
  playerGlassSaturation: number;
  playerGlassFrost: number;
  playerGlassNoise: number;
  playerGlassBrightness: number;
  playerGlassContrast: number;
  floatingMobileChrome: boolean;
  floatingMobileChromeShape: FloatingMobileChromeShape;
  floatingMobileChromeCompact: boolean;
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
  borders: 'subtle',
  borderStrength: 50,
  borderOverrides: {},
  shadows: 'subtle',
  shadowStrength: 45,
  shadowTint: 'default',
  shadowOverrides: {},
  radius: 'default',
  ambientGlow: 100,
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
  surfaceEffect: 'auto',
  surfaceEffectStrength: 100,
  chameleonMode: 'off',
  circadianEnabled: false,
  circadianDayTheme: 'matcha',
  circadianNightTheme: 'espresso',
  circadianDayStartHour: 7,
  circadianNightStartHour: 19,
};

export type ChromeStyleSettingKey =
  | 'chromeStyle'
  | 'headerChromeStyle'
  | 'playerChromeStyle'
  | 'bottomChromeStyle'
  | 'classicTopHeaderBackdrop'
  | 'classicTopHeaderBorder'
  | 'classicStickyHeaderBackdrop'
  | 'classicStickyHeaderBorder'
  | 'classicStickyHeaderShadow'
  | 'classicPlayerBackdrop'
  | 'playerShadow'
  | 'classicBottomBackdrop'
  | 'navMenuBorder'
  | 'headerGlassOpacity'
  | 'headerGlassBlur'
  | 'headerGlassBorder'
  | 'headerGlassSheen'
  | 'headerGlassSaturation'
  | 'headerGlassFrost'
  | 'headerGlassNoise'
  | 'headerGlassBrightness'
  | 'headerGlassContrast'
  | 'headerGlassPill'
  | 'bottomGlassOpacity'
  | 'bottomGlassBlur'
  | 'bottomGlassBorder'
  | 'bottomGlassSheen'
  | 'bottomGlassSaturation'
  | 'bottomGlassFrost'
  | 'bottomGlassNoise'
  | 'bottomGlassBrightness'
  | 'bottomGlassContrast'
  | 'playerGlassOpacity'
  | 'playerGlassBlur'
  | 'playerGlassBorder'
  | 'playerGlassSheen'
  | 'playerGlassSaturation'
  | 'playerGlassFrost'
  | 'playerGlassNoise'
  | 'playerGlassBrightness'
  | 'playerGlassContrast'
  | 'floatingMobileChrome'
  | 'floatingMobileChromeShape'
  | 'floatingMobileChromeCompact';

export type ChromeStyleSettings = Pick<ThemeStyleSettings, ChromeStyleSettingKey>;

const CHROME_STYLE_SETTING_KEYS: ReadonlyArray<ChromeStyleSettingKey> = [
  'chromeStyle',
  'headerChromeStyle',
  'playerChromeStyle',
  'bottomChromeStyle',
  'classicTopHeaderBackdrop',
  'classicTopHeaderBorder',
  'classicStickyHeaderBackdrop',
  'classicStickyHeaderBorder',
  'classicStickyHeaderShadow',
  'classicPlayerBackdrop',
  'playerShadow',
  'classicBottomBackdrop',
  'navMenuBorder',
  'headerGlassOpacity',
  'headerGlassBlur',
  'headerGlassBorder',
  'headerGlassSheen',
  'headerGlassSaturation',
  'headerGlassFrost',
  'headerGlassNoise',
  'headerGlassBrightness',
  'headerGlassContrast',
  'headerGlassPill',
  'bottomGlassOpacity',
  'bottomGlassBlur',
  'bottomGlassBorder',
  'bottomGlassSheen',
  'bottomGlassSaturation',
  'bottomGlassFrost',
  'bottomGlassNoise',
  'bottomGlassBrightness',
  'bottomGlassContrast',
  'playerGlassOpacity',
  'playerGlassBlur',
  'playerGlassBorder',
  'playerGlassSheen',
  'playerGlassSaturation',
  'playerGlassFrost',
  'playerGlassNoise',
  'playerGlassBrightness',
  'playerGlassContrast',
  'floatingMobileChrome',
  'floatingMobileChromeShape',
  'floatingMobileChromeCompact',
];

function pickChromeStyleSettings(source: ThemeStyleSettings): ChromeStyleSettings {
  return {
    chromeStyle: source.chromeStyle,
    headerChromeStyle: source.headerChromeStyle,
    playerChromeStyle: source.playerChromeStyle,
    bottomChromeStyle: source.bottomChromeStyle,
    classicTopHeaderBackdrop: source.classicTopHeaderBackdrop,
    classicTopHeaderBorder: source.classicTopHeaderBorder,
    classicStickyHeaderBackdrop: source.classicStickyHeaderBackdrop,
    classicStickyHeaderBorder: source.classicStickyHeaderBorder,
    classicStickyHeaderShadow: source.classicStickyHeaderShadow,
    classicPlayerBackdrop: source.classicPlayerBackdrop,
    playerShadow: source.playerShadow,
    classicBottomBackdrop: source.classicBottomBackdrop,
    navMenuBorder: source.navMenuBorder,
    headerGlassOpacity: source.headerGlassOpacity,
    headerGlassBlur: source.headerGlassBlur,
    headerGlassBorder: source.headerGlassBorder,
    headerGlassSheen: source.headerGlassSheen,
    headerGlassSaturation: source.headerGlassSaturation,
    headerGlassFrost: source.headerGlassFrost,
    headerGlassNoise: source.headerGlassNoise,
    headerGlassBrightness: source.headerGlassBrightness,
    headerGlassContrast: source.headerGlassContrast,
    headerGlassPill: source.headerGlassPill,
    bottomGlassOpacity: source.bottomGlassOpacity,
    bottomGlassBlur: source.bottomGlassBlur,
    bottomGlassBorder: source.bottomGlassBorder,
    bottomGlassSheen: source.bottomGlassSheen,
    bottomGlassSaturation: source.bottomGlassSaturation,
    bottomGlassFrost: source.bottomGlassFrost,
    bottomGlassNoise: source.bottomGlassNoise,
    bottomGlassBrightness: source.bottomGlassBrightness,
    bottomGlassContrast: source.bottomGlassContrast,
    playerGlassOpacity: source.playerGlassOpacity,
    playerGlassBlur: source.playerGlassBlur,
    playerGlassBorder: source.playerGlassBorder,
    playerGlassSheen: source.playerGlassSheen,
    playerGlassSaturation: source.playerGlassSaturation,
    playerGlassFrost: source.playerGlassFrost,
    playerGlassNoise: source.playerGlassNoise,
    playerGlassBrightness: source.playerGlassBrightness,
    playerGlassContrast: source.playerGlassContrast,
    floatingMobileChrome: source.floatingMobileChrome,
    floatingMobileChromeShape: source.floatingMobileChromeShape,
    floatingMobileChromeCompact: source.floatingMobileChromeCompact,
  };
}

export const DEFAULT_GLASS_CHROME_STYLE: ChromeStyleSettings = {
  ...pickChromeStyleSettings(DEFAULT_THEME_STYLE),
  chromeStyle: 'glass',
  headerChromeStyle: 'glass',
  playerChromeStyle: 'glass',
  bottomChromeStyle: 'glass',
};

export const DEFAULT_CLASSIC_CHROME_STYLE: ChromeStyleSettings = {
  ...pickChromeStyleSettings(DEFAULT_THEME_STYLE),
  chromeStyle: 'classic',
  headerChromeStyle: 'classic',
  playerChromeStyle: 'classic',
  bottomChromeStyle: 'classic',
};

export const DEFAULT_CLASSIC_SOLID_CHROME_STYLE: ChromeStyleSettings = {
  ...DEFAULT_CLASSIC_CHROME_STYLE,
  classicTopHeaderBackdrop: 'solid',
  classicStickyHeaderBackdrop: 'solid',
  classicPlayerBackdrop: 'solid',
  classicBottomBackdrop: 'solid',
};

export const DEFAULT_CLASSIC_HIDDEN_CHROME_STYLE: ChromeStyleSettings = {
  ...DEFAULT_CLASSIC_CHROME_STYLE,
  classicTopHeaderBackdrop: 'hidden',
  classicStickyHeaderBackdrop: 'hidden',
  classicBottomBackdrop: 'hidden',
};

export type ChromeStyleDefaultsPreset = 'glass' | 'classic' | 'classic-solid' | 'classic-hidden';

export function getChromeStyleDefaults(preset: ChromeStyleDefaultsPreset): ChromeStyleSettings {
  if (preset === 'classic-hidden') return DEFAULT_CLASSIC_HIDDEN_CHROME_STYLE;
  if (preset === 'classic-solid') return DEFAULT_CLASSIC_SOLID_CHROME_STYLE;
  if (preset === 'classic') return DEFAULT_CLASSIC_CHROME_STYLE;
  return DEFAULT_GLASS_CHROME_STYLE;
}

export function applyChromeStyleDefaults(
  current: ThemeStyleSettings,
  preset: ChromeStyleDefaultsPreset
): ThemeStyleSettings {
  return {
    ...current,
    ...getChromeStyleDefaults(preset),
  };
}

export function matchesChromeStyleDefaults(
  current: ThemeStyleSettings,
  preset: ChromeStyleDefaultsPreset
): boolean {
  const target = getChromeStyleDefaults(preset);
  return CHROME_STYLE_SETTING_KEYS.every((key) => current[key] === target[key]);
}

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

export function isValidComponentBorderPreset(value: unknown): value is ComponentBorderPreset {
  return value === 'none' || value === 'subtle' || value === 'default';
}

export function getMasterDefaultComponentBorder(
  masterPreset: BorderStylePreset,
  key: BorderComponentKey
): ComponentBorderPreset {
  if (masterPreset === 'none') return 'none';
  if (masterPreset === 'default') return 'default';
  if (masterPreset === 'minimal') {
    return key === 'inputs' || key === 'modals' || key === 'popovers' ? 'default' : 'none';
  }
  // subtle
  return key === 'headers' || key === 'sidebar' ? 'none' : 'subtle';
}

export function resolveComponentBorder(
  style: Pick<ThemeStyleSettings, 'borders' | 'borderStrength' | 'borderOverrides'>,
  key: BorderComponentKey
): ComponentBorderPreset {
  const effectiveMaster: BorderStylePreset = style.borderStrength <= 0 ? 'none' : style.borders;
  return style.borderOverrides?.[key] ?? getMasterDefaultComponentBorder(effectiveMaster, key);
}

export function pruneBorderOverrides(
  overrides: BorderComponentOverrides | undefined,
  master: Pick<ThemeStyleSettings, 'borders' | 'borderStrength'>
): BorderComponentOverrides {
  if (!overrides) return {};
  const effectiveMaster: BorderStylePreset = master.borderStrength <= 0 ? 'none' : master.borders;
  const cleaned: BorderComponentOverrides = {};
  for (const key of BORDER_COMPONENT_KEYS) {
    const ov = overrides[key];
    if (ov === undefined) continue;
    if (ov !== getMasterDefaultComponentBorder(effectiveMaster, key)) {
      cleaned[key] = ov;
    }
  }
  return cleaned;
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

export function isValidFloatingMobileChromeShape(
  value: unknown
): value is FloatingMobileChromeShape {
  return value === 'pill' || value === 'squircle';
}

export function normalizeShadowTint(value: unknown): ShadowTintMode | undefined {
  if (value === 'default' || value === 'accent') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (HEX_COLOR_RE.test(trimmed)) return trimmed as `#${string}`;
  }
  return undefined;
}

function normalizeComponentShadowOverride(raw: unknown): ComponentShadowOverride | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: ComponentShadowOverride = {};
  if (isValidShadowPreset(obj.shadows)) {
    out.shadows = obj.shadows;
  }
  if (typeof obj.shadowStrength === 'number' && Number.isFinite(obj.shadowStrength)) {
    out.shadowStrength = Math.max(0, Math.min(200, Math.round(obj.shadowStrength)));
  } else if (out.shadows !== undefined) {
    out.shadowStrength = SHADOW_PRESET_STRENGTH[out.shadows];
  }
  const tint = normalizeShadowTint(obj.shadowTint);
  if (tint !== undefined) {
    out.shadowTint = tint;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function resolveComponentShadow(
  style: Pick<ThemeStyleSettings, 'shadows' | 'shadowStrength' | 'shadowTint' | 'shadowOverrides'>,
  key: ShadowComponentKey
): ResolvedComponentShadow {
  const ov = style.shadowOverrides?.[key];
  const shadows = ov?.shadows ?? style.shadows;
  const shadowStrength =
    ov?.shadowStrength !== undefined
      ? ov.shadowStrength
      : ov?.shadows !== undefined
        ? SHADOW_PRESET_STRENGTH[ov.shadows]
        : style.shadowStrength;
  const shadowTint = ov?.shadowTint ?? style.shadowTint;
  return { shadows, shadowStrength, shadowTint };
}

export function pruneShadowOverrides(
  overrides: ShadowComponentOverrides | undefined,
  master: ResolvedComponentShadow
): ShadowComponentOverrides {
  if (!overrides) return {};
  const cleaned: ShadowComponentOverrides = {};
  for (const key of SHADOW_COMPONENT_KEYS) {
    const ov = overrides[key];
    if (!ov) continue;
    const entry: ComponentShadowOverride = {};
    const ovShadows = ov.shadows;
    const ovStrength =
      ov.shadowStrength !== undefined
        ? ov.shadowStrength
        : ovShadows !== undefined
          ? SHADOW_PRESET_STRENGTH[ovShadows]
          : undefined;
    if (
      (ovShadows !== undefined && ovShadows !== master.shadows) ||
      (ovStrength !== undefined && ovStrength !== master.shadowStrength)
    ) {
      if (ovShadows !== undefined) entry.shadows = ovShadows;
      if (ovStrength !== undefined) entry.shadowStrength = ovStrength;
    }
    if (ov.shadowTint !== undefined && ov.shadowTint !== master.shadowTint) {
      entry.shadowTint = ov.shadowTint;
    }
    if (Object.keys(entry).length > 0) {
      cleaned[key] = entry;
    }
  }
  return cleaned;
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
  if (out.borders !== undefined && out.borderStrength === undefined) {
    out.borderStrength = BORDER_PRESET_STRENGTH[out.borders];
  }
  if ('borderOverrides' in obj) {
    if (obj.borderOverrides === null) {
      out.borderOverrides = {};
    } else if (obj.borderOverrides && typeof obj.borderOverrides === 'object') {
      const rawOverrides = obj.borderOverrides as Record<string, unknown>;
      const cleaned: BorderComponentOverrides = {};
      for (const key of BORDER_COMPONENT_KEYS) {
        const entry = rawOverrides[key];
        if (isValidComponentBorderPreset(entry)) {
          cleaned[key] = entry;
        }
      }
      out.borderOverrides = cleaned;
    }
  }
  if (isValidShadowPreset(obj.shadows)) {
    out.shadows = obj.shadows;
  }
  if (typeof obj.shadowStrength === 'number' && Number.isFinite(obj.shadowStrength)) {
    out.shadowStrength = Math.max(0, Math.min(200, Math.round(obj.shadowStrength)));
  }
  if (out.shadows !== undefined && out.shadowStrength === undefined) {
    out.shadowStrength = SHADOW_PRESET_STRENGTH[out.shadows];
  }
  const shadowTint = normalizeShadowTint(obj.shadowTint);
  if (shadowTint !== undefined) {
    out.shadowTint = shadowTint;
  }
  if ('shadowOverrides' in obj) {
    if (obj.shadowOverrides === null) {
      out.shadowOverrides = {};
    } else if (obj.shadowOverrides && typeof obj.shadowOverrides === 'object') {
      const rawOverrides = obj.shadowOverrides as Record<string, unknown>;
      const cleaned: ShadowComponentOverrides = {};
      for (const key of SHADOW_COMPONENT_KEYS) {
        const entry = normalizeComponentShadowOverride(rawOverrides[key]);
        if (entry) {
          cleaned[key] = entry;
        }
      }
      out.shadowOverrides = cleaned;
    }
  } else {
    // Migrate legacy v1.46.0 bookShadow* fields into cards + covers overrides
    const legacyBook = normalizeComponentShadowOverride({
      shadows: obj.bookShadows,
      shadowStrength: obj.bookShadowStrength,
      shadowTint: obj.bookShadowTint,
    });
    if (legacyBook) {
      out.shadowOverrides = {
        cards: { ...legacyBook },
        covers: { ...legacyBook },
      };
    }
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
  if (obj.headerChromeStyle === 'solid') {
    out.headerChromeStyle = 'classic';
    out.classicTopHeaderBackdrop = 'solid';
    out.classicStickyHeaderBackdrop = 'solid';
  } else if (isValidSectionChromeStyle(obj.headerChromeStyle)) {
    out.headerChromeStyle = obj.headerChromeStyle;
  } else if (out.chromeStyle === 'classic') {
    out.headerChromeStyle = 'classic';
  }
  if (obj.playerChromeStyle === 'solid') {
    out.playerChromeStyle = 'classic';
    out.classicPlayerBackdrop = 'solid';
  } else if (isValidSectionChromeStyle(obj.playerChromeStyle)) {
    out.playerChromeStyle = obj.playerChromeStyle;
  } else if (out.chromeStyle === 'classic') {
    out.playerChromeStyle = 'classic';
  }
  if (obj.bottomChromeStyle === 'solid') {
    out.bottomChromeStyle = 'classic';
    out.classicBottomBackdrop = 'solid';
  } else if (isValidSectionChromeStyle(obj.bottomChromeStyle)) {
    out.bottomChromeStyle = obj.bottomChromeStyle;
  } else if (out.chromeStyle === 'classic') {
    out.bottomChromeStyle = 'classic';
  }
  if (isValidHeaderBackdropMode(obj.classicTopHeaderBackdrop)) {
    out.classicTopHeaderBackdrop = obj.classicTopHeaderBackdrop;
  }
  if (typeof obj.classicTopHeaderBorder === 'boolean') {
    out.classicTopHeaderBorder = obj.classicTopHeaderBorder;
  }
  if (isValidHeaderBackdropMode(obj.classicStickyHeaderBackdrop)) {
    out.classicStickyHeaderBackdrop = obj.classicStickyHeaderBackdrop;
  }
  if (typeof obj.classicStickyHeaderBorder === 'boolean') {
    out.classicStickyHeaderBorder = obj.classicStickyHeaderBorder;
  }
  if (typeof obj.classicStickyHeaderShadow === 'boolean') {
    out.classicStickyHeaderShadow = obj.classicStickyHeaderShadow;
  }
  if (isValidBarBackdropMode(obj.classicPlayerBackdrop)) {
    out.classicPlayerBackdrop = obj.classicPlayerBackdrop;
  }
  if (typeof obj.playerShadow === 'boolean') {
    out.playerShadow = obj.playerShadow;
  }
  if (isValidHeaderBackdropMode(obj.classicBottomBackdrop)) {
    out.classicBottomBackdrop = obj.classicBottomBackdrop;
  }
  if (typeof obj.navMenuBorder === 'boolean') {
    out.navMenuBorder = obj.navMenuBorder;
  }
  if (typeof obj.headerGlassOpacity === 'number' && Number.isFinite(obj.headerGlassOpacity)) {
    out.headerGlassOpacity = Math.max(0, Math.min(100, Math.round(obj.headerGlassOpacity)));
  }
  if (typeof obj.headerGlassBlur === 'number' && Number.isFinite(obj.headerGlassBlur)) {
    out.headerGlassBlur = Math.max(0, Math.min(56, Math.round(obj.headerGlassBlur)));
  }
  if (typeof obj.headerGlassBorder === 'number' && Number.isFinite(obj.headerGlassBorder)) {
    out.headerGlassBorder = Math.max(0, Math.min(100, Math.round(obj.headerGlassBorder)));
  }
  if (typeof obj.headerGlassSheen === 'number' && Number.isFinite(obj.headerGlassSheen)) {
    out.headerGlassSheen = Math.max(0, Math.min(150, Math.round(obj.headerGlassSheen)));
  }
  if (typeof obj.headerGlassSaturation === 'number' && Number.isFinite(obj.headerGlassSaturation)) {
    out.headerGlassSaturation = Math.max(40, Math.min(240, Math.round(obj.headerGlassSaturation)));
  }
  if (typeof obj.headerGlassFrost === 'number' && Number.isFinite(obj.headerGlassFrost)) {
    out.headerGlassFrost = Math.max(0, Math.min(100, Math.round(obj.headerGlassFrost)));
  }
  if (typeof obj.headerGlassNoise === 'number' && Number.isFinite(obj.headerGlassNoise)) {
    out.headerGlassNoise = Math.max(0, Math.min(100, Math.round(obj.headerGlassNoise)));
  }
  if (typeof obj.headerGlassBrightness === 'number' && Number.isFinite(obj.headerGlassBrightness)) {
    out.headerGlassBrightness = Math.max(70, Math.min(130, Math.round(obj.headerGlassBrightness)));
  }
  if (typeof obj.headerGlassContrast === 'number' && Number.isFinite(obj.headerGlassContrast)) {
    out.headerGlassContrast = Math.max(60, Math.min(120, Math.round(obj.headerGlassContrast)));
  }
  if (typeof obj.headerGlassPill === 'boolean') {
    out.headerGlassPill = obj.headerGlassPill;
  }
  if (typeof obj.bottomGlassOpacity === 'number' && Number.isFinite(obj.bottomGlassOpacity)) {
    out.bottomGlassOpacity = Math.max(0, Math.min(100, Math.round(obj.bottomGlassOpacity)));
  }
  if (typeof obj.bottomGlassBlur === 'number' && Number.isFinite(obj.bottomGlassBlur)) {
    out.bottomGlassBlur = Math.max(0, Math.min(56, Math.round(obj.bottomGlassBlur)));
  }
  if (typeof obj.bottomGlassBorder === 'number' && Number.isFinite(obj.bottomGlassBorder)) {
    out.bottomGlassBorder = Math.max(0, Math.min(100, Math.round(obj.bottomGlassBorder)));
  }
  if (typeof obj.bottomGlassSheen === 'number' && Number.isFinite(obj.bottomGlassSheen)) {
    out.bottomGlassSheen = Math.max(0, Math.min(150, Math.round(obj.bottomGlassSheen)));
  }
  if (typeof obj.bottomGlassSaturation === 'number' && Number.isFinite(obj.bottomGlassSaturation)) {
    out.bottomGlassSaturation = Math.max(40, Math.min(240, Math.round(obj.bottomGlassSaturation)));
  }
  if (typeof obj.bottomGlassFrost === 'number' && Number.isFinite(obj.bottomGlassFrost)) {
    out.bottomGlassFrost = Math.max(0, Math.min(100, Math.round(obj.bottomGlassFrost)));
  }
  if (typeof obj.bottomGlassNoise === 'number' && Number.isFinite(obj.bottomGlassNoise)) {
    out.bottomGlassNoise = Math.max(0, Math.min(100, Math.round(obj.bottomGlassNoise)));
  }
  if (typeof obj.bottomGlassBrightness === 'number' && Number.isFinite(obj.bottomGlassBrightness)) {
    out.bottomGlassBrightness = Math.max(70, Math.min(130, Math.round(obj.bottomGlassBrightness)));
  }
  if (typeof obj.bottomGlassContrast === 'number' && Number.isFinite(obj.bottomGlassContrast)) {
    out.bottomGlassContrast = Math.max(60, Math.min(120, Math.round(obj.bottomGlassContrast)));
  }
  if (typeof obj.playerGlassOpacity === 'number' && Number.isFinite(obj.playerGlassOpacity)) {
    out.playerGlassOpacity = Math.max(0, Math.min(100, Math.round(obj.playerGlassOpacity)));
  } else if (out.bottomGlassOpacity !== undefined) {
    out.playerGlassOpacity = out.bottomGlassOpacity;
  }
  if (typeof obj.playerGlassBlur === 'number' && Number.isFinite(obj.playerGlassBlur)) {
    out.playerGlassBlur = Math.max(0, Math.min(56, Math.round(obj.playerGlassBlur)));
  } else if (out.bottomGlassBlur !== undefined) {
    out.playerGlassBlur = out.bottomGlassBlur;
  }
  if (typeof obj.playerGlassBorder === 'number' && Number.isFinite(obj.playerGlassBorder)) {
    out.playerGlassBorder = Math.max(0, Math.min(100, Math.round(obj.playerGlassBorder)));
  } else if (out.bottomGlassBorder !== undefined) {
    out.playerGlassBorder = out.bottomGlassBorder;
  }
  if (typeof obj.playerGlassSheen === 'number' && Number.isFinite(obj.playerGlassSheen)) {
    out.playerGlassSheen = Math.max(0, Math.min(150, Math.round(obj.playerGlassSheen)));
  } else if (out.bottomGlassSheen !== undefined) {
    out.playerGlassSheen = out.bottomGlassSheen;
  }
  if (typeof obj.playerGlassSaturation === 'number' && Number.isFinite(obj.playerGlassSaturation)) {
    out.playerGlassSaturation = Math.max(40, Math.min(240, Math.round(obj.playerGlassSaturation)));
  } else if (out.bottomGlassSaturation !== undefined) {
    out.playerGlassSaturation = out.bottomGlassSaturation;
  }
  if (typeof obj.playerGlassFrost === 'number' && Number.isFinite(obj.playerGlassFrost)) {
    out.playerGlassFrost = Math.max(0, Math.min(100, Math.round(obj.playerGlassFrost)));
  } else if (out.bottomGlassFrost !== undefined) {
    out.playerGlassFrost = out.bottomGlassFrost;
  }
  if (typeof obj.playerGlassNoise === 'number' && Number.isFinite(obj.playerGlassNoise)) {
    out.playerGlassNoise = Math.max(0, Math.min(100, Math.round(obj.playerGlassNoise)));
  } else if (out.bottomGlassNoise !== undefined) {
    out.playerGlassNoise = out.bottomGlassNoise;
  }
  if (typeof obj.playerGlassBrightness === 'number' && Number.isFinite(obj.playerGlassBrightness)) {
    out.playerGlassBrightness = Math.max(70, Math.min(130, Math.round(obj.playerGlassBrightness)));
  } else if (out.bottomGlassBrightness !== undefined) {
    out.playerGlassBrightness = out.bottomGlassBrightness;
  }
  if (typeof obj.playerGlassContrast === 'number' && Number.isFinite(obj.playerGlassContrast)) {
    out.playerGlassContrast = Math.max(60, Math.min(120, Math.round(obj.playerGlassContrast)));
  } else if (out.bottomGlassContrast !== undefined) {
    out.playerGlassContrast = out.bottomGlassContrast;
  }
  if (typeof obj.floatingMobileChrome === 'boolean') {
    out.floatingMobileChrome = obj.floatingMobileChrome;
  }
  if (isValidFloatingMobileChromeShape(obj.floatingMobileChromeShape)) {
    out.floatingMobileChromeShape = obj.floatingMobileChromeShape;
  }
  if (typeof obj.floatingMobileChromeCompact === 'boolean') {
    out.floatingMobileChromeCompact = obj.floatingMobileChromeCompact;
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
  const merged: ThemeStyleSettings = {
    ...fallback,
    ...override,
  };
  merged.borderOverrides = pruneBorderOverrides(merged.borderOverrides, merged);
  merged.shadowOverrides = pruneShadowOverrides(merged.shadowOverrides, merged);
  return merged;
}

export function resolveEffectiveThemeStyle(
  globalStyle?: ThemeStyleSettings | null,
  customOverride?: ThemeStyleOverride | null
): ThemeStyleSettings {
  const base = globalStyle ? normalizeThemeStyle(globalStyle) : DEFAULT_THEME_STYLE;
  if (!customOverride) return base;
  const normalizedOverride = normalizeThemeStyleOverride(customOverride);
  if (!normalizedOverride) return base;
  const merged: ThemeStyleSettings = {
    ...base,
    ...normalizedOverride,
  };
  merged.borderOverrides = pruneBorderOverrides(merged.borderOverrides, merged);
  merged.shadowOverrides = pruneShadowOverrides(merged.shadowOverrides, merged);
  return merged;
}

export function isDefaultThemeStyle(style: ThemeStyleSettings): boolean {
  return (
    style.borders === DEFAULT_THEME_STYLE.borders &&
    style.borderStrength === DEFAULT_THEME_STYLE.borderStrength &&
    Object.keys(style.borderOverrides).length === 0 &&
    style.shadows === DEFAULT_THEME_STYLE.shadows &&
    style.shadowStrength === DEFAULT_THEME_STYLE.shadowStrength &&
    style.shadowTint === DEFAULT_THEME_STYLE.shadowTint &&
    Object.keys(style.shadowOverrides).length === 0 &&
    style.radius === DEFAULT_THEME_STYLE.radius &&
    style.ambientGlow === DEFAULT_THEME_STYLE.ambientGlow &&
    style.pageAmbientBackdrop === DEFAULT_THEME_STYLE.pageAmbientBackdrop &&
    style.pageAmbientIntensity === DEFAULT_THEME_STYLE.pageAmbientIntensity &&
    style.pageAmbientSize === DEFAULT_THEME_STYLE.pageAmbientSize &&
    style.pageAmbientPosition === DEFAULT_THEME_STYLE.pageAmbientPosition &&
    style.chromeStyle === DEFAULT_THEME_STYLE.chromeStyle &&
    style.headerChromeStyle === DEFAULT_THEME_STYLE.headerChromeStyle &&
    style.playerChromeStyle === DEFAULT_THEME_STYLE.playerChromeStyle &&
    style.bottomChromeStyle === DEFAULT_THEME_STYLE.bottomChromeStyle &&
    style.classicTopHeaderBackdrop === DEFAULT_THEME_STYLE.classicTopHeaderBackdrop &&
    style.classicTopHeaderBorder === DEFAULT_THEME_STYLE.classicTopHeaderBorder &&
    style.classicStickyHeaderBackdrop === DEFAULT_THEME_STYLE.classicStickyHeaderBackdrop &&
    style.classicStickyHeaderBorder === DEFAULT_THEME_STYLE.classicStickyHeaderBorder &&
    style.classicStickyHeaderShadow === DEFAULT_THEME_STYLE.classicStickyHeaderShadow &&
    style.classicPlayerBackdrop === DEFAULT_THEME_STYLE.classicPlayerBackdrop &&
    style.playerShadow === DEFAULT_THEME_STYLE.playerShadow &&
    style.classicBottomBackdrop === DEFAULT_THEME_STYLE.classicBottomBackdrop &&
    style.navMenuBorder === DEFAULT_THEME_STYLE.navMenuBorder &&
    style.headerGlassOpacity === DEFAULT_THEME_STYLE.headerGlassOpacity &&
    style.headerGlassBlur === DEFAULT_THEME_STYLE.headerGlassBlur &&
    style.headerGlassBorder === DEFAULT_THEME_STYLE.headerGlassBorder &&
    style.headerGlassSheen === DEFAULT_THEME_STYLE.headerGlassSheen &&
    style.headerGlassSaturation === DEFAULT_THEME_STYLE.headerGlassSaturation &&
    style.headerGlassFrost === DEFAULT_THEME_STYLE.headerGlassFrost &&
    style.headerGlassNoise === DEFAULT_THEME_STYLE.headerGlassNoise &&
    style.headerGlassBrightness === DEFAULT_THEME_STYLE.headerGlassBrightness &&
    style.headerGlassContrast === DEFAULT_THEME_STYLE.headerGlassContrast &&
    style.headerGlassPill === DEFAULT_THEME_STYLE.headerGlassPill &&
    style.bottomGlassOpacity === DEFAULT_THEME_STYLE.bottomGlassOpacity &&
    style.bottomGlassBlur === DEFAULT_THEME_STYLE.bottomGlassBlur &&
    style.bottomGlassBorder === DEFAULT_THEME_STYLE.bottomGlassBorder &&
    style.bottomGlassSheen === DEFAULT_THEME_STYLE.bottomGlassSheen &&
    style.bottomGlassSaturation === DEFAULT_THEME_STYLE.bottomGlassSaturation &&
    style.bottomGlassFrost === DEFAULT_THEME_STYLE.bottomGlassFrost &&
    style.bottomGlassNoise === DEFAULT_THEME_STYLE.bottomGlassNoise &&
    style.bottomGlassBrightness === DEFAULT_THEME_STYLE.bottomGlassBrightness &&
    style.bottomGlassContrast === DEFAULT_THEME_STYLE.bottomGlassContrast &&
    style.playerGlassOpacity === DEFAULT_THEME_STYLE.playerGlassOpacity &&
    style.playerGlassBlur === DEFAULT_THEME_STYLE.playerGlassBlur &&
    style.playerGlassBorder === DEFAULT_THEME_STYLE.playerGlassBorder &&
    style.playerGlassSheen === DEFAULT_THEME_STYLE.playerGlassSheen &&
    style.playerGlassSaturation === DEFAULT_THEME_STYLE.playerGlassSaturation &&
    style.playerGlassFrost === DEFAULT_THEME_STYLE.playerGlassFrost &&
    style.playerGlassNoise === DEFAULT_THEME_STYLE.playerGlassNoise &&
    style.playerGlassBrightness === DEFAULT_THEME_STYLE.playerGlassBrightness &&
    style.playerGlassContrast === DEFAULT_THEME_STYLE.playerGlassContrast &&
    style.floatingMobileChrome === DEFAULT_THEME_STYLE.floatingMobileChrome &&
    style.floatingMobileChromeShape === DEFAULT_THEME_STYLE.floatingMobileChromeShape &&
    style.floatingMobileChromeCompact === DEFAULT_THEME_STYLE.floatingMobileChromeCompact &&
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
  '--header-glass-frost',
  '--header-glass-noise',
  '--header-glass-brightness-scale',
  '--header-glass-contrast',
  '--bottom-glass-opacity',
  '--bottom-glass-blur',
  '--bottom-glass-border',
  '--bottom-glass-sheen',
  '--bottom-glass-saturation',
  '--bottom-glass-frost',
  '--bottom-glass-noise',
  '--bottom-glass-brightness-scale',
  '--bottom-glass-contrast',
  '--player-glass-opacity',
  '--player-glass-blur',
  '--player-glass-border',
  '--player-glass-sheen',
  '--player-glass-saturation',
  '--player-glass-frost',
  '--player-glass-noise',
  '--player-glass-brightness-scale',
  '--player-glass-contrast',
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
  const getComponentBorderStrength = (preset: ComponentBorderPreset): number => {
    if (preset === 'none') return 0;
    if (preset === 'subtle') {
      return style.borders === 'subtle' ? style.borderStrength : BORDER_PRESET_STRENGTH.subtle;
    }
    return style.borders === 'default' ? style.borderStrength : BORDER_PRESET_STRENGTH.default;
  };
  const cardBorder = resolveComponentBorder(style, 'cards');
  const cardBorderStrength = getComponentBorderStrength(cardBorder);

  if (cardBorder === 'none' || cardBorderStrength <= 0) {
    vars['--theme-card-rim'] = 'none';
    vars['--theme-card-rim-hover'] = 'none';
  } else if (cardBorder === 'subtle' || cardBorderStrength !== 100) {
    const strengthFactor = Math.max(0, Math.min(1.5, cardBorderStrength / 100));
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
  const makeEdgeRing = (key: BorderComponentKey): string => {
    const mode = resolveComponentBorder(style, key);
    const strength = getComponentBorderStrength(mode);
    if (mode === 'none' || strength <= 0) return '';
    return `, 0 0 0 1px rgba(${rimRgb}, ${fmtAlpha((isLight ? 0.06 : 0.08) * Math.min(1.2, strength / 100))})`;
  };
  const sheetEdge =
    resolveComponentBorder(style, 'panels') === 'none'
      ? ''
      : `, inset 0 1px 0 rgba(${isLight ? '255, 255, 255' : '255, 255, 255'}, ${fmtAlpha(isLight ? 0.7 : 0.07)})`;

  const resolveShadowMetrics = (
    preset: ShadowStylePreset,
    rawStrength: number,
    tint: ShadowTintMode
  ) => {
    const strength = preset === 'none' ? 0 : Math.max(0, Math.min(2, rawStrength / 100));
    if (strength <= 0) return null;
    const isTinted = tint !== 'default';
    const [r, g, b] = isTinted
      ? parseRgb(tint === 'accent' ? accentHex : tint)
      : isLight
        ? [15, 23, 42]
        : [0, 0, 0];
    const rgb = `${r}, ${g}, ${b}`;
    const sizeScale = 0.65 + 0.35 * strength;
    const tintAlphaMultiplier = isTinted ? (isLight ? 1.45 : 0.58) : 1;
    const alphaScale = strength * tintAlphaMultiplier;
    return { rgb, sizeScale, alphaScale };
  };

  const resolveCustomizedMetrics = (key: ShadowComponentKey) => {
    const resolved = resolveComponentShadow(style, key);
    if (
      resolved.shadows === 'default' &&
      resolved.shadowStrength === 100 &&
      resolved.shadowTint === 'default'
    ) {
      return { customized: false as const, metrics: null };
    }
    return {
      customized: true as const,
      metrics: resolveShadowMetrics(resolved.shadows, resolved.shadowStrength, resolved.shadowTint),
    };
  };

  // 2a. Cards
  const cardsShadow = resolveCustomizedMetrics('cards');
  if (cardsShadow.customized) {
    if (!cardsShadow.metrics) {
      vars['--theme-card-shadow'] = 'none';
      vars['--theme-card-shadow-hover'] = 'none';
    } else {
      const { rgb, sizeScale, alphaScale } = cardsShadow.metrics;
      const cardA1 = (isLight ? 0.14 : 0.72) * alphaScale;
      const cardA2 = (isLight ? 0.08 : 0.52) * alphaScale;
      const cardHoverA1 = (isLight ? 0.2 : 0.82) * alphaScale;
      const cardHoverA2 = (isLight ? 0.1 : 0.58) * alphaScale;

      vars['--theme-card-shadow'] =
        `0 ${fmtPx(10 * sizeScale)} ${fmtPx(24 * sizeScale)} ${fmtPx(-6 * sizeScale)} rgba(${rgb}, ${fmtAlpha(cardA1)}), 0 ${fmtPx(4 * sizeScale)} ${fmtPx(10 * sizeScale)} ${fmtPx(-2 * sizeScale)} rgba(${rgb}, ${fmtAlpha(cardA2)})`;
      vars['--theme-card-shadow-hover'] =
        `0 ${fmtPx(16 * sizeScale)} ${fmtPx(32 * sizeScale)} ${fmtPx(-6 * sizeScale)} rgba(${rgb}, ${fmtAlpha(cardHoverA1)}), 0 ${fmtPx(6 * sizeScale)} ${fmtPx(14 * sizeScale)} ${fmtPx(-2 * sizeScale)} rgba(${rgb}, ${fmtAlpha(cardHoverA2)})`;
    }
  }

  // 2b. Covers
  const coversShadow = resolveCustomizedMetrics('covers');
  if (coversShadow.customized) {
    if (!coversShadow.metrics) {
      vars['--theme-cover-shadow'] = 'none';
    } else {
      const { rgb, sizeScale, alphaScale } = coversShadow.metrics;
      const coverA1 = (isLight ? 0.22 : 0.82) * alphaScale;
      const coverA2 = (isLight ? 0.12 : 0.6) * alphaScale;

      vars['--theme-cover-shadow'] =
        `0 ${fmtPx(24 * sizeScale)} ${fmtPx(54 * sizeScale)} ${fmtPx(-8 * sizeScale)} rgba(${rgb}, ${fmtAlpha(coverA1)}), 0 ${fmtPx(10 * sizeScale)} ${fmtPx(24 * sizeScale)} ${fmtPx(-4 * sizeScale)} rgba(${rgb}, ${fmtAlpha(coverA2)})${makeEdgeRing('cards')}`;
    }
  }

  // 2c. Modals & dialogs
  const modalsShadow = resolveCustomizedMetrics('modals');
  if (modalsShadow.customized) {
    if (!modalsShadow.metrics) {
      vars['--theme-modal-shadow'] = 'none';
    } else {
      const { rgb, sizeScale, alphaScale } = modalsShadow.metrics;
      const modalA1 = (isLight ? 0.24 : 0.85) * alphaScale;
      const modalA2 = (isLight ? 0.12 : 0.65) * alphaScale;

      vars['--theme-modal-shadow'] =
        `0 ${fmtPx(28 * sizeScale)} ${fmtPx(62 * sizeScale)} ${fmtPx(-12 * sizeScale)} rgba(${rgb}, ${fmtAlpha(modalA1)}), 0 ${fmtPx(12 * sizeScale)} ${fmtPx(28 * sizeScale)} ${fmtPx(-8 * sizeScale)} rgba(${rgb}, ${fmtAlpha(modalA2)})${makeEdgeRing('modals')}`;
    }
  }

  // 2d. Menus, popovers & toasts
  const popoversShadow = resolveCustomizedMetrics('popovers');
  if (popoversShadow.customized) {
    if (!popoversShadow.metrics) {
      vars['--theme-popover-shadow'] = 'none';
    } else {
      const { rgb, sizeScale, alphaScale } = popoversShadow.metrics;
      const popoverA1 = (isLight ? 0.18 : 0.82) * alphaScale;
      const popoverA2 = (isLight ? 0.1 : 0.6) * alphaScale;

      vars['--theme-popover-shadow'] =
        `0 ${fmtPx(20 * sizeScale)} ${fmtPx(44 * sizeScale)} ${fmtPx(-8 * sizeScale)} rgba(${rgb}, ${fmtAlpha(popoverA1)}), 0 ${fmtPx(8 * sizeScale)} ${fmtPx(18 * sizeScale)} ${fmtPx(-4 * sizeScale)} rgba(${rgb}, ${fmtAlpha(popoverA2)})${makeEdgeRing('popovers')}`;
    }
  }

  // 2e. Player & sheets
  const sheetsShadow = resolveCustomizedMetrics('sheets');
  if (sheetsShadow.customized) {
    if (!sheetsShadow.metrics) {
      vars['--theme-sheet-shadow'] = 'none';
    } else {
      const { rgb, sizeScale, alphaScale } = sheetsShadow.metrics;
      const sheetA1 = (isLight ? 0.1 : 0.78) * alphaScale;

      vars['--theme-sheet-shadow'] =
        `0 ${fmtPx(-14 * sizeScale)} ${fmtPx(36 * sizeScale)} ${fmtPx(-4 * sizeScale)} rgba(${rgb}, ${fmtAlpha(sheetA1)})${sheetEdge}`;
    }
  }

  // 2f. Toolbars & headers
  const toolbarsShadow = resolveCustomizedMetrics('toolbars');
  if (toolbarsShadow.customized) {
    if (!toolbarsShadow.metrics) {
      vars['--theme-toolbar-shadow'] = 'none';
    } else {
      const { rgb, sizeScale, alphaScale } = toolbarsShadow.metrics;
      const toolbarA1 = (isLight ? 0.1 : 0.65) * alphaScale;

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
      `${Math.max(0, Math.min(56, Math.round(style.headerGlassBlur)))}px`;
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
      `${Math.max(40, Math.min(240, Math.round(style.headerGlassSaturation)))}%`;
  }
  if (style.headerGlassFrost !== DEFAULT_THEME_STYLE.headerGlassFrost) {
    vars['--header-glass-frost'] =
      `${Math.max(0, Math.min(100, Math.round(style.headerGlassFrost)))}%`;
  }
  if (style.headerGlassNoise !== DEFAULT_THEME_STYLE.headerGlassNoise) {
    const scaled = Math.max(0, Math.min(1, style.headerGlassNoise / 100));
    vars['--header-glass-noise'] = scaled.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }
  if (style.headerGlassBrightness !== DEFAULT_THEME_STYLE.headerGlassBrightness) {
    const scaled = Math.max(0.7, Math.min(1.3, style.headerGlassBrightness / 100));
    vars['--header-glass-brightness-scale'] = scaled
      .toFixed(3)
      .replace(/0+$/, '')
      .replace(/\.$/, '');
  }
  if (style.headerGlassContrast !== DEFAULT_THEME_STYLE.headerGlassContrast) {
    vars['--header-glass-contrast'] =
      `${Math.max(60, Math.min(120, Math.round(style.headerGlassContrast)))}%`;
  }

  // 6. Bottom menu bar glass styling
  if (style.bottomGlassOpacity !== DEFAULT_THEME_STYLE.bottomGlassOpacity) {
    vars['--bottom-glass-opacity'] =
      `${Math.max(0, Math.min(100, Math.round(style.bottomGlassOpacity)))}%`;
  }
  if (style.bottomGlassBlur !== DEFAULT_THEME_STYLE.bottomGlassBlur) {
    vars['--bottom-glass-blur'] =
      `${Math.max(0, Math.min(56, Math.round(style.bottomGlassBlur)))}px`;
  }
  if (style.bottomGlassBorder !== DEFAULT_THEME_STYLE.bottomGlassBorder) {
    vars['--bottom-glass-border'] =
      `${Math.max(0, Math.min(100, Math.round(style.bottomGlassBorder)))}%`;
  }
  if (style.bottomGlassSheen !== DEFAULT_THEME_STYLE.bottomGlassSheen) {
    const scaled = Math.max(0, Math.min(1.5, style.bottomGlassSheen / 100));
    vars['--bottom-glass-sheen'] = scaled.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }
  if (style.bottomGlassSaturation !== DEFAULT_THEME_STYLE.bottomGlassSaturation) {
    vars['--bottom-glass-saturation'] =
      `${Math.max(40, Math.min(240, Math.round(style.bottomGlassSaturation)))}%`;
  }
  if (style.bottomGlassFrost !== DEFAULT_THEME_STYLE.bottomGlassFrost) {
    vars['--bottom-glass-frost'] =
      `${Math.max(0, Math.min(100, Math.round(style.bottomGlassFrost)))}%`;
  }
  if (style.bottomGlassNoise !== DEFAULT_THEME_STYLE.bottomGlassNoise) {
    const scaled = Math.max(0, Math.min(1, style.bottomGlassNoise / 100));
    vars['--bottom-glass-noise'] = scaled.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }
  if (style.bottomGlassBrightness !== DEFAULT_THEME_STYLE.bottomGlassBrightness) {
    const scaled = Math.max(0.7, Math.min(1.3, style.bottomGlassBrightness / 100));
    vars['--bottom-glass-brightness-scale'] = scaled
      .toFixed(3)
      .replace(/0+$/, '')
      .replace(/\.$/, '');
  }
  if (style.bottomGlassContrast !== DEFAULT_THEME_STYLE.bottomGlassContrast) {
    vars['--bottom-glass-contrast'] =
      `${Math.max(60, Math.min(120, Math.round(style.bottomGlassContrast)))}%`;
  }

  // 7. Player bar & mini-player glass styling
  if (style.playerGlassOpacity !== DEFAULT_THEME_STYLE.playerGlassOpacity) {
    vars['--player-glass-opacity'] =
      `${Math.max(0, Math.min(100, Math.round(style.playerGlassOpacity)))}%`;
  }
  if (style.playerGlassBlur !== DEFAULT_THEME_STYLE.playerGlassBlur) {
    vars['--player-glass-blur'] =
      `${Math.max(0, Math.min(56, Math.round(style.playerGlassBlur)))}px`;
  }
  if (style.playerGlassBorder !== DEFAULT_THEME_STYLE.playerGlassBorder) {
    vars['--player-glass-border'] =
      `${Math.max(0, Math.min(100, Math.round(style.playerGlassBorder)))}%`;
  }
  if (style.playerGlassSheen !== DEFAULT_THEME_STYLE.playerGlassSheen) {
    const scaled = Math.max(0, Math.min(1.5, style.playerGlassSheen / 100));
    vars['--player-glass-sheen'] = scaled.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }
  if (style.playerGlassSaturation !== DEFAULT_THEME_STYLE.playerGlassSaturation) {
    vars['--player-glass-saturation'] =
      `${Math.max(40, Math.min(240, Math.round(style.playerGlassSaturation)))}%`;
  }
  if (style.playerGlassFrost !== DEFAULT_THEME_STYLE.playerGlassFrost) {
    vars['--player-glass-frost'] =
      `${Math.max(0, Math.min(100, Math.round(style.playerGlassFrost)))}%`;
  }
  if (style.playerGlassNoise !== DEFAULT_THEME_STYLE.playerGlassNoise) {
    const scaled = Math.max(0, Math.min(1, style.playerGlassNoise / 100));
    vars['--player-glass-noise'] = scaled.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }
  if (style.playerGlassBrightness !== DEFAULT_THEME_STYLE.playerGlassBrightness) {
    const scaled = Math.max(0.7, Math.min(1.3, style.playerGlassBrightness / 100));
    vars['--player-glass-brightness-scale'] = scaled
      .toFixed(3)
      .replace(/0+$/, '')
      .replace(/\.$/, '');
  }
  if (style.playerGlassContrast !== DEFAULT_THEME_STYLE.playerGlassContrast) {
    vars['--player-glass-contrast'] =
      `${Math.max(60, Math.min(120, Math.round(style.playerGlassContrast)))}%`;
  }

  return vars;
}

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
