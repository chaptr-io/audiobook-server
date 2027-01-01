import { afterEach, describe, expect, it } from 'bun:test';
import { narrators, trackedBooks } from '../src/db/schema';
import { parseCachedAudibleMissingBooks } from '../src/routes/browse/shared';
import { normalizeEntityDuplicateKey } from '../src/services/relations';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Library Audit Regressions (Server)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('requires admin role on POST /api/narrators/:id/audible-missing/refresh', async () => {
    ctx = createTestContext();
    await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');

    const narratorId = '00000000-0000-4000-8000-000000000001';
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(narrators)
      .values({
        id: narratorId,
        name: 'Test Narrator',
        nameLower: 'test narrator',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const res = await ctx.app.request(`/api/narrators/${narratorId}/audible-missing/refresh`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${regular.body.accessToken}` },
    });
    expect(res.status).toBe(403);
  });

  it('rejects javascript: URLs in POST /api/series/track discoveredBooks and sanitizes cached audibleMissingJson', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');

    const res = await ctx.app.request('/api/series/track', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Test Tracked Series',
        discoveredBooks: [
          {
            title: 'XSS Book',
            sequence: '1',
            publishedDate: '2026-01-01',
            coverUrl: 'javascript:alert(1)',
            asin: 'B012345678',
            audibleUrl: 'javascript:alert(2)',
            isUpcoming: false,
            authors: ['Author'],
            narrators: [],
            source: 'audible',
          },
        ],
      }),
    });
    expect(res.status).toBe(400);

    const parsed = parseCachedAudibleMissingBooks(
      JSON.stringify([
        {
          asin: 'B012345678',
          title: 'Cached XSS',
          audibleUrl: 'javascript:alert(1)',
          coverUrl: 'data:text/html,xss',
          region: 'us',
        },
      ])
    );
    expect(parsed).toHaveLength(1);
    expect(parsed![0]!.audibleUrl).toStartWith('https://');
    expect(parsed![0]!.coverUrl).toBeNull();
  });

  it('resolves Hardcover synthetic narrator missing books in GET /api/missing-books/audible/:asin', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');

    const narratorId = '00000000-0000-4000-8000-000000000002';
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(narrators)
      .values({
        id: narratorId,
        name: 'Narrator With HC',
        nameLower: 'narrator with hc',
        audibleMissingJson: JSON.stringify([
          {
            asin: 'hc:99999',
            title: 'Hardcover Narrator Release',
            authors: ['Jane Doe'],
            narrators: ['Narrator With HC'],
            publishedDate: '2026-05-01',
            region: 'us',
            audibleUrl: 'https://hardcover.app/books/99999',
          },
        ]),
        audibleCheckedAt: nowIso,
        audibleCheckedRegion: 'us',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const res = await ctx.app.request('/api/missing-books/audible/hc:99999', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { title: string; asin: string };
    expect(body.title).toBe('Hardcover Narrator Release');
  });

  it('updates publishedYear in PATCH /api/tracked-books/:id when publishedDate changes', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');

    const trackedId = '00000000-0000-4000-8000-000000000003';
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(trackedBooks)
      .values({
        id: trackedId,
        title: 'Upcoming Sequel',
        authorsJson: JSON.stringify(['Author']),
        narratorsJson: JSON.stringify([]),
        publishedDate: '2026-11-15',
        publishedYear: 2026,
        region: 'us',
        source: 'manual',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const res = await ctx.app.request(`/api/tracked-books/${trackedId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ publishedDate: '2027-04-20' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { publishedYear: number | null };
    expect(body.publishedYear).toBe(2027);
  });

  it('preserves non-Latin scripts in normalizeEntityDuplicateKey without colliding unrelated authors', () => {
    expect(normalizeEntityDuplicateKey('村上 春樹')).toBe('村上春樹');
    expect(normalizeEntityDuplicateKey('村上春樹 - translator')).not.toBe(
      normalizeEntityDuplicateKey('刘慈欣 - translator')
    );
    expect(normalizeEntityDuplicateKey('Søren Kierkegaard')).toBe('sorenkierkegaard');
  });
});
