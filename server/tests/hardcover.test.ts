import { afterEach, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { books, libraries, userHardcoverBooks, userHardcoverSettings } from '../src/db/schema';
import { isHardcoverSyncUpToDate } from '../src/services/hardcover-sync';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

function createMockHardcoverFetch() {
  const calls: Array<{ query: string; variables?: Record<string, unknown> }> = [];
  let nextUserBookId = 500;
  let nextReadId = 900;

  const fetchFn = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      query: string;
      variables?: Record<string, unknown>;
    };
    calls.push(body);

    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';
    if (auth !== 'Bearer hc_valid_token') {
      return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
    }

    if (body.query.includes('HardcoverMe')) {
      return Response.json({ data: { me: [{ id: 77, username: 'bookworm' }] } });
    }

    if (body.query.includes('EditionsByIdentifiers')) {
      return Response.json({
        data: {
          editions: [
            {
              id: 2001,
              book_id: 1001,
              title: 'Dune (Audiobook)',
              edition_format: 'Audiobook',
              isbn_10: null,
              isbn_13: '9780441172719',
              asin: 'B000R93D4Y',
              audio_seconds: 3600,
              pages: null,
              book: {
                id: 1001,
                title: 'Dune',
                slug: 'dune',
                release_year: 1965,
                cached_contributors: [{ author: { name: 'Frank Herbert' } }],
                image: { url: 'https://hardcover.app/dune.jpg' },
              },
            },
          ],
        },
      });
    }

    if (body.query.includes('SearchHardcoverBooks')) {
      return Response.json({
        data: {
          search: {
            results: {
              hits: [
                {
                  document: {
                    id: 1002,
                    title: 'Project Hail Mary',
                    slug: 'project-hail-mary',
                    author_names: ['Andy Weir'],
                    release_year: 2021,
                    image: { url: 'https://hardcover.app/phm.jpg' },
                  },
                },
              ],
            },
          },
        },
      });
    }

    if (body.query.includes('BooksWithEditions')) {
      return Response.json({
        data: {
          books: [
            {
              id: 1002,
              title: 'Project Hail Mary',
              slug: 'project-hail-mary',
              release_year: 2021,
              cached_contributors: [{ author: { name: 'Andy Weir' } }],
              image: { url: 'https://hardcover.app/phm.jpg' },
              editions: [
                {
                  id: 2002,
                  book_id: 1002,
                  title: 'Audiobook',
                  edition_format: 'Audiobook',
                  isbn_10: null,
                  isbn_13: null,
                  asin: null,
                  audio_seconds: 57600,
                  pages: null,
                },
              ],
            },
          ],
        },
      });
    }

    if (body.query.includes('GetUserBook')) {
      return Response.json({ data: { me: [{ user_books: [] }] } });
    }

    if (body.query.includes('InsertUserBookRead')) {
      return Response.json({ data: { insert_user_book_read: { id: ++nextReadId, error: null } } });
    }

    if (body.query.includes('UpdateUserBookRead')) {
      return Response.json({
        data: {
          update_user_book_read: {
            id: Number(body.variables?.id ?? nextReadId),
            error: null,
          },
        },
      });
    }

    if (body.query.includes('InsertUserBook')) {
      return Response.json({ data: { insert_user_book: { id: ++nextUserBookId, error: null } } });
    }

    if (body.query.includes('UpdateUserBook')) {
      return Response.json({
        data: {
          update_user_book: {
            id: Number(body.variables?.id ?? nextUserBookId),
            error: null,
          },
        },
      });
    }

    return Response.json({ errors: [{ message: `Unhandled mock query: ${body.query}` }] });
  };

  return { fetchFn, calls };
}

describe('Hardcover Progress & Status Sync API', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('encrypts tokens at rest, never returns raw tokens, syncs books, and isolates per-user batch jobs', async () => {
    ctx = createTestContext();
    const mock = createMockHardcoverFetch();
    ctx.deps.fetchFn = mock.fetchFn;

    const admin = await registerUser(ctx.app, 'alice', 'password1234', 'Web');
    const userB = await registerUser(ctx.app, 'bob', 'password1234', 'Web');

    const aliceHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const bobHeaders = {
      Authorization: `Bearer ${userB.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Seed two books
    await createMp3Fixture(join(ctx.audiobooksDir, 'Dune.mp3'), {
      durationSec: 100,
      title: 'Dune',
      artist: 'Frank Herbert',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'ProjectHailMary.mp3'), {
      durationSec: 100,
      title: 'Project Hail Mary',
      artist: 'Andy Weir',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: aliceHeaders });
    const listRes = await ctx.app.request('/api/books', { headers: aliceHeaders });
    const listJson = (await listRes.json()) as { items: Array<{ id: string; title: string }> };
    const dune = listJson.items.find((b) => b.title === 'Dune')!;
    const phm = listJson.items.find((b) => b.title === 'Project Hail Mary')!;

    // Set ASIN on Dune for identifier match; leave PHM without ASIN/ISBN to test title+author fallback
    ctx.deps.db.update(books).set({ asin: 'B000R93D4Y' }).where(eq(books.id, dune.id)).run();

    // 1. Test invalid token
    const badTest = await ctx.app.request('/api/hardcover/test', {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({ token: 'hc_bad_token' }),
    });
    expect(badTest.status).toBe(200);
    expect(((await badTest.json()) as { ok: boolean }).ok).toBe(false);

    // 2. Save valid token & verify encryption at rest and no token leak
    const saveRes = await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers: aliceHeaders,
      body: JSON.stringify({ token: 'Bearer hc_valid_token', enabled: true, autoSync: true }),
    });
    expect(saveRes.status).toBe(200);
    const savedText = await saveRes.text();
    expect(savedText).not.toContain('hc_valid_token');
    const saved = JSON.parse(savedText) as {
      hasToken: boolean;
      hardcoverUsername: string;
      enabled: boolean;
    };
    expect(saved.hasToken).toBe(true);
    expect(saved.hardcoverUsername).toBe('bookworm');
    expect(saved.enabled).toBe(true);

    const dbRow = ctx.deps.db
      .select()
      .from(userHardcoverSettings)
      .where(eq(userHardcoverSettings.userId, admin.body.user.id))
      .get();
    expect(dbRow?.encryptedToken).toBeTruthy();
    expect(dbRow?.encryptedToken).not.toContain('hc_valid_token');

    // Bob's settings remain isolated
    const bobSettings = (await (
      await ctx.app.request('/api/hardcover/settings', { headers: bobHeaders })
    ).json()) as { hasToken: boolean };
    expect(bobSettings.hasToken).toBe(false);

    // 3. Record progress on Dune (50%) and sync directly -> matches via ASIN
    await ctx.app.request(`/api/books/${dune.id}/progress`, {
      method: 'PUT',
      headers: aliceHeaders,
      body: JSON.stringify({ positionSec: 50, isFinished: false }),
    });

    const syncDune = await ctx.app.request(`/api/hardcover/books/${dune.id}/sync`, {
      method: 'POST',
      headers: aliceHeaders,
    });
    expect(syncDune.status).toBe(200);
    const syncDuneJson = (await syncDune.json()) as {
      status: string;
      mapping: { hardcoverBookId: number; matchMethod: string; hardcoverUrl: string };
    };
    expect(syncDuneJson.status).toBe('succeeded');
    expect(syncDuneJson.mapping.hardcoverBookId).toBe(1001);
    expect(syncDuneJson.mapping.matchMethod).toBe('asin');
    expect(syncDuneJson.mapping.hardcoverUrl).toBe('https://hardcover.app/books/dune');

    // 4. Mark PHM finished -> bulk sync matches via strict Title+Author fallback
    await ctx.app.request(`/api/books/${phm.id}/progress`, {
      method: 'PUT',
      headers: aliceHeaders,
      body: JSON.stringify({ positionSec: 100, isFinished: true }),
    });

    const syncAllRes = await ctx.app.request('/api/hardcover/sync-all', {
      method: 'POST',
      headers: aliceHeaders,
    });
    expect(syncAllRes.status).toBe(202);
    const { jobId } = (await syncAllRes.json()) as { jobId: string };
    expect(jobId).toBeTruthy();

    const finishedJob = await ctx.deps.batchJobs.waitForJob(jobId);
    expect(finishedJob?.status).toBe('completed');
    // Dune was already synced at 50s in step 3 -> skipped; PHM is newly finished -> synced!
    expect(finishedJob?.succeededCount).toBe(1);
    expect(finishedJob?.skippedCount).toBe(1);
    expect(finishedJob?.ownerUserId).toBe(admin.body.user.id);

    // 4b. Running sync-all again with no changes makes ZERO Hardcover API calls
    const callsBeforeRepeat = mock.calls.length;
    const repeatRes = await ctx.app.request('/api/hardcover/sync-all', {
      method: 'POST',
      headers: aliceHeaders,
    });
    expect(repeatRes.status).toBe(202);
    const repeatJob = await ctx.deps.batchJobs.waitForJob(
      ((await repeatRes.json()) as { jobId: string }).jobId
    );
    expect(repeatJob?.status).toBe('completed');
    expect(repeatJob?.succeededCount).toBe(0);
    expect(repeatJob?.skippedCount).toBe(2);
    expect(mock.calls.length).toBe(callsBeforeRepeat);

    // 4c. Running sync-all with { force: true } re-syncs both unchanged books
    const forceRes = await ctx.app.request('/api/hardcover/sync-all', {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({ force: true }),
    });
    expect(forceRes.status).toBe(202);
    const forceJob = await ctx.deps.batchJobs.waitForJob(
      ((await forceRes.json()) as { jobId: string }).jobId
    );
    expect(forceJob?.status).toBe('completed');
    expect(forceJob?.succeededCount).toBe(2);
    expect(forceJob?.skippedCount).toBe(0);
    expect(mock.calls.length).toBeGreaterThan(callsBeforeRepeat);

    // Bob cannot see Alice's hardcover_sync job
    const bobJobRes = await ctx.app.request(`/api/books/batch/jobs/${jobId}`, {
      headers: bobHeaders,
    });
    expect(bobJobRes.status).toBe(403);

    // 5. Manual search, match override, and unlink
    const searchRes = await ctx.app.request('/api/hardcover/search?q=Project+Hail+Mary', {
      headers: aliceHeaders,
    });
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as { items: Array<{ id: number }> };
    expect(searchJson.items[0]?.id).toBe(1002);

    const unlinkRes = await ctx.app.request(`/api/hardcover/books/${dune.id}/match`, {
      method: 'DELETE',
      headers: aliceHeaders,
    });
    expect(unlinkRes.status).toBe(200);
    expect(((await unlinkRes.json()) as { removed: boolean }).removed).toBe(true);
  });

  it('isHardcoverSyncUpToDate accurately detects unchanged vs dirty progress', () => {
    const base = {
      lastSyncedAt: '2026-12-06T00:00:00.000Z',
      lastError: null,
      lastSyncedPositionSec: 120,
      lastSyncedFinished: false,
    };

    expect(isHardcoverSyncUpToDate(base, { overallPositionSec: 125, isFinished: false })).toBe(
      true
    );
    expect(isHardcoverSyncUpToDate(base, { overallPositionSec: 136, isFinished: false })).toBe(
      false
    );
    expect(isHardcoverSyncUpToDate(base, { overallPositionSec: 120, isFinished: true })).toBe(
      false
    );
    expect(
      isHardcoverSyncUpToDate(
        { ...base, lastError: 'network error' },
        { overallPositionSec: 120, isFinished: false }
      )
    ).toBe(false);
    expect(
      isHardcoverSyncUpToDate(
        { ...base, lastSyncedAt: null },
        { overallPositionSec: 120, isFinished: false }
      )
    ).toBe(false);
    expect(
      isHardcoverSyncUpToDate(
        { ...base, lastSyncedFinished: true },
        { overallPositionSec: 999, isFinished: true }
      )
    ).toBe(true);
  });

  it('auto-corrects spaced author initials (e.g. "B. V. Larson" -> "B.V. Larson") for auto-match and manual search', async () => {
    ctx = createTestContext();
    const searchQueriesSent: string[] = [];

    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        query: string;
        variables?: Record<string, unknown>;
      };

      if (body.query.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 88, username: 'scifi_fan' }] } });
      }

      if (body.query.includes('SearchHardcoverBooks')) {
        const q = String(body.variables?.query ?? '');
        searchQueriesSent.push(q);
        // Simulate Hardcover Typesense failing on "B. V. Larson" and matching "B.V. Larson" or title-only
        if (q === 'Steel World B.V. Larson' || q === 'Steel World') {
          return Response.json({
            data: {
              search: {
                results: {
                  hits: [
                    {
                      document: {
                        id: 3001,
                        title: 'Steel World',
                        slug: 'steel-world',
                        author_names: ['B.V. Larson'],
                        release_year: 2013,
                      },
                    },
                  ],
                },
              },
            },
          });
        }
        // Fallback test book: only matches on title-only fallback
        if (q === 'Machine World') {
          return Response.json({
            data: {
              search: {
                results: {
                  hits: [
                    {
                      document: {
                        id: 3002,
                        title: 'Machine World',
                        slug: 'machine-world',
                        author_names: ['B.V. Larson'],
                        release_year: 2016,
                      },
                    },
                  ],
                },
              },
            },
          });
        }
        return Response.json({
          data: {
            search: {
              results: {
                hits: [
                  {
                    document: {
                      id: 9999,
                      title: 'World Antique Spot Globe: Encyclopedic Handbook',
                      slug: 'world-antique-spot-globe',
                      author_names: ['Steen B. Böcher'],
                      release_year: 1974,
                    },
                  },
                ],
              },
            },
          },
        });
      }

      if (body.query.includes('BooksWithEditions')) {
        const ids = (body.variables?.ids as number[]) ?? [];
        const catalog: Record<number, Record<string, unknown>> = {
          3001: {
            id: 3001,
            title: 'Steel World',
            slug: 'steel-world',
            release_year: 2013,
            cached_contributors: [{ author: { name: 'B.V. Larson' } }],
            editions: [
              {
                id: 4001,
                book_id: 3001,
                title: 'Steel World',
                edition_format: 'Audible',
                asin: 'B00GBC0GB4',
                audio_seconds: 43620,
              },
            ],
          },
          3002: {
            id: 3002,
            title: 'Machine World',
            slug: 'machine-world',
            release_year: 2016,
            cached_contributors: [{ author: { name: 'B.V. Larson' } }],
            editions: [
              {
                id: 4002,
                book_id: 3002,
                title: 'Machine World',
                edition_format: 'Audible',
                audio_seconds: 41000,
              },
            ],
          },
        };
        return Response.json({
          data: { books: ids.map((id) => catalog[id]).filter(Boolean) },
        });
      }

      if (body.query.includes('GetUserBook')) {
        return Response.json({ data: { me: [{ user_books: [] }] } });
      }
      if (body.query.includes('InsertUserBookRead')) {
        return Response.json({ data: { insert_user_book_read: { id: 701, error: null } } });
      }
      if (body.query.includes('InsertUserBook')) {
        return Response.json({ data: { insert_user_book: { id: 601, error: null } } });
      }
      return Response.json({ errors: [{ message: `Unhandled query: ${body.query}` }] });
    };

    const admin = await registerUser(ctx.app, 'alice', 'password1234', 'Web');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'SteelWorld.mp3'), {
      durationSec: 100,
      title: 'Steel World',
      artist: 'B. V. Larson',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'MachineWorld.mp3'), {
      durationSec: 100,
      title: 'Machine World',
      artist: 'B. V. Larson',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });
    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const steelWorld = listJson.items.find((b) => b.title === 'Steel World')!;
    const machineWorld = listJson.items.find((b) => b.title === 'Machine World')!;

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ token: 'hc_valid_token', enabled: true, autoSync: true }),
    });

    // 1. Manual search with spaced initials normalizes to "Steel World B.V. Larson"
    const searchRes = await ctx.app.request('/api/hardcover/search?q=Steel+World+B.+V.+Larson', {
      headers,
    });
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      items: Array<{ id: number; title: string }>;
    };
    expect(searchJson.items[0]?.id).toBe(3001);
    expect(searchQueriesSent).toContain('Steel World B.V. Larson');

    // 2. Auto-match succeeds on first query with normalized initials for Steel World
    await ctx.app.request(`/api/books/${steelWorld.id}/progress`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ positionSec: 50, isFinished: false }),
    });
    const syncSteel = await ctx.app.request(`/api/hardcover/books/${steelWorld.id}/sync`, {
      method: 'POST',
      headers,
    });
    const syncSteelJson = (await syncSteel.json()) as {
      status: string;
      mapping: { hardcoverBookId: number; matchMethod: string };
    };
    expect(syncSteelJson.status).toBe('succeeded');
    expect(syncSteelJson.mapping.hardcoverBookId).toBe(3001);
    expect(syncSteelJson.mapping.matchMethod).toBe('title_author');

    // 3. Auto-match falls back to title-only and still strictly verifies author for Machine World
    await ctx.app.request(`/api/books/${machineWorld.id}/progress`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ positionSec: 50, isFinished: false }),
    });
    const syncMachine = await ctx.app.request(`/api/hardcover/books/${machineWorld.id}/sync`, {
      method: 'POST',
      headers,
    });
    const syncMachineJson = (await syncMachine.json()) as {
      status: string;
      mapping: { hardcoverBookId: number; matchMethod: string };
    };
    expect(syncMachineJson.status).toBe('succeeded');
    expect(syncMachineJson.mapping.hardcoverBookId).toBe(3002);
    expect(searchQueriesSent).toContain('Machine World B.V. Larson');
    expect(searchQueriesSent).toContain('Machine World Larson');
    expect(searchQueriesSent).toContain('Machine World');
  });

  it('emits granular per-step stages during bulk Hardcover sync', async () => {
    const mock = createMockHardcoverFetch();
    ctx = createTestContext();
    ctx.deps.fetchFn = mock.fetchFn;
    const admin = await registerUser(ctx.app, 'admin', 'password1234', 'Web');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'ProjectHailMary.mp3'), {
      durationSec: 120,
      title: 'Project Hail Mary',
      artist: 'Andy Weir',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });
    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const book = listJson.items[0]!;

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ token: 'hc_valid_token', enabled: true, autoSync: false }),
    });
    await ctx.app.request(`/api/books/${book.id}/progress`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ positionSec: 60, isFinished: false }),
    });

    const stages: string[] = [];
    const summary = await ctx.deps.hardcoverSync!.syncAllBooksForUser(admin.body.user.id, {
      onProgress: (update) => {
        stages.push(update.stage);
      },
    });

    expect(summary.succeededCount).toBe(1);
    expect(stages.some((s) => s.includes('Searching Hardcover'))).toBe(true);
    expect(stages.some((s) => s.includes('Loading Hardcover editions'))).toBe(true);
    expect(stages.some((s) => s.includes('Checking Hardcover shelf'))).toBe(true);
    expect(stages.some((s) => s.includes('Updating Hardcover status'))).toBe(true);
    expect(stages.some((s) => s.includes('Updating reading progress'))).toBe(true);
  });

  it('defaults minProgressPercent to 5 and minMatchConfidence to 0.85, and respects custom minMatchConfidence during auto-match', async () => {
    const mock = createMockHardcoverFetch();
    ctx = createTestContext();
    ctx.deps.fetchFn = mock.fetchFn;
    const admin = await registerUser(ctx.app, 'admin', 'password1234', 'Web');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Defaults before any settings row exists
    const initialSettings = (await (
      await ctx.app.request('/api/hardcover/settings', { headers })
    ).json()) as { minProgressPercent: number; minMatchConfidence: number };
    expect(initialSettings.minProgressPercent).toBe(5);
    expect(initialSettings.minMatchConfidence).toBe(0.85);

    // Save token without overriding thresholds -> defaults persist
    const saved = (await (
      await ctx.app.request('/api/hardcover/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ token: 'hc_valid_token', enabled: true, autoSync: false }),
      })
    ).json()) as { minProgressPercent: number; minMatchConfidence: number };
    expect(saved.minProgressPercent).toBe(5);
    expect(saved.minMatchConfidence).toBe(0.85);

    // Out-of-range minMatchConfidence is rejected by validation
    const invalidRes = await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ minMatchConfidence: 1.5 }),
    });
    expect(invalidRes.status).toBe(400);

    // Seed a book with a leading word variation ("The Project Hail Mary" vs "Project Hail Mary")
    // so scoreBookMatch uses Jaccard (3/4 = 0.75 -> 0.805, below 0.85 default, above 0.75)
    await createMp3Fixture(join(ctx.audiobooksDir, 'ProjectHailMaryAlt.mp3'), {
      durationSec: 120,
      title: 'The Project Hail Mary',
      artist: 'Andy Weir',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });
    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const book = listJson.items[0]!;

    await ctx.app.request(`/api/books/${book.id}/progress`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ positionSec: 60, isFinished: false }),
    });

    // At default 0.85 confidence, auto-match skips the low-confidence candidate
    const skippedRes = await ctx.deps.hardcoverSync!.syncBook(admin.body.user.id, book.id, {
      force: true,
    });
    expect(skippedRes.status).toBe('skipped');
    expect(skippedRes.mapping).toBeNull();

    // Lowering minMatchConfidence to 0.75 allows auto-match to link and sync
    const lowered = (await (
      await ctx.app.request('/api/hardcover/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ minMatchConfidence: 0.75 }),
      })
    ).json()) as { minMatchConfidence: number };
    expect(lowered.minMatchConfidence).toBe(0.75);

    const matchedRes = await ctx.deps.hardcoverSync!.syncBook(admin.body.user.id, book.id, {
      force: true,
    });
    expect(matchedRes.status).toBe('succeeded');
    expect(matchedRes.mapping?.hardcoverBookId).toBe(1002);
  });

  it('enforces trashedAt in book routes and excludes revoked-library/explicit books from syncAllBooksForUser', async () => {
    ctx = createTestContext();
    const mock = createMockHardcoverFetch();
    ctx.deps.fetchFn = mock.fetchFn;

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

    const now = new Date().toISOString();
    const libA = '00000000-0000-4000-8000-00000000aa10';
    const libB = '00000000-0000-4000-8000-00000000bb20';
    ctx.deps.db
      .insert(libraries)
      .values([
        { id: libA, name: 'Allowed', createdAt: now, updatedAt: now },
        { id: libB, name: 'Revoked', createdAt: now, updatedAt: now },
      ])
      .run();

    const allowedBookId = '00000000-0000-4000-8000-0000000000a1';
    const revokedBookId = '00000000-0000-4000-8000-0000000000b2';
    const explicitBookId = '00000000-0000-4000-8000-0000000000c3';
    const trashedBookId = '00000000-0000-4000-8000-0000000000d4';
    ctx.deps.db
      .insert(books)
      .values([
        {
          id: allowedBookId,
          libraryId: libA,
          title: 'Dune',
          author: 'Frank Herbert',
          asin: 'B00B7NPRY8',
          durationSec: 1000,
          relativePath: 'dune',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: revokedBookId,
          libraryId: libB,
          title: 'Project Hail Mary',
          author: 'Andy Weir',
          asin: 'B08G9PRS1K',
          durationSec: 1000,
          relativePath: 'phm',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: explicitBookId,
          libraryId: libA,
          title: 'Explicit Novel',
          author: 'Author X',
          durationSec: 1000,
          explicit: true,
          relativePath: 'exp',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: trashedBookId,
          libraryId: libA,
          title: 'Trashed Novel',
          author: 'Author T',
          durationSec: 1000,
          trashedAt: now,
          relativePath: 'trashed',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // Seed progress for listener on all three non-trashed books while still unrestricted
    for (const id of [allowedBookId, revokedBookId, explicitBookId]) {
      const pRes = await ctx.app.request(`/api/books/${id}/progress`, {
        method: 'PUT',
        headers: listenerHeaders,
        body: JSON.stringify({ positionSec: 500, isFinished: false }),
      });
      expect(pRes.status).toBe(200);
    }

    // Revoke libB and explicit access for listener
    const patchRes = await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        canAccessAllLibraries: false,
        canAccessExplicit: false,
        allowedLibraryIds: [libA],
      }),
    });
    expect(patchRes.status).toBe(200);

    // Non-admin cannot access Hardcover status for trashed book
    const trashedGet = await ctx.app.request(`/api/hardcover/books/${trashedBookId}`, {
      headers: listenerHeaders,
    });
    expect(trashedGet.status).toBe(404);

    // Connect Hardcover for listener and run sync-all
    const putRes = await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers: listenerHeaders,
      body: JSON.stringify({ token: 'hc_valid_token', enabled: true, autoSync: true }),
    });
    expect(putRes.status).toBe(200);

    const syncRes = await ctx.deps.hardcoverSync!.syncAllBooksForUser(listener.body.user.id, {
      force: true,
    });
    expect(syncRes.totalBooks).toBe(1);
    expect(syncRes.succeededCount).toBe(1);

    // Defense-in-depth: direct syncBook skips revoked and explicit books
    const directRevoked = await ctx.deps.hardcoverSync!.syncBook(
      listener.body.user.id,
      revokedBookId,
      { force: true }
    );
    expect(directRevoked.status).toBe('skipped');
  });

  it('recovers merged/deleted Hardcover book ID via canonical_id even for manual matches', async () => {
    ctx = createTestContext();
    const updatedUserBookIds: number[] = [];

    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        query: string;
        variables?: Record<string, unknown>;
      };

      if (body.query.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 91, username: 'reader' }] } });
      }

      if (body.query.includes('GetUserBook')) {
        const bookId = Number(body.variables?.bookId);
        if (bookId === 9001) {
          // Stale merged ID returns no user_book
          return Response.json({ data: { me: [{ user_books: [] }] } });
        }
        if (bookId === 9002) {
          // Canonical book already exists on user's Hardcover shelf as Read + 5.0 rating
          return Response.json({
            data: {
              me: [
                {
                  user_books: [
                    {
                      id: 777,
                      status_id: 3,
                      edition_id: 4002,
                      rating: 5,
                      review_raw: null,
                      user_book_reads: [
                        {
                          id: 888,
                          edition_id: 4002,
                          progress_seconds: 3600,
                          progress_pages: null,
                          started_at: '2026-01-01',
                          finished_at: '2026-01-02',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          });
        }
      }

      if (body.query.includes('InsertUserBook')) {
        const obj = body.variables?.object as { book_id?: number } | undefined;
        if (obj?.book_id === 9001) {
          return Response.json({
            data: {
              insert_user_book: {
                id: null,
                error: "We weren't able to find that book. Was it deleted?",
              },
            },
          });
        }
      }

      if (body.query.includes('BookCanonicalId')) {
        expect(body.variables?.bookId).toBe(9001);
        return Response.json({
          data: { books_by_pk: { id: 9001, canonical_id: 9002 } },
        });
      }

      if (body.query.includes('BooksWithEditions')) {
        expect(body.variables?.ids).toEqual([9002]);
        return Response.json({
          data: {
            books: [
              {
                id: 9002,
                title: 'Home World',
                slug: 'home-world',
                release_year: 2016,
                cached_contributors: [{ author: { name: 'B.V. Larson' } }],
                editions: [
                  {
                    id: 4002,
                    book_id: 9002,
                    title: 'Home World (Audiobook)',
                    edition_format: 'Audiobook',
                    asin: 'B01E9FHNEM',
                    audio_seconds: 46500,
                    pages: null,
                  },
                ],
              },
            ],
          },
        });
      }

      if (body.query.includes('UpdateUserBookRead')) {
        return Response.json({
          data: { update_user_book_read: { id: Number(body.variables?.id), error: null } },
        });
      }

      if (body.query.includes('UpdateUserBook')) {
        const id = Number(body.variables?.id);
        updatedUserBookIds.push(id);
        return Response.json({
          data: { update_user_book: { id, error: null } },
        });
      }

      return Response.json({ errors: [{ message: `Unhandled query: ${body.query}` }] });
    };

    const admin = await registerUser(ctx.app, 'alice', 'password1234', 'Web');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'HomeWorld.mp3'), {
      durationSec: 120,
      title: 'Home World',
      artist: 'B. V. Larson',
    });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });
    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string }>;
    };
    const bookId = listJson.items[0]!.id;
    ctx.deps.db.update(books).set({ asin: 'B01E9FHNEM' }).where(eq(books.id, bookId)).run();

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ token: 'hc_valid_token', enabled: true, autoSync: false }),
    });
    await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ positionSec: 120, isFinished: true }),
    });

    // Seed a manual mapping pointing to the stale merged Hardcover book ID 9001
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(userHardcoverBooks)
      .values({
        id: 'hc-map-canonical-test',
        userId: admin.body.user.id,
        bookId,
        hardcoverBookId: 9001,
        hardcoverEditionId: 4001,
        hardcoverSlug: 'home-world-undying-mercenaries-book-6',
        hardcoverTitle: 'Home World: Undying Mercenaries, Book 6',
        matchMethod: 'manual',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const syncRes = await ctx.app.request(`/api/hardcover/books/${bookId}/sync`, {
      method: 'POST',
      headers,
    });
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      status: string;
      mapping: {
        hardcoverBookId: number;
        hardcoverEditionId: number | null;
        hardcoverTitle: string | null;
        hardcoverSlug: string | null;
        matchMethod: string;
        lastError: string | null;
      };
    };
    expect(syncJson.status).toBe('succeeded');
    expect(syncJson.mapping.hardcoverBookId).toBe(9002);
    expect(syncJson.mapping.hardcoverEditionId).toBe(4002);
    expect(syncJson.mapping.hardcoverTitle).toBe('Home World');
    expect(syncJson.mapping.hardcoverSlug).toBe('home-world');
    expect(syncJson.mapping.matchMethod).toBe('manual');
    expect(syncJson.mapping.lastError).toBeNull();
    // Found and updated the existing Read shelf entry on the canonical book
    expect(updatedUserBookIds).toEqual([777]);
  });

  it('auto-rematches auto-linked books when canonical_id is unavailable, but protects manual matches', async () => {
    ctx = createTestContext();
    let searchCalls = 0;

    ctx.deps.fetchFn = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        query: string;
        variables?: Record<string, unknown>;
      };

      if (body.query.includes('HardcoverMe')) {
        return Response.json({ data: { me: [{ id: 92, username: 'reader2' }] } });
      }

      if (body.query.includes('GetUserBook')) {
        return Response.json({ data: { me: [{ user_books: [] }] } });
      }

      if (body.query.includes('InsertUserBookRead')) {
        return Response.json({ data: { insert_user_book_read: { id: 991, error: null } } });
      }

      if (body.query.includes('InsertUserBook')) {
        const obj = body.variables?.object as { book_id?: number } | undefined;
        if (obj?.book_id === 8001 || obj?.book_id === 8101) {
          return Response.json({
            data: {
              insert_user_book: {
                id: null,
                error: "We weren't able to find that book. Was it deleted?",
              },
            },
          });
        }
        return Response.json({ data: { insert_user_book: { id: 601, error: null } } });
      }

      if (body.query.includes('BookCanonicalId')) {
        // Simulate Hardcover hiding merged/deleted rows from books_by_pk
        return Response.json({ data: { books_by_pk: null } });
      }

      if (body.query.includes('SearchHardcoverBooks')) {
        searchCalls++;
        return Response.json({
          data: {
            search: {
              results: {
                hits: [
                  {
                    document: {
                      id: 8002,
                      title: 'Home World',
                      slug: 'home-world',
                      author_names: ['B.V. Larson'],
                      release_year: 2016,
                    },
                  },
                ],
              },
            },
          },
        });
      }

      if (body.query.includes('BooksWithEditions')) {
        return Response.json({
          data: {
            books: [
              {
                id: 8002,
                title: 'Home World',
                slug: 'home-world',
                release_year: 2016,
                cached_contributors: [{ author: { name: 'B.V. Larson' } }],
                editions: [
                  {
                    id: 5002,
                    book_id: 8002,
                    title: 'Audiobook',
                    edition_format: 'Audiobook',
                    audio_seconds: 46500,
                    pages: null,
                  },
                ],
              },
            ],
          },
        });
      }

      return Response.json({ errors: [{ message: `Unhandled query: ${body.query}` }] });
    };

    const admin = await registerUser(ctx.app, 'alice', 'password1234', 'Web');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'HomeWorldAuto.mp3'), {
      durationSec: 120,
      title: 'Home World',
      artist: 'B. V. Larson',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'ManualBook.mp3'), {
      durationSec: 120,
      title: 'Manual Book',
      artist: 'Some Author',
    });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers });
    const listJson = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const autoBook = listJson.items.find((b) => b.title === 'Home World')!;
    const manualBook = listJson.items.find((b) => b.title === 'Manual Book')!;

    await ctx.app.request('/api/hardcover/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ token: 'hc_valid_token', enabled: true, autoSync: false }),
    });

    for (const id of [autoBook.id, manualBook.id]) {
      await ctx.app.request(`/api/books/${id}/progress`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ positionSec: 120, isFinished: true }),
      });
    }

    const now = new Date().toISOString();
    ctx.deps.db
      .insert(userHardcoverBooks)
      .values([
        {
          id: 'hc-map-auto-deleted',
          userId: admin.body.user.id,
          bookId: autoBook.id,
          hardcoverBookId: 8001,
          hardcoverSlug: 'home-world-old',
          hardcoverTitle: 'Home World: Undying Mercenaries, Book 6',
          matchMethod: 'title_author',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'hc-map-manual-deleted',
          userId: admin.body.user.id,
          bookId: manualBook.id,
          hardcoverBookId: 8101,
          hardcoverSlug: 'manual-book-old',
          hardcoverTitle: 'Manual Book (Old)',
          matchMethod: 'manual',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // 1. Auto-matched book recovers via strict auto-rematch when books_by_pk is null
    const autoRes = await ctx.app.request(`/api/hardcover/books/${autoBook.id}/sync`, {
      method: 'POST',
      headers,
    });
    expect(autoRes.status).toBe(200);
    const autoJson = (await autoRes.json()) as {
      status: string;
      mapping: { hardcoverBookId: number; hardcoverTitle: string | null; lastError: string | null };
    };
    expect(autoJson.status).toBe('succeeded');
    expect(autoJson.mapping.hardcoverBookId).toBe(8002);
    expect(autoJson.mapping.hardcoverTitle).toBe('Home World');
    expect(autoJson.mapping.lastError).toBeNull();
    expect(searchCalls).toBeGreaterThan(0);

    // 2. Manual match does NOT fall back to heuristic search and reports an actionable message
    const searchCallsBeforeManual = searchCalls;
    const manualRes = await ctx.app.request(`/api/hardcover/books/${manualBook.id}/sync`, {
      method: 'POST',
      headers,
    });
    expect(manualRes.status).toBe(200);
    const manualJson = (await manualRes.json()) as {
      status: string;
      message: string;
      mapping: { hardcoverBookId: number; lastError: string | null };
    };
    expect(manualJson.status).toBe('failed');
    expect(manualJson.message).toContain('Change match');
    expect(manualJson.mapping.hardcoverBookId).toBe(8101);
    expect(manualJson.mapping.lastError).toContain('Change match');
    expect(searchCalls).toBe(searchCallsBeforeManual);
  });
});
