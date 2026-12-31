import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InboxFolderGroup } from '../src/components/inbox/InboxFolderGroup';
import { InboxNarratorGroup } from '../src/components/inbox/InboxNarratorGroup';
import { InboxSeriesGroup } from '../src/components/inbox/InboxSeriesGroup';
import type { InboxStagedItem, LibrarySummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
  localStorage.clear();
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
  displayOrder: number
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
  makeLibrarySummary('lib-fantasy', 'Fantasy', 'folder-1', '/audiobooks/fantasy', 0),
  makeLibrarySummary('lib-scifi', 'Sci-Fi', 'folder-2', '/audiobooks/scifi', 1),
];

const LIBRARY_BY_ID = new Map(LIBRARIES.map((lib) => [lib.id, lib]));

function makeItem(overrides: Partial<InboxStagedItem> = {}): InboxStagedItem {
  return {
    id: 'item-1',
    selected: true,
    status: 'ready',
    conflictReason: null,
    duplicate: null,
    warnings: [],
    sourceKind: 'file',
    sourceRelativePath: 'Book One.m4b',
    title: 'Book One',
    authors: ['Brandon Sanderson'],
    narrators: ['Michael Kramer'],
    series: 'Mistborn',
    seriesIndex: '1',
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
    matchStatus: 'matched',
    matchConfidence: 96,
    matchedSource: 'audible:us',
    targetLibraryId: 'lib-fantasy',
    targetFolderId: 'folder-1',
    targetRelativePath: 'Brandon Sanderson/Mistborn/01 - Book One',
    suggestionMatchType: 'series',
    suggestionReason: 'Matched series',
    trackCount: 1,
    durationSec: 3600,
    sizeBytes: 1024 * 1024,
    tracks: [
      {
        filename: 'Book One.m4b',
        sourceRelativePath: 'Book One.m4b',
        targetFilename: 'Book One.m4b',
        title: 'Book One',
        discNumber: null,
        trackNumber: 1,
        durationSec: 3600,
        sizeBytes: 1024 * 1024,
      },
    ],
    ...overrides,
  } as InboxStagedItem;
}

describe('InboxSeriesGroup', () => {
  it('applies series-level library changes across all pages and displays mixed state when books diverge', () => {
    const pageBook = makeItem({
      id: 'b1',
      title: 'Alcatraz 1',
      series: 'Alcatraz',
      seriesIndex: '1',
      targetLibraryId: 'lib-fantasy',
      targetFolderId: 'folder-1',
    });
    const otherPageBook = makeItem({
      id: 'b2',
      title: 'Alcatraz 2',
      series: 'Alcatraz',
      seriesIndex: '2',
      targetLibraryId: 'lib-scifi',
      targetFolderId: 'folder-2',
    });
    let allItems = [pageBook, otherPageBook];

    const { getByLabelText, getByRole, getByText } = render(
      <MemoryRouter>
        <InboxSeriesGroup
          seriesName="Alcatraz"
          items={[pageBook]}
          allItems={allItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={(updater) => {
            allItems = updater(allItems);
          }}
        >
          <div>Child card</div>
        </InboxSeriesGroup>
      </MemoryRouter>
    );

    // Mixed libraries across pages shows placeholder
    expect(getByText('Mixed libraries')).toBeTruthy();

    // Selecting Sci-Fi unifies both books across pages
    fireEvent.click(getByLabelText('Target library for series Alcatraz'));
    fireEvent.click(getByRole('option', { name: 'Sci-Fi' }));

    expect(allItems.map((it) => [it.id, it.targetLibraryId, it.targetFolderId])).toEqual([
      ['b1', 'lib-scifi', 'folder-2'],
      ['b2', 'lib-scifi', 'folder-2'],
    ]);
  });

  it('toggles selection of all books in the series with tri-state checkbox', () => {
    let allItems = [
      makeItem({ id: 'b1', title: 'Mistborn 1', series: 'Mistborn', selected: true }),
      makeItem({ id: 'b2', title: 'Mistborn 2', series: 'Mistborn', selected: false }),
      makeItem({ id: 'b3', title: 'Elantris', series: null, selected: true }),
    ];

    const renderGroup = () => (
      <MemoryRouter>
        <InboxSeriesGroup
          seriesName="Mistborn"
          items={allItems.filter((it) => it.series === 'Mistborn')}
          allItems={allItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={(updater) => {
            allItems = updater(allItems);
          }}
        >
          <div>Child cards</div>
        </InboxSeriesGroup>
      </MemoryRouter>
    );

    const { getByLabelText, rerender } = render(renderGroup());

    const checkbox = getByLabelText('Select all books in series Mistborn') as HTMLInputElement;
    expect(checkbox.indeterminate).toBe(true);
    expect(checkbox.checked).toBe(false);

    // Indeterminate -> selects all books in Mistborn (leaves standalone untouched)
    fireEvent.click(checkbox);
    expect(allItems.map((it) => [it.id, it.selected])).toEqual([
      ['b1', true],
      ['b2', true],
      ['b3', true],
    ]);

    rerender(renderGroup());
    expect(checkbox.indeterminate).toBe(false);
    expect(checkbox.checked).toBe(true);

    // Checked -> deselects all books in Mistborn (leaves standalone untouched)
    fireEvent.click(checkbox);
    expect(allItems.map((it) => [it.id, it.selected])).toEqual([
      ['b1', false],
      ['b2', false],
      ['b3', true],
    ]);
  });

  it('toggles series selection when clicking the series header area, but ignores interactive controls', () => {
    let allItems = [
      makeItem({ id: 'b1', title: 'Mistborn 1', series: 'Mistborn', selected: true }),
      makeItem({ id: 'b2', title: 'Mistborn 2', series: 'Mistborn', selected: true }),
    ];

    const renderGroup = () => (
      <MemoryRouter>
        <InboxSeriesGroup
          seriesName="Mistborn"
          items={allItems}
          allItems={allItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={(updater) => {
            allItems = updater(allItems);
          }}
        >
          <div>Child cards</div>
        </InboxSeriesGroup>
      </MemoryRouter>
    );

    const { getByLabelText, getByText, rerender } = render(renderGroup());

    // Clicking the series title toggles selection off
    fireEvent.click(getByText('Mistborn'));
    expect(allItems.map((it) => [it.id, it.selected])).toEqual([
      ['b1', false],
      ['b2', false],
    ]);

    rerender(renderGroup());

    // Clicking the book count badge toggles selection back on
    fireEvent.click(getByText('2 books'));
    expect(allItems.map((it) => [it.id, it.selected])).toEqual([
      ['b1', true],
      ['b2', true],
    ]);

    rerender(renderGroup());

    // Clicking interactive controls (edit button, library select) does NOT toggle selection
    fireEvent.click(getByLabelText('Edit series'));
    expect(allItems.map((it) => [it.id, it.selected])).toEqual([
      ['b1', true],
      ['b2', true],
    ]);

    fireEvent.click(getByLabelText('Target library for series Mistborn'));
    expect(allItems.map((it) => [it.id, it.selected])).toEqual([
      ['b1', true],
      ['b2', true],
    ]);

    // Clicking the series checkbox itself toggles selection once (does not double-toggle via header onClick)
    fireEvent.click(getByLabelText('Select all books in series Mistborn'));
    expect(allItems.map((it) => [it.id, it.selected])).toEqual([
      ['b1', false],
      ['b2', false],
    ]);
  });

  it('scopes library changes to the matching primary narrator when matchPrimaryNarrator is true', () => {
    const gaBook = makeItem({
      id: 'ga-1',
      title: 'Mistborn 1 (GraphicAudio)',
      series: 'Mistborn',
      narrators: ['GraphicAudio'],
      targetLibraryId: 'lib-fantasy',
      targetFolderId: 'folder-1',
    });
    const mkBook = makeItem({
      id: 'mk-1',
      title: 'Mistborn 1',
      series: 'Mistborn',
      narrators: ['Michael Kramer'],
      targetLibraryId: 'lib-fantasy',
      targetFolderId: 'folder-1',
    });
    let allItems = [gaBook, mkBook];

    const { getByLabelText, getByRole } = render(
      <MemoryRouter>
        <InboxSeriesGroup
          seriesName="Mistborn"
          matchPrimaryNarrator
          items={[gaBook]}
          allItems={allItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={(updater) => {
            allItems = updater(allItems);
          }}
        >
          <div>Child card</div>
        </InboxSeriesGroup>
      </MemoryRouter>
    );

    fireEvent.click(getByLabelText('Target library for series Mistborn'));
    fireEvent.click(getByRole('option', { name: 'Sci-Fi' }));

    expect(allItems.map((it) => [it.id, it.targetLibraryId, it.targetFolderId])).toEqual([
      ['ga-1', 'lib-scifi', 'folder-2'],
      ['mk-1', 'lib-fantasy', 'folder-1'],
    ]);
  });

  it('links the series heading to the library series page when existingSeriesId is present without toggling selection', () => {
    const SERIES_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const linkedBook = makeItem({
      id: 'b-linked',
      title: 'Mistborn 1',
      series: 'Mistborn',
      selected: true,
      existingSeriesId: SERIES_ID,
      existingSeriesLibraryId: 'lib-fantasy',
    });
    let allItems = [linkedBook];

    const linkedView = render(
      <MemoryRouter>
        <InboxSeriesGroup
          seriesName="Mistborn"
          items={[linkedBook]}
          allItems={allItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={(updater) => {
            allItems = updater(allItems);
          }}
        >
          <div>Child card</div>
        </InboxSeriesGroup>
      </MemoryRouter>
    );

    const seriesLink = linkedView.getByRole('link', { name: 'Mistborn' });
    expect(seriesLink.getAttribute('href')).toBe(`/library/lib-fantasy/series/${SERIES_ID}`);

    fireEvent.click(seriesLink);
    expect(allItems[0]?.selected).toBe(true);
    linkedView.unmount();

    const unlinkedBook = makeItem({
      id: 'b-unlinked',
      title: 'New Series 1',
      series: 'New Series',
      existingSeriesId: null,
      existingSeriesLibraryId: null,
    });
    const unlinkedView = render(
      <MemoryRouter>
        <InboxSeriesGroup
          seriesName="New Series"
          items={[unlinkedBook]}
          allItems={[unlinkedBook]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={() => {}}
        >
          <div>Child card</div>
        </InboxSeriesGroup>
      </MemoryRouter>
    );

    expect(unlinkedView.queryByRole('link', { name: 'New Series' })).toBeNull();
    expect(unlinkedView.getByText('New Series')).toBeTruthy();
  });
});

describe('InboxNarratorGroup', () => {
  it('applies narrator-level library changes only to standalone books with that narrator across pages', () => {
    const standaloneA = makeItem({
      id: 'n1',
      title: 'Project Hail Mary',
      series: null,
      narrators: ['Ray Porter'],
      targetLibraryId: 'lib-fantasy',
      targetFolderId: 'folder-1',
    });
    const standaloneB = makeItem({
      id: 'n2',
      title: 'The Martian',
      series: null,
      narrators: ['ray porter'],
      targetLibraryId: 'lib-scifi',
      targetFolderId: 'folder-2',
    });
    const seriesSameNarrator = makeItem({
      id: 's1',
      title: 'Bobiverse 1',
      series: 'Bobiverse',
      narrators: ['Ray Porter'],
      targetLibraryId: 'lib-fantasy',
      targetFolderId: 'folder-1',
    });
    let allItems = [standaloneA, standaloneB, seriesSameNarrator];

    const { getByLabelText, getByRole, getByText } = render(
      <MemoryRouter>
        <InboxNarratorGroup
          narratorName="Ray Porter"
          items={[standaloneA]}
          allItems={allItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={(updater) => {
            allItems = updater(allItems);
          }}
        >
          <div>Child card</div>
        </InboxNarratorGroup>
      </MemoryRouter>
    );

    expect(getByText('Mixed libraries')).toBeTruthy();

    fireEvent.click(getByLabelText('Target library for narrator Ray Porter'));
    fireEvent.click(getByRole('option', { name: 'Sci-Fi' }));

    expect(allItems.map((it) => [it.id, it.targetLibraryId, it.targetFolderId])).toEqual([
      ['n1', 'lib-scifi', 'folder-2'],
      ['n2', 'lib-scifi', 'folder-2'],
      ['s1', 'lib-fantasy', 'folder-1'],
    ]);
  });

  it('toggles selection and supports inline primary narrator rename for standalone books', () => {
    let allItems = [
      makeItem({
        id: 'n1',
        title: 'Standalone 1',
        series: null,
        narrators: ['Ray Porter', 'Guest Reader'],
        selected: true,
      }),
      makeItem({
        id: 'n2',
        title: 'Standalone 2',
        series: null,
        narrators: ['Ray Porter'],
        selected: false,
      }),
    ];

    const { getByLabelText, getByRole, getByText } = render(
      <MemoryRouter>
        <InboxNarratorGroup
          narratorName="Ray Porter"
          items={allItems}
          allItems={allItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={(updater) => {
            allItems = updater(allItems);
          }}
        >
          <div>Child cards</div>
        </InboxNarratorGroup>
      </MemoryRouter>
    );

    const checkbox = getByLabelText(
      'Select all standalone books narrated by Ray Porter'
    ) as HTMLInputElement;
    expect(checkbox.indeterminate).toBe(true);

    fireEvent.click(checkbox);
    expect(allItems.map((it) => [it.id, it.selected])).toEqual([
      ['n1', true],
      ['n2', true],
    ]);

    fireEvent.click(getByLabelText('Edit narrator'));
    const input = getByLabelText(/Primary narrator/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Raymond Porter' } });
    fireEvent.click(getByRole('button', { name: 'Apply' }));

    expect(getByText('Ray Porter')).toBeTruthy();
    expect(allItems.map((it) => [it.id, it.narrators])).toEqual([
      ['n1', ['Raymond Porter', 'Guest Reader']],
      ['n2', ['Raymond Porter']],
    ]);
  });
});

describe('InboxFolderGroup', () => {
  it('applies folder-level library changes across all pages and toggles selection via header', () => {
    const pageBook = makeItem({
      id: 'f1',
      sourceRelativePath: 'Sci-Fi/Expanse/01 - Leviathan Wakes.m4b',
      sourceKind: 'file',
      targetLibraryId: 'lib-fantasy',
      targetFolderId: 'folder-1',
      selected: true,
    });
    const otherPageBook = makeItem({
      id: 'f2',
      sourceRelativePath: 'Sci-Fi/Expanse/02 - Caliban War.m4b',
      sourceKind: 'file',
      targetLibraryId: 'lib-scifi',
      targetFolderId: 'folder-2',
      selected: true,
    });
    const otherFolderBook = makeItem({
      id: 'other',
      sourceRelativePath: 'Fantasy/Mistborn/01.m4b',
      targetLibraryId: 'lib-fantasy',
      targetFolderId: 'folder-1',
      selected: true,
    });
    let allItems = [pageBook, otherPageBook, otherFolderBook];

    const { getByLabelText, getByRole, getByText } = render(
      <MemoryRouter>
        <InboxFolderGroup
          folderPath="Sci-Fi/Expanse"
          items={[pageBook]}
          allItems={allItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={(updater) => {
            allItems = updater(allItems);
          }}
        >
          <div>Child card</div>
        </InboxFolderGroup>
      </MemoryRouter>
    );

    expect(getByText('1 of 2 books')).toBeTruthy();
    expect(getByText('Mixed libraries')).toBeTruthy();

    // Selecting Sci-Fi updates both books in the folder across pages, leaving other folder alone
    fireEvent.click(getByLabelText('Target library for folder Sci-Fi/Expanse'));
    fireEvent.click(getByRole('option', { name: 'Sci-Fi' }));

    expect(allItems.map((it) => [it.id, it.targetLibraryId, it.targetFolderId])).toEqual([
      ['f1', 'lib-scifi', 'folder-2'],
      ['f2', 'lib-scifi', 'folder-2'],
      ['other', 'lib-fantasy', 'folder-1'],
    ]);

    // Clicking folder title toggles selection for visible folder items
    fireEvent.click(getByText('Sci-Fi/Expanse'));
    expect(allItems.map((it) => [it.id, it.selected])).toEqual([
      ['f1', false],
      ['f2', true],
      ['other', true],
    ]);
  });

  it('bulk edits Author, Series, and Narrator while preserving untouched mixed fields', () => {
    let allItems = [
      makeItem({
        id: 'f1',
        sourceRelativePath: 'Imports/Dresden/01.m4b',
        authors: ['Jim Butcher'],
        series: null,
        narrators: ['James Marsters'],
      }),
      makeItem({
        id: 'f2',
        sourceRelativePath: 'Imports/Dresden/02.m4b',
        authors: ['Unknown'],
        series: null,
        narrators: ['James Marsters'],
      }),
      makeItem({
        id: 'outside',
        sourceRelativePath: 'Imports/Other/01.m4b',
        authors: ['Other Author'],
        series: 'Other Series',
        narrators: ['Other Narrator'],
      }),
    ];

    const { getByLabelText, getByRole } = render(
      <MemoryRouter>
        <InboxFolderGroup
          folderPath="Imports/Dresden"
          items={[allItems[0]!, allItems[1]!]}
          allItems={allItems}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={(updater) => {
            allItems = updater(allItems);
          }}
        >
          <div>Child cards</div>
        </InboxFolderGroup>
      </MemoryRouter>
    );

    fireEvent.click(getByLabelText('Bulk edit folder metadata'));

    const authorsInput = getByLabelText('Author(s)') as HTMLInputElement;
    const seriesInput = getByLabelText('Series') as HTMLInputElement;
    const narratorsInput = getByLabelText('Narrator(s)') as HTMLInputElement;

    // Mixed authors starts empty with mixed placeholder; shared narrator is pre-filled
    expect(authorsInput.value).toBe('');
    expect(authorsInput.placeholder).toContain('Mixed');
    expect(narratorsInput.value).toBe('James Marsters');

    // Only edit Series — mixed Authors and shared Narrators should remain untouched
    fireEvent.change(seriesInput, { target: { value: 'The Dresden Files' } });
    fireEvent.click(getByRole('button', { name: 'Apply' }));

    expect(allItems.map((it) => [it.id, it.authors, it.series, it.narrators])).toEqual([
      ['f1', ['Jim Butcher'], 'The Dresden Files', ['James Marsters']],
      ['f2', ['Unknown'], 'The Dresden Files', ['James Marsters']],
      ['outside', ['Other Author'], 'Other Series', ['Other Narrator']],
    ]);
  });

  it('shows the library suggestion reason only when the library dropdown is opened', () => {
    const item = makeItem({
      id: 'f1',
      selected: false,
      sourceRelativePath: 'Undying Mercenaries 01 - Steel World/book.m4b',
      series: 'Undying Mercenaries',
      suggestionMatchType: 'series',
      suggestionReason: 'Matches existing series "Undying Mercenaries"',
    });
    let selectionUpdates = 0;

    const { getByLabelText, getByText, queryByText } = render(
      <MemoryRouter>
        <InboxFolderGroup
          folderPath="Undying Mercenaries 01 - Steel World"
          items={[item]}
          allItems={[item]}
          libraries={LIBRARIES}
          libraryById={LIBRARY_BY_ID}
          onUpdateItemsAndPreview={() => {
            selectionUpdates += 1;
          }}
        >
          <div>Child cards</div>
        </InboxFolderGroup>
      </MemoryRouter>
    );

    expect(queryByText('Matches existing series "Undying Mercenaries"')).toBeNull();

    fireEvent.click(
      getByLabelText(/^Target library for folder Undying Mercenaries 01 - Steel World/)
    );
    expect(getByText('Matches existing series "Undying Mercenaries"')).toBeTruthy();
    expect(selectionUpdates).toBe(0);
  });
});
