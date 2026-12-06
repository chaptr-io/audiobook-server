import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('ETag / 304 Not Modified and compact book list payloads', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('returns ETag and 304 Not Modified on /api/libraries, /api/books, and /api/series, and omits description when compact=true', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

    const bookDir = join(ctx.audiobooksDir, 'Author One', 'Saga', '01 - Book One');
    mkdirSync(bookDir, { recursive: true });
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.5,
      title: 'Book One',
      artist: 'Author One',
      album: 'Book One',
    });

    const libsRes = await ctx.app.request('/api/libraries', { headers });
    expect(libsRes.status).toBe(200);
    const libsEtag = libsRes.headers.get('etag');
    expect(libsEtag).toBeTruthy();
    expect(libsRes.headers.get('cache-control')).toBe('private, no-cache');
    const libsJson = (await libsRes.json()) as { items: Array<{ id: string }> };
    const libraryId = libsJson.items[0]!.id;

    const libs304 = await ctx.app.request('/api/libraries', {
      headers: { ...headers, 'If-None-Match': libsEtag! },
    });
    expect(libs304.status).toBe(304);

    // Scan so the book + series exist
    const scanRes = await ctx.app.request(`/api/libraries/${libraryId}/scan`, {
      method: 'POST',
      headers,
    });
    expect(scanRes.status).toBe(200);

    // Set a book description and series tag
    const initBooks = (await (
      await ctx.app.request(`/api/books?libraryId=${libraryId}`, { headers })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = initBooks.items[0]!.id;

    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: '<p>Full synopsis</p>',
        series: 'Saga',
        seriesIndex: '1',
      }),
    });

    // Default /api/books includes description and returns ETag
    const fullBooksRes = await ctx.app.request(`/api/books?libraryId=${libraryId}`, { headers });
    expect(fullBooksRes.status).toBe(200);
    const fullBooksEtag = fullBooksRes.headers.get('etag');
    expect(fullBooksEtag).toBeTruthy();
    const fullBooksJson = (await fullBooksRes.json()) as {
      items: Array<{ id: string; description: string | null }>;
    };
    expect(fullBooksJson.items[0]!.description).toBe('<p>Full synopsis</p>');

    // Matching If-None-Match returns 304
    const fullBooks304 = await ctx.app.request(`/api/books?libraryId=${libraryId}`, {
      headers: { ...headers, 'If-None-Match': fullBooksEtag! },
    });
    expect(fullBooks304.status).toBe(304);

    // compact=true omits description and produces a distinct ETag
    const compactRes = await ctx.app.request(`/api/books?libraryId=${libraryId}&compact=true`, {
      headers,
    });
    expect(compactRes.status).toBe(200);
    const compactEtag = compactRes.headers.get('etag');
    expect(compactEtag).toBeTruthy();
    expect(compactEtag).not.toBe(fullBooksEtag);
    const compactJson = (await compactRes.json()) as {
      items: Array<{ id: string; description: string | null }>;
    };
    expect(compactJson.items[0]!.description).toBeNull();

    // /api/series returns ETag and 304
    const seriesRes = await ctx.app.request(`/api/series?libraryId=${libraryId}`, { headers });
    expect(seriesRes.status).toBe(200);
    const seriesEtag = seriesRes.headers.get('etag');
    expect(seriesEtag).toBeTruthy();
    const series304 = await ctx.app.request(`/api/series?libraryId=${libraryId}`, {
      headers: { ...headers, 'If-None-Match': seriesEtag! },
    });
    expect(series304.status).toBe(304);

    // /api/series?compact=true omits description/fallbackDescription and returns a distinct ETag + 304
    const compactSeriesRes = await ctx.app.request(
      `/api/series?libraryId=${libraryId}&compact=true`,
      { headers }
    );
    expect(compactSeriesRes.status).toBe(200);
    const compactSeriesEtag = compactSeriesRes.headers.get('etag');
    expect(compactSeriesEtag).toBeTruthy();
    expect(compactSeriesEtag).not.toBe(seriesEtag);
    const compactSeriesJson = (await compactSeriesRes.json()) as {
      items: Array<{ description: string | null; fallbackDescription: string | null }>;
    };
    expect(compactSeriesJson.items[0]!.description).toBeNull();
    expect(compactSeriesJson.items[0]!.fallbackDescription).toBeNull();

    const compactSeries304 = await ctx.app.request(
      `/api/series?libraryId=${libraryId}&compact=true`,
      { headers: { ...headers, 'If-None-Match': compactSeriesEtag! } }
    );
    expect(compactSeries304.status).toBe(304);

    // /api/stats/me returns ETag and 304 Not Modified, and invalidates when finished progress changes
    const statsRes = await ctx.app.request(`/api/stats/me?libraryId=${libraryId}&tz=UTC`, {
      headers,
    });
    expect(statsRes.status).toBe(200);
    const statsEtag = statsRes.headers.get('etag');
    expect(statsEtag).toBeTruthy();
    expect(statsRes.headers.get('cache-control')).toBe('private, no-cache');

    const stats304 = await ctx.app.request(`/api/stats/me?libraryId=${libraryId}&tz=UTC`, {
      headers: { ...headers, 'If-None-Match': statsEtag! },
    });
    expect(stats304.status).toBe(304);

    // Updating progress invalidates /api/books, /api/series, and (when finished) /api/stats/me ETags
    const progRes = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        positionSec: 12,
        isFinished: true,
        updatedAt: new Date().toISOString(),
      }),
    });
    expect(progRes.status).toBe(200);

    const booksAfterProg = await ctx.app.request(`/api/books?libraryId=${libraryId}&compact=true`, {
      headers: { ...headers, 'If-None-Match': compactEtag! },
    });
    expect(booksAfterProg.status).toBe(200);

    const seriesAfterProg = await ctx.app.request(`/api/series?libraryId=${libraryId}`, {
      headers: { ...headers, 'If-None-Match': seriesEtag! },
    });
    expect(seriesAfterProg.status).toBe(200);

    const statsAfterProg = await ctx.app.request(`/api/stats/me?libraryId=${libraryId}&tz=UTC`, {
      headers: { ...headers, 'If-None-Match': statsEtag! },
    });
    expect(statsAfterProg.status).toBe(200);
  });
});
