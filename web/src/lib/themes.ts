import type { CoverAmbientPalette, CoverRgb } from './cover-palette';
import { syncNativeVisualTheme } from './native-bridge';
import {
  buildThemeStyleCssVars,
  type ChameleonMode,
  normalizeThemeStyleOverride,
  type ResolvedSurfaceEffect,
  resolveEffectiveThemeStyle,
  THEME_STYLE_CSS_VAR_KEYS,
  type ThemeStyleOverride,
  type ThemeStyleSettings,
  writeStoredThemeStyle,
} from './theme-style';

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

export interface VisualThemeSwatch {
  bg: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentSecondary?: string;
}

export type VisualThemeGroup =
  | 'classic'
  | 'hardware'
  | 'editorial'
  | 'retro'
  | 'atmospheric'
  | 'developer';

export interface VisualThemeDefinition {
  id: VisualThemeId;
  name: string;
  description: string;
  mode: 'dark' | 'light';
  group?: VisualThemeGroup;
  defaultSurfaceEffect?: Exclude<ResolvedSurfaceEffect, 'none'>;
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
  {
    id: 'dracula',
    name: 'Dracula',
    description: 'Iconic dark purple-slate editor palette with vibrant violet',
    mode: 'dark',
    group: 'developer',
    themeColor: '#282a36',
    swatch: {
      bg: '#282a36',
      surface: '#313442',
      border: '#44475a',
      text: '#f8f8f2',
      muted: '#909cc2',
      accent: '#bd93f9',
    },
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    description: 'Deep indigo night IDE canvas with electric sky-blue accents',
    mode: 'dark',
    group: 'developer',
    themeColor: '#1a1b26',
    swatch: {
      bg: '#1a1b26',
      surface: '#24283b',
      border: '#3b4261',
      text: '#c0caf5',
      muted: '#828bb8',
      accent: '#7aa2f7',
    },
  },
  {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha',
    description: 'Soothing dark pastel surfaces with warm mauve accents',
    mode: 'dark',
    group: 'developer',
    themeColor: '#1e1e2e',
    swatch: {
      bg: '#1e1e2e',
      surface: '#2a2a3c',
      border: '#45475a',
      text: '#cdd6f4',
      muted: '#9399b2',
      accent: '#cba6f7',
    },
  },
  {
    id: 'gruvbox-dark',
    name: 'Gruvbox Dark',
    description: 'Retro warm earthy Vim and terminal palette with golden yellow',
    mode: 'dark',
    group: 'developer',
    themeColor: '#282828',
    swatch: {
      bg: '#282828',
      surface: '#32302f',
      border: '#504945',
      text: '#ebdbb2',
      muted: '#a89984',
      accent: '#fabd2f',
    },
  },
  {
    id: 'one-dark',
    name: 'One Dark',
    description: 'Classic Atom and VS Code One Dark Pro with crisp sky blue',
    mode: 'dark',
    group: 'developer',
    themeColor: '#21252b',
    swatch: {
      bg: '#21252b',
      surface: '#282c34',
      border: '#3e4451',
      text: '#d7dae0',
      muted: '#8b929e',
      accent: '#61afef',
    },
  },
  {
    id: 'monokai-pro',
    name: 'Monokai Pro',
    description: 'Warm Sublime and VS Code charcoal with sun-gold highlights',
    mode: 'dark',
    group: 'developer',
    themeColor: '#221f22',
    swatch: {
      bg: '#221f22',
      surface: '#2d2a2e',
      border: '#49464b',
      text: '#fcfcfa',
      muted: '#9e9b9e',
      accent: '#ffd866',
    },
  },
  {
    id: 'solarized-dark',
    name: 'Solarized Dark',
    description: 'Precision dark teal-slate terminal palette with cyan accents',
    mode: 'dark',
    group: 'developer',
    themeColor: '#002b36',
    swatch: {
      bg: '#002b36',
      surface: '#073642',
      border: '#1a4b57',
      text: '#eee8d5',
      muted: '#93a1a1',
      accent: '#2aa198',
    },
  },
  {
    id: 'github-dark',
    name: 'GitHub Dark',
    description: 'Clean GitHub Dark Default charcoal with crisp blue accents',
    mode: 'dark',
    group: 'developer',
    themeColor: '#0d1117',
    swatch: {
      bg: '#0d1117',
      surface: '#161b22',
      border: '#30363d',
      text: '#e6edf3',
      muted: '#8b949e',
      accent: '#58a6ff',
    },
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    description: 'Soho muted indigo night with soft pine-rose accents',
    mode: 'dark',
    group: 'developer',
    themeColor: '#191724',
    swatch: {
      bg: '#191724',
      surface: '#1f1d2e',
      border: '#393552',
      text: '#e0def4',
      muted: '#908caa',
      accent: '#ebbcba',
    },
  },
  {
    id: 'kanagawa',
    name: 'Kanagawa',
    description: 'Neovim wave dark ink with serene surf-blue accents',
    mode: 'dark',
    group: 'developer',
    themeColor: '#1f1f28',
    swatch: {
      bg: '#1f1f28',
      surface: '#2a2a37',
      border: '#363646',
      text: '#dcd7ba',
      muted: '#938aa9',
      accent: '#7e9cd8',
    },
  },
  {
    id: 'vscode-dark',
    name: 'VS Code Dark+',
    description: 'Classic VS Code Dark Modern neutral gray with vivid blue',
    mode: 'dark',
    group: 'developer',
    themeColor: '#181818',
    swatch: {
      bg: '#181818',
      surface: '#1f1f1f',
      border: '#3c3c3c',
      text: '#d4d4d4',
      muted: '#9d9d9d',
      accent: '#3794ff',
    },
  },
  {
    id: 'phosphor-terminal',
    name: 'Phosphor Terminal',
    description: 'Retro green-on-black CRT terminal with glowing phosphor green',
    mode: 'dark',
    group: 'developer',
    themeColor: '#080c08',
    swatch: {
      bg: '#080c08',
      surface: '#0f170f',
      border: '#1e331e',
      text: '#d8f5d8',
      muted: '#78a878',
      accent: '#33ff66',
    },
  },
  {
    id: 'catppuccin-latte',
    name: 'Catppuccin Latte',
    description: 'Soothing pastel daylight canvas with rich mauve accents',
    mode: 'light',
    group: 'developer',
    themeColor: '#eff1f5',
    swatch: {
      bg: '#eff1f5',
      surface: '#f8f9fc',
      border: '#ccd0da',
      text: '#4c4f69',
      muted: '#6c6f85',
      accent: '#8839ef',
    },
  },
  {
    id: 'gruvbox-light',
    name: 'Gruvbox Light',
    description: 'Warm retro Vim parchment with burnt-orange ink',
    mode: 'light',
    group: 'developer',
    themeColor: '#f2e5bc',
    swatch: {
      bg: '#f2e5bc',
      surface: '#fbf1c7',
      border: '#d5c4a1',
      text: '#3c3836',
      muted: '#665c54',
      accent: '#d65d0e',
    },
  },
  {
    id: 'github-light',
    name: 'GitHub Light',
    description: 'Crisp GitHub Light Default surfaces with signature blue ink',
    mode: 'light',
    group: 'developer',
    themeColor: '#f6f8fa',
    swatch: {
      bg: '#f6f8fa',
      surface: '#ffffff',
      border: '#d0d7de',
      text: '#1f2328',
      muted: '#656d76',
      accent: '#0969da',
    },
  },
  {
    id: 'rose-pine-dawn',
    name: 'Rosé Pine Dawn',
    description: 'Soft warm paper surfaces with muted rose-pine ink',
    mode: 'light',
    group: 'developer',
    themeColor: '#faf4ed',
    swatch: {
      bg: '#faf4ed',
      surface: '#fffaf3',
      border: '#dfdad9',
      text: '#575279',
      muted: '#797593',
      accent: '#b4637a',
    },
  },
  // Retro & Neon
  {
    id: 'synthwave-84',
    name: "SynthWave '84",
    description: 'Deep retro-futuristic indigo with electric magenta glow',
    mode: 'dark',
    group: 'retro',
    defaultSurfaceEffect: 'neon-glow',
    themeColor: '#1a102b',
    swatch: {
      bg: '#1a102b',
      surface: '#26173e',
      border: '#3d2661',
      text: '#f5ebff',
      muted: '#b59cd6',
      accent: '#ff2e97',
    },
  },
  {
    id: 'cyberpunk',
    name: 'Cyberpunk',
    description: 'Nocturnal Night City obsidian with high-voltage yellow',
    mode: 'dark',
    group: 'retro',
    defaultSurfaceEffect: 'neon-glow',
    themeColor: '#0b0c14',
    swatch: {
      bg: '#0b0c14',
      surface: '#151726',
      border: '#2b2f4a',
      text: '#f2f5ff',
      muted: '#949dc2',
      accent: '#fcee0a',
    },
  },
  {
    id: 'pipboy-amber',
    name: 'Pip-Boy Amber',
    description: 'Warm monochrome amber CRT display with crisp scanlines',
    mode: 'dark',
    group: 'retro',
    defaultSurfaceEffect: 'scanlines',
    themeColor: '#120d05',
    swatch: {
      bg: '#120d05',
      surface: '#1c1408',
      border: '#3b290f',
      text: '#ffcf70',
      muted: '#b88635',
      accent: '#ffb000',
    },
  },
  {
    id: 'matrix',
    name: 'Matrix',
    description: 'Digital rain emerald on pitch-black CRT glass',
    mode: 'dark',
    group: 'retro',
    defaultSurfaceEffect: 'scanlines',
    themeColor: '#030804',
    swatch: {
      bg: '#030804',
      surface: '#09140b',
      border: '#17361d',
      text: '#d4ffe0',
      muted: '#66b87a',
      accent: '#00ff41',
    },
  },
  {
    id: 'gameboy-dmg',
    name: 'Game Boy DMG',
    description: 'Classic olive-green dot-matrix handheld screen',
    mode: 'light',
    group: 'retro',
    defaultSurfaceEffect: 'scanlines',
    themeColor: '#cadc9f',
    swatch: {
      bg: '#cadc9f',
      surface: '#d7e6b3',
      border: '#8bac0f',
      text: '#0f380f',
      muted: '#306230',
      accent: '#306230',
    },
  },
  {
    id: 'vaporwave',
    name: 'Vaporwave',
    description: 'Dreamy pastel sunset lavender with hot pink & teal accents',
    mode: 'light',
    group: 'retro',
    defaultSurfaceEffect: 'neon-glow',
    themeColor: '#f7ecff',
    swatch: {
      bg: '#f7ecff',
      surface: '#fff7ff',
      border: '#e2c4f5',
      text: '#2d1b4e',
      muted: '#6e5299',
      accent: '#ff4da6',
    },
  },
  // Atmospheric
  {
    id: 'espresso',
    name: 'Espresso',
    description: 'Rich dark-roast coffee canvas with warm crema gold',
    mode: 'dark',
    group: 'atmospheric',
    themeColor: '#140e0b',
    swatch: {
      bg: '#140e0b',
      surface: '#211813',
      border: '#382921',
      text: '#f5ebe4',
      muted: '#b0998b',
      accent: '#d99b52',
    },
  },
  {
    id: 'kyoto-dusk',
    name: 'Kyoto Dusk',
    description: 'Twilight temple indigo lit by warm vermilion lanterns',
    mode: 'dark',
    group: 'atmospheric',
    themeColor: '#12131f',
    swatch: {
      bg: '#12131f',
      surface: '#1c1e30',
      border: '#2e324d',
      text: '#f2f0ec',
      muted: '#9b9db8',
      accent: '#e85d4a',
    },
  },
  {
    id: 'ocean-abyss',
    name: 'Ocean Abyss',
    description: 'Deep pelagic trench navy with bioluminescent cyan',
    mode: 'dark',
    group: 'atmospheric',
    themeColor: '#06111a',
    swatch: {
      bg: '#06111a',
      surface: '#0c1d2b',
      border: '#19354a',
      text: '#e6f4fa',
      muted: '#7ea6bf',
      accent: '#22d3ee',
    },
  },
  {
    id: 'autumn-library',
    name: 'Autumn Library',
    description: 'Warm parchment pages with aged leather & burnt sienna',
    mode: 'light',
    group: 'atmospheric',
    defaultSurfaceEffect: 'paper-grain',
    themeColor: '#f5ede0',
    swatch: {
      bg: '#f5ede0',
      surface: '#fcf7ee',
      border: '#dfd0ba',
      text: '#332418',
      muted: '#735b48',
      accent: '#b8532a',
    },
  },
  {
    id: 'matcha',
    name: 'Matcha',
    description: 'Soft ceremonial green tea over natural rice paper',
    mode: 'light',
    group: 'atmospheric',
    defaultSurfaceEffect: 'paper-grain',
    themeColor: '#f2f5eb',
    swatch: {
      bg: '#f2f5eb',
      surface: '#fafcf7',
      border: '#d3dec4',
      text: '#1f2e1c',
      muted: '#596e54',
      accent: '#4f7a3e',
    },
  },
  {
    id: 'desert-mirage',
    name: 'Desert Mirage',
    description: 'Sunlit sandstone & warm terracotta earth tones',
    mode: 'light',
    group: 'atmospheric',
    defaultSurfaceEffect: 'paper-grain',
    themeColor: '#f7efe6',
    swatch: {
      bg: '#f7efe6',
      surface: '#fffaf5',
      border: '#e5d2bf',
      text: '#3b261d',
      muted: '#826356',
      accent: '#c9643b',
    },
  },
  // Additional Terminal & IDE
  {
    id: 'nord',
    name: 'Nord',
    description: 'Arctic bluish-gray polar night with frost cyan accents',
    mode: 'dark',
    group: 'developer',
    themeColor: '#2e3440',
    swatch: {
      bg: '#2e3440',
      surface: '#3b4252',
      border: '#4c566a',
      text: '#eceff4',
      muted: '#a5b1c4',
      accent: '#88c0d0',
    },
  },
  {
    id: 'everforest-dark',
    name: 'Everforest Dark',
    description: 'Comfortable earthy forest slate with gentle sage green',
    mode: 'dark',
    group: 'developer',
    themeColor: '#272e33',
    swatch: {
      bg: '#272e33',
      surface: '#2e383c',
      border: '#414b50',
      text: '#d3c6aa',
      muted: '#859289',
      accent: '#a7c080',
    },
  },
  {
    id: 'ayu-mirage',
    name: 'Ayu Mirage',
    description: 'Deep twilight slate-blue with warm tangerine gold',
    mode: 'dark',
    group: 'developer',
    themeColor: '#1f2430',
    swatch: {
      bg: '#1f2430',
      surface: '#272d3b',
      border: '#374054',
      text: '#cbccc6',
      muted: '#707a8c',
      accent: '#ffcc66',
    },
  },
  {
    id: 'catppuccin-macchiato',
    name: 'Catppuccin Macchiato',
    description: 'Balanced mid-dark indigo with soothing pastel mauve',
    mode: 'dark',
    group: 'developer',
    themeColor: '#24273a',
    swatch: {
      bg: '#24273a',
      surface: '#30344c',
      border: '#494d64',
      text: '#cad3f5',
      muted: '#939ab7',
      accent: '#c6a0f6',
    },
  },
  {
    id: 'everforest-light',
    name: 'Everforest Light',
    description: 'Soft warm cream parchment with natural forest-green ink',
    mode: 'light',
    group: 'developer',
    defaultSurfaceEffect: 'paper-grain',
    themeColor: '#fdf6e3',
    swatch: {
      bg: '#fdf6e3',
      surface: '#f4f0d9',
      border: '#e0dcc7',
      text: '#5c6a72',
      muted: '#829181',
      accent: '#8da101',
    },
  },
  {
    id: 'flexoki-light',
    name: 'Flexoki Light',
    description: 'Inky warm paper palette crafted for long-form reading',
    mode: 'light',
    group: 'developer',
    defaultSurfaceEffect: 'paper-grain',
    themeColor: '#fffcf0',
    swatch: {
      bg: '#fffcf0',
      surface: '#f2f0e5',
      border: '#dad8ce',
      text: '#100f0f',
      muted: '#6f6e69',
      accent: '#205ea6',
    },
  },
  // Hardware & Analog
  {
    id: 'walkman-sport',
    name: 'Walkman Sport',
    description: 'Iconic cassette-era yellow shell, charcoal trim & warm orange LED',
    mode: 'light',
    group: 'hardware',
    defaultSurfaceEffect: 'dot-matrix',
    themeColor: '#f7d94c',
    swatch: {
      bg: '#f7d94c',
      surface: '#fff4bd',
      border: '#d6b62f',
      text: '#1c1b18',
      muted: '#59533f',
      accent: '#e85d1a',
    },
  },
  {
    id: 'hifi-vinyl',
    name: 'Hi-Fi Vinyl',
    description: 'Deep walnut cabinet, brushed champagne & warm VU-meter amber',
    mode: 'dark',
    group: 'hardware',
    defaultSurfaceEffect: 'film-grain',
    themeColor: '#16110d',
    swatch: {
      bg: '#16110d',
      surface: '#241c16',
      border: '#3d3025',
      text: '#f4eadc',
      muted: '#b5a38e',
      accent: '#e5a93c',
    },
  },
  {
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
  {
    id: 'eink-paper',
    name: 'E-Ink Paper',
    description: 'Matte monochrome e-reader canvas with zero visual distraction',
    mode: 'light',
    group: 'hardware',
    defaultSurfaceEffect: 'paper-grain',
    themeColor: '#f4f3ef',
    swatch: {
      bg: '#f4f3ef',
      surface: '#faf9f5',
      border: '#cfcec8',
      text: '#141414',
      muted: '#575754',
      accent: '#262626',
    },
  },
  // Tactile & Editorial
  {
    id: 'blueprint',
    name: 'Blueprint',
    description: 'Deep Prussian architectural cyan with crisp technical white lines',
    mode: 'dark',
    group: 'editorial',
    defaultSurfaceEffect: 'blueprint-grid',
    themeColor: '#0c2340',
    swatch: {
      bg: '#0c2340',
      surface: '#123157',
      border: '#244f82',
      text: '#eef6ff',
      muted: '#8eb4db',
      accent: '#56c2ff',
    },
  },
  {
    id: 'risograph',
    name: 'Risograph',
    description: 'Uncoated newsprint stock with fluorescent pink & cobalt ink',
    mode: 'light',
    group: 'editorial',
    defaultSurfaceEffect: 'dot-matrix',
    themeColor: '#faf6ef',
    swatch: {
      bg: '#faf6ef',
      surface: '#fffdf9',
      border: '#e2d9cb',
      text: '#1d2754',
      muted: '#5e6894',
      accent: '#ff3b7f',
    },
  },
  {
    id: 'chalkboard',
    name: 'Chalkboard',
    description: 'Matte slate-green classroom board with dusty chalk & pastel gold',
    mode: 'dark',
    group: 'editorial',
    defaultSurfaceEffect: 'paper-grain',
    themeColor: '#1b2b24',
    swatch: {
      bg: '#1b2b24',
      surface: '#24382f',
      border: '#375246',
      text: '#f2f5f0',
      muted: '#a4b8ae',
      accent: '#f5d76e',
    },
  },
  {
    id: 'manuscript',
    name: 'Manuscript',
    description: 'Illuminated vellum parchment, deep oxblood ink & antique gold leaf',
    mode: 'light',
    group: 'editorial',
    defaultSurfaceEffect: 'paper-grain',
    themeColor: '#f3ead8',
    swatch: {
      bg: '#f3ead8',
      surface: '#faf4e8',
      border: '#d9cbb0',
      text: '#2e1a18',
      muted: '#73574e',
      accent: '#9e2a2b',
    },
  },
  // Sci-Fi & Fantasy
  {
    id: 'lcars',
    name: 'LCARS',
    description: 'Starfleet obsidian console with warm tangerine & periwinkle accents',
    mode: 'dark',
    group: 'retro',
    defaultSurfaceEffect: 'scanlines',
    themeColor: '#050508',
    swatch: {
      bg: '#050508',
      surface: '#12121c',
      border: '#2a2840',
      text: '#f5f2eb',
      muted: '#9b96c4',
      accent: '#ff9933',
    },
  },
  {
    id: 'nostromo',
    name: 'Nostromo',
    description: 'Cold phosphor green-teal ship terminal with amber alert accents',
    mode: 'dark',
    group: 'retro',
    defaultSurfaceEffect: 'scanlines',
    themeColor: '#06110e',
    swatch: {
      bg: '#06110e',
      surface: '#0d1f1a',
      border: '#1c3b32',
      text: '#d6f5ea',
      muted: '#6fa695',
      accent: '#f59e0b',
    },
  },
  {
    id: 'arrakis',
    name: 'Arrakis',
    description: 'Deep desert obsidian night, spice-ochre & Fremen sapphire',
    mode: 'dark',
    group: 'atmospheric',
    defaultSurfaceEffect: 'film-grain',
    themeColor: '#120d09',
    swatch: {
      bg: '#120d09',
      surface: '#1f1710',
      border: '#3a2b1d',
      text: '#f5eadb',
      muted: '#b59c82',
      accent: '#3b9eff',
    },
  },
  {
    id: 'ghibli-meadow',
    name: 'Meadow',
    description: 'Sunlit hillside cream, mossy sage & warm terracotta accents',
    mode: 'light',
    group: 'atmospheric',
    defaultSurfaceEffect: 'paper-grain',
    themeColor: '#f3f7ee',
    swatch: {
      bg: '#f3f7ee',
      surface: '#fbfdf8',
      border: '#d2dfc6',
      text: '#223026',
      muted: '#5c7061',
      accent: '#d96b43',
    },
  },
  // Minimal & Accessibility
  {
    id: 'oled-pitch',
    name: 'OLED Pitch',
    description: 'True #000000 AMOLED black for zero light bleed & battery savings',
    mode: 'dark',
    group: 'classic',
    themeColor: '#000000',
    swatch: {
      bg: '#000000',
      surface: '#0a0a0a',
      border: '#1f1f1f',
      text: '#fafafa',
      muted: '#999999',
      accent: '#38bdf8',
    },
  },
  {
    id: 'high-contrast-dark',
    name: 'High Contrast Dark',
    description: 'WCAG AAA maximum-legibility dark palette with crisp borders',
    mode: 'dark',
    group: 'classic',
    themeColor: '#000000',
    swatch: {
      bg: '#000000',
      surface: '#121212',
      border: '#525252',
      text: '#ffffff',
      muted: '#d4d4d4',
      accent: '#ffd60a',
    },
  },
  {
    id: 'high-contrast-light',
    name: 'High Contrast Light',
    description: 'WCAG AAA maximum-legibility light palette with bold ink contrast',
    mode: 'light',
    group: 'classic',
    themeColor: '#ffffff',
    swatch: {
      bg: '#ffffff',
      surface: '#f5f5f5',
      border: '#525252',
      text: '#000000',
      muted: '#333333',
      accent: '#0044cc',
    },
  },
  // Apple-Inspired
  {
    id: 'cupertino-light',
    name: 'Cupertino Light',
    description: 'Crisp modern macOS & iOS light surfaces with Apple System Blue',
    mode: 'light',
    group: 'classic',
    themeColor: '#f5f5f7',
    swatch: {
      bg: '#f5f5f7',
      surface: '#ffffff',
      border: '#d2d2d7',
      text: '#1d1d1f',
      muted: '#6e6e73',
      accent: '#007aff',
      accentSecondary: '#00838f',
    },
  },
  {
    id: 'cupertino-dark',
    name: 'Cupertino Dark',
    description: 'Layered macOS & iOS dark grays with Apple System Blue',
    mode: 'dark',
    group: 'classic',
    themeColor: '#1c1c1e',
    swatch: {
      bg: '#1c1c1e',
      surface: '#2c2c2e',
      border: '#3a3a3c',
      text: '#f5f5f7',
      muted: '#98989d',
      accent: '#0a84ff',
      accentSecondary: '#64d2ff',
    },
  },
  {
    id: 'space-black',
    name: 'Space Black',
    description: 'Anodized matte Pro black with Apple Watch Ultra action orange',
    mode: 'dark',
    group: 'hardware',
    themeColor: '#0d0d0f',
    swatch: {
      bg: '#0d0d0f',
      surface: '#18181c',
      border: '#2a2a30',
      text: '#f5f5f7',
      muted: '#8e8e93',
      accent: '#ff6b00',
      accentSecondary: '#5ac8fa',
    },
  },
  {
    id: 'mac-aqua',
    name: 'Aqua',
    description: '2001 Mac OS X cool pinstripe surfaces with classic Aqua Blue',
    mode: 'light',
    group: 'retro',
    themeColor: '#eef3f8',
    swatch: {
      bg: '#eef3f8',
      surface: '#ffffff',
      border: '#c5d2e0',
      text: '#1a2330',
      muted: '#5c6b7a',
      accent: '#0077ed',
      accentSecondary: '#008b8b',
    },
  },
  {
    id: 'ipod-classic',
    name: 'iPod Classic',
    description: 'Click-wheel glossy white & brushed silver with LCD backlight blue',
    mode: 'light',
    group: 'hardware',
    themeColor: '#f4f5f7',
    swatch: {
      bg: '#f4f5f7',
      surface: '#e6e8ec',
      border: '#c9cdd4',
      text: '#1b1f24',
      muted: '#5f6670',
      accent: '#2563eb',
      accentSecondary: '#0f766e',
    },
  },
  {
    id: 'mac-classic',
    name: 'Macintosh Classic',
    description: '1984 System platinum gray with crisp borders and Finder blue',
    mode: 'light',
    group: 'retro',
    themeColor: '#e6e5df',
    swatch: {
      bg: '#e6e5df',
      surface: '#f4f3ee',
      border: '#8c8b85',
      text: '#141413',
      muted: '#55544e',
      accent: '#1d4ed8',
      accentSecondary: '#b45309',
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

export function applyVisualTheme(
  themeId: VisualThemeId,
  doc: Document | null = typeof document !== 'undefined' ? document : null,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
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
  const def = getVisualThemeDefinition(normalizedId, customThemes);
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
  const themeChanged = root.dataset.theme !== nextThemeAttr || Boolean(activeCustomPalette);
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
  root.style.backgroundColor = activeCustomPalette ? activeCustomPalette.bg : def.swatch.bg;
  root.style.color = activeCustomPalette ? activeCustomPalette.text : def.swatch.text;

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
  }

  // Apply surface & elevation style overrides
  const effectiveBorderMode = effectiveStyle.borderStrength <= 0 ? 'none' : effectiveStyle.borders;
  const effectiveShadowMode = effectiveStyle.shadowStrength <= 0 ? 'none' : effectiveStyle.shadows;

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
