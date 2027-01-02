import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import type { Hono } from 'hono';
import { searchBookIdsFts } from '../../db/fts';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  libraries,
  libraryFolders,
  narrators,
  progress,
  series,
} from '../../db/schema';
import { canAccessLibrary } from '../../lib/permissions';
import { queryInChunks } from '../../lib/sql-chunks';
import type { AppDependencies } from '../../types';
import type { AbsEnv } from './auth';
import { mapAbsLibrary, mapAbsLibraryItem, parseJsonStringArray, toUnixMs } from './mappers';
import {
  computeAbsOverallPositionsByBook,
  filterAccessibleBooks,
  loadBookCounts,
  loadBookRelations,
  MAX_ABS_ITEMS_LIMIT,
} from './routes-shared';

const {
  fileMetadataJson: _dropAbsFileMetadata,
  scanCacheJson: _dropAbsScanCache,
  audioTranscript: _dropAbsTranscript,
  ...absBaseBookColumns
} = getTableColumns(books);

const absLightBookColumns = {
  ...absBaseBookColumns,
  fileMetadataJson: sql<string | null>`null`,
  scanCacheJson: sql<string | null>`null`,
  audioTranscript: sql<string | null>`null`,
};

function decodeAbsFilterValue(encodedVal: string): string {
  let raw = encodedVal;
  try {
    raw = decodeURIComponent(encodedVal);
  } catch {
    raw = encodedVal;
  }
  const normalizedB64 = raw.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalizedB64)) {
    return raw;
  }
  const padded =
    normalizedB64.length % 4 === 0
      ? normalizedB64
      : normalizedB64 + '='.repeat(4 - (normalizedB64.length % 4));
  const buf = Buffer.from(padded, 'base64');
  // Verify exact round-trip and printable UTF-8 (no replacement chars or C0 control chars)
  if (buf.toString('base64').replace(/=+$/, '') !== normalizedB64.replace(/=+$/, '')) {
    return raw;
  }
  const decoded = buf.toString('utf8');
  if (!decoded || /[\uFFFD\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(decoded)) {
    return raw;
  }
  return decoded;
}

export function registerAbsLibraryRoutes(router: Hono<AbsEnv>, deps: AppDependencies) {
  router.get('/api/libraries', (c) => {
    const auth = c.get('auth');
    const allLibs = deps.db.select().from(libraries).all();
    const accessible = allLibs
      .filter((lib) => canAccessLibrary(auth, lib.id))
      .sort((a, b) => a.displayOrder - b.displayOrder);

    const folders = deps.db.select().from(libraryFolders).all();
    const foldersByLib = new Map<string, (typeof libraryFolders.$inferSelect)[]>();
    for (const f of folders) {
      const list = foldersByLib.get(f.libraryId) ?? [];
      list.push(f);
      foldersByLib.set(f.libraryId, list);
    }

    return c.json({
      libraries: accessible.map((lib) =>
        mapAbsLibrary(lib, foldersByLib.get(lib.id) ?? [], {
          includeFullPath: auth.role === 'admin',
        })
      ),
    });
  });

  router.get('/api/libraries/:id', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }
    const lib = deps.db.select().from(libraries).where(eq(libraries.id, libId)).get();
    if (!lib) return c.json({ error: 'Library not found' }, 404);
    const folders = deps.db
      .select()
      .from(libraryFolders)
      .where(eq(libraryFolders.libraryId, libId))
      .all();
    const mappedLib = mapAbsLibrary(lib, folders, {
      includeFullPath: auth.role === 'admin',
    });

    const include = (c.req.query('include') ?? '').split(',').map((s) => s.trim());
    if (include.includes('filterdata')) {
      const libBooks = filterAccessibleBooks(
        auth,
        deps.db
          .select(absLightBookColumns)
          .from(books)
          .where(and(eq(books.libraryId, libId), isNull(books.trashedAt), isNull(books.missingAt)))
          .all()
      );
      const bookIds = libBooks.map((b) => b.id);
      const rels = loadBookRelations(deps, bookIds, { includeTracksAndChapters: false });

      const authorsMap = new Map<string, string>();
      const seriesMap = new Map<string, string>();
      const genresSet = new Set<string>();
      const tagsSet = new Set<string>();
      const narratorsSet = new Set<string>();
      const languagesSet = new Set<string>();

      for (const b of libBooks) {
        for (const a of rels.authorsByBook.get(b.id) ?? []) {
          authorsMap.set(a.id, a.name);
        }
        for (const s of rels.seriesByBook.get(b.id) ?? []) {
          seriesMap.set(s.id, s.name);
        }
        for (const g of parseJsonStringArray(b.genresJson)) {
          genresSet.add(g);
        }
        for (const t of parseJsonStringArray(b.tagsJson)) {
          tagsSet.add(t);
        }
        for (const n of rels.narratorsByBook.get(b.id) ?? []) {
          narratorsSet.add(n);
        }
        if (b.narrator) {
          narratorsSet.add(b.narrator);
        }
        if (b.language) {
          languagesSet.add(b.language);
        }
      }

      return c.json({
        library: mappedLib,
        filterdata: {
          authors: Array.from(authorsMap.entries())
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          genres: Array.from(genresSet).sort((a, b) => a.localeCompare(b)),
          tags: Array.from(tagsSet).sort((a, b) => a.localeCompare(b)),
          series: Array.from(seriesMap.entries())
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          narrators: Array.from(narratorsSet).sort((a, b) => a.localeCompare(b)),
          languages: Array.from(languagesSet).sort((a, b) => a.localeCompare(b)),
        },
        issues: 0,
        numUserPlaylists: 0,
      });
    }

    return c.json(mappedLib);
  });

  router.get('/api/libraries/:id/items', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }
    const libExists = deps.db
      .select({ id: libraries.id })
      .from(libraries)
      .where(eq(libraries.id, libId))
      .get();
    if (!libExists) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const rawLimit = Number(c.req.query('limit') ?? 0);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), MAX_ABS_ITEMS_LIMIT)
        : MAX_ABS_ITEMS_LIMIT;
    const rawPage = Number(c.req.query('page') ?? 0);
    const page = Number.isFinite(rawPage) && rawPage >= 0 ? Math.floor(rawPage) : 0;
    const sort = c.req.query('sort') ?? 'media.metadata.title';
    const isDesc = c.req.query('desc') === '1' || c.req.query('desc') === 'true';
    const filterParam = c.req.query('filter')?.trim() ?? '';

    const baseConds = [
      eq(books.libraryId, libId),
      isNull(books.trashedAt),
      isNull(books.missingAt),
      ...(auth.role !== 'admin' && !auth.permissions.canAccessExplicit
        ? [eq(books.explicit, false)]
        : []),
    ];

    // SQL-level pagination fast path when no JS-only filter or progress/random sort is active
    const sqlOrderExpr =
      sort === 'addedAt' || sort === 'birthtimeMs'
        ? isDesc
          ? desc(books.createdAt)
          : asc(books.createdAt)
        : sort === 'mtimeMs'
          ? isDesc
            ? desc(books.updatedAt)
            : asc(books.updatedAt)
          : sort === 'media.metadata.publishedYear'
            ? isDesc
              ? desc(books.publishedYear)
              : asc(books.publishedYear)
            : sort === 'media.metadata.authorName' || sort === 'media.metadata.authorNameLF'
              ? isDesc
                ? desc(books.author)
                : asc(books.author)
              : sort === 'media.duration'
                ? isDesc
                  ? desc(books.durationSec)
                  : asc(books.durationSec)
                : sort === 'media.metadata.title'
                  ? isDesc
                    ? desc(books.title)
                    : asc(books.title)
                  : null;

    let total: number;
    let paged: Array<typeof books.$inferSelect>;

    if (!filterParam && sqlOrderExpr !== null) {
      const whereClause = and(...baseConds);
      total =
        deps.db
          .select({ count: sql<number>`count(*)` })
          .from(books)
          .where(whereClause)
          .get()?.count ?? 0;
      paged =
        total === 0 || page * limit >= total
          ? []
          : deps.db
              .select(absLightBookColumns)
              .from(books)
              .where(whereClause)
              .orderBy(sqlOrderExpr, asc(books.title))
              .limit(limit)
              .offset(page * limit)
              .all();
    } else {
      const rawBooks = deps.db
        .select(absLightBookColumns)
        .from(books)
        .where(and(...baseConds))
        .all();

      let accessible = filterAccessibleBooks(auth, rawBooks);
      let cachedLibProgByBook: Map<string, typeof progress.$inferSelect> | null = null;
      const getLibProgByBook = () => {
        if (cachedLibProgByBook) return cachedLibProgByBook;
        const accessibleIds = accessible.map((b) => b.id);
        const rows = queryInChunks(accessibleIds, (chunk) =>
          deps.db
            .select()
            .from(progress)
            .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, chunk)))
            .all()
        );
        cachedLibProgByBook = new Map(rows.map((p) => [p.bookId, p]));
        return cachedLibProgByBook;
      };

      if (filterParam) {
        const dotIdx = filterParam.indexOf('.');
        const group = dotIdx >= 0 ? filterParam.slice(0, dotIdx) : filterParam;
        const encodedVal = dotIdx >= 0 ? filterParam.slice(dotIdx + 1) : '';
        const filterVal = encodedVal ? decodeAbsFilterValue(encodedVal) : '';
        const filterLower = filterVal.toLowerCase();

        if (filterVal) {
          if (group === 'genres') {
            accessible = accessible.filter((b) =>
              parseJsonStringArray(b.genresJson).some((g) => g.toLowerCase() === filterLower)
            );
          } else if (group === 'tags') {
            accessible = accessible.filter((b) =>
              parseJsonStringArray(b.tagsJson).some((t) => t.toLowerCase() === filterLower)
            );
          } else if (group === 'languages') {
            accessible = accessible.filter((b) => (b.language ?? '').toLowerCase() === filterLower);
          } else if (group === 'authors') {
            const matchedAuthorIds = deps.db
              .select({ id: authors.id })
              .from(authors)
              .where(or(eq(authors.id, filterVal), eq(authors.nameLower, filterLower)))
              .all()
              .map((a) => a.id);
            const matchedBookIds = new Set(
              matchedAuthorIds.length > 0
                ? deps.db
                    .select({ bookId: bookAuthors.bookId })
                    .from(bookAuthors)
                    .where(inArray(bookAuthors.authorId, matchedAuthorIds))
                    .all()
                    .map((r) => r.bookId)
                : []
            );
            accessible = accessible.filter((b) => matchedBookIds.has(b.id));
          } else if (group === 'series') {
            const matchedSeriesIds = deps.db
              .select({ id: series.id })
              .from(series)
              .where(or(eq(series.id, filterVal), eq(series.nameLower, filterLower)))
              .all()
              .map((s) => s.id);
            const matchedBookIds = new Set(
              matchedSeriesIds.length > 0
                ? deps.db
                    .select({ bookId: bookSeries.bookId })
                    .from(bookSeries)
                    .where(inArray(bookSeries.seriesId, matchedSeriesIds))
                    .all()
                    .map((r) => r.bookId)
                : []
            );
            accessible = accessible.filter((b) => matchedBookIds.has(b.id));
          } else if (group === 'narrators') {
            const matchedNarratorIds = deps.db
              .select({ id: narrators.id })
              .from(narrators)
              .where(or(eq(narrators.id, filterVal), eq(narrators.nameLower, filterLower)))
              .all()
              .map((n) => n.id);
            const matchedBookIds = new Set(
              matchedNarratorIds.length > 0
                ? deps.db
                    .select({ bookId: bookNarrators.bookId })
                    .from(bookNarrators)
                    .where(inArray(bookNarrators.narratorId, matchedNarratorIds))
                    .all()
                    .map((r) => r.bookId)
                : []
            );
            accessible = accessible.filter(
              (b) => (b.narrator ?? '').toLowerCase() === filterLower || matchedBookIds.has(b.id)
            );
          } else if (group === 'progress') {
            const progByBook = getLibProgByBook();
            const progRows = Array.from(progByBook.values());
            const overallPosByBook =
              filterLower === 'in-progress' || filterLower === 'not-started'
                ? computeAbsOverallPositionsByBook(
                    deps,
                    progRows.filter((p) => !p.isFinished)
                  )
                : null;
            accessible = accessible.filter((b) => {
              const p = progByBook.get(b.id);
              if (filterLower === 'finished') return Boolean(p?.isFinished);
              if (filterLower === 'not-finished') return !p?.isFinished;
              const overallSec = p ? (overallPosByBook?.get(b.id) ?? 0) : 0;
              if (filterLower === 'in-progress')
                return Boolean(p && !p.isFinished && overallSec > 0);
              if (filterLower === 'not-started') return !p || (!p.isFinished && overallSec <= 0);
              return true;
            });
          }
        }
      }

      if (sort === 'random') {
        for (let i = accessible.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = accessible[i]!;
          accessible[i] = accessible[j]!;
          accessible[j] = tmp;
        }
      } else {
        const progByBook =
          sort === 'progress' || sort === 'progress.createdAt' || sort === 'progress.finishedAt'
            ? getLibProgByBook()
            : null;

        accessible.sort((a, b) => {
          let cmp = 0;
          if (sort === 'addedAt' || sort === 'birthtimeMs') {
            cmp = toUnixMs(a.createdAt) - toUnixMs(b.createdAt);
          } else if (sort === 'mtimeMs') {
            cmp = toUnixMs(a.updatedAt) - toUnixMs(b.updatedAt);
          } else if (sort === 'media.metadata.publishedYear') {
            cmp = (a.publishedYear ?? 0) - (b.publishedYear ?? 0);
          } else if (
            sort === 'media.metadata.authorName' ||
            sort === 'media.metadata.authorNameLF'
          ) {
            cmp = (a.author ?? '').localeCompare(b.author ?? '');
          } else if (sort === 'media.duration') {
            cmp = (a.durationSec ?? 0) - (b.durationSec ?? 0);
          } else if (sort === 'progress' || sort === 'progress.createdAt') {
            cmp =
              toUnixMs(progByBook?.get(a.id)?.serverUpdatedAt) -
              toUnixMs(progByBook?.get(b.id)?.serverUpdatedAt);
          } else if (sort === 'progress.finishedAt') {
            cmp =
              toUnixMs(progByBook?.get(a.id)?.finishedAt) -
              toUnixMs(progByBook?.get(b.id)?.finishedAt);
          } else {
            cmp = a.title.localeCompare(b.title);
          }
          return isDesc ? -cmp : cmp;
        });
      }

      total = accessible.length;
      paged = accessible.slice(page * limit, (page + 1) * limit);
    }
    const bookIds = paged.map((b) => b.id);
    const rels = loadBookRelations(deps, bookIds, { includeTracksAndChapters: false });
    const counts = loadBookCounts(deps, bookIds);

    const results = paged.map((b) => {
      const cStats = counts.get(b.id);
      return mapAbsLibraryItem({
        book: b,
        tracks: [],
        chapters: [],
        authors: rels.authorsByBook.get(b.id),
        narrators: rels.narratorsByBook.get(b.id),
        series: rels.seriesByBook.get(b.id),
        trackCount: cStats?.trackCount ?? 0,
        chapterCount: cStats?.chapterCount ?? 0,
        sizeBytes: cStats?.sizeBytes ?? 0,
        durationSec: cStats?.durationSec ?? 0,
        ebook: rels.ebookByBook.get(b.id) ?? null,
      });
    });

    return c.json({
      results,
      total,
      limit,
      page,
      sortBy: sort,
      sortDesc: isDesc,
      minified: c.req.query('minified') === '1',
      collapseseries: false,
      include: '',
    });
  });

  router.get('/api/libraries/:id/personalized', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }
    const libExists = deps.db
      .select({ id: libraries.id })
      .from(libraries)
      .where(eq(libraries.id, libId))
      .get();
    if (!libExists) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const rawLimit = Number(c.req.query('limit') ?? 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 10;
    const accessibleBookConds = [
      eq(books.libraryId, libId),
      isNull(books.trashedAt),
      isNull(books.missingAt),
      ...(auth.permissions.canAccessExplicit ? [] : [eq(books.explicit, false)]),
    ];

    const continueListeningCandidates = deps.db
      .select({ book: absLightBookColumns, prog: progress })
      .from(books)
      .innerJoin(progress, eq(progress.bookId, books.id))
      .where(
        and(
          ...accessibleBookConds,
          eq(progress.userId, auth.userId),
          eq(progress.isFinished, false),
          or(gt(progress.positionSec, 0), isNotNull(progress.trackId))
        )
      )
      .orderBy(desc(progress.serverUpdatedAt))
      .all();

    const candidateOverallPosByBook = computeAbsOverallPositionsByBook(
      deps,
      continueListeningCandidates.map((r) => r.prog)
    );
    const continueListeningBooks = continueListeningCandidates
      .filter((r) => (candidateOverallPosByBook.get(r.book.id) ?? 0) > 0)
      .slice(0, limit)
      .map((r) => r.book);

    const recentlyAddedBooks = deps.db
      .select(absLightBookColumns)
      .from(books)
      .where(and(...accessibleBookConds))
      .orderBy(desc(books.createdAt))
      .limit(limit)
      .all();

    const neededIds = Array.from(
      new Set([...continueListeningBooks.map((b) => b.id), ...recentlyAddedBooks.map((b) => b.id)])
    );
    const progRows = queryInChunks(neededIds, (chunk) =>
      deps.db
        .select()
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, chunk)))
        .all()
    );
    const progByBook = new Map(progRows.map((p) => [p.bookId, p]));
    const shelfOverallPosByBook = computeAbsOverallPositionsByBook(deps, progRows);
    const rels = loadBookRelations(deps, neededIds);

    const mapShelfBook = (b: typeof books.$inferSelect) =>
      mapAbsLibraryItem({
        book: b,
        tracks: rels.tracksByBook.get(b.id) ?? [],
        chapters: rels.chaptersByBook.get(b.id) ?? [],
        authors: rels.authorsByBook.get(b.id),
        narrators: rels.narratorsByBook.get(b.id),
        series: rels.seriesByBook.get(b.id),
        progress: progByBook.get(b.id) ?? null,
        overallPositionSec: shelfOverallPosByBook.get(b.id),
        ebook: rels.ebookByBook.get(b.id) ?? null,
      });

    const shelves = [];
    if (continueListeningBooks.length > 0) {
      shelves.push({
        id: 'continue-listening',
        label: 'Continue Listening',
        labelStringKey: 'LabelContinueListening',
        type: 'book',
        entities: continueListeningBooks.map(mapShelfBook),
        total: continueListeningBooks.length,
      });
    }
    shelves.push({
      id: 'recently-added',
      label: 'Recently Added',
      labelStringKey: 'LabelRecentlyAdded',
      type: 'book',
      entities: recentlyAddedBooks.map(mapShelfBook),
      total: recentlyAddedBooks.length,
    });

    return c.json(shelves);
  });

  router.get('/api/libraries/:id/search', (c) => {
    const auth = c.get('auth');
    const libId = c.req.param('id');
    if (!canAccessLibrary(auth, libId)) {
      return c.json({ error: 'Library not found' }, 404);
    }
    const libExists = deps.db
      .select({ id: libraries.id })
      .from(libraries)
      .where(eq(libraries.id, libId))
      .get();
    if (!libExists) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const rawQuery = (c.req.query('q') ?? '').trim().slice(0, 300);
    const q = rawQuery.toLowerCase();
    if (!q) {
      return c.json({ book: [], authors: [], series: [], tags: [], narrators: [] });
    }

    const baseConds = [
      eq(books.libraryId, libId),
      isNull(books.trashedAt),
      isNull(books.missingAt),
    ];
    const ftsIds = searchBookIdsFts(deps.sqlite, rawQuery, {
      libraryId: libId,
      includeMissing: false,
    });

    let matchedBooks: Array<typeof books.$inferSelect>;
    if (ftsIds !== null) {
      if (ftsIds.length === 0) {
        matchedBooks = [];
      } else {
        const candidateIds = ftsIds.slice(0, 100);
        const rows = deps.db
          .select(absLightBookColumns)
          .from(books)
          .where(and(...baseConds, inArray(books.id, candidateIds)))
          .all();
        const accessibleById = new Map(filterAccessibleBooks(auth, rows).map((b) => [b.id, b]));
        matchedBooks = candidateIds
          .map((id) => accessibleById.get(id))
          .filter((b): b is typeof books.$inferSelect => b !== undefined)
          .slice(0, 25);
      }
    } else {
      const escaped = rawQuery.replace(/[\\%_]/g, '\\$&');
      const pattern = `%${escaped}%`;
      const rows = deps.db
        .select(absLightBookColumns)
        .from(books)
        .where(
          and(
            ...baseConds,
            or(
              sql`${books.title} LIKE ${pattern} ESCAPE '\\'`,
              sql`${books.author} LIKE ${pattern} ESCAPE '\\'`,
              sql`${books.series} LIKE ${pattern} ESCAPE '\\'`
            )
          )
        )
        .all();
      matchedBooks = filterAccessibleBooks(auth, rows).slice(0, 25);
    }

    const rels = loadBookRelations(
      deps,
      matchedBooks.map((b) => b.id)
    );

    return c.json({
      book: matchedBooks.map((b) => ({
        libraryItem: mapAbsLibraryItem({
          book: b,
          tracks: rels.tracksByBook.get(b.id) ?? [],
          chapters: rels.chaptersByBook.get(b.id) ?? [],
          authors: rels.authorsByBook.get(b.id),
          narrators: rels.narratorsByBook.get(b.id),
          series: rels.seriesByBook.get(b.id),
          ebook: rels.ebookByBook.get(b.id) ?? null,
        }),
        matchKey: 'title',
        matchText: b.title,
      })),
      authors: [],
      series: [],
      tags: [],
      narrators: [],
    });
  });
}
