import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import { bookHistory, books, libraries } from '../../db/schema';

describe('POST /api/books/batch/manual-match', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  function seedBooks() {
    const now = new Date().toISOString();
    const libId = '00000000-0000-4000-8000-000000000001';
    const unmatchedId = '00000000-0000-4000-8000-000000000101';
    const manualId = '00000000-0000-4000-8000-000000000102';
    const providerId = '00000000-0000-4000-8000-000000000103';

    for (const rel of ['unmatched-book', 'manual-book', 'provider-book']) {
      mkdirSync(join(ctx.audiobooksDir, rel), { recursive: true });
    }

    ctx.deps.db
      .insert(libraries)
      .values({
        id: libId,
        name: 'Audiobooks',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: unmatchedId,
          libraryId: libId,
          relativePath: 'unmatched-book',
          title: 'Shadow Slave Vol 01',
          author: 'Guiltythree',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: manualId,
          libraryId: libId,
          relativePath: 'manual-book',
          title: 'Shadow Slave Vol 02',
          author: 'Guiltythree',
          matchedSource: 'manual',
          matchedMethod: 'manual',
          matchedAt: '2026-10-01T12:00:00.000Z',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: providerId,
          libraryId: libId,
          relativePath: 'provider-book',
          title: 'Audible Book',
          author: 'Known Author',
          matchedSource: 'audible',
          matchedMethod: 'quick',
          matchedAt: '2026-10-02T12:00:00.000Z',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    return { unmatchedId, manualId, providerId };
  }

  it('marks unmatched books as manually verified, skips already-manual and provider-matched by default, writes sidecar, and logs history', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin', 'password1234');
    const { unmatchedId, manualId, providerId } = seedBooks();

    const res = await ctx.app.request('/api/books/batch/manual-match', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookIds: [unmatchedId, manualId, providerId],
        action: 'mark',
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      updatedCount: number;
      skippedCount: number;
      sidecarsWritten: number;
      items: Array<{ id: string; isMatched: boolean; matchedSource: string | null }>;
    };

    expect(data.updatedCount).toBe(1);
    expect(data.skippedCount).toBe(2);
    expect(data.sidecarsWritten).toBe(1);
    expect(data.items).toHaveLength(1);
    expect(data.items[0]?.id).toBe(unmatchedId);
    expect(data.items[0]?.isMatched).toBe(true);
    expect(data.items[0]?.matchedSource).toBe('manual');

    // Provider-matched book stayed untouched
    const providerRow = ctx.deps.db.select().from(books).where(eq(books.id, providerId)).get()!;
    expect(providerRow.matchedSource).toBe('audible');
    expect(providerRow.matchedMethod).toBe('quick');

    // Sidecar was written for the newly marked book
    const sidecarPath = join(ctx.audiobooksDir, 'unmatched-book', 'metadata.json');
    expect(existsSync(sidecarPath)).toBe(true);
    const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf-8')) as {
      matchedSource?: string;
      matchedMethod?: string;
    };
    expect(sidecar.matchedSource).toBe('manual');
    expect(sidecar.matchedMethod).toBe('manual');

    // History entry recorded
    const historyRows = ctx.deps.db
      .select()
      .from(bookHistory)
      .where(eq(bookHistory.bookId, unmatchedId))
      .all();
    expect(historyRows.length).toBeGreaterThanOrEqual(1);
    expect(historyRows[0]?.summary).toBe('Marked book as manually verified');
  });

  it('overwrites provider-matched books when includeProviderMatched is true on mark', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin', 'password1234');
    const { unmatchedId, manualId, providerId } = seedBooks();

    const res = await ctx.app.request('/api/books/batch/manual-match', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookIds: [unmatchedId, manualId, providerId],
        action: 'mark',
        includeProviderMatched: true,
        writeSidecar: false,
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      updatedCount: number;
      skippedCount: number;
      sidecarsWritten: number;
    };

    expect(data.updatedCount).toBe(2);
    expect(data.skippedCount).toBe(1);
    expect(data.sidecarsWritten).toBe(0);

    const providerRow = ctx.deps.db.select().from(books).where(eq(books.id, providerId)).get()!;
    expect(providerRow.matchedSource).toBe('manual');
    expect(providerRow.matchedMethod).toBe('manual');
  });

  it('clears manually verified books back to unmatched while preserving provider-matched books by default', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin', 'password1234');
    const { unmatchedId, manualId, providerId } = seedBooks();

    // First mark unmatchedId so it gets a sidecar, then clear both manual books
    await ctx.app.request('/api/books/batch/manual-match', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookIds: [unmatchedId],
        action: 'mark',
      }),
    });

    const clearRes = await ctx.app.request('/api/books/batch/manual-match', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookIds: [unmatchedId, manualId, providerId],
        action: 'clear',
      }),
    });

    expect(clearRes.status).toBe(200);
    const data = (await clearRes.json()) as {
      updatedCount: number;
      skippedCount: number;
      sidecarsWritten: number;
      items: Array<{ id: string; isMatched: boolean; matchedSource: string | null }>;
    };

    expect(data.updatedCount).toBe(2);
    expect(data.skippedCount).toBe(1);
    // Only unmatched-book had an existing sidecar on disk
    expect(data.sidecarsWritten).toBe(1);
    expect(data.items.every((b) => !b.isMatched && b.matchedSource === null)).toBe(true);

    // Provider-matched book stayed matched
    const providerRow = ctx.deps.db.select().from(books).where(eq(books.id, providerId)).get()!;
    expect(providerRow.matchedSource).toBe('audible');

    // Existing sidecar had match metadata cleared
    const sidecarPath = join(ctx.audiobooksDir, 'unmatched-book', 'metadata.json');
    const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf-8')) as {
      matchedSource?: string | null;
      matchedAt?: string | null;
    };
    expect(sidecar.matchedSource ?? null).toBeNull();
    expect(sidecar.matchedAt ?? null).toBeNull();
  });

  it('clears provider-matched books when includeProviderMatched is true on clear', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin', 'password1234');
    const { unmatchedId, manualId, providerId } = seedBooks();

    const res = await ctx.app.request('/api/books/batch/manual-match', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookIds: [unmatchedId, manualId, providerId],
        action: 'clear',
        includeProviderMatched: true,
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as { updatedCount: number; skippedCount: number };
    expect(data.updatedCount).toBe(2);
    expect(data.skippedCount).toBe(1);

    const providerRow = ctx.deps.db.select().from(books).where(eq(books.id, providerId)).get()!;
    expect(providerRow.matchedSource).toBeNull();
    expect(providerRow.matchedAt).toBeNull();
  });

  it('rejects non-admin users with 403', async () => {
    ctx = createTestContext();
    await registerUser(ctx.app, 'admin', 'password1234');
    const member = await registerUser(ctx.app, 'listener', 'password1234');
    const { unmatchedId } = seedBooks();

    const res = await ctx.app.request('/api/books/batch/manual-match', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${member.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookIds: [unmatchedId],
        action: 'mark',
      }),
    });

    expect(res.status).toBe(403);
  });
});
