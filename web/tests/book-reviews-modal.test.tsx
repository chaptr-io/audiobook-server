import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { BookReviewsModal } from '../src/components/book-detail/BookReviewsModal';
import { api } from '../src/lib/api';
import type { BookReviewsResponse } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;
const originalGetBookReviews = api.getBookReviews;

function makeReviewsResponse(overrides: Partial<BookReviewsResponse> = {}): BookReviewsResponse {
  return {
    source: 'audible',
    availableProviders: ['audible', 'hardcover'],
    region: 'us',
    sourceUrl: 'https://www.audible.com/pd/B000123',
    overallRating: 4.8,
    performanceRating: 4.8,
    storyRating: 4.7,
    ratingCount: 636,
    starCounts: { 5: 538, 4: 56, 3: 29, 2: 8, 1: 5 },
    page: 1,
    hasMore: true,
    reviews: [
      {
        id: 'rev-1',
        authorName: 'Victor',
        title: 'Worth the wait',
        body: 'Great continuation of the series.',
        overallRating: 5,
        performanceRating: 5,
        storyRating: 5,
        submissionDate: '2024-04-21T00:00:00Z',
        helpfulCount: 3,
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(async () => {
  api.getBookReviews = originalGetBookReviews;
  await act(async () => {
    cleanup();
  });
  dom.cleanup();
});

describe('BookReviewsModal', () => {
  it('fetches reviews only once on initial open and uses stable full height without resize flash', async () => {
    const getBookReviews = mock(async (..._args: Parameters<typeof api.getBookReviews>) =>
      makeReviewsResponse()
    );
    api.getBookReviews = getBookReviews;

    render(
      <BookReviewsModal
        isOpen={true}
        bookId="book-1"
        bookTitle="Reborn: Apocalypse, Volume 4"
        seriesName="Reborn: Apocalypse"
        seriesIndex="4"
        region="us"
        onClose={mock(() => {})}
      />
    );

    const dialog = within(document.body).getByRole('dialog', {
      name: 'Customer reviews for Reborn: Apocalypse, Volume 4',
    });
    expect(dialog.className).toContain('h-full');
    expect(dialog.className).not.toMatch(/h-\[[^\]]*(vh|dvh)\]/);

    // Wait for initial load to settle
    await waitFor(() => {
      expect(within(dialog).getByText('Worth the wait')).toBeTruthy();
    });

    // Must not re-fetch when resolving default provider from server response
    expect(getBookReviews).toHaveBeenCalledTimes(1);

    // Clicking the already-active provider tab must not trigger a redundant fetch
    fireEvent.click(within(dialog).getByRole('button', { name: 'Audible' }));
    expect(getBookReviews).toHaveBeenCalledTimes(1);

    // Load more forwards the resolved provider even when user never clicked a tab
    fireEvent.click(within(dialog).getByRole('button', { name: 'Load more reviews' }));
    await waitFor(() => {
      expect(getBookReviews).toHaveBeenCalledTimes(2);
    });
    expect(getBookReviews.mock.calls[1]?.[1]).toMatchObject({
      page: 2,
      provider: 'audible',
    });
  });

  it('keeps filter controls mounted while refetching sort changes and switches providers cleanly', async () => {
    const resolveNextRef: { current: ((value: BookReviewsResponse) => void) | null } = {
      current: null,
    };
    const getBookReviews = mock((_bookId: string, opts?: { provider?: string; sort?: string }) => {
      if (opts?.provider === 'hardcover') {
        return Promise.resolve(
          makeReviewsResponse({
            source: 'hardcover',
            sourceUrl: 'https://hardcover.app/books/reborn-4',
            reviews: [
              {
                id: 'hc-1',
                authorName: 'Alex',
                title: 'Hardcover review',
                body: 'Solid read.',
                overallRating: 4,
                performanceRating: null,
                storyRating: null,
                submissionDate: '2024-05-01T00:00:00Z',
                helpfulCount: 1,
              },
            ],
          })
        );
      }
      if (opts?.sort === 'recent') {
        return new Promise<BookReviewsResponse>((resolve) => {
          resolveNextRef.current = resolve;
        });
      }
      return Promise.resolve(makeReviewsResponse());
    });
    api.getBookReviews = getBookReviews;

    render(
      <BookReviewsModal
        isOpen={true}
        bookId="book-1"
        bookTitle="Reborn: Apocalypse, Volume 4"
        region="us"
        onClose={mock(() => {})}
      />
    );

    const dialog = within(document.body).getByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText('Worth the wait')).toBeTruthy();
    });

    // Switch sort to Most Recent: controls remain mounted while loading spinner renders in list area
    fireEvent.click(within(dialog).getByRole('button', { name: 'Most Recent' }));
    await waitFor(() => {
      expect(within(dialog).getByText('Loading reviews…')).toBeTruthy();
    });
    expect(within(dialog).getByPlaceholderText('Search loaded reviews…')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Most Helpful' })).toBeTruthy();

    resolveNextRef.current?.(makeReviewsResponse());
    await waitFor(() => {
      expect(within(dialog).getByText('Worth the wait')).toBeTruthy();
    });

    // Switch to Hardcover tab
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hardcover' }));
    await waitFor(() => {
      expect(within(dialog).getByText('Hardcover review')).toBeTruthy();
    });
    expect(within(dialog).getByText('View all on Hardcover')).toBeTruthy();
  });

  it('discards stale load-more responses when sort changes mid-flight', async () => {
    let resolveLoadMore: ((value: BookReviewsResponse) => void) | null = null;
    const getBookReviews = mock((_bookId: string, opts?: { page?: number; sort?: string }) => {
      if (opts?.page === 2) {
        return new Promise<BookReviewsResponse>((resolve) => {
          resolveLoadMore = resolve;
        });
      }
      if (opts?.sort === 'recent') {
        return Promise.resolve(
          makeReviewsResponse({
            page: 1,
            hasMore: false,
            reviews: [
              {
                id: 'recent-1',
                authorName: 'Jordan',
                title: 'Newest review',
                body: 'Just finished listening.',
                overallRating: 5,
                performanceRating: 5,
                storyRating: 5,
                submissionDate: '2025-01-10T00:00:00Z',
                helpfulCount: 0,
              },
            ],
          })
        );
      }
      return Promise.resolve(makeReviewsResponse());
    });
    api.getBookReviews = getBookReviews;

    render(
      <BookReviewsModal
        isOpen={true}
        bookId="book-1"
        bookTitle="Reborn: Apocalypse, Volume 4"
        region="us"
        onClose={mock(() => {})}
      />
    );

    const dialog = within(document.body).getByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText('Worth the wait')).toBeTruthy();
    });

    // Trigger load more, then immediately switch sort to Most Recent before page 2 resolves
    fireEvent.click(within(dialog).getByRole('button', { name: 'Load more reviews' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Most Recent' }));

    await waitFor(() => {
      expect(within(dialog).getByText('Newest review')).toBeTruthy();
    });

    // Resolve stale page 2 response — must be discarded and not merged into Most Recent list
    await act(async () => {
      resolveLoadMore?.(
        makeReviewsResponse({
          page: 2,
          hasMore: false,
          reviews: [
            {
              id: 'stale-page-2',
              authorName: 'Stale',
              title: 'Stale helpful page 2',
              body: 'Should never appear after sort switch.',
              overallRating: 3,
              performanceRating: 3,
              storyRating: 3,
              submissionDate: '2023-01-01T00:00:00Z',
              helpfulCount: 1,
            },
          ],
        })
      );
    });

    expect(within(dialog).queryByText('Stale helpful page 2')).toBeNull();
    expect(within(dialog).getByText('Newest review')).toBeTruthy();
  });

  it('adjusts review font size with A+/A− controls and persists the selection', async () => {
    window.localStorage.removeItem('audiobook_review_font_size');
    api.getBookReviews = mock(async () => makeReviewsResponse());

    const { unmount } = render(
      <BookReviewsModal
        isOpen={true}
        bookId="book-1"
        bookTitle="Reborn: Apocalypse, Volume 4"
        region="us"
        onClose={mock(() => {})}
      />
    );

    const dialog = within(document.body).getByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText('Worth the wait')).toBeTruthy();
    });

    const decreaseBtn = within(dialog).getByRole('button', {
      name: 'Decrease review font size',
    }) as HTMLButtonElement;
    const increaseBtn = within(dialog).getByRole('button', {
      name: 'Increase review font size',
    }) as HTMLButtonElement;

    expect(decreaseBtn.disabled).toBe(true);
    expect(increaseBtn.disabled).toBe(false);
    expect(within(dialog).getByText('Great continuation of the series.').className).toContain(
      'text-xs'
    );

    // Step up: sm -> md -> lg -> xl
    fireEvent.click(increaseBtn);
    expect(decreaseBtn.disabled).toBe(false);
    expect(within(dialog).getByText('Great continuation of the series.').className).toContain(
      'text-sm'
    );
    expect(within(dialog).getByText('Worth the wait').className).toContain('text-base');

    fireEvent.click(increaseBtn);
    expect(within(dialog).getByText('Great continuation of the series.').className).toContain(
      'text-base'
    );

    fireEvent.click(increaseBtn);
    expect(increaseBtn.disabled).toBe(true);
    expect(within(dialog).getByText('Great continuation of the series.').className).toContain(
      'text-lg'
    );
    expect(window.localStorage.getItem('audiobook_review_font_size')).toBe('xl');

    // Persists across remounts
    unmount();
    render(
      <BookReviewsModal
        isOpen={true}
        bookId="book-1"
        bookTitle="Reborn: Apocalypse, Volume 4"
        region="us"
        onClose={mock(() => {})}
      />
    );

    const reopenedDialog = within(document.body).getByRole('dialog');
    await waitFor(() => {
      expect(within(reopenedDialog).getByText('Great continuation of the series.')).toBeTruthy();
    });
    expect(
      within(reopenedDialog).getByText('Great continuation of the series.').className
    ).toContain('text-lg');

    // Step back down
    fireEvent.click(
      within(reopenedDialog).getByRole('button', { name: 'Decrease review font size' })
    );
    expect(
      within(reopenedDialog).getByText('Great continuation of the series.').className
    ).toContain('text-base');
    expect(window.localStorage.getItem('audiobook_review_font_size')).toBe('lg');
  });
});
