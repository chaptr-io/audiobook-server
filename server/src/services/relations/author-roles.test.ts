import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { authors, bookAuthors, books, libraries } from '../../db/schema';
import { normalizeAuthorRoles } from './author-roles';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';

describe('normalizeAuthorRoles service', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('previews dry-run and executes transactional rename, merge, and translator removal', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const actor = { userId: admin.body.user.id, username: admin.body.user.username };
    const now = new Date().toISOString();
    const libId = '00000000-0000-4000-8000-000000001101';
    const bookId = '00000000-0000-4000-8000-000000001201';
    const book2Id = '00000000-0000-4000-8000-000000001202';
    const cleanId = '00000000-0000-4000-8000-000000001301';
    const dirtyMergeId = '00000000-0000-4000-8000-000000001302';
    const dirtyRenameId = '00000000-0000-4000-8000-000000001303';
    const translatorId = '00000000-0000-4000-8000-000000001304';

    ctx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();
    ctx.deps.db
      .insert(books)
      .values([
        {
          id: bookId,
          libraryId: libId,
          title: 'Book A',
          relativePath: 'A',
          durationSec: 100,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: book2Id,
          libraryId: libId,
          title: 'Book B',
          relativePath: 'B',
          durationSec: 100,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    ctx.deps.db
      .insert(authors)
      .values([
        {
          id: cleanId,
          name: 'Alice Writer - editor',
          nameLower: 'alice writer - editor',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: dirtyMergeId,
          name: 'Alice Writer - edited by',
          nameLower: 'alice writer - edited by',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: dirtyRenameId,
          name: 'Bob Scribe - illustrated by',
          nameLower: 'bob scribe - illustrated by',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: translatorId,
          name: 'Cara Trans - translator',
          nameLower: 'cara trans - translator',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    ctx.deps.db
      .insert(bookAuthors)
      .values([
        { bookId, authorId: dirtyMergeId, position: 0 },
        { bookId, authorId: translatorId, position: 1 },
        { bookId: book2Id, authorId: dirtyRenameId, position: 0 },
      ])
      .run();

    const dry = await normalizeAuthorRoles(ctx.deps, {
      dryRun: true,
      removeTranslators: true,
      actor,
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.mergedCount).toBe(1);
    expect(dry.removedCount).toBe(1);
    expect(dry.renamedCount).toBe(1);
    // Dry-run must not mutate DB
    expect(ctx.deps.db.select().from(authors).all()).toHaveLength(4);

    const applied = await normalizeAuthorRoles(ctx.deps, {
      dryRun: false,
      removeTranslators: true,
      actor,
    });
    expect(applied.dryRun).toBe(false);
    expect(applied.mergedCount).toBe(1);
    expect(applied.removedCount).toBe(1);
    expect(applied.renamedCount).toBe(1);

    expect(
      ctx.deps.db.select().from(authors).where(eq(authors.id, dirtyMergeId)).get()
    ).toBeUndefined();
    expect(
      ctx.deps.db.select().from(authors).where(eq(authors.id, translatorId)).get()
    ).toBeUndefined();
    expect(
      ctx.deps.db.select().from(authors).where(eq(authors.id, dirtyRenameId)).get()?.name
    ).toBe('Bob Scribe - illustrator');
    const bookALinks = ctx.deps.db
      .select()
      .from(bookAuthors)
      .where(eq(bookAuthors.bookId, bookId))
      .all();
    expect(bookALinks.map((l) => l.authorId)).toEqual([cleanId]);
  });
});
