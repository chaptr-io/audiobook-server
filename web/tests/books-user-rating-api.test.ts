import { afterEach, describe, expect, it } from 'bun:test';
import { booksApi } from '../src/lib/api/books';

describe('booksApi.saveBookUserRating', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('sends PUT with Content-Type: application/json and serialized body', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          bookId: 'book-123',
          rating: 4.5,
          review: null,
          createdAt: '2026-12-20T00:00:00.000Z',
          updatedAt: '2026-12-20T00:00:00.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const result = await booksApi.saveBookUserRating('book-123', { rating: 4.5 });

    expect(result.rating).toBe(4.5);
    expect(capturedUrl).toBe('/api/books/book-123/user-rating');
    expect(capturedInit?.method).toBe('PUT');
    expect(new Headers(capturedInit?.headers).get('content-type')).toBe('application/json');
    expect(capturedInit?.body).toBe(JSON.stringify({ rating: 4.5 }));
  });
});
