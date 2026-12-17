import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { LibraryFilterPopover } from '../src/components/library/LibraryFilterPopover';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('LibraryFilterPopover (unified View popover)', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('renders Display, Group Series, Sort drill-down, and Filter controls inside View popover', () => {
    const onViewModeChange = mock(() => {});
    const onToggleGroupSeries = mock(() => {});
    const onSortChange = mock(() => {});
    const onSelectAuthor = mock(() => {});
    const onClearAll = mock(() => {});

    const baseProps = {
      display: {
        viewMode: 'grid' as const,
        onViewModeChange,
        cardSizePx: 180,
        canShrink: true,
        canGrow: true,
        onShrink: () => {},
        onGrow: () => {},
        itemLabel: 'book',
        groupSeries: {
          enabled: true,
          onToggle: onToggleGroupSeries,
        },
      },
      sort: {
        options: [
          { value: 'title', label: 'Title', defaultDirection: 'asc' as const },
          { value: 'added', label: 'Recently Added', defaultDirection: 'desc' as const },
        ],
        value: 'added',
        direction: 'desc' as const,
        onChange: onSortChange,
      },
      authors: [{ value: 'Brandon Sanderson', label: 'Brandon Sanderson', count: 5 }],
      genres: [],
      tags: [],
      narrators: [],
      matchOptions: [],
      organizationOptions: [],
      fileMetadataOptions: [],
      issues: [],
      selectedAuthor: '',
      selectedGenre: '',
      selectedTag: '',
      selectedNarrator: '',
      selectedMatch: '' as const,
      selectedOrganization: '' as const,
      selectedFileMetadata: '' as const,
      selectedIssue: '' as const,
      isAdmin: false,
      onSelectAuthor,
      onSelectGenre: () => {},
      onSelectTag: () => {},
      onSelectNarrator: () => {},
      onSelectMatch: () => {},
      onSelectOrganization: () => {},
      onSelectFileMetadata: () => {},
      onSelectIssue: () => {},
      onClearAll,
    };

    const { getByRole, getByText, rerender } = render(<LibraryFilterPopover {...baseProps} />);

    // Open View popover
    fireEvent.click(getByRole('button', { name: 'View, sort, and filter library' }));

    // Toggle Group Series icon button next to layout toggle
    const groupSeriesBtn = getByRole('button', { name: 'Group Series' });
    expect(groupSeriesBtn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(groupSeriesBtn);
    expect(onToggleGroupSeries).toHaveBeenCalledTimes(1);

    // Drill into Sort
    fireEvent.click(getByRole('button', { name: /Sort.*Recently Added/ }));
    expect(getByRole('listbox', { name: 'Sort books' })).toBeTruthy();

    // Reverse active sort direction desc -> asc
    fireEvent.click(getByRole('option', { name: 'Recently Added' }));
    expect(onSortChange).toHaveBeenCalledWith('added', 'asc');

    // Pick another sort field
    fireEvent.click(getByRole('option', { name: 'Title' }));
    expect(onSortChange).toHaveBeenCalledWith('title', 'asc');

    // Return to root and verify active filter clear button when filtered
    fireEvent.click(getByText('Back'));
    rerender(<LibraryFilterPopover {...baseProps} selectedAuthor="Brandon Sanderson" />);

    const clearBtn = getByRole('button', { name: 'Clear Author: Brandon Sanderson filter' });
    fireEvent.click(clearBtn);
    expect(onSelectAuthor).toHaveBeenCalledWith(null);
  });

  it('does not auto-focus the category search input on coarse-pointer (touch) devices', async () => {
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

    try {
      const { getByRole, getByPlaceholderText } = render(
        <LibraryFilterPopover
          authors={[{ value: 'Brandon Sanderson', label: 'Brandon Sanderson', count: 5 }]}
          genres={[]}
          tags={[]}
          narrators={[]}
          matchOptions={[]}
          organizationOptions={[]}
          fileMetadataOptions={[]}
          issues={[]}
          selectedAuthor=""
          selectedGenre=""
          selectedTag=""
          selectedNarrator=""
          selectedMatch=""
          selectedOrganization=""
          selectedFileMetadata=""
          selectedIssue=""
          isAdmin={false}
          onSelectAuthor={() => {}}
          onSelectGenre={() => {}}
          onSelectTag={() => {}}
          onSelectNarrator={() => {}}
          onSelectMatch={() => {}}
          onSelectOrganization={() => {}}
          onSelectFileMetadata={() => {}}
          onSelectIssue={() => {}}
          onClearAll={() => {}}
        />
      );

      fireEvent.click(getByRole('button', { name: 'Filter library' }));
      fireEvent.click(getByRole('button', { name: /Author/ }));
      await new Promise((resolve) => setTimeout(resolve, 10));

      const searchInput = getByPlaceholderText('Search authors…');
      expect(document.activeElement).not.toBe(searchInput);
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it('locks html overflow on coarse-pointer devices while open so keyboard focus cannot scroll the page body', () => {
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

    try {
      const { getByRole } = render(
        <LibraryFilterPopover
          authors={[]}
          genres={[]}
          tags={[{ value: 'litrpg', label: 'litrpg', count: 12 }]}
          narrators={[]}
          matchOptions={[]}
          organizationOptions={[]}
          fileMetadataOptions={[]}
          issues={[]}
          selectedAuthor=""
          selectedGenre=""
          selectedTag=""
          selectedNarrator=""
          selectedMatch=""
          selectedOrganization=""
          selectedFileMetadata=""
          selectedIssue=""
          isAdmin={false}
          onSelectAuthor={() => {}}
          onSelectGenre={() => {}}
          onSelectTag={() => {}}
          onSelectNarrator={() => {}}
          onSelectMatch={() => {}}
          onSelectOrganization={() => {}}
          onSelectFileMetadata={() => {}}
          onSelectIssue={() => {}}
          onClearAll={() => {}}
        />
      );

      fireEvent.click(getByRole('button', { name: 'Filter library' }));
      expect(document.documentElement.style.overflow).toBe('hidden');
    } finally {
      window.matchMedia = origMatchMedia;
      document.documentElement.style.overflow = '';
    }
  });
});
