import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { authors, books, scanRuns } from '../src/db/schema';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('API performance projections, SQL pagination, ETag caching, and DB indexes', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('paginates GET /api/books?matched=true|false accurately in SQL', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

    for (const title of ['Alpha Book', 'Beta Book', 'Gamma Book']) {
      const bookDir = join(ctx.audiobooksDir, 'Author One', title);
      mkdirSync(bookDir, { recursive: true });
      await createMp3Fixture(join(bookDir, '01.mp3'), {
        durationSec: 1.5,
        title,
        artist: 'Author One',
        album: title,
      });
    }

    const libsRes = await ctx.app.request('/api/libraries', { headers });
    const libsJson = (await libsRes.json()) as { items: Array<{ id: string }> };
    const libraryId = libsJson.items[0]!.id;

    await ctx.app.request(`/api/libraries/${libraryId}/scan`, { method: 'POST', headers });

    const allBooks = ctx.deps.db.select().from(books).all();
    expect(allBooks.length).toBe(3);

    // Mark Alpha Book and Gamma Book as matched
    const now = new Date().toISOString();
    for (const b of allBooks) {
      if (b.title === 'Alpha Book' || b.title === 'Gamma Book') {
        ctx.deps.db
          .update(books)
          .set({ matchedSource: 'audible', matchedMethod: 'manual', matchedAt: now })
          .where(eq(books.id, b.id))
          .run();
      }
    }

    const matchedPage1Res = await ctx.app.request(
      `/api/books?libraryId=${libraryId}&matched=true&limit=1&offset=0`,
      { headers }
    );
    expect(matchedPage1Res.status).toBe(200);
    const matchedPage1 = (await matchedPage1Res.json()) as {
      total: number;
      items: Array<{ title: string; isMatched: boolean }>;
    };
    expect(matchedPage1.total).toBe(2);
    expect(matchedPage1.items.length).toBe(1);
    expect(matchedPage1.items[0]!.title).toBe('Alpha Book');
    expect(matchedPage1.items[0]!.isMatched).toBe(true);

    const matchedPage2Res = await ctx.app.request(
      `/api/books?libraryId=${libraryId}&matched=true&limit=1&offset=1`,
      { headers }
    );
    expect(matchedPage2Res.status).toBe(200);
    const matchedPage2 = (await matchedPage2Res.json()) as {
      total: number;
      items: Array<{ title: string }>;
    };
    expect(matchedPage2.total).toBe(2);
    expect(matchedPage2.items.length).toBe(1);
    expect(matchedPage2.items[0]!.title).toBe('Gamma Book');

    const unmatchedRes = await ctx.app.request(
      `/api/books?libraryId=${libraryId}&matched=false&limit=10&offset=0`,
      { headers }
    );
    expect(unmatchedRes.status).toBe(200);
    const unmatched = (await unmatchedRes.json()) as {
      total: number;
      items: Array<{ title: string; isMatched: boolean }>;
    };
    expect(unmatched.total).toBe(1);
    expect(unmatched.items[0]!.title).toBe('Beta Book');
    expect(unmatched.items[0]!.isMatched).toBe(false);
  });

  it('supports weak ETag / 304 Not Modified and hasBio projection on GET /api/authors', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

    const bookDir = join(ctx.audiobooksDir, 'Jane Doe', 'Sample Book');
    mkdirSync(bookDir, { recursive: true });
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.5,
      title: 'Sample Book',
      artist: 'Jane Doe',
      album: 'Sample Book',
    });

    const libsRes = await ctx.app.request('/api/libraries', { headers });
    const libsJson = (await libsRes.json()) as { items: Array<{ id: string }> };
    const libraryId = libsJson.items[0]!.id;
    await ctx.app.request(`/api/libraries/${libraryId}/scan`, { method: 'POST', headers });

    const res1 = await ctx.app.request('/api/authors', { headers });
    expect(res1.status).toBe(200);
    const etag1 = res1.headers.get('etag');
    expect(etag1).toBeTruthy();
    expect(etag1!.startsWith('W/"')).toBe(true);
    const body1 = (await res1.json()) as {
      items: Array<{ id: string; name: string; bio: string | null; hasBio: boolean }>;
    };
    expect(body1.items.length).toBe(1);
    expect(body1.items[0]!.bio).toBeNull();
    expect(body1.items[0]!.hasBio).toBe(false);

    // 304 Not Modified when If-None-Match matches
    const res304 = await ctx.app.request('/api/authors', {
      headers: { ...headers, 'If-None-Match': etag1! },
    });
    expect(res304.status).toBe(304);

    // Update author bio and verify ETag changes and hasBio becomes true
    const authorId = body1.items[0]!.id;
    ctx.deps.db
      .update(authors)
      .set({ bio: 'Award-winning novelist.', updatedAt: new Date(Date.now() + 5000).toISOString() })
      .where(eq(authors.id, authorId))
      .run();

    const res2 = await ctx.app.request('/api/authors', {
      headers: { ...headers, 'If-None-Match': etag1! },
    });
    expect(res2.status).toBe(200);
    const etag2 = res2.headers.get('etag');
    expect(etag2).toBeTruthy();
    expect(etag2).not.toBe(etag1);
    const body2 = (await res2.json()) as {
      items: Array<{ id: string; bio: string | null; hasBio: boolean }>;
    };
    expect(body2.items[0]!.bio).toBeNull();
    expect(body2.items[0]!.hasBio).toBe(true);
  });

  it('paginates scan_runs in SQL, returns latest run, and creates expected DB indexes', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

    const libsRes = await ctx.app.request('/api/libraries', { headers });
    const libsJson = (await libsRes.json()) as { items: Array<{ id: string }> };
    const libraryId = libsJson.items[0]!.id;

    // Verify indexes exist and idx_progress_user_updated references server_updated_at
    const indexRows = ctx.deps.sqlite
      .query(
        `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name IN (
          'idx_scan_runs_started_at',
          'idx_scan_runs_library_started_at',
          'idx_progress_user_updated'
        )`
      )
      .all() as Array<{ name: string; sql: string }>;

    const byName = new Map(indexRows.map((r) => [r.name, r.sql]));
    expect(byName.has('idx_scan_runs_started_at')).toBe(true);
    expect(byName.has('idx_scan_runs_library_started_at')).toBe(true);
    expect(byName.get('idx_progress_user_updated')).toContain('server_updated_at');

    // Seed scan_runs with distinct timestamps and statuses
    const seeded = [
      {
        id: 'run-1',
        libraryId,
        status: 'completed' as const,
        startedAt: '2026-01-01T00:00:00.000Z',
      },
      { id: 'run-2', libraryId, status: 'failed' as const, startedAt: '2026-01-02T00:00:00.000Z' },
      {
        id: 'run-3',
        libraryId,
        status: 'completed' as const,
        startedAt: '2026-01-03T00:00:00.000Z',
      },
      {
        id: 'run-4',
        libraryId: null,
        status: 'completed' as const,
        startedAt: '2026-01-04T00:00:00.000Z',
      },
    ];
    for (const row of seeded) {
      ctx.deps.db.insert(scanRuns).values(row).run();
    }

    expect(ctx.deps.scanner.getLatestRun()?.id).toBe('run-4');
    expect(ctx.deps.scanner.getLatestRun(libraryId)?.id).toBe('run-3');

    const page1 = ctx.deps.scanner.getScanHistory({
      libraryId,
      status: 'completed',
      limit: 1,
      offset: 0,
    });
    expect(page1.total).toBe(2);
    expect(page1.runs.map((r) => r.id)).toEqual(['run-3']);

    const page2 = ctx.deps.scanner.getScanHistory({
      libraryId,
      status: 'completed',
      limit: 1,
      offset: 1,
    });
    expect(page2.total).toBe(2);
    expect(page2.runs.map((r) => r.id)).toEqual(['run-1']);

    const beyond = ctx.deps.scanner.getScanHistory({
      libraryId,
      status: 'completed',
      limit: 1,
      offset: 5,
    });
    expect(beyond.total).toBe(2);
    expect(beyond.runs).toEqual([]);
  });
});
