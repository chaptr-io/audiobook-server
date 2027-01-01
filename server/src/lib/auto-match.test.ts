import { describe, expect, test } from 'bun:test';
import { type FetchLike, searchAudibleCatalog } from './audible';
import { resolveAudibleRegionSearchOrder, runAutoMatchForBook } from './auto-match';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('resolveAudibleRegionSearchOrder', () => {
  test('orders English sibling regions starting from primaryRegion', () => {
    expect(resolveAudibleRegionSearchOrder('us')).toEqual(['us', 'uk', 'au', 'ca']);
    expect(resolveAudibleRegionSearchOrder('uk')).toEqual(['uk', 'us', 'au', 'ca']);
  });

  test('promotes language-specific storefronts ahead of primaryRegion', () => {
    expect(resolveAudibleRegionSearchOrder('us', 'de')).toEqual(['de', 'us']);
    expect(resolveAudibleRegionSearchOrder('us', 'German')).toEqual(['de', 'us']);
    expect(resolveAudibleRegionSearchOrder('us', 'en-GB')).toEqual(['uk', 'us', 'au', 'ca']);
    expect(resolveAudibleRegionSearchOrder('us', 'ja-JP')).toEqual(['jp', 'us']);
  });
});

describe('searchAudibleCatalog narrator support', () => {
  test('sends narrator query param and falls back without narrator when 0 hits', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      const parsed = new URL(s);
      if (
        parsed.searchParams.get('narrator') ||
        parsed.searchParams.get('keywords')?.includes('Unknown')
      ) {
        return jsonResponse({ products: [] });
      }
      return jsonResponse({
        products: [
          {
            asin: 'B07H7Q5D3M',
            title: 'Skyward',
            authors: [{ name: 'Brandon Sanderson' }],
            narrators: [{ name: 'Suzy Jackson' }],
            runtime_length_min: 928,
          },
        ],
      });
    };

    const res = await searchAudibleCatalog(
      {
        title: 'Skyward',
        author: 'Brandon Sanderson',
        narrator: 'Unknown Narrator',
        region: 'us',
      },
      fetchFn
    );

    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.asin).toBe('B07H7Q5D3M');
    expect(requestedUrls[0]).toContain('narrator=Unknown+Narrator');
    expect(requestedUrls.length).toBeGreaterThanOrEqual(3);
  });
});

describe('runAutoMatchForBook smart Audible region selection', () => {
  test('makes zero fallback region calls on a clean primary region match', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      if (s.includes('api.audible.com/1.0/catalog/products')) {
        return jsonResponse({
          products: [
            {
              asin: 'B07H7Q5D3M',
              title: 'Skyward',
              authors: [{ name: 'Brandon Sanderson' }],
              narrators: [{ name: 'Suzy Jackson' }],
              runtime_length_min: 928,
            },
          ],
        });
      }
      if (s.includes('api.audnex.us/books/B07H7Q5D3M?region=us')) {
        return jsonResponse({
          asin: 'B07H7Q5D3M',
          title: 'Skyward',
          authors: [{ name: 'Brandon Sanderson' }],
          narrators: [{ name: 'Suzy Jackson' }],
          runtimeLengthMin: 928,
        });
      }
      return jsonResponse({}, 404);
    };

    const res = await runAutoMatchForBook({
      input: {
        title: 'Skyward',
        authors: ['Brandon Sanderson'],
        narrators: ['Suzy Jackson'],
        durationSec: 928 * 60,
      },
      region: 'us',
      fetchFn,
    });

    expect(res.match?.asin).toBe('B07H7Q5D3M');
    expect(res.match?.region).toBe('us');
    expect(requestedUrls.some((u) => u.includes('api.audible.co.uk'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('api.audible.com.au'))).toBe(false);
  });

  test('falls back to UK storefront on narrator mismatch and enriches with UK region', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      if (s.includes('api.audible.com/1.0/catalog/products')) {
        return jsonResponse({
          products: [
            {
              asin: 'B07H7Q5D3M',
              title: 'Skyward',
              authors: [{ name: 'Brandon Sanderson' }],
              narrators: [{ name: 'Suzy Jackson' }],
              runtime_length_min: 928,
            },
          ],
        });
      }
      if (s.includes('api.audible.co.uk/1.0/catalog/products')) {
        return jsonResponse({
          products: [
            {
              asin: 'B07HQ8D5F9',
              title: 'Skyward',
              authors: [{ name: 'Brandon Sanderson' }],
              narrators: [{ name: 'Sophie Aldred' }],
              runtime_length_min: 925,
            },
          ],
        });
      }
      if (s.includes('api.audnex.us/books/B07HQ8D5F9?region=uk')) {
        return jsonResponse({
          asin: 'B07HQ8D5F9',
          title: 'Skyward',
          authors: [{ name: 'Brandon Sanderson' }],
          narrators: [{ name: 'Sophie Aldred' }],
          runtimeLengthMin: 925,
        });
      }
      return jsonResponse({}, 404);
    };

    const res = await runAutoMatchForBook({
      input: {
        title: 'Skyward',
        authors: ['Brandon Sanderson'],
        narrators: ['Sophie Aldred'],
        durationSec: 925 * 60,
      },
      region: 'us',
      fetchFn,
    });

    expect(res.match?.asin).toBe('B07HQ8D5F9');
    expect(res.match?.region).toBe('uk');
    expect(res.match?.narrators).toEqual(['Sophie Aldred']);
    expect(
      requestedUrls.some(
        (u) => u.includes('api.audible.co.uk/1.0/catalog/products') && u.includes('Sophie+Aldred')
      )
    ).toBe(true);
    expect(requestedUrls.some((u) => u.includes('api.audnex.us/books/B07HQ8D5F9?region=uk'))).toBe(
      true
    );
    expect(requestedUrls.some((u) => u.includes('api.audible.com.au'))).toBe(false);
  });

  test('prioritizes language-mapped storefront (e.g. de) before configured primary region', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      if (s.includes('api.audible.de/1.0/catalog/products')) {
        return jsonResponse({
          products: [
            {
              asin: 'B08DE12345',
              title: 'Der Name des Windes',
              authors: [{ name: 'Patrick Rothfuss' }],
              narrators: [{ name: 'Stefan Kaminski' }],
              runtime_length_min: 1700,
              language: 'german',
            },
          ],
        });
      }
      if (s.includes('api.audnex.us/books/B08DE12345?region=de')) {
        return jsonResponse({
          asin: 'B08DE12345',
          title: 'Der Name des Windes',
          authors: [{ name: 'Patrick Rothfuss' }],
          narrators: [{ name: 'Stefan Kaminski' }],
          runtimeLengthMin: 1700,
          language: 'german',
        });
      }
      return jsonResponse({}, 404);
    };

    const res = await runAutoMatchForBook({
      input: {
        title: 'Der Name des Windes',
        authors: ['Patrick Rothfuss'],
        narrators: ['Stefan Kaminski'],
        language: 'de',
        durationSec: 1700 * 60,
      },
      region: 'us',
      fetchFn,
    });

    expect(res.match?.asin).toBe('B08DE12345');
    expect(res.match?.region).toBe('de');
    expect(requestedUrls[0]).toContain('api.audible.de/1.0/catalog/products');
    expect(requestedUrls.some((u) => u.includes('api.audible.com'))).toBe(false);
  });

  test('falls back to sibling region when explicit ASIN is missing from primary region', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      if (s.includes('api.audnex.us/books/B07HQ8D5F9?region=uk')) {
        return jsonResponse({
          asin: 'B07HQ8D5F9',
          title: 'Skyward',
          authors: [{ name: 'Brandon Sanderson' }],
          narrators: [{ name: 'Sophie Aldred' }],
          runtimeLengthMin: 925,
        });
      }
      return jsonResponse({}, 404);
    };

    const res = await runAutoMatchForBook({
      input: {
        title: 'Skyward',
        authors: ['Brandon Sanderson'],
        asin: 'B07HQ8D5F9',
      },
      region: 'us',
      fetchFn,
    });

    expect(res.match?.asin).toBe('B07HQ8D5F9');
    expect(res.match?.region).toBe('uk');
    expect(requestedUrls.some((u) => u.includes('region=us'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('region=uk'))).toBe(true);
  });

  test('tries exact DB title first in ebook Quick Match, stops if confident, and falls back to path cues if not confident', async () => {
    const capturedTerms: string[] = [];
    let returnOnExact = true;

    const fetchFn: FetchLike = async (url) => {
      const s = String(url);
      if (s.includes('itunes.apple.com')) {
        const term = new URL(s).searchParams.get('term') ?? '';
        capturedTerms.push(term);
        if (returnOnExact && term === 'Death Makes Me Stronger Eric Vall') {
          return jsonResponse({
            resultCount: 1,
            results: [
              {
                trackId: 2001,
                trackName: 'Death Makes Me Stronger',
                artistName: 'Eric Vall',
                releaseDate: '2025-01-01T00:00:00Z',
                genres: ['Fantasy'],
              },
            ],
          });
        }
        if (!returnOnExact && term.includes('Book 1')) {
          return jsonResponse({
            resultCount: 1,
            results: [
              {
                trackId: 2002,
                trackName: 'Death Makes Me Stronger Book 1',
                artistName: 'Eric Vall',
                releaseDate: '2025-01-01T00:00:00Z',
                genres: ['Fantasy'],
              },
            ],
          });
        }
        return jsonResponse({ resultCount: 0, results: [] });
      }
      return jsonResponse({ items: [], docs: [] });
    };

    const ebookInput = {
      title: 'Death Makes Me Stronger',
      authors: ['Eric Vall'],
      durationSec: null,
      relativePath:
        '_harem/Eric Vall/Death Makes Me Stronger/Death Makes Me Stronger Book 01/epub/Death Makes Me Stronger 1 -- Eric Vall -- Death Makes Me Stronger 1, 2023 -- Eric Vall.epub',
      trackFilenames: [],
    };

    // Pass 1 confident -> stops immediately
    const res1 = await runAutoMatchForBook({
      input: ebookInput,
      region: 'us',
      mediaType: 'ebook',
      fetchFn,
    });
    expect(res1.match?.title).toBe('Death Makes Me Stronger');
    expect(capturedTerms).toEqual(['Death Makes Me Stronger Eric Vall']);

    // Pass 1 not confident -> falls back to Book 1 cue
    capturedTerms.length = 0;
    returnOnExact = false;
    const res2 = await runAutoMatchForBook({
      input: ebookInput,
      region: 'us',
      mediaType: 'ebook',
      fetchFn,
    });
    expect(res2.match?.title).toBe('Death Makes Me Stronger Book 1');
    expect(capturedTerms[0]).toBe('Death Makes Me Stronger Eric Vall');
    expect(capturedTerms.some((t) => t.includes('Book 1'))).toBe(true);
    expect(res2.candidates.length).toBeGreaterThanOrEqual(1);
    expect(res2.requests.length).toBeGreaterThanOrEqual(2);
    expect(res2.fallbackUsed).toBe(true);
  });

  test('enriches up to enrichTopN Audible candidates and returns full candidates + request traces', async () => {
    const enrichedAsins: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      const s = String(url);
      if (s.includes('api.audible.com/1.0/catalog/products')) {
        return jsonResponse({
          products: [
            {
              asin: 'B0CAND0001',
              title: 'Skyward',
              authors: [{ name: 'Brandon Sanderson' }],
              narrators: [{ name: 'Suzy Jackson' }],
              runtime_length_min: 928,
            },
            {
              asin: 'B0CAND0002',
              title: 'Skyward Flight',
              authors: [{ name: 'Brandon Sanderson' }],
              narrators: [{ name: 'Suzy Jackson' }],
              runtime_length_min: 900,
            },
          ],
        });
      }
      if (s.includes('api.audnex.us/books/B0CAND0001')) {
        enrichedAsins.push('B0CAND0001');
        return jsonResponse({
          asin: 'B0CAND0001',
          title: 'Skyward',
          authors: [{ name: 'Brandon Sanderson' }],
          narrators: [{ name: 'Suzy Jackson' }],
          summary: 'Enriched 1',
          runtimeLengthMin: 928,
        });
      }
      if (s.includes('api.audnex.us/books/B0CAND0002')) {
        enrichedAsins.push('B0CAND0002');
        return jsonResponse({
          asin: 'B0CAND0002',
          title: 'Skyward Flight',
          authors: [{ name: 'Brandon Sanderson' }],
          narrators: [{ name: 'Suzy Jackson' }],
          summary: 'Enriched 2',
          runtimeLengthMin: 900,
        });
      }
      return jsonResponse({}, 404);
    };

    const res = await runAutoMatchForBook({
      input: {
        title: 'Skyward',
        authors: ['Brandon Sanderson'],
        narrators: ['Suzy Jackson'],
        durationSec: 928 * 60,
      },
      region: 'us',
      provider: 'audible',
      fetchFn,
      enrichTopN: 10,
    });

    expect(enrichedAsins.sort()).toEqual(['B0CAND0001', 'B0CAND0002']);
    expect(res.candidates).toHaveLength(2);
    expect(res.candidates.every((c) => Boolean(c.description))).toBe(true);
    expect(res.requests.length).toBeGreaterThanOrEqual(1);
    expect(res.requests[0]?.provider).toBe('audible');
  });
});
