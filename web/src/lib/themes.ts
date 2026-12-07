import { syncNativeVisualTheme } from './native-bridge';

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
  'custom',
] as const;

export type BuiltinVisualThemeId = (typeof VISUAL_THEME_IDS)[number];
export type VisualThemeId = BuiltinVisualThemeId | `custom:${string}`;

export const DEFAULT_VISUAL_THEME: VisualThemeId = 'oled-black';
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

export interface VisualThemeSwatch {
  bg: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
}

export interface VisualThemeDefinition {
  id: VisualThemeId;
  name: string;
  description: string;
  mode: 'dark' | 'light';
  themeColor: string;
  swatch: VisualThemeSwatch;
}

export const VISUAL_THEMES: readonly VisualThemeDefinition[] = [
  {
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
  {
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
  {
    id: 'graphite',
    name: 'Graphite',
    description: 'Neutral studio charcoal with monochrome silver',
    mode: 'dark',
    themeColor: '#121214',
    swatch: {
      bg: '#121214',
      surface: '#1b1b1f',
      border: '#2c2c32',
      text: '#f4f4f5',
      muted: '#a1a1aa',
      accent: '#d4d4d8',
    },
  },
  {
    id: 'gunmetal',
    name: 'Gunmetal',
    description: 'Cool steel-gray with subtle steel-blue accents',
    mode: 'dark',
    themeColor: '#16191d',
    swatch: {
      bg: '#16191d',
      surface: '#20252b',
      border: '#313842',
      text: '#f1f5f9',
      muted: '#9aa4b2',
      accent: '#93c5fd',
    },
  },
  {
    id: 'ash-amber',
    name: 'Ash & Amber',
    description: 'Soft medium-dark ash gray with warm gold accents',
    mode: 'dark',
    themeColor: '#1c1d20',
    swatch: {
      bg: '#1c1d20',
      surface: '#27292e',
      border: '#3a3d45',
      text: '#f3f4f6',
      muted: '#a1a7b3',
      accent: '#f59e0b',
    },
  },
  {
    id: 'midnight-blue',
    name: 'Midnight Blue',
    description: 'Deep navy slate with cool sky-blue accents',
    mode: 'dark',
    themeColor: '#070d19',
    swatch: {
      bg: '#070d19',
      surface: '#0f172a',
      border: '#1e293b',
      text: '#f1f5f9',
      muted: '#94a3b8',
      accent: '#38bdf8',
    },
  },
  {
    id: 'deep-forest',
    name: 'Deep Forest',
    description: 'Quiet pine charcoal with emerald accents',
    mode: 'dark',
    themeColor: '#07110d',
    swatch: {
      bg: '#07110d',
      surface: '#0e1d17',
      border: '#1b3128',
      text: '#ecfdf5',
      muted: '#8fb3a4',
      accent: '#34d399',
    },
  },
  {
    id: 'nordic-frost',
    name: 'Nordic Frost',
    description: 'Arctic slate blue-gray with icy cyan accents',
    mode: 'dark',
    themeColor: '#141923',
    swatch: {
      bg: '#141923',
      surface: '#1e2533',
      border: '#2e384b',
      text: '#eceff4',
      muted: '#9aa8be',
      accent: '#88c0d0',
    },
  },
  {
    id: 'velvet-plum',
    name: 'Velvet Plum',
    description: 'Deep aubergine violet with luminous lavender',
    mode: 'dark',
    themeColor: '#110b18',
    swatch: {
      bg: '#110b18',
      surface: '#1c1227',
      border: '#312042',
      text: '#f5f0ff',
      muted: '#ad9cc4',
      accent: '#c084fc',
    },
  },
  {
    id: 'crimson-study',
    name: 'Crimson Study',
    description: 'Moody mahogany library with warm ruby accents',
    mode: 'dark',
    themeColor: '#140b0c',
    swatch: {
      bg: '#140b0c',
      surface: '#211315',
      border: '#382024',
      text: '#fdf2f4',
      muted: '#bfa0a5',
      accent: '#fb7185',
    },
  },
  {
    id: 'sunset-copper',
    name: 'Sunset Copper',
    description: 'Warm espresso charcoal with burnished copper',
    mode: 'dark',
    themeColor: '#120e0b',
    swatch: {
      bg: '#120e0b',
      surface: '#1f1712',
      border: '#36281f',
      text: '#fcf6f0',
      muted: '#bba696',
      accent: '#fb923c',
    },
  },
  {
    id: 'slate-dusk',
    name: 'Slate Dusk',
    description: 'Soft medium slate twilight with periwinkle accents',
    mode: 'dark',
    themeColor: '#262b36',
    swatch: {
      bg: '#262b36',
      surface: '#313746',
      border: '#444c60',
      text: '#f1f5f9',
      muted: '#aeb7c9',
      accent: '#818cf8',
    },
  },
  {
    id: 'warm-taupe',
    name: 'Warm Taupe',
    description: 'Cozy mid-tone mocha taupe with soft honey accents',
    mode: 'dark',
    themeColor: '#2c2623',
    swatch: {
      bg: '#2c2623',
      surface: '#38302c',
      border: '#4e433d',
      text: '#f5f0eb',
      muted: '#bfb2a8',
      accent: '#eab308',
    },
  },
  {
    id: 'overcast',
    name: 'Overcast',
    description: 'Low-glare overcast gray with deep steel-blue ink',
    mode: 'light',
    themeColor: '#dce1e8',
    swatch: {
      bg: '#dce1e8',
      surface: '#e8ecf1',
      border: '#c2cbd6',
      text: '#161f2c',
      muted: '#4d5b6e',
      accent: '#2563eb',
    },
  },
  {
    id: 'sandstone',
    name: 'Sandstone',
    description: 'Muted desert sandstone with burnt sienna accents',
    mode: 'light',
    themeColor: '#e5ddd0',
    swatch: {
      bg: '#e5ddd0',
      surface: '#efe9df',
      border: '#cdc2b0',
      text: '#272018',
      muted: '#5f5446',
      accent: '#c2410c',
    },
  },
  {
    id: 'warm-paper',
    name: 'Warm Paper',
    description: 'Soft sepia parchment with rich amber ink',
    mode: 'light',
    themeColor: '#f7f2e8',
    swatch: {
      bg: '#f7f2e8',
      surface: '#fffcf7',
      border: '#dfd6c5',
      text: '#29231d',
      muted: '#6e6459',
      accent: '#b45309',
    },
  },
  {
    id: 'clean-light',
    name: 'Clean Light',
    description: 'Crisp daylight surfaces with indigo accents',
    mode: 'light',
    themeColor: '#f4f6fa',
    swatch: {
      bg: '#f4f6fa',
      surface: '#ffffff',
      border: '#dbe2ec',
      text: '#0f172a',
      muted: '#64748b',
      accent: '#2563eb',
    },
  },
  {
    id: 'sage-mist',
    name: 'Sage Mist',
    description: 'Calm botanical sage light surfaces with teal',
    mode: 'light',
    themeColor: '#f1f5f2',
    swatch: {
      bg: '#f1f5f2',
      surface: '#fbfdfb',
      border: '#d3dfd7',
      text: '#13241d',
      muted: '#536d61',
      accent: '#0f766e',
    },
  },
  {
    id: 'rose-quartz',
    name: 'Rose Quartz',
    description: 'Soft blush-ivory surfaces with berry-rose ink',
    mode: 'light',
    themeColor: '#faf3f4',
    swatch: {
      bg: '#faf3f4',
      surface: '#fffcfd',
      border: '#e6d3d7',
      text: '#2b171d',
      muted: '#7a5c65',
      accent: '#be185d',
    },
  },
  {
    id: 'lavender-cloud',
    name: 'Lavender Cloud',
    description: 'Airy lilac-white surfaces with rich violet ink',
    mode: 'light',
    themeColor: '#f4f1fa',
    swatch: {
      bg: '#f4f1fa',
      surface: '#fcfaff',
      border: '#ddd6ee',
      text: '#211833',
      muted: '#62567c',
      accent: '#7c3aed',
    },
  },
  {
    id: 'coastal-breeze',
    name: 'Coastal Breeze',
    description: 'Breezy sea-glass sky surfaces with ocean cyan',
    mode: 'light',
    themeColor: '#eff6f9',
    swatch: {
      bg: '#eff6f9',
      surface: '#f9fdff',
      border: '#cfe2eb',
      text: '#0f2530',
      muted: '#4b6b7a',
      accent: '#0284c7',
    },
  },
  {
    id: 'solarized-cream',
    name: 'Solarized Cream',
    description: 'Classic warm solarized cream with teal-cobalt ink',
    mode: 'light',
    themeColor: '#f5eedc',
    swatch: {
      bg: '#f5eedc',
      surface: '#fdf8eb',
      border: '#dfd5bc',
      text: '#223036',
      muted: '#5e6d73',
      accent: '#0d9488',
    },
  },
  {
    id: 'nordic-snow',
    name: 'Nordic Snow',
    description: 'Crisp frosted snow with arctic slate-blue accents',
    mode: 'light',
    themeColor: '#eef1f6',
    swatch: {
      bg: '#eef1f6',
      surface: '#f8fafc',
      border: '#d3dce8',
      text: '#1e293b',
      muted: '#55657d',
      accent: '#3b82f6',
    },
  },
] as const;

const THEME_BY_ID = new Map<VisualThemeId, VisualThemeDefinition>(
  VISUAL_THEMES.map((theme) => [theme.id, theme])
);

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
  return {
    mode: parsed.mode,
    bg: parsed.bg.toLowerCase(),
    surface: parsed.surface.toLowerCase(),
    border: parsed.border.toLowerCase(),
    text: parsed.text.toLowerCase(),
    muted: parsed.muted.toLowerCase(),
    accent: parsed.accent.toLowerCase(),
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
    typeof value === 'string' && (isCustomThemeId(value) || THEME_BY_ID.has(value as VisualThemeId))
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
  customThemes?: readonly SavedCustomVisualTheme[] | null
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
  return THEME_BY_ID.get(themeId) ?? THEME_BY_ID.get(DEFAULT_VISUAL_THEME)!;
}

export function readStoredVisualTheme(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): VisualThemeId {
  if (!storage) return DEFAULT_VISUAL_THEME;
  try {
    const raw = storage.getItem(VISUAL_THEME_STORAGE_KEY);
    return normalizeVisualTheme(raw, DEFAULT_VISUAL_THEME);
  } catch {
    return DEFAULT_VISUAL_THEME;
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
  '--theme-accent-underline',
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
  const [accR, accG, accB] = parseHexRgb(custom.accent);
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
    '--theme-accent-underline': `rgba(${accR}, ${accG}, ${accB}, ${isLight ? 0.45 : 0.5})`,
    '--theme-thumb-ring': `rgba(${bgR}, ${bgG}, ${bgB}, ${isLight ? 0.95 : 0.92})`,
    '--theme-thumb-border': custom.bg,
    '--theme-strong': strongText,
    '--theme-quote-border': stone700,
    '--theme-quote-fg': custom.muted,
    '--theme-code-bg': `rgba(${bdrR}, ${bdrG}, ${bdrB}, ${isLight ? 0.65 : 0.85})`,
    '--theme-code-fg': isLight ? custom.text : stone200,
  };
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

export function applyVisualTheme(
  themeId: VisualThemeId,
  doc: Document | null = typeof document !== 'undefined' ? document : null,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
  customThemes?: readonly SavedCustomVisualTheme[] | null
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
        }
      : DEFAULT_CUSTOM_VISUAL_THEME
    : null;
  const def = getVisualThemeDefinition(normalizedId, customThemes);
  writeStoredVisualTheme(def.id, storage);
  if (resolvedCustom) {
    writeStoredCustomVisualTheme(resolvedCustom, storage);
  }
  if (customThemes) {
    writeStoredCustomVisualThemes(customThemes, storage);
  }
  syncNativeVisualTheme(
    isCustom ? 'custom' : def.id,
    resolvedCustom ? JSON.stringify(resolvedCustom) : undefined
  );

  if (!doc) return def;

  const root = doc.documentElement;
  const nextThemeAttr = isCustom ? 'custom' : def.id;
  const themeChanged = root.dataset.theme !== nextThemeAttr || isCustom;
  const hadPreload = root.classList.contains('app-preload');
  const shouldSuppressTransitions = themeChanged && !hadPreload;
  const win = doc.defaultView;

  if (shouldSuppressTransitions) {
    if (pendingThemePreloadRaf !== null && win && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(pendingThemePreloadRaf);
      pendingThemePreloadRaf = null;
    }
    root.classList.add('app-preload');
  }

  root.dataset.theme = nextThemeAttr;
  root.classList.toggle('dark', def.mode === 'dark');
  root.classList.toggle('light', def.mode === 'light');
  root.style.colorScheme = def.mode;
  root.style.backgroundColor = def.swatch.bg;
  root.style.color = def.swatch.text;

  if (isCustom && resolvedCustom) {
    const vars = buildCustomThemeCssVars(resolvedCustom);
    for (const [key, value] of Object.entries(vars)) {
      root.style.setProperty(key, value);
    }
  } else {
    for (const key of CUSTOM_THEME_CSS_VAR_KEYS) {
      root.style.removeProperty(key);
    }
  }

  if (doc.body) {
    doc.body.style.backgroundColor = '';
    doc.body.style.color = '';
  }

  const themeColorMeta = doc.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', def.themeColor);
  }

  const colorSchemeMeta = doc.querySelector('meta[name="color-scheme"]');
  if (colorSchemeMeta) {
    colorSchemeMeta.setAttribute('content', def.mode);
  }

  if (shouldSuppressTransitions) {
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

  return def;
}
