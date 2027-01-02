import { describe, expect, it } from 'bun:test';
import {
  AudibleUpstreamError,
  fetchAudibleBookReviews,
  normalizeRating,
  parseAudibleProduct,
  parseAudnexusBook,
} from '../audible';
import { parseGoogleBooksVolume, searchGoogleBooks } from './google-books';
import {
  mapHardcoverBookToMatch,
  searchExternalMetadataProvider,
  upgradeGoogleBooksCoverUrl,
  upgradeItunesArtworkUrl,
} from './index';
import { parseInternetArchiveDoc, searchInternetArchiveMetadata } from './internet-archive';
import { searchItunesAudiobooks } from './itunes';
import { parseLibriVoxBook, searchLibriVoxMetadata } from './librivox';
import { parseOpenLibraryDoc, searchOpenLibrary } from './open-library';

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

  it('matches Hardcover ebook edition by ASIN when preferEbookEdition is true', async () => {
    const { searchHardcoverMetadata } = await import('./hardcover');
    const seenVariables: Array<Record<string, unknown>> = [];
    const results = await searchHardcoverMetadata({
      title: 'Accidental Champion 7',
      author: 'Todd Herzman',
      asin: 'B0FQK4J6CX',
      preferEbookEdition: true,
      hardcoverToken: 'tok_test',
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query: string;
          variables?: Record<string, unknown>;
        };
        if (body.variables) seenVariables.push(body.variables);
        if (body.query.includes('EditionsByIdentifiers')) {
          return Response.json({
            data: {
              editions: [
                {
                  id: 202,
                  asin: 'B0FQK4J6CX',
                  reading_format: { format: 'Ebook' },
                  publisher: { name: 'Aethon Books' },
                  book: { id: 3001, title: 'Accidental Champion 7', slug: 'accidental-champion-7' },
                },
              ],
            },
          });
        }
        return Response.json({
          data: {
            books: [
              {
                id: 3001,
                title: 'Accidental Champion 7',
                slug: 'accidental-champion-7',
                cached_contributors: [{ author: { name: 'Todd Herzman' }, contribution: null }],
                editions: [
                  {
                    id: 201,
                    isbn_13: '9798243151818',
                    pages: 520,
                    reading_format: { format: 'Paperback' },
                    publisher: { name: 'Independently Published' },
                  },
                  {
                    id: 202,
                    asin: 'B0FQK4J6CX',
                    reading_format: { format: 'Ebook' },
                    publisher: { name: 'Aethon Books' },
                  },
                ],
              },
            ],
          },
        });
      },
    });

    expect(seenVariables.some((v) => JSON.stringify(v).includes('B0FQK4J6CX'))).toBe(true);
    expect(results[0]?.publisher).toBe('Aethon Books');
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

describe('metadata-providers error & boundary handling', () => {
  describe('itunes (Apple Books)', () => {
    it('queries media=ebook&entity=ebook and parses ebook track fields when preferEbookEdition is true', async () => {
      let requestedUrl = '';
      const results = await searchItunesAudiobooks({
        title: 'The Final Empire',
        author: 'Brandon Sanderson',
        preferEbookEdition: true,
        fetchFn: async (input) => {
          requestedUrl = typeof input === 'string' ? input : input.toString();
          return new Response(
            JSON.stringify({
              results: [
                {
                  trackId: 123456789,
                  trackName: 'The Final Empire',
                  artistName: 'Brandon Sanderson',
                  trackViewUrl: 'https://books.apple.com/us/book/the-final-empire/id123456789',
                  genres: ['Fantasy', 'Books'],
                  description: '<p>A heist in a world of ash.</p>',
                  releaseDate: '2006-07-17T07:00:00Z',
                  artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/cover/100x100bb.jpg',
                  averageUserRating: 4.8,
                  userRatingCount: 4200,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      });

      const parsedUrl = new URL(requestedUrl);
      expect(parsedUrl.searchParams.get('media')).toBe('ebook');
      expect(parsedUrl.searchParams.get('entity')).toBe('ebook');
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        externalId: 'itunes:123456789',
        sourceUrl: 'https://books.apple.com/us/book/the-final-empire/id123456789',
        title: 'The Final Empire',
        authors: ['Brandon Sanderson'],
        narrators: [],
        genres: ['Fantasy', 'Books'],
        publishedYear: 2006,
        coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/cover/1200x1200bb.jpg',
        rating: 4.8,
        ratingCount: 4200,
        abridged: false,
        dramatized: false,
        source: 'itunes',
      });
    });

    it('wraps 429, 502, and malformed JSON AudibleUpstreamErrors into Apple Books errors', async () => {
      await expect(
        searchItunesAudiobooks({
          title: 'Dune',
          fetchFn: async () => new Response('Too Many Requests', { status: 429 }),
        })
      ).rejects.toThrow('Apple Books search failed (HTTP 429)');

      await expect(
        searchItunesAudiobooks({
          title: 'Dune',
          fetchFn: async () => new Response('Bad Gateway', { status: 502 }),
        })
      ).rejects.toThrow('Apple Books search failed (HTTP 502)');

      await expect(
        searchItunesAudiobooks({
          title: 'Dune',
          fetchFn: async () => new Response('{not valid json', { status: 200 }),
        })
      ).rejects.toThrow(/Apple Books search failed: Apple Books request failed:/);
    });

    it('returns empty array on missing/non-array results or empty inputs', async () => {
      expect(
        await searchItunesAudiobooks({
          title: 'Dune',
          fetchFn: async () => Response.json({ resultCount: 0 }),
        })
      ).toEqual([]);

      expect(
        await searchItunesAudiobooks({
          title: 'Dune',
          fetchFn: async () => Response.json({ resultCount: 1, results: 'not-an-array' }),
        })
      ).toEqual([]);

      let called = false;
      expect(
        await searchItunesAudiobooks({
          title: '   ',
          author: '',
          fetchFn: async () => {
            called = true;
            return Response.json({});
          },
        })
      ).toEqual([]);
      expect(called).toBe(false);
    });
  });

  describe('google-books', () => {
    it('throws custom 429 guidance message and wraps 502 & malformed JSON errors', async () => {
      await expect(
        searchGoogleBooks({
          title: 'Dune',
          fetchFn: async () => new Response('Rate limit exceeded', { status: 429 }),
        })
      ).rejects.toThrow(
        'Google Books rate-limited this request (HTTP 429). Try Open Library or Apple Books, or set GOOGLE_BOOKS_API_KEY in your environment.'
      );

      await expect(
        searchGoogleBooks({
          title: 'Dune',
          fetchFn: async () => new Response('Bad Gateway', { status: 502 }),
        })
      ).rejects.toThrow('Google Books search failed (HTTP 502)');

      await expect(
        searchGoogleBooks({
          title: 'Dune',
          fetchFn: async () => new Response('<html>broken</html>', { status: 200 }),
        })
      ).rejects.toThrow(/Google Books search failed: Google Books request failed:/);
    });

    it('returns empty array when items is missing or non-array', async () => {
      expect(
        await searchGoogleBooks({
          title: 'Dune',
          fetchFn: async () => Response.json({ totalItems: 0 }),
        })
      ).toEqual([]);

      expect(
        await searchGoogleBooks({
          title: 'Dune',
          fetchFn: async () => Response.json({ totalItems: 1, items: null }),
        })
      ).toEqual([]);
    });

    it('attaches GOOGLE_BOOKS_API_KEY from option or environment and prioritizes explicit option', async () => {
      const prevEnvKey = process.env.GOOGLE_BOOKS_API_KEY;
      try {
        delete process.env.GOOGLE_BOOKS_API_KEY;
        const urls: string[] = [];
        const captureFetch = async (input: string | URL | Request) => {
          urls.push(String(input));
          return Response.json({ totalItems: 0, items: [] });
        };

        // 1. No env key, no option -> omits key parameter
        await searchGoogleBooks({ title: 'Dune', fetchFn: captureFetch });
        expect(new URL(urls[0]!).searchParams.get('key')).toBeNull();

        // 2. Falls back to process.env.GOOGLE_BOOKS_API_KEY
        process.env.GOOGLE_BOOKS_API_KEY = 'env-gb-key-123';
        await searchGoogleBooks({ title: 'Dune', fetchFn: captureFetch });
        expect(new URL(urls[1]!).searchParams.get('key')).toBe('env-gb-key-123');

        // 3. Explicit option overrides process.env.GOOGLE_BOOKS_API_KEY
        await searchGoogleBooks({
          title: 'Dune',
          googleBooksApiKey: 'opt-gb-key-456',
          fetchFn: captureFetch,
        });
        expect(new URL(urls[2]!).searchParams.get('key')).toBe('opt-gb-key-456');
      } finally {
        if (prevEnvKey === undefined) {
          delete process.env.GOOGLE_BOOKS_API_KEY;
        } else {
          process.env.GOOGLE_BOOKS_API_KEY = prevEnvKey;
        }
      }
    });
  });

  describe('open-library', () => {
    it('wraps 429, 503, and malformed JSON AudibleUpstreamErrors into Open Library errors', async () => {
      await expect(
        searchOpenLibrary({
          title: 'Dune',
          fetchFn: async () => new Response('Rate limited', { status: 429 }),
        })
      ).rejects.toThrow('Open Library search failed (HTTP 429)');

      await expect(
        searchOpenLibrary({
          title: 'Dune',
          fetchFn: async () => new Response('Service Unavailable', { status: 503 }),
        })
      ).rejects.toThrow('Open Library search failed (HTTP 503)');

      await expect(
        searchOpenLibrary({
          title: 'Dune',
          fetchFn: async () => new Response('not-json', { status: 200 }),
        })
      ).rejects.toThrow(/Open Library search failed: Open Library request failed:/);
    });

    it('returns empty array on missing/non-array docs and builds ISBN query when isbn is provided', async () => {
      expect(
        await searchOpenLibrary({
          title: 'Dune',
          fetchFn: async () => Response.json({ numFound: 0 }),
        })
      ).toEqual([]);

      expect(
        await searchOpenLibrary({
          title: 'Dune',
          fetchFn: async () => Response.json({ numFound: 1, docs: { invalid: true } }),
        })
      ).toEqual([]);

      let capturedUrl = '';
      await searchOpenLibrary({
        isbn: '978-0-441-17271-9',
        title: 'Dune',
        fetchFn: async (input) => {
          capturedUrl = String(input);
          return Response.json({ numFound: 0, docs: [] });
        },
      });
      const parsedUrl = new URL(capturedUrl);
      expect(parsedUrl.searchParams.get('isbn')).toBe('9780441172719');
      expect(parsedUrl.searchParams.get('title')).toBeNull();
    });
  });

  describe('librivox', () => {
    it('surfaces AudibleUpstreamError on 429, 500, and malformed JSON', async () => {
      for (const [status, checkRateLimit] of [
        [429, true],
        [500, false],
      ] as const) {
        let caught: unknown = null;
        try {
          await searchLibriVoxMetadata({
            title: 'Dracula',
            fetchFn: async () => new Response('error', { status }),
          });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(AudibleUpstreamError);
        expect((caught as AudibleUpstreamError).status).toBe(status);
        expect((caught as AudibleUpstreamError).isRateLimited).toBe(checkRateLimit);
        expect((caught as AudibleUpstreamError).isTransient).toBe(true);
      }

      let jsonErr: unknown = null;
      try {
        await searchLibriVoxMetadata({
          title: 'Dracula',
          fetchFn: async () => new Response('{broken', { status: 200 }),
        });
      } catch (err) {
        jsonErr = err;
      }
      expect(jsonErr).toBeInstanceOf(AudibleUpstreamError);
      expect((jsonErr as AudibleUpstreamError).isTransient).toBe(true);
    });

    it('handles object-map books payloads and author-only searches', async () => {
      let capturedUrl = '';
      const items = await searchLibriVoxMetadata({
        author: 'Jane Austen',
        limit: 2,
        fetchFn: async (input) => {
          capturedUrl = String(input);
          return Response.json({
            books: {
              '0': {
                id: '52',
                title: 'Pride and Prejudice',
                copyright_year: '1813',
                totaltimesecs: '41230',
                authors: [{ first_name: 'Jane', last_name: 'Austen' }],
              },
              '1': {
                id: '101',
                title: 'Emma',
                copyright_year: '1815',
                totaltimesecs: 52000,
                authors: [{ first_name: 'Jane', last_name: 'Austen' }],
              },
              '2': {
                id: '102',
                title: 'Persuasion',
                authors: [{ first_name: 'Jane', last_name: 'Austen' }],
              },
            },
          });
        },
      });

      const parsedUrl = new URL(capturedUrl);
      expect(parsedUrl.searchParams.get('author')).toBe('Jane Austen');
      expect(parsedUrl.searchParams.get('title')).toBeNull();
      expect(items).toHaveLength(2);
      expect(items.map((b) => b.externalId)).toEqual(['lv:52', 'lv:101']);
      expect(items[0]?.durationSec).toBe(41230);
      expect(items[0]?.publishedYear).toBe(1813);

      // Missing title and author returns [] without fetching
      let called = false;
      expect(
        await searchLibriVoxMetadata({
          fetchFn: async () => {
            called = true;
            return Response.json({});
          },
        })
      ).toEqual([]);
      expect(called).toBe(false);

      // Object without title is skipped by parser
      expect(parseLibriVoxBook({ id: '999', title: '   ' }, 'us')).toBeNull();
    });
  });

  describe('internet-archive', () => {
    it('surfaces AudibleUpstreamError on 429, 502, and malformed JSON', async () => {
      for (const [status, checkRateLimit] of [
        [429, true],
        [502, false],
      ] as const) {
        let caught: unknown = null;
        try {
          await searchInternetArchiveMetadata({
            title: 'The Time Machine',
            fetchFn: async () => new Response('error', { status }),
          });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(AudibleUpstreamError);
        expect((caught as AudibleUpstreamError).status).toBe(status);
        expect((caught as AudibleUpstreamError).isRateLimited).toBe(checkRateLimit);
        expect((caught as AudibleUpstreamError).isTransient).toBe(true);
      }

      let jsonErr: unknown = null;
      try {
        await searchInternetArchiveMetadata({
          title: 'The Time Machine',
          fetchFn: async () => new Response('not json at all', { status: 200 }),
        });
      } catch (err) {
        jsonErr = err;
      }
      expect(jsonErr).toBeInstanceOf(AudibleUpstreamError);
      expect((jsonErr as AudibleUpstreamError).isTransient).toBe(true);
    });

    it('handles array-valued title, description, publisher, language, and ISBN queries', async () => {
      const parsed = parseInternetArchiveDoc(
        {
          identifier: 'timemachine_poly',
          title: ['   ', 'The Time Machine', 'Alternate Title'],
          creator: 'H. G. Wells',
          description: ['', '<p>Classic <i>sci-fi</i> tale.</p>', 'Secondary summary'],
          publisher: ['', 'Heinemann', 'Second Publisher'],
          year: 1895,
          subject: ['Science Fiction', 'Time Travel'],
          language: ['  ', 'eng', 'fre'],
        },
        'us'
      );

      expect(parsed).not.toBeNull();
      expect(parsed?.title).toBe('The Time Machine');
      expect(parsed?.authors).toEqual(['H. G. Wells']);
      expect(parsed?.description).toBe('Classic sci-fi tale.');
      expect(parsed?.publisher).toBe('Heinemann');
      expect(parsed?.language).toBe('English');
      expect(parsed?.publishedYear).toBe(1895);
      expect(parsed?.genres).toEqual(['Science Fiction', 'Time Travel']);

      let capturedUrl = '';
      const results = await searchInternetArchiveMetadata({
        isbn: '9780441172719',
        title: 'Dune',
        fetchFn: async (input) => {
          capturedUrl = String(input);
          return Response.json({
            response: {
              numFound: 1,
              docs: [
                {
                  identifier: 'dune_isbn_match',
                  title: ['Dune'],
                  creator: ['Frank Herbert'],
                  description: ['<p>Desert planet Arrakis.</p>'],
                  publisher: ['Chilton Books'],
                  year: '1965',
                },
              ],
            },
          });
        },
      });

      const parsedUrl = new URL(capturedUrl);
      expect(parsedUrl.searchParams.get('q')).toBe(
        'mediatype:(texts OR audio) AND "9780441172719"'
      );
      expect(results).toHaveLength(1);
      expect(results[0]?.externalId).toBe('ia:dune_isbn_match');
      expect(results[0]?.publisher).toBe('Chilton Books');
      expect(results[0]?.description).toBe('Desert planet Arrakis.');
    });
  });

  describe('provider request tracing (onRequest)', () => {
    it('emits sanitized request traces and never leaks Google Books API keys', async () => {
      const traces: Array<{
        provider: string;
        params: Record<string, string>;
        url?: string;
        resultCount: number;
        status: string;
      }> = [];

      await searchGoogleBooks({
        title: 'Unique',
        author: 'Sean Oswald',
        googleBooksApiKey: 'super-secret-gb-key',
        onRequest: (trace) => traces.push(trace),
        fetchFn: async () => Response.json({ totalItems: 0, items: [] }),
      });

      expect(traces).toHaveLength(1);
      expect(traces[0]).toMatchObject({
        provider: 'google_books',
        params: {
          q: 'intitle:Unique inauthor:"Sean Oswald"',
          maxResults: '12',
          printType: 'books',
        },
        resultCount: 0,
        status: 'ok',
      });
      expect(traces[0]?.url).toContain('googleapis.com/books/v1/volumes?');
      expect(traces[0]?.url).not.toContain('super-secret-gb-key');
      expect(traces[0]?.url).not.toContain('key=');
    });

    it('emits request traces for iTunes, Open Library, LibriVox, and Internet Archive', async () => {
      const traces: Array<{
        provider: string;
        params: Record<string, string>;
        url?: string;
        resultCount: number;
        status: string;
      }> = [];

      await searchItunesAudiobooks({
        title: 'Dune',
        author: 'Frank Herbert',
        region: 'uk',
        onRequest: (trace) => traces.push(trace),
        fetchFn: async () => Response.json({ resultCount: 0, results: [] }),
      });
      await searchOpenLibrary({
        title: 'Dune',
        author: 'Frank Herbert',
        onRequest: (trace) => traces.push(trace),
        fetchFn: async () => Response.json({ docs: [] }),
      });
      await searchLibriVoxMetadata({
        title: 'Dune',
        onRequest: (trace) => traces.push(trace),
        fetchFn: async () => new Response('Not Found', { status: 404 }),
      });
      await searchInternetArchiveMetadata({
        title: 'Dune',
        onRequest: (trace) => traces.push(trace),
        fetchFn: async () => Response.json({ response: { docs: [] } }),
      });

      expect(traces.map((t) => t.provider)).toEqual([
        'itunes',
        'open_library',
        'librivox',
        'internet_archive',
      ]);
      expect(traces[0]?.params).toMatchObject({ term: 'Dune Frank Herbert', country: 'GB' });
      expect(traces[1]?.params).toEqual({ title: 'Dune', author: 'Frank Herbert' });
      expect(traces[2]?.params).toMatchObject({ title: '^Dune' });
      expect(traces[3]?.params.q).toContain('title:("Dune")');
    });
  });
});
