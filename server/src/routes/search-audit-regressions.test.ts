import { afterEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { buildFtsQuery, ensureBooksFts, searchBookIdsFts } from '../db/fts';
import { eq } from 'drizzle-orm';
import {
  bookSeries,
  books,
  libraries,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
  users,
} from '../db/schema';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';

describe('Search Audit Regressions (Workstream 1)', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('buildFtsQuery folds possessives and avoids single-char prefix wildcards', () => {
    expect(buildFtsQuery("Ender's Game")).toBe('"Ender"* "Game"*');
    expect(buildFtsQuery('J. R. R. Tolkien')).toBe('"J" "R" "R" "Tolkien"*');
    expect(buildFtsQuery('%')).toBeNull();
    expect(buildFtsQuery('[]')).toBeNull();
  });

  it('FTS5 indexes secondary series via all_series_text and upgrades schema cleanly', () => {
    const sqlite = new Database(':memory:');
    sqlite.exec(`
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT, updated_at TEXT);
      CREATE TABLE books (
        id TEXT PRIMARY KEY,
        library_id TEXT,
        title TEXT NOT NULL,
        subtitle TEXT,
        author TEXT,
        narrator TEXT,
        series TEXT,
        all_series_text TEXT,
        publisher TEXT,
        description TEXT,
        genres_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        asin TEXT,
        isbn TEXT,
        missing_at TEXT,
        trashed_at TEXT
      );
      INSERT INTO app_settings VALUES ('fts_schema_version', '"1"', '2026-01-01T00:00:00Z');
      CREATE VIRTUAL TABLE books_fts USING fts5(title, content='books', content_rowid='rowid');
    `);

    ensureBooksFts(sqlite);
    sqlite
      .query(
        `INSERT INTO books (id, title, author, series, all_series_text)
         VALUES ('b1', 'The Way of Kings', 'Brandon Sanderson', 'Stormlight Archive', 'Stormlight Archive | Cosmere')`
      )
      .run();

    const hits = searchBookIdsFts(sqlite, 'Sanderson Cosmere');
    expect(hits).toEqual(['b1']);
    sqlite.close();
  });

  it('GET /api/search escapes LIKE wildcards, ignores JSON brackets, and folds diacritics', async () => {
    ctx = createTestContext();
    const {
      body: { accessToken: token },
    } = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    const libId = crypto.randomUUID();
    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(books)
      .values({
        id: crypto.randomUUID(),
        libraryId: libId,
        title: 'El Laberinto',
        author: 'José García',
        relativePath: 'jose/laberinto',
        genresJson: '[]',
        tagsJson: '[]',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const pctRes = await ctx.app.request(`/api/search?q=${encodeURIComponent('%')}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(pctRes.status).toBe(200);
    const pctBody = (await pctRes.json()) as { totalBooks: number };
    expect(pctBody.totalBooks).toBe(0);

    const bracketRes = await ctx.app.request(`/api/search?q=${encodeURIComponent('[')}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(bracketRes.status).toBe(200);
    const bracketBody = (await bracketRes.json()) as { totalBooks: number };
    expect(bracketBody.totalBooks).toBe(0);

    const booksBracketRes = await ctx.app.request(`/api/books?search=${encodeURIComponent('[')}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(booksBracketRes.status).toBe(200);
    const booksBracketBody = (await booksBracketRes.json()) as { total: number };
    expect(booksBracketBody.total).toBe(0);

    const diacriticRes = await ctx.app.request(
      `/api/search?q=${encodeURIComponent('Jose Garcia')}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    expect(diacriticRes.status).toBe(200);
    const diacriticBody = (await diacriticRes.json()) as { totalBooks: number };
    expect(diacriticBody.totalBooks).toBe(1);
  });

  it('enforces explicit/non-admin access controls on unmonitored missing books and unknown ASINs', async () => {
    ctx = createTestContext();
    const {
      body: { accessToken: adminToken },
    } = await registerUser(ctx.app, 'admin');
    const {
      body: { accessToken: userToken, user },
    } = await registerUser(ctx.app, 'restricted');
    ctx.deps.db
      .update(users)
      .set({ canAccessAllLibraries: true, canAccessExplicit: false })
      .where(eq(users.id, user.id))
      .run();
    const now = new Date().toISOString();
    const libId = crypto.randomUUID();
    const expSeriesId = crypto.randomUUID();
    const expBookId = crypto.randomUUID();
    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(series)
      .values({
        id: expSeriesId,
        name: 'Explicit Series',
        nameLower: 'explicit series',
        tracked: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(books)
      .values({
        id: expBookId,
        libraryId: libId,
        title: 'Explicit Book',
        series: 'Explicit Series',
        explicit: true,
        relativePath: 'exp/book',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(bookSeries)
      .values({ bookId: expBookId, seriesId: expSeriesId, sequence: '1', position: 0 })
      .run();
    ctx.deps.db
      .insert(unmonitoredMissingBooks)
      .values({
        key: 'asin:B0EXPLICIT1',
        asin: 'B0EXPLICIT1',
        seriesId: expSeriesId,
        title: 'Explicit Sequel',
        createdAt: now,
      })
      .run();

    const userUnmonitored = await ctx.app.request('/api/missing-books/unmonitored', {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    expect(userUnmonitored.status).toBe(200);
    const userUnmonitoredBody = (await userUnmonitored.json()) as { keys: string[] };
    expect(userUnmonitoredBody.keys).toEqual([]);

    const adminUnmonitored = await ctx.app.request('/api/missing-books/unmonitored', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(adminUnmonitored.status).toBe(200);
    const adminUnmonitoredBody = (await adminUnmonitored.json()) as { keys: string[] };
    expect(adminUnmonitoredBody.keys).toContain('asin:B0EXPLICIT1');

    // Non-admin querying an unknown arbitrary ASIN should get 404 without upstream proxy fetch
    const unknownAsinRes = await ctx.app.request('/api/missing-books/audible/B099999999', {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    expect(unknownAsinRes.status).toBe(404);
  });

  it('scopes GET /api/tracked-books owned lookup to accessible libraries', async () => {
    ctx = createTestContext();
    await registerUser(ctx.app, 'admin');
    const {
      body: { accessToken: userToken, user },
    } = await registerUser(ctx.app, 'libAUser');
    ctx.deps.db
      .update(users)
      .set({ canAccessAllLibraries: false, canAccessExplicit: false })
      .where(eq(users.id, user.id))
      .run();
    const now = new Date().toISOString();
    const libAId = crypto.randomUUID();
    const libBId = crypto.randomUUID();
    ctx.deps.db
      .insert(libraries)
      .values([
        { id: libAId, name: 'Public Lib', createdAt: now, updatedAt: now },
        { id: libBId, name: 'Secret Lib', createdAt: now, updatedAt: now },
      ])
      .run();
    ctx.deps.db.run(
      `INSERT INTO user_libraries (user_id, library_id, created_at) VALUES ('${user.id}', '${libAId}', '${now}')`
    );
    // Book owned only in restricted libB
    ctx.deps.db
      .insert(books)
      .values({
        id: crypto.randomUUID(),
        libraryId: libBId,
        title: 'Shared Tracked Book',
        asin: 'B0SHARED001',
        relativePath: 'b/shared',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    // Tracked book in libA (visible to user)
    ctx.deps.db
      .insert(trackedBooks)
      .values({
        id: crypto.randomUUID(),
        libraryId: libAId,
        title: 'Shared Tracked Book',
        asin: 'B0SHARED001',
        authorsJson: '["Author"]',
        narratorsJson: '[]',
        region: 'us',
        source: 'audible',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request('/api/tracked-books', {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ asin: string | null }> };
    // Restricted user cannot see libB's book, so tracked book should NOT be hidden as an existence oracle
    expect(body.items.some((i) => i.asin === 'B0SHARED001')).toBe(true);
  });
});

import { createAudibleRateLimitGate, normalizeSeriesMatchKey } from '../lib/audible';
import { scoreAudibleCandidate } from '../lib/audible-match';
import { createInteractiveMatchScorer } from '../lib/auto-match-fallback';
import { normalizeBookTextKey } from '../lib/book-discovery';

describe('Search Audit Regressions (Workstreams 2–4)', () => {
  it('caps confidencePercent <= 50 for disqualified low-title-score candidates', () => {
    const scored = scoreAudibleCandidate(
      {
        title: 'Completely Different Book Title',
        author: 'Brandon Sanderson',
        narrator: 'Michael Kramer',
        durationSec: 36000,
      },
      {
        asin: 'B0WRONG001',
        region: 'us',
        title: 'Oathbringer',
        subtitle: null,
        authors: ['Brandon Sanderson'],
        narrators: ['Michael Kramer'],
        seriesList: [],
        publisher: null,
        publishedYear: 2017,
        publishedDate: '2017-11-14',
        genres: [],
        tags: [],
        language: 'English',
        isbn: null,
        explicit: false,
        abridged: false,
        description: null,
        coverUrl: null,
        durationSec: 36000,
        rating: 4.8,
        ratingCount: 1000,
        source: 'audible',
      }
    );
    expect(scored.disqualified).toBe(true);
    expect(scored.confidencePercent).toBeLessThanOrEqual(50);
  });

  it('preserves highest confidence score when duplicate ASIN keys collide across providers', () => {
    const scorer = createInteractiveMatchScorer({
      scoreInput: {
        title: 'Dune',
        author: 'Frank Herbert',
        durationSec: 75600,
      },
      sortMode: 'confidence_then_score',
      confidenceKey: (item) => item.asin || item.externalId || '',
    });
    const highAudible = {
      asin: 'B002V1OF70',
      region: 'us' as const,
      title: 'Dune',
      subtitle: null,
      authors: ['Frank Herbert'],
      narrators: ['Scott Brick'],
      seriesList: [{ name: 'Dune', sequence: '1' }],
      publisher: 'Macmillan Audio',
      publishedYear: 2007,
      publishedDate: '2007-01-01',
      genres: [],
      tags: [],
      language: 'English',
      isbn: null,
      explicit: false,
      abridged: false,
      description: null,
      coverUrl: null,
      durationSec: 75600,
      rating: 4.7,
      ratingCount: 50000,
      source: 'audible' as const,
    };
    const lowHardcover = {
      ...highAudible,
      title: 'Dune Messiah',
      durationSec: 30000,
      source: 'hardcover' as const,
    };
    const ranked = scorer.rankAndFormat([lowHardcover, highAudible]);
    expect(ranked.items[0]?.source).toBe('audible');
    expect(ranked.confidences['B002V1OF70']?.score).toBe(
      ranked.confidences['audible:B002V1OF70']?.score
    );
    expect(ranked.confidences['B002V1OF70']!.score).toBeGreaterThan(
      ranked.confidences['hardcover:B002V1OF70']!.score
    );
  });

  it('preserves CJK/non-Latin scripts and folds diacritics in discovery keys', () => {
    expect(normalizeBookTextKey('進撃の巨人')).toBe('進撃の巨人');
    expect(normalizeSeriesMatchKey('進撃の巨人')).toBe('進撃の巨人');
    expect(normalizeBookTextKey('Über Épée')).toBe('uber epee');
  });

  it('AudibleRateLimitGate ignores stale concurrent recordSuccess started before 429', () => {
    let now = 10_000;
    const gate = createAudibleRateLimitGate({
      baseDelayMs: 2_000,
      nowFn: () => now,
    });
    const inFlightStart = now;
    now = 10_050;
    const firstDelay = gate.recordRateLimit(null);
    expect(firstDelay).toBe(2_000);

    // Concurrent worker that started at 10_000 finishes with 200 OK at 10_060
    now = 10_060;
    gate.recordSuccess(inFlightStart);

    // Next 429 should still escalate (not reset by stale success)
    const secondDelay = gate.recordRateLimit(null);
    expect(secondDelay).toBe(4_000);
  });
});
