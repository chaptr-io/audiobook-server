import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COVER_THUMB_MAX_DIMENSION, getCoverThumbsDir } from '../src/lib/cover-thumbs';
import { inspectImageBytes } from '../src/lib/image-info';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

async function createTestImage(
  destPath: string,
  width: number,
  height: number,
  color: string
): Promise<void> {
  const proc = Bun.spawn(
    [
      'ffmpeg',
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=${width}x${height}:d=0.1`,
      '-frames:v',
      '1',
      destPath,
    ],
    { stdout: 'pipe', stderr: 'pipe' }
  );
  const code = await proc.exited;
  if (code !== 0) {
    const err = await new Response(proc.stderr).text();
    throw new Error(`ffmpeg test image failed: ${err}`);
  }
}

describe('Cover Thumbnails (?size=thumb)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('serves a cached 500x500 WebP thumbnail for large covers, supports 304 ETag, invalidates on upload, and cleans up on delete', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
    };

    const bookDir = join(ctx.audiobooksDir, 'Author One', 'Big Cover Book');
    mkdirSync(bookDir, { recursive: true });
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Big Cover Book',
    });
    await createTestImage(join(bookDir, 'cover.jpg'), 1200, 1200, '0x1e3a8a');

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    const listBody = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string; hasCover: boolean; coverUrl: string | null }> };
    expect(listBody.items.length).toBe(1);
    const bookId = listBody.items[0]!.id;
    const initialCoverUrl = listBody.items[0]!.coverUrl!;
    expect(listBody.items[0]!.hasCover).toBe(true);
    expect(initialCoverUrl).toMatch(new RegExp(`^/api/books/${bookId}/cover\\?v=[0-9a-f]{16}$`));

    // 1. Default full cover remains full 1200x1200; bare URL uses no-cache, versioned URL is immutable
    const fullRes = await ctx.app.request(`/api/books/${bookId}/cover`, {
      headers: authHeaders,
    });
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get('cache-control')).toBe('private, no-cache');
    const fullBytes = new Uint8Array(await fullRes.arrayBuffer());
    const fullMeta = inspectImageBytes(fullBytes);
    expect(fullMeta.width).toBe(1200);
    expect(fullMeta.height).toBe(1200);
    const fullEtag = fullRes.headers.get('etag');
    expect(fullEtag).toBeTruthy();

    // 2. Concurrent ?size=thumb requests return a 500x500 WebP thumbnail & cache it on disk
    const versionedThumbUrl = `${initialCoverUrl}&size=thumb`;
    const [thumbRes1, thumbRes2] = await Promise.all([
      ctx.app.request(versionedThumbUrl, { headers: authHeaders }),
      ctx.app.request(`/api/books/${bookId}/cover?size=thumb`, { headers: authHeaders }),
    ]);
    expect(thumbRes1.status).toBe(200);
    expect(thumbRes2.status).toBe(200);
    expect(thumbRes1.headers.get('content-type')).toBe('image/webp');
    expect(thumbRes1.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(thumbRes2.headers.get('cache-control')).toBe('private, no-cache');

    const thumbBytes1 = new Uint8Array(await thumbRes1.arrayBuffer());
    const thumbBytes2 = new Uint8Array(await thumbRes2.arrayBuffer());
    const thumbMeta1 = inspectImageBytes(thumbBytes1);
    expect(thumbMeta1.mimeType).toBe('image/webp');
    expect(thumbMeta1.width).toBe(COVER_THUMB_MAX_DIMENSION);
    expect(thumbMeta1.height).toBe(COVER_THUMB_MAX_DIMENSION);
    expect(thumbMeta1.sha256).toBe(inspectImageBytes(thumbBytes2).sha256);

    const thumbEtag = thumbRes1.headers.get('etag');
    expect(thumbEtag).toBeTruthy();
    expect(thumbEtag).not.toBe(fullEtag);

    const thumbFilePath = join(getCoverThumbsDir(ctx.config.coversDir), `${bookId}.webp`);
    expect(existsSync(thumbFilePath)).toBe(true);

    // 3. ETag conditional request returns 304
    const notModRes = await ctx.app.request(`/api/books/${bookId}/cover?size=thumb`, {
      headers: {
        ...authHeaders,
        'If-None-Match': thumbEtag!,
      },
    });
    expect(notModRes.status).toBe(304);

    // 4. Uploading a new cover invalidates the cached thumbnail and serves the updated image
    const newCoverPath = join(ctx.rootDir, 'new-cover.jpg');
    await createTestImage(newCoverPath, 1000, 800, '0xd97706');
    const newCoverBytes = readFileSync(newCoverPath);

    const uploadRes = await ctx.app.request(`/api/books/${bookId}/cover?writeSidecar=false`, {
      method: 'PUT',
      headers: {
        ...authHeaders,
        'Content-Type': 'image/jpeg',
      },
      body: newCoverBytes,
    });
    expect(uploadRes.status).toBe(200);
    const uploadJson = (await uploadRes.json()) as { coverUrl: string; sidecarWritten: boolean };
    expect(uploadJson.coverUrl).toMatch(
      new RegExp(`^/api/books/${bookId}/cover\\?v=[0-9a-f]{16}$`)
    );
    expect(uploadJson.coverUrl).not.toBe(initialCoverUrl);
    expect(existsSync(thumbFilePath)).toBe(false);

    const refreshedThumbRes = await ctx.app.request(`${uploadJson.coverUrl}&size=thumb`, {
      headers: authHeaders,
    });
    expect(refreshedThumbRes.status).toBe(200);
    expect(refreshedThumbRes.headers.get('cache-control')).toBe(
      'private, max-age=31536000, immutable'
    );
    const staleVersionThumbRes = await ctx.app.request(versionedThumbUrl, { headers: authHeaders });
    expect(staleVersionThumbRes.status).toBe(200);
    expect(staleVersionThumbRes.headers.get('cache-control')).toBe('private, no-cache');
    const refreshedBytes = new Uint8Array(await refreshedThumbRes.arrayBuffer());
    const refreshedMeta = inspectImageBytes(refreshedBytes);
    expect(refreshedMeta.mimeType).toBe('image/webp');
    expect(refreshedMeta.width).toBe(500);
    expect(refreshedMeta.height).toBe(400);
    expect(refreshedMeta.sha256).not.toBe(thumbMeta1.sha256);
    expect(existsSync(thumbFilePath)).toBe(true);

    // 5. Deleting the book cleans up both cached full cover and cached thumbnail
    const deleteRes = await ctx.app.request('/api/books/batch/delete/start', {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: [bookId], mode: 'db_only' }),
    });
    expect(deleteRes.status).toBe(202);
    const deleteJob = (await deleteRes.json()) as { jobId: string };
    await ctx.deps.batchJobs.waitForJob(deleteJob.jobId);
    expect(existsSync(thumbFilePath)).toBe(false);
  });

  it('passes through already-small covers without re-encoding a duplicate thumbnail', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
    };

    const bookDir = join(ctx.audiobooksDir, 'Author Two', 'Small Cover Book');
    mkdirSync(bookDir, { recursive: true });
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Small Cover Book',
    });
    await createTestImage(join(bookDir, 'cover.png'), 200, 200, '0x047857');

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    const listBody = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listBody.items[0]!.id;

    const thumbRes = await ctx.app.request(`/api/books/${bookId}/cover?size=thumb`, {
      headers: authHeaders,
    });
    expect(thumbRes.status).toBe(200);
    const thumbBytes = new Uint8Array(await thumbRes.arrayBuffer());
    const thumbMeta = inspectImageBytes(thumbBytes);
    expect(thumbMeta.width).toBe(200);
    expect(thumbMeta.height).toBe(200);
    expect(thumbMeta.mimeType).toBe('image/png');

    const thumbFilePath = join(getCoverThumbsDir(ctx.config.coversDir), `${bookId}.webp`);
    expect(existsSync(thumbFilePath)).toBe(false);
  });

  it('queues concurrent thumbnail encodes across multiple distinct books cleanly under the limiter', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
    };

    const colors = ['0x1e3a8a', '0x7c2d12', '0x065f46', '0x581c87', '0x991b1b'];
    for (let i = 0; i < colors.length; i++) {
      const bookDir = join(ctx.audiobooksDir, `Batch Author ${i}`, `Batch Cover ${i}`);
      mkdirSync(bookDir, { recursive: true });
      await createMp3Fixture(join(bookDir, '01.mp3'), {
        durationSec: 1.0,
        frequency: 400 + i * 25,
        title: `Batch Cover ${i}`,
      });
      await createTestImage(join(bookDir, 'cover.jpg'), 1000, 1000, colors[i]!);
    }

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    const listBody = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string }> };
    expect(listBody.items).toHaveLength(colors.length);

    // Fire simultaneous thumbnail requests for all 5 books (exceeding MAX_CONCURRENT_THUMB_ENCODES=2)
    const responses = await Promise.all(
      listBody.items.map((b) =>
        ctx.app.request(`/api/books/${b.id}/cover?size=thumb`, { headers: authHeaders })
      )
    );
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/webp');
      const meta = inspectImageBytes(new Uint8Array(await res.arrayBuffer()));
      expect(meta.width).toBe(COVER_THUMB_MAX_DIMENSION);
      expect(meta.height).toBe(COVER_THUMB_MAX_DIMENSION);
    }
  });

  it('accepts multipart cover uploads with generic application/octet-stream MIME type when image bytes are valid', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
    };

    const bookDir = join(ctx.audiobooksDir, 'Author Generic', 'Octet Cover Book');
    mkdirSync(bookDir, { recursive: true });
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Octet Cover Book',
    });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    const listBody = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listBody.items[0]!.id;

    const coverPath = join(ctx.rootDir, 'generic-cover.jpg');
    await createTestImage(coverPath, 600, 600, '0xb45309');
    const coverBytes = readFileSync(coverPath);

    const validForm = new FormData();
    validForm.append(
      'file',
      new File([coverBytes], 'cover-upload', { type: 'application/octet-stream' })
    );
    const uploadRes = await ctx.app.request(`/api/books/${bookId}/cover?writeSidecar=false`, {
      method: 'PUT',
      headers: authHeaders,
      body: validForm,
    });
    expect(uploadRes.status).toBe(200);
    const uploadJson = (await uploadRes.json()) as { coverUrl: string };
    expect(uploadJson.coverUrl).toMatch(
      new RegExp(`^/api/books/${bookId}/cover\\?v=[0-9a-f]{16}$`)
    );

    const invalidOctetForm = new FormData();
    invalidOctetForm.append(
      'file',
      new File([new TextEncoder().encode('not-an-image')], 'bad.bin', {
        type: 'application/octet-stream',
      })
    );
    const invalidOctetRes = await ctx.app.request(`/api/books/${bookId}/cover?writeSidecar=false`, {
      method: 'PUT',
      headers: authHeaders,
      body: invalidOctetForm,
    });
    expect(invalidOctetRes.status).toBe(400);

    const gifForm = new FormData();
    gifForm.append('file', new File([coverBytes], 'cover.gif', { type: 'image/gif' }));
    const gifRes = await ctx.app.request(`/api/books/${bookId}/cover?writeSidecar=false`, {
      method: 'PUT',
      headers: authHeaders,
      body: gifForm,
    });
    expect(gifRes.status).toBe(400);
  });
});
