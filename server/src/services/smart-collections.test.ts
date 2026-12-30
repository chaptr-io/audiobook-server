import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import {
  bookmarks,
  books,
  libraries,
  libraryFolders,
  progress,
  tracks,
  userBookRatings,
} from '../db/schema';
import { evaluateSmartCollection, type SmartCollectionRules } from './smart-collections';

function seedBook(
  ctx: TestContext,
  opts: {
    id: string;
    title: string;
    author?: string | null;
    narrator?: string | null;
    series?: string | null;
    seriesIndex?: string | null;
    genres?: string[];
    tags?: string[];
    durationSec?: number;
    publishedYear?: number | null;
    rating?: number | null;
    ratingCount?: number | null;
    dramatized?: boolean;
    explicit?: boolean;
    createdAt?: string;
    libraryId?: string;
  }
) {
  const lib = opts.libraryId ?? ctx.deps.db.select().from(libraries).limit(1).get()!.id;
  const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
  const now = opts.createdAt ?? new Date().toISOString();

  ctx.deps.db
    .insert(books)
    .values({
      id: opts.id,
      libraryId: lib,
      folderId: folder.id,
      title: opts.title,
      author: opts.author ?? null,
      narrator: opts.narrator ?? null,
      series: opts.series ?? null,
      seriesIndex: opts.seriesIndex ?? null,
      genresJson: JSON.stringify(opts.genres ?? []),
      tagsJson: JSON.stringify(opts.tags ?? []),
      relativePath: `books/${opts.id}`,
      durationSec: opts.durationSec ?? 3600 * 10,
      publishedYear: opts.publishedYear ?? null,
      rating: opts.rating ?? null,
      ratingCount:
        opts.ratingCount !== undefined ? opts.ratingCount : opts.rating != null ? 500 : null,
      dramatized: opts.dramatized ?? false,
      explicit: opts.explicit ?? false,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  ctx.deps.db
    .insert(tracks)
    .values({
      id: `trk-${opts.id}`,
      bookId: opts.id,
      folderId: folder.id,
      relativePath: `books/${opts.id}/audio.m4b`,
      filename: 'audio.m4b',
      title: 'Part 1',
      trackIndex: 0,
      durationSec: opts.durationSec ?? 3600 * 10,
      sizeBytes: 1024,
      mtimeMs: Date.now(),
      fingerprint: `fp-${opts.id}`,
      mimeType: 'audio/mp4',
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

describe('smart collections service & routes', () => {
  const contexts: TestContext[] = [];

  function makeCtx(): TestContext {
    const ctx = createTestContext();
    contexts.push(ctx);
    return ctx;
  }

  afterEach(() => {
    while (contexts.length > 0) {
      contexts.pop()?.cleanup();
    }
  });

  it('evaluates multi-condition rules, sorting, limits, and relative dates', async () => {
    const ctx = makeCtx();
    const reg = await registerUser(ctx.app, 'alice', 'Password123!');
    const userId = reg.body.user.id;
    const token = reg.body.accessToken;
    const now = Date.now();
    const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

    seedBook(ctx, {
      id: 'b-scifi-short',
      title: 'Project Hail Mary',
      author: 'Andy Weir',
      narrator: 'Ray Porter',
      genres: ['Science Fiction'],
      durationSec: 3600 * 10,
      rating: 4.9,
      publishedYear: 2021,
      createdAt: daysAgo(5),
    });
    seedBook(ctx, {
      id: 'b-scifi-long',
      title: 'Dune',
      author: 'Frank Herbert',
      narrator: 'Scott Brick',
      series: 'Dune',
      seriesIndex: '1',
      genres: ['Science Fiction'],
      durationSec: 3600 * 21,
      rating: 4.7,
      publishedYear: 1965,
      dramatized: true,
      createdAt: daysAgo(60),
    });
    seedBook(ctx, {
      id: 'b-scifi-finished',
      title: 'The Martian',
      author: 'Andy Weir',
      narrator: 'Ray Porter',
      genres: ['Science Fiction'],
      durationSec: 3600 * 11,
      rating: 4.8,
      publishedYear: 2014,
      createdAt: daysAgo(120),
    });
    seedBook(ctx, {
      id: 'b-fantasy-short',
      title: 'Elantris',
      author: 'Brandon Sanderson',
      narrator: 'Jack Garrett',
      genres: ['Fantasy'],
      durationSec: 3600 * 7,
      rating: 4.4,
      publishedYear: 2005,
      createdAt: daysAgo(2),
    });

    // Mark The Martian as finished, Project Hail Mary in-progress with bookmark & rating
    ctx.deps.db
      .insert(progress)
      .values([
        {
          userId,
          bookId: 'b-scifi-finished',
          trackId: 'trk-b-scifi-finished',
          positionSec: 3600 * 11,
          isFinished: true,
          finishedAt: daysAgo(10),
          serverUpdatedAt: daysAgo(10),
          clientUpdatedAt: daysAgo(10),
        },
        {
          userId,
          bookId: 'b-scifi-short',
          trackId: 'trk-b-scifi-short',
          positionSec: 1200,
          isFinished: false,
          serverUpdatedAt: daysAgo(1),
          clientUpdatedAt: daysAgo(1),
        },
      ])
      .run();

    ctx.deps.db
      .insert(userBookRatings)
      .values({
        userId,
        bookId: 'b-scifi-short',
        rating: 5,
        review: 'Incredible narration!',
        createdAt: daysAgo(1),
        updatedAt: daysAgo(1),
      })
      .run();

    ctx.deps.db
      .insert(bookmarks)
      .values({
        id: 'bm-1',
        userId,
        bookId: 'b-scifi-short',
        trackId: 'trk-b-scifi-short',
        title: 'Great chapter',
        positionSec: 600,
        createdAt: daysAgo(1),
        updatedAt: daysAgo(1),
      })
      .run();

    const auth = {
      userId,
      username: 'alice',
      role: 'admin' as const,
      sessionId: reg.body.sessionId,
      permissions: {
        canAccessAllLibraries: true,
        canDownload: true,
        canAccessExplicit: true,
        allowedLibraryIds: null,
      },
    };

    // 1. Unfinished Sci-Fi under 12h
    const rules1: SmartCollectionRules = {
      match: 'all',
      conditions: [
        { field: 'status', operator: 'is', value: 'unfinished' },
        { field: 'genre', operator: 'any_of', values: ['Science Fiction'] },
        { field: 'durationHours', operator: 'lt', numberValue: 12 },
      ],
      sortBy: 'recently_added',
    };
    expect(evaluateSmartCollection(ctx.deps, auth, rules1, now).map((b) => b.id)).toEqual([
      'b-scifi-short',
    ]);

    // 2. Recently added in last 30 days, sorted by duration_asc, limit 1
    const rules2: SmartCollectionRules = {
      match: 'all',
      conditions: [{ field: 'addedAt', operator: 'within_last_days', numberValue: 30 }],
      sortBy: 'duration_asc',
      limit: 1,
    };
    expect(evaluateSmartCollection(ctx.deps, auth, rules2, now).map((b) => b.id)).toEqual([
      'b-fantasy-short',
    ]);

    // 3. Series starters (Book #1) & dramatized
    const rules3: SmartCollectionRules = {
      match: 'all',
      conditions: [
        { field: 'seriesIndex', operator: 'eq', numberValue: 1 },
        { field: 'dramatized', operator: 'is', boolValue: true },
      ],
      sortBy: 'title',
    };
    expect(evaluateSmartCollection(ctx.deps, auth, rules3, now).map((b) => b.id)).toEqual([
      'b-scifi-long',
    ]);

    // 4. Has bookmarks & My Rating >= 4.5
    const rules4: SmartCollectionRules = {
      match: 'all',
      conditions: [
        { field: 'hasBookmarks', operator: 'is', boolValue: true },
        { field: 'hasReview', operator: 'is', boolValue: true },
        { field: 'myRating', operator: 'gte', numberValue: 4.5 },
      ],
      sortBy: 'my_rating_desc',
    };
    expect(evaluateSmartCollection(ctx.deps, auth, rules4, now).map((b) => b.id)).toEqual([
      'b-scifi-short',
    ]);

    // 5. Match ANY: Narrated by Ray Porter OR Fantasy
    const rules5: SmartCollectionRules = {
      match: 'any',
      conditions: [
        { field: 'narrator', operator: 'any_of', values: ['Ray Porter'] },
        { field: 'genre', operator: 'any_of', values: ['Fantasy'] },
      ],
      sortBy: 'title',
    };
    expect(evaluateSmartCollection(ctx.deps, auth, rules5, now).map((b) => b.id)).toEqual([
      'b-fantasy-short',
      'b-scifi-short',
      'b-scifi-finished',
    ]);

    // 6. Test HTTP endpoints: smart-options, preview, create, list, detail, update, guards
    const optsRes = await ctx.app.request('/api/collections/smart-options', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(optsRes.status).toBe(200);
    const optsBody = (await optsRes.json()) as { genres: string[]; narrators: string[] };
    expect(optsBody.genres).toEqual(['Fantasy', 'Science Fiction']);
    expect(optsBody.narrators).toContain('Ray Porter');

    const previewRes = await ctx.app.request('/api/collections/preview', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ smartRules: rules1 }),
    });
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as { bookCount: number; bookIds: string[] };
    expect(previewBody.bookCount).toBe(1);
    expect(previewBody.bookIds).toEqual(['b-scifi-short']);

    const createRes = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Quick Sci-Fi',
        isSmart: true,
        smartRules: rules1,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      collection: { id: string; isSmart: boolean; bookCount: number; bookIds: string[] };
    };
    expect(created.collection.isSmart).toBe(true);
    expect(created.collection.bookCount).toBe(1);
    expect(created.collection.bookIds).toEqual(['b-scifi-short']);

    // Guard manual mutations on smart collection
    const addGuardRes = await ctx.app.request(`/api/collections/${created.collection.id}/books`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ['b-fantasy-short'] }),
    });
    expect(addGuardRes.status).toBe(400);

    const reorderGuardRes = await ctx.app.request(
      `/api/collections/${created.collection.id}/books/reorder`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ bookIds: ['b-scifi-short'] }),
      }
    );
    expect(reorderGuardRes.status).toBe(400);
  });

  it('evaluates shared smart collections dynamically per viewer', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'admin', 'Password123!');
    const bob = await registerUser(ctx.app, 'bob', 'Password123!');
    const nowIso = new Date().toISOString();

    seedBook(ctx, { id: 'book-a', title: 'Alpha', genres: ['Sci-Fi'] });
    seedBook(ctx, { id: 'book-b', title: 'Beta', genres: ['Sci-Fi'] });

    // Admin finished book-a; Bob has not finished anything yet
    ctx.deps.db
      .insert(progress)
      .values({
        userId: admin.body.user.id,
        bookId: 'book-a',
        trackId: 'trk-book-a',
        positionSec: 36000,
        isFinished: true,
        finishedAt: nowIso,
        serverUpdatedAt: nowIso,
        clientUpdatedAt: nowIso,
      })
      .run();

    const createRes = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Shared Unread Sci-Fi',
        isShared: true,
        isSmart: true,
        smartRules: {
          match: 'all',
          conditions: [{ field: 'status', operator: 'is', value: 'unread' }],
          sortBy: 'title',
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const { collection } = (await createRes.json()) as { collection: { id: string } };

    const adminDetail = (await (
      await ctx.app.request(`/api/collections/${collection.id}`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      })
    ).json()) as { collection: { bookIds: string[] } };
    expect(adminDetail.collection.bookIds).toEqual(['book-b']);

    const bobDetail = (await (
      await ctx.app.request(`/api/collections/${collection.id}`, {
        headers: { Authorization: `Bearer ${bob.body.accessToken}` },
      })
    ).json()) as { collection: { bookIds: string[] } };
    expect(bobDetail.collection.bookIds).toEqual(['book-a', 'book-b']);
  });

  it('supports scoping smart collections to multiple libraries (libraryIds) and legacy libraryId', async () => {
    const ctx = makeCtx();
    const reg = await registerUser(ctx.app, 'multilib', 'Password123!');
    const nowIso = new Date().toISOString();

    const defaultLib = ctx.deps.db.select().from(libraries).limit(1).get()!;
    ctx.deps.db
      .insert(libraries)
      .values([
        { id: 'lib-scifi', name: 'Sci-Fi', createdAt: nowIso, updatedAt: nowIso },
        { id: 'lib-fantasy', name: 'Fantasy', createdAt: nowIso, updatedAt: nowIso },
      ])
      .run();

    seedBook(ctx, { id: 'b-default', title: 'Default Book', libraryId: defaultLib.id });
    seedBook(ctx, { id: 'b-scifi', title: 'Sci-Fi Book', libraryId: 'lib-scifi' });
    seedBook(ctx, { id: 'b-fantasy', title: 'Fantasy Book', libraryId: 'lib-fantasy' });

    const auth = {
      userId: reg.body.user.id,
      username: 'multilib',
      role: 'admin' as const,
      sessionId: reg.body.sessionId,
      permissions: {
        canAccessAllLibraries: true,
        canDownload: true,
        canAccessExplicit: true,
        allowedLibraryIds: null,
      },
    };

    const multiRules: SmartCollectionRules = {
      match: 'all',
      conditions: [{ field: 'status', operator: 'is', value: 'unread' }],
      sortBy: 'title',
      libraryIds: ['lib-scifi', 'lib-fantasy'],
    };
    expect(evaluateSmartCollection(ctx.deps, auth, multiRules).map((b) => b.id)).toEqual([
      'b-fantasy',
      'b-scifi',
    ]);

    const legacySingleRules: SmartCollectionRules = {
      match: 'all',
      conditions: [{ field: 'status', operator: 'is', value: 'unread' }],
      sortBy: 'title',
      libraryId: 'lib-scifi',
    };
    expect(evaluateSmartCollection(ctx.deps, auth, legacySingleRules).map((b) => b.id)).toEqual([
      'b-scifi',
    ]);
  });

  it('enforces next_in_series gating (earliest unread, one per series, no skipped/missing predecessors)', async () => {
    const ctx = makeCtx();
    const reg = await registerUser(ctx.app, 'seriesuser', 'Password123!');
    const userId = reg.body.user.id;
    const nowIso = new Date().toISOString();

    const auth = {
      userId,
      username: 'seriesuser',
      role: 'admin' as const,
      sessionId: reg.body.sessionId,
      permissions: {
        canAccessAllLibraries: true,
        canDownload: true,
        canAccessExplicit: true,
        allowedLibraryIds: null,
      },
    };

    // Series A (all unread): Book 1 (4.7) should win; Books 2 (4.9) & 3 (4.8) blocked
    seedBook(ctx, {
      id: 'a1',
      title: 'Series A #1',
      series: 'Alpha',
      seriesIndex: '1',
      rating: 4.7,
    });
    seedBook(ctx, {
      id: 'a2',
      title: 'Series A #2',
      series: 'Alpha',
      seriesIndex: '2',
      rating: 4.9,
    });
    seedBook(ctx, {
      id: 'a3',
      title: 'Series A #3',
      series: 'Alpha',
      seriesIndex: '3',
      rating: 4.8,
    });

    // Series B: Book 1 is unread and below 4.5; Book 2 is 4.9 -> NEITHER should appear
    seedBook(ctx, {
      id: 'b1',
      title: 'Series B #1',
      series: 'Beta',
      seriesIndex: '1',
      rating: 4.2,
    });
    seedBook(ctx, {
      id: 'b2',
      title: 'Series B #2',
      series: 'Beta',
      seriesIndex: '2',
      rating: 4.9,
    });

    // Series C: Book 1 is in_progress; Book 2 is unread (4.9) -> NEITHER should appear for unread
    seedBook(ctx, {
      id: 'c1',
      title: 'Series C #1',
      series: 'Gamma',
      seriesIndex: '1',
      rating: 4.8,
    });
    seedBook(ctx, {
      id: 'c2',
      title: 'Series C #2',
      series: 'Gamma',
      seriesIndex: '2',
      rating: 4.9,
    });
    ctx.deps.db
      .insert(progress)
      .values({
        userId,
        bookId: 'c1',
        trackId: 'trk-c1',
        positionSec: 1200,
        isFinished: false,
        finishedAt: null,
        serverUpdatedAt: nowIso,
        clientUpdatedAt: nowIso,
      })
      .run();

    // Series D: Book 1 is finished; Book 2 (4.6) & Book 3 (4.9) unread -> Book 2 wins
    seedBook(ctx, {
      id: 'd1',
      title: 'Series D #1',
      series: 'Delta',
      seriesIndex: '1',
      rating: 4.6,
    });
    seedBook(ctx, {
      id: 'd2',
      title: 'Series D #2',
      series: 'Delta',
      seriesIndex: '2',
      rating: 4.6,
    });
    seedBook(ctx, {
      id: 'd3',
      title: 'Series D #3',
      series: 'Delta',
      seriesIndex: '3',
      rating: 4.9,
    });
    ctx.deps.db
      .insert(progress)
      .values({
        userId,
        bookId: 'd1',
        trackId: 'trk-d1',
        positionSec: 36000,
        isFinished: true,
        finishedAt: nowIso,
        serverUpdatedAt: nowIso,
        clientUpdatedAt: nowIso,
      })
      .run();

    // Series E: Book 1 is MISSING from library; only Book 2 & 3 exist -> NEITHER should appear
    seedBook(ctx, {
      id: 'e2',
      title: 'Series E #2',
      series: 'Epsilon',
      seriesIndex: '2',
      rating: 4.9,
    });
    seedBook(ctx, {
      id: 'e3',
      title: 'Series E #3',
      series: 'Epsilon',
      seriesIndex: '3',
      rating: 4.8,
    });

    // Series F: Book 1 finished, Book 2 MISSING, Book 3 unread -> Book 3 blocked
    seedBook(ctx, {
      id: 'f1',
      title: 'Series F #1',
      series: 'Zeta',
      seriesIndex: '1',
      rating: 4.7,
    });
    seedBook(ctx, {
      id: 'f3',
      title: 'Series F #3',
      series: 'Zeta',
      seriesIndex: '3',
      rating: 4.9,
    });
    ctx.deps.db
      .insert(progress)
      .values({
        userId,
        bookId: 'f1',
        trackId: 'trk-f1',
        positionSec: 36000,
        isFinished: true,
        finishedAt: nowIso,
        serverUpdatedAt: nowIso,
        clientUpdatedAt: nowIso,
      })
      .run();

    // Series G: Prequel 0.5 and Novella 1.5 should not block mainline Book 1 / Book 2
    seedBook(ctx, {
      id: 'g05',
      title: 'Series G #0.5',
      series: 'Eta',
      seriesIndex: '0.5',
      rating: 4.9,
    });
    seedBook(ctx, {
      id: 'g1',
      title: 'Series G #1',
      series: 'Eta',
      seriesIndex: '1',
      rating: 4.65,
    });

    // Series H: Book 1 finished, no Book 2 in library, Novella 1.5 unread -> 1.5 is eligible
    seedBook(ctx, {
      id: 'h1',
      title: 'Series H #1',
      series: 'Theta',
      seriesIndex: '1',
      rating: 4.5,
    });
    seedBook(ctx, {
      id: 'h15',
      title: 'Series H #1.5',
      series: 'Theta',
      seriesIndex: '1.5',
      rating: 4.75,
    });
    ctx.deps.db
      .insert(progress)
      .values({
        userId,
        bookId: 'h1',
        trackId: 'trk-h1',
        positionSec: 36000,
        isFinished: true,
        finishedAt: nowIso,
        serverUpdatedAt: nowIso,
        clientUpdatedAt: nowIso,
      })
      .run();

    // Series I: Unnumbered series book should be excluded in next_in_series mode
    seedBook(ctx, {
      id: 'i-unnum',
      title: 'Series I Companion',
      series: 'Iota',
      seriesIndex: null,
      rating: 4.95,
    });

    // Standalone book passes through unaffected
    seedBook(ctx, { id: 'standalone', title: 'Standalone Gem', rating: 4.85 });

    const nextRules: SmartCollectionRules = {
      match: 'all',
      conditions: [
        { field: 'status', operator: 'is', value: 'unread' },
        { field: 'rating', operator: 'gte', numberValue: 4.5 },
      ],
      sortBy: 'rating_desc',
      seriesMode: 'next_in_series',
    };

    const nextIds = evaluateSmartCollection(ctx.deps, auth, nextRules).map((b) => b.id);
    expect(nextIds).toEqual(['standalone', 'h15', 'a1', 'g1', 'd2']);

    // Limit applies AFTER series gating (so top 3 returns 3 distinct entries, not 3 from one series)
    const limitedIds = evaluateSmartCollection(ctx.deps, auth, { ...nextRules, limit: 3 }).map(
      (b) => b.id
    );
    expect(limitedIds).toEqual(['standalone', 'h15', 'a1']);

    // Omitting seriesMode (default 'all') still returns all matching books across series
    const allIds = evaluateSmartCollection(ctx.deps, auth, {
      ...nextRules,
      seriesMode: undefined,
    }).map((b) => b.id);
    expect(allIds).toContain('a2');
    expect(allIds).toContain('e2');
    expect(allIds).toContain('i-unnum');
  });

  it('supports random sort order and applies limit after shuffling', async () => {
    const ctx = makeCtx();
    const reg = await registerUser(ctx.app, 'randuser', 'Password123!');
    const auth = {
      userId: reg.body.user.id,
      username: 'randuser',
      role: 'admin' as const,
      sessionId: reg.body.sessionId,
      permissions: {
        canAccessAllLibraries: true,
        canDownload: true,
        canAccessExplicit: true,
        allowedLibraryIds: null,
      },
    };

    const expectedIds: string[] = [];
    for (let i = 1; i <= 10; i += 1) {
      const id = `rand-${i}`;
      expectedIds.push(id);
      seedBook(ctx, { id, title: `Book ${String(i).padStart(2, '0')}` });
    }

    const randomRules: SmartCollectionRules = {
      match: 'all',
      conditions: [{ field: 'status', operator: 'is', value: 'unread' }],
      sortBy: 'random',
    };

    const seenOrders = new Set<string>();
    for (let run = 0; run < 10; run += 1) {
      const ids = evaluateSmartCollection(ctx.deps, auth, randomRules).map((b) => b.id);
      expect([...ids].sort()).toEqual([...expectedIds].sort());
      seenOrders.add(ids.join(','));
    }
    expect(seenOrders.size).toBeGreaterThan(1);

    const limitedIds = evaluateSmartCollection(ctx.deps, auth, { ...randomRules, limit: 4 }).map(
      (b) => b.id
    );
    expect(limitedIds).toHaveLength(4);
    expect(new Set(limitedIds).size).toBe(4);
  });

  it('ranks rating_desc using Bayesian weighted rating so low-vote 5.0 books do not beat well-reviewed hits', async () => {
    const ctx = makeCtx();
    const reg = await registerUser(ctx.app, 'bayesuser', 'Password123!');
    const auth = {
      userId: reg.body.user.id,
      username: 'bayesuser',
      role: 'admin' as const,
      sessionId: reg.body.sessionId,
      permissions: {
        canAccessAllLibraries: true,
        canDownload: true,
        canAccessExplicit: true,
        allowedLibraryIds: null,
      },
    };

    // Seed baseline library books so the calibrated Bayesian prior C reflects a typical ~4.3★ catalog
    seedBook(ctx, { id: 'base-1', title: 'Baseline 1', rating: 4.0, ratingCount: 150 });
    seedBook(ctx, { id: 'base-2', title: 'Baseline 2', rating: 4.1, ratingCount: 200 });
    seedBook(ctx, { id: 'base-3', title: 'Baseline 3', rating: 4.2, ratingCount: 100 });
    seedBook(ctx, { id: 'base-4', title: 'Baseline 4', rating: 3.9, ratingCount: 80 });
    seedBook(ctx, { id: 'base-5', title: 'Baseline 5', rating: 3.8, ratingCount: 120 });
    seedBook(ctx, { id: 'base-6', title: 'Baseline 6', rating: 3.7, ratingCount: 90 });

    seedBook(ctx, { id: 'few-votes', title: 'Five Star Obscure', rating: 5.0, ratingCount: 2 });
    seedBook(ctx, { id: 'popular-hit', title: 'Popular Classic', rating: 4.8, ratingCount: 5000 });
    seedBook(ctx, { id: 'solid-mid', title: 'Solid Book', rating: 4.6, ratingCount: 400 });
    seedBook(ctx, { id: 'no-count', title: 'No Count High', rating: 4.9, ratingCount: null });
    seedBook(ctx, { id: 'unrated', title: 'Unrated Book', rating: null, ratingCount: null });

    const rules: SmartCollectionRules = {
      match: 'all',
      conditions: [{ field: 'status', operator: 'is', value: 'unread' }],
      sortBy: 'rating_desc',
    };

    const orderedIds = evaluateSmartCollection(ctx.deps, auth, rules).map((b) => b.id);
    // Popular Classic (4.8 w/ 5000 votes) > Solid Book (4.6 w/ 400 votes) > Five Star Obscure (5.0 w/ 2 votes) > No Count (v=0 -> prior)
    expect(orderedIds.slice(0, 4)).toEqual(['popular-hit', 'solid-mid', 'few-votes', 'no-count']);
    expect(orderedIds[orderedIds.length - 1]).toBe('unrated');

    // Catalog Rating >= 4.4 condition also uses Bayesian weighted rating, so low-vote 5.0 and uncounted 4.9 are excluded even with random sort
    const filteredRules: SmartCollectionRules = {
      match: 'all',
      conditions: [
        { field: 'status', operator: 'is', value: 'unread' },
        { field: 'rating', operator: 'gte', numberValue: 4.4 },
      ],
      sortBy: 'random',
    };
    const filteredIds = evaluateSmartCollection(ctx.deps, auth, filteredRules)
      .map((b) => b.id)
      .sort();
    expect(filteredIds).toEqual(['popular-hit', 'solid-mid']);
  });
});
