import { describe, expect, test } from 'bun:test';
import {
  applyFolderToItems,
  applyLibraryToItems,
  getDefaultInboxCardExpansion,
  getInboxItemPage,
  getInboxSelectionState,
  groupInboxItemsBySeries,
  paginateInboxItems,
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
});
