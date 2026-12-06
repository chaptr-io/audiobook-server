import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('GET /api/books/org-status and SQL-level pagination', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('returns org-status map with ETag/304 for admins, 403 for listeners, and paginates /api/books accurately in SQL', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const listenerHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };

    for (const title of ['Alpha Book', 'Beta Book', 'Gamma Book']) {
      const bookDir = join(ctx.audiobooksDir, 'Author One', title);
      mkdirSync(bookDir, { recursive: true });
      await createMp3Fixture(join(bookDir, '01.mp3'), {
        durationSec: 1.5,
        title,
        artist: 'Author One',
        album: title,
      });
    }

    const libsRes = await ctx.app.request('/api/libraries', { headers: adminHeaders });
    expect(libsRes.status).toBe(200);
    const libsJson = (await libsRes.json()) as { items: Array<{ id: string }> };
    const libraryId = libsJson.items[0]!.id;

    const scanRes = await ctx.app.request(`/api/libraries/${libraryId}/scan`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    // 1. SQL-level pagination fast path
    const page1Res = await ctx.app.request(
      `/api/books?libraryId=${libraryId}&compact=true&includeOrgStatus=false&limit=1&offset=0`,
      { headers: adminHeaders }
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      total: number;
      limit: number;
      offset: number;
      items: Array<{ id: string; title: string; isOrganized: boolean | null }>;
    };
    expect(page1.total).toBe(3);
    expect(page1.items.length).toBe(1);
    expect(page1.items[0]!.title).toBe('Alpha Book');
    expect(page1.items[0]!.isOrganized).toBeNull();

    const page2Res = await ctx.app.request(
      `/api/books?libraryId=${libraryId}&compact=true&includeOrgStatus=false&limit=1&offset=1`,
      { headers: adminHeaders }
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as {
      total: number;
      items: Array<{ id: string; title: string }>;
    };
    expect(page2.total).toBe(3);
    expect(page2.items.length).toBe(1);
    expect(page2.items[0]!.title).toBe('Beta Book');

    const emptyPageRes = await ctx.app.request(
      `/api/books?libraryId=${libraryId}&compact=true&includeOrgStatus=false&limit=1&offset=10`,
      { headers: adminHeaders }
    );
    expect(emptyPageRes.status).toBe(200);
    const emptyPage = (await emptyPageRes.json()) as { total: number; items: unknown[] };
    expect(emptyPage.total).toBe(3);
    expect(emptyPage.items.length).toBe(0);

    // 2. GET /api/books/org-status (admin-only + ETag/304)
    const forbiddenRes = await ctx.app.request(`/api/books/org-status?libraryId=${libraryId}`, {
      headers: listenerHeaders,
    });
    expect(forbiddenRes.status).toBe(403);

    const orgRes = await ctx.app.request(`/api/books/org-status?libraryId=${libraryId}`, {
      headers: adminHeaders,
    });
    expect(orgRes.status).toBe(200);
    const orgEtag = orgRes.headers.get('etag');
    expect(orgEtag).toBeTruthy();
    const orgJson = (await orgRes.json()) as { statuses: Record<string, boolean> };
    expect(Object.keys(orgJson.statuses).length).toBe(3);
    expect(typeof orgJson.statuses[page1.items[0]!.id]).toBe('boolean');

    const org304Res = await ctx.app.request(`/api/books/org-status?libraryId=${libraryId}`, {
      headers: { ...adminHeaders, 'If-None-Match': orgEtag! },
    });
    expect(org304Res.status).toBe(304);
  });
});
