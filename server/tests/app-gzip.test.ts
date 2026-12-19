import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, type TestContext } from './helpers/test-app';

describe('JSON gzip compression middleware', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('uses sync gzip with Content-Length for JSON payloads <= 64 KiB and streamed gzip for > 64 KiB', async () => {
    ctx = createTestContext();

    const smallPayload = { items: Array.from({ length: 80 }, (_, i) => `item-${i}-value`) };
    const largePayload = {
      items: Array.from({ length: 3000 }, (_, i) => `entry-${i}-${'x'.repeat(24)}`),
    };
    expect(JSON.stringify(smallPayload).length).toBeGreaterThan(1024);
    expect(JSON.stringify(smallPayload).length).toBeLessThan(64 * 1024);
    expect(JSON.stringify(largePayload).length).toBeGreaterThan(64 * 1024);

    ctx.app.get('/__test__/gzip-small', (c) => c.json(smallPayload));
    ctx.app.get('/__test__/gzip-large', (c) => c.json(largePayload));

    const smallRes = await ctx.app.request('/__test__/gzip-small', {
      headers: { 'Accept-Encoding': 'gzip' },
    });
    expect(smallRes.status).toBe(200);
    expect(smallRes.headers.get('Content-Encoding')).toBe('gzip');
    expect(smallRes.headers.get('Content-Length')).toBeTruthy();
    expect(smallRes.headers.get('Vary')).toContain('Accept-Encoding');
    const smallJson = JSON.parse(
      new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await smallRes.arrayBuffer())))
    );
    expect(smallJson).toEqual(smallPayload);

    const largeRes = await ctx.app.request('/__test__/gzip-large', {
      headers: { 'Accept-Encoding': 'gzip' },
    });
    expect(largeRes.status).toBe(200);
    expect(largeRes.headers.get('Content-Encoding')).toBe('gzip');
    expect(largeRes.headers.get('Content-Length')).toBeNull();
    expect(largeRes.headers.get('Vary')).toContain('Accept-Encoding');
    const largeJson = JSON.parse(
      new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await largeRes.arrayBuffer())))
    );
    expect(largeJson).toEqual(largePayload);
  });
});
