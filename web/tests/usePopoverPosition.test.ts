import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { createElement, useRef } from 'react';
import {
  computePopoverScrollMask,
  computePopoverVerticalLayout,
  usePopoverPosition,
} from '../src/lib/usePopoverPosition';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function VisualViewportPopoverHarness() {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const style = usePopoverPosition({
    open: true,
    anchorRef,
    panelRef,
    topLayer: true,
  });
  return createElement(
    'div',
    { ref: anchorRef, 'data-testid': 'anchor' },
    createElement('div', { ref: panelRef, 'data-testid': 'panel', style }, 'Content')
  );
}

function InnerScrollPopoverHarness() {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const style = usePopoverPosition({
    open: true,
    anchorRef,
    panelRef,
  });
  return createElement(
    'div',
    { ref: anchorRef, 'data-testid': 'anchor' },
    createElement(
      'div',
      { ref: panelRef, 'data-testid': 'panel', style },
      createElement('div', { 'data-testid': 'inner-scroll' }, 'Scrollable content')
    )
  );
}

describe('computePopoverVerticalLayout', () => {
  it('flips upward when active audio player leaves insufficient space below', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 900,
      anchorTop: 448,
      anchorBottom: 488,
      naturalHeight: 360,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 92,
      },
    });

    expect(layout.spaceBelow).toBe(306);
    expect(layout.spaceAbove).toBe(369);
    expect(layout.chosenSide).toBe('top');
    expect(layout.maxHeight).toBe(369);
  });

  it('opens downward when audio player is hidden and bottom space fits', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 900,
      anchorTop: 448,
      anchorBottom: 488,
      naturalHeight: 360,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 0,
      },
    });

    expect(layout.spaceBelow).toBe(398);
    expect(layout.chosenSide).toBe('bottom');
    expect(layout.maxHeight).toBe(398);
  });

  it('uses Math.max across safe insets and measured chrome without double counting', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 800,
      anchorTop: 250,
      anchorBottom: 290,
      naturalHeight: 500,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 44,
        safeBottom: 34,
        headerHeight: 109,
        mobileNavHeight: 40,
        bottomNavHeight: 88,
        playerHeight: 72,
      },
    });

    expect(layout.spaceAbove).toBe(250 - 149 - 6 - 8);
    expect(layout.spaceBelow).toBe(800 - 160 - 290 - 6 - 8);
    expect(layout.chosenSide).toBe('bottom');
    expect(layout.maxHeight).toBe(336);
  });

  it('caps maxHeight to available space and honors the 120px minimum floor', () => {
    const constrained = computePopoverVerticalLayout({
      viewportHeight: 500,
      anchorTop: 220,
      anchorBottom: 260,
      naturalHeight: 350,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 92,
      },
    });

    expect(constrained.spaceAbove).toBe(141);
    expect(constrained.spaceBelow).toBe(134);
    expect(constrained.chosenSide).toBe('top');
    expect(constrained.maxHeight).toBe(141);

    const tiny = computePopoverVerticalLayout({
      viewportHeight: 280,
      anchorTop: 120,
      anchorBottom: 160,
      naturalHeight: 350,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 92,
      },
    });

    expect(tiny.chosenSide).toBe('bottom');
    expect(tiny.maxHeight).toBe(120);
  });

  it('keeps bottom placement when keyboard shrinks viewport and space above is below minimum height', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 300,
      anchorTop: 115,
      anchorBottom: 150,
      naturalHeight: 320,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 64,
        playerHeight: 72,
      },
    });

    expect(layout.spaceAbove).toBeLessThan(120);
    expect(layout.chosenSide).toBe('bottom');
    expect(layout.maxHeight).toBe(120);
  });

  it('honors optional maxHeightCap without exceeding available space or dropping below 120px', () => {
    const capped = computePopoverVerticalLayout({
      viewportHeight: 1200,
      anchorTop: 200,
      anchorBottom: 240,
      naturalHeight: 600,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      maxHeightCap: 320,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 0,
      },
    });

    expect(capped.chosenSide).toBe('bottom');
    expect(capped.maxHeight).toBe(320);

    const spaceConstrained = computePopoverVerticalLayout({
      viewportHeight: 480,
      anchorTop: 200,
      anchorBottom: 240,
      naturalHeight: 600,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      maxHeightCap: 320,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 0,
      },
    });

    expect(spaceConstrained.maxHeight).toBe(226);
  });

  it('expands a header-anchored popover down to the player bar when maxHeightCap is omitted', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 900,
      anchorTop: 12,
      anchorBottom: 48,
      naturalHeight: 1400,
      side: 'bottom',
      offset: 6,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 92,
      },
    });

    expect(layout.chosenSide).toBe('bottom');
    expect(layout.maxHeight).toBe(900 - 92 - 48 - 6 - 8);
  });

  it('preserves side=top for player-docked triggers and caps below top header', () => {
    const layout = computePopoverVerticalLayout({
      viewportHeight: 400,
      anchorTop: 324,
      anchorBottom: 360,
      naturalHeight: 300,
      side: 'top',
      offset: 8,
      viewportMargin: 8,
      insets: {
        safeTop: 0,
        safeBottom: 0,
        headerHeight: 65,
        mobileNavHeight: 0,
        bottomNavHeight: 0,
        playerHeight: 92,
      },
    });

    expect(layout.chosenSide).toBe('top');
    expect(layout.spaceAbove).toBe(243);
    expect(layout.maxHeight).toBe(243);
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

describe('usePopoverPosition keyboard chrome handling', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('ignores hidden bottom chrome insets while a touch input is focused so maxHeight does not bounce', () => {
    const origInnerHeight = window.innerHeight;
    const origMatchMedia = window.matchMedia;
    const origRaf = window.requestAnimationFrame;

    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 460 });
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
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    }) as typeof window.requestAnimationFrame;

    document.documentElement.style.setProperty('--native-bottom-chrome-height', '138px');

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    try {
      const { getByTestId } = render(createElement(VisualViewportPopoverHarness));
      const anchor = getByTestId('anchor');
      const panel = getByTestId('panel');

      anchor.getBoundingClientRect = () =>
        ({
          top: 80,
          bottom: 120,
          left: 200,
          right: 260,
          width: 60,
          height: 40,
          x: 200,
          y: 80,
          toJSON: () => {},
        }) as DOMRect;
      Object.defineProperty(panel, 'offsetHeight', { configurable: true, value: 500 });
      Object.defineProperty(panel, 'offsetWidth', { configurable: true, value: 280 });

      act(() => {
        window.dispatchEvent(new window.Event('resize'));
      });

      // 460 - 0 (bottom chrome ignored while touch input focused) - 120 - 6 - 8 = 326px
      expect(panel.style.maxHeight).toBe('326px');
    } finally {
      input.remove();
      document.documentElement.style.removeProperty('--native-bottom-chrome-height');
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
      window.matchMedia = origMatchMedia;
      window.requestAnimationFrame = origRaf;
    }
  });

  it('restores scrolled descendant scrollTop when recompute temporarily clears panel maxHeight', () => {
    const origRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    }) as typeof window.requestAnimationFrame;

    try {
      const { getByTestId } = render(createElement(InnerScrollPopoverHarness));
      const panel = getByTestId('panel');
      const inner = getByTestId('inner-scroll');

      let currentScrollTop = 180;
      Object.defineProperty(inner, 'scrollTop', {
        configurable: true,
        get: () => currentScrollTop,
        set: (value: number) => {
          currentScrollTop = value;
        },
      });

      const realStyle = panel.style;
      let sawUnconstrainedClamp = false;
      const proxiedStyle = new Proxy(realStyle, {
        get(target, prop, receiver) {
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, prop, value, receiver) {
          if (prop === 'maxHeight' && value === 'none') {
            sawUnconstrainedClamp = true;
            currentScrollTop = 0;
          }
          return Reflect.set(target, prop, value, receiver);
        },
      });
      Object.defineProperty(panel, 'style', {
        configurable: true,
        get: () => proxiedStyle,
      });

      act(() => {
        window.dispatchEvent(new window.Event('resize'));
      });

      expect(sawUnconstrainedClamp).toBe(true);
      expect(inner.scrollTop).toBe(180);
    } finally {
      window.requestAnimationFrame = origRaf;
    }
  });
});
