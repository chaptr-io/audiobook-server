import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { bookSeries, books, libraries, libraryFolders, series } from '../src/db/schema';
import { generateId } from '../src/lib/crypto';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Series ignoreMissingReleased', () => {
  let ctx: TestContext;
  let seriesId: string;

  beforeEach(() => {
    ctx = createTestContext();
    const nowIso = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;
    seriesId = generateId();
    const bookId = generateId();

    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Ignored Saga',
        nameLower: 'ignored saga',
        description: null,
        audibleMissingCount: 2,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'Saga Book 1',
        author: 'Test Author',
        series: 'Ignored Saga',
        seriesIndex: '1',
        relativePath: 'saga-book-1',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    ctx.deps.db
      .insert(bookSeries)
      .values({
        bookId,
        seriesId,
        sequence: '1',
        position: 0,
      })
      .run();
  });

  afterEach(() => {
    ctx?.cleanup();
  });

  it('toggles ignoreMissingReleased via PATCH and persists in GET /series and GET /series/:id', async () => {
    const admin = await registerUser(ctx.app, 'admin');
    const authHeader = { Authorization: `Bearer ${admin.body.accessToken}` };

    // Default is false
    const initialDetail = await ctx.app.request(`/api/series/${seriesId}`, {
      headers: authHeader,
    });
    expect(initialDetail.status).toBe(200);
    const initialBody = (await initialDetail.json()) as { ignoreMissingReleased: boolean };
    expect(initialBody.ignoreMissingReleased).toBe(false);

    // Enable ignoreMissingReleased
    const patchRes = await ctx.app.request(`/api/series/${seriesId}`, {
      method: 'PATCH',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ignoreMissingReleased: true }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      id: string;
      name: string;
      ignoreMissingReleased: boolean;
    };
    expect(patchBody.ignoreMissingReleased).toBe(true);
    expect(patchBody.name).toBe('Ignored Saga');

    // Persisted in GET /api/series
    const listRes = await ctx.app.request('/api/series', { headers: authHeader });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; ignoreMissingReleased: boolean }>;
    };
    const found = listBody.items.find((s) => s.id === seriesId);
    expect(found?.ignoreMissingReleased).toBe(true);

    // Skipped in batch Audible check when it is the only series
    const batchRes = await ctx.app.request('/api/series/batch/check-audible', {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ region: 'us' }),
    });
    expect(batchRes.status).toBe(400);

    // Disable ignoreMissingReleased
    const unignoreRes = await ctx.app.request(`/api/series/${seriesId}`, {
      method: 'PATCH',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ignoreMissingReleased: false }),
    });
    expect(unignoreRes.status).toBe(200);
    const unignoreBody = (await unignoreRes.json()) as { ignoreMissingReleased: boolean };
    expect(unignoreBody.ignoreMissingReleased).toBe(false);
  });
});
