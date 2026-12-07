import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { PageTransition } from '../src/components/layout/PageTransition';

describe('PageTransition', () => {
  it('renders the FadeCurtain overlay when enter transition is enabled', () => {
    const html = renderToStaticMarkup(
      <PageTransition durationMs={220}>
        <span>Hello</span>
      </PageTransition>
    );
    expect(html).toContain('<span>Hello</span>');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('pointer-events-none absolute inset-0 z-[25]');
  });

  it('omits the FadeCurtain overlay when skipped or duration is zero/negative', () => {
    const skipped = renderToStaticMarkup(
      <PageTransition durationMs={220} skipEnter>
        <span>Hello</span>
      </PageTransition>
    );
    expect(skipped).toBe('<div><span>Hello</span></div>');

    const zeroDuration = renderToStaticMarkup(
      <PageTransition durationMs={0}>
        <span>Hello</span>
      </PageTransition>
    );
    expect(zeroDuration).toBe('<div><span>Hello</span></div>');

    const negativeDuration = renderToStaticMarkup(
      <PageTransition durationMs={-50}>
        <span>Hello</span>
      </PageTransition>
    );
    expect(negativeDuration).toBe('<div><span>Hello</span></div>');
  });
});
