import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Hono } from 'hono';
import {
  authors,
  bookAuthors,
  bookSeries,
  books,
  collectionBooks,
  collections,
  series,
} from '../../db/schema';
import { canAccessBook, canAccessLibrary } from '../../lib/permissions';
import type { AppDependencies } from '../../types';
import type { AbsEnv } from './auth';
import { mapAbsLibraryItem, toUnixMs } from './mappers';
import { chunkIds, filterAccessibleBooks, loadBookRelations } from './routes-shared';

function toLastFirst(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.includes(',')) return trimmed;
  const parts = trimmed.split(/\s+/);
  if (parts.length < 2) return trimmed;
  const last = parts.pop()!;
  return `${last}, ${parts.join(' ')}`;
}

export function registerAbsEntityRoutes(router: Hono<AbsEnv>, deps: AppDependencies) {
  router.get('/api/libraries/:id/series', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const libBooks = filterAccessibleBooks(
      auth,
      deps.db
        .select()
        .from(books)
        .where(and(eq(books.libraryId, libId), isNull(books.trashedAt)))
        .all()
    );
    const bookIds = libBooks.map((b) => b.id);
    const bookMap = new Map(libBooks.map((b) => [b.id, b]));
    const rels = loadBookRelations(deps, bookIds);

    const seriesGroups = new Map<
      string,
      { id: string; name: string; books: (typeof books.$inferSelect)[] }
    >();

    for (const b of libBooks) {
      const bSeries = rels.seriesByBook.get(b.id) ?? [];
      for (const s of bSeries) {
        const group = seriesGroups.get(s.id) ?? { id: s.id, name: s.name, books: [] };
        group.books.push(b);
        seriesGroups.set(s.id, group);
      }
    }

    const results = Array.from(seriesGroups.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((g) => ({
        id: g.id,
        name: g.name,
        nameIgnorePrefix: g.name,
        description: null,
        addedAt: toUnixMs(g.books[0]?.createdAt),
        updatedAt: toUnixMs(g.books[0]?.updatedAt),
        totalDuration: g.books.reduce((sum, b) => sum + (b.durationSec ?? 0), 0),
        books: g.books.map((b) =>
          mapAbsLibraryItem({
            book: bookMap.get(b.id)!,
            tracks: rels.tracksByBook.get(b.id) ?? [],
            chapters: rels.chaptersByBook.get(b.id) ?? [],
            authors: rels.authorsByBook.get(b.id),
            narrators: rels.narratorsByBook.get(b.id),
            series: rels.seriesByBook.get(b.id),
          })
        ),
      }));

    return c.json({
      results,
      total: results.length,
      limit: results.length,
      page: 0,
    });
  });

  router.get('/api/series/:id', (c) => {
    const auth = c.get('auth');
    const seriesId = c.req.param('id');
    const seriesRow = deps.db.select().from(series).where(eq(series.id, seriesId)).get();
    if (!seriesRow) {
      return c.json({ error: 'Series not found' }, 404);
    }

    const seriesBookRows = deps.db
      .select({ book: books, sequence: bookSeries.sequence })
      .from(bookSeries)
      .innerJoin(books, eq(bookSeries.bookId, books.id))
      .where(and(eq(bookSeries.seriesId, seriesId), isNull(books.trashedAt)))
      .all()
      .filter((r) => canAccessBook(auth, r.book))
      .sort((a, b) => {
        const na = Number(a.sequence ?? Number.MAX_SAFE_INTEGER);
        const nb = Number(b.sequence ?? Number.MAX_SAFE_INTEGER);
        if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
        return a.book.title.localeCompare(b.book.title);
      });

    if (seriesBookRows.length === 0) {
      return c.json({ error: 'Series not found' }, 404);
    }

    const bookIds = seriesBookRows.map((r) => r.book.id);
    const rels = loadBookRelations(deps, bookIds);

    return c.json({
      id: seriesRow.id,
      name: seriesRow.name,
      nameIgnorePrefix: seriesRow.name,
      description: seriesRow.description ?? null,
      addedAt: toUnixMs(seriesRow.createdAt),
      updatedAt: toUnixMs(seriesRow.updatedAt),
      totalDuration: seriesBookRows.reduce((sum, r) => sum + (r.book.durationSec ?? 0), 0),
      books: seriesBookRows.map((r) =>
        mapAbsLibraryItem({
          book: r.book,
          tracks: rels.tracksByBook.get(r.book.id) ?? [],
          chapters: rels.chaptersByBook.get(r.book.id) ?? [],
          authors: rels.authorsByBook.get(r.book.id),
          narrators: rels.narratorsByBook.get(r.book.id),
          series: rels.seriesByBook.get(r.book.id),
        })
      ),
    });
  });

  router.get('/api/authors/:id', (c) => {
    const auth = c.get('auth');
    const authorId = c.req.param('id');
    const authorRow = deps.db.select().from(authors).where(eq(authors.id, authorId)).get();
    if (!authorRow) {
      return c.json({ error: 'Author not found' }, 404);
    }

    const authorBookRows = deps.db
      .select({ book: books })
      .from(bookAuthors)
      .innerJoin(books, eq(bookAuthors.bookId, books.id))
      .where(and(eq(bookAuthors.authorId, authorId), isNull(books.trashedAt)))
      .all()
      .filter((r) => canAccessBook(auth, r.book));

    if (authorBookRows.length === 0) {
      return c.json({ error: 'Author not found' }, 404);
    }

    const bookIds = authorBookRows.map((r) => r.book.id);
    const rels = loadBookRelations(deps, bookIds);

    return c.json({
      id: authorRow.id,
      asin: null,
      name: authorRow.name,
      lastFirst: toLastFirst(authorRow.name),
      description: authorRow.bio ?? null,
      imagePath: null,
      addedAt: toUnixMs(authorRow.createdAt),
      updatedAt: toUnixMs(authorRow.updatedAt),
      libraryItems: authorBookRows.map((r) =>
        mapAbsLibraryItem({
          book: r.book,
          tracks: rels.tracksByBook.get(r.book.id) ?? [],
          chapters: rels.chaptersByBook.get(r.book.id) ?? [],
          authors: rels.authorsByBook.get(r.book.id),
          narrators: rels.narratorsByBook.get(r.book.id),
          series: rels.seriesByBook.get(r.book.id),
        })
      ),
      series: [],
    });
  });

  router.get('/api/libraries/:id/authors', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const libBooks = filterAccessibleBooks(
      auth,
      deps.db
        .select()
        .from(books)
        .where(and(eq(books.libraryId, libId), isNull(books.trashedAt)))
        .all()
    );
    const rels = loadBookRelations(
      deps,
      libBooks.map((b) => b.id)
    );

    const authorCounts = new Map<string, { id: string; name: string; numBooks: number }>();
    for (const b of libBooks) {
      const bAuthors = rels.authorsByBook.get(b.id) ?? [];
      for (const a of bAuthors) {
        const entry = authorCounts.get(a.id) ?? { id: a.id, name: a.name, numBooks: 0 };
        entry.numBooks += 1;
        authorCounts.set(a.id, entry);
      }
    }

    const authorIds = Array.from(authorCounts.keys());
    const authorRowMap = new Map<string, typeof authors.$inferSelect>();
    for (const chunk of chunkIds(authorIds)) {
      for (const row of deps.db.select().from(authors).where(inArray(authors.id, chunk)).all()) {
        authorRowMap.set(row.id, row);
      }
    }

    const authorsOut = Array.from(authorCounts.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => {
        const row = authorRowMap.get(a.id);
        return {
          id: a.id,
          asin: null,
          name: a.name,
          lastFirst: toLastFirst(a.name),
          description: row?.bio ?? null,
          imagePath: null,
          libraryId: libId,
          addedAt: toUnixMs(row?.createdAt),
          updatedAt: toUnixMs(row?.updatedAt),
          numBooks: a.numBooks,
        };
      });

    const rawLimit = Number(c.req.query('limit') ?? 0);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 0;
    const rawPage = Number(c.req.query('page') ?? 0);
    const page = Number.isFinite(rawPage) && rawPage >= 0 ? Math.floor(rawPage) : 0;
    const paged = limit > 0 ? authorsOut.slice(page * limit, (page + 1) * limit) : authorsOut;

    return c.json({
      authors: authorsOut,
      results: paged,
      total: authorsOut.length,
      limit,
      page,
    });
  });

  router.get('/api/libraries/:id/collections', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const userCols = deps.db
      .select()
      .from(collections)
      .where(eq(collections.userId, auth.userId))
      .all();

    const colIds = userCols.map((col) => col.id);
    const colBookRows: Array<{ collectionId: string; book: typeof books.$inferSelect }> = [];
    for (const chunk of chunkIds(colIds)) {
      colBookRows.push(
        ...deps.db
          .select({ collectionId: collectionBooks.collectionId, book: books })
          .from(collectionBooks)
          .innerJoin(books, eq(collectionBooks.bookId, books.id))
          .where(and(inArray(collectionBooks.collectionId, chunk), isNull(books.trashedAt)))
          .all()
          .filter((r) => r.book.libraryId === libId && canAccessBook(auth, r.book))
      );
    }

    const allBookIds = Array.from(new Set(colBookRows.map((r) => r.book.id)));
    const rels = loadBookRelations(deps, allBookIds);

    const results = userCols.map((col) => {
      const items = colBookRows
        .filter((r) => r.collectionId === col.id)
        .map((r) =>
          mapAbsLibraryItem({
            book: r.book,
            tracks: rels.tracksByBook.get(r.book.id) ?? [],
            chapters: rels.chaptersByBook.get(r.book.id) ?? [],
            authors: rels.authorsByBook.get(r.book.id),
            narrators: rels.narratorsByBook.get(r.book.id),
            series: rels.seriesByBook.get(r.book.id),
          })
        );
      return {
        id: col.id,
        libraryId: libId,
        userId: col.userId,
        name: col.name,
        description: col.description ?? null,
        books: items,
        lastUpdate: toUnixMs(col.updatedAt),
        createdAt: toUnixMs(col.createdAt),
      };
    });

    return c.json({
      results,
      total: results.length,
      limit: results.length,
      page: 0,
    });
  });
}
