import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Series collage vs search rate limiting (C2 regression)', () => {
  let ctx: TestContext;
  let adminHeaders: Record<string, string>;

  beforeAll(async () => {
    ctx = await createTestContext();
    const { body } = await registerUser(ctx.app, 'collagetest', 'TestPassword123!');
    adminHeaders = { Authorization: `Bearer ${body.accessToken}` };
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('gives /api/books/series-collage a dedicated 600/min limit separate from /api/search (120/min)', async () => {
    const searchRes = await ctx.app.request('/api/search?q=test', {
      headers: adminHeaders,
    });
    expect(searchRes.status).toBe(200);
    expect(searchRes.headers.get('X-RateLimit-Limit')).toBe('120');

    const collageRes = await ctx.app.request('/api/books/series-collage?ids=invalid', {
      headers: adminHeaders,
    });
    // Validation fails with 400 after rate-limit middleware runs and attaches headers
    expect(collageRes.status).toBe(400);
    expect(collageRes.headers.get('X-RateLimit-Limit')).toBe('600');
  });
});
