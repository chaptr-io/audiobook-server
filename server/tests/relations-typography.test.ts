import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { bookSeries, books, libraries, series, unmonitoredMissingBooks } from '../src/db/schema';
import {
  dedupeTypographicEntities,
  normalizeEntityTypography,
  syncBookRelations,
} from '../src/services/relations';
import { createTestContext, type TestContext } from './helpers/test-app';

describe('Entity typography normalization & deduplication', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('normalizes curly apostrophes and quotes to straight ASCII', () => {
    expect(normalizeEntityTypography('The Hunter\u2019s Code')).toBe("The Hunter's Code");
    expect(normalizeEntityTypography('The Hunter\u2018s Code')).toBe("The Hunter's Code");
    expect(normalizeEntityTypography('The Hunter`s Code')).toBe("The Hunter's Code");
    expect(normalizeEntityTypography('\u201CQuoted\u201D')).toBe('"Quoted"');
  });

  it('resolves straight and curly apostrophe series to the same entity in syncBookRelations', () => {
    ctx = createTestContext();
    const { db } = ctx.deps;
    const now = new Date().toISOString();
    const lib = db.select().from(libraries).get()!;

    for (const id of ['book-1', 'book-2']) {
      db.insert(books)
        .values({
          id,
          libraryId: lib.id,
          relativePath: id,
          title: id,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    syncBookRelations(
      db,
      'book-1',
      {
        authors: ['Yuri Vinokuroff'],
        narrators: [],
        series: [{ name: "The Hunter's Code", sequence: '1' }],
      },
      now
    );

    syncBookRelations(
      db,
      'book-2',
      {
        authors: ['Yuri Vinokuroff'],
        narrators: [],
        series: [{ name: 'The Hunter\u2019s Code', sequence: '2' }],
      },
      now
    );

    const allSeries = db.select().from(series).all();
    expect(allSeries).toHaveLength(1);
    expect(allSeries[0]?.name).toBe("The Hunter's Code");
  });

  it('merges pre-existing typographic duplicate series and reassigns links on startup', () => {
    ctx = createTestContext();
    const { db, sqlite } = ctx.deps;
    const now = new Date().toISOString();
    const lib = db.select().from(libraries).get()!;

    for (const id of ['book-1', 'book-2']) {
      db.insert(books)
        .values({
          id,
          libraryId: lib.id,
          relativePath: id,
          title: id,
          series: id === 'book-1' ? "The Hunter's Code" : 'The Hunter\u2019s Code',
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    // Insert duplicate series directly (simulating pre-fix DB state)
    db.insert(series)
      .values([
        {
          id: 'ser-straight',
          name: "The Hunter's Code",
          nameLower: "the hunter's code",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'ser-curly',
          name: 'The Hunter\u2019s Code',
          nameLower: 'the hunter\u2019s code',
          description: 'Curly description',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    db.insert(bookSeries)
      .values([
        { bookId: 'book-1', seriesId: 'ser-straight', sequence: '1', position: 0 },
        { bookId: 'book-2', seriesId: 'ser-curly', sequence: '2', position: 0 },
      ])
      .run();

    db.insert(unmonitoredMissingBooks)
      .values({
        key: 'asin:B000000001',
        seriesId: 'ser-curly',
        seriesName: 'The Hunter\u2019s Code',
        title: 'Book 6',
        createdAt: now,
      })
      .run();

    const result = dedupeTypographicEntities(db, sqlite);
    expect(result.mergedSeries).toBe(1);
    expect(result.affectedBookIds).toContain('book-2');

    const remainingSeries = db.select().from(series).all();
    expect(remainingSeries).toHaveLength(1);
    expect(remainingSeries[0]?.id).toBe('ser-straight');
    expect(remainingSeries[0]?.name).toBe("The Hunter's Code");
    expect(remainingSeries[0]?.description).toBe('Curly description');

    const links = db.select().from(bookSeries).all();
    expect(links).toHaveLength(2);
    expect(links.every((l) => l.seriesId === 'ser-straight')).toBe(true);

    const unmon = db
      .select()
      .from(unmonitoredMissingBooks)
      .where(eq(unmonitoredMissingBooks.key, 'asin:B000000001'))
      .get();
    expect(unmon?.seriesId).toBe('ser-straight');

    const book2 = db.select().from(books).where(eq(books.id, 'book-2')).get();
    expect(book2?.series).toBe("The Hunter's Code");

    // Running again is a no-op
    const secondRun = dedupeTypographicEntities(db, sqlite);
    expect(secondRun).toEqual({
      mergedSeries: 0,
      mergedAuthors: 0,
      mergedNarrators: 0,
      affectedBookIds: [],
    });
  });
});
