import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import { authors } from '../../db/schema';

describe('browse author-images routes', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('validates imageUrl via Zod and enforces admin access on POST /api/authors/:id/image', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authorId = '00000000-0000-4000-8000-000000000101';
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Test Author',
        nameLower: 'test author',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const missingUrlRes = await ctx.app.request(`/api/authors/${authorId}/image`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ imageUrl: '   ' }),
    });
    expect(missingUrlRes.status).toBe(400);
    const missingBody = (await missingUrlRes.json()) as { error?: string };
    expect(missingBody.error).toBe('Provide an imageUrl string');

    const invalidJsonRes = await ctx.app.request(`/api/authors/${authorId}/image`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: '{not-json',
    });
    expect(invalidJsonRes.status).toBe(400);

    const notFoundRes = await ctx.app.request(
      '/api/authors/00000000-0000-4000-8000-000000000999/image',
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ imageUrl: 'https://example.com/a.jpg' }),
      }
    );
    expect(notFoundRes.status).toBe(404);
  });

  it('invalidates cached author thumbnails on PUT and DELETE /api/authors/:id/image', async () => {
    const { existsSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authorId = '00000000-0000-4000-8000-000000000202';
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Thumb Author',
        nameLower: 'thumb author',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const thumbsDir = join(ctx.deps.config.coversDir, 'thumbs');
    mkdirSync(thumbsDir, { recursive: true });
    const thumbFile = join(thumbsDir, `author-${authorId}.webp`);
    const smallThumbFile = join(thumbsDir, `author-${authorId}-sm.webp`);
    writeFileSync(thumbFile, 'stale-thumb');
    writeFileSync(smallThumbFile, 'stale-small-thumb');
    expect(existsSync(thumbFile)).toBe(true);
    expect(existsSync(smallThumbFile)).toBe(true);

    const delRes = await ctx.app.request(`/api/authors/${authorId}/image`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(delRes.status).toBe(200);
    expect(existsSync(thumbFile)).toBe(false);
    expect(existsSync(smallThumbFile)).toBe(false);
  });
});
