import { describe, expect, it } from 'bun:test';
import {
  getDefaultInboxCardExpansion,
  getInboxDestinationSortKey,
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
  it('collapses metadata and expands files for clean matched and manual items', () => {
    expect(getDefaultInboxCardExpansion({ matchStatus: 'matched', status: 'ready' })).toEqual({
      metadata: false,
      files: true,
    });
    expect(getDefaultInboxCardExpansion({ matchStatus: 'manual', status: 'ready' })).toEqual({
      metadata: false,
      files: true,
    });
  });

  it('auto-expands metadata and files for unmatched and low-confidence items', () => {
    expect(getDefaultInboxCardExpansion({ matchStatus: 'unmatched', status: 'ready' })).toEqual({
      metadata: true,
      files: true,
    });
    expect(
      getDefaultInboxCardExpansion({ matchStatus: 'low_confidence', status: 'ready' })
    ).toEqual({
      metadata: true,
      files: true,
    });
  });

  it('auto-expands both metadata and files for conflict items', () => {
    expect(getDefaultInboxCardExpansion({ matchStatus: 'matched', status: 'conflict' })).toEqual({
      metadata: true,
      files: true,
    });
  });
});
