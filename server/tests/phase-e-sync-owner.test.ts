import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('X-Sync-Expected-User-Id header guard (F-07)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('rejects authenticated requests with 409 when X-Sync-Expected-User-Id mismatches on both cache-miss and cache-hit paths', async () => {
    ctx = createTestContext();
    await registerUser(ctx.app, 'admin');
    const userA = await registerUser(ctx.app, 'usera');
    const userB = await registerUser(ctx.app, 'userb');

    // Cache-miss mismatch
    const missRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${userB.body.accessToken}`,
        'Content-Type': 'application/json',
        'X-Sync-Expected-User-Id': userA.body.user.id,
      },
      body: JSON.stringify({}),
    });
    expect(missRes.status).toBe(409);

    // Warm auth cache for userB with matching header
    const okRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${userB.body.accessToken}`,
        'Content-Type': 'application/json',
        'X-Sync-Expected-User-Id': userB.body.user.id,
      },
      body: JSON.stringify({}),
    });
    expect(okRes.status).toBe(200);

    // Cache-hit mismatch
    const hitRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${userB.body.accessToken}`,
        'Content-Type': 'application/json',
        'X-Sync-Expected-User-Id': userA.body.user.id,
      },
      body: JSON.stringify({}),
    });
    expect(hitRes.status).toBe(409);
  });
});
