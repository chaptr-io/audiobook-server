import { describe, expect, it } from 'bun:test';
import { lookupBookRating } from './refresh-ratings';

describe('lookupBookRating', () => {
  it('fetches rating directly from Audible catalog when ASIN is present', async () => {
    const fetchFn = async (input: string | URL | Request) => {
      const url = String(input);
      expect(url).toContain('api.audible.com/1.0/catalog/products/B08G9PRS1K');
      expect(url).toContain('rating');
      return new Response(
        JSON.stringify({
          product: {
            asin: 'B08G9PRS1K',
            title: 'Project Hail Mary',
            rating: {
              overall_distribution: {
                display_average_rating: 4.86,
                num_ratings: 125430,
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const result = await lookupBookRating(
      {
        asin: 'B08G9PRS1K',
        isbn: null,
        title: 'Project Hail Mary',
        author: 'Andy Weir',
      },
      { region: 'us', fetchFn }
    );

    expect(result).toEqual({
      rating: 4.86,
      ratingCount: 125430,
      ratingSource: 'audible',
    });
  });

  it('falls back to Google Books via ISBN when ASIN is missing', async () => {
    const fetchFn = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('googleapis.com/books/v1/volumes')) {
        return new Response(
          JSON.stringify({
            totalItems: 1,
            items: [
              {
                id: 'vol-1',
                volumeInfo: {
                  title: 'Dune',
                  averageRating: 4.5,
                  ratingsCount: 420,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    };

    const result = await lookupBookRating(
      {
        asin: null,
        isbn: '9780441172719',
        title: 'Dune',
        author: 'Frank Herbert',
      },
      { region: 'us', fetchFn }
    );

    expect(result).toEqual({
      rating: 4.5,
      ratingCount: 420,
      ratingSource: 'google_books',
    });
  });

  it('returns null when neither ASIN nor ISBN is present', async () => {
    let called = false;
    const fetchFn = async () => {
      called = true;
      return new Response(null, { status: 500 });
    };

    const result = await lookupBookRating(
      {
        asin: null,
        isbn: null,
        title: 'Unknown Book',
        author: null,
      },
      { region: 'us', fetchFn }
    );

    expect(result).toBeNull();
    expect(called).toBe(false);
  });

  it('falls back to Hardcover via ISBN when hardcoverToken is configured and skips Google Books / Open Library', async () => {
    const requestedUrls: string[] = [];
    const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('api.hardcover.app/v1/graphql')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
        if (body.query.includes('EditionsByIdentifiers')) {
          return Response.json({
            data: {
              editions: [
                {
                  id: 1,
                  book_id: 701,
                  isbn_13: '9780441172719',
                  book: { id: 701, title: 'Dune', slug: 'dune' },
                },
              ],
            },
          });
        }
        return Response.json({
          data: {
            books: [
              {
                id: 701,
                title: 'Dune',
                slug: 'dune',
                rating: 4.42,
                ratings_count: 8420,
                editions: [],
              },
            ],
          },
        });
      }
      return Response.json({}, { status: 404 });
    };

    const result = await lookupBookRating(
      {
        asin: null,
        isbn: '9780441172719',
        title: 'Dune',
        author: 'Frank Herbert',
      },
      { region: 'us', hardcoverToken: 'hc_test_token', fetchFn }
    );

    expect(result).toEqual({
      rating: 4.42,
      ratingCount: 8420,
      ratingSource: 'hardcover',
    });
    expect(requestedUrls.some((u) => u.includes('api.hardcover.app'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('googleapis.com'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('openlibrary.org'))).toBe(false);
  });

  it('falls back to Open Library via ISBN when Google Books returns no rating', async () => {
    const requestedUrls: string[] = [];
    const fetchFn = async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('googleapis.com/books/v1/volumes')) {
        return Response.json({
          totalItems: 1,
          items: [{ id: 'vol-no-rating', volumeInfo: { title: 'Dune' } }],
        });
      }
      if (url.includes('openlibrary.org/search.json')) {
        return Response.json({
          numFound: 1,
          docs: [
            {
              key: '/works/OL893415W',
              title: 'Dune',
              ratings_average: 4.216,
              ratings_count: 1540,
            },
          ],
        });
      }
      return Response.json({}, { status: 404 });
    };

    const result = await lookupBookRating(
      {
        asin: null,
        isbn: '9780441172719',
        title: 'Dune',
        author: 'Frank Herbert',
      },
      { region: 'us', fetchFn }
    );

    expect(result).toEqual({
      rating: 4.22,
      ratingCount: 1540,
      ratingSource: 'open_library',
    });
    expect(requestedUrls.some((u) => u.includes('api.hardcover.app'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('googleapis.com/books/v1/volumes'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('openlibrary.org/search.json'))).toBe(true);
  });

  it('tolerates upstream 429 and 5xx errors across Audible, Hardcover, and Google Books and falls through to Open Library', async () => {
    const fetchFn = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('api.audible.com')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      if (url.includes('api.hardcover.app')) {
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': new Date(Date.now() + 25).toISOString() },
        });
      }
      if (url.includes('googleapis.com/books/v1/volumes')) {
        return new Response('Too Many Requests', { status: 429 });
      }
      if (url.includes('openlibrary.org/search.json')) {
        return Response.json({
          numFound: 1,
          docs: [
            {
              key: '/works/OL123W',
              title: 'Resilient Book',
              ratings_average: 4.1,
              ratings_count: 88,
            },
          ],
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const resolved = await lookupBookRating(
      {
        asin: 'B0ERROR503',
        isbn: '9780441172719',
        title: 'Resilient Book',
        author: 'Author',
      },
      { region: 'us', hardcoverToken: 'hc_tok', fetchFn }
    );
    expect(resolved).toEqual({
      rating: 4.1,
      ratingCount: 88,
      ratingSource: 'open_library',
    });

    // Returns null gracefully when every provider fails with 5xx / 429
    const allFailed = await lookupBookRating(
      {
        asin: 'B0ERROR503',
        isbn: '9780441172719',
        title: 'Resilient Book',
        author: 'Author',
      },
      {
        region: 'us',
        fetchFn: async () => new Response('Bad Gateway', { status: 502 }),
      }
    );
    expect(allFailed).toBeNull();
  });

  it('honors AbortSignal cancellation across Audible and fallback provider lookups', async () => {
    // 1. Pre-aborted signal with ASIN throws AbortError
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      lookupBookRating(
        { asin: 'B08G9PRS1K', isbn: '9780441172719', title: 'Dune', author: 'Frank Herbert' },
        {
          region: 'us',
          signal: preAborted.signal,
          fetchFn: async () => Response.json({}),
        }
      )
    ).rejects.toMatchObject({ name: 'AbortError' });

    // 2. Pre-aborted signal with ISBN-only returns null without invoking fetchFn
    let preAbortedIsbnCalled = false;
    const isbnOnlyRes = await lookupBookRating(
      { asin: null, isbn: '9780441172719', title: 'Dune', author: 'Frank Herbert' },
      {
        region: 'us',
        signal: preAborted.signal,
        fetchFn: async () => {
          preAbortedIsbnCalled = true;
          return Response.json({});
        },
      }
    );
    expect(isbnOnlyRes).toBeNull();
    expect(preAbortedIsbnCalled).toBe(false);

    // 3. Mid-flight abort during Google Books fallback throws AbortError and never calls Open Library
    const midFlight = new AbortController();
    const visitedProviders: string[] = [];
    await expect(
      lookupBookRating(
        { asin: null, isbn: '9780441172719', title: 'Dune', author: 'Frank Herbert' },
        {
          region: 'us',
          signal: midFlight.signal,
          fetchFn: async (input) => {
            const url = String(input);
            visitedProviders.push(url);
            midFlight.abort();
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            throw abortErr;
          },
        }
      )
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(visitedProviders).toHaveLength(1);
    expect(visitedProviders[0]).toContain('googleapis.com/books/v1/volumes');
  });
});
