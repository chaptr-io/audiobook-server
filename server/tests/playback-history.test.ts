import { afterEach, describe, expect, it } from 'bun:test';
import { books, libraries, libraryFolders, tracks } from '../src/db/schema';
import { generateId } from '../src/lib/crypto';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Playback History Routes', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('records, lists, and clears per-user playback position history for a book', async () => {
    ctx = createTestContext({ ALLOW_REGISTRATION: 'true' });
    const userA = await registerUser(ctx.app, 'hist_a', 'secretpass123');
    const userB = await registerUser(ctx.app, 'hist_b', 'secretpass123');

    const nowIso = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;

    const bookId = generateId();
    const trackId = generateId();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'History Book',
        relativePath: 'History Book',
        durationSec: 3600,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: trackId,
        bookId,
        folderId: folder.id,
        trackIndex: 0,
        title: 'Chapter 1',
        relativePath: 'History Book/01.mp3',
        filename: '01.mp3',
        sizeBytes: 1000,
        durationSec: 3600,
        mimeType: 'audio/mpeg',
        mtimeMs: Date.now(),
        fingerprint: 'fp-hist-1',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    // Record an entry for user A
    const postRes = await ctx.app.request(`/api/books/${bookId}/playback-history`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.body.accessToken}`,
      },
      body: JSON.stringify({
        trackId,
        positionSec: 120,
        reason: 'seek',
      }),
    });
    expect(postRes.status).toBe(200);

    // User A sees the entry
    const getA = await ctx.app.request(`/api/books/${bookId}/playback-history`, {
      headers: { Authorization: `Bearer ${userA.body.accessToken}` },
    });
    expect(getA.status).toBe(200);
    const bodyA = (await getA.json()) as { items: Array<{ positionSec: number; reason: string }> };
    expect(bodyA.items).toHaveLength(1);
    expect(bodyA.items[0]?.positionSec).toBe(120);

    // User B does not see User A's history
    const getB = await ctx.app.request(`/api/books/${bookId}/playback-history`, {
      headers: { Authorization: `Bearer ${userB.body.accessToken}` },
    });
    expect(getB.status).toBe(200);
    const bodyB = (await getB.json()) as { items: unknown[] };
    expect(bodyB.items).toHaveLength(0);

    // User A clears history
    const delRes = await ctx.app.request(`/api/books/${bookId}/playback-history`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userA.body.accessToken}` },
    });
    expect(delRes.status).toBe(200);

    const getAfter = await ctx.app.request(`/api/books/${bookId}/playback-history`, {
      headers: { Authorization: `Bearer ${userA.body.accessToken}` },
    });
    expect(((await getAfter.json()) as { items: unknown[] }).items).toHaveLength(0);
  });
});
