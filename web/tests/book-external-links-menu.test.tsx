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

  it('renders its dropdown menu in the top layer so ancestor opacity cannot make it transparent', () => {
    const showPopoverSpy = mock(() => {});
    const hidePopoverSpy = mock(() => {});
    const proto = HTMLElement.prototype as Omit<HTMLElement, 'showPopover' | 'hidePopover'> & {
      showPopover?: () => void;
      hidePopover?: () => void;
    };
    const origShow = proto.showPopover;
    const origHide = proto.hidePopover;
    proto.showPopover = showPopoverSpy;
    proto.hidePopover = hidePopoverSpy;

    try {
      const onRegionChange = mock(() => {});
      const { getByRole, queryByRole } = render(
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

      const trigger = getByRole('button', { name: 'External links' });
      fireEvent.click(trigger);

      const menu = getByRole('menu', { name: 'External links for Starsight' });
      expect(menu.getAttribute('popover')).toBe('manual');
      expect(menu.style.position).toBe('fixed');
      expect(showPopoverSpy).toHaveBeenCalledTimes(1);

      // Opening the nested Region select keeps the Links menu open and updates region
      const regionTrigger = getByRole('combobox', {
        name: /^Audible and Amazon storefront region/,
      });
      fireEvent.click(regionTrigger);
      fireEvent.click(getByRole('option', { name: 'UK (.co.uk)' }));
      expect(onRegionChange).toHaveBeenCalledWith('uk');
      expect(queryByRole('menu', { name: 'External links for Starsight' })).not.toBeNull();

      // Closing the menu hides the top-layer popover
      fireEvent.click(trigger);
      expect(queryByRole('menu', { name: 'External links for Starsight' })).toBeNull();
      expect(hidePopoverSpy).toHaveBeenCalled();
    } finally {
      if (origShow === undefined) {
        delete proto.showPopover;
      } else {
        proto.showPopover = origShow;
      }
      if (origHide === undefined) {
        delete proto.hidePopover;
      } else {
        proto.hidePopover = origHide;
      }
    }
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
});
