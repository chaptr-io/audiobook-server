import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { queryInChunks } from '../../lib/sql-chunks';
import type { AppDatabase } from '../../db';
import {
  authors,
  bookAuthors,
  bookNarrators,
  books,
  bookVersions,
  type ListeningSession,
  listeningSessions,
  narrators,
  progress,
  tracks,
} from '../../db/schema';
import {
  buildAccessibleBooksConditions,
  canAccessBook,
  canAccessLibrary,
  isContentRestricted,
} from '../../lib/permissions';
import { buildBookCoverUrl } from '../../lib/serializers';
import type { AuthContext } from '../../types';
import {
  computeStreaks,
  createDateKeyFormatter,
  MONTH_NAMES,
  parseDateKey,
  resolveTimeZone,
  safeParseStringArray,
} from './date-utils';

export function buildPersonalYearInReview(
  db: AppDatabase,
  auth: AuthContext,
  params: { year: number | 'all'; rawTz?: string; libraryId?: string }
) {
  const { year, rawTz, libraryId } = params;
  const isAllTime = year === 'all';
  const tz = resolveTimeZone(rawTz);
  const toDateKey = createDateKeyFormatter(tz);

  const scope = buildAccessibleBooksConditions(auth, libraryId);
  const restricted = isContentRestricted(auth);

  // All-time per-book logged seconds aggregated in SQLite (prevents double-crediting finished books)
  const loggedAllTimeByBook = new Map<string, number>();
  if (!scope.impossible) {
    const loggedRows = db
      .select({
        bookId: listeningSessions.bookId,
        bookIdJoined: books.id,
        bookLibraryId: books.libraryId,
        bookExplicit: books.explicit,
        sessionLibraryId: listeningSessions.libraryId,
        totalSec: sql<number>`coalesce(sum(max(0, ${listeningSessions.timeListeningSec})), 0)`,
      })
      .from(listeningSessions)
      .leftJoin(books, eq(listeningSessions.bookId, books.id))
      .where(
        and(
          eq(listeningSessions.userId, auth.userId),
          isNotNull(listeningSessions.bookId),
          ...(libraryId ? [eq(listeningSessions.libraryId, libraryId)] : [])
        )
      )
      .groupBy(
        listeningSessions.bookId,
        books.id,
        books.libraryId,
        books.explicit,
        listeningSessions.libraryId
      )
      .all();

    for (const r of loggedRows) {
      if (!r.bookId) continue;
      if (restricted) {
        const allowed = r.bookIdJoined
          ? canAccessBook(auth, {
              libraryId: r.bookLibraryId,
              explicit: Boolean(r.bookExplicit),
              missingAt: null,
            })
          : canAccessLibrary(auth, r.sessionLibraryId);
        if (!allowed) continue;
      }
      loggedAllTimeByBook.set(
        r.bookId,
        (loggedAllTimeByBook.get(r.bookId) ?? 0) + (r.totalSec ?? 0)
      );
    }
  }

  // Year-bounded session query (with ±1 day UTC padding for timezone-local year boundaries)
  const yearStartUtc = !isAllTime ? `${year - 1}-12-31T00:00:00.000Z` : null;
  const yearEndUtc = !isAllTime ? `${year + 1}-01-02T00:00:00.000Z` : null;
  const candidateSessions = scope.impossible
    ? []
    : db
        .select({
          session: listeningSessions,
          bookIdJoined: books.id,
          bookLibraryId: books.libraryId,
          bookExplicit: books.explicit,
        })
        .from(listeningSessions)
        .leftJoin(books, eq(listeningSessions.bookId, books.id))
        .where(
          and(
            eq(listeningSessions.userId, auth.userId),
            ...(libraryId ? [eq(listeningSessions.libraryId, libraryId)] : []),
            ...(yearStartUtc ? [gte(listeningSessions.startedAt, yearStartUtc)] : []),
            ...(yearEndUtc ? [lt(listeningSessions.startedAt, yearEndUtc)] : [])
          )
        )
        .all()
        .filter((r) => {
          if (!restricted) return true;
          if (r.bookIdJoined) {
            return canAccessBook(auth, {
              libraryId: r.bookLibraryId,
              explicit: Boolean(r.bookExplicit),
              missingAt: null,
            });
          }
          return canAccessLibrary(auth, r.session.libraryId);
        })
        .map((r) => r.session);

  const yearSessions: ListeningSession[] = isAllTime
    ? candidateSessions
    : candidateSessions.filter((s) => parseDateKey(toDateKey(new Date(s.startedAt))).year === year);

  const allFinished = scope.impossible
    ? []
    : db
        .select({
          bookId: progress.bookId,
          finishedAt: progress.finishedAt,
          creditDuration: progress.creditDuration,
          title: books.title,
          author: books.author,
          narrator: books.narrator,
          genresJson: books.genresJson,
          coverPath: books.coverPath,
          coverHash: books.coverHash,
          updatedAt: books.updatedAt,
          durationSec: books.durationSec,
          libraryId: books.libraryId,
        })
        .from(progress)
        .innerJoin(books, eq(progress.bookId, books.id))
        .where(
          and(eq(progress.userId, auth.userId), eq(progress.isFinished, true), ...scope.conditions)
        )
        .all();

  const finishedInYear = allFinished.filter((f) => {
    if (!f.finishedAt) return false;
    return isAllTime || parseDateKey(toDateKey(new Date(f.finishedAt))).year === year;
  });

  const bookYearSeconds = new Map<string, number>();
  const monthlySeconds = new Array<number>(12).fill(0);
  const activeDatesInYear = new Set<string>();
  const listenedBookIds = new Set<string>();

  let trackedListeningSec = 0;
  for (const s of yearSessions) {
    const sec = Math.max(0, s.timeListeningSec);
    trackedListeningSec += sec;
    const dateKey = toDateKey(new Date(s.startedAt));
    const { month } = parseDateKey(dateKey);
    if (month >= 1 && month <= 12) {
      monthlySeconds[month - 1] = (monthlySeconds[month - 1] ?? 0) + sec;
    }
    if (sec >= 1) {
      activeDatesInYear.add(dateKey);
    }
    if (s.bookId) {
      listenedBookIds.add(s.bookId);
      bookYearSeconds.set(s.bookId, (bookYearSeconds.get(s.bookId) ?? 0) + sec);
    }
  }

  let finishedCreditSec = 0;
  for (const f of finishedInYear) {
    listenedBookIds.add(f.bookId);
    if (f.creditDuration) {
      const loggedAllTime = loggedAllTimeByBook.get(f.bookId) ?? 0;
      const credit = Math.max(0, (f.durationSec ?? 0) - loggedAllTime);
      finishedCreditSec += credit;
      if (credit > 0) {
        bookYearSeconds.set(f.bookId, (bookYearSeconds.get(f.bookId) ?? 0) + credit);
        if (f.finishedAt) {
          const { month } = parseDateKey(toDateKey(new Date(f.finishedAt)));
          if (month >= 1 && month <= 12) {
            monthlySeconds[month - 1] = (monthlySeconds[month - 1] ?? 0) + credit;
          }
        }
      }
    }
  }

  const involvedBookIds = Array.from(listenedBookIds);
  const allBooksMeta = queryInChunks(involvedBookIds, (chunk) =>
    db
      .select({
        id: books.id,
        title: books.title,
        author: books.author,
        narrator: books.narrator,
        genresJson: books.genresJson,
        coverPath: books.coverPath,
        coverHash: books.coverHash,
        updatedAt: books.updatedAt,
      })
      .from(books)
      .where(inArray(books.id, chunk))
      .all()
  );
  const bookMetaById = new Map(allBooksMeta.map((b) => [b.id, b]));

  const baRows = queryInChunks(involvedBookIds, (chunk) =>
    db
      .select({
        bookId: bookAuthors.bookId,
        id: authors.id,
        name: authors.name,
      })
      .from(bookAuthors)
      .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
      .where(inArray(bookAuthors.bookId, chunk))
      .all()
  );
  const authorsByBook = new Map<string, Array<{ id: string; name: string }>>();
  for (const r of baRows) {
    const list = authorsByBook.get(r.bookId) ?? [];
    list.push({ id: r.id, name: r.name });
    authorsByBook.set(r.bookId, list);
  }

  const bnRows = queryInChunks(involvedBookIds, (chunk) =>
    db
      .select({
        bookId: bookNarrators.bookId,
        id: narrators.id,
        name: narrators.name,
      })
      .from(bookNarrators)
      .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
      .where(inArray(bookNarrators.bookId, chunk))
      .all()
  );
  const narratorsByBook = new Map<string, Array<{ id: string; name: string }>>();
  for (const r of bnRows) {
    const list = narratorsByBook.get(r.bookId) ?? [];
    list.push({ id: r.id, name: r.name });
    narratorsByBook.set(r.bookId, list);
  }

  const authorStats = new Map<
    string,
    { id: string | null; name: string; sec: number; books: Set<string> }
  >();
  const narratorStats = new Map<
    string,
    { id: string | null; name: string; sec: number; books: Set<string> }
  >();
  const genreStats = new Map<string, { name: string; sec: number; books: Set<string> }>();

  for (const bookId of involvedBookIds) {
    const sec = bookYearSeconds.get(bookId) ?? 0;
    const meta = bookMetaById.get(bookId);
    if (!meta) continue;

    const bookAuthorList = authorsByBook.get(bookId);
    if (bookAuthorList && bookAuthorList.length > 0) {
      for (const a of bookAuthorList) {
        const entry = authorStats.get(a.id) ?? {
          id: a.id,
          name: a.name,
          sec: 0,
          books: new Set(),
        };
        entry.sec += sec;
        entry.books.add(bookId);
        authorStats.set(a.id, entry);
      }
    } else if (meta.author?.trim()) {
      const key = meta.author.trim().toLowerCase();
      const entry = authorStats.get(key) ?? {
        id: null,
        name: meta.author.trim(),
        sec: 0,
        books: new Set(),
      };
      entry.sec += sec;
      entry.books.add(bookId);
      authorStats.set(key, entry);
    }

    const bookNarratorList = narratorsByBook.get(bookId);
    if (bookNarratorList && bookNarratorList.length > 0) {
      for (const n of bookNarratorList) {
        const entry = narratorStats.get(n.id) ?? {
          id: n.id,
          name: n.name,
          sec: 0,
          books: new Set(),
        };
        entry.sec += sec;
        entry.books.add(bookId);
        narratorStats.set(n.id, entry);
      }
    } else if (meta.narrator?.trim()) {
      const key = meta.narrator.trim().toLowerCase();
      const entry = narratorStats.get(key) ?? {
        id: null,
        name: meta.narrator.trim(),
        sec: 0,
        books: new Set(),
      };
      entry.sec += sec;
      entry.books.add(bookId);
      narratorStats.set(key, entry);
    }

    const genres = safeParseStringArray(meta.genresJson);
    for (const g of genres) {
      const key = g.trim().toLowerCase();
      const entry = genreStats.get(key) ?? { name: g.trim(), sec: 0, books: new Set() };
      entry.sec += sec;
      entry.books.add(bookId);
      genreStats.set(key, entry);
    }
  }

  const topAuthors = Array.from(authorStats.values())
    .sort((a, b) => b.sec - a.sec || b.books.size - a.books.size)
    .slice(0, 5)
    .map((a) => ({
      id: a.id,
      name: a.name,
      listeningSec: Math.round(a.sec * 100) / 100,
      bookCount: a.books.size,
    }));

  const topNarrators = Array.from(narratorStats.values())
    .sort((a, b) => b.sec - a.sec || b.books.size - a.books.size)
    .slice(0, 5)
    .map((n) => ({
      id: n.id,
      name: n.name,
      listeningSec: Math.round(n.sec * 100) / 100,
      bookCount: n.books.size,
    }));

  const topGenres = Array.from(genreStats.values())
    .sort((a, b) => b.sec - a.sec || b.books.size - a.books.size)
    .slice(0, 5)
    .map((g) => ({
      id: null,
      name: g.name,
      listeningSec: Math.round(g.sec * 100) / 100,
      bookCount: g.books.size,
    }));

  const monthlyBreakdown = MONTH_NAMES.map((monthName, monthIndex) => ({
    monthIndex,
    monthName,
    listeningSec: Math.round((monthlySeconds[monthIndex] ?? 0) * 100) / 100,
  }));

  const topMonthCandidate = [...monthlyBreakdown].sort(
    (a, b) => b.listeningSec - a.listeningSec
  )[0];
  const topMonth =
    topMonthCandidate && topMonthCandidate.listeningSec > 0 ? topMonthCandidate : null;

  const streakRefDate = isAllTime ? toDateKey(new Date()) : `${year}-12-31`;
  const { longestStreakDays } = computeStreaks(activeDatesInYear, streakRefDate);

  const finishedBooks = finishedInYear
    .sort((a, b) => Date.parse(b.finishedAt!) - Date.parse(a.finishedAt!))
    .map((f) => ({
      id: f.bookId,
      title: f.title,
      author: f.author,
      coverUrl: buildBookCoverUrl(f.bookId, f.coverPath, f.coverHash, f.updatedAt),
      durationSec: f.durationSec,
      finishedAt: f.finishedAt!,
    }));

  const collageCoverSet = new Set<string>();
  for (const f of finishedBooks) {
    if (f.coverUrl) collageCoverSet.add(f.coverUrl);
    if (collageCoverSet.size >= 20) break;
  }
  if (collageCoverSet.size < 20) {
    for (const bookId of involvedBookIds) {
      const meta = bookMetaById.get(bookId);
      const url = buildBookCoverUrl(bookId, meta?.coverPath, meta?.coverHash, meta?.updatedAt);
      if (url) collageCoverSet.add(url);
      if (collageCoverSet.size >= 20) break;
    }
  }

  return {
    year,
    timeZone: tz,
    libraryId: libraryId ?? null,
    booksFinished: finishedBooks.length,
    timeListeningSec: Math.round((trackedListeningSec + finishedCreditSec) * 100) / 100,
    trackedListeningSec: Math.round(trackedListeningSec * 100) / 100,
    finishedCreditSec: Math.round(finishedCreditSec * 100) / 100,
    sessionsCount: yearSessions.filter((s) => s.timeListeningSec >= 1).length,
    booksListenedCount: listenedBookIds.size,
    daysListened: activeDatesInYear.size,
    longestStreakDays,
    topNarrator: topNarrators[0] ?? null,
    topAuthor: topAuthors[0] ?? null,
    topGenre: topGenres[0] ?? null,
    topMonth,
    topNarrators,
    topAuthors,
    topGenres,
    monthlyBreakdown,
    finishedBooks,
    collageCovers: Array.from(collageCoverSet),
  };
}

export function buildServerYearInReview(
  db: AppDatabase,
  params: { year: number | 'all'; rawTz?: string; libraryId?: string }
) {
  const { year, rawTz, libraryId } = params;
  const isAllTime = year === 'all';
  const tz = resolveTimeZone(rawTz);
  const toDateKey = createDateKeyFormatter(tz);

  const allBooks = db
    .select({
      id: books.id,
      libraryId: books.libraryId,
      title: books.title,
      author: books.author,
      genresJson: books.genresJson,
      durationSec: books.durationSec,
      coverPath: books.coverPath,
      coverHash: books.coverHash,
      createdAt: books.createdAt,
      updatedAt: books.updatedAt,
    })
    .from(books)
    .where(
      and(
        isNull(books.missingAt),
        isNull(books.trashedAt),
        ...(libraryId ? [eq(books.libraryId, libraryId)] : [])
      )
    )
    .orderBy(desc(books.createdAt))
    .all();

  const bookYearById = new Map<string, number>();
  const booksUpToYear = [];
  const booksAddedInYear = [];
  for (const b of allBooks) {
    const bYear = parseDateKey(toDateKey(new Date(b.createdAt))).year;
    bookYearById.set(b.id, bYear);
    if (isAllTime || bYear <= year) booksUpToYear.push(b);
    if (isAllTime || bYear === year) booksAddedInYear.push(b);
  }

  const booksUpToYearIds = new Set(booksUpToYear.map((b) => b.id));
  const booksAddedInYearIds = new Set(booksAddedInYear.map((b) => b.id));

  const primaryTrackCond = or(
    isNull(tracks.versionId),
    and(eq(bookVersions.isPrimary, true), isNull(bookVersions.trashedAt))
  );
  const trackSizeRows = db
    .select({
      bookId: tracks.bookId,
      sizeBytes: sql<number>`COALESCE(SUM(${tracks.sizeBytes}), 0)`,
    })
    .from(tracks)
    .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
    .where(and(isNull(tracks.missingAt), primaryTrackCond))
    .groupBy(tracks.bookId)
    .all();

  let totalSizeBytes = 0;
  let addedSizeBytes = 0;
  for (const t of trackSizeRows) {
    if (booksUpToYearIds.has(t.bookId)) {
      totalSizeBytes += t.sizeBytes;
    }
    if (booksAddedInYearIds.has(t.bookId)) {
      addedSizeBytes += t.sizeBytes;
    }
  }

  let totalDurationSec = 0;
  for (const b of booksUpToYear) {
    totalDurationSec += b.durationSec;
  }

  let addedDurationSec = 0;
  for (const b of booksAddedInYear) {
    addedDurationSec += b.durationSec;
  }

  const baRows = db
    .select({
      bookId: bookAuthors.bookId,
      authorId: authors.id,
      authorName: authors.name,
      authorCreatedAt: authors.createdAt,
    })
    .from(bookAuthors)
    .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
    .all();

  const booksUpToYearById = new Map(booksUpToYear.map((b) => [b.id, b]));
  const authorEarliestBookYear = new Map<string, number>();
  const authorBookCount = new Map<string, { id: string; name: string; count: number }>();

  for (const r of baRows) {
    const b = booksUpToYearById.get(r.bookId);
    if (!b) continue;
    const entry = authorBookCount.get(r.authorId) ?? {
      id: r.authorId,
      name: r.authorName,
      count: 0,
    };
    entry.count++;
    authorBookCount.set(r.authorId, entry);

    const bYear = bookYearById.get(b.id)!;
    const prevMin = authorEarliestBookYear.get(r.authorId);
    if (prevMin === undefined || bYear < prevMin) {
      authorEarliestBookYear.set(r.authorId, bYear);
    }
  }

  let authorsAdded = 0;
  if (libraryId) {
    for (const firstYear of authorEarliestBookYear.values()) {
      if (isAllTime || firstYear === year) authorsAdded++;
    }
  } else {
    const allAuthors = db
      .select({ id: authors.id, createdAt: authors.createdAt })
      .from(authors)
      .all();
    authorsAdded = isAllTime
      ? allAuthors.length
      : allAuthors.filter((a) => parseDateKey(toDateKey(new Date(a.createdAt))).year === year)
          .length;
  }

  const genreCounts = new Map<string, { name: string; count: number }>();
  for (const b of booksUpToYear) {
    for (const g of safeParseStringArray(b.genresJson)) {
      const key = g.trim().toLowerCase();
      const entry = genreCounts.get(key) ?? { name: g.trim(), count: 0 };
      entry.count++;
      genreCounts.set(key, entry);
    }
  }

  const topGenres = Array.from(genreCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((g) => ({ id: null, name: g.name, bookCount: g.count }));

  const topAuthors = Array.from(authorBookCount.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((a) => ({ id: a.id, name: a.name, bookCount: a.count }));

  let sessionsCount = 0;
  let totalListeningSec = 0;
  const activeUserIds = new Set<string>();
  const loggedByUserBook = new Map<string, number>();

  const loggedUserBookRows = db
    .select({
      userId: listeningSessions.userId,
      bookId: listeningSessions.bookId,
      totalSec: sql<number>`coalesce(sum(max(0, ${listeningSessions.timeListeningSec})), 0)`,
    })
    .from(listeningSessions)
    .where(
      and(
        isNotNull(listeningSessions.bookId),
        ...(libraryId ? [eq(listeningSessions.libraryId, libraryId)] : [])
      )
    )
    .groupBy(listeningSessions.userId, listeningSessions.bookId)
    .all();

  for (const r of loggedUserBookRows) {
    if (r.bookId) {
      loggedByUserBook.set(`${r.userId}:${r.bookId}`, r.totalSec ?? 0);
    }
  }

  if (isAllTime) {
    const aggRow = db
      .select({
        sessionsCount: sql<number>`count(*)`,
        totalListeningSec: sql<number>`coalesce(sum(${listeningSessions.timeListeningSec}), 0)`,
      })
      .from(listeningSessions)
      .where(
        and(
          gte(listeningSessions.timeListeningSec, 1),
          ...(libraryId ? [eq(listeningSessions.libraryId, libraryId)] : [])
        )
      )
      .get();
    sessionsCount = aggRow?.sessionsCount ?? 0;
    totalListeningSec = aggRow?.totalListeningSec ?? 0;

    const activeUserRows = db
      .selectDistinct({ userId: listeningSessions.userId })
      .from(listeningSessions)
      .where(
        and(
          gte(listeningSessions.timeListeningSec, 1),
          ...(libraryId ? [eq(listeningSessions.libraryId, libraryId)] : [])
        )
      )
      .all();
    for (const u of activeUserRows) {
      activeUserIds.add(u.userId);
    }
  } else {
    const serverYearStartUtc = `${year - 1}-12-31T00:00:00.000Z`;
    const serverYearEndUtc = `${year + 1}-01-02T00:00:00.000Z`;
    const boundedSessions = db
      .select({
        userId: listeningSessions.userId,
        startedAt: listeningSessions.startedAt,
        timeListeningSec: listeningSessions.timeListeningSec,
      })
      .from(listeningSessions)
      .where(
        and(
          gte(listeningSessions.timeListeningSec, 1),
          gte(listeningSessions.startedAt, serverYearStartUtc),
          lt(listeningSessions.startedAt, serverYearEndUtc),
          ...(libraryId ? [eq(listeningSessions.libraryId, libraryId)] : [])
        )
      )
      .all();

    for (const s of boundedSessions) {
      const sYear = parseDateKey(toDateKey(new Date(s.startedAt))).year;
      if (sYear === year) {
        sessionsCount++;
        totalListeningSec += Math.max(0, s.timeListeningSec);
        activeUserIds.add(s.userId);
      }
    }
  }

  const allFinished = db
    .select({
      userId: progress.userId,
      bookId: progress.bookId,
      finishedAt: progress.finishedAt,
      creditDuration: progress.creditDuration,
      durationSec: books.durationSec,
    })
    .from(progress)
    .innerJoin(books, eq(progress.bookId, books.id))
    .where(
      and(eq(progress.isFinished, true), ...(libraryId ? [eq(books.libraryId, libraryId)] : []))
    )
    .all();

  for (const f of allFinished) {
    if (!f.finishedAt) continue;
    if (!isAllTime && parseDateKey(toDateKey(new Date(f.finishedAt))).year !== year) continue;
    activeUserIds.add(f.userId);
    if (f.creditDuration) {
      const logged = loggedByUserBook.get(`${f.userId}:${f.bookId}`) ?? 0;
      totalListeningSec += Math.max(0, (f.durationSec ?? 0) - logged);
    }
  }

  const addedWithCovers = booksAddedInYear.filter((b) => Boolean(b.coverPath));
  const addedWithoutCovers = booksAddedInYear.filter((b) => !b.coverPath);
  const sampleAdditions = [...addedWithCovers, ...addedWithoutCovers].slice(0, 20).map((b) => ({
    id: b.id,
    title: b.title,
    author: b.author,
    coverUrl: buildBookCoverUrl(b.id, b.coverPath, b.coverHash, b.updatedAt),
    durationSec: b.durationSec,
    createdAt: b.createdAt,
  }));

  const collageSource =
    addedWithCovers.length > 0
      ? addedWithCovers
      : booksUpToYear.filter((b) => Boolean(b.coverPath));
  const collageCovers = collageSource
    .slice(0, 24)
    .map((b) => buildBookCoverUrl(b.id, b.coverPath, b.coverHash, b.updatedAt))
    .filter((u): u is string => u !== null);

  return {
    year,
    timeZone: tz,
    libraryId: libraryId ?? null,
    booksAdded: booksAddedInYear.length,
    authorsAdded,
    sessionsCount,
    totalListeningSec: Math.round(totalListeningSec * 100) / 100,
    activeUsersCount: activeUserIds.size,
    totalBooksCount: booksUpToYear.length,
    totalSizeBytes,
    addedSizeBytes,
    totalDurationSec: Math.round(totalDurationSec * 100) / 100,
    addedDurationSec: Math.round(addedDurationSec * 100) / 100,
    topGenres,
    topAuthors,
    sampleAdditions,
    collageCovers,
  };
}
