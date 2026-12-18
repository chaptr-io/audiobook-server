import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { PageHeader } from '../src/components/ui/PageHeader';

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

  it('keeps sticky header controls visible on scroll while fading titles and passing through shell pointer events', () => {
    const css = readFileSync(join(import.meta.dir, '..', 'src', 'index.css'), 'utf8');
    expect(css).not.toContain('--sticky-controls-visibility');
    expect(css).not.toContain('data-sticky-controls-hidden');
    expect(css).toContain('opacity: calc(1 - var(--ambient-scroll-progress, 0));');
    expect(css).toContain('[data-sticky-header-controls="true"] > *,');
    expect(css).toContain('[data-sticky-header-children="true"],');
    expect(css).toContain('[data-sticky-header-left="true"] :is(button, a)');
  });
});
