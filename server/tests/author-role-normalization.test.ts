import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { authors, bookAuthors, books, libraries } from '../src/db/schema';
import {
  filterTranslatorAuthors,
  normalizeAuthorNames,
  normalizeAuthorRole,
} from '../src/lib/metadata-utils';
import { cleanAuthorNameForMatch } from '../src/lib/path-metadata';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Author role normalization', () => {
  it('canonicalizes common trailing and leading role variants', () => {
    expect(normalizeAuthorRole('Zachary J. Lorang - translated by')).toBe(
      'Zachary J. Lorang - translator'
    );
    expect(normalizeAuthorRole('Zachary J. Lorang (translated by)')).toBe(
      'Zachary J. Lorang - translator'
    );
    expect(normalizeAuthorRole('Zachary J. Lorang, trans.')).toBe('Zachary J. Lorang - translator');
    expect(normalizeAuthorRole('Zachary J. Lorang - Translator')).toBe(
      'Zachary J. Lorang - translator'
    );
    expect(normalizeAuthorRole('Translated by Zachary J. Lorang')).toBe(
      'Zachary J. Lorang - translator'
    );
    expect(normalizeAuthorRole('Editor: Jane Doe')).toBe('Jane Doe - editor');
    expect(normalizeAuthorRole('Jane Doe - edited by')).toBe('Jane Doe - editor');
    expect(normalizeAuthorRole('John Smith (illustrated by)')).toBe('John Smith - illustrator');
    expect(normalizeAuthorRole('Alexey Osadchuk')).toBe('Alexey Osadchuk');
  });

  it('deduplicates normalized author names case-insensitively and pairs with filterTranslatorAuthors', () => {
    const normalized = normalizeAuthorNames([
      'Alexey Osadchuk',
      'Zachary J. Lorang - translated by',
      'Zachary J. Lorang - Translator',
    ]);
    expect(normalized).toEqual(['Alexey Osadchuk', 'Zachary J. Lorang - translator']);
    expect(filterTranslatorAuthors(normalized)).toEqual(['Alexey Osadchuk']);
  });

  it('strips "translated by" in cleanAuthorNameForMatch', () => {
    expect(cleanAuthorNameForMatch('Zachary J. Lorang - translated by')).toBe('Zachary J. Lorang');
  });
});

describe('POST /api/authors/normalize-roles', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('previews, renames in place, merges duplicates, and refreshes books.author', async () => {
    ctx = createTestContext();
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
    const lib = ctx.deps.db.select({ id: libraries.id }).from(libraries).get();
    expect(lib).toBeTruthy();

    const authorPrimaryId = '00000000-0000-4000-8000-000000000001';
    const authorRenameId = '00000000-0000-4000-8000-000000000002';
    const authorCanonicalId = '00000000-0000-4000-8000-000000000003';
    const authorMergeId = '00000000-0000-4000-8000-000000000004';
    const book1Id = '00000000-0000-4000-8000-000000000011';
    const book2Id = '00000000-0000-4000-8000-000000000012';

    ctx.deps.db
      .insert(authors)
      .values([
        {
          id: authorPrimaryId,
          name: 'Alexey Osadchuk',
          nameLower: 'alexey osadchuk',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: authorRenameId,
          name: 'Zachary J. Lorang - translated by',
          nameLower: 'zachary j. lorang - translated by',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: authorCanonicalId,
          name: 'Jane Doe - editor',
          nameLower: 'jane doe - editor',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: authorMergeId,
          name: 'Jane Doe - edited by',
          nameLower: 'jane doe - edited by',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: book1Id,
          libraryId: lib!.id,
          relativePath: 'book1',
          title: 'The Edges of Power',
          author: 'Alexey Osadchuk, Zachary J. Lorang - translated by',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: book2Id,
          libraryId: lib!.id,
          relativePath: 'book2',
          title: 'Edited Anthology',
          author: 'Jane Doe - edited by',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(bookAuthors)
      .values([
        { bookId: book1Id, authorId: authorPrimaryId, position: 0 },
        { bookId: book1Id, authorId: authorRenameId, position: 1 },
        { bookId: book2Id, authorId: authorMergeId, position: 0 },
      ])
      .run();

    // Non-admin rejected
    const forbiddenRes = await ctx.app.request('/api/authors/normalize-roles', {
      method: 'POST',
      headers: listenerHeaders,
      body: JSON.stringify({ dryRun: true }),
    });
    expect(forbiddenRes.status).toBe(403);

    // Dry run previews changes without mutating
    const dryRes = await ctx.app.request('/api/authors/normalize-roles', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ dryRun: true }),
    });
    expect(dryRes.status).toBe(200);
    const dryBody = (await dryRes.json()) as {
      dryRun: boolean;
      renamedCount: number;
      mergedCount: number;
      changes: Array<{ from: string; to: string; action: string }>;
    };
    expect(dryBody.dryRun).toBe(true);
    expect(dryBody.renamedCount).toBe(1);
    expect(dryBody.mergedCount).toBe(1);
    expect(dryBody.changes).toHaveLength(2);

    // Execute normalization
    const applyRes = await ctx.app.request('/api/authors/normalize-roles', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ dryRun: false }),
    });
    expect(applyRes.status).toBe(200);
    const applyBody = (await applyRes.json()) as {
      dryRun: boolean;
      renamedCount: number;
      mergedCount: number;
      affectedBookCount: number;
    };
    expect(applyBody.dryRun).toBe(false);
    expect(applyBody.renamedCount).toBe(1);
    expect(applyBody.mergedCount).toBe(1);
    expect(applyBody.affectedBookCount).toBe(2);

    const renamedAuthor = ctx.deps.db
      .select({ name: authors.name })
      .from(authors)
      .where(eq(authors.id, authorRenameId))
      .get();
    expect(renamedAuthor?.name).toBe('Zachary J. Lorang - translator');

    const deletedMergedAuthor = ctx.deps.db
      .select({ id: authors.id })
      .from(authors)
      .where(eq(authors.id, authorMergeId))
      .get();
    expect(deletedMergedAuthor).toBeUndefined();

    const book1 = ctx.deps.db
      .select({ author: books.author })
      .from(books)
      .where(eq(books.id, book1Id))
      .get();
    expect(book1?.author).toBe('Alexey Osadchuk, Zachary J. Lorang - translator');

    const book2 = ctx.deps.db
      .select({ author: books.author })
      .from(books)
      .where(eq(books.id, book2Id))
      .get();
    expect(book2?.author).toBe('Jane Doe - editor');
  });

  it('removes translator authors from books with other authors when removeTranslators=true', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const now = new Date().toISOString();
    const lib = ctx.deps.db.select({ id: libraries.id }).from(libraries).get();
    const primaryId = '00000000-0000-4000-8000-000000000101';
    const translatorId = '00000000-0000-4000-8000-000000000102';
    const soloTranslatorId = '00000000-0000-4000-8000-000000000103';
    const book1Id = '00000000-0000-4000-8000-000000000111';
    const book2Id = '00000000-0000-4000-8000-000000000112';

    ctx.deps.db
      .insert(authors)
      .values([
        {
          id: primaryId,
          name: 'Alexey Osadchuk',
          nameLower: 'alexey osadchuk',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: translatorId,
          name: 'Zachary J. Lorang - translated by',
          nameLower: 'zachary j. lorang - translated by',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: soloTranslatorId,
          name: 'Solo Translator - translated by',
          nameLower: 'solo translator - translated by',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: book1Id,
          libraryId: lib!.id,
          relativePath: 'book-with-translator',
          title: 'The Edges of Power',
          author: 'Alexey Osadchuk, Zachary J. Lorang - translated by',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: book2Id,
          libraryId: lib!.id,
          relativePath: 'book-solo-translator',
          title: 'Solo Book',
          author: 'Solo Translator - translated by',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(bookAuthors)
      .values([
        { bookId: book1Id, authorId: primaryId, position: 0 },
        { bookId: book1Id, authorId: translatorId, position: 1 },
        { bookId: book2Id, authorId: soloTranslatorId, position: 0 },
      ])
      .run();

    const res = await ctx.app.request('/api/authors/normalize-roles', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ dryRun: false, removeTranslators: true }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      removedCount: number;
      renamedCount: number;
      affectedBookCount: number;
    };
    expect(body.removedCount).toBe(1);
    expect(body.renamedCount).toBe(1);
    expect(body.affectedBookCount).toBe(2);

    const book1 = ctx.deps.db
      .select({ author: books.author })
      .from(books)
      .where(eq(books.id, book1Id))
      .get();
    expect(book1?.author).toBe('Alexey Osadchuk');

    const deletedTranslator = ctx.deps.db
      .select({ id: authors.id })
      .from(authors)
      .where(eq(authors.id, translatorId))
      .get();
    expect(deletedTranslator).toBeUndefined();

    // Solo translator is preserved (so the book isn't left authorless) and normalized
    const book2 = ctx.deps.db
      .select({ author: books.author })
      .from(books)
      .where(eq(books.id, book2Id))
      .get();
    expect(book2?.author).toBe('Solo Translator - translator');
  });

  it('defaults omitted body via OpenAPI Zod schema and rejects invalid field types', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
    };

    const emptyRes = await ctx.app.request('/api/authors/normalize-roles', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(emptyRes.status).toBe(200);
    const emptyBody = (await emptyRes.json()) as {
      dryRun: boolean;
      renamedCount: number;
      mergedCount: number;
      removedCount: number;
    };
    expect(emptyBody.dryRun).toBe(false);
    expect(emptyBody.renamedCount).toBe(0);

    const invalidRes = await ctx.app.request('/api/authors/normalize-roles', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dryRun: 'yes' }),
    });
    expect(invalidRes.status).toBe(400);
  });
});
