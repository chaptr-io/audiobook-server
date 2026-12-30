import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findExistingSidecarCoverPath } from '../src/lib/image-info';
import { writeSidecarCoverFromBytesOrCache } from '../src/lib/sidecar';
import { createCoverImage, createM4bWithChaptersAndCover } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Always Write Sidecar Covers in Book Folders', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('writes sidecar cover on scan from embedded art, backfills missing sidecar on rescan, and avoids redundant refresh loops', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Author A', 'Embedded Cover Book');
    mkdirSync(bookDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(bookDir, '01 Embedded.m4b'), ctx.rootDir, {
      title: 'Embedded Cover Book',
      artist: 'Author A',
      chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1200 }],
      includeCover: true,
    });

    // Ensure no external cover exists prior to scan
    expect(
      findExistingSidecarCoverPath(ctx.audiobooksDir, 'Author A/Embedded Cover Book')
    ).toBeNull();

    const firstScanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(firstScanRes.status).toBe(200);

    // Sidecar cover should now exist in the book folder
    const writtenCover = findExistingSidecarCoverPath(
      ctx.audiobooksDir,
      'Author A/Embedded Cover Book'
    );
    expect(writtenCover).not.toBeNull();
    expect(existsSync(writtenCover!)).toBe(true);

    // Subsequent scan should NOT treat the newly written sidecar as a cover change
    const secondScanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(secondScanRes.status).toBe(200);
    const secondScanJson = (await secondScanRes.json()) as {
      booksUpdated: number;
      booksAdded: number;
    };
    expect(secondScanJson.booksAdded).toBe(0);
    expect(secondScanJson.booksUpdated).toBe(0);

    // Simulate an existing book that has a cached cover in coversDir but no sidecar cover on disk
    rmSync(writtenCover!, { force: true });
    expect(
      findExistingSidecarCoverPath(ctx.audiobooksDir, 'Author A/Embedded Cover Book')
    ).toBeNull();

    const backfillScanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(backfillScanRes.status).toBe(200);

    const backfilledCover = findExistingSidecarCoverPath(
      ctx.audiobooksDir,
      'Author A/Embedded Cover Book'
    );
    expect(backfilledCover).not.toBeNull();
    expect(existsSync(backfilledCover!)).toBe(true);

    // Next scan after backfill should also be clean
    const postBackfillRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(postBackfillRes.status).toBe(200);
    const postBackfillJson = (await postBackfillRes.json()) as {
      booksUpdated: number;
      booksAdded: number;
    };
    expect(postBackfillJson.booksUpdated).toBe(0);
  });

  it('always writes sidecar cover on upload, URL import, match, and file-metadata import even when writeSidecar=false', async () => {
    const coverFixtureDir = join(createTestContext().rootDir);
    const remoteCoverPath = join(coverFixtureDir, 'remote.jpg');
    await createCoverImage(remoteCoverPath, '#224488');
    const remoteCoverBytes = readFileSync(remoteCoverPath);
    rmSync(coverFixtureDir, { recursive: true, force: true });

    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('m.media-amazon.com') || url.includes('example.com/cover.jpg')) {
        return new Response(new Uint8Array(remoteCoverBytes), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    ctx = createTestContext();
    ctx.deps.fetchFn = mockFetch;
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookRel = 'Author B/Sidecar Always Book';
    const bookDir = join(ctx.audiobooksDir, bookRel);
    mkdirSync(bookDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(bookDir, '01 Book.m4b'), ctx.rootDir, {
      title: 'Sidecar Always Book',
      artist: 'Author B',
      chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      includeCover: true,
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listJson.items[0]!.id;

    // 1. Direct upload with writeSidecar=false still writes sidecar cover
    const existingCover = findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel);
    if (existingCover) rmSync(existingCover, { force: true });

    const uploadRes = await ctx.app.request(`/api/books/${bookId}/cover?writeSidecar=false`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'image/jpeg',
      },
      body: new Uint8Array(remoteCoverBytes),
    });
    expect(uploadRes.status).toBe(200);
    const uploadJson = (await uploadRes.json()) as { sidecarWritten: boolean };
    expect(uploadJson.sidecarWritten).toBe(true);
    expect(findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel)).not.toBeNull();

    // 2. Import cover from URL with writeSidecar=false still writes sidecar cover
    rmSync(findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel)!, { force: true });
    const urlRes = await ctx.app.request(`/api/books/${bookId}/cover/from-url`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        url: 'https://m.media-amazon.com/images/I/test-cover.jpg',
        writeSidecar: false,
      }),
    });
    expect(urlRes.status).toBe(200);
    const urlJson = (await urlRes.json()) as { sidecarWritten: boolean };
    expect(urlJson.sidecarWritten).toBe(true);
    expect(findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel)).not.toBeNull();

    // 3. Match apply with writeSidecar=false still writes sidecar cover (without metadata.json)
    rmSync(findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel)!, { force: true });
    const matchRes = await ctx.app.request(`/api/books/${bookId}/audible/apply`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Matched Title',
        coverUrl: 'https://m.media-amazon.com/images/I/test-cover.jpg',
        writeSidecar: false,
      }),
    });
    expect(matchRes.status).toBe(200);
    expect(findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel)).not.toBeNull();
    expect(existsSync(join(bookDir, 'metadata.json'))).toBe(false);

    // 4. Embedded file metadata import with writeSidecar=false still writes sidecar cover
    rmSync(findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel)!, { force: true });
    const importRes = await ctx.app.request(`/api/books/${bookId}/metadata-sources/import`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        source: 'file',
        importCover: true,
        writeSidecar: false,
      }),
    });
    expect(importRes.status).toBe(200);
    expect(findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel)).not.toBeNull();
    expect(existsSync(join(bookDir, 'metadata.json'))).toBe(false);
  });

  it('writeSidecarCoverFromBytesOrCache falls back to cached cover when rawBytes is unsupported or missing', async () => {
    ctx = createTestContext();
    const bookRel = 'Author C/Fallback Book';
    const bookDir = join(ctx.audiobooksDir, bookRel);
    mkdirSync(bookDir, { recursive: true });

    const cachedPath = join(ctx.config.coversDir, 'fallback-test.jpg');
    await createCoverImage(cachedPath, '#884422');

    // Unsupported rawBytes (not JPG/PNG/WebP) should fall back to cachedPath
    const nonImageBytes = new Uint8Array([0x42, 0x4d, 0x00, 0x01]);
    const written = writeSidecarCoverFromBytesOrCache({
      audiobooksDir: ctx.audiobooksDir,
      bookRelativePath: bookRel,
      rawBytes: nonImageBytes,
      cachedCoverPath: cachedPath,
    });
    expect(written).toBe(join(bookDir, 'cover.jpg'));
    expect(existsSync(join(bookDir, 'cover.jpg'))).toBe(true);
    expect(readFileSync(join(bookDir, 'cover.jpg'))).toEqual(readFileSync(cachedPath));

    // Also works when rawBytes is omitted
    rmSync(join(bookDir, 'cover.jpg'), { force: true });
    writeFileSync(join(bookDir, 'cover.png'), new Uint8Array([1, 2, 3]));
    const writtenFromCache = writeSidecarCoverFromBytesOrCache({
      audiobooksDir: ctx.audiobooksDir,
      bookRelativePath: bookRel,
      cachedCoverPath: cachedPath,
    });
    expect(writtenFromCache).toBe(join(bookDir, 'cover.jpg'));
    expect(existsSync(join(bookDir, 'cover.jpg'))).toBe(true);
    // Stale alternate extension should be cleaned up
    expect(existsSync(join(bookDir, 'cover.png'))).toBe(false);
  });

  it('respects global writeSidecarMetadata and writeSidecarCover admin toggles independently', async () => {
    const coverFixtureDir = join(createTestContext().rootDir);
    const remoteCoverFile = join(coverFixtureDir, 'remote.jpg');
    await createCoverImage(remoteCoverFile, '#33aa55');
    const remoteCoverBytes = readFileSync(remoteCoverFile);
    rmSync(coverFixtureDir, { recursive: true, force: true });

    const mockFetch = (async () =>
      new Response(new Uint8Array(remoteCoverBytes), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      })) as unknown as typeof fetch;

    ctx = createTestContext();
    ctx.deps.fetchFn = mockFetch;
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // 1. Both settings default to true
    const initSettingsRes = await ctx.app.request('/api/admin/settings', {
      headers: adminHeaders,
    });
    expect(initSettingsRes.status).toBe(200);
    const initSettings = (await initSettingsRes.json()) as {
      writeSidecarMetadata: boolean;
      writeSidecarCover: boolean;
    };
    expect(initSettings.writeSidecarMetadata).toBe(true);
    expect(initSettings.writeSidecarCover).toBe(true);

    const bookRel = 'Author Toggle/Toggle Book';
    const bookDir = join(ctx.audiobooksDir, bookRel);
    mkdirSync(bookDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(bookDir, 'Toggle Book.m4b'), ctx.rootDir, {
      title: 'Toggle Book',
      artist: 'Author Toggle',
      chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      includeCover: true,
    });

    // 2. Disable cover sidecars, keep metadata sidecars enabled -> scan does not write cover.*
    const disableCoverRes = await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ writeSidecarCover: false }),
    });
    expect(disableCoverRes.status).toBe(200);

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; coverPath: string | null }> };
    const book = listJson.items[0]!;
    expect(book.coverPath).not.toBeNull();
    expect(findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel)).toBeNull();

    // Direct cover upload does not write cover.* when writeSidecarCover is false
    const uploadRes = await ctx.app.request(`/api/books/${book.id}/cover?writeSidecar=true`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'image/jpeg',
      },
      body: remoteCoverBytes,
    });
    expect(uploadRes.status).toBe(200);
    const uploadJson = (await uploadRes.json()) as { sidecarWritten: boolean };
    expect(uploadJson.sidecarWritten).toBe(false);
    expect(findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel)).toBeNull();

    // Metadata edit STILL writes metadata.json because writeSidecarMetadata is still true
    const editMetaRes = await ctx.app.request(`/api/books/${book.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'Updated With Metadata Sidecar', writeSidecar: true }),
    });
    expect(editMetaRes.status).toBe(200);
    expect(existsSync(join(bookDir, 'metadata.json'))).toBe(true);

    // 3. Disable metadata sidecars and re-enable cover sidecars
    rmSync(join(bookDir, 'metadata.json'), { force: true });
    const flipRes = await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ writeSidecarMetadata: false, writeSidecarCover: true }),
    });
    expect(flipRes.status).toBe(200);

    // Metadata edit no longer writes metadata.json
    const editNoMetaRes = await ctx.app.request(`/api/books/${book.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'Updated Without Metadata Sidecar', writeSidecar: true }),
    });
    expect(editNoMetaRes.status).toBe(200);
    const editNoMetaJson = (await editNoMetaRes.json()) as { sidecarWritten: boolean };
    expect(editNoMetaJson.sidecarWritten).toBe(false);
    expect(existsSync(join(bookDir, 'metadata.json'))).toBe(false);

    // Cover URL import DOES write cover.* again
    const urlRes = await ctx.app.request(`/api/books/${book.id}/cover/from-url`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        url: 'https://m.media-amazon.com/images/I/test-cover.jpg',
        writeSidecar: false,
      }),
    });
    expect(urlRes.status).toBe(200);
    const urlJson = (await urlRes.json()) as { sidecarWritten: boolean };
    expect(urlJson.sidecarWritten).toBe(true);
    expect(findExistingSidecarCoverPath(ctx.audiobooksDir, bookRel)).not.toBeNull();
  });
});
