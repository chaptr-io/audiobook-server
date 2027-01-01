import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { BookMetadataEditor } from '../src/components/book-detail/BookMetadataEditor';
import { api } from '../src/lib/api';
import type { BookDetail, BookSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBookDetail(overrides: Partial<BookDetail> = {}): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: "The Android's Dream",
    subtitle: null,
    author: 'John Scalzi',
    authors: [{ id: 'author-1', name: 'John Scalzi' }],
    narrator: 'Wil Wheaton',
    narrators: [{ id: 'narrator-1', name: 'Wil Wheaton' }],
    series: null,
    seriesIndex: null,
    seriesList: [],
    publisher: 'Audible Studios',
    description: null,
    publishedYear: 2010,
    publishedDate: '2010-12-07',
    genres: [],
    tags: [],
    language: 'English',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    dramatized: false,
    durationSec: 3600,
    sizeBytes: 1024,
    chapterCount: 0,
    isSingleFile: true,
    hasCover: false,
    coverUrl: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    isOrganized: false,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    missingAt: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    progress: null,
    relativePath: 'John Scalzi/The Androids Dream',
    fullPath: '/audiobooks/John Scalzi/The Androids Dream',
    folderFullPath: '/audiobooks/John Scalzi/The Androids Dream',
    folderId: null,
    pathKind: 'folder',
    tracks: [],
    chapters: [],
    bookmarks: [],
    ebooks: [],
    ...overrides,
  };
}

describe('BookMetadataEditor', () => {
  let dom: DomTestEnvironment;
  const originalUpdateBook = api.updateBook;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(async () => {
    api.updateBook = originalUpdateBook;
    cleanup();
    // Flush Tiptap's deferred unmount destroy() timer before removing window
    await new Promise((resolve) => setTimeout(resolve, 0));
    dom.cleanup();
  });

  it('omits the sidecar checkbox and always submits writeSidecar: true', async () => {
    const detail = makeBookDetail();
    const savedBook: BookSummary = { ...detail };
    const updateMock = mock(
      async (_id: string, _payload: Parameters<typeof api.updateBook>[1]) => ({
        book: savedBook,
        sidecarWritten: true,
      })
    );
    api.updateBook = updateMock;

    const onSaved = mock(() => {});
    const onCancel = mock(() => {});

    const { container, getByDisplayValue, getByRole, queryByText } = render(
      <BookMetadataEditor detail={detail} onSaved={onSaved} onCancel={onCancel} />
    );

    expect(container.querySelector('input[name="writeSidecar"]')).toBeNull();
    expect(queryByText(/Also save sidecar/i)).toBeNull();

    const saveButton = getByRole('button', { name: /Save Metadata/i }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    const titleInput = getByDisplayValue("The Android's Dream");
    fireEvent.change(titleInput, { target: { value: "The Android's Dream (Revised)" } });
    expect(saveButton.disabled).toBe(false);

    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0]?.[0]).toBe('book-1');
    expect(updateMock.mock.calls[0]?.[1]).toMatchObject({
      title: "The Android's Dream (Revised)",
      writeSidecar: true,
    });
    expect(onSaved).toHaveBeenCalledWith(savedBook, true);
  });
});
