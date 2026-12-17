import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { MissingSeriesBookCard } from '../src/components/library/MissingSeriesBookCard';
import type { MissingSeriesBookItem } from '../src/lib/series-missing';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const sampleMissing: MissingSeriesBookItem = {
  key: 'asin:B0TEST1234',
  asin: 'B0TEST1234',
  title: 'The War of the Progenitors',
  sequence: '6',
  authorLabel: 'Jonathan Smidt',
  coverUrl: 'https://example.com/cover.jpg',
  publishedDate: '2026-12-11',
  publishedYear: 2026,
  durationSec: 30900,
  audibleUrl: 'https://www.audible.com/pd/B0TEST1234',
  customSearchLinks: [],
  source: 'audible',
  isUpcoming: false,
  isUnmonitored: false,
};

function extractAnchors(html: string): string[] {
  return Array.from(html.matchAll(/<a\b[\s\S]*?<\/a>/g), (m) => m[0]);
}

describe('MissingSeriesBookCard navigation links', () => {
  it('links cover, title, and series subtitle to seriesHref when provided for a series', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MissingSeriesBookCard
          item={sampleMissing}
          seriesId="series-42"
          seriesName="The Rise of the Winter Wolf"
          seriesHref="/libraries/lib-1/series/series-42"
        />
      </MemoryRouter>
    );

    const anchors = extractAnchors(html);
    expect(anchors.length).toBe(3);
    for (const anchor of anchors) {
      expect(anchor).toContain('href="/libraries/lib-1/series/series-42"');
    }
    expect(anchors[0]).toContain('<img');
    expect(anchors[1]).toContain('The War of the Progenitors');
    expect(anchors[2]).toContain('The Rise of the Winter Wolf');
  });

  it('links cover and title to author page when seriesHref points to an author', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MissingSeriesBookCard
          item={sampleMissing}
          seriesId={null}
          seriesHref="/libraries/lib-1/authors/author-7"
        />
      </MemoryRouter>
    );

    const anchors = extractAnchors(html);
    expect(anchors.length).toBe(2);
    expect(anchors[0]).toContain('href="/libraries/lib-1/authors/author-7"');
    expect(anchors[0]).toContain('<img');
    expect(anchors[1]).toContain('href="/libraries/lib-1/authors/author-7"');
    expect(anchors[1]).toContain('The War of the Progenitors');
  });

  it('falls back to external Audible link on title and non-navigating cover when seriesHref is omitted', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MissingSeriesBookCard item={sampleMissing} />
      </MemoryRouter>
    );

    const anchors = extractAnchors(html);
    expect(anchors.length).toBe(1);
    expect(anchors[0]).toContain('href="https://www.audible.com/pd/B0TEST1234"');
    expect(anchors[0]).toContain('The War of the Progenitors');
    expect(anchors[0]).not.toContain('<img');
  });
});

describe('MissingSeriesBookCard search links popover', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('opens the search links menu in top-layer fixed mode so scroll shelves cannot clip it', () => {
    const { getByRole } = render(
      <MemoryRouter>
        <MissingSeriesBookCard
          item={{
            ...sampleMissing,
            customSearchLinks: [
              { id: 'abb', label: 'abb', href: 'https://example.com/abb' },
              { id: 'ext', label: 'ext.to', href: 'https://example.com/ext' },
            ],
          }}
        />
      </MemoryRouter>
    );

    const trigger = getByRole('button', {
      name: `Search links for ${sampleMissing.title}`,
    });
    fireEvent.click(trigger);

    const menu = getByRole('menu', {
      name: `Search links for ${sampleMissing.title}`,
    });
    expect(menu.getAttribute('popover')).toBe('manual');
    expect(menu.style.position).toBe('fixed');
    expect(menu.style.margin).toBe('0px');
  });
});
