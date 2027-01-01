import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { BookCoverControls } from '../src/components/book-detail/BookCoverControls';
import { api } from '../src/lib/api';
import type { BookDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;
const originalImportBookCoverFromUrl = api.importBookCoverFromUrl;

function makeBookDetail(overrides: Partial<BookDetail> = {}): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Project Hail Mary',
    subtitle: null,
    author: 'Andy Weir',
    narrator: 'Ray Porter',
    series: null,
    seriesIndex: null,
    authors: [{ id: 'a1', name: 'Andy Weir' }],
    narrators: [{ id: 'n1', name: 'Ray Porter' }],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: 2021,
    publishedDate: '2021-05-04',
    genres: [],
    tags: [],
    language: 'en',
    asin: 'B08G9PRS1K',
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 58000,
    sizeBytes: 1000,
    chapterCount: 0,
    isSingleFile: true,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: true,
    matchedSource: 'audible',
    matchedMethod: 'quick',
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: {
      bookId: 'book-1',
      trackId: 't1',
      positionSec: 10,
      isFinished: false,
      finishedAt: null,
      clientUpdatedAt: '2026-01-01T00:00:00.000Z',
      serverUpdatedAt: '2026-01-01T00:00:00.000Z',
    },
    folderId: 'f1',
    folderFullPath: '/books',
    relativePath: 'Project Hail Mary',
    fullPath: '/books/Project Hail Mary',
    pathKind: 'folder',
    tracks: [],
    chapters: [],
    bookmarks: [],
    ebooks: [],
    ...overrides,
  };
}

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(async () => {
  api.importBookCoverFromUrl = originalImportBookCoverFromUrl;
  await act(async () => {
    cleanup();
  });
  dom.cleanup();
});

describe('BookCoverControls', () => {
  it('opens a Base UI popover menu with arrow-key navigation and closes on Escape', () => {
    const { getByRole, queryByRole } = render(
      <BookCoverControls
        detail={makeBookDetail()}
        onCoverUpdated={mock(() => {})}
        onStatusMsg={mock(() => {})}
      />
    );

    const trigger = getByRole('button', { name: 'Change cover' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(queryByRole('menu')).toBeNull();

    fireEvent.click(trigger);

    const menu = getByRole('menu', { name: 'Change cover options' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const uploadItem = getByRole('menuitem', { name: 'Upload image' });
    const importUrlItem = getByRole('menuitem', { name: 'Import from URL' });
    const searchItem = getByRole('menuitem', { name: 'Search images' });

    uploadItem.focus();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(importUrlItem);

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(searchItem);

    fireEvent.keyDown(menu, { key: 'Home' });
    expect(document.activeElement).toBe(uploadItem);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(queryByRole('menu')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('switches into the URL import dialog, submits, closes, and resets to menu on reopen', async () => {
    const onCoverUpdated = mock(() => {});
    const onStatusMsg = mock(() => {});
    const importSpy = mock(async () => ({
      coverUrl: '/api/books/book-1/cover?v=2',
      sidecarWritten: true,
      coverPalette: null,
    }));
    api.importBookCoverFromUrl = importSpy;

    const { getByRole, queryByRole } = render(
      <BookCoverControls
        detail={makeBookDetail()}
        onCoverUpdated={onCoverUpdated}
        onStatusMsg={onStatusMsg}
      />
    );

    const trigger = getByRole('button', { name: 'Change cover' });
    fireEvent.click(trigger);
    fireEvent.click(getByRole('menuitem', { name: 'Import from URL' }));

    expect(queryByRole('menu')).toBeNull();
    const dialog = getByRole('dialog', { name: 'Import cover from URL' });
    expect(dialog).toBeTruthy();

    const urlInput = getByRole('textbox', { name: 'Cover image URL' });
    expect(document.activeElement).toBe(urlInput);

    // Closing via Escape resets back to menu mode on next open
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(queryByRole('dialog')).toBeNull();

    fireEvent.click(trigger);
    expect(getByRole('menu', { name: 'Change cover options' })).toBeTruthy();

    // Switch to URL mode and submit
    fireEvent.click(getByRole('menuitem', { name: 'Import from URL' }));
    const nextUrlInput = getByRole('textbox', { name: 'Cover image URL' });
    fireEvent.change(nextUrlInput, { target: { value: 'https://example.com/cover.jpg' } });
    fireEvent.click(getByRole('button', { name: 'Fetch' }));

    await waitFor(() => {
      expect(importSpy).toHaveBeenCalledWith('book-1', 'https://example.com/cover.jpg', true);
    });
    expect(onCoverUpdated).toHaveBeenCalledTimes(1);
    expect(queryByRole('dialog')).toBeNull();
  });

  it('closes the popover when navigating to a different book', () => {
    const onCoverUpdated = mock(() => {});
    const onStatusMsg = mock(() => {});

    const { getByRole, queryByRole, rerender } = render(
      <BookCoverControls
        detail={makeBookDetail({ id: 'book-1' })}
        onCoverUpdated={onCoverUpdated}
        onStatusMsg={onStatusMsg}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Change cover' }));
    expect(getByRole('menu', { name: 'Change cover options' })).toBeTruthy();

    rerender(
      <BookCoverControls
        detail={makeBookDetail({ id: 'book-2', title: 'The Martian' })}
        onCoverUpdated={onCoverUpdated}
        onStatusMsg={onStatusMsg}
      />
    );

    expect(queryByRole('menu')).toBeNull();
  });
});
