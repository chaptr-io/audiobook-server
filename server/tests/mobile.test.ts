import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Mobile APK routes (/api/mobile)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('serves APK metadata and binary stream in production when ANDROID_APK_PATH exists', async () => {
    ctx = createTestContext({ NODE_ENV: 'production' });
    const fakeApk = join(ctx.rootDir, 'app-debug.apk');
    const content = Buffer.from('PK\x03\x04fake-prod-android-apk');
    writeFileSync(fakeApk, content);
    ctx.config.ANDROID_APK_PATH = fakeApk;

    const { body } = await registerUser(ctx.app, 'alice');
    const accessToken = body.accessToken;

    const infoRes = await ctx.app.request('/api/mobile/android', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(infoRes.status).toBe(200);
    expect(infoRes.headers.get('cache-control')).toBe('no-store');
    const info = (await infoRes.json()) as {
      available: boolean;
      filename: string | null;
      version: string | null;
      sizeBytes: number | null;
      updatedAt: string | null;
    };
    expect(info.available).toBe(true);
    expect(info.filename).toBe('app-debug.apk');
    expect(info.sizeBytes).toBe(content.length);

    const apkRes = await ctx.app.request('/api/mobile/android/apk', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(apkRes.status).toBe(200);
    expect(apkRes.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(Buffer.from(await apkRes.arrayBuffer())).toEqual(content);
  });

  it('reports unavailable and returns 404 in production when ANDROID_APK_PATH is unset', async () => {
    ctx = createTestContext({ NODE_ENV: 'production' });
    const { body } = await registerUser(ctx.app, 'alice');
    const accessToken = body.accessToken;

    const infoRes = await ctx.app.request('/api/mobile/android', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(infoRes.status).toBe(200);
    expect(await infoRes.json()).toEqual({
      available: false,
      filename: null,
      version: null,
      sizeBytes: null,
      updatedAt: null,
    });

    const apkRes = await ctx.app.request('/api/mobile/android/apk', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(apkRes.status).toBe(404);
  });

  it('auto-discovers the newest APK in a directory in production and parses version from filename', async () => {
    ctx = createTestContext({ NODE_ENV: 'production' });
    const apkDir = join(ctx.rootDir, 'android-apk');
    mkdirSync(apkDir, { recursive: true });
    const olderApk = join(apkDir, 'audiobook-server-v1.4.10.apk');
    const newerApk = join(apkDir, 'audiobook-server-v1.4.14.apk');
    const newerContent = Buffer.from('PK\x03\x04newer-prod-apk');
    writeFileSync(olderApk, 'PK-old');
    writeFileSync(newerApk, newerContent);
    utimesSync(olderApk, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));
    utimesSync(newerApk, new Date('2026-06-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z'));
    ctx.config.ANDROID_APK_PATH = apkDir;

    const { body } = await registerUser(ctx.app, 'alice');
    const accessToken = body.accessToken;

    const infoRes = await ctx.app.request('/api/mobile/android', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(infoRes.status).toBe(200);
    const info = (await infoRes.json()) as {
      available: boolean;
      filename: string | null;
      version: string | null;
      sizeBytes: number | null;
      updatedAt: string | null;
    };
    expect(info.available).toBe(true);
    expect(info.filename).toBe('audiobook-server-v1.4.14.apk');
    expect(info.version).toBe('1.4.14');
    expect(info.sizeBytes).toBe(newerContent.length);

    const apkRes = await ctx.app.request('/api/mobile/android/apk', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(apkRes.status).toBe(200);
    expect(apkRes.headers.get('content-disposition')).toBe(
      'attachment; filename="audiobook-server-v1.4.14.apk"'
    );
    expect(Buffer.from(await apkRes.arrayBuffer())).toEqual(newerContent);
  });

  it('reports unavailable and returns 404 when APK is not built in dev/test', async () => {
    ctx = createTestContext();
    const { body } = await registerUser(ctx.app, 'alice');
    const accessToken = body.accessToken;

    const infoRes = await ctx.app.request('/api/mobile/android', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(infoRes.status).toBe(200);
    expect(infoRes.headers.get('cache-control')).toBe('no-store');
    expect(await infoRes.json()).toEqual({
      available: false,
      filename: null,
      version: null,
      sizeBytes: null,
      updatedAt: null,
    });

    const apkRes = await ctx.app.request('/api/mobile/android/apk', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(apkRes.status).toBe(404);
  });

  it('serves APK metadata and binary stream when APK file exists in dev/test', async () => {
    ctx = createTestContext();
    const fakeApk = join(ctx.rootDir, 'app-debug.apk');
    const content = Buffer.from('PK\x03\x04fake-android-apk-bytes');
    writeFileSync(fakeApk, content);
    ctx.config.ANDROID_APK_PATH = fakeApk;

    const { body } = await registerUser(ctx.app, 'alice');
    const accessToken = body.accessToken;

    const infoRes = await ctx.app.request('/api/mobile/android', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(infoRes.status).toBe(200);
    expect(infoRes.headers.get('cache-control')).toBe('no-store');
    const info = (await infoRes.json()) as {
      available: boolean;
      filename: string | null;
      version: string | null;
      sizeBytes: number | null;
      updatedAt: string | null;
    };
    expect(info.available).toBe(true);
    expect(info.filename).toBe('app-debug.apk');
    expect(info.version).toBeNull();
    expect(info.sizeBytes).toBe(content.length);
    expect(typeof info.updatedAt).toBe('string');

    const apkRes = await ctx.app.request('/api/mobile/android/apk', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(apkRes.status).toBe(200);
    expect(apkRes.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(apkRes.headers.get('content-disposition')).toBe(
      'attachment; filename="audiobook-server.apk"'
    );
    const downloaded = Buffer.from(await apkRes.arrayBuffer());
    expect(downloaded).toEqual(content);
  });

  it('extracts APK version from sibling output-metadata.json and includes it in download filename', async () => {
    ctx = createTestContext();
    const fakeApk = join(ctx.rootDir, 'app-debug.apk');
    const metadataPath = join(ctx.rootDir, 'output-metadata.json');
    const content = Buffer.from('PK\x03\x04fake-android-apk-bytes-v101');
    writeFileSync(fakeApk, content);
    writeFileSync(
      metadataPath,
      JSON.stringify({
        version: 3,
        elements: [
          {
            type: 'SINGLE',
            versionCode: 101,
            versionName: '1.01',
            outputFile: 'app-debug.apk',
          },
        ],
      })
    );
    ctx.config.ANDROID_APK_PATH = fakeApk;

    const { body } = await registerUser(ctx.app, 'alice');
    const accessToken = body.accessToken;

    const infoRes = await ctx.app.request('/api/mobile/android', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(infoRes.status).toBe(200);
    expect(infoRes.headers.get('cache-control')).toBe('no-store');
    const info = (await infoRes.json()) as {
      available: boolean;
      filename: string | null;
      version: string | null;
      sizeBytes: number | null;
      updatedAt: string | null;
    };
    expect(info.available).toBe(true);
    expect(info.filename).toBe('app-debug.apk');
    expect(info.version).toBe('1.01');

    const apkRes = await ctx.app.request('/api/mobile/android/apk', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(apkRes.status).toBe(200);
    expect(apkRes.headers.get('content-disposition')).toBe(
      'attachment; filename="audiobook-server-v1.01.apk"'
    );
  });
});
