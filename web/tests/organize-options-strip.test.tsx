import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { OrganizeOptionsStrip } from '../src/components/batch/organize/OrganizeOptionsStrip';
import type { LibrarySummary, OrganizePlan } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { cleanup, fireEvent, render } = await import('@testing-library/react');
initialDom.cleanup();

const mockLibraries: LibrarySummary[] = [
  {
    id: 'lib-1',
    name: 'Sci-Fi',
    folders: [{ id: 'f-1', fullPath: '/audiobooks/scifi' }],
    bookCount: 6,
  } as LibrarySummary,
  {
    id: 'lib-2',
    name: 'Fantasy',
    folders: [
      { id: 'f-2a', fullPath: '/audiobooks/fantasy-a' },
      { id: 'f-2b', fullPath: '/audiobooks/fantasy-b' },
    ],
    bookCount: 12,
  } as LibrarySummary,
];

const mockPlan: OrganizePlan = {
  items: [],
  totalBooks: 6,
  willMoveCount: 3,
  unchangedCount: 3,
  conflictCount: 1,
  skippedCount: 0,
  totalTrackRenames: 3,
} as unknown as OrganizePlan;

describe('OrganizeOptionsStrip', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('renders grouped options, match scope controls, status tabs, and info popover', () => {
    const onChangeRenameAudioFiles = mock(() => {});
    const onChangeCleanEmptyFolders = mock(() => {});
    const onChangeMatchFilter = mock(() => {});
    const onChangeFilter = mock(() => {});
    const onChangeSearchQuery = mock(() => {});
    const onRefresh = mock(() => {});

    const { getByLabelText, getByRole, getByPlaceholderText, getByText } = render(
      <OrganizeOptionsStrip
        showTargetLibraryPicker
        libraries={mockLibraries}
        sourceLibraryId="lib-1"
        selectedTargetLibraryId="lib-2"
        selectedTargetLibrary={mockLibraries[1]!}
        selectedTargetFolderId="f-2a"
        onChangeTargetLibrary={() => {}}
        onChangeTargetFolder={() => {}}
        renameAudioFiles
        cleanEmptyFolders
        matchFilter="matched"
        matchedCount={6}
        unmatchedCount={2}
        onChangeRenameAudioFiles={onChangeRenameAudioFiles}
        onChangeCleanEmptyFolders={onChangeCleanEmptyFolders}
        onChangeMatchFilter={onChangeMatchFilter}
        loading={false}
        onRefresh={onRefresh}
        starting={false}
        plan={mockPlan}
        filter="changes"
        onChangeFilter={onChangeFilter}
        sortBy="series"
        onChangeSortBy={() => {}}
        pageSize={10}
        onChangePageSize={() => {}}
        searchQuery=""
        onChangeSearchQuery={onChangeSearchQuery}
      />
    );

    // Destination library and folder controls are present
    expect(getByLabelText('Destination')).toBeTruthy();
    expect(getByLabelText('Folder')).toBeTruthy();

    // Checkboxes toggle cleanly
    fireEvent.click(getByLabelText('Rename audio files'));
    expect(onChangeRenameAudioFiles).toHaveBeenCalledWith(false);
    fireEvent.click(getByLabelText('Clean empty folders'));
    expect(onChangeCleanEmptyFolders).toHaveBeenCalledWith(false);

    // Match filter segmented buttons (All / Matched / Unmatched)
    const matchedBtn = getByRole('button', { name: /Matched/ });
    expect(matchedBtn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(getByRole('button', { name: /All/ }));
    expect(onChangeMatchFilter).toHaveBeenCalledWith('all');
    fireEvent.click(getByRole('button', { name: /Unmatched/ }));
    expect(onChangeMatchFilter).toHaveBeenCalledWith('unmatched');

    // InfoPopover opens inline instead of a full modal
    fireEvent.click(getByRole('button', { name: 'About organizing matched books' }));
    expect(getByRole('dialog', { name: 'Why organize matched books?' })).toBeTruthy();
    expect(getByText(/verified metadata/i)).toBeTruthy();

    // Status tabs (Changes / Conflicts / Organized)
    const changesTab = getByRole('tab', { name: /Changes/ });
    expect(changesTab.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(getByRole('tab', { name: /Conflicts/ }));
    expect(onChangeFilter).toHaveBeenCalledWith('conflicts');
    fireEvent.click(getByRole('tab', { name: /Organized/ }));
    expect(onChangeFilter).toHaveBeenCalledWith('unchanged');

    // Refresh & search controls
    fireEvent.click(getByRole('button', { name: 'Refresh preview' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    fireEvent.change(getByPlaceholderText('Filter books or paths…'), {
      target: { value: 'Pillars' },
    });
    expect(onChangeSearchQuery).toHaveBeenCalledWith('Pillars');
  });
});
