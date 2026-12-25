import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestContext, type TestContext } from './helpers/test-app';

describe('Prod audit Wave 4 static asset caching & ETag revalidation', () => {
  let ctx: TestContext;
  let webDistDir: string;

  beforeAll(() => {
    webDistDir = join(
      tmpdir(),
      `ab-wave4-webdist-${Date.now()}-${Math.random().toString(36).slice(2)}`
    );
    mkdirSync(join(webDistDir, 'assets'), { recursive: true });
    writeFileSync(join(webDistDir, 'index.html'), '<!doctype html><html><body>app</body></html>');
    writeFileSync(join(webDistDir, 'sw.js'), 'const APP_SHELL_REVISION = "abc123def456";');
    writeFileSync(join(webDistDir, 'theme-init.js'), 'window.__theme = "dark";');
    writeFileSync(join(webDistDir, 'manifest.webmanifest'), '{"name":"Audiobook Server"}');
    writeFileSync(join(webDistDir, 'precache-manifest.json'), '["/assets/main-abc.js"]');
    writeFileSync(join(webDistDir, 'assets', 'main-abc.js'), 'console.log("ok");');
    ctx = createTestContext({ WEB_DIST_DIR: webDistDir });
  });

  afterAll(() => {
    ctx.cleanup();
    rmSync(webDistDir, { recursive: true, force: true });
  });

  it('serves /index.html, SPA routes, /sw.js, /theme-init.js, and /manifest.webmanifest with Cache-Control: no-cache and weak ETag 304 support', async () => {
    for (const path of [
      '/index.html',
      '/',
      '/books/some-book-id',
      '/sw.js',
      '/theme-init.js',
      '/manifest.webmanifest',
    ]) {
      const res = await ctx.app.request(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-cache');
      const etag = res.headers.get('etag');
      expect(etag).toBeTruthy();
      expect(etag?.startsWith('W/"')).toBe(true);

      const revalidated = await ctx.app.request(path, {
        headers: { 'If-None-Match': etag! },
      });
      expect(revalidated.status).toBe(304);
      expect(revalidated.headers.get('etag')).toBe(etag);
    }
  });

  it('serves /precache-manifest.json with no-store and hashed /assets/* with immutable caching', async () => {
    const manifestRes = await ctx.app.request('/precache-manifest.json');
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get('cache-control')).toBe('no-store');
    expect(manifestRes.headers.get('content-type')).toContain('application/json');

    const assetRes = await ctx.app.request('/assets/main-abc.js');
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

    const missingAssetRes = await ctx.app.request('/assets/missing-deadbeef.js');
    expect(missingAssetRes.status).toBe(404);
    expect(missingAssetRes.headers.get('cache-control')).toBe('no-store');
  });
});
