import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import { authors, books, libraries, series, trackedBooks } from '../../db/schema';
import { syncBookRelations } from '../../services/relations';

function offsetIsoDate(daysFromToday: number): string {
  const now = new Date();
  const utc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(utc + daysFromToday * 86_400_000).toISOString().slice(0, 10);
}

describe('GET /api/releases/window', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('includes owned books, owned/tracked series missing books, and tracked books while excluding author-only missing books and ignored series', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();
    const recentDate = offsetIsoDate(-5);
    const upcomingDate = offsetIsoDate(10);

    const libAId = '00000000-0000-4000-8000-000000000501';
    const ownedBookId = '00000000-0000-4000-8000-000000000502';
    const ignoredBookId = '00000000-0000-4000-8000-000000000503';
    const trackedSeriesId = '00000000-0000-4000-8000-000000000504';
    const trackedBookId = '00000000-0000-4000-8000-000000000505';

    ctx.deps.db
      .insert(libraries)
      .values({ id: libAId, name: 'Main', createdAt: now, updatedAt: now })
      .run();

    // Owned book released recently in "Owned Series" by "Author One"
    ctx.deps.db
      .insert(books)
      .values({
        id: ownedBookId,
        libraryId: libAId,
        title: 'Owned Recent Book',
        author: 'Author One',
        asin: 'B0OWNED001',
        publishedDate: recentDate,
        relativePath: 'author-one/owned-recent-book',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    syncBookRelations(ctx.deps.db, ownedBookId, {
      authors: ['Author One'],
      narrators: [],
      series: [{ name: 'Owned Series', sequence: '1' }],
    });

    // Populate Owned Series with a recent and upcoming missing book
    ctx.deps.db
      .update(series)
      .set({
        ignoreMissingReleased: false,
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B0OWNREC01',
            title: 'Owned Series Missing Recent',
            subtitle: null,
            sequence: '2',
            authors: ['Author One'],
            publishedYear: Number(recentDate.slice(0, 4)),
            publishedDate: recentDate,
            durationSec: 36000,
            coverUrl: null,
            region: 'us',
          },
          {
            asin: 'B0OWNUPC02',
            title: 'Owned Series Missing Upcoming',
            subtitle: null,
            sequence: '3',
            authors: ['Author One'],
            publishedYear: Number(upcomingDate.slice(0, 4)),
            publishedDate: upcomingDate,
            durationSec: 36000,
            coverUrl: null,
            region: 'us',
          },
        ]),
      })
      .where(eq(series.nameLower, 'owned series'))
      .run();

    // Tracked 0-book series
    ctx.deps.db
      .insert(series)
      .values({
        id: trackedSeriesId,
        name: 'Tracked Saga',
        nameLower: 'tracked saga',
        tracked: true,
        trackedLibraryId: libAId,
        ignoreMissingReleased: false,
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B0TRKREC01',
            title: 'Tracked Saga Recent Release',
            subtitle: null,
            sequence: '1',
            authors: ['Other Author'],
            publishedYear: Number(recentDate.slice(0, 4)),
            publishedDate: recentDate,
            durationSec: 32000,
            coverUrl: null,
            region: 'us',
          },
        ]),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Owned series with ignoreMissingReleased = true
    ctx.deps.db
      .insert(books)
      .values({
        id: ignoredBookId,
        libraryId: libAId,
        title: 'Ignored Series Book 1',
        author: 'Ignored Author',
        asin: 'B0IGNOWN01',
        relativePath: 'ignored-author/ignored-series-book-1',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    syncBookRelations(ctx.deps.db, ignoredBookId, {
      authors: ['Ignored Author'],
      narrators: [],
      series: [{ name: 'Ignored Series', sequence: '1' }],
    });
    ctx.deps.db
      .update(series)
      .set({
        ignoreMissingReleased: true,
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B0IGNREC01',
            title: 'Ignored Series Missing Recent',
            subtitle: null,
            sequence: '2',
            authors: ['Ignored Author'],
            publishedYear: Number(recentDate.slice(0, 4)),
            publishedDate: recentDate,
            durationSec: 36000,
            coverUrl: null,
            region: 'us',
          },
        ]),
      })
      .where(eq(series.nameLower, 'ignored series'))
      .run();

    // Explicitly tracked standalone book
    ctx.deps.db
      .insert(trackedBooks)
      .values({
        id: trackedBookId,
        libraryId: libAId,
        title: 'Explicitly Tracked Book',
        authorsJson: JSON.stringify(['Standalone Author']),
        narratorsJson: '[]',
        publishedDate: recentDate,
        asin: 'B0TBKREC01',
        region: 'us',
        source: 'audible',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Author One has unadded series & standalone missing books cached on authors.audibleMissingJson
    ctx.deps.db
      .update(authors)
      .set({
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B0AUTHREC1',
            title: 'Unadded Series Book',
            subtitle: null,
            sequence: '1',
            seriesName: 'Unadded Series',
            authors: ['Author One'],
            publishedYear: Number(recentDate.slice(0, 4)),
            publishedDate: recentDate,
            durationSec: 30000,
            coverUrl: null,
            region: 'us',
          },
          {
            asin: 'B0AUTHUPC2',
            title: 'Unadded Standalone Book',
            subtitle: null,
            sequence: null,
            seriesName: null,
            authors: ['Author One'],
            publishedYear: Number(upcomingDate.slice(0, 4)),
            publishedDate: upcomingDate,
            durationSec: 30000,
            coverUrl: null,
            region: 'us',
          },
        ]),
      })
      .where(eq(authors.nameLower, 'author one'))
      .run();

    const res = await ctx.app.request(
      `/api/releases/window?pastDays=30&futureDays=90&libraryId=${libAId}`,
      { headers: { Authorization: `Bearer ${admin.body.accessToken}` } }
    );
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      books: Array<{ id: string; asin: string | null }>;
      seriesMissing: Array<{
        seriesName: string;
        items: Array<{ asin: string }>;
      }>;
      authorMissing: Array<unknown>;
      trackedBooks?: Array<{ id: string; asin: string | null }>;
    };

    expect(body.books.map((b) => b.id)).toEqual([ownedBookId]);
    expect(body.authorMissing).toEqual([]);
    expect(body.trackedBooks?.map((b) => b.asin)).toEqual(['B0TBKREC01']);

    const seriesNames = body.seriesMissing.map((s) => s.seriesName).sort();
    expect(seriesNames).toEqual(['Owned Series', 'Tracked Saga']);

    const allSeriesAsins = body.seriesMissing.flatMap((s) => s.items.map((i) => i.asin)).sort();
    expect(allSeriesAsins).toEqual(['B0OWNREC01', 'B0OWNUPC02', 'B0TRKREC01']);
    expect(allSeriesAsins).not.toContain('B0IGNREC01');
    expect(allSeriesAsins).not.toContain('B0AUTHREC1');
    expect(allSeriesAsins).not.toContain('B0AUTHUPC2');

    // Legacy cached audibleMissingJson rows lacking narrators/audibleUrl must be normalized to schema defaults
    const normalizedItems = body.seriesMissing.flatMap((s) => s.items) as Array<{
      asin: string;
      narrators: string[];
      audibleUrl: string;
      region: string;
    }>;
    for (const item of normalizedItems) {
      expect(Array.isArray(item.narrators)).toBe(true);
      expect(item.audibleUrl).toBe(`https://www.audible.com/pd/${item.asin}`);
      expect(item.region).toBe('us');
    }
  });
});
