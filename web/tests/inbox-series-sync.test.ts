import { describe, expect, test } from 'bun:test';
import {
  applySeriesEditToItems,
  findSameSeriesItemIds,
  findSeriesSyncItemIds,
  getInboxPreviewTrackPath,
  normalizeInboxSeriesKey,
} from '../src/lib/inbox-helpers';
import type { InboxStagedItem } from '../src/types/api';

function makeItem(id: string, series: string | null): InboxStagedItem {
  return {
    id,
    series,
  } as InboxStagedItem;
}

describe('inbox series sync helpers', () => {
  test('normalizeInboxSeriesKey trims and lowercases series names', () => {
    expect(normalizeInboxSeriesKey('  The Ten Realms  ')).toBe('the ten realms');
    expect(normalizeInboxSeriesKey(null)).toBe('');
    expect(normalizeInboxSeriesKey(undefined)).toBe('');
  });

  test('findSameSeriesItemIds matches all staged books in the same series case-insensitively', () => {
    const items = [
      makeItem('b1', 'The Ten Realms'),
      makeItem('b2', ' the ten realms '),
      makeItem('b3', 'Other Series'),
      makeItem('b4', null),
      makeItem('b5', 'THE TEN REALMS'),
    ];

    expect(findSameSeriesItemIds(items, 'b1')).toEqual(['b1', 'b2', 'b5']);
    expect(findSameSeriesItemIds(items, 'b3')).toEqual(['b3']);
  });

  test('findSameSeriesItemIds does not link standalone books with empty series', () => {
    const items = [makeItem('s1', null), makeItem('s2', ''), makeItem('s3', '   ')];
    expect(findSameSeriesItemIds(items, 's1')).toEqual(['s1']);
    expect(findSameSeriesItemIds(items, 's2')).toEqual(['s2']);
  });

  test('findSeriesSyncItemIds strictly matches the active groupMode', () => {
    const items = [
      {
        id: 'm1',
        series: 'Mistborn',
        narrators: ['Michael Kramer'],
        sourceRelativePath: 'Sanderson/Mistborn/Book 1.m4b',
        sourceKind: 'file' as const,
      },
      {
        id: 'm2',
        series: 'Mistborn',
        narrators: ['Michael Kramer'],
        sourceRelativePath: 'Sanderson/Mistborn/Book 2.m4b',
        sourceKind: 'file' as const,
      },
      {
        id: 'm3',
        series: 'Mistborn',
        narrators: ['GraphicAudio'],
        sourceRelativePath: 'Sanderson/Mistborn GA/Book 1.m4b',
        sourceKind: 'file' as const,
      },
      {
        id: 'm4',
        series: 'Mistborn Era 1',
        narrators: ['Michael Kramer'],
        sourceRelativePath: 'Sanderson/Mistborn/Book 3.m4b',
        sourceKind: 'file' as const,
      },
    ];

    // author_series: all books sharing the same series name
    expect(findSeriesSyncItemIds(items, 'm1', 'author_series')).toEqual(['m1', 'm2', 'm3']);

    // series_narrator: only books sharing both series name and primary narrator
    expect(findSeriesSyncItemIds(items, 'm1', 'series_narrator')).toEqual(['m1', 'm2']);
    expect(findSeriesSyncItemIds(items, 'm3', 'series_narrator')).toEqual(['m3']);

    // folder: only books in the same parent folder (regardless of current series name)
    expect(findSeriesSyncItemIds(items, 'm1', 'folder')).toEqual(['m1', 'm2', 'm4']);
    expect(findSeriesSyncItemIds(items, 'm3', 'folder')).toEqual(['m3']);
  });

  test('applySeriesEditToItems updates all linked items even when clearing and retyping', () => {
    const items = [
      makeItem('b1', 'The Ten Realms'),
      makeItem('b2', 'The Ten Realms'),
      makeItem('b3', null),
    ];
    const linked = new Set(findSameSeriesItemIds(items, 'b1'));

    const cleared = applySeriesEditToItems(items, linked, null);
    expect(cleared.map((i) => [i.id, i.series])).toEqual([
      ['b1', null],
      ['b2', null],
      ['b3', null],
    ]);

    const renamed = applySeriesEditToItems(cleared, linked, 'Ten Realms');
    expect(renamed.map((i) => [i.id, i.series])).toEqual([
      ['b1', 'Ten Realms'],
      ['b2', 'Ten Realms'],
      ['b3', null],
    ]);
  });

  test('applySeriesEditToItems supports single-book-only updates', () => {
    const items = [makeItem('b1', 'The Ten Realms'), makeItem('b2', 'The Ten Realms')];
    const updated = applySeriesEditToItems(items, new Set(['b1']), 'Custom Series');
    expect(updated.map((i) => [i.id, i.series])).toEqual([
      ['b1', 'Custom Series'],
      ['b2', 'The Ten Realms'],
    ]);
  });

  test('getInboxPreviewTrackPath resolves first track or single-file source path', () => {
    expect(
      getInboxPreviewTrackPath({
        sourceKind: 'folder',
        sourceRelativePath: 'Ten Realms/Book 2',
        tracks: [
          {
            filename: 'The Second Realm.m4b',
            sourceRelativePath: 'Ten Realms/Book 2/The Second Realm.m4b',
            targetFilename: 'The Second Realm.m4b',
            title: null,
            discNumber: null,
            trackNumber: 1,
            durationSec: 120,
            sizeBytes: 1000,
          },
        ],
      })
    ).toBe('Ten Realms/Book 2/The Second Realm.m4b');

    expect(
      getInboxPreviewTrackPath({
        sourceKind: 'file',
        sourceRelativePath: 'Standalone.m4b',
        tracks: [],
      })
    ).toBe('Standalone.m4b');

    expect(
      getInboxPreviewTrackPath({
        sourceKind: 'folder',
        sourceRelativePath: 'Empty Folder',
        tracks: [],
      })
    ).toBeNull();
  });
});
