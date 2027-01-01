import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import { authors, books, chapters, libraries, narrators, series, tracks } from '../db/schema';
import type { AudibleSeriesBookItem } from '../lib/audible';
import {
  canonicalizeAuthorList,
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  loadCanonicalEntityCache,
  normalizeEntityDuplicateKey,
  reconcileBookSeriesAudibleMissing,
  resolveCanonicalBookEntities,
  syncBookRelations,
} from './relations';

describe('reconcileSeriesAudibleMissing / syncBookRelations', () => {
  let conn: DatabaseConnection;
  const now = '2026-01-15T00:00:00.000Z';
  const libId = 'lib-1';

  beforeEach(() => {
    conn = createDatabase(':memory:');
    runMigrations(conn.db);
    conn.db
      .insert(libraries)
      .values({
        id: libId,
        name: 'Audiobooks',
        icon: 'headphones',
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });

  afterEach(() => {
    conn.sqlite.close();
  });

  function insertBook(opts: {
    id: string;
    title: string;
    asin?: string | null;
    relativePath?: string;
  }) {
    conn.db
      .insert(books)
      .values({
        id: opts.id,
        libraryId: libId,
        relativePath: opts.relativePath ?? opts.id,
        title: opts.title,
        asin: opts.asin ?? null,
        durationSec: 3600,
        isSingleFile: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  function makeAudibleItem(
    overrides: Partial<AudibleSeriesBookItem> & { asin: string; title: string }
  ): AudibleSeriesBookItem {
    return {
      asin: overrides.asin,
      title: overrides.title,
      subtitle: overrides.subtitle ?? null,
      authors: overrides.authors ?? ['Test Author'],
      narrators: overrides.narrators ?? ['Test Narrator'],
      sequence: overrides.sequence ?? null,
      publishedDate: overrides.publishedDate ?? '2024-05-01',
      durationSec: overrides.durationSec ?? 36000,
      region: overrides.region ?? 'us',
      coverUrl: overrides.coverUrl ?? null,
      audibleUrl: overrides.audibleUrl ?? `https://www.audible.com/pd/${overrides.asin}`,
    };
  }

  test('removes imported book from cached audibleMissingJson by ASIN, sequence, or title and updates count', () => {
    const seriesId = 'series-1';
    const cachedMissing: AudibleSeriesBookItem[] = [
      makeAudibleItem({
        asin: 'B000BOOK02',
        title: 'The Second Book',
        sequence: '2',
        publishedDate: '2024-01-01',
      }),
      makeAudibleItem({
        asin: 'B000BOOK03',
        title: 'The Third Book',
        sequence: '3',
        publishedDate: '2024-06-01',
      }),
      makeAudibleItem({
        asin: 'B000BOOK04',
        title: 'The Fourth Book',
        sequence: '4',
        publishedDate: '2025-01-01',
      }),
      makeAudibleItem({
        asin: 'B000BOOK05',
        title: 'The Fifth Book',
        sequence: '5',
        publishedDate: '2099-12-31',
      }),
    ];

    conn.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Test Series',
        nameLower: 'test series',
        audibleMissingCount: 3,
        audibleMissingJson: JSON.stringify(cachedMissing),
        audibleCheckedAt: now,
        audibleCheckedRegion: 'us',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // 1. Match by ASIN
    insertBook({ id: 'book-2', title: 'Completely Different Title', asin: 'B000BOOK02' });
    syncBookRelations(conn.db, 'book-2', {
      authors: ['Test Author'],
      narrators: [],
      series: [{ name: 'Test Series', sequence: null }],
    });

    let row = conn.db.select().from(series).where(eq(series.id, seriesId)).get()!;
    expect(row.audibleMissingCount).toBe(2);
    expect(JSON.parse(row.audibleMissingJson!).map((b: AudibleSeriesBookItem) => b.asin)).toEqual([
      'B000BOOK03',
      'B000BOOK04',
      'B000BOOK05',
    ]);

    // 2. Match by sequence number
    insertBook({ id: 'book-3', title: 'Unrelated Title 3' });
    syncBookRelations(conn.db, 'book-3', {
      authors: ['Test Author'],
      narrators: [],
      series: [{ name: 'Test Series', sequence: '3' }],
    });

    row = conn.db.select().from(series).where(eq(series.id, seriesId)).get()!;
    expect(row.audibleMissingCount).toBe(1);
    expect(JSON.parse(row.audibleMissingJson!).map((b: AudibleSeriesBookItem) => b.asin)).toEqual([
      'B000BOOK04',
      'B000BOOK05',
    ]);

    // 3. Match by normalized title; only unreleased future book remains -> count becomes 0
    insertBook({ id: 'book-4', title: 'The Fourth Book' });
    syncBookRelations(conn.db, 'book-4', {
      authors: ['Test Author'],
      narrators: [],
      series: [{ name: 'Test Series', sequence: null }],
    });

    row = conn.db.select().from(series).where(eq(series.id, seriesId)).get()!;
    expect(row.audibleMissingCount).toBe(0);
    expect(JSON.parse(row.audibleMissingJson!).map((b: AudibleSeriesBookItem) => b.asin)).toEqual([
      'B000BOOK05',
    ]);
  });

  test('reconcileBookSeriesAudibleMissing updates series after book ASIN is edited in-place', () => {
    const seriesId = 'series-2';
    const cachedMissing: AudibleSeriesBookItem[] = [
      makeAudibleItem({
        asin: 'B000EDIT01',
        title: 'Expected Title',
        sequence: '2',
        publishedDate: '2024-01-01',
      }),
    ];

    conn.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Edit Series',
        nameLower: 'edit series',
        audibleMissingCount: 1,
        audibleMissingJson: JSON.stringify(cachedMissing),
        audibleCheckedAt: now,
        audibleCheckedRegion: 'us',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    insertBook({ id: 'book-edit', title: 'Placeholder Name' });
    syncBookRelations(conn.db, 'book-edit', {
      authors: [],
      narrators: [],
      series: [{ name: 'Edit Series', sequence: null }],
    });

    // Still missing before ASIN is set
    let row = conn.db.select().from(series).where(eq(series.id, seriesId)).get()!;
    expect(row.audibleMissingCount).toBe(1);

    // Update ASIN in-place and reconcile
    conn.db.update(books).set({ asin: 'B000EDIT01' }).where(eq(books.id, 'book-edit')).run();
    reconcileBookSeriesAudibleMissing(conn.db, 'book-edit');

    row = conn.db.select().from(series).where(eq(series.id, seriesId)).get()!;
    expect(row.audibleMissingCount).toBe(0);
    expect(JSON.parse(row.audibleMissingJson!)).toEqual([]);
  });

  test('leaves unchecked series (audibleMissingJson = null) untouched', () => {
    insertBook({ id: 'book-unchecked', title: 'First Book' });
    syncBookRelations(conn.db, 'book-unchecked', {
      authors: [],
      narrators: [],
      series: [{ name: 'Unchecked Series', sequence: '1' }],
    });

    const row = conn.db.select().from(series).where(eq(series.name, 'Unchecked Series')).get()!;
    expect(row.audibleMissingCount).toBeNull();
    expect(row.audibleMissingJson).toBeNull();
  });

  test('removes newly imported book from cached narrator audibleMissingJson', () => {
    const narratorId = 'narrator-reconcile-1';
    conn.db
      .insert(narrators)
      .values({
        id: narratorId,
        name: 'Ray Porter',
        nameLower: 'ray porter',
        audibleMissingCount: 2,
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B000NARR01',
            title: 'Project Hail Mary',
            subtitle: null,
            authors: ['Andy Weir'],
            narrators: ['Ray Porter'],
            seriesName: null,
            sequence: null,
            coverUrl: null,
            publishedDate: '2021-05-04',
            durationSec: 58000,
            rating: 4.9,
            ratingCount: 100000,
            language: 'english',
            region: 'us',
            audibleUrl: 'https://www.audible.com/pd/B000NARR01',
          },
          {
            asin: 'B000NARR02',
            title: 'We Are Legion (We Are Bob)',
            subtitle: null,
            authors: ['Dennis E. Taylor'],
            narrators: ['Ray Porter'],
            seriesName: 'Bobiverse',
            sequence: '1',
            coverUrl: null,
            publishedDate: '2016-09-20',
            durationSec: 35000,
            rating: 4.7,
            ratingCount: 50000,
            language: 'english',
            region: 'us',
            audibleUrl: 'https://www.audible.com/pd/B000NARR02',
          },
        ]),
        audibleCheckedAt: now,
        audibleCheckedRegion: 'us',
        audibleIncludeHardcover: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    insertBook({ id: 'book-narr-1', title: 'Project Hail Mary', asin: 'B000NARR01' });
    syncBookRelations(conn.db, 'book-narr-1', {
      authors: ['Andy Weir'],
      narrators: ['Ray Porter'],
      series: [],
    });

    const row = conn.db.select().from(narrators).where(eq(narrators.id, narratorId)).get()!;
    expect(row.audibleMissingCount).toBe(1);
    expect(JSON.parse(row.audibleMissingJson!).map((b: { asin: string }) => b.asin)).toEqual([
      'B000NARR02',
    ]);
  });

  test('cleanupOrphanedEntities removes unreferenced entities while preserving linked ones and authors with bio or image', () => {
    insertBook({ id: 'book-keep', title: 'Kept Book' });
    syncBookRelations(conn.db, 'book-keep', {
      authors: ['Active Author'],
      narrators: ['Active Narrator'],
      series: [{ name: 'Active Series', sequence: '1' }],
    });

    conn.db
      .insert(authors)
      .values([
        {
          id: 'author-orphan-plain',
          name: 'Orphan Plain',
          nameLower: 'orphan plain',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'author-orphan-bio',
          name: 'Orphan Bio',
          nameLower: 'orphan bio',
          bio: 'Has custom bio',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'author-orphan-img',
          name: 'Orphan Img',
          nameLower: 'orphan img',
          imagePath: 'authors/img.jpg',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(narrators)
      .values({
        id: 'narrator-orphan',
        name: 'Orphan Narrator',
        nameLower: 'orphan narrator',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(series)
      .values({
        id: 'series-orphan',
        name: 'Orphan Series',
        nameLower: 'orphan series',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    cleanupOrphanedEntities(conn.db);

    const remainingAuthors = conn.db
      .select({ name: authors.name })
      .from(authors)
      .all()
      .map((a) => a.name)
      .sort();
    expect(remainingAuthors).toEqual(['Active Author', 'Orphan Bio', 'Orphan Img']);

    const remainingNarrators = conn.db
      .select({ name: narrators.name })
      .from(narrators)
      .all()
      .map((n) => n.name);
    expect(remainingNarrators).toEqual(['Active Narrator']);

    const remainingSeries = conn.db
      .select({ name: series.name })
      .from(series)
      .all()
      .map((s) => s.name);
    expect(remainingSeries).toEqual(['Active Series']);
  });

  test('loadBookRelationsMap omits media stats when includeMediaStats is false and resolveCanonicalBookEntities uses cache', () => {
    const bookId = 'book-rel-stats-1';
    conn.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId: null,
        relativePath: 'book-rel-stats-1',
        title: 'Stats Test Book',
        durationSec: 600,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(tracks)
      .values({
        id: 'track-rel-1',
        bookId,
        relativePath: 'book-rel-stats-1/01.mp3',
        filename: '01.mp3',
        trackIndex: 0,
        durationSec: 600,
        sizeBytes: 4096,
        mtimeMs: 1000,
        fingerprint: 'fp-rel-1',
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(chapters)
      .values({
        id: 'chap-rel-1',
        bookId,
        trackId: 'track-rel-1',
        chapterIndex: 0,
        title: 'Chapter 1',
        startSec: 0,
        endSec: 600,
      })
      .run();

    syncBookRelations(conn.db, bookId, {
      authors: ['Brandon Sanderson'],
      narrators: ['Michael Kramer'],
      series: [{ name: 'The Stormlight Archive', sequence: '1' }],
    });

    const withoutStats = loadBookRelationsMap(conn.db, [bookId], { includeMediaStats: false }).get(
      bookId
    );
    expect(withoutStats?.authors.map((a) => a.name)).toEqual(['Brandon Sanderson']);
    expect(withoutStats?.narrators.map((n) => n.name)).toEqual(['Michael Kramer']);
    expect(withoutStats?.seriesList.map((s) => s.name)).toEqual(['The Stormlight Archive']);
    expect(withoutStats?.sizeBytes).toBe(0);
    expect(withoutStats?.chapterCount).toBe(0);
    expect(withoutStats?.audioCodec).toBeNull();

    const withStats = loadBookRelationsMap(conn.db, [bookId]).get(bookId);
    expect(withStats?.sizeBytes).toBe(4096);
    expect(withStats?.chapterCount).toBe(1);
    expect(withStats?.audioCodec).toBe('mp3');

    const cache = loadCanonicalEntityCache(conn.db);
    const resolved = resolveCanonicalBookEntities(
      conn.db,
      {
        authors: ['brandon sanderson', 'New Author'],
        narrators: ['michael kramer'],
        series: [{ name: 'the stormlight archive', sequence: '2' }],
      },
      cache
    );
    expect(resolved.authors).toEqual(['Brandon Sanderson', 'New Author']);
    expect(resolved.narrators).toEqual(['Michael Kramer']);
    expect(resolved.series).toEqual([{ name: 'The Stormlight Archive', sequence: '2' }]);
  });

  test('normalizeEntityDuplicateKey collapses initials spacing, diacritics, and Last, First', () => {
    expect(normalizeEntityDuplicateKey('B. V. Larson')).toBe('bvlarson');
    expect(normalizeEntityDuplicateKey('B.V. Larson')).toBe('bvlarson');
    expect(normalizeEntityDuplicateKey('Larson, B.V.')).toBe('bvlarson');
    expect(normalizeEntityDuplicateKey('R. C. Bray')).toBe('rcbray');
    expect(normalizeEntityDuplicateKey('R.C. Bray')).toBe('rcbray');
    expect(normalizeEntityDuplicateKey('José García')).toBe('josegarcia');
    // Suffixes after comma are NOT flipped as "Last, First"
    expect(normalizeEntityDuplicateKey('L. E. Modesitt, Jr.')).toBe('lemodesittjr');
    expect(normalizeEntityDuplicateKey('L.E. Modesitt Jr.')).toBe('lemodesittjr');
    // Role suffix stays distinct from plain author name
    expect(normalizeEntityDuplicateKey('Jane Doe - translator')).not.toBe(
      normalizeEntityDuplicateKey('Jane Doe')
    );
  });

  test('syncBookRelations and resolveCanonicalBookEntities snap fuzzy author and narrator variants to existing library spelling', () => {
    insertBook({ id: 'book-existing', title: 'Blood World' });
    syncBookRelations(conn.db, 'book-existing', {
      authors: ['B. V. Larson'],
      narrators: ['R. C. Bray'],
      series: [],
    });

    // Importing a Hardcover/ebook match with "B.V. Larson" & "R.C. Bray" reuses existing rows
    insertBook({ id: 'book-hardcover', title: 'Steel World' });
    const synced = syncBookRelations(
      conn.db,
      'book-hardcover',
      {
        authors: ['B.V. Larson'],
        narrators: ['R.C. Bray'],
        series: [],
      },
      now,
      { updateEntityCasing: true }
    );

    expect(synced.authorSummary).toBe('B. V. Larson');
    expect(synced.narratorSummary).toBe('R. C. Bray');
    expect(synced.siblingBookIds).toEqual([]);

    // No duplicate rows created and existing canonical spelling was NOT overwritten
    const allAuthors = conn.db.select().from(authors).all();
    expect(allAuthors.map((a) => a.name)).toEqual(['B. V. Larson']);
    const allNarrators = conn.db.select().from(narrators).all();
    expect(allNarrators.map((n) => n.name)).toEqual(['R. C. Bray']);

    // resolveCanonicalBookEntities works both with and without a preloaded cache
    const cache = loadCanonicalEntityCache(conn.db);
    const resolvedCached = resolveCanonicalBookEntities(
      conn.db,
      { authors: ['B.V. Larson', 'BV Larson'], narrators: ['R.C. Bray'], series: [] },
      cache
    );
    expect(resolvedCached.authors).toEqual(['B. V. Larson']);
    expect(resolvedCached.narrators).toEqual(['R. C. Bray']);

    // Direct array canonicalization also resolves "Last, First" forms
    expect(canonicalizeAuthorList(['Larson, B. V.'], cache)).toEqual(['B. V. Larson']);

    const resolvedUncached = resolveCanonicalBookEntities(conn.db, {
      authors: ['B.V. Larson'],
      narrators: ['R.C. Bray'],
      series: [],
    });
    expect(resolvedUncached.authors).toEqual(['B. V. Larson']);
    expect(resolvedUncached.narrators).toEqual(['R. C. Bray']);
  });

  test('syncBookRelations deduplicates variant spellings on the same book and picks canonical winner among legacy duplicates', () => {
    // Seed two legacy duplicate authors: one with 2 books + image, one with 0 books
    conn.db
      .insert(authors)
      .values([
        {
          id: 'auth-legacy-small',
          name: 'J.K. Rowling',
          nameLower: 'j.k. rowling',
          bio: null,
          imagePath: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'auth-legacy-main',
          name: 'J. K. Rowling',
          nameLower: 'j. k. rowling',
          bio: 'Author bio',
          imagePath: '/img.jpg',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    insertBook({ id: 'book-hp-1', title: 'HP 1' });
    insertBook({ id: 'book-hp-2', title: 'HP 2' });
    syncBookRelations(conn.db, 'book-hp-1', {
      authors: ['J. K. Rowling'],
      narrators: [],
      series: [],
    });
    syncBookRelations(conn.db, 'book-hp-2', {
      authors: ['J. K. Rowling'],
      narrators: [],
      series: [],
    });

    // A third variant ("JK Rowling") should pick the canonical winner ("J. K. Rowling")
    // and passing two fuzzy-matching variants on the same book should not hit a unique constraint error
    insertBook({ id: 'book-hp-3', title: 'HP 3' });
    const synced = syncBookRelations(conn.db, 'book-hp-3', {
      authors: ['JK Rowling', 'J.K.  Rowling'],
      narrators: ['R. C. Bray', 'R.C. Bray'],
      series: [],
    });

    expect(synced.authorSummary).toBe('J. K. Rowling');
    expect(synced.narratorSummary).toBe('R. C. Bray');
  });
});
