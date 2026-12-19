import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { type UserPreference, userPreferences } from '../db/schema';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import {
  BorderStylePresetSchema,
  BuiltinVisualThemeSchema,
  ChameleonModeSchema,
  BarBackdropModeSchema,
  ChromeStylePresetSchema,
  ComponentBorderPresetSchema,
  HeaderBackdropModeSchema,
  SectionChromeStyleSchema,
  FloatingMobileChromeShapeSchema,
  CustomSearchLinkSchema,
  SearchLinkLayoutItemSchema,
  EqBandsSchema,
  EqPresetSchema,
  ErrorSchema,
  HomeSectionItemSchema,
  PlayerPreferencesSchema,
  RadiusStylePresetSchema,
  SavedCustomVisualThemeSchema,
  ShadowStylePresetSchema,
  ShakeIntensitySchema,
  ShakeResetWindowSecSchema,
  SingleTonePresetSchema,
  SurfaceEffectPresetSchema,
  ThemeStyleOverrideSchema,
  type ThemeStyleSchema,
  TonePresetSchema,
  VisualThemeSchema,
} from './schemas';

export type TonePreset = z.infer<typeof TonePresetSchema>;
export type SingleTonePreset = z.infer<typeof SingleTonePresetSchema>;
export type VisualTheme = z.infer<typeof VisualThemeSchema>;
export type SavedCustomVisualTheme = z.infer<typeof SavedCustomVisualThemeSchema>;
export type ThemeStyle = z.infer<typeof ThemeStyleSchema>;
export type ThemeStyleOverride = z.infer<typeof ThemeStyleOverrideSchema>;
export type EqPreset = z.infer<typeof EqPresetSchema>;
export type CustomSearchLink = z.infer<typeof CustomSearchLinkSchema>;
export type SearchLinkLayoutItem = z.infer<typeof SearchLinkLayoutItemSchema>;
export type HomeSectionItem = z.infer<typeof HomeSectionItemSchema>;

const VALID_TONE_PRESETS = new Set<string>(TonePresetSchema.options);
const VALID_SINGLE_TONE_PRESETS = new Set<string>(SingleTonePresetSchema.options);
const VALID_BUILTIN_VISUAL_THEMES = new Set<string>(BuiltinVisualThemeSchema.options);
const CUSTOM_THEME_ID_RE = /^custom:[a-zA-Z0-9_-]{1,64}$/;
const MAX_CUSTOM_THEMES = 20;
const VALID_EQ_PRESETS = new Set<string>(EqPresetSchema.options);
const DEFAULT_EQ_BANDS: number[] = [0, 0, 0, 0, 0];
const DEFAULT_CUSTOM_SEARCH_LINKS: CustomSearchLink[] = [];
const DEFAULT_CUSTOM_THEMES: SavedCustomVisualTheme[] = [];
const BORDER_PRESET_STRENGTH: Record<z.infer<typeof BorderStylePresetSchema>, number> = {
  none: 0,
  minimal: 100,
  subtle: 50,
  default: 100,
};
const SHADOW_PRESET_STRENGTH: Record<z.infer<typeof ShadowStylePresetSchema>, number> = {
  none: 0,
  subtle: 45,
  default: 100,
  dramatic: 165,
};
const BORDER_COMPONENT_KEYS = [
  'cards',
  'panels',
  'inputs',
  'modals',
  'popovers',
  'headers',
  'sidebar',
] as const;
type BorderComponentKey = (typeof BORDER_COMPONENT_KEYS)[number];
type ComponentBorderPreset = z.infer<typeof ComponentBorderPresetSchema>;
type BorderComponentOverrides = Partial<Record<BorderComponentKey, ComponentBorderPreset>>;

const SHADOW_COMPONENT_KEYS = [
  'cards',
  'covers',
  'modals',
  'popovers',
  'sheets',
  'toolbars',
] as const;
type ShadowComponentKey = (typeof SHADOW_COMPONENT_KEYS)[number];
type ComponentShadowOverride = {
  shadows?: z.infer<typeof ShadowStylePresetSchema>;
  shadowStrength?: number;
  shadowTint?: string;
};
type ShadowComponentOverrides = Partial<Record<ShadowComponentKey, ComponentShadowOverride>>;

const DEFAULT_THEME_STYLE: ThemeStyle = {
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
const MAX_CUSTOM_SEARCH_LINKS = 10;
const MAX_SEARCH_LINKS_LAYOUT_ITEMS = 30;
const VALID_SEARCH_LINK_PRESETS = new Set<string>([
  'audible',
  'goodreads',
  'storygraph',
  'hardcover',
  'amazon',
]);
const MAX_HOME_LAYOUT_ITEMS = 60;
const VALID_HOME_BUILTIN_SECTIONS = new Set<string>([
  'hero',
  'listening_pulse',
  'more_in_progress',
  'up_next_series',
  'recently_added',
  'recently_released',
  'upcoming_releases',
  'series',
  'short_listens',
  'recently_finished',
]);
export const HOME_ALL_LIBRARIES_SECTION_IDS = new Set<string>([
  'more_in_progress',
  'up_next_series',
  'recently_added',
  'recently_released',
  'upcoming_releases',
]);
const HOME_COLLECTION_SECTION_RE = /^collection:[a-zA-Z0-9_-]{1,100}$/;

function normalizeHomeLayout(raw: unknown): HomeSectionItem[] | null {
  if (raw === null || raw === undefined) return null;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'null') return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;
  const seen = new Set<string>();
  const result: HomeSectionItem[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id || seen.has(id)) continue;
    if (!VALID_HOME_BUILTIN_SECTIONS.has(id) && !HOME_COLLECTION_SECTION_RE.test(id)) continue;
    seen.add(id);
    const entry: HomeSectionItem = {
      id,
      visible: typeof rec.visible === 'boolean' ? rec.visible : true,
    };
    if (HOME_ALL_LIBRARIES_SECTION_IDS.has(id) && rec.allLibraries === true) {
      entry.allLibraries = true;
    }
    result.push(entry);
    if (result.length >= MAX_HOME_LAYOUT_ITEMS) break;
  }
  return result.length > 0 ? result : null;
}

const DEFAULT_PLAYER_PREFERENCES = {
  useChapterTrack: true,
  showChapterSkipButtons: false,
  rewindSec: 15,
  forwardSec: 15,
  longRewindSec: 300,
  longForwardSec: 300,
  smartRewindEnabled: false,
  smartRewindMaxSec: 30,
  shakeToResetSleepTimer: false,
  shakeToResetIntensity: 50,
  shakeToResetWindowSec: 0,
  sleepTimerResetToneEnabled: true,
  sleepTimerResetTonePreset: 'soft_chime' as TonePreset,
  sleepTimerResetToneLoudness: null as number | null,
  sleepTimerResetToneDuckPercent: 0,
  sleepTimerWarningToneEnabled: false,
  sleepTimerWarningLeadSec: 30,
  sleepTimerWarningTonePreset: 'soft_chime' as TonePreset,
  sleepTimerWarningToneLoudness: null as number | null,
  sleepTimerWarningToneDuckPercent: 0,
  sleepTimerFadeOutEnabled: false,
  sleepTimerFadeOutSec: 30,
  headsetRewindToneEnabled: false,
  headsetRewindTonePreset: 'soft_ping' as SingleTonePreset,
  headsetRewindToneLoudness: null as number | null,
  headsetRewindToneDuckPercent: 0,
  pageTransitionMs: 0,
  theme: 'warm-stone' as VisualTheme,
  customThemes: [...DEFAULT_CUSTOM_THEMES],
  favoriteThemes: [] as VisualTheme[],
  themeStyle: { ...DEFAULT_THEME_STYLE },
  androidTheme: null as VisualTheme | null,
  androidThemeStyle: null as typeof DEFAULT_THEME_STYLE | null,
  eqPreset: 'off' as EqPreset,
  eqBands: [...DEFAULT_EQ_BANDS],
  defaultPlaybackRate: 1,
  defaultVolumeBoostDb: 0,
  autoNormalizeEnabled: true,
  drcEnabled: false,
  customSearchLinks: [...DEFAULT_CUSTOM_SEARCH_LINKS],
  searchLinksLayout: null as SearchLinkLayoutItem[] | null,
  searchAllLibraries: false,
  dailyGoalMinutes: 30,
  annualBooksGoal: 0,
  homeLayout: null as HomeSectionItem[] | null,
};

function normalizeShakeIntensity(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.min(100, Math.round(raw)));
  }
  return DEFAULT_PLAYER_PREFERENCES.shakeToResetIntensity;
}

function normalizeTonePreset(raw: unknown): TonePreset {
  if (typeof raw === 'string' && VALID_TONE_PRESETS.has(raw)) {
    return raw as TonePreset;
  }
  return 'soft_chime';
}

function normalizeSingleTonePreset(raw: unknown): SingleTonePreset {
  if (typeof raw === 'string' && VALID_SINGLE_TONE_PRESETS.has(raw)) {
    return raw as SingleTonePreset;
  }
  return 'soft_ping';
}

function normalizeOptionalToneLoudness(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

function normalizeToneDuckPercent(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(raw)));
}

function normalizeShakeWindowSec(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PLAYER_PREFERENCES.shakeToResetWindowSec;
  }
  const rounded = Math.round(raw);
  if (rounded <= 0) return 0;
  return Math.max(5, Math.min(3600, rounded));
}

function normalizeWarningLeadSec(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningLeadSec;
  }
  return Math.max(5, Math.min(3600, Math.round(raw)));
}

function normalizeFadeOutSec(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PLAYER_PREFERENCES.sleepTimerFadeOutSec;
  }
  return Math.max(5, Math.min(300, Math.round(raw)));
}

function normalizePageTransitionMs(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PLAYER_PREFERENCES.pageTransitionMs;
  }
  return Math.max(0, Math.min(2000, Math.round(raw)));
}

const MAX_FAVORITE_THEMES = 200;

function normalizeTheme(raw: unknown): VisualTheme {
  if (
    typeof raw === 'string' &&
    (VALID_BUILTIN_VISUAL_THEMES.has(raw) || CUSTOM_THEME_ID_RE.test(raw))
  ) {
    return raw as VisualTheme;
  }
  return DEFAULT_PLAYER_PREFERENCES.theme;
}

function normalizeFavoriteThemes(raw: unknown): VisualTheme[] {
  let parsed: unknown = raw;
  if (typeof parsed === 'string') {
    const trimmed = parsed.trim();
    if (!trimmed || trimmed === 'null') return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: VisualTheme[] = [];
  for (const item of parsed) {
    if (
      typeof item !== 'string' ||
      seen.has(item) ||
      (!VALID_BUILTIN_VISUAL_THEMES.has(item) && !CUSTOM_THEME_ID_RE.test(item))
    ) {
      continue;
    }
    seen.add(item);
    out.push(item as VisualTheme);
    if (out.length >= MAX_FAVORITE_THEMES) break;
  }
  return out;
}

function getMasterDefaultComponentBorder(
  masterPreset: z.infer<typeof BorderStylePresetSchema>,
  key: BorderComponentKey
): ComponentBorderPreset {
  if (masterPreset === 'none') return 'none';
  if (masterPreset === 'default') return 'default';
  if (masterPreset === 'minimal') {
    return key === 'inputs' || key === 'modals' || key === 'popovers' ? 'default' : 'none';
  }
  return key === 'headers' || key === 'sidebar' ? 'none' : 'subtle';
}

function pruneBorderOverrides(
  overrides: BorderComponentOverrides | null | undefined,
  master: {
    borders: z.infer<typeof BorderStylePresetSchema>;
    borderStrength: number;
  }
): BorderComponentOverrides {
  if (!overrides || typeof overrides !== 'object') return {};
  const effectiveMaster: z.infer<typeof BorderStylePresetSchema> =
    master.borderStrength <= 0 ? 'none' : master.borders;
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

function applyBorderOverridesPatch(
  existingOverrides: BorderComponentOverrides | null | undefined,
  patch: ThemeStyleOverride
): BorderComponentOverrides {
  if (patch.borderOverrides !== undefined) {
    return patch.borderOverrides === null ? {} : patch.borderOverrides;
  }
  return existingOverrides ?? {};
}

function normalizeShadowTint(raw: unknown): ThemeStyle['shadowTint'] | undefined {
  if (raw === 'default' || raw === 'accent') return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  }
  return undefined;
}

function normalizeComponentShadowOverride(raw: unknown): ComponentShadowOverride | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: ComponentShadowOverride = {};
  const shadows = ShadowStylePresetSchema.safeParse(obj.shadows);
  if (shadows.success) {
    out.shadows = shadows.data;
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

function pruneShadowOverrides(
  overrides: ShadowComponentOverrides | null | undefined,
  master: {
    shadows: z.infer<typeof ShadowStylePresetSchema>;
    shadowStrength: number;
    shadowTint: string;
  }
): ShadowComponentOverrides {
  if (!overrides || typeof overrides !== 'object') return {};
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

function applyShadowOverridesPatch(
  existingOverrides: ShadowComponentOverrides | null | undefined,
  patch: ThemeStyleOverride
): ShadowComponentOverrides {
  if (patch.shadowOverrides !== undefined) {
    return patch.shadowOverrides === null ? {} : patch.shadowOverrides;
  }
  const legacyBook = normalizeComponentShadowOverride({
    shadows: patch.bookShadows,
    shadowStrength: patch.bookShadowStrength,
    shadowTint: patch.bookShadowTint,
  });
  if (legacyBook) {
    const base = existingOverrides ?? {};
    return {
      ...base,
      cards: { ...base.cards, ...legacyBook },
      covers: { ...base.covers, ...legacyBook },
    };
  }
  return existingOverrides ?? {};
}

function normalizeThemeStyleOverride(raw: unknown): ThemeStyleOverride | undefined {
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
  const borders = BorderStylePresetSchema.safeParse(obj.borders);
  if (borders.success) {
    out.borders = borders.data;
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
        const parsedPreset = ComponentBorderPresetSchema.safeParse(rawOverrides[key]);
        if (parsedPreset.success) {
          cleaned[key] = parsedPreset.data;
        }
      }
      out.borderOverrides = cleaned;
    }
  }
  const shadows = ShadowStylePresetSchema.safeParse(obj.shadows);
  if (shadows.success) {
    out.shadows = shadows.data;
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
  const radius = RadiusStylePresetSchema.safeParse(obj.radius);
  if (radius.success) {
    out.radius = radius.data;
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
  const chromeStyle = ChromeStylePresetSchema.safeParse(obj.chromeStyle);
  if (chromeStyle.success) {
    out.chromeStyle = chromeStyle.data;
  }
  const headerChromeStyle = SectionChromeStyleSchema.safeParse(obj.headerChromeStyle);
  if (headerChromeStyle.success) {
    if (headerChromeStyle.data === 'solid') {
      out.headerChromeStyle = 'classic';
      out.classicTopHeaderBackdrop = 'solid';
      out.classicStickyHeaderBackdrop = 'solid';
    } else {
      out.headerChromeStyle = headerChromeStyle.data;
    }
  } else if (out.chromeStyle === 'classic') {
    out.headerChromeStyle = 'classic';
  }
  const playerChromeStyle = SectionChromeStyleSchema.safeParse(obj.playerChromeStyle);
  if (playerChromeStyle.success) {
    if (playerChromeStyle.data === 'solid') {
      out.playerChromeStyle = 'classic';
      out.classicPlayerBackdrop = 'solid';
    } else {
      out.playerChromeStyle = playerChromeStyle.data;
    }
  } else if (out.chromeStyle === 'classic') {
    out.playerChromeStyle = 'classic';
  }
  const bottomChromeStyle = SectionChromeStyleSchema.safeParse(obj.bottomChromeStyle);
  if (bottomChromeStyle.success) {
    if (bottomChromeStyle.data === 'solid') {
      out.bottomChromeStyle = 'classic';
      out.classicBottomBackdrop = 'solid';
    } else {
      out.bottomChromeStyle = bottomChromeStyle.data;
    }
  } else if (out.chromeStyle === 'classic') {
    out.bottomChromeStyle = 'classic';
  }
  const classicTopHeaderBackdrop = HeaderBackdropModeSchema.safeParse(obj.classicTopHeaderBackdrop);
  if (classicTopHeaderBackdrop.success) {
    out.classicTopHeaderBackdrop = classicTopHeaderBackdrop.data;
  }
  if (typeof obj.classicTopHeaderBorder === 'boolean') {
    out.classicTopHeaderBorder = obj.classicTopHeaderBorder;
  }
  const classicStickyHeaderBackdrop = HeaderBackdropModeSchema.safeParse(
    obj.classicStickyHeaderBackdrop
  );
  if (classicStickyHeaderBackdrop.success) {
    out.classicStickyHeaderBackdrop = classicStickyHeaderBackdrop.data;
  }
  if (typeof obj.classicStickyHeaderBorder === 'boolean') {
    out.classicStickyHeaderBorder = obj.classicStickyHeaderBorder;
  }
  if (typeof obj.classicStickyHeaderShadow === 'boolean') {
    out.classicStickyHeaderShadow = obj.classicStickyHeaderShadow;
  }
  const classicPlayerBackdrop = BarBackdropModeSchema.safeParse(obj.classicPlayerBackdrop);
  if (classicPlayerBackdrop.success) {
    out.classicPlayerBackdrop = classicPlayerBackdrop.data;
  }
  if (typeof obj.playerShadow === 'boolean') {
    out.playerShadow = obj.playerShadow;
  }
  const classicBottomBackdrop = HeaderBackdropModeSchema.safeParse(obj.classicBottomBackdrop);
  if (classicBottomBackdrop.success) {
    out.classicBottomBackdrop = classicBottomBackdrop.data;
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
  const floatingMobileChromeShape = FloatingMobileChromeShapeSchema.safeParse(
    obj.floatingMobileChromeShape
  );
  if (floatingMobileChromeShape.success) {
    out.floatingMobileChromeShape = floatingMobileChromeShape.data;
  }
  if (typeof obj.floatingMobileChromeCompact === 'boolean') {
    out.floatingMobileChromeCompact = obj.floatingMobileChromeCompact;
  }
  const surfaceEffect = SurfaceEffectPresetSchema.safeParse(obj.surfaceEffect);
  if (surfaceEffect.success) {
    out.surfaceEffect = surfaceEffect.data;
  }
  if (typeof obj.surfaceEffectStrength === 'number' && Number.isFinite(obj.surfaceEffectStrength)) {
    out.surfaceEffectStrength = Math.max(0, Math.min(150, Math.round(obj.surfaceEffectStrength)));
  }
  const chameleonMode = ChameleonModeSchema.safeParse(obj.chameleonMode);
  if (chameleonMode.success) {
    out.chameleonMode = chameleonMode.data;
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

function normalizeThemeStyle(raw: unknown): ThemeStyle {
  const override = normalizeThemeStyleOverride(raw);
  const merged: ThemeStyle = {
    ...DEFAULT_THEME_STYLE,
    ...override,
  };
  merged.borderOverrides = pruneBorderOverrides(merged.borderOverrides, merged);
  merged.shadowOverrides = pruneShadowOverrides(merged.shadowOverrides, merged);
  return merged;
}

function normalizeCustomThemes(raw: unknown): SavedCustomVisualTheme[] {
  let items: unknown = raw;
  if (typeof items === 'string') {
    const trimmed = items.trim();
    if (!trimmed) return [];
    try {
      items = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(items)) return [];

  const result: SavedCustomVisualTheme[] = [];
  const seenIds = new Set<string>();
  for (const entry of items) {
    const parsed = SavedCustomVisualThemeSchema.safeParse(entry);
    if (!parsed.success) continue;
    const d = parsed.data;
    if (seenIds.has(d.id)) continue;
    seenIds.add(d.id);
    const normalizedStyle = normalizeThemeStyleOverride(d.style);
    result.push({
      id: d.id,
      name: d.name,
      mode: d.mode,
      bg: d.bg.toLowerCase(),
      surface: d.surface.toLowerCase(),
      border: d.border.toLowerCase(),
      text: d.text.toLowerCase(),
      muted: d.muted.toLowerCase(),
      accent: d.accent.toLowerCase(),
      ...(d.accentSecondary ? { accentSecondary: d.accentSecondary.toLowerCase() } : {}),
      ...(normalizedStyle ? { style: normalizedStyle } : {}),
    });
    if (result.length >= MAX_CUSTOM_THEMES) break;
  }
  return result;
}

function normalizeEqPreset(raw: unknown): EqPreset {
  if (typeof raw === 'string' && VALID_EQ_PRESETS.has(raw)) {
    return raw as EqPreset;
  }
  return DEFAULT_PLAYER_PREFERENCES.eqPreset;
}

function normalizeEqBands(raw: unknown): number[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [...DEFAULT_EQ_BANDS];
    }
  }
  if (!Array.isArray(parsed) || parsed.length !== 5) {
    return [...DEFAULT_EQ_BANDS];
  }
  return parsed.map((v) => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : 0;
    return Math.max(-12, Math.min(12, Math.round(n * 2) / 2));
  });
}

function normalizeSmartRewindMaxSec(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PLAYER_PREFERENCES.smartRewindMaxSec;
  }
  return Math.max(5, Math.min(120, Math.round(raw)));
}

function normalizeCustomSearchLinks(raw: unknown): CustomSearchLink[] {
  let items: unknown = raw;
  if (typeof items === 'string') {
    try {
      items = JSON.parse(items);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(items)) return [];

  const result: CustomSearchLink[] = [];
  const seenIds = new Set<string>();
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim().slice(0, 64) : '';
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 40) : '';
    const urlTemplate =
      typeof obj.urlTemplate === 'string' ? obj.urlTemplate.trim().slice(0, 500) : '';
    if (!label || !urlTemplate) continue;
    if (!/^https?:\/\//i.test(urlTemplate)) continue;
    if (!/\{(?:title|author|author_first|author_last|series|sequence)\}/.test(urlTemplate)) {
      continue;
    }

    // Validate URL structure with a dummy query substitution
    try {
      const testUrl = new URL(
        urlTemplate.replace(
          /\{(?:title|author|author_first|author_last|series|sequence)\}/g,
          'test'
        )
      );
      if (testUrl.protocol !== 'http:' && testUrl.protocol !== 'https:') continue;
    } catch {
      continue;
    }

    const id = rawId || `custom-${result.length + 1}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    result.push({ id, label, urlTemplate });
    if (result.length >= MAX_CUSTOM_SEARCH_LINKS) break;
  }
  return result;
}

function normalizeSearchLinksLayout(
  raw: unknown,
  validCustomIds?: ReadonlySet<string>
): SearchLinkLayoutItem[] | null {
  if (raw === null || raw === undefined) return null;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'null') return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;

  const seen = new Set<string>();
  const result: SearchLinkLayoutItem[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id || seen.has(id)) continue;
    const isPreset = VALID_SEARCH_LINK_PRESETS.has(id);
    const isValidCustom =
      id.startsWith('custom:') &&
      id.length > 7 &&
      id.length <= 71 &&
      (validCustomIds === undefined || validCustomIds.has(id.slice(7)));
    if (!isPreset && !isValidCustom) continue;
    seen.add(id);
    result.push({
      id,
      enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
    });
    if (result.length >= MAX_SEARCH_LINKS_LAYOUT_ITEMS) break;
  }
  return result.length > 0 ? result : null;
}

export function serializePreferences(row: UserPreference | undefined) {
  if (!row) {
    return {
      useChapterTrack: DEFAULT_PLAYER_PREFERENCES.useChapterTrack,
      showChapterSkipButtons: DEFAULT_PLAYER_PREFERENCES.showChapterSkipButtons,
      rewindSec: DEFAULT_PLAYER_PREFERENCES.rewindSec,
      forwardSec: DEFAULT_PLAYER_PREFERENCES.forwardSec,
      longRewindSec: DEFAULT_PLAYER_PREFERENCES.longRewindSec,
      longForwardSec: DEFAULT_PLAYER_PREFERENCES.longForwardSec,
      smartRewindEnabled: DEFAULT_PLAYER_PREFERENCES.smartRewindEnabled,
      smartRewindMaxSec: DEFAULT_PLAYER_PREFERENCES.smartRewindMaxSec,
      shakeToResetSleepTimer: DEFAULT_PLAYER_PREFERENCES.shakeToResetSleepTimer,
      shakeToResetIntensity: DEFAULT_PLAYER_PREFERENCES.shakeToResetIntensity,
      shakeToResetWindowSec: DEFAULT_PLAYER_PREFERENCES.shakeToResetWindowSec,
      sleepTimerResetToneEnabled: DEFAULT_PLAYER_PREFERENCES.sleepTimerResetToneEnabled,
      sleepTimerResetTonePreset: DEFAULT_PLAYER_PREFERENCES.sleepTimerResetTonePreset,
      sleepTimerResetToneLoudness: DEFAULT_PLAYER_PREFERENCES.sleepTimerResetToneLoudness,
      sleepTimerResetToneDuckPercent: DEFAULT_PLAYER_PREFERENCES.sleepTimerResetToneDuckPercent,
      sleepTimerWarningToneEnabled: DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningToneEnabled,
      sleepTimerWarningLeadSec: DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningLeadSec,
      sleepTimerWarningTonePreset: DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningTonePreset,
      sleepTimerWarningToneLoudness: DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningToneLoudness,
      sleepTimerWarningToneDuckPercent: DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningToneDuckPercent,
      sleepTimerFadeOutEnabled: DEFAULT_PLAYER_PREFERENCES.sleepTimerFadeOutEnabled,
      sleepTimerFadeOutSec: DEFAULT_PLAYER_PREFERENCES.sleepTimerFadeOutSec,
      headsetRewindToneEnabled: DEFAULT_PLAYER_PREFERENCES.headsetRewindToneEnabled,
      headsetRewindTonePreset: DEFAULT_PLAYER_PREFERENCES.headsetRewindTonePreset,
      headsetRewindToneLoudness: DEFAULT_PLAYER_PREFERENCES.headsetRewindToneLoudness,
      headsetRewindToneDuckPercent: DEFAULT_PLAYER_PREFERENCES.headsetRewindToneDuckPercent,
      pageTransitionMs: DEFAULT_PLAYER_PREFERENCES.pageTransitionMs,
      theme: DEFAULT_PLAYER_PREFERENCES.theme,
      customThemes: [...DEFAULT_CUSTOM_THEMES],
      favoriteThemes: [] as VisualTheme[],
      themeStyle: { ...DEFAULT_THEME_STYLE },
      androidTheme: null,
      androidThemeStyle: null,
      eqPreset: DEFAULT_PLAYER_PREFERENCES.eqPreset,
      eqBands: [...DEFAULT_EQ_BANDS],
      defaultPlaybackRate: DEFAULT_PLAYER_PREFERENCES.defaultPlaybackRate,
      defaultVolumeBoostDb: DEFAULT_PLAYER_PREFERENCES.defaultVolumeBoostDb,
      autoNormalizeEnabled: DEFAULT_PLAYER_PREFERENCES.autoNormalizeEnabled,
      drcEnabled: DEFAULT_PLAYER_PREFERENCES.drcEnabled,
      customSearchLinks: [...DEFAULT_CUSTOM_SEARCH_LINKS],
      searchLinksLayout: null,
      searchAllLibraries: DEFAULT_PLAYER_PREFERENCES.searchAllLibraries,
      dailyGoalMinutes: DEFAULT_PLAYER_PREFERENCES.dailyGoalMinutes,
      annualBooksGoal: DEFAULT_PLAYER_PREFERENCES.annualBooksGoal,
      homeLayout: null,
      updatedAt: null,
    };
  }
  const normalizedCustomThemes = normalizeCustomThemes(row.customThemes);
  const normalizedTheme = normalizeTheme(row.theme);
  const normalizedCustomSearchLinks = normalizeCustomSearchLinks(row.customSearchLinks);
  const validCustomIds = new Set(normalizedCustomSearchLinks.map((c) => c.id));
  return {
    useChapterTrack: row.useChapterTrack,
    showChapterSkipButtons: Boolean(row.showChapterSkipButtons),
    rewindSec: row.rewindSec,
    forwardSec: row.forwardSec,
    longRewindSec: row.longRewindSec ?? DEFAULT_PLAYER_PREFERENCES.longRewindSec,
    longForwardSec: row.longForwardSec ?? DEFAULT_PLAYER_PREFERENCES.longForwardSec,
    smartRewindEnabled: Boolean(row.smartRewindEnabled),
    smartRewindMaxSec: normalizeSmartRewindMaxSec(row.smartRewindMaxSec),
    shakeToResetSleepTimer: Boolean(row.shakeToResetSleepTimer),
    shakeToResetIntensity: normalizeShakeIntensity(row.shakeToResetIntensity),
    shakeToResetWindowSec: normalizeShakeWindowSec(row.shakeToResetWindowSec),
    sleepTimerResetToneEnabled:
      row.sleepTimerResetToneEnabled === undefined
        ? DEFAULT_PLAYER_PREFERENCES.sleepTimerResetToneEnabled
        : Boolean(row.sleepTimerResetToneEnabled),
    sleepTimerResetTonePreset: normalizeTonePreset(row.sleepTimerResetTonePreset),
    sleepTimerResetToneLoudness: normalizeOptionalToneLoudness(row.sleepTimerResetToneLoudness),
    sleepTimerResetToneDuckPercent: normalizeToneDuckPercent(row.sleepTimerResetToneDuckPercent),
    sleepTimerWarningToneEnabled: Boolean(row.sleepTimerWarningToneEnabled),
    sleepTimerWarningLeadSec: normalizeWarningLeadSec(row.sleepTimerWarningLeadSec),
    sleepTimerWarningTonePreset: normalizeTonePreset(row.sleepTimerWarningTonePreset),
    sleepTimerWarningToneLoudness: normalizeOptionalToneLoudness(row.sleepTimerWarningToneLoudness),
    sleepTimerWarningToneDuckPercent: normalizeToneDuckPercent(
      row.sleepTimerWarningToneDuckPercent
    ),
    sleepTimerFadeOutEnabled: Boolean(row.sleepTimerFadeOutEnabled),
    sleepTimerFadeOutSec: normalizeFadeOutSec(row.sleepTimerFadeOutSec),
    headsetRewindToneEnabled: Boolean(row.headsetRewindToneEnabled),
    headsetRewindTonePreset: normalizeSingleTonePreset(row.headsetRewindTonePreset),
    headsetRewindToneLoudness: normalizeOptionalToneLoudness(row.headsetRewindToneLoudness),
    headsetRewindToneDuckPercent: normalizeToneDuckPercent(row.headsetRewindToneDuckPercent),
    pageTransitionMs: normalizePageTransitionMs(row.pageTransitionMs),
    theme: normalizedTheme,
    customThemes: normalizedCustomThemes,
    favoriteThemes: normalizeFavoriteThemes(row.favoriteThemes),
    themeStyle: normalizeThemeStyle(row.themeStyle),
    androidTheme: row.androidTheme ? normalizeTheme(row.androidTheme) : null,
    androidThemeStyle: row.androidThemeStyle ? normalizeThemeStyle(row.androidThemeStyle) : null,
    eqPreset: normalizeEqPreset(row.eqPreset),
    eqBands: normalizeEqBands(row.eqBands),
    defaultPlaybackRate:
      typeof row.defaultPlaybackRate === 'number' && Number.isFinite(row.defaultPlaybackRate)
        ? Math.max(0.5, Math.min(3, Math.round(row.defaultPlaybackRate * 40) / 40))
        : DEFAULT_PLAYER_PREFERENCES.defaultPlaybackRate,
    defaultVolumeBoostDb:
      typeof row.defaultVolumeBoostDb === 'number' && Number.isFinite(row.defaultVolumeBoostDb)
        ? Math.max(0, Math.min(12, Math.round(row.defaultVolumeBoostDb)))
        : DEFAULT_PLAYER_PREFERENCES.defaultVolumeBoostDb,
    autoNormalizeEnabled:
      row.autoNormalizeEnabled === undefined
        ? DEFAULT_PLAYER_PREFERENCES.autoNormalizeEnabled
        : Boolean(row.autoNormalizeEnabled),
    drcEnabled:
      row.drcEnabled === undefined
        ? DEFAULT_PLAYER_PREFERENCES.drcEnabled
        : Boolean(row.drcEnabled),
    customSearchLinks: normalizedCustomSearchLinks,
    searchLinksLayout: normalizeSearchLinksLayout(row.searchLinksLayout, validCustomIds),
    searchAllLibraries: Boolean(row.searchAllLibraries),
    dailyGoalMinutes:
      typeof row.dailyGoalMinutes === 'number' && Number.isFinite(row.dailyGoalMinutes)
        ? Math.max(0, Math.min(600, Math.round(row.dailyGoalMinutes)))
        : DEFAULT_PLAYER_PREFERENCES.dailyGoalMinutes,
    annualBooksGoal:
      typeof row.annualBooksGoal === 'number' && Number.isFinite(row.annualBooksGoal)
        ? Math.max(0, Math.min(500, Math.round(row.annualBooksGoal)))
        : DEFAULT_PLAYER_PREFERENCES.annualBooksGoal,
    homeLayout: normalizeHomeLayout(row.homeLayout),
    updatedAt: row.updatedAt,
  };
}

export const UpdatePreferencesBodySchema = z
  .object({
    useChapterTrack: z.boolean().optional(),
    showChapterSkipButtons: z.boolean().optional(),
    rewindSec: z.number().int().min(1).max(300).optional(),
    forwardSec: z.number().int().min(1).max(300).optional(),
    longRewindSec: z.number().int().min(1).max(3600).optional(),
    longForwardSec: z.number().int().min(1).max(3600).optional(),
    smartRewindEnabled: z.boolean().optional(),
    smartRewindMaxSec: z.number().int().min(5).max(120).optional(),
    shakeToResetSleepTimer: z.boolean().optional(),
    shakeToResetIntensity: ShakeIntensitySchema.optional(),
    shakeToResetWindowSec: ShakeResetWindowSecSchema.optional(),
    sleepTimerResetToneEnabled: z.boolean().optional(),
    sleepTimerResetTonePreset: TonePresetSchema.optional(),
    sleepTimerResetToneLoudness: z.number().int().min(0).max(100).nullable().optional(),
    sleepTimerResetToneDuckPercent: z.number().int().min(0).max(100).optional(),
    sleepTimerWarningToneEnabled: z.boolean().optional(),
    sleepTimerWarningLeadSec: z.number().int().min(5).max(3600).optional(),
    sleepTimerWarningTonePreset: TonePresetSchema.optional(),
    sleepTimerWarningToneLoudness: z.number().int().min(0).max(100).nullable().optional(),
    sleepTimerWarningToneDuckPercent: z.number().int().min(0).max(100).optional(),
    sleepTimerFadeOutEnabled: z.boolean().optional(),
    sleepTimerFadeOutSec: z.number().int().min(5).max(300).optional(),
    headsetRewindToneEnabled: z.boolean().optional(),
    headsetRewindTonePreset: SingleTonePresetSchema.optional(),
    headsetRewindToneLoudness: z.number().int().min(0).max(100).nullable().optional(),
    headsetRewindToneDuckPercent: z.number().int().min(0).max(100).optional(),
    pageTransitionMs: z.number().int().min(0).max(2000).optional(),
    theme: VisualThemeSchema.optional(),
    customThemes: z.array(SavedCustomVisualThemeSchema).max(MAX_CUSTOM_THEMES).optional(),
    favoriteThemes: z.array(VisualThemeSchema).max(MAX_FAVORITE_THEMES).optional(),
    themeStyle: ThemeStyleOverrideSchema.optional(),
    androidTheme: VisualThemeSchema.nullable().optional(),
    androidThemeStyle: ThemeStyleOverrideSchema.nullable().optional(),
    eqPreset: EqPresetSchema.optional(),
    eqBands: EqBandsSchema.optional(),
    defaultPlaybackRate: z.number().min(0.5).max(3).optional(),
    defaultVolumeBoostDb: z.number().int().min(0).max(12).optional(),
    autoNormalizeEnabled: z.boolean().optional(),
    drcEnabled: z.boolean().optional(),
    customSearchLinks: z.array(CustomSearchLinkSchema).max(MAX_CUSTOM_SEARCH_LINKS).optional(),
    searchLinksLayout: z
      .array(SearchLinkLayoutItemSchema)
      .max(MAX_SEARCH_LINKS_LAYOUT_ITEMS)
      .nullable()
      .optional(),
    searchAllLibraries: z.boolean().optional(),
    dailyGoalMinutes: z.number().int().min(0).max(600).optional(),
    annualBooksGoal: z.number().int().min(0).max(500).optional(),
    homeLayout: z.array(HomeSectionItemSchema).max(MAX_HOME_LAYOUT_ITEMS).nullable().optional(),
  })
  .openapi('UpdatePlayerPreferencesRequest');

const getPreferencesRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Preferences'],
  summary: 'Get per-user player preferences',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Player preferences',
      content: { 'application/json': { schema: PlayerPreferencesSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const patchPreferencesRoute = createRoute({
  method: 'patch',
  path: '/',
  tags: ['Preferences'],
  summary: 'Update per-user player preferences (synced across devices)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: UpdatePreferencesBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated player preferences',
      content: { 'application/json': { schema: PlayerPreferencesSchema } },
    },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export type UpdatePreferencesBody = z.infer<typeof UpdatePreferencesBodySchema>;

export function buildPreferencesRow(
  userId: string,
  existing: UserPreference | undefined,
  body: UpdatePreferencesBody,
  nowIso: string
): UserPreference {
  const normalizedCustomSearchLinks =
    body.customSearchLinks !== undefined
      ? normalizeCustomSearchLinks(body.customSearchLinks)
      : existing
        ? normalizeCustomSearchLinks(existing.customSearchLinks)
        : DEFAULT_CUSTOM_SEARCH_LINKS;
  return {
    userId,
    useChapterTrack:
      body.useChapterTrack ??
      existing?.useChapterTrack ??
      DEFAULT_PLAYER_PREFERENCES.useChapterTrack,
    showChapterSkipButtons:
      body.showChapterSkipButtons ??
      existing?.showChapterSkipButtons ??
      DEFAULT_PLAYER_PREFERENCES.showChapterSkipButtons,
    rewindSec: body.rewindSec ?? existing?.rewindSec ?? DEFAULT_PLAYER_PREFERENCES.rewindSec,
    forwardSec: body.forwardSec ?? existing?.forwardSec ?? DEFAULT_PLAYER_PREFERENCES.forwardSec,
    longRewindSec:
      body.longRewindSec ?? existing?.longRewindSec ?? DEFAULT_PLAYER_PREFERENCES.longRewindSec,
    longForwardSec:
      body.longForwardSec ?? existing?.longForwardSec ?? DEFAULT_PLAYER_PREFERENCES.longForwardSec,
    smartRewindEnabled:
      body.smartRewindEnabled ??
      existing?.smartRewindEnabled ??
      DEFAULT_PLAYER_PREFERENCES.smartRewindEnabled,
    smartRewindMaxSec:
      body.smartRewindMaxSec ??
      (existing
        ? normalizeSmartRewindMaxSec(existing.smartRewindMaxSec)
        : DEFAULT_PLAYER_PREFERENCES.smartRewindMaxSec),
    shakeToResetSleepTimer:
      body.shakeToResetSleepTimer ??
      existing?.shakeToResetSleepTimer ??
      DEFAULT_PLAYER_PREFERENCES.shakeToResetSleepTimer,
    shakeToResetIntensity:
      body.shakeToResetIntensity !== undefined
        ? normalizeShakeIntensity(body.shakeToResetIntensity)
        : existing
          ? normalizeShakeIntensity(existing.shakeToResetIntensity)
          : DEFAULT_PLAYER_PREFERENCES.shakeToResetIntensity,
    shakeToResetWindowSec:
      body.shakeToResetWindowSec ??
      (existing
        ? normalizeShakeWindowSec(existing.shakeToResetWindowSec)
        : DEFAULT_PLAYER_PREFERENCES.shakeToResetWindowSec),
    sleepTimerResetToneEnabled:
      body.sleepTimerResetToneEnabled ??
      existing?.sleepTimerResetToneEnabled ??
      DEFAULT_PLAYER_PREFERENCES.sleepTimerResetToneEnabled,
    sleepTimerResetTonePreset:
      body.sleepTimerResetTonePreset ??
      (existing
        ? normalizeTonePreset(existing.sleepTimerResetTonePreset)
        : DEFAULT_PLAYER_PREFERENCES.sleepTimerResetTonePreset),
    sleepTimerResetToneLoudness:
      body.sleepTimerResetToneLoudness !== undefined
        ? normalizeOptionalToneLoudness(body.sleepTimerResetToneLoudness)
        : existing
          ? normalizeOptionalToneLoudness(existing.sleepTimerResetToneLoudness)
          : null,
    sleepTimerResetToneDuckPercent:
      body.sleepTimerResetToneDuckPercent !== undefined
        ? normalizeToneDuckPercent(body.sleepTimerResetToneDuckPercent)
        : existing
          ? normalizeToneDuckPercent(existing.sleepTimerResetToneDuckPercent)
          : DEFAULT_PLAYER_PREFERENCES.sleepTimerResetToneDuckPercent,
    sleepTimerWarningToneEnabled:
      body.sleepTimerWarningToneEnabled ??
      existing?.sleepTimerWarningToneEnabled ??
      DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningToneEnabled,
    sleepTimerWarningLeadSec:
      body.sleepTimerWarningLeadSec ??
      (existing
        ? normalizeWarningLeadSec(existing.sleepTimerWarningLeadSec)
        : DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningLeadSec),
    sleepTimerWarningTonePreset:
      body.sleepTimerWarningTonePreset ??
      (existing
        ? normalizeTonePreset(existing.sleepTimerWarningTonePreset)
        : DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningTonePreset),
    sleepTimerWarningToneLoudness:
      body.sleepTimerWarningToneLoudness !== undefined
        ? normalizeOptionalToneLoudness(body.sleepTimerWarningToneLoudness)
        : existing
          ? normalizeOptionalToneLoudness(existing.sleepTimerWarningToneLoudness)
          : null,
    sleepTimerWarningToneDuckPercent:
      body.sleepTimerWarningToneDuckPercent !== undefined
        ? normalizeToneDuckPercent(body.sleepTimerWarningToneDuckPercent)
        : existing
          ? normalizeToneDuckPercent(existing.sleepTimerWarningToneDuckPercent)
          : DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningToneDuckPercent,
    sleepTimerFadeOutEnabled:
      body.sleepTimerFadeOutEnabled ??
      existing?.sleepTimerFadeOutEnabled ??
      DEFAULT_PLAYER_PREFERENCES.sleepTimerFadeOutEnabled,
    sleepTimerFadeOutSec:
      body.sleepTimerFadeOutSec ??
      (existing
        ? normalizeFadeOutSec(existing.sleepTimerFadeOutSec)
        : DEFAULT_PLAYER_PREFERENCES.sleepTimerFadeOutSec),
    headsetRewindToneEnabled:
      body.headsetRewindToneEnabled ??
      existing?.headsetRewindToneEnabled ??
      DEFAULT_PLAYER_PREFERENCES.headsetRewindToneEnabled,
    headsetRewindTonePreset:
      body.headsetRewindTonePreset ??
      (existing
        ? normalizeSingleTonePreset(existing.headsetRewindTonePreset)
        : DEFAULT_PLAYER_PREFERENCES.headsetRewindTonePreset),
    headsetRewindToneLoudness:
      body.headsetRewindToneLoudness !== undefined
        ? normalizeOptionalToneLoudness(body.headsetRewindToneLoudness)
        : existing
          ? normalizeOptionalToneLoudness(existing.headsetRewindToneLoudness)
          : null,
    headsetRewindToneDuckPercent:
      body.headsetRewindToneDuckPercent !== undefined
        ? normalizeToneDuckPercent(body.headsetRewindToneDuckPercent)
        : existing
          ? normalizeToneDuckPercent(existing.headsetRewindToneDuckPercent)
          : DEFAULT_PLAYER_PREFERENCES.headsetRewindToneDuckPercent,
    pageTransitionMs:
      body.pageTransitionMs ??
      (existing
        ? normalizePageTransitionMs(existing.pageTransitionMs)
        : DEFAULT_PLAYER_PREFERENCES.pageTransitionMs),
    theme:
      body.theme ?? (existing ? normalizeTheme(existing.theme) : DEFAULT_PLAYER_PREFERENCES.theme),
    customThemes: JSON.stringify(
      body.customThemes !== undefined
        ? normalizeCustomThemes(body.customThemes)
        : existing
          ? normalizeCustomThemes(existing.customThemes)
          : []
    ),
    favoriteThemes: JSON.stringify(
      body.favoriteThemes !== undefined
        ? normalizeFavoriteThemes(body.favoriteThemes)
        : existing
          ? normalizeFavoriteThemes(existing.favoriteThemes)
          : []
    ),
    themeStyle: JSON.stringify(
      (() => {
        const base = existing ? normalizeThemeStyle(existing.themeStyle) : DEFAULT_THEME_STYLE;
        if (body.themeStyle === undefined) return base;
        const {
          bookShadows: _legacyBookShadows,
          bookShadowStrength: _legacyBookShadowStrength,
          bookShadowTint: _legacyBookShadowTint,
          borderOverrides: _rawBorderOverrides,
          shadowOverrides: _rawShadowOverrides,
          ...patchRest
        } = body.themeStyle;
        return normalizeThemeStyle({
          ...base,
          ...patchRest,
          ...(body.themeStyle.borders !== undefined && body.themeStyle.borderStrength === undefined
            ? { borderStrength: BORDER_PRESET_STRENGTH[body.themeStyle.borders] }
            : {}),
          ...(body.themeStyle.shadows !== undefined && body.themeStyle.shadowStrength === undefined
            ? { shadowStrength: SHADOW_PRESET_STRENGTH[body.themeStyle.shadows] }
            : {}),
          borderOverrides: applyBorderOverridesPatch(base.borderOverrides, body.themeStyle),
          shadowOverrides: applyShadowOverridesPatch(base.shadowOverrides, body.themeStyle),
        });
      })()
    ),
    androidTheme:
      body.androidTheme !== undefined
        ? body.androidTheme === null
          ? null
          : normalizeTheme(body.androidTheme)
        : existing?.androidTheme
          ? normalizeTheme(existing.androidTheme)
          : null,
    androidThemeStyle:
      body.androidThemeStyle !== undefined
        ? body.androidThemeStyle === null
          ? null
          : JSON.stringify(
              (() => {
                const base = existing?.androidThemeStyle
                  ? normalizeThemeStyle(existing.androidThemeStyle)
                  : existing
                    ? normalizeThemeStyle(existing.themeStyle)
                    : DEFAULT_THEME_STYLE;
                const {
                  bookShadows: _legacyBookShadows,
                  bookShadowStrength: _legacyBookShadowStrength,
                  bookShadowTint: _legacyBookShadowTint,
                  borderOverrides: _rawBorderOverrides,
                  shadowOverrides: _rawShadowOverrides,
                  ...patchRest
                } = body.androidThemeStyle;
                return normalizeThemeStyle({
                  ...base,
                  ...patchRest,
                  ...(body.androidThemeStyle.borders !== undefined &&
                  body.androidThemeStyle.borderStrength === undefined
                    ? { borderStrength: BORDER_PRESET_STRENGTH[body.androidThemeStyle.borders] }
                    : {}),
                  ...(body.androidThemeStyle.shadows !== undefined &&
                  body.androidThemeStyle.shadowStrength === undefined
                    ? { shadowStrength: SHADOW_PRESET_STRENGTH[body.androidThemeStyle.shadows] }
                    : {}),
                  borderOverrides: applyBorderOverridesPatch(
                    base.borderOverrides,
                    body.androidThemeStyle
                  ),
                  shadowOverrides: applyShadowOverridesPatch(
                    base.shadowOverrides,
                    body.androidThemeStyle
                  ),
                });
              })()
            )
        : (existing?.androidThemeStyle ?? null),
    eqPreset:
      body.eqPreset ??
      (existing ? normalizeEqPreset(existing.eqPreset) : DEFAULT_PLAYER_PREFERENCES.eqPreset),
    eqBands: JSON.stringify(
      body.eqBands !== undefined
        ? normalizeEqBands(body.eqBands)
        : existing
          ? normalizeEqBands(existing.eqBands)
          : DEFAULT_EQ_BANDS
    ),
    defaultPlaybackRate:
      body.defaultPlaybackRate !== undefined
        ? Math.max(0.5, Math.min(3, Math.round(body.defaultPlaybackRate * 40) / 40))
        : existing &&
            typeof existing.defaultPlaybackRate === 'number' &&
            Number.isFinite(existing.defaultPlaybackRate)
          ? Math.max(0.5, Math.min(3, Math.round(existing.defaultPlaybackRate * 40) / 40))
          : DEFAULT_PLAYER_PREFERENCES.defaultPlaybackRate,
    defaultVolumeBoostDb:
      body.defaultVolumeBoostDb !== undefined
        ? Math.max(0, Math.min(12, Math.round(body.defaultVolumeBoostDb)))
        : existing &&
            typeof existing.defaultVolumeBoostDb === 'number' &&
            Number.isFinite(existing.defaultVolumeBoostDb)
          ? Math.max(0, Math.min(12, Math.round(existing.defaultVolumeBoostDb)))
          : DEFAULT_PLAYER_PREFERENCES.defaultVolumeBoostDb,
    autoNormalizeEnabled:
      body.autoNormalizeEnabled ??
      (existing
        ? Boolean(existing.autoNormalizeEnabled)
        : DEFAULT_PLAYER_PREFERENCES.autoNormalizeEnabled),
    drcEnabled:
      body.drcEnabled ??
      (existing ? Boolean(existing.drcEnabled) : DEFAULT_PLAYER_PREFERENCES.drcEnabled),
    customSearchLinks: JSON.stringify(normalizedCustomSearchLinks),
    searchLinksLayout: (() => {
      const validCustomIds = new Set(normalizedCustomSearchLinks.map((c) => c.id));
      const rawLayout =
        body.searchLinksLayout !== undefined
          ? body.searchLinksLayout
          : existing
            ? existing.searchLinksLayout
            : null;
      const normalized = normalizeSearchLinksLayout(rawLayout, validCustomIds);
      return normalized ? JSON.stringify(normalized) : null;
    })(),
    searchAllLibraries:
      body.searchAllLibraries ??
      (existing
        ? Boolean(existing.searchAllLibraries)
        : DEFAULT_PLAYER_PREFERENCES.searchAllLibraries),
    dailyGoalMinutes:
      body.dailyGoalMinutes !== undefined
        ? Math.max(0, Math.min(600, Math.round(body.dailyGoalMinutes)))
        : existing &&
            typeof existing.dailyGoalMinutes === 'number' &&
            Number.isFinite(existing.dailyGoalMinutes)
          ? Math.max(0, Math.min(600, Math.round(existing.dailyGoalMinutes)))
          : DEFAULT_PLAYER_PREFERENCES.dailyGoalMinutes,
    annualBooksGoal:
      body.annualBooksGoal !== undefined
        ? Math.max(0, Math.min(500, Math.round(body.annualBooksGoal)))
        : existing &&
            typeof existing.annualBooksGoal === 'number' &&
            Number.isFinite(existing.annualBooksGoal)
          ? Math.max(0, Math.min(500, Math.round(existing.annualBooksGoal)))
          : DEFAULT_PLAYER_PREFERENCES.annualBooksGoal,
    homeLayout: (() => {
      const normalized =
        body.homeLayout !== undefined
          ? normalizeHomeLayout(body.homeLayout)
          : existing
            ? normalizeHomeLayout(existing.homeLayout)
            : null;
      return normalized ? JSON.stringify(normalized) : null;
    })(),
    updatedAt: nowIso,
  };
}

export function createPreferenceRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  router.openapi(getPreferencesRoute, (c) => {
    const auth = c.get('auth');
    const existing = deps.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, auth.userId))
      .get();

    return c.json(serializePreferences(existing), 200);
  });

  router.openapi(patchPreferencesRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');

    const existing = deps.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, auth.userId))
      .get();

    const nowIso = new Date().toISOString();
    const nextRow = buildPreferencesRow(auth.userId, existing, body, nowIso);

    if (existing) {
      deps.db
        .update(userPreferences)
        .set({
          useChapterTrack: nextRow.useChapterTrack,
          showChapterSkipButtons: nextRow.showChapterSkipButtons,
          rewindSec: nextRow.rewindSec,
          forwardSec: nextRow.forwardSec,
          longRewindSec: nextRow.longRewindSec,
          longForwardSec: nextRow.longForwardSec,
          smartRewindEnabled: nextRow.smartRewindEnabled,
          smartRewindMaxSec: nextRow.smartRewindMaxSec,
          shakeToResetSleepTimer: nextRow.shakeToResetSleepTimer,
          shakeToResetIntensity: nextRow.shakeToResetIntensity,
          shakeToResetWindowSec: nextRow.shakeToResetWindowSec,
          sleepTimerResetToneEnabled: nextRow.sleepTimerResetToneEnabled,
          sleepTimerResetTonePreset: nextRow.sleepTimerResetTonePreset,
          sleepTimerResetToneLoudness: nextRow.sleepTimerResetToneLoudness,
          sleepTimerResetToneDuckPercent: nextRow.sleepTimerResetToneDuckPercent,
          sleepTimerWarningToneEnabled: nextRow.sleepTimerWarningToneEnabled,
          sleepTimerWarningLeadSec: nextRow.sleepTimerWarningLeadSec,
          sleepTimerWarningTonePreset: nextRow.sleepTimerWarningTonePreset,
          sleepTimerWarningToneLoudness: nextRow.sleepTimerWarningToneLoudness,
          sleepTimerWarningToneDuckPercent: nextRow.sleepTimerWarningToneDuckPercent,
          sleepTimerFadeOutEnabled: nextRow.sleepTimerFadeOutEnabled,
          sleepTimerFadeOutSec: nextRow.sleepTimerFadeOutSec,
          headsetRewindToneEnabled: nextRow.headsetRewindToneEnabled,
          headsetRewindTonePreset: nextRow.headsetRewindTonePreset,
          headsetRewindToneLoudness: nextRow.headsetRewindToneLoudness,
          headsetRewindToneDuckPercent: nextRow.headsetRewindToneDuckPercent,
          pageTransitionMs: nextRow.pageTransitionMs,
          theme: nextRow.theme,
          customThemes: nextRow.customThemes,
          favoriteThemes: nextRow.favoriteThemes,
          themeStyle: nextRow.themeStyle,
          androidTheme: nextRow.androidTheme,
          androidThemeStyle: nextRow.androidThemeStyle,
          eqPreset: nextRow.eqPreset,
          eqBands: nextRow.eqBands,
          defaultPlaybackRate: nextRow.defaultPlaybackRate,
          defaultVolumeBoostDb: nextRow.defaultVolumeBoostDb,
          autoNormalizeEnabled: nextRow.autoNormalizeEnabled,
          drcEnabled: nextRow.drcEnabled,
          customSearchLinks: nextRow.customSearchLinks,
          searchLinksLayout: nextRow.searchLinksLayout,
          searchAllLibraries: nextRow.searchAllLibraries,
          dailyGoalMinutes: nextRow.dailyGoalMinutes,
          annualBooksGoal: nextRow.annualBooksGoal,
          homeLayout: nextRow.homeLayout,
          updatedAt: nextRow.updatedAt,
        })
        .where(eq(userPreferences.userId, auth.userId))
        .run();
    } else {
      deps.db.insert(userPreferences).values(nextRow).run();
    }

    const serialized = serializePreferences(nextRow);
    deps.events.emitPreferencesUpdated(auth.userId, auth.sessionId, serialized);

    return c.json(serialized, 200);
  });

  return router;
}
