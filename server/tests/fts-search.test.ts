import { afterEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { buildFtsQuery, searchBookIdsFts } from '../src/db/fts';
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

describe('SQLite FTS5 library search', () => {
  test('buildFtsQuery safely tokenizes punctuation, quotes, and diacritics', () => {
    expect(buildFtsQuery('way of kings')).toBe('"way"* "of"* "kings"*');
    expect(buildFtsQuery('  "C++": sci-fi & don\'t! ')).toBe('"C"* "sci"* "fi"* "don"* "t"*');
    expect(buildFtsQuery('Pokémon')).toBe('"Pokémon"*');
    expect(buildFtsQuery('   --- *** ""  ')).toBeNull();
  });

  test('indexes via triggers on insert/update/delete and ranks title above description', async () => {
    const ctx = makeCtx();
    const { body: admin } = await registerUser(ctx.app, 'admin', 'password123');

    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;
    const now = new Date().toISOString();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: 'book-desc',
          libraryId: lib.id,
          folderId: folder.id,
          relativePath: 'book-desc',
          title: 'Unrelated Novel',
          author: 'Jane Doe',
          description: 'An epic tale about stormlight and knights radiant.',
          durationSec: 3600,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'book-title',
          libraryId: lib.id,
          folderId: folder.id,
          relativePath: 'book-title',
          title: 'Stormlight Archive: The Way of Kings',
          author: 'Brandon Sanderson',
          series: 'The Stormlight Archive',
          description: 'Set on Roshar.',
          durationSec: 7200,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // BM25 relevance: title + series match ranks above description-only match
    const rankedIds = searchBookIdsFts(ctx.deps.sqlite, 'stormlight');
    expect(rankedIds).toEqual(['book-title', 'book-desc']);

    // Default sort when searching (no explicit sort param) ranks by BM25 relevance
    const defaultSortRes = await ctx.app.request(
      `/api/books?libraryId=${encodeURIComponent(lib.id)}&search=${encodeURIComponent('stormlight')}`,
      { headers: { Authorization: `Bearer ${admin.accessToken}` } }
    );
    expect(defaultSortRes.status).toBe(200);
    const defaultSortBody = (await defaultSortRes.json()) as { items: Array<{ id: string }> };
    expect(defaultSortBody.items.map((b) => b.id)).toEqual(['book-title', 'book-desc']);

    // Explicit sort=title overrides BM25 relevance order
    const titleSortRes = await ctx.app.request(
      `/api/books?libraryId=${encodeURIComponent(lib.id)}&search=${encodeURIComponent('stormlight')}&sort=title`,
      { headers: { Authorization: `Bearer ${admin.accessToken}` } }
    );
    expect(titleSortRes.status).toBe(200);
    const titleSortBody = (await titleSortRes.json()) as { items: Array<{ id: string }> };
    expect(titleSortBody.items.map((b) => b.id)).toEqual(['book-title', 'book-desc']);

    // Multi-word out-of-order prefix search via API with explicit sort=relevance
    const res = await ctx.app.request(
      `/api/books?libraryId=${encodeURIComponent(lib.id)}&search=${encodeURIComponent('stormlight')}&sort=relevance`,
      { headers: { Authorization: `Bearer ${admin.accessToken}` } }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ id: string }> };
    expect(body.items.map((b) => b.id)).toEqual(['book-title', 'book-desc']);

    // Multi-word prefix across author + title
    const multiRes = await ctx.app.request(
      `/api/books?libraryId=${encodeURIComponent(lib.id)}&search=${encodeURIComponent('sander king')}`,
      { headers: { Authorization: `Bearer ${admin.accessToken}` } }
    );
    expect(multiRes.status).toBe(200);
    const multiBody = (await multiRes.json()) as { items: Array<{ id: string }> };
    expect(multiBody.items.map((b) => b.id)).toEqual(['book-title']);

    // Update trigger keeps FTS in sync
    ctx.deps.db
      .update(books)
      .set({ title: 'Mistborn: The Final Empire', series: 'Mistborn' })
      .where(eq(books.id, 'book-title'))
      .run();

    expect(searchBookIdsFts(ctx.deps.sqlite, 'mistborn')).toEqual(['book-title']);
    expect(searchBookIdsFts(ctx.deps.sqlite, 'stormlight')).toEqual(['book-desc']);

    // Delete trigger removes entry from FTS
    ctx.deps.db.delete(books).where(eq(books.id, 'book-desc')).run();
    expect(searchBookIdsFts(ctx.deps.sqlite, 'stormlight')).toEqual([]);
  });
});
