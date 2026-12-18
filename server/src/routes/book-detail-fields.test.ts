import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import { books, libraries, libraryFolders } from '../db/schema';

describe('Book summary & detail pop-in prevention fields', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('includes hasDescription on compact book summaries and hardcover status on book detail', async () => {
    ctx = createTestContext();
    const {
      body: { accessToken: token },
    } = await registerUser(ctx.app, 'admin', 'password123');
    const lib = ctx.deps.db.select().from(libraries).limit(1).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
    const now = new Date().toISOString();

    const withDescId = '00000000-0000-4000-8000-000000000401';
    const withoutDescId = '00000000-0000-4000-8000-000000000402';

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: withDescId,
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Book With Description',
          relativePath: 'Book With Description',
          description: 'A long audiobook synopsis.',
          durationSec: 3600,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: withoutDescId,
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Book Without Description',
          relativePath: 'Book Without Description',
          description: '   ',
          durationSec: 1800,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const listRes = await ctx.app.request('/api/books?compact=true', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      items: Array<{
        id: string;
        description: string | null;
        hasDescription?: boolean;
        hardcover?: { enabled: boolean; mapping: unknown };
      }>;
    };
    const itemWith = listBody.items.find((b) => b.id === withDescId);
    const itemWithout = listBody.items.find((b) => b.id === withoutDescId);
    expect(itemWith?.description).toBeNull();
    expect(itemWith?.hasDescription).toBe(true);
    expect(itemWith?.hardcover).toEqual({ enabled: false, mapping: null });
    expect(itemWithout?.description).toBeNull();
    expect(itemWithout?.hasDescription).toBe(false);
    expect(itemWithout?.hardcover).toEqual({ enabled: false, mapping: null });

    const detailRes = await ctx.app.request(`/api/books/${withDescId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      id: string;
      description: string | null;
      hasDescription?: boolean;
      hardcover?: { enabled: boolean; mapping: unknown };
    };
    expect(detailBody.description).toBe('A long audiobook synopsis.');
    expect(detailBody.hasDescription).toBe(true);
    expect(detailBody.hardcover).toEqual({ enabled: false, mapping: null });
  });
});
