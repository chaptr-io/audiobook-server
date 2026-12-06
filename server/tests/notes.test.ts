import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('user notes API', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('requires authentication for GET and PUT /api/notes', async () => {
    ctx = createTestContext();

    const getRes = await ctx.app.request('/api/notes');
    expect(getRes.status).toBe(401);

    const putRes = await ctx.app.request('/api/notes', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'hello' }),
    });
    expect(putRes.status).toBe(401);
  });

  it('returns empty note by default, saves updates, and isolates notes per user', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alice', 'password1234');
    const bob = await registerUser(ctx.app, 'bob', 'password1234');

    const initialRes = await ctx.app.request('/api/notes', {
      headers: { Authorization: `Bearer ${alice.body.accessToken}` },
    });
    expect(initialRes.status).toBe(200);
    expect(await initialRes.json()).toEqual({ content: '', updatedAt: null });

    const saveRes = await ctx.app.request('/api/notes', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${alice.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ content: 'Books to listen to next:\n- Dune' }),
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as { content: string; updatedAt: string | null };
    expect(saved.content).toBe('Books to listen to next:\n- Dune');
    expect(typeof saved.updatedAt).toBe('string');

    const fetchedAlice = await ctx.app.request('/api/notes', {
      headers: { Authorization: `Bearer ${alice.body.accessToken}` },
    });
    expect(fetchedAlice.status).toBe(200);
    expect(await fetchedAlice.json()).toEqual(saved);

    const fetchedBob = await ctx.app.request('/api/notes', {
      headers: { Authorization: `Bearer ${bob.body.accessToken}` },
    });
    expect(fetchedBob.status).toBe(200);
    expect(await fetchedBob.json()).toEqual({ content: '', updatedAt: null });
  });

  it('rejects notes exceeding the maximum length', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alice', 'password1234');

    const tooLong = 'a'.repeat(200_001);
    const res = await ctx.app.request('/api/notes', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${alice.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ content: tooLong }),
    });
    expect(res.status).toBe(400);
  });
});
