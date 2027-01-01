import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { MissingSeriesBookCard } from '../src/components/library/MissingSeriesBookCard';
import { SEARCH_LINKS_LAYOUT_STORAGE_KEY } from '../src/lib/external-links';
import type { MissingSeriesBookItem } from '../src/lib/series-missing';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const sampleMissing: MissingSeriesBookItem = {
  key: 'asin:B0TEST1234',
  asin: 'B0TEST1234',
  title: 'The War of the Progenitors',
  sequence: '6',
  sequenceSort: 6,
  authorLabel: 'Jonathan Smidt',
  coverUrl: 'https://example.com/cover.jpg',
  publishedDate: '2026-12-11',
  publishedYear: 2026,
  durationSec: 30900,
  audibleUrl: 'https://www.audible.com/pd/B0TEST1234',
  audibleTld: 'com',
  customSearchLinks: [],
  source: 'audible',
  isUpcoming: false,
  isUnmonitored: false,
};

function extractAnchors(html: string): string[] {
  return Array.from(html.matchAll(/<a\b[\s\S]*?<\/a>/g), (m) => m[0]);
}

describe('MissingSeriesBookCard navigation links', () => {
  it('links cover and title to the missing book detail page and keeps series subtitle linking to seriesHref', () => {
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
    expect(anchors[0]).toContain('href="/missing-books/B0TEST1234?seriesId=series-42"');
    expect(anchors[0]).toContain('<img');
    expect(anchors[1]).toContain('href="/missing-books/B0TEST1234?seriesId=series-42"');
    expect(anchors[1]).toContain('The War of the Progenitors');
    expect(anchors[2]).toContain('href="/libraries/lib-1/series/series-42"');
    expect(anchors[2]).toContain('The Rise of the Winter Wolf');
  });

  it('links sequence-gap items without an ASIN to the gap detail route', () => {
    const gapItem: MissingSeriesBookItem = {
      ...sampleMissing,
      key: 'missing-gap-4',
      asin: null,
      sequence: '4',
      title: 'Book #4',
      coverUrl: null,
      source: 'gap',
    };
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MissingSeriesBookCard
          item={gapItem}
          seriesId="series-42"
          seriesName="The Rise of the Winter Wolf"
          seriesHref="/libraries/lib-1/series/series-42"
        />
      </MemoryRouter>
    );

    const anchors = extractAnchors(html);
    expect(anchors.length).toBe(3);
    expect(anchors[0]).toContain('href="/missing-books/gap/series-42/4"');
    expect(anchors[1]).toContain('href="/missing-books/gap/series-42/4"');
    expect(anchors[2]).toContain('href="/libraries/lib-1/series/series-42"');
  });

  it('falls back to external Audible link on title and non-navigating cover when neither ASIN, gap, nor seriesHref is present', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MissingSeriesBookCard item={{ ...sampleMissing, asin: null, sequence: null }} />
      </MemoryRouter>
    );

    const anchors = extractAnchors(html);
    expect(anchors.length).toBe(1);
    expect(anchors[0]).toContain('href="https://www.audible.com/pd/B0TEST1234"');
    expect(anchors[0]).toContain('The War of the Progenitors');
    expect(anchors[0]).not.toContain('<img');
  });

  it('does not render an inline Unmonitor or Re-monitor button on the card', () => {
    const monitoredHtml = renderToStaticMarkup(
      <MemoryRouter>
        <MissingSeriesBookCard
          item={sampleMissing}
          seriesId="series-42"
          seriesName="The Rise of the Winter Wolf"
        />
      </MemoryRouter>
    );
    expect(monitoredHtml).not.toContain('Unmonitor ');
    expect(monitoredHtml).not.toContain('Re-monitor ');

    const unmonitoredHtml = renderToStaticMarkup(
      <MemoryRouter>
        <MissingSeriesBookCard
          item={{ ...sampleMissing, isUnmonitored: true }}
          isUnmonitored={true}
          seriesId="series-42"
          seriesName="The Rise of the Winter Wolf"
        />
      </MemoryRouter>
    );
    expect(unmonitoredHtml).not.toContain('Unmonitor ');
    expect(unmonitoredHtml).not.toContain('Re-monitor ');
  });

  it('renders the Dramatized badge in the bottom-left overlay container alongside libraryLabel', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MissingSeriesBookCard
          item={{ ...sampleMissing, dramatized: true }}
          libraryLabel="Fantasy"
        />
      </MemoryRouter>
    );

    expect(html).toContain('title="Dramatized adaptation"');
    expect(html).toContain('title="Library: Fantasy"');
    expect(html).toMatch(/bottom-2 left-1\.5[\s\S]*Dramatized[\s\S]*Fantasy/);
  });
});

describe('MissingSeriesBookCard search links popover', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 0));
    localStorage.removeItem(SEARCH_LINKS_LAYOUT_STORAGE_KEY);
    dom.cleanup();
  });

  it('portals the search links menu above card chrome with default presets, custom links, and Customize links shortcut', () => {
    const { container, getByRole, getAllByRole } = render(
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
    expect(container.contains(menu)).toBe(false);
    expect(menu.closest('.z-\\[64\\]')).not.toBeNull();

    const menuItems = getAllByRole('menuitem');
    expect(menuItems.map((el) => el.textContent?.trim())).toEqual([
      'Audible',
      'Goodreads',
      'The StoryGraph',
      'Hardcover',
      'Amazon',
      'abb',
      'ext.to',
      'Customize links',
    ]);
    expect(menuItems[menuItems.length - 1]?.getAttribute('href')).toBe(
      '/settings?tab=search-links'
    );
  });

  it('respects stored searchLinksLayout order and disabled presets', () => {
    localStorage.setItem(
      SEARCH_LINKS_LAYOUT_STORAGE_KEY,
      JSON.stringify([
        { id: 'custom:ext', enabled: true },
        { id: 'audible', enabled: true },
        { id: 'goodreads', enabled: false },
        { id: 'storygraph', enabled: false },
        { id: 'hardcover', enabled: true },
        { id: 'amazon', enabled: false },
        { id: 'custom:abb', enabled: true },
      ])
    );

    const { getByRole, getAllByRole } = render(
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

    fireEvent.click(getByRole('button', { name: `Search links for ${sampleMissing.title}` }));
    const menuItems = getAllByRole('menuitem');
    expect(menuItems.map((el) => el.textContent?.trim())).toEqual([
      'ext.to',
      'Audible',
      'Hardcover',
      'abb',
      'Customize links',
    ]);
  });

  it('shows empty state with Customize links when all links are disabled', () => {
    localStorage.setItem(
      SEARCH_LINKS_LAYOUT_STORAGE_KEY,
      JSON.stringify([
        { id: 'audible', enabled: false },
        { id: 'goodreads', enabled: false },
        { id: 'storygraph', enabled: false },
        { id: 'hardcover', enabled: false },
        { id: 'amazon', enabled: false },
        { id: 'custom:abb', enabled: false },
      ])
    );

    const { getByRole, getAllByRole, getByText } = render(
      <MemoryRouter>
        <MissingSeriesBookCard
          item={{
            ...sampleMissing,
            customSearchLinks: [{ id: 'abb', label: 'abb', href: 'https://example.com/abb' }],
          }}
        />
      </MemoryRouter>
    );

    fireEvent.click(getByRole('button', { name: `Search links for ${sampleMissing.title}` }));
    expect(getByText('No search links enabled.')).toBeTruthy();
    const menuItems = getAllByRole('menuitem');
    expect(menuItems).toHaveLength(1);
    expect(menuItems[0]?.getAttribute('href')).toBe('/settings?tab=search-links');
  });
});
