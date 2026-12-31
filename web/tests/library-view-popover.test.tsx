import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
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

  it('renders Display, Group Series, Show Missing, All Libraries, Sort drill-down, and Filter controls inside View popover', () => {
    const onViewModeChange = mock(() => {});
    const onToggleGroupSeries = mock(() => {});
    const onToggleShowMissing = mock(() => {});
    const onToggleAllLibraries = mock(() => {});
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
        showMissing: {
          enabled: true,
          onToggle: onToggleShowMissing,
        },
        allLibraries: {
          enabled: false,
          onToggle: onToggleAllLibraries,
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

    // Toggle Show Missing switch inside Display section
    const showMissingSwitch = getByRole('switch', { name: 'Show Missing' });
    expect(showMissingSwitch.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(showMissingSwitch);
    expect(onToggleShowMissing).toHaveBeenCalledTimes(1);

    // Toggle All Libraries switch inside Display section
    const allLibrariesSwitch = getByRole('switch', { name: 'All Libraries' });
    expect(allLibrariesSwitch.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(allLibrariesSwitch);
    expect(onToggleAllLibraries).toHaveBeenCalledTimes(1);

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
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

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
          sort={{
            options: [{ value: 'title', label: 'Title', defaultDirection: 'asc' }],
            value: 'title',
            direction: 'asc',
            onChange: () => {},
          }}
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

      // Level 1 View menu has no search input so html overflow stays unlocked
      fireEvent.click(getByRole('button', { name: 'View, sort, and filter library' }));
      expect(document.documentElement.style.overflow).toBe('');
      // Level 2 Filter menu includes the filter search input so html overflow locks
      fireEvent.click(getByRole('button', { name: /Filter.*All Books/ }));
      expect(document.documentElement.style.overflow).toBe('hidden');
      // Drilling into Tag keeps overflow locked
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

  it('searches across categories and values in the Filter menu and applies matches directly', () => {
    const onSelectAuthor = mock(() => {});
    const onSelectNarrator = mock(() => {});
    const onSelectTag = mock(() => {});
    const onSelectIssue = mock(() => {});
    const onToggleCodec = mock(() => {});

    const { getByRole, getByPlaceholderText, getByText, queryByText, queryByRole } = render(
      <LibraryFilterPopover
        sort={{
          options: [{ value: 'title', label: 'Title', defaultDirection: 'asc' }],
          value: 'title',
          direction: 'asc',
          onChange: () => {},
        }}
        authors={[
          { value: 'Travis Baldree', label: 'Travis Baldree', count: 3 },
          { value: 'Brandon Sanderson', label: 'Brandon Sanderson', count: 10 },
        ]}
        narrators={[{ value: 'Travis Baldree', label: 'Travis Baldree', count: 18 }]}
        genres={[{ value: 'Fantasy', label: 'Fantasy', count: 40 }]}
        tags={[
          { value: 'litrpg', label: 'litrpg', count: 12 },
          { value: 'cozy', label: 'cozy', count: 4 },
        ]}
        matchOptions={[{ value: 'unmatched', label: 'Unmatched', count: 2 }]}
        organizationOptions={[]}
        fileMetadataOptions={[]}
        codecOptions={[
          { value: 'opus', label: 'Opus', count: 12 },
          { value: 'aac', label: 'AAC', count: 8 },
        ]}
        issues={[{ value: 'missing_cover', label: 'Missing cover', count: 1 }]}
        selectedAuthor=""
        selectedGenre=""
        selectedTag=""
        selectedNarrator=""
        selectedMatch=""
        selectedOrganization=""
        selectedFileMetadata=""
        selectedCodecs={['aac']}
        selectedIssue=""
        isAdmin={true}
        onSelectAuthor={onSelectAuthor}
        onSelectGenre={() => {}}
        onSelectTag={onSelectTag}
        onSelectNarrator={onSelectNarrator}
        onSelectMatch={() => {}}
        onSelectOrganization={() => {}}
        onSelectFileMetadata={() => {}}
        onToggleCodec={onToggleCodec}
        onSelectIssue={onSelectIssue}
        onClearAll={() => {}}
      />
    );

    const openFilterMenu = () => {
      fireEvent.click(getByRole('button', { name: 'View: Encoding: AAC' }));
      fireEvent.click(getByRole('button', { name: /Filter.*Encoding: AAC/ }));
    };

    openFilterMenu();
    const searchInput = getByPlaceholderText('Search filters…');

    // Cross-category match: "Baldree" matches both Author and Narrator
    fireEvent.change(searchInput, { target: { value: 'baldree' } });
    expect(getByText('Author')).toBeTruthy();
    expect(getByText('Narrator')).toBeTruthy();
    expect(queryByText('Genre')).toBeNull();

    // Clicking the Narrator match selects it and closes the popover
    const baldreeButtons = document.querySelectorAll('button');
    const narratorMatch = Array.from(baldreeButtons).find(
      (btn) => btn.textContent?.includes('Travis Baldree') && btn.textContent?.includes('18')
    );
    expect(narratorMatch).toBeTruthy();
    fireEvent.click(narratorMatch!);
    expect(onSelectNarrator).toHaveBeenCalledWith('Travis Baldree');
    expect(queryByRole('button', { name: 'Back' })).toBeNull();

    // Tag search with leading '#' matches tag option
    openFilterMenu();
    fireEvent.change(getByPlaceholderText('Search filters…'), { target: { value: '#litrpg' } });
    fireEvent.click(getByRole('button', { name: /#litrpg/ }));
    expect(onSelectTag).toHaveBeenCalledWith('litrpg');

    // Category name search ("encoding") surfaces Audio Encoding options; multi-select stays open
    openFilterMenu();
    fireEvent.change(getByPlaceholderText('Search filters…'), { target: { value: 'encoding' } });
    const opusCheckbox = getByRole('checkbox', { name: /Opus/ });
    expect(opusCheckbox.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(opusCheckbox);
    expect(onToggleCodec).toHaveBeenCalledWith('opus');
    // Popover stays open after multi-select toggle
    expect(getByPlaceholderText('Search filters…')).toBeTruthy();

    // Pressing Escape clears the search query first before navigating back
    fireEvent.keyDown(document, { key: 'Escape' });
    expect((getByPlaceholderText('Search filters…') as HTMLInputElement).value).toBe('');
    expect(getByRole('button', { name: 'All Books' })).toBeTruthy();

    // No matches shows empty state
    fireEvent.change(getByPlaceholderText('Search filters…'), { target: { value: 'zzzzz' } });
    expect(getByText('No matching filters.')).toBeTruthy();
  });

  it('caps grouped filter search results per category and preserves query on View all drill-down', () => {
    const authors = Array.from({ length: 7 }, (_, i) => ({
      value: `Alex Author ${i + 1}`,
      label: `Alex Author ${i + 1}`,
      count: i + 1,
    }));

    const { getByRole, getByPlaceholderText, queryByText, getByText } = render(
      <LibraryFilterPopover
        authors={authors}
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
    fireEvent.change(getByPlaceholderText('Search filters…'), { target: { value: 'Alex' } });

    // Only the first 5 matches are shown inline, with a "View all 7 in Author" button
    expect(getByText('Alex Author 5')).toBeTruthy();
    expect(queryByText('Alex Author 6')).toBeNull();

    const viewAllBtn = getByRole('button', { name: /View all 7 in Author/ });
    fireEvent.click(viewAllBtn);

    // Drills into Author submenu with "Alex" preserved in the Author search box
    const authorSearch = getByPlaceholderText('Search authors…') as HTMLInputElement;
    expect(authorSearch.value).toBe('Alex');
    expect(getByText('Alex Author 7')).toBeTruthy();
  });

  it('does not auto-focus the top-level filter search input on coarse-pointer devices', async () => {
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
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      const searchInput = getByPlaceholderText('Search filters…');
      expect(document.activeElement).not.toBe(searchInput);
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it('skips searching when closed and still finds and selects matching options when opened', () => {
    const onSelectAuthor = mock(() => {});
    const authors = [
      { value: 'Brandon Sanderson', label: 'Brandon Sanderson', count: 5 },
      { value: 'Frank Herbert', label: 'Frank Herbert', count: 2 },
    ];
    const baseProps = {
      authors,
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
      onClearAll: () => {},
    };

    const { getByRole, getByPlaceholderText, queryByText, rerender } = render(
      <LibraryFilterPopover {...baseProps} />
    );

    // Closed popover renders no search input or facet options even across prop updates
    rerender(<LibraryFilterPopover {...baseProps} authors={[...authors]} />);
    expect(queryByText('Brandon Sanderson')).toBeNull();

    // Opening restores full search and selection behavior
    fireEvent.click(getByRole('button', { name: 'Filter library' }));
    fireEvent.change(getByPlaceholderText('Search filters…'), { target: { value: 'herbert' } });
    fireEvent.click(getByRole('button', { name: /Frank Herbert/ }));
    expect(onSelectAuthor).toHaveBeenCalledWith('Frank Herbert');
  });
});
