import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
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

const LIBRARIES: LibrarySummary[] = [
  {
    id: 'lib-fantasy',
    name: 'fantasy',
    mediaType: 'audiobook',
    folders: [{ id: 'folder-1', fullPath: '/audiobooks/fantasy' }],
  } as LibrarySummary,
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
      {
        id: 'lib-fantasy',
        name: 'fantasy',
        mediaType: 'audiobook',
        folders: [{ id: 'folder-1', fullPath: '/audiobooks/fantasy' }],
      } as LibrarySummary,
      {
        id: 'lib-scifi',
        name: 'scifi',
        mediaType: 'audiobook',
        folders: [{ id: 'folder-2', fullPath: '/audiobooks/scifi' }],
      } as LibrarySummary,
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
    const overrideTrigger = getByLabelText('Library override for Dragonsteel Prime');
    fireEvent.click(overrideTrigger);
    fireEvent.click(getByRole('option', { name: 'scifi' }));
    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(currentItems[0]).toMatchObject({
      targetLibraryId: 'lib-scifi',
      targetFolderId: 'folder-2',
    });
  });
});
