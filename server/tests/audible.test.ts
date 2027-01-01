import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { books } from '../src/db/schema';
import {
  type AudibleBookMatch,
  AudibleUpstreamError,
  combineTitleWithSeriesSearchPhrase,
  enrichAudibleCandidate,
  type FetchLike,
  fetchAudibleBookReviews,
  fetchJsonWithTimeout,
  isAllowedAudibleCoverUrl,
  parseAudnexusAuthor,
  sanitizeAudibleHtml,
  searchAudibleCatalog,
} from '../src/lib/audible';
import type { BatchJobState } from '../src/services/events';
import {
  createCoverImage,
  createM4bWithChaptersAndCover,
  createMp3Fixture,
} from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Audible Metadata Matching (Search, Fallback & Selective Apply)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('validates allowed Audible/Amazon cover image CDN URLs strictly', () => {
    expect(isAllowedAudibleCoverUrl('https://m.media-amazon.com/images/I/test.jpg')).toBe(true);
    expect(isAllowedAudibleCoverUrl('https://images-na.ssl-images-amazon.com/images/I/x.jpg')).toBe(
      true
    );
    expect(isAllowedAudibleCoverUrl('http://m.media-amazon.com/images/I/test.jpg')).toBe(false);
    expect(isAllowedAudibleCoverUrl('https://127.0.0.1/secret.jpg')).toBe(false);
    expect(isAllowedAudibleCoverUrl('https://evil.example.com/cover.jpg')).toBe(false);
  });

  it('preserves safe Audible/Audnexus HTML formatting while stripping unsafe tags and attributes', () => {
    expect(
      sanitizeAudibleHtml(
        '<p class="lead" onclick="alert(1)">Hello <b style="color:red">world</b>!<br/><i>Line 2</i></p><ul><li>One</li><li>Two</li></ul>'
      )
    ).toBe('<p>Hello <b>world</b>!<br><i>Line 2</i></p><ul><li>One</li><li>Two</li></ul>');

    expect(
      sanitizeAudibleHtml(
        '<p>Safe <a href="https://example.com/book?a=1&amp;b=2" onclick="evil()">link</a> and <a href="javascript:alert(1)">bad link</a>.</p>'
      )
    ).toBe('<p>Safe <a href="https://example.com/book?a=1&amp;b=2">link</a> and bad link.</p>');

    expect(
      sanitizeAudibleHtml(
        '<!-- hidden --><p>Keep this.</p><script>alert("xss")</script><style>body{display:none}</style><iframe src="https://evil.example"></iframe>'
      )
    ).toBe('<p>Keep this.</p>');

    // Plain text (including LitRPG angle-bracket notifications) is untouched
    expect(sanitizeAudibleHtml('Plain summary with a < b and <System Alert>.')).toBe(
      'Plain summary with a < b and <System Alert>.'
    );

    // Empty or script-only HTML collapses to null
    expect(sanitizeAudibleHtml('<p>&nbsp;  </p>')).toBeNull();
    expect(sanitizeAudibleHtml('<script>alert(1)</script>')).toBeNull();
    expect(sanitizeAudibleHtml('   ')).toBeNull();
    expect(sanitizeAudibleHtml(null)).toBeNull();

    // Author bio parsing also preserves sanitized HTML
    const author = parseAudnexusAuthor(
      {
        asin: 'B0AUTH0001',
        name: 'Todd Herzman',
        description: '<p>Author of <em>Accidental Champion</em>.</p><script>bad()</script>',
      },
      'us'
    );
    expect(author?.description).toBe('<p>Author of <em>Accidental Champion</em>.</p>');
  });

  it('searches Audible + enriches via Audnexus with fallback, applies selected fields + cover + sidecar + tone embed, and enforces admin-only access', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const listenerHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Prepare a real JPEG image to serve from our mocked Amazon CDN
    const mockCoverFile = join(ctx.rootDir, 'mock-audible-cover.jpg');
    await createCoverImage(mockCoverFile, 'gold');
    const mockCoverBytes = new Uint8Array(await Bun.file(mockCoverFile).arrayBuffer());

    const mockFetch: FetchLike = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.startsWith('https://api.audible.com/1.0/catalog/products?')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0CHAMP001',
                title: 'Accidental Champion',
                authors: [{ name: 'Todd Herzman' }],
                narrators: [{ name: 'John Pirhalla' }],
                runtime_length_min: 1246,
                product_images: {
                  '500': 'https://m.media-amazon.com/images/I/fallback500.jpg',
                },
              },
              {
                asin: 'B0FALLBK02',
                title: 'Accidental Champion: Omnibus',
                subtitle: 'Direct Audible Fallback',
                authors: [{ name: 'Todd Herzman' }],
                narrators: [{ name: 'John Pirhalla' }],
                series: [{ title: 'Accidental Champion', sequence: 'Book 1-3' }],
                publisher_name: 'Aethon Audio',
                release_date: '2025-01-10',
                language: 'english',
                publisher_summary: '<p>Fallback <b>HTML</b> summary.</p>',
                runtime_length_min: 3000,
                category_ladders: [
                  { ladder: [{ name: 'Science Fiction & Fantasy' }, { name: 'LitRPG' }] },
                ],
                product_images: {
                  '1024': 'https://m.media-amazon.com/images/I/omnibus1024.jpg',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url === 'https://api.audnex.us/books/B0CHAMP001?region=us') {
        return new Response(
          JSON.stringify({
            asin: 'B0CHAMP001',
            title: 'Accidental Champion',
            subtitle: 'A LitRPG Adventure',
            authors: [{ name: 'Todd Herzman' }],
            narrators: [{ name: 'John Pirhalla' }],
            seriesPrimary: { name: 'Accidental Champion', position: '1' },
            publisherName: 'Aethon Audio',
            releaseDate: '2024-05-14T00:00:00.000Z',
            genres: [
              { name: 'Science Fiction & Fantasy', type: 'genre' },
              { name: 'LitRPG', type: 'tag' },
              { name: 'Progression', type: 'tag' },
            ],
            language: 'english',
            isbn: '9781000000001',
            isAdult: true,
            formatType: 'unabridged',
            summary:
              '<p>He didn&apos;t plan on becoming a champion.</p><p>Then the System arrived.</p>',
            image: 'https://m.media-amazon.com/images/I/champion.jpg',
            runtimeLengthMin: 1246,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Simulate Audnexus 404 for the second book to verify graceful Audible fallback
      if (url === 'https://api.audnex.us/books/B0FALLBK02?region=us') {
        return new Response('Not Found', { status: 404 });
      }

      if (
        url === 'https://m.media-amazon.com/images/I/champion.jpg' ||
        url === 'https://m.media-amazon.com/images/I/fallback500.jpg'
      ) {
        return new Response(mockCoverBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }

      return new Response('Not Found', { status: 404 });
    };

    ctx.deps.fetchFn = mockFetch;

    // Create and scan a local book
    const bookDir = join(ctx.audiobooksDir, 'Todd Herzman', 'Accidental Champion 01');
    mkdirSync(bookDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(bookDir, '01 Accidental Champion.m4b'), ctx.rootDir, {
      title: 'Accidental Champion Raw',
      artist: 'Unknown',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1500 }],
      includeCover: false,
    });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const booksList = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = booksList.items[0]!.id;

    // Non-admin blocked on both endpoints
    const forbiddenSearch = await ctx.app.request(
      '/api/books/audible/search?title=Accidental+Champion',
      { headers: listenerHeaders }
    );
    expect(forbiddenSearch.status).toBe(403);

    const forbiddenApply = await ctx.app.request(`/api/books/${bookId}/audible/apply`, {
      method: 'POST',
      headers: listenerHeaders,
      body: JSON.stringify({ title: 'Hack' }),
    });
    expect(forbiddenApply.status).toBe(403);

    // Search by title + author -> returns Audnexus-enriched first match AND Audible-fallback second match
    const searchRes = await ctx.app.request(
      '/api/books/audible/search?title=Accidental+Champion&author=Todd+Herzman&region=us',
      { headers: adminHeaders }
    );
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as { items: AudibleBookMatch[] };
    expect(searchJson.items).toHaveLength(2);

    const primary = searchJson.items[0]!;
    expect(primary.source).toBe('audnexus');
    expect(primary.asin).toBe('B0CHAMP001');
    expect(primary.subtitle).toBe('A LitRPG Adventure');
    expect(primary.authors).toEqual(['Todd Herzman']);
    expect(primary.narrators).toEqual(['John Pirhalla']);
    expect(primary.seriesList).toEqual([{ name: 'Accidental Champion', sequence: '1' }]);
    expect(primary.publishedDate).toBe('2024-05-14');
    expect(primary.publishedYear).toBe(2024);
    expect(primary.genres).toEqual(['Science Fiction & Fantasy']);
    expect(primary.tags).toEqual(['LitRPG', 'Progression']);
    expect(primary.language).toBe('English');
    expect(primary.explicit).toBe(true);
    expect(primary.abridged).toBe(false);
    expect(primary.description).toBe(
      '<p>He didn&apos;t plan on becoming a champion.</p><p>Then the System arrived.</p>'
    );
    expect(primary.durationSec).toBe(1246 * 60);

    const fallback = searchJson.items[1]!;
    expect(fallback.source).toBe('audible');
    expect(fallback.asin).toBe('B0FALLBK02');
    expect(fallback.seriesList).toEqual([{ name: 'Accidental Champion', sequence: '1-3' }]);
    expect(fallback.description).toBe('<p>Fallback <b>HTML</b> summary.</p>');
    expect(fallback.genres).toEqual(['Science Fiction & Fantasy']);
    expect(fallback.tags).toEqual(['LitRPG']);

    // Direct ASIN search
    const asinRes = await ctx.app.request('/api/books/audible/search?asin=B0CHAMP001&region=us', {
      headers: adminHeaders,
    });
    expect(asinRes.status).toBe(200);
    const asinJson = (await asinRes.json()) as { items: AudibleBookMatch[] };
    expect(asinJson.items).toHaveLength(1);
    expect(asinJson.items[0]?.asin).toBe('B0CHAMP001');

    // Apply selected Audible metadata + cover + sidecar + tone embed!
    const applyRes = await ctx.app.request(`/api/books/${bookId}/audible/apply`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: primary.title,
        subtitle: primary.subtitle,
        authors: primary.authors,
        narrators: primary.narrators,
        seriesList: primary.seriesList,
        publisher: primary.publisher,
        publishedDate: primary.publishedDate,
        publishedYear: primary.publishedYear,
        genres: primary.genres,
        tags: primary.tags,
        language: primary.language,
        asin: primary.asin,
        isbn: primary.isbn,
        explicit: primary.explicit,
        abridged: primary.abridged,
        description: primary.description,
        coverUrl: primary.coverUrl,
        writeSidecar: true,
        embedAudio: true,
      }),
    });
    expect(applyRes.status).toBe(200);
    const applied = (await applyRes.json()) as {
      book: { title: string; hasCover: boolean; asin: string | null };
      sidecarWritten: boolean;
      coverUpdated: boolean;
      coverError: string | null;
      embedJob: { status: string } | null;
    };
    expect(applied.book.title).toBe('Accidental Champion');
    expect(applied.book.hasCover).toBe(true);
    expect(applied.book.asin).toBe('B0CHAMP001');
    expect(applied.sidecarWritten).toBe(true);
    expect(applied.coverUpdated).toBe(true);
    expect(applied.coverError).toBeNull();
    expect(applied.embedJob).not.toBeNull();

    // Wait for background tone embed to complete and verify all 3 metadata sources match!
    const finishedEmbed = await ctx.deps.embedder.waitForJob(bookId);
    expect(finishedEmbed?.status).toBe('completed');
    expect(existsSync(join(bookDir, 'metadata.json'))).toBe(true);
    expect(existsSync(join(bookDir, 'cover.jpg'))).toBe(true);

    const sources = (await (
      await ctx.app.request(`/api/books/${bookId}/metadata-sources`, { headers: adminHeaders })
    ).json()) as {
      database: { title: string; asin: string; hasCover: boolean };
      sidecar: { exists: boolean; metadata: { title: string; asin: string } };
      file: { metadata: { title: string; asin: string; hasCover: boolean } };
    };
    expect(sources.database.title).toBe('Accidental Champion');
    expect(sources.sidecar.exists).toBe(true);
    expect(sources.sidecar.metadata.asin).toBe('B0CHAMP001');
    expect(sources.file.metadata.title).toBe('Accidental Champion');
    expect(sources.file.metadata.asin).toBe('B0CHAMP001');
    expect(sources.file.metadata.hasCover).toBe(true);

    // Cached cover mtime is synced >= sidecar cover mtime, so an immediate scan stays clean
    const cachedCoverStat = statSync(join(ctx.config.coversDir, `${bookId}.jpg`));
    const sidecarCoverStat = statSync(join(bookDir, 'cover.jpg'));
    expect(cachedCoverStat.mtimeMs).toBeGreaterThanOrEqual(sidecarCoverStat.mtimeMs);

    const postApplyScan = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders })
    ).json()) as { booksUpdated: number };
    expect(postApplyScan.booksUpdated).toBe(0);
  });

  it('normalizes zero-padded queries, falls back to keywords with empty author, and powers book-aware search with filename cues & unified scoring', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const listenerHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(
      ctx.audiobooksDir,
      '_litrpg',
      'Broken Universe',
      'Broken Universe 01 Homecoming'
    );
    mkdirSync(bookDir, { recursive: true });
    await createM4bWithChaptersAndCover(
      join(bookDir, 'Homecoming (Broken Universe #1) - D.K. Landtroop.m4b'),
      ctx.rootDir,
      {
        title: 'Broken Universe 01',
        artist: '',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1500 }],
        includeCover: false,
      }
    );
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const booksList = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = booksList.items[0]!.id;

    // Clear author so local DB state matches screenshot ("Broken Universe 01", empty author)
    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Broken Universe 01',
        authors: [],
        seriesList: [],
        writeSidecar: false,
      }),
    });

    const requestedUrls: string[] = [];
    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);

      if (url.startsWith('https://api.audible.com/1.0/catalog/products?')) {
        const parsedUrl = new URL(url);
        const titleParam = parsedUrl.searchParams.get('title') ?? '';
        const authorParam = parsedUrl.searchParams.get('author') ?? '';
        const keywordsParam = parsedUrl.searchParams.get('keywords') ?? '';

        // Simulate Audible rejecting literal "01" and strict title-only for "Broken Universe 1",
        // while matching on keywords="Broken Universe 1" OR title="Homecoming"
        const matchesHomecoming =
          (titleParam.toLowerCase() === 'homecoming' &&
            (!authorParam || authorParam.toLowerCase().includes('landtroop'))) ||
          keywordsParam.toLowerCase() === 'broken universe 1' ||
          keywordsParam.toLowerCase() === 'homecoming';

        if (matchesHomecoming) {
          return new Response(
            JSON.stringify({
              products: [
                {
                  asin: 'B0FPMQ4TD8',
                  title: 'Homecoming',
                  subtitle: 'Broken Universe, Book 1',
                  authors: [{ name: 'D.K. Landtroop' }],
                  narrators: [{ name: 'Rylee Kuberra' }, { name: 'Boise Blue' }],
                  series: [{ title: 'Broken Universe', sequence: '1' }],
                  publisher_name: 'Royal Guard Publishing LLC',
                  release_date: '2025-07-01',
                  runtime_length_min: 650,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ products: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === 'https://api.audnex.us/books/B0FPMQ4TD8?region=us') {
        return new Response(
          JSON.stringify({
            asin: 'B0FPMQ4TD8',
            title: 'Homecoming',
            subtitle: 'Broken Universe, Book 1',
            authors: [{ name: 'D.K. Landtroop' }],
            narrators: [{ name: 'Rylee Kuberra' }, { name: 'Boise Blue' }],
            seriesPrimary: { name: 'Broken Universe', position: '1' },
            publisherName: 'Royal Guard Publishing LLC',
            releaseDate: '2025-07-01T00:00:00.000Z',
            runtimeLengthMin: 650,
            summary: '<p>Kyle Sangster returns home.</p>',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Not Found', { status: 404 });
    };

    // 1. Direct generic search for "Broken Universe 01" (empty author) normalizes -> "Broken Universe 1"
    //    and falls back to keywords="Broken Universe 1" to find "Homecoming"
    const fallbackRes = await ctx.app.request(
      '/api/books/audible/search?title=Broken+Universe+01&region=us',
      { headers: adminHeaders }
    );
    expect(fallbackRes.status).toBe(200);
    const fallbackJson = (await fallbackRes.json()) as {
      items: AudibleBookMatch[];
      searchInfo: {
        appliedTitle: string;
        mode: string;
        fallbackUsed: boolean;
        note: string | null;
      };
    };
    expect(fallbackJson.items).toHaveLength(1);
    expect(fallbackJson.items[0]?.asin).toBe('B0FPMQ4TD8');
    expect(fallbackJson.searchInfo.appliedTitle).toBe('Broken Universe 1');
    expect(fallbackJson.searchInfo.mode).toBe('keywords');
    expect(fallbackJson.searchInfo.fallbackUsed).toBe(true);
    expect(fallbackJson.searchInfo.note).toContain('Broken Universe 1');

    // 2. Wrong author automatically drops author and recovers via keywords="Homecoming"
    const dropAuthorRes = await ctx.app.request(
      '/api/books/audible/search?title=Homecoming&author=Completely+Wrong&region=us',
      { headers: adminHeaders }
    );
    expect(dropAuthorRes.status).toBe(200);
    const dropAuthorJson = (await dropAuthorRes.json()) as {
      items: AudibleBookMatch[];
      searchInfo: { appliedAuthor: string; fallbackUsed: boolean; note: string | null };
    };
    expect(dropAuthorJson.items[0]?.asin).toBe('B0FPMQ4TD8');
    expect(dropAuthorJson.searchInfo.appliedAuthor).toBe('');
    expect(dropAuthorJson.searchInfo.fallbackUsed).toBe(true);

    // 3. Book-aware endpoint enforces admin-only access
    const forbiddenBookSearch = await ctx.app.request(`/api/books/${bookId}/audible/search`, {
      headers: listenerHeaders,
    });
    expect(forbiddenBookSearch.status).toBe(403);

    // 4. Book-aware AUTO search tries exact DB metadata first ("Broken Universe 01" -> normalized
    //    to "Broken Universe 1"), scores >= 95% with filename cues, and returns suggestion chips
    const autoRes = await ctx.app.request(
      `/api/books/${bookId}/audible/search?mode=auto&region=us`,
      {
        headers: adminHeaders,
      }
    );
    expect(autoRes.status).toBe(200);
    const autoJson = (await autoRes.json()) as {
      items: AudibleBookMatch[];
      confidences: Record<string, { score: number; breakdown: string; sequenceStatus: string }>;
      suggestedQueries: Array<{ title: string; author?: string; source: string }>;
      searchInfo: { appliedTitle: string; appliedAuthor: string; note: string | null };
    };
    expect(autoJson.items[0]?.asin).toBe('B0FPMQ4TD8');
    expect(autoJson.confidences['B0FPMQ4TD8']?.score).toBeGreaterThanOrEqual(95);
    expect(autoJson.confidences['B0FPMQ4TD8']?.sequenceStatus).toBe('match');
    expect(autoJson.searchInfo.appliedTitle).toBe('Broken Universe 1');
    expect(autoJson.searchInfo.appliedAuthor).toBe('');
    expect(
      autoJson.suggestedQueries.some(
        (q) => q.title === 'Homecoming' && q.author === 'D.K. Landtroop'
      )
    ).toBe(true);
    expect(autoJson.suggestedQueries.some((q) => q.title === 'Broken Universe 1')).toBe(true);

    // 5. Book-aware MANUAL search with "Broken Universe 01" still normalizes, falls back, and scores cleanly
    const manualRes = await ctx.app.request(
      `/api/books/${bookId}/audible/search?mode=manual&title=Broken+Universe+01&region=us`,
      { headers: adminHeaders }
    );
    expect(manualRes.status).toBe(200);
    const manualJson = (await manualRes.json()) as {
      items: AudibleBookMatch[];
      confidences: Record<string, { score: number }>;
      searchInfo: { appliedTitle: string; mode: string; fallbackUsed: boolean };
    };
    expect(manualJson.items[0]?.asin).toBe('B0FPMQ4TD8');
    expect(manualJson.confidences['B0FPMQ4TD8']?.score).toBeGreaterThanOrEqual(95);
    expect(manualJson.searchInfo.appliedTitle).toBe('Broken Universe 1');
    expect(manualJson.searchInfo.mode).toBe('keywords');
    expect(manualJson.searchInfo.fallbackUsed).toBe(true);
    expect(requestedUrls.length).toBeGreaterThan(0);
  });

  it('persists a new content-hashed coverUrl after Audible cover update and serves safe Cache-Control headers', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'R. A. Salvatore', 'Timeless');
    mkdirSync(bookDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(bookDir, 'Timeless.m4b'), ctx.rootDir, {
      title: 'Timeless',
      artist: 'R. A. Salvatore',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1000 }],
      includeCover: false,
    });
    await createCoverImage(join(bookDir, 'cover.jpg'), 'red');

    // Prepare a distinct Audible cover fixture
    const audibleCoverPath = join(ctx.rootDir, 'audible-timeless.jpg');
    await createCoverImage(audibleCoverPath, 'blue');
    const audibleCoverBytes = new Uint8Array(await Bun.file(audibleCoverPath).arrayBuffer());

    ctx.deps.fetchFn = (async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('m.media-amazon.com/images/I/timeless.jpg')) {
        return new Response(audibleCoverBytes, {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      return new Response('not found', { status: 404 });
    }) as FetchLike;

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    const listBody = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; coverUrl: string | null }> };
    const bookId = listBody.items[0]!.id;
    const initialCoverUrl = listBody.items[0]!.coverUrl!;
    expect(initialCoverUrl).toMatch(new RegExp(`^/api/books/${bookId}/cover\\?v=[0-9a-f]{16}$`));

    // Initial versioned request gets immutable cache; unversioned request gets no-cache + ETag
    const initialVersionedRes = await ctx.app.request(initialCoverUrl, { headers: adminHeaders });
    expect(initialVersionedRes.status).toBe(200);
    expect(initialVersionedRes.headers.get('cache-control')).toBe(
      'private, max-age=31536000, immutable'
    );
    const oldCoverBytes = new Uint8Array(await initialVersionedRes.arrayBuffer());

    const initialBareRes = await ctx.app.request(`/api/books/${bookId}/cover`, {
      headers: adminHeaders,
    });
    expect(initialBareRes.status).toBe(200);
    expect(initialBareRes.headers.get('cache-control')).toBe('private, no-cache');
    const oldBareEtag = initialBareRes.headers.get('etag')!;
    expect(oldBareEtag).toBeTruthy();

    // Apply Audible match with updated cover art
    const applyRes = await ctx.app.request(`/api/books/${bookId}/audible/apply`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Timeless',
        coverUrl: 'https://m.media-amazon.com/images/I/timeless.jpg',
        writeSidecar: true,
        embedAudio: false,
      }),
    });
    expect(applyRes.status).toBe(200);
    const applied = (await applyRes.json()) as {
      book: { coverUrl: string | null };
      coverUpdated: boolean;
      coverError: string | null;
    };
    expect(applied.coverUpdated).toBe(true);
    expect(applied.coverError).toBeNull();
    expect(applied.book.coverUrl).toMatch(
      new RegExp(`^/api/books/${bookId}/cover\\?v=[0-9a-f]{16}$`)
    );
    expect(applied.book.coverUrl).not.toBe(initialCoverUrl);

    // Simulating a full page refresh: GET /api/books/:id returns the new versioned coverUrl
    const refreshedBook = (await (
      await ctx.app.request(`/api/books/${bookId}`, { headers: adminHeaders })
    ).json()) as { coverUrl: string | null };
    expect(refreshedBook.coverUrl).toBe(applied.book.coverUrl);

    // Fetching the refreshed coverUrl serves the updated bytes with immutable caching
    const updatedVersionedRes = await ctx.app.request(refreshedBook.coverUrl!, {
      headers: adminHeaders,
    });
    expect(updatedVersionedRes.status).toBe(200);
    expect(updatedVersionedRes.headers.get('cache-control')).toBe(
      'private, max-age=31536000, immutable'
    );
    const newCoverBytes = new Uint8Array(await updatedVersionedRes.arrayBuffer());
    expect(Buffer.compare(Buffer.from(oldCoverBytes), Buffer.from(newCoverBytes))).not.toBe(0);

    // Stale version URL and bare unversioned URL both drop to private, no-cache with new ETag
    const staleVersionRes = await ctx.app.request(initialCoverUrl, { headers: adminHeaders });
    expect(staleVersionRes.status).toBe(200);
    expect(staleVersionRes.headers.get('cache-control')).toBe('private, no-cache');

    const bareAfterUpdateRes = await ctx.app.request(`/api/books/${bookId}/cover`, {
      headers: { ...adminHeaders, 'If-None-Match': oldBareEtag },
    });
    expect(bareAfterUpdateRes.status).toBe(200);
    expect(bareAfterUpdateRes.headers.get('cache-control')).toBe('private, no-cache');
    expect(bareAfterUpdateRes.headers.get('etag')).not.toBe(oldBareEtag);

    // Legacy pre-migration row (coverHash = null) emits deterministic `u-...` fallback token
    ctx.deps.db.update(books).set({ coverHash: null }).where(eq(books.id, bookId)).run();
    const legacyBook = (await (
      await ctx.app.request(`/api/books/${bookId}`, { headers: adminHeaders })
    ).json()) as { coverUrl: string | null };
    expect(legacyBook.coverUrl).toMatch(new RegExp(`^/api/books/${bookId}/cover\\?v=u-[0-9a-z]+$`));
    const legacyCoverRes = await ctx.app.request(legacyBook.coverUrl!, { headers: adminHeaders });
    expect(legacyCoverRes.status).toBe(200);
    expect(legacyCoverRes.headers.get('cache-control')).toBe('private, max-age=3600');
  });

  it('auto-matches multi-track /{series name}/{book folder}/{bookfile} books using series folder + book number without track-number confusion', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Book 1: Exact screenshot layout (_fantasy/Discworld/DW09 - Eric/Eric 01..03 - Terry Pratchett.mp3)
    const ericDir = join(ctx.audiobooksDir, '_fantasy', 'Discworld', 'DW09 - Eric');
    mkdirSync(ericDir, { recursive: true });
    for (let i = 1; i <= 3; i++) {
      await createMp3Fixture(join(ericDir, `Eric 0${i} - Terry Pratchett.mp3`), {
        durationSec: 1.0,
        frequency: 440 + i * 20,
        title: `Eric 0${i}`,
        album: 'DW09 - Eric',
        artist: 'Terry Pratchett',
      });
    }

    // Book 2: Titleless code folder (_fantasy/Discworld/DW09/01.mp3) with NO distinct title in folder/files
    const titlelessDir = join(ctx.audiobooksDir, '_fantasy', 'Discworld', 'DW10');
    mkdirSync(titlelessDir, { recursive: true });
    await createMp3Fixture(join(titlelessDir, '01.mp3'), {
      durationSec: 1.0,
      frequency: 500,
      title: 'DW10',
      artist: 'Terry Pratchett',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const booksList = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const ericBook = booksList.items.find((b) => b.title === 'DW09 - Eric')!;
    const titlelessBook = booksList.items.find((b) => b.title === 'DW10')!;
    expect(ericBook).toBeDefined();
    expect(titlelessBook).toBeDefined();

    // Ensure DB state mirrors screenshot for Eric (title: "DW09 - Eric", series: "Discworld" without sequence)
    await ctx.app.request(`/api/books/${ericBook.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'DW09 - Eric',
        authors: ['Terry Pratchett'],
        seriesList: [{ name: 'Discworld', sequence: null }],
        writeSidecar: false,
      }),
    });

    const requestedQueries: string[] = [];
    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.startsWith('https://api.audible.com/1.0/catalog/products?')) {
        const parsed = new URL(url);
        const titleParam = parsed.searchParams.get('title') ?? '';
        const authorParam = parsed.searchParams.get('author') ?? '';
        const keywordsParam = parsed.searchParams.get('keywords') ?? '';
        requestedQueries.push(
          keywordsParam ? `kw:${keywordsParam}` : `strict:${titleParam}|${authorParam}`
        );

        // Simulate Audible failing on "DW09 - Eric", returning garbage for bare "DW09",
        // and succeeding for "Eric" + "Terry Pratchett" or keywords "Discworld Book 9/10"
        if (
          (titleParam.toLowerCase() === 'eric' &&
            authorParam.toLowerCase().includes('pratchett')) ||
          keywordsParam.toLowerCase().includes('discworld book 9')
        ) {
          return new Response(
            JSON.stringify({
              products: [
                {
                  asin: 'B0DISCW009',
                  title: 'Eric',
                  subtitle: 'Discworld, Book 9',
                  authors: [{ name: 'Terry Pratchett' }],
                  narrators: [{ name: 'Nigel Planer' }],
                  series: [{ title: 'Discworld', sequence: '9' }],
                  runtime_length_min: 208,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (keywordsParam.toLowerCase().includes('discworld book 10')) {
          return new Response(
            JSON.stringify({
              products: [
                {
                  asin: 'B0DISCW010',
                  title: 'Moving Pictures',
                  subtitle: 'Discworld, Book 10',
                  authors: [{ name: 'Terry Pratchett' }],
                  narrators: [{ name: 'Nigel Planer' }],
                  series: [{ title: 'Discworld', sequence: '10' }],
                  runtime_length_min: 600,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response(JSON.stringify({ products: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === 'https://api.audnex.us/books/B0DISCW009?region=us') {
        return new Response(
          JSON.stringify({
            asin: 'B0DISCW009',
            title: 'Eric',
            subtitle: 'Discworld, Book 9',
            authors: [{ name: 'Terry Pratchett' }],
            narrators: [{ name: 'Nigel Planer' }],
            seriesPrimary: { name: 'Discworld', position: '9' },
            runtimeLengthMin: 208,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url === 'https://api.audnex.us/books/B0DISCW010?region=us') {
        return new Response(
          JSON.stringify({
            asin: 'B0DISCW010',
            title: 'Moving Pictures',
            subtitle: 'Discworld, Book 10',
            authors: [{ name: 'Terry Pratchett' }],
            narrators: [{ name: 'Nigel Planer' }],
            seriesPrimary: { name: 'Discworld', position: '10' },
            runtimeLengthMin: 600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Not Found', { status: 404 });
    };

    // 1. Auto-search on DW09 - Eric loads all 3 tracks, finds "Eric" (Discworld #9) at >= 95%,
    //    never searches bare "DW09", and offers clean Filename + Series suggestion chips
    const ericRes = await ctx.app.request(
      `/api/books/${ericBook.id}/audible/search?mode=auto&region=us`,
      { headers: adminHeaders }
    );
    expect(ericRes.status).toBe(200);
    const ericJson = (await ericRes.json()) as {
      items: AudibleBookMatch[];
      confidences: Record<string, { score: number; sequenceStatus: string }>;
      suggestedQueries: Array<{ title: string; author?: string; source: string }>;
      searchInfo: { appliedTitle: string; appliedAuthor: string; note: string | null };
    };
    expect(ericJson.items[0]?.asin).toBe('B0DISCW009');
    expect(ericJson.confidences['B0DISCW009']?.score).toBeGreaterThanOrEqual(95);
    expect(ericJson.confidences['B0DISCW009']?.sequenceStatus).toBe('match');
    expect(
      ericJson.suggestedQueries.some((q) => q.title === 'Eric' && q.author === 'Terry Pratchett')
    ).toBe(true);
    expect(
      ericJson.suggestedQueries.some((q) => q.source === 'series' && q.title === 'Discworld Book 9')
    ).toBe(true);
    expect(ericJson.suggestedQueries.some((q) => q.title === 'Eric 1')).toBe(false);
    expect(requestedQueries.some((q) => q.toLowerCase() === 'kw:dw09')).toBe(false);

    // 2. Auto-search on titleless "Discworld/DW10" goes straight to keywords="Discworld Book 10 Terry Pratchett"
    requestedQueries.length = 0;
    const titlelessRes = await ctx.app.request(
      `/api/books/${titlelessBook.id}/audible/search?mode=auto&region=us`,
      { headers: adminHeaders }
    );
    expect(titlelessRes.status).toBe(200);
    const titlelessJson = (await titlelessRes.json()) as {
      items: AudibleBookMatch[];
      confidences: Record<string, { score: number; sequenceStatus: string }>;
      searchInfo: { mode: string; note: string | null };
    };
    expect(titlelessJson.items[0]?.asin).toBe('B0DISCW010');
    expect(titlelessJson.confidences['B0DISCW010']?.score).toBeGreaterThanOrEqual(90);
    expect(titlelessJson.confidences['B0DISCW010']?.sequenceStatus).toBe('match');
    expect(titlelessJson.searchInfo.mode).toBe('keywords');
    expect(titlelessJson.searchInfo.note).toContain('series folder & book #');
    expect(requestedQueries[0]?.toLowerCase()).toBe('kw:discworld book 10 terry pratchett');
  });

  it('marks manual Audible apply as matched, skips it in Quick Match by default, and supports DELETE /api/books/:id/match', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const listenerHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
    };

    const bookDir = join(ctx.audiobooksDir, 'Brandon Sanderson', 'Mistborn');
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Mistborn',
      artist: 'Brandon Sanderson',
    });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; isMatched: boolean }> };
    const bookId = listJson.items[0]!.id;
    expect(listJson.items[0]!.isMatched).toBe(false);

    // 1. Apply manual Audible match -> marks matchedSource='audible', matchedMethod='manual', writes sidecar
    const applyRes = await ctx.app.request(`/api/books/${bookId}/audible/apply`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Mistborn: The Final Empire',
        authors: ['Brandon Sanderson'],
        asin: 'B002V0QCYU',
        writeSidecar: true,
        embedAudio: false,
      }),
    });
    expect(applyRes.status).toBe(200);
    const applyJson = (await applyRes.json()) as {
      book: {
        isMatched: boolean;
        matchedSource: string | null;
        matchedMethod: string | null;
        matchedAt: string | null;
      };
      sidecarWritten: boolean;
    };
    expect(applyJson.sidecarWritten).toBe(true);
    expect(applyJson.book.isMatched).toBe(true);
    expect(applyJson.book.matchedSource).toBe('audible');
    expect(applyJson.book.matchedMethod).toBe('manual');
    expect(applyJson.book.matchedAt).not.toBeNull();

    const sidecarPath = join(bookDir, 'metadata.json');
    const sidecarBeforeClear = JSON.parse(readFileSync(sidecarPath, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(sidecarBeforeClear['matchedSource']).toBe('audible');
    expect(sidecarBeforeClear['matchedMethod']).toBe('manual');
    expect(sidecarBeforeClear['matchedAt']).toBe(applyJson.book.matchedAt);

    // 2. Quick Match skips the manually matched book by default without hitting Audible
    let fetchCalls = 0;
    ctx.deps.fetchFn = async (input) => {
      fetchCalls++;
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B002V0QCYU',
                title: 'Mistborn: The Final Empire',
                authors: [{ name: 'Brandon Sanderson' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const qmSkipRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bookIds: [bookId], writeSidecar: false }),
    });
    expect(qmSkipRes.status).toBe(202);
    const qmSkip = await ctx.deps.batchJobs.waitForJob(
      ((await qmSkipRes.json()) as BatchJobState).jobId
    );
    expect(qmSkip?.skippedCount).toBe(1);
    expect(qmSkip?.succeededCount).toBe(0);
    expect(qmSkip?.results[0]?.message).toContain('Already matched (Audible · Manual Match)');
    expect(fetchCalls).toBe(0);

    // 3. Non-admin cannot clear match status
    const forbiddenClear = await ctx.app.request(`/api/books/${bookId}/match`, {
      method: 'DELETE',
      headers: listenerHeaders,
    });
    expect(forbiddenClear.status).toBe(403);

    // 4. Admin clears match status -> DB & sidecar match keys cleared
    const clearRes = await ctx.app.request(`/api/books/${bookId}/match`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(clearRes.status).toBe(200);
    const clearJson = (await clearRes.json()) as {
      book: {
        isMatched: boolean;
        matchedSource: string | null;
        matchedMethod: string | null;
        matchedAt: string | null;
      };
      sidecarWritten: boolean;
    };
    expect(clearJson.sidecarWritten).toBe(true);
    expect(clearJson.book.isMatched).toBe(false);
    expect(clearJson.book.matchedSource).toBeNull();
    expect(clearJson.book.matchedMethod).toBeNull();
    expect(clearJson.book.matchedAt).toBeNull();

    const sidecarAfterClear = JSON.parse(readFileSync(sidecarPath, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(sidecarAfterClear['matchedSource']).toBeUndefined();
    expect(sidecarAfterClear['matchedMethod']).toBeUndefined();
    expect(sidecarAfterClear['matchedAt']).toBeUndefined();

    // 5. Re-scan keeps the book unmatched and reports 0 updates
    const scanAfterClear = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders })
    ).json()) as { booksUpdated: number };
    expect(scanAfterClear.booksUpdated).toBe(0);

    // 6. Quick Match now matches the book again
    const qmAfterClearRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bookIds: [bookId], writeSidecar: false }),
    });
    expect(qmAfterClearRes.status).toBe(202);
    const qmAfterClear = await ctx.deps.batchJobs.waitForJob(
      ((await qmAfterClearRes.json()) as BatchJobState).jobId
    );
    expect(qmAfterClear?.succeededCount).toBe(1);
    expect(qmAfterClear?.skippedCount).toBe(0);
    expect(fetchCalls).toBeGreaterThan(0);
  });

  it('prefers live Audible cover art over stale Audnexus cache during enrichment and direct ASIN lookup', async () => {
    const mockFetch: FetchLike = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://api.audnex.us/books/B0H1SWYXCJ?region=us') {
        return new Response(
          JSON.stringify({
            asin: 'B0H1SWYXCJ',
            title: 'The Commander',
            subtitle: 'The Last Horizon, Book 5',
            authors: [{ name: 'Will Wight' }],
            narrators: [{ name: 'Travis Baldree' }],
            image: 'https://m.media-amazon.com/images/I/coming-soon-placeholder.jpg',
            runtimeLengthMin: 685,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.audible.com/1.0/catalog/products/B0H1SWYXCJ')) {
        return new Response(
          JSON.stringify({
            product: {
              asin: 'B0H1SWYXCJ',
              title: 'The Commander',
              authors: [{ name: 'Will Wight' }],
              product_images: {
                '2400': 'https://m.media-amazon.com/images/I/live-final-cover.jpg',
              },
              runtime_length_min: 685,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    // 1. enrichAudibleCandidate prefers candidate.coverUrl over audnexus.coverUrl
    const baseCandidate: AudibleBookMatch = {
      asin: 'B0H1SWYXCJ',
      region: 'us',
      title: 'The Commander',
      subtitle: null,
      authors: ['Will Wight'],
      narrators: [],
      seriesList: [],
      publisher: null,
      publishedYear: null,
      publishedDate: null,
      genres: [],
      tags: [],
      language: null,
      isbn: null,
      explicit: false,
      abridged: false,
      description: null,
      coverUrl: 'https://m.media-amazon.com/images/I/live-final-cover.jpg',
      durationSec: 41100,
      source: 'audible',
    };

    const enriched = await enrichAudibleCandidate(baseCandidate, 'us', mockFetch);
    expect(enriched.source).toBe('audnexus');
    expect(enriched.subtitle).toBe('The Last Horizon, Book 5');
    expect(enriched.coverUrl).toBe('https://m.media-amazon.com/images/I/live-final-cover.jpg');

    // Falls back to audnexus.coverUrl when Audible candidate has no coverUrl
    const enrichedFallback = await enrichAudibleCandidate(
      { ...baseCandidate, coverUrl: null },
      'us',
      mockFetch
    );
    expect(enrichedFallback.coverUrl).toBe(
      'https://m.media-amazon.com/images/I/coming-soon-placeholder.jpg'
    );

    // 2. Direct ASIN lookup in searchAudibleCatalog merges Audnexus metadata with live Audible cover
    const directResult = await searchAudibleCatalog(
      { asin: 'B0H1SWYXCJ', region: 'us' },
      mockFetch
    );
    expect(directResult.items).toHaveLength(1);
    expect(directResult.items[0]?.subtitle).toBe('The Last Horizon, Book 5');
    expect(directResult.items[0]?.coverUrl).toBe(
      'https://m.media-amazon.com/images/I/live-final-cover.jpg'
    );
  });

  it('stops fallback cascade on 429 and preserves ratingCount on direct ASIN lookup', async () => {
    let callCount = 0;
    const rateLimitedFetch = async () => {
      callCount++;
      return new Response('rate limited', { status: 429, headers: { 'Retry-After': '10' } });
    };
    const res = await searchAudibleCatalog(
      { title: 'Dune', author: 'Frank Herbert', region: 'us' },
      rateLimitedFetch
    );
    expect(res.items).toEqual([]);
    expect(callCount).toBe(1);

    const directFetch = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('api.audnex.us/books/')) {
        return Response.json({
          asin: 'B0DIRECT01',
          title: 'Dune',
          authors: [{ name: 'Frank Herbert' }],
          narrators: [],
          description: '',
          runtimeLengthMin: 1200,
        });
      }
      return Response.json({
        product: {
          asin: 'B0DIRECT01',
          title: 'Dune',
          authors: [{ name: 'Frank Herbert' }],
          narrators: [{ name: 'Scott Brick' }],
          publisher_summary: '<p>Arrakis awaits.</p>',
          rating: { overall_distribution: { display_average_rating: 4.8, num_ratings: 9999 } },
          product_images: { '1024': 'https://m.media-amazon.com/images/I/dune.jpg' },
        },
      });
    };
    const direct = await searchAudibleCatalog({ asin: 'B0DIRECT01', region: 'us' }, directFetch);
    expect(direct.items[0]?.rating).toBe(4.8);
    expect(direct.items[0]?.ratingCount).toBe(9999);
    expect(direct.items[0]?.narrators).toEqual(['Scott Brick']);
    expect(direct.items[0]?.description).toBe('<p>Arrakis awaits.</p>');
  });
});

describe('fetchJsonWithTimeout Error & Boundary Handling', () => {
  it('returns null on malformed JSON by default and throws AudibleUpstreamError when throwOnError is true', async () => {
    const malformedFetch: FetchLike = async () =>
      new Response('{not-valid-json', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const softResult = await fetchJsonWithTimeout<{ ok: boolean }>(
      'https://api.audible.com/1.0/catalog/products',
      2000,
      malformedFetch
    );
    expect(softResult).toBeNull();

    let caught: unknown = null;
    try {
      await fetchJsonWithTimeout<{ ok: boolean }>(
        'https://api.audible.com/1.0/catalog/products',
        2000,
        malformedFetch,
        undefined,
        { throwOnError: true }
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AudibleUpstreamError);
    expect((caught as AudibleUpstreamError).isTransient).toBe(true);
    expect((caught as AudibleUpstreamError).status).toBeNull();
    expect((caught as AudibleUpstreamError).message).toContain('Audible request failed:');
  });

  it('enforces maxBytes cap (BodyTooLargeError) for both streaming and non-streaming responses', async () => {
    const oversizedPayload = JSON.stringify({ data: 'a'.repeat(256) });

    // 1. Streaming Response (res.body present -> readStreamWithLimit throws BodyTooLargeError)
    const streamingFetch: FetchLike = async () =>
      new Response(oversizedPayload, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const softStream = await fetchJsonWithTimeout(
      'https://api.audible.com/1.0/catalog/products',
      2000,
      streamingFetch,
      undefined,
      { maxBytes: 32 }
    );
    expect(softStream).toBeNull();

    let streamErr: unknown = null;
    try {
      await fetchJsonWithTimeout(
        'https://api.audible.com/1.0/catalog/products',
        2000,
        streamingFetch,
        undefined,
        { throwOnError: true, maxBytes: 32 }
      );
    } catch (err) {
      streamErr = err;
    }
    expect(streamErr).toBeInstanceOf(AudibleUpstreamError);
    expect((streamErr as AudibleUpstreamError).isTransient).toBe(false);
    expect((streamErr as AudibleUpstreamError).message).toBe(
      'Audible response exceeded maximum allowed size'
    );

    // 2. Non-streaming Response fallback (res.body === null -> res.text().length check)
    const nonStreamingFetch: FetchLike = async () =>
      ({
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'application/json' }),
        body: null,
        text: async () => oversizedPayload,
      }) as unknown as Response;

    let textErr: unknown = null;
    try {
      await fetchJsonWithTimeout(
        'https://api.audible.com/1.0/catalog/products',
        2000,
        nonStreamingFetch,
        undefined,
        { throwOnError: true, maxBytes: 32 }
      );
    } catch (err) {
      textErr = err;
    }
    expect(textErr).toBeInstanceOf(AudibleUpstreamError);
    expect((textErr as AudibleUpstreamError).isTransient).toBe(false);
    expect((textErr as AudibleUpstreamError).message).toBe(
      'Audible response exceeded maximum allowed size'
    );
  });

  it('handles request timeouts cleanly in both soft and throwOnError modes', async () => {
    const hangingFetch: FetchLike = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const onAbort = () => {
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        };
        if (init?.signal?.aborted) {
          onAbort();
          return;
        }
        init?.signal?.addEventListener('abort', onAbort, { once: true });
      });

    const softTimeout = await fetchJsonWithTimeout(
      'https://api.audible.com/1.0/catalog/products',
      25,
      hangingFetch
    );
    expect(softTimeout).toBeNull();

    let caught: unknown = null;
    try {
      await fetchJsonWithTimeout(
        'https://api.audible.com/1.0/catalog/products',
        25,
        hangingFetch,
        undefined,
        { throwOnError: true }
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AudibleUpstreamError);
    expect((caught as AudibleUpstreamError).isTransient).toBe(true);
    expect((caught as AudibleUpstreamError).message).toBe('Audible request timed out after 25ms');
  });

  it('returns null on HTTP 404, wraps 429/5xx in AudibleUpstreamError, and honors external AbortSignal', async () => {
    const res404 = await fetchJsonWithTimeout(
      'https://api.audible.com/1.0/catalog/products/B0MISSING0',
      2000,
      async () => new Response('Not Found', { status: 404 }),
      undefined,
      { throwOnError: true }
    );
    expect(res404).toBeNull();

    let err429: unknown = null;
    try {
      await fetchJsonWithTimeout(
        'https://api.audible.com/1.0/catalog/products',
        2000,
        async () =>
          new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '5' } }),
        undefined,
        { throwOnError: true }
      );
    } catch (err) {
      err429 = err;
    }
    expect(err429).toBeInstanceOf(AudibleUpstreamError);
    expect((err429 as AudibleUpstreamError).status).toBe(429);
    expect((err429 as AudibleUpstreamError).isRateLimited).toBe(true);
    expect((err429 as AudibleUpstreamError).isTransient).toBe(true);
    expect((err429 as AudibleUpstreamError).retryAfterMs).toBe(5000);

    let err502: unknown = null;
    try {
      await fetchJsonWithTimeout(
        'https://api.audible.com/1.0/catalog/products',
        2000,
        async () => new Response('Bad Gateway', { status: 502 }),
        undefined,
        { throwOnError: true }
      );
    } catch (err) {
      err502 = err;
    }
    expect(err502).toBeInstanceOf(AudibleUpstreamError);
    expect((err502 as AudibleUpstreamError).status).toBe(502);
    expect((err502 as AudibleUpstreamError).isRateLimited).toBe(false);
    expect((err502 as AudibleUpstreamError).isTransient).toBe(true);

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      fetchJsonWithTimeout(
        'https://api.audible.com/1.0/catalog/products',
        2000,
        async () => Response.json({ ok: true }),
        aborted.signal
      )
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('fetchAudibleBookReviews Pagination, Filtering, Sanitization & Resilience', () => {
  it('supports star filter multi-page loop until exhaustion and respects the 5-extra-page cap', async () => {
    const requestedPages: number[] = [];
    const makeBatch = (pageIdx: number, count: number, fiveStarCount: number) =>
      Array.from({ length: count }, (_, idx) => ({
        id: `p${pageIdx}-r${idx}`,
        title: `Review ${pageIdx}-${idx}`,
        body: `Body ${pageIdx}-${idx}`,
        author_name: `Listener ${idx}`,
        ratings: { overall_rating: idx < fiveStarCount ? 5 : 3 },
      }));

    // Case 1: Exhausts after 3 pages (15, 15, 4) -> collects 3 + 4 + 2 = 9 five-star reviews
    const exhaustFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('/reviews?')) {
        const pageParam = Number(new URL(url).searchParams.get('page') ?? '0');
        requestedPages.push(pageParam);
        if (pageParam === 0) return Response.json({ customer_reviews: makeBatch(0, 15, 3) });
        if (pageParam === 1) return Response.json({ customer_reviews: makeBatch(1, 15, 4) });
        return Response.json({ customer_reviews: makeBatch(2, 4, 2) });
      }
      return Response.json({
        product: {
          asin: 'B0REVSTAR1',
          rating: {
            overall_distribution: {
              display_average_rating: 4.6,
              num_ratings: 100,
              num_one_star_ratings: 2,
              num_two_star_ratings: 3,
              num_three_star_ratings: 10,
              num_four_star_ratings: 20,
              num_five_star_ratings: 65,
            },
          },
        },
      });
    };

    const res1 = await fetchAudibleBookReviews('B0REVSTAR1', 'us', exhaustFetch, undefined, {
      star: 5,
    });
    expect(requestedPages).toEqual([0, 1, 2]);
    expect(res1.page).toBe(3);
    expect(res1.hasMore).toBe(false);
    expect(res1.reviews).toHaveLength(9);
    expect(res1.reviews.every((r) => r.overallRating === 5)).toBe(true);
    expect(res1.starCounts).toEqual({ 1: 2, 2: 3, 3: 10, 4: 20, 5: 65 });

    // Case 2: Every page returns 15 reviews with only 1 matching -> stops at 1 + 5 = 6 pages
    const cappedPages: number[] = [];
    const cappedFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('/reviews?')) {
        const pageParam = Number(new URL(url).searchParams.get('page') ?? '0');
        cappedPages.push(pageParam);
        return Response.json({ customer_reviews: makeBatch(pageParam, 15, 1) });
      }
      return Response.json({ product: { asin: 'B0REVSTAR2' } });
    };

    const res2 = await fetchAudibleBookReviews('B0REVSTAR2', 'us', cappedFetch, undefined, {
      star: 5,
    });
    expect(cappedPages).toEqual([0, 1, 2, 3, 4, 5]);
    expect(res2.page).toBe(6);
    expect(res2.hasMore).toBe(true);
    expect(res2.reviews).toHaveLength(6);
  });

  it('passes sort_by=MostRecent and skips the rating endpoint when page > 1', async () => {
    const urls: string[] = [];
    const fetchFn: FetchLike = async (input) => {
      const url = String(input);
      urls.push(url);
      return Response.json({
        customer_reviews: Array.from({ length: 15 }, (_, idx) => ({
          id: `recent-${idx}`,
          body: `Recent review ${idx}`,
          author_name: 'Reader',
          ratings: { overall_rating: 4 },
        })),
      });
    };

    const res = await fetchAudibleBookReviews('B0REVPAGE2', 'uk', fetchFn, undefined, {
      page: 2,
      sort: 'recent',
    });

    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('api.audible.co.uk/1.0/catalog/products/B0REVPAGE2/reviews?');
    expect(urls[0]).toContain('page=1');
    expect(urls[0]).toContain('sort_by=MostRecent');
    expect(urls.some((u) => u.includes('response_groups=rating'))).toBe(false);
    expect(res.sourceUrl).toBe('https://www.audible.co.uk/pd/B0REVPAGE2');
    expect(res.page).toBe(2);
    expect(res.hasMore).toBe(true);
    expect(res.overallRating).toBeNull();
    expect(res.performanceRating).toBeNull();
    expect(res.storyRating).toBeNull();
    expect(res.ratingCount).toBeNull();
    expect(res.starCounts).toBeNull();
    expect(res.reviews).toHaveLength(15);
  });

  it('falls back to product.customer_reviews, parses starCounts, and sanitizes XSS/HTML in review bodies', async () => {
    const fetchFn: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('/reviews?')) {
        // Simulate empty dedicated reviews endpoint so product.customer_reviews fallback is exercised
        return Response.json({ customer_reviews: [] });
      }
      return Response.json({
        product: {
          asin: 'B0REVFALLB',
          rating: {
            overall_distribution: {
              average_rating: '4.45',
              num_ratings: '250',
              num_one_star_ratings: '5',
              num_two_star_ratings: 0,
              num_three_star_ratings: '15',
              num_four_star_ratings: 80,
              num_five_star_ratings: 150,
            },
          },
          customer_reviews: [
            {
              // Missing id & author_name should default cleanly; XSS markup stripped to plain text
              title: 'Great listen',
              body: '<img src=x onerror="alert(1)"><p>Fantastic <b>story</b> &amp; pacing!<br/>Visit <a href="javascript:alert(2)">here</a> &amp;lt;script&amp;gt;</p>',
              ratings: { overall_rating: '5', performance_rating: 5, story_rating: '4.5' },
              review_content_scores: { num_helpful_votes: '12' },
            },
            {
              // Tag-only XSS review collapses to empty text and must be dropped
              id: 'xss-only',
              body: '<img src=x onerror=alert(1)><br/>',
              author_name: 'Attacker',
              ratings: { overall_rating: 1 },
            },
            {
              // Whitespace-only body must be skipped
              id: 'blank-body',
              body: '   ',
              author_name: 'Nobody',
            },
          ],
        },
      });
    };

    const res = await fetchAudibleBookReviews('B0REVFALLB', 'us', fetchFn);
    expect(res.overallRating).toBe(4.45);
    expect(res.ratingCount).toBe(250);
    expect(res.starCounts).toEqual({ 1: 5, 2: 0, 3: 15, 4: 80, 5: 150 });
    expect(res.reviews).toHaveLength(1);
    expect(res.reviews[0]).toMatchObject({
      id: 'B0REVFALLB-review-1-0',
      title: 'Great listen',
      authorName: 'Audible Listener',
      overallRating: 5,
      performanceRating: 5,
      storyRating: 4.5,
      helpfulCount: 12,
    });
    expect(res.reviews[0]?.body).toBe('Fantastic story & pacing!\nVisit here &lt;script&gt;');
    expect(res.reviews[0]?.body).not.toContain('<img');
    expect(res.reviews[0]?.body).not.toContain('onerror');
    expect(res.reviews[0]?.body).not.toContain('javascript:');
  });

  it('parses legacy Audible Q&A JSON review bodies, decodes unicode escapes, and strips encoded <br/> tags', async () => {
    const qaMulti =
      '[{"type":"Overall","question":"What did you like best?","id":48,"answer":"It\\u0027s a great universe, he\\u0027s still the hero."},{"type":"Story","question":"Most interesting aspect?","id":8,"answer":""},{"type":"Performance","question":"How was the narration?","id":30,"answer":"The narration is great, no complaints here."}]';
    const qaMiscOnly =
      '[{ "answer" : "", "type" : "Overall", "question" : "What would have made it better?", "id" : 55, "typeString" : "overall" }, { "answer" : "First paragraph. &lt;br/>&lt;br/>Second paragraph. &lt;br/&gt;&lt;br/&gt;Rinse and repeat. &lt;br/>&lt;br/>", "type" : "Misc", "question" : "Any additional comments?", "id" : -1, "typeString" : "misc" } ]';
    const qaAllEmpty = '[{"type":"Overall","question":"Best part?","id":1,"answer":"   "}]';

    const fetchFn: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('/reviews?')) {
        return Response.json({
          customer_reviews: [
            {
              id: 'qa-multi',
              title: 'Same as the last 6 books',
              body: qaMulti,
              author_name: 'Ian Jones',
              ratings: { overall_rating: 4, performance_rating: 4, story_rating: 2 },
            },
            {
              id: 'qa-misc',
              title: 'Groundhog Day',
              body: qaMiscOnly,
              author_name: 'Kindle Customer',
              ratings: { overall_rating: 2, performance_rating: 5, story_rating: 2 },
            },
            {
              id: 'qa-empty',
              title: 'Empty Q&A',
              body: qaAllEmpty,
              author_name: 'Nobody',
              ratings: { overall_rating: 3 },
            },
            {
              id: 'plain-encoded-br',
              title: 'Good &amp; &#34;Great&#34;',
              body: 'Line one.&lt;br/>&lt;br/>Line two.&lt;br/>',
              author_name: 'Listener',
              ratings: { overall_rating: 5 },
            },
          ],
        });
      }
      return Response.json({ product: { asin: 'B0REVQA001' } });
    };

    const res = await fetchAudibleBookReviews('B0REVQA001', 'us', fetchFn);
    expect(res.reviews).toHaveLength(3);

    expect(res.reviews[0]?.id).toBe('qa-multi');
    expect(res.reviews[0]?.body).toBe(
      "What did you like best?\nIt's a great universe, he's still the hero.\n\nHow was the narration?\nThe narration is great, no complaints here."
    );
    expect(res.reviews[0]?.body).not.toContain('\\u0027');
    expect(res.reviews[0]?.body).not.toContain('Most interesting aspect?');

    expect(res.reviews[1]?.id).toBe('qa-misc');
    expect(res.reviews[1]?.body).toBe('First paragraph.\n\nSecond paragraph.\n\nRinse and repeat.');
    expect(res.reviews[1]?.body).not.toContain('<br');
    expect(res.reviews[1]?.body).not.toContain('Any additional comments?');

    expect(res.reviews[2]?.id).toBe('plain-encoded-br');
    expect(res.reviews[2]?.title).toBe('Good & "Great"');
    expect(res.reviews[2]?.body).toBe('Line one.\n\nLine two.');
  });

  it('resiliently degrades to empty reviews on upstream 429, 5xx, and malformed JSON responses', async () => {
    for (const makeResponse of [
      () => new Response('Rate limited', { status: 429, headers: { 'Retry-After': '30' } }),
      () => new Response('Bad Gateway', { status: 502 }),
      () => new Response('Service Unavailable', { status: 503 }),
      () => new Response('<html>not json</html>', { status: 200 }),
    ]) {
      const res = await fetchAudibleBookReviews('B0REVFAIL1', 'us', async () => makeResponse());
      expect(res.source).toBe('audible');
      expect(res.region).toBe('us');
      expect(res.overallRating).toBeNull();
      expect(res.ratingCount).toBeNull();
      expect(res.starCounts).toBeNull();
      expect(res.hasMore).toBe(false);
      expect(res.reviews).toEqual([]);
    }
  });

  it('records exact provider requests in searchAudibleCatalog info.requests for catalog and ASIN lookups', async () => {
    const seenUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      seenUrls.push(url);
      const parsed = new URL(url);
      if (parsed.pathname.includes('/catalog/products/B0DIRECT01')) {
        return Response.json({
          product: {
            asin: 'B0DIRECT01',
            title: 'Unique',
            authors: [{ name: 'Sean Oswald' }],
          },
        });
      }
      if (parsed.hostname === 'api.audnex.us') {
        return new Response('Not Found', { status: 404 });
      }
      if (parsed.searchParams.get('title') === 'Unique' && parsed.searchParams.get('author')) {
        return Response.json({ products: [] });
      }
      return Response.json({
        products: [
          {
            asin: 'B0UNIQUE01',
            title: 'Unique',
            authors: [{ name: 'Sean Oswald' }],
          },
        ],
      });
    };

    const catalogRes = await searchAudibleCatalog(
      {
        title: 'Unique',
        author: 'Sean Oswald',
        region: 'us',
      },
      mockFetch
    );
    expect(catalogRes.items).toHaveLength(1);
    expect(catalogRes.info.requests).toBeDefined();
    expect(catalogRes.info.requests!.length).toBeGreaterThanOrEqual(2);
    expect(catalogRes.info.requests![0]).toMatchObject({
      provider: 'audible',
      region: 'us',
      mode: 'title',
      params: { title: 'Unique', author: 'Sean Oswald' },
      resultCount: 0,
      status: 'ok',
    });
    expect(catalogRes.info.requests![0]?.url).toContain('api.audible.com/1.0/catalog/products');
    expect(catalogRes.info.requests!.at(-1)).toMatchObject({
      provider: 'audible',
      region: 'us',
      resultCount: 1,
      status: 'ok',
    });

    const asinRes = await searchAudibleCatalog({ asin: 'B0DIRECT01', region: 'uk' }, mockFetch);
    expect(asinRes.items).toHaveLength(1);
    expect(asinRes.info.requests).toEqual([
      {
        provider: 'audible',
        region: 'uk',
        mode: 'asin',
        params: { asin: 'B0DIRECT01' },
        url: 'https://api.audible.co.uk/1.0/catalog/products/B0DIRECT01',
        resultCount: 1,
        status: 'ok',
      },
    ]);
  });

  it('uses Audible keywords when series is provided and falls back cleanly without the number', async () => {
    const requestedKeywords: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const parsed = new URL(typeof input === 'string' ? input : input.toString());
      const kw = parsed.searchParams.get('keywords') ?? '';
      requestedKeywords.push(kw);
      if (kw === 'Unique Welcome to the Multiverse 12') {
        return Response.json({ products: [] });
      }
      return Response.json({
        products: [
          {
            asin: 'B0SERIES12',
            title: 'Unique',
            authors: [{ name: 'Sean Oswald' }],
            series: [{ title: 'Welcome to the Multiverse', sequence: '12' }],
          },
        ],
      });
    };

    const res = await searchAudibleCatalog(
      {
        title: 'Unique',
        series: 'Welcome to the Multiverse',
        seriesIndex: '12',
        region: 'us',
      },
      mockFetch
    );
    expect(res.items).toHaveLength(1);
    expect(requestedKeywords).toEqual([
      'Unique Welcome to the Multiverse 12',
      'Unique Welcome to the Multiverse',
    ]);
    expect(res.info.requests?.[0]).toMatchObject({
      mode: 'keywords',
      params: { keywords: 'Unique Welcome to the Multiverse 12' },
      resultCount: 0,
    });
    expect(res.info.requests?.[1]).toMatchObject({
      mode: 'keywords',
      params: { keywords: 'Unique Welcome to the Multiverse' },
      resultCount: 1,
    });
    expect(res.info.note).toBe(
      'Broadened to Audible keyword search for "Unique · Welcome to the Multiverse"'
    );

    const seriesOnlyKeywords: string[] = [];
    const seriesOnlyRes = await searchAudibleCatalog(
      {
        series: 'Welcome to the Multiverse',
        seriesIndex: '12',
        publisher: 'Podium Audio',
        region: 'us',
      },
      async (input) => {
        const parsed = new URL(typeof input === 'string' ? input : input.toString());
        seriesOnlyKeywords.push(parsed.searchParams.get('keywords') ?? '');
        return Response.json({
          products: [
            {
              asin: 'B0SERIES12',
              title: 'Unique',
              authors: [{ name: 'Sean Oswald' }],
            },
          ],
        });
      }
    );
    expect(seriesOnlyRes.items).toHaveLength(1);
    expect(seriesOnlyKeywords).toEqual(['Welcome to the Multiverse 12 Podium Audio']);
    expect(seriesOnlyRes.info.note).toBeNull();
  });

  it('deduplicates series name and index when already present in title', async () => {
    // 1. No title -> series + index
    expect(combineTitleWithSeriesSearchPhrase('', 'Accidental Champion', '7')).toBe(
      'Accidental Champion 7'
    );
    expect(combineTitleWithSeriesSearchPhrase(undefined, 'Accidental Champion', '#7')).toBe(
      'Accidental Champion 7'
    );

    // 2. Title already contains series name and index -> keep title as-is
    expect(
      combineTitleWithSeriesSearchPhrase('Accidental Champion 7', 'Accidental Champion', '7')
    ).toBe('Accidental Champion 7');
    expect(
      combineTitleWithSeriesSearchPhrase('Accidental Champion: Book 7', 'Accidental Champion', '7')
    ).toBe('Accidental Champion: Book 7');
    expect(
      combineTitleWithSeriesSearchPhrase('Accidental Champion #7.5', 'Accidental Champion', '7.5')
    ).toBe('Accidental Champion #7.5');

    // 3. Title contains series name but not index -> append only missing index
    expect(
      combineTitleWithSeriesSearchPhrase('Accidental Champion', 'Accidental Champion', '7')
    ).toBe('Accidental Champion 7');
    expect(
      combineTitleWithSeriesSearchPhrase('Accidental Champion', 'Accidental Champion', '')
    ).toBe('Accidental Champion');

    // 4. Title does not contain series name -> append full series phrase
    expect(
      combineTitleWithSeriesSearchPhrase('The Way of Kings', 'The Stormlight Archive', '1')
    ).toBe('The Way of Kings The Stormlight Archive 1');

    // 5. Whole-word boundary check (series "Art" must not match inside "Earth")
    expect(combineTitleWithSeriesSearchPhrase('Earth', 'Art', '2')).toBe('Earth Art 2');

    // 6. Audible catalog search does not duplicate series + index in keywords when title already has them
    const seenParams: Array<{ title: string; keywords: string }> = [];
    const res = await searchAudibleCatalog(
      {
        title: 'Accidental Champion 7',
        series: 'Accidental Champion',
        seriesIndex: '7',
        author: 'Todd Herzman',
        region: 'us',
      },
      async (input) => {
        const parsed = new URL(typeof input === 'string' ? input : input.toString());
        seenParams.push({
          title: parsed.searchParams.get('title') ?? '',
          keywords: parsed.searchParams.get('keywords') ?? '',
        });
        return Response.json({
          products: [
            {
              asin: 'B0FQK4J6CX',
              title: 'Accidental Champion 7',
              authors: [{ name: 'Todd Herzman' }],
            },
          ],
        });
      }
    );
    expect(res.items).toHaveLength(1);
    expect(seenParams).toEqual([{ title: 'Accidental Champion 7', keywords: '' }]);
  });
});
