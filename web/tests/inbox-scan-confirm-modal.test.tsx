import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import {
  InboxScanConfirmModal,
  type InboxScanConfirmOptions,
} from '../src/components/inbox/InboxScanConfirmModal';
import type { InboxStagedItem } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeItem(
  id: string,
  title: string,
  matchStatus: InboxStagedItem['matchStatus']
): InboxStagedItem {
  return {
    id,
    selected: true,
    status: 'ready',
    conflictReason: null,
    duplicate: null,
    warnings: [],
    sourceKind: 'file',
    sourceRelativePath: `${title}.m4b`,
    title,
    authors: ['Author'],
    narrators: [],
    series: null,
    seriesIndex: null,
    subtitle: null,
    description: null,
    publisher: null,
    publishedYear: null,
    publishedDate: null,
    language: null,
    isbn: null,
    asin: null,
    explicit: false,
    abridged: false,
    genres: [],
    tags: [],
    coverUrl: null,
    hasLocalCover: false,
    matchStatus,
    matchConfidence: matchStatus === 'matched' ? 95 : matchStatus === 'manual' ? 100 : null,
    matchBreakdown: null,
    matchedSource: matchStatus === 'matched' || matchStatus === 'manual' ? 'audible:us' : null,
    matchedMethod: matchStatus === 'matched' ? 'quick' : matchStatus === 'manual' ? 'manual' : null,
    matchedAt:
      matchStatus === 'matched' || matchStatus === 'manual' ? '2026-01-01T00:00:00.000Z' : null,
    suggestedLibraryId: 'lib-1',
    suggestedFolderId: 'folder-1',
    suggestionReason: 'Default library',
    suggestionMatchType: 'default',
    targetLibraryId: 'lib-1',
    targetFolderId: 'folder-1',
    targetRelativePath: `Author/${title}`,
    schemaTargetRelativePath: `Author/${title}`,
    manualTargetRelativePath: null,
    trackCount: 1,
    durationSec: 3600,
    sizeBytes: 1024 * 1024,
    tracks: [],
  };
}

describe('InboxScanConfirmModal', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('shows already-scanned breakdown, defaults skipMatched to true, and confirms with skipMatched: true', () => {
    const confirmed: InboxScanConfirmOptions[] = [];
    const items = [
      makeItem('1', 'Matched One', 'matched'),
      makeItem('2', 'Manual One', 'manual'),
      makeItem('3', 'Low Conf One', 'low_confidence'),
      makeItem('4', 'Unmatched One', 'unmatched'),
    ];

    const { getByRole, getByText, queryByText } = render(
      <InboxScanConfirmModal
        inboxPath="/audiobooks/_inbox"
        region="us"
        autoQuickMatch={true}
        items={items}
        liveInboxCount={4}
        scannedAt="2026-01-01T12:00:00.000Z"
        starting={false}
        onConfirm={(opts) => confirmed.push(opts)}
        onClose={() => {}}
      />
    );

    expect(getByText('Rescan Inbox?')).toBeTruthy();
    expect(getByText('/audiobooks/_inbox')).toBeTruthy();
    expect(getByText('4 books currently scanned')).toBeTruthy();
    expect(getByText('2 matched (1 manual)')).toBeTruthy();
    expect(getByText('1 low confidence')).toBeTruthy();
    expect(getByText('1 unmatched')).toBeTruthy();
    expect(getByText(/Audible US/)).toBeTruthy();
    expect(getByText(/No files on disk are moved/i)).toBeTruthy();

    const checkbox = getByRole('checkbox', {
      name: /Skip books already matched/i,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(queryByText(/overwrite existing matches/i)).toBeNull();

    fireEvent.click(getByRole('button', { name: /Start Rescan/i }));
    expect(confirmed).toEqual([{ skipMatched: true }]);
  });

  it('shows overwrite warning when skipMatched is unchecked and passes skipMatched: false on confirm', () => {
    const confirmed: InboxScanConfirmOptions[] = [];
    const items = [makeItem('1', 'Matched One', 'matched')];

    const { getByRole, getByText } = render(
      <InboxScanConfirmModal
        inboxPath="/inbox"
        region="uk"
        autoQuickMatch={false}
        items={items}
        liveInboxCount={1}
        scannedAt={null}
        starting={false}
        onConfirm={(opts) => confirmed.push(opts)}
        onClose={() => {}}
      />
    );

    expect(getByText(/Auto Quick Match is off/i)).toBeTruthy();

    const checkbox = getByRole('checkbox', {
      name: /Skip books already matched/i,
    }) as HTMLInputElement;
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    expect(getByText(/overwrite existing matches, manual matches/i)).toBeTruthy();

    fireEvent.click(getByRole('button', { name: /Start Rescan/i }));
    expect(confirmed).toEqual([{ skipMatched: false }]);
  });

  it('renders waiting count when no books are currently staged and handles cancel', () => {
    let closed = false;

    const { getByRole, getByText } = render(
      <InboxScanConfirmModal
        inboxPath="/inbox"
        region="us"
        autoQuickMatch={true}
        items={[]}
        liveInboxCount={3}
        scannedAt={null}
        starting={false}
        onConfirm={() => {}}
        onClose={() => {
          closed = true;
        }}
      />
    );

    expect(getByText('Scan Inbox?')).toBeTruthy();
    expect(getByText('3 audiobooks waiting in inbox')).toBeTruthy();
    expect(getByRole('button', { name: /Start Scan/i })).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'Cancel' }));
    expect(closed).toBe(true);
  });
});
