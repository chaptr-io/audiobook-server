import { readCssBundle } from './helpers/read-css-bundle';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VISUAL_THEMES } from '../src/lib/theme-presets';
import {
  applyVisualTheme,
  DEFAULT_VISUAL_THEME,
  getVisualThemeDefinition,
  isValidVisualTheme,
  normalizeVisualTheme,
  readStoredVisualTheme,
  VISUAL_THEME_STORAGE_KEY,
  writeStoredVisualTheme,
} from '../src/lib/themes';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    map,
  };
}

describe('themes', () => {
  it('validates and normalizes visual theme IDs', () => {
    expect(VISUAL_THEMES.length).toBe(117);
    expect(DEFAULT_VISUAL_THEME).toBe('warm-stone');
    expect(isValidVisualTheme('oled-black')).toBe(true);
    expect(isValidVisualTheme('warm-stone')).toBe(true);
    expect(isValidVisualTheme('graphite')).toBe(true);
    expect(isValidVisualTheme('gunmetal')).toBe(true);
    expect(isValidVisualTheme('ash-amber')).toBe(true);
    expect(isValidVisualTheme('nordic-frost')).toBe(true);
    expect(isValidVisualTheme('velvet-plum')).toBe(true);
    expect(isValidVisualTheme('crimson-study')).toBe(true);
    expect(isValidVisualTheme('sunset-copper')).toBe(true);
    expect(isValidVisualTheme('slate-dusk')).toBe(true);
    expect(isValidVisualTheme('warm-taupe')).toBe(true);
    expect(isValidVisualTheme('overcast')).toBe(true);
    expect(isValidVisualTheme('sandstone')).toBe(true);
    expect(isValidVisualTheme('warm-paper')).toBe(true);
    expect(isValidVisualTheme('clean-light')).toBe(true);
    expect(isValidVisualTheme('sage-mist')).toBe(true);
    expect(isValidVisualTheme('rose-quartz')).toBe(true);
    expect(isValidVisualTheme('lavender-cloud')).toBe(true);
    expect(isValidVisualTheme('coastal-breeze')).toBe(true);
    expect(isValidVisualTheme('solarized-cream')).toBe(true);
    expect(isValidVisualTheme('nordic-snow')).toBe(true);
    for (const devId of [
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
    ]) {
      expect(isValidVisualTheme(devId)).toBe(true);
    }
    expect(isValidVisualTheme('unknown-theme')).toBe(false);
    expect(isValidVisualTheme(null)).toBe(false);

    expect(normalizeVisualTheme('deep-forest')).toBe('deep-forest');
    expect(normalizeVisualTheme('dracula')).toBe('dracula');
    expect(normalizeVisualTheme('invalid')).toBe(DEFAULT_VISUAL_THEME);
    expect(normalizeVisualTheme('invalid', 'midnight-blue')).toBe('midnight-blue');
  });

  it('keeps theme-init.js and index.css + theme-css-vars.ts in sync with all built-in visual themes', async () => {
    const webRoot = join(import.meta.dir, '..');
    const themeInit = readFileSync(join(webRoot, 'public', 'theme-init.js'), 'utf8');
    const indexCss = readCssBundle();
    const { BUILTIN_THEME_CSS_BLOCKS } = await import('../src/lib/theme-css-vars');

    for (const preset of VISUAL_THEMES) {
      expect(themeInit).toContain(`'${preset.id}':`);
      if (preset.id !== 'warm-stone') {
        const inIndexCss = indexCss.includes(`html[data-theme="${preset.id}"]`);
        const inLazyBlocks = typeof BUILTIN_THEME_CSS_BLOCKS[preset.id] === 'string';
        expect(inIndexCss || inLazyBlocks).toBe(true);
      }
    }
  });

  it('reads and writes stored visual theme with fallback', () => {
    const storage = createMemoryStorage();
    expect(readStoredVisualTheme(storage)).toBe(DEFAULT_VISUAL_THEME);

    writeStoredVisualTheme('warm-paper', storage);
    expect(storage.map.get(VISUAL_THEME_STORAGE_KEY)).toBe('warm-paper');
    expect(readStoredVisualTheme(storage)).toBe('warm-paper');

    storage.map.set(VISUAL_THEME_STORAGE_KEY, 'not-a-theme');
    expect(readStoredVisualTheme(storage)).toBe(DEFAULT_VISUAL_THEME);
  });

  it('returns theme definitions and caches on applyVisualTheme', () => {
    const storage = createMemoryStorage();
    const def = applyVisualTheme('clean-light', null, storage);
    expect(def.id).toBe('clean-light');
    expect(def.mode).toBe('light');
    expect(storage.map.get(VISUAL_THEME_STORAGE_KEY)).toBe('clean-light');
    expect(getVisualThemeDefinition('oled-black').themeColor).toBe('#000000');
  });

  it('suppresses CSS transitions via app-preload when switching themes and restores after frame', () => {
    const classes = new Set<string>(['dark']);
    const rafCallbacks: FrameRequestCallback[] = [];
    const doc = {
      documentElement: {
        dataset: { theme: 'oled-black' } as Record<string, string>,
        classList: {
          contains: (name: string) => classes.has(name),
          add: (name: string) => {
            classes.add(name);
          },
          remove: (name: string) => {
            classes.delete(name);
          },
          toggle: (name: string, force?: boolean) => {
            const shouldAdd = force ?? !classes.has(name);
            if (shouldAdd) classes.add(name);
            else classes.delete(name);
            return shouldAdd;
          },
        },
        style: {
          colorScheme: '',
          backgroundColor: '',
          color: '',
          setProperty: () => {},
          removeProperty: () => {},
        },
        offsetHeight: 0,
      },
      body: { style: { backgroundColor: '', color: '' } },
      querySelector: () => null,
      defaultView: {
        requestAnimationFrame: (cb: FrameRequestCallback) => {
          rafCallbacks.push(cb);
          return rafCallbacks.length;
        },
        cancelAnimationFrame: () => {},
      },
    } as unknown as Document;

    const storage = createMemoryStorage();
    applyVisualTheme('sage-mist', doc, storage);

    expect(doc.documentElement.dataset.theme).toBe('sage-mist');
    expect(classes.has('light')).toBe(true);
    expect(classes.has('dark')).toBe(false);
    expect(classes.has('app-preload')).toBe(true);
    expect(rafCallbacks.length).toBe(1);

    rafCallbacks[0]?.(16);
    expect(classes.has('app-preload')).toBe(false);
  });

  it('preserves existing app-preload class when already present during theme application', () => {
    const classes = new Set<string>(['dark', 'app-preload']);
    let rafCalled = false;
    const doc = {
      documentElement: {
        dataset: { theme: 'oled-black' } as Record<string, string>,
        classList: {
          contains: (name: string) => classes.has(name),
          add: (name: string) => {
            classes.add(name);
          },
          remove: (name: string) => {
            classes.delete(name);
          },
          toggle: (name: string, force?: boolean) => {
            const shouldAdd = force ?? !classes.has(name);
            if (shouldAdd) classes.add(name);
            else classes.delete(name);
            return shouldAdd;
          },
        },
        style: {
          colorScheme: '',
          backgroundColor: '',
          color: '',
          setProperty: () => {},
          removeProperty: () => {},
        },
        offsetHeight: 0,
      },
      body: { style: { backgroundColor: '', color: '' } },
      querySelector: () => null,
      defaultView: {
        requestAnimationFrame: () => {
          rafCalled = true;
          return 1;
        },
        cancelAnimationFrame: () => {},
      },
    } as unknown as Document;

    applyVisualTheme('sage-mist', doc, createMemoryStorage());

    expect(classes.has('app-preload')).toBe(true);
    expect(rafCalled).toBe(false);
  });
});
