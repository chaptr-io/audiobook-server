import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookExternalLinksMenu } from '../src/components/library/BookExternalLinksMenu';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('BookExternalLinksMenu', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('portals its dropdown menu outside opacity-dimmed ancestors and keeps parent open for nested Region select', () => {
    const onRegionChange = mock(() => {});
    const { container, getByRole, queryByRole } = render(
      <MemoryRouter>
        <div className="opacity-75">
          <BookExternalLinksMenu
            book={{
              id: 'inbox-1',
              title: 'Starsight',
              author: 'Brandon Sanderson',
              authors: [{ id: 'a1', name: 'Brandon Sanderson' }],
              asin: 'B07VYMVXK6',
            }}
            region="us"
            onRegionChange={onRegionChange}
            align="right"
            size="xs"
          />
        </div>
      </MemoryRouter>
    );

    const dimmedAncestor = container.querySelector('.opacity-75')!;
    const trigger = getByRole('button', { name: 'External links' });
    fireEvent.click(trigger);

    const menu = getByRole('menu', { name: 'External links for Starsight' });
    // Portaled outside the dimmed ancestor so ancestor opacity cannot bleed into the popup
    expect(dimmedAncestor.contains(menu)).toBe(false);
    expect(menu.closest('.z-\\[64\\]')).not.toBeNull();

    // Opening the nested Region select keeps the Links menu open and updates region
    const regionTrigger = getByRole('combobox', {
      name: /^Audible and Amazon storefront region/,
    });
    fireEvent.click(regionTrigger);
    fireEvent.click(getByRole('option', { name: 'UK (.co.uk)' }));
    expect(onRegionChange).toHaveBeenCalledWith('uk');
    expect(queryByRole('menu', { name: 'External links for Starsight' })).not.toBeNull();

    // Closing the menu unmounts the portal
    fireEvent.click(trigger);
    expect(queryByRole('menu', { name: 'External links for Starsight' })).toBeNull();
  });

  it('hides the Links text label when hideLabel is true while keeping icon, chevron, and accessible name', () => {
    const { getByRole, queryByText, rerender } = render(
      <MemoryRouter>
        <BookExternalLinksMenu
          book={{
            id: 'inbox-2',
            title: 'Shadows of Self',
            author: 'Brandon Sanderson',
            authors: [{ id: 'a1', name: 'Brandon Sanderson' }],
            asin: null,
          }}
          region="us"
          onRegionChange={() => {}}
          align="right"
          size="xs"
          hideLabel={false}
        />
      </MemoryRouter>
    );

    expect(queryByText('Links')).not.toBeNull();

    rerender(
      <MemoryRouter>
        <BookExternalLinksMenu
          book={{
            id: 'inbox-2',
            title: 'Shadows of Self',
            author: 'Brandon Sanderson',
            authors: [{ id: 'a1', name: 'Brandon Sanderson' }],
            asin: null,
          }}
          region="us"
          onRegionChange={() => {}}
          align="right"
          size="xs"
          hideLabel
        />
      </MemoryRouter>
    );

    const trigger = getByRole('button', { name: 'External links' });
    expect(queryByText('Links')).toBeNull();
    // Keeps both Link2 icon and ChevronDown indicator
    expect(trigger.querySelectorAll('svg').length).toBe(2);
  });

  it('hides the Links text label on mobile when hideLabelOnMobile is true while keeping the chevron visible', () => {
    const { getByRole, getByText } = render(
      <MemoryRouter>
        <BookExternalLinksMenu
          book={{
            id: 'inbox-3',
            title: 'The Hedge Wizard 6',
            author: 'Alex Maher',
            authors: [{ id: 'a1', name: 'Alex Maher' }],
            asin: null,
          }}
          region="us"
          onRegionChange={() => {}}
          align="right"
          size="xs"
          hideLabelOnMobile
        />
      </MemoryRouter>
    );

    const trigger = getByRole('button', { name: 'External links' });
    const label = getByText('Links');
    expect(label.className).toContain('hidden');
    expect(label.className).toContain('sm:inline');
    // Keeps both Link2 icon and ChevronDown indicator visible on mobile
    const svgs = Array.from(trigger.querySelectorAll('svg'));
    expect(svgs.length).toBe(2);
    for (const svg of svgs) {
      expect(svg.getAttribute('class') ?? '').not.toContain('hidden');
    }
  });
});
