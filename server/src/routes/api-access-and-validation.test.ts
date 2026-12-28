import { afterEach, describe, expect, it } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import { authors, bookAuthors, books, libraries, listeningSessions, tracks } from '../db/schema';
import { generateId } from '../lib/crypto';
import { canAccessBook } from '../lib/permissions';

describe('REST API access control and request validation', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('blocks non-admin access to trashed books across canAccessBook and book/track/user-state routes', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');

    const now = new Date().toISOString();
    const libId = generateId();
    const bookId = generateId();
    const trackId = generateId();

    ctx.deps.db
      .insert(libraries)
      .values({
        id: libId,
        name: 'Main',
        displayOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        title: 'Trashed Book',
        relativePath: 'trashed-book',
        explicit: false,
        trashedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(tracks)
      .values({
        id: trackId,
        bookId,
        trackIndex: 0,
        filename: '01.mp3',
        relativePath: 'trashed-book/01.mp3',
        sizeBytes: 128,
        mtimeMs: Date.now(),
        durationSec: 60,
        mimeType: 'audio/mpeg',
        fingerprint: 'abc1234567890abcdef',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const userHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    expect(
      canAccessBook(
        {
          userId: listener.body.user.id,
          sessionId: 's1',
          username: 'listener',
          role: 'user',
          permissions: {
            canAccessAllLibraries: true,
            allowedLibraryIds: null,
            canDownload: true,
            canAccessExplicit: true,
          },
        },
        { libraryId: libId, explicit: false, missingAt: null, trashedAt: now }
      )
    ).toBe(false);

    // Book files, cover, stream, progress, bookmarks, ratings, stats should all return 404 for non-admin
    expect(
      (await ctx.app.request(`/api/books/${bookId}/files`, { headers: userHeaders })).status
    ).toBe(404);
    expect(
      (await ctx.app.request(`/api/books/${bookId}/cover`, { headers: userHeaders })).status
    ).toBe(404);
    expect(
      (await ctx.app.request(`/api/tracks/${trackId}/stream`, { headers: userHeaders })).status
    ).toBe(404);
    expect(
      (await ctx.app.request(`/api/books/${bookId}/bookmarks`, { headers: userHeaders })).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/books/${bookId}/progress`, {
          method: 'PUT',
          headers: { ...userHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ positionSec: 10 }),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await ctx.app.request(`/api/stats/sessions/${generateId()}`, {
          method: 'PUT',
          headers: { ...userHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId,
            startedAt: now,
            endedAt: now,
            timeListeningSec: 30,
            endPositionSec: 30,
            playbackRate: 1,
          }),
        })
      ).status
    ).toBe(404);

    // Admin can still access trashed book files endpoint
    expect(
      (await ctx.app.request(`/api/books/${bookId}/files`, { headers: adminHeaders })).status
    ).toBe(200);
  });

  it('enforces content restrictions on GET /api/authors/:id/image', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const restricted = await registerUser(ctx.app, 'restricted');

    const now = new Date().toISOString();
    const libId = generateId();
    const authorId = generateId();
    const bookId = generateId();

    ctx.deps.db
      .insert(libraries)
      .values({
        id: libId,
        name: 'Explicit Lib',
        displayOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Restrict user to no libraries
    await ctx.app.request(`/api/admin/users/${restricted.body.user.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ canAccessAllLibraries: false, allowedLibraryIds: [] }),
    });

    const imageFilename = `author-${authorId}.jpg`;
    writeFileSync(join(ctx.deps.config.coversDir, imageFilename), Buffer.from([0xff, 0xd8, 0xff]));

    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Hidden Author',
        nameLower: 'hidden author',
        imagePath: imageFilename,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        title: 'Hidden Book',
        relativePath: 'hidden-book',
        explicit: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db.insert(bookAuthors).values({ bookId, authorId, position: 0 }).run();

    const userRes = await ctx.app.request(`/api/authors/${authorId}/image`, {
      headers: { Authorization: `Bearer ${restricted.body.accessToken}` },
    });
    expect(userRes.status).toBe(404);

    const adminRes = await ctx.app.request(`/api/authors/${authorId}/image`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(adminRes.status).toBe(200);
  });

  it('validates bookId ownership on activity ingestion and derives bookTitle from DB', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const now = new Date().toISOString();
    const bookId = generateId();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'Real Book Title',
        relativePath: 'real-book',
        explicit: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Non-UUID bookId rejected with 400
    const badUuidRes = await ctx.app.request('/api/activity/playback-event', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${listener.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        event: 'play_started',
        bookId: 'not-a-uuid',
        bookTitle: 'Forged',
      }),
    });
    expect(badUuidRes.status).toBe(400);

    // Non-existent bookId rejected with 404
    const missingBookRes = await ctx.app.request('/api/activity/playback-event', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${listener.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        event: 'play_started',
        bookId: generateId(),
        bookTitle: 'Forged Title',
      }),
    });
    expect(missingBookRes.status).toBe(404);

    // Valid bookId records with real DB title, ignoring forged bookTitle
    const okRes = await ctx.app.request('/api/activity/playback-event', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${listener.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        event: 'play_started',
        bookId,
        bookTitle: 'Forged Title',
      }),
    });
    expect(okRes.status).toBe(201);

    const historyRes = await ctx.app.request('/api/admin/history?category=playback', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    const historyBody = (await historyRes.json()) as {
      entries: Array<{ targetLabel: string; summary: string }>;
    };
    expect(historyBody.entries[0]?.targetLabel).toBe('Real Book Title');
    expect(historyBody.entries[0]?.summary).toContain('Real Book Title');
    expect(historyBody.entries[0]?.summary).not.toContain('Forged Title');
  });

  it('returns 404 on cross-user listening session UUID collision and 409 on duplicate admin user email', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const userA = await registerUser(ctx.app, 'usera');
    const userB = await registerUser(ctx.app, 'userb');
    const now = new Date().toISOString();
    const bookId = generateId();
    const sessionId = generateId();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'Shared Book',
        relativePath: 'shared-book',
        explicit: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(listeningSessions)
      .values({
        id: sessionId,
        userId: userA.body.user.id,
        bookId,
        bookTitle: 'Shared Book',
        startedAt: now,
        endedAt: now,
        timeListeningSec: 120,
        endPositionSec: 120,
        playbackRate: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // User B trying to overwrite User A's session UUID gets 404 (not 403 existence leak)
    const collisionRes = await ctx.app.request(`/api/stats/sessions/${sessionId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${userB.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookId,
        startedAt: now,
        endedAt: now,
        timeListeningSec: 10,
        endPositionSec: 10,
        playbackRate: 1,
      }),
    });
    expect(collisionRes.status).toBe(404);

    // Duplicate email on PATCH /api/admin/users/:id returns 409 Conflict
    const setEmailA = await ctx.app.request(`/api/admin/users/${userA.body.user.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: 'dup@example.com' }),
    });
    expect(setEmailA.status).toBe(200);

    const dupEmailB = await ctx.app.request(`/api/admin/users/${userB.body.user.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: 'dup@example.com' }),
    });
    expect(dupEmailB.status).toBe(409);
  });

  it('validates batch/convert bookIds, accepts both permanent and delete_files on batch/delete/start, and emits rate-limit + Location headers + OpenAPI docs', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Rate-limit headers emitted on public & auth endpoints
    const statusRes = await ctx.app.request('/api/auth/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers.get('X-RateLimit-Limit')).toBeTruthy();
    expect(statusRes.headers.get('X-RateLimit-Remaining')).toBeTruthy();
    expect(statusRes.headers.get('X-RateLimit-Reset')).toBeTruthy();

    // Location header on 201 Created (collections)
    const collRes = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Favorites' }),
    });
    expect(collRes.status).toBe(201);
    const collBody = (await collRes.json()) as { collection: { id: string } };
    expect(collRes.headers.get('Location')).toBe(`/api/collections/${collBody.collection.id}`);

    // batch/convert rejects non-UUID bookIds with 400
    const badConvert = await ctx.app.request('/api/books/batch/convert', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bookIds: ['not-a-uuid'], format: 'opus' }),
    });
    expect(badConvert.status).toBe(400);

    // Missing Content-Type on OpenAPI JSON route returns 415 instead of 500
    const missingContentType = await ctx.app.request('/api/books/batch/convert', {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      body: JSON.stringify({ bookIds: [generateId()], format: 'opus' }),
    });
    expect(missingContentType.status).toBe(415);
    const missingCtBody = (await missingContentType.json()) as { error?: string };
    expect(missingCtBody.error).toContain('Unsupported Media Type');

    // batch/delete/start accepts 'permanent' (normalized to delete_files)
    const delStart = await ctx.app.request('/api/books/batch/delete/start', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bookIds: [generateId()], mode: 'permanent' }),
    });
    expect(delStart.status).toBe(202);

    // GET /api/user-data/export rejects unknown categories with 400
    const badExport = await ctx.app.request('/api/user-data/export?categories=invalid_cat', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(badExport.status).toBe(400);

    // Optional pagination on GET /api/admin/users
    await registerUser(ctx.app, 'seconduser');
    const pagedUsersRes = await ctx.app.request('/api/admin/users?limit=1&offset=0', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(pagedUsersRes.status).toBe(200);
    const pagedUsers = (await pagedUsersRes.json()) as { users: unknown[]; total: number };
    expect(pagedUsers.users).toHaveLength(1);
    expect(pagedUsers.total).toBe(2);

    // OpenAPI spec includes newly converted routes & package version
    const specRes = await ctx.app.request('/api/openapi.json');
    expect(specRes.status).toBe(200);
    const spec = (await specRes.json()) as {
      info: { version: string };
      paths: Record<string, unknown>;
    };
    expect(spec.info.version).not.toBe('0.1.0');
    expect(spec.paths['/api/books/{id}/versions']).toBeDefined();
    expect(spec.paths['/api/books/batch/convert']).toBeDefined();
    expect(spec.paths['/api/admin/logs/download']).toBeDefined();
    expect(spec.paths['/api/admin/recycle-bin/versions']).toBeDefined();
    expect(spec.paths['/api/user-data/assets/book-cover/{bookId}']).toBeDefined();
    expect(spec.paths['/api/auth/saved-accounts/{userId}']).toBeDefined();
    expect(spec.paths['/api/authors/{id}/audible-missing/refresh']).toBeDefined();
    expect(spec.paths['/api/series/{id}/audible-missing/refresh']).toBeDefined();
    expect(spec.paths['/api/books/{id}/metadata-sources/refresh']).toBeDefined();
  });

  it('keeps GET /api/authors/:id/audible-missing read-only and persists cache on POST /refresh (admin only)', async () => {
    const fetchFn: typeof fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      const isLaterPage = /[?&]page=[1-9]/.test(url);
      return new Response(
        JSON.stringify({
          products: isLaterPage
            ? []
            : [
                {
                  asin: 'B0TESTAUTH1',
                  title: 'Missing Author Book',
                  authors: [{ name: 'Test Author' }],
                  release_date: '2024-01-15',
                  runtime_length_min: 600,
                  language: 'english',
                },
              ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    ctx = createTestContext();
    ctx.deps.fetchFn = fetchFn;
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const now = new Date().toISOString();
    const authorId = generateId();
    const bookId = generateId();

    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Test Author',
        nameLower: 'test author',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'Owned Author Book',
        relativePath: 'owned-author-book',
        explicit: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db.insert(bookAuthors).values({ bookId, authorId, position: 0 }).run();

    // Non-admin gets 403 on POST /refresh
    const forbiddenRes = await ctx.app.request(
      `/api/authors/${authorId}/audible-missing/refresh?region=us`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${listener.body.accessToken}` },
      }
    );
    expect(forbiddenRes.status).toBe(403);

    // Admin GET is read-only (does not persist audibleCheckedAt)
    const getRes = await ctx.app.request(`/api/authors/${authorId}/audible-missing?region=us`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(getRes.status).toBe(200);
    const authorAfterGet = ctx.deps.db
      .select()
      .from(authors)
      .all()
      .find((a) => a.id === authorId);
    expect(authorAfterGet?.audibleCheckedAt).toBeNull();

    // Admin POST /refresh persists audibleCheckedAt and audibleMissingCount
    const postRes = await ctx.app.request(
      `/api/authors/${authorId}/audible-missing/refresh?region=us`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(postRes.status).toBe(200);
    const authorAfterPost = ctx.deps.db
      .select()
      .from(authors)
      .all()
      .find((a) => a.id === authorId);
    expect(authorAfterPost?.audibleCheckedAt).toBeTruthy();
    expect(authorAfterPost?.audibleMissingCount).toBeGreaterThanOrEqual(1);
  });
});
