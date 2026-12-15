import { describe, expect, it } from 'vitest';
import { filterAndSortRecycleItems } from '../src/lib/recycle-bin-list';
import type { RecycledBookItem } from '../src/types/api';

function makeItem(overrides: Partial<RecycledBookItem> & { id: string }): RecycledBookItem {
  return {
    source: 'book',
    libraryId: 'lib-1',
    libraryName: 'Sci-Fi',
    title: 'Default Title',
    author: 'Default Author',
    series: null,
    seriesIndex: null,
    durationSec: 3600,
    hasCover: false,
    coverHash: null,
    originalRelativePath: 'Default Author/Default Title',
    trashedAt: '2026-01-10T00:00:00.000Z',
    trashedByUserId: 'u-1',
    trashedByUsername: 'admin',
    filesMoved: true,
    sizeBytes: 100_000_000,
    expiresAt: '2026-02-09T00:00:00.000Z',
    ...overrides,
  };
}

describe('filterAndSortRecycleItems', () => {
  const items: RecycledBookItem[] = [
    makeItem({
      id: 'b1',
      title: 'Defiance of the Fall 9',
      author: 'JF Brink',
      libraryName: 'litrpg',
      originalRelativePath: 'JF Brink/Defiance 9',
      trashedAt: '2026-03-01T10:00:00.000Z',
      sizeBytes: 900_000_000,
      expiresAt: '2026-05-30T10:00:00.000Z',
    }),
    makeItem({
      id: 'b2',
      title: 'Defiance of the Fall 2',
      author: 'Alpha Author',
      libraryName: 'Fantasy',
      originalRelativePath: 'Alpha/Defiance 2',
      trashedAt: '2026-03-05T10:00:00.000Z',
      sizeBytes: 250_000_000,
      expiresAt: null,
      versionLabel: 'Original MP3',
      versionFormat: 'mp3',
      trashedByUsername: 'alice',
    }),
    makeItem({
      id: 'b3',
      title: 'Cradle: Unsouled',
      author: null,
      libraryName: 'litrpg',
      originalRelativePath: 'Will Wight/Unsouled',
      trashedAt: '2026-02-20T10:00:00.000Z',
      sizeBytes: null,
      expiresAt: '2026-04-01T10:00:00.000Z',
    }),
  ];

  it('filters case-insensitively across title, author, path, version, library, and username', () => {
    expect(
      filterAndSortRecycleItems(items, '  cradle ', 'trashedAt', 'desc').map((i) => i.id)
    ).toEqual(['b3']);
    expect(
      filterAndSortRecycleItems(items, 'JF BRINK', 'trashedAt', 'desc').map((i) => i.id)
    ).toEqual(['b1']);
    expect(
      filterAndSortRecycleItems(items, 'Will Wight', 'trashedAt', 'desc').map((i) => i.id)
    ).toEqual(['b3']);
    expect(
      filterAndSortRecycleItems(items, 'original mp3', 'trashedAt', 'desc').map((i) => i.id)
    ).toEqual(['b2']);
    expect(filterAndSortRecycleItems(items, 'alice', 'trashedAt', 'desc').map((i) => i.id)).toEqual(
      ['b2']
    );
    expect(
      filterAndSortRecycleItems(items, 'litrpg', 'trashedAt', 'desc').map((i) => i.id)
    ).toEqual(['b1', 'b3']);
  });

  it('sorts by deleted date desc and asc', () => {
    expect(filterAndSortRecycleItems(items, '', 'trashedAt', 'desc').map((i) => i.id)).toEqual([
      'b2',
      'b1',
      'b3',
    ]);
    expect(filterAndSortRecycleItems(items, '', 'trashedAt', 'asc').map((i) => i.id)).toEqual([
      'b3',
      'b1',
      'b2',
    ]);
  });

  it('sorts naturally by title asc and desc', () => {
    expect(filterAndSortRecycleItems(items, '', 'title', 'asc').map((i) => i.id)).toEqual([
      'b3',
      'b2',
      'b1',
    ]);
    expect(filterAndSortRecycleItems(items, '', 'title', 'desc').map((i) => i.id)).toEqual([
      'b1',
      'b2',
      'b3',
    ]);
  });

  it('sorts by author and places null authors last', () => {
    expect(filterAndSortRecycleItems(items, '', 'author', 'asc').map((i) => i.id)).toEqual([
      'b2',
      'b1',
      'b3',
    ]);
    expect(filterAndSortRecycleItems(items, '', 'author', 'desc').map((i) => i.id)).toEqual([
      'b1',
      'b2',
      'b3',
    ]);
  });

  it('sorts by sizeBytes and places null sizes last', () => {
    expect(filterAndSortRecycleItems(items, '', 'sizeBytes', 'desc').map((i) => i.id)).toEqual([
      'b1',
      'b2',
      'b3',
    ]);
    expect(filterAndSortRecycleItems(items, '', 'sizeBytes', 'asc').map((i) => i.id)).toEqual([
      'b2',
      'b1',
      'b3',
    ]);
  });

  it('sorts by expiresAt and places null expiry dates last', () => {
    expect(filterAndSortRecycleItems(items, '', 'expiresAt', 'asc').map((i) => i.id)).toEqual([
      'b3',
      'b1',
      'b2',
    ]);
    expect(filterAndSortRecycleItems(items, '', 'expiresAt', 'desc').map((i) => i.id)).toEqual([
      'b1',
      'b3',
      'b2',
    ]);
  });
});
