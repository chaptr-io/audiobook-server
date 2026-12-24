import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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

const LIBRARIES: LibrarySummary[] = [
  {
    id: 'lib-fantasy',
    name: 'Fantasy',
    mediaType: 'audiobook',
    folders: [{ id: 'folder-1', fullPath: '/audiobooks/fantasy' }],
  } as LibrarySummary,
  {
    id: 'lib-scifi',
    name: 'Sci-Fi',
    mediaType: 'audiobook',
    folders: [{ id: 'folder-2', fullPath: '/audiobooks/scifi' }],
  } as LibrarySummary,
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
});
