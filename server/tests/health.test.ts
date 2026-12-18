import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, type TestContext } from './helpers/test-app';

describe('Health & OpenAPI docs', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('returns healthy status from GET /health', async () => {
    ctx = createTestContext();
    const res = await ctx.app.request('/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; database: string; uptimeSec: number };
    expect(body.status).toBe('ok');
    expect(body.database).toBe('ok');
    expect(typeof body.uptimeSec).toBe('number');
  });

  it('serves OpenAPI 3.1 spec at /api/openapi.json and Scalar docs at /api/docs', async () => {
    ctx = createTestContext();

    const specRes = await ctx.app.request('/api/openapi.json');
    expect(specRes.status).toBe(200);
    const spec = (await specRes.json()) as {
      openapi: string;
      info: { title: string };
      paths: Record<string, unknown>;
    };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info.title).toBe('Powerful Audiobook Server API');
    expect(spec.paths['/health']).toBeDefined();
    expect(spec.paths['/api/auth/login']).toBeDefined();
    expect(spec.paths['/api/books']).toBeDefined();
    expect(spec.paths['/api/tracks/{id}/stream']).toBeDefined();
    expect(spec.paths['/api/books/{id}/progress']).toBeDefined();
    expect(spec.paths['/api/progress']).toBeDefined();
    expect(spec.paths['/api/admin/scan']).toBeDefined();

    const docsRes = await ctx.app.request('/api/docs');
    expect(docsRes.status).toBe(200);
    const html = await docsRes.text();
    expect(html).toContain('/api/openapi.json');
  });
});
