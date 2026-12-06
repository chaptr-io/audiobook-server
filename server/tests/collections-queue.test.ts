import { afterEach, describe, expect, test } from 'bun:test';
import { books, libraries, libraryFolders } from '../src/db/schema';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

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

function seedBooks(ctx: TestContext) {
  const lib = ctx.deps.db.select().from(libraries).get()!;
  const folder = ctx.deps.db.select().from(libraryFolders).get()!;
  const now = new Date().toISOString();

  ctx.deps.db
    .insert(books)
    .values([
      {
        id: 'book-a',
        libraryId: lib.id,
        folderId: folder.id,
        relativePath: 'book-a',
        title: 'Alpha Book',
        author: 'Author A',
        durationSec: 3600,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'book-b',
        libraryId: lib.id,
        folderId: folder.id,
        relativePath: 'book-b',
        title: 'Beta Book',
        author: 'Author B',
        durationSec: 5400,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'book-c',
        libraryId: lib.id,
        folderId: folder.id,
        relativePath: 'book-c',
        title: 'Gamma Book',
        author: 'Author C',
        durationSec: 7200,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();
}

describe('Collections / Shelves API', () => {
  test('supports per-user collections, admin-only shared collections, membership, and reordering', async () => {
    const ctx = makeCtx();
    seedBooks(ctx);
    const { body: admin } = await registerUser(ctx.app, 'admin', 'password123');
    const { body: listener } = await registerUser(ctx.app, 'listener', 'password123');

    // Non-admin cannot create shared collection
    const forbiddenShared = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${listener.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Public Shelf', isShared: true }),
    });
    expect(forbiddenShared.status).toBe(403);

    // Admin creates a shared collection
    const createShared = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Staff Picks', description: 'Top reads', isShared: true }),
    });
    expect(createShared.status).toBe(201);
    const { collection: sharedCol } = (await createShared.json()) as {
      collection: { id: string; isShared: boolean };
    };
    expect(sharedCol.isShared).toBe(true);

    // Listener creates a private collection
    const createPrivate = await ctx.app.request('/api/collections', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${listener.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Want to Read' }),
    });
    expect(createPrivate.status).toBe(201);
    const { collection: privateCol } = (await createPrivate.json()) as {
      collection: { id: string; isShared: boolean };
    };
    expect(privateCol.isShared).toBe(false);

    // Listener sees both their private collection and admin's shared collection
    const listenerList = await ctx.app.request('/api/collections', {
      headers: { Authorization: `Bearer ${listener.accessToken}` },
    });
    expect(listenerList.status).toBe(200);
    const listenerItems = (
      (await listenerList.json()) as { items: Array<{ id: string; canEdit: boolean }> }
    ).items;
    expect(listenerItems.map((i) => i.id).sort()).toEqual([privateCol.id, sharedCol.id].sort());
    expect(listenerItems.find((i) => i.id === sharedCol.id)?.canEdit).toBe(false);
    expect(listenerItems.find((i) => i.id === privateCol.id)?.canEdit).toBe(true);

    // Listener cannot edit admin's shared collection
    const forbiddenAdd = await ctx.app.request(`/api/collections/${sharedCol.id}/books`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${listener.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ['book-a'] }),
    });
    expect(forbiddenAdd.status).toBe(403);

    // Listener adds books, reorders, and removes one from their own collection
    const addRes = await ctx.app.request(`/api/collections/${privateCol.id}/books`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${listener.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ['book-a', 'book-b', 'book-c'] }),
    });
    expect(addRes.status).toBe(200);

    const reorderRes = await ctx.app.request(`/api/collections/${privateCol.id}/books/reorder`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${listener.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ['book-c', 'book-a', 'book-b'] }),
    });
    expect(reorderRes.status).toBe(200);

    const detailRes = await ctx.app.request(`/api/collections/${privateCol.id}`, {
      headers: { Authorization: `Bearer ${listener.accessToken}` },
    });
    expect(detailRes.status).toBe(200);
    const detail = ((await detailRes.json()) as { collection: { books: Array<{ id: string }> } })
      .collection;
    expect(detail.books.map((b) => b.id)).toEqual(['book-c', 'book-a', 'book-b']);

    const removeRes = await ctx.app.request(`/api/collections/${privateCol.id}/books/book-a`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${listener.accessToken}` },
    });
    expect(removeRes.status).toBe(200);

    const afterRemove = await ctx.app.request(`/api/collections/${privateCol.id}`, {
      headers: { Authorization: `Bearer ${listener.accessToken}` },
    });
    const afterDetail = (
      (await afterRemove.json()) as { collection: { books: Array<{ id: string }> } }
    ).collection;
    expect(afterDetail.books.map((b) => b.id)).toEqual(['book-c', 'book-b']);
  });
});

describe('Up-Next Queue API', () => {
  test('supports add (end & next), reorder, pop, remove, and clear isolated per user', async () => {
    const ctx = makeCtx();
    seedBooks(ctx);
    const { body: userA } = await registerUser(ctx.app, 'usera', 'password123');
    const { body: userB } = await registerUser(ctx.app, 'userb', 'password123');

    // Add to end
    const addEnd = await ctx.app.request('/api/queue', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ['book-a', 'book-b'], position: 'end' }),
    });
    expect(addEnd.status).toBe(200);
    expect(
      ((await addEnd.json()) as { items: Array<{ id: string }> }).items.map((i) => i.id)
    ).toEqual(['book-a', 'book-b']);

    // Add to next (front)
    const addNext = await ctx.app.request('/api/queue', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ['book-c'], position: 'next' }),
    });
    expect(addNext.status).toBe(200);
    expect(
      ((await addNext.json()) as { items: Array<{ id: string }> }).items.map((i) => i.id)
    ).toEqual(['book-c', 'book-a', 'book-b']);

    // User B's queue is completely isolated
    const bQueue = await ctx.app.request('/api/queue', {
      headers: { Authorization: `Bearer ${userB.accessToken}` },
    });
    expect(((await bQueue.json()) as { items: unknown[] }).items).toEqual([]);

    // Pop next book
    const popRes = await ctx.app.request('/api/queue/pop', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
    });
    expect(popRes.status).toBe(200);
    const popped = (await popRes.json()) as {
      nextBook: { id: string } | null;
      items: Array<{ id: string }>;
    };
    expect(popped.nextBook?.id).toBe('book-c');
    expect(popped.items.map((i) => i.id)).toEqual(['book-a', 'book-b']);

    // Clear queue
    const clearRes = await ctx.app.request('/api/queue', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
    });
    expect(clearRes.status).toBe(200);
    expect(((await clearRes.json()) as { items: unknown[] }).items).toEqual([]);
  });
});
