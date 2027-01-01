import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InboxStagedItemCard } from '../src/components/inbox/InboxStagedItemCard';
import type { InboxStagedItem, LibrarySummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
});

function makeLibrarySummary(
  id: string,
  name: string,
  folderId: string,
  fullPath: string,
  displayOrder = 0
): LibrarySummary {
  return {
    id,
    name,
    icon: 'library',
    usePathFallback: false,
    organization: {
      seriesFolderTemplate: '{Author}/{Series}/{Sequence} - {Title}',
      standaloneFolderTemplate: '{Author}/{Title}',
      renameAudioFiles: false,
      singleFileTemplate: '{Title}',
      multiFileTemplate: '{TrackNumber} - {Title}',
      bookNumberPadding: 'auto',
      groupMultiAuthorSeries: false,
      cleanEmptyFolders: false,
    },
    displayOrder,
    bookCount: 0,
    isScanning: false,
    folders: [
      {
        id: folderId,
        fullPath,
        clientPath: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const LIBRARIES: LibrarySummary[] = [
  makeLibrarySummary('lib-fantasy', 'fantasy', 'folder-1', '/audiobooks/fantasy', 0),
];

const LIBRARY_BY_ID = new Map(LIBRARIES.map((lib) => [lib.id, lib]));

function makeStagedItem(overrides: Partial<InboxStagedItem> = {}): InboxStagedItem {
  return {
    id: 'item-1',
    selected: true,
    status: 'ready',
    conflictReason: null,
    duplicate: null,
    warnings: [],
    sourceKind: 'file',
    sourceRelativePath: 'Dragonsteel Prime.m4b',
    title: 'Dragonsteel Prime',
    authors: ['Brandon Sanderson'],
    narrators: [],
    series: null,
    seriesIndex: null,
    subtitle: null,
    description: null,
    publisher: null,
    publishedYear: null,
    language: null,
    isbn: null,
    asin: null,
    genres: [],
    tags: [],
    coverUrl: null,
    hasLocalCover: false,
    matchStatus: 'unmatched',
    matchConfidence: null,
    matchedSource: null,
    targetLibraryId: 'lib-fantasy',
    targetFolderId: 'folder-1',
    targetRelativePath: 'Brandon Sanderson/Dragonsteel Prime',
    suggestionMatchType: 'default',
    suggestionReason: 'Default library',
    trackCount: 1,
    durationSec: 3600,
    sizeBytes: 1024 * 1024,
    tracks: [
      {
        filename: 'Dragonsteel Prime.m4b',
        sourceRelativePath: 'Dragonsteel Prime.m4b',
        targetFilename: 'Dragonsteel Prime.m4b',
        title: 'Dragonsteel Prime',
        discNumber: null,
        trackNumber: 1,
        durationSec: 3600,
        sizeBytes: 1024 * 1024,
      },
    ],
    ...overrides,
  } as InboxStagedItem;
}

describe('InboxStagedItemCard metadata editor', () => {
  it('keeps Edit metadata collapsed on initial render regardless of match or conflict status', () => {
    const variants: Array<Partial<InboxStagedItem>> = [
      { matchStatus: 'unmatched', status: 'ready' },
      { matchStatus: 'low_confidence', status: 'ready' },
      { matchStatus: 'matched', status: 'ready' },
      { matchStatus: 'unmatched', status: 'conflict' },
    ];

    for (const overrides of variants) {
      const item = makeStagedItem(overrides);
      const { getByRole, queryByLabelText, unmount } = render(
        <MemoryRouter>
          <InboxStagedItemCard
            item={item}
            allItems={[item]}
            libraries={LIBRARIES}
            libraryById={LIBRARY_BY_ID}
            inboxPath="/inbox"
            defaultAudibleRegion="us"
            linksRegionOverride={null}
            customSearchLinks={[]}
            tracksExpanded={false}
            previewItemId={null}
            previewPlaying={false}
            previewLoading={false}
            previewTimeSec={0}
            previewError={null}
            disableDelete={false}
            onUpdateItemAndPreview={() => {}}
            onUpdateItemsAndPreview={() => {}}
            onToggleTracksExpanded={() => {}}
            onToggleItemPreview={() => {}}
            onOpenAudibleSearchModal={() => {}}
            onOpenDeleteModal={() => {}}
            onOpenCoverLightbox={() => {}}
            onLinksRegionChange={() => {}}
            onCustomSearchLinksChange={() => {}}
          />
        </MemoryRouter>
      );

      expect(getByRole('button', { name: /Edit metadata/i }).getAttribute('aria-expanded')).toBe(
        'false'
      );
      expect(queryByLabelText('Title')).toBeNull();
      unmount();
    }
  });

  it('stages edits locally and only commits on Save', () => {
    const item = makeStagedItem();
    let currentItems = [item];
    const updates: Array<{ next: InboxStagedItem[]; debounceMs: number | undefined }> = [];

    const { getByLabelText, getByRole, queryByLabelText } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={currentItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={(updater, debounceMs) => {
            currentItems = updater(currentItems);
            updates.push({ next: currentItems, debounceMs });
          }}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    fireEvent.click(getByRole('button', { name: /Edit metadata/i }));

    const saveBtn = getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    fireEvent.change(getByLabelText('Title'), { target: { value: 'Dragonsteel Prime (Revised)' } });
    fireEvent.change(getByLabelText('Author(s)'), {
      target: { value: 'Brandon Sanderson, Co-Author' },
    });
    fireEvent.change(getByLabelText('Series'), { target: { value: 'Cosmere' } });
    fireEvent.change(getByLabelText('Book #'), { target: { value: '0' } });

    // Typing alone does not commit or trigger preview
    expect(updates).toHaveLength(0);
    expect(saveBtn.disabled).toBe(false);

    fireEvent.click(saveBtn);

    expect(updates).toHaveLength(1);
    expect(updates[0]?.debounceMs).toBe(0);
    expect(updates[0]?.next[0]).toMatchObject({
      title: 'Dragonsteel Prime (Revised)',
      authors: ['Brandon Sanderson', 'Co-Author'],
      series: 'Cosmere',
      seriesIndex: '0',
    });
    // Panel collapses after saving
    expect(queryByLabelText('Title')).toBeNull();
  });

  it('reverts draft changes and collapses on Cancel without committing', () => {
    const item = makeStagedItem();
    let updateCalls = 0;

    const { getByLabelText, getByRole, queryByLabelText } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {
            updateCalls += 1;
          }}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    fireEvent.click(getByRole('button', { name: /Edit metadata/i }));
    fireEvent.change(getByLabelText('Title'), { target: { value: 'Temporary Title' } });
    fireEvent.click(getByRole('button', { name: 'Cancel' }));

    expect(updateCalls).toBe(0);
    expect(queryByLabelText('Title')).toBeNull();

    // Reopening shows original committed value
    fireEvent.click(getByRole('button', { name: /Edit metadata/i }));
    expect((getByLabelText('Title') as HTMLInputElement).value).toBe('Dragonsteel Prime');
  });

  it('syncs sibling series edits on Save when Syncing N books is enabled', () => {
    const item1 = makeStagedItem({ id: 'item-1', series: 'The Ten Realms', seriesIndex: '1' });
    const item2 = makeStagedItem({ id: 'item-2', series: 'The Ten Realms', seriesIndex: '2' });
    let currentItems = [item1, item2];

    const { getByLabelText, getByRole } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item1}
          allItems={currentItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={(updater) => {
            currentItems = updater(currentItems);
          }}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    fireEvent.click(getByRole('button', { name: /Edit metadata/i }));
    expect(getByRole('button', { name: 'Syncing 2 books' })).toBeTruthy();

    fireEvent.change(getByLabelText('Series'), { target: { value: 'Ten Realms' } });
    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(currentItems.map((it) => it.series)).toEqual(['Ten Realms', 'Ten Realms']);
  });

  it('displays audio file extension(s) on the card stats line and duplicate format reason', () => {
    const item = makeStagedItem({
      trackCount: 2,
      tracks: [
        {
          filename: '01.MP3',
          sourceRelativePath: 'Alloy/01.MP3',
          targetFilename: '01.mp3',
          title: 'Part 1',
          discNumber: null,
          trackNumber: 1,
          durationSec: 1800,
          sizeBytes: 1024 * 1024,
        },
        {
          filename: '02.mp3',
          sourceRelativePath: 'Alloy/02.mp3',
          targetFilename: '02.mp3',
          title: 'Part 2',
          discNumber: null,
          trackNumber: 2,
          durationSec: 1800,
          sizeBytes: 1024 * 1024,
        },
      ],
      duplicate: {
        bookId: '',
        peerItemId: 'item-2',
        libraryId: null,
        libraryName: null,
        title: 'The Alloy of Law',
        author: 'Brandon Sanderson',
        reason: 'Duplicate title & author in this inbox batch (different format: .mp3 vs .m4b)',
      },
    });

    const { getByText } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    expect(getByText('2 tracks (.mp3)')).toBeTruthy();
    expect(
      getByText(/Duplicate title & author in this inbox batch \(different format: \.mp3 vs \.m4b\)/)
    ).toBeTruthy();
  });

  it('lists all unique extensions sorted alphabetically for mixed-format items', () => {
    const item = makeStagedItem({
      trackCount: 2,
      tracks: [
        {
          filename: '01.mp3',
          sourceRelativePath: 'Mixed/01.mp3',
          targetFilename: '01.mp3',
          title: 'Part 1',
          discNumber: null,
          trackNumber: 1,
          durationSec: 1800,
          sizeBytes: 1024 * 1024,
        },
        {
          filename: '02.m4b',
          sourceRelativePath: 'Mixed/02.m4b',
          targetFilename: '02.m4b',
          title: 'Part 2',
          discNumber: null,
          trackNumber: 2,
          durationSec: 1800,
          sizeBytes: 1024 * 1024,
        },
      ],
    });

    const { getByText } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    expect(getByText('2 tracks (.m4b, .mp3)')).toBeTruthy();
  });
});

describe('InboxStagedItemCard click-to-toggle selection', () => {
  it('toggles selection when clicking the card body or title, without double-toggling on checkbox or interactive controls', () => {
    const item = makeStagedItem({ selected: true, matchStatus: 'matched' });
    const selectionHistory: boolean[] = [];
    let currentItem = item;

    const { getByText, getByRole, getByLabelText, rerender } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={currentItem}
          allItems={[currentItem]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={(_id, updater) => {
            currentItem = updater(currentItem);
            selectionHistory.push(currentItem.selected);
          }}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    // Clicking the card title unchecks the item
    fireEvent.click(getByText('Dragonsteel Prime'));
    expect(selectionHistory).toEqual([false]);

    // Rerender with unselected item and click the card container to re-check it
    rerender(
      <MemoryRouter>
        <InboxStagedItemCard
          item={currentItem}
          allItems={[currentItem]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={(_id, updater) => {
            currentItem = updater(currentItem);
            selectionHistory.push(currentItem.selected);
          }}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const cardEl = document.getElementById('inbox-item-item-1')!;
    fireEvent.click(cardEl);
    expect(selectionHistory).toEqual([false, true]);

    // Rerender with selected item, then clicking the checkbox directly only fires once (no double toggle)
    rerender(
      <MemoryRouter>
        <InboxStagedItemCard
          item={currentItem}
          allItems={[currentItem]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={(_id, updater) => {
            currentItem = updater(currentItem);
            selectionHistory.push(currentItem.selected);
          }}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    fireEvent.click(getByLabelText('Select Dragonsteel Prime'));
    expect(selectionHistory).toEqual([false, true, false]);

    // Clicking action buttons or opening the metadata form does not toggle selection
    fireEvent.click(getByRole('button', { name: /Edit metadata/i }));
    expect(selectionHistory).toEqual([false, true, false]);

    // Clicking inside the open metadata form does not toggle selection
    fireEvent.click(getByLabelText('Title'));
    expect(selectionHistory).toEqual([false, true, false]);
  });

  it('hides inline library selector when managed by series group and allows per-book override in Edit metadata', () => {
    const multiLibraries: LibrarySummary[] = [
      makeLibrarySummary('lib-fantasy', 'fantasy', 'folder-1', '/audiobooks/fantasy', 0),
      makeLibrarySummary('lib-scifi', 'scifi', 'folder-2', '/audiobooks/scifi', 1),
    ];
    const multiLibMap = new Map(multiLibraries.map((lib) => [lib.id, lib]));

    const item = makeStagedItem({
      matchStatus: 'matched',
      matchConfidence: 92,
      series: 'Alcatraz',
      seriesIndex: '1',
      suggestionMatchType: 'series',
      suggestionReason: 'Matches existing series "Alcatraz"',
    });
    let currentItems = [item];

    const { getByLabelText, getByRole, queryByLabelText, queryByText } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={currentItems}
          libraries={multiLibraries}
          libraryById={multiLibMap}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          libraryManagedByGroup
          hideSuggestionBadge
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={(updater) => {
            currentItems = updater(currentItems);
          }}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    // Inline library dropdown & shared suggestion badge are hidden
    expect(queryByLabelText('Target Library')).toBeNull();
    expect(queryByText('Matches existing series "Alcatraz"')).toBeNull();

    // Opening Edit metadata reveals the per-book library override
    fireEvent.click(getByRole('button', { name: /Edit metadata/i }));
    const overrideTrigger = getByLabelText(/^Library override for Dragonsteel Prime/);
    fireEvent.click(overrideTrigger);
    fireEvent.click(getByRole('option', { name: 'scifi' }));
    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(currentItems[0]).toMatchObject({
      targetLibraryId: 'lib-scifi',
      targetFolderId: 'folder-2',
    });
  });

  it('hides Delete text on mobile viewports while keeping Links text visible and accessible labels intact', () => {
    const item = makeStagedItem();

    const { getByRole } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const linksBtn = getByRole('button', { name: 'External links' });
    const linksLabel = Array.from(linksBtn.querySelectorAll('span')).find(
      (el) => el.textContent === 'Links'
    );
    expect(linksLabel).toBeDefined();
    expect(linksLabel?.className ?? '').toContain('hidden sm:inline');

    const deleteBtn = getByRole('button', { name: 'Delete Dragonsteel Prime from inbox' });
    const deleteLabel = Array.from(deleteBtn.querySelectorAll('span')).find(
      (el) => el.textContent === 'Delete'
    );
    expect(deleteLabel?.className).toContain('hidden sm:inline');
  });

  it('renders 5s rewind and fast-forward buttons flanking Play/Pause and seeks only when active without toggling selection', () => {
    const item = makeStagedItem();
    const seekCalls: Array<{ id: string; delta: number }> = [];
    const selectionToggles: boolean[] = [];

    const renderCard = (previewItemId: string | null, previewPlaying: boolean) => (
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={previewItemId}
          previewPlaying={previewPlaying}
          previewLoading={false}
          previewTimeSec={previewItemId ? 13 : 0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={(_id, updater) => {
            selectionToggles.push(updater(item).selected);
          }}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onSeekItemPreview={(target, delta) => {
            seekCalls.push({ id: target.id, delta });
          }}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const { getByRole, rerender } = render(renderCard(null, false));

    const rewindBtn = getByRole('button', {
      name: 'Rewind preview of Dragonsteel Prime 5 seconds',
    }) as HTMLButtonElement;
    const playBtn = getByRole('button', {
      name: 'Play preview of Dragonsteel Prime',
    }) as HTMLButtonElement;
    const forwardBtn = getByRole('button', {
      name: 'Fast forward preview of Dragonsteel Prime 5 seconds',
    }) as HTMLButtonElement;

    // Flanking order: rewind -> play -> fast-forward inside the same parent pill
    expect(rewindBtn.parentElement).toBe(playBtn.parentElement);
    expect(forwardBtn.parentElement).toBe(playBtn.parentElement);
    expect(rewindBtn.nextElementSibling).toBe(playBtn);
    expect(playBtn.nextElementSibling).toBe(forwardBtn);

    // Disabled when card is not the active preview
    expect(rewindBtn.disabled).toBe(true);
    expect(forwardBtn.disabled).toBe(true);

    // Enabled when card is the active preview (playing or paused)
    rerender(renderCard(item.id, true));
    expect(rewindBtn.disabled).toBe(false);
    expect(forwardBtn.disabled).toBe(false);

    fireEvent.click(rewindBtn);
    fireEvent.click(forwardBtn);

    expect(seekCalls).toEqual([
      { id: item.id, delta: -5 },
      { id: item.id, delta: 5 },
    ]);
    expect(selectionToggles).toEqual([]);
  });

  it('hides the Links dropdown label when the action row would wrap and restores it when space returns', () => {
    const item = makeStagedItem();
    const renderCard = (
      previewItemId: string | null,
      previewPlaying: boolean,
      previewTimeSec: number
    ) => (
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={previewItemId}
          previewPlaying={previewPlaying}
          previewLoading={false}
          previewTimeSec={previewTimeSec}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onSeekItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const { getByRole, queryByText, rerender } = render(renderCard(null, false, 0));

    const linksBtn = getByRole('button', { name: 'External links' });
    const linksSlot = linksBtn.parentElement?.parentElement as HTMLElement;
    const actionRow = linksSlot.parentElement as HTMLElement;
    const children = Array.from(actionRow.children) as HTMLElement[];
    expect(children.length).toBe(3);

    const [matchBtn, linksChild, deleteBtn] = children;
    expect(linksChild).toBe(linksSlot);
    if (!matchBtn || !deleteBtn) {
      throw new Error('Expected action row to render match, links, and delete controls');
    }

    // Simulate mobile row width (240px)
    Object.defineProperty(actionRow, 'clientWidth', { configurable: true, value: 240 });

    let matchWidth = 90;
    const makeRect = (width: number): DOMRect =>
      ({
        width,
        height: 26,
        top: 0,
        left: 0,
        right: width,
        bottom: 26,
        x: 0,
        y: 0,
        toJSON: () => {},
      }) as DOMRect;

    matchBtn.getBoundingClientRect = () => makeRect(matchWidth);
    linksSlot.getBoundingClientRect = () => makeRect(queryByText('Links') ? 88 : 42);
    deleteBtn.getBoundingClientRect = () => makeRect(26);

    // Wide enough to fit on one line (90 + 88 + 26 + 12 = 216 <= 240) -> keeps "Links" label
    rerender(renderCard(null, false, 0));
    expect(queryByText('Links')).not.toBeNull();

    // Narrower row (or wider match button: 140 + 88 + 26 + 12 = 266 > 240) -> drops "Links" text
    matchWidth = 140;
    rerender(renderCard(item.id, true, 15));
    expect(queryByText('Links')).toBeNull();

    // Returning to narrower button width restores "Links" text (216 <= 238)
    matchWidth = 90;
    rerender(renderCard(null, false, 0));
    expect(queryByText('Links')).not.toBeNull();
  });

  it('keeps the Links label visible on desktop flex-row when Play widens the shrink-wrapped action row', () => {
    const item = makeStagedItem();
    const renderCard = (
      previewItemId: string | null,
      previewPlaying: boolean,
      previewTimeSec: number
    ) => (
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={previewItemId}
          previewPlaying={previewPlaying}
          previewLoading={false}
          previewTimeSec={previewTimeSec}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onSeekItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const { getByRole, queryByText, rerender } = render(renderCard(null, false, 0));

    const linksBtn = getByRole('button', { name: 'External links' });
    const linksSlot = linksBtn.parentElement?.parentElement as HTMLElement;
    const actionRow = linksSlot.parentElement as HTMLElement;
    const controlsRow = actionRow.parentElement?.parentElement as HTMLElement;
    const targetLibraryRow = controlsRow.firstElementChild as HTMLElement;
    const children = Array.from(actionRow.children) as HTMLElement[];
    const [matchBtn, , deleteBtn] = children;
    if (!matchBtn || !deleteBtn) {
      throw new Error('Expected action row to render match, links, and delete controls');
    }

    const makeRect = (width: number): DOMRect =>
      ({
        width,
        height: 26,
        top: 0,
        left: 0,
        right: width,
        bottom: 26,
        x: 0,
        y: 0,
        toJSON: () => {},
      }) as DOMRect;

    // Desktop lg:flex-row: controlsRow is 1000px wide, left target library group is 260px,
    // and actionRow is shrink-wrapped to its content (even rounding down slightly via clientWidth).
    controlsRow.style.flexDirection = 'row';
    controlsRow.style.columnGap = '8px';
    controlsRow.getBoundingClientRect = () => makeRect(1000);
    targetLibraryRow.getBoundingClientRect = () => makeRect(260);

    const matchWidth = 110.4;
    const deleteWidth = 72.4;
    const currentLinksWidth = () => (queryByText('Links') ? 82.4 : 40.4);
    const shrinkWrappedRowWidth = () => matchWidth + currentLinksWidth() + deleteWidth + 12;

    Object.defineProperty(actionRow, 'clientWidth', {
      configurable: true,
      get: () => Math.floor(shrinkWrappedRowWidth()),
    });
    actionRow.getBoundingClientRect = () => makeRect(shrinkWrappedRowWidth());
    matchBtn.getBoundingClientRect = () => makeRect(matchWidth);
    linksSlot.getBoundingClientRect = () => makeRect(currentLinksWidth());
    deleteBtn.getBoundingClientRect = () => makeRect(deleteWidth);

    // Idle state: plenty of room in controlsRow (1000 - 260 - 8 = 732px available)
    rerender(renderCard(null, false, 0));
    expect(queryByText('Links')).not.toBeNull();

    // Active preview state: "Links" text must stay visible
    rerender(renderCard(item.id, true, 12));
    expect(queryByText('Links')).not.toBeNull();

    // If the desktop card narrows so controlsRow no longer has room (e.g. 520 - 260 - 8 = 252px < 277.2px),
    // "Links" compacts, and then restores once the card widens again.
    controlsRow.getBoundingClientRect = () => makeRect(520);
    rerender(renderCard(item.id, true, 3600));
    expect(queryByText('Links')).toBeNull();

    controlsRow.getBoundingClientRect = () => makeRect(1000);
    rerender(renderCard(null, false, 0));
    expect(queryByText('Links')).not.toBeNull();
  });
});

describe('InboxStagedItemCard series sync follows groupMode', () => {
  it('scopes series sync button and save target to series+narrator in series_narrator mode and folder in folder mode', () => {
    const book1 = makeStagedItem({
      id: 'b1',
      title: 'The Final Empire',
      series: 'Mistborn',
      narrators: ['Michael Kramer'],
      sourceRelativePath: 'Sanderson/Mistborn/01.m4b',
      matchStatus: 'unmatched',
    });
    const book2 = makeStagedItem({
      id: 'b2',
      title: 'The Well of Ascension',
      series: 'Mistborn',
      narrators: ['Michael Kramer'],
      sourceRelativePath: 'Sanderson/Mistborn/02.m4b',
      matchStatus: 'unmatched',
    });
    const book3OtherNarrator = makeStagedItem({
      id: 'b3',
      title: 'The Final Empire (GraphicAudio)',
      series: 'Mistborn',
      narrators: ['GraphicAudio'],
      sourceRelativePath: 'Sanderson/Mistborn GA/01.m4b',
      matchStatus: 'unmatched',
    });
    const book4SameFolderDiffSeries = makeStagedItem({
      id: 'b4',
      title: 'The Hero of Ages',
      series: 'Mistborn Era 1',
      narrators: ['Michael Kramer'],
      sourceRelativePath: 'Sanderson/Mistborn/03.m4b',
      matchStatus: 'unmatched',
    });
    const allItems = [book1, book2, book3OtherNarrator, book4SameFolderDiffSeries];

    let updatedItems: InboxStagedItem[] = allItems;
    const renderWithMode = (groupMode: 'author_series' | 'series_narrator' | 'folder') => (
      <MemoryRouter>
        <InboxStagedItemCard
          item={book1}
          allItems={allItems}
          groupMode={groupMode}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={(updater) => {
            updatedItems = updater(allItems);
          }}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    // series_narrator mode: only syncs b1 & b2 (same series + narrator), not b3 (GraphicAudio) or b4
    const { getByText, getByLabelText, rerender } = render(renderWithMode('series_narrator'));
    fireEvent.click(getByText('Edit metadata'));
    expect(getByText('Syncing 2 books')).toBeTruthy();

    fireEvent.change(getByLabelText('Series'), { target: { value: 'Mistborn Saga' } });
    fireEvent.submit(getByLabelText('Series').closest('form')!);
    expect(updatedItems.map((it) => [it.id, it.series])).toEqual([
      ['b1', 'Mistborn Saga'],
      ['b2', 'Mistborn Saga'],
      ['b3', 'Mistborn'],
      ['b4', 'Mistborn Era 1'],
    ]);

    // folder mode: syncs b1, b2, and b4 (same parent folder), not b3 (different folder)
    rerender(renderWithMode('folder'));
    fireEvent.click(getByText('Edit metadata'));
    expect(getByText('Syncing 3 books')).toBeTruthy();

    fireEvent.change(getByLabelText('Series'), { target: { value: 'Mistborn Folder' } });
    fireEvent.submit(getByLabelText('Series').closest('form')!);
    expect(updatedItems.map((it) => [it.id, it.series])).toEqual([
      ['b1', 'Mistborn Folder'],
      ['b2', 'Mistborn Folder'],
      ['b3', 'Mistborn'],
      ['b4', 'Mistborn Folder'],
    ]);
  });

  it('renders folderAnomaly warning banner and invokes onSplitItem without toggling selection', () => {
    const item = makeStagedItem({
      trackCount: 3,
      tracks: [
        {
          filename: 'Book 1.m4b',
          sourceRelativePath: 'Series Pack/Book 1.m4b',
          targetFilename: 'Book 1.m4b',
          title: 'Book 1',
          discNumber: null,
          trackNumber: 1,
          durationSec: 34_000,
          sizeBytes: 1000,
        },
        {
          filename: 'Book 2.m4b',
          sourceRelativePath: 'Series Pack/Book 2.m4b',
          targetFilename: 'Book 2.m4b',
          title: 'Book 2',
          discNumber: null,
          trackNumber: 2,
          durationSec: 35_000,
          sizeBytes: 1000,
        },
        {
          filename: 'Book 3.m4b',
          sourceRelativePath: 'Series Pack/Book 3.m4b',
          targetFilename: 'Book 3.m4b',
          title: 'Book 3',
          discNumber: null,
          trackNumber: 3,
          durationSec: 33_000,
          sizeBytes: 1000,
        },
      ],
      folderAnomaly: {
        kind: 'multiple_books',
        trackCount: 3,
        message: 'Looks like 3 separate books in one folder — split before importing.',
      },
    });
    const splitCalls: string[] = [];
    let toggleCalls = 0;

    const { getByText, getByRole } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {
            toggleCalls += 1;
          }}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
          onSplitItem={(it) => {
            splitCalls.push(it.id);
          }}
        />
      </MemoryRouter>
    );

    expect(
      getByText('Looks like 3 separate books in one folder — split before importing.')
    ).toBeTruthy();

    const splitBtn = getByRole('button', { name: 'Split into 3 books' });
    fireEvent.click(splitBtn);

    expect(splitCalls).toEqual([item.id]);
    expect(toggleCalls).toBe(0);
  });

  it('renders manual Split button for multi-track folder items without folderAnomaly', () => {
    const item = makeStagedItem({
      sourceKind: 'folder',
      trackCount: 2,
      folderAnomaly: null,
      tracks: [
        {
          filename: 'Story 1.mp3',
          sourceRelativePath: 'Short Stories/Story 1.mp3',
          targetFilename: 'Story 1.mp3',
          title: 'Story 1',
          discNumber: null,
          trackNumber: null,
          durationSec: 900,
          sizeBytes: 1000,
        },
        {
          filename: 'Story 2.mp3',
          sourceRelativePath: 'Short Stories/Story 2.mp3',
          targetFilename: 'Story 2.mp3',
          title: 'Story 2',
          discNumber: null,
          trackNumber: null,
          durationSec: 1200,
          sizeBytes: 1000,
        },
      ],
    });
    const splitCalls: string[] = [];

    const { getByRole } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
          onSplitItem={(it) => {
            splitCalls.push(it.id);
          }}
        />
      </MemoryRouter>
    );

    const splitBtn = getByRole('button', { name: 'Split into 2 books' });
    fireEvent.click(splitBtn);
    expect(splitCalls).toEqual([item.id]);
  });
});

describe('InboxStagedItemCard destination conflict links', () => {
  it('renders a clickable library book link when conflictTarget is an existing or missing library book', () => {
    const item = makeStagedItem({
      status: 'conflict',
      conflictReason: 'Destination conflicts with existing book "The Android\'s Dream"',
      conflictTarget: {
        kind: 'book',
        bookId: 'book-android-1',
        peerItemId: null,
        libraryId: 'lib-1',
        libraryName: 'Sci-Fi',
        title: "The Android's Dream",
        missing: false,
      },
    });

    const { getByRole, container } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const link = getByRole('link', { name: "The Android's Dream" });
    expect(link.getAttribute('href')).toBe('/books/book-android-1');
    expect(container.textContent).toContain(
      "Destination conflicts with existing book The Android's Dream in Sci-Fi"
    );
  });

  it('renders a clickable jump button for intra-batch inbox conflicts', () => {
    const item = makeStagedItem({
      status: 'conflict',
      conflictReason: 'Destination conflicts with "Other Edition" in this batch',
      conflictTarget: {
        kind: 'inbox_item',
        bookId: null,
        peerItemId: 'peer-item-2',
        libraryId: null,
        libraryName: null,
        title: 'Other Edition',
      },
    });
    const jumpedTo: string[] = [];

    const { getByRole, container } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onJumpToItem={(id) => jumpedTo.push(id)}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const jumpBtn = getByRole('button', { name: 'Other Edition' });
    fireEvent.click(jumpBtn);
    expect(jumpedTo).toEqual(['peer-item-2']);
    expect(container.textContent).toContain(
      'Destination conflicts with Other Edition in this batch'
    );
  });

  it('falls back to plain conflictReason when conflictTarget is null or absent', () => {
    const item = makeStagedItem({
      status: 'conflict',
      conflictReason: 'Destination folder already exists on disk: John Scalzi/Old Mans War',
      conflictTarget: null,
    });

    const { container, queryByRole } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    expect(container.textContent).toContain(
      'Destination folder already exists on disk: John Scalzi/Old Mans War'
    );
    expect(queryByRole('link')).toBeNull();
  });

  it('renders relation, conflicting folder path, and guidance for nested existing-book conflicts', () => {
    const item = makeStagedItem({
      status: 'conflict',
      conflictReason:
        "Destination is inside existing book \"The Android's Dream\"'s folder (John Scalzi/The Android's Dream)",
      conflictTarget: {
        kind: 'book',
        bookId: 'book-android-dream',
        peerItemId: null,
        libraryId: 'lib-scifi',
        libraryName: 'scifi',
        title: "The Android's Dream",
        missing: false,
        relation: 'ancestor',
        relativePath: "John Scalzi/The Android's Dream",
      },
    });

    const { container, getByRole } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const link = getByRole('link', { name: "The Android's Dream" });
    expect(link.getAttribute('href')).toBe('/books/book-android-dream');
    expect(container.textContent).toContain(
      "Destination is nested inside existing book The Android's Dream in scifi"
    );
    expect(container.textContent).toContain("Conflicting folder: John Scalzi/The Android's Dream");
    expect(container.textContent).toContain(
      'Organize or move "The Android\'s Dream" into its own subfolder first'
    );
  });

  it('renders potential-conflict warnings in a dedicated amber banner separate from standard warning pills', () => {
    const item = makeStagedItem({
      status: 'ready',
      warnings: [
        "Potential conflict: destination is nested inside \"The Android's Dream\"'s destination (John Scalzi/The Android's Dream) in this inbox — selecting both will cause a conflict",
        'Destination path is 270 characters',
      ],
    });

    const { container } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    expect(container.textContent).toContain('Potential conflict: destination is nested inside');
    expect(container.textContent).toContain('Destination path is 270 characters');
  });

  it('links potential-conflict peer titles to jump to the conflicting inbox item', () => {
    const onJumpToItem = mock((_itemId: string) => {});
    const item = makeStagedItem({
      status: 'ready',
      potentialConflictTargets: [
        {
          kind: 'inbox_item',
          bookId: null,
          peerItemId: 'peer-alien-encounters',
          libraryId: null,
          libraryName: null,
          title: 'Alien Animal Encounters',
          relation: 'same',
          relativePath: 'John Scalzi/John Scalzi-Short Stories/Alien Animal Encounters',
        },
      ],
      warnings: [
        'Potential conflict: destination matches "Alien Animal Encounters"\'s destination (John Scalzi/John Scalzi-Short Stories/Alien Animal Encounters) in this inbox — selecting both will cause a conflict',
      ],
    });

    const { container, getByRole } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onJumpToItem={onJumpToItem}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const peerButton = getByRole('button', { name: 'Alien Animal Encounters' });
    fireEvent.click(peerButton);
    expect(onJumpToItem).toHaveBeenCalledWith('peer-alien-encounters');
    expect(container.textContent).toContain(
      "Potential conflict: destination matches Alien Animal Encounters's destination (John Scalzi/John Scalzi-Short Stories/Alien Animal Encounters) in this inbox — selecting both will cause a conflict"
    );
  });

  it('renders matched provider pills as clickable external links without toggling selection', () => {
    const onUpdateItemAndPreview = mock(() => {});
    const hardcoverItem = makeStagedItem({
      title: 'Accidental Champion 7',
      matchStatus: 'matched',
      matchedSource: 'hardcover',
      matchedSourceUrl: 'https://hardcover.app/books/accidental-champion-7',
      matchConfidence: 100,
    });

    const { getByRole, unmount } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={hardcoverItem}
          allItems={[hardcoverItem]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={onUpdateItemAndPreview}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const hcLink = getByRole('link', { name: 'Open on Hardcover for Accidental Champion 7' });
    expect(hcLink.getAttribute('href')).toBe('https://hardcover.app/books/accidental-champion-7');
    expect(hcLink.getAttribute('target')).toBe('_blank');
    expect(hcLink.textContent).toContain('Hardcover • 100%');
    fireEvent.click(hcLink);
    expect(onUpdateItemAndPreview).not.toHaveBeenCalled();
    unmount();

    const manualNoUrlItem = makeStagedItem({
      title: 'Local Only Book',
      matchStatus: 'manual',
      matchedSource: 'manual',
      matchedSourceUrl: null,
      asin: null,
    });

    const { queryByRole, getByText } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={manualNoUrlItem}
          allItems={[manualNoUrlItem]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    expect(queryByRole('link', { name: /Open on/i })).toBeNull();
    expect(getByText(/^Manual$/)).toBeTruthy();
  });

  it('renders Read button for ebook-only and hybrid items and hides it for audio-only items', () => {
    const onOpenEbookPreview = mock(() => {});

    const ebookOnlyItem = makeStagedItem({
      id: 'ebook-only-1',
      title: 'Accidental Champion 7',
      mediaKind: 'ebook',
      sourceKind: 'file',
      sourceRelativePath: 'Accidental Champion 7.epub',
      tracks: [],
      trackCount: 0,
      ebook: {
        filename: 'Accidental Champion 7.epub',
        sourceRelativePath: 'Accidental Champion 7.epub',
        targetFilename: 'Accidental Champion 7.epub',
        sizeBytes: 2_600_000,
      },
    });

    const { getByRole, queryByRole, unmount } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={ebookOnlyItem}
          allItems={[ebookOnlyItem]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenEbookPreview={onOpenEbookPreview}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const readBtn = getByRole('button', { name: /Read preview of Accidental Champion 7/i });
    expect(readBtn).toBeTruthy();
    expect(queryByRole('button', { name: /Play preview of/i })).toBeNull();
    fireEvent.click(readBtn);
    expect(onOpenEbookPreview).toHaveBeenCalledTimes(1);
    expect(onOpenEbookPreview).toHaveBeenCalledWith(ebookOnlyItem);
    unmount();

    const audioOnlyItem = makeStagedItem({
      id: 'audio-only-1',
      title: 'Fall of the Core',
      mediaKind: 'audiobook',
      ebook: null,
    });

    const audioCard = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={audioOnlyItem}
          allItems={[audioOnlyItem]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenEbookPreview={onOpenEbookPreview}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    expect(audioCard.queryByRole('button', { name: /Read preview of/i })).toBeNull();
    expect(
      audioCard.getByRole('button', { name: /Play preview of Fall of the Core/i })
    ).toBeTruthy();
  });

  it('shows top-right media type icons instead of EPUB text pills for ebook, audiobook, and bundled items', () => {
    const renderCard = (item: InboxStagedItem) =>
      render(
        <MemoryRouter>
          <InboxStagedItemCard
            item={item}
            allItems={[item]}
            libraries={LIBRARIES}
            libraryById={LIBRARY_BY_ID}
            inboxPath="/inbox"
            defaultAudibleRegion="us"
            linksRegionOverride={null}
            customSearchLinks={[]}
            tracksExpanded={false}
            previewItemId={null}
            previewPlaying={false}
            previewLoading={false}
            previewTimeSec={0}
            previewError={null}
            disableDelete={false}
            onUpdateItemAndPreview={() => {}}
            onUpdateItemsAndPreview={() => {}}
            onToggleTracksExpanded={() => {}}
            onToggleItemPreview={() => {}}
            onOpenAudibleSearchModal={() => {}}
            onOpenDeleteModal={() => {}}
            onOpenCoverLightbox={() => {}}
            onLinksRegionChange={() => {}}
            onCustomSearchLinksChange={() => {}}
          />
        </MemoryRouter>
      );

    // Ebook-only card
    const ebookView = renderCard(
      makeStagedItem({
        id: 'media-ebook',
        mediaKind: 'ebook',
        trackCount: 0,
        durationSec: 0,
        tracks: [],
        ebook: {
          filename: 'Accidental Champion 7.epub',
          sourceRelativePath: 'Accidental Champion 7.epub',
          targetFilename: 'Accidental Champion 7.epub',
          sizeBytes: 2_600_000,
        },
      })
    );
    expect(ebookView.getByLabelText('Ebook (EPUB)')).toBeTruthy();
    expect(ebookView.queryByLabelText('Audiobook')).toBeNull();
    expect(ebookView.queryByText('EPUB')).toBeNull();
    ebookView.unmount();

    // Audiobook-only card
    const audioView = renderCard(
      makeStagedItem({
        id: 'media-audio',
        mediaKind: 'audiobook',
        ebook: null,
      })
    );
    expect(audioView.getByLabelText('Audiobook')).toBeTruthy();
    expect(audioView.queryByLabelText('Ebook (EPUB)')).toBeNull();
    expect(audioView.queryByLabelText('Includes companion EPUB')).toBeNull();
    audioView.unmount();

    // Audiobook + companion EPUB card
    const bundledView = renderCard(
      makeStagedItem({
        id: 'media-bundled',
        mediaKind: 'audiobook',
        ebook: {
          filename: 'Dragonsteel Prime.epub',
          sourceRelativePath: 'Dragonsteel Prime.epub',
          targetFilename: 'Dragonsteel Prime.epub',
          sizeBytes: 1_500_000,
        },
      })
    );
    expect(bundledView.getByLabelText('Audiobook')).toBeTruthy();
    expect(bundledView.getByLabelText('Includes companion EPUB')).toBeTruthy();
    expect(bundledView.queryByText('+ EPUB')).toBeNull();
  });

  it('links the series text to the library series page when existingSeriesId is present without toggling card selection', () => {
    const SERIES_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    let currentItem = makeStagedItem({
      id: 'series-link-item',
      series: 'Dragonsteel',
      seriesIndex: '2',
      selected: true,
      existingSeriesId: SERIES_ID,
      existingSeriesLibraryId: 'lib-1',
    });
    const selectionHistory: boolean[] = [];

    const linkedView = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={currentItem}
          allItems={[currentItem]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={(_id, updater) => {
            currentItem = updater(currentItem);
            selectionHistory.push(currentItem.selected);
          }}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    const seriesLink = linkedView.getByRole('link', { name: 'Dragonsteel #2' });
    expect(seriesLink.getAttribute('href')).toBe(`/library/lib-1/series/${SERIES_ID}`);
    fireEvent.click(seriesLink);
    expect(selectionHistory).toEqual([]);
    linkedView.unmount();

    const unlinkedItem = makeStagedItem({
      id: 'series-plain-item',
      series: 'Unowned Series',
      seriesIndex: '1',
      existingSeriesId: null,
      existingSeriesLibraryId: null,
    });
    const unlinkedView = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={unlinkedItem}
          allItems={[unlinkedItem]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    expect(unlinkedView.queryByRole('link', { name: 'Unowned Series #1' })).toBeNull();
    expect(unlinkedView.getByText('Unowned Series #1')).toBeTruthy();
  });
});

describe('InboxStagedItemCard attach_ebook banner and library switching', () => {
  const twoLibraries: LibrarySummary[] = [
    makeLibrarySummary('lib-scifi', 'Sci-Fi', 'folder-scifi', '/audiobooks/scifi', 0),
    makeLibrarySummary('lib-ebooks', 'Ebooks', 'folder-ebooks', '/ebooks', 1),
  ];
  const twoLibraryById = new Map(twoLibraries.map((lib) => [lib.id, lib]));

  it('shows Add EPUB to existing book without Create as new instead and detaches when switching to another library', () => {
    const item = makeStagedItem({
      id: 'ebook-attach-1',
      mediaKind: 'ebook',
      tracks: [],
      trackCount: 0,
      targetLibraryId: 'lib-scifi',
      targetFolderId: 'folder-scifi',
      ebook: {
        sourceRelativePath: 'Green World.epub',
        filename: 'Green World.epub',
        targetFilename: 'Green World.epub',
        sizeBytes: 453_000,
      },
      importAction: 'attach_ebook',
      forceCreateNew: false,
      targetBookId: 'book-green-world',
      targetBookSummary: {
        id: 'book-green-world',
        libraryId: 'lib-scifi',
        libraryName: 'Sci-Fi',
        title: 'Green World',
        author: 'B. V. Larson',
        relativePath: 'B. V. Larson/Undying Mercenaries/Undying Mercenaries 15 - Green World',
        hasAudio: true,
        hasEbook: false,
      },
    });

    let updated: InboxStagedItem | null = null;
    const { getByLabelText, getByRole, getByText, queryByRole } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={twoLibraries}
          libraryById={twoLibraryById}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={(_id, updater) => {
            updated = updater(item);
          }}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    expect(getByText(/Add EPUB to existing book:/)).toBeTruthy();
    expect(queryByRole('button', { name: 'Create as new instead' })).toBeNull();

    // Switching library to Ebooks (lib-ebooks) detaches into a standalone create in lib-ebooks
    fireEvent.click(getByLabelText('Target Library'));
    fireEvent.click(getByRole('option', { name: 'Ebooks' }));
    expect(updated).not.toBeNull();
    expect(updated!.targetLibraryId).toBe('lib-ebooks');
    expect(updated!.importAction).toBe('create');
    expect(updated!.forceCreateNew).toBe(true);
    expect(updated!.targetBookId).toBeNull();
  });

  it('shows Add audiobook to existing book when merging audio into an existing ebook', () => {
    const item = makeStagedItem({
      id: 'audio-merge-1',
      mediaKind: 'audiobook',
      targetLibraryId: 'lib-scifi',
      targetFolderId: 'folder-scifi',
      importAction: 'merge_audio',
      forceCreateNew: false,
      targetBookId: 'book-green-world',
      targetBookSummary: {
        id: 'book-green-world',
        libraryId: 'lib-scifi',
        libraryName: 'Sci-Fi',
        title: 'Green World',
        author: 'B. V. Larson',
        relativePath: 'B. V. Larson/Undying Mercenaries/Green World.epub',
        hasAudio: false,
        hasEbook: true,
      },
    });

    const { getByText } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={twoLibraries}
          libraryById={twoLibraryById}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={() => {}}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    expect(getByText(/Add audiobook to existing book:/)).toBeTruthy();
  });

  it('reattaches automatically when switching library back to the matched duplicate library', () => {
    const item = makeStagedItem({
      id: 'ebook-reattach-lib-1',
      mediaKind: 'ebook',
      tracks: [],
      trackCount: 0,
      targetLibraryId: 'lib-ebooks',
      targetFolderId: 'folder-ebooks',
      ebook: {
        sourceRelativePath: 'Green World.epub',
        filename: 'Green World.epub',
        targetFilename: 'Green World.epub',
        sizeBytes: 453_000,
      },
      importAction: 'create',
      forceCreateNew: true,
      targetBookId: null,
      targetBookSummary: null,
      duplicate: {
        bookId: 'book-green-world',
        libraryId: 'lib-scifi',
        libraryName: 'Sci-Fi',
        title: 'Green World',
        author: 'B. V. Larson',
        reason: 'Matching title & author already exist in library',
      },
    });

    let updated: InboxStagedItem | null = null;
    const { getByLabelText, getByRole } = render(
      <MemoryRouter>
        <InboxStagedItemCard
          item={item}
          allItems={[item]}
          libraries={twoLibraries}
          libraryById={twoLibraryById}
          inboxPath="/inbox"
          defaultAudibleRegion="us"
          linksRegionOverride={null}
          customSearchLinks={[]}
          tracksExpanded={false}
          previewItemId={null}
          previewPlaying={false}
          previewLoading={false}
          previewTimeSec={0}
          previewError={null}
          disableDelete={false}
          onUpdateItemAndPreview={(_id, updater) => {
            updated = updater(item);
          }}
          onUpdateItemsAndPreview={() => {}}
          onToggleTracksExpanded={() => {}}
          onToggleItemPreview={() => {}}
          onOpenAudibleSearchModal={() => {}}
          onOpenDeleteModal={() => {}}
          onOpenCoverLightbox={() => {}}
          onLinksRegionChange={() => {}}
          onCustomSearchLinksChange={() => {}}
        />
      </MemoryRouter>
    );

    fireEvent.click(getByLabelText('Target Library'));
    fireEvent.click(getByRole('option', { name: 'Sci-Fi' }));
    expect(updated).not.toBeNull();
    expect(updated!.targetLibraryId).toBe('lib-scifi');
    expect(updated!.forceCreateNew).toBe(false);
    expect(updated!.importAction).toBeUndefined();
    expect(updated!.targetBookId).toBe('book-green-world');
  });
});
