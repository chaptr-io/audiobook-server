import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, type TestContext } from '../../tests/helpers/test-app';
import { trackedBooks, unmonitoredMissingBooks } from '../db/schema';
import { persistDiscoveredTrackedBooks } from './series-hardcover-sync';

describe('persistDiscoveredTrackedBooks', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('skips books that are in unmonitored_missing_books by ASIN or series+sequence/title', () => {
    ctx = createTestContext();
    const db = ctx.deps.db;
    const nowIso = '2026-12-21T12:00:00.000Z';

    db.insert(unmonitoredMissingBooks)
      .values([
        {
          key: 'asin:B0H22WP8VS',
          asin: 'B0H22WP8VS',
          seriesId: null,
          sequence: '2',
          title: 'Sisters in Magic',
          authorLabel: 'Glynn Stewart',
          seriesName: 'Spirit Knight',
          createdAt: nowIso,
        },
        {
          key: 'gap:series-1:3',
          asin: null,
          seriesId: null,
          sequence: '3',
          title: 'Third Book',
          authorLabel: 'Glynn Stewart',
          seriesName: 'Spirit Knight',
          createdAt: nowIso,
        },
      ])
      .run();

    const inserted = persistDiscoveredTrackedBooks({
      db,
      seriesName: 'Spirit Knight',
      libraryId: null,
      region: 'us',
      ownedBooks: [],
      audibleMissingBooks: [],
      discoveredBooks: [
        {
          title: 'Sisters in Magic',
          sequence: '2',
          publishedDate: '2027-01-21',
          asin: 'B0H22WP8VS',
          authors: ['Glynn Stewart'],
          narrators: [],
          source: 'hardcover',
        },
        {
          title: 'Third Book',
          sequence: '3',
          publishedDate: '2027-06-01',
          asin: null,
          authors: ['Glynn Stewart'],
          narrators: [],
          source: 'hardcover',
        },
        {
          title: 'Fourth Book',
          sequence: '4',
          publishedDate: '2027-11-01',
          asin: 'B0NEWBOOK4',
          authors: ['Glynn Stewart'],
          narrators: [],
          source: 'hardcover',
        },
      ],
      nowIso,
    });

    expect(inserted).toBe(1);
    const rows = db.select().from(trackedBooks).all();
    expect(rows.map((r) => r.title)).toEqual(['Fourth Book']);
  });
});
