import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { VISUAL_THEMES } from '../src/lib/theme-presets';
import {
  applyVisualTheme,
  CUSTOM_VISUAL_THEME_STORAGE_KEY,
  VISUAL_THEME_STORAGE_KEY,
} from '../src/lib/themes';

const THEME_INIT_SOURCE = readFileSync(resolve(import.meta.dir, '../public/theme-init.js'), 'utf8');

function createMockStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
}

function createMockDom() {
  const classes = new Set<string>(['dark', 'app-preload']);
  const props = new Map<string, string>();
  const dataset: Record<string, string> = { theme: 'oled-black' };
  const style = {
    colorScheme: '',
    backgroundColor: '',
    color: '',
    setProperty(key: string, value: string) {
      props.set(key, value);
    },
    removeProperty(key: string) {
      props.delete(key);
    },
    getPropertyValue(key: string) {
      return props.get(key) ?? '';
    },
  };
  const metas = new Map<string, string>();
  const doc = {
    documentElement: {
      dataset,
      style,
      classList: {
        add(cls: string) {
          classes.add(cls);
        },
        remove(cls: string) {
          classes.delete(cls);
        },
        toggle(cls: string, force?: boolean) {
          if (force === undefined) {
            if (classes.has(cls)) classes.delete(cls);
            else classes.add(cls);
            return classes.has(cls);
          }
          if (force) classes.add(cls);
          else classes.delete(cls);
          return force;
        },
        contains(cls: string) {
          return classes.has(cls);
        },
      },
    },
    body: {
      style: {
        backgroundColor: '',
        color: '',
      },
    },
    querySelector(selector: string) {
      return {
        setAttribute(_attr: string, value: string) {
          metas.set(selector, value);
        },
      };
    },
  };
  return { doc, classes, props, dataset, style, metas };
}

function runThemeInit(storage: ReturnType<typeof createMockStorage>) {
  const dom = createMockDom();
  const win = {
    localStorage: storage,
    sessionStorage: createMockStorage(),
  };
  const fn = new Function('window', 'document', THEME_INIT_SOURCE);
  fn(win, dom.doc);
  return dom;
}

describe('public/theme-init.js cold-start parity', () => {
  it('supports every built-in theme in VISUAL_THEMES without falling back to oled-black', () => {
    for (const theme of VISUAL_THEMES) {
      const storage = createMockStorage({
        [VISUAL_THEME_STORAGE_KEY]: theme.id,
      });
      const dom = runThemeInit(storage);
      expect(dom.dataset.theme).toBe(theme.id);
      expect(dom.classes.has('dark')).toBe(theme.mode === 'dark');
      expect(dom.classes.has('light')).toBe(theme.mode === 'light');
      expect(dom.style.backgroundColor.toLowerCase()).toBe(theme.swatch.bg.toLowerCase());
      expect(dom.style.color.toLowerCase()).toBe(theme.swatch.text.toLowerCase());
    }
  });

  it('applies cached custom light theme CSS variables synchronously before first paint', () => {
    const customLight = {
      id: 'my-light',
      name: 'My Light',
      mode: 'light' as const,
      bg: '#f1f5f2',
      surface: '#fbfdfb',
      border: '#d3dfd7',
      text: '#13241d',
      muted: '#536d61',
      accent: '#0f766e',
    };
    const storage = createMockStorage({
      [VISUAL_THEME_STORAGE_KEY]: `custom:${customLight.id}`,
      [CUSTOM_VISUAL_THEME_STORAGE_KEY]: JSON.stringify(customLight),
    });

    // Simulate runtime applyVisualTheme populating the cached CSS variables
    const runtimeDom = createMockDom();
    applyVisualTheme(`custom:${customLight.id}`, runtimeDom.doc as unknown as Document, storage, [
      customLight,
    ]);

    // Simulate cold start on a fresh documentElement
    const coldDom = runThemeInit(storage);
    expect(coldDom.dataset.theme).toBe('custom');
    expect(coldDom.classes.has('light')).toBe(true);
    expect(coldDom.classes.has('dark')).toBe(false);
    expect(coldDom.props.get('--color-stone-950')).toBe(runtimeDom.props.get('--color-stone-950'));
    expect(coldDom.props.get('--color-stone-900')).toBe(runtimeDom.props.get('--color-stone-900'));
    expect(coldDom.props.get('--color-stone-800')).toBe(runtimeDom.props.get('--color-stone-800'));
    expect(coldDom.props.get('--color-stone-100')).toBe(runtimeDom.props.get('--color-stone-100'));
    expect(coldDom.props.get('--color-amber-500')).toBe(runtimeDom.props.get('--color-amber-500'));
  });

  it('falls back to parsedCustom surface/bg/border/text vars when cached vars are absent', () => {
    const storage = createMockStorage({
      [VISUAL_THEME_STORAGE_KEY]: 'custom:my-light',
      [CUSTOM_VISUAL_THEME_STORAGE_KEY]: JSON.stringify({
        mode: 'light',
        bg: '#f1f5f2',
        surface: '#fbfdfb',
        border: '#d3dfd7',
        text: '#13241d',
        muted: '#536d61',
        accent: '#0f766e',
      }),
    });

    const coldDom = runThemeInit(storage);
    expect(coldDom.dataset.theme).toBe('custom');
    expect(coldDom.classes.has('light')).toBe(true);
    expect(coldDom.props.get('--color-stone-950')).toBe('#f1f5f2');
    expect(coldDom.props.get('--color-stone-900')).toBe('#fbfdfb');
    expect(coldDom.props.get('--color-stone-800')).toBe('#d3dfd7');
    expect(coldDom.props.get('--color-stone-100')).toBe('#13241d');
    expect(coldDom.props.get('--color-stone-400')).toBe('#536d61');
  });

  it('defaults cold-start borders and shadows to subtle and respects component overrides and Standard', () => {
    const defaultDom = runThemeInit(createMockStorage());
    expect(defaultDom.dataset.borders).toBe('subtle');
    expect(defaultDom.dataset.borderStrength).toBe('custom');
    expect(defaultDom.dataset.borderCards).toBe('subtle');
    expect(defaultDom.dataset.borderPanels).toBe('subtle');
    expect(defaultDom.dataset.borderInputs).toBe('subtle');
    expect(defaultDom.dataset.borderModals).toBe('subtle');
    expect(defaultDom.dataset.borderPopovers).toBe('subtle');
    expect(defaultDom.dataset.borderHeaders).toBe('none');
    expect(defaultDom.dataset.borderSidebar).toBe('none');
    expect(defaultDom.props.get('--theme-border-override')).toContain('50%');
    expect(defaultDom.dataset.shadows).toBe('subtle');

    const borderOverrideDom = runThemeInit(
      createMockStorage({
        audiobook_visual_theme_style: JSON.stringify({
          borders: 'subtle',
          borderOverrides: {
            cards: 'default',
            headers: 'subtle',
            sidebar: 'default',
          },
        }),
      })
    );
    expect(borderOverrideDom.dataset.borderCards).toBeUndefined();
    expect(borderOverrideDom.dataset.borderHeaders).toBe('subtle');
    expect(borderOverrideDom.dataset.borderSidebar).toBeUndefined();
    expect(borderOverrideDom.dataset.borderPanels).toBe('subtle');

    const toolbarOverrideDom = runThemeInit(
      createMockStorage({
        audiobook_visual_theme_style: JSON.stringify({
          shadows: 'dramatic',
          shadowOverrides: {
            toolbars: { shadows: 'none' },
          },
        }),
      })
    );
    expect(toolbarOverrideDom.dataset.shadows).toBe('none');

    const standardDom = runThemeInit(
      createMockStorage({
        audiobook_visual_theme_style: JSON.stringify({
          borders: 'default',
          shadows: 'default',
        }),
      })
    );
    expect(standardDom.dataset.borders).toBeUndefined();
    expect(standardDom.dataset.borderStrength).toBeUndefined();
    expect(standardDom.dataset.borderCards).toBeUndefined();
    expect(standardDom.dataset.borderPanels).toBeUndefined();
    expect(standardDom.dataset.borderInputs).toBeUndefined();
    expect(standardDom.dataset.borderModals).toBeUndefined();
    expect(standardDom.dataset.borderPopovers).toBeUndefined();
    expect(standardDom.dataset.borderHeaders).toBeUndefined();
    expect(standardDom.dataset.borderSidebar).toBeUndefined();
    expect(standardDom.dataset.shadows).toBeUndefined();
  });
});
