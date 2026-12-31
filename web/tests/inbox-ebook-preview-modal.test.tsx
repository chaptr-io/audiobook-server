import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { InboxEbookPreviewModal } from '../src/components/inbox/InboxEbookPreviewModal';
import type { InboxStagedItem } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeEbookItem(overrides: Partial<InboxStagedItem> = {}): InboxStagedItem {
  return {
    id: 'ebook-1',
    sourceRelativePath: 'Author/Book/Sample Book.epub',
    sourceKind: 'file',
    mediaKind: 'ebook',
    selected: true,
    title: 'Sample Book',
    subtitle: null,
    authors: ['Jane Doe'],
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
    durationSec: 0,
    sizeBytes: 1024,
    trackCount: 0,
    hasLocalCover: false,
    coverUrl: null,
    matchStatus: 'unmatched',
    matchConfidence: null,
    matchBreakdown: null,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    suggestedLibraryId: 'lib-1',
    suggestedFolderId: 'folder-1',
    suggestionReason: 'Default library',
    suggestionMatchType: 'default',
    targetLibraryId: 'lib-1',
    targetFolderId: 'folder-1',
    targetRelativePath: 'Jane Doe/Sample Book',
    schemaTargetRelativePath: 'Jane Doe/Sample Book',
    manualTargetRelativePath: null,
    status: 'ready',
    conflictReason: null,
    warnings: [],
    duplicate: null,
    tracks: [],
    ebook: {
      filename: 'Sample Book.epub',
      sourceRelativePath: 'Author/Book/Sample Book.epub',
      targetFilename: 'Sample Book.epub',
      sizeBytes: 1024,
    },
    ...overrides,
  };
}

describe('InboxEbookPreviewModal', () => {
  const originalFetch = globalThis.fetch;
  let domEnv: DomTestEnvironment | null = null;

  beforeEach(() => {
    domEnv = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    domEnv?.cleanup();
    domEnv = null;
  });

  it('shows an error message when no EPUB path is available', async () => {
    const item = makeEbookItem({
      sourceKind: 'folder',
      sourceRelativePath: 'Author/AudioOnly',
      mediaKind: 'audiobook',
      ebook: null,
    });
    const onClose = mock(() => {});

    const { findByText, getByRole } = render(
      <InboxEbookPreviewModal item={item} onClose={onClose} />
    );

    expect(await findByText('Unable to preview ebook')).toBeTruthy();
    expect(await findByText(/No EPUB file available to preview/i)).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'Close EPUB preview' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('surfaces HTTP fetch errors from /api/inbox/ebook cleanly', async () => {
    globalThis.fetch = mock(
      async () =>
        new Response(JSON.stringify({ error: 'EPUB file not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })
    ) as unknown as typeof fetch;

    const item = makeEbookItem();
    const { findByText } = render(<InboxEbookPreviewModal item={item} onClose={() => {}} />);

    await waitFor(async () => {
      expect(await findByText('Unable to preview ebook')).toBeTruthy();
      expect(await findByText('EPUB file not found')).toBeTruthy();
    });
  });
});
