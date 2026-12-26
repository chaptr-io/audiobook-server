import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { computePopoverScrollMask, getFloatingViewportPadding } from '../src/lib/floating-viewport';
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

describe('computePopoverScrollMask', () => {
  it('returns undefined when content fits without overflowing', () => {
    expect(computePopoverScrollMask(0, 300, 300)).toBeUndefined();
    expect(computePopoverScrollMask(0, 300, 301)).toBeUndefined();
  });

  it('fades bottom edge only when scrolled to top and overflowing below', () => {
    expect(computePopoverScrollMask(0, 200, 350)).toBe(
      'linear-gradient(to bottom, black 0px, black calc(100% - 22px), rgba(0, 0, 0, 0.25) 100%)'
    );
  });

  it('fades both top and bottom edges when scrolled partway', () => {
    expect(computePopoverScrollMask(40, 200, 350)).toBe(
      'linear-gradient(to bottom, rgba(0, 0, 0, 0.25) 0px, black 22px, black calc(100% - 22px), rgba(0, 0, 0, 0.25) 100%)'
    );
  });

  it('fades top edge only when scrolled to the bottom', () => {
    expect(computePopoverScrollMask(150, 200, 350)).toBe(
      'linear-gradient(to bottom, rgba(0, 0, 0, 0.25) 0px, black 22px, black 100%)'
    );
  });
});
