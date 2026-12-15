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
});
