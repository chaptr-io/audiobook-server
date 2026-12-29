import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { InboxEmbeddedMetadataModal } from '../src/components/inbox/InboxEmbeddedMetadataModal';
import { inboxApi } from '../src/lib/api/inbox';
import type { InboxFileMetadataResponse, InboxStagedItem } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
});

function makeItem(overrides: Partial<InboxStagedItem> = {}): InboxStagedItem {
  return {
    id: 'item-1',
    selected: true,
    status: 'ready',
    conflictReason: null,
    duplicate: null,
    warnings: [],
    sourceKind: 'folder',
    sourceRelativePath: 'Author/Book One',
    title: 'Matched Book Title',
    subtitle: null,
    authors: ['Matched Author'],
    narrators: ['Matched Narrator'],
    series: 'Great Series',
    seriesIndex: '1',
    publishedYear: 2024,
    publishedDate: null,
    publisher: 'Audible Studios',
    description: 'Matched description',
    genres: ['Fantasy'],
    tags: [],
    language: 'English',
    asin: 'B012345678',
    isbn: null,
    explicit: false,
    abridged: false,
    dramatized: false,
    durationSec: 3600,
    sizeBytes: 1024 * 1024,
    trackCount: 1,
    hasLocalCover: true,
    coverUrl: null,
    matchStatus: 'matched',
    matchConfidence: 95,
    matchBreakdown: null,
    matchedSource: 'audible:us',
    matchedMethod: 'auto',
    matchedAt: '2026-01-01T00:00:00.000Z',
    suggestedLibraryId: 'lib-1',
    suggestedFolderId: 'folder-1',
    suggestionReason: 'Default library',
    suggestionMatchType: 'default',
    targetLibraryId: 'lib-1',
    targetFolderId: 'folder-1',
    targetRelativePath: 'Matched Author/Matched Book Title',
    schemaTargetRelativePath: 'Matched Author/Matched Book Title',
    manualTargetRelativePath: null,
    embeddedMetadata: {
      title: 'Raw File Title',
      subtitle: null,
      authors: ['Raw File Author'],
      narrators: [],
      series: null,
      seriesIndex: null,
      publishedYear: 2020,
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
      hasSidecar: false,
    },
    tracks: [
      {
        filename: '01.m4b',
        sourceRelativePath: 'Author/Book One/01.m4b',
        targetFilename: '01.m4b',
        title: 'Chapter 1',
        discNumber: null,
        trackNumber: 1,
        durationSec: 3600,
        sizeBytes: 1024 * 1024,
      },
    ],
    ...overrides,
  } as InboxStagedItem;
}

describe('InboxEmbeddedMetadataModal', () => {
  it('renders embedded vs staged diff, loads raw file tags, and resets to file tags', async () => {
    const mockFileMeta: InboxFileMetadataResponse = {
      relativePath: 'Author/Book One/01.m4b',
      filename: '01.m4b',
      sizeBytes: 1024 * 1024,
      durationSec: 3600,
      codec: 'aac',
      bitrate: 128000,
      channels: 2,
      channelLayout: 'stereo',
      sampleRate: 44100,
      hasEmbeddedCover: true,
      parsed: {
        title: 'Raw File Title',
        subtitle: null,
        album: 'Raw File Title',
        artist: 'Raw File Author',
        albumArtist: 'Raw File Author',
        narrator: null,
        series: null,
        seriesIndex: null,
        publisher: null,
        publishedYear: 2020,
        publishedDate: null,
        language: null,
        asin: null,
        isbn: null,
        genres: [],
        tags: [],
        description: null,
        trackNumber: 1,
        discNumber: null,
        explicit: false,
        abridged: false,
      },
      chapters: [{ index: 0, title: 'Opening', startSec: 0, endSec: 600 }],
      rawTags: {
        album: 'Raw File Title',
        artist: 'Raw File Author',
        encoder: 'Lavf60',
      },
    };

    const spy = spyOn(inboxApi, 'getInboxFileMetadata').mockResolvedValue(mockFileMeta);
    const onResetToEmbedded = mock(() => {});
    const onClose = mock(() => {});
    const item = makeItem();

    const { getByText } = render(
      <InboxEmbeddedMetadataModal
        item={item}
        onResetToEmbedded={onResetToEmbedded}
        onClose={onClose}
      />
    );

    expect(getByText('Embedded File Metadata')).toBeTruthy();
    expect(getByText('Raw File Title')).toBeTruthy();
    expect(getByText('Matched Book Title')).toBeTruthy();

    await waitFor(() => {
      expect(getByText('Lavf60')).toBeTruthy();
      expect(getByText('128 kbps')).toBeTruthy();
      expect(getByText('Embedded cover')).toBeTruthy();
    });

    fireEvent.click(getByText('Reset to file tags'));
    expect(onResetToEmbedded).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    spy.mockRestore();
  });
});
