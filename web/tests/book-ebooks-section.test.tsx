import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookEbooksSection } from '../src/components/book-detail/BookEbooksSection';
import type { BookEbook } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeEbook(overrides: Partial<BookEbook> = {}): BookEbook {
  const id = overrides.id ?? 'ebk-1';
  return {
    id,
    bookId: 'book-1',
    label: null,
    isPrimary: true,
    format: 'epub',
    filename: 'Project Hail Mary.epub',
    mimeType: 'application/epub+zip',
    sizeBytes: 1_048_576,
    sha256: `sha-${id}`,
    storageKind: 'library',
    source: 'scan',
    createdAt: '2026-12-30T00:00:00Z',
    updatedAt: '2026-12-30T00:00:00Z',
    downloadUrl: `/api/books/book-1/ebooks/${id}/file`,
    alignment: null,
    readingProgress: null,
    ...overrides,
  };
}

describe('BookEbooksSection', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    dom.cleanup();
  });

  it('auto-expands when multiple ebooks exist, shows per-ebook progress, and supports set-primary + label edit + align', async () => {
    const epub = makeEbook({
      id: 'ebk-epub',
      isPrimary: true,
      format: 'epub',
      filename: 'Book.epub',
      readingProgress: {
        bookId: 'book-1',
        ebookId: 'ebk-epub',
        cfi: 'epubcfi(/6/4)',
        fraction: 0.42,
        chapterIndex: 3,
        chapterTitle: 'Chapter 4',
        chapterFraction: 0.5,
        ebookSha256: 'sha-ebk-epub',
        clientUpdatedAt: '2026-12-30T10:00:00Z',
        serverUpdatedAt: '2026-12-30T10:00:00Z',
      },
    });
    const pdf = makeEbook({
      id: 'ebk-pdf',
      isPrimary: false,
      format: 'pdf',
      label: 'Illustrated Maps',
      filename: 'Book-Maps.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 5_242_880,
      storageKind: 'managed',
      readingProgress: {
        bookId: 'book-1',
        ebookId: 'ebk-pdf',
        cfi: 'page:12',
        fraction: 0.15,
        chapterIndex: null,
        chapterTitle: 'Page 12',
        chapterFraction: null,
        ebookSha256: 'sha-ebk-pdf',
        clientUpdatedAt: '2026-12-30T11:00:00Z',
        serverUpdatedAt: '2026-12-30T11:00:00Z',
      },
    });

    const onAddEbook = mock(() => {});
    const onSetPrimary = mock(async (_ebook: BookEbook) => {});
    const onUpdateLabel = mock(async (_ebook: BookEbook, _label: string | null) => {});
    const onAlignEbook = mock((_ebook: BookEbook) => {});
    const onRequestRemoveEbook = mock((_ebook: BookEbook) => {});

    const view = render(
      <MemoryRouter>
        <BookEbooksSection
          bookId="book-1"
          ebooks={[epub, pdf]}
          hasAudio={true}
          isAdmin={true}
          canDownload={true}
          busy={false}
          onAddEbook={onAddEbook}
          onSetPrimary={onSetPrimary}
          onUpdateLabel={onUpdateLabel}
          onAlignEbook={onAlignEbook}
          onRequestRemoveEbook={onRequestRemoveEbook}
        />
      </MemoryRouter>
    );

    // Auto-expanded because ebooks.length > 1
    expect(view.getByText('Book.epub')).toBeTruthy();
    expect(view.getByText('Illustrated Maps')).toBeTruthy();
    expect(view.getByText('42% read · Chapter 4')).toBeTruthy();
    expect(view.getByText('15% read · Page 12')).toBeTruthy();
    expect(view.getByText('Server-managed')).toBeTruthy();

    // Only EPUB gets Align button; PDF does not
    expect(view.getByRole('button', { name: 'Align Book.epub' })).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Align Illustrated Maps' })).toBeNull();

    // Promote PDF to primary
    fireEvent.click(view.getByRole('button', { name: 'Set Illustrated Maps as primary' }));
    await waitFor(() => {
      expect(onSetPrimary).toHaveBeenCalledTimes(1);
    });
    expect(onSetPrimary.mock.calls[0]?.[0]).toEqual(pdf);

    // Open Edit Label modal for PDF — Save is disabled until dirty
    fireEvent.click(view.getByRole('button', { name: 'Edit label for Illustrated Maps' }));
    const dialog = within(document.body).getByRole('dialog');
    const saveBtn = within(dialog).getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    const input = within(dialog).getByLabelText('Label (optional)') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Collector Maps PDF' } });
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(onUpdateLabel).toHaveBeenCalledTimes(1);
    });
    expect(onUpdateLabel.mock.calls[0]).toEqual([pdf, 'Collector Maps PDF']);

    // Request remove on PDF
    fireEvent.click(view.getByRole('button', { name: 'Remove Illustrated Maps' }));
    expect(onRequestRemoveEbook).toHaveBeenCalledTimes(1);
    expect(onRequestRemoveEbook.mock.calls[0]?.[0]).toEqual(pdf);
  });

  it('disables removing the last remaining ebook on an ebook-only book', () => {
    const onlyEbook = makeEbook({ id: 'ebk-only', filename: 'Solo.epub', isPrimary: true });

    const view = render(
      <MemoryRouter>
        <BookEbooksSection
          bookId="book-1"
          ebooks={[onlyEbook]}
          hasAudio={false}
          isAdmin={true}
          canDownload={false}
          busy={false}
          onAddEbook={mock(() => {})}
          onSetPrimary={mock(async () => {})}
          onUpdateLabel={mock(async () => {})}
          onAlignEbook={mock(() => {})}
          onRequestRemoveEbook={mock(() => {})}
        />
      </MemoryRouter>
    );

    // Single ebook starts collapsed; expand it
    fireEvent.click(view.getByRole('button', { name: /Ebooks/i }));
    const removeBtn = view.getByRole('button', {
      name: 'Remove Solo.epub',
    }) as HTMLButtonElement;
    expect(removeBtn.disabled).toBe(true);
    expect(view.queryByRole('button', { name: 'Align Solo.epub' })).toBeNull();
  });
});
