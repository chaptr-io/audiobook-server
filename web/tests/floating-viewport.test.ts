import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { getFloatingViewportPadding } from '../src/lib/floating-viewport';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('getFloatingViewportPadding', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    dom.cleanup();
  });

  it('uses Math.max across safe insets and measured chrome without double counting', () => {
    const root = document.documentElement;
    root.style.setProperty('--native-inset-top', '44px');
    root.style.setProperty('--native-inset-bottom', '34px');
    root.style.setProperty('--app-header-height', '109px');
    root.style.setProperty('--app-mobile-nav-height', '40px');
    root.style.setProperty('--app-bottom-nav-height', '88px');
    root.style.setProperty('--app-player-height', '72px');

    const padding = getFloatingViewportPadding(8);
    expect(padding.top).toBe(149 + 8);
    expect(padding.bottom).toBe(160 + 8);
    expect(padding.left).toBe(8);
    expect(padding.right).toBe(8);
  });

  it('uses max of app bottom nav and native bottom chrome height', () => {
    const root = document.documentElement;
    root.style.setProperty('--app-bottom-nav-height', '64px');
    root.style.setProperty('--native-bottom-chrome-height', '138px');
    root.style.setProperty('--app-player-height', '0px');

    const padding = getFloatingViewportPadding(8);
    expect(padding.bottom).toBe(138 + 8);
  });

  it('zeroes bottom chrome insets while a text input is focused on coarse-pointer touch devices', () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(pointer: coarse)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    const root = document.documentElement;
    root.style.setProperty('--native-inset-bottom', '34px');
    root.style.setProperty('--native-bottom-chrome-height', '138px');
    root.style.setProperty('--app-player-height', '92px');

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    try {
      const padding = getFloatingViewportPadding(8);
      expect(padding.bottom).toBe(8);
    } finally {
      input.remove();
      window.matchMedia = origMatchMedia;
    }
  });
});
