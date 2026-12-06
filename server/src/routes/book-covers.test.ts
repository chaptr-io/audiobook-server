import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';

describe('books router — /series-collage route precedence', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('routes GET /series-collage to the collage handler instead of GET /{id}', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

    const id1 = '00000000-0000-4000-8000-000000000001';
    const id2 = '00000000-0000-4000-8000-000000000002';
    const res = await ctx.app.request(`/api/books/series-collage?ids=${id1},${id2}&size=thumb`, {
      headers,
    });

    // If GET /{id} shadowed /series-collage, Hono would reject "series-collage" as an invalid UUID (400).
    // Reaching the collage handler with no matching books returns 404 "Cover not found".
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe('Cover not found');
  });
});
