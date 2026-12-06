import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import { authors, bookAuthors, bookSeries, books, libraries, series } from '../db/schema';
import { computeLibrarySeriesStats } from './organizer';

describe('computeLibrarySeriesStats', () => {
  let conn: DatabaseConnection;
  const now = '2026-01-01T00:00:00.000Z';

  beforeEach(() => {
    conn = createDatabase(':memory:');
    runMigrations(conn.db);
  });

  afterEach(() => {
    conn.close();
  });

  test('scoped filterSeriesKeys matches unfiltered stats and excludes other series', () => {
    const libId = 'lib-1';
    conn.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();

    conn.db
      .insert(authors)
      .values([
        {
          id: 'auth-1',
          name: 'Brandon Sanderson',
          nameLower: 'brandon sanderson',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'auth-2',
          name: 'Robert Jordan',
          nameLower: 'robert jordan',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(series)
      .values([
        {
          id: 'ser-1',
          name: 'Stormlight Archive',
          nameLower: 'stormlight archive',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'ser-2',
          name: 'Wheel of Time',
          nameLower: 'wheel of time',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(books)
      .values([
        {
          id: 'b-1',
          libraryId: libId,
          title: 'The Way of Kings',
          author: 'Brandon Sanderson',
          relativePath: 'b-1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'b-2',
          libraryId: libId,
          title: 'Words of Radiance',
          author: 'Brandon Sanderson',
          relativePath: 'b-2',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'b-3',
          libraryId: libId,
          title: 'The Eye of the World',
          author: 'Robert Jordan',
          relativePath: 'b-3',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'b-4',
          libraryId: libId,
          title: 'Legacy Book 12',
          author: 'Legacy Author',
          series: 'Legacy Series',
          seriesIndex: '12',
          relativePath: 'b-4',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    conn.db
      .insert(bookAuthors)
      .values([
        { bookId: 'b-1', authorId: 'auth-1', position: 0 },
        { bookId: 'b-2', authorId: 'auth-1', position: 0 },
        { bookId: 'b-3', authorId: 'auth-2', position: 0 },
      ])
      .run();

    conn.db
      .insert(bookSeries)
      .values([
        { bookId: 'b-1', seriesId: 'ser-1', sequence: '1', position: 0 },
        { bookId: 'b-2', seriesId: 'ser-1', sequence: '2', position: 0 },
        { bookId: 'b-3', seriesId: 'ser-2', sequence: '1', position: 0 },
      ])
      .run();

    const full = computeLibrarySeriesStats(conn.db, libId);
    expect(full.size).toBe(3);

    const scoped = computeLibrarySeriesStats(
      conn.db,
      libId,
      [],
      new Set(['stormlight archive', 'legacy series'])
    );

    expect(scoped.size).toBe(2);
    expect(scoped.get('stormlight archive')).toEqual(full.get('stormlight archive'));
    expect(scoped.get('legacy series')).toEqual(full.get('legacy series'));
    expect(scoped.has('wheel of time')).toBe(false);
  });

  test('returns empty map when filterSeriesKeys is empty', () => {
    const libId = 'lib-1';
    conn.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
      .run();
    const res = computeLibrarySeriesStats(conn.db, libId, [], new Set());
    expect(res.size).toBe(0);
  });
});
