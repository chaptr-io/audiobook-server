import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { type AppDatabase, createDatabase, runMigrations } from '../db';
import { bookSeries, books, series } from '../db/schema';
import { migrateDramatizedSeriesAndBooks } from '../services/relations';
import { DEFAULT_LIBRARY_ORGANIZATION_CONFIG, renderBookFolderPath } from './organizer-template';
import { findNextConsecutiveSeriesBook } from './series-next';

describe('first-class dramatized edition', () => {
  describe('migrateDramatizedSeriesAndBooks', () => {
    let db: AppDatabase;
    let sqlite: ReturnType<typeof createDatabase>['sqlite'];
    let closeDb: () => void;

    beforeEach(() => {
      const created = createDatabase(':memory:');
      db = created.db;
      sqlite = created.sqlite;
      closeDb = created.close;
      runMigrations(db);
    });

    afterEach(() => {
      closeDb();
    });

    it('merges (Dramatized) series into base series, renames standalone dramatized series, and flags books idempotently', () => {
      const now = new Date().toISOString();

      db.insert(series)
        .values([
          {
            id: 'ser-base',
            name: 'Mistborn',
            nameLower: 'mistborn',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'ser-dram',
            name: 'Mistborn (Dramatized)',
            nameLower: 'mistborn (dramatized)',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'ser-only-dram',
            name: 'Elantris [Dramatized Adaptation]',
            nameLower: 'elantris [dramatized adaptation]',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      db.insert(books)
        .values([
          {
            id: 'book-std',
            title: 'The Final Empire',
            author: 'Brandon Sanderson',
            series: 'Mistborn',
            seriesIndex: '1',
            relativePath: 'Brandon Sanderson/Mistborn/01 - The Final Empire',
            dramatized: false,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'book-dram-1',
            title: 'The Final Empire [Dramatized Adaptation]',
            author: 'Brandon Sanderson',
            series: 'Mistborn (Dramatized)',
            seriesIndex: '1',
            publisher: 'GraphicAudio',
            relativePath: 'Brandon Sanderson/Mistborn (Dramatized)/01 - The Final Empire',
            dramatized: false,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'book-dram-2',
            title: 'Elantris',
            author: 'Brandon Sanderson',
            series: 'Elantris [Dramatized Adaptation]',
            seriesIndex: '1',
            relativePath: 'Brandon Sanderson/Elantris (Dramatized)/01 - Elantris',
            dramatized: false,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'book-standalone-ga',
            title: 'Warbreaker (Dramatized)',
            author: 'Brandon Sanderson',
            publisher: 'GraphicAudio',
            relativePath: 'Brandon Sanderson/Warbreaker',
            dramatized: false,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      db.insert(bookSeries)
        .values([
          { bookId: 'book-std', seriesId: 'ser-base', sequence: '1', position: 0 },
          { bookId: 'book-dram-1', seriesId: 'ser-dram', sequence: '1', position: 0 },
          { bookId: 'book-dram-2', seriesId: 'ser-only-dram', sequence: '1', position: 0 },
        ])
        .run();

      const first = migrateDramatizedSeriesAndBooks(db, sqlite);
      expect(first.mergedSeries).toBe(1);
      expect(first.renamedSeries).toBe(1);
      expect(first.updatedBooks).toBe(3);

      const allSeries = db.select().from(series).all();
      expect(allSeries.map((s) => s.name).sort()).toEqual(['Elantris', 'Mistborn']);

      const stdBook = db.select().from(books).where(eq(books.id, 'book-std')).get()!;
      expect(stdBook.dramatized).toBe(false);
      expect(stdBook.series).toBe('Mistborn');

      const dramBook1 = db.select().from(books).where(eq(books.id, 'book-dram-1')).get()!;
      expect(dramBook1.dramatized).toBe(true);
      expect(dramBook1.title).toBe('The Final Empire');
      expect(dramBook1.series).toBe('Mistborn');

      const dramBook2 = db.select().from(books).where(eq(books.id, 'book-dram-2')).get()!;
      expect(dramBook2.dramatized).toBe(true);
      expect(dramBook2.series).toBe('Elantris');

      const standalone = db.select().from(books).where(eq(books.id, 'book-standalone-ga')).get()!;
      expect(standalone.dramatized).toBe(true);
      expect(standalone.title).toBe('Warbreaker');

      // Second run is a no-op
      const second = migrateDramatizedSeriesAndBooks(db, sqlite);
      expect(second.mergedSeries).toBe(0);
      expect(second.renamedSeries).toBe(0);
      expect(second.updatedBooks).toBe(0);
    });
  });

  describe('organizer folder naming', () => {
    it('places (Dramatized) on series folder for series books and book folder for standalones via {edition}', () => {
      const stdSeries = renderBookFolderPath(DEFAULT_LIBRARY_ORGANIZATION_CONFIG, {
        title: 'The Final Empire',
        author: 'Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: '1',
        dramatized: false,
      });
      const dramSeries = renderBookFolderPath(DEFAULT_LIBRARY_ORGANIZATION_CONFIG, {
        title: 'The Final Empire',
        author: 'Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: '1',
        dramatized: true,
      });
      expect(stdSeries.relativePath).toBe(
        'Brandon Sanderson/Mistborn/Mistborn 01 - The Final Empire'
      );
      expect(dramSeries.relativePath).toBe(
        'Brandon Sanderson/Mistborn (Dramatized)/Mistborn 01 - The Final Empire'
      );

      const stdStandalone = renderBookFolderPath(DEFAULT_LIBRARY_ORGANIZATION_CONFIG, {
        title: 'Warbreaker',
        author: 'Brandon Sanderson',
        dramatized: false,
      });
      const dramStandalone = renderBookFolderPath(DEFAULT_LIBRARY_ORGANIZATION_CONFIG, {
        title: 'Warbreaker',
        author: 'Brandon Sanderson',
        dramatized: true,
      });
      expect(stdStandalone.relativePath).toBe('Brandon Sanderson/Warbreaker');
      expect(dramStandalone.relativePath).toBe('Brandon Sanderson/Warbreaker (Dramatized)');

      // Custom template without {edition} does not silently append (Dramatized)
      const customNoEdition = {
        ...DEFAULT_LIBRARY_ORGANIZATION_CONFIG,
        seriesFolderTemplate: '{author}/{series}/{book_number} - {title}',
      };
      const dramNoEdition = renderBookFolderPath(customNoEdition, {
        title: 'The Final Empire',
        author: 'Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: '1',
        dramatized: true,
      });
      expect(dramNoEdition.relativePath).toBe('Brandon Sanderson/Mistborn/01 - The Final Empire');
    });
  });

  describe('next-in-series edition preference', () => {
    it('prefers matching dramatized edition and falls back when unavailable', () => {
      const candidates = [
        { id: 'std-1', title: 'Book 1', sequence: '1', dramatized: false },
        { id: 'dram-1', title: 'Book 1', sequence: '1', dramatized: true },
        { id: 'std-2', title: 'Book 2', sequence: '2', dramatized: false },
        { id: 'dram-2', title: 'Book 2', sequence: '2', dramatized: true },
        { id: 'std-3', title: 'Book 3', sequence: '3', dramatized: false },
      ];

      expect(
        findNextConsecutiveSeriesBook('dram-1', '1', candidates, {
          preferredDramatized: true,
        })?.id
      ).toBe('dram-2');

      expect(
        findNextConsecutiveSeriesBook('std-1', '1', candidates, {
          preferredDramatized: false,
        })?.id
      ).toBe('std-2');

      expect(
        findNextConsecutiveSeriesBook('dram-2', '2', candidates, {
          preferredDramatized: true,
        })?.id
      ).toBe('std-3');
    });
  });
});
