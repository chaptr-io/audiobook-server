import { describe, expect, it } from 'bun:test';
import {
  fetchAudibleBookReviews,
  normalizeRating,
  parseAudibleProduct,
  parseAudnexusBook,
} from '../audible';
import { parseGoogleBooksVolume } from './google-books';
import {
  mapHardcoverBookToMatch,
  searchExternalMetadataProvider,
  upgradeGoogleBooksCoverUrl,
  upgradeItunesArtworkUrl,
} from './index';
import { parseOpenLibraryDoc } from './open-library';

function mockJsonFetch(payload: unknown, status = 200) {
  let lastUrl = '';
  const fetchFn = async (input: string | URL | Request) => {
    lastUrl = String(input);
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { fetchFn, getLastUrl: () => lastUrl };
}

describe('metadata-providers', () => {
  it('upgrades iTunes artwork URLs to 1200x1200', () => {
    expect(
      upgradeItunesArtworkUrl('https://is1-ssl.mzstatic.com/image/thumb/Music/100x100bb.jpg')
    ).toBe('https://is1-ssl.mzstatic.com/image/thumb/Music/1200x1200bb.jpg');
  });

  it('parses Apple Books / iTunes audiobook results', async () => {
    const { fetchFn, getLastUrl } = mockJsonFetch({
      resultCount: 1,
      results: [
        {
          collectionId: 123456,
          collectionName: "Shade's First Rule (Unabridged)",
          artistName: 'A. F. Kay',
          copyright: '℗ 2020 Crit Media',
          releaseDate: '2020-03-15T07:00:00Z',
          primaryGenreName: 'Sci-Fi & Fantasy',
          artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg',
          description: '<p>A LitRPG adventure.</p>',
          collectionViewUrl: 'https://books.apple.com/us/audiobook/id123456',
          collectionExplicitness: 'notExplicit',
        },
      ],
    });

    const items = await searchExternalMetadataProvider('itunes', {
      title: "Shade's First Rule",
      author: 'A. F. Kay',
      region: 'us',
      fetchFn,
    });

    expect(getLastUrl()).toContain('itunes.apple.com/search');
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("Shade's First Rule");
    expect(items[0]?.asin).toBe('');
    expect(items[0]?.externalId).toBe('itunes:123456');
    expect(items[0]?.authors).toEqual(['A. F. Kay']);
    expect(items[0]?.publisher).toBe('Crit Media');
    expect(items[0]?.publishedYear).toBe(2020);
    expect(items[0]?.coverUrl).toBe('https://is1-ssl.mzstatic.com/image/thumb/1200x1200bb.jpg');
    expect(items[0]?.source).toBe('itunes');
  });

  it('upgrades Google Books cover URLs to HTTPS without edge curl', () => {
    expect(
      upgradeGoogleBooksCoverUrl({
        thumbnail:
          'http://books.google.com/books/content?id=abc&printsec=frontcover&img=1&zoom=1&edge=curl',
      })
    ).toBe('https://books.google.com/books/content?id=abc&printsec=frontcover&img=1&zoom=0');
  });

  it('parses Google Books volumes', async () => {
    const { fetchFn, getLastUrl } = mockJsonFetch({
      totalItems: 1,
      items: [
        {
          id: 'vol123',
          volumeInfo: {
            title: "Shade's First Rule",
            subtitle: 'Divine Apostasy Book 1',
            authors: ['A. F. Kay'],
            publisher: 'A. F. Kay',
            publishedDate: '2019-11-28',
            description: 'LitRPG fantasy novel.',
            categories: ['Fiction / Fantasy'],
            language: 'en',
            industryIdentifiers: [{ type: 'ISBN_13', identifier: '9781234567890' }],
            imageLinks: {
              thumbnail: 'http://books.google.com/books/content?id=vol123&zoom=1&edge=curl',
            },
            infoLink: 'https://books.google.com/books?id=vol123',
          },
        },
      ],
    });

    const items = await searchExternalMetadataProvider('google_books', {
      title: "Shade's First Rule",
      author: 'A. F. Kay',
      fetchFn,
    });

    expect(getLastUrl()).toContain('googleapis.com/books/v1/volumes');
    expect(items).toHaveLength(1);
    expect(items[0]?.externalId).toBe('gb:vol123');
    expect(items[0]?.isbn).toBe('9781234567890');
    expect(items[0]?.language).toBe('English');
    expect(items[0]?.publishedYear).toBe(2019);
    expect(items[0]?.source).toBe('google_books');
  });

  it('parses Open Library search docs', async () => {
    const { fetchFn, getLastUrl } = mockJsonFetch({
      numFound: 1,
      docs: [
        {
          key: '/works/OL999W',
          title: "Shade's First Rule",
          author_name: ['A. F. Kay'],
          publisher: ['Independently Published'],
          first_publish_year: 2019,
          subject: ['Fantasy', 'LitRPG'],
          isbn: ['9781234567890'],
          language: ['eng'],
          cover_i: 12345678,
        },
      ],
    });

    const items = await searchExternalMetadataProvider('open_library', {
      title: "Shade's First Rule",
      fetchFn,
    });

    expect(getLastUrl()).toContain('openlibrary.org/search.json');
    expect(items).toHaveLength(1);
    expect(items[0]?.externalId).toBe('ol:/works/OL999W');
    expect(items[0]?.coverUrl).toBe('https://covers.openlibrary.org/b/id/12345678-L.jpg');
    expect(items[0]?.language).toBe('English');
    expect(items[0]?.source).toBe('open_library');
  });

  it('parses LibriVox audiobooks and handles 404 empty responses', async () => {
    const fetchFn = async () =>
      new Response(
        JSON.stringify({
          books: [
            {
              id: '52',
              title: 'Pride and Prejudice',
              description: '<p>A classic novel by <b>Jane Austen</b>.</p>',
              url_librivox: 'https://librivox.org/pride-and-prejudice-by-jane-austen/',
              url_iarchive: 'https://archive.org/details/pride_and_prejudice_librivox',
              language: 'English',
              copyright_year: '1813',
              totaltimesecs: 41230,
              authors: [{ first_name: 'Jane', last_name: 'Austen' }],
              genres: [{ name: 'Romance' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const items = await searchExternalMetadataProvider('librivox', {
      title: 'Pride and Prejudice',
      fetchFn,
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.externalId).toBe('lv:52');
    expect(items[0]?.authors).toEqual(['Jane Austen']);
    expect(items[0]?.description).toBe('A classic novel by Jane Austen.');
    expect(items[0]?.coverUrl).toBe(
      'https://archive.org/services/img/pride_and_prejudice_librivox'
    );
    expect(items[0]?.durationSec).toBe(41230);
    expect(items[0]?.source).toBe('librivox');

    const emptyItems = await searchExternalMetadataProvider('librivox', {
      title: 'Nonexistent Book XYZ',
      fetchFn: async () => new Response('{"error":"not found"}', { status: 404 }),
    });
    expect(emptyItems).toEqual([]);
  });

  it('parses Internet Archive search results', async () => {
    const fetchFn = async () =>
      new Response(
        JSON.stringify({
          response: {
            numFound: 1,
            docs: [
              {
                identifier: 'waroftheworlds1938',
                title: 'The War of the Worlds',
                creator: ['H. G. Wells', 'Orson Welles'],
                description: 'Radio broadcast adaptation.',
                publisher: 'Mercury Theatre',
                year: '1938',
                subject: ['Science Fiction', 'Radio Drama'],
                language: 'eng',
                mediatype: 'audio',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const items = await searchExternalMetadataProvider('internet_archive', {
      title: 'War of the Worlds',
      fetchFn,
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.externalId).toBe('ia:waroftheworlds1938');
    expect(items[0]?.sourceUrl).toBe('https://archive.org/details/waroftheworlds1938');
    expect(items[0]?.coverUrl).toBe('https://archive.org/services/img/waroftheworlds1938');
    expect(items[0]?.authors).toEqual(['H. G. Wells', 'Orson Welles']);
    expect(items[0]?.publishedYear).toBe(1938);
    expect(items[0]?.source).toBe('internet_archive');
  });

  it('requires a Hardcover token when searching Hardcover', async () => {
    await expect(searchExternalMetadataProvider('hardcover', { title: 'Dune' })).rejects.toThrow(
      /Hardcover API token is not configured/i
    );
  });

  it('strips trailing author disambiguator from Hardcover series names', () => {
    const match = mapHardcoverBookToMatch(
      {
        id: 123,
        title: 'Summoner 18',
        slug: 'summoner-18',
        authors: ['Eric Vall'],
        releaseYear: 2020,
        releaseDate: '2020-10-02',
        coverUrl: null,
        seriesList: [
          { name: 'Summoner (Eric Vall)', sequence: '18' },
          { name: 'Shared World (Legends)', sequence: '2' },
        ],
        editions: [],
      },
      'us'
    );
    expect(match?.seriesList).toEqual([
      { name: 'Summoner', sequence: '18' },
      { name: 'Shared World (Legends)', sequence: '2' },
    ]);
  });

  it('prefers Hardcover audiobook edition cover over print book cover', () => {
    const match = mapHardcoverBookToMatch(
      {
        id: 456,
        title: 'Test Audio',
        slug: 'test-audio',
        authors: ['Jane Doe'],
        releaseYear: 2024,
        coverUrl: 'https://assets.hardcover.app/print-cover.jpg',
        editions: [
          {
            id: 1,
            bookId: 456,
            title: 'Test Audio',
            editionFormat: 'Audiobook',
            isbn10: null,
            isbn13: null,
            asin: 'B0TEST1234',
            audioSeconds: 36000,
            pages: null,
            publisher: 'Audio Pub',
            coverUrl: 'https://assets.hardcover.app/audio-square.jpg',
          },
        ],
      },
      'us'
    );
    expect(match?.coverUrl).toBe('https://assets.hardcover.app/audio-square.jpg');
    expect(match?.publisher).toBe('Audio Pub');
  });

  it('normalizes and extracts ratings across providers', () => {
    expect(normalizeRating(4.736)).toBe(4.74);
    expect(normalizeRating('4.5')).toBe(4.5);
    expect(normalizeRating(0)).toBeNull();
    expect(normalizeRating(5.5)).toBeNull();
    expect(normalizeRating('invalid')).toBeNull();

    const audible = parseAudibleProduct(
      {
        asin: 'B08G9PRS1K',
        title: 'Project Hail Mary',
        rating: {
          overall_distribution: {
            display_average_rating: 4.86,
            num_ratings: 125430,
          },
        },
      },
      'us'
    );
    expect(audible?.rating).toBe(4.86);
    expect(audible?.ratingCount).toBe(125430);

    const audnexus = parseAudnexusBook(
      {
        asin: 'B08G9PRS1K',
        title: 'Project Hail Mary',
        rating: '4.9',
      },
      'us'
    );
    expect(audnexus?.rating).toBe(4.9);
    expect(audnexus?.ratingCount).toBeNull();

    const hc = mapHardcoverBookToMatch(
      {
        id: 789,
        title: 'Dune',
        slug: 'dune',
        authors: ['Frank Herbert'],
        releaseYear: 1965,
        coverUrl: null,
        rating: 4.42,
        ratingsCount: 8420,
        editions: [],
      },
      'us'
    );
    expect(hc?.rating).toBe(4.42);
    expect(hc?.ratingCount).toBe(8420);

    const gb = parseGoogleBooksVolume(
      {
        id: 'vol-1',
        volumeInfo: {
          title: 'Dune',
          averageRating: 4.5,
          ratingsCount: 312,
        },
      },
      'us'
    );
    expect(gb?.rating).toBe(4.5);
    expect(gb?.ratingCount).toBe(312);

    const ol = parseOpenLibraryDoc(
      {
        key: '/works/OL123W',
        title: 'Dune',
        ratings_average: 4.215,
        ratings_count: 980,
      },
      'us'
    );
    expect(ol?.rating).toBe(4.22);
    expect(ol?.ratingCount).toBe(980);
  });

  it('fetches and parses Audible customer reviews and sub-ratings', async () => {
    const requestedUrls: string[] = [];
    const fetchFn = async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/reviews?')) {
        return new Response(
          JSON.stringify({
            customer_reviews: [
              {
                id: 'rev-1',
                title: 'Amazing narration',
                body: 'Ray Porter knocked it out of the park.',
                author_name: 'Jane',
                submission_date: '2024-05-01T00:00:00Z',
                ratings: { overall_rating: 5, performance_rating: 5, story_rating: 5 },
                review_content_scores: { num_helpful_votes: 42 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          product: {
            asin: 'B08G9PRS1K',
            rating: {
              overall_distribution: { display_average_rating: 4.86, num_ratings: 125430 },
              performance_distribution: { display_average_rating: 4.92 },
              story_distribution: { display_average_rating: 4.81 },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const result = await fetchAudibleBookReviews('B08G9PRS1K', 'us', fetchFn);
    expect(requestedUrls.some((u) => u.includes('response_groups=rating'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('/reviews?limit=15&page=0'))).toBe(true);
    expect(result.overallRating).toBe(4.86);
    expect(result.performanceRating).toBe(4.92);
    expect(result.storyRating).toBe(4.81);
    expect(result.ratingCount).toBe(125430);
    expect(result.reviews).toHaveLength(1);
    expect(result.reviews[0]).toMatchObject({
      id: 'rev-1',
      title: 'Amazing narration',
      authorName: 'Jane',
      overallRating: 5,
      helpfulCount: 42,
    });
  });

  it('formats Google Books multi-field queries with spaces (not %2B), decodes entities in LibriVox/IA, normalizes IA language, and sanitizes/enriches Hardcover ISBN lookups', async () => {
    const gbUrls: string[] = [];
    const { searchGoogleBooks } = await import('./google-books');
    await searchGoogleBooks({
      title: 'Dune',
      author: 'Frank Herbert',
      fetchFn: async (input) => {
        gbUrls.push(String(input));
        return Response.json({ items: [] });
      },
    });
    expect(gbUrls[0]).not.toContain('%2B');
    expect(new URL(gbUrls[0]!).searchParams.get('q')).toBe('intitle:Dune inauthor:"Frank Herbert"');

    const { parseLibriVoxBook } = await import('./librivox');
    const lv = parseLibriVoxBook(
      {
        id: '42',
        title: 'Pride & Prejudice',
        description: '<p>Jane&#8217;s &amp;lt;classic&amp;gt;</p>',
        url_iarchive: 'https://archive.org/details/pride%20prejudice',
      },
      'us'
    );
    expect(lv?.description).toBe('Jane’s &lt;classic&gt;');
    expect(lv?.coverUrl).toBe('https://archive.org/services/img/pride%20prejudice');

    const { parseInternetArchiveDoc } = await import('./internet-archive');
    const ia = parseInternetArchiveDoc(
      {
        identifier: 'book-1',
        title: 'IA Book',
        language: 'eng',
        description: '<p>Test &#8220;quote&#8221;</p>',
      },
      'us'
    );
    expect(ia?.language).toBe('English');
    expect(ia?.description).toBe('Test “quote”');

    const { searchHardcoverMetadata } = await import('./hardcover');
    const hcQueries: string[] = [];
    const hcResults = await searchHardcoverMetadata({
      isbn: '9780441172719',
      hardcoverToken: 'tok_test',
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
        hcQueries.push(body.query);
        if (body.query.includes('EditionsByIdentifiers')) {
          return Response.json({
            data: {
              editions: [
                {
                  id: 1,
                  isbn_13: '9780441172719',
                  pages: 600,
                  book: { id: 1001, title: 'Dune', slug: 'dune' },
                },
              ],
            },
          });
        }
        return Response.json({
          data: {
            books: [
              {
                id: 1001,
                title: 'Dune',
                slug: 'dune',
                description: '<p>Desert <b>planet</b><script>evil()</script></p>',
                cached_contributors: [
                  { author: { name: 'Frank Herbert' }, contribution: null },
                  { author: { name: 'Scott Brick' }, contribution: 'Narrator' },
                ],
                cached_tags: { Genre: [{ tag: 'Sci-Fi' }] },
                editions: [
                  {
                    id: 2,
                    audio_seconds: 75000,
                    reading_format: { format: 'Audiobook' },
                    publisher: { name: 'Macmillan Audio' },
                  },
                ],
              },
            ],
          },
        });
      },
    });
    expect(hcQueries.some((q) => q.includes('BooksWithEditions'))).toBe(true);
    expect(hcResults[0]?.description).toBe('<p>Desert <b>planet</b></p>');
    expect(hcResults[0]?.authors).toEqual(['Frank Herbert']);
    expect(hcResults[0]?.narrators).toEqual(['Scott Brick']);
    expect(hcResults[0]?.genres).toEqual(['Sci-Fi']);
  });

  it('filters Hardcover search results to audiobook editions when hardcoverAudioOnly is true', async () => {
    const { searchHardcoverMetadata } = await import('./hardcover');
    const mockFetch = async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
      if (body.query.includes('SearchHardcoverBooks')) {
        return Response.json({
          data: {
            search: {
              results: {
                hits: [
                  { document: { id: 2001, title: 'Audio Release', slug: 'audio-release' } },
                  { document: { id: 2002, title: 'Ebook Only Novella', slug: 'ebook-only' } },
                ],
              },
            },
          },
        });
      }
      return Response.json({
        data: {
          books: [
            {
              id: 2001,
              title: 'Audio Release',
              slug: 'audio-release',
              cached_contributors: [{ author: { name: 'Shawn Wilson' }, contribution: null }],
              editions: [
                {
                  id: 10,
                  audio_seconds: 54000,
                  reading_format: { format: 'Audiobook' },
                },
              ],
            },
            {
              id: 2002,
              title: 'Ebook Only Novella',
              slug: 'ebook-only',
              cached_contributors: [{ author: { name: 'Shawn Wilson' }, contribution: null }],
              editions: [
                {
                  id: 11,
                  pages: 210,
                  reading_format: { format: 'E-Book' },
                },
              ],
            },
          ],
        },
      });
    };

    const audioOnly = await searchHardcoverMetadata({
      title: 'Ultimate Level 1',
      hardcoverToken: 'tok_test',
      hardcoverAudioOnly: true,
      fetchFn: mockFetch,
    });
    expect(audioOnly.map((m) => m.title)).toEqual(['Audio Release']);

    const allFormats = await searchHardcoverMetadata({
      title: 'Ultimate Level 1',
      hardcoverToken: 'tok_test',
      hardcoverAudioOnly: false,
      fetchFn: mockFetch,
    });
    expect(allFormats.map((m) => m.title)).toEqual(['Audio Release', 'Ebook Only Novella']);
  });
});
