import { describe, expect, it } from 'bun:test';
import {
  formatRecycleDisplayTitle,
  getRecycleItemNoun,
  isRecycledEbook,
} from '../src/components/admin/recycle-bin/recycle-bin-helpers';
import type { RecycledBookItem } from '../src/types/api';

function makeItem(overrides: Partial<RecycledBookItem> = {}): RecycledBookItem {
  return {
    id: overrides.id ?? 'item-1',
    title: overrides.title ?? 'Dune',
    author: overrides.author ?? 'Frank Herbert',
    series: overrides.series ?? null,
    seriesIndex: overrides.seriesIndex ?? null,
    durationSec: overrides.durationSec ?? 3600,
    libraryId: overrides.libraryId ?? 'lib-1',
    libraryName: overrides.libraryName ?? 'Sci-Fi',
    source: overrides.source ?? 'library',
    sourceKind: overrides.sourceKind ?? 'file',
    mediaKind: overrides.mediaKind ?? 'audiobook',
    originalRelativePath: overrides.originalRelativePath ?? 'Frank Herbert/Dune',
    trashedAt: overrides.trashedAt ?? '2026-01-01T00:00:00.000Z',
    expiresAt: overrides.expiresAt ?? null,
    trashedByUserId: overrides.trashedByUserId ?? 'user-1',
    trashedByUsername: overrides.trashedByUsername ?? 'admin',
    trashedBatchId: overrides.trashedBatchId ?? null,
    trashedBatchLabel: overrides.trashedBatchLabel ?? null,
    sizeBytes: overrides.sizeBytes ?? 1024,
    filesMoved: overrides.filesMoved ?? true,
    hasCover: overrides.hasCover ?? false,
    coverHash: overrides.coverHash ?? null,
    hasEbook: overrides.hasEbook ?? false,
    bookId: overrides.bookId ?? null,
    bookTrashed: overrides.bookTrashed ?? false,
    versionLabel: overrides.versionLabel ?? null,
    versionFormat: overrides.versionFormat ?? null,
    versionTrackCount: overrides.versionTrackCount ?? null,
  };
}

describe('recycle-bin-helpers', () => {
  it('formats display titles with optional version label', () => {
    expect(formatRecycleDisplayTitle(makeItem())).toBe('Dune');
    expect(formatRecycleDisplayTitle(makeItem({ versionLabel: '128kbps MP3' }))).toBe(
      'Dune (128kbps MP3)'
    );
  });

  it('detects recycled ebooks by mediaKind', () => {
    expect(isRecycledEbook(makeItem({ mediaKind: 'ebook' }))).toBe(true);
    expect(isRecycledEbook(makeItem({ mediaKind: 'audiobook' }))).toBe(false);
  });

  it('pluralizes homogeneous and mixed item sets accurately', () => {
    const audiobook = makeItem({ id: 'a', source: 'library', mediaKind: 'audiobook' });
    const ebook = makeItem({ id: 'e', source: 'library', mediaKind: 'ebook' });
    const inboxAudio = makeItem({ id: 'i', source: 'inbox', mediaKind: 'audiobook' });
    const inboxEbook = makeItem({ id: 'ie', source: 'inbox', mediaKind: 'ebook' });
    const version = makeItem({ id: 'v', source: 'version', mediaKind: 'audiobook' });

    expect(getRecycleItemNoun([audiobook], 1)).toBe('audiobook');
    expect(getRecycleItemNoun([audiobook], 2)).toBe('audiobooks');
    expect(getRecycleItemNoun([audiobook, inboxAudio], 2, true)).toBe('Audiobooks');

    expect(getRecycleItemNoun([ebook], 1)).toBe('eBook');
    expect(getRecycleItemNoun([ebook, inboxEbook], 2)).toBe('eBooks');
    expect(getRecycleItemNoun([ebook], 1, true)).toBe('eBook');

    expect(getRecycleItemNoun([version], 1)).toBe('audio version');
    expect(getRecycleItemNoun([version], 2)).toBe('audio versions');
    expect(getRecycleItemNoun([version], 1, true)).toBe('Audio Version');
    expect(getRecycleItemNoun([version], 2, true)).toBe('Audio Versions');

    expect(getRecycleItemNoun([audiobook, ebook], 2)).toBe('items');
    expect(getRecycleItemNoun([audiobook, version], 1, true)).toBe('Item');
    expect(getRecycleItemNoun([inboxEbook, version], 2, true)).toBe('Items');
    expect(getRecycleItemNoun([], 0)).toBe('audiobooks');
  });
});
