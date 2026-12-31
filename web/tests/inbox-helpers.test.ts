import { describe, expect, test } from 'bun:test';
import {
  applyAuthorsEditToItems,
  applyFolderToItems,
  applyLibraryToItems,
  applyNarratorsEditToItems,
  applyPrimaryNarratorEditToItems,
  filterInboxStagedItems,
  findSameFolderItemIds,
  findSameNarratorStandaloneItemIds,
  getDefaultInboxCardExpansion,
  getInboxItemPage,
  getInboxParentFolder,
  getInboxPreviewEbookPath,
  getInboxSelectionState,
  groupInboxItems,
  groupInboxItemsBySeries,
  paginateInboxItems,
  parseCommaSeparatedNames,
  reconcileInboxPreviewItems,
  shouldIgnoreInboxCardClick,
  sortInboxDisplayGroups,
  sortInboxStagedItems,
  summarizeInboxGroupMetadata,
  summarizeSeriesLibraryState,
} from '../src/lib/inbox-helpers';
import type { InboxStagedItem } from '../src/types/api';

function makeStagedItem(overrides: Partial<InboxStagedItem> = {}): InboxStagedItem {
  return {
    id: overrides.id ?? 'item-1',
    sourceRelativePath: 'book.m4b',
    sourceKind: 'file',
    selected: true,
    title: 'Warbreaker',
    subtitle: null,
    authors: ['Brandon Sanderson'],
    narrators: [],
    series: 'The Cosmere',
    seriesIndex: null,
    publishedYear: null,
    publishedDate: null,
    publisher: null,
    description: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 1024,
    trackCount: 1,
    hasLocalCover: false,
    coverUrl: null,
    matchStatus: 'matched',
    matchConfidence: 95,
    matchBreakdown: null,
    matchedSource: 'audible:us',
    matchedMethod: 'quick',
    matchedAt: null,
    suggestedLibraryId: 'lib-1',
    suggestedFolderId: 'folder-1',
    suggestionReason: 'Default library',
    suggestionMatchType: 'default',
    targetLibraryId: 'lib-1',
    targetFolderId: 'folder-1',
    targetRelativePath: 'Brandon Sanderson/The Cosmere/Warbreaker',
    schemaTargetRelativePath: 'Brandon Sanderson/The Cosmere/Warbreaker',
    manualTargetRelativePath: null,
    status: 'ready',
    conflictReason: null,
    warnings: [],
    duplicate: null,
    tracks: [],
    ...overrides,
  };
}

describe('inbox series helpers', () => {
  test('groupInboxItemsBySeries groups consecutive same-series items and leaves standalones ungrouped', () => {
    const items = [
      makeStagedItem({ id: '1', series: 'The Cosmere' }),
      makeStagedItem({ id: '2', series: 'the cosmere' }),
      makeStagedItem({ id: '3', series: null }),
      makeStagedItem({ id: '4', series: 'Mistborn' }),
    ];

    const groups = groupInboxItemsBySeries(items);
    expect(groups).toHaveLength(3);
    expect(groups[0]).toEqual({
      kind: 'series',
      key: 'the cosmere',
      seriesName: 'The Cosmere',
      items: [items[0]!, items[1]!],
    });
    expect(groups[1]).toEqual({
      kind: 'standalone',
      key: '3',
      item: items[2]!,
    });
    expect(groups[2]).toEqual({
      kind: 'series',
      key: 'mistborn',
      seriesName: 'Mistborn',
      items: [items[3]!],
    });
  });

  test('applyLibraryToItems and applyFolderToItems only update target item IDs', () => {
    const items = [
      makeStagedItem({ id: '1', targetLibraryId: 'lib-1', targetFolderId: 'f-1' }),
      makeStagedItem({ id: '2', targetLibraryId: 'lib-1', targetFolderId: 'f-1' }),
      makeStagedItem({ id: '3', targetLibraryId: 'lib-1', targetFolderId: 'f-1' }),
    ];

    const updatedLib = applyLibraryToItems(items, new Set(['1', '2']), 'lib-2', 'f-2');
    expect(updatedLib.map((it) => [it.targetLibraryId, it.targetFolderId])).toEqual([
      ['lib-2', 'f-2'],
      ['lib-2', 'f-2'],
      ['lib-1', 'f-1'],
    ]);

    const updatedFolder = applyFolderToItems(updatedLib, new Set(['1', '2']), 'f-2b');
    expect(updatedFolder.map((it) => it.targetFolderId)).toEqual(['f-2b', 'f-2b', 'f-1']);
  });

  test('summarizeSeriesLibraryState detects unified, mixed library, mixed folder, and shared suggestion', () => {
    const unified = [
      makeStagedItem({
        id: '1',
        targetLibraryId: 'lib-1',
        targetFolderId: 'f-1',
        suggestionMatchType: 'series',
        suggestionReason: 'Matches existing series "Mistborn"',
      }),
      makeStagedItem({
        id: '2',
        targetLibraryId: 'lib-1',
        targetFolderId: 'f-1',
        suggestionMatchType: 'series',
        suggestionReason: 'Matches existing series "Mistborn"',
      }),
    ];
    expect(summarizeSeriesLibraryState(unified)).toEqual({
      isMixedLibrary: false,
      sharedLibraryId: 'lib-1',
      isMixedFolder: false,
      sharedFolderId: 'f-1',
      sharedSuggestion: {
        matchType: 'series',
        reason: 'Matches existing series "Mistborn"',
      },
    });

    const mixedFolder = [
      unified[0]!,
      makeStagedItem({
        id: '2',
        targetLibraryId: 'lib-1',
        targetFolderId: 'f-2',
        suggestionMatchType: 'author',
        suggestionReason: 'Matches author',
      }),
    ];
    expect(summarizeSeriesLibraryState(mixedFolder)).toEqual({
      isMixedLibrary: false,
      sharedLibraryId: 'lib-1',
      isMixedFolder: true,
      sharedFolderId: null,
      sharedSuggestion: null,
    });

    const mixedLibrary = [
      unified[0]!,
      makeStagedItem({
        id: '2',
        targetLibraryId: 'lib-2',
        targetFolderId: 'f-9',
        suggestionMatchType: 'series',
        suggestionReason: 'Matches existing series "Mistborn"',
      }),
    ];
    expect(summarizeSeriesLibraryState(mixedLibrary)).toEqual({
      isMixedLibrary: true,
      sharedLibraryId: null,
      isMixedFolder: true,
      sharedFolderId: null,
      sharedSuggestion: null,
    });
  });

  test('getDefaultInboxCardExpansion never auto-expands metadata or files', () => {
    expect(getDefaultInboxCardExpansion({ matchStatus: 'unmatched', status: 'ready' })).toEqual({
      metadata: false,
      files: false,
    });
    expect(
      getDefaultInboxCardExpansion({ matchStatus: 'low_confidence', status: 'ready' })
    ).toEqual({
      metadata: false,
      files: false,
    });
    expect(getDefaultInboxCardExpansion({ matchStatus: 'matched', status: 'ready' })).toEqual({
      metadata: false,
      files: false,
    });
    expect(getDefaultInboxCardExpansion({ matchStatus: 'unmatched', status: 'conflict' })).toEqual({
      metadata: false,
      files: false,
    });
  });

  test('getInboxSelectionState returns none, some, or all', () => {
    expect(getInboxSelectionState([])).toBe('none');
    expect(getInboxSelectionState([{ selected: false }, { selected: false }])).toBe('none');
    expect(getInboxSelectionState([{ selected: true }, { selected: false }])).toBe('some');
    expect(getInboxSelectionState([{ selected: true }, { selected: true }])).toBe('all');
  });
});

describe('series-aware inbox pagination', () => {
  test('never splits a series across a page boundary', () => {
    const items = [
      makeStagedItem({ id: 's1', series: null }),
      makeStagedItem({ id: 's2', series: null }),
      makeStagedItem({ id: 's3', series: null }),
      makeStagedItem({ id: 'm1', series: 'Mistborn' }),
      makeStagedItem({ id: 'm2', series: 'Mistborn' }),
      makeStagedItem({ id: 'm3', series: 'Mistborn' }),
      makeStagedItem({ id: 's4', series: null }),
    ];

    const pages = paginateInboxItems(items, 5);
    expect(pages).toHaveLength(2);
    expect(pages[0]!.items.map((it) => it.id)).toEqual(['s1', 's2', 's3']);
    expect(pages[0]!.startIndex).toBe(1);
    expect(pages[0]!.endIndex).toBe(3);

    expect(pages[1]!.items.map((it) => it.id)).toEqual(['m1', 'm2', 'm3', 's4']);
    expect(pages[1]!.startIndex).toBe(4);
    expect(pages[1]!.endIndex).toBe(7);

    // Jump-to-item resolves shifted series items to page 2
    expect(getInboxItemPage(items, 's3', 5)).toBe(1);
    expect(getInboxItemPage(items, 'm1', 5)).toBe(2);
    expect(getInboxItemPage(items, 'm3', 5)).toBe(2);
    expect(getInboxItemPage(items, 'missing', 5)).toBeNull();
  });

  test('keeps a series larger than pageSize intact on its own page', () => {
    const items = [
      makeStagedItem({ id: 's1', series: null }),
      makeStagedItem({ id: 'w1', series: 'Wheel of Time' }),
      makeStagedItem({ id: 'w2', series: 'Wheel of Time' }),
      makeStagedItem({ id: 'w3', series: 'Wheel of Time' }),
      makeStagedItem({ id: 'w4', series: 'Wheel of Time' }),
      makeStagedItem({ id: 's2', series: null }),
    ];

    const pages = paginateInboxItems(items, 3);
    expect(pages).toHaveLength(3);
    expect(pages[0]!.items.map((it) => it.id)).toEqual(['s1']);
    expect(pages[0]!.startIndex).toBe(1);
    expect(pages[0]!.endIndex).toBe(1);

    expect(pages[1]!.items.map((it) => it.id)).toEqual(['w1', 'w2', 'w3', 'w4']);
    expect(pages[1]!.startIndex).toBe(2);
    expect(pages[1]!.endIndex).toBe(5);

    expect(pages[2]!.items.map((it) => it.id)).toEqual(['s2']);
    expect(pages[2]!.startIndex).toBe(6);
    expect(pages[2]!.endIndex).toBe(6);

    expect(getInboxItemPage(items, 'w4', 3)).toBe(2);
    expect(getInboxItemPage(items, 's2', 3)).toBe(3);
  });

  test('paginates standalone items identically to fixed-size pages', () => {
    const items = Array.from({ length: 7 }, (_, i) =>
      makeStagedItem({ id: `book-${i + 1}`, series: null })
    );

    const pages = paginateInboxItems(items, 3);
    expect(pages.map((p) => [p.startIndex, p.endIndex, p.items.length])).toEqual([
      [1, 3, 3],
      [4, 6, 3],
      [7, 7, 1],
    ]);
  });

  test('never splits a narrator group across a page boundary in series_narrator mode', () => {
    const items = [
      makeStagedItem({ id: 'm1', series: 'Mistborn', narrators: ['Michael Kramer'] }),
      makeStagedItem({ id: 'm2', series: 'Mistborn', narrators: ['Michael Kramer'] }),
      makeStagedItem({ id: 'r1', series: null, narrators: ['Ray Porter'] }),
      makeStagedItem({ id: 'r2', series: null, narrators: ['Ray Porter'] }),
      makeStagedItem({ id: 'r3', series: null, narrators: ['Ray Porter'] }),
      makeStagedItem({ id: 's1', series: null, narrators: [] }),
    ];

    const pages = paginateInboxItems(items, 4, 'series_narrator');
    expect(pages).toHaveLength(2);
    expect(pages[0]!.items.map((it) => it.id)).toEqual(['m1', 'm2']);
    expect(pages[1]!.items.map((it) => it.id)).toEqual(['r1', 'r2', 'r3', 's1']);
    expect(getInboxItemPage(items, 'r1', 4, 'series_narrator')).toBe(2);
    expect(getInboxItemPage(items, 'r3', 4, 'series_narrator')).toBe(2);
  });
});

describe('series -> narrator grouping mode', () => {
  test('sortInboxStagedItems orders series by series -> primary narrator -> sequence, then standalones by primary narrator, then unattributed standalones', () => {
    const items = [
      makeStagedItem({
        id: 'none',
        title: 'Anonymous Book',
        authors: ['Zoe Author'],
        narrators: [],
        series: null,
      }),
      makeStagedItem({
        id: 'n-b',
        title: 'Bob Book',
        authors: ['Alan Author'],
        narrators: ['Ray Porter'],
        series: null,
      }),
      makeStagedItem({
        id: 'n-a',
        title: 'Alpha Book',
        authors: ['Zelda Author'],
        narrators: ['Jeff Hays'],
        series: null,
      }),
      makeStagedItem({
        id: 'ser-mk-2',
        title: 'Well of Ascension',
        authors: ['Brandon Sanderson'],
        narrators: ['Michael Kramer'],
        series: 'Mistborn',
        seriesIndex: '2',
      }),
      makeStagedItem({
        id: 'ser-ga-1',
        title: 'The Final Empire (GraphicAudio)',
        authors: ['Brandon Sanderson'],
        narrators: ['GraphicAudio'],
        series: 'Mistborn',
        seriesIndex: '1',
      }),
      makeStagedItem({
        id: 'ser-mk-1',
        title: 'The Final Empire',
        authors: ['Brandon Sanderson'],
        narrators: ['Michael Kramer'],
        series: 'Mistborn',
        seriesIndex: '1',
      }),
    ];

    const sorted = sortInboxStagedItems(items, 'series_narrator');
    expect(sorted.map((it) => it.id)).toEqual([
      'ser-ga-1',
      'ser-mk-1',
      'ser-mk-2',
      'n-a',
      'n-b',
      'none',
    ]);
  });

  test('groupInboxItems in series_narrator mode splits multi-narrator series into separate series groups per narrator, groups 2+ standalones by narrator, and leaves 1-book narrators standalone', () => {
    const items = sortInboxStagedItems(
      [
        makeStagedItem({
          id: 'ga-1',
          series: 'Mistborn',
          seriesIndex: '1',
          narrators: ['GraphicAudio'],
        }),
        makeStagedItem({
          id: 'mk-1',
          series: 'Mistborn',
          seriesIndex: '1',
          narrators: ['Michael Kramer'],
        }),
        makeStagedItem({
          id: 'mk-2',
          series: 'Mistborn',
          seriesIndex: '2',
          narrators: ['Michael Kramer'],
        }),
        makeStagedItem({
          id: 'r1',
          title: 'Hail Mary',
          series: null,
          narrators: ['Ray Porter'],
        }),
        makeStagedItem({
          id: 'r2',
          title: 'Bobiverse',
          series: null,
          narrators: ['ray porter', 'Second Narrator'],
        }),
        makeStagedItem({
          id: 'solo',
          title: 'Solo Narrator Book',
          series: null,
          narrators: ['Tim Gerard Reynolds'],
        }),
        makeStagedItem({
          id: 'none',
          title: 'No Narrator',
          series: null,
          narrators: [],
        }),
      ],
      'series_narrator'
    );

    const groups = groupInboxItems(items, 'series_narrator');
    expect(groups.map((g) => g.kind)).toEqual([
      'series',
      'series',
      'narrator',
      'standalone',
      'standalone',
    ]);
    expect(groups[0]).toMatchObject({
      kind: 'series',
      seriesName: 'Mistborn',
      narratorName: 'GraphicAudio',
    });
    if (groups[0]!.kind === 'series') {
      expect(groups[0]!.items.map((it) => it.id)).toEqual(['ga-1']);
    }
    expect(groups[1]).toMatchObject({
      kind: 'series',
      seriesName: 'Mistborn',
      narratorName: 'Michael Kramer',
    });
    if (groups[1]!.kind === 'series') {
      expect(groups[1]!.items.map((it) => it.id)).toEqual(['mk-1', 'mk-2']);
    }
    expect(groups[2]).toMatchObject({ kind: 'narrator', key: 'ray porter' });
    if (groups[2]!.kind === 'narrator') {
      expect(groups[2]!.items.map((it) => it.id)).toEqual(['r2', 'r1']);
    }
    expect(groups[3]).toMatchObject({ kind: 'standalone', key: 'solo' });
    expect(groups[4]).toMatchObject({ kind: 'standalone', key: 'none' });
  });

  test('findSameNarratorStandaloneItemIds excludes series books and applyPrimaryNarratorEditToItems preserves secondary narrators', () => {
    const items = [
      makeStagedItem({ id: 'ser', series: 'Mistborn', narrators: ['Ray Porter'] }),
      makeStagedItem({ id: 'a', series: null, narrators: ['Ray Porter', 'Emily Woo Zeller'] }),
      makeStagedItem({ id: 'b', series: null, narrators: ['ray porter'] }),
      makeStagedItem({ id: 'c', series: null, narrators: ['Jeff Hays'] }),
    ];

    expect(findSameNarratorStandaloneItemIds(items, 'a')).toEqual(['a', 'b']);

    const renamed = applyPrimaryNarratorEditToItems(items, new Set(['a', 'b']), 'R. Porter');
    expect(renamed.map((it) => [it.id, it.narrators])).toEqual([
      ['ser', ['Ray Porter']],
      ['a', ['R. Porter', 'Emily Woo Zeller']],
      ['b', ['R. Porter']],
      ['c', ['Jeff Hays']],
    ]);

    const cleared = applyPrimaryNarratorEditToItems(items, new Set(['a', 'b']), null);
    expect(cleared.map((it) => [it.id, it.narrators])).toEqual([
      ['ser', ['Ray Porter']],
      ['a', ['Emily Woo Zeller']],
      ['b', []],
      ['c', ['Jeff Hays']],
    ]);
  });
});

describe('shouldIgnoreInboxCardClick', () => {
  test('allows clicks on non-interactive elements and text nodes inside them, but ignores interactive controls and text selections', () => {
    const makeEl = (isInteractive: boolean) => ({
      closest: (selector: string) => (isInteractive && selector.includes('button') ? {} : null),
    });

    expect(shouldIgnoreInboxCardClick(makeEl(false) as unknown as EventTarget)).toBe(false);
    expect(shouldIgnoreInboxCardClick(makeEl(true) as unknown as EventTarget)).toBe(true);
    expect(
      shouldIgnoreInboxCardClick({ parentElement: makeEl(false) } as unknown as EventTarget)
    ).toBe(false);
    expect(
      shouldIgnoreInboxCardClick({ parentElement: makeEl(true) } as unknown as EventTarget)
    ).toBe(true);
    expect(shouldIgnoreInboxCardClick(null)).toBe(true);

    const origWindow = globalThis.window;
    try {
      (globalThis as { window?: unknown }).window = {
        getSelection: () => ({
          isCollapsed: false,
          toString: () => 'selected text',
        }),
      };
      expect(shouldIgnoreInboxCardClick(makeEl(false) as unknown as EventTarget)).toBe(true);

      (globalThis as { window?: unknown }).window = {
        getSelection: () => ({
          isCollapsed: true,
          toString: () => '',
        }),
      };
      expect(shouldIgnoreInboxCardClick(makeEl(false) as unknown as EventTarget)).toBe(false);
    } finally {
      (globalThis as { window?: unknown }).window = origWindow;
    }
  });
});

describe('filterInboxStagedItems', () => {
  const libraryNames = new Map([
    ['lib-1', 'Fantasy'],
    ['lib-2', 'Sci-Fi'],
  ]);

  const items = [
    makeStagedItem({
      id: '1',
      title: 'The Final Empire',
      subtitle: 'Mistborn Book 1',
      authors: ['Brandon Sanderson'],
      narrators: ['Michael Kramer'],
      series: 'Mistborn',
      seriesIndex: '1',
      publisher: 'Macmillan Audio',
      genres: ['Epic Fantasy'],
      tags: ['Cosmere'],
      asin: 'B002V0QCYU',
      isbn: '9781427204387',
      sourceRelativePath: 'sanderson/mistborn-01.m4b',
      targetRelativePath: 'Brandon Sanderson/Mistborn/01 - The Final Empire',
      targetLibraryId: 'lib-1',
      tracks: [
        {
          filename: 'mistborn-01-part1.m4b',
          sourceRelativePath: 'sanderson/mistborn-01-part1.m4b',
          targetFilename: 'mistborn-01-part1.m4b',
          title: null,
          discNumber: null,
          trackNumber: 1,
          durationSec: 3600,
          sizeBytes: 1024,
        },
      ],
    }),
    makeStagedItem({
      id: '2',
      title: 'Project Hail Mary',
      subtitle: null,
      authors: ['Andy Weir'],
      narrators: ['Ray Porter'],
      series: null,
      seriesIndex: null,
      publisher: 'Audible Studios',
      genres: ['Science Fiction'],
      tags: ['Space'],
      asin: 'B08G9PRS1K',
      isbn: null,
      sourceRelativePath: 'weir/hail-mary.m4b',
      targetRelativePath: 'Andy Weir/Project Hail Mary',
      targetLibraryId: 'lib-2',
      tracks: [],
    }),
  ];

  test('returns all items when query is empty or whitespace', () => {
    expect(filterInboxStagedItems(items, '', libraryNames).map((it) => it.id)).toEqual(['1', '2']);
    expect(filterInboxStagedItems(items, '   ', libraryNames).map((it) => it.id)).toEqual([
      '1',
      '2',
    ]);
  });

  test('matches case-insensitively across metadata, identifiers, paths, tracks, and library names', () => {
    expect(filterInboxStagedItems(items, 'hail mary', libraryNames).map((it) => it.id)).toEqual([
      '2',
    ]);
    expect(filterInboxStagedItems(items, 'RAY PORTER', libraryNames).map((it) => it.id)).toEqual([
      '2',
    ]);
    expect(filterInboxStagedItems(items, 'cosmere', libraryNames).map((it) => it.id)).toEqual([
      '1',
    ]);
    expect(filterInboxStagedItems(items, 'b002v0qcyu', libraryNames).map((it) => it.id)).toEqual([
      '1',
    ]);
    expect(filterInboxStagedItems(items, 'part1.m4b', libraryNames).map((it) => it.id)).toEqual([
      '1',
    ]);
    expect(filterInboxStagedItems(items, 'sci-fi', libraryNames).map((it) => it.id)).toEqual(['2']);
  });

  test('requires all whitespace-separated tokens to match', () => {
    expect(
      filterInboxStagedItems(items, 'sanderson kramer', libraryNames).map((it) => it.id)
    ).toEqual(['1']);
    expect(filterInboxStagedItems(items, 'sanderson porter', libraryNames)).toEqual([]);
  });
});

describe('inbox folder grouping helpers', () => {
  test('getInboxParentFolder extracts direct parent folder for nested items, keeps top-level book folders, and returns empty for root files', () => {
    expect(getInboxParentFolder('Author/Series/Book 1', 'folder')).toBe('Author/Series');
    expect(getInboxParentFolder('Author/Series/Book 1.m4b', 'file')).toBe('Author/Series');
    expect(getInboxParentFolder('/Author/Book 1/', 'folder')).toBe('Author');
    expect(getInboxParentFolder('Author\\Series\\Book 2.m4b', 'file')).toBe('Author/Series');
    expect(getInboxParentFolder('Loose Folder', 'folder')).toBe('Loose Folder');
    expect(getInboxParentFolder('Loose Book.m4b', 'file')).toBe('');
    expect(getInboxParentFolder('Loose Book.m4b')).toBe('');
    expect(getInboxParentFolder('')).toBe('');
  });

  test('sortInboxStagedItems and groupInboxItems in folder mode keep individual book folders inside container directories separate while grouping nested series folders together', () => {
    const items = [
      makeStagedItem({ id: 'root-2', sourceRelativePath: 'Zebra.m4b', title: 'Zebra' }),
      makeStagedItem({
        id: 'b10',
        sourceRelativePath: 'John Scalzi Collection/Old Mans War/10 - Book Ten',
        sourceKind: 'folder',
        series: null,
        title: 'Unknown',
      }),
      makeStagedItem({
        id: 'b2',
        sourceRelativePath: 'John Scalzi Collection/Old Mans War/02 - Book Two',
        sourceKind: 'folder',
        series: null,
        title: 'Unknown',
      }),
      makeStagedItem({
        id: 'solo-a',
        sourceRelativePath: 'John Scalzi Collection/Fuzzy Nation',
        sourceKind: 'folder',
        series: 'John Scalzi Collection',
        title: 'Fuzzy Nation',
      }),
      makeStagedItem({
        id: 'solo-b',
        sourceRelativePath: 'John Scalzi Collection/Redshirts',
        sourceKind: 'folder',
        series: 'John Scalzi Collection',
        title: 'Redshirts',
      }),
      makeStagedItem({
        id: 'single-1',
        sourceRelativePath: 'Fantasy/01 - Solo Book.m4b',
        sourceKind: 'file',
        title: 'Solo 1',
      }),
      makeStagedItem({
        id: 'single-2',
        sourceRelativePath: 'Fantasy/02 - Solo Book.m4b',
        sourceKind: 'file',
        title: 'Solo 2',
      }),
      makeStagedItem({
        id: 'top-folder',
        sourceRelativePath: 'Root Audiobook Folder',
        sourceKind: 'folder',
        title: 'Root Audiobook',
      }),
      makeStagedItem({ id: 'root-1', sourceRelativePath: 'Alpha.m4b', title: 'Alpha' }),
    ];

    const sorted = sortInboxStagedItems(items, 'folder');
    expect(sorted.map((it) => it.id)).toEqual([
      'single-1',
      'single-2',
      'solo-a',
      'b2',
      'b10',
      'solo-b',
      'top-folder',
      'root-1',
      'root-2',
    ]);

    const groups = groupInboxItems(sorted, 'folder');
    expect(groups).toEqual([
      {
        kind: 'folder',
        key: 'fantasy',
        folderPath: 'Fantasy',
        items: [sorted[0]!, sorted[1]!],
      },
      {
        kind: 'folder',
        key: 'john scalzi collection/fuzzy nation',
        folderPath: 'John Scalzi Collection/Fuzzy Nation',
        items: [sorted[2]!],
      },
      {
        kind: 'folder',
        key: 'john scalzi collection/old mans war',
        folderPath: 'John Scalzi Collection/Old Mans War',
        items: [sorted[3]!, sorted[4]!],
      },
      {
        kind: 'folder',
        key: 'john scalzi collection/redshirts',
        folderPath: 'John Scalzi Collection/Redshirts',
        items: [sorted[5]!],
      },
      {
        kind: 'folder',
        key: 'root audiobook folder',
        folderPath: 'Root Audiobook Folder',
        items: [sorted[6]!],
      },
      {
        kind: 'standalone',
        key: 'root-1',
        item: sorted[7]!,
      },
      {
        kind: 'standalone',
        key: 'root-2',
        item: sorted[8]!,
      },
    ]);

    // Filtering down to a single standalone book still preserves container-folder separation when contextItems is passed
    const filteredGroups = groupInboxItems([sorted[2]!], 'folder', sorted);
    expect(filteredGroups).toEqual([
      {
        kind: 'folder',
        key: 'john scalzi collection/fuzzy nation',
        folderPath: 'John Scalzi Collection/Fuzzy Nation',
        items: [sorted[2]!],
      },
    ]);
  });

  test('paginateInboxItems and getInboxItemPage keep folder groups intact across pages', () => {
    const items = sortInboxStagedItems(
      [
        makeStagedItem({ id: 'a1', sourceRelativePath: 'A/01.m4b' }),
        makeStagedItem({ id: 'a2', sourceRelativePath: 'A/02.m4b' }),
        makeStagedItem({ id: 'b1', sourceRelativePath: 'B/01.m4b' }),
        makeStagedItem({ id: 'b2', sourceRelativePath: 'B/02.m4b' }),
        makeStagedItem({ id: 'b3', sourceRelativePath: 'B/03.m4b' }),
      ],
      'folder'
    );

    const pages = paginateInboxItems(items, 3, 'folder');
    expect(pages).toHaveLength(2);
    expect(pages[0]!.items.map((it) => it.id)).toEqual(['a1', 'a2']);
    expect(pages[1]!.items.map((it) => it.id)).toEqual(['b1', 'b2', 'b3']);
    expect(getInboxItemPage(items, 'b1', 3, 'folder')).toBe(2);
    expect(getInboxItemPage(items, 'b3', 3, 'folder')).toBe(2);
  });

  test('findSameFolderItemIds matches items in the same parent folder case-insensitively and isolates root items', () => {
    const items = [
      makeStagedItem({ id: '1', sourceRelativePath: 'Author/Series/01.m4b' }),
      makeStagedItem({ id: '2', sourceRelativePath: 'author/series/02.m4b' }),
      makeStagedItem({ id: '3', sourceRelativePath: 'Author/Other/01.m4b' }),
      makeStagedItem({ id: '4', sourceRelativePath: 'Root1.m4b' }),
      makeStagedItem({ id: '5', sourceRelativePath: 'Root2.m4b' }),
    ];

    expect(findSameFolderItemIds(items, '1')).toEqual(['1', '2']);
    expect(findSameFolderItemIds(items, '3')).toEqual(['3']);
    expect(findSameFolderItemIds(items, '4')).toEqual(['4']);
  });

  test('bulk metadata helpers parse, summarize, and update authors and narrators cleanly', () => {
    expect(parseCommaSeparatedNames(' Alice, Bob , alice,  ')).toEqual(['Alice', 'Bob']);

    const items = [
      makeStagedItem({
        id: '1',
        authors: ['Author A'],
        series: 'Series X',
        narrators: ['Narrator 1'],
      }),
      makeStagedItem({
        id: '2',
        authors: ['author a'],
        series: 'Series Y',
        narrators: [],
      }),
    ];

    expect(summarizeInboxGroupMetadata(items)).toEqual({
      authors: { isMixed: false, sharedValue: 'Author A' },
      series: { isMixed: true, sharedValue: '' },
      narrators: { isMixed: true, sharedValue: '' },
    });

    const updatedAuthors = applyAuthorsEditToItems(items, new Set(['1', '2']), ['New Author']);
    expect(updatedAuthors.map((it) => it.authors)).toEqual([['New Author'], ['New Author']]);

    const updatedNarrators = applyNarratorsEditToItems(updatedAuthors, new Set(['2']), [
      'Narrator 2',
    ]);
    expect(updatedNarrators.map((it) => it.narrators)).toEqual([['Narrator 1'], ['Narrator 2']]);
  });

  test('getInboxPreviewEbookPath resolves epub files for ebook-only and hybrid items only', () => {
    expect(
      getInboxPreviewEbookPath(
        makeStagedItem({
          sourceKind: 'file',
          mediaKind: 'ebook',
          sourceRelativePath: 'Accidental Champion 7.epub',
          ebook: null,
        })
      )
    ).toBe('Accidental Champion 7.epub');

    expect(
      getInboxPreviewEbookPath(
        makeStagedItem({
          sourceKind: 'folder',
          mediaKind: 'audiobook',
          sourceRelativePath: 'Author/Book',
          ebook: {
            filename: 'book.epub',
            sourceRelativePath: 'Author/Book/book.epub',
            targetFilename: 'book.epub',
            sizeBytes: 1024,
          },
        })
      )
    ).toBe('Author/Book/book.epub');

    expect(
      getInboxPreviewEbookPath(
        makeStagedItem({
          sourceKind: 'file',
          mediaKind: 'audiobook',
          sourceRelativePath: 'book.m4b',
          ebook: null,
        })
      )
    ).toBeNull();
  });

  test('sortInboxDisplayGroups orders groups by author, title/series, match confidence, and direction', () => {
    const groups = groupInboxItemsBySeries([
      makeStagedItem({
        id: 'standalone-z',
        authors: ['Zelda Author'],
        title: 'Delta Standalone',
        series: null,
        matchStatus: 'matched',
        matchConfidence: 98,
      }),
      makeStagedItem({
        id: 'series-b-1',
        authors: ['Aaron Author'],
        title: 'Zephyr Book 1',
        series: 'Beta Series',
        matchStatus: 'matched',
        matchConfidence: 95,
      }),
      makeStagedItem({
        id: 'series-b-2',
        authors: ['Aaron Author'],
        title: 'Zephyr Book 2',
        series: 'Beta Series',
        matchStatus: 'low_confidence',
        matchConfidence: 42,
      }),
      makeStagedItem({
        id: 'series-a-1',
        authors: ['Mid Author'],
        title: 'Middle Book',
        series: 'Alpha Series',
        matchStatus: 'unmatched',
        matchConfidence: null,
      }),
    ]);

    expect(sortInboxDisplayGroups(groups, 'author', 'asc').map((g) => g.key)).toEqual([
      'beta series',
      'alpha series',
      'standalone-z',
    ]);
    expect(sortInboxDisplayGroups(groups, 'author', 'desc').map((g) => g.key)).toEqual([
      'standalone-z',
      'alpha series',
      'beta series',
    ]);
    expect(sortInboxDisplayGroups(groups, 'title_series', 'asc').map((g) => g.key)).toEqual([
      'alpha series',
      'beta series',
      'standalone-z',
    ]);
    expect(sortInboxDisplayGroups(groups, 'title_series', 'desc').map((g) => g.key)).toEqual([
      'standalone-z',
      'beta series',
      'alpha series',
    ]);
    expect(sortInboxDisplayGroups(groups, 'match_confidence', 'asc').map((g) => g.key)).toEqual([
      'alpha series',
      'beta series',
      'standalone-z',
    ]);
    expect(sortInboxDisplayGroups(groups, 'match_confidence', 'desc').map((g) => g.key)).toEqual([
      'standalone-z',
      'beta series',
      'alpha series',
    ]);
  });

  test('reconcileInboxPreviewItems preserves unchanged item references and updates changed items', () => {
    const a = makeStagedItem({ id: 'a', title: 'Book A', selected: false });
    const b = makeStagedItem({ id: 'b', title: 'Book B', selected: false });
    const prev = [a, b];

    // Exact match returns the same array reference
    const identical = reconcileInboxPreviewItems(prev, [{ ...a }, { ...b }]);
    expect(identical).toBe(prev);

    // Changing only item A keeps item B's exact object reference
    const updatedA = { ...a, selected: true };
    const reconciled = reconcileInboxPreviewItems(prev, [updatedA, { ...b }]);
    expect(reconciled).not.toBe(prev);
    expect(reconciled[0]).toBe(updatedA);
    expect(reconciled[1]).toBe(b);
  });
});
