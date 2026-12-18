import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { BrowseViewMenu } from '../src/components/ui/BrowseViewMenu';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('BrowseViewMenu', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('opens View popover, switches layout/card size, and toggles sort & direction', () => {
    const onViewModeChange = mock(() => {});
    const onShrink = mock(() => {});
    const onGrow = mock(() => {});
    const onSortChange = mock(() => {});
    const onFilterChange = mock(() => {});

    const { getByRole, queryByRole, rerender } = render(
      <BrowseViewMenu
        display={{
          viewMode: 'grid',
          onViewModeChange,
          cardSizePx: 180,
          canShrink: true,
          canGrow: true,
          onShrink,
          onGrow,
          itemLabel: 'author',
        }}
        sort={{
          options: [
            { value: 'name', label: 'Author (First Last)', defaultDirection: 'asc' },
            { value: 'books', label: 'Number of Books', defaultDirection: 'desc' },
          ],
          value: 'name',
          direction: 'asc',
          onChange: onSortChange,
        }}
        filter={{
          options: [
            { key: 'all', label: 'All Authors', count: 12 },
            { key: 'missing_photo', label: 'Missing Photo', count: 3 },
          ],
          value: 'all',
          defaultValue: 'all',
          onChange: onFilterChange,
        }}
        ariaLabel="View, sort, and filter authors"
      />
    );

    const trigger = getByRole('button', { name: 'View, sort, and filter authors' });
    fireEvent.click(trigger);

    // Switch layout to list
    fireEvent.click(getByRole('button', { name: 'List view' }));
    expect(onViewModeChange).toHaveBeenCalledWith('list');

    // Step card size
    fireEvent.click(getByRole('button', { name: 'Larger author cards' }));
    expect(onGrow).toHaveBeenCalledTimes(1);

    // Clicking active sort reverses direction asc -> desc and closes popover
    fireEvent.click(getByRole('option', { name: 'Author (First Last)' }));
    expect(onSortChange).toHaveBeenCalledWith('name', 'desc');
    expect(queryByRole('dialog')).toBeNull();

    // Re-open and click another sort -> applies defaultDirection and closes popover
    fireEvent.click(trigger);
    fireEvent.click(getByRole('option', { name: 'Number of Books' }));
    expect(onSortChange).toHaveBeenCalledWith('books', 'desc');
    expect(queryByRole('dialog')).toBeNull();

    // Re-open and click Asc/Desc toggle next to Sort header -> reverses direction and closes
    fireEvent.click(trigger);
    fireEvent.click(getByRole('button', { name: 'Sort descending' }));
    expect(onSortChange).toHaveBeenCalledWith('name', 'desc');
    expect(queryByRole('dialog')).toBeNull();

    // Re-open and select a filter -> updates filter and closes popover
    fireEvent.click(trigger);
    fireEvent.click(getByRole('option', { name: /Missing Photo/ }));
    expect(onFilterChange).toHaveBeenCalledWith('missing_photo');
    expect(queryByRole('dialog')).toBeNull();

    // Re-render with active filter and verify inline clear button
    rerender(
      <BrowseViewMenu
        display={{
          viewMode: 'grid',
          onViewModeChange,
          cardSizePx: 180,
          canShrink: true,
          canGrow: true,
          onShrink,
          onGrow,
          itemLabel: 'author',
        }}
        sort={{
          options: [
            { value: 'name', label: 'Author (First Last)', defaultDirection: 'asc' },
            { value: 'books', label: 'Number of Books', defaultDirection: 'desc' },
          ],
          value: 'name',
          direction: 'asc',
          onChange: onSortChange,
        }}
        filter={{
          options: [
            { key: 'all', label: 'All Authors', count: 12 },
            { key: 'missing_photo', label: 'Missing Photo', count: 3 },
          ],
          value: 'missing_photo',
          defaultValue: 'all',
          onChange: onFilterChange,
        }}
        ariaLabel="View, sort, and filter authors"
      />
    );

    const clearBtn = getByRole('button', { name: 'Clear Missing Photo filter' });
    fireEvent.click(clearBtn);
    expect(onFilterChange).toHaveBeenCalledWith('all');
  });
});
