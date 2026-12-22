import { describe, expect, it } from 'bun:test';
import {
  filterInboxItemsByTab,
  getDefaultInboxCardExpansion,
  getInboxDestinationSortKey,
  getInboxItemPage,
  getInboxItemTab,
  sortInboxStagedItemsByDestination,
} from '../src/lib/inbox-helpers';

describe('sortInboxStagedItemsByDestination', () => {
  const libraryById = new Map([
    [
      'lib-fiction',
      {
        folders: [
          { id: 'f-1', fullPath: '/audiobooks/fiction' },
          { id: 'f-2', fullPath: '/audiobooks/scifi/' },
        ],
      },
    ],
    [
      'lib-nonfiction',
      {
        folders: [{ id: 'f-3', fullPath: '/audiobooks/nonfiction' }],
      },
    ],
  ]);

  it('builds a normalized destination sort key with folder root and relative path', () => {
    expect(
      getInboxDestinationSortKey(
        {
          targetLibraryId: 'lib-fiction',
          targetFolderId: 'f-2',
          targetRelativePath: '/Author/Book 1',
        },
        libraryById
      )
    ).toBe('/audiobooks/scifi/Author/Book 1');
  });

  it('falls back to the first library folder or relative path when folder/library is missing', () => {
    expect(
      getInboxDestinationSortKey(
        {
          targetLibraryId: 'lib-fiction',
          targetFolderId: 'missing-folder',
          targetRelativePath: 'Author/Book 1',
        },
        libraryById
      )
    ).toBe('/audiobooks/fiction/Author/Book 1');

    expect(
      getInboxDestinationSortKey(
        {
          targetLibraryId: 'missing-lib',
          targetFolderId: 'missing-folder',
          targetRelativePath: 'Author/Book 1',
        },
        libraryById
      )
    ).toBe('Author/Book 1');
  });

  it('sorts staged items by destination folder with natural numeric, case-insensitive ordering', () => {
    const items = [
      {
        id: 'item-10',
        targetLibraryId: 'lib-fiction',
        targetFolderId: 'f-1',
        targetRelativePath: 'Brandon Sanderson/Stormlight/Book 10',
      },
      {
        id: 'item-nf',
        targetLibraryId: 'lib-nonfiction',
        targetFolderId: 'f-3',
        targetRelativePath: 'Carl Sagan/Cosmos',
      },
      {
        id: 'item-2',
        targetLibraryId: 'lib-fiction',
        targetFolderId: 'f-1',
        targetRelativePath: 'brandon sanderson/stormlight/Book 2',
      },
      {
        id: 'item-scifi',
        targetLibraryId: 'lib-fiction',
        targetFolderId: 'f-2',
        targetRelativePath: 'Andy Weir/Project Hail Mary',
      },
    ];

    const sorted = sortInboxStagedItemsByDestination(items, libraryById);
    expect(sorted.map((item) => item.id)).toEqual(['item-2', 'item-10', 'item-nf', 'item-scifi']);
    // Does not mutate input array
    expect(items.map((item) => item.id)).toEqual(['item-10', 'item-nf', 'item-2', 'item-scifi']);
  });
});

describe('getDefaultInboxCardExpansion', () => {
  it('collapses metadata and files for clean matched and manual items', () => {
    expect(getDefaultInboxCardExpansion({ matchStatus: 'matched', status: 'ready' })).toEqual({
      metadata: false,
      files: false,
    });
    expect(getDefaultInboxCardExpansion({ matchStatus: 'manual', status: 'ready' })).toEqual({
      metadata: false,
      files: false,
    });
  });

  it('auto-expands metadata and keeps files collapsed for unmatched and low-confidence items', () => {
    expect(getDefaultInboxCardExpansion({ matchStatus: 'unmatched', status: 'ready' })).toEqual({
      metadata: true,
      files: false,
    });
    expect(
      getDefaultInboxCardExpansion({ matchStatus: 'low_confidence', status: 'ready' })
    ).toEqual({
      metadata: true,
      files: false,
    });
  });

  it('auto-expands metadata and keeps files collapsed for conflict items', () => {
    expect(getDefaultInboxCardExpansion({ matchStatus: 'matched', status: 'conflict' })).toEqual({
      metadata: true,
      files: false,
    });
  });
});

describe('getInboxItemPage', () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ id: `item-${i + 1}` }));

  it('returns the 1-based page containing the target item', () => {
    expect(getInboxItemPage(items, 'item-1', 5)).toBe(1);
    expect(getInboxItemPage(items, 'item-5', 5)).toBe(1);
    expect(getInboxItemPage(items, 'item-6', 5)).toBe(2);
    expect(getInboxItemPage(items, 'item-12', 5)).toBe(3);
  });

  it('returns null when the item is missing or pageSize is invalid', () => {
    expect(getInboxItemPage(items, 'missing', 5)).toBeNull();
    expect(getInboxItemPage(items, 'item-1', 0)).toBeNull();
  });
});

describe('inbox filter tabs', () => {
  const items = [
    { id: '1', status: 'ready' as const, matchStatus: 'matched' as const },
    { id: '2', status: 'conflict' as const, matchStatus: 'matched' as const },
    { id: '3', status: 'ready' as const, matchStatus: 'manual' as const },
    { id: '4', status: 'conflict' as const, matchStatus: 'low_confidence' as const },
    { id: '5', status: 'ready' as const, matchStatus: 'low_confidence' as const },
    { id: '6', status: 'ready' as const, matchStatus: 'unmatched' as const },
  ];

  it('maps item status and matchStatus to the appropriate exclusive tab', () => {
    expect(getInboxItemTab({ status: 'ready', matchStatus: 'matched' })).toBe('ready');
    expect(getInboxItemTab({ status: 'ready', matchStatus: 'manual' })).toBe('ready');
    expect(getInboxItemTab({ status: 'ready', matchStatus: 'low_confidence' })).toBe(
      'low_confidence'
    );
    expect(getInboxItemTab({ status: 'ready', matchStatus: 'unmatched' })).toBe('low_confidence');
    expect(getInboxItemTab({ status: 'conflict', matchStatus: 'matched' })).toBe('conflicts');
    expect(getInboxItemTab({ status: 'conflict', matchStatus: 'low_confidence' })).toBe(
      'conflicts'
    );
  });

  it('partitions items across ready, low_confidence, and conflicts tabs', () => {
    expect(filterInboxItemsByTab(items, 'ready').map((it) => it.id)).toEqual(['1', '3']);
    expect(filterInboxItemsByTab(items, 'low_confidence').map((it) => it.id)).toEqual(['5', '6']);
    expect(filterInboxItemsByTab(items, 'conflicts').map((it) => it.id)).toEqual(['2', '4']);
  });
});
