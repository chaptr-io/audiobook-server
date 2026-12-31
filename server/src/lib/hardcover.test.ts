import { describe, expect, it } from 'bun:test';
import {
  buildHardcoverAutoMatchQueries,
  computeHardcoverProgressPayload,
  HARDCOVER_STATUS,
  HardcoverClient,
  type HardcoverEdition,
  normalizeHardcoverSearchQuery,
  normalizeHardcoverToken,
  pickBestEdition,
  scoreBookMatch,
} from './hardcover';

describe('hardcover helpers', () => {
  it('normalizes tokens with or without Bearer prefix', () => {
    expect(normalizeHardcoverToken('  Bearer hc_abc123  ')).toBe('hc_abc123');
    expect(normalizeHardcoverToken('bearer hc_xyz')).toBe('hc_xyz');
    expect(normalizeHardcoverToken('hc_raw_token')).toBe('hc_raw_token');
  });

  it('picks exact ASIN/ISBN edition first, then closest audio duration edition', () => {
    const editions: HardcoverEdition[] = [
      {
        id: 1,
        bookId: 10,
        title: 'Paperback',
        editionFormat: 'Paperback',
        isbn10: null,
        isbn13: '9780441172719',
        asin: null,
        audioSeconds: null,
        pages: 688,
      },
      {
        id: 2,
        bookId: 10,
        title: 'Audiobook Short',
        editionFormat: 'Audiobook',
        isbn10: null,
        isbn13: null,
        asin: 'B000123456',
        audioSeconds: 36000,
        pages: null,
      },
      {
        id: 3,
        bookId: 10,
        title: 'Audiobook Unabridged',
        editionFormat: 'Audiobook',
        isbn10: null,
        isbn13: null,
        asin: 'B000999999',
        audioSeconds: 75600,
        pages: null,
      },
    ];

    expect(pickBestEdition(editions, { asin: 'B000123456' })?.id).toBe(2);
    // Audio edition is preferred over print ISBN when audio editions exist
    expect(pickBestEdition(editions, { isbn: '978-0441172719' })?.id).toBe(2);
    expect(pickBestEdition(editions, { localDurationSec: 75000 })?.id).toBe(3);

    // When no audio editions exist, exact print ISBN wins over other print editions
    const printOnly: HardcoverEdition[] = [
      {
        id: 10,
        bookId: 10,
        title: 'Hardcover',
        editionFormat: 'Hardcover',
        isbn10: null,
        isbn13: '9780000000001',
        asin: null,
        audioSeconds: null,
        pages: 500,
      },
      {
        id: 11,
        bookId: 10,
        title: 'Paperback',
        editionFormat: 'Paperback',
        isbn10: null,
        isbn13: '9780441172719',
        asin: null,
        audioSeconds: null,
        pages: 688,
      },
    ];
    expect(pickBestEdition(printOnly, { isbn: '978-0441172719' })?.id).toBe(11);

    // Audio edition matching ISBN beats non-matching audio edition
    const audioIsbnEditions: HardcoverEdition[] = [
      ...editions,
      {
        id: 4,
        bookId: 10,
        title: 'Audiobook ISBN Match',
        editionFormat: 'Audiobook',
        isbn10: null,
        isbn13: '9780441172719',
        asin: null,
        audioSeconds: 70000,
        pages: null,
      },
    ];
    expect(pickBestEdition(audioIsbnEditions, { isbn: '978-0441172719' })?.id).toBe(4);
  });

  it('prefers ASIN-matched and ebook/Kindle editions over print paperbacks when preferEbookEdition is true', () => {
    const editions: HardcoverEdition[] = [
      {
        id: 101,
        bookId: 50,
        title: 'Accidental Champion 7',
        editionFormat: 'Paperback',
        isbn10: null,
        isbn13: '9798243151818',
        asin: null,
        audioSeconds: null,
        pages: 512,
        publisher: 'Independently Published',
      },
      {
        id: 102,
        bookId: 50,
        title: 'Accidental Champion 7',
        editionFormat: 'Kindle Edition',
        isbn10: null,
        isbn13: null,
        asin: 'B0FQK4J6CX',
        audioSeconds: null,
        pages: null,
        publisher: 'Aethon Books',
      },
      {
        id: 103,
        bookId: 50,
        title: 'Accidental Champion 7',
        editionFormat: 'Audiobook',
        isbn10: null,
        isbn13: null,
        asin: 'B0AUDIO999',
        audioSeconds: 42000,
        pages: null,
        publisher: 'Podium Audio',
      },
    ];

    // Exact ASIN match selects the Kindle edition over KDP paperback
    expect(pickBestEdition(editions, { asin: 'B0FQK4J6CX', preferEbookEdition: true })?.id).toBe(
      102
    );

    // Even without an ASIN or ISBN, preferEbookEdition prefers the Kindle/ebook edition over paperback
    expect(pickBestEdition(editions, { preferEbookEdition: true })?.id).toBe(102);
  });

  it('scores strict Title + Author matches accurately and rejects mismatches', () => {
    expect(
      scoreBookMatch(
        { title: 'Project Hail Mary (Unabridged)', author: 'Andy Weir' },
        { title: 'Project Hail Mary', authors: ['Andy Weir'] }
      )
    ).toBeGreaterThanOrEqual(0.95);

    expect(
      scoreBookMatch(
        { title: 'Dune', author: 'Frank Herbert' },
        { title: 'Dune: Book One', authors: ['Frank Herbert'] }
      )
    ).toBeGreaterThanOrEqual(0.85);

    // Same title, different author -> rejected
    expect(
      scoreBookMatch(
        { title: 'The Outsider', author: 'Stephen King' },
        { title: 'The Outsider', authors: ['Albert Camus'] }
      )
    ).toBe(0);

    // Different title, same author -> rejected
    expect(
      scoreBookMatch(
        { title: 'The Martian', author: 'Andy Weir' },
        { title: 'Artemis', authors: ['Andy Weir'] }
      )
    ).toBe(0);

    // Spaced vs compact vs undotted author initials -> exact match
    expect(
      scoreBookMatch(
        { title: 'Steel World', author: 'B. V. Larson' },
        { title: 'Steel World', authors: ['B.V. Larson'] }
      )
    ).toBe(1);

    expect(
      scoreBookMatch(
        { title: 'Steel World', author: 'B. V. Larson' },
        { title: 'Steel World', authors: ['BV Larson'] }
      )
    ).toBe(1);

    // Multi-author local string still matches primary Hardcover author
    expect(
      scoreBookMatch(
        { title: 'Steel World', author: 'B. V. Larson, David VanDyke' },
        { title: 'Steel World', authors: ['B.V. Larson'] }
      )
    ).toBe(1);
  });

  it('normalizes spaced initials in Hardcover search queries and builds fallback queries', () => {
    expect(normalizeHardcoverSearchQuery('Steel World B. V. Larson')).toBe(
      'Steel World B.V. Larson'
    );
    expect(normalizeHardcoverSearchQuery('The Hobbit J. R. R. Tolkien')).toBe(
      'The Hobbit J.R.R. Tolkien'
    );
    expect(normalizeHardcoverSearchQuery('Dune Frank Herbert')).toBe('Dune Frank Herbert');
    expect(normalizeHardcoverSearchQuery('  John  A.  Smith  ')).toBe('John A. Smith');

    expect(buildHardcoverAutoMatchQueries('Steel World', 'B. V. Larson')).toEqual([
      'Steel World B.V. Larson',
      'Steel World Larson',
      'Steel World',
    ]);
    expect(buildHardcoverAutoMatchQueries('Project Hail Mary (Unabridged)', 'Andy Weir')).toEqual([
      'Project Hail Mary Andy Weir',
      'Project Hail Mary Weir',
      'Project Hail Mary',
    ]);
    expect(buildHardcoverAutoMatchQueries('Dune', null)).toEqual(['Dune']);
  });

  it('computes audio_seconds or proportional pages payload for reading & finished states', () => {
    const audioReading = computeHardcoverProgressPayload({
      overallPositionSec: 1800,
      durationSec: 3600,
      isFinished: false,
      editionAudioSeconds: 7200,
    });
    expect(audioReading.statusId).toBe(HARDCOVER_STATUS.CURRENTLY_READING);
    expect(audioReading.progressSeconds).toBe(3600);
    expect(audioReading.finishedAt).toBeNull();

    const audioFinished = computeHardcoverProgressPayload({
      overallPositionSec: 3500,
      durationSec: 3600,
      isFinished: true,
      finishedAt: '2026-12-01T10:00:00.000Z',
      editionAudioSeconds: 7200,
    });
    expect(audioFinished.statusId).toBe(HARDCOVER_STATUS.READ);
    expect(audioFinished.progressSeconds).toBe(7200);
    expect(audioFinished.finishedAt).toBe('2026-12-01');

    const pagesFallback = computeHardcoverProgressPayload({
      overallPositionSec: 900,
      durationSec: 3600,
      isFinished: false,
      editionAudioSeconds: null,
      editionPages: 400,
    });
    expect(pagesFallback.progressPages).toBe(100);
    expect(pagesFallback.progressSeconds).toBeUndefined();
  });
});

describe('HardcoverClient', () => {
  it('calls getMe with Bearer header and retries transient 429 responses', async () => {
    let attempts = 0;
    const client = new HardcoverClient({
      token: 'Bearer hc_test_token',
      minRequestIntervalMs: 0,
      maxRetries: 2,
      fetchFn: async (_url, init) => {
        attempts++;
        const auth = (init?.headers as Record<string, string>)?.Authorization;
        expect(auth).toBe('Bearer hc_test_token');
        if (attempts === 1) {
          return new Response('Too Many Requests', {
            status: 429,
            headers: { 'retry-after': '1' },
          });
        }
        return new Response(
          JSON.stringify({ data: { me: [{ id: 42, username: 'alice_reads' }] } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    const me = await client.getMe();
    expect(attempts).toBe(2);
    expect(me).toEqual({ id: 42, username: 'alice_reads' });
  });

  it('retries transient ECONNREFUSED errors and emits live retry status', async () => {
    let attempts = 0;
    const statuses: string[] = [];
    const client = new HardcoverClient({
      token: 'hc_test_token',
      minRequestIntervalMs: 0,
      retryBaseDelayMs: 1,
      maxRetries: 2,
      fetchFn: async () => {
        attempts++;
        if (attempts === 1) {
          const err = new Error(
            'ECONNREFUSED: Unable to connect. Is the computer able to access the url?'
          );
          (err as NodeJS.ErrnoException).code = 'ECONNREFUSED';
          throw err;
        }
        return new Response(JSON.stringify({ data: { me: [{ id: 7, username: 'recovered' }] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const me = await client.getMe({ onStatus: (msg) => statuses.push(msg) });
    expect(attempts).toBe(2);
    expect(me).toEqual({ id: 7, username: 'recovered' });
    expect(
      statuses.some((s) => s.includes('connection refused') && s.includes('attempt 2/3'))
    ).toBe(true);
  });

  it('enforces per-request timeout and throws a clear error once retries are exhausted', async () => {
    let attempts = 0;
    const statuses: string[] = [];
    const client = new HardcoverClient({
      token: 'hc_test_token',
      minRequestIntervalMs: 0,
      requestTimeoutMs: 30,
      retryBaseDelayMs: 1,
      maxRetries: 1,
      fetchFn: async (_url, init) => {
        attempts++;
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          );
        });
      },
    });

    await expect(client.getMe({ onStatus: (msg) => statuses.push(msg) })).rejects.toThrow(
      /timed out/i
    );
    expect(attempts).toBe(2);
    expect(statuses.some((s) => s.includes('timed out') && s.includes('attempt 2/2'))).toBe(true);
  });

  it('cancels immediately during retry backoff when AbortSignal aborts', async () => {
    const controller = new AbortController();
    const client = new HardcoverClient({
      token: 'hc_test_token',
      minRequestIntervalMs: 0,
      retryBaseDelayMs: 5_000,
      maxRetries: 2,
      fetchFn: async () =>
        new Response('Service Unavailable', {
          status: 503,
        }),
    });

    const startedAt = Date.now();
    setTimeout(() => controller.abort(), 25);
    await expect(client.getMe({ signal: controller.signal })).rejects.toThrow(/Aborted/);
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it('skips BooksWithEditions when searchBooks is called with includeEditions: false', async () => {
    const queries: string[] = [];
    const client = new HardcoverClient({
      token: 'hc_test_token',
      minRequestIntervalMs: 0,
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
        queries.push(body.query);
        return Response.json({
          data: {
            search: {
              results: {
                hits: [
                  {
                    document: {
                      id: 99,
                      title: 'Dune',
                      slug: 'dune',
                      author_names: ['Frank Herbert'],
                    },
                  },
                ],
              },
            },
          },
        });
      },
    });

    const results = await client.searchBooks('Dune', 5, { includeEditions: false });
    expect(results).toHaveLength(1);
    expect(results[0]?.title).toBe('Dune');
    expect(results[0]?.authors).toEqual(['Frank Herbert']);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('SearchHardcoverBooks');
  });

  it('rejects control and non-ASCII characters in normalizeHardcoverToken', () => {
    expect(() => normalizeHardcoverToken('hc_bad\r\nheader')).toThrow(/control|non-ASCII/i);
    expect(() => normalizeHardcoverToken('hc_bad\u0000tok')).toThrow(/control|non-ASCII/i);
    expect(() => normalizeHardcoverToken('hc_café')).toThrow(/control|non-ASCII/i);
  });

  it('retries malformed JSON, HTTP-date Retry-After, and GraphQL rate-limit errors, and enforces 5 MB body cap', async () => {
    let calls = 0;
    let bodyCancelled = false;
    const retryDate = new Date(Date.now() + 200).toUTCString();
    const client = new HardcoverClient({
      token: 'hc_test_token',
      minRequestIntervalMs: 0,
      retryBaseDelayMs: 0,
      maxRetries: 3,
      fetchFn: async () => {
        calls++;
        if (calls === 1) {
          const stream = new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(new TextEncoder().encode('rate limited'));
            },
            cancel() {
              bodyCancelled = true;
            },
          });
          return new Response(stream, {
            status: 429,
            headers: { 'Retry-After': retryDate },
          });
        }
        if (calls === 2) {
          return new Response('{bad json', { status: 200 });
        }
        if (calls === 3) {
          return Response.json({
            errors: [{ message: 'Too many requests', extensions: { code: 'RATE_LIMITED' } }],
          });
        }
        return Response.json({ data: { me: [{ id: 1, username: 'ok' }] } });
      },
    });

    const me = await client.getMe();
    expect(me).toEqual({ id: 1, username: 'ok' });
    expect(calls).toBe(4);
    expect(bodyCancelled).toBe(true);

    const oversized = 'x'.repeat(5 * 1024 * 1024 + 10);
    const bigClient = new HardcoverClient({
      token: 'hc_test_token',
      minRequestIntervalMs: 0,
      maxRetries: 0,
      fetchFn: async () => new Response(oversized, { status: 200 }),
    });
    await expect(bigClient.getMe()).rejects.toThrow(/maximum allowed size/i);
  });

  it('serializes explicit null progressSeconds/progressPages on upsertUserBookRead', async () => {
    let sentVars: Record<string, unknown> | undefined;
    const client = new HardcoverClient({
      token: 'hc_test_token',
      minRequestIntervalMs: 0,
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          variables?: Record<string, unknown>;
        };
        sentVars = body.variables;
        return Response.json({ data: { update_user_book_read: { id: 55, error: null } } });
      },
    });
    await client.upsertUserBookRead({
      userBookId: 10,
      existingReadId: 55,
      progressSeconds: 1200,
      progressPages: null,
    });
    expect(sentVars?.object).toEqual({
      progress_seconds: 1200,
      progress_pages: null,
    });
  });

  it('parses review_raw in getUserBook and sends review_raw in upsertUserBook', async () => {
    let sentVars: Record<string, unknown> | undefined;
    const client = new HardcoverClient({
      token: 'hc_test_token',
      minRequestIntervalMs: 0,
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query?: string;
          variables?: Record<string, unknown>;
        };
        if (body.query?.includes('GetUserBook')) {
          return Response.json({
            data: {
              me: [
                {
                  user_books: [
                    {
                      id: 99,
                      status_id: 3,
                      edition_id: 12,
                      rating: 4.5,
                      review_raw: '  Loved the narration!  ',
                      user_book_reads: [],
                    },
                  ],
                },
              ],
            },
          });
        }
        sentVars = body.variables;
        return Response.json({ data: { update_user_book: { id: 99, error: null } } });
      },
    });

    const userBook = await client.getUserBook(500);
    expect(userBook?.rating).toBe(4.5);
    expect(userBook?.reviewRaw).toBe('Loved the narration!');

    await client.upsertUserBook({
      existingUserBookId: 99,
      bookId: 500,
      rating: 5,
      reviewRaw: 'Updated review',
    });
    expect(sentVars?.object).toEqual({
      rating: 5,
      review_raw: 'Updated review',
    });

    await client.upsertUserBook({
      existingUserBookId: 99,
      bookId: 500,
      reviewRaw: null,
    });
    expect(sentVars?.object).toEqual({
      review_raw: '',
    });
  });

  it('searchAuthorBooks finds matching author and parses upcoming books and series metadata', async () => {
    const client = new HardcoverClient({
      token: 'hc_test_token',
      minRequestIntervalMs: 0,
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
        if (body.query?.includes('SearchHardcoverAuthors')) {
          return Response.json({
            data: {
              search: {
                results: {
                  hits: [{ document: { id: 77, name: 'Glynn Stewart' } }],
                },
              },
            },
          });
        }
        return Response.json({
          data: {
            books: [
              {
                id: 9001,
                title: 'Starship Future',
                subtitle: 'Book 22',
                slug: 'starship-future',
                release_year: 2099,
                release_date: '2099-11-01',
                rating: 4.8,
                ratings_count: 12,
                cached_contributors: [{ author: { name: 'Glynn Stewart' }, contribution: null }],
                book_series: [{ position: 22, series: { name: "Starship's Mage" } }],
                image: { url: 'https://assets.hardcover.app/9001.jpg' },
                editions: [
                  {
                    asin: 'B0HC9001',
                    audio_seconds: 42000,
                    edition_format: 'Audiobook',
                    reading_format: { format: 'Audiobook' },
                  },
                ],
              },
            ],
          },
        });
      },
    });

    const books = await client.searchAuthorBooks('Glynn Stewart');
    expect(books).toEqual([
      {
        hardcoverBookId: 9001,
        asin: 'B0HC9001',
        title: 'Starship Future',
        subtitle: 'Book 22',
        slug: 'starship-future',
        authors: ['Glynn Stewart'],
        seriesName: "Starship's Mage",
        sequence: '22',
        coverUrl: 'https://assets.hardcover.app/9001.jpg',
        publishedDate: '2099-11-01',
        durationSec: 42000,
        rating: 4.8,
        ratingCount: 12,
      },
    ]);
  });

  it('getBooksWithEditions prefers omnibus range in book_series.details over numeric position', async () => {
    const client = new HardcoverClient({
      token: 'hc_test',
      minRequestIntervalMs: 0,
      fetchFn: async () =>
        Response.json({
          data: {
            books: [
              {
                id: 2390073,
                title: 'Legion: The Many Lives of Stephen Leeds',
                subtitle: null,
                slug: 'legion-the-many-lives-of-stephen-leeds',
                release_year: 2018,
                release_date: '2018-09-18',
                description: null,
                rating: 4.1,
                ratings_count: 500,
                cached_contributors: [],
                cached_tags: null,
                book_series: [{ position: 1, details: '1-3', series: { name: 'Legion' } }],
                image: null,
                editions: [],
              },
              {
                id: 2390074,
                title: 'Legion: Novella',
                subtitle: null,
                slug: 'legion-novella',
                release_year: 2012,
                release_date: '2012-10-02',
                description: null,
                rating: 4.2,
                ratings_count: 200,
                cached_contributors: [],
                cached_tags: null,
                book_series: [{ position: 1.5, details: 'Novella', series: { name: 'Legion' } }],
                image: null,
                editions: [],
              },
              {
                id: 2390075,
                title: 'Legion: Unpositioned Omnibus',
                subtitle: null,
                slug: 'legion-unpositioned-omnibus',
                release_year: 2018,
                release_date: '2018-09-18',
                description: null,
                rating: 4.0,
                ratings_count: 100,
                cached_contributors: [],
                cached_tags: null,
                book_series: [{ position: null, details: 'Books 1-3', series: { name: 'Legion' } }],
                image: null,
                editions: [],
              },
            ],
          },
        }),
    });

    const books = await client.getBooksWithEditions([2390073, 2390074, 2390075]);
    expect(books.map((b) => ({ id: b.id, seriesList: b.seriesList }))).toEqual([
      { id: 2390073, seriesList: [{ name: 'Legion', sequence: '1-3' }] },
      { id: 2390074, seriesList: [{ name: 'Legion', sequence: '1.5' }] },
      { id: 2390075, seriesList: [{ name: 'Legion', sequence: '1-3' }] },
    ]);
  });

  it('searchNarratorBooks queries narrator-role editions, deduplicates by book ID, and extracts authors + narrators', async () => {
    const queries: string[] = [];
    const client = new HardcoverClient({
      token: 'hc_test_token',
      minRequestIntervalMs: 0,
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
        queries.push(body.query ?? '');
        if ((body.query ?? '').includes('SearchHardcoverNarrator')) {
          return Response.json({
            data: {
              search: {
                results: {
                  hits: [
                    { document: { id: '42', name: 'Jeff Hays' } },
                    { document: { id: '99', name: 'Jeff Hayes' } },
                  ],
                },
              },
            },
          });
        }
        return Response.json({
          data: {
            editions: [
              {
                id: 1001,
                asin: null,
                audio_seconds: null,
                edition_format: 'Paperback',
                release_date: '2024-01-01',
                cached_contributors: [{ author: { name: 'Jeff Hays' }, contribution: 'Narrator' }],
                image: null,
                reading_format: { format: 'Physical' },
                book: {
                  id: 500,
                  title: 'Soundbooth Exclusive',
                  subtitle: 'Book 1',
                  slug: 'soundbooth-exclusive',
                  release_year: 2024,
                  release_date: '2024-01-01',
                  rating: 4.85,
                  ratings_count: 120,
                  cached_contributors: [
                    { author: { name: 'Matt Dinniman' }, contribution: 'Author' },
                  ],
                  book_series: [{ position: 1, details: null, series: { name: 'Soundbooth' } }],
                  image: { url: 'https://assets.hardcover.app/book-500.jpg' },
                },
              },
              {
                id: 1002,
                asin: 'b0soundbooth',
                audio_seconds: 36000,
                edition_format: 'Audiobook',
                release_date: '2024-02-01',
                cached_contributors: [
                  { author: { name: 'Jeff Hays' }, contribution: 'Narrator' },
                  { author: { name: 'Annie Ellicott' }, contribution: 'Narrator' },
                ],
                image: { url: 'https://assets.hardcover.app/ed-1002.jpg' },
                reading_format: { format: 'Audiobook' },
                book: {
                  id: 500,
                  title: 'Soundbooth Exclusive',
                  subtitle: 'Book 1',
                  slug: 'soundbooth-exclusive',
                  release_year: 2024,
                  release_date: '2024-01-01',
                  rating: 4.85,
                  ratings_count: 120,
                  cached_contributors: [
                    { author: { name: 'Matt Dinniman' }, contribution: 'Author' },
                  ],
                  book_series: [{ position: 1, details: null, series: { name: 'Soundbooth' } }],
                  image: { url: 'https://assets.hardcover.app/book-500.jpg' },
                },
              },
            ],
          },
        });
      },
    });

    const items = await client.searchNarratorBooks('Jeff Hays');
    expect(queries.some((q) => q.includes('contribution: { _ilike: "%narrat%" }'))).toBe(true);
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      hardcoverBookId: 500,
      asin: 'B0SOUNDBOOTH',
      title: 'Soundbooth Exclusive',
      subtitle: 'Book 1',
      slug: 'soundbooth-exclusive',
      authors: ['Matt Dinniman'],
      narrators: ['Jeff Hays', 'Annie Ellicott'],
      seriesName: 'Soundbooth',
      sequence: '1',
      coverUrl: 'https://assets.hardcover.app/ed-1002.jpg',
      publishedDate: '2024-02-01',
      durationSec: 36000,
      rating: 4.85,
      ratingCount: 120,
    });
  });
});
