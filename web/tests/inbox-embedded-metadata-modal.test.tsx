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

    const { getByText, queryByText } = render(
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
      expect(getByText('128 kbps')).toBeTruthy();
      expect(getByText('Embedded cover')).toBeTruthy();
      expect(getByText('Raw Tags (3)')).toBeTruthy();
    });

    // Raw tags are collapsed by default until expanded
    expect(queryByText('Lavf60')).toBeNull();
    fireEvent.click(getByText('Raw Tags (3)'));
    expect(getByText('Lavf60')).toBeTruthy();

    fireEvent.click(getByText('Reset to file tags'));
    expect(onResetToEmbedded).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    spy.mockRestore();
  });

  it('lets the user uncheck individual differing fields to revert or clear them', async () => {
    const spy = spyOn(inboxApi, 'getInboxFileMetadata').mockResolvedValue({
      relativePath: 'Author/Book One/01.m4b',
      filename: '01.m4b',
      sizeBytes: 1024,
      durationSec: 3600,
      codec: 'aac',
      bitrate: 128000,
      channels: 2,
      channelLayout: 'stereo',
      sampleRate: 44100,
      hasEmbeddedCover: false,
      parsed: {
        title: 'Accidental Champion 7',
        subtitle: null,
        album: null,
        artist: 'Todd Herzman',
        albumArtist: null,
        narrator: null,
        series: null,
        seriesIndex: null,
        publisher: 'AETHON',
        publishedYear: 2026,
        publishedDate: null,
        language: 'en',
        asin: 'B0FQK4J6CX',
        isbn: null,
        genres: [],
        tags: [],
        description: null,
        trackNumber: null,
        discNumber: null,
        explicit: false,
        abridged: false,
      },
      chapters: [],
      rawTags: {},
    });

    const onRevertFields = mock(() => {});
    const onClose = mock(() => {});
    const item = makeItem({
      title: 'Accidental Champion 7',
      authors: ['Todd Herzman'],
      narrators: [],
      series: 'Accidental Champion',
      seriesIndex: '7',
      publishedYear: 2026,
      publisher: 'Independently Published',
      isbn: '9798243151818',
      genres: ['Fantasy'],
      asin: 'B0FQK4J6CX',
      language: 'en',
      description: 'Matched desc',
      embeddedMetadata: {
        title: 'Accidental Champion 7',
        subtitle: null,
        authors: ['Todd Herzman'],
        narrators: [],
        series: 'Accidental Champion',
        seriesIndex: '7',
        publishedYear: 2026,
        publishedDate: null,
        publisher: 'AETHON',
        description: null,
        genres: [],
        tags: [],
        language: 'en',
        asin: 'B0FQK4J6CX',
        isbn: null,
        explicit: false,
        abridged: false,
        dramatized: false,
        hasSidecar: false,
      },
    });

    const { getByLabelText, getByRole, queryByRole } = render(
      <InboxEmbeddedMetadataModal item={item} onRevertFields={onRevertFields} onClose={onClose} />
    );

    // Apply button is hidden until at least one differing field is unchecked
    expect(queryByRole('button', { name: /Apply/i })).toBeNull();

    // Uncheck Publisher (reverts to AETHON) and ISBN (clears back to empty)
    fireEvent.click(getByLabelText('Use staged Publisher'));
    fireEvent.click(getByLabelText('Use staged ISBN'));

    const applyBtn = getByRole('button', { name: 'Apply (2 reverts)' });
    fireEvent.click(applyBtn);

    expect(onRevertFields).toHaveBeenCalledTimes(1);
    expect(onRevertFields).toHaveBeenCalledWith(item, ['publisher', 'isbn']);
    expect(onClose).toHaveBeenCalledTimes(1);

    spy.mockRestore();
  });

  it('shows Audiobook and Ebook tabs for combo imports, loads ebook raw tags, and applies selected ebook fields', async () => {
    const audioFileMeta: InboxFileMetadataResponse = {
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
        narrator: 'Mark Boyett',
        series: null,
        seriesIndex: null,
        publisher: 'Audible Studios',
        publishedYear: 2020,
        publishedDate: null,
        language: 'English',
        asin: 'B012345678',
        isbn: null,
        genres: [],
        tags: [],
        description: null,
        trackNumber: 1,
        discNumber: null,
        explicit: false,
        abridged: false,
      },
      chapters: [],
      rawTags: { album: 'Raw File Title' },
    };

    const ebookFileMeta: InboxFileMetadataResponse = {
      relativePath: 'Author/Book One/Steel World.epub',
      filename: 'Steel World.epub',
      sizeBytes: 512 * 1024,
      durationSec: 0,
      codec: 'epub',
      bitrate: null,
      channels: null,
      channelLayout: null,
      sampleRate: null,
      hasEmbeddedCover: true,
      parsed: {
        title: 'Matched Book Title',
        subtitle: null,
        album: 'Matched Book Title',
        artist: 'Matched Author',
        albumArtist: 'Matched Author',
        authors: ['Matched Author'],
        narrator: null,
        series: 'Great Series',
        seriesIndex: '1',
        publisher: 'Ebook Press',
        publishedYear: 2024,
        publishedDate: '2024-05-01',
        language: 'English',
        asin: null,
        isbn: '9781234567890',
        genres: ['Fantasy'],
        tags: [],
        description: 'Ebook blurb',
        trackNumber: null,
        discNumber: null,
        explicit: false,
        abridged: false,
      },
      chapters: [],
      rawTags: {
        'dc:identifier[ISBN]': '9781234567890',
        'dc:publisher': 'Ebook Press',
        'meta:calibre:series': 'Great Series',
      },
    };

    const spy = spyOn(inboxApi, 'getInboxFileMetadata').mockImplementation(async (path) =>
      path.endsWith('.epub') ? ebookFileMeta : audioFileMeta
    );
    const onResetToEmbedded = mock(() => {});
    const onRevertFields = mock(() => {});
    const onClose = mock(() => {});

    const comboItem = makeItem({
      ebook: {
        filename: 'Steel World.epub',
        sourceRelativePath: 'Author/Book One/Steel World.epub',
        targetFilename: 'Steel World.epub',
        sizeBytes: 512 * 1024,
      },
    });

    const { getByRole, getByText, getByLabelText, queryByText } = render(
      <InboxEmbeddedMetadataModal
        item={comboItem}
        onResetToEmbedded={onResetToEmbedded}
        onRevertFields={onRevertFields}
        onClose={onClose}
      />
    );

    // Combo tabs are visible
    const audioTab = getByRole('tab', { name: /Audiobook/i });
    const ebookTab = getByRole('tab', { name: /Ebook/i });
    expect(audioTab).toBeTruthy();
    expect(ebookTab).toBeTruthy();

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith('Author/Book One/01.m4b', expect.anything());
    });

    // Switch to Ebook tab
    fireEvent.click(ebookTab);

    await waitFor(() => {
      expect(getByText('Ebook Tags vs. Staged Values')).toBeTruthy();
      expect(getByText('9781234567890')).toBeTruthy();
      expect(getByText('Raw Tags (3)')).toBeTruthy();
    });

    // Audio-only fields (Narrators) and Reset button are omitted on the Ebook tab
    expect(queryByText('Narrators')).toBeNull();
    expect(queryByText('Reset to file tags')).toBeNull();

    // Expand ebook raw tags
    fireEvent.click(getByText('Raw Tags (3)'));
    expect(getByText('dc:identifier[ISBN]')).toBeTruthy();
    expect(getByText('meta:calibre:series')).toBeTruthy();

    // Switching back to Audiobook and returning to Ebook uses cache (2 total calls, not 4)
    fireEvent.click(audioTab);
    fireEvent.click(ebookTab);
    expect(spy).toHaveBeenCalledTimes(2);

    // Uncheck ISBN and Publisher to pull from ebook
    fireEvent.click(getByLabelText('Use staged ISBN'));
    fireEvent.click(getByLabelText('Use staged Publisher'));
    fireEvent.click(getByRole('button', { name: 'Apply (2 from ebook)' }));

    expect(onRevertFields).toHaveBeenCalledTimes(1);
    const [calledItem, calledFields, calledSource] = onRevertFields.mock.calls[0] as unknown as [
      InboxStagedItem,
      string[],
      { isbn: string | null; publisher: string | null; authors: string[] },
    ];
    expect(calledItem).toBe(comboItem);
    expect(calledFields).toEqual(['publisher', 'isbn']);
    expect(calledSource.isbn).toBe('9781234567890');
    expect(calledSource.publisher).toBe('Ebook Press');
    expect(calledSource.authors).toEqual(['Matched Author']);
    expect(onClose).toHaveBeenCalledTimes(1);

    spy.mockRestore();
  });

  it('does not render combo tabs for audio-only items', async () => {
    const spy = spyOn(inboxApi, 'getInboxFileMetadata').mockResolvedValue({
      relativePath: 'Author/Book One/01.m4b',
      filename: '01.m4b',
      sizeBytes: 1024,
      durationSec: 3600,
      codec: 'aac',
      bitrate: 128000,
      channels: 2,
      channelLayout: 'stereo',
      sampleRate: 44100,
      hasEmbeddedCover: false,
      parsed: {
        title: 'Raw File Title',
        subtitle: null,
        album: null,
        artist: null,
        albumArtist: null,
        narrator: null,
        series: null,
        seriesIndex: null,
        publisher: null,
        publishedYear: null,
        publishedDate: null,
        language: null,
        asin: null,
        isbn: null,
        genres: [],
        tags: [],
        description: null,
        trackNumber: null,
        discNumber: null,
        explicit: false,
        abridged: false,
      },
      chapters: [],
      rawTags: {},
    });

    const { queryByRole } = render(
      <InboxEmbeddedMetadataModal item={makeItem()} onClose={() => {}} />
    );

    expect(queryByRole('tab', { name: /Audiobook/i })).toBeNull();
    expect(queryByRole('tab', { name: /Ebook/i })).toBeNull();
    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });

    spy.mockRestore();
  });
});
