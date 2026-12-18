import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestContext, type TestContext } from '../../tests/helpers/test-app';

function makeEntries(prefix: string, count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    version: `1.${count - idx}.0`,
    date: '2026-12-18',
    title: `${prefix} release ${count - idx}`,
    changes: [`Change for ${prefix} ${count - idx}`],
  }));
}

describe('GET /api/changelog', () => {
  let ctx: TestContext;
  let distDir: string | null = null;

  afterEach(() => {
    ctx?.cleanup();
    if (distDir) {
      rmSync(distDir, { recursive: true, force: true });
      distDir = null;
    }
  });

  function setupWithChangelog(webCount: number, androidCount: number) {
    distDir = mkdtempSync(join(tmpdir(), 'audiobook-changelog-test-'));
    const payload = {
      web: makeEntries('Web', webCount),
      android: makeEntries('Android', androidCount),
    };
    writeFileSync(join(distDir, 'changelog.json'), JSON.stringify(payload), 'utf-8');
    ctx = createTestContext({ WEB_DIST_DIR: distDir });
    return payload;
  }

  it('paginates web entries and returns only the requested page', async () => {
    const payload = setupWithChangelog(45, 25);

    const res1 = await ctx.app.request('/api/changelog?platform=web&page=1&limit=20');
    expect(res1.status).toBe(200);
    expect(res1.headers.get('cache-control')).toBe('no-store');
    const body1 = (await res1.json()) as {
      platform: string;
      items: Array<{ version: string }>;
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      latestWebVersion: string | null;
      latestAndroidVersion: string | null;
    };

    expect(body1.platform).toBe('web');
    expect(body1.page).toBe(1);
    expect(body1.limit).toBe(20);
    expect(body1.total).toBe(45);
    expect(body1.totalPages).toBe(3);
    expect(body1.items).toHaveLength(20);
    expect(body1.items[0]?.version).toBe(payload.web[0]?.version);
    expect(body1.latestWebVersion).toBe(payload.web[0]!.version);
    expect(body1.latestAndroidVersion).toBe(payload.android[0]!.version);

    const res3 = await ctx.app.request('/api/changelog?platform=web&page=3&limit=20');
    expect(res3.status).toBe(200);
    const body3 = (await res3.json()) as typeof body1;
    expect(body3.page).toBe(3);
    expect(body3.items).toHaveLength(5);
    expect(body3.items[4]?.version).toBe(payload.web[44]?.version);
  });

  it('paginates android entries and clamps out-of-range pages to totalPages', async () => {
    const payload = setupWithChangelog(10, 25);

    const res = await ctx.app.request('/api/changelog?platform=android&page=99&limit=10');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      platform: string;
      items: Array<{ version: string }>;
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      latestWebVersion: string | null;
      latestAndroidVersion: string | null;
    };

    expect(body.platform).toBe('android');
    expect(body.page).toBe(3);
    expect(body.total).toBe(25);
    expect(body.totalPages).toBe(3);
    expect(body.items).toHaveLength(5);
    expect(body.items[0]?.version).toBe(payload.android[20]?.version);
    expect(body.latestWebVersion).toBe(payload.web[0]!.version);
    expect(body.latestAndroidVersion).toBe(payload.android[0]!.version);
  });

  it('invalidates the in-memory cache when changelog.json is updated on disk', async () => {
    setupWithChangelog(5, 3);

    const res1 = await ctx.app.request('/api/changelog?platform=web&page=1&limit=10');
    const body1 = (await res1.json()) as { total: number; latestWebVersion: string | null };
    expect(body1.total).toBe(5);
    expect(body1.latestWebVersion).toBe('1.5.0');

    const updated = {
      web: makeEntries('Web', 6),
      android: makeEntries('Android', 3),
    };
    writeFileSync(join(distDir!, 'changelog.json'), JSON.stringify(updated), 'utf-8');

    const res2 = await ctx.app.request('/api/changelog?platform=web&page=1&limit=10');
    const body2 = (await res2.json()) as { total: number; latestWebVersion: string | null };
    expect(body2.total).toBe(6);
    expect(body2.latestWebVersion).toBe('1.6.0');
  });

  it('returns an empty paginated payload when changelog.json is missing', async () => {
    distDir = mkdtempSync(join(tmpdir(), 'audiobook-changelog-empty-'));
    ctx = createTestContext({ WEB_DIST_DIR: distDir });

    const res = await ctx.app.request('/api/changelog?platform=web&page=1&limit=20');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: unknown[];
      total: number;
      totalPages: number;
      latestWebVersion: string | null;
      latestAndroidVersion: string | null;
    };
    expect(body.items).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.totalPages).toBe(1);
    expect(body.latestWebVersion).toBeNull();
    expect(body.latestAndroidVersion).toBeNull();
  });

  it('filters entries by changelog text, version number, and date (ISO and formatted)', async () => {
    distDir = mkdtempSync(join(tmpdir(), 'audiobook-changelog-search-'));
    const payload = {
      web: [
        {
          version: '1.42.0',
          date: '2026-12-18',
          title: 'Playback Speed Presets',
          changes: ['Added quick 1.25x and 1.75x buttons to the mini player'],
        },
        {
          version: '1.41.0',
          date: '2026-11-05',
          title: 'Offline Downloads',
          changes: ['Improved background download resume reliability'],
        },
        {
          version: '1.40.0',
          date: '2026-10-20',
          title: 'Dark Mode Polish',
          changes: ['Fixed contrast on OLED theme cards'],
        },
      ],
      android: [
        {
          version: '1.14.0',
          date: '2026-12-18',
          title: 'Android Auto Chapters',
          changes: ['Fixed chapter skipping on Bluetooth headsets'],
        },
      ],
    };
    writeFileSync(join(distDir, 'changelog.json'), JSON.stringify(payload), 'utf-8');
    ctx = createTestContext({ WEB_DIST_DIR: distDir });

    type Body = {
      items: Array<{ version: string }>;
      total: number;
      totalPages: number;
      latestWebVersion: string | null;
    };

    // Search by bullet text
    const byText = (await (
      await ctx.app.request('/api/changelog?platform=web&q=mini%20player')
    ).json()) as Body;
    expect(byText.total).toBe(1);
    expect(byText.items[0]?.version).toBe('1.42.0');
    expect(byText.latestWebVersion).toBe('1.42.0');

    // Search by version (both bare and v-prefixed)
    const byVersion = (await (
      await ctx.app.request('/api/changelog?platform=web&q=v1.41.0')
    ).json()) as Body;
    expect(byVersion.total).toBe(1);
    expect(byVersion.items[0]?.version).toBe('1.41.0');

    // Search by ISO date
    const byIsoDate = (await (
      await ctx.app.request('/api/changelog?platform=web&q=2026-10-20')
    ).json()) as Body;
    expect(byIsoDate.total).toBe(1);
    expect(byIsoDate.items[0]?.version).toBe('1.40.0');

    // Search by human-readable month/day date
    const byFormattedDate = (await (
      await ctx.app.request('/api/changelog?platform=web&q=Nov%205')
    ).json()) as Body;
    expect(byFormattedDate.total).toBe(1);
    expect(byFormattedDate.items[0]?.version).toBe('1.41.0');

    // Multi-word across version/date/text
    const multiWord = (await (
      await ctx.app.request('/api/changelog?platform=android&q=1.14%20dec%20bluetooth')
    ).json()) as Body;
    expect(multiWord.total).toBe(1);
    expect(multiWord.items[0]?.version).toBe('1.14.0');

    // No matches
    const noMatch = (await (
      await ctx.app.request('/api/changelog?platform=web&q=nonexistent-feature-xyz')
    ).json()) as Body;
    expect(noMatch.total).toBe(0);
    expect(noMatch.totalPages).toBe(1);
    expect(noMatch.items).toEqual([]);
    expect(noMatch.latestWebVersion).toBe('1.42.0');
  });

  it('rejects invalid platform or limit values with 400', async () => {
    setupWithChangelog(5, 5);

    const badPlatform = await ctx.app.request('/api/changelog?platform=ios');
    expect(badPlatform.status).toBe(400);

    const badLimit = await ctx.app.request('/api/changelog?limit=500');
    expect(badLimit.status).toBe(400);
  });
});
