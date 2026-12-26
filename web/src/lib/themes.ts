import type { CoverAmbientPalette, CoverRgb } from './cover-palette';
import { syncNativeVisualTheme } from './native-bridge';
import { setBaseStatusBarThemeColor } from './status-bar-color';
import {
  BORDER_COMPONENT_KEYS,
  type BorderComponentKey,
  buildThemeStyleCssVars,
  type ChameleonMode,
  normalizeThemeStyleOverride,
  resolveComponentBorder,
  resolveComponentShadow,
  type ResolvedSurfaceEffect,
  resolveEffectiveThemeStyle,
  THEME_STYLE_CSS_VAR_KEYS,
  type ThemeStyleOverride,
  type ThemeStyleSettings,
  writeStoredThemeStyle,
} from './theme-style';

const BORDER_DATASET_KEYS: Record<BorderComponentKey, string> = {
  cards: 'borderCards',
  panels: 'borderPanels',
  inputs: 'borderInputs',
  modals: 'borderModals',
  popovers: 'borderPopovers',
  headers: 'borderHeaders',
  sidebar: 'borderSidebar',
};

export const VISUAL_THEME_IDS = [
  'oled-black',
  'warm-stone',
  'graphite',
  'gunmetal',
  'ash-amber',
  'midnight-blue',
  'deep-forest',
  'nordic-frost',
  'velvet-plum',
  'crimson-study',
  'sunset-copper',
  'slate-dusk',
  'warm-taupe',
  'overcast',
  'sandstone',
  'warm-paper',
  'clean-light',
  'sage-mist',
  'rose-quartz',
  'lavender-cloud',
  'coastal-breeze',
  'solarized-cream',
  'nordic-snow',
  'dracula',
  'tokyo-night',
  'catppuccin-mocha',
  'gruvbox-dark',
  'one-dark',
  'monokai-pro',
  'solarized-dark',
  'github-dark',
  'rose-pine',
  'kanagawa',
  'vscode-dark',
  'phosphor-terminal',
  'catppuccin-latte',
  'gruvbox-light',
  'github-light',
  'rose-pine-dawn',
  'synthwave-84',
  'cyberpunk',
  'pipboy-amber',
  'matrix',
  'gameboy-dmg',
  'vaporwave',
  'espresso',
  'kyoto-dusk',
  'ocean-abyss',
  'autumn-library',
  'matcha',
  'desert-mirage',
  'nord',
  'everforest-dark',
  'ayu-mirage',
  'catppuccin-macchiato',
  'everforest-light',
  'flexoki-light',
  'walkman-sport',
  'hifi-vinyl',
  'teenage-op1',
  'eink-paper',
  'blueprint',
  'risograph',
  'chalkboard',
  'manuscript',
  'lcars',
  'nostromo',
  'arrakis',
  'ghibli-meadow',
  'oled-pitch',
  'high-contrast-dark',
  'high-contrast-light',
  'cupertino-light',
  'cupertino-dark',
  'space-black',
  'mac-aqua',
  'ipod-classic',
  'mac-classic',
  'paperback',
  'art-deco',
  'bauhaus',
  'braun',
  'thinkpad',
  'analog-synth',
  'nothing-glyph',
  'night-vision',
  'fireside',
  'aurora',
  'rainy-cafe',
  'win95',
  'commodore',
  'teletext',
  'flexoki-dark',
  'tokyo-night-day',
  'fog',
  'concrete',
  'pewter',
  'basalt',
  'oat-milk',
  'caramel-latte',
  'kraft-paper',
  'mocha-suede',
  'sepia',
  'mushroom',
  'chai-cream',
  'biscuit',
  'adobe-clay',
  'safari-khaki',
  'raw-linen',
  'toffee',
  'almond-milk',
  'starlight',
  'natural-titanium',
  'desert-titanium',
  'space-gray',
  'midnight-aluminum',
  'bondi-blue',
  'custom',
] as const;

export type BuiltinVisualThemeId = (typeof VISUAL_THEME_IDS)[number];
export type VisualThemeId = BuiltinVisualThemeId | `custom:${string}`;

export const DEFAULT_VISUAL_THEME: VisualThemeId = 'warm-stone';
export const DEFAULT_LIGHT_VISUAL_THEME: VisualThemeId = 'teenage-op1';

export function getSystemDefaultVisualTheme(): VisualThemeId {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(prefers-color-scheme: light)').matches) {
      return DEFAULT_LIGHT_VISUAL_THEME;
    }
  }
  return DEFAULT_VISUAL_THEME;
}
export const VISUAL_THEME_STORAGE_KEY = 'audiobook_visual_theme';
export const CUSTOM_VISUAL_THEME_STORAGE_KEY = 'audiobook_custom_visual_theme';
export const CUSTOM_VISUAL_THEMES_STORAGE_KEY = 'audiobook_custom_visual_themes';
export const MAX_CUSTOM_VISUAL_THEMES = 20;

export interface CustomVisualTheme {
  mode: 'dark' | 'light';
  bg: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentSecondary?: string;
  style?: ThemeStyleOverride;
}

export interface SavedCustomVisualTheme extends CustomVisualTheme {
  id: string;
  name: string;
}

export const DEFAULT_CUSTOM_VISUAL_THEME: CustomVisualTheme = {
  mode: 'dark',
  bg: '#0c0a09',
  surface: '#1c1917',
  border: '#292524',
  text: '#f5f5f4',
  muted: '#a8a29e',
  accent: '#f59e0b',
};

import type { VisualThemeDefinition } from './theme-presets';

export type { VisualThemeDefinition, VisualThemeGroup, VisualThemeSwatch } from './theme-presets';

const BUILTIN_VISUAL_THEME_ID_SET = new Set<string>(VISUAL_THEME_IDS);
const LIGHT_VISUAL_THEME_IDS = new Set<string>([
  'overcast',
  'sandstone',
  'warm-paper',
  'clean-light',
  'sage-mist',
  'rose-quartz',
  'lavender-cloud',
  'coastal-breeze',
  'solarized-cream',
  'nordic-snow',
  'catppuccin-latte',
  'gruvbox-light',
  'github-light',
  'rose-pine-dawn',
  'gameboy-dmg',
  'vaporwave',
  'autumn-library',
  'matcha',
  'desert-mirage',
  'everforest-light',
  'flexoki-light',
  'walkman-sport',
  'teenage-op1',
  'eink-paper',
  'risograph',
  'manuscript',
  'ghibli-meadow',
  'high-contrast-light',
  'cupertino-light',
  'mac-aqua',
  'ipod-classic',
  'mac-classic',
  'paperback',
  'bauhaus',
  'braun',
  'win95',
  'tokyo-night-day',
  'fog',
  'concrete',
  'oat-milk',
  'caramel-latte',
  'kraft-paper',
  'sepia',
  'mushroom',
  'chai-cream',
  'biscuit',
  'adobe-clay',
  'safari-khaki',
  'raw-linen',
  'toffee',
  'almond-milk',
  'starlight',
  'natural-titanium',
  'desert-titanium',
  'bondi-blue',
]);

const INLINE_VISUAL_THEMES: Readonly<Record<string, VisualThemeDefinition>> = {
  'oled-black': {
    id: 'oled-black',
    name: 'OLED Black',
    description: 'True pitch-black canvas with crisp contrast',
    mode: 'dark',
    themeColor: '#000000',
    swatch: {
      bg: '#000000',
      surface: '#0e0e10',
      border: '#232327',
      text: '#fafafa',
      muted: '#a1a1aa',
      accent: '#fbbf24',
    },
  },
  'warm-stone': {
    id: 'warm-stone',
    name: 'Warm Stone',
    description: 'Cozy charcoal stone with warm amber accents',
    mode: 'dark',
    themeColor: '#0c0a09',
    swatch: {
      bg: '#0c0a09',
      surface: '#1c1917',
      border: '#292524',
      text: '#f5f5f4',
      muted: '#a8a29e',
      accent: '#f59e0b',
    },
  },
  'teenage-op1': {
    id: 'teenage-op1',
    name: 'Industrial OP-1',
    description: 'Braun-inspired matte off-white, graphite dials & signal orange',
    mode: 'light',
    group: 'hardware',
    defaultSurfaceEffect: 'dot-matrix',
    themeColor: '#f0f0ec',
    swatch: {
      bg: '#f0f0ec',
      surface: '#fafaf7',
      border: '#d4d4ce',
      text: '#1b1c1e',
      muted: '#66686e',
      accent: '#ff5500',
    },
  },
};

export const BUILTIN_THEME_DEF_STORAGE_KEY = 'audiobook_builtin_visual_theme_def';

let loadedBuiltinThemeMap: Map<VisualThemeId, VisualThemeDefinition> | null = null;
let loadBuiltinThemesPromise: Promise<Map<VisualThemeId, VisualThemeDefinition>> | null = null;

export function registerVisualThemePresets(presets: readonly VisualThemeDefinition[]): void {
  if (!loadedBuiltinThemeMap) {
    loadedBuiltinThemeMap = new Map(presets.map((t) => [t.id, t]));
  }
}

export function loadVisualThemePresets(): Promise<Map<VisualThemeId, VisualThemeDefinition>> {
  if (loadedBuiltinThemeMap) {
    return Promise.resolve(loadedBuiltinThemeMap);
  }
  if (!loadBuiltinThemesPromise) {
    loadBuiltinThemesPromise = import('./theme-presets').then((mod) => {
      loadedBuiltinThemeMap = new Map(mod.VISUAL_THEMES.map((t) => [t.id, t]));
      return loadedBuiltinThemeMap;
    });
  }
  return loadBuiltinThemesPromise;
}

function formatFallbackThemeName(themeId: string): string {
  return themeId
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function readCachedBuiltinThemeDefinition(
  themeId: VisualThemeId,
  storage: Partial<Pick<Storage, 'getItem'>> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): VisualThemeDefinition | null {
  if (!storage?.getItem) return null;
  try {
    const raw = storage.getItem(BUILTIN_THEME_DEF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VisualThemeDefinition> | null;
    if (
      !parsed ||
      parsed.id !== themeId ||
      (parsed.mode !== 'dark' && parsed.mode !== 'light') ||
      typeof parsed.themeColor !== 'string' ||
      !parsed.swatch ||
      typeof parsed.swatch.bg !== 'string' ||
      typeof parsed.swatch.text !== 'string' ||
      typeof parsed.swatch.accent !== 'string'
    ) {
      return null;
    }
    return parsed as VisualThemeDefinition;
  } catch {
    return null;
  }
}

function writeCachedBuiltinThemeDefinition(
  def: VisualThemeDefinition,
  storage: Partial<Pick<Storage, 'setItem' | 'removeItem'>> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  if (!storage) return;
  try {
    if (INLINE_BUILTIN_THEMES.has(def.id)) {
      storage.removeItem?.(BUILTIN_THEME_DEF_STORAGE_KEY);
    } else {
      storage.setItem?.(BUILTIN_THEME_DEF_STORAGE_KEY, JSON.stringify(def));
    }
  } catch {
    // ignore storage errors
  }
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const CUSTOM_THEME_SLUG_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const CUSTOM_THEME_ID_RE = /^custom:[a-zA-Z0-9_-]{1,64}$/;

export function isCustomThemeId(value: unknown): value is 'custom' | `custom:${string}` {
  return typeof value === 'string' && (value === 'custom' || CUSTOM_THEME_ID_RE.test(value));
}

export function getCustomThemeId(themeId: VisualThemeId): string | null {
  if (themeId.startsWith('custom:')) {
    return themeId.slice('custom:'.length);
  }
  return null;
}

export function makeCustomThemeId(id: string): `custom:${string}` {
  return `custom:${id}`;
}

export function generateCustomThemeSlug(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value);
}

export function isValidCustomVisualTheme(value: unknown): value is CustomVisualTheme {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    (v.mode === 'dark' || v.mode === 'light') &&
    isValidHexColor(v.bg) &&
    isValidHexColor(v.surface) &&
    isValidHexColor(v.border) &&
    isValidHexColor(v.text) &&
    isValidHexColor(v.muted) &&
    isValidHexColor(v.accent)
  );
}

export function normalizeCustomVisualTheme(
  value: unknown,
  fallback: CustomVisualTheme | null = null
): CustomVisualTheme | null {
  if (value === null || value === undefined) return fallback;
  let parsed: unknown = value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return fallback;
    }
  }
  if (!isValidCustomVisualTheme(parsed)) return fallback;
  const normalizedStyle = normalizeThemeStyleOverride((parsed as { style?: unknown }).style);
  const rawSecondary = (parsed as { accentSecondary?: unknown }).accentSecondary;
  const accentSecondary = isValidHexColor(rawSecondary) ? rawSecondary.toLowerCase() : undefined;
  return {
    mode: parsed.mode,
    bg: parsed.bg.toLowerCase(),
    surface: parsed.surface.toLowerCase(),
    border: parsed.border.toLowerCase(),
    text: parsed.text.toLowerCase(),
    muted: parsed.muted.toLowerCase(),
    accent: parsed.accent.toLowerCase(),
    ...(accentSecondary ? { accentSecondary } : {}),
    ...(normalizedStyle ? { style: normalizedStyle } : {}),
  };
}

export function normalizeSavedCustomVisualThemes(value: unknown): SavedCustomVisualTheme[] {
  let items: unknown = value;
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
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 40) : '';
    if (!CUSTOM_THEME_SLUG_RE.test(id) || !name) continue;
    if (seenIds.has(id)) continue;
    const palette = normalizeCustomVisualTheme(obj, null);
    if (!palette) continue;
    seenIds.add(id);
    result.push({ id, name, ...palette });
    if (result.length >= MAX_CUSTOM_VISUAL_THEMES) break;
  }
  return result;
}

export function resolveCustomVisualTheme(
  themeId: VisualThemeId,
  customThemes?: readonly SavedCustomVisualTheme[] | null
): SavedCustomVisualTheme | null {
  const list = customThemes ?? [];
  if (themeId.startsWith('custom:')) {
    const targetId = themeId.slice('custom:'.length);
    const match = list.find((t) => t.id === targetId);
    if (match) return match;
  }
  if (isCustomThemeId(themeId) && list.length > 0) {
    return list[0]!;
  }
  return null;
}

export function isValidVisualTheme(value: unknown): value is VisualThemeId {
  return (
    typeof value === 'string' && (isCustomThemeId(value) || BUILTIN_VISUAL_THEME_ID_SET.has(value))
  );
}

export function normalizeVisualTheme(
  value: unknown,
  fallback: VisualThemeId = DEFAULT_VISUAL_THEME
): VisualThemeId {
  return isValidVisualTheme(value) ? value : fallback;
}

export function getVisualThemeDefinition(
  themeId: VisualThemeId,
  customThemes?: readonly SavedCustomVisualTheme[] | null,
  storage: Partial<Pick<Storage, 'getItem'>> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): VisualThemeDefinition {
  if (isCustomThemeId(themeId)) {
    const matched = resolveCustomVisualTheme(themeId, customThemes);
    const resolved: CustomVisualTheme = matched ?? DEFAULT_CUSTOM_VISUAL_THEME;
    return {
      id: themeId,
      name: matched?.name ?? 'Custom',
      description: 'Your personalized color palette',
      mode: resolved.mode,
      themeColor: resolved.bg,
      swatch: {
        bg: resolved.bg,
        surface: resolved.surface,
        border: resolved.border,
        text: resolved.text,
        muted: resolved.muted,
        accent: resolved.accent,
      },
    };
  }
  const fromLoaded = loadedBuiltinThemeMap?.get(themeId);
  if (fromLoaded) return fromLoaded;
  const fromInline = INLINE_VISUAL_THEMES[themeId];
  if (fromInline) return fromInline;
  const fromCache = readCachedBuiltinThemeDefinition(themeId, storage);
  if (fromCache) return fromCache;
  if (!BUILTIN_VISUAL_THEME_ID_SET.has(themeId)) {
    return INLINE_VISUAL_THEMES[DEFAULT_VISUAL_THEME]!;
  }
  const isLight = LIGHT_VISUAL_THEME_IDS.has(themeId);
  const base = isLight ? INLINE_VISUAL_THEMES['teenage-op1']! : INLINE_VISUAL_THEMES['warm-stone']!;
  return {
    id: themeId,
    name: formatFallbackThemeName(themeId),
    description: '',
    mode: isLight ? 'light' : 'dark',
    themeColor: base.themeColor,
    swatch: base.swatch,
  };
}

export function readStoredVisualTheme(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): VisualThemeId {
  const fallback = getSystemDefaultVisualTheme();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(VISUAL_THEME_STORAGE_KEY);
    return normalizeVisualTheme(raw, fallback);
  } catch {
    return fallback;
  }
}

export function writeStoredVisualTheme(
  themeId: VisualThemeId,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  if (!storage || !isValidVisualTheme(themeId)) return;
  try {
    storage.setItem(VISUAL_THEME_STORAGE_KEY, themeId);
  } catch {
    // ignore storage errors
  }
}

export function readStoredCustomVisualTheme(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): CustomVisualTheme | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CUSTOM_VISUAL_THEME_STORAGE_KEY);
    return normalizeCustomVisualTheme(raw, null);
  } catch {
    return null;
  }
}

export function writeStoredCustomVisualTheme(
  customTheme: CustomVisualTheme | null,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  if (!storage) return;
  try {
    if (!customTheme) {
      storage.removeItem(CUSTOM_VISUAL_THEME_STORAGE_KEY);
    } else {
      const normalized = normalizeCustomVisualTheme(customTheme, null);
      if (normalized) {
        storage.setItem(CUSTOM_VISUAL_THEME_STORAGE_KEY, JSON.stringify(normalized));
      }
    }
  } catch {
    // ignore storage errors
  }
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = parseHexRgb(hexA);
  const [r2, g2, b2] = parseHexRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex(r1 + (r2 - r1) * w, g1 + (g2 - g1) * w, b1 + (b2 - b1) * w);
}

export const CUSTOM_THEME_CSS_VAR_KEYS = [
  '--color-stone-50',
  '--color-stone-100',
  '--color-stone-200',
  '--color-stone-300',
  '--color-stone-400',
  '--color-stone-500',
  '--color-stone-600',
  '--color-stone-700',
  '--color-stone-800',
  '--color-stone-900',
  '--color-stone-950',
  '--color-amber-50',
  '--color-amber-100',
  '--color-amber-200',
  '--color-amber-300',
  '--color-amber-400',
  '--color-amber-500',
  '--color-amber-600',
  '--color-amber-700',
  '--color-amber-800',
  '--color-amber-900',
  '--color-amber-950',
  '--theme-bg',
  '--theme-bg-rgb',
  '--theme-fg',
  '--theme-accent',
  '--theme-thumb-ring',
  '--theme-thumb-border',
  '--theme-strong',
  '--theme-quote-border',
  '--theme-quote-fg',
  '--theme-code-bg',
  '--theme-code-fg',
] as const;

export function buildCustomThemeCssVars(custom: CustomVisualTheme): Record<string, string> {
  const isLight = custom.mode === 'light';
  const [bgR, bgG, bgB] = parseHexRgb(custom.bg);
  const [bdrR, bdrG, bdrB] = parseHexRgb(custom.border);

  // Neutral scale: 950 = bg, 900 = surface, 800 = border, 400 = muted, 100 = text
  const strongText = isLight
    ? mixHex(custom.text, '#000000', 0.25)
    : mixHex(custom.text, '#ffffff', 0.35);
  const stone200 = mixHex(custom.text, custom.muted, 0.3);
  const stone300 = mixHex(custom.text, custom.muted, 0.6);
  const stone500 = mixHex(custom.muted, custom.border, 0.3);
  const stone600 = mixHex(custom.muted, custom.border, 0.6);
  const stone700 = mixHex(custom.border, custom.muted, 0.28);

  // Accent scale (inverted in light mode so text-amber-300/400 stay legible on light surfaces)
  const lightEnd = '#ffffff';
  const darkEnd = '#000000';
  const amberVars: Record<string, string> = isLight
    ? {
        '--color-amber-50': mixHex(custom.accent, darkEnd, 0.65),
        '--color-amber-100': mixHex(custom.accent, darkEnd, 0.45),
        '--color-amber-200': mixHex(custom.accent, darkEnd, 0.22),
        '--color-amber-300': custom.accent,
        '--color-amber-400': custom.accent,
        '--color-amber-500': mixHex(custom.accent, lightEnd, 0.12),
        '--color-amber-600': mixHex(custom.accent, lightEnd, 0.28),
        '--color-amber-700': mixHex(custom.accent, lightEnd, 0.48),
        '--color-amber-800': mixHex(custom.accent, lightEnd, 0.68),
        '--color-amber-900': mixHex(custom.accent, lightEnd, 0.82),
        '--color-amber-950': mixHex(custom.accent, lightEnd, 0.91),
      }
    : {
        '--color-amber-50': mixHex(custom.accent, lightEnd, 0.88),
        '--color-amber-100': mixHex(custom.accent, lightEnd, 0.72),
        '--color-amber-200': mixHex(custom.accent, lightEnd, 0.5),
        '--color-amber-300': mixHex(custom.accent, lightEnd, 0.26),
        '--color-amber-400': custom.accent,
        '--color-amber-500': mixHex(custom.accent, darkEnd, 0.14),
        '--color-amber-600': mixHex(custom.accent, darkEnd, 0.3),
        '--color-amber-700': mixHex(custom.accent, darkEnd, 0.46),
        '--color-amber-800': mixHex(custom.accent, darkEnd, 0.62),
        '--color-amber-900': mixHex(custom.accent, darkEnd, 0.74),
        '--color-amber-950': mixHex(custom.accent, darkEnd, 0.85),
      };

  return {
    '--color-stone-50': strongText,
    '--color-stone-100': custom.text,
    '--color-stone-200': stone200,
    '--color-stone-300': stone300,
    '--color-stone-400': custom.muted,
    '--color-stone-500': stone500,
    '--color-stone-600': stone600,
    '--color-stone-700': stone700,
    '--color-stone-800': custom.border,
    '--color-stone-900': custom.surface,
    '--color-stone-950': custom.bg,
    ...amberVars,
    '--theme-bg': custom.bg,
    '--theme-bg-rgb': `${bgR} ${bgG} ${bgB}`,
    '--theme-fg': custom.text,
    '--theme-accent': custom.accent,
    '--theme-thumb-ring': `rgba(${bgR}, ${bgG}, ${bgB}, ${isLight ? 0.95 : 0.92})`,
    '--theme-thumb-border': custom.bg,
    '--theme-strong': strongText,
    '--theme-quote-border': stone700,
    '--theme-quote-fg': custom.muted,
    '--theme-code-bg': `rgba(${bdrR}, ${bdrG}, ${bdrB}, ${isLight ? 0.65 : 0.85})`,
    '--theme-code-fg': isLight ? custom.text : stone200,
  };
}

export const FAVORITE_VISUAL_THEMES_STORAGE_KEY = 'audiobook_favorite_themes';
export const MAX_FAVORITE_VISUAL_THEMES = 200;

export function normalizeFavoriteVisualThemes(raw: unknown): VisualThemeId[] {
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
  const out: VisualThemeId[] = [];
  for (const item of parsed) {
    if (typeof item !== 'string' || seen.has(item) || !isValidVisualTheme(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= MAX_FAVORITE_VISUAL_THEMES) break;
  }
  return out;
}

export function readStoredFavoriteVisualThemes(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): VisualThemeId[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(FAVORITE_VISUAL_THEMES_STORAGE_KEY);
    return normalizeFavoriteVisualThemes(raw);
  } catch {
    return [];
  }
}

export function writeStoredFavoriteVisualThemes(
  favoriteThemes: readonly VisualThemeId[],
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  if (!storage) return;
  try {
    const normalized = normalizeFavoriteVisualThemes(favoriteThemes);
    storage.setItem(FAVORITE_VISUAL_THEMES_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage errors
  }
}

export function readStoredCustomVisualThemes(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): SavedCustomVisualTheme[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(CUSTOM_VISUAL_THEMES_STORAGE_KEY);
    return normalizeSavedCustomVisualThemes(raw);
  } catch {
    return [];
  }
}

export function writeStoredCustomVisualThemes(
  customThemes: readonly SavedCustomVisualTheme[],
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  if (!storage) return;
  try {
    const normalized = normalizeSavedCustomVisualThemes(customThemes);
    storage.setItem(CUSTOM_VISUAL_THEMES_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage errors
  }
}

let pendingThemePreloadRaf: number | null = null;

function coverRgbToHex(rgb: CoverRgb): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clamp(rgb[0]), clamp(rgb[1]), clamp(rgb[2])]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}

function blendHex(baseHex: string, tintHex: string, ratio: number): string {
  const parse = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return [0, 0, 0];
    return [
      Number.parseInt(clean.slice(0, 2), 16),
      Number.parseInt(clean.slice(2, 4), 16),
      Number.parseInt(clean.slice(4, 6), 16),
    ];
  };
  const [r1, g1, b1] = parse(baseHex);
  const [r2, g2, b2] = parse(tintHex);
  const t = Math.max(0, Math.min(1, ratio));
  return coverRgbToHex([r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t]);
}

export function resolveCircadianThemeId(
  themeId: VisualThemeId,
  themeStyle?: ThemeStyleSettings | null,
  now: Date = new Date()
): VisualThemeId {
  if (!themeStyle?.circadianEnabled) {
    return normalizeVisualTheme(themeId);
  }
  const hour = now.getHours();
  const dayStart = Math.max(0, Math.min(23, Math.round(themeStyle.circadianDayStartHour)));
  const nightStart = Math.max(0, Math.min(23, Math.round(themeStyle.circadianNightStartHour)));
  const isDay =
    dayStart < nightStart
      ? hour >= dayStart && hour < nightStart
      : hour >= dayStart || hour < nightStart;
  return normalizeVisualTheme(
    isDay ? themeStyle.circadianDayTheme : themeStyle.circadianNightTheme
  );
}

const DUOTONE_SECONDARY_ACCENTS: Readonly<Record<string, string>> = {
  'synthwave-84': '#36f9f6',
  cyberpunk: '#00f0ff',
  vaporwave: '#0e7490',
  lcars: '#cc99ff',
  nostromo: '#34d399',
  risograph: '#2563eb',
  blueprint: '#fbbf24',
  arrakis: '#e08e45',
  'teenage-op1': '#0284c7',
  'walkman-sport': '#2563eb',
  'hifi-vinyl': '#4ade80',
  manuscript: '#9a6b16',
  'ghibli-meadow': '#3b82f6',
  'kyoto-dusk': '#f5b041',
  dracula: '#8be9fd',
  'tokyo-night': '#bb9af7',
  'catppuccin-mocha': '#94e2d5',
  'gruvbox-dark': '#8ec07c',
  nord: '#a3be8c',
  'monokai-pro': '#78dce8',
  'cupertino-light': '#00838f',
  'cupertino-dark': '#64d2ff',
  'space-black': '#5ac8fa',
  'mac-aqua': '#008b8b',
  'ipod-classic': '#0f766e',
  'mac-classic': '#b45309',
};

export const DUOTONE_THEME_IDS: ReadonlySet<string> = new Set(
  Object.keys(DUOTONE_SECONDARY_ACCENTS)
);

export function isDuotoneTheme(id: string): boolean {
  return DUOTONE_THEME_IDS.has(id);
}

export function deriveSecondaryAccent(accentHex: string, mode: 'dark' | 'light'): string {
  const clean = accentHex.replace('#', '');
  if (clean.length !== 6) return accentHex;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  const nextH = (h + 0.14) % 1; // +50deg harmonious companion hue
  const nextS = s < 0.08 ? 0.12 : Math.max(0.35, Math.min(0.85, s));
  const nextL =
    mode === 'light' ? Math.max(0.32, Math.min(0.46, l)) : Math.max(0.56, Math.min(0.72, l));
  const hue2rgb = (p: number, q: number, tRaw: number) => {
    let t = tRaw;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = nextL < 0.5 ? nextL * (1 + nextS) : nextL + nextS - nextL * nextS;
  const p = 2 * nextL - q;
  return coverRgbToHex([
    hue2rgb(p, q, nextH + 1 / 3) * 255,
    hue2rgb(p, q, nextH) * 255,
    hue2rgb(p, q, nextH - 1 / 3) * 255,
  ]);
}

export function resolveSecondaryAccent(
  themeId: string,
  accentHex: string,
  mode: 'dark' | 'light',
  explicitSecondary?: string
): string {
  if (explicitSecondary && isValidHexColor(explicitSecondary)) {
    return explicitSecondary.toLowerCase();
  }
  const duotone = DUOTONE_SECONDARY_ACCENTS[themeId];
  if (duotone) return duotone;
  return deriveSecondaryAccent(accentHex, mode);
}

export function buildChameleonCustomTheme(
  baseDef: VisualThemeDefinition,
  palette: CoverAmbientPalette,
  mode: Exclude<ChameleonMode, 'off'>
): CustomVisualTheme {
  const accentHex = coverRgbToHex(palette.accent);
  const secondaryAccentHex = coverRgbToHex(palette.secondary);
  if (mode === 'accent') {
    return {
      mode: baseDef.mode,
      bg: baseDef.swatch.bg,
      surface: baseDef.swatch.surface,
      border: baseDef.swatch.border,
      text: baseDef.swatch.text,
      muted: baseDef.swatch.muted,
      accent: accentHex,
      accentSecondary: secondaryAccentHex,
    };
  }
  const primaryHex = coverRgbToHex(palette.primary);
  const secondaryHex = coverRgbToHex(palette.secondary);
  const isLight = baseDef.mode === 'light';
  return {
    mode: baseDef.mode,
    bg: blendHex(baseDef.swatch.bg, primaryHex, isLight ? 0.1 : 0.24),
    surface: blendHex(baseDef.swatch.surface, secondaryHex, isLight ? 0.12 : 0.26),
    border: blendHex(baseDef.swatch.border, primaryHex, isLight ? 0.16 : 0.3),
    text: baseDef.swatch.text,
    muted: baseDef.swatch.muted,
    accent: accentHex,
    accentSecondary: secondaryAccentHex,
  };
}

const INLINE_BUILTIN_THEMES = new Set(['warm-stone', 'oled-black', 'teenage-op1']);
const BUILTIN_THEME_STYLE_ID = 'audiobook-builtin-theme-vars';
const BUILTIN_THEME_CSS_STORAGE_KEY = 'audiobook_builtin_visual_theme_css';
let builtinThemeCssCache: Record<string, string> | null = null;
let builtinThemeCssPromise: Promise<Record<string, string>> | null = null;

function injectBuiltinThemeCss(
  doc: Document,
  themeId: string,
  cssBody: string,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  if (typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function') {
    return;
  }
  const rule = `html[data-theme="${themeId}"]{${cssBody}}`;
  let styleEl = doc.getElementById(BUILTIN_THEME_STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = doc.createElement('style');
    styleEl.id = BUILTIN_THEME_STYLE_ID;
    (doc.head ?? doc.documentElement).appendChild(styleEl);
  }
  if (styleEl.textContent !== rule) {
    styleEl.textContent = rule;
  }
  try {
    storage?.setItem(BUILTIN_THEME_CSS_STORAGE_KEY, JSON.stringify({ id: themeId, css: cssBody }));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function syncBuiltinThemeCss(
  doc: Document,
  themeId: string,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  if (INLINE_BUILTIN_THEMES.has(themeId)) {
    const existing =
      typeof doc.getElementById === 'function' ? doc.getElementById(BUILTIN_THEME_STYLE_ID) : null;
    if (existing) existing.textContent = '';
    try {
      storage?.removeItem(BUILTIN_THEME_CSS_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    return;
  }
  if (builtinThemeCssCache) {
    const body = builtinThemeCssCache[themeId];
    if (body) injectBuiltinThemeCss(doc, themeId, body, storage);
    return;
  }
  if (!builtinThemeCssPromise) {
    builtinThemeCssPromise = import('./theme-css-vars').then((m) => {
      builtinThemeCssCache = m.BUILTIN_THEME_CSS_BLOCKS;
      return m.BUILTIN_THEME_CSS_BLOCKS;
    });
  }
  void builtinThemeCssPromise.then((blocks) => {
    if (doc.documentElement.dataset.theme !== themeId) return;
    const body = blocks[themeId];
    if (body) injectBuiltinThemeCss(doc, themeId, body, storage);
  });
}

function computeOnAccentColor(hex: string): string {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#ffffff';
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const r = toLinear(Number.parseInt(clean.slice(0, 2), 16));
  const g = toLinear(Number.parseInt(clean.slice(2, 4), 16));
  const b = toLinear(Number.parseInt(clean.slice(4, 6), 16));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const contrastWhite = 1.05 / (lum + 0.05);
  const contrastDark = (lum + 0.05) / 0.053;
  return contrastDark >= contrastWhite ? '#0c0a09' : '#ffffff';
}

export function applyVisualTheme(
  themeId: VisualThemeId,
  doc: Document | null = typeof document !== 'undefined' ? document : null,
  storage:
    | (Pick<Storage, 'setItem' | 'removeItem'> & Partial<Pick<Storage, 'getItem'>>)
    | null = typeof window !== 'undefined' ? window.localStorage : null,
  customThemes?: readonly SavedCustomVisualTheme[] | null,
  themeStyle?: ThemeStyleSettings | null,
  chameleonPalette?: CoverAmbientPalette | null
): VisualThemeDefinition {
  const normalizedId = normalizeVisualTheme(themeId);
  const isCustom = isCustomThemeId(normalizedId);
  const matchedSaved = isCustom ? resolveCustomVisualTheme(normalizedId, customThemes) : null;
  const resolvedCustom: CustomVisualTheme | null = isCustom
    ? matchedSaved
      ? {
          mode: matchedSaved.mode,
          bg: matchedSaved.bg,
          surface: matchedSaved.surface,
          border: matchedSaved.border,
          text: matchedSaved.text,
          muted: matchedSaved.muted,
          accent: matchedSaved.accent,
          ...(matchedSaved.accentSecondary
            ? { accentSecondary: matchedSaved.accentSecondary }
            : {}),
          ...(matchedSaved.style ? { style: matchedSaved.style } : {}),
        }
      : DEFAULT_CUSTOM_VISUAL_THEME
    : null;
  const hasExactBuiltinDef =
    isCustom ||
    INLINE_BUILTIN_THEMES.has(normalizedId) ||
    Boolean(loadedBuiltinThemeMap?.has(normalizedId)) ||
    Boolean(readCachedBuiltinThemeDefinition(normalizedId, storage));
  const def = getVisualThemeDefinition(normalizedId, customThemes, storage);
  if (!isCustom) {
    if (hasExactBuiltinDef) {
      writeCachedBuiltinThemeDefinition(def, storage);
    } else {
      void loadVisualThemePresets().then((presets) => {
        const resolvedDef = presets.get(normalizedId);
        if (!resolvedDef) return;
        writeCachedBuiltinThemeDefinition(resolvedDef, storage);
        if (doc && doc.documentElement.dataset.theme === normalizedId) {
          applyVisualTheme(normalizedId, doc, storage, customThemes, themeStyle, chameleonPalette);
        }
      });
    }
  }
  const effectiveStyle = resolveEffectiveThemeStyle(themeStyle, resolvedCustom?.style);
  const chameleonCustom =
    effectiveStyle.chameleonMode !== 'off' && chameleonPalette
      ? buildChameleonCustomTheme(def, chameleonPalette, effectiveStyle.chameleonMode)
      : null;
  const activeCustomPalette = chameleonCustom ?? resolvedCustom;

  writeStoredVisualTheme(def.id, storage);
  if (resolvedCustom) {
    writeStoredCustomVisualTheme(resolvedCustom, storage);
  }
  if (customThemes) {
    writeStoredCustomVisualThemes(customThemes, storage);
  }
  if (themeStyle) {
    writeStoredThemeStyle(themeStyle, storage);
  }
  syncNativeVisualTheme(
    activeCustomPalette ? 'custom' : def.id,
    activeCustomPalette ? JSON.stringify(activeCustomPalette) : undefined,
    JSON.stringify(effectiveStyle)
  );

  if (!doc) return def;

  const root = doc.documentElement;
  const nextThemeAttr = isCustom ? 'custom' : def.id;
  const previousThemeAttr = root.dataset.theme;
  const themeChanged = previousThemeAttr !== nextThemeAttr || Boolean(activeCustomPalette);
  const hadPreload = root.classList.contains('app-preload');
  const win = doc.defaultView;
  const prefersReducedMotion = Boolean(
    win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  );
  const docWithViewTransition = doc as Document & {
    startViewTransition?: (updateCallback: () => void) => unknown;
  };
  const useViewTransition = Boolean(
    previousThemeAttr &&
    previousThemeAttr !== nextThemeAttr &&
    !hadPreload &&
    !prefersReducedMotion &&
    typeof docWithViewTransition.startViewTransition === 'function'
  );
  const shouldSuppressTransitions = themeChanged && !hadPreload && !useViewTransition;

  const applyThemeDom = () => {
    if (shouldSuppressTransitions) {
      if (
        pendingThemePreloadRaf !== null &&
        win &&
        typeof win.cancelAnimationFrame === 'function'
      ) {
        win.cancelAnimationFrame(pendingThemePreloadRaf);
        pendingThemePreloadRaf = null;
      }
      root.classList.add('app-preload');
    }

    root.dataset.theme = nextThemeAttr;
    root.classList.toggle('dark', def.mode === 'dark');
    root.classList.toggle('light', def.mode === 'light');
    root.style.colorScheme = def.mode;
    root.style.backgroundColor = activeCustomPalette ? activeCustomPalette.bg : def.swatch.bg;
    root.style.color = activeCustomPalette ? activeCustomPalette.text : def.swatch.text;
    const effectiveAccentHex = activeCustomPalette ? activeCustomPalette.accent : def.swatch.accent;
    root.style.setProperty('--theme-on-accent', computeOnAccentColor(effectiveAccentHex));

    if (activeCustomPalette) {
      const vars = buildCustomThemeCssVars(activeCustomPalette);
      for (const [key, value] of Object.entries(vars)) {
        root.style.setProperty(key, value);
      }
      if (isCustom) {
        try {
          storage?.setItem('audiobook_custom_visual_theme_vars', JSON.stringify(vars));
        } catch {
          // Ignore storage quota or private-mode errors
        }
      }
    } else {
      for (const key of CUSTOM_THEME_CSS_VAR_KEYS) {
        root.style.removeProperty(key);
      }
      try {
        storage?.removeItem('audiobook_custom_visual_theme_vars');
      } catch {
        // Ignore storage errors
      }
      syncBuiltinThemeCss(doc, nextThemeAttr, storage);
    }

    // Apply surface & elevation style overrides
    const effectiveBorderMode =
      effectiveStyle.borderStrength <= 0 ? 'none' : effectiveStyle.borders;
    const toolbarShadow = resolveComponentShadow(effectiveStyle, 'toolbars');
    const effectiveShadowMode = toolbarShadow.shadowStrength <= 0 ? 'none' : toolbarShadow.shadows;

    if (effectiveBorderMode === 'default') {
      delete root.dataset.borders;
    } else {
      root.dataset.borders = effectiveBorderMode;
    }

    if (
      (effectiveBorderMode === 'default' || effectiveBorderMode === 'subtle') &&
      effectiveStyle.borderStrength !== 100
    ) {
      root.dataset.borderStrength = 'custom';
    } else {
      delete root.dataset.borderStrength;
    }

    for (const key of BORDER_COMPONENT_KEYS) {
      const dsKey = BORDER_DATASET_KEYS[key];
      const componentBorder = resolveComponentBorder(effectiveStyle, key);
      if (componentBorder === 'default') {
        delete root.dataset[dsKey];
      } else {
        root.dataset[dsKey] = componentBorder;
      }
    }

    if (effectiveShadowMode === 'default') {
      delete root.dataset.shadows;
    } else {
      root.dataset.shadows = effectiveShadowMode;
    }

    if (effectiveStyle.radius === 'default') {
      delete root.dataset.radius;
    } else {
      root.dataset.radius = effectiveStyle.radius;
    }

    const allNonGlass =
      effectiveStyle.headerChromeStyle !== 'glass' &&
      effectiveStyle.playerChromeStyle !== 'glass' &&
      effectiveStyle.bottomChromeStyle !== 'glass';

    if (allNonGlass) {
      root.dataset.chromeStyle = 'classic';
    } else {
      delete root.dataset.chromeStyle;
    }

    if (effectiveStyle.headerChromeStyle === 'glass') {
      delete root.dataset.headerChrome;
      delete root.dataset.topHeaderBackdrop;
      delete root.dataset.topHeaderBorder;
      delete root.dataset.stickyHeaderBackdrop;
      delete root.dataset.stickyHeaderBorder;
      delete root.dataset.stickyHeaderShadow;
    } else {
      root.dataset.headerChrome = 'classic';
      root.dataset.topHeaderBackdrop = effectiveStyle.classicTopHeaderBackdrop;
      if (effectiveStyle.classicTopHeaderBorder) {
        delete root.dataset.topHeaderBorder;
      } else {
        root.dataset.topHeaderBorder = 'off';
      }
      root.dataset.stickyHeaderBackdrop = effectiveStyle.classicStickyHeaderBackdrop;
      if (effectiveStyle.classicStickyHeaderBorder) {
        delete root.dataset.stickyHeaderBorder;
      } else {
        root.dataset.stickyHeaderBorder = 'off';
      }
      if (effectiveStyle.classicStickyHeaderShadow) {
        delete root.dataset.stickyHeaderShadow;
      } else {
        root.dataset.stickyHeaderShadow = 'off';
      }
    }
    if (effectiveStyle.playerChromeStyle === 'glass') {
      delete root.dataset.playerChrome;
    } else {
      root.dataset.playerChrome =
        effectiveStyle.classicPlayerBackdrop === 'solid' ? 'solid' : 'classic';
    }
    if (effectiveStyle.playerShadow) {
      delete root.dataset.playerShadow;
    } else {
      root.dataset.playerShadow = 'off';
    }
    if (effectiveStyle.bottomChromeStyle === 'glass') {
      delete root.dataset.bottomChrome;
    } else {
      root.dataset.bottomChrome =
        effectiveStyle.classicBottomBackdrop === 'solid'
          ? 'solid'
          : effectiveStyle.classicBottomBackdrop === 'hidden'
            ? 'hidden'
            : 'classic';
    }
    if (effectiveStyle.navMenuBorder) {
      delete root.dataset.navMenuBorder;
    } else {
      root.dataset.navMenuBorder = 'off';
    }

    if (effectiveStyle.headerGlassPill) {
      delete root.dataset.headerGlassPill;
    } else {
      root.dataset.headerGlassPill = 'off';
    }

    if (effectiveStyle.bottomChromeStyle === 'glass' && effectiveStyle.floatingMobileChrome) {
      root.dataset.floatingMobileChrome = effectiveStyle.floatingMobileChromeShape;
      if (effectiveStyle.floatingMobileChromeCompact) {
        root.dataset.floatingMobileChromeCompact = 'on';
      } else {
        delete root.dataset.floatingMobileChromeCompact;
      }
    } else {
      delete root.dataset.floatingMobileChrome;
      delete root.dataset.floatingMobileChromeCompact;
    }

    const playerGlassSplit =
      effectiveStyle.playerChromeStyle !== effectiveStyle.bottomChromeStyle ||
      (effectiveStyle.playerChromeStyle === 'glass' &&
        effectiveStyle.bottomChromeStyle === 'glass' &&
        (effectiveStyle.playerGlassOpacity !== effectiveStyle.bottomGlassOpacity ||
          effectiveStyle.playerGlassBlur !== effectiveStyle.bottomGlassBlur ||
          effectiveStyle.playerGlassBorder !== effectiveStyle.bottomGlassBorder ||
          effectiveStyle.playerGlassSheen !== effectiveStyle.bottomGlassSheen ||
          effectiveStyle.playerGlassSaturation !== effectiveStyle.bottomGlassSaturation ||
          effectiveStyle.playerGlassFrost !== effectiveStyle.bottomGlassFrost ||
          effectiveStyle.playerGlassNoise !== effectiveStyle.bottomGlassNoise ||
          effectiveStyle.playerGlassBrightness !== effectiveStyle.bottomGlassBrightness ||
          effectiveStyle.playerGlassContrast !== effectiveStyle.bottomGlassContrast));
    if (playerGlassSplit) {
      root.dataset.playerGlassSplit = 'true';
    } else {
      delete root.dataset.playerGlassSplit;
    }

    const resolvedSurfaceEffect: ResolvedSurfaceEffect =
      effectiveStyle.surfaceEffectStrength <= 0
        ? 'none'
        : effectiveStyle.surfaceEffect === 'auto'
          ? (def.defaultSurfaceEffect ?? 'none')
          : effectiveStyle.surfaceEffect;

    if (resolvedSurfaceEffect === 'none') {
      delete root.dataset.surfaceEffect;
    } else {
      root.dataset.surfaceEffect = resolvedSurfaceEffect;
    }

    for (const key of THEME_STYLE_CSS_VAR_KEYS) {
      root.style.removeProperty(key);
    }
    const resolvedSecondaryAccent = resolveSecondaryAccent(
      def.id,
      activeCustomPalette ? activeCustomPalette.accent : def.swatch.accent,
      def.mode,
      activeCustomPalette?.accentSecondary ?? def.swatch.accentSecondary
    );
    root.style.setProperty('--theme-accent-2', resolvedSecondaryAccent);
    try {
      win?.localStorage?.setItem('audiobook_visual_theme_accent2', resolvedSecondaryAccent);
    } catch {
      // Ignore storage errors in restricted/private contexts
    }

    const styleVars = buildThemeStyleCssVars(
      effectiveStyle,
      def.mode,
      activeCustomPalette ? activeCustomPalette.accent : def.swatch.accent
    );
    for (const [key, value] of Object.entries(styleVars)) {
      root.style.setProperty(key, value);
    }

    if (doc.body) {
      doc.body.style.backgroundColor = '';
      doc.body.style.color = '';
    }

    setBaseStatusBarThemeColor(def.themeColor, doc);

    const colorSchemeMeta = doc.querySelector('meta[name="color-scheme"]');
    if (colorSchemeMeta) {
      colorSchemeMeta.setAttribute('content', def.mode);
    }

    if (shouldSuppressTransitions) {
      // oxlint-disable-next-line typescript/no-meaningless-void-operator -- intentional synchronous layout reflow
      void root.offsetHeight;
      if (win && typeof win.requestAnimationFrame === 'function') {
        pendingThemePreloadRaf = win.requestAnimationFrame(() => {
          pendingThemePreloadRaf = null;
          root.classList.remove('app-preload');
        });
      } else {
        root.classList.remove('app-preload');
      }
    }
  };

  if (useViewTransition && docWithViewTransition.startViewTransition) {
    docWithViewTransition.startViewTransition(applyThemeDom);
  } else {
    applyThemeDom();
  }

  return def;
}
