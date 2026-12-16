import { describe, expect, test } from 'bun:test';
import { searchAudibleSeriesBooks } from './missing-books';

describe('searchAudibleSeriesBooks', () => {
  test('requests rating response group and parses rating and ratingCount onto items', async () => {
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      return new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B001TEST01',
              title: 'Trials of Dominion',
              authors: [{ name: 'Vowron Prime' }],
              narrators: [{ name: 'Christian J. Gilliland' }],
              language: 'english',
              release_date: '2026-01-15',
              runtime_length_min: 600,
              series: [{ title: 'Soulweaver', sequence: '1' }],
              rating: {
                overall_distribution: {
                  display_average_rating: 4.8,
                  num_ratings: 1250,
                },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const items = await searchAudibleSeriesBooks({
      seriesName: 'Soulweaver',
      author: 'Vowron Prime',
      region: 'us',
      fetchFn: mockFetch,
    });

    expect(requestedUrls.length).toBeGreaterThan(0);
    expect(requestedUrls.every((u) => u.includes('response_groups=') && u.includes('rating'))).toBe(
      true
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.asin).toBe('B001TEST01');
    expect(items[0]?.rating).toBe(4.8);
    expect(items[0]?.ratingCount).toBe(1250);
  });
});
