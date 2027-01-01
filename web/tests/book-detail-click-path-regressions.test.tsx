import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { BookUserReviewSection } from '../src/components/book-detail/BookUserReviewSection';
import { CoverImageSearchModal } from '../src/components/book-detail/CoverImageSearchModal';
import { api } from '../src/lib/api';
import { booksApi } from '../src/lib/api/books';
import type { BookDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;
const originalSaveBookUserRating = booksApi.saveBookUserRating;
const originalSearchCoverImages = api.searchCoverImages;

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
  booksApi.saveBookUserRating = originalSaveBookUserRating;
  api.searchCoverImages = originalSearchCoverImages;
  await act(async () => {
    cleanup();
  });
  dom.cleanup();
});

describe('BookUserReviewSection', () => {
  it('preserves an unsaved review draft when saving a star rating', async () => {
    booksApi.saveBookUserRating = mock(
      async (_bookId: string, body: { rating?: number | null; review?: string | null }) => ({
        bookId: 'book-1',
        rating: body.rating ?? null,
        review: null,
        createdAt: '2026-01-02T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      })
    );

    function Harness() {
      const [rating, setRating] = useState<number | null>(null);
      const [review, setReview] = useState<string | null>(null);
      return (
        <BookUserReviewSection
          bookId="book-1"
          initialRating={rating}
          initialReview={review}
          updatedAt={null}
          defaultOpen={true}
          onUpdated={(next) => {
            setRating(next.rating);
            setReview(next.review);
          }}
        />
      );
    }

    const { getByRole, getByPlaceholderText } = render(<Harness />);

    fireEvent.click(getByRole('button', { name: '+ Add a review' }));
    const textarea = getByPlaceholderText(
      'Write your thoughts about this audiobook...'
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Unsaved draft thoughts' } });
    expect(textarea.value).toBe('Unsaved draft thoughts');

    // Click 5-star rating — parent updates initialRating to 5 while initialReview remains null
    fireEvent.click(getByRole('button', { name: 'Rate 5 stars' }));

    await waitFor(() => {
      expect(booksApi.saveBookUserRating).toHaveBeenCalledTimes(1);
    });

    // Unsaved draft must still be intact and editor must stay open
    const stillVisible = getByPlaceholderText(
      'Write your thoughts about this audiobook...'
    ) as HTMLTextAreaElement;
    expect(stillVisible.value).toBe('Unsaved draft thoughts');
  });
});

describe('CoverImageSearchModal', () => {
  it('does not re-run search or wipe custom results when detail updates with a playback progress tick', async () => {
    const searchCoverImages = mock(async (q: string) => ({
      results: [
        {
          title: `Result for ${q}`,
          imageUrl: `https://example.com/${encodeURIComponent(q)}.jpg`,
          thumbnailUrl: `https://example.com/${encodeURIComponent(q)}-thumb.jpg`,
          width: 500,
          height: 500,
          sourceUrl: null,
        },
      ],
    }));
    api.searchCoverImages = searchCoverImages;

    const initialDetail = makeBookDetail();
    const { rerender } = render(
      <CoverImageSearchModal
        detail={initialDetail}
        onClose={mock(() => {})}
        onCoverUpdated={mock(() => {})}
        onStatusMsg={mock(() => {})}
      />
    );

    const dialog = within(document.body).getByRole('dialog');
    await waitFor(() => {
      expect(searchCoverImages).toHaveBeenCalledTimes(1);
    });

    // User enters a custom search query
    const input = within(dialog).getByPlaceholderText('Search for cover art...');
    fireEvent.change(input, { target: { value: 'custom art query' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(within(dialog).getByText('Result for custom art query')).toBeTruthy();
    });
    expect(searchCoverImages).toHaveBeenCalledTimes(2);

    // Simulate a playback progress tick producing a new BookDetail reference with same id
    rerender(
      <CoverImageSearchModal
        detail={makeBookDetail({
          progress: {
            bookId: 'book-1',
            trackId: 't1',
            positionSec: 42,
            isFinished: false,
            finishedAt: null,
            clientUpdatedAt: '2026-01-01T00:00:32.000Z',
            serverUpdatedAt: '2026-01-01T00:00:32.000Z',
          },
        })}
        onClose={mock(() => {})}
        onCoverUpdated={mock(() => {})}
        onStatusMsg={mock(() => {})}
      />
    );

    // Must not trigger another search or wipe custom results
    expect(searchCoverImages).toHaveBeenCalledTimes(2);
    expect(within(dialog).getByText('Result for custom art query')).toBeTruthy();
  });
});
