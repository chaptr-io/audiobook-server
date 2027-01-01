import { afterEach, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { moveBooksToRecycleBin } from '../src/services/recycle-bin';
import { createM4bWithChaptersAndCover, createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Authenticated HTTP Range Streaming & Resumable Downloads', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('supports HEAD, 200, 206 Range probes (bytes=0-1, open-ended, suffix), 416, ETag 304, Bearer & Cookie auth, and downloads', async () => {
    ctx = createTestContext();
    const user = await registerUser(ctx.app, 'streamer', 'password1234', 'Web & iPhone');
    const bearerHeaders = { Authorization: `Bearer ${user.body.accessToken}` };
    const cookieHeaders = { Cookie: user.cookieHeader };

    const m4bPath = join(ctx.audiobooksDir, 'RangeBook.m4b');
    const mp3Path = join(ctx.audiobooksDir, 'RangeTrack.mp3');
    await createM4bWithChaptersAndCover(m4bPath, ctx.rootDir, {
      title: 'Range Book',
      artist: 'Test Author',
      chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1500 }],
      includeCover: false,
    });
    await createMp3Fixture(mp3Path, { durationSec: 1.5, title: 'Range Track' });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: bearerHeaders });
    const booksJson = (await (
      await ctx.app.request('/api/books', { headers: bearerHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const m4bBook = booksJson.items.find((b) => b.title === 'Range Book')!;
    const mp3Book = booksJson.items.find((b) => b.title === 'Range Track')!;

    const m4bDetail = (await (
      await ctx.app.request(`/api/books/${m4bBook.id}`, { headers: bearerHeaders })
    ).json()) as {
      tracks: Array<{ id: string; sizeBytes: number; streamUrl: string; downloadUrl: string }>;
    };
    const mp3Detail = (await (
      await ctx.app.request(`/api/books/${mp3Book.id}`, { headers: bearerHeaders })
    ).json()) as { tracks: Array<{ id: string; streamUrl: string }> };

    const m4bTrack = m4bDetail.tracks[0]!;
    const rawM4bBytes = new Uint8Array(await Bun.file(m4bPath).arrayBuffer());

    // 1. Unauthenticated request rejected
    const unauth = await ctx.app.request(m4bTrack.streamUrl);
    expect(unauth.status).toBe(401);

    // 2. HEAD probe (iOS AVPlayer / Safari)
    const headRes = await ctx.app.request(m4bTrack.streamUrl, {
      method: 'HEAD',
      headers: bearerHeaders,
    });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('content-type')).toBe('audio/mp4');
    expect(headRes.headers.get('accept-ranges')).toBe('bytes');
    expect(headRes.headers.get('content-length')).toBe(String(rawM4bBytes.byteLength));
    expect((await headRes.arrayBuffer()).byteLength).toBe(0);
    const etag = headRes.headers.get('etag')!;
    expect(etag).toBeTruthy();

    // 3. MP3 served as audio/mpeg via HttpOnly Cookie auth (web <audio>)
    const mp3Head = await ctx.app.request(mp3Detail.tracks[0]!.streamUrl, {
      method: 'HEAD',
      headers: cookieHeaders,
    });
    expect(mp3Head.status).toBe(200);
    expect(mp3Head.headers.get('content-type')).toBe('audio/mpeg');

    // 4. bytes=0-1 probe (classic AVPlayer range probe) via Cookie auth
    const probeRes = await ctx.app.request(m4bTrack.streamUrl, {
      headers: { ...cookieHeaders, Range: 'bytes=0-1' },
    });
    expect(probeRes.status).toBe(206);
    expect(probeRes.headers.get('content-range')).toBe(`bytes 0-1/${rawM4bBytes.byteLength}`);
    expect(probeRes.headers.get('content-length')).toBe('2');
    const probeBytes = new Uint8Array(await probeRes.arrayBuffer());
    expect(Array.from(probeBytes)).toEqual(Array.from(rawM4bBytes.slice(0, 2)));

    // 5. Open-ended range bytes=100- via Bearer auth
    const openRes = await ctx.app.request(m4bTrack.streamUrl, {
      headers: { ...bearerHeaders, Range: 'bytes=100-' },
    });
    expect(openRes.status).toBe(206);
    expect(openRes.headers.get('content-range')).toBe(
      `bytes 100-${rawM4bBytes.byteLength - 1}/${rawM4bBytes.byteLength}`
    );
    const openBytes = new Uint8Array(await openRes.arrayBuffer());
    expect(openBytes.byteLength).toBe(rawM4bBytes.byteLength - 100);
    expect(Array.from(openBytes.slice(0, 16))).toEqual(Array.from(rawM4bBytes.slice(100, 116)));

    // 6. Suffix range bytes=-64
    const suffixRes = await ctx.app.request(m4bTrack.streamUrl, {
      headers: { ...bearerHeaders, Range: 'bytes=-64' },
    });
    expect(suffixRes.status).toBe(206);
    const suffixBytes = new Uint8Array(await suffixRes.arrayBuffer());
    expect(suffixBytes.byteLength).toBe(64);
    expect(Array.from(suffixBytes)).toEqual(Array.from(rawM4bBytes.slice(-64)));

    // 7. Out-of-bounds range -> 416 Range Not Satisfiable
    const invalidRangeRes = await ctx.app.request(m4bTrack.streamUrl, {
      headers: { ...bearerHeaders, Range: 'bytes=99999999-' },
    });
    expect(invalidRangeRes.status).toBe(416);
    expect(invalidRangeRes.headers.get('content-range')).toBe(`bytes */${rawM4bBytes.byteLength}`);

    // 8. ETag conditional GET -> 304 Not Modified
    const notModRes = await ctx.app.request(m4bTrack.streamUrl, {
      headers: { ...bearerHeaders, 'If-None-Match': etag },
    });
    expect(notModRes.status).toBe(304);

    // 9. Resumable download endpoint includes Content-Disposition: attachment + supports Range
    const dlRes = await ctx.app.request(m4bTrack.downloadUrl, {
      headers: { ...bearerHeaders, Range: 'bytes=0-15' },
    });
    expect(dlRes.status).toBe(206);
    expect(dlRes.headers.get('content-disposition')).toContain(
      'attachment; filename="RangeBook.m4b"'
    );
    expect((await dlRes.arrayBuffer()).byteLength).toBe(16);
  });

  it('allows admins to fetch and stream recycled books while blocking non-admins', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin_recycle', 'password1234', 'Web');
    const listener = await registerUser(ctx.app, 'listener_recycle', 'password1234', 'Web');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const listenerHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };

    const mp3Path = join(ctx.audiobooksDir, 'RecycledTrack.mp3');
    await createMp3Fixture(mp3Path, { durationSec: 1.5, title: 'Recycled Track' });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const booksJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };
    const book = booksJson.items[0]!;

    const moveRes = await moveBooksToRecycleBin(ctx.deps, [book.id], admin.body.user.id);
    expect(moveRes.trashedCount).toBe(1);
    expect(moveRes.filesMovedCount).toBe(1);

    // Admin can still fetch book detail with tracks
    const adminBookRes = await ctx.app.request(`/api/books/${book.id}`, { headers: adminHeaders });
    expect(adminBookRes.status).toBe(200);
    const adminBookJson = (await adminBookRes.json()) as {
      tracks: Array<{ id: string; streamUrl: string }>;
    };
    expect(adminBookJson.tracks.length).toBe(1);

    // Admin can stream the recycled track
    const adminStreamRes = await ctx.app.request(adminBookJson.tracks[0]!.streamUrl, {
      headers: { ...adminHeaders, Range: 'bytes=0-15' },
    });
    expect(adminStreamRes.status).toBe(206);
    expect((await adminStreamRes.arrayBuffer()).byteLength).toBe(16);

    // Non-admin cannot fetch book detail or stream recycled track
    const listenerBookRes = await ctx.app.request(`/api/books/${book.id}`, {
      headers: listenerHeaders,
    });
    expect(listenerBookRes.status).toBe(404);

    const listenerStreamRes = await ctx.app.request(adminBookJson.tracks[0]!.streamUrl, {
      headers: listenerHeaders,
    });
    expect(listenerStreamRes.status).toBe(404);
  });

  it('honors If-Range header: returns 206 on ETag match and 200 full file on mismatch', async () => {
    ctx = createTestContext();
    const user = await registerUser(ctx.app, 'ifrangeuser');
    const authHeaders = { Authorization: `Bearer ${user.body.accessToken}` };

    const mp3Path = join(ctx.audiobooksDir, 'IfRangeTrack.mp3');
    await createMp3Fixture(mp3Path, { durationSec: 1.5, title: 'IfRange Track' });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });
    const booksJson = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const detail = (await (
      await ctx.app.request(`/api/books/${booksJson.items[0]!.id}`, { headers: authHeaders })
    ).json()) as { tracks: Array<{ streamUrl: string }> };
    const streamUrl = detail.tracks[0]!.streamUrl;

    const fullRes = await ctx.app.request(streamUrl, { headers: authHeaders });
    expect(fullRes.status).toBe(200);
    const etag = fullRes.headers.get('etag');
    const fullSize = (await fullRes.arrayBuffer()).byteLength;
    expect(etag).toBeTruthy();

    // Matching If-Range -> 206 Partial Content
    const matchRes = await ctx.app.request(streamUrl, {
      headers: { ...authHeaders, Range: 'bytes=0-31', 'If-Range': etag! },
    });
    expect(matchRes.status).toBe(206);
    expect((await matchRes.arrayBuffer()).byteLength).toBe(32);

    // Mismatched If-Range -> 200 OK with full file
    const mismatchRes = await ctx.app.request(streamUrl, {
      headers: { ...authHeaders, Range: 'bytes=0-31', 'If-Range': '"stale-etag"' },
    });
    expect(mismatchRes.status).toBe(200);
    expect((await mismatchRes.arrayBuffer()).byteLength).toBe(fullSize);
  });
});
