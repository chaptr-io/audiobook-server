import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { ScrollableMenuArea } from '../src/components/ui/ScrollableMenuArea';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function setScrollMetrics(
  el: HTMLElement,
  metrics: { clientHeight: number; scrollHeight: number; scrollTop: number }
) {
  Object.defineProperty(el, 'clientHeight', { value: metrics.clientHeight, configurable: true });
  Object.defineProperty(el, 'scrollHeight', { value: metrics.scrollHeight, configurable: true });
  Object.defineProperty(el, 'scrollTop', {
    value: metrics.scrollTop,
    writable: true,
    configurable: true,
  });
}

describe('ScrollableMenuArea', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('hides both scroll hints when content fits within the viewport', () => {
    const { container } = render(
      <ScrollableMenuArea>
        <div>Short item</div>
      </ScrollableMenuArea>
    );

    const scrollEl = container.querySelector('.overflow-y-auto') as HTMLElement;
    setScrollMetrics(scrollEl, { clientHeight: 200, scrollHeight: 120, scrollTop: 0 });
    fireEvent.scroll(scrollEl);

    const topHint = container.querySelector('[data-scroll-hint="top"]');
    const bottomHint = container.querySelector('[data-scroll-hint="bottom"]');

    expect(topHint?.getAttribute('data-visible')).toBe('false');
    expect(bottomHint?.getAttribute('data-visible')).toBe('false');
  });

  it('shows the bottom hint when overflowing, updates while scrolling, and hides at the bottom', async () => {
    const { container } = render(
      <ScrollableMenuArea surface="950">
        <div>Long menu content</div>
      </ScrollableMenuArea>
    );

    const scrollEl = container.querySelector('.overflow-y-auto') as HTMLElement;
    const topHint = container.querySelector('[data-scroll-hint="top"]');
    const bottomHint = container.querySelector('[data-scroll-hint="bottom"]');

    // At the top of an overflowing menu: bottom hint visible, top hint hidden
    setScrollMetrics(scrollEl, { clientHeight: 200, scrollHeight: 450, scrollTop: 0 });
    fireEvent.scroll(scrollEl);

    await waitFor(() => {
      expect(topHint?.getAttribute('data-visible')).toBe('false');
      expect(bottomHint?.getAttribute('data-visible')).toBe('true');
    });

    // Mid-scroll: both top and bottom hints visible
    setScrollMetrics(scrollEl, { clientHeight: 200, scrollHeight: 450, scrollTop: 100 });
    fireEvent.scroll(scrollEl);

    await waitFor(() => {
      expect(topHint?.getAttribute('data-visible')).toBe('true');
      expect(bottomHint?.getAttribute('data-visible')).toBe('true');
    });

    // At the bottom: top hint visible, bottom hint hidden
    setScrollMetrics(scrollEl, { clientHeight: 200, scrollHeight: 450, scrollTop: 250 });
    fireEvent.scroll(scrollEl);

    await waitFor(() => {
      expect(topHint?.getAttribute('data-visible')).toBe('true');
      expect(bottomHint?.getAttribute('data-visible')).toBe('false');
    });
  });

  it('resets focus-induced top-padding scroll when an overflowing menu container receives focus', async () => {
    const { container } = render(
      <ScrollableMenuArea className="py-1.5">
        <div role="menu" tabIndex={-1}>
          Long menu content
        </div>
      </ScrollableMenuArea>
    );

    const scrollEl = container.querySelector('.overflow-y-auto') as HTMLElement;
    const menuEl = container.querySelector('[role="menu"]') as HTMLElement;
    const topHint = container.querySelector('[data-scroll-hint="top"]');
    const bottomHint = container.querySelector('[data-scroll-hint="bottom"]');

    scrollEl.style.paddingTop = '6px';
    setScrollMetrics(scrollEl, { clientHeight: 200, scrollHeight: 450, scrollTop: 6 });
    Object.defineProperty(menuEl, 'scrollHeight', { value: 438, configurable: true });

    fireEvent.focusIn(menuEl);

    await waitFor(() => {
      expect(scrollEl.scrollTop).toBe(0);
      expect(topHint?.getAttribute('data-visible')).toBe('false');
      expect(bottomHint?.getAttribute('data-visible')).toBe('true');
    });
  });

  it('preserves scroll position when a menu item or scrolled container receives focus', async () => {
    const { container } = render(
      <ScrollableMenuArea className="py-1.5">
        <div role="menu" tabIndex={-1}>
          <button type="button" role="menuitem">
            Action
          </button>
        </div>
      </ScrollableMenuArea>
    );

    const scrollEl = container.querySelector('.overflow-y-auto') as HTMLElement;
    const menuEl = container.querySelector('[role="menu"]') as HTMLElement;
    const itemEl = container.querySelector('[role="menuitem"]') as HTMLElement;

    scrollEl.style.paddingTop = '6px';
    setScrollMetrics(scrollEl, { clientHeight: 200, scrollHeight: 450, scrollTop: 120 });
    Object.defineProperty(menuEl, 'scrollHeight', { value: 438, configurable: true });
    Object.defineProperty(itemEl, 'scrollHeight', { value: 40, configurable: true });
    Object.defineProperty(itemEl, 'offsetHeight', { value: 40, configurable: true });

    fireEvent.focusIn(menuEl);
    expect(scrollEl.scrollTop).toBe(120);

    scrollEl.scrollTop = 6;
    fireEvent.focusIn(itemEl);
    expect(scrollEl.scrollTop).toBe(6);
  });
});
