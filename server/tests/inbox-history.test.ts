import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { books, inboxHistory, libraries, libraryFolders } from '../src/db/schema';
import { generateId } from '../src/lib/crypto';
import { recordInboxHistory } from '../src/services/inbox-history';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Inbox History', () => {
  let ctx: TestContext;
  let bookId: string;

  beforeEach(() => {
    ctx = createTestContext();
    const nowIso = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;
    bookId = generateId();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'Imported Book',
        author: 'Test Author',
        relativePath: 'imported-book',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
  });

  afterEach(() => {
    ctx?.cleanup();
  });

  it('lists, filters, clears inbox history, enforces admin-only access, and preserves rows when book is deleted', async () => {
    const admin = await registerUser(ctx.app, 'admin');
    const user = await registerUser(ctx.app, 'reader');

    // Non-admin receives 403
    const forbidden = await ctx.app.request('/api/inbox/history', {
      headers: { Authorization: `Bearer ${user.body.accessToken}` },
    });
    expect(forbidden.status).toBe(403);

    const lib = ctx.deps.db.select().from(libraries).get()!;
    recordInboxHistory(ctx.deps.db, {
      action: 'uploaded',
      sourcePath: 'uploads/new-book.m4b',
      title: 'uploads/new-book.m4b',
      actorUsername: 'admin',
    });
    recordInboxHistory(ctx.deps.db, {
      action: 'imported',
      sourcePath: 'uploads/new-book.m4b',
      title: 'Imported Book',
      author: 'Test Author',
      bookId,
      libraryId: lib.id,
      libraryName: lib.name,
      audibleMatched: true,
      actorUsername: 'admin',
    });
    recordInboxHistory(ctx.deps.db, {
      action: 'failed',
      sourcePath: 'uploads/bad-book.m4b',
      title: 'Bad Book',
      error: 'Corrupt audio header',
      actorUsername: 'admin',
    });

    // List all
    const allRes = await ctx.app.request('/api/inbox/history', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(allRes.status).toBe(200);
    const allBody = (await allRes.json()) as {
      total: number;
      entries: Array<{ action: string; bookId: string | null; audibleMatched: boolean }>;
    };
    expect(allBody.total).toBe(3);

    // Filter by action=imported
    const importedRes = await ctx.app.request('/api/inbox/history?action=imported', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(importedRes.status).toBe(200);
    const importedBody = (await importedRes.json()) as {
      total: number;
      entries: Array<{ action: string; bookId: string | null; audibleMatched: boolean }>;
    };
    expect(importedBody.total).toBe(1);
    expect(importedBody.entries[0]!.bookId).toBe(bookId);
    expect(importedBody.entries[0]!.audibleMatched).toBe(true);

    // Deleting the book sets book_id to null without deleting the inbox_history row
    ctx.deps.db.delete(books).where(eq(books.id, bookId)).run();
    const afterBookDelete = ctx.deps.db
      .select()
      .from(inboxHistory)
      .where(eq(inboxHistory.action, 'imported'))
      .get();
    expect(afterBookDelete).toBeDefined();
    expect(afterBookDelete!.bookId).toBeNull();

    // Clear all inbox history
    const clearRes = await ctx.app.request('/api/inbox/history', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(clearRes.status).toBe(200);
    expect(((await clearRes.json()) as { deletedCount: number }).deletedCount).toBe(3);
  });

  it('resolves libraryName from libraryId when recording and for pre-existing rows with null libraryName', async () => {
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;

    // 1. Recording with only libraryId resolves and persists libraryName
    const recorded = recordInboxHistory(ctx.deps.db, {
      action: 'imported',
      sourcePath: 'uploads/auto-resolved.m4b',
      title: 'Auto Resolved Book',
      bookId,
      libraryId: lib.id,
      actorUsername: 'admin',
      createdAt: '2026-11-29T10:01:00.000Z',
    });
    expect(recorded.libraryName).toBe(lib.name);

    // 2. Legacy row inserted directly with libraryId set and libraryName null
    ctx.deps.db
      .insert(inboxHistory)
      .values({
        id: generateId(),
        action: 'imported',
        sourcePath: 'uploads/legacy-book.m4b',
        title: 'Legacy Book',
        author: null,
        bookId,
        libraryId: lib.id,
        libraryName: null,
        audibleMatched: false,
        actorUserId: null,
        actorUsername: 'admin',
        error: null,
        createdAt: '2026-11-29T10:00:00.000Z',
      })
      .run();

    const res = await ctx.app.request('/api/inbox/history?action=imported', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      total: number;
      entries: Array<{ title: string; libraryId: string | null; libraryName: string | null }>;
    };
    expect(body.total).toBe(2);
    expect(body.entries[0]!.title).toBe('Auto Resolved Book');
    expect(body.entries[0]!.libraryName).toBe(lib.name);
    expect(body.entries[1]!.title).toBe('Legacy Book');
    expect(body.entries[1]!.libraryName).toBe(lib.name);
  });
});
