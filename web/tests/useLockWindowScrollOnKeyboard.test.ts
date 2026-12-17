import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { useLockWindowScrollOnKeyboard } from '../src/lib/useLockWindowScrollOnKeyboard';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function LockHarness({ active }: { active: boolean }) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useLockWindowScrollOnKeyboard(active, panelRef);
  return createElement('div', { ref: panelRef, 'data-testid': 'panel' }, 'Popover');
}

describe('useLockWindowScrollOnKeyboard', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('restores window.scrollY immediately when browser/WebView auto-scrolls while active', () => {
    let currentY = 120;
    const scrollToSpy = mock((opts?: ScrollToOptions | number, y?: number) => {
      if (typeof opts === 'number') {
        currentY = y ?? currentY;
      } else if (opts && typeof opts.top === 'number') {
        currentY = opts.top;
      }
    });

    const origScrollTo = window.scrollTo;
    Object.defineProperty(window, 'scrollX', { configurable: true, get: () => 0 });
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => currentY });
    window.scrollTo = scrollToSpy as typeof window.scrollTo;

    try {
      render(createElement(LockHarness, { active: true }));

      // Simulate WebView IME opening and scrolling the document down by 112px
      currentY = 232;
      window.dispatchEvent(new window.Event('scroll'));

      expect(scrollToSpy).toHaveBeenCalledWith({ top: 120, left: 0, behavior: 'instant' });
      expect(currentY).toBe(120);

      // Simulate second keyboard open
      currentY = 232;
      window.dispatchEvent(new window.Event('resize'));

      expect(currentY).toBe(120);
    } finally {
      window.scrollTo = origScrollTo;
    }
  });

  it('allows intentional wheel scrolling outside the popover on desktop', () => {
    let currentY = 120;
    const scrollToSpy = mock(() => {});

    const origScrollTo = window.scrollTo;
    Object.defineProperty(window, 'scrollX', { configurable: true, get: () => 0 });
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => currentY });
    window.scrollTo = scrollToSpy as typeof window.scrollTo;

    try {
      render(createElement(LockHarness, { active: true }));

      document.body.dispatchEvent(new window.Event('wheel', { bubbles: true }));
      currentY = 220;
      window.dispatchEvent(new window.Event('scroll'));

      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      window.scrollTo = origScrollTo;
    }
  });

  it('locks html overflow on coarse-pointer (mobile) devices and restores it on unmount', () => {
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

    document.documentElement.style.overflow = 'auto';

    try {
      const { unmount } = render(createElement(LockHarness, { active: true }));
      expect(document.documentElement.style.overflow).toBe('hidden');

      unmount();
      expect(document.documentElement.style.overflow).toBe('auto');
    } finally {
      window.matchMedia = origMatchMedia;
      document.documentElement.style.overflow = '';
    }
  });
});
