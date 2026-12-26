import { afterEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import {
  books,
  libraries,
  listeningSessions,
  progress,
  userHardcoverBooks,
  userHardcoverSettings,
} from '../db/schema';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';

describe('Wave 4 Hardcover sync service & route hardening', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  async function seedUserAndBook(opts?: {
    asin?: string | null;
    isbn?: string | null;
    durationSec?: number;
    positionSec?: number;
    isFinished?: boolean;
    finishedAt?: string | null;
  }) {
    const admin = await registerUser(ctx.app, 'alice', 'password1234', 'Web');
    const userId = admin.body.user.id;
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const bookId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: defaultLib.id,
        title: 'Dune',
        author: 'Frank Herbert',
        asin: opts?.asin ?? null,
        isbn: opts?.isbn ?? null,
        relativePath: 'Frank Herbert/Dune',
        durationSec: opts?.durationSec ?? 1000,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    ctx.deps.db
      .insert(progress)
      .values({
        userId,
        bookId,
        positionSec: opts?.positionSec ?? 250,
        isFinished: opts?.isFinished ?? false,
        finishedAt: opts?.finishedAt ?? null,
        clientUpdatedAt: nowIso,
        serverUpdatedAt: nowIso,
      })
      .run();

    return { userId, bookId, headers, libId: defaultLib.id };
  }

  test('enforces DNF skip, completed-read re-read insert, higher remote progress skip, started_at rules & edition format switch', async () => {
    ctx = createTestContext();
    const { userId, bookId, headers } = await seedUserAndBook({
      durationSec: 1000,
      positionSec: 250,
      isFinished: false,
    });

    // Record an earlier listening session to verify started_at on new read insert
    ctx.deps.db
      .insert(listeningSessions)
      .values({
        id: crypto.randomUUID(),
        userId,
        bookId,
        bookTitle: 'Dune',
        startedAt: '2025-03-14T10:00:00.000Z',
        endedAt: '2025-03-14T11:00:00.000Z',
        timeListeningSec: 3600,
        startPositionSec: 0,
        endPositionSec: 250,
        createdAt: '2025-03-14T11:00:00.000Z',
        updatedAt: '2025-03-14T11:00:00.000Z',
      })
      .run();

    let remoteUserBook: Record<string, unknown> | null = null;
    const mutations: Array<{ op: string; variables: Record<string, unknown> }> = [];
    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        query: string;
        variables?: Record<string, unknown>;
      };
      if (body.query.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 1, username: 'alice' }] } });
      }
      if (body.query.includes('GetUserBook')) {
        return Response.json({
          data: { me: [{ user_books: remoteUserBook ? [remoteUserBook] : [] }] },
        });
      }
      if (body.query.includes('InsertUserBookRead')) {
        mutations.push({ op: 'insert_read', variables: body.variables ?? {} });
        return Response.json({ data: { insert_user_book_read: { id: 901, error: null } } });
      }
      if (body.query.includes('UpdateUserBookRead')) {
        mutations.push({ op: 'update_read', variables: body.variables ?? {} });
        return Response.json({ data: { update_user_book_read: { id: 801, error: null } } });
      }
      if (body.query.includes('InsertUserBook')) {
        return Response.json({ data: { insert_user_book: { id: 700, error: null } } });
      }
      if (body.query.includes('UpdateUserBook')) {
        return Response.json({ data: { update_user_book: { id: 700, error: null } } });
      }
      return Response.json({ errors: [{ message: `Unexpected query: ${body.query}` }] });
    };

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ token: 'hc_tok_1', enabled: true, autoSync: true }),
    });
    await ctx.deps.hardcoverSync!.setManualMatch(userId, bookId, {
      hardcoverBookId: 1001,
      hardcoverEditionId: 2001,
      editionAudioSeconds: 1000,
    });

    // 1. DNF skips without force, overrides with force
    remoteUserBook = { id: 700, status_id: 5, edition_id: 2001, user_book_reads: [] };
    const dnfSkip = await ctx.deps.hardcoverSync!.syncBook(userId, bookId, { force: false });
    expect(dnfSkip.status).toBe('skipped');
    expect(dnfSkip.message).toContain('Did Not Finish');

    // 2. Completed remote read + unfinished local -> inserts NEW user_book_read (re-read) using earliest listening session date
    mutations.length = 0;
    remoteUserBook = {
      id: 700,
      status_id: 3,
      edition_id: 2001,
      user_book_reads: [
        {
          id: 800,
          edition_id: 2001,
          progress_seconds: 1000,
          started_at: '2024-01-01',
          finished_at: '2024-01-10',
        },
      ],
    };
    const reread = await ctx.deps.hardcoverSync!.syncBook(userId, bookId, { force: false });
    expect(reread.status).toBe('succeeded');
    expect(mutations).toHaveLength(1);
    expect(mutations[0]?.op).toBe('insert_read');
    expect((mutations[0]!.variables.userBookRead as Record<string, unknown>).started_at).toBe(
      '2025-03-14'
    );

    // 3. Higher remote progress skips without force
    mutations.length = 0;
    remoteUserBook = {
      id: 700,
      status_id: 2,
      edition_id: 2001,
      user_book_reads: [
        {
          id: 801,
          edition_id: 2001,
          progress_seconds: 800,
          started_at: '2025-03-01',
          finished_at: null,
        },
      ],
    };
    const aheadSkip = await ctx.deps.hardcoverSync!.syncBook(userId, bookId, {
      force: false,
      skipIfUnchanged: false,
    });
    expect(aheadSkip.status).toBe('skipped');
    expect(aheadSkip.message).toContain('further ahead');
    expect(mutations).toHaveLength(0);

    // 4. Force update omits started_at and clears opposite progressPages metric when switching from print -> audio
    remoteUserBook = {
      id: 700,
      status_id: 2,
      edition_id: 2001,
      user_book_reads: [
        {
          id: 801,
          edition_id: 9999,
          progress_pages: 150,
          started_at: '2025-03-01',
          finished_at: null,
        },
      ],
    };
    const forced = await ctx.deps.hardcoverSync!.syncBook(userId, bookId, { force: true });
    expect(forced.status).toBe('succeeded');
    expect(mutations).toHaveLength(1);
    expect(mutations[0]?.op).toBe('update_read');
    const updatedObj = mutations[0]?.variables.object as Record<string, unknown>;
    expect('started_at' in updatedObj).toBe(false);
    expect(updatedObj.progress_seconds).toBe(250);
    expect(updatedObj.progress_pages).toBeNull();
  });

  test('prefers ASIN over ISBN, enriches non-audio edition matches, clears stale manual slug/title, and heals stale remote IDs', async () => {
    ctx = createTestContext();
    const { userId, bookId, headers } = await seedUserAndBook({
      asin: 'B00AUDIO01',
      isbn: '9780441172719',
      durationSec: 3600,
      positionSec: 500,
    });

    let getBooksWithEditionsCalled = false;
    let firstUpdateFailed = false;
    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
      if (body.query.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 1, username: 'alice' }] } });
      }
      if (body.query.includes('EditionsByIdentifiers')) {
        return Response.json({
          data: {
            editions: [
              {
                id: 10,
                book_id: 50,
                title: 'Paperback',
                edition_format: 'Paperback',
                isbn_13: '9780441172719',
                book: { id: 50, title: 'Print First', slug: 'print-first' },
              },
              {
                id: 20,
                book_id: 60,
                title: 'Hardcover Only Entry',
                edition_format: 'Hardcover',
                asin: 'B00AUDIO01',
                book: { id: 60, title: 'ASIN Match', slug: 'asin-match' },
              },
            ],
          },
        });
      }
      if (body.query.includes('BooksWithEditions')) {
        getBooksWithEditionsCalled = true;
        return Response.json({
          data: {
            books: [
              {
                id: 60,
                title: 'ASIN Match',
                slug: 'asin-match',
                editions: [
                  {
                    id: 20,
                    book_id: 60,
                    edition_format: 'Hardcover',
                    asin: 'B00AUDIO01',
                    pages: 500,
                  },
                  {
                    id: 21,
                    book_id: 60,
                    edition_format: 'Audiobook',
                    audio_seconds: 3600,
                  },
                ],
              },
            ],
          },
        });
      }
      if (body.query.includes('GetUserBook')) {
        if (firstUpdateFailed) {
          return Response.json({ data: { me: [{ user_books: [] }] } });
        }
        return Response.json({
          data: { me: [{ user_books: [{ id: 777, status_id: 2, user_book_reads: [] }] }] },
        });
      }
      if (body.query.includes('UpdateUserBook')) {
        if (!firstUpdateFailed) {
          firstUpdateFailed = true;
          return Response.json({
            data: { update_user_book: { id: null, error: 'user_book not found' } },
          });
        }
        return Response.json({ data: { update_user_book: { id: 888, error: null } } });
      }
      if (body.query.includes('InsertUserBookRead')) {
        return Response.json({ data: { insert_user_book_read: { id: 999, error: null } } });
      }
      if (body.query.includes('InsertUserBook')) {
        return Response.json({ data: { insert_user_book: { id: 888, error: null } } });
      }
      return Response.json({ errors: [{ message: `Unexpected: ${body.query}` }] });
    };

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ token: 'hc_tok_1', enabled: true, autoSync: true }),
    });

    const synced = await ctx.deps.hardcoverSync!.syncBook(userId, bookId, { force: false });
    expect(synced.status).toBe('succeeded');
    expect(synced.mapping?.hardcoverBookId).toBe(60);
    expect(synced.mapping?.matchMethod).toBe('asin');
    expect(getBooksWithEditionsCalled).toBe(true);
    expect(firstUpdateFailed).toBe(true);

    const row = ctx.deps.db
      .select()
      .from(userHardcoverBooks)
      .where(eq(userHardcoverBooks.bookId, bookId))
      .get()!;
    expect(row.hardcoverUserBookId).toBe(888);

    // Changing manual match to a new hardcoverBookId clears stale slug/title
    const changed = await ctx.deps.hardcoverSync!.setManualMatch(userId, bookId, {
      hardcoverBookId: 999,
      hardcoverEditionId: null,
    });
    expect(changed.mapping?.hardcoverSlug).toBeNull();
    expect(changed.mapping?.hardcoverTitle).toBeNull();
  });

  test('detects undecryptable token, resets cached remote IDs on account switch, fails fast on auth error, and validates POST /test & /sync-all', async () => {
    ctx = createTestContext();
    const { userId, bookId, headers } = await seedUserAndBook({
      durationSec: 1000,
      positionSec: 500,
    });
    const book2Id = crypto.randomUUID();
    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values({
        id: book2Id,
        libraryId: defaultLib.id,
        title: 'Dune Messiah',
        author: 'Frank Herbert',
        relativePath: 'Frank Herbert/Dune Messiah',
        durationSec: 1000,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(progress)
      .values({
        userId,
        bookId: book2Id,
        positionSec: 500,
        isFinished: false,
        clientUpdatedAt: nowIso,
        serverUpdatedAt: nowIso,
      })
      .run();

    let currentRemoteUser = 1;
    let rejectAuth = false;
    let searchCalls = 0;
    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
      if (body.query.includes('HardcoverMe')) {
        return Response.json({
          data: { me: [{ id: currentRemoteUser, username: `user${currentRemoteUser}` }] },
        });
      }
      if (rejectAuth) {
        return new Response('Unauthorized', { status: 401 });
      }
      searchCalls++;
      return Response.json({ data: { search: { results: { hits: [] } } } });
    };

    // Route input validation
    const badTest = await ctx.app.request('/api/hardcover/test', {
      method: 'POST',
      headers,
      body: JSON.stringify({ token: 12345 }),
    });
    expect(badTest.status).toBe(400);

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ token: 'hc_tok_1', enabled: true, autoSync: true }),
    });

    const badForce = await ctx.app.request('/api/hardcover/sync-all', {
      method: 'POST',
      headers,
      body: JSON.stringify({ force: 'false' }),
    });
    expect(badForce.status).toBe(400);

    // Account switch resets cached remote IDs
    await ctx.deps.hardcoverSync!.setManualMatch(userId, bookId, { hardcoverBookId: 50 });
    ctx.deps.db
      .update(userHardcoverBooks)
      .set({ hardcoverUserBookId: 123, hardcoverReadId: 456, lastSyncedAt: nowIso })
      .where(eq(userHardcoverBooks.bookId, bookId))
      .run();

    currentRemoteUser = 2;
    await ctx.deps.hardcoverSync!.updateSettings(userId, { token: 'hc_tok_2' });
    const resetRow = ctx.deps.db
      .select()
      .from(userHardcoverBooks)
      .where(eq(userHardcoverBooks.bookId, bookId))
      .get()!;
    expect(resetRow.hardcoverUserBookId).toBeNull();
    expect(resetRow.hardcoverReadId).toBeNull();
    expect(resetRow.lastSyncedAt).toBeNull();

    // Fail fast on auth error in syncAllBooksForUser
    rejectAuth = true;
    const bulkRes = await ctx.deps.hardcoverSync!.syncAllBooksForUser(userId, { force: true });
    expect(bulkRes.failedCount).toBe(1);
    expect(searchCalls).toBe(0);

    // Undecryptable stored token reports hasToken: false with reconnect message
    ctx.deps.db
      .update(userHardcoverSettings)
      .set({ encryptedToken: 'corrupted-ciphertext', lastError: null })
      .where(eq(userHardcoverSettings.userId, userId))
      .run();
    const corruptSettings = ctx.deps.hardcoverSync!.getSettings(userId);
    expect(corruptSettings.hasToken).toBe(false);
    expect(corruptSettings.lastError).toMatch(/could not be decrypted/i);
  });

  test('scheduleProgressSync preserves milestone force timer and updateSettings cancels pending timers on autoSync disable', async () => {
    ctx = createTestContext();
    const { userId, bookId, headers } = await seedUserAndBook({
      durationSec: 1000,
      positionSec: 1000,
      isFinished: true,
    });

    const syncCalls: Array<{ force?: boolean }> = [];
    const origSync = ctx.deps.hardcoverSync!.syncBook.bind(ctx.deps.hardcoverSync!);
    ctx.deps.hardcoverSync!.syncBook = async (u, b, opts) => {
      syncCalls.push({ force: opts?.force });
      return { status: 'skipped', message: 'mocked', mapping: null };
    };

    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
      if (body.query.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 1, username: 'alice' }] } });
      }
      return Response.json({ data: {} });
    };

    try {
      await ctx.app.request('/api/hardcover/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ token: 'hc_tok_1', enabled: true, autoSync: true }),
      });

      // Milestone tick schedules force: true, followed by normal tick -> must keep force: true
      ctx.deps.hardcoverSync!.scheduleProgressSync(userId, bookId, {
        overallPositionSec: 1000,
        isFinished: true,
        finishedAt: new Date().toISOString(),
        wasFinished: false,
        durationSec: 1000,
      });
      ctx.deps.hardcoverSync!.scheduleProgressSync(userId, bookId, {
        overallPositionSec: 500,
        isFinished: false,
        finishedAt: null,
        wasFinished: false,
        durationSec: 1000,
      });
      await new Promise((r) => setTimeout(r, 30));
      expect(syncCalls).toHaveLength(1);
      expect(syncCalls[0]?.force).toBe(true);

      // Disabling autoSync cancels pending timer before it fires
      syncCalls.length = 0;
      ctx.deps.hardcoverSync!.scheduleProgressSync(userId, bookId, {
        overallPositionSec: 1000,
        isFinished: true,
        finishedAt: new Date().toISOString(),
        wasFinished: false,
        durationSec: 1000,
      });
      await ctx.deps.hardcoverSync!.updateSettings(userId, { autoSync: false });
      await new Promise((r) => setTimeout(r, 30));
      expect(syncCalls).toHaveLength(0);
    } finally {
      ctx.deps.hardcoverSync!.syncBook = origSync;
    }
  });

  test('adopts auto-created read on first sync instead of inserting a duplicate', async () => {
    ctx = createTestContext();
    const { userId, bookId, headers } = await seedUserAndBook({
      durationSec: 1000,
      positionSec: 300,
      isFinished: false,
    });

    let insertedUserBook = false;
    const ops: Array<{ op: string; variables: Record<string, unknown> }> = [];

    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        query: string;
        variables?: Record<string, unknown>;
      };
      if (body.query.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 1, username: 'alice' }] } });
      }
      if (body.query.includes('GetUserBook')) {
        ops.push({ op: 'getUserBook', variables: body.variables ?? {} });
        if (!insertedUserBook) {
          return Response.json({ data: { me: [{ user_books: [] }] } });
        }
        // Simulate Hardcover auto-creating a read when insert_user_book ran
        return Response.json({
          data: {
            me: [
              {
                user_books: [
                  {
                    id: 700,
                    status_id: 2,
                    edition_id: 202,
                    rating: null,
                    user_book_reads: [
                      {
                        id: 850,
                        edition_id: 202,
                        progress_seconds: null,
                        progress_pages: null,
                        started_at: '2026-12-19',
                        finished_at: null,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        });
      }
      if (body.query.includes('InsertUserBook(')) {
        insertedUserBook = true;
        ops.push({ op: 'insertUserBook', variables: body.variables ?? {} });
        return Response.json({ data: { insert_user_book: { id: 700, error: null } } });
      }
      if (body.query.includes('UpdateUserBookRead')) {
        ops.push({ op: 'updateUserBookRead', variables: body.variables ?? {} });
        return Response.json({ data: { update_user_book_read: { id: 850, error: null } } });
      }
      if (body.query.includes('InsertUserBookRead')) {
        ops.push({ op: 'insertUserBookRead', variables: body.variables ?? {} });
        return Response.json({ data: { insert_user_book_read: { id: 999, error: null } } });
      }
      return Response.json({ data: {} });
    };

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ token: 'hc_tok_1', enabled: true, autoSync: false }),
    });

    ctx.deps.db
      .insert(userHardcoverBooks)
      .values({
        id: 'hc-map-auto-read',
        userId,
        bookId,
        hardcoverBookId: 101,
        hardcoverEditionId: 202,
        editionAudioSeconds: 1000,
        matchMethod: 'manual',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .run();

    const res = await ctx.deps.hardcoverSync!.syncBook(userId, bookId, { force: true });
    expect(res.status).toBe('succeeded');
    expect(ops.map((o) => o.op)).toEqual([
      'getUserBook',
      'insertUserBook',
      'getUserBook',
      'updateUserBookRead',
    ]);
    const updateRead = ops.find((o) => o.op === 'updateUserBookRead');
    expect(updateRead?.variables.id).toBe(850);
    expect((updateRead?.variables.object as Record<string, unknown>)?.started_at).toMatch(
      /^\d{4}-\d{2}-\d{2}$/
    );
  });

  test('updates existing read before transitioning user_book status to READ when finishing', async () => {
    ctx = createTestContext();
    const { userId, bookId, headers } = await seedUserAndBook({
      durationSec: 1000,
      positionSec: 1000,
      isFinished: true,
    });

    const ops: string[] = [];

    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { query: string };
      if (body.query.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 1, username: 'alice' }] } });
      }
      if (body.query.includes('GetUserBook')) {
        return Response.json({
          data: {
            me: [
              {
                user_books: [
                  {
                    id: 700,
                    status_id: 2,
                    edition_id: 202,
                    rating: null,
                    user_book_reads: [
                      {
                        id: 801,
                        edition_id: 202,
                        progress_seconds: 500,
                        progress_pages: null,
                        started_at: '2026-12-06',
                        finished_at: null,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        });
      }
      if (body.query.includes('UpdateUserBookRead')) {
        ops.push('updateUserBookRead');
        return Response.json({ data: { update_user_book_read: { id: 801, error: null } } });
      }
      if (body.query.includes('UpdateUserBook(')) {
        ops.push('updateUserBook');
        return Response.json({ data: { update_user_book: { id: 700, error: null } } });
      }
      return Response.json({ data: {} });
    };

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ token: 'hc_tok_1', enabled: true, autoSync: false }),
    });

    ctx.deps.db
      .insert(userHardcoverBooks)
      .values({
        id: 'hc-map-finish-order',
        userId,
        bookId,
        hardcoverBookId: 101,
        hardcoverEditionId: 202,
        editionAudioSeconds: 1000,
        hardcoverUserBookId: 700,
        hardcoverReadId: 801,
        matchMethod: 'manual',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .run();

    const res = await ctx.deps.hardcoverSync!.syncBook(userId, bookId, { force: true });
    expect(res.status).toBe('succeeded');
    expect(ops).toEqual(['updateUserBookRead', 'updateUserBook']);
  });

  test('treats restarting a server-finished book >24h later as a new re-read, and within 24h as undoing the finish', async () => {
    ctx = createTestContext();
    const { userId, bookId, headers } = await seedUserAndBook({
      durationSec: 1000,
      positionSec: 150,
      isFinished: false,
    });

    const ops: Array<{ op: string; variables: Record<string, unknown> }> = [];
    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        query: string;
        variables?: Record<string, unknown>;
      };
      if (body.query.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 1, username: 'alice' }] } });
      }
      if (body.query.includes('GetUserBook')) {
        return Response.json({
          data: {
            me: [
              {
                user_books: [
                  {
                    id: 700,
                    status_id: 3,
                    edition_id: 202,
                    rating: null,
                    user_book_reads: [
                      {
                        id: 801,
                        edition_id: 202,
                        progress_seconds: 1000,
                        progress_pages: null,
                        started_at: '2026-12-01',
                        finished_at: '2026-12-05',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        });
      }
      if (body.query.includes('UpdateUserBook(')) {
        ops.push({ op: 'updateUserBook', variables: body.variables ?? {} });
        return Response.json({ data: { update_user_book: { id: 700, error: null } } });
      }
      if (body.query.includes('UpdateUserBookRead')) {
        ops.push({ op: 'updateUserBookRead', variables: body.variables ?? {} });
        return Response.json({ data: { update_user_book_read: { id: 801, error: null } } });
      }
      if (body.query.includes('InsertUserBookRead')) {
        ops.push({ op: 'insertUserBookRead', variables: body.variables ?? {} });
        return Response.json({ data: { insert_user_book_read: { id: 902, error: null } } });
      }
      return Response.json({ data: {} });
    };

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ token: 'hc_tok_1', enabled: true, autoSync: false }),
    });

    // 1. Finished 2 hours ago -> undoes finish (updates existing read 801)
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    ctx.deps.db
      .insert(userHardcoverBooks)
      .values({
        id: 'hc-map-reread-24h',
        userId,
        bookId,
        hardcoverBookId: 101,
        hardcoverEditionId: 202,
        editionAudioSeconds: 1000,
        hardcoverUserBookId: 700,
        hardcoverReadId: 801,
        lastSyncedFinished: true,
        lastSyncedAt: twoHoursAgo,
        matchMethod: 'manual',
        createdAt: twoHoursAgo,
        updatedAt: twoHoursAgo,
      })
      .run();

    const undoRes = await ctx.deps.hardcoverSync!.syncBook(userId, bookId, { force: true });
    expect(undoRes.status).toBe('succeeded');
    expect(ops.map((o) => o.op)).toEqual(['updateUserBookRead', 'updateUserBook']);
    expect(ops[0]?.variables.id).toBe(801);

    // 2. Finished 48 hours ago -> creates a new re-read (insertUserBookRead, does not overwrite 801)
    ops.length = 0;
    const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    ctx.deps.db
      .update(userHardcoverBooks)
      .set({ lastSyncedFinished: true, lastSyncedAt: twoDaysAgo })
      .where(eq(userHardcoverBooks.id, 'hc-map-reread-24h'))
      .run();

    const rereadRes = await ctx.deps.hardcoverSync!.syncBook(userId, bookId, { force: true });
    expect(rereadRes.status).toBe('succeeded');
    expect(ops.map((o) => o.op)).toEqual(['updateUserBook', 'insertUserBookRead']);
  });

  test('syncBookRatingToHardcover uses injected fetchFn, derives CURRENTLY_READING for unfinished books, and isHardcoverSyncUpToDate detects rating/review drift', async () => {
    const { isHardcoverSyncUpToDate } = await import('./hardcover-sync');
    ctx = createTestContext();
    const { userId, bookId, headers } = await seedUserAndBook({
      positionSec: 250,
      isFinished: false,
    });
    const now = new Date().toISOString();

    let capturedStatusId: number | undefined;
    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        query?: string;
        variables?: Record<string, unknown>;
      };
      const q = body.query ?? '';
      if (q.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 1, username: 'alice' }] } });
      }
      if (q.includes('GetUserBook')) {
        return Response.json({ data: { me: [{ user_books: [] }] } });
      }
      if (q.includes('InsertUserBook')) {
        const obj = body.variables?.object as { status_id?: number } | undefined;
        capturedStatusId = obj?.status_id;
        return Response.json({ data: { insert_user_book: { id: 555, error: null } } });
      }
      return Response.json({ errors: [{ message: `Unexpected query: ${q}` }] });
    };

    const settingsRes = await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        token: 'hc_tok_rating',
        enabled: true,
        autoSync: false,
        syncReviews: true,
      }),
    });
    expect(settingsRes.status).toBe(200);

    ctx.deps.db
      .insert(userHardcoverBooks)
      .values({
        id: 'hc-map-rating-1',
        userId,
        bookId,
        hardcoverBookId: 303,
        hardcoverEditionId: 404,
        hardcoverUserBookId: null,
        matchMethod: 'manual',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    await ctx.deps.hardcoverSync!.syncBookRatingToHardcover(userId, bookId, {
      rating: 4.5,
      review: 'Great narration!',
    });

    // Must NOT mark an in-progress book as READ (3); must use CURRENTLY_READING (2)
    expect(capturedStatusId).toBe(2);

    const updated = ctx.deps.db
      .select()
      .from(userHardcoverBooks)
      .where(eq(userHardcoverBooks.id, 'hc-map-rating-1'))
      .get();
    expect(updated?.hardcoverUserBookId).toBe(555);
    expect(updated?.lastSyncedRating).toBe(4.5);
    expect(updated?.lastSyncedReview).toBe('Great narration!');

    // isHardcoverSyncUpToDate must return false when rating or review drifted
    expect(
      isHardcoverSyncUpToDate(
        {
          lastSyncedAt: now,
          lastError: null,
          lastSyncedPositionSec: 1000,
          lastSyncedFinished: true,
          lastSyncedRating: 4.5,
          lastSyncedReview: 'Old review',
        },
        {
          overallPositionSec: 1000,
          isFinished: true,
          rating: 5,
          review: 'Old review',
          syncReviews: true,
        }
      )
    ).toBe(false);
    expect(
      isHardcoverSyncUpToDate(
        {
          lastSyncedAt: now,
          lastError: null,
          lastSyncedPositionSec: 1000,
          lastSyncedFinished: true,
          lastSyncedRating: 4.5,
          lastSyncedReview: 'Old review',
        },
        {
          overallPositionSec: 1000,
          isFinished: true,
          rating: 4.5,
          review: 'New review',
          syncReviews: true,
        }
      )
    ).toBe(false);
  });

  test('syncBookRatingToHardcover resolves cleanly without rejecting when service is shutting down', async () => {
    ctx = createTestContext();
    const { userId, bookId } = await seedUserAndBook({
      positionSec: 100,
      isFinished: false,
    });
    await ctx.deps.hardcoverSync!.shutdown();
    await expect(
      ctx.deps.hardcoverSync!.syncBookRatingToHardcover(userId, bookId, {
        rating: 5,
        review: 'Shutting down',
      })
    ).resolves.toBeUndefined();
  });
});
