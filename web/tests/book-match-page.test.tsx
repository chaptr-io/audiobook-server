import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import { HeaderBackProvider } from '../src/context/HeaderBackContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import { BookMatchPage } from '../src/pages/BookMatchPage';
import type { BookDetail, BookSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const BOOK_DETAIL = {
  id: 'book-1',
  title: 'Unique',
  subtitle: null,
  author: 'Sean Oswald',
  authors: [{ id: 'author-1', name: 'Sean Oswald' }],
  narrator: 'Travis Baldree',
  narrators: [{ id: 'narrator-1', name: 'Travis Baldree' }],
  series: 'Welcome to the Multiverse',
  seriesIndex: '12',
  seriesList: [{ name: 'Welcome to the Multiverse', sequence: '12' }],
  publisher: 'Podium Audio',
  publishedYear: 2026,
  publishedDate: null,
  description: null,
  genres: [],
  tags: [],
  language: 'English',
  asin: null,
  isbn: null,
  explicit: false,
  abridged: false,
  dramatized: false,
  durationSec: 78600,
  coverUrl: null,
  fullPath: '/audiobooks/Sean Oswald/Unique.m4b',
  audioTranscript: 'GraphicAudio presents Unique by Sean Oswald, narrated by Travis Baldree.',
  tracks: [],
} as unknown as BookDetail;

describe('BookMatchPage', () => {
  let dom: DomTestEnvironment;
  let getBookSpy: ReturnType<typeof spyOn>;
  let searchSpy: ReturnType<typeof spyOn>;
  let settingsSpy: ReturnType<typeof spyOn>;
  let updateBookSpy: ReturnType<typeof spyOn>;
  let customToastSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    dom = setupDomEnvironment();
    getBookSpy = spyOn(api, 'getBook').mockResolvedValue(BOOK_DETAIL);
    searchSpy = spyOn(api, 'searchBookAudible').mockResolvedValue({
      items: [],
      confidences: {},
      suggestedQueries: [],
      searchInfo: {
        appliedTitle: 'Unique',
        appliedAuthor: 'Sean Oswald',
        mode: 'title',
        fallbackUsed: false,
        note: null,
        attempts: 1,
      },
    });
    settingsSpy = spyOn(api, 'getAutoMatchSettings').mockResolvedValue({
      providers: [{ id: 'audible', enabled: true }],
      ebookProviders: [
        { id: 'hardcover', enabled: true },
        { id: 'google_books', enabled: true },
        { id: 'open_library', enabled: true },
      ],
      enrichAudibleWithAudnexus: true,
      minConfidence: 60,
      confidentMatchThreshold: 85,
    });
    updateBookSpy = spyOn(api, 'updateBook').mockResolvedValue({
      book: {
        ...BOOK_DETAIL,
        publisher: 'GraphicAudio',
      } as unknown as BookSummary,
      sidecarWritten: true,
    });
    customToastSpy = spyOn(toast, 'custom').mockImplementation(() => 'toast-1');
  });

  afterEach(() => {
    getBookSpy.mockRestore();
    searchSpy.mockRestore();
    settingsSpy.mockRestore();
    updateBookSpy.mockRestore();
    customToastSpy.mockRestore();
    cleanup();
    dom.cleanup();
  });

  it('redirects non-admins back to the book detail page', async () => {
    const { getByText } = render(
      <MemoryRouter initialEntries={['/books/book-1/match']}>
        <PlayerProvider>
          <HeaderBackProvider>
            <Routes>
              <Route
                path="/books/:id/match"
                element={
                  <BookMatchPage
                    isAdmin={false}
                    coverVersions={{}}
                    onBookUpdated={() => {}}
                    onEmbedJobUpdate={() => {}}
                    onBatchJobStarted={() => {}}
                  />
                }
              />
              <Route path="/books/:id" element={<div>Book Detail Destination</div>} />
            </Routes>
          </HeaderBackProvider>
        </PlayerProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getByText('Book Detail Destination')).toBeTruthy();
    });
    expect(getBookSpy).not.toHaveBeenCalled();
  });

  it('loads the book, updates metadata on Apply selected, and navigates back to /books/:id', async () => {
    const updatedBooks: BookSummary[] = [];

    const { getByRole, getByText } = render(
      <MemoryRouter initialEntries={['/books/book-1/match']}>
        <PlayerProvider>
          <HeaderBackProvider>
            <Routes>
              <Route
                path="/books/:id/match"
                element={
                  <BookMatchPage
                    isAdmin
                    coverVersions={{}}
                    onBookUpdated={(book) => {
                      updatedBooks.push(book);
                    }}
                    onEmbedJobUpdate={() => {}}
                    onBatchJobStarted={() => {}}
                  />
                }
              />
              <Route path="/books/:id" element={<div>Book Detail Destination</div>} />
            </Routes>
          </HeaderBackProvider>
        </PlayerProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getByRole('heading', { name: 'Match with Auto' })).toBeTruthy();
      expect(searchSpy).toHaveBeenCalledTimes(1);
      expect(
        (getByRole('button', { name: 'Identify from Audio (Saved)' }) as HTMLButtonElement).disabled
      ).toBe(false);
    });

    fireEvent.click(getByRole('button', { name: 'Identify from Audio (Saved)' }));
    const publisherCheckbox = await waitFor(() => getByRole('checkbox', { name: /Publisher:/i }));
    fireEvent.click(publisherCheckbox);
    fireEvent.click(getByRole('button', { name: 'Apply selected (1)' }));

    await waitFor(() => {
      expect(getByText('Book Detail Destination')).toBeTruthy();
    });

    expect(updatedBooks).toHaveLength(1);
    expect(updatedBooks[0]?.id).toBe('book-1');
    expect(customToastSpy).toHaveBeenCalledTimes(1);
  });

  it('navigates back to /books/:id when clicking the page header back button', async () => {
    const { getByRole, getByText } = render(
      <MemoryRouter initialEntries={['/books/book-1/match']}>
        <PlayerProvider>
          <HeaderBackProvider>
            <Routes>
              <Route
                path="/books/:id/match"
                element={
                  <BookMatchPage
                    isAdmin
                    coverVersions={{}}
                    onBookUpdated={() => {}}
                    onEmbedJobUpdate={() => {}}
                    onBatchJobStarted={() => {}}
                  />
                }
              />
              <Route path="/books/:id" element={<div>Book Detail Destination</div>} />
            </Routes>
          </HeaderBackProvider>
        </PlayerProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getByRole('button', { name: 'Back to Unique' })).toBeTruthy();
    });

    fireEvent.click(getByRole('button', { name: 'Back to Unique' }));

    await waitFor(() => {
      expect(getByText('Book Detail Destination')).toBeTruthy();
    });
  });
});
