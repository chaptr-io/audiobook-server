import { readCssBundle } from './helpers/read-css-bundle';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PageHeader } from '../src/components/ui/PageHeader';
import { PageAmbientProvider } from '../src/context/PageAmbientContext';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('PageHeader attributes and scroll CSS', () => {
  it('marks PageHeader slots when sticky', () => {
    const html = renderToStaticMarkup(
      <PageHeader
        singleRow
        left={<h1>Library</h1>}
        controls={<button type="button">Filter</button>}
      >
        <div>Bulk actions</div>
      </PageHeader>
    );

    expect(html).toContain('data-sticky-page-header="true"');
    expect(html).toContain('data-sticky-header-left="true"');
    expect(html).toContain('data-sticky-header-controls="true"');
    expect(html).toContain('data-sticky-header-children="true"');
  });

  it('keeps page header controls visible on scroll while fading titles and passing through shell pointer events', () => {
    const css = readCssBundle();
    expect(css).not.toContain('--sticky-controls-visibility');
    expect(css).not.toContain('data-sticky-controls-hidden');
    expect(css).toContain('opacity: calc(1 - var(--ambient-scroll-progress, 0));');
    expect(css).toContain('[data-sticky-header-controls="true"] > *,');
    expect(css).toContain('[data-sticky-header-children="true"],');
    expect(css).toContain('[data-sticky-header-left="true"] :is(button, a)');
  });

  it('fades the subtle Liquid Glass top header scrim gradually via --header-scrim-progress instead of popping on data-page-scrolled', () => {
    const css = readCssBundle();
    expect(css).toMatch(
      /html:not\(\[data-chrome-style="classic"\]\):not\(\[data-header-chrome\]\)\s+header\[data-ambient-chrome="true"\]::before\s*\{[^}]*opacity:\s*var\(--header-scrim-progress,\s*0\);/
    );
    expect(css).not.toMatch(
      /\[data-page-scrolled="true"\]\s+header\[data-ambient-chrome="true"\]::before/
    );
  });
});

describe('PageAmbientProvider scroll CSS variable scoping', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('writes scroll progress vars directly onto header targets instead of document.documentElement', () => {
    const origRaf = window.requestAnimationFrame;
    const origCancelRaf = window.cancelAnimationFrame;
    let queuedRaf: FrameRequestCallback | null = null;
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      queuedRaf = cb;
      return 1;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = () => {
      queuedRaf = null;
    };

    try {
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true });

      const { container } = render(
        <PageAmbientProvider enabled={false}>
          <header data-ambient-chrome="true">Top</header>
          <PageHeader singleRow left={<h1>Match</h1>} />
        </PageAmbientProvider>
      );

      const appHeader = container.querySelector<HTMLElement>('header[data-ambient-chrome="true"]')!;
      const stickyHeader = container.querySelector<HTMLElement>(
        '[data-sticky-page-header="true"]'
      )!;

      expect(appHeader.style.getPropertyValue('--header-scrim-progress')).toBe('0.000');
      expect(stickyHeader.style.getPropertyValue('--ambient-scroll-progress')).toBe('0.000');
      expect(document.documentElement.style.getPropertyValue('--ambient-scroll-progress')).toBe('');
      expect(document.documentElement.style.getPropertyValue('--header-scrim-progress')).toBe('');

      act(() => {
        Object.defineProperty(window, 'scrollY', {
          value: 220,
          configurable: true,
          writable: true,
        });
        window.dispatchEvent(new window.Event('scroll'));
        queuedRaf?.(16);
      });

      expect(stickyHeader.style.getPropertyValue('--ambient-scroll-progress')).toBe('1.000');
      expect(appHeader.style.getPropertyValue('--header-scrim-progress')).toBe('0.500');
      expect(document.documentElement.dataset.pageScrolled).toBe('true');
      // Never written on <html>, preventing full-document style recalculations on scroll.
      expect(document.documentElement.style.getPropertyValue('--ambient-scroll-progress')).toBe('');
      expect(document.documentElement.style.getPropertyValue('--header-scrim-progress')).toBe('');
    } finally {
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCancelRaf;
    }
  });
});
