import { afterEach, describe, expect, it } from 'bun:test';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Download Check & Track Fingerprints API', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('exposes track fingerprints on GET /api/books/:id and checks status via POST /api/books/download-check', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const user = await registerUser(ctx.app, 'listener');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const userHeaders = {
      Authorization: `Bearer ${user.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const book1Path = join(ctx.audiobooksDir, 'Author A', 'Active Book', '01.mp3');
    const book2Path = join(ctx.audiobooksDir, 'Author B', 'To Remove', '01.mp3');
    await createMp3Fixture(book1Path, {
      title: 'Active Book',
      artist: 'Author A',
      durationSec: 1.5,
    });
    await createMp3Fixture(book2Path, { title: 'To Remove', artist: 'Author B', durationSec: 1.5 });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };
    const activeBook = listJson.items.find((b) => b.title === 'Active Book')!;
    const removedBook = listJson.items.find((b) => b.title === 'To Remove')!;

    const detailRes = await ctx.app.request(`/api/books/${activeBook.id}`, {
      headers: userHeaders,
    });
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      tracks: Array<{ id: string; fingerprint: string; sizeBytes: number; durationSec: number }>;
    };
    expect(detailBody.tracks.length).toBe(1);
    expect(detailBody.tracks[0]!.fingerprint.length).toBeGreaterThan(10);

    // Soft-delete Book 2 by removing its file and rescanning
    rmSync(book2Path, { force: true });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const missingUuid = '00000000-0000-4000-8000-000000000999';
    const checkRes = await ctx.app.request('/api/books/download-check', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({
        bookIds: [activeBook.id, removedBook.id, missingUuid],
      }),
    });
    expect(checkRes.status).toBe(200);
    const checkBody = (await checkRes.json()) as {
      items: Record<
        string,
        {
          status: 'ok' | 'missing';
          title: string | null;
          tracks: Array<{
            id: string;
            fingerprint: string;
            sizeBytes: number;
            durationSec: number;
          }>;
        }
      >;
    };

    expect(checkBody.items[activeBook.id]!.status).toBe('ok');
    expect(checkBody.items[activeBook.id]!.title).toBe('Active Book');
    expect(checkBody.items[activeBook.id]!.tracks).toEqual([
      {
        id: detailBody.tracks[0]!.id,
        fingerprint: detailBody.tracks[0]!.fingerprint,
        sizeBytes: detailBody.tracks[0]!.sizeBytes,
        durationSec: detailBody.tracks[0]!.durationSec,
      },
    ]);

    expect(checkBody.items[removedBook.id]!.status).toBe('missing');
    expect(checkBody.items[removedBook.id]!.tracks).toEqual([]);
    expect(checkBody.items[missingUuid]!.status).toBe('missing');
  });
});
