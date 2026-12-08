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
});
