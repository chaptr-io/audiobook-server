import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { books } from '../src/db/schema';
import {
  type AudibleBookMatch,
  enrichAudibleCandidate,
  type FetchLike,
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

    // 4. Book-aware AUTO search finds "Homecoming" via filename cues, scores >= 95%, and returns chips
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
    expect(autoJson.searchInfo.appliedTitle).toBe('Homecoming');
    expect(autoJson.searchInfo.appliedAuthor).toBe('D.K. Landtroop');
    expect(autoJson.searchInfo.note).toContain('filename cues');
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
