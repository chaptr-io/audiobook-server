import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import {
  bookSeries,
  books,
  libraries,
  libraryFolders,
  series,
  trackedBooks,
} from '../src/db/schema';
import { generateId } from '../src/lib/crypto';
import { cleanupOrphanedEntities } from '../src/services/relations';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('DELETE /api/series/:id', () => {
  let ctx: TestContext;
  let seriesId: string;
  let bookId: string;

  beforeEach(() => {
    ctx = createTestContext();
    const nowIso = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;
    seriesId = generateId();
    bookId = generateId();

    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'The Test Chronicles',
        nameLower: 'the test chronicles',
        description: 'A test series',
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
        title: 'Book One',
        author: 'Test Author',
        series: 'The Test Chronicles',
        seriesIndex: '1',
        relativePath: 'book-one',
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

  it('allows an admin to delete a series and unlinks its books without deleting them', async () => {
    const admin = await registerUser(ctx.app, 'admin');

    const res = await ctx.app.request(`/api/series/${seriesId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      deleted: boolean;
      id: string;
      affectedBookCount: number;
    };
    expect(body).toEqual({
      deleted: true,
      id: seriesId,
      affectedBookCount: 1,
    });

    // Series row is gone
    const remainingSeries = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    expect(remainingSeries).toBeUndefined();

    // Link row is gone
    const remainingLinks = ctx.deps.db
      .select()
      .from(bookSeries)
      .where(eq(bookSeries.seriesId, seriesId))
      .all();
    expect(remainingLinks).toHaveLength(0);

    // Book still exists with refreshed (cleared) series summary fields
    const book = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get();
    expect(book).toBeDefined();
    expect(book!.title).toBe('Book One');
    expect(book!.series).toBeNull();
    expect(book!.seriesIndex).toBeNull();
  });

  it('rejects non-admin users with 403', async () => {
    await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');

    const res = await ctx.app.request(`/api/series/${seriesId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${listener.body.accessToken}` },
    });

    expect(res.status).toBe(403);
    const existing = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    expect(existing).toBeDefined();
  });

  it('returns 404 when deleting a non-existent series', async () => {
    const admin = await registerUser(ctx.app, 'admin');
    const missingId = generateId();

    const res = await ctx.app.request(`/api/series/${missingId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });

    expect(res.status).toBe(404);
  });

  it('cleanupOrphanedEntities removes empty series even when they have a description', () => {
    const emptySeriesId = generateId();
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(series)
      .values({
        id: emptySeriesId,
        name: 'Empty Described Series',
        nameLower: 'empty described series',
        description: 'Previously fetched description',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    cleanupOrphanedEntities(ctx.deps.db);

    const remainingEmpty = ctx.deps.db
      .select()
      .from(series)
      .where(eq(series.id, emptySeriesId))
      .get();
    expect(remainingEmpty).toBeUndefined();

    // Linked series is still preserved
    const remainingLinked = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    expect(remainingLinked).toBeDefined();
  });

  it('deletes tracked books belonging to the deleted series, including vs/versus spelling variants', async () => {
    const admin = await registerUser(ctx.app, 'admin');
    const nowIso = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const trackedSeriesId = generateId();
    const exactTrackedBookId = generateId();
    const variantTrackedBookId = generateId();
    const unrelatedTrackedBookId = generateId();

    ctx.deps.db
      .insert(series)
      .values({
        id: trackedSeriesId,
        name: 'Alcatraz Versus the Evil Librarians',
        nameLower: 'alcatraz versus the evil librarians',
        tracked: true,
        trackedLibraryId: lib.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    ctx.deps.db
      .insert(trackedBooks)
      .values([
        {
          id: exactTrackedBookId,
          libraryId: lib.id,
          title: 'Alcatraz Versus the Scrivener’s Bones',
          authorsJson: JSON.stringify(['Brandon Sanderson']),
          narratorsJson: JSON.stringify([]),
          seriesName: 'Alcatraz Versus the Evil Librarians',
          seriesSequence: '2',
          source: 'audible',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: variantTrackedBookId,
          libraryId: lib.id,
          title: 'Alcatraz vs. the Evil Librarians',
          authorsJson: JSON.stringify(['Brandon Sanderson']),
          narratorsJson: JSON.stringify([]),
          seriesName: 'Alcatraz vs the Evil Librarians',
          seriesSequence: '1',
          source: 'hardcover',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: unrelatedTrackedBookId,
          libraryId: lib.id,
          title: 'The Way of Kings',
          authorsJson: JSON.stringify(['Brandon Sanderson']),
          narratorsJson: JSON.stringify([]),
          seriesName: 'The Stormlight Archive',
          seriesSequence: '1',
          source: 'hardcover',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .run();

    const res = await ctx.app.request(`/api/series/${trackedSeriesId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });

    expect(res.status).toBe(200);

    const remainingTracked = ctx.deps.db.select().from(trackedBooks).all();
    expect(remainingTracked.map((r) => r.id)).toEqual([unrelatedTrackedBookId]);
  });

  it('cleanupOrphanedEntities preserves series linked to a temporarily missing book', () => {
    const nowIso = new Date().toISOString();
    ctx.deps.db.update(books).set({ missingAt: nowIso }).where(eq(books.id, bookId)).run();

    cleanupOrphanedEntities(ctx.deps.db);

    const remainingLinked = ctx.deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    expect(remainingLinked).toBeDefined();
  });
});
