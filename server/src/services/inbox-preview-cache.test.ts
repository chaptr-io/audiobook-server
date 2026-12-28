import { describe, expect, test } from 'bun:test';
import type { InboxScanResult } from './batch/runners/host';
import { BatchJobManager } from './batch-jobs';
import type { InboxStagedItem } from './inbox';

function makeStagedItem(overrides: Partial<InboxStagedItem> = {}): InboxStagedItem {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    sourceRelativePath: 'Author/Book 1',
    sourceKind: 'folder',
    selected: true,
    title: 'Original Title',
    subtitle: null,
    authors: ['Original Author'],
    narrators: [],
    series: null,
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
    dramatized: false,
    durationSec: 3600,
    sizeBytes: 1024,
    trackCount: 1,
    hasLocalCover: false,
    coverUrl: null,
    matchStatus: 'unmatched',
    matchConfidence: null,
    matchBreakdown: null,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    suggestedLibraryId: '22222222-2222-4222-8222-222222222222',
    suggestedFolderId: '33333333-3333-4333-8333-333333333333',
    suggestionReason: 'Default library',
    suggestionMatchType: 'default',
    targetLibraryId: '22222222-2222-4222-8222-222222222222',
    targetFolderId: '33333333-3333-4333-8333-333333333333',
    targetRelativePath: 'Original Author/Original Title',
    schemaTargetRelativePath: 'Original Author/Original Title',
    manualTargetRelativePath: null,
    status: 'ready',
    conflictReason: null,
    warnings: [],
    duplicate: null,
    tracks: [],
    ...overrides,
  };
}

function createManagerWithScan(items: InboxStagedItem[]): BatchJobManager {
  const manager = new BatchJobManager(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    () => fetch
  );
  const scanJobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const scanResult: InboxScanResult = {
    scannedAt: '2026-01-01T00:00:00.000Z',
    inboxPath: '/inbox',
    items,
  };
  (
    manager as unknown as {
      inboxScanResults: Map<string, InboxScanResult>;
      latestInboxScanJobId: string | null;
    }
  ).inboxScanResults.set(scanJobId, scanResult);
  (
    manager as unknown as {
      latestInboxScanJobId: string | null;
    }
  ).latestInboxScanJobId = scanJobId;
  return manager;
}

describe('BatchJobManager.updateLatestInboxScanItems', () => {
  test('persists edited fields and checkbox state in the latest scan cache', () => {
    const initial = makeStagedItem();
    const manager = createManagerWithScan([initial]);

    const edited = makeStagedItem({
      title: 'Edited Title',
      authors: ['Edited Author'],
      series: 'My Series',
      seriesIndex: '2',
      selected: false,
      targetLibraryId: '44444444-4444-4444-8444-444444444444',
    });

    manager.updateLatestInboxScanItems([edited]);

    const cached = manager.getInboxScanResult();
    expect(cached).not.toBeNull();
    expect(cached?.items).toHaveLength(1);
    expect(cached?.items[0]?.title).toBe('Edited Title');
    expect(cached?.items[0]?.authors).toEqual(['Edited Author']);
    expect(cached?.items[0]?.series).toBe('My Series');
    expect(cached?.items[0]?.seriesIndex).toBe('2');
    expect(cached?.items[0]?.selected).toBe(false);
    expect(cached?.items[0]?.targetLibraryId).toBe('44444444-4444-4444-8444-444444444444');
  });

  test('ignores updates whose sourceRelativePath set does not match the cached scan', () => {
    const initial = makeStagedItem({ sourceRelativePath: 'Author/Book 1' });
    const manager = createManagerWithScan([initial]);

    const mismatched = makeStagedItem({
      sourceRelativePath: 'Author/Different Book',
      title: 'Should Not Clobber',
    });

    manager.updateLatestInboxScanItems([mismatched]);

    const cached = manager.getInboxScanResult();
    expect(cached?.items[0]?.title).toBe('Original Title');
    expect(cached?.items[0]?.sourceRelativePath).toBe('Author/Book 1');
  });
});
