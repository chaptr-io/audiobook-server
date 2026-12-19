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

    const { getByRole, getByText, queryByRole, rerender } = render(
      <LibraryFilterPopover {...baseProps} />
    );

    const openPopover = () =>
      fireEvent.click(getByRole('button', { name: 'View, sort, and filter library' }));

    // Open View popover: Level 1 shows Layout, Sort, and Filter drill-downs (not inline categories)
    openPopover();
    expect(queryByRole('button', { name: /Author/ })).toBeNull();

    // Toggle Group Series icon button next to layout toggle
    const groupSeriesBtn = getByRole('button', { name: 'Group Series' });
    expect(groupSeriesBtn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(groupSeriesBtn);
    expect(onToggleGroupSeries).toHaveBeenCalledTimes(1);

    // Drill into Sort
    fireEvent.click(getByRole('button', { name: /Sort.*Recently Added/ }));
    expect(getByRole('listbox', { name: 'Sort books' })).toBeTruthy();

    // Reverse active sort direction desc -> asc and close popover
    fireEvent.click(getByRole('option', { name: 'Recently Added' }));
    expect(onSortChange).toHaveBeenCalledWith('added', 'asc');
    expect(queryByRole('listbox', { name: 'Sort books' })).toBeNull();

    // Re-open, drill into Sort, pick another sort field -> updates and closes popover
    openPopover();
    fireEvent.click(getByRole('button', { name: /Sort.*Recently Added/ }));
    fireEvent.click(getByRole('option', { name: 'Title' }));
    expect(onSortChange).toHaveBeenCalledWith('title', 'asc');
    expect(queryByRole('listbox', { name: 'Sort books' })).toBeNull();

    // Re-open, drill into Sort, use Asc/Desc toggle in header -> reverses direction and closes
    openPopover();
    fireEvent.click(getByRole('button', { name: /Sort.*Recently Added/ }));
    fireEvent.click(getByRole('button', { name: 'Sort ascending' }));
    expect(onSortChange).toHaveBeenCalledWith('added', 'asc');
    expect(queryByRole('listbox', { name: 'Sort books' })).toBeNull();

    // Re-open, drill into Filter -> Author -> Back to Filter -> Back to Root
    openPopover();
    fireEvent.click(getByRole('button', { name: /Filter.*All Books/ }));
    fireEvent.click(getByRole('button', { name: /Author/ }));
    expect(getByText('Brandon Sanderson')).toBeTruthy();

    fireEvent.click(getByText('Back'));
    expect(getByRole('button', { name: /Author/ })).toBeTruthy();
    expect(getByRole('button', { name: 'All Books' })).toBeTruthy();

    fireEvent.click(getByText('Back'));
    expect(getByRole('button', { name: /Filter.*All Books/ })).toBeTruthy();

    // Verify active filter clear button when filtered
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
      expect(document.documentElement.style.overflow).toBe('');
      fireEvent.click(getByRole('button', { name: /Tag/i }));
      expect(document.documentElement.style.overflow).toBe('hidden');
    } finally {
      window.matchMedia = origMatchMedia;
      document.documentElement.style.overflow = '';
    }
  });

  it('shows multi-select Audio Encoding filter only for admins and keeps popover open while toggling', () => {
    const onToggleCodec = mock(() => {});
    const onClearCodecs = mock(() => {});
    const sharedProps = {
      authors: [{ value: 'Brandon Sanderson', label: 'Brandon Sanderson', count: 5 }],
      genres: [],
      tags: [],
      narrators: [],
      matchOptions: [],
      organizationOptions: [],
      fileMetadataOptions: [],
      codecOptions: [
        { value: 'opus', label: 'Opus', count: 12 },
        { value: 'aac', label: 'AAC', count: 8 },
        { value: 'mp3', label: 'MP3', count: 3 },
      ],
      issues: [],
      selectedAuthor: '',
      selectedGenre: '',
      selectedTag: '',
      selectedNarrator: '',
      selectedMatch: '' as const,
      selectedOrganization: '' as const,
      selectedFileMetadata: '' as const,
      selectedCodecs: ['aac'],
      selectedIssue: '' as const,
      onSelectAuthor: () => {},
      onSelectGenre: () => {},
      onSelectTag: () => {},
      onSelectNarrator: () => {},
      onSelectMatch: () => {},
      onSelectOrganization: () => {},
      onSelectFileMetadata: () => {},
      onToggleCodec,
      onClearCodecs,
      onSelectIssue: () => {},
      onClearAll: () => {},
    };

    const { getByRole, queryByRole, rerender } = render(
      <LibraryFilterPopover {...sharedProps} isAdmin={false} />
    );

    // Non-admins should not see Audio Encoding
    fireEvent.click(getByRole('button', { name: 'Filter library' }));
    expect(queryByRole('button', { name: /Audio Encoding/i })).toBeNull();

    // Admins see Audio Encoding and can toggle multiple codecs without closing
    rerender(<LibraryFilterPopover {...sharedProps} isAdmin={true} />);
    fireEvent.click(getByRole('button', { name: /Audio Encoding/i }));

    const aacCheckbox = getByRole('checkbox', { name: /AAC/i });
    const mp3Checkbox = getByRole('checkbox', { name: /MP3/i });
    expect(aacCheckbox.getAttribute('aria-checked')).toBe('true');
    expect(mp3Checkbox.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(mp3Checkbox);
    expect(onToggleCodec).toHaveBeenCalledWith('mp3');
    // Popover remains open in Audio Encoding view after toggling
    expect(getByRole('group', { name: 'Audio Encoding' })).toBeTruthy();

    // Clicking Clear in the header clears all selected codecs
    fireEvent.click(getByRole('button', { name: 'Clear' }));
    expect(onClearCodecs).toHaveBeenCalledTimes(1);
  });
});
